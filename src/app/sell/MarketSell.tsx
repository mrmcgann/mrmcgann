import Link from "next/link";
import { CarArt } from "@/components/CarArt";
import { EXTRAS, EXTRA_KEYS, PACKAGES, PACKAGE_KEYS, PARTS_BAND, bandLabel, extraPrice, freeRelistDays, packagePrice } from "@/lib/listingPlans";
import { balanceRules, type BalanceSettings } from "@/lib/balance";
import { storePrice, storeSetup } from "@/lib/stores";
import { moneyAuto as money } from "@/lib/format";

type Selling = Parameters<typeof packagePrice>[2] & { parts?: { success_rate?: unknown; success_cap?: unknown }; store_price?: unknown; store_setup?: unknown };

const STEPS: [string, string, string][] = [
  ["Pick the category", "Cars, trucks, bikes, boats, caravans, parts: anything with tyres, and things for it.", "tangerine"],
  ["Describe it and add photos", "The details, an honest description and up to 20 photos, straight from your phone.", "sun"],
  ["Set your price", "A starting price, a secret reserve if you want one, a Buy Now price, and 2 to 30 days, closing at the hour you choose.", "lime"],
  ["Choose how it's shown", "Basic, Standard or Premium, and any extras. Pay from your balance or by card, and it goes live straight away.", "sky"],
  ["Sold: you're paid directly", "The winner gets your details and pays you. Hand it over or send it once the money's in, then leave each other feedback.", "grape"],
];

const SAFE: string[] = [
  "Check the money is in your account (not just a screenshot or an email) before you hand anything over.",
  "Never refund an overpayment or send money back for any reason: it's a scam.",
  "Buyers and sellers deal through Tyrebiter's questions and the purchase page. Be careful of anyone who wants to move off Tyrebiter early.",
  "Meet at your place or somewhere public in daylight, with someone else there if you can.",
  "Tyrebiter never asks you to pay to release a buyer's money, and never sends payment confirmations.",
];

// Selling on the marketplace, the Trade Me way: how it works, every fee in one place, selling safely, and stores.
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
        <h1 className="d1">Sell it <span className="serif" style={{ color: "var(--grape)" }}>yourself.</span></h1>
        <p className="lede">List anything with tyres in a few minutes. You set the price, the reserve and how long it runs. Buyers bid, buy it now or make an offer, then pay you directly. No commission on vehicles.</p>
        <div className="ctas">
          <Link className="btn btn-blue" href="/sell/new" data-testid="sell-list">List an item</Link>
          <a className="more" href="#fees">See the fees ›</a>
        </div>
      </div>

      <section id="how-sell" aria-labelledby="how-h">
        <h2 className="d2" id="how-h" style={{ textAlign: "center", marginBottom: 48 }}>How it works.</h2>
        <ol className="steps5 msell-steps">
          {STEPS.map(([t, d, c], i) => <li key={t}><span className={`dot bg-${c}`} style={c === "grape" ? { color: "#FFFFFF" } : undefined}>{i + 1}</span><b>{t}</b><p className="muted">{d}</p></li>)}
        </ol>
      </section>

      <section id="fees" aria-labelledby="fees-h" data-testid="sell-market-fees">
        <div className="center" style={{ gap: 14, marginBottom: 36 }}>
          <h2 className="d2" id="fees-h">The fees.</h2>
          <p className="lede">Including GST. Buyers pay nothing to Tyrebiter.</p>
        </div>
        <div className="msell-fees">
          <div className="msell-card plain">
            <h3>Vehicles</h3>
            <p className="muted">Pay once to list, by how it&apos;s shown and what it&apos;s worth (your reserve, or your Buy Now price). Nothing comes off the price when it sells. If it doesn&apos;t sell, relist it free within {freeRelistDays(selling)} days.</p>
            <div className="msell-table" role="table" aria-label="Vehicle listing fees">
              <div role="row" className="h"><span role="columnheader">Worth</span>{PACKAGE_KEYS.map((k) => <span role="columnheader" key={k}>{PACKAGES[k].name}</span>)}</div>
              {[0, 1, 2].map((b) => (
                <div role="row" key={b}><span role="cell">{bandLabel(b, selling)}</span>{PACKAGE_KEYS.map((k) => <span role="cell" key={k}><b>{money(packagePrice(k, b, selling))}</b></span>)}</div>
              ))}
            </div>
            <ul className="msell-does">{PACKAGE_KEYS.map((k) => <li key={k}><b>{PACKAGES[k].name}:</b> {PACKAGES[k].does.join("; ")}.</li>)}</ul>
            <p className="muted" style={{ margin: 0 }}>Extras one by one: {EXTRA_KEYS.map((e) => `${EXTRAS[e].name.toLowerCase()} ${money(extraPrice(e, selling))}`).join(", ")}.</p>
          </div>
          <div className="msell-card bg-lime">
            <h3>Car parts and stereos</h3>
            <p><b className="msell-big">Free to list.</b></p>
            <p>A success fee of {Math.round(rate * 1000) / 10}% of the price when it sells, at most {money(cap)}, taken from your balance.</p>
            <p className="muted" style={{ margin: 0, color: "var(--ink)" }}>Promote it if you like: {PACKAGES.standard.name} {money(packagePrice("standard", PARTS_BAND, selling))}, {PACKAGES.premium.name} {money(packagePrice("premium", PARTS_BAND, selling))}; extras from {money(Math.min(...EXTRA_KEYS.map((e) => extraPrice(e, selling, PARTS_BAND))))}.</p>
          </div>
          <div className="msell-card bg-sky">
            <h3>Your balance</h3>
            <p>Top up {money(r.minTopup)} or more to get authenticated and pay fees. A top-up fee of {Math.round(r.feeRate * 1000) / 10}% (at least {money(r.feeMin)}) is added, the same however you pay.</p>
            <p style={{ margin: 0 }}>Take what&apos;s left back to your bank any time, less {money(r.withdrawalFee)}.</p>
          </div>
          <div className="msell-card bg-grape" style={{ color: "#FFFFFF" }}>
            <h3 style={{ color: "#FFFFFF" }}>A store, for businesses</h3>
            <p>{ex(store)} + GST a month ({money(store)}), and {ex(setup)} + GST ({money(setup)}) once to set it up. Your own page with your branding, every listing in one place, and your name on each listing.</p>
            <Link className="btn" style={{ background: "#FFFFFF", color: "var(--ink)", alignSelf: "flex-start" }} href="/account/store">Open a store</Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="safe-h">
        <div className="panel msell-safe">
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 className="d3" id="safe-h">Selling safely.</h2>
            <ul className="msell-does">{SAFE.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
          <div className="msell-art" aria-hidden="true"><CarArt type="ute" /></div>
        </div>
      </section>

      {faq.length > 0 && (
        <section className="center" aria-labelledby="faq-h">
          <h2 className="d2" id="faq-h" style={{ marginBottom: 32 }}>Questions.</h2>
          <div className="faq">{faq.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </section>
      )}
    </div>
  );
}
