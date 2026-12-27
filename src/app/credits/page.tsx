import type { Metadata } from "next";
import Link from "next/link";
import { DishArt } from "@/components/dish-art";
import photos from "@/components/dish-photos.json";

export const metadata: Metadata = { title: "Photo credits, Genie by Twiggy" };

export default function CreditsPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <Link href="/" className="underline">Back to Genie</Link>
      <h1 className="mt-4 text-3xl font-bold">Photo credits</h1>
      <p className="mt-2 text-muted">The photos show the kind of dish, not the plate of a particular restaurant. They were cropped and made smaller. Thank you to everyone who shared them.</p>
      <ul className="card mt-6 divide-y divide-line px-4">
        {Object.entries(photos).map(([dish, p]) => (
          <li key={dish} className="flex items-center gap-3 py-3">
            <DishArt name={dish} />
            <div className="min-w-0">
              <p className="font-semibold">{dish}</p>
              <p className="text-sm break-words text-muted">
                <a className="underline" href={p.source}>Photo</a> by {p.author}, {p.licenseUrl ? <a className="underline" href={p.licenseUrl}>{p.license}</a> : p.license}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
