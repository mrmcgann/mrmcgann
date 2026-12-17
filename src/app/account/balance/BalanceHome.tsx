"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { TopUp } from "@/components/balance/TopUp";
import { PayBox, type Bank } from "@/components/deposit/PayBox";
import { AUTH_UNLOCKS, AUTH_FREE, BALANCE_PAYS, ENTRY_LABEL, GST_RECEIPTS_LINE, METHOD_LABEL, authenticateLine, balanceRules, gstMonthName, minWithdrawal, withdrawLine, withdrawalPayout, type BalanceSettings } from "@/lib/balance";
import { money } from "@/lib/format";

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Brisbane" });

export interface MyBalance {
  balance: number; authenticated_at: string | null; settings: BalanceSettings;
  entries: { id: number; kind: string; amount: number; note: string | null; lot_id: number | null; at: string }[];
  pending: { id: number; amount: number; fee: number; total: number; method: string; reference: string; at: string }[];
  withdrawals: { id: number; amount: number; fee: number; payout: number; status: string; account: string; at: string; paid_at: string | null }[];
}

// The member's Tyrebiter balance (migration 50): authentication, topping up, what it's paid for, and taking it back.
/** A month with a GST receipt ready (my_gst_receipts()). */
export type GstReceiptMonth = { month: string; total: number; lines: number };

export function BalanceHome({ b, receipts = [], bank, back, session, name, fullName = "" }: { b: MyBalance; receipts?: GstReceiptMonth[]; bank: Bank | null; back: string | null; session: string | null; name: string; fullName?: string }) {
  const router = useRouter();
  const rules = balanceRules(b.settings);
  const bal = Number(b.balance) || 0;
  const authed = !!b.authenticated_at;
  const open = b.withdrawals.find((w) => w.status === "requested");
  const [justPaid, setJustPaid] = useState(false);
  const [w, setW] = useState({ amount: "", name: fullName || name, bsb: "", account: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // back from Stripe: record it (the webhook records it too; it counts once)
  useEffect(() => {
    if (!session) return;
    fetch("/api/balance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "confirm", sessionId: session }) })
      .then((r) => r.json()).then((d) => { if (d.ok) setJustPaid(true); router.replace(`/account/balance${back ? `?back=${encodeURIComponent(back)}` : ""}`); router.refresh(); })
      .catch(() => undefined);
  }, [session, router, back]);

  async function post(body: Record<string, unknown>) {
    setBusy(true); setMsg(null);
    const res = await fetch("/api/balance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: d.error || "That didn't work. Try again." }); return null; }
    router.refresh();
    return d;
  }
  async function withdraw(e: React.FormEvent) {
    e.preventDefault();
    const d = await post({ op: "withdraw", ...w });
    if (d) { setMsg({ ok: true, text: `Done. We'll pay ${cents(Number(d.withdrawal?.payout) || 0)} into your account, usually the next business day.` }); setW({ ...w, amount: "" }); }
  }
  const amt = Math.round(Number(w.amount.replace(/[^0-9.]/g, "")) * 100) / 100;

  return (
    <div className="dep bal" data-testid="balance-home">
      <div className="dep-top">
        <h1 className="d2">Your balance.</h1>
        <p className="lede" style={{ margin: 0, fontSize: 19 }}>{BALANCE_PAYS}</p>
      </div>

      {(justPaid || (session && !justPaid)) && <div className="notice ok" role="status">{justPaid ? "Your top-up is on your balance." : "Checking your payment…"}{back && <> <Link className="blue" href={back} style={{ fontWeight: 700 }}>Back to where you were</Link></>}</div>}

      <div className="dep-hero">
        <div className={`paddle${bal > 0 ? "" : " empty"}`} data-testid="balance-card">
          <span className="lbl">{name ? `${name}'s balance` : "Your balance"}</span>
          <span className="big" data-testid="balance-amount">{bal < 0 ? `−${cents(-bal)}` : cents(bal)}</span>
          <span className="sub">{bal < 0 ? "Top up to clear it before you list again." : authed ? "Spend it on listing fees and promotions, or take it back." : `Top up at least ${cents(rules.minTopup)} to get authenticated.`}</span>
          <span className={`authbadge${authed ? " on" : ""}`} data-testid="auth-badge">{authed ? <>★ Authenticated since {day(b.authenticated_at as string)}</> : "Not authenticated yet"}</span>
        </div>
        <div className="dep-facts">
          {authed ? (
            <>
              <b style={{ fontSize: 17 }}>You&apos;re authenticated.</b>
              <ul className="authlist">{AUTH_UNLOCKS.map((u) => <li key={u}>{u}</li>)}</ul>
            </>
          ) : (
            <>
              <b style={{ fontSize: 17 }}>Get authenticated to</b>
              <ul className="authlist">{AUTH_UNLOCKS.map((u) => <li key={u}>{u}</li>)}</ul>
              <span className="muted" style={{ fontSize: 14 }}>{authenticateLine(b.settings)} {AUTH_FREE}</span>
            </>
          )}
        </div>
      </div>

      <section className="dep-sec" aria-labelledby="top-h">
        <h2 id="top-h">{authed ? "Top up." : `Top up ${cents(rules.minTopup)} or more.`}</h2>
        <TopUp settings={b.settings} bank={bank} back={`/account/balance${back ? `?back=${encodeURIComponent(back)}` : ""}`}
          onDone={(r) => { if (r.paid) { setJustPaid(true); router.refresh(); } }} />
      </section>

      {b.pending.length > 0 && bank && (
        <section className="dep-sec" aria-labelledby="wait-h">
          <h2 id="wait-h">Waiting for your payment.</h2>
          {b.pending.map((p) => (
            <div key={p.id} className="soft" style={{ gap: 10 }} data-testid={`pending-${p.id}`}>
              <b>{cents(p.total)} by {METHOD_LABEL[p.method] || p.method}, started {day(p.at)}</b>
              <PayBox amount={Number(p.total)} reference={p.reference} bank={bank} payIdOn={false}
                warn={<><b>Always check before you pay.</b> These are Tyrebiter&apos;s own details, for your balance only. We never change them by email, text or phone.</>} />
              <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => post({ op: "cancel-topup", id: p.id })}>Cancel this top-up</button>
            </div>
          ))}
        </section>
      )}

      <section className="dep-sec" aria-labelledby="hist-h">
        <h2 id="hist-h">What&apos;s on it.</h2>
        {b.entries.length === 0 ? <p className="muted">Nothing yet. Your top-ups, listing fees and success fees show here.</p> : (
          <div className="dep-list" data-testid="balance-entries">
            {b.entries.map((e) => (
              <div key={e.id} className="dep-row">
                <span><b>{ENTRY_LABEL[e.kind] || e.kind}</b><span className="muted"> · {day(e.at)}{e.note ? ` · ${e.note}` : ""}</span>{e.lot_id ? <> · <Link className="blue" href={`/lot/${e.lot_id}`}>listing</Link></> : null}</span>
                <b className={Number(e.amount) < 0 ? "neg" : "pos"}>{Number(e.amount) < 0 ? `−${cents(-Number(e.amount))}` : `+${cents(Number(e.amount))}`}</b>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="dep-sec" aria-labelledby="wd-h">
        <h2 id="wd-h">Take it back.</h2>
        <p className="muted">{withdrawLine(b.settings)} We pay it into an account in your name, usually the next business day.</p>
        {open ? (
          <div className="soft" data-testid="withdrawal-open">
            <b>{cents(open.payout)} on its way to the account ending {open.account.slice(-3)}.</b>
            <span className="muted">Asked for {day(open.at)}: {cents(open.amount)} less the {cents(open.fee)} fee.</span>
            <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => post({ op: "cancel-withdrawal", id: open.id })}>Cancel it</button>
          </div>
        ) : bal >= minWithdrawal(b.settings) ? (
          <form className="wdform" onSubmit={withdraw} noValidate data-testid="withdraw-form">
            <label className="field"><span>Amount</span><input className="input" inputMode="decimal" value={w.amount} onChange={(e) => setW({ ...w, amount: e.target.value })} placeholder={`Up to ${cents(bal)}`} /></label>
            <label className="field"><span>Name on the account</span><input className="input" value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} autoComplete="name" /></label>
            <div className="row2">
              <label className="field"><span>BSB</span><input className="input" inputMode="numeric" maxLength={7} value={w.bsb} onChange={(e) => setW({ ...w, bsb: e.target.value })} placeholder="000-000" /></label>
              <label className="field"><span>Account number</span><input className="input" inputMode="numeric" maxLength={10} value={w.account} onChange={(e) => setW({ ...w, account: e.target.value })} /></label>
            </div>
            {amt > 0 && <span className="hint" style={{ margin: 0 }}>We&apos;ll pay {cents(Math.max(withdrawalPayout(amt, b.settings), 0))} after the {cents(rules.withdrawalFee)} fee.</span>}
            <button className="btn btn-dark" disabled={busy}>{busy ? "One moment…" : "Withdraw"}</button>
          </form>
        ) : <p className="muted">You can withdraw once your balance is {cents(minWithdrawal(b.settings))} or more.</p>}
        {msg && <div className={`notice ${msg.ok ? "ok" : "bad"}`} role="status">{msg.text}</div>}
        {b.withdrawals.filter((x) => x.status !== "requested").length > 0 && (
          <div className="dep-list">
            {b.withdrawals.filter((x) => x.status !== "requested").map((x) => (
              <div key={x.id} className="dep-row"><span><b>{x.status === "paid" ? "Paid to your bank" : "Cancelled"}</b><span className="muted"> · {day(x.paid_at || x.at)} · account {x.account}</span></span><b>{cents(x.payout)}</b></div>
            ))}
          </div>
        )}
      </section>

      <section className="dep-sec" aria-labelledby="gst-h">
        <h2 id="gst-h">GST receipts.</h2>
        <p className="muted">{GST_RECEIPTS_LINE}</p>
        {receipts.length === 0 ? <p className="muted">None yet.</p> : (
          <div className="dep-list" data-testid="gst-receipts">
            {receipts.map((r) => (
              <div key={r.month} className="dep-row">
                <span><b>{gstMonthName(r.month)}</b><span className="muted"> · {r.lines} fee{r.lines === 1 ? "" : "s"} · {Number(r.total) < 0 ? `−${cents(-Number(r.total))}` : cents(Number(r.total))}</span></span>
                <a className="blue" href={`/api/balance/gst-receipt?m=${r.month}`} target="_blank" rel="noreferrer">Tax invoice ›</a>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
