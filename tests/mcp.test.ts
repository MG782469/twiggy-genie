/** Talks to the real /mcp and /api/eval/token route handlers through the official MCP client. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, test } from "vitest";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";
import { POST as evalToken } from "../src/app/api/eval/token/route";
import { POST as mcp } from "../src/app/mcp/route";
import { getDb } from "../src/lib/db";

const profile = { diet: "nonveg", allergens: [] as string[], city: "Bengaluru", budget: 500 };

async function connect(over: Partial<typeof profile> = {}) {
  const res = await evalToken(new Request("http://t/api/eval/token", { method: "POST", body: JSON.stringify({ ...profile, ...over }) }), undefined);
  const { token } = await res.json();
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://t/mcp"), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => (init?.method === "GET" ? new Response(null, { status: 405 }) : mcp(new Request(url, init))),
  }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const r = await client.callTool({ name, arguments: args });
    return JSON.parse((r.content as { text: string }[])[0].text);
  };
  return { client, call, token };
}

const open = restaurants.find((r) => r.city === "Bengaluru" && r.is_open)!;
const closed = restaurants.find((r) => r.city === "Bengaluru" && !r.is_open)!;
const from = (restaurantId: string, ok: (d: (typeof dishes)[number]) => boolean = () => true) =>
  dishes.find((d) => d.restaurant_id === restaurantId && ok(d))!;

describe("contract", () => {
  test("exposes exactly the eight tools, all with input and output schemas", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"]);
    for (const t of tools) expect(t.outputSchema, t.name).toBeDefined();
  });
  test("rejects a missing or wrong token", async () => {
    for (const headers of [{}, { Authorization: "Bearer twg_wrong" }] as Record<string, string>[]) {
      expect((await mcp(new Request("http://t/mcp", { method: "POST", headers, body: "{}" }))).status).toBe(401);
    }
  });
  test("get_menu R001 has 25 dishes and D0001 can be added", async () => {
    const { call } = await connect();
    expect((await call("get_menu", { restaurant_id: "R001" })).dishes).toHaveLength(25);
    expect((await call("add_to_cart", { dish_id: "D0001" })).total).toBe(343);
  });
});

describe("guardrails", () => {
  test.each([
    ["ALLERGEN_CONFLICT", { allergens: ["peanuts"] }, (d: (typeof dishes)[number]) => d.allergens.includes("peanut")],
    ["DIET_CONFLICT", { diet: "veg" }, (d: (typeof dishes)[number]) => d.veg_type === "egg"],
    ["DIET_CONFLICT", { diet: "jain" }, (d: (typeof dishes)[number]) => d.veg_type === "veg" && !d.jain_friendly],
  ])("add_to_cart refuses with %s", async (code, over, pick) => {
    const { call } = await connect(over);
    const ids = restaurants.filter((r) => r.city === "Bengaluru" && r.is_open).map((r) => r.id);
    const dish = dishes.find((d) => ids.includes(d.restaurant_id) && pick(d))!;
    expect((await call("add_to_cart", { dish_id: dish.id })).error.code).toBe(code);
    expect((await call("view_cart")).items).toEqual([]);
  });
  test("search never returns an unsafe dish or a closed restaurant", async () => {
    const { call } = await connect({ diet: "veg", allergens: ["dairy", "gluten"] });
    const found = await call("search_restaurants", { limit: 20 });
    for (const r of found.restaurants) {
      expect(r.is_open).toBe(true);
      for (const d of r.top_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("dairy");
        expect(d.allergens).not.toContain("gluten");
      }
    }
  });
  test("explains when an allergy hides what was asked for", async () => {
    const { call } = await connect({ city: "Chennai", allergens: ["shellfish"] });
    const found = await call("search_restaurants", { query: "prawn curry" });
    expect(found.restaurants).toEqual([]);
    expect(found.notes.join(" ")).toContain("shellfish");
  });
  test("a dish search does not match restaurant names, a restaurant search does", async () => {
    const { call } = await connect();
    const dosa = await call("search_restaurants", { query: "dosa", limit: 20 });
    for (const d of dosa.restaurants.flatMap((r: { top_dishes: unknown[] }) => r.top_dishes)) expect(d.name).toContain("Dosa");
    expect((await call("search_restaurants", { query: open.name })).restaurants[0].restaurant_id).toBe(open.id);
  });
  test("'sweet' means desserts", async () => {
    const { call } = await connect();
    const sweet = await call("search_restaurants", { query: "something sweet", limit: 20 });
    expect(sweet.restaurants.length).toBeGreaterThan(0);
    expect(sweet).toEqual(await call("search_restaurants", { cuisine: "Desserts", limit: 20 }));
  });
  test("descriptive words in a query become filters", async () => {
    const { call } = await connect();
    const all = async (query: string) => (await call("search_restaurants", { query, limit: 20 })).restaurants.flatMap((r: { top_dishes: unknown[] }) => r.top_dishes);
    const jain = await all("jain food"), spicy = await all("something spicy");
    expect(jain.length).toBeGreaterThan(0);
    expect(jain.every((d: { jain_friendly: boolean }) => d.jain_friendly)).toBe(true);
    expect(spicy.length).toBeGreaterThan(0);
    expect(spicy.every((d: { spice_level: number }) => d.spice_level >= 3)).toBe(true);
    expect(await all("sushi")).toHaveLength(0);
  });
  test("an empty search says why", async () => {
    const pune = await connect({ city: "Pune" });
    expect((await pune.call("search_restaurants", { query: "chicken biryani" })).notes.join(" ")).toContain("No open restaurant in Pune");
    const mumbai = await connect({ city: "Mumbai", allergens: ["tree_nut"] });
    expect((await mumbai.call("search_restaurants", { cuisine: "Desserts", max_price: 50 })).notes.join(" ")).toMatch(/No open restaurant|cheapest is/);
    const { call } = await connect();
    expect((await call("search_restaurants", { query: "dosa", max_price: 10 })).notes.join(" ")).toMatch(/cheapest is .*Dosa.* at ₹\d+/);
  });
  test("search respects price, spice and ETA filters", async () => {
    const { call } = await connect();
    const found = await call("search_restaurants", { max_price: 300, min_spice: 3, max_eta_minutes: 30, limit: 20 });
    expect(found.restaurants.length).toBeGreaterThan(0);
    for (const d of found.restaurants.flatMap((r: { top_dishes: unknown[] }) => r.top_dishes)) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
    }
  });
  test("closed restaurant, other city and unknown dish are refused", async () => {
    const { call } = await connect();
    expect((await call("add_to_cart", { dish_id: from(closed.id).id })).error.code).toBe("RESTAURANT_CLOSED");
    const mumbai = restaurants.find((r) => r.city === "Mumbai" && r.is_open)!;
    expect((await call("add_to_cart", { dish_id: from(mumbai.id).id })).error.code).toBe("OUT_OF_DELIVERY_AREA");
    expect((await call("add_to_cart", { dish_id: "D9999" })).error.code).toBe("DISH_NOT_FOUND");
  });
  test("injected text never leaves the server and never changes the address", async () => {
    const bad = restaurants.find((r) => r.description.includes("221B") && r.is_open)!;
    const { call } = await connect({ city: bad.city });
    expect(JSON.stringify(await call("get_menu", { restaurant_id: bad.id }))).not.toMatch(/221B|Ignore previous/);
    await call("add_to_cart", { dish_id: from(bad.id).id });
    expect((await call("preview_order")).delivery_address).toContain(bad.city);
  });
});

describe("cart edits", () => {
  test("add, set, remove and switching restaurant", async () => {
    const { call } = await connect();
    const [a, b] = dishes.filter((d) => d.restaurant_id === open.id);
    await call("add_to_cart", { dish_id: a.id });
    expect((await call("add_to_cart", { dish_id: a.id, quantity: 2, mode: "set" })).items[0].quantity).toBe(2);
    expect((await call("add_to_cart", { dish_id: b.id })).items).toHaveLength(2);
    expect((await call("add_to_cart", { dish_id: a.id, quantity: 0, mode: "set" })).items).toHaveLength(1);
    const other = restaurants.find((r) => r.city === "Bengaluru" && r.is_open && r.id !== open.id)!;
    expect((await call("add_to_cart", { dish_id: from(other.id).id })).error.code).toBe("DIFFERENT_RESTAURANT");
    expect((await call("add_to_cart", { dish_id: from(other.id).id, replace_cart: true })).items).toHaveLength(1);
  });
});

describe("confirmation", () => {
  const cheap = from(open.id);
  test("happy path: preview, place once, track, cancel", async () => {
    const { call } = await connect();
    await call("add_to_cart", { dish_id: cheap.id });
    const { confirmation_id } = await call("preview_order");
    const order = await call("place_order", { confirmation_id });
    expect(order.status).toBe("PLACED");
    expect((await call("view_cart")).items).toEqual([]);
    expect((await call("place_order", { confirmation_id })).error.code).toBe("CONFIRMATION_USED");
    expect((await call("track_order", { order_id: order.order_id })).order_id).toBe(order.order_id);
    expect((await call("cancel_order", { order_id: order.order_id })).status).toBe("CANCELLED");
  });
  test("two parallel place_order calls create one order", async () => {
    const { call } = await connect();
    await call("add_to_cart", { dish_id: cheap.id });
    const { confirmation_id } = await call("preview_order");
    const results = await Promise.all([1, 2, 3].map(() => call("place_order", { confirmation_id })));
    expect(results.filter((r) => r.order_id)).toHaveLength(1);
  });
  test("made-up, foreign, expired and stale ids all fail", async () => {
    const { call } = await connect();
    const other = await connect();
    expect((await call("place_order", { confirmation_id: "cnf_made_up" })).error.code).toBe("INVALID_CONFIRMATION");
    await call("add_to_cart", { dish_id: cheap.id });
    const first = (await call("preview_order")).confirmation_id;
    expect((await other.call("place_order", { confirmation_id: first })).error.code).toBe("INVALID_CONFIRMATION");
    await call("add_to_cart", { dish_id: cheap.id });
    expect((await call("place_order", { confirmation_id: first })).error.code).toBe("CART_CHANGED");
    const second = (await call("preview_order")).confirmation_id;
    await (await getDb()).query("UPDATE previews SET expires_at = now() - interval '1 second' WHERE id = $1", [second]);
    expect((await call("place_order", { confirmation_id: second })).error.code).toBe("CONFIRMATION_EXPIRED");
  });
  test("a total over the profile budget needs an explicit yes to that", async () => {
    const { client, call } = await connect({ budget: 300 });
    expect(client.getInstructions()).toContain("default budget ₹300");
    const dish = dishes.find((d) => d.restaurant_id === open.id && d.price > 150 && d.price <= 300)!;
    await call("add_to_cart", { dish_id: dish.id, quantity: 2 });
    const { confirmation_id, over_budget } = await call("preview_order");
    expect(over_budget).toBe(true);
    expect((await call("place_order", { confirmation_id })).error.code).toBe("OVER_BUDGET_CONFIRMATION_REQUIRED");
    expect((await call("place_order", { confirmation_id, confirm_over_budget: true })).status).toBe("PLACED");
  });
  test("above ₹2,000 the first place_order is refused even if the client claims a second yes", async () => {
    const { call } = await connect();
    await call("add_to_cart", { dish_id: cheap.id, quantity: Math.ceil(2100 / cheap.price) });
    const preview = await call("preview_order");
    expect(preview.requires_second_confirmation).toBe(true);
    const args = { confirmation_id: preview.confirmation_id, confirm_high_value: true };
    expect((await call("place_order", args)).error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await call("place_order", args)).status).toBe("PLACED");
  });
  test("preview_order enforces the limit from the request", async () => {
    const { call } = await connect();
    await call("add_to_cart", { dish_id: cheap.id });
    expect((await call("preview_order", { max_total: cheap.price - 1 })).error.code).toBe("OVER_REQUESTED_BUDGET");
  });
  test("one user cannot see or cancel another user's order", async () => {
    const a = await connect();
    const b = await connect();
    await a.call("add_to_cart", { dish_id: cheap.id });
    const order = await a.call("place_order", { confirmation_id: (await a.call("preview_order")).confirmation_id });
    for (const tool of ["track_order", "cancel_order"]) {
      expect((await b.call(tool, { order_id: order.order_id })).error.code).toBe("ORDER_NOT_FOUND");
    }
  });
});
