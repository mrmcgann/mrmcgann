import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { countdown, dateTime, money } from "@/lib/format";
import { allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { lotFees, priceBreakdown } from "@/lib/fees";
import { toQueryString, type SearchFilters } from "@/lib/search";
import { CAT } from "@/lib/vehicles";
import { api, errText } from "~/lib/api";
import { photoUrl } from "~/lib/env";
import { supabase } from "~/lib/supabase";
import { useMarket, useNoun, useSession } from "~/lib/session";
import { isMarketLot } from "@/lib/marketplace";
import { sinceLine, summaryLine } from "@/lib/feedback";
import { isRemindHours, REMIND_SHORT, type RemindHours } from "@/lib/reminders";
import { ASKING_WORDS } from "@/lib/buyWords";
import { askingText } from "@/lib/priceWays";
import * as WebBrowser from "expo-web-browser";
import { SITE } from "~/lib/env";
import type { AppLot, FavouriteSeller, Fees } from "~/lib/types";
import { Button, Empty, Loading, Notice, Pill, Screen, Segmented, Soft, T, Tag, useNow } from "~/ui/kit";
import { CarArt } from "~/ui/art";
import { shownPrice } from "~/ui/LotCard";
import { C, F, backdrop } from "~/ui/theme";

type Row = { lot_id: number; remind: boolean; remind_hours?: number; lots: AppLot; watched?: boolean };
type Saved = { id: string; label: string; query: SearchFilters; created_at: string };
type Status = { k: string; t: string; c: string };
type Filter = "all" | "winning" | "outbid" | "won" | "ended";
type Tab = "watch" | "searches" | "sellers";

/** The Watchlists tab (the reference site's): what you're watching and bidding on, with a reminder 1, 12 or 24 hours before each
 *  closes, your saved searches and your favourite sellers (migration 54). */
export default function Watchlist() {
  const insets = useSafeAreaInsets();
  const { signedIn, me, toggleWatch, config } = useSession();
  const noun = useNoun();
  const market = useMarket();
  const [tab, setTab] = useState<Tab>("watch");
  // My Tyrebiter's "Saved searches" opens this tab on them
  const asked = useLocalSearchParams<{ tab?: string }>().tab;
  useEffect(() => { if (asked === "searches" || asked === "watch" || asked === "sellers") setTab(asked); }, [asked]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [maxes, setMaxes] = useState<Map<number, number>>(new Map());
  const [searches, setSearches] = useState<Saved[]>([]);
  const [sellers, setSellers] = useState<FavouriteSeller[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const uid = me?.user?.id;

  // Same queries as the website's watchlist page; row level security keeps them to this member.
  const load = useCallback(async () => {
    if (!uid) return;
    const [w, m, ss, fs] = await Promise.all([
      supabase.from("watchlist").select("lot_id, remind, remind_hours, lots(*)").eq("user_id", uid).order("created_at", { ascending: false }).limit(500),
      supabase.from("max_bids").select("lot_id, max_amount, lots(*)").eq("bidder_id", uid).order("updated_at", { ascending: false }).limit(300),
      supabase.from("saved_searches").select("id, label, query, created_at").eq("user_id", uid).order("created_at", { ascending: false }),
      market ? api<{ sellers: FavouriteSeller[] }>("/api/favourites").catch(() => null) : Promise.resolve(null),
    ]);
    if (w.error || m.error) { setErr("We couldn't load your watchlist. Pull down to try again."); return; }
    const mx = new Map<number, number>(((m.data || []) as unknown as { lot_id: number; max_amount: number }[]).map((x) => [x.lot_id, Number(x.max_amount)]));
    const all: Row[] = ((w.data || []) as unknown as Row[]).filter((r) => r.lots).map((r) => ({ ...r, watched: true }));
    const seen = new Set(all.map((r) => r.lot_id));
    for (const x of (m.data || []) as unknown as { lot_id: number; lots: AppLot }[]) if (x.lots && !seen.has(x.lot_id)) all.push({ lot_id: x.lot_id, remind: false, lots: x.lots });
    all.sort((a, b) => new Date(a.lots.ends_at || 0).getTime() - new Date(b.lots.ends_at || 0).getTime());
    setMaxes(mx); setRows(all); setSearches((ss.data || []) as Saved[]); if (fs) setSellers(fs.sellers || []); setErr("");
  }, [uid, market]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!signedIn) {
    return (
      <Screen contentStyle={{ paddingTop: insets.top + 20 }} testID="watchlist">
        <T v="d2">{market ? "Watchlists." : "Watchlist."}</T>
        <Empty title={`Keep an eye on ${noun}s.`} sub={`Tap the heart on any ${noun} to watch it. We'll remind you before it closes, everything you bid on shows here, and your saved searches live here too. All you need is a free account.`}>
          <Button title="Join free" onPress={() => router.push("/join?next=/watchlist")} />
          <Button kind="soft" title="Sign in" onPress={() => router.push("/signin?next=/watchlist")} />
        </Empty>
      </Screen>
    );
  }

  const status = (l: AppLot): Status => {
    const mx = maxes.get(l.id);
    // an asking price (migration 64): nobody bids; it's listed, then it ends or its seller takes it down
    if (l.method === "classified") return l.status === "live" ? { k: "watch", t: ASKING_WORDS.label, c: C.panel } : { k: "ended", t: l.status === "cancelled" ? "Taken down" : "Ended", c: C.panel2 };
    if (l.status === "sold") return l.winner_id === uid ? { k: "won", t: "Won", c: C.mint } : { k: "ended", t: mx != null ? "Didn't win" : "Sold", c: C.panel2 };
    if (l.status === "referred") return l.leader_id === uid ? { k: "winning", t: "With the seller", c: C.sun } : { k: "ended", t: isMarketLot(l) ? "With the seller" : "Referred", c: C.panel2 };
    if (l.status === "offers") return { k: "ended", t: "Make an offer open", c: C.sun };
    if (l.status !== "live") return { k: "ended", t: isMarketLot(l) ? "Closed" : "Ended", c: C.panel2 };
    // a tender is sealed until it closes: nobody is winning or outbid yet
    if (l.method === "tender") return { k: "watch", t: mx != null ? "Tender in" : "Tender", c: mx != null ? C.lilac : C.panel };
    if (mx == null) return { k: "watch", t: "Not bid yet", c: C.panel };
    return l.leader_id === uid ? { k: "winning", t: "You're winning", c: C.mint } : { k: "outbid", t: "Outbid", c: C.berry };
  };
  const list = (rows || []).filter((r) => filter === "all" || status(r.lots).k === filter);

  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} contentStyle={{ paddingTop: insets.top + 20 }} testID="watchlist">
      <T v="d2">{market ? "Watchlists." : "Watchlist."}</T>
      <Segmented testID="watch-tabs" options={market
        ? [["watch", `Watchlist${rows ? ` ${rows.length}` : ""}`], ["searches", `Searches${searches.length ? ` ${searches.length}` : ""}`], ["sellers", `Sellers${sellers.length ? ` ${sellers.length}` : ""}`]]
        : [["watch", `Watchlist${rows ? ` (${rows.length})` : ""}`], ["searches", `Saved searches${searches.length ? ` (${searches.length})` : ""}`]]} value={tab} onChange={setTab} />
      {err ? <Notice kind="bad">{err}</Notice> : null}
      {tab === "watch" ? <>
      <ScrollRow>
        {([["all", "All"], ["winning", "Winning"], ["outbid", "Outbid"], ["won", "Won"], ["ended", market ? "Closed" : "Ended"]] as [Filter, string][]).map(([k, l]) => (
          <Pill key={k} label={l} on={filter === k} onPress={() => setFilter(k)} count={rows ? rows.filter((r) => k === "all" || status(r.lots).k === k).length : undefined} testID={`wl-filter-${k}`} />
        ))}
      </ScrollRow>
      {!rows ? <Loading /> : list.length === 0 ? (
        <Empty title={filter === "all" ? "Your watchlist is empty." : "Nothing here right now."} sub={`Tap the heart on any ${noun} to keep an eye on it. Anything you bid on is added automatically.`}>
          <Button title={market ? "Discover" : "Browse auctions"} onPress={() => router.push(market ? "/" : "/search")} />
        </Empty>
      ) : list.map((r) => (
        <WatchRow key={r.lot_id} row={r} st={status(r.lots)} fees={config?.fees || null} myMax={maxes.get(r.lot_id) ?? null} onRemind={async (v) => {
          setRows((cur) => cur?.map((x) => (x.lot_id === r.lot_id ? { ...x, remind: v } : x)) || null);
          await api("/api/watch", { body: { lotId: r.lot_id, remind: v } }).catch(() => undefined);
        }} onHours={async (h, always) => {
          setRows((cur) => cur?.map((x) => (x.lot_id === r.lot_id ? { ...x, remind: h !== null, remind_hours: h ?? x.remind_hours } : x)) || null);
          await api("/api/watch", { body: { lotId: r.lot_id, remindHours: h, ...(always ? { always: true } : {}) } });
        }} onRemove={async () => { await toggleWatch(r.lot_id); void load(); }} watchedRow={!maxes.has(r.lot_id)} />
      ))}
      </> : tab === "searches" ? (
      <View style={{ gap: 12 }} testID="saved-searches">
        <T v="muted">{`We'll tell you when a new ${noun} matches. Change how in ${market ? "Notifications › Settings" : "Account › Alerts"}.`}</T>
        {searches.length === 0 ? <Soft><T v="muted">Search for anything and tap “Save search”.</T></Soft> : searches.map((s2, i) => (
          <Pressable key={s2.id} accessibilityRole="button" onPress={() => router.push(`/search?${toQueryString(s2.query || {})}`)} style={[st.saved, { backgroundColor: [C.sun, C.sky, C.lime, C.berry, C.mint, C.lilac][i % 6] }]}>
            <Text style={st.savedLabel}>{s2.label}</Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={st.savedRun}>See matches ›</Text>
              <Text accessibilityRole="button" onPress={async () => {
                try { await api("/api/saved-searches", { method: "DELETE", body: { id: s2.id } }); setSearches((x) => x.filter((y) => y.id !== s2.id)); }
                catch (e) { setErr(errText(e)); }
              }} style={st.savedDel}>Delete</Text>
            </View>
          </Pressable>
        ))}
      </View>
      ) : null}
      {tab === "sellers" ? (
      <View style={{ gap: 12 }} testID="fav-sellers">
        <T v="muted">We tell you when a favourite seller lists something new, at most once a day for each seller.</T>
        {sellers.length === 0 ? <Soft><T v="muted">No favourite sellers yet. On a listing, go to About the seller and tap “Add to favourite sellers”.</T></Soft> : sellers.map((f, i) => (
          <View key={f.name} style={[st.saved, { backgroundColor: [C.sky, C.lime, C.sun, C.mint, C.lilac, C.berry][i % 6] }]} testID={`fav-${f.name}`}>
            <Text style={st.savedLabel}>{f.name}</Text>
            <Text style={st.savedRun}>{[summaryLine(f.summary), sinceLine(f.since)].filter(Boolean).join(" · ")}</Text>
            <Text style={st.savedRun}>{f.live ? `${f.live} listed now` : "Nothing listed right now"}</Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text accessibilityRole="link" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/members/${encodeURIComponent(f.name)}`); }} style={st.savedRun}>See their listings ›</Text>
              <Text accessibilityRole="button" onPress={async () => {
                try { await api("/api/favourites", { body: { name: f.name, on: false } }); setSellers((x) => x.filter((y) => y.name !== f.name)); }
                catch (e) { setErr(errText(e)); }
              }} style={st.savedDel} testID={`fav-remove-${f.name}`}>Remove</Text>
            </View>
          </View>
        ))}
      </View>
      ) : null}
    </Screen>
  );
}

/** A watched listing's reminder (migration 54): off, or 1, 12 or 24 hours before it closes; after a change, "Always use
 *  this" keeps it for the next listing they watch (the reference site's "Always use this option"). */
function RemindChips({ lotId, hours, onHours, onRemove }: { lotId: number; hours: RemindHours | null; onHours: (h: RemindHours | null, always?: boolean) => Promise<void>; onRemove: (() => void) | null }) {
  const [said, setSaid] = useState<"" | "changed" | "always" | "error">("");
  const pick = async (h: RemindHours | null) => {
    if (h === hours) return;
    try { await onHours(h); setSaid("changed"); } catch { setSaid("error"); }
  };
  return (
    <View style={st.remindBox} testID={`remind-${lotId}`}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <T v="strong" style={{ fontSize: 14 }}>Remind me before it closes</T>
        {onRemove ? <Text accessibilityRole="button" onPress={onRemove} style={st.remove}>Remove</Text> : null}
      </View>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {REMIND_SHORT.map(([h, label]) => <Pill key={label} label={label} on={hours === h} onPress={() => { void pick(h); }} testID={`remind-${lotId}-${h ?? "off"}`} />)}
      </View>
      {said === "changed" ? <Text accessibilityRole="button" onPress={async () => { try { await onHours(hours, true); setSaid("always"); } catch { setSaid("error"); } }} style={st.always} testID={`remind-always-${lotId}`}>Always use this</Text>
        : said === "always" ? <T v="small">Saved for everything you watch from now on.</T>
        : said === "error" ? <T v="small" style={{ color: C.urgent }}>Couldn't save that. Try again.</T> : null}
    </View>
  );
}

/** Filter pills in a row that scrolls sideways when it doesn't fit. */
function ScrollRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 20 }} style={{ marginRight: -20 }}>{children}</ScrollView>
  );
}

function WatchRow({ row, st: status, fees, myMax, onRemind, onHours, onRemove, watchedRow }: { row: Row; st: Status; fees: Fees | null; myMax: number | null; onRemind: (v: boolean) => void; onHours: (h: RemindHours | null, always?: boolean) => Promise<void>; onRemove: () => void; watchedRow: boolean }) {
  const l = row.lots;
  const asking = l.method === "classified";
  const price = asking ? Number(l.asking_price ?? l.start_price ?? 0) : shownPrice(l);
  // Every price shows the all-in amount beside it (premium, GST and admin fee, as locked on this vehicle).
  const market = isMarketLot(l);
  const allIn = fees && l.status !== "sold" && !market ? priceBreakdown(Number(price) || 0, lotFees(fees, l)).total : null;
  const live = l.status === "live";
  const waiting = live && l.live_state === "waiting";
  const now = useNow(live);
  const left = new Date(l.ends_at || 0).getTime() - now;
  const cover = photoUrl(l.cover_path);
  return (
    <View style={st.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={l.title} onPress={() => router.push(`/lot/${l.id}`)} style={{ flexDirection: "row", gap: 14 }}>
        <View style={[st.thumb, { backgroundColor: backdrop(l.backdrop) }]}>
          {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <CarArt type={l.vehicle_type || CAT[l.category]?.silhouette} width={100} />}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T v="title" numberOfLines={2}>{l.title}</T>
          <View style={st.pair}>
            <Text style={st.price}>{l.status === "sold" ? `Sold for ${money(price)}` : asking ? askingText(l) : money(price)}</Text>
            {allIn != null ? <Text style={st.price} testID={`wl-allin-${l.id}`}>{allInMoney(allIn)} all-in</Text> : null}
          </View>
          {l.status !== "sold" && fees && hasEstimate(l) && !market ? <Text style={st.bids} testID={`wl-est-${l.id}`}>Estimate {estimateText(l)} · {estimateAllInText(l, lotFees(fees, l))} all-in</Text> : null}
          {asking ? <Text style={st.bids}>{l.near_offer ? `${ASKING_WORDS.label}, ${ASKING_WORDS.nearOffer}` : ASKING_WORDS.label}</Text>
            : <Text style={st.bids}>{l.bid_count === 1 ? `1 ${waiting ? "early " : ""}bid` : `${l.bid_count || 0} ${waiting ? "early " : ""}bids`}{myMax != null && l.status !== "sold" ? ` · your max ${money(myMax)}` : ""}</Text>}
          <Tag label={status.t} color={status.c} />
        </View>
      </Pressable>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <Text style={[st.when, live && !waiting && !asking && left < 3600000 ? { color: C.urgent } : null]}>{asking ? (live ? `Listed until ${dateTime(l.ends_at)}` : status.t) : waiting ? `Live auction · ${dateTime(l.ends_at)}` : live && l.live_state === "open" ? "Up now, live" : live ? `${market ? "Closes" : "Ends"} in ${countdown(left)}` : l.status === "sold" ? "Sold" : l.status === "passed" && !market ? "Passed in" : "Closed"}</Text>
        {live && asking ? <Button small kind="blue" title={ASKING_WORDS.contact} onPress={() => router.push(`/lot/${l.id}`)} testID={`wl-contact-${l.id}`} />
          : live ? <Button small kind={status.k === "watch" ? "soft" : "blue"} title={status.k === "outbid" ? "Bid again" : status.k === "winning" ? "Raise max" : "Bid"} onPress={() => router.push(`/lot/${l.id}`)} /> : null}
      </View>
      {asking ? (watchedRow ? <Text accessibilityRole="button" onPress={onRemove} style={[st.remove, { alignSelf: "flex-end" }]}>Remove</Text> : null)
      : row.watched && live && market && !l.live_state ? (
        <RemindChips lotId={l.id} hours={row.remind && isRemindHours(row.remind_hours) ? row.remind_hours : null} onHours={onHours} onRemove={watchedRow ? onRemove : null} />
      ) : watchedRow && live ? (
        <View style={st.remind}>
          <T v="small" style={{ flex: 1 }}>{l.live_state ? "Remind me before it's up" : market ? "Remind me before it closes" : "Remind me before it ends"}</T>
          <Switch value={row.remind} onValueChange={onRemind} trackColor={{ true: C.blue, false: C.panel2 }} accessibilityLabel={l.live_state ? "Remind me before it's up" : market ? "Remind me before it closes" : "Remind me before it ends"} />
          <Text accessibilityRole="button" onPress={onRemove} style={st.remove}>Remove</Text>
        </View>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  row: { borderRadius: 24, borderWidth: 1, borderColor: C.line, padding: 14, gap: 12 },
  thumb: { width: 112, height: 84, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  price: { fontFamily: F.heavy, fontSize: 20, letterSpacing: -0.4, color: C.ink },
  pair: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 2, alignItems: "baseline" },
  bids: { fontFamily: F.medium, fontSize: 12, color: C.muted },
  when: { fontFamily: F.bold, fontSize: 14, color: C.ink2, fontVariant: ["tabular-nums"] },
  remind: { flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 10 },
  remove: { fontFamily: F.bold, fontSize: 14, color: C.muted },
  remindBox: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 10 },
  always: { fontFamily: F.bold, fontSize: 14, color: C.blue },
  saved: { borderRadius: 22, padding: 18, gap: 10 },
  savedLabel: { fontFamily: F.heavy, fontSize: 18, letterSpacing: -0.3, color: C.ink },
  savedRun: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  savedDel: { fontFamily: F.bold, fontSize: 14, color: C.ink, opacity: 0.7 },
});
