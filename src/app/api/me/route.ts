import { profileSchema, requireUser, updateProfile } from "@/lib/auth";
import { publicUser, route } from "@/lib/http";

export const GET = route(async (req) => Response.json({ user: publicUser(await requireUser(req)) }));

export const PUT = route(async (req) => {
  const user = await requireUser(req);
  return Response.json({ user: publicUser(await updateProfile(user, profileSchema.parse(await req.json()))) });
});
