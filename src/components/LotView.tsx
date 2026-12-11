import Link from "next/link";
import { isMarketLot } from "@/lib/marketplace";
import { SellerCard } from "@/components/feedback/SellerCard";
import type { SellerCard as SellerCardData } from "@/lib/feedback";
import type { LotBundle } from "@/lib/cache";
import type { Disclosures, Fees, FinanceSettings, Lot, Partner } from "@/lib/types";
import { Gallery } from "@/components/Gallery";
import { ShareButton, ViewBeacon } from "@/components/LotBits";
import { LotInteractive, LotQuestions, LotDelivery } from "@/components/LotInteractive";
import { MechanicalInspection } from "@/components/Partners";
import { CompareToggle } from "@/components/Compare";
import { LotCard } from "@/components/LotCard";
import { Tick } from "@/components/CarArt";
import { gradeInfo } from "@/lib/grades";
import { dateTime, km, money } from "@/lib/format";
import { DamageMap } from "@/components/DamageMap";
import { ZONE_LABEL } from "@/lib/damage";
import { CAT, kindLabel, LICENCES, truckDetails, truckFeatures, truckSpecs } from "@/lib/vehicles";
import { mechanicFee, mechanicOn } from "@/lib/inspections";
import { photoUrl } from "@/lib/photos";
import { COMPARISON_WARNING, listingEstimate } from "@/lib/finance";
import { lotCrumbs } from "@/lib/seo";
import { priceBreakdown, lotFees } from "@/lib/fees";
import { env } from "@/lib/env";
import { LISTING_CHECKS, RUNS, RUNS_HINT, SELLER_TYPE, WRITE_OFF, consumerRights, isElectrified, warrantyLine } from "@/lib/listing";
import { NO_VIEWINGS, VIEW_BY_APPOINTMENT, checkIt, collectFrom, depotPlace, premiumLabel } from "@/lib/transport";
import { Viewings } from "@/components/Viewings";
import { Mechanic } from "@/components/Mechanic";
import { certLine } from "@/lib/transfer";
import { hasEstimate } from "@/lib/estimate";
import { REMOTE_REPORT, PHOTO_CHECK, warrantySign } from "@/lib/listing";
import { coolingOffSign } from "@/lib/afterAuction";
import { AdSlot } from "@/components/ads/AdSlot";

const LETTER = "ABCDE";
const yes = (v: unknown) => (v === true || v === "yes" ? "Yes" : v === false || v === "no" ? "No" : v ? String(v) : null);
type Hist = { amount: number; created_at: string; bidder_tag: string; bidder_mask?: string; is_auto: boolean }[];

// Registered (plate, state, expiry) or unregistered (sold without plates), like Grays.
const shortDate = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
function regoFacts(lot: Lot): [string, unknown][] {
  if (lot.registration === "unregistered") {
    return [["Registration", "Unregistered, sold without plates"], ["Previous registration", lot.rego_plate ? `${lot.rego_plate} (${lot.rego_state || lot.state})` : null]];
  }
  if (lot.registration === "registered" || lot.rego_plate) {
    return [["Registration", `Registered${lot.rego_plate ? ` · ${lot.rego_plate}` : ""} (${lot.rego_state || lot.state})`], ["Registration expiry", lot.rego_expiry ? shortDate(lot.rego_expiry) : null]];
  }
  return [["Registration", "Not supplied"]];
}
export const regoTag = (lot: Lot) => (lot.registration === "unregistered" ? "Unregistered" : lot.registration === "registered" ? `Registered ${lot.rego_state || lot.state || ""}`.trim() : null);

// The vehicle page. Identical for every visitor (so it can be cached at the edge);
// personal parts are in <LotInteractive> and <LotQuestions>, which load in the browser.
export function LotView({ bundle, fees, similar, history, partners = [], finance = {}, selling = {}, preview = false, sellerCard = null }: {
  bundle: LotBundle; fees: Fees; similar: Lot[]; history: Hist; partners?: Partner[]; finance?: FinanceSettings; selling?: Record<string, unknown>; preview?: boolean;
  sellerCard?: SellerCardData | null;
}) {
  const { lot, photos, flaws, questions, watchers, videos, consultant, corrections = [], sale = null, depot = null } = bundle;
  const g = gradeInfo(lot.visual_grade);
  const cats: [string, string | null, string][] = [["Paint & body", lot.grade_paint, "var(--tangerine)"], ["Interior", lot.grade_interior, "var(--sky)"], ["Tyres", lot.grade_tyres, "var(--berry)"]];
  const d: Disclosures = lot.disclosures || {};
  const facts: [string, unknown][] = [
    ["VIN", lot.vin],
    ...regoFacts(lot),
    ["Build date", lot.build_date],
    ["Compliance date", lot.compliance_date],
    ["Indicated odometer", lot.odometer != null ? km(lot.odometer) : null],
    ["Indicated hours", lot.hours != null ? `${lot.hours.toLocaleString("en-AU")} hours` : null],
    ["GVM", lot.gvm_kg ? `${lot.gvm_kg.toLocaleString("en-AU")} kg` : null],
    ["Licence class", lot.licence_class ? LICENCES.find((l) => l[0] === lot.licence_class)?.[1] || lot.licence_class : null],
    ["LAMS approved", lot.lams == null ? null : lot.lams ? "Yes" : "No"],
    ["Write-off status", WRITE_OFF[lot.write_off_status || "unknown"]],
    ["Starts and drives", lot.runs ? RUNS[lot.runs] : null],
    ["Seller", lot.seller_type ? SELLER_TYPE[lot.seller_type] : null],
    ["Statutory warranty", warrantyLine(lot.statutory_warranty)],
    ["Battery health", isElectrified(lot.fuel) && lot.ev_battery_soh != null ? `${lot.ev_battery_soh}% state of health` : null],
    ["Stolen check", lot.stolen_clear == null ? null : lot.stolen_clear ? "Not recorded as stolen" : "See note"],
    ["Keys", lot.keys],
    ["Service books", yes(lot.service_books)],
    ["GST", lot.gst_status === "inc" ? "Price includes GST" : "No GST on the hammer price (private sale)"],
  ];
  const declared: [string, unknown][] = [
    ["Accident damage", d.accident], ["Flood damage", d.flood], ["Hail damage", d.hail], ["Modifications", d.modifications],
    ["Previous use", d.previous_use], ["Unfixed safety recall", d.recalls],
    ["Warning lights", d.warning_lights], ["Starts and drives", d.starts_and_drives], [lot.odometer == null && lot.hours != null ? "Hour meter concerns" : "Odometer concerns", d.odometer_concerns],
    ["Finance owing", d.finance === "yes" ? "Yes. Paid out from the sale proceeds" : d.finance],
    ["Known faults", d.known_faults || lot.known_faults],
  ];
  const questionsOpen = ["live", "scheduled", "referred", "offers"].includes(lot.status);
  const isTruck = lot.category === "trucks";
  const vehicle = `${lot.title} (lot ${lot.id})`;
  const atEstimate = !lot.buy_now_price && hasEstimate(lot) && !lot.bid_count;
  const price = lot.buy_now_price || (atEstimate ? Number(lot.estimate_low) : Math.max(lot.current_bid || 0, lot.start_price || 0));
  const allIn = price ? priceBreakdown(price, lotFees(fees, lot)).total : 0;
  const est = ["live", "scheduled", "offers", "referred"].includes(lot.status) ? listingEstimate(allIn, partners, finance) : null;
  const inspector = partners.find((p) => p.kind === "inspection" && p.accepts_leads) || null;
  // book an inspection, two ways: inspect it yourself (a viewing, where the owner hosts them) or our mobile mechanic
  const mechOn = mechanicOn(selling as { mechanic?: unknown }), mechFee = mechanicFee(selling as { mechanic_fee?: unknown });
  const inspectOpen = ["live", "scheduled"].includes(lot.status) && (lot.live_state || "waiting") === "waiting";
  const hasInsurers = partners.some((p) => p.kind === "insurance");
  const hasWarranty = partners.some((p) => p.kind === "warranty");
  const transporter = partners.find((p) => p.kind === "transport" && p.accepts_leads) || null;
  const checked = LISTING_CHECKS.filter(([k]) => (lot.verified || []).includes(k));
  const fl = lotFees(fees, lot);
  const place = depotPlace(lot);
  // Tyrebiter: the truck stays where it is kept, buyers view it there by appointment and collect it there.
  const atSeller = collectFrom(lot) === "seller";
  const auctionAt = sale?.mode === "live" && sale.starts_at ? sale.starts_at : lot.ends_at;
  // one of our weekly auctions (migration 40): a timed auction with a closing time
  const weeklySale = !!sale && sale.mode !== "live" && !!sale.closes_at;

  return (
    <>
      {!preview && <ViewBeacon lotId={lot.id} />}
      <div className="localnav"><div className="wrap">
        <span className="n">{lot.title}</span>
        <span style={{ display: "flex", gap: 18, alignItems: "center", fontSize: 14, flexShrink: 0 }}>
          <span className="muted hide-sm">Lot {lot.id}</span>
          <a className="pill" href="#bid" style={{ background: "var(--blue)", color: "#FFFFFF", height: 34 }}>{lot.status === "live" ? "Place bid" : "Details"}</a>
        </span>
      </div></div>
      <div className="wrap">
        {preview && <div className="notice bad" style={{ marginTop: 20 }}>Admin preview ({lot.status}). {lot.status === "draft" ? "Only admins can see this." : ""}</div>}
        <div className="center" style={{ gap: 14, paddingTop: "clamp(32px,5vw,56px)" }}>
          {!preview && <nav aria-label="Breadcrumb" className="crumbs" data-testid="crumbs">{lotCrumbs(lot).map(([name, href], i, all) => <span key={href}>{i === all.length - 1 ? <span>{name}</span> : <Link href={href}>{name}</Link>}{i < all.length - 1 && <span aria-hidden="true"> › </span>}</span>)}</nav>}
          <span className="eyebrow" style={{ color: "var(--urgent)" }}>Lot {lot.id}{place ? ` · ${atSeller ? "Kept in" : "Collect from"} ${place}` : ""}{regoTag(lot) ? ` · ${regoTag(lot)}` : ""}</span>
          {sale && sale.mode === "live" && lot.live_state
            ? <Link className="tag live-tag" href={`/live/${sale.slug}`} data-testid="lot-sale">{lot.live_state === "open" ? "Up now in the live auction ›" : lot.live_state === "waiting" ? `Live auction: ${sale.title}, ${dateTime(sale.starts_at)} ›` : `Offered in the live auction: ${sale.title} ›`}</Link>
            : sale && weeklySale ? <Link className="tag" href={`/sales/${sale.slug}`} style={{ background: "var(--sun)" }} data-testid="lot-sale">{sale.title} ›</Link>
            : sale && <Link className="tag" href={`/sales/${sale.slug}`} style={{ background: "var(--panel)" }} data-testid="lot-sale">Part of the {sale.title} ›</Link>}
          {lot.method === "tender" && <span className="tag" style={{ background: "var(--lilac)" }} data-testid="lot-tender">Sold by tender</span>}
          <h1 className="d2" style={{ fontSize: "clamp(44px,7vw,96px)" }}>{lot.short_title || lot.title}.</h1>
          {lot.subtitle && <p className="lede">{lot.subtitle}</p>}
          <div className="stat-row"><span>{watchers} watching</span><span>{(lot.views || 0).toLocaleString("en-AU")} {lot.views === 1 ? "view" : "views"}</span><ShareButton title={lot.title} />{!preview && <CompareToggle id={lot.id} title={lot.title} />}</div>
          {lot.inspected_at && <a className="tag inspected" href="#inspected" data-testid="lot-inspected">Inspected by a mechanic</a>}
          {sellerCard && isMarketLot(lot) && <SellerCard card={sellerCard} />}
        </div>
        <Gallery photos={photos} backdrop={lot.backdrop} type={lot.vehicle_type} videos={videos} externalVideo={lot.video_url} title={lot.title} />

        <div className="lotgrid">
          <div className="lotmain">
            {(lot.take || lot.owner_note) && (
              <div className="lotsec">
                <h2 className="d3">Overview.</h2>
                {lot.take && <p className="lead">{lot.take}</p>}
                {lot.owner_note && (
                  <div className="quote"><span style={{ width: 56, height: 56, borderRadius: 28, background: "var(--mint)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 800 }}>“</span>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}><span className="muted" style={{ fontWeight: 700 }}>Seller&apos;s comments</span><p style={{ fontSize: 19, lineHeight: 1.5, fontWeight: 500 }}>{lot.owner_note}</p></div></div>
                )}
              </div>
            )}

            <div className="lotsec">
              <h2 className="d3">Vehicle details.</h2>
              <div className="facts">
                {facts.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => <div className="fact" key={k}><span className="k">{k}</span><span className="v">{String(v)}</span></div>)}
              </div>
              {lot.runs && <p className="hint" style={{ margin: 0 }}>{RUNS_HINT[lot.runs]}</p>}
              {isElectrified(lot.fuel) && lot.ev_battery_soh != null && lot.ev_battery_report && <p className="hint" style={{ margin: 0 }}>Battery health from an independent test. <a className="blue" href={lot.ev_battery_report} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700 }}>Battery certificate ›</a></p>}
              <p className="hint">VIN, registration and PPSR are checked by Tyrebiter against the official records before listing. Odometer and hours readings are from the seller&apos;s photo of the dash or meter; whether they show the true distance can’t be verified. Registration rules differ by state: <Link className="blue" href="/terms#t-states" style={{ fontWeight: 700 }}>rego and plates ›</Link></p>
            </div>

            <div className="lotsec" style={{ gap: 28 }}>
              <h2 className="d3">Condition report.</h2>
              <div style={{ display: "flex", gap: 14, alignItems: "flex-start", padding: "18px 20px", borderRadius: 20, background: "var(--panel)" }}>
                <span style={{ width: 28, height: 28, borderRadius: 14, background: "var(--sun)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800 }}>i</span>
                <span style={{ fontSize: 15, lineHeight: 1.55 }} data-testid="report-basis"><b>A guide only.</b> {REMOTE_REPORT} It isn&apos;t a mechanical or roadworthy inspection and may not show every fault. {lot.inspected_at ? "A mechanic's inspection report is below." : mechOn ? (atSeller && lot.in_person_viewing ? "Before you bid, inspect it yourself by appointment or book our mobile mechanic." : "Before you bid, you can book our mobile mechanic.") : atSeller ? (lot.in_person_viewing ? "View it by appointment before you bid, and bring a mechanic if you like." : "Ask us anything before you bid.") : "You can order a mechanical inspection from our partner before you bid."} If it&apos;s materially different from this listing (wrong year, VIN or transmission, an undisclosed write-off or finance, or major damage not shown), you can make a claim. <Link className="blue" href="/terms#t-claims" style={{ fontWeight: 700 }}>Claims ›</Link></span>
              </div>
              {lot.inspected_at && (
                <div className="inspected-box" id="inspected" data-testid="inspected-box">
                  <span className="tick" style={{ background: "var(--mint)" }}><Tick /></span>
                  <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <b style={{ fontSize: 18 }}>Inspected by a mechanic{lot.inspected_by ? ` (${lot.inspected_by})` : ""} on {shortDate(lot.inspected_at)}.</b>
                    {lot.inspection_summary && <span style={{ fontSize: 15, lineHeight: 1.55, whiteSpace: "pre-line" }}>{lot.inspection_summary}</span>}
                    <span style={{ fontSize: 15 }}><a className="blue" href={`/api/lots/${lot.id}/inspection-report`} style={{ fontWeight: 700 }} rel="nofollow">Read the full report ›</a> <span className="muted">(sign in to read it)</span></span>
                    <span className="hint" style={{ margin: 0 }}>Done before listing, at the seller&apos;s request. It shows the vehicle&apos;s condition on that day; things can change, so you can still order your own.</span>
                  </span>
                </div>
              )}
              {lot.visual_grade && (
                <div className="gradebox">
                  <div className="orb"><span style={{ fontWeight: 700 }}>Visual grade</span><b>{lot.visual_grade}</b><span style={{ fontWeight: 700 }}>{g[1]}</span></div>
                  <div className="bars">
                    <p style={{ fontSize: 15, lineHeight: 1.5 }}><b>{g[0]} · {g[1]}.</b> {g[2]}</p>
                    {cats.map(([label, grade, colour]) => grade && (
                      <div className="bar" key={label}><span>{label}</span><span className="tr"><i style={{ width: `${(5 - LETTER.indexOf(grade)) * 20}%`, background: colour }} /></span><span style={{ textAlign: "right" }}>{grade}</span></div>
                    ))}
                    {lot.tyre_tread && <span className="hint">Tyre tread: {lot.tyre_tread}</span>}
                    <span className="hint">Graded on visible condition only. Mechanical condition isn&apos;t graded. <Link className="blue" href="/help#h-grade" style={{ fontWeight: 700 }}>Grading ›</Link></span>
                  </div>
                </div>
              )}
              {flaws.length > 0 && (
                <>
                  <h3 style={{ fontSize: 22, fontWeight: 800 }}>Damage and wear.</h3>
                  <DamageMap flaws={flaws} category={lot.category} />
                  <div className="flaws">
                    {flaws.map((f, i) => (
                      <div key={f.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <div className="ph" style={{ padding: 0, overflow: "hidden" }}>{f.photo_path ? <img src={photoUrl(f.photo_path)} alt={f.title} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ padding: 14 }}>Close-up photo</span>}</div>
                        <b>{flaws.some((x) => x.zone) && <span className="dmap-num">{i + 1}</span>}{f.title}</b>{f.zone && <span className="hint" style={{ margin: 0 }}>{ZONE_LABEL[f.zone]}</span>}{f.note && <span className="muted">{f.note}</span>}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {isTruck && (
              <div className="lotsec" id="specs" style={{ gap: 14 }} data-testid="truck-details">
                <h2 className="d3" style={{ fontSize: 40 }}>Specifications.</h2>
                <div className="tspec">
                  {truckDetails(lot, place ? (atSeller ? place : `Our depot in ${place}`) : null, atSeller ? "Where it's kept" : "Collect from").map((g) => (
                    <div className="tspec-g" key={g.key} data-group={g.key}>
                      <h3>{g.title}</h3>
                      <div className="rows">{g.rows.map(([k, v]) => <div key={k}><span className="muted">{k}</span><b style={{ textAlign: "right" }}>{v}</b></div>)}</div>
                    </div>
                  ))}
                </div>
                {truckFeatures(lot.features).length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <b style={{ fontSize: 17 }}>Fitted.</b>
                    <div className="tfeat" data-testid="truck-features">{truckFeatures(lot.features).map((f) => <span key={f}>{f}</span>)}</div>
                  </div>
                )}
              </div>
            )}
            <div className={isTruck ? "" : "two"}>
              {!isTruck && <div><h2 className="d3" style={{ fontSize: 40, marginBottom: 12 }}>Specifications.</h2>
                <div className="rows">
                  {([["Year", lot.year], ["Make", lot.make], ["Model", [lot.model, lot.variant].filter(Boolean).join(" ")], ["Type", kindLabel(lot.category, lot.kind) || CAT[lot.category]?.label], ["Body", lot.body], ["Engine", [lot.engine, lot.engine_cc ? `${lot.engine_cc.toLocaleString("en-AU")} cc` : null].filter(Boolean).join(" · ")], ["Transmission", lot.transmission], ["Fuel", lot.fuel], ["Drive", lot.drive], ...truckSpecs(lot),
                    ["Odometer", lot.odometer != null ? km(lot.odometer) : null], ["Hours", lot.hours != null ? `${lot.hours.toLocaleString("en-AU")} hrs` : null], ["Sleeps", lot.berths], ["Length", lot.length_m ? `${lot.length_m} m` : null], ["Exterior colour", lot.colour], ["Seats", lot.seats], ["Keys", lot.keys], [atSeller ? "Where it's kept" : "Collect from", place ? (atSeller ? place : `Our depot in ${place}`) : null], ["Lot", lot.id]] as [string, unknown][])
                    .filter(([, v]) => v !== null && v !== "" && v !== undefined).map(([k, v]) => <div key={k}><span className="muted">{k}</span><b>{String(v)}</b></div>)}
                </div>
              </div>}
              <div><h2 className="d3" style={{ fontSize: 40, marginBottom: 12 }}>Checks.</h2>
                {([
                  ["PPSR search", lot.ppsr_checked_at ? `Searched ${new Date(lot.ppsr_checked_at).toLocaleDateString("en-AU")}${lot.ppsr_cert_no ? `, certificate ${lot.ppsr_cert_no}` : ""}. ${lot.ppsr_clear === false ? lot.ppsr_note || "Finance recorded: paid out from the sale proceeds" : "No finance or write-off recorded"}` : lot.ppsr_clear == null ? "Pending" : lot.ppsr_clear ? "No finance owing or write-off recorded at listing" : lot.ppsr_note || "See note", true],
                  ["Seller identity", "ID and proof of ownership verified", true],
                  ...(lot.inspected_at ? [["Mechanical inspection", `By ${lot.inspected_by || "a mechanic"} on ${shortDate(lot.inspected_at)}, before listing`, true] as [string, string, boolean]] : []),
                  ...(checked.length ? [["Checked by us, from the seller's photos, video and records", `${checked.map(([, , label]) => label).join(" · ")}${lot.verified_at ? `. ${new Date(lot.verified_at).toLocaleDateString("en-AU")}` : ""}`, true] as [string, string, boolean]] : []),
                  ["Photos and video", photos.some((ph) => ph.credit) ? `${PHOTO_CHECK} Some are credited supplied photos.` : PHOTO_CHECK, false],
                  lot.odometer != null ? ["Odometer", "From the seller's photo of the dash. True distance can't be verified", false] : lot.hours != null ? ["Hours", "From the seller's photo of the meter. True hours can't be verified", false] : null,
                  ["Service history", lot.service_history || "As declared by the seller", false],
                  ["Roadworthy / safety certificate", certLine(lot), !!lot.roadworthy_issued_on],
                ] as ([string, string, boolean] | null)[]).filter((r): r is [string, string, boolean] => r != null).map(([k, v, ours]) => (
                  <div className="check" key={k}><span className="tick" style={{ background: ours ? "var(--mint)" : "var(--sun)" }}>{ours ? <Tick /> : <b style={{ fontSize: 14 }}>i</b>}</span><span style={{ display: "flex", flexDirection: "column" }}><b>{k}</b><span className="muted" style={{ fontSize: 14 }}>{v}</span></span></div>
                ))}
                <p className="hint" style={{ marginTop: 12 }}>Green: checked by Tyrebiter. Yellow: from the seller (their photos, video and written declarations), passed on as they gave it. We list it without visiting it. <Link className="blue" href="/listing-promise" style={{ fontWeight: 700 }}>How we check listings ›</Link></p>
              </div>
            </div>

            {declared.some(([, v]) => v) && (
              <div className="lotsec" style={{ gap: 14 }}>
                <h2 className="d3" style={{ fontSize: 40 }}>Seller declarations.</h2>
                <p className="muted">Made in writing by the seller, who is responsible for their accuracy.</p>
                <div className="rows">{declared.filter(([, v]) => v).map(([k, v]) => <div key={k}><span className="muted">{k}</span><b style={{ textAlign: "right" }}>{String(v)}</b></div>)}</div>
              </div>
            )}

            {corrections.length > 0 && (
              <div className="lotsec" id="changes" style={{ gap: 14 }} data-testid="corrections">
                <h2 className="d3" style={{ fontSize: 40 }}>Changes to this listing.</h2>
                <p className="muted">We corrected these after the listing went live. Everyone who had bid on or was watching it was told, and bidding stayed open for at least 24 hours after each change.</p>
                <div className="rows">{corrections.map((c, i) => <div key={i}><span className="muted">{c.label} · {new Date(c.created_at).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span><b style={{ textAlign: "right" }}><s style={{ color: "var(--muted)", fontWeight: 500 }}>{c.before}</s> → {c.after}</b></div>)}</div>
              </div>
            )}

            {["live", "scheduled", "offers", "referred"].includes(lot.status) && (
              <div className="lotsec" id="check-it" style={{ gap: 14 }} data-testid="check-it">
                <h2 className="d3" style={{ fontSize: 40 }}>How to check it.</h2>
                <p className="muted" style={{ margin: 0 }}>{atSeller ? (lot.in_person_viewing ? VIEW_BY_APPOINTMENT : "The owner can't host viewings for this one, so the listing is how you see it.") : <>{NO_VIEWINGS} The seller&apos;s name and address stay private.</>}</p>
                <div className="checkit">
                  {checkIt(lot, { mechanic: mechOn }).map(([t, d], i) => (
                    <div key={t} className="checkit-row"><span className="checkit-n" aria-hidden="true">{i + 1}</span><span style={{ display: "flex", flexDirection: "column", gap: 2 }}><b>{t}</b><span className="muted" style={{ fontSize: 15, lineHeight: 1.5 }}>{d}</span></span></div>
                  ))}
                </div>
                {!preview && (atSeller || mechOn) && (
                  <div className="insp" id="inspect" data-testid="inspect-options">
                    <h3 style={{ fontSize: 22, fontWeight: 800, margin: "6px 0 0" }}>Book an inspection.</h3>
                    <span className="muted" style={{ fontSize: 15, marginTop: -6 }}>{atSeller && mechOn ? "Two ways to see it before the auction: go yourself, or send our mechanic." : "See it before the auction."}</span>
                    <div className="insp-grid">
                      {atSeller && <Viewings lotId={lot.id} title={lot.title} suburb={lot.suburb || ""} state={lot.state || ""} inPerson={!!lot.in_person_viewing} auctionAt={auctionAt} open={inspectOpen} />}
                      {mechOn && <Mechanic lotId={lot.id} title={lot.title} state={lot.state || ""} auctionAt={auctionAt} open={inspectOpen} fee={mechFee} />}
                    </div>
                  </div>
                )}
                {!preview && !mechOn && <MechanicalInspection lotId={lot.id} partner={inspector} vehicle={vehicle} consultantPhone={consultant?.phone || env.phone} consultantName={consultant?.name || null} open={questionsOpen} />}
              </div>
            )}

            <div className="lotsec" id="inspection" style={{ gap: 14 }}>
              <h2 className="d3" style={{ fontSize: 40 }}>{atSeller ? "Viewing & collection." : "Pickup & collection."}</h2>
              <div className="rows" data-testid="collection-rows">
                {atSeller ? (
                  <>
                    <div><span className="muted">Viewing</span><b style={{ textAlign: "right" }}>{lot.in_person_viewing ? "By appointment, where it's kept. Looking and listening only: no road test" : "The owner can't host viewings for this one"}</b></div>
                    <div><span className="muted">Before collection</span><b style={{ textAlign: "right" }}>{lot.registration === "unregistered" ? "Payment in full" : "Payment in full; we lodge the seller's notice of disposal for them"}</b></div>
                    <div><span className="muted">Collect from</span><b style={{ textAlign: "right" }}>{place ? `The seller, in ${place}` : "The seller"}{lot.registration === "unregistered" ? <span className="muted" style={{ display: "block", fontWeight: 500, fontSize: 14 }}>Sold without plates: it leaves on a carrier, float or trailer, or under a permit</span> : null}</b></div>
                    {lot.registration === "unregistered" && lot.plates_note ? <div><span className="muted">Why it has no plates</span><b style={{ textAlign: "right" }} data-testid="plates-note">{lot.plates_note}</b></div> : null}
                    <div><span className="muted">Address</span><b style={{ textAlign: "right" }}>Sent with your confirmed viewing or collection time</b></div>
                    <div><span className="muted">Getting it home</span><b style={{ textAlign: "right" }}>Yours to arrange: drive it (with the licence class for its GVM) or use a carrier. Nothing for transport is in our premium</b></div>
                  </>
                ) : (
                  <>
                  <div><span className="muted">Viewings and test drives</span><b style={{ textAlign: "right" }}>None: buyers never go to the seller&apos;s place</b></div>
                  <div><span className="muted">Before collection</span><b style={{ textAlign: "right" }}>{lot.registration === "unregistered" ? "Payment in full, then the certificate of sale in your name" : "Payment in full, then the registration transferred to you"}</b></div>
                  <div><span className="muted">Collect from</span><b style={{ textAlign: "right" }}>{place ? `${depot?.name ? `${depot.name}, ` : "Our depot, "}${place}` : "Our depot"}{depot?.hours ? <span className="muted" style={{ display: "block", fontWeight: 500, fontSize: 14 }}>Open {depot.hours}</span> : null}{lot.registration === "unregistered" ? <span className="muted" style={{ display: "block", fontWeight: 500, fontSize: 14 }}>By carrier, trailer or permit</span> : null}</b></div>
                  <div><span className="muted">Getting it there</span><b style={{ textAlign: "right" }}>Once it&apos;s paid for, our transport partner picks it up from the seller and takes it to the depot{Number(fl.transport) > 0 ? <>. The {money(Number(fl.transport))} transport is in the buyer&apos;s premium</> : ""}</b></div>
                  <div><span className="muted">Address</span><b style={{ textAlign: "right" }}>The depot&apos;s address comes with your confirmed collection time</b></div>
                  </>
                )}
                {warrantyLine(lot.statutory_warranty) && <div><span className="muted">Statutory warranty</span><b style={{ textAlign: "right" }} data-testid="lot-warranty-line">{warrantyLine(lot.statutory_warranty)}</b></div>}
                <div><span className="muted">Your rights</span><span style={{ textAlign: "left", fontSize: 15, lineHeight: 1.5, display: "flex", flexDirection: "column", gap: 6, maxWidth: 620 }} data-testid="lot-rights">
                  {lot.method === "tender" ? <span><b>Tender:</b> {consumerRights(isMarketLot(lot) ? "market" : "outright", lot.seller_type)}</span> : <span>{consumerRights(isMarketLot(lot) ? "market" : "auction", lot.seller_type)}</span>}
                  {lot.buy_now_price && <span><b>Buy Now:</b> {consumerRights(isMarketLot(lot) ? "market" : "outright", lot.seller_type)}</span>}
                  <Link className="blue" href="/terms#t-asis" style={{ fontWeight: 700 }}>Your consumer rights ›</Link></span></div>
              </div>
              {["live", "sold"].includes(lot.status) && <LotDelivery lotId={lot.id} partner={transporter} vehicle={vehicle} />}
            </div>

            <div id="questions" className="lotsec" style={{ gap: 14 }}>
              <h2 className="d3" style={{ fontSize: 40 }}>Questions.</h2>
              {questions.length === 0 && <p className="muted">No public questions yet.</p>}
              {questions.map((q, i) => <div className="qa" key={i}><b>Q. {q.question}</b><span>A. {q.answer}</span></div>)}
              <LotQuestions lotId={lot.id} open={questionsOpen && !preview} market={isMarketLot(lot)} />
            </div>
            {/* the truck page's ad spot: under the listing, in the main column, well away from the bid box */}
            {!preview && <AdSlot spot="lot" />}
          </div>

          <aside className="bidcard" id="bid">
            <LotInteractive lot={lot} fees={fees} history={history} phone={env.phone} sale={sale} relist={bundle.relist ?? null} />
            {["live", "scheduled"].includes(lot.status) && (
              <div className="noticebar" data-testid="auction-notice">
                {warrantySign(lot.statutory_warranty) && <b style={{ fontSize: 16 }} data-testid="warranty-sign">{warrantySign(lot.statutory_warranty)}</b>}
                {coolingOffSign(lot.state) && <b style={{ fontSize: 16 }} data-testid="cooling-sign">{coolingOffSign(lot.state)}</b>}
                <span data-testid="premium-statement">{premiumLabel(fl)}{Number(fl.admin_fee) > 0 ? ` and a ${money(Number(fl.admin_fee))} admin fee` : ""}, plus GST, applies to this sale: the all-in amounts include {Number(fl.admin_fee) > 0 ? "them" : "it"}.</span>
                {weeklySale
                  ? <span data-testid="auction-rules">Sold in our weekly online auction, under the hammer, by Tyrebiter as agent for the owner{sale?.auctioneer ? <>. Auctioneer: <b data-testid="auctioneer">{sale.auctioneer}</b></> : ""}. Only registered, verified bidders can bid. <Link className="blue" href="/terms#t-weekly" style={{ fontWeight: 700 }}>Auction rules ›</Link></span>
                  : <span data-testid="auction-rules">Sold in a live auction, under the hammer, by Tyrebiter as agent for the owner. Only registered, verified bidders can bid. <Link className="blue" href="/terms#t-live" style={{ fontWeight: 700 }}>Auction rules ›</Link></span>}
              </div>
            )}
            {["live", "scheduled", "offers", "referred"].includes(lot.status) && (
              <div className="soft finbox">
                <b style={{ fontSize: 17 }}>Finance &amp; insurance.</b>
                {est ? (
                  <>
                    <div className="figs">
                      <div className="fig"><span>Est. repayments</span><b>{money(Math.round(est.weekly))}/wk*</b></div>
                      <div className="fig"><span>Comparison rate from</span><b>{est.comparison}% p.a.*</b></div>
                    </div>
                    <span className="hint">*Estimate only, not an offer of credit. {money(est.amount)} (the all-in price at the {lot.buy_now_price ? "Buy Now price" : atEstimate ? "low end of the estimate" : "current bid"}) over {Math.round(est.months / 12)} years at {est.rate}% p.a., the lowest advertised rate from the lenders we compare. Comparison rate based on {est.basis}. {COMPARISON_WARNING}</span>
                  </>
                ) : <span className="muted" style={{ fontSize: 15 }}>Work out repayments and compare lenders before you bid.</span>}
                <Link className="btn btn-dark" style={{ height: 46, fontSize: 15 }} href={`/finance?lot=${lot.id}`}>Compare finance</Link>
                <div className="sep" />
                <span className="muted" style={{ fontSize: 15 }}>Arrange cover before you collect.</span>
                <Link className="btn btn-soft" style={{ height: 46, fontSize: 15, background: "#FFFFFF" }} href={`/insurance?lot=${lot.id}`}>{hasInsurers ? "Compare insurance" : "Insurance options"}</Link>
                {hasWarranty && <Link className="btn btn-soft" style={{ height: 46, fontSize: 15, background: "#FFFFFF" }} href={`/warranty?lot=${lot.id}`} data-testid="lot-warranty">Warranty &amp; roadside</Link>}
              </div>
            )}
            {consultant && (
              <div className="soft consult">
                <div className="who">
                  <span className="face" aria-hidden="true">{consultant.photo_path ? <img src={photoUrl(consultant.photo_path)} alt="" /> : consultant.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
                  <span style={{ display: "flex", flexDirection: "column" }}><b style={{ fontSize: 17 }}>{consultant.name}</b><span className="muted" style={{ fontSize: 14 }}>{consultant.title}</span></span>
                </div>
                <span className="muted" style={{ fontSize: 15 }}>Questions about it, or a mechanical inspection? Call your consultant: we check with the seller and come back to you.</span>
                <div className="acts">
                  {consultant.phone && <a className="btn btn-dark" href={`tel:${consultant.phone.replace(/\s/g, "")}`}>Call {consultant.phone}</a>}
                  {consultant.email && <a className="btn btn-soft" style={{ background: "#FFFFFF" }} href={`mailto:${consultant.email}?subject=${encodeURIComponent(`Lot ${lot.id}: ${lot.title}`)}`}>Email</a>}
                </div>
              </div>
            )}
          </aside>
        </div>

        {similar.length > 0 && (
          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16, flexWrap: "wrap", marginBottom: 32 }}>
              <h2 className="d3">Similar vehicles.</h2>
              <Link className="more" href={`/auctions?cat=${lot.category}`}>All {(CAT[lot.category]?.label || lot.category).toLowerCase()} ›</Link>
            </div>
            <div className="grid">{similar.map((l) => <LotCard key={l.id} lot={l} cover={l.cover_path || undefined} fees={fees} />)}</div>
          </section>
        )}
      </div>
    </>
  );
}
