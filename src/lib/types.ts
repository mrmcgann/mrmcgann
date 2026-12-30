import type { DeliveryChoice, ShipTo } from "./shipping.ts";

export type Grade = "A" | "B" | "C" | "D" | "E";
export type LotStatus = "draft" | "scheduled" | "live" | "referred" | "offers" | "sold" | "passed" | "cancelled";

export interface Lot {
  id: number;
  status: LotStatus;
  title: string;
  short_title: string | null;
  subtitle: string | null;
  // pick-up, shipping and payment, the reference site's way (migration 52); new or used for parts and gear
  pickup?: "allowed" | "must" | "none";
  /** each shipping cost, and where it delivers to when its template says (migration 94: "AU" or one state) */
  shipping?: { label: string; cost: number; to?: string }[];
  ship_arrange?: boolean;
  /** free shipping Australia-wide, and each item's or the order's cost (migration 90) */
  ship_free?: boolean;
  ship_per?: "item" | "order";
  /** a shipping template's delivery times (migration 93): its handling time, cut-off and each way's delivery time */
  ship_handling?: number | null;
  ship_cutoff?: string | null;
  ship_times?: string[] | null;
  pay_methods?: string[];
  pay_note?: string | null;
  condition?: "new" | "demo" | "used" | null;
  // the marketplace's listing plan (migration 47): how long it runs, when it closes, what the seller paid for
  run_days?: number | null;
  end_hour?: number | null;
  package?: "basic" | "standard" | "premium";
  extras?: ("subtitle" | "highlight" | "feature")[];
  promo_rank?: number;
  /** a dealer's 7-day boost lifts it (migration 165) */
  boosted?: boolean;
  highlighted?: boolean;
  home_feature?: boolean;
  card_subtitle?: boolean;
  /** whether it shows a 360° spin (a card's 360° tag; the API's cards carry it: migration 88) */
  spin?: boolean | null;
  /**
   * its business's store while it's on show: its name and logo, under the listing on its card, as the reference site's dealer logo
   * appears under a dealer's vehicles on its search cards (the API's cards carry it; null otherwise)
   */
  store?: { name: string; logo_url: string | null } | null;
  /** its point (migration 123: its suburb's, else its postcode's middle), and on a search near a place how far it is, in
   *  whole kilometres (the API's search cards carry it) */
  lat?: number | null;
  lng?: number | null;
  distance?: number | null;
  vehicle_type: import("./vehicles").VehicleType;
  category: import("./vehicles").CategoryKey;
  kind?: string | null;
  drive?: "2WD" | "4WD" | "AWD" | null;
  engine_cc?: number | null;
  hours?: number | null;
  licence_class?: string | null;
  lams?: boolean | null;
  berths?: number | null;
  length_m?: number | null;
  fuel_group?: string | null;
  trans_group?: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  variant: string | null;
  body: string | null;
  engine: string | null;
  transmission: string | null;
  fuel: string | null;
  odometer: number | null;
  colour: string | null;
  seats: number | null;
  keys: number | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
  backdrop: string;
  take: string | null;
  owner_note: string | null;
  service_history: string | null;
  known_faults: string | null;
  roadworthy_note: string | null;
  ppsr_clear: boolean | null;
  ppsr_note: string | null;
  visual_grade: Grade | null;
  grade_paint: Grade | null;
  grade_interior: Grade | null;
  grade_tyres: Grade | null;
  tyre_tread: string | null;
  has_reserve: boolean;
  reserve_met: boolean;
  /** The next bid would reach the reserve (migration 40): shown as "Next bid meets reserve", never the reserve itself. */
  reserve_near?: boolean;
  buy_now_price: number | null;
  /** an auction's Buy Now price while it can't be used (migration 152) */
  buy_now_was?: number | null;
  /** goes up by one each time something a screen shows of it as it changes does, so an older copy is never shown over a newer one (migrations 152 and 177) */
  rev?: number;
  /** how many, and how many have sold: a Buy Now only listing's (migration 89); one otherwise */
  quantity?: number;
  quantity_sold?: number;
  start_price: number;
  current_bid: number;
  bid_count: number;
  /** who's in front and who it went to, by the made-up names the bid history has for them (src/lib/livePrices.ts): what the new website and the apps are given */
  leader?: string | null;
  winner?: string | null;
  /** and their account numbers, which only this first website has: they never go out with a listing (migration 177) */
  leader_id: string | null;
  starts_at: string | null;
  ends_at: string | null;
  decision_by: string | null;
  winner_id: string | null;
  sold_price: number | null;
  sold_via: string | null;
  featured: boolean;
  created_at: string;
  cover_path?: string | null;
  published_at?: string | null;
  vin?: string | null;
  rego_plate?: string | null;
  rego_state?: string | null;
  rego_expiry?: string | null;
  registration?: "registered" | "unregistered" | null;
  engine_no?: string | null;
  runs?: "drives" | "starts" | "no_start" | "untested" | null;
  seller_type?: "private" | "business" | null;
  verified?: string[] | null;
  verified_at?: string | null;
  ev_battery_soh?: number | null;
  ev_battery_report?: string | null;
  /** always false: buyers never view vehicles at the seller's place */
  in_person_viewing?: boolean;
  inspected_at?: string | null;
  inspected_by?: string | null;
  inspection_summary?: string | null;
  relisted_from?: number | null;
  /** passed in because the auction finished before it was offered (its early bids lapsed) */
  not_offered?: boolean;
  corrected_at?: string | null;
  sale_id?: number | null;
  /** "auction" (timed or live), "tender" (sealed, revealed at close) or "classified" (an asking price, migration 64:
   *  buyers ring or email the seller, and nothing is bought on Tyrebiter but by an offer: migration 150) */
  method?: "auction" | "tender" | "classified" | "buynow";
  /** an asking-price listing's price, whether the seller is open to offers, and whether their number shows */
  asking_price?: number | null;
  /** how it shows (migration 164; priceWays.ts): the full price, plus GST (the full price beside it), or on application (no
   *  price at all) */
  price_type?: "asking" | "plus_gst" | "poa";
  /** when it was taken down (migration 58: by our team; migration 64: by its seller too) */
  withdrawn_at?: string | null;
  near_offer?: boolean;
  show_phone?: boolean;
  /** buyers can make an offer on it while it's open (migration 150): a private seller's choice */
  takes_offers?: boolean;
  /** a store's sale (migration 67): the price it came down from and when the sale ends (both, or neither), and when the
   *  asking price started (it must hold 28 days before a sale) */
  was_price?: number | null;
  sale_ends_at?: string | null;
  price_since?: string | null;
  /** in a live auction: waiting its turn, up now, or done */
  live_state?: "waiting" | "open" | "closed" | null;
  sale_order?: number | null;
  extend_seconds?: number | null;
  tender_count?: number;
  build_date?: string | null;
  compliance_date?: string | null;
  gvm_kg?: number | null;
  /** a car's safety rating (migration 158): its fewest stars, and its most when it could be either of two models */
  safety?: number | null;
  safety_top?: number | null;
  write_off_status?: "none" | "repairable" | "statutory" | "unknown";
  stolen_clear?: boolean | null;
  ppsr_cert_no?: string | null;
  ppsr_checked_at?: string | null;
  gst_status?: "private" | "inc";
  service_books?: boolean | null;
  video_url?: string | null;
  /** a listing's YouTube video, its id (migration 124) */
  youtube?: string | null;
  disclosures?: Disclosures;
  views?: number;
  seller_id?: string | null;
  consultant_id?: string | null;
  fees?: Partial<Record<keyof Fees, number | string>> | null;
  /** where the buyer collects it: from the seller (the way we run; lots.suburb is the seller's suburb) or from a depot (the earlier way) */
  collect_from?: "depot" | "seller";
  /** New South Wales: why a vehicle sold without plates has none */
  plates_note?: string | null;
  /** Truck specifications (migration 37): axle configuration ("6x4"), GCM and tare (kg), power (hp), cab, rear suspension, emissions standard. */
  configuration?: string | null; gcm_kg?: number | null; tare_kg?: number | null; engine_hp?: number | null;
  cab?: "day" | "sleeper" | "crew" | null; suspension?: "air" | "spring" | "mixed" | null; emissions?: string | null;
  /** More of what truck buyers look for (migration 38): gearbox, rear axles, brakes, wheelbase (mm), fuel capacity (litres),
   *  body size, and fitted features (keys of TRUCK_FEATURES in vehicles.ts). All key facts once it's live. */
  gearbox?: string | null; rear_axles?: string | null; brakes?: string | null; wheelbase_mm?: number | null;
  fuel_capacity_l?: number | null; body_size?: string | null; features?: string[] | null;
  /** the depot the buyer collects from, for a listing collected from a depot (lots.suburb/state/postcode are then the depot's) */
  depot_id?: string | null;
  /** the transport from the seller to the depot (before GST), part of the buyer's premium; locked when bidding opens */
  transport_fee?: number | null;
  /** whether a statutory warranty applies (stated before bidding opens) */
  statutory_warranty?: boolean | null;
  /** the auction estimate: where we expect the hammer to fall (whole dollars; the reserve is never above the low end) */
  estimate_low?: number | null;
  estimate_high?: number | null;
  /** the date on the seller's safety or roadworthy certificate (a registered vehicle in a state that needs one) */
  roadworthy_issued_on?: string | null;
}

/** Our transport partner's yard, where buyers collect (public parts; the street address is private). */
export interface Depot { id: string; name: string; suburb: string; state: string; postcode: string; hours: string | null; active?: boolean; partner_id?: string | null }

// What the seller declared when they signed the agency agreement (shown on the listing).
export interface Disclosures {
  accident?: string; flood?: string; hail?: string; write_off?: string; modifications?: string;
  odometer_concerns?: string; finance?: string; keys?: string; service_books?: boolean | string;
  known_faults?: string; warning_lights?: string; rego_expiry?: string; starts_and_drives?: string; business?: string;
  previous_use?: string; recalls?: string;
}

export interface LotPhoto { id: string; lot_id: number; path: string; angle: string | null; sort: number; credit?: string | null; credit_url?: string | null }
export interface LotVideo { id: string; public_path: string; title: string; approved_at: string | null }
export interface Consultant { id: string; name: string; title: string; phone: string | null; email: string | null; photo_path: string | null; is_default: boolean }

// Finance, insurance and mobile-inspection partners (see /finance, /insurance and the listing page).
export type PartnerKind = "finance" | "insurance" | "inspection" | "mechanic" | "transport" | "warranty";
export interface Partner {
  id: string; kind: PartnerKind; slug: string; name: string; licence: string | null; blurb: string | null; logo_path: string | null;
  rate_from: number | null; comparison_rate: number | null; comparison_basis: string | null;
  establishment_fee: number | null; monthly_fee: number | null; min_amount: number | null; max_amount: number | null;
  min_term_months: number | null; max_term_months: number | null; price_from: number | null; turnaround: string | null;
  features: Record<string, string | number | boolean>; pds_url: string | null; tmd_url: string | null; privacy_url: string | null;
  referral_url: string | null; accepts_leads: boolean; commission_note: string | null; sponsored: boolean; sample: boolean; sort: number; active: boolean; updated_at?: string;
  /** where it works and what it looks at (migration 160); none: everywhere, and any kind */
  states?: string[]; categories?: string[];
}
export interface FinanceSettings { show_on_listings?: boolean; min_price?: number; term_months?: number; deposit_pct?: number }
export interface LotFlaw { id: string; lot_id: number; title: string; note: string | null; photo_path: string | null; sort: number; zone?: string | null }

export interface Profile {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  dob: string | null;
  mobile: string | null;
  mobile_verified: boolean;
  street: string | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
  intent: string | null;
  details_done: boolean;
  payment_method_id: string | null;
  card_brand: string | null;
  card_last4: string | null;
  /** credit, debit (prepaid cards aren't taken), and its expiry: a hold needs a card in date. */
  card_funding?: string | null;
  card_exp_month?: number | null;
  card_exp_year?: number | null;
  /** from me(): a card is saved but past its expiry month */
  card_expired?: boolean;
  id_status: "none" | "pending" | "verified" | "failed";
  role: "buyer" | "admin";
  suspended: boolean;
  suspended_reason?: string | null;
  notify: Record<string, { sms: boolean; email: boolean; push?: boolean }>;
  /** the watchlist reminder for the next listing they watch: 1, 12 or 24 hours before it closes, or null for none (migration 54) */
  remind_default?: number | null;
  terms_version?: string | null;
  company_name?: string | null;
  abn?: string | null;
  /** personal or business (migration 87; protected): a business membership is for good, its listings a business's */
  membership?: "personal" | "business";
  /** when the membership became a business one */
  business_since?: string | null;
  /** a business registered for GST (its prices include GST; protected) */
  gst_registered?: boolean;
  deposit_ref?: string | null;
  bpay_crn?: string | null;
  /** authenticated by a top-up of at least $10 (migration 50; protected) */
  authenticated_at?: string | null;
  // from me()
  pay_mode?: "transfer" | "deposit" | "card" | "hold" | "direct";
  /** from me() (migration 51): the marketplace is on; the member is authenticated; their Tyrebiter balance */
  marketplace?: boolean;
  authenticated?: boolean;
  balance?: number;
  payment_ok?: boolean;
  deposit?: DepositSummary | null;
  watch_count?: number;
  unread?: number;
  is_seller?: boolean;
  /** from me(): a creator's account (their creator page, migration 42) */
  is_creator?: boolean;
  /** from me() (migration 76): the member has a store, so the dealer dashboard is theirs */
  has_store?: boolean;
  /** from /api/me: they've bought a vehicle history report (migration 160) */
  reports?: boolean;
  /** they've booked a courier here (migration 162), so My Tyrebiter's menu has their couriers */
  couriers?: boolean;
  /** from me() (migration 80): the business whose dealer dashboard they use, as its owner or on its team, and their role */
  dealer?: { role: "owner" | "manager" | "sales" | "stock"; store: string; slug: string } | null;
  /** from me() (migration 80): invitations to a business's team waiting for them */
  team_invites?: number;
  /** from me() (migration 82): monthly invoicing for a business (its account's status, and a hold) */
  invoicing?: { status: "new" | "asked" | "open" | "declined" | "closed"; hold: "overdue" | "staff" | null } | null;
  /** from me() (migration 119): an ad campaign is booked with the email they log in with (My Tyrebiter → Advertising) */
  advertiser?: boolean;
  terms_current?: boolean;
}

export interface Invoice {
  buyer_business?: { name?: string | null; abn?: string | null; gst?: boolean; dealer?: boolean } | null;
  /** how the buyer's getting it (migration 90): the choice as it was, the shipping it comes to, where to send it */
  delivery?: DeliveryChoice | null;
  shipping?: number | null;
  ship_to?: ShipTo | null;
  ship_note?: string | null;
  ship_sent_at?: string | null;
  id: string;
  ref: string;
  // The buyer's acknowledgement of their sale contract (migration 29): a receipt for the contract made at the fall
  // of the hammer, and what discharges the auction notice in the states whose own form the buyer signs.
  buyer_ack_name?: string | null;
  buyer_ack_at?: string | null;
  buyer_ack_terms?: string | null;
  /** Checked stroke numbers, never an image: {w, h, strokes}. */
  buyer_ack_signature?: { w: number; h: number; strokes: number[][] } | null;
  lot_id: number;
  buyer_id: string;
  sold_via: string;
  price: number;
  premium: number;
  /** the part of the premium that is the transport to our depot */
  transport?: number;
  gst: number;
  admin_fee: number;
  /** the admin fee is before GST, which is in gst with the premium's (migration 40); false: it includes its GST */
  admin_gst?: boolean | null;
  subtotal: number;
  mode: "card" | "deposit";
  card_amount: number;
  surcharge: number;
  balance_due: number;
  total: number;
  status: "pending_charge" | "charging" | "paid" | "deposit_paid" | "payment_failed" | "cancelled";
  failure_reason: string | null;
  due_at: string | null;
  paid_at: string | null;
  balance_paid_at: string | null;
  cancel_fee: number | null;
  cancel_reason?: string | null;
  failed_at?: string | null;
  refunded_amount?: number | null;
  refunded_at?: string | null;
  refund_note?: string | null;
  collector_name: string | null;
  collector_mobile: string | null;
  collected_at: string | null;
  created_at: string;
  vehicle_gst?: number;
  collect_by?: string | null;
  claim_until?: string | null;
  storage_fee?: number;
  charge_attempts?: number;
  /** "bank": paid from the bidding deposit and by PayID or bank transfer (no card). */
  pay_method?: "card" | "bank" | "direct";
  deposit_applied?: number;
  /** A hold on the winner's card that was taken (migration 40): off the balance while unpaid, kept if they didn't pay. */
  hold_taken?: number;
}

/** The hold on a winner's card (public.card_holds), as the buyer and staff see it. */
export interface CardHold {
  id: number;
  invoice_id: string;
  amount: number;
  status: "pending" | "placing" | "held" | "failed" | "releasing" | "released" | "capturing" | "captured" | "refunding" | "refunded" | "cancelled";
  failure?: string | null;
  held_at?: string | null;
  /** when the card company lets the hold go (a Visa hold we place: 4 days 18 hours; most others 7 days) */
  expires_at?: string | null;
  capture_after?: string | null;
  captured_at?: string | null;
  released_at?: string | null;
  refunded_at?: string | null;
}

export interface Fees {
  premium_rate: number;
  /** Floor on our own cut, before transport. Absent on fees locked before migration 35. */
  premium_min?: number;
  /** The cheapest competitor's shape, for beats_market(). */
  benchmark?: { bands?: { to?: number; fee?: number; rate?: number }[]; flat?: number; rate?: number; heavy_rate?: number };
  admin_fee: number;
  surcharge_rate: number;
  card_limit: number;
  nrd_low: number;
  nrd_high: number;
  nrd_split: number;
  cancel_fee: number;
  cancel_above: number;
  storage_per_day?: number;
  seller_fee_rate?: number;
  seller_fee_min?: number;
  withdrawal_fee?: number;
  late_interest_rate?: number;
  /** "deposit": bidders pay a refundable bidding deposit by PayID or bank transfer, and the price the same way (no cards).
   *  "card": the old way (card on file, charged when they win).
   *  "hold" (migration 40, like Truck Dealers Australia): a credit or debit card on file to bid; when they win, an amount is
   *  held on it (hold_amount, or hold_high from hold_high_from) and the whole price is paid by PayID or bank transfer. */
  pay_mode?: "transfer" | "deposit" | "card" | "hold" | "direct";
  /** A lower premium rate on a whole bid above premium_tier (13.5% up to and including $40,000, 9.9% above). */
  premium_rate_high?: number;
  premium_tier?: number;
  /** The admin fee is before GST, and GST is added to it (migration 40). Absent on fees locked before. */
  admin_gst?: boolean;
  /** The hold on the winner's card (pay_mode "hold"): hold_amount, or hold_high when the price is hold_high_from or more,
   *  never more than the invoice; taken if still unpaid just before it lapses (or hold_days after it's placed, if sooner). */
  hold_amount?: number;
  hold_high?: number;
  hold_high_from?: number;
  hold_days?: number;
  /** The deposit needed to bid an amount: deposit_rate of it, at least deposit_min, at most deposit_cap (0 = no cap). */
  deposit_rate?: number;
  deposit_min?: number;
  deposit_cap?: number;
  /** The vehicle's transport to our depot (before GST), part of the buyer's premium. Per vehicle: lotFees() fills it in. */
  transport?: number;
}

export const DEFAULT_FEES: Fees = {
  premium_rate: 0.135, premium_rate_high: 0.099, premium_tier: 40000, premium_min: 0, admin_fee: 300, admin_gst: true,
  surcharge_rate: 0, card_limit: 5000, nrd_low: 500, nrd_high: 1000, nrd_split: 20000, cancel_fee: 250, cancel_above: 1000,
  storage_per_day: 50, seller_fee_rate: 0, seller_fee_min: 0, withdrawal_fee: 250, late_interest_rate: 10,
  pay_mode: "hold", deposit_rate: 0.1, deposit_min: 500, deposit_cap: 5000,
  hold_amount: 1000, hold_high: 5000, hold_high_from: 100000, hold_days: 6,
};

/** A bidder's deposit right now (public.deposit_summary). limit is null when there's no limit. */
export interface DepositSummary {
  balance: number;
  committed: number;
  available: number;
  pending_withdrawal: number;
  limit: number | null;
  unlimited: boolean;
  ref: string;
  /** BPAY Customer Reference Number (the same for every payment) */
  crn?: string | null;
  rate: number;
  min: number;
  cap: number;
}

/** One movement in a bidder's deposit (my_deposit() history). */
export interface DepositEntry {
  id: string; kind: "received" | "applied" | "returned" | "withdrawal" | "adjustment"; amount: number; status: "pending" | "done" | "cancelled";
  created_at: string; done_at: string | null; method: string | null; note: string | null; invoice_ref: string | null; invoice_id: string | null;
  invoice_status: string | null; cancel_reason: string | null; vehicle: string | null;
}
/** The bidder's own deposit page (my_deposit()): the summary plus what's holding it, history and where a refund goes. */
export type MyDeposit = DepositSummary & {
  history: DepositEntry[]; holding: { lot_id: number; title: string; status: string; amount: number; why: string }[]; unpaid: boolean;
  refund_to: { name: string | null; bsb: string | null; ending: string | null } | null;
};
/** Our account details for PayID and bank transfers. */
export type PayBank = { name: string; bsb: string; account: string; payId: string | null; bpayBiller?: string | null };

export const TERMS_VERSION = "2026-10-23";

export interface Sale {
  id: number;
  slug: string;
  title: string;
  intro: string | null;
  seller_label: string | null;
  state: string | null;
  published: boolean;
  mode?: "timed" | "live";
  starts_at?: string | null;
  /** A timed auction's close (the weekly auction, migration 40): its vehicles close then. */
  closes_at?: string | null;
  /** One of the weekly auctions the clock makes (Monday 11am to Thursday 8pm, Brisbane time). */
  weekly?: boolean;
  gap_seconds?: number;
  auctioneer?: string | null;
  live_status?: "scheduled" | "running" | "paused" | "ended";
  current_lot_id?: number | null;
  live_message?: string | null;
  live_message_at?: string | null;
  lot_seconds?: number;
  extend_seconds?: number;
  auto_advance?: boolean;
}
