import { useState } from "react";
import { Linking, View } from "react-native";
import { router } from "expo-router";
import type { Lot } from "@/lib/types";
import { PRICE_WAYS, askingView } from "@/lib/priceWays";
import { ASKING_WORDS as A, listedAgo, saleLines } from "@/lib/buyWords";
import { api, errText } from "~/lib/api";
import { useSession } from "~/lib/session";
import type { MyLotState } from "~/lib/types";
import { Button, Field, Notice, Soft, T, Tag } from "./kit";
import { C } from "./theme";

/** An asking-price listing's box (migration 64), the reference site's way: its price, and the seller's contact instead of
 *  a bid box. Their number shows only to a signed-in member who asks for it, and "Email the seller" sends the message,
 *  the member's name and email to the seller, who replies direct. The website's words (ASKING_WORDS in buyWords.ts). */
export function AskingBox({ lot, mine }: { lot: Lot; mine: MyLotState | null }) {
  const { signedIn } = useSession();
  const [phone, setPhone] = useState<{ phone: string; tel: string } | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneErr, setPhoneErr] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const join = () => router.push(`/join?next=${encodeURIComponent(`/lot/${lot.id}`)}`);
  const listed = lot.status === "live" ? listedAgo(lot.starts_at) : "";
  // a store's sale (migration 67): the price it was for the 28 days before, how much off, and when the sale ends
  const sale = lot.status === "live" ? saleLines(lot) : null;
  const ask = askingView(lot);   // in full, plus GST with the full price too, or on application (migration 164)

  async function showPhone() {
    if (!signedIn) { join(); return; }
    setPhoneBusy(true); setPhoneErr("");
    try { setPhone(await api<{ phone: string; tel: string }>(`/api/lots/${lot.id}/phone`)); }
    catch (e) { setPhoneErr(errText(e)); }
    setPhoneBusy(false);
  }
  async function send() {
    if (!signedIn) { join(); return; }
    setBusy(true); setMsg(null);
    try { await api(`/api/lots/${lot.id}/enquiry`, { body: { message: text } }); setText(""); setMsg({ ok: true, text: A.sent }); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    setBusy(false);
  }

  return (
    <Soft bg="#FFFFFF" style={{ borderWidth: 1, borderColor: C.line, gap: 12 }} testID="asking-box">
      {ask.poa ? null : <T v="small">{A.label}</T>}
      <T v="d2" testID="asking-price">{ask.price}</T>
      {ask.full ? <><T v="small">{PRICE_WAYS.includingLabel}</T><T v="d2">{ask.full}</T></> : null}
      {ask.poa ? <T v="muted">{PRICE_WAYS.poaLead}</T> : null}
      {lot.near_offer && !ask.poa ? <T v="strong" testID="asking-near">{A.nearOffer}</T> : null}
      {sale ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }} testID="asking-was">
          <T v="muted">{sale.was}</T>
          {sale.off ? <Tag label={sale.off} color={C.sun} /> : null}
        </View>
      ) : null}
      {listed ? <T v="small">{listed}</T> : null}
      {sale ? <T v="small" testID="asking-sale-ends">{sale.ends}</T> : null}
      {lot.status !== "live" ? <T v="strong">{A.closed}</T>
        : mine?.is_seller ? <Notice kind="ok" testID="asking-own">{A.own}</Notice>
        : (
          <>
            <T v="strong" style={{ fontSize: 17 }}>{A.contact}</T>
            {lot.show_phone !== false ? (
              <>
                {phone
                  ? <Button title={phone.phone} onPress={() => { void Linking.openURL(`tel:${phone.tel}`); }} testID="asking-phone" />
                  : <Button title={signedIn ? A.phone : A.phoneSignIn} busy={phoneBusy} onPress={showPhone} testID="asking-show-phone" />}
                <T v="small">{A.phoneNote}</T>
                {phoneErr ? <Notice kind="bad">{phoneErr}</Notice> : null}
              </>
            ) : <T v="muted">{A.emailOnly}</T>}
            {signedIn ? (
              <>
                <Field label={A.email} value={text} onChangeText={setText} multiline maxLength={2000} placeholder={A.emailHint} inputStyle={{ backgroundColor: "#FFFFFF", minHeight: 110 }} testID="asking-message" />
                <T v="small">{A.emailLead}</T>
                {msg ? <Notice kind={msg.ok ? "ok" : "bad"} testID="asking-sent">{msg.text}</Notice> : null}
                <Button kind="dark" title={A.send} busy={busy} disabled={text.trim().length < 10} onPress={send} testID="asking-send" />
              </>
            ) : <Button kind="dark" title={A.emailSignIn} onPress={join} testID="asking-email-signin" />}
          </>
        )}
    </Soft>
  );
}

/** Buying safely, for an asking price: the sale is between the buyer and the seller. */
export function AskingSafe() {
  return (
    <Soft testID="asking-safe">
      <T v="strong">{A.safeTitle}</T>
      <T v="muted">{A.buying}</T>
      {A.safety.map((x) => <T key={x} v="body" style={{ fontSize: 15, lineHeight: 21 }}>{`• ${x}`}</T>)}
    </Soft>
  );
}
