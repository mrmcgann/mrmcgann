// 360° spins (migration 88; register section 42): the reference site's 360° spins. A business with a dealer package makes
// a spin of a listing from a walk-around: a video (turned into still pictures on the device, so the video itself is
// never sent) or photos taken around it. The spin shows second in the listing's photos, with a 360° tag on its card.
// The limits are word for word with the database's spin_limits() (tests/unit/spins.test.mjs); the sums are the spin
// maker's and the viewer's, on the website and in both apps (app.json's spinFrame and spinStep cases). Pure.
import { securityDate } from "./authWords.ts";
import type { DealerInside, ListingInside } from "./insides.ts";
import type { ListingSpot } from "./spinSpots.ts";

export const SPIN_LIMITS = {
  minFrames: 12, maxFrames: 72, minWidth: 320, maxWidth: 2400, minHeight: 240, maxHeight: 2400, keepDays: 90,
  /** What the spin maker makes from a video: 36 pictures (one every 10 degrees), each at most 1,280 pixels on its
   *  longer side, as a JPEG at 80% quality. */
  videoFrames: 36, longSide: 1280, quality: 0.8,
  /** What the API takes: a picture of at most 1 MB, and a spin of at most 25 MB. */
  frameBytes: 1_048_576, totalBytes: 26_214_400,
} as const;

/** The times (seconds) to take a video's pictures at: evenly from where the walk-around starts, finishing just before
 *  its end (where it's back where it began), so the spin goes round without showing the same place twice. */
export function spinTimes(start: number, end: number, count: number): number[] {
  if (!(count > 0) || !(end > start)) return [];
  return Array.from({ length: count }, (_, i) => Math.round((start + ((end - start) * i) / count) * 1000) / 1000);
}

/** How far to drag (pixels) to turn to the next picture: a whole turn in a drag of one and a quarter times the width,
 *  never less than 4 pixels a picture. */
export function spinStep(width: number, count: number): number {
  if (!(count > 0) || !(width > 0)) return 4;
  return Math.max(4, (width * 1.25) / count);
}

/** The picture a drag (dx pixels, right is positive) turns to from the one it started on; going the other way round
 *  when the walk-around went anticlockwise (reverse). Always 0 to count - 1. */
export function spinFrame(start: number, dx: number, step: number, count: number, reverse = false): number {
  if (!(count > 0)) return 0;
  const moved = Math.round(dx / (step > 0 ? step : 4)) * (reverse ? 1 : -1);
  return (((Math.trunc(start) + moved) % count) + count) % count;
}

/** How far round a picture is, in degrees (for anyone using the arrow keys or a screen reader). */
export const spinAngle = (frame: number, count: number) => (count > 0 ? Math.round((((frame % count) + count) % count) * 360 / count) : 0);

/** A spin's pictures turned so it opens on one of them (the view its listing shows until it's turned). */
export const startingAt = <T>(pictures: readonly T[], first: number): T[] => [...pictures.slice(first), ...pictures.slice(0, first)];

/** A picture's size once its longer side is at most `longSide`, never made bigger. */
export function spinSize(width: number, height: number, longSide: number = SPIN_LIMITS.longSide): { width: number; height: number } {
  const scale = Math.min(1, longSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Photos for a spin in the order they were taken: their names as cameras number them (IMG_0009 before IMG_0010). */
export const spinPhotoOrder = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });

/** What's wrong with a spin's pictures before they're sent (null when they're fine): how many, the same size, the size
 *  the API takes. */
export function spinProblem(frames: { width: number; height: number; bytes: number }[]): string | null {
  const L = SPIN_LIMITS;
  if (frames.length < L.minFrames || frames.length > L.maxFrames) return SPIN_WORDS.count;
  const { width, height } = frames[0];
  if (frames.some((f) => f.width !== width || f.height !== height)) return SPIN_WORDS.sameSize;
  if (width < L.minWidth || width > L.maxWidth || height < L.minHeight || height > L.maxHeight) return SPIN_WORDS.oddSize;
  if (frames.some((f) => f.bytes > L.frameBytes) || frames.reduce((a, f) => a + f.bytes, 0) > L.totalBytes) return SPIN_WORDS.tooBig;
  return null;
}

/** What the API says (its own checks; the database says the rest in its words). */
export const SPIN_WORDS = {
  signIn: "Log in to make your business's spins.",
  chooseListing: "Choose the listing.",
  noPictures: "Add the spin's pictures.",
  count: `A spin is ${SPIN_LIMITS.minFrames} to ${SPIN_LIMITS.maxFrames} pictures.`,
  notJpeg: "Each of the spin's pictures must be a JPEG.",
  sameSize: "The spin's pictures must all be the same size.",
  oddSize: "The spin's pictures are an odd size, so make it again.",
  tooBig: "The spin is too big. Make it again with fewer pictures.",
  notKept: "We couldn't keep the spin's pictures. Try again.",
  tooMany: "Too many spins in an hour. Try again soon.",
  noReverse: "Say which way round it goes.",
} as const;

/** The tag on a card (and its photo) when the listing has a spin: the reference site's "360° tag on your listings". */
export const SPIN_TAG = "360°";

/** The viewer's words: on a listing, its card and both apps (shared.json words.spins). */
export const SPIN_VIEW = {
  tag: SPIN_TAG,
  label: (title: string) => `360° spin of the ${title}`,
  thumb: "360° spin",
  hint: "Drag to spin",
  /** the apps' photos: the spin's page opens it over everything */
  open: "Tap to spin it",
  keys: "Drag it, or use the arrow keys, to turn it round",
  loading: (pct: number) => `Loading the spin… ${pct}%`,
  failed: "The spin didn't load.",
  again: "Try again",
  play: "Spin it",
  stop: "Stop spinning",
  angle: (deg: number) => `${deg}° round`,
} as const;

/** A listing's spin as the API gives it with the listing (GET /api/lots/{id}: `spin`, while it shows one), with its 360°
 *  photo of the inside when it has one (migration 136: src/lib/insides.ts), and its hotspots (migration 144:
 *  src/lib/spinSpots.ts). Its pictures are the blurred ones while its background is blurred. */
export interface ListingSpin { frames: number; width: number; height: number; reverse: boolean; urls: string[]; inside?: ListingInside | null; spots?: ListingSpot[] }

/** A spin as the dealer dashboard's page has it (dealer_spins(); the API adds the pictures' addresses). */
export interface DealerSpin {
  key: string; frames: number; width: number; height: number; reverse: boolean; source: "video" | "photos" | "app"; made_at: string; by: string | null;
  /** the pictures buyers see: the blurred ones while its background is blurred (migration 144) */
  urls?: string[];
  /** its blurred pictures' key and when, while its background is blurred, and its own pictures then (the API's) */
  blur_key?: string | null; blurred_at?: string | null; plain?: string[];
}
export interface SpinListing {
  id: number; title: string; status: string; method: string; category: string; stock_ref: string | null; cover_path: string | null; cover_url?: string | null;
  spin: DealerSpin | null;
  /** its 360° photo of the inside (migration 136) */
  inside?: DealerInside | null;
  /** how many hotspots it has on its spin and inside (migration 144) */
  spots?: { outside: number; inside: number };
}
export interface DealerSpins {
  store: string; plan: string; live: boolean; role: string; can: boolean;
  limits: { min_frames: number; max_frames: number; min_width: number; max_width: number; min_height: number; max_height: number; keep_days: number };
  inside_limits?: { width: number; height: number; small_width: number; small_height: number; keep_days: number };
  spot_limits?: { max: number; label_min: number; label_max: number; note_max: number; points: number; reach: number; pitch_max: number };
  /** the background blur (migration 144): whether the business's new spins are blurred, whether this member can change
   *  that, and (the API's) whether the blur can be made here at all */
  blur?: { on: boolean; set: boolean; ready?: boolean };
  listings: SpinListing[];
}

/** A spin's line on the page: "36 pictures, made from a video on 21 December 2026 by Sal Watcher", or "taken in our app". */
export function spinLine(s: Pick<DealerSpin, "frames" | "source" | "made_at" | "by">): string {
  const how = s.source === "app" ? "taken in our app" : s.source === "photos" ? "made from photos" : "made from a video";
  return `${s.frames} pictures, ${how} on ${securityDate(s.made_at)}${s.by ? ` by ${s.by}` : ""}`;
}

/** The dealer dashboard's page (/dealer/spins) and its spin maker. */
export const SPINS_PAGE = {
  title: "360° spins",
  menu: "360° spins",
  lede: "Give buyers a look all the way round what you're selling, and inside it. Walk round it with your phone, and its spin shows second in its listing's photos, with a 360° tag on its listing in search. Add a photo from a 360° camera, and buyers can look round inside too.",
  rules: [
    "One spin a listing, and one 360° photo of its inside, which shows in the spin. Neither counts toward the listing's photos.",
    "Make it from a walk-around video or from photos taken all the way round. A video stays on your device: only still pictures from it are sent to us.",
    "It must be of what's listed, as it is now.",
    "It stays on the listing (and on it if it's relisted) while your store's on show, and goes 90 days after the listing ends.",
  ],
  noPackage: "360° spins come with a dealer package.",
  noPackageOwner: "Choose a package",
  noPackageTeam: "Ask the business's owner to choose a package.",
  notLive: "Your store isn't on show at the moment, so spins can't be made or shown.",
  none: "You've no listings that can have a spin yet. Drafts, and listings that are live or about to go live, can (but not parts).",
  stock: (ref: string) => `Stock number ${ref}`,
  draft: "Draft",
  scheduled: "Going live soon",
  noSpin: "No spin yet",
  make: "Make a spin",
  remake: "Make it again",
  look: "Look at it",
  turn: "Turn it the other way",
  turned: "Turned the other way round.",
  remove: "Take the spin off",
  removeAsk: "Take this listing's spin off? Its pictures are deleted.",
  removeYes: "Yes, take it off",
  removeNo: "Keep it",
  removed: "The spin's been taken off.",
  loading: "Getting your listings…",
  failed: "Your listings didn't load.",
  again: "Try again",
  // the spin maker
  makerTitle: (title: string) => `A 360° spin of the ${title}`,
  app: "Easiest with our iPhone and Android apps: they take the pictures for you as you walk round it. In the app, open My Tyrebiter, then 360° spins.",
  fromVideo: "From a video",
  fromVideoLine: "Film one slow walk round it, or choose a video you've filmed.",
  fromPhotos: "From photos",
  fromPhotosLine: `Choose ${SPIN_LIMITS.minFrames} to ${SPIN_LIMITS.maxFrames} photos taken all the way round it, the same distance away.`,
  howTitle: "How to film it",
  how: [
    "Leave 2 to 3 metres round it, and start at a front corner.",
    "Hold your phone level at about the height of its middle, with it in the middle of the screen.",
    "Walk slowly all the way round it, the same distance away, until you're back where you started. It takes about 45 seconds to a minute.",
  ],
  chooseVideo: "Choose or film a video",
  choosePhotos: "Choose photos",
  reading: "Reading the video…",
  unreadable: "This device can't read that video. Try it on your phone, or use photos instead.",
  tooShort: "That video's too short for a spin: film one slow walk all the way round.",
  startLabel: "Where the walk-around starts",
  endLabel: "Where it's back where it started",
  lineUp: "Move the two so the start and the finish show the same view of it.",
  take: (n: number) => `Make the spin (${n} pictures)`,
  taking: (done: number, of: number) => `Taking pictures from the video: ${done} of ${of}`,
  preparing: (done: number, of: number) => `Getting the photos ready: ${done} of ${of}`,
  unreadablePhotos: "Those photos couldn't be read here. Try JPEG photos, or make it from a video instead.",
  photosCount: (n: number) => `${n} photo${n === 1 ? "" : "s"}, in the order they were taken`,
  preview: "Here's the spin. Drag it round: it should turn the way you drag it.",
  otherWay: "It turns the wrong way round",
  first: "Open on this view",
  firstSet: "Buyers see this view first.",
  save: "Save the spin",
  saving: (pct: number) => `Sending the spin… ${pct}%`,
  saved: "The spin's on the listing.",
  cancel: "Cancel",
  startAgain: "Start again",
} as const;
