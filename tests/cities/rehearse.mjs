// Losing a city, and leaving one, rehearsed here with people on the site all the while (tests/cities/README.md):
//   node --experimental-strip-types --no-warnings tests/cities/rehearse.mjs            every one of them
//   node --experimental-strip-types --no-warnings tests/cities/rehearse.mjs over lost  only these
//   … --loud  says everything as it happens;  --keep  leaves one that didn't end as it should up to look at
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { tokenFor, uid } from '../load/lib.mjs';
import { sleep } from './google.mjs';
import { People } from './people.mjs';
import { EDGE, RELEASE, SECRET, WORK, World } from './world.mjs';

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--')), LOUD = process.argv.includes('--loud'), KEEP = process.argv.includes('--keep');
const t0 = Date.now();
const say = (l) => console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(5)}s  ${l}`);
const s1 = (ms) => Math.round(ms / 100) / 10;

/** Both cities asked, several times a second, whether they're in charge: never both. */
class Watch {
  constructor(w) { this.w = w; this.both = []; this.changes = []; this.is = {}; this.going = true; this.all = this.run(); }
  async run() {
    while (this.going) {
      const at = Date.now();
      const [s, m] = await Promise.all(['sydney', 'melbourne'].map((c) => this.w.says(c)));
      const now = { sydney: s?.in_charge === true, melbourne: m?.in_charge === true };
      for (const c of Object.keys(now)) if (this.is[c] !== now[c]) { this.changes.push([Date.now(), c, now[c]]); this.w.note(`${c} ${now[c] ? 'says it\'s in charge' : `says it isn't in charge (${(c === 'sydney' ? s : m)?.why ?? 'no answer'})`}`); this.is[c] = now[c]; }
      if (now.sydney && now.melbourne) this.both.push(at);
      await sleep(150);
    }
  }
  async stop() { this.going = false; await this.all; }
}

/** How long until something somebody presses goes in, from now (null: it doesn't). */
async function open(w, people, seconds = 60) {
  const from = Date.now();
  return (await w.until(() => people.presses.some((p) => p.t > from), seconds)) ? Date.now() - from : null;
}

/** What each person was told had gone in, held to what's there: everything (or, when a city's been lost, everything but the last of it). */
async function kept(w, city, people, { from = 0, to = Infinity } = {}) {
  const out = { missing: [], twice: [], given: [] };
  const tops = people.presses.filter((p) => p.what === 'a top-up' && p.t >= from && p.t < to), bids = people.presses.filter((p) => p.what === 'a bid' && p.t >= from && p.t < to);
  const rows = new Map((await w.rows(city, 'select reference, user_id from balance_topups where reference = any($1)', [tops.map((p) => p.ref)])).map((r) => [r.reference, r.user_id]));
  const seen = new Set();
  for (const p of tops) {
    if (!rows.has(p.ref)) out.missing.push(p);
    // (a number that's somebody's is never anybody else's)
    else if (rows.get(p.ref) !== uid(p.who)) out.given.push(p);
    if (seen.has(p.ref)) out.twice.push(p);
    seen.add(p.ref);
  }
  // (the bid itself, by who made it and when: by now somebody else's may be higher)
  const made = new Map();
  for (const r of await w.rows(city, 'select lot_id, bidder_id, created_at from bids where lot_id = any($1) union all select lot_id, bidder_id, updated_at from max_bids where lot_id = any($1)', [[...new Set(bids.map((b) => b.id))]])) {
    const k = `${r.lot_id} ${r.bidder_id}`;
    made.set(k, [...(made.get(k) ?? []), new Date(r.created_at).getTime()]);
  }
  for (const p of bids) if (!(made.get(`${p.id} ${uid(p.who)}`) ?? []).some((t) => t > p.from - 500)) out.missing.push(p);
  return out;
}

/** Asked for on GitHub, and expected to end as it should. */
async function asked(s, what, more, { code = 0, says } = {}) {
  const r = await s.w.ask(what, more);
  if (r.code !== code) s.wrong.push(`"${what}" ended ${r.code}, not ${code}: ${r.told.at(-1)}`);
  if (says && !r.told.some((l) => says.test(l))) s.wrong.push(`"${what}" never said ${says}: ${r.told.slice(-2).join(' / ')}`);
  return r;
}

/** Something pressed with a city's own API asked straight, as if the edge still sent people there. */
async function pressIn(s, city) {
  const who = s.people.from + 3, id = s.people.auctions[0];
  return fetch(`${s.w.cities[city].api}/api/bid`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenFor(uid(who), SECRET)}`, 'X-Edge-Secret': 'the-edge-here', 'Idempotency-Key': randomUUID() }, body: JSON.stringify({ lotId: id, max: 90_000_000, auto: false }),
  }).then(async (r) => ({ status: r.status, said: await r.json().catch(() => null) }), (e) => ({ status: 0, said: e.message }));
}

/** Everything of theirs a city's database has had written in it since a moment, by anything at all. */
const since = (s, city, at) => s.w.rows(city, `select 'bids' as what, count(*)::int as n from bids where created_at > to_timestamp($1 / 1000.0) union all select 'top-ups', count(*)::int from balance_topups where created_at > to_timestamp($1 / 1000.0)
  union all select 'the clock', count(*)::int from clock_runs where started_at > to_timestamp($1 / 1000.0) union all select 'auctions closed', count(*)::int from lots where status in ('sold', 'passed') and ends_at > now() - interval '10 minutes' and updated_at > to_timestamp($1 / 1000.0)`, [at]);

const REHEARSALS = {
  over: {
    title: 'Everyone moved to Melbourne and back, with nothing lost',
    async go(s) {
      await asked(s, 'over', { WHY: 'A rehearsal of it' });
      s.there = await s.after('melbourne');
      await sleep(8_000);
      const sizes = () => [...s.w.google.clusters.values()].map((c) => `${c.city} ${c.cpus} ${c.availability}`).join(', ');
      if (sizes() !== 'sydney 2 ZONAL, melbourne 4 REGIONAL') s.wrong.push(`the databases are ${sizes()} with everyone in Melbourne`);
      await asked(s, 'over', { WHY: 'And back again' });
      s.back = await s.after('sydney');
      if (sizes() !== 'sydney 4 REGIONAL, melbourne 2 ZONAL') s.wrong.push(`the databases are ${sizes()} with everyone home again`);
    },
    wants: { city: 'sydney' },
  },

  lost: {
    title: 'Sydney unplugged; everyone in Melbourne; Sydney back; and everyone home again',
    async go(s) {
      const { w, people } = s;
      // three auctions with bids on them that are due to close while it's dark, and one that closes on time once it isn't
      const due = s.due = people.auctions.splice(0, 3), db = await w.db('sydney');
      await db.query(`update lots set ends_at = now() + (interval '45 seconds') * o.n from unnest($1::bigint[]) with ordinality o(id, n) where lots.id = o.id`, [due]);
      s.closes = new Map((await db.query('select id, ends_at from lots where id = any($1)', [due])).rows.map((r) => [Number(r.id), r.ends_at.getTime()]));
      // (Melbourne's as far behind as it would be on a bad day)
      w.cables['sydney line'].set('slow', 1200);
      await sleep(8_000);
      s.gone = Date.now();
      await w.kill('sydney');
      // (the watcher's texted somebody, who's looked at it and decided: here it's two minutes and a half)
      await sleep(150_000);
      const at = Date.now();
      await asked(s, 'lost', { WHY: 'All of Sydney has gone dark' });
      s.there = await s.after('melbourne', at);
      s.settled = Date.now();
      await sleep(10_000);
      // ---- what was lost is owned up to, and nothing's taken for what it isn't
      const move = (await w.rows('melbourne', `select * from city_moves where kind = 'lost'`))[0];
      const post = (await w.rows('melbourne', `select p.title, p.status, u.body from status_posts p join status_updates u on u.post_id = p.id where p.title like '%backup%'`))[0];
      if (!post) s.wrong.push("the status page doesn't say so");
      else w.note(`The status page: ${post.title}. ${post.body}`);
      s.told = move.facts.told;
      if (!(Math.abs(move.lost_from - s.gone) < 6_000)) s.wrong.push(`it says it lost what was done from ${move.lost_from?.toISOString()}, and Sydney went at ${new Date(s.gone).toISOString()}`);
      const left = await w.one('melbourne', `select value ? 'raise' from settings where key = 'city'`);
      if (left !== false) s.wrong.push("some listings' copies were never brought on");
      const now = new Map((await w.rows('melbourne', 'select id, rev, current_bid from lots where id = any($1)', [[...people.screens.keys()]])).map((r) => [Number(r.id), r]));
      for (const [id, on] of people.screens) if (Number(now.get(id).rev) < on.rev) s.wrong.push(`listing ${id}: somebody's page has copy ${on.rev}, newer than the ${now.get(id).rev} there is, so it would never change again`);
      // ---- auctions that should have closed in the dark have more time, and nobody won one they couldn't bid on
      await w.until(async () => (await w.rows('melbourne', 'select 1 from outages where done_at is null')).length === 0 && (await w.rows('melbourne', 'select 1 from outages')).length > 0, 120);
      for (const l of await w.rows('melbourne', 'select id, status, ends_at from lots where id = any($1)', [due])) {
        const was = s.closes.get(Number(l.id));
        if (l.status !== 'live' || l.ends_at.getTime() < was + 50 * 60_000) s.wrong.push(`listing ${l.id} was due to close at ${new Date(was).toISOString()}, in the dark: it's ${l.status}, and closes at ${l.ends_at.toISOString()}`);
      }
      const o = (await w.rows('melbourne', 'select minutes, hours from outages order by id desc limit 1'))[0];
      w.note(`An outage of ${o?.minutes} minutes: ${o?.hours} hours more for what was due to close`);
      // ---- Sydney's back, just as it was: it's to do nothing at all
      await w.back('sydney');
      await w.until(async () => (await w.says('sydney')) !== null, 60);
      await sleep(10_000);
      const tried = await pressIn(s, 'sydney');
      if (tried.status !== 503 || tried.said?.code !== 'busy') s.wrong.push(`Sydney took something when it came back: ${JSON.stringify(tried)}`);
      const did = (await since(s, 'sydney', s.gone + 1000)).filter((x) => x.n > 0);
      if (did.length) s.wrong.push(`Sydney did things when it came back: ${JSON.stringify(did)}`);
      // ---- it's given a new copy, and then everyone goes home
      await asked(s, 'again', {}, { says: /Sydney's ready to take over/ });
      await asked(s, 'over', { WHY: 'Everyone home to Sydney' });
      s.back = await s.after('sydney');
    },
    wants: { city: 'sydney', behind: 4 },
  },

  cut: {
    title: 'Sydney cut off from everything, but still going inside',
    async go(s) {
      const { w } = s;
      s.gone = Date.now();
      w.cutOff('sydney');
      await w.until(async () => (await w.says('sydney'))?.in_charge === false, 30);
      s.stopped = (Date.now() - s.gone) / 1000;
      w.note(`Sydney's servers stopped by themselves after ${s.stopped} seconds`);
      if (s.stopped > 12) s.wrong.push(`Sydney's servers went on for ${s.stopped} seconds with nobody there`);
      await sleep(5_000);
      const at = Date.now();
      await asked(s, 'lost', { WHY: "Sydney can't be reached from anywhere" });
      const tried = await pressIn(s, 'sydney');
      if (tried.status !== 503) s.wrong.push(`Sydney took a bid while it was cut off: ${JSON.stringify(tried)}`);
      s.there = await s.after('melbourne', at);
      const did = (await since(s, 'sydney', at)).filter((x) => x.n > 0);
      if (did.length) s.wrong.push(`Sydney went on doing things: ${JSON.stringify(did)}`);
      // the line's mended: it hears at once that it isn't in charge
      await w.back('sydney');
      await sleep(8_000);
      const it = await w.says('sydney');
      if (it?.in_charge !== false || !/Melbourne's in charge/.test(it?.why ?? '')) s.wrong.push(`with the line mended, Sydney says ${JSON.stringify(it)}`);
    },
    wants: { city: 'melbourne', behind: 4, left: true },
  },

  stops: {
    title: 'The job that moves everyone is stopped half way, four times',
    async go(s) {
      const { w } = s;
      const kill = async (city, step) => {
        if (!await w.until(() => w.google.kept('move.json')?.step === step && w.google.kept('move.json')?.status === 'going', 60)) return void s.wrong.push(`it never got to "${step}"`);
        if (step === 'hold') await w.until(() => [...w.google.clusters.values()].some((c) => c.state === 'MAINTENANCE'), 30);
        for (const e of w.clouds[city].executions.values()) if (!e.completionTime) { w.note(`the job's killed at "${step}"`); e.child.kill('SIGKILL'); }
      };
      const over = asked(s, 'over', { WHY: 'A rehearsal of it' });
      for (const step of ['wake', 'hold', 'settle']) await kill('melbourne', step);
      await over;
      s.there = await s.after('melbourne');
      await sleep(5_000);
      const back = asked(s, 'over', { WHY: 'And back again' });
      await kill('sydney', 'begin');
      await back;
      s.back = await s.after('sydney');
    },
    wants: { city: 'sydney' },
  },

  fails: {
    title: "The two databases won't change places, so everyone stays where they are",
    async go(s) {
      s.w.google.failSwitch = true;
      const r = await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /couldn't change places/ });
      void r;
      s.there = await s.after('sydney');
      const m = (await s.w.rows('sydney', 'select status, words from city_moves order by id desc limit 1'))[0];
      if (m?.status !== 'stopped' || !/couldn't change places/.test(m.words)) s.wrong.push(`it's written down as ${JSON.stringify(m)}`);
      // (and there's nothing to stop it being asked for again)
      await asked(s, 'over', { WHY: 'Another go at it' });
      await s.after('melbourne');
      await asked(s, 'over', { WHY: 'And home' });
      s.back = await s.after('sydney');
    },
    wants: { city: 'sydney' },
  },

  refused: {
    title: "Things that shouldn't be done, and aren't: nobody notices",
    async go(s) {
      const { w } = s;
      // somebody thinks Sydney's gone, and it hasn't
      await asked(s, 'lost', { WHY: "I can't get on to it from here" }, { code: 1, says: /still answers/ });
      // Melbourne's copy has stopped keeping up
      const copy = await w.db('melbourne');
      await copy.query('select pg_wal_replay_pause()');
      await sleep(3_000);
      await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /seconds behind/ });
      await copy.query('select pg_wal_replay_resume()');
      // an auction with a bid on it is about to close
      const id = s.people.auctions.splice(0, 1)[0], db = await w.db('sydney');
      await db.query(`update lots set ends_at = now() + interval '20 minutes', bid_count = greatest(bid_count, 1) where id = $1`, [id]);
      await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /closes? in the next half hour/ });
      await db.query(`update lots set ends_at = now() + interval '3 hours' where id = $1`, [id]);
      // a new version's on its way up
      await db.query(`insert into updates (release, asked_by, status, seen_at) values (repeat('b', 40), 'the rehearsal', 'going', now())`);
      await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /new version is going up/ });
      await db.query(`update updates set status = 'done', ended_at = now()`);
      await s.after('sydney');
    },
    wants: { city: 'sydney', press: 0 },
  },

  versions: {
    title: "Melbourne's website is on an older version: the daily look puts it on the same one",
    world: { behind: true },
    async go(s) {
      if (!('web:now' in s.w.clouds.melbourne.on('web'))) s.wrong.push(`Melbourne's website is still on ${JSON.stringify(s.w.clouds.melbourne.on('web'))}`);
      await asked(s, 'over', { WHY: 'A rehearsal of it' });
      s.there = await s.after('melbourne');
      const home = await s.people.call('GET', '/', { accept: 'text/html' });
      if (!home.text.includes(`data-release="${RELEASE.slice(0, 7)}"`)) s.wrong.push(`people in Melbourne are on another version of the website: ${/data-release="(\w*)"/.exec(home.text)?.[1]}`);
    },
    wants: { city: 'melbourne' },
  },
};

async function rehearse(name) {
  const r = REHEARSALS[name];
  console.log('');
  say(`${name}: ${r.title}`);
  const s = { wrong: [] }, w = s.w = await World.make({ loud: LOUD, say, ...(r.world ?? {}) });
  let how;
  try {
    const people = s.people = new People({ at: `http://127.0.0.1:${EDGE}`, lots: w.lots, auctions: w.auctions, buyers: w.buyers, secret: SECRET, people: 22 });
    // the first look, as the clock has one done every day: it says which city's in charge
    const look = await w.ask('check');
    if (look.code !== 0) s.wrong.push(`the first look ended ${look.code}: ${look.told.slice(-3).join(' / ')}`);
    const watch = s.watch = new Watch(w);
    people.start();
    await sleep(r.before ?? 10_000);
    s.after = async (city, from) => {
      const move = w.google.kept('move.json');
      const at = Date.now();
      const o = await open(w, people);
      if (o === null) s.wrong.push(`nobody could do anything in ${city} within a minute of it being over`);
      return { gap: move?.held && move?.open ? s1(Date.parse(move.open) - Date.parse(move.held)) : null, asked: from && move?.open ? s1(Date.parse(move.open) - from) : null, took: s1(Date.parse(move?.seen ?? 0) - Date.parse(move?.began ?? 0)), at };
    };
    const from = Date.now();
    await r.go(s);
    const settled = Date.now();
    await sleep(8_000);
    await people.stop();
    await watch.stop();
    how = { ...people.how(from), there: s.there, back: s.back };
    // ---- was it as it should be?
    const { wants } = r;
    const now = w.google.kept('in-charge.json');
    if (now?.city !== wants.city) s.wrong.push(`${now?.city}'s in charge, not ${wants.city}`);
    for (const c of ['sydney', 'melbourne']) { const it = await w.says(c); if ((it?.in_charge === true) !== (c === wants.city)) s.wrong.push(`${c}'s servers say in_charge ${it?.in_charge} (${it?.why ?? 'no answer'})`); }
    if (watch.both.length) s.wrong.push(`both cities said they were in charge at once, ${watch.both.length} times`);
    if (how.wrong) s.wrong.push(`${how.wrong} of ${how.asked} went wrong for people: ${Object.entries(how.kinds).map(([k, n]) => `${k} ×${n}`).join('; ')}`);
    if (wants.press !== undefined && how.press > wants.press) s.wrong.push(`somebody had to wait ${how.press} s for something to go in`);
    const still = people.how(settled);
    if (still.told) s.wrong.push(`${still.told} were still being told to wait after it was over`);
    const k = s.kept = await kept(w, wants.city, people, s.gone ? { from: s.gone } : {});
    if (k.missing.length) s.wrong.push(`${k.missing.length} things people were told had gone in aren't there: ${JSON.stringify(k.missing.slice(0, 3))}`);
    if (k.twice.length || k.given.length) s.wrong.push(`numbers given out twice: ${JSON.stringify([...k.twice, ...k.given].slice(0, 3))}`);
    if (s.gone) {
      const before = await kept(w, wants.city, people, { to: s.gone });
      how.lost = before.missing.length;
      how.of = people.presses.filter((p) => p.t < s.gone && p.t > s.gone - 60_000).length;
      how.lostFrom = before.missing.length ? s1(s.gone - Math.min(...before.missing.map((p) => p.t))) : 0;
      if (before.given.length) s.wrong.push(`${before.given.length} numbers people had been given are somebody else's now: ${JSON.stringify(before.given.slice(0, 3))}`);
      if (how.lostFrom > (wants.behind ?? 0)) s.wrong.push(`something told ${how.lostFrom} seconds before it went was lost`);
    }
    for (const c of ['sydney', 'melbourne']) { const on = [...w.google.jobs.values()].filter((j) => j.city === c && j.state === 'ENABLED').length; if (!w.cities[c].gone && on !== (c === wants.city ? 3 : 0) && !(wants.left && c !== wants.city)) s.wrong.push(`${on} of ${c}'s clocks are going`); }
    if (w.google.list !== wants.city && w.google.list) s.wrong.push(`the edge's list says ${w.google.list}`);
    if (r.more) await r.more(s);
  } catch (e) {
    s.wrong.push(e.stack);
  }
  if (s.wrong.length && !LOUD) for (const [t, l] of w.log.slice(-90)) console.log(`           ${Math.round((t - t0) / 1000)}: ${l}`);
  fs.writeFileSync(`${WORK}/missed-${name}.json`, JSON.stringify(s.people?.missed ?? []));
  if (KEEP && s.wrong.length) { say(`Left up to look at: http://127.0.0.1:${EDGE} (Ctrl+C stops it)`); await new Promise(() => {}); }
  await w.down();
  if (how) {
    say(`${how.asked} things asked for; ${how.wrong} went wrong; ${how.kept} came from a copy kept (the oldest ${how.old} s)`);
    say(`the longest anybody waited: ${how.press} s for something to go in, ${how.page} s for a page, ${how.live} s for a price, ${how.theirs} s for their own page; ${how.told} told to try again in a moment`);
    for (const [k, v] of Object.entries({ there: how.there, back: how.back })) if (v) say(`${k}: nothing could be sent for ${v.gap} s${v.asked ? `, and it was all working ${v.asked} s after it was asked for` : ''}; the job took ${v.took} s`);
    if (how.lost !== undefined) say(`${how.lost} of the ${how.of} things that went in during its last minute were lost, the oldest from ${how.lostFrom} s before`);
  }
  for (const x of s.wrong) say(`  WRONG  ${x}`);
  if (!s.wrong.length) say('  as it should be');
  return { name, title: r.title, ok: !s.wrong.length, wrong: s.wrong, ...how };
}

if (!fs.existsSync(`${WORK}/base`)) { console.error('Make the database first: bash tests/updates/db.sh && bash tests/cities/db.sh'); process.exit(2); }
const results = [];
for (const name of wanted.length ? wanted : Object.keys(REHEARSALS)) {
  if (!REHEARSALS[name]) { console.error(`There's no rehearsal called ${name}: ${Object.keys(REHEARSALS).join(', ')}`); process.exit(2); }
  results.push(await rehearse(name));
}
console.log('');
fs.writeFileSync(`${WORK}/results.json`, JSON.stringify(results, null, 1));
for (const r of results) say(`${r.ok ? 'as it should be' : 'WRONG         '}  ${r.title}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
