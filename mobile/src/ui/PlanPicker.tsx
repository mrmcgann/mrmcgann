import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { moneyAuto as money } from "@/lib/format";
import {
  EXTRAS, EXTRA_KEYS, INCLUDED, PACKAGES, PACKAGE_KEYS, RUN_DAYS_MAX, RUN_DAYS_MIN, DEFAULT_END_HOUR, DEFAULT_RUN_DAYS, SUBTITLE_MAX,
  classifiedDays, closeAt, closeLabel, cleanPlan, extraPrice, freeRelistDays, freeRelistLine, hourLabel, mergePlan, optionsProblem, packagePrice, planHas, planMore,
  renewLine,
  planPrice, type ExtraKey, type ListingPlan, type PackageKey,
} from "@/lib/listingPlans";
import { api, errText } from "~/lib/api";
import { useSession } from "~/lib/session";
import { Button, Check, Field, Loading, Notice, Soft, T } from "./kit";
import { TopUp } from "./Balance";
import { C, F } from "./theme";

import { PLAN_WORDS } from "@/lib/sellWords";

type Prices = Parameters<typeof packagePrice>[2];
export interface PlanView {
  lotId: number; status: string; state: string | null; band: number; bandText: string; prices: Prices; current: ListingPlan; paid: number; hasPaid: boolean;
  runDays: number | null; endHour: number | null; subtitle: string | null; balance: number; authenticated: boolean;
  /** an asking price (migration 64): it runs its set days, so there's nothing to choose but how it's shown */
  asking?: boolean;
}

const DAY_CHIPS = [3, 5, 7, 10, 14, 21, 30].filter((d) => d >= RUN_DAYS_MIN && d <= RUN_DAYS_MAX);
const HOUR_CHIPS = [12, 17, 18, 19, 20, 21];

function Chip({ label, on, onPress, testID, off }: { label: string; on: boolean; onPress: () => void; testID?: string; off?: boolean }) {
  return (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: !!off }} onPress={off ? undefined : onPress} style={[s.chip, on && s.chipOn, off && { opacity: 0.4 }]}>
      <Text style={[s.chipText, on && { color: "#FFFFFF" }]}>{label}</Text>
    </Pressable>
  );
}

/** How a listing runs and how it's shown, then paying from the Tyrebiter balance (migrations 47 and 50), the app's
 *  version of the website's ListingPlanPicker. Before it's live: everything, and it goes live straight after paying.
 *  Once it's live: a better package or more extras, paying only the difference. Short of money: top up right here. */
export function PlanPicker({ lotId, hideRun, onDone }: { lotId: number; hideRun?: boolean; onDone: (r: { live: boolean; message: string }) => void }) {
  const { refresh } = useSession();
  const [v, setV] = useState<PlanView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const load = useCallback(async () => {
    try { setV(await api<PlanView>(`/api/listing-fee?lotId=${lotId}`)); setLoadErr(""); } catch (e) { setLoadErr(errText(e)); }
  }, [lotId]);
  useEffect(() => { void load(); }, [load]);
  if (!v) return loadErr ? <Notice kind="bad">{loadErr}</Notice> : <Loading label="Working out the price…" />;
  return <Picker v={v} hideRun={hideRun} reload={async () => { await Promise.all([load(), refresh()]); }} onDone={onDone} />;
}

function Picker({ v, hideRun, reload, onDone }: { v: PlanView; hideRun?: boolean; reload: () => Promise<void>; onDone: (r: { live: boolean; message: string }) => void }) {
  const { lotId, status, state, band, bandText, prices, current, paid, hasPaid, balance, authenticated } = v;
  const live = status === "live";
  const [pkg, setPkg] = useState<PackageKey>(current.package);
  const [extras, setExtras] = useState<ExtraKey[]>(current.extras);
  const [days, setDays] = useState(v.runDays ?? DEFAULT_RUN_DAYS);
  const [hour, setHour] = useState(v.endHour ?? DEFAULT_END_HOUR);
  const [sub, setSub] = useState(v.subtitle || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [topping, setTopping] = useState(false);
  const locked = live || hasPaid;
  const plan = useMemo(() => (locked ? mergePlan(current, { package: pkg, extras }) : cleanPlan({ package: pkg, extras })), [locked, current, pkg, extras]);
  const price = planPrice(plan, band, prices);
  const due = Math.max(Math.round((price - paid) * 100) / 100, 0);
  const more = planMore(current, plan);
  const rank = (k: PackageKey) => PACKAGE_KEYS.indexOf(k);
  const showSub = planHas(plan, "subtitle");
  const subChanged = showSub && sub.trim() !== (v.subtitle || "").trim();
  const short = Math.max(Math.round((due - balance) * 100) / 100, 0);
  const toggle = (e: ExtraKey) => setExtras((x) => (x.includes(e) ? x.filter((y) => y !== e) : [...x, e]));

  async function go() {
    const options = live ? (subChanged ? { subtitle: sub } : null) : v.asking ? { subtitle: showSub ? sub : null } : { run_days: days, end_hour: hour, subtitle: showSub ? sub : null };
    const problem = options ? optionsProblem(options) : null;
    if (problem) { setErr(problem); return; }
    if (live && !more && !subChanged) { setErr("Choose a package or an extra your listing doesn't have yet."); return; }
    setBusy(true); setErr("");
    try {
      if (live && !more) {
        await api("/api/listing-fee/options", { body: { lotId, subtitle: sub } });
        setBusy(false); onDone({ live: true, message: "Subtitle saved." }); return;
      }
      const r = await api<{ paid?: boolean; live?: boolean; liveError?: string }>("/api/listing-fee", { body: { lotId, plan, options, method: "balance" } });
      setBusy(false);
      await reload();
      if (live) { onDone({ live: true, message: "Done: your listing has its new look." }); return; }
      onDone(r.live ? { live: true, message: "Buyers can bid on it now. We'll tell you when someone bids or asks a question, and when it closes." } : { live: false, message: `Paid. It isn't live yet: ${r.liveError || "something it needs is missing"}.` });
    } catch (e) { setBusy(false); setErr(errText(e)); }
  }

  return (
    <View style={{ gap: 18 }} testID={`plan-${lotId}`}>
      {!live && v.asking ? <T v="small" testID="plan-asking">{PLAN_WORDS.askingLine(classifiedDays(prices))}</T> : null}
      {!live && !hideRun && !v.asking ? (
        <View style={{ gap: 10 }}>
          <T v="strong" style={{ fontSize: 17 }}>How long it runs</T>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {[...new Set([...DAY_CHIPS, days])].sort((a, b) => a - b).map((d) => <Chip key={d} label={`${d} days`} on={days === d} onPress={() => setDays(d)} testID={`run-${d}`} />)}
          </ScrollView>
          <T v="label">It closes at</T>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {[...new Set([...HOUR_CHIPS, hour])].sort((a, b) => a - b).map((h) => <Chip key={h} label={hourLabel(h)} on={hour === h} onPress={() => setHour(h)} testID={`hour-${h}`} />)}
          </ScrollView>
          <T v="small">{`Listed now, it closes ${closeLabel(closeAt(new Date(), days, hour, state), state)}. A bid in the last minutes pushes the close back, so nobody is sniped.`}</T>
        </View>
      ) : null}

      <View style={{ gap: 10 }}>
        <T v="strong" style={{ fontSize: 17 }}>How it's shown <Text style={{ fontFamily: F.medium, color: C.muted }}>{`(priced for ${bandText.toLowerCase()})`}</Text></T>
        {PACKAGE_KEYS.map((k) => {
          const off = locked && rank(k) < rank(current.package);
          const on = plan.package === k;
          return (
            <Pressable key={k} testID={`package-${k}`} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: off }} onPress={off ? undefined : () => setPkg(k)}
              style={[s.plan, on && s.planOn, off && { opacity: 0.45 }]}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                <Text style={s.planName}>{PACKAGES[k].name}</Text>
                <Text style={s.planPrice}>{money(packagePrice(k, band, prices))}</Text>
              </View>
              {PACKAGES[k].does.map((d) => <T key={d} v="small">{`• ${d}`}</T>)}
              {current.package === k && hasPaid ? <T v="small" style={{ fontFamily: F.bold, color: C.ink }}>Yours now</T> : null}
            </Pressable>
          );
        })}
      </View>

      <View style={{ gap: 10 }}>
        <T v="strong" style={{ fontSize: 17 }}>Extras</T>
        {EXTRA_KEYS.map((e) => {
          const included = INCLUDED[plan.package].includes(e);
          const had = locked && planHas(current, e);
          const on = included || had || extras.includes(e);
          return (
            <Check key={e} testID={`extra-${e}`} checked={on} onChange={() => { if (!included && !had) toggle(e); }}>
              <View style={{ gap: 2 }}>
                <T v="strong" style={{ fontSize: 15 }}>{`${EXTRAS[e].name}: ${included ? `included in ${PACKAGES[plan.package].name}` : had ? "yours now" : money(extraPrice(e, prices, band))}`}</T>
                <T v="small">{EXTRAS[e].does}</T>
              </View>
            </Check>
          );
        })}
      </View>

      {showSub ? (
        <Field label="Subtitle (on the search card)" value={sub} onChangeText={setSub} maxLength={SUBTITLE_MAX} placeholder="One owner, full service history" testID="subtitle"
          hint={`Up to ${SUBTITLE_MAX} characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter.`} />
      ) : null}

      <Soft style={{ gap: 8 }} testID="plan-sum">
        <View style={s.row}><Text style={s.k}>{PACKAGES[plan.package].name}</Text><Text style={s.v}>{money(packagePrice(plan.package, band, prices))}</Text></View>
        {plan.extras.map((e) => <View key={e} style={s.row}><Text style={s.k}>{EXTRAS[e].name}</Text><Text style={s.v}>{money(extraPrice(e, prices, band))}</Text></View>)}
        {paid > 0 ? <View style={s.row}><Text style={s.k}>Already paid</Text><Text style={s.v}>{`−${money(Math.min(paid, price))}`}</Text></View> : null}
        <View style={[s.row, s.total]}><Text style={[s.k, { color: C.ink, fontFamily: F.heavy }]}>{due > 0 ? "To pay now" : "Nothing to pay"}</Text><Text style={[s.v, { fontSize: 20 }]} testID="plan-due">{money(due)}</Text></View>
        <T v="small">{`Including GST, from your Tyrebiter balance (${money(balance)}). Your tax invoice is on the website's seller dashboard. ${!live ? (v.asking ? renewLine(prices) : freeRelistLine(freeRelistDays(prices))) : ""}`}</T>
      </Soft>

      {!authenticated && !live ? <Notice testID="plan-authenticate">Before it can go live, get authenticated: top up your Tyrebiter balance with at least $10.</Notice> : null}
      {(short > 0 || (!authenticated && !live)) && !topping ? (
        <Button kind="dark" testID="plan-topup" title={short > 0 ? `Top up ${money(short)} to list it` : "Top up to get authenticated"} onPress={() => setTopping(true)} />
      ) : null}
      {topping ? (
        <Soft bg="#FFFFFF" style={{ borderWidth: 1, borderColor: C.line, gap: 10 }}>
          <T v="strong">Top up your balance</T>
          <TopUp suggested={Math.max(short, 10)} onDone={async ({ paid: ok }) => { if (ok) { setTopping(false); await reload(); } }} />
        </Soft>
      ) : null}
      <T v="small">Packages and extras change where and how your listing is shown. They don't change what buyers pay, and we can't promise how many people will see it.</T>
      <Button testID={`pay-listing-${lotId}`} title={busy ? "One moment…" : due > 0 ? `Pay ${money(due)} from my balance${live ? " to promote it" : " and list it"}` : live ? "Save the subtitle" : "List it now"}
        busy={busy} disabled={(live && !more && !subChanged) || (due > 0 && short > 0) || (!live && !authenticated)} onPress={go} />
      {err ? <Notice kind="bad">{err}</Notice> : null}
    </View>
  );
}

const s = StyleSheet.create({
  chip: { height: 40, borderRadius: 20, paddingHorizontal: 14, backgroundColor: C.panel, justifyContent: "center" },
  chipOn: { backgroundColor: C.ink },
  chipText: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  plan: { borderRadius: 20, borderWidth: 2, borderColor: C.line, padding: 14, gap: 4, backgroundColor: "#FFFFFF" },
  planOn: { borderColor: C.ink, backgroundColor: "#FAFAFF" },
  planName: { fontFamily: F.heavy, fontSize: 18, color: C.ink },
  planPrice: { fontFamily: F.heavy, fontSize: 18, color: C.ink, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  total: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 8 },
  k: { fontFamily: F.semibold, fontSize: 15, color: C.ink2 },
  v: { fontFamily: F.heavy, fontSize: 16, color: C.ink, fontVariant: ["tabular-nums"] },
});
