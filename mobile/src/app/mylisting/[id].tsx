import { useCallback, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { FAILED_SALE_REASONS, MARKET_RELIST_LINE, SELLER_PAID_STEPS } from "@/lib/marketplace";
import { ARRANGE_WORDS } from "@/lib/shipping";
import { EDIT_WORDS, editState } from "@/lib/listItem";
import { SOLD_BY_OFFER } from "@/lib/buyWords";
import { askingText } from "@/lib/priceWays";
import { MY_WORDS } from "@/lib/sellWords";
import { renewDays, renewWindowDays } from "@/lib/listingPlans";
import { countdown, dateLong, dateTime, money } from "@/lib/format";
import { CAT } from "@/lib/vehicles";
import { api, errText } from "~/lib/api";
import { photoUrl } from "~/lib/env";
import { supabase } from "~/lib/supabase";
import { useSession } from "~/lib/session";
import { BlurName } from "~/ui/BlurName";
import { Button, Empty, Field, LinkText, Loading, MoneyField, Notice, Screen, Segmented, Soft, T, Tag, digits } from "~/ui/kit";
import { CarArt } from "~/ui/art";
import { FeedbackBox, type SaleFeedbackView } from "~/ui/Feedback";
import { AnswerBox, LOT_FIELDS, statusTag, type MyLot, type SellerQuestion } from "~/ui/MarketListings";
import { PlanPicker } from "~/ui/PlanPicker";
import { C, F, backdrop } from "~/ui/theme";

type Sale = {
  invoice: string; ref: string; price: number; due_at: string | null; status: string; buyer_says_paid_at: string | null;
  buyer: { name: string; company: string | null; mobile: string | null; email: string | null } | null;
  problem: { id: number; reason: string; status: string; at: string } | null;
  /** the two of them arrange how it's paid (migration 150) */
  arrange?: boolean | null;
};
type Offer = { id: string; amount: number; status: string; created_at: string };
type Bid = { amount: number; created_at: string; bidder_mask: string; is_auto: boolean };

/** One of the seller's own listings (the website's seller dashboard, one listing at a time): finish it, pay to list it or
 *  promote it, answer its questions, decide on a bid or an offer, the sale (who bought it, the money arriving), feedback,
 *  and listing it again. */
export default function MyListing() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const lotId = Number(id);
  const { me, config } = useSession();
  const [lot, setLot] = useState<MyLot | null | undefined>(undefined);
  const [watchers, setWatchers] = useState(0);
  const [bids, setBids] = useState<Bid[]>([]);
  const [sale, setSale] = useState<Sale | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [fb, setFb] = useState<{ invoice: string; view: SaleFeedbackView } | null>(null);
  const [questions, setQuestions] = useState<SellerQuestion[]>([]);
  const [again, setAgain] = useState<{ id: number; status: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [promote, setPromote] = useState(false);
  const uid = me?.user?.id;

  const load = useCallback(async () => {
    if (!uid) return;
    const { data } = await supabase.from("lots").select(LOT_FIELDS).eq("id", lotId).eq("seller_id", uid).maybeSingle();
    const l = (data || null) as unknown as MyLot | null;
    setLot(l);
    if (!l) return;
    const [w, b, sl, of, f, qs, rl] = await Promise.all([
      supabase.rpc("lot_watchers", { p_lot: lotId }),
      l.bid_count > 0 ? supabase.rpc("seller_lot_bids", { p_lot: lotId }) : Promise.resolve({ data: [] }),
      l.status === "sold" ? supabase.rpc("seller_lot_sale", { p_lot: lotId }) : Promise.resolve({ data: null }),
      ["referred", "offers"].includes(l.status) ? supabase.rpc("seller_lot_offers", { p_lot: lotId }) : Promise.resolve({ data: [] }),
      ["sold", "passed"].includes(l.status) ? supabase.rpc("seller_lot_feedback", { p_lot: lotId }) : Promise.resolve({ data: null }),
      api<{ questions: SellerQuestion[] }>("/api/seller/questions").catch(() => ({ questions: [] as SellerQuestion[] })),
      l.status === "passed" ? supabase.from("lots").select("id, status").eq("relisted_from", lotId).neq("status", "cancelled").limit(1).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    setWatchers(Number(w.data) || 0); setBids((b.data || []) as Bid[]); setSale((sl.data || null) as Sale | null); setOffers((of.data || []) as Offer[]);
    setFb((f.data || null) as { invoice: string; view: SaleFeedbackView } | null);
    setQuestions((qs.questions || []).filter((q) => q.lot_id === lotId)); setAgain((rl.data || null) as { id: number; status: string } | null);
  }, [uid, lotId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function act(url: string, body: Record<string, unknown>, ok: string, after?: (d: Record<string, unknown>) => void) {
    setBusy(true); setMsg(null);
    try { const d = await api<Record<string, unknown>>(url, { body }); setMsg({ ok: true, text: ok }); after?.(d); await load(); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    setBusy(false);
  }

  if (lot === undefined) return <Loading />;
  if (!lot) return <Screen><Empty title="That listing isn't in your account." sub="It may have been deleted."><Button title="My listings" onPress={() => router.replace("/sell")} /></Empty></Screen>;
  const [label, colour] = statusTag(lot);
  const cover = photoUrl(lot.cover_path);
  const open = questions.filter((q) => q.status === "open");
  const left = lot.status === "live" && lot.ends_at ? new Date(lot.ends_at).getTime() - Date.now() : 0;
  const pending = offers.filter((o) => o.status === "pending");
  // an asking price (migration 64): its price, taken down by its seller, renewed free within the window when it runs its time
  const asking = lot.method === "classified";
  const prices = config?.prices as Parameters<typeof renewWindowDays>[0];
  const inTime = !!lot.ends_at && Date.parse(lot.ends_at) > Date.now() - renewWindowDays(prices) * 86_400_000;
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} keyboard testID="mylisting">
      <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
        <View style={[s.thumb, { backgroundColor: backdrop(lot.backdrop) }]}>
          {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <CarArt type={lot.vehicle_type || CAT[lot.category]?.silhouette} width={104} />}
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          <T v="title" numberOfLines={3}>{lot.title}</T>
          <Tag label={label} color={colour} testID="mylisting-status" />
        </View>
      </View>
      {lot.status !== "draft" ? <LinkText title="See it as buyers do ›" onPress={() => router.push(`/lot/${lot.id}`)} /> : null}
      {lot.status !== "draft" && asking ? (
        <View style={s.facts} testID="asking-facts">
          <Fact k={MY_WORDS.asking} v={askingText(lot)} />
          <Fact k="Watching" v={String(watchers)} />
          <Fact k="Views" v={String(lot.views || 0)} />
          <Fact k={lot.status === "live" ? MY_WORDS.runsUntil : MY_WORDS.endedOn} v={dateTime(lot.ends_at)} />
        </View>
      ) : lot.status !== "draft" ? (
        <View style={s.facts}>
          <Fact k={lot.status === "sold" ? (lot.sold_price ? "Sold for" : SOLD_BY_OFFER.title) : lot.bid_count ? "Current bid" : "Starting price"} v={lot.status === "sold" && !lot.sold_price ? SOLD_BY_OFFER.card : money(lot.status === "sold" ? lot.sold_price : lot.bid_count ? lot.current_bid : lot.start_price)} />
          <Fact k="Bids" v={String(lot.bid_count)} />
          <Fact k="Watching" v={String(watchers)} />
          <Fact k={lot.status === "live" ? "Closes in" : "Reserve"} v={lot.status === "live" ? countdown(left) : lot.has_reserve ? (lot.reserve_met ? "Met" : "Not met") : "None"} />
        </View>
      ) : null}
      {msg ? <Notice kind={msg.ok ? "ok" : "bad"}>{msg.text}</Notice> : null}

      {lot.status === "draft" ? (
        <Soft style={{ gap: 10 }} testID="draft-finish">
          <T v="strong" style={{ fontSize: 17 }}>You haven't finished this listing.</T>
          <T v="muted">Pick up where you left off: it goes live as soon as you list it.</T>
          <Button testID="draft-continue" title="Finish listing" onPress={() => router.push(`/list?id=${lot.id}`)} />
          <Button kind="soft" title="Delete it" busy={busy} onPress={() => act("/api/listings", { op: "delete", id: lot.id }, "Deleted.", () => router.replace("/sell"))} />
        </Soft>
      ) : null}

      {lot.status === "scheduled" ? (
        <View style={{ gap: 10 }} testID="fee-due">
          <T v="d3">{lot.relisted_from ? "Listing it again." : "One step to go."}</T>
          <T v="muted">Choose how long it runs and how it's shown, then pay from your balance. It goes live straight away.</T>
          <PlanPicker lotId={lot.id} onDone={(r) => { setMsg({ ok: r.live, text: r.message }); void load(); }} />
        </View>
      ) : null}

      {lot.status === "live" ? (
        <View style={{ gap: 10 }}>
          {editState(lot) === "open" ? <Button kind="dark" testID="edit-listing" title="Edit listing" onPress={() => router.push(`/list?id=${lot.id}`)} />
            : editState(lot) === "bids" ? <T v="muted" testID="edit-locked">{EDIT_WORDS.edit_bids}</T> : null}
          {promote ? <PlanPicker lotId={lot.id} onDone={(r) => { setPromote(false); setMsg({ ok: true, text: r.message }); void load(); }} />
            : <Button kind="soft" testID="promote" title="Promote it or change the subtitle" onPress={() => setPromote(true)} />}
          {lot.has_reserve ? <ReserveBox lotId={lot.id} currentBid={Number(lot.current_bid) || 0} bidCount={lot.bid_count} onDone={load} /> : null}
          {asking ? <T v="muted" testID="enquiries-note">{MY_WORDS.enquiriesNote}</T> : null}
          {asking || !lot.bid_count ? <EndBox asking={asking} busy={busy} onEnd={(reason) => act("/api/seller/sale", { action: "end", lotId: lot.id, reason }, MY_WORDS.takenDown(reason === "sold"), () => router.replace("/sell"))} /> : null}
        </View>
      ) : null}

      {open.length || (lot.status === "live" && questions.length) ? (
        <View style={{ gap: 10 }} testID="listing-questions">
          <T v="d3">Questions.</T>
          {open.map((q) => <AnswerBox key={q.id} q={q} onDone={load} />)}
          {questions.filter((q) => q.status === "answered").map((q) => <View key={q.id} style={{ gap: 2 }}><T v="strong">{q.question}</T><T v="muted">{q.answer || ""}</T></View>)}
        </View>
      ) : null}

      {lot.status === "referred" ? (
        <Soft bg={C.sun} style={{ gap: 10 }} testID="referred">
          <T v="strong" style={{ fontSize: 17 }}>{`Bidding ended at ${money(lot.current_bid)}, below your reserve. Decide by ${dateLong(lot.decision_by)}.`}</T>
          <T v="body">If you accept, it's sold: the buyer pays you directly. If you decline (or don't answer in time), offers open.</T>
          <Button testID="accept-referral" kind="dark" title={`Accept ${money(lot.current_bid)}`} busy={busy} onPress={() => act("/api/seller/decide", { lotId: lot.id, action: "accept_referral" }, "Accepted: it's sold. Your buyer has your details.")} />
          <Button kind="white" title="Decline" busy={busy} onPress={() => act("/api/seller/decide", { lotId: lot.id, action: "decline_referral" }, "Declined. Offers are open now.")} />
        </Soft>
      ) : null}
      {lot.status === "offers" ? (
        <Soft bg={C.sun} style={{ gap: 10 }} testID="offers">
          <T v="strong" style={{ fontSize: 17 }}>{`Offers are open until ${dateLong(lot.decision_by)}.`}</T>
          {pending.length === 0 ? <T v="body">No offers yet. We'll tell you as each one arrives.</T> : pending.map((o) => (
            <View key={o.id} style={s.offer}>
              <View style={{ flex: 1 }}><T v="strong" style={{ fontSize: 18 }}>{money(o.amount)}</T><T v="small">{dateTime(o.created_at)}</T></View>
              <Button small kind="dark" title="Accept" busy={busy} onPress={() => act("/api/seller/decide", { lotId: lot.id, action: "accept_offer", offerId: o.id }, "Accepted: it's sold.")} />
              <Button small kind="white" title="Decline" busy={busy} onPress={() => act("/api/seller/decide", { lotId: lot.id, action: "decline_offer", offerId: o.id }, "Declined.")} />
            </View>
          ))}
        </Soft>
      ) : null}

      {lot.status === "sold" && sale ? <SaleBox sale={sale} busy={busy} act={act} /> : null}

      {lot.status === "passed" && asking ? (
        <Soft style={{ gap: 10 }} testID="asking-ended">
          {again ? <LinkText title="It's listed again: see it ›" onPress={() => router.push(again.status === "live" ? `/lot/${again.id}` : `/mylisting/${again.id}`)} /> : (
            <>
              <T v="body">{inTime ? MY_WORDS.ended(renewWindowDays(prices), renewDays(prices)) : MY_WORDS.endedLate}</T>
              <Button testID={`list-again-${lot.id}`} title={inTime ? MY_WORDS.renew : MY_WORDS.listAgain} busy={busy}
                onPress={() => act("/api/seller/sale", { action: "relist", lotId: lot.id }, "It's ready to list again.", (d) => { if (d.lotId) router.replace(`/mylisting/${d.lotId}`); })} />
            </>
          )}
        </Soft>
      ) : lot.status === "passed" ? (
        <Soft style={{ gap: 10 }} testID="passed-next">
          <T v="body">{lot.bid_count ? `Closed at ${money(lot.current_bid)}, below your reserve: it didn't sell.` : "Nobody bid this time."} {again ? "" : MARKET_RELIST_LINE}</T>
          {again ? <LinkText title="It's listed again: see it ›" onPress={() => router.push(again.status === "live" ? `/lot/${again.id}` : `/mylisting/${again.id}`)} />
            : <Button testID={`list-again-${lot.id}`} title="List it again" busy={busy} onPress={() => act("/api/seller/sale", { action: "relist", lotId: lot.id }, "It's ready to list again.", (d) => { if (d.lotId) router.replace(`/mylisting/${d.lotId}`); })} />}
        </Soft>
      ) : null}

      {fb ? <FeedbackBox invoiceId={fb.invoice} view={fb.view} other="the buyer" onChange={() => { void load(); }} /> : null}

      {bids.length ? (
        <View style={{ gap: 6 }} testID="mylisting-bids">
          <T v="d3">{`Bids (${bids.length}).`}</T>
          {bids.slice(0, 50).map((b, i) => (
            <View key={i} style={s.bid}>
              <View style={{ flex: 1 }}><BlurName mask={b.bidder_mask} />{b.is_auto ? <T v="small">auto</T> : null}</View>
              <Text style={s.bidAmt}>{money(b.amount)}</Text>
              <T v="small" style={{ width: 128, textAlign: "right" }}>{dateTime(b.created_at)}</T>
            </View>
          ))}
          <T v="small">Bidder names are hidden. Every bidder is authenticated and has a checked mobile number.</T>
        </View>
      ) : null}
    </Screen>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return <View style={s.fact}><T v="small">{k}</T><T v="strong" style={{ fontSize: 17 }}>{v}</T></View>;
}

/** The seller's side of a sale: who bought it, confirming the money arrived, or reporting a sale that fell through. */
function SaleBox({ sale, busy, act }: { sale: Sale; busy: boolean; act: (url: string, body: Record<string, unknown>, ok: string) => Promise<void> }) {
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<string>("no_pay");
  const [note, setNote] = useState("");
  const paid = sale.status === "paid";
  const open = sale.problem?.status === "open";
  return (
    <Soft bg={C.sun} style={{ gap: 10 }} testID="market-sale">
      <T v="strong" style={{ fontSize: 18, lineHeight: 23 }}>{paid ? "Paid. Arrange the pickup with your buyer." : `Sold for ${money(sale.price)}. Your buyer pays you directly${sale.due_at ? ` by ${dateLong(sale.due_at)}` : ""}.`}</T>
      {sale.buyer ? (
        <View style={{ gap: 2 }}>
          <T v="body">Your buyer: <Text style={{ fontFamily: F.bold }}>{sale.buyer.company || sale.buyer.name}</Text>{sale.buyer.company ? ` (${sale.buyer.name})` : ""}</T>
          {sale.buyer.mobile ? <LinkText title={sale.buyer.mobile} onPress={() => Linking.openURL(`tel:${sale.buyer!.mobile}`)} /> : null}
          {sale.buyer.email ? <T v="body" selectable>{sale.buyer.email}</T> : null}
        </View>
      ) : null}
      {!paid && sale.buyer_says_paid_at ? <Notice kind="ok">{sale.arrange ? ARRANGE_WORDS.saysPaid : "Your buyer says they've paid. Check your bank account before you confirm."}</Notice> : null}
      {(sale.arrange ? ARRANGE_WORDS.sellerSteps : SELLER_PAID_STEPS).map((x, i) => <T key={x} v="body" style={{ fontSize: 15, lineHeight: 21 }}>{`${i + 1}. ${x}`}</T>)}
      {open ? <T v="body">You've told us the sale has fallen through. We've asked the buyer for their side and will let you know what happens next.</T> : null}
      {!paid && !open ? (
        <>
          <Button testID="confirm-paid" kind="dark" title={sale.arrange ? ARRANGE_WORDS.confirmPaid : "The money's in my account"} busy={busy} onPress={() => act("/api/seller/sale", { action: "confirm_paid", invoiceId: sale.invoice }, "Confirmed. Your buyer now has the pickup address.")} />
          <Button testID="report-problem" kind="white" title="The sale has fallen through" onPress={() => setReporting(!reporting)} />
        </>
      ) : null}
      {reporting && !open ? (
        <View style={{ gap: 8 }}>
          <Segmented options={FAILED_SALE_REASONS.map(([k, l]) => [k, l.replace(/^The buyer /, "").replace(/^I can't reach the buyer$/, "Can't reach them").replace(/^Something else$/, "Other")] as [string, string])} value={reason} onChange={setReason} />
          <Field label="Anything we should know (optional)" value={note} onChangeText={setNote} maxLength={1000} multiline />
          <Button kind="dark" title="Tell Tyrebiter" busy={busy} onPress={() => act("/api/seller/sale", { action: "report", invoiceId: sale.invoice, reason, note }, "Thanks: we've asked the buyer for their side.")} />
          <T v="small">We ask the buyer for their side (they have 2 business days). If we cancel the sale, you list it again free.</T>
        </View>
      ) : null}
    </Soft>
  );
}

/** Lower or remove the reserve while it's live (the engine takes only a lower one). */
function ReserveBox({ lotId, currentBid, bidCount, onDone }: { lotId: number; currentBid: number; bidCount: number; onDone: () => void }) {
  const [reserve, setReserve] = useState<number | null | undefined>(undefined);
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function show() {
    setOpen(true);
    try { const r = await api<{ reserve: number | null }>(`/api/seller/reserve?lot=${lotId}`); setReserve(r.reserve == null ? null : Number(r.reserve)); } catch (e) { setErr(errText(e)); }
  }
  async function save(next: number | null) {
    setBusy(true); setErr("");
    try { await api("/api/seller/reserve", { body: { lotId, reserve: next } }); setOpen(false); onDone(); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  if (!open) return <Pressable accessibilityRole="button" onPress={show}><Text style={s.link}>Lower or remove the reserve</Text></Pressable>;
  return (
    <Soft style={{ gap: 10 }} testID="reserve-box">
      <T v="strong">{reserve === undefined ? "Your reserve…" : reserve == null ? "No reserve." : `Your reserve is ${money(reserve)}.`}</T>
      <T v="small">{`You can lower it or take it off until the auction closes, never raise it. ${bidCount ? `The top bid is ${money(currentBid)}: a reserve at or below it sells to that bidder at the close.` : ""}`}</T>
      <MoneyField label="New reserve" value={value} onChange={setValue} />
      <Button small kind="dark" title="Lower it" busy={busy} disabled={!digits(value)} onPress={() => save(digits(value))} style={{ alignSelf: "flex-start" }} />
      <Button small kind="soft" title="Take the reserve off" busy={busy} onPress={() => save(null)} style={{ alignSelf: "flex-start" }} />
      {err ? <Notice kind="bad">{err}</Notice> : null}
    </Soft>
  );
}

const s = StyleSheet.create({
  thumb: { width: 120, height: 90, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fact: { width: "48.8%", backgroundColor: C.panel, borderRadius: 16, padding: 12, gap: 2 },
  offer: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "rgba(255,255,255,0.7)", borderRadius: 16, padding: 10 },
  bid: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  bidAmt: { fontFamily: F.heavy, fontSize: 16, color: C.ink, fontVariant: ["tabular-nums"] },
  link: { fontFamily: F.bold, fontSize: 15, color: C.blue, paddingVertical: 4 },
});

/** Taking a live listing down (migration 64): an asking price once it's sold (or isn't for sale any more), or an auction
 *  before its first bid. Asked on the screen first; it comes down straight away. */
function EndBox({ asking, busy, onEnd }: { asking: boolean; busy: boolean; onEnd: (reason: "sold" | "not_selling") => void }) {
  const [ask, setAsk] = useState<"sold" | "not_selling" | null>(null);
  if (ask) {
    return (
      <Soft style={{ gap: 10 }} testID="end-ask">
        <T v="body">{ask === "sold" ? MY_WORDS.soldAsk : asking ? MY_WORDS.takeDownAsk : MY_WORDS.takeDownAuction}</T>
        <Button testID="end-yes" kind="dark" title={ask === "sold" ? MY_WORDS.soldIt : MY_WORDS.takeDown} busy={busy} onPress={() => onEnd(ask)} />
        <Button kind="soft" title="No" onPress={() => setAsk(null)} />
      </Soft>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      {asking ? <Button testID="sold-it" title={MY_WORDS.soldIt} onPress={() => setAsk("sold")} /> : null}
      <Button testID="take-down" kind="soft" title={MY_WORDS.takeDown} onPress={() => setAsk("not_selling")} />
    </View>
  );
}
