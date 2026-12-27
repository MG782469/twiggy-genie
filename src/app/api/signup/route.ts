import { createUser, sessionCookie, signupSchema } from "@/lib/auth";
import { publicUser, route } from "@/lib/http";

export const POST = route(async (req) => {
  const user = await createUser(signupSchema.parse(await req.json()));
  return Response.json({ user: publicUser(user) }, { status: 201, headers: { "Set-Cookie": await sessionCookie(user) } });
});
