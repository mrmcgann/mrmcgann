import { useCallback, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { balanceRules, topUpFee, topUpFeeLine, withdrawalPayout, minWithdrawal, type BalanceSettings } from "@/lib/balance";
import { money } from "@/lib/format";
import type { PayBank } from "@/lib/types";
import { api, errText } from "~/lib/api";
import { usePayments } from "~/lib/pay";
import { useSession } from "~/lib/session";
import { Button, Field, Notice, T } from "./kit";
import { PayRows } from "./Deposit";
import { C, F } from "./theme";

// The Tyrebiter balance in the app (migration 50; register section 27): the same rules and words as the website
// (src/components/balance). A card top-up goes through Stripe's own card sheet, so we never see the card number.

export type Method = "card" | "payid" | "bank";
export interface StartedTopup { id: number; amount: number; fee: number; total: number; method: Method; reference: string }
export interface BalanceData {
  balance: number; authenticated_at: string | null; settings: BalanceSettings | null;
  entries: { id: number; kind: string; amount: number; note: string | null; lot_id: number | null; at: string }[];
  pending: { id: number; amount: number; fee: number; total: number; method: Method; reference: string; at: string }[];
  withdrawals: { id: number; amount: number; fee: number; payout: number; status: string; account: string; at: string; paid_at: string | null }[];
}

export const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);
export const TOPUP_WARN = "These are Tyrebiter's own details, for your balance only. We never change them by email, text or phone. Unsure? Call us first.";

/** The member's balance, top-ups waiting and history (GET /api/balance). */
export function useBalance() {
  const [data, setData] = useState<BalanceData | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try { setData(await api<BalanceData>("/api/balance")); setErr(""); } catch (e) { setErr(errText(e)); }
  }, []);
  return { data, err, load };
}

function Chip({ label, on, onPress, testID }: { label: string; on: boolean; onPress: () => void; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[s.chip, on && s.chipOn]}>
      <Text style={[s.chipText, on && { color: "#FFFFFF" }]}>{label}</Text>
    </Pressable>
  );
}

/** Top up: an amount, how to pay, the fee shown before paying. Card: Stripe's sheet (or, where the server can't, its
 *  page); PayID or bank: our details and the reference that matches it. Used by the balance screen and join step 4. */
export function TopUp({ settings, bank, suggested, onDone }: {
  settings?: BalanceSettings | null; bank?: PayBank | null; suggested?: number | null;
  /** paid: on the balance now; otherwise waiting for a transfer */
  onDone?: (r: { paid: boolean; topup: StartedTopup }) => void;
}) {
  const { refresh } = useSession();
  const { pay } = usePayments();
  const r = balanceRules(settings);
  const chips = [r.minTopup, 20, 50, 100].filter((n, i, a) => n >= r.minTopup && a.indexOf(n) === i);
  const [amount, setAmount] = useState(String(Math.max(suggested ?? r.minTopup, r.minTopup)));
  const [method, setMethod] = useState<Method>("card");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [waiting, setWaiting] = useState<StartedTopup | null>(null);
  const n = Math.round(Number(amount.replace(/[^0-9.]/g, "")) * 100) / 100;
  const ok = n >= r.minTopup && n <= r.maxTopup;
  const fee = ok ? topUpFee(n, settings) : 0;
  const bankOn = !!bank && !!bank.bsb && !!bank.account;

  async function go() {
    if (!ok) { setErr(n < r.minTopup ? `Top up at least ${cents(r.minTopup)}.` : `Top up at most ${cents(r.maxTopup)} at a time.`); return; }
    setBusy(true); setErr("");
    try {
      const d = await api<{ topup: StartedTopup; paid?: boolean; clientSecret?: string; url?: string }>("/api/balance",
        { body: { op: "topup", amount: n, method, sheet: method === "card", back: "/account/balance" } });
      if (d.paid) { await refresh(); setBusy(false); onDone?.({ paid: true, topup: d.topup }); return; }
      if (d.clientSecret) {
        const res = await pay(d.clientSecret);
        if ("error" in res) { setBusy(false); setErr(res.error); return; }
        if ("cancelled" in res) { setBusy(false); await api("/api/balance", { body: { op: "cancel-topup", id: d.topup.id } }).catch(() => undefined); return; }
        // Stripe's webhook records it too; this makes it show straight away
        await api("/api/balance", { body: { op: "confirm-intent", intentId: d.clientSecret.split("_secret_")[0] } }).catch(() => undefined);
        await refresh(); setBusy(false); onDone?.({ paid: true, topup: d.topup }); return;
      }
      if (d.url) {
        // an older server: Stripe's own page, then back to the app
        await WebBrowser.openBrowserAsync(d.url);
        await refresh(); setBusy(false); onDone?.({ paid: false, topup: d.topup }); return;
      }
      setBusy(false); setWaiting(d.topup); onDone?.({ paid: false, topup: d.topup });
    } catch (e) { setBusy(false); setErr(errText(e)); }
  }

  if (waiting && bank) {
    return (
      <View style={{ gap: 12 }} testID="topup-waiting">
        <T v="strong" style={{ fontSize: 18 }}>{`Send ${cents(waiting.total)} with the reference ${waiting.reference}.`}</T>
        <PayRows amount={waiting.total} reference={waiting.reference} bank={bank} warn={TOPUP_WARN}
          note="It's on your balance once it arrives: usually within minutes by PayID, or a business day by bank transfer. We'll text you." />
        <Text accessibilityRole="button" onPress={() => setWaiting(null)} style={s.link}>Top up a different way</Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }} testID="topup">
      <View style={{ gap: 8 }}>
        <Text style={s.label}>How much</Text>
        <View style={s.chips}>{chips.map((c) => <Chip key={c} label={cents(c)} on={n === c} onPress={() => setAmount(String(c))} testID={`topup-chip-${c}`} />)}</View>
        <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" testID="topup-amount" accessibilityLabel="Amount in dollars" />
      </View>
      <View style={{ gap: 8 }}>
        <Text style={s.label}>Pay by</Text>
        <View style={s.chips}>
          {([["card", "Card"], ...(bankOn && bank?.payId ? [["payid", "PayID"]] : []), ...(bankOn ? [["bank", "Bank transfer"]] : [])] as [Method, string][]).map(([k, l]) => (
            <Chip key={k} label={l} on={method === k} onPress={() => setMethod(k)} testID={`topup-${k}`} />
          ))}
        </View>
      </View>
      <View style={s.sum}>
        <View style={s.sumRow}><Text style={s.sumK}>Onto your balance</Text><Text style={s.sumV}>{ok ? cents(n) : "–"}</Text></View>
        <View style={s.sumRow}><Text style={s.sumK}>Top-up fee</Text><Text style={s.sumV}>{ok ? cents(fee) : "–"}</Text></View>
        <View style={[s.sumRow, s.sumTotal]}><Text style={[s.sumK, { color: C.ink, fontFamily: F.heavy }]}>You pay</Text><Text style={[s.sumV, { fontSize: 20 }]} testID="topup-total">{ok ? cents(n + fee) : "–"}</Text></View>
        <T v="small">{`${topUpFeeLine(settings)} Including GST.`}</T>
      </View>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <Button testID="topup-go" title={busy ? "One moment…" : ok ? `Top up ${cents(n)}` : "Top up"} busy={busy} disabled={!ok} onPress={go} />
      {method === "card" ? <T v="small">{Platform.OS === "web" ? "Paid on Stripe's secure page." : "Paid in Stripe's secure card sheet."} Tyrebiter never sees or stores your card number.</T> : null}
    </View>
  );
}

/** Take money out of the balance: to the member's bank, less the withdrawal fee. */
export function Withdraw({ data, onDone }: { data: BalanceData; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [bsb, setBsb] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const r = balanceRules(data.settings);
  const min = minWithdrawal(data.settings);
  const n = Math.round(Number(amount.replace(/[^0-9.]/g, "")) * 100) / 100;
  const can = data.balance >= min;
  async function go() {
    setBusy(true); setErr("");
    try {
      await api("/api/balance", { body: { op: "withdraw", amount: n, name, bsb, account } });
      setDone(`Done: ${cents(withdrawalPayout(n, data.settings))} is on its way to your bank, usually within two business days.`);
      setOpen(false); setAmount(""); onDone();
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  if (!open) {
    return (
      <View style={{ gap: 8 }}>
        {done ? <Notice kind="ok">{done}</Notice> : null}
        <Button kind="soft" testID="withdraw-open" title="Take money out" disabled={!can} onPress={() => { setOpen(true); setAmount(String(data.balance)); }} />
        <T v="small">{can ? `To your bank account, less a ${cents(r.withdrawalFee)} fee.` : `You can take money out once your balance is at least ${cents(min)}.`}</T>
      </View>
    );
  }
  return (
    <View style={{ gap: 12 }} testID="withdraw">
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" hint={`Up to ${cents(data.balance)}. You get ${n > r.withdrawalFee ? cents(withdrawalPayout(n, data.settings)) : "–"} after the ${cents(r.withdrawalFee)} fee.`} />
      <Field label="Name on the account" value={name} onChangeText={setName} autoCapitalize="words" />
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Field label="BSB" value={bsb} onChangeText={setBsb} keyboardType="number-pad" maxLength={7} style={{ flex: 1 }} />
        <Field label="Account number" value={account} onChangeText={setAccount} keyboardType="number-pad" maxLength={10} style={{ flex: 1.6 }} />
      </View>
      <T v="small">It has to be an account in your own name: we pay only to the member, never to someone else.</T>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <Button testID="withdraw-go" title={busy ? "One moment…" : `Send ${n > r.withdrawalFee ? cents(withdrawalPayout(n, data.settings)) : ""} to my bank`.replace(/ +to/, " to")} busy={busy} disabled={!(n >= min && n <= data.balance)} onPress={go} />
      <Text accessibilityRole="button" onPress={() => setOpen(false)} style={s.link}>Cancel</Text>
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: F.bold, fontSize: 15, color: C.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 40, borderRadius: 20, paddingHorizontal: 16, backgroundColor: C.panel, justifyContent: "center" },
  chipOn: { backgroundColor: C.ink },
  chipText: { fontFamily: F.bold, fontSize: 15, color: C.ink },
  sum: { borderRadius: 20, backgroundColor: C.panel, padding: 16, gap: 8 },
  sumRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  sumTotal: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 8 },
  sumK: { fontFamily: F.semibold, fontSize: 15, color: C.ink2 },
  sumV: { fontFamily: F.heavy, fontSize: 16, color: C.ink, fontVariant: ["tabular-nums"] },
  link: { fontFamily: F.bold, fontSize: 15, color: C.blue, paddingVertical: 6 },
});
