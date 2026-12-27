"use client";
import { DishArt } from "./dish-art";
import { Icon } from "./icons";
import { VegMark } from "./order-parts";

export type FoundDish = {
  dish_id: string; name: string; price: number; rating: number; eta_minutes: number; spice_level: number; veg_type: "veg" | "egg" | "nonveg"; restaurant: string;
};

/** What a search found, to pick with one tap. A tap only sends a message: Genie still previews and asks before ordering. */
export function DishCards({ dishes, swap, onPick }: { dishes: FoundDish[]; swap: boolean; onPick: (text: string) => void }) {
  const cards = (
    <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-3 md:-mx-6 md:scroll-px-6 md:px-6">
      {dishes.map((d) => (
        <li key={d.dish_id} className="card flex w-44 shrink-0 snap-start flex-col p-3">
          <DishArt name={d.name} className="mx-auto size-24" />
          <p className="mt-2 flex items-start gap-1.5 leading-snug font-semibold"><span className="mt-0.5 inline-flex"><VegMark type={d.veg_type} /></span>{d.name}</p>
          <p className="truncate text-sm text-muted">{d.restaurant}</p>
          <p className="mb-3 text-sm text-muted">★ {d.rating}, {d.eta_minutes} min{d.spice_level >= 3 && ", spicy"}</p>
          <div className="mt-auto flex items-center justify-between">
            <span className="text-lg font-bold tabular-nums">₹{d.price}</span>
            <button className="btn btn-quiet px-3 text-chilli" aria-label={`${swap ? "Swap to" : "Add"} ${d.name} from ${d.restaurant}`}
              onClick={() => onPick(swap ? `Swap it for ${d.name} from ${d.restaurant}` : `Add ${d.name} from ${d.restaurant}`)}>
              {!swap && <Icon name="plus" className="size-4" />}{swap ? "Swap" : "Add"}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
  // Next to a preview the other dishes stay folded, so that the preview is what the user sees.
  if (swap) {
    return (
      <details className="rise pt-2">
        <summary className="btn btn-quiet mb-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">See other options</summary>
        {cards}
      </details>
    );
  }
  return (
    <section aria-label="Dishes found" className="rise pt-3">
      <h3 className="mb-2 font-bold">Pick one</h3>
      {cards}
    </section>
  );
}
