"use client";
import { useState } from "react";
import { ALLERGENS, AREAS, type Diet } from "@/lib/domain";
import type { PublicUser } from "@/lib/http";

export const DIET_LABEL: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Veg + egg", nonveg: "Non-veg" };

export function readProfile(form: FormData) {
  return {
    city: form.get("city"), area: form.get("area"), address: form.get("address") || undefined,
    diet: form.get("diet"), allergens: form.getAll("allergens"), budget: form.get("budget"),
  };
}

export function ProfileFields({ user }: { user?: PublicUser }) {
  const [city, setCity] = useState(user?.city ?? "Bengaluru");
  // The saved address ends with ", area, city", which the server adds again.
  const line = user?.address.replace(new RegExp(`(, )?${user.area}, ${user.city}$`), "");
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label>City
          <select name="city" className="field" value={city} onChange={(e) => setCity(e.target.value)}>
            {Object.keys(AREAS).map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>Area
          <select name="area" className="field" key={city} defaultValue={user?.city === city ? user.area : undefined}>
            {AREAS[city].map((a) => <option key={a.area}>{a.area}</option>)}
          </select>
        </label>
      </div>
      <label>Flat, building, street
        <input name="address" className="field" maxLength={120} defaultValue={line} autoComplete="street-address" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>Diet
          <select name="diet" className="field" defaultValue={user?.diet ?? "veg"}>
            {Object.entries(DIET_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Usual budget (₹)
          <input name="budget" type="number" min={50} max={100000} className="field" defaultValue={user?.budget ?? 500} required />
        </label>
      </div>
      <fieldset>
        <legend>Allergies</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <label key={a} className="cursor-pointer inline-flex min-h-11 items-center rounded-xl border border-line bg-panel px-3 transition-colors hover:border-muted/50 has-checked:border-chilli has-checked:bg-chilli-soft has-checked:text-chilli">
              <input type="checkbox" name="allergens" value={a} defaultChecked={user?.allergens.includes(a)} className="mr-2 accent-chilli" />
              {a.replace("_", " ")}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
