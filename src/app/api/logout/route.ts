import { clearedCookie } from "@/lib/auth";

export const POST = () => Response.json({ ok: true }, { headers: { "Set-Cookie": clearedCookie } });
