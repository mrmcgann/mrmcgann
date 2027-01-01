// The outside watcher at Cloudflare, every minute (watcher/worker.ts runs it; CLAUDE.md, "Early warning"; register section 133). GitHub's has
// watched since migration 102, and runs every 5 minutes at best: GitHub runs a schedule late, or not at all, when it's busy. This one does the
// same by the same rules (src/lib/watchWords.ts) from somewhere that's neither Google, Fastly nor GitHub, and texts within about three minutes.
// While it's looking, GitHub's leaves the texting to it and keeps the record on the issue: each time it runs it asks this one how things stand,
// does what's waiting to be written up, and hands on who's said they're on it there. When this one hasn't looked for 5 minutes, or can't text,
// GitHub's does it all itself, from where they'd got to. Pure: whatever it talks to is passed in (tests/unit/watchminute.test.mjs).
import {
  ISSUE_LINK, WATCH_ISSUE, WATCH_MINUTE, WATCH_TEXTS, cantText, freshState, handOf, meet, onCallAt, readHand, readHealth, readState, readWeb, textReplies, watchReport, watchStep,
  type IssueOp, type WatchAck, type WatchHand, type WatchState,
} from "./watchWords.ts";
import { WATCH_UA, answerOf, cleanCopy, jsonOf, lookAt, readTexts, sendText, type TwilioKey, type WatchIo } from "./watchRun.ts";

/** What it keeps from one minute to the next: how things stand, what's still to be written up on GitHub, when it last looked, who's said there that
 *  they're on it, and whether the last texts it tried all came back (GitHub's tries too, then). */
export interface Minute { v: 1; state: WatchState; ops: IssueOp[]; at: string | null; ack: WatchAck | null; stuck: boolean }
export const freshMinute = (): Minute => ({ v: 1, state: freshState(), ops: [], at: null, ack: null, stuck: false });

const record = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null);
/** What's written up at most: a round that goes on for days says the same thing over. */
const MOST = 60;

export function readMinute(x: unknown): Minute {
  const o = record(x);
  if (!o || o.v !== 1) return freshMinute();
  return { v: 1, state: readState(o.state), ops: readOps(o.ops), at: typeof o.at === "string" ? o.at : null, ack: readAck(o.ack), stuck: o.stuck === true };
}

function readOps(x: unknown): IssueOp[] {
  return (Array.isArray(x) ? x : []).flatMap((i): IssueOp[] => {
    const o = record(i);
    if (!o || typeof o.body !== "string") return [];
    if (o.op === "open") return typeof o.title === "string" ? [{ op: "open", title: o.title, body: o.body }] : [];
    return o.op === "comment" || o.op === "close" || o.op === "reopen" ? [{ op: o.op, body: o.body }] : [];
  }).slice(0, MOST);
}

/** Somebody who's said so on GitHub, by the name they have there. */
function readAck(x: unknown): WatchAck | null {
  const o = record(x);
  return o && typeof o.by === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(o.by) && typeof o.at === "string" && !Number.isNaN(Date.parse(o.at)) ? { by: o.by, at: o.at, how: "github", id: null } : null;
}

export interface MinuteSetup { site: string; secret: string; key: TwilioKey | null; repo: string; cities: boolean }
export const setupProblem = (s: MinuteSetup): string | null =>
  !/^https:\/\/[^/\s]+$/.test(s.site) ? "SITE isn't the site's address (https://…)" : s.secret.length < 32 ? "WATCH_SECRET isn't set" : null;

/** Whether it can do the texting: it has all it needs, and the last ones went. */
export const canText = (setup: MinuteSetup, m: Minute) => cantText(m.state.copy, !!setup.key) === null && !m.stuck;

const issueLink = (setup: MinuteSetup, s: WatchState) => { const n = (s.round ?? s.last)?.issue; return `https://github.com/${setup.repo}/issues${n ? `/${n}` : ""}`; };

/** Whether it's this watcher that's cut off: neither of the two it can't do without answers (any answer will do). */
async function cutOff(io: WatchIo): Promise<boolean> {
  const all = await Promise.all(["https://api.twilio.com/", "https://api.github.com/"].map((a) => answerOf(io, a, { headers: { "User-Agent": WATCH_UA } }, 10)));
  return all.every((r) => r.status === 0);
}

/** One minute: look, check in, decide, text. What it did goes to the log, never with a name or a number. */
export async function minute(setup: MinuteSetup, io: WatchIo, was: Minute, code: string, log: (line: string) => void): Promise<Minute> {
  const [api, web] = await Promise.all([
    lookAt(io, `${setup.site}/api/health`, (r) => readHealth(r.status, r.body), (s) => s === "ok" || s === "check", WATCH_MINUTE),
    lookAt(io, `${setup.site}/healthz`, (r) => readWeb(r.status), (s) => s === "ok", WATCH_MINUTE),
  ]);
  const saw = { api, web };
  // (it hasn't looked, then: GitHub's takes over once that's gone on for 5 minutes)
  if (api === "unreachable" && web === "down" && await cutOff(io)) {
    log("Nothing could be reached at all, so this look doesn't count.");
    return was;
  }

  const said = await answerOf(io, `${setup.site}/api/watcher`, {
    method: "POST", headers: { Authorization: `Bearer ${setup.secret}`, "Content-Type": "application/json", "User-Agent": WATCH_UA },
    body: JSON.stringify(watchReport(was.state, saw, !!setup.key, setup.repo, "", "cloudflare")),
  }, WATCH_MINUTE.timeout);
  const copy = said.status === 200 ? cleanCopy(jsonOf(said)) : null;
  const state: WatchState = { ...was.state, copy: copy ?? was.state.copy };
  const now = io.now().toISOString();

  // has anybody replied to its texts with the round's code?
  let ack = state.round && !state.round.ack ? was.ack : null, nudge: string[] = [];
  if (state.round && !state.round.ack && state.round.code && state.copy?.sms?.replies && state.copy.sms.from && setup.key) {
    const r = await readTexts(io, state.copy, setup.key, state.round.since);
    if (r.status === 200) {
      state.replies = true;
      const found = textReplies(r.messages, state.round, state.copy);
      ack ??= found.ack;
      nudge = found.nudge;
    } else if (r.status === 401 || r.status === 403) {
      state.replies = false;
      log(`The replies to its texts couldn't be read: Twilio said ${r.status}.`);
    }
  }

  if (api !== "ok" || web !== "ok") log(`The API: ${api}. The website: ${web}. Checked in: ${copy ? "yes" : "no"}.`);
  // (with no way to text anybody it only looks: the round's GitHub's)
  if (cantText(state.copy, !!setup.key) !== null) return { v: 1, state, ops: was.ops, at: now, ack: was.ack, stuck: false };
  const step = watchStep(state, { now, saw, checkedIn: !!copy, canText: true, ack, code, nudge, cities: setup.cities, confirm: WATCH_MINUTE.confirm });
  const next = step.state, failed: IssueOp[] = [];
  let paged = 0, went = 0;
  for (const t of step.texts) {
    const r = await sendText(io, next.copy, setup.key, t.mobile, t.body.replace(ISSUE_LINK, issueLink(setup, next)));
    const who = t.level === 1 ? "the person on call" : t.level === 2 ? "the backup" : t.level ? "someone on the team" : "someone who was texted";
    log(r.ok ? `Texted ${who} (${t.kind}).` : `Couldn't text ${who}: ${r.said}.`);
    if (!r.ok) failed.push({ op: "comment", body: WATCH_ISSUE.stamp(now, WATCH_ISSUE.failed(who, r.said)) });
    if (t.kind === "page") { paged += 1; went += r.ok ? 1 : 0; }
  }
  // nobody it tried heard: it's as if they hadn't been tried, so they are again in a minute (and GitHub's tries as well)
  const stuck = paged > 0 && went === 0;
  const claimed = stuck && next.round ? WATCH_ISSUE.paged(step.texts.find((t) => t.kind === "page")!.level ?? 1, paged, next.round.repeats) : null;
  if (stuck && next.round) {
    const r = state.round;
    next.round = { ...next.round, level: r?.level ?? 0, repeats: r?.repeats ?? 0, pagedAt: r?.pagedAt ?? null, texted: r?.texted ?? [] };
  }
  const ops = [...was.ops, ...step.issue.filter((o) => !(claimed && o.op === "comment" && o.body.endsWith(claimed))), ...(was.stuck && stuck ? [] : failed)];
  return { v: 1, state: next, ops: ops.slice(0, MOST), at: now, ack: null, stuck };
}

/** A text to whoever's on call, asked for by hand (GitHub's "Run workflow", test ticked). */
export async function testText(setup: MinuteSetup, io: WatchIo, was: Minute): Promise<string | null> {
  const why = cantText(was.state.copy, !!setup.key);
  if (why) return why;
  const { primary } = onCallAt(was.state.copy, io.now().getTime());
  if (!primary) return "nobody's on call right now";
  const r = await sendText(io, was.state.copy, setup.key, primary.mobile, WATCH_TEXTS.test("cloudflare"));
  return r.ok ? null : r.said;
}

/** What GitHub's says as it runs: how things stand with it; then how much of what was waiting it's written up, which issue that's on, and who's on it. */
export interface FromGitHub { v: 1; hand?: WatchHand; done?: number; issue?: number | null; ack?: WatchAck | null; test?: boolean }
/** And what it's told: when this one last looked, whether it can text, how things stand now, and what's still to be written up. */
export interface ToGitHub { v: 1; at: string | null; can: boolean; hand: WatchHand; ops: IssueOp[]; test?: string | null }

/** The two meet: one story from here on. */
export function meetGitHub(was: Minute, given: unknown, can: boolean): { minute: Minute; answer: ToGitHub } {
  const g = record(given) ?? {};
  const theirs = readHand(g.hand);
  const state: WatchState = { ...was.state, ...(theirs ? meet(handOf(was.state), theirs) : {}) };
  const done = Number.isInteger(g.done) && (g.done as number) > 0 ? g.done as number : 0;
  const ops = was.ops.slice(done);
  if (Number.isInteger(g.issue) && (g.issue as number) > 0) {
    if (state.round) state.round = { ...state.round, issue: g.issue as number };
    else if (state.last) state.last = { ...state.last, issue: g.issue as number };
  }
  const minute: Minute = { ...was, state, ops, ack: state.round && !state.round.ack ? readAck(g.ack) ?? was.ack : null };
  return { minute, answer: { v: 1, at: was.at, can, hand: handOf(state), ops } };
}

/** What it was told, as GitHub's reads it: whether this one is looking (and can text), so it needn't. */
export function readMeeting(x: unknown, now: number): (ToGitHub & { watching: boolean }) | null {
  const o = record(x), hand = o ? readHand(o.hand) : null;
  if (!o || o.v !== 1 || !hand) return null;
  const at = typeof o.at === "string" && !Number.isNaN(Date.parse(o.at)) ? o.at : null;
  return { v: 1, at, can: o.can === true, hand, ops: readOps(o.ops), test: typeof o.test === "string" ? o.test : null, watching: !!at && o.can === true && now - Date.parse(at) <= WATCH_MINUTE.fresh * 60_000 };
}
