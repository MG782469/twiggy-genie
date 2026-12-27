import { randomUUID } from "node:crypto";
import { createUser, issueToken, profileSchema } from "@/lib/auth";
import { route } from "@/lib/http";

/** Contract for the automated tests: a fresh user with this profile, and a bearer token for /mcp. */
export const POST = route(async (req) => {
  const profile = profileSchema.parse(await req.json());
  const user = await createUser({ ...profile, name: "Eval user", email: `eval-${randomUUID()}@eval.twiggy.invalid` });
  return Response.json({ token: await issueToken(user) });
});
