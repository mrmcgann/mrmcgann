// Shapes the app receives. The listing, profile, invoice and fee types are the website's own.
import type { Consultant, Fees, Invoice, Lot, LotFlaw, LotPhoto, LotVideo, Partner, Profile } from "@/lib/types";
import type { Facets, SearchFilters } from "@/lib/search";
import type { Correction } from "@/lib/listing";

export type { Fees, Invoice, Lot, Partner, Profile, Facets, SearchFilters };

export type AppLot = Lot & { cover_url?: string | null };

export interface Me {
  user: { id: string; email: string } | null;
  profile: Profile | null;
  missing: number[];
  watched: number[];
  config: { stripe: boolean; testMode: boolean; sms: boolean; payId?: boolean; bank?: { name: string; bsb: string; account: string; payId: string | null } };
}

export interface AppConfig {
  fees: Fees;
  minVersion: { ios: string; android: string };
  notice: string | null;
  siteUrl: string;
  phone: string;
  supportEmail: string;
  legalName: string;
  abn: string;
  testMode: boolean;
  stripe: boolean;
  sms: boolean;
  stores?: { ios: string | null; android: string | null };
  /** every vehicle is sold only under the hammer (no Buy Now, tenders or offers) */
  liveOnly?: boolean; payDays?: number;
  /** how the auctions run (migration 40): "weekly" (timed, Monday to Thursday) or "live" (the live room); the week in words */
  auctionFormat?: "weekly" | "live" | "own"; weeklyLine?: string;
  /** our mobile mechanic (migration 38): taking bookings, and its fee including GST */
  mechanic?: { on: boolean; fee: number };
  /** what we sell and where it's kept (settings selling.categories / selling.states); unregisteredOnly: every truck is
   *  sold unregistered (selling.unregistered_only) */
  sell?: { categories: string[]; states: string[]; unregisteredOnly?: boolean };
  /** Tyrebiter the reference site's way (migrations 44 to 53): members list their own and buyers pay sellers directly */
  marketplace?: boolean;
  /** the balance (migration 50): the top-up minimum and fees, the withdrawal fee */
  balance?: { minTopup: number; maxTopup: number; feeRate: number; feeMin: number; withdrawalFee: number; minWithdrawal: number };
  /** the listing prices (settings selling: packages by band, extras, parts), read by src/lib/listingPlans.ts */
  prices?: Record<string, unknown>;
}

// bidder_mask is a made-up, name-shaped string (never the real name), shown blurred.
export type BidRow = { amount: number; created_at: string; bidder_tag: string; bidder_mask?: string; is_auto: boolean };

/** An approved listing video; `url` plays directly (mp4, mov or webm). */
export type AppVideo = LotVideo & { url: string };
/** The named consultant buyers contact about a listing. */
export type AppConsultant = Consultant & { photo_url: string | null };
/** "Est. $X/wk" for a listing on its all-in price, worked out on the server (no lender is named). */
export interface FinanceEstimate { weekly: number; amount: number; months: number; rate: number; comparison_rate: number; basis: string; buyNow?: boolean }

export interface LotBundle {
  lot: AppLot;
  photos: (LotPhoto & { url: string })[];
  flaws: (LotFlaw & { url: string | null })[];
  videos: AppVideo[];
  consultant: AppConsultant | null;
  finance: FinanceEstimate | null;
  inspector: Partner | null;
  insurers: boolean;
  warranty?: boolean;
  transporter?: Partner | null;
  corrections?: Correction[];
  /** the marketplace's seller, by member name, with their feedback (migration 48; null on an agent listing) */
  seller?: import("@/lib/feedback").SellerCard | null;
  sale?: { id: number; slug: string; title: string; mode?: string; starts_at?: string | null; live_status?: string;
    /** a weekly auction (migration 40): its close and its auctioneer, named on the listing */
    closes_at?: string | null; weekly?: boolean; auctioneer?: string | null } | null;
  /** the depot the buyer collects from */
  depot?: { id: string; name: string; suburb: string; state: string; postcode: string; hours: string | null } | null;
  /** a vehicle that didn't sell, once it's back in an auction: its new listing */
  relist?: { id: number; sale: { slug: string; title: string; starts_at: string | null } | null } | null;
  questions: { question: string; answer: string; answered_at: string }[];
  watchers: number;
  similar: AppLot[];
  history: BidRow[];
  fees: Fees;
}

export interface MyLotState {
  my_max: number | null;
  is_leader: boolean | null;
  is_seller: boolean | null;
  watched: boolean;
  invoice_id: string | null;
  last_offer: { amount: number; status: string } | null;
  questions: { question: string; answer: string | null; status: string }[];
  /** the reminder while it's watched: 1, 12 or 24 hours before it closes, null for none (migration 54) */
  remind_hours?: number | null;
  /** they've saved this listing's seller to their favourite sellers (migration 54) */
  favourite_seller?: boolean;
}

/** One of the member's favourite sellers (my_favourite_sellers(), migration 54). */
export interface FavouriteSeller {
  name: string;
  added: string;
  since: string;
  summary: import("@/lib/feedback").FeedbackSummary;
  live: number;
}

export type LiveState = Pick<Lot, "status" | "current_bid" | "bid_count" | "ends_at" | "reserve_met" | "reserve_near" | "leader_id" | "decision_by" | "winner_id" | "sold_price" | "sold_via" | "buy_now_price" | "live_state" | "tender_count"> & { server_time?: string };

export interface HomeData { ending: AppLot[]; featured: AppLot | null; fresh: AppLot[]; cats: Record<string, number>; cheap: number; total: number;
  /** the marketplace's featured row (sellers who paid for Premium); newer servers only */
  promoted?: AppLot[];
  /** live auctions on now or starting in the next week (newer servers only) */
  live?: { slug: string; title: string; starts_at: string | null; live_status: string; count: number }[] }
export interface SearchResult { lots: AppLot[]; hasMore: boolean; page: number; facets: Facets | null; filters: SearchFilters; parts: string[] }

// The seller's own listing: bids (names blurred) and the videos they've added.
export type SellerBid = { amount: number; created_at: string; bidder_mask: string; is_auto: boolean };
export type SellerVideo = { id: string; lot_id: number; title: string; status: string; review_note: string | null; created_at: string; public_path: string | null };

/** Transfer of ownership between payment and collection (the buyer's side). */
export interface TransferRow {
  status: "waiting" | "submitted" | "complete"; registration: "registered" | "unregistered"; rego_state: string | null;
  buyer_choice: string | null; transport: string | null; reference: string | null; review_note: string | null;
  seller_done_at: string | null; buyer_said_done_at: string | null; proof_count: number;
}
/** The seller's side of the same transfer (seller_lot_transfer). */
export interface SellerTransferRow { registration: string; rego_state: string | null; status: string; buyer_choice: string | null; seller_done_at: string | null; seller_reference: string | null }

export interface InvoiceDetail {
  invoice: Invoice & { lots: { title: string; suburb: string; state: string; vin: string | null; gst_status: string; category: string; backdrop: string; cover_path: string | null } };
  lines: [string, number][];
  total: number;
  gstTotal: number;
  /** Null when there's no transfer step for this sale (yet). Missing from older servers. */
  transfer?: TransferRow | null;
  /** the hold on the buyer's card (migration 40); missing from older servers */
  hold?: { amount: number; status: string; failure?: string | null; capture_after?: string | null } | null;
  /** Certificate of sale (PDF, needs the session), once paid in full. */
  certificateUrl?: string | null;
  collection: { id: string; status: string; preferred_day: string; preferred_time: string; confirmed_for: string | null; collector_name: string | null; release_code: string; collected_at: string | null } | null;
  /** The pickup from the seller to our depot (never the seller's details). Missing from older servers. */
  pickup?: import("@/lib/transport").BuyerTransport | null;
  /** How it's collected: from the seller where it's kept, or (older listings) our depot. Missing from older servers. */
  collectFrom?: "seller" | "depot";
  /** From the seller: the suburb, and the street address and directions once a collection time is confirmed. */
  sellerPickup?: import("@/lib/transport").BuyerPickup | null;
  /** From the seller: whether a collection time can be booked yet (the seller's notice of disposal is lodged). */
  canBook?: boolean | null;
  /** The street address (the seller's, or the depot's), once the collection time is confirmed. */
  address: string | null;
  claims: { id: string; reason: string; status: string; resolution: string | null; created_at: string }[];
  canClaim: boolean;
  overdueDays: number;
  storagePerDay: number;
  bank: { name: string; bsb: string; account: string; payId: string | null; reference: string; bpayBiller?: string | null; crn?: string | null } | null;
  seller: { legalName: string; abn: string; phone: string; supportEmail: string };
  pdfUrl: string;
}
