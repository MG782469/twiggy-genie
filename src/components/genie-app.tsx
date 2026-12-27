"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicUser } from "@/lib/http";
import type { Ideas } from "@/lib/ideas";
import { api } from "./api";
import { DishArt } from "./dish-art";
import { DishCards, type FoundDish } from "./dish-cards";
import { GroupOrder, type GroupData } from "./group-order";
import { Icon, Logo } from "./icons";
import { CartLines, LiveOrder, type CartData, type OrderData } from "./order-parts";
import { DIET_LABEL, ProfileFields, readProfile } from "./profile-fields";
import { ToolStep, type ToolResult } from "./tool-step";
import { useVoice } from "./use-voice";

const EMPTY: CartData = { restaurant: null, items: [], total: 0, eta_minutes: null, warnings: [] };
const NO_IDEAS: Ideas = { moment: "", temperature: null, dishes: [] };
const SUGGESTIONS = ["Something spicy under ₹300 in 30 minutes", "Kuch meetha chahiye, 150 ke andar", "Biryani for two", "My usual, please"];

const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim();

/** Genie writes light Markdown. Bold becomes React nodes and italics lose their stars, so no HTML from the model is ever rendered. */
function Prose({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap">{text.replace(/(?<!\*)\*([^*\s](?:[^*\n]*[^*\s])?)\*(?!\*)/g, "$1").split(/\*\*(.+?)\*\*/g).map((s, i) => (i % 2 ? <strong key={i}>{s}</strong> : s))}</p>;
}

export function GenieApp({ initialUser }: { initialUser: PublicUser }) {
  const router = useRouter();
  const [user, setUser] = useState(initialUser);
  const [cart, setCart] = useState<CartData>(EMPTY);
  const [group, setGroup] = useState<GroupData | null>(null);
  const [ideas, setIdeas] = useState<Ideas | null>(null);
  const [input, setInput] = useState("");
  const [panel, setPanel] = useState<"profile" | "connect" | "cart" | null>(null);
  const [cartError, setCartError] = useState("");
  const spoken = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const refreshCart = useCallback(() => {
    void api<CartData>("/api/cart").then(setCart).catch(() => {});
    void api<{ group: GroupData | null }>("/api/group").then((r) => setGroup(r.group)).catch(() => {});
  }, []);
  // The number changes at once. Requests go out one after another, and only the last answer is shown.
  const edits = useRef({ queue: Promise.resolve(), latest: 0 });
  const setQuantity = (dish_id: string, quantity: number) => {
    setCartError("");
    const items = cart.items.map((i) => (i.dish_id === dish_id ? { ...i, quantity, line_total: quantity * i.unit_price } : i)).filter((i) => i.quantity > 0);
    setCart({ ...cart, items, total: items.reduce((sum, i) => sum + i.line_total, 0) });
    const edit = ++edits.current.latest;
    edits.current.queue = edits.current.queue.then(async () => {
      try {
        const saved = await api<CartData>("/api/cart", { dish_id, quantity, mode: "set" });
        if (edit === edits.current.latest) setCart(saved);
      } catch (e) {
        setCartError((e as Error).message);
        refreshCart();
      }
    });
  };
  const [transport] = useState(() => new DefaultChatTransport({ api: "/api/chat" }));
  const { messages, sendMessage, status, error, regenerate, stop } = useChat({ transport });
  const busy = status === "submitted" || status === "streaming";

  // Between two tools nothing new appears for a while, so say that Genie is still working.
  const lastPart = messages.at(-1)?.role === "assistant" ? messages.at(-1)?.parts.at(-1) : undefined;
  const thinking = busy && !(lastPart?.type === "text" && lastPart.text);

  const send = useCallback((text: string) => {
    if (!text.trim()) return;
    setInput("");
    void sendMessage({ text });
  }, [sendMessage]);
  const voice = useVoice(useCallback((text: string) => { spoken.current = true; send(text); }, [send]));
  const { speak } = voice;

  // Tools change the cart on the server, so read it again whenever another tool finishes.
  const finishedTools = messages.reduce((n, m) => n + m.parts.filter((p) => isToolUIPart(p) && p.state === "output-available").length, 0);
  useEffect(refreshCart, [finishedTools, refreshCart]);
  // Friends add dishes from their own devices, so look for changes while a group link is open.
  const groupOpen = group !== null;
  useEffect(() => {
    if (!groupOpen) return;
    const timer = setInterval(refreshCart, 4000);
    return () => clearInterval(timer);
  }, [groupOpen, refreshCart]);
  useEffect(() => void api<Ideas>("/api/ideas").then(setIdeas).catch(() => setIdeas(NO_IDEAS)), [user]);
  // Braces matter: newer browsers return a promise here, and an effect may only return a cleanup function.
  useEffect(() => { void end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);
  useEffect(() => {
    const last = messages.at(-1);
    if (status === "ready" && spoken.current && last?.role === "assistant") {
      spoken.current = false;
      speak(textOf(last));
    }
  }, [status, messages, speak]);

  const dishCount = cart.items.reduce((n, i) => n + i.quantity, 0);
  const cartPanel = cart.items.length ? (
    <>
      <p className="text-muted">{cart.restaurant?.name}</p>
      <CartLines cart={cart} onQuantity={setQuantity} />
      <div className="mt-4">
        <div className="h-2 overflow-hidden rounded-full bg-line">
          <div className={`h-full rounded-full ${cart.total > user.budget ? "bg-chilli" : "bg-veg"}`} style={{ width: `${Math.min(100, (cart.total / user.budget) * 100)}%` }} />
        </div>
        <p className={`mt-1 text-sm ${cart.total > user.budget ? "text-chilli" : "text-muted"}`}>
          {cart.total > user.budget ? `₹${cart.total - user.budget} over your usual budget of ₹${user.budget}` : `₹${user.budget - cart.total} left of your usual ₹${user.budget}`}
        </p>
      </div>
      {cartError && <p role="alert" className="mt-2 text-chilli">{cartError}</p>}
      <button className="btn btn-main mt-4 w-full" disabled={busy} onClick={() => { setPanel(null); void edits.current.queue.then(() => send("Preview my cart")); }}>Review order</button>
      <GroupOrder group={group} onChange={setGroup} />
    </>
  ) : (
    <div className="grid justify-items-center gap-3 py-10 text-center text-muted">
      <span className="grid size-24 place-items-center rounded-full border-2 border-dashed border-line"><Icon name="cart" className="size-9" /></span>
      <p>Your cart is empty.<br />Dishes appear here as Genie adds them.</p>
    </div>
  );

  return (
    <div className="mx-auto flex h-dvh max-w-7xl flex-col px-4 md:px-6">
      <header className="flex items-center gap-2 py-3">
        <h1 className="mr-auto flex items-center gap-2 text-xl font-bold whitespace-nowrap"><Logo /> <span>Genie <span className="hidden font-normal text-muted sm:inline">by Twiggy</span></span></h1>
        <button className="btn btn-quiet min-w-0 px-3 text-sm md:text-base" title="Edit your food profile" onClick={() => setPanel("profile")}>
          <span className="truncate">{DIET_LABEL[user.diet]}{user.allergens.length > 0 && `, no ${user.allergens.join(", ").replaceAll("_", " ")}`}<span className="max-sm:hidden">, {user.area}</span></span>
          <Icon name="edit" className="size-4 text-muted max-sm:hidden" />
        </button>
        <button className="btn btn-quiet px-3 text-sm md:text-base" title="Connect an assistant" aria-label="Connect an assistant" onClick={() => setPanel("connect")}><Icon name="plug" /><span className="hidden lg:inline">Connect an assistant</span></button>
        <button className="btn btn-quiet px-3 text-sm md:text-base" title="Log out" aria-label="Log out" onClick={() => void api("/api/logout", {}).then(() => router.refresh())}><Icon name="logout" /></button>
      </header>

      <div className="grid min-h-0 flex-1 gap-5 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_18rem] lg:grid-cols-[minmax(0,1fr)_21rem] md:pb-5">
        <main className="card -mx-4 flex min-h-0 flex-col max-md:rounded-none max-md:border-x-0 max-md:border-b-0 md:mx-0">
          <div className="flex-1 space-y-5 overflow-y-auto px-4 py-5 md:px-6">
            {messages.length === 0 && (
              <div className="rise">
                <h2 className="text-3xl leading-tight font-bold text-balance md:text-4xl">Hi {user.name.split(" ")[0]}, what are you in the mood for?</h2>
                <div className="mt-5 flex flex-wrap gap-2">
                  {SUGGESTIONS.map((s) => <button key={s} className="btn btn-quiet px-4 text-left font-normal" onClick={() => send(s)}>{s}</button>)}
                </div>
                {ideas !== NO_IDEAS && (
                  <>
                    <h3 className="mt-8 text-lg font-bold">{ideas ? <>Ideas for this {ideas.moment} in {user.city}{ideas.temperature !== null && `, ${ideas.temperature}°C`}</> : "Finding ideas for you…"}</h3>
                    <div className="mt-3 grid grid-cols-3 gap-2 sm:gap-3">
                      {ideas ? ideas.dishes.map((d) => (
                        <button key={d} className="card group flex flex-col items-center gap-2 bg-ground p-3 text-center leading-tight font-semibold transition hover:border-chilli active:scale-[0.98] sm:p-5" onClick={() => send(`I feel like ${d}`)}>
                          <DishArt name={d} className="size-20 transition-transform duration-300 group-hover:rotate-12 sm:size-28" />{d}
                        </button>
                      )) : [0, 1, 2].map((i) => <div key={i} className="skeleton h-36 rounded-2xl bg-line sm:h-48" />)}
                    </div>
                    <p className="mt-3 text-sm text-muted">Pictures show the kind of dish. <Link href="/credits" className="underline">Photo credits</Link></p>
                  </>
                )}
              </div>
            )}
            {messages.map((m, index) => (
              <Message key={m.id} message={m} last={index === messages.length - 1 && !busy} cart={cart} budget={user.budget} onReply={send} />
            ))}
            {thinking && <p className="thinking flex items-center gap-2 text-muted" role="status"><Logo className="size-6" /><span>Genie is thinking<i>.</i><i>.</i><i>.</i></span></p>}
            {error && (
              <p role="alert" className="rounded-xl bg-chilli-soft px-4 py-3 text-chilli">
                {/^[\w '.,]{1,120}$/.test(error.message) ? error.message.replace(/ Try again\.$/, "") : "Genie could not answer."}{" "}
                <button className="font-semibold underline" onClick={() => void regenerate()}>Try again</button>
              </p>
            )}
            {voice.problem && <p role="alert" className="text-chilli">{voice.problem}</p>}
            <div ref={end} />
          </div>
          {cart.items.length > 0 && (
            <button className="mx-4 mb-2 flex min-h-12 items-center gap-3 rounded-xl bg-ink px-4 font-semibold text-white md:hidden" onClick={() => setPanel("cart")}>
              <Icon name="cart" /> {dishCount} {dishCount === 1 ? "dish" : "dishes"}, ₹{cart.total} <span className="ml-auto">View cart</span>
            </button>
          )}
          <form className="flex gap-2 border-t border-line p-3 md:px-6 md:py-4" onSubmit={(e) => { e.preventDefault(); if (!busy) send(input); }}>
            <input className="field min-w-0 flex-1 bg-ground px-4" value={input} onChange={(e) => setInput(e.target.value)} aria-label="Message Genie" maxLength={1000}
              placeholder={voice.listening ? "Listening…" : "What are you craving?"} />
            {voice.supported && (
              <button type="button" className={`btn btn-icon ${voice.listening ? "btn-main live" : "btn-quiet"}`} aria-label="Speak" title="Speak" aria-pressed={voice.listening} onClick={voice.toggle} disabled={busy}><Icon name="mic" /></button>
            )}
            {busy ? <button type="button" className="btn btn-icon btn-quiet" aria-label="Stop" title="Stop" onClick={() => void stop()}><Icon name="stop" /></button>
              : <button className="btn btn-icon btn-main" aria-label="Send" title="Send" disabled={!input.trim()}><Icon name="send" /></button>}
          </form>
        </main>

        <aside aria-label="Your cart" className="card hidden min-h-0 overflow-y-auto p-5 md:block">
          <h2 className="text-xl font-bold">Your cart</h2>
          {cartPanel}
        </aside>
      </div>

      {panel === "cart" && <Dialog title="Your cart" onClose={() => setPanel(null)}>{cartPanel}</Dialog>}
      {panel === "profile" && <ProfileDialog user={user} onClose={() => setPanel(null)} onSaved={(u) => { setUser(u); setPanel(null); refreshCart(); }} />}
      {panel === "connect" && <ConnectDialog onClose={() => setPanel(null)} />}
    </div>
  );
}

const plainName = (name: string) => name.replace(/ \(.*\)$/, "");
const contents = (cart: CartData) => [cart.total, ...cart.items.map((i) => `${i.dish_id}x${i.quantity}`).sort()].join();

/** The best two dishes of each restaurant a search returned, without a second size of the same dish. */
function foundDishes(search?: ToolResult): FoundDish[] {
  const restaurants = (search?.structuredContent?.restaurants ?? []) as { name: string; top_dishes: Omit<FoundDish, "restaurant">[] }[];
  return restaurants.flatMap((r) => r.top_dishes
    .filter((d, i, all) => all.findIndex((other) => plainName(other.name) === plainName(d.name)) === i)
    .slice(0, 2).map((d) => ({ ...d, restaurant: r.name }))).slice(0, 8);
}

function Message({ message, last, cart, budget, onReply }: { message: UIMessage; last: boolean; cart: CartData; budget: number; onReply: (text: string) => void }) {
  if (message.role === "user") {
    return <p className="rise ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-sm bg-ink px-4 py-2 whitespace-pre-wrap text-white">{textOf(message)}</p>;
  }
  const tools = message.parts.filter(isToolUIPart);
  const lastTool = tools.at(-1);
  const ok = (name: string) => {
    if (!lastTool || getToolName(lastTool) !== name || lastTool.state !== "output-available") return null;
    const result = lastTool.output as ToolResult;
    return result.isError ? null : result.structuredContent;
  };
  const preview = ok("preview_order") as CartData | null;
  // The cart may have changed after the preview: with the plus and minus buttons, or by a friend.
  const outdated = preview !== null && contents(preview) !== contents(cart);
  const search = tools.findLast((t) => getToolName(t) === "search_restaurants" && t.state === "output-available")?.output as ToolResult | undefined;
  const found = foundDishes(search).filter((d) => !preview?.items.some((i) => i.dish_id === d.dish_id));
  const order = (ok("place_order") ?? ok("track_order")) as OrderData | null;
  return (
    <div className="max-w-2xl space-y-1.5">
      {message.parts.map((part, i) => {
        if (part.type === "text") return part.text.trim() ? <Prose key={i} text={part.text} /> : null;
        if (!isToolUIPart(part)) return null;
        return (
          <ToolStep key={part.toolCallId} name={getToolName(part)} input={part.input}
            running={part.state !== "output-available" && part.state !== "output-error"} result={part.state === "output-available" ? (part.output as ToolResult) : undefined} />
        );
      })}
      {preview && last && (
        <section aria-label="Order preview" className="card rise mt-3! border-ink/20 p-4 shadow-lg shadow-ink/5 sm:p-5">
          <h3 className="text-lg font-bold">{preview.restaurant?.name}</h3>
          <CartLines cart={preview} />
          {preview.total > budget && <p className="mt-1 text-chilli">₹{preview.total - budget} over your usual budget of ₹{budget}</p>}
          {outdated ? (
            <div className="mt-4 rounded-xl bg-chilli-soft p-3">
              <p className="text-chilli">Your cart has changed since this preview.</p>
              <button className="btn btn-main mt-2" onClick={() => onReply("Preview my cart")}>Show the new preview</button>
            </div>
          ) : (
            <button className="btn btn-main mt-4 w-full sm:w-auto sm:px-8" onClick={() => onReply("Yes, place the order")}>Yes, order it for ₹{preview.total}</button>
          )}
        </section>
      )}
      {last && !order && found.length > 0 && <DishCards dishes={found} swap={preview !== null} onPick={onReply} />}
      {order && <LiveOrder key={order.order_id} initial={order} />}
    </div>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto w-[min(32rem,calc(100vw-2rem))] rise rounded-2xl bg-panel p-5 md:p-6 text-ink backdrop:bg-ink/50">
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 className="text-2xl font-bold">{title}</h2>
        <button type="button" className="btn btn-icon btn-quiet -mt-1" aria-label="Close" onClick={() => ref.current?.close()}><Icon name="close" /></button>
      </div>
      {children}
    </dialog>
  );
}

function ProfileDialog({ user, onClose, onSaved }: { user: PublicUser; onClose: () => void; onSaved: (user: PublicUser) => void }) {
  const [error, setError] = useState("");
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      onSaved((await api<{ user: PublicUser }>("/api/me", readProfile(new FormData(event.currentTarget)), "PUT")).user);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title="Your food profile" onClose={onClose}>
      <form onSubmit={save} className="grid gap-4">
        <ProfileFields user={user} />
        {error && <p role="alert" className="text-chilli">{error}</p>}
        <button className="btn btn-main">Save profile</button>
      </form>
    </Dialog>
  );
}

function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const config = JSON.stringify({ mcpServers: { twiggy: { url: `${window.location.origin}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  return (
    <Dialog title="Connect an assistant" onClose={onClose}>
      <p className="mb-3">Order from Cursor, MCP Inspector or any assistant that supports MCP, with this same profile and cart.</p>
      {token ? (
        <>
          <pre className="overflow-x-auto rounded-lg bg-ink p-3 text-xs text-white">{config}</pre>
          <p className="my-3 text-muted">Copy it now. The token is shown only once, and anyone who has it can order as you.</p>
          <button className="btn btn-main" onClick={() => void navigator.clipboard.writeText(config)}>Copy config</button>
        </>
      ) : (
        <button className="btn btn-main" onClick={() => void api<{ token: string }>("/api/token", {}).then((r) => setToken(r.token)).catch((e: Error) => setError(e.message))}>
          Create a token
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-chilli">{error}</p>}
    </Dialog>
  );
}
