"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { safePath } from "@/lib/safePath";
import { supabaseBrowser } from "@/lib/supabase/client";
import { AuthSide } from "@/components/AuthSide";
import { SIDE_HEADINGS } from "@/lib/memberWords";
import { AUTH_WORDS, cleanEmail } from "@/lib/authWords";

export function SignInForm() {
  const router = useRouter();
  const next = safePath(useSearchParams().get("next"), "/watchlist");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = cleanEmail(f.get("email")), password = String(f.get("password") || "");
    if (!email || !password) { setErr(AUTH_WORDS.enterBoth); return; }
    setBusy(true);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) { setErr(error.message.includes("confirm") ? AUTH_WORDS.confirmFirst : AUTH_WORDS.badLogin); return; }
    router.push(next);
    router.refresh();
  }
  return (
    <div className="wrap"><div className="join">
      <AuthSide heading={<>{SIDE_HEADINGS.signin[0]} <span className="serif" style={{ color: "var(--sun)" }}>{SIDE_HEADINGS.signin[1]}</span></>} />
      <div className="formwrap">
        <form onSubmit={submit} noValidate>
          <h1 style={{ fontSize: "clamp(34px,4vw,46px)", fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1 }}>Sign in.</h1>
          <span className="muted" style={{ fontSize: 16 }}>New here? <Link className="blue" href={`/join?next=${encodeURIComponent(next)}`} style={{ fontWeight: 700 }}>Create an account ›</Link></span>
          <label className="field"><span>Email</span><input className="input" name="email" type="email" autoComplete="email" /></label>
          <label className="field"><span>Password</span><input className="input" name="password" type="password" autoComplete="current-password" /></label>
          <Link className="linkbtn" href="/forgot" style={{ alignSelf: "flex-start", marginTop: -6 }}>Forgot password?</Link>
          {err && <div className="notice bad">{err}</div>}
          <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </div>
    </div></div>
  );
}
