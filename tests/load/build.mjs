// Fills the full-size database (README.md): a made-up Tyrebiter after a few years of trading.
//   node --experimental-strip-types tests/load/build.mjs        (LIVE=20000 USERS=80000 … for a smaller one)
// The database is made first by our own database job, the way production's is, with the sample listings in it.
import fs from 'node:fs';
import { CAT, MAKES, PART_BRANDS } from '../../src/lib/vehicles.ts';
import { LOT0, ROOT, SIZE, client } from './lib.mjs';

// The share of listings in each category, what they cost, whether they can have an asking price, and the sample listing
// each is copied from (supabase/seed.sql)
const MIX = [
  ['cars', 0.56, 1500, 90000, true, 10633], ['car-parts', 0.15, 10, 2500, false, 10714], ['motorbikes', 0.06, 800, 30000, true, 10660],
  ['trucks', 0.04, 8000, 250000, true, 10588], ['boats', 0.04, 1500, 120000, true, 10662], ['caravans', 0.04, 4000, 110000, true, 10661],
  ['trailers', 0.025, 400, 30000, true, 10711], ['motorbike-parts', 0.02, 10, 1500, false, 10714], ['boat-parts', 0.015, 10, 6000, false, 10714],
  ['motorbike-gear', 0.01, 10, 900, false, 10714], ['car-stereos', 0.01, 20, 1200, false, 10715], ['wrecked-cars', 0.01, 200, 15000, true, 10713],
  ['specialist-cars', 0.01, 8000, 180000, true, 10712], ['horse-floats', 0.005, 1500, 25000, true, 10711], ['buses', 0.003, 5000, 150000, true, 10588], ['aircraft', 0.002, 20000, 400000, true, 10710],
];

const db = await client();
const t0 = Date.now();
const samples = Number((await db.query('select count(*) from lots')).rows[0].count);
if (samples === 0) throw new Error('Load supabase/seed.sql into the database first: the listings are copied from its samples.');
if (Number((await db.query('select count(*) from lots where id > $1', [LOT0])).rows[0].count) > 0) throw new Error('This database is full already: make a fresh one first.');

// The makes and models of each category, the ones we list first the most common; a car's kinds take in utes and vans
const rows = [];
for (const [cat] of MIX) {
  const from = cat === 'cars' || cat === 'specialist-cars' || cat === 'wrecked-cars' ? ['cars', 'utes', 'vans'] : [cat];
  const pairs = [];
  for (const [make, by] of Object.entries(MAKES)) for (const f of from) for (const model of by[f] ?? []) pairs.push([make, model, f === 'utes' ? 'ute' : f === 'vans' ? 'van' : null]);
  if (pairs.length === 0) for (const brand of PART_BRANDS[cat] ?? ['Toyota', 'Ford', 'Mazda', 'Holden', 'Nissan', 'Mercury']) pairs.push([brand, 'Universal', null]);
  const kinds = CAT[cat].kinds.map((k) => k[0]);
  pairs.forEach(([make, model, kind], i) => rows.push([cat, i, make, model, kind ?? kinds[i % kinds.length]]));
}
await db.query('create temp table mk (cat text, n int, make text, model text, kind text)');
await db.query('insert into mk select * from unnest($1::text[], $2::int[], $3::text[], $4::text[], $5::text[])', [0, 1, 2, 3, 4].map((c) => rows.map((r) => r[c])));
await db.query('create index on mk (cat, n)');
await db.query('create temp table cats (cat text, lo float8, hi float8, price_lo numeric, price_hi numeric, can_ask boolean, sample bigint, silhouette text, backdrop text, usage text, makes int)');
let lo = 0;
const whole = MIX.reduce((sum, m) => sum + m[1], 0);
for (const [cat, share, from, to, ask, sample] of MIX) {
  const hi = lo + share / whole;
  await db.query('insert into cats values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)', [cat, lo, hi, from, to, ask, sample, CAT[cat].silhouette, CAT[cat].backdrop, CAT[cat].usage, rows.filter((r) => r[0] === cat).length]);
  lo = hi;
}

// A listing's own columns: what's its own, and everything else as its sample has it
const own = {
  id: 'g.id', status: 'g.status', title: 'g.title', short_title: 'g.title', vehicle_type: 'g.silhouette', backdrop: 'g.backdrop', category: 'g.cat', kind: 'g.kind', make: 'g.make', model: 'g.model', variant: 'null', body: 'null',
  subtitle: "case when g.tier is not null or g.n % 9 = 0 then 'One owner, full service history' end",
  year: "case when g.usage <> 'none' then g.y end", odometer: "case when g.usage = 'km' then (2026 - g.y) * 11000 + 5000 + (g.n % 9000) end",
  colour: "(array['White','Silver','Red','Blue','Grey','Black'])[1 + g.n % 6]", suburb: 'g.suburb', state: 'g.state', postcode: 'g.postcode', lat: 'g.lat', lng: 'g.lng', district: 'g.district',
  method: 'g.method', start_price: 'g.price', current_bid: 'b.now_at', bid_count: 'b.nb', leader_id: "case when b.nb > 0 and g.live then md5('u' || b.leader_n)::uuid end",
  asking_price: "case when g.method = 'classified' then g.price end", buy_now_price: "case when g.method = 'buynow' then g.price when g.method = 'auction' and g.n % 7 = 0 and b.nb = 0 then g.price * 2 end", buy_now_was: 'null',
  near_offer: "g.method = 'classified' and not g.dealer", show_phone: "g.method = 'classified'", quantity: "case when g.method = 'buynow' then 1 + g.n % 20 else 1 end", quantity_sold: '0', takes_offers: 'not g.dealer',
  has_reserve: 'b.reserve is not null', reserve_met: 'b.reserve is null or (b.nb > 0 and b.now_at >= b.reserve)', reserve_near: 'false',
  seller_id: 'g.seller', seller_type: "case when g.dealer then 'business' else 'private' end", gst_status: "case when g.dealer then 'inc' else 'private' end", dealer_tier: 'g.tier',
  package: "case when g.tier in ('premium', 'ultimate') then 'premium' when g.tier in ('standard', 'enhanced') then 'standard' when g.tier = 'lite' then 'basic' when g.n % 10 = 0 then 'premium' when g.n % 10 < 3 then 'standard' else 'basic' end",
  extras: "case when g.tier = 'enhanced' or g.n % 20 = 1 then '{highlight}'::text[] when g.n % 33 = 2 then '{feature}'::text[] else '{}'::text[] end",
  top_at: 'case when g.live then greatest(g.published, now() - (g.n % 14) * interval \'1 day\') end', boosted: "coalesce(g.live and g.tier in ('premium', 'ultimate') and g.n % 40 = 0, false)", featured: 'false', stock_ref: "case when g.dealer then 'L' || g.n end",
  starts_at: 'g.published', published_at: 'g.published', created_at: "g.published - interval '1 day'", updated_at: 'g.published', price_since: 'g.published', ends_at: 'g.ends', seo_changed_at: 'g.published', notified_status: 'null',
  winner_id: "case when g.status = 'sold' then md5('u' || b.leader_n)::uuid end", sold_price: "case when g.status = 'sold' then b.now_at end", sold_via: "case when g.status = 'sold' then 'auction' end",
  withdrawn_at: "case when g.status = 'cancelled' then g.published + (g.ends - g.published) * 0.4 end", cover_path: "'lots/' || g.id || '/0.jpg'", views: '20 + (g.n * 37) % 900', rev: '1 + b.nb',
  vin: "case when g.usage <> 'none' then upper(substr(md5('v' || g.id), 1, 17)) end", rego_plate: "case when g.usage = 'km' then upper(to_hex(g.id)) end", rego_state: "case when g.usage = 'km' then g.state end",
  condition: "case when g.usage = 'none' then 'used' when g.dealer and g.y >= 2025 and g.n % 3 = 0 then 'new' else 'used' end", safety: "case when g.cat = 'cars' then 1 + g.n % 5 end", safety_top: "case when g.cat = 'cars' then 1 + g.n % 5 end",
  verified: 't.verified', youtube: 'null', video_url: 'null', stock_ended: 'null', shop_item: 'null', ship_template: 'null', relisted_from: 'null', price_type: "'asking'",
};
const columns = (await db.query(`select a.attname from pg_attribute a where a.attrelid = 'lots'::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' order by a.attnum`)).rows.map((r) => r.attname);
const unknown = Object.keys(own).filter((c) => !columns.includes(c));
if (unknown.length) throw new Error(`Not columns of a listing: ${unknown.join(', ')}`);
const terms = (await db.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0].v;

let sql = fs.readFileSync(`${ROOT}/tests/load/seed.sql`, 'utf8');
const words = { ...SIZE, LOT0, TERMS: `'${terms}'`, LOT_COLUMNS: columns.map((c) => `"${c}"`).join(', '), LOT_VALUES: columns.map((c) => own[c] ?? `t."${c}"`).join(', ') };
for (const [k, v] of Object.entries(words)) sql = sql.replaceAll(`{{${k}}}`, String(v));
if (/\{\{\w+\}\}/.test(sql)) throw new Error(`Not filled in: ${sql.match(/\{\{\w+\}\}/)[0]}`);

for (const step of sql.split(/^--# /m).slice(1)) {
  const [name] = step.split('\n', 1);
  const t = Date.now();
  await db.query(step.slice(name.length));
  console.log(`${((Date.now() - t) / 1000).toFixed(1).padStart(6)} s  ${name}`);
}
// what was made up ends here: check.mjs holds only what's really bid to the rules
await db.query('drop table if exists load_built; create table load_built as select coalesce(max(id), 0) last_bid, now() at from bids; truncate live_changes');
const { rows: tables } = await db.query(`select relname, n_live_tup::bigint "rows", pg_size_pretty(pg_total_relation_size(relid)) size
  from pg_stat_user_tables where schemaname in ('public', 'auth') order by pg_total_relation_size(relid) desc limit 16`);
console.table(tables);
const { rows: [{ size }] } = await db.query('select pg_size_pretty(pg_database_size(current_database())) size');
console.log(`${size}, made in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
await db.end();
