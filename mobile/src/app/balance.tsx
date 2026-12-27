import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { AUTH_UNLOCKS, BALANCE_PAYS, ENTRY_LABEL, METHOD_LABEL, authenticateLine, withdrawLine } from "@/lib/balance";
import { ago, dateLong } from "@/lib/format";
import { api, errText } from "~/lib/api";
import { useSession } from "~/lib/session";
import { Button, Empty, Loading, Notice, Screen, Soft, T } from "~/ui/kit";
import { Icon } from "~/ui/art";
import { TopUp, Withdraw, cents, useBalance } from "~/ui/Balance";
import { C, F } from "~/ui/theme";

/** The Tyrebiter balance (the reference site's account balance): top up, see what came off it, take money out. */
export default function BalanceScreen() {
  const params = useLocalSearchParams<{ next?: string; amount?: string }>();
  const { signedIn, me, refresh } = useSession();
  const { data, err, load } = useBalance();
  const [refreshing, setRefreshing] = useState(false);
  const [msg, setMsg] = useState("");
  useFocusEffect(useCallback(() => { if (signedIn) void load(); }, [signedIn, load]));

  if (!signedIn) {
    return (
      <Screen testID="balance">
        <Empty title="Sign in to see your balance." sub={authenticateLine(null)}>
          <Button title="Sign in" onPress={() => router.push(`/signin?next=${encodeURIComponent("/balance")}`)} />
        </Empty>
      </Screen>
    );
  }
  if (!data) return <Screen testID="balance">{err ? <Empty title="Can't load your balance." sub={err}><Button title="Try again" onPress={load} /></Empty> : <Loading />}</Screen>;

  const authed = !!data.authenticated_at;
  async function cancelTopup(id: number) {
    try { await api("/api/balance", { body: { op: "cancel-topup", id } }); await load(); } catch (e) { setMsg(errText(e)); }
  }
  async function cancelWithdrawal(id: number) {
    try { await api("/api/balance", { body: { op: "cancel-withdrawal", id } }); await Promise.all([load(), refresh()]); } catch (e) { setMsg(errText(e)); }
  }
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), refresh()]); setRefreshing(false); }} testID="balance" keyboard>
      <View style={[s.card, { backgroundColor: authed ? C.ink : C.sun }]}>
        <Text style={[s.cardK, authed && { color: "rgba(255,255,255,0.75)" }]}>Your balance</Text>
        <Text style={[s.cardV, authed && { color: "#FFFFFF" }]} testID="balance-amount">{cents(data.balance)}</Text>
        {authed ? (
          <View style={s.auth}><Icon name="star" size={16} color={C.sun} /><Text style={s.authText}>Authenticated {dateLong(data.authenticated_at)}</Text></View>
        ) : <Text style={s.cardSub}>Not authenticated yet</Text>}
      </View>

      {!authed ? (
        <Soft testID="auth-explain" style={{ gap: 8 }}>
          <T v="strong" style={{ fontSize: 17 }}>Get authenticated.</T>
          <T v="body" style={{ fontSize: 15, lineHeight: 22 }}>{authenticateLine(data.settings)}</T>
          {AUTH_UNLOCKS.map((u) => <View key={u} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><Icon name="check" size={16} strokeWidth={3} /><T v="body" style={{ fontSize: 15 }}>{u}</T></View>)}
        </Soft>
      ) : null}

      {msg ? <Notice kind="bad">{msg}</Notice> : null}
      <View style={{ gap: 12 }}>
        <T v="d3">Top up.</T>
        <TopUp settings={data.settings} bank={me?.config?.bank || null} suggested={Number(params.amount) || null} onDone={async ({ paid }) => {
          await Promise.all([load(), refresh()]);
          if (paid && params.next) router.replace(params.next as never);
        }} />
      </View>

      {data.pending.length ? (
        <View style={{ gap: 10 }} testID="pending-topups">
          <T v="h">Waiting for your transfer.</T>
          {data.pending.map((p) => (
            <View key={p.id} style={s.line}>
              <View style={{ flex: 1 }}><T v="strong">{`${cents(p.total)} by ${METHOD_LABEL[p.method] || p.method}`}</T><T v="small">{`Reference ${p.reference} · ${ago(p.at)}`}</T></View>
              <Text accessibilityRole="button" onPress={() => cancelTopup(p.id)} style={s.cancel}>Cancel</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        <T v="d3">Take money out.</T>
        <T v="muted">{withdrawLine(data.settings)}</T>
        <Withdraw data={data} onDone={() => { void load(); void refresh(); }} />
        {data.withdrawals.map((w) => (
          <View key={w.id} style={s.line}>
            <View style={{ flex: 1 }}><T v="strong">{`${cents(w.payout)} to ${w.account}`}</T><T v="small">{w.status === "paid" ? `Paid ${dateLong(w.paid_at)}` : w.status === "requested" ? `Requested ${ago(w.at)}` : w.status === "cancelled" ? "Cancelled" : w.status}</T></View>
            {w.status === "requested" ? <Text accessibilityRole="button" onPress={() => cancelWithdrawal(w.id)} style={s.cancel}>Cancel</Text> : null}
          </View>
        ))}
      </View>

      <View style={{ gap: 6 }} testID="balance-history">
        <T v="d3">History.</T>
        {data.entries.length === 0 ? <T v="muted">Nothing yet. Top-ups and the fees your balance pays show here.</T> : data.entries.map((e) => (
          <View key={e.id} style={s.line}>
            <View style={{ flex: 1 }}>
              <T v="strong">{ENTRY_LABEL[e.kind] || e.kind}</T>
              <T v="small">{[e.note, e.lot_id ? `Listing #${e.lot_id}` : null, ago(e.at)].filter(Boolean).join(" · ")}</T>
            </View>
            <Text style={[s.amt, Number(e.amount) > 0 && { color: "#0B7A47" }]}>{`${Number(e.amount) > 0 ? "+" : "−"}${cents(Math.abs(Number(e.amount)))}`}</Text>
          </View>
        ))}
      </View>
      <T v="small">{BALANCE_PAYS}</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 28, padding: 22, gap: 4 },
  cardK: { fontFamily: F.bold, fontSize: 14, color: C.ink2 },
  cardV: { fontFamily: F.heavy, fontSize: 44, letterSpacing: -1.6, color: C.ink, fontVariant: ["tabular-nums"] },
  cardSub: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  auth: { flexDirection: "row", alignItems: "center", gap: 6 },
  authText: { fontFamily: F.bold, fontSize: 14, color: "#FFFFFF" },
  line: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  cancel: { fontFamily: F.bold, fontSize: 14, color: C.blue, padding: 6 },
  amt: { fontFamily: F.heavy, fontSize: 16, color: C.ink, fontVariant: ["tabular-nums"] },
});
