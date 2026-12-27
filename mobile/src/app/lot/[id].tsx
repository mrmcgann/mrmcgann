import { useCallback, useEffect, useState } from "react";
import { isMarketLot } from "@/lib/marketplace";
import { sinceLine, summaryLine } from "@/lib/feedback";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { gradeInfo } from "@/lib/grades";
import { km } from "@/lib/format";
import { CAT, kindLabel, LICENCES, truckDetails, truckFeatures, truckSpecs } from "@/lib/vehicles";
import type { Disclosures, Lot } from "@/lib/types";
import { api, ApiError, errText, pub } from "~/lib/api";
import { SITE } from "~/lib/env";
import { useNoun, useSession } from "~/lib/session";
import type { LotBundle, MyLotState } from "~/lib/types";
import { Button, Empty, LinkText, Loading, Screen, Soft, T } from "~/ui/kit";
import { Icon } from "~/ui/art";
import { BidPanel } from "~/ui/BidPanel";
import { TenderPanel } from "~/ui/Tender";
import { DamageMap } from "~/ui/DamageMap";
import { ZONE_LABEL } from "@/lib/damage";
import { dateTime, money } from "@/lib/format";
import { Gallery } from "~/ui/Gallery";
import { QuestionBox, QuoteBox, ReportLink } from "~/ui/LotExtras";
import { ConsultantCard, FinanceBox, MechanicalInspection } from "~/ui/Partners";
import { LotCard } from "~/ui/LotCard";
import { useWatch } from "~/ui/useWatch";
import { C, F } from "~/ui/theme";
import { LISTING_CHECKS, PHOTO_CHECK, REMOTE_REPORT, RUNS, RUNS_HINT, SELLER_TYPE, WRITE_OFF, consumerRights, isElectrified, warrantyLine, warrantySign } from "@/lib/listing";
import { NO_VIEWINGS, VIEW_BY_APPOINTMENT, checkIt, collectFrom, depotPlace, premiumLabel } from "@/lib/transport";
import { ViewingBox } from "~/ui/Viewing";
import { MechanicBox } from "~/ui/Mechanic";
import { coolingOffSign } from "@/lib/afterAuction";
import { certLine } from "@/lib/transfer";
import { lotFees } from "@/lib/fees";
import { MarketLot } from "~/ui/MarketLot";

const LETTER = "ABCDE";
const yes = (v: unknown) => (v === true || v === "yes" ? "Yes" : v === false || v === "no" ? "No" : v ? String(v) : null);
const viewed = new Set<number>();

// Registered (plate, state, expiry) or unregistered (sold without plates): the website's regoFacts and regoTag.
const shortDate = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
function regoFacts(lot: Lot): [string, unknown][] {
  if (lot.registration === "unregistered") {
    return [["Registration", "Unregistered, sold without plates"], ["Previous registration", lot.rego_plate ? `${lot.rego_plate} (${lot.rego_state || lot.state})` : null]];
  }
  if (lot.registration === "registered" || lot.rego_plate) {
    return [["Registration", `Registered${lot.rego_plate ? ` · ${lot.rego_plate}` : ""} (${lot.rego_state || lot.state})`], ["Registration expiry", lot.rego_expiry ? shortDate(lot.rego_expiry) : null]];
  }
  return [["Registration", "Not supplied"]];
}
const regoTag = (lot: Lot) => (lot.registration === "unregistered" ? "Unregistered" : lot.registration === "registered" ? `Registered ${lot.rego_state || lot.state || ""}`.trim() : null);

export default function LotScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const lotId = Number(id);
  const path = `/lot/${lotId}`;
  const { signedIn, config } = useSession();
  const noun = useNoun();
  const { watched, toggle } = useWatch();
  const [b, setB] = useState<LotBundle | null>(null);
  const [mine, setMine] = useState<MyLotState | null>(null);
  const [err, setErr] = useState<{ text: string; missing?: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { setB(await pub<LotBundle>(`/api/lots/${lotId}`)); setErr(null); }
    catch (e) { setErr({ text: errText(e), missing: e instanceof ApiError && e.status === 404 }); }
  }, [lotId]);
  const loadMine = useCallback(async () => {
    if (!signedIn) { setMine(null); return; }
    try { setMine((await api<{ state: MyLotState | null }>(`/api/lots/${lotId}/me`)).state); } catch { /* shown without personal state */ }
  }, [lotId, signedIn]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadMine(); }, [loadMine]);
  useEffect(() => { if (!viewed.has(lotId)) { viewed.add(lotId); api(`/api/lots/${lotId}/view`, { method: "POST", auth: false }).catch(() => undefined); } }, [lotId]);

  const header = (
    <Stack.Screen options={{
      title: b ? (isMarketLot(b.lot) ? `#${lotId}` : `Lot ${lotId}`) : "",
      headerRight: () => (
        <View style={{ flexDirection: "row", gap: 4 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Share" hitSlop={8} style={s.hbtn} onPress={() => Share.share({ message: `${b?.lot.title || "Tyrebiter"} ${SITE}/lot/${lotId}`, url: `${SITE}/lot/${lotId}` })}><Icon name="share" size={21} /></Pressable>
          <Pressable testID="lot-watch" accessibilityRole="button" accessibilityLabel={watched.has(lotId) ? "Remove from watchlist" : "Add to watchlist"} hitSlop={8} style={s.hbtn} onPress={() => toggle(lotId)}><Icon name={watched.has(lotId) || mine?.watched ? "heartOn" : "heart"} size={22} /></Pressable>
        </View>
      ),
    }} />
  );
  if (err && !b) return <>{header}<Screen><Empty title={err.missing ? `This ${noun} isn't available.` : `Can't load this ${noun}.`} sub={err.missing ? "It may have been withdrawn, or it closed a while ago." : err.text}><Button title={err.missing ? "Search" : "Try again"} onPress={err.missing ? () => router.replace("/search") : load} /></Empty></Screen></>;
  if (!b) return <>{header}<Loading /></>;
  // a marketplace listing (migrations 44 to 52): the reference site's layout
  if (isMarketLot(b.lot)) {
    return <>{header}<MarketLot b={b} mine={mine} refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), loadMine()]); setRefreshing(false); }}
      onStatusChange={() => { void load(); void loadMine(); }} onMineChange={loadMine} /></>;
  }

  const { lot, photos, flaws, questions, watchers, similar, history, fees } = b;
  // Fields added to the bundle later; an older cached response may not have them yet.
  const videos = b.videos || [], consultant = b.consultant || null, finance = b.finance || null, inspector = b.inspector || null;
  const corrections = b.corrections || [], sale = b.sale || null, transporter = b.transporter || null, seller = b.seller || null;
  // Tyrebiter: viewed by appointment where it's kept and collected from the seller (older listings: our depot)
  const atSeller = collectFrom(b.lot) === "seller";
  const checked = LISTING_CHECKS.filter(([k]) => (lot.verified || []).includes(k));
  const g = gradeInfo(lot.visual_grade);
  const d: Disclosures = lot.disclosures || {};
  const facts: [string, unknown][] = [
    ["VIN", lot.vin], ...regoFacts(lot),
    ["Build date", lot.build_date], ["Compliance date", lot.compliance_date],
    ["Indicated odometer", lot.odometer != null ? km(lot.odometer) : null],
    ["Indicated hours", lot.hours != null ? `${lot.hours.toLocaleString("en-AU")} hours` : null],
    ["GVM", lot.gvm_kg ? `${lot.gvm_kg.toLocaleString("en-AU")} kg` : null],
    ["Licence class", lot.licence_class ? LICENCES.find((l) => l[0] === lot.licence_class)?.[1] || lot.licence_class : null],
    ["LAMS approved", lot.lams == null ? null : lot.lams ? "Yes" : "No"],
    ["Write-off status", WRITE_OFF[lot.write_off_status || "unknown"]],
    ["Starts and drives", lot.runs ? RUNS[lot.runs] : null],
    ["Seller", lot.seller_type ? SELLER_TYPE[lot.seller_type] : null],
    ["Statutory warranty", warrantyLine(lot.statutory_warranty)],
    ["Battery health", isElectrified(lot.fuel) && lot.ev_battery_soh != null ? `${lot.ev_battery_soh}% state of health` : null],
    ["Stolen check", lot.stolen_clear == null ? null : lot.stolen_clear ? "Not recorded as stolen" : "See note"],
    ["Keys", lot.keys], ["Service books", yes(lot.service_books)],
    ["GST", lot.gst_status === "inc" ? "Price includes GST" : "No GST on the hammer price (private sale)"],
  ];
  const specs: [string, unknown][] = [
    ["Year", lot.year], ["Make", lot.make], ["Model", [lot.model, lot.variant].filter(Boolean).join(" ")], ["Type", kindLabel(lot.category, lot.kind) || CAT[lot.category]?.label], ["Body", lot.body],
    ["Engine", [lot.engine, lot.engine_cc ? `${lot.engine_cc.toLocaleString("en-AU")} cc` : null].filter(Boolean).join(" · ")], ["Transmission", lot.transmission], ["Fuel", lot.fuel], ["Drive", lot.drive], ...truckSpecs(lot),
    ["Odometer", lot.odometer != null ? km(lot.odometer) : null], ["Hours", lot.hours != null ? `${lot.hours.toLocaleString("en-AU")} hrs` : null], ["Sleeps", lot.berths], ["Length", lot.length_m ? `${lot.length_m} m` : null],
    ["Exterior colour", lot.colour], ["Seats", lot.seats], ["Keys", lot.keys], [atSeller ? "Where it's kept" : "Collect from", depotPlace(lot) ? (atSeller ? depotPlace(lot) : `Our depot in ${depotPlace(lot)}`) : null], ["Lot", lot.id],
  ];
  const declared: [string, unknown][] = [
    ["Accident damage", d.accident], ["Flood damage", d.flood], ["Hail damage", d.hail], ["Modifications", d.modifications],
    ["Previous use", d.previous_use], ["Unfixed safety recall", d.recalls],
    ["Warning lights", d.warning_lights], ["Starts and drives", d.starts_and_drives], [lot.odometer == null && lot.hours != null ? "Hour meter concerns" : "Odometer concerns", d.odometer_concerns],
    ["Finance owing", d.finance === "yes" ? "Yes. Paid out from the sale proceeds" : d.finance], ["Known faults", d.known_faults || lot.known_faults],
  ];
  const known: [string, string, boolean][] = [
    ["PPSR search", lot.ppsr_checked_at ? `Searched ${new Date(lot.ppsr_checked_at).toLocaleDateString("en-AU")}${lot.ppsr_cert_no ? `, certificate ${lot.ppsr_cert_no}` : ""}. ${lot.ppsr_clear === false ? lot.ppsr_note || "Finance recorded: paid out from the sale proceeds" : "No finance or write-off recorded"}` : lot.ppsr_clear == null ? "Pending" : lot.ppsr_clear ? "No finance owing or write-off recorded at listing" : lot.ppsr_note || "See note", true],
    ["Seller identity", "ID and proof of ownership verified", true],
    ...(checked.length ? [["Checked by us, from the seller's photos, video and records", `${checked.map(([, , label]) => label).join(" · ")}${lot.verified_at ? `. ${new Date(lot.verified_at).toLocaleDateString("en-AU")}` : ""}`, true] as [string, string, boolean]] : []),
    ["Photos and video", PHOTO_CHECK, false],
    ...(lot.odometer != null ? [["Odometer", "From the seller's photo of the dash. True distance can't be verified", false] as [string, string, boolean]] : lot.hours != null ? [["Hours", "From the seller's photo of the meter. True hours can't be verified", false] as [string, string, boolean]] : []),
    ["Service history", lot.service_history || "As declared by the seller", false],
    ["Roadworthy / safety certificate", certLine(lot), !!lot.roadworthy_issued_on],
  ];
  const cats: [string, string | null, string][] = [["Paint & body", lot.grade_paint, C.tangerine], ["Interior", lot.grade_interior, C.sky], ["Tyres", lot.grade_tyres, C.berry]];
  const show = (rows: [string, unknown][]) => rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  const questionsOpen = ["live", "scheduled", "referred", "offers"].includes(lot.status);
  const tag = regoTag(lot);
  const unreg = lot.registration === "unregistered";

  return (
    <>
      {header}
      <Screen refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), loadMine()]); setRefreshing(false); }} contentStyle={{ paddingHorizontal: 0, gap: 22 }} testID="lot-screen">
        <Gallery photos={photos} videos={videos} externalVideo={lot.video_url} backdropKey={lot.backdrop} vehicleType={lot.vehicle_type} title={lot.title} />
        <View style={s.pad}>
          <T v="eyebrow" style={{ color: C.urgent }}>Lot {lot.id}{depotPlace(lot) ? ` · ${atSeller ? "Kept in" : "Collect from"} ${depotPlace(lot)}` : ""}{tag ? ` · ${tag}` : ""}</T>
          {sale && sale.mode === "live" && lot.live_state
            ? <LinkText testID="lot-sale" title={lot.live_state === "open" ? "Up now in the live auction ›" : lot.live_state === "waiting" ? `Live auction: ${sale.title}, ${dateTime(sale.starts_at)} ›` : `Offered in the live auction: ${sale.title} ›`} onPress={() => router.push(`/live/${sale.slug}`)} style={{ fontSize: 15 }} />
            : sale ? <LinkText testID="lot-sale" title={`Part of the ${sale.title} ›`} onPress={() => WebBrowser.openBrowserAsync(`${SITE}/sales/${sale.slug}`)} style={{ fontSize: 15 }} /> : null}
          {lot.method === "tender" ? <T v="small" style={{ fontFamily: F.bold, color: C.grape }}>Sold by tender</T> : null}
          <T v="d2">{lot.short_title || lot.title}.</T>
          {lot.subtitle ? <T v="muted" style={{ fontSize: 17, lineHeight: 24 }}>{lot.subtitle}</T> : null}
          <T v="small">{watchers} watching · {(lot.views || 0).toLocaleString("en-AU")} {lot.views === 1 ? "view" : "views"}</T>
        </View>

        <View style={s.pad}>
          {lot.method === "tender" && lot.status === "live"
            ? <TenderPanel lot={lot} fees={fees} mine={mine} onStatusChange={() => { void load(); void loadMine(); }} onMineChange={loadMine} />
            : <BidPanel lot={lot} fees={fees} mine={mine} history={history} sale={sale} relist={b.relist ?? null} onStatusChange={() => { void load(); void loadMine(); }} onMineChange={loadMine} />}
          {["live", "scheduled"].includes(lot.status) ? (
            <Soft testID="auction-notice" style={{ gap: 4, marginTop: 12 }}>
              {warrantySign(lot.statutory_warranty) ? <T v="strong" testID="warranty-sign">{warrantySign(lot.statutory_warranty)}</T> : null}
              {coolingOffSign(lot.state) ? <T v="strong" testID="cooling-sign">{coolingOffSign(lot.state)}</T> : null}
              <T v="small">{premiumLabel(lotFees(fees, lot))}, plus GST{Number(lotFees(fees, lot).admin_fee) > 0 ? " and the admin fee" : ""}, applies to this sale: the all-in amounts include {Number(lotFees(fees, lot).admin_fee) > 0 ? "them" : "it"}.</T>
              {sale && sale.mode !== "live" && sale.closes_at
                ? <T v="small" testID="auction-rules">Sold in our weekly online auction, under the hammer, by Tyrebiter as agent for the owner{sale.auctioneer ? `. Auctioneer: ${sale.auctioneer}` : ""}. Only registered, verified bidders can bid. <Text style={{ fontFamily: F.bold, color: C.blue }} onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms#t-weekly`)}>Auction rules ›</Text></T>
                : <T v="small" testID="auction-rules">Sold in a live auction, under the hammer, by Tyrebiter as agent for the owner. Only registered, verified bidders can bid.</T>}
            </Soft>
          ) : null}
          {["live", "scheduled", "offers", "referred"].includes(lot.status) ? <FinanceBox lotId={lot.id} finance={finance} insurers={!!b.insurers} buyNow={!!lot.buy_now_price} warranty={!!b.warranty} /> : null}
          {consultant ? <ConsultantCard consultant={consultant} lotId={lot.id} title={lot.title} /> : null}
        </View>

        {lot.take || lot.owner_note ? (
          <View style={s.pad}>
            <T v="d3">Overview.</T>
            {lot.take ? <Text style={s.take}>{lot.take}</Text> : null}
            {lot.owner_note ? <Soft><T v="small" style={{ fontFamily: F.bold }}>Seller's comments</T><T v="body" style={{ fontSize: 17, lineHeight: 25 }}>“{lot.owner_note}”</T></Soft> : null}
          </View>
        ) : null}

        <View style={s.pad}>
          <T v="d3">Vehicle details.</T>
          <View style={s.facts}>
            {show(facts).map(([k, v]) => <View key={k} style={s.fact}><T v="small">{k}</T><T v="strong" selectable>{String(v)}</T></View>)}
          </View>
          {lot.runs ? <T v="small">{RUNS_HINT[lot.runs]}</T> : null}
          <T v="small">VIN, registration and PPSR are checked by Tyrebiter against the official records before listing. Odometer and hours readings are from the seller's photo of the dash or meter; whether they show the true distance can’t be verified. Registration rules differ by state: <Text style={s.link} accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms#t-states`)}>rego and plates ›</Text></T>
        </View>

        <View style={s.pad}>
          <T v="d3">Condition report.</T>
          <Soft><T v="body" style={{ fontSize: 15, lineHeight: 22 }}><Text style={{ fontFamily: F.bold }}>A guide only. </Text>{REMOTE_REPORT} It isn't a mechanical or roadworthy inspection and may not show every fault. {lot.inspected_at ? "A mechanic's inspection report is below." : config?.mechanic?.on !== false ? (atSeller && lot.in_person_viewing ? "Before you bid, inspect it yourself by appointment or book our mobile mechanic." : "Before you bid, you can book our mobile mechanic.") : atSeller ? (lot.in_person_viewing ? "View it by appointment before you bid, and bring a mechanic if you like." : "Ask us anything before you bid.") : "You can order a mechanical inspection from our partner before you bid."} If it's materially different from this listing (wrong year, VIN or transmission, an undisclosed write-off or finance, or major damage not shown), you can make a claim. <Text style={s.link} accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms#t-claims`)}>Claims ›</Text></T></Soft>
          {lot.inspected_at ? (
            <Soft bg="#E9F8EE" style={{ gap: 6 }} testID="inspected-box">
              <T v="strong" style={{ fontSize: 17 }}>Inspected by a mechanic{lot.inspected_by ? ` (${lot.inspected_by})` : ""} on {new Date(lot.inspected_at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}.</T>
              {lot.inspection_summary ? <T v="body" style={{ fontSize: 15, lineHeight: 21 }}>{lot.inspection_summary}</T> : null}
              <LinkText title="Read the full report ›" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/api/lots/${lot.id}/inspection-report`)} style={{ fontSize: 15 }} />
              <T v="small">Done before listing, at the seller's request. It shows the vehicle's condition on that day; you can still order your own.</T>
            </Soft>
          ) : null}
          {lot.visual_grade ? (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                <View style={s.orb}><Text style={s.orbK}>Visual grade</Text><Text style={s.orbV}>{lot.visual_grade}</Text><Text style={s.orbK}>{g[1]}</Text></View>
                <T v="body" style={{ flex: 1, fontSize: 15, lineHeight: 21 }}><Text style={{ fontFamily: F.bold }}>{g[0]} · {g[1]}. </Text>{g[2]}</T>
              </View>
              {cats.map(([label, grade, colour]) => grade ? (
                <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <T v="body" style={{ width: 104, fontSize: 14 }}>{label}</T>
                  <View style={s.track}><View style={[s.fill, { width: `${(5 - LETTER.indexOf(grade)) * 20}%`, backgroundColor: colour }]} /></View>
                  <T v="strong" style={{ width: 18, textAlign: "right" }}>{grade}</T>
                </View>
              ) : null)}
              {lot.tyre_tread ? <T v="small">Tyre tread: {lot.tyre_tread}</T> : null}
              <T v="small">Graded on visible condition only. Mechanical condition isn't graded.</T>
            </View>
          ) : null}
          {flaws.length ? (
            <View style={{ gap: 12 }}>
              <T v="h">Damage and wear.</T>
              <DamageMap flaws={flaws} category={lot.category} />
              {flaws.map((fl, i) => (
                <View key={fl.id} style={{ flexDirection: "row", gap: 12 }}>
                  {fl.url ? <Image source={{ uri: fl.url }} style={s.flawImg} contentFit="cover" /> : <View style={[s.flawImg, { backgroundColor: C.panel }]} />}
                  <View style={{ flex: 1, gap: 2 }}><T v="strong">{flaws.some((x) => x.zone) ? `${i + 1}. ` : ""}{fl.title}</T>{fl.zone ? <T v="small">{ZONE_LABEL[fl.zone]}</T> : null}{fl.note ? <T v="muted">{fl.note}</T> : null}</View>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {lot.category === "trucks" ? (
          <View style={s.pad} testID="truck-details">
            <T v="d3">Specifications.</T>
            {truckDetails(lot, depotPlace(lot) ? (atSeller ? depotPlace(lot) : `Our depot in ${depotPlace(lot)}`) : null, atSeller ? "Where it's kept" : "Collect from").map((g) => (
              <View key={g.key} style={{ gap: 2, marginTop: 6 }}>
                <T v="strong" style={{ fontSize: 17 }}>{g.title}</T>
                {g.rows.map(([k, v]) => <View key={k} style={s.spec}><T v="muted">{k}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{v}</T></View>)}
              </View>
            ))}
            {truckFeatures(lot.features).length ? (
              <View style={{ gap: 6, marginTop: 8 }} testID="truck-features">
                <T v="strong" style={{ fontSize: 17 }}>Fitted</T>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{truckFeatures(lot.features).map((f) => <Text key={f} style={s.feat}>{f}</Text>)}</View>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={s.pad}>
            <T v="d3">Specifications.</T>
            <View>{show(specs).map(([k, v]) => <View key={k} style={s.spec}><T v="muted">{k}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{String(v)}</T></View>)}</View>
          </View>
        )}

        <View style={s.pad}>
          <T v="d3">Checks.</T>
          {known.map(([k, v, ours]) => (
            <View key={k} style={{ flexDirection: "row", gap: 12, paddingVertical: 6 }}>
              <View style={[s.tick, { backgroundColor: ours ? C.mint : C.sun }]}>{ours ? <Icon name="check" size={14} strokeWidth={3.2} /> : <Text style={{ fontFamily: F.heavy, fontSize: 13 }}>i</Text>}</View>
              <View style={{ flex: 1 }}><T v="strong">{k}</T><T v="small">{v}</T></View>
            </View>
          ))}
          <T v="small">Green: checked by Tyrebiter. Yellow: from the seller (their photos, video and written declarations), passed on as they gave it. We list it without visiting it. <Text style={s.link} accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/listing-promise`)}>How we check listings ›</Text></T>
        </View>

        {show(declared).length ? (
          <View style={s.pad}>
            <T v="d3">Seller declarations.</T>
            <T v="muted">Made in writing by the seller, who is responsible for their accuracy.</T>
            <View>{show(declared).map(([k, v]) => <View key={k} style={s.spec}><T v="muted">{k}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{String(v)}</T></View>)}</View>
          </View>
        ) : null}

        {corrections.length ? (
          <View style={s.pad} testID="corrections">
            <T v="d3">Changes to this listing.</T>
            <T v="muted">We corrected these after the listing went live. Everyone who had bid on or was watching it was told, and bidding stayed open for at least 24 hours after each change.</T>
            <View>{corrections.map((c, i) => <View key={i} style={s.spec}><T v="muted">{c.label}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{c.before} → {c.after}</T></View>)}</View>
          </View>
        ) : null}

        {["live", "scheduled", "offers", "referred"].includes(lot.status) ? (
          <View style={s.pad} testID="check-it">
            <T v="d3">How to check it.</T>
            <T v="muted">{atSeller ? (lot.in_person_viewing ? VIEW_BY_APPOINTMENT : "The owner can't host viewings for this one, so the listing is how you see it.") : `${NO_VIEWINGS} The seller's name and address stay private.`}</T>
            <View>{checkIt(lot, { mechanic: config?.mechanic?.on !== false }).map(([t, d], i) => (
              <View key={t} style={s.checkRow}><View style={s.checkNum}><Text style={s.checkNumText}>{i + 1}</Text></View><View style={{ flex: 1, gap: 2 }}><T v="strong">{t}</T><T v="muted" style={{ fontSize: 15, lineHeight: 21 }}>{d}</T></View></View>
            ))}</View>
            {atSeller ? <ViewingBox lotId={lot.id} title={lot.title} suburb={lot.suburb || ""} state={lot.state || ""} inPerson={!!lot.in_person_viewing} auctionAt={sale?.mode === "live" && sale.starts_at ? sale.starts_at : lot.ends_at} open={["live", "scheduled"].includes(lot.status) && (lot.live_state || "waiting") === "waiting"} /> : null}
            {config?.mechanic?.on !== false
              ? <MechanicBox lotId={lot.id} title={lot.title} state={lot.state || ""} auctionAt={sale?.mode === "live" && sale.starts_at ? sale.starts_at : lot.ends_at} open={["live", "scheduled"].includes(lot.status) && (lot.live_state || "waiting") === "waiting"} />
              : <MechanicalInspection lotId={lot.id} title={lot.title} partner={inspector} consultantPhone={consultant?.phone || config?.phone || null} consultantName={consultant?.name || null} canOrder />}
          </View>
        ) : null}

        <View style={s.pad}>
          <T v="d3">{atSeller ? "Viewing & collection." : "Pickup & collection."}</T>
          <View testID="collection-rows">
            {((atSeller ? [
              ["Viewing", lot.in_person_viewing ? "By appointment, where it's kept. Looking and listening only: no road test" : "The owner can't host viewings for this one"],
              ["Before collection", unreg ? "Payment in full" : "Payment in full; we lodge the seller's notice of disposal for them"],
              ["Collect from", `${depotPlace(lot) ? `The seller, in ${depotPlace(lot)}` : "The seller"}${unreg ? ". Sold without plates: it leaves on a carrier, float or trailer, or under a permit" : ""}`],
              ...(unreg && lot.plates_note ? [["Why it has no plates", lot.plates_note]] : []),
              ["Address", "Sent with your confirmed viewing or collection time"],
              ["Getting it home", "Yours to arrange: drive it (with the licence class for its GVM) or use a carrier. Nothing for transport is in our premium"],
              ...(warrantyLine(lot.statutory_warranty) ? [["Statutory warranty", warrantyLine(lot.statutory_warranty) as string]] : []),
            ] : [
              ["Viewings and test drives", "None: buyers never go to the seller's place"],
              ["Before collection", unreg ? "Payment in full, then the certificate of sale in your name" : "Payment in full, then the registration transferred to you"],
              ["Collect from", `${b.depot?.name ? `${b.depot.name}, ` : "Our depot, "}${depotPlace(lot)}${b.depot?.hours ? `. Open ${b.depot.hours}` : ""}${unreg ? ". By carrier, trailer or permit" : ""}`],
              ["Getting it there", `Once it's paid for, our transport partner picks it up from the seller and takes it to the depot${Number(lotFees(fees, lot).transport) > 0 ? `. The ${money(Number(lotFees(fees, lot).transport))} transport is in the buyer's premium` : ""}`],
              ["Address", "The depot's address comes with your confirmed collection time"],
              ...(warrantyLine(lot.statutory_warranty) ? [["Statutory warranty", warrantyLine(lot.statutory_warranty) as string]] : []),
            ]) as [string, string][]).map(([k, v]) => (
              <View key={k} style={s.spec}><T v="muted">{k}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{v}</T></View>
            ))}
          </View>
          {seller && isMarketLot(lot) ? (
            <Soft testID="seller-card">
              <T v="strong">Sold by {seller.name || (seller.business ? "a business seller" : "a private seller")}{seller.name ? ` (${seller.business ? "business" : "private seller"})` : ""}</T>
              <T v="muted">{[summaryLine(seller.summary), seller.id_verified ? "ID verified" : null, sinceLine(seller.since)].filter(Boolean).join(" · ")}</T>
              {seller.name ? <LinkText testID="seller-feedback" title="Read their feedback ›" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/members/${encodeURIComponent(seller.name as string)}`); }} /> : null}
            </Soft>
          ) : null}
          <Soft testID="lot-rights"><T v="strong">Your rights.</T><T v="body" style={{ fontSize: 15, lineHeight: 21 }}>{lot.method === "tender" ? `Tender: ${consumerRights(isMarketLot(lot) ? "market" : "outright", lot.seller_type)}` : consumerRights(isMarketLot(lot) ? "market" : "auction", lot.seller_type)}</T>
            {lot.buy_now_price ? <T v="body" style={{ fontSize: 15, lineHeight: 21 }}><Text style={{ fontFamily: F.bold }}>Buy Now: </Text>{consumerRights(isMarketLot(lot) ? "market" : "outright", lot.seller_type)}</T> : null}
            <LinkText title="Your consumer rights ›" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms#t-asis`)} style={{ fontSize: 15 }} /></Soft>
          {["live", "sold"].includes(lot.status) ? <QuoteBox lotId={lot.id} partner={transporter} title={lot.title} /> : null}
        </View>

        <View style={s.pad}>
          <T v="d3">Questions.</T>
          {questions.length === 0 ? <T v="muted">No public questions yet.</T> : questions.map((q, i) => (
            <Soft key={i}><T v="strong">{q.question}</T><T v="body">{q.answer}</T></Soft>
          ))}
          <QuestionBox lotId={lot.id} mine={mine} open={questionsOpen} path={path} />
        </View>

        <View style={s.pad}>
          <Soft><T v="strong">Buying safely.</T><T v="muted">Pay Tyrebiter only, never the seller. Our bank details never change by email or SMS.{config?.phone ? ` If anything looks wrong, call ${config.phone}.` : ""}</T><ReportLink lotId={lot.id} path={path} /></Soft>
          <LinkText title="How claims and collection work ›" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms#t-claims`)} />
        </View>

        {similar.length ? (
          <View style={[s.pad, { gap: 20 }]}>
            <T v="d3">Similar {noun}s.</T>
            {similar.map((l) => <LotCard key={l.id} lot={l} watched={watched.has(l.id)} onWatch={toggle} compact />)}
          </View>
        ) : null}
      </Screen>
    </>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: 20, gap: 12 },
  hbtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  take: { fontFamily: F.medium, fontSize: 19, lineHeight: 28, letterSpacing: -0.2, color: C.ink },
  link: { fontFamily: F.bold, color: C.blue },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fact: { width: "48.8%", backgroundColor: C.panel, borderRadius: 16, padding: 12, gap: 2 },
  orb: { width: 96, height: 96, borderRadius: 48, backgroundColor: C.sun, alignItems: "center", justifyContent: "center" },
  orbK: { fontFamily: F.bold, fontSize: 10, color: C.ink },
  orbV: { fontFamily: F.heavy, fontSize: 34, lineHeight: 38, color: C.ink },
  track: { flex: 1, height: 10, borderRadius: 5, backgroundColor: C.panel2, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 5 },
  flawImg: { width: 96, height: 72, borderRadius: 12 },
  spec: { flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  feat: { fontFamily: F.bold, fontSize: 14, color: C.ink, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", borderWidth: 1, borderColor: C.line, backgroundColor: "#FFFFFF" },
  tick: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", marginTop: 1 },
  checkRow: { flexDirection: "row", gap: 12, alignItems: "flex-start", paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  checkNum: { width: 26, height: 26, borderRadius: 13, backgroundColor: C.ink, alignItems: "center", justifyContent: "center", marginTop: 1 },
  checkNumText: { fontFamily: F.heavy, fontSize: 12, color: C.lime },
});
