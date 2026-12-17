"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { AuthSide } from "@/components/AuthSide";
import { SIDE_HEADINGS } from "@/lib/memberWords";
import { AUTH_WORDS, cleanEmail, fillAuth } from "@/lib/authWords";

export default function Forgot() {
  const [sent, setSent] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = cleanEmail(new FormData(e.currentTarget).get("email"));
    await supabaseBrowser().auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/callback?next=/reset` });
    setSent(email);
  }
  return (
    <div className="wrap"><div className="join">
      <AuthSide heading={<>{SIDE_HEADINGS.forgot[0]} <span className="serif" style={{ color: "var(--sun)" }}>{SIDE_HEADINGS.forgot[1]}</span></>} />
      <div className="formwrap">
        <form onSubmit={submit}>
          <h1 style={{ fontSize: "clamp(34px,4vw,46px)", fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1 }}>Reset your password.</h1>
          {sent ? <p style={{ fontSize: 17 }}>{fillAuth(AUTH_WORDS.resetLinkSent, { email: sent })}</p> : (
            <>
              <span className="muted">Enter your email and we&apos;ll send you a reset link.</span>
              <label className="field"><span>Email</span><input className="input" name="email" type="email" autoComplete="email" required /></label>
              <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }}>Send reset link</button>
            </>
          )}
        </form>
      </div>
    </div></div>
  );
}
