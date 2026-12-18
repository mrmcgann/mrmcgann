import type { Metadata } from "next";
import Link from "next/link";
import { getLotCached, getPartnersCached, getSettingsCached } from "@/lib/cache";
import { COMPARISON_WARNING } from "@/lib/finance";
import { REFERRER_NOTE } from "@/lib/partners";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { FINANCE_PAGE as W } from "@/lib/pageWords";
import { FinanceTool } from "./FinanceTool";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  return isMarketplace(settings.selling as SellingSettings) ? { title: W.title, description: W.description, alternates: { canonical: "/finance" } }
    : { title: "Truck finance", description: "Work out repayments on a truck, then compare lenders and brokers side by side." };
}
export const revalidate = 300;

// The calculator and the lenders we compare. The marketplace's words are both websites' (FINANCE_PAGE); the agent
// model's heading and listing note stay its own (trucks, and a buyer's premium to allow for).
export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const lotId = Number(sp.lot);
  const bundle = Number.isSafeInteger(lotId) && lotId > 0 ? await getLotCached(lotId).catch(() => null) : null;
  const lot = bundle && bundle.lot.status !== "draft" ? bundle.lot : null;
  const [partners, settings] = await Promise.all([getPartnersCached(), getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>))]);
  const market = isMarketplace(settings.selling as SellingSettings);
  const lenders = partners.filter((p) => p.kind === "finance");
  // an asking price (migration 64) is the price; an auction's is its Buy Now, else the bid
  const price = lot ? (lot.method === "classified" ? Number(lot.asking_price ?? lot.start_price ?? 0) : lot.buy_now_price || Math.max(lot.current_bid || 0, lot.start_price || 0))
    : Math.min(Math.max(Number(sp.price) || 25000, 1000), 2000000);

  return (
    <div className="wrap" style={{ maxWidth: 1080, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 760 }}>
        <span className="eyebrow" style={{ color: "var(--blue)" }}>{market ? W.eyebrow : "Truck finance"}</span>
        <h1 className="d2">{market ? W.heading : "Finance your next vehicle."}</h1>
        <p className="lede" style={{ margin: 0 }}>{W.lede}</p>
      </div>
      {lot && (market
        ? <div className="notice" data-testid="finance-listing"><b>{W.listingLabel}</b> <Link className="blue" href={`/lot/${lot.id}`}>{lot.title}</Link> {W.listing(lot.id, !!lot.buy_now_price, lot.method === "classified")}</div>
        : <div className="notice"><b>Vehicle:</b> <Link className="blue" href={`/lot/${lot.id}`}>{lot.title}</Link> (lot {lot.id}). Price shown is the {lot.buy_now_price ? "Buy Now price" : "current bid"}. Allow for the buyer&apos;s premium and fees.</div>)}
      <FinanceTool lenders={lenders} initialPrice={price} lot={lot ? { id: lot.id, title: lot.title, make: lot.make, model: lot.model, year: lot.year } : null} market={market} />

      <section id="warning" style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--line)", paddingTop: 24 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>{W.importantTitle}</h2>
        <p className="hint" style={{ margin: 0 }}>{W.important[0]}</p>
        <p className="hint" style={{ margin: 0 }}>{W.important[1]} <b>{COMPARISON_WARNING}</b></p>
        <p className="hint" style={{ margin: 0 }}>{REFERRER_NOTE.finance} {W.notEvery}</p>
      </section>
    </div>
  );
}
