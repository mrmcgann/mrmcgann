import Link from "next/link";
import { SellerCard } from "@/components/feedback/SellerCard";
import { FavouriteSeller } from "@/components/FavouriteSeller";
import type { SellerCard as SellerCardData } from "@/lib/feedback";
import type { LotBundle } from "@/lib/cache";
import type { Fees, FinanceSettings, Lot, Partner } from "@/lib/types";
import { Gallery } from "@/components/Gallery";
import { ShareButton, ViewBeacon } from "@/components/LotBits";
import { LotInteractive, LotQuestions } from "@/components/LotInteractive";
import { AskingBox } from "@/components/AskingBox";
import { CompareToggle } from "@/components/Compare";
import { LotCard } from "@/components/LotCard";
import { km, money } from "@/lib/format";
import { CAT, LICENCES, kindLabel, truckDetails, truckFeatures } from "@/lib/vehicles";
import { lotCrumbs } from "@/lib/seo";
import { env } from "@/lib/env";
import { WRITE_OFF, consumerRights, isElectrified } from "@/lib/listing";
import { closeLabel } from "@/lib/listingPlans";
import { deliveryLines, isPartsCategory, paymentLines } from "@/lib/listItem";
import { ASKING_WORDS, LOT_WORDS, QUESTION, listedAgo } from "@/lib/buyWords";
import { FINANCE_BOX, listingEstimate } from "@/lib/finance";
import { AdSlot } from "@/components/ads/AdSlot";
import { youtubeId, youtubeWatch } from "@/lib/listingVideo";

type Hist = { amount: number; created_at: string; bidder_tag: string; bidder_mask?: string; is_auto: boolean }[];
const shortDate = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** The details table, by what it is (the reference site shows the same few facts for each kind). */
function details(lot: Lot): [string, unknown][] {
  if (isPartsCategory(lot.category)) {
    return [["Condition", lot.condition === "new" ? "New" : lot.condition === "used" ? "Used" : null], ["Type", kindLabel(lot.category, lot.kind)],
      ["Suits", [lot.make, lot.model].filter(Boolean).join(" ") || null], ["Listing", `#${lot.id}`]];
  }
  const rego = lot.registration === "registered" ? `Registered${lot.rego_state ? ` (${lot.rego_state})` : ""}${lot.rego_expiry ? `, until ${shortDate(lot.rego_expiry)}` : ""}`
    : lot.registration === "unregistered" ? "Unregistered" : null;
  return [
    ["Year", lot.year], ["Make", lot.make], ["Model", [lot.model, lot.variant].filter(Boolean).join(" ") || null],
    [lot.category === "cars" ? "Body style" : "Type", kindLabel(lot.category, lot.kind) || CAT[lot.category]?.label],
    ["Kilometres", lot.odometer != null ? km(lot.odometer) : null],
    [lot.category === "aircraft" ? "Airframe hours" : "Hours", lot.hours != null ? `${lot.hours.toLocaleString("en-AU")} hours` : null],
    ["Transmission", lot.transmission], ["Fuel", lot.fuel], ["Engine", [lot.engine, lot.engine_cc ? `${lot.engine_cc.toLocaleString("en-AU")} cc` : null].filter(Boolean).join(" · ") || null],
    ["Drive", lot.drive], ["Colour", lot.colour], ["Seats", lot.seats], ["Sleeps", lot.berths], ["Length", lot.length_m ? `${lot.length_m} m` : null],
    ["GVM", lot.gvm_kg ? `${lot.gvm_kg.toLocaleString("en-AU")} kg` : null],
    ["Licence", lot.licence_class ? LICENCES.find((l) => l[0] === lot.licence_class)?.[1] || lot.licence_class : null],
    ["LAMS approved", lot.lams == null ? null : lot.lams ? "Yes" : "No"],
    ["Battery health", isElectrified(lot.fuel) && lot.ev_battery_soh != null ? `${lot.ev_battery_soh}%` : null],
    ["Registration", rego],
    ["Write-off", lot.write_off_status && lot.write_off_status !== "unknown" ? WRITE_OFF[lot.write_off_status] : null],
    ["Listing", `#${lot.id}`],
  ];
}

// A marketplace listing (migrations 44 to 52), laid out the way the reference site lays out a listing: the photos and the bid box,
// then the details, the seller's description, pick-up and shipping, payment, the seller and their feedback, and the
// questions the seller has answered. Identical for every visitor (cached at the edge); personal parts load in the browser.
export function MarketLotView({ bundle, fees, similar, history, partners = [], finance = {}, preview = false, sellerCard = null }: {
  bundle: LotBundle; fees: Fees; similar: Lot[]; history: Hist; partners?: Partner[]; finance?: FinanceSettings; preview?: boolean; sellerCard?: SellerCardData | null;
}) {
  const { lot, photos, questions, watchers, videos, corrections = [] } = bundle;
  const open = ["live", "scheduled", "referred", "offers"].includes(lot.status);
  const where = [lot.suburb, lot.state].filter(Boolean).join(", ");
  const isTruck = lot.category === "trucks";
  const parts = isPartsCategory(lot.category);
  // an asking price (migration 64): contacted, not bid on; it runs its days, and the seller takes it down once it's sold
  const asking = lot.method === "classified";
  const listed = asking ? listedAgo(lot.starts_at) : "";
  const price = asking ? Number(lot.asking_price ?? lot.start_price ?? 0) : lot.buy_now_price || Math.max(lot.current_bid || 0, lot.start_price || 0);
  const est = open && !parts ? listingEstimate(price, partners, finance) : null;
  const facts = details(lot).filter(([, v]) => v !== null && v !== undefined && v !== "");

  return (
    <>
      {!preview && <ViewBeacon lotId={lot.id} />}
      <div className="localnav"><div className="wrap">
        <span className="n">{lot.title}</span>
        <span style={{ display: "flex", gap: 18, alignItems: "center", fontSize: 14, flexShrink: 0 }}>
          <span className="muted hide-sm">#{lot.id}</span>
          <a className="pill" href="#bid" style={{ background: "var(--blue)", color: "#FFFFFF", height: 34 }}>{lot.status !== "live" ? "Details" : asking ? ASKING_WORDS.contactSeller : "Place bid"}</a>
        </span>
      </div></div>
      <div className="wrap mlot">
        {preview && <div className="notice bad" style={{ marginTop: 20 }}>Admin preview ({lot.status}). {lot.status === "draft" ? "Only admins can see this." : ""}</div>}
        <div className="mlot-head">
          {!preview && <nav aria-label="Breadcrumb" className="crumbs left" data-testid="crumbs">{lotCrumbs(lot).map(([name, href], i, all) => <span key={href}>{i === all.length - 1 ? <span>{name}</span> : <Link href={href}>{name}</Link>}{i < all.length - 1 && <span aria-hidden="true"> › </span>}</span>)}</nav>}
          <h1 className="mlot-title">{lot.title}</h1>
          {lot.subtitle && <p className="mlot-sub">{lot.subtitle}</p>}
          <div className="mlot-meta" data-testid="lot-meta">
            {where && <span>{where}</span>}
            {open && lot.ends_at && !asking && <span>Closes {closeLabel(lot.ends_at, lot.state)}</span>}
            {open && listed && <span data-testid="lot-listed">{listed}</span>}
            <span>{watchers} {watchers === 1 ? "watcher" : "watchers"}</span>
            <ShareButton title={lot.title} />
            {!preview && !parts && <CompareToggle id={lot.id} title={lot.title} />}
          </div>
        </div>
        {/* its YouTube video (migration 124) opens on YouTube here; the new website plays it in place */}
        <Gallery photos={photos} backdrop={lot.backdrop} type={lot.vehicle_type} videos={videos} externalVideo={lot.video_url || (youtubeId(lot.youtube) ? youtubeWatch(youtubeId(lot.youtube)!) : null)} title={lot.title} />

        <div className="lotgrid">
          <div className="lotmain">
            <div className="lotsec mlot-sec" data-testid="lot-details">
              <h2 className="mlot-h">Details</h2>
              <div className="mlot-facts">{facts.map(([k, v]) => <div key={k}><span className="muted">{k}</span><b>{String(v)}</b></div>)}</div>
              {isTruck && truckDetails(lot, where || null, "Where it is").length > 0 && (
                <div className="tspec" data-testid="truck-details">
                  {truckDetails(lot, where || null, "Where it is").map((g) => (
                    <div className="tspec-g" key={g.key} data-group={g.key}><h3>{g.title}</h3>
                      <div className="rows">{g.rows.map(([k, v]) => <div key={k}><span className="muted">{k}</span><b style={{ textAlign: "right" }}>{v}</b></div>)}</div></div>
                  ))}
                </div>
              )}
              {isTruck && truckFeatures(lot.features).length > 0 && <div className="tfeat" data-testid="truck-features">{truckFeatures(lot.features).map((f) => <span key={f}>{f}</span>)}</div>}
            </div>

            <div className="lotsec mlot-sec" data-testid="lot-description">
              <h2 className="mlot-h">Description</h2>
              {lot.take ? <p className="mlot-desc">{lot.take}</p> : <p className="muted">The seller hasn&apos;t added a description. Ask them below.</p>}
              {lot.owner_note && <p className="mlot-desc">{lot.owner_note}</p>}
              {lot.known_faults && <p className="mlot-desc"><b>Known faults:</b> {lot.known_faults}</p>}
              <span className="hint" style={{ margin: 0 }}>Written by the seller, who is responsible for it.</span>
            </div>

            {corrections.length > 0 && (
              <div className="lotsec mlot-sec" id="changes" data-testid="corrections">
                <h2 className="mlot-h">Changes to this listing</h2>
                <p className="muted" style={{ margin: 0 }}>{asking ? ASKING_WORDS.changes : "Everyone bidding on or watching it was told about each change."}</p>
                <div className="rows">{corrections.map((c, i) => <div key={i}><span className="muted">{c.label} · {new Date(c.created_at).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span><b style={{ textAlign: "right" }}><s style={{ color: "var(--muted)", fontWeight: 500 }}>{c.before}</s> → {c.after}</b></div>)}</div>
              </div>
            )}

            <div className="lotsec mlot-sec" id="shipping" data-testid="lot-shipping">
              <h2 className="mlot-h">Pick-up and shipping</h2>
              <ul className="mlot-list">{deliveryLines(lot).map((l) => <li key={l}>{l}</li>)}</ul>
              {!parts && lot.registration === "unregistered" && <span className="hint" style={{ margin: 0 }}>{LOT_WORDS.unregistered}</span>}
            </div>

            <div className="lotsec mlot-sec" id="payment" data-testid="lot-payment">
              <h2 className="mlot-h">Payment</h2>
              <ul className="mlot-list">{paymentLines(lot).map((l) => <li key={l}>{l}</li>)}</ul>
              <span className="muted" style={{ fontSize: 15 }}>{asking ? LOT_WORDS.noFeesAsking : LOT_WORDS.noFees} {lot.gst_status === "inc" ? LOT_WORDS.gstInc : ""}</span>
              <span className="hint" style={{ margin: 0 }} data-testid="lot-rights">{consumerRights("market", lot.seller_type)} <Link className="blue" href="/terms#m-rights" style={{ fontWeight: 700 }}>Your rights ›</Link></span>
            </div>

            {sellerCard && (
              <div className="lotsec mlot-sec" id="seller" data-testid="lot-seller">
                <h2 className="mlot-h">About the seller</h2>
                <SellerCard card={sellerCard} />
                {sellerCard.name && <FavouriteSeller name={sellerCard.name} hint />}
              </div>
            )}

            <div id="questions" className="lotsec mlot-sec">
              <h2 className="mlot-h">Questions and answers</h2>
              {questions.length === 0 && <p className="muted" style={{ margin: 0 }}>{asking ? QUESTION.noneAsking : QUESTION.none}</p>}
              {questions.map((q, i) => <div className="qa" key={i}><b>{q.question}</b><span>{q.answer}</span></div>)}
              <LotQuestions lotId={lot.id} open={open && !preview} market />
            </div>
            {!preview && <AdSlot spot="lot" />}
          </div>

          <aside className="bidcard" id="bid">
            {asking ? <AskingBox lot={lot} listed={listed} /> : <LotInteractive lot={lot} fees={fees} history={history} phone={env.phone} />}
            {open && !parts && (
              <div className="soft finbox" data-testid="lot-finance">
                <b style={{ fontSize: 17 }}>{FINANCE_BOX.title}</b>
                {est ? (
                  <>
                    <div className="figs">
                      <div className="fig"><span>{FINANCE_BOX.repayments}</span><b>{money(Math.round(est.weekly))}/wk*</b></div>
                      <div className="fig"><span>{FINANCE_BOX.comparisonFrom}</span><b>{est.comparison}% p.a.*</b></div>
                    </div>
                    <span className="hint">{FINANCE_BOX.note(est, !!lot.buy_now_price, asking)}</span>
                  </>
                ) : <span className="muted" style={{ fontSize: 15 }}>{FINANCE_BOX.none}</span>}
                <Link className="btn btn-dark" style={{ height: 46, fontSize: 15 }} href={`/finance?lot=${lot.id}`}>{FINANCE_BOX.compare}</Link>
                <Link className="btn btn-soft" style={{ height: 46, fontSize: 15, background: "#FFFFFF" }} href={`/insurance?lot=${lot.id}`}>{FINANCE_BOX.insurance}</Link>
              </div>
            )}
          </aside>
        </div>

        {similar.length > 0 && (
          <div className="mlot-similar">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16, flexWrap: "wrap", marginBottom: 24 }}>
              <h2 className="d3">More like this.</h2>
              <Link className="more" href={`/auctions?cat=${lot.category}`}>All {(CAT[lot.category]?.label || lot.category).toLowerCase()} ›</Link>
            </div>
            <div className="grid">{similar.map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />)}</div>
          </div>
        )}
      </div>
    </>
  );
}
