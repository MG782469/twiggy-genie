"use client";
import { useState } from "react";
import type { viewGroup } from "@/lib/group";
import { api } from "./api";
import { DishArt } from "./dish-art";
import type { GroupData } from "./group-order";
import { Icon, Logo } from "./icons";
import { VegMark } from "./order-parts";

export function FriendMenu({ id, group }: { id: string; group: Awaited<ReturnType<typeof viewGroup>> }) {
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState(group.items);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [adding, setAdding] = useState("");
  const dishes = group.dishes.filter((d) => d.name.toLowerCase().includes(search.trim().toLowerCase()));

  async function add(dish: { dish_id: string; name: string }) {
    if (!name.trim()) return setMessage({ text: "Enter your name first, so your friend knows who added it.", bad: true });
    setAdding(dish.dish_id);
    setMessage(null);
    try {
      setItems((await api<GroupData>(`/api/group/${id}`, { friend_name: name, dish_id: dish.dish_id })).items);
      setMessage({ text: `${dish.name} is in ${group.host}'s cart.` });
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    } finally {
      setAdding("");
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <p className="flex items-center gap-2 text-lg font-bold"><Logo /> <span>Genie <span className="font-normal text-muted">by Twiggy</span></span></p>
      <h1 className="mt-6 text-3xl leading-tight font-bold text-balance sm:text-4xl">Add your dish to {group.host}&apos;s order</h1>
      <p className="mt-1 text-muted">From {group.restaurant}. {group.host} checks the cart and places the order.</p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">Your name<input className="field" value={name} maxLength={30} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></label>
        <label className="grid gap-1">Find a dish<input className="field" type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      </div>
      <p role="status" className={`mt-3 min-h-6 ${message?.bad ? "text-chilli" : ""}`}>{message?.text}</p>
      <ul className="card divide-y divide-line px-4">
        {dishes.map((d) => (
          <li key={d.dish_id} className="flex items-center gap-3 py-3">
            <DishArt name={d.name} />
            <span className="min-w-0 flex-1">
              <span className="flex items-start gap-2 leading-snug font-medium"><span className="mt-0.5 inline-flex"><VegMark type={d.veg_type} /></span>{d.name}</span>
              {d.allergens.length > 0 && <span className="block text-sm text-muted">Contains {d.allergens.join(", ").replaceAll("_", " ")}</span>}
            </span>
            <span className="font-semibold tabular-nums">₹{d.price}</span>
            <button className="btn btn-quiet px-3 text-chilli" aria-label={`Add ${d.name}`} disabled={adding !== ""} onClick={() => void add(d)}><Icon name="plus" className="size-4" />{adding === d.dish_id ? "Adding" : "Add"}</button>
          </li>
        ))}
        {dishes.length === 0 && <li className="py-3 text-muted">No dish matches.</li>}
      </ul>
      {items.length > 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-bold">Added by friends</h2>
          <ul>{items.map((i, n) => <li key={n}>{i.friend}: {i.quantity} × {i.dish}</li>)}</ul>
        </section>
      )}
    </main>
  );
}
