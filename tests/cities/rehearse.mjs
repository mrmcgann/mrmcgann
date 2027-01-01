// Losing a city, and leaving one, rehearsed here with people on the site all the while (tests/cities/README.md):
//   node --experimental-strip-types --no-warnings tests/cities/rehearse.mjs            every one of them
//   node --experimental-strip-types --no-warnings tests/cities/rehearse.mjs over lost  only these
//   … --loud  says everything as it happens;  --keep  leaves one that didn't end as it should up to look at
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { tokenFor, uid } from '../load/lib.mjs';
import { Postgres, sleep } from './google.mjs';
import { People } from './people.mjs';
import { BEFORE, EDGE, RELEASE, SECRET, WORK, World } from './world.mjs';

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

/** A city that was lost is back, just as it was: it's to do nothing at all, until it's given a new copy; and then everyone goes home to it. */
async function home(s) {
  const { w } = s;
  await w.back('sydney');
  await w.until(async () => (await w.says('sydney')) !== null, 60);
  await sleep(10_000);
  const tried = await pressIn(s, 'sydney');
  if (tried.status !== 503 || tried.said?.code !== 'busy') s.wrong.push(`Sydney took something when it came back: ${JSON.stringify(tried)}`);
  const did = (await since(s, 'sydney', s.gone + 1000)).filter((x) => x.n > 0);
  if (did.length) s.wrong.push(`Sydney did things when it came back: ${JSON.stringify(did)}`);
  await asked(s, 'again', {}, { says: /Sydney's ready to take over/ });
  await asked(s, 'over', { WHY: 'Everyone home to Sydney' });
  s.back = await s.after('sydney');
}

/** What people were told of it, on the status page and by a notice, and what's written down. */
async function owned(s) {
  const { w } = s;
  const move = (await w.rows('melbourne', `select * from city_moves where kind = 'lost'`))[0];
  const post = (await w.rows('melbourne', `select p.title, p.status, u.body from status_posts p join status_updates u on u.post_id = p.id where p.title like '%backup%'`))[0];
  if (!post) s.wrong.push("the status page doesn't say so");
  else w.note(`The status page: ${post.title}. ${post.body}`);
  s.told = move.facts.told;
  if (await w.one('melbourne', `select value ? 'raise' from settings where key = 'city'`) !== false) s.wrong.push("some listings' copies were never brought on");
  const now = new Map((await w.rows('melbourne', 'select id, rev from lots where id = any($1)', [[...s.people.screens.keys()]])).map((r) => [Number(r.id), Number(r.rev)]));
  for (const [id, on] of s.people.screens) if (now.get(id) < on.rev) s.wrong.push(`listing ${id}: somebody's page has copy ${on.rev}, newer than the ${now.get(id)} there is, so it would never change again`);
  return { move, post };
}

/** One of the backup jobs, run as the clock has it run, and what's written down of it. */
async function backup(s, city, kind, { code = 0, says } = {}) {
  const r = await s.w.job(city, 'backup', ['backup', kind]);
  const it = (await s.w.rows('sydney', 'select * from backup_runs where kind = $1 order by id desc limit 1', [kind]))[0];
  if (r.code !== code) s.wrong.push(`"${kind}" ended ${r.code}, not ${code}: ${r.said.trim().split('\n').slice(-2).join(' / ')}`);
  if (it?.ok !== (code === 0)) s.wrong.push(`"${kind}" is written down as ${it?.ok}: ${it?.words}`);
  if (says && !says.test(it?.words ?? '')) s.wrong.push(`"${kind}" never said ${says}: ${it?.words}`);
  return it;
}

/** How big each city's database is, and whether it has another beside it. */
const sizes = (w) => [...w.google.clusters.values()].map((c) => `${c.city} ${c.cpus} ${c.availability}`).join(', ');

/** The services a city's keeping servers going for. */
const awake = (w, city) => Object.values(w.clouds[city].services).filter((x) => w.clouds[city].kept(x)).map((x) => x.name);

/**
 * How it's all left: where everyone is, a database as big as it has to be with another beside it, its servers kept going and its clock; and in the
 * other city nothing that costs us for nothing, only a small copy.
 */
function left(w, here, marker) {
  const wrong = [];
  for (const c of ['sydney', 'melbourne']) {
    if (w.cities[c].gone) continue;
    const db = w.google.clusters.get(`${w.cities[c].region}/${marker.clusters[c]}`), is = db && `${db.cpus} ${db.availability}`;
    if (c === here ? is !== '4 REGIONAL' : db?.copyOf && is !== '2 ZONAL') wrong.push(`${c}'s database is left ${is}`);
    if (c !== here && awake(w, c).length) wrong.push(`${c}'s ${awake(w, c).join(', ')} are kept going, and nobody's there`);
    if (c === here && awake(w, c).length !== 3) wrong.push(`${awake(w, c).join(', ') || 'none'} of ${c}'s are kept going, and everyone's there`);
    const on = [...w.google.jobs.values()].filter((j) => j.city === c && j.state === 'ENABLED').length;
    if (on !== (c === here ? 3 : 0)) wrong.push(`${on} of ${c}'s clocks are going`);
  }
  return wrong;
}

const REHEARSALS = {
  over: {
    title: 'Everyone moved to Melbourne and back, with nothing lost',
    async go(s) {
      const { w } = s;
      // (the daily look's half way through when it's asked for, and what it's asking is slow to answer: by the time it gets to whose clock's going, and
      // what can be put to rest, everyone's been moved. It gets in nobody's way)
      w.google.slow = true;
      const look = w.ask('check');
      if (!await w.until(() => w.google.held, 60)) s.wrong.push('the look never got as far as asking the edge');
      await asked(s, 'over', { WHY: 'A rehearsal of it' });
      w.google.slow = false;
      const { code, told } = await look;
      if (code !== 1 || !/Everyone's just been moved to Melbourne/.test(told.at(-1))) s.wrong.push(`the look that was overtaken ended ${code}: ${told.at(-1)}`);
      s.there = await s.after('melbourne');
      await sleep(8_000);
      s.wrong.push(...left(w, 'melbourne', w.google.kept('in-charge.json')));
      if (sizes(w) !== 'sydney 2 ZONAL, melbourne 4 REGIONAL') s.wrong.push(`the databases are ${sizes(w)} with everyone in Melbourne`);
      const back = asked(s, 'over', { WHY: 'And back again' });
      if (!await w.until(() => w.google.kept('move.json')?.step === 'wake', 60)) s.wrong.push('it never began to wake Sydney');
      await asked(s, 'check', {}, { code: 1, says: /Everyone's being moved to Sydney just now/ });
      await back;
      s.back = await s.after('sydney');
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
      const { move } = await owned(s);
      if (!(Math.abs(move.lost_from - s.gone) < 6_000)) s.wrong.push(`it says it lost what was done from ${move.lost_from?.toISOString()}, and Sydney went at ${new Date(s.gone).toISOString()}`);
      // ---- auctions that should have closed in the dark have more time, and nobody won one they couldn't bid on
      // (asked as one question: it's found a moment before they're moved, and that can be between two)
      await w.until(async () => (await w.rows('melbourne', 'select 1 from outages having count(*) > 0 and count(*) = count(done_at)')).length > 0, 120);
      for (const l of await w.rows('melbourne', 'select id, status, ends_at from lots where id = any($1)', [due])) {
        const was = s.closes.get(Number(l.id));
        if (l.status !== 'live' || l.ends_at.getTime() < was + 50 * 60_000) s.wrong.push(`listing ${l.id} was due to close at ${new Date(was).toISOString()}, in the dark: it's ${l.status}, and closes at ${l.ends_at.toISOString()}`);
      }
      const o = (await w.rows('melbourne', 'select minutes, hours from outages order by id desc limit 1'))[0];
      w.note(`An outage of ${o?.minutes} minutes: ${o?.hours} hours more for what was due to close`);
      await home(s);
    },
    wants: { city: 'sydney', behind: 4 },
  },

  copies: {
    title: "No copy of the database in Melbourne, only a backup: Sydney unplugged, and everyone carries on from that",
    world: { copy: false },
    // (the nightly one, kept in Melbourne: without it there's nothing there to carry on from, and the daily look says so)
    async first(s) { await backup(s, 'sydney', 'copied', { says: /kept in Melbourne/ }); },
    async go(s) {
      const { w } = s;
      s.taken = Date.parse([...w.google.backups.values()].at(-1).createTime);
      await sleep(6_000);
      s.gone = Date.now();
      await w.kill('sydney');
      await sleep(20_000);
      const at = Date.now();
      await asked(s, 'lost', { WHY: 'All of Sydney has gone dark' });
      if (!w.log.some(([, l]) => /newest backup there, from .* is being put back/.test(l))) s.wrong.push("it never said it was carrying on from a backup");
      s.there = await s.after('melbourne', at);
      s.behind = (s.gone - s.taken) / 1000 + 2;
      await sleep(8_000);
      const { move, post } = await owned(s);
      if (!/the backup we took on/.test(post?.body ?? '')) s.wrong.push(`the status page says ${post?.body}`);
      if (!(Math.abs(move.lost_from - s.taken) < 3_000) || !move.facts.backup) s.wrong.push(`it's written down as ${JSON.stringify(move)}`);
      await home(s);
    },
    wants: { city: 'sydney' },
  },

  backups: {
    title: "Every kind of backup taken, put back and looked through; broken ones found out; and all of it opened again with nothing of Google's",
    world: { elsewhere: true },
    async go(s) {
      const { w } = s, { elsewhere } = w;
      await backup(s, 'sydney', 'copied', { says: /kept in Melbourne/ });
      const sealed = await backup(s, 'sydney', 'sealed', { says: /rows are sealed .* locked until/ });
      // whoever keeps it can't read any of it
      const kept = Buffer.concat([...elsewhere.objects].filter(([k]) => !k.endsWith('.json')).map(([, o]) => o.body)), [who] = await w.rows('sydney', 'select email, last_name from profiles order by created_at limit 1'), title = await w.one('sydney', 'select title from lots order by id desc limit 1');
      for (const x of [who.email, title, 'profiles', 'COPY']) if (x && kept.includes(x)) s.wrong.push(`the other company can read "${x}" in it`);
      w.note(`${elsewhere.objects.size} things are with the other company, ${kept.length} bytes, of a database of ${await w.one('sydney', 'select pg_database_size(current_database())')}`);
      s.restored = await backup(s, 'melbourne', 'restored', { says: /was put back in .* and everything's in it/ });
      s.opened = await backup(s, 'sydney', 'opened', { says: /each the same as when it was sealed/ });
      // (all but the one table that no migration made: the load test's own)
      const theirs = Number(await w.one('sydney', 'select count(*) from load_built'));
      if (Number(s.opened.row_count) !== Number(sealed.row_count) - theirs) s.wrong.push(`${sealed.row_count} rows went in and ${s.opened.row_count} came out, not counting ${theirs}`);

      // ---- ones that aren't right are found out
      const last = [...elsewhere.objects.keys()].filter((k) => !k.endsWith('.json')).at(-1), body = elsewhere.objects.get(last).body;
      const spoilt = Buffer.from(body); spoilt[spoilt.length >> 1] ^= 1;
      elsewhere.objects.get(last).body = spoilt;
      await backup(s, 'sydney', 'opened', { code: 1 });
      elsewhere.objects.delete(last);
      await backup(s, 'sydney', 'opened', { code: 1, says: /missing/ });
      elsewhere.objects.set(last, { body, at: new Date(), until: new Date() });
      elsewhere.days = 0;
      await backup(s, 'sydney', 'sealed', { code: 1, says: /nothing stops them being deleted/ });
      elsewhere.days = 35;
      // (one of Google's that half of it's missing from, for whatever reason)
      const newest = [...w.google.backups.values()].at(-1), half = new Postgres(newest.dir, 5449, w.note);
      await half.start();
      await half.in('tyrebiter', 'begin; set local session_replication_role = replica; delete from bids where id % 2 = 0; commit');
      await half.stop();
      await backup(s, 'melbourne', 'restored', { code: 1, says: /it has [\d,]+ bids, and there are [\d,]+ now/ });
      // (one that couldn't be done away with is said to be costing us, and whatever's tried next does away with it first)
      w.google.failDelete = true;
      await backup(s, 'sydney', 'opened', { code: 1, says: /each the same as when it was sealed\. But "check-\S+" couldn't be done away with afterwards, so it's costing us/ });
      await backup(s, 'sydney', 'opened', { says: /each the same as when it was sealed/ });
      // (nothing that was put back to be looked through is left behind, costing us)
      const left = [...w.google.clusters.keys()].filter((k) => k.includes('/check-'));
      if (left.length) s.wrong.push(`${left.join(', ')} still there`);

      // ---- and with all of Google gone: a person's own key, an empty database anywhere, and this image
      const p = await Postgres.fresh(`${WORK}/now/by-hand`, 5448, w.note);
      await p.start();
      fs.writeFileSync(`${WORK}/now/owner.pem`, w.keys.owner.privateKey, { mode: 0o600 });
      const theirKeys = Object.fromEntries(Object.entries(w.sealing()).filter(([k]) => !/OwnerKey|CheckKey/.test(k))), into = 'Host=127.0.0.1;Port=5448;Username=postgres;Database=tyrebiter';
      const wrong = await w.byHand(['backup', 'open'], { ...theirKeys, Backup__KeyFile: `${WORK}/now/owner.pem`, Backup__Passphrase: 'not this one', ConnectionStrings__Database: into });
      if (wrong.code !== 1) s.wrong.push(`it opened with the wrong passphrase: ${wrong.said}`);
      const list = await w.byHand(['backup', 'list'], theirKeys);
      if (list.code !== 0 || !/2 kept with/.test(list.said)) s.wrong.push(`what's kept there is ${list.said}`);
      const open = await w.byHand(['backup', 'open'], { ...theirKeys, Backup__KeyFile: `${WORK}/now/owner.pem`, Backup__Passphrase: w.keys.passphrase, ConnectionStrings__Database: into });
      if (open.code !== 0 || !/It's all back as it was/.test(open.said)) s.wrong.push(`by hand it ended ${open.code}: ${open.said.trim().split('\n').at(-1)}`);
      const again = await w.byHand(['backup', 'open'], { ...theirKeys, Backup__KeyFile: `${WORK}/now/owner.pem`, Backup__Passphrase: w.keys.passphrase, ConnectionStrings__Database: into });
      if (again.code !== 1 || !/nothing was changed/.test(again.said)) s.wrong.push(`it was put over one that's there: ${again.said.trim().split('\n').at(-1)}`);
      // a Tyrebiter started on that answers
      const live = Number(await p.in('tyrebiter', `select count(*) from lots where status = 'live'`)), it = await w.alone(into);
      if (it.live !== live || !live) s.wrong.push(`a Tyrebiter started on it says there are ${it.live} for sale, of ${live}: ${it.said}`);
      await p.stop('immediate');
    },
    wants: { city: 'sydney', press: 3 },
  },

  cut: {
    title: 'Sydney cut off from everything, but still going inside',
    // (with a copy kept as big as Sydney's: one has nothing beside it to carry on from, however big it is, until it's in charge)
    world: { copyCpus: 4, city: { City__CopyProcessors: '4' } },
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
      // the next day's look: what was left going there is put to rest, and it says there's no copy to go home to
      await asked(s, 'check', {}, { code: 1, says: /The database in Sydney isn't a copy/ });
    },
    wants: { city: 'melbourne', behind: 4 },
  },

  stops: {
    title: 'The job that moves everyone is stopped half way, four times; and three more while it takes over from a Sydney that has gone',
    async go(s) {
      const { w } = s;
      const kill = async (city, step) => {
        if (!await w.reached(() => { const move = w.google.kept('move.json'); return move?.step === step && move.status === 'going'; }, 60)) return void s.wrong.push(`it never got to "${step}"`);
        if (step === 'hold') await w.until(() => [...w.google.clusters.values()].some((c) => c.state === 'MAINTENANCE'), 30);
        // (the moment the database has been told, and before that's written down anywhere else)
        if (step === 'takeover') { const db = await w.db(city); for (const until = Date.now() + 20_000; Date.now() < until && (await db.query(`select value ->> 'city' as c from settings where key = 'city'`)).rows[0].c !== city;) await sleep(5); }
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
      await sleep(5_000);
      s.gone = Date.now();
      await w.kill('sydney');
      await sleep(5_000);
      const at = Date.now(), lost = asked(s, 'lost', { WHY: 'All of Sydney has gone dark' }, { says: /Everyone's in Melbourne\. The last it had from Sydney was at/ });
      for (const step of ['letgo', 'takeover', 'settle']) await kill('melbourne', step);
      await lost;
      await s.after('melbourne', at);
      await owned(s);
    },
    wants: { city: 'melbourne', behind: 4 },
  },

  midway: {
    title: "Sydney goes while everyone's being moved out of it",
    async go(s) {
      const { w } = s;
      const over = asked(s, 'over', { WHY: 'Sydney is in trouble' }, { code: 1, says: /doesn't answer now: if all of Sydney's gone, ask for the other one/ });
      if (!await w.until(() => w.google.kept('move.json')?.step === 'hold', 60)) s.wrong.push('it never got as far as handing over');
      // (and something else that was half way there, which nobody's left to finish)
      await (await w.db('sydney')).query(`insert into updates (release, asked_by, status, seen_at, state) values (repeat('b', 40), 'the rehearsal', 'going', now(), '{"old": {"api": "api-00001-abc"}}')`);
      if (!await w.until(() => [...w.google.clusters.values()].some((c) => c.state === 'MAINTENANCE'), 60)) s.wrong.push('the two never began to change places');
      s.gone = Date.now();
      await w.kill('sydney');
      await over;
      await sleep(5_000);
      const at = Date.now();
      await asked(s, 'lost', { WHY: "And now all of it's gone" });
      s.there = await s.after('melbourne', at);
      const moves = await w.rows('melbourne', 'select kind, status, words from city_moves order by id');
      if (moves.length !== 2 || moves[0].status !== 'stopped' || !/Sydney went before it was finished/.test(moves[0].words) || moves[1].kind !== 'lost' || moves[1].status !== 'done') s.wrong.push(`the moves are written down as ${JSON.stringify(moves)}`);
      const [up] = await w.rows('melbourne', 'select status, why, holder from updates order by id desc limit 1');
      if (up.status !== 'stopped' || !/Sydney went while it was going up/.test(up.why) || up.holder) s.wrong.push(`the version that was going up is written down as ${JSON.stringify(up)}`);
    },
    wants: { city: 'melbourne', behind: 4 },
  },

  growing: {
    title: "Sydney goes while Melbourne's copy is still being made bigger, for everyone to be moved to it",
    async go(s) {
      const { w } = s;
      // (it's minutes at Google, and nothing else is begun on that database meanwhile)
      w.google.sizeMs = 30_000;
      const over = asked(s, 'over', { WHY: 'Google says Sydney is in trouble' }, { code: 1, says: /"lost" was asked for since, and has taken over from this one/ });
      if (!await w.until(() => [...w.google.clusters.values()].some((c) => c.busy), 60)) s.wrong.push('it never began to make the copy bigger');
      await sleep(2_000);
      s.gone = Date.now();
      await w.kill('sydney');
      await sleep(2_000);
      // (nobody waits for that one to find out: whoever asks for this has just been told Sydney's gone)
      const at = Date.now();
      await asked(s, 'lost', { WHY: "And now all of it's gone" });
      s.there = await s.after('melbourne', at);
      if (!(s.there.asked < 45)) s.wrong.push(`it was ${s.there.asked} s from when it was asked for until anything went in`);
      await over;
      const moves = await w.rows('melbourne', 'select kind, status, words from city_moves order by id');
      if (moves.length !== 2 || moves[0].status !== 'stopped' || !/Sydney went before it was finished/.test(moves[0].words) || moves[1].kind !== 'lost' || moves[1].status !== 'done') s.wrong.push(`the moves are written down as ${JSON.stringify(moves)}`);
    },
    wants: { city: 'melbourne', behind: 4 },
  },

  hurry: {
    title: "Sydney's in trouble and nobody can wait: everyone's moved with an auction about to close, and the database is made bigger once they're there",
    async go(s) {
      const { w } = s;
      w.google.sizeMs = 20_000;
      const id = s.people.auctions.splice(0, 1)[0], db = await w.db('sydney');
      await db.query(`update lots set ends_at = now() + interval '20 minutes', bid_count = greatest(bid_count, 1) where id = $1`, [id]);
      const at = Date.now(), over = asked(s, 'over', { WHY: 'Google says Sydney is in trouble', ANYWAY: 'true' });
      if (!await w.until(() => w.google.kept('in-charge.json').city === 'melbourne', 60)) s.wrong.push("Melbourne wasn't in charge within a minute");
      if (sizes(w) !== 'sydney 4 REGIONAL, melbourne 2 ZONAL') s.wrong.push(`the databases were ${sizes(w)} as everyone was moved: it waited for something it needn't`);
      await over;
      s.there = await s.after('melbourne', at);
    },
    wants: { city: 'melbourne' },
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
      // (Melbourne's copy had been made as big as Sydney's for it: the next day's look makes it small again, or it'd cost as much from here on)
      if (sizes(s.w) !== 'sydney 4 REGIONAL, melbourne 4 REGIONAL') s.wrong.push(`the databases are ${sizes(s.w)} once it was put back`);
      await asked(s, 'check', {}, { says: /Melbourne's ready to take over/ });
      s.wrong.push(...left(s.w, 'sydney', s.w.google.kept('in-charge.json')));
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
      // Melbourne's copy has stopped keeping up, and a bigger machine doesn't help
      const keeping = async (how) => { const copy = await w.db('melbourne'); await copy.query(`alter system ${how}`); await copy.query('select pg_reload_conf()'); };
      await keeping("set recovery_min_apply_delay = '1h'");
      await sleep(3_000);
      await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /seconds behind/ });
      await keeping('reset recovery_min_apply_delay');
      // an auction with a bid on it is about to close
      const id = s.people.auctions.splice(0, 1)[0], db = await w.db('sydney');
      await db.query(`update lots set ends_at = now() + interval '20 minutes', bid_count = greatest(bid_count, 1) where id = $1`, [id]);
      await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /closes? in the next half hour/ });
      await db.query(`update lots set ends_at = now() + interval '3 hours' where id = $1`, [id]);
      // a new version's on its way up
      await db.query(`insert into updates (release, asked_by, status, seen_at) values (repeat('b', 40), 'the rehearsal', 'going', now())`);
      await asked(s, 'over', { WHY: 'A rehearsal of it' }, { code: 1, says: /new version is going up/ });
      await db.query(`update updates set status = 'done', ended_at = now()`);
      // and Terraform's been run as if everyone were in Melbourne: its servers are kept going, and Sydney's aren't. The next day's look puts both right
      for (const [c, minInstanceCount] of [['sydney', 0], ['melbourne', 1]]) for (const x of Object.values(w.clouds[c].services)) x.doc.scaling = { minInstanceCount };
      await asked(s, 'check', {}, { says: /Melbourne's ready to take over/ });
      await s.after('sydney');
    },
    wants: { city: 'sydney', press: 0 },
  },

  versions: {
    title: "Melbourne's website is on an older version: the daily look puts it on the same one; and that's put back once everyone's there",
    world: { behind: true },
    async go(s) {
      const { w } = s;
      if (!('web:now' in s.w.clouds.melbourne.on('web'))) s.wrong.push(`Melbourne's website is still on ${JSON.stringify(s.w.clouds.melbourne.on('web'))}`);
      await asked(s, 'over', { WHY: 'A rehearsal of it' });
      s.there = await s.after('melbourne');
      const home = await s.people.call('GET', '/', { accept: 'text/html' });
      if (!home.text.includes(`data-release="${RELEASE.slice(0, 7)}"`)) s.wrong.push(`people in Melbourne are on another version of the website: ${/data-release="(\w*)"/.exec(home.text)?.[1]}`);
      // ---- it's no good, and it went up while everyone was in Sydney, where both versions of it have names of their own
      await (await w.db('melbourne')).query(`insert into updates (release, asked_by, status, took_over, started_at, ended_at, share, state) values ($1, 'the rehearsal', 'done', $2, now() - interval '1 hour', now() - interval '20 minutes', 100, $3)`,
        [RELEASE, BEFORE, JSON.stringify({ city: 'sydney', old: { api: 'api-in-sydney', live: 'live-in-sydney', web: 'web-in-sydney' }, new: { web: 'web-in-sydney-too' }, was: { api: 'api:now', live: 'api:now', web: 'web:before' } })]);
      await w.rows('melbourne', `select update_undo_ask('The photos are missing', 'the rehearsal')`);
      const back = await w.job('melbourne', 'update', ['update', 'go']);
      if (back.code !== 1) s.wrong.push(`putting it back ended ${back.code}: ${back.said.trim().split('\n').slice(-2).join(' / ')}`);
      const [up] = await w.rows('melbourne', 'select status, why from updates order by id desc limit 1');
      if (up.status !== 'undone' || !/The photos are missing/.test(up.why)) s.wrong.push(`it's written down as ${JSON.stringify(up)}`);
      // (at an address of its own: the edge gives the copy it has of the home page for a little while yet)
      const then = await s.people.call('GET', '/?after=it-was-put-back', { accept: 'text/html' });
      if (!then.text.includes(`data-release="${BEFORE.slice(0, 7)}"`)) s.wrong.push(`people are on ${/data-release="(\w*)"/.exec(then.text)?.[1]}, not the version before`);
      if (!('web:before' in w.clouds.sydney.on('web'))) s.wrong.push(`Sydney's website wasn't put on the same one: ${JSON.stringify(w.clouds.sydney.on('web'))}`);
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
    await r.first?.(s);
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
      if (how.lostFrom > (s.behind ?? wants.behind ?? 0)) s.wrong.push(`something told ${how.lostFrom} seconds before it went was lost`);
    }
    s.wrong.push(...left(w, wants.city, now));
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
    for (const [k, v] of Object.entries({ there: how.there, back: how.back })) if (v) say(`${k}: ${v.gap != null ? `nothing could be sent for ${v.gap} s` : 'nobody was held up on purpose'}${v.asked ? `${v.gap != null ? ', and' : ':'} it was all working ${v.asked} s after somebody asked for it` : ''}; the job took ${v.took} s`);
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
