// A launch-day rush through the real API, on the full-size database (README.md).
//   node tests/load/rush.mjs look members snipe watching closing flood [--seconds 20] [--people 48] [--save name]
//
//   look      people browsing without logging in: searches, listings, live prices, the home page
//   members   members with the app or the website open: their pages, watchlists, and bids all over the site
//   snipe     hundreds of members bidding on one listing in its last seconds
//   watching  hundreds of people with one auction open while others bid on it: how long until it's on every screen
//             (live prices running too: api.sh live)
//   closing   thousands of auctions closing on the same second: how long after it each one's closed on every screen
//   flood     far more people at once than the machine can serve: what do they get, and does it recover?
//   break     the database gone, stuck and slow in the middle of it (the API on tests/breaks/cable.mjs: README.md)
//   each      each kind of page by itself: what one costs the API and the database
//
// Everything goes through HTTP as Fastly sends it, each visitor with an address of their own. Nothing is mocked but the
// card and text companies (test mode).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import { API, LIVE, LOT0, ROOT, SIZE, chance, client, pick, popular, stats, tokenFor, uid } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const SECONDS = Number(option('seconds', 20));
const PEOPLE = Number(option('people', 48));
const SQUEEZE = option('squeeze', 'br');
const SECRET = process.env.LOAD_JWT_SECRET || 'k'.repeat(48);
const CRON = process.env.LOAD_CRON_SECRET || 'look-at-the-clock-here';
const wanted = args.filter((a) => /^[a-z]+$/.test(a) && a !== option('save', ''));
const target = new URL(API);
const agent = new http.Agent({ keepAlive: true, maxSockets: 4096 });
const waiting = new http.Agent({ keepAlive: true, maxSockets: 20_000 }); // everyone being kept waiting for the next price

// ------------------------------------------------------------------ one request, as Fastly would send it

const address = () => `${1 + pick(222)}.${pick(256)}.${pick(256)}.${1 + pick(254)}`;

function call(method, path, { member, body, visitor, secret, timeout = 60_000, at = target, through = agent } = {}) {
  return new Promise((done) => {
    const text = body === undefined ? null : JSON.stringify(body);
    const headers = { 'Fastly-Client-IP': visitor || address(), Accept: 'application/json' };
    if (member) headers.Authorization = `Bearer ${member}`;
    else if (SQUEEZE !== 'none') headers['Accept-Encoding'] = SQUEEZE; // as the edge asks, for everyone
    if (secret) headers.Authorization = `Bearer ${secret}`;
    if (text !== null) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
    // (every press carries a key of its own, as the website and both apps send one: Endpoints/Once.cs)
    if (member && method === 'POST' && !path.endsWith('/view')) headers['Idempotency-Key'] = randomUUID();
    const from = performance.now();
    const req = http.request({ host: at.hostname, port: at.port, method, path, headers, agent: through, timeout }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        const buffer = Buffer.concat(parts);
        const text = () => ({ br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync }[res.headers['content-encoding']]?.(buffer) ?? buffer).toString('utf8');
        done({ status: res.statusCode, ms: performance.now() - from, bytes: buffer.length, after: res.headers['retry-after'], text, json: () => JSON.parse(text() || 'null') });
      });
      res.on('error', () => done({ status: 0, ms: performance.now() - from, bytes: 0, json: () => null }));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', (e) => done({ status: 0, ms: performance.now() - from, bytes: 0, why: e.code || e.message, json: () => null }));
    if (text !== null) req.write(text);
    req.end();
  });
}

// ------------------------------------------------------------------ what it costs: processor time used by each part

const TICKS = 100; // Linux counts a process's time in hundredths of a second
function cpu() {
  const used = { api: 0, live: 0, database: 0 };
  let master = 0;
  try {
    master = Number(fs.readFileSync(process.env.LOAD_PGPID || '/tmp/pgscale/postmaster.pid', 'utf8').split('\n')[0]);
  } catch {
    // the database is somewhere else: only the API's is counted
  }
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const line = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const f = line.slice(line.lastIndexOf(')') + 2).split(' ');
      const own = Number(f[11]) + Number(f[12]);
      if (Number(pid) === master) used.database += own + Number(f[13]) + Number(f[14]); // with its finished connections'
      else if (Number(f[1]) === master && master) used.database += own;
      else if (line.includes('(dotnet)') && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('Tyrebiter.Api.dll')) used[fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes('Server__Only=live') ? 'live' : 'api'] += own;
    } catch {
      // it ended while we looked
    }
  }
  return { api: (used.api * 1000) / TICKS, live: (used.live * 1000) / TICKS, database: (used.database * 1000) / TICKS };
}

/** Runs `people` people doing `act` one thing after another for `seconds`, and says how it went. */
async function crowd(title, people, seconds, act) {
  const times = {};
  const answers = {};
  let bytes = 0;
  let going = true;
  const note = (kind, r) => {
    (times[kind] ??= []).push(r.ms);
    const said = r.status === 0 ? `no answer (${r.why || 'cut off'})` : String(r.status);
    ((answers[kind] ??= {})[said] ??= 0);
    answers[kind][said]++;
    bytes += r.bytes;
    return r;
  };
  const before = cpu();
  const from = performance.now();
  setTimeout(() => (going = false), seconds * 1000);
  await Promise.all(Array.from({ length: people }, async (_, i) => {
    const visitor = address();
    while (going) await act(note, i, visitor);
  }));
  const took = (performance.now() - from) / 1000;
  const after = cpu();
  const count = Object.values(times).reduce((n, t) => n + t.length, 0);
  const row = (kind, t) => ({ what: kind, ...stats(t), answers: Object.entries(answers[kind] ?? {}).map(([s, n]) => `${s}: ${n}`).join(', ') });
  const all = Object.entries(times).sort((a, b) => b[1].length - a[1].length).map(([k, t]) => row(k, t));
  const result = {
    title, people, seconds: Math.round(took * 10) / 10, requests: count, perSecond: Math.round(count / took), megabytes: Math.round(bytes / 1e6),
    apiMs: Math.round(((after.api - before.api) / count) * 100) / 100, databaseMs: Math.round(((after.database - before.database) / count) * 100) / 100, kinds: all,
  };
  console.log(`\n${title}\n  ${count.toLocaleString()} requests in ${result.seconds} s: ${result.perSecond.toLocaleString()} a second from ${people} people at once; each cost the API ${result.apiMs} ms and the database ${result.databaseMs} ms of processor`);
  console.table(all.map((r) => ({ what: r.what, n: r.n, 'half (ms)': r.p50, '95% (ms)': r.p95, '99% (ms)': r.p99, 'worst (ms)': r.max, answers: r.answers })));
  return result;
}

// ------------------------------------------------------------------ what people look for

const db = await client();
const makes = (await db.query(`select category, make, model, count(*)::int n from lots where status = 'live' and make is not null group by 1, 2, 3 order by 4 desc limit 600`)).rows;
const towns = (await db.query(`select name || ', ' || state || ' ' || postcode as near, state from places where not po order by random() limit 300`)).rows;
const STATES = ['NSW', 'NSW', 'VIC', 'VIC', 'QLD', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];
const CATS = ['cars', 'cars', 'cars', 'cars', 'motorbikes', 'boats', 'caravans', 'trucks', 'car-parts', 'trailers'];
const PRICES = ['5000', '10000', '15000', '20000', '30000', '50000'];
const one = (list) => list[pick(list.length)];

/** A search as people make them: a category or a make and model, then usually a place, a price or an order. */
function search() {
  const f = new URLSearchParams();
  const r = chance();
  if (r < 0.2) f.set('cat', one(CATS));
  else if (r < 0.75) {
    const m = makes[popular(makes.length)];
    f.set('cat', m.category);
    f.set('make', m.make);
    if (chance() < 0.7) f.set('model', m.model);
  } else {
    const m = makes[popular(makes.length)];
    f.set('q', `${m.make} ${m.model}${chance() < 0.3 ? ` ${one(['auto', 'manual', 'diesel', 'white', 'low kms'])}` : ''}`.toLowerCase());
  }
  if (chance() < 0.35) f.set('state', one(STATES));
  else if (chance() < 0.12) {
    f.set('near', one(towns).near);
    f.set('within', one(['25', '50', '100']));
  }
  if (chance() < 0.35) f.set('max', one(PRICES));
  if (chance() < 0.15) f.set('ymin', String(2005 + pick(18)));
  if (chance() < 0.2) f.set('sort', one(['price', 'price', 'newest', 'ending', 'km', 'price_desc']));
  if (chance() < 0.15) f.set('page', String(2 + pick(3)));
  return `/api/lots/search?${f}`;
}

const live = () => LOT0 + 1 + popular(SIZE.LIVE); // a few listings get most of the looks
const member = (i) => tokenFor(uid(i), SECRET);
/** A member who can bid: authenticated, not one of the businesses. */
const buyer = () => SIZE.STORES + 1 + pick(SIZE.BUYERS - SIZE.STORES);

async function look(note, i, visitor) {
  const r = chance();
  if (r < 0.4) note('a search', await call('GET', search(), { visitor }));
  else if (r < 0.72) note('a listing', await call('GET', `/api/lots/${live()}`, { visitor }));
  else if (r < 0.93) note('a live price', await call('GET', `/api/lots/${live()}/live`, { visitor }));
  else if (r < 0.96) note('the home page', await call('GET', '/api/home', { visitor }));
  else note('search suggestions', await call('GET', `/api/lots/search/suggest?text=${encodeURIComponent(makes[popular(makes.length)].make.slice(0, 3).toLowerCase())}`, { visitor }));
}

/** A bid as people make them: the next bid, or a bit over; a third let us bid for them. */
async function bid(note, lot, token, visitor) {
  const now = await call('GET', `/api/lots/${lot}/live`, { visitor });
  if (now.status !== 200) return note('a live price', now);
  note('a live price', now);
  const l = now.json();
  if (!l || l.status !== 'live') return null;
  const price = Number(l.current_bid);
  const step = price < 200 ? 1 : price < 1000 ? 5 : price < 5000 ? 10 : price < 25000 ? 50 : 100;
  const auto = chance() < 0.35;
  const amount = (Number(l.bid_count) === 0 ? Math.max(price, 1) : price + step) + step * pick(auto ? 20 : 4);
  const r = note('a bid', await call('POST', '/api/bid', { member: token, visitor, body: { lotId: lot, max: amount, auto } }));
  return { ...r, amount, auto };
}

// The auctions members bid on: ones they can (an auction, not one whose bidding is over soon)
const auctions = (await db.query(`select id from lots where status = 'live' and method = 'auction' and id > $1 and ends_at > now() + interval '1 hour' order by id`, [LOT0])).rows.map((r) => Number(r.id));
if (auctions.length === 0) throw new Error('No auctions to bid on: build the database first (tests/load/fresh.sh).');

async function membersDo(note, i, visitor) {
  const who = buyer();
  const token = member(who);
  // someone opens the site or the app, looks round, and does something
  note('who I am', await call('GET', '/api/me', { member: token, visitor }));
  for (let n = 2 + pick(3); n > 0; n--) {
    const lot = live();
    note('a listing', await call('GET', `/api/lots/${lot}`, { visitor }));
    note('my side of a listing', await call('GET', `/api/lots/${lot}/me`, { member: token, visitor }));
    note('a look counted', await call('POST', `/api/lots/${lot}/view`, { member: token, visitor, body: {} }));
  }
  const r = chance();
  if (r < 0.35) note('my watchlist', await call('GET', '/api/watchlist', { member: token, visitor }));
  else if (r < 0.55) note('my notifications', await call('GET', '/api/notifications', { member: token, visitor }));
  else if (r < 0.7) note('watch it', await call('POST', '/api/watch', { member: token, visitor, body: { lotId: live(), on: true } }));
  else await bid(note, auctions[popular(auctions.length)], token, visitor);
}

// ------------------------------------------------------------------ the scenarios

const results = [];
const run = (name) => wanted.includes(name) || wanted.includes('all');

// A server that's just started works each piece of code out as it's first asked for, so its first few seconds cost several
// times what the rest do: they go by before anything's counted (--cold yes counts them)
if (option('cold', 'no') !== 'yes') {
  let going = true;
  setTimeout(() => (going = false), 12_000);
  await Promise.all(Array.from({ length: 24 }, async (_, i) => {
    while (going) await (i % 2 ? look : membersDo)((kind, r) => r, i, address());
  }));
}

if (wanted.includes('each')) {
  const kinds = {
    'a search': (v) => call('GET', search(), { visitor: v }),
    'a listing': (v) => call('GET', `/api/lots/${LOT0 + 1 + pick(SIZE.LIVE)}`, { visitor: v }),
    'a live price': (v) => call('GET', `/api/lots/${LOT0 + 1 + pick(SIZE.LIVE)}/live`, { visitor: v }),
    'the home page': (v) => call('GET', '/api/home', { visitor: v }),
    'who I am': (v) => call('GET', '/api/me', { member: member(buyer()), visitor: v }),
    'my side of a listing': (v) => call('GET', `/api/lots/${LOT0 + 1 + pick(SIZE.LIVE)}/me`, { member: member(buyer()), visitor: v }),
    'a look counted': (v) => call('POST', `/api/lots/${LOT0 + 1 + pick(SIZE.LIVE)}/view`, { member: member(buyer()), visitor: v, body: {} }),
    'my watchlist': (v) => call('GET', '/api/watchlist', { member: member(buyer()), visitor: v }),
    'my notifications': (v) => call('GET', '/api/notifications', { member: member(buyer()), visitor: v }),
    'watch it': (v) => call('POST', '/api/watch', { member: member(buyer()), visitor: v, body: { lotId: LOT0 + 1 + pick(SIZE.LIVE), on: true } }),
  };
  const just = option('only', null); // --only "a listing"
  for (const [kind, act] of Object.entries(kinds)) if (!just || kind.includes(just)) results.push(await crowd(`Only: ${kind}`, Math.min(PEOPLE, 16), SECONDS, async (note, i, v) => note(kind, await act(v))));
  if (!just || 'bids'.includes(just)) results.push(await crowd('Only: bids', Math.min(PEOPLE, 16), SECONDS, async (note, i, v) => bid(note, auctions[pick(auctions.length)], member(buyer()), v)));
}

if (run('look')) results.push(await crowd('People looking round, not logged in', PEOPLE, SECONDS, look));

if (run('members')) results.push(await crowd('Members: looking, watching and bidding', PEOPLE, SECONDS, membersDo));

if (run('snipe')) {
  // One listing everyone wants: it closes a few seconds from now, and every bid in its last two minutes gives it two more
  const lot = auctions[Number(option('lot', pick(auctions.length)))];
  await db.query(`set session_replication_role = replica`);
  await db.query(`update lots set ends_at = now() + interval '12 seconds', buy_now_price = null where id = $1`, [lot]);
  await db.query(`set session_replication_role = origin`);
  const crowdSize = Number(option('bidders', 300));
  const bidders = Array.from({ length: crowdSize }, (_, i) => member(SIZE.STORES + 100 + i * 7));
  const placed = [];
  const r = await crowd(`${crowdSize} members bidding on one listing in its last seconds (listing ${lot})`, crowdSize, Math.min(SECONDS, 15), async (note, i, v) => {
    const b = await bid(note, lot, bidders[i], v);
    if (b?.status === 200) placed.push({ i, amount: b.amount, auto: b.auto });
    await new Promise((next) => setTimeout(next, pick(400)));
  });
  r.lot = lot;
  r.accepted = placed.length;
  console.log(`  ${placed.length.toLocaleString()} bids went in`);
  results.push(r);
}

if (run('watching')) {
  // Everyone with an auction open is asking what's new and kept waiting until something is (src/lib/livePrices.ts). Straight at one
  // server each of them is a question of its own, as members' own watchlists are; through the edge (LOAD_LIVE=http://127.0.0.1:8090,
  // tests/breaks/edge.mjs) everyone on the same auction is one question, as they are in production.
  const from = new URL(LIVE);
  const people = Number(option('watching', 900));
  const every = Number(option('every', 400)); // a bid each this many thousandths of a second
  const lot = auctions[Number(option('lot', pick(auctions.length)))];
  await db.query('set session_replication_role = replica');
  await db.query(`update lots set ends_at = now() + interval '2 days', buy_now_price = null, has_reserve = false, reserve_met = true where id = $1`, [lot]);
  await db.query('set session_replication_role = origin');
  const start = (await db.query('select rev, current_bid, start_price, bid_count from lots where id = $1', [lot])).rows[0];
  const heard = Array.from({ length: people }, () => []); // each one's: which copy of the listing, and when
  const shows = new Array(people).fill(Number(start.current_bid)); // the price on each one's screen
  const answers = {};
  let going = true;
  let asked = 0;
  const watch = async (i) => {
    let rev = Number(start.rev);
    const visitor = address();
    while (going) {
      asked++;
      const r = await call('GET', `/api/live?l=${lot}.${rev}&h=1`, { visitor, at: from, through: waiting });
      answers[r.status || r.why] = (answers[r.status || r.why] ?? 0) + 1;
      if (r.status !== 200) { await new Promise((next) => setTimeout(next, 1000)); continue; }
      const text = r.text(), now = Number(/"rev":(\d+)/.exec(text)?.[1] ?? 0);
      if (now > rev) { rev = now; heard[i].push([now, performance.now()]); shows[i] = Number(/"current_bid":([\d.]+)/.exec(text)[1]); }
    }
  };
  const all = Array.from({ length: people }, (_, i) => new Promise((next) => setTimeout(next, (i / people) * 2000)).then(() => watch(i)));
  await new Promise((next) => setTimeout(next, 4000));
  const before = cpu();
  const began = performance.now();
  const bids = [];
  const over = () => performance.now() - began >= SECONDS * 1000;
  const next = (price) => price + (price < 200 ? 1 : price < 1000 ? 5 : price < 5000 ? 10 : price < 25000 ? 50 : 100);
  let price = Number(start.current_bid) || Number(start.start_price), any = Number(start.bid_count) > 0, refused = 0;
  // everybody at once: this many of them bidding on what's on their own screen, two or three times a second each
  const rush = Number(option('rush', 0));
  if (rush > 0) {
    await Promise.all(Array.from({ length: rush }, async (_, i) => {
      while (!over()) {
        await new Promise((done) => setTimeout(done, 200 + pick(400)));
        const sent = performance.now();
        const r = await call('POST', '/api/bid', { member: member(SIZE.STORES + 100 + i * 7), body: { lotId: lot, max: next(shows[i]), auto: false } });
        const said = r.status === 200 ? r.json() : null;
        if (said?.live) bids.push({ rev: Number(said.live.rev), sent, answered: performance.now() }); else refused++;
      }
    }));
    bids.sort((a, b) => a.rev - b.rev);
  }
  // or somebody bids, the next bid up, then somebody else
  while (!over()) {
    const sent = performance.now();
    const r = await call('POST', '/api/bid', { member: member(SIZE.STORES + 100 + (bids.length % 40) * 7), body: { lotId: lot, max: any ? next(price) : price, auto: false } });
    const said = r.status === 200 ? r.json() : null;
    if (said?.live) { bids.push({ rev: Number(said.live.rev), sent, answered: performance.now() }); price = Number(said.live.current_bid); any = true; } else refused++;
    await new Promise((next) => setTimeout(next, Math.max(0, every - (performance.now() - sent))));
  }
  await new Promise((next) => setTimeout(next, 1500));
  const after = cpu();
  going = false;
  // how long after it was sent, and after whoever made it had their answer, each bid (or a later one) was on each screen
  const since = { sent: [], answered: [] };
  let last = 0;
  for (const mine of heard) {
    let k = 0;
    for (const b of bids) {
      while (k < mine.length && mine[k][0] < b.rev) k++;
      if (k === mine.length) break;
      since.sent.push(mine[k][1] - b.sent);
      since.answered.push(mine[k][1] - b.answered);
    }
    if (mine.at(-1)?.[0] === bids.at(-1)?.rev) last++;
  }
  const r = { title: `${people.toLocaleString()} people watching one auction, ${rush ? `${rush} of them bidding on it at once` : `a bid on it every ${every / 1000} s`}`, lot, bids: bids.length, refused, onEveryScreen: stats(since.sent), afterTheBidder: stats(since.answered), rightAtTheEnd: `${last} of ${people}`, answers, asked,
    apiMsEachBid: Math.round((after.api - before.api) / bids.length * 100) / 100, liveMsEachBid: Math.round((after.live - before.live) / bids.length * 100) / 100, databaseMsEachBid: Math.round((after.database - before.database) / bids.length * 100) / 100 };
  console.log(`\n${r.title}: ${bids.length} bids (${refused} refused)`);
  console.table([{ from: 'when it was sent', ...r.onEveryScreen }, { from: "when the bidder had their answer", ...r.afterTheBidder }]);
  console.log(`  ${r.rightAtTheEnd} had the last price at the end; ${asked.toLocaleString()} asked, answers ${JSON.stringify(answers)}`);
  console.log(`  each bid cost the API ${r.apiMsEachBid} ms, live prices ${r.liveMsEachBid} ms and the database ${r.databaseMsEachBid} ms`);
  results.push(r);
  waiting.destroy();
  await Promise.all(all);
}

if (run('closing')) {
  const many = Number(option('closings', 3000));
  // A Sunday evening: thousands of auctions that all close on the same second, a quarter of a minute from now (every server looks at
  // when the next one's due at least every ten seconds). What every screen's told is heard as the live service hears it.
  const ear = await client();
  const told = new Map();
  ear.on('notification', (m) => { const now = performance.now(); for (const x of JSON.parse(m.payload)) if (x.status !== 'live' && !told.has(x.id)) told.set(x.id, now); });
  await ear.query('listen tyrebiter_live');
  const [{ at: queuedFrom }] = (await db.query('select coalesce(max(id), 0) at from outbox')).rows;
  const [{ at }] = (await db.query(`select date_trunc('second', now()) + interval '15 seconds' as at`)).rows;
  await db.query(`set session_replication_role = replica`);
  const closing = (await db.query(`update lots set ends_at = $3 where id in (select id from lots where status = 'live' and id > $1 and method = 'auction' and bid_count > 0 and ends_at > now() + interval '1 day' order by id desc limit $2) returning id`, [LOT0, many, at])).rows.map((x) => Number(x.id));
  await db.query(`set session_replication_role = origin`);
  const due = closing.length;
  const from = performance.now() + Number((await db.query('select (extract(epoch from $1::timestamptz - clock_timestamp()) * 1000)::float8 ms', [at])).rows[0].ms);
  await new Promise((next) => setTimeout(next, Math.max(0, from - performance.now())));
  const before = cpu();
  const seconds = () => Math.round((performance.now() - from) / 100) / 10;
  // the clock's minute as production starts it (infra/jobs.tf): what people are waiting for, what can wait, and the sender
  const jobs = Object.fromEntries(['process?lane=prompt', 'process?lane=chores', 'send'].map((path) => [path, call('POST', `/api/cron/${path}`, { secret: CRON, timeout: 600_000 }).then((answer) => ({ answer, took: seconds() }))]));
  // the site is busy while they close
  const busy = option('busy', 'yes') === 'yes' ? crowd(`While ${due.toLocaleString()} auctions close: people looking round`, Math.round(PEOPLE / 2), Math.min(SECONDS, 20), look) : null;
  const until = async (sql, args) => {
    while (performance.now() - from < 600_000) {
      if (Number((await db.query(sql, args)).rows[0].n) === 0) return seconds();
      await new Promise((next) => setTimeout(next, 250));
    }
    return null;
  };
  const closed = await until(`select count(*) n from lots where status = 'live' and id = any($1)`, [closing]);
  const prompt = await jobs['process?lane=prompt'];
  // the next minute's sender takes what was queued after this one looked
  await jobs.send;
  await call('POST', '/api/cron/send', { secret: CRON, timeout: 600_000 });
  const everyone = await until(`select count(*) n from outbox where id > $1 and status in ('queued', 'sending') and run_after <= now()`, [queuedFrom]);
  const [{ n: messages }] = (await db.query('select count(*)::int n from outbox where id > $1', [queuedFrom])).rows;
  const chores = await jobs['process?lane=chores'];
  const after = cpu();
  if (busy) results.push(await busy);
  const said = prompt.answer.status === 200 ? prompt.answer.json() : null;
  const onScreen = stats(closing.filter((id) => told.has(id)).map((id) => told.get(id) - from));
  const r = { title: `${due.toLocaleString()} auctions closing on the same second`, closings: due, onScreenMs: onScreen, notTold: due - onScreen.n, allClosedSeconds: closed, promptSeconds: prompt.took, everyoneToldSeconds: everyone, messages, choresSeconds: chores.took,
    status: [prompt.answer.status, chores.answer.status], said, apiMsEach: Math.round((after.api - before.api) / due * 10) / 10, databaseMsEach: Math.round((after.database - before.database) / due * 10) / 10 };
  console.log(`\n${r.title}: half were closed on every screen ${onScreen.p50} ms after it, 95% after ${onScreen.p95} ms and the last after ${onScreen.max} ms${r.notTold ? ` (${r.notTold} NOT TOLD)` : ''}; the clock's minute took ${prompt.took} s, and its chores ${chores.took} s; ${messages.toLocaleString()} messages all sent after ${everyone} s (answers ${r.status.join(', ')})`);
  console.log(`  ${JSON.stringify(said)?.slice(0, 900)}`);
  results.push(r);
  await ear.end();
}

if (run('flood')) {
  const many = Number(option('flood', 1500));
  results.push(await crowd(`Far too many at once: ${many.toLocaleString()} people`, many, Math.min(SECONDS, 20), look));
  await new Promise((next) => setTimeout(next, 2000));
  results.push(await crowd('Two seconds later, back to normal', 8, 5, look));
}

if (run('break')) {
  const cable = option('cable', 'http://127.0.0.1:5098/5434');
  const [FINE, AWAY, BACK] = [8, 20, 14]; // seconds of each
  for (const [mode, what] of [['cut', 'gone'], ['hang', 'stuck'], ['slow?ms=300', 'slow (0.3 s more each way)']]) {
    const seen = [];
    let going = true;
    const from = performance.now();
    const at = () => (performance.now() - from) / 1000;
    const set = async (m) => { if (!(await fetch(`${cable}/${m}`, { method: 'POST' })).ok) throw new Error(`The cable (${cable}) didn't take ${m}`); };
    const note = (kind, r) => (seen.push({ kind, at: at() - r.ms / 1000, end: at(), ok: r.status >= 200 && r.status < 300, status: r.status, ms: r.ms }), r);
    setTimeout(() => set(mode), FINE * 1000);
    setTimeout(() => set('ok'), (FINE + AWAY) * 1000);
    setTimeout(() => (going = false), (FINE + AWAY + BACK) * 1000);
    await Promise.all(Array.from({ length: PEOPLE }, async (_, i) => {
      const visitor = address();
      // (somebody told to wait does, for a second, as the website and the apps do)
      while (going) {
        await (i % 3 ? look : membersDo)((kind, r) => note(kind, r), i, visitor);
        if (seen.at(-1)?.status === 503) await new Promise((next) => setTimeout(next, 1000));
      }
    }));
    const mended = FINE + AWAY;
    const phases = { before: seen.filter((s) => s.at < FINE), [what]: seen.filter((s) => s.at >= FINE + 3 && s.at < mended), after: seen.filter((s) => s.at >= mended + 3) };
    // how long until (nearly) everyone asking was answered again
    let normal = null;
    for (let t = mended; t < mended + BACK && normal === null; t += 0.25) {
      const some = seen.filter((s) => s.at >= t && s.at < t + 1);
      if (some.length > 0 && some.filter((s) => s.ok || s.status === 400).length / some.length >= 0.98) normal = Math.round((t - mended) * 100) / 100;
    }
    const rows = [];
    for (const [phase, list] of Object.entries(phases)) {
      for (const kind of ['a search', 'a listing', 'a live price', 'the home page', 'who I am', 'my side of a listing', 'a look counted', 'a bid']) {
        const some = list.filter((s) => s.kind === kind);
        if (some.length === 0) continue;
        const t = stats(some.map((s) => s.ms));
        const said = {};
        for (const s of some) said[s.status] = (said[s.status] ?? 0) + 1;
        rows.push({ phase, what: kind, n: some.length, answered: `${Math.round((some.filter((s) => s.ok).length / some.length) * 100)}%`, p50: t.p50, p95: t.p95, max: t.max, said: Object.entries(said).map(([s, n]) => `${s}: ${n}`).join(', ') });
      }
    }
    const r = { title: `The database ${what} for ${AWAY} seconds, ${PEOPLE} people`, backToNormalSeconds: normal, rows };
    console.log(`\n${r.title}: everyone's answered again ${normal === null ? 'NOT IN TIME' : `${normal} s`} after it's back`);
    console.table(rows.map((x) => ({ when: x.phase, what: x.what, n: x.n, answered: x.answered, 'half (ms)': x.p50, '95% (ms)': x.p95, 'worst (ms)': x.max, said: x.said })));
    results.push(r);
    await new Promise((next) => setTimeout(next, 3000));
  }
}

if (option('save', null)) {
  fs.mkdirSync(`${ROOT}/tests/load/results`, { recursive: true });
  fs.writeFileSync(`${ROOT}/tests/load/results/${option('save')}.json`, `${JSON.stringify(results, null, 1)}\n`);
}
await db.end();
agent.destroy();
