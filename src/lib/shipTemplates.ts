// Shipping templates, the reference site's way (migration 92; register section 46). A seller's pick-up and shipping under a
// name, set once and used on as many listings as they like (List an item's Shipping step, the templates page, a stock
// file's row), with combined shipping for an item sent with another the buyer's bought from them. Changing a template
// changes every listing on it that can still change; the rest keep theirs until they're relisted. Pure: the new
// website and the API's checks use these rules and words, and the database refuses with the same words
// (shipping_template_save(), shipping_template_delete(), shipping_template_apply()).

import { BLANK_LISTING, cleanShipping, deliveryLines, stepProblem, type ListingForm, type ListingSeller, type Pickup, type ShipOption } from "./listItem.ts";
import { SHIP_DESTS, SHIP_TIMES, type ShipPer } from "./shipping.ts";
import type { Parcel } from "./courier.ts";

/** Templates a seller can have, the longest name, and the most combined shipping can cost. */
export const TEMPLATE_MAX = 20;
export const TEMPLATE_NAME_MAX = 40;
export const COMBINE_MAX = 1000;

/** A template as the API gives it (shipping_templates_of()): with how many of the seller's open listings are on it. */
export interface ShippingTemplate {
  id: number; name: string; pickup: Pickup; ship_free: boolean; shipping: ShipOption[]; ship_arrange: boolean; ship_per: ShipPer;
  combine: number | null; listings?: number; updated_at?: string;
  /** its delivery times (migration 93): the handling time in business days, the order cut-off ("14:00", on the seller's
   *  clock) and how long delivery takes for each shipping option (free shipping's alone), as SHIP_TIMES' keys */
  handling?: number | null; cutoff?: string | null; times?: string[] | null;
  /** what's sent on it goes in (migration 162), for a courier's prices: listings on it take it */
  parcel?: Parcel | null;
}
/** One being made or changed (no id yet when it's new). */
export type TemplateDraft = Omit<ShippingTemplate, "id" | "listings" | "updated_at"> & { id?: number | null };

export const BLANK_TEMPLATE: TemplateDraft = { name: "", pickup: "allowed", ship_free: false, shipping: [], ship_arrange: false, ship_per: "item", combine: null,
  handling: null, cutoff: "12:00", times: [] };

/** The database's own refusals, word for word (the "ship_template:" codes, through errorWords). */
export const TEMPLATE_ERRORS = {
  name: "Give it a name of 2 to 40 letters, numbers and spaces.",
  taken: "You already have a template called that.",
  tooMany: "You can have up to 20 shipping templates.",
  missing: "We couldn't find that template.",
  combineCost: "Enter the combined shipping cost, from $0 to $1,000.",
  combineNeedsCosts: "Combined shipping goes with your shipping costs: add one first.",
  chooseListings: "Choose the listings to use it on.",
  handling: "Choose how many business days you take to send it, from 0 to 10.",
  cutoff: "Choose your order cut-off time.",
  times: "Choose how long delivery takes for each shipping option.",
  to: "Choose where each shipping option delivers to.",
};

/** Whether a template ships (free shipping or its own costs), so it has delivery times. */
export const templateShips = (t: Partial<TemplateDraft>): boolean => t.pickup !== "must" && (!!t.ship_free || cleanShipping(t.shipping).length > 0);
/** How many delivery times a template needs: free shipping's one, else one for each shipping cost. */
export const timesNeeded = (t: Partial<TemplateDraft>): number => (t.ship_free ? 1 : cleanShipping(t.shipping).length);
/** Its delivery times as the editor keeps them, one for each row on the page: a cost still being typed (no name yet, say)
 *  has its place too, so a time chosen before the name is never lost. */
export const timeRows = (t: Partial<TemplateDraft>): string[] =>
  Array.from({ length: t.ship_free ? 1 : Array.isArray(t.shipping) ? t.shipping.length : 0 }, (_, i) => String(t.times?.[i] ?? ""));

/** A template's name tidied the way it's kept: one space between words. */
export const templateName = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();

/** A template as List an item's form, to check and tidy its pick-up and shipping as a listing's are. */
export function templateForm(t: Partial<TemplateDraft>): ListingForm {
  return { ...BLANK_LISTING, pickup: t.pickup || "allowed", shipping: Array.isArray(t.shipping) ? t.shipping : [], ship_free: !!t.ship_free,
    ship_arrange: !!t.ship_arrange, ship_per: t.ship_per === "order" ? "order" : "item", pay_methods: ["bank"] };
}

/** What's wrong with a template before it's sent (null when it can go): its name, then its pick-up and shipping as List
 *  an item's Shipping step checks a listing's (a business's shipping options say nothing taking away its buyers' rights,
 *  since its listings show them: migration 116), then combined shipping. */
export function templateProblem(t: Partial<TemplateDraft>, seller?: ListingSeller): string | null {
  if (!/^[A-Za-z0-9 ]{2,40}$/.test(templateName(t.name))) return TEMPLATE_ERRORS.name;
  const shipping = stepProblem("delivery", templateForm(t), seller);
  if (shipping) return shipping;
  if (t.combine != null) {
    const n = Number(t.combine);
    if (!Number.isFinite(n) || n < 0 || n > COMBINE_MAX || Math.round(n * 100) / 100 !== n) return TEMPLATE_ERRORS.combineCost;
    if (t.pickup === "must" || t.ship_free || !cleanShipping(t.shipping).length) return TEMPLATE_ERRORS.combineNeedsCosts;
  }
  // its delivery times, which a template that ships needs (the reference site's Shipping Templates ask for them)
  if (templateShips(t)) {
    const h = Number(t.handling);
    if (t.handling == null || !Number.isInteger(h) || h < 0 || h > 10) return TEMPLATE_ERRORS.handling;
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(t.cutoff ?? ""))) return TEMPLATE_ERRORS.cutoff;
    const times = Array.isArray(t.times) ? t.times : [];
    if (times.length !== timesNeeded(t) || times.some((k) => !SHIP_TIMES.some(([key]) => key === k))) return TEMPLATE_ERRORS.times;
    // and where each shipping cost delivers to (migration 94: the reference site's "Select the shipping destination")
    if (!t.ship_free && (Array.isArray(t.shipping) ? t.shipping : []).some((o) => !SHIP_DESTS.includes(String(o?.to ?? "")))) return TEMPLATE_ERRORS.to;
  }
  return null;
}

/** What a template says, as a listing on it would (its pick-up, free shipping, each cost, combined shipping, shipping
 *  arranged after the sale), and on a listing of several, whether each cost is each item's or the order's. The cut-off is
 *  on the clock of the seller's own state, where their listings usually are. */
export function templateLines(t: Partial<TemplateDraft>, state?: string | null): string[] {
  const out = deliveryLines({ pickup: t.pickup, shipping: t.shipping, ship_free: t.ship_free, ship_arrange: t.ship_arrange, ship_per: t.ship_per, ship_combine: t.combine,
    ship_handling: t.handling, ship_cutoff: t.cutoff, ship_times: t.times, clock: state });
  if (t.pickup !== "must" && !t.ship_free && cleanShipping(t.shipping).length) out.push(TEMPLATES_PAGE.perLine(t.ship_per === "order" ? "order" : "item"));
  return out;
}

const n1 = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n.toLocaleString("en-AU")} ${many}`);
/** "Its listing keeps its", "Its 3 listings keep their". */
const keeps = (n: number) => (n === 1 ? "Its listing keeps its" : `Its ${n1(n, "listing", "listings")} keep their`);

/** The templates page's words (/sell/shipping-templates), and choosing one in List an item. */
export const TEMPLATES_PAGE = {
  title: "Shipping templates",
  loading: "Loading…",
  failed: "We couldn't load your shipping templates.",
  again: "Try again",
  lede: "Set your pick-up and shipping once, under a name, and use it on as many listings as you like. "
    + "Change a template and every listing on it that hasn't had a bid or a sale changes too. The rest keep their shipping until they're relisted.",
  back: "My listings",
  /** the way to them from My listings, List an item's Shipping step and the apps' My listings */
  link: "Shipping templates ›",
  none: "No templates yet. Make one for each way you usually send things, like a courier parcel or a pallet.",
  make: "New template",
  max: `You can have up to ${TEMPLATE_MAX} templates.`,
  edit: "Edit",
  remove: "Delete",
  removeAsk: (n: number) => (n ? `Delete it? ${keeps(n)} shipping as it is now.` : "Delete it?"),
  removeYes: "Yes, delete it",
  removing: "Deleting…",
  keep: "Keep it",
  name: "Name",
  nameHint: "Letters, numbers and spaces, like Courier parcel.",
  combine: "Combined shipping",
  combineOn: "Offer combined shipping",
  combineHint: "A lower price for an item sent with another the buyer's bought from you and hasn't paid for yet ($0 for free). "
    + "Buyers see \"Combine with another item you've bought from this seller\", and it goes to the other item's address.",
  combineCost: "Combined shipping cost",
  save: "Save template",
  saving: "Saving…",
  cancel: "Cancel",
  on: (n: number) => (n ? `On ${n1(n, "listing", "listings")}` : "Not on any listings yet"),
  // delivery times (migration 93): the reference site's handling time, order cut-off and each option's delivery time
  times: "Delivery times",
  timesLead: "Buyers see when it's likely to arrive: your handling time, then the delivery time of the way they choose. Business days only, without public holidays.",
  /** the boxes of a shipping cost: what it's for, and its price */
  where: "What it's for",
  cost: "Cost",
  /** how a listing on it reads, under the editor */
  reads: "How it reads",
  handling: "Handling time",
  handlingHint: "How long you take to send it once the payment's in your account: packing it and getting it to the courier or the post.",
  choose: "Choose…",
  cutoff: "Order cut-off",
  cutoffHint: "A payment in by this time on a business day counts from that day, on your listing's state's time.",
  time: "Delivery time",
  freeTime: "Delivery time for free shipping",
  // destinations (migration 94): the reference site's "Shipping costs by destination"
  dest: "Delivers to",
  destLead: "Where each cost goes: Australia-wide, or one state or territory. Buyers in search see the cheapest that reaches them, with its delivery time.",
  perLine: (per: ShipPer) => (per === "order" ? "On a listing of several, each shipping cost is once for the order" : "On a listing of several, each shipping cost is for each item"),
  saved: (changed: number, kept: number) => `Saved.${changed ? ` ${n1(changed, "listing", "listings")} changed with it.` : ""}${kept
    ? ` ${n1(kept, "listing", "listings")} with a bid or a sale ${kept === 1 ? "keeps its" : "keep their"} shipping until ${kept === 1 ? "it's" : "they're"} relisted.` : ""}`,
  deleted: (n: number) => `Deleted.${n ? ` ${keeps(n)} shipping as it was.` : ""}`,
  use: "Use on listings",
  useTitle: (name: string) => `Use ${name} on your listings`,
  useLead: "Tick the listings to put on it. Those with a bid or a sale keep their own shipping.",
  useGo: (n: number) => `Use it on ${n1(n, "listing", "listings")}`,
  used: (applied: number, kept: number) => `${applied ? `${n1(applied, "listing", "listings")} put on it.` : "No listings changed."}${kept
    ? ` ${n1(kept, "listing", "listings")} with a bid or a sale ${kept === 1 ? "keeps its" : "keep their"} own shipping.` : ""}`,
  noListings: "You've no open listings to put on it yet.",
  cant: "Has a bid or a sale",
  onIt: "On it",
  onOther: (name: string) => `On ${name}`,
  draft: "Draft",
  all: "Tick all",
  // List an item's Shipping step
  pick: "Use a shipping template",
  pickNone: "None: set it here",
  pickOn: (name: string) => `On your template ${name}. Change anything here and it comes off the template.`,
  manage: "Your shipping templates ›",
};
