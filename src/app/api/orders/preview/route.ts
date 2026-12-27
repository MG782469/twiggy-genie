import { requireUser } from "@/lib/auth";
import { previewOrder } from "@/lib/commerce";
import { route } from "@/lib/http";

export const POST = route(async (req) => Response.json(await previewOrder(await requireUser(req))));
