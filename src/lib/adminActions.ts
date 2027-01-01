// The words and rules of the staff's everyday actions that the website's admin route and the API's (/api/admin) share:
// balances, members, creators, ads, partners and their leads, and the staff's tools for listings. Pure:
// api/tools/export-shared.mjs exports the words ("admin" "actions") and exported cases hold the API to every rule here
// (api/tools/admin-cases.mjs).
import { cleanAbn, isAbn } from "./abn.ts";
import { money } from "./format.ts";
import { AD_IMAGE_MAX, AD_SIZES, brisbaneEnd, brisbaneStart, fitsSize, isNative, isSize, nativeAlt, nativeCopy, sizeText, type BannerInput, type ImageInfo } from "./ads.ts";
import { cutText } from "./askWords.ts";
import { emailOk } from "./emailAddress.ts";
import { ROAD_VEHICLES } from "./categories.ts";
import { INSPECTION_FEATURES, INSURANCE_FEATURES, WARRANTY_FEATURES } from "./finance.ts";
import { formFromRow, listingRow, stepProblem, type ListingForm } from "./listItem.ts";
import { PLAN_EXTRAS } from "./listingPlans.ts";

export const ACTION_WORDS = {
  // ad campaigns (migration 118): booked, changed, paused, going again or cancelled
  campaignItem: "We couldn't find that campaign.",
  campaignDo: "Choose pause, go again or cancel, or say you've talked to them.",
  // ads in the apps (migration 121): the reports about an ad, dealt with
  complaintItem: "We couldn't find that ad.",
  complaintDo: "Say whether it looks fine or comes down.",
  complaintFine: "Done: the reports are closed, and the ad keeps running.",
  complaintStopped: "Done: the ad is down, and the reports are closed.",
  // price tests (migration 145): planning one (checked first), and stopping or cancelling it
  priceTestItem: "We couldn't find that test.",
  priceTestWhat: "Choose a price to try.",
  // the API for businesses (migration 140): an application approved, declined, suspended or set going again
  apiAppItem: "We couldn't find that application.",
  apiAppDo: "Choose approve, decline, suspend or set it going again.",
  apiApproved: "Approved: its business is told.",
  apiDeclined: "Declined: its business is told why.",
  apiSuspended: "Suspended: every member's access through it stopped, and its business is told why.",
  apiReinstated: "It can be used again: its business is told.",
  // live chat (migration 137): a chat someone reported, dealt with
  chatItem: "We couldn't find that chat.",
  chatDo: "Say whether it looks fine or the chat ends.",
  chatFine: "Done: the reports are closed, and the chat goes on.",
  chatClosed: "Done: the chat has ended, and the reports are closed. Both sides see that Tyrebiter ended it.",
  // the queue (migration 97): an item is "kind:id", taken or let go
  queueItem: "That isn't in the queue.",
  queueDo: "Say whether you're taking it or letting it go.",
  screenItem: "That check isn't there any more.",
  screenDo: "Say whether it looks fine, was right, or should be checked again.",
  sampleItem: "That one isn't there any more.",
  sampleRight: "Say whether Claude was right.",
  // patterns (migration 99): "Looks fine", or taking a bidder's bids off the seller's live auctions
  patternItem: "That pattern isn't there any more.",
  patternDo: "Say whether it looks fine or their bids should come off.",
  patternCleared: "Done: it's left the queue. It comes back only if they do something new.",
  bidsRemovedOne: "Their bids are off 1 live auction. They're told why.",
  bidsRemoved: "Their bids are off {n} live auctions. They're told why.",
  // staff notes on a member (migration 129): written, pinned, unpinned or removed
  noteMember: "That member isn't there any more.",
  noteItem: "That note isn't there any more.",
  noteDo: "Say whether you're adding, pinning, unpinning or removing a note.",
  noteAdded: "Note added.",
  noteAddedPinned: "Note added and pinned to the top of their page.",
  notePinned: "Pinned to the top of their page.",
  noteUnpinned: "Unpinned.",
  noteRemoved: "Removed: its words are gone, and who removed it and why are kept.",
  // AutoPay (migration 133): turned off on a member's account, saying why
  autopayMember: "That member isn't there any more.",
  autopayOff: "AutoPay is off on their account. They've been told why.",
  // refunds of our fees (migration 142): one fee, in part or in full, back the way it was paid
  feeRefundWhat: "Choose the fee to refund.",
  feeRefundNoCard: "Card refunds need Stripe, which isn't set up here: refund it to their balance instead.",
  feeRefundDone: "Refunded {amount} {where}. They've been told.",
  feeRefundPending: "Sent to Stripe: {amount} back to their card. It's done once Stripe says so, and they're told then.",
  feeRefundFailed: "Stripe didn't make the refund: {why}",
  feeRefundToBalance: "onto their balance",
  feeRefundToCard: "back to their card",
  feeRefundToAccount: "off their monthly invoice",
  // risk scores (migration 100): "Looks fine" on a member at elevated or high risk
  riskMember: "That member isn't there any more.",
  riskDo: "Say what you checked.",
  riskSeen: "Done: they've left the queue. They come back only if their risk goes up.",
  // on call and the status page (migration 101): the rota, "I'm on it", posts, and moving closes later
  shiftDo: "Say whether you're adding, ending or deleting a shift.",
  shiftItem: "That shift isn't there any more.",
  shiftWho: "Choose someone on the team.",
  shiftTimes: "Choose when the shift starts and ends.",
  shiftAdded: "Added to the rota.",
  shiftEnded: "Done: that shift has ended.",
  shiftRemoved: "Done: it's off the rota.",
  incidentItem: "That problem isn't there any more.",
  incidentAck: "Done: the paging has stopped, and the others have been told you're on it.",
  statusDo: "Say whether you're posting or adding an update.",
  statusPosted: "Posted: it's on the status page now.",
  outagesHow: "Choose whether auctions get more time by themselves.",
  outagesOn: "On: auctions get more time by themselves when nobody can bid.",
  outagesOff: "Off: auctions close on time, whatever happens.",
  statusUpdated: "Added to the status page.",
  // new versions (migration 178)
  updateItem: "We couldn't find that update.",
  updatesHeld: "Updates are on hold: nothing new goes up until you let them go again.",
  updatesLetGo: "Updates go up again.",
  updateNow: "It goes up in the next minute.",
  updateUndone: "It's being put back: everyone's on the version before within a couple of minutes.",
  // the backup city (migration 179)
  citiesOff: "There's no backup city set up here, so there's nowhere to move everyone to.",
  cityMoving: "Everyone's being moved: this page says how it's going.",
  cityLetGo: "Nobody's being moved.",
  // early warning (migration 180): the dates we keep, parts turned off in a hurry, and why something went wrong
  keptDateDo: "Say what's to be done with that date.",
  keptDateSaved: "Saved. You'll be told a month before.",
  keptDateDone: "Done: that's been seen to.",
  keptDateGone: "It's off the list.",
  switchWhich: "Choose which part, and whether it's on.",
  switchedOff: "It's off. Every server hears within a few seconds.",
  switchedOn: "It's back on. Every server hears within a few seconds.",
  causeAgain: "It's being looked into again.",
  causeVerdict: "Thanks: the next one goes by that too.",
  // alarms, the doors our team can shut in a hurry, and one member's account locked (migration 184)
  alarmItem: "We couldn't find that alarm.",
  alarmClosed: "Written down, and it's off the list.",
  doorWhich: "Choose what to shut or open.",
  doorShut: "It's shut, everywhere, within a second or two.",
  doorOpen: "It's open again, everywhere, within a second or two.",
  doorEveryone: "Everybody's logged out. They log in again the next time they do something.",
  lockWho: "We couldn't find that member.",
  lockDone: "It's locked, everyone's logged out of it, and we've emailed them how to open it again.",
  lockHeld: "It's locked, everyone's logged out of it, their cash-out's held, and we've emailed them how to open it again.",
  lockSeen: "Written down, and it's out of the queue.",
  extendTimes: "Choose when the window starts and ends, and how many hours later.",
  extendedOne: "Done: 1 auction closes later, and its bidders, watchers and seller have been told.",
  extended: "Done: {n} auctions close later, and their bidders, watchers and sellers have been told.",
  // the status page kept apart from the site: a notice put up from GitHub, taken down
  noticeDo: "We can only take the notice down here.",
  noticeOff: "The page kept apart from the site isn't set up yet.",
  noticeFailed: "We couldn't reach the page kept apart from the site just now: try again in a minute.",
  noticeRemoved: "Taken down: within a minute, members see what's posted here again.",
  // a business's software connection switched off by our team (migration 106)
  softwareOff: "Switched off: it stopped working straight away, and the business's owner has been told why.",
  // a store taken out of its group of locations by our team (migration 109)
  locationOut: "Taken out of its group: its page and theirs stop listing each other, and its owner has been told why.",
  // a business's pin taken off the map by our team (migration 166)
  storeNamed: "Its new name is on its page and its listings, and its owner has been told.",
  pinOff: "Taken off the map: its address still shows on its page, and its owner has been told why.",
  // a make a business asked us to show, checked on the maker's own dealer list (migration 111)
  makeApproved: "Checked: it shows on the store's page and in the dealer directory, and its owner has been told.",
  makeDeclined: "Declined: its owner has been told why.",
  makeConfirmed: "Checked again: it comes back to the queue in a year.",
  makeRemoved: "Taken off: it stopped showing straight away, and its owner has been told why.",
  // a business's lender, checked on ASIC's register before its finance offers show, and an offer of its own taken off its
  // listings (migration 163)
  lenderApproved: "Checked: its offers can show now, and the business's owner has been told.",
  lenderDeclined: "Declined: the business's owner has been told why.",
  lenderConfirmed: "Checked again: it comes back to the queue in a year.",
  lenderRemoved: "Taken off: its offers stopped showing straight away, and the business's owner has been told why.",
  listingOfferOff: "Taken off: it stopped showing straight away, and the business's owner has been told why.",
  // boosts for dealers (migration 165): for sale or not, and for cars too or not
  boostSettings: "Saved. It changes boosts bought from now on.",
  // Balances: a PayID or bank top-up matched by its reference, a withdrawal paid or cancelled, a correction
  topupAmount: "Enter the amount that arrived.",
  topupNotFound: "No PayID or bank top-up has that reference.",
  topupClosed: "That top-up was cancelled. Ask the member to start a new one, or correct their balance.",
  topupBankRef: "Add the bank's reference from the statement.",
  topupAlready: "That one was already recorded.",
  topupRecorded: "Recorded {amount} on their balance{authenticated}. They've been told.",
  topupAuthenticated: ", and they're now authenticated",
  withdrawalBankRef: "Add the bank's reference for the payment.",
  withdrawalReason: "Say why, in a few words: the member is told.",
  adjustAmount: "Enter the correction, for example -10 or 25.",
  noMember: "No member has that email.",
  adjustReason: "Give a reason (the member sees it).",
  // Members
  banWhy: "Say why (they see it).",
  banned: "Banned.",
  bannedBids: "Banned. Their bids came off {count}.",
  banTitle: "Your account has been closed for bidding",
  banBody: "Reason: {reason}. Call us if you think this is a mistake.",
  suspendedByUs: "Suspended by our team",
  // Creators
  abnBad: "That ABN doesn't check out. Look it up on ABN Lookup.",
  rateBad: "The commission rate is a share between 0 and 1 (0.5 is 50%).",
  memberEmail: "Enter the member's email address.",
  memberNotFound: "We couldn't find a member with that email.",
  creatorPaidTitle: "We've paid you {amount}",
  creatorPaidBody: "Your creator commission ({number}) is on its way to your account.{withheld} Your statements are on your creator page.",
  creatorWithheld: " We withheld {amount} for the ATO because we don't have your ABN.",
  // Money: matching with Stripe now (migration 72), and the bank's statement (migration 73)
  stripeNoAnswer: "Stripe didn't answer, or it isn't set up here. Try again in a minute.",
  bankEmpty: "That file is empty. Download your statement from internet banking as a CSV file, then choose it here.",
  bankUnreadable: "We couldn't read that file as a bank statement. Each line needs a date and an amount (or debit and credit columns): download it from internet banking as a CSV file.",
  bankTooMany: "That's over 5,000 lines. Download a shorter range of dates.",
  // Partner leads
  notFound: "Not found",
  leadFee: "Enter the fee as a number.",
  leadReport: "The report link must start with https://",
  reportTitle: "Your inspection report is ready",
  reportBody: "The mobile inspection report for listing #{lot} is ready: {url}",
  // A banner's image
  imageChoose: "Choose an image.",
  imageTooBig: "The image must be 300 KB or less (this one is {kb} KB). Save it smaller, or as a JPEG or WebP.",
  imageKind: "Use a JPEG, PNG, WebP or GIF image.",
  imageSize: "That image is {width} × {height}. This one needs exactly {size} (or {double} for sharper screens).",
  imageUnreadable: "We couldn't read that image. Save it again as a JPEG, PNG, WebP or GIF and try again.",
  imageNotStored: "Couldn't store the image. Please try again.",
  // Partners (finance, insurance, inspections, transport, warranties)
  partnerKind: "Choose what kind of partner they are.",
  partnerName: "Enter a name and a short link name (a-z, 0-9, -).",
  partnerNumber: "{label} must be a number.",
  partnerWhole: "{label} must be a whole number.",
  partnerLink: "{label} must start with https://",
  partnerComparison: "A finance rate must have its comparison rate (credit law).",
  partnerBasis: "Enter the comparison rate example (credit law).",
  partnerLicence: "Enter their credit licence or AFSL before switching them on.",
  partnerLicenceWarranty: "Enter their AFSL (or the insurer behind the warranty) before switching them on.",
  partnerCommission: "Enter the commission note before switching them on (customers must be told).",
  partnerEmail: "Check the email address leads go to.",
  partnerSite: "Enter the page to book on before switching them on: people book on their own site.",
  partnerStates: "Choose the states they work in from the list.",
  partnerCategories: "Choose what they look at from the list.",
  partnerSlugTaken: "Another partner already uses that short link name.",
  // The staff's tools for listings (migration 58)
  listingNumber: "Enter the listing's number.",
  withdrawWhy: "Say why, in a few words: the seller is told.",
  withdrawn: "Taken down. The seller has been told why{bidders}.",
  withdrawnBidders: ", and {count} that nothing was sold",
  refundWhy: "Say why, in a few words: the seller is told.",
  refunded: "Refunded {amount} to the seller's balance. They've been told.",
  correctNothing: "Change something first.",
  correctNote: "Say what the seller asked us to correct (it's kept on file).",
  correctChoice: "Choose one of the options.",
  corrected: "Corrected{extended}. A change to a key fact is shown on the listing and sent to its bidders and watchers.",
  correctedExtended: ", and it now closes no earlier than 24 hours from now",
  // A listing's video (migration 124)
  videoOffWhy: "Say why, in a few words: the seller is told.",
  videoOff: "The video's off the listing. The seller's been told why.",
  // A hotspot on a 360° spin (migration 144)
  spotNumber: "Choose the hotspot.",
  spotOffWhy: "Say why, in a few words: the seller is told.",
  spotOff: "The hotspot's off the spin. The seller's been told why.",
  // A vehicle's background check (migration 157)
  backgroundDo: "Say what to do: check it again, that it's the right vehicle, or that it's dealt with.",
  backgroundWhy: "Say how you know or what you did, in 5 to 300 characters: it's kept on file.",
  backgroundAgain: "It's being checked again now. Have another look in a minute.",
  backgroundMatch: "Buyers see its background check now.",
  backgroundDealt: "Noted. It's off the queue, and its listing still says what's recorded.",
  // A car's safety and fuel ratings (migration 158)
  ratingsDo: "Say whether to take the ratings off or put them back.",
  ratingsWhy: "Say why, in 5 to 300 characters: the seller is told.",
  ratingsOff: "The ratings are off the listing. The seller's been told why.",
  ratingsOn: "The ratings are back on the listing.",
  ratingsSaved: "Saved.",
  // Reviews & advice, publishers' feeds and the New Car Showroom (migration 168)
  articleId: "Choose an article.",
  articleSaved: "Saved.",
  articlePublished: "It's up.",
  articleDown: "It's down. Nobody can read it now.",
  articleChecked: "Noted. It's due again in a year.",
  articleDeleted: "Deleted.",
  articlePictureChoose: "Choose a picture.",
  articlePictureBig: "A picture is up to 12 MB.",
  articlePictureNot: "We couldn't use that picture. Choose a JPEG, PNG or WebP at least 300 pixels wide.",
  articlePictureUnsaved: "That picture didn't save. Try again in a moment.",
  startersNone: "The guides are all here already.",
  startersOne: "1 guide added as a draft. Read it, then put it up.",
  startersMany: "{n} guides added as drafts. Read each one, then put it up.",
  articleFeed: "Choose a publisher.",
  feedSaved: "Saved.",
  feedNotRunning: "Turn it on first.",
  feedReadNone: "Read. There's nothing new.",
  feedReadOne: "Read. 1 article is new or changed.",
  feedReadMany: "Read. {n} articles are new or changed.",
  feedEndedNone: "It's off, and none of their articles were up.",
  feedEndedOne: "It's off, and their 1 article is gone.",
  feedEndedMany: "It's off, and their {n} articles are gone.",
  newCarsSaved: "Saved.",
  // What vehicle checks cost us, and turning them on and off (migrations 159 and 160); Value my car in the menus (161)
  vehicleCosts: "Saved.",
  vehicleOn: "Turned on.",
  vehicleOff: "Turned off.",
  valueShown: "It's in the menus now.",
  valueWaits: "It goes in the menus by itself once enough models can be priced.",
  // Couriers (migration 162)
  courierItem: "Which booking?",
  courierDo: "Say what to do: that it's dealt with, give the money back, or pass the extra charge on or not.",
  courierWhy: "Say what you did or why, in 5 to 300 characters: the member sees it.",
  courierDealt: "Noted, and it's off the queue.",
  courierRefund: "Given back, the way it was paid.",
  courierExtra: "Passed on. The member's been told.",
  courierWaive: "Left with us. The member isn't charged.",
  courierSettings: "Saved.",
  // A free promotion (migration 83)
  giveWhy: "Say why, in a few words: the seller is told.",
  given: "Given: {plan}, free. The seller's been told.",
  givenSomething: "a promotion",
} as const;

/** A word with its blanks filled ("{amount}"), once each: what's filled in is never read for more blanks. */
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (blank: string, key: string) => (Object.hasOwn(values, key) ? values[key] : blank));
type Body = Record<string, unknown>;
const body = (b: unknown): Body => (b !== null && typeof b === "object" && !Array.isArray(b) ? b : {}) as Body;
/** String(v || ""), cut without splitting a character. */
const text = (v: unknown, max: number) => cutText(String(v || ""), max);

// ---- Balances (migration 50) ----

/** What arrived, as staff typed it ("$51.25"): dollars and cents, anything else dropped. */
export const topupReceived = (raw: unknown) => Math.round(Number(String(raw ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;

/** A correction, plus or minus ("-10", "$25"). */
export const adjustAmount = (raw: unknown) => Math.round(Number(String(raw ?? "").replace(/[^0-9.-]/g, "")) * 100) / 100;

/** What a refusal from admin_record_topup means (null: the general words). */
export function topupProblem(message: string): string | null {
  if (/topup_not_found/.test(message)) return ACTION_WORDS.topupNotFound;
  if (/topup_closed/.test(message)) return ACTION_WORDS.topupClosed;
  if (/bank_ref_needed/.test(message)) return ACTION_WORDS.topupBankRef;
  return null;
}

/** What staff are told once a top-up is recorded. */
export function topupNote(r: unknown): string {
  const o = body(r);
  if (o.already) return ACTION_WORDS.topupAlready;
  return fill(ACTION_WORDS.topupRecorded, { amount: money(Number(o.credited) || 0, true), authenticated: o.authenticated ? ACTION_WORDS.topupAuthenticated : "" });
}

/** What staff are told once a bidder's bids are taken off the seller's live auctions (admin_pattern_remove_bids()). */
export function bidsRemovedNote(r: unknown): string {
  const n = Math.max(0, Math.trunc(Number(body(r).removed) || 0));
  return n === 1 ? ACTION_WORDS.bidsRemovedOne : fill(ACTION_WORDS.bidsRemoved, { n: String(n) });
}

/** What staff are told once auctions' closes are moved later (admin_extend_closing()). */
export function extendedNote(r: unknown): string {
  const n = Math.max(0, Math.trunc(Number(body(r).listings) || 0));
  return n === 1 ? ACTION_WORDS.extendedOne : fill(ACTION_WORDS.extended, { n: String(n) });
}

/** What a refusal from admin_withdrawal means (null: the general words). */
export function withdrawalProblem(message: string): string | null {
  if (/bank_ref_needed/.test(message)) return ACTION_WORDS.withdrawalBankRef;
  if (/reason_needed/.test(message)) return ACTION_WORDS.withdrawalReason;
  return null;
}

/** What a refusal from admin_balance_adjust means (null: the general words). */
export const adjustProblem = (message: string): string | null => (/reason_needed/.test(message) ? ACTION_WORDS.adjustReason : null);

/** A member's email as staff typed it, for finding them (null: it isn't one). */
export function memberEmail(raw: unknown): string | null {
  const e = String(raw || "").trim().toLowerCase();
  return emailOk(e) ? e : null;
}

/** An email for a case-insensitive exact match (ilike), its wildcards (% and _) and backslashes read as themselves. */
export const likeExact = (s: string) => s.replace(/[\\%_]/g, (x) => `\\${x}`);

// ---- Members ----

/** Banned: and how many live listings their bids came off. */
export const banNote = (removed: unknown) => {
  const n = Number(removed) || 0;
  return n ? fill(ACTION_WORDS.bannedBids, { count: `${n} live auction${n === 1 ? "" : "s"}` }) : ACTION_WORDS.banned;
};

/** What a banned member is told. */
export const banNotice = (reason: string) => ({ title: ACTION_WORDS.banTitle, body: fill(ACTION_WORDS.banBody, { reason }) });

/** The ID check's states (the profiles.id_status check). */
export const ID_STATUSES = ["none", "pending", "verified", "failed"];

/** A change to a member from Admin → Members: lift a suspension (and any ban), suspend, admin or not, their ID check. */
export function memberChange(raw: unknown): { unban: boolean; suspend: boolean; role: "admin" | "buyer" | null; idStatus: string | null } {
  const b = body(raw);
  return {
    unban: b.suspended === false, suspend: b.suspended === true,
    role: b.role === "admin" || b.role === "buyer" ? b.role : null,
    idStatus: typeof b.idStatus === "string" && ID_STATUSES.includes(b.idStatus) ? b.idStatus : null,
  };
}

// ---- Creators (migration 42) ----

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A member's id from a list (the database checks it is one). */
const MEMBER_ID = /^[0-9a-f-]{36}$/i;

/** A creator's details as admin_creator_save takes them, or what's wrong. */
export function creatorInput(raw: unknown): { error: string } | { value: Record<string, unknown> } {
  const b = body(raw);
  const abn = cleanAbn(b.abn);
  if (abn && !isAbn(abn)) return { error: ACTION_WORDS.abnBad };
  const rate = b.rate === undefined || b.rate === null || b.rate === "" ? null : Number(b.rate);
  if (rate !== null && !(rate > 0 && rate <= 1)) return { error: ACTION_WORDS.rateBad };
  const str = (v: unknown, max: number) => cutText(String(v ?? "").trim(), max) || null;
  return {
    value: {
      // an existing creator's id as sent (the database refuses one that isn't), or none for a new creator
      id: typeof b.creatorId === "string" && b.creatorId ? b.creatorId : null, code: String(b.code || ""), name: text(b.name, 120),
      handle: str(b.handle, 120), email: str(b.email, 200), abn: abn || null, business: str(b.business, 160), gst: b.gst === true,
      noAbnStatement: b.noAbnStatement === true, rate, signedOn: ISO_DAY.test(String(b.signedOn || "")) ? String(b.signedOn) : null,
      version: str(b.version, 60), note: str(b.note, 1000),
    },
  };
}

/** Who to count for a creator, or stop counting: a member's id (from a list), or the email they joined with. */
export function creatorMember(raw: unknown): { member: string } | { email: string } | { error: string } {
  const b = body(raw);
  if (typeof b.member === "string" && MEMBER_ID.test(b.member)) return { member: b.member };
  const email = memberEmail(b.email);
  return email ? { email } : { error: ACTION_WORDS.memberEmail };
}

/** What a creator is told once they're paid (admin_creator_pay's answer). */
export function creatorPaidNotice(paid: unknown) {
  const p = body(paid);
  const withheld = Number(p.withheld) || 0;
  return {
    title: fill(ACTION_WORDS.creatorPaidTitle, { amount: money(Number(p.paid) || 0, true) }),
    body: fill(ACTION_WORDS.creatorPaidBody, { number: String(p.number ?? ""), withheld: withheld > 0 ? fill(ACTION_WORDS.creatorWithheld, { amount: money(withheld, true) }) : "" }),
    dedupe: `creator-paid:${String(p.number ?? "")}`,
  };
}

// ---- Ads (migration 43) ----

/** A banner as staff sent it, tidied for bannerProblem() and admin_ad_save. */
export function bannerInput(raw: unknown): BannerInput {
  const b = body(raw);
  const images = b.images !== null && typeof b.images === "object" && !Array.isArray(b.images) ? Object.fromEntries(Object.entries(b.images as Body).map(([k, v]) => [k, String(v)])) : {};
  return {
    kind: String(b.kind || ""), name: text(b.name, 120), advertiser: text(b.advertiser, 120), link: String(b.link || "").trim(), alt: text(b.alt, 200),
    spots: Array.isArray(b.spots) ? b.spots.map(String) : [], images, starts: String(b.starts || ""), ends: String(b.ends || ""), active: b.active !== false,
    checks: Array.isArray(b.checks) ? b.checks.map(String) : [], native: nativeCopy(b.native),
    // a large banner's video (migration 146): its path, "" to take it off, or none sent (it keeps what it has)
    video: typeof b.video === "string" ? b.video.trim() : null,
  };
}

/** admin_ad_save's arguments for a banner (its id when it's one already saved, its dates as Brisbane's whole days, the
 *  campaign it's in: migration 118, a native ad's words, which say what it says: migration 120, and a large banner's
 *  video: migration 146). */
export function bannerSave(raw: unknown, input: BannerInput) {
  const b = body(raw);
  const id = Number(b.bannerId);
  const campaign = Number(b.campaignId);
  const native = isNative(input.spots) ? input.native : null;
  return {
    id: Number.isSafeInteger(id) && id > 0 ? id : null, kind: input.kind, name: input.name, advertiser: input.advertiser || null, link: input.link,
    alt: native ? nativeAlt(native) : input.alt.trim(),
    spots: input.spots, images: input.images, starts: brisbaneStart(input.starts), ends: brisbaneEnd(input.ends), active: input.active, checks: input.checks,
    deal: text(b.deal, 500) || null, note: text(b.note, 1000) || null, campaign: Number.isSafeInteger(campaign) && campaign > 0 ? campaign : null,
    native, video: input.video,
  };
}

/** An amount as staff typed it ("$1,250.50", 1250.5), or null: the database checks it's a price, a number of views or a
 *  whole number of dollars. */
const amount = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/[$,]/g, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A campaign as staff sent it (ad-campaign-save), tidied for admin_ad_campaign_save, which checks every part of it. */
export function campaignInput(raw: unknown) {
  const b = body(raw);
  const id = Number(b.campaignId), store = Number(b.store);
  return {
    id: Number.isSafeInteger(id) && id > 0 ? id : null, name: text(b.name, 120), advertiser: text(b.advertiser, 120), contact: text(b.contact, 120) || null,
    spot: String(b.spot || ""), buy: String(b.buy || ""), starts_on: String(b.starts || ""), ends_on: String(b.ends || ""), views: amount(b.views), rate: amount(b.rate),
    categories: strings(b.categories), states: strings(b.states), price_min: amount(b.priceMin), price_max: amount(b.priceMax), note: text(b.note, 1000) || null,
    // Dealer Ads (migration 149): its business, its postcodes (a list, or typed with spaces, commas or semicolons
    // between them) and whether it goes to the members who looked at the business's listings
    store: Number.isSafeInteger(store) && store > 0 ? store : null,
    postcodes: typeof b.postcodes === "string" ? b.postcodes.split(/[ \t\r\n,;]+/).filter((x) => x.length > 0) : strings(b.postcodes),
    remarket: b.remarket === true,
  };
}

/** What's wrong with a banner image before it's stored: the size it's for and its weight (checked before it's read),
 *  then its shape (read from its bytes, never its name; undefined: not read yet). */
export function adImageProblem(size: unknown, bytes: number | null, info?: ImageInfo | null): string | null {
  if (!isSize(size) || bytes === null) return ACTION_WORDS.imageChoose;
  if (bytes > AD_IMAGE_MAX) return fill(ACTION_WORDS.imageTooBig, { kb: String(Math.ceil(bytes / 1024)) });
  if (info === undefined) return null;
  if (!info) return ACTION_WORDS.imageKind;
  const want = AD_SIZES[size];
  if (!fitsSize(size, info.width, info.height)) {
    return fill(ACTION_WORDS.imageSize, { width: String(info.width), height: String(info.height), size: sizeText(size), double: `${want.w * 2} × ${want.h * 2}` });
  }
  return null;
}

// ---- Partner leads (finance, insurance, mobile inspections) ----

export const LEAD_STATUSES = ["new", "sent", "contacted", "booked", "completed", "converted", "lost", "withdrawn"];

/** The change to a lead as staff made it (only what they sent), or what's wrong with it. */
export function leadPatch(raw: unknown): { error: string } | { value: Record<string, unknown> } {
  const b = body(raw);
  const patch: Record<string, unknown> = {};
  if (typeof b.status === "string" && LEAD_STATUSES.includes(b.status)) patch.status = b.status;
  if (b.revenue !== undefined && b.revenue !== "") {
    const r = Number(String(b.revenue).replace(/[$,]/g, ""));
    if (!Number.isFinite(r) || r < 0) return { error: ACTION_WORDS.leadFee };
    patch.revenue = r;
  }
  if (typeof b.note === "string") patch.admin_note = cutText(b.note, 500);
  if (typeof b.report === "string" && b.report) {
    if (!/^https:\/\//.test(b.report)) return { error: ACTION_WORDS.leadReport };
    patch.report_url = b.report;
  }
  return { value: patch };
}

/** What the member is told when a mobile inspection's report is added. */
export const reportNotice = (lot: unknown, url: string) => ({ title: ACTION_WORDS.reportTitle, body: fill(ACTION_WORDS.reportBody, { lot: String(lot ?? ""), url }) });

// ---- Partners: what shows on the finance, insurance and warranty pages, and where leads go ----

export const PARTNER_KINDS = ["finance", "insurance", "inspection", "mechanic", "transport", "warranty"];
/** The partner's text fields (blank is none) and number fields, as the editor shows them. */
export const PARTNER_TEXTS = ["name", "slug", "licence", "blurb", "comparison_basis", "turnaround", "pds_url", "tmd_url", "privacy_url", "referral_url", "commission_note"];
export const PARTNER_NUMBERS = ["rate_from", "comparison_rate", "establishment_fee", "monthly_fee", "min_amount", "max_amount", "min_term_months", "max_term_months", "price_from", "sort"];
/** The number fields kept as whole numbers. */
const PARTNER_WHOLE = ["min_term_months", "max_term_months", "sort"];
/** Links shown to members: only secure ones. */
const PARTNER_LINKS = ["pds_url", "tmd_url", "privacy_url", "referral_url"];
export const PARTNER_LABELS: Record<string, string> = {
  name: "Name", slug: "Short name for links (a-z, 0-9, -)", licence: "Licence (e.g. ACL 123456 or AFSL 123456)", blurb: "One line about them", comparison_basis: "Comparison rate example", turnaround: "Turnaround (inspections, quotes)",
  pds_url: "PDS link", tmd_url: "TMD link", privacy_url: "Their privacy policy", referral_url: "Quote or booking link ({amount} {term} {make} {model} {year} {postcode} {suburb} {state} {plate} {listing} {lot})", commission_note: "Commission note shown to customers (say how much, or how it's worked out)",
  rate_from: "Rate from (% p.a.)", comparison_rate: "Comparison rate (% p.a.)", establishment_fee: "Establishment fee ($)", monthly_fee: "Monthly fee ($)", min_amount: "Min loan ($)", max_amount: "Max loan ($)",
  min_term_months: "Min term (months)", max_term_months: "Max term (months)", price_from: "Inspection price from ($)", sort: "Order on the page",
};
/** Where a partner can say it works, and what it can say it looks at (the vehicles a background check is for). */
export const PARTNER_STATES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];
export const PARTNER_CATEGORIES: string[] = [...ROAD_VEHICLES];
/** What was chosen from a list, once each and in the list's order (none sent: none); null when something isn't on it. */
function chosen(v: unknown, list: string[]): string[] | null {
  if (v == null || v === "") return [];
  const given = Array.isArray(v) ? v.map(String) : null;
  return given && given.every((x) => list.includes(x)) ? list.filter((x) => given.includes(x)) : null;
}

/** A new finance partner's comparison rate example, until staff change it. */
export const PARTNER_BASIS = "$30,000 secured loan over 5 years";

export interface PartnerSave { id: string | null; row: Record<string, unknown>; priv: { lead_email: string | null; contact_name: string | null; notes: string | null } }

/** A partner as staff saved it: the row and its private details (an existing partner keeps its kind, and its features
 *  unless it's an insurer or a warranty provider), or what's wrong. The credit and insurance rules come first. */
export function partnerInput(raw: unknown): { error: string } | PartnerSave {
  const b = body(raw);
  const str = (k: string) => String(b[k] ?? "").trim();
  const kind = String(b.kind ?? "");
  if (!PARTNER_KINDS.includes(kind)) return { error: ACTION_WORDS.partnerKind };
  const name = cutText(str("name"), 120), slug = str("slug");
  if (!name || !/^[a-z0-9-]{2,40}$/.test(slug)) return { error: ACTION_WORDS.partnerName };
  const row: Record<string, unknown> = { kind, name, slug };
  for (const k of PARTNER_TEXTS) if (k !== "name" && k !== "slug") row[k] = cutText(str(k), 2000) || null;
  for (const k of PARTNER_NUMBERS) {
    const v = str(k);
    if (v === "") { row[k] = k === "sort" ? 0 : null; continue; }
    const n = Number(v);
    if (!Number.isFinite(n)) return { error: fill(ACTION_WORDS.partnerNumber, { label: PARTNER_LABELS[k] }) };
    if (PARTNER_WHOLE.includes(k) && !Number.isSafeInteger(n)) return { error: fill(ACTION_WORDS.partnerWhole, { label: PARTNER_LABELS[k] }) };
    row[k] = n;
  }
  for (const k of PARTNER_LINKS) if (row[k] && !/^https:\/\//.test(String(row[k]))) return { error: fill(ACTION_WORDS.partnerLink, { label: PARTNER_LABELS[k] }) };
  if (kind === "finance" && row.rate_from !== null && row.comparison_rate === null) return { error: ACTION_WORDS.partnerComparison };
  if (row.comparison_rate !== null && !row.comparison_basis) return { error: ACTION_WORDS.partnerBasis };
  row.active = b.active === true; row.sponsored = b.sponsored === true; row.accepts_leads = b.accepts_leads !== false; row.sample = b.sample === true;
  if (row.active && ["finance", "insurance", "warranty"].includes(kind) && !row.licence) return { error: kind === "warranty" ? ACTION_WORDS.partnerLicenceWarranty : ACTION_WORDS.partnerLicence };
  if (row.active && !row.commission_note) return { error: ACTION_WORDS.partnerCommission };
  // booked on their own site (migration 160): where to, the states they work in and what they look at (none: all of them)
  if (kind === "inspection" || kind === "mechanic") {
    if (row.active && !row.referral_url) return { error: ACTION_WORDS.partnerSite };
    const states = chosen(b.states, PARTNER_STATES), categories = chosen(b.categories, PARTNER_CATEGORIES);
    if (!states) return { error: ACTION_WORDS.partnerStates };
    if (!categories) return { error: ACTION_WORDS.partnerCategories };
    row.states = states; row.categories = categories;
  }
  const list = kind === "insurance" ? INSURANCE_FEATURES : kind === "warranty" ? WARRANTY_FEATURES : kind === "inspection" ? INSPECTION_FEATURES : null;
  if (list) {
    const given = body(b.features), features: Record<string, unknown> = {};
    for (const [k, label] of list) {
      const v = String(given[k] ?? "").trim();
      if (v === "") continue;
      if (k === "excess_from") {
        const n = Number(v);
        if (!Number.isFinite(n)) return { error: fill(ACTION_WORDS.partnerNumber, { label }) };
        features[k] = n;
      } else features[k] = cutText(v, 200);
    }
    row.features = features;
  }
  const email = str("lead_email").toLowerCase();
  if (email && !emailOk(email)) return { error: ACTION_WORDS.partnerEmail };
  return {
    id: typeof b.partnerId === "string" && b.partnerId ? b.partnerId : null, row,
    priv: { lead_email: email || null, contact_name: cutText(str("contact_name"), 120) || null, notes: cutText(str("notes"), 2000) || null },
  };
}

/** What a refusal from saving a partner means (null: the general words). */
export const partnerProblem = (message: string): string | null => (/partners_slug_key|duplicate key/.test(message) ? ACTION_WORDS.partnerSlugTaken : null);

// ---- The staff's tools for listings (migration 58): take one down, correct it on the seller's word, refund its fee ----

/** A listing's number as staff sent it (null: it isn't one). */
export function listingNumber(raw: unknown): number | null {
  const n = Number(body(raw).lotId);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Why, as staff wrote it for the seller: at least a few words (null: not enough). */
export function staffReason(raw: unknown, key: string): string | null {
  const r = cutText(String(body(raw)[key] ?? "").trim(), 500);
  return r.length >= 5 ? r : null;
}

/** What staff are told once a listing is taken down (admin_withdraw_listing's answer). */
export function withdrawnNote(r: unknown): string {
  const n = Number(body(r).bidders) || 0;
  return fill(ACTION_WORDS.withdrawn, { bidders: n > 0 ? fill(ACTION_WORDS.withdrawnBidders, { count: `${n} bidder${n === 1 ? "" : "s"}` }) : "" });
}

/** What staff are told once a fee is refunded (the amount admin_refund_listing_fee put back on the balance). */
export const refundedNote = (amount: unknown) => fill(ACTION_WORDS.refunded, { amount: money(Number(amount) || 0, true) });

/** What staff are told once a fee's refund is made (migration 142), by how it went: done (and where it went), on its way
 *  to the card, or Stripe's words why it couldn't be made. */
export function feeRefundNote(raw: unknown): string {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const amount = money(Number(r.amount) || 0, true);
  if (r.status === "failed") return fill(ACTION_WORDS.feeRefundFailed, { why: typeof r.failure === "string" && r.failure ? r.failure : "it gave no reason" });
  if (r.status === "pending") return fill(ACTION_WORDS.feeRefundPending, { amount });
  const where = r.to === "card" ? ACTION_WORDS.feeRefundToCard : r.to === "account" ? ACTION_WORDS.feeRefundToAccount : ACTION_WORDS.feeRefundToBalance;
  return fill(ACTION_WORDS.feeRefundDone, { amount, where });
}

/** The promotion staff chose to give: a package and extras, only the ones there are (the database cleans it again). */
export function givePlan(raw: unknown): { package: string; extras: string[] } {
  const b = body(raw);
  const pkg = ["basic", "standard", "premium"].includes(String(b.package)) ? String(b.package) : "basic";
  const extras = Array.isArray(b.extras) ? [...new Set(b.extras.map(String).filter((e) => (PLAN_EXTRAS as readonly string[]).includes(e)))].sort() : [];
  return { package: pkg, extras };
}

/** What staff are told once a promotion is given (admin_give_listing's answer, its plan in words). */
export function givenNote(r: unknown): string {
  const name = body(r).name;
  return fill(ACTION_WORDS.given, { plan: typeof name === "string" && name ? name : ACTION_WORDS.givenSomething });
}

/** What staff are told once a listing is corrected (admin_correct_listing's answer). */
export const correctedNote = (r: unknown) => fill(ACTION_WORDS.corrected, { extended: body(r).extended === true ? ACTION_WORDS.correctedExtended : "" });

/** The details staff correct on an open listing, as List an item names them, and the columns each one writes. */
export const CORRECTABLE: Record<string, string[]> = {
  title: ["title"], subtitle: ["subtitle"], description: ["take"], condition: ["condition"], make: ["make"], model: ["model"], variant: ["variant"],
  year: ["year"], odometer: ["odometer"], hours: ["hours"], transmission: ["transmission"], fuel: ["fuel"], colour: ["colour"],
  engine_cc: ["engine_cc"], gvm_kg: ["gvm_kg"], berths: ["berths"], length_m: ["length_m"], lams: ["lams"],
  registration: ["registration", "rego_plate", "rego_state", "rego_expiry"], rego_plate: ["rego_plate"], rego_state: ["rego_state"], rego_expiry: ["rego_expiry"], vin: ["vin"],
  suburb: ["suburb"], postcode: ["postcode"],
};
/** The details with fixed choices, and what each can be ("" is not stated). */
const CHOICES: Record<string, string[]> = { condition: ["", "new", "demo", "used"], lams: ["", "yes", "no"], registration: ["", "registered", "unregistered"] };

/**
 * A correction to an open listing on the seller's word (the seller terms: "tell us straight away and we correct the
 * listing"): the listing's details as they are (its lots row), with what staff changed, checked by List an item's own
 * rules for its details, and the columns that change (only those: nothing else is written). Or what's wrong.
 */
export function correctionInput(lot: Record<string, unknown>, raw: unknown): { error: string } | { row: Record<string, unknown>; note: string; changed: string[] } {
  const b = body(raw), changes = body(b.changes);
  const before = formFromRow(lot);
  const after: Record<string, unknown> = { ...before };
  const changed: string[] = [];
  for (const k of Object.keys(CORRECTABLE)) {
    if (!Object.hasOwn(changes, k) || typeof changes[k] !== "string") continue;
    const v = changes[k] as string;
    if (Object.hasOwn(CHOICES, k) && !CHOICES[k].includes(v)) return { error: ACTION_WORDS.correctChoice };
    if (v === before[k as keyof ListingForm]) continue;
    after[k] = v;
    changed.push(k);
  }
  if (!changed.length) return { error: ACTION_WORDS.correctNothing };
  const note = cutText(String(b.note ?? "").trim(), 500);
  if (note.length < 5) return { error: ACTION_WORDS.correctNote };
  // a business's listing keeps its buyers' rights (migration 112)
  const problem = stepProblem("details", after as unknown as ListingForm, { business: lot.seller_type === "business" });
  if (problem) return { error: problem };
  const full = listingRow(after as unknown as ListingForm) as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const k of changed) for (const col of CORRECTABLE[k]) row[col] = full[col];
  return { row, note, changed };
}

/** A listing's status as staff see it (a listing staff took down says so). */
export const LISTING_STATUS: Record<string, string> = {
  draft: "Draft", scheduled: "Scheduled", live: "Live", referred: "With the seller (below the reserve)", offers: "Taking offers", sold: "Sold", passed: "Didn't sell", cancelled: "Cancelled",
};
export const listingStatus = (status: string, withdrawnAt?: string | null) => (status === "cancelled" && withdrawnAt ? "Taken down" : Object.hasOwn(LISTING_STATUS, status) ? LISTING_STATUS[status] : status);

/** Where a marketplace sale is: the buyer pays the seller directly, and the seller confirms it. */
export function saleState(s: { status?: string | null; buyer_says_paid_at?: string | null; seller_paid_at?: string | null } | null | undefined): string {
  if (!s) return "";
  if (s.status === "cancelled") return "Cancelled";
  if (s.status === "paid" || s.seller_paid_at) return "Paid: the seller confirmed it";
  if (s.buyer_says_paid_at) return "The buyer says they've paid";
  return "Waiting for the buyer to pay the seller";
}
