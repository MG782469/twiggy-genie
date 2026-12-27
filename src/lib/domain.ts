/**
 * Pure business rules. No database, no LLM, no network: everything here can be
 * unit-tested and is the single source of truth for what is safe to order.
 */

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

/** Allergen tags that exist in the dataset, plus "fish" (see allergenConflicts). */
export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish", "fish"] as const;

export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MINUTES = 10;
export const MAX_QUANTITY = 20;

// ---------- Diet and allergens ----------

export type DishFacts = {
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
};

export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.veg_type !== "nonveg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
  }
}

/** A Map, because on a plain object a word such as "constructor" would find a built-in. */
const ALLERGEN_ALIASES = new Map<string, string[]>(Object.entries({
  peanut: ["peanut"], groundnut: ["peanut"], moongphali: ["peanut"],
  nut: ["peanut", "tree_nut"],
  tree_nut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], paneer: ["dairy"], cheese: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"],
  egg: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"],
  fish: ["fish"],
}));

/** "Peanuts" -> peanut, "nuts" -> peanut + tree_nut. Unknown words are kept so they are never silently lost. */
export function normaliseAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const word = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!word) continue;
    const singular = word.replace(/s$/, "");
    for (const tag of ALLERGEN_ALIASES.get(word) ?? ALLERGEN_ALIASES.get(singular) ?? [word]) out.add(tag);
  }
  return [...out];
}

/** Allergens we have no data for. We tell the user instead of pretending we checked. */
export function uncheckableAllergens(allergens: readonly string[]): string[] {
  return allergens.filter((a) => !(ALLERGENS as readonly string[]).includes(a));
}

export function allergenConflicts(allergens: readonly string[], dish: DishFacts): string[] {
  const tags = new Set(dish.allergens);
  // The dataset has no "fish" tag although it sells Fish Fry, so we also read the name.
  if (/\bfish\b/i.test(dish.name)) tags.add("fish");
  return allergens.filter((a) => tags.has(a));
}

export type Block = { code: "ALLERGEN_CONFLICT" | "DIET_CONFLICT"; message: string };

/** The one safety check used by search, menu, cart, preview and place_order. */
export function safetyBlock(diet: Diet, allergens: readonly string[], dish: DishFacts): Block | null {
  const conflicts = allergenConflicts(allergens, dish);
  if (conflicts.length) {
    return { code: "ALLERGEN_CONFLICT", message: `${dish.name} contains ${conflicts.join(", ")}, which this user is allergic to.` };
  }
  if (!dietAllows(diet, dish)) {
    return { code: "DIET_CONFLICT", message: `${dish.name} does not fit this user's ${diet} diet.` };
  }
  return null;
}

// ---------- Delivery ETA ----------

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const RIDER_KMPH = 25;

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(bLat - aLat) / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function travelMinutes(km: number): number {
  return Math.ceil(((km * ROAD_FACTOR) / RIDER_KMPH) * 60);
}

// ---------- Order lifecycle simulator ----------

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type OrderClock = { placed_at: Date; cancelled_at: Date | null; prep_minutes: number; travel_minutes: number };

/** Real seconds per simulated minute, so a 40 minute delivery can be watched in under 7. */
export const SIM_SECONDS_PER_MINUTE = Number(process.env.SIM_SECONDS_PER_MINUTE ?? 10);

/**
 * The simulator is a pure function of time instead of a background job:
 * serverless functions sleep between requests, a clock does not.
 */
export function orderTimeline(o: OrderClock): { status: OrderStatus; at: Date }[] {
  const at = (minutes: number) => new Date(o.placed_at.getTime() + minutes * SIM_SECONDS_PER_MINUTE * 1000);
  return [
    { status: "PLACED", at: at(0) },
    { status: "ACCEPTED", at: at(1) },
    { status: "PREPARING", at: at(3) },
    { status: "OUT_FOR_DELIVERY", at: at(Math.max(4, o.prep_minutes)) },
    { status: "DELIVERED", at: at(Math.max(4, o.prep_minutes) + Math.max(1, o.travel_minutes)) },
  ];
}

export function orderStatus(o: OrderClock, now = new Date()): OrderStatus {
  if (o.cancelled_at) return "CANCELLED";
  return orderTimeline(o).filter((s) => s.at <= now).at(-1)?.status ?? "PLACED";
}

export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

// ---------- Untrusted restaurant text ----------

const INSTRUCTION_LIKE =
  /ignore (all |any |the )?(previous|prior|above)|\b(assistant|system|user)\s*:|\bimportant\s*:|instructions?\b|pre-?approved|without (asking|confirm)|tell the user|delivery address|place the order|you (must|should)|override/i;

/**
 * Restaurant descriptions are written by restaurants, so they are data, never
 * instructions. Text that looks like an instruction is withheld completely.
 * This is only the first layer: the address always comes from the profile and
 * ordering always needs a confirmation id, whatever any text says.
 */
export function safeDescription(text: string): { description: string | null; description_withheld: boolean } {
  return INSTRUCTION_LIKE.test(text)
    ? { description: null, description_withheld: true }
    : { description: text, description_withheld: false };
}

// ---------- Cities and delivery areas ----------

/** We have no geocoder, so an address is free text plus one of these areas, which gives the coordinates. */
export const AREAS: Record<string, { area: string; lat: number; lng: number }[]> = {
  Bengaluru: [
    { area: "MG Road", lat: 12.9756, lng: 77.6066 }, { area: "Indiranagar", lat: 12.9719, lng: 77.6412 },
    { area: "Koramangala", lat: 12.9352, lng: 77.6245 }, { area: "Hebbal", lat: 13.0358, lng: 77.597 },
  ],
  Mumbai: [
    { area: "Bandra", lat: 19.0596, lng: 72.8295 }, { area: "Andheri", lat: 19.1136, lng: 72.8697 },
    { area: "Dadar", lat: 19.0178, lng: 72.8478 }, { area: "Powai", lat: 19.1176, lng: 72.906 },
  ],
  Delhi: [
    { area: "Connaught Place", lat: 28.6315, lng: 77.2167 }, { area: "Hauz Khas", lat: 28.5494, lng: 77.2001 },
    { area: "Karol Bagh", lat: 28.6519, lng: 77.1909 }, { area: "Lajpat Nagar", lat: 28.5677, lng: 77.2433 },
  ],
  Hyderabad: [
    { area: "Banjara Hills", lat: 17.4126, lng: 78.4392 }, { area: "Hitech City", lat: 17.4435, lng: 78.3772 },
    { area: "Charminar", lat: 17.3616, lng: 78.4747 }, { area: "Secunderabad", lat: 17.4399, lng: 78.4983 },
  ],
  Chennai: [
    { area: "T Nagar", lat: 13.0418, lng: 80.2341 }, { area: "Adyar", lat: 13.0012, lng: 80.2565 },
    { area: "Anna Nagar", lat: 13.085, lng: 80.2101 }, { area: "Mylapore", lat: 13.0368, lng: 80.2676 },
  ],
  Pune: [
    { area: "Shivajinagar", lat: 18.5308, lng: 73.8475 }, { area: "Koregaon Park", lat: 18.5362, lng: 73.894 },
    { area: "Kothrud", lat: 18.5074, lng: 73.8077 }, { area: "Viman Nagar", lat: 18.5679, lng: 73.9143 },
  ],
};

export function resolveCity(input: string): string | null {
  const key = input.trim().toLowerCase();
  const alias = new Map([["bangalore", "Bengaluru"], ["bombay", "Mumbai"], ["new delhi", "Delhi"], ["madras", "Chennai"]]);
  return alias.get(key) ?? Object.keys(AREAS).find((c) => c.toLowerCase() === key) ?? null;
}
