import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Image } from "expo-image";
import { dateLong, money } from "@/lib/format";
import { CAT } from "@/lib/vehicles";
import { photoUrl } from "~/lib/env";
import { supabase } from "~/lib/supabase";
import { useSession } from "~/lib/session";
import { Button, Empty, Loading, Screen, T, Tag } from "~/ui/kit";
import { CarArt } from "~/ui/art";
import { C, backdrop } from "~/ui/theme";

type Won = {
  id: string; ref: string; status: string; price: number; total: number; created_at: string; due_at: string | null; buyer_says_paid_at: string | null; pay_method: string | null;
  lots: { title: string; backdrop: string; cover_path: string | null; category: string; vehicle_type: string | null } | null;
};

/** What the member has bought (the reference site's "Won"): each one opens its purchase page (the seller's details, paying them,
 *  pickup, feedback). */
export default function WonScreen() {
  const { me } = useSession();
  const [rows, setRows] = useState<Won[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const uid = me?.user?.id;
  const load = useCallback(async () => {
    if (!uid) { setRows([]); return; }
    const { data } = await supabase.from("invoices").select("id, ref, status, price, total, created_at, due_at, buyer_says_paid_at, pay_method, lots(title, backdrop, cover_path, category, vehicle_type)")
      .eq("buyer_id", uid).order("created_at", { ascending: false }).limit(100);
    setRows((data || []) as unknown as Won[]);
  }, [uid]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const tag = (w: Won): [string, string] => {
    if (w.status === "cancelled") return ["Cancelled", C.panel2];
    if (w.status === "paid") return ["Paid", C.mint];
    if (w.pay_method === "direct") return [w.buyer_says_paid_at ? "Waiting for the seller" : "Pay the seller", C.sun];
    return [w.status === "deposit_paid" ? "Balance due" : "Processing", C.sun];
  };
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} testID="won">
      {!rows ? <Loading /> : rows.length === 0 ? (
        <Empty title="Nothing won yet." sub="When you win an auction or buy something with Buy Now, it shows here with the seller's details and how to pay them.">
          <Button title="Discover" onPress={() => router.push("/")} />
        </Empty>
      ) : rows.map((w) => {
        const [label, colour] = tag(w);
        const cover = photoUrl(w.lots?.cover_path);
        return (
          <Pressable key={w.id} testID={`won-${w.ref}`} accessibilityRole="button" accessibilityLabel={`${w.lots?.title || "Purchase"}, ${label}`} onPress={() => router.push(`/invoice/${w.id}`)} style={s.row}>
            <View style={[s.thumb, { backgroundColor: backdrop(w.lots?.backdrop) }]}>
              {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <CarArt type={w.lots?.vehicle_type || CAT[w.lots?.category || ""]?.silhouette} width={86} />}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <T v="strong" numberOfLines={2}>{w.lots?.title || "Purchase"}</T>
              <T v="small">{`${money(Number(w.pay_method === "direct" ? w.price : w.total))} · ${dateLong(w.created_at)}`}</T>
              <Tag label={label} color={colour} />
            </View>
          </Pressable>
        );
      })}
    </Screen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 14, alignItems: "center", padding: 12, borderRadius: 22, borderWidth: 1, borderColor: C.line },
  thumb: { width: 96, height: 72, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center" },
});
