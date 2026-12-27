import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ago } from "@/lib/format";
import { api } from "~/lib/api";
import { appPath } from "~/lib/links";
import { setBadge } from "~/lib/push";
import { supabase } from "~/lib/supabase";
import { useMarket, useSession } from "~/lib/session";
import { Button, Empty, Loading, Screen, T } from "~/ui/kit";
import { Icon } from "~/ui/art";
import { C, F } from "~/ui/theme";

type N = { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; channels: string[] };
type IconName = Parameters<typeof Icon>[0]["name"];

// What each kind of alert looks like in the list (the kinds queue_notice writes).
const LOOK: Record<string, [IconName, string]> = {
  outbid: ["tag", C.berry], ending: ["clock", C.sun], won: ["check", C.mint], question: ["chat", C.sky], searches: ["search", C.lime], price_drop: ["tag", C.mint],
  seller: ["box", C.lilac], review: ["star", C.sun], account: ["user", C.panel2], creator: ["star", C.lilac], staff: ["doc", C.panel2],
};

/** The Notifications tab (the reference site's): everything we've sent, newest first, the unread ones marked until it's opened. */
export default function Notifications() {
  const insets = useSafeAreaInsets();
  const { me, signedIn, setUnread } = useSession();
  const market = useMarket();
  const [list, setList] = useState<N[] | null>(null);
  const [unreadIds, setUnreadIds] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const uid = me?.user?.id;
  const load = useCallback(async () => {
    if (!uid) { setList([]); return; }
    const { data } = await supabase.from("notifications").select("id, kind, title, body, link, read_at, created_at, channels").eq("user_id", uid).order("created_at", { ascending: false }).limit(80);
    const rows = (data || []) as N[];
    // keep the "new" marks for this visit, then mark everything read
    setUnreadIds(new Set(rows.filter((n) => !n.read_at).map((n) => n.id)));
    setList(rows);
    if (rows.some((n) => !n.read_at)) await api("/api/notifications/read", { method: "POST" }).catch(() => undefined);
    setUnread(0); void setBadge(0);
  }, [uid, setUnread]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const head = (
    <View style={s.head}>
      <T v="d2">Notifications.</T>
      {signedIn ? <Text accessibilityRole="button" testID="alert-settings" onPress={() => router.push("/alerts")} style={s.settings}>Settings</Text> : null}
    </View>
  );

  if (!signedIn) {
    return (
      <Screen contentStyle={{ paddingTop: insets.top + 20 }} testID="notifications">
        {head}
        <Empty title="Never miss the close." sub={market
          ? "Sign in for alerts when you're outbid, when something you're watching is about to close, when a seller answers your question, and when your saved searches find something new."
          : "Sign in for outbid alerts, auction reminders and updates on what you've won."}>
          <Button title="Sign in" onPress={() => router.push("/signin")} />
          <Button kind="soft" title="Join free" onPress={() => router.push("/join")} />
        </Empty>
      </Screen>
    );
  }

  const fresh = (list || []).filter((n) => unreadIds.has(n.id));
  const earlier = (list || []).filter((n) => !unreadIds.has(n.id));
  const row = (n: N) => {
    const [icon, bg] = LOOK[n.kind] || ["bell", C.panel2];
    const isNew = unreadIds.has(n.id);
    return (
      <Pressable key={n.id} testID={`note-${n.kind}`} accessibilityRole={n.link ? "button" : undefined} onPress={n.link ? () => router.push(appPath(n.link) as never) : undefined}
        style={({ pressed }) => [s.row, isNew && s.rowNew, pressed && n.link ? { opacity: 0.7 } : null]}>
        <View style={[s.ic, { backgroundColor: bg }]}><Icon name={icon} size={18} color={C.ink} /></View>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "baseline" }}>
            <Text style={s.title} numberOfLines={2}>{n.title}</Text>
            <Text style={s.when}>{ago(n.created_at)}</Text>
          </View>
          {n.body ? <Text style={s.body} numberOfLines={3}>{n.body}</Text> : null}
        </View>
        {n.link ? <Icon name="chevron" size={18} color={C.muted} style={{ marginTop: 2 }} /> : null}
      </Pressable>
    );
  };
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} contentStyle={{ paddingTop: insets.top + 20, gap: 14 }} testID="notifications">
      {head}
      {!list ? <Loading /> : list.length === 0 ? (
        <Empty title="Nothing yet." sub={market
          ? "When you're outbid, when something you're watching is about to close, when a seller answers you and when a saved search finds something, it shows up here."
          : "Outbid alerts, wins, payments and collection updates will appear here."}>
          <Button kind="soft" title="Choose what we send" onPress={() => router.push("/alerts")} />
        </Empty>
      ) : (
        <>
          {fresh.length ? <Text style={s.group}>New</Text> : null}
          {fresh.map(row)}
          {fresh.length && earlier.length ? <Text style={s.group}>Earlier</Text> : null}
          {earlier.map(row)}
        </>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
  settings: { fontFamily: F.bold, fontSize: 16, color: C.blue, padding: 6 },
  group: { fontFamily: F.heavy, fontSize: 13, color: C.muted, marginTop: 6 },
  row: { flexDirection: "row", gap: 12, alignItems: "flex-start", paddingVertical: 12, paddingHorizontal: 12, borderRadius: 20, marginHorizontal: -12 },
  rowNew: { backgroundColor: "#EEF2FF" },
  ic: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, fontFamily: F.bold, fontSize: 16, lineHeight: 21, color: C.ink },
  when: { fontFamily: F.semibold, fontSize: 12, color: C.muted },
  body: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.ink2 },
});
