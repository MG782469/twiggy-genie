"use client";
import { Icon } from "./icons";

export type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { text?: string }[] };

function errorOf(result?: ToolResult): string | null {
  if (!result?.isError) return null;
  try {
    return JSON.parse(result.content?.[0]?.text ?? "").error.message;
  } catch {
    return result.content?.[0]?.text ?? "The tool failed.";
  }
}

/** One plain sentence about what the tool did. */
function summary(name: string, input: Record<string, unknown> = {}, out: Record<string, unknown> = {}): string {
  switch (name) {
    case "search_restaurants": {
      const filters = [
        input.query, input.cuisine, input.max_price && `up to ₹${input.max_price}`, input.min_spice && "spicy",
        input.max_eta_minutes && `within ${input.max_eta_minutes} min`,
      ].filter(Boolean).join(", ");
      return `Searched ${filters || "restaurants"}: ${out.total_restaurants ?? "…"} found`;
    }
    case "get_menu": return `Read the menu${out.restaurant ? ` of ${(out.restaurant as { name: string }).name}` : ""}`;
    case "add_to_cart": return input.quantity === 0 ? "Removed a dish from the cart" : `Updated the cart${out.total !== undefined ? `, now ₹${out.total}` : ""}`;
    case "view_cart": return "Checked the cart";
    case "preview_order": return `Prepared a preview${out.total !== undefined ? ` for ₹${out.total}` : ""}`;
    case "place_order": return "Placed the order";
    case "track_order": return "Checked the order";
    case "cancel_order": return "Cancelled the order";
    default: return name;
  }
}

export function ToolStep({ name, input, result, running }: { name: string; input: unknown; result?: ToolResult; running: boolean }) {
  const error = errorOf(result);
  return (
    <details className="text-sm text-muted">
      <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg py-1 hover:text-ink [&::-webkit-details-marker]:hidden">
        <span className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-white ${running ? "live bg-turmeric" : error ? "bg-chilli" : "bg-veg"}`}>
          {!running && <Icon name={error ? "close" : "check"} className="size-3" />}
        </span>
        <span className="min-w-0 flex-1">
          {running ? "Working…" : error ? <span className="text-chilli">Refused: {error}</span> : summary(name, input as Record<string, unknown>, result?.structuredContent)}
        </span>
        <code className="hidden shrink-0 rounded-md bg-line/60 px-1.5 text-xs leading-5 text-muted sm:block">{name}</code>
      </summary>
      <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-ink p-3 text-xs whitespace-pre-wrap text-white">
        {JSON.stringify({ input, output: result?.structuredContent ?? result?.content?.[0]?.text }, null, 2)}
      </pre>
    </details>
  );
}
