// What both outside watchers do the same way (src/lib/watchWords.ts has the rules): load Tyrebiter as members do, check in with it, and text
// through Twilio with a key that can only send and list messages. GitHub's is scripts/watch.mjs, every 5 minutes; Cloudflare's is
// watcher/worker.ts, every minute. Pure: whatever they talk to is passed in (tests/unit/watch.test.mjs).
import type { WatchCopy, WatchShift, WatchStaff, WatchState } from "./watchWords.ts";

export const WATCH_UA = "TyrebiterWatcher/1.0 (+https://github.com)";

export interface WatchIo { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; now: () => Date }
export interface WatchAnswer { status: number; body: string }

/** What came back, or status 0 when nothing did in time. */
export async function answerOf(io: Pick<WatchIo, "fetch">, url: string, init: RequestInit, seconds: number): Promise<WatchAnswer> {
  try {
    const res = await io.fetch(url, { ...init, signal: AbortSignal.timeout(seconds * 1000) });
    return { status: res.status, body: (await res.text()).slice(0, 65536) };
  } catch {
    return { status: 0, body: "" };
  }
}

export const jsonOf = (r: WatchAnswer): Record<string, unknown> | null => { try { return JSON.parse(r.body) as Record<string, unknown>; } catch { return null; } };

/** Asked until it's fine, the way a member would (a fresh address each time, so Fastly can't answer from its cache). */
export async function lookAt<T>(io: WatchIo, url: string, read: (r: WatchAnswer) => T, fine: (saw: T) => boolean, how: { tries: number; gap: number; timeout: number }): Promise<T> {
  let saw!: T;
  for (let i = 0; i < how.tries; i++) {
    saw = read(await answerOf(io, `${url}?watch=${io.now().getTime()}${i}`, { headers: { "User-Agent": WATCH_UA, "Cache-Control": "no-cache" } }, how.timeout));
    if (fine(saw)) return saw;
    if (i < how.tries - 1) await io.sleep(how.gap * 1000);
  }
  return saw;
}

/** The site's answer to a check-in, kept only as the rota copy's shape (anything else: none). */
export function cleanCopy(x: unknown): WatchCopy | null {
  const o = x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;
  if (!o || !Array.isArray(o.shifts) || !Array.isArray(o.staff)) return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const staff = (o.staff as (WatchStaff | null)[]).filter((p) => p && str(p.id) && str(p.name) && /^\+\d{8,15}$/.test(str(p.mobile) ?? ""))
    .map((p) => ({ id: p!.id, name: p!.name, mobile: p!.mobile, everyone: p!.everyone === true }));
  const shifts = (o.shifts as (WatchShift | null)[]).filter((s) => s && Number.isInteger(s.id) && (s.role === "primary" || s.role === "backup") && str(s.staff) && !Number.isNaN(Date.parse(s.from)) && !Number.isNaN(Date.parse(s.to)))
    .map((s) => ({ id: s!.id, role: s!.role, staff: s!.staff, from: s!.from, to: s!.to }));
  const sms = o.sms && typeof o.sms === "object" ? o.sms as Record<string, unknown> : null;
  return {
    at: str(o.at) ?? new Date(0).toISOString(), alerts: o.alerts !== false, texts: o.texts !== false, shifts, staff,
    sms: sms && str(sms.account) && (str(sms.service) || str(sms.from))
      ? { account: sms.account as string, service: str(sms.service), from: str(sms.from), replies: sms.replies === true && /^\+\d{8,15}$/.test(str(sms.from) ?? "") } : null,
  };
}

/** Two states the same but for when the copy was made (so one's only kept again when something has changed). */
export function sameState(a: WatchState, b: WatchState): boolean {
  const plain = (s: WatchState) => JSON.stringify({ ...s, copy: s.copy ? { ...s.copy, at: null } : null });
  return plain(a) === plain(b);
}

export interface TwilioKey { sid: string; secret: string }
const messages = (account: string) => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`;
const signedIn = (key: TwilioKey) => `Basic ${btoa(`${key.sid}:${key.secret}`)}`;

/** One text, from the site's own sender. */
export async function sendText(io: WatchIo, copy: WatchCopy | null, key: TwilioKey | null, to: string, body: string): Promise<{ ok: boolean; said: string }> {
  const sms = copy?.sms;
  if (!sms || !key) return { ok: false, said: "no sender or key" };
  const form = new URLSearchParams({ To: to, Body: body });
  if (sms.service) form.set("MessagingServiceSid", sms.service);
  else form.set("From", sms.from ?? "");
  const r = await answerOf(io, messages(sms.account), { method: "POST", headers: { Authorization: signedIn(key), "Content-Type": "application/x-www-form-urlencoded", "User-Agent": WATCH_UA }, body: form.toString() }, 20);
  const code = jsonOf(r)?.code;
  return r.status >= 200 && r.status < 300 ? { ok: true, said: "" } : { ok: false, said: `Twilio said ${r.status || "nothing"}${Number.isInteger(code) ? ` (error ${code})` : ""}` };
}

/** Twilio's record of the messages to the on-call number since a day (the site may be down, so replies are read here). */
export async function readTexts(io: WatchIo, copy: WatchCopy, key: TwilioKey, since: string): Promise<{ status: number; messages: unknown }> {
  const r = await answerOf(io, `${messages(copy.sms!.account)}?To=${encodeURIComponent(copy.sms!.from ?? "")}&DateSent%3E=${since.slice(0, 10)}&PageSize=100`, { headers: { Authorization: signedIn(key), "User-Agent": WATCH_UA } }, 20);
  return { status: r.status, messages: jsonOf(r)?.messages };
}
