// Selling on the marketplace (migrations 44 to 58), in words both websites share: the sell page, List an item, how a
// listing is shown and paying to list, and My listings (questions, the reserve, decisions, a sale, relisting). The
// seller lists it themselves and the buyer pays them directly; a listing can be anything with tyres, so it's never
// "vehicle", and the marketplace never texts. Pure: no Next or Node imports.
import { FELL_THROUGH } from "./fellThrough.ts";
import { LATE_BID_MINUTES, dateLong, dateTime, money, moneyAuto } from "./format.ts";
import { CLASSIFIED_BAND, EXTRAS, EXTRA_KEYS, PACKAGES, PACKAGE_KEYS, PARTS_BAND, bandLabel, classifiedDays, extraPrice, freeRelistDays, freeRelistLine, packagePrice, renewDays, renewLine, renewWindowDays, type SellingPrices } from "./listingPlans.ts";
import { storePrice, storeSetup } from "./stores.ts";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The sell page (/sell). */
export const SELL_PAGE = {
  title: ["Sell it ", "yourself."] as const,
  lede: "List anything with tyres in a few minutes. Sell it by auction (you set the start, the reserve and how long it runs) or with an asking price that buyers ring or email you about. Either way, buyers pay you directly. No commission on vehicles.",
  list: "Start a listing",
  fees: "See the fees ›",
  value: "What's yours worth? ›",
  how: "How it works.",
  feesTitle: "The fees.",
  feesLede: "Including GST. Buyers pay nothing to Tyrebiter.",
  vehicles: "Vehicles",
  vehiclesLine: (days: number) => `Pay once to list, by how it's shown and what it's worth (your reserve, or your Buy Now price). Nothing comes off the price when it sells. If it doesn't sell, relist it free within ${days} days.`,
  worth: "Worth",
  auctionPrices: "By auction",
  askingPrices: "With an asking price",
  askingLine: (days: number, window: number, renew: number) =>
    `Priced by your asking price. It runs ${days} days; still for sale then, renew it free on Basic within ${window} days, for ${renew} more.`,
  extrasLine: (list: string) => `Extras one by one: ${list}.`,
  // while background checks are on (migration 157): boats, aircraft and parts have no number plate or VIN to look up
  checksLine: (owing: string | null) => "Cars, motorbikes, trucks, buses, caravans, trailers and horse floats come with a background check for buyers: whether it's recorded as stolen or written off, and whether it's registered."
    + (owing ? ` Money owing is checked too with Standard and Premium, or add it to a Basic listing for ${owing}.` : ""),
  parts: "Parts and gear",
  partsFree: "Free to list: car, motorbike and boat parts, motorbike helmets and clothing, and car stereos.",
  partsFee: (rate: number, cap: number) => `A success fee of ${Math.round(rate * 1000) / 10}% of the price when it sells (for a business, of the price and the shipping), at most ${moneyAuto(cap)}, taken from your balance.`,
  partsPromote: (standard: string, premium: string, extrasFrom: string) => `Promote it if you like: ${standard}, ${premium}; extras from ${extrasFrom}.`,
  balance: "Your balance",
  balanceLine: (min: number, rate: number, feeMin: number) =>
    `Top up ${moneyAuto(min)} or more to get authenticated and pay fees. A top-up fee of ${Math.round(rate * 1000) / 10}% (at least ${moneyAuto(feeMin)}) is added, the same however you pay.`,
  balanceBack: (fee: number) => `Take what's left back to your bank any time, less ${moneyAuto(fee)}.`,
  store: "A store, for businesses",
  storeLine: (monthEx: string, month: string, setupEx: string, setup: string) =>
    `${monthEx} + GST a month (${month}), and ${setupEx} + GST (${setup}) once to set it up. Your own page with your branding, every listing in one place, and your name on each listing.`,
  storeOpen: "Open a store",
  safe: "Selling safely.",
  questions: "Questions.",
  helpLink: "Selling, in the help centre ›",
};
export const SELL_STEPS: [title: string, line: string, colour: string][] = [
  ["Pick the category", "Cars, trucks, bikes, boats, caravans, parts: anything with tyres, and things for it.", "tangerine"],
  ["Describe it and add photos", "The details, an honest description and up to 20 photos, straight from your phone.", "sun"],
  ["Set your price", "An auction (a starting price, a secret reserve if you want one, a Buy Now price, and 2 to 30 days, closing at the hour you choose), or an asking price buyers ring or email you about.", "lime"],
  ["Choose how it's shown", "Basic, Standard or Premium, and any extras. Pay from your balance or by card, and it goes live straight away.", "sky"],
  ["Sold: you're paid directly", "The winner gets your details and pays you, or you agree a deal with a buyer who rang or emailed. Hand it over once the money's in.", "grape"],
];
export const SELL_SAFE: string[] = [
  "Check the money is in your account (not just a screenshot or an email) before you hand anything over.",
  "Never refund an overpayment or send money back for any reason: it's a scam.",
  "On an auction, buyers and sellers deal through Tyrebiter's questions and the purchase page: be careful of anyone who wants to move off Tyrebiter early. With an asking price, buyers ring or email you: never take a deposit to hold it for someone you haven't met.",
  "Meet at your place or somewhere public in daylight, with someone else there if you can.",
  "Tyrebiter never asks you to pay to release a buyer's money, and never sends payment confirmations.",
];

/** List an item (/sell/new): the page and each step's words. */
export const LIST_PAGE = {
  new: "List an item.",
  yours: "Your listing.",
  edit: "Edit your listing.",
  mine: "My listings ›",
  authNote: "You can set up your listing now. Before it goes live, get authenticated by topping up your balance with $10 or more.",
  topUp: "Top up",
  planTitle: "How it's shown, and listing it.",
  planLine: "Choose a package and any extras, then how to pay. It goes live straight away.",
  changeDetails: "Change the details",
  seeListing: "See your listing ›",
};
/** A title for each kind of part and gear, as an example in the title's box (anything else's is made from its details). */
export const TITLE_EXAMPLES: Record<string, string> = {
  "car-parts": "Steel bull bar to suit HiLux N80", "car-stereos": "Pioneer head unit with CarPlay", "motorbike-parts": "Akrapovic exhaust to suit Yamaha MT-07",
  "motorbike-gear": "Shoei NXR2 full face helmet, size L", "boat-parts": "Yamaha F90 outboard, long shaft",
};
export const LIST_WORDS = {
  category: "What are you selling?",
  // its title first, and a category from it, the way the reference site's app does it (register section 105): the seller
  // always chooses, since a category can't change once it's live
  whatHint: "The one buyers see in search. Type it and we'll suggest a category.",
  whatExample: "2018 Toyota HiLux SR5",
  ideas: "Suggested categories",
  ideasNone: "That title doesn't tell us where it goes. Choose a category below.",
  orChoose: "Or choose a category",
  chooseOther: "Choose a different category",
  fromTitle: "We've filled in what your title says. Check it's right.",
  kind: (one: string) => `What kind of ${one}?`,
  kindLive: (label: string, one: string) => `${label}: what kind of ${one}?`,
  categoryStays: "The category can't change once it's live.",
  details: "Tell buyers about it.",
  condition: "Condition",
  conditions: [["new", "New"], ["used", "Used"]] as [string, string][],
  year: "Year",
  make: "Make",
  model: "Model",
  variant: "Variant or badge (optional)",
  odometer: "Odometer (km)",
  hours: (category: string, usage: string | undefined) => (usage === "hours" ? (category === "aircraft" ? "Airframe hours" : "Engine hours") : "Hours"),
  transmission: "Transmission",
  fuel: "Fuel",
  choose: "Choose",
  engine: "Engine size (cc)",
  gvm: "GVM or ATM (kg)",
  gvmHint: "From the compliance plate.",
  berths: "Sleeps",
  length: "Length (m)",
  colour: "Colour",
  lams: "LAMS approved?",
  suitsMake: "Suits make (optional)",
  suitsModel: "Suits model (optional)",
  brand: "Brand (optional)",
  ownModel: "Model (optional)",
  size: "Size (optional)",
  makeExample: (category: string) => (category === "trucks" ? "Isuzu" : category === "boats" ? "Quintrex" : "Toyota"),
  registration: "Registration",
  registered: "Registered",
  unregistered: "Unregistered",
  plate: "Plate (optional)",
  regoExpiry: "Registration expires (optional)",
  title: "Title",
  titleHint: "What buyers see in search. 5 to 80 characters.",
  takeTitle: (t: string) => `Use “${t}”`,
  titleExample: (category: string, suggestion: string | null) => TITLE_EXAMPLES[category] ?? (suggestion || "2018 Toyota HiLux SR5"),
  description: "Description",
  descriptionHint: "Its condition, what's included, any faults or damage, service history. Be honest: buyers can ask questions, and what you say has to be true. Leave out phone numbers, emails and websites.",
  suburb: "Suburb where it is",
  state: "State",
  postcode: "Postcode",
  where: "Buyers see the suburb only. The street address goes to your buyer once you've confirmed their payment.",
  photos: "Add photos.",
  photosLine: (max: number, one: string, parts: boolean) =>
    `Up to ${max}. The first one is the cover in search. Good light, the whole ${one}, then close-ups of anything a buyer should see${parts ? ", including any labels and part numbers" : ", including any damage, the dash and the tyres"}.`,
  photosFirst: "Save the details first.",
  photosMost: (max: number) => `That's the most this listing can have (${max}).`,
  photoFailed: "A photo didn't upload.",
  photoUnreadable: "A photo couldn't be read.",
  cover: "Cover",
  addPhotos: "+ Add photos",
  adding: (n: number) => `Adding ${n}…`,
  photosPrivacy: "We redraw each photo before it's stored, which leaves out where and when it was taken. Don't include people's faces or number plates you don't want shown.",
  price: "Set your price.",
  priceLive: "Your price.",
  // how it's sold (migration 64): by auction, or with an asking price, the reference site's way
  saleHow: "How do you want to sell it?",
  saleStays: "How it's sold can't change once it's live.",
  partsAuction: "Parts and gear sell by auction (add Buy Now if you like).",
  asking: "Asking price",
  askingHint: "What you'd like for it. Buyers ring or email you to agree the price.",
  nearOffer: "Or near offer: I'm open to offers",
  showPhone: "Show my mobile number on the listing",
  showPhoneHint: (mobile: string) => `${mobile ? `${mobile}. ` : ""}Only logged-in members see it. Buyers can always email you through Tyrebiter instead.`,
  askingRuns: (days: number) => `It runs ${days} days from when you list it. Take it down from My listings as soon as it's sold.`,
  start: "Starting price",
  startHint: "Bidding starts here. A low start gets more people bidding.",
  reserve: "Reserve (optional)",
  reserveHint: "The lowest you'll sell for. Kept secret: buyers see only whether it's met. No reserve means it sells to the highest bid.",
  reserveHintLive: "The lowest you'll sell for. Kept secret: buyers see only whether it's met. A reserve in a higher price band costs the difference to list.",
  buyNow: "Buy Now price (optional)",
  buyNowHint: "A price someone can pay to buy it straight away, until bidding meets your reserve (or, with no reserve, until the first bid).",
  buyNowHintLive: "Change it, or clear it to take Buy Now off.",
  // Buy Now only, one or several the same (migration 89: the reference site's multiple-quantity listings, for parts and gear)
  buyOnlyPrice: "Buy Now price",
  buyOnlyHint: "The price for one. Buyers buy at this price straight away: there's no bidding.",
  quantity: "How many have you got?",
  quantityHint: "Identical items only, up to 1,000. Each buyer chooses how many, and it closes once they've all sold.",
  quantityHintLive: "Change it, or the price, until the first sale.",
  closesBuy: (when: string) => `Listed now, it closes ${when}, or as soon as they've all sold.`,
  runs: "How long it runs",
  days: (d: number, usual: number) => `${d} days${d === usual ? " (most choose this)" : ""}`,
  closesAt: "It closes at",
  closesLine: (when: string) => `Listed now, it closes ${when}. A bid in the last ${LATE_BID_MINUTES} minutes adds ${LATE_BID_MINUTES} minutes, so nobody is sniped.`,
  closesLive: (when: string) => `It closes ${when}. How long it runs and when it closes can't change once it's live.`,
  delivery: "Shipping, pick-up and payment.",
  pickup: "Pick-up",
  shipping: "Shipping",
  // how it's shipped, one of the reference site's (migration 90): free, your costs, arranged after the sale, or none
  shipModes: [["free", "Free shipping Australia-wide"], ["costs", "Specify shipping costs"], ["later", "I'll arrange shipping later"], ["none", "No shipping: pick-up only"]] as [string, string][],
  shipFreeHint: "Buyers see free shipping on your listing and in search. You pay to send it.",
  shipLaterHint: "Once it sells, you work out the cost to the buyer's address and send it to them from My listings.",
  shipWhere: "e.g. Courier Australia-wide",
  remove: "Remove",
  addShip: "+ Add a shipping cost",
  shipArrange: "I'll arrange shipping later",
  shipHint: "Up to 10. A cost of $0 shows as free. Buyers choose one when they buy, and pay you for it with the price.",
  shipPer: "When someone buys more than one",
  shipPers: [["item", "Charge shipping for each item"], ["order", "Charge shipping once for the order"]] as [string, string][],
  shipMust: "The buyer picks it up, so there's no shipping to set.",
  payHow: "How buyers can pay you",
  payElse: "How else?",
  payHint: "Buyers pay you directly, never Tyrebiter. You add the account they pay into on the next step; they see it only once they've won.",
  payHintAsking: "Buyers pay you directly, never Tyrebiter: you agree how with them.",
  confirm: "Nearly there.",
  memberName: "Your member name",
  memberNameHint: "Shown on your listing and with your feedback, instead of your real name. 3 to 20 letters or numbers. You can change it once a month.",
  address: "Street address where it is",
  addressHint: "Private: only your buyer gets it, once you've confirmed their payment.",
  askingPrivate: "Your street address and bank account stay with you: give them only to the buyer you agree a sale with.",
  directions: "Directions for pick-up (optional)",
  directionsExample: "e.g. side gate, ring first",
  account: "The account your buyer pays into",
  accountName: "Account name",
  bsb: "BSB",
  accountNumber: "Account number",
  payid: "PayID",
  payidExample: "Email, mobile or ABN",
  accountHint: "Only your buyer sees it, after the auction. Check it carefully: Tyrebiter never handles the money.",
  business: "I'm selling as a business (a dealer, wrecker, parts shop or anyone selling in trade)",
  gst: "Registered for GST (prices include GST)",
  abn: "ABN",
  promises: "Your promises as the seller",
  terms: ["I accept the ", "seller terms", "."] as const,
  confirmGo: "Confirm and choose how it's shown",
  savedAsking: (paid: string | null) => `Saved: your listing shows the changes now.${paid ? ` ${paid} came off your balance; the tax invoice is in My listings.` : ""}`,
  saving: "Saving…",
  back: "Back",
  next: "Save and continue",
  review: "Save and review",
  saveFailed: "That didn't save. Try again.",
  // a live listing, changed until the first bid (migration 57)
  save: "Save changes",
  // what a higher price band cost came off the balance, or went on a business's monthly account (migration 82)
  saved: (paid: string | null, closes: string | null, account = false) =>
    `Saved: your listing shows the changes now.${paid ? account ? ` ${paid} went on your account, on your next monthly invoice.` : ` ${paid} came off your balance; the tax invoice is in My listings.` : ""}${closes ? ` It now closes ${closes}.` : ""}`,
  seeIt: "See it ›",
  payAndSave: (due: number) => `Pay ${moneyAuto(due)} and save`,
  keepPrice: "Keep the old price",
};
/** What Start a listing asks about parts and gear besides new or used: each detail (detailFields()'), its name and an
 *  example. A car's or motorbike's part says what it suits; a boat part has its own brand and model, gear its brand and size. */
export const partAsks = (category: string): [key: "make" | "model" | "variant", label: string, example: string][] => {
  const W = LIST_WORDS;
  if (category === "motorbike-gear") return [["make", W.brand, "Shoei"], ["variant", W.size, "Large"]];
  if (category === "boat-parts") return [["make", W.brand, "Yamaha"], ["model", W.ownModel, "F90"]];
  if (category === "car-stereos") return [["make", W.brand, "Pioneer"], ["model", W.ownModel, "DMH-Z5350BT"]];
  if (category === "motorbike-parts") return [["make", W.suitsMake, "Yamaha"], ["model", W.suitsModel, "MT-07"]];
  return [["make", W.suitsMake, "Toyota"], ["model", W.suitsModel, "HiLux"]];
};

/** List an item in the apps: before the steps (signed out, or details first), the photos' buttons, and once it's listed. */
export const LIST_GATE = {
  title: "List anything with tyres.",
  sub: "Sign up free, check your mobile and top up once to get authenticated: then list from your phone in a few minutes. Buyers pay you directly.",
  detailsTitle: "First, your details.",
  detailsSub: "Add your details and check your mobile number, then come straight back to list.",
  authNote: "You can set up your listing now. Before it goes live, get authenticated by topping up your balance with $10 or more.",
  authLink: "Top up",
};
export const LIST_PHOTOS = {
  choose: "Choose photos",
  camera: "Camera",
  makeCover: "Make cover",
  remove: "Remove photo",
};
export const LIST_DONE = {
  live: "It's live.",
  nearly: "Nearly.",
  liveLine: "Buyers can bid on it now. We'll tell you when someone bids or asks a question, and when it closes.",
  liveLineAsking: "Buyers can ring or email you about it now. We'll tell you when someone asks a question, and before it ends.",
  see: "See your listing",
  mine: "My listings",
  another: "List another",
  plan: "How it's shown, and listing it.",
  planLine: "Choose a package and any extras, then how to pay. It goes live straight away.",
  changeDetails: "Change the details",
  later: "Save and finish later",
  cancel: "Cancel",
};

/** How a listing is shown and paying to list (migration 47; from the balance or by card, migration 50). */
export const PLAN_WORDS = {
  runs: "How long it runs",
  days: "Days",
  closesAt: "It closes at",
  closesLine: (when: string) => `It goes live as soon as you list it. Listed now, it closes ${when}. A bid in the last ${LATE_BID_MINUTES} minutes adds ${LATE_BID_MINUTES} minutes, so nobody is sniped.`,
  askingLine: (days: number) => `It goes live as soon as you list it, with your asking price, for ${days} days. Buyers ring or email you; take it down once it's sold.`,
  shown: "How it's shown",
  pricedFor: (band: string) => `(priced for ${band})`,
  yours: "Yours now",
  extras: "Extras",
  included: (pkg: string) => `included in ${pkg}`,
  had: "yours now",
  subtitle: "Subtitle (on the search card)",
  subtitleExample: "One owner, full service history",
  subtitleHint: (max: number) => `Up to ${max} characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter.`,
  paid: "Already paid",
  due: (due: number) => (due > 0 ? "To pay now" : "Nothing to pay"),
  gst: "Including GST.",
  taxInvoice: "Your tax invoice will be in My listings.",
  authenticate: "Before it can go live, get authenticated: top up your Tyrebiter balance with at least $10.",
  topUp: "Top up",
  how: "How to pay",
  fromBalance: (balance: string) => `From my balance (${balance})`,
  byCard: "By card",
  balanceShort: (balance: string) => `Your balance has ${balance}.`,
  topItUp: "Top it up",
  orCard: ", or pay this by card.",
  noPromise: "Packages and extras change where and how your listing is shown. They don't change what buyers pay, and we can't promise how many people will see it.",
  nothingNew: "Choose a package or an extra your listing doesn't have yet.",
  go: (due: number, fromBalance: boolean, live: boolean) =>
    due > 0 ? `Pay ${moneyAuto(due)}${fromBalance ? " from my balance" : " by card"}${live ? " to upgrade it" : " and list it"}` : live ? "Save the subtitle" : "List it now",
  busy: "One moment…",
  notLive: (why: string) => `Paid. It isn't live yet: ${why}`,
  // the apps' plan picker, once a live listing has its upgrade or its new subtitle
  promoted: "Done: your listing's been upgraded.",
  subtitleSaved: "Subtitle saved.",
  short: "Top it up, then come back here to list it.",
};

/** Under what a plan costs: that it includes GST and where its tax invoice will be, while there's something to pay (a fee on a
 *  business's account has the monthly invoice as its tax invoice); and before it's live, listing it again if it doesn't sell. */
export function planUnder(o: { due: number; onAccount?: boolean; live: boolean; asking: boolean; prices?: SellingPrices }): string {
  const relist = o.live ? "" : o.asking ? renewLine(o.prices) : freeRelistLine(freeRelistDays(o.prices));
  return [o.due > 0 ? PLAN_WORDS.gst : "", o.due > 0 && !o.onAccount ? PLAN_WORDS.taxInvoice : "", relist].filter(Boolean).join(" ");
}

/** My listings (/sell/dashboard). */
export const MY_TABS: [key: string, label: string, statuses: string[]][] = [
  ["pending", "Pending", ["draft", "scheduled"]], ["active", "Active", ["live"]], ["referred", "Referred", ["referred", "offers"]],
  ["sold", "Sold", ["sold"]], ["unsold", "Unsold", ["passed", "cancelled"]],
];
/** The tab My listings opens on: a decision first, then what's live, sold or waiting. */
export function myListingsTab(asked: string | null | undefined, counts: Record<string, number>): string {
  if (MY_TABS.some(([k]) => k === asked)) return asked as string;
  return counts.referred ? "referred" : counts.active ? "active" : counts.sold ? "sold" : counts.pending ? "pending" : "active";
}
export const MY_STATUS: Record<string, [label: string, colour: string]> = {
  draft: ["Getting ready", "var(--panel)"], scheduled: ["Ready to list", "var(--sky)"], live: ["Live", "var(--mint)"],
  referred: ["Decision needed", "var(--sun)"], offers: ["Taking offers", "var(--sun)"], sold: ["Sold", "var(--lime)"],
  passed: ["Didn't sell", "var(--panel)"], cancelled: ["Withdrawn", "var(--panel)"],
};
/** An asking-price listing's own labels where they differ (migration 64): it ends rather than selling here. */
export const MY_STATUS_ASKING: Record<string, [label: string, colour: string]> = {
  passed: ["Ended", "var(--panel)"], cancelled: ["Taken down", "var(--panel)"],
};
/**
 * A store's sale price on My listings (migration 67; the reference site's was/now prices): an asking-price listing goes on sale
 * once its price has been the same for SALE_HOLD_DAYS, for up to SALE_MAX_DAYS, showing the price it was; going lower
 * keeps that price and the end, and when the sale ends it goes back to its price. The database decides
 * (seller_sale_price(), lot_sale_from()).
 */
export const SALE_HOLD_DAYS = 28;
export const SALE_MAX_DAYS = 28;
/** A sale is at least this much off the price before it (the reference site: "as a minimum reductions should be greater than 5%"). */
export const SALE_MIN_OFF = 5;
/** The most a sale price can be (seller_sale_price()): 5% off the asking price, in whole dollars, or during a sale, a
 *  dollar under the sale price. */
export const saleMost = (price: number, onSale: boolean) => (onSale ? price - 1 : Math.floor((price * (100 - SALE_MIN_OFF)) / 100));
/** When a listing can go on sale (lot_sale_from()): 28 days after its price last changed, or it went live if that's later. */
export function saleFrom(lot: { price_since?: string | null; published_at?: string | null }): string | null {
  const pub = new Date(String(lot?.published_at ?? "")).getTime();
  if (!Number.isFinite(pub)) return null;
  const since = new Date(String(lot?.price_since ?? "")).getTime();
  return new Date(Math.max(Number.isFinite(since) ? since : pub, pub) + SALE_HOLD_DAYS * 86_400_000).toISOString();
}
export const SALE_PRICE = {
  title: "Put it on sale",
  lede: (was: number) => `Show a lower price, at least ${SALE_MIN_OFF}% off, for up to ${SALE_MAX_DAYS} days. The listing shows it beside ${money(was)}, the price it's had for the last ${SALE_HOLD_DAYS} days, and goes back to ${money(was)} when the sale ends. Everyone watching it is told the price dropped.`,
  price: "Sale price",
  days: "For",
  dayChoices: [7, 14, 21, 28],
  dayLabel: (n: number) => `${n} days`,
  start: "Start the sale",
  starting: "Starting…",
  on: (price: number, was: number, ends: string) => `On sale at ${money(price)}, was ${money(was)}, until ${dateLong(ends)}.`,
  lower: "Go lower",
  lowerLede: "Lower again: it still shows the price it was before the sale, and the sale ends when it was going to.",
  end: "End the sale",
  ending: "Ending…",
  notYet: (from: string) => `It can go on sale from ${dateLong(from)}, once its price has been the same for ${SALE_HOLD_DAYS} days.`,
  started: "It's on sale. Everyone watching it has been told the price dropped.",
  ended: "The sale's over: it's back to its price.",
  priceProblem: (most: number) => `A sale price is whole dollars, ${money(most)} or less.`,
  failed: "That didn't work. Try again.",
};

export const MY_WORDS = {
  eyebrow: "Selling",
  title: "Your listings.",
  noneInTab: (label: string) => `No ${label.toLowerCase()} listings.`,
  empty: "Nothing listed yet.",
  emptyLine: "List something: it goes live as soon as you've paid to list it, and buyers pay you directly.",
  emptyGo: "Start a listing",
  soldFor: "Sold for",
  currentBid: "Current bid",
  startingPrice: "Starting price",
  bids: "Bids",
  watching: "Watching",
  views: "Views",
  ends: "Ends",
  reserve: "Reserve",
  reserveMet: (met: boolean | null) => (met == null ? "None" : met ? "Met" : "Not met"),
  /** a free promotion our team gave the listing (migration 83) */
  given: (plan: string, why: string) => `Given by Tyrebiter: ${plan}, free${why ? ` (${why.replace(/[.!?]$/, "")})` : ""}.`,
  feeInvoice: (raised: boolean, upgrade: boolean, refunded: boolean) =>
    `${raised ? "Higher price band tax invoice" : upgrade ? "Upgrade tax invoice" : "Listing tax invoice"}${refunded ? " (refunded)" : ""} ›`,
  passedBids: (bid: number) => `Passed in at ${money(bid)}, below your reserve.`,
  passedNone: "Nobody bid this time.",
  listedAgain: ["It's listed again: ", "see it", "."] as const,
  listAgain: "List it again",
  draftPaid: "Paid for, but not live yet.",
  draftNew: "You haven't finished this listing.",
  draftPaidLine: "Something it needs is missing. Open it to check each step, then list it.",
  draftNewLine: "Pick up where you left off: it goes live as soon as you list it.",
  checkAndList: "Check and list it",
  finish: "Finish listing",
  deleteDraft: "Delete it",
  deleteAsk: "Delete this listing and its photos?",
  deleting: "Deleting…",
  deleteYes: "Yes, delete it",
  keep: "Keep it",
  paidFor: (plan: string, run: string) => `Paid for: ${plan}. ${run}.`,
  change: "Change ›",
  relisting: "Listing it again.",
  oneStep: "One step to go: how it runs, and paying to list.",
  oneStepLine: "Choose how long your auction runs, when it closes and how it's shown, then pay from your balance or by card. Nothing comes off the price when it sells.",
  edit: "Edit listing",
  promote: "Promote it or change the subtitle ›",
  bidsTitle: (n: number) => `Bids (${n})`,
  bidsHint: "Bidder names are hidden. Every bidder has checked their mobile and been authenticated.",
  referred: (bid: number, by: string | null | undefined) => `Bidding ended at ${money(bid)}, below your reserve. Decide by ${dateLong(by)}.`,
  referredLine: "If you accept, it's sold: the buyer pays you directly. If you decline (or don't answer in time), offers open.",
  offers: (by: string | null | undefined) => `Offers are open until ${dateLong(by)}.`,
  noOffers: "No offers yet. We'll let you know as each one arrives.",
  report: "Download a report of all your listings (CSV) ›",
  paidNote: "Paid, thanks. Your listing shows below, with its tax invoice.",
  help: (phone: string) => `Questions? Call ${phone}.`,
  terms: "Read the seller terms ›",
  // an asking price (migration 64): taken down by its seller, renewed when it runs its time
  asking: "Asking price",
  runsUntil: "Runs until",
  endedOn: "Ended",
  listedFor: (days: number) => `Listed for ${days} days`,
  endsOn: (when: string) => `Runs until ${when}`,
  soldIt: "Mark as sold",
  takeDown: "Take it down",
  soldAsk: "Mark it sold? It comes down straight away, and buyers can't ring or email you about it any more.",
  takeDownAsk: "Take it down? It comes down straight away.",
  takeDownAuction: "Take it down? It comes down straight away, before anyone bids.",
  takenDown: (sold: boolean) => (sold ? "Marked as sold. Congratulations." : "Taken down."),
  endedSold: "Sold. You took it down.",
  endedTaken: "You took it down.",
  endedStaff: "Our team took it down, and emailed you why.",
  endedPackage: "It came down when your dealer package stopped covering it. We emailed you about it.",
  ended: (window: number, days: number) => `It's run its time. Still for sale? Renew it free on Basic within ${window} days of ending: it runs another ${days} days.`,
  endedLate: "It's run its time. List it again with a new listing fee.",
  renew: "Renew it",
  enquiriesNote: "Buyers' emails come straight to your email: reply to them from there.",
  // Buy Now only (migration 89): each purchase is a sale of its own, listed under the listing
  buyOnly: "Buy Now",
  soldOf: (sold: number, quantity: number) => `${sold} of ${quantity} sold`,
  quantity: "Quantity",
  salesTitle: (n: number) => `Sales (${n})`,
  saleLine: (quantity: number, price: number, at: string | null | undefined) =>
    `${quantity} for ${money(price)}${at ? ` · ${new Date(at).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Brisbane" })}` : ""}`,
  saleCancelled: "Cancelled: they count as unsold.",
  noneBought: "Nobody bought it this time.",
  relistLeft: (left: number) => (left === 1 ? "Relist the 1 left" : `Relist the ${left} left`),
  // sending it on time (migration 95): what's paid for and still to send, late first (the reference site's sold items by status)
  toSend: "To send",
  toSendLead: "Your buyers have paid for these. Send each by its day, then mark it as sent.",
  showIt: "Show it",
};
/** Accepting or declining the highest bid below the reserve, or an offer (asked on the page, never a pop-up). */
export const DECIDE = {
  accept: (amount: number, referral: boolean) => `Accept${referral ? ` ${money(amount)}` : ""}`,
  decline: "Decline",
  acceptAsk: (amount: number) => `Accept ${money(amount)}? It's binding: it's sold at this price, and the buyer pays you directly.`,
  declineAsk: (amount: number) => `Decline ${money(amount)}?`,
  yes: "Yes",
  no: "No",
  offerAt: (amount: number, when: string | null | undefined) => `${money(amount)}${when ? ` · ${dateTime(when)}` : ""}`,
};
/** The reserve while it's live (migration 22): lowered or removed, never raised. */
export const RESERVE_WORDS = {
  title: (reserve: number, met: boolean) => `Your reserve: ${money(reserve)}${met ? " (met)" : ""}`,
  line: "You can lower it, or remove it, until it closes, and it then sells to the highest bid that reaches it. Once it's live it can only go down.",
  placeholder: "New reserve",
  lower: "Lower my reserve",
  sellAt: (bid: number) => `Sell at ${money(bid)}`,
  remove: "Remove my reserve",
  lowerAsk: (to: number) => `Lower your reserve to ${money(to)}? Once it's lowered it can't go back up.`,
  sellAsk: (bid: number) => `Sell at the current bid of ${money(bid)}? Your reserve becomes ${money(bid)}, so it sells to the highest bid at or above it when it closes.`,
  removeAsk: "Remove your reserve? It then sells to the highest bid, whatever it is.",
  removed: "Reserve removed: it sells to the highest bid.",
  lowered: (to: number, met: boolean) => `Reserve lowered to ${money(to)}.${met ? " The bidding has reached it, so it sells to the highest bidder when it closes." : ""}`,
  failed: "Couldn't change the reserve.",
};
/** The day a buyer asked: "18 Dec" (Brisbane time). */
export const askedDay = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Brisbane" }) : "–";
/** Questions from buyers (migration 51), answered for everyone to see. */
export const SELLER_Q = {
  title: (open: number) => `Questions from buyers${open ? ` (${open} to answer)` : ""}`,
  none: "No questions yet. When a buyer asks one, we'll tell you, and you answer it here.",
  answered: (n: number) => `Answered in the last 30 days (${n})`,
  asked: (day: string) => `asked ${day}`,
  placeholder: "Your answer. Everyone sees it on the listing.",
  answer: "Answer",
  sending: "Sending…",
};
/** The seller's side of a sale (migration 44): who bought it, the money arriving, or a sale that fell through. */
export const SALE_WORDS = {
  paid: "Paid. Arrange the pickup with your buyer.",
  /** paid, and the buyer chose shipping (migration 90) */
  paidShip: "Paid. Send it to your buyer's address.",
  sold: (price: number, by: string | null | undefined) => `Sold for ${money(price)}. Your buyer pays you directly${by ? ` by ${dateLong(by)}` : ""}.`,
  buyer: "Your buyer:",
  saysPaid: "Your buyer says they've paid. Check your bank account before you confirm.",
  problemOpen: "You've told us the sale isn't going ahead, and we've asked your buyer to confirm.",
  confirmPaid: "The money's in my account",
  /** telling us the sale has fallen through (migration 142): FELL_THROUGH in fellThrough.ts has the rest */
  fellThrough: FELL_THROUGH.button,
  what: FELL_THROUGH.why,
  note: FELL_THROUGH.note,
  tell: FELL_THROUGH.send,
  tellHint: FELL_THROUGH.hint,
  /** a purchase from a Buy Now only listing (migration 89) */
  soldSome: (quantity: number, price: number, by: string | null | undefined) =>
    `${quantity} sold for ${money(price)}. Your buyer pays you directly${by ? ` by ${dateLong(by)}` : ""}.`,
  tellHintSome: FELL_THROUGH.hintSome,
};

/** "3 bids", "1 question": counts in words. */
export const counted = plural;

/** The public selling prices (settings "selling" as GET /api/app/config gives them). */
export type MarketPrices = Parameters<typeof packagePrice>[2] & {
  parts?: { success_rate?: unknown; success_cap?: unknown }; store_price?: unknown; store_setup?: unknown; free_relist_days?: unknown; private_limit?: unknown;
};
/** The balance's public rules (balanceRules() in balance.ts, as GET /api/app/config gives them). */
export interface MarketBalance { minTopup: number; feeRate: number; feeMin: number; withdrawalFee: number; maxTopup?: number; minWithdrawal?: number }

/**
 * Every fee, worked out from the public settings: the sell page's fee table and Admin → Fees & settings, on both
 * websites. Prices with cents show them ("$0.81"); a store's are given with and without GST.
 */
export function marketFees(p: MarketPrices, balance: MarketBalance, checks?: { on: boolean; owing: boolean } | null) {
  const parts = p?.parts || {};
  const store = storePrice(p), setup = storeSetup(p);
  const ex = (n: number) => moneyAuto(Math.round((n / 1.1) * 100) / 100);
  return {
    relistDays: freeRelistDays(p),
    // an asking price (migration 64): its own prices in the same bands, how long it runs and its free renewal
    askingBands: [0, 1, 2].map((b) => ({ label: bandLabel(b, p), prices: PACKAGE_KEYS.map((k) => moneyAuto(packagePrice(k, CLASSIFIED_BAND + b, p))) })),
    askingDays: classifiedDays(p), renewDays: renewDays(p), renewWindow: renewWindowDays(p),
    privateLimit: Number(p?.private_limit) > 0 ? Number(p?.private_limit) : 3,
    bands: [0, 1, 2].map((b) => ({ label: bandLabel(b, p), prices: PACKAGE_KEYS.map((k) => moneyAuto(packagePrice(k, b, p))) })),
    extras: EXTRA_KEYS.map((e) => `${EXTRAS[e].name.toLowerCase()} ${moneyAuto(extraPrice(e, p))}`).join(", "),
    // background checks (migration 157; /api/app/config's background), while they're on
    checks: checks?.on ? SELL_PAGE.checksLine(checks.owing ? moneyAuto(extraPrice("owing", p)) : null) : null,
    rate: Number(parts.success_rate) > 0 ? Number(parts.success_rate) : 0.099,
    cap: Number(parts.success_cap) > 0 ? Number(parts.success_cap) : 409,
    standard: `${PACKAGES.standard.name} ${moneyAuto(packagePrice("standard", PARTS_BAND, p))}`,
    premium: `${PACKAGES.premium.name} ${moneyAuto(packagePrice("premium", PARTS_BAND, p))}`,
    extrasFrom: moneyAuto(Math.min(...EXTRA_KEYS.map((e) => extraPrice(e, p, PARTS_BAND)))),
    balance,
    store: moneyAuto(store), storeEx: ex(store), setup: moneyAuto(setup), setupEx: ex(setup),
  };
}
