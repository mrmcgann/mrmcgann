// On call (migration 101): who's paged when something on the site breaks, and in what order, as Admin → On call says
// it. The way PagerDuty's escalation policies work: the person on call straight away, then the backup, then everyone on
// the team, until someone says they're on it. Pure: tests/unit/oncall.test.mjs holds the numbers to oncall_limits() in
// the migration, and the words to the staff pages' rules.
import { queueWhen } from "./queueWords.ts";

/** oncall_limits(), word for word: minutes before the next person is paged, then everyone again (and how many times),
 *  how soon a fixed problem that fails again is the same one, the longest shift, how far ahead, how many "everyone" is
 *  at most, and how long problems are kept. */
export const ONCALL_LIMITS = { escalate: 10, repeat: 30, repeats: 3, reopen: 30, shiftDays: 31, aheadDays: 365, everyone: 20, keepYears: 2 } as const;

export type OnCallRole = "primary" | "backup";
export const ONCALL_ROLES: [OnCallRole, string][] = [["primary", "On call"], ["backup", "Backup"]];
export const roleLabel = (r: string) => ONCALL_ROLES.find(([k]) => k === r)?.[1] ?? r;

/** Who a page went to, by its level (1 the person on call, 2 the backup, 3 everyone on the team). */
export const PAGE_LEVELS: Record<number, string> = { 1: "on call", 2: "the backup", 3: "everyone" };

/** A shift on the rota, as admin_oncall() gives it. */
export interface OnCallShift { id: number; role: OnCallRole; from: string; to: string; now: boolean; over: boolean; staff: { id: string; name: string; me: boolean }; by: string | null }
/** Something that happened to a problem (incident_events). */
export interface IncidentEvent { at: string; kind: "opened" | "check" | "page" | "ack" | "told" | "again" | "resolved"; level: number | null; name: string | null; me: boolean | null; text: boolean; email: boolean; note: string | null }
/** A problem, as oncall_incident_doc() gives it. */
export interface Incident {
  id: number; status: "open" | "acknowledged" | "resolved"; title: string; opened_at: string; began?: string; level: number; repeats: number; paged_at: string | null;
  reopened: number; resolved_at: string | null; next: { at: string; level: number; name: string | null } | null;
  ack: { name: string; me: boolean; at: string; how?: "site" | "text" } | null;
  checks: { key: string; title: string; at: string; failing: boolean; since?: string | null; detail?: string | null; fix: string | null; action?: string | null }[];
  events: IncidentEvent[];
}

export const ONCALL_PAGE = {
  title: "On call",
  heading: "On call.",
  lede: "When something on the site breaks, the person on call gets a text and an email straight away. If nobody says they're on it, it goes to the backup, then to everyone on the team.",
  // who's on now
  nowTitle: "Who's on call now",
  nobody: "Nobody's on call right now, so if something breaks, everyone on the team is texted.",
  noBackup: "No backup right now.",
  until: (when: string) => `until ${when}`,
  you: " (you)",
  noTexts: "Can't get texts: their mobile isn't checked.",
  alertsOff: "Alerts are switched off in Site health's settings, so nobody is told when something breaks.",
  textsOff: "Texts to the whole team are switched off in Site health's settings: the person on call and the backup are still texted.",
  // the problem
  problemTitle: "Right now",
  nothing: "Nothing's broken right now.",
  waiting: (titles: string[]) => `Waiting for the morning: ${titles.join("; ")}.`,
  started: (when: string, already = 0) => `Started ${when}${already ? `. ${already === 1 ? "Something else was" : `${already} other things were`} failing already.` : ""}`,
  checksTitle: "What's failing",
  stillFailing: (when: string | null) => when ? `Failing since ${when}.` : "Still failing.",
  better: "Working again",
  siteHealth: "Open Site health",
  onIt: "I'm on it",
  onItLead: "Say you're on it and the paging stops: the others are told, so nobody else gets up.",
  onItDone: "Done: the paging has stopped, and the others have been told you're on it.",
  onItBy: (name: string, when: string, me: boolean, how?: string) => how === "text"
    ? me ? `You replied to the text at ${when} to say you're on it.` : `${name} replied to the text at ${when} to say they're on it.`
    : me ? `You said you're on it at ${when}.` : `${name} said they're on it at ${when}.`,
  // replying to the text (migration 103; register section 58)
  repliesSet: "Whoever's texted can also say they're on it by replying to the text with the code in it.",
  repliesNotSet: "On-call texts don't come from a number of their own yet, so whoever's texted says they're on it here (infra/README.md, step 15).",
  next: (when: string, who: string) => `If nobody says they're on it by ${when}, it goes to ${who}.`,
  nextAgain: (when: string) => `If nobody says they're on it, everyone on the team is texted again at ${when}.`,
  exhausted: "Everyone's been texted and nobody has said they're on it.",
  everyone: "everyone on the team",
  backupNamed: (name: string) => `${name}, the backup`,
  history: "What's happened",
  // the rota
  rotaTitle: "The rota",
  rotaLead: "Add shifts a week or two ahead. One person is on call at a time, with a backup if you like. Times are Brisbane time.",
  noShifts: "Nobody's on the rota.",
  columns: ["On call as", "Who", "From", "Until", ""],
  nowTag: "On now",
  overTag: "Ended",
  end: "End it now",
  endConfirm: "End this shift now?",
  remove: "Delete",
  removeConfirm: "Take this shift off the rota?",
  addTitle: "Add a shift",
  who: "Who",
  role: "As",
  from: "From",
  to: "Until",
  addIt: "Add it",
  pickSomeone: "Choose someone",
  noMobile: "(no checked mobile)",
  added: "Added to the rota.",
  ended: "Done: that shift has ended.",
  removed: "Done: it's off the rota.",
  // how it works
  howTitle: "How it works",
  how: (l: typeof ONCALL_LIMITS = ONCALL_LIMITS) => [
    "Site health checks the site every minute. When a check fails, it's a problem, and the person on call gets a text and an email straight away.",
    `If nobody says they're on it within ${l.escalate} minutes, it goes to the backup, and ${l.escalate} minutes after that to everyone on the team. Everyone is texted again every ${l.repeat} minutes, ${l.repeats} more times.`,
    "Say you're on it and the paging stops. For an hour after that, anything else that breaks with it, and the same thing breaking again, comes to you (and to the person on call).",
    "Something small can go on failing for days without hiding what breaks next. That's told from the start, by its own name, and whoever was told hears when it's over.",
    "What can wait until the morning does. From 8 pm to 7 am, Brisbane time, nobody's told about money that needs a person, a backup to look at or something that's running out.",
    `When nothing's failing, it's fixed, and everyone who was told hears by email. If it fails again within ${l.reopen} minutes, it's the same problem again.`,
    "Nobody on call: everyone on the team is texted straight away. The database itself not answering is emailed straight from the site instead.",
  ],
  // the last 30 days
  recentTitle: "The last 30 days",
  noneRecent: "No problems in the last 30 days.",
  recentColumns: ["Started", "Problem", "Someone on it", "Fixed"],
  onItAfter: (name: string, took: string) => `${name}, after ${took}`,
  fixedAfter: (took: string) => `After ${took}`,
  notYet: "Not yet",
  nobodyOnIt: "Nobody",
  more: (n: number) => n === 1 ? " and 1 more" : ` and ${n} more`,
  open: "Open it",
  back: "Back to On call",
};

/** How long, as staff read it: "a minute", "12 minutes", "3 hours", "2 days" (oncall_duration() in the migration). */
export function onCallDuration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m <= 1) return "a minute";
  if (m < 120) return `${m} minutes`;
  if (m < 2880) return `${Math.round(m / 60)} hours`;
  return `${Math.round(m / 1440)} days`;
}

/** A time on the rota or a problem's record: "Wed 23 Dec, 9:00 am" (Brisbane). */
export const onCallWhen = (iso: string) => queueWhen(iso);

/** How someone was told: "Texted and emailed", "Emailed", "Texted", else "Told in Tyrebiter". */
function told(e: IncidentEvent): string {
  return e.text && e.email ? "Texted and emailed" : e.email ? "Emailed" : e.text ? "Texted" : "Told in Tyrebiter";
}

/** One line of a problem's record. */
export function incidentEventLine(e: IncidentEvent): string {
  const who = e.name ?? "someone";
  switch (e.kind) {
    case "opened": return `It started: ${e.note ?? ""}`;
    case "check": return `Also failing: ${e.note ?? ""}`;
    case "again": return `Failing again: ${e.note ?? ""}`;
    case "resolved": return e.note ? `Fixed: ${e.note}. What was failing before it still is` : "Fixed: nothing's failing now";
    case "ack": return e.note === "text"
      ? e.me ? "You replied to the text to say you're on it" : `${who} replied to the text to say they're on it`
      : e.me ? "You said you're on it" : `${who} said they're on it`;
    case "page": return e.note === "repeat" ? `${told(e)} ${who} again` : `${told(e)} ${who} (${PAGE_LEVELS[e.level ?? 3] ?? "everyone"})`;
    case "told": {
      const what = e.note === "ack" ? "someone's on it" : e.note === "also" ? "something else is failing" : e.note === "again" ? "it's failing again" : e.note === "fixed" ? "it's fixed" : e.note === "cause" ? "why it might have happened" : "";
      return `${told(e)} ${who}${what ? `: ${what}` : ""}`;
    }
  }
}

/** When it started: what it's called by, which can be hours after something small did (there's one problem open at a time). */
export function problemStarted(i: Pick<Incident, "opened_at" | "began" | "checks">): string {
  const began = i.began ?? i.opened_at;
  const already = i.checks.filter((c) => c.failing && Date.parse(c.at) < Date.parse(began)).length;
  return ONCALL_PAGE.started(onCallWhen(already ? began : i.opened_at), already);
}

/** Who the next page goes to, and when, in words (null: nothing more is coming). */
export function nextPageLine(i: Pick<Incident, "status" | "next" | "level" | "repeats">): string | null {
  if (i.status !== "open") return null;
  if (!i.next) return i.level === 3 ? ONCALL_PAGE.exhausted : null;
  const when = onCallWhen(i.next.at);
  if (i.level === 3) return ONCALL_PAGE.nextAgain(when);
  return ONCALL_PAGE.next(when, i.next.level === 2 && i.next.name ? ONCALL_PAGE.backupNamed(i.next.name) : ONCALL_PAGE.everyone);
}

/** A shift's "from" and "until" as the form sends them: a Brisbane date and time ("2026-12-23T09:00") as an instant. */
export function brisbaneInput(local: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? `${local}:00+10:00` : null;
}

/** An instant as the form's date and time box shows it, in Brisbane ("2026-12-23T09:00"). */
export function brisbaneLocal(ms: number): string {
  const d = new Date(ms + 10 * 3600_000);
  return d.toISOString().slice(0, 16);
}
