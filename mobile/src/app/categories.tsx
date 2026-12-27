import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { CAT } from "@/lib/vehicles";
import { MARKET_CATEGORIES } from "@/lib/marketplace";
import { pub } from "~/lib/api";
import type { Facets } from "~/lib/types";
import { Screen, T } from "~/ui/kit";
import { CarArt, Icon } from "~/ui/art";
import { C, F, backdrop } from "~/ui/theme";

/** Every category, in the reference site's order, with how many are live in each (the list the reference site's app shows). */
export default function Categories() {
  const [facets, setFacets] = useState<Facets | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => { try { setFacets(await pub<Facets>("/api/lots/facets")); } catch { /* the list still works */ } }, []);
  useEffect(() => { void load(); }, [load]);
  const total = facets?.cats ? Object.values(facets.cats).reduce((a, b) => a + b, 0) : null;
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} contentStyle={{ gap: 4 }} testID="categories">
      <Pressable accessibilityRole="button" onPress={() => router.push("/search")} style={s.row} testID="cat-all">
        <View style={[s.ic, { backgroundColor: C.ink }]}><Icon name="search" color="#FFFFFF" size={20} /></View>
        <Text style={s.label}>All of Motors</Text>
        <Text style={s.count}>{total != null ? total.toLocaleString("en-AU") : ""}</Text>
        <Icon name="chevron" size={18} color={C.muted} />
      </Pressable>
      {MARKET_CATEGORIES.map((k) => {
        const c = CAT[k];
        if (!c) return null;
        return (
          <Pressable key={k} testID={`catrow-${k}`} accessibilityRole="button" accessibilityLabel={`${c.label}, ${facets?.cats?.[k] || 0} live`} onPress={() => router.push(`/search?cat=${k}`)} style={s.row}>
            <View style={[s.ic, { backgroundColor: backdrop(c.backdrop) }]}><CarArt type={c.silhouette} width={40} /></View>
            <Text style={s.label} numberOfLines={1}>{c.label}</Text>
            <Text style={s.count}>{facets?.cats ? (facets.cats[k] || 0).toLocaleString("en-AU") : ""}</Text>
            <Icon name="chevron" size={18} color={C.muted} />
          </Pressable>
        );
      })}
      <T v="small" style={{ marginTop: 12 }}>Utes and vans are in Cars. Counts are what's live right now.</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  ic: { width: 48, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  label: { flex: 1, fontFamily: F.bold, fontSize: 17, color: C.ink },
  count: { fontFamily: F.semibold, fontSize: 15, color: C.muted, fontVariant: ["tabular-nums"] },
});
