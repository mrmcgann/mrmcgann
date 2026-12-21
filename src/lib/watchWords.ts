// The outside watcher (register section 57; docs/ecosystem-plan.md, stage 4): GitHub checks Tyrebiter every 5 minutes
// from outside Google Cloud, the way members reach it (through Fastly). When nothing inside the site can text anyone (it
// can't be reached, its database isn't answering, or its checks have stopped running), the watcher texts whoever's on
// call itself, straight through Twilio, from the copy of the rota it got the last time it checked in. Monitoring from
// outside, the way the big sites watch their own watchers, as Upptime runs it on GitHub Actions and Issues: an issue is
// the record, and assigning yourself to it is "I'm on it". The same order and timings as On call (migration 101,
// ONCALL_LIMITS): the person on call, the backup 10 minutes later, then everyone, and everyone again every 30 minutes,
// 3 more times. When the API answers and the watcher checks in, Site health pages through On call instead (the website
// failing from outside is its check oncall.watcher), so nobody's texted twice. Pure: scripts/watch.mjs does the asking
// and sending (GitHub runs it: .github/workflows/watch.yml); tests/unit/watch.test.mjs holds the rules, WATCH_LIMITS to
// watch_limits() in migration 102, and every text to the plain characters a text message carries.
import { ONCALL_LIMITS, onCallDuration, onCallWhen } from "./onCallWords.ts";
import { WATCH_LIMITS } from "./watchLimits.ts";

export { WATCH_LIMITS };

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
  sms: { account: string; service: string | null; from: string | null } | null;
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

/** One round of paging, from when it was first seen down until it can be reached again. */
export interface WatchRound {
  since: string; what: WhatKey; level: number; repeats: number; pagedAt: string | null; again: boolean;
  texted: { id: string; level: number; at: string }[];
  ack: { login: string; at: string } | null;
  issue: number | null;
}
/** What the watcher keeps between checks (sealed with its secret: the rota's mobiles are in it). */
export interface WatchState { v: 1; copy: WatchCopy | null; downSince: string | null; round: WatchRound | null; last: (WatchRound & { to: string }) | null }
export const freshState = (): WatchState => ({ v: 1, copy: null, downSince: null, round: null, last: null });

/** A state read back: anything that isn't one starts afresh. */
export function readState(x: unknown): WatchState {
  const o = x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;
  if (!o || o.v !== 1) return freshState();
  return { v: 1, copy: (o.copy as WatchCopy) ?? null, downSince: typeof o.downSince === "string" ? o.downSince : null,
    round: (o.round as WatchRound) ?? null, last: (o.last as WatchState["last"]) ?? null };
}

/** Where a text's link to the issue goes (the issue may be made in the same run, after the texts are worked out). */
export const ISSUE_LINK = "{issue}";

export type TextKind = "page" | "ack" | "again" | "back";
export interface WatchText { id: string; name: string; mobile: string; kind: TextKind; level: number | null; body: string }
export type IssueOp = { op: "open"; title: string; body: string } | { op: "comment" | "close" | "reopen"; body: string };
export interface WatchInput { now: string; saw: Saw; checkedIn: boolean; canText: boolean; ack: { login: string; at: string } | null }
export interface WatchStep { state: WatchState; texts: WatchText[]; issue: IssueOp[] }

const MIN = 60_000;
const ASSIGN = `If you're on it, assign yourself: ${ISSUE_LINK}`;

/** The texts, in the order On call's say them (oncall_page() in migration 101), in plain characters a text carries. */
export const WATCH_TEXTS = {
  page: (to: number, c: { again: boolean; first: boolean; since: string; what: WhatKey; backup: string | null; paged: string | null; ago: string; downFor: string }) => {
    const since = onCallWhen(c.since), clause = WATCH_WHAT[c.what].clause, esc = ONCALL_LIMITS.escalate;
    const head = c.again ? "Down again: " : "Site down: ";
    if (to === 1) return `${head}Tyrebiter's been down since ${since} (${clause}). You're on call. ${ASSIGN} - if nobody does within ${esc} minutes, it goes to ${c.backup ? `${c.backup}, the backup` : "everyone on the team"}.`;
    if (to === 2) return c.first
      ? `${head}Tyrebiter's been down since ${since} (${clause}). Nobody's on call, so it's come to you as the backup. ${ASSIGN} - if nobody does within ${esc} minutes, it goes to everyone on the team.`
      : `Nobody's on it yet: Tyrebiter's been down since ${since} (${clause}). It went to ${c.paged ?? "the person on call"} ${c.ago} ago. You're the backup: if you're on it, assign yourself: ${ISSUE_LINK} - if nobody does within ${esc} minutes, it goes to everyone on the team.`;
    if (to === 3) return c.first
      ? `${head}Tyrebiter's been down since ${since} (${clause}). Nobody's on call, so this has gone to everyone on the team. ${ASSIGN}`
      : `Nobody's on it yet: Tyrebiter's been down since ${since} (${clause}). It went to ${c.paged ?? "the person on call"} and nobody has said they're on it, so it's gone to everyone on the team. ${ASSIGN}`;
    return `Still nobody on it: Tyrebiter's been down for ${c.downFor} (${clause}). ${ASSIGN}`;
  },
  ack: (login: string, at: string) => `Someone's on it: ${login} said so on GitHub at ${onCallWhen(at)}. Tyrebiter's still down, but you don't need to do anything.`,
  again: (what: WhatKey, after: string, login: string) => `Down again: Tyrebiter has gone down again (${WATCH_WHAT[what].clause}), ${after} after it came back. ${login} was on it: ${ISSUE_LINK}`,
  back: (downFor: string) => `Back up: Tyrebiter can be reached again. It was down for ${downFor}.`,
  handed: (downFor: string) => `Partly back: Tyrebiter answers again after ${downFor}, but its website still can't be reached from outside. The site's own alerts have it now.`,
  test: "Test from Tyrebiter's outside watcher: if you got this, it can text you when Tyrebiter can't be reached. Nothing's wrong.",
};

/** The issue (public: no names, numbers or addresses; the times are Brisbane's). */
export const WATCH_ISSUE = {
  title: (what: WhatKey) => `${WATCH_WHAT[what].title} (seen from outside)`,
  body: (since: string, what: WhatKey, cant: string | null) => [
    `GitHub's watcher couldn't use Tyrebiter the way members do (through Fastly), and ${WATCH_WHAT[what].clause}, so nothing inside the site can text anyone about it. It has been down since ${onCallWhen(since)} (Brisbane time).`,
    "**If you're on it, assign yourself to this issue** (or say so in a comment here): the texts stop, and everyone who was texted hears.",
    `Until someone does, the person on call is texted, then the backup ${ONCALL_LIMITS.escalate} minutes later, then everyone on the team, and everyone again every ${ONCALL_LIMITS.repeat} minutes, ${ONCALL_LIMITS.repeats} more times. When Tyrebiter can be reached again, everyone who was texted hears, and this issue closes.`,
    ...(cant ? [`**Nobody can be texted:** ${cant}.`] : []),
    "To tell members while the site can't be used: Actions → Post to the status page.",
  ].join("\n\n"),
  paged: (to: number, n: number, k: number) => to === 1 ? "Texted the person on call."
    : to === 2 ? "Texted the backup."
    : to === 3 ? `Texted everyone on the team (${n === 1 ? "1 person" : `${n} people`}).`
    : `Texted everyone on the team again (${k} of ${ONCALL_LIMITS.repeats}).`,
  nobody: (why: string) => `Nobody could be texted: ${why}.`,
  ack: (login: string) => `${login} is on it: the texts have stopped, and everyone who was texted has been told.`,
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
      paged, ago: onCallDuration(since), downFor: onCallDuration(now - Date.parse(r.since)) });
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
        issue.push({ op: "comment", body: stamp(WATCH_ISSUE.ack(input.ack.login)) });
        if (!cant) for (const p of textedPeople(r)) send(r, p, "ack", null, WATCH_TEXTS.ack(input.ack.login, input.ack.at));
      }
      escalate(r);
    } else if (s.downSince && now - Date.parse(s.downSince) >= WATCH_LIMITS.confirm * MIN) {
      const last = s.last;
      if (last && Date.parse(s.downSince) - Date.parse(last.to) <= ONCALL_LIMITS.reopen * MIN) {
        // down again soon after it came back: the same round, opened again (its issue too); whoever was on it hears,
        // else the paging starts again from the person on call
        const after = onCallDuration(Date.parse(s.downSince) - Date.parse(last.to));
        const r: WatchRound = { since: s.downSince, what, level: last.ack ? last.level : 0, repeats: last.ack ? last.repeats : 0, pagedAt: input.now,
          again: true, texted: last.texted, ack: last.ack, issue: last.issue };
        s.round = r;
        s.last = null;
        issue.push({ op: "reopen", body: stamp(WATCH_ISSUE.again(what, after)) });
        if (r.ack) {
          const { primary } = onCallAt(copy, now);
          if (!cant && primary) send(r, primary, "again", null, WATCH_TEXTS.again(what, after, r.ack.login));
        } else escalate(r);
      } else {
        const r: WatchRound = { since: s.downSince, what, level: 0, repeats: 0, pagedAt: null, again: false, texted: [], ack: null, issue: null };
        s.round = r;
        issue.push({ op: "open", title: WATCH_ISSUE.title(what), body: WATCH_ISSUE.body(r.since, what, cant) });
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

/** What the watcher tells the site when it checks in (watch_check_in()): what it saw, the round it's on or the last
 *  one (who it texted, by their ids; who's on it, by their GitHub name; its issue), whether it has a Twilio key, and
 *  where it runs. Never a mobile or a name. */
export function watchReport(s: WatchState, saw: Saw, key: boolean, repo: string, run: string) {
  const r = (x: WatchRound) => ({ since: x.since, what: x.what, level: x.level, texted: distinct(x), ack: x.ack?.login ?? null, issue: x.issue });
  return { v: 1, saw, round: s.round ? r(s.round) : null, last: s.last ? { ...r(s.last), to: s.last.to } : null, key, repo, run };
}

/** Whether a GitHub comment or assignment says someone's on it: an assignee, else a comment since the round began from
 *  someone on the repository (anyone can comment on a public repository's issue; the issue is locked too). */
export function ackFrom(issue: { assignees?: { login?: string }[] } | null, comments: { user?: { login?: string; type?: string } | null; author_association?: string; created_at?: string }[],
  since: string, now: string): { login: string; at: string } | null {
  const a = issue?.assignees?.find((x) => typeof x?.login === "string" && x.login);
  if (a?.login) return { login: a.login, at: now };
  const team = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
  const c = comments.find((x) => x.user?.type !== "Bot" && typeof x.user?.login === "string" && team.has(String(x.author_association))
    && typeof x.created_at === "string" && Date.parse(x.created_at) >= Date.parse(since));
  return c?.user?.login && c.created_at ? { login: c.user.login, at: c.created_at } : null;
}

/** Admin → On call's card: the watcher, as the site last heard from it (the mark 'watcher', watch_check_in()). */
export interface WatcherMark {
  saw?: { api?: string; web?: string }; failing?: string[]; key?: boolean; people?: number;
  round?: { since: string; what: string; level: number; texted: string[]; ack: string | null; issue_url: string | null } | null;
  last?: { since: string; to: string; what: string; texted: string[]; ack: string | null; issue_url: string | null } | null;
  run_url?: string | null;
}
export const WATCH_CARD = {
  title: "Watched from outside",
  lead: "GitHub checks Tyrebiter every 5 minutes from outside Google Cloud, the way members reach it. If nothing inside the site can text anyone (it can't be reached, its database isn't answering, or its checks have stopped), GitHub texts whoever's on call itself, then the backup, then everyone, the same way the site does.",
  notSet: "It isn't set up yet, so if the whole site goes down, nobody is texted (infra/README.md, step 14).",
  waiting: "GitHub hasn't checked in yet: switch it on in GitHub (infra/README.md, step 14).",
  checked: (ago: string) => `GitHub last checked ${ago} ago.`,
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
  record: "Its record on GitHub",
  run: "Its last check on GitHub",
};
