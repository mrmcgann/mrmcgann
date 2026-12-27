"use client";
import { ID_CHECK } from "@/lib/stores";
import { isWeakPassword } from "@/lib/passwords";
import { AUTH_WORDS, codeDigits, joinForm, joinProblems } from "@/lib/authWords";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { supabaseBrowser } from "@/lib/supabase/client";
import { AuthSide } from "@/components/AuthSide";
import { Tick } from "@/components/CarArt";
import { maskMobile } from "@/lib/format";
import { STATES } from "@/lib/grades";
import { DEFAULT_FEES, type Profile } from "@/lib/types";
import { DepositPay } from "@/components/deposit/DepositPay";
import type { Bank } from "@/components/deposit/PayBox";
import { depositSteps, holdSteps, joinSteps } from "@/lib/deposits";
import { safePath } from "@/lib/safePath";
import { sellNoun } from "@/lib/vehicles";
import { useSellCategories } from "@/components/SiteSettings";
import { TopUp } from "@/components/balance/TopUp";
import { AUTH_UNLOCKS, AUTH_FREE } from "@/lib/balance";
import { INTENTS, JOIN_AGREE, JOIN_WORDS, SIDE_HEADINGS, joinDone } from "@/lib/memberWords";
import { fillAuth } from "@/lib/authWords";
import { money } from "@/lib/format";

type Me = { user: { id: string; email: string } | null; profile: Profile | null; missing: number[];
  config: { stripe: boolean; testMode: boolean; sms: boolean; payId?: boolean; bank?: Bank; payMode?: "transfer" | "deposit" | "card" | "hold" | "direct";
    hold?: { hold_amount?: number; hold_high?: number; hold_high_from?: number } } };
let stripePromise: Promise<Stripe | null> | null = null;
const getStripeJs = () => (stripePromise ??= loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || ""));

function Field({ id, label, error, ...rest }: { id: string; label: string; error?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field"><span>{label}</span>
      <input id={id} name={id} className={`input${error ? " err" : ""}`} aria-invalid={!!error} {...rest} />
      {error && <span className="errmsg">{error}</span>}
    </label>
  );
}

const INTENT_COLOURS = ["var(--sun)", "var(--berry)", "var(--lime)"];

const H = ({ t, sub }: { t: string; sub?: React.ReactNode }) => (
  <>
    <h1 style={{ fontSize: "clamp(34px,4vw,46px)", fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1 }}>{t}</h1>
    {sub && <span className="muted" style={{ fontSize: 16 }}>{sub}</span>}
  </>
);

export function JoinWizard() {
  const noun = sellNoun(useSellCategories());
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") ? safePath(params.get("next")) : "";
  const [me, setMe] = useState<Me | null>(null);
  const [step, setStep] = useState<number>(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (preferred?: number) => {
    const r: Me = await (await fetch("/api/me", { cache: "no-store" })).json();
    // Sellers don't need a bidding deposit (on the marketplace they authenticate like everyone else)
    if (params.get("seller") && (r.profile?.pay_mode ?? r.config.payMode) !== "direct") r.missing = (r.missing || []).filter((n: number) => n !== 4);
    setMe(r);
    const asked = preferred || Number(params.get("step")) || 0;
    const steps = joinSteps(r.profile?.pay_mode ?? r.config.payMode);
    if (!r.user) setStep(1);
    else if (asked && asked > 1 && steps.includes(asked)) setStep(asked);
    else if (r.missing.length) setStep(r.missing[0]);
    else setStep(99);
    return r;
  }, [params]);

  useEffect(() => {
    // back from Stripe's page after a top-up (step 4): record it now (the webhook records it too; it counts once)
    const session = params.get("session");
    if (session && /^cs_[A-Za-z0-9_]+$/.test(session)) {
      fetch("/api/balance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "confirm", sessionId: session }) })
        .catch(() => undefined).finally(() => { void load(); });
      return;
    }
    load();
  }, [load, params]);

  function finish() {
    router.push(joinDone(next, me?.profile?.intent));
    router.refresh();
  }
  async function advance() {
    const r = await load(-1);
    if (!r.missing.length) finish();
  }

  // Step 1: account
  async function submitAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = joinForm({ email: f.get("email"), password: f.get("password"), creator: f.get("creator"), terms: f.get("terms") === "on" });
    const { email, password, creator } = form;
    const err = joinProblems(form);
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    const db = supabaseBrowser();
    // a creator's code is kept with the sign-in; the server counts it when the account is opened (creator agreement 6.2)
    const { data, error } = await db.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/auth/callback?next=/join`, ...(creator ? { data: { creator_code: creator } } : {}) } });
    setBusy(false);
    if (error && isWeakPassword(error)) { setErrors({ password: AUTH_WORDS.breached }); return; }
    if (error) { setErrors({ email: error.message.includes("registered") ? AUTH_WORDS.emailTaken : error.message }); return; }
    if (!data.session) { setPendingEmail(email); setNotice(""); return; }
    await fetch("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ terms: true }) });
    router.refresh();
    await load(2);
  }

  // Step 1b: email verification code
  const [pendingEmail, setPendingEmail] = useState("");
  async function submitEmailCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = codeDigits(new FormData(e.currentTarget).get("emailcode"));
    if (token.length !== 6) { setErrors({ emailcode: AUTH_WORDS.sixDigits }); return; }
    setBusy(true);
    const { error } = await supabaseBrowser().auth.verifyOtp({ email: pendingEmail, token, type: "email" });
    setBusy(false);
    if (error) { setErrors({ emailcode: AUTH_WORDS.badCode }); return; }
    setErrors({});
    await fetch("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ terms: true }) });
    router.refresh();
    await load(2);
  }
  async function resendEmail() {
    await supabaseBrowser().auth.resend({ type: "signup", email: pendingEmail, options: { emailRedirectTo: `${location.origin}/auth/callback?next=/join` } });
    setNotice(AUTH_WORDS.newCode);
  }

  // Step 2: details
  const [intent, setIntent] = useState("buy");
  async function submitDetails(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget).entries());
    setBusy(true);
    const res = await fetch("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, intent }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setErrors(data.errors || { first_name: data.error }); return; }
    setErrors({});
    const r = await load(-1);
    if (r.missing.includes(3)) sendCode(true);
    else if (!r.missing.length) finish();
  }

  // Step 3: mobile
  const [sent, setSent] = useState(false);
  async function sendCode(silent = false) {
    const res = await fetch("/api/verify/send", { method: "POST" });
    const data = await res.json();
    if (!res.ok) { setErrors({ code: data.error }); return; }
    setSent(true);
    if (!silent) setNotice("New code sent.");
  }
  async function submitCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") || "");
    setBusy(true);
    const res = await fetch("/api/verify/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setErrors({ code: data.error }); return; }
    setErrors({}); setNotice("");
    await advance();
  }

  // Step 4: card
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  async function startCard() {
    setBusy(true);
    const res = await fetch("/api/stripe/setup", { method: "POST" });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setErrors({ card: data.error }); return; }
    if (data.test) { await advance(); return; }
    setClientSecret(data.clientSecret);
  }

  // Step 5: ID
  const [idState, setIdState] = useState<string | null>(null);
  useEffect(() => {
    if (step === 5 && params.get("identity") === "return") {
      fetch("/api/identity/refresh", { method: "POST" }).then((r) => r.json()).then((d) => { setIdState(d.status); if (d.status === "verified") advance(); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  async function checkId() {
    const d = await (await fetch("/api/identity/refresh", { method: "POST" })).json();
    setIdState(d.status);
    if (d.status === "verified") advance();
  }
  async function startId() {
    setBusy(true);
    const res = await fetch("/api/identity/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ returnTo: `/join?step=5&identity=return${next ? `&next=${encodeURIComponent(next)}` : ""}${params.get("seller") ? "&seller=1" : ""}` }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { setErrors({ id: data.error }); return; }
    if (data.test) { await advance(); return; }
    location.href = data.url;
  }

  const p = me?.profile;
  // the marketplace (pay mode 'direct'): its own words, the new website's too (src/lib/memberWords.ts)
  const market = (p?.pay_mode ?? me?.config.payMode) === "direct";
  const done = [me?.user ? 1 : 0, p?.details_done ? 2 : 0, p?.mobile_verified ? 3 : 0, (p?.payment_ok ?? p?.payment_method_id) ? 4 : 0, p?.id_status === "verified" ? 5 : 0].filter(Boolean);
  let form: React.ReactNode = null;

  if (!me || step === 0) form = <p className="muted">Loading…</p>;
  else if (step === 1) {
    form = pendingEmail ? (
      <form onSubmit={submitEmailCode} noValidate>
        <H t={JOIN_WORDS.emailTitle} sub={<>{JOIN_WORDS.emailSub.split("{email}")[0]}<b style={{ color: "var(--ink)" }}>{pendingEmail}</b>{JOIN_WORDS.emailSub.split("{email}")[1]}</>} />
        <Field id="emailcode" label="Email code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" error={errors.emailcode} style={{ fontSize: 28, fontWeight: 800, letterSpacing: ".4em", textAlign: "center", height: 68 }} />
        {notice && <span className="hint">{notice}</span>}
        <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy}>{busy ? "Checking…" : "Verify email"}</button>
        <button type="button" className="linkbtn" style={{ alignSelf: "center" }} onClick={resendEmail}>Send a new code</button>
        <button type="button" className="linkbtn" style={{ alignSelf: "center", color: "var(--muted)" }} onClick={() => { setPendingEmail(""); setNotice(""); }}>Use a different email</button>
      </form>
    ) : (
      <form onSubmit={submitAccount} noValidate>
        <H t={JOIN_WORDS.accountTitle} sub={<>Free to join. Already a member? <Link className="blue" href={`/signin${next ? `?next=${next}` : ""}`} style={{ fontWeight: 700 }}>Sign in ›</Link></>} />
        <Field id="email" label="Email" type="email" autoComplete="email" error={errors.email} />
        <Field id="password" label="Password" type="password" autoComplete="new-password" error={errors.password} />
        {!errors.password && <span className="hint" style={{ marginTop: -8 }}>At least 10 characters.</span>}
        <Field id="creator" label="Creator code (optional)" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={30} placeholder="If a creator gave you one" error={errors.creator} />
        <label style={{ display: "flex", gap: 12, alignItems: "flex-start", fontSize: 14, color: "var(--ink2)" }}>
          <input type="checkbox" name="terms" style={{ width: 20, height: 20, margin: "1px 0 0", flexShrink: 0, accentColor: "#2F5BFF" }} />
          {market
            ? <span>{JOIN_AGREE.before}<Link className="blue" href="/terms" target="_blank" style={{ fontWeight: 700 }}>{JOIN_AGREE.terms}</Link>{JOIN_AGREE.between}<Link className="blue" href="/privacy" target="_blank" style={{ fontWeight: 700 }}>{JOIN_AGREE.privacy}</Link>{JOIN_AGREE.after}</span>
            : <span>I&apos;m 18 or over and agree to the <Link className="blue" href="/terms" target="_blank" style={{ fontWeight: 700 }}>Terms of sale</Link> and <Link className="blue" href="/website-terms" target="_blank" style={{ fontWeight: 700 }}>Website terms</Link>, including that vehicles are sold as is, where is. My rights under the Australian Consumer Law aren&apos;t affected.</span>}
        </label>
        {errors.terms && <span className="errmsg">{errors.terms}</span>}
        <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy}>{busy ? "Creating…" : "Continue"}</button>
      </form>
    );
  } else if (step === 2) {
    form = (
      <form onSubmit={submitDetails} noValidate>
        <H t={JOIN_WORDS.detailsTitle} sub={market ? JOIN_WORDS.detailsSub : "Use your legal name and date of birth. They must match your ID."} />
        <div className="row2"><Field id="first_name" label="First name" autoComplete="given-name" defaultValue={p?.first_name || ""} error={errors.first_name} /><Field id="last_name" label="Last name" autoComplete="family-name" defaultValue={p?.last_name || ""} error={errors.last_name} /></div>
        <div className="row2"><Field id="dob" label="Date of birth" type="date" autoComplete="bday" defaultValue={p?.dob || ""} error={errors.dob} /><Field id="mobile" label="Mobile" type="tel" autoComplete="tel" placeholder="04xx xxx xxx" defaultValue={p?.mobile || ""} error={errors.mobile} /></div>
        <Field id="street" label="Street address" autoComplete="street-address" defaultValue={p?.street || ""} error={errors.street} />
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 96px 110px", gap: 12 }}>
          <Field id="suburb" label="Suburb" autoComplete="address-level2" defaultValue={p?.suburb || ""} error={errors.suburb} />
          <label className="field"><span>State</span><select className="input" name="state" defaultValue={p?.state || "QLD"}>{STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <Field id="postcode" label="Postcode" inputMode="numeric" maxLength={4} defaultValue={p?.postcode || ""} error={errors.postcode} />
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          <legend style={{ fontSize: 14, fontWeight: 700, padding: 0, marginBottom: 8 }}>{JOIN_WORDS.intent}</legend>
          <div className="chips">{INTENTS.map(([k, l], i) => <button type="button" key={k} aria-pressed={intent === k} onClick={() => setIntent(k)} style={{ background: intent === k ? INTENT_COLOURS[i] : "var(--panel)" }}>{l}</button>)}</div>
        </fieldset>
        <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy}>{busy ? "Saving…" : "Send my verification code"}</button>
      </form>
    );
  } else if (step === 3) {
    form = (
      <form onSubmit={submitCode} noValidate>
        <H t={JOIN_WORDS.mobileTitle} sub={<>{JOIN_WORDS.mobileSub.split("{mobile}")[0]}<b style={{ color: "var(--ink)" }}>{maskMobile(p?.mobile)}</b>{JOIN_WORDS.mobileSub.split("{mobile}")[1]} <button type="button" className="linkbtn" onClick={() => setStep(2)}>Change number</button></>} />
        <Field id="code" label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" error={errors.code} style={{ fontSize: 28, fontWeight: 800, letterSpacing: ".4em", textAlign: "center", height: 68 }} />
        {me.config.testMode && !me.config.sms && <div className="notice">{JOIN_WORDS.testCode}</div>}
        {notice && <span className="hint">{notice}</span>}
        <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy}>Verify mobile</button>
        <button type="button" className="linkbtn" style={{ alignSelf: "center" }} onClick={() => sendCode()}>{sent ? "Resend code" : "Send code"}</button>
      </form>
    );
  } else if (step === 4 && p?.pay_mode === "direct") {
    // the marketplace (migration 50): authenticated by a top-up of at least $10, the way the reference site authenticates
    form = (
      <div style={{ display: "flex", flexDirection: "column", gap: 16, width: "min(560px,100%)" }} data-testid="join-topup">
        <H t={JOIN_WORDS.topupTitle} sub={fillAuth(JOIN_WORDS.topupSub, { min: money(10) })} />
        <ul className="authlist">{AUTH_UNLOCKS.map((u) => <li key={u}>{u}</li>)}</ul>
        <TopUp bank={me.config.bank ?? null} back={`/join?step=4${next ? `&next=${encodeURIComponent(next)}` : ""}`} compact
          onDone={(r) => { if (r.paid) void advance(); }} />
        <button type="button" className="linkbtn" style={{ alignSelf: "center", color: "var(--muted)" }} onClick={finish}>Do it later: {AUTH_FREE.charAt(0).toLowerCase()}{AUTH_FREE.slice(1)}</button>
      </div>
    );
  } else if (step === 4 && p?.pay_mode === "deposit") {
    const dep = p?.deposit;
    const fees = { ...DEFAULT_FEES, deposit_rate: dep?.rate ?? DEFAULT_FEES.deposit_rate, deposit_min: dep?.min ?? DEFAULT_FEES.deposit_min, deposit_cap: dep?.cap ?? DEFAULT_FEES.deposit_cap };
    form = (
      <div style={{ display: "flex", flexDirection: "column", gap: 18, width: "min(560px,100%)" }} data-testid="join-deposit">
        <H t="Add your bidding deposit." sub="Refundable, paid by PayID or bank transfer. We never take your card, so there's nothing to charge back and nothing to steal." />
        <ol className="dep-steps compact">
          {depositSteps(fees).map(([t, x], i) => <li key={t}><span className="n">{i + 1}</span><b>{t}</b><span>{x}</span></li>)}
        </ol>
        {dep && me.config.bank ? (
          <DepositPay fees={fees} summary={dep} bank={me.config.bank} payIdOn={!!me.config.payId} testMode={me.config.testMode} compact
            back={next ? { href: next, label: "Back to where you were" } : { href: "/auctions", label: "Start bidding" }} onArrived={() => { void load(-1); }} />
        ) : <p className="muted">Loading…</p>}
        <button type="button" className="linkbtn" style={{ alignSelf: "center", color: "var(--muted)" }} onClick={finish}>Finish for now. We&apos;ll text you when it arrives</button>
      </div>
    );
  } else if (step === 4 && p?.pay_mode === "hold") {
    // Like Truck Dealers Australia (migration 40): a credit or debit card on file to bid, held on only when you win.
    form = (
      <div style={{ display: "flex", flexDirection: "column", gap: 15, width: "min(520px,100%)" }} data-testid="join-card">
        <H t="Add a credit or debit card." sub="Needed to bid. Nothing is charged to add it. If you win, we hold an amount on it until your payment clears." />
        <ol className="dep-steps compact">
          {holdSteps({ ...DEFAULT_FEES, ...(me.config.hold || {}) }).map(([t, x], i) => <li key={t}><span className="n">{i + 1}</span><b>{t}</b><span>{x}</span></li>)}
        </ol>
        {p?.payment_method_id && !p.card_expired && !clientSecret && (
          <div style={{ display: "flex", alignItems: "center", gap: 14, padding: 18, borderRadius: 18, border: "2px solid var(--mint)" }}>
            <span className="tick"><Tick /></span><b style={{ flexGrow: 1 }}>{p.card_brand} ending {p.card_last4} is on file.</b>
            <button className="linkbtn" onClick={finish}>Keep it</button>
          </div>
        )}
        {p?.card_expired && !clientSecret && <div className="notice bad">Your {p.card_brand} ending {p.card_last4} has expired. Add your new card to keep bidding.</div>}
        {clientSecret ? (
          <Elements stripe={getStripeJs()} options={{ clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: "#2F5BFF", borderRadius: "14px", fontFamily: "system-ui" } } }}>
            <CardForm onSaved={advance} />
          </Elements>
        ) : (
          <>
            {errors.card && <div className="notice bad">{errors.card}</div>}
            <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} onClick={startCard} disabled={busy}>{busy ? "Loading…" : p?.payment_method_id ? "Replace card" : me.config.stripe ? "Add a card" : "Add a test card (test mode)"}</button>
            <span className="hint">Credit and debit cards in your name. Prepaid cards can&apos;t be used. Cards are handled by Stripe: Tyrebiter never sees or stores your card number.</span>
          </>
        )}
      </div>
    );
  } else if (step === 4 && p?.pay_mode === "card") {
    form = (
      <div style={{ display: "flex", flexDirection: "column", gap: 15, width: "min(500px,100%)" }}>
        <H t="Add a payment card." sub="Required to bid. No charge today. If you win, payment is taken automatically as soon as the auction ends." />
        <div className="soft" style={{ gap: 10 }}>
          <b style={{ fontSize: 17 }}>How paying works</b>
          <div className="check" style={{ border: 0, padding: "4px 0" }}><span className="tick"><Tick /></span><span><b>Total under $5,000</b><br /><span className="muted" style={{ fontSize: 14 }}>Charged to your card in full straight away when the auction ends.</span></span></div>
          <div className="check" style={{ border: 0, padding: "4px 0" }}><span className="tick"><Tick /></span><span><b>$5,000 or more</b><br /><span className="muted" style={{ fontSize: 14 }}>A deposit ($500, or $1,000 over $20,000) is charged straight away. You lose it only if you don’t pay. Pay the balance by bank transfer within 2 business days.</span></span></div>
        </div>
        {p?.payment_method_id && !clientSecret && (
          <div style={{ display: "flex", alignItems: "center", gap: 14, padding: 18, borderRadius: 18, border: "2px solid var(--mint)" }}>
            <span className="tick"><Tick /></span><b style={{ flexGrow: 1 }}>{p.card_brand} ending {p.card_last4} is on file.</b>
            <button className="linkbtn" onClick={finish}>Keep it</button>
          </div>
        )}
        {clientSecret ? (
          <Elements stripe={getStripeJs()} options={{ clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: "#2F5BFF", borderRadius: "14px", fontFamily: "system-ui" } } }}>
            <CardForm onSaved={advance} />
          </Elements>
        ) : (
          <>
            {errors.card && <div className="notice bad">{errors.card}</div>}
            <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} onClick={startCard} disabled={busy}>{busy ? "Loading…" : p?.payment_method_id ? "Replace card" : me.config.stripe ? "Add a card" : "Add a test card (test mode)"}</button>
            <span className="hint">Cards are handled by Stripe. Tyrebiter never sees or stores your card number.</span>
          </>
        )}
      </div>
    );
  } else if (step === 5) {
    form = (
      <div style={{ display: "flex", flexDirection: "column", gap: 15, width: "min(500px,100%)" }}>
        {market ? <H t={ID_CHECK.title} sub={ID_CHECK.sub} /> : <H t="Verify your ID." sub="Required once, before your first bid. Your name and date of birth must match your document." />}
        <div className="soft">
          {market ? <span>{ID_CHECK.how}</span> : <span>You&apos;ll take a photo of your <b>driver licence or passport</b>. It takes about a minute. Queensland law has the auctioneer see ID before anyone bids.</span>}
          <span style={{ fontSize: 14 }}>Checking <b>{p?.first_name} {p?.last_name}</b>, born <b>{p?.dob}</b>. <button className="linkbtn" onClick={() => setStep(2)}>Wrong? Edit</button></span>
        </div>
        {(idState ?? p?.id_status) === "pending" && <div className="notice">{market ? ID_CHECK.pending : "We're still checking your ID. This usually takes a minute or two."} <button className="linkbtn" onClick={checkId}>{ID_CHECK.again}</button></div>}
        {(idState === "failed" || p?.id_status === "failed") && <div className="notice bad">{market ? ID_CHECK.failed : "We couldn't verify your ID, or the name and date of birth didn't match your details. Check your details and try again."}</div>}
        {errors.id && <div className="notice bad">{errors.id}</div>}
        <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} onClick={startId} disabled={busy}>{busy ? ID_CHECK.opening : market ? ID_CHECK.start(!me.config.stripe) : me.config.stripe ? "Verify my ID" : "Verify ID (test mode)"}</button>
        <span className="hint">{ID_CHECK.hint}</span>
        <button className="linkbtn" style={{ alignSelf: "center", color: "var(--muted)" }} onClick={finish}>Verify later</button>
      </div>
    );
  } else {
    form = (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <H t={JOIN_WORDS.readyTitle} sub={p?.pay_mode === "direct" ? JOIN_WORDS.readySub : p?.pay_mode === "card" ? "Mobile, card and ID are all verified." : p?.pay_mode === "hold" ? "Mobile and ID verified, and your card is on file. Bid on anything you like: if you win, we hold an amount on your card and you pay by PayID or bank transfer within 3 business days." : p?.pay_mode !== "deposit" ? "Mobile and ID verified. Bid on anything you like: if you win, pay by PayID or bank transfer within 3 business days." : `Mobile and ID verified, and your deposit is in. ${p?.deposit?.unlimited ? "You can bid any amount." : p?.deposit?.limit ? `You can bid up to $${Number(p.deposit.limit).toLocaleString("en-AU")}.` : ""}`} />
        <button className="btn btn-blue" onClick={finish}>Continue</button>
      </div>
    );
  }

  return (
    <div className="wrap">
      <div className="join">
        <AuthSide heading={market ? <>{SIDE_HEADINGS.join[0]} <span className="serif" style={{ color: "var(--sun)" }}>{SIDE_HEADINGS.join[1]}</span></> : <>Your next {noun} is <span className="serif" style={{ color: "var(--sun)" }}>already here.</span></>} step={step >= 1 && step <= 5 ? step : 5} done={done} steps={joinSteps(p?.pay_mode ?? me?.config.payMode)}
          cardStep={(p?.pay_mode ?? me?.config.payMode) === "hold"} topupStep={(p?.pay_mode ?? me?.config.payMode) === "direct"}
          />
        <div className="formwrap">{form}</div>
      </div>
    </div>
  );
}

function CardForm({ onSaved }: { onSaved: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    const { error, setupIntent } = await stripe.confirmSetup({ elements, redirect: "if_required", confirmParams: { return_url: `${location.origin}/join?step=4` } });
    if (error || !setupIntent) { setErr(error?.message || "We couldn't save that card."); setBusy(false); return; }
    const res = await fetch("/api/stripe/card-saved", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setupIntentId: setupIntent.id }) });
    setBusy(false);
    if (!res.ok) { setErr((await res.json()).error); return; }
    onSaved();
  }
  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <PaymentElement />
      {err && <div className="notice bad">{err}</div>}
      <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy || !stripe}>{busy ? "Saving…" : "Save card"}</button>
    </form>
  );
}
