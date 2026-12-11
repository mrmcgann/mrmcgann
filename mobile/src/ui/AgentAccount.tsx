import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import { dateLong, maskMobile, money } from "@/lib/format";
import { limitLine } from "@/lib/deposits";
import { APP_VERSION, SITE } from "~/lib/env";
import { supabase } from "~/lib/supabase";
import { STEP_NAMES, useSession } from "~/lib/session";
import { Button, Divider, Row, Screen, Soft, T, Tag } from "~/ui/kit";
import { Icon, LogoMark } from "~/ui/art";
import { C, F } from "~/ui/theme";
import { sellNoun, type CategoryKey } from "@/lib/vehicles";

type Inv = { id: string; ref: string; status: string; total: number; created_at: string; lots: { title: string } | null };
const INV_TAG: Record<string, [string, string]> = {
  pending_charge: [C.sun, "Processing"], charging: [C.sun, "Processing"], paid: [C.mint, "Paid"], deposit_paid: [C.sun, "Balance due"], payment_failed: [C.berry, "Payment failed"], cancelled: [C.panel2, "Cancelled"],
};
const web = (p: string) => () => WebBrowser.openBrowserAsync(`${SITE}${p}`);

/** The agent model's account screen (selling.model 'agent'), kept for switching back. */
export function AgentAccount() {
  const insets = useSafeAreaInsets();
  const { signedIn, me, refresh, signOut, config } = useSession();
  const [invoices, setInvoices] = useState<Inv[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const uid = me?.user?.id;
  const load = useCallback(async () => {
    if (!uid) return;
    const { data } = await supabase.from("invoices").select("id, ref, status, total, created_at, lots(title)").eq("buyer_id", uid).order("created_at", { ascending: false }).limit(50);
    setInvoices((data || []) as unknown as Inv[]);
  }, [uid]);
  useFocusEffect(useCallback(() => { void load(); void refresh(); }, [load, refresh]));

  const help = (
    <View>
      <Row title="Help centre" onPress={web("/help")} />
      <Row title="Terms of sale" onPress={web("/terms")} />
      <Row title="Privacy policy" onPress={web("/privacy")} />
      <Row title="Contact us" sub={config ? `${config.phone} · ${config.supportEmail}` : undefined} onPress={web("/contact")} />
    </View>
  );

  if (!signedIn) {
    return (
      <Screen contentStyle={{ paddingTop: insets.top + 20 }} testID="account">
        <LogoMark size={40} />
        <T v="d2">Your next {sellNoun((config?.sell?.categories?.length ? config.sell.categories : ["trucks"]) as CategoryKey[])} is <Text style={{ fontFamily: F.serif, color: C.blue }}>already here.</Text></T>
        <T v="muted" style={{ fontSize: 17, lineHeight: 24 }}>{`Join free to bid, watch vehicles and get outbid alerts. Verify your mobile and ID once and you're ready for every auction. ${config?.fees?.pay_mode === "hold" ? "Add a credit or debit card: nothing is charged to bid." : "No deposit, no card."}`}</T>
        <Button testID="account-join" title="Join free" onPress={() => router.push("/join")} />
        <Button kind="soft" title="Sign in" onPress={() => router.push("/signin")} />
        {help}
        <T v="small" style={{ textAlign: "center" }}>Tyrebiter {APP_VERSION}</T>
      </Screen>
    );
  }

  const p = me?.profile;
  const missing = me?.missing || [];
  const steps: [number, string, boolean, string][] = [
    [2, STEP_NAMES[2], !!p?.details_done, p?.details_done ? `${p.first_name} ${p.last_name}, ${p.suburb} ${p.state}` : "Legal name, date of birth and address"],
    [3, STEP_NAMES[3], !!p?.mobile_verified, p?.mobile_verified ? maskMobile(p.mobile) : "We text you a code"],
    [5, STEP_NAMES[5], p?.id_status === "verified", p?.id_status === "verified" ? "Verified" : p?.id_status === "pending" ? "Checking now" : "A photo of your licence or passport"],
    ...(p?.pay_mode === "transfer" || !p?.pay_mode ? [] : p?.pay_mode === "card"
      ? [[4, "Add a payment card", !!p?.payment_method_id, p?.payment_method_id ? `${p.card_brand} ending ${p.card_last4}` : "Charged only if you win"] as [number, string, boolean, string]]
      : p?.pay_mode === "hold"
      ? [[4, "Credit or debit card", !!p?.payment_ok, p?.payment_method_id ? `${p.card_brand} ending ${p.card_last4}${p.card_expired ? ": expired, add your new card" : ""}` : "Nothing is charged to bid"] as [number, string, boolean, string]]
      : [[4, STEP_NAMES[4], !!p?.payment_ok, `${limitLine(p?.deposit).replace(/\.$/, "")}. Refundable.`] as [number, string, boolean, string]]),
  ];
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), refresh()]); setRefreshing(false); }} contentStyle={{ paddingTop: insets.top + 20 }} testID="account">
      <T v="d2">Hi{p?.first_name ? `, ${p.first_name}` : ""}.</T>
      <T v="muted">{me?.user?.email}</T>

      <Soft bg={missing.length ? C.panel : C.mint}>
        <T v="h">{p?.suspended ? "Your account can't bid." : missing.length ? "Finish verifying to bid." : "You're ready to bid."}</T>
        {p?.suspended ? <T v="body">{`${p.suspended_reason ? `${p.suspended_reason}. ` : ""}Call us if you think that's a mistake.`}</T> : null}
        {steps.map(([n, label, ok, detail], i) => (
          <Pressable key={n} accessibilityRole="button" onPress={() => router.push(n === 4 && p?.pay_mode === "deposit" ? "/deposit" : `/join?step=${n}&next=/account`)} style={s.step} testID={`acct-step-${n}`}>
            <View style={[s.tick, { backgroundColor: ok ? (missing.length ? C.mint : "#FFFFFF") : C.panel2 }]}>{ok ? <Icon name="check" size={14} strokeWidth={3.2} /> : <Text style={{ fontFamily: F.heavy, fontSize: 13 }}>{i + 1}</Text>}</View>
            <View style={{ flex: 1 }}><T v="strong">{label}</T><T v="small">{detail}</T></View>
            <Text style={{ fontFamily: F.bold, color: C.blue }}>{n === 4 && p?.pay_mode === "deposit" ? (ok ? "Manage" : "Add") : n === 4 && p?.pay_mode === "hold" ? (ok ? "Replace" : "Add") : ok ? "Update" : "Finish"}</Text>
          </Pressable>
        ))}
      </Soft>

      <View>
        <Row testID="row-notifications" title="Notifications" sub="Everything we've sent you" badge={p?.unread || 0} onPress={() => router.push("/notifications")} />
        {p?.pay_mode === "deposit" || (p?.deposit?.balance ?? 0) > 0 ? <Row testID="row-deposit" title="Bidding deposit" sub={`${limitLine(p?.deposit)} Top up or withdraw.`} onPress={() => router.push("/deposit")} /> : null}
        <Row title="Alerts" sub="Outbid, ending soon, saved searches: push, SMS or email" onPress={() => router.push("/alerts")} />
        <Row title="Account settings" sub="Business details, password, email" onPress={() => router.push("/settings")} />
        {p?.is_seller ? <Row title="My vehicles for sale" onPress={() => router.push("/sell")} /> : null}
      </View>

      <View style={{ gap: 10 }}>
        <T v="d3">Invoices.</T>
        {invoices === null ? <T v="muted">Loading…</T> : invoices.length === 0 ? <T v="muted">When you win, your tax invoice, payment and collection details appear here.</T> : invoices.map((inv) => {
          const [bg, label] = INV_TAG[inv.status] || [C.panel, inv.status];
          return (
            <Pressable key={inv.id} accessibilityRole="button" onPress={() => router.push(`/invoice/${inv.id}`)} style={s.inv}>
              <View style={{ flex: 1, gap: 2 }}>
                <T v="strong" numberOfLines={1}>{inv.lots?.title || "Vehicle"}</T>
                <T v="small">{inv.ref} · {dateLong(inv.created_at)} · {money(inv.total, true)}</T>
              </View>
              <Tag label={label} color={bg} />
            </Pressable>
          );
        })}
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
  step: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  tick: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  inv: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: C.line },
  delete: { fontFamily: F.bold, fontSize: 15, color: C.badInk, textAlign: "center", padding: 8 },
});
