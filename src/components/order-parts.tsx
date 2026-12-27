"use client";
import { useEffect, useState } from "react";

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

export function CartLines({ cart }: { cart: CartData }) {
  return (
    <>
      <ul className="divide-y divide-line">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="flex items-center gap-2 py-2">
            <VegMark type={i.veg_type} />
            <span className="min-w-0 flex-1">{i.name} <span className="text-muted">× {i.quantity}</span></span>
            <span className="tabular-nums">₹{i.line_total}</span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-ink pt-2 text-lg font-bold"><span>Total</span><span className="tabular-nums">₹{cart.total}</span></p>
      {cart.eta_minutes && <p className="text-muted">Arrives in about {cart.eta_minutes} minutes{cart.delivery_address && ` at ${cart.delivery_address}`}</p>}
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
    <section aria-label={`Order from ${order.restaurant}`} className="rounded-xl border border-line bg-panel p-4">
      <p className="text-xl font-bold" aria-live="polite">{STATUS[order.status]}</p>
      <p className="text-muted">{order.restaurant}, ₹{order.total}. {order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
      {order.status !== "CANCELLED" && (
        <ol className="mt-3 grid grid-cols-5 gap-1 text-xs sm:text-sm">
          {order.timeline.map((s) => (
            <li key={s.status} className={s.done ? "font-semibold" : "text-muted"}>
              <span className={`mb-1 block h-1.5 rounded-full ${s.done ? "bg-chilli" : "bg-line"}`} />
              {STATUS[s.status]}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
