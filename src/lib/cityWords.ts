// The backup city (migration 179; CLAUDE.md, "The backup city"): Tyrebiter runs in Sydney, and Melbourne has a second one, asleep, that
// everyone can be moved to. This is what Admin → Backup city says about the two, about moving everyone, and about every backup and whether it
// could be put back. Pure: tests/unit/backupcity.test.mjs holds the numbers to city_limits() in the migration.
import { queueWhen } from "./queueWords.ts";

/** city_limits(), word for word: how long nothing's taken for at most (seconds); how long a move that's asked for waits for something to come and do
 *  it (minutes), and how close auctions with bids on them can be to closing (minutes); how old the last look at the other city, the backup kept
 *  there and the sealed one can be (hours), and how old the last one put back can be (days); how far behind the copy can be (seconds); how long
 *  before the same thing's done again (hours), and before another's sent for (minutes); how far on numbers are moved after a takeover; and how
 *  long moves and backups are kept (days). */
export const CITY_LIMITS = { hold: 60, asked: 60, closing: 30, check: 30, copy: 30, sealed: 30, restored: 40, behind: 30, again: 20, nudge: 10, raise: 1000000, keep: 730 } as const;

/** A city as people say it. */
export const cityName = (city: string | null | undefined) => (city ? city.charAt(0).toUpperCase() + city.slice(1) : "");

export type MoveStatus = "asked" | "going" | "done" | "stopped";
/** One move, as city_move_doc() gives it. */
export interface CityMove {
  id: number; kind: "over" | "lost"; from_city: string; to_city: string; turn: number | null; by: string | null; why: string; status: MoveStatus;
  asked_at: string; began_at: string | null; held_at: string | null; open_at: string | null; ended_at: string | null; lost_from: string | null; lost_to: string | null; words: string | null;
}
export type BackupKind = "copied" | "sealed" | "restored" | "opened";
/** One backup, or one that was put back (backup_runs). */
export interface BackupRun {
  id: number; kind: BackupKind; started_at: string; ended_at: string | null; ok: boolean | null; name: string | null; taken_at: string | null;
  tables: number | null; row_count: number | null; bytes: number | null; seconds: number | null; words: string | null;
}
/** What the last look at the other city found (Cities/CityCare.cs). */
export interface CityLook { at: string; city: string; other: string; problems: string[]; behind?: number; backup?: string; copy?: string; processors?: number }
export interface CityNotNow { why: "one" | "going" | "update" | "closing"; n?: number }
export interface CityPage {
  city: { city: string; turn: number; since?: string } | null;
  not_now: CityNotNow | null;
  check: CityLook | null;
  going: CityMove | null;
  moves: CityMove[];
  backups: BackupRun[];
  last: Partial<Record<BackupKind, BackupRun>>;
  /** What's set up here (infra/cities.tf): whether there's another city, with a copy of the database kept ready or only backups; what's sent to
   *  another company; whether they're put back each month; and whether anything can be started from here. */
  set: { two: boolean; standby: boolean; copies: boolean; sealed: boolean; restores: boolean; ready: boolean; cities: string[] };
}

/** Each kind of backup: what it's called and what it's for. */
export const BACKUP_KINDS: Record<BackupKind, { name: string; what: string; every: "night" | "month" }> = {
  copied: { name: "Kept in the other city", what: "The whole database, taken every night and kept in the city nobody's in, so it can be carried on from there.", every: "night" },
  sealed: { name: "Kept with another company", what: "The whole database, sealed so only we can open it and sent outside Google every night. That company can't read it, and nobody can delete it early.", every: "night" },
  restored: { name: "Google's, put back", what: "Once a month the newest is put back somewhere apart, looked through and timed, to see that it can be.", every: "month" },
  opened: { name: "The sealed one, put back", what: "Once a month, the same for the one kept with the other company, from nothing but what's kept there.", every: "month" },
};

export const CITY_PAGE = {
  title: "Backup city",
  heading: "Backup city.",
  lede: "Everything runs in one city, and a second one is there to take over if that goes down. Moving everyone is always somebody's decision: nothing here ever does it by itself.",
  one: "There's no backup city yet, so everything's in Sydney. The backups are below. infra/README.md, \"The backup city\", says how to switch one on.",
  notReady: "The jobs that look after the cities and the backups aren't set up here, so nothing can be started from this page.",
  cantLoad: "The backup city couldn't be loaded.",
  // which one's in charge
  hereTitle: (city: string) => `Everyone's in ${city}`,
  since: (when: string) => `Since ${when}.`,
  first: "It's always been here.",
  // the other one
  readyTitle: (city: string) => `${city}'s ready to take over`,
  notReadyTitle: (city: string) => `${city} isn't ready to take over`,
  noLookTitle: (city: string) => `Nobody's looked at ${city} yet`,
  noLook: "It's looked at once a day, between 10 am and 4 pm in Brisbane. Until it has been, there's nothing to move to.",
  looked: (when: string) => `Last looked at ${when}: once a day, between 10 am and 4 pm in Brisbane, its servers are woken and asked, and what can be put right is.`,
  behind: (seconds: string) => `Its copy of the database is ${seconds} behind.`,
  fromBackup: (when: string) => `It has no copy of the database, only a backup from ${when}: putting that back takes an hour or more, and whatever was done since would be lost.`,
  // moving everyone
  moveTitle: (city: string) => `Move everyone to ${city}`,
  moveLead: "Nothing's lost, and pages stay open. For a minute or two in the middle nobody can send anything: they're told to give it a minute and try again, so pick a quiet time.",
  moveFromBackup: "Not from here: it only has a backup, so moving there would lose whatever was done since. It's for when this city has gone.",
  move: (city: string) => `Move everyone to ${city}`,
  moveWhy: "Why?",
  owners: "Only an owner can move everyone.",
  hurry: (city: string) => `If it can't wait, because Google says ${city}'s in trouble, do it from GitHub instead (the website or the phone app): Actions → Backup city → Run workflow → over, with "anyway" ticked. That doesn't wait for auctions about to close.`,
  gone: (city: string) => `If ${city} itself goes down, this page goes with it. On GitHub: Actions → Backup city → Run workflow → lost. Put a notice on the status page there too.`,
  // one that's going
  goingTitle: (from: string, to: string) => `Moving everyone from ${from} to ${to}`,
  goneTitle: (from: string, to: string) => `${from} has gone: switching to ${to}`,
  asked: "Waiting for the job that does it: a minute or so.",
  began: (to: string) => `Getting ${to} ready. Nobody's noticed anything yet.`,
  held: "Nothing can be sent just now, for a minute or two: the last of it's going across, and the two databases are changing places.",
  open: (to: string) => `${to}'s taking everything. The rest is tidying up.`,
  letGo: "Don't move everyone",
  // what's been done
  movesTitle: "Moves so far",
  none: "None yet.",
  over: (to: string) => `Moved to ${to}`,
  lost: (to: string) => `Switched to ${to} after losing the other`,
  stopped: (to: string) => `Not moved to ${to}`,
  by: (who: string, when: string) => `${who}, ${when}`,
  quiet: (seconds: string) => `Nothing could be sent for ${seconds}.`,
  lostBetween: (from: string, to: string) => `Whatever was done between ${from} and ${to} was lost.`,
  // backups
  backupsTitle: "Backups",
  backupsLead: "A backup is only as good as the last time it was put back, so that's done every month.",
  off: "Not set up.",
  never: "None yet.",
  going: "It's being done now.",
  lastGood: (when: string) => `The last good one: ${when}`,
  runsTitle: "The latest",
  went: { ok: "Good", bad: "Went wrong", going: "Going" },
} as const;

/** Why everyone can't be moved just now, as a sentence (city_not_now_words() in the migration, for whoever asks anyway). */
export function notNowLine(n: CityNotNow | null): string | null {
  if (!n) return null;
  if (n.why === "one") return "There's only one city here.";
  if (n.why === "going") return "Everyone's being moved already.";
  if (n.why === "update") return "A new version is going up. Wait until it's done.";
  return n.n === 1 ? `An auction with bids on it closes in the next half hour. Wait until it has.` : `${n.n ?? "Some"} auctions with bids on them close in the next half hour. Wait until they have.`;
}

/** "0.2 seconds", "7 seconds", "12 minutes", "2 hours". */
export function lasted(seconds: number): string {
  if (seconds < 10) { const s = seconds.toFixed(1); return s === "1.0" ? "1 second" : `${s} seconds`; }
  const [n, word] = seconds < 100 ? [Math.round(seconds), "second"] : seconds < 5400 ? [Math.round(seconds / 60), "minute"] : [Math.round(seconds / 3600), "hour"];
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** How far behind the copy is (thousandths of a second, as it's measured). */
export const behindBy = (ms: number) => (ms < 1000 ? "less than a second" : lasted(ms / 1000));

/** "62.0 MB", "1.4 GB". */
export const weighs = (bytes: number) => bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

const between = (a: string | null, b: string | null) => (a && b ? (Date.parse(b) - Date.parse(a)) / 1000 : null);

/** Where one that's going is up to, in words. */
export function moveNow(m: CityMove): string {
  const to = cityName(m.to_city);
  return m.open_at ? CITY_PAGE.open(to) : m.held_at ? CITY_PAGE.held : m.began_at ? CITY_PAGE.began(to) : CITY_PAGE.asked;
}

/** One that's over: what it was, and what it cost (once: how it ended usually says how long nothing could be sent). */
export function moveLines(m: CityMove): string[] {
  const quiet = m.kind === "over" && m.status === "done" ? between(m.held_at, m.open_at) : null;
  return [
    ...(quiet != null && !m.words?.includes("Nothing could be sent for") ? [CITY_PAGE.quiet(lasted(quiet))] : []),
    ...(m.kind === "lost" && m.status === "done" && m.lost_from && m.lost_to ? [CITY_PAGE.lostBetween(queueWhen(m.lost_from), queueWhen(m.lost_to))] : []),
    ...(m.words ? [m.words] : []),
  ];
}
export const moveName = (m: CityMove) => (m.status === "stopped" ? CITY_PAGE.stopped : m.kind === "lost" ? CITY_PAGE.lost : CITY_PAGE.over)(cityName(m.to_city));

/** What there is to say of a backup besides how it went: its size, and how long it took. */
export function backupFacts(b: BackupRun): string {
  return [
    b.tables && b.row_count ? `${b.tables} tables, ${b.row_count.toLocaleString("en-AU")} rows` : null, b.bytes ? weighs(b.bytes) : null, b.seconds != null ? `took ${lasted(Math.max(1, b.seconds))}` : null,
  ].filter(Boolean).join(", ");
}

/** What Site health says of each kind (src/lib/healthChecks.ts): how it went, for how long it hasn't, that it never has, and that it went wrong. */
export const BACKUP_HEALTH: Record<BackupKind, { good: string; late: string; never: string; wrong: string }> = {
  copied: { good: "A backup was kept in the other city {t} ago", late: "No backup's been kept in the other city for {t}", never: "No backup's been kept in the other city yet", wrong: "The backup that was to be kept in the other city went wrong {t} ago" },
  sealed: { good: "Everything was sealed and sent to another company {t} ago", late: "Nothing's been sealed and sent to another company for {t}", never: "Nothing's been sealed and sent to another company yet", wrong: "Sealing everything and sending it to another company went wrong {t} ago" },
  restored: { good: "A backup was put back {t} ago, and everything was in it", late: "No backup's been put back, to see that it can be, for {t}", never: "No backup's been put back yet, to see that it can be", wrong: "The backup that was put back {t} ago wasn't right" },
  opened: { good: "The sealed backup was opened and put back {t} ago, and everything was in it", late: "The sealed backup hasn't been opened and put back for {t}", never: "The sealed backup hasn't been opened and put back yet", wrong: "The sealed backup that was opened {t} ago wasn't right" },
};

/** Which kinds are set up here, in the order they're shown. */
export const backupsSet = (set: CityPage["set"]): BackupKind[] =>
  (["copied", "sealed", "restored", "opened"] as const).filter((k) => (k === "copied" ? set.copies : k === "sealed" ? set.sealed : k === "restored" ? set.restores : set.sealed && set.restores));
