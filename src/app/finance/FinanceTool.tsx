"use client";
import { useMemo, useState } from "react";
import { FREQ_LABEL, loan, type Frequency } from "@/lib/finance";
import { LeadButton } from "@/components/Partners";
import { money } from "@/lib/format";
import { FINANCE_PAGE as W } from "@/lib/pageWords";
import type { Partner } from "@/lib/types";

type LotRef = { id: number; title: string; make: string | null; model: string | null; year: number | null } | null;
const TERMS = [1, 2, 3, 4, 5, 6, 7];
const num = (s: string) => Number(String(s).replace(/[^0-9.]/g, "")) || 0;

export function FinanceTool({ lenders, initialPrice, lot, market = false }: { lenders: Partner[]; initialPrice: number; lot: LotRef; market?: boolean }) {
  const lowest = lenders.filter((l) => l.rate_from != null).sort((a, b) => (a.rate_from as number) - (b.rate_from as number))[0];
  const [price, setPrice] = useState(String(Math.round(initialPrice)));
  const [deposit, setDeposit] = useState("0");
  const [years, setYears] = useState(5);
  const [balloonPct, setBalloonPct] = useState(0);
  const [freq, setFreq] = useState<Frequency>("weekly");
  const [rate, setRate] = useState(String(lowest?.rate_from ?? 9));

  const amount = Math.max(0, num(price) - num(deposit));
  const balloon = Math.round(amount * balloonPct / 100);
  const months = years * 12;
  const mine = useMemo(() => loan(amount, num(rate), months, freq, balloon), [amount, rate, months, freq, balloon]);
  const per = FREQ_LABEL[freq];
  const vehicle = lot ? (market ? `${lot.title} (Listing #${lot.id})` : `${lot.title} (lot ${lot.id})`) : undefined;
  const details = { amount, deposit: num(deposit), term_months: months, balloon, frequency: freq };
  const go = (p: Partner) => `/go/${p.slug}?src=finance&amount=${amount}&term=${months}${lot ? `&lot=${lot.id}&make=${encodeURIComponent(lot.make || "")}&model=${encodeURIComponent(lot.model || "")}&year=${lot.year || ""}` : ""}`;

  return (
    <>
      <div className="fintool">
        <div className="soft" style={{ gap: 14, background: "#FFFFFF", border: "1px solid var(--line)" }}>
          <div className="grid2">
            <label className="field"><span>{market ? W.price : "Vehicle price"}</span><span className="money-in"><i>$</i><input className="input" inputMode="numeric" value={Number(num(price)).toLocaleString("en-AU")} onChange={(e) => setPrice(e.target.value)} aria-label={market ? W.priceLabel : "Vehicle price in dollars"} /></span></label>
            <label className="field"><span>{W.deposit}</span><span className="money-in"><i>$</i><input className="input" inputMode="numeric" value={Number(num(deposit)).toLocaleString("en-AU")} onChange={(e) => setDeposit(e.target.value)} aria-label={W.depositLabel} /></span></label>
          </div>
          <div className="field"><span>{W.term}</span>
            <div className="seg" role="radiogroup" aria-label="Loan term in years">{TERMS.map((t) => <button key={t} type="button" role="radio" aria-checked={years === t} className={years === t ? "on" : ""} onClick={() => setYears(t)}>{W.years(t)}</button>)}</div>
          </div>
          <div className="grid2">
            <label className="field"><span>{W.rate}</span><input className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /><span className="hint">{W.rateHint(!!lowest)}</span></label>
            <label className="field"><span>{W.balloon}</span>
              <select className="input" value={balloonPct} onChange={(e) => setBalloonPct(Number(e.target.value))}>{[0, 10, 20, 30, 40].map((b) => <option key={b} value={b}>{b ? `${b}% (${money(Math.round(amount * b / 100))})` : W.balloonNone}</option>)}</select>
            </label>
          </div>
          <div className="field"><span>{W.repayments}</span>
            <div className="seg" role="radiogroup" aria-label="Repayment frequency">{(["weekly", "fortnightly", "monthly"] as Frequency[]).map((f) => <button key={f} type="button" role="radio" aria-checked={freq === f} className={freq === f ? "on" : ""} onClick={() => setFreq(f)}>{f[0].toUpperCase() + f.slice(1)}</button>)}</div>
          </div>
        </div>
        <div className="soft finresult" aria-live="polite">
          <span className="muted" style={{ fontWeight: 700 }}>{W.result}</span>
          <b className="big">{money(Math.round(mine.perPeriod))}<small>/{per}</small></b>
          <div className="rows" style={{ marginTop: 6 }}>
            <div><span className="muted">{W.borrowed}</span><b>{money(amount)}</b></div>
            <div><span className="muted">{W.interest(years)}</span><b>{money(Math.round(mine.totalInterest))}</b></div>
            {balloon > 0 && <div><span className="muted">{W.balloonEnd}</span><b>{money(balloon)}</b></div>}
            <div><span className="muted">{W.total}</span><b>{money(Math.round(mine.totalPaid))}</b></div>
          </div>
          <span className="hint">{W.estimate}</span>
        </div>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <h2 className="d3" style={{ fontSize: 40 }}>{W.compare}</h2>
        {lenders.length === 0 ? (
          <div className="empty"><b style={{ fontSize: 20 }}>{W.empty}</b><span className="muted">{W.emptySub}</span></div>
        ) : (
          <div className="partners">
            {lenders.map((p) => {
              const est = p.rate_from != null ? loan(amount, p.rate_from, months, freq, balloon, p.establishment_fee || 0, p.monthly_fee || 0) : null;
              const fits = (p.min_amount == null || amount >= p.min_amount) && (p.max_amount == null || amount <= p.max_amount) && (p.max_term_months == null || months <= p.max_term_months) && (p.min_term_months == null || months >= p.min_term_months);
              return (
                <article className="partner" key={p.id}>
                  <div className="ph-head">
                    <span style={{ display: "flex", flexDirection: "column", gap: 2 }}><b style={{ fontSize: 20 }}>{p.name}</b><span className="muted" style={{ fontSize: 13 }}>{[p.licence, p.blurb].filter(Boolean).join(" · ")}</span></span>
                    {p.sponsored && <span className="tag" style={{ background: "var(--panel)" }}>{W.sponsored}</span>}
                  </div>
                  <div className="nums">
                    <div><span>{W.rateFrom}</span><b>{p.rate_from != null ? `${p.rate_from}% p.a.` : W.na}</b></div>
                    <div><span>{W.comparison}</span><b>{p.comparison_rate != null ? `${p.comparison_rate}% p.a.*` : W.na}</b></div>
                    <div><span>{W.perPeriod(freq)}</span><b>{est ? money(Math.round(est.perPeriod)) : W.na}</b></div>
                    <div><span>{W.fees}</span><b>{[p.establishment_fee ? `${money(p.establishment_fee)} ${W.upfront}` : null, p.monthly_fee ? `${money(p.monthly_fee)}/month` : null].filter(Boolean).join(", ") || W.feesNone}</b></div>
                  </div>
                  {!fits && <span className="hint">{W.outside(`${p.min_amount ? money(p.min_amount) : "any"} to ${p.max_amount ? money(p.max_amount) : "any"}, ${p.min_term_months || 12} to ${p.max_term_months || 84} months`)}</span>}
                  <div className="acts">
                    {p.referral_url && <a className="btn btn-blue" href={go(p)} target="_blank" rel="sponsored noopener">{W.check}</a>}
                    {p.accepts_leads && <LeadButton partner={p} kind="finance" lotId={lot?.id} details={details} vehicle={vehicle} label={W.call} className={p.referral_url ? "btn btn-soft" : "btn btn-blue"} />}
                  </div>
                  <span className="hint">{p.comparison_rate != null ? W.basis(p.comparison_basis) : ""}{p.commission_note}</span>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
