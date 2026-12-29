// the reference site's API (migration 140; register section 89): one API for businesses on Tyrebiter (the reference site's in-trade sellers)
// and the software they choose, to list and manage their own listings and get updates on them, as the reference site's is since
// 10 April 2026. A business member registers an application (what it does, its website, a contact email, the addresses it
// comes back to), our team approves it, and business members allow it through OAuth 2.0 with PKCE. These are its limits,
// what it says, the member's pages (API applications, and the page that asks them), our team's page, and the developer
// reference (the new website's /developers/api); the API reads them through shared.json "publicApi" (Words/PublicApi.cs):
// never retype them. Pure: no Next, Node or Angular imports.
import { DISCOVER_ORDER, MARKET_SELLER_ACKS } from "./marketplace.ts";
import { serviceLinkOk } from "./dealerServices.ts";
import { CATEGORIES, STATE_NAMES } from "./vehicles.ts";
import { PAY_METHODS, PICKUP, QUANTITY_MAX, detailFields, saleKindsFor } from "./listItem.ts";
import { FUELS, TRANSMISSIONS } from "./sellForm.ts";
import { EXTRAS, EXTRA_KEYS, PACKAGES, PACKAGE_KEYS } from "./listingPlans.ts";
import { API_MENU } from "./apiMenu.ts";

/** api_limits(), key for key: applications a business can have, addresses each comes back to, its name's and purpose's
 *  lengths, calls an hour for each member through each application (the reference site's 1,000), an access token's hour, a code's
 *  ten minutes, six months unused (the reference site's), a refresh token traded twice within the grace, pages, updates. */
export const API_LIMITS = {
  apps: 5, callbacks: 5, name: [2, 40], purpose: [40, 1000], per_hour: 1000, access_seconds: 3600, code_seconds: 600,
  idle_days: 182, grace_seconds: 10, page_size: 50, max_page_size: 100, updates: 100,
} as const;

export type ApiAccess = "read" | "write";

/** What an application may do (its OAuth scopes: "read", or "read write"), as the member is asked and the docs say it. */
export const API_ACCESS: Record<ApiAccess, { name: string; what: string; scopes: string[] }> = {
  read: {
    name: "Read",
    what: "See your listings, their questions and your sales (with your buyers' details), and what's happened to them.",
    scopes: ["read"],
  },
  write: {
    name: "Read and write",
    what: "See your listings, their questions and your sales (with your buyers' details), and list, change and take down your listings, answer questions, update your sales and pay for listings from your Tyrebiter balance or monthly invoice.",
    scopes: ["read", "write"],
  },
};

/** An address an application comes back to (api_callback_ok()): https, a name with a dot, an optional port and query,
 *  never a "#" part (RFC 6749 section 3.1.2), 300 characters at most. */
export const API_CALLBACK_RX = /^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(:[0-9]{2,5})?(\/[A-Za-z0-9._~:/@!$&'()*+,;=%-]*)?(\?[A-Za-z0-9._~:/?@!$&'()*+,;=%-]*)?$/;
export const apiCallbackOk = (s: string) => [...s].length <= 300 && API_CALLBACK_RX.test(s);

/** What the application form is: its name, what it does, its website, its contact, what it may do, the addresses it comes
 *  back to (one a line), and whether the API terms are agreed (for a new one, or a change our team checks again). */
export interface ApiAppForm { name: string; purpose: string; website: string; contact: string; access: ApiAccess | ""; callbacks: string; terms: boolean }

/** The refusals, word for word with api_app_save()'s (api_app:…, a passthrough: the first letter a capital, a full stop). */
export const API_APP_ERRORS = {
  business: "Only business members can register an application: switch to a business membership on My Tyrebiter first.",
  name: "Its name is 2 to 40 characters.",
  nameWords: "Its name can't say Tyrebiter or use < or >.",
  purpose: "Say what it does and who uses it in 40 to 1,000 characters.",
  website: "Its website is an address starting https://.",
  contact: "The contact is an email address.",
  access: "Choose what it does: reads your listings, or lists and manages them too.",
  callbacksMissing: "Add the addresses it comes back to after a member allows it.",
  callbacks: "Add 1 to 5 addresses it comes back to.",
  callback: "Each address it comes back to starts https:// and has no # part.",
  apps: "A business can have 5 applications: delete one first.",
  terms: "Agree to the API terms.",
  notFound: "We couldn't find that application.",
  suspended: "That application is suspended: contact us about it.",
  grantNotFound: "We couldn't find that application on your account.",
};

/** Its name as kept: every run of spaces one space, none at either end (as api_app_save() keeps it). */
export const apiAppName = (s: string) => s.replace(/\s+/g, " ").replace(/^ +| +$/g, "");
/** The addresses it comes back to: one a line, each once, in order. */
export const apiCallbacks = (s: string) => [...new Set(s.split(/\r?\n/).map((x) => x.replace(/^ +| +$/g, "")).filter((x) => x.length > 0))];

/** What's wrong with the form, as api_app_save() would say it, or null (checked here first, the database decides). */
export function apiAppProblem(f: ApiAppForm, needTerms: boolean): string | null {
  const len = (s: string) => [...s].length;
  const name = apiAppName(f.name);
  if (len(name) < API_LIMITS.name[0] || len(name) > API_LIMITS.name[1]) return API_APP_ERRORS.name;
  if (/[<>]/.test(name) || /tyre ?biter/i.test(name)) return API_APP_ERRORS.nameWords;
  const purpose = f.purpose.replace(/^ +| +$/g, "");
  if (len(purpose) < API_LIMITS.purpose[0] || len(purpose) > API_LIMITS.purpose[1]) return API_APP_ERRORS.purpose;
  if (!serviceLinkOk(f.website.replace(/^ +| +$/g, ""))) return API_APP_ERRORS.website;
  const contact = f.contact.replace(/^ +| +$/g, "").toLowerCase();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(contact) || len(contact) > 254) return API_APP_ERRORS.contact;
  if (f.access !== "read" && f.access !== "write") return API_APP_ERRORS.access;
  const callbacks = apiCallbacks(f.callbacks);
  if (callbacks.length < 1 || callbacks.length > API_LIMITS.callbacks) return API_APP_ERRORS.callbacks;
  if (!callbacks.every(apiCallbackOk)) return API_APP_ERRORS.callback;
  if (needTerms && !f.terms) return API_APP_ERRORS.terms;
  return null;
}

/** The declarations a member agrees to for the listings an application makes, as they tick them listing by hand. */
export const API_ACKS = MARKET_SELLER_ACKS;

/** Where an application is up to, as its business and our team see it. */
export const API_APP_STATUS: Record<string, string> = {
  waiting: "Waiting for our team", changed: "Changed: waiting for our team", approved: "Approved", declined: "Not approved", suspended: "Suspended",
};
export const apiAppStatus = (status: string, approved: boolean) => API_APP_STATUS[status === "waiting" && approved ? "changed" : status] ?? status;

/** An application as its business sees it (api_app_doc(): never its secret, only its last four characters). */
export interface ApiApp {
  id: number; name: string; purpose: string; website: string; contact: string; callbacks: string[]; access: ApiAccess; scopes: string[];
  client_id: string; secret_hint: string; terms: string | null; status: "waiting" | "approved" | "declined" | "suspended"; approved: boolean;
  asked_at: string; decided_at: string | null; note: string | null; made_at: string; changed_at: string | null; members: number; used_at: string | null;
}

/** An application the member has allowed (my_api()'s grants). */
export interface ApiGrant { id: number; app: string; business: string | null; website: string; access: ApiAccess; granted_at: string; used_at: string | null; working: boolean; mine: boolean }

/** GET /api/account/api: their business's applications and those they've allowed; a new one's (or a new) secret once, as made. */
export interface MyApi {
  business: boolean; can_register: boolean; limits: typeof API_LIMITS; apps: ApiApp[]; grants: ApiGrant[]; terms: string;
  made?: { id: number; client_id: string; secret: string };
}

/** What the page that asks a member shows (GET /api/oauth/authorise: api_authorise_view(), with the seller terms' version
 *  and where "Don't allow" goes), or why it can't. */
export interface OAuthView {
  app: { name: string; business: string | null; purpose: string; website: string; approved: boolean; mine: boolean };
  access: ApiAccess; scopes: string[]; can: boolean; why: string | null; allowed: { access: ApiAccess; at: string } | null; terms: string; deny: string;
}

/** The form as an application is: what the page starts with to change it. */
export const apiAppForm = (a: ApiApp | null): ApiAppForm => ({
  name: a?.name ?? "", purpose: a?.purpose ?? "", website: a?.website ?? "", contact: a?.contact ?? "", access: a?.access ?? "",
  callbacks: (a?.callbacks ?? []).join("\n"), terms: false,
});

/** A change our team checks again (as api_app_save() decides it): one we declined, or its name, what it does, its website
 *  or what it needs. */
export const apiAppReview = (a: ApiApp, f: ApiAppForm) =>
  a.status === "declined" || apiAppName(f.name) !== a.name || f.purpose.replace(/^ +| +$/g, "") !== a.purpose || f.website.replace(/^ +| +$/g, "") !== a.website || f.access !== a.access;

/** The member's page: My Tyrebiter's "API applications" (/account/api). */
export const API_PAGE = {
  title: API_MENU,
  lede: "Software you've let use your account, and the applications your business has registered with our API.",
  allowedTitle: "Applications you've allowed",
  allowedNone: "You haven't allowed any applications.",
  allowedOn: (day: string) => `Allowed ${day}`,
  usedOn: (day: string) => `last used ${day}`,
  notUsed: "not used yet",
  notWorking: "It can't use your account at the moment.",
  stop: "Stop it",
  stopAsk: (name: string) => `Stop ${name}? It can't use your account any more, straight away.`,
  stopYes: "Yes, stop it",
  keep: "Keep it",
  stopped: (name: string) => `${name} can't use your account any more.`,
  stopsWhen: "An application also stops when you change your password, when it hasn't been used for six months, and when you're no longer a business member.",
  yoursTitle: "Your API applications",
  yoursLede: "Register software your business builds or uses, so it can list and manage listings on Tyrebiter: yours, or those of the businesses that allow it. Our team checks each application within two business days; until it's approved, only your business can allow it, so you can build and test it.",
  personal: "Only business members can register applications: our API is for businesses to manage their own listings.",
  switchLink: "Switch to a business membership",
  register: "Register an application",
  limit: "Your business has 5 applications: delete one to register another.",
  docs: "How the API works",
  terms: "The API terms",
  fields: {
    name: ["Its name", "What members see when it asks them, 2 to 40 characters."],
    purpose: ["What it does", "Who uses it and what it does with Tyrebiter, 40 to 1,000 characters. Our team approves it for this, and it's what members read before they allow it."],
    website: ["Its website", "Starting https://."],
    contact: ["Contact email", "Where we write to you about it. A shared inbox is best."],
    access: ["What it needs", ""],
    callbacks: ["Addresses it comes back to", "Where we send members after they allow it or say no: one a line, up to 5, each starting https://."],
  } as Record<keyof Omit<ApiAppForm, "terms">, [label: string, hint: string]>,
  agree: "I agree to the API terms for this application.",
  agreeAgain: "A change to its name, what it does, its website or what it needs goes back to our team, under the API terms.",
  save: "Register it",
  saveChanges: "Save changes",
  cancel: "Cancel",
  edit: "Change it",
  clientId: "Client ID",
  secret: "Client secret",
  secretHint: (hint: string) => `Ends in ${hint}`,
  secretShown: "Here's its client secret. Copy it now: we won't show it again. Keep it on your server, never in an app on a phone or in a web page.",
  copy: "Copy",
  copied: "Copied",
  newSecret: "Make a new secret",
  newSecretAsk: "Make a new secret? The old one stops working straight away (tokens it already got keep working until they run out).",
  newSecretYes: "Yes, make a new one",
  delete: "Delete it",
  deleteAsk: (name: string) => `Delete ${name}? Every member who allowed it loses access straight away. This can't be undone.`,
  deleteYes: "Yes, delete it",
  members: (n: number) => (n === 1 ? "1 member has allowed it" : `${n} members have allowed it`),
  ourNote: (note: string) => `Our team: ${note}`,
  waitingNote: "Only your business can allow it until our team approves it.",
  changedNote: "Members who allowed it keep it; nobody new can allow it until our team checks the change.",
  callbacksTitle: "Comes back to",
  saved: "Saved.",
  registered: "Registered. Our team will check it within two business days.",
  deleted: (name: string) => `${name} is deleted.`,
  done: "I've copied them",
  loading: "Loading…",
  failed: "We couldn't load your API applications.",
  again: "Try again",
};

/** The page that asks a member (/oauth/authorise): its words, why it can't, and what's wrong with the link. */
export const OAUTH_PAGE = {
  title: "Allow an application",
  heading: (name: string) => `Allow ${name} to use your Tyrebiter account?`,
  by: (business: string | null) => (business ? `By ${business}` : "By a business on Tyrebiter"),
  purposeTitle: "What it does, as its business told us",
  willTitle: "It will be able to",
  never: "It never sees your password, and it can't bid, buy, or take money out of your balance.",
  termsTitle: "The listings it makes are yours",
  terms: (version: string) => `By allowing it, you agree to the seller terms (${version}) for each listing it makes, as you would listing by hand, and you agree to each of these for each listing:`,
  sellerTerms: "Read the seller terms",
  agree: "I agree to the seller terms and these, for the listings it makes.",
  agreeFirst: "Tick the box to agree to the seller terms for the listings it makes.",
  allowedBefore: (day: string) => `You allowed it on ${day}. Allowing it again replaces that.`,
  notApprovedYet: "Our team hasn't approved it yet: only its own business can allow it, to build and test it.",
  stopLine: "You can stop it any time on API applications in My Tyrebiter.",
  allow: "Allow",
  deny: "Don't allow",
  going: (name: string) => `Taking you back to ${name}…`,
  goingBack: "Taking you back to the application…",
  loading: "Loading…",
  again: "Try again",
  website: "Its website",
  why: {
    suspended: "Your account is suspended, so it can't allow applications.",
    personal: "Only business members can allow applications: they're for businesses to manage their own listings.",
    not_approved: "Our team hasn't approved this application yet, so only its own business can allow it.",
    unavailable: "This application can't be used at the moment.",
    login: "Log in to allow it.",
  } as Record<string, string>,
  switchLink: "Switch to a business membership",
  back: "Back to the application",
  // a link that's wrong: never sent back anywhere (RFC 6749 section 4.1.2.1)
  bad: {
    bad_client: "We don't know that application. Go back and try again, or ask whoever sent you here.",
    bad_redirect: "That application didn't say where to come back to properly, so we've stopped here. Ask whoever sent you here.",
    bad_request: "That link is missing something we need. Go back to the application and start again.",
  } as Record<string, string>,
  failed: "That didn't work. Try again.",
};

/** What the API says (shared.json "publicApi"; {field}, {n} and {name} are filled in). The token's errors are OAuth 2.0's. */
export const API_WORDS = {
  oauth: {
    invalid_request: "Send grant_type with what it needs, as a form: a code, its redirect_uri and code_verifier, or a refresh_token; and your client ID and secret.",
    unsupported_grant_type: "Use grant_type=authorization_code or grant_type=refresh_token.",
    invalid_client: "That client ID and secret aren't an application of ours (or it's been deleted, or has a new secret).",
    invalid_grant: "That code or refresh token isn't one we gave this application, or it's been used, run out or stopped. Send the member to allow it again.",
    invalid_scope: "Ask for read, or read and write, as the application may.",
    unauthorized_client: "This application can't be allowed at the moment.",
    access_denied: "The member didn't allow it.",
    slow_down: "Too many token requests. Keep each access token for its hour, and trade the refresh token only when it runs out.",
    // what the member's page refuses in the API's own words (api_oauth:…)
    login: "Log in to allow it.",
    suspended: "Your account is suspended, so it can't allow applications.",
    personal: "Only business members can allow applications.",
    not_approved: "Our team hasn't approved this application yet, so only its own business can allow it.",
    unavailable: "This application can't be used at the moment.",
    terms: "Tick the box to agree to the seller terms for the listings it makes.",
    challenge: "That link is missing something we need. Go back to the application and start again.",
    bad_client: "We don't know that application.",
    bad_redirect: "That application didn't say where to come back to properly.",
  } as Record<string, string>,
  noToken: "Send the member's access token: Authorization: Bearer <token>.",
  badToken: "That access token isn't one of ours, or it's run out or been stopped. Trade the refresh token for a new one.",
  scope: "The member let this application read only. Send them to allow it to write.",
  limited: "That's {n} calls this hour for this member through this application. Wait for the next hour.",
  badStatus: "Ask for selling, drafts, sold, unsold, withdrawn or all.",
  badPage: "page and page_size are whole numbers from 1 (page_size up to {n}).",
  badSince: "since is a time, as an ISO 8601 date and time.",
  badAfter: "after is the next value an earlier answer gave you.",
  badBody: "Send a JSON object.",
  badListing: "Send listing: a JSON object of the listing's fields.",
  badField: "{field} isn't one of a listing's fields. GET /api/v1/catalogue lists them.",
  badValue: "{field} is text, a number, true or false{list}.",
  notFound: "We couldn't find that listing in the member's account.",
  noSale: "We couldn't find that sale in the member's account.",
  noProblem: "There's nothing open to withdraw on that sale.",
  noQuestion: "We couldn't find that question.",
  noTemplate: "We couldn't find that shipping template.",
  noPhoto: "Send the photo as form data: photo.",
  notDraft: "Only a draft can be listed this way. Promote a live listing instead.",
  notLive: "Only a live listing can be promoted.",
  terms: "The seller terms have changed since the member allowed this application. Send them to allow it again before it lists.",
  readOnly: "The member let this application read only. Send them to allow it to write.",
  badPay: "pay is balance or account.",
  due: "Listing it costs {due}, and there isn't enough on the member's balance. They can top up, or use their monthly invoice.",
  unknown: "Unknown request.",
};

/** The fields a listing takes and gives (POST and PUT /api/v1/listings' "listing"), as List an item's form: its own words
 *  are the catalogue's (GET /api/v1/catalogue). [key, type, what]. */
export const API_FIELDS: [key: string, type: string, what: string][] = [
  ["category", "text", "Its category's key (the catalogue's categories)."],
  ["kind", "text", "What kind it is, in its category (the catalogue's kinds)."],
  ["title", "text", "5 to 80 characters, no contact details."],
  ["subtitle", "text", "Up to 50 characters, shown with a subtitle extra."],
  ["description", "text", "What it is, its condition and its faults, 20 to 6,000 characters."],
  ["condition", "text", "new or used for parts and gear, and new, demo or used for anything else: new has never been registered or used, and demo is your business's own demonstrator."],
  ["make", "text", "Its make, as the catalogue names it. A car or motorbike part's is the make it suits; other parts' and gear's is their brand."],
  ["model", "text", "Its model, or the model a car or motorbike part suits."],
  ["variant", "text", "Its variant or badge, or motorbike gear's size."],
  ["year", "number", "Its year of manufacture."],
  ["odometer", "number", "Kilometres."],
  ["hours", "number", "Engine hours (boats, machinery)."],
  ["transmission", "text", "Its gearbox (the catalogue's choices)."],
  ["fuel", "text", "Its fuel (the catalogue's choices)."],
  ["colour", "text", "Its colour."],
  ["engine_cc", "number", "Engine size in cc."],
  ["gvm_kg", "number", "Gross vehicle mass in kg."],
  ["berths", "number", "Berths (caravans, motorhomes)."],
  ["length_m", "number", "Length in metres (boats, caravans)."],
  ["lams", "text", "yes or no: approved for learner motorcyclists."],
  ["registration", "text", "registered or unregistered."],
  ["rego_plate", "text", "Its number plate, when registered: a registered vehicle needs it, for its background check."],
  ["rego_state", "text", "The state it's registered in, when that isn't the state it's in."],
  ["rego_expiry", "date", "When its registration runs out (YYYY-MM-DD)."],
  ["vin", "text", "Its VIN (17 letters and numbers), or an older or imported vehicle's chassis number: one that isn't registered needs it, for its background check."],
  ["suburb", "text", "Where it is."],
  ["state", "text", "Its state or territory (QLD, NSW, VIC, TAS, SA, WA, NT, ACT)."],
  ["postcode", "text", "Its postcode."],
  ["sale", "text", "How it sells: auction, classified (an asking price) or buynow (Buy Now only, for parts and gear)."],
  ["start_price", "number", "An auction's starting price, whole dollars."],
  ["reserve", "number", "An auction's reserve (only the seller sees it), whole dollars."],
  ["buy_now", "number", "A Buy Now price, whole dollars (an auction's, or a Buy Now only listing's)."],
  ["quantity", "number", "Buy Now only: how many, 1 to 1,000."],
  ["asking_price", "number", "An asking price, whole dollars, with any GST in it."],
  ["price_type", "text", "How an asking price shows, with a dealer package: asking (the full price), plus_gst (a truck, bus or trailer: give price_before_gst, and the full price shows beside it) or poa (price on application, for a new truck, bus, trailer or boat: give condition new, and no price)."],
  ["price_before_gst", "number", "With price_type plus_gst: the price before GST, whole dollars."],
  ["near_offer", "boolean", "An asking price: or near offer."],
  ["show_phone", "boolean", "An asking price: show their checked mobile to logged-in members."],
  ["run_days", "number", "An auction's days, 2 to 30 (set when it's listed)."],
  ["end_hour", "number", "The hour it closes, 0 to 23, on its state's clock (set when it's listed)."],
  ["pickup", "text", "allowed, must or none."],
  ["shipping", "list", "Up to 10 shipping costs: each { label, cost }."],
  ["ship_free", "boolean", "Free shipping Australia-wide."],
  ["ship_arrange", "boolean", "Shipping arranged after the sale."],
  ["ship_per", "text", "item or order: a Buy Now only listing's shipping, each item's or the order's."],
  ["pay_methods", "list", "How the buyer pays: bank, payid, cash, other."],
  ["pay_note", "text", "With other: how."],
];

/** The API's methods, for the developer reference: [method, path, access ("none": no token), what]. Held to the API's
 *  own routes by unit publicapi. */
export const API_ENDPOINTS: [method: string, path: string, access: "none" | ApiAccess, what: string][] = [
  ["GET", "/api/v1/catalogue", "none", "The categories, their kinds and how each sells, a listing's fields and their choices, and the packages and extras."],
  ["GET", "/api/v1/me", "read", "The member: their member name, business, balance, and whether they can list now."],
  ["GET", "/api/v1/listings", "read", "Their listings, newest first: ?status=selling, drafts, sold, unsold, withdrawn or all; &page=, &page_size=."],
  ["GET", "/api/v1/listings/{id}", "read", "One of their listings: its numbers, photos and sales, and its fields as you'd send them."],
  ["POST", "/api/v1/listings/validate", "write", "Check a listing's fields, saving nothing."],
  ["POST", "/api/v1/listings", "write", "A new draft from its fields: an auction, an asking price, or Buy Now only for parts and gear."],
  ["PUT", "/api/v1/listings/{id}", "write", "Change a draft, or a live listing until its first bid: only the fields you send change."],
  ["DELETE", "/api/v1/listings/{id}", "write", "Delete a draft that isn't paid for."],
  ["POST", "/api/v1/listings/{id}/photos", "write", "Add a photo (form data: photo): JPEG, PNG or WebP, 8 MB at most, stripped of everything but the picture."],
  ["PUT", "/api/v1/listings/{id}/photos", "write", "Put its photos in order (order: their ids, the cover first)."],
  ["DELETE", "/api/v1/listings/{id}/photos/{photo}", "write", "Remove a photo."],
  ["PUT", "/api/v1/listings/{id}/video", "write", "Its YouTube video (video: its link or id; empty takes it off)."],
  ["GET", "/api/v1/listings/{id}/fees", "read", "What a package costs it (?package=, &extras=): the price, what's paid, what's due, and what the member can pay with."],
  ["POST", "/api/v1/listings/{id}/list", "write", "List a draft: its package and extras, how long it runs and when it closes, paid from the balance or the monthly invoice."],
  ["POST", "/api/v1/listings/{id}/promote", "write", "Promote a live listing: a bigger package or more extras, paid the same way."],
  ["PUT", "/api/v1/listings/{id}/reserve", "write", "Lower an auction's reserve, or take it off (reserve: null)."],
  ["POST", "/api/v1/listings/{id}/decide", "write", "Accept or decline a bid below the reserve, or an offer (action, offer_id)."],
  ["POST", "/api/v1/listings/{id}/sale-price", "write", "A store's sale price on its asking-price listing (price, days)."],
  ["DELETE", "/api/v1/listings/{id}/sale-price", "write", "End that sale."],
  ["POST", "/api/v1/listings/{id}/withdraw", "write", "Take it down (reason: sold or not_selling): an asking price any time, an auction before its first bid."],
  ["POST", "/api/v1/listings/{id}/relist", "write", "List an unsold one again: a new draft."],
  ["GET", "/api/v1/listings/{id}/fixed-offer", "read", "Whether it can have a Fixed Price Offer, to whom, and the one sent."],
  ["POST", "/api/v1/listings/{id}/fixed-offer", "write", "Send a Fixed Price Offer (price, days, quantity, bidders, watchers); check: true says what they'd get, sending nothing."],
  ["DELETE", "/api/v1/listings/{id}/fixed-offer", "write", "Withdraw it."],
  ["GET", "/api/v1/questions", "read", "Questions on their listings waiting for an answer, and those answered in the last 30 days."],
  ["POST", "/api/v1/questions/{id}/answer", "write", "Answer one (answer), for everyone to see."],
  ["GET", "/api/v1/sales", "read", "Their sales, newest first (?since=: changed since then), each with its buyer's details, payment and delivery."],
  ["POST", "/api/v1/sales/{id}/paid", "write", "The buyer's payment is in their account."],
  ["POST", "/api/v1/sales/{id}/sent", "write", "It's sent (courier, number: its tracking, if it has one)."],
  ["POST", "/api/v1/sales/{id}/shipping", "write", "The shipping cost, for shipping arranged after the sale (amount, note)."],
  ["POST", "/api/v1/sales/{id}/refunded", "write", "A cancelled sale's refund is sent back."],
  ["POST", "/api/v1/sales/{id}/problem", "write", "The sale has fallen through (reason: no_contact, no_pay, pulled_out, agreed or other; note): we ask the buyer to confirm, as on My listings."],
  ["POST", "/api/v1/sales/{id}/problem/withdraw", "write", "It's going ahead after all: what you told us is withdrawn, and the buyer's told the sale stands."],
  ["POST", "/api/v1/sales/{id}/feedback", "write", "Feedback for the buyer (rating: positive, neutral or negative; comment)."],
  ["GET", "/api/v1/shipping-templates", "read", "Their shipping templates."],
  ["POST", "/api/v1/shipping-templates", "write", "A new shipping template, or a change to one (template, with its id to change it)."],
  ["DELETE", "/api/v1/shipping-templates/{id}", "write", "Delete one: its listings keep their shipping."],
  ["POST", "/api/v1/shipping-templates/{id}/apply", "write", "Put listings on it (listings: their ids)."],
  ["GET", "/api/v1/updates", "read", "What's happened to their listings and sales, oldest first, after the last one you have (?after=)."],
];

/** The API's errors: [code, status, what]. A method's own refusal comes in the member's words as error. */
export const API_ERRORS: [code: string, status: number, what: string][] = [
  ["bad_request", 400, "Something about the request or the listing isn't right: error says what, in the words the website uses."],
  ["invalid_token", 401, "No access token, or one that's run out or been stopped: trade the refresh token, or send the member to allow it again."],
  ["payment_required", 402, "Listing or a change costs more than the member's balance can pay: due says how much."],
  ["insufficient_scope", 403, "The member let it read only."],
  ["forbidden", 403, "The member can't do that (their account, or a rule of the listing): error says why."],
  ["not_found", 404, "It isn't the member's, or there's no such thing."],
  ["conflict", 409, "It can't be done as things stand (the seller terms have changed, say)."],
  ["rate_limited", 429, "1,000 calls this hour for this member through this application: wait until the next hour (Retry-After)."],
];

/** The developer reference's words for the API (the new website's /developers/api). */
export const API_DOCS = {
  title: "The Tyrebiter API",
  description: "Tyrebiter's API for businesses and their software: list auctions, asking prices and Buy Now parts, manage photos, questions and sales, and get updates.",
  lede: "For businesses on Tyrebiter, and the software they choose, to list and manage their own listings and get updates on them.",
  forWhom: [
    "It's for a business member's own listings: listing them (auctions, asking prices, and Buy Now only for parts and gear), changing and taking them down, their photos, questions, sales and shipping templates.",
    "It isn't for buyer tools (bidding, buying, watching or price monitoring), copying listings, comparing prices, or anything a member hasn't allowed. Bidding and buying happen on Tyrebiter itself.",
  ],
  registerTitle: "Register your application",
  register: [
    "Your business registers it on API applications in My Tyrebiter: its name, what it does and who uses it, its website, a contact email, and the addresses it comes back to. You agree to the API terms.",
    "You get a client ID straight away, and a client secret shown once. Keep the secret on your server: never in an app on a phone or in a web page.",
    "Our team checks each application within two business days. Until it's approved, only your business can allow it, so you can build and test it on your own listings. A change to its name, what it does, its website or what it needs is checked again.",
  ],
  allowTitle: "Members allow it",
  allow: [
    "Send the member to our page with OAuth 2.0's authorisation code and PKCE (RFC 6749, RFC 7636). They log in, see what it does and what it can do, and say yes or no. Only business members can allow an application.",
    "We send them back to the address you named, with code and state (or error=access_denied). Trade the code within ten minutes, with the code_verifier, for an access token that lasts an hour and a refresh token.",
    "Each time it runs out, trade the refresh token for a new pair: each refresh token works once. One used twice, after a few seconds' grace, stops every token from that allowance, and the member allows it again. Access unused for six months stops too, and so does all of it when the member changes their password or stops it on My Tyrebiter.",
  ],
  authoriseTitle: "Asking a member",
  authoriseParams: [
    ["response_type", "code"],
    ["client_id", "Your client ID."],
    ["redirect_uri", "One of the addresses it comes back to, exactly as you registered it."],
    ["scope", "read, or read write (what it asks for: at most what it's registered for)."],
    ["state", "Anything you like, sent back as it is: check it, to know the answer's yours."],
    ["code_challenge", "BASE64URL(SHA-256(code_verifier)), 43 characters."],
    ["code_challenge_method", "S256"],
  ] as [string, string][],
  tokenTitle: "Tokens",
  token: "POST a form to the token endpoint, with your client ID and secret by HTTP Basic (or as client_id and client_secret): grant_type=authorization_code with code, redirect_uri and code_verifier; or grant_type=refresh_token with refresh_token (and scope, to ask for less). Give a token back at the revoke endpoint (RFC 7009): a refresh token takes the member's access through it with it.",
  callingTitle: "Calling the API",
  calling: [
    "Send the access token as Authorization: Bearer <token>, over HTTPS. Bodies are JSON (a photo is form data). Answers are JSON, never kept by anyone's cache.",
    "Each member can make 1,000 calls an hour through each application, counted in each hour of the clock: X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset say where it's up to. The catalogue needs no token and isn't counted. Each method also keeps the website's own limits.",
    "An application calls as the member: a listing it makes goes through every check one made by hand does, and listing fees come from the member's balance or monthly invoice, as they choose.",
  ],
  methodsTitle: "Methods",
  fieldsTitle: "A listing's fields",
  fieldsLede: "As List an item's form: send the ones it needs. PUT sends only what changes. GET /api/v1/listings/{id} gives them back as form.",
  errorsTitle: "Errors",
  errorsLede: "Each error is { error, code }: error in words you can show the member.",
  exampleTitle: "An example",
  rulesTitle: "The rules",
  rules: "Your application uses the API only for what it said it's for and what our team approved, and follows the API terms: never asks a member for their password, keeps the secret and their details safe, and deletes what it no longer needs. We can suspend an application that doesn't.",
  termsLink: "Read the API terms",
  registerLink: "Register an application",
  tokenEndpoint: "Token endpoint",
  revokeEndpoint: "Revoke endpoint",
  authoriseEndpoint: "Where to send the member",
  parameter: "Parameter",
  value: "What to send",
  method: "Method",
  path: "Path",
  needs: "Needs",
  what: "What it does",
  field: "Field",
  type: "Type",
  code: "Code",
  status: "Status",
  noToken: "No token",
  dealerSoftware: "Connecting dealer software to one business's stock and leads? That's the dealer software API, which the business connects on its dealer dashboard.",
  dealerSoftwareLink: "The dealer software API",
};

/** Examples for the reference, with the site's own address: PKCE, asking the member, a token, a draft, listing it. */
export function apiExamples(origin: string): { title: string; code: string }[] {
  return [
    {
      title: "Ask the member (make a code_verifier and its challenge first)",
      code: `code_verifier=$(openssl rand -base64 48 | tr -d '=+/' | cut -c1-64)
code_challenge=$(printf %s "$code_verifier" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')
open "${origin}/oauth/authorise?response_type=code&client_id=$CLIENT_ID&redirect_uri=https%3A%2F%2Fyour.example%2Fback&scope=read%20write&state=…&code_challenge=$code_challenge&code_challenge_method=S256"`,
    },
    {
      title: "Trade the code for tokens",
      code: `curl -u "$CLIENT_ID:$CLIENT_SECRET" ${origin}/api/oauth/token \\
  -d grant_type=authorization_code -d code=… -d redirect_uri=https://your.example/back -d code_verifier=$code_verifier`,
    },
    {
      title: "A draft auction, a photo, then list it",
      code: `curl ${origin}/api/v1/listings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"listing": {
  "category": "car-parts", "kind": "accessories", "title": "Hilux bull bar, black", "condition": "used",
  "description": "Steel bull bar off a 2019 Hilux, black powder coat, light scratches on the left wing.",
  "suburb": "Eagle Farm", "state": "QLD", "postcode": "4009",
  "sale": "auction", "start_price": 150, "buy_now": 400, "pickup": "allowed", "pay_methods": ["bank"]}}'
curl ${origin}/api/v1/listings/12345/photos -H "Authorization: Bearer $TOKEN" -F photo=@bullbar.jpg
curl ${origin}/api/v1/listings/12345/list -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \\
  -d '{"package": "basic", "run_days": 7, "end_hour": 19, "pay": "balance", "address": "12 Lavarack Ave, Eagle Farm QLD 4009",
       "bank": {"name": "Sam's Spares", "bsb": "064000", "account": "12345678"}}'`,
    },
  ];
}

/** GET /api/v1/catalogue (no token, the reference site's Catalogue methods): the categories with their kinds, how each sells and
 *  the details each asks for; the states, gearboxes, fuels, pick-ups, ways to pay, packages and extras; a listing's
 *  fields; and the API's own access levels and limits. */
export function apiCatalogue() {
  return {
    version: "1",
    categories: DISCOVER_ORDER.map((k) => CATEGORIES.find((c) => c.key === k)!).map((c) => ({
      key: c.key, name: c.label, kinds: c.kinds.map(([key, name]) => ({ key, name })), sale: saleKindsFor(c.key), details: detailFields(c.key),
    })),
    states: Object.entries(STATE_NAMES).map(([key, name]) => ({ key, name })),
    conditions: ["new", "used"],
    transmissions: TRANSMISSIONS.map(([key, name]) => ({ key, name })),
    fuels: FUELS,
    pickups: PICKUP.map(([key, name]) => ({ key, name })),
    pay_methods: PAY_METHODS.map(([key, name]) => ({ key, name })),
    ship_per: ["item", "order"],
    packages: PACKAGE_KEYS.map((key) => ({ key, name: PACKAGES[key].name })),
    extras: EXTRA_KEYS.map((key) => ({ key, name: EXTRAS[key].name })),
    quantity_max: QUANTITY_MAX,
    fields: API_FIELDS.map(([key, type, what]) => ({ key, type, what })),
    access: Object.fromEntries(Object.entries(API_ACCESS).map(([k, v]) => [k, { name: v.name, what: v.what }])),
    limits: API_LIMITS,
  };
}

/** Our team's page (Admin → API applications). */
export const API_APPS_STAFF = {
  title: "API applications",
  lede: "Applications businesses register to use our API: approve each one for what it says it does, or decline it saying why. Approve only a business managing its own listings, or software for businesses doing that. Never buyer tools, price monitoring, scraping or anything else.",
  tabs: [["waiting", "Waiting"], ["approved", "Approved"], ["declined", "Not approved"], ["suspended", "Suspended"], ["", "All"]] as [string, string][],
  none: "Nothing here.",
  open: "Open",
  back: "All applications",
  by: (company: string | null, member: string | null) => [company, member].filter(Boolean).join(" · ") || "A business",
  owner: "Its business",
  purpose: "What it does",
  website: "Website",
  contact: "Contact",
  access: "What it needs",
  callbacks: "Comes back to",
  members: (n: number, writers: number) => `${n === 1 ? "1 member" : `${n} members`} allowed it${writers ? `, ${writers} to write` : ""}`,
  calls: (n: number) => `${n} calls this hour`,
  asked: (day: string) => `Asked ${day}`,
  decided: (day: string, who: string | null) => `Decided ${day}${who ? ` by ${who}` : ""}`,
  note: "Our note",
  changed: "A change to an approved application: members who allowed it keep it meanwhile.",
  approve: "Approve it",
  approveWhy: "How you checked it (the business doesn't see this)",
  decline: "Decline it",
  declineWhy: "Why (the business sees this)",
  suspend: "Suspend it",
  suspendWhy: "Why (the business sees this; every member's access through it stops)",
  reinstate: "Set it going again",
  reinstateWhy: "Why",
  clientId: "Client ID",
  ownerSuspended: "(its account is suspended)",
};
