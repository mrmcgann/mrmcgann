// The staff pages' words (Admin), both websites': the marketplace's menu and each everyday page's headings, notes,
// labels and buttons, and the two-step sign-in page that guards them. What an action says back, and the rules each
// action checks, are in adminActions.ts and adminWords.ts (the API holds to those with exported cases). Pure, so the
// first website, the new website and the unit tests share them (tests/unit/staff.test.mjs).

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The marketplace's staff menu, in order (the first website's MARKET_NAV). Part 7 of the rebuild moves the last ones. */
export const STAFF_NAV: [href: string, label: string][] = [
  ["/admin", "Dashboard"], ["/admin/listings", "Listings"], ["/admin/balances", "Balances"], ["/admin/sales-problems", "Sales that fell through"], ["/admin/reports", "Reports"],
  ["/admin/questions", "Questions"], ["/admin/feedback", "Feedback"], ["/admin/users", "Members"], ["/admin/stores", "Stores"], ["/admin/messages", "Contact messages"], ["/admin/leads", "Leads"],
  ["/admin/partners", "Partners"], ["/admin/ads", "Ads"], ["/admin/creators", "Creators"], ["/admin/newsletter", "Newsletter"], ["/admin/insights", "Insights"], ["/admin/seo", "SEO"],
  ["/admin/health", "Site health"], ["/admin/settings", "Fees & settings"], ["/admin/security", "Security"],
];

/** Around every staff page. */
export const STAFF_SHELL = {
  title: "Admin",
  menu: "Tyrebiter admin",
  broken: (n: number) => `${n} broken`,
  checking: "Checking your access…",
  /** a staff page that hasn't moved to the new website yet */
  moving: (name: string) => `${name} moves to the new website next. Until then, it's on the current website.`,
  loading: "Loading…",
  failed: "That page didn't load. Try again in a moment.",
  again: "Try again",
};

/** The button behind most staff actions: optional words to give and a step to confirm. */
export const STAFF_ACTION = {
  confirm: "Confirm",
  cancel: "Cancel",
  busy: "…",
  failed: "That didn't work.",
};

/** Two-step sign-in (/security/two-step): admins pass it every time they sign in, before anything in Admin works. */
export const TWO_STEP_PAGE = {
  title: "Two-step sign-in",
  heading: "Two-step sign-in.",
  /** the side panel's heading: "One more" and, in the serif, "lock." */
  side: ["One more", "lock."] as [string, string],
  perks: ["A code from your phone as well as your password", "A new code every 30 seconds", "Works without signal or data", "Needed every time you sign in to Admin"],
  note: "Lost your phone? Whoever looks after the Supabase account can remove your two-step (Authentication → Users), then you set it up again.",
  loading: "Checking your account…",
  verify: "Open your authenticator app and enter the code for Tyrebiter. Admin needs it every time you sign in.",
  enrol: "Admin accounts can see members' details and move money, so they need a code from your phone as well as your password. It takes a minute, once.",
  steps: [
    ["Get an authenticator app", "Google Authenticator, Microsoft Authenticator or 1Password all work."],
    ["Scan this code", "In the app, add an account and point your camera at it."],
    ["Enter the code it shows", "Then you're in. Next time it's just the code."],
  ] as [string, string][],
  qrAlt: "QR code to add Tyrebiter to your authenticator app",
  cantScan: "Can't scan? Type this key:",
  copy: "Copy",
  copied: "Copied",
  code: "6-digit code",
  go: "Continue",
  checkingCode: "Checking…",
};

// ---- The dashboard ----

export type TodayKey = "live" | "closing" | "listed" | "joined" | "topups" | "withdrawals" | "sales_problems" | "reports" | "feedback" | "licences" | "messages" | "leads";

/** What's waiting on the team (admin_today(), migration 58): each tile's words, number, page and colour. */
export const TODAY_TILES: [label: string, key: TodayKey, href: string, colour: string][] = [
  ["Live listings", "live", "/admin/listings?status=live", "sky"], ["Closing in 24 hours", "closing", "/admin/listings?status=live", "tangerine"], ["Listed in 24 hours", "listed", "/admin/listings", "lime"],
  ["Joined in 24 hours", "joined", "/admin/users", "panel"], ["Top-ups to match", "topups", "/admin/balances", "lilac"], ["Withdrawals to pay", "withdrawals", "/admin/balances", "lilac"],
  ["Sales that fell through", "sales_problems", "/admin/sales-problems", "berry"], ["Open reports", "reports", "/admin/reports", "coral"], ["Feedback reports", "feedback", "/admin/feedback", "coral"],
  ["Store licences to check", "licences", "/admin/stores", "sun"], ["Contact messages", "messages", "/admin/messages", "panel"], ["New finance & insurance leads", "leads", "/admin/leads", "mint"],
];

export const TODAY_PAGE = {
  title: "Dashboard",
  heading: "Today.",
  sales: "Latest sales",
  noSales: "No sales yet.",
  columns: ["Sale", "Listing", "Price", "Where it is", "When"],
  note: "Buyers pay sellers directly: nothing of the price passes through us. The clock runs every minute: it closes listings and sends alerts.",
};

// ---- Listings ----

/** The statuses staff can pick from (admin_listings(); the API accepts the same). */
export const LISTING_FILTERS: [status: string, label: string][] = [
  ["", "Every status"], ["live", "Live"], ["referred", "With the seller"], ["offers", "Taking offers"], ["sold", "Sold"], ["passed", "Didn't sell"], ["cancelled", "Taken down or cancelled"], ["draft", "Drafts"],
];

export const LISTINGS_PAGE = {
  title: "Listings",
  heading: "Listings.",
  lede: "Sellers list their own items and they go live straight away. Take one down when it breaks the terms (the seller is told why, and its bidders that nothing was sold), correct one on the seller's word once it has bids, and refund a fee to the seller's balance where we owe it.",
  search: "Listing number, title, member name or email",
  find: "Find",
  none: "No listings match.",
  columns: ["Listing", "Seller", "Status", "Price", "Closes", ""],
  noMemberName: "No member name",
  reports: (n: number) => plural(n, "report"),
  sold: (price: string) => `Sold ${price}`,
  bids: (price: string, n: number) => `${price} · ${plural(n, "bid")}`,
  starts: (price: string) => `Starts ${price}`,
  reserveMet: "Reserve met",
  reserveNotMet: "Reserve not met",
  noReserve: "No reserve",
  buyNow: (price: string) => `Buy Now ${price}`,
  open: "Open",
  view: "View",
};

/** One listing as staff see it (admin_listing()), and the staff's tools for it. */
export const LISTING_PAGE = {
  back: "Listings",
  missing: (id: number) => `There's no listing #${id}.`,
  watching: (n: number) => `${n} watching`,
  views: (n: number) => plural(n, "view"),
  view: "View the listing",
  takenDown: (who: string, when: string, why: string) => `Taken down by ${who} on ${when}. Why (the seller was told): ${why}`,
  listing: "The listing",
  start: "Starting price",
  reserve: "Reserve (private)",
  none: "None",
  buyNow: "Buy Now",
  soldFor: "Sold for",
  currentBid: "Current bid",
  bids: (n: number) => `(${plural(n, "bid")})`,
  closes: "Closes",
  closed: "Closed",
  notSet: "Not set",
  package: "Package",
  listed: "Listed",
  notYet: "Not yet",
  description: "Its description",
  tools: "What staff can do",
  takeDown: "Take it down",
  takeDownWhy: "Why (the seller is told)",
  takeDownConfirm: "The seller is told why, and its bidders that nothing was sold.",
  refund: "Refund its fees to the seller's balance",
  refundWhy: "Why (the seller is told)",
  refundConfirm: (amount: string) => `${amount} goes back on their balance.`,
  toolsNote: "We take down a listing that breaks the terms, or when its seller tells us it was sold elsewhere or damaged. Once there's a bid, its details change only when the seller asks us to correct them. A listing that went live keeps its fee unless we took it down.",
  seller: "The seller",
  noMemberName: "no member name",
  suspended: "suspended",
  noMobile: "no mobile",
  authenticated: "authenticated",
  notAuthenticated: "not authenticated",
  balance: (amount: string) => `balance ${amount}`,
  listedYear: (n: number) => `${n} listed in 12 months`,
  store: "store",
  bidders: "Bidders",
  biddersNote: "Remove a bidder's bids only for a good reason, such as bidding for the seller. The price is worked out again from the other bids, and the bidder is told why.",
  max: (amount: string) => `max ${amount}`,
  leading: "leading",
  removeBids: "Remove their bids",
  removeWhy: "Reason (sent to the bidder)",
  removed: (who: string, max: string, when: string, why: string) => `Removed: ${who} (max ${max}) on ${when}: ${why}`,
  fees: "Fees",
  noFees: "No fees: it hasn't been paid for.",
  feeColumns: ["What", "Amount", "Paid by", "When", "Status"],
  freeRelist: "Free relist",
  freeListing: "Free listing",
  higherBand: "Higher price band",
  feeOrUpgrade: "Listing fee or upgrade",
  gst: (amount: string) => `GST ${amount}`,
  byBalance: "Balance",
  byCard: "Card",
  refunded: (when: string, why: string) => `Refunded ${when}: ${why}`,
  paid: "Paid",
  sale: "The sale",
  via: { buy_now: "Buy Now", offer: "an offer", auction: "the auction" } as Record<string, string>,
  saleLine: (ref: string, price: string, via: string, when: string) => `${ref}: ${price} (${via}) on ${when}.`,
  buyer: "Buyer:",
  fellThrough: (reason: string, when: string, status: string) => `Reported as fallen through (${reason}) on ${when}: ${status}`,
  problems: "Sales that fell through",
  reportsHeading: "Reports",
  reportFrom: (type: string, who: string, when: string) => `${type} from ${who} on ${when}`,
  aMember: "a member",
  reviewed: "Mark reviewed",
  questions: "Questions",
  hidden: "hidden",
  hide: "Hide",
  hideConfirm: "Hide this question and its answer?",
  changes: "Changes shown on the listing",
};

/** Correcting an open listing on the seller's word (the seller terms: once there's a bid, we correct it for them). */
export const CORRECT_WORDS = {
  open: "Correct it",
  heading: "Correct the listing",
  note: "Only what the seller has asked us to correct. Its category, state, prices and close stay as they are.",
  asked: "What the seller asked us to correct (kept on file)",
  askedExample: "e.g. Seller rang: the odometer reads 182,000 km",
  save: "Save the correction",
  saving: "Saving…",
  cancel: "Cancel",
  done: "Corrected.",
  failed: "Couldn't save. Please try again.",
  labels: {
    title: "Title", subtitle: "Subtitle", description: "Description", condition: "Condition", make: "Make", model: "Model", variant: "Variant", year: "Year",
    odometer: "Odometer (km)", hours: "Hours", transmission: "Transmission", fuel: "Fuel", colour: "Colour", engine_cc: "Engine (cc)", gvm_kg: "GVM (kg)",
    berths: "Berths", length_m: "Length (m)", lams: "Learner approved (LAMS)", registration: "Registration", rego_plate: "Plate", rego_expiry: "Registration expires", suburb: "Suburb", postcode: "Postcode",
  } as Record<string, string>,
  choices: {
    condition: [["", "Not stated"], ["new", "New"], ["used", "Used"]], lams: [["", "Not stated"], ["yes", "Yes"], ["no", "No"]],
    registration: [["", "Not stated"], ["registered", "Registered"], ["unregistered", "Unregistered"]],
  } as Record<string, [string, string][]>,
};

// ---- Balances ----

export const BALANCES_PAGE = {
  title: "Balances",
  heading: "Balances.",
  lede: "Members top up their Tyrebiter balance to get authenticated and to pay listing fees. Card top-ups record themselves. Match a PayID or bank top-up by its TU reference when it lands, and pay withdrawals to the account the member gave.",
  held: "Held for members",
  members: (n: number) => plural(n, "member"),
  toPay: "Withdrawals to pay",
  fees: "Top-up fees (30 days)",
  withdrawalFees: (amount: string) => `withdrawal fees ${amount}`,
  inDebt: "In debt",
  owing: "members owing success fees",
  match: "Match a top-up that arrived",
  reference: "Reference",
  referenceExample: "TU0000123",
  arrived: "Amount arrived",
  arrivedExample: "51.25",
  bankRef: "Bank's reference",
  bankRefExample: "From the statement",
  record: "Record it",
  recorded: "Recorded. They've been told.",
  waitingColumns: ["Reference", "Member", "To pay", "How", "Started"],
  withdrawals: (n: number) => `Withdrawals to pay (${n})`,
  withdrawalColumns: ["Member", "Pay", "To", "Asked", ""],
  lessFee: (amount: string) => `${amount} less the fee`,
  account: (bsb: string, account: string) => `BSB ${bsb} · Acct ${account}`,
  paid: "Mark paid",
  paidRef: "Bank reference",
  cantPay: "Can't pay",
  cantPayWhy: "Why (they're told)",
  nothing: "Nothing to pay.",
  correct: "Correct a balance",
  member: "Member's email",
  amount: "Amount (+ or −)",
  amountExample: "-10 or 25",
  reason: "Reason (they see it)",
  correctGo: "Correct it",
  done: "Done.",
  recent: "Recent movements",
  recentColumns: ["When", "Member", "What", "Amount", "Note"],
  onListing: (id: number) => `listing ${id}`,
};

/** A BSB as the bank prints it (062-000). */
export const bsbText = (s: string) => s.replace(/^(\d{3})(\d{3})$/, "$1-$2");

// ---- Sales that fell through ----

export const PROBLEMS_PAGE = {
  title: "Sales that fell through",
  heading: "Sales that fell through.",
  lede: "A seller reports a buyer who didn't pay, pulled out or can't be reached. Give the buyer 2 business days to answer (for a payment, their bank's receipt), then decide. Cancelling relists it free for the seller; it doesn't decide their rights against each other.",
  toDecide: (n: number) => `To decide (${n})`,
  nothing: "Nothing waiting.",
  decided: "Decided",
  listing: (id: number) => `listing ${id}`,
  people: (seller: string, buyer: string, when: string) => `Seller ${seller} · buyer ${buyer} · reported ${when}`,
  due: (when: string) => ` · payment was due ${when}`,
  saysPaid: (when: string) => `The buyer says they paid on ${when}: ask for their bank's receipt.`,
  cancelled: "Cancelled",
  banned: ", buyer banned",
  relisted: (id: number) => `, relisted as listing ${id}`,
  rejected: "Report rejected",
  cancelBan: "Cancel and ban the buyer",
  cancel: "Cancel the sale",
  whatYouSaw: "What you saw (both are told)",
  twoDays: "Has the buyer had 2 business days to give their side?",
  noBan: "Cancel, no ban",
  noBanWhy: "Why no ban",
  reject: "Reject the report",
  rejectWhy: "Why (the seller is told)",
  person: (name: string, mobile: string | null) => `${name} (${mobile || "no mobile"})`,
};

// ---- Reports, questions, feedback, members, stores, messages ----

export const REPORTS_PAGE = {
  title: "Reports",
  heading: "Reports.",
  lede: "What members tell us about a listing. Look at it, take it down if it breaks the terms (from its staff page), then mark the report reviewed.",
  columns: ["Concern", "From", "Listing", "Status", ""],
  none: "No reports.",
  reviewed: "Mark reviewed",
  status: { open: "Open", reviewed: "Reviewed" } as Record<string, string>,
};

/** In the marketplace members ask the seller, and the seller answers on the listing (migration 51): staff only hide. */
export const QUESTIONS_PAGE = {
  title: "Questions",
  heading: "Questions.",
  lede: "Members ask the seller, and the seller's answer shows on the listing. Hide a question, with its answer, that breaks the rules: contact details, abuse, or nothing to do with the listing.",
  tabs: [["open", "Waiting on the seller"], ["answered", "Answered"], ["hidden", "Hidden"], ["all", "All"]] as [string, string][],
  columns: ["Listing", "Question", "Answer", ""],
  none: "Nothing here.",
  notYet: "Not yet",
  onListing: "On the listing",
  hide: "Hide",
  hideConfirm: "Hide this question and its answer?",
  /** staff never answer for a seller in the marketplace (the first website's agent-model action says so) */
  sellerAnswers: "In the marketplace the seller answers questions on their listing. Hide one that breaks the rules instead.",
};

export const FEEDBACK_PAGE = {
  title: "Feedback",
  heading: "Feedback.",
  decide: "Decide every report within 7 days of it coming in.",
  rules: "The rules",
  reported: (n: number) => `Reported (${n})`,
  nothing: "Nothing waiting.",
  latest: "Latest",
  reply: "Reply:",
  line: (from: string, role: string, to: string) => `From ${from} (${role}) to ${to}`,
  listing: (id: number) => `listing ${id}`,
  reportedOn: (when: string) => `Reported ${when}`,
  overdue: " (decide now: 7 days runs out soon)",
  takenDown: (when: string, why: string) => `Taken down ${when}: ${why}`,
  noName: "(no member name)",
  remove: "Take it down",
  removeWhy: "Which rule it broke (both see this)",
  keep: "Keep it",
  keepWhy: "Why it stays (optional; they see this)",
  roles: { buyer: "buyer", seller: "seller" } as Record<string, string>,
};

/** Members, as the marketplace knows them: authenticated by a top-up, with a balance (no bidding deposit, no photo ID). */
export const MEMBERS_PAGE = {
  title: "Members",
  heading: "Members.",
  search: "Email, surname or mobile",
  go: "Search",
  none: "No members match.",
  columns: ["Member", "Account", "Balance", "Joined", ""],
  admin: "Admin",
  banned: "Banned",
  suspended: "Suspended",
  memberName: (name: string | null) => (name ? `Member name ${name}` : "No member name"),
  mobile: (verified: boolean) => (verified ? "Mobile verified" : "Mobile not verified"),
  authenticated: (when: string) => `Authenticated ${when}`,
  notAuthenticated: "Not authenticated",
  ban: "Ban",
  banWhy: "Why (they see it)",
  suspend: "Suspend",
  unsuspend: "Unsuspend",
  suspendConfirm: "Stop this member bidding, buying, asking questions and listing for now?",
  unsuspendConfirm: "Lift the suspension (and any ban)?",
  makeAdmin: "Make admin",
  removeAdmin: "Remove admin",
  adminConfirm: "Change admin access?",
};

export const STORES_ADMIN = {
  title: "Stores",
  heading: "Stores.",
  lede: "Business store pages, paid by the month. Show a dealer's licence only once you've found it current on the state's public register, in the business's name.",
  toCheck: (n: number) => `Licences to check (${n})`,
  noneWaiting: "None waiting.",
  every: (n: number) => `Every store (${n})`,
  abn: (abn: string) => `ABN ${abn}`,
  live: (until: string) => `Live, paid to ${until}`,
  suspended: "Suspended",
  lapsed: "Lapsed",
  unpaid: "Not paid for yet",
  stopping: (ends: string) => ` · stopped paying, ends ${ends}`,
  licence: (state: string, number: string) => `Licence ${state} ${number}`,
  shown: "(checked, shown)",
  notChecked: (state: string) => `(not checked yet: look it up on the ${state} government's public licence register)`,
  licenceOk: "Licence checked",
  licenceOkConfirm: "Is it current on the state's register, in this business's name?",
  licenceClear: "Stop showing the licence",
  suspend: "Suspend",
  suspendWhy: "Why (they see this)",
  reinstate: "Reinstate",
};

export const MESSAGES_PAGE = {
  title: "Contact messages",
  heading: "Contact messages.",
  columns: ["From", "Message", ""],
  none: "No messages.",
  done: "Done",
};

// ---- Leads and partners ----

/** The marketplace's partners are lenders and brokers, and insurers (the finance and insurance pages). */
export const MARKET_PARTNER_KINDS: [kind: string, label: string][] = [["finance", "Finance (lender or broker)"], ["insurance", "Insurance"]];
/** Every kind a partner can be (the agent model's inspections, transport and warranties too), for a partner already saved. */
export const PARTNER_KIND_LABELS: Record<string, string> = {
  finance: "Finance (lender or broker)", insurance: "Insurance", inspection: "Mobile inspection", transport: "Transport (car carrier)", warranty: "Warranty / roadside assistance",
};

export const LEADS_PAGE = {
  title: "Leads",
  heading: "Leads.",
  lede: "Each enquiry is emailed to the partner as it comes in. Update the status as partners report back, and enter the fee when you're paid.",
  kinds: [["all", "All"], ["finance", "Finance"], ["insurance", "Insurance"]] as [string, string][],
  statuses: [["open", "Open"], ["converted", "Converted"], ["lost", "Lost"], ["all", "All"]] as [string, string][],
  spreadsheet: "Download the spreadsheet",
  columns: ["Lead", "Person", "Details", "Status and fee"],
  listing: (id: number) => `Listing ${id}`,
  priceFrom: "price from:",
  none: "No leads.",
  status: "Status",
  fee: "Fee received ($)",
  report: "Report link (https://…)",
  note: "Note",
  save: "Save",
  saved: "Saved",
  failed: "That didn't work.",
};

export const PARTNERS_PAGE = {
  title: "Partners",
  heading: "Partners.",
  lede: (total: string) => `Lenders and brokers (they need an Australian Credit Licence) and insurers (an AFS licence). A partner only shows on the site once it's switched on. Enter rates and fees exactly as the partner advertises them, and the commission note you've agreed. Fees recorded on leads: ${total} all time.`,
  columns: ["Partner", "Shows", "Last 30 days", "All time", ""],
  sample: "sample",
  noLicence: "no licence entered",
  on: "On",
  off: "Off",
  sponsored: " · sponsored",
  rate: (rate: string, comparison: string) => `${rate}% (comparison ${comparison}%)`,
  priceFrom: (price: string) => `from ${price}`,
  clicks: (clicks: number, leads: number) => `${plural(clicks, "click")} · ${plural(leads, "lead")}`,
  converted: (n: number, revenue: string) => `${n} converted · ${revenue}`,
  none: "No partners yet.",
  edit: "Edit",
  add: "Add a partner",
  type: "Type",
  leadEmail: "Leads go to (email)",
  contact: "Contact name",
  notes: "Private notes (agreement, fee)",
  flags: { active: "Show on the site", accepts_leads: "Takes call-back requests", sponsored: "Sponsored (labelled)", sample: "Sample data" } as Record<string, string>,
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  saved: "Saved.",
  failed: "Couldn't save. Please try again.",
};

// ---- Part 7 of the rebuild: the rest of the staff pages ----

/** "18 Dec 2026, 1:40 pm" (Brisbane time): when something happened, on the staff pages. */
export const staffWhen = (iso: string | null | undefined, never = "Never") =>
  iso ? new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : never;
/** "18 Dec 2026" (Brisbane time). */
export const staffDay = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Brisbane" }) : "";

/** Security (/admin/security): who has admin access, two-step sign-in for them, and the admin log (it can only grow). */
export const SECURITY_PAGE = {
  title: "Security",
  heading: "Security.",
  lede: "Who can get into Admin, and a record of everything done here. Admin accounts can see members' details and move money, so each one needs a code from an authenticator app as well as a password.",
  mfaTitle: "Two-step sign-in for admins",
  on: "On",
  off: "Off",
  onText: "Every admin enters a code from their phone each time they sign in. A stolen password alone can't get into Admin, and the database refuses admin changes without it.",
  offText: "Admins get in with a password alone. Turn it on: it's the single best protection for the site.",
  turnOff: "Turn off",
  turnOffConfirm: "Turn off two-step for admins? A stolen password would then be enough to get into Admin.",
  turnOn: "Turn on",
  turnedOn: "Two-step sign-in is on for every admin.",
  turnedOff: "Two-step sign-in is off for admins.",
  admins: (n: number) => `People with admin access (${n})`,
  adminsNote: (missing: number) => `Every admin is told straight away when someone is given admin access. Remove anyone who shouldn't be here in Members.${
    missing ? ` ${missing === 1 ? "1 hasn't" : `${missing} haven't`} set up two-step yet: they'll be asked the next time they open Admin.` : ""}`,
  columns: ["Name", "Email", "Two-step", "Last signed in"],
  noName: "No name yet",
  setUp: "Set up",
  notYet: "Not yet",
  never: "Never",
  logTitle: "Admin log",
  logNote: "The latest 200 things admins did, newest first. Bank details, codes and passwords are never written here.",
  logColumns: ["When", "Who", "What", "Result", "Network"],
  site: "Site",
  done: "Done",
  nothing: "Nothing yet.",
  /** which fields an admin changed, from the log's detail */
  fields: (d: unknown) => {
    const f = (d && typeof d === "object" ? (d as { fields?: unknown }).fields : null);
    return Array.isArray(f) && f.length ? `Changed: ${f.join(", ")}` : "";
  },
};

/**
 * Fees & settings (/admin/settings) in the marketplace: every price and limit as members see them. Prices change only
 * with the notice the Terms promise (14 days; 30 for a store), so they're changed by a planned update, not here; the
 * settings staff do change are on their own pages.
 */
export const SETTINGS_PAGE = {
  title: "Fees & settings",
  heading: "Fees & settings.",
  lede: "The marketplace's prices and limits, exactly as members see them in the Terms, Help and on the sell page.",
  changes: "Members are told at least 14 days before a fee changes, and 30 days before a store's price does, as the Terms promise. So a price is changed by a planned update that gives that notice, never from this page.",
  asMembers: "See them as members do",
  listing: "Listing fees",
  listingNote: (days: number) => `Paid once to list, by package and by what it's worth (the reserve, or the Buy Now price). Nothing comes off the price when it sells. A listing that doesn't sell can be relisted free within ${days} days.`,
  worth: "Worth",
  extras: (list: string) => `Extras one by one: ${list}.`,
  parts: "Car parts and stereos",
  partsLine: (rate: number, cap: number) => `Free to list. A success fee of ${Math.round(rate * 1000) / 10}% of the price when it sells, at most $${cap.toLocaleString("en-AU")}, taken from the seller's balance.`,
  partsPromote: (mid: string, top: string, from: string) => `Promotions: ${mid}, ${top}; extras from ${from}.`,
  balance: "The balance",
  balanceLine: (min: number, rate: number, feeMin: number) =>
    `Top-ups of $${min.toLocaleString("en-AU")} or more, with a fee of ${Math.round(rate * 1000) / 10}% (at least $${feeMin.toLocaleString("en-AU")}), the same however members pay. The first top-up authenticates a member. The balance pays only Tyrebiter's own fees.`,
  cashOut: (fee: string) => `Cashing out costs ${fee}.`,
  store: "Stores",
  storeLine: (monthEx: string, month: string, setupEx: string, setup: string) => `${monthEx} + GST a month (${month}), and ${setupEx} + GST (${setup}) once to set one up.`,
  limits: "Limits",
  privateLimit: (n: number) => `A private seller can list ${n} things in 12 months. Relists don't count, and businesses aren't limited.`,
  elsewhere: "Everything else staff can change is on its own page:",
  /** the staff pages with settings of their own, by their menu names */
  ownPages: ["/admin/ads", "/admin/newsletter", "/admin/insights", "/admin/seo", "/admin/health", "/admin/security"],
};

/** Newsletter (/admin/newsletter): when the weekly email goes, this week's as it would go now, and sending it now. */
export const NEWSLETTER_PAGE = {
  title: "Newsletter",
  heading: "Newsletter.",
  lede: (n: number) => `A weekly email of new listings and ones closing soon. It only goes to members who ticked "News and featured listings" in their alert settings (${n} now). Every copy has our name, ABN and address, and a one-click unsubscribe (Spam Act).`,
  every: "Send it every week",
  day: "Day",
  hour: "Hour (Brisbane time)",
  days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  hourLabel: (h: number) => (h === 0 ? "12 am" : h < 12 ? `${h} am` : h === 12 ? "12 pm" : `${h - 12} pm`),
  save: "Save",
  saving: "Saving…",
  saved: "Saved.",
  failed: "Couldn't save.",
  preview: (title: string) => `This week's, if it went now: ${title}`,
  send: "Send it now",
  sendConfirm: (n: number) => `Send to ${plural(n, "member")} now?`,
  sent: (n: number) => `Sending to ${plural(n, "member")}.`,
};

/** Ads (/admin/ads; migration 43): the spots, the banners in them and how each is doing. Private placements only. */
export const ADS_PAGE = {
  title: "Ads",
  heading: "Ads.",
  lede: ["Banners we place ourselves, in the spots Trade Me uses: the home page, between and beside search results, listing pages and watchlists. A spot shows a paid ad first, then one of our own promotions, then (if you tick it) an \u201cAd space\u201d card that sends businesses to ",
    "Advertise with us", ". No ad networks and no cookies: every ad is ours to check."] as [string, string, string],
  banners: "Banners",
  bannersNote: "Views count when half the banner has been on screen for a second; clicks when someone follows it. Last 30 days, Brisbane time. Send advertisers these totals: they never get anything about who saw their ad.",
  columns: ["Banner", "Spots", "Dates", "Status", "Last 30 days", ""],
  bannerName: (id: number) => `Banner ${id}`,
  paidAd: "Paid ad",
  ours: "Our own",
  dates: (from: string, to: string | null) => (to ? `${from} to ${to}` : `${from} onwards`),
  stats: (views: number, clicks: number) => `${views.toLocaleString("en-AU")} views · ${clicks.toLocaleString("en-AU")} clicks${views ? ` · ${(Math.round((clicks / views) * 1000) / 10).toLocaleString("en-AU")}%` : ""}`,
  edit: "Edit",
  stop: "Stop",
  stopConfirm: "Take it down now?",
  stopped: "Taken down.",
  none: "No banners yet. Add one below: a paid ad, or one of our own (for example \u201cList your boat with us\u201d).",
  spots: {
    title: "Spots",
    note: "A spot that's off shows nothing. While nothing's booked in a spot that's on, it shows the \u201cAd space\u201d card if that's ticked, or nothing.",
    columns: ["Spot", "Sizes", "On", "\u201cAd space\u201d when empty", "Running now"],
    on: (spot: string) => `${spot} on`,
    card: (spot: string) => `Ad space card in ${spot}`,
    none: "None",
    contact: "Email for advertising enquiries",
    contactHint: "Our support email, if left empty",
    save: "Save spots",
    saving: "Saving…",
    saved: "Saved. The site shows it within a few minutes.",
    failed: "Couldn't save.",
  },
  form: {
    add: "Add a banner",
    edit: (name: string) => `Edit: ${name}`,
    kinds: [["paid", "A paid ad"], ["ours", "One of ours"]] as [string, string][],
    kindLabel: "Kind of banner",
    paidHint: "Shown as \u201cAdvertisement\u201d. Paid ads come first: while one is running in a spot, ours don't show there.",
    oursHint: "Shown as \u201cFrom Tyrebiter\u201d, in spots no paid ad has. It's our own statement, so every rule our pages follow applies (prices and our fees exactly as the Terms set them out).",
    name: "Name (only staff see it)",
    namePlaceholder: "Bayside Boats, December",
    advertiser: "Advertiser",
    advertiserPlaceholder: "Business name",
    link: "Link",
    linkPlaceholder: "https://their-site.com.au/offer, or /sell",
    alt: "What it says (for screen readers)",
    altPlaceholder: "New and used boats, finance through the dealer",
    spots: "Spots",
    images: "Images",
    imagesHint: "One for each size: exactly that size, or twice it for sharper phones and screens. JPEG, PNG, WebP or GIF, up to 300 KB. Keep words and logos away from the edges: the corners are rounded.",
    upload: (size: string) => `Upload ${size}`,
    replace: (size: string) => `Replace ${size}`,
    uploading: "Uploading…",
    uploadFailed: "Couldn't upload that image.",
    starts: "Starts",
    ends: "Ends (leave empty to run until you stop it)",
    deal: "The deal (what they pay, and how)",
    dealPlaceholder: "$400 a week, invoiced monthly",
    note: "Note",
    checks: "Checks before it runs",
    never: (list: string[]) => `We never run: ${list.join("; ").toLowerCase()}.`,
    run: "Run it (from its start date)",
    save: "Save banner",
    addIt: "Add banner",
    saving: "Saving…",
    cancel: "Cancel",
    saved: "Saved.",
    added: "Added. It runs from its start date.",
    addedOff: "Added, switched off.",
    failed: "Couldn't save the banner.",
  },
};

/**
 * Creators (/admin/creators; migration 42) in the marketplace: each creator's link and code, and the members counted
 * for them. What creators earn in the marketplace hasn't been set (the agent model paid half its buyer's premium, which
 * the marketplace doesn't have), so nothing is earned for now and the money tools wait for that decision; anything owed
 * from before still shows, to be paid.
 */
export const CREATORS_PAGE = {
  title: "Creators",
  heading: "Creators.",
  lede: "People who promote Tyrebiter under the creator agreement. Each gets a link and a code. A member whose first creator link was theirs, or who typed their code when they joined, counts for them.",
  earnings: "What creators earn in the marketplace hasn't been set yet, so nothing is earned for now. The members they bring in are counted, ready for when it is.",
  due: (payBy: string) => `To pay by ${payBy}`,
  dueNote: (month: string, min: string) => `Everything earned up to the end of ${month}. Pay each one from the business account, then mark it paid with the bank's reference: their statement shows it. Under ${min} rolls over (clause 8.4). Where we withhold for the ATO (no ABN), pay the withheld amount to the ATO and give the creator the ATO's payment summary for it.`,
  dueWho: (code: string, abn: string | null, gst: boolean) => `/c/${code}${abn ? ` · ABN ${abn}` : " · no ABN"}${gst ? " · GST" : ""}`,
  dueLine: (lines: number, amount: string, gst: string | null, withheld: string | null) =>
    `${plural(lines, "line")} · ${amount}${gst ? ` + GST ${gst}` : ""}${withheld ? ` · withhold ${withheld} for the ATO` : ""}`,
  markPaid: "Mark paid",
  bankRef: "Bank reference",
  underMin: "Under the minimum: rolls over",
  paid: "Marked paid.",
  all: (active: number, ended: number) => `All creators (${active} active${ended ? `, ${ended} ended` : ""})`,
  ended: "Ended",
  noAccount: " · no account linked",
  joined: (n: number, last30: number) => `${n} joined${last30 ? ` (${last30} in 30 days)` : ""}`,
  money: (waiting: string, owed: string, paid: string) => ` · waiting ${waiting} · owed ${owed} · paid ${paid}`,
  open: "Open",
  none: "No creators yet. Add one when their agreement is signed.",
  close: "Close",
  endedNotice: (date: string, reason: string | null) => `Agreement ended ${date}${reason ? `: ${reason}` : ""}. Their link no longer counts new members.`,
  counted: (n: number) => `${plural(n, "member")} counted`,
  linked: " · their creator page is linked to their account",
  notLinked: " · no account linked yet: ask them to join with their email, then save their details again",
  link: {
    title: "Their link",
    copy: "Copy",
    copied: "Copied",
    one: "Link to one listing",
    paste: (host: string) => `Paste the listing's address, like ${host}/lot/1234`,
    notOurs: "That isn't a Tyrebiter address.",
  },
  end: "End their agreement",
  endWhy: "Why (clause 11), kept on record",
  endedNow: "Their agreement has ended.",
  reinstate: "Reinstate (ended by mistake)",
  reinstateConfirm: "Make them active again?",
  reinstated: "They're active again.",
  members: (n: number) => `Members counted for them (${n}${n > 50 ? ", the latest 50" : ""})`,
  membersHint: "Staff only: creators never see who joined. Take someone off if they're the creator's household or business, or our records were wrong (clause 6.5).",
  noName: "No name yet",
  joinedBy: (date: string, via: string, reason: string | null) => `Joined ${date} by ${via === "link" ? "their link" : via === "code" ? "typing their code" : `staff: ${reason ?? ""}`}`,
  takeOff: "Take off",
  takeOffWhy: "Why (kept on record)",
  takenOff: "Taken off.",
  nobody: "Nobody yet.",
  attach: "Count a member for them",
  attachEmail: "Member's account email",
  attachWhy: "Why (kept on record)",
  attachWhyPlaceholder: "Joined on the app the day after using the link",
  attachGo: "Count them",
  attachDone: "Counted for them.",
  payments: "Payments",
  payment: (number: string, date: string, paid: string, withheld: string | null, ref: string) => `${number} · paid ${date} · ${paid}${withheld ? ` (+ ${withheld} withheld for the ATO)` : ""} · ref ${ref}`,
  lines: "Their latest lines",
  form: {
    add: "Add a creator",
    newTitle: "New creator",
    title: "Their details",
    hint: "From their signed creator agreement (Schedule 1). Their bank details stay with the agreement, not here.",
    name: "Name (the person who signed)",
    namePlaceholder: "Dana Smith",
    business: "Business name, if they use one",
    businessPlaceholder: "Dana Smith Media Pty Ltd",
    handle: "Main account",
    handlePlaceholder: "@danasmith on TikTok",
    code: "Code (their link is /c/code)",
    codePlaceholder: "danasmith",
    email: "Email (the account their creator page uses)",
    emailPlaceholder: "dana@example.com",
    abn: "ABN",
    abnPlaceholder: "11 digits",
    gst: "Registered for GST",
    noAbn: "No ABN, and the ATO's \u201cStatement by a supplier\u201d is on file (nothing withheld)",
    signedOn: "Agreement signed",
    version: "Agreement version",
    versionPlaceholder: "18 December 2026",
    note: "Staff note (they never see it)",
    save: "Save",
    addIt: "Add creator",
    saving: "Saving…",
    cancel: "Cancel",
    badCode: "Choose a code: 3 to 24 lower-case letters, numbers or hyphens.",
    saved: "Saved.",
    added: (code: string) => `Added. Their link is ready: /c/${code}`,
    failed: "Couldn't save the creator.",
  },
};
