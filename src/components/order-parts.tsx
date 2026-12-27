"use client";
import { useEffect, useState } from "react";
import { DishArt } from "./dish-art";
import { Icon } from "./icons";

export type CartData = {
  restaurant: { name: string } | null;
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: "veg" | "egg" | "nonveg" }[];
  total: number; eta_minutes: number | null; warnings: string[]; delivery_address?: string;
};
export type OrderData = {
  order_id: string; status: string; restaurant: string; total: number; eta_minutes: number; delivery_address: string; can_cancel: boolean;
  items: { name: string; quantity: number }[]; timeline: { status: string; done: boolean }[];
};

const STATUS: Record<string, string> = {
  PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Preparing", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};

/** The mark printed on every food packet in India: a dot in a square. */
export function VegMark({ type }: { type: "veg" | "egg" | "nonveg" }) {
  const label = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" }[type];
  return (
    <span role="img" aria-label={label} title={label} className="inline-grid size-4 shrink-0 place-items-center rounded-[3px] border-[1.5px]" style={{ borderColor: `var(--${type})` }}>
      <span className="size-2 rounded-full" style={{ background: `var(--${type})` }} />
    </span>
  );
}

/** With onQuantity each line gets minus and plus buttons. */
export function CartLines({ cart, onQuantity }: { cart: CartData; onQuantity?: (dishId: string, quantity: number) => void }) {
  return (
    <>
      <ul className="divide-y divide-line">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="flex items-center gap-3 py-3">
            <DishArt name={i.name} className="size-12" />
            <div className="min-w-0 flex-1">
              <p className="flex items-start gap-2 leading-snug font-medium"><span className="mt-0.5 inline-flex"><VegMark type={i.veg_type} /></span>{i.name}</p>
              {onQuantity ? (
                <div className="mt-1.5 inline-flex items-center rounded-lg border border-line bg-panel">
                  <button type="button" className="grid size-9 place-items-center rounded-l-lg text-chilli hover:bg-chilli-soft" aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`} onClick={() => onQuantity(i.dish_id, i.quantity - 1)}><Icon name="minus" className="size-4" /></button>
                  <span className="min-w-6 text-center font-semibold tabular-nums" aria-live="polite">{i.quantity}</span>
                  <button type="button" className="grid size-9 place-items-center rounded-r-lg text-chilli hover:bg-chilli-soft" aria-label={`One more ${i.name}`} onClick={() => onQuantity(i.dish_id, i.quantity + 1)}><Icon name="plus" className="size-4" /></button>
                </div>
              ) : <p className="text-sm text-muted">{i.quantity} × ₹{i.unit_price}</p>}
            </div>
            <span className="self-start font-semibold tabular-nums">₹{i.line_total}</span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-ink pt-3 text-xl font-bold"><span>Total</span><span className="tabular-nums">₹{cart.total}</span></p>
      {cart.eta_minutes && <p className="mt-1 flex items-start gap-2 text-muted"><Icon name="clock" className="mt-0.5 size-5" /><span>Arrives in about {cart.eta_minutes} minutes{cart.delivery_address && ` at ${cart.delivery_address}`}</span></p>}
    </>
  );
}

/** Follows one order over Server-Sent Events, so new statuses appear without a refresh. */
export function LiveOrder({ initial }: { initial: OrderData }) {
  const [order, setOrder] = useState(initial);
  const finished = order.status === "DELIVERED" || order.status === "CANCELLED";
  useEffect(() => {
    if (finished) return;
    const source = new EventSource(`/api/orders/${initial.order_id}/stream`);
    source.onmessage = (event) => setOrder(JSON.parse(event.data));
    return () => source.close();
  }, [initial.order_id, finished]);

  return (
    <section aria-label={`Order from ${order.restaurant}`} className="card rise overflow-hidden">
      <div className={`flex items-center gap-3 p-4 text-white ${order.status === "CANCELLED" ? "bg-muted" : "bg-veg"}`}>
        <div className="flex -space-x-5">{order.items.slice(0, 3).map((i, n) => <DishArt key={n} name={i.name} className="size-14" />)}</div>
        <div className="min-w-0">
          <p className="text-2xl leading-tight font-bold" aria-live="polite">{STATUS[order.status]}</p>
          {!finished && <p>About {order.eta_minutes} minutes in total</p>}
        </div>
      </div>
      <div className="p-4">
        <p className="font-semibold">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
        <p className="text-muted">{order.restaurant}, ₹{order.total}, to {order.delivery_address}</p>
        {order.status !== "CANCELLED" && (
          <ol className="mt-4 grid grid-cols-5 gap-1 text-xs sm:text-sm">
            {order.timeline.map((s) => (
              <li key={s.status} className={s.done ? "font-semibold" : "text-muted"}>
                <span className={`mb-1.5 block h-1.5 rounded-full ${s.done ? "bg-veg" : "bg-line"} ${s.status === order.status && !finished ? "live" : ""}`} />
                {STATUS[s.status]}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
