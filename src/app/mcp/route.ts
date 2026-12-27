import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromBearer } from "@/lib/auth";
import { createTwiggyServer } from "@/lib/mcp";

export const maxDuration = 60;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

/** Stateless Streamable HTTP: every request authenticates and gets its own server, so any instance can answer it. */
export async function POST(req: Request) {
  const user = await userFromBearer(req.headers.get("authorization"));
  if (!user) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or invalid bearer token. See the README for how to get one." } },
      { status: 401, headers: { ...CORS, "WWW-Authenticate": "Bearer" } },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await createTwiggyServer(user).connect(transport);
  const response = await transport.handleRequest(req);
  for (const [key, value] of Object.entries(CORS)) response.headers.set(key, value);
  return response;
}

/** Stateless servers have no server-to-client stream and no session to delete. */
const notAllowed = () => new Response(null, { status: 405, headers: { ...CORS, Allow: "POST" } });
export { notAllowed as GET, notAllowed as DELETE };
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
