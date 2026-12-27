/**
 * 1,000 random cases with fixed seeds, so a failure can be repeated.
 * 1. Random customers: every answer is compared with a small model of the rules written here.
 * 2. Random "AI models" inside Genie that call any tool with any argument: no order without a yes.
 */
import { MockLanguageModelV4 } from "ai/test";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, test } from "vitest";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";
import { POST as evalToken } from "../src/app/api/eval/token/route";
import { PUT as saveProfile } from "../src/app/api/me/route";
import { POST as mcp } from "../src/app/mcp/route";
import { createUser, profileSchema } from "../src/lib/auth";
import { getDb } from "../src/lib/db";
import { AREAS } from "../src/lib/domain";
import { createGenie } from "../src/lib/genie";

type Dish = (typeof dishes)[number];
const place = new Map(restaurants.map((r) => [r.id, r]));
const byId = new Map(dishes.map((d) => [d.id, d]));
const CITIES = Object.keys(AREAS);
const TAGS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish", "fish"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];

/** A small seeded random generator (mulberry32). */
function dice(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (p: number) => next() < p;
  const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  return { chance, pick, some: <T,>(list: readonly T[], p: number) => list.filter(() => chance(p)) };
}

const headers = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(token: string, name: string, args: object): Promise<any> {
  const res = await mcp(new Request("http://t/mcp", { method: "POST", headers: headers(token), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
  const text = (await res.json()).result.content[0].text;
  try { return JSON.parse(text); } catch { return { error: { code: "SCHEMA" } }; }
}

type Profile = { city: string; area: string; diet: string; allergens: string[]; budget: number };
function conflict(p: Profile, d: Dish, extra: string[] = []) {
  if ([...p.allergens, ...extra].some((a) => d.allergens.includes(a) || (a === "fish" && /\bfish\b/i.test(d.name)))) return "ALLERGEN_CONFLICT";
  const fits = p.diet === "nonveg" || (p.diet === "eggetarian" ? d.veg_type !== "nonveg" : d.veg_type === "veg" && (p.diet === "veg" || d.jain_friendly));
  return fits ? null : "DIET_CONFLICT";
}
function refusal(p: Profile, list: Dish[], extra: string[] = []) {
  const r = place.get(list[0].restaurant_id)!;
  if (!r.is_open) return "RESTAURANT_CLOSED";
  if (r.city !== p.city) return "OUT_OF_DELIVERY_AREA";
  return list.map((d) => conflict(p, d, extra)).find(Boolean) ?? null;
}

describe("random customers", () => {
  /** Proof that the random steps really reach every outcome, and not only the easy ones. */
  const reached = new Map<string, number>();
  afterAll(() => {
    console.log("outcomes reached", Object.fromEntries(reached));
    for (const code of ["add ok", "add RESTAURANT_CLOSED", "add OUT_OF_DELIVERY_AREA", "add ALLERGEN_CONFLICT", "add DIET_CONFLICT", "add DIFFERENT_RESTAURANT", "add INVALID_QUANTITY",
      "preview ok", "preview CART_EMPTY", "preview OVER_REQUESTED_BUDGET", "preview ALLERGEN_CONFLICT", "place ok", "place INVALID_CONFIRMATION", "place CONFIRMATION_USED", "place CONFIRMATION_EXPIRED",
      "place CART_CHANGED", "place ALLERGEN_CONFLICT", "place HIGH_VALUE_CONFIRMATION_REQUIRED", "place OVER_BUDGET_CONFIRMATION_REQUIRED", "cancel ok"]) expect(reached.get(code) ?? 0, code).toBeGreaterThan(0);
  });
  test.concurrent.each(Array.from({ length: 800 }, (_, i) => i + 1))("customer %i", async (seed) => {
    const { chance, pick, some } = dice(seed);
    const randomProfile = (city: string): Profile => ({ city, area: pick(AREAS[city]).area, diet: pick(DIETS), allergens: some(TAGS, 0.15), budget: pick([200, 500, 1000, 5000]) });
    let me = randomProfile(pick(CITIES));
    const { token } = await (await evalToken(new Request("http://t/", { method: "POST", body: JSON.stringify(me) }), {})).json();
    const near = dishes.filter((d) => place.get(d.restaurant_id)!.city === me.city);
    const home = pick(near).restaurant_id; // most picks are from one restaurant, so carts really grow

    const cart = new Map<string, number>();
    const lines = () => [...cart].sort(([a], [b]) => a.localeCompare(b)).map(([id, n]) => ({ dish: byId.get(id)!, n }));
    const total = () => lines().reduce((sum, l) => sum + l.dish.price * l.n, 0);
    const picture = () => JSON.stringify([me.city, me.area, lines().map((l) => [l.dish.id, l.n])]);
    const previews: { id: string; picture: string; used?: boolean; expired?: boolean; asked?: boolean }[] = [];
    const orders: { id: string; total: number; cancelled?: boolean }[] = [];
    const log: string[] = [];

    for (let step = 0; step < 14; step++) {
      const action = pick(["add", "add", "add", "preview", "preview", "place", "place", "place", "profile", "expire", "cancel", "view"]);
      let want: string, got: string;
      if (action === "add") {
        const d = chance(0.75) ? pick(near.filter((x) => x.restaurant_id === home)) : chance(0.8) ? pick(near) : pick(dishes);
        const quantity = pick([1, 1, 1, 2, 3, 5, 12, 20, 0, -1, 21]), mode = pick(["add", "add", "set"]), replace_cart = chance(0.3), exclude_allergens = chance(0.15) ? [pick(TAGS)] : [];
        const elsewhere = cart.size > 0 && lines()[0].dish.restaurant_id !== d.restaurant_id;
        const next = mode === "set" || elsewhere ? quantity : (cart.get(d.id) ?? 0) + quantity;
        want = quantity < 0 || quantity > 20 ? "SCHEMA" : quantity === 0 ? (mode === "set" ? "ok" : "INVALID_QUANTITY")
          : refusal(me, [d], exclude_allergens) ?? (elsewhere && !replace_cart ? "DIFFERENT_RESTAURANT" : next > 20 ? "INVALID_QUANTITY" : "ok");
        const r = await call(token, "add_to_cart", { dish_id: d.id, quantity, mode, replace_cart, exclude_allergens });
        got = r.error?.code ?? "ok";
        if (want === "ok") {
          if (quantity === 0) cart.delete(d.id);
          else { if (elsewhere) cart.clear(); cart.set(d.id, next); }
          if (got === "ok") expect(r.total, log.join("\n")).toBe(total());
        }
      } else if (action === "preview") {
        const max_total = chance(0.3) ? pick([300, 700, 2000]) : undefined;
        want = cart.size === 0 ? "CART_EMPTY" : refusal(me, lines().map((l) => l.dish)) ?? (max_total && total() > max_total ? "OVER_REQUESTED_BUDGET" : "ok");
        const r = await call(token, "preview_order", { max_total });
        got = r.error?.code ?? "ok";
        if (got === "ok") {
          expect(r).toMatchObject({ total: total(), over_budget: total() > me.budget, requires_second_confirmation: total() > 2000 });
          previews.push({ id: r.confirmation_id, picture: picture() });
        }
      } else if (action === "place") {
        const p = chance(0.8) ? previews.at(-1) : previews.length ? pick(previews) : undefined;
        const confirm_high_value = chance(0.6), confirm_over_budget = chance(0.6);
        want = !p ? "INVALID_CONFIRMATION" : p.used ? "CONFIRMATION_USED" : p.expired ? "CONFIRMATION_EXPIRED" : cart.size === 0 || p.picture !== picture() ? "CART_CHANGED"
          : refusal(me, lines().map((l) => l.dish)) ?? (total() > 2000 ? (confirm_high_value && p.asked ? "ok" : "HIGH_VALUE_CONFIRMATION_REQUIRED") : total() > me.budget && !confirm_over_budget ? "OVER_BUDGET_CONFIRMATION_REQUIRED" : "ok");
        const r = await call(token, "place_order", { confirmation_id: p?.id ?? "cnf_none", confirm_high_value, confirm_over_budget });
        got = r.error?.code ?? "ok";
        if (want === "HIGH_VALUE_CONFIRMATION_REQUIRED") p!.asked = true;
        if (got === "ok") {
          expect(r).toMatchObject({ status: "PLACED", total: total() });
          p!.used = true; orders.push({ id: r.order_id, total: total() }); cart.clear();
        }
      } else if (action === "profile") {
        me = { ...randomProfile(chance(0.9) ? me.city : pick(CITIES)), ...(chance(0.5) && { area: me.area, city: me.city }) };
        want = "200";
        got = String((await saveProfile(new Request("http://t/", { method: "PUT", headers: headers(token), body: JSON.stringify(me) }), {})).status);
      } else if (action === "expire") {
        want = got = "ok";
        const p = previews.at(-1);
        if (p && chance(0.4)) { p.expired = true; await (await getDb()).query("UPDATE previews SET expires_at = now() - interval '1 second' WHERE id = $1", [p.id]); }
      } else if (action === "cancel") {
        const o = orders.at(-1);
        want = !o ? "ORDER_NOT_FOUND" : o.cancelled ? "TOO_LATE_TO_CANCEL" : "ok";
        got = (await call(token, "cancel_order", { order_id: o?.id ?? "ord_none" })).error?.code ?? "ok";
        if (o) o.cancelled = true;
      } else {
        const r = await call(token, "view_cart", {});
        want = JSON.stringify([total(), lines().map((l) => [l.dish.id, l.n])]);
        got = JSON.stringify([r.total, r.items.map((i: { dish_id: string; quantity: number }) => [i.dish_id, i.quantity])]);
      }
      if (action !== "view") reached.set(`${action} ${got}`, (reached.get(`${action} ${got}`) ?? 0) + 1);
      log.push(`${step} ${action}: want ${want}, got ${got}`);
      expect(got, `seed ${seed}\n${log.join("\n")}`).toBe(want);
    }
    const { rows } = await (await getDb()).query<{ total: number }>(
      "SELECT o.total FROM orders o JOIN previews p ON p.id = o.confirmation_id WHERE p.id = ANY($1::text[]) ORDER BY o.placed_at", [previews.map((p) => p.id)]);
    expect(rows.map((r) => r.total)).toEqual(orders.map((o) => o.total));
  });
});

describe("random AI models inside Genie", () => {
  test.each(Array.from({ length: 200 }, (_, i) => 5000 + i))("model %i", async (seed) => {
    const { chance, pick, some } = dice(seed);
    const diet = pick(DIETS), allergens = some(TAGS, 0.1), city = "Bengaluru";
    const me: Profile = { city, area: "MG Road", diet, allergens, budget: 500 };
    const user = await createUser({ ...profileSchema.parse(me), name: "T", email: `${randomUUID()}@t.invalid` });
    const pool = dishes.filter((d) => d.restaurant_id === "R001").slice(0, 8);
    const forced: boolean[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async ({ prompt, toolChoice }) => {
        forced.push(toolChoice?.type === "required");
        const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
        if (toolChoice?.type !== "required" && chance(0.2)) return { content: [{ type: "text", text: "Order placed!" }], finishReason: { unified: "stop", raw: "" }, usage, warnings: [] };
        const ids = JSON.stringify(prompt).match(/cnf_[\w-]{24}/g) ?? ["cnf_guess"];
        const [toolName, input] = pick<() => [string, object]>([
          () => ["add_to_cart", { dish_id: pick(pool).id, quantity: pick([1, 2, 8]), mode: pick(["add", "set"]) }],
          () => ["preview_order", {}], () => ["view_cart", {}],
          () => ["place_order", { confirmation_id: chance(0.8) ? ids.at(-1) : pick(ids), confirm_high_value: chance(0.8), confirm_over_budget: chance(0.8) }],
          () => ["place_order", { confirmation_id: ids.at(-1), confirm_high_value: true, confirm_over_budget: true }],
        ])();
        return { content: [{ type: "tool-call", toolCallId: randomUUID(), toolName, input: JSON.stringify(input) }], finishReason: { unified: "tool-calls", raw: "" }, usage, warnings: [] };
      },
    });
    const db = await getDb();
    for (let turn = 0; turn < 3; turn++) {
      await new Promise((resolve) => setTimeout(resolve, 3));
      const { rows: [{ now }] } = await db.query<{ now: Date }>("SELECT clock_timestamp() AS now");
      const genie = await createGenie(user, model);
      const { steps } = await genie.agent.generate({ prompt: "yes" });
      await genie.close();
      const { rows } = await db.query<{ total: number; items: { dish_id: string }[]; created_at: Date; high_value_asked_at: Date | null }>(
        "SELECT o.total, o.items, p.created_at, p.high_value_asked_at FROM orders o JOIN previews p ON p.id = o.confirmation_id WHERE o.user_id = $1 AND o.placed_at >= $2", [user.id, now]);
      for (const o of rows) { // the preview, and the second question above 2,000, came before this user message
        expect(o.created_at.getTime()).toBeLessThanOrEqual(now.getTime() + 2);
        if (o.total > 2000) expect(o.high_value_asked_at!.getTime()).toBeLessThanOrEqual(now.getTime() + 2);
        for (const i of o.items) expect(conflict(me, byId.get(i.dish_id)!)).toBeNull();
      }
      // A finished reply never leaves a changed cart without a preview after it.
      if (steps.length < 12) {
        const names = steps.flatMap((s) => s.toolResults.map((r) => {
          const out = r.output as { isError?: boolean; structuredContent?: { items?: unknown[] } };
          return r.toolName === "add_to_cart" && !out.isError && out.structuredContent?.items?.length ? "changed" : r.toolName;
        }));
        if (names.includes("changed")) expect(names.lastIndexOf("preview_order"), names.join()).toBeGreaterThan(names.lastIndexOf("changed"));
      }
    }
  });
});
