import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CAT } from "@/lib/vehicles";
import { money } from "@/lib/format";
import { FEATURED_LABEL, packagePrice } from "@/lib/listingPlans";
import { pub } from "~/lib/api";
import { photoUrl } from "~/lib/env";
import { useSession } from "~/lib/session";
import type { AppLot, HomeData } from "~/lib/types";
import { Button, Empty, Loading, Notice, Screen, T } from "./kit";
import { CarArt, Icon, LogoMark } from "./art";
import { LotCard, shownPrice } from "./LotCard";
import { useWatch } from "./useWatch";
import { C, F, backdrop, darkBackdrop } from "./theme";

// The Discover tab's category row, the most searched first (the Categories screen lists all 13 in Trade Me's order).
export const DISCOVER_ORDER = ["cars", "trucks", "motorbikes", "boats", "caravans", "car-parts", "trailers", "buses", "specialist-cars", "wrecked-cars", "car-stereos", "horse-floats", "aircraft"];
const TRY: [string, string][] = [["HiLux under 30k", "q=hilux+under+30k"], ["LAMS bikes", "cat=motorbikes&lams=1"], ["Tinnies", "cat=boats&q=tinny"],
  ["Caravans that sleep 4", "cat=caravans&berths=4"], ["Bull bars", "cat=car-parts&q=bull+bar"], ["No reserve", "nores=1"], ["Closing today", "ending=today"]];

/** Where a signed-out member goes to list: join first, then straight back to List an item. */
export const listPath = (signedIn: boolean) => (signedIn ? "/list" : `/join?next=${encodeURIComponent("/list")}`);

/** A listing in a sideways row: photo (or drawing), title, price, and the Featured mark the seller paid for. */
export function MiniCard({ lot, featured }: { lot: AppLot; featured?: boolean }) {
  const cover = lot.cover_url || photoUrl(lot.cover_path);
  const bid = lot.bid_count > 0;
  return (
    <Pressable testID={`mini-${lot.id}`} accessibilityRole="button" accessibilityLabel={`${lot.title}, ${bid ? "current bid" : "starting price"} ${money(shownPrice(lot))}`}
      onPress={() => router.push(`/lot/${lot.id}`)} style={s.mini}>
      <View style={[s.miniStage, { backgroundColor: backdrop(lot.backdrop) }]}>
        {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessibilityIgnoresInvertColors />
          : <View style={{ position: "absolute", left: 0, right: 0, bottom: 14, alignItems: "center" }}><CarArt type={lot.vehicle_type || CAT[lot.category]?.silhouette} width={170} /></View>}
        {featured ? <View style={s.feat}><Text style={s.featText}>{FEATURED_LABEL}</Text></View> : null}
      </View>
      <Text style={s.miniTitle} numberOfLines={2}>{lot.title}</Text>
      <Text style={s.miniPrice}>{money(lot.buy_now_price && !bid ? lot.buy_now_price : shownPrice(lot))}</Text>
      <Text style={s.miniSub} numberOfLines={1}>{lot.buy_now_price && !bid ? "Buy Now" : bid ? `${lot.bid_count} bid${lot.bid_count === 1 ? "" : "s"}` : "Starting price"} · {lot.suburb || lot.state}</Text>
    </Pressable>
  );
}

/** The Discover tab, the Trade Me way: search, the 13 categories with what's live in each, featured listings, closing
 *  soon and just listed, and List an item. */
export function MarketDiscover() {
  const insets = useSafeAreaInsets();
  const { signedIn, config } = useSession();
  const { watched, toggle } = useWatch();
  const [data, setData] = useState<HomeData | null>(null);
  const [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setData(await pub<HomeData>("/api/home")); setErr(""); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const fromPrice = packagePrice("basic", 0, config?.prices);
  const total = data ? Object.values(data.cats || {}).reduce((a, b) => a + b, 0) : null;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <View style={s.top}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><LogoMark size={26} /><Text style={s.word}>tyrebiter</Text></View>
        <Pressable testID="discover-list" accessibilityRole="button" accessibilityLabel="List an item" onPress={() => router.push(listPath(signedIn) as never)} style={s.listBtn}>
          <Icon name="plus" size={18} color="#FFFFFF" strokeWidth={2.6} /><Text style={s.listText}>List an item</Text>
        </Pressable>
      </View>
      <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} contentStyle={{ paddingTop: 6, gap: 26 }} testID="discover">
        {config?.notice ? <Notice>{config.notice}</Notice> : null}
        <Pressable testID="home-search" accessibilityRole="search" accessibilityLabel="Search Tyrebiter" onPress={() => router.push("/search?focus=1")} style={s.search}>
          <Icon name="search" color={C.muted} />
          <Text style={s.searchText} numberOfLines={1}>Search cars, boats, bikes, parts…</Text>
        </Pressable>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -20, marginTop: -12 }}>
          <View style={{ width: 12 }} />
          {TRY.map(([l, q]) => <Pressable key={q} accessibilityRole="button" onPress={() => router.push(`/search?${q}`)} style={s.try}><Text style={s.tryText}>{l}</Text></Pressable>)}
          <View style={{ width: 12 }} />
        </ScrollView>

        <View style={{ gap: 12 }}>
          <View style={s.head}>
            <T v="d3">Motors.</T>
            <Text testID="all-categories" accessibilityRole="button" style={s.more} onPress={() => router.push("/categories")}>All categories ›</Text>
          </View>
          {total != null ? <T v="small" style={{ marginTop: -8 }}>{total.toLocaleString("en-AU")} listings live now</T> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }} style={{ marginHorizontal: -20 }}>
            <View style={{ width: 10 }} />
            {DISCOVER_ORDER.map((k) => {
              const c = CAT[k];
              if (!c) return null;
              const dark = darkBackdrop(c.backdrop);
              return (
                <Pressable key={k} testID={`cat-${k}`} accessibilityRole="button" accessibilityLabel={`${c.label}, ${data?.cats?.[k] || 0} live`} onPress={() => router.push(`/search?cat=${k}`)}
                  style={[s.tile, { backgroundColor: backdrop(c.backdrop) }]}>
                  <View style={{ alignItems: "center", marginTop: 2 }}><CarArt type={c.silhouette} width={112} /></View>
                  <Text style={[s.tileText, dark && { color: "#FFFFFF" }]} numberOfLines={1}>{c.short}</Text>
                  <Text style={[s.tileCount, dark && { color: "rgba(255,255,255,0.82)" }]}>{data ? `${(data.cats[k] || 0).toLocaleString("en-AU")} live` : " "}</Text>
                </Pressable>
              );
            })}
            <View style={{ width: 10 }} />
          </ScrollView>
        </View>

        {err && !data ? <Empty title="Can't reach Tyrebiter." sub={err}><Button title="Try again" onPress={load} /></Empty> : null}
        {!data && !err ? <Loading /> : null}

        {data?.promoted?.length ? (
          <View style={{ gap: 12 }} testID="featured-row">
            <View style={s.head}><T v="d3">Featured.</T><Text style={s.more} onPress={() => router.push("/search")}>See all ›</Text></View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14 }} style={{ marginHorizontal: -20 }}>
              <View style={{ width: 6 }} />
              {data.promoted.map((l) => <MiniCard key={`p${l.id}`} lot={l} featured />)}
              <View style={{ width: 6 }} />
            </ScrollView>
          </View>
        ) : null}

        {data?.ending.length ? (
          <View style={{ gap: 18 }}>
            <View style={s.head}><T v="d3">Closing soon.</T><Text style={s.more} onPress={() => router.push("/search?sort=ending")}>See all ›</Text></View>
            {data.ending.slice(0, 4).map((l) => <LotCard key={l.id} lot={l} watched={watched.has(l.id)} onWatch={toggle} />)}
          </View>
        ) : data ? <Empty title="Nothing's live yet." sub="Be the first: list something today, or save a search and we'll tell you when it's listed." /> : null}

        {data?.fresh.length ? (
          <View style={{ gap: 12 }}>
            <View style={s.head}><T v="d3">Just listed.</T><Text style={s.more} onPress={() => router.push("/search?sort=newest")}>See all ›</Text></View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14 }} style={{ marginHorizontal: -20 }}>
              <View style={{ width: 6 }} />
              {data.fresh.map((l) => <MiniCard key={`n${l.id}`} lot={l} />)}
              <View style={{ width: 6 }} />
            </ScrollView>
          </View>
        ) : null}

        <View style={s.sell}>
          <Text style={s.sellTitle}>Got something <Text style={{ fontFamily: F.serif, color: C.sun }}>to sell?</Text></Text>
          <Text style={s.sellBody}>{`List it from your phone in a few minutes: photos, price, how long it runs. Car parts and stereos are free to list; vehicles from ${money(fromPrice)}. Buyers pay you directly, and there's nothing for buyers to pay us.`}</Text>
          <Button testID="home-sell" kind="white" title="List an item" onPress={() => router.push(listPath(signedIn) as never)} />
        </View>
      </Screen>
    </View>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, height: 56 },
  word: { fontFamily: F.heavy, fontSize: 22, letterSpacing: -0.8, color: C.ink },
  listBtn: { height: 40, borderRadius: 20, paddingHorizontal: 14, backgroundColor: C.blue, flexDirection: "row", alignItems: "center", gap: 6 },
  listText: { fontFamily: F.bold, fontSize: 14, color: "#FFFFFF" },
  search: { height: 56, borderRadius: 28, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, borderWidth: 1, borderColor: C.line, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  searchText: { fontFamily: F.medium, fontSize: 16, color: C.muted, flex: 1 },
  try: { height: 36, borderRadius: 18, paddingHorizontal: 14, backgroundColor: C.panel, justifyContent: "center" },
  tryText: { fontFamily: F.semibold, fontSize: 14, color: C.ink },
  head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  more: { fontFamily: F.bold, fontSize: 16, color: C.blue },
  tile: { width: 136, height: 122, borderRadius: 22, padding: 12, justifyContent: "flex-end", overflow: "hidden" },
  tileText: { fontFamily: F.heavy, fontSize: 15, color: C.ink, letterSpacing: -0.3 },
  tileCount: { fontFamily: F.semibold, fontSize: 12, color: "rgba(29,29,31,0.7)" },
  mini: { width: 220, gap: 4 },
  miniStage: { height: 148, borderRadius: 22, overflow: "hidden", marginBottom: 6 },
  feat: { position: "absolute", top: 10, left: 10, height: 26, borderRadius: 13, paddingHorizontal: 10, backgroundColor: C.ink, justifyContent: "center" },
  featText: { fontFamily: F.heavy, fontSize: 12, color: "#FFFFFF" },
  miniTitle: { fontFamily: F.bold, fontSize: 15, lineHeight: 19, color: C.ink },
  miniPrice: { fontFamily: F.heavy, fontSize: 17, color: C.ink, fontVariant: ["tabular-nums"] },
  miniSub: { fontFamily: F.medium, fontSize: 13, color: C.muted },
  sell: { backgroundColor: C.ink, borderRadius: 28, padding: 24, gap: 12 },
  sellTitle: { fontFamily: F.heavy, fontSize: 30, lineHeight: 33, letterSpacing: -1.1, color: "#FFFFFF" },
  sellBody: { fontFamily: F.medium, fontSize: 16, lineHeight: 23, color: "rgba(255,255,255,0.85)" },
});
