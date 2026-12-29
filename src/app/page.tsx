import type { Metadata } from "next";
import Link from "next/link";
import { auctionFormat, whenBrisbane } from "@/lib/auctionFormat";
import { facetsCached, getCalendarCached, getFeesCached, getHomeCached, getSettingsCached } from "@/lib/cache";
import { MarketHome } from "./MarketHome";
import { ForYou } from "@/components/ForYou";
import { priceBreakdown, lotFees } from "@/lib/fees";
import { LotCard } from "@/components/LotCard";
import { JoinOrWatchlist } from "@/components/HeaderUser";
import { CarArt } from "@/components/CarArt";
import { Countdown } from "@/components/Countdown";
import { Tile } from "@/components/Tile";
import { money, km, dayShort, dateTime } from "@/lib/format";
import { allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { photoUrl } from "@/lib/photos";
import { SearchBar } from "@/components/SearchBar";
import { MotorsSearch } from "@/components/MotorsSearch";
import { CATEGORIES, sellCategories, sellNoun } from "@/lib/vehicles";
import { legalValues } from "@/content/legal";
import { jsonLd, siteJsonLd } from "@/lib/seo";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { FEATURED_NOTE, listingFrom, packagePrice } from "@/lib/listingPlans";
import { env } from "@/lib/env";
import { AdSlot } from "@/components/ads/AdSlot";

// Served from the edge cache and refreshed every 15 seconds (personal bits load in the browser).
export const revalidate = 15;

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function Home() {
  const [home, fees, settings, cal] = await Promise.all([getHomeCached(), getFeesCached(), getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>)),
    getCalendarCached().catch(() => ({ sales: [], days: [] }))]);
  const lots = home.ending;
  const featured = home.featured;
  const liveOnly = settings.auction?.live_only === true;
  const weekly = auctionFormat(settings.auction as Parameters<typeof auctionFormat>[0]) === "weekly";
  // the next live auction (or the one running now), for the band under the search; or this week's auction
  const next = cal.sales.find((x) => x.mode === "live" && x.live_status !== "ended" && x.count > 0) || null;
  const week = weekly ? cal.sales.find((x) => x.mode !== "live" && !!x.closes_at && x.count > 0) || null : null;
  const noun = sellNoun(sellCategories(settings.selling as { categories?: unknown } | undefined));
  const fFees = featured ? lotFees(fees, featured) : null;
  const fBid = featured ? Math.max(featured.current_bid || 0, featured.start_price || 0) : 0;
  const fWaiting = featured?.live_state === "waiting";
  const fp = home.featuredPhotos;
  const covers = new Map(lots.concat(featured ? [featured] : []).map((l) => [l.id, l.cover_path || undefined]));
  // What we sell decides the page: trucks only to start (settings selling.categories), the full range if that grows.
  const trucksOnly = (() => { const c = sellCategories(settings.selling as { categories?: unknown } | undefined); return c.length === 1 && c[0] === "trucks"; })();
  // the marketplace (migrations 44 and 47): owners everywhere, each listing its own auction, buyers pay the seller
  const market = isMarketplace(settings.selling as SellingSettings);
  const where = market ? "All of Australia" : legalValues(settings).SELL_STATES;
  const fromPrice = market ? listingFrom(settings.selling as Parameters<typeof listingFrom>[0]) : packagePrice("basic", 0, settings.selling as Parameters<typeof packagePrice>[2]);
  const T_KINDS: [string, string][] = [["prime-mover", "Prime movers"], ["tipper", "Tippers"], ["curtainsider", "Curtainsiders"], ["tray", "Tray trucks"], ["pantech", "Pantechs"], ["refrigerated", "Refrigerated"], ["tilt-tray", "Tilt trays"], ["crane", "Crane trucks"], ["cab-chassis", "Cab chassis"], ["light", "Light trucks"]];
  const kindHref = (k: string) => `/auctions?cat=trucks${k ? `&type=${k}` : ""}`;

  // the marketplace, the reference site's way: search, every category with its count, featured, closing soon, just listed
  if (market) {
    const facets = await facetsCached({}).catch(() => ({ cats: {}, total: 0 } as unknown as Awaited<ReturnType<typeof facetsCached>>));
    return (
      <>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteJsonLd(env.siteUrl, { legalName: env.legalName, phone: env.phone, email: env.supportEmail })) }} />
        <MarketHome counts={(facets.cats || {}) as Record<string, number>} total={Number(facets.total) || 0} promoted={home.promoted} ending={home.ending} fresh={home.fresh} fees={fees} fromPrice={fromPrice} />
      </>
    );
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteJsonLd(env.siteUrl, { legalName: env.legalName, phone: env.phone, email: env.supportEmail })) }} />
      <div className="wrap">
        <div className="center hero">
          <span className="eyebrow" style={{ color: "var(--urgent)", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: "var(--tangerine)" }} />{market ? "Online auctions" : weekly ? "Weekly auctions" : "Live auctions"} · {where}
          </span>
          {trucksOnly ? <>
            <h1 className="d1">Every truck.<br />Properly <span className="serif" style={{ color: "var(--blue)" }}>sold.</span></h1>
            {weekly
              ? <p className="lede">Online truck auctions in {where}, every week: bidding opens Monday 11am and closes Thursday from 8pm. View it by appointment where it&apos;s kept, PPSR searched, and always shown with the all-in price.</p>
              : <p className="lede">Live online truck auctions in {where}, with an auction estimate on every listing. View it by appointment where it&apos;s kept, PPSR searched, and always shown with the all-in price.</p>}
          </> : <>
            <h1 className="d1">Every car.<br />Beautifully <span className="serif" style={{ color: "var(--blue)" }}>sold.</span></h1>
            <p className="lede">Cars, utes, trucks, motorbikes, caravans, boats and machinery from owners all over Australia, in online auctions that run as long as each seller chooses, with Buy Now and offers. Every seller ID-checked, every listing PPSR searched, and no buyer fees: the price is what you pay.</p>
          </>}
          <div style={{ width: "min(780px,100%)", marginTop: 8 }}><SearchBar variant="hero" /></div>
          <div className="try-row" aria-label="Try a search">
            {(trucksOnly ? [["Tipper under $60k", "/auctions?cat=trucks&type=tipper&max=60000"], ["Prime movers", "/auctions?cat=trucks&type=prime-mover"], ["Curtainsiders", "/auctions?cat=trucks&type=curtainsider"], ["Light truck on a car licence", "/auctions?cat=trucks&lic=C"], ["Tilt trays", "/auctions?cat=trucks&type=tilt-tray"]] : [["HiLux under 30k", "/auctions?make=Toyota&model=HiLux&cat=utes&max=30000"], ["LAMS bikes", "/auctions?cat=motorbikes&lams=1"], ["Caravan sleeps 4", "/auctions?cat=caravans&berths=4"], ["Tipper on a car licence", "/auctions?cat=trucks&type=tipper&lic=C"], ["First car under $5k", "/auctions?cat=cars&max=5000"], [liveOnly ? "At auction today" : "Ending today", "/auctions?ending=today"]]).map(([l, h]) => <Link key={h} href={h}>{l}</Link>)}
          </div>
          <div className="ctas"><Link className="more" href="/sell">{trucksOnly ? "Sell your truck ›" : "Sell your vehicle ›"}</Link><Link className="more" href="/value">What&apos;s it worth? ›</Link></div>
          {week && (
            <Link className="nextsale" href={`/sales/${week.slug}`} data-testid="next-sale">
              <span className="dot" aria-hidden="true" />
              <span><b>{week.starts_at && new Date(week.starts_at).getTime() > Date.now() ? "Next auction" : "This week's auction"}</b> {week.starts_at && new Date(week.starts_at).getTime() > Date.now() ? `opens ${whenBrisbane(week.starts_at)}, ` : ""}closes {whenBrisbane(week.closes_at as string)} (Brisbane time) · {week.count} {week.count === 1 ? noun : `${noun}s`}</span>
              <span className="go">Bid now ›</span>
            </Link>
          )}
          {!week && next && (
            <Link className="nextsale" href={`/live/${next.slug}`} data-testid="next-sale">
              <span className="dot" aria-hidden="true" />
              <span><b>{next.live_status === "running" ? "Live now" : "Next live auction"}</b> {next.live_status === "running" ? next.title : `${dateTime(next.starts_at)} (Brisbane time)`} · {next.count} vehicle{next.count === 1 ? "" : "s"}</span>
              <span className="go">{next.live_status === "running" ? "Join the room ›" : "Bid early ›"}</span>
            </Link>
          )}
        </div>
        <div className="lineup">
          {(trucksOnly ? [["prime-mover", "lime", "truck", "Prime movers"], ["tipper", "tangerine", "truck", "Tippers"], ["curtainsider", "sky", "truck", "Curtainsiders"]] : [["cars", "tangerine", "car", "Cars"], ["utes", "sky", "ute", "Utes & 4x4"], ["trucks", "lime", "truck", "Trucks"]]).map(([cat, bg, type, label]) => (
            <Link key={cat} href={trucksOnly ? kindHref(cat) : `/auctions?cat=${cat}`} style={{ display: "flex", flexDirection: "column", gap: 16, alignItems: "center", textAlign: "center" }}>
              <span className={`stage bg-${bg}`} style={{ display: "block", width: "100%", aspectRatio: "1.15", borderRadius: 32 }}><CarArt type={type} style={{ width: "84%", bottom: "24%" }} /></span>
              <span className="t" style={{ fontSize: "clamp(24px,2.6vw,34px)", fontWeight: 800, letterSpacing: "-0.03em" }}>{label}</span>
              <span className="more" style={{ fontSize: 17 }}>Browse {label.split(" ")[0].toLowerCase()} ›</span>
            </Link>
          ))}
        </div>
        <div className="catrow">
          {trucksOnly ? T_KINDS.slice(3).map(([k, label], i) => (
            <Link key={k} href={kindHref(k)}>
              <span className={`stage bg-${["sun", "mint", "berry", "sky", "lime", "tangerine", "lilac"][i % 7]}`}><CarArt type="truck" /></span>{label}
            </Link>
          )) : CATEGORIES.filter((c) => !["cars", "utes", "trucks"].includes(c.key)).map((c) => (
            <Link key={c.key} href={`/auctions?cat=${c.key}`}>
              <span className={`stage bg-${c.backdrop}`}><CarArt type={c.silhouette} /></span>{c.short}
            </Link>
          ))}
        </div>
      </div>

      {/* the home page billboard, under the search and the truck types (the reference site's homepage spot) */}
      <div className="wrap"><AdSlot spot="home" className="ad-band" /></div>

      <section className="wrap">
        <div className="center" style={{ gap: 12, marginBottom: 28 }}>
          <h2 className="d2">Find exactly <span className="serif">the one.</span></h2>
          <p className="lede">Choose a make and model, set your budget, and see how many are live now.</p>
        </div>
        <MotorsSearch />
      </section>

      {featured && (
        <section className="wrap">
          <div className={`feature bg-${featured.backdrop}`}>
            <div className="copy">
              <span className="tag" style={{ background: "var(--ink)", color: "#FFFFFF", alignSelf: "flex-start", height: 34, fontSize: 14 }}>Lot of the week</span>
              <h2 className="d3" style={{ fontSize: "clamp(40px,5vw,72px)" }}>{featured.short_title || featured.title}.</h2>
              <p style={{ fontSize: 20, fontWeight: 500 }}>{[featured.subtitle, featured.odometer != null ? km(featured.odometer) : null, `${featured.suburb}, ${featured.state}`].filter(Boolean).join(" · ")}</p>
              <div className="stat" data-testid="featured-price">
                {fWaiting && hasEstimate(featured) ? <>
                  <span><span className="k">Estimate</span><span className="v">{estimateText(featured)}</span></span>
                  <span><span className="k">All-in</span><span className="v" data-testid="featured-allin">{estimateAllInText(featured, fFees!)}</span></span>
                </> : <>
                  <span><span className="k">{featured.bid_count ? (fWaiting ? "Early bid" : "Current bid") : "Opening bid"}</span><span className="v">{money(fBid)}</span></span>
                  <span><span className="k">All-in</span><span className="v" data-testid="featured-allin">{allInMoney(priceBreakdown(fBid, fFees!).total)}</span></span>
                </>}
                {fWaiting ? <span><span className="k">Live auction</span><span className="v">{dayShort(featured.ends_at)}</span></span>
                  : <span><span className="k">Ends in</span><Countdown className="v" endsAt={featured.ends_at} /></span>}
              </div>
              <div style={{ display: "flex", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
                <Link className="btn btn-dark" href={`/lot/${featured.id}`}>View lot</Link>
                {featured.has_reserve && featured.reserve_met && <span style={{ fontWeight: 700 }}>Reserve met</span>}
                {!featured.has_reserve && <span style={{ fontWeight: 700 }}>No reserve</span>}
              </div>
            </div>
            {fp.length >= 5 ? (
              <Link href={`/lot/${featured.id}`} className="mosaic n5 feature-mosaic" aria-label={featured.title}>
                {fp.map((p, k) => <span key={k} className={`tile t${k}`}><img src={photoUrl(p.path)} alt={k === 0 ? featured.title : ""} loading="lazy" /></span>)}
              </Link>
            ) : (
              <div className="stage" style={{ minHeight: 320 }}>
                {covers.get(featured.id) ? <img className="lotimg" src={photoUrl(covers.get(featured.id)!)} alt="" /> : <CarArt type={featured.vehicle_type} />}
              </div>
            )}
          </div>
        </section>
      )}

      {market && home.promoted.length > 0 && (
        <section className="wrap" id="featured" data-testid="home-featured">
          <div className="center" style={{ gap: 10, marginBottom: 32 }}>
            <h2 className="d2">Featured.</h2>
            <p className="muted" style={{ fontSize: 15 }}>{FEATURED_NOTE.replace("so they come before others in the default order", "or for a spot here")}</p>
          </div>
          <div className="grid">{home.promoted.map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />)}</div>
        </section>
      )}

      <section className="wrap" id="lots">
        <div className="center" style={{ gap: 22, marginBottom: 40 }}>
          <h2 className="d2">{lots.some((l) => l.live_state) ? "Up next at auction." : weekly ? "Closing this week." : "Ending soonest."}</h2>
          <div className="seg">
            {(trucksOnly ? [["", "All"], ...T_KINDS.slice(0, 5)] : [["", "All"], ["cars", "Cars"], ["utes", "Utes"], ["trucks", "Trucks"], ["motorbikes", "Bikes"], ["caravans", "Caravans"], ["cheap", "Under $5k"]]).map(([k, l]) => (
              <Link key={k} href={trucksOnly ? kindHref(k) : `/auctions${k ? `?cat=${k}` : ""}`} style={{ height: 42, padding: "0 20px", borderRadius: 21, display: "flex", alignItems: "center", fontSize: 15, fontWeight: 600, color: "var(--ink2)" }}>{l}</Link>
            ))}
          </div>
        </div>
        <div className="grid">
          {lots.length ? lots.map((l) => <LotCard key={l.id} lot={l} cover={covers.get(l.id)} fees={fees} />) : (
            <div className="empty"><b style={{ fontSize: 22 }}>New auctions are on their way.</b><span className="muted">Join free and we&apos;ll tell you when they go live.</span><Link className="btn btn-blue" href="/join">Join free</Link></div>
          )}
        </div>
        <div className="center" style={{ marginTop: 40 }}><Link className="more" href="/auctions">{weekly ? `See every ${noun} in this week's auction ›` : liveOnly ? "See every vehicle in our live auctions ›" : "See all live auctions ›"}</Link></div>
      </section>

      <ForYou />

      <section className="wrap">
        <div className="panel">
          <h2 className="d2" style={{ textAlign: "center", marginBottom: 56 }}>Bid with <span className="serif">confidence.</span></h2>
          <div className="four">
            <Tile colour="tangerine" path='<path d="M9 12l2 2 4-4"/><path d="M5 4h14v16H5z"/>' title="Checked before it's listed.">VIN, odometer, transmission, fuel, features and warning lights checked against the seller&apos;s photos and video and the official records. Any correction is shown on the listing. <Link href="/listing-promise" style={{ fontWeight: 700 }}>How we check ›</Link></Tile>
            <Tile colour="sky" path='<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>' title="See it before you bid.">View it by appointment where it&apos;s kept, and bring your mechanic if you like. Every listing has the owner&apos;s photos and walkaround video and our report.</Tile>
            <Tile colour="lime" path='<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>' title="PPSR searched.">Every vehicle is searched for finance owing, write-offs and theft before listing.</Tile>
            {market
              ? <Tile colour="berry" path='<path d="M4 7h16M4 12h16M4 17h10"/>' title="No buyer fees.">The price is what you pay: no premium, nothing added at checkout. You pay the seller directly once you&apos;ve won.</Tile>
              : <Tile colour="berry" path='<path d="M4 7h16M4 12h16M4 17h10"/>' title="All-in price.">Every price shows the all-in amount: the buyer&apos;s premium and GST{Number(fees.admin_fee) > 0 ? ", and the admin fee" : ""}. No surcharge, and nothing added for transport.</Tile>}
          </div>
        </div>
      </section>

      <section className="wrap">
        <h2 className="d2" style={{ textAlign: "center", marginBottom: 40 }}>Browse by category.</h2>
        <div className="bento">
          {trucksOnly ? <>
            <Link className="big bg-berry" href="/auctions?cat=trucks&max=50000" style={{ borderRadius: 32, padding: 48, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
              <span style={{ fontWeight: 700 }}>Collection</span>
              <span style={{ display: "flex", flexDirection: "column", gap: 12 }}><span className="n" style={{ fontSize: "clamp(56px,7vw,88px)", lineHeight: 0.92, fontWeight: 800, letterSpacing: "-0.055em" }}>Under<br />$50,000.</span><span style={{ fontSize: 20, maxWidth: 420, fontWeight: 500 }}>Work-ready light and medium trucks, each with its all-in price on the card.</span></span>
            </Link>
            {([["bg-sky", "tipper", "Tippers", "Earthmoving and landscaping ›", ""], ["bg-lime", "light", "Light trucks", "On a car or light rigid licence ›", ""], ["bg-blueberry on-dark", "prime-mover", "Prime movers", "Heavy haulage ›", ""], ["bg-mint", "curtainsider", "Curtainsiders", "Freight and distribution ›", ""], ["bg-sun", "refrigerated", "Refrigerated", "Cold chain ›", ""]] as [string, string, string, string, string][]).map(([cls, k, n, sub, w]) => (
              <Link key={k} className={`${cls} ${w}`} href={kindHref(k)} style={{ borderRadius: 32, padding: 32, display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 4 }}>
                <span className="n" style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.035em" }}>{n}</span><span className="s" style={{ fontSize: 16, fontWeight: 500 }}>{sub}</span>
              </Link>
            ))}
          </> : <>
            <Link className="big bg-berry" href="/auctions?cat=cheap" style={{ borderRadius: 32, padding: 48, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
              <span style={{ fontWeight: 700 }}>Collection</span>
              <span style={{ display: "flex", flexDirection: "column", gap: 12 }}><span className="n" style={{ fontSize: "clamp(56px,7vw,88px)", lineHeight: 0.92, fontWeight: 800, letterSpacing: "-0.055em" }}>Under<br />$5,000.</span><span style={{ fontSize: 20, maxWidth: 420, fontWeight: 500 }}>First cars and second cars, each with a full condition report and PPSR search.</span></span>
            </Link>
            {[["bg-sky", "/auctions?cat=utes", "Work utes", "Dual cabs & tray backs ›", ""], ["bg-lime", "/auctions?cat=trucks", "Tippers", "Light trucks ›", ""], ["bg-blueberry on-dark", "/auctions?cat=trucks", "Prime movers", "Heavy haulage ›", ""], ["bg-mint", "/auctions?cat=cheap", "First cars", "Economical to run ›", ""], ["bg-tangerine", "/auctions?ending=today", "Closing today", "Final hours ›", "wide"], ["bg-grape on-dark", "/auctions?cat=cars", "Every car", "Sedans, hatches, SUVs ›", "wide"]].map(([cls, href, n, s, w]) => (
              <Link key={n + href} className={`${cls} ${w}`} href={href} style={{ borderRadius: 32, padding: 32, display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 4 }}>
                <span className="n" style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.035em" }}>{n}</span><span className="s" style={{ fontSize: 16, fontWeight: 500 }}>{s}</span>
              </Link>
            ))}
          </>}
        </div>
      </section>

      <section className="wrap" id="how">
        <h2 className="d2" style={{ textAlign: "center", marginBottom: 56 }}>How buying works.</h2>
        <div className="steps3">
          <div><span className="num" style={{ color: "var(--tangerine)" }}>1</span><h3>Register.</h3><p className="muted" style={{ fontSize: 17, maxWidth: 320 }}>{fees.pay_mode === "deposit" ? "Verify your mobile and ID once, then add a refundable bidding deposit by PayID or bank transfer. Joining is free."
            : fees.pay_mode === "hold" ? "Verify your mobile and ID once and add a credit or debit card. It's free: nothing is charged to bid."
            : "Verify your mobile and ID once. It's free: no deposit and no card needed to bid."}</p></div>
          <div><span className="num" style={{ color: "var(--sky)" }}>2</span><h3>View it. Bid.</h3><p className="muted" style={{ fontSize: 17, maxWidth: 320 }}>Read our report, watch the video, view it by appointment where it&apos;s kept (bring a mechanic if you like), then set your maximum bid.</p></div>
          {market
            ? <div><span className="num" style={{ color: "var(--grape)" }}>3</span><h3>Pay the seller. Collect.</h3><p className="muted" style={{ fontSize: 17, maxWidth: 320 }}>Win it and you get the seller&apos;s details: pay them by bank transfer, collect it from them (or send a carrier), then leave each other feedback.</p></div>
            : <div><span className="num" style={{ color: "var(--grape)" }}>3</span><h3>Pay. Collect.</h3><p className="muted" style={{ fontSize: 17, maxWidth: 320 }}>Pay us by transfer when you win. Book a time, and collect it from the seller with your release code (or send a carrier).</p></div>}
        </div>
        <div className="center" style={{ marginTop: 40, gap: 14 }}>
          <JoinOrWatchlist />
          <Link className="more" style={{ fontSize: 17 }} href="/terms">Read the terms of sale ›</Link>
        </div>
      </section>

      <section className="wrap">
        <div className="sellband">
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            <span className="eyebrow" style={{ color: "var(--sun)" }}>Sell with Tyrebiter</span>
            <h2 className="d2" style={{ color: "#FFFFFF" }}>Sold properly. <span className="serif">From your yard.</span></h2>
            {market
              ? <p style={{ fontSize: 21, fontWeight: 500 }}>Send us photos and a short video from your phone. We check them and the papers, then you choose how long your auction runs (2 to 30 days) and when it closes. The buyer pays you directly. From {money(fromPrice)} to list, and nothing comes off the price.</p>
              : <p style={{ fontSize: 21, fontWeight: 500 }}>Send us photos and a short video from your phone. We check them and the papers, put it in our next {weekly ? "weekly" : "live"} auction and handle every enquiry. Buyers view it by appointment, pay us in full, then collect it from you. You&apos;re paid once their claim window closes.</p>}
            <div style={{ display: "flex", gap: 28, alignItems: "center", flexWrap: "wrap" }}>
              <Link className="btn btn-white" href="/sell">Get a free appraisal</Link>
              <Link href="/sell#how-sell" style={{ fontSize: 19, fontWeight: 600 }}>How selling works ›</Link>
            </div>
          </div>
          <div className="ba">
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}><div className="stage" style={{ background: "#A5A29B" }}><CarArt style={{ transform: "translateX(-50%) rotate(-5deg)", opacity: 0.45 }} /></div><b>Before.</b></div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}><div className="stage bg-sun"><CarArt /></div><b>After.</b></div>
          </div>
        </div>
      </section>
    </>
  );
}
