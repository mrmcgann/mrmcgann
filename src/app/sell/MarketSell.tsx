import Link from "next/link";
import { SELL_PAGE, SELL_SAFE, SELL_STEPS } from "@/lib/sellWords";
import { CarArt } from "@/components/CarArt";
import {
  CLASSIFIED_BAND, EXTRAS, EXTRA_KEYS, PACKAGES, PACKAGE_KEYS, PARTS_BAND, bandLabel, classifiedDays, extraPrice, freeRelistDays, packagePrice, renewDays, renewWindowDays,
} from "@/lib/listingPlans";
import { balanceRules, type BalanceSettings } from "@/lib/balance";
import { storePrice, storeSetup } from "@/lib/stores";
import { moneyAuto as money } from "@/lib/format";

type Selling = Parameters<typeof packagePrice>[2] & { parts?: { success_rate?: unknown; success_cap?: unknown }; store_price?: unknown; store_setup?: unknown };



// Selling on the marketplace, the reference site's way: how it works, every fee in one place, selling safely, and stores.
export function MarketSell({ selling, balance, faq }: { selling: Selling; balance?: BalanceSettings | null; faq: [string, string][] }) {
  const parts = selling?.parts || {};
  const rate = Number(parts.success_rate) > 0 ? Number(parts.success_rate) : 0.099;
  const cap = Number(parts.success_cap) > 0 ? Number(parts.success_cap) : 409;
  const r = balanceRules(balance);
  const store = storePrice(selling), setup = storeSetup(selling);
  const ex = (n: number) => money(Math.round((n / 1.1) * 100) / 100);
  return (
    <div className="wrap msell">
      <div className="center hero">
        <h1 className="d1">{SELL_PAGE.title[0]}<span className="serif" style={{ color: "var(--grape)" }}>{SELL_PAGE.title[1]}</span></h1>
        <p className="lede">{SELL_PAGE.lede}</p>
        <div className="ctas">
          <Link className="btn btn-blue" href="/sell/new" data-testid="sell-list">{SELL_PAGE.list}</Link>
          <a className="more" href="#fees">{SELL_PAGE.fees}</a>
        </div>
      </div>

      <section id="how-sell" aria-labelledby="how-h">
        <h2 className="d2" id="how-h" style={{ textAlign: "center", marginBottom: 48 }}>{SELL_PAGE.how}</h2>
        <ol className="steps5 msell-steps">
          {SELL_STEPS.map(([t, d, c], i) => <li key={t}><span className={`dot bg-${c}`} style={c === "grape" ? { color: "#FFFFFF" } : undefined}>{i + 1}</span><b>{t}</b><p className="muted">{d}</p></li>)}
        </ol>
      </section>

      <section id="fees" aria-labelledby="fees-h" data-testid="sell-market-fees">
        <div className="center" style={{ gap: 14, marginBottom: 36 }}>
          <h2 className="d2" id="fees-h">{SELL_PAGE.feesTitle}</h2>
          <p className="lede">{SELL_PAGE.feesLede}</p>
        </div>
        <div className="msell-fees">
          <div className="msell-card plain">
            <h3>{SELL_PAGE.vehicles}</h3>
            <h4 className="msell-sub">{SELL_PAGE.auctionPrices}</h4>
            <p className="muted">{SELL_PAGE.vehiclesLine(freeRelistDays(selling))}</p>
            <div className="msell-table" role="table" aria-label="Vehicle listing fees, by auction">
              <div role="row" className="h"><span role="columnheader">{SELL_PAGE.worth}</span>{PACKAGE_KEYS.map((k) => <span role="columnheader" key={k}>{PACKAGES[k].name}</span>)}</div>
              {[0, 1, 2].map((b) => (
                <div role="row" key={b}><span role="cell">{bandLabel(b, selling)}</span>{PACKAGE_KEYS.map((k) => <span role="cell" key={k}><b>{money(packagePrice(k, b, selling))}</b></span>)}</div>
              ))}
            </div>
            {/* an asking price (migration 64): its own prices in the same bands, and how long it runs */}
            <h4 className="msell-sub">{SELL_PAGE.askingPrices}</h4>
            <p className="muted">{SELL_PAGE.askingLine(classifiedDays(selling), renewWindowDays(selling), renewDays(selling))}</p>
            <div className="msell-table" role="table" aria-label="Vehicle listing fees, with an asking price" data-testid="sell-asking-fees">
              <div role="row" className="h"><span role="columnheader">{SELL_PAGE.worth}</span>{PACKAGE_KEYS.map((k) => <span role="columnheader" key={k}>{PACKAGES[k].name}</span>)}</div>
              {[0, 1, 2].map((b) => (
                <div role="row" key={b}><span role="cell">{bandLabel(b, selling)}</span>{PACKAGE_KEYS.map((k) => <span role="cell" key={k}><b>{money(packagePrice(k, CLASSIFIED_BAND + b, selling))}</b></span>)}</div>
              ))}
            </div>
            <ul className="msell-does">{PACKAGE_KEYS.map((k) => <li key={k}><b>{PACKAGES[k].name}:</b> {PACKAGES[k].does.join("; ")}.</li>)}</ul>
            <p className="muted" style={{ margin: 0 }}>{SELL_PAGE.extrasLine(EXTRA_KEYS.map((e) => `${EXTRAS[e].name.toLowerCase()} ${money(extraPrice(e, selling))}`).join(", "))}</p>
          </div>
          <div className="msell-card bg-lime">
            <h3>{SELL_PAGE.parts}</h3>
            <p><b className="msell-big">{SELL_PAGE.partsFree}</b></p>
            <p>{SELL_PAGE.partsFee(rate, cap)}</p>
            <p className="muted" style={{ margin: 0, color: "var(--ink)" }}>{SELL_PAGE.partsPromote(`${PACKAGES.standard.name} ${money(packagePrice("standard", PARTS_BAND, selling))}`, `${PACKAGES.premium.name} ${money(packagePrice("premium", PARTS_BAND, selling))}`, money(Math.min(...EXTRA_KEYS.map((e) => extraPrice(e, selling, PARTS_BAND)))))}</p>
          </div>
          <div className="msell-card bg-sky">
            <h3>{SELL_PAGE.balance}</h3>
            <p>{SELL_PAGE.balanceLine(r.minTopup, r.feeRate, r.feeMin)}</p>
            <p style={{ margin: 0 }}>{SELL_PAGE.balanceBack(r.withdrawalFee)}</p>
          </div>
          <div className="msell-card bg-grape" style={{ color: "#FFFFFF" }}>
            <h3 style={{ color: "#FFFFFF" }}>{SELL_PAGE.store}</h3>
            <p>{SELL_PAGE.storeLine(ex(store), money(store), ex(setup), money(setup))}</p>
            <Link className="btn" style={{ background: "#FFFFFF", color: "var(--ink)", alignSelf: "flex-start" }} href="/account/store">{SELL_PAGE.storeOpen}</Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="safe-h">
        <div className="panel msell-safe">
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 className="d3" id="safe-h">{SELL_PAGE.safe}</h2>
            <ul className="msell-does">{SELL_SAFE.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
          <div className="msell-art" aria-hidden="true"><CarArt type="ute" /></div>
        </div>
      </section>

      {faq.length > 0 && (
        <section className="center" aria-labelledby="faq-h">
          <h2 className="d2" id="faq-h" style={{ marginBottom: 32 }}>{SELL_PAGE.questions}</h2>
          <div className="faq">{faq.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </section>
      )}
    </div>
  );
}
