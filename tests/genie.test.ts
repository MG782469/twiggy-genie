/** The agent loop with a scripted model: proves the guardrails hold even when the model misbehaves. */
import { MockLanguageModelV4 } from "ai/test";
import { expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { createUser, profileSchema } from "../src/lib/auth";
import { listOrders, previewOrder, addToCart } from "../src/lib/commerce";
import { wrapLanguageModel } from "ai";
import { createGenie, nullMeansAbsent } from "../src/lib/genie";

type Step = { tool: string; input: (last: string) => object } | { text: string };

/** Plays the steps in order. Each input can read the latest tool result, as a real model would. */
function scripted(steps: Step[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const step = steps[i++];
      const last = JSON.stringify(prompt.at(-1));
      const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
      if ("text" in step) return { content: [{ type: "text", text: step.text }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] };
      return {
        content: [{ type: "tool-call", toolCallId: `c${i}`, toolName: step.tool, input: JSON.stringify(step.input(last)) }],
        finishReason: { unified: "tool-calls", raw: "tool" }, usage, warnings: [],
      };
    },
  });
}
const newUser = () => createUser({ ...profileSchema.parse({ city: "Bengaluru", diet: "nonveg" }), name: "T", email: `${randomUUID()}@t.invalid` });
/** Consent is compared in milliseconds and a tie is refused, so a "next message" must really come later. */
const nextTurn = async (...args: Parameters<typeof createGenie>) => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  return createGenie(...args);
};
const idIn = (last: string) => last.match(/cnf_[\w-]+/)![0];

test("a model that previews and orders in one turn is refused", async () => {
  const user = await newUser();
  const genie = await nextTurn(user, scripted([
    { tool: "add_to_cart", input: () => ({ dish_id: "D0001" }) },
    { tool: "preview_order", input: () => ({}) },
    { tool: "place_order", input: (last) => ({ confirmation_id: idIn(last) }) },
    { text: "Here is your preview. Shall I order?" },
  ]));
  const result = await genie.agent.generate({ prompt: "order a dosa now" });
  await genie.close();
  expect(JSON.stringify(result.steps[2].toolResults)).toContain("AWAITING_USER_YES");
  expect(await listOrders(user)).toHaveLength(0);
});

test("the next turn can place it", async () => {
  const user = await newUser();
  await addToCart(user, { dish_id: "D0001" });
  const { confirmation_id } = await previewOrder(user);
  const genie = await nextTurn(user, scripted([{ tool: "place_order", input: () => ({ confirmation_id }) }, { text: "Done" }]));
  await genie.agent.generate({ prompt: "yes" });
  await genie.close();
  expect(await listOrders(user)).toHaveLength(1);
});

test("above ₹2,000, claiming a second yes in the same turn is refused", async () => {
  const user = await newUser();
  await addToCart(user, { dish_id: "D0001", quantity: 7 });
  const { confirmation_id } = await previewOrder(user);
  const place = { tool: "place_order", input: () => ({ confirmation_id, confirm_high_value: true }) };
  const first = await nextTurn(user, scripted([place, place, { text: "Are you sure?" }]));
  await first.agent.generate({ prompt: "yes" });
  await first.close();
  expect(await listOrders(user)).toHaveLength(0);
  const second = await nextTurn(user, scripted([place, { text: "Done" }]));
  await second.agent.generate({ prompt: "yes, sure" });
  await second.close();
  expect(await listOrders(user)).toHaveLength(1);
});

test("a yes still works when the chat history is lost, but not after the cart changed", async () => {
  const user = await newUser();
  await addToCart(user, { dish_id: "D0001" });
  const { confirmation_id } = await previewOrder(user);
  const model = scripted([{ text: "ok" }, { text: "ok" }]);
  const one = await nextTurn(user, model);
  await one.agent.generate({ prompt: "yes" });
  await one.close();
  expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(confirmation_id);

  await addToCart(user, { dish_id: "D0001" });
  const two = await nextTurn(user, model);
  await two.agent.generate({ prompt: "yes" });
  await two.close();
  expect(JSON.stringify(model.doGenerateCalls[1].prompt)).not.toContain(confirmation_id);
});

test("a model that sends null for an unused option still works", async () => {
  const user = await newUser();
  await addToCart(user, { dish_id: "D0001" });
  const model = scripted([{ tool: "preview_order", input: () => ({ max_total: null }) }, { text: "Shall I order?" }]);
  const genie = await nextTurn(user, wrapLanguageModel({ model, middleware: nullMeansAbsent }));
  const result = await genie.agent.generate({ prompt: "preview it" });
  await genie.close();
  expect(JSON.stringify(result.steps[0].toolResults)).toContain("cnf_");
  const preview = model.doGenerateCalls[0].tools!.find((t) => t.name === "preview_order");
  expect(JSON.stringify(preview)).toContain('["integer","null"]');
});
