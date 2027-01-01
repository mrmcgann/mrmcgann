// A small town's worth of people on the site, doing what people do there at an ordinary pace: looking round, searching, opening listings, bidding,
// logging in, asking sellers things, having a code sent and typing it in. Everything goes through the stand-in edge (tests/breaks/edge.mjs), as it
// would through Fastly, from the website and from both apps. They're what Early warning goes by, so what's broken here only shows in what they do.
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { chance, pick, popular, tokenFor, uid } from '../load/lib.mjs';

// how often each thing's done in a minute, by all of them together, on an ordinary day
export const PACE = { visit: 40, page: 24, look: 12, search: 50, listing: 50, mine: 24, bid: 12, login: 5, code: 2, ask: 2 };

// where they are: most on the website, the rest in the apps, each known by how its requests say they're from
const FROM = [[0.6, 'Mozilla/5.0 (rehearsal)'], [0.25, 'Tyrebiter/1 CFNetwork/1568.200.51 Darwin/24.1.0'], [0.15, 'okhttp/5.1.0']];
const address = () => `${1 + pick(222)}.${pick(256)}.${pick(256)}.${1 + pick(254)}`;

export class Town {
  busy = 1; //      how many people are about: 1 is an ordinary hour, 0 is three in the morning
  button = true; // whether the bid button does anything
  codes = true; //  whether codes arrive

  /** @param at the edge's address; @param auctions the listings that can be bid on; @param buyers [from, how many]: the members who can; @param people those who've a password: [{ email, password, device }] */
  constructor({ at, lots, auctions, buyers: [from, many], secret, people }) {
    Object.assign(this, { at: new URL(at), lots, auctions, from, many, secret, people });
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 512 });
    this.did = {}; // what → { asked, refused, failed }
    this.flying = 0;
    this.owed = Object.fromEntries(Object.keys(PACE).map((k) => [k, Math.random()]));
    this.others = [];
  }

  call(method, path, { member, body, accept = 'application/json', device, from, ua, origin, timeout = 40_000 } = {}) {
    return new Promise((done) => {
      const text = body === undefined ? null : JSON.stringify(body);
      const r = chance();
      const headers = { Accept: accept, 'User-Agent': ua ?? (r < FROM[0][0] ? FROM[0][1] : r < FROM[0][0] + FROM[1][0] ? FROM[1][1] : FROM[2][1]), 'Fastly-Client-IP': from ?? address(), Host: this.at.host };
      if (member) headers.Authorization = `Bearer ${member}`;
      if (device) headers['X-Device'] = device;
      if (origin) headers.Origin = this.at.origin;
      if (text !== null) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Idempotency-Key': randomUUID() });
      const req = http.request({ host: this.at.hostname, port: this.at.port, method, path, headers, agent: this.agent, timeout }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d)).on('end', () => done({ status: res.statusCode, text: Buffer.concat(parts).toString() })).on('error', () => done({ status: 0, text: '' }));
      });
      req.on('timeout', () => req.destroy(new Error('no answer'))).on('error', () => done({ status: 0, text: '' }));
      req.end(text ?? undefined);
    });
  }

  note(what, r) {
    const n = (this.did[what] ??= { asked: 0, refused: 0, failed: 0 });
    n.asked += 1;
    if (r.status === 0 || r.status >= 500) n.failed += 1;
    else if (r.status >= 400) n.refused += 1;
    return r;
  }

  member() { return tokenFor(uid(this.from + pick(this.many)), this.secret); }
  lot() { return this.lots[popular(this.lots.length)]; }

  // ---- what they do

  // (the website says so as somebody opens it, core/counters.ts; the apps don't)
  async visit() { this.note('visit', await this.call('POST', '/api/t', { ua: FROM[0][1], origin: true, body: { k: 'view', p: '/', r: null, u: { s: null, m: null, c: null }, m: 0 } })); }
  async page() { this.note('page', await this.call('GET', chance() < 0.6 ? `/lot/${this.lot()}` : ['/', '/auctions', '/auctions?cat=cars', '/sell', '/help', '/stores'][pick(6)], { accept: 'text/html', ua: FROM[0][1] })); }
  async look() { this.note('look', await this.call('GET', ['/api/home', '/api/stores', '/api/app/config', '/api/partners'][pick(4)])); }
  async search() { this.note('search', await this.call('GET', `/api/lots/search?cat=${['cars', 'motorbikes', 'boats', 'trucks', 'caravans'][pick(5)]}&max=${1000 * (1 + pick(90))}`)); }
  // (one in sixty has an old link)
  async listing() { this.note('listing', await this.call('GET', `/api/lots/${chance() < 1 / 60 ? 5 + pick(900) : this.lot()}`)); }
  async mine() { this.note('mine', await this.call('GET', ['/api/me', '/api/watchlist', '/api/notifications'][pick(3)], { member: this.member() })); }
  async ask() { this.note('ask', await this.call('POST', '/api/questions', { member: this.member(), body: { lotId: this.lot(), question: 'Has it been looked after, and when was it last serviced?' } })); }

  async bid() {
    const member = this.member(), id = this.auctions[pick(this.auctions.length)];
    const now = await this.call('GET', `/api/lots/${id}/live`);
    if (now.status !== 200) return;
    const l = JSON.parse(now.text), price = Number(l.current_bid);
    if (l.status !== 'live') return;
    const step = price < 200 ? 1 : price < 1000 ? 5 : price < 5000 ? 10 : price < 25000 ? 50 : 100;
    // (they press it, and nothing leaves the page)
    if (!this.button) return;
    // (one in twelve has read the wrong number)
    const max = (Number(l.bid_count) === 0 ? Math.max(price, 1) : price + step) + step * pick(4) - (chance() < 1 / 12 ? step * 9 : 0);
    this.note('bid', await this.call('POST', '/api/bid', { member, body: { lotId: id, max: Math.max(1, max), auto: chance() < 0.5 } }));
  }

  async login() {
    const who = this.people[pick(this.people.length)];
    // (one in six gets it wrong)
    this.note('login', await this.call('POST', '/api/auth/signin', { device: who.device, body: { email: who.email, password: chance() < 1 / 6 ? `${who.password}x` : who.password } }));
  }

  /** A code to their mobile, typed in half a minute later; one in ten thinks better of it. */
  async code() {
    const member = this.member();
    const r = this.note('code', await this.call('POST', '/api/verify/send', { member, body: {} }));
    if (r.status !== 200 || !this.codes || chance() < 0.1) return;
    setTimeout(() => void (this.going && this.codes && this.call('POST', '/api/verify/check', { member, body: { code: '123456' } }).then((x) => this.note('code typed in', x))), 10_000 + pick(25_000));
  }

  /** Somebody trying other people's passwords, from a few dozen places. */
  guess() {
    const places = Array.from({ length: 40 }, address);
    return this.every(400, () => this.call('POST', '/api/auth/signin', { from: places[pick(40)], ua: FROM[0][1], body: { email: `someone${pick(5000)}@example.com`, password: randomUUID() } }).then((r) => this.note('guess', r)));
  }

  /** And every door there might be: addresses there never were, and listings that went long ago. */
  tryDoors() {
    const places = Array.from({ length: 40 }, address), doors = ['/wp-login.php', '/.env', '/admin.php', '/xmlrpc.php', '/.git/config', '/phpmyadmin/', '/backup.zip', '/old/index.html'];
    return this.every(700, () => this.call('GET', chance() < 0.6 ? `${doors[pick(doors.length)]}?${pick(1e6)}` : `/api/lots/${900_000 + pick(90_000)}`, { from: places[pick(40)], ua: FROM[0][1] }).then((r) => this.note('door', r)));
  }

  /** Over and over, until it's told to stop (or everybody is). */
  every(ms, what) {
    const on = setInterval(() => void what().catch(() => {}), ms);
    this.others.push(on);
    return () => clearInterval(on);
  }

  // ---- all of them together

  start() {
    this.going = true;
    let last = performance.now();
    this.tick = setInterval(() => {
      const now = performance.now(), minutes = (now - last) / 60_000;
      last = now;
      for (const [what, pace] of Object.entries(PACE)) {
        // (never like clockwork: a few at once, then none)
        this.owed[what] += pace * this.busy * minutes * 2 * Math.random();
        while (this.owed[what] >= 1) {
          this.owed[what] -= 1;
          if (this.flying > 400) continue;
          this.flying += 1;
          this[what]().catch(() => {}).finally(() => { this.flying -= 1; });
        }
      }
    }, 250);
  }

  stop() {
    this.going = false;
    clearInterval(this.tick);
    for (const on of this.others) clearInterval(on);
    this.agent.destroy();
  }
}
