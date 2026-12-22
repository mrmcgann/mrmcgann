import "server-only";
import { unstable_cache } from "next/cache";
import { supabasePublic } from "@/lib/supabase/anon";
import { env } from "@/lib/env";
import { searchLots, lotFacets, PAGE_SIZE } from "@/lib/data";
import type { SearchFilters } from "@/lib/search";
import { DEFAULT_FEES, type Consultant, type Depot, type Fees, type Lot, type LotFlaw, type LotPhoto, type LotVideo, type Partner, type Sale } from "@/lib/types";
import type { Correction } from "@/lib/listing";
import type { Calendar } from "@/lib/calendar";
import type { Banner } from "@/lib/ads";
import { marketplaceSettings } from "@/lib/marketplace";

// Public data, cached and shared by every visitor. At 10,000 people on the site
// the database sees a few queries a second for these pages, not thousands.
// Live prices on a lot page come from /api/lots/[id]/live and Realtime, so a
// few seconds of cache here never shows anyone a stale bid for long.

// In the marketplace (selling.model 'platform', migration 44) both say what it means, as the database does: no buyer
// fees, the buyer pays the seller, every kind of vehicle in every state (marketplaceSettings in src/lib/marketplace.ts).
export const getFeesCached = unstable_cache(async (): Promise<Fees> => {
  const { data } = await supabasePublic().from("settings").select("key, value").in("key", ["fees", "selling"]);
  const s = Object.fromEntries((data || []).map((r: { key: string; value: unknown }) => [r.key, r.value])) as Record<string, Record<string, unknown>>;
  return { ...DEFAULT_FEES, ...(marketplaceSettings(s).fees || {}) } as Fees;
}, ["fees"], { revalidate: 300, tags: ["settings"] });

export const getSettingsCached = unstable_cache(async () => {
  const { data } = await supabasePublic().from("settings").select("key, value");
  return marketplaceSettings(Object.fromEntries((data || []).map((r: { key: string; value: unknown }) => [r.key, r.value])) as Record<string, Record<string, unknown>>);
}, ["settings"], { revalidate: 300, tags: ["settings"] });

// The banners running in our ad spots (migration 43), from the database's ad server (ad_served(), migration 118): only
// those running now, and only the public part (no link, advertiser or price), a campaign's with how it was bought and
// one bought by the thousand views with its weight and aim. A minute's cache, so a booking starts on time and a
// campaign keeps its pace. (This website's spots aren't told what page they're on, so they show campaigns aimed at
// every page, never one aimed at a category, state or price.)
export const getAdBannersCached = unstable_cache(async (): Promise<Banner[]> => {
  const { data, error } = await supabasePublic().rpc("ad_served");
  if (error || !Array.isArray(data)) return [];
  return data as Banner[];
}, ["ad-banners"], { revalidate: 60, tags: ["ads"] });

export interface LotBundle {
  lot: Lot;
  photos: LotPhoto[];
  flaws: LotFlaw[];
  questions: { question: string; answer: string; answered_at: string }[];
  watchers: number;
  videos: LotVideo[];
  consultant: Consultant | null;
  corrections: Correction[];
  sale: Pick<Sale, "id" | "slug" | "title" | "mode" | "starts_at" | "live_status" | "closes_at" | "weekly" | "auctioneer"> | null;
  /** the depot the buyer collects from (public parts only) */
  depot?: Pick<Depot, "id" | "name" | "suburb" | "state" | "postcode" | "hours"> | null;
  /** a vehicle that didn't sell, once it's back in an auction: its new listing (relisted drafts aren't public) */
  relist?: { id: number; sale: Pick<Sale, "slug" | "title" | "starts_at"> | null } | null;
}

const CONSULTANT_COLS = "id, name, title, phone, email, photo_path, is_default";

export function getLotCached(id: number) {
  return unstable_cache(async (): Promise<LotBundle | null> => {
    const db = supabasePublic();
    const { data: lot } = await db.from("lots").select("*").eq("id", id).maybeSingle();
    if (!lot) return null;
    const [{ data: photos }, { data: flaws }, { data: questions }, { data: watchers }, { data: videos }, { data: consultants }, { data: corrections }, { data: sale }, { data: depot }] = await Promise.all([
      db.from("lot_photos").select("*").eq("lot_id", id).order("sort"),
      db.from("lot_flaws").select("*").eq("lot_id", id).order("sort"),
      db.from("lot_questions").select("question, answer, answered_at").eq("lot_id", id).eq("public", true).eq("status", "answered").order("created_at").limit(50),
      db.rpc("lot_watchers", { p_lot: id }),
      db.rpc("lot_videos_public", { p_lot: id }),
      // The listing's consultant, or the default one.
      lot.consultant_id
        ? db.from("consultants").select(CONSULTANT_COLS).or(`id.eq.${lot.consultant_id},is_default.eq.true`).eq("active", true)
        : db.from("consultants").select(CONSULTANT_COLS).eq("is_default", true).eq("active", true),
      db.from("lot_corrections").select("field, label, before, after, created_at").eq("lot_id", id).order("created_at").limit(100),
      lot.sale_id ? db.from("sales").select("id, slug, title, mode, starts_at, live_status, closes_at, weekly, auctioneer").eq("id", lot.sale_id).maybeSingle() : Promise.resolve({ data: null }),
      lot.depot_id ? db.from("depots").select("id, name, suburb, state, postcode, hours").eq("id", lot.depot_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const cs = (consultants || []) as Consultant[];
    const consultant = cs.find((c) => c.id === lot.consultant_id) || cs.find((c) => c.is_default) || null;
    let relist: LotBundle["relist"] = null;
    if (["passed", "cancelled"].includes(lot.status)) {
      const { data: again } = await db.from("lots").select("id, sale_id").eq("relisted_from", id).in("status", ["live", "scheduled"]).order("id", { ascending: false }).limit(1).maybeSingle();
      if (again) {
        const { data: s2 } = again.sale_id ? await db.from("sales").select("slug, title, starts_at").eq("id", again.sale_id).maybeSingle() : { data: null };
        relist = { id: Number(again.id), sale: (s2 as NonNullable<LotBundle["relist"]>["sale"]) || null };
      }
    }
    return { lot: lot as Lot, photos: (photos || []) as LotPhoto[], flaws: (flaws || []) as LotFlaw[], questions: questions || [], watchers: Number(watchers || 0), videos: (videos || []) as LotVideo[], consultant,
      corrections: (corrections || []) as Correction[], sale: (sale as LotBundle["sale"]) || null, depot: (depot as LotBundle["depot"]) || null, relist };
  }, ["lot", String(id)], { revalidate: 20, tags: [`lot-${id}`] })();
}

// Active finance, insurance and inspection partners, in the order admins set.
export const getPartnersCached = unstable_cache(async (): Promise<Partner[]> => {
  let q = supabasePublic().from("partners").select("*").eq("active", true).order("sort").order("name");
  if (!env.testMode) q = q.eq("sample", false); // sample partners from seed.sql only show in test mode
  const { data } = await q;
  return (data || []) as Partner[];
}, ["partners"], { revalidate: 300, tags: ["partners"] });

export function searchLotsCached(f: SearchFilters, page = 1) {
  return unstable_cache(
    () => searchLots(supabasePublic(), f, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ["search", JSON.stringify(f), String(page)],
    { revalidate: 15, tags: ["lots"] },
  )();
}

// Filter counts don't depend on the sort order, so one cache entry serves every sort.
export function facetsCached(f: SearchFilters) {
  const { sort: _sort, ...key } = f;
  return unstable_cache(() => lotFacets(supabasePublic(), key), ["facets", JSON.stringify(key)], { revalidate: 30, tags: ["lots"] })();
}

export const getHomeCached = unstable_cache(async () => {
  const db = supabasePublic();
  const [{ data: ending }, { data: feat }, { data: fresh }, { data: promo }] = await Promise.all([
    // closing soon is an auction's (an asking-price listing just runs out: migration 64)
    db.from("lots").select("*").eq("status", "live").neq("method", "classified").order("ends_at").limit(8),
    db.from("lots").select("*").eq("status", "live").eq("featured", true).order("ends_at").limit(1),
    db.from("lots").select("*").eq("status", "live").order("published_at", { ascending: false, nullsFirst: false }).limit(4),
    // listings whose sellers paid for a home page spot (Premium, or the extra; migration 47): they take turns, hour by hour
    db.from("lots").select("*").eq("status", "live").eq("home_feature", true).order("ends_at").limit(48),
  ]);
  const paid = (promo || []) as Lot[];
  const turn = paid.length ? Math.floor(Date.now() / 3600000) % paid.length : 0;
  const promoted = paid.slice(turn).concat(paid.slice(0, turn)).slice(0, 8);
  const featured = ((feat || [])[0] || (ending || [])[0] || null) as Lot | null;
  const { data: featuredPhotos } = featured ? await db.from("lot_photos").select("path, angle").eq("lot_id", featured.id).order("sort").limit(5) : { data: [] };
  return { ending: (ending || []) as Lot[], featured, featuredPhotos: (featuredPhotos || []) as { path: string; angle: string | null }[], fresh: (fresh || []) as Lot[], promoted };
}, ["home"], { revalidate: 15, tags: ["lots"] });

// The seller beside a marketplace listing, and a member's public profile (migration 48): their member name and feedback.
export function getSellerCardCached(lotId: number) {
  return unstable_cache(async () => {
    const { data } = await supabasePublic().rpc("lot_seller_card", { p_lot: lotId });
    return (data || null) as import("./feedback").SellerCard | null;
  }, ["seller-card", String(lotId)], { revalidate: 60, tags: ["members", `lot-${lotId}`] })();
}

export function getMemberCached(name: string, page = 1) {
  return unstable_cache(async () => {
    const { data } = await supabasePublic().rpc("member_profile", { p_name: name, p_limit: 20, p_offset: (Math.max(1, page) - 1) * 20 });
    return (data || null) as import("./feedback").MemberProfile | null;
  }, ["member", name.toLowerCase(), String(page)], { revalidate: 60, tags: ["members"] })();
}

// Stores (migration 49): every one on show, and one store's page.
export const getStoresCached = unstable_cache(async () => {
  const { data } = await supabasePublic().from("stores").select("slug, name, tagline, logo_path, colour, suburb, state, licence").order("created_at", { ascending: false }).limit(500);
  return (data || []) as { slug: string; name: string; tagline: string | null; logo_path: string | null; colour: string; suburb: string | null; state: string | null; licence: string | null }[];
}, ["stores"], { revalidate: 60, tags: ["stores"] });

/** The stores on show by name, with what each has live (store_names(), migration 66): the search bar's suggestions. */
export const getStoreNamesCached = unstable_cache(async () => {
  const { data } = await supabasePublic().rpc("store_names");
  return (Array.isArray(data) ? data : []) as import("./stores").StoreName[];
}, ["store-names"], { revalidate: 60, tags: ["stores"] });

export function getStoreCached(slug: string) {
  return unstable_cache(async () => {
    const { data } = await supabasePublic().rpc("store_page", { p_slug: slug });
    return (data || null) as import("./stores").StorePage | null;
  }, ["store", slug.toLowerCase()], { revalidate: 60, tags: ["stores"] })();
}

export function getSimilarCached(category: string, excludeId: number) {
  return unstable_cache(async () => {
    const { data } = await supabasePublic().from("lots").select("*").eq("status", "live").eq("category", category).neq("id", excludeId).order("ends_at").limit(4);
    return (data || []) as Lot[];
  }, ["similar", category, String(excludeId)], { revalidate: 60, tags: ["lots"] })();
}

export type BidRow = { amount: number; created_at: string; bidder_tag: string; bidder_mask: string; is_auto: boolean };

// seconds: 2 for the live endpoint; pages use a longer value so they aren't rebuilt every 2 s.
export function getHistoryCached(id: number, seconds = 2) {
  return unstable_cache(async () => {
    const { data } = await supabasePublic().rpc("bid_history", { p_lot: id, p_limit: 10 });
    return ((data || []) as BidRow[]).map(({ amount, created_at, bidder_tag, bidder_mask, is_auto }) => ({ amount, created_at, bidder_tag, bidder_mask, is_auto }));
  }, ["history", String(id), String(seconds)], { revalidate: seconds, tags: [`lot-${id}`] })();
}

// Published fleet sales, with live counts and closing windows.
export type SaleStats = { live: number; sold: number; total: number; first_end: string | null; last_end: string | null };
export const getSalesCached = unstable_cache(async () => {
  const db = supabasePublic();
  const { data } = await db.from("sales").select("*").eq("published", true).order("created_at", { ascending: false }).limit(50);
  const sales = (data || []) as Sale[];
  const stats = await Promise.all(sales.map((x) => db.rpc("sale_stats", { p_sale: x.id }).then((r) => (r.data || {}) as SaleStats)));
  return sales.map((x, i) => ({ ...x, stats: stats[i] }));
}, ["sales"], { revalidate: 60, tags: ["sales", "lots"] });

export function getSaleCached(slug: string) {
  return unstable_cache(async () => {
    const db = supabasePublic();
    const { data } = await db.from("sales").select("*").eq("slug", slug).eq("published", true).maybeSingle();
    if (!data) return null;
    const { data: stats } = await db.rpc("sale_stats", { p_sale: data.id });
    return { ...(data as Sale), stats: (stats || {}) as SaleStats };
  }, ["sale", slug], { revalidate: 30, tags: ["sales", "lots"] })();
}

// The auction calendar (live sales, fleet sales, tenders and timed closings by day), for /calendar and its .ics feed.
export const getCalendarCached = unstable_cache(async (): Promise<Calendar> => {
  const { data } = await supabasePublic().rpc("auction_calendar", { p_days: 21 });
  const c = (data || {}) as Partial<Calendar>;
  return { sales: c.sales || [], days: c.days || [] };
}, ["calendar"], { revalidate: 120, tags: ["sales", "lots"] });
