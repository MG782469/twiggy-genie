import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
import { route } from "@/lib/http";

const flag = z.enum(["true", "false"]).transform((v) => v === "true").optional();
const number = z.coerce.number().optional();
const schema = z.object({
  query: z.string().optional(), cuisine: z.string().optional(), veg_only: flag, include_closed: flag,
  max_price: number, min_rating: number, max_eta_minutes: number, min_spice: number, max_spice: number,
  limit: z.coerce.number().int().min(1).max(50).optional(), sort_by: z.enum(["rating", "price", "eta"]).optional(),
});

export const GET = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await searchRestaurants(user, schema.parse(Object.fromEntries(new URL(req.url).searchParams))));
});
