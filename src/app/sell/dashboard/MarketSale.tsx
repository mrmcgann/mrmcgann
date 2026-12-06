"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FAILED_SALE_REASONS, SELLER_PAID_STEPS } from "@/lib/marketplace";
import { money, dateLong } from "@/lib/format";

export type SaleView = {
  invoice: string; ref: string; price: number; due_at: string | null; status: string; buyer_says_paid_at: string | null;
  buyer: { name: string; company: string | null; mobile: string | null; email: string | null } | null;
  problem: { id: number; reason: string; status: string; at: string } | null;
};

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return res.ok ? null : (data.error || "That didn't work. Try again.");
}

/** The seller's side of a sale on the marketplace: who bought it, confirming the money arrived, or reporting a sale
 *  that fell through (migration 44). */
export function MarketSale({ sale }: { sale: SaleView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("no_pay");
  const [note, setNote] = useState("");
  const paid = sale.status === "paid";
  const open = sale.problem?.status === "open";
  async function act(body: unknown) {
    setBusy(true); setErr("");
    const e = await post("/api/seller/sale", body);
    setBusy(false);
    if (e) setErr(e); else { setReporting(false); router.refresh(); }
  }
  return (
    <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="market-sale">
      <b>{paid ? "Paid. Arrange the pickup with your buyer." : `Sold for ${money(sale.price)}. Your buyer pays you directly${sale.due_at ? ` by ${dateLong(sale.due_at)}` : ""}.`}</b>
      {sale.buyer && <span>Your buyer: <b>{sale.buyer.company || sale.buyer.name}</b>{sale.buyer.company ? ` (${sale.buyer.name})` : ""}{sale.buyer.mobile ? <> · <a className="blue" href={`tel:${sale.buyer.mobile}`}>{sale.buyer.mobile}</a></> : null}{sale.buyer.email ? <> · {sale.buyer.email}</> : null}</span>}
      {!paid && sale.buyer_says_paid_at && <span className="notice ok" style={{ margin: 0 }}>Your buyer says they&apos;ve paid. Check your bank account before you confirm.</span>}
      <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4 }}>{SELLER_PAID_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
      {open && <span className="muted">You&apos;ve told us the sale has fallen through. We&apos;ve asked the buyer for their side and will let you know what happens next.</span>}
      {!paid && !open && (
        <div className="pill-row">
          <button type="button" className="btn btn-blue" disabled={busy} onClick={() => act({ action: "confirm_paid", invoiceId: sale.invoice })} data-testid="confirm-paid">The money&apos;s in my account</button>
          <button type="button" className="btn btn-soft" disabled={busy} onClick={() => setReporting(!reporting)} data-testid="report-problem">The sale has fallen through</button>
        </div>
      )}
      {reporting && !open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label className="field"><span>What happened?</span><select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>{FAILED_SALE_REASONS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label className="field"><span>Anything we should know (optional)</span><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></label>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={() => act({ action: "report", invoiceId: sale.invoice, reason, note })}>Tell Tyrebiter</button>
          <span className="hint">We ask the buyer for their side (they have 2 business days). If we cancel the sale, you list it again free.</span>
        </div>
      )}
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}

/** List a vehicle again after it didn't sell (a new listing fee). */
export function MarketRelist({ lotId }: { lotId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <button type="button" className="btn btn-blue" style={{ alignSelf: "flex-start" }} disabled={busy} data-testid={`list-again-${lotId}`}
        onClick={async () => { setBusy(true); setErr(""); const e = await post("/api/seller/sale", { action: "relist", lotId }); setBusy(false); if (e) setErr(e); else router.push("/sell/dashboard?tab=pending"); }}>
        List it again
      </button>
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
