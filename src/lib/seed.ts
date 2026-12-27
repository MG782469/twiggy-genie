import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "./db";

/** Loads data/*.json. Safe to run again: rows are updated in place, ids never change. */
export async function seedCatalogue(db: Db) {
  const load = (file: string) => readFile(path.join(process.cwd(), "data", file), "utf8");
  await db.query(
    `INSERT INTO restaurants
     SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
     FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text, cuisine text, description text,
       lat float8, lng float8, rating real, open_hours text, is_open boolean, price_band int)
     ON CONFLICT (id) DO UPDATE SET is_open = EXCLUDED.is_open, description = EXCLUDED.description, rating = EXCLUDED.rating`,
    [await load("restaurants.json")],
  );
  await db.query(
    `INSERT INTO dishes
     SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
       ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
     FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text, veg_type text, jain_friendly boolean,
       spice_level int, allergens jsonb, price int, prep_minutes int, rating real)
     ON CONFLICT (id) DO UPDATE SET price = EXCLUDED.price, allergens = EXCLUDED.allergens`,
    [await load("dishes.json")],
  );
}
