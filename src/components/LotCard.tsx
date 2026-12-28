import Link from "next/link";
import type { Fees, Lot } from "@/lib/types";
import { priceBreakdown, lotFees } from "@/lib/fees";
import { CarArt } from "@/components/CarArt";
import { Countdown } from "@/components/Countdown";
import { WatchButton } from "@/components/WatchButton";
import { CompareToggle } from "@/components/Compare";
import { dayShort, money } from "@/lib/format";
import { photoUrl } from "@/lib/photos";
import { specLine } from "@/lib/vehicles";
import { allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { premiumLabel } from "@/lib/transport";
import { coolingOffAd } from "@/lib/afterAuction";
import { cardLook, FEATURED_LABEL } from "@/lib/listingPlans";
import { isMarketLot } from "@/lib/marketplace";
import { isPartsCategory } from "@/lib/listItem";
import { kindLabel } from "@/lib/vehicles";
import { ASKING_WORDS, ON_SALE, SOLD_BY_OFFER, listedAgo, saleLines } from "@/lib/buyWords";
import { PRICE_WAYS, askingView } from "@/lib/priceWays";

// Every price on a card has its all-in amount beside it, in the same size (the single price must be at least as
// prominent as any part of it). Like any advertisement for the auction, a card says the buyer's premium applies and
// whether there's a statutory warranty.
export function LotCard({ lot, watched, cover, fees }: { lot: Lot; watched?: boolean; cover?: string | null; fees?: Fees }) {
  const ends = lot.ends_at ? new Date(lot.ends_at).getTime() : 0;
  const soon = lot.status === "live" && ends - Date.now() < 86400000;
  // a weekly auction that hasn't opened yet shows when bidding opens (migration 40)
  const opens = lot.status === "live" && !lot.live_state && lot.starts_at && new Date(lot.starts_at).getTime() > Date.now() ? lot.starts_at : null;
  const label = lot.status === "live" ? (lot.live_state === "waiting" ? `Live auction · ${dayShort(lot.ends_at)}` : lot.live_state === "open" ? "Up now, live" : opens ? `Opens ${dayShort(opens)}` : null)
    : lot.status === "sold" ? "Sold" : lot.status === "offers" ? "Make an offer" : lot.status === "referred" ? "Under offer" : lot.status === "passed" ? "Passed in" : "Ended";
  // sold by an offer (migration 150): what it sold for is between the seller and the buyer
  const byOffer = isMarketLot(lot) && lot.status === "sold" && !lot.sold_price;
  const tender = lot.method === "tender" && lot.status === "live";
  const fl = fees ? lotFees(fees, lot) : null;
  const upNow = lot.status === "live" && lot.live_state === "open";
  const showEstimate = hasEstimate(lot) && lot.status !== "sold" && !upNow;
  const bid = Math.max(lot.current_bid || 0, lot.start_price || 0);
  const terms = [lot.status !== "sold" && fl ? premiumLabel(fl) : null, lot.statutory_warranty === false ? "No statutory warranty" : lot.statutory_warranty ? "Statutory warranty applies" : null,
    lot.status !== "sold" ? coolingOffAd(lot.state) : null].filter(Boolean).join(" · ");
  // what the seller paid for (migration 47): a highlighted card, a subtitle, and Premium labelled as featured
  const look = lot.status === "live" ? cardLook(lot) : { featured: false, highlighted: false, subtitle: false };
  // a marketplace listing (migrations 44 to 52): the price the buyer pays, Buy Now and the reserve, the reference site's way
  const market = isMarketLot(lot);
  const parts = isPartsCategory(lot.category);
  if (market) {
    // an asking price (migration 64): its price and when it was listed, never a countdown, a reserve or bids
    const asking = lot.method === "classified";
  const ask = askingView(lot);   // in full, plus GST with the full price too, or on application (migration 164)
    // a store's sale (migration 67): how much off on the photo, the price it was under the price
    const sale = asking && lot.status === "live" ? saleLines(lot) : null;
    const bn = !asking && lot.status === "live" && lot.buy_now_price && (lot.current_bid || 0) < lot.buy_now_price ? lot.buy_now_price : null;
    const reserve = lot.status !== "live" || asking ? null : !lot.has_reserve ? "No reserve" : lot.reserve_met ? "Reserve met" : null;
    const spec = parts ? [lot.condition === "new" ? "New" : lot.condition === "used" ? "Used" : null, kindLabel(lot.category, lot.kind)].filter(Boolean).join(" · ")
      : [specLine(lot) || [lot.year, lot.make].filter(Boolean).join(" "), lot.registration === "unregistered" ? "Unregistered" : null].filter(Boolean).join(" · ");
    return (
      <article className={`card mcard${look.highlighted ? " hl" : ""}`} data-testid={look.featured ? "card-featured" : look.highlighted ? "card-highlighted" : "card-market"}>
        <Link href={`/lot/${lot.id}`} className={`stage bg-${lot.backdrop}`} aria-label={lot.title} style={{ display: "block" }}>
          {cover ? <img className="lotimg" src={photoUrl(cover)} alt="" /> : <CarArt type={lot.vehicle_type} />}
          {asking && lot.status === "live" ? <span className="time" suppressHydrationWarning data-testid="card-listed">{listedAgo(lot.starts_at)}</span>
            : label ? <span className="time ended">{label}</span> : <span className={`time${soon ? " soon" : ""}`}><Countdown endsAt={lot.ends_at} /></span>}
          <WatchButton lotId={lot.id} initial={watched} title={lot.title} />
          {reserve && <span className="status-tag" style={{ background: reserve === "No reserve" ? "var(--lime)" : "var(--mint)", color: "var(--ink)" }} data-testid="card-reserve">{reserve}</span>}
          {sale && <span className="status-tag" style={{ background: "var(--sun)", color: "var(--ink)" }} suppressHydrationWarning data-testid="card-sale">{sale.off || ON_SALE}</span>}
        </Link>
        <Link href={`/lot/${lot.id}`} className="meta">
          <span className="loc">{lot.suburb} {lot.state}{look.featured && <span className="feat-tag" title="The seller paid for Premium, so it comes first in the default order">{FEATURED_LABEL}</span>}</span>
          <span className="ttl">{lot.title}</span>
          {look.subtitle && lot.subtitle && <span className="cardsub">{lot.subtitle}</span>}
          {spec && <span className="muted">{spec}</span>}
          {asking ? (
            <span className="pricerows" data-testid="card-asking">
              <span>{!ask.poa && <span>{lot.near_offer ? `${ASKING_WORDS.label}, ${ASKING_WORDS.nearOffer}` : ASKING_WORDS.label}</span>}<b>{ask.price}</b></span>
              {ask.full && <span><span>{PRICE_WAYS.includingLabel}</span><b>{ask.full}</b></span>}
              {sale && <span className="was-price" suppressHydrationWarning data-testid="card-was">{sale.was}</span>}
            </span>
          ) : (
            <span className="pricerows">
              <span><span>{byOffer ? SOLD_BY_OFFER.card : lot.status === "sold" ? "Sold for" : lot.bid_count ? `Current bid · ${lot.bid_count} bid${lot.bid_count === 1 ? "" : "s"}` : "Starting price"}</span><b>{byOffer ? SOLD_BY_OFFER.title : money(lot.status === "sold" ? lot.sold_price : bid)}</b></span>
              {bn && <span><span>Buy Now</span><b data-testid="card-buynow">{money(bn)}</b></span>}
            </span>
          )}
        </Link>
        {lot.status !== "sold" && !parts && <CompareToggle id={lot.id} title={lot.title} small />}
      </article>
    );
  }
  return (
    <article className={`card${look.highlighted ? " hl" : ""}`} data-testid={look.featured ? "card-featured" : look.highlighted ? "card-highlighted" : undefined}>
      <Link href={`/lot/${lot.id}`} className={`stage bg-${lot.backdrop}`} aria-label={lot.title} style={{ display: "block" }}>
        {cover ? <img className="lotimg" src={photoUrl(cover)} alt="" /> : <CarArt type={lot.vehicle_type} />}
        {label ? <span className={`time ${lot.live_state && lot.status === "live" ? "live" : "ended"}`}>{label}</span> : <span className={`time${soon ? " soon" : ""}`}>{tender ? "Tender · " : ""}<Countdown endsAt={lot.ends_at} /></span>}
        <WatchButton lotId={lot.id} initial={watched} title={lot.title} />
        {(lot.visual_grade || lot.inspected_at) && <span className={`grade${lot.inspected_at ? " insp-on" : ""}`} data-testid={lot.inspected_at ? "card-inspected" : undefined}>{[lot.inspected_at ? "Inspected" : null, lot.visual_grade ? `Visual grade ${lot.visual_grade}` : null].filter(Boolean).join(" · ")}</span>}
        {lot.status === "live" && !tender && lot.has_reserve && !lot.reserve_met && lot.bid_count > 0 && <span className="status-tag" style={{ background: "var(--sun)", color: "var(--ink)" }}>Reserve not met</span>}
      </Link>
      <Link href={`/lot/${lot.id}`} className="meta">
        <span className="loc">{lot.suburb} {lot.state}{look.featured && <span className="feat-tag" title="The seller paid for Premium, so it comes first in the default order">{FEATURED_LABEL}</span>}</span>
        <span className="ttl">{lot.title}</span>
        {look.subtitle && lot.subtitle && <span className="cardsub">{lot.subtitle}</span>}
        <span className="muted">{[specLine(lot) || [lot.year, lot.make].filter(Boolean).join(" "), lot.registration === "unregistered" ? "Unregistered" : null].filter(Boolean).join(" · ")}</span>
        {tender ? (
          <span className="price" data-testid="card-tender">
            <b>Tenders from {money(lot.start_price)}</b>
            <span className="muted">{lot.tender_count || 0} tender{lot.tender_count === 1 ? "" : "s"}</span>
          </span>
        ) : showEstimate ? (
          <span className="pricerows" data-testid="card-estimate">
            <span><span>Estimate</span><b>{estimateText(lot)}</b></span>
            {fl && <span><span>All-in</span><b data-testid="card-allin">{estimateAllInText(lot, fl)}</b></span>}
          </span>
        ) : (
          <span className="pricerows">
            <span><span>{lot.status === "sold" ? "Sold for" : lot.bid_count ? "Current bid" : "Opening bid"}</span><b>{money(lot.status === "sold" ? lot.sold_price : bid)}</b></span>
            {fl && lot.status !== "sold" && <span><span>All-in</span><b data-testid="card-allin">{allInMoney(priceBreakdown(bid, fl).total)}</b></span>}
          </span>
        )}
        {!tender && lot.status !== "sold" && <span className="muted" style={{ fontSize: 14 }}>{lot.bid_count ? `${lot.bid_count} ${lot.live_state === "waiting" ? "early " : ""}bid${lot.bid_count === 1 ? "" : "s"}` : lot.live_state === "waiting" ? "Leave an early bid" : "No bids yet"}</span>}
        {terms && <span className="cardterms" data-testid="card-terms">{terms}</span>}
      </Link>
      {lot.status !== "sold" && <CompareToggle id={lot.id} title={lot.title} small />}
    </article>
  );
}
