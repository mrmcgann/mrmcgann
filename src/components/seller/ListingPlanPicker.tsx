"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { moneyAuto as money } from "@/lib/format";
import {
  EXTRAS, EXTRA_KEYS, INCLUDED, PACKAGES, PACKAGE_KEYS, RUN_DAYS_MAX, RUN_DAYS_MIN, DEFAULT_END_HOUR, DEFAULT_RUN_DAYS, SUBTITLE_MAX,
  closeAt, closeLabel, cleanPlan, extraPrice, freeRelistDays, freeRelistLine, hourLabel, mergePlan, optionsProblem, packagePrice, planHas, planMore,
  planPrice, type ExtraKey, type ListingPlan, type PackageKey,
} from "@/lib/listingPlans";

type Prices = Parameters<typeof packagePrice>[2];

/** The seller chooses how long their auction runs, when it closes and how it's shown, then pays what's due (migration
 *  47) from their Tyrebiter balance or by card (migration 50), and it goes live straight away. Before it goes live:
 *  everything. Once it's live: a better package or more extras, paying only the difference. Back from Stripe, the page
 *  carries ?session=…, which this confirms (the webhook records it too; it counts once). */
export function ListingPlanPicker({ lotId, status, state, band, bandText, prices, current, paid, hasPaid, runDays, endHour, subtitle, session, balance = 0, authenticated = false, hideRun = false }: {
  lotId: number; status: string; state: string | null; band: number; bandText: string; prices: Prices; current: ListingPlan; paid: number; hasPaid: boolean;
  runDays: number | null; endHour: number | null; subtitle: string | null; session?: string | null; balance?: number; authenticated?: boolean;
  /** how long it runs was chosen already (List an item's price step) */
  hideRun?: boolean;
}) {
  const router = useRouter();
  const live = status === "live";
  const [pkg, setPkg] = useState<PackageKey>(current.package);
  const [extras, setExtras] = useState<ExtraKey[]>(current.extras);
  const [days, setDays] = useState(String(runDays ?? DEFAULT_RUN_DAYS));
  const [hour, setHour] = useState(String(endHour ?? DEFAULT_END_HOUR));
  const [sub, setSub] = useState(subtitle || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [how, setHow] = useState<"balance" | "card">("balance");
  useEffect(() => {
    if (!session) return;
    fetch("/api/listing-fee", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session, lotId }) })
      .then(() => router.replace("/sell/dashboard")).catch(() => undefined);
  }, [session, router, lotId]);

  // a paid-for or live listing is never moved down: what's chosen, plus what it already has
  const locked = live || hasPaid;
  const plan = useMemo(() => (locked ? mergePlan(current, { package: pkg, extras }) : cleanPlan({ package: pkg, extras })), [locked, current, pkg, extras]);
  const price = planPrice(plan, band, prices);
  const due = Math.max(price - paid, 0);
  const more = planMore(current, plan);
  const rank = (k: PackageKey) => PACKAGE_KEYS.indexOf(k);
  const closes = closeAt(new Date(), Number(days), Number(hour), state);
  const showSub = planHas(plan, "subtitle");
  const subChanged = showSub && sub.trim() !== (subtitle || "").trim();
  const fromBalance = how === "balance" && balance >= due;

  function toggle(e: ExtraKey) {
    setExtras((x) => (x.includes(e) ? x.filter((y) => y !== e) : [...x, e]));
  }

  async function go() {
    const options = live ? (subChanged ? { subtitle: sub } : null) : { run_days: Number(days), end_hour: Number(hour), subtitle: showSub ? sub : null };
    const problem = options ? optionsProblem(options) : null;
    if (problem) { setErr(problem); return; }
    if (live && !more && !subChanged) { setErr("Choose a package or an extra your listing doesn't have yet."); return; }
    setBusy(true); setErr("");
    if (live && !more) {
      // only the subtitle changed: no payment
      const res = await fetch("/api/listing-fee/options", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, subtitle: sub }) });
      const data = await res.json().catch(() => ({}));
      setBusy(false);
      if (!res.ok) { setErr(data.error || "That didn't work. Try again."); return; }
      router.refresh();
      return;
    }
    const method = due <= 0 || fromBalance ? "balance" : "card";
    const res = await fetch("/api/listing-fee", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, plan, options, method }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(false); setErr(data.error || "That didn't work. Try again."); return; }
    if (data.url) { window.location.href = data.url; return; }
    setBusy(false);
    if (data.liveError) setErr(`Paid. It isn't live yet: ${data.liveError}`);
    router.refresh();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }} data-testid={`plan-${lotId}`}>
      {!live && !hideRun && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <b>How long it runs</b>
          <div className="runpick">
            <label className="field"><span>Days</span>
              <select className="input" value={days} onChange={(e) => setDays(e.target.value)} data-testid="run-days">
                {Array.from({ length: RUN_DAYS_MAX - RUN_DAYS_MIN + 1 }, (_, i) => i + RUN_DAYS_MIN).map((d) => <option key={d} value={d}>{d} days{d === DEFAULT_RUN_DAYS ? " (most choose this)" : ""}</option>)}
              </select>
            </label>
            <label className="field"><span>It closes at</span>
              <select className="input" value={hour} onChange={(e) => setHour(e.target.value)} data-testid="end-hour">
                {Array.from({ length: 24 }, (_, h) => h).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </label>
          </div>
          <span className="hint">It goes live as soon as you list it. Listed now, it closes {closeLabel(closes, state)}. A bid in the last minutes pushes the close back, so nobody is sniped.</span>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <b>How it&apos;s shown <span className="muted" style={{ fontWeight: 500 }}>(priced for {bandText})</span></b>
        <div className="plans" role="radiogroup" aria-label="Package">
          {PACKAGE_KEYS.map((k) => {
            const off = locked && rank(k) < rank(current.package);
            return (
              <button key={k} type="button" role="radio" aria-checked={plan.package === k} aria-disabled={off} className={`plan${plan.package === k ? " on" : ""}`}
                onClick={() => { if (!off) setPkg(k); }} data-testid={`package-${k}`}>
                <span className="plan-h"><b>{PACKAGES[k].name}</b><span className="plan-price">{money(packagePrice(k, band, prices))}</span></span>
                <ul>{PACKAGES[k].does.map((d) => <li key={d}>{d}</li>)}</ul>
                {current.package === k && hasPaid && <span className="tag" style={{ alignSelf: "flex-start" }}>Yours now</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="choice" aria-label="Extras">
        <b>Extras</b>
        {EXTRA_KEYS.map((e) => {
          const included = INCLUDED[plan.package].includes(e);
          const had = locked && planHas(current, e);
          const on = included || had || extras.includes(e);
          return (
            <label key={e} className={on ? "on" : ""}>
              <input type="checkbox" checked={on} disabled={included || had} onChange={() => toggle(e)} data-testid={`extra-${e}`} />
              <span><b>{EXTRAS[e].name}: {included ? `included in ${PACKAGES[plan.package].name}` : had ? "yours now" : money(extraPrice(e, prices, band))}</b><span className="muted">{EXTRAS[e].does}</span></span>
            </label>
          );
        })}
      </div>

      {showSub && (
        <label className="field"><span>Subtitle (on the search card)</span>
          <input className="input" maxLength={SUBTITLE_MAX} value={sub} onChange={(e) => setSub(e.target.value)} placeholder="One owner, full service history" data-testid="subtitle" />
          <span className="hint">Up to {SUBTITLE_MAX} characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter.</span>
        </label>
      )}

      <div className="plan-sum" data-testid="plan-sum">
        <div className="row"><span>{PACKAGES[plan.package].name}</span><span>{money(packagePrice(plan.package, band, prices))}</span></div>
        {plan.extras.map((e) => <div key={e} className="row"><span>{EXTRAS[e].name}</span><span>{money(extraPrice(e, prices, band))}</span></div>)}
        {paid > 0 && <div className="row"><span>Already paid</span><span>−{money(Math.min(paid, price))}</span></div>}
        <div className="row total"><span>{due > 0 ? "To pay now" : "Nothing to pay"}</span><span data-testid="plan-due">{money(due)}</span></div>
        <span className="muted" style={{ fontSize: 13 }}>Including GST. Your tax invoice will be in your seller dashboard. {!live && freeRelistLine(freeRelistDays(prices))}</span>
      </div>

      {!authenticated && !live && (
        <div className="notice" data-testid="plan-authenticate">
          Before it can go live, get authenticated: top up your Tyrebiter balance with at least $10. <Link className="blue" href={`/account/balance?back=${encodeURIComponent("/sell/dashboard")}`} style={{ fontWeight: 700 }}>Top up</Link>
        </div>
      )}
      {due > 0 && (
        <div className="chips" role="group" aria-label="How to pay" data-testid="plan-how">
          <button type="button" aria-pressed={how === "balance"} disabled={balance < due} onClick={() => setHow("balance")}>
            From my balance ({money(balance)})
          </button>
          <button type="button" aria-pressed={how === "card" || balance < due} onClick={() => setHow("card")}>By card</button>
        </div>
      )}
      {due > 0 && balance < due && <span className="hint" style={{ margin: 0 }}>Your balance has {money(Math.max(balance, 0))}. <Link className="blue" href={`/account/balance?back=${encodeURIComponent("/sell/dashboard")}`}>Top it up</Link>, or pay this by card.</span>}

      <p className="muted" style={{ fontSize: 13, margin: 0 }}>Packages and extras change where and how your listing is shown. They don&apos;t change what buyers pay, and we can&apos;t promise how many people will see it.</p>

      <button type="button" className="btn btn-blue" onClick={go} disabled={busy || (live && !more && !subChanged)} data-testid={`pay-listing-${lotId}`}>
        {busy ? "One moment…" : due > 0 ? `Pay ${money(due)}${fromBalance ? " from my balance" : " by card"}${live ? " to promote it" : " and list it"}` : live ? "Save the subtitle" : "List it now"}
      </button>
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
