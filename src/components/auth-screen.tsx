"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "./api";
import { ProfileFields, readProfile } from "./profile-fields";

export function AuthScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
    <main className="mx-auto grid min-h-dvh max-w-5xl items-center gap-10 px-4 py-10 md:grid-cols-2">
      <div>
        <p className="font-semibold text-chilli">Twiggy</p>
        <h1 className="mt-2 text-5xl leading-[1.05] font-bold text-balance">Tell Genie what you feel like eating.</h1>
        <p className="mt-4 max-w-md text-lg text-muted">
          Order by chatting, in English or Hinglish. Your diet and allergies are checked on every dish, and nothing is ordered until you say yes.
        </p>
      </div>
      <form onSubmit={submit} className="grid gap-4 rounded-2xl border border-line bg-panel p-6">
        <h2 className="text-2xl font-bold">{mode === "login" ? "Log in" : "Create your account"}</h2>
        {mode === "signup" && <label>Name<input name="name" required maxLength={80} className="field" autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required className="field" autoComplete="email" /></label>
        <label>Password
          <input name="password" type="password" required minLength={8} maxLength={72} className="field" autoComplete={mode === "login" ? "current-password" : "new-password"} />
        </label>
        {mode === "signup" && <ProfileFields />}
        {error && <p role="alert" className="rounded-lg bg-chilli-soft px-3 py-2 text-chilli">{error}</p>}
        <button className="btn btn-main" disabled={busy}>{mode === "login" ? "Log in" : "Create account"}</button>
        <button type="button" className="text-left text-muted underline" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>
          {mode === "login" ? "New here? Create an account" : "Already have an account? Log in"}
        </button>
      </form>
    </main>
  );
}
