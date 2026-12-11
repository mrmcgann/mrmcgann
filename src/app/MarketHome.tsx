import Link from "next/link";
import type { Fees, Lot } from "@/lib/types";
import { LotCard } from "@/components/LotCard";
import { CarArt } from "@/components/CarArt";
import { SearchBar } from "@/components/SearchBar";
import { ForYou } from "@/components/ForYou";
import { AdSlot } from "@/components/ads/AdSlot";
import { CAT, type CategoryKey } from "@/lib/vehicles";
import { MARKET_CATEGORIES } from "@/lib/marketplace";
import { FEATURED_NOTE } from "@/lib/listingPlans";

const count = (n: number) => n.toLocaleString("en-AU");

// The home page on the marketplace, laid out like Trade Me Motors: search first, then every category with how many are
// listed now, the featured listings sellers paid for, what's closing soon and what's just listed, and selling.
export function MarketHome({ counts, total, promoted, ending, fresh, fees, fromPrice }: {
  counts: Record<string, number>; total: number; promoted: Lot[]; ending: Lot[]; fresh: Lot[]; fees: Fees; fromPrice: number;
}) {
  const row = (title: string, href: string, more: string, lots: Lot[], id: string, note?: string) => lots.length > 0 && (
    <section className="wrap mh-row" data-testid={id}>
      <div className="mh-rowhead">
        <h2 className="d3">{title}</h2>
        <Link className="more" href={href}>{more} ›</Link>
      </div>
      {note && <p className="muted" style={{ margin: "-10px 0 18px", fontSize: 14 }}>{note}</p>}
      <div className="grid">{lots.map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />)}</div>
    </section>
  );
  return (
    <>
      <div className="wrap">
        <div className="center hero mh-hero">
          <h1 className="d1">Anything with tyres.<br />Bought and <span className="serif" style={{ color: "var(--blue)" }}>sold.</span></h1>
          <p className="lede">Cars, trucks, bikes, boats, caravans, parts and more, listed by their owners all over Australia. Bid, Buy Now or make an offer, then pay the seller directly. No buyer fees.</p>
          <div style={{ width: "min(780px,100%)", marginTop: 8 }}><SearchBar variant="hero" /></div>
          <div className="ctas"><Link className="more" href="/sell/new">List an item ›</Link><Link className="more" href="/auctions?sort=ending">Closing soon ›</Link><Link className="more" href="/stores">Stores ›</Link></div>
        </div>
      </div>

      <section className="wrap mh-cats" aria-labelledby="mh-cats-h" data-testid="home-categories">
        <div className="mh-rowhead">
          <h2 className="d3" id="mh-cats-h">Browse by category</h2>
          <Link className="more" href="/auctions">All {count(total)} listings ›</Link>
        </div>
        <ul className="mh-catlist">
          {MARKET_CATEGORIES.map((k) => CAT[k as CategoryKey]).filter(Boolean).map((c) => (
            <li key={c.key}>
              <Link href={`/auctions?cat=${c.key}`} data-testid={`home-cat-${c.key}`}>
                <span className={`stage bg-${c.backdrop}`} aria-hidden="true"><CarArt type={c.silhouette} /></span>
                <span className="mh-catname">{c.label}</span>
                <span className="mh-catcount">{count(counts[c.key] || 0)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="wrap"><AdSlot spot="home" className="ad-band" /></div>

      {row("Featured", "/auctions", "See everything", promoted, "home-featured", FEATURED_NOTE)}
      {row("Closing soon", "/auctions?sort=ending", "Everything closing soon", ending.slice(0, 8), "home-ending")}
      {row("Just listed", "/auctions?sort=new", "Everything new", fresh, "home-fresh")}

      <ForYou />

      <section className="wrap">
        <div className="mh-sell bg-sun" data-testid="home-sell">
          <div className="copy">
            <h2 className="d2">Sell it yourself.</h2>
            <p className="lede" style={{ margin: 0 }}>List in a few minutes from your phone. Vehicles from ${count(fromPrice)} to list, parts and stereos free (a small success fee when they sell). Buyers pay you directly, and you choose how long it runs.</p>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <Link className="btn btn-dark" href="/sell/new">List an item</Link>
              <Link className="btn btn-soft" style={{ background: "rgba(255,255,255,.7)" }} href="/sell#fees">See the fees</Link>
            </div>
          </div>
          <div className="mh-sell-art" aria-hidden="true"><CarArt type="ute" /></div>
        </div>
      </section>
    </>
  );
}
