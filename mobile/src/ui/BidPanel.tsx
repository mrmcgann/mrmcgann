import { useEffect, useMemo, useRef, useState } from "react";
import { isMarketLot, MARKET_RESERVE_NOTE } from "@/lib/marketplace";
import { Platform, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import * as WebBrowser from "expo-web-browser";
import { depositFor, priceBreakdown, lotFees } from "@/lib/fees";
import { agentIncrement, bidIncrement, countdown, dateLong, dateTime, money } from "@/lib/format";
import { api, ApiError, errText, pub } from "~/lib/api";
import { SITE } from "~/lib/env";
import { askForPush } from "~/lib/push";
import { stepName, useSession } from "~/lib/session";
import type { AppLot, BidRow, Fees, MyLotState } from "~/lib/types";
import { Button, Check, LineItem, MoneyField, Notice, Sheet, Soft, T, Tag, digits, useNow } from "./kit";
import { useLive } from "./useLive";
import { AutoTag, BlurName } from "./BlurName";
import { C, F } from "./theme";
import { consumerRights, rightsLine } from "@/lib/listing";
import { DepositHint, DepositShortBox, shortFrom } from "./Deposit";
import { ackPayLine, buyNowPayLine, termsChangesLine, winPayLine } from "@/lib/deposits";
import { whenBrisbane } from "@/lib/auctionFormat";
import { ACK_CHECK, premiumLabel, feesLine } from "@/lib/transport";
import { ESTIMATE_NOTE, RESERVE_NOTE, allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { relistBackLine } from "@/lib/relist";
import { deliveryLines, paymentLines } from "@/lib/listItem";
import { BID_WORDS, CONFIRM_BID, bidHelp, bidLeading, bidOutbid, reserveOpen, soldLine } from "@/lib/buyWords";

type Msg = { kind: "ok" | "bad"; text: string } | null;

/** Live price, bidding, Buy Now and offers for one vehicle (the website's BidPanel). */
export function BidPanel({ lot, fees: allFees, mine, history: initialHistory, onStatusChange, onMineChange, sale, relist = null }: {
  lot: AppLot; fees: Fees; mine: MyLotState | null; history: BidRow[]; onStatusChange: () => void; onMineChange: () => void;
  sale?: { slug: string; title: string; mode?: string; starts_at?: string | null; closes_at?: string | null; weekly?: boolean; auctioneer?: string | null } | null;
  /** a vehicle that didn't sell, once it's back in an auction: its new listing */
  relist?: { id: number; sale: { slug: string; title: string; starts_at: string | null } | null } | null;
}) {
  const fees = useMemo(() => lotFees(allFees, lot), [allFees, lot]);
  // the marketplace (migrations 44 to 52): no buyer fees, the winner pays the seller directly, and bidders are
  // authenticated by a top-up (migration 50)
  const market = isMarketLot(lot);
  const { me, signedIn, refresh, config } = useSession();
  const payDays = config?.payDays ?? 3;
  const userId = me?.user?.id || null;
  const missing = signedIn ? me?.missing || [] : [1, 2, 3, 4, 5];
  const termsCurrent = me?.profile?.terms_current !== false;
  const cardLabel = me?.profile?.card_brand ? `${me.profile.card_brand} ending ${me.profile.card_last4}` : "your card";
  const { live, apply, sync, rt, endsMs } = useLive(lot.id, lot);
  const L = live || lot;
  const now = useNow(L.status === "live");
  const [myMax, setMyMax] = useState<number | null>(mine?.my_max ?? null);
  const [leading, setLeading] = useState(!!userId && L.leader_id === userId);
  useEffect(() => { setMyMax(mine?.my_max ?? null); }, [mine?.my_max]);
  useEffect(() => { if (userId) setLeading(L.leader_id === userId); }, [L.leader_id, userId]);
  const minNext = L.bid_count === 0 ? Math.max(Number(lot.start_price), Number(L.current_bid)) : Number(L.current_bid) + (isMarketLot(lot) ? bidIncrement : agentIncrement)(Number(L.current_bid));
  const [amount, setAmount] = useState(String(minNext));
  useEffect(() => { setAmount((a) => (digits(a) < minNext ? String(minNext) : a)); }, [minNext]);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<null | "confirm" | "gate" | "terms" | "buy">(null);
  const [ack, setAck] = useState(false);
  const [sure, setSure] = useState(false);
  const [history, setHistory] = useState(initialHistory);
  const [short, setShort] = useState<{ need: number; have: number; amount: number } | null>(null);

  // Bid history refresh when the count changes; full reload when the auction changes state.
  const lastCount = useRef(L.bid_count);
  useEffect(() => {
    if (L.bid_count === lastCount.current) return;
    lastCount.current = L.bid_count;
    const t = setTimeout(() => { pub<BidRow[]>(`/api/lots/${lot.id}/history`).then(setHistory).catch(() => undefined); }, 600);
    return () => clearTimeout(t);
  }, [L.bid_count, lot.id]);
  const lastStatus = useRef(L.status);
  useEffect(() => { if (L.status !== lastStatus.current) { lastStatus.current = L.status; onStatusChange(); } }, [L.status, onStatusChange]);

  // a vehicle waiting its turn in a live auction only has an estimated time, so it never shows as closed early
  const waiting = L.live_state === "waiting";
  const upNow = L.live_state === "open" && L.status === "live";
  const liveSale = sale && sale.mode === "live" && L.live_state ? sale : null;
  // a weekly auction (migration 40): bidding opens when the auction does (Monday 11am), and a bid can be withdrawn until it closes
  const weekly = sale && sale.mode !== "live" && sale.closes_at ? sale : null;
  // a marketplace listing is its own timed auction (migration 47): a bid can be withdrawn until it closes, as in the week
  const ownClose = isMarketLot(lot) && lot.method !== "tender" && !lot.live_state;
  const untilClose = !!weekly || ownClose;
  // the reserve still to meet: a maximum goes in in full below it, or at it (migration 152)
  const reserve = ownClose && reserveOpen({ has_reserve: lot.has_reserve, reserve_met: L.reserve_met });
  const notOpen = !!lot.starts_at && new Date(lot.starts_at).getTime() > now;
  const ended = L.status !== "live" || (!waiting && L.ends_at ? endsMs <= now : false);
  const typed = digits(amount);
  const preview = useMemo(() => priceBreakdown(typed || minNext, fees), [typed, minNext, fees]);
  const bigJump = typed >= 50_000 || (typed > minNext * 2 && typed - minNext >= 2_000);
  const payNote = winPayLine(preview, payDays, me?.profile?.card_brand ? cardLabel : null) ?? (preview.mode === "card"
    ? `Charged in full to ${cardLabel} as soon as the auction ends.`
    : `A ${money(preview.cardBase)} deposit (you lose it only if you don't pay) is charged to ${cardLabel} as soon as the auction ends. Pay the ${money(preview.balanceDue, true)} balance by bank transfer within 2 business days.`);
  const bn = L.buy_now_price && Number(L.current_bid) < Number(L.buy_now_price) ? Number(L.buy_now_price) : null;
  const bnPrev = bn ? priceBreakdown(bn, fees) : null;

  function needsSetup() {
    if (!signedIn) { router.push(`/join?next=${encodeURIComponent(`/lot/${lot.id}`)}`); return true; }
    if (me?.profile?.suspended) { setMsg({ kind: "bad", text: "Your account can't bid at the moment. Call us if you think that's a mistake." }); return true; }
    if (missing.length) { setSheet("gate"); return true; }
    if (!termsCurrent) { setSheet("terms"); return true; }
    return false;
  }
  function review() {
    setMsg(null); setShort(null);
    if (needsSetup()) return;
    if (mine?.is_seller) { setMsg({ kind: "bad", text: market ? "This is your listing, so you can't bid on it." : "This is your vehicle, so you can't bid on it." }); return; }
    if (typed < minNext) { setMsg({ kind: "bad", text: `Enter ${money(minNext)} or more.` }); return; }
    setSure(false); setAck(false); setSheet("confirm");
  }
  async function placeBid() {
    setBusy(true);
    try {
      const d = await api<{ status: string; current_bid: number; ends_at: string; extended: boolean; reserve_met: boolean }>("/api/bid", { body: { lotId: lot.id, max: typed } });
      setSheet(null);
      setMyMax(typed);
      apply({ current_bid: d.current_bid, ends_at: d.ends_at, bid_count: L.bid_count + 1, reserve_met: d.reserve_met });
      setLeading(d.status === "leading");
      if (Platform.OS !== "web") Haptics.notificationAsync(d.status === "leading" ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      setMsg(ownClose
        ? d.status === "leading" ? { kind: "ok", text: bidLeading(Number(d.current_bid), typed, d.extended, d.reserve_met) } : { kind: "bad", text: bidOutbid(Number(d.current_bid), typed) }
        : d.status === "leading"
        ? { kind: "ok", text: `You're the highest bidder at ${money(d.current_bid)}. We'll bid for you up to ${money(typed)}.${d.extended ? (liveSale ? " The countdown has been reset." : " The auction has been extended by 10 minutes.") : ""}` }
        : { kind: "bad", text: `Another bidder's maximum is higher. The current bid is now ${money(d.current_bid)}. Try a higher maximum.` });
      onMineChange();
      void askForPush(); // outbid alerts matter most once you've bid
    } catch (e) {
      setSheet(e instanceof ApiError && e.status === 409 ? "terms" : null);
      const sh = shortFrom(e, typed);
      if (sh) setShort(sh);
      else if (!(e instanceof ApiError && e.status === 409)) setMsg({ kind: "bad", text: errText(e) });
    }
    setBusy(false);
    void sync();
  }
  // A bid can be withdrawn until the hammer falls (an early bid, or one while the vehicle is up).
  async function withdraw() {
    setBusy(true); setMsg(null);
    try {
      await api("/api/bid", { method: "DELETE", body: { lotId: lot.id } });
      setMyMax(null); setLeading(false);
      setMsg({ kind: "ok", text: ownClose ? BID_WORDS.withdrawn : untilClose ? "Your bid has been withdrawn. You won't buy it unless you bid again. A withdrawal in the last 10 minutes adds 10 minutes to the close." : "Your bid has been withdrawn. You won't buy this vehicle unless you bid again." });
      onMineChange();
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
    setBusy(false);
    void sync();
  }
  async function acceptTerms() {
    setBusy(true);
    try { await api("/api/terms/accept", { method: "POST" }); await refresh(); setSheet(null); setMsg({ kind: "ok", text: "Thanks. You can bid now." }); }
    catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
    setBusy(false);
  }
  async function buyNow() {
    setBusy(true);
    try {
      const d = await api<{ invoiceId: string }>("/api/buy-now", { body: { lotId: lot.id } });
      setSheet(null);
      router.push(`/invoice/${d.invoiceId}`);
    } catch (e) {
      setSheet(e instanceof ApiError && e.status === 409 ? "terms" : null);
      const sh = shortFrom(e, bn || 0);
      if (sh) setShort(sh); else setMsg({ kind: "bad", text: errText(e) });
    }
    setBusy(false);
  }

  const reserveTag = !lot.has_reserve ? <Tag label="No reserve" color={market ? C.lime : undefined} /> : L.reserve_met ? <Tag label={market ? "Reserve met" : "Reserve met · will sell"} color={C.mint} />
    : L.reserve_near ? <Tag testID="reserve-near" label="Next bid meets reserve" color={C.lime} /> : <Tag label="Reserve not met" color={C.sun} />;
  const left = endsMs - now;

  let body: React.ReactNode;
  if (!ended) {
    body = (
      <View style={{ gap: 14 }}>
        {liveSale ? (
          <Soft bg={C.ink} testID="live-cta">
            <Text style={{ fontFamily: F.heavy, fontSize: 17, color: "#FFFFFF" }}>{upNow ? "Up now in the live auction." : `Live auction, ${dateTime(liveSale.starts_at)}.`}</Text>
            <Text style={{ fontFamily: F.medium, fontSize: 15, lineHeight: 21, color: "rgba(255,255,255,0.8)" }}>{upNow ? "Join the room to bid as the auctioneer calls it." : "Bid early here and we bid for you up to your max when it's offered, or join the room on the day."}</Text>
            <Button small kind="soft" title="Open the live room" onPress={() => router.push(`/live/${liveSale.slug}`)} />
          </Soft>
        ) : null}
        {bn && !upNow ? (
          <View style={s.bn}>
            <View><Text style={s.bnK}>Buy it now</Text><Text style={s.bnV}>{money(bn)}</Text></View>
            <Button small kind="dark" title="Buy now" onPress={() => { if (!needsSetup()) { setAck(false); setSheet("buy"); } }} />
          </View>
        ) : null}
        {notOpen ? (
          <Soft bg={C.sun} testID="not-open">
            <T v="strong">Bidding opens {whenBrisbane(lot.starts_at as string)} (Brisbane time).</T>
            <T v="body">Watch it and we'll remind you before it closes. Get set up to bid now: it takes a few minutes.</T>
            {missing.length ? <Button small title={signedIn ? "Get set up to bid" : "Register to bid"} onPress={() => router.push(signedIn ? `/join?step=${missing[0]}&next=${encodeURIComponent(`/lot/${lot.id}`)}` : `/join?next=${encodeURIComponent(`/lot/${lot.id}`)}`)} style={{ alignSelf: "flex-start" }} /> : null}
          </Soft>
        ) : liveSale && upNow ? (
          // the vehicle is up: bids are placed in the live room, after the auction's conditions
          <View style={{ gap: 10 }} testID="bid-in-room">
            <Button title="Bid in the live room" onPress={() => router.push(`/live/${liveSale.slug}`)} />
            {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
            {myMax != null ? <Button testID="withdraw-bid" small kind="soft" title="Withdraw my bid" busy={busy} onPress={withdraw} /> : null}
            <T v="small">It's up now: bids are taken in the live room until the hammer falls.</T>
          </View>
        ) : (<>
        <MoneyField testID="bid-amount" label="Your maximum bid" value={amount} onChange={setAmount} hint={ownClose ? bidHelp(minNext, reserve) : `Minimum ${money(minNext)}. We bid for you, one increment at a time, up to your max. ${liveSale ? "When the auctioneer offers it, each bid resets the countdown." : "Bids in the last 10 minutes add 10 minutes."}`} />
        {short ? <DepositShortBox need={short.need} have={short.have} amount={short.amount} lotId={lot.id} />
          : signedIn && !missing.length && !market ? <DepositHint fees={fees} deposit={me?.profile?.deposit} amount={typed} holdingHere={leading && myMax ? depositFor(myMax, fees) : 0} lotId={lot.id} /> : null}
        {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
        <Button testID="review-bid" title={leading ? "Raise my max" : waiting ? "Review early bid" : "Review bid"} onPress={review} busy={busy} />
        {myMax != null && (waiting || untilClose) ? <Button testID="withdraw-bid" small kind="soft" title={waiting ? "Withdraw my early bid" : "Withdraw my bid"} busy={busy} onPress={withdraw} /> : null}
        </>)}
        {liveSale ? <T v="small">You can withdraw a bid until the hammer falls. When the vehicle sells, the highest bid buys it.</T> : null}
        {untilClose && !notOpen ? <T v="small">You can withdraw your bid until the auction closes. At the close, the highest bid buys it{lot.has_reserve ? (market ? " if it meets the reserve (if not, it goes to the seller to accept or decline)" : " if it meets the reserve") : ""}.</T> : null}
        {market ? (
          <View style={s.allin} testID="market-pay">
            <LineItem k={`Win at ${money(preview.price)} and you pay the seller`} v={money(preview.price)} bold />
            <T v="small">{`No buyer fees. ${lot.gst_status === "inc" ? "The price includes GST. " : ""}Pay the seller directly: ${paymentLines(lot).join(", ").toLowerCase()}.`}</T>
            <T v="small">{`${deliveryLines(lot).join(". ")}.`}</T>
          </View>
        ) : (
        <View style={s.allin}>
          <T v="strong">If you win at {money(preview.price)}, you pay</T>
          <LineItem k="Winning bid" v={money(preview.price)} />
          <LineItem k={premiumLabel(fees, preview.price)} v={money(preview.premium, true)} />
          {preview.adminFee > 0 ? <LineItem k="Admin fee" v={money(preview.adminFee, true)} /> : null}
          <LineItem k={preview.adminGst && preview.adminFee > 0 ? "GST on premium and admin fee" : "GST on premium"} v={money(preview.gst, true)} />
          {preview.surcharge > 0 ? <LineItem k="Card surcharge" v={money(preview.surcharge, true)} /> : null}
          <View style={s.rule} />
          <LineItem k="All-in" v={money(preview.total, true)} bold />
          <T v="small">No surcharge. {lot.gst_status === "inc" ? "The vehicle price includes GST (GST-registered seller)." : "Private sale: no GST on the vehicle price."}</T>
          <Soft style={{ padding: 12 }}><T v="body" style={{ fontSize: 14, lineHeight: 20 }}>{payNote}</T></Soft>
        </View>
        )}
      </View>
    );
  } else if (L.status === "sold") {
    const won = !!userId && (L.winner_id === userId || !!mine?.invoice_id);
    body = (
      <Soft bg={won ? C.mint : C.panel}>
        <T v="strong" testID="sold-box">{market ? soldLine(won, L.sold_price) : won ? "You bought this vehicle." : L.sold_via === "after_auction" ? `Passed in, then sold after the auction for ${money(L.sold_price)}.` : `Sold for ${money(L.sold_price)}.`}</T>
        {won && mine?.invoice_id ? <Button small kind="dark" title={market ? "Your purchase: pay the seller" : "View invoice and collection"} onPress={() => router.push(`/invoice/${mine.invoice_id}`)} /> : null}
      </Soft>
    );
  } else if (L.status === "referred") {
    body = (
      <Soft bg={C.sun}>
        <T v="strong">{leading ? "Your bid is with the seller." : "Referred to the seller."}</T>
        <T v="body">{leading
          ? `Bidding ended below the reserve. Your bid of ${money(L.current_bid)} has gone to the seller, who has until ${dateLong(L.decision_by)} to accept or decline. Your bid stays binding until then.`
          : "Bidding ended below the reserve and the highest bid is with the seller. If they decline, offers will open here."}</T>
      </Soft>
    );
  } else if (L.status === "offers") {
    body = <OfferBox lotId={lot.id} current={Number(L.current_bid)} decisionBy={L.decision_by} lastOffer={mine?.last_offer || null} needsSetup={needsSetup} onSent={onMineChange} fees={fees} sellerType={lot.seller_type} />;
  } else if (L.status === "passed") {
    body = (
      <Soft testID="passed-in" bg={relist ? C.sun : undefined} style={{ gap: 6 }}>
        {market ? <>
          <T v="strong">Closed without selling.</T>
          <T v="muted">{L.bid_count ? "Bidding didn't reach the reserve, so it didn't sell and nobody owes anything." : "Nobody bid this time."} The seller may list it again: watch it to hear when.</T>
        </> : <>
        <T v="strong">Passed in.</T>
        <T v="muted">{lot.not_offered ? "The auction finished before it was offered, so it wasn't sold and nobody owes anything." : L.bid_count ? "Bidding didn't reach the seller's reserve, so it wasn't sold and nobody owes anything. Its highest bidder hears from one of our sales consultants." : "It wasn't sold."}{relist ? "" : " It may be offered at a later auction: watch it to hear when."}</T>
        {relist ? <><T v="strong" testID="relisted">{relistBackLine(relist.sale?.starts_at)}</T>
          <Button small kind="dark" title="See the new listing" onPress={() => router.push(`/lot/${relist.id}`)} style={{ alignSelf: "flex-start" }} /></> : null}
        </>}
      </Soft>
    );
  } else if (L.status === "live") {
    body = <Soft><T v="strong">Bidding has closed.</T><T v="muted">Working out the result…</T></Soft>;
  } else {
    body = <Soft><T v="strong">This auction has ended.</T><T v="muted">Save a search to hear about similar listings.</T></Soft>;
  }

  return (
    <View style={{ gap: 16 }} testID="bidbox">
      <View style={s.box}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between" }}>
          {reserveTag}
          {!ended && myMax != null ? (leading ? <Tag label={`Winning · your max ${money(myMax)}`} color={C.mint} /> : <Tag label={`Outbid · your max ${money(myMax)}`} color={C.berry} />) : null}
        </View>
        {lot.has_reserve && !L.reserve_met && !ended ? <T v="small" testID="reserve-note">{isMarketLot(lot) ? MARKET_RESERVE_NOTE : RESERVE_NOTE}</T> : null}
        {hasEstimate(lot) && !ended ? (
          <Soft testID="estimate" style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", gap: 16 }}>
              <View style={{ flex: 1 }}><Text style={s.k}>Auction estimate</Text><Text style={s.v2}>{estimateText(lot)}</Text></View>
              <View style={{ flex: 1 }}><Text style={s.k}>All-in at the estimate</Text><Text testID="estimate-allin" style={s.v2}>{estimateAllInText(lot, fees)}</Text></View>
            </View>
            <T v="small">{ESTIMATE_NOTE}</T>
          </Soft>
        ) : null}
        <View style={{ flexDirection: "row", gap: 16 }}>
          {/* sold by an offer (migration 150): for how much stays between the two of them */}
          {L.status === "sold" && !L.sold_price && market ? null : <View style={{ flex: 1 }}>
            <Text style={s.k}>{L.status === "sold" ? "Sold for" : L.bid_count ? (waiting ? "Early bid" : "Current bid") : market ? "Starting price" : "Opening bid"}</Text>
            <Text testID="current-bid" style={s.v}>{money(L.status === "sold" ? L.sold_price : L.bid_count ? L.current_bid : minNext)}</Text>
          </View>}
          {L.status !== "sold" && market ? (
            <View style={{ flex: 1 }}>
              <Text style={s.k}>Bids</Text>
              <Text testID="bid-count" style={s.v}>{L.bid_count || 0}</Text>
            </View>
          ) : L.status !== "sold" ? (
            <View style={{ flex: 1 }}>
              <Text style={s.k}>All-in</Text>
              <Text testID="allin-now" style={s.v}>{allInMoney(priceBreakdown(L.bid_count ? L.current_bid : minNext, fees).total)}</Text>
            </View>
          ) : null}
        </View>
        <T v="small">{[market ? null : `${L.bid_count} bid${L.bid_count === 1 ? "" : "s"}${rt ? " · live" : ""}`,
          ended ? "Closed" : waiting ? `Offered in the live auction, about ${dateTime(L.ends_at)}` : upNow ? `Up now · selling in ${countdown(left)}`
            : notOpen && L.ends_at ? `Closes ${whenBrisbane(L.ends_at)} (Brisbane time)` : `${market ? "Closes" : "Ends"} in ${countdown(left)} · ${dateTime(L.ends_at)}`].filter(Boolean).join(" · ")}</T>
        {weekly && !ended && weekly.auctioneer ? <T v="small" testID="bid-auctioneer">Weekly online auction. Auctioneer: <Text style={{ fontFamily: F.bold }}>{weekly.auctioneer}</Text>.</T> : null}
        {body}
      </View>

      <Soft>
        <T v="strong">Bid history</T>
        {history.length === 0 ? <T v="muted">No bids yet. Be the first.</T> : history.map((h, i) => (
          <View key={`${h.created_at}-${i}`} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4, gap: 10 }}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", marginLeft: -4 }}>
              <BlurName mask={h.bidder_mask || h.bidder_tag} style={{ flexShrink: 1 }} />{h.is_auto ? <AutoTag /> : null}
            </View>
            <T v="strong">{money(h.amount)}</T>
            <T v="small" style={{ width: 82, textAlign: "right" }}>{new Date(h.created_at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", second: "2-digit" })}</T>
          </View>
        ))}
        <T v="small">Bidder names are hidden for privacy. Times are in your time zone.</T>
      </Soft>

      <Sheet visible={sheet === "confirm"} onClose={() => setSheet(null)} title={`Confirm your maximum: ${money(typed)}`} scroll testID="confirm-bid"
        footer={<>
          <Button testID="place-bid" title={`Place bid of up to ${money(typed)}`} busy={busy} disabled={!ack || (bigJump && !sure)} onPress={placeBid} />
          <Button kind="soft" title="Change amount" onPress={() => setSheet(null)} />
        </>}>
        <T v="muted">{CONFIRM_BID.lead(lot.title, typed, reserve)} {liveSale ? "It's binding unless you withdraw it before the hammer falls." : untilClose ? "It's binding unless you withdraw it before the auction closes." : "Bids can't be withdrawn."}</T>
        {market ? (
          <View testID="confirm-market">
            <LineItem k="If you win at your full maximum, you pay the seller" v={money(preview.price)} bold />
            <T v="small">No buyer fees. Shipping is extra if you choose it. You pay the seller directly, the way the listing says.</T>
          </View>
        ) : <>
        <View>
          <LineItem k="If you win at your full maximum" v={money(preview.price)} />
          <LineItem k={feesLine(preview.transport, preview.adminFee)} v={money(preview.subtotal - preview.price, true)} />
          <LineItem k="All-in, at most" v={money(preview.total, true)} bold />
        </View>
        <T v="body" style={{ fontSize: 14, lineHeight: 20 }}>{payNote}</T>
        </>}
        {bigJump ? <Notice kind="bad"><Check checked={sure} onChange={setSure}>{`That's ${typed >= minNext * 2 ? `${Math.floor(typed / Math.max(1, minNext))}×` : "well above"} the next bid of ${money(minNext)}. Tick to confirm ${money(typed)} is right.`}</Check></Notice> : null}
        <Soft style={{ padding: 14 }}>
          <Check testID="ack" checked={ack} onChange={setAck}>{market
            ? "I've read the listing and asked any questions I have. If I win, I'll pay the seller and arrange pick-up or shipping with them, under the terms."
            : `I understand this vehicle is sold as is, where is: ${ACK_CHECK}. And ${ackPayLine(preview.payMode, payDays, preview.hold)}, under the terms of sale.`}</Check>
          <Text style={s.link} onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms`)}>{market ? "Read the terms ›" : "Read the terms of sale ›"}</Text>
        </Soft>
        <T v="small" testID="rights-auction">{rightsLine(market ? "market" : "auction", lot.seller_type)}. <Text style={s.link} onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms${market ? "#m-rights" : "#t-asis"}`)}>What that means ›</Text></T>
      </Sheet>

      <Sheet visible={sheet === "buy" && !!bnPrev} onClose={() => setSheet(null)} title={`Buy it now for ${money(bn)}?`}
        footer={<><Button title="Confirm purchase" busy={busy} disabled={!ack} onPress={buyNow} /><Button kind="soft" title="Cancel" onPress={() => setSheet(null)} /></>}>
        <T v="muted">{market ? `${lot.title}. The auction ends straight away and it's yours.` : `${lot.title}. The auction ends immediately and the vehicle is yours, as is, where is.`}</T>
        <T v="small" testID="rights-outright">{consumerRights(market ? "market" : "outright", lot.seller_type)}</T>
        {market && bn ? (
          <View testID="buynow-market">
            <LineItem k="You pay the seller" v={money(bn)} bold />
            <T v="small">{`No buyer fees. Shipping is extra if you choose it. Pay the seller directly: ${paymentLines(lot).join(", ").toLowerCase()}. Their details are on your purchase page.`}</T>
          </View>
        ) : bnPrev ? <View>
          <LineItem k="Buy Now price" v={money(bn)} />
          <LineItem k={feesLine(bnPrev.transport, bnPrev.adminFee)} v={money(bnPrev.subtotal - (bn || 0), true)} />
          <LineItem k="All-in" v={money(bnPrev.total, true)} bold />
          <T v="body" style={{ fontSize: 14, marginTop: 8 }}>{buyNowPayLine(bnPrev) ?? (bnPrev.mode === "card" ? `${money(bnPrev.cardAmount, true)} is charged to ${cardLabel} now.` : `A ${money(bnPrev.cardAmount, true)} deposit (you lose it only if you don't pay) is charged to ${cardLabel} now. Pay the balance by bank transfer within 2 business days.`)}</T>
        </View> : null}
        <Check checked={ack} onChange={setAck}>{market ? "I've read the listing and accept the terms." : "I've read the listing and accept the terms of sale."}</Check>
      </Sheet>

      <Sheet visible={sheet === "gate"} onClose={() => setSheet(null)} title={fees.pay_mode === "direct" ? "Get authenticated to bid." : "Finish verifying to bid."}
        footer={<><Button title="Continue" onPress={() => { setSheet(null); router.push(`/join?step=${missing[0]}&next=${encodeURIComponent(`/lot/${lot.id}`)}`); }} /><Button kind="soft" title="Not now" onPress={() => setSheet(null)} /></>}>
        <T v="muted">{fees.pay_mode === "direct" ? "Every member checks their mobile once and gets authenticated by topping up their Tyrebiter balance with $10 or more. It's how we know every bidder is real. The money stays yours to spend on listing fees, or take back."
          : fees.pay_mode === "deposit" ? "Every buyer verifies their mobile and ID once, and pays a refundable bidding deposit by PayID or bank transfer. It keeps every auction genuine."
          : fees.pay_mode === "hold" ? "Every buyer verifies their mobile and ID once and saves a credit or debit card. Nothing is charged to bid, and it keeps every auction genuine."
          : "Every buyer verifies their mobile and ID once. It's free, there's no deposit, and it keeps every auction genuine."}</T>
        {missing.map((n) => <T key={n} v="strong">• {stepName(n, me?.profile?.pay_mode ?? fees.pay_mode)}</T>)}
      </Sheet>

      <Sheet visible={sheet === "terms"} onClose={() => setSheet(null)} title="We've updated our terms."
        footer={<><Button title="I accept the terms" busy={busy} onPress={acceptTerms} /><Button kind="soft" title="Not now" onPress={() => setSheet(null)} /></>}>
        <T v="muted">{market ? "Before you bid again, please read and accept the current Terms and Privacy Policy. They now cover your Tyrebiter balance, authentication by a top-up, and listing anything with tyres yourself."
          : `Before you bid again, please read and accept the current Terms of Sale and Privacy Policy. ${termsChangesLine(allFees, config?.auctionFormat === "weekly" ? config?.weeklyLine || null : null)}`}</T>
        <Text style={s.link} onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms`)}>{market ? "Read the Terms ›" : "Read the Terms of Sale ›"}</Text>
        <Text style={s.link} onPress={() => WebBrowser.openBrowserAsync(`${SITE}/privacy`)}>Read the Privacy Policy ›</Text>
      </Sheet>
    </View>
  );
}

function OfferBox({ lotId, current, decisionBy, lastOffer, needsSetup, onSent, fees, sellerType }: { lotId: number; current: number; decisionBy: string | null; lastOffer: { amount: number; status: string } | null; needsSetup: () => boolean; onSent: () => void; fees: Fees; sellerType?: AppLot["seller_type"] }) {
  const base = lastOffer?.amount || current;
  const [amount, setAmount] = useState(String(base + bidIncrement(base)));
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [short, setShort] = useState<{ need: number; have: number; amount: number } | null>(null);
  async function send() {
    setBusy(true); setShort(null); setMsg(null);
    try {
      await api("/api/offer", { body: { lotId, amount: digits(amount) } });
      setMsg({ kind: "ok", text: isMarketLot({ fees }) ? "Offer sent to the seller. If they accept, it's yours and you pay them directly." : "Offer sent to the seller. If they accept, it's paid for the same way as a win." });
      onSent();
    } catch (e) { const sh = shortFrom(e, digits(amount)); if (sh) setShort(sh); else setMsg({ kind: "bad", text: errText(e) }); }
    setBusy(false); setConfirm(false);
  }
  return (
    <Soft>
      <T v="strong">Reserve not met. Make an offer.</T>
      <T v="muted">The auction closed below the seller's reserve. Offer an amount before {dateLong(decisionBy)}. Offers are binding if accepted, and you can raise yours while the offer period is open.</T>
      {lastOffer ? <T v="strong">Your last offer: {money(lastOffer.amount)} ({lastOffer.status === "pending" ? "with the seller" : lastOffer.status})</T> : null}
      <MoneyField label="Your offer" value={amount} onChange={setAmount} />
      {short ? <DepositShortBox need={short.need} have={short.have} amount={short.amount} lotId={lotId} /> : null}
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
      <Button title="Make offer" busy={busy} onPress={() => { if (!needsSetup()) setConfirm(true); }} />
      <Sheet visible={confirm} onClose={() => setConfirm(false)} title={`Offer ${money(digits(amount))}?`}
        footer={<><Button title="Send offer" busy={busy} onPress={send} /><Button kind="soft" title="Cancel" onPress={() => setConfirm(false)} /></>}>
        {isMarketLot({ fees }) ? <>
          <LineItem k="You pay the seller, if accepted" v={money(digits(amount))} bold />
          <T v="muted">No buyer fees. If the seller accepts, it's binding and you pay them directly, the same way as for a win.</T>
        </> : <>
        <LineItem k="All-in if accepted" v={money(priceBreakdown(digits(amount), fees).total, true)} bold />
        <T v="muted">With the buyer's premium, GST and admin fee. If the seller accepts, it's binding and it's paid for the same way as a win.</T>
        </>}
        <T v="small">{consumerRights(isMarketLot({ fees }) ? "market" : "outright", sellerType)}</T>
      </Sheet>
    </Soft>
  );
}

const s = StyleSheet.create({
  box: { borderRadius: 28, borderWidth: 1, borderColor: C.line, padding: 18, gap: 16, backgroundColor: "#FFFFFF" },
  k: { fontFamily: F.bold, fontSize: 13, color: C.muted },
  v: { fontFamily: F.heavy, fontSize: 30, letterSpacing: -0.8, color: C.ink, fontVariant: ["tabular-nums"] },
  v2: { fontFamily: F.heavy, fontSize: 20, letterSpacing: -0.4, color: C.ink, fontVariant: ["tabular-nums"] },
  bn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.lime, borderRadius: 18, padding: 14 },
  bnK: { fontFamily: F.bold, fontSize: 13, color: C.ink },
  bnV: { fontFamily: F.heavy, fontSize: 24, color: C.ink, letterSpacing: -0.6 },
  allin: { gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 14 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginVertical: 4 },
  link: { fontFamily: F.bold, fontSize: 15, color: C.blue, marginTop: 6 },
});
