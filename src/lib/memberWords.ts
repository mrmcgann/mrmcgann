// The marketplace's words for joining, signing in and My Tyrebiter (the reference site's way: migrations 44 to 58). One place for
// both websites (the first website's marketplace pages and the new one's), so the two never say different things. Pure:
// no Next or Node imports.
import { money } from "./format.ts";

const dollars = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);

/** The steps of joining, as the side panel lists them: [step, title, detail]. Step 4 is authentication by a top-up. */
export const joinStepList = (minTopup = 10): [number, string, string][] => [
  [1, "Account", "Email and password"],
  [2, "Your details", "Name, date of birth, address"],
  [3, "Verify mobile", "6-digit SMS code"],
  [4, "Get authenticated", `Top up your balance with ${dollars(minTopup)} or more`],
];

/** What a free account gives (the side panel beside signing in and joining). */
export const JOIN_PERKS = [
  "A watchlist that reminds you before things close", "Saved searches that tell you when something new is listed",
  "Bid on anything with tyres, from a bull bar to a B-double", "Sell your own: buyers pay you directly",
];
export const JOIN_NOTE = "Signing up is free. Browsing, your watchlist and saved searches cost nothing.";
/** The join page, as search engines describe it. */
export const JOIN_DESCRIPTION = "Sign up to Tyrebiter free to watch, bid on and buy anything with tyres, and to list your own. Get authenticated with a top-up to bid and sell.";

/** Each page's heading beside its form: the plain words, then the words in the serif. */
export const SIDE_HEADINGS = {
  join: ["Buy and sell", "anything with tyres."],
  signin: ["Welcome", "back."],
  forgot: ["Happens to", "everyone."],
  reset: ["Fresh", "start."],
} as const satisfies Record<string, readonly [string, string]>;

/** The box ticked to join: the words around the links to the Terms and the Privacy policy (the app says the same). */
export const JOIN_AGREE = {
  before: "I'm 18 or over and agree to the ", terms: "Terms", between: " and the ", privacy: "Privacy policy",
  after: ". My rights under the Australian Consumer Law aren't affected.",
} as const;

/** Joining, step by step ({email}, {mobile}, {min} are filled in where they're shown). */
export const JOIN_WORDS = {
  accountTitle: "Create your account.",
  emailTitle: "Check your email.",
  emailSub: "We sent a 6-digit code to {email}. You can also tap the link in the email.",
  detailsTitle: "Your details.",
  detailsSub: "Use your real name. When you buy or sell, the other member gets your name and mobile so you can arrange payment and pickup.",
  intent: "I'm here to",
  mobileTitle: "Check your phone.",
  mobileSub: "We sent a 6-digit code to {mobile}.",
  testCode: "Test mode: no SMS is sent. Use code 123456.",
  topupTitle: "Get authenticated.",
  topupSub: "Top up your Tyrebiter balance with {min} or more. It's how we know every bidder and seller is real, and the money stays yours to spend on listing fees, or take back.",
  readyTitle: "You're ready to bid.",
  readySub: "Your mobile is checked and you're authenticated. Bid, buy, ask questions and list anything with tyres.",
} as const;

/** Why someone's here, asked as they join (profiles.intent): [value, label]. */
export const INTENTS: [string, string][] = [["buy", "Buy"], ["sell", "Sell"], ["both", "Both"]];

/** Where joining ends: where they were going, else selling for a seller, else My Tyrebiter. */
export const joinDone = (next: string, intent: string | null | undefined) => next || (intent === "sell" ? "/sell" : "/account");

type StatusProfile = { details_done?: boolean | null; mobile_verified?: boolean | null; balance?: number | string | null };

/** The box at the top of My Tyrebiter: what's left to do, or that they're authenticated (and their balance). */
export function accountStatus(p: StatusProfile, missing: number, minTopup = 10): { title: string; body: string } {
  if (missing > 0) {
    return {
      title: p.details_done && p.mobile_verified ? "Get authenticated to bid and sell." : `Finish ${missing} more step${missing === 1 ? "" : "s"} to bid and sell.`,
      body: `You can browse and build a watchlist now. Bidding, buying, asking questions and listing need your details, a checked mobile and a top-up of ${dollars(minTopup)} or more to your balance.`,
    };
  }
  const bal = Number(p.balance) || 0;
  return { title: "You're authenticated.", body: `Bid, buy, ask sellers questions and list anything. Your balance: ${bal < 0 ? `−${dollars(-bal)}` : dollars(bal)}.` };
}

/** An account that can't bid (banned or suspended by staff). */
export const suspendedLine = (reason: string | null | undefined) =>
  `Your account can't bid${reason ? ` (${reason})` : ""}. Call us if you think that's a mistake.`;

/** The rows under "Your account.": what each says when it's done, and when it isn't. */
export const ACCOUNT_ROWS = {
  details: { label: "Your details", todo: "Name, date of birth and address" },
  mobile: { label: "Mobile", todo: "Verify with a 6-digit SMS code", done: "{mobile} verified" },
  authenticated: { label: "Authenticated", todo: "Top up your balance with {min} or more", done: "By your top-up. It's how other members know you're real." },
} as const;

/** What's been won or bought: the heading, and what shows before there's anything. */
export const PURCHASES_TITLE = "What you've won and bought.";
export const PURCHASES_EMPTY = "Nothing yet. When you win or buy something, it appears here with the seller's details and how to pay them.";

/** A purchase's state, on the buyer's list: [colour, words]. The buyer pays the seller directly (pay_method 'direct'). */
export function purchaseTag(p: { status: string; buyer_says_paid_at?: string | null }): [string, string] {
  if (p.status === "paid") return ["var(--mint)", "Paid"];
  if (p.status === "cancelled") return ["var(--panel2)", "Cancelled"];
  if (p.status === "payment_failed") return ["var(--berry)", "Not paid"];
  if (p.buyer_says_paid_at) return ["var(--sky)", "You've paid"];
  return ["var(--sun)", "Pay the seller"];
}

export const SELLING_LINE = "Your listings, questions from buyers and what you've sold are in My listings.";

/** Personal and business memberships (migration 87), the reference site's two kinds, chosen as someone signs up: [value, label,
 *  what it's for]. A business membership is for good (profiles.membership). */
export const MEMBERSHIPS: [value: "personal" | "business", label: string, line: string][] = [
  ["personal", "Personal", "For buying, and selling your own things."],
  ["business", "Business", "For selling in trade: your listings show you're a business."],
];

/**
 * A date of birth: asked for once, to see they're 18, and never kept (migration 183). When the name on an account changes it's asked for
 * again: somebody who'd got into it would change the name to their own, and they don't know this.
 */
export const BIRTHDAY = {
  label: "Date of birth",
  hint: "To check you're 18 or over. We don't keep it.",
  renamed: "You're changing the name on your account, so we check it's you: enter the date of birth you gave us when you joined.",
  again: "Enter your date of birth: the name on your account is changing.",
  other: "That isn't the date of birth you gave us when you joined. If it was typed wrong then, contact us.",
  tries: "That's a lot of tries for today. Try again tomorrow, or contact us.",
} as const;

/** Whether two are the same name: its letters, however they're spaced, hyphenated or capitalised (the API's rule, AccountEndpoints.Letters()). */
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const letters = (s: string | null | undefined) => (s ?? "").replace(/[^\p{L}]/gu, "").toLowerCase();
  return letters(a) === letters(b);
}

/** Whether what's been typed is another name for an account that has one: that's when their date of birth's asked for again. */
export function newName(p: { details_done?: boolean | null; first_name?: string | null; last_name?: string | null } | null | undefined, first: string, last: string): boolean {
  return !!p?.details_done && (!sameName(first, p.first_name) || !sameName(last, p.last_name));
}

/** The words for a membership: the join page's choice and the business's details, My Tyrebiter's Membership panel and
 *  List an item's line ({name} and {date} are filled in where they're shown). The field errors are the database's own
 *  words (profile_business(), migration 87), so the API's checks before it says the same. */
export const MEMBERSHIP_WORDS = {
  choose: "Who's this account for?",
  businessTitle: "Your business",
  businessSub: "Your listings show you're a business. Your name stays the contact, and buyers get your mobile once you sell to them.",
  name: "Business name",
  abn: "ABN (if it has one)",
  abnHint: "11 digits. A store and monthly invoicing need one.",
  gst: "Registered for GST (prices include GST)",
  forGood: "A business membership can't be changed back to personal.",
  personalInstead: "Joining for yourself? Join as personal",
  businessInstead: "Selling in trade? Join as a business",
  title: "Membership.",
  personal: "Personal membership",
  personalLine: "For buying, and selling your own things. Your listings show you're a private seller.",
  business: "Business membership",
  businessLine: "Your listings show you're a business. A business member since {date}.",
  switchTitle: "Selling in trade?",
  switchLine: "A business selling in trade (a dealer, a wrecker, a parts shop or any other) needs a business membership. Your listings will show you're a business, for good: it can't be changed back to personal.",
  switchAgree: "I'm selling in trade, and I understand a business membership can't be changed back to personal.",
  switchGo: "Switch to a business membership",
  notNow: "Not now",
  switched: "You're a business member now. Your listings show you're a business.",
  save: "Save business details",
  saved: "Business details saved. They'll appear on your tax invoices.",
  sellingBusiness: "You're selling as a business: {name}. Buyers see that you're a business.",
  sellingPrivate: "You're selling as a private seller, on a personal membership.",
  sellingSwitch: "Selling in trade? Switch to a business membership first",
  label: "Business member",
  nameError: "Enter your business's name.",
  abnError: "That ABN doesn't look right. Check the 11 digits against the ABN Lookup site.",
  gstError: "Add your ABN: a business registered for GST has one.",
  agreeError: "Tick the box to switch: a business membership can't be changed back to personal.",
} as const;

/** List an item's line for a business member: selling as its business, by name when it has one. */
export const sellingAsLine = (name: string | null | undefined) =>
  name ? MEMBERSHIP_WORDS.sellingBusiness.replace("{name}", name) : MEMBERSHIP_WORDS.sellingBusiness.replace(": {name}", "");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A day as "21 December 2026", Brisbane's (fixed month names, so the website and both apps say the same). */
export function membershipDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Brisbane", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(iso)).reduce<Record<string, number>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: Number(x.value) }), {});
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** A membership's own line on My Tyrebiter: what a personal one is for, or since when it's been a business. */
export const membershipLine = (membership: string | null | undefined, since: string | null | undefined) =>
  membership === "business" ? MEMBERSHIP_WORDS.businessLine.replace("{date}", membershipDay(since)) : MEMBERSHIP_WORDS.personalLine;

/** Account settings: what each form says when it's done. */
export const SETTINGS_WORDS = {
  businessSaved: "Business details saved. They'll appear on your tax invoices.",
  deleteBlocked: "We can't delete your account yet. {blockers} Call us if you need help.",
  deleteConfirm: "Delete your account? This can't be undone. We keep records of purchases and sales only as long as tax law requires, and delete everything else.",
  deleteType: "Type DELETE to confirm.",
} as const;

/** Notifications: the heading's line, and what shows before there's anything. */
export const NOTIFICATIONS_LINE = "Everything we've sent you, in one place.";
export const NOTIFICATIONS_EMPTY = "Nothing yet. Outbid alerts, wins, questions and reminders will appear here.";
