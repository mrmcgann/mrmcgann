// How long members wait for our team (migration 171; register section 124): Admin → Waiting times. The queue says what's
// waiting now; this says how long things waited once they were dealt with, and whether that was by when we'd told members.
// The database keeps the times (queue_waits: never who it was about, or who on our team dealt with it) and adds them up
// (admin_waits()); these are the page's words. Pure: tests/unit/waits.test.mjs holds the lists and limits to the database's.
import { QUEUE_KINDS, type QueueKind } from "./queueWords.ts";

/** The periods the page looks back over, and how long the times are kept (wait_limits()). */
export const WAIT_LIMITS = { months: 25, itemDays: 90, periods: [28, 91, 364] } as const;

/** The kinds a member (or a business) is waiting to hear back about; the rest are checks of our own (queue_asked_kinds()). */
export const QUEUE_ASKED: QueueKind[] = ["report", "chat", "dispute", "feedback", "sale", "message", "courier", "store", "licence", "make", "lender", "adcomplaint", "invoicing", "cashout", "apiapp"];

/** Some waits in numbers (wait_sum()): hours, and null while there's nothing to work them out from. */
export interface WaitSum {
  done: number; on_time: number; late: number; missed: number; gone: number; waiting: number; overdue: number;
  middle: number | null; most: number | null; longest: number | null; oldest: number | null;
}
export interface WaitsData {
  days: number; unit: "day" | "week" | "month"; from: string; to: string; since: string | null;
  members: WaitSum; before: WaitSum;
  kinds: (WaitSum & { kind: QueueKind; asked: boolean; before: WaitSum })[] | null;
  over: (WaitSum & { at: string })[] | null;
  came: number[] | null;
}

const n1 = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** A wait as people say it: "25 minutes", "3 hours", "1 day 4 hours", "12 days". */
export function waitWords(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return "–";
  const minutes = Math.round(hours * 60);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return n1(minutes, "minute");
  const h = Math.round(hours);
  if (h < 24) return n1(h, "hour");
  const days = Math.floor(h / 24), rest = h % 24;
  return days >= 7 || !rest ? n1(Math.round(h / 24), "day") : `${n1(days, "day")} ${n1(rest, "hour")}`;
}

/** The share dealt with by when we'd told them: what's overdue now counts against it, so leaving the hard ones never helps. Null with nothing to go on. */
export function onTime(s: Pick<WaitSum, "on_time" | "late"> | null | undefined): number | null {
  const all = (s?.on_time ?? 0) + (s?.late ?? 0);
  return all ? s!.on_time / all : null;
}
/** "94%": never rounded up to all of them, nor down to none. */
export function onTimeWords(s: Pick<WaitSum, "on_time" | "late"> | null | undefined): string {
  const x = onTime(s);
  return x == null ? "–" : `${x >= 1 ? 100 : x <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(x * 100)))}%`;
}

/** Beside a number, what it was the time before: "It was 1 day 2 hours the 4 weeks before." Nothing when there was nothing then. */
export function wasLine(value: string, before: string, days: number): string {
  if (before === "–" || value === "–") return "";
  return before === value ? `The same as the ${WAITS_PAGE.period(days)} before.` : `It was ${before} the ${WAITS_PAGE.period(days)} before.`;
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** What came in on each day of the week, as rows for the bars. */
export const cameRows = (came: number[] | null | undefined): { label: string; value: number }[] => DAYS.map((label, i) => ({ label, value: came?.[i] ?? 0 }));

export const waitKind = (key: string): string => QUEUE_KINDS.find((k) => k.key === key)?.label ?? key;

export const WAITS_PAGE = {
  title: "Waiting times",
  heading: "How long members wait.",
  lede: "From when something reaches us to when it's dealt with, in real time: nights and weekends too, the way it feels to the person waiting.",
  yours: "You see the kinds your role deals with.",
  period: (days: number) => (days === 28 ? "4 weeks" : days === 91 ? "3 months" : "12 months"),
  tab: (days: number) => (days === 28 ? "4 weeks" : days === 91 ? "3 months" : "12 months"),
  onTime: "Dealt with on time",
  onTimeOf: (on: number, all: number) => `${on} of ${all}, by when we'd told them`,
  middle: "The middle wait",
  middleHint: "Half waited less than this, half more.",
  most: "Nine in ten waited less than",
  mostHint: (longest: string) => `The longest was ${longest}.`,
  now: "Waiting now",
  nowHint: (overdue: number, oldest: string) => (overdue ? `${overdue} overdue. The oldest has waited ${oldest}.` : `None overdue. The oldest has waited ${oldest}.`),
  nowNone: "Nobody's waiting on us.",
  toQueue: "Open the queue",
  nothing: "Nothing's been dealt with in this time yet.",
  since: (day: string) => `We began keeping these on ${day}, so there's nothing from before then.`,
  over: (unit: WaitsData["unit"]) => (unit === "day" ? "The middle wait in hours, each day" : unit === "week" ? "The middle wait in hours, each week (from its Monday)" : "The middle wait in hours, each month"),
  done: (unit: WaitsData["unit"]) => (unit === "day" ? "Dealt with, each day" : unit === "week" ? "Dealt with, each week (from its Monday)" : "Dealt with, each month"),
  asked: "What members are waiting to hear about.",
  ours: "Checks of our own.",
  oursLead: "Nobody's waiting to hear about these, but the sooner the better.",
  columns: ["What", "Dealt with", "On time", "Middle wait", "Nine in ten within", "Longest", "Waiting now"],
  overdue: (n: number) => `${n} overdue`,
  quiet: (names: string) => `Nothing in this time: ${names}.`,
  came: "When they come in",
  cameNote: "By the day of the week, Brisbane time: for deciding when to have people on.",
  download: "Download every month",
  how: "How these are worked out",
  howLines: [
    "A wait starts once it's ours: when a sale falls through, its buyer has 3 days to answer first.",
    "“On time” is by when we'd told the member, as the queue shows it. What's overdue now counts as late, so leaving the hard ones never makes this look better.",
    "Something that went by itself (a listing that ended before anyone looked at what it was flagged for) isn't counted as dealt with. If it was already late by then, it counts as late.",
    "It never says who on the team dealt with what. It's for seeing whether there are enough of us, and when.",
    `Each is kept for ${WAIT_LIMITS.months} months, without the member's name.`,
  ],
};
