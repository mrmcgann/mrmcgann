"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthSide } from "@/components/AuthSide";
import { supabaseBrowser } from "@/lib/supabase/client";
import { safePath } from "@/lib/safePath";
import { AUTH_WORDS, codeDigits, twoStepQr } from "@/lib/authWords";
import { TWO_STEP_PAGE as w } from "@/lib/staffWords";

type Mode = { k: "loading" } | { k: "enrol"; factorId: string; qr: string; secret: string } | { k: "verify"; factorId: string } | { k: "error"; text: string };

// Two-step sign-in with an authenticator app (Supabase MFA, TOTP). Admins must pass it every time they sign in
// before anything in Admin works; the database checks it too, so a stolen password alone isn't enough.
export function TwoStep() {
  const router = useRouter();
  const next = safePath(useSearchParams().get("next"), "/admin");
  const [mode, setMode] = useState<Mode>({ k: "loading" });
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const start = useCallback(async () => {
    const auth = supabaseBrowser().auth;
    const { data: level } = await auth.mfa.getAuthenticatorAssuranceLevel();
    if (level?.currentLevel === "aal2") { router.replace(next); return; }
    const { data, error } = await auth.mfa.listFactors();
    if (error) { setMode({ k: "error", text: AUTH_WORDS.totpSignInAgain }); return; }
    const ready = (data?.totp as { id: string; status: string }[] | undefined)?.find((f) => f.status === "verified");
    if (ready) { setMode({ k: "verify", factorId: ready.id }); return; }
    // a half-finished set-up from before is cleared so the new code matches
    for (const f of (data?.all || []) as { id: string; status: string }[]) if (f.status !== "verified") await auth.mfa.unenroll({ factorId: f.id });
    const { data: e, error: enrolErr } = await auth.mfa.enroll({ factorType: "totp", friendlyName: `Tyrebiter ${new Date().toISOString().slice(0, 10)}`, issuer: "Tyrebiter" });
    if (enrolErr || !e) { setMode({ k: "error", text: AUTH_WORDS.totpSetupFailed }); return; }
    setMode({ k: "enrol", factorId: e.id, qr: twoStepQr(e.totp.qr_code), secret: e.totp.secret });
  }, [next, router]);
  useEffect(() => { void start(); }, [start]);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (mode.k !== "enrol" && mode.k !== "verify") return;
    const clean = codeDigits(code);
    if (clean.length !== 6) { setErr(AUTH_WORDS.totpEnter); return; }
    setBusy(true); setErr("");
    const { error } = await supabaseBrowser().auth.mfa.challengeAndVerify({ factorId: mode.factorId, code: clean });
    setBusy(false);
    if (error) { setErr(AUTH_WORDS.totpWrong); setCode(""); return; }
    router.replace(next);
    router.refresh();
  }

  const codeBox = (
    <>
      <label className="field"><span>{w.code}</span>
        <input className={`input${err ? " err" : ""}`} id="totp" name="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" autoFocus
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} aria-invalid={!!err} data-testid="totp-code"
          style={{ fontSize: 28, fontWeight: 800, letterSpacing: ".4em", textAlign: "center", height: 68 }} />
        {err && <span className="errmsg" role="alert">{err}</span>}
      </label>
      <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy} data-testid="totp-go">{busy ? w.checkingCode : w.go}</button>
    </>
  );

  return (
    <div className="wrap"><div className="join">
      <AuthSide heading={<>{w.side[0]} <span className="serif" style={{ color: "var(--sun)" }}>{w.side[1]}</span></>}
        perks={w.perks}
        note={w.note} />
      <div className="formwrap">
        <form onSubmit={submit} noValidate style={{ display: "flex", flexDirection: "column", gap: 16 }} data-testid="two-step">
          <h1 style={{ fontSize: "clamp(34px,4vw,46px)", fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1 }}>{w.heading}</h1>
          {mode.k === "loading" && <span className="muted">{w.loading}</span>}
          {mode.k === "error" && <div className="notice bad">{mode.text}</div>}
          {mode.k === "verify" && (
            <>
              <span className="muted" style={{ fontSize: 16 }}>{w.verify}</span>
              {codeBox}
            </>
          )}
          {mode.k === "enrol" && (
            <>
              <span className="muted" style={{ fontSize: 16 }}>{w.enrol}</span>
              <ol className="ts-steps">
                <li><b>{w.steps[0][0]}</b><span>{w.steps[0][1]}</span></li>
                <li><b>{w.steps[1][0]}</b><span>{w.steps[1][1]}</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mode.qr} alt={w.qrAlt} width={184} height={184} className="ts-qr" data-testid="totp-qr" />
                  <span className="ts-key">{w.cantScan} <code data-testid="totp-secret">{mode.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
                    <button type="button" className="copybtn" onClick={() => { navigator.clipboard?.writeText(mode.secret).then(() => setCopied(true)).catch(() => undefined); }}>{copied ? w.copied : w.copy}</button></span>
                </li>
                <li><b>{w.steps[2][0]}</b><span>{w.steps[2][1]}</span></li>
              </ol>
              {codeBox}
            </>
          )}
        </form>
      </div>
    </div></div>
  );
}
