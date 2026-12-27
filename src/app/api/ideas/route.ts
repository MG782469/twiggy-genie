import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { ideasFor } from "@/lib/ideas";

export const GET = route(async (req) => Response.json(await ideasFor(await requireUser(req))));
