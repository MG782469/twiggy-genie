"use client";
import { useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";

export type GroupData = { id: string; items: { friend: string; dish: string; quantity: number }[] };

/** In the host's cart: makes a link for friends and shows who added what. */
export function GroupOrder({ group, onChange }: { group: GroupData | null; onChange: (group: GroupData) => void }) {
  const [message, setMessage] = useState("");
  const link = group && `${window.location.origin}/g/${group.id}`;
  if (!group || !link) {
    return (
      <>
        <button className="btn btn-quiet mt-3 w-full" onClick={() => void api<{ group: GroupData }>("/api/group", {}).then((r) => onChange(r.group)).catch((e: Error) => setMessage(e.message))}>
          <Icon name="friends" /> Order with friends
        </button>
        {message && <p role="alert" className="mt-2 text-chilli">{message}</p>}
      </>
    );
  }
  return (
    <section aria-label="Group order" className="mt-4 border-t border-line pt-3">
      <h3 className="font-bold">Friends can add dishes</h3>
      <p className="text-sm text-muted">They need only this link. You review and order.</p>
      <div className="mt-2 flex gap-2">
        <input readOnly aria-label="Link for friends" value={link} className="field min-w-0 text-sm" onFocus={(e) => e.target.select()} />
        <button className="btn btn-quiet px-3 text-sm" onClick={() => void navigator.clipboard.writeText(link).then(() => setMessage("Copied"), () => setMessage("Select the link and copy it"))}>Copy</button>
      </div>
      {message && <p role="status" className="text-sm text-muted">{message}</p>}
      <ul className="mt-2 text-sm" aria-live="polite">
        {group.items.map((i, n) => <li key={n}><strong>{i.friend}</strong> added {i.quantity} × {i.dish}</li>)}
      </ul>
    </section>
  );
}
