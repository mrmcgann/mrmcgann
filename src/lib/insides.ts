// 360° spins of the inside (migration 136; register section 85): the interior spin of the reference site's 360° spins. A
// business that makes spins adds one 360° photo of a listing's inside, from a 360° camera (the photo its own app saves,
// twice as wide as it is tall). The device draws it afresh at 4,096 by 2,048 pixels and at half that, so only the
// picture is sent; buyers look all the way round it inside the listing's 360° spin (Outside and Inside), so it shows only
// once the listing has a spin of the outside, as the reference site's does. The sizes are word for word with the database's
// inside_limits() (tests/unit/insides.test.mjs); the sums are the viewer's on the website and in both apps (app.json's
// inside cases). Pure.
import { securityDate } from "./authWords.ts";
import type { ListingSpot } from "./spinSpots.ts";

export const INSIDE_LIMITS = {
  /** the two pictures kept: the larger for computers and most phones, the smaller where a phone can't take the larger */
  width: 4096, height: 2048, smallWidth: 2048, smallHeight: 1024, keepDays: 90,
  /** the 360° photo chosen: twice as wide as it is tall (within 1%), at least 4,000 pixels across */
  minWidth: 4000, ratioSlack: 0.01,
  /** each drawn as a JPEG at 85% quality, then 75% and 65% while it's bigger than the API takes */
  qualities: [0.85, 0.75, 0.65], largeBytes: 6_291_456, smallBytes: 2_097_152,
  /** the view: how wide it starts (degrees across its shorter side), how far it zooms either way, how far it looks up and down */
  fovStart: 75, fovMin: 40, fovMax: 100, pitchMax: 85,
} as const;

/** Where the view is looking: round from the photo's middle (yaw, degrees to the right), up (pitch, degrees) and how
 *  wide (fov, degrees across the view's shorter side). */
export interface InsideLook { yaw: number; pitch: number; fov: number }

const norm = (deg: number) => ((deg % 360) + 360) % 360;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Where it starts: facing the business's chosen way (heading), level, at its usual width. */
export const insideStart = (heading: number): InsideLook =>
  ({ yaw: norm(Number.isFinite(heading) ? heading : 0), pitch: 0, fov: INSIDE_LIMITS.fovStart });

/** Where a drag (dx, dy pixels from where it started; right and down are positive) looks, from where it started: the
 *  photo moves with the finger, as if holding it, so dragging right turns left and dragging down looks up. */
export function insideDrag(from: InsideLook, dx: number, dy: number, width: number, height: number): InsideLook {
  const per = from.fov / Math.max(1, Math.min(width, height));
  return { yaw: norm(from.yaw - dx * per), pitch: clamp(from.pitch + dy * per, -INSIDE_LIMITS.pitchMax, INSIDE_LIMITS.pitchMax), fov: from.fov };
}

/** Zooming by a pinch's scale (more than 1 zooms in), never past its limits either way. */
export function insideZoom(from: InsideLook, factor: number): InsideLook {
  return { ...from, fov: clamp(from.fov / (factor > 0 ? factor : 1), INSIDE_LIMITS.fovMin, INSIDE_LIMITS.fovMax) };
}

/** Turning by degrees (the arrow keys, VoiceOver and TalkBack): right and up are positive. */
export function insideTurn(from: InsideLook, yaw: number, pitch: number): InsideLook {
  return { yaw: norm(from.yaw + yaw), pitch: clamp(from.pitch + pitch, -INSIDE_LIMITS.pitchMax, INSIDE_LIMITS.pitchMax), fov: from.fov };
}

/** A way round as a whole number of degrees, 0 to 359. */
export const insideAngle = (yaw: number) => Math.round(norm(yaw)) % 360;

/** How far round it's turned from where it starts (the business's front), 0 to 359. */
export const insideFacing = (yaw: number, heading: number) => insideAngle(yaw - heading);

/** Where it's facing, in words (a screen reader's value): the front, the back, or turned so far right or left. */
export function insideFacingLine(facing: number): string {
  const a = insideAngle(facing);
  if (a === 0) return INSIDE_VIEW.facingFront;
  if (a === 180) return INSIDE_VIEW.facingBack;
  return a < 180 ? INSIDE_VIEW.turnedRight(a) : INSIDE_VIEW.turnedLeft(360 - a);
}

/** How far across and up the view reaches at a distance of 1 (the tangents of half its width each way), for a view of
 *  width by height: its fov across the shorter side. The viewers draw with these. */
export function insideFocal(fov: number, width: number, height: number): { x: number; y: number } {
  const t = Math.tan((clamp(fov, 1, 179) * Math.PI) / 360);
  if (!(width > 0) || !(height > 0)) return { x: t, y: t };
  return width >= height ? { x: (t * width) / height, y: t } : { x: t, y: (t * height) / width };
}

const RAD = Math.PI / 180;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Where a point on the 360° photo (yaw: degrees round from its middle, to the right; pitch: degrees up) shows in a view
 *  of width by height looking `look`: pixels from its top left, or null when it's behind the view or outside it. The
 *  drawing programs' sums the other way round, so a hotspot inside (migration 144) sits where the photo shows it. */
export function insideProject(yaw: number, pitch: number, look: InsideLook, width: number, height: number): { x: number; y: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const la = yaw * RAD, ph = pitch * RAD;
  let x = Math.cos(ph) * Math.sin(la), y = Math.sin(ph), z = -Math.cos(ph) * Math.cos(la);
  // back by the view's turn round (the programs turn by it last), then by how far up it looks
  const cy = Math.cos(look.yaw * RAD), sy = Math.sin(look.yaw * RAD);
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  const cp = Math.cos(look.pitch * RAD), sp = Math.sin(look.pitch * RAD);
  [y, z] = [y * cp + z * sp, -y * sp + z * cp];
  if (z > -1e-6) return null;
  const f = insideFocal(look.fov, width, height);
  const vx = x / -z / f.x, vy = y / -z / f.y;
  if (Math.abs(vx) > 1 || Math.abs(vy) > 1) return null;
  return { x: round2(((vx + 1) / 2) * width), y: round2(((1 - vy) / 2) * height) };
}

/** The point on the 360° photo a tap at (x, y) pixels from a view's top left looks at: its yaw (0 to 359.9) and pitch
 *  (never past INSIDE_LIMITS.pitchMax either way), to a tenth of a degree, as the database keeps a hotspot inside. */
export function insideAim(x: number, y: number, look: InsideLook, width: number, height: number): { yaw: number; pitch: number } {
  const f = insideFocal(look.fov, width, height);
  const vx = width > 0 ? (2 * x) / width - 1 : 0, vy = height > 0 ? 1 - (2 * y) / height : 0;
  let dx = vx * f.x, dy = vy * f.y, dz = -1;
  const n = Math.hypot(dx, dy, dz);
  dx /= n; dy /= n; dz /= n;
  const cp = Math.cos(look.pitch * RAD), sp = Math.sin(look.pitch * RAD);
  [dy, dz] = [dy * cp - dz * sp, dy * sp + dz * cp];
  const cy = Math.cos(look.yaw * RAD), sy = Math.sin(look.yaw * RAD);
  [dx, dz] = [dx * cy - dz * sy, dx * sy + dz * cy];
  const yaw = Math.round(norm(Math.atan2(dx, -dz) / RAD) * 10) / 10;
  const pitch = Math.round(clamp(Math.asin(clamp(dy, -1, 1)) / RAD, -INSIDE_LIMITS.pitchMax, INSIDE_LIMITS.pitchMax) * 10) / 10;
  return { yaw: yaw >= 360 ? 0 : yaw, pitch };
}

/** Where a device that can't draw the view shows the photo from instead: the part of it the view would cover (x may run
 *  past the photo's right edge, where it carries on from the left). */
export function insideCrop(look: InsideLook, width: number, height: number, imageWidth: number, imageHeight: number): { x: number; y: number; w: number; h: number } {
  const f = insideFocal(look.fov, width, height);
  const across = (2 * Math.atan(f.x) * 180) / Math.PI;
  const down = (2 * Math.atan(f.y) * 180) / Math.PI;
  const w = Math.min(imageWidth, (across / 360) * imageWidth);
  const h = Math.min(imageHeight, (down / 180) * imageHeight);
  const x = (look.yaw / 360 + 0.5) * imageWidth - w / 2;
  const y = clamp((0.5 - look.pitch / 180) * imageHeight - h / 2, 0, imageHeight - h);
  return { x: ((x % imageWidth) + imageWidth) % imageWidth, y, w, h };
}

/** What's wrong with a photo chosen for the inside (null when it's a 360° photo big enough): a 360° camera's photo is
 *  twice as wide as it is tall. */
export function panoramaProblem(width: number, height: number): "notPanorama" | "tooSmall" | null {
  if (!(width > 0) || !(height > 0) || Math.abs(width / height - 2) > 2 * INSIDE_LIMITS.ratioSlack) return "notPanorama";
  if (width < INSIDE_LIMITS.minWidth) return "tooSmall";
  return null;
}

/** What the API says (its own checks; the database says the rest in its words, as a spin's). */
export const INSIDE_WORDS = {
  signIn: "Log in to add your business's 360° photos.",
  chooseListing: "Choose the listing.",
  noPictures: "Add the photo of the inside.",
  notJpeg: "The photo of the inside must be a JPEG.",
  oddSize: "The photo of the inside is an odd size, so add it again.",
  tooBig: "The photo of the inside is too big. Add it again.",
  notKept: "We couldn't keep the photo of the inside. Try again.",
  tooMany: "Too many photos of the inside in an hour. Try again soon.",
  noHeading: "Say which way it starts facing (0 to 359 degrees round).",
} as const;

/** The viewer's words: in the listing's 360° spin on the website and both apps (shared.json words.spins, beside the
 *  spin's own). */
export const INSIDE_VIEW = {
  views: "360° views",
  outside: "Outside",
  inside: "Inside",
  insideTag: "360° inside",
  insideLabel: (title: string) => `360° view of the inside of the ${title}`,
  insideHint: "Drag to look around",
  insideKeys: "Drag it, or use the arrow keys, to look around. Plus and minus zoom in and out.",
  insideLoading: "Loading the inside…",
  insideFailed: "The inside didn't load.",
  insideAgain: "Try again",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  lookRound: "Look round",
  stopLooking: "Stop",
  flat: "This device can't show the 360° view, so it's shown flat.",
  facingFront: "Facing the front",
  facingBack: "Facing the back",
  turnedRight: (deg: number) => `Turned ${deg}° right`,
  turnedLeft: (deg: number) => `Turned ${deg}° left`,
} as const;

/** A listing's inside, as the API gives it inside its spin (GET /api/lots/{id}: spin.inside, while the spin shows), with
 *  its hotspots (migration 144). */
export interface ListingInside { url: string; small: string; heading: number; spots?: ListingSpot[] }

/** The inside as the dealer dashboard's page has it (dealer_spins(); the API adds the pictures' addresses). */
export interface DealerInside {
  key: string; width: number; height: number; heading: number; made_at: string; by: string | null;
  urls?: { large: string; small: string };
}

/** The inside's line on the page: "A 360° photo, added on 25 December 2026 by Sam Spinner". */
export function insideLine(i: Pick<DealerInside, "made_at" | "by">): string {
  return `A 360° photo, added on ${securityDate(i.made_at)}${i.by ? ` by ${i.by}` : ""}`;
}

/** The dealer dashboard's 360° spins page: each listing's inside, and adding one. */
export const INSIDES_PAGE = {
  part: "The inside",
  none: "No inside yet",
  add: "Add the inside",
  look: "Look inside",
  needsSpin: "It shows on the listing once it has a 360° spin of the outside.",
  makerTitle: (title: string) => `The inside of the ${title}`,
  lede: "One photo from a 360° camera, such as a Ricoh Theta or an Insta360. Buyers look all the way round the inside in the listing's 360° spin.",
  howTitle: "How to take it",
  how: [
    "Put the camera in the middle, on a small tripod or stand, at about the height of a seated person's eyes.",
    "Take out anything personal, such as papers with a name on them.",
    "Step out of sight and take the photo with the camera's app or its timer, so nobody's in it.",
    "Check no face or other number plate can be made out through the windows, then choose the photo the camera's app saved.",
  ],
  choose: "Choose the 360° photo",
  reading: "Getting the photo ready…",
  unreadable: "That photo couldn't be read here. Try a JPEG from the camera's app, or try on a computer.",
  notPanorama: "That isn't a 360° photo: a 360° camera's photo is twice as wide as it is tall.",
  tooSmall: "That photo's too small for a 360° view: it needs to be at least 4,000 pixels across.",
  tooBig: "That photo couldn't be made small enough to send. Try another.",
  preview: "Here it is. Drag it round to face the front, then press Start facing this way.",
  startHere: "Start facing this way",
  startSet: "It starts facing this way.",
  save: "Save the inside",
  saving: (pct: number) => `Sending the inside… ${pct}%`,
  saved: "The inside's on the listing.",
  savedNoSpin: "The inside's saved. It shows once the listing has a 360° spin of the outside.",
  turned: "It starts facing that way now.",
  remove: "Take the inside off",
  removeAsk: "Take this listing's 360° photo of the inside off? Its pictures are deleted.",
  removeYes: "Yes, take it off",
  removeNo: "Keep it",
  removed: "The inside's been taken off.",
  another: "Use another photo",
  cancel: "Cancel",
} as const;
