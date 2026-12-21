// Shipping templates, the Trade Me way (migration 92; register section 46). A seller's pick-up and shipping under a
// name, set once and used on as many listings as they like (List an item's Shipping step, the templates page, a stock
// file's row), with combined shipping for an item sent with another the buyer's bought from them. Changing a template
// changes every listing on it that can still change; the rest keep theirs until they're relisted. Pure: the new
// website and the API's checks use these rules and words, and the database refuses with the same words
// (shipping_template_save(), shipping_template_delete(), shipping_template_apply()).

import { BLANK_LISTING, cleanShipping, deliveryLines, stepProblem, type ListingForm, type Pickup, type ShipOption } from "./listItem.ts";
import type { ShipPer } from "./shipping.ts";

/** Templates a seller can have, the longest name, and the most combined shipping can cost. */
export const TEMPLATE_MAX = 20;
export const TEMPLATE_NAME_MAX = 40;
export const COMBINE_MAX = 1000;

/** A template as the API gives it (shipping_templates_of()): with how many of the seller's open listings are on it. */
export interface ShippingTemplate {
  id: number; name: string; pickup: Pickup; ship_free: boolean; shipping: ShipOption[]; ship_arrange: boolean; ship_per: ShipPer;
  combine: number | null; listings?: number; updated_at?: string;
}
/** One being made or changed (no id yet when it's new). */
export type TemplateDraft = Omit<ShippingTemplate, "id" | "listings" | "updated_at"> & { id?: number | null };

export const BLANK_TEMPLATE: TemplateDraft = { name: "", pickup: "allowed", ship_free: false, shipping: [], ship_arrange: false, ship_per: "item", combine: null };

/** The database's own refusals, word for word (the "ship_template:" codes, through errorWords). */
export const TEMPLATE_ERRORS = {
  name: "Give it a name of 2 to 40 letters, numbers and spaces.",
  taken: "You already have a template called that.",
  tooMany: "You can have up to 20 shipping templates.",
  missing: "We couldn't find that template.",
  combineCost: "Enter the combined shipping cost, from $0 to $1,000.",
  combineNeedsCosts: "Combined shipping goes with your shipping costs: add one first.",
  chooseListings: "Choose the listings to use it on.",
};

/** A template's name tidied the way it's kept: one space between words. */
export const templateName = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();

/** A template as List an item's form, to check and tidy its pick-up and shipping as a listing's are. */
export function templateForm(t: Partial<TemplateDraft>): ListingForm {
  return { ...BLANK_LISTING, pickup: t.pickup || "allowed", shipping: Array.isArray(t.shipping) ? t.shipping : [], ship_free: !!t.ship_free,
    ship_arrange: !!t.ship_arrange, ship_per: t.ship_per === "order" ? "order" : "item", pay_methods: ["bank"] };
}

/** What's wrong with a template before it's sent (null when it can go): its name, then its pick-up and shipping as List
 *  an item's Shipping step checks a listing's, then combined shipping. */
export function templateProblem(t: Partial<TemplateDraft>): string | null {
  if (!/^[A-Za-z0-9 ]{2,40}$/.test(templateName(t.name))) return TEMPLATE_ERRORS.name;
  const shipping = stepProblem("delivery", templateForm(t));
  if (shipping) return shipping;
  if (t.combine != null) {
    const n = Number(t.combine);
    if (!Number.isFinite(n) || n < 0 || n > COMBINE_MAX || Math.round(n * 100) / 100 !== n) return TEMPLATE_ERRORS.combineCost;
    if (t.pickup === "must" || t.ship_free || !cleanShipping(t.shipping).length) return TEMPLATE_ERRORS.combineNeedsCosts;
  }
  return null;
}

/** What a template says, as a listing on it would (its pick-up, free shipping, each cost, combined shipping, shipping
 *  arranged after the sale), and on a listing of several, whether each cost is each item's or the order's. */
export function templateLines(t: Partial<TemplateDraft>): string[] {
  const out = deliveryLines({ pickup: t.pickup, shipping: t.shipping, ship_free: t.ship_free, ship_arrange: t.ship_arrange, ship_per: t.ship_per, ship_combine: t.combine });
  if (t.pickup !== "must" && !t.ship_free && cleanShipping(t.shipping).length) out.push(TEMPLATES_PAGE.perLine(t.ship_per === "order" ? "order" : "item"));
  return out;
}

const n1 = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n.toLocaleString("en-AU")} ${many}`);

/** The templates page's words (/sell/shipping-templates), and choosing one in List an item. */
export const TEMPLATES_PAGE = {
  title: "Shipping templates",
  loading: "Loading…",
  failed: "We couldn't load your shipping templates.",
  again: "Try again",
  lede: "Set your pick-up and shipping once, under a name, and use it on as many listings as you like, the way Trade Me's Shipping Templates work. "
    + "Change a template and every listing on it that hasn't had a bid or a sale changes too. The rest keep their shipping until they're relisted.",
  back: "My listings",
  none: "No templates yet. Make one for each way you usually send things, like a courier parcel or a pallet.",
  make: "New template",
  max: `You can have up to ${TEMPLATE_MAX} templates.`,
  edit: "Edit",
  remove: "Delete",
  removeAsk: (n: number) => (n ? `Delete it? ${n === 1 ? "Its listing keeps its" : `Its ${n} listings keep their`} shipping as it is now.` : "Delete it?"),
  removeYes: "Yes, delete it",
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
  perLine: (per: ShipPer) => (per === "order" ? "On a listing of several, each shipping cost is once for the order" : "On a listing of several, each shipping cost is for each item"),
  saved: (changed: number, kept: number) => `Saved.${changed ? ` ${n1(changed, "listing", "listings")} changed with it.` : ""}${kept
    ? ` ${n1(kept, "listing", "listings")} with a bid or a sale ${kept === 1 ? "keeps its" : "keep their"} shipping until ${kept === 1 ? "it's" : "they're"} relisted.` : ""}`,
  deleted: (n: number) => `Deleted.${n ? ` ${n === 1 ? "Its listing keeps its" : `Its ${n} listings keep their`} shipping as it was.` : ""}`,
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
