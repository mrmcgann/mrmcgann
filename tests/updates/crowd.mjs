// People on the site while it's updated: browsing, watching prices, bidding, and one who's had a page open since before it started.
// Everything goes through the stand-in edge (tests/breaks/edge.mjs), as it would through Fastly, and everything that comes back is held to
// what a person would notice: an answer that isn't one, a page that isn't whole, a script that isn't there, a wait.
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { STEADY, oldBy } from '../../src/lib/steady.ts';
import { chance, pick, popular, tokenFor, uid } from '../load/lib.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const address = () => `${1 + pick(222)}.${pick(256)}.${pick(256)}.${1 + pick(254)}`;

export class Crowd {
  /** @param at the edge's address; @param lots the listings for sale; @param auctions the ones that can be bid on; @param buyers how many members can bid, from which number */
  constructor({ at, lots, auctions, buyers: [from, many], secret, people = 14 }) {
    Object.assign(this, { at: new URL(at), lots, auctions, from, many, secret, people });
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 4096 });
    this.seen = []; // { t, what, status, ms, wrong, kept }
    this.bids = new Map(); // listing → the highest anybody was told they'd bid
    this.oldFiles = null;
  }

  call(method, path, { member, body, accept = 'application/json', timeout = 35_000, headers: more } = {}) {
    return new Promise((done) => {
      const text = body === undefined ? null : JSON.stringify(body);
      const headers = { Accept: accept, 'User-Agent': 'Mozilla/5.0 (rehearsal)', 'Fastly-Client-IP': address(), Host: this.at.host };
      if (member) headers.Authorization = `Bearer ${member}`;
      if (text !== null) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Idempotency-Key': randomUUID() }, more);
      const from = performance.now();
      const say = (status, text = '', why, h = {}) => done({ status, text, ms: performance.now() - from, why, headers: h });
      const req = http.request({ host: this.at.hostname, port: this.at.port, method, path, headers, agent: this.agent, timeout }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d)).on('end', () => say(res.statusCode, Buffer.concat(parts).toString(), undefined, res.headers)).on('error', () => say(0, '', 'cut off'));
      });
      req.on('timeout', () => req.destroy(new Error('no answer in time'))).on('error', (e) => say(0, '', e.code || e.message));
      req.end(text ?? undefined);
    });
  }

  note(what, r, wrong) {
    // (what anyone would call wrong: no answer, our own "we couldn't", or a copy so old the page says when it's from. One from a moment ago
    // looks like any other, and is what the edge gives in a rush anyway: those are only counted)
    const old = oldBy(r.headers?.['x-old-copy'], r.headers?.age);
    const bad = wrong ?? (r.status === 0 ? `no answer (${r.why})` : r.status >= 500 ? `${r.status}` : old >= STEADY.old * 60 ? 'an old copy' : null);
    this.seen.push({ t: Date.now(), what, status: r.status, ms: r.ms, wrong: bad, kept: old > 0 });
    return r;
  }

  lot() { return this.lots[popular(this.lots.length)]; }

  /** A page, whole, and the files it names. */
  async page(path, what) {
    const r = await this.call('GET', path, { accept: 'text/html' });
    this.note(what, r, r.status === 200 && !(r.text.includes('</html>') && r.text.includes('<main')) ? 'not a whole page' : undefined);
    if (r.status !== 200) return r;
    const files = [...new Set([...r.text.matchAll(/(?:src|href)="\/?((?:main|chunk|styles|polyfills)-[\w-]+\.(?:js|css))"/g)].map((m) => m[1]))];
    for (const f of files.slice(0, 1).concat(files.slice(1).filter(() => chance() < 0.3)).slice(0, 4)) await this.file(`/${f}`);
    return r;
  }

  async file(path, what = 'a script or style') {
    const f = await this.call('GET', path, { accept: '*/*' });
    this.note(what, f, f.status === 200 && !f.text.startsWith('<!') && f.text.length > 0 ? undefined : f.status === 200 ? "a page where a script should be" : `${path}: ${f.status}`);
  }

  async browse() {
    const r = chance();
    if (r < 0.25) await this.page(`/lot/${this.lot()}`, 'a page: a listing');
    else if (r < 0.4) await this.page(['/', '/auctions', '/auctions?cat=cars', '/auctions?cat=motorbikes', '/sell', '/help', '/stores'][pick(7)], 'a page');
    else if (r < 0.65) this.note('a search', await this.call('GET', `/api/lots/search?cat=${['cars', 'motorbikes', 'boats', 'trucks'][pick(4)]}&max=${5000 * (1 + pick(12))}`));
    else if (r < 0.9) this.note('a listing', await this.call('GET', `/api/lots/${this.lot()}`));
    else this.note('the home page', await this.call('GET', '/api/home'));
  }

  /** Somebody with an auction open: told as the price changes, and asking again. */
  async follow() {
    const id = this.auctions[popular(this.auctions.length)];
    let rev = 0;
    for (let go = 0; go < 4 && this.going; go++) {
      const r = this.note('a price as it changes', await this.call('GET', `/api/live?l=${id}.${rev}`));
      if (r.status !== 200) return sleep(1000);
      rev = JSON.parse(r.text).lots[0]?.rev ?? rev;
    }
  }

  async bid() {
    const who = this.from + pick(this.many);
    const member = tokenFor(uid(who), this.secret);
    this.note('who I am', await this.call('GET', '/api/me', { member }));
    const id = this.auctions[popular(this.auctions.length)];
    const now = this.note('a live price', await this.call('GET', `/api/lots/${id}/live`));
    if (now.status !== 200) return;
    const l = JSON.parse(now.text);
    if (l?.status !== 'live') return;
    const price = Number(l.current_bid), step = price < 200 ? 1 : price < 1000 ? 5 : price < 5000 ? 10 : price < 25000 ? 50 : 100;
    const max = (Number(l.bid_count) === 0 ? Math.max(price, 1) : price + step) + step * pick(6);
    const r = this.note('a bid', await this.call('POST', '/api/bid', { member, body: { lotId: id, max, auto: chance() < 0.4 } }));
    if (r.status !== 200) return;
    // (what somebody's told they've bid has to be there afterwards, whichever version took it)
    const said = JSON.parse(r.text);
    if (said.live) this.bids.set(id, Math.max(this.bids.get(id) ?? 0, Number(said.live.current_bid)));
  }

  /** Somebody who's had a page open since before it began: it goes on asking for its own version's scripts, and the API what it always did. */
  async left() {
    if (!this.oldFiles?.length) return sleep(500);
    await this.file(`/${this.oldFiles[pick(this.oldFiles.length)]}`, "an open page's own script");
    await sleep(400);
  }

  start(oldFiles) {
    this.oldFiles = oldFiles;
    this.going = true;
    const doing = [() => this.follow(), () => this.follow(), () => this.follow(), () => this.left(), () => this.bid(), () => this.bid()];
    this.all = Array.from({ length: this.people }, async (_, i) => {
      while (this.going) {
        await (doing[i]?.() ?? this.browse());
        await sleep(100 + pick(500));
      }
    });
  }

  async stop() {
    this.going = false;
    await Promise.all(this.all);
    this.agent.destroy();
  }

  /** How it was for everyone between two moments. */
  said(from = 0, to = Infinity) {
    const s = this.seen.filter((x) => x.t >= from && x.t < to), wrong = s.filter((x) => x.wrong);
    const kinds = {};
    for (const x of wrong) { const k = `${x.what}: ${x.wrong}`; kinds[k] = (kinds[k] ?? 0) + 1; }
    const times = (what) => s.filter((x) => what.test(x.what) && !x.wrong).map((x) => x.ms).sort((a, b) => a - b);
    const at = (t, p) => (t.length ? Math.round(t[Math.min(t.length - 1, Math.floor(t.length * p))]) : null);
    const api = times(/^a (?:search|listing|live price)$|^the home page$|^who I am$/), bids = times(/^a bid$/);
    return { asked: s.length, wrong: wrong.length, kinds, kept: s.filter((x) => x.kept && !x.wrong).length, api: [at(api, 0.5), at(api, 0.95), at(api, 1)], bids: [at(bids, 0.5), at(bids, 0.95), at(bids, 1)], bidsMade: bids.length };
  }
}
