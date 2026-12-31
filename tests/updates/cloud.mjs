// Google Cloud Run, for rehearsing updates here: enough of its Admin API (v2) for the updater to change three services and run two
// jobs, with the real servers behind it. Each version of a service is a process of its own; who's sent to which goes by its share, one
// request at a time; a version with a tag answers at an address of its own; one with nobody on it is told to stop (SIGTERM) and, ten
// seconds later, stopped. And it counts what each answered (Cloud Monitoring v3), which it says a little late, as Google does.
//
// A service that's kept at no servers (`scaling.minInstanceCount` 0) is asleep until somebody asks it for something, and again once nobody has
// for a while: how the backup city's are (tests/cities). What it's kept at is shared among its versions by how many people each has, so one that
// nobody's on yet sleeps too, unless it has some of its own (`template.scaling.minInstanceCount`).
//
//   const cloud = new Cloud({ services, jobs, images }); await cloud.start(); … await cloud.stop();
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mine } from './tidy.mjs';

const LATEST = 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const last = (name) => String(name ?? '').split('/').pop();
/** What it's run with, as it is when it's started (a secret's newest, say). */
const given = (env) => (typeof env === 'function' ? env() : env);

export class Cloud {
  /**
   * @param services { api: { command: [..], ready: '/healthz/ready', env: {..}, image }, … }: what each one's servers are run with
   * @param jobs     { database: { command, env, image, args }, … }
   * @param images   { name: { env: {..}, command: { web: [..] } } }: what's in each image: its version, what's wrong with it, and what it runs
   *                 where that isn't the service's own
   * @param logs     where to keep what each server says, as the start of a file's name; nowhere without it
   */
  constructor({ services, jobs, images, port = 5300, behind = 5_000, log = () => {}, place = 'projects/rehearsal/locations/here', idleMs = 30_000, logs }) {
    Object.assign(this, { images, port, behind, log, place, idleMs, logs });
    this.next = port + 100;
    this.services = {}; this.jobs = {}; this.operations = new Map(); this.executions = new Map(); this.servers = []; this.children = new Set();
    let at = port + 1;
    for (const [name, s] of Object.entries(services)) {
      this.services[name] = {
        name, ...s, port: at++, tags: new Map(), revisions: new Map(), made: 0, applied: [], counts: new Map(),
        doc: { name: `${this.place}/services/${name}`, etag: '1', template: { containers: [{ image: s.image }] }, traffic: [{ type: LATEST, percent: 100 }], annotations: {}, scaling: { minInstanceCount: s.least ?? 1 } },
      };
    }
    for (const [name, j] of Object.entries(jobs)) this.jobs[name] = { name, ...j };
  }

  async start() {
    await this.listen(this.port, (req, res) => this.admin(req, res));
    for (const s of Object.values(this.services)) {
      s.uri = `http://127.0.0.1:${s.port}`;
      const r = this.make(s);
      if (this.kept(s)) await this.run(s, r);
      s.doc.latestReadyRevision = r.full;
      s.applied = [{ revision: r.name, percent: 100 }];
      await this.listen(s.port, (req, res) => this.pass(s, null, req, res));
    }
  }

  /** Whether its servers are kept going when nobody's asking. */
  kept(s) { return (s.doc.scaling?.minInstanceCount ?? 0) > 0; }

  /** And whether one version's are: its share of the service's, or its own. */
  keeps(s, r) {
    return (this.kept(s) && s.applied.some((t) => t.revision === r.name && t.percent > 0)) || ((r.template.scaling?.minInstanceCount ?? 0) > 0 && this.wanted(s, r));
  }

  /** Back to sleep once nobody's asked for anything for a while. */
  rest(s) {
    clearTimeout(s.resting);
    const tired = () => [...s.revisions.values()].filter((r) => r.state === 'up' && !this.keeps(s, r));
    if (this.ending || ![...s.revisions.values()].some((r) => ['up', 'starting', 'new'].includes(r.state) && !this.keeps(s, r))) return;
    s.resting = setTimeout(() => {
      if (this.ending) return;
      if (Date.now() - (s.asked ?? 0) < this.idleMs) return this.rest(s);
      for (const r of tired()) { r.state = 'stopping'; this.log(`${r.name} has gone to sleep`); r.child.kill('SIGTERM'); }
    }, this.idleMs);
    s.resting.unref();
  }

  /** Everything here stops dead, and can't be asked for anything: the whole region's gone. */
  die() {
    this.ending = this.away = this.dead = true;
    for (const c of this.children) c.kill('SIGKILL');
  }

  async stop() {
    this.ending = true;
    for (const s of this.servers) { s.close(); s.closeAllConnections(); }
    for (const c of this.children) c.kill('SIGKILL');
    await sleep(100);
  }

  listen(port, handle) {
    const server = http.createServer({ keepAliveTimeout: 620_000 }, handle); // (as long as Google's own)
    this.servers.push(server);
    return new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  }

  // ---- versions

  make(s) {
    const name = `${s.name}-${String(++s.made).padStart(5, '0')}-${Math.random().toString(36).slice(2, 5)}`;
    const r = { name, full: `${s.doc.name}/revisions/${name}`, template: structuredClone(s.doc.template), state: 'new', waiting: [], open: 0 };
    s.revisions.set(name, r);
    s.doc.latestCreatedRevision = r.full;
    return r;
  }

  /** Its server, started and answering, or null when it won't. */
  run(s, r) {
    if (r.state === 'up' || r.state === 'starting') return r.starting;
    r.state = 'starting';
    r.port = this.next++;
    const c = r.template.containers[0];
    const env = { ...process.env, ...given(s.env), ...Object.fromEntries((c.env ?? []).map((e) => [e.name, e.value])), ...(this.images[c.image]?.env ?? {}), PORT: String(r.port), K_REVISION: r.name, K_SERVICE: s.name };
    const command = this.images[c.image]?.command?.[s.name] ?? s.command;
    const child = mine(spawn(command[0], command.slice(1).map((x) => x.replace('$PORT', r.port)), { cwd: s.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }));
    this.children.add(child);
    r.child = child;
    const said = [];
    const hear = (d) => { said.push(String(d)); if (this.logs) fs.appendFile(`${this.logs}-${r.name}.log`, `${new Date().toISOString().slice(11, 23)} ${d}`, () => {}); if (this.loud) process.stdout.write(`[${r.name}] ${d}`); };
    child.stdout.on('data', hear); child.stderr.on('data', hear);
    child.on('exit', (code, signal) => {
      this.children.delete(child);
      const was = r.state;
      r.state = 'gone';
      r.last = said.join('').slice(-2000);
      // (one that's crashed with people on it is started again, as Google does)
      if (was === 'up' && !this.ending && this.wanted(s, r)) { this.log(`${r.name} stopped by itself (${signal ?? code}): starting it again`); void this.run(s, r); }
    });
    r.starting = (async () => {
      const until = Date.now() + (s.startMs ?? 60_000);
      while (Date.now() < until && r.state === 'starting') {
        const ok = await fetch(`http://127.0.0.1:${r.port}${s.ready}`, { signal: AbortSignal.timeout(2000) }).then((x) => x.status === 200, () => false);
        if (ok) { r.state = 'up'; r.waiting.splice(0).forEach((f) => f()); return r; }
        await sleep(100);
      }
      if (r.state === 'starting') child.kill('SIGKILL');
      return null;
    })();
    return r.starting;
  }

  wanted(s, r) {
    return s.applied.some((t) => t.revision === r.name && (t.percent > 0 || t.tag)) || s.doc.latestCreatedRevision === r.full && r.state === 'starting';
  }

  /** Whoever nobody's sent to any more is told to stop, and stopped ten seconds later if it hasn't. */
  idle(s) {
    for (const r of s.revisions.values()) {
      if (r.state !== 'up' || this.wanted(s, r)) continue;
      r.state = 'stopping';
      const { child } = r;
      this.log(`${r.name} has nobody on it: told to stop`);
      child.kill('SIGTERM');
      const late = setTimeout(() => { this.log(`${r.name} was still going after ten seconds: stopped`); this.late = (this.late ?? 0) + 1; child.kill('SIGKILL'); }, 10_000);
      child.on('exit', () => clearTimeout(late));
    }
  }

  // ---- people

  pick(s, tag) {
    if (tag) return s.revisions.get(s.applied.find((t) => t.tag === tag)?.revision);
    let at = Math.random() * 100;
    for (const t of s.applied) if ((at -= t.percent) < 0) return s.revisions.get(t.revision);
    return s.revisions.get(s.applied[0].revision);
  }

  async pass(s, tag, req, res) {
    if (this.dead) return req.socket.destroy();
    s.asked = Date.now();
    const r = this.pick(s, tag);
    if (!r) { res.writeHead(404); return res.end(); }
    if (r.state !== 'up') {
      if (r.state === 'gone' || r.state === 'new') void this.run(s, r);
      // (Google holds what's come while one starts)
      await Promise.race([new Promise((ok) => r.waiting.push(ok)), sleep(10_000)]);
    }
    const count = (status) => {
      const minute = Math.floor(Date.now() / 1000);
      const key = `${r.name} ${minute}`;
      const c = s.counts.get(key) ?? { at: Date.now(), revision: r.name, asked: 0, failed: 0 };
      c.asked++; if (status >= 500) c.failed++;
      s.counts.set(key, c);
    };
    const up = http.request({ host: '127.0.0.1', port: r.port, path: req.url, method: req.method, headers: req.headers, agent: false }, (a) => {
      count(a.statusCode);
      res.writeHead(a.statusCode, a.headers);
      a.pipe(res);
      a.on('error', () => res.destroy());
    });
    up.on('error', () => { if (!req.gone) count(503); if (!res.headersSent) res.writeHead(503); res.end(); });
    res.on('close', () => { if (!res.writableEnded) { req.gone = true; up.destroy(); } });
    req.pipe(up);
  }

  // ---- what the updater asks

  service(s) {
    const statuses = s.applied.map((t) => ({ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: t.revision, percent: t.percent, ...(t.tag ? { tag: t.tag, uri: `http://127.0.0.1:${s.tags.get(t.tag)}` } : {}) }));
    return { ...s.doc, uri: s.uri, trafficStatuses: statuses, reconciling: false, terminalCondition: s.failed ? { type: 'Ready', state: 'CONDITION_FAILED', message: s.failed } : { type: 'Ready', state: 'CONDITION_SUCCEEDED' } };
  }

  begin(work) {
    const name = `${this.place}/operations/${Math.random().toString(36).slice(2)}`;
    const op = { name, done: false };
    this.operations.set(name, op);
    work().then(() => { op.done = true; }, (e) => { op.done = true; op.error = { code: 9, message: e.message }; });
    return { name, done: false };
  }

  async change(s, body, mask) {
    if (mask.includes('annotations')) s.doc.annotations = body.annotations ?? {};
    if (mask.some((m) => m.startsWith('scaling'))) {
      s.doc.scaling = { ...s.doc.scaling, ...body.scaling };
      this.log(`${s.name}: ${this.kept(s) ? `${s.doc.scaling.minInstanceCount} kept going` : 'none kept going'}`);
      if (this.kept(s)) for (const t of s.applied) if (t.percent > 0) void this.run(s, s.revisions.get(t.revision));
      this.rest(s);
    }
    let r = null;
    if (mask.includes('template') && JSON.stringify(body.template) !== JSON.stringify(s.doc.template)) {
      s.doc.template = body.template;
      r = this.make(s);
      this.log(`${s.name}: ${r.name} is ${body.template.containers[0].image}`);
      this.rest(s);
      if (!(await this.run(s, r))) {
        s.failed = `Revision '${r.name}' is not ready and cannot serve traffic. The user-provided container failed to start and listen on the port defined provided by the PORT=${r.port} environment variable within the allocated timeout.`;
        throw new Error(s.failed);
      }
      s.failed = null;
      s.doc.latestReadyRevision = r.full;
    }
    if (mask.includes('traffic')) {
      const want = body.traffic.map((t) => ({ revision: t.type === LATEST ? last(s.doc.latestReadyRevision) : t.revision, percent: t.percent ?? 0, tag: t.tag }));
      if (want.reduce((n, t) => n + t.percent, 0) !== 100) throw new Error('Traffic percentages must add up to 100');
      for (const t of want) {
        const to = s.revisions.get(t.revision);
        if (!to) throw new Error(`Revision '${t.revision}' not found`);
        if ((t.percent || t.tag) && !['up', 'starting'].includes(to.state)) void this.run(s, to);
        if (t.tag && !s.tags.has(t.tag)) {
          const port = this.next++;
          s.tags.set(t.tag, port);
          await this.listen(port, (req, res) => this.pass(s, t.tag, req, res));
        }
      }
      s.doc.traffic = body.traffic;
      // (it's a moment before everyone's sent where they should be)
      await sleep(300);
      s.applied = want;
      this.log(`${s.name}: ${want.map((t) => `${t.revision} ${t.percent}%${t.tag ? ` (${t.tag})` : ''}`).join(', ')}`);
      this.changed?.(s.name, want);
      setTimeout(() => this.idle(s), 200);
    }
  }

  runJob(name, args, e = { name: `${this.place}/jobs/${name}/executions/${name}-${Math.random().toString(36).slice(2, 7)}`, tries: 0 }) {
    const j = this.jobs[name];
    this.executions.set(e.name, e);
    const child = mine(spawn(j.command[0], [...j.command.slice(1), ...(args ?? j.args)], { cwd: j.cwd, env: { ...process.env, ...given(j.env), ...(this.images[j.image]?.env ?? {}), CLOUD_RUN_TASK_ATTEMPT: String(e.tries) }, stdio: ['ignore', 'pipe', 'pipe'] }));
    this.children.add(child);
    e.child = child;
    e.said ??= '';
    const hear = (d) => { e.said += d; for (const l of String(d).split('\n').filter(Boolean)) this.log(`  [${name}] ${l}`); };
    child.stdout.on('data', hear); child.stderr.on('data', hear);
    child.on('exit', (code) => {
      this.children.delete(child);
      // (one that's stopped is started again, as many times as it's set up to be)
      if (code !== 0 && e.tries < (j.retries ?? 0) && !this.ending) { e.tries++; this.log(`  [${name}] stopped (${code ?? 'killed'}): started again`); return void setTimeout(() => this.runJob(name, args, e), 500); }
      e.code = code; e.completionTime = new Date().toISOString();
      if (code === 0) e.succeededCount = 1; else e.failedCount = 1;
      e.done?.(code);
    });
    return e;
  }

  async admin(req, res) {
    if (this.dead) return req.socket.destroy();
    const url = new URL(req.url, 'http://x');
    const parts = []; for await (const d of req) parts.push(d);
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : null;
    const say = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const no = (status, message) => say({ error: { code: status, message } }, status);
    if (this.away) return no(503, 'The service is currently unavailable.');
    if (req.headers.authorization !== 'Bearer a-pass') return no(401, 'Request had invalid authentication credentials.');
    if (url.pathname.startsWith('/v3/')) return say(this.counted(url.searchParams));
    const path = decodeURIComponent(url.pathname.slice('/v2/'.length));
    let m;
    if (this.operations.has(path)) return say(this.operations.get(path));
    if (this.executions.has(path)) {
      const { name, completionTime, succeededCount, failedCount } = this.executions.get(path);
      return say({ name, completionTime, succeededCount, failedCount });
    }
    if ((m = /\/services\/(\w+)\/revisions\/([\w-]+)$/.exec(path))) {
      const r = this.services[m[1]]?.revisions.get(m[2]);
      return r ? say({ name: r.full, containers: r.template.containers }) : no(404, `Resource '${m[2]}' was not found`);
    }
    if ((m = /\/services\/(\w+)$/.exec(path))) {
      const s = this.services[m[1]];
      if (!s) return no(404, `Resource '${m[1]}' was not found`);
      if (req.method === 'GET') return say(this.service(s));
      if (body.etag !== s.doc.etag) return no(409, 'Conflict for resource: the version was out of date.');
      s.doc.etag = String(Number(s.doc.etag) + 1);
      return say(this.begin(() => this.change(s, body, (url.searchParams.get('updateMask') ?? '').split(','))));
    }
    if ((m = /\/jobs\/(\w+)(:run)?$/.exec(path))) {
      const j = this.jobs[m[1]];
      if (!j) return no(404, `Resource '${m[1]}' was not found`);
      if (m[2]) { const e = this.runJob(m[1], body?.overrides?.containerOverrides?.[0]?.args); return say({ name: `${this.place}/operations/run`, metadata: { name: e.name } }); }
      if (req.method === 'PATCH') { j.image = body.template.template.containers[0].image; return say(this.begin(async () => {})); }
      return say({ name: `${this.place}/jobs/${m[1]}`, template: { template: { containers: [{ image: j.image }] } } });
    }
    return no(404, 'Not found');
  }

  /** What each version answered, but for the last few seconds. */
  counted(q) {
    const filter = q.get('filter');
    const [, service] = /service_name="([^"]+)"/.exec(filter), [, revision] = /revision_name="([^"]+)"/.exec(filter);
    const from = Date.parse(q.get('interval.startTime')), to = Math.min(Date.parse(q.get('interval.endTime')), Date.now() - this.behind);
    let asked = 0, failed = 0;
    for (const c of this.services[service].counts.values()) if (c.revision === revision && c.at >= from && c.at < to) { asked += c.asked; failed += c.failed; }
    const series = (cls, n) => ({ metric: { labels: { response_code_class: cls } }, points: [{ value: { int64Value: String(n) } }] });
    return { timeSeries: [series('2xx', asked - failed), series('5xx', failed)] };
  }

  /** How many in a hundred are on each image of a service. */
  on(name) {
    const s = this.services[name];
    return Object.fromEntries(s.applied.filter((t) => t.percent > 0).map((t) => [s.revisions.get(t.revision).template.containers[0].image, t.percent]));
  }
}
