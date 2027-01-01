// Two cities, here: each with its own Postgres (the second a copy of the first, kept up to date by Postgres itself), its own API, live prices and
// website (the real ones), and its own clock; a stand-in for the edge in front, and for Google and Fastly behind (google.mjs). The line between
// the cities can be cut, and either can be unplugged.
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pgdriver from 'pg';
import { Cable } from '../breaks/cable.mjs';
import { LOT0, ROOT } from '../load/lib.mjs';
import { run as github } from '../../scripts/cities.mjs';
import { Cloud } from '../updates/cloud.mjs';
import { between, free, mine } from '../updates/tidy.mjs';
import { Elsewhere } from './elsewhere.mjs';
import { Google, Postgres, sleep } from './google.mjs';

export const WORK = process.env.CITIES_WORK || `${ROOT}/web/dist/cities`;
const DLL = process.env.CITIES_API || `${ROOT}/api/src/Tyrebiter.Api/bin/Debug/net10.0/Tyrebiter.Api.dll`;
export const SECRET = 'k'.repeat(48);
const CRON = 'look-at-the-clock-here', EDGE_SECRET = 'the-edge-here';
export const EDGE = 8093, FILES = 8094, GOOGLE = 5400, ELSEWHERE = 5401;
export const RELEASE = 'a'.repeat(40), BEFORE = 'c'.repeat(40);

/** Where everything is. `line`: how a city's database is reached from the other one; `word`: how it reaches the bucket both share. */
const PLACES = {
  sydney: { region: 'australia-southeast1', db: 5441, line: 5461, word: 5471, port: 5500, front: 5510 },
  melbourne: { region: 'australia-southeast2', db: 5442, line: 5462, word: 5472, port: 5700, front: 5520 },
};
export const other = (city) => (city === 'sydney' ? 'melbourne' : 'sydney');

/** A pair of keys to seal copies with: one a person keeps (with a passphrase), away from everything of ours, or the one kept in Google to check with. */
const keys = (passphrase) => generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem', ...(passphrase ? { cipher: 'aes-256-cbc', passphrase } : {}) } });

export class World {
  /**
   * @param copy      whether Melbourne has a copy of the database, a moment behind; without one it has only the backups that are kept there
   * @param elsewhere whether sealed copies are kept with another company too
   */
  static async make({ pace = {}, cpus = 4, copyCpus = 2, behind = false, city = {}, copy = true, elsewhere = false, loud = false, say = () => {} } = {}) {
    await free(EDGE, FILES, GOOGLE, ELSEWHERE, ...between(5440, 5479), ...between(5500, 5999));
    const w = new World();
    Object.assign(w, { log: [], cables: {}, loud, say, clients: [] });
    const log = (l) => { w.log.push([Date.now(), l]); if (loud) say(l); };
    w.note = log;
    // ---- the databases
    const dirs = `${WORK}/now`;
    fs.rmSync(dirs, { recursive: true, force: true });
    fs.mkdirSync(dirs, { recursive: true });
    fs.rmSync(`${dirs}-logs`, { recursive: true, force: true });
    fs.mkdirSync(`${dirs}-logs`);
    if (process.getuid?.() === 0) execFileSync('chown', ['postgres', dirs]);
    execFileSync('cp', ['-a', `${WORK}/base`, `${dirs}/sydney`]);
    const sydney = new Postgres(`${dirs}/sydney`, PLACES.sydney.db, log);
    await sydney.start();
    for (const c of Object.keys(PLACES)) {
      const p = PLACES[c];
      w.cables[`${c} line`] = await new Cable(p.line, `127.0.0.1:${p.db}`).open();
      w.cables[`${c} word`] = await new Cable(p.word, `127.0.0.1:${GOOGLE}`).open();
      for (const [i, s] of ['api', 'live', 'web'].entries()) w.cables[`${c} ${s}`] = await new Cable(p.front + i, `127.0.0.1:${p.port + 1 + i}`).open();
    }
    const melbourne = copy ? await Postgres.copy(`${dirs}/melbourne`, PLACES.melbourne.db, PLACES.sydney.line, log) : null;
    await melbourne?.start();
    if (elsewhere) {
      w.keys = { passphrase: 'only the rehearsal knows it', check: keys() };
      w.keys.owner = keys(w.keys.passphrase);
      w.elsewhere = await new Elsewhere({ port: ELSEWHERE, secret: randomBytes(20).toString('hex'), log: (l) => log(`The other company: ${l}`) }).start();
    }

    // ---- each city's servers
    const address = (user, port) => `Host=127.0.0.1;Port=${port};Username=${user};Database=tyrebiter`;
    const fast = {
      City__Pace__PollMs: '200', City__Pace__Settle: '3', City__Pace__Quiet: '15', City__Pace__CatchUp: '20', City__Pace__Switch: '60', City__Pace__Lease: '14', City__Pace__Gone: '4', City__Pace__Door: '20',
      City__Pace__Wake: '90', City__Pace__Copy: '120', City__Pace__Unheard: '15', ...Object.fromEntries(Object.entries(pace).map(([k, v]) => [`City__Pace__${k}`, String(v)])),
    };
    const clouds = {};
    for (const c of Object.keys(PLACES)) {
      const p = PLACES[c], google = `http://127.0.0.1:${p.word}`;
      const mine = {
        City__Here: c, City__Bucket: 'cities', City__StorageUrl: google, City__Token: 'a-pass', City__Project: 'rehearsal', City__RunUrl: `${google}/run/v2`, City__DatabaseUrl: `${google}/alloydb/v1`,
        City__SchedulerUrl: `${google}/scheduler/v1`, City__SecretUrl: `${google}/secret/v1`, City__EdgeUrl: google, City__EdgeService: 'svc', City__EdgeList: 'cities', City__EdgeToken: 'a-key',
        City__Clocks: 'sydney=australia-southeast1,melbourne=asia-southeast1', City__Servers: 'api=1,live=1,web=1', City__Network: 'here', City__Processors: String(cpus),
        // (the real ones look every five seconds, and give up after thirty)
        City__ReadMs: '1500', City__SureMs: '7000', City__LongMs: '15000', City__Standby: String(copy), City__Copies: 'true', ...city,
      };
      // (where a database is comes from the secrets that say so, as they are when something's started: a new copy has a new address)
      const at = (city) => w.google?.secrets.get(city === 'sydney' ? 'database-url' : `database-url-${city}`) ?? address('tyrebiter_api', PLACES[city].db);
      const across = (city) => at(city).replace(/Port=\d+/, `Port=${PLACES[city].line}`);
      const dotnet = () => ({
        ASPNETCORE_ENVIRONMENT: 'Development', Logging__LogLevel__Default: 'Warning', Logging__LogLevel__Tyrebiter: 'Warning', Edge__Secret: EDGE_SECRET, DOTNET_gcServer: '0', DOTNET_TieredPGO: '0',
        ConnectionStrings__Database: at(c), ...mine,
      });
      const api = () => ({ ...dotnet(), Site__TestMode: 'true', Site__SiteUrl: `http://127.0.0.1:${EDGE}`, Auth__JwtSecret: SECRET, Cron__Secret: CRON });
      const job = () => ({
        ...mine, ...fast, Edge__Secret: EDGE_SECRET, City__SiteUrl: `http://127.0.0.1:${EDGE}`,
        [`City__Databases__${c}`]: at(c), [`City__Databases__${other(c)}`]: across(other(c)),
      });
      // (the backups are taken by the login that owns everything: nothing less reads all of it)
      const owner = (address) => address.replace('Username=tyrebiter_api', 'Username=postgres');
      const backup = () => ({ ...job(), [`City__Databases__${c}`]: owner(at(c)), [`City__Databases__${other(c)}`]: owner(across(other(c))), ...w.sealing(), ...(w.keys ? { Backup__Key: w.keys.check.privateKey } : {}) });
      const update = () => ({
        ...job(), ConnectionStrings__Database: at(c), Update__Project: 'rehearsal', Update__Region: p.region, Update__RunUrl: `${google}/run/v2`, Update__MonitoringUrl: google, Update__Token: 'a-pass',
        Update__SiteUrl: `http://127.0.0.1:${EDGE}`, Update__Pace__Poll: '200', Update__Pace__Start: '90',
      });
      const run = { command: ['dotnet', DLL], cwd: path.dirname(DLL) };
      clouds[c] = new Cloud({
        place: `projects/rehearsal/locations/${p.region}`, port: p.port, idleMs: 25_000, logs: `${dirs}-logs/${c}`,
        services: {
          api: { image: 'api:now', command: ['dotnet', DLL, '--urls', 'http://127.0.0.1:$PORT'], cwd: path.dirname(DLL), ready: '/healthz/ready', env: api, least: c === 'sydney' ? 1 : 0 },
          live: { image: 'api:now', command: ['dotnet', DLL, '--urls', 'http://127.0.0.1:$PORT'], cwd: path.dirname(DLL), ready: '/healthz', env: () => ({ ...dotnet(), Server__Only: 'live', City__Bucket: '' }), least: c === 'sydney' ? 1 : 0 },
          web: {
            image: behind && c !== 'sydney' ? 'web:before' : 'web:now', command: ['node', `${WORK}/site/server/server.mjs`], ready: '/healthz', least: c === 'sydney' ? 1 : 0,
            env: { API_ORIGIN: `http://127.0.0.1:${p.port + 1}`, PUBLIC_ORIGIN: `http://127.0.0.1:${EDGE}`, EDGE_SECRET, FILES_BASE: `http://127.0.0.1:${FILES}` },
          },
        },
        jobs: { city: { image: 'api:now', ...run, args: ['city', 'check'], env: job, retries: 3 }, backup: { image: 'api:now', ...run, args: ['backup', 'copied'], env: backup, retries: 0 }, update: { image: 'api:now', ...run, args: ['update', 'go'], env: update, retries: 0 } },
        images: { 'api:now': { env: { RELEASE } }, 'web:now': { env: { RELEASE } }, 'web:before': { env: { RELEASE: BEFORE } } },
        log: (l) => log(`${c}: ${l}`),
      });
    }
    w.clouds = clouds;
    w.cities = Object.fromEntries(Object.entries(PLACES).map(([c, p]) => [c, { ...p, cloud: clouds[c], api: `http://127.0.0.1:${p.port + 1}` }]));

    // ---- everything of Google's and Fastly's
    w.google = new Google({ port: GOOGLE, cities: w.cities, work: dirs, log: (l) => log(`Google: ${l}`), edge: { host: '127.0.0.1', port: EDGE }, cron: CRON });
    w.google.moved = (city, port) => { w.cables[`${city} line`].to = `127.0.0.1:${port}`; };
    const place = (c) => `projects/rehearsal/locations/${PLACES[c].region}`;
    w.google.has('sydney', 'tyrebiter', sydney, { cpus });
    if (melbourne) w.google.has('melbourne', 'tyrebiter', melbourne, { copyOf: `${place('sydney')}/clusters/tyrebiter`, cpus: copyCpus });
    for (const c of Object.keys(PLACES))
      for (const [n, at] of [['clock', 'process?lane=prompt'], ['chores', 'process?lane=chores'], ['sender', 'send']])
        w.google.jobs.set(c === 'sydney' ? n : `${n}-${c}`, { city: c, region: c === 'sydney' ? PLACES.sydney.region : 'asia-southeast1', path: at, state: c === 'sydney' ? 'ENABLED' : 'PAUSED' });
    for (const c of Object.keys(PLACES)) {
      const tail = c === 'sydney' ? '' : `-${c}`;
      w.google.secrets.set(`database-url${tail}`, address('tyrebiter_api', PLACES[c].db));
      w.google.secrets.set(`database-admin-url${tail}`, address('postgres', PLACES[c].db));
    }
    await w.google.start();
    // the website's files, where every version's are kept
    w.files = http.createServer((req, res) => {
      const f = path.join(`${WORK}/site/browser`, path.normalize(req.url));
      if (!f.startsWith(`${WORK}/site/browser`) || !fs.existsSync(f)) { res.writeHead(403); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
    });
    await new Promise((ok) => w.files.listen(FILES, '127.0.0.1', ok));

    // any auction of it working to go by (migration 176 holds nothing until there is), as there'd be on any other day
    const db = await w.db('sydney');
    await db.query(`insert into site_minutes (minute, looks, missed, bids, bids_failed, asked, door) select date_trunc('minute', now()) - n * interval '1 minute', 120, 0, 5, 0, 200, true from generate_series(0, 40) n on conflict (minute) do nothing`);
    // (and nothing about to close, however long ago the database they all begin with was made: everyone isn't moved with an auction about to)
    await db.query(`update lots set ends_at = ends_at + interval '4 hours' where status = 'live' and method = 'auction' and ends_at < now() + interval '4 hours'`);
    await clouds.sydney.start();
    await clouds.melbourne.start();
    const fronts = (c) => ({ api: `127.0.0.1:${PLACES[c].front}`, live: `127.0.0.1:${PLACES[c].front + 1}`, web: `127.0.0.1:${PLACES[c].front + 2}` });
    w.edge = mine(spawn('node', [`${ROOT}/tests/breaks/edge.mjs`], { env: { ...process.env, EDGE, EDGE_SECRET, CITIES: JSON.stringify({ sydney: fronts('sydney'), melbourne: fronts('melbourne') }) }, stdio: 'ignore' }));
    for (let i = 0; i < 150 && !(await fetch(`http://127.0.0.1:${EDGE}/api/home`).then((r) => r.ok, () => false)); i++) await sleep(200);

    w.lots = (await db.query(`select id from lots where status = 'live' and id > $1 order by id`, [LOT0])).rows.map((r) => Number(r.id));
    const [stores, buyers] = [Number(await w.one('sydney', 'select count(*) from stores')), Number(await w.one('sydney', 'select count(*) from profiles where authenticated_at is not null'))];
    w.buyers = [stores + 1, buyers - stores - 60];
    w.auctions = (await db.query(`select id from lots where status = 'live' and method = 'auction' and id > $1 and ends_at > now() + interval '2 hours' order by id limit 60`, [LOT0])).rows.map((r) => Number(r.id));
    return w;
  }

  /** What a job that seals copies, or opens one, is told of the other company and the keys. */
  sealing() {
    return this.elsewhere ? {
      Backup__OwnerKey: this.keys.owner.publicKey, Backup__CheckKey: this.keys.check.publicKey, Backup__Elsewhere__Url: `http://127.0.0.1:${ELSEWHERE}`, Backup__Elsewhere__Bucket: this.elsewhere.bucket,
      Backup__Elsewhere__KeyId: this.elsewhere.id, Backup__Elsewhere__Secret: this.elsewhere.secret, Backup__PartBytes: String(1 << 20),
    } : {};
  }

  /** One of the jobs, sent for the way the clock does it, and how it ended. */
  async job(city, name, args) {
    const at = `http://127.0.0.1:${GOOGLE}/run/v2/`, headers = { authorization: 'Bearer a-pass', 'content-type': 'application/json' };
    const e = (await (await fetch(`${at}projects/rehearsal/locations/${PLACES[city].region}/jobs/${name}:run`, { method: 'POST', headers, body: JSON.stringify({ overrides: { containerOverrides: [{ args }] } }) })).json()).metadata.name;
    for (const until = Date.now() + 240_000; Date.now() < until; await sleep(300)) {
      const now = this.clouds[city].executions.get(e);
      if (now?.completionTime) return { code: now.code, said: now.said };
    }
    return { code: null, said: 'it never ended' };
  }

  /** The image run by hand, by somebody with their own key and an empty database, and nothing of Google's. */
  async byHand(args, env) {
    const child = mine(spawn('dotnet', [DLL, ...args], { cwd: path.dirname(DLL), env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }));
    let said = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { said += d; for (const l of String(d).split('\n').filter(Boolean)) this.note(`by hand:   ${l}`); });
    return { code: await new Promise((ok) => child.on('close', ok)), said };
  }

  /** A Tyrebiter started on a database, on its own: how many things it says are for sale. */
  async alone(database) {
    const port = 5447, child = mine(spawn('dotnet', [DLL, '--urls', `http://127.0.0.1:${port}`], { cwd: path.dirname(DLL), env: { PATH: process.env.PATH, HOME: process.env.HOME, ASPNETCORE_ENVIRONMENT: 'Development', Logging__LogLevel__Default: 'Warning', Edge__Secret: EDGE_SECRET, Auth__JwtSecret: SECRET, ConnectionStrings__Database: database }, stdio: ['ignore', 'pipe', 'pipe'] }));
    let said = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { said += d; });
    const ask = (p) => fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'X-Edge-Secret': EDGE_SECRET }, signal: AbortSignal.timeout(20_000) });
    await this.until(() => ask('/healthz/ready').then((r) => r.ok, () => false), 90);
    const live = await ask('/api/home').then(async (r) => (await r.json()).total, (e) => { said += e.message; return null; });
    child.kill('SIGKILL');
    return { live, said: said.slice(-600) };
  }

  /** The database a city's servers use now. */
  async db(city) {
    const at = [...this.google?.clusters.values() ?? []].filter((c) => c.city === city && c.postgres).at(-1)?.postgres.port ?? PLACES[city].db;
    const c = new pgdriver.Client({ host: '127.0.0.1', port: at, user: 'postgres', database: 'tyrebiter' });
    c.on('error', () => {});
    await c.connect();
    this.clients.push(c);
    return c;
  }
  async one(city, sql, a = []) { const c = await this.db(city); try { return Object.values((await c.query(sql, a)).rows[0] ?? {})[0]; } finally { this.clients.splice(this.clients.indexOf(c), 1); await c.end().catch(() => {}); } }
  async rows(city, sql, a = []) { const c = await this.db(city); try { return (await c.query(sql, a)).rows; } finally { this.clients.splice(this.clients.indexOf(c), 1); await c.end().catch(() => {}); } }

  /** Asked for the way anybody would: on GitHub, from a phone. */
  async ask(what, more = {}) {
    const told = [];
    const code = await github({ TOKEN: 'a-pass', PROJECT: 'rehearsal', BUCKET: 'cities', CITIES: `sydney=${PLACES.sydney.region},melbourne=${PLACES.melbourne.region}`, BY: 'the rehearsal', POLL_MS: '500',
      RUN_URL: `http://127.0.0.1:${GOOGLE}/run/v2`, STORAGE_URL: `http://127.0.0.1:${GOOGLE}`, ...more }, [what], { say: (l) => { told.push(l); this.note(`GitHub: ${l}`); }, fetch: (a, h) => fetch(a, h), sleep: (ms) => sleep(Math.min(ms, 1000)) });
    return { code, told };
  }

  /** What a server in a city says of itself, asked straight (null: it doesn't answer, or it was going to sleep as it was asked). */
  async says(city) { return fetch(`${this.cities[city].api}/healthz/city`, { signal: AbortSignal.timeout(4000) }).then((r) => r.json()).catch(() => null); }

  /** All of it, unplugged: its servers, its database, and Google's own controls there. */
  async kill(city) {
    this.note(`${city} is unplugged`);
    this.cities[city].gone = true;
    for (const n of ['line', 'word', 'api', 'live', 'web']) this.cables[`${city} ${n}`].set('cut');
    this.clouds[city].die();
    for (const c of this.google.clusters.values()) if (c.city === city) await c.postgres?.stop('immediate');
  }

  /** Still going, but nothing gets in or out. */
  cutOff(city) {
    this.note(`${city} is cut off`);
    this.cities[city].gone = true;
    this.clouds[city].away = true;
    for (const n of ['line', 'word', 'api', 'live', 'web']) this.cables[`${city} ${n}`].set('cut');
  }

  /** And back, as it was when it went. */
  async back(city) {
    this.note(`${city} is back`);
    this.cities[city].gone = false;
    for (const n of ['line', 'word', 'api', 'live', 'web']) this.cables[`${city} ${n}`].set('ok');
    for (const c of this.google.clusters.values()) if (c.city === city && !c.postgres.up) { fs.rmSync(`${c.postgres.dir}/postmaster.pid`, { force: true }); await c.postgres.start(); }
    const cloud = this.clouds[city];
    if (cloud.dead) { cloud.ending = cloud.away = cloud.dead = false; for (const s of Object.values(cloud.services)) for (const r of s.revisions.values()) { r.state = 'gone'; if (cloud.kept(s) && s.applied.some((t) => t.revision === r.name && t.percent > 0)) void cloud.run(s, r); } }
    cloud.away = false;
  }

  async until(is, seconds) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) { if (await is()) return true; await sleep(200); }
    return false;
  }

  /** Told the moment something kept in the store they share is so: some of a move's steps are over between two looks. */
  reached(is, seconds) {
    return new Promise((done) => {
      const over = (so) => { clearTimeout(late); this.google.watching.delete(look); done(so); };
      const look = () => { if (is()) over(true); };
      const late = setTimeout(() => over(false), seconds * 1000);
      this.google.watching.add(look);
      look();
    });
  }

  async down() {
    this.edge?.kill();
    this.files?.close(); this.files?.closeAllConnections();
    for (const c of Object.values(this.clouds ?? {})) await c.stop();
    for (const c of this.clients) await c.end().catch(() => {});
    await this.google?.stop();
    this.elsewhere?.stop();
    for (const c of Object.values(this.cables)) await Promise.race([c.close(), sleep(500)]);
    fs.rmSync(`${WORK}/now`, { recursive: true, force: true });
  }
}
