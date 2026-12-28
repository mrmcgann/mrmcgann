// Dealer services (migrations 107 and 160; register section 60): the reference site's Dealer Services, the services a business offers
// beside what it sells (its workshop, parts, trade-ins, finance, warranties and insurance), on its store's page and every
// one of its listings, while its store is on show with an Enhanced, Premium or Ultimate dealer package. Each is a tile:
// "View" opens the business's own page about it; without one, a buyer on an asking-price listing asks about it in their
// email to the business. A workshop shows its motor vehicle repairer licence number, which it has to have in New South
// Wales, Western Australia and the ACT (register section 114). Words and checks, pure: both websites, the apps (shared.json "stores"), and the database's own
// rules and refusals word for word (tests/unit/services.test.mjs).
import { WARRANTY_RIGHTS } from "./listing.ts";
import { STATE_PLACES } from "./stores.ts";

export type DealerServiceKey = "workshop" | "parts" | "trade_ins" | "finance" | "warranties" | "insurance";
/** A service as a business keeps it (stores.services): which, its own page about it, or none, and a workshop's licence. */
export interface DealerService { kind: string; link: string | null; licence?: string | null }

/** The services, in the reference site's order (dealer_service_kinds()): each one's name on its tile, and what it's about in a
 *  sentence ("Ask about servicing"). */
export const DEALER_SERVICES: { key: DealerServiceKey; name: string; about: string }[] = [
  { key: "workshop", name: "Workshop & servicing", about: "servicing" },
  { key: "parts", name: "Parts & accessories", about: "parts and accessories" },
  { key: "trade_ins", name: "Trade-ins", about: "trade-ins" },
  { key: "finance", name: "Finance", about: "finance" },
  { key: "warranties", name: "Warranties", about: "warranties" },
  { key: "insurance", name: "Insurance", about: "insurance" },
];

/** A link to the business's own page about a service (dealer_service_link_ok()): https, a web address whose name has a
 *  dot in it (no port, no user name), the characters a web address is written with, up to 200 in all. */
export const SERVICE_LINK_MAX = 200;
export const SERVICE_LINK = /^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}([/?#][A-Za-z0-9._~:/?#@!$&'()*+,;=%-]*)?$/;
export const serviceLinkOk = (link: string) => link.length <= SERVICE_LINK_MAX && SERVICE_LINK.test(link);

/** Where a business that repairs vehicles has to hold a licence and show its number when it advertises
 *  (repair_licence_states()), and how a licence number is written (repair_licence_ok()): 3 to 60 characters, with a number
 *  in it. */
export const REPAIR_LICENCE_STATES = ["NSW", "WA", "ACT"];
export const REPAIR_LICENCE_MAX = 60;
export const REPAIR_LICENCE = /^[A-Za-z0-9][A-Za-z0-9 &'().,/-]*$/;
export const repairLicenceOk = (licence: string) => licence.length >= 3 && licence.length <= REPAIR_LICENCE_MAX && /[0-9]/.test(licence) && REPAIR_LICENCE.test(licence);
/** Whether a workshop there has to give one. */
export const repairLicenceNeeded = (state: string | null | undefined) => REPAIR_LICENCE_STATES.includes(String(state ?? ""));

/** What the database says when it won't keep them (dealer_services_clean(): dealer_services:…), word for word. */
export const SERVICE_ERRORS = {
  shape: "Your services didn't come through, so try again.",
  kind: "Choose from the services listed.",
  once: "Each service is listed once.",
  long: "Each link is up to 200 characters.",
  link: "Start each link with https://, to its page on your own website.",
  licence: "Check your repairer licence number: it has a number in it, and it's up to 60 characters.",
  /** a workshop where one's needed (ship_place()) */
  licenceNeeded: (state: string) => `A workshop in ${STATE_PLACES[state] ?? state} shows its motor vehicle repairer licence number, so add yours.`,
  /** a store with a workshop moving to one (stores_workshop_licence()) */
  licenceMove: (state: string) => `A workshop in ${STATE_PLACES[state] ?? state} shows its motor vehicle repairer licence number. Add yours on Dealer services, then change your state.`,
};

/** What's wrong with a business's services before they're saved (null when they're fine): dealer_services_clean()'s
 *  rules, in its words, then the licence its state asks a workshop for. Links and licences are read as it reads them:
 *  spaces either side don't count, and empty is none. */
export function servicesProblem(list: unknown, state?: string | null): string | null {
  if (list == null) return null;
  if (!Array.isArray(list)) return SERVICE_ERRORS.shape;
  const seen = new Set<string>();
  for (const e of list as unknown[]) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return SERVICE_ERRORS.shape;
    const kind = (e as { kind?: unknown }).kind;
    if (typeof kind !== "string" || !DEALER_SERVICES.some((s) => s.key === kind)) return SERVICE_ERRORS.kind;
    if (seen.has(kind)) return SERVICE_ERRORS.once;
    seen.add(kind);
    const raw = (e as { link?: unknown }).link;
    const link = raw == null ? "" : String(raw).trim();
    if (link.length > SERVICE_LINK_MAX) return SERVICE_ERRORS.long;
    if (link && !SERVICE_LINK.test(link)) return SERVICE_ERRORS.link;
    const licence = licenceClean((e as { licence?: unknown }).licence);
    if (kind === "workshop" && licence && !repairLicenceOk(licence)) return SERVICE_ERRORS.licence;
  }
  const workshop = (list as { kind?: unknown; licence?: unknown }[]).find((e) => e.kind === "workshop");
  if (workshop && repairLicenceNeeded(state) && !licenceClean(workshop.licence)) return SERVICE_ERRORS.licenceNeeded(String(state));
  return null;
}

const licenceClean = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");

/** The tiles' words, wherever they show (a store's page, a listing's About the dealer, the apps). */
export const SERVICE_WORDS = {
  title: "Dealer services",
  /** a tile with a link: the business's own page about it */
  view: "View",
  /** a tile without one, on a listing whose email it fills in */
  ask: (about: string) => `Ask about ${about}`,
  askText: (about: string) => `Hi, I'd like to ask about ${about}.`,
  /** a tile without one anywhere else */
  askThem: "Ask them about it",
  /** under a workshop's */
  licence: "Repairer licence {number}",
  /** beside a business's warranties: what a buyer has without one */
  warranty: WARRANTY_RIGHTS,
};

export interface ServiceTile { key: DealerServiceKey; name: string; about: string; link: string | null; licence?: string }
/** A business's services as its tiles show them: the reference site's order, each one's name and words, and its link while it's
 *  one the database would keep (anything else shows as a tile to ask about). */
export function serviceTiles(list: DealerService[] | null | undefined): ServiceTile[] {
  const given = new Map((Array.isArray(list) ? list : []).filter((s) => s && typeof s.kind === "string").map((s) => [s.kind, s]));
  return DEALER_SERVICES.filter((s) => given.has(s.key)).map((s) => {
    const link = String(given.get(s.key)?.link ?? "").trim(), licence = s.key === "workshop" ? licenceClean(given.get(s.key)?.licence) : "";
    return { ...s, link: link && serviceLinkOk(link) ? link : null, ...(licence && repairLicenceOk(licence) ? { licence } : {}) };
  });
}
