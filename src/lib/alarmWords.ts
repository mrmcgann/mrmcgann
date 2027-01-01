// Alarms, and the doors our team can shut in a hurry (migration 184; register section 134): Admin, Alarms, and locking one member's account.
// An alarm is something that's never anybody's ordinary day, so it stays, and keeps whoever's on call awake, until somebody says what it was.
// Pure: the website's staff pages and the unit tests share it (tests/unit/alarms.test.mjs holds the database's lists to these).

import { brisbaneWhen } from "./fellThrough.ts";

export type DoorKey = "everyone" | "cashouts" | "software" | "changes" | "team";

/** Who can shut each (security_doors() in the database). An owner always can, and only an owner opens one again. */
export const DOOR_ROLES: Record<DoorKey, readonly string[]> = {
  everyone: ["safety", "tech"], cashouts: ["safety", "finance", "tech"], software: ["safety", "tech"], changes: ["tech"], team: ["safety", "tech"],
};

/** Each door, in the order they're reached for: what it is, what shutting it does, and when. */
export const DOORS: Record<DoorKey, { name: string; does: string; press: string; ask: string; openNow: string; shutNow: string; again: string }> = {
  everyone: {
    name: "Everybody's log-in",
    does: "Logs every member and everyone on the team out, on every device. You stay in, and they log in again as they like. For when log-ins themselves may have been stolen.",
    press: "Log everybody out", ask: "Log everybody out, everywhere, now?", openNow: "", shutNow: "", again: "",
  },
  cashouts: {
    name: "Cash-outs",
    does: "Nobody can ask for one, and none can be paid. Their money stays on their balances. For when you can't be sure who's asking, or who's paying.",
    press: "Stop every cash-out", ask: "Stop every cash-out now?", openNow: "Going as usual", shutNow: "Stopped", again: "Let cash-outs go again",
  },
  software: {
    name: "Other companies' software",
    does: "Dealers' software, businesses' own, and the online shops they've joined up are turned away, and we read nothing from any of them, until it's opened again. For when one of those companies has been broken into.",
    press: "Shut it out", ask: "Turn away every other company's software now?", openNow: "Let in as usual", shutNow: "Shut out", again: "Let it in again",
  },
  changes: {
    name: "Anything new",
    does: "People can look, and log in and out, but nobody can bid, buy, list, pay or change anything. Auctions wait, and close later by themselves. For when somebody's inside and you don't know what they've touched.",
    press: "Stop taking anything new", ask: "Stop every bid, sale and change on Tyrebiter now?", openNow: "Taken as usual", shutNow: "Nothing new's being taken", again: "Take things again",
  },
  team: {
    name: "The staff pages",
    does: "Only owners get in. For when somebody on the team may have been got at, or you can't be sure it's them.",
    press: "Shut them to everyone but owners", ask: "Shut the staff pages to everyone but owners now?", openNow: "Open to the team", shutNow: "Open to owners only", again: "Open them to the team again",
  },
};
export const DOOR_ORDER: readonly DoorKey[] = ["everyone", "cashouts", "software", "changes", "team"];

export interface AlarmRow { id: number; key: string; level: "now" | "look"; title: string; detail: string | null; times: number; at: string; last_at: string }
export interface ClosedAlarm { id: number; level: "now" | "look"; title: string; times: number; at: string; closed_at: string; closed_by: string | null; note: string }
export interface DoorRow { key: DoorKey; shut: { at: string; why: string; by: string | null } | null; last: string | null; can: boolean }
/** What GET /api/admin/alarms sends (admin_alarms()). */
export interface AlarmsData {
  open: AlarmRow[]; closed: ClosedAlarm[]; doors: DoorRow[];
  log: { door: DoorKey; opened: boolean; by: string | null; why: string; at: string }[];
  owner: boolean; guesses: { wrong: number; asked: number; turned: number }; locks: number;
}

export const ALARMS_PAGE = {
  title: "Alarms",
  heading: "Alarms.",
  lede: "Things that are never anybody's ordinary day: something read by hand that only our own servers read, a page of ours that isn't as we built it, or something touched that only a thief would touch. Each stays here until somebody says what it was.",
  none: "No alarms.",
  noneLead: "Nothing's been touched that only a thief would touch.",
  level: { now: "Wakes whoever's on call", look: "For the day" } as Record<string, string>,
  when: (at: string, last: string, times: number) => (times > 1 ? `${times} times since ${brisbaneWhen(at)}, the last ${brisbaneWhen(last)}` : brisbaneWhen(at)),
  close: "I know what it was",
  closeWhy: "What it was, and what you did about it",
  closeAsk: "It comes off the list, and whoever's on call stops hearing about it.",
  // the first few minutes, for somebody who's just been woken up
  firstTitle: "If somebody's got in",
  first: [
    "Say you're on it, on On call, and ring an owner. Don't work it out by yourself.",
    "Shut the door that fits. If you don't know what they've got, log everybody out and stop cash-outs: nobody loses anything by it, and both can be undone.",
    "Don't delete, turn off or tidy up anything they've touched. What's left behind is how we'll know what they took, and whose it was.",
    "Write down what you see, and when you saw it, somewhere that isn't on this site.",
    "Then docs/break-in.md in our code: what to change first, who can help, and who has to be told by when.",
  ],
  doorsTitle: "Shut a door",
  doorsLead: "Each one works everywhere within a second or two. Shutting one for an hour over nothing does far less harm than waiting to be sure. Only an owner opens one again.",
  why: "Why (the owners and tech are told)",
  shutBy: (by: string | null, at: string, why: string) => `${by ?? "Somebody"}, ${brisbaneWhen(at)}: ${why}`,
  lastOut: (at: string) => `Last done ${brisbaneWhen(at)}`,
  cantShut: "Your role can't shut this one. Ask an owner, or whoever's on call.",
  ownerOpens: "An owner opens it again.",
  guesses: (wrong: number, asked: number, turned = 0) =>
    (asked === 0 && turned === 0 ? "Nobody we don't know has tried a password in the last day."
      : `${wrong.toLocaleString("en-AU")} wrong ${wrong === 1 ? "password" : "passwords"} from devices we don't know in the last day, out of ${asked.toLocaleString("en-AU")} tried.`)
    + (turned ? ` ${turned.toLocaleString("en-AU")} more ${turned === 1 ? "was" : "were"} turned away before ${turned === 1 ? "it was" : "they were"} tried.` : ""),
  locks: (n: number) => (n === 1 ? "1 member has told us somebody was in their account." : `${n} members have told us somebody was in their accounts.`),
  locksGo: "See them in the queue ›",
  closedTitle: "What the last ones were",
  closedNone: "There haven't been any.",
  closedLine: (by: string | null, at: string) => `${by ?? "Somebody"}, ${brisbaneWhen(at)}`,
  logTitle: "What's been shut and opened",
  logNone: "Nothing has.",
  logLine: (door: DoorKey, opened: boolean) => `${DOORS[door]?.name ?? "A door"}: ${door === "everyone" ? "logged out" : opened ? "opened" : "shut"}`,
  refresh: "Refresh",
  onCall: "On call ›",
};

/** What a member told us wasn't them (account_locks.why: signin.changes' kinds), or that our team locked it. */
const WASNT: Record<string, string> = {
  password: "a new password", reset: "a new password, with a code from their email", email_asked: "a new email address being asked for", email: "a new email address",
  step_added: "a second step being added", step_removed: "a second step coming off", lost_steps_asked: "their second steps being asked off", lost_steps: "their second steps coming off",
  recovery: "new recovery codes", device: "a log-in on a new device", mobile: "a new mobile number", bank: "a new bank account for their buyers to pay", cashout: "a cash-out",
  software: "software being let into their account", business: "new business details",
};

export interface LockRow { id: number; why: string; facts: Record<string, unknown>; at: string; opened_at: string | null; seen_at: string | null; seen_by: string | null; seen_note: string | null }
/** admin_account_locks(): whether the account's locked now, whether its log-in is ours to lock, and each time it has been. */
export interface LocksData { locked: boolean | null; ours: boolean; items: LockRow[] }

/** "They told us a new password wasn't them." */
export const lockTitle = (why: unknown): string =>
  why === "team" ? "Our team locked it" : `They told us ${typeof why === "string" && Object.hasOwn(WASNT, why) ? WASNT[why] : "a change to their account"} wasn't them`;

const some = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** What was put back or stopped as it was locked, in words: nothing when there was nothing. */
export function lockLine(facts: Record<string, unknown> | null | undefined): string | null {
  const f = facts ?? {};
  const back = [f.email_back === true ? "their email address" : null, f.mobile === true ? "their mobile" : null, f.business === true ? "their business details" : null, typeof f.bank === "number" ? "the account their buyers pay" : null]
    .filter((x): x is string => !!x);
  const list = back.length > 1 ? `${back.slice(0, -1).join(", ")} and ${back[back.length - 1]}` : back[0];
  const steps = some(f.steps), held = some(f.held), buyers = some(f.bank), sales = some(f.sales);
  const said = [
    list ? `Put back: ${list}` : null,
    steps ? `${steps === 1 ? "1 second step that was added" : `${steps} second steps that were added`} taken off` : null,
    held ? `${held === 1 ? "1 cash-out" : `${held} cash-outs`} held` : null,
    buyers ? `${buyers === 1 ? "1 buyer" : `${buyers} buyers`} who still ${buyers === 1 ? "has" : "have"} to pay told which account is right` : null,
    sales ? `${sales === 1 ? "1 sale of theirs hasn't" : `${sales} sales of theirs haven't`} been paid for yet` : null,
  ].filter((x): x is string => !!x);
  return said.length ? `${said.join(". ")}.` : null;
}

/** On a member's staff page: locking their account when they ring, and each time they've told us something wasn't them. */
export const LOCK_CARD = {
  title: "Somebody in their account?",
  lead: "When a member rings to say so and can't find our email: this logs everyone out of their account, stops its password working and holds any cash-out. They open it again themselves, with the code we email them and a new password. Nobody here ever can.",
  lock: "Lock their account",
  why: "What they told you, and how you know it's them",
  ask: "Lock it now? Every device is logged out.",
  locked: "It's locked now. They open it with \"Forgot your password?\" where they log in.",
  notOurs: "Their log-in isn't ours to lock yet.",
  each: (at: string) => brisbaneWhen(at),
  opened: (at: string) => `They opened it again ${brisbaneWhen(at)}`,
  notOpened: "They haven't opened it again yet",
  look: "Look at what they bid on, sold, bought and cashed out in the days before, and at who else was logged in. Then say what you found.",
  seen: "I've looked into it",
  seenWhy: "What you found, and what you did",
  seenBy: (by: string | null, at: string, note: string) => `${by ?? "Somebody"} looked into it ${brisbaneWhen(at)}: ${note}`,
};

/** In the queue (kind 'locked'). */
export const LOCK_QUEUE = {
  label: "Somebody in their account",
  tab: "Accounts locked",
  basis: "A member told us a change to their account wasn't them, so it's locked and what was changed is back as it was: we look into it the next business day.",
  opened: "They've opened it again",
  notOpened: "Still locked",
};

/** On Balances (finance can shut this one, and has no page of alarms): that cash-outs are stopped, and why. */
export const CASHOUTS_SHUT = {
  shut: "Cash-outs are stopped for now: nobody can ask for one, and none can be paid. An owner lets them go again, on Alarms.",
  press: DOORS.cashouts.press,
  ask: DOORS.cashouts.ask,
  why: ALARMS_PAGE.why,
};
