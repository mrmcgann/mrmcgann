// Updates rehearsed here before any of them is real: the real API, live prices and website, the real updater and database job, a stand-in
// for Google that runs them (cloud.mjs), a stand-in for the edge in front, and people on it all the while (crowd.mjs). Good versions, and
// bad ones of every kind. README.md says how to set it up, and what it found.
//
//   node --experimental-strip-types --no-warnings tests/updates/rehearse.mjs [good fails slower …] [--real] [--loud] [--keep]
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pg from 'pg';
import { LOT0, ROOT } from '../load/lib.mjs';
import { run as ship } from '../../scripts/ship.mjs';
import { Cloud } from './cloud.mjs';
import { Crowd } from './crowd.mjs';
import { between, free, mine } from './tidy.mjs';

const args = process.argv.slice(2);
const LOUD = args.includes('--loud'), KEEP = args.includes('--keep');
const REAL = args.includes('--real'); // as slowly as a real one: an hour and a half and more, each
const wanted = args.filter((a) => !a.startsWith('--'));
const WORK = process.env.UPDATES_WORK || `${ROOT}/web/dist/updates`; // (beside what's built, which git and the checks leave alone)
const PG = { host: process.env.PGHOST || '/tmp', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres' };
const FULL = process.env.UPDATES_DB || 'tyrebiter_updates'; // made once (README.md); each rehearsal has a copy of it
const DB = `${FULL}_now`;
const DLL = process.env.UPDATES_API || `${ROOT}/api/src/Tyrebiter.Api/bin/Debug/net10.0/Tyrebiter.Api.dll`;
const FAULTS = process.env.UPDATES_FAULTS || `${WORK}/faults/Faults.dll`;
const EDGE = 8091, FILES = 8092;
const SECRET = 'k'.repeat(48), CRON = 'look-at-the-clock-here', EDGE_SECRET = 'the-edge-here';
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40), NEXT = 'c'.repeat(40);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const t0 = Date.now();
const say = (s) => console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(5)} s  ${s}`);

// ---- what each version is

/** A second version of the website, its files under names of their own, made from the first in a moment. */
function another(from, to) {
  if (fs.existsSync(to)) return;
  fs.cpSync(from, to, { recursive: true });
  const names = fs.readdirSync(`${to}/browser`).filter((f) => /-[\w-]{8}\.(?:js|css)$/.test(f));
  const turned = new Map(names.map((n) => [n, n.replace(/-([\w-]{8})\.(js|css)$/, (_, h, e) => `-${[...h].reverse().join('').replace(/^-/, 'Z')}.${e}`)]));
  const all = new RegExp(names.map((n) => n.replace(/[\\^$.*+?()[\]{}|-]/g, '\\$&')).join('|'), 'g');
  for (const f of fs.readdirSync(to, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !/\.(?:m?js|css|html|json)$/.test(f.name)) continue;
    const file = path.join(f.parentPath, f.name), text = fs.readFileSync(file, 'utf8'), changed = text.replace(all, (n) => turned.get(n));
    if (changed !== text) fs.writeFileSync(file, changed);
  }
  for (const [was, is] of turned) fs.renameSync(`${to}/browser/${was}`, `${to}/browser/${is}`);
}

const site = (v) => ({ web: ['node', `${WORK}/site-${v}/server/server.mjs`] });
const faulty = (faults, more = {}) => ({ FAULTS: faults, DOTNET_STARTUP_HOOKS: FAULTS, ...more });
const migration = (name) => ({ DOTNET_STARTUP_HOOKS: FAULTS, FAULT_MIGRATION: `${ROOT}/tests/updates/migrations/${name}.sql` });

// ---- everything up

class Stage {
  static async make(images) {
    await free(EDGE, FILES, ...between(5300, 5431)); // (this machine's own Postgres is at 5432)
    const s = new Stage();
    s.log = [];
    const db = { ...PG, database: 'postgres' };
    const c = new pg.Client(db); await c.connect();
    await c.query(`drop database if exists ${DB} with (force)`);
    await c.query(`create database ${DB} template ${FULL}`);
    await c.end();
    s.db = new pg.Client({ ...PG, database: DB }); await s.db.connect();
    const address_ = (user) => `Host=${PG.host};Port=${PG.port};Username=${user};Database=${DB}`;
    const google = { Update__Project: 'rehearsal', Update__Region: 'here', Update__RunUrl: 'http://127.0.0.1:5300/v2', Update__MonitoringUrl: 'http://127.0.0.1:5300/v3', Update__Token: 'a-pass' };
    const dotnet = { ASPNETCORE_ENVIRONMENT: 'Development', Logging__LogLevel__Default: 'Warning', Edge__Secret: EDGE_SECRET, DOTNET_gcServer: '0', DOTNET_TieredPGO: '0', ConnectionStrings__Database: address_('tyrebiter_api') };
    const api = { ...dotnet, ...google, Site__TestMode: 'true', Site__SiteUrl: `http://127.0.0.1:${EDGE}`, Auth__JwtSecret: SECRET, Cron__Secret: CRON };
    s.cloud = new Cloud({
      services: {
        api: { image: 'api:old', command: ['dotnet', DLL, '--urls', 'http://127.0.0.1:$PORT'], cwd: path.dirname(DLL), ready: '/healthz/ready', env: api },
        live: { image: 'api:old', command: ['dotnet', DLL, '--urls', 'http://127.0.0.1:$PORT'], cwd: path.dirname(DLL), ready: '/healthz', env: { ...dotnet, Server__Only: 'live' } },
        web: { image: 'web:old', command: ['node'], ready: '/healthz', env: { API_ORIGIN: 'http://127.0.0.1:5301', PUBLIC_ORIGIN: `http://127.0.0.1:${EDGE}`, EDGE_SECRET, FILES_BASE: `http://127.0.0.1:${FILES}`, WEB_PROCESSES: '1' } },
      },
      jobs: {
        database: { image: 'api:old', command: ['dotnet', DLL], args: ['migrate'], cwd: path.dirname(DLL), env: { ConnectionStrings__Database: address_(PG.user) } },
        update: {
          image: 'api:old', command: ['dotnet', DLL], args: ['update', 'go'], cwd: path.dirname(DLL),
          env: {
            ...google, ConnectionStrings__Database: address_('tyrebiter_api'), Edge__Secret: EDGE_SECRET, Update__SiteUrl: `http://127.0.0.1:${EDGE}`,
            // (an hour and a half, in a few minutes)
            ...(REAL ? {} : {
              Update__Pace__Settle: '4', Update__Pace__Look: '2', Update__Pace__Least: '12', Update__Pace__Asked: '10', Update__Pace__Most: '25', Update__Pace__AfterDatabase: '8', Update__Pace__Watch: '14', Update__Pace__Counted: '6',
              Update__Pace__Poll: '200', Update__Pace__Lost: '20',
            }),
          },
        },
      },
      images: {
        'api:old': { env: { RELEASE: OLD } }, 'web:old': { env: { RELEASE: OLD }, command: site('old') },
        'api:new': { env: { RELEASE: NEW } }, 'web:new': { env: { RELEASE: NEW }, command: site('new') },
        ...images,
      },
      log: (l) => { s.log.push([Date.now(), l]); if (LOUD) say(l); },
    });
    s.cloud.loud = args.includes('--louder');
    // every version's files, where they're kept for good
    s.files = `${WORK}/files`;
    s.bucket = http.createServer((req, res) => {
      const f = path.join(s.files, path.normalize(req.url));
      if (!f.startsWith(s.files) || !fs.existsSync(f)) { res.writeHead(403); return res.end('<Error><Code>AccessDenied</Code></Error>'); }
      res.writeHead(200, { 'content-type': 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
    });
    await new Promise((ok) => s.bucket.listen(FILES, '127.0.0.1', ok));
    await s.cloud.start();
    s.edge = mine(spawn('node', [`${ROOT}/tests/breaks/edge.mjs`], { env: { ...process.env, EDGE, API: '127.0.0.1:5301', LIVE: '127.0.0.1:5302', WEB: '127.0.0.1:5303', EDGE_SECRET }, stdio: 'ignore' }));
    for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${EDGE}/api/home`).then((r) => r.ok, () => false)); i++) await sleep(200);
    // the clock, more often than it comes round
    s.clock = setInterval(() => void fetch('http://127.0.0.1:5301/api/cron/process', { method: 'POST', headers: { Authorization: `Bearer ${CRON}` } }).catch(() => {}), 10_000);
    // any hour's a good one here
    await s.db.query(`insert into settings (key, value) values ('updates', '{"rehearsal": true}') on conflict (key) do nothing`);
    s.lots = (await s.db.query(`select id from lots where status = 'live' and id > $1 order by id`, [LOT0])).rows.map((r) => Number(r.id));
    // members are numbered: the businesses first, then the others who can bid
    const [stores, buyers] = [Number(await s.one('select count(*) from stores')), Number(await s.one('select count(*) from profiles where authenticated_at is not null'))];
    s.buyers = [stores + 1, buyers - stores - 60];
    s.auctions = (await s.db.query(`select id from lots where status = 'live' and method = 'auction' and id > $1 and ends_at > now() + interval '${REAL ? 4 : 1} hours' order by id limit 60`, [LOT0])).rows.map((r) => Number(r.id));
    return s;
  }

  async down() {
    clearInterval(this.clock);
    this.edge?.kill();
    this.bucket?.close();
    await this.cloud.stop();
    await this.db.end();
  }

  one(sql, a = []) { return this.db.query(sql, a).then((r) => Object.values(r.rows[0] ?? {})[0]); }

  /** Handed over the way GitHub does it (scripts/ship.mjs): the website's files first, then the updater. */
  async ship(what = 'update', { files = true, api = 'api:new', web = 'web:new', ...more } = {}) {
    if (what === 'update' && files) this.keep('new');
    const told = [];
    // (its images are known by what's in them: here, by a name each)
    const digest = (name) => { const d = `${name}@sha256:${Buffer.from(name).toString('hex').padEnd(64, '0').slice(0, 64)}`; this.cloud.images[d] ??= this.cloud.images[name]; return d; };
    const code = await ship({ RUN_URL: 'http://127.0.0.1:5300/v2', PROJECT: 'rehearsal', REGION: 'here', TOKEN: 'a-pass', RELEASE: NEW, API_IMAGE: digest(api), WEB_IMAGE: digest(web), BY: 'the rehearsal', CHANGES: 'A quicker search\nBigger photos', URGENT: 'true', POLL_MS: '1000', ...more },
      [what], { say: (l) => { told.push(l); this.log.push([Date.now(), `GitHub: ${l}`]); if (LOUD) say(`GitHub: ${l}`); }, fetch: (a, h) => fetch(a, h), sleep: (ms) => sleep(Math.min(ms, 1000)) });
    return { code, told };
  }

  keep(version) { fs.cpSync(`${WORK}/site-${version}/browser`, this.files, { recursive: true, filter: (f) => fs.statSync(f).isDirectory() || /-[\w-]{8}\.(?:js|css|woff2?)$/.test(f) }); }

  /** Until the last update is over (or something else is so), or it's been too long. */
  async until(is, seconds) {
    const end = Date.now() + seconds * 1000 * (REAL ? 60 : 1);
    while (Date.now() < end) { if (await is()) return true; await sleep(250); }
    return false;
  }

  update() { return this.db.query('select * from updates order by id desc limit 1').then((r) => r.rows[0]); }
  events(id) { return this.db.query('select kind, service, words from update_events where update_id = $1 order by id', [id]).then((r) => r.rows); }
  over(seconds = 200) { return this.until(async () => ['done', 'undone', 'stopped'].includes((await this.update())?.status), seconds); }
  /** Everyone's on that version of everything. */
  allOn(version) { return ['api', 'live', 'web'].every((n) => { const on = this.cloud.on(n), k = Object.keys(on); return k.length === 1 && this.cloud.images[k[0]].env.RELEASE === version; }); }
}

// ---- what's tried

const REHEARSALS = {
  good: {
    title: 'A good version, with a change to the database',
    images: { 'api:new': { env: { RELEASE: NEW, ...migration('20991231000001_good') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'done', on: NEW, wrong: 0 },
  },
  fails: {
    title: "One whose API can't answer 1 in 10",
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('fail=0.1') } } },
    async go(s) { await s.ship(); await s.over(); },
    // (it may be caught before anybody's sent to it)
    wants: { status: ['undone', 'stopped'], on: OLD, wrong: 25 },
  },
  later: {
    title: "One that's fine until it's been up a while, then can't answer 1 in 4",
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('fail=0.25,after=75') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'undone', on: OLD, wrong: 120 },
  },
  slower: {
    title: 'One whose API takes 0.7 seconds longer over everything',
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('slow=700') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: ['undone', 'stopped'], on: OLD, wrong: 0 },
  },
  crashes: {
    title: "One whose API stops by itself while people are on it",
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('crash=16') } } },
    async go(s) { await s.ship(); await s.over(); },
    // (by what goes with each server that stops, which only Google can count, or by the servers that have gone: whichever's seen first)
    wants: { status: ['undone', 'stopped'], on: OLD, wrong: 60, why: /as Google counts it|stopping by itself/, stops: true },
  },
  newfault: {
    title: 'One where something new goes wrong behind answers that look fine',
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('fault=1') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'undone', on: OLD, wrong: 0, why: /Something new went wrong/ },
  },
  nostart: {
    title: "One whose API won't start",
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('nostart') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'stopped', on: OLD, wrong: 0, why: /wouldn't start, so nobody was sent to it/ },
  },
  drops: {
    title: 'One that leaves out something pages and apps go by',
    images: { 'api:new': { env: { RELEASE: NEW, ...faulty('drop=start_price') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'stopped', on: OLD, wrong: 0, why: /doesn't say .*start_price/ },
  },
  badchange: {
    title: "One whose change to the database can't be made",
    images: { 'api:new': { env: { RELEASE: NEW, ...migration('20991231000002_bad') } } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'stopped', on: OLD, wrong: 0, why: /database couldn't be brought up to date.*no_such_table/ },
  },
  held: {
    title: 'A change to a busy table while somebody else has hold of it',
    images: { 'api:new': { env: { RELEASE: NEW, ...migration('20991231000003_busy') } } },
    async go(s) {
      // (a report somebody's running, say: it reads every listing, and takes its time)
      const c = new pg.Client({ ...PG, database: DB }); await c.connect();
      await c.query('begin'); await c.query('select count(*) from lots');
      setTimeout(() => void c.query('commit').then(() => c.end()), 20_000);
      await s.ship(); await s.over();
    },
    wants: { status: 'done', on: NEW, wrong: 0, bid: 2_500 },
  },
  pages: {
    title: "One whose website can't draw 1 page in 5",
    images: { 'web:new': { env: { RELEASE: NEW, FAULTS: 'fail=0.2', NODE_OPTIONS: `--import=${ROOT}/tests/updates/faults/website.mjs` }, command: site('new') } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'undone', on: OLD, wrong: 25 },
  },
  pageslater: {
    title: "One whose website's fine until it's been up a while, then can't draw 1 page in 3",
    images: { 'web:new': { env: { RELEASE: NEW, FAULTS: 'fail=0.33,after=40', NODE_OPTIONS: `--import=${ROOT}/tests/updates/faults/website.mjs` }, command: site('new') } },
    async go(s) { await s.ship(); await s.over(); },
    wants: { status: 'undone', on: OLD, wrong: 60, why: /The website/ },
  },
  files: {
    title: "One whose website's scripts were never put up",
    async go(s) { fs.rmSync(s.files, { recursive: true, force: true }); s.keep('old'); await s.ship('update', { files: false }); await s.over(); },
    wants: { status: 'undone', on: OLD, wrong: 0, why: /where browsers will look for it/ },
  },
  killed: {
    title: 'A good one, whose updater is stopped half way',
    async go(s) {
      await s.ship();
      await s.until(async () => (await s.update())?.share === 25, 90);
      const e = [...s.cloud.executions.values()].findLast((x) => x.name.includes('/jobs/update/') && !x.completionTime);
      s.log.push([Date.now(), 'the updater is stopped dead']);
      e.child.kill('SIGKILL');
      // (it says it's there every few seconds: gone quiet for a minute and a half, the clock sends another)
      await s.db.query(`update updates set seen_at = now() - interval '2 minutes', nudged_at = null where status = 'going'`);
      await s.over(260);
    },
    wants: { status: 'done', on: NEW, wrong: 0, said: /this carries on from there/ },
  },
  undo: {
    title: 'Put back by hand, from GitHub, half way up',
    async go(s) { await s.ship(); await s.until(async () => (await s.update())?.share === 50, 120); await s.ship('undo', { WHY: 'The photos are missing' }); await s.over(); },
    wants: { status: 'undone', on: OLD, wrong: 0, why: /The photos are missing/ },
  },
  after: {
    title: 'Put back by hand a while after it was done',
    async go(s) {
      await s.ship(); await s.over();
      // (by now the version before has been told to stop: it's started again before anyone's sent to it)
      await s.until(() => ['api', 'live', 'web'].every((n) => [...s.cloud.services[n].revisions.values()][0].state === 'gone'), 30);
      await s.ship('undo', { WHY: 'Bids are failing' });
    },
    wants: { status: 'undone', on: OLD, wrong: 0, why: /Bids are failing/ },
  },
  google: {
    title: "A good one, while Google's own controls can't be reached for a while",
    async go(s) {
      const up = s.ship();
      await s.until(async () => (await s.update())?.share === 5, 90);
      s.cloud.away = true; s.log.push([Date.now(), "Google's controls can't be reached"]);
      setTimeout(() => { s.cloud.away = false; s.log.push([Date.now(), 'and can be again']); }, 12_000);
      await up; await s.over();
    },
    wants: { status: 'done', on: NEW, wrong: 0 },
  },
  settings: {
    title: 'The same version with a setting changed',
    async go(s) {
      await s.ship('update', { RELEASE: NEXT, api: 'api:settled', web: 'web:settled' });
      await s.over();
      // Terraform gives a service a new setting: Google makes a version of it that nobody's on
      const api = s.cloud.services.api;
      s.before = Object.keys(s.cloud.on('api'))[0];
      const template = structuredClone(api.doc.template);
      template.containers[0].env = [{ name: 'Cache__Megabytes', value: '256' }];
      await s.cloud.change(api, { template }, ['template']);
      const first = (await s.update()).id;
      await s.ship('settings');
      await s.until(async () => { const u = await s.update(); return u.id !== first && ['done', 'undone', 'stopped'].includes(u.status); }, 200);
    },
    images: { 'api:settled': { env: { RELEASE: NEXT } }, 'web:settled': { env: { RELEASE: NEXT }, command: site('new') } },
    wants: { status: 'done', on: NEXT, wrong: 0, more: (s) => { const api = s.cloud.services.api, on = api.revisions.get(api.applied[0].revision); return on.template.containers[0].env?.[0]?.value === '256' ? null : "the setting isn't on"; } },
  },
};

// ---- and how each went

async function rehearse(name) {
  const r = REHEARSALS[name];
  console.log('');
  say(`${name}: ${r.title}`);
  const s = await Stage.make(r.images ?? {});
  const wrong = [];
  let how;
  try {
    s.keep('old');
    const home = await (await fetch(`http://127.0.0.1:${EDGE}/`, { headers: { Accept: 'text/html' } })).text();
    if (!home.includes(`data-release="${OLD.slice(0, 7)}"`)) throw new Error("the version before isn't up");
    const crowd = new Crowd({ at: `http://127.0.0.1:${EDGE}`, lots: s.lots, auctions: s.auctions, buyers: s.buyers, secret: SECRET });
    const chunks = fs.readdirSync(`${WORK}/site-old/browser`).filter((f) => /^chunk-/.test(f));
    crowd.start(chunks);
    await sleep(8_000);
    const from = Date.now();
    await r.go(s);
    const took = Date.now() - from;
    await sleep(6_000); // (and everyone's where they should be)
    const u = await s.update(), events = u ? await s.events(u.id) : [];
    const settled = Date.now();
    await sleep(3_000);
    await crowd.stop();
    how = { ...crowd.said(from), took: Math.round(took / 1000), status: u?.status, why: u?.why, events };
    const { wants } = r;
    if (![wants.status].flat().includes(u?.status)) wrong.push(`it's ${u?.status}, not ${[wants.status].flat().join(' or ')}`);
    if (!s.allOn(wants.on)) wrong.push(`everyone isn't on the version they should be: ${JSON.stringify(['api', 'live', 'web'].map((n) => s.cloud.on(n)))}`);
    if (how.wrong > wants.wrong) wrong.push(`${how.wrong} of ${how.asked} went wrong for people, more than ${wants.wrong}`);
    const still = crowd.said(settled);
    if (still.wrong) wrong.push(`${still.wrong} went wrong after it was over: ${Object.keys(still.kinds).join('; ')}`);
    if (wants.why && !wants.why.test(u?.why ?? '')) wrong.push(`why: "${u?.why}"`);
    if (wants.said && !events.some((e) => wants.said.test(e.words))) wrong.push(`it never said ${wants.said}`);
    if (wants.bid && how.bids[2] > wants.bid) wrong.push(`a bid took ${how.bids[2]} ms`);
    if (wants.more) { const m = wants.more(s); if (m) wrong.push(m); }
    // (each says it's here every five seconds, and says so when it's told to stop)
    const quiet = Number(await s.one(`select count(*) from version_servers where told_at is null and seen_at < now() - interval '8 seconds'`));
    if (quiet && !wants.stops) wrong.push(`${quiet} servers went without saying they'd been told to, so they'd be taken to have stopped by themselves`);
    if (s.cloud.late) wrong.push(`${s.cloud.late} servers had to be stopped: they were still going ten seconds after they were told`);
    // what each person was told they'd bid is there
    for (const [id, price] of crowd.bids) { const now = Number(await s.one('select current_bid from lots where id = $1', [id])); if (now < price) wrong.push(`listing ${id}: somebody was told $${price}, and it's at $${now}`); }
    // and nothing of it is left lying about
    for (const n of ['api', 'live', 'web']) {
      const tags = s.cloud.services[n].applied.filter((t) => t.tag || t.percent === 0);
      if (tags.length) wrong.push(`${n} still has ${tags.map((t) => t.tag ?? t.revision).join(', ')} beside it`);
    }
  } catch (e) {
    wrong.push(e.stack);
  }
  if (wrong.length || LOUD) for (const e of how?.events ?? []) console.log(`           ${e.kind}: ${e.words}`);
  if (wrong.length && !LOUD) for (const [t, l] of s.log.slice(-60)) console.log(`           ${Math.round((t - t0) / 1000)}: ${l}`);
  if (KEEP && wrong.length) { say(`Left up to look at: http://127.0.0.1:${EDGE} (Ctrl+C stops it)`); await new Promise(() => {}); }
  await s.down();
  if (how) {
    say(`${how.status} in ${how.took} s${how.why ? `: ${how.why}` : ''}`);
    say(`${how.asked} things asked for; ${how.wrong} went wrong${how.wrong ? ` (${Object.entries(how.kinds).map(([k, n]) => `${k} ×${n}`).join('; ')})` : ''}${how.kept ? `, and ${how.kept} came from a copy kept a moment before` : ''}. The API's answers: half in ${how.api[0]} ms, 95% in ${how.api[1]}, the slowest ${how.api[2]}. ${how.bidsMade} bids: ${how.bids.join(', ')} ms.`);
  }
  for (const w of wrong) say(`  WRONG  ${w}`);
  if (!wrong.length) say('  as it should be');
  return { name, title: r.title, ok: !wrong.length, wrong, ...how };
}

fs.mkdirSync(WORK, { recursive: true });
fs.rmSync(`${WORK}/files`, { recursive: true, force: true });
if (!fs.existsSync(`${WORK}/site-old`)) fs.cpSync(`${ROOT}/web/dist/web`, `${WORK}/site-old`, { recursive: true });
another(`${WORK}/site-old`, `${WORK}/site-new`);
if (!fs.existsSync(FAULTS)) execFileSync('dotnet', ['build', `${ROOT}/tests/updates/faults/Faults.csproj`, '-v', 'q', '--nologo', '-o', path.dirname(FAULTS)], { stdio: 'inherit' });

const results = [];
for (const name of wanted.length ? wanted : Object.keys(REHEARSALS)) {
  if (!REHEARSALS[name]) { console.error(`There's no rehearsal called ${name}: ${Object.keys(REHEARSALS).join(', ')}`); process.exit(2); }
  results.push(await rehearse(name));
}
console.log('');
console.table(results.map((r) => ({ what: r.title, ended: r.status, 'took (s)': r.took, 'asked for': r.asked, 'went wrong': r.wrong?.length ? '' : r.wrong, ok: r.ok })));
fs.writeFileSync(`${WORK}/results.json`, JSON.stringify(results.map((r) => ({ ...r, events: undefined })), null, 1));
process.exit(results.every((r) => r.ok) ? 0 : 1);
