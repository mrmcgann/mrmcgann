import { StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { km } from "@/lib/format";
import { CAT, LICENCES, kindLabel, truckDetails, truckFeatures } from "@/lib/vehicles";
import type { Lot } from "@/lib/types";
import { WRITE_OFF, consumerRights, isElectrified } from "@/lib/listing";
import { closeLabel } from "@/lib/listingPlans";
import { deliveryLines, isPartsCategory, paymentLines } from "@/lib/listItem";
import { ASKING_WORDS, LOT_WORDS, QUESTION, listedAgo } from "@/lib/buyWords";
import { MARKET_SAFE_LINE } from "@/lib/marketplace";
import { sinceLine, summaryLine } from "@/lib/feedback";
import { SITE } from "~/lib/env";
import type { LotBundle, MyLotState } from "~/lib/types";
import { useWatch } from "./useWatch";
import { Gallery } from "./Gallery";
import { BidPanel } from "./BidPanel";
import { AskingBox, AskingSafe } from "./AskingBox";
import { QuestionBox, ReportLink } from "./LotExtras";
import { FavouriteSellerButton } from "./Favourites";
import { LotCard } from "./LotCard";
import { LinkText, Screen, Soft, T } from "./kit";
import { C, F } from "./theme";

const shortDate = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** The details table by what it is (the website's MarketLotView: the reference site shows the same few facts for each kind). */
function details(lot: Lot): [string, unknown][] {
  if (isPartsCategory(lot.category)) {
    return [["Condition", lot.condition === "new" ? "New" : lot.condition === "used" ? "Used" : null], ["Type", kindLabel(lot.category, lot.kind)],
      ["Suits", [lot.make, lot.model].filter(Boolean).join(" ") || null], ["Listing", `#${lot.id}`]];
  }
  const rego = lot.registration === "registered" ? `Registered${lot.rego_state ? ` (${lot.rego_state})` : ""}${lot.rego_expiry ? `, until ${shortDate(lot.rego_expiry)}` : ""}`
    : lot.registration === "unregistered" ? "Unregistered" : null;
  return [
    ["Year", lot.year], ["Make", lot.make], ["Model", [lot.model, lot.variant].filter(Boolean).join(" ") || null],
    [lot.category === "cars" ? "Body style" : "Type", kindLabel(lot.category, lot.kind) || CAT[lot.category]?.label],
    ["Kilometres", lot.odometer != null ? km(lot.odometer) : null],
    [lot.category === "aircraft" ? "Airframe hours" : "Hours", lot.hours != null ? `${lot.hours.toLocaleString("en-AU")} hours` : null],
    ["Transmission", lot.transmission], ["Fuel", lot.fuel], ["Engine", [lot.engine, lot.engine_cc ? `${lot.engine_cc.toLocaleString("en-AU")} cc` : null].filter(Boolean).join(" · ") || null],
    ["Drive", lot.drive], ["Colour", lot.colour], ["Seats", lot.seats], ["Sleeps", lot.berths], ["Length", lot.length_m ? `${lot.length_m} m` : null],
    ["GVM", lot.gvm_kg ? `${lot.gvm_kg.toLocaleString("en-AU")} kg` : null],
    ["Licence", lot.licence_class ? LICENCES.find((l) => l[0] === lot.licence_class)?.[1] || lot.licence_class : null],
    ["LAMS approved", lot.lams == null ? null : lot.lams ? "Yes" : "No"],
    ["Battery health", isElectrified(lot.fuel) && lot.ev_battery_soh != null ? `${lot.ev_battery_soh}%` : null],
    ["Registration", rego],
    ["Write-off", lot.write_off_status && lot.write_off_status !== "unknown" ? WRITE_OFF[lot.write_off_status] : null],
    ["Listing", `#${lot.id}`],
  ];
}

/** A marketplace listing (migrations 44 to 52), laid out the way the reference site's app lays one out: the photos, the title and
 *  when it closes, the bid box, then the details, the seller's description, pick-up and shipping, payment, the seller and
 *  their feedback, and the questions the seller has answered. */
export function MarketLot({ b, mine, refreshing, onRefresh, onStatusChange, onMineChange }: {
  b: LotBundle; mine: MyLotState | null; refreshing: boolean; onRefresh: () => void; onStatusChange: () => void; onMineChange: () => void;
}) {
  const { watched, toggle } = useWatch();
  const { lot, photos, questions, watchers, similar, history, fees } = b;
  const videos = b.videos || [], corrections = b.corrections || [], seller = b.seller || null;
  const open = ["live", "scheduled", "referred", "offers"].includes(lot.status);
  const where = [lot.suburb, lot.state].filter(Boolean).join(", ");
  const parts = isPartsCategory(lot.category);
  // an asking price (migration 64): contacted, not bid on; it runs its days and its seller takes it down once it's sold
  const asking = lot.method === "classified";
  const facts = details(lot).filter(([, v]) => v !== null && v !== undefined && v !== "");
  const path = `/lot/${lot.id}`;
  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh} contentStyle={{ paddingHorizontal: 0, gap: 22 }} testID="lot-screen">
      <Gallery photos={photos} videos={videos} externalVideo={lot.video_url} backdropKey={lot.backdrop} vehicleType={lot.vehicle_type} title={lot.title} />
      <View style={s.pad}>
        <T v="eyebrow" style={{ color: C.urgent }}>{[where, `#${lot.id}`].filter(Boolean).join(" · ")}</T>
        <T v="d2">{lot.title}.</T>
        {lot.subtitle ? <T v="muted" style={{ fontSize: 17, lineHeight: 24 }}>{lot.subtitle}</T> : null}
        <T v="small" testID="lot-meta">{[open && lot.ends_at && !asking ? `Closes ${closeLabel(lot.ends_at, lot.state)}` : null, open && asking ? listedAgo(lot.starts_at) : null,
          `${watchers} ${watchers === 1 ? "watcher" : "watchers"}`].filter(Boolean).join(" · ")}</T>
      </View>

      <View style={s.pad}>
        {asking ? <AskingBox lot={lot} mine={mine} />
          : <BidPanel lot={lot} fees={fees} mine={mine} history={history} sale={null} onStatusChange={onStatusChange} onMineChange={onMineChange} />}
      </View>

      <View style={s.pad} testID="lot-details">
        <T v="d3">Details.</T>
        <View>{facts.map(([k, v]) => <View key={k} style={s.spec}><T v="muted">{k}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }} selectable>{String(v)}</T></View>)}</View>
        {lot.category === "trucks" ? truckDetails(lot, where || null, "Where it is").map((g) => (
          <View key={g.key} style={{ gap: 2, marginTop: 6 }} testID="truck-details">
            <T v="strong" style={{ fontSize: 17 }}>{g.title}</T>
            {g.rows.map(([k, v]) => <View key={k} style={s.spec}><T v="muted">{k}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{v}</T></View>)}
          </View>
        )) : null}
        {lot.category === "trucks" && truckFeatures(lot.features).length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 }} testID="truck-features">
            {truckFeatures(lot.features).map((f) => <Text key={f} style={s.feat}>{f}</Text>)}
          </View>
        ) : null}
      </View>

      <View style={s.pad} testID="lot-description">
        <T v="d3">Description.</T>
        {lot.take ? <Text style={s.desc}>{lot.take}</Text> : <T v="muted">The seller hasn't added a description. Ask them below.</T>}
        {lot.owner_note ? <Text style={s.desc}>{lot.owner_note}</Text> : null}
        {lot.known_faults ? <Text style={s.desc}><Text style={{ fontFamily: F.bold }}>Known faults: </Text>{lot.known_faults}</Text> : null}
        <T v="small">Written by the seller, who is responsible for it.</T>
      </View>

      {corrections.length ? (
        <View style={s.pad} testID="corrections">
          <T v="d3">Changes to this listing.</T>
          <T v="muted">{asking ? ASKING_WORDS.changes : "Everyone bidding on or watching it was told about each change."}</T>
          <View>{corrections.map((c, i) => <View key={i} style={s.spec}><T v="muted">{c.label}</T><T v="strong" style={{ flexShrink: 1, textAlign: "right" }}>{`${c.before} → ${c.after}`}</T></View>)}</View>
        </View>
      ) : null}

      <View style={s.pad} testID="lot-shipping">
        <T v="d3">Pick-up and shipping.</T>
        {deliveryLines(lot).map((l) => <T key={l} v="body">{`• ${l}`}</T>)}
        {!parts && lot.registration === "unregistered" ? <T v="small">{LOT_WORDS.unregistered}</T> : null}
      </View>

      <View style={s.pad} testID="lot-payment">
        <T v="d3">Payment.</T>
        {paymentLines(lot).map((l) => <T key={l} v="body">{`• ${l}`}</T>)}
        <T v="muted">{`${asking ? LOT_WORDS.noFeesAsking : LOT_WORDS.noFees}${lot.gst_status === "inc" ? ` ${LOT_WORDS.gstInc}` : ""}`}</T>
        <Soft testID="lot-rights">
          <T v="body" style={{ fontSize: 15, lineHeight: 21 }}>{consumerRights("market", lot.seller_type)}</T>
          <LinkText title="Your rights ›" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/terms#m-rights`)} style={{ fontSize: 15 }} />
        </Soft>
      </View>

      {seller ? (
        <View style={s.pad} testID="lot-seller">
          <T v="d3">About the seller.</T>
          <Soft testID="seller-card" style={{ gap: 4 }}>
            <T v="strong" style={{ fontSize: 17 }}>{seller.name || (seller.business ? "A business seller" : "A private seller")}{seller.name ? ` (${seller.business ? "business" : "private seller"})` : ""}</T>
            <T v="muted">{[summaryLine(seller.summary), sinceLine(seller.since)].filter(Boolean).join(" · ")}</T>
            {seller.name ? <LinkText testID="seller-feedback" title="Read their feedback ›" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/members/${encodeURIComponent(seller.name as string)}`); }} /> : null}
            {seller.store ? <LinkText title={`Visit their store, ${seller.store.name} ›`} onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/stores/${seller.store!.slug}`); }} /> : null}
          </Soft>
          {seller.name ? <FavouriteSellerButton name={seller.name} on={!!mine?.favourite_seller} lotId={lot.id} isSeller={!!mine?.is_seller} onChange={onMineChange} /> : null}
        </View>
      ) : null}

      <View style={s.pad} testID="questions">
        <T v="d3">Questions and answers.</T>
        {questions.length === 0 ? <T v="muted">{asking ? QUESTION.noneAsking : QUESTION.none}</T> : questions.map((q, i) => (
          <View key={i} style={s.qa}><T v="strong">{q.question}</T><T v="body">{q.answer}</T></View>
        ))}
        <QuestionBox lotId={lot.id} mine={mine} open={open} path={path} market />
      </View>

      <View style={s.pad}>
        {asking ? <AskingSafe /> : null}
        <Soft><T v="strong">{asking ? "Report a concern." : "Buying safely."}</T>{asking ? null : <T v="muted">{MARKET_SAFE_LINE}</T>}<ReportLink lotId={lot.id} path={path} /></Soft>
      </View>

      {similar.length ? (
        <View style={[s.pad, { gap: 20 }]}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
            <T v="d3">More like this.</T>
            <Text style={s.more} onPress={() => router.push(`/search?cat=${lot.category}`)}>{`All ${(CAT[lot.category]?.short || "").toLowerCase()} ›`}</Text>
          </View>
          {similar.map((l) => <LotCard key={l.id} lot={l} watched={watched.has(l.id)} onWatch={toggle} compact />)}
        </View>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: 20, gap: 12 },
  spec: { flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  feat: { fontFamily: F.bold, fontSize: 14, color: C.ink, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, overflow: "hidden", borderWidth: 1, borderColor: C.line, backgroundColor: "#FFFFFF" },
  desc: { fontFamily: F.medium, fontSize: 17, lineHeight: 26, color: C.ink },
  qa: { gap: 4, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  more: { fontFamily: F.bold, fontSize: 16, color: C.blue },
});
