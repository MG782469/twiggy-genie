/** The agent loop with a scripted model: proves the guardrails hold even when the model misbehaves. */
import { MockLanguageModelV4 } from "ai/test";
import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createUser, profileSchema } from "../src/lib/auth";
import { listOrders, previewOrder, addToCart } from "../src/lib/commerce";
import { generateText, wrapLanguageModel } from "ai";
import { createGenie, nullMeansAbsent, pickModel, saveTokens, soundsLikeYes } from "../src/lib/genie";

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
  const model = scripted([{ tool: "view_cart", input: () => ({}) }, { text: "ok" }, { text: "ok" }]);
  const one = await nextTurn(user, model);
  await one.agent.generate({ prompt: "yes" });
  await one.close();
  expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(confirmation_id);

  await addToCart(user, { dish_id: "D0001" });
  const two = await nextTurn(user, model);
  await two.agent.generate({ prompt: "yes" });
  await two.close();
  expect(JSON.stringify(model.doGenerateCalls[2].prompt)).not.toContain(confirmation_id);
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

test("after a cart change the model must use a tool again, so a reply never skips the preview", async () => {
  const user = await newUser();
  const model = scripted([
    { tool: "add_to_cart", input: () => ({ dish_id: "D0001" }) },
    { tool: "preview_order", input: () => ({}) },
    { text: "Shall I order?" },
  ]);
  const genie = await nextTurn(user, model);
  await genie.agent.generate({ prompt: "a dosa" });
  await genie.close();
  expect(model.doGenerateCalls.map((c) => c.toolChoice?.type)).toEqual(["auto", "required", "auto"]);
});

test("emptying the cart, or a refused dish, needs no preview", async () => {
  const user = await newUser();
  await addToCart(user, { dish_id: "D0001" });
  const model = scripted([
    { tool: "add_to_cart", input: () => ({ dish_id: "D0001", quantity: 0, mode: "set" }) },
    { tool: "add_to_cart", input: () => ({ dish_id: "D9999" }) },
    { text: "Your cart is empty." },
  ]);
  const genie = await nextTurn(user, model);
  await genie.agent.generate({ prompt: "remove it" });
  await genie.close();
  expect(model.doGenerateCalls.map((c) => c.toolChoice?.type)).toEqual(["auto", "auto", "auto"]);
});

test("tool data of earlier turns is dropped for small token limits, the words and this turn's data stay", async () => {
  const user = await newUser();
  const model = scripted([
    { tool: "add_to_cart", input: () => ({ dish_id: "D0001" }) }, { tool: "preview_order", input: () => ({}) }, { text: "Shall I order?" },
    { tool: "view_cart", input: () => ({}) }, { text: "One dosa." },
  ]);
  const wrapped = wrapLanguageModel({ model, middleware: saveTokens });
  const one = await nextTurn(user, wrapped);
  const first = await one.agent.generate({ prompt: "a dosa" });
  await one.close();
  const two = await nextTurn(user, wrapped);
  await two.agent.generate({ messages: [{ role: "user", content: "a dosa" }, ...first.responseMessages, { role: "user", content: "what do I have?" }] });
  await two.close();
  expect(model.doGenerateCalls[3].prompt.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  expect(JSON.stringify(model.doGenerateCalls[3].prompt[2])).toContain("Shall I order?");
  expect(model.doGenerateCalls[4].prompt.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "assistant", "tool"]);
  expect(model.doGenerateCalls[4].prompt[5].content[0]).toMatchObject({ output: { type: "text", value: expect.stringContaining('"total":') } });
});

test("when a prompt is too large for one model, the next one answers", async () => {
  const asked: string[] = [];
  vi.stubEnv("GROQ_API_KEY", "test");
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body));
    asked.push(model);
    return model === "small"
      ? Response.json({ error: { message: "Request too large", type: "tokens" } }, { status: 413 })
      : Response.json({ id: "x", created: 1, model, choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  });
  const { text } = await generateText({ model: pickModel("groq:small,groq:big"), prompt: "hi" });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(text).toBe("hello");
  expect(asked).toEqual(["small", "big"]);
});

test.each(["yes", "Yes, place the order", "yes!", "YES", "ok", "okay go ahead", "sure", "haan", "haan kar do", "han", "hn", "haaan", "ji haan", "ha", "theek hai", "thik hai", "kar do", "kardo", "confirm", "order kar do", "हाँ", "हां कर दो", "ठीक है"])("%j is a yes", (text) => {
  expect(soundsLikeYes(text)).toBe(true);
});
test.each(["no", "nahi", "ok nahi chahiye", "haan ruko", "yes but not this one", "ok cancel", "mat karo", "नहीं", "order mat karo", "don't", "make it two", "happy with something else?", "hot chocolate", "japanese?", "orders dikhao", "what is this?", "", "👍"])("%j is not a clear yes", (text) => {
  expect(soundsLikeYes(text)).toBe(false);
});

test("a yes to an open preview cannot be answered without a tool, other messages can", async () => {
  const user = await newUser();
  const first = async (prompt: string) => {
    const model = scripted([{ tool: "view_cart", input: () => ({}) }, { text: "Your cart is ready." }]);
    const genie = await nextTurn(user, model);
    await genie.agent.generate({ prompt });
    await genie.close();
    return model.doGenerateCalls[0].toolChoice?.type;
  };
  await addToCart(user, { dish_id: "D0001" });
  expect(await first("haan kar do")).toBe("auto"); // nothing was previewed yet
  await previewOrder(user);
  expect(await first("haan kar do")).toBe("required");
  expect(await first("nahi")).toBe("auto");
  expect(await first("kitna time lagega?")).toBe("auto");
  const liar = await nextTurn(user, scripted([{ text: "Ordered!" }]));
  await expect(liar.agent.generate({ prompt: "haan kar do" })).rejects.toThrow("tool choice was required");
  await liar.close();
});

test.each([["add_to_cart", "preview_order"], ["preview_order", "add_to_cart"]])("%s and %s in one step still end in a preview of the new cart", async (...names) => {
  const user = await newUser();
  await addToCart(user, { dish_id: "D0002" });
  const inputs: Record<string, object> = { add_to_cart: { dish_id: "D0001" }, preview_order: {} };
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  const choices: unknown[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ toolChoice }) => {
      choices.push(toolChoice?.type);
      const calls = choices.length === 1 ? names : toolChoice?.type === "required" ? ["preview_order"] : [];
      return {
        content: calls.length ? calls.map((toolName, i) => ({ type: "tool-call" as const, toolCallId: `p${choices.length}${i}`, toolName, input: JSON.stringify(inputs[toolName]) })) : [{ type: "text" as const, text: "Shall I order?" }],
        finishReason: { unified: calls.length ? "tool-calls" as const : "stop" as const, raw: "" }, usage, warnings: [],
      };
    },
  });
  const genie = await nextTurn(user, model);
  const { steps } = await genie.agent.generate({ prompt: "replace it with a dosa" });
  await genie.close();
  const preview = steps.flatMap((s) => s.toolResults).findLast((r) => r.toolName === "preview_order")!.output as { structuredContent: { items: { dish_id: string }[] } };
  expect(preview.structuredContent.items.map((i) => i.dish_id)).toEqual(["D0001", "D0002"]);
  expect(choices[1]).toBe(names[0] === "add_to_cart" ? "auto" : "required");
});
