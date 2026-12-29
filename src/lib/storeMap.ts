// A map on each business's page and its listings (build 16; migration 166; register section 120), as the reference site's
// dealers have: the business drops its own pin where it is, and buyers see it on a map, closer or further out, with a
// button for directions. The map is ours, drawn by our own API from OpenStreetMap's data (api/src/Tyrebiter.Api/Maps), so
// a page never loads anything from a map company and nobody's told who's looking; "Get directions" is a link, opened only
// when it's pressed. Words, sizes and the pin's rules, pure: the website, the API and both apps (shared.json "map"), and
// the database's own refusals word for word (tests/unit/storemap.test.mjs).

/** Where a business's pin is, to about a metre (stores.lat, stores.lng). */
export interface StorePin { lat: number; lng: number }
/** A pin with the address it's for, as a business's listing carries it (store_pin()). */
export interface PinPlace extends StorePin { street: string | null; suburb: string | null; state: string | null; postcode: string | null }
/** One picture of the map in both looks: the website shows the light one, the apps whichever the phone is set to. */
export interface MapStep { light: string; dark: string }
/** A business's map as the API gives it: where the pin is, and a picture for each step, the closest first (none while there's
 *  no map to draw from: its address and directions still show). */
export interface StoreMap extends StorePin { steps: MapStep[] }

/** How close each step is, a map's usual zoom: the gate and the numbers beside it, the streets around, the suburbs around,
 *  and the whole city. It opens on the streets around. */
export const MAP_STEPS = [17, 15, 12.5, 10];
export const MAP_START = 1;
/** Each picture's size in points, at three pixels a point. The pin points at its exact middle, so a page shows as much of the
 *  middle as it has room for and the names on it stay the size they were drawn. */
export const MAP_PICTURE = { width: 720, height: 400, scale: 3 };

/** What a business's page and its listings say about where it is. */
export const MAP_WORDS = {
  /** on its own page */
  title: "Where to find us.",
  directions: "Get directions",
  closer: "Closer",
  further: "Further out",
  /** each step, for anyone who can't see the map change */
  steps: ["Showing the business and the numbers around it", "Showing the streets around it", "Showing the suburbs around it", "Showing the whole city or region"],
  /** what the map shows, for anyone who can't see it: its address says the rest */
  alt: (name: string) => `Map with a pin on ${name}`,
  /** OpenStreetMap asks for its credit beside every map made from it */
  credit: "© OpenStreetMap",
  creditHref: "https://www.openstreetmap.org/copyright",
  /** a listing that isn't kept there */
  elsewhere: (where: string) => `This listing is in ${where}, not at this address. Ask them where you can see it.`,
};

/** A pin as every maps app reads it: "-27.74212,153.22877". */
export const pinText = (p: StorePin) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
/** Directions to a pin, on Google Maps: the website's and the Android app's (its own app opens them on a phone that has it).
 *  The iPhone app's are Apple Maps', which every iPhone has. */
export const directionsHref = (p: StorePin) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(pinText(p))}`;

/** The place itself on Google Maps, for our team checking a pin against its address. */
export const placeHref = (p: StorePin) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pinText(p))}`;

/** What a business's map says about a listing kept somewhere else: a different suburb or state, or nothing. */
export function elsewhereLine(listing: { suburb?: string | null; state?: string | null }, pin: { suburb?: string | null; state?: string | null }): string {
  const suburb = String(listing.suburb ?? "").trim(), state = String(listing.state ?? "").trim();
  if (!suburb || !state) return "";
  if (suburb.toLowerCase() === String(pin.suburb ?? "").trim().toLowerCase() && state.toUpperCase() === String(pin.state ?? "").trim().toUpperCase()) return "";
  return MAP_WORDS.elsewhere(`${suburb}, ${state}`);
}

// ---------- putting the pin on the map (Your store) ----------

/** The address a pin's for, to tell whether it's changed (typed the same way): nothing while some of it's missing. */
export function pinAddress(f: { street?: string | null; suburb?: string | null; state?: string | null; postcode?: string | null }): string {
  const parts = [f.street, f.suburb, f.state, f.postcode].map((x) => String(x ?? "").trim().toLowerCase().replace(/\s+/g, " "));
  return parts.every(Boolean) ? parts.join("|") : "";
}

// Where a place is on the flat map every web map uses (Web Mercator), as shares of the whole world (Maps/MapPainter.cs' Flat).
const flatX = (lng: number) => (lng + 180) / 360;
const flatY = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
/** The whole world's width at a zoom, in points. */
const world = (zoom: number) => 256 * 2 ** zoom;

/** The middle of the map once it's been dragged so far (in points: right and down count up) at a zoom. */
export function dragged(at: StorePin, dx: number, dy: number, zoom: number): StorePin {
  const x = flatX(at.lng) - dx / world(zoom), y = flatY(at.lat) - dy / world(zoom);
  return { lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, lng: x * 360 - 180 };
}
/** Where a picture of the map sits while the map's moved on from it, before its own picture comes: how far off the middle it
 *  is (in points) and how much bigger or smaller. */
export function drawnAt(picture: StorePin & { zoom: number }, at: StorePin, zoom: number): { x: number; y: number; scale: number } {
  return { x: (flatX(picture.lng) - flatX(at.lng)) * world(zoom), y: (flatY(picture.lat) - flatY(at.lat)) * world(zoom), scale: 2 ** (zoom - picture.zoom) };
}
/** A pin as it's kept: to about a metre. */
export const pinKept = (p: StorePin): StorePin => ({ lat: Math.round(p.lat * 1e5) / 1e5, lng: Math.round(p.lng * 1e5) / 1e5 });
/** The pin as it's drawn over a map being moved: Maps/MapPainter.cs' own, its point at 0,0. */
export const PIN_PATH = "M0 0C-1.6 -7.4 -15 -13.6 -15 -26.6A15 15 0 0 1 15 -26.6C15 -13.6 1.6 -7.4 0 0Z";

/** How far from the middle of its suburb a pin can be, in kilometres (store_pin_limits()). */
export const PIN_LIMITS = { km: 100 };
/** How close the map opens when a pin's being put on: on its number, its street, or somewhere in its suburb. */
export const PIN_ZOOM = { min: 9, max: 19, number: 18, street: 17, suburb: 14 };
/** The picture it's moved over: bigger than the space it shows in, so there's more map as it's dragged. */
export const PIN_PICTURE = { width: 1080, height: 720, scale: 2 };

/** What the database says when it won't keep a pin (store_pin_put(): bad_pin:…; our team's: store_pin:…), word for word. */
export const PIN_ERRORS = {
  shape: "Your pin didn't come through, so put it on the map again.",
  address: "Add your street address, suburb, state and postcode, then put your pin on the map.",
  far: (suburb: string) => `Your pin is a long way from ${suburb}, so move it to where your business is.`,
  /** our team's, for a business without one */
  none: "That business has no pin on the map.",
};
/** What the API says while a pin's being put on. */
export const PIN_SAID = {
  off: "We can't show the map right now. Your address still shows on your page. Try again later.",
  busy: "The map's busy. Try again in a moment.",
  hour: "That's a lot of map for an hour. Try again in a while.",
  nothing: "There's no map there. Move it back towards your suburb.",
  where: "We can't find that suburb and postcode. Check them, then try again.",
  business: "Only a business can put its pin on the map.",
};
export const PIN_PAGE = {
  title: "Your business on the map",
  lede: "Buyers see a map with your pin on it, on your store's page and on your listings, with a button for directions.",
  needs: "Add your street address, suburb, state and postcode above, then you can put your pin on the map.",
  put: "Put my business on the map",
  finding: "Finding your street…",
  /** where it starts from (the API's find): only somewhere to start, never where we say the business is */
  found: {
    number: "We've started at your street number. Drag the map until the pin's on your gate or front door.",
    street: "We've started on your street. Drag the map until the pin's on your gate or front door.",
    suburb: "We couldn't find your street, so we've started in your suburb. Drag the map until the pin's on your gate or front door.",
  } as Record<string, string>,
  move: "Drag the map until the pin's on your gate or front door.",
  keys: "The arrow keys move the map too, and + and − bring it closer or further out.",
  /** the map itself, for anyone who can't see it */
  label: "Map to put your pin on",
  loading: "Loading the map…",
  moved: "Your address has changed, so put your pin on the new place.",
  again: "Start again from my address",
  remove: "Take my pin off the map",
  removed: "Your pin's off. Press Save to keep it that way.",
  save: "It goes on the map when you save your store.",
};
