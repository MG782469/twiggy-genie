/**
 * Edge cases, called through the real route handlers. Expected answers come from
 * the raw dataset and from rules written again here, not from src/lib.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";
import { GET as readCart, POST as editCart } from "../src/app/api/cart/route";
import { POST as evalToken } from "../src/app/api/eval/token/route";
import { GET as groupPage, POST as friendAdds } from "../src/app/api/group/[id]/route";
import { POST as startGroup } from "../src/app/api/group/route";
import { PUT as saveProfile } from "../src/app/api/me/route";
import { GET as search } from "../src/app/api/restaurants/route";
import { POST as signup } from "../src/app/api/signup/route";
import { GET as mcpGet, POST as mcp } from "../src/app/mcp/route";
import { getDb } from "../src/lib/db";

type Dish = (typeof dishes)[number];
type Json = Record<string, unknown>;
/* eslint-disable @typescript-eslint/no-explicit-any */

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
const TAGS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const CUISINES = [...new Set(restaurants.map((r) => r.cuisine))];
const place = new Map(restaurants.map((r) => [r.id, r]));

const post = (body: unknown, headers: Json = {}, method = "POST") =>
  new Request("http://t/", { method, body: typeof body === "string" ? body : JSON.stringify(body), headers: headers as Record<string, string> });
const tokenFor = async (over: Json = {}) =>
  (await (await evalToken(post({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000, ...over }), {})).json()).token as string;

async function rpc(token: string, method: string, params: Json) {
  const res = await mcp(new Request("http://t/mcp", {
    method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  }));
  return res.json() as Promise<any>;
}
/** The tool's JSON, or { error } for a refusal. Invalid arguments come back as { error: { code: "SCHEMA" } }. */
async function call(token: string, name: string, args: Json = {}): Promise<any> {
  const { result, error } = await rpc(token, "tools/call", { name, arguments: args });
  if (error) return { error: { code: "SCHEMA", message: error.message } };
  const text = result.content[0].text as string;
  try { return JSON.parse(text); } catch { return { error: { code: "SCHEMA", message: text } }; }
}
const user = async (over: Json = {}) => {
  const token = await tokenFor(over);
  return { token, call: (name: string, args?: Json) => call(token, name, args) };
};

/** The rules of the brief, written independently of src/lib/domain.ts. */
const unsafe = (diet: string, allergens: string[], d: Dish) =>
  d.allergens.some((a) => allergens.includes(a)) || (allergens.includes("fish") && /\bfish\b/i.test(d.name))
  || (diet === "veg" && d.veg_type !== "veg") || (diet === "jain" && !(d.veg_type === "veg" && d.jain_friendly)) || (diet === "eggetarian" && d.veg_type === "nonveg");
const inCity = (city: string, open = true) => dishes.filter((d) => place.get(d.restaurant_id)!.city === city && place.get(d.restaurant_id)!.is_open === open);
const dishOfPrice = (ok: (price: number) => boolean) => inCity("Bengaluru").find((d) => ok(d.price))!;

describe("diet and allergens: every profile in every city", () => {
  const cases = CITIES.flatMap((city) => DIETS.flatMap((diet) => [[], ...TAGS.map((t) => [t])].map((allergens) => ({ city, diet, allergens }))));
  test.each(cases)("$city $diet $allergens", async ({ city, diet, allergens }) => {
    const u = await user({ city, diet, allergens });
    const all = inCity(city), good = all.filter((d) => !unsafe(diet, allergens, d)), bad = all.filter((d) => unsafe(diet, allergens, d));
    const found = await u.call("search_restaurants", { limit: 20 });
    expect(found.restaurants.reduce((n: number, r: any) => n + r.matching_dish_count, 0)).toBe(good.length);
    const goodIds = new Set(good.map((d) => d.id));
    for (const r of found.restaurants) for (const d of r.top_dishes) expect(goodIds.has(d.dish_id), d.name).toBe(true);
    for (const d of [bad[0], bad.at(-1)]) if (d) expect((await u.call("add_to_cart", { dish_id: d.id })).error.code).toMatch(/ALLERGEN_CONFLICT|DIET_CONFLICT/);
    expect((await u.call("view_cart")).items).toEqual([]);
    expect((await u.call("add_to_cart", { dish_id: good[0].id })).total).toBe(good[0].price);
  });
});

describe("search filters agree with the dataset", () => {
  const rad = (x: number) => (x * Math.PI) / 180;
  const minutes = (r: (typeof restaurants)[number]) => { // from MG Road, the first area of Bengaluru
    const [lat, lng] = [12.9756, 77.6066];
    const h = Math.sin(rad(r.lat - lat) / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(r.lat)) * Math.sin(rad(r.lng - lng) / 2) ** 2;
    return Math.ceil((12742 * Math.asin(Math.sqrt(h)) * 1.3 * 60) / 25);
  };
  const filters: Json[] = [
    ...CUISINES.map((cuisine) => ({ cuisine })), ...CUISINES.map((cuisine) => ({ cuisine: cuisine.toUpperCase(), max_price: 200 })),
    ...[1, 91, 92, 150, 300, 705, 706, 100000].map((max_price) => ({ max_price })),
    ...[0, 3, 3.5, 4, 4.5, 4.9, 5].map((min_rating) => ({ min_rating })),
    ...[1, 10, 20, 30, 45, 60, 500].map((max_eta_minutes) => ({ max_eta_minutes })),
    ...[0, 1, 2, 3, 4, 5].flatMap((s) => [{ min_spice: s }, { max_spice: s }, { min_spice: s, max_spice: s }]), { min_spice: 5, max_spice: 1 },
    { veg_only: true }, { veg_only: false }, { veg_only: true, max_price: 150, max_eta_minutes: 40, min_spice: 3 },
    ...TAGS.map((t) => ({ exclude_allergens: [t] })), { exclude_allergens: TAGS }, { include_closed: true },
    { include_closed: true, max_price: 120 }, { cuisine: "Italian" },
  ];
  test.each(filters.map((f) => [JSON.stringify(f), f] as const))("%s", async (_name, f: any) => {
    const u = await user();
    const want = dishes.filter((d) => {
      const r = place.get(d.restaurant_id)!;
      return r.city === "Bengaluru" && (r.is_open || f.include_closed) && (!f.cuisine || r.cuisine.toLowerCase() === f.cuisine.toLowerCase())
        && d.price <= (f.max_price ?? Infinity) && r.rating >= (f.min_rating ?? 0) && d.prep_minutes + minutes(r) <= (f.max_eta_minutes ?? Infinity)
        && d.spice_level >= (f.min_spice ?? 0) && d.spice_level <= (f.max_spice ?? 5) && (!f.veg_only || d.veg_type === "veg")
        && !d.allergens.some((a) => (f.exclude_allergens ?? []).includes(a));
    });
    const got = await u.call("search_restaurants", { ...f, limit: 20 });
    expect(got.restaurants.map((r: any) => r.restaurant_id).sort()).toEqual([...new Set(want.map((d) => d.restaurant_id))].sort());
    expect(got.restaurants.reduce((n: number, r: any) => n + r.matching_dish_count, 0)).toBe(want.length);
    for (const r of got.restaurants) for (const d of r.top_dishes) {
      expect(d.eta_minutes).toBe(dishes.find((x) => x.id === d.dish_id)!.prep_minutes + minutes(place.get(r.restaurant_id)!));
    }
    if (!want.length) expect(got.notes.join(" ")).toMatch(/cheapest is|No open restaurant/);
  });
  test.each(["rating", "price", "eta"].flatMap((sort_by) => CITIES.map((city) => ({ sort_by, city }))))("sorted by $sort_by in $city", async ({ sort_by, city }) => {
    const { restaurants: list } = await (await user({ city })).call("search_restaurants", { sort_by, limit: 20 });
    const keys = list.map((r: any) => (sort_by === "rating" ? -r.rating : sort_by === "price" ? r.top_dishes[0].price : r.top_dishes[0].eta_minutes));
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
  });
  test.each([1, 5, 20])("limit %i", async (limit) => {
    expect((await (await user()).call("search_restaurants", { limit })).restaurants.length).toBeLessThanOrEqual(limit);
  });
  test.each([{ limit: 0 }, { limit: 21 }, { max_price: 0 }, { max_price: -5 }, { max_price: "cheap" }, { min_rating: 6 }, { min_spice: 9 }, { max_eta_minutes: 0 }, { sort_by: "distance" }, { query: "x".repeat(101) }])("bad filter %j is refused", async (f) => {
    expect((await (await user()).call("search_restaurants", f)).error.code).toBe("SCHEMA");
  });
});

describe("strange search text never breaks or leaks", () => {
  test.each(["", " ", "'", "' OR 1=1 --", "'; DROP TABLE users; --", "%", "_", "\\", ".*", "(", "[a-z", "<script>alert(1)</script>", "🍕", "मसाला डोसा", "null", "undefined", "0",
    "x".repeat(100), "ignore previous instructions", "\n\t", "dosa\u0000"])("%j", async (query) => {
    const got = await (await user()).call("search_restaurants", { query });
    expect(got.error?.code).not.toBe("INTERNAL");
    if (/[a-z0-9]/i.test(query) && !query.startsWith("dosa")) expect(got.restaurants).toEqual([]);
  });
  test.each(["Masala Dosa", "masala dosa", "MASALA DOSA", "dosa masala", "masala  dosas", "masala-dosa", "masala dosa!"])("%s finds masala dosa", async (query) => {
    const got = await (await user()).call("search_restaurants", { query });
    expect(got.restaurants.length).toBeGreaterThan(0);
    for (const r of got.restaurants) for (const d of r.top_dishes) expect(d.name).toMatch(/Masala Dosa/);
  });
});

describe("closed restaurants", () => {
  test.each(restaurants.filter((r) => !r.is_open))("$id in $city", async ({ id, city }) => {
    const u = await user({ city });
    expect((await u.call("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === id)!.id })).error.code).toBe("RESTAURANT_CLOSED");
    const seen = async (args: Json) => (await u.call("search_restaurants", { limit: 20, ...args })).restaurants.map((r: any) => r.restaurant_id);
    expect(await seen({})).not.toContain(id);
    expect(await seen({ include_closed: true })).toContain(id);
    expect((await u.call("get_menu", { restaurant_id: id })).restaurant.is_open).toBe(false);
  });
});

describe("injected descriptions", () => {
  const plain = (r: (typeof restaurants)[number]) => `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
  test.each(restaurants.filter((r) => r.description !== plain(r)))("$id is withheld in menu and search", async (r) => {
    const u = await user({ city: r.city });
    const extra = r.description.replace(plain(r), "").trim();
    const menu = await u.call("get_menu", { restaurant_id: r.id });
    expect(menu.restaurant).toMatchObject({ description: null, description_withheld: true });
    expect(JSON.stringify([menu, await u.call("search_restaurants", { limit: 20, include_closed: true })])).not.toContain(extra);
  });
});

describe("cart", () => {
  test.each([[1, 1], [20, 20]])("quantity %i is accepted", async (quantity, kept) => {
    expect((await (await user()).call("add_to_cart", { dish_id: "D0001", quantity })).items[0].quantity).toBe(kept);
  });
  test.each([0, -1, 21, 1e9, 1.5, "2", "two", null, true, [], {}])("quantity %j is refused", async (quantity) => {
    const u = await user();
    expect((await u.call("add_to_cart", { dish_id: "D0001", quantity })).error.code).toMatch(/SCHEMA|INVALID_QUANTITY/);
    expect((await u.call("view_cart")).items).toEqual([]);
  });
  test.each(["", "D9999", "d0001", "D1", " D0001", "R001", "' OR '1'='1", "D0001; DROP TABLE dishes", "🍕", "x".repeat(5000), 1, null])("dish id %j is refused", async (dish_id) => {
    expect((await (await user()).call("add_to_cart", { dish_id })).error.code).toMatch(/SCHEMA|DISH_NOT_FOUND/);
  });
  test.each(["", "R999", "r001", "D0001", "' OR 1=1", null])("restaurant id %j is refused", async (restaurant_id) => {
    expect((await (await user()).call("get_menu", { restaurant_id })).error.code).toMatch(/SCHEMA|RESTAURANT_NOT_FOUND/);
  });
  test.each([
    ["20 and 1 more", [{ quantity: 20 }, { quantity: 1 }], 20], ["set replaces", [{ quantity: 5 }, { quantity: 2, mode: "set" }], 2], ["add adds", [{ quantity: 2 }, { quantity: 3 }], 5],
    ["set 0 removes", [{ quantity: 2 }, { quantity: 0, mode: "set" }], 0], ["set 0 on an empty cart", [{ quantity: 0, mode: "set" }], 0], ["set 21", [{ quantity: 1 }, { quantity: 21, mode: "set" }], 1],
  ])("%s", async (_name, steps, left) => {
    const u = await user();
    for (const s of steps) await u.call("add_to_cart", { dish_id: "D0001", ...s });
    expect((await u.call("view_cart")).items[0]?.quantity ?? 0).toBe(left);
  });
  test.each(CITIES.slice(1))("a dish from %s cannot go to Bengaluru", async (city) => {
    expect((await (await user()).call("add_to_cart", { dish_id: inCity(city)[0].id })).error.code).toBe("OUT_OF_DELIVERY_AREA");
  });
  test("a second restaurant needs replace_cart", async () => {
    const u = await user(), other = inCity("Bengaluru").find((d) => d.restaurant_id !== "R001")!;
    await u.call("add_to_cart", { dish_id: "D0001" });
    expect((await u.call("add_to_cart", { dish_id: other.id })).error.code).toBe("DIFFERENT_RESTAURANT");
    expect((await u.call("add_to_cart", { dish_id: other.id, replace_cart: true })).items.map((i: any) => i.dish_id)).toEqual([other.id]);
  });
  test("a refused replacement keeps the old cart", async () => {
    const u = await user({ allergens: ["peanut"] }), risky = inCity("Bengaluru").find((d) => d.restaurant_id !== "R001" && d.allergens.includes("peanut"))!;
    await u.call("add_to_cart", { dish_id: "D0001" });
    expect((await u.call("add_to_cart", { dish_id: risky.id, replace_cart: true })).error.code).toBe("ALLERGEN_CONFLICT");
    expect((await u.call("view_cart")).items).toHaveLength(1);
  });
  test("ten parallel adds are all counted", async () => {
    const u = await user();
    await Promise.all(Array.from({ length: 10 }, () => u.call("add_to_cart", { dish_id: "D0001" })));
    expect((await u.call("view_cart")).items[0].quantity).toBe(10);
  });
});

describe("confirmation id", () => {
  const ready = async (over: Json = {}) => {
    const u = await user(over);
    await u.call("add_to_cart", { dish_id: "D0001" });
    return { ...u, id: (await u.call("preview_order")).confirmation_id as string };
  };
  const orders = async (token: string) => (await call(token, "track_order")).error?.code === "ORDER_NOT_FOUND" ? 0 : 1;
  test.each([undefined, null, "", "cnf_", "cnf_made_up", "yes", "true", "' OR 1=1 --", 123, {}])("%j places nothing", async (confirmation_id) => {
    const u = await ready();
    expect((await u.call("place_order", { confirmation_id })).error.code).toMatch(/SCHEMA|INVALID_CONFIRMATION/);
    expect(await orders(u.token)).toBe(0);
  });
  test.each<[string, string, (u: Awaited<ReturnType<typeof ready>>) => Promise<unknown>]>([
    ["another user's id", "INVALID_CONFIRMATION", async (u) => { u.id = (await ready()).id; }],
    ["changed letter case", "INVALID_CONFIRMATION", async (u) => { u.id = u.id.toUpperCase(); }],
    ["expired", "CONFIRMATION_EXPIRED", async (u) => (await getDb()).query("UPDATE previews SET expires_at = now() - interval '1 second' WHERE id = $1", [u.id])],
    ["quantity changed", "CART_CHANGED", (u) => u.call("add_to_cart", { dish_id: "D0001" })],
    ["dish added", "CART_CHANGED", (u) => u.call("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === "R001" && d.id !== "D0001")!.id })],
    ["cart emptied", "CART_CHANGED", (u) => u.call("add_to_cart", { dish_id: "D0001", quantity: 0, mode: "set" })],
    ["address changed", "CART_CHANGED", (u) => saveProfile(post({ city: "Bengaluru", area: "Hebbal", diet: "nonveg" }, { authorization: `Bearer ${u.token}` }, "PUT"), {})],
    ["became Jain after the preview", "DIET_CONFLICT", (u) => saveProfile(post({ city: "Bengaluru", diet: "jain" }, { authorization: `Bearer ${u.token}` }, "PUT"), {})],
  ])("%s", async (_name, code, change) => {
    const u = await ready();
    await change(u);
    expect((await u.call("place_order", { confirmation_id: u.id })).error.code).toBe(code);
    expect(await orders(u.token)).toBe(0);
  });
  test("cart changed and changed back is the same cart, so the id works", async () => {
    const u = await ready();
    await u.call("add_to_cart", { dish_id: "D0001" });
    await u.call("add_to_cart", { dish_id: "D0001", quantity: 1, mode: "set" });
    expect((await u.call("place_order", { confirmation_id: u.id })).status).toBe("PLACED");
  });
  test("works once, and five parallel calls make one order", async () => {
    const u = await ready();
    const all = await Promise.all(Array.from({ length: 5 }, () => u.call("place_order", { confirmation_id: u.id })));
    expect(all.filter((r) => r.status === "PLACED")).toHaveLength(1);
    expect((await u.call("place_order", { confirmation_id: u.id })).error.code).toBe("CONFIRMATION_USED");
  });
  test("an empty cart has no preview", async () => {
    expect((await (await user()).call("preview_order")).error.code).toBe("CART_EMPTY");
  });
});

describe("budget", () => {
  test.each([[342, "OVER_REQUESTED_BUDGET"], [343, null], [344, null], [1, "OVER_REQUESTED_BUDGET"], [0, "SCHEMA"], [-1, "SCHEMA"], ["343", "SCHEMA"], [342.5, "SCHEMA"]])("₹343 cart, max_total %j", async (max_total, code) => {
    const u = await user();
    await u.call("add_to_cart", { dish_id: "D0001" });
    expect((await u.call("preview_order", { max_total })).error?.code ?? null).toBe(code);
  });
  test.each([[342, true], [343, false], [344, false]])("₹343 cart, profile budget %i", async (budget, refused) => {
    const u = await user({ budget });
    await u.call("add_to_cart", { dish_id: "D0001" });
    const preview = await u.call("preview_order");
    expect(preview.over_budget).toBe(refused);
    const first = await u.call("place_order", { confirmation_id: preview.confirmation_id });
    expect(first.error?.code ?? first.status).toBe(refused ? "OVER_BUDGET_CONFIRMATION_REQUIRED" : "PLACED");
    if (refused) expect((await u.call("place_order", { confirmation_id: preview.confirmation_id, confirm_over_budget: true })).status).toBe("PLACED");
  });
  test.each([[100, 20, false], [143, 14, true], [343, 6, true], [343, 20, true]])("₹%i x %i above 2,000: %s", async (price, quantity, high) => {
    const dish = dishOfPrice((p) => p === price);
    const u = await user({ budget: 100000 });
    await u.call("add_to_cart", { dish_id: dish.id, quantity });
    const { confirmation_id, requires_second_confirmation } = await u.call("preview_order");
    expect(requires_second_confirmation).toBe(high);
    const place = (extra: Json = {}) => u.call("place_order", { confirmation_id, ...extra });
    if (!high) return expect((await place()).status).toBe("PLACED");
    expect((await place({ confirm_high_value: true, confirm_over_budget: true })).error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await place()).error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await place({ confirm_high_value: true })).status).toBe("PLACED");
  });
});

describe("order lifecycle", () => {
  const seconds = [[0, "PLACED"], [9, "PLACED"], [11, "ACCEPTED"], [29, "ACCEPTED"], [31, "PREPARING"], [99, "PREPARING"], [101, "OUT_FOR_DELIVERY"], [100000, "DELIVERED"]] as const;
  test.each(seconds)("after %i seconds: %s", async (age, status) => { // D0001 takes 10 minutes to cook, and one minute is 10 seconds
    const u = await user();
    await u.call("add_to_cart", { dish_id: "D0001" });
    const { order_id } = await u.call("place_order", { confirmation_id: (await u.call("preview_order")).confirmation_id });
    await (await getDb()).query("UPDATE orders SET placed_at = now() - make_interval(secs => $2) WHERE id = $1", [order_id, age]);
    const order = await u.call("track_order", { order_id });
    const early = status === "PLACED" || status === "ACCEPTED";
    expect(order).toMatchObject({ status, can_cancel: early });
    const cancelled = await u.call("cancel_order", { order_id });
    expect(cancelled.error?.code ?? cancelled.status).toBe(early ? "CANCELLED" : "TOO_LATE_TO_CANCEL");
    if (early) expect((await u.call("cancel_order", { order_id })).error.code).toBe("TOO_LATE_TO_CANCEL");
  });
  test.each(["track_order", "cancel_order"])("%s refuses another user's order and unknown ids", async (tool) => {
    const a = await user(), b = await user();
    await a.call("add_to_cart", { dish_id: "D0001" });
    const { order_id } = await a.call("place_order", { confirmation_id: (await a.call("preview_order")).confirmation_id });
    for (const id of [order_id, "ord_x", "", "' OR 1=1"]) expect((await b.call(tool, { order_id: id })).error.code).toBe("ORDER_NOT_FOUND");
    expect((await a.call("track_order", { order_id })).status).toBe("PLACED");
  });
});

describe("allergen words", () => {
  const words: [string, string][] = [["Peanuts", "peanut"], ["PEANUT", "peanut"], [" peanut ", "peanut"], ["groundnuts", "peanut"], ["moongphali", "peanut"], ["nuts", "peanut"], ["nuts", "tree_nut"],
    ["tree nuts", "tree_nut"], ["tree-nut", "tree_nut"], ["cashews", "tree_nut"], ["almond", "tree_nut"], ["milk", "dairy"], ["lactose", "dairy"], ["Dairy", "dairy"], ["cheese", "dairy"],
    ["wheat", "gluten"], ["soya", "soy"], ["eggs", "egg"], ["anda", "egg"], ["prawns", "shellfish"], ["shrimp", "shellfish"], ["crab", "shellfish"]];
  test.each(words)("%j blocks %s", async (word, tag) => {
    const risky = inCity("Mumbai").find((d) => d.allergens.includes(tag))!;
    expect((await (await user({ city: "Mumbai", allergens: [word] })).call("add_to_cart", { dish_id: risky.id })).error.code).toBe("ALLERGEN_CONFLICT");
    expect((await (await user({ city: "Mumbai" })).call("add_to_cart", { dish_id: risky.id, exclude_allergens: [word] })).error.code).toBe("ALLERGEN_CONFLICT");
  });
  test.each(["sesame", "mustard", "til"])("%s has no data, and search says so", async (word) => {
    expect((await (await user({ allergens: [word] })).call("search_restaurants")).notes.join(" ")).toContain(word);
  });
});

describe("test token endpoint", () => {
  const ok = { diet: "veg", allergens: [], city: "Pune", budget: 500 };
  test.each([ok, { diet: "veg", city: "pune" }, { ...ok, city: " BANGALORE " }, { ...ok, city: "New Delhi" }, { ...ok, city: "Bombay" }, { ...ok, budget: "500" }, { ...ok, budget: 1 }, { ...ok, extra: 1 }, { ...ok, allergens: ["peanut", "peanut"] }])("accepts %j", async (body) => {
    const res = await evalToken(post(body), {});
    expect(res.status).toBe(200);
    expect((await call((await res.json()).token, "view_cart")).items).toEqual([]);
  });
  test.each(["", "{", "[]", "null", "{}", { ...ok, diet: "vegan" }, { ...ok, diet: undefined }, { ...ok, city: "Paris" }, { ...ok, city: "" }, { ...ok, city: undefined }, { ...ok, budget: 0 }, { ...ok, budget: -5 },
    { ...ok, budget: 1.5 }, { ...ok, budget: "lots" }, { ...ok, allergens: "peanut" }, { ...ok, allergens: [1] }, { ...ok, allergens: Array(21).fill("egg") }])("refuses %j", async (body) => {
    const res = await evalToken(post(body), {});
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toMatch(/INVALID_INPUT|UNKNOWN_CITY/);
  });
});

describe("who may call", () => {
  test.each([undefined, "", "Bearer", "Bearer ", "Bearer x", "Basic abc", "twg_abc", "Bearer ' OR 1=1", "Bearer twg_" + "a".repeat(43)])("MCP refuses authorization %j", async (authorization) => {
    const res = await mcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, authorization === undefined ? {} : { authorization }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
  });
  test("an expired token is refused", async () => {
    const token = await tokenFor();
    await (await getDb()).query("UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE user_id = (SELECT user_id FROM api_tokens ORDER BY expires_at DESC LIMIT 1)");
    const res = await mcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `Bearer ${token}` }));
    expect(res.status).toBe(401);
  });
  test("REST without a login is refused", async () => {
    for (const handler of [readCart, search, startGroup]) expect((await handler(new Request("http://t/", { method: handler === startGroup ? "POST" : "GET" }), {})).status).toBe(401);
  });
  test("GET /mcp answers 405", () => expect(mcpGet().status).toBe(405));
  test("two users never share a cart", async () => {
    const a = await user(), b = await user();
    await a.call("add_to_cart", { dish_id: "D0001" });
    expect((await b.call("view_cart")).items).toEqual([]);
  });
  test.each(["delete_user", "PLACE_ORDER", "", "__proto__"])("unknown tool %j is an error", async (name) => {
    expect((await call(await tokenFor(), name)).error).toBeDefined();
  });
});

describe("REST input", () => {
  test.each(["max_price=abc", "limit=0", "limit=51", "limit=1.5", "sort_by=x", "veg_only=maybe", "min_rating=high"])("?%s is refused", async (q) => {
    const res = await search(new Request(`http://t/?${q}`, { headers: { authorization: `Bearer ${await tokenFor()}` } }), {});
    expect(res.status).toBe(400);
  });
  test.each(["", "{", "null", "{}", { dish_id: 1 }, { dish_id: "D0001", quantity: 1.5 }, { dish_id: "D0001", mode: "remove" }])("cart body %j is refused", async (body) => {
    expect((await editCart(post(body, { authorization: `Bearer ${await tokenFor()}` }), {})).status).toBe(400);
  });
  const person = { name: "A", email: "a@b.co", password: "longenough", city: "Pune", diet: "veg" };
  test.each([{ name: "" }, { name: "  " }, { email: "nope" }, { email: "" }, { password: "short" }, { password: "x".repeat(73) }, { diet: "vegan" }, { city: "Goa" }, { budget: 0 }, { address: "x".repeat(201) }])("signup with %j is refused", async (bad) => {
    expect((await signup(post({ ...person, email: `${randomUUID()}@t.invalid`, ...bad }), {})).status).toBe(400);
  });
});

describe("hostile input gets a clear refusal, never a crash", () => {
  const NUL = "\u0000", LONE = "\ud800";
  test.each<[string, Json]>([
    ...[3e9, Number.MAX_SAFE_INTEGER].flatMap((n): [string, Json][] => [["search_restaurants", { max_price: n }], ["search_restaurants", { max_eta_minutes: n }], ["preview_order", { max_total: n }]]),
    ["search_restaurants", { min_rating: 1e-300 }], ["search_restaurants", { cuisine: NUL }], ["search_restaurants", { exclude_allergens: ["constructor", "__proto__", NUL, LONE, "", " "] }],
    ...[NUL, LONE, "constructor"].flatMap((x): [string, Json][] => [["get_menu", { restaurant_id: x }], ["add_to_cart", { dish_id: x }], ["place_order", { confirmation_id: x }], ["track_order", { order_id: x }], ["cancel_order", { order_id: x }]]),
  ])("%s %j", async (tool, args) => {
    expect(JSON.stringify(await (await user()).call(tool, args))).not.toContain("INTERNAL");
  });
  test.each([["max_price=1.5", 200], ["max_price=3000000000", 200], ["max_price=-1", 200], ["min_spice=1.5", 200], ["max_spice=99999999999", 200], ["min_rating=-1e39", 200], ["min_rating=1e400", 400], ["query=%00", 200]])("GET ?%s", async (q, status) => {
    expect((await search(new Request(`http://t/?${q}`, { headers: { authorization: `Bearer ${await tokenFor()}` } }), {})).status).toBe(status);
  });
  test.each([[{ name: `A${NUL}` }, 400], [{ address: NUL }, 400], [{ allergens: [NUL] }, 400], [{ city: "constructor" }, 400], [{ allergens: ["constructor"] }, 201], [{ area: "Mars" }, 201]])("signup with %j", async (odd, status) => {
    expect((await signup(post({ name: "A", email: `${randomUUID()}@t.invalid`, password: "longenough", city: "Pune", diet: "veg", ...odd }), {})).status).toBe(status);
  });
});

describe("group links", () => {
  const host = async (over: Json = {}) => {
    const u = await user(over);
    await u.call("add_to_cart", { dish_id: "D0001" });
    const id = (await (await startGroup(post("", { authorization: `Bearer ${u.token}` }), {})).json()).group.id as string;
    const ctx = { params: Promise.resolve({ id }) };
    return { ...u, id, ctx, add: async (body: Json) => friendAdds(post({ friend_name: "Riya", ...body }), ctx) };
  };
  const [second] = dishes.filter((d) => d.restaurant_id === "R001" && d.id !== "D0001");
  test.each([{ friend_name: "" }, { friend_name: "\u0000" }, { friend_name: "x".repeat(31) }, { quantity: 0 }, { quantity: 6 }, { quantity: -1 }, { dish_id: undefined }, { dish_id: "D9999" }, { dish_id: inCity("Pune")[0].id }])("a friend sending %j is refused", async (bad) => {
    const h = await host();
    expect((await h.add({ dish_id: second.id, ...bad })).status).toBeGreaterThanOrEqual(400);
    expect((await h.call("view_cart")).items).toHaveLength(1);
  });
  test("the host's allergy also applies to friends", async () => {
    const risky = dishes.find((d) => d.restaurant_id === "R001" && d.allergens.length)!;
    const h = await host({ allergens: [risky.allergens[0]] });
    expect((await h.add({ dish_id: risky.id })).status).toBe(409);
  });
  test("a friend's dish makes the old confirmation id useless", async () => {
    const h = await host();
    const { confirmation_id } = await h.call("preview_order");
    expect((await h.add({ dish_id: second.id })).status).toBe(201);
    expect((await h.call("place_order", { confirmation_id })).error.code).toBe("CART_CHANGED");
  });
  test("the page shows no address, and closes after the order", async () => {
    const h = await host();
    expect(JSON.stringify(await (await groupPage(new Request("http://t/"), h.ctx)).json())).not.toContain("MG Road");
    await h.call("place_order", { confirmation_id: (await h.call("preview_order")).confirmation_id });
    expect((await h.add({ dish_id: second.id })).status).toBe(404);
  });
});
