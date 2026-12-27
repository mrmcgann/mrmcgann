"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { SALE_PRICE as S, saleMost } from "@/lib/sellWords";
import { saleOn } from "@/lib/buyWords";

/**
 * A store's sale price on its own asking-price listing (migration 67), the reference site's way: once its price has been
 * the same for 28 days, a lower price for up to 28 days, shown beside the price it was; lower again during the sale, or
 * end it. The database decides (seller_sale_price(), seller_sale_end()); this only asks.
 */
export function SalePrice({ lotId, price, was, endsAt, from }: { lotId: number; price: number; was: number | null; endsAt: string | null; from: string | null }) {
  const router = useRouter();
  const on = saleOn({ method: "classified", asking_price: price, was_price: was, sale_ends_at: endsAt });
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState(S.dayChoices[S.dayChoices.length - 1]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [said, setSaid] = useState("");
  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true); setErr(""); setSaid("");
    const res = await fetch("/api/seller/sale-price", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, ...body }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error || S.failed); return; }
    setAmount(""); setSaid(done);
    router.refresh();
  }
  function start() {
    const n = Number(amount.replace(/[$,\s]/g, ""));
    const most = saleMost(price, !!on);
    if (!Number.isInteger(n) || n < 1 || n > most) { setErr(S.priceProblem(most)); return; }
    send(on ? { price: n } : { price: n, days }, S.started);
  }
  if (!on && from && Date.parse(from) > Date.now()) return <span className="muted" suppressHydrationWarning data-testid={`sale-later-${lotId}`}>{S.notYet(from)}</span>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid={`sale-${lotId}`}>
      {on && <div className="notice ok" suppressHydrationWarning data-testid={`sale-on-${lotId}`}>{S.on(price, on.was, on.ends)}</div>}
      <details>
        <summary style={{ cursor: "pointer" }}><span className="blue" style={{ fontWeight: 700 }}>{on ? S.lower : S.title}</span></summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
          <span className="muted">{on ? S.lowerLede : S.lede(price)}</span>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="field" style={{ minWidth: 0, flex: "1 1 160px" }}>
              <span>{S.price}</span>
              <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="$" data-testid={`sale-price-${lotId}`} />
            </label>
            {!on && (
              <label className="field" style={{ minWidth: 0, flex: "1 1 120px" }}>
                <span>{S.days}</span>
                <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid={`sale-days-${lotId}`}>
                  {S.dayChoices.map((d) => <option key={d} value={d}>{S.dayLabel(d)}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="btn btn-blue" style={{ height: 44 }} disabled={busy} onClick={start} data-testid={`sale-start-${lotId}`}>{busy ? S.starting : on ? S.lower : S.start}</button>
          </div>
        </div>
      </details>
      {on && <button type="button" className="btn btn-soft" style={{ alignSelf: "flex-start", height: 44 }} disabled={busy} onClick={() => send({ end: true }, S.ended)} data-testid={`sale-end-${lotId}`}>{busy ? S.ending : S.end}</button>}
      {said && <div className="notice ok" role="status">{said}</div>}
      {err && <div className="notice bad" role="alert">{err}</div>}
    </div>
  );
}
