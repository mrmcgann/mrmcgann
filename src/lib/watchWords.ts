// The outside watcher (register section 57; docs/ecosystem-plan.md, stage 4): GitHub checks Tyrebiter every 5 minutes
// from outside Google Cloud, the way members reach it (through Fastly). When nothing inside the site can text anyone (it
// can't be reached, its database isn't answering, or its checks have stopped running), the watcher texts whoever's on
// call itself, straight through Twilio, from the copy of the rota it got the last time it checked in. Monitoring from
// outside, the way the big sites watch their own watchers, as Upptime runs it on GitHub Actions and Issues: an issue is
// the record, and assigning yourself to it is "I'm on it". The same order and timings as On call (migration 101,
// ONCALL_LIMITS): the person on call, the backup 10 minutes later, then everyone, and everyone again every 30 minutes,
// 3 more times. When the API answers and the watcher checks in, Site health pages through On call instead (the website
// failing from outside is its check oncall.watcher), so nobody's texted twice. Each round has its own 4-digit code, and
// when its texts come from the on-call number (register section 58) they ask for it back: a reply with the code is "I'm
// on it" too, read from Twilio's record of the messages to the number each run (the API may be down). Pure:
// scripts/watch.mjs does the asking and sending (GitHub runs it: .github/workflows/watch.yml); tests/unit/watch.test.mjs
// holds the rules, WATCH_LIMITS to watch_limits() in migration 102, and every text to the plain characters a text
// message carries.
// There's a second one at Cloudflare (watcher/worker.ts, src/lib/watchMinute.ts; register section 133), since GitHub runs
// a schedule late, or skips it, when it's busy: it looks every minute by the same rules, and does the texting while it's
// there. GitHub's then only keeps the record on the issue and hands on who's said they're on it there; each time they meet
// they end up with the same round (meet()), so either can carry on from where the other was, and nobody's texted twice.
import { ONCALL_LIMITS, onCallDuration, onCallWhen } from "./onCallWords.ts";
import { WATCH_LIMITS, WATCH_MINUTE } from "./watchLimits.ts";

export { WATCH_LIMITS, WATCH_MINUTE };
/** Which of the two it is. */
export type WatcherName = "github" | "cloudflare";

/** What the API's health said (/api/health): fine, fine but a check is failing (Site health pages for that), its checks
 *  have stopped, its database isn't answering, or no answer of ours at all. */
export type ApiSaw = "ok" | "check" | "clock" | "database" | "unreachable";
export type WebSaw = "ok" | "down";
export interface Saw { api: ApiSaw; web: WebSaw }
export type WhatKey = "unreachable" | "database" | "clock" | "web";

/** What's wrong, as a text says it in brackets and as the issue's title. */
export const WATCH_WHAT: Record<WhatKey, { clause: string; title: string }> = {
  unreachable: { clause: "it can't be reached", title: "Tyrebiter can't be reached" },
  database: { clause: "its database isn't answering", title: "Tyrebiter's database isn't answering" },
  clock: { clause: "its checks have stopped running", title: "Tyrebiter's checks have stopped running" },
  web: { clause: "its website can't be reached", title: "Tyrebiter's website can't be reached" },
};

/** /api/health's answer: 200 {"ok":true}, or 503 {"ok":false,"reason":…}; anything else (Fastly's own error, a timeout,
 *  nothing at all: status 0) means the API can't be reached. */
export function readHealth(status: number, body: string): ApiSaw {
  let j: unknown = null;
  try { j = JSON.parse(body); } catch { return "unreachable"; }
  const o = j && typeof j === "object" && !Array.isArray(j) ? j as Record<string, unknown> : {};
  if (status === 200 && o.ok === true) return "ok";
  if (status === 503 && o.ok === false && (o.reason === "check" || o.reason === "clock" || o.reason === "database")) return o.reason;
  return "unreachable";
}

/** The website's /healthz: 200 is up, anything else down. */
export const readWeb = (status: number): WebSaw => status === 200 ? "ok" : "down";

const apiFine = (s: Saw) => s.api === "ok" || s.api === "check";

/** What's wrong first: the API (nothing inside can text anyone), else the website. Null: nothing. */
export function whatKey(s: Saw): WhatKey | null {
  if (s.api === "clock" || s.api === "database" || s.api === "unreachable") return s.api;
  return s.web === "down" ? "web" : null;
}

/** Whether the watcher pages: something's down and the site couldn't take it over (it answers, and the watcher has told
 *  it, so Site health pages through On call). */
export function needsWatcher(s: Saw, checkedIn: boolean): boolean {
  return whatKey(s) !== null && !(apiFine(s) && checkedIn);
}

/** A copy of the rota, as oncall_watch_copy() gives it (with the API's Twilio sender, never a key). */
export interface WatchStaff { id: string; name: string; mobile: string; everyone: boolean }
export interface WatchShift { id: number; role: "primary" | "backup"; staff: string; from: string; to: string }
export interface WatchCopy {
  at: string; alerts: boolean; texts: boolean; shifts: WatchShift[]; staff: WatchStaff[];
  // replies: its texts come from the on-call number, so they can be replied to
  sms: { account: string; service: string | null; from: string | null; replies?: boolean } | null;
}

/** Who's on call (and the backup) at a time, as oncall_now() says: the latest shift if two meet; only someone who can
 *  get texts (the copy holds only them). */
export function onCallAt(copy: WatchCopy | null, at: number): { primary: WatchStaff | null; backup: WatchStaff | null } {
  const pick = (role: "primary" | "backup") => {
    const s = (copy?.shifts ?? []).filter((x) => x.role === role && Date.parse(x.from) <= at && Date.parse(x.to) > at)
      .sort((a, b) => Date.parse(b.from) - Date.parse(a.from) || b.id - a.id)[0];
    return s ? copy?.staff.find((p) => p.id === s.staff) ?? null : null;
  };
  return { primary: pick("primary"), backup: pick("backup") };
}

/** Names as a sentence says them: "Pia", "Pia and Ben", "Pia, Ben and Cy" (oncall_names()). */
export function namesLine(names: string[]): string | null {
  if (!names.length) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Who said they're on it: a GitHub name (assigned, or a comment), or someone on the team who replied to the text with
 *  the round's code (by name, and their id). */
export interface WatchAck { by: string; at: string; how: "github" | "text"; id: string | null }

/** One round of paging, from when it was first seen down until it can be reached again. Its code is the one its texts
 *  ask for back; nudged: who has been told it after replying without it. */
export interface WatchRound {
  since: string; what: WhatKey; level: number; repeats: number; pagedAt: string | null; again: boolean;
  texted: { id: string; level: number; at: string }[];
  ack: WatchAck | null;
  issue: number | null;
  code: string | null; nudged: string[];
}
/** What the watcher keeps between checks (sealed with its secret: the rota's mobiles are in it); replies: whether its
 *  Twilio key could read the replies to its texts the last time it tried (null: not tried yet). */
export interface WatchState { v: 1; copy: WatchCopy | null; downSince: string | null; round: WatchRound | null; last: (WatchRound & { to: string }) | null; replies: boolean | null }
export const freshState = (): WatchState => ({ v: 1, copy: null, downSince: null, round: null, last: null, replies: null });

// a round read back, as it's kept now (one kept before rounds had codes says who was on it as a GitHub name)
function readRound<T extends WatchRound>(x: unknown): T | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const r = x as T & { ack?: (WatchAck & { login?: string }) | null };
  const a = r.ack && typeof r.ack === "object" ? r.ack : null;
  const ack: WatchAck | null = a && typeof (a.by ?? a.login) === "string" && typeof a.at === "string"
    ? { by: String(a.by ?? a.login), at: a.at, how: a.how === "text" ? "text" : "github", id: typeof a.id === "string" ? a.id : null } : null;
  return { ...r, ack, code: typeof r.code === "string" && /^[0-9]{4}$/.test(r.code) ? r.code : null,
    nudged: Array.isArray(r.nudged) ? r.nudged.filter((n): n is string => typeof n === "string") : [] };
}

/** A state read back: anything that isn't one starts afresh. */
export function readState(x: unknown): WatchState {
  const o = x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;
  if (!o || o.v !== 1) return freshState();
  return { v: 1, copy: (o.copy as WatchCopy) ?? null, downSince: typeof o.downSince === "string" ? o.downSince : null,
    round: readRound<WatchRound>(o.round), last: readRound<WatchRound & { to: string }>(o.last), replies: typeof o.replies === "boolean" ? o.replies : null };
}

/** What the two watchers tell each other: how it stands, without the rota (each has its own copy from the site). */
export type WatchHand = Pick<WatchState, "downSince" | "round" | "last">;
export const handOf = (s: WatchState): WatchHand => ({ downSince: s.downSince, round: s.round, last: s.last });
export const readHand = (x: unknown): WatchHand | null => x && typeof x === "object" && !Array.isArray(x) ? handOf(readState({ ...x, v: 1 })) : null;

/** When anything last happened in it: somebody was texted, or said they were on it, or it came back. */
const lastWord = (h: WatchHand) => Math.max(0, ...[h.round?.since, h.round?.pagedAt, h.round?.ack?.at, h.last?.to].map((t) => (t ? Date.parse(t) : 0)).filter((n) => n > 0));

/** One story from the two: whoever's has gone further. When each had begun a round of its own (they couldn't reach each
 *  other for a while), it's one round from here on: its issue, whoever's on it, and everybody either of them texted. */
export function meet(ours: WatchHand, theirs: WatchHand): WatchHand {
  const [on, off] = lastWord(theirs) > lastWord(ours) ? [theirs, ours] : [ours, theirs];
  const r = on.round, o = off.round;
  if (!r || !o) return on;
  const texted = [...o.texted.filter((t) => !r.texted.some((x) => x.id === t.id && x.level === t.level)), ...r.texted];
  return { ...on, round: { ...r, since: Date.parse(o.since) < Date.parse(r.since) ? o.since : r.since, issue: r.issue ?? o.issue, ack: r.ack ?? o.ack, texted } };
}

/** Where a text's link to the issue goes (the issue may be made in the same run, after the texts are worked out). */
export const ISSUE_LINK = "{issue}";

export type TextKind = "page" | "ack" | "again" | "back" | "nudge";
export interface WatchText { id: string; name: string; mobile: string; kind: TextKind; level: number | null; body: string }
export type IssueOp = { op: "open"; title: string; body: string } | { op: "comment" | "close" | "reopen"; body: string };
/** One check: the time, what it saw, whether it checked in and can text, who said they're on it (GitHub, or a reply),
 *  a fresh code for a new round, and who replied without the code (textReplies()). */
export interface WatchInput { now: string; saw: Saw; checkedIn: boolean; canText: boolean; ack: WatchAck | null; code?: string; nudge?: string[];
  /** There's a backup city to move everyone to (migration 179; the Actions variable CITIES). */
  cities?: boolean;
  /** How long it must have been down before anyone's texted, in minutes (less for the one that looks every minute). */
  confirm?: number }
export interface WatchStep { state: WatchState; texts: WatchText[]; issue: IssueOp[] }

const MIN = 60_000;
/** Codes that matched nothing before someone's replies aren't read for the round (as oncall_text_reply()'s 5 an hour):
 *  a text that only pretends to come from someone's mobile has to guess. */
export const REPLY_TRIES = 5;
// how to say you're on it: reply with the code (when the texts can be replied to; the issue's link goes last), or assign
// yourself on GitHub
const onIt = (code: string | null, lower = false) => code ? `${lower ? "reply" : "Reply"} ${code} if you're on it` : `${lower ? "if" : "If"} you're on it, assign yourself: ${ISSUE_LINK}`;
const linkLast = (code: string | null) => code ? ` ${ISSUE_LINK}` : "";

/** The texts, in the order On call's say them (oncall_page() in migration 101), in plain characters a text carries. */
export const WATCH_TEXTS = {
  page: (to: number, c: { again: boolean; first: boolean; since: string; what: WhatKey; backup: string | null; paged: string | null; ago: string; downFor: string; code?: string | null }) => {
    const since = onCallWhen(c.since), clause = WATCH_WHAT[c.what].clause, esc = ONCALL_LIMITS.escalate, code = c.code ?? null;
    const head = c.again ? "Down again: " : "Site down: ";
    const stop = code ? "." : "";
    if (to === 1) return `${head}Tyrebiter's been down since ${since} (${clause}). You're on call. ${onIt(code)} - if nobody does within ${esc} minutes, it goes to ${c.backup ? `${c.backup}, the backup` : "everyone on the team"}.${linkLast(code)}`;
    if (to === 2) return c.first
      ? `${head}Tyrebiter's been down since ${since} (${clause}). Nobody's on call, so it's come to you as the backup. ${onIt(code)} - if nobody does within ${esc} minutes, it goes to everyone on the team.${linkLast(code)}`
      : `Nobody's on it yet: Tyrebiter's been down since ${since} (${clause}). It went to ${c.paged ?? "the person on call"} ${c.ago} ago. You're the backup: ${onIt(code, true)} - if nobody does within ${esc} minutes, it goes to everyone on the team.${linkLast(code)}`;
    if (to === 3) return c.first
      ? `${head}Tyrebiter's been down since ${since} (${clause}). Nobody's on call, so this has gone to everyone on the team. ${onIt(code)}${stop}${linkLast(code)}`
      : `Nobody's on it yet: Tyrebiter's been down since ${since} (${clause}). It went to ${c.paged ?? "the person on call"} and nobody has said they're on it, so it's gone to everyone on the team. ${onIt(code)}${stop}${linkLast(code)}`;
    return `Still nobody on it: Tyrebiter's been down for ${c.downFor} (${clause}). ${onIt(code)}${stop}${linkLast(code)}`;
  },
  ack: (by: string, at: string, how: WatchAck["how"] = "github") => how === "text"
    ? `Someone's on it: ${by} replied to the text at ${onCallWhen(at)}. Tyrebiter's still down, but you don't need to do anything.`
    : `Someone's on it: ${by} said so on GitHub at ${onCallWhen(at)}. Tyrebiter's still down, but you don't need to do anything.`,
  again: (what: WhatKey, after: string, by: string) => `Down again: Tyrebiter has gone down again (${WATCH_WHAT[what].clause}), ${after} after it came back. ${by} was on it: ${ISSUE_LINK}`,
  nudge: (code: string) => `To say you're on it, reply with just the code: ${code}.`,
  back: (downFor: string) => `Back up: Tyrebiter can be reached again. It was down for ${downFor}.`,
  handed: (downFor: string) => `Partly back: Tyrebiter answers again after ${downFor}, but its website still can't be reached from outside. The site's own alerts have it now.`,
  test: (from: WatcherName) => `Test from Tyrebiter's outside watcher at ${from === "github" ? "GitHub" : "Cloudflare"}: if you got this, it can text you when Tyrebiter can't be reached. Nothing's wrong.`,
};

/** The issue (public: no names, numbers or addresses; the times are Brisbane's). */
export const WATCH_ISSUE = {
  title: (what: WhatKey) => `${WATCH_WHAT[what].title} (seen from outside)`,
  body: (since: string, what: WhatKey, cant: string | null, replies = false, cities = false) => [
    `Tyrebiter's outside watcher couldn't use it the way members do (through Fastly), and ${WATCH_WHAT[what].clause}, so nothing inside the site can text anyone about it. It has been down since ${onCallWhen(since)} (Brisbane time).`,
    replies
      ? "**If you're on it, reply to the text with its code, or assign yourself to this issue** (or say so in a comment here): the texts stop, and everyone who was texted hears."
      : "**If you're on it, assign yourself to this issue** (or say so in a comment here): the texts stop, and everyone who was texted hears.",
    `Until someone does, the person on call is texted, then the backup ${ONCALL_LIMITS.escalate} minutes later, then everyone on the team, and everyone again every ${ONCALL_LIMITS.repeat} minutes, ${ONCALL_LIMITS.repeats} more times. When Tyrebiter can be reached again, everyone who was texted hears, and this issue closes.`,
    ...(cant ? [`**Nobody can be texted:** ${cant}.`] : []),
    "To tell members while the site can't be used: Actions → Post to the status page.",
    ...(cities && (what === "unreachable" || what === "database")
      ? ["**If it's the whole city that's gone** (status.cloud.google.com says so, or nothing in Google Cloud can be opened there), an owner can decide to move everyone to the backup city: Actions → Backup city → Run workflow → lost. Whatever was done in the last few seconds goes with it (or since the last backup, when there's no copy kept ready there), so never for something that'll be back in a few minutes."]
      : []),
  ].join("\n\n"),
  paged: (to: number, n: number, k: number) => to === 1 ? "Texted the person on call."
    : to === 2 ? "Texted the backup."
    : to === 3 ? `Texted everyone on the team (${n === 1 ? "1 person" : `${n} people`}).`
    : `Texted everyone on the team again (${k} of ${ONCALL_LIMITS.repeats}).`,
  nobody: (why: string) => `Nobody could be texted: ${why}.`,
  // a reply to the text says who in the texts only: this is public
  ack: (by: string, how: WatchAck["how"] = "github") => how === "text"
    ? "Someone on the team replied to the text to say they're on it: the texts have stopped, and everyone who was texted has been told."
    : `${by} is on it: the texts have stopped, and everyone who was texted has been told.`,
  again: (what: WhatKey, after: string) => `Down again (${WATCH_WHAT[what].clause}), ${after} after it came back.`,
  back: (downFor: string) => `Back up: Tyrebiter can be reached again. It was down for ${downFor}.`,
  handed: (downFor: string) => `Partly back: Tyrebiter answers again after ${downFor}, but its website still can't be reached from outside. Site health has it now (Admin → On call).`,
  failed: (who: string, said: string) => `Couldn't text ${who}: ${said}.`,
  stamp: (at: string, line: string) => `${onCallWhen(at)}: ${line}`,
};

/** Why nobody can be texted, or null when they can. */
export const WATCH_CANT = {
  noCopy: "the watcher hasn't checked in yet, so it hasn't got a copy of the rota",
  noSender: "Twilio isn't set up for texts on the site",
  noKey: "the Twilio key isn't in GitHub's secrets",
  alertsOff: "alerts are switched off in Site health's settings",
  nobody: "nobody on the team has a checked mobile",
  textsOff: "texts to the whole team are switched off in Site health's settings",
};
export function cantText(copy: WatchCopy | null, key: boolean): string | null {
  if (!copy) return WATCH_CANT.noCopy;
  if (!copy.sms) return WATCH_CANT.noSender;
  if (!key) return WATCH_CANT.noKey;
  if (copy.alerts === false) return WATCH_CANT.alertsOff;
  return null;
}

/** Everyone on the team who can get texts (the first 20, as On call's "everyone"). */
const everyone = (copy: WatchCopy) => copy.staff.filter((p) => p.everyone);
const distinct = (r: WatchRound) => [...new Set(r.texted.map((t) => t.id))];

/** One check: what the watcher does now, from what it kept, what it saw and whether it could check in. */
export function watchStep(prev: WatchState, input: WatchInput): WatchStep {
  const s = readState(JSON.parse(JSON.stringify(prev)));
  const now = Date.parse(input.now);
  const texts: WatchText[] = [];
  const issue: IssueOp[] = [];
  const copy = s.copy;
  const cant = cantText(copy, input.canText);
  // its texts come from the on-call number, so they can be replied to (with the round's code)
  const replies = copy?.sms?.replies === true;
  const fresh = typeof input.code === "string" && /^[0-9]{4}$/.test(input.code) ? input.code : null;
  const stamp = (line: string) => WATCH_ISSUE.stamp(input.now, line);
  const send = (r: WatchRound, p: WatchStaff, kind: TextKind, level: number | null, body: string) => {
    texts.push({ id: p.id, name: p.name, mobile: p.mobile, kind, level, body });
    if (kind === "page" && level !== null) r.texted.push({ id: p.id, level: Math.min(level, 3), at: input.now });
  };
  // everyone this round has texted, as the copy knows them
  const textedPeople = (r: WatchRound) => distinct(r).map((id) => copy?.staff.find((p) => p.id === id)).filter((p): p is WatchStaff => !!p);
  const escalate = (r: WatchRound) => {
    if (r.ack) return;
    const { primary, backup } = onCallAt(copy, now);
    const p1 = [...r.texted].reverse().find((t) => t.level === 1)?.id ?? null;
    const since = r.pagedAt ? now - Date.parse(r.pagedAt) : 0;
    const to = r.level === 0 ? (primary ? 1 : backup ? 2 : 3)
      : (r.level === 1 || r.level === 2) && since >= ONCALL_LIMITS.escalate * MIN ? (r.level === 1 && backup && backup.id !== p1 ? 2 : 3)
      : r.level === 3 && r.repeats < ONCALL_LIMITS.repeats && since >= ONCALL_LIMITS.repeat * MIN ? 4
      : null;
    if (to === null) return;
    const first = r.level === 0;
    const people = to === 1 ? [primary!] : to === 2 ? [backup!] : copy ? everyone(copy) : [];
    const paged = namesLine(textedPeople(r).map((p) => p.name));
    const why = cant ?? (to >= 3 && copy && !copy.texts ? WATCH_CANT.textsOff : to >= 3 && !people.length ? WATCH_CANT.nobody : null);
    r.level = Math.min(to, 3);
    if (to === 4) r.repeats += 1;
    r.pagedAt = input.now;
    if (why) {
      // why nobody at all can be texted is in the issue from the start; why the whole team can't be, when it comes to them
      if (why !== cant) issue.push({ op: "comment", body: stamp(WATCH_ISSUE.nobody(why)) });
      return;
    }
    const body = WATCH_TEXTS.page(to, { again: r.again && first, first, since: r.since, what: r.what, backup: to === 1 && backup ? backup.name : null,
      paged, ago: onCallDuration(since), downFor: onCallDuration(now - Date.parse(r.since)), code: replies ? r.code : null });
    for (const p of people) send(r, p, "page", to, body);
    issue.push({ op: "comment", body: stamp(WATCH_ISSUE.paged(to, people.length, r.repeats)) });
  };

  const what = whatKey(input.saw);
  if (what && needsWatcher(input.saw, input.checkedIn)) {
    if (s.round) {
      const r = s.round;
      r.what = what;
      if (input.ack && !r.ack) {
        r.ack = input.ack;
        issue.push({ op: "comment", body: stamp(WATCH_ISSUE.ack(input.ack.by, input.ack.how)) });
        if (!cant) for (const p of textedPeople(r)) send(r, p, "ack", null, WATCH_TEXTS.ack(input.ack.by, input.ack.at, input.ack.how));
      }
      // someone it texted replied without the code: told what it is, once a round
      if (!r.ack && r.code && replies && !cant) {
        const texted = new Set(distinct(r));
        for (const id of input.nudge ?? []) {
          const p = copy?.staff.find((x) => x.id === id);
          if (!p || !texted.has(id) || r.nudged.includes(id)) continue;
          r.nudged.push(id);
          send(r, p, "nudge", null, WATCH_TEXTS.nudge(r.code));
        }
      }
      escalate(r);
    } else if (s.downSince && now - Date.parse(s.downSince) >= (input.confirm ?? WATCH_LIMITS.confirm) * MIN) {
      const last = s.last;
      if (last && Date.parse(s.downSince) - Date.parse(last.to) <= ONCALL_LIMITS.reopen * MIN) {
        // down again soon after it came back: the same round, opened again (its issue too); whoever was on it hears,
        // else the paging starts again from the person on call
        const after = onCallDuration(Date.parse(s.downSince) - Date.parse(last.to));
        const r: WatchRound = { since: s.downSince, what, level: last.ack ? last.level : 0, repeats: last.ack ? last.repeats : 0, pagedAt: input.now,
          again: true, texted: last.texted, ack: last.ack, issue: last.issue, code: last.code ?? fresh, nudged: [] };
        s.round = r;
        s.last = null;
        issue.push({ op: "reopen", body: stamp(WATCH_ISSUE.again(what, after)) });
        if (r.ack) {
          const { primary } = onCallAt(copy, now);
          if (!cant && primary) send(r, primary, "again", null, WATCH_TEXTS.again(what, after, r.ack.by));
        } else escalate(r);
      } else {
        const r: WatchRound = { since: s.downSince, what, level: 0, repeats: 0, pagedAt: null, again: false, texted: [], ack: null, issue: null, code: fresh, nudged: [] };
        s.round = r;
        issue.push({ op: "open", title: WATCH_ISSUE.title(what), body: WATCH_ISSUE.body(r.since, what, cant, replies && !!r.code, input.cities === true) });
        escalate(r);
      }
    } else {
      s.downSince = s.downSince ?? input.now;
    }
  } else {
    if (s.round) {
      // back up; or the site answers again but its website still doesn't (the site's own alerts have that now)
      const r = s.round;
      const downFor = onCallDuration(now - Date.parse(r.since));
      const partly = what !== null;
      if (!cant) for (const p of textedPeople(r)) send(r, p, "back", null, partly ? WATCH_TEXTS.handed(downFor) : WATCH_TEXTS.back(downFor));
      issue.push({ op: "close", body: stamp(partly ? WATCH_ISSUE.handed(downFor) : WATCH_ISSUE.back(downFor)) });
      s.last = { ...r, to: input.now };
      s.round = null;
    }
    s.downSince = null;
  }
  return { state: s, texts, issue };
}

/** What the watcher tells the site when it checks in (watch_check_in()): what it saw, the round it's on (with its code,
 *  so a reply the site gets with it is answered) or the last one (who it texted, by their ids; who's on it, by their
 *  GitHub name, or by their id when they replied to the text; its issue), whether it has a Twilio key and could read
 *  replies, and where it runs. Never a mobile or a name. */
export function watchReport(s: WatchState, saw: Saw, key: boolean, repo: string, run: string, from: WatcherName = "github", met: boolean | null = null) {
  const r = (x: WatchRound) => ({ since: x.since, what: x.what, level: x.level, texted: distinct(x),
    ack: x.ack?.how === "github" ? x.ack.by : null, ack_id: x.ack?.how === "text" ? x.ack.id : null, ack_how: x.ack?.how ?? null, issue: x.issue });
  return { v: 1, from, saw, round: s.round ? { ...r(s.round), code: s.round.code } : null, last: s.last ? { ...r(s.last), to: s.last.to } : null, key, replies: s.replies, repo, run, ...(met === null ? {} : { met }) };
}

/** Replies to its texts, from Twilio's record of the messages to the on-call number: the first from someone on the team
 *  since the round began with its code says they're on it (unless they'd sent 5 codes that matched nothing first); someone
 *  it texted who replied since without it is told it (nudge). Anything that isn't a reply from the team is left alone. */
export function textReplies(messages: unknown, round: WatchRound, copy: WatchCopy | null): { ack: WatchAck | null; nudge: string[] } {
  if (!round.code || !copy || !Array.isArray(messages)) return { ack: null, nudge: [] };
  const since = Date.parse(round.since);
  const byMobile = new Map(copy.staff.map((p) => [p.mobile, p]));
  const firstText = new Map<string, number>();
  for (const t of round.texted) {
    const at = Date.parse(t.at);
    if (!(firstText.get(t.id)! <= at)) firstText.set(t.id, at);
  }
  const list = messages.flatMap((m) => {
    const o = m && typeof m === "object" && !Array.isArray(m) ? m as Record<string, unknown> : null;
    if (!o || o.direction !== "inbound" || typeof o.from !== "string" || typeof o.body !== "string") return [];
    const at = Date.parse(String(o.date_sent ?? o.date_created ?? ""));
    const who = byMobile.get(o.from);
    return who && at >= since ? [{ who, at, body: o.body }] : [];
  }).sort((a, b) => a.at - b.at);
  const wrong = new Map<string, number>();
  const nudge: string[] = [];
  for (const m of list) {
    const codes: string[] = m.body.match(/(?<![0-9])[0-9]{4}(?![0-9])/g) ?? [];
    if (codes.includes(round.code)) {
      if ((wrong.get(m.who.id) ?? 0) >= REPLY_TRIES) continue;
      return { ack: { by: m.who.name, at: new Date(m.at).toISOString(), how: "text", id: m.who.id }, nudge: [] };
    }
    if (codes.length) wrong.set(m.who.id, (wrong.get(m.who.id) ?? 0) + 1);
    const first = firstText.get(m.who.id);
    if (first !== undefined && m.at >= first && !round.nudged.includes(m.who.id) && !nudge.includes(m.who.id)) nudge.push(m.who.id);
  }
  return { ack: null, nudge };
}

/** Whether a GitHub comment or assignment says someone's on it: an assignee, else a comment since the round began from
 *  someone on the repository (anyone can comment on a public repository's issue; the issue is locked too). */
export function ackFrom(issue: { assignees?: { login?: string }[] } | null, comments: { user?: { login?: string; type?: string } | null; author_association?: string; created_at?: string }[],
  since: string, now: string): WatchAck | null {
  const a = issue?.assignees?.find((x) => typeof x?.login === "string" && x.login);
  if (a?.login) return { by: a.login, at: now, how: "github", id: null };
  const team = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
  const c = comments.find((x) => x.user?.type !== "Bot" && typeof x.user?.login === "string" && team.has(String(x.author_association))
    && typeof x.created_at === "string" && Date.parse(x.created_at) >= Date.parse(since));
  return c?.user?.login && c.created_at ? { by: c.user.login, at: c.created_at, how: "github", id: null } : null;
}

/** Admin → On call's card: the watchers, as the site last heard from them (the mark 'watcher', watch_check_in()); what each said last is `seen`. */
export interface WatcherMark {
  seen?: Partial<Record<WatcherName, { at?: string; key?: boolean; replies?: boolean | null; down?: number; met?: boolean | null } | null>>;
  saw?: { api?: string; web?: string }; failing?: string[]; key?: boolean; people?: number; replies?: boolean | null;
  round?: { since: string; what: string; level: number; texted: string[]; ack: string | null; ack_by?: string | null; ack_how?: string | null; issue_url: string | null } | null;
  last?: { since: string; to: string; what: string; texted: string[]; ack: string | null; ack_by?: string | null; ack_how?: string | null; issue_url: string | null } | null;
  run_url?: string | null;
}
export const WATCHER_NAMES: Record<WatcherName, string> = { github: "GitHub", cloudflare: "Cloudflare" };
/** Each one that has checked in, the one that looks every minute first. */
export function watchersSeen(at: string | null | undefined, v: WatcherMark | null | undefined): { who: WatcherName; name: string; at: string }[] {
  if (!at) return [];
  const seen = v?.seen ?? { github: { at } };
  return (["cloudflare", "github"] as const).flatMap((who) => { const x = seen[who]?.at; return x ? [{ who, name: WATCHER_NAMES[who], at: x }] : []; });
}
export const WATCH_CARD = {
  title: "Watched from outside",
  lead: "Tyrebiter's checked from outside Google Cloud, the way members reach it: every minute from Cloudflare, and every 5 minutes or so from GitHub, in case Cloudflare's stops. If nothing inside the site can text anyone (it can't be reached, its database isn't answering, or its checks have stopped), they text whoever's on call themselves, then the backup, then everyone, the same way the site does.",
  notSet: "It isn't set up yet, so if the whole site goes down, nobody is texted (infra/README.md, step 14).",
  waiting: "Neither has checked in yet: switch GitHub's on first (infra/README.md, step 14).",
  checked: (who: string, ago: string) => `${who} last checked ${ago} ago.`,
  hubOnly: "Cloudflare's isn't set up yet: it looks every minute, so whoever's on call would hear sooner (infra/README.md, step 31).",
  minuteOnly: "GitHub's hasn't checked in yet: it keeps the record, and does the texting if Cloudflare's stops (infra/README.md, step 14).",
  sawOk: "Everything answered.",
  sawWeb: "The website couldn't be reached from outside, though the API answered: Site health has it.",
  cantKey: "It can't text anyone: the Twilio key isn't in GitHub's secrets (infra/README.md, step 14).",
  people: (n: number) => n === 1 ? "It can text 1 person on the team." : `It can text ${n} people on the team.`,
  nobody: "Nobody on the team has a checked mobile, so it can't text anyone.",
  paging: (title: string, since: string) => `It's texting the team now: ${title}, since ${since}.`,
  lastTitle: "The last time it saw the site down",
  last: (from: string, to: string, downFor: string) => `${from} to ${to} (${downFor}).`,
  texted: (names: string) => `It texted ${names}.`,
  nobodyTexted: "Nobody was texted.",
  ackBy: (login: string) => `${login} said they were on it.`,
  ackByText: (name: string) => `${name} replied to the text to say they were on it.`,
  // reading replies to its texts (register section 58)
  readsReplies: "Whoever it texts can reply with the code in the text to say they're on it: it reads the replies from Twilio each time it looks.",
  cantReadReplies: "Whoever it texts can't say they're on it by replying: its Twilio key can't read the replies (infra/README.md, step 14). They assign themselves on GitHub instead.",
  noReplies: "Its texts don't come from the on-call number, so whoever it texts assigns themselves on GitHub to say they're on it (infra/README.md, step 15).",
  record: "Its record on GitHub",
  run: "Its last check on GitHub",
};
