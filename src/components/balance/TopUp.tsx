"use client";
import { useState } from "react";
import { PayBox, type Bank } from "@/components/deposit/PayBox";
import { balanceRules, topUpFee, topUpFeeLine, type BalanceSettings } from "@/lib/balance";
import { money } from "@/lib/format";

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);
const TOPUP_WARNING = <><b>Always check before you pay.</b> These are Tyrebiter&apos;s own details, for your balance only. We never change them by email, text or phone. Unsure? Call us first.</>;
type Method = "card" | "payid" | "bank";
export interface StartedTopup { id: number; amount: number; fee: number; total: number; method: Method; reference: string }

/** Top up the Tyrebiter balance (migration 50): an amount, how to pay, the fee shown before paying. A card goes to Stripe's
 *  own page; PayID or a bank transfer shows our details and the reference that matches it. Website (balance page, join). */
export function TopUp({ settings, bank, back, suggested, onDone, compact = false }: {
  settings?: BalanceSettings | null; bank: Bank | null; back: string; suggested?: number | null;
  /** a card top-up in test mode is recorded at once; a bank or PayID one is waiting for the money */
  onDone?: (r: { paid: boolean; topup: StartedTopup }) => void; compact?: boolean;
}) {
  const r = balanceRules(settings);
  const chips = [r.minTopup, 20, 50, 100].filter((n, i, a) => n >= r.minTopup && a.indexOf(n) === i);
  const [amount, setAmount] = useState(String(Math.max(suggested ?? r.minTopup, r.minTopup)));
  const [method, setMethod] = useState<Method>("card");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [waiting, setWaiting] = useState<StartedTopup | null>(null);
  const n = Math.round(Number(amount.replace(/[^0-9.]/g, "")) * 100) / 100;
  const ok = n >= r.minTopup && n <= r.maxTopup;
  const fee = ok ? topUpFee(n, settings) : 0;
  const bankOn = !!bank && !!bank.bsb && !!bank.account;

  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) { setErr(n < r.minTopup ? `Top up at least ${cents(r.minTopup)}.` : `Top up at most ${cents(r.maxTopup)} at a time.`); return; }
    setBusy(true); setErr("");
    const res = await fetch("/api/balance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "topup", amount: n, method, back }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setBusy(false); setErr(d.error || "That didn't work. Try again."); return; }
    if (d.url) { window.location.href = d.url; return; }
    setBusy(false);
    if (d.paid) { onDone?.({ paid: true, topup: d.topup }); return; }
    setWaiting(d.topup);
    onDone?.({ paid: false, topup: d.topup });
  }

  if (waiting && bank) {
    return (
      <div className="topup" data-testid="topup-waiting">
        <b>Send {cents(waiting.total)} with the reference {waiting.reference}.</b>
        <PayBox amount={waiting.total} reference={waiting.reference} bank={bank} payIdOn={false} warn={TOPUP_WARNING}
          note={<>It&apos;s on your balance once it arrives: usually within minutes by PayID, or a business day by bank transfer. We&apos;ll text you.</>} />
        <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setWaiting(null)}>Top up a different way</button>
      </div>
    );
  }

  return (
    <form className={`topup${compact ? " compact" : ""}`} onSubmit={go} noValidate data-testid="topup">
      <div className="field"><span>How much</span>
        <div className="chips" role="group" aria-label="Amount">
          {chips.map((c) => <button key={c} type="button" aria-pressed={n === c} onClick={() => setAmount(String(c))}>{cents(c)}</button>)}
        </div>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount in dollars" data-testid="topup-amount" />
      </div>
      <div className="field"><span>Pay by</span>
        <div className="chips" role="group" aria-label="Pay by">
          {([["card", "Card"], ...(bankOn && bank?.payId ? [["payid", "PayID"]] : []), ...(bankOn ? [["bank", "Bank transfer"]] : [])] as [Method, string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={method === k} onClick={() => setMethod(k)} data-testid={`topup-${k}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="plan-sum">
        <div className="row"><span>Onto your balance</span><span>{ok ? cents(n) : "–"}</span></div>
        <div className="row"><span>Top-up fee</span><span>{ok ? cents(fee) : "–"}</span></div>
        <div className="row total"><span>You pay</span><span data-testid="topup-total">{ok ? cents(n + fee) : "–"}</span></div>
        <span className="muted" style={{ fontSize: 13 }}>{topUpFeeLine(settings)} Including GST.</span>
      </div>
      {err && <div className="notice bad" role="alert">{err}</div>}
      <button className="btn btn-blue" disabled={busy || !ok} data-testid="topup-go">{busy ? "One moment…" : ok ? `Top up ${cents(n)}` : "Top up"}</button>
      {method === "card" && <span className="hint" style={{ margin: 0 }}>Paid on Stripe&apos;s secure page. Tyrebiter never sees or stores your card number.</span>}
    </form>
  );
}
