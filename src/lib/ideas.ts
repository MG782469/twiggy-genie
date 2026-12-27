import type { User } from "./commerce";
import { getDb } from "./db";
import { AREAS, safetyBlock, type DishFacts } from "./domain";

export type Weather = { temperature: number; raining: boolean };
const CACHE_MS = 30 * 60_000;
const cache = new Map<string, { at: number; weather: Promise<Weather | null> }>();

async function fetchWeather(city: string): Promise<Weather | null> {
  const { lat, lng } = AREAS[city][0];
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`, { signal: AbortSignal.timeout(5000) });
    const { current } = await res.json();
    if (typeof current?.temperature_2m === "number") return { temperature: Math.round(current.temperature_2m), raining: current.precipitation > 0 };
  } catch { /* handled below */ }
  cache.delete(city); // try again next time
  return null;
}

/**
 * Open-Meteo needs no key. Only the city centre is sent, never the user's
 * address. If it is slower than waitMs the caller goes on without weather, and
 * the answer is cached for the next call.
 */
async function weatherIn(city: string, waitMs: number): Promise<Weather | null> {
  if (process.env.VITEST || process.env.PGLITE_IN_MEMORY) return null; // tests and evals must not depend on the weather
  let hit = cache.get(city);
  if (!hit || Date.now() - hit.at > CACHE_MS) {
    hit = { at: Date.now(), weather: fetchWeather(city) };
    cache.set(city, hit);
  }
  return Promise.race([hit.weather, new Promise<null>((resolve) => setTimeout(resolve, waitMs, null))]);
}

/** Pure: which dishes suit this hour and weather, best first. */
export function cravings(hour: number, weather: Weather | null): { moment: string; dishes: string[] } {
  const [time, usual] =
    hour >= 5 && hour < 11 ? ["morning", ["Idli Sambar", "Masala Dosa", "Aloo Paratha", "Rava Upma"]] as const
    : hour >= 11 && hour < 16 ? ["afternoon", ["Veg Thali", "Hyderabadi Chicken Biryani", "Paneer Biryani", "Lemon Rice", "Dal Makhani"]] as const
    : hour >= 16 && hour < 19 ? ["evening", ["Vada Pav", "Bhel Puri", "Chicken Kathi Roll", "Medu Vada", "Sprouts Chaat"]] as const
    : hour >= 19 && hour < 23 ? ["evening", ["Butter Chicken", "Paneer Butter Masala", "Veg Hakka Noodles", "Dal Makhani", "Millet Khichdi"]] as const
    : ["night", ["Egg Fried Rice", "Veg Hakka Noodles", "Chocolate Brownie", "Gulab Jamun", "Jeera Rice"]] as const;
  if (weather?.raining) return { moment: `rainy ${time}`, dishes: ["Pav Bhaji", "Medu Vada", "Veg Manchurian", ...usual] };
  if (weather && weather.temperature <= 18) return { moment: `cold ${time}`, dishes: ["Gulab Jamun", "Aloo Paratha", "Rogan Josh", "Dal Makhani", ...usual] };
  if (weather && weather.temperature >= 33) return { moment: `hot ${time}`, dishes: ["Fruit Custard", "Quinoa Salad", "Lemon Rice", "Bhel Puri", ...usual] };
  return { moment: time, dishes: [...usual] };
}

/** Suggestions that an open restaurant in the city really sells, within budget and safe for this user. */
export async function ideasFor(user: User, { now = new Date(), waitMs = 4000 } = {}) {
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false })) % 24;
  const weather = await weatherIn(user.city, waitMs);
  const { moment, dishes } = cravings(hour, weather);
  const db = await getDb();
  const { rows } = await db.query<DishFacts>(
    "SELECT d.name, d.veg_type, d.jain_friendly, d.allergens FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1 AND r.is_open AND d.price <= $2 ORDER BY d.rating DESC, d.id",
    [user.city, user.budget]);
  const safe = rows.filter((d) => !safetyBlock(user.diet, user.allergens, d));
  // The best-rated safe dishes fill the list when few of the usual ones fit, as for a Jain lunch.
  const topRated = safe.map((d) => d.name.replace(/ \(.*\)$/, ""));
  const available = [...new Set([...dishes.filter((name) => safe.some((d) => d.name.startsWith(name))), ...topRated])];
  return { moment, temperature: weather?.temperature ?? null, dishes: available.slice(0, 3) };
}
export type Ideas = Awaited<ReturnType<typeof ideasFor>>;
