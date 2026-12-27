// Hotspots on 360° spins (migration 144; register section 93): the reference site's 360° spins "feature hotspots" (its
// guide: "Highlight key selling points with feature hotspots"; hotspot colours are set by the hotspot's type). A business
// that makes spins puts labelled spots on a listing's spin of the outside and on its 360° photo of the inside: each a
// feature, or wear or damage, with what it shows, a little more about it, and one of the listing's own photos of it if it
// likes. On the outside a spot is placed on one of the spin's pictures and can be followed round as it turns (each place
// a picture on from where it was placed, and its share across and down), drawn in a straight line between them; on the
// inside it's a point on the photo (degrees round from its middle, and up: insideProject() in insides.ts draws it). The
// limits are word for word with the database's spot_limits() (tests/unit/spinspots.test.mjs); the sums are the viewers'
// on the website and in both apps (app.json's spotAt cases). Pure.
import { hasContact } from "./listItem.ts";
import { LISTING_WORDS, STORE_WORDS_WHERE, excludesRights } from "./listingWords.ts";

export const SPOT_LIMITS = {
  /** a spin's hotspots, and the inside's, each */
  max: 12,
  /** what it shows (2 to 60 characters) and more about it (300) */
  labelMin: 2, labelMax: 60, noteMax: 300,
  /** an outside hotspot's places: 5 pictures at most, each within a quarter of the way round of where it's placed */
  points: 5, reach: 0.25,
  /** an inside hotspot: no more than 85 degrees up or down */
  pitchMax: 85,
} as const;

export type SpotKind = "feature" | "damage";
export type SpotPlace = "outside" | "inside";

/** Each kind's name and colour (the design's own tokens: --blue and --urgent; the apps' palettes have the same), set by
 *  its kind as the reference site's are. */
export const SPOT_KINDS: Record<SpotKind, { name: string; colour: "blue" | "urgent" }> = {
  feature: { name: "Feature", colour: "blue" },
  damage: { name: "Wear or damage", colour: "urgent" },
};
export const SPOT_KIND_KEYS: readonly SpotKind[] = ["feature", "damage"];

/** One of an outside hotspot's places: d pictures on from the one it's placed on (0 is that one), its share across (x) and
 *  down (y) the picture. */
export interface SpotPoint { d: number; x: number; y: number }

/** A hotspot as a listing shows it (GET /api/lots/{id}: spin.spots on the outside, spin.inside.spots on the inside), its
 *  photo's address if it has one, and its YouTube video's id if it has one (as a listing's video is kept: migration 124). */
export interface ListingSpot {
  id: number; kind: SpotKind; label: string; note: string | null; photo: string | null; video?: string | null;
  frame?: number | null; track?: SpotPoint[] | null; yaw?: number | null; pitch?: number | null;
}

/** A hotspot as the dealer dashboard has it (dealer_spin_spots(); the API adds its photo's address). */
export interface DealerSpot {
  id: number; place: SpotPlace; kind: SpotKind; label: string; note: string | null; photo_id: string | null; photo_url?: string | null; video: string | null;
  frame: number | null; track: SpotPoint[] | null; yaw: number | null; pitch: number | null; made_at: string;
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** How many pictures a hotspot reaches either side of where it's placed: a quarter of the way round. */
export const spotReach = (frames: number) => (frames > 0 ? Math.floor(frames * SPOT_LIMITS.reach) : 0);

/** How many pictures on from `from` the picture `at` is, the shorter way round (more than minus half the pictures, up to
 *  half). */
export function spotOffset(from: number, at: number, frames: number): number {
  if (!(frames > 0)) return 0;
  let s = (((Math.trunc(at) - Math.trunc(from)) % frames) + frames) % frames;
  if (s > Math.floor(frames / 2)) s -= frames;
  return s;
}

/** Where an outside hotspot is on picture `at` of a spin of `frames` pictures (its share across and down), or null when
 *  it isn't on that one: on each picture it was placed on, and in a straight line from one to the next between them. */
export function spotAt(spot: { frame?: number | null; track?: SpotPoint[] | null }, at: number, frames: number): { x: number; y: number } | null {
  const track = spot.track || [];
  if (!(frames > 0) || spot.frame == null || !track.length) return null;
  const s = spotOffset(spot.frame, at, frames);
  const pts = [...track].sort((a, b) => a.d - b.d);
  if (s < pts[0].d || s > pts[pts.length - 1].d) return null;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.d === s) return { x: round4(p.x), y: round4(p.y) };
    const q = pts[i + 1];
    if (q && s > p.d && s < q.d) {
      const t = (s - p.d) / (q.d - p.d);
      return { x: round4(p.x + (q.x - p.x) * t), y: round4(p.y + (q.y - p.y) * t) };
    }
  }
  return null;
}

/** Placing an outside hotspot as it's tapped on picture `at` (x and y its share across and down): the first tap places it
 *  there; a tap on another picture follows it round (one place a picture: tapped again, it moves). "far" when it's more
 *  than a quarter of the way round from where it was placed, "full" when it's on as many pictures as it can be. */
export function spotPlace(draft: { frame: number | null; track: SpotPoint[] }, at: number, x: number, y: number, frames: number):
  { frame: number; track: SpotPoint[] } | "far" | "full" {
  const px = round4(Math.min(1, Math.max(0, x))), py = round4(Math.min(1, Math.max(0, y)));
  if (draft.frame == null || !draft.track.length) return { frame: ((Math.trunc(at) % frames) + frames) % frames, track: [{ d: 0, x: px, y: py }] };
  const d = spotOffset(draft.frame, at, frames);
  if (Math.abs(d) > spotReach(frames)) return "far";
  const rest = draft.track.filter((p) => p.d !== d);
  if (rest.length === draft.track.length && rest.length >= SPOT_LIMITS.points) return "full";
  return { frame: draft.frame, track: [...rest, { d, x: px, y: py }].sort((a, b) => a.d - b.d) };
}

/** What's wrong with a hotspot's words before they're sent (null when they're fine): the database's own checks, said
 *  first. */
export function spotProblem(f: { kind: string; label: string; note: string }): string | null {
  const label = f.label.replace(/\s+/g, " ").trim();
  const note = f.note.replace(/\s+/g, " ").trim();
  if (f.kind !== "feature" && f.kind !== "damage") return SPOT_ERRORS.kind;
  if (label.length < SPOT_LIMITS.labelMin) return SPOT_ERRORS.label;
  if (label.length > SPOT_LIMITS.labelMax) return SPOT_ERRORS.labelLong;
  if (note.length > SPOT_LIMITS.noteMax) return SPOT_ERRORS.noteLong;
  if (hasContact(`${label} ${note}`)) return SPOT_ERRORS.contact;
  if (excludesRights(`${label} ${note}`)) return SPOT_ERRORS.rights;
  return null;
}

/** The database's refusals, as the page says them before saving (word for word with spin_spot_save()'s). */
export const SPOT_ERRORS = {
  kind: "Say whether it shows a feature, or wear or damage.",
  label: "Say what the hotspot shows.",
  labelLong: `Keep what the hotspot shows to ${SPOT_LIMITS.labelMax} characters.`,
  noteLong: `Keep more about it to ${SPOT_LIMITS.noteMax} characters.`,
  contact: "Leave phone numbers, emails and websites out of a hotspot: buyers have your details on the listing.",
  rights: LISTING_WORDS.storeRights(STORE_WORDS_WHERE.spot),
  /** its video's id isn't a YouTube video's (the API reads the link first, in VIDEO_WORDS' words) */
  video: "That isn't a YouTube video.",
} as const;

/** The viewer's words: on a listing's spin and its inside, on the website and in both apps (shared.json words.spots). */
export const SPOT_WORDS = {
  title: "Hotspots",
  outside: "Hotspots on the spin",
  inside: "Hotspots inside",
  /** a dot's name for a screen reader: its kind, then what it shows */
  dot: (kind: string, label: string) => `${kind}: ${label}`,
  count: (n: number) => `${n} hotspot${n === 1 ? "" : "s"}`,
  hide: "Hide hotspots",
  show: "Show hotspots",
  close: "Close",
  photo: (label: string) => `A photo of the hotspot: ${label}`,
  /** a hotspot's video (a YouTube video, as a listing's is: its words are VIDEO_WORDS'): playing it, and its player's name */
  video: (label: string) => `Play the video of the hotspot: ${label}`,
  /** a hotspot that isn't on the picture showing: the list turns the spin to it */
  turnTo: (label: string) => `Turn to ${label}`,
} as const;

/** The dealer dashboard's hotspots, on its 360° spins page. */
export const SPOTS_PAGE = {
  open: (n: number) => (n ? `Hotspots (${n})` : "Add hotspots"),
  /** a listing's hotspots on the spins page: "3 on the spin, 1 inside" */
  line: (outside: number, inside: number) =>
    !outside && !inside ? "No hotspots yet" : `Hotspots: ${[outside ? `${outside} on the spin` : "", inside ? `${inside} inside` : ""].filter(Boolean).join(", ")}`,
  photoNumber: (n: number) => `Photo ${n}`,
  title: (title: string) => `Hotspots on the ${title}`,
  lede: "Point out what buyers should look at: its features, and any wear or damage. Each shows as a dot on the spin or the inside, with your words, and a photo of it if you choose one.",
  rules: [
    `Up to ${SPOT_LIMITS.max} on the spin, and ${SPOT_LIMITS.max} inside.`,
    "Show only what's there, in your own words, without phone numbers, emails or websites.",
    "Showing wear and damage helps buyers trust what they see. Never hide it, and never say buyers have no refunds or that it's sold as is.",
    "Making the spin or the inside again takes its hotspots off, as they're placed on its pictures.",
  ],
  onSpin: "On the spin",
  onInside: "Inside",
  noSpin: "This listing has no spin yet. Make one first.",
  none: "No hotspots yet.",
  add: "Add a hotspot",
  kind: "What it shows",
  label: "What it is",
  labelHint: `${SPOT_LIMITS.labelMin} to ${SPOT_LIMITS.labelMax} characters, such as Tow bar or Scratch on the rear bumper.`,
  note: "More about it (optional)",
  photo: "A photo of it (optional)",
  noPhoto: "No photo",
  video: "A YouTube video of it (optional)",
  videoHint: "Its link: upload it to YouTube as Public or Unlisted, with Allow embedding on, then press Share and Copy. Good for what a photo can't show, such as it running, or a walk through its rooms.",
  videoRules: "Show only the item, as your photos do: no phone numbers, emails, websites or other advertising, and only your own video or one you're allowed to use.",
  videoOn: "Watch it on YouTube",
  placeOutside: "Turn the spin to where it shows best, then tap it.",
  placeInside: "Look round to it, then tap it.",
  placed: "Placed. Tap again to move it.",
  follow: `Follow it round (optional): turn the spin a little either way and tap it again, so its dot moves with it. Up to ${SPOT_LIMITS.points} pictures, a quarter of the way round either side.`,
  points: (n: number) => `On ${n} picture${n === 1 ? "" : "s"}`,
  far: "That's more than a quarter of the way round from where it was placed. Turn back a little.",
  full: `It's on ${SPOT_LIMITS.points} pictures already. Tap one of those to move it there.`,
  needPlace: "Tap where it is first.",
  placeMiddle: "Place it in the middle",
  placeKeys: "No mouse or touch? Turn it with the arrow keys, then place it in the middle of the view.",
  placeAgain: "Place it again",
  save: "Save the hotspot",
  saved: "The hotspot's saved.",
  change: "Change",
  remove: "Take it off",
  removeAsk: (label: string) => `Take the hotspot "${label}" off?`,
  removeYes: "Yes, take it off",
  removeNo: "Keep it",
  removed: "The hotspot's been taken off.",
  most: (n: number) => `That's ${n}, the most there can be.`,
  cancel: "Cancel",
  done: "Back to your spins",
  loading: "Getting its hotspots…",
  failed: "Its hotspots didn't load.",
  again: "Try again",
} as const;
