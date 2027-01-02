// Things that go wrong without a sound, tried here before they happen for real: the real API, live prices and website, with a small town of people on
// them (town.mjs), the clock coming round each minute as it does, and something broken while nobody's told anybody. How soon does Early warning say
// so, is it the right thing, and is what broke it at the top of its list? README.md says how to set it up, and what it found.
//
//   node --experimental-strip-types --no-warnings tests/warnings/rehearse.mjs [calm bids terms …] [--loud] [--keep]
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { Cable } from '../breaks/cable.mjs';
import { LOT0, ROOT } from '../load/lib.mjs';
import { free, mine } from '../updates/tidy.mjs';
import { PACE, Town } from './town.mjs';

const args = process.argv.slice(2);
const LOUD = args.includes('--loud'), KEEP = args.includes('--keep');
const wanted = args.filter((a) => !a.startsWith('--'));
const PG = { host: process.env.PGHOST || '/tmp', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres' };
const FULL = process.env.UPDATES_DB || 'tyrebiter_updates'; // the updates' rehearsal's own (tests/updates/db.sh); each scene has a copy of it
const DB = 'tyrebiter_warnings';
const DLL = process.env.UPDATES_API || `${ROOT}/api/src/Tyrebiter.Api/bin/Debug/net10.0/Tyrebiter.Api.dll`;
const WORK = process.env.WARNINGS_WORK || `${ROOT}/web/dist/warnings`;
const EDGE = 8093, API = 5461, LIVE = 5462, WEB = 5463, LINE = 5464;
const SECRET = 'k'.repeat(48), CRON = 'look-at-the-clock-here', EDGE_SECRET = 'the-edge-here';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const t0 = Date.now();
const say = (s) => console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(5)} s  ${s}`);
const took = (ms) => { const s = Math.round(ms / 1000); return s < 90 ? `${s} seconds` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };

/** Early warning's own checks; every other one was there before it. */
const OURS = /^(db\.held|journeys\.|rounds\.|coming\.|website\.(switches|servers)$)/;

// ---- everything up

class Stage {
  static async make() {
    await free(EDGE, API, LIVE, WEB, LINE);
    const s = new Stage();
    const c = new pg.Client({ ...PG, database: 'postgres' }); await c.connect();
    await c.query(`drop database if exists ${DB} with (force)`);
    await c.query(`create database ${DB} template ${FULL}`);
    await c.end();
    const env = (more) => ({ ...process.env, ASPNETCORE_ENVIRONMENT: 'Development', Logging__LogLevel__Default: 'Error', Edge__Secret: EDGE_SECRET, DOTNET_gcServer: '0', DOTNET_TieredPGO: '0', RELEASE: 'a'.repeat(40), ...more });
    const line = (user, port = PG.port, host = PG.host) => `Host=${host};Port=${port};Username=${user};Database=${DB}`;
    // (the copy may be from before this version's own changes)
    execFileSync('dotnet', [DLL, 'migrate'], { cwd: path.dirname(DLL), env: env({ ConnectionStrings__Database: line(PG.user) }), stdio: 'ignore' });
    s.db = new pg.Client({ ...PG, database: DB }); await s.db.connect();
    // the servers' own line to the database, which can be slowed down
    s.cable = await new Cable(LINE, PG.host.startsWith('/') ? `${PG.host}/.s.PGSQL.${PG.port}` : `${PG.host}:${PG.port}`).open();
    await s.before();
    // a copy of the website of its own, so that what's in it can go missing
    fs.rmSync(`${WORK}/site`, { recursive: true, force: true });
    fs.cpSync(`${ROOT}/web/dist/web`, `${WORK}/site`, { recursive: true });
    const log = (name) => fs.openSync(`${WORK}/${name}.log`, 'w');
    const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    const at = `http://127.0.0.1:${EDGE}`;
    const api = env({
      ConnectionStrings__Database: line('tyrebiter_api', LINE, '127.0.0.1'), Site__TestMode: 'true', Site__SiteUrl: at, Auth__JwtSecret: SECRET, Cron__Secret: CRON, Early__On: 'true', Early__Address: at,
      Auth__Provider: 'own', Auth__SigningKey: key, Auth__FactorKey: randomBytes(32).toString('base64'), Auth__BreachCheck: 'off',
    });
    const run = (name, command, rest, options) => mine(spawn(command, rest, { stdio: ['ignore', log(name), log(`${name}.errors`)], ...options }));
    s.parts = {
      api: run('api', 'dotnet', [DLL, '--urls', `http://127.0.0.1:${API}`], { cwd: path.dirname(DLL), env: api }),
      live: run('live', 'dotnet', [DLL, '--urls', `http://127.0.0.1:${LIVE}`], { cwd: path.dirname(DLL), env: env({ ConnectionStrings__Database: line('tyrebiter_api', LINE, '127.0.0.1'), Server__Only: 'live' }) }),
      web: run('web', 'node', [`${WORK}/site/server/server.mjs`], { env: { ...process.env, PORT: WEB, API_ORIGIN: `http://127.0.0.1:${API}`, PUBLIC_ORIGIN: at, EDGE_SECRET, WEB_PROCESSES: '1' } }),
      edge: run('edge', 'node', [`${ROOT}/tests/breaks/edge.mjs`], { env: { ...process.env, EDGE, API: `127.0.0.1:${API}`, LIVE: `127.0.0.1:${LIVE}`, WEB: `127.0.0.1:${WEB}`, EDGE_SECRET } }),
    };
    for (let i = 0; i < 300 && !(await Promise.all([`:${API}/healthz/ready`, `:${LIVE}/healthz`, `:${WEB}/healthz`].map((a) => fetch(`http://127.0.0.1${a}`).then((r) => r.ok, () => false)))).every(Boolean); i++) await sleep(200);
    for (let i = 0; i < 100 && !(await fetch(`${at}/api/home`).then((r) => r.ok, () => false)); i++) await sleep(200);

    const [stores, buyers] = [Number(await s.one('select count(*) from stores')), Number(await s.one('select count(*) from profiles where authenticated_at is not null'))];
    s.town = new Town({
      at, secret: SECRET, people: s.people, buyers: [stores + 1, buyers - stores - 60],
      lots: (await s.db.query(`select id from lots where status = 'live' and id > $1 and ends_at > now() + interval '3 hours' order by id`, [LOT0])).rows.map((r) => Number(r.id)),
      auctions: (await s.db.query(`select id from lots where status = 'live' and method = 'auction' and id > $1 and ends_at > now() + interval '3 hours' order by id limit 200`, [LOT0])).rows.map((r) => Number(r.id)),
    });
    s.town.start();
    // the clock, as often as it comes round: once a minute
    s.clock = setInterval(() => void s.cron(), 60_000);
    // (a version that's going up has somebody looking after it, who says so every few seconds)
    s.updater = setInterval(() => void s.db.query(`update updates set seen_at = now() where status = 'going'`).catch(() => {}), 15_000);
    await s.cron();
    return s;
  }

  cron() { return fetch(`http://127.0.0.1:${API}/api/cron/process`, { method: 'POST', headers: { Authorization: `Bearer ${CRON}` } }).then((r) => r.text(), () => '').catch(() => ''); }

  /** Who's here, and what an ordinary day has had in it already: none of it's why anything breaks. */
  async before() {
    const q = (sql, a) => this.db.query(sql, a);
    await q('create extension if not exists pgcrypto with schema extensions');
    await q(`insert into settings (key, value) values ('outages', '{"auto": false}'), ('health', '{"alerts": true}') on conflict (key) do update set value = excluded.value`);
    const password = randomUUID();
    this.people = [];
    for (let i = 0; i < 60; i++) {
      const device = randomBytes(24).toString('base64url'), email = `regular${i}@example.com`, id = randomUUID();
      await q('insert into auth.users (id, email) values ($1, $2)', [id, email]);
      await q(`insert into signin.accounts (user_id, email, password_hash, email_confirmed_at) values ($1, $2, extensions.crypt($3, extensions.gen_salt('bf', 6)), now())`, [id, email, password]);
      await q(`insert into signin.devices (user_id, key_hash, name) values ($1, $2, 'A browser they use')`, [id, createHash('sha256').update(device).digest()]);
      this.people.push({ email, password, device });
    }
    const boss = randomUUID();
    await q(`insert into auth.users (id, email) values ($1, 'olive.owner@example.com')`, [boss]);
    await q(`update profiles set role = 'admin', first_name = 'Olive', last_name = 'Owner', details_done = true where id = $1`, [boss]);
    await q(`insert into staff_members (user_id, roles) values ($1, '{owner}') on conflict (user_id) do update set roles = excluded.roles`, [boss]);
    this.boss = boss;
    const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
    await q(`insert into admin_audit (at, actor, actor_email, action, target, detail, outcome) values ($1, $2, 'olive.owner@example.com', 'settings', 'key:newsletter', '{"key": "newsletter"}', 'ok'), ($3, $2, 'olive.owner@example.com', 'partner-save', 'slug:a-lender', '{}', 'ok')`, [ago(47), boss, ago(95)]);
    await q(`insert into outside_spells (company, from_at, seen_at, to_at, calls, why) values ('vision', $1, $2, $2, 9, 'no answer in time')`, [ago(130), ago(122)]);
    await q(`insert into app_errors (fingerprint, source, name, message, route, path, count, first_seen, last_seen) values ('a-quiet-one', 'server', 'TaskCanceledException', 'A page was closed before its picture came', '/api/dealer/spins', '/api/dealer/spins', 3, $1, $2)`, [ago(160), ago(20)]);
    await this.update('d'.repeat(40), ['Bigger photos on the home page', 'A tidier stock page'], { began: 320, done: 230 });
  }

  /** A version that's gone up, as the updater would have written it down: each share of people five minutes after the one before, and everyone <paramref>everyone</paramref> minutes ago. */
  async update(release, changes, { began, done, everyone = done + 30 }) {
    const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
    const id = await this.one(`insert into updates (release, what, changes, images, asked_by, asked_at, status, took_over, step, share, started_at, ended_at, seen_at) values ($1, 'version', $2, '{}', 'a push to main', $3, $4, $5, $6, 100, $3, $7, coalesce($7, now())) returning id`,
      [release, changes, ago(began), done === undefined ? 'going' : 'done', 'a'.repeat(40), done === undefined ? 'watching' : 'done', done === undefined ? null : ago(done)]);
    const at = [['step', 'The database is ready for it.', everyone + 16], ['share', '5 people in a hundred are on it.', everyone + 15], ['share', '25 people in a hundred are on it.', everyone + 10], ['share', '50 people in a hundred are on it.', everyone + 5], ['share', "Everyone's on it.", everyone]];
    for (const [kind, words, minutes] of at) await this.db.query('insert into update_events (update_id, kind, words, at) values ($1, $2, $3, $4)', [id, kind, words, ago(minutes)]);
  }

  /** The last five weeks, as if they'd all been like the last few minutes here: what's usual at any hour. */
  async history(minutes) {
    await this.db.query(`
      with pace as (select journey, part, sum(asked) / $1::numeric * 10 as asked, sum(worked) / $1::numeric * 10 as worked, sum(refused) / $1::numeric * 10 as refused, sum(slow) / $1::numeric * 10 as slow, sum(crawl) / $1::numeric * 10 as crawl,
          sum(ms) / $1::numeric * 10 as ms, sum(people) / $1::numeric * 10 as people
        from journey_minutes where at >= date_trunc('minute', now()) - make_interval(mins => $1::int) and at < date_trunc('minute', now()) group by 1, 2),
      slots as (select at, 0.7 + random() * 0.6 as luck from generate_series(date_bin('10 minutes', now() - interval '36 days', 'epoch'), date_bin('10 minutes', now() - interval '10 minutes', 'epoch'), interval '10 minutes') at)
      insert into journey_slots (at, journey, part, asked, worked, refused, slow, crawl, ms, people)
        select s.at, p.journey, p.part, round(p.asked * s.luck), round(p.worked * s.luck), round(p.refused * s.luck), round(p.slow * s.luck), round(p.crawl * s.luck), round(p.ms * s.luck), round(p.people * s.luck) from pace p cross join slots s
        on conflict (at, journey, part) do nothing`, [minutes]);
    await this.db.query('select journey_usual_fill()');
    await this.db.query(`update health_marks set value = value || '{"times": 1440}' where key = 'db_speed'`); // (and the database has answered as it does now all day)
  }

  one(sql, a = []) { return this.db.query(sql, a).then((r) => Object.values(r.rows[0] ?? {})[0]); }

  /** What Site health's saying now, but for what it always says of a copy that isn't the live site. */
  async wrong() { return (await this.db.query(`select key, status, title, detail from health_checks where status in ('fail', 'warn') order by status, key`)).rows.filter((c) => !this.usual?.has(c.key)); }

  /** What's wrong with a copy on one machine has been for hours: there's a problem open about it, as there can be for days, that what breaks next mustn't be lost behind. */
  async longAgo(hours) {
    const back = `interval '${Number(hours)} hours'`;
    await this.db.query('set session_replication_role = replica'); // (nothing's new, so nothing that looks out for it is told)
    await this.db.query(`update health_checks set since = since - ${back} where status <> 'ok'`);
    await this.db.query(`update incident_events set at = at - ${back}`);
    await this.db.query(`update incident_causes set due_at = due_at - ${back}, taken_at = taken_at - ${back}, ended_at = ended_at - ${back}`);
    await this.db.query(`update incidents set opened_at = opened_at - ${back}, paged_at = paged_at - ${back}, checks = (select jsonb_agg(x || jsonb_build_object('at', (x ->> 'at')::timestamptz - ${back}) order by n) from jsonb_array_elements(checks) with ordinality as k(x, n))`);
    await this.db.query('reset session_replication_role');
  }

  purge() { return fetch(`http://127.0.0.1:${EDGE}/`, { method: 'PURGE' }).catch(() => {}); }

  /** One of our settings changed by somebody on our team, as the staff pages would have done it and written it down. (They open with a passkey and nothing else: tests/attacks goes in by that door.) */
  async setting(key, value) {
    await this.db.query('update settings set value = $2 where key = $1', [key, value]);
    await this.db.query(`insert into admin_audit (actor, actor_email, action, target, detail, outcome) values ($1, 'olive.owner@example.com', 'settings', 'key:' || $2::text, jsonb_build_object('key', $2::text), 'ok')`, [this.boss, key]);
  }

  async down() {
    clearInterval(this.clock); clearInterval(this.updater);
    this.town?.stop();
    for (const p of Object.values(this.parts ?? {})) p.kill('SIGKILL');
    await this.cable?.close();
    await this.held?.end().catch(() => {});
    await this.db.end();
  }
}

// ---- what goes wrong

const SCENES = {
  calm: {
    what: 'Nothing at all: an ordinary quarter of an hour, then six times as many people for five minutes',
    nothing: true, minutes: 20,
    async break(s) { setTimeout(() => { s.town.busy = 6; }, 15 * 60_000); },
  },
  bids: {
    what: "One listing in four can't be bid on: a fault of ours that only some of them have",
    says: /^journeys\.bid$/, level: 'fail', minutes: 8, why: /^A fault nobody had seen before/,
    async break(s) {
      await s.db.query(`create function public.zz_broken() returns trigger language plpgsql as $$ begin if new.lot_id % 4 = 0 then perform 1 / (new.lot_id - new.lot_id); end if; return new; end $$`);
      await s.db.query('create trigger zz_broken before insert or update on public.max_bids for each row execute function public.zz_broken()');
    },
    async mend(s) { await s.db.query('drop trigger zz_broken on public.max_bids'); },
  },
  terms: {
    what: 'Somebody on our team puts out new Terms, and nobody can bid until they accept them: no error anywhere, only a polite no',
    says: /^journeys\.bid$/, level: 'fail', minutes: 8, why: /changed the terms settings|“terms_outdated”/,
    async break(s) {
      const terms = await s.one(`select value from settings where key = 'terms'`);
      await s.setting('terms', { ...terms, buyer_version: '2027-03-01' });
    },
  },
  codes: {
    what: 'Codes stop arriving: the company that sends them says every one was sent',
    says: /^journeys\.code$/, level: 'fail', minutes: 15, why: null,
    async break(s) { s.town.codes = false; },
    async mend(s) { s.town.codes = true; },
  },
  button: {
    what: 'A new version of the website whose bid button does nothing: pages open, and no bid ever reaches us',
    says: /^journeys\.bid$/, level: 'fail', minutes: 20, why: /^An update went up/,
    async break(s) { await s.update('b'.repeat(40), ['A quicker bid box'], { began: 18, everyone: 0 }); s.town.button = false; },
  },
  scripts: {
    what: "A new version of the website whose scripts aren't there: every page looks right, and nothing on it works",
    says: /^(journeys\.files|rounds\.site)$/, level: 'fail', minutes: 12, why: /^An update went up/,
    async break(s) {
      await s.update('b'.repeat(40), ['A quicker bid box'], { began: 18, everyone: 0 });
      for (const f of fs.readdirSync(`${WORK}/site/browser`)) if (/^(main|chunk)-.*\.js$/.test(f)) fs.rmSync(`${WORK}/site/browser/${f}`);
      // (people with the page open ask for what it names)
      const page = await fetch(`http://127.0.0.1:${EDGE}/`).then((r) => r.text());
      const files = [...new Set([...page.matchAll(/(?:src|href)="\/?((?:main|chunk)-[\w-]+\.js)"/g)].map((m) => `/${m[1]}`))].slice(0, 3);
      await s.purge();
      s.town.page = async () => { for (const f of files) await s.town.call('GET', f, { accept: '*/*', ua: 'Mozilla/5.0 (rehearsal)' }); };
    },
  },
  held: {
    what: "Something's left open in the database that every bid has to wait for",
    says: /^(journeys\.bid|journeys\.all|db\.held)$/, level: 'fail', minutes: 10, why: /^(The database: s|S)omething left open in the database/,
    async break(s) {
      s.held = new pg.Client({ ...PG, database: DB }); await s.held.connect();
      s.held.on('error', () => {});
      await s.held.query('begin');
      await s.held.query('lock table public.max_bids in share row exclusive mode');
    },
  },
  slow: {
    what: 'The line to the database gets slow, a little at a time: everything still works',
    says: /^(journeys\.|db\.)/, level: 'warn', minutes: 20, why: /^The database(:| is slower to answer than usual)/,
    async break(s) { s.cable.set('slow', 300); },
  },
  night: {
    what: "Three in the morning, with nobody about, and nobody could log in if they were",
    says: /^rounds\.site$/, level: 'fail', minutes: 15, why: /\/api\/auth\/signin/, asleep: true,
    async break(s) {
      const names = (await s.db.query(`select oid::regprocedure::text as f from pg_proc where pronamespace = 'signin'::regnamespace and proname = 'login_look'`)).rows;
      if (!names.length) throw new Error("There's nothing by that name any more: what does logging in ask the database first?");
      for (const { f } of names) await s.db.query(`revoke execute on function ${f} from service_role, public`);
    },
  },
  guessing: {
    what: "Somebody's trying other people's passwords, a hundred and fifty a minute: members are logging in all the same",
    says: /^journeys\.login$/, level: 'warn', never: 'fail', minutes: 15, why: null, rings: ['accounts.guessing'],
    async break(s) { s.town.guess(); },
  },
  prowler: {
    what: "The same at three in the morning, and trying every door there is: there's hardly anybody about to show that logging in works",
    never: 'fail', minutes: 12, busy: 0.1, rings: ['accounts.guessing'],
    async break(s) { s.town.guess(); s.town.tryDoors(); },
  },
};

// ---- one of them

/** The alarms that rang in each (Admin → Alarms): they wake somebody at any hour, so one that wasn't meant to is as bad as a fault that's missed. */
const rang = new Map();

async function rehearse(name) {
  const scene = SCENES[name];
  say(`— ${name}: ${scene.what}`);
  const s = await Stage.make();
  const report = { name, what: scene.what };
  try {
    if (scene.asleep) s.town.busy = 0;
    else if (scene.busy) s.town.busy = scene.busy;
    // a few minutes for everybody to get going; and then it's always been like this
    await sleep((60 - new Date().getSeconds() + 2) * 1000 + 3 * 60_000);
    if (!scene.asleep) await s.history(3);
    await s.cron();
    await sleep(2_000);
    // (a copy on one machine isn't the live site: what Site health says of it anyway is left out from here on)
    const first = await s.wrong();
    const early = first.filter((c) => OURS.test(c.key));
    if (early.length) return { ...report, ok: false, how: `said before anything was wrong: ${early.map((c) => c.title).join('; ')}` };
    s.usual = new Set(first.map((c) => c.key));
    await s.longAgo(5);
    if (LOUD) say(`  ready: ${[...s.usual].join(', ') || 'nothing'} is how it always is here`);
    const counted = structuredClone(s.town.did);
    const looked = await s.one('select coalesce(max(id), 0)::int from incident_causes');
    const at = Date.now();
    await scene.break(s);
    if (!scene.nothing) say('  broken, and nobody told');

    const saw = new Map(); // check → { ms, status, title }
    let cause = null, hit = null, old = null;
    while (Date.now() - at < scene.minutes * 60_000) {
      await sleep(1_000);
      for (const c of await s.wrong()) {
        const was = saw.get(c.key);
        if (was && (was.status === c.status || was.status === 'fail')) continue;
        const now = { ms: Date.now() - at, status: c.status, title: c.title, detail: c.detail };
        saw.set(c.key, was ? { ...now, first: was } : now);
        if (LOUD) say(`  ${c.status === 'fail' ? 'FAILING' : 'a word'} ${c.key}: ${c.title}${c.detail ? ` — ${c.detail}` : ''}`);
        if (!OURS.test(c.key) && !/than usual/.test(c.title)) old ??= { key: c.key, ...now };
        if (scene.says?.test(c.key) && (c.status === 'fail' || scene.level === 'warn')) hit ??= { key: c.key, ...now };
      }
      if (!hit) continue;
      const row = (await s.db.query(`select c.status, c.cause, c.sure, c.words, c.suspects, c.began_from, c.began_to from incident_causes c join incidents i on i.id = c.incident_id where c.status in ('done', 'failed') and c.id > ${looked} order by c.id desc limit 1`)).rows[0];
      if (row) { cause = row; break; }
      // (only what pages somebody is looked into; and a little longer for what was there before to have its say)
      if (Date.now() - at > hit.ms + 130_000) break;
    }
    const asked = Object.entries(s.town.did).map(([k, n]) => [k, n.asked - (counted[k]?.asked ?? 0), n.failed - (counted[k]?.failed ?? 0), n.refused - (counted[k]?.refused ?? 0)]);
    Object.assign(report, { asked: Object.fromEntries(asked.map(([k, a, f, r]) => [k, [a, f, r]])), hit, old, saw: [...saw].map(([key, v]) => ({ key, ...v })) });
    if (cause) report.cause = { short: cause.cause, sure: cause.sure, words: cause.words, suspects: (cause.suspects ?? []).map((x) => `${Number(x.score).toFixed(2)} ${x.words}: ${x.why}`), began: [cause.began_from, cause.began_to].map((d) => d && Math.round((d - at) / 1000)) };
    const loud = [...saw].filter(([key, v]) => OURS.test(key) && v.status === 'fail').map(([, v]) => v.title), any = [...saw].filter(([key]) => OURS.test(key)).map(([, v]) => v.title);
    if (scene.nothing) return { ...report, ok: any.length === 0, how: any.length ? `said something was wrong, and nothing was: ${any.join('; ')}` : 'nothing was said' };
    if (!scene.says) return { ...report, ok: loud.length === 0, how: loud.length ? `somebody was got up for it: ${loud.join('; ')}` : `nobody was got up for it (${any.length ? `a word: ${any.join('; ')}` : 'nothing was said'})` };
    if (!hit) return { ...report, ok: false, how: `not noticed in ${scene.minutes} minutes${any.length ? ` (but: ${any.join('; ')})` : ''}` };
    if (scene.level === 'fail') {
      // whoever's on call is told at once, by its own name: something small has been failing here for hours, that nobody's said they're on
      const rows = (await s.db.query(`select title, extract(epoch from created_at) * 1000 as at from outbox where kind = 'health' and created_at >= to_timestamp($1 / 1000.0) and title ~ '^(Site problem|Failing again|Also failing): ' order by created_at`, [at])).rows;
      const told = rows.find((x) => [...saw.values()].some((v) => v.status === 'fail' && x.title.includes(v.title)));
      report.told = told ? Math.round(told.at - at) : null;
      if (!told) return { ...report, ok: false, how: `${took(hit.ms)}: ${hit.title}; and nobody was told of it by name (${rows.map((x) => x.title).join('; ') || 'nobody was told anything'})` };
    }
    if (scene.never === 'fail' && loud.length) return { ...report, ok: false, how: `somebody was got up for it: ${loud.join('; ')}` };
    const top = report.cause?.suspects?.[0]?.replace(/^\d\.\d\d /, '') ?? null;
    // (nobody's got up for what's only slow, so nothing's looked into: what Site health says of it has to do)
    const right = scene.why === null ? null : scene.why.test(top ?? '') || (!cause && [...saw.values()].some((v) => scene.why.test(v.title)));
    Object.assign(report, { top, right });
    let how = `${took(hit.ms)}: ${hit.title}`;
    if (scene.mend && scene.level === 'fail') {
      // and it's over by itself once it's really over
      await scene.mend(s);
      const from = Date.now();
      while (Date.now() - from < 14 * 60_000 && (await s.one(`select count(*)::int from health_checks where status = 'fail' and key ~ '^(journeys|rounds)'`)) > 0) await sleep(2_000);
      const over = (await s.one(`select count(*)::int from health_checks where status = 'fail' and key ~ '^(journeys|rounds)'`)) === 0;
      report.over = over ? Date.now() - from : null;
      if (!over) return { ...report, ok: false, how: `${how}; but still said 14 minutes after it was mended` };
      how += `; over ${took(report.over)} after it was mended`;
    }
    return { ...report, ok: right !== false, how: right === false ? `${how}; but what it put first was: ${top ?? 'nothing'}` : how };
  } finally {
    rang.set(name, (await s.db.query('select key, title, detail from security_alarms order by id').catch(() => ({ rows: [] }))).rows);
    if (KEEP) { say('  left up (Ctrl-C when you have looked)'); await new Promise(() => {}); }
    await s.down();
  }
}

fs.mkdirSync(WORK, { recursive: true });
const names = wanted.length ? wanted : Object.keys(SCENES);
for (const n of names) if (!SCENES[n]) { console.error(`There's no “${n}”: ${Object.keys(SCENES).join(', ')}.`); process.exit(2); }
say(`${Object.values(PACE).reduce((a, b) => a + b)} things a minute, and the clock once a minute`);
const all = [];
for (const n of names) {
  const r = await rehearse(n).catch((e) => ({ name: n, what: SCENES[n].what, ok: false, how: e.stack }));
  const over = (rang.get(n) ?? []).filter((a) => !SCENES[n].rings?.includes(a.key));
  if (over.length) Object.assign(r, { ok: false, how: `${r.how}; and an alarm rang over nothing: ${over.map((a) => `${a.title}. ${a.detail}`).join('; ')}` });
  all.push(r);
  say(`  ${r.ok ? 'as it should' : 'NOT AS IT SHOULD'}: ${r.how}`);
  if (r.told) say(`  somebody told, by its own name: ${took(r.told)}`);
  if (r.hit) say(`  the checks there were before: ${r.old ? `${took(r.old.ms)} (${r.old.status}): ${r.old.title}` : 'nothing'}`);
  if (r.cause) { say(`  why: ${r.cause.sure}${r.cause.short ? `, ${r.cause.short}` : ''} (began ${r.cause.began.join(' to ')} s after it was broken)`); for (const x of r.cause.suspects) say(`    ${x}`); }
  if (LOUD) say(`  asked (failed, turned away): ${Object.entries(r.asked ?? {}).map(([k, [a, f, t]]) => `${k} ${a} (${f}, ${t})`).join(', ')}`);
}
fs.writeFileSync(`${WORK}/results.json`, JSON.stringify(all, null, 1));
const bad = all.filter((r) => !r.ok);
say(bad.length ? `${bad.length} of ${all.length} not as they should: ${bad.map((r) => r.name).join(', ')}` : `all ${all.length} as they should`);
process.exit(bad.length ? 1 : 0);
