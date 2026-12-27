// Searching near a place (migration 123; docs/legal-basis.md section 71): within a distance of a suburb or postcode, the
// way Australian sites search (eBay's "within 50 km" of your postcode, with "Distance: nearest first" and how far away each
// item is; carsales' postcode and radius), beside the reference site's Location (the state). Every listing has its suburb, state and
// postcode, so the database gives it a point; a search's place is in its address only. The words and rules here are both
// websites' and, through shared.json (search.near), both apps'; the API's are Search/SearchFilters.cs and Words.cs.

/** The distances to choose from (the database's search_within()), and what's used when none is chosen (eBay's 50 km). */
export const NEAR_WITHIN: [string, string][] = [10, 25, 50, 100, 250, 500].map((k) => [String(k), `Within ${k} km`]);
export const NEAR_DEFAULT = "50";
/** "Nearest first": only offered while a search is near a place (sortsFor()). */
export const NEAR_SORT: [string, string] = ["near", "Nearest first"];

const NEAR_RX = /^(?:([A-Za-z][A-Za-z0-9 '’.()-]{1,59}), (QLD|NSW|VIC|WA|SA|TAS|ACT|NT) )?(\d{4})$/i;

/** A place to search near, as the address writes it: a suburb, its state and postcode ("Toowoomba, QLD 4350", as the
 *  suggestions give it), or a postcode alone ("4350", its suburbs' middle); anything else is nothing. */
export function cleanNear(v: string): string | null {
  const m = NEAR_RX.exec(v.replace(/\s+/g, " ").trim());
  if (!m) return null;
  return m[1] ? `${m[1].trim()}, ${m[2].toUpperCase()} ${m[3]}` : m[3];
}
// Districts (migration 127; docs/legal-basis.md section 74): a state's local council areas, as the reference site's Refine has its
// districts inside a region. The list itself is districts.ts (only Refine carries it); the address has a district's name,
// written as the list writes it ("Toowoomba", "Norwood, Payneham & St Peters"), and only with its state.
const DISTRICT_RX = /^[A-Za-z][A-Za-z ',&-]{0,58}[A-Za-z]$/;
/** A district as the address writes it, its spaces tidied; anything else is nothing (one there isn't matches nothing). */
export function cleanDistrict(v: string): string | null {
  const d = v.replace(/\s+/g, " ").trim();
  return DISTRICT_RX.test(d) ? d : null;
}
/** A distance chosen, or the one used when none is. */
export const nearWithin = (within?: string | null): string => (NEAR_WITHIN.some(([k]) => k === within) ? within! : NEAR_DEFAULT);
const LINE = "Within {km} km of {near}";
/** The search's place in words, for its chip, its saved name and Refine's Location: "Within 50 km of Toowoomba, QLD 4350". */
export const nearLine = (near: string, within?: string | null): string => LINE.replace("{km}", nearWithin(within)).replace("{near}", near);

// a card's own words, apart from the rest (every card has them; the rest come with Refine)
const AWAY = "{km} km away";
const UNDER = "Under 1 km away";
/** How far a listing is from the place searched near, on its card (eBay's, carsguide's): "12 km away", "Under 1 km away". */
export function distanceLine(km: number | null | undefined): string {
  if (km == null || !Number.isFinite(km) || km < 0) return "";
  return km < 1 ? UNDER : AWAY.replace("{km}", Math.round(km).toLocaleString("en-AU"));
}

/** A place to pick as someone types (GET /api/places?q=): a suburb, or a postcode in full on its own (no name). */
export interface Place { name: string | null; state: string; postcode: string; label: string }
/** What a suggestion says: the suburb as it's written, or "Postcode 4350" for a postcode on its own. */
export const placeLine = (p: Place): string => (p.name ? p.label : NEAR_WORDS.postcode.replace("{pc}", p.postcode));

// Pick-up near me (migration 125; docs/legal-basis.md section 73): the apps' (never the website's, as the reference site's isn't),
// from where the phone is. The phone's place is rounded to two decimal places (about a kilometre: the reference site limits its own to
// "±1000m") and sent once, with nobody's name on it, to find the nearest suburb (POST /api/places/nearest); that suburb is
// then searched near as if it had been typed, with only listings that can be picked up (pickup=1, "Pick-up available").
// Where the phone was is kept nowhere: not by the API, not by the database, not on the phone.

/** A coordinate as the apps send it: two decimal places (about a kilometre), halves away from zero. */
export const nearMeRound = (x: number): number => (Number.isFinite(x) ? (Math.sign(x) * Math.round(Math.abs(x) * 100)) / 100 : NaN);

export const NEAR_ME = {
  button: "Pick-up near me",
  finding: "Finding where you are…",
  note: "Uses where your phone is, roughly, just this once to find the nearest suburb. We don't keep it.",
  /** location is off on the phone, or not allowed for the app */
  off: "Location is off. Turn it on for Tyrebiter in your phone's settings to use Pick-up near me.",
  settings: "Open settings",
  failed: "We couldn't tell where you are. Try again, or type a suburb or postcode.",
  /** the API's answer when the phone's further than 500 km from any suburb (place_near_max()) */
  none: "We couldn't find a suburb near you. Pick-up near me works in Australia, so type a suburb or postcode instead.",
};

export const NEAR_WORDS = {
  title: "Near a suburb or postcode",
  placeholder: "Suburb or postcode",
  distance: "Distance",
  postcode: "Postcode {pc}",
  /** typed but not chosen, and nothing matches */
  none: "We can't find that suburb or postcode.",
  /** typed but not chosen, with a few to choose from */
  pick: "Choose a suburb or postcode from the list.",
  clear: "Search everywhere",
  /** nearLine()'s sentence */
  line: LINE,
  hint: "Distances are from the middle of each suburb, as the crow flies.",
  away: AWAY,
  under: UNDER,
  searching: "Finding places…",
};
