// Every page's data, one at a time, on the full-size database: which are slow, and which have grown too big (README.md).
//   node tests/load/pages.mjs [slower than (ms), 60] [part of an address]
// Each is asked for with three different things (three listings, three members…), so nothing's answered from what was kept.
import { API, LOT0, SIZE, client, pick, tokenFor, uid } from './lib.mjs';

const SECRET = process.env.LOAD_JWT_SECRET || 'k'.repeat(48);
const slow = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 60);
const only = process.argv.slice(2).find((a) => !/^\d+$/.test(a));
const db = await client();
const one = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0];

// Someone on our team, an owner, for the staff pages
const boss = uid(SIZE.USERS);
await db.query(`update profiles set role = 'admin' where id = $1 and role <> 'admin'`, [boss]);
await db.query(`insert into staff_members (user_id, roles) values ($1, '{owner}') on conflict (user_id) do update set roles = '{owner}', seen_at = now(), confirmed_at = now()`, [boss]).catch((e) => console.error(e.message));
const staff = tokenFor(boss, SECRET, 3600, 'aal2');
const buyers = [1, 2, 3].map(() => uid(SIZE.STORES + 1 + pick(SIZE.BUYERS - SIZE.STORES)));
const buyer = (n) => tokenFor(buyers[n], SECRET);
// businesses: the biggest first, then any two
const big = Number(await one(`select substr(s.slug, 13)::int from stores s join lots l on l.seller_id = s.owner_id and l.status = 'live' where s.slug like 'load-motors-%' group by s.id order by count(*) desc limit 1`));
const shops = [big, 1 + pick(SIZE.STORES), 1 + pick(SIZE.STORES)];
const dealer = (n) => tokenFor(uid(shops[n]), SECRET);
const lots = [1, 2, 3].map(() => LOT0 + 1 + pick(SIZE.LIVE));
const sold = (await db.query(`select i.id, i.buyer_id from invoices i join lots l on l.id = i.lot_id where l.id > $1 order by random() limit 3`, [LOT0])).rows;
const makes = [['Toyota', 'HiLux'], ['Ford', 'Ranger'], ['Mazda', 'CX-5']];
const names = (await db.query(`select name from member_names order by random() limit 3`)).rows.map((r) => r.name);
const cats = ['cars', 'boats', 'car-parts'];
const f = (n, more = '') => `cat=${cats[n]}${more}`;

const PAGES = [
  // anyone
  ['/api/home', 1], [(n) => `/api/lots/search?${f(n)}`], [(n) => `/api/lots/search?cat=cars&make=${makes[n][0]}&model=${makes[n][1]}`], [(n) => `/api/lots/search?cat=cars&make=${makes[n][0]}`], [(n) => `/api/lots/search?q=${makes[n].join('+').toLowerCase()}+white`],
  [(n) => `/api/lots/search?cat=cars&sort=${['newest', 'km', 'year'][n]}`], [(n) => `/api/lots/search?cat=cars&sort=${['price', 'price_desc', 'buynow'][n]}`], [(n) => `/api/lots/search?cat=cars&near=${encodeURIComponent(['Toowoomba, QLD 4350', 'Dubbo, NSW 2830', 'Ballarat, VIC 3350'][n])}&within=100&sort=near`],
  [(n) => `/api/lots/search?view=closed&${f(n)}`], [(n) => `/api/lots/search?cat=cars&page=${[5, 20, 60][n]}`], [(n) => `/api/lots/search?cat=cars&state=${['QLD', 'NSW', 'VIC'][n]}&max=${[20000, 10000, 30000][n]}&ymin=2012&km=150000&trans=auto`],
  [(n) => `/api/lots/search?cat=cars&seller=private&how=auction&max=${[5000, 9000, 14000][n]}`], [(n) => `/api/lots/facets?${f(n, '&state=QLD')}`], [(n) => `/api/lots/search/suggest?text=${['toy', 'hil', 'boa'][n]}`], [(n) => `/api/lots/search/read?text=utes+in+toowoomba+under+${10 + n}000`],
  [(n) => `/api/lots/${lots[n]}`], [(n) => `/api/lots/${lots[n]}/live`], [(n) => `/api/lots/${lots[n]}/history`], [(n) => `/api/lots/cards?ids=${lots.slice(n).join(',')}`],
  ['/api/stores', 1], [(n) => `/api/stores/load-motors-${shops[n]}`], [(n) => `/api/dealers?state=${['QLD', 'NSW', 'VIC'][n]}`], ['/api/dealers', 1], ['/api/dealers/index', 1], [(n) => `/api/members/${names[n]}`], ['/api/sitemap', 1],
  [(n) => `/api/value?make=${makes[n][0]}&model=${makes[n][1]}&year=2016&km=120000&cat=cars`], [(n) => `/api/estimate?make=${makes[n][0]}&model=${makes[n][1]}&year=2016`], ['/api/new-cars', 1], [(n) => `/api/new-cars/${makes[n][0].toLowerCase()}`], [(n) => `/api/new-cars/${makes[n][0].toLowerCase()}/${makes[n][1].toLowerCase()}`],
  ['/api/ads', 1], ['/api/articles', 1], ['/api/status', 1], ['/api/app/config', 1], ['/api/partners', 1], [(n) => `/api/places?q=${['toow', 'bris', '43'][n]}`], ['/api/mechanics?near=4350', 1], ['/api/health', 1], ['/api/legal/help', 1],
  // members
  ['/api/me', 3, buyer], ['/api/notifications', 3, buyer], ['/api/watchlist', 3, buyer], [(n) => `/api/lots/${lots[n]}/me`, 3, buyer], ['/api/purchases', 3, buyer], [(n) => `/api/purchases/${sold[n].id}`, 3, (n) => tokenFor(sold[n].buyer_id, SECRET)], ['/api/favourites', 3, buyer], ['/api/balance', 3, buyer], ['/api/balance/gst-receipts', 3, buyer],
  ['/api/recently-viewed', 3, buyer], ['/api/suggestions', 3, buyer], ['/api/saved-searches', 3, buyer], ['/api/glance', 3, buyer], ['/api/seller/listings', 3, buyer], ['/api/seller/questions', 3, buyer], ['/api/seller/report', 3, buyer], ['/api/seller/shipping-templates?listings=1', 3, buyer], ['/api/chats', 3, buyer], ['/api/cards', 3, buyer], ['/api/autopay', 3, buyer], ['/api/refunds', 3, buyer],
  ['/api/reports', 3, buyer], ['/api/couriers', 3, buyer], ['/api/notify-settings', 3, buyer], ['/api/ads/mine', 3, buyer], ['/api/account/teams', 3, buyer], ['/api/account/delete', 3, buyer], ['/api/account/advertising', 3, buyer],
  // businesses
  ['/api/me', 3, dealer], ['/api/seller/listings', 3, dealer], ['/api/seller/questions', 3, dealer], ['/api/seller/report', 3, dealer], ['/api/account/store', 3, dealer], ['/api/account/invoicing', 3, dealer], ['/api/dealer/access', 3, dealer], ['/api/dealer/dashboard', 3, dealer], ['/api/dealer/stock', 3, dealer], ['/api/dealer/market', 3, dealer], ['/api/dealer/insights?cat=cars', 3, dealer],
  ['/api/dealer/insights?cat=cars&state=all&make=Toyota', 3, dealer], ['/api/dealer/inbox', 3, dealer], ['/api/dealer/inbox/counts', 3, dealer], ['/api/dealer/questions', 3, dealer], ['/api/dealer/offers', 3, dealer], ['/api/dealer/boosts', 3, dealer], ['/api/dealer/top-picks', 3, dealer], ['/api/dealer/spins', 3, dealer], ['/api/dealer/special-offers', 3, dealer], ['/api/dealer/team', 3, dealer],
  ['/api/dealer/listing-text', 3, dealer], ['/api/dealer/services', 3, dealer], ['/api/dealer/forms', 3, dealer], ['/api/dealer/locations', 3, dealer], ['/api/dealer/makes', 3, dealer], ['/api/dealer/software', 3, dealer], ['/api/dealer/chats', 3, dealer], ['/api/dealer/stock-upload', 3, dealer], ['/api/dealer/shop', 3, dealer], ['/api/dealer/shop/products', 3, dealer], ['/api/dealer/inbox.csv', 1, dealer], ['/api/dealer/stock.csv', 1, dealer],
  // our team
  ...['access', 'home', 'queue', 'listings', 'listings?q=hilux', 'listings?status=live', `listings/${lots[0]}`, `listings/${lots[0]}/checks`, 'balances', 'sales-problems', 'disputes', 'reports', 'questions', 'feedback', 'members', 'members?q=member', 'members?risk=1', `members/${buyers[0]}`, `members/${uid(big)}`, 'stores', 'messages', 'leads', 'partners', 'security', 'ads',
    'creators', 'newsletter', 'insights?days=30', 'seo', 'health', 'on-call', 'site-status', 'money', 'prices', 'invoicing', 'staff', 'api-apps', 'vehicle-checks', 'car-ratings', 'couriers', 'articles', 'new-cars', 'waits', 'checks', 'month-end', 'customers'].map((p) => [`/api/admin/${p}`, 1, () => staff]),
];

const found = [];
for (const [address, times = 3, who] of PAGES) {
  const at = (n) => (typeof address === 'function' ? address(n) : address);
  if (only && !at(0).includes(only)) continue;
  for (let n = 0; n < times; n++) {
    const headers = { 'Fastly-Client-IP': `9.9.${pick(250)}.${pick(250)}` };
    if (who) headers.Authorization = `Bearer ${who(n)}`;
    await db.query('select pg_stat_statements_reset()');
    const from = performance.now();
    const res = await fetch(`${API}${at(n)}`, { headers, redirect: 'manual' }).catch((e) => ({ status: e.message, arrayBuffer: async () => new ArrayBuffer(0) }));
    const bytes = (await res.arrayBuffer()).byteLength;
    const ms = performance.now() - from;
    const cost = (await db.query(`select coalesce(sum(total_exec_time + total_plan_time), 0)::float8 ms, count(*) filter (where total_exec_time > 1)::int parts from pg_stat_statements s join pg_database d on d.oid = s.dbid where toplevel and d.datname = current_database() and query !~ 'pg_stat_statements'`)).rows[0];
    found.push({ page: `${at(n)}${who === dealer ? ' (business)' : ''}`.slice(0, 96), status: res.status, ms: Math.round(ms), database: Math.round(cost.ms), KB: Math.round(bytes / 1024) });
  }
}
const bad = found.filter((r) => r.ms >= slow || r.KB >= 400 || !(r.status >= 200 && r.status < 400));
console.log(`${found.length} asked for; ${bad.length} took ${slow} ms or more, came to 400 KB or more, or were refused:`);
console.table(bad.sort((a, b) => b.ms - a.ms));
await db.end();
