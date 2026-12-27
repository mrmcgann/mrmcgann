// The background blur for 360° spins (migration 144; register section 93): the reference site's 360° spins add-on that
// "automatically applies a blur to the background of all your exterior 360° Spins" (its guide), to keep all eyes on what's
// for sale. Ours is made on the dealer's device: small copies of some of the spin's pictures go through the API to Google
// Cloud Vision's object localization, which says where things are in each (boxes, nothing kept); here, the box round what's
// listed is picked in each (vehicleBox()), worked out for every picture between them round the spin (spinBoxes()), and
// everything outside it, with room round it and the ground under it (sharpArea()), is blurred, the edge soft. The blurred
// pictures are kept beside the spin's own, so the blur can be taken off. The API's limits and words come through
// shared.json "spinBlur" (Words/SpinBlur.cs). Pure.

export const BLUR_LIMITS = {
  /** the pictures sent to find it: at most 24 of the spin's, evenly round it, each drawn at most 640 pixels on its longer
   *  side as a JPEG at 70%, 256 KB each and 4 MB in all */
  pictures: 24, side: 640, quality: 0.7, pictureBytes: 262_144, totalBytes: 4_194_304,
  /** what's found: things Google is 40% or more sure of; found in at least half the pictures sent, or it isn't blurred */
  score: 0.4, found: 0.5,
  /** round what's found: this share of the picture's width either side and of its height above, and the ground below */
  around: { side: 0.03, top: 0.04, ground: 0.08 },
  /** the blur: the background made as small as this share of the picture's width and drawn big again; the edge of the
   *  sharp part as soft as this share of its width */
  blur: 0.05, soft: 0.03,
  /** how many each member can blur (an hour, a day) and the whole site a day: each costs us Google's price for the
   *  pictures sent */
  hour: 20, day: 60, site: 600,
} as const;

/** What Google Cloud Vision calls what's for sale on Tyrebiter (the names it gives what it finds, in English): the box
 *  over the middle of the picture with one of these is it. */
export const VEHICLE_NAMES: readonly string[] = [
  "Car", "Truck", "Van", "Bus", "Motorcycle", "Moped", "Scooter", "Boat", "Watercraft", "Personal watercraft", "Jet ski", "Barge", "Canoe", "Kayak",
  "Land vehicle", "Vehicle", "Motor vehicle", "Airplane", "Aircraft", "Helicopter", "Tractor", "Ambulance", "Limousine", "Taxi", "Golf cart",
  "Snowmobile", "Train", "Caravan", "Trailer",
];
/** What's never it: people, parts of it, and what's round it. */
export const NOT_THE_VEHICLE: readonly string[] = [
  "Person", "Man", "Woman", "Boy", "Girl", "Human face", "Wheel", "Tire", "Bicycle wheel", "Vehicle registration plate", "License plate",
  "Window", "Door", "Mirror", "Clothing", "Footwear", "Tree", "Building", "House", "Street light", "Traffic sign", "Traffic light",
];

/** One thing Google found in a picture: its name, how sure it is (0 to 1), and its box as shares of the picture (across
 *  from the left, down from the top, wide, high). The API's answer, as it is. */
export interface Found { name: string; score: number; box: [number, number, number, number] }
/** A box as shares of a picture: from its left and top, its width and height. */
export interface Box { x: number; y: number; w: number; h: number }

const round4 = (v: number) => Math.round(v * 10000) / 10000;
const box4 = (b: Box): Box => ({ x: round4(b.x), y: round4(b.y), w: round4(b.w), h: round4(b.h) });

/** The box round what's listed in one picture, or null: what Google found over the middle of the picture (a walk-around
 *  keeps it there), preferring what it calls a vehicle, the biggest, with anything else of the kind over the middle that
 *  overlaps it (a truck and its trailer found apart). */
export function vehicleBox(found: Found[]): Box | null {
  const usable = found.filter((f) => f && Array.isArray(f.box) && f.score >= BLUR_LIMITS.score && f.box[2] > 0 && f.box[3] > 0 && !NOT_THE_VEHICLE.includes(f.name));
  const vehicles = usable.filter((f) => VEHICLE_NAMES.includes(f.name));
  const pool = vehicles.length ? vehicles : usable;
  const slack = 0.1;
  const over = pool.filter(({ box: [x, y, w, h] }) => x <= 0.5 + slack && x + w >= 0.5 - slack && y <= 0.5 + slack && y + h >= 0.5 - slack);
  if (!over.length) return null;
  const area = (f: Found) => f.box[2] * f.box[3];
  const main = over.reduce((a, b) => (area(b) > area(a) ? b : a));
  let x0 = main.box[0], y0 = main.box[1], x1 = main.box[0] + main.box[2], y1 = main.box[1] + main.box[3];
  for (const f of over) {
    if (f === main) continue;
    const [x, y, w, h] = f.box;
    const iw = Math.max(0, Math.min(x + w, main.box[0] + main.box[2]) - Math.max(x, main.box[0]));
    const ih = Math.max(0, Math.min(y + h, main.box[1] + main.box[3]) - Math.max(y, main.box[1]));
    if ((iw * ih) / (w * h) >= 0.3) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h); }
  }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(1, x1); y1 = Math.min(1, y1);
  return box4({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
}

/** Which of a spin's pictures are sent to find it: all of them up to BLUR_LIMITS.pictures, else that many evenly round it. */
export function blurPicks(frames: number): number[] {
  if (!(frames > 0)) return [];
  const n = Math.min(Math.trunc(frames), BLUR_LIMITS.pictures);
  return [...new Set(Array.from({ length: n }, (_, i) => Math.floor((i * frames) / n)))];
}

/** Every picture's box from those found (boxes[i] is picks[i]'s), or null when it was found in fewer than half the
 *  pictures sent: one between two found is worked out in a straight line from one to the other round the spin, then
 *  each is evened out with the ones either side (a walk-around turns smoothly). */
export function spinBoxes(boxes: (Box | null)[], picks: number[], frames: number): Box[] | null {
  const n = Math.trunc(frames);
  const known = picks.map((p, i) => ({ p, b: boxes[i] ?? null })).filter((k): k is { p: number; b: Box } => !!k.b).sort((a, b) => a.p - b.p);
  if (!(n > 0) || !picks.length || known.length < Math.ceil(picks.length * BLUR_LIMITS.found)) return null;
  const at = (f: number): Box => {
    const same = known.find((k) => k.p === f);
    if (same) return same.b;
    const prev = [...known].reverse().find((k) => k.p < f) ?? known[known.length - 1];
    const next = known.find((k) => k.p > f) ?? known[0];
    const gap = ((next.p - prev.p + n) % n) || n;
    const t = ((f - prev.p + n) % n) / gap;
    const mix = (a: number, b: number) => a + (b - a) * t;
    return { x: mix(prev.b.x, next.b.x), y: mix(prev.b.y, next.b.y), w: mix(prev.b.w, next.b.w), h: mix(prev.b.h, next.b.h) };
  };
  const raw = Array.from({ length: n }, (_, f) => at(f));
  if (n < 3) return raw.map(box4);
  return raw.map((b, f) => {
    const a = raw[(f - 1 + n) % n], c = raw[(f + 1) % n];
    const even = (k: keyof Box) => (a[k] + 2 * b[k] + c[k]) / 4;
    return box4({ x: even("x"), y: even("y"), w: even("w"), h: even("h") });
  });
}

/** What stays sharp round a picture's box: room either side and above, and the ground under it, within the picture. */
export function sharpArea(b: Box): Box {
  const A = BLUR_LIMITS.around;
  const x0 = Math.max(0, b.x - A.side), y0 = Math.max(0, b.y - A.top);
  const x1 = Math.min(1, b.x + b.w + A.side), y1 = Math.min(1, b.y + b.h + A.ground);
  return box4({ x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) });
}

/** What the API says (its own checks; the database says the rest in its words, as for a spin). */
export const BLUR_WORDS = {
  signIn: "Log in to blur your business's spins.",
  notReady: "The background blur isn't available at the moment.",
  chooseListing: "Choose the listing.",
  noPictures: "Send some of the spin's pictures.",
  tooMany: `Send ${BLUR_LIMITS.pictures} of the spin's pictures at most.`,
  notJpeg: "Each picture must be a JPEG.",
  tooBig: "Those pictures are too big. Try again.",
  hour: "Too many blurs in an hour. Try again soon.",
  day: "Too many blurs today. Try again tomorrow.",
  busy: "The background blur is busy. Try again soon.",
  failed: "We couldn't look at the pictures just now. Try again soon.",
  noSetting: "Say whether new spins are blurred.",
} as const;

/** The dealer dashboard's words for the blur: the business's setting, a spin's, and making one. */
export const BLUR_PAGE = {
  setting: "Blur the background of new spins",
  settingHint: "Keeps all eyes on what you're selling: the background round it is blurred, the ground under it isn't. You can take the blur off any spin.",
  settingTeam: "Your business's owner or a manager can change this.",
  settingOn: "New spins are blurred.",
  settingOff: "New spins aren't blurred.",
  blurred: "Background blurred",
  blur: "Blur the background",
  off: "Take the blur off",
  offDone: "The blur's off: its own pictures show again.",
  tick: "Blur the background",
  how: "Small copies of some of its pictures go to Google Cloud Vision, which finds where it is in each (nothing's kept). The blurring is done here, on this device.",
  title: (title: string) => `Blur the background of the ${title}`,
  loading: (done: number, of: number) => `Getting the spin's pictures: ${done} of ${of}`,
  finding: "Finding it in the pictures…",
  blurring: (done: number, of: number) => `Blurring the background: ${done} of ${of}`,
  notFound: "We couldn't find what's listed in enough of the pictures to blur round it. It works best with it in the middle of each, with room round it.",
  unreadable: "The spin's pictures couldn't be read here. Try again, or on another device.",
  preview: "Here it is with the background blurred. Drag it round to check it.",
  plain: "Show it without the blur",
  save: "Save the blurred spin",
  saving: (pct: number) => `Sending the blurred pictures… ${pct}%`,
  saved: "The background's blurred.",
  savedPlainOnly: "The spin's saved, but its blurred pictures didn't send. Blur it again from its listing.",
  again: "Try again",
  cancel: "Cancel",
} as const;
