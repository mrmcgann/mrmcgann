import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { countdown, dayShort, money } from "@/lib/format";
import { lotFees, priceBreakdown } from "@/lib/fees";
import { allInMoney, estimateAllInText, estimateText, hasEstimate } from "@/lib/estimate";
import { premiumLabel } from "@/lib/transport";
import { coolingOffAd } from "@/lib/afterAuction";
import { useSession } from "~/lib/session";
import { CAT, kindLabel, specLine } from "@/lib/vehicles";
import { isMarketLot } from "@/lib/marketplace";
import { isPartsCategory } from "@/lib/listItem";
import { FEATURED_LABEL, cardLook } from "@/lib/listingPlans";
import { ASKING_WORDS, ON_SALE, SOLD_BY_OFFER, listedAgo, saleLines } from "@/lib/buyWords";
import { PRICE_WAYS, askingView } from "@/lib/priceWays";
import type { AppLot } from "~/lib/types";
import { photoUrl } from "~/lib/env";
import { CarArt, Icon } from "./art";
import { Tag, T, useNow } from "./kit";
import { C, F, backdrop } from "./theme";

export const shownPrice = (l: Pick<AppLot, "status" | "sold_price" | "current_bid" | "start_price" | "bid_count">) =>
  l.status === "sold" ? l.sold_price : l.bid_count > 0 ? l.current_bid : Math.max(Number(l.current_bid) || 0, Number(l.start_price) || 0);

function TimeChip({ lot }: { lot: AppLot }) {
  const live = lot.status === "live";
  const now = useNow(live);
  const market = isMarketLot(lot);
  // an asking price (migration 64): when it was listed, never a countdown
  if (live && lot.method === "classified") return <View style={s.time}><Text style={s.timeText}>{listedAgo(lot.starts_at, now)}</Text></View>;
  const label = live ? (lot.live_state === "waiting" ? `Live auction · ${dayShort(lot.ends_at)}` : lot.live_state === "open" ? "Up now, live" : (lot.method === "tender" ? "Tender · " : "") + countdown(new Date(lot.ends_at || 0).getTime() - now)) : lot.status === "sold" ? "Sold" : lot.status === "offers" ? "Make an offer" : lot.status === "referred" ? (market ? "With the seller" : "Under offer") : lot.status === "passed" ? (market ? "Closed" : "Passed in") : market ? "Closed" : "Ended";
  const soon = live && (lot.live_state === "open" || (!lot.live_state && new Date(lot.ends_at || 0).getTime() - now < 300000));
  return <View style={[s.time, soon && { backgroundColor: C.urgent }]}><Text style={[s.timeText, soon && { color: "#FFFFFF" }]}>{label}</Text></View>;
}

/** A marketplace listing in a list (the website's .mcard): the price the buyer pays and nothing added to it, Buy Now, the
 *  reserve the reference site's way ("No reserve", "Reserve met"), and what the seller paid for (Featured, a highlighted card, a
 *  subtitle). */
function MarketCard({ lot, watched, onWatch, compact }: { lot: AppLot; watched?: boolean; onWatch?: (id: number) => void; compact?: boolean }) {
  const cover = lot.cover_url || photoUrl(lot.cover_path);
  const live = lot.status === "live";
  const look = live ? cardLook(lot) : { featured: false, highlighted: false, subtitle: false };
  // an asking price (migration 64): its price, never bids, a reserve or Buy Now
  const asking = lot.method === "classified";
  const bid = asking ? Number(lot.asking_price ?? lot.start_price) || 0 : Math.max(Number(lot.current_bid) || 0, Number(lot.start_price) || 0);
  const bn = !asking && live && lot.buy_now_price && (Number(lot.current_bid) || 0) < Number(lot.buy_now_price) ? Number(lot.buy_now_price) : null;
  const reserve = !live || asking ? null : !lot.has_reserve ? "No reserve" : lot.reserve_met ? "Reserve met" : null;
  // a store's sale (migration 67): how much off on the photo, the price it was under the price
  const sale = asking && live ? saleLines(lot) : null;
  const parts = isPartsCategory(lot.category);
  const spec = parts ? [lot.condition === "new" ? "New" : lot.condition === "used" ? "Used" : null, kindLabel(lot.category, lot.kind)].filter(Boolean).join(" · ")
    : [specLine(lot) || [lot.year, lot.make].filter(Boolean).join(" "), lot.registration === "unregistered" ? "Unregistered" : null].filter(Boolean).join(" · ");
  // sold by an offer (migration 150): for how much stays between the two of them
  const byOffer = !asking && lot.status === "sold" && !lot.sold_price;
  const ask = asking ? askingView(lot) : null;   // in full, plus GST with the full price too, or on application (migration 164)
  const price = ask ? ask.price : byOffer ? SOLD_BY_OFFER.title : money(lot.status === "sold" && !asking ? lot.sold_price : bid);
  const label = asking ? (lot.near_offer ? `${ASKING_WORDS.label}, ${ASKING_WORDS.nearOffer}` : ASKING_WORDS.label)
    : byOffer ? SOLD_BY_OFFER.card : lot.status === "sold" ? "Sold for" : lot.bid_count ? `Current bid · ${lot.bid_count} bid${lot.bid_count === 1 ? "" : "s"}` : "Starting price";
  return (
    <Pressable testID={`lot-${lot.id}`} accessibilityRole="button" accessibilityLabel={`${lot.title}, ${label.toLowerCase()}${byOffer ? "" : ` ${price}`}${sale ? `, ${sale.was.toLowerCase()}` : ""}${bn ? `, Buy Now ${money(bn)}` : ""}`}
      onPress={() => router.push(`/lot/${lot.id}`)} style={[{ gap: 12 }, look.highlighted && s.hl]}>
      <View style={[s.stage, { backgroundColor: backdrop(lot.backdrop), height: compact ? 170 : 220 }]}>
        {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessibilityIgnoresInvertColors /> : (
          <View style={s.art}><CarArt type={lot.vehicle_type || CAT[lot.category]?.silhouette} width={compact ? 210 : 260} /></View>
        )}
        <View style={s.topRow}>
          <TimeChip lot={lot} />
          {onWatch ? (
            <Pressable testID={`watch-${lot.id}`} accessibilityRole="button" accessibilityLabel={watched ? "Remove from watchlist" : "Add to watchlist"} hitSlop={8} onPress={() => onWatch(lot.id)} style={s.heart}>
              <Icon name={watched ? "heartOn" : "heart"} size={20} />
            </Pressable>
          ) : null}
        </View>
        <View style={s.bottomRow}>
          {look.featured ? <Tag label={FEATURED_LABEL} color={C.ink} ink="#FFFFFF" testID={`card-featured-${lot.id}`} /> : <View />}
          {reserve ? <Tag label={reserve} color={reserve === "No reserve" ? C.lime : C.mint} testID={`card-reserve-${lot.id}`} /> : null}
          {sale ? <Tag label={sale.off || ON_SALE} color={C.sun} testID={`card-sale-${lot.id}`} /> : null}
        </View>
      </View>
      <View style={{ gap: 3, paddingHorizontal: 4 }}>
        <T v="eyebrow">{[lot.suburb, lot.state].filter(Boolean).join(" ")}</T>
        <T v="title" numberOfLines={2} style={{ fontSize: compact ? 17 : 19, lineHeight: compact ? 21 : 23 }}>{lot.title}</T>
        {look.subtitle && lot.subtitle ? <T v="body" numberOfLines={1} style={{ fontSize: 15, color: C.ink2, fontFamily: F.semibold }}>{lot.subtitle}</T> : null}
        {spec ? <T v="small" numberOfLines={1}>{spec}</T> : null}
        <View style={s.row}><T v="small">{ask?.poa ? "" : label}</T><Text style={s.price2}>{price}</Text></View>
        {ask?.full ? <View style={s.row}><T v="small">{PRICE_WAYS.includingLabel}</T><Text style={s.price2}>{ask.full}</Text></View> : null}
        {sale ? <T v="small" style={{ alignSelf: "flex-end" }} testID={`card-was-${lot.id}`}>{sale.was}</T> : null}
        {bn ? <View style={s.row}><T v="small">Buy Now</T><Text style={s.price2} testID={`card-buynow-${lot.id}`}>{money(bn)}</Text></View> : null}
      </View>
    </Pressable>
  );
}

/** A vehicle in a list: photo (or silhouette) on its colour, when it's offered, watch heart, and the estimate or bid
 *  with its all-in amount in the same size, the buyer's premium and whether there's a statutory warranty. */
export const LotCard = memo(function LotCard({ lot, watched, onWatch, compact }: { lot: AppLot; watched?: boolean; onWatch?: (id: number) => void; compact?: boolean }) {
  if (isMarketLot(lot)) return <MarketCard lot={lot} watched={watched} onWatch={onWatch} compact={compact} />;
  return <AgentCard lot={lot} watched={watched} onWatch={onWatch} compact={compact} />;
});

function AgentCard({ lot, watched, onWatch, compact }: { lot: AppLot; watched?: boolean; onWatch?: (id: number) => void; compact?: boolean }) {
  const cover = lot.cover_url || photoUrl(lot.cover_path);
  const price = shownPrice(lot);
  const { config } = useSession();
  const fees = config?.fees ? lotFees(config.fees, lot) : null;
  const upNow = lot.status === "live" && lot.live_state === "open";
  const showEstimate = hasEstimate(lot) && lot.status !== "sold" && !upNow;
  const tender = lot.method === "tender" && lot.status === "live";
  const terms = [lot.status !== "sold" && fees ? premiumLabel(fees) : null, lot.statutory_warranty === false ? "No statutory warranty" : lot.statutory_warranty ? "Statutory warranty applies" : null,
    lot.status !== "sold" ? coolingOffAd(lot.state) : null].filter(Boolean).join(" · ");
  const open = () => router.push(`/lot/${lot.id}`);
  return (
    <Pressable testID={`lot-${lot.id}`} accessibilityRole="button" accessibilityLabel={`${lot.title}, ${lot.bid_count ? "current bid" : "starting at"} ${money(price)}`} onPress={open} style={{ gap: 12 }}>
      <View style={[s.stage, { backgroundColor: backdrop(lot.backdrop), height: compact ? 170 : 220 }]}>
        {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessibilityIgnoresInvertColors /> : (
          <View style={s.art}><CarArt type={lot.vehicle_type || CAT[lot.category]?.silhouette} width={compact ? 210 : 260} /></View>
        )}
        <View style={s.topRow}>
          <TimeChip lot={lot} />
          {onWatch ? (
            <Pressable testID={`watch-${lot.id}`} accessibilityRole="button" accessibilityLabel={watched ? "Remove from watchlist" : "Add to watchlist"} hitSlop={8} onPress={() => onWatch(lot.id)} style={s.heart}>
              <Icon name={watched ? "heartOn" : "heart"} size={20} />
            </Pressable>
          ) : null}
        </View>
        <View style={s.bottomRow}>
          {lot.visual_grade ? <Tag label={`Grade ${lot.visual_grade}`} color="rgba(255,255,255,0.92)" /> : <View />}
          {lot.method === "tender" && lot.status === "live" ? <Tag label={`${lot.tender_count || 0} tender${lot.tender_count === 1 ? "" : "s"}`} color={C.lilac} /> : lot.status === "live" && lot.has_reserve && !lot.reserve_met && lot.bid_count > 0 ? <Tag label="Reserve not met" color={C.sun} /> : lot.status === "live" && !lot.has_reserve ? <Tag label="No reserve" color={C.mint} /> : null}
        </View>
      </View>
      <View style={{ gap: 3, paddingHorizontal: 4 }}>
        <T v="eyebrow">{[lot.suburb, lot.state].filter(Boolean).join(" ")}</T>
        <T v="title" numberOfLines={2} style={{ fontSize: compact ? 17 : 19, lineHeight: compact ? 21 : 23 }}>{lot.title}</T>
        <T v="small" numberOfLines={1}>{[specLine(lot) || [lot.year, lot.make].filter(Boolean).join(" "), lot.registration === "unregistered" ? "Unregistered" : null].filter(Boolean).join(" · ")}</T>
        {tender ? (
          <View style={s.row}><Text style={s.price}>{`From ${money(lot.start_price)}`}</Text><T v="small">Sealed tender</T></View>
        ) : showEstimate ? (
          <View testID={`card-estimate-${lot.id}`}>
            <View style={s.row}><T v="small">Estimate</T><Text style={s.price2}>{estimateText(lot)}</Text></View>
            {fees ? <View style={s.row}><T v="small">All-in</T><Text style={s.price2}>{estimateAllInText(lot, fees)}</Text></View> : null}
          </View>
        ) : (
          <View>
            <View style={s.row}><T v="small">{lot.status === "sold" ? "Sold for" : lot.bid_count ? "Current bid" : "Opening bid"}</T><Text style={s.price2}>{money(price)}</Text></View>
            {fees && lot.status !== "sold" ? <View style={s.row}><T v="small">All-in</T><Text style={s.price2}>{allInMoney(priceBreakdown(Number(price) || 0, fees).total)}</Text></View> : null}
          </View>
        )}
        {!tender && lot.status !== "sold" ? <T v="small">{lot.bid_count ? `${lot.bid_count} ${lot.live_state === "waiting" ? "early " : ""}bid${lot.bid_count === 1 ? "" : "s"}` : lot.live_state === "waiting" ? "Leave an early bid" : "No bids yet"}</T> : null}
        {terms ? <T v="small" style={{ fontSize: 12, lineHeight: 16 }} testID={`card-terms-${lot.id}`}>{terms}</T> : null}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  hl: { backgroundColor: "#FFF6D9", borderRadius: 32, padding: 10, paddingBottom: 16, borderWidth: 2, borderColor: C.sun, marginHorizontal: -10 },
  stage: { borderRadius: 26, overflow: "hidden", justifyContent: "flex-end" },
  art: { position: "absolute", left: 0, right: 0, bottom: 36, alignItems: "center" },
  topRow: { position: "absolute", top: 12, left: 12, right: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  bottomRow: { position: "absolute", bottom: 12, left: 12, right: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  time: { height: 30, borderRadius: 15, paddingHorizontal: 12, backgroundColor: "#FFFFFF", justifyContent: "center" },
  timeText: { fontFamily: F.heavy, fontSize: 13, color: C.ink, fontVariant: ["tabular-nums"] },
  heart: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  price: { fontFamily: F.heavy, fontSize: 24, letterSpacing: -0.6, color: C.ink },
  price2: { fontFamily: F.heavy, fontSize: 18, letterSpacing: -0.4, color: C.ink, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginTop: 2, gap: 10 },
});
