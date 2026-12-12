import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { favouriteError, FAVOURITE_HINT } from "@/lib/reminders";
import { api, errText } from "~/lib/api";
import { useSession } from "~/lib/session";
import { Icon } from "./art";
import { T } from "./kit";
import { C, F } from "./theme";

/** "Add to favourite sellers" in About the seller (migration 54): the member hears when this seller lists something
 *  new. Signed out, it asks them to sign in; never on their own listing. */
export function FavouriteSellerButton({ name, on: initial, lotId, isSeller, onChange }: { name: string; on: boolean; lotId: number; isSeller: boolean; onChange?: () => void }) {
  const { signedIn } = useSession();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { setOn(initial); }, [initial]);
  if (isSeller) return null;
  async function flip() {
    if (!signedIn) { router.push(`/signin?next=/lot/${lotId}`); return; }
    setBusy(true); setErr("");
    try { await api("/api/favourites", { body: { name, on: !on } }); setOn(!on); onChange?.(); }
    catch (e) { setErr(errText(e) || favouriteError("")); }
    setBusy(false);
  }
  return (
    <View style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: on, busy }} disabled={busy} onPress={flip} testID="fav-seller"
        style={({ pressed }) => [s.btn, on && s.on, pressed && { opacity: 0.8 }]}>
        <Icon name={on ? "heartOn" : "heart"} size={18} color={on ? "#FFFFFF" : C.ink} />
        <Text style={[s.label, on && { color: "#FFFFFF" }]}>{on ? "In your favourite sellers" : "Add to favourite sellers"}</Text>
      </Pressable>
      {err ? <T v="small" style={{ color: C.urgent }}>{err}</T> : <T v="small">{on ? `We'll tell you when ${name} lists something new.` : FAVOURITE_HINT}</T>}
    </View>
  );
}

const s = StyleSheet.create({
  btn: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", height: 42, paddingHorizontal: 16, borderRadius: 21, borderWidth: 2, borderColor: C.ink, backgroundColor: "#FFFFFF" },
  on: { backgroundColor: C.ink },
  label: { fontFamily: F.heavy, fontSize: 15, color: C.ink },
});
