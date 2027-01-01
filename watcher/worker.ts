// Tyrebiter watched from Cloudflare, every minute: somewhere that's neither Google, Fastly nor GitHub (src/lib/watchMinute.ts has what it does,
// and why there are two). One object of Cloudflare's keeps how things stand, so two looks are never at odds. infra/README.md, step 31, puts it up.
//
// Its settings: SITE (the site's address), REPO (this repository, for the issue's link), CITIES ("yes" with a backup city), and the secrets
// WATCH_SECRET (the site's own, Secret Manager's watch-secret), TWILIO_KEY_SID and TWILIO_KEY_SECRET (a key that can only send and list messages).
import { DurableObject } from 'cloudflare:workers';
import { canText, meetGitHub, minute, readMinute, setupProblem, testText, type MinuteSetup } from '../src/lib/watchMinute.ts';
import type { WatchIo } from '../src/lib/watchRun.ts';
import { handOf } from '../src/lib/watchWords.ts';

interface Env {
  WATCHER: { getByName(name: string): { look(): Promise<void>; meet(given: unknown): Promise<unknown> } };
  SITE?: string; REPO?: string; CITIES?: string;
  WATCH_SECRET?: string; TWILIO_KEY_SID?: string; TWILIO_KEY_SECRET?: string;
}

const io: WatchIo = { fetch: (url, init) => fetch(url, init), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), now: () => new Date() };
/** Four digits, any four as likely as any other: fourteen bits at a time, until they're under ten thousand. */
const code = () => {
  let n = 10_000;
  while (n >= 10_000) n = crypto.getRandomValues(new Uint16Array(1))[0] & 0x3fff;
  return String(n).padStart(4, '0');
};
const setupOf = (env: Env): MinuteSetup => ({
  site: (env.SITE ?? '').trim(), secret: env.WATCH_SECRET ?? '', repo: env.REPO ?? '', cities: env.CITIES === 'yes',
  key: env.TWILIO_KEY_SID && env.TWILIO_KEY_SECRET ? { sid: env.TWILIO_KEY_SID, secret: env.TWILIO_KEY_SECRET } : null,
});

export class Watcher extends DurableObject<Env> {
  // (one look at a time: one that's taken over a minute is still going when the next is due)
  private looking = false;

  async look(): Promise<void> {
    const setup = setupOf(this.env), problem = setupProblem(setup);
    if (problem) return console.error(problem);
    if (this.looking) return;
    this.looking = true;
    try {
      const was = readMinute(await this.ctx.storage.get('minute'));
      const now = await minute(setup, io, was, code(), (line) => console.log(line));
      // (GitHub's may have been by in the meantime: what it said is kept, and what it wrote up isn't written up again)
      const since = readMinute(await this.ctx.storage.get('minute'));
      const done = was.ops.length - since.ops.length, issue = (since.state.round ?? since.state.last)?.issue ?? null;
      const { minute: next } = meetGitHub(now, { hand: handOf(since.state), done, issue, ack: since.ack }, true);
      await this.ctx.storage.put('minute', next);
    } finally {
      this.looking = false;
    }
  }

  async meet(given: unknown): Promise<unknown> {
    const setup = setupOf(this.env), was = readMinute(await this.ctx.storage.get('minute'));
    const { minute: next, answer } = meetGitHub(was, given, canText(setup, was));
    await this.ctx.storage.put('minute', next);
    return (given as { test?: unknown } | null)?.test === true ? { ...answer, test: (await testText(setup, io, next)) ?? '' } : answer;
  }
}

/** Two strings the same, in a time that says nothing about where they differ. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))));
  let off = 0;
  for (let i = 0; i < x.length; i++) off |= x[i] ^ y[i];
  return off === 0;
}

const nothing = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

const worker = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await env.WATCHER.getByName('watcher').look();
  },

  /** GitHub's watcher, with the secret they share; nothing's here for anybody else. */
  async fetch(request: Request, env: Env): Promise<Response> {
    const secret = env.WATCH_SECRET ?? '';
    if (request.method !== 'POST' || secret.length < 32 || !(await same(request.headers.get('Authorization') ?? '', `Bearer ${secret}`))) return nothing();
    const text = await request.text();
    if (text.length > 65_536) return nothing();
    let given: unknown = null;
    try { given = JSON.parse(text); } catch { return nothing(); }
    return Response.json(await env.WATCHER.getByName('watcher').meet(given), { headers: { 'Cache-Control': 'no-store' } });
  },
};
export default worker;
