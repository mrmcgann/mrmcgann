// After a rush: is every auction right? node tests/load/check.mjs
//
// Speed's no use if a price is wrong. This reads the full-size database afterwards and holds every listing somebody's really
// bid on since it was built (and everything that's kept in step with them) to the rules, one by one.
import { client } from './lib.mjs';

const db = await client();
await db.query('set statement_timeout = 0');
let wrong = 0;
async function check(what, sql) {
  const from = performance.now();
  const { rows } = await db.query(`select count(*)::int n, (array_agg(x))[1:3] some from (${sql}) x`);
  const { n, some } = rows[0];
  if (n) wrong++;
  console.log(`${n ? 'WRONG' : 'right'}  ${what}${n ? `: ${n}, such as ${JSON.stringify(some)}` : ''}  (${Math.round(performance.now() - from)} ms)`);
}

// the listings bid on through the API: build.mjs kept the number of the last bid it made up
await db.query('create temp table hot as select distinct lot_id id from bids where id > (select last_bid from load_built)');
await db.query('create unique index on hot (id)');
await db.query('analyze hot');
const { rows: [n] } = await db.query('select (select count(*) from hot) lots, (select count(*) from bids where id > (select last_bid from load_built)) bids');
console.log(`${Number(n.bids).toLocaleString('en-AU')} bids on ${Number(n.lots).toLocaleString('en-AU')} listings`);

// the rules of an auction
await check('the leader is whoever has the most, the first to have set it between equals', `
  select l.id from hot join lots l on l.id = hot.id join lateral (select m.bidder_id from max_bids m where m.lot_id = l.id order by m.max_amount desc, m.first_set_at, m.bidder_id limit 1) t on true
   where l.status = 'live' and l.leader_id is distinct from t.bidder_id`);
await check("nobody's price is over the most they said they'd pay", `
  select l.id from hot join lots l on l.id = hot.id join max_bids m on m.lot_id = l.id and m.bidder_id = l.leader_id where l.current_bid > m.max_amount`);
await check('the price is the last bid, and every bid is over the one before it', `
  select l.id from hot join lots l on l.id = hot.id join (select lot_id, count(*) n, max(amount) top, bool_and(amount >= before) up from (select lot_id, amount, coalesce(lag(amount) over (partition by lot_id order by id), 0) before from bids) b group by lot_id) b on b.lot_id = l.id
   where l.status = 'live' and (l.current_bid <> b.top or not b.up)`);
await check('the number of bids is how many there are', `
  select l.id from hot join lots l on l.id = hot.id join (select lot_id, count(*) n from bids group by lot_id) b on b.lot_id = l.id where l.status = 'live' and l.bid_count <> b.n`);
await check('nobody bids on their own listing', 'select b.id from bids b join lots l on l.id = b.lot_id where b.bidder_id = l.seller_id and b.id > (select last_bid from load_built)');
await check('no bid after it closed', "select b.id from bids b join lots l on l.id = b.lot_id where l.status in ('sold', 'passed') and b.created_at > l.ends_at and b.id > (select last_bid from load_built)");
await check('the reserve is said to be met exactly when it is', `
  select l.id from hot join lots l on l.id = hot.id join lot_private p on p.lot_id = l.id where l.status = 'live' and l.method = 'auction' and l.has_reserve and l.reserve_met <> (l.current_bid >= p.reserve_price)`);

// what a sale leaves behind
await check('everything sold here has one invoice, to its winner, at its price', `
  select l.id from hot join lots l on l.id = hot.id left join lateral (select count(*) n, min(i.price) price, (array_agg(i.buyer_id))[1] buyer from invoices i where i.lot_id = l.id and i.status <> 'cancelled') i on true
   where l.status = 'sold' and l.method = 'auction' and l.sold_price is not null and (i.n <> 1 or i.price <> l.sold_price or i.buyer is distinct from l.winner_id)`);
await check('nothing that should have closed is still open', "select id from lots where status = 'live' and ends_at < now() - interval '3 minutes'");
await check('nobody is told the same thing twice', "select dedupe_key from outbox where dedupe_key is not null group by dedupe_key having count(*) > 1");

// what's kept in step
const same = ['seller_id', 'category', 'kind', 'make', 'model', 'year', 'state', 'district', 'lat', 'lng', 'fuel_group', 'trans_group', 'drive', 'odometer', 'hours', 'engine_cc', 'berths', 'length_m', 'licence_class', 'lams', 'method', 'seller_type',
  'condition', 'safety', 'registration', 'runs', 'write_off_status', 'visual_grade', 'live_state', 'sale_id', 'pickup', 'ship_free', 'inspected_at', 'has_reserve', 'reserve_met', 'current_bid', 'start_price', 'buy_now_price', 'bid_count', 'boosted', 'promo_rank',
  'top_at', 'home_feature', 'published_at', 'ends_at', 'search'];
await check("what's for sale is the same in the table searches read", `
  select coalesce(l.id, x.id) id from (select * from lots where status = 'live') l full join live_lots x on x.id = l.id
   where l.id is null or x.id is null or (${same.map((c) => `l.${c}`).join(', ')}) is distinct from (${same.map((c) => `x.${c}`).join(', ')})`);
// (the made-up members' money was never posted, so what each has against the books can't be held here)
await check('the books add up to nothing, every entry in them too', "select k as key, v as value from jsonb_each(ledger_check()) t(k, v) where k in ('unbalanced', 'total') and (v #>> '{}')::numeric <> 0");

console.log(wrong ? `${wrong} of these are wrong` : 'Every one of them is right');
await db.end();
process.exit(wrong ? 1 : 0);
