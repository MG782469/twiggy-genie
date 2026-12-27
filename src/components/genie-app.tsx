"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicUser } from "@/lib/http";
import type { Ideas } from "@/lib/ideas";
import { api } from "./api";
import { GroupOrder, type GroupData } from "./group-order";
import { CartLines, LiveOrder, type CartData, type OrderData } from "./order-parts";
import { DIET_LABEL, ProfileFields, readProfile } from "./profile-fields";
import { ToolStep, type ToolResult } from "./tool-step";
import { useVoice } from "./use-voice";

const EMPTY: CartData = { restaurant: null, items: [], total: 0, eta_minutes: null, warnings: [] };
const SUGGESTIONS = ["Something spicy under ₹300 in 30 minutes", "Kuch meetha chahiye, 150 ke andar", "Biryani for two", "My usual, please"];

const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim();

/** Genie writes light Markdown. We only need bold, as React nodes, so no HTML from the model is ever rendered. */
function Prose({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap">{text.split(/\*\*(.+?)\*\*/g).map((s, i) => (i % 2 ? <strong key={i}>{s}</strong> : s))}</p>;
}

export function GenieApp({ initialUser }: { initialUser: PublicUser }) {
  const router = useRouter();
  const [user, setUser] = useState(initialUser);
  const [cart, setCart] = useState<CartData>(EMPTY);
  const [group, setGroup] = useState<GroupData | null>(null);
  const [ideas, setIdeas] = useState<Ideas | null>(null);
  const [input, setInput] = useState("");
  const [panel, setPanel] = useState<"profile" | "connect" | null>(null);
  const spoken = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const refreshCart = useCallback(() => {
    void api<CartData>("/api/cart").then(setCart).catch(() => {});
    void api<{ group: GroupData | null }>("/api/group").then((r) => setGroup(r.group)).catch(() => {});
  }, []);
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
  useEffect(() => void api<Ideas>("/api/ideas").then(setIdeas).catch(() => {}), [user]);
  // Braces matter: newer browsers return a promise here, and an effect may only return a cleanup function.
  useEffect(() => { void end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);
  useEffect(() => {
    const last = messages.at(-1);
    if (status === "ready" && spoken.current && last?.role === "assistant") {
      spoken.current = false;
      speak(textOf(last));
    }
  }, [status, messages, speak]);

  return (
    <div className="mx-auto flex h-dvh max-w-6xl flex-col px-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-3">
        <h1 className="mr-auto text-xl font-bold md:mr-0">Genie <span className="font-normal text-muted">by Twiggy</span></h1>
        <button className="btn btn-quiet px-3 py-1 text-sm md:ml-auto md:text-base" onClick={() => setPanel("profile")}>
          {DIET_LABEL[user.diet]}{user.allergens.length > 0 && `, no ${user.allergens.join(", ").replaceAll("_", " ")}`}, {user.area}
        </button>
        <button className="btn btn-quiet px-3 py-1 text-sm md:text-base" onClick={() => setPanel("connect")}>Connect an assistant</button>
        <button className="text-muted underline" onClick={() => void api("/api/logout", {}).then(() => router.refresh())}>Log out</button>
      </header>

      <div className="grid min-h-0 flex-1 grid-rows-[1fr_auto] gap-x-6 md:grid-cols-[1fr_20rem] md:grid-rows-1">
        <main className="flex min-h-0 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto py-5">
            {messages.length === 0 && (
              <div className="md:py-6">
                <h2 className="text-2xl font-bold md:text-3xl">Hi {user.name.split(" ")[0]}, what are you in the mood for?</h2>
                <div className="mt-4 flex flex-wrap gap-2">
                  {SUGGESTIONS.map((s) => <button key={s} className="btn btn-quiet px-3 py-1 text-sm font-normal md:text-base" onClick={() => send(s)}>{s}</button>)}
                </div>
                {ideas && ideas.dishes.length > 0 && (
                  <>
                    <h3 className="mt-6 font-bold">Ideas for this {ideas.moment} in {user.city}{ideas.temperature !== null && `, ${ideas.temperature}°C`}</h3>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ideas.dishes.map((d) => <button key={d} className="btn btn-quiet px-3 py-1 text-sm font-normal md:text-base" onClick={() => send(`I feel like ${d}`)}>{d}</button>)}
                    </div>
                  </>
                )}
              </div>
            )}
            {messages.map((m, index) => (
              <Message key={m.id} message={m} last={index === messages.length - 1 && !busy} onReply={send} />
            ))}
            {thinking && <p className="thinking text-muted" role="status">Genie is thinking<i>.</i><i>.</i><i>.</i></p>}
            {error && (
              <p role="alert" className="rounded-lg bg-chilli-soft px-3 py-2 text-chilli">
                {/^[\w '.,]{1,120}$/.test(error.message) ? error.message : "Genie could not answer."}{" "}
                <button className="underline" onClick={() => void regenerate()}>Try again</button>
              </p>
            )}
            {voice.problem && <p role="alert" className="text-chilli">{voice.problem}</p>}
            <div ref={end} />
          </div>
          <form className="flex gap-2 border-t border-line py-3" onSubmit={(e) => { e.preventDefault(); if (!busy) send(input); }}>
            <input className="field" value={input} onChange={(e) => setInput(e.target.value)} aria-label="Message Genie" maxLength={1000}
              placeholder={voice.listening ? "Listening…" : "Paneer biryani under ₹300"} />
            {voice.supported && (
              <button type="button" className={`btn ${voice.listening ? "btn-main" : "btn-quiet"}`} aria-pressed={voice.listening} onClick={voice.toggle} disabled={busy}>
                {voice.listening ? "Stop" : "Speak"}
              </button>
            )}
            {busy ? <button type="button" className="btn btn-quiet" onClick={() => void stop()}>Stop</button> : <button className="btn btn-main">Send</button>}
          </form>
        </main>

        <aside aria-label="Your cart" className="max-h-36 overflow-y-auto border-t border-line py-2 md:max-h-none md:border-t-0 md:border-l md:py-5 md:pl-6">
          <h2 className="text-lg font-bold">Your cart</h2>
          {cart.items.length ? (
            <>
              <p className="text-muted">{cart.restaurant?.name}</p>
              <CartLines cart={cart} />
              {cart.total > user.budget && <p className="mt-2 text-chilli">₹{cart.total - user.budget} over your usual budget</p>}
              <GroupOrder group={group} onChange={setGroup} />
            </>
          ) : <p className="text-muted">Empty. Dishes appear here as Genie adds them.</p>}
        </aside>
      </div>

      {panel === "profile" && <ProfileDialog user={user} onClose={() => setPanel(null)} onSaved={(u) => { setUser(u); setPanel(null); refreshCart(); }} />}
      {panel === "connect" && <ConnectDialog onClose={() => setPanel(null)} />}
    </div>
  );
}

function Message({ message, last, onReply }: { message: UIMessage; last: boolean; onReply: (text: string) => void }) {
  if (message.role === "user") {
    return <p className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-sm bg-ink px-4 py-2 whitespace-pre-wrap text-white">{textOf(message)}</p>;
  }
  const tools = message.parts.filter(isToolUIPart);
  const lastTool = tools.at(-1);
  const ok = (name: string) => {
    if (!lastTool || getToolName(lastTool) !== name || lastTool.state !== "output-available") return null;
    const result = lastTool.output as ToolResult;
    return result.isError ? null : result.structuredContent;
  };
  const preview = ok("preview_order") as CartData | null;
  const order = (ok("place_order") ?? ok("track_order")) as OrderData | null;
  return (
    <div className="max-w-2xl space-y-2">
      {message.parts.map((part, i) => {
        if (part.type === "text") return part.text.trim() ? <Prose key={i} text={part.text} /> : null;
        if (!isToolUIPart(part)) return null;
        return (
          <ToolStep key={part.toolCallId} name={getToolName(part)} input={part.input}
            running={part.state !== "output-available" && part.state !== "output-error"} result={part.state === "output-available" ? (part.output as ToolResult) : undefined} />
        );
      })}
      {preview && last && (
        <section aria-label="Order preview" className="rounded-xl border border-line bg-panel p-4">
          <p className="text-muted">{preview.restaurant?.name}</p>
          <CartLines cart={preview} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn btn-main" onClick={() => onReply("Yes, place the order")}>Yes, order it</button>
            <button className="btn btn-quiet" onClick={() => onReply("No, show me something else")}>Show something else</button>
          </div>
        </section>
      )}
      {order && <LiveOrder key={order.order_id} initial={order} />}
    </div>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl bg-panel p-6 text-ink backdrop:bg-ink/50">
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 className="text-2xl font-bold">{title}</h2>
        <button type="button" className="text-muted underline" onClick={() => ref.current?.close()}>Close</button>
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
