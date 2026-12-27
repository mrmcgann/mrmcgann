import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import { AUTH_FREE, authenticateLine } from "@/lib/balance";
import { sinceLine, summaryLine, type FeedbackSummary } from "@/lib/feedback";
import { maskMobile } from "@/lib/format";
import { api } from "~/lib/api";
import { APP_VERSION, SITE } from "~/lib/env";
import { supabase } from "~/lib/supabase";
import { useSession } from "~/lib/session";
import { Button, Divider, Row, Screen, Soft, T } from "./kit";
import { Icon, LogoMark } from "./art";
import { cents } from "./Balance";
import { listPath } from "./MarketDiscover";
import { C, F } from "./theme";

const web = (p: string) => () => WebBrowser.openBrowserAsync(`${SITE}${p}`);
const SELLING = ["live", "scheduled", "referred", "offers"];

/** The My Tyrebiter tab (the reference site's account pages): who you are and your feedback, your balance and authentication, List
 *  an item, and what you're buying and selling. */
export function MyTyrebiter() {
  const insets = useSafeAreaInsets();
  const { signedIn, me, refresh, signOut, config } = useSession();
  const [name, setName] = useState<string | null>(null);
  const [summary, setSummary] = useState<FeedbackSummary | null>(null);
  const [since, setSince] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ selling: number; sold: number; drafts: number; won: number; questions: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const uid = me?.user?.id;

  const load = useCallback(async () => {
    if (!uid) return;
    const [nm, lots, inv, qs] = await Promise.all([
      supabase.from("member_names").select("name").eq("user_id", uid).maybeSingle(),
      // row level security: a seller reads their own listings, drafts included (lots_seller_read)
      supabase.from("lots").select("id, status").eq("seller_id", uid).neq("status", "cancelled").limit(500),
      supabase.from("invoices").select("id, status").eq("buyer_id", uid).neq("status", "cancelled").limit(500),
      api<{ questions: { answer: string | null }[] }>("/api/seller/questions").catch(() => ({ questions: [] })),
    ]);
    const handle = (nm.data?.name as string | undefined) || null;
    setName(handle);
    const rows = (lots.data || []) as { status: string }[];
    setCounts({
      selling: rows.filter((l) => SELLING.includes(l.status)).length, sold: rows.filter((l) => l.status === "sold").length,
      drafts: rows.filter((l) => l.status === "draft").length, won: (inv.data || []).length,
      questions: (qs.questions || []).filter((q) => !q.answer).length,
    });
    if (handle) {
      const { data } = await supabase.rpc("member_profile", { p_name: handle, p_limit: 1, p_offset: 0 });
      const prof = data as { summary?: FeedbackSummary; since?: string } | null;
      setSummary(prof?.summary || null); setSince(prof?.since || null);
    }
  }, [uid]);
  useFocusEffect(useCallback(() => { void load(); void refresh(); }, [load, refresh]));

  const help = (
    <View>
      <Row title="Help centre" onPress={web("/help")} />
      <Row title="Terms" onPress={web("/terms")} />
      <Row title="Privacy policy" onPress={web("/privacy")} />
      <Row title="Contact us" sub={config ? `${config.phone} · ${config.supportEmail}` : undefined} onPress={web("/contact")} />
    </View>
  );

  if (!signedIn) {
    return (
      <Screen contentStyle={{ paddingTop: insets.top + 20 }} testID="account">
        <LogoMark size={40} />
        <T v="d2">My Tyrebiter.</T>
        <T v="muted" style={{ fontSize: 17, lineHeight: 24 }}>{`Join free to watch listings, save searches and get alerts. ${AUTH_FREE} To bid, buy, ask sellers questions or list your own, top up once to get authenticated.`}</T>
        <Button testID="account-join" title="Join free" onPress={() => router.push("/join")} />
        <Button kind="soft" title="Sign in" onPress={() => router.push("/signin")} />
        {help}
        <T v="small" style={{ textAlign: "center" }}>Tyrebiter {APP_VERSION}</T>
      </Screen>
    );
  }

  const p = me?.profile;
  const authed = !!p?.authenticated;
  const balance = Number(p?.balance || 0);
  const shown = name || p?.first_name || "You";
  const setup: [number, string, string][] = [
    ...(!p?.details_done ? [[2, "Add your details", "Your name and address"] as [number, string, string]] : []),
    ...(!p?.mobile_verified ? [[3, "Check your mobile", p?.mobile ? `We text a code to ${maskMobile(p.mobile)}` : "We text you a code"] as [number, string, string]] : []),
  ];
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), refresh()]); setRefreshing(false); }} contentStyle={{ paddingTop: insets.top + 20, gap: 18 }} testID="account">
      <T v="d2">My Tyrebiter.</T>
      <Pressable accessibilityRole={name ? "button" : undefined} onPress={name ? web(`/members/${encodeURIComponent(name)}`) : undefined} style={s.who} testID="me-card">
        <View style={s.avatar}><Text style={s.avatarText}>{shown.slice(0, 1).toUpperCase()}</Text></View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={s.name} numberOfLines={1}>{shown}</Text>
            {authed ? <Icon name="star" size={17} color={C.berry} /> : null}
          </View>
          <T v="small">{[authed ? "Authenticated" : "Not authenticated", summary ? summaryLine(summary) : null].filter(Boolean).join(" · ")}</T>
          {since ? <T v="small">{sinceLine(since)}</T> : !name ? <T v="small">Your member name is chosen when you first list.</T> : null}
        </View>
        {name ? <Icon name="chevron" size={18} color={C.muted} /> : null}
      </Pressable>

      <Pressable testID="balance-card" accessibilityRole="button" onPress={() => router.push("/balance")} style={[s.bal, { backgroundColor: authed ? C.ink : C.sun }]}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={[s.balK, authed && { color: "rgba(255,255,255,0.75)" }]}>Tyrebiter balance</Text>
          <Icon name="wallet" size={20} color={authed ? "#FFFFFF" : C.ink} />
        </View>
        <Text style={[s.balV, authed && { color: "#FFFFFF" }]} testID="me-balance">{cents(balance)}</Text>
        {!authed ? <Text style={s.balNote}>{authenticateLine(null).split(". ")[0]}.</Text> : null}
        <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
          <Button small kind={authed ? "white" : "dark"} title={authed ? "Top up" : `Top up ${cents(config?.balance?.minTopup ?? 10)} to authenticate`} onPress={() => router.push("/balance")} testID="me-topup" />
        </View>
      </Pressable>

      <Button testID="me-list" title="List an item" icon={<Icon name="plus" size={20} color="#FFFFFF" strokeWidth={2.6} />} onPress={() => router.push(listPath(true) as never)} />

      {setup.length ? (
        <Soft style={{ gap: 8 }} testID="me-setup">
          <T v="strong" style={{ fontSize: 17 }}>Finish setting up.</T>
          {setup.map(([n, t, d]) => (
            <Pressable key={n} accessibilityRole="button" onPress={() => router.push(`/join?step=${n}&next=/account`)} style={s.step}>
              <View style={{ flex: 1 }}><T v="strong">{t}</T><T v="small">{d}</T></View>
              <Text style={{ fontFamily: F.bold, color: C.blue }}>Finish</Text>
            </Pressable>
          ))}
        </Soft>
      ) : null}
      {p?.suspended ? <Soft bg={C.badBg}><T v="strong">Your account is suspended.</T><T v="body">{`${p.suspended_reason ? `${p.suspended_reason}. ` : ""}Contact us if you think that's a mistake.`}</T></Soft> : null}

      <View>
        <Text style={s.group}>Buying</Text>
        <Row testID="row-watchlist" title="Watchlist" sub="What you're watching and bidding on" badge={p?.watch_count || 0} onPress={() => router.push("/watchlist")} />
        <Row testID="row-won" title="Won" sub="What you've bought, and paying the seller" badge={counts?.won || 0} onPress={() => router.push("/won")} />
        <Row title="Saved searches" sub="We tell you when something new matches" onPress={() => router.push({ pathname: "/watchlist", params: { tab: "searches" } })} />
      </View>
      <View>
        <Text style={s.group}>Selling</Text>
        <Row testID="row-listings" title="My listings" sub={counts ? `${counts.selling} selling · ${counts.sold} sold${counts.drafts ? ` · ${counts.drafts} not finished` : ""}` : "Selling, sold and unfinished"} onPress={() => router.push("/sell")} />
        <Row testID="row-questions" title="Questions to answer" sub="From buyers, on your listings" badge={counts?.questions || 0} onPress={() => router.push({ pathname: "/sell", params: { tab: "questions" } })} />
        <Row title="Your store" sub="A page with your branding, for businesses" onPress={web("/account/store")} />
      </View>
      <View>
        <Text style={s.group}>Account</Text>
        <Row title="Tyrebiter balance" sub={`${cents(balance)} · top up, history, take money out`} onPress={() => router.push("/balance")} />
        <Row title="Notification settings" sub="Outbid, closing soon, questions, saved searches" onPress={() => router.push("/alerts")} />
        <Row title="Account settings" sub="Your details, business details, password" onPress={() => router.push("/settings")} />
        {name ? <Row title="Your feedback" sub={summaryLine(summary)} onPress={web(`/members/${encodeURIComponent(name)}`)} /> : null}
      </View>
      {help}
      <Divider />
      <Button kind="soft" title="Sign out" onPress={signOut} />
      <Text accessibilityRole="button" onPress={() => router.push("/delete-account")} style={s.delete}>Delete my account</Text>
      <T v="small" style={{ textAlign: "center" }}>Tyrebiter {APP_VERSION}</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  who: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.lilac, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: F.heavy, fontSize: 24, color: C.ink },
  name: { fontFamily: F.heavy, fontSize: 21, letterSpacing: -0.4, color: C.ink, flexShrink: 1 },
  bal: { borderRadius: 26, padding: 20, gap: 2 },
  balK: { fontFamily: F.bold, fontSize: 14, color: C.ink2 },
  balV: { fontFamily: F.heavy, fontSize: 38, letterSpacing: -1.4, color: C.ink, fontVariant: ["tabular-nums"] },
  balNote: { fontFamily: F.semibold, fontSize: 14, lineHeight: 20, color: C.ink },
  step: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 },
  group: { fontFamily: F.heavy, fontSize: 13, color: C.muted, marginBottom: 2 },
  delete: { fontFamily: F.bold, fontSize: 15, color: C.badInk, textAlign: "center", padding: 8 },
});
