/** Accounts and sessions, through the real route handlers. */
import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { POST as cancel } from "../src/app/api/orders/[id]/cancel/route";
import { POST as login } from "../src/app/api/login/route";
import { GET as me } from "../src/app/api/me/route";
import { POST as signup } from "../src/app/api/signup/route";
import { createUser, issueToken, profileSchema } from "../src/lib/auth";
import { addToCart, placeOrder, previewOrder } from "../src/lib/commerce";

const post = (body: object, headers: Record<string, string> = {}) => new Request("http://t/", { method: "POST", body: JSON.stringify(body), headers });
const account = () => ({ name: "Asha", email: `${randomUUID()}@t.invalid`, password: "correct horse", city: "Pune", diet: "jain", allergens: ["Peanuts"], budget: 400 });
const code = async (res: Response) => (await res.json()).error?.code;

test("sign up, log in, and read the profile with the session cookie", async () => {
  const a = account();
  const created = await signup(post(a), {});
  expect(created.status).toBe(201);
  expect(JSON.stringify(await created.json())).not.toContain("password");
  const cookie = (await login(post({ email: a.email.toUpperCase(), password: a.password }), {})).headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly; SameSite=Lax/);
  const profile = await (await me(new Request("http://t/", { headers: { cookie: cookie.split(";")[0] } }), {})).json();
  expect(profile.user).toMatchObject({ email: a.email, city: "Pune", diet: "jain", allergens: ["peanut"], budget: 400 });
});

test("the same email cannot sign up twice, and a forged cookie is no session", async () => {
  const a = account();
  await signup(post(a), {});
  expect(await code(await signup(post(a), {}))).toBe("EMAIL_TAKEN");
  expect((await me(new Request("http://t/", { headers: { cookie: "twiggy_session=a.b.c" } }), {})).status).toBe(401);
});

test("after 10 wrong passwords even the right one waits, but not from another address", async () => {
  const a = account();
  await signup(post(a), {});
  const from = (ip: string, password: string) => login(post({ email: a.email, password }, { "x-forwarded-for": ip }), {});
  for (let i = 0; i < 10; i++) expect(await code(await from("1.1.1.1", "wrong"))).toBe("BAD_LOGIN");
  expect((await from("1.1.1.1", a.password)).status).toBe(429);
  expect((await from("2.2.2.2", a.password)).status).toBe(200);
}, 20_000);

test("one user cannot cancel another user's order", async () => {
  const person = () => createUser({ ...profileSchema.parse({ city: "Bengaluru", diet: "nonveg" }), name: "T", email: `${randomUUID()}@t.invalid` });
  const [owner, other] = [await person(), await person()];
  await addToCart(owner, { dish_id: "D0001" });
  const { order_id } = await placeOrder(owner, { confirmation_id: (await previewOrder(owner)).confirmation_id });
  const as = async (user: typeof owner) =>
    cancel(new Request("http://t/", { method: "POST", headers: { authorization: `Bearer ${await issueToken(user)}` } }), { params: Promise.resolve({ id: order_id }) });
  expect((await as(other)).status).toBe(404);
  expect((await as(owner)).status).toBe(200);
});
