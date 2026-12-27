import { requireUser } from "@/lib/auth";
import { currentGroup, startGroup } from "@/lib/group";
import { route } from "@/lib/http";

export const GET = route(async (req) => Response.json({ group: await currentGroup(await requireUser(req)) }));
export const POST = route(async (req) => Response.json({ group: await startGroup(await requireUser(req)) }, { status: 201 }));
