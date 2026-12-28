import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { ago, countdown, money } from "@/lib/format";
import { CAT } from "@/lib/vehicles";
import { api, errText } from "~/lib/api";
import { photoUrl } from "~/lib/env";
import { supabase } from "~/lib/supabase";
import { useSession } from "~/lib/session";
import { Button, Empty, Field, Loading, Notice, Pill, Screen, Soft, T, Tag } from "./kit";
import { CarArt, Icon } from "./art";
import { listPath } from "./MarketDiscover";
import { C, backdrop } from "./theme";
import { SOLD_BY_OFFER } from "@/lib/buyWords";
import { askingText } from "@/lib/priceWays";
import { MY_STATUS_ASKING, MY_WORDS } from "@/lib/sellWords";

export type MyLot = {
  id: number; title: string; status: string; category: string; backdrop: string; cover_path: string | null; vehicle_type: string | null;
  current_bid: number; start_price: number | null; sold_price: number | null; bid_count: number; ends_at: string | null; views: number | null;
  has_reserve: boolean; reserve_met: boolean; buy_now_price: number | null; relisted_from: number | null; created_at: string; decision_by: string | null; live_state: string | null;
  /** an asking price (migration 64): its price, "or near offer", and whether it shows the seller's mobile */
  method?: string | null; asking_price?: number | null; price_type?: string | null; near_offer?: boolean | null; show_phone?: boolean | null;
};
export type SellerQuestion = { id: string; lot_id: number; title: string; question: string; answer: string | null; status: string; at: string; answered_at: string | null };
type Tab = "selling" | "sold" | "unsold" | "drafts" | "questions";

const GROUP: Record<Exclude<Tab, "questions">, string[]> = { selling: ["live", "scheduled", "referred", "offers"], sold: ["sold"], unsold: ["passed"], drafts: ["draft"] };
export const LOT_FIELDS = "id, title, status, category, backdrop, cover_path, vehicle_type, current_bid, start_price, sold_price, bid_count, ends_at, views, has_reserve, reserve_met, buy_now_price, relisted_from, created_at, decision_by, live_state, method, asking_price, price_type, near_offer, show_phone";

/** Where a listing is, in a word and a colour. */
export function statusTag(l: Pick<MyLot, "status" | "has_reserve" | "reserve_met" | "bid_count" | "method">): [string, string] {
  // an asking price (migration 64) ends rather than selling here
  if (l.method === "classified" && MY_STATUS_ASKING[l.status]) return [MY_STATUS_ASKING[l.status][0], C.panel2];
  switch (l.status) {
    case "live": return [l.bid_count ? (l.has_reserve && !l.reserve_met ? "Live · reserve not met" : "Live · bids in") : "Live", C.lime];
    case "scheduled": return ["Paid, not live yet", C.sun];
    case "referred": return ["Decide on the top bid", C.sun];
    case "offers": return ["Offers open", C.sun];
    case "sold": return ["Sold", C.mint];
    case "passed": return ["Didn't sell", C.panel2];
    case "draft": return ["Not finished", C.panel2];
    default: return [l.status, C.panel2];
  }
}

/** A question from a buyer, answered here for everyone to see (migration 51). */
export function AnswerBox({ q, onDone }: { q: SellerQuestion; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function send() {
    setBusy(true); setErr("");
    try { await api("/api/seller/questions", { body: { id: q.id, answer: text } }); onDone(); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  return (
    <Soft style={{ gap: 8 }} testID={`question-${q.id}`}>
      <T v="small">{`${q.title} · asked ${ago(q.at)}`}</T>
      <T v="strong" style={{ fontSize: 17 }}>{q.question}</T>
      <Field label="Your answer" value={text} onChangeText={setText} maxLength={2000} multiline placeholder="Everyone sees it on the listing." error={err || undefined} testID={`answer-${q.id}`} />
      <Button small kind="dark" title={busy ? "Sending…" : "Answer"} busy={busy} disabled={text.trim().length < 2} onPress={send} style={{ alignSelf: "flex-start" }} />
    </Soft>
  );
}

/** My listings (the reference site's Selling, Sold and Unsold), the marketplace's seller screen: each opens its own page with what
 *  to do next. */
export function MarketListings() {
  const { me, signedIn } = useSession();
  const asked = useLocalSearchParams<{ tab?: string }>().tab;
  const [tab, setTab] = useState<Tab>("selling");
  useEffect(() => { if (asked && ["selling", "sold", "unsold", "drafts", "questions"].includes(asked)) setTab(asked as Tab); }, [asked]);
  const [lots, setLots] = useState<MyLot[] | null>(null);
  const [questions, setQuestions] = useState<SellerQuestion[]>([]);
  const [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const uid = me?.user?.id;
  const load = useCallback(async () => {
    if (!uid) { setLots([]); return; }
    const [{ data, error }, qs] = await Promise.all([
      supabase.from("lots").select(LOT_FIELDS).eq("seller_id", uid).neq("status", "cancelled").order("created_at", { ascending: false }).limit(200),
      api<{ questions: SellerQuestion[] }>("/api/seller/questions").catch(() => ({ questions: [] as SellerQuestion[] })),
    ]);
    if (error) setErr("We couldn't load your listings. Pull down to try again.");
    setLots((data || []) as unknown as MyLot[]); setQuestions(qs.questions || []);
  }, [uid]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!signedIn) {
    return <Screen testID="sell"><Empty title="Sign in to see your listings." sub="List anything with tyres: from a set of wheels to a B-double."><Button title="Sign in" onPress={() => router.push("/signin?next=/sell")} /></Empty></Screen>;
  }
  const open = questions.filter((q) => q.status === "open");
  const count = (t: Exclude<Tab, "questions">) => (lots || []).filter((l) => GROUP[t].includes(l.status)).length;
  const shown = tab === "questions" ? [] : (lots || []).filter((l) => GROUP[tab].includes(l.status));
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} testID="sell">
      <Button testID="listings-new" title="List an item" icon={<Icon name="plus" size={20} color="#FFFFFF" strokeWidth={2.6} />} onPress={() => router.push(listPath(true) as never)} />
      {open.length && tab !== "questions" ? (
        <Pressable accessibilityRole="button" onPress={() => setTab("questions")} testID="questions-waiting">
          <Notice><T v="strong" style={{ fontSize: 15 }}>{`${open.length} question${open.length === 1 ? "" : "s"} from buyers to answer. `}<T v="strong" style={{ fontSize: 15, color: C.blue }}>Answer ›</T></T></Notice>
        </Pressable>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 20 }} style={{ marginRight: -20 }}>
        {([["selling", "Selling"], ["sold", "Sold"], ["unsold", "Unsold"], ["drafts", "Drafts"]] as [Exclude<Tab, "questions">, string][]).map(([k, l]) => (
          <Pill key={k} testID={`listings-tabs-${k}`} label={l} on={tab === k} count={lots ? count(k) : undefined} onPress={() => setTab(k)} />
        ))}
        <Pill testID="listings-tabs-questions" label="Questions" on={tab === "questions"} count={open.length || undefined} onPress={() => setTab("questions")} />
      </ScrollView>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      {tab === "questions" ? (
        <View style={{ gap: 12 }} testID="seller-questions">
          {questions.length === 0 ? <T v="muted">No questions yet. When a buyer asks one, we tell you, and you answer it here: everyone sees your answer on the listing.</T> : null}
          {open.map((q) => <AnswerBox key={q.id} q={q} onDone={load} />)}
          {questions.filter((q) => q.status === "answered").map((q) => (
            <Pressable key={q.id} accessibilityRole="button" onPress={() => router.push(`/lot/${q.lot_id}`)} style={s.qa}>
              <T v="small">{`${q.title} · answered ${ago(q.answered_at)}`}</T>
              <T v="strong">{q.question}</T>
              <T v="muted">{q.answer || ""}</T>
            </Pressable>
          ))}
        </View>
      ) : !lots ? <Loading /> : shown.length === 0 ? (
        <Empty title={tab === "selling" ? "Nothing on sale right now." : tab === "sold" ? "Nothing sold yet." : tab === "unsold" ? "Nothing here." : "No unfinished listings."}
          sub={tab === "selling" ? "List something and it goes live as soon as you pay for it." : tab === "unsold" ? "Listings that close without selling show here, with how to list them again." : undefined} />
      ) : shown.map((l) => <ListingRow key={l.id} l={l} />)}
    </Screen>
  );
}

function ListingRow({ l }: { l: MyLot }) {
  const [label, colour] = statusTag(l);
  const cover = photoUrl(l.cover_path);
  const asking = l.method === "classified";
  const price = asking ? Number(l.asking_price ?? l.start_price ?? 0) : l.status === "sold" ? Number(l.sold_price) : l.bid_count ? Number(l.current_bid) : Number(l.start_price || 0);
  const left = l.status === "live" && l.ends_at && !asking ? new Date(l.ends_at).getTime() - Date.now() : 0;
  return (
    <Pressable testID={`mylot-${l.id}`} accessibilityRole="button" accessibilityLabel={`${l.title}, ${label}`} onPress={() => router.push(`/mylisting/${l.id}`)} style={s.row}>
      <View style={[s.thumb, { backgroundColor: backdrop(l.backdrop) }]}>
        {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <CarArt type={l.vehicle_type || CAT[l.category]?.silhouette} width={86} />}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <T v="strong" numberOfLines={2}>{l.title}</T>
        <T v="small">{[l.status === "draft" ? null : !asking && l.status === "sold" && !l.sold_price ? SOLD_BY_OFFER.card : `${asking ? MY_WORDS.asking : l.status === "sold" ? "Sold for" : l.bid_count ? "Current bid" : "Starting price"} ${asking ? askingText(l) : money(price)}`,
          l.status === "live" && !asking ? `${l.bid_count} bid${l.bid_count === 1 ? "" : "s"}` : null, left > 0 ? `closes in ${countdown(left)}` : null].filter(Boolean).join(" · ") || "Pick up where you left off"}</T>
        <Tag label={label} color={colour} />
      </View>
      <Icon name="chevron" size={18} color={C.muted} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 14, alignItems: "center", padding: 12, borderRadius: 22, borderWidth: 1, borderColor: C.line },
  thumb: { width: 96, height: 72, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  qa: { gap: 4, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
});
