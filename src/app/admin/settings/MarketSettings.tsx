import Link from "next/link";
import { balanceRules } from "@/lib/balance";
import { moneyAuto } from "@/lib/format";
import { PACKAGES, PACKAGE_KEYS } from "@/lib/listingPlans";
import { marketFees, type MarketPrices } from "@/lib/sellWords";
import { SETTINGS_PAGE, STAFF_NAV } from "@/lib/staffWords";

// Fees & settings in the marketplace: every price and limit, worked out from the live settings the way the sell page
// works them out, as members see them. A price changes only with the notice the Terms promise (14 days; 30 for a
// store), so not from here; the settings staff change are each on their own page. Words: SETTINGS_PAGE (both websites).
export function MarketSettings({ selling, balance }: { selling: Record<string, unknown>; balance: Record<string, unknown> }) {
  const w = SETTINGS_PAGE;
  const f = marketFees(selling as MarketPrices, balanceRules(balance));
  const pages = w.ownPages.map((href) => STAFF_NAV.find(([h]) => h === href) ?? [href, href]);
  return (
    <>
      <h1 className="d2">{w.heading}</h1>
      <p className="lede" style={{ margin: 0, fontSize: 18 }}>{w.lede}</p>
      <div className="notice" data-testid="settings-changes">{w.changes}</div>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 12, overflowX: "auto" }} data-testid="settings-listing">
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.listing}</h2>
        <span className="muted">{w.listingNote(f.relistDays)}</span>
        <table className="table">
          <thead><tr><th>{w.worth}</th>{PACKAGE_KEYS.map((k) => <th key={k}>{PACKAGES[k].name}</th>)}</tr></thead>
          <tbody>{f.bands.map((row) => <tr key={row.label}><td>{row.label}</td>{row.prices.map((p, i) => <td key={i}><b>{p}</b></td>)}</tr>)}</tbody>
        </table>
        <span>{w.extras(f.extras)}</span>
      </div>
      <div className="dash2">
        <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="settings-parts">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.parts}</h2>
          <span>{w.partsLine(f.rate, f.cap)}</span>
          <span className="muted">{w.partsPromote(f.standard, f.premium, f.extrasFrom)}</span>
        </div>
        <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="settings-balance">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.balance}</h2>
          <span>{w.balanceLine(f.balance.minTopup, f.balance.feeRate, f.balance.feeMin)}</span>
          <span className="muted">{w.cashOut(moneyAuto(f.balance.withdrawalFee))}</span>
        </div>
        <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="settings-store">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.store}</h2>
          <span>{w.storeLine(f.storeEx, f.store, f.setupEx, f.setup)}</span>
        </div>
        <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="settings-limits">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>{w.limits}</h2>
          <span>{w.privateLimit(f.privateLimit)}</span>
        </div>
      </div>
      <Link className="blue" href="/sell#fees" style={{ fontWeight: 700 }}>{w.asMembers}</Link>
      <div className="admin-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="settings-elsewhere">
        <span>{w.elsewhere}</span>
        <span className="pill-row">{pages.map(([href, label]) => <Link key={href} className="pill pill-soft" href={href}>{label}</Link>)}</span>
      </div>
    </>
  );
}
