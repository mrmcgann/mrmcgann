// Safe updates (migration 178; CLAUDE.md, "Safe updates"): a new version goes to a few people first, then more, then everyone, and is
// put back by itself if it answers any worse than the one before. This is what Admin → Updates says about them. Pure:
// tests/unit/safeupdates.test.mjs holds the numbers to update_limits() in the migration.
import { queueWhen } from "./queueWords.ts";

/** update_limits(), word for word: the hours one starts in (Brisbane's), on how many days of the week; how many auctions with bids on
 *  them closing within the hour hold one up; how long the updater can be quiet before another takes over (seconds), how long one can go on
 *  before it's stuck (minutes), how often another updater is sent for (seconds); how long a server can be quiet before it's taken to have
 *  stopped by itself (seconds); how long what's counted is kept, and what happened (days). */
export const UPDATE_LIMITS = { from: 9, to: 15, days: 5, closing: 40, lease: 90, stuck: 240, nudge: 180, gone: 30, keepSlots: 3, keep: 730 } as const;

export type UpdateStatus = "waiting" | "going" | "done" | "undone" | "stopped" | "replaced";

/** One update, as update_doc() gives it. */
export interface UpdateDoc {
  id: number; release: string; what: "version" | "settings"; changes: string[]; asked_by: string; asked_at: string; urgent: boolean; status: UpdateStatus;
  took_over: string | null; step: string | null; share: number | null; started_at: string | null; ended_at: string | null; why: string | null; seen_at: string | null;
  undo: { at: string; why: string; by: string | null } | null;
}
export interface UpdateEvent { at: string; kind: "asked" | "step" | "share" | "look" | "undo" | "end" | "note"; service: string | null; words: string }
/** Whether one may start now, and if not why (update_when()). */
export interface UpdateWhen { ok: boolean; why?: "hold" | "hours" | "trouble" | "closing" | "moving"; at?: string | null; n?: number; hold?: { at: string; by: string | null; why: string } }
export interface UpdatesPage {
  /** What everyone's on, and since when: none before the first has gone up this way. */
  live: { release: string; since: string } | null;
  last: UpdateDoc | null;
  going: (UpdateDoc & { events: UpdateEvent[] }) | null;
  waiting: (UpdateDoc & { when: UpdateWhen }) | null;
  hold: { at: string; by: string | null; why: string } | null;
  recent: UpdateDoc[];
  /** Whether the updater's set up here, and the version of the server that answered. */
  ready: boolean; version: string;
}
/** One update opened by itself (admin_update()): what happened, and each version's answers a minute at a time while they're kept. */
export interface UpdatePage extends UpdateDoc { events: UpdateEvent[]; minutes: { at: string; service: string; new: boolean; asked: number; failed: number }[] }

export const shortRelease = (r: string | null | undefined) => (r ?? "").slice(0, 7);

/** What people call each of the three. */
export const UPDATE_SERVICES: Record<string, string> = { api: "The API", live: "Live prices", web: "The website" };

/** The steps on the way up, in order (Updates/Updater.cs), and what each is. */
export const UPDATE_STEPS: [string, string][] = [
  ["database", "Database"], ["after", "Database"], ["servers", "Servers"], ["website", "Website"], ["watching", "Watching"], ["done", "Done"], ["undoing", "Going back"],
];
export const UPDATE_PATH = ["Database", "Servers", "Website", "Watching"] as const;
export const updateStep = (step: string | null) => UPDATE_STEPS.find(([k]) => k === step)?.[1] ?? "Starting";

export const UPDATE_STATUS: Record<UpdateStatus, string> = { waiting: "Waiting", going: "Going up", done: "Up", undone: "Put back", stopped: "Stopped", replaced: "Replaced" };

export const UPDATES_PAGE = {
  title: "Updates",
  heading: "Updates.",
  lede: "A new version goes to a few people first, then more, then everyone. If it answers any worse than the one before, everyone's put back on that by itself and you're told.",
  off: "Updates aren't set up here, so new versions go up by hand.",
  // what's up
  liveTitle: "Everyone's on",
  restTitle: "Everyone else is on",
  version: (r: string) => `Version ${shortRelease(r)}`,
  since: (when: string) => `since ${when}`,
  notYet: "No version has gone up this way yet.",
  before: (r: string) => `The one before it was ${shortRelease(r)}.`,
  // putting it back
  undo: "Put it back",
  undoLead: "Everyone goes back to the version before within a couple of minutes. Nothing anyone's done is lost, and the database stays as it is.",
  undoWhy: "What's wrong with it?",
  undoing: (by: string | null, when: string, why: string) => `${by ?? "Somebody on the team"} asked for it to be put back on ${when}: ${why}`,
  // the one going up
  goingTitle: "Going up now",
  goingLede: (share: number | null, step: string | null) => step === "undoing" ? "Everyone's being put back on the version before."
    : share == null || share === 0 ? "Nobody's been sent to it yet." : share === 100 ? "Everyone's on it, and it's being watched." : `${share} in a hundred people are on it.`,
  quiet: (when: string) => `Nothing's been heard from it since ${when}. Another updater carries on from here in a minute or two.`,
  happened: "What's happened",
  // the one waiting
  waitingTitle: "Waiting to go up",
  whenHold: "It waits until updates are let go again.",
  whenHours: (at: string | null) => `It goes up on ${at ?? "the next working day"}: updates start between 9 am and 3 pm Brisbane time on a working day, while people are here to see them.`,
  whenTrouble: "It waits until what's wrong on the site is fixed. If this is the fix, send it now.",
  whenClosing: (n: number) => `${n} auctions with bids on them close in the next hour, so it waits until they have.`,
  whenMoving: "Everyone's being moved to the other city, so it waits until they have been.",
  whenNow: "It goes up in the next minute.",
  now: "Send it now",
  nowLead: "It goes up whatever the hour. It's still tried first, and still goes to a few people before everyone.",
  nowWhy: "Why can't it wait?",
  // holding them
  holdTitle: "Hold updates",
  heldTitle: "Updates are on hold",
  holdLead: "Nothing new goes up until you let them go again: for a big sale day, say. One that's going up now carries on.",
  holdWhy: "What for?",
  hold: "Hold updates",
  held: (by: string | null, when: string, why: string) => `${by ?? "Somebody on the team"} put updates on hold on ${when}: ${why}`,
  letGo: "Let updates go again",
  // the ones before
  recentTitle: "Updates so far",
  none: "None yet.",
  settings: "New settings",
  changes: (n: number) => n === 1 ? "1 change" : `${n} changes`,
  whatsIn: "What's in it",
  sentBy: (by: string, when: string) => `Handed over by ${by} on ${when}`,
  took: (minutes: number) => minutes < 1 ? "in under a minute" : minutes === 1 ? "in a minute" : `in ${minutes} minutes`,
  back: "All updates",
  answers: "What each version answered",
  answersLead: "A minute at a time, while it went up: how many things each was asked, and how many it couldn't answer.",
  minute: "Minute", part: "What", newOne: "New", oldOne: "Before", failed: (n: number) => `${n.toLocaleString("en-AU")} failed`,
  cantLoad: "Updates couldn't be loaded.",
} as const;

/** Why one that's waiting is, in words, with its time as staff say times. */
export function updateWhenLine(w: UpdateWhen): string {
  if (w.ok) return UPDATES_PAGE.whenNow;
  if (w.why === "hold") return UPDATES_PAGE.whenHold;
  if (w.why === "trouble") return UPDATES_PAGE.whenTrouble;
  if (w.why === "moving") return UPDATES_PAGE.whenMoving;
  if (w.why === "closing") return UPDATES_PAGE.whenClosing(w.n ?? 0);
  return UPDATES_PAGE.whenHours(w.at ? queueWhen(w.at) : null);
}

/** Each minute of a service with what the new version answered beside the one before. */
export function updateBeside(minutes: UpdatePage["minutes"]) {
  const rows = new Map<string, { at: string; service: string; new: { asked: number; failed: number } | null; old: { asked: number; failed: number } | null }>();
  for (const m of minutes) {
    const key = `${m.at} ${m.service}`;
    const row = rows.get(key) ?? { at: m.at, service: m.service, new: null, old: null };
    row[m.new ? "new" : "old"] = { asked: m.asked, failed: m.failed };
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** How long one took from starting to ending, in whole minutes. */
export const updateMinutes = (u: Pick<UpdateDoc, "started_at" | "ended_at">) =>
  u.started_at && u.ended_at ? Math.round((Date.parse(u.ended_at) - Date.parse(u.started_at)) / 60_000) : null;

/** Whether its updater's gone quiet: it says it's there every few seconds. */
export const updateQuiet = (u: Pick<UpdateDoc, "status" | "seen_at">, now = new Date()) =>
  u.status === "going" && !!u.seen_at && now.getTime() - Date.parse(u.seen_at) > UPDATE_LIMITS.lease * 1000;
