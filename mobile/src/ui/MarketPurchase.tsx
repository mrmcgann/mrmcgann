import { useCallback, useEffect, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { PAY_SELLER_STEPS, PAY_SELLER_WARNING } from "@/lib/marketplace";
import { money } from "@/lib/format";
import { PURCHASE } from "@/lib/buyWords";
import { ARRANGE_WORDS } from "@/lib/shipping";
import { api, errText } from "~/lib/api";
import { supabase } from "~/lib/supabase";
import { Button, LinkText, Loading, Notice, Screen, Soft, T } from "./kit";
import { CopyRow } from "./Deposit";
import { FeedbackBox, type SaleFeedbackView } from "./Feedback";
import { C, F } from "./theme";

type Party = { name: string; company: string | null; mobile: string | null; email: string | null } | null;
type Contacts = {
  ref: string; price: number; due_at: string | null; status: string; seller: Party;
  pay: { account_name: string; bsb: string; account_number: string; payid: string | null } | null;
  pickup: { address: string | null; notes: string | null } | null;
  /** the two of them arrange how it's paid (migration 150) */
  arrange?: boolean | null;
} | null;
export type MarketInvoice = {
  id: string; lot_id: number; ref: string; status: string; price: number; due_at: string | null; buyer_says_paid_at?: string | null; cancel_reason?: string | null;
  lots: { title: string; gst_status?: string | null };
};

/** A purchase on the marketplace (migration 44), the app's version of the website's MarketPurchase: the buyer pays the
 *  seller directly, into the account shown here and only here. Not a tax invoice: we aren't the seller. */
export function MarketPurchase({ inv, reload }: { inv: MarketInvoice; reload: () => Promise<void> }) {
  const [c, setC] = useState<Contacts | undefined>(undefined);
  const [fb, setFb] = useState<SaleFeedbackView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    const [{ data: cc }, { data: f }] = await Promise.all([supabase.rpc("sale_contacts", { p_invoice: inv.id }), supabase.rpc("sale_feedback", { p_invoice: inv.id })]);
    setC((cc || null) as Contacts); setFb((f || null) as SaleFeedbackView | null);
  }, [inv.id]);
  useEffect(() => { void load(); }, [load]);

  const awaiting = inv.status === "deposit_paid";
  const paid = inv.status === "paid";
  const who = c?.seller ? (c.seller.company || c.seller.name) : "the seller";
  async function saidPaid() {
    setBusy(true); setErr("");
    try { await api("/api/purchase", { body: { invoiceId: inv.id } }); await reload(); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  if (c === undefined) return <Loading />;
  return (
    <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), reload()]); setRefreshing(false); }} testID="market-purchase">
      <T v="d2">{inv.lots.title}.</T>
      <Soft bg="#FFFFFF" style={{ borderWidth: 1, borderColor: C.line, gap: 6 }} testID="purchase-record">
        <T v="strong" style={{ fontSize: 18 }}>{PURCHASE.record(inv.ref)}</T>
        <T v="body">{PURCHASE.bought(who, inv.price)}</T>
        <T v="small">{`${PURCHASE.gst(inv.lots.gst_status === "inc")} Listing #${inv.lot_id}.`}</T>
        <LinkText title="See the listing ›" onPress={() => router.push(`/lot/${inv.lot_id}`)} />
      </Soft>

      {awaiting && c?.pay ? (
        <Soft bg={C.sun} style={{ gap: 12 }} testID="pay-seller">
          <T v="strong" style={{ fontSize: 20, lineHeight: 25 }}>{PURCHASE.pay(who, inv.price, inv.due_at)}</T>
          <View style={{ gap: 6 }}>
            <CopyRow k="Account name" v={c.pay.account_name} copy={c.pay.account_name} />
            <CopyRow k="BSB" v={c.pay.bsb} copy={c.pay.bsb.replace(/\D/g, "")} />
            <CopyRow k="Account" v={c.pay.account_number} copy={c.pay.account_number.replace(/\D/g, "")} />
            {c.pay.payid ? <CopyRow k="Or PayID" v={c.pay.payid} copy={c.pay.payid} /> : null}
            <CopyRow k="Amount" v={money(inv.price, !Number.isInteger(Number(inv.price)))} copy={String(inv.price)} />
            <CopyRow k="Reference" v={inv.ref} copy={inv.ref} hl />
          </View>
          <View style={s.warn}><T v="body" style={{ fontSize: 14, lineHeight: 20 }}><Text style={{ fontFamily: F.bold }}>Scam warning: </Text>{PAY_SELLER_WARNING}</T></View>
          {PAY_SELLER_STEPS.map((x, i) => <T key={x} v="body" style={{ fontSize: 15, lineHeight: 21 }}>{`${i + 1}. ${x}`}</T>)}
          {inv.buyer_says_paid_at ? <Notice kind="ok">{PURCHASE.saidPaid}</Notice>
            : <Button testID="said-paid" kind="dark" title={PURCHASE.iPaid} busy={busy} onPress={saidPaid} />}
          {err ? <Notice kind="bad">{err}</Notice> : null}
        </Soft>
      ) : null}
      {awaiting && !c?.pay && c?.arrange ? (
        <Soft bg={C.sun} style={{ gap: 12 }} testID="pay-seller">
          <T v="strong" style={{ fontSize: 20, lineHeight: 25 }}>{PURCHASE.pay(who, inv.price, inv.due_at)}</T>
          <T v="body">{ARRANGE_WORDS.lead}</T>
          <View style={s.warn}><T v="body" style={{ fontSize: 14, lineHeight: 20 }}><Text style={{ fontFamily: F.bold }}>Scam warning: </Text>{ARRANGE_WORDS.warning}</T></View>
          {ARRANGE_WORDS.steps.map((x, i) => <T key={x} v="body" style={{ fontSize: 15, lineHeight: 21 }}>{`${i + 1}. ${x}`}</T>)}
          {inv.buyer_says_paid_at ? <Notice kind="ok">{PURCHASE.saidPaid}</Notice>
            : <Button testID="said-paid" kind="dark" title={PURCHASE.iPaid} busy={busy} onPress={saidPaid} />}
          {err ? <Notice kind="bad">{err}</Notice> : null}
        </Soft>
      ) : null}
      {awaiting && !c?.pay && !c?.arrange ? <Notice>{PURCHASE.noAccount}</Notice> : null}

      {(awaiting || paid) && c?.seller ? (
        <Soft style={{ gap: 4 }} testID="seller-contact">
          <T v="strong">{PURCHASE.seller}</T>
          <T v="body">{c.seller.company ? `${c.seller.company} (${c.seller.name})` : c.seller.name}</T>
          {c.seller.mobile ? <LinkText title={c.seller.mobile} onPress={() => Linking.openURL(`tel:${c.seller!.mobile}`)} /> : null}
          {c.seller.email ? <T v="body" selectable>{c.seller.email}</T> : null}
        </Soft>
      ) : null}

      {paid ? (
        <Soft bg={C.mint} style={{ gap: 6 }} testID="pickup">
          <T v="strong" style={{ fontSize: 18 }}>{PURCHASE.paid}</T>
          {c?.pickup?.address ? <T v="body">{PURCHASE.pickup(c.pickup.address, c.pickup.notes)}</T> : null}
          <T v="small">{PURCHASE.rego}</T>
        </Soft>
      ) : null}
      {inv.status === "cancelled" ? <Notice kind="bad">{PURCHASE.cancelled(inv.cancel_reason === "buyer_default")}</Notice> : null}
      {fb && (paid || inv.status === "cancelled") ? <FeedbackBox invoiceId={inv.id} view={fb} other="the seller" onChange={() => { void load(); }} /> : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  warn: { backgroundColor: "rgba(255,255,255,0.7)", borderRadius: 16, padding: 12 },
});
