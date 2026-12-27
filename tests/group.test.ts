import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { createUser, profileSchema } from "../src/lib/auth";
import { addToCart, placeOrder, previewOrder, viewCart } from "../src/lib/commerce";
import { addAsFriend, currentGroup, startGroup, viewGroup } from "../src/lib/group";
import { cravings, ideasFor } from "../src/lib/ideas";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";

const newUser = (profile: object = {}) =>
  createUser({ ...profileSchema.parse({ city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 2000, ...profile }), name: "Asha Rao", email: `${randomUUID()}@t.invalid` });

/** An open Bengaluru restaurant that sells a safe veg dish and a non-veg or peanut dish. */
const place = restaurants.filter((r) => r.city === "Bengaluru" && r.is_open).map((r) => {
  const menu = dishes.filter((d) => d.restaurant_id === r.id);
  return { menu, safe: menu.filter((d) => d.veg_type === "veg" && !d.allergens.includes("peanut")), unsafe: menu.filter((d) => d.veg_type === "nonveg" || d.allergens.includes("peanut")) };
}).find((p) => p.safe.length > 1 && p.unsafe.length > 0)!;

test("a friend can add, but only dishes that are safe for the host and on this menu", async () => {
  const host = await newUser();
  await expect(startGroup(host)).rejects.toMatchObject({ code: "CART_EMPTY" });
  await addToCart(host, { dish_id: place.safe[0].id });
  const { id } = await startGroup(host);
  expect((await startGroup(host)).id).toBe(id);

  const seen = await viewGroup(id);
  expect(seen.host).toBe("Asha");
  expect(JSON.stringify(seen)).not.toContain(host.address);
  expect(seen.dishes.map((d) => d.dish_id)).not.toContain(place.unsafe[0].id);

  await addAsFriend(id, { friend_name: "Ravi", dish_id: place.safe[1].id, quantity: 1 });
  expect((await viewCart(host)).items).toHaveLength(2);
  expect((await currentGroup(host))!.items).toEqual([{ friend: "Ravi", dish: place.safe[1].name, quantity: 1 }]);
  await expect(addAsFriend(id, { friend_name: "Ravi", dish_id: place.unsafe[0].id, quantity: 1 })).rejects.toThrow();
  const elsewhere = dishes.find((d) => d.restaurant_id !== place.safe[0].restaurant_id)!;
  await expect(addAsFriend(id, { friend_name: "Ravi", dish_id: elsewhere.id, quantity: 1 })).rejects.toMatchObject({ code: "DISH_NOT_FOUND" });
  await expect(viewGroup("made-up")).rejects.toMatchObject({ code: "GROUP_CLOSED" });
});

test("a dish added after the preview voids the confirmation id, and ordering closes the link", async () => {
  const host = await newUser();
  await addToCart(host, { dish_id: place.safe[0].id });
  const { id } = await startGroup(host);
  const old = await previewOrder(host);
  await addAsFriend(id, { friend_name: "Ravi", dish_id: place.safe[1].id, quantity: 1 });
  await expect(placeOrder(host, { confirmation_id: old.confirmation_id })).rejects.toMatchObject({ code: "CART_CHANGED" });
  await placeOrder(host, { confirmation_id: (await previewOrder(host)).confirmation_id });
  await expect(addAsFriend(id, { friend_name: "Ravi", dish_id: place.safe[1].id, quantity: 1 })).rejects.toMatchObject({ code: "GROUP_CLOSED" });
});

test("ideas follow the hour and weather, and are safe for the user", async () => {
  expect(cravings(8, null).dishes[0]).toBe("Idli Sambar");
  expect(cravings(17, { temperature: 24, raining: true })).toMatchObject({ moment: "rainy evening", dishes: expect.arrayContaining(["Pav Bhaji"]) });
  expect(cravings(21, { temperature: 12, raining: false }).moment).toBe("cold evening");
  const lunch = await ideasFor(await newUser({ diet: "jain", budget: 500 }), { now: new Date("2026-12-27T07:30:00Z") }); // 1 PM in India
  expect(lunch.dishes.length).toBeGreaterThan(0);
  for (const name of lunch.dishes) expect(dishes.some((d) => d.name.startsWith(name) && d.jain_friendly && d.price <= 500)).toBe(true);
});
