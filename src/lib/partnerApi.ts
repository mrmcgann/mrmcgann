// The partner API (migration 81; register section 35), the way the reference site's Motors API takes a dealer's stock from its
// software: a business connects its dealer software on the dealer dashboard (a client ID and a secret, for its stock,
// its leads or both), and the software lists, changes and takes down its stock by its stock numbers and collects its
// leads. Everything a stock file does, the API does with the same rules (src/lib/stockFile.ts). These are its limits,
// what it says, the dashboard's Software page and the developer reference (the new website's /developers); the API
// reads them through shared.json "partner" (Words/Partner.cs): never retype them. Pure: no Next, Node or Angular imports.
import { CATEGORIES, STATE_NAMES } from "./vehicles.ts";
import { DISCOVER_ORDER } from "./marketplace.ts";
import { STOCK_COLUMNS, STOCK_LIMITS, STOCK_VALUES, STOCK_WORDS } from "./stockFile.ts";

/** How many connections a business has, how long a token lasts, how many calls a minute, how many on a page. */
export const PARTNER_LIMITS = { connections: 5, tokenSeconds: 3600, perMinute: 300, tokensPerHour: 60, pageSize: 100, maxPageSize: 200, leads: 100, nameChars: 60 };

export type PartnerScope = "stock" | "leads";

/** What a connection can do: its scopes, as the business chooses them and the token says them. */
export const PARTNER_SCOPES: [key: PartnerScope, name: string, what: string][] = [
  ["stock", "Your stock", "List, change and take down your listings by their stock numbers, choose your top picks, and see how each is going."],
  ["leads", "Your leads", "The emails and questions buyers send you: where each is up to, and answering questions."],
];

/** What the API says (shared.json "partner"; {field} and {n} are filled in). The token's errors are OAuth 2.0's. */
export const PARTNER_WORDS = {
  oauth: {
    invalid_request: "Ask for a token with grant_type=client_credentials, sent as a form, with your client ID and secret.",
    unsupported_grant_type: "Only grant_type=client_credentials is supported.",
    invalid_client: "That client ID and secret aren't a connection of ours (or it's been switched off). Ask the business to connect your software again.",
    invalid_scope: "Ask for stock, leads or both, as the connection allows.",
    slow_down: "Too many token requests. Keep each token for its hour, then ask again.",
  },
  noToken: "Send your access token: Authorization: Bearer <token>.",
  badToken: "That access token isn't one of ours, or it's run out. Ask for a new one.",
  scope: {
    stock: "This connection can't use the business's stock. The business can connect your software again with its stock.",
    leads: "This connection can't use the business's leads. The business can connect your software again with its leads.",
  } as Record<string, string>,
  limited: "Too many calls this minute. Wait a moment, then try again.",
  notFound: "There's no listing with that stock number.",
  noLead: "We couldn't find that lead.",
  noQuestion: "We couldn't find that question.",
  badStatus: "Ask for open, ended or all.",
  badPage: "page and page_size are whole numbers from 1 (page_size up to {n}).",
  badAfter: "after is the id of the last lead you have, a whole number.",
  badBody: "Send the listing as a JSON object of its fields.",
  badField: "{field} isn't one of a listing's fields. GET /api/partner/v1/metadata lists them.",
  badValue: "{field} is text, a number, or true or false.",
  badPhotos: "photos is a list of https:// web addresses, in order, {n} at most.",
  badRef: "The stock number in the address is up to {n} characters.",
  refMismatch: "The stock number in the body isn't the one in the address.",
  badLead: "Send status (new, contacted, sold or lost), note, or both.",
  badAnswer: "Send the answer as text.",
  running: "A stock file is being brought in for the business. Try again in a minute.",
  // top picks (migration 108), chosen by the software as the dealer dashboard chooses them
  badPicks: "Send top_picks: a list of up to {n} of the business's live listings, in order, each by its stock number (text) or its listing number (a whole number).",
  noPickRef: "Stock number {ref} isn't one of the business's live listings.",
  noPickId: "Listing {id} isn't one of the business's live listings.",
  full: STOCK_WORDS.full,
  unknown: "Unknown request.",
};

/** The error codes the API answers with (each with its words in `error`), by HTTP status. */
export const PARTNER_ERRORS: [code: string, status: number, what: string][] = [
  ["invalid_request", 400, "A token asked for the wrong way (OAuth 2.0)."],
  ["unsupported_grant_type", 400, "A token asked for with a grant type other than client_credentials."],
  ["invalid_client", 401, "A client ID and secret that aren't a connection (or one that's been switched off)."],
  ["invalid_scope", 400, "A token asked for with more than the connection can do."],
  ["invalid_token", 401, "No token, or one that's run out or isn't ours: ask for a new one."],
  ["insufficient_scope", 403, "The connection can't do that (stock or leads)."],
  ["not_ready", 403, "The business can't list yet (`reason` says why: not_live, gst, acks, not_authenticated, suspended or in_debt)."],
  ["bad_request", 400, "Something in the request isn't right: `error` says what."],
  ["not_found", 404, "No listing with that stock number, or no such lead or question."],
  ["problem", 422, "The listing (or answer) can't go as it is: `error` says why, in the words List an item uses."],
  ["full", 409, "No room left in the business's dealer package for another listing (parts and gear need none)."],
  ["running", 409, "A stock file is being brought in for the business: try again in a minute."],
  ["rate_limited", 429, "Too many calls this minute (or token requests this hour): wait for `Retry-After`."],
];

/** Each listing field the API takes, from the stock file's own columns (a PUT's body is these, by their keys), each said
 *  of one listing rather than a file's row. */
export function partnerFields(): { key: string; head: string; what: string; example: string; need: boolean }[] {
  const one = (what: string) => what.replace(/\beach row\b/g, "a listing").replace(/\bA row\b/g, "A listing");
  return STOCK_COLUMNS.filter((c) => c.key !== "stock_ref" && c.key !== "status")
    .map((c) => ({ key: c.key, head: c.head, what: c.key === "photos" ? PARTNER_PHOTOS : c.key === "video" ? PARTNER_VIDEO : one(c.what),
      example: c.key === "photos" ? "" : c.example, need: !!c.need }));
}

const PARTNER_PHOTOS = `A list of its photos' web addresses (https://), in order, up to ${STOCK_LIMITS.photos}. Leave it out to keep the photos it has.`;

/** A listing's video (migration 126): as a stock file's, but sent empty to take it off. */
const PARTNER_VIDEO = "Its YouTube video: the link from YouTube's Share button, or the video's key (the 11 characters after v= in its address). It's one of its photos and videos, so when there isn't room beside them it takes the place of the last photo. Leave it out to keep the video it has, or send it empty to take off one your software put on (one added on Tyrebiter stays).";

/** What the API reads a listing's fields as: its fields, the categories it lists (parts and gear too, Buy Now
 *  only: migration 91) and their kinds, the fuels, transmissions and states, by the words dealer software uses. GET
 *  /api/partner/v1/metadata. */
export function partnerMetadata() {
  return {
    fields: partnerFields(),
    categories: DISCOVER_ORDER.map((k) => CATEGORIES.find((c) => c.key === k)!)
      .map((c) => ({ key: c.key, name: c.label, kinds: c.kinds.map(([key, name]) => ({ key, name })) })),
    fuels: Object.entries(STOCK_VALUES.fuels).map(([key, names]) => ({ key, names })),
    transmissions: Object.entries(STOCK_VALUES.transmissions).map(([key, names]) => ({ key, names })),
    states: Object.entries(STATE_NAMES).map(([key, name]) => ({ key, name })),
    yes: STOCK_VALUES.yes,
    no: STOCK_VALUES.no,
    limits: { photos: STOCK_LIMITS.photos, stockNumber: STOCK_LIMITS.refChars, pageSize: PARTNER_LIMITS.maxPageSize, perMinute: PARTNER_LIMITS.perMinute },
  };
}

/** The API's calls: method, path, the scope it needs (none: any token; "public": no token), what it does. */
export const PARTNER_ENDPOINTS: [method: string, path: string, scope: "" | "public" | PartnerScope, what: string][] = [
  ["POST", "/api/partner/token", "public", "Trade your client ID and secret for an access token, good for an hour."],
  ["GET", "/api/partner/v1/account", "", "The business, its dealer package (how many listings it covers, and how many are up) and whether it can list now."],
  ["GET", "/api/partner/v1/stock?status=open&page=1&page_size=100", "stock", "Its listings with stock numbers, newest first: open (for sale, waiting for photos or left as drafts), ended (the last 90 days) or all."],
  ["GET", "/api/partner/v1/stock/{stock_number}", "stock", "One listing: where it's up to, what it is, its price, its photos and video, and its numbers."],
  ["PUT", "/api/partner/v1/stock/{stock_number}", "stock", "List it (201) or change its listing (200), from its fields. Fields you leave out stay as they are."],
  ["DELETE", "/api/partner/v1/stock/{stock_number}?sold=true", "stock", "Take its listing down: sold, or (without sold=true) no longer for sale. The result is sold or down."],
  ["GET", "/api/partner/v1/top-picks", "stock", "Its top picks: up to 10 of its live listings, which its store's page shows first, in its order."],
  ["PUT", "/api/partner/v1/top-picks", "stock", "Choose its top picks, in order, by their stock numbers (or listing numbers). An empty list takes them all away."],
  ["GET", "/api/partner/v1/leads?after={id}", "leads", "Leads after the last one you have, oldest first, 100 at a time, with the id to ask after next."],
  ["POST", "/api/partner/v1/leads/{id}", "leads", "Mark where a lead is up to (new, contacted, sold or lost), or keep a note on it."],
  ["GET", "/api/partner/v1/questions", "leads", "Questions on its listings: those waiting for an answer, and those answered in the last 30 days."],
  ["POST", "/api/partner/v1/questions/{id}/answer", "leads", "Answer a question, on the listing for everyone to see."],
  ["GET", "/api/partner/v1/metadata", "public", "The fields, categories and kinds, fuels, transmissions and states, as the API reads them."],
];

/** What each listing's status says. */
export const PARTNER_STATUS: [status: string, what: string][] = [
  ["live", "For sale on Tyrebiter."],
  ["waiting", "Waiting for its photos to come in: it goes live once they have."],
  ["draft", "Left as a draft: `problem` says why (a check it didn't pass)."],
  ["sold", "Marked sold."],
  ["ended", "Taken down: `ended_by` says by whom or why (business, software, file, stock: a quantity of 0, package or staff)."],
  ["deleted", "Taken down before it was ever listed."],
];

/** The dealer dashboard's Software page (the new website's /dealer/software). */
export const SOFTWARE_PAGE = {
  title: "Connected software",
  menu: "Software",
  lede: "Connect your dealer software to list, change and take down your stock on Tyrebiter by its stock numbers, choose your top picks, and collect the leads buyers send you. Each connection gets its own client ID and secret.",
  connectTitle: "Connect software",
  name: "Its name",
  nameHint: "The software's name, so you know which connection is which.",
  can: "What it can do",
  connect: "Connect it",
  connecting: "Connecting…",
  made: (name: string) => `${name} is connected. Give your software provider these two:`,
  clientId: "Client ID",
  secret: "Secret",
  secretOnce: "Copy the secret now: we show it once. Keep both safe, on your provider's servers: with them, your software can do what you've allowed.",
  copy: "Copy",
  copied: "Copied",
  done: "I've copied them",
  listTitle: "Your connections",
  none: "No software connected yet.",
  scopesLine: (names: string[]) => `Can use ${names.join(" and ").toLowerCase()}.`,
  madeBy: (who: string | null, day: string) => (who ? `Connected by ${who} on ${day}.` : `Connected on ${day}.`),
  usedOn: (day: string) => `Last used ${day}.`,
  notUsed: "Not used yet.",
  secretEnds: (hint: string) => `Its secret ends in ${hint}.`,
  switchOff: "Switch off",
  switchAsk: (name: string) => `Switch off ${name}? It stops working straight away, and its secret can't be used again.`,
  switchYes: "Yes, switch it off",
  keep: "Keep it",
  switched: (name: string) => `${name} is switched off.`,
  // switched off by our team, saying why (migration 106): shown for 90 days, with the way back
  stoppedBy: (day: string, why: string) =>
    `Switched off by Tyrebiter on ${day}: ${String(why ?? "").trim().replace(/[.!? ]+$/, "")}. Once that's sorted, connect your software again, with a new secret.`,
  contact: "Contact us",
  max: `You can connect up to ${PARTNER_LIMITS.connections} pieces of software. Switch one off to connect another.`,
  stockNote: "Listing your stock through the API needs your store on show and your stock settings finished, as stock uploads do. Parts and gear (car, motorbike and boat parts, motorbike helmets and clothing, and car stereos) list free; anything else comes with a dealer package.",
  stockLink: "Your stock settings",
  oneWay: "Use one way to keep your stock up to date: a feed that takes down what's missing from it takes down what your software listed through the API too.",
  docs: "For your software provider: our Dealer software API page",
  loading: "Loading…",
  failed: "Your connections didn't load.",
  again: "Try again",
};

/** A connection as the Software page shows it (partner_clients_of(): never its secret, only the secret's last 4 characters). */
export interface PartnerConnection {
  id: number; client_id: string; name: string; scopes: PartnerScope[]; hint: string; made_at: string; made_by: string | null; used_at: string | null;
}

/** A connection our team switched off in the last 90 days, and why (partner_clients_stopped(), migration 106). */
export interface PartnerStopped { id: number; client_id: string; name: string; hint: string; at: string; why: string }

/**
 * GET and POST /api/dealer/software: the connections, how many there can be, (just connected) its ID and secret, once,
 * and those our team switched off.
 */
export interface SoftwareAnswer { connections: PartnerConnection[]; max: number; made?: { client_id: string; secret: string }; stopped?: PartnerStopped[] }

/** What a connection can do, in PARTNER_SCOPES' order and words: "Can use your stock and your leads." */
export const scopesLine = (scopes: readonly string[]) =>
  SOFTWARE_PAGE.scopesLine(PARTNER_SCOPES.filter(([k]) => scopes.includes(k)).map(([, name]) => name));

/** The developer reference's examples, at the site's own address: a token, a listing listed or changed, one marked sold. */
export function partnerExamples(origin: string): [label: string, code: string][] {
  const at = origin.replace(/\/+$/, "");
  const listing = {
    make: "Toyota", model: "HiLux", variant: "SR5", year: 2019, kind: "Dual cab utility", odometer: 84500, transmission: "Automatic", fuel: "Diesel",
    asking_price: 52990, registered: false, description: "One owner, full service history, new tyres and a tow bar.", photos: ["https://images.dealer.example/u1234-1.jpg"],
  };
  return [
    [DEVELOPER_PAGE.example1, `curl -u "$CLIENT_ID:$CLIENT_SECRET" -d grant_type=client_credentials \\\n  ${at}/api/partner/token`],
    [DEVELOPER_PAGE.example2, `curl -X PUT ${at}/api/partner/v1/stock/U1234 \\\n  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(listing)}'`],
    [DEVELOPER_PAGE.example3, `curl -X DELETE "${at}/api/partner/v1/stock/U1234?sold=true" \\\n  -H "Authorization: Bearer $TOKEN"`],
    [DEVELOPER_PAGE.example4, `curl -X PUT ${at}/api/partner/v1/top-picks \\\n  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ top_picks: ["U1234", "U1240"] })}'`],
  ];
}

/** The developer reference: the new website's /developers (public, for dealer software providers). */
export const DEVELOPER_PAGE = {
  title: "Dealer software API",
  otherApi: "Building software that lists and manages listings for businesses that allow it, each member saying yes? That's the Tyrebiter API.",
  otherApiLink: "The Tyrebiter API",
  description: "Tyrebiter's partner API for dealer software: list, change and take down a dealer's stock by its stock numbers, choose its top picks, and collect the leads buyers send it.",
  lede: "For dealer software: list, change and take down a business's stock on Tyrebiter by its stock numbers, choose its top picks, and collect the leads buyers send it. The business connects your software on its dealer dashboard and gives you a client ID and a secret.",
  connectTitle: "Connecting a business",
  connect: [
    "The business opens Software on its dealer dashboard, names your software, chooses what it can do (its stock, its leads or both) and gives you the client ID and secret we show it. We show the secret once.",
    "Each business connects your software itself, and can switch it off at any time. Keep its secret on your servers, never in an app or a web page.",
    "Listing stock needs the business's store on show (approved by our team and paid for), and its stock settings finished first (where its stock is, GST, and its declarations for every listing its software or files make). Parts and gear (car, motorbike and boat parts, motorbike helmets and clothing, and car stereos) list free; anything else comes with a dealer package. GET /api/partner/v1/account says whether it can list now, and if not, why.",
  ],
  tokenTitle: "Getting a token",
  token: [
    "OAuth 2.0's client credentials grant: POST /api/partner/token as a form, with grant_type=client_credentials and the client ID and secret by HTTP Basic authentication (or as client_id and client_secret in the form). Add scope=stock or scope=leads to ask for less than the connection can do.",
    `A token lasts ${PARTNER_LIMITS.tokenSeconds / 60} minutes: keep it, send it with each call, and ask for a new one when a call answers 401. Up to ${PARTNER_LIMITS.tokensPerHour} tokens an hour for a connection.`,
  ],
  tokenAnswer: '{ "access_token": "tbt_…", "token_type": "Bearer", "expires_in": 3600, "scope": "leads stock" }',
  callsTitle: "Calling the API",
  calls: [
    "Send the token with each call (Authorization: Bearer <token>), JSON in and out. Every address is under /api/partner/v1, on Tyrebiter's own address.",
    `Each connection makes up to ${PARTNER_LIMITS.perMinute} calls a minute; past that, the API answers 429 with Retry-After.`,
  ],
  endpointsTitle: "What you can do",
  method: "Method",
  path: "Address",
  scope: "Scope",
  what: "What it does",
  anyToken: "Any",
  noToken: "None",
  stockTitle: "A listing's fields",
  stock: [
    "PUT /api/partner/v1/stock/{stock_number} lists it, or changes its listing: the body is a JSON object of its fields, by these keys. Values are text, numbers, or true or false; the words dealer software uses are read as a stock file's are (GET /api/partner/v1/metadata lists them).",
    "A new listing is an asking price, checked by List an item's own rules: what's wrong comes back as 422 with why. One with photos waits for them (we fetch each from its address), then goes live. Fields you leave out stay as they are; leave photos out to keep the photos it has, and video out to keep its video.",
    "Parts and gear are Buy Now only: the price is for one, with how many you've got (quantity 0 takes the listing down), its condition, pick-up and shipping. Once some have sold, only its quantity changes: how many are left.",
    "The answer says what happened (result: added, changed or unchanged; pending, with 202, when we're still finishing it: ask for the listing again in a moment) and the listing as it is now, with a note when only part of it changed.",
  ],
  field: "Field",
  fieldWhat: "What it is",
  example: "For example",
  needed: "Needed",
  yes: "Yes",
  statusTitle: "Where a listing is up to",
  topPicksTitle: "Top picks",
  topPicks: [
    "A business's top picks are up to 10 of its live listings that its store's page shows first, in its order. The business chooses them on its dealer dashboard, and your software can choose them too, with its stock.",
    "GET /api/partner/v1/top-picks gives them in order, each with its position, its stock number (none for a listing the business listed by hand), its listing number, its title and its address. One that ends drops off by itself.",
    "PUT /api/partner/v1/top-picks with { \"top_picks\": [\"U1234\", \"U1240\"] } chooses them, in order: each a stock number (text), or a listing number (a whole number) for one listed by hand. Your list replaces the one there, and an empty list takes them all away. The business's team sees that your software changed them.",
  ],
  leadsTitle: "Leads",
  leads: [
    "GET /api/partner/v1/leads?after=0 gives the business's leads oldest first, 100 at a time, with next: ask after it next time. Each is an email a buyer sent the business from a listing (kind general, viewing, trade_in or finance), as the business's email had it: the buyer's first name, member name, email and, if they sent it, their mobile; their message; the viewing time they asked for (with its time on the business's clock); their trade-in; for finance, the finance offer the listing showed (finance_offer); the listing; where it's up to and the business's note. A live chat a buyer starts on a listing is a lead too (kind chat): its first message, and the buyer's email and mobile once they share them in the chat. The chat itself is answered on the dealer dashboard.",
    "POST /api/partner/v1/leads/{id} with status (new, contacted, sold or lost), note, or both. A buyer who deletes their account comes as deleted, without their details or words.",
    "Use a buyer's details only to answer them about that listing.",
  ],
  questionsTitle: "Questions",
  questions: [
    "GET /api/partner/v1/questions gives the questions on the business's listings; POST /api/partner/v1/questions/{id}/answer with { \"answer\": \"…\" } answers one, on the listing for everyone to see. An answer can't include a phone number, email or website: buyers contact the business through Tyrebiter.",
  ],
  errorsTitle: "Errors",
  errors: "An error is JSON: { \"error\": \"what's wrong, in words\", \"code\": \"…\" }. The token's errors are OAuth 2.0's own ({ \"error\": \"invalid_client\", \"error_description\": \"…\" }).",
  code: "Code",
  status: "Status",
  rulesTitle: "The rules",
  rules: [
    "The business answers for what its software does on Tyrebiter, as it does for what it does itself (seller terms, section 11). Its listings are its own stock, at single prices, true and up to date, as a stock file's are.",
    "Keep each business's secret and tokens safe, and use what the API gives you only for that business: buyers' details only to answer them about that listing.",
    "A business can switch your software off at any time, and so can we, telling the business why, if a connection's misused or its secret may be known to someone else. Its connections stop working while its account is suspended.",
  ],
  example1: "Ask for a token",
  example2: "List one, or change it",
  example3: "Mark it sold",
  example4: "Choose its top picks",
};
