// Knowing before members have to tell us (migration 180; CLAUDE.md, "Early warning"): what Admin → Early warning says about what people do
// here and whether it's working, our own robot's rounds, what's going to run out, the parts that can be turned off in a hurry, and why
// something went wrong (on Admin → On call too). Pure: tests/unit/earlywarning.test.mjs holds it to the migration and the API's own lists.
import { queueWhen } from "./queueWords.ts";

/** early_limits(), word for word: how long each count is kept (minutes; ten-minute counts, in days; each day's, in days; why people were turned
 *  away, in days), how many weeks "usual" goes by, how long causes and rounds are kept (days), and, while a problem stays open, how long after
 *  somebody heard of something its failing again is news, and how long "I'm on it" covers something new (minutes); how long something left open in
 *  the database, or slow there, can hold others up before it's said (seconds); and the hours, in Brisbane, when what can wait for the morning does. */
export const EARLY_LIMITS = { minutes: 1560, slots: 36, days: 800, reasons: 8, weeks: 4, causes: 730, rounds: 14, again: 30, stale: 60, leftOpen: 15, slow: 120, nightFrom: 20, nightTo: 7 } as const;

// ---- the parts that can be turned off

export type SwitchKey = "live" | "closer" | "memory" | "photo_search" | "describe" | "screening" | "spin_blur" | "device" | "causes";
/** early_switches(), in the order the page shows them: what each is called, what's left without it, and when it's worth doing. */
export const SWITCHES: Record<SwitchKey, { name: string; without: string; when: string }> = {
  live: { name: "Live prices", without: "Prices stop being sent as they change. Every page and app looks for itself every few seconds instead.", when: "Prices on screens are wrong or stuck, or the live servers are what's struggling." },
  closer: { name: "Closing on the second", without: "The clock closes auctions, once a minute. A bid still has to be in by the time the auction says.", when: "Auctions are closing when they shouldn't." },
  memory: { name: "Searching from memory", without: "Searches ask the database instead of each server's own copy of what's for sale. That's slower, and more work for the database.", when: "Searches are finding the wrong things. Not when the database is what's struggling." },
  photo_search: { name: "Search by photo", without: "The camera goes from the search box.", when: "It's failing, or costing too much." },
  describe: { name: "Write it for me", without: "Sellers write their own descriptions.", when: "It's failing, or writing something it shouldn't." },
  screening: { name: "The automatic checks", without: "Claude stops looking over new listings and questions. What members report still comes to the queue.", when: "They're flagging everything, or costing too much." },
  spin_blur: { name: "Blurring a spin's background", without: "New 360° spins show the background as it was.", when: "It's failing." },
  device: { name: "Log-ins tied to the computer", without: "Chrome and Edge stop being asked to tie each log-in to the computer it's made on, and ones that are go on without it. A copied log-in could be used somewhere else until it's ended.", when: "Members on Chrome or Edge keep being logged out." },
  causes: { name: "Claude's look into problems", without: "What changed just before a problem is still worked out by our own rules. Claude isn't asked.", when: "It's pointing the wrong way, or costing too much." },
};
export const SWITCH_KEYS = Object.keys(SWITCHES) as SwitchKey[];

// ---- what the page's given (GET /api/admin/early-warning: admin_early())

export interface EarlyCheck { key: string; area: string; status: "ok" | "warn" | "fail" | "off"; title: string; detail: string | null; fix: string | null; since: string }
/** Asked, worked, turned away, failed (and slow, for the last hour). */
export type Went = [number, number, number, number, number?];
export interface RoundStep { key: string; ok: boolean; ms: number; why?: string }
export interface Round { at: string; ok: boolean; ms: number; steps: RoundStep[] }
export interface KeptDate { id: number; what: string; due_on: string; every: "year" | "once"; note: string | null; days: number; done_at: string | null; done_by: string | null }
export interface SwitchSaid { on: boolean; why: string; at: string; by: string }
export interface CauseBrief { id: number; incident: number; title: string; at: string; status: CauseStatus; sure: CauseSure | null; cause: string | null; verdict: Verdict | null; took_ms: number | null }
export interface EarlyPage {
  at: string;
  since: string | null;
  weeks: number | null;
  checks: EarlyCheck[];
  journeys: Record<string, { hour: Went | null; days: [string, number, number, number, number][] | null; month: Went | null }>;
  rounds: { last: Round[]; day: { n: number; bad: number }; bad: { at: string; steps: RoundStep[] }[] };
  coming: { at: string; items: { key: string; status: "ok" | "warn" | "fail"; title: string; detail: string | null; fix: string | null }[] } | null;
  dates: KeptDate[];
  switches: Record<string, { on: boolean; said: SwitchSaid | null }>;
  causes: CauseBrief[];
  score: { asked: number; right: number; partly: number; wrong: number; cost: number };
  /** the things people do, in order: their key, their name, and how they're counted */
  names: { key: string; name: string; how: "done" | "follows" | "more" }[];
  /** what's here to do it with: whether the rounds and the morning look are on, Claude, Google's logs and the code; and how many looks Claude has a day */
  set: { on: boolean; claude: boolean; logs: boolean; code: boolean; most: number };
}

// ---- why something went wrong

export type CauseStatus = "waiting" | "looking" | "done" | "failed";
export type CauseSure = "likely" | "possible" | "cant_tell";
export type Verdict = "right" | "partly" | "wrong";
export interface Cause {
  id: number; incident: number; round: number; look: number; status: CauseStatus; began_from: string | null; began_to: string | null;
  /** what it's about, by name: what's failed since the last look at the same problem, when anything has */
  about?: string | null;
  timeline: { at: string; kind: string; words: string }[];
  suspects: { kind: string; words: string; why: string; score: number; at: string | null }[];
  /** which Claude looked, or "rules" when only our own rules did */
  model: string | null; cost: number | null; sure: CauseSure | null; cause: string | null;
  because: { said: string; saw: string; from: string }[]; first: string[]; words: string | null; took_ms: number | null; ended_at: string | null;
  verdict: { said: Verdict; note: string | null; by: string | null; at: string } | null;
}

/** Where Claude read something, in words: the tools it's given (the API's Early/CauseWords.cs) have names nobody else should have to read. */
export const CAUSE_FROM: Record<string, string> = {
  what_people_did: "what people did, minute by minute", new_in_the_logs: "the servers' logs", recent_errors: "the faults recorded", error_detail: "the faults recorded", clock_runs: "what the clock did", message_failures: "messages that failed",
  database_activity: "the database", version_changes: "what changed in the last version", find_files: "the code", read_file: "the code",
};

/** The time in Brisbane, "2:02 pm", as the API writes it in what changed (Suspects.Clock()). */
export function brisbaneClock(iso: string): string {
  const [h, min] = new Date(Date.parse(iso) + 10 * 3600_000).toISOString().slice(11, 16).split(":");
  return `${Number(h) % 12 || 12}:${min} ${Number(h) < 12 ? "am" : "pm"}`;
}

export const CAUSE_WORDS = {
  title: "Why it might have happened",
  about: (what: string) => `This is about: ${what}.`,
  waiting: "What changed just before it is being worked out. That takes a minute, and Claude's look a few more.",
  looking: "Claude's looking into it, which takes a few minutes. What changed just before is already here.",
  likely: "This probably did it",
  possible: "This might have done it",
  cant_tell: "We can't tell what did it",
  failed: "It couldn't be looked into",
  byRules: "Only our own rules have looked, by what changed just before. Check it before you do anything.",
  byClaude: "Claude worked this out by itself, from our own records. It's often wrong, so check it before you do anything. Nothing's been changed.",
  because: "What that goes by",
  saw: (words: string, from: string) => `“${words}” (${CAUSE_FROM[from.trim()] ?? "our own records"})`,
  first: "What to try first",
  timeline: "What changed around then",
  suspects: "What our own rules suspect, by timing",
  noSuspects: "Nothing we keep a record of changed just before it.",
  took: (seconds: number, cost: number | null) => `It took ${seconds < 90 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`}${cost ? ` and cost about US$${cost.toFixed(2)}` : ""}.`,
  again: "Have another look",
  ask: "Was that it?",
  verdicts: { right: "Yes, that was it", partly: "Partly", wrong: "No" } as Record<Verdict, string>,
  verdictNote: "What it really was, so the next one's better",
  told: (v: NonNullable<Cause["verdict"]>) => `${v.by ?? "Someone"} said: ${{ right: "yes, that was it", partly: "partly", wrong: "no" }[v.said]}${v.note ? `. ${v.note}` : ""}`,
} as const;

/** When it began, in words. */
export function causeBegan(c: Pick<Cause, "began_from" | "began_to">): string | null {
  if (!c.began_to) return null;
  const from = c.began_from ? Date.parse(c.began_from) : NaN, to = Date.parse(c.began_to);
  return from < to - 90_000 ? `It began some time between ${brisbaneClock(c.began_from!)} and ${brisbaneClock(c.began_to)}: nobody had tried in between.` : `It began at about ${brisbaneClock(c.began_to)}.`;
}

/** What's said of one that's finished: how sure, or that it couldn't be done. */
export const causeHeading = (c: Pick<Cause, "status" | "sure">): string | null =>
  c.status === "failed" ? CAUSE_WORDS.failed : c.status === "done" ? CAUSE_WORDS[c.sure ?? "cant_tell"] : null;

/** How often it's been right, and what it's cost. */
export function scoreLine(s: EarlyPage["score"]): string {
  if (!s.asked) return "Claude hasn't been asked about anything in the last 90 days.";
  const told = s.right + s.partly + s.wrong;
  const said = [s.right && `right ${times(s.right)}`, s.partly && `partly right ${times(s.partly)}`, s.wrong && `wrong ${times(s.wrong)}`].filter(Boolean).join(", ");
  return `Claude's looked into ${s.asked} ${s.asked === 1 ? "problem" : "problems"} in the last 90 days, for about US$${s.cost.toFixed(2)}. ${told ? `It was ${said}.` : "Nobody's said yet whether it was right."}`;
}
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

// ---- what people do here

/** How much of what was asked for could be answered: never rounded up to all of it when some wasn't. */
export function answered(asked: number, failed: number): string | null {
  if (!(asked > 0)) return null;
  if (!(failed > 0)) return "100%";
  const p = Math.min(99.99, Math.floor((1 - failed / asked) * 10_000) / 100);
  return `${p.toFixed(p >= 99 ? 2 : 1)}%`;
}

export type DayWent = "none" | "good" | "some" | "bad";
/** How a day went: nearly everything answered, or a few in a thousand not, or more than one in a hundred. */
export const dayWent = (asked: number, failed: number): DayWent => (asked <= 0 ? "none" : failed <= 2 || failed / asked <= 0.001 ? "good" : failed / asked <= 0.01 ? "some" : "bad");

const DAY = 86_400_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const earlyDay = (day: string) => { const [, m, d] = day.split("-").map(Number); return `${d} ${MONTHS[m - 1]}`; };

/** The last 30 days, oldest first, a day with nothing in it included. */
export function thirtyDays(days: EarlyPage["journeys"][string]["days"], now: string): { day: string; went: DayWent; said: string }[] {
  const by = new Map((days ?? []).map((d) => [d[0], d]));
  const today = Math.floor((Date.parse(now) + 10 * 3600_000) / DAY);
  return Array.from({ length: 30 }, (_, i) => {
    const day = new Date((today - 29 + i) * DAY).toISOString().slice(0, 10);
    const [, asked, , , failed] = by.get(day) ?? [day, 0, 0, 0, 0];
    return { day, went: dayWent(asked, failed), said: `${earlyDay(day)}: ${asked > 0 ? `${count(asked)} asked for, ${answered(asked, failed)} answered` : "nobody asked"}` };
  });
}

/** The same in words, for whoever can't see the squares: only the days that weren't good. */
export function thirtySaid(days: ReturnType<typeof thirtyDays>): string {
  const off = days.filter((d) => d.went === "some" || d.went === "bad");
  if (days.every((d) => d.went === "none")) return "Nothing's been counted yet.";
  return off.length ? off.map((d) => d.said).join(". ") : "Every day was a good one.";
}

export const count = (n: number) => n.toLocaleString("en-AU");

/** The last hour of one of them, in words. */
export function hourSaid(hour: Went | null, how: EarlyPage["names"][number]["how"]): string {
  if (!hour || !hour[0]) return "None in the last hour";
  const [asked, worked, refused, failed] = hour;
  if (how === "more") return `${count(asked)} in the last hour`;
  if (how === "follows") return `${count(asked)} started in the last hour, ${count(worked)} finished`;
  return `${count(asked)} in the last hour${failed ? `, ${count(failed)} failed` : ""}${refused ? `, ${count(refused)} turned away` : ""}`;
}

/** Each step of our own rounds, in order (the API's Early/Rounds.cs does them). */
export const ROUND_STEPS: Record<string, string> = {
  home: "Open the site", script: "Load its scripts", search: "Search", listing: "Open a listing", photo: "See its photo", live: "Follow its price", ours: "Check our pages are as we built them", login: "Log in", me: "Open its own account", bid: "Try a bid that has to be refused", logout: "Log out",
};

export const dueIn = (days: number) => (days < -1 ? `${-days} days ago` : days === -1 ? "yesterday" : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);

/** What's said about the state of it all, first: how many things members do aren't going right. */
export function membersLine(checks: EarlyCheck[]): { bad: boolean; line: string } {
  const off = checks.filter((c) => c.key.startsWith("journeys.") && c.key !== "journeys.all" && (c.status === "fail" || c.status === "warn"));
  if (!off.length) return { bad: false, line: "Everything members do here is going as it should." };
  return { bad: off.some((c) => c.status === "fail"), line: off.length === 1 ? "One thing members do isn't going as it should." : `${off.length} things members do aren't going as they should.` };
}

/** What's wrong with a date somebody's typed in, checked here first (admin_kept_date_save() has the last word). */
export function keptDateProblem(d: { what: string; due_on: string; note: string }): string | null {
  const what = d.what.trim().replace(/\s+/g, " ");
  if (what.length < 3 || what.length > 80) return "Say what it is, in 3 to 80 characters.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.due_on)) return "Choose the day it's due.";
  if (d.note.trim().length > 300) return "Keep the note to 300 characters.";
  return null;
}

/** Dates worth keeping, offered while there are none: the ones nothing here can look up. */
export const DATE_IDEAS = ["The domain name (tyrebiter.com.au)", "Apple Developer membership", "Insurance", "Business name and company fees (ASIC)", "The card our companies are paid with"] as const;

export const EARLY_PAGE = {
  title: "Early warning",
  heading: "Early warning.",
  lede: "Whether what members do here is working, minute by minute; what our own robot finds, day and night; and what's going to run out. Anything that's really failing pages whoever's on call. Anything that only needs a look is emailed to them once, in the day.",
  cantLoad: "Early warning couldn't be loaded.",
  // what members do
  membersTitle: "What members do",
  membersLead: "Every request is counted by what it was for, never by who made it. Each is held to the same hour of the last few weeks, and to how many people are here.",
  counting: (since: string) => `We've been counting since ${queueWhen(since)}. Knowing what's gone quiet takes two weeks of counting; everything else works from the start.`,
  nothing: "Nothing's been counted yet.",
  month: (share: string) => `${share} answered in 30 days`,
  days: "The last 30 days, a square each",
  key: { good: "A good day", some: "A few in a thousand couldn't be answered", bad: "More than 1 in 100 couldn't be answered", none: "Nobody asked" } as Record<DayWent, string>,
  pill: { ok: ["good", "Fine"], warn: ["watch", "Worth a look"], fail: ["act", "Not working"], off: ["off", "Off"] } as Record<EarlyCheck["status"], [string, string]>,
  // our own rounds
  roundsTitle: "Our own rounds",
  roundsLead: "Every five minutes our own robot comes in by the front door and does what a member would. It's the only thing that would notice at three in the morning.",
  roundsOff: "The rounds aren't running here. They start by themselves on the live site.",
  roundsNone: "None yet. The first is in the next few minutes.",
  roundsDay: (n: number, bad: number) => `${count(n)} in the last day, ${bad ? `${count(bad)} that didn't go right` : "every one of them right"}.`,
  roundOk: (ms: number) => `Everything worked, in ${(ms / 1000).toFixed(1)} seconds`,
  roundBad: (steps: RoundStep[]) => steps.filter((s) => !s.ok).map((s) => `${ROUND_STEPS[s.key] ?? s.key}: ${s.why ?? "didn't work"}`).join(". "),
  roundsBadTitle: "The last ones that didn't go right",
  // coming up
  comingTitle: "Coming up",
  comingLead: "Looked up each morning: certificates, credit for texts, passes that run out, and what our companies are waiting for from us.",
  comingNone: "It's looked at each morning, from about a quarter past nine, once the site's live.",
  comingAt: (when: string) => `Looked at ${when}.`,
  datesTitle: "Dates to keep",
  datesLead: "The ones only a person knows. You're told a month before, and whoever's on call is paged in the last three days.",
  datesNone: "None yet. These are worth putting in:",
  what: "What it is",
  dueOn: "The day it's due",
  every: { year: "It comes round every year", once: "Just this once" } as Record<KeptDate["every"], string>,
  note: "Anything to know (where to renew it, who has the log-in)",
  addDate: "Add it",
  saveDate: "Save",
  change: "Change",
  never: "Never mind",
  done: "Done",
  doneConfirm: (d: KeptDate) => (d.every === "year" ? "It's been seen to. It's due again a year on." : "It's been seen to, and comes off the list."),
  remove: "Take it off",
  removeConfirm: "Nobody's told about it any more.",
  dueLine: (d: KeptDate) => `${earlyDay(d.due_on)} ${d.due_on.slice(0, 4)}, ${dueIn(d.days)}${d.every === "year" ? ", every year" : ""}`,
  doneLine: (by: string | null, when: string) => `Last seen to by ${by ?? "someone"}, ${when}`,
  // turning parts off
  switchesTitle: "Turn a part off in a hurry",
  switchesLead: "Each of these has something simpler behind it, so the site carries on without it, a little worse. It takes a few seconds to reach everyone, and Site health says so until it's on again.",
  on: "On", off: "Off",
  turnOff: "Turn it off", turnOn: "Turn it back on",
  why: "Why (5 characters or more)",
  offBy: (s: SwitchSaid) => `Turned off by ${s.by}, ${queueWhen(s.at)}: ${s.why}`,
  whenTo: "Turn it off when:",
  // why things went wrong
  causesTitle: "Why things went wrong",
  causesLead: "As a problem opens, what changed just before it is worked out by our own rules, and Claude goes through it all with tools that can only read. It never changes anything. Saying whether it was right is how you'll know how much to listen to it.",
  noClaude: "Claude isn't set up here (the Anthropic key), so only our own rules look.",
  mostADay: (n: number) => `Claude looks into ${n} problems a day at most.`,
  causesNone: "Nothing yet.",
  open: "Open it",
} as const;
