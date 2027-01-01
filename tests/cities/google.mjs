// The rest of Google that looking after two cities needs, for rehearsing it here: AlloyDB's controls (with real Postgres behind them, one
// copying the other), the bucket both cities share, each city's clock, the secrets that say where a database is; and Fastly's list that says
// which city people are sent to. Each answers at its own published addresses, as much of them as the jobs in api/src/Tyrebiter.Api/Cities use.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { atEnd } from '../updates/tidy.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const BIN = process.env.PGBIN || '/usr/lib/postgresql/16/bin';
/** Postgres won't be run by root: as the one who can, when that's who we are. */
const AS = process.getuid?.() === 0 ? ['runuser', '-u', process.env.PGOWNER || 'postgres', '--'] : [];
/** One of Postgres's own programs. (Never waited for with everything stopped: the lines between the cities are carried by this process.) */
const pg = (name, args, { quiet = false } = {}) => new Promise((ok, no) => {
  const [command, ...rest] = [...AS, `${BIN}/${name}`, ...args];
  const p = spawn(command, rest, { stdio: quiet ? 'ignore' : ['ignore', 'pipe', 'pipe'] }), out = [];
  p.stdout?.on('data', (d) => out.push(d)); p.stderr?.on('data', (d) => out.push(d));
  p.on('error', no).on(quiet ? 'exit' : 'close', (code) => (code === 0 ? ok(Buffer.concat(out).toString().trim()) : no(new Error(`${name}: ${Buffer.concat(out).toString().trim() || code}`))));
});

/** One Postgres of its own: a database in one of the cities. */
export class Postgres {
  constructor(dir, port, log = () => {}) { Object.assign(this, { dir, port, log }); }

  async start() {
    await pg('pg_ctl', ['-D', this.dir, '-l', `${this.dir}.log`, '-w', '-t', '60', '-o', `-p ${this.port} -k /tmp -c listen_addresses=127.0.0.1`, 'start'], { quiet: true });
    this.up = true;
    this.rest ??= atEnd(() => this.up && process.kill(Number(fs.readFileSync(`${this.dir}/postmaster.pid`, 'utf8').split('\n')[0]), 'SIGQUIT'));
  }
  /** fast: everything it's done is written, and handed to whatever's copying it, first. immediate: it's as if it were unplugged. */
  async stop(how = 'fast') { if (this.up) await pg('pg_ctl', ['-D', this.dir, '-m', how, '-w', '-t', '60', 'stop'], { quiet: true }); this.up = false; }
  promote() { return pg('pg_ctl', ['-D', this.dir, '-w', '-t', '60', 'promote'], { quiet: true }); }
  one(sql) { return this.in('postgres', sql); }
  in(database, sql) { return pg('psql', ['-h', '/tmp', '-p', String(this.port), '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-Atqc', sql]); }

  /** A copy of another, from where that one can be reached (through a cable, so the line between them can be cut). */
  static async copy(dir, port, from, log) {
    await pg('pg_basebackup', ['-h', '127.0.0.1', '-p', String(from), '-U', 'postgres', '-D', dir, '-R', '-X', 'stream', '-c', 'fast']);
    return new Postgres(dir, port, log);
  }

  /** One with nothing in it at all, as anybody could make one anywhere. */
  static async fresh(dir, port, log) {
    await pg('initdb', ['-D', dir, '-U', 'postgres', '-A', 'trust', '--no-sync', '-E', 'UTF8'], { quiet: true });
    return new Postgres(dir, port, log);
  }

  /** From now on it copies another, having handed everything over to it. */
  follow(from) {
    fs.writeFileSync(`${this.dir}/standby.signal`, '');
    const conf = `${this.dir}/postgresql.auto.conf`;
    fs.writeFileSync(conf, `${fs.readFileSync(conf, 'utf8').split('\n').filter((l) => !/^primary_conninfo/.test(l)).join('\n')}\nprimary_conninfo = 'host=127.0.0.1 port=${from} user=postgres'\n`);
    if (AS.length) execFileSync('chown', [AS[2], `${this.dir}/standby.signal`, conf]);
  }
}

export class Google {
  /**
   * @param cities   { sydney: { region, clock: 'sydney' or where its clock is, cloud, api: its API's own address, db: its database's port, line: the
   *                 port that's reached at from the other city }, … }
   * @param clusters what's there to begin with: { 'sydney/tyrebiter': Postgres, … }
   */
  constructor({ port, cities, work, project = 'rehearsal', log = () => {}, edge, cron, switchMs = 1500 }) {
    Object.assign(this, { port, cities, work, project, log, edge, cron, switchMs });
    this.clusters = new Map(); this.backups = new Map(); this.operations = new Map(); this.objects = new Map(); this.secrets = new Map(); this.jobs = new Map(); this.asked = [];
    this.watching = new Set(); // (who's told the moment something's put in the store the cities share)
    this.next = 5450; this.taken = 0;
  }

  at(region) { return Object.keys(this.cities).find((c) => this.cities[c].region === region); }
  place(region) { return `projects/${this.project}/locations/${region}`; }

  /** A database that's there before anything begins. */
  has(city, name, postgres, { copyOf, cpus = 4 } = {}) {
    this.clusters.set(`${this.cities[city].region}/${name}`, { city, name, postgres, copyOf, cpus, state: 'READY', availability: copyOf ? 'ZONAL' : 'REGIONAL', continuous: !copyOf, nightly: !copyOf });
  }

  async start() {
    this.server = http.createServer({ keepAliveTimeout: 620_000 }, (req, res) => this.answer(req, res));
    await new Promise((ok) => this.server.listen(this.port, '127.0.0.1', ok));
    // each city's own clock: every minute, here more often
    this.ticking = setInterval(() => {
      for (const [name, j] of this.jobs) if (j.state === 'ENABLED') void fetch(`${this.cities[j.city].api}/api/cron/${j.path}`, { method: 'POST', headers: { Authorization: `Bearer ${this.cron}` }, signal: AbortSignal.timeout(50_000) })
        .then(async (r) => { j.last = { at: Date.now(), status: r.status, said: await r.json().catch(() => null) }; }, () => { j.last = { at: Date.now(), status: 0 }; void name; });
    }, 5_000);
  }

  async stop() {
    clearInterval(this.ticking);
    this.server?.closeAllConnections(); this.server?.close();
    for (const c of this.clusters.values()) await c.postgres?.stop('immediate').catch(() => {});
  }

  begin(what, work) {
    const name = `${this.place('here')}/operations/${Math.random().toString(36).slice(2)}`;
    const op = { name, done: false };
    this.operations.set(name, op);
    this.log(what);
    work().then((response) => { op.done = true; op.response = response ?? {}; }, (e) => { op.done = true; op.error = { code: 9, message: String(e.message).split('\n')[0] }; this.log(`${what}: ${op.error.message}`); });
    return { name, done: false };
  }

  async answer(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = []; for await (const d of req) parts.push(d);
    const raw = Buffer.concat(parts);
    const say = (o, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o)); };
    const no = (status, message) => say({ error: { code: status, message } }, status);
    const path = decodeURIComponent(url.pathname);
    this.asked.push(`${req.method} ${path}`);
    if (path.startsWith('/service/')) return this.fastly(req, path, raw, say, no);
    if (req.headers.authorization !== 'Bearer a-pass') return no(401, 'Request had invalid authentication credentials.');
    let m;
    if ((m = /^\/run(\/v2\/projects\/[^/]+\/locations\/([^/]+)\/.*)$/.exec(url.pathname))) {
      const city = this.at(m[2]);
      if (!city) return no(404, `Location ${m[2]} is not found`);
      // (a request that's been read already is given to it as it came)
      const again = Object.assign(Object.create(req), { url: m[1] + url.search, method: req.method, headers: req.headers, socket: req.socket, [Symbol.asyncIterator]: async function* () { yield raw; } });
      return raw.length || req.method !== 'GET' ? this.cities[city].cloud.admin(again, res) : this.cities[city].cloud.admin(Object.assign(again, { [Symbol.asyncIterator]: async function* () { /* nothing */ } }), res);
    }
    const body = raw.length && /json/.test(req.headers['content-type'] ?? '') ? JSON.parse(raw) : {};
    if (path.startsWith('/alloydb/')) return this.alloydb(req.method, path.slice('/alloydb/'.length), url.searchParams, body, say, no);
    if (path.startsWith('/storage/')) return this.read(path, say, no);
    if (path.startsWith('/upload/storage/')) return this.write(url.searchParams, raw, say, no);
    if (path.startsWith('/scheduler/')) return this.clocks(req.method, path, say, no);
    if (path.startsWith('/secret/')) return this.secret(req.method, path, body, say, no);
    return no(404, 'Not found');
  }

  // ---- the bucket both cities share

  read(path, say, no) {
    const o = this.objects.get(decodeURIComponent(path.split('/o/')[1]));
    return o ? say(o.body, 200, { 'x-goog-generation': String(o.generation) }) : no(404, 'No such object');
  }

  write(q, raw, say, no) {
    const name = q.get('name'), now = this.objects.get(name)?.generation ?? 0;
    if (q.has('ifGenerationMatch') && Number(q.get('ifGenerationMatch')) !== now) return no(412, 'At least one of the pre-conditions you specified did not hold.');
    const generation = Math.max(Date.now() * 1000, now + 1);
    this.objects.set(name, { body: raw, generation });
    for (const look of this.watching) look();
    return say({ name, generation: String(generation) });
  }

  kept(name) { const o = this.objects.get(name); return o ? JSON.parse(o.body) : null; }

  // ---- the clocks

  clocks(method, path, say, no) {
    const [, region, name, , verb] = /\/locations\/([^/]+)\/jobs\/([^/:]+)(:(\w+))?$/.exec(path) ?? [];
    const j = this.jobs.get(name);
    if (!j || j.region !== region) return no(404, 'Job not found.');
    const city = this.cities[j.city];
    if (city.gone && city.region === region) return no(503, 'The service is currently unavailable.');
    if (verb === 'pause') j.state = 'PAUSED';
    if (verb === 'resume') j.state = 'ENABLED';
    if (verb) this.log(`${name}: ${j.state}`);
    return say({ name: path, state: j.state });
  }

  // ---- the secrets that say where each database is

  secret(method, path, body, say, no) {
    const [, name, verb] = /\/secrets\/([^/:]+)(.*)$/.exec(path) ?? [];
    if (!this.secrets.has(name)) return no(404, `Secret [${name}] not found.`);
    if (verb === ':addVersion') { this.secrets.set(name, Buffer.from(body.payload.data, 'base64').toString()); this.log(`${name} has a new version`); return say({ name: `${path}/versions/2` }); }
    return say({ payload: { data: Buffer.from(this.secrets.get(name)).toString('base64') } });
  }

  // ---- the edge's list

  async fastly(req, path, raw, say, no) {
    if (req.headers['fastly-key'] !== 'a-key') return no(403, 'You are not authorized to perform this action');
    if (req.method === 'PUT') {
      const city = new URLSearchParams(raw.toString()).get('item_value');
      this.list = city;
      this.log(`the edge's list says ${city}`);
      // (it's a moment before every one of its machines has read it)
      setTimeout(() => { const q = http.request({ ...this.edge, method: 'MOVE', path: `/${city}` }); q.on('error', () => {}); q.end(); }, 1200);
    }
    // (slow, for whoever only wants to know: longer than it's waited for, and it's asked again)
    else for (const until = Date.now() + 9_500; this.slow;) { this.held = true; if (Date.now() > until) return no(503, 'Service Unavailable'); await sleep(100); }
    return this.list ? say({ item_key: path.split('/').pop(), item_value: this.list }) : no(404, 'Record not found');
  }

  // ---- the databases

  doc(key) {
    const c = this.clusters.get(key), [region, name] = key.split('/');
    return {
      name: `${this.place(region)}/clusters/${name}`, state: c.state, clusterType: c.copyOf ? 'SECONDARY' : 'PRIMARY', databaseVersion: 'POSTGRES_16', ...(c.copyOf ? { secondaryConfig: { primaryClusterName: c.copyOf } } : {}),
      continuousBackupConfig: { enabled: c.continuous }, automatedBackupPolicy: { enabled: c.nightly },
    };
  }

  machine(key) {
    const c = this.clusters.get(key);
    return { name: `${this.doc(key).name}/instances/primary`, state: 'READY', reconciling: !!c.busy, instanceType: c.copyOf ? 'SECONDARY' : 'PRIMARY', ipAddress: `127.0.0.1:${c.postgres.port}`, availabilityType: c.availability, machineConfig: { cpuCount: c.cpus } };
  }

  /** Until a copy has everything the one it copies has done. */
  async caughtUp(copy, of, ms = 30_000) {
    const at = await of.one('select pg_current_wal_flush_lsn()');
    for (const until = Date.now() + ms; (await copy.one(`select pg_last_wal_replay_lsn() >= '${at}'::pg_lsn`)) !== 't';) { if (Date.now() > until) throw new Error('The secondary cluster is too far behind.'); await sleep(50); }
  }

  gone(key) { return this.cities[this.clusters.get(key).city].gone; }

  async alloydb(method, path, q, body, say, no) {
    if (this.operations.has(path.replace(/^v1\//, ''))) return say(this.operations.get(path.replace(/^v1\//, '')));
    const [, region, rest] = /\/locations\/([^/]+)\/(.*)$/.exec(path) ?? [];
    const city = this.at(region);
    if (!city) return no(404, 'Location not found');
    if (this.cities[city].gone) return no(503, 'The service is currently unavailable.');
    let m;
    if (rest === 'clusters') return say({ clusters: [...this.clusters.keys()].filter((k) => k.startsWith(`${region}/`)).map((k) => this.doc(k)) });
    if (rest === 'clusters:createsecondary') {
      const key = `${region}/${q.get('clusterId')}`, of = body.secondaryConfig.primaryClusterName;
      if (this.clusters.has(key)) return no(409, 'Resource already exists');
      return say(this.begin(`${key} is to be a copy of ${of}`, async () => { await sleep(300); this.clusters.set(key, { city, name: q.get('clusterId'), copyOf: of, state: 'READY', availability: 'ZONAL', cpus: 0, continuous: false, nightly: false }); }));
    }
    if (rest === 'clusters:restore') {
      const key = `${region}/${body.clusterId}`, b = this.backups.get(body.backupSource?.backupName);
      if (!b) return no(404, 'Backup not found');
      if (b.region !== region) return no(400, 'The backup must be in the same region as the cluster.');
      return say(this.begin(`${key} is ${b.name}, put back`, async () => { await sleep(300); this.clusters.set(key, { city, name: body.clusterId, from: b, state: 'READY', availability: 'ZONAL', cpus: 0, continuous: false, nightly: false }); }));
    }
    if ((m = /^clusters\/([^/:]+)(?::(\w+))?$/.exec(rest))) return this.cluster(method, `${region}/${m[1]}`, m[2], q, body, say, no);
    if ((m = /^clusters\?/.exec(rest)) || (rest === 'clusters' && method === 'POST')) return no(400, 'Not here');
    if ((m = /^clusters\/([^/]+)\/instances(?:\/(\w+)|(:createsecondary))?$/.exec(rest))) return this.instance(method, `${region}/${m[1]}`, m[2], q, body, say, no);
    if (rest === 'backups' && method === 'GET') return say({ backups: [...this.backups.values()].filter((b) => b.region === region).map(({ name, createTime, sizeBytes, clusterName, displayName }) => ({ name, createTime, createCompletionTime: createTime, sizeBytes, clusterName, displayName, state: 'READY' })) });
    if (rest === 'backups' && method === 'POST') {
      const name = `${this.place(region)}/backups/${q.get('backupId')}`;
      const [, from, cluster] = /\/locations\/([^/]+)\/clusters\/(.+)$/.exec(body.clusterName);
      const c = this.clusters.get(`${from}/${cluster}`);
      if (!c) return no(404, 'Cluster not found');
      return say(this.begin(`a backup of ${from}/${cluster} is kept in ${region} as ${q.get('backupId')}`, async () => {
        const dir = `${this.work}/kept-${++this.taken}`;
        fs.rmSync(dir, { recursive: true, force: true });
        await pg('pg_basebackup', ['-h', '127.0.0.1', '-p', String(c.postgres.port), '-U', 'postgres', '-D', dir, '-X', 'stream', '-c', 'fast']);
        this.backups.set(name, { name, region, dir, clusterName: body.clusterName, displayName: body.displayName, createTime: new Date().toISOString(), sizeBytes: '65000000' });
      }));
    }
    if ((m = /^backups\/([^/]+)$/.exec(rest))) {
      const b = this.backups.get(`${this.place(region)}/${rest}`);
      if (!b) return no(404, 'Backup not found');
      if (method === 'DELETE') return say(this.begin(`${m[1]} is deleted`, async () => { this.backups.delete(b.name); fs.rmSync(b.dir, { recursive: true, force: true }); }));
      return say({ name: b.name, createTime: b.createTime, state: 'READY' });
    }
    return no(404, 'Not found');
  }

  cluster(method, key, verb, q, body, say, no) {
    const c = this.clusters.get(key);
    if (!c) return no(404, `Cluster ${key} not found`);
    const other = [...this.clusters.entries()].find(([k]) => c.copyOf === `${this.place(k.split('/')[0])}/clusters/${k.split('/')[1]}`);
    if (method === 'GET') return say(this.doc(key));
    if (method === 'DELETE' && this.failDelete) { this.failDelete = false; return no(403, "Permission 'alloydb.clusters.delete' denied"); }
    if (method === 'DELETE') return say(this.begin(`${key} is deleted`, async () => { await c.postgres?.stop('immediate'); if (c.postgres) fs.rmSync(c.postgres.dir, { recursive: true, force: true }); this.clusters.delete(key); }));
    if (method === 'PATCH') return say(this.begin(`${key} is changed`, async () => { if (body.continuousBackupConfig) c.continuous = body.continuousBackupConfig.enabled; if (body.automatedBackupPolicy) c.nightly = body.automatedBackupPolicy.enabled; }));
    if (c.state !== 'READY') return no(400, `Cluster is in state ${c.state}`);
    if (c.busy) return no(400, 'The instance has an operation in progress.');
    if (verb === 'switchover') {
      if (!c.copyOf) return no(400, 'Switchover is only supported on a secondary cluster.');
      if (!other || this.gone(other[0])) return no(400, 'The primary cluster is not reachable.');
      const was = other[1];
      if (this.failSwitch) { this.failSwitch = false; c.state = was.state = 'MAINTENANCE'; return say(this.begin(`${key} and ${other[0]} are changing places`, async () => { await sleep(1500); c.state = was.state = 'READY'; throw new Error('Switchover failed: the primary cluster did not quiesce in time.'); })); }
      c.state = was.state = 'MAINTENANCE';
      return say(this.begin(`${key} and ${other[0]} are changing places`, async () => {
        await sleep(this.switchMs / 2);
        // (the city it was in has gone since: this one's still only a copy)
        try { if (this.gone(other[0])) throw new Error('The primary cluster is not reachable.'); await this.caughtUp(c.postgres, was.postgres); }
        catch (e) { c.state = was.state = 'READY'; throw e; }
        await was.postgres.stop('fast');
        await sleep(300);
        await c.postgres.promote();
        was.postgres.follow(this.cities[c.city].line);
        await was.postgres.start();
        await sleep(this.switchMs / 2);
        was.copyOf = `${this.place(key.split('/')[0])}/clusters/${c.name}`; was.continuous = was.nightly = false;
        c.copyOf = undefined;
        c.state = was.state = 'READY';
      }));
    }
    if (verb === 'promote') {
      if (!c.copyOf) return no(400, 'The cluster is already a primary.');
      c.state = 'PROMOTING';
      return say(this.begin(`${key} is let go of`, async () => { await sleep(this.switchMs); await c.postgres.promote(); c.copyOf = undefined; c.state = 'READY'; }));
    }
    return no(404, 'Not found');
  }

  instance(method, key, name, q, body, say, no) {
    const c = this.clusters.get(key);
    if (!c) return no(404, `Cluster ${key} not found`);
    if (method === 'GET') return c.postgres ? say(this.machine(key)) : no(404, 'Instance not found');
    // (it takes a while, with a moment's pause as it goes over to the new one; and nothing else is begun meanwhile)
    if (method === 'PATCH' && c.busy) return no(400, 'The instance has an operation in progress.');
    if (method === 'PATCH') {
      c.busy = true;
      return say(this.begin(`${key} is made ${body.machineConfig.cpuCount} processors`, async () => {
        try {
          await sleep(this.sizeMs ?? 300);
          await c.postgres.stop('fast');
          await c.postgres.start();
          c.cpus = body.machineConfig.cpuCount;
          c.availability = body.availabilityType ?? c.availability;
        } finally { c.busy = false; }
      }));
    }
    return say(this.begin(`${key}'s machine is made`, async () => {
      // (each in a folder of our own naming: what it's called was typed by whoever asked for it)
      const port = this.next++, dir = `${this.work}/at-${port}`;
      fs.rmSync(dir, { recursive: true, force: true });
      if (c.copyOf) {
        const [, region, of] = /\/locations\/([^/]+)\/clusters\/(.+)$/.exec(c.copyOf);
        c.postgres = await Postgres.copy(dir, port, this.cities[this.at(region)].line, this.log);
        void of;
      } else {
        execFileSync('cp', ['-a', c.from.dir, dir]);
        c.postgres = new Postgres(dir, port, this.log);
      }
      await c.postgres.start();
      c.cpus = body.machineConfig.cpuCount;
      c.availability = body.availabilityType ?? c.availability;
      // (the line to a city goes to the one it uses, never to one that's only being looked through)
      if (!c.name.startsWith('check-')) this.moved?.(c.city, port);
    }));
  }
}

export const digest = (text) => createHash('sha256').update(text).digest('hex');
export { pg, sleep, spawn };
