// Taking a 360° spin in our iPhone and Android apps (build 17; register section 121): walk once round what's listed and the
// pictures are taken by themselves, one every ten degrees, as the reference site's own 360° spins app takes them. How far
// round they've walked comes from the device's own motion sensors: someone who keeps what's listed in the middle of the
// picture turns by just as much as they've gone round it. The compass is never used (it's no good beside a tonne of steel).
//
// Everything that's worked out is here, pure, and both apps' copies are held to it by tests/fixtures/words/app.json's lap…,
// timed… and spinJob cases: which way it's turned, how level it's held, which pictures are taken and when, what it says on
// the way, the pictures a finished lap makes a spin of, a spin of something on a turntable (or on a device without those
// sensors) by the clock, and what a spin that hasn't been sent is waiting for. The words are both apps', through shared.json.

import { SPIN_LIMITS } from "./spins.ts";

export const CAPTURE = {
  /** the pictures in a spin, evenly round it: one every ten degrees */
  marks: 36,
  /** a picture is its mark's while it's within this many degrees of it */
  near: 3,
  /** held further than this from level (degrees), nothing's taken until it's back */
  level: 12,
  /** pointed this much higher or lower than at the start (degrees): it says so */
  tip: 10,
  /** going round faster than this many degrees a second: it says so */
  fast: 20,
  /** from this far round (degrees) they can say they're back at the start themselves: sensors can run a little short */
  finish: 300,
  /** this many pictures missed in a row can be filled with the one beside them; any more and they go back for them */
  gap: 2,
  /** the seconds it counts down before it starts */
  countdown: 3,
  /** by the clock: a picture this often (seconds), and once there are `most`, every second one goes and they're half as
   *  often; a turn takes at least `least` seconds */
  every: 0.2, most: 160, least: 8,
  /** the longest stock number a listing has */
  stockMax: 40,
} as const;

const STEP = 360 / CAPTURE.marks;
/** back round: within half a step of a whole lap */
const ROUND = 360 - STEP / 2;
const degrees = (radians: number) => (radians * 180) / Math.PI;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

// ---- which way it's facing

/** Something along the device's own three sides, held upright: across to its right, up to its top, and out of its screen. */
export interface Sides { x: number; y: number; z: number }

/** How far it turned round where it stands in `seconds`, in degrees: to its left above 0 (someone walking round to their
 *  right), to its right below. From how fast it's turning about its own sides (radians a second) and which way is up. */
export function turnedBy(rate: Sides, up: Sides, seconds: number): number {
  const size = Math.hypot(up.x, up.y, up.z);
  if (!(size > 0) || !(seconds > 0)) return 0;
  return degrees(((rate.x * up.x + rate.y * up.y + rate.z * up.z) / size) * seconds);
}

/** How far from level it's held, in degrees: 0 is level, and 90 either way is on its other side. `screen` is how its screen
 *  has turned to stay upright: 0, or 90 when its top is to the left, 180, or 270 when its top is to the right. */
export function tiltOf(up: Sides, screen: number): number {
  const [x, y] = screen === 90 ? [1, 0] : screen === 180 ? [0, -1] : screen === 270 ? [-1, 0] : [0, 1];
  return degrees(Math.atan2(up.x * y - up.y * x, up.x * x + up.y * y));
}

/** Whether it's held on its side, for a picture wider than it's tall: its screen is, and it isn't turned more than halfway
 *  off that (a screen kept on its side while someone still holds it upright). */
export const onItsSide = (wide: boolean, tilt: number) => wide && Math.abs(tilt) <= 45;

/** How far above level the camera on its back points, in degrees (below 0: down). */
export function tipOf(up: Sides): number {
  const size = Math.hypot(up.x, up.y, up.z);
  return size > 0 ? degrees(Math.asin(Math.max(-1, Math.min(1, -up.z / size)))) + 0 : 0;
}

// ---- a lap

/** Where a lap is up to. */
export interface Lap {
  /** degrees round from the start: to their right above 0, to their left below */
  at: number;
  /** they've been all the way round: only gaps are left to fill, if there are any */
  round: boolean;
  /** the pictures taken, each by its mark (so many tens of degrees from the start, below 0 to the left), as they were taken */
  taken: number[];
  /** a mark reached that hasn't been taken yet (it wasn't level) */
  owed: number | null;
  /** how fast they're going, in degrees a second (to their right above 0), evened out over half a second so a wobble isn't haste */
  speed: number;
  /** how high the camera pointed at the start, or null before it's started */
  tip: number | null;
}

/** One look at where it is: how far round, how level, how high it points, whether the picture's wider than it's tall, and
 *  the seconds since the last. */
export interface LapLook { at: number; tilt: number; tip: number; wide: boolean; seconds: number }

/** What it says on the way (LAP_SAYS): what matters most first. */
export type LapHint = "side" | "level" | "gap" | "slower" | "tip" | "walk" | "keep" | "nearly";

export const lapStart = (): Lap => ({ at: 0, round: false, taken: [], owed: null, speed: 0, tip: null });

/** Which of the spin's pictures a mark is, however many times round. */
const slotOf = (mark: number, of: number = CAPTURE.marks) => ((mark % of) + of) % of;

/** The longest run of pictures missing, round the circle. */
export function longestGap(has: boolean[]): number {
  if (!has.includes(false)) return 0;
  const from = has.indexOf(true);
  if (from < 0) return has.length;
  let longest = 0, run = 0;
  for (let k = 1; k <= has.length; k++) {
    if (has[(from + k) % has.length]) run = 0;
    else longest = Math.max(longest, ++run);
  }
  return longest;
}

const slots = (taken: number[]): boolean[] => {
  const has = Array<boolean>(CAPTURE.marks).fill(false);
  for (const mark of taken) has[slotOf(mark)] = true;
  return has;
};

/** The next look: the lap as it is now, the mark to take this very picture for (or null), what to say, and whether that's
 *  the whole way round. A picture's taken as its mark's reached; one reached while it wasn't level is taken as soon as it
 *  is, while it's still near enough. Walking either way, or back over it, is the same to it: it takes what it hasn't got. */
export function lapStep(was: Lap, look: LapLook): { lap: Lap; take: number | null; hint: LapHint; done: boolean } {
  const first = was.tip === null;
  const speed = first ? 0 : was.speed + ((look.at - was.at) / Math.max(look.seconds, 0.001) - was.speed) * Math.min(1, look.seconds / 0.5);
  const level = look.wide && Math.abs(look.tilt) <= CAPTURE.level;
  const has = slots(was.taken);
  const mark = Math.round(look.at / STEP) + 0;
  const place = mark * STEP;
  const reached = first || Math.abs(look.at - place) <= 0.5 || (was.at < place && place <= look.at) || (look.at <= place && place < was.at);
  let owed = reached && !has[slotOf(mark)] ? mark : was.owed;
  let take: number | null = null;
  if (owed !== null) {
    if (has[slotOf(owed)] || Math.abs(look.at - owed * STEP) > CAPTURE.near) owed = null;
    else if (level) { take = owed; owed = null; has[slotOf(take)] = true; }
  }
  const round = was.round || Math.abs(look.at) >= ROUND;
  const lap: Lap = { at: look.at, round, taken: take === null ? was.taken : [...was.taken, take], owed, speed, tip: was.tip ?? look.tip };
  const done = lap.taken.length >= CAPTURE.marks || (round && longestGap(has) <= CAPTURE.gap);
  const hint: LapHint = !look.wide ? "side" : !level ? "level" : round && !done ? "gap" : Math.abs(speed) > CAPTURE.fast ? "slower"
    : Math.abs(look.tip - lap.tip!) > CAPTURE.tip ? "tip" : Math.abs(look.at) < STEP ? "walk" : Math.abs(look.at) >= CAPTURE.finish ? "nearly" : "keep";
  return { lap, take, hint, done };
}

/** How far round, from 0 to 1. */
export const lapPart = (lap: Pick<Lap, "at" | "round">) => (lap.round ? 1 : Math.abs(lap.at) / 360);

/** What a spin's made from, of a lap. */
type Walked = Pick<Lap, "at" | "round" | "taken">;

/** The marks a lap's spin is made of, in the order a spin goes (round to the right), the start first, null where one was
 *  missed. All the way round, that's every mark. Stopped before it by hand, it's one for each ten degrees to where they
 *  stopped, which they've said is where they started. */
function spinMarks(lap: Walked): (number | null)[] {
  if (lap.taken.length >= CAPTURE.marks || lap.round)
    return Array.from({ length: CAPTURE.marks }, (_, k) => lap.taken.find((m) => slotOf(m) === k) ?? null);
  const n = Math.max(SPIN_LIMITS.minFrames, Math.min(CAPTURE.marks, Math.round(Math.abs(lap.at) / STEP)));
  return Array.from({ length: n }, (_, k) => (lap.at >= 0 || k === 0 ? k : k - n)).map((m) => (lap.taken.includes(m) ? m : null));
}

/** Whether they can say they're back at the start: nearly round, with nothing much missed. */
export const lapEnough = (lap: Walked) =>
  (lap.round || Math.abs(lap.at) >= CAPTURE.finish) && longestGap(spinMarks(lap).map((m) => m !== null)) <= CAPTURE.gap;

/** The spin a finished lap makes: the mark of each of its pictures, in order round to the right (so it's never the other way
 *  round, whichever way they walked), starting where they did. One that was missed is the picture nearest it. */
export function lapPictures(lap: Walked): number[] {
  const marks = spinMarks(lap), n = marks.length;
  if (marks.every((m) => m === null)) return [];
  return marks.map((_, k) => {
    let far = 0;
    while ((marks[slotOf(k - far, n)] ?? marks[slotOf(k + far, n)]) === null) far++;
    return (marks[slotOf(k - far, n)] ?? marks[slotOf(k + far, n)])!;
  });
}

// ---- by the clock: on a turntable, or a steady walk round it on a device that can't tell how far round it is

/** Where one's up to: how often it takes a picture (seconds), when the next is, and those kept, each with its number (in the
 *  order they were taken) and when. */
export interface Timed { every: number; next: number; count: number; kept: { n: number; at: number }[] }

export const timedStart = (): Timed => ({ every: CAPTURE.every, next: 0, count: 0, kept: [] });

/** The next look, `at` seconds from the start: whether to take this very picture (its number is `count` before it), and the
 *  numbers of any that aren't needed any more. */
export function timedStep(was: Timed, at: number): { timed: Timed; take: boolean; drop: number[] } {
  if (at < was.next) return { timed: was, take: false, drop: [] };
  let kept = [...was.kept, { n: was.count, at }], every = was.every, drop: number[] = [];
  if (kept.length >= CAPTURE.most) {
    drop = kept.filter((_, i) => i % 2 === 1).map((k) => k.n);
    kept = kept.filter((_, i) => i % 2 === 0);
    every = round6(every * 2);
  }
  return { timed: { every, next: round6(at + every), count: was.count + 1, kept }, take: true, drop };
}

/** The spin it makes, stopped `at` seconds from the start as it came back to where it began: its pictures' numbers, evenly
 *  through that time and never the end of it (that's the start again), or none when it was too quick to be a whole turn. */
export function timedPictures(timed: Timed, at: number): number[] {
  const from = timed.kept[0]?.at ?? 0;
  const turn = at - from;
  if (turn < CAPTURE.least || timed.kept.length < SPIN_LIMITS.minFrames) return [];
  const n = Math.min(CAPTURE.marks, timed.kept.length);
  return Array.from({ length: n }, (_, k) => {
    const want = from + (turn * k) / n;
    return timed.kept.reduce((a, b) => (Math.abs(b.at - want) < Math.abs(a.at - want) ? b : a)).n;
  });
}

// ---- a spin that hasn't been sent

/** A spin kept on the device until it's sent: the listing it's of (or, for something not listed yet, its stock number),
 *  whether the spin itself is on its listing (its background's still to blur), and whether it was refused. */
export interface SpinJob { lot: number | null; stock: string | null; sent: boolean; stopped: boolean }
/** What it needs to know: whether there's a connection, whether that's Wi-Fi, whether spins only go on Wi-Fi, and the
 *  business's listings. */
export interface SpinJobAround { online: boolean; wifi: boolean; wifiOnly: boolean; lots: { id: number; stock_ref: string | null }[] }
/** Waiting for its listing, a connection or Wi-Fi, stopped until they try again, or ready to be sent (or its background
 *  blurred). */
export type SpinJobState = "listing" | "stopped" | "offline" | "wifi" | "send" | "blur";

const sameStock = (a: string | null | undefined, b: string | null | undefined) =>
  !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase();

/** What a spin that hasn't been sent is waiting for, and the listing it's for once there is one (a stock number is the same in
 *  any case, as stock files read them). */
export function spinJobState(job: SpinJob, around: SpinJobAround): { state: SpinJobState; lot: number | null } {
  const lot = job.lot ?? around.lots.find((l) => sameStock(l.stock_ref, job.stock))?.id ?? null;
  const state: SpinJobState = lot === null ? "listing" : job.stopped ? "stopped" : !around.online ? "offline"
    : around.wifiOnly && !around.wifi ? "wifi" : job.sent ? "blur" : "send";
  return { state, lot };
}

/** What's wrong with a stock number typed for something that isn't listed yet, or null. */
export function stockProblem(typed: string): string | null {
  const t = typed.trim();
  return !t ? SPIN_APP.stockNeeded : [...t].length > CAPTURE.stockMax ? SPIN_APP.stockLong : null;
}

/** Whether a listing's one they're looking for: its title or stock number has what's typed in it, or it's its number. */
export function spinMatches(l: { id: number; title: string; stock_ref: string | null }, text: string): boolean {
  const t = text.trim().toLowerCase();
  return !t || l.title.toLowerCase().includes(t) || (l.stock_ref ?? "").toLowerCase().includes(t) || String(l.id) === t.replace(/^#/, "");
}

// ---- the words

/** What it says on the way round, big enough to read at arm's length. */
export const LAP_SAYS: Record<LapHint, string> = {
  side: "Turn it on its side",
  level: "Hold it level",
  gap: "Go back for the gaps",
  slower: "Slow down",
  tip: "Keep it at the same height",
  walk: "Walk round to your right",
  keep: "Keep going",
  nearly: "Nearly there",
};

/** Both apps' words for taking a spin, looking at it, and sending it (the page's own are the website's: SPINS_PAGE). */
export const SPIN_APP = {
  // the page, and a listing's own
  lede: "Walk once round what you're selling and the pictures are taken for you. Buyers turn it by dragging: it shows second in the listing's photos, with a 360° tag in search.",
  outside: "The outside",
  find: "Find by title or stock number",
  noMatch: "None of your listings match that.",
  take: "Take a spin",
  again: "Take it again",
  notListed: "Something that isn't listed yet",
  stock: "Its stock number",
  stockHint: "Its spin's kept on this device, and sends itself once you have a listing with that stock number.",
  stockNeeded: "Type its stock number.",
  stockLong: `A stock number is up to ${CAPTURE.stockMax} characters.`,
  // the camera
  howTitle: "How it works",
  how: [
    "Leave 2 to 3 metres clear all the way round it, with nobody in the way.",
    "Stand at a front corner and hold this device on its side, with all of what you're selling in the picture. Not enough room? If it has a wide lens, press 0.5× or 0.6×.",
    "Press Start, then walk slowly round to your right, the same distance away, keeping it in the middle.",
    "The pictures are taken for you as you go. It takes about a minute, and finishes by itself when you're back where you started.",
  ],
  walk: "I'll walk round it",
  turntable: "It's on a turntable",
  turntableHow: "Stand still with it in the middle. Press Start while it's turning, and Stop when it's gone round once.",
  steadyHow: "This device can't tell how far round you are, so walk at a steady pace: press Start, go round once, and press Stop when you're back where you started.",
  ready: "Open the camera",
  start: "Start",
  stop: "Stop",
  back: "I'm back at the start",
  cancel: "Cancel",
  turning: "Press Stop when it's gone round once",
  walking: "Press Stop when you're back at the start",
  round: (pct: number) => `${pct}% of the way round`,
  pictures: (n: number) => `${n} picture${n === 1 ? "" : "s"} taken`,
  lens: (zoom: string) => `${zoom} camera`,
  tooQuick: `That was too quick for a whole turn, which takes at least ${CAPTURE.least} seconds. Try again.`,
  allow: "To take a spin, Tyrebiter needs to use the camera.",
  allowGo: "Use the camera",
  settings: "Open settings",
  denied: "Tyrebiter isn't allowed to use the camera. Turn it on in this device's settings.",
  noCamera: "This device has no camera on its back. Make the spin on our website instead, from a video or photos.",
  cameraFailed: "The camera didn't start. Close it and try again.",
  notKept: "There isn't enough room on this device to keep the pictures. Make some and try again.",
  // looking at it
  use: "Use this spin",
  // sending it
  waitingTitle: "Waiting to send",
  onlyHere: "These are only on this device until they've been sent.",
  /** on an iPhone or iPad, which sends them only while it's open (Android sends them by itself) */
  whileOpen: "They're sent while Tyrebiter is open.",
  sending: (pct: number) => `Sending… ${pct}%`,
  blurring: "Sent. Blurring its background…",
  next: "Sends next",
  waitsListing: (stock: string) => `Sends itself once stock number ${stock} is listed.`,
  waitsOnline: "Sends itself once you're back online.",
  waitsWifi: "Sends itself once you're on Wi-Fi.",
  now: "Send it now",
  retry: "Try again",
  leaveBlur: "Leave it as it is",
  remove: "Delete it",
  removeAsk: "Delete this spin? It hasn't been sent, and it's only on this device.",
  removeYes: "Yes, delete it",
  removeNo: "Keep it",
  wifiOnly: "Send spins on Wi-Fi only",
  wifiHint: "A spin is about 5 to 10 MB.",
  sent: (title: string) => `The spin's on the ${title}.`,
} as const;
