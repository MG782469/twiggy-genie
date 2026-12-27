import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { CommerceError, cityOrThrow, type User } from "./commerce";
import { getDb } from "./db";
import { AREAS, DIETS, normaliseAllergens } from "./domain";

const COOKIE = "twiggy_session";
const SESSION_DAYS = 7;

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(value ?? "local-development-only-secret");
}

export const profileSchema = z.object({
  city: z.string().min(1),
  area: z.string().optional(),
  address: z.string().trim().max(200).optional(),
  diet: z.enum(DIETS),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  budget: z.coerce.number().int().positive().max(100_000).default(500),
});
export const signupSchema = profileSchema.extend({
  name: z.string().trim().min(1).max(80),
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(72),
});

function location(p: { city: string; area?: string; address?: string }) {
  const city = cityOrThrow(p.city);
  const spot = AREAS[city].find((a) => a.area === p.area) ?? AREAS[city][0];
  const line = p.address ? `${p.address}, ${spot.area}, ${city}` : `${spot.area}, ${city}`;
  return { city, area: spot.area, lat: spot.lat, lng: spot.lng, address: line };
}

export async function createUser(input: z.infer<typeof profileSchema> & { name: string; email: string; password?: string }): Promise<User> {
  const db = await getDb();
  const at = location(input);
  const hash = input.password ? await bcrypt.hash(input.password, 10) : null;
  const { rows } = await db.query<User>(
    `INSERT INTO users (email, password_hash, name, city, area, address, lat, lng, diet, allergens, budget)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::text[],$11) ON CONFLICT (email) DO NOTHING RETURNING *`,
    [input.email, hash, input.name, at.city, at.area, at.address, at.lat, at.lng, input.diet, normaliseAllergens(input.allergens), input.budget]);
  if (!rows[0]) throw new CommerceError("EMAIL_TAKEN", "An account with this email already exists.");
  return rows[0];
}

export async function updateProfile(user: User, input: z.infer<typeof profileSchema>): Promise<User> {
  const db = await getDb();
  const at = location(input);
  const { rows } = await db.query<User>(
    `UPDATE users SET city=$2, area=$3, address=$4, lat=$5, lng=$6, diet=$7, allergens=$8::text[], budget=$9 WHERE id=$1 RETURNING *`,
    [user.id, at.city, at.area, at.address, at.lat, at.lng, input.diet, normaliseAllergens(input.allergens), input.budget]);
  return rows[0];
}

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MINUTES = 15;

/** Counted per email and IP address together, so nobody can lock another person out from elsewhere. */
export async function checkPassword(email: string, password: string, ip = ""): Promise<User | null> {
  const db = await getDb();
  const key = sha256(`${email.toLowerCase()}|${ip}`);
  const failures = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM login_failures WHERE key = $1 AND at > now() - make_interval(mins => $2)", [key, FAILURE_WINDOW_MINUTES]);
  if (failures.rows[0].n >= MAX_FAILURES) {
    throw new CommerceError("TOO_MANY_ATTEMPTS", `Too many wrong passwords. Try again in ${FAILURE_WINDOW_MINUTES} minutes.`, 429);
  }
  const { rows } = await db.query<User & { password_hash: string | null }>("SELECT * FROM users WHERE email = $1", [email.toLowerCase()]);
  // Always run bcrypt, so response time does not reveal whether the email exists.
  const ok = await bcrypt.compare(password, rows[0]?.password_hash ?? "$2b$10$CwTycUXWue0Thq9StjUM0uJ8Q0q0b8dJ3uQz5rD0k5m8yJ3oY7e6a");
  if (ok && rows[0]?.password_hash) return rows[0];
  await db.query("INSERT INTO login_failures (key) VALUES ($1)", [key]);
  return null;
}

// ---------- Browser session: signed cookie ----------

export async function sessionCookie(user: User) {
  const jwt = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(user.id).setIssuedAt().setExpirationTime(`${SESSION_DAYS}d`).sign(secret());
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${jwt}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}
export const clearedCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

export async function userFromSession(jwt: string | undefined): Promise<User | null> {
  if (!jwt) return null;
  try {
    const { payload } = await jwtVerify(jwt, secret());
    const db = await getDb();
    const { rows } = await db.query<User>("SELECT * FROM users WHERE id = $1", [payload.sub]);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

// ---------- MCP bearer tokens: random, stored as a hash ----------

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function issueToken(user: User, days = 45) {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  await db.query("INSERT INTO api_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))", [sha256(token), user.id, days]);
  return token;
}

export async function userFromBearer(header: string | null): Promise<User | null> {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return null;
  const db = await getDb();
  const { rows } = await db.query<User>(
    "SELECT u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.expires_at > now()", [sha256(token)]);
  return rows[0] ?? null;
}

/** REST routes accept the browser cookie or an MCP bearer token. */
export async function requireUser(req: Request): Promise<User> {
  const cookie = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1];
  const user = (await userFromBearer(req.headers.get("authorization"))) ?? (await userFromSession(cookie));
  if (!user) throw new CommerceError("UNAUTHENTICATED", "Log in or send a bearer token.", 401);
  return user;
}
export const SESSION_COOKIE = COOKIE;
