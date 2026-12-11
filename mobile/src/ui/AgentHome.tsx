import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CATEGORIES, sellNoun, sellPlace, type CategoryKey } from "@/lib/vehicles";
import { dateTime, money } from "@/lib/format";
import { lotFees, priceBreakdown } from "@/lib/fees";
import { allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { pub } from "~/lib/api";
import { useSession } from "~/lib/session";
import type { HomeData } from "~/lib/types";
import { Button, Empty, Loading, Screen, T, Notice } from "~/ui/kit";
import { CarArt, Icon, LogoMark } from "~/ui/art";
import { LotCard, shownPrice } from "~/ui/LotCard";
import { useWatch } from "~/ui/useWatch";
import { C, F, backdrop, darkBackdrop } from "~/ui/theme";

const TRUCK_TRY: [string, string][] = [["Tipper under $60k", "cat=trucks&type=tipper&max=60000"], ["Prime movers", "cat=trucks&type=prime-mover"], ["Curtainsiders", "cat=trucks&type=curtainsider"], ["Light truck on a car licence", "cat=trucks&lic=C"], ["Tilt trays", "cat=trucks&type=tilt-tray"]];
const TRUCK_TILES: [string, string, string][] = [["prime-mover", "Prime movers", "lime"], ["tipper", "Tippers", "tangerine"], ["curtainsider", "Curtainsiders", "sky"], ["tray", "Tray trucks", "sun"], ["tilt-tray", "Tilt trays", "mint"]];
const TRY: [string, string][] = [["HiLux under 30k", "make=Toyota&model=HiLux&cat=utes&max=30000"], ["LAMS bikes", "cat=motorbikes&lams=1"], ["Caravan sleeps 4", "cat=caravans&berths=4"], ["Tipper on a car licence", "cat=trucks&type=tipper&lic=C"], ["First car under $5k", "cat=cars&max=5000"]];

/** The agent model's home screen (selling.model 'agent'), kept for switching back. */
export function AgentHome() {
  const insets = useSafeAreaInsets();
  const { signedIn, me, config } = useSession();
  const { watched, toggle } = useWatch();
  const [data, setData] = useState<HomeData | null>(null);
  const [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setData(await pub<HomeData>("/api/home")); setErr(""); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const unread = me?.profile?.unread || 0;
  const f = data?.featured;
  // the live room's words only when the auctions run there (auction.format 'live'); the weekly auction closes, like any timed one
  const liveRoom = !!config?.liveOnly && config?.auctionFormat === "live";
  // what we sell and where it's kept (settings selling.categories / selling.states): trucks in Queensland to start
  const sold = (config?.sell?.categories?.length ? config.sell.categories : ["trucks"]) as CategoryKey[];
  const trucksOnly = sold.length === 1 && sold[0] === "trucks";
  const place = sellPlace(config?.sell?.states || ["QLD"]);
  const cats = CATEGORIES.filter((c) => sold.includes(c.key));
  // the featured vehicle's price: its estimate (or bid) and the all-in amount, in the same size
  const ff = f && config?.fees ? lotFees(config.fees, f) : null;
  const fPrice = f ? (f.live_state === "waiting" && hasEstimate(f)
    ? `Estimate ${estimateText(f)}${ff ? ` · All-in ${estimateAllInText(f, ff)}` : ""}`
    : `${f.bid_count ? "Bid" : "Opening bid"} ${money(shownPrice(f))}${ff ? ` · All-in ${allInMoney(priceBreakdown(Number(shownPrice(f)) || 0, ff).total)}` : ""}`) : "";

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <View style={s.top}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><LogoMark size={26} /><Text style={s.word}>tyrebiter</Text></View>
        {signedIn ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Notifications${unread ? `, ${unread} unread` : ""}`} onPress={() => router.push("/notifications")} style={s.iconBtn} hitSlop={6}>
            <Icon name="bell" />
            {unread ? <View style={s.dot}><Text style={s.dotText}>{unread > 9 ? "9+" : unread}</Text></View> : null}
          </Pressable>
        ) : <Button small kind="soft" title="Sign in" onPress={() => router.push("/signin")} />}
      </View>
      <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} contentStyle={{ paddingTop: 8, gap: 26 }} testID="home">
        {config?.notice ? <Notice>{config.notice}</Notice> : null}
        {(data?.live || []).map((x) => (
          <Pressable key={x.slug} testID="home-live" accessibilityRole="button" accessibilityLabel={`Live auction: ${x.title}`} onPress={() => router.push(`/live/${x.slug}`)} style={s.live}>
            <Text style={s.liveTag}>{x.live_status === "running" ? "Live now" : x.live_status === "paused" ? "Live, paused" : `Live auction · ${dateTime(x.starts_at)}`}</Text>
            <Text style={s.liveTitle} numberOfLines={2}>{x.title}</Text>
            <Text style={s.liveSub}>{x.count} {sellNoun(sold)}{x.count === 1 ? "" : "s"} · {x.live_status === "running" || x.live_status === "paused" ? "Join the room ›" : "Bid early ›"}</Text>
          </Pressable>
        ))}
        <View style={{ gap: 12 }}>
          <T v="eyebrow" style={{ color: C.urgent }}>Live auctions · {place}</T>
          {trucksOnly ? <>
            <Text style={s.hero}>Every truck.{"\n"}Properly <Text style={s.heroSerif}>sold.</Text></Text>
            <T v="muted">Live online truck auctions in {place}, with an auction estimate on every listing. Inspect it yourself or send our mobile mechanic, PPSR searched, and always the all-in price.</T>
          </> : <>
            <Text style={s.hero}>Every car.{"\n"}Beautifully <Text style={s.heroSerif}>sold.</Text></Text>
            <T v="muted">Live online auctions for cars, utes, trucks, motorbikes, caravans, boats and machinery in {place}, with an auction estimate on every listing. The seller's photos and video checked by us, PPSR searched, and always the all-in price.</T>
          </>}
        </View>
        <Pressable testID="home-search" accessibilityRole="search" accessibilityLabel={`Search ${sellNoun(sold)}s`} onPress={() => router.push("/search?focus=1")} style={s.search}>
          <Icon name="search" color={C.muted} />
          <Text style={s.searchText} numberOfLines={1}>{trucksOnly ? "Try “tipper under 60k”" : "Try “HiLux under 30k in QLD”"}</Text>
        </Pressable>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -20 }}>
          <View style={{ width: 12 }} />
          {[...(trucksOnly ? TRUCK_TRY : TRY), [liveRoom ? "At auction today" : "Closing today", "ending=today"] as [string, string]].map(([l, q]) => (
            <Pressable key={q} accessibilityRole="button" onPress={() => router.push(`/search?${q}`)} style={s.try}><Text style={s.tryText}>{l}</Text></Pressable>
          ))}
          <View style={{ width: 12 }} />
        </ScrollView>

        <View style={{ gap: 12 }}>
          <T v="h">Browse.</T>
          {trucksOnly ? <View style={s.grid}>
            <Pressable testID="cat-trucks" accessibilityRole="button" accessibilityLabel={`All trucks, ${data?.cats?.trucks || 0} live`} onPress={() => router.push("/search?cat=trucks")} style={[s.tile, { backgroundColor: C.berry }]}>
              <View style={{ alignItems: "center", marginTop: 6 }}><CarArt type="truck" width={118} /></View>
              <Text style={s.tileText} numberOfLines={1}>All trucks</Text>
              <Text style={s.tileCount}>{data ? `${(data.cats.trucks || 0).toLocaleString("en-AU")} live` : " "}</Text>
            </Pressable>
            {TRUCK_TILES.map(([k, label, bg]) => (
              <Pressable key={k} testID={`type-${k}`} accessibilityRole="button" accessibilityLabel={label} onPress={() => router.push(`/search?cat=trucks&type=${k}`)} style={[s.tile, { backgroundColor: backdrop(bg) }]}>
                <View style={{ alignItems: "center", marginTop: 6 }}><CarArt type="truck" width={118} /></View>
                <Text style={[s.tileText, darkBackdrop(bg) && { color: "#FFFFFF" }]} numberOfLines={1}>{label}</Text>
                <Text style={[s.tileCount, darkBackdrop(bg) && { color: "rgba(255,255,255,0.8)" }]}>Browse ›</Text>
              </Pressable>
            ))}
          </View> : <View style={s.grid}>
            {cats.map((c) => (
              <Pressable key={c.key} testID={`cat-${c.key}`} accessibilityRole="button" accessibilityLabel={`${c.label}, ${data?.cats?.[c.key] || 0} live`} onPress={() => router.push(`/search?cat=${c.key}`)} style={[s.tile, { backgroundColor: backdrop(c.backdrop) }]}>
                <View style={{ alignItems: "center", marginTop: 6 }}><CarArt type={c.silhouette} width={118} /></View>
                <Text style={[s.tileText, darkBackdrop(c.backdrop) && { color: "#FFFFFF" }]} numberOfLines={1}>{c.short}</Text>
                <Text style={[s.tileCount, darkBackdrop(c.backdrop) && { color: "rgba(255,255,255,0.8)" }]}>{data ? `${(data.cats[c.key] || 0).toLocaleString("en-AU")} live` : " "}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" onPress={() => router.push("/search?cat=cheap")} style={[s.tile, { backgroundColor: C.berry, justifyContent: "center" }]}>
              <Text style={[s.tileText, { fontSize: 26, lineHeight: 28 }]}>Under{"\n"}$5,000</Text>
              <Text style={s.tileCount}>{data ? `${data.cheap.toLocaleString("en-AU")} live` : " "}</Text>
            </Pressable>
          </View>}
        </View>

        {err && !data ? <Empty title="Can't reach Tyrebiter." sub={err}><Button title="Try again" onPress={load} /></Empty> : null}
        {!data && !err ? <Loading /> : null}

        {f ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Lot of the week: ${f.title}`} onPress={() => router.push(`/lot/${f.id}`)} style={[s.feature, { backgroundColor: backdrop(f.backdrop) }]}>
            <Text style={s.featureTag}>Lot of the week</Text>
            <Text style={[s.featureTitle, darkBackdrop(f.backdrop) && { color: "#FFFFFF" }]}>{f.title}</Text>
            <View style={{ alignItems: "center" }}><CarArt type={f.vehicle_type} width={260} /></View>
            <Text testID="featured-price" style={[s.featurePrice, darkBackdrop(f.backdrop) && { color: "#FFFFFF" }]}>{fPrice}</Text>
            <Text style={[s.featurePlace, darkBackdrop(f.backdrop) && { color: "#FFFFFF" }]}>{f.live_state === "waiting" ? `Live auction · ${dateTime(f.ends_at)} · ` : ""}{f.suburb}, {f.state}</Text>
          </Pressable>
        ) : null}

        {data?.ending.length ? (
          <View style={{ gap: 18 }}>
            <View style={s.head}><T v="d3">{data.ending.some((l) => l.live_state) ? "Up next at auction." : "Ending soonest."}</T><Text style={s.more} onPress={() => router.push("/search")}>See all ›</Text></View>
            {data.ending.map((l) => <LotCard key={l.id} lot={l} watched={watched.has(l.id)} onWatch={toggle} />)}
          </View>
        ) : data ? <Empty title="No live auctions right now." sub={`New ${sellNoun(sold)}s are listed every week. Save a search and we'll tell you first.`} /> : null}

        {data?.fresh.length ? (
          <View style={{ gap: 18 }}>
            <T v="d3">Just listed.</T>
            {data.fresh.map((l) => <LotCard key={`n${l.id}`} lot={l} watched={watched.has(l.id)} onWatch={toggle} compact />)}
          </View>
        ) : null}

        <View style={s.sell}>
          <T v="eyebrow" style={{ color: C.sun }}>Sell with Tyrebiter</T>
          <Text style={s.sellTitle}>Sold properly. <Text style={{ fontFamily: F.serif, color: C.sun }}>{trucksOnly ? "From where it's parked." : "From your driveway."}</Text></Text>
          <Text style={s.sellBody}>Send us photos and a short video from your phone. We check them, auction it live to buyers Australia-wide and handle every enquiry. You're paid once the buyer has paid and collected.</Text>
          <Button testID="home-sell" kind="white" title={`Sell your ${sellNoun(sold)}`} onPress={() => router.push("/appraisal")} />
        </View>
      </Screen>
    </View>
  );
}

const s = StyleSheet.create({
  live: { borderRadius: 24, padding: 18, gap: 4, backgroundColor: C.ink },
  liveTag: { fontFamily: F.heavy, fontSize: 13, color: C.sun },
  liveTitle: { fontFamily: F.heavy, fontSize: 22, lineHeight: 27, letterSpacing: -0.5, color: "#FFFFFF" },
  liveSub: { fontFamily: F.semibold, fontSize: 15, color: "rgba(255,255,255,0.8)" },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, height: 54 },
  word: { fontFamily: F.heavy, fontSize: 22, letterSpacing: -0.8, color: C.ink },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  dot: { position: "absolute", top: 4, right: 2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.berry, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  dotText: { color: "#FFFFFF", fontFamily: F.heavy, fontSize: 10 },
  hero: { fontFamily: F.heavy, fontSize: 44, lineHeight: 44, letterSpacing: -2.2, color: C.ink },
  heroSerif: { fontFamily: F.serif, color: C.blue, letterSpacing: -1 },
  search: { height: 58, borderRadius: 29, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, borderWidth: 1, borderColor: C.line, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  searchText: { fontFamily: F.medium, fontSize: 16, color: C.muted, flex: 1 },
  try: { height: 36, borderRadius: 18, paddingHorizontal: 14, backgroundColor: C.panel, justifyContent: "center" },
  tryText: { fontFamily: F.semibold, fontSize: 14, color: C.ink },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: { width: "48.5%", height: 128, borderRadius: 22, padding: 14, justifyContent: "flex-end", overflow: "hidden" },
  tileText: { fontFamily: F.heavy, fontSize: 17, color: C.ink, letterSpacing: -0.3 },
  tileCount: { fontFamily: F.semibold, fontSize: 12, color: "rgba(29,29,31,0.7)" },
  feature: { borderRadius: 28, padding: 22, gap: 10 },
  featureTag: { alignSelf: "flex-start", backgroundColor: C.ink, color: "#FFFFFF", fontFamily: F.heavy, fontSize: 12, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, overflow: "hidden" },
  featureTitle: { fontFamily: F.heavy, fontSize: 26, lineHeight: 29, letterSpacing: -0.8, color: C.ink },
  featurePrice: { fontFamily: F.bold, fontSize: 16, color: C.ink },
  featurePlace: { fontFamily: F.medium, fontSize: 14, color: C.ink },
  head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  more: { fontFamily: F.bold, fontSize: 16, color: C.blue },
  sell: { backgroundColor: C.ink, borderRadius: 28, padding: 24, gap: 12 },
  sellTitle: { fontFamily: F.heavy, fontSize: 32, lineHeight: 34, letterSpacing: -1.2, color: "#FFFFFF" },
  sellBody: { fontFamily: F.medium, fontSize: 16, lineHeight: 23, color: "rgba(255,255,255,0.85)" },
});
