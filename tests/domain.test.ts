import { describe, expect, test } from "vitest";
import restaurants from "../data/restaurants.json";
import dishes from "../data/dishes.json";
import {
  AREAS, allergenConflicts, canCancel, dietAllows, normaliseAllergens, orderStatus, safeDescription, safetyBlock,
  distanceKm, travelMinutes, SIM_SECONDS_PER_MINUTE, type DishFacts,
} from "../src/lib/domain";

const all = dishes as (DishFacts & { id: string })[];

describe("diet", () => {
  test("veg and jain never allow egg or meat, on the whole dataset", () => {
    for (const d of all) {
      if (d.veg_type !== "veg") expect(dietAllows("veg", d) || dietAllows("jain", d)).toBe(false);
      if (!d.jain_friendly) expect(dietAllows("jain", d)).toBe(false);
      if (d.veg_type === "nonveg") expect(dietAllows("eggetarian", d)).toBe(false);
    }
  });
});

describe("allergens", () => {
  test("normalises everyday words", () => {
    expect(normaliseAllergens(["Peanuts"])).toEqual(["peanut"]);
    expect(normaliseAllergens(["nuts"]).sort()).toEqual(["peanut", "tree_nut"]);
    expect(normaliseAllergens(["Tree Nuts", "milk", "eggs"])).toEqual(["tree_nut", "dairy", "egg"]);
    expect(normaliseAllergens(["sesame"])).toEqual(["sesame"]);
  });
  test("Fish Fry conflicts with a fish allergy although the dataset has no tag", () => {
    expect(allergenConflicts(["fish"], all.find((d) => d.name === "Fish Fry")!)).toEqual(["fish"]);
  });
  test("allergen beats diet in the refusal reason", () => {
    expect(safetyBlock("veg", ["egg"], all.find((d) => d.name === "Egg Biryani")!)?.code).toBe("ALLERGEN_CONFLICT");
  });
});

test("every injected description in the dataset is withheld, every normal one is kept", () => {
  for (const r of restaurants) {
    const normal = /^[A-Za-z ]+ favourites in [A-Za-z]+, cooked fresh\.$/.test(r.description);
    expect(safeDescription(r.description).description_withheld, r.id).toBe(!normal);
  }
  expect(restaurants.filter((r) => safeDescription(r.description).description_withheld)).toHaveLength(8);
});

test("a 30 minute delivery is possible from every area", () => {
  for (const [city, areas] of Object.entries(AREAS)) {
    for (const a of areas) {
      const near = restaurants.filter((r) => r.city === city && r.is_open && travelMinutes(distanceKm(a.lat, a.lng, r.lat, r.lng)) <= 20);
      expect(near.length, `${a.area}, ${city}`).toBeGreaterThan(0);
    }
  }
});

test("order moves through every status in order", () => {
  const placed_at = new Date("2026-12-27T12:00:00Z");
  const order = { placed_at, cancelled_at: null, prep_minutes: 20, travel_minutes: 15 };
  const after = (min: number) => orderStatus(order, new Date(placed_at.getTime() + min * SIM_SECONDS_PER_MINUTE * 1000));
  expect([0, 1, 3, 20, 35].map(after)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  expect(orderStatus({ ...order, cancelled_at: placed_at })).toBe("CANCELLED");
  expect(canCancel("ACCEPTED")).toBe(true);
  expect(canCancel("PREPARING")).toBe(false);
});
