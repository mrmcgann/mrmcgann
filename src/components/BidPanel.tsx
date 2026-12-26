"use client";
import { isMarketLot, MARKET_RESERVE_NOTE } from "@/lib/marketplace";
import { closeLabel } from "@/lib/listingPlans";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { DepositSummary, Fees, Lot } from "@/lib/types";
import { payMode, depositFor, priceBreakdown, lotFees } from "@/lib/fees";
import { agentIncrement, bidIncrement, dateLong, dateTime, money } from "@/lib/format";
import { whenBrisbane } from "@/lib/auctionFormat";
import { useAuctionFormat, useSellCategories, useWeeklyLine } from "@/components/SiteSettings";
import { sellNoun } from "@/lib/vehicles";
import { Countdown } from "@/components/Countdown";
import { WatchButton } from "@/components/WatchButton";
import { Modal } from "@/components/Modal";
import { BidConfirm, payNoteFor } from "@/components/BidConfirm";
import { premiumLabel, feesLine } from "@/lib/transport";
import { DepositNeed, DepositShort } from "@/components/deposit/DepositNeed";
import { buyNowPayLine, termsChangesLine } from "@/lib/deposits";
import { consumerRights } from "@/lib/listing";
import { ESTIMATE_NOTE, RESERVE_NOTE as AGENT_RESERVE_NOTE, allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { relistBackLine } from "@/lib/relist";
import { deliveryLines, paymentLines } from "@/lib/listItem";
import { BID_WORDS, CLOSED_WORDS, OFFER, SEE_PURCHASE, bidHelp, bidLeading, bidOutbid, reserveOpen, soldLine } from "@/lib/buyWords";

type Live = Pick<Lot, "status" | "current_bid" | "bid_count" | "ends_at" | "reserve_met" | "reserve_near" | "leader_id" | "decision_by" | "winner_id" | "sold_price" | "sold_via" | "buy_now_price" | "live_state">;
export type LotSale = { slug: string; title: string; mode?: string; starts_at?: string | null; live_status?: string; closes_at?: string | null; weekly?: boolean; auctioneer?: string | null } | null;
/** a vehicle that didn't sell, once it's back in an auction */
export type LotRelist = { id: number; sale: { slug: string; title: string; starts_at?: string | null } | null } | null;
type Hist = { amount: number; created_at: string; bidder_tag: string; bidder_mask?: string; is_auto: boolean }[];

const STEP_NAMES: Record<number, string> = { 2: "Your details", 3: "Verify mobile", 4: "Bidding deposit (refundable)", 5: "Verify your ID" };
// step 4 in the card-hold mode (migration 40)
const STEP_NAMES_HOLD: Record<number, string> = { ...STEP_NAMES, 4: "Add a credit or debit card" };
// the marketplace (migration 50): authenticated by a top-up
const STEP_NAMES_MARKET: Record<number, string> = { ...STEP_NAMES, 4: "Get authenticated: top up your balance with $10 or more" };
const stepNames = (f: Fees) => (payMode(f) === "direct" ? STEP_NAMES_MARKET : payMode(f) === "hold" ? STEP_NAMES_HOLD : STEP_NAMES);
const pick = (x: Partial<Live>): Partial<Live> => {
  const o: Partial<Live> = {};
  for (const k of ["status", "current_bid", "bid_count", "ends_at", "reserve_met", "reserve_near", "leader_id", "decision_by", "winner_id", "sold_price", "sold_via", "buy_now_price", "live_state"] as const) {
    if (x[k] !== undefined) (o as Record<string, unknown>)[k] = x[k];
  }
  return o;
};

// Live price, bidding, Buy Now and offers for one vehicle.
// Updates arrive by Supabase Realtime Broadcast (one message fanned out to every
// viewer). If Realtime isn't connected, it polls an edge-cached endpoint instead,
// faster in the final two minutes. Nothing here reloads the page on each bid.
export function BidPanel(props: {
  lot: Lot; fees: Fees; userId: string | null; missing: number[]; cardLabel: string | null; termsCurrent: boolean; deposit?: DepositSummary | null;
  myMax: number | null; watched: boolean; invoiceId: string | null; lastOffer: { amount: number; status: string } | null;
  isSeller: boolean; history: Hist; suspended?: boolean; sale?: LotSale; relist?: LotRelist;
}) {
  const { lot, userId, missing, cardLabel } = props;
  const fees = useMemo(() => lotFees(props.fees, lot), [props.fees, lot]);
  const router = useRouter();
  const [live, setLive] = useState<Live>(lot);
  const [skew, setSkew] = useState(0); // server clock minus this device's clock
  const [rt, setRt] = useState(false);
  const [myMax, setMyMax] = useState(props.myMax);
  const [leaderIsMe, setLeaderIsMe] = useState(!!props.userId && lot.leader_id === props.userId);
  const minNext = live.bid_count === 0 ? Math.max(lot.start_price, live.current_bid) : live.current_bid + (isMarketLot(lot) ? bidIncrement : agentIncrement)(live.current_bid);
  const [amount, setAmount] = useState(String(minNext));
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [short, setShort] = useState<{ need: number; have: number; amount: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [gate, setGate] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [ack, setAck] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [history, setHistory] = useState<Hist>(props.history);
  const lastCount = useRef(lot.bid_count);
  const lastStatus = useRef(lot.status);

  const apply = useCallback((next: Partial<Live> & { server_time?: string }) => {
    if (next.server_time) setSkew(new Date(next.server_time).getTime() - Date.now());
    setLive((prev) => {
      const merged = { ...prev, ...pick(next) };
      // never go backwards if an older cached response arrives after a newer broadcast
      if (Number(next.bid_count ?? prev.bid_count) < prev.bid_count && merged.status === prev.status) return prev;
      return merged;
    });
    if (next.leader_id !== undefined && props.userId) setLeaderIsMe(next.leader_id === props.userId);
  }, [props.userId]);

  const sync = useCallback(async () => {
    try {
      const r = await fetch(`/api/lots/${lot.id}/live`, { cache: "no-store" });
      if (r.ok) apply(await r.json());
    } catch { /* offline for a moment: keep what we have */ }
  }, [lot.id, apply]);

  // Realtime subscription + first sync
  useEffect(() => {
    const db = supabaseBrowser();
    const ch = db.channel(`lot:${lot.id}`, { config: { private: false } })
      .on("broadcast", { event: "lot" }, ({ payload }: { payload: Partial<Live> }) => apply(payload))
      .subscribe((status: string) => {
        setRt(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") void sync();
      });
    void sync();
    const onVis = () => { if (document.visibilityState === "visible") void sync(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); db.removeChannel(ch); };
  }, [lot.id, apply, sync]);

  // Polling fallback (and a slow safety re-sync when Realtime is up)
  const endsMs = live.ends_at ? new Date(live.ends_at).getTime() - skew : 0;
  useEffect(() => {
    const leftMs = endsMs - Date.now();
    const every = rt ? 30_000 : leftMs < 120_000 ? 2_000 : 5_000;
    const t = setInterval(() => { if (document.visibilityState === "visible") void sync(); }, every);
    return () => clearInterval(t);
  }, [rt, endsMs, sync]);

  // Refresh the bid history when the bid count changes (edge-cached, debounced)
  useEffect(() => {
    if (live.bid_count === lastCount.current) return;
    lastCount.current = live.bid_count;
    const t = setTimeout(async () => {
      try { const r = await fetch(`/api/lots/${lot.id}/history`); if (r.ok) setHistory(await r.json()); } catch {}
    }, 600);
    return () => clearTimeout(t);
  }, [live.bid_count, lot.id]);

  // When the auction itself changes state (closed, sold, referred), reload the page once.
  useEffect(() => {
    if (live.status !== lastStatus.current) { lastStatus.current = live.status; router.refresh(); }
  }, [live.status, router]);

  // Keep the suggested amount at or above the minimum as bids come in
  useEffect(() => {
    setAmount((a) => (Number(String(a).replace(/[^0-9]/g, "")) < minNext ? String(minNext) : a));
  }, [minNext]);

  const endsAtAdjusted = live.ends_at ? new Date(endsMs).toISOString() : null;
  // a vehicle waiting its turn in a live auction only has an estimated time, so it never shows as closed early
  const waiting = live.live_state === "waiting";
  const upNow = live.live_state === "open" && live.status === "live";
  const ended = live.status !== "live" || (!waiting && live.ends_at ? endsMs <= Date.now() : false);
  const liveSale = props.sale && props.sale.mode === "live" && live.live_state ? props.sale : null;
  const format = useAuctionFormat();
  const noun = sellNoun(useSellCategories());
  const weeklyLine = useWeeklyLine();
  // a weekly auction (migration 40): bidding opens when the auction does (Monday 11am), so until then there's no form
  const weekly = props.sale && props.sale.mode !== "live" && props.sale.closes_at ? props.sale : null;
  // a marketplace listing is its own timed auction, closing when its seller chose (migration 47): like the weekly
  // auction, a bid can be withdrawn until it closes, and the close is told on the vehicle's own clock
  const ownClose = isMarketLot(lot) && lot.method !== "tender" && !live.live_state;
  const untilClose = !!weekly || ownClose;
  // the reserve still to meet: a maximum goes in in full below it, or at it (migration 152)
  const reserve = ownClose && reserveOpen({ has_reserve: lot.has_reserve, reserve_met: live.reserve_met });
  const opensMs = lot.starts_at ? new Date(lot.starts_at).getTime() - skew : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!opensMs || opensMs <= Date.now()) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(opensMs - Date.now() + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [opensMs]);
  const notOpen = !!opensMs && opensMs > now;
  const extendLine = liveSale ? "When the auctioneer offers it, each bid resets the countdown so everyone can answer." : "Bids in the last 10 minutes add 10 minutes.";
  const leading = leaderIsMe;
  const typed = Number(String(amount).replace(/[^0-9]/g, "")) || 0;
  const preview = useMemo(() => priceBreakdown(typed || minNext, fees), [typed, minNext, fees]);
  const payNote = payNoteFor(preview, cardLabel);

  function needsSetup() {
    if (!userId) { router.push(`/join?next=/lot/${lot.id}`); return true; }
    if (props.suspended) { setMsg({ kind: "bad", text: "Your account can't bid at the moment. Call us if you think that's a mistake." }); return true; }
    if (missing.length) { setGate(true); return true; }
    if (!props.termsCurrent) { setTermsOpen(true); return true; }
    return false;
  }

  function review(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setShort(null);
    if (needsSetup()) return;
    if (props.isSeller) { setMsg({ kind: "bad", text: `This is your ${noun}, so you can't bid on it.` }); return; }
    if (typed < minNext) { setMsg({ kind: "bad", text: `Enter ${money(minNext)} or more.` }); return; }
    setConfirm(true);
  }

  async function placeBid() {
    setBusy(true);
    const res = await fetch("/api/bid", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId: lot.id, max: typed }) });
    const data = await res.json();
    setBusy(false);
    setConfirm(false);
    if (res.status === 409) { setTermsOpen(true); return; }
    if (res.status === 402) { setShort({ need: data.need, have: data.have, amount: typed }); return; }
    if (!res.ok) { setMsg({ kind: "bad", text: data.error }); void sync(); return; }
    setMyMax(typed);
    apply({ current_bid: data.current_bid, ends_at: data.ends_at, bid_count: live.bid_count + 1, reserve_met: data.reserve_met });
    setLeaderIsMe(data.status === "leading");
    setMsg(ownClose
      ? data.status === "leading" ? { kind: "ok", text: bidLeading(Number(data.current_bid), typed, !!data.extended, data.reserve_met) } : { kind: "bad", text: bidOutbid(Number(data.current_bid), typed) }
      : data.status === "leading"
      ? { kind: "ok", text: `You're the highest bidder at ${money(data.current_bid)}. We'll bid for you up to ${money(typed)}.${data.extended ? (liveSale ? " The countdown has been reset." : " The auction has been extended by 10 minutes.") : ""}` }
      : { kind: "bad", text: `Another bidder's maximum is higher. The current bid is now ${money(data.current_bid)}. Try a higher maximum.` });
    void sync();
  }

  // A bid can be withdrawn until the hammer falls: an early bid, a bid while it's up in a live auction, or a bid in a
  // weekly auction until it closes (Sale of Goods Act 1896 (Qld) s 59).
  async function withdraw() {
    if (!window.confirm(ownClose ? BID_WORDS.withdrawAsk : untilClose ? "Withdraw your bid? The price is worked out again without it. A withdrawal in the last 10 minutes adds 10 minutes to the close."
      : waiting ? "Withdraw your early bid? You can bid again any time before the hammer falls." : "Withdraw your bid now? The price is worked out again without it, and the countdown gives the room a moment to answer.")) return;
    setBusy(true); setMsg(null);
    const res = await fetch("/api/bid", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId: lot.id }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ kind: "bad", text: data.error || "Couldn't withdraw your bid." }); return; }
    setMyMax(null); setLeaderIsMe(false);
    setMsg({ kind: "ok", text: `Your bid has been withdrawn. You won't buy this ${noun} unless you bid again.` });
    void sync();
  }

  async function acceptTerms() {
    setBusy(true);
    const res = await fetch("/api/terms/accept", { method: "POST" });
    setBusy(false);
    if (res.ok) { setTermsOpen(false); router.refresh(); setMsg({ kind: "ok", text: "Thanks. You can bid now." }); }
  }

  async function buyNow() {
    setBusy(true);
    const res = await fetch("/api/buy-now", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId: lot.id }) });
    const data = await res.json();
    setBusy(false);
    setBuyOpen(false);
    if (res.status === 409) { setTermsOpen(true); return; }
    if (res.status === 402) { setShort({ need: data.need, have: data.have, amount: live.buy_now_price || 0 }); return; }
    if (!res.ok) { setMsg({ kind: "bad", text: data.error }); return; }
    router.push(`/account/invoices/${data.invoiceId}`);
  }

  const reserveTag = !lot.has_reserve
    ? <span className="tag" style={{ background: "var(--panel)" }}>No reserve</span>
    : live.reserve_met ? <span className="tag" style={{ background: "var(--mint)" }}>Reserve met · will sell</span>
    : live.reserve_near ? <span className="tag" style={{ background: "var(--lime)" }} data-testid="reserve-near">Next bid meets reserve</span>
    : <span className="tag" style={{ background: "var(--sun)" }}>Reserve not met</span>;

  let body: React.ReactNode;
  if (!ended) {
    const bn = live.buy_now_price && live.current_bid < live.buy_now_price ? live.buy_now_price : null;
    const bnPrev = bn ? priceBreakdown(bn, fees) : null;
    body = (
      <>
        {liveSale && (
          <Link className="live-cta" href={`/live/${liveSale.slug}`} data-testid="live-cta">
            <b>{upNow ? "Up now in the live auction." : `Live auction, ${dateTime(liveSale.starts_at)}.`}</b>
            <span>{upNow ? "Join the room to bid as the auctioneer calls it." : "Bid early here (we bid for you up to your max when it's offered), or join the room on the day."} ›</span>
          </Link>
        )}
        {bn && !upNow && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "16px 18px", borderRadius: 18, background: "var(--lime)" }}>
            <span style={{ display: "flex", flexDirection: "column" }}><span style={{ fontSize: 13, fontWeight: 700 }}>Buy it now</span><b style={{ fontSize: 26, letterSpacing: "-0.03em" }}>{money(bn)}</b></span>
            <button className="btn btn-dark" style={{ height: 48, fontSize: 15 }} onClick={() => { if (!needsSetup()) setBuyOpen(true); }}>Buy now</button>
          </div>
        )}
        {notOpen ? (
          <div className="soft" style={{ background: "var(--sun)" }} data-testid="not-open">
            <b>Bidding opens {whenBrisbane(lot.starts_at as string)} (Brisbane time).</b>
            <span>Watch it and we&apos;ll remind you before it closes. Get set up to bid now: it takes a few minutes.</span>
            {userId && missing.length ? <Link className="btn btn-blue" href={`/join?step=${missing[0]}&next=/lot/${lot.id}`} style={{ height: 48, fontSize: 15, alignSelf: "flex-start" }}>Get set up to bid</Link> : null}
            {!userId && <Link className="btn btn-blue" href={`/join?next=/lot/${lot.id}`} style={{ height: 48, fontSize: 15, alignSelf: "flex-start" }}>Register to bid</Link>}
          </div>
        ) : liveSale && upNow ? (
          // the vehicle is up: bids are placed in the live room, after the auction's conditions
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="bid-in-room">
            <Link className="btn btn-blue" href={`/live/${liveSale.slug}`} style={{ height: 60, fontSize: 18 }}>Bid in the live room</Link>
            {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}
            {myMax != null && <button type="button" className="linkbtn" onClick={withdraw} disabled={busy} data-testid="withdraw-bid">Withdraw my bid</button>}
            <span className="hint">It&apos;s up now: bids are taken in the live room until the hammer falls.</span>
          </div>
        ) : (
        <form onSubmit={review} style={{ display: "flex", flexDirection: "column", gap: 14 }} noValidate>
          <label className="field"><span>Your maximum bid</span>
            <span className="moneyin"><span className="muted">$</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby="bidhelp" /></span>
            <span className="hint" id="bidhelp">{ownClose ? bidHelp(minNext, reserve) : `Minimum ${money(minNext)}. We bid for you, one increment at a time, up to your max. ${extendLine}`}</span>
          </label>
          {!short && <DepositNeed fees={fees} deposit={props.deposit ?? null} amount={typed} holdingHere={leading && myMax ? depositFor(myMax, fees) : 0} lotId={lot.id} signedIn={!!userId && !missing.length} />}
          {short && <DepositShort need={short.need} have={short.have} amount={short.amount} lotId={lot.id} />}
          {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}
          <button className="btn btn-blue" style={{ height: 60, fontSize: 18 }} disabled={busy}>{leading ? "Raise my max" : waiting ? "Review early bid" : "Review bid"}</button>
          {myMax != null && (waiting || upNow || untilClose) && <button type="button" className="linkbtn" onClick={withdraw} disabled={busy} data-testid="withdraw-bid">{waiting ? "Withdraw my early bid" : "Withdraw my bid"}</button>}
          {liveSale && <span className="hint">You can withdraw a bid until the hammer falls. When the {noun} sells, the highest bid buys it.</span>}
          {untilClose && <span className="hint">You can withdraw your bid until the auction closes. At the close, the highest bid buys it{lot.has_reserve ? (ownClose ? " if it meets the reserve (if not, it goes to the seller to accept or decline)" : " if it meets the reserve") : ""}.</span>}
        </form>
        )}
        {isMarketLot(lot) ? (
          <div className="allin" data-testid="market-pay">
            <div className="tot"><span>Win at {money(preview.price)} and you pay the seller</span><span>{money(preview.price)}</span></div>
            <div className="hint" style={{ margin: 0 }}>No buyer fees. {lot.gst_status === "inc" ? "The price includes GST. " : ""}Pay the seller directly: {paymentLines(lot).join(", ").toLowerCase()}.</div>
            <div className="hint" style={{ margin: 0 }}>{deliveryLines(lot).join(". ")}.</div>
          </div>
        ) : (
        <div className="allin">
          <b style={{ fontSize: 16 }}>If you win at {money(preview.price)}, you pay</b>
          <div><span className="muted">Winning bid</span><span>{money(preview.price)}</span></div>
          <div><span className="muted">{premiumLabel(fees, preview.price)}</span><span>{money(preview.premium, true)}</span></div>
          {preview.adminFee > 0 && <div><span className="muted">Admin fee</span><span>{money(preview.adminFee, true)}</span></div>}
          <div><span className="muted">{preview.adminGst && preview.adminFee > 0 ? "GST on premium and admin fee" : "GST on premium"}</span><span>{money(preview.gst, true)}</span></div>
          {preview.surcharge > 0 && <div><span className="muted">Card surcharge</span><span>{money(preview.surcharge, true)}</span></div>}
          <div className="tot"><span>All-in</span><span>{money(preview.total, true)}</span></div>
          <div className="hint">No surcharge. {lot.gst_status === "inc" ? "The vehicle price includes GST (GST-registered seller)." : "Private sale: no GST on the vehicle price."}</div>
          <div style={{ fontSize: 14, lineHeight: 1.45, padding: "12px 14px", borderRadius: 14, background: "var(--panel)" }}>{payNote}</div>
        </div>
        )}
        {confirm && <BidConfirm lot={lot} typed={typed} minNext={minNext} fees={fees} cardLabel={cardLabel} busy={busy} onPlace={placeBid} onClose={() => setConfirm(false)} withdrawable={liveSale ? true : untilClose ? "close" : false} reserve={reserve} />}
        {buyOpen && bn && bnPrev && (
          <Modal title={`Buy it now for ${money(bn)}?`} onClose={() => setBuyOpen(false)}>
            <p className="muted">{lot.title}. The auction ends straight away and it&apos;s yours{isMarketLot(lot) ? "" : ", as is, where is"}.</p>
            <p className="hint" style={{ margin: 0 }} data-testid="rights-outright">{consumerRights(isMarketLot(lot) ? "market" : "outright", lot.seller_type)} <Link className="blue" href={isMarketLot(lot) ? "/terms#m-rights" : "/terms#t-asis"} target="_blank">Your rights ›</Link></p>
            {isMarketLot(lot) ? (
              <div className="allin" style={{ border: 0, padding: 0 }} data-testid="buynow-market">
                <div className="tot"><span>You pay the seller</span><span>{money(bn)}</span></div>
                <div className="hint" style={{ margin: 0 }}>No buyer fees. Shipping is extra if you choose it. Pay the seller directly: {paymentLines(lot).join(", ").toLowerCase()}. Their details are on your purchase page.</div>
              </div>
            ) : (
              <>
                <div className="allin" style={{ border: 0, padding: 0 }}>
                  <div><span className="muted">Buy Now price</span><span>{money(bn)}</span></div>
                  <div><span className="muted">{feesLine(bnPrev.transport, bnPrev.adminFee)}</span><span>{money(bnPrev.subtotal - bn, true)}</span></div>
                  <div className="tot"><span>All-in</span><span>{money(bnPrev.total, true)}</span></div>
                </div>
                <p style={{ fontSize: 14 }}>{buyNowPayLine(bnPrev)
                  ?? (bnPrev.mode === "card" ? `${money(bnPrev.cardAmount, true)} is charged to ${cardLabel} now.` : `A ${money(bnPrev.cardAmount, true)} deposit (you lose it only if you don't pay) is charged to ${cardLabel} now. Pay the balance by bank transfer within 2 business days.`)}</p>
              </>
            )}
            <label style={{ display: "flex", gap: 12, alignItems: "flex-start", fontSize: 14 }}>
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} style={{ width: 20, height: 20, flexShrink: 0 }} />
              <span>I&apos;ve read the listing and accept the <Link className="blue" href="/terms" target="_blank">terms of sale</Link>.</span>
            </label>
            <button className="btn btn-blue" onClick={buyNow} disabled={busy || !ack}>{busy ? "Buying…" : "Confirm purchase"}</button>
            <button className="btn btn-soft" onClick={() => setBuyOpen(false)}>Cancel</button>
          </Modal>
        )}
      </>
    );
  } else if (live.status === "sold") {
    const mine = !!userId && (live.winner_id === userId || !!props.invoiceId);
    body = (
      <div className="soft" style={{ background: mine ? "var(--mint)" : "var(--panel)" }}>
        <b data-testid="sold-box">{isMarketLot(lot) ? soldLine(mine, live.sold_price) : mine ? "You bought this vehicle." : live.sold_via === "after_auction" ? `Passed in, then sold after the auction for ${money(live.sold_price)}.` : `Sold for ${money(live.sold_price)}.`}</b>
        {mine && props.invoiceId && <Link className="btn btn-dark" href={`/account/invoices/${props.invoiceId}`} style={{ height: 48, fontSize: 15, alignSelf: "flex-start" }}>{isMarketLot(lot) ? SEE_PURCHASE : "View invoice and collection"}</Link>}
      </div>
    );
  } else if (live.status === "referred") {
    body = (
      <div className="soft" style={{ background: "var(--sun)" }}>
        <b>{leading ? "Your bid is with the seller." : "Referred to the seller."}</b>
        <span>{leading
          ? `Bidding ended below the reserve. Your bid of ${money(live.current_bid)} has gone to the seller, who has until ${dateLong(live.decision_by)} to accept or decline. Your bid stays binding until then.`
          : `Bidding ended below the reserve and the highest bid is with the seller. If they decline, offers will open here.`}</span>
      </div>
    );
  } else if (live.status === "offers") {
    body = <OfferForm lotId={lot.id} current={live.current_bid} decisionBy={live.decision_by} lastOffer={props.lastOffer} onNeedSetup={needsSetup} fees={fees} sellerType={lot.seller_type} />;
  } else if (live.status === "passed") {
    body = (
      <div className="soft" style={{ background: props.relist ? "var(--sun)" : "var(--panel)" }} data-testid="passed-in">
        <b>Passed in.</b>
        <span className="muted">{lot.not_offered ? "The auction finished before it was offered, so it wasn't sold and nobody owes anything." : live.bid_count ? "Bidding didn't reach the seller's reserve, so it wasn't sold and nobody owes anything. Its highest bidder hears from one of our sales consultants." : "It wasn't sold."}{props.relist ? "" : " It may be offered at a later auction: watch it, or save a search, to hear when."}</span>
        {props.relist && (
          <>
            <span style={{ fontWeight: 700 }} data-testid="relisted">{relistBackLine(props.relist.sale?.starts_at, format)}</span>
            <Link className="btn btn-dark" href={`/lot/${props.relist.id}`} style={{ height: 48, fontSize: 15, alignSelf: "flex-start" }}>See the new listing</Link>
          </>
        )}
      </div>
    );
  } else if (live.status === "live") {
    body = <div className="soft" style={{ background: "var(--panel)" }}><b>Bidding has closed.</b><span className="muted">Working out the result…</span></div>;
  } else if (live.status === "cancelled") {
    // taken down (by us, or at the seller's request) or cancelled: nothing was sold, and any bids are void (migration 58)
    body = <div className="soft" style={{ background: "var(--panel)" }} data-testid="withdrawn-box"><b>This listing has been withdrawn.</b><span className="muted">Nothing was sold. Save a search to hear about similar listings.</span></div>;
  } else {
    body = isMarketLot(lot)
      ? <div className="soft" style={{ background: "var(--panel)" }}><b>{CLOSED_WORDS.ended[0]}</b><span className="muted">{CLOSED_WORDS.ended[1]}</span></div>
      : <div className="soft" style={{ background: "var(--panel)" }}><b>This auction has ended.</b><span className="muted">Save a search to hear about similar vehicles.</span></div>;
  }

  return (
    <>
      <div className="bidbox">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {reserveTag}
          {!ended && myMax != null && (leading
            ? <span className="tag" style={{ background: "var(--mint)" }}>Winning · your max {money(myMax)}</span>
            : <span className="tag" style={{ background: "var(--berry)" }}>Outbid · your max {money(myMax)}</span>)}
        </div>
        {lot.has_reserve && !live.reserve_met && !ended && <span className="reserve-note" data-testid="reserve-note">{isMarketLot(lot) ? MARKET_RESERVE_NOTE : AGENT_RESERVE_NOTE}</span>}
        {hasEstimate(lot) && !ended && (
          <div className="estbox" data-testid="estimate">
            <div className="big2">
              <div><div className="k">Auction estimate</div><div className="v">{estimateText(lot)}</div></div>
              <div><div className="k">All-in at the estimate</div><div className="v" data-testid="estimate-allin">{estimateAllInText(lot, fees)}</div></div>
            </div>
            <span className="hint" style={{ margin: 0 }}>{ESTIMATE_NOTE}</span>
          </div>
        )}
        <div className="big2">
          {/* sold by an offer (migration 150): for how much stays between the two of them */}
          {!(live.status === "sold" && !live.sold_price && isMarketLot(lot)) && <div><div className="k">{live.status === "sold" ? "Sold for" : live.bid_count ? (waiting ? "Early bid" : "Current bid") : "Opening bid"}</div><div className="v">{money(live.status === "sold" ? live.sold_price : Math.max(live.current_bid || 0, live.bid_count ? 0 : lot.start_price || 0))}</div></div>}
          {live.status !== "sold" && isMarketLot(lot) && <div><div className="k">Bids</div><div className="v" data-testid="bid-count">{live.bid_count || 0}</div></div>}
          {live.status !== "sold" && !isMarketLot(lot) && <div><div className="k">All-in</div><div className="v" data-testid="allin-now">{allInMoney(priceBreakdown(Math.max(live.current_bid || 0, lot.start_price || 0), fees).total)}</div></div>}
        </div>
        <div className="timeline">
          <span>{live.bid_count} {live.bid_count === 1 ? "bid" : "bids"}{rt ? " · live" : ""}</span>
          {waiting && !ended && <span>Offered in the live auction, about <b>{dateTime(live.ends_at)}</b></span>}
          {upNow && !ended && <span>Up now · selling in <Countdown style={{ color: "var(--urgent)", fontWeight: 800 }} endsAt={endsAtAdjusted} /></span>}
          {!waiting && !upNow && !ended && !notOpen && <span>Ends in <Countdown style={{ color: "var(--urgent)", fontWeight: 800 }} endsAt={endsAtAdjusted} /> · {ownClose && live.ends_at ? closeLabel(live.ends_at, lot.state) : dateTime(live.ends_at)}</span>}
          {notOpen && !ended && <span>Closes {weekly?.closes_at ? whenBrisbane(live.ends_at || weekly.closes_at) : dateTime(live.ends_at)} (Brisbane time)</span>}
          {ended && <span><b>Closed</b></span>}
        </div>
        {weekly && !ended && weekly.auctioneer && <span className="hint" style={{ margin: 0 }} data-testid="bid-auctioneer">Weekly online auction. Auctioneer: <b>{weekly.auctioneer}</b>.</span>}
        {body}
        <WatchButton lotId={lot.id} initial={props.watched} title={lot.title} variant="button" />
        {gate && (
          <Modal title={payMode(fees) === "direct" ? "Get authenticated to bid." : "Finish verifying to bid."} onClose={() => setGate(false)}>
            <p className="muted" style={{ fontSize: 17 }}>{payMode(fees) === "direct" ? "Every member checks their mobile once and gets authenticated by topping up their Tyrebiter balance with $10 or more. It's how we know every bidder is real. The money stays yours to spend on listing fees, or take back."
              : payMode(fees) === "deposit" ? "Every buyer verifies their mobile and ID once and adds a refundable bidding deposit (by PayID or bank transfer, never a card). It keeps every auction genuine."
              : payMode(fees) === "hold" ? `Every buyer verifies their mobile and photo ID once and adds a credit or debit card. Nothing is charged: if you win, we hold ${money(fees.hold_amount ?? 1000)} on it until your payment clears. It keeps every auction genuine.`
              : "Every buyer verifies their mobile and ID once. It's free, there's no deposit, and it keeps every auction genuine."}</p>
            <ul style={{ margin: 0, paddingLeft: 20, fontWeight: 600 }}>{missing.map((n) => <li key={n}>{stepNames(fees)[n]}</li>)}</ul>
            <Link className="btn btn-blue" href={`/join?step=${missing[0]}&next=/lot/${lot.id}`}>Continue</Link>
            <button className="btn btn-soft" onClick={() => setGate(false)}>Not now</button>
          </Modal>
        )}
        {termsOpen && (
          <Modal title="We've updated our terms." onClose={() => setTermsOpen(false)}>
            <p className="muted" style={{ fontSize: 16 }}>Before you bid again, please read and accept the current <Link className="blue" href="/terms" target="_blank">Terms of Sale</Link> and <Link className="blue" href="/privacy" target="_blank">Privacy Policy</Link>. {termsChangesLine(props.fees, format === "weekly" ? weeklyLine : null)}</p>
            <button className="btn btn-blue" onClick={acceptTerms} disabled={busy}>{busy ? "Saving…" : "I accept the terms"}</button>
            <button className="btn btn-soft" onClick={() => setTermsOpen(false)}>Not now</button>
          </Modal>
        )}
      </div>
      <div className="soft">
        <b style={{ fontSize: 17, marginBottom: 8 }}>Bid history</b>
        <div className="hist">
          {history.length === 0 && <span className="muted">No bids yet. Be the first.</span>}
          {history.map((h, i) => (
            <div key={`${h.created_at}-${i}`}><span><BlurName mask={h.bidder_mask || h.bidder_tag} />{h.is_auto ? <span className="muted" style={{ fontSize: 13 }}> · auto</span> : null}</span><b>{money(h.amount)}</b><span className="muted" style={{ textAlign: "right" }}>{new Date(h.created_at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span></div>
          ))}
        </div>
        <span className="hint">Bidder names are hidden for privacy. Times are in your time zone.</span>
      </div>
    </>
  );
}

// A bidder's name, blurred. The text is a made-up placeholder from the server, never the real name.
export function BlurName({ mask }: { mask: string }) {
  return <><span className="blurname" aria-hidden="true">{mask}</span><span className="sr-only">Bidder (name hidden)</span></>;
}

function OfferForm({ lotId, current, decisionBy, lastOffer, onNeedSetup, fees, sellerType }: { lotId: number; current: number; decisionBy: string | null; lastOffer: { amount: number; status: string } | null; onNeedSetup: () => boolean; fees: Fees; sellerType?: Lot["seller_type"] }) {
  const router = useRouter();
  const [amount, setAmount] = useState(String((lastOffer?.amount || current) + bidIncrement(lastOffer?.amount || current)));
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [short, setShort] = useState<{ need: number; have: number; amount: number } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (onNeedSetup()) return;
    const n = Number(amount.replace(/[^0-9]/g, ""));
    if (!confirm(isMarketLot({ fees }) ? OFFER.ask(n) : `Offer ${money(n)} (${money(priceBreakdown(n, fees).total, true)} all-in with the buyer's premium and fees)? If the seller accepts, it's binding and you pay the same way as for a win.`)) return;
    setBusy(true); setShort(null);
    const res = await fetch("/api/offer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, amount: n }) });
    const data = await res.json();
    setBusy(false);
    if (res.status === 402) { setShort({ need: data.need, have: data.have, amount: n }); return; }
    setMsg(res.ok ? { kind: "ok", text: isMarketLot({ fees }) ? OFFER.sent : "Offer sent to the seller. If they accept, you pay the same way as for a win." } : { kind: "bad", text: data.error });
    if (res.ok) router.refresh();
  }
  return (
    <div className="soft" style={{ background: "var(--panel)" }}>
      <b>Reserve not met. Make an offer.</b>
      <span className="muted">The auction closed below the seller&apos;s reserve. Offer an amount before {dateLong(decisionBy)}. Offers are binding if accepted, and you can raise yours while the offer period is open.</span>
      {lastOffer && <span style={{ fontWeight: 600 }}>Your last offer: {money(lastOffer.amount)} ({lastOffer.status === "pending" ? "with the seller" : lastOffer.status})</span>}
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }} noValidate>
        <span className="moneyin" style={{ background: "#FFFFFF" }}><span className="muted">$</span><input inputMode="numeric" aria-label="Offer amount" value={amount} onChange={(e) => setAmount(e.target.value)} /></span>
        {Number(amount.replace(/[^0-9]/g, "")) > 0 && !isMarketLot({ fees }) && <span className="hint">All-in if accepted: <b>{money(priceBreakdown(Number(amount.replace(/[^0-9]/g, "")), fees).total, true)}</b>, with the buyer&apos;s premium, GST and admin fee.</span>}
        <span className="hint">{consumerRights(isMarketLot({ fees }) ? "market" : "outright", sellerType)}</span>
        {short && <DepositShort need={short.need} have={short.have} amount={short.amount} lotId={lotId} />}
        {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
        <button className="btn btn-blue" disabled={busy}>{busy ? "Sending…" : "Make offer"}</button>
      </form>
    </div>
  );
}
