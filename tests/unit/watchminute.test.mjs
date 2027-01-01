// The outside watcher at Cloudflare (watcher/worker.ts, src/lib/watchMinute.ts; register section 133): it looks every minute and texts within
// about three, GitHub's keeps the record meanwhile, and each carries on from where the other was. Both are run here side by side, for real but
// for the clock and whatever they talk to, and nobody's ever texted the same thing twice. node --experimental-strip-types tests/unit/watchminute.test.mjs
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { WATCH_MINUTE, WATCH_TEXTS, freshState, meet, readHand } from '../../src/lib/watchWords.ts';
import { freshMinute, meetGitHub, readMeeting, readMinute } from '../../src/lib/watchMinute.ts';
import { run } from '../../scripts/watch.mjs';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 600)}` : ''}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// Cloudflare's own module, stood in for: an object of theirs keeps what it's given
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'cloudflare:workers' ? { url: 'cloudflare:workers', shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === 'cloudflare:workers' ? { format: 'module', shortCircuit: true, source: 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }' } : next(url, context)),
});
const { Watcher, default: worker } = await import('../../watcher/worker.ts');

const SECRET = 'w'.repeat(48), T0 = Date.parse('2026-12-22T17:00:00Z'), MIN = 60_000;
const SITE = 'https://tyrebiter.example', WORKER = 'https://tyrebiter-watcher.example.workers.dev';
const at = (min) => new Date(T0 + min * MIN).toISOString();
const pia = { id: 'a1', name: 'Pia Low', mobile: '+61491570201', everyone: true }, ben = { id: 'a2', name: 'Ben Ng', mobile: '+61491570202', everyone: true }, cy = { id: 'a3', name: 'Cy Dean', mobile: '+61491570203', everyone: true };
const copy = () => ({
  at: at(0), alerts: true, texts: true, staff: [pia, ben, cy],
  shifts: [{ id: 1, role: 'primary', staff: 'a1', from: at(-600), to: at(6000) }, { id: 2, role: 'backup', staff: 'a2', from: at(-600), to: at(6000) }],
  sms: { account: 'AC0000', service: null, from: '+61491570180', replies: true },
});

/** The two of them, the site, Twilio and GitHub: everything but the two watchers is stood in for. */
class World {
  now = T0; up = true; github = true; cloudflare = true; net = true; twilio = 201;
  texts = []; inbox = []; issue = null; comments = []; assignees = []; checkIns = []; logs = []; kept = null; errors = [];

  constructor() {
    const store = new Map();
    const env = { SITE, REPO: 'mrmcgann/mrmcgann', WATCH_SECRET: SECRET, TWILIO_KEY_SID: 'SKcloud', TWILIO_KEY_SECRET: 'cloudsecret' };
    const object = new Watcher({ storage: { get: async (k) => structuredClone(store.get(k)), put: async (k, v) => void store.set(k, structuredClone(v)) } }, env);
    this.env = Object.assign(env, { WATCHER: { getByName: () => object } });
    this.store = store;
  }

  fetch(from) {
    return async (url, init = {}) => {
      const u = new URL(url), say = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
      const method = init.method ?? 'GET';
      if (from === 'cloudflare' && !this.net) throw new Error('offline');
      if (u.origin === WORKER) return this.cloudflare ? worker.fetch(new Request(url, init), this.env) : Promise.reject(new Error('refused'));
      if (u.origin === SITE) {
        if (!this.up) throw new Error('refused');
        if (u.pathname === '/api/watcher') { this.checkIns.push({ ...JSON.parse(init.body), t: this.now, auth: init.headers.Authorization }); return say(200, copy()); }
        return u.pathname === '/api/health' ? say(200, { ok: true }) : say(200, 'ok');
      }
      if (u.host === 'api.twilio.com') {
        if (u.pathname === '/') return say(404, '');
        if (method === 'GET') return say(200, { messages: this.inbox });
        const form = new URLSearchParams(init.body);
        if (this.twilio !== 201) return say(this.twilio, { code: 20003 });
        this.texts.push({ min: (this.now - T0) / MIN, from, to: [pia, ben, cy].find((p) => p.mobile === form.get('To')).id, body: form.get('Body'), key: atob(init.headers.Authorization.slice(6)) });
        return say(201, { sid: 'SM1' });
      }
      if (u.host === 'api.github.com') {
        if (!this.github) throw new Error('refused');
        if (u.pathname === '/' || u.pathname === '/rate_limit') return say(200, {});
        if (u.pathname.endsWith('/issues') && method === 'POST') { this.issue = { number: 7, state: 'open', ...JSON.parse(init.body) }; return say(201, { number: 7 }); }
        if (u.pathname.endsWith('/comments')) { if (method === 'POST') { this.comments.push(JSON.parse(init.body).body); return say(201, {}); } return say(200, []); }
        if (/\/issues\/7$/.test(u.pathname)) { if (method === 'PATCH') { Object.assign(this.issue, JSON.parse(init.body)); return say(200, {}); } return say(200, { assignees: this.assignees }); }
        return say(204, '');
      }
      throw new Error(`unexpected ${url}`);
    };
  }

  /** Cloudflare's minute comes round. */
  async minute(min) {
    this.now = T0 + min * MIN;
    const was = [globalThis.fetch, globalThis.Date, console.log, console.error, globalThis.setTimeout], now = () => this.now;
    globalThis.fetch = this.fetch('cloudflare');
    globalThis.Date = class extends was[1] { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } };
    console.log = (l) => this.logs.push(l); console.error = (l) => this.errors.push(l);
    globalThis.setTimeout = (f, ms, ...a) => was[4](f, ms > 1000 ? 0 : ms, ...a);
    try { if (this.cloudflare) await worker.scheduled({}, this.env); } finally { [globalThis.fetch, globalThis.Date, console.log, console.error, globalThis.setTimeout] = was; }
  }

  /** And GitHub runs its own. */
  async hub(min, more = {}) {
    this.now = T0 + min * MIN;
    const RealDate = globalThis.Date, realFetch = globalThis.fetch, now = () => this.now;
    globalThis.fetch = this.fetch('cloudflare'); // (Cloudflare's answers it from where it is)
    globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } };
    const io = {
      fetch: this.fetch('github'), sleep: async () => {}, now: () => new RealDate(this.now), read: () => this.kept, write: (t) => { this.kept = t; }, mask: () => {}, output: () => {}, summary: (l) => this.logs.push(l),
      log: { info: (m) => this.logs.push(m), error: (m) => this.errors.push(m) },
    };
    try {
      return await run({ SITE, WORKER: `${WORKER}/`, WATCH_SECRET: SECRET, TWILIO_KEY_SID: 'SKhub', TWILIO_KEY_SECRET: 'hubsecret', GITHUB_TOKEN: 'ghs_x', GITHUB_REPOSITORY: 'mrmcgann/mrmcgann', GITHUB_RUN_ID: '9', ...more }, io);
    } finally { globalThis.Date = RealDate; globalThis.fetch = realFetch; }
  }

  state() { return readMinute(this.store.get('minute')); }
  who() { return this.texts.map((t) => `${t.min}:${t.from}>${t.to}`).join(' '); }
}

// ---- an ordinary outage, with both of them there
{
  const w = new World();
  await w.minute(0); await w.hub(1); await w.minute(1);
  ok('well: both look and check in, and nobody hears from either', w.texts.length === 0 && w.checkIns.map((c) => c.from).join() === 'cloudflare,github,cloudflare' && w.checkIns.every((c) => c.auth === `Bearer ${SECRET}`), w.checkIns.map((c) => c.from).join());
  ok('well: and GitHub\'s says it found the other', w.checkIns[1].met === true && w.checkIns[0].met === undefined);
  ok('well: what they say has nobody in it', !/Pia|Ben|\+61/.test(JSON.stringify(w.checkIns) + w.logs.join()));
  w.up = false;
  await w.minute(2); await w.minute(3);
  ok('down: not before it has been down for two minutes', w.texts.length === 0);
  await w.minute(4);
  const first = w.texts[0], code = first?.body.match(/Reply (\d{4}) if you're on it/)?.[1];
  ok("down: whoever's on call is texted two minutes on, from Cloudflare with a key of its own", w.who() === '4:cloudflare>a1' && first.key === 'SKcloud:cloudsecret' && /^\d{4}$/.test(code ?? ''), w.who());
  ok('down: there is no issue yet, so the link is to all of them', first.body.endsWith('https://github.com/mrmcgann/mrmcgann/issues'));
  await w.hub(6);
  ok('down: GitHub\'s texts nobody: it opens the issue, locks it and writes up what was done', w.texts.length === 1 && w.issue?.title === "Tyrebiter can't be reached (seen from outside)" && w.comments.length === 1 && w.comments[0].endsWith('Texted the person on call.'), w.comments.join(' | '));
  ok('down: and tells Cloudflare\'s which issue it is, with nothing left to write up', w.state().state.round.issue === 7 && w.state().ops.length === 0);
  for (let m = 5; m <= 14; m++) await w.minute(m);
  ok('down: ten minutes on, the backup, with the issue now', w.who() === '4:cloudflare>a1 14:cloudflare>a2' && w.texts[1].body.includes(`reply ${code} if you're on it`) && w.texts[1].body.endsWith('/issues/7'), w.who());
  // said on GitHub: it hears the next time GitHub's runs, and everybody texted is told
  w.assignees = [{ login: 'rory-m' }];
  await w.hub(16); await w.minute(17);
  ok("on it, on GitHub: everybody who was texted hears, once, from Cloudflare", w.who() === '4:cloudflare>a1 14:cloudflare>a2 17:cloudflare>a1 17:cloudflare>a2' && w.texts[2].body.startsWith("Someone's on it: rory-m said so on GitHub"), w.who());
  for (let m = 18; m < 50; m++) await w.minute(m);
  await w.hub(40);
  ok('on it: nothing more, however long it goes on', w.texts.length === 4);
  w.up = true;
  await w.minute(50); await w.hub(52);
  ok('back: everybody texted hears, and the issue is closed with the story on it', w.texts.slice(4).map((t) => `${t.to}${t.body.slice(0, 8)}`).join() === 'a1Back up:,a2Back up:' && w.issue.state === 'closed' && w.comments.at(-1).includes('Back up: Tyrebiter can be reached again'), w.comments.join(' | '));
  ok('back: the record says all of it, in order', w.comments.length === 4 && /Texted the backup/.test(w.comments[1]) && /rory-m is on it/.test(w.comments[2]), w.comments.join(' | '));
  // down again within half an hour: the same person hears, and the same issue's opened again
  w.up = false;
  for (let m = 60; m <= 62; m++) await w.minute(m);
  await w.hub(63);
  ok('down again soon after: the same round, the same issue', w.texts.at(-1).body.startsWith('Down again: Tyrebiter has gone down again') && w.issue.state === 'open' && w.texts.length === 7, w.who());
}

// ---- replying to the text
{
  const w = new World();
  await w.minute(0); w.up = false;
  for (let m = 1; m <= 3; m++) await w.minute(m);
  const code = w.texts[0].body.match(/Reply (\d{4})/)[1];
  w.inbox = [{ from: pia.mobile, body: `${code} on my way`, direction: 'inbound', date_sent: new Date(T0 + 3.5 * MIN).toUTCString() }];
  await w.minute(4);
  ok('a reply: read within the minute, and the texts stop', w.texts.length === 2 && w.texts[1].body.startsWith("Someone's on it: Pia Low replied to the text") && w.state().state.round.ack.id === 'a1', w.who());
  for (let m = 5; m < 40; m++) await w.minute(m);
  await w.hub(20);
  ok("a reply: GitHub's writes that up without saying who, and texts nobody", w.texts.length === 2 && w.comments.some((c) => c.includes('Someone on the team replied to the text')) && !w.comments.join().includes('Pia'));
}

// ---- Cloudflare's stops part way through: GitHub's carries on from there
{
  const w = new World();
  await w.minute(0); await w.hub(1); w.up = false;
  for (let m = 2; m <= 6; m++) await w.minute(m);
  await w.hub(7);
  w.cloudflare = false;
  await w.hub(12);
  ok("Cloudflare's gone: nobody's told twice", w.who() === '4:cloudflare>a1', w.who());
  await w.hub(17);
  ok("Cloudflare's gone: GitHub's goes on to the backup when that's due, with the same code", w.who() === '4:cloudflare>a1 17:github>a2' && w.texts[1].body.includes(w.texts[0].body.match(/Reply (\d{4})/)[1]) && w.texts[1].key === 'SKhub:hubsecret', w.who());
  ok("Cloudflare's gone: and it says so", w.errors.some((l) => l.includes("Cloudflare's watcher didn't answer")));
  // and it comes back: told how far GitHub's got, it goes on from there
  w.cloudflare = true;
  await w.hub(22);
  for (let m = 23; m <= 27; m++) await w.minute(m);
  ok("Cloudflare's is back: everyone is texted when that's due, once", w.who() === '4:cloudflare>a1 17:github>a2 27:cloudflare>a1 27:cloudflare>a2 27:cloudflare>a3' && w.texts[2].body.includes("so it's gone to everyone on the team"), w.who());
  w.up = true;
  await w.minute(30);
  ok('back: all three hear', w.texts.slice(5).map((t) => t.to).join() === 'a1,a2,a3' && w.texts.slice(5).every((t) => t.body.startsWith('Back up:')));
}

// ---- when it's only the watcher that's cut off, or it can't text
{
  const w = new World();
  await w.minute(0); await w.hub(0);
  w.net = false;
  for (let m = 1; m <= 20; m++) await w.minute(m);
  ok("cut off: what it can't see isn't down, and nobody's texted", w.texts.length === 0 && w.state().at === at(0) && w.logs.some((l) => l.includes("doesn't count")));
  w.up = false;
  await w.hub(21); await w.hub(26);
  ok("cut off: it hasn't looked for a while, so GitHub's does it", w.who() === '26:github>a1' && w.errors.some((l) => l.includes("hasn't looked for a while")), w.who());
  const x = new World();
  delete x.env.TWILIO_KEY_SID;
  await x.minute(0); await x.hub(1); x.up = false;
  for (let m = 2; m <= 7; m++) await x.minute(m);
  await x.hub(6); await x.hub(11);
  ok("no key: GitHub's texts instead", x.texts.every((t) => t.from === 'github') && x.texts.length === 1 && x.errors.some((l) => l.includes("can't text anyone just now")), x.who());
  const y = new World();
  await y.minute(0); await y.hub(0); y.up = false; y.twilio = 401;
  for (let m = 1; m <= 5; m++) await y.minute(m);
  ok("Twilio says no: it's in the log and on the issue once, without who, and nobody's said to have been texted", y.logs.filter((l) => l.startsWith("Couldn't text the person on call: Twilio said 401")).length === 3
    && y.state().ops.map((o) => o.op).join() === 'open,comment' && y.state().ops[1].body.includes("Couldn't text the person on call") && !JSON.stringify(y.state().ops).includes('Pia'), JSON.stringify(y.state().ops));
  // (Cloudflare's key's been taken away, say: GitHub's has one of its own)
  y.twilio = 201; y.env.TWILIO_KEY_SID = '';
  await y.hub(6);
  ok("Twilio says no to Cloudflare's: GitHub's texts them instead", y.who() === '6:github>a1' && y.issue?.number === 7, y.who());
  const z = new World();
  await z.minute(0); z.up = false; z.twilio = 500;
  for (let m = 1; m <= 4; m++) await z.minute(m);
  z.twilio = 201;
  await z.minute(5); await z.minute(6);
  ok('Twilio comes back: whoever\'s on call is texted at the next look', z.who() === '5:cloudflare>a1' && z.state().stuck === false, z.who());
}

// ---- who can ask it anything
{
  const w = new World();
  const ask = (init) => worker.fetch(new Request(WORKER, init), w.env).then((r) => r.status);
  ok('nobody else: not found without the secret, by another way, or with nonsense', (await ask({ method: 'GET' })) === 404 && (await ask({ method: 'POST', body: '{}' })) === 404
    && (await ask({ method: 'POST', body: '{}', headers: { Authorization: 'Bearer nope' } })) === 404 && (await ask({ method: 'POST', body: '{', headers: { Authorization: `Bearer ${SECRET}` } })) === 404
    && (await ask({ method: 'POST', body: '{}', headers: { Authorization: `Bearer ${SECRET}` } })) === 200);
  ok('nobody else: and with no secret set, nobody at all', (await worker.fetch(new Request(WORKER, { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' } }), { ...w.env, WATCH_SECRET: '' })).status === 404);
  await w.minute(0);
  const said = await (await worker.fetch(new Request(WORKER, { method: 'POST', body: '{"v":1}', headers: { Authorization: `Bearer ${SECRET}` } }), w.env)).json();
  ok('what it says back has nobody in it', JSON.stringify(said) === JSON.stringify({ v: 1, at: at(0), can: true, hand: { downSince: null, round: null, last: null }, ops: [] }), JSON.stringify(said));
  // a test text, asked for by hand: one from each
  await w.hub(1, { TEST: 'true' });
  ok('a test: one from each, each saying which it is', w.texts.map((t) => t.body).sort().join() === [WATCH_TEXTS.test('cloudflare'), WATCH_TEXTS.test('github')].sort().join() && w.logs.includes("Cloudflare's watcher sent one of its own."), w.who());
}

// ---- meeting, on its own
{
  const round = (since, more = {}) => ({ since: at(since), what: 'unreachable', level: 1, repeats: 0, pagedAt: at(since), again: false, texted: [{ id: 'a1', level: 1, at: at(since) }], ack: null, issue: null, code: '4821', nudged: [], ...more });
  const hand = (r, last = null, downSince = null) => ({ downSince, round: r, last });
  const both = meet(hand(round(5, { code: '1111' })), hand(round(2, { issue: 7, pagedAt: at(3) })));
  ok('meeting: a round each becomes one, from when it was first seen, with its issue and everybody texted', both.round.since === at(2) && both.round.issue === 7 && both.round.code === '1111' && both.round.texted.length === 1, JSON.stringify(both));
  ok("meeting: one that's over stays over", meet(hand(null, { ...round(2), to: at(9) }), hand(round(2))).round === null && meet(hand(round(2)), hand(null, { ...round(2), to: at(9) })).round === null);
  ok("meeting: whoever's on it is on it, whichever of them heard", meet(hand(round(5)), hand(round(2, { pagedAt: at(3), ack: { by: 'rory-m', at: at(4), how: 'github', id: null } }))).round.ack.by === 'rory-m');
  ok('meeting: anything that makes no sense is nothing', readHand('x') === null && readHand([]) === null && readHand({ round: 3 }).round === null && readMeeting({ v: 2 }, T0) === null && readMeeting(null, T0) === null);
  const was = { ...freshMinute(), state: { ...freshState(), round: round(1) }, ops: [{ op: 'open', title: 'x', body: 'y' }, { op: 'comment', body: 'z' }], at: at(2) };
  const after = meetGitHub(was, { done: 1, issue: 9, ack: { by: 'rory-m', at: at(3) } }, true);
  ok('meeting: what was written up goes, the issue is kept, and who said so is heard at the next look', after.minute.ops.length === 1 && after.minute.state.round.issue === 9 && after.minute.ack.by === 'rory-m' && after.answer.ops.length === 1);
  ok('meeting: a name that could not be one of GitHub\'s is nobody', meetGitHub(was, { ack: { by: '<b>', at: at(3) } }, true).minute.ack === null);
  ok('meeting: it counts as looking for five minutes', readMeeting({ v: 1, at: at(0), can: true, hand: {}, ops: [] }, T0 + WATCH_MINUTE.fresh * MIN).watching && !readMeeting({ v: 1, at: at(0), can: true, hand: {}, ops: [] }, T0 + WATCH_MINUTE.fresh * MIN + 1).watching
    && !readMeeting({ v: 1, at: at(0), can: false, hand: {}, ops: [] }, T0).watching && !readMeeting({ v: 1, at: null, can: true, hand: {}, ops: [] }, T0).watching);
  ok('limits: three looks in a row, however late each of them is, and sooner than GitHub\'s', WATCH_MINUTE.every === 1 && WATCH_MINUTE.confirm > 1.2 && WATCH_MINUTE.confirm < 1.8 && WATCH_MINUTE.fresh < WATCH_MINUTE.silent && WATCH_MINUTE.tries * WATCH_MINUTE.timeout + WATCH_MINUTE.gap < 60);
}

// ---- how it's put up
{
  const settings = JSON.parse(read('watcher/wrangler.json')), source = read('watcher/worker.ts'), up = read('.github/workflows/watcher.yml'), watch = read('.github/workflows/watch.yml');
  ok('put up: every minute, one object keeping how things stand, and nothing else', settings.triggers.crons.join() === '* * * * *' && settings.durable_objects.bindings[0].class_name === 'Watcher' && settings.migrations[0].new_sqlite_classes.join() === 'Watcher' && settings.main === 'worker.ts' && settings.preview_urls === false);
  ok('put up: no address, name or secret is written down here', !/https:\/\/(?!…)[a-z]/.test(JSON.stringify(settings)) && !settings.vars && !settings.account_id);
  ok('put up: every setting it reads is one it is given', [...source.matchAll(/env\.([A-Z_]+)/g)].map((m) => m[1]).filter((k) => k !== 'WATCHER').every((k) => up.includes(k)), [...new Set([...source.matchAll(/env\.([A-Z_]+)/g)].map((m) => m[1]))].join());
  ok('put up: only once there is an account, by one version of their tool', up.includes("if: vars.CLOUDFLARE_ACCOUNT_ID != ''") && /\.\/watcher\/node_modules\/\.bin\/wrangler deploy/.test(up) && /^\d+\.\d+\.\d+$/.test(JSON.parse(read('watcher/package.json')).devDependencies.wrangler) && /permissions:\n {2}contents: read\n/.test(up));
  ok("put up: GitHub's watcher is told where it is, and checks out what it needs", watch.includes('WORKER: ${{ vars.WATCH_WORKER }}'));
}

console.log(`watchminute: ${pass} passed, ${fails.length} failed`);
if (fails.length) { for (const f of fails) console.error(`  ✗ ${f}`); process.exit(1); }
