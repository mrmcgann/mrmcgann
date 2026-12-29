// A person checks some of what Claude passed (migration 170; register section 125): Admin → Automatic checks. Each working
// day a few of the listings and questions the automatic checks let through, picked at random, come to trust and safety, who
// say whether Claude was right. What comes of that, and of what it flagged, is said here with how sure we can be: a share
// worked out from a few is only ever a range. The database picks them, keeps what was said and adds them up
// (admin_checks()); these are the page's words. Pure: tests/unit/checks.test.mjs holds the limits to the database's.
import { SCREEN_REASONS, screenReason, type ScreenKind, type ScreenReason } from "./screenWords.ts";

/** How many a week (the setting, and the most it can be), how long after Claude passed one it can be picked, and what the page looks back over (sample_limits()). */
export const SAMPLE_LIMITS = { week: 10, most: 50, days: 7, questions: 0.3, window: 90, year: 365, months: 25 } as const;
/** Under this many looked at, there's nothing to say yet about how often it misses something. */
export const SAMPLE_LEAST = 20;

export interface SampleWaiting {
  id: number; kind: ScreenKind; item: string; lot: number; title: string | null; picked_at: string; checked_at: string; text: string;
  photos: { id: string; path: string }[]; photos_all: number; seller: { id: string; member: string | null } | null;
}
export interface ChecksData {
  settings: { on: boolean; photos: number; sample: number } | null;
  mark: { at: string; ready?: boolean; waiting?: number } | null;
  waiting: SampleWaiting[];
  checked: { listing: number; question: number };
  flags: { n: number; right: number; fine: number; gone: number; waiting: number };
  samples: { kind: ScreenKind; n: number; missed: number }[];
  rules: { reason: string; flagged: number; right: number; fine: number; missed: number }[];
  models: { model: string; checked: number; flagged: number; sampled: number; missed: number }[];
  missed: { id: number; kind: ScreenKind; lot: number | null; title: string | null; reasons: string[]; note: string | null; at: string; by: string | null; up: boolean }[];
  down: { lot: number; title: string | null; at: string; why: string | null }[];
  down_n: number;
}

/** The range a share could really be in, 95 times in 100, from `hits` out of `n` looked at (Wilson's score interval: right for small numbers and for none at all). */
export function shareRange(hits: number, n: number): { low: number; high: number } | null {
  if (!(n > 0)) return null;
  const z = 1.96, p = hits / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/** A share as people read it: "none", "0.3%", "6%", "12%", "all". */
export function shareWords(x: number): string {
  if (x <= 0) return "none";
  if (x >= 1) return "all";
  if (x < 0.001) return "under 0.1%";
  return `${x < 0.1 ? Math.round(x * 1000) / 10 : Math.min(99, Math.round(x * 100))}%`;
}

const things = (kind: ScreenKind, n: number) => (kind === "listing" ? (n === 1 ? "listing" : "listings") : n === 1 ? "question" : "questions");
const count = (n: number) => n.toLocaleString("en-AU");

/** What a person found in what Claude passed, over the last year: "We've looked at 60 listings it passed and found something in 1…". */
export function missedLine(kind: ScreenKind, n: number, missed: number): string {
  if (!n) return kind === "listing" ? "Nobody's looked at a listing it passed yet." : "Nobody's looked at a question it passed yet.";
  const said = `We've looked at ${count(n)} ${things(kind, n)} it passed, and ${missed === 0 ? "it was right every time" : missed === n ? `it missed something in ${n === 1 ? "it" : "every one"}` : `it missed something in ${count(missed)}`}.`;
  if (n < SAMPLE_LEAST) return `${said} That's too few to say how often it does (${SAMPLE_LEAST} or more will).`;
  const r = shareRange(missed, n)!;
  return `${said} So it's likely missing something in ${missed === 0 ? `no more than ${shareWords(r.high)}` : `between ${shareWords(r.low)} and ${shareWords(r.high)}`} of the ${things(kind, 2)} it passes.`;
}

/** What came of its flags: "When it flags something, it's right 9 times in 10." */
export function flagsLine(f: ChecksData["flags"]): string {
  const said = f.right + f.fine;
  if (!f.n) return "It hasn't flagged anything in that time.";
  if (!said) return "Nobody's said yet whether any of them were right.";
  const share = f.right / said;
  return `${count(f.right)} of the ${count(said)} we've dealt with ${f.right === 1 ? "was" : "were"} right${said >= SAMPLE_LEAST ? ` (${Math.round(share * 100)}%)` : ""}, and ${count(f.fine)} looked fine.`;
}

/** The rules a person can say it missed, for a listing or a question. */
export const missedRules = (kind: ScreenKind): { key: ScreenReason; label: string }[] => SCREEN_REASONS.filter((r) => r.on.includes(kind)).map((r) => ({ key: r.key, label: r.label }));

export const CHECKS_PAGE = {
  title: "Automatic checks",
  heading: "How good are the checks?",
  lede: "Claude looks over every listing and question, and anything it flags comes to the queue. What it lets through, nobody would see. So each working day we pick a few of those at random, for one of us to look at.",
  toLook: "Look at these.",
  toLookLead: "Claude passed each one. Read what it read and look at the photos it saw, then say whether it was right.",
  more: (n: number) => (n === 1 ? "1 more after these." : `${n} more after these.`),
  none: "Nothing to look at just now. The next ones are picked in the morning.",
  noneOff: "Nothing's being picked: the number a week is 0.",
  checksOff: "The automatic checks are off, so there's nothing new to pick from.",
  listing: "A listing",
  question: "A question",
  passed: (when: string) => `Claude passed it ${when}`,
  by: (who: string) => `Listed by ${who}`,
  saw: (seen: number, all: number) => (all === 0 ? "It has no photos." : seen >= all ? `Claude saw ${all === 1 ? "its photo" : `all ${all} of its photos`}.` : seen === 0 ? `Claude saw none of its ${all} photos.` : `Claude saw ${seen} of its ${all} photos.`),
  photo: (n: number) => `Photo ${n}`,
  open: "Open the listing",
  openQuestion: "Open the question",
  right: "Claude was right",
  missed: "It missed something",
  which: "What did it miss?",
  why: "What's wrong with it",
  whyHint: "A sentence for the team: what you saw, and where.",
  save: "Save what it missed",
  back: "Back",
  saidRight: "Saved: Claude was right about that one.",
  saidMissed: "Saved. Now deal with it on its own page:",
  saidMissedGo: "Open it",
  results: "How it's doing.",
  passedTitle: "What it passes",
  flagsTitle: "What it flags",
  over: (days: number) => `The last ${days} days`,
  overYear: "The last 12 months",
  checked: (listings: number, questions: number) => `It checked ${count(listings)} ${things("listing", listings)} and ${count(questions)} ${things("question", questions)}.`,
  flagged: (n: number, all: number) => (all ? `It flagged ${count(n)} of them (${n ? shareWords(n / all) : "none"}).` : ""),
  gone: (n: number) => (n ? `${count(n)} changed or came down before anyone looked.` : ""),
  waiting: (n: number) => (n ? `${count(n)} ${n === 1 ? "is" : "are"} waiting for one of us now.` : ""),
  toQueue: "Open the queue",
  range: "A range, because we only look at some of them: it would be right 95 times in 100.",
  rules: "Rule by rule.",
  rulesLead: "What it flagged over the last 90 days, and what we found it missed over the last 12 months. Where it's often wrong, its rule wants clearer words; where it misses things, look for them yourself.",
  ruleColumns: ["Rule", "Flagged", "Right", "Looked fine", "Missed"],
  models: "By model.",
  modelColumns: ["Model", "Checked", "Flagged", "Looked at", "Missed"],
  misses: "What it missed.",
  missesNone: "Nothing yet.",
  missedOn: (what: string, by: string | null, when: string) => `${what}, found by ${by ?? "someone on the team"} ${when}`,
  stillUp: "Still up",
  down: "Passed, then taken down by us.",
  downLead: (n: number) => (n === 1 ? "1 listing it passed came down later. It may be nothing the words or photos showed: a seller sometimes asks." : `${count(n)} listings it passed came down later. It may be nothing the words or photos showed: a seller sometimes asks.`),
  settings: "How many we look at.",
  week: "Picked each week",
  weekHint: "Shared out over Monday to Friday. More makes the numbers surer; 0 stops picking.",
  saveWeek: "Save",
  savedWeek: (n: number) => (n ? `Saved: ${n} a week from tomorrow morning.` : "Saved: nothing more will be picked."),
  checksTitle: "The checks themselves",
  checksOn: "On: every listing and question is looked over.",
  checksAreOff: "Off: nothing's being looked over.",
  turnOn: "Turn them on",
  turnOff: "Turn them off",
  turnOffAsk: "Turn the checks off? New listings and questions won't be looked over by anything until they're back on.",
  photos: "Photos of each listing it sees",
  photosHint: "The first ones, up to 16. More costs more to check.",
  ownerOnly: "An owner can turn the checks on or off, and choose how many photos they see.",
  how: "How this works",
  howLines: [
    "They're picked at random from what Claude passed in the last week that's still up, about three in ten of them questions.",
    "If one changes or comes down before anyone looks, it's left out and another takes its place.",
    "“Right” and “looked fine” are what our team said in the queue. A flagged listing we took down, or a question we hid, counts as right.",
    "Nothing here is shown to members, and Claude never sees it.",
  ],
};

/** The queue's words for one to look at. */
export const sampleTitle = (kind: ScreenKind, title: string | null): string => (kind === "question" ? `A question Claude passed on ${title ?? "a listing"}` : `Claude passed ${title ?? "a listing"}`);
export const missedReasons = (keys: string[]): string => keys.map(screenReason).join(", ");
