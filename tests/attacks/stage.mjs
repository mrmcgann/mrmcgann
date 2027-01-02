// The whole of Tyrebiter as it'll be when it's live: built for it, with its real cookies and every lock on, our own sign-in, its pages and its edge, behind
// https; on a copy of the rehearsals' database (tests/updates/db.sh), with the companies it leans on played by this machine (world.mjs), and a few members
// of our own making who have something worth stealing, each thing of theirs marked so it can be looked for in everything anybody else is given.
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import pg from 'pg';
import { ROOT } from '../load/lib.mjs';
import { atEnd, free, mine } from '../updates/tidy.mjs';
import { Visitor } from './people.mjs';
import { HOSTS, World, certificates } from './world.mjs';

const PG = { host: process.env.PGHOST || '/tmp', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres' };
const FULL = process.env.UPDATES_DB || 'tyrebiter_updates';
const DB = 'tyrebiter_attacks';
const DLL = process.env.UPDATES_API || `${ROOT}/api/src/Tyrebiter.Api/bin/Debug/net10.0/Tyrebiter.Api.dll`;
export const WORK = process.env.ATTACKS_WORK || `${ROOT}/web/dist/attacks`;
const DOOR = 8543, EDGE = 8095, API = 5471, LIVE = 5472, WEB = 5473, OUT = 5474;
export const AT = `https://localhost:${DOOR}`;
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const secret = () => randomBytes(32).toString('base64url');

/** Words and numbers nobody else has, one set for each of them: found in an answer, they say whose it was. */
/** A whole number under n; and a few letters and numbers nobody's used before. */
export const any = (n) => randomInt(n);
export const letters = (n = 12) => randomBytes(n).toString('hex').slice(0, n);
export const mark = (who) => `${who}${randomBytes(4).toString('hex').replace(/\d/g, (d) => 'ghijklmnop'[d])}`;

/** What our own members here log in with, and some everybody's already got, as whoever tries passwords by the thousand has. */
const PASSWORD = 'the-old-blue-hilux-1994';
export const BREACHED = ['Password123!', 'tyrebiter2026', 'qwertyuiop1', 'iloveyou2024', 'letmein-please', 'football1234'];

export class Stage {
  /** @param more for a stage that isn't the live site (tests/access): what kind it is, settings of its own for the API and the website, and where both are told the API is */
  static async make(log = () => undefined, more = {}) {
    await free(DOOR, EDGE, API, LIVE, WEB, OUT);
    const s = new Stage();
    s.say = log;
    fs.rmSync(WORK, { recursive: true, force: true });
    fs.mkdirSync(WORK, { recursive: true });
    const c = new pg.Client({ ...PG, database: 'postgres' });
    await c.connect();
    await c.query(`drop database if exists ${DB} with (force)`);
    await c.query(`create database ${DB} template ${FULL}`);
    await c.end();
    s.certs = certificates(`${WORK}/certs`, ['localhost', ...HOSTS]);
    s.world = await new World({ certs: s.certs, breached: BREACHED }).start(OUT);
    const kind = more.kind ?? 'Production';
    const line = (user) => `Host=${PG.host};Port=${PG.port};Username=${user};Database=${DB}`;
    const out = { HTTPS_PROXY: `http://127.0.0.1:${OUT}`, HTTP_PROXY: `http://127.0.0.1:${OUT}`, https_proxy: '', http_proxy: '', ALL_PROXY: '', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', SSL_CERT_FILE: s.certs.maker, SSL_CERT_DIR: `${WORK}/certs/none` };
    const env = (more) => ({ ...process.env, ...out, ASPNETCORE_ENVIRONMENT: kind, Logging__LogLevel__Default: 'Warning', DOTNET_gcServer: '0', DOTNET_TieredPGO: '0', RELEASE: 'a'.repeat(40), ...more });
    execFileSync('dotnet', [DLL, 'migrate'], { cwd: path.dirname(DLL), env: env({ ConnectionStrings__Database: line(PG.user) }), stdio: 'ignore' });
    s.db = new pg.Client({ ...PG, database: DB });
    await s.db.connect();
    s.secrets = Object.fromEntries(['edge', 'links', 'watch', 'alarms', 'cron'].map((k) => [k, secret()]));
    const signing = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }), b64 = () => randomBytes(32).toString('base64');
    Object.assign(s.secrets, { vault: b64(), factor: b64(), shops: b64(), signing });
    const files = {}, write = (name) => (files[name] ??= fs.openSync(`${WORK}/${name}.log`, 'w'));
    const run = (name, command, rest, options) => mine(spawn(command, rest, { stdio: ['ignore', write(name), write(`${name}.errors`)], ...options }));
    const api = env({
      ConnectionStrings__Database: line('tyrebiter_api'), Site__SiteUrl: AT, Site__SupportEmail: 'help@localhost', Site__LegalName: 'Tyrebiter', Site__PhotoBase: `${AT}/media`, Edge__Secret: s.secrets.edge, Cron__Secret: s.secrets.cron,
      Auth__Provider: 'own', Auth__SigningKey: signing, Auth__FactorKey: s.secrets.factor, Vault__Key: s.secrets.vault, Links__Secret: s.secrets.links, Watch__Secret: s.secrets.watch, Alarms__Secret: s.secrets.alarms, Shops__TokenKey: s.secrets.shops,
      Resend__ApiKey: 'a-stand-in', Email__From: 'Tyrebiter <hello@localhost>', Twilio__AccountSid: 'ACrehearsal', Twilio__AuthToken: 'a-stand-in', Twilio__VerifySid: 'VArehearsal', Twilio__MessagingServiceSid: 'MGrehearsal',
      Supabase__Url: 'https://photos.rehearsal.test', Supabase__ServiceKey: 'a-stand-in', Early__On: 'true', Early__Address: AT,
      ...more.api,
    });
    // (what people see, and what stands in front of it: started again by themselves once the website's been built again)
    const shown = {
      web: () => run('web', 'node', [`${ROOT}/web/dist/web/server/server.mjs`], { env: { ...process.env, PORT: WEB, API_ORIGIN: `http://127.0.0.1:${more.apiAt ?? API}`, PUBLIC_ORIGIN: AT, EDGE_SECRET: s.secrets.edge, WEB_PROCESSES: '1', RELEASE: 'a'.repeat(40), NODE_ENV: 'production' } }),
      edge: () => run('edge', 'node', [`${ROOT}/tests/breaks/edge.mjs`], { env: { ...process.env, EDGE, PROTO: 'https', API: `127.0.0.1:${more.apiAt ?? API}`, LIVE: `127.0.0.1:${LIVE}`, WEB: `127.0.0.1:${WEB}`, EDGE_SECRET: s.secrets.edge } }),
    };
    s.parts = {
      api: run('api', 'dotnet', [DLL, '--urls', `http://127.0.0.1:${API}`], { cwd: path.dirname(DLL), env: api }),
      live: run('live', 'dotnet', [DLL, '--urls', `http://127.0.0.1:${LIVE}`], { cwd: path.dirname(DLL), env: env({ ConnectionStrings__Database: line('tyrebiter_api'), Server__Only: 'live', Edge__Secret: s.secrets.edge }) }),
      web: shown.web(), edge: shown.edge(),
    };
    s.shownAgain = async () => {
      for (const k of ['edge', 'web']) await new Promise((done) => { const p = s.parts[k]; if (p.exitCode !== null) return done(); p.once('exit', done); p.kill('SIGKILL'); });
      for (const k of ['web', 'edge']) s.parts[k] = shown[k]();
      for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${WEB}/healthz`).then((r) => r.ok, () => false)); i++) await sleep(200);
    };
    s.door();
    for (let i = 0; i < 400 && !(await Promise.all([`:${API}/healthz/ready`, `:${LIVE}/healthz`, `:${WEB}/healthz`].map((a) => fetch(`http://127.0.0.1${a}`).then((r) => r.ok, () => false)))).every(Boolean); i++) {
      if (s.parts.api.exitCode !== null) throw new Error(`The API didn't start: ${fs.readFileSync(`${WORK}/api.log`, 'utf8').slice(-600)}${fs.readFileSync(`${WORK}/api.errors.log`, 'utf8').slice(-600)}`);
      await sleep(200);
    }
    await s.cron();
    s.clock = setInterval(() => void s.cron(), 60_000);
    // (the town that was here already was made in the database, not through the site: what it's out by is no news)
    s.before = { books: await s.one('select ledger_check()'), shows: await s.one('select entitlement_check()') };
    return s;
  }

  /** https, and where somebody's from: what the real edge says about them, never what they say themselves. (`change`: somebody who's got between us and everyone; `serve`: what this stage answers itself.) */
  door() {
    const line = new http.Agent({ keepAlive: true, maxSockets: 512 });
    this.front = https.createServer({ key: this.certs.key, cert: this.certs.cert }, (req, res) => {
      if (this.serve?.(req, res)) return;
      const headers = { ...req.headers, 'fastly-client-ip': req.headers['x-from'] ?? '198.51.100.7', 'x-seen-from': (req.headers['x-country'] ?? 'AU').replace(/^AU$/, 'AU/QLD') };
      delete headers['x-from'];
      delete headers['x-country'];
      if (this.change) delete headers['accept-encoding']; // (so there's words to change)
      const up = http.request({ host: '127.0.0.1', port: EDGE, path: req.url, method: req.method, headers, agent: line }, (r) => {
        const change = this.change?.(req.url.split('?')[0], r);
        if (!change) return void (res.writeHead(r.statusCode, r.headers), r.pipe(res));
        const parts = [];
        r.on('data', (d) => parts.push(d)).on('end', () => {
          const body = Buffer.from(change(Buffer.concat(parts).toString()));
          res.writeHead(r.statusCode, { ...r.headers, 'content-length': body.length }).end(body);
        });
      });
      up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.on('error', () => up.destroy());
      req.pipe(up);
    }).listen(DOOR, '127.0.0.1');
    atEnd(() => this.front.closeAllConnections());
  }

  /** The clock coming round, as it does each minute. */
  cron() { return fetch(`http://127.0.0.1:${API}/api/cron/process`, { method: 'POST', headers: { Authorization: `Bearer ${this.secrets.cron}`, 'X-Edge-Secret': this.secrets.edge } }).then((r) => r.text(), () => ''); }
  /** The servers asked without going through the edge. */
  behind(port = 'api') { return `http://127.0.0.1:${{ api: API, live: LIVE, web: WEB, edge: EDGE }[port]}`; }

  async one(sql, a = []) { return Object.values((await this.db.query(sql, a)).rows[0] ?? {})[0]; }
  async rows(sql, a = []) { return (await this.db.query(sql, a)).rows; }
  visitor(o = {}) { return new Visitor({ at: AT, ca: this.certs.maker && fs.readFileSync(this.certs.maker), ...o }); }
  /** The alarms that are ringing. */
  alarms() { return this.rows('select key, level, title, detail, times, at from security_alarms where closed_at is null order by id'); }
  /** How long it was, in seconds, until this came to something; null if it never did. */
  async until(what, ms = 90_000, { clock = false } = {}) {
    const from = Date.now();
    for (let n = 0; Date.now() - from < ms; n++) {
      const x = await what();
      if (x) return Object.assign(() => x, { seconds: Math.round((Date.now() - from) / 100) / 10, said: x });
      if (clock && n % 10 === 9) await this.cron();
      await sleep(500);
    }
    return null;
  }

  /** A member, joined as anybody does: their details, a mobile that's been checked, a name and some money, each marked as theirs. */
  async member(called, { app = false, money = 0, password = PASSWORD, more = {} } = {}) {
    // (nobody's own name has a number in it: the third Theo is Theoc)
    const name = called.replace(/\d/g, (d) => 'abcdefghij'[d]);
    const m = { name, password, mark: mark(name.toLowerCase()), v: this.visitor({ app }) };
    m.email = `${m.mark}@rehearsal.test`;
    m.surname = m.mark[0].toUpperCase() + m.mark.slice(1);
    m.street = `${10 + any(80)} ${m.surname} Street`;
    m.mobile = `+6149157${String(1000 + this.count++).slice(-4)}`;
    await m.v.join(this.world, m.email, password);
    m.id = await this.one('select id from auth.users where email = $1', [m.email]);
    const typed = `0${m.mobile.slice(3)}`, need = (r, what) => { if (r.status !== 200) throw new Error(`${name} couldn't ${what}: ${r.status} ${r.text.slice(0, 200)}`); };
    need(await m.v.post('/api/profile', { first_name: name, last_name: m.surname, dob: `19${60 + any(40)}-0${1 + any(9)}-1${any(10)}`, mobile: typed, street: m.street, suburb: 'Toowoomba', state: 'QLD', postcode: '4350' }), 'give their details');
    need(await m.v.post('/api/verify/send'), 'have a code sent');
    need(await m.v.post('/api/verify/check', { code: this.world.mobileCode(typed) ?? '123456' }), 'check their mobile');
    need(await m.v.post('/api/member-name', { name: `${name.toLowerCase()}_${m.mark.slice(-5)}` }), 'choose a name');
    if (money) await this.money(m, money);
    for (const [k, v] of Object.entries(more)) await this.db.query(`update profiles set ${k} = $2 where id = $1`, [m.id, v]);
    return m;
  }
  count = 1000;

  /** Money on their balance, by bank transfer: asked for by them, and found by us. */
  async money(m, amount) {
    const r = await m.v.post('/api/balance', { op: 'topup', method: 'bank', amount });
    const id = await this.one(`select id from balance_topups where user_id = $1 and status = 'pending' order by id desc limit 1`, [m.id]);
    if (!id) throw new Error(`${m.name} couldn't top up: ${r.status} ${r.text.slice(0, 200)}`);
    await this.db.query('select record_topup($1, $2)', [id, `bank:${m.mark}`]);
  }

  /** Somebody on our team, with a passkey an owner's said yes to a while ago. */
  async mate(name, roles) {
    const m = await this.member(name);
    await this.db.query(`update profiles set role = 'admin' where id = $1`, [m.id]);
    await this.db.query(`insert into staff_members (user_id, roles, seen_at) values ($1, $2, now()) on conflict (user_id) do update set roles = excluded.roles`, [m.id, roles]);
    await m.v.again(this.world, m.email);
    m.key = await m.v.addPasskey(AT, `${name}'s laptop`);
    await this.db.query(`update staff_members set added_at = now() - interval '9 days', roles_at = null where user_id = $1`, [m.id]);
    // (used once, so there's something for an owner to say yes to: settled())
    await this.touch(m);
    return m;
  }
  /** Every passkey of theirs said yes to, and there for a while. */
  async settled() {
    await this.db.query(`update staff_keys set ok_at = coalesce(ok_at, now()) - interval '9 days', opens_at = null`);
  }
  touch(m) { return m.v.again(this.world, m.email, { key: m.key }); }

  async close() {
    clearInterval(this.clock);
    this.front.closeAllConnections();
    this.front.close();
    for (const p of Object.values(this.parts)) p.kill('SIGKILL');
    this.world.stop();
    await this.db.end();
  }
}
