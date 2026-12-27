import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { api, errText } from "~/lib/api";
import { askForPush, pushPermission, type PushState } from "~/lib/push";
import { useMarket, useSession } from "~/lib/session";
import { ALERT_KINDS, alertChannels, alertOn } from "@/lib/alerts";
import { isRemindHours, REMIND_HINT, REMIND_SHORT, type RemindHours } from "@/lib/reminders";
import { Button, Notice, Pill, Screen, Soft, T } from "~/ui/kit";
import { C, F } from "~/ui/theme";

type Ch = "push" | "sms" | "email";
type Prefs = Record<string, { sms: boolean; email: boolean; push?: boolean }>;
const KINDS: [string, string, string][] = [
  ["outbid", "Outbid", "The moment someone outbids your maximum."],
  ["ending", "Ending soon", "Watched listings about to close, and offers opening."],
  ["searches", "Saved search matches", "A new vehicle matches one of your searches."],
  ["price_drop", "Price drops", "The Buy Now price drops on a vehicle you're watching."],
  ["won", "Wins, payments and collection", "Always sent: they're about money you owe or are owed."],
  ["marketing", "News and offers", "Occasional. Off unless you turn it on."],
];
// the marketplace (migrations 44 to 52): the reference site's alerts, with questions on listings (migration 51)
const MARKET_KINDS: [string, string, string][] = [
  ["outbid", "Outbid", "The moment someone outbids your maximum."],
  ["ending", "Watchlist reminders", "Something on your watchlist closes soon."],
  ["question", "Questions", "A buyer asks about your listing, or a seller answers you."],
  ["searches", "Saved search matches", "Something new matches one of your searches."],
  ["favourites", "Favourite sellers", "A seller you've saved lists something new."],
  ["price_drop", "Price drops", "The Buy Now price drops on something you're watching."],
  ["won", "Bought and sold", "Always sent: what you've bought or sold, and paying or being paid."],
  ["marketing", "News and featured listings", "Occasional. Off unless you turn it on."],
];
// every kind the server keeps (/api/notify-settings): a kind the member hasn't set does what the database does with it
const ALL_KEYS = [...ALERT_KINDS];
// With every vehicle in a live auction, "ending" is the hour-before reminder and there are no Buy Now prices to drop.
const LIVE_KINDS: [string, string, string][] = KINDS.filter(([k]) => k !== "price_drop")
  .map(([k, label, sub]) => (k === "ending" ? [k, "Coming up", "A watched vehicle is due in the live auction within the hour."] : [k, label, sub]));

/** Which alerts go by push, SMS and email (push is the app's; SMS and email match the website). */
export default function Alerts() {
  const { me, refresh, config } = useSession();
  const market = useMarket();
  const shown = market ? MARKET_KINDS : config?.liveOnly ? LIVE_KINDS : KINDS;
  const [prefs, setPrefs] = useState<Prefs>({});
  // the reminder for the next listing they watch (migration 54): 1, 12 or 24 hours, or none
  const [remind, setRemind] = useState<RemindHours | null>(1);
  useEffect(() => { const d = me?.profile?.remind_default; setRemind(d === null ? null : isRemindHours(d) ? d : 1); }, [me?.profile?.remind_default]);
  const [perm, setPerm] = useState<PushState>("undetermined");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPrefs((me?.profile?.notify || {}) as Prefs); }, [me?.profile?.notify]);
  useEffect(() => { pushPermission().then(setPerm); }, []);

  // the marketplace sends push and email, never a text (migration 55)
  const channels = alertChannels(market) as Ch[];
  const value = (k: string, ch: Ch) => (k === "won" ? ch !== "sms" || !market : alertOn(prefs, k, ch, market));
  const flip = (k: string, ch: Ch) => { if (k === "won") return; setPrefs((p) => ({ ...p, [k]: { sms: alertOn(p, k, "sms", market), email: alertOn(p, k, "email", market), push: alertOn(p, k, "push", market), [ch]: !value(k, ch) } })); setMsg(null); };
  async function save() {
    setBusy(true);
    try {
      const notify = Object.fromEntries(ALL_KEYS.map((k) => [k, { sms: value(k, "sms"), email: value(k, "email"), push: value(k, "push") }]));
      await api("/api/notify-settings", { body: market ? { notify, remindDefault: remind } : { notify } });
      await refresh();
      setMsg({ ok: true, text: "Saved." });
    } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    setBusy(false);
  }
  return (
    <Screen testID="alerts">
      <T v="d3">Alerts.</T>
      {Platform.OS !== "web" ? (
        perm === "granted" ? <Notice kind="ok">Push notifications are on for this phone.</Notice> : (
          <Soft>
            <T v="strong">Get alerts on this phone</T>
            <T v="muted">{market ? "Outbid alerts and closing-soon reminders arrive in seconds by push, so you can bid again before it closes." : "Outbid alerts arrive in seconds by push, so you can raise your bid before the auction ends."}</T>
            {perm === "denied"
              ? <Button small kind="dark" title="Open Settings to allow notifications" onPress={() => Linking.openSettings()} style={{ alignSelf: "flex-start" }} />
              : <Button small kind="dark" title="Turn on notifications" onPress={async () => { await askForPush(); setPerm(await pushPermission()); }} style={{ alignSelf: "flex-start" }} />}
          </Soft>
        )
      ) : null}
      <View style={s.head}>
        <View style={{ flex: 1 }} />
        {channels.map((c) => <Text key={c} style={s.col}>{c === "sms" ? "SMS" : c === "push" ? "Push" : "Email"}</Text>)}
      </View>
      {shown.map(([k, label, sub]) => (
        <View key={k} style={s.row}>
          <View style={{ flex: 1, gap: 2 }}><T v="strong">{label}</T><T v="small">{sub}</T></View>
          {channels.map((ch) => {
            const on = value(k, ch);
            return (
              <Pressable key={ch} accessibilityRole="switch" accessibilityState={{ checked: on, disabled: k === "won" }} accessibilityLabel={`${label} by ${ch}`} onPress={() => flip(k, ch)} style={[s.cell, on && { backgroundColor: k === "won" ? C.panel2 : C.blue }]}>
                <Text style={{ color: on ? (k === "won" ? C.ink : "#FFFFFF") : C.muted, fontFamily: F.heavy, fontSize: 13 }}>{on ? "✓" : ""}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      {market ? (
        <View style={{ gap: 8, paddingTop: 4 }} testID="remind-default">
          <T v="strong">Reminder for things you watch</T>
          <T v="small">{REMIND_HINT}</T>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {REMIND_SHORT.map(([h, label]) => <Pill key={label} label={label} on={remind === h} onPress={() => { setRemind(h); setMsg(null); }} testID={`remind-default-${h ?? "off"}`} />)}
          </View>
        </View>
      ) : null}
      {msg ? <Notice kind={msg.ok ? "ok" : "bad"}>{msg.text}</Notice> : null}
      <Button title="Save" busy={busy} onPress={save} />
      <T v="small">Optional SMS and emails always include a link to change these or unsubscribe.</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  col: { width: 48, textAlign: "center", fontFamily: F.bold, fontSize: 12, color: C.muted },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  cell: { width: 48, height: 36, borderRadius: 12, backgroundColor: C.panel, alignItems: "center", justifyContent: "center" },
});
