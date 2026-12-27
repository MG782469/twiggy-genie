import { z } from "zod";
import { addAsFriend, viewGroup } from "@/lib/group";
import { route } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({
  friend_name: z.string().trim().min(1).max(30).regex(/^\P{Cc}*$/u, "has a character that is not allowed"), dish_id: z.string().max(20), quantity: z.number().int().min(1).max(5).default(1),
});

/** No login: the unguessable id is the permission, and it only allows adding dishes. */
export const GET = route<Ctx>(async (_req, { params }) => Response.json(await viewGroup((await params).id)));
export const POST = route<Ctx>(async (req, { params }) => Response.json(await addAsFriend((await params).id, schema.parse(await req.json())), { status: 201 }));
