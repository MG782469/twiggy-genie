"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "./api";
import { DishArt } from "./dish-art";
import { Logo } from "./icons";
import { ProfileFields, readProfile } from "./profile-fields";

const TABLE = [
  ["Masala Dosa", "size-40 md:size-60"], ["Paneer Butter Masala", "size-32 md:size-48"], ["Hyderabadi Chicken Biryani", "size-36 md:size-56"],
  ["Gulab Jamun", "size-28 md:size-40"], ["Veg Thali", "size-40 md:size-60"], ["Vada Pav", "size-32 md:size-48"],
];

export function AuthScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const login = { email: form.get("email"), password: form.get("password") };
    setBusy(true);
    setError("");
    try {
      await (mode === "login" ? api("/api/login", login) : api("/api/signup", { ...login, name: form.get("name"), ...readProfile(form) }));
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh md:grid-cols-2">
      <div className="relative flex flex-col overflow-hidden bg-chilli px-5 pt-6 pb-24 text-white md:sticky md:top-0 md:h-dvh md:p-12 md:pb-0">
        <p className="flex items-center gap-2 text-xl font-bold"><Logo className="size-10 rounded-[11px] ring-2 ring-white/40" /> Genie by Twiggy</p>
        <h1 className="mt-6 max-w-lg text-4xl leading-[1.05] font-bold text-balance md:mt-12 md:text-5xl lg:text-6xl">Tell Genie what you feel like eating.</h1>
        <p className="mt-4 max-w-md text-lg">
          Order by chatting, in English or Hinglish. Your diet and allergies are checked on every dish, and nothing is ordered until you say yes.
        </p>
        <div aria-hidden className="absolute -bottom-16 left-1/2 flex w-max -translate-x-1/2 items-center gap-3 md:static md:mt-10 md:w-[calc(100%+6rem)] md:shrink-0 md:translate-x-0 md:flex-wrap md:justify-center md:gap-4 md:self-center">
          {TABLE.map(([name, size], i) => <DishArt key={name} name={name} className={`${size} ${i > 2 ? "hidden lg:block" : ""}`} />)}
        </div>
      </div>
      <form onSubmit={submit} className="z-10 mx-auto grid w-full max-w-lg content-center gap-4 px-5 py-10 md:px-10">
        <h2 className="text-3xl font-bold">{mode === "login" ? "Log in" : "Create your account"}</h2>
        {mode === "signup" && <label>Name<input name="name" required maxLength={80} className="field" autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required className="field" autoComplete="email" /></label>
        <label>Password
          <span className="relative block">
            <input name="password" type={visible ? "text" : "password"} required minLength={8} maxLength={72} className="field pr-16" autoComplete={mode === "login" ? "current-password" : "new-password"} />
            <button type="button" className="absolute inset-y-0 right-0 px-3 text-sm font-semibold text-muted hover:text-ink" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>{visible ? "Hide" : "Show"}</button>
          </span>
          {mode === "signup" && <span className="text-sm text-muted">At least 8 characters</span>}
        </label>
        {mode === "signup" && <ProfileFields />}
        {error && <p role="alert" className="rounded-lg bg-chilli-soft px-3 py-2 text-chilli">{error}</p>}
        <button className="btn btn-main" disabled={busy}>{busy ? "One moment…" : mode === "login" ? "Log in" : "Create account"}</button>
        <button type="button" className="btn btn-quiet" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>
          {mode === "login" ? "New here? Create an account" : "Already have an account? Log in"}
        </button>
        <Link href="/credits" className="text-sm text-muted underline">Photo credits</Link>
      </form>
    </main>
  );
}
