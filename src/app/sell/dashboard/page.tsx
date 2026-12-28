import Link from "next/link";
import { MY_STATUS, MY_STATUS_ASKING, MY_WORDS, saleFrom } from "@/lib/sellWords";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import type { Lot } from "@/lib/types";
import { money, dateLong, dateTime } from "@/lib/format";
import { env } from "@/lib/env";
import { SellerDecision } from "./SellerDecision";
import { SellerVideos } from "./SellerVideos";
import { BlurName } from "@/components/BidPanel";
import { VIDEO_OPEN_STATUSES } from "@/lib/videos";
import { rulesFor, isVessel, vesselFor } from "@/lib/transfer";
import { SellerReserve } from "./SellerReserve";
import { DeleteDraft } from "./DeleteDraft";
import { SellerRelist } from "./SellerRelist";
import { SellerAfter, type SellerAfterView } from "./SellerAfter";
import { relistSellerLine } from "@/lib/relist";
import { sellerHandoverLine, sellerTransportLine, type SellerCollection, type SellerTransport } from "@/lib/transport";
import { SellerAppointment, type SellerAppointmentView } from "./SellerAppointment";
import { getSettingsCached } from "@/lib/cache";
import { auctionFormat } from "@/lib/auctionFormat";
import { sellCategories, sellNoun } from "@/lib/vehicles";
import { EndListing, MarketSale, MarketRelist, type SaleView } from "./MarketSale";
import { SalePrice } from "./SalePrice";
import { ListingPlanPicker } from "@/components/seller/ListingPlanPicker";
import { SellerQuestions, type SellerQuestion } from "@/components/seller/SellerQuestions";
import { FeedbackBox, type SaleFeedbackView } from "@/components/feedback/FeedbackBox";
import { planPickerProps } from "@/lib/listingPlanProps";
import { classifiedDays, planName, renewDays, renewWindowDays, runLine } from "@/lib/listingPlans";
import { isMarketplace, MARKET_RELIST_LINE, type SellingSettings } from "@/lib/marketplace";
import { EDIT_WORDS, editState } from "@/lib/listItem";
import { SOLD_BY_OFFER } from "@/lib/buyWords";
import { askingText } from "@/lib/priceWays";

export const metadata: Metadata = { title: "Your seller dashboard", robots: { index: false } };
export const dynamic = "force-dynamic";

const STATUS: Record<string, [string, string]> = {
  draft: ["Getting ready", "var(--panel)"], scheduled: ["Scheduled", "var(--sky)"], live: ["At auction", "var(--mint)"],
  referred: ["Decision needed", "var(--sun)"], offers: ["Taking offers", "var(--sun)"], sold: ["Sold", "var(--lime)"],
  passed: ["Passed in", "var(--panel)"], cancelled: ["Withdrawn", "var(--panel)"],
};

type Offer = { id: string; amount: number; status: string; created_at: string };
type Coll = SellerCollection;
type Payout = { id: string; lot_id: number; status: string; net_amount: number; hold_reason: string | null; paid_at: string | null; kind?: string };
type Bid = { amount: number; created_at: string; bidder_mask: string; is_auto: boolean };
type Video = { id: string; lot_id: number; title: string; status: string; review_note: string | null; created_at: string };
type Transfer = { registration: string; rego_state: string | null; status: string; buyer_choice: string | null; seller_done_at: string | null; seller_reference: string | null };
// Grouped like a seller portal: Pending, Active, Referred, Sold, Unsold.
const TABS: [string, string, string[]][] = [["pending", "Pending", ["draft", "scheduled"]], ["active", "Active", ["live"]], ["referred", "Referred", ["referred", "offers"]], ["sold", "Sold", ["sold"]], ["unsold", "Unsold", ["passed", "cancelled"]]];
const HAS_BIDS = ["live", "referred", "offers", "sold", "passed"];

// The seller's own view: live bids, watchers, decisions, collection and payout.
export default async function SellerDashboard({ searchParams }: { searchParams: Promise<{ tab?: string; fee?: string; session?: string }> }) {
  const { supabase, user, profile } = await getSession();
  if (!user) redirect("/signin?next=/sell/dashboard");
  const siteSettings = await getSettingsCached();
  const noun = sellNoun(sellCategories(siteSettings.selling));
  const format = auctionFormat(siteSettings.auction as Parameters<typeof auctionFormat>[0]);
  // the marketplace (migration 44): the owner sells, the buyer pays them, they pay us to list
  const market = isMarketplace(siteSettings.selling as SellingSettings);
  const { data: rows } = await supabase.from("lots").select("*").eq("seller_id", user.id).order("created_at", { ascending: false }).limit(50);
  // sale prices are a store's (migration 67): the seller's store, on show (store_live())
  const { data: myStore } = market ? await supabase.from("stores").select("status, approval, paid_until").eq("owner_id", user.id).maybeSingle() : { data: null };
  const storeLive = !!myStore && myStore.status === "active" && myStore.approval === "approved" && !!myStore.paid_until && Date.parse(myStore.paid_until) > Date.now();
  // a relist the seller said no to isn't a listing of theirs any more: the vehicle that didn't sell says so instead; and
  // a draft they deleted (cancelled before it ever went live) is gone from their list
  const all = ((rows || []) as Lot[]).filter((l) => !(l.status === "cancelled" && (l.relisted_from || !l.starts_at)));
  // a vehicle that didn't sell goes into the next live auction (migration 25): its relist, that auction, or the seller's no
  const relistOf = (id: number) => all.find((x) => x.relisted_from === id && x.status !== "cancelled") || null;
  const saleIds = [...new Set(all.filter((l) => l.relisted_from && l.sale_id).map((l) => Number(l.sale_id)))];
  const { data: saleRows } = saleIds.length ? await supabase.from("sales").select("id, title, starts_at").in("id", saleIds) : { data: [] };
  const saleOf = (l: Lot | null) => (l?.sale_id ? ((saleRows || []) as { id: number; title: string; starts_at: string | null }[]).find((x) => Number(x.id) === Number(l.sale_id)) || null : null);
  const unsoldIds = all.filter((l) => ["passed", "cancelled"].includes(l.status)).map((l) => l.id);
  const { data: noes } = unsoldIds.length ? await supabase.from("seller_decisions").select("lot_id").eq("action", "decline_relist").in("lot_id", unsoldIds) : { data: [] };
  const saidNo = (id: number) => ((noes || []) as { lot_id: number }[]).some((d) => Number(d.lot_id) === id);
  const count = (st: string[]) => all.filter((l) => st.includes(l.status)).length;
  const { tab: asked, session: feeSession } = await searchParams;
  const tab = TABS.find(([k]) => k === asked)?.[0] || (count(["referred", "offers"]) ? "referred" : count(["live"]) ? "active" : count(["sold"]) ? "sold" : count(["draft", "scheduled"]) ? "pending" : "active");
  const lots = all.filter((l) => TABS.find(([k]) => k === tab)![2].includes(l.status));
  // the marketplace: the seller's listing fees (their tax invoices)
  const { data: feeRows } = market ? await supabase.from("listing_fees").select("id, lot_id, kind, status, plan").eq("seller_id", user.id) : { data: [] };
  // one tax invoice per payment (a listing promoted later, or moved to a higher price band, has two)
  const feesOf = (id: number) => ((feeRows || []) as { id: number; lot_id: number; kind: string; status: string; plan: { raised?: unknown } | null }[])
    .filter((f) => Number(f.lot_id) === id && f.kind === "fee");
  const { data: payouts } = await supabase.from("seller_payouts").select("id, lot_id, status, net_amount, hold_reason, paid_at, kind").eq("seller_id", user.id);
  const { data: vids } = lots.length ? await supabase.from("lot_videos").select("id, lot_id, title, status, review_note, created_at").in("lot_id", lots.map((l) => l.id)).neq("status", "removed").order("created_at") : { data: [] };
  const extra = await Promise.all(lots.map(async (l) => {
    const [offers, coll, watchers, bids, tr, pk, af, ap] = await Promise.all([
      ["referred", "offers"].includes(l.status) ? supabase.rpc("seller_lot_offers", { p_lot: l.id }) : Promise.resolve({ data: [] }),
      l.status === "sold" ? supabase.rpc("seller_lot_collection", { p_lot: l.id }) : Promise.resolve({ data: [] }),
      supabase.rpc("lot_watchers", { p_lot: l.id }),
      HAS_BIDS.includes(l.status) && l.bid_count > 0 ? supabase.rpc("seller_lot_bids", { p_lot: l.id }) : Promise.resolve({ data: [] }),
      l.status === "sold" ? supabase.rpc("seller_lot_transfer", { p_lot: l.id }) : Promise.resolve({ data: [] }),
      l.status === "sold" ? supabase.rpc("seller_lot_transport", { p_lot: l.id }) : Promise.resolve({ data: [] }),
      // selling it after the auction, where its state allows it (migration 26)
      l.status === "passed" ? supabase.rpc("seller_lot_after", { p_lot: l.id }) : Promise.resolve({ data: null }),
      // the seller's appointment of us on Form 9 (migration 39): its term, their signed copy, giving notice
      l.status !== "cancelled" && !market ? supabase.rpc("seller_lot_appointment", { p_lot: l.id }) : Promise.resolve({ data: null }),
    ]);
    // the marketplace: the sale (who bought it, paid or not) and the listing fee
    const [mkSale, mkFee, mkPlan] = market ? await Promise.all([
      l.status === "sold" ? supabase.rpc("seller_lot_sale", { p_lot: l.id }) : Promise.resolve({ data: null }),
      ["draft", "scheduled"].includes(l.status) ? supabase.rpc("listing_fee_ok", { p_lot: l.id }) : Promise.resolve({ data: true }),
      // how it runs and how it's shown (migration 47): chosen and paid for before it goes live, promoted while it's live
      ["draft", "scheduled", "live"].includes(l.status) ? planPickerProps(l.id, siteSettings.selling, profile) : Promise.resolve(null),
    ]) : [{ data: null }, { data: true }, null];
    // feedback both ways (migration 48): once the buyer has paid, or after a sale that fell through
    const { data: fb } = market && ["sold", "passed"].includes(l.status) ? await supabase.rpc("seller_lot_feedback", { p_lot: l.id }) : { data: null };
    const fbv = fb as { invoice: string; view: SaleFeedbackView } | null;
    // a listing that came down (migration 64): its seller marked it sold or took it down, or our team did
    const { data: endedBy } = market && l.status === "cancelled" ? await supabase.rpc("seller_lot_ended", { p_lot: l.id }) : { data: null };
    const mk = { sale: (mkSale.data || null) as SaleView | null, feePaid: mkFee.data !== false, plan: mkPlan, feedback: fbv?.view ? { invoice: fbv.invoice, view: fbv.view } : null,
      ended: (endedBy || null) as "sold" | "taken" | "staff" | "package" | null };
    return { mk, offers: (offers.data || []) as Offer[], coll: ((coll.data || []) as Coll[])[0] || null, watchers: Number(watchers.data || 0), bids: (bids.data || []) as Bid[], videos: ((vids || []) as Video[]).filter((v) => v.lot_id === l.id), transfer: ((tr.data || []) as Transfer[])[0] || null, pickup: ((pk.data || []) as SellerTransport[])[0] || null, after: (af.data || null) as SellerAfterView | null, appointment: (ap.data || null) as SellerAppointmentView | null };
  }));
  const payoutFor = (id: number) => ((payouts || []) as Payout[]).find((p) => p.lot_id === id && p.kind !== "forfeit");
  // A buyer who didn't pay forfeits their deposit or a cancellation fee; the seller gets half (seller agreement, section 9).
  const forfeitsFor = (id: number) => ((payouts || []) as Payout[]).filter((p) => p.lot_id === id && p.kind === "forfeit");
  // questions buyers asked, answered by the seller (migration 51)
  const { data: qs } = market ? await supabase.rpc("seller_questions") : { data: null };
  const questions = (qs || []) as SellerQuestion[];

  return (
    <div className="wrap" style={{ maxWidth: 980, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 24 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>{MY_WORDS.eyebrow}</span>
      <h1 className="d2">{market ? MY_WORDS.title : `Your ${noun}s.`}</h1>
      {market && (questions.length > 0 || all.some((l) => l.status === "live")) && <SellerQuestions questions={questions} />}
      {all.length > 0 && (
        <nav className="seg" aria-label="Your listings" style={{ alignSelf: "flex-start" }}>
          {TABS.map(([k, label, st]) => <Link key={k} href={`/sell/dashboard?tab=${k}`} className={k === tab ? "on" : ""} aria-current={k === tab ? "page" : undefined} data-testid={`tab-${k}`}>{label} ({count(st)})</Link>)}
        </nav>
      )}
      {all.length > 0 && lots.length === 0 && <div className="empty"><b>{MY_WORDS.noneInTab(TABS.find(([k]) => k === tab)![1])}</b></div>}
      {all.length === 0 && (market
        ? <div className="empty"><b style={{ fontSize: 22 }}>{MY_WORDS.empty}</b><span className="muted">{MY_WORDS.emptyLine}</span><Link className="btn btn-blue" href="/sell/new">{MY_WORDS.emptyGo}</Link></div>
        : <div className="empty"><b style={{ fontSize: 22 }}>Nothing listed yet.</b><span className="muted">Request a free appraisal and we&apos;ll send you a link to set up your listing.</span><Link className="btn btn-blue" href="/sell">Sell a {noun}</Link></div>)}
      {lots.map((l, i) => {
        const { mk, offers, coll, watchers, bids, videos, transfer, pickup, after, appointment } = extra[i];
        const rules = rulesFor(transfer?.rego_state || l.rego_state || l.state);
        // A boat's registration is the state's marine authority's, not its road one, so the seller's part is
        // lodged there instead. null (a state we haven't settled) falls back to the consultant doing it.
        const vessel = isVessel(l.category) ? vesselFor(transfer?.rego_state || l.rego_state || l.state) : null;
        const authority = vessel ? vessel.authority : rules.authority;
        const p = payoutFor(l.id);
        // an asking price (migration 64): its price instead of bids, taken down by its seller, renewed when it runs its time
        const asking = market && l.method === "classified";
        const [label, colour] = (asking && MY_STATUS_ASKING[l.status]) || (market ? MY_STATUS : STATUS)[l.status] || [l.status, "var(--panel)"];
        const pending = offers.filter((o) => o.status === "pending");
        return (
          <div className="soft" key={l.id} style={{ background: "#FFFFFF", border: "1px solid var(--line)", gap: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
              <Link href={`/lot/${l.id}`} style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-0.02em" }}>{l.title}</Link>
              <span className="tag" style={{ background: colour }}>{label}</span>
            </div>
            {asking ? (
              <div className="facts" data-testid={`asking-facts-${l.id}`}>
                <div className="fact"><span className="k">{MY_WORDS.asking}</span><span className="v">{askingText(l)}</span></div>
                <div className="fact"><span className="k">Watching</span><span className="v">{watchers}</span></div>
                <div className="fact"><span className="k">Views</span><span className="v">{(l.views || 0).toLocaleString("en-AU")}</span></div>
                <div className="fact"><span className="k">{l.status === "live" ? MY_WORDS.runsUntil : MY_WORDS.endedOn}</span><span className="v">{dateTime(l.status === "cancelled" ? l.withdrawn_at || l.ends_at : l.ends_at)}</span></div>
              </div>
            ) : (
            <div className="facts">
              <div className="fact"><span className="k">{l.status === "sold" ? (market && !l.sold_price ? SOLD_BY_OFFER.title : "Sold for") : l.bid_count || !market ? "Current bid" : "Starting price"}</span><span className="v">{market && l.status === "sold" && !l.sold_price ? SOLD_BY_OFFER.card : money(l.status === "sold" ? l.sold_price : l.bid_count || !market ? l.current_bid : l.start_price)}</span></div>
              <div className="fact"><span className="k">Bids</span><span className="v">{l.bid_count}</span></div>
              <div className="fact"><span className="k">Watching</span><span className="v">{watchers}</span></div>
              <div className="fact"><span className="k">Views</span><span className="v">{(l.views || 0).toLocaleString("en-AU")}</span></div>
              <div className="fact"><span className="k">{l.status === "live" ? (l.live_state === "waiting" ? "Offered about" : l.live_state === "open" ? "Selling" : "Ends") : "Reserve"}</span><span className="v">{l.status === "live" ? (l.live_state === "open" ? "Now" : dateTime(l.ends_at)) : l.has_reserve ? (l.reserve_met ? "Met" : "Not met") : "None"}</span></div>
            </div>
            )}

            {market && feesOf(l.id).map((f, k) => <a key={f.id} className="blue" style={{ fontSize: 14, fontWeight: 700 }} href={`/api/listing-fee/${f.id}`} target="_blank" rel="noreferrer" data-testid={`fee-invoice-${l.id}${k ? `-${k}` : ""}`}>{MY_WORDS.feeInvoice(f.plan?.raised === true, k > 0, f.status === "refunded")}</a>)}
            {appointment && <SellerAppointment lotId={l.id} view={appointment} canEnd={["draft", "scheduled", "live", "passed"].includes(l.status)} />}
            {["live", "scheduled"].includes(l.status) && l.has_reserve && <SellerReserve lotId={l.id} currentBid={Number(l.current_bid) || 0} bidCount={l.bid_count} upNow={l.live_state === "open"} market={market} />}
            {asking && l.status === "passed" && (() => {
              const again = relistOf(l.id);
              const window = renewWindowDays(siteSettings.selling as Parameters<typeof renewWindowDays>[0]);
              const inTime = !!l.ends_at && Date.parse(l.ends_at) > Date.now() - window * 86_400_000;
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="asking-ended">
                  {again ? <span>{MY_WORDS.listedAgain[0]}<Link className="blue" href={again.status === "draft" ? "/sell/dashboard?tab=pending" : `/lot/${again.id}`}>{MY_WORDS.listedAgain[1]}</Link>{MY_WORDS.listedAgain[2]}</span>
                    : <>
                        <span className="muted">{inTime ? MY_WORDS.ended(window, renewDays(siteSettings.selling as Parameters<typeof renewDays>[0])) : MY_WORDS.endedLate}</span>
                        <MarketRelist lotId={l.id} renew={inTime} />
                      </>}
                </div>
              );
            })()}
            {market && l.status === "cancelled" && mk.ended && <span className="muted" data-testid={`ended-by-${l.id}`}>{mk.ended === "sold" ? MY_WORDS.endedSold : mk.ended === "taken" ? MY_WORDS.endedTaken : mk.ended === "package" ? MY_WORDS.endedPackage : MY_WORDS.endedStaff}</span>}
            {market && !asking && l.status === "passed" && (() => {
              const again = relistOf(l.id);
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="passed-next">
                  <span className="muted">{l.bid_count ? MY_WORDS.passedBids(Number(l.current_bid)) : MY_WORDS.passedNone} {again ? "" : MARKET_RELIST_LINE}</span>
                  {again ? <span>{MY_WORDS.listedAgain[0]}<Link className="blue" href={again.status === "draft" ? "/sell/dashboard?tab=pending" : `/lot/${again.id}`}>{MY_WORDS.listedAgain[1]}</Link>{MY_WORDS.listedAgain[2]}</span> : <MarketRelist lotId={l.id} />}
                </div>
              );
            })()}
            {!market && l.status === "passed" && (() => {
              const again = relistOf(l.id);
              return (
                <span className="muted" data-testid="passed-next">{l.not_offered ? "The auction finished before it was offered: nothing was sold." : l.bid_count ? `Passed in at ${money(l.current_bid)}, below your reserve: nothing was sold.` : "Nobody bid this time: nothing was sold."}{" "}
                  {again && again.status === "draft" ? <>It&apos;s going into the next auction: see <Link className="blue" href="/sell/dashboard?tab=pending">Pending</Link>.</>
                    : again ? <>It&apos;s back at auction: <Link className="blue" href={`/lot/${again.id}`}>see the listing</Link>.</>
                    : saidNo(l.id) ? "You asked us not to offer it again. It stays yours."
                    : "We'll call you about offering it at a later auction, with or without a lower reserve."}</span>
              );
            })()}
            {l.status === "passed" && after && (after.open || after.offer?.status === "cooling_off") && <SellerAfter lotId={l.id} view={after} />}
            {l.status === "sold" && l.sold_via === "after_auction" && <span className="muted" data-testid="sold-after">Sold after the auction, at the price you agreed.</span>}
            {market && l.status === "draft" && (
              <div className="soft" style={{ gap: 10 }} data-testid="draft-finish">
                <b>{mk.feePaid ? MY_WORDS.draftPaid : MY_WORDS.draftNew}</b>
                <span className="muted">{mk.feePaid ? MY_WORDS.draftPaidLine : MY_WORDS.draftNewLine}</span>
                <span style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <Link className="btn btn-blue" style={{ height: 44 }} href={`/sell/new?id=${l.id}&step=${mk.feePaid ? "confirm" : "details"}`}>{mk.feePaid ? MY_WORDS.checkAndList : MY_WORDS.finish}</Link>
                  {!mk.feePaid && <DeleteDraft lotId={l.id} />}
                </span>
              </div>
            )}
            {market && l.status === "scheduled" && mk.plan && (
              mk.feePaid
                ? <details data-testid="fee-paid">
                    <summary style={{ cursor: "pointer" }}><span className="muted">{MY_WORDS.paidFor(planName(mk.plan.current), asking ? MY_WORDS.listedFor(classifiedDays(siteSettings.selling as Parameters<typeof classifiedDays>[0])) : runLine(l.run_days, l.end_hour))}</span> <span className="blue" style={{ fontWeight: 700 }}>{MY_WORDS.change}</span></summary>
                    <div style={{ marginTop: 12 }}><ListingPlanPicker {...mk.plan} session={feeSession} /></div>
                  </details>
                : <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="fee-due">
                    <b>{l.relisted_from ? MY_WORDS.relisting : MY_WORDS.oneStep}</b>
                    <span>{MY_WORDS.oneStepLine}</span>
                    <ListingPlanPicker {...mk.plan} session={feeSession} />
                  </div>
            )}
            {market && l.status === "live" && (editState(l) === "open"
              ? <Link className="btn btn-soft" style={{ alignSelf: "flex-start", height: 44 }} href={`/sell/new?id=${l.id}&step=details`} data-testid={`edit-${l.id}`}>{MY_WORDS.edit}</Link>
              : editState(l) === "bids" || editState(l) === "sold" ? <span className="muted" data-testid={`edit-locked-${l.id}`}>{EDIT_WORDS[editState(l) === "sold" ? "edit_sold" : "edit_bids"]}</span> : null)}
            {asking && l.status === "live" && l.price_type !== "poa" && (storeLive || l.was_price != null) && <SalePrice lotId={l.id} price={Number(l.asking_price ?? l.start_price)} was={l.was_price ?? null} endsAt={l.sale_ends_at ?? null} from={saleFrom(l)} />}
            {asking && l.status === "live" && <span className="muted" data-testid={`enquiries-${l.id}`}>{MY_WORDS.enquiriesNote}</span>}
            {market && l.status === "live" && (asking || !l.bid_count) && <EndListing lotId={l.id} asking={asking} />}
            {market && l.status === "live" && mk.plan && (
              <details data-testid="promote">
                <summary style={{ cursor: "pointer" }}><span className="muted">{planName(mk.plan.current)}.</span> <span className="blue" style={{ fontWeight: 700 }}>{MY_WORDS.promote}</span></summary>
                <div style={{ marginTop: 12 }}><ListingPlanPicker {...mk.plan} session={feeSession} /></div>
              </details>
            )}
            {!market && l.status === "draft" && l.relisted_from ? (
              <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="relist-plan">
                <b>Going back into auction.</b>
                <span>It didn&apos;t sell last time, so {relistSellerLine(saleOf(l)?.starts_at, format).replace(/^We're/, "we're")} Your consultant will call you to agree the reserve: you can lower it. We&apos;ll check your papers, run a fresh PPSR search and set a fresh estimate before it&apos;s listed, and text you when it goes live.</span>
                <span className="hint" style={{ margin: 0 }}>Don&apos;t want it offered again? Tell us before it&apos;s listed: there&apos;s no fee, and it stays yours.</span>
                <SellerRelist lotId={l.id} />
              </div>
            ) : !market && l.status === "draft" && <span className="muted">We&apos;re checking your papers and preparing the listing. We&apos;ll text you when it goes live.</span>}
            {bids.length > 0 && (
              <details open={l.status === "live"}>
                <summary style={{ cursor: "pointer", fontWeight: 700 }}>Bids ({bids.length})</summary>
                <div className="bidlist" style={{ marginTop: 8 }}>
                  {bids.slice(0, 50).map((b, k) => (
                    <div key={k}><span><BlurName mask={b.bidder_mask} />{b.is_auto ? <span className="muted" style={{ fontSize: 13 }}> · auto</span> : null}</span><b>{money(b.amount)}</b><span className="muted" style={{ textAlign: "right", fontSize: 14 }}>{dateTime(b.created_at)}</span></div>
                  ))}
                </div>
                <span className="hint">{market ? MY_WORDS.bidsHint : "Bidder names are hidden. Every bidder has verified their mobile and their ID."}</span>
              </details>
            )}
            {forfeitsFor(l.id).map((fp) => <span key={fp.id} className="notice">A buyer didn&apos;t pay. You get half of what they forfeited: <b>{money(fp.net_amount, true)}</b>, {fp.status === "paid" ? `paid ${dateLong(fp.paid_at)}` : "being paid now"}. <a className="blue" href={`/api/payouts/${fp.id}/pdf`} style={{ fontWeight: 700 }}>Statement</a></span>)}
            {(VIDEO_OPEN_STATUSES.includes(l.status) || videos.length > 0) && <SellerVideos lotId={l.id} videos={videos} canAdd={VIDEO_OPEN_STATUSES.includes(l.status)} />}
            {l.status === "referred" && (
              <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <b>{MY_WORDS.referred(Number(l.current_bid), l.decision_by)}</b>
                <span>{market ? MY_WORDS.referredLine : "If you accept, it's sold and we take payment from the buyer now. If you decline (or don't answer in time), we open offers."}</span>
                <SellerDecision lotId={l.id} kind="referral" amount={l.current_bid} market={market} />
              </div>
            )}
            {l.status === "offers" && (
              <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <b>{MY_WORDS.offers(l.decision_by)}</b>
                {pending.length === 0 && <span className="muted">{market ? MY_WORDS.noOffers : "No offers yet. We'll text you as each one arrives."}</span>}
                {pending.map((o) => <SellerDecision key={o.id} lotId={l.id} kind="offer" offerId={o.id} amount={o.amount} when={o.created_at} market={market} />)}
              </div>
            )}
            {market && l.status === "sold" && mk.sale && <MarketSale sale={mk.sale} />}
            {market && mk.feedback && <FeedbackBox invoiceId={mk.feedback.invoice} view={mk.feedback.view} other="the buyer" />}
            {!market && l.status === "sold" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {!transfer && !coll && <span>We&apos;re taking payment from the buyer. We&apos;ll text you once it&apos;s paid.</span>}
                {transfer && transfer.status !== "complete" && (
                  <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="seller-transfer">
                    <b>Paid in full. Transfer of ownership: nothing for you to do.</b>
                    {/* Since migration 32 we lodge the seller's side ourselves, as their agent under the signed
                        consignment authority. The seller is told what we did, never asked to do it. */}
                    {transfer.registration === "registered" && transfer.buyer_choice === "unregistered" ? (
                      <span>The buyer is taking it unregistered, so we&apos;re cancelling the registration with {authority} for you (you may get a refund for the unused registration).{vessel ? "" : " Keep the plates."}</span>
                    ) : transfer.registration === "registered" ? (
                      transfer.seller_done_at ? (<>
                        <span><b>Done.</b> We&apos;ve lodged the notice of disposal for you with {authority}, so the {l.title} is no longer your responsibility for tolls, fines or renewals.{transfer.seller_reference ? ` Reference ${transfer.seller_reference}.` : ""}</span>
                        <span className="muted">The buyer puts it into their own name from here. That part is between them and {authority}, and nothing about it comes back to you.</span>
                      </>) : (
                        <span>We&apos;re lodging the notice of disposal with {authority} for you now, using the details on your agreement. We&apos;ll text you the moment it&apos;s done.</span>
                      )
                    ) : (
                      <span>It&apos;s sold unregistered, so there&apos;s nothing to lodge at all. The buyer&apos;s certificate of sale is the record of ownership.</span>
                    )}
                    <span className="hint">{l.collect_from === "depot" ? "The buyer never gets your name or address: they collect it from our depot." : "Next, the buyer books a time to collect it from you. We agree it with you first, and tell you who's coming."}</span>
                  </div>
                )}
                {pickup && (
                  <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="seller-pickup">
                    <b>{pickup.status === "to_book" || pickup.status === "booked" ? "The pickup." : "Picked up."}</b>
                    <span>{sellerTransportLine(pickup)}</span>
                    {(pickup.status === "to_book" || pickup.status === "booked") && <span className="hint">Keep it as it was listed, with all the keys. Never hand it to anyone else or take money from anyone: the buyer has paid us. If someone contacts you about it, tell us.</span>}
                  </div>
                )}
                {transfer?.status === "complete" && !pickup && !coll && <span>Ownership transferred.</span>}
                {l.collect_from !== "depot" && coll && coll.status !== "collected" && sellerHandoverLine(coll) && (
                  <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="seller-handover">
                    <b>{coll.status === "confirmed" ? "The handover." : "Collection."}</b>
                    <span>{sellerHandoverLine(coll)}</span>
                    {coll.status === "confirmed" && coll.seller_token && <a className="btn btn-dark" style={{ alignSelf: "flex-start", height: 44 }} href={`/handover/${coll.seller_token}`} data-testid="seller-handover-link">Open the handover page</a>}
                    <span className="hint">Keep it as it was listed, with all the keys. Never hand it to anyone else or take money from anyone: the buyer has paid us. If someone contacts you about it, tell us.</span>
                  </div>
                )}
                {coll?.status === "collected" && <span className="notice ok">{l.collect_from === "depot" ? "The buyer collected it from our depot" : `Handed over${coll.collector ? ` to ${coll.collector}` : ""}`} on {dateLong(coll.collected_at)}.</span>}
                {p && (
                  <span>Payout: <b>{money(p.net_amount, true)}</b> · {p.status === "paid" ? `paid ${dateLong(p.paid_at)}` : p.status === "ready" ? "being paid now" : p.status === "on_hold" ? `on hold (${p.hold_reason})` : "once the buyer has collected it and their claim window has closed"}
                    {" "}· <a className="blue" href={`/api/payouts/${p.id}/pdf`} style={{ fontWeight: 700 }}>Settlement statement</a></span>
                )}
              </div>
            )}
          </div>
        );
      })}
      {all.length > 0 && <p className="hint"><a className="blue" href="/api/seller/report" data-testid="seller-report">{market ? MY_WORDS.report : `Download a report of all your ${noun}s (CSV) ›`}</a></p>}
      <p className="hint">Questions? Call {env.phone}. <Link className="blue" href="/seller-agreement">{market ? "Read the seller terms ›" : "Read the Seller Agency Agreement ›"}</Link></p>
    </div>
  );
}
