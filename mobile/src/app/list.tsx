import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { CAT, type CategoryKey } from "@/lib/vehicles";
import { FUELS, TRANSMISSIONS } from "@/lib/sellForm";
import { MARKET_SELLER_ACKS } from "@/lib/marketplace";
import {
  BLANK_LISTING, EDIT_NOTE, EDIT_NOTE_ASKING, LIST_STEPS, PAY_METHODS, PICKUP, SALE_KINDS, STATES, detailFields, editLockHint, editProblem, isPartsCategory,
  listingProblem, stepProblem, suggestTitle, type ListingForm, type PayMethod,
} from "@/lib/listItem";
import { RUN_DAYS_MAX, RUN_DAYS_MIN, classifiedDays, closeAt, closeLabel, hourLabel } from "@/lib/listingPlans";
import { LIST_WORDS as W } from "@/lib/sellWords";
import { phoneShown } from "@/lib/buyWords";
import { moneyAuto } from "@/lib/format";
import { MEMBER_NAME_HINT } from "@/lib/feedback";
import { ApiError, api, errText } from "~/lib/api";
import { SITE, photoUrl } from "~/lib/env";
import { pickPhotos, uploadListingPhoto } from "~/lib/files";
import { supabase } from "~/lib/supabase";
import { useSession } from "~/lib/session";
import { Button, Check, Choice, Empty, Field, Loading, MoneyField, Notice, Screen, Segmented, Soft, T } from "~/ui/kit";
import { CarArt, Icon } from "~/ui/art";
import { DISCOVER_ORDER } from "~/ui/MarketDiscover";
import { PlanPicker } from "~/ui/PlanPicker";
import { C, F, backdrop, darkBackdrop } from "~/ui/theme";

type Step = (typeof LIST_STEPS)[number][0];
type Photo = { id: string; path: string; sort: number };
type Locks = readonly (keyof ListingForm)[];
type SetField = <K extends keyof ListingForm>(k: K, v: ListingForm[K]) => void;
const ORDER = LIST_STEPS.map(([k]) => k);
// a live listing (migration 57): its parts, each a tab, saved together
const EDIT_TABS: [Step, string][] = [["details", "Details"], ["photos", "Photos"], ["price", "Price"], ["delivery", "Pick-up"]];
const DAYS = [3, 5, 7, 10, 14, 21, 30].filter((d) => d >= RUN_DAYS_MIN && d <= RUN_DAYS_MAX);
const HOURS = [9, 12, 17, 18, 19, 20, 21];

function Chip({ label, on, onPress, testID, disabled = false }: { label: string; on: boolean; onPress: () => void; testID?: string; disabled?: boolean }) {
  return (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} onPress={disabled ? undefined : onPress} style={[s.chip, on && s.chipOn, disabled && !on && { opacity: 0.45 }]}>
      <Text style={[s.chipText, on && { color: "#FFFFFF" }]}>{label}</Text>
    </Pressable>
  );
}
function Chips({ children }: { children: React.ReactNode }) {
  return <View style={s.chips}>{children}</View>;
}

/** How it's sold (migration 64): an auction, or an asking price (never for parts). It stays once it's live. */
const isAsking = (f: ListingForm) => f.sale === "classified" && !isPartsCategory(f.category);
function SaleKind({ f, set, locked = false }: { f: ListingForm; set: SetField; locked?: boolean }) {
  const parts = isPartsCategory(f.category);
  const now = isAsking(f) ? "classified" : "auction";
  return (
    <View style={{ gap: 8 }} testID="li-sale">
      <T v="label">{W.saleHow}</T>
      <Chips>{SALE_KINDS.map(([k, label]) => <Chip key={k} label={label} on={now === k} disabled={locked || (k === "classified" && parts)} onPress={() => set("sale", k)} testID={`li-sale-${k}`} />)}</Chips>
      <T v="small">{locked ? W.saleStays : parts ? W.partsAuction : SALE_KINDS.find(([k]) => k === now)![2]}</T>
    </View>
  );
}
/** An asking price, "or near offer", and whether the listing shows the seller's mobile to signed-in members. */
function AskingFields({ f, set, mobile, days }: { f: ListingForm; set: SetField; mobile: string; days: number | null }) {
  return (
    <>
      <MoneyField testID="li-asking" label={W.asking} value={f.asking_price} onChange={(v) => set("asking_price", v)} hint={W.askingHint} />
      <Check checked={f.near_offer} onChange={(v) => set("near_offer", v)} testID="li-near-offer">{W.nearOffer}</Check>
      <Check checked={f.show_phone} onChange={(v) => set("show_phone", v)} testID="li-show-phone">{W.showPhone}</Check>
      <T v="small">{W.showPhoneHint(mobile)}</T>
      {days ? <T v="small" testID="li-asking-runs">{W.askingRuns(days)}</T> : null}
    </>
  );
}

/** List an item, the Trade Me way (migration 52), in the app: a category, the details, photos, the price and how long
 *  it runs, pick-up and payment, then the seller's promises, how it's shown and paying from the balance. It goes live
 *  straight away. The same steps and checks as the website (src/lib/listItem.ts); the server checks them again. */
export default function ListAnItem() {
  const params = useLocalSearchParams<{ id?: string; step?: string }>();
  const { signedIn, me, refresh, config } = useSession();
  // the seller's checked mobile, as an asking-price listing shows it (migration 64)
  const mobile = me?.profile?.mobile ? phoneShown(String(me.profile.mobile)) : "";
  const [id, setId] = useState<number | null>(Number(params.id) || null);
  const [f, setF] = useState<ListingForm>(BLANK_LISTING);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [extra, setExtra] = useState({ address: "", addressNotes: "", memberName: null as string | null, bank: null as null | { name: string; bsb: string; account: string; payid: string } });
  const [step, setStep] = useState<Step>("category");
  const [ready, setReady] = useState(!params.id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ live: boolean; message: string } | null>(null);
  // a live listing being changed until its first bid (migration 57): what stays, when it closes, and the form as it was
  const [edit, setEdit] = useState<{ locks: Locks; closes: string | null; initial: ListingForm } | null>(null);
  const [fee, setFee] = useState<{ due: number; text: string } | null>(null);
  const [saved, setSaved] = useState("");
  const uid = me?.user?.id;

  const loadExtras = useCallback(async () => {
    if (!uid) return;
    const [nm, bk] = await Promise.all([
      supabase.from("member_names").select("name").eq("user_id", uid).maybeSingle(),
      supabase.from("seller_bank").select("account_name, bsb, account_number, payid").eq("seller_id", uid).maybeSingle(),
    ]);
    const b = bk.data as { account_name?: string; bsb?: string; account_number?: string; payid?: string } | null;
    setExtra((x) => ({ ...x, memberName: (nm.data?.name as string | undefined) || null,
      bank: b ? { name: String(b.account_name || ""), bsb: String(b.bsb || ""), account: String(b.account_number || ""), payid: String(b.payid || "") } : null }));
  }, [uid]);

  useEffect(() => {
    if (!signedIn) return;
    void loadExtras();
    if (!params.id) return;
    (async () => {
      try {
        const d = await api<{ id: number; status: string; form: ListingForm; photos: Photo[]; confirmed: boolean; address: string; addressNotes: string;
          edit: { state: string; locks: (keyof ListingForm)[]; closes: string | null } | null }>(`/api/listings?id=${Number(params.id)}`);
        if (d.status !== "draft" && d.edit?.state !== "open") { router.replace(`/mylisting/${d.id}`); return; }
        const form = { ...BLANK_LISTING, ...d.form };
        setId(d.id); setF(form); setPhotos(d.photos || []); setConfirmed(d.confirmed);
        setExtra((x) => ({ ...x, address: d.address || "", addressNotes: d.addressNotes || "" }));
        const asked = ORDER.includes(params.step as Step) ? (params.step as Step) : null;
        if (d.edit) {
          setEdit({ locks: d.edit.locks, closes: d.edit.closes, initial: form });
          setStep(asked && EDIT_TABS.some(([k]) => k === asked) ? asked : "details");
        } else setStep(asked || (d.confirmed ? "confirm" : "details"));
      } catch (e) { setErr(errText(e)); }
      setReady(true);
    })();
  }, [signedIn, params.id, params.step, loadExtras]);

  const set = useCallback(<K extends keyof ListingForm>(k: K, v: ListingForm[K]) => setF((x) => ({ ...x, [k]: v })), []);
  const at = ORDER.indexOf(step);
  const go = (to: Step) => { setErr(""); setStep(to); };

  async function save(next?: Step) {
    const p = stepProblem(step, f);
    if (p) { setErr(p); return false; }
    setBusy(true); setErr("");
    try {
      const r = await api<{ id: number }>("/api/listings", { body: { op: "save", id, step, form: f } });
      setId(r.id);
      if (next) go(next);
      setBusy(false);
      return true;
    } catch (e) { setErr(errText(e)); setBusy(false); return false; }
  }

  async function saveEdit(pay?: number) {
    if (!edit) return;
    const whole = listingProblem(f);
    const problem = whole?.problem || editProblem(edit.initial, f, edit.locks);
    if (problem) {
      if (whole && whole.step !== step) go(whole.step === "category" ? "details" : whole.step);
      setErr(problem); setFee(null); return;
    }
    setBusy(true); setErr(""); setSaved("");
    try {
      const r = await api<{ ok: boolean; paid: number; ends_at: string | null; extended: boolean }>("/api/listings", { body: { op: "edit", id, form: f, ...(pay ? { pay } : {}) } });
      setFee(null);
      setSaved(`Saved: your listing shows the changes now.${Number(r.paid) ? ` ${moneyAuto(Number(r.paid))} came off your balance.` : ""}${r.extended && r.ends_at ? ` It now closes ${closeLabel(r.ends_at, f.state || null)}.` : ""}`);
      if (r.ends_at) setEdit((x) => (x ? { ...x, closes: r.ends_at } : x));
      if (Number(r.paid)) void refresh();
    } catch (e) {
      // a higher price band: the amount to agree to, before it comes off the balance
      if (e instanceof ApiError && e.status === 402 && e.data.code === "edit_fee") setFee({ due: Number(e.data.due), text: errText(e) });
      else { setFee(null); setErr(errText(e)); }
    }
    setBusy(false);
  }

  if (!signedIn) {
    return (
      <Screen testID="list">
        <Empty title="List anything with tyres." sub="Join free, check your mobile and top up once to get authenticated: then list from your phone in a few minutes. Buyers pay you directly.">
          <Button title="Join free" onPress={() => router.push(`/join?next=${encodeURIComponent("/list")}`)} />
          <Button kind="soft" title="Sign in" onPress={() => router.push(`/signin?next=${encodeURIComponent("/list")}`)} />
        </Empty>
      </Screen>
    );
  }
  const p = me?.profile;
  if (p && (!p.details_done || !p.mobile_verified)) {
    return (
      <Screen testID="list">
        <Empty title="First, your details." sub="Add your details and check your mobile number, then come straight back to list.">
          <Button title="Continue" onPress={() => router.push(`/join?step=${!p.details_done ? 2 : 3}&next=${encodeURIComponent(id ? `/list?id=${id}` : "/list")}`)} />
        </Empty>
      </Screen>
    );
  }
  if (!ready) return <Loading />;
  if (done) {
    return (
      <Screen testID="list-done">
        <View style={[s.doneIc, { backgroundColor: done.live ? C.mint : C.sun }]}><Icon name={done.live ? "check" : "clock"} size={34} strokeWidth={3} /></View>
        <T v="d2">{done.live ? "It's live." : "Nearly."}</T>
        <T v="muted" style={{ fontSize: 17, lineHeight: 24 }}>{done.message}</T>
        {done.live && id ? <Button testID="list-see" title="See your listing" onPress={() => router.replace(`/lot/${id}`)} /> : null}
        <Button kind="soft" title="My listings" onPress={() => router.replace("/sell")} />
        <Button kind="soft" title="List another" onPress={() => { setId(null); setF(BLANK_LISTING); setPhotos([]); setConfirmed(false); setDone(null); setStep("category"); }} />
      </Screen>
    );
  }

  if (edit && id) {
    const editNav = (
      <View style={{ gap: 10 }}>
        {err ? <Notice kind="bad" testID="list-error">{err}</Notice> : null}
        {fee ? (
          <Notice testID="li-fee">
            <View style={{ gap: 10 }}>
              <T v="body" style={{ fontSize: 15, lineHeight: 21 }}>{fee.text}</T>
              <Button testID="li-fee-pay" title={busy ? "Saving…" : `Pay ${moneyAuto(fee.due)} and save`} busy={busy} onPress={() => { void saveEdit(fee.due); }} />
              <Button kind="soft" title="Keep the old price" disabled={busy} onPress={() => setFee(null)} />
            </View>
          </Notice>
        ) : null}
        {saved ? <Notice kind="ok" testID="li-saved">{saved}</Notice> : null}
        <Button testID="li-save" title={busy ? "Saving…" : "Save changes"} busy={busy} onPress={() => { void saveEdit(); }} />
        <Text accessibilityRole="button" onPress={() => router.replace(`/mylisting/${id}`)} style={s.link}>‹ Back to your listing</Text>
      </View>
    );
    const buyNowLocked = edit.locks.includes("buy_now");
    const editBody = step === "photos" ? <Photos lotId={id} photos={photos} setPhotos={setPhotos} nav={editNav} />
      : step === "price" && isAsking(f) ? (
        <>
          <T v="d3">Your price.</T>
          <SaleKind f={f} set={set} locked />
          <AskingFields f={f} set={set} mobile={mobile} days={null} />
          {editNav}
        </>
      )
      : step === "price" ? (
        <>
          <T v="d3">Your price.</T>
          <SaleKind f={f} set={set} locked />
          <MoneyField testID="li-start" label="Starting price" value={f.start_price} onChange={(v) => set("start_price", v)} hint="Bidding starts here. Low starting prices draw more bidders." />
          <MoneyField testID="li-reserve" label="Reserve (optional)" value={f.reserve} onChange={(v) => set("reserve", v)} hint="The least you'll take. Buyers don't see it, only whether it's met. A reserve in a higher price band costs the difference to list." />
          <MoneyField testID="li-buynow" label="Buy Now price (optional)" value={f.buy_now} onChange={(v) => set("buy_now", v)} editable={!buyNowLocked}
            hint={buyNowLocked ? editLockHint("buy_now") : "Change it, or clear it to take Buy Now off."} />
          {edit.closes ? <T v="small" testID="li-closes">{`It closes ${closeLabel(edit.closes, f.state || null)}. How long it runs and when it closes can't change once it's live.`}</T> : null}
          {editNav}
        </>
      )
      : step === "delivery" ? <Delivery f={f} set={set} nav={editNav} />
      : <Details f={f} set={set} nav={editNav} locks={edit.locks} editing />;
    return (
      <Screen keyboard testID={`list-edit-${step}`}>
        <T v="d2">Edit your listing.</T>
        <T v="muted">{edit.initial.sale === "classified" ? EDIT_NOTE_ASKING : EDIT_NOTE}</T>
        <Segmented options={EDIT_TABS} value={step} onChange={(k) => go(k)} testID="li-tab" />
        {editBody}
      </Screen>
    );
  }

  const progress = (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 6 }} accessibilityLabel={`Step ${at + 1} of ${ORDER.length}`}>
        {ORDER.map((k, i) => <View key={k} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i < at ? C.mint : i === at ? C.blue : C.panel2 }} />)}
      </View>
      <T v="eyebrow">{`Step ${at + 1} of ${ORDER.length} · ${LIST_STEPS[at][1]}`}</T>
    </View>
  );
  const back = at > 0 ? () => go(ORDER[at - 1]) : () => router.back();
  const nav = (onNext: () => void, label = "Continue") => (
    <View style={{ gap: 10 }}>
      {err ? <Notice kind="bad" testID="list-error">{err}</Notice> : null}
      <Button testID="list-next" title={busy ? "Saving…" : label} busy={busy} onPress={onNext} />
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text accessibilityRole="button" onPress={back} style={s.link}>{at > 0 ? "‹ Back" : "Cancel"}</Text>
        {id && at > 0 && step !== "confirm" ? <Text accessibilityRole="button" onPress={async () => { if (await save()) router.replace("/sell"); }} style={[s.link, { color: C.muted }]}>Save and finish later</Text> : null}
      </View>
    </View>
  );

  let body: React.ReactNode = null;
  if (step === "category") {
    const c = f.category ? CAT[f.category] : null;
    body = (
      <>
        <T v="d3">What are you selling?</T>
        <View style={s.grid}>
          {DISCOVER_ORDER.map((k) => {
            const cat = CAT[k];
            if (!cat) return null;
            const on = f.category === k;
            return (
              <Pressable key={k} testID={`li-cat-${k}`} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => { setF((x) => ({ ...x, category: k as CategoryKey, kind: x.category === k ? x.kind : "" })); setErr(""); }}
                style={[s.tile, { backgroundColor: backdrop(cat.backdrop) }, on && s.tileOn]}>
                <View style={{ alignItems: "center" }}><CarArt type={cat.silhouette} width={96} /></View>
                <Text style={[s.tileText, darkBackdrop(cat.backdrop) && { color: "#FFFFFF" }]} numberOfLines={1}>{cat.short}</Text>
              </Pressable>
            );
          })}
        </View>
        {c ? (
          <View style={{ gap: 8 }} testID="li-kinds">
            <T v="label">{`What kind of ${c.one}?`}</T>
            <Chips>{c.kinds.map(([k, l]) => <Chip key={k} label={l} on={f.kind === k} onPress={() => set("kind", k)} testID={`li-kind-${k}`} />)}</Chips>
          </View>
        ) : null}
        {nav(() => { void save("details"); })}
      </>
    );
  } else if (step === "details") {
    body = <Details f={f} set={set} nav={nav(() => { void save("photos"); })} />;
  } else if (step === "photos") {
    body = <Photos lotId={id!} photos={photos} setPhotos={setPhotos} nav={nav(() => go("price"))} />;
  } else if (step === "price" && isAsking(f)) {
    body = (
      <>
        <T v="d3">Your price.</T>
        <SaleKind f={f} set={set} />
        <AskingFields f={f} set={set} mobile={mobile} days={classifiedDays(config?.prices as Parameters<typeof classifiedDays>[0])} />
        {nav(() => { void save("delivery"); })}
      </>
    );
  } else if (step === "price") {
    const closes = closeAt(new Date(), Number(f.run_days), Number(f.end_hour), f.state || null);
    body = (
      <>
        <T v="d3">Your price.</T>
        <SaleKind f={f} set={set} />
        <MoneyField testID="li-start" label="Starting price" value={f.start_price} onChange={(v) => set("start_price", v)} hint="Bidding starts here. Low starting prices draw more bidders." />
        <MoneyField testID="li-reserve" label="Reserve (optional)" value={f.reserve} onChange={(v) => set("reserve", v)} hint="The least you'll take. Buyers don't see it, only whether it's met. Leave it blank for no reserve." />
        <MoneyField testID="li-buynow" label="Buy Now price (optional)" value={f.buy_now} onChange={(v) => set("buy_now", v)} hint="A buyer can end the auction straight away at this price, until bidding passes it." />
        <T v="label">How long it runs</T>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {[...new Set([...DAYS, Number(f.run_days)])].sort((a, b) => a - b).map((d) => <Chip key={d} label={`${d} days`} on={Number(f.run_days) === d} onPress={() => set("run_days", String(d))} testID={`li-days-${d}`} />)}
        </ScrollView>
        <T v="label">It closes at</T>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {[...new Set([...HOURS, Number(f.end_hour)])].sort((a, b) => a - b).map((h) => <Chip key={h} label={hourLabel(h)} on={Number(f.end_hour) === h} onPress={() => set("end_hour", String(h))} testID={`li-hour-${h}`} />)}
        </ScrollView>
        <T v="small">{`Listed now, it closes ${closeLabel(closes, f.state || null)}. A bid in the last minutes pushes the close back a little, so nobody is sniped.`}</T>
        {nav(() => { void save("delivery"); })}
      </>
    );
  } else if (step === "delivery") {
    body = <Delivery f={f} set={set} nav={nav(() => { void save("confirm"); })} />;
  } else {
    body = confirmed && id ? (
      <View style={{ gap: 14 }} testID="li-plan">
        <T v="d3">How it's shown, and listing it.</T>
        <T v="muted">Choose a package and any extras, then pay from your balance. It goes live straight away.</T>
        <Text accessibilityRole="button" onPress={() => go("details")} style={s.link}>Change the details</Text>
        <PlanPicker lotId={id} hideRun onDone={async (r) => { await refresh(); setDone(r); }} />
      </View>
    ) : id ? (
      <Confirm id={id} f={f} address={extra.address} addressNotes={extra.addressNotes} memberName={extra.memberName}
        fullName={[p?.first_name, p?.last_name].filter(Boolean).join(" ")} bank={extra.bank} onDone={() => { setConfirmed(true); void loadExtras(); }} back={back} />
    ) : null;
  }

  return (
    <Screen keyboard testID={`list-${step}`}>
      {p && !p.authenticated ? (
        <Notice testID="li-auth-note">
          <T v="body" style={{ fontSize: 15, lineHeight: 21 }}>You can set up your listing now. Before it goes live, get authenticated by topping up your balance with $10 or more. <Text style={{ fontFamily: F.bold, color: C.blue }} onPress={() => router.push("/balance")}>Top up</Text></T>
        </Notice>
      ) : null}
      {progress}
      {body}
    </Screen>
  );
}

function Details({ f, set, nav, locks = [], editing = false }: { f: ListingForm; set: SetField; nav: React.ReactNode; locks?: Locks; editing?: boolean }) {
  const fields = detailFields(f.category);
  const parts = isPartsCategory(f.category);
  const c = CAT[f.category];
  const has = (k: keyof ListingForm) => fields.includes(k);
  const locked = (k: keyof ListingForm) => locks.includes(k);
  const suggestion = suggestTitle(f);
  const input = (k: keyof ListingForm, label: string, o: { numeric?: boolean; decimal?: boolean; hint?: string; placeholder?: string; maxLength?: number } = {}) => (
    <Field key={k} testID={`li-${k}`} label={label} value={String(f[k] ?? "")} onChangeText={(v) => set(k, v as never)} hint={locked(k) ? editLockHint(k) : o.hint} placeholder={o.placeholder} maxLength={o.maxLength}
      keyboardType={o.decimal ? "decimal-pad" : o.numeric ? "number-pad" : "default"} autoCorrect={false} editable={!locked(k)} style={locked(k) ? { opacity: 0.6 } : undefined} />
  );
  return (
    <>
      <T v="d3">Tell buyers about it.</T>
      {editing && c ? (
        <View style={{ gap: 8 }} testID="li-kinds">
          <T v="label">{`${c.short}: what kind of ${c.one}?`}</T>
          <Chips>{c.kinds.map(([k, l]) => <Chip key={k} label={l} on={f.kind === k} onPress={() => set("kind", k)} disabled={locked("kind")} testID={`li-kind-${k}`} />)}</Chips>
          <T v="small">{locked("kind") ? editLockHint("kind") : "The category can't change once it's live."}</T>
        </View>
      ) : null}
      {parts ? (
        <View style={{ gap: 8 }}>
          <T v="label">Condition</T>
          <Chips>{(["new", "used"] as const).map((k) => <Chip key={k} label={k === "new" ? "New" : "Used"} on={f.condition === k} onPress={() => set("condition", k)} testID={`li-cond-${k}`} />)}</Chips>
          {input("make", "Suits make (optional)", { placeholder: "Toyota" })}
          {input("model", "Suits model (optional)", { placeholder: "HiLux" })}
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <View style={s.row2}>
            {has("year") ? <View style={{ flex: 1 }}>{input("year", "Year", { numeric: true, placeholder: "2018", maxLength: 4 })}</View> : null}
            <View style={{ flex: 1.4 }}>{input("make", "Make", { placeholder: f.category === "trucks" ? "Isuzu" : f.category === "boats" ? "Quintrex" : "Toyota" })}</View>
          </View>
          {input("model", "Model")}
          {has("variant") ? input("variant", "Variant or badge (optional)") : null}
          <View style={s.row2}>
            {has("odometer") ? <View style={{ flex: 1 }}>{input("odometer", "Odometer (km)", { numeric: true, placeholder: "84000" })}</View> : null}
            {has("hours") ? <View style={{ flex: 1 }}>{input("hours", c?.usage === "hours" ? (f.category === "aircraft" ? "Airframe hours" : "Engine hours") : "Hours", { numeric: true })}</View> : null}
          </View>
          {has("transmission") ? <View style={{ gap: 8 }}><T v="label">Transmission</T><Chips>{TRANSMISSIONS.map(([k, l]) => <Chip key={k} label={l} on={f.transmission === k} onPress={() => set("transmission", k)} />)}</Chips></View> : null}
          {has("fuel") ? <View style={{ gap: 8 }}><T v="label">Fuel</T><Chips>{FUELS.map((x) => <Chip key={x} label={x} on={f.fuel === x} onPress={() => set("fuel", x)} />)}</Chips></View> : null}
          <View style={s.row2}>
            {has("engine_cc") ? <View style={{ flex: 1 }}>{input("engine_cc", "Engine size (cc)", { numeric: true })}</View> : null}
            {has("gvm_kg") ? <View style={{ flex: 1 }}>{input("gvm_kg", "GVM or ATM (kg)", { numeric: true, hint: "From the compliance plate." })}</View> : null}
          </View>
          <View style={s.row2}>
            {has("berths") ? <View style={{ flex: 1 }}>{input("berths", "Sleeps", { numeric: true })}</View> : null}
            {has("length_m") ? <View style={{ flex: 1 }}>{input("length_m", "Length (m)", { decimal: true })}</View> : null}
          </View>
          {has("colour") ? input("colour", "Colour") : null}
          {has("lams") ? <View style={{ gap: 8 }}><T v="label">LAMS approved?</T><Chips>{(["yes", "no"] as const).map((k) => <Chip key={k} label={k === "yes" ? "Yes" : "No"} on={f.lams === k} onPress={() => set("lams", k)} />)}</Chips></View> : null}
          {has("registration") ? (
            <View style={{ gap: 8 }}>
              <T v="label">Registration</T>
              <Chips>
                <Chip label="Registered" on={f.registration === "registered"} onPress={() => set("registration", "registered")} testID="li-rego-yes" />
                <Chip label="Unregistered" on={f.registration === "unregistered"} onPress={() => set("registration", "unregistered")} testID="li-rego-no" />
              </Chips>
              {f.registration === "registered" ? (
                <View style={s.row2}>
                  <View style={{ flex: 1 }}>{input("rego_plate", "Plate (optional)", { maxLength: 10 })}</View>
                  <View style={{ flex: 1 }}>{input("rego_expiry", "Expires (optional)", { placeholder: "YYYY-MM-DD", maxLength: 10 })}</View>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      )}
      <Field testID="li-title" label="Title" value={f.title} onChangeText={(v) => set("title", v)} maxLength={80} placeholder={parts ? "Steel bull bar to suit HiLux N80" : suggestion || "2018 Toyota HiLux SR5"} hint="What buyers see in search. 5 to 80 characters." />
      {suggestion && suggestion !== f.title ? <Text accessibilityRole="button" onPress={() => set("title", suggestion)} style={[s.link, { marginTop: -8 }]}>{`Use “${suggestion}”`}</Text> : null}
      <Field testID="li-description" label="Description" value={f.description} onChangeText={(v) => set("description", v)} maxLength={6000} multiline inputStyle={{ height: 180 }}
        hint="Its condition, what's included, any faults or damage, service history. Be honest: buyers can ask questions, and what you say has to be true. Leave out phone numbers, emails and websites." />
      <Field testID="li-suburb" label="Suburb where it is" value={f.suburb} onChangeText={(v) => set("suburb", v)} autoComplete="postal-address-locality" />
      <View style={{ gap: 8 }}>
        <T v="label">State</T>
        <Chips>{STATES.map((st) => <Chip key={st} label={st} on={f.state === st} onPress={() => set("state", st)} disabled={locked("state")} testID={`li-state-${st}`} />)}</Chips>
        {locked("state") ? <T v="small">{editLockHint("state")}</T> : null}
      </View>
      <Field testID="li-postcode" label="Postcode" value={f.postcode} onChangeText={(v) => set("postcode", v.replace(/\D/g, "").slice(0, 4))} keyboardType="number-pad" maxLength={4} />
      <T v="small">Buyers see the suburb only. The street address goes to your buyer once you've confirmed their payment.</T>
      {nav}
    </>
  );
}

function Photos({ lotId, photos, setPhotos, nav }: { lotId: number; photos: Photo[]; setPhotos: (p: Photo[]) => void; nav: React.ReactNode }) {
  const max = 10;
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const sorted = useMemo(() => [...photos].sort((a, b) => a.sort - b.sort), [photos]);
  async function add(camera: boolean) {
    setErr("");
    const room = max - sorted.length;
    if (room <= 0) { setErr(`That's ${max} photos: the most a listing can have on Basic.`); return; }
    const picked = await pickPhotos(room, camera);
    if (!picked.length) return;
    let list = sorted;
    for (let i = 0; i < picked.length; i++) {
      setBusy(`Adding photo ${i + 1} of ${picked.length}…`);
      try { const ph = await uploadListingPhoto(lotId, picked[i]); list = [...list, ph]; setPhotos(list); }
      catch (e) { setErr(errText(e)); break; }
    }
    setBusy("");
  }
  async function remove(ph: Photo) {
    setErr("");
    try { await api("/api/listings/photos", { method: "DELETE", body: { lotId, id: ph.id } }); setPhotos(sorted.filter((x) => x.id !== ph.id)); } catch (e) { setErr(errText(e)); }
  }
  async function cover(ph: Photo) {
    const order = [ph, ...sorted.filter((x) => x.id !== ph.id)];
    setPhotos(order.map((x, i) => ({ ...x, sort: i })));
    try { await api("/api/listings/photos", { method: "PUT", body: { lotId, order: order.map((x) => x.id) } }); } catch (e) { setErr(errText(e)); }
  }
  return (
    <>
      <T v="d3">Photos.</T>
      <T v="muted">{`Up to ${max}. The first one is the cover. Good light, the whole thing, then the details and any damage.`}</T>
      <View style={s.photos} testID="li-photos">
        {sorted.map((ph, i) => (
          <View key={ph.id} style={s.photo}>
            <Image source={{ uri: photoUrl(ph.path) || undefined }} style={StyleSheet.absoluteFill} contentFit="cover" />
            {i === 0 ? <Text style={s.cover}>Cover</Text> : <Text accessibilityRole="button" onPress={() => cover(ph)} style={s.makeCover}>Make cover</Text>}
            <Pressable accessibilityRole="button" accessibilityLabel="Remove photo" onPress={() => remove(ph)} style={s.x} hitSlop={6}><Icon name="close" size={16} color="#FFFFFF" strokeWidth={2.6} /></Pressable>
          </View>
        ))}
      </View>
      {busy ? <T v="strong">{busy}</T> : null}
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <View style={s.row2}>
        <Button kind="dark" testID="li-add-photos" title="Choose photos" icon={<Icon name="plus" size={18} color="#FFFFFF" />} disabled={!!busy} onPress={() => add(false)} style={{ flex: 1 }} />
        <Button kind="soft" title="Camera" icon={<Icon name="camera" size={18} />} disabled={!!busy} onPress={() => add(true)} style={{ flex: 1 }} />
      </View>
      <T v="small">We check every photo and strip where and when it was taken before it's stored. Leave out people's faces and number plates you don't want shown.</T>
      {nav}
    </>
  );
}

function Delivery({ f, set, nav }: { f: ListingForm; set: SetField; nav: React.ReactNode }) {
  const ship = f.shipping || [];
  const setShip = (i: number, patch: Partial<{ label: string; cost: number }>) => set("shipping", ship.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const togglePay = (k: PayMethod) => set("pay_methods", f.pay_methods.includes(k) ? f.pay_methods.filter((x) => x !== k) : [...f.pay_methods, k]);
  return (
    <>
      <T v="d3">Pick-up and payment.</T>
      <T v="label">Pick-up</T>
      {PICKUP.map(([k, l]) => <Choice key={k} testID={`li-pickup-${k}`} on={f.pickup === k} onPress={() => set("pickup", k)} title={l} />)}
      <T v="label">Shipping (optional)</T>
      {ship.map((o, i) => (
        <View key={i} style={[s.row2, { alignItems: "flex-end" }]}>
          <View style={{ flex: 1.6 }}><Field label={`Option ${i + 1}`} value={o.label} onChangeText={(v) => setShip(i, { label: v })} maxLength={40} placeholder="e.g. Sydney metro" /></View>
          <View style={{ flex: 1 }}><Field label="Price ($)" value={Number.isFinite(o.cost) ? String(o.cost) : ""} onChangeText={(v) => setShip(i, { cost: Number(v.replace(/[^0-9.]/g, "")) })} keyboardType="decimal-pad" /></View>
          <Pressable accessibilityRole="button" accessibilityLabel="Remove this option" onPress={() => set("shipping", ship.filter((_, j) => j !== i))} style={s.shipX}><Icon name="close" size={18} /></Pressable>
        </View>
      ))}
      {ship.length < 6 ? <Text accessibilityRole="button" testID="li-ship-add" onPress={() => set("shipping", [...ship, { label: "", cost: 0 }])} style={s.link}>+ Add a shipping price</Text> : null}
      <Check checked={f.ship_arrange} onChange={(v) => set("ship_arrange", v)}>I'll arrange shipping with the buyer</Check>
      <T v="small">A price of $0 shows as free shipping. Buyers pay you for shipping along with the price.</T>
      <T v="label">How the buyer can pay you</T>
      {PAY_METHODS.map(([k, l]) => <Check key={k} testID={`li-pay-${k}`} checked={f.pay_methods.includes(k)} onChange={() => togglePay(k)}>{l}</Check>)}
      {f.pay_methods.includes("other") ? <Field label="How else?" value={f.pay_note} onChangeText={(v) => set("pay_note", v)} maxLength={200} /> : null}
      <T v="small">Buyers pay you directly, never Tyrebiter. You add the account they pay into on the next step; they see it only once they've won.</T>
      {nav}
    </>
  );
}

function Confirm({ id, f, address, addressNotes, memberName, fullName, bank, onDone, back }: {
  id: number; f: ListingForm; address: string; addressNotes: string; memberName: string | null; fullName: string;
  bank: { name: string; bsb: string; account: string; payid: string } | null; onDone: () => void; back: () => void;
}) {
  // an asking price (migration 64): the seller gives a buyer their address and account themselves, so we keep neither
  const asking = isAsking(f);
  const needsBank = !asking && f.pay_methods.some((m) => m === "bank" || m === "payid");
  const [v, setV] = useState({ memberName: "", address, addressNotes, bankName: bank?.name || fullName, bsb: bank?.bsb || "", account: bank?.account || "", payid: bank?.payid || "", business: false, gst: false, abn: "" });
  const [acks, setAcks] = useState<string[]>([]);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: keyof typeof v, x: string | boolean) => setV((y) => ({ ...y, [k]: x }));
  async function go() {
    setBusy(true); setErr("");
    try {
      await api("/api/listings", { body: {
        op: "confirm", id, agree, acknowledgements: acks, memberName: v.memberName, address: v.address, addressNotes: v.addressNotes,
        bank: { name: v.bankName, bsb: v.bsb, account: v.account, payid: v.payid }, business: v.business, gst: v.gst, abn: v.abn,
      } });
      onDone();
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  return (
    <View style={{ gap: 14 }} testID="li-confirm">
      <T v="d3">Nearly there.</T>
      {!memberName ? <Field testID="li-member" label="Your member name" value={v.memberName} onChangeText={(x) => set("memberName", x)} maxLength={20} autoCapitalize="none" autoCorrect={false} hint={MEMBER_NAME_HINT} /> : null}
      {asking ? <T v="muted" testID="li-asking-private">{W.askingPrivate}</T> : (
        <>
          <Field testID="li-address" label="Street address where it is" value={v.address} onChangeText={(x) => set("address", x)} autoComplete="street-address" hint="Private: only your buyer gets it, once you've confirmed their payment." />
          <Field label="Directions for pick-up (optional)" value={v.addressNotes} onChangeText={(x) => set("addressNotes", x)} maxLength={300} placeholder="e.g. side gate, ring first" />
        </>
      )}
      {needsBank ? (
        <Soft style={{ gap: 10 }}>
          <T v="strong">The account your buyer pays into</T>
          <Field testID="li-bank-name" label="Account name" value={v.bankName} onChangeText={(x) => set("bankName", x)} />
          <View style={s.row2}>
            <View style={{ flex: 1 }}><Field testID="li-bsb" label="BSB" value={v.bsb} onChangeText={(x) => set("bsb", x)} keyboardType="number-pad" maxLength={7} placeholder="000-000" /></View>
            <View style={{ flex: 1.5 }}><Field testID="li-account" label="Account number" value={v.account} onChangeText={(x) => set("account", x)} keyboardType="number-pad" maxLength={10} /></View>
          </View>
          {f.pay_methods.includes("payid") ? <Field label="PayID" value={v.payid} onChangeText={(x) => set("payid", x)} autoCapitalize="none" placeholder="Email, mobile or ABN" /> : null}
          <T v="small">Only your buyer sees it, after the auction. Check it carefully: Tyrebiter never handles the money.</T>
        </Soft>
      ) : null}
      <Check checked={v.business} onChange={(x) => set("business", x)}>I'm selling as a business (a dealer, wrecker, parts shop or anyone selling in trade)</Check>
      {v.business ? <Check checked={v.gst} onChange={(x) => set("gst", x)}>Registered for GST (prices include GST)</Check> : null}
      {v.business && v.gst ? <Field label="ABN" value={v.abn} onChangeText={(x) => set("abn", x)} keyboardType="number-pad" /> : null}
      <Soft style={{ gap: 12 }}>
        <T v="strong">Your promises as the seller</T>
        {MARKET_SELLER_ACKS.map(([k, text]) => (
          <Check key={k} testID={`li-ack-${k}`} checked={acks.includes(k)} onChange={(on) => setAcks(on ? [...new Set([...acks, k])] : acks.filter((x) => x !== k))}>{text}</Check>
        ))}
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 12, gap: 6 }}>
          <Check testID="li-agree" checked={agree} onChange={setAgree}>I accept the seller terms.</Check>
          <Text accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/seller-agreement`)} style={[s.link, { marginLeft: 40 }]}>Read the seller terms ›</Text>
        </View>
      </Soft>
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <Button testID="li-confirm-go" title={busy ? "Saving…" : "Confirm and choose how it's shown"} busy={busy} onPress={go} />
      <Text accessibilityRole="button" onPress={back} style={s.link}>‹ Back</Text>
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: C.panel, justifyContent: "center" },
  chipOn: { backgroundColor: C.ink },
  chipText: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: { width: "31%", height: 96, borderRadius: 18, padding: 8, justifyContent: "flex-end", overflow: "hidden", borderWidth: 3, borderColor: "transparent" },
  tileOn: { borderColor: C.ink },
  tileText: { fontFamily: F.heavy, fontSize: 13, color: C.ink },
  row2: { flexDirection: "row", gap: 10 },
  link: { fontFamily: F.bold, fontSize: 15, color: C.blue, paddingVertical: 6 },
  photos: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  photo: { width: "31.8%", aspectRatio: 4 / 3, borderRadius: 14, overflow: "hidden", backgroundColor: C.panel },
  cover: { position: "absolute", left: 6, bottom: 6, fontFamily: F.heavy, fontSize: 11, color: "#FFFFFF", backgroundColor: C.ink, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: "hidden" },
  makeCover: { position: "absolute", left: 6, bottom: 6, fontFamily: F.bold, fontSize: 11, color: C.ink, backgroundColor: "rgba(255,255,255,0.9)", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: "hidden" },
  x: { position: "absolute", top: 6, right: 6, width: 26, height: 26, borderRadius: 13, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" },
  shipX: { width: 44, height: 52, alignItems: "center", justifyContent: "center" },
  doneIc: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center" },
});
