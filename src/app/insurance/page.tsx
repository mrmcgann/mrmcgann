import type { Metadata } from "next";
import Link from "next/link";
import { getLotCached, getPartnersCached, getSettingsCached } from "@/lib/cache";
import { REFERRER_NOTE } from "@/lib/partners";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { INSURANCE_PAGE as W } from "@/lib/pageWords";
import { InsuranceTool } from "./InsuranceTool";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  return isMarketplace(settings.selling as SellingSettings) ? { title: W.title, description: W.description, alternates: { canonical: "/insurance" } }
    : { title: "Truck insurance", description: "Compare truck insurance side by side, then get a quote." };
}

// The agent model's types of cover, said of "your vehicle"; the marketplace's are both websites' (INSURANCE_PAGE: it can
// be anything with tyres, or a boat).
const AGENT_COVER: [string, string][] = [
  ["Comprehensive", "Covers damage to your vehicle and other people's property, plus theft, fire, storm and flood, whoever is at fault."],
  ["Third party, fire and theft", "Covers damage you cause to other people's property, plus your vehicle if it's stolen or burnt. Usually not accident damage to your own vehicle."],
  ["Third party property damage", "Covers damage you cause to other people's vehicles and property. Doesn't cover your own vehicle."],
  ["CTP (green slip)", "Compulsory with registration, and covers injury to people, not damage to vehicles or property."],
];

export default async function InsurancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const lotId = Number(sp.lot);
  const bundle = Number.isSafeInteger(lotId) && lotId > 0 ? await getLotCached(lotId).catch(() => null) : null;
  const lot = bundle && bundle.lot.status !== "draft" ? bundle.lot : null;
  const [partners, settings] = await Promise.all([getPartnersCached(), getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>))]);
  const market = isMarketplace(settings.selling as SellingSettings);
  const insurers = partners.filter((p) => p.kind === "insurance");

  return (
    <div className="wrap" style={{ maxWidth: 1080, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 760 }}>
        <span className="eyebrow" style={{ color: "var(--grape)" }}>{market ? W.eyebrow : "Truck insurance"}</span>
        <h1 className="d2">{market ? W.heading : "Arrange cover before you collect."}</h1>
        <p className="lede" style={{ margin: 0 }}>{market ? W.lede : "What you buy is yours to insure from the handover. Compare what insurers offer side by side, then get a quote."}</p>
      </div>
      {lot && (market
        ? <div className="notice" data-testid="insurance-listing"><b>{W.listingLabel}</b> <Link className="blue" href={`/lot/${lot.id}`}>{lot.title}</Link> {W.listing(lot.id)}</div>
        : <div className="notice"><b>Vehicle:</b> <Link className="blue" href={`/lot/${lot.id}`}>{lot.title}</Link> (lot {lot.id}). We&apos;ll pass the make, model and year to the insurer you choose.</div>)}
      <InsuranceTool insurers={insurers} market={market} lot={lot ? { id: lot.id, title: lot.title, make: lot.make, model: lot.model, year: lot.year, postcode: lot.postcode || null } : null} initial={{ make: sp.make || "", model: sp.model || "", year: sp.year || "" }} />

      <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 className="d3" style={{ fontSize: 40 }}>{W.typesTitle}</h2>
        <div className="rows covers">{(market ? W.types : AGENT_COVER).map(([k, v]) => <div key={k}><b>{k}</b><span className="muted" style={{ textAlign: "right" }}>{v}</span></div>)}</div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--line)", paddingTop: 24 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>{W.importantTitle}</h2>
        <p className="hint" style={{ margin: 0 }}>{REFERRER_NOTE.insurance}</p>
        <p className="hint" style={{ margin: 0 }}>{market ? W.important : "Features are as published by each insurer and can change. Prices aren't shown because they depend on you and the vehicle; each insurer quotes for itself. Cover is subject to the insurer's terms, conditions, limits and exclusions."}</p>
      </section>
    </div>
  );
}
