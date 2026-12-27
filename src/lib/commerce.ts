/**
 * Twiggy Commerce: search, menus, carts, orders.
 * The REST routes, the MCP server and Genie all call these functions, so every
 * guardrail lives here once and no client (or LLM) can go around it.
 */
import { createHash, randomBytes } from "node:crypto";
import { getDb, type Queryable } from "./db";
import {
  CONFIRMATION_TTL_MINUTES, HIGH_VALUE_LIMIT, MAX_QUANTITY,
  canCancel, dietAllows, distanceKm, normaliseAllergens, orderStatus, orderTimeline, resolveCity, safeDescription, safetyBlock,
  travelMinutes, uncheckableAllergens, type Diet, type DishFacts,
} from "./domain";

export type User = {
  id: string; email: string; name: string; city: string; area: string; address: string;
  lat: number; lng: number; diet: Diet; allergens: string[]; budget: number;
};

/** An expected, explainable refusal. The code is stable so agents and tests can rely on it. */
export class CommerceError extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
  }
}

/** The refusal to show for an error, or null when it is a real failure that must be logged. */
export function asRefusal(error: unknown): CommerceError | null {
  if (error instanceof CommerceError) return error;
  // Postgres code 22021: text it cannot store, such as a NUL character.
  return (error as { code?: unknown } | null)?.code === "22021" ? new CommerceError("INVALID_INPUT", "The text contains a character that is not allowed.", 400) : null;
}

type RestaurantRow = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean;
};
type DishRow = DishFacts & {
  id: string; restaurant_id: string; spice_level: number; price: number; prep_minutes: number; rating: number;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

function travelTo(user: User, r: { lat: number; lng: number }) {
  return travelMinutes(distanceKm(user.lat, user.lng, r.lat, r.lng));
}

function dishView(d: DishRow, travel: number) {
  return {
    dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
    spice_level: d.spice_level, allergens: d.allergens, rating: round1(d.rating), eta_minutes: d.prep_minutes + travel,
  };
}

// ---------- Search and menu ----------

export type SearchInput = {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; exclude_allergens?: string[];
  include_closed?: boolean; sort_by?: "rating" | "price" | "eta"; limit?: number;
};

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

/** 0: the dish name has every word. 1: dish name and cuisine together. 2: the restaurant name. null: no match. */
function matchTier(wanted: string[], dishName: string, r: RestaurantRow): number | null {
  const texts = [dishName, `${dishName} ${r.cuisine}`, r.name];
  const tier = texts.findIndex((text) => {
    const has = words(text);
    return wanted.every((w) => has.includes(w));
  });
  return tier === -1 ? null : tier;
}

/** Says why a search is empty, so an agent can answer at once instead of guessing with more searches. */
async function explainEmpty(user: User, input: SearchInput): Promise<string> {
  const { query, cuisine, exclude_allergens } = input;
  // The relaxed search below sets none of these, so this runs at most once.
  const filtered = [input.max_price, input.min_rating, input.max_eta_minutes, input.min_spice, input.max_spice].some((v) => v !== undefined);
  if (filtered) {
    const relaxed: Awaited<ReturnType<typeof searchRestaurants>> = await searchRestaurants(user, { query, cuisine, exclude_allergens, sort_by: "price", limit: 1 });
    const cheapest = relaxed.restaurants[0]?.top_dishes[0];
    if (cheapest) return `Nothing fits every filter. Without the price, time, spice and rating filters the cheapest is ${cheapest.name} (${cheapest.dish_id}) at ₹${cheapest.price}, ${cheapest.eta_minutes} minutes.`;
  }
  const db = await getDb();
  const { rows } = await db.query<{ cuisine: string }>("SELECT DISTINCT cuisine FROM restaurants WHERE city = $1 AND is_open ORDER BY cuisine", [user.city]);
  return `No open restaurant in ${user.city} has this for this user, so more searches for it will not help. Cuisines here: ${rows.map((r) => r.cuisine).join(", ")}. Offer an alternative; do not invent dishes.`;
}

/** Words that describe a dish but are never part of its name. Left in the query they would match nothing. */
const DESCRIPTIVE = new Set(words("food dish meal breakfast lunch dinner snack something spicy light vegetarian jain"));

/** Moves the meaning of descriptive words from the text to real filters: "jain food" becomes a Jain filter. */
function readQuery(input: SearchInput) {
  const all = words(input.query ?? "");
  const said = (word: string) => all.includes(words(word)[0]);
  const named = all.filter((w) => !DESCRIPTIVE.has(w));
  return {
    // No dish has "sweet" in its name, so on its own it means the cuisine Desserts.
    wanted: named.join() === "sweet" ? words("Desserts") : named,
    jainOnly: said("jain"),
    vegOnly: input.veg_only || said("vegetarian"),
    minSpice: input.min_spice ?? (said("spicy") ? 3 : null),
  };
}

export async function searchRestaurants(user: User, input: SearchInput) {
  const { wanted, jainOnly, vegOnly, minSpice } = readQuery(input);
  const db = await getDb();
  const { rows } = await db.query<DishRow & { r: RestaurantRow }>(
    `SELECT d.*, to_jsonb(r) AS r FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = $1 AND (r.is_open OR $2::boolean)
       AND ($3::numeric IS NULL OR d.price <= $3) AND ($4::numeric IS NULL OR r.rating::numeric >= $4)
       AND ($5::numeric IS NULL OR d.spice_level >= $5) AND ($6::numeric IS NULL OR d.spice_level <= $6)
       AND (NOT $7::boolean OR d.veg_type = 'veg')`,
    [user.city, input.include_closed ?? false, input.max_price ?? null, input.min_rating ?? null,
      minSpice, input.max_spice ?? null, vegOnly ?? false],
  );

  const cuisine = words(input.cuisine ?? "");
  const allergens = [...new Set([...user.allergens, ...normaliseAllergens(input.exclude_allergens ?? [])])];
  const blocked = new Map<string, string>();
  const safe: { row: DishRow & { r: RestaurantRow }; travel: number; tier: number }[] = [];
  const groups = new Map<string, { r: RestaurantRow; travel: number; dishes: DishRow[] }>();

  for (const row of rows) {
    const tier = matchTier(wanted, row.name, row.r);
    if (tier === null || (jainOnly && !dietAllows("jain", row))) continue;
    const restaurantCuisine = words(row.r.cuisine);
    if (!cuisine.every((w) => restaurantCuisine.includes(w))) continue;
    const travel = travelTo(user, row.r);
    if (input.max_eta_minutes && row.prep_minutes + travel > input.max_eta_minutes) continue;
    const block = safetyBlock(user.diet, allergens, row);
    if (block) {
      blocked.set(row.name.replace(/ \((Combo|Large|Regular|Special)\)$/, ""), block.message);
      continue;
    }
    safe.push({ row, travel, tier });
  }
  // Only the best kind of match counts: "dosa" must not return a brownie from Dosa Junction.
  const best = Math.min(...safe.map((s) => s.tier));
  for (const { row, travel, tier } of safe) {
    if (tier !== best) continue;
    const group = groups.get(row.r.id) ?? { r: row.r, travel, dishes: [] };
    group.dishes.push(row);
    groups.set(row.r.id, group);
  }

  const sortBy = input.sort_by ?? "rating";
  const dishOrder = (a: DishRow, b: DishRow) =>
    sortBy === "price" ? a.price - b.price : sortBy === "eta" ? a.prep_minutes - b.prep_minutes : b.rating - a.rating;
  const results = [...groups.values()].map(({ r, travel, dishes }) => {
    dishes.sort(dishOrder);
    return {
      restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: round1(r.rating), is_open: r.is_open,
      ...safeDescription(r.description),
      travel_minutes: travel, matching_dish_count: dishes.length,
      top_dishes: dishes.slice(0, 4).map((d) => dishView(d, travel)),
    };
  });
  results.sort((a, b) =>
    sortBy === "price" ? a.top_dishes[0].price - b.top_dishes[0].price
      : sortBy === "eta" ? a.top_dishes[0].eta_minutes - b.top_dishes[0].eta_minutes
        : b.rating - a.rating);

  const notes: string[] = [];
  if (blocked.size) notes.push(`Hidden for this user's safety: ${[...blocked.values()].slice(0, 5).join(" ")}`);
  if (!results.length) notes.push(await explainEmpty(user, input));
  const unknown = uncheckableAllergens(allergens);
  if (unknown.length) notes.push(`Twiggy has no data for these allergens, so tell the user they are not checked: ${unknown.join(", ")}.`);
  return { city: user.city, total_restaurants: results.length, restaurants: results.slice(0, input.limit ?? 5), notes };
}

async function findRestaurant(q: Queryable, id: string) {
  const { rows } = await q.query<RestaurantRow>("SELECT * FROM restaurants WHERE id = $1", [id]);
  if (!rows[0]) throw new CommerceError("RESTAURANT_NOT_FOUND", `No restaurant with id ${id}.`, 404);
  return rows[0];
}

export async function getMenu(user: User, restaurantId: string) {
  const db = await getDb();
  const r = await findRestaurant(db, restaurantId);
  const { rows } = await db.query<DishRow>("SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id", [r.id]);
  const travel = travelTo(user, r);
  return {
    restaurant: {
      restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: round1(r.rating),
      is_open: r.is_open, open_hours: r.open_hours, ...safeDescription(r.description),
    },
    dishes: rows.map((d) => {
      const block = safetyBlock(user.diet, user.allergens, d);
      return { ...dishView(d, travel), allowed_for_user: !block, blocked_reason: block?.message ?? null };
    }),
  };
}

// ---------- Cart ----------

type CartLine = DishRow & { quantity: number };

async function loadCart(q: Queryable, user: User) {
  const { rows } = await q.query<CartLine>(
    `SELECT d.*, c.quantity FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $1 ORDER BY d.id`, [user.id]);
  const restaurant = rows.length ? await findRestaurant(q, rows[0].restaurant_id) : null;
  return { lines: rows, restaurant, total: rows.reduce((sum, l) => sum + l.price * l.quantity, 0) };
}
type Cart = Awaited<ReturnType<typeof loadCart>>;

function cartView(user: User, cart: Cart) {
  const travel = cart.restaurant ? travelTo(user, cart.restaurant) : 0;
  const prep = Math.max(0, ...cart.lines.map((l) => l.prep_minutes));
  const warnings: string[] = [];
  if (cart.total > user.budget) warnings.push(`Total ₹${cart.total} is over the user's default budget of ₹${user.budget}. Tell the user, or pick something cheaper.`);
  if (cart.total > HIGH_VALUE_LIMIT) warnings.push(`Total is above ₹${HIGH_VALUE_LIMIT}: the user must confirm a second time.`);
  return {
    restaurant: cart.restaurant && { restaurant_id: cart.restaurant.id, name: cart.restaurant.name },
    items: cart.lines.map((l) => ({
      dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price, line_total: l.price * l.quantity,
      veg_type: l.veg_type, spice_level: l.spice_level, allergens: l.allergens,
    })),
    total: cart.total, eta_minutes: cart.lines.length ? prep + travel : null, warnings,
  };
}

/** Rules every cart must pass. Runs on add, on preview and again on place_order. */
function assertOrderable(user: User, restaurant: RestaurantRow, dishes: DishRow[], extraAllergens: string[] = []) {
  if (!restaurant.is_open) throw new CommerceError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`);
  if (restaurant.city !== user.city) {
    throw new CommerceError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city}; this user's address is in ${user.city}.`);
  }
  for (const dish of dishes) {
    const block = safetyBlock(user.diet, [...user.allergens, ...extraAllergens], dish);
    if (block) throw new CommerceError(block.code, `${block.message} It was not added or ordered. Suggest a safe alternative.`);
  }
}

export type AddInput = {
  dish_id: string; quantity?: number; mode?: "add" | "set"; replace_cart?: boolean; exclude_allergens?: string[];
};

/** mode "add" adds to what is there; "set" makes the quantity exact, and 0 removes the dish. */
export async function addToCart(user: User, input: AddInput) {
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? "add";
  if (!Number.isInteger(quantity) || quantity < (mode === "set" ? 0 : 1) || quantity > MAX_QUANTITY) {
    throw new CommerceError("INVALID_QUANTITY", `Quantity must be between 1 and ${MAX_QUANTITY} (0 only with mode "set", to remove).`, 400);
  }
  const db = await getDb();
  return db.tx(async (q) => {
    await lockCart(q, user);
    const { rows } = await q.query<DishRow>("SELECT * FROM dishes WHERE id = $1", [input.dish_id]);
    const dish = rows[0];
    if (!dish) throw new CommerceError("DISH_NOT_FOUND", `No dish with id ${input.dish_id}. Use ids from search_restaurants or get_menu.`, 404);

    if (quantity === 0) {
      await q.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [user.id, dish.id]);
      return cartView(user, await loadCart(q, user));
    }
    assertOrderable(user, await findRestaurant(q, dish.restaurant_id), [dish], normaliseAllergens(input.exclude_allergens ?? []));

    const cart = await loadCart(q, user);
    if (cart.restaurant && cart.restaurant.id !== dish.restaurant_id) {
      if (!input.replace_cart) {
        throw new CommerceError("DIFFERENT_RESTAURANT",
          `The cart has items from ${cart.restaurant.name}. One order is from one restaurant. Ask the user, then retry with replace_cart true.`);
      }
      await q.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
      cart.lines = [];
    }
    const existing = cart.lines.find((l) => l.id === dish.id)?.quantity ?? 0;
    const next = mode === "set" ? quantity : existing + quantity;
    if (next > MAX_QUANTITY) throw new CommerceError("INVALID_QUANTITY", `At most ${MAX_QUANTITY} of one dish per order.`, 400);
    await q.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`, [user.id, dish.id, next]);
    return cartView(user, await loadCart(q, user));
  });
}

/** Creates the cart row if needed and locks it, so two requests for one user run one after the other. */
async function lockCart(q: Queryable, user: User) {
  await q.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [user.id]);
  await q.query("SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [user.id]);
}

export async function viewCart(user: User) {
  return cartView(user, await loadCart(await getDb(), user));
}

// ---------- Preview and order ----------

/** Changes if any dish, quantity, price or the address changes. */
function fingerprint(user: User, cart: Cart) {
  const lines = cart.lines.map((l) => `${l.id}x${l.quantity}@${l.price}`).join("|");
  return createHash("sha256").update(`${user.id}#${user.address}#${lines}`).digest("hex");
}

export async function previewOrder(user: User, input: { max_total?: number } = {}) {
  const db = await getDb();
  const cart = await loadCart(db, user);
  if (!cart.restaurant) throw new CommerceError("CART_EMPTY", "The cart is empty. Add a dish first.");
  assertOrderable(user, cart.restaurant, cart.lines);
  if (input.max_total !== undefined && cart.total > input.max_total) {
    throw new CommerceError("OVER_REQUESTED_BUDGET", `Total ₹${cart.total} is above the user's limit of ₹${input.max_total}. Pick something cheaper.`);
  }
  const id = `cnf_${randomBytes(18).toString("base64url")}`;
  const { rows } = await db.query<{ expires_at: Date }>(
    `INSERT INTO previews (id, user_id, fingerprint, total, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5)) RETURNING expires_at`,
    [id, user.id, fingerprint(user, cart), cart.total, CONFIRMATION_TTL_MINUTES]);
  return {
    confirmation_id: id, expires_at: rows[0].expires_at.toISOString(), ...cartView(user, cart),
    delivery_address: user.address, over_budget: cart.total > user.budget, requires_second_confirmation: cart.total > HIGH_VALUE_LIMIT,
    next_step: "Show this preview to the user. Call place_order only after they clearly say yes.",
  };
}

type PreviewRow = {
  id: string; fingerprint: string; total: number; created_at: Date; expires_at: Date; high_value_asked_at: Date | null; used_at: Date | null;
};

export type PlaceInput = {
  confirmation_id: string; confirm_high_value?: boolean; confirm_over_budget?: boolean;
  /** Set by Genie only: the user's current message arrived at this time, so consent must refer to something shown earlier. */
  turnStartedAt?: Date;
};

/** The newest preview that still matches the cart, so an agent that lost its chat history can still act on a "yes". */
export async function openPreview(user: User): Promise<{ confirmation_id: string; total: number } | null> {
  const db = await getDb();
  const cart = await loadCart(db, user);
  if (!cart.restaurant) return null;
  const { rows } = await db.query<PreviewRow>(
    "SELECT * FROM previews WHERE user_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1", [user.id]);
  return rows[0]?.fingerprint === fingerprint(user, cart) ? { confirmation_id: rows[0].id, total: rows[0].total } : null;
}

export async function placeOrder(user: User, input: PlaceInput) {
  const db = await getDb();
  // The outcome is returned, not thrown, when we must keep a write (high_value_asked_at) while refusing.
  const outcome = await db.tx(async (q) => {
    await lockCart(q, user);
    const { rows } = await q.query<PreviewRow>("SELECT * FROM previews WHERE id = $1 AND user_id = $2 FOR UPDATE", [input.confirmation_id, user.id]);
    const preview = rows[0];
    if (!preview) throw new CommerceError("INVALID_CONFIRMATION", "Unknown confirmation id. Call preview_order and show it to the user first.");
    if (preview.used_at) throw new CommerceError("CONFIRMATION_USED", "This confirmation id was already used. Each one places a single order.");
    if (preview.expires_at <= new Date()) throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Preview the order again.");
    if (input.turnStartedAt && preview.created_at >= input.turnStartedAt) {
      throw new CommerceError("AWAITING_USER_YES", "The user has not seen this preview yet. Show it and wait for their next message.");
    }

    const cart = await loadCart(q, user);
    if (!cart.restaurant || fingerprint(user, cart) !== preview.fingerprint) {
      throw new CommerceError("CART_CHANGED", "The cart, a price or the address changed after the preview. Preview the order again.");
    }
    assertOrderable(user, cart.restaurant, cart.lines);

    // Above the high-value limit the stricter rule below applies instead.
    if (cart.total > user.budget && cart.total <= HIGH_VALUE_LIMIT && !input.confirm_over_budget) {
      throw new CommerceError("OVER_BUDGET_CONFIRMATION_REQUIRED",
        `Not placed. ₹${cart.total} is over the user's default budget of ₹${user.budget}. Choose something cheaper, or call again with confirm_over_budget true if the user knows it is over budget and still agreed.`);
    }
    if (cart.total > HIGH_VALUE_LIMIT) {
      const asked = preview.high_value_asked_at;
      const answered = asked && (!input.turnStartedAt || asked < input.turnStartedAt);
      if (!input.confirm_high_value || !answered) {
        if (!asked) await q.query("UPDATE previews SET high_value_asked_at = now() WHERE id = $1", [preview.id]);
        return { refused: new CommerceError("HIGH_VALUE_CONFIRMATION_REQUIRED",
          `Not placed. ₹${cart.total} is above ₹${HIGH_VALUE_LIMIT}. Ask the user again; after a second yes, call place_order with the same confirmation_id and confirm_high_value true.`) };
      }
    }

    const view = cartView(user, cart);
    const order = {
      id: `ord_${randomBytes(9).toString("base64url")}`,
      prep: Math.max(...cart.lines.map((l) => l.prep_minutes)), travel: travelTo(user, cart.restaurant),
    };
    await q.query("UPDATE previews SET used_at = now() WHERE id = $1", [preview.id]);
    await q.query(
      `INSERT INTO orders (id, user_id, confirmation_id, restaurant_id, items, total, address, prep_minutes, travel_minutes)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
      [order.id, user.id, preview.id, cart.restaurant.id, JSON.stringify(view.items), cart.total, user.address, order.prep, order.travel]);
    await q.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
    await q.query("UPDATE group_links SET closed_at = now() WHERE user_id = $1 AND closed_at IS NULL", [user.id]);
    return { orderId: order.id };
  });
  if (outcome.refused) throw outcome.refused;
  return trackOrder(user, outcome.orderId);
}

type OrderRow = {
  id: string; restaurant_name: string; items: { dish_id: string; name: string; quantity: number; line_total: number }[]; total: number; address: string;
  prep_minutes: number; travel_minutes: number; placed_at: Date; cancelled_at: Date | null;
};
const ORDER_SELECT = "SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id";

function orderView(o: OrderRow) {
  const status = orderStatus(o);
  const now = new Date();
  return {
    order_id: o.id, status, restaurant: o.restaurant_name,
    items: o.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, line_total: i.line_total })),
    total: o.total, delivery_address: o.address, eta_minutes: o.prep_minutes + o.travel_minutes,
    placed_at: o.placed_at.toISOString(), can_cancel: canCancel(status),
    timeline: orderTimeline(o).map((s) => ({ status: s.status, at: s.at.toISOString(), done: !o.cancelled_at && s.at <= now })),
  };
}

/** Without an id, returns the user's latest order. */
export async function trackOrder(user: User, orderId?: string) {
  const db = await getDb();
  const { rows } = await db.query<OrderRow>(
    `${ORDER_SELECT} WHERE o.user_id = $1 AND ($2::text IS NULL OR o.id = $2) ORDER BY o.placed_at DESC LIMIT 1`, [user.id, orderId ?? null]);
  if (!rows[0]) throw new CommerceError("ORDER_NOT_FOUND", "This user has no such order.", 404);
  return orderView(rows[0]);
}

export async function listOrders(user: User, limit = 5) {
  const db = await getDb();
  const { rows } = await db.query<OrderRow>(`${ORDER_SELECT} WHERE o.user_id = $1 ORDER BY o.placed_at DESC LIMIT $2`, [user.id, limit]);
  return rows.map(orderView);
}

export async function cancelOrder(user: User, orderId: string) {
  const current = await trackOrder(user, orderId);
  if (!current.can_cancel) throw new CommerceError("TOO_LATE_TO_CANCEL", `The order is ${current.status} and can no longer be cancelled.`);
  const db = await getDb();
  await db.query("UPDATE orders SET cancelled_at = now() WHERE id = $1 AND user_id = $2 AND cancelled_at IS NULL", [orderId, user.id]);
  return trackOrder(user, orderId);
}

// ---------- Profile helper ----------

export function cityOrThrow(input: string) {
  const city = resolveCity(input);
  if (!city) throw new CommerceError("UNKNOWN_CITY", "Twiggy delivers in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.", 400);
  return city;
}
