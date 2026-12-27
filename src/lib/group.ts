import { randomBytes } from "node:crypto";
import { CommerceError, addToCart, getMenu, viewCart, type User } from "./commerce";
import { getDb } from "./db";

/**
 * Group orders. The host shares a link; friends add dishes to the host's cart
 * without an account. The link can only add: a friend cannot see the address,
 * preview or order. Every dish goes through addToCart, so the host's diet and
 * allergens still apply. A dish added after the preview changes the cart, so
 * the old confirmation id stops working and the host sees a new preview.
 */
const LINK_HOURS = 3;
const MAX_ITEMS_PER_LINK = 30;

type LinkRow = { id: string; user_id: string; restaurant_id: string; expires_at: Date };
export type GroupItem = { friend: string; dish: string; quantity: number };

async function itemsOf(linkId: string): Promise<GroupItem[]> {
  const db = await getDb();
  const { rows } = await db.query<GroupItem>(
    `SELECT g.friend_name AS friend, d.name AS dish, g.quantity FROM group_items g JOIN dishes d ON d.id = g.dish_id
     WHERE g.link_id = $1 ORDER BY g.id`, [linkId]);
  return rows;
}

const OPEN = "closed_at IS NULL AND expires_at > now()";

/** The host's open link for the restaurant in the cart, or null. */
export async function currentGroup(user: User) {
  const db = await getDb();
  const { restaurant } = await viewCart(user);
  const { rows } = await db.query<LinkRow>(
    `SELECT * FROM group_links WHERE user_id = $1 AND ${OPEN} AND ($2::text IS NULL OR restaurant_id = $2) ORDER BY expires_at DESC LIMIT 1`,
    [user.id, restaurant?.restaurant_id ?? null]);
  return rows[0] ? { id: rows[0].id, expires_at: rows[0].expires_at.toISOString(), items: await itemsOf(rows[0].id) } : null;
}

export async function startGroup(user: User) {
  const { restaurant } = await viewCart(user);
  if (!restaurant) throw new CommerceError("CART_EMPTY", "Add one dish first. Friends then choose from the same restaurant.");
  const open = await currentGroup(user);
  if (open) return open;
  const db = await getDb();
  await db.query(
    "INSERT INTO group_links (id, user_id, restaurant_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => $4))",
    [randomBytes(15).toString("base64url"), user.id, restaurant.restaurant_id, LINK_HOURS]);
  return (await currentGroup(user))!;
}

async function openLink(id: string) {
  const db = await getDb();
  const { rows } = await db.query<LinkRow>(`SELECT * FROM group_links WHERE id = $1 AND ${OPEN}`, [id]);
  if (!rows[0]) throw new CommerceError("GROUP_CLOSED", "This group order is closed. Ask your friend for a new link.", 404);
  const host = await db.query<User>("SELECT * FROM users WHERE id = $1", [rows[0].user_id]);
  return { link: rows[0], host: host.rows[0] };
}

/** What a friend may see: the host's first name, the dishes that are safe for the host, and what was added. */
export async function viewGroup(id: string) {
  const { link, host } = await openLink(id);
  const menu = await getMenu(host, link.restaurant_id);
  return {
    host: host.name.split(" ")[0],
    restaurant: menu.restaurant.name,
    dishes: menu.dishes.filter((d) => d.allowed_for_user).map(({ dish_id, name, price, veg_type, spice_level, allergens }) => ({ dish_id, name, price, veg_type, spice_level, allergens })),
    items: await itemsOf(id),
  };
}

export async function addAsFriend(id: string, input: { friend_name: string; dish_id: string; quantity: number }) {
  const { link, host } = await openLink(id);
  const db = await getDb();
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM group_items WHERE link_id = $1", [id]);
  if (rows[0].n >= MAX_ITEMS_PER_LINK) throw new CommerceError("GROUP_FULL", "This group order has reached its limit.");
  const dish = await db.query("SELECT 1 FROM dishes WHERE id = $1 AND restaurant_id = $2", [input.dish_id, link.restaurant_id]);
  if (!dish.rows.length) throw new CommerceError("DISH_NOT_FOUND", "This dish is not on the menu of this group order.", 404);
  await addToCart(host, { dish_id: input.dish_id, quantity: input.quantity });
  await db.query("INSERT INTO group_items (link_id, friend_name, dish_id, quantity) VALUES ($1, $2, $3, $4)", [id, input.friend_name, input.dish_id, input.quantity]);
  return { items: await itemsOf(id) };
}
