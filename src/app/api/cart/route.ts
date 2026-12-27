import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { addToCart, viewCart } from "@/lib/commerce";
import { route } from "@/lib/http";

const schema = z.object({
  dish_id: z.string(), quantity: z.number().int().optional(), mode: z.enum(["add", "set"]).optional(), replace_cart: z.boolean().optional(),
});

export const GET = route(async (req) => Response.json(await viewCart(await requireUser(req))));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await addToCart(user, schema.parse(await req.json())));
});
