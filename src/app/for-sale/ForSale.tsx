import Link from "next/link";
import { facetsCached, getFeesCached, getSettingsCached, searchLotsCached } from "@/lib/cache";
import { LotCard } from "@/components/LotCard";
import { withFeedAds } from "@/components/ads/feed";
import { CAT, STATE_NAMES, sellPlace, sellStates, type CategoryKey } from "@/lib/vehicles";
import { money } from "@/lib/format";
import { searchHref } from "@/lib/search";
import type { Lot } from "@/lib/types";
import { breadcrumbJsonLd, itemListJsonLd, jsonLd } from "@/lib/seo";
import { env } from "@/lib/env";
import { forSaleTitle as marketTitle, isMarketplace, marketForSaleLede, MARKET_FOR_SALE, MARKET_FOR_SALE_NOTE, MARKET_SOLD_NOTE, type SellingSettings } from "@/lib/marketplace";

// Landing pages for search engines: "Utes for sale in Queensland". Real listings and real recent
// results only: no made-up counts, prices or claims. Pages with nothing on them aren't indexed.
export async function forSaleData(cat: CategoryKey, state: string | null) {
  const f = { cat, ...(state ? { state } : {}) };
  const [live, closed, facets, fees, settings] = await Promise.all([searchLotsCached(f), searchLotsCached({ ...f, view: "closed" }), facetsCached(f), getFeesCached(),
    getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>))]);
  // where we sell (settings selling.states): never "across Australia" while it's some states only
  const place = sellPlace(sellStates(settings.selling as { states?: unknown } | undefined));
  return { live: live as Lot[], sold: (closed as Lot[]).filter((l) => l.status === "sold" && l.sold_price).slice(0, 8), facets, fees, place,
    market: isMarketplace(settings.selling as SellingSettings) };
}

export function forSaleTitle(cat: CategoryKey, state: string | null) {
  return marketTitle(CAT[cat].label, state ? STATE_NAMES[state] : null);
}

export function ForSalePage({ cat, state, data }: { cat: CategoryKey; state: string | null; data: Awaited<ReturnType<typeof forSaleData>> }) {
  const c = CAT[cat];
  const where = state ? STATE_NAMES[state] : "Australia";
  const { live, sold, facets, fees, place, market } = data;
  const makes = Object.entries(facets.makes || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const states = Object.entries(facets.states || {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="wrap" style={{ paddingBlock: "clamp(40px,6vw,72px)", display: "flex", flexDirection: "column", gap: 28 }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd([
        breadcrumbJsonLd([["Home", "/"], [c.label, `/for-sale/${cat}`], ...(state ? [[where, `/for-sale/${cat}/${state.toLowerCase()}`] as [string, string]] : [])], env.siteUrl),
        ...(live.length ? [itemListJsonLd(live, env.siteUrl)] : []),
      ]) }} />
      <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 820 }}>
        <span className="eyebrow" style={{ color: "var(--urgent)" }}>{state ? <><Link href={`/for-sale/${cat}`}>{c.label}</Link> · {where}</> : market ? MARKET_FOR_SALE.eyebrow(place) : `Auctions · ${place}`}</span>
        <h1 className="d2" data-testid="forsale-title">{forSaleTitle(cat, state)}.</h1>
        {market ? (
          <p className="lede" style={{ margin: 0 }} data-testid="forsale-market">{marketForSaleLede(live.length, c.one, c.label.toLowerCase(), state ? where : place)} {MARKET_FOR_SALE_NOTE}</p>
        ) : (
        <p className="lede" style={{ margin: 0 }}>
          {live.length ? `${live.length}${live.length > 48 ? "+" : ""} ${live.length === 1 ? c.one : c.label.toLowerCase()} up for auction online in ${state ? where : place} right now.` : `No ${c.label.toLowerCase()} are up for auction${state ? ` in ${where}` : ""} right now. Save a search and we'll tell you when one is listed.`}
          {" "}Each one has an auction estimate, the seller&apos;s photos and walkaround video (checked by us against the papers and records), a PPSR search and its all-in price. View it by appointment where it&apos;s kept or call the vehicle&apos;s consultant, bid early or live, and collect it from the seller once you&apos;ve paid us in full.
        </p>
        )}
        {makes.length > 0 && <div className="pill-row">{makes.map(([m, n]) => <Link key={m} className="pill pill-soft" href={searchHref({ cat, make: m, ...(state ? { state } : {}) })}>{m} ({n})</Link>)}</div>}
      </div>
      {live.length > 0 && <div className="grid">{withFeedAds(live.slice(0, 24).map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />))}</div>}
      <Link className="btn btn-dark" style={{ alignSelf: "center" }} href={searchHref({ cat, ...(state ? { state } : {}) })}>{live.length ? MARKET_FOR_SALE.searchAll(c.label.toLowerCase()) : MARKET_FOR_SALE.searchSave}</Link>
      {sold.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 className="d3" style={{ fontSize: 36 }}>{MARKET_FOR_SALE.sold(state ? where : null)}</h2>
          <div className="rows">{sold.map((l) => <div key={l.id}><Link className="blue" href={`/lot/${l.id}`}>{l.title}</Link><b>{money(l.sold_price)}{l.ends_at ? <span className="muted" style={{ fontWeight: 500 }}> · {new Date(l.ends_at).toLocaleDateString("en-AU", { day: "numeric", month: "short" })}</span> : null}</b></div>)}</div>
          <p className="hint" style={{ margin: 0 }}>{market ? MARKET_SOLD_NOTE : "Hammer prices, before the buyer's premium and fees. Past results don't predict what any vehicle will sell for."}</p>
        </section>
      )}
      {!state && states.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 className="d3" style={{ fontSize: 30 }}>{MARKET_FOR_SALE.byState}</h2>
          <div className="pill-row">{Object.keys(STATE_NAMES).map((s) => <Link key={s} className="pill pill-soft" href={`/for-sale/${cat}/${s.toLowerCase()}`}>{STATE_NAMES[s]}{facets.states?.[s] ? ` (${facets.states[s]})` : ""}</Link>)}</div>
        </section>
      )}
    </div>
  );
}
