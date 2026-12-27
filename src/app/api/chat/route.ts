import { createAgentUIStreamResponse } from "ai";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createGenie } from "@/lib/genie";
import { route } from "@/lib/http";

export const maxDuration = 120;

const schema = z.object({ messages: z.array(z.looseObject({ role: z.enum(["user", "assistant"]) })).min(1).max(200) });
const HISTORY = 16;

export const POST = route(async (req) => {
  const user = await requireUser(req);
  const { messages } = schema.parse(await req.json());
  const recent = messages.slice(-HISTORY);
  while (recent[0].role !== "user" && recent.length > 1) recent.shift();
  const genie = await createGenie(user);
  return createAgentUIStreamResponse({
    agent: genie.agent,
    uiMessages: recent,
    abortSignal: req.signal,
    onEnd: () => void genie.close(),
    onError: (error) => {
      console.error("Genie failed", error);
      return /quota|rate.?limit|429/i.test(String(error))
        ? "Genie is getting too many requests right now. Wait a minute and try again."
        : "Genie could not answer. Try again.";
    },
  });
});
