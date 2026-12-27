import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { listOrders, placeOrder } from "@/lib/commerce";
import { route } from "@/lib/http";

const schema = z.object({ confirmation_id: z.string(), confirm_high_value: z.boolean().optional(), confirm_over_budget: z.boolean().optional() });

export const GET = route(async (req) => Response.json({ orders: await listOrders(await requireUser(req)) }));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  return Response.json(await placeOrder(user, schema.parse(await req.json())), { status: 201 });
});
