import { issueToken, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

/** Creates an MCP token for the logged-in user. It is shown once; we only keep its hash. */
export const POST = route(async (req) => Response.json({ token: await issueToken(await requireUser(req)) }));
