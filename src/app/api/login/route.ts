import { z } from "zod";
import { checkPassword, sessionCookie } from "@/lib/auth";
import { CommerceError } from "@/lib/commerce";
import { publicUser, route } from "@/lib/http";

const schema = z.object({ email: z.string().max(200), password: z.string().max(72) });

export const POST = route(async (req) => {
  const { email, password } = schema.parse(await req.json());
  const user = await checkPassword(email, password, req.headers.get("x-forwarded-for") ?? "");
  if (!user) throw new CommerceError("BAD_LOGIN", "Wrong email or password.", 401);
  return Response.json({ user: publicUser(user) }, { headers: { "Set-Cookie": await sessionCookie(user) } });
});
