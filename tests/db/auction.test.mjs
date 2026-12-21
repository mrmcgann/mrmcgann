import pg from 'pg';
import fs from 'fs';
import path from 'path';
// In CI, a crash shows as an annotation on the run (the full log isn't always at hand)
if (process.env.GITHUB_ACTIONS) process.on('uncaughtException', (e) => { console.log('::error title=Database test crashed::' + String(e?.stack || e).replace(/\n/g, ' | ').slice(0, 1500)); process.exit(1); });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const M = ROOT + '/supabase/';
const PG = { host: process.env.PGHOST || '/tmp', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres' };
const admin = new pg.Client({ ...PG, database: 'postgres' });
await admin.connect();
await admin.query('drop database if exists supertrucker_test'); await admin.query('create database supertrucker_test'); await admin.end();
const c = new pg.Client({ ...PG, database: 'supertrucker_test' });
await c.connect();
await c.query(fs.readFileSync(ROOT + '/tests/db/supabase_base.sql', 'utf8'));
for (const f of fs.readdirSync(M + 'migrations').sort()) { await c.query(fs.readFileSync(M + 'migrations/' + f, 'utf8')); }
// Tyrebiter is a marketplace (migration 44, selling.model 'platform'). Every check below until the marketplace block
// at the end was written for the agent model (we sold for the owner), so they run with the switch on 'agent', which
// leaves every agent setting as it was; the marketplace block switches it back and checks the new way.
const MODEL_REAL = (await c.query(`select value->>'model' m, platform_mode() p from settings where key = 'selling'`)).rows[0];
await c.query(`update settings set value = value || '{"model": "agent", "require_checks": true}' where key = 'selling'`);
// ...and under the agent model's terms (the marketplace's, migration 45, are restored in its block)
const TERMS_REAL = (await c.query(`select value from settings where key = 'terms'`)).rows[0].value;
await c.query(`update settings set value = value || '{"buyer_version": "2026-12-02", "seller_version": "2026-12-02"}' where key = 'terms'`);
// the real fees and auction settings, as the migrations leave them (the weekly block at the end restores them)
const WEEKLY_REAL = (await c.query(`select (select value from settings where key = 'fees') f, (select value from settings where key = 'auction') a`)).rows[0];
// Most checks below were written before every vehicle was sold in a live auction (auction.live_only, on by default), so
// they run with it off, and the seed keeps its sample vehicles as timed auctions; the live-only checks at the end switch
// it back on (and the seed's sample live auction is checked there too).
await c.query(`update settings set value = value || '{"live_only": false}' where key = 'auction'`);
// Every truck is sold unregistered (migration 41, selling.unregistered_only, on by default). Most checks below list
// registered vehicles (the plate, the certificate, the transfer after payment), so they run with it off; the weekly
// block at the end switches it back on and checks the rule, and the seed check runs the real setting.
const UNREG_REAL = (await c.query(`select unregistered_only() u`)).rows[0].u;
await c.query(`update settings set value = value || '{"unregistered_only": false}' where key = 'selling'`);
// Super Trucker (migration 36) sells trucks only, in three states, viewed and collected at the seller's, at 6%, and
// never after the auction. Most checks below were written for every kind of vehicle in every state, towed to a depot
// at 1.5%, with no viewings: they run with those older settings, and the Super Trucker block at the end restores the
// real ones and checks the new way of selling.
const OLD_WAY = { categories: ['cars','utes','vans','trucks','buses','motorbikes','caravans','trailers','boats','machinery'],
  states: ['QLD','NSW','VIC','WA','SA','TAS','ACT','NT',''], collection: 'depot', viewings: false, after_auction_heavy: true };
// Queensland first (migration 38): the launch setting, read before the older checks widen it. The Super Trucker block
// checks the New South Wales and Western Australia rules with them switched on, as they will be when we open there.
const LAUNCH_STATES = (await c.query(`select selling_states() s, (select value from settings where key = 'selling') v`)).rows[0];
const NEW_WAY = { categories: ['trucks'], states: ['QLD','NSW','WA'], collection: 'seller', viewings: true, after_auction_heavy: false };
await c.query(`update settings set value = value || $1::jsonb where key = 'selling'`, [JSON.stringify(OLD_WAY)]);
await c.query(`update settings set value = value || '{"premium_rate": 0.015}' where key = 'fees'`);
await c.query(`update settings set value = value || '{"exclusivity_days": 30}' where key = 'auction'`);
// Super Trucker the Truck Dealers Australia way (migration 40): weekly timed auctions, a tiered premium, a $300 admin
// fee before GST, a card on file with a hold on it when you win, 3 business days to pay. The older checks below run
// with one premium rate, a $140 floor, no admin fee, 2 business days and the live format; the weekly block at the end
// restores the real settings (read before the migration's are changed here) and checks the new way.
await c.query(`update settings set value = value - 'premium_rate_high' - 'premium_tier' - 'admin_gst' || '{"premium_min": 140, "admin_fee": 0}' where key = 'fees'`);
// ...and with migration 35's market benchmark, which migration 40 removes (we now charge what they charge)
await c.query(`update settings set value = value || '{"benchmark": {"bands": [{"to": 2000, "fee": 495}, {"to": 5000, "fee": 550}, {"to": 10000, "fee": 710}, {"to": 13000, "rate": 0.07}], "flat": 650, "rate": 0.0165, "heavy_rate": 0.099}}' where key = 'fees'`);
await c.query(`update settings set value = value || '{"format": "live", "payment_days": 2}' where key = 'auction'`);
await c.query(`delete from sales where weekly`);
await c.query(fs.readFileSync(M + 'seed.sql', 'utf8'));
// The checks below were written for card payments; the bidding-deposit checks at the end switch to deposits (the default).
await c.query(`update settings set value = value || '{"pay_mode": "card"}' where key = 'fees'`);
// They were also written before the transport to our depot was part of the buyer's premium: the sample vehicles carry
// none here, and the depot checks set their own amounts.
await c.query(`alter table lots disable trigger lot_transport_lock`);
await c.query(`update lots set transport_fee = 0, fees = case when fees is null then null else fees || '{"transport": 0}' end`);
await c.query(`alter table lots enable trigger lot_transport_lock`);

let pass = 0, failN = 0; const fails = [];
const ok = (name, cond, extra='') => { if (cond) pass++; else { failN++; fails.push(name + ' ' + extra); if (process.env.DBTEST_VERBOSE) console.log('FAIL ' + name + ' ' + extra); } };
const U = { A: '11111111-1111-1111-1111-111111111111', B: '22222222-2222-2222-2222-222222222222', ADM: '33333333-3333-3333-3333-333333333333', NEW: '44444444-4444-4444-4444-444444444444',
  C: 'c0c0c0c0-0000-4000-8000-00000000000c', D: 'd0d0d0d0-0000-4000-8000-00000000000d' };
await c.query(`insert into auth.users (id,email) values ('${U.A}','a@x.au'),('${U.B}','b@x.au'),('${U.ADM}','admin@x.au'),('${U.NEW}','new@x.au')`);
// Verify A and B as the service role would; make ADM admin via SQL editor (postgres)
await c.query(`update profiles set details_done=true, first_name='Amy', last_name='Ash', mobile='0411111111', mobile_verified=true, payment_method_id='pm_a', card_brand='Visa', card_last4='4242', id_status='verified', terms_version='2026-12-02' where id in ('${U.A}','${U.B}')`);
await c.query(`update profiles set role='admin' where id='${U.ADM}'`);

// Run a query as a role with JWT claims, inside a transaction (like PostgREST)
async function as(who, sql, params = []) {
  const role = who === 'anon' ? 'anon' : who === 'service' ? 'service_role' : 'authenticated';
  // admins sign in with two-step (aal2); 'ADM_PW' is the same admin with only a password (aal1)
  const claims = who === 'anon' ? { role: 'anon' } : who === 'service' ? { role: 'service_role' }
    : who === 'ADM_PW' ? { sub: U.ADM, role: 'authenticated', aal: 'aal1' } : { sub: U[who], role: 'authenticated', aal: who === 'ADM' ? 'aal2' : 'aal1' };
  await c.query('begin');
  try {
    await c.query(`set local role ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(sql, params);
    await c.query('commit');
    return { rows: r.rows, count: r.rowCount };
  } catch (e) { await c.query('rollback'); return { error: e.message }; }
}

// ---------- anonymous visitor ----------
let r = await as('anon', `select id, status from lots`);
ok('anon reads live lots', r.rows?.length === 10);
await c.query(`insert into lots (id,status,title) values (10999,'draft','Secret draft')`);
r = await as('anon', `select id from lots where id=10999`); ok('anon cannot see drafts', r.rows?.length === 0);
r = await as('anon', `select * from lot_private`); ok('anon cannot read reserves/seller details', r.rows?.length === 0);
r = await as('anon', `select * from bids`); ok('anon cannot read raw bids', r.rows?.length === 0 || r.error);
r = await as('anon', `select * from bid_history(10432)`); ok('anon can read masked bid history', !r.error);
r = await as('anon', `select place_bid(10432, 1000)`); ok('anon cannot bid (the function is closed to signed-out visitors)', r.error?.includes('permission denied') || r.error?.includes('not_signed_in'), r.error);
r = await as('anon', `select close_due_lots()`); ok('anon cannot run the auction clock', !!r.error, JSON.stringify(r));
r = await as('anon', `select create_invoice(10432,'${U.A}',1,'auction')`); ok('anon cannot create invoices', !!r.error);
r = await as('anon', `insert into appraisals (rego,state,name,mobile) values ('ABC123','QLD','Sam','0400000000')`); ok('appraisal requests only come through the website form (not straight into the database)', !!r.error, JSON.stringify(r));
r = await as('anon', `select * from appraisals`); ok('anon cannot read appraisals', r.rows?.length === 0);
r = await as('anon', `select * from profiles`); ok('anon cannot read profiles', r.rows?.length === 0);
r = await as('anon', `update lots set current_bid = 1 where id=10432`); ok('anon cannot edit lots', r.count === 0 || r.error);
r = await as('anon', `select * from settings where key='fees'`); ok('anon can read fees', r.rows?.length === 1);

// ---------- new member, not yet verified ----------
r = await as('NEW', `select id, email from profiles`); ok('member sees only own profile', r.rows?.length === 1 && r.rows[0].id === U.NEW);
r = await as('NEW', `update profiles set first_name='Nat', last_name='New', dob='1990-01-01', mobile='0422222222' where id='${U.NEW}'`); ok('member can edit own details', !r.error, r.error);
r = await as('NEW', `update profiles set mobile_verified=true where id='${U.NEW}'`); ok('member cannot self-verify mobile', r.error?.includes('protected_field'));
r = await as('NEW', `update profiles set role='admin' where id='${U.NEW}'`); ok('member cannot make themselves admin', r.error?.includes('protected_field'));
r = await as('NEW', `update profiles set id_status='verified' where id='${U.NEW}'`); ok('member cannot self-verify ID', r.error?.includes('protected_field'));
r = await as('NEW', `update profiles set payment_method_id='pm_fake' where id='${U.NEW}'`); ok('member cannot fake a card', r.error?.includes('protected_field'));
r = await as('NEW', `update profiles set first_name='Hack' where id='${U.A}'`); ok('member cannot edit another profile', r.count === 0);
r = await as('NEW', `select place_bid(10432, 1000)`); ok('unverified member cannot bid', r.error?.includes('not_verified'));
r = await as('NEW', `insert into inspections (lot_id,user_id,preferred_day,preferred_time) values (10432,'${U.NEW}','Sat','Morning')`); ok('unverified member cannot book inspections', !!r.error);
r = await as('NEW', `select buy_now(10633)`); ok('unverified member cannot Buy Now', r.error?.includes('not_verified'));
// service role verifies them (as the API routes do)
r = await as('service', `update profiles set details_done=true, mobile_verified=true, payment_method_id='pm_n', id_status='verified' where id='${U.NEW}'`); ok('service role can verify members', !r.error, r.error);
r = await as('A', `update profiles set mobile='0499999999' where id='${U.A}'`);
r = await as('service', `select mobile_verified from profiles where id='${U.A}'`); ok('changing mobile resets verification', r.rows?.[0]?.mobile_verified === false);
await c.query(`update profiles set mobile='0411111111', mobile_verified=true where id='${U.A}'`);
r = await as('A', `update profiles set last_name='Other' where id='${U.A}'`);
r = await as('service', `select id_status from profiles where id='${U.A}'`); ok('changing legal name resets ID check', r.rows?.[0]?.id_status === 'none');
await c.query(`update profiles set last_name='Ash', id_status='verified' where id='${U.A}'`);

// ---------- bidding ----------
r = await as('A', `select place_bid(10432, 1500) r`); ok('A bids', r.rows?.[0]?.r?.status === 'leading' && Number(r.rows[0].r.current_bid) === 500, JSON.stringify(r));
r = await as('B', `select place_bid(10432, 600) r`); ok('B at the minimum is outbid by A proxy', r.rows?.[0]?.r?.status === 'outbid' && Number(r.rows[0].r.current_bid) === 700, JSON.stringify(r));
r = await as('B', `select place_bid(10432, 1500) r`); ok('tie goes to earlier max (A)', r.rows?.[0]?.r?.status === 'outbid' && Number(r.rows[0].r.current_bid) === 1500, JSON.stringify(r));
r = await as('B', `select place_bid(10432, 2000) r`); ok('B takes lead one increment over A max', r.rows?.[0]?.r?.status === 'leading' && Number(r.rows[0].r.current_bid) === 1600 && r.rows[0].r.outbid_user === U.A, JSON.stringify(r));
r = await as('A', `select * from max_bids`); ok('A sees only own max', r.rows?.length === 1 && r.rows[0].bidder_id === U.A);
r = await as('A', `select * from lot_private`); ok('member cannot read reserve or leader max', r.rows?.length === 0);
r = await as('A', `select reserve_met, has_reserve from lots where id=10432`); ok('reserve not met shown', r.rows?.[0]?.reserve_met === false && r.rows[0].has_reserve === true);
r = await as('B', `select place_bid(10432, 3500) r`); ok('leader raising past reserve jumps to reserve', Number(r.rows?.[0]?.r?.current_bid) === 3200, JSON.stringify(r));
r = await as('A', `select reserve_met from lots where id=10432`); ok('reserve now met', r.rows?.[0]?.reserve_met === true);
r = await as('B', `select place_bid(10432, 3400) r`); ok('leader cannot lower max', r.error?.includes('max_not_higher'));
r = await as('A', `select place_bid(10432, 1234.5) r`); ok('cents rejected', r.error?.includes('invalid_amount'));
r = await as('A', `select * from bid_history(10432)`); ok('history masks bidders, marks own', r.rows?.length >= 4 && r.rows.some((x) => x.is_me) && r.rows.every((x) => /•••/.test(x.bidder_tag)));
r = await as('A', `select * from watchlist`); ok('bidding adds to watchlist', r.rows?.some((x) => Number(x.lot_id) === 10432));
// extension
await c.query(`update lots set ends_at = now() + interval '3 minutes' where id=10620`);
r = await as('A', `select place_bid(10620, 700) r`); ok('late bid extends by 10 minutes', r.rows?.[0]?.r?.extended === true);
r = await as('service', `select extract(epoch from ends_at - now()) s from lots where id=10620`); ok('now ~10 minutes left', r.rows?.[0]?.s > 590 && r.rows[0].s <= 601, r.rows?.[0]?.s);
// closed lot
await c.query(`update lots set ends_at = now() - interval '1 second' where id=10611`);
r = await as('A', `select place_bid(10611, 900) r`); ok('cannot bid after the end', r.error?.includes('auction_closed'));

// ---------- closing, invoices ----------
await c.query(`update lots set ends_at = now() - interval '1 second' where id in (10432, 10620)`);
r = await as('B', `select close_due_lots()`); ok('member cannot run clock', !!r.error);
r = await as('service', `select close_due_lots() n`); ok('clock closes due lots', Number(r.rows?.[0]?.n) === 3, JSON.stringify(r));
r = await as('service', `select id, status, winner_id, sold_price from lots where id in (10432,10611,10620) order by id`);
const st = Object.fromEntries((r.rows || []).map((x) => [x.id, x]));
ok('10432 sold to B at 3200', st['10432']?.status === 'sold' && st['10432'].winner_id === U.B && Number(st['10432'].sold_price) === 3200, JSON.stringify(st['10432']));
ok('10620 (no reserve) sold to A', st['10620']?.status === 'sold' && st['10620'].winner_id === U.A);
ok('10611 no bids, no reserve -> passed', st['10611']?.status === 'passed');
r = await as('service', `select * from invoices where lot_id=10432`);
const inv = r.rows?.[0];
ok('invoice created pending charge', inv?.status === 'pending_charge' && inv.mode === 'card');
ok('fees: 1.5% premium with a $140 floor, 10% GST, no admin fee, no card surcharge (RBA ban from 1 Oct 2026)', Number(inv?.premium) === 140 && Number(inv?.gst) === 14 && Number(inv?.admin_fee) === 0 && Number(inv?.subtotal) === 3354 && Number(inv?.surcharge) === 0 && Number(inv?.total) === 3354, JSON.stringify(inv));
r = await as('A', `select * from invoices`); ok("A cannot see B's invoice", !r.rows?.some((x) => x.buyer_id === U.B));
r = await as('B', `select * from invoices`); ok('B sees own invoice', r.rows?.some((x) => Number(x.lot_id) === 10432));
r = await as('B', `update invoices set status='paid'`); ok('member cannot mark own invoice paid', r.count === 0 || !!r.error);

// ---------- deposit tier, Buy Now ----------
r = await as('A', `select buy_now(10633) id`); ok('Buy Now works for verified member', !!r.rows?.[0]?.id, r.error);
r = await as('service', `select mode, card_amount, balance_due, total from invoices where lot_id=10633`);
ok('$8,900 Buy Now -> $500 deposit, no surcharge', r.rows?.[0]?.mode === 'deposit' && Number(r.rows[0].card_amount) === 500 && Number(r.rows[0].balance_due) === 8554, JSON.stringify(r.rows));
r = await as('B', `select buy_now(10633)`); ok('Buy Now only once', r.error?.includes('auction_closed'));
r = await as('B', `select place_bid(10590, 60000) r`);
r = await as('service', `select mode, card_amount from price_breakdown(60000) as t(mode text, card_amount numeric)`).catch(()=>({}));
r = await as('service', `select price_breakdown(60000) b`);
ok('$60,000 -> $1,000 deposit', Number(r.rows?.[0]?.b?.card_base) === 1000 && r.rows[0].b.mode === 'deposit', JSON.stringify(r.rows?.[0]));

// ---------- referral and offers ----------
r = await as('A', `select place_bid(10588, 10000) r`); ok('A bids below reserve on tipper', r.rows?.[0]?.r?.status === 'leading');
await c.query(`update lots set ends_at = now() - interval '1 second' where id=10588`);
await as('service', `select close_due_lots()`);
r = await as('service', `select status, decision_by is not null d from lots where id=10588`); ok('below reserve -> referred with deadline', r.rows?.[0]?.status === 'referred' && r.rows[0].d);
r = await as('A', `select admin_accept(10588)`); ok('member cannot accept referrals', r.error?.includes('forbidden'));
r = await as('B', `select make_offer(10588, 20000)`); ok('no offers while referred', r.error?.includes('offers_closed'));
r = await as('ADM', `select admin_decline_referral(10588)`); ok('admin declines referral', !r.error, r.error);
r = await as('service', `select status from lots where id=10588`); ok('offers open', r.rows?.[0]?.status === 'offers');
r = await as('B', `select make_offer(10588, 20000) id`); ok('B offers', !!r.rows?.[0]?.id, r.error);
r = await as('B', `select make_offer(10588, 19000)`); ok('lower repeat offer rejected', r.error?.includes('offer_not_higher'));
r = await as('B', `select make_offer(10588, 21000) id`); ok('higher offer accepted', !!r.rows?.[0]?.id);
r = await as('A', `select make_offer(10588, 20500) id`); ok('A offers', !!r.rows?.[0]?.id);
r = await as('A', `select * from offers`); ok("A can't see B's offers", r.rows?.every((x) => x.user_id === U.A));
r = await as('service', `select id from offers where user_id='${U.B}' and status='pending'`); const offerB = r.rows?.[0]?.id;
ok('only newest offer pending', r.rows?.length === 1);
r = await as('ADM', `select admin_accept(10588, '${offerB}') inv`); ok('admin accepts B offer', !!r.rows?.[0]?.inv, r.error);
r = await as('service', `select status, winner_id, sold_price, sold_via from lots where id=10588`); ok('sold via offer to B', r.rows?.[0]?.sold_via === 'offer' && r.rows[0].winner_id === U.B && Number(r.rows[0].sold_price) === 21000);
r = await as('service', `select status from offers where user_id='${U.A}' and lot_id=10588`); ok("A's offer declined", r.rows?.[0]?.status === 'declined');

// ---------- admin powers ----------
r = await as('ADM', `select * from lot_private where lot_id=10432`); ok('admin reads seller details', r.rows?.length === 1);
r = await as('ADM', `insert into lots (status,title) values ('draft','New car') returning id`); ok('admin creates lots', !!r.rows?.[0]?.id, r.error);
r = await as('ADM', `insert into lot_private (lot_id, reserve_price) values (${r.rows?.[0]?.id}, 5000)`); 
r = await as('service', `select has_reserve, reserve_met from lots where title='New car'`); ok('reserve syncs to public flags', r.rows?.[0]?.has_reserve === true && r.rows[0].reserve_met === false);
r = await as('A', `insert into lots (status,title) values ('live','Fake')`); ok('member cannot create lots', !!r.error);
r = await as('ADM', `update profiles set suspended=true where id='${U.NEW}'`); ok('admin can suspend', !r.error, r.error);
r = await as('NEW', `select place_bid(10599, 6000)`); ok('suspended member cannot bid (and is told why)', r.error?.includes('account_suspended'), r.error);
r = await as('A', `insert into reports (lot_id,user_id,type) values (10599,'${U.A}','Suspicious bidding')`); ok('member can report', !r.error, r.error);
r = await as('A', `select * from reports`); ok('member cannot read reports', r.rows?.length === 0);
r = await as('A', `insert into quote_requests (lot_id,postcode,email) values (10599,'4000','a@x.au')`); ok('quotes inserted only via server', !!r.error || r.count === 0);

// ---------- scale: live updates, queue, charging, rate limits ----------
r = { rows: (await c.query(`select count(*)::int n from realtime.sent where topic='lot:10599'`)).rows }; ok('bids broadcast live updates on lot:<id>', r.rows?.[0]?.n > 0, JSON.stringify(r));
r = await as('service', `select count(*)::int n from outbox where kind='outbid'`); ok('outbid alerts queued by the bidding engine', r.rows?.[0]?.n > 0);
r = await as('A', `select * from outbox`); ok('members cannot read the message queue', r.rows?.length === 0 || !!r.error);
r = await as('service', `select count(*)::int n from claim_invoice_charges(100)`); const firstClaim = r.rows?.[0]?.n;
r = await as('service', `select count(*)::int n from claim_invoice_charges(100)`); ok('an invoice can only be claimed for charging once', firstClaim >= 1 && r.rows?.[0]?.n === 0, `${firstClaim} then ${r.rows?.[0]?.n}`);
r = await as('service', `select hit_rate_limit('t:1', 2, 60) a, hit_rate_limit('t:1', 2, 60) b, hit_rate_limit('t:1', 2, 60) c`);
ok('rate limit allows 2 then blocks', r.rows?.[0]?.a === true && r.rows[0].b === true && r.rows[0].c === false, JSON.stringify(r.rows));
r = await as('anon', `select hit_rate_limit('t:2', 2, 60)`); ok('anon cannot touch rate limits', !!r.error);
r = await as('A', `select me() m`); ok('me() returns own profile with counts', r.rows?.[0]?.m?.id === U.A && typeof r.rows[0].m.watch_count === 'number', JSON.stringify(r.rows?.[0]));
r = await as('A', `select my_lot_state(10599) s`); ok('my_lot_state works', r.rows?.[0]?.s && 'my_max' in r.rows[0].s, JSON.stringify(r));
r = await as('A', `select * from my_bids()`); ok('my bids lists every lot bid on', r.rows?.length >= 1, r.error);

// ---------- terms version ----------
await c.query(`update profiles set terms_version='2020-01-01' where id='${U.A}'`);
r = await as('A', `select place_bid(10611, 900000)`); ok('outdated terms block bidding', r.error?.includes('terms_outdated'), r.error);
await c.query(`update profiles set terms_version='2026-12-02' where id='${U.A}'`);
r = await as('A', `update profiles set terms_version='x' where id='${U.A}'`); ok('members cannot set terms version themselves', r.error?.includes('protected_field'), r.error);

// ---------- seller agency agreement, publish gate, seller can't bid ----------
const S = '55555555-5555-5555-5555-555555555555';
U.S = S;
await c.query(`insert into auth.users (id,email) values ('${S}','seller@x.au')`);
await c.query(`update profiles set details_done=true, first_name='Sam', last_name='Seller', mobile='0499999999', mobile_verified=true, id_status='verified', terms_version='2026-12-02', payment_method_id='pm_s' where id='${S}'`);
r = await as('ADM', `insert into lots (status,title,ends_at,start_price) values ('draft','Seller car', now()+interval '2 days', 500) returning id`); const SL = r.rows?.[0]?.id;
await as('ADM', `insert into lot_private (lot_id, seller_phone, seller_email) values (${SL}, '0499 999 999', 'seller@x.au')`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('cannot publish before the seller signs', r.error?.includes('not_ready'), r.error);
r = await as('service', `select seller_invite from lot_private where lot_id=${SL}`); const invite = r.rows?.[0]?.seller_invite;
ok('each listing gets a private seller link', /^[0-9a-f]{32}$/.test(invite || ''));
r = await as('S', `select sign_seller_agreement('${S}','${invite}','Sam Seller',8000,'{}'::jsonb,false,null,'individual','{}','1.1.1.1','ua')`); ok('sellers cannot call the signing function directly', !!r.error);
r = await as('service', `select sign_seller_agreement('${S}','${invite}','Sam Seller',8000,'{"keys":"2","write_off":"none","finance_amount":"3000","lender_name":"Big Bank","accident":"no"}'::jsonb,false,null,'individual','{}','1.1.1.1','ua') id`);
ok('seller signs the agency agreement', !!r.rows?.[0]?.id, r.error);
r = await as('service', `select l.seller_id, l.keys, l.disclosures, p.reserve_price, p.finance_owing from lots l join lot_private p on p.lot_id=l.id where l.id=${SL}`);
ok('signing links the seller, sets reserve and finance payout', r.rows?.[0]?.seller_id === S && Number(r.rows[0].reserve_price) === 8000 && Number(r.rows[0].finance_owing) === 3000 && r.rows[0].keys === 2, JSON.stringify(r.rows));
ok('finance amount stays private (not in public disclosures)', r.rows?.[0]?.disclosures && !('finance_amount' in r.rows[0].disclosures));
r = await as('service', `select sign_seller_agreement('${U.B}','${invite}','Bob',1,'{}'::jsonb,false,null,'individual','{}','','') id`); ok("someone else can't take over a signed listing", r.error?.includes('invite_used'), r.error);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('still blocked until ownership is checked', r.error?.includes('ownership'), r.error);
await as('ADM', `update lot_private set ownership_checked_at=now() where lot_id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('still blocked until VIN + PPSR', r.error?.includes('VIN'), r.error);
await as('ADM', `update lots set vin='JTDBR32E720000000', ppsr_checked_at=now(), ppsr_cert_no='123' where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('registration: must say registered or unregistered', r.error?.includes('registered or unregistered'), r.error);
await as('ADM', `update lots set registration='registered' where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('registration: registered needs plate, state and expiry', r.error?.includes('rego plate'), r.error);
await as('ADM', `update lots set rego_plate='ABC123', rego_state='QLD', rego_expiry=current_date - 1 where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('registration: expired rego cannot be listed as registered', r.error?.includes('expired'), r.error);
await as('ADM', `update lots set rego_expiry=current_date + 90 where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('accuracy: must say whether it starts and drives', r.error?.includes('starts and drives'), r.error);
await as('ADM', `update lots set runs='drives' where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('depot: a listing needs the depot the buyer collects from', r.error?.includes('depot'), r.error);
const DEP = (await c.query(`select id from depots where suburb = 'Eagle Farm'`)).rows[0]?.id;
await as('ADM', `update lots set suburb='Paddington', state='QLD', postcode='4064' where id=${SL}`);
r = await as('ADM', `update lots set depot_id='${DEP}' where id=${SL}`); ok('depot: staff choose the depot', !r.error, r.error);
r = await as('service', `select suburb, state, postcode from lots where id=${SL}`);
ok("depot: the listing shows the depot's suburb, never the seller's", r.rows?.[0]?.suburb === 'Eagle Farm' && r.rows[0].state === 'QLD' && r.rows[0].postcode === '4009', JSON.stringify(r.rows));
await as('ADM', `update lots set suburb='Paddington' where id=${SL}`);
r = await as('service', `select suburb from lots where id=${SL}`); ok("depot: the location can't be typed over while a depot is chosen", r.rows?.[0]?.suburb === 'Eagle Farm', JSON.stringify(r.rows));
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('transport: the transport amount must be set before bidding opens', r.error?.includes('transport amount'), r.error);
await as('ADM', `update lots set transport_fee=300 where id=${SL}`);
r = await as('service', `select lot_price_breakdown(${SL}, 4100) b`); ok('transport: a draft previews the amount entered so far', Number(r.rows?.[0]?.b?.transport) === 300 && Number(r.rows[0].b.premium) === 440, JSON.stringify(r.rows?.[0]?.b));
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('pickup: the pickup address must be recorded', r.error?.includes('pickup address'), r.error);
await as('ADM', `update lot_private set seller_address='1 Sample St, Paddington QLD 4064' where lot_id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('statutory warranty: it must be stated before bidding opens', r.error?.includes('statutory warranty'), r.error);
await as('ADM', `update lots set statutory_warranty=false where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('accuracy: every listing check must be ticked', r.error?.includes('listing check') && r.error?.includes('odometer'), r.error);
await as('ADM', `update lots set verified=array['vin','year','odometer','transmission','fuel','features','warning_lights','runs','damage'] where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('accuracy: says which check is missing', r.error?.includes('photos') && !r.error?.includes('odometer'), r.error);
ok('privacy: checking nothing identifies the seller is one of the listing checks', r.error?.includes('privacy'), r.error);
await as('ADM', `update lots set write_off_status='statutory', verified=listing_check_keys(), verified_at=now() where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok("accuracy: a statutory write-off can't be listed as registered", r.error?.includes('statutory'), r.error);
await as('ADM', `update lots set write_off_status='unknown' where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('accuracy: the written-off check must be recorded', r.error?.includes('written-off'), r.error);
await as('ADM', `update lots set write_off_status='none' where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok("roadworthy: a car registered in Queensland needs the seller's safety certificate on file", r.error?.includes('safety certificate'), r.error);
await as('ADM', `update lots set roadworthy_issued_on = current_date - 100 where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok("roadworthy: a Queensland certificate more than 2 months old by the auction won't do", r.error?.includes('2 months'), r.error);
await as('ADM', `update lots set roadworthy_issued_on = (now() at time zone 'Australia/Brisbane')::date + 1 where id=${SL}`);  // tomorrow in Brisbane, whatever the server's time zone
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok("roadworthy: the date can't be in the future", r.error?.includes('future'), r.error);
await as('ADM', `update lots set roadworthy_issued_on = current_date - 3 where id=${SL}`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('appointment: blocked until the seller has signed the appointment form (Form 9)', r.error?.includes('Form 9') && r.error?.includes('agreement link'), r.error);
const SAG = (await c.query(`select id from seller_agreements where lot_id=${SL} and status='signed'`)).rows[0]?.id;
r = await c.query(`select extract(day from ends_at - signed_at)::int d from seller_agreements where id='${SAG}'`); ok('appointment: a single appointment for 90 days from signing', r.rows?.[0]?.d === 90, JSON.stringify(r.rows));
await c.query(`update seller_agreements set appointment='{"title":"Appointment of motor dealer or chattel auctioneer","parts":[]}' where id='${SAG}'`);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('appointment: blocked until we countersign it', r.error?.includes('countersign'), r.error);
r = await as('S', `select admin_countersign_appointment('${SAG}', 'Sam Seller')`); ok("appointment: a seller can't countersign for us", r.error?.includes('forbidden'), r.error);
r = await as('ADM_PW', `select admin_countersign_appointment('${SAG}', 'Rory McGann')`); ok('appointment: countersigning needs two-step', r.error?.includes('forbidden'), r.error);
r = await as('ADM', `select admin_countersign_appointment('${SAG}', 'Al')`); ok('appointment: staff sign with their full name', r.error?.includes('full name'), r.error);
r = await as('ADM', `select admin_countersign_appointment('${SAG}', 'Rory McGann') x`); ok('appointment: staff countersign it for Super Trucker', !r.error && Number(r.rows?.[0]?.x?.lot_id) === Number(SL), r.error);
r = await as('ADM', `select admin_countersign_appointment('${SAG}', 'Rory McGann')`); ok('appointment: once only', r.error?.includes('already countersigned'), r.error);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok("appointment: blocked until the seller's signed copy is sent", r.error?.includes('copy'), r.error);
r = await as('ADM', `select appointment_copy_sent('${SAG}')`); ok('appointment: only the server records that the copy went', !!r.error, r.error);
r = await as('service', `select appointment_copy_sent('${SAG}')`); ok('appointment: the server records the copy', !r.error, r.error);
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('publishes once every check is done', !r.error, r.error);
r = await as('service', `select published_at is not null p from lots where id=${SL}`); ok('published time recorded', r.rows?.[0]?.p === true);
r = await as('service', `select (fees->>'transport')::numeric t from lots where id=${SL}`); ok('transport: locked into the fees when it goes live', Number(r.rows?.[0]?.t) === 300, JSON.stringify(r.rows));
r = await as('ADM', `update lots set transport_fee=900 where id=${SL}`); ok("transport: it can't change once bidding is open", r.error?.includes('transport_locked'), r.error);
r = await as('service', `select body from outbox where dedupe_key like 'live:${SL}%' limit 1`); ok('seller told buyers never visit and the pickup comes after payment', /never visit/.test(r.rows?.[0]?.body || '') && /picks it up/.test(r.rows[0].body), r.rows?.[0]?.body);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'live:${SL}%'`); ok('seller told their vehicle is live', r.rows?.[0]?.n >= 1);
r = await as('S', `select place_bid(${SL}, 1000)`); ok("seller can't bid on their own vehicle", r.error?.includes('own_vehicle'), r.error);
await c.query(`update profiles set mobile='0499999999' where id='${U.NEW}'`);
r = await as('A', `select * from seller_agreements`); ok("buyers can't see seller agreements", r.rows?.length === 0);
r = await as('S', `select * from seller_agreements`); ok('seller sees their own agreement', r.rows?.length === 1);
await as('B', `select place_bid(${SL}, 4000) r`);
r = await as('A', `select place_bid(${SL}, 5000) r`); ok('A bids below reserve', r.rows?.[0]?.r?.status === 'leading' && Number(r.rows[0].r.current_bid) === 4100, JSON.stringify(r));
await c.query(`update lots set ends_at = now() - interval '1 second' where id=${SL}`);
await as('service', `select close_due_lots()`);
await as('service', `select queue_status_notices()`);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'seller-referred:${SL}%'`); ok('seller told a decision is needed', r.rows?.[0]?.n >= 1);
r = await as('B', `select seller_decide(${SL}, 'accept_referral')`); ok('only the seller can decide', r.error?.includes('forbidden'), r.error);
r = await as('S', `select seller_decide(${SL}, 'accept_referral') inv`); const SINV = r.rows?.[0]?.inv; ok('seller accepts the referred bid', !!SINV, r.error);
r = await as('service', `select action, via from seller_decisions where lot_id=${SL}`); ok('seller decision logged', r.rows?.[0]?.action === 'accept_referral' && r.rows[0].via === 'portal');
r = await as('service', `select count(*)::int n from lot_snapshots where lot_id=${SL}`); ok('listing frozen at the moment of sale', r.rows?.[0]?.n === 1);

// ---------- payment -> payout; collection with release code; claims ----------
await as('service', `update invoices set status='paid', paid_at=now() where id='${SINV}'`);
r = await as('service', `select collect_by is null c from invoices where id='${SINV}'`); ok('no collection deadline (or storage) until ownership is transferred', r.rows?.[0]?.c === true);
r = await as('service', `select * from seller_payouts where invoice_id='${SINV}'`);
ok('seller payout prepared (finance paid out first)', Number(r.rows?.[0]?.lender_payout) === 3000 && Number(r.rows[0].net_amount) === 1100 && r.rows[0].status === 'pending', JSON.stringify(r.rows));
r = await as('A', `select * from seller_payouts`); ok("buyers can't see payouts", r.rows?.length === 0);
r = await as('S', `select * from seller_payouts`); ok('seller sees their payout', r.rows?.length === 1);
// ---------- transfer of ownership before collection (registered vehicle) ----------
r = await as('service', `select status, registration, rego_state from ownership_transfers where invoice_id='${SINV}'`);
ok('transfer: starts when paid in full', r.rows?.[0]?.status === 'waiting' && r.rows[0].registration === 'registered' && r.rows[0].rego_state === 'QLD', JSON.stringify(r.rows));
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-start:${SINV}%'`); ok('transfer: buyer told what happens next', r.rows?.[0]?.n >= 1);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-seller:${SINV}%'`); ok('transfer: seller told to lodge their part', r.rows?.[0]?.n >= 1);
r = await as('service', `select premium, transport, gst, total from invoices where id='${SINV}'`);
ok('transport: in the buyer\'s premium on the invoice (the $140 floor + $300, GST on all of it)', Number(r.rows?.[0]?.premium) === 440 && Number(r.rows[0].transport) === 300 && Number(r.rows[0].gst) === 44 && Number(r.rows[0].total) === 4584, JSON.stringify(r.rows));
r = await as('service', `select id, ref, status, depot_id from transport_jobs where invoice_id='${SINV}'`); const JOB = r.rows?.[0];
ok('pickup: a transport job starts when it is paid in full', JOB?.status === 'to_book' && JOB.depot_id === DEP && /^TR-\d+$/.test(JOB.ref), JSON.stringify(r.rows));
r = await as('service', `select count(*)::int n from notifications where user_id='${U.ADM}' and kind='staff' and title like 'Book a pickup:%'`); ok('pickup: our team is told to book it', r.rows?.[0]?.n >= 1);
r = await as('service', `select body from outbox where dedupe_key like 'transfer-start:${SINV}%' limit 1`); ok('pickup: the buyer is told it goes to the depot', /Eagle Farm/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);
r = await as('A', `select * from transport_jobs`); ok("pickup: buyers can't read transport jobs", (r.rows || []).length === 0);
r = await as('A', `select * from invoice_transport('${SINV}')`);
ok('pickup: the buyer sees where it is up to and the depot, not the address yet', r.rows?.[0]?.status === 'to_book' && r.rows[0].depot_suburb === 'Eagle Farm' && r.rows[0].depot_address === null && !('ref' in r.rows[0]), JSON.stringify(r.rows));
r = await as('B', `select * from invoice_transport('${SINV}')`); ok("pickup: others see nothing", (r.rows || []).length === 0);
r = await as('S', `select * from seller_lot_transport(${SL})`); ok('pickup: the seller sees the pickup', r.rows?.[0]?.status === 'to_book' && r.rows[0].ref === JOB.ref, JSON.stringify(r.rows));
r = await as('A', `select * from seller_lot_transport(${SL})`); ok("pickup: buyers can't see the seller's pickup", (r.rows || []).length === 0);
r = await as('A', `select admin_transport('${JOB.id}', 'book', '{}')`); ok('pickup: only staff book it', r.error?.includes('forbidden'), r.error);
r = await as('ADM_PW', `select admin_transport('${JOB.id}', 'book', '{}')`); ok('pickup: booking needs two-step', r.error?.includes('forbidden'), r.error);
r = await as('ADM', `select admin_transport('${JOB.id}', 'book', '{"day": "2020-01-01"}')`); ok('pickup: not in the past', r.error?.includes('transport_day'), r.error);
const tomorrow = (await c.query(`select ((now() at time zone 'Australia/Brisbane')::date + 1)::text d`)).rows[0].d;
r = await as('ADM', `select admin_transport('${JOB.id}', 'at_depot', '{}')`); ok("pickup: can't be at the depot before it's picked up", r.error?.includes('transport_step'), r.error);
r = await as('ADM', `select admin_transport('${JOB.id}', 'book', $1::jsonb) s`, [JSON.stringify({ day: tomorrow, window: 'morning', carrier_ref: 'CAR-1' })]); ok('pickup: staff book it', r.rows?.[0]?.s === 'booked', r.error);
r = await as('service', `select body from outbox where dedupe_key like 'transport-booked:${JOB.id}%' limit 1`);
ok('pickup: the seller gets the time and the booking reference the driver quotes', (r.rows?.[0]?.body || '').includes(JOB.ref) && /morning/.test(r.rows[0].body), r.rows?.[0]?.body);
r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${SINV}', ${SL}, '${U.A}', 'Sat', 'Morning')`);
ok('collection: nothing can be booked (or released) until it is at the depot', r.error?.includes('not_at_depot'), r.error);
r = await as('ADM', `select admin_transport('${JOB.id}', 'picked_up', '{"odometer": "100020", "keys": "2", "ok": true}') s`); ok('pickup: picked up, checked against the listing', r.rows?.[0]?.s === 'picked_up', r.error);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transport-picked:${JOB.id}%'`); ok('pickup: the buyer hears it is on its way', r.rows?.[0]?.n >= 1);
r = await as('ADM', `select admin_transport('${JOB.id}', 'at_depot', '{}') s`); ok('pickup: at the depot', r.rows?.[0]?.s === 'at_depot', r.error);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transport-depot:${JOB.id}%'`); ok('pickup: the buyer is told to finish the transfer first', r.rows?.[0]?.n >= 1);
r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${SINV}', ${SL}, '${U.A}', 'Sat', 'Morning')`);
ok('transfer: no collection booking (or address) until ownership is done', r.error?.includes('transfer_not_done'), r.error);
r = await as('A', `select status from ownership_transfers`); ok('transfer: buyer sees their transfer', r.rows?.length === 1);
r = await as('B', `select * from ownership_transfers`); ok("transfer: others can't see it", r.rows?.length === 0);
r = await as('anon', `select * from ownership_transfers`); ok("transfer: anon can't see it", r.rows?.length === 0 || !!r.error);
r = await as('S', `select * from ownership_transfers`); ok("transfer: seller can't read the buyer's documents", r.rows?.length === 0);
r = await as('S', `select status, seller_done_at from seller_lot_transfer(${SL})`); ok('transfer: seller sees where it is up to', r.rows?.[0]?.status === 'waiting', JSON.stringify(r));
r = await as('B', `select * from seller_lot_transfer(${SL})`); ok('transfer: other members see nothing', r.rows?.length === 0);
r = await as('B', `select transfer_seller_done(${SL}, 'x')`); ok("transfer: only the seller marks the seller's part", r.error?.includes('forbidden'), r.error);
r = await as('S', `select transfer_seller_done(${SL}, 'NOD-1234')`); ok('transfer: seller marks their part done', !r.error, r.error);
r = await as('B', `select transfer_submit('${SINV}', 'transfer', null, 'X1', '{}')`); ok("transfer: someone else can't submit it", r.error?.includes('not_found'), r.error);
r = await as('A', `select transfer_submit('${SINV}', 'transfer', null, '', '{}')`); ok('transfer: needs proof or a receipt number', r.error?.includes('proof_needed'), r.error);
r = await as('A', `select transfer_submit('${SINV}', 'transfer', null, '', '{"other/11111111-1111-1111-1111-111111111111.jpg"}')`); ok("transfer: only files uploaded for this invoice", r.error?.includes('bad_files'), r.error);
r = await as('A', `select transfer_submit('${SINV}', 'transfer', null, 'TR-998', '{"${SINV}/11111111-2222-3333-4444-555555555555.jpg"}') s`); ok('transfer: buyer uploads the confirmation', r.rows?.[0]?.s === 'submitted', r.error);
r = await as('A', `update ownership_transfers set status='complete'`); ok("transfer: buyer can't mark it complete", !!r.error || r.count === 0);
// Migration 32: the buyer's own half no longer gates their vehicle. Once we have lodged the seller's side the
// seller is out of harm's way, which is all the gate ever protected, so collection opens even while the buyer's
// paperwork is still being checked.
r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${SINV}', ${SL}, '${U.A}', 'Sat', 'Morning') returning seller_token, release_code`);
ok('transfer: collection opens once we have lodged the seller side, even mid-check', !r.error && !!r.rows?.[0]?.release_code, r.error);
const tok = r.rows?.[0]?.seller_token, code = r.rows?.[0]?.release_code;
r = await as('service', `select id from ownership_transfers where invoice_id='${SINV}'`); const TID = r.rows?.[0]?.id;
r = await as('A', `select admin_transfer_review('${TID}', true, null)`); ok('transfer: only staff can approve it', r.error?.includes('forbidden'), r.error);
r = await as('ADM', `select admin_transfer_review('${TID}', false, '')`); ok('transfer: sending it back needs a note', r.error?.includes('note_needed'), r.error);
r = await as('ADM', `select admin_transfer_review('${TID}', false, 'The photo is blurry. Please upload it again.') s`); ok('transfer: staff send it back with a note', r.rows?.[0]?.s === 'waiting', r.error);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-back:${TID}%'`); ok('transfer: buyer told what is needed', r.rows?.[0]?.n >= 1);
await as('A', `select transfer_submit('${SINV}', 'transfer', null, 'TR-998', '{"${SINV}/11111111-2222-3333-4444-666666666666.jpg"}')`);
await c.query(`update invoices set collect_by = now() - interval '1 day' where id='${SINV}'`);
r = await as('ADM', `select admin_transfer_review('${TID}', true, 'Checked with TMR') s`); ok('transfer: staff approve it', r.rows?.[0]?.s === 'complete', r.error);
r = await as('service', `select collect_by > now() c from invoices where id='${SINV}'`); ok('transfer: the collection window starts once ownership is done', r.rows?.[0]?.c === true);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'collect-ready:${SINV}%'`); ok('transfer: at the depot and in their name, the buyer is told to book', r.rows?.[0]?.n >= 1);
r = await as('A', `select transfer_submit('${SINV}', 'transfer', null, 'again', '{}')`); ok('transfer: nothing changes once complete', r.error?.includes('already_done'), r.error);

// Migration 32: we lodge the seller's side, and the clock chases the buyer.
r = await as('A', `select admin_transfer_lodged('${TID}', 'NOD-9')`); ok('lodged: members cannot record a lodgement', r.error?.includes('forbidden'), r.error);
r = await as('service', `select transfer_clear('${SINV}') c`); ok('lodged: a completed transfer is clear', r.rows?.[0]?.c === true, r.error);
r = await as('ADM', `select admin_transfer_lodged('${TID}', 'NOD-1234')`); ok('lodged: staff record it, and it is idempotent', !r.error, r.error);
r = await as('service', `select seller_reference, lodged_by is not null b from ownership_transfers where id='${TID}'`);
ok('lodged: the reference and who lodged it are kept', r.rows?.[0]?.seller_reference === 'NOD-1234' && r.rows?.[0]?.b === true, JSON.stringify(r.rows));
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-lodged:${SL}%'`);
ok('lodged: the seller is told it is done, not asked to do it', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows));

// The nudges: 3, 7 and 12 days after we lodged, each once, and never for a transfer that is finished.
r = await as('service', `select queue_transfer_reminders() n`); ok('nudge: none for a completed transfer', r.rows?.[0]?.n === 0, r.error);
await c.query(`update ownership_transfers set status='submitted', seller_done_at = now() - interval '8 days' where id='${TID}'`);
r = await as('service', `select queue_transfer_reminders() n`); ok('nudge: the 7-day one goes out', r.rows?.[0]?.n === 1, r.error);
// queue_notice fans one notice out to a row per channel, so the key carries a suffix: match it with like.
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-nudge:${TID}:7%'`); ok('nudge: keyed to its own mark', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows));
const before = r.rows?.[0]?.n;
r = await as('service', `select queue_transfer_reminders() n`); ok('nudge: the sweep still matches it, but queues nothing new', r.rows?.[0]?.n === 1, r.error);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-nudge:${TID}:7%'`); ok('nudge: the same mark never goes twice', r.rows?.[0]?.n === before, JSON.stringify(r.rows));
await c.query(`update ownership_transfers set seller_done_at = now() - interval '13 days' where id='${TID}'`);
await as('service', `select queue_transfer_reminders()`);
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'transfer-nudge:${TID}:12%'`); ok('nudge: the last one lands inside the 14-day deadline', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows));
// The buyer's word is enough to stop the nudges: nothing hangs on it now, so we don't ask for a receipt.
r = await as('B', `select transfer_buyer_done('${SINV}')`); ok("done: only this invoice's buyer can say so", r.error?.includes('not_found'), r.error);
r = await as('A', `select transfer_buyer_done('${SINV}')`); ok('done: the buyer says they have done their half', !r.error, r.error);
await c.query(`update ownership_transfers set seller_done_at = now() - interval '20 days' where id='${TID}'`);
r = await as('service', `select queue_transfer_reminders() n`); ok('done: the nudges stop once they say so', r.rows?.[0]?.n === 0, r.error);
await c.query(`update ownership_transfers set buyer_said_done_at = null where id='${TID}'`);
await c.query(`update ownership_transfers set status='complete', seller_done_at = now() where id='${TID}'`);
ok('release code is 6 digits', /^\d{6}$/.test(code || ''));
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '')`); ok('no handover before the time is confirmed', r.error?.includes('not_confirmed'));
r = await as('A', `select depot_address from invoice_transport('${SINV}')`); ok('collection: no depot address before the time is confirmed', r.rows?.[0]?.depot_address === null, JSON.stringify(r.rows));
await as('service', `update collections set status='confirmed', confirmed_for='Sat 10am' where seller_token='${tok}'`);
r = await as('A', `select depot_address from invoice_transport('${SINV}')`); ok('collection: the depot address once the time is confirmed', /Sample yard, Eagle Farm/.test(r.rows?.[0]?.depot_address || ''), JSON.stringify(r.rows));
r = await as('S', `select collector, seller_token from seller_lot_collection(${SL})`); ok("collection: the seller never sees who collects or the handover link", r.rows?.[0] && r.rows[0].collector === null && r.rows[0].seller_token === null, JSON.stringify(r.rows));
r = await as('service', `select complete_handover('${tok}', '${code === '000000' ? '111111' : '000000'}', 100000, 2, '') h`); ok('wrong release code refused', r.rows?.[0]?.h?.ok === false && r.rows[0].h.error === 'wrong_code', JSON.stringify(r));
r = await as('service', `select code_attempts from collections where seller_token='${tok}'`); ok('wrong codes are counted (not rolled back)', r.rows?.[0]?.code_attempts === 1, JSON.stringify(r.rows));
r = await as('A', `select seller_token from collections`); ok("buyer can't read the seller's handover link", !!r.error, JSON.stringify(r));
r = await as('A', `select release_code from collections`); ok('buyer can read their own release code', r.rows?.length === 1, r.error);
r = await as('A', `select complete_handover('${tok}', '${code}', 100000, 2, '')`); ok('buyers cannot call handover directly', !!r.error);

// Migration 33: an unregistered vehicle driven onto a road is an offence we commit as the party permitting it
// (Vehicle Registration Regulation 2021 (Qld) s 10(1)), and the only way out is the buyer's own permit, so the
// depot cannot complete a handover without establishing how it left.
await c.query(`update ownership_transfers set buyer_choice='unregistered' where invoice_id='${SINV}'`);
r = await as('service', `select * from leaves_unregistered('${SINV}')`); ok('unreg: the depot is told it has no plates, and that a permit is possible', r.rows?.[0]?.unregistered === true && r.rows[0].permit_possible === true, JSON.stringify(r.rows));
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '')`); ok('unreg: no handover without saying how it left', r.error?.includes('unreg_how'), r.error);
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '', 'rolled')`); ok('unreg: only a carrier, a trailer or a permit', r.error?.includes('unreg_how'), r.error);
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '', 'permit')`); ok('unreg: driving it away needs a permit number', r.error?.includes('unreg_permit'), r.error);
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '', 'permit', '  x ')`); ok('unreg: a token permit number is not a permit', r.error?.includes('unreg_permit'), r.error);
// No state issues a permit for a written-off vehicle, so there is no lawful way to drive one. Truck or trailer only.
await c.query(`update lots set write_off_status='repairable' where id=${SL}`);
r = await as('service', `select permit_possible p from leaves_unregistered('${SINV}')`); ok('unreg: a write-off can hold no permit', r.rows?.[0]?.p === false, JSON.stringify(r.rows));
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '', 'permit', 'UVP-884213')`); ok('unreg: a write-off is never driven away, whatever number is typed', r.error?.includes('unreg_writeoff'), r.error);
r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '', 'trailer') h`); ok('unreg: a write-off still leaves on a trailer', r.rows?.[0]?.h?.ok === true, r.error);
await c.query(`update lots set write_off_status='none' where id=${SL}`);
await c.query(`update collections set status='confirmed', collected_at=null where seller_token='${tok}'`);
await c.query(`update invoices set collected_at=null, claim_until=null where id='${SINV}'`);

r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, '', 'permit', 'UVP-884213') h`); ok('unreg: a sighted permit lets it go, and is recorded', r.rows?.[0]?.h?.ok === true, r.error);
r = await as('service', `select handover from collections where seller_token='${tok}'`);
ok('unreg: the file shows what was established', r.rows?.[0]?.handover?.unregistered === true && r.rows[0].handover.left_by === 'permit' && r.rows[0].handover.permit === 'UVP-884213', JSON.stringify(r.rows?.[0]?.handover));
// Put it back the way the rest of the run expects: registered, collected the ordinary way.
await c.query(`update ownership_transfers set buyer_choice='transfer' where invoice_id='${SINV}'`);
await c.query(`update collections set status='confirmed', collected_at=null where seller_token='${tok}'`);
await c.query(`update invoices set collected_at=null, claim_until=null where id='${SINV}'`);

r = await as('service', `select complete_handover('${tok}', '${code}', 100000, 2, 'all good') h`); ok('handover with the right code', r.rows?.[0]?.h?.ok === true, r.error);
r = await as('service', `select handover from collections where seller_token='${tok}'`); ok('registered: nothing to establish, recorded as driven', r.rows?.[0]?.handover?.unregistered === false && r.rows[0].handover.left_by === 'driven', JSON.stringify(r.rows?.[0]?.handover));
r = await as('service', `select collected_at is not null c, claim_until is not null w from invoices where id='${SINV}'`); ok('collection starts the claim window', r.rows?.[0]?.c && r.rows[0].w);
r = await as('service', `select status, released_at is not null x from transport_jobs where id='${JOB.id}'`); ok('collection: the depot has released it', r.rows?.[0]?.status === 'released' && r.rows[0].x, JSON.stringify(r.rows));
r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'collected-seller:%' and title like '%Seller car%'`); ok('collection: the seller hears it has been collected', r.rows?.[0]?.n >= 1);
r = await as('service', `select body from notifications where user_id='${U.A}' and title like 'Collected:%' order by created_at desc limit 1`); ok('collection: handed over at our depot', /our depot/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);
await as('service', `insert into claims (invoice_id, lot_id, buyer_id, reason, details) values ('${SINV}', ${SL}, '${U.A}', 'odometer', 'Odometer reads 180,000 not 100,000')`);
r = await as('service', `select status from seller_payouts where invoice_id='${SINV}'`); ok('an open claim holds the payout', r.rows?.[0]?.status === 'on_hold');
await as('service', `update claims set status='rejected' where lot_id=${SL}`);
await as('service', `update invoices set claim_until = now() - interval '1 minute' where id='${SINV}'`);
r = await as('service', `select release_payouts() n`); r = await as('service', `select status from seller_payouts where invoice_id='${SINV}'`);
ok('payout ready once collected, window closed, no open claim', r.rows?.[0]?.status === 'ready', JSON.stringify(r.rows));
r = await as('A', `select * from claims`); ok('buyer sees own claims', r.rows?.length === 1);
r = await as('B', `select * from claims`); ok("others can't see claims", r.rows?.length === 0);
r = await as('anon', `select * from collections`); ok("anon can't see collections", r.rows?.length === 0 || !!r.error);
r = await as('B', `select release_code from collections`); ok("others can't see release codes", r.rows?.length === 0, JSON.stringify(r));

// ---------- questions ----------
await as('service', `insert into lot_questions (lot_id, user_id, question, answer, public, status) values (10599, '${U.A}', 'Towbar rating?', '3,500 kg', true, 'answered'), (10599, '${U.B}', 'Private question', null, false, 'open')`);
r = await as('anon', `select question from lot_questions where lot_id=10599`); ok('public answered questions are visible to all, private ones are not', r.rows?.length === 1 && r.rows[0].question === 'Towbar rating?', JSON.stringify(r.rows));
r = await as('B', `select question from lot_questions where lot_id=10599`); ok('asker sees their own unanswered question', r.rows?.length === 2);

// ---------- review fixes ----------
r = await as('ADM', `update lots set status='live' where id=${SL}`); ok('a sold vehicle cannot be put back on sale by an editor save', r.error?.includes('status_locked'), r.error);
await c.query(`insert into lots (id,status,title,start_price,buy_now_price,starts_at,ends_at) values (10901,'live','Future car',500,9000, now()+interval '1 day', now()+interval '3 days')`);
r = await as('A', `select buy_now(10901)`); ok('no Buy Now before the auction opens', r.error?.includes('auction_closed'), r.error);
await c.query(`insert into lots (id,status,title,start_price,current_bid,bid_count,leader_id,decision_by,ends_at) values (10902,'referred','Late referral',500,4000,3,'${U.A}', now()-interval '1 hour', now()-interval '3 days')`);
await c.query(`insert into lot_private (lot_id, reserve_price) values (10902, 9000)`);
r = await as('ADM', `select admin_accept(10902)`); ok('an expired referral cannot be accepted', r.error?.includes('referral_expired'), r.error);
await as('service', `select close_due_lots()`);
r = await as('service', `select status from lots where id=10902`); ok('an unanswered referral turns into offers', r.rows?.[0]?.status === 'offers', JSON.stringify(r.rows));
for (let i = 0; i < 5; i++) await as('service', `select complete_handover('${tok}', 'x', 1, 1, '')`);
r = await as('anon', `select me()`); ok('anon cannot call me()', !!r.error);

// ---------- search: every category, Trade Me-style filters, counts, alerts ----------
await c.query(`insert into lots (id,status,title,category,vehicle_type,kind,make,model,year,odometer,hours,transmission,fuel,drive,engine_cc,lams,licence_class,berths,length_m,state,suburb,start_price,current_bid,has_reserve,reserve_met,buy_now_price,gst_status,visual_grade,published_at,ends_at) values
 (10950,'live','Searchtest 2018 Toyota HiLux SR5','utes','ute','dual-cab','Toyota','HiLux',2018,98000,null,'Automatic','Diesel','4WD',null,null,null,null,null,'QLD','Mackay',20000,24500,true,false,36000,'private','B', now(), now()+interval '2 hours'),
 (10951,'live','Searchtest 2012 Toyota HiLux Workmate','utes','ute','single-cab','Toyota','HiLux',2012,240000,null,'5-speed manual','Diesel','2WD',null,null,null,null,null,'NSW','Dubbo',8000,9000,false,true,null,'inc','C', now(), now()+interval '20 hours'),
 (10952,'live','Searchtest 2020 Yamaha MT-07','motorbikes','bike','road','Yamaha','MT-07',2020,12000,null,'Manual','Petrol',null,689,true,null,null,null,'VIC','Geelong',5000,6200,false,true,null,'private','A', now(), now()+interval '30 hours'),
 (10953,'live','Searchtest 2016 Jayco Starcraft','caravans','caravan','pop-top','Jayco','Starcraft',2016,null,null,null,null,null,null,null,null,4,5.6,'QLD','Toowoomba',15000,18000,true,true,null,'private','B', now(), now()+interval '3 days'),
 (10954,'live','Searchtest 2014 Isuzu NPR Tipper','trucks','truck','tipper','Isuzu','NPR',2014,312000,null,'Manual','Diesel',null,null,null,'LR',null,null,'QLD','Ipswich',20000,28500,true,false,null,'inc','B', now(), now()+interval '5 hours'),
 (10955,'live','Searchtest 2019 Quintrex Hornet','boats','boat','tinny','Quintrex','Hornet',2019,null,140,null,'Petrol',null,null,null,null,null,4.2,'WA','Bunbury',9000,9500,false,true,null,'private','B', now(), now()+interval '4 days'),
 (10956,'live','Searchtest 2017 Kubota M7040','machinery','tractor','tractor','Kubota','M7040',2017,null,2100,'Manual','Diesel','4WD',null,null,null,null,null,'NSW','Tamworth',30000,31000,false,true,null,'inc','C', now(), now()+interval '6 days'),
 (10957,'draft','Searchtest hidden draft HiLux','utes','ute','dual-cab','Toyota','HiLux',2021,10000,null,'Automatic','Diesel','4WD',null,null,null,null,null,'QLD','Brisbane',30000,30000,false,true,null,'private','A', now(), now()+interval '2 days')`);
const SQ = (f, extra = '') => as('anon', `select id from search_lots($1::jsonb, 100, 0) ${extra}`, [JSON.stringify({ q: 'searchtest', ...f })]);
const ids = (r) => (r.rows || []).map((x) => Number(x.id)).sort();
r = await SQ({}); ok('search: all live categories, drafts hidden', JSON.stringify(ids(r)) === JSON.stringify([10950,10951,10952,10953,10954,10955,10956]), JSON.stringify(ids(r)) + (r.error || ''));
r = await SQ({ cat: 'motorbikes' }); ok('search: category motorbikes', JSON.stringify(ids(r)) === '[10952]', JSON.stringify(ids(r)));
r = await SQ({ cat: 'utes', type: 'dual-cab' }); ok('search: category + sub-type', JSON.stringify(ids(r)) === '[10950]', JSON.stringify(ids(r)));
r = await SQ({ make: 'toyota', model: 'hilux' }); ok('search: make + model (any case)', JSON.stringify(ids(r)) === '[10950,10951]', JSON.stringify(ids(r)));
r = await SQ({ make: 'Toyota', ymin: '2015' }); ok('search: year from', JSON.stringify(ids(r)) === '[10950]');
r = await SQ({ min: '9000', max: '20000' }); ok('search: price range uses the current bid', JSON.stringify(ids(r)) === '[10951,10953,10955]', JSON.stringify(ids(r)));
r = await SQ({ km: '100000' }); ok('search: kilometres under', JSON.stringify(ids(r)) === '[10950,10952]', JSON.stringify(ids(r)));
r = await SQ({ hrs: '500' }); ok('search: engine hours under', JSON.stringify(ids(r)) === '[10955]', JSON.stringify(ids(r)));
r = await SQ({ trans: 'manual' }); ok('search: "5-speed manual" counts as manual', JSON.stringify(ids(r)) === '[10951,10952,10954,10956]', JSON.stringify(ids(r)));
r = await SQ({ trans: 'auto' }); ok('search: automatic', JSON.stringify(ids(r)) === '[10950]', JSON.stringify(ids(r)));
r = await SQ({ fuel: 'diesel', drive: '4WD' }); ok('search: fuel + drive', JSON.stringify(ids(r)) === '[10950,10956]', JSON.stringify(ids(r)));
r = await SQ({ state: 'qld' }); ok('search: state', JSON.stringify(ids(r)) === '[10950,10953,10954]', JSON.stringify(ids(r)));
r = await SQ({ lams: '1' }); ok('search: LAMS-approved bikes', JSON.stringify(ids(r)) === '[10952]');
r = await SQ({ ccmin: '600', ccmax: '700' }); ok('search: engine size', JSON.stringify(ids(r)) === '[10952]');
r = await SQ({ lic: 'C' }); ok('search: a car licence excludes LR trucks', !ids(r).includes(10954));
r = await SQ({ lic: 'MR' }); ok('search: an MR licence covers LR trucks', ids(r).includes(10954));
r = await SQ({ berths: '4', lenmax: '6' }); ok('search: caravan berths and length', JSON.stringify(ids(r)) === '[10953]');
r = await SQ({ nores: '1' }); ok('search: no reserve (or reserve met) only', !ids(r).includes(10950) && !ids(r).includes(10954) && ids(r).includes(10953), JSON.stringify(ids(r)));
r = await SQ({ buynow: '1' }); ok('search: Buy Now available', JSON.stringify(ids(r)) === '[10950]');
r = await SQ({ seller: 'business' }); ok('search: business (GST) sellers', JSON.stringify(ids(r)) === '[10951,10954,10956]', JSON.stringify(ids(r)));
r = await SQ({ grade: 'B' }); ok('search: visual grade B or better', !ids(r).includes(10951) && ids(r).includes(10952));
r = await SQ({ ending: 'today' }); ok('search: ending within 24 hours', JSON.stringify(ids(r)) === '[10950,10951,10954]', JSON.stringify(ids(r)));
r = await as('anon', `select id from search_lots($1::jsonb, 10, 0)`, [JSON.stringify({ q: 'searchtest diesel mackay' })]); ok('search: every keyword must match (fuel and suburb are searchable)', JSON.stringify(ids(r)) === '[10950]', JSON.stringify(ids(r)));
r = await as('anon', `select id from search_lots($1::jsonb, 10, 0)`, [JSON.stringify({ q: '10953' })]); ok('search: lot number', JSON.stringify(ids(r)) === '[10953]');
r = await as('anon', `select id from search_lots($1::jsonb, 10, 0)`, [JSON.stringify({ q: "50%_' or 1=1 --", min: 'abc', ymin: '20x', lic: 'ZZ', grade: 'Q' })]); ok('search: junk input is harmless', !r.error, r.error);
r = await SQ({ sort: 'price' }); ok('search: sort by lowest price', ids(r).length === 7 && Number(r.rows[0].id) === 10952 && Number(r.rows[6].id) === 10956, JSON.stringify(r.rows));
r = await SQ({ sort: 'year' }); ok('search: sort by newest year', Number(r.rows?.[0]?.id) === 10952, JSON.stringify(r.rows));
r = await as('anon', `select lot_facets($1::jsonb) f`, [JSON.stringify({ q: 'searchtest', make: 'Toyota' })]);
const F = r.rows?.[0]?.f || {};
ok('facets: total with all filters', F.total === 2, JSON.stringify(F));
ok('facets: make counts ignore the make filter', F.makes?.Toyota === 2 && F.makes?.Yamaha === 1, JSON.stringify(F.makes));
ok('facets: category counts apply the make filter', F.cats?.utes === 2 && !F.cats?.motorbikes, JSON.stringify(F.cats));
ok('facets: models for the chosen make', F.models?.['Toyota|HiLux'] === 2, JSON.stringify(F.models));
ok('facets: fuel and gearbox groups', F.fuels?.diesel === 2 && F.trans?.auto === 1 && F.trans?.manual === 1, JSON.stringify([F.fuels, F.trans]));
r = await as('anon', `select lot_facets($1::jsonb) f`, [JSON.stringify({ q: 'searchtest', cat: 'trucks' })]);
ok('facets: sub-type counts for the chosen category', r.rows?.[0]?.f?.types?.tipper === 1, JSON.stringify(r.rows?.[0]?.f?.types));
r = await as('anon', `select lot_facets('{}'::jsonb) f`); ok('facets: drafts never counted', !JSON.stringify(r.rows?.[0]?.f || {}).includes('hidden'));
r = await as('service', `insert into lots (id,status,title,category) values (10958,'draft','Bad category','spaceships')`); ok('categories are limited to the ten vehicle kinds', !!r.error);
r = await as('service', `update lots set search = 'x' where id = 10950`); ok('the keyword column cannot be written directly', !!r.error);
// saved-search alerts with the new filters
await c.query(`delete from saved_searches; delete from outbox where kind = 'searches'; delete from notifications where kind = 'searches'`);
await c.query(`update lots set published_at = now() where id between 10950 and 10956`);
await c.query(`insert into saved_searches (user_id, label, query, last_notified_at) values
  ('${U.A}', 'HiLux auto', '{"make":"Toyota","model":"HiLux","trans":"auto"}', now() - interval '1 hour'),
  ('${U.A}', 'LAMS bikes', '{"cat":"motorbikes","lams":"1"}', now() - interval '1 hour'),
  ('${U.B}', 'Cheap trucks MR', '{"cat":"trucks","max":"10000","lic":"MR"}', now() - interval '1 hour'),
  ('${U.B}', 'Diesel 4WD under 30k', '{"fuel":"diesel","drive":"4WD","max":"30000","q":"searchtest"}', now() - interval '1 hour')`);
r = await as('service', `select queue_search_alerts() n`);
r = await as('service', `select s.label, n.body from notifications n join saved_searches s on n.title like '%' || s.label || '%' where n.kind = 'searches' order by s.label`);
const got = Object.fromEntries((r.rows || []).map((x) => [x.label, x.body]));
ok('alerts: make + model + gearbox', got['HiLux auto']?.includes('HiLux SR5') && !got['HiLux auto']?.includes('Workmate'), JSON.stringify(got));
ok('alerts: LAMS bikes', got['LAMS bikes']?.includes('MT-07'), JSON.stringify(got));
ok('alerts: nothing when the price is above the max', !got['Cheap trucks MR'], JSON.stringify(got));
ok('alerts: fuel + drive + price + keyword', got['Diesel 4WD under 30k']?.includes('HiLux SR5') && !got['Diesel 4WD under 30k']?.includes('Kubota'), JSON.stringify(got));


// ---------- apps: push notifications ----------
{
  const T1 = 'ExponentPushToken[aaaaaaaaaaaaaaaa]', T2 = 'ExponentPushToken[bbbbbbbbbbbbbbbb]';
  r = await as('A', `insert into push_devices (user_id, token, platform) values ('${U.A}', '${T1}', 'ios')`); ok('push: members cannot write devices directly', !!r.error);
  r = await as('A', `select register_push_device('${U.A}', '${T1}', 'ios', '1.0.0')`); ok('push: members cannot call register directly', !!r.error);
  r = await as('service', `select register_push_device('${U.A}', '${T1}', 'ios', '1.0.0')`); ok('push: register a device', !r.error, r.error);
  r = await as('service', `select register_push_device('${U.A}', '${T2}', 'android', '1.0.0')`);
  r = await as('A', `select token from push_devices`); ok('push: member sees own devices', r.rows?.length === 2, JSON.stringify(r));
  r = await as('B', `select token from push_devices`); ok('push: others cannot see them', r.rows?.length === 0);
  const pushes = async (title) => (await as('service', `select channel, to_addr, priority, link, kind from outbox where channel = 'push' and title = $1`, [title])).rows || [];
  await as('service', `select queue_notice('${U.A}', 'outbid', 'Push outbid', 'Another bidder is ahead', '/lot/10432', 'pt1')`);
  let p = await pushes('Push outbid');
  ok('push: an alert queues one push per member (sent to all their devices)', p.length === 1 && p[0].to_addr === U.A && p[0].priority === 1 && p[0].link === '/lot/10432', JSON.stringify(p));
  await as('service', `select queue_notice('${U.B}', 'outbid', 'Push B', 'x', null, 'pt2')`);
  ok('push: none for a member without the app', (await pushes('Push B')).length === 0);
  await c.query(`update profiles set notify = jsonb_set(notify, '{outbid}', coalesce(notify->'outbid','{}') || '{"push":false}') where id='${U.A}'`);
  await as('service', `select queue_notice('${U.A}', 'outbid', 'Push off', 'x', null, 'pt3')`);
  ok('push: respects the member turning outbid push off', (await pushes('Push off')).length === 0);
  await as('service', `select queue_notice('${U.A}', 'won', 'Push won', 'x', '/account/invoices/x', 'pt4')`);
  ok('push: wins and payments always push', (await pushes('Push won')).length === 1);
  await as('service', `select queue_notice('${U.A}', 'marketing', 'Push promo', 'x', null, 'pt5')`);
  ok('push: marketing needs an opt-in', (await pushes('Push promo')).length === 0);
  await as('service', `select queue_notice_many(array['${U.A}','${U.B}']::uuid[], 'ending', 'Push many', 'x', '/lot/10432', 'pt6')`);
  p = await pushes('Push many');
  ok('push: bulk alerts push to app users only, in one statement', p.length === 1 && p[0].to_addr === U.A, JSON.stringify(p));
  r = await as('service', `select expires_at < now() + interval '3 hours' x from outbox where channel='push' and title='Push many'`);
  ok('push: ending-soon pushes expire quickly', r.rows?.[0]?.x === true);
  r = await as('service', `select * from push_targets(array['${U.A}','${U.B}']::uuid[])`); ok('push: targets list every device', r.rows?.length === 2);
  await as('service', `select disable_push_tokens(array['${T1}','${T2}'])`);
  await as('service', `select queue_notice('${U.A}', 'won', 'Push gone', 'x', null, 'pt7')`);
  ok('push: none once the app is removed', (await pushes('Push gone')).length === 0);
  await as('service', `select register_push_device('${U.A}', '${T1}', 'ios', '1.0.1')`);
  r = await as('service', `select disabled_at is null x, app_version from push_devices where token='${T1}'`); ok('push: reinstall re-enables the token', r.rows?.[0]?.x === true && r.rows[0].app_version === '1.0.1');
  await as('service', `select register_push_device('${U.B}', '${T1}', 'ios', '1.0.1')`);
  r = await as('service', `select user_id from push_devices where token='${T1}'`); ok('push: a phone moves to whoever signs in on it', r.rows?.[0]?.user_id === U.B);
  r = await as('service', `select count(*)::int n from claim_outbox(500) where channel = 'push'`); ok('push: the sender claims push rows', r.rows?.[0]?.n >= 3, JSON.stringify(r));
  r = await as('service', `insert into outbox (channel, to_addr, kind, title) values ('fax', 'x', 'account', 'x')`); ok('push: unknown channels are refused', !!r.error);

  // migration 63: the native apps' tokens go to Apple's and Google's own services from the API; the first website's
  // sender (Expo's) is given only Expo's
  const APPLE = 'a'.repeat(64), APPLE_DEV = 'b'.repeat(64), GOOGLE = 'fcm' + 'x'.repeat(150) + ':APA91b';
  r = await as('service', `select service from push_devices where token = '${T1}'`); ok('native push: the first app\'s devices are Expo\'s', r.rows?.[0]?.service === 'expo', JSON.stringify(r));
  r = await as('A', `select register_push_device('${U.A}', '${APPLE}', 'ios', '2.0.0', 'apns')`); ok('native push: members cannot register directly', !!r.error);
  r = await as('service', `select register_push_device('${U.A}', '${APPLE}', 'ios', '2.0.0', 'apns')`); ok('native push: an iPhone on Apple\'s service', !r.error, r.error);
  await as('service', `select register_push_device('${U.A}', '${APPLE_DEV}', 'ios', '2.0.0', 'apns_sandbox')`);
  await as('service', `select register_push_device('${U.A}', '${GOOGLE}', 'android', '2.0.0', 'fcm')`);
  r = await as('service', `select register_push_device('${U.A}', '${'c'.repeat(64)}', 'android', '2.0.0', 'apns')`); ok('native push: an Apple token is an iPhone\'s', !!r.error);
  r = await as('service', `select register_push_device('${U.A}', '${'d'.repeat(64)}', 'ios', '2.0.0', 'fcm')`); ok('native push: a Google token is an Android phone\'s', !!r.error);
  r = await as('service', `select register_push_device('${U.A}', '${'e'.repeat(64)}', 'ios', '2.0.0', 'pigeon')`); ok('native push: only the services we send through', !!r.error);
  await as('service', `select register_push_device('${U.A}', '${T2}', 'android', '1.0.2')`);
  r = await as('service', `select token from push_targets(array['${U.A}']::uuid[])`);
  ok('native push: the website\'s sender gets only Expo\'s tokens', r.rows?.length === 1 && r.rows[0].token === T2, JSON.stringify(r));
  await as('service', `select queue_notice('${U.A}', 'won', 'Native unread', 'x', null, 'np1')`);
  r = await as('service', `select token, service, unread from push_device_targets(array['${U.A}','${U.B}']::uuid[])`);
  const unread = Number((await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and read_at is null`)).rows?.[0]?.n);
  ok('native push: the API\'s sender gets every device with its service', r.rows?.length === 5 && r.rows.some((x) => x.token === APPLE && x.service === 'apns')
    && r.rows.some((x) => x.token === APPLE_DEV && x.service === 'apns_sandbox') && r.rows.some((x) => x.token === GOOGLE && x.service === 'fcm'), JSON.stringify(r.rows));
  ok('native push: with the badge\'s number', unread > 0 && r.rows.filter((x) => x.token !== T1).every((x) => x.unread === unread), `${unread} ${JSON.stringify(r.rows)}`);
  r = await as('A', `select * from push_device_targets(array['${U.A}']::uuid[])`); ok('native push: members cannot list devices', !!r.error);
  await as('service', `select register_push_device('${U.B}', '${APPLE}', 'ios', '2.0.1', 'apns_sandbox')`);
  r = await as('service', `select user_id, service from push_devices where token = '${APPLE}'`);
  ok('native push: a phone moves to whoever signs in, on the service it says', r.rows?.[0]?.user_id === U.B && r.rows[0].service === 'apns_sandbox', JSON.stringify(r));
  await as('service', `select disable_push_tokens(array['${GOOGLE}'])`);
  r = await as('service', `select count(*)::int n from push_device_targets(array['${U.A}']::uuid[]) where service = 'fcm'`); ok('native push: a token Google says is gone is switched off', r.rows?.[0]?.n === 0);
  await as('service', `delete from push_devices where token in ('${APPLE}', '${APPLE_DEV}', '${GOOGLE}')`);
}

// ---------- apps: delete my account ----------
{
  const D1 = 'd1d1d1d1-0000-4000-8000-000000000001', D2 = 'd2d2d2d2-0000-4000-8000-000000000002', D3 = 'd3d3d3d3-0000-4000-8000-000000000003';
  U.D1 = D1;
  await c.query(`insert into auth.users (id,email) values ('${D1}','d1@x.au'),('${D2}','d2@x.au'),('${D3}','d3@x.au')`);
  await c.query(`update profiles set first_name='Dee', last_name='Lete', mobile='0433333333', dob='1990-01-01', street='1 Way', details_done=true where id in ('${D1}','${D2}','${D3}')`);
  const live = (await c.query(`select id from lots where status='live' order by id limit 1`)).rows[0].id;
  await c.query(`insert into watchlist (user_id, lot_id) values ('${D1}', ${live})`);
  await c.query(`insert into saved_searches (user_id, label, query) values ('${D1}', 'Utes', '{"cat":"utes"}')`);
  await as('service', `select register_push_device('${D1}', 'ExponentPushToken[dddddddddddddddd]', 'android', '1.0.0')`);
  r = await as('D1', `select delete_account('${D1}')`); ok('delete: members cannot call it directly (only through the checked API)', !!r.error);
  r = await as('A', `select account_deletion_blockers('${U.B}')`); ok('delete: members cannot look up another member', !!r.error);
  r = await as('service', `select delete_account('${D1}') r`);
  ok('delete: a member with nothing in progress is deleted', r.rows?.[0]?.r?.ok === true, JSON.stringify(r));
  r = await as('service', `select email, first_name, mobile, dob, street, suspended, deleted_at is not null d from profiles where id='${D1}'`);
  const pd = r.rows?.[0] || {};
  ok('delete: personal details removed', pd.email === null && pd.first_name === null && pd.mobile === null && pd.dob === null && pd.street === null && pd.suspended === true && pd.d === true, JSON.stringify(pd));
  r = await as('service', `select (select count(*) from watchlist where user_id='${D1}') + (select count(*) from saved_searches where user_id='${D1}') + (select count(*) from push_devices where user_id='${D1}') n`);
  ok('delete: watchlist, searches and devices removed', Number(r.rows?.[0]?.n) === 0);
  r = await as('service', `select delete_account('${D1}') r`); ok('delete: twice is refused politely', r.rows?.[0]?.r?.ok === false);
  await c.query(`insert into max_bids (lot_id, bidder_id, max_amount) values (${live}, '${D2}', 999999)`);
  r = await as('service', `select delete_account('${D2}') r`);
  ok('delete: blocked while bids are live', r.rows?.[0]?.r?.ok === false && JSON.stringify(r.rows[0].r.blockers).includes('bids'), JSON.stringify(r.rows?.[0]?.r));
  r = await as('service', `select first_name from profiles where id='${D2}'`); ok('delete: nothing removed when blocked', r.rows?.[0]?.first_name === 'Dee');
  await c.query(`update lots set seller_id='${D3}' where id=${live}`);
  r = await as('service', `select account_deletion_blockers('${D3}') b`); ok('delete: sellers with a live listing are blocked', JSON.stringify(r.rows?.[0]?.b).includes('for sale'), JSON.stringify(r.rows?.[0]?.b));
  await c.query(`update lots set seller_id=null where id=${live}`);
}

// ---------- listing videos: every video is approved before anyone sees it ----------
{
  const lot = 10660, path = `${U.A}/walkaround-1.mp4`;
  await c.query(`update lots set seller_id='${U.A}' where id=${lot}`);
  r = await as('B', `select request_lot_video(${lot}, '${U.B}/x.mp4', 'Walkaround', 1000, 'video/mp4')`); ok('video: only the seller can add one', r.error?.includes('Only the seller'), r.error);
  r = await as('anon', `select request_lot_video(${lot}, 'x/y.mp4', 'x', 1, 'video/mp4')`); ok('video: anon cannot request', !!r.error);
  r = await as('A', `select request_lot_video(${lot}, '${U.B}/x.mp4', 'Walkaround', 1000, 'video/mp4')`); ok("video: can't claim someone else's upload", r.error?.includes('Upload the video first'), r.error);
  r = await as('A', `select request_lot_video(${lot}, '${path}', 'Walkaround', 1000, 'application/pdf')`); ok('video: only video files', r.error?.includes('MP4'), r.error);
  r = await as('A', `select request_lot_video(${lot}, '${path}', 'Walkaround', 300000000, 'video/mp4')`); ok('video: size limit', r.error?.includes('250 MB'), r.error);
  r = await as('A', `select request_lot_video(${lot}, '${path}', 'Walkaround', 1000, 'video/mp4') id`); ok('video: seller requests a video', !!r.rows?.[0]?.id, r.error);
  const vid = r.rows?.[0]?.id;
  r = await as('anon', `select * from lot_videos_public(${lot})`); ok('video: pending videos are not public', r.rows?.length === 0);
  r = await as('B', `select * from lot_videos`); ok('video: others cannot see the request', r.rows?.length === 0);
  r = await as('A', `select status from lot_videos`); ok('video: seller sees it pending', r.rows?.length === 1 && r.rows[0].status === 'pending');
  r = await as('A', `update lot_videos set status='approved' where id='${vid}'`); ok('video: seller cannot approve their own', r.error || r.count === 0);
  r = await as('A', `select count(*)::int n from lot_videos where status='approved'`); ok('video: still pending after the attempt', r.rows?.[0]?.n === 0);
  await as('service', `update lot_videos set status='approved', public_path='${lot}/${vid}.mp4', reviewed_at=now() where id='${vid}'`);
  r = await as('anon', `select public_path, title from lot_videos_public(${lot})`); ok('video: approved video is public', r.rows?.length === 1 && r.rows[0].public_path === `${lot}/${vid}.mp4`, JSON.stringify(r));
  r = await as('A', `select request_lot_video(${lot}, '${U.A}/w2.mp4', 'Cold start', 1000, 'video/mp4')`); ok('video: one per listing', r.error?.includes('one video'), r.error);
  // 10 photos and videos in total: the video counts as one.
  await c.query(`delete from lot_photos where lot_id=${lot}`);
  for (let k = 0; k < 9; k++) await c.query(`insert into lot_photos (lot_id, path, sort) values (${lot}, '${lot}/p${k}.jpg', ${k})`);
  r = await as('ADM', `insert into lot_photos (lot_id, path, sort) values (${lot}, '${lot}/p9.jpg', 9)`); ok('media: a 10th photo is refused when there is a video', r.error?.includes('media_limit'), r.error);
  await as('service', `update lot_videos set status='removed' where lot_id=${lot}`);
  r = await as('ADM', `insert into lot_photos (lot_id, path, sort) values (${lot}, '${lot}/p9.jpg', 9)`); ok('media: up to 10 photos', !r.error, r.error);
  r = await as('ADM', `insert into lot_photos (lot_id, path, sort) values (${lot}, '${lot}/p10.jpg', 10)`); ok('media: no 11th', r.error?.includes('media_limit'), r.error);
  r = await as('A', `select request_lot_video(${lot}, '${U.A}/w3.mp4', 'Engine', 1000, 'video/mp4')`); ok('media: no video when there are already 10 photos', r.error?.includes('10 photos and videos'), r.error);
  await c.query(`delete from lot_photos where lot_id=${lot}`);
  r = await as('A', `insert into storage.objects (bucket_id, name) values ('video-uploads', '${U.A}/w5.mp4')`); ok('video: no direct uploads (only signed links from the server)', !!r.error);
  r = await as('A', `insert into storage.objects (bucket_id, name) values ('lot-videos', '${lot}/x.mp4')`); ok('video: nobody but the server writes public videos', !!r.error);
  r = await as('anon', `select name from storage.objects where bucket_id in ('lot-videos','video-uploads')`); ok('video: buckets cannot be listed', r.rows?.length === 0 || !!r.error);
  r = await as('A', `select request_lot_video(${lot}, '${path}', 'Again', 1000, 'video/mp4')`); ok('video: the same upload cannot be added twice', !!r.error, r.error);
  await c.query(`update lots set status='sold' where id=${lot}`);
  r = await as('A', `select request_lot_video(${lot}, '${U.A}/w6.mp4', 'Late', 1000, 'video/mp4')`); ok('video: not after the sale', r.error?.includes('while the vehicle is listed'), r.error);
  await c.query(`update lots set status='live', seller_id=null where id=${lot}`);
}

// ---------- bid history with blurred names; sellers see bids, not bidders ----------
{
  const lot = (await c.query(`select lot_id from bids group by lot_id having count(distinct bidder_id) > 1 order by lot_id limit 1`)).rows[0]?.lot_id;
  r = await as('anon', `select bidder_mask, bidder_tag from bid_history(${lot}, 50)`);
  const masks = (r.rows || []).map((x) => x.bidder_mask);
  const names = (await c.query(`select distinct p.first_name, p.last_name from bids b join profiles p on p.id = b.bidder_id where b.lot_id = ${lot}`)).rows;
  ok('history: every bid has a name-shaped mask', masks.length > 0 && masks.every((m) => /^[A-Z][a-z]{3,7} [A-Z][a-z]{4,8}$/.test(m)), JSON.stringify(masks));
  // a made-up name never uses a bidder's own first or last name ("Ashley" may happen to contain "Ash", which reveals nothing)
  ok('history: masks are never real names', !masks.some((m) => names.some((n) => m.split(' ').some((w) => w === n.first_name || w === n.last_name))), JSON.stringify({ masks, names }));
  ok('history: different bidders get different masks', new Set(masks).size > 1);
  r = await as('anon', `select count(*)::int n from bid_history(${lot}, 100000)`); ok('history: capped at 100 rows', r.rows?.[0]?.n <= 100);
  r = await as('anon', `select bidder_mask('${U.A}', ${lot})`); ok('history: masks cannot be computed by the public', !!r.error);
  r = await as('A', `select bidder_mask('${U.A}', ${lot})`); ok('history: nor by members', !!r.error);
  r = await as('anon', `select value from app_secrets`); ok('history: the mask key is private', r.rows?.length === 0 || !!r.error);
  r = await as('anon', `select bidder_tag from bid_history(${lot}, 50)`);
  ok('history: tags no longer carry a per-member suffix', (r.rows || []).every((x) => /^[A-Z]•••$/.test(x.bidder_tag)), JSON.stringify(r.rows?.slice(0, 3)));
  await c.query(`update lots set seller_id='${U.NEW}' where id=${lot}`);
  r = await as('NEW', `select * from seller_lot_bids(${lot})`); ok('seller bids: seller sees every bid with blurred names', r.rows?.length >= 2 && r.rows.every((x) => x.bidder_mask && !('bidder_id' in x)), JSON.stringify(r.rows?.[0]));
  r = await as('B', `select * from seller_lot_bids(${lot})`); ok('seller bids: other members see nothing', r.rows?.length === 0);
  r = await as('anon', `select * from seller_lot_bids(${lot})`); ok('seller bids: anon cannot call it', !!r.error);
  await c.query(`update lots set seller_id=null where id=${lot}`);
}

// ---------- consultants, partners, leads; no in-person inspections ----------
{
  r = await as('ADM', `insert into consultants (name, phone, email) values ('Casey Consultant', '0400111222', 'casey@x.au') returning id`); ok('consultants: admin adds one', !r.error, r.error);
  r = await as('ADM', `insert into consultants (name, is_default) values ('Second', true)`); ok('consultants: only one default (the sample one is already default)', !!r.error);
  r = await as('anon', `select name, phone from consultants`); ok('consultants: public can read active consultants', r.rows?.some((x) => x.name === 'Casey Consultant'));
  r = await as('A', `insert into consultants (name) values ('Me')`); ok('consultants: members cannot add', !!r.error);
  r = await as('ADM', `insert into partners (kind, slug, name, rate_from) values ('finance', 'bad-rate', 'Bad', 7.5)`); ok('partners: a finance rate needs a comparison rate', !!r.error);
  r = await as('ADM', `insert into partners (kind, slug, name, rate_from, comparison_rate) values ('finance', 'bad-basis', 'Bad', 7.5, 8.0)`); ok('partners: a comparison rate needs its example', !!r.error);
  await as('ADM', `insert into partners (kind, slug, name, licence, rate_from, comparison_rate, comparison_basis, active) values ('finance', 'lender-on', 'Lender On', 'ACL 1', 7.5, 8.1, '$30,000 secured loan over 5 years', true), ('finance', 'lender-off', 'Lender Off', 'ACL 2', 6.5, 7.0, '$30,000 secured loan over 5 years', false)`);
  r = await as('anon', `select slug from partners where kind='finance'`); ok('partners: public sees only active partners', r.rows?.length >= 1 && r.rows.every((x) => x.slug !== 'lender-off'), JSON.stringify(r.rows));
  const pid = (await c.query(`select id from partners where slug='lender-on'`)).rows[0].id;
  await as('ADM', `insert into partner_private (partner_id, lead_email) values ('${pid}', 'leads@lender.example')`);
  r = await as('anon', `select * from partner_private`); ok('partners: lead emails are private', r.rows?.length === 0);
  r = await as('A', `select * from partner_private`); ok('partners: members cannot read lead emails', r.rows?.length === 0);
  r = await as('anon', `insert into partner_leads (partner_id, kind, name, email, phone, consent_text) values ('${pid}', 'finance', 'x', 'x@x', '1', 'x')`); ok('leads: only the server creates leads', !!r.error);
  await as('service', `insert into partner_leads (partner_id, kind, user_id, name, email, phone, consent_text) values ('${pid}', 'finance', '${U.A}', 'Amy Ash', 'a@x.au', '0411111111', 'I agree'), ('${pid}', 'finance', '${U.B}', 'Bo', 'b@x.au', '0422', 'I agree')`);
  r = await as('A', `select name from partner_leads`); ok("leads: members can't read leads directly (they hold internal notes)", r.rows?.length === 0);
  r = await as('ADM', `select count(*)::int n from partner_leads`); ok('leads: admins see all', r.rows?.[0]?.n >= 2);
  await as('service', `insert into partner_clicks (partner_id, source) values ('${pid}', 'lot')`);
  r = await as('service', `select clicks, leads from partner_stats(now() - interval '1 day') where partner_id='${pid}'`); ok('partners: stats count clicks and leads', Number(r.rows?.[0]?.clicks) === 1 && Number(r.rows?.[0]?.leads) === 2, JSON.stringify(r.rows));
  r = await as('A', `select * from partner_stats(now())`); ok('partners: stats are server only', !!r.error);
  r = await as('A', `insert into inspections (lot_id, user_id, preferred_day, preferred_time) values (10432, '${U.A}', 'Mon', 'AM')`); ok('inspections: in-person bookings are switched off', !!r.error);
  const D4 = 'd4d4d4d4-0000-4000-8000-000000000004';
  await c.query(`insert into auth.users (id,email) values ('${D4}','d4@x.au')`);
  await as('service', `insert into partner_leads (partner_id, kind, user_id, name, email, phone, consent_text) values ('${pid}', 'insurance', '${D4}', 'Dee Four', 'd4@x.au', '0444', 'I agree')`);
  r = await as('service', `select delete_account('${D4}') r`); ok('leads: account deletion still works', r.rows?.[0]?.r?.ok === true, JSON.stringify(r));
  r = await as('service', `select name, email, status from partner_leads where user_id='${D4}'`); ok('leads: deleting an account clears its leads', r.rows?.[0]?.name === 'Deleted member' && r.rows[0].email === '' && r.rows[0].status === 'withdrawn', JSON.stringify(r.rows));
  r = await as('anon', `select key from settings where key='finance'`); ok('settings: finance settings are public', r.rows?.length === 1);
}

// ---------- unregistered sale: certificate of sale and how it's moved; registration search; lookups ----------
{
  const lot = 10662;
  r = await as('service', `select registration from lots where id=${lot}`); ok('seed: the boat is listed unregistered', r.rows?.[0]?.registration === 'unregistered');
  r = await as('service', `select create_invoice(${lot}, '${U.B}', 1000, 'auction') id`); const inv = r.rows?.[0]?.id; ok('unregistered: invoice created', !!inv, r.error);
  await as('service', `update invoices set status='paid', paid_at=now() where id='${inv}'`);
  r = await as('B', `select registration, status from ownership_transfers where invoice_id='${inv}'`); ok('unregistered: transfer step starts', r.rows?.[0]?.registration === 'unregistered' && r.rows[0].status === 'waiting', JSON.stringify(r));
  r = await as('service', `select body from outbox where dedupe_key like 'transfer-seller:${inv}%'`); ok('unregistered: the seller hears about the pickup, with nothing to lodge', (r.rows || []).every((x) => /pick it up/.test(x.body) && !/registration transfer/.test(x.body)), JSON.stringify(r.rows));
  r = await as('B', `select transfer_submit('${inv}', null, null, null, '{}')`); ok('unregistered: buyer says how it will be moved', r.error?.includes('transport_needed'), r.error);
  r = await as('B', `select transfer_submit('${inv}', null, 'carrier', null, '{}') s`); ok('unregistered: complete once the buyer confirms', r.rows?.[0]?.s === 'complete', r.error);
  // Migration 34: the exit plan is settled at the invoice, so the gate confirms it rather than deciding it.
  r = await as('service', `select planned, permit_ref from leaves_unregistered('${inv}')`);
  ok('exit plan: the depot sees what the buyer said', r.rows?.[0]?.planned === 'carrier' && r.rows[0].permit_ref === null, JSON.stringify(r.rows));
  await c.query(`update ownership_transfers set status='waiting' where invoice_id='${inv}'`);
  r = await as('B', `select transfer_submit('${inv}', null, 'permit', null, '{}', ' uvp-77421 ') s`); ok('exit plan: a permit choice is accepted', r.rows?.[0]?.s === 'complete', r.error);
  r = await as('service', `select planned, permit_ref from leaves_unregistered('${inv}')`);
  ok('exit plan: the permit number is kept, trimmed', r.rows?.[0]?.planned === 'permit' && r.rows[0].permit_ref === 'uvp-77421', JSON.stringify(r.rows));
  await c.query(`update ownership_transfers set status='waiting' where invoice_id='${inv}'`);
  r = await as('B', `select transfer_submit('${inv}', null, 'trailer', null, '{}', 'uvp-77421') s`); ok('exit plan: switching off a permit clears its number', r.rows?.[0]?.s === 'complete', r.error);
  r = await as('service', `select permit_ref from leaves_unregistered('${inv}')`); ok('exit plan: no stale permit left behind', r.rows?.[0]?.permit_ref === null, JSON.stringify(r.rows));
  const UJ = (await c.query(`select id from transport_jobs where invoice_id = '${inv}'`)).rows[0]?.id;
  await c.query(`update transport_jobs set status = 'at_depot', at_depot_at = now() where id = '${UJ}'`);
  r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${inv}', ${lot}, '${U.B}', 'Mon', 'Morning')`); ok('unregistered: collection can then be booked (once it is at the depot)', !r.error, r.error);
  r = await as('anon', `select count(*)::int n, bool_and(registration = 'registered') u from search_lots('{"rego":"registered"}'::jsonb, 50, 0)`); ok('search: registered filter', r.rows?.[0]?.n > 0 && r.rows[0].u === true, JSON.stringify(r));
  r = await as('anon', `select count(*)::int n from search_lots('{"rego":"nonsense"}'::jsonb, 50, 0)`); const all = (await as('anon', `select count(*)::int n from search_lots('{}'::jsonb, 50, 0)`)).rows?.[0]?.n;
  ok('search: unknown registration values are ignored', r.rows?.[0]?.n === all, JSON.stringify(r));
  await as('service', `insert into rego_lookups (plate, state, vin, provider, found, vehicle) values ('ABC123', 'QLD', 'JTDBR32E720000000', 'test', true, '{"make":"Toyota"}')`);
  r = await as('anon', `select * from rego_lookups`); ok("lookups: the public can't read lookups", r.rows?.length === 0 || !!r.error);
  r = await as('A', `select * from rego_lookups`); ok("lookups: members can't read lookups (full VINs)", r.rows?.length === 0 || !!r.error);
  r = await as('A', `select prune_rego_lookups()`); ok('lookups: only the server prunes them', !!r.error);
  r = await as('service', `insert into appraisals (state, name, mobile, registration) values ('QLD', 'Una', '0400000001', 'unregistered')`); ok('appraisal: unregistered vehicles need no plate', !r.error, r.error);
  // the signed sell form
  r = await as('service', `insert into appraisals (state, rego, name, mobile, registration, reserve_type, reserve_amount, details, disclosures, signed_name, signed_at, agreement_version)
    values ('QLD', 'SELL01', 'Sam Driver', '0400000002', 'registered', 'reserve', 32500, '{"condition":"good"}', '{"accident":"no"}', 'Sam Driver', now(), 'v') returning ref`);
  ok('sell form: a signed form with a reserve is saved', !r.error && /^AP-/.test(r.rows?.[0]?.ref || ''), r.error || JSON.stringify(r.rows));
  r = await as('service', `insert into appraisals (state, name, mobile, reserve_type) values ('QLD', 'X Y', '0400000003', 'reserve')`); ok('sell form: a reserve needs an amount', !!r.error);
  r = await as('service', `insert into appraisals (state, name, mobile, reserve_type) values ('QLD', 'X Y', '0400000003', 'maybe')`); ok('sell form: reserve or no reserve only', !!r.error);
  r = await as('service', `insert into appraisals (state, name, mobile, reserve_type, reserve_amount) values ('QLD', 'X Y', '0400000003', 'reserve', -5)`); ok('sell form: reserve must be positive', !!r.error);
  r = await as('service', `insert into appraisals (state, name, mobile, reserve_type) values ('QLD', 'X Y', '0400000003', 'none')`); ok('sell form: no reserve needs no amount', !r.error, r.error);
  r = await as('A', `select signed_ip from appraisals`); ok("sell form: members can't read signed forms", r.rows?.length === 0 || !!r.error);
  r = await c.query(`select file_size_limit, allowed_mime_types from storage.buckets where id = 'appraisal-photos'`);
  ok('sell form: photo bucket takes photos only, up to 12 MB', r.rows[0]?.file_size_limit === '12582912' && r.rows[0]?.allowed_mime_types?.includes('image/jpeg') && !r.rows[0].allowed_mime_types.includes('application/pdf'), JSON.stringify(r.rows));
  r = await c.query(`select column_name from information_schema.columns where table_name = 'seller_agreements' and column_name = 'signature_path'`); ok('sell form: agreements keep the drawn signature', r.rows.length === 1);
  r = await as('anon', `select * from transfer_completed('00000000-0000-0000-0000-000000000000')`); ok('transfer: internal step not callable', !!r.error);
}

// ---------- free lookup: our own plate memory and VIN patterns ----------
{
  r = await as('service', `select make, model, exact, source from vin_pattern('JTNBV58E09J000999')`); ok('vin: same first 8 and year character finds the model', r.rows?.[0]?.make === 'Toyota' && r.rows[0].model === 'Corolla' && r.rows[0].exact === true && r.rows[0].source === 'listing', JSON.stringify(r));
  r = await as('service', `select make, model, exact, year from vin_pattern('JTNBV58E0AJ000111')`); ok('vin: another year still finds the model (year left out)', r.rows?.[0]?.model === 'Corolla' && r.rows[0].exact === false && r.rows[0].year === null, JSON.stringify(r));
  r = await as('service', `insert into vin_patterns (prefix, source, make, model) values ('JTNBV58E9', 'nzta', 'Toyota', 'Corolla')`); ok('vin: only our own Australian listings can teach it', !!r.error, r.error);
  r = await as('service', `select count(*)::int n from vin_pattern('ZZZZZZZZZZZZZZZZZ')`); ok('vin: unknown VIN finds nothing', r.rows?.[0]?.n === 0);
  r = await as('service', `select count(*)::int n from vin_pattern('short')`); ok('vin: invalid VIN finds nothing', r.rows?.[0]?.n === 0);
  r = await as('service', `select make, model, vin from plate_memory('smpl32', 'qld')`); ok('plate: a plate we have listed is remembered', r.rows?.[0]?.make === 'Toyota' && r.rows[0].vin === 'JTNBV58E09J000432', JSON.stringify(r));
  r = await as('service', `select count(*)::int n from plate_memory('NOPE99', 'QLD')`); ok('plate: unknown plate finds nothing', r.rows?.[0]?.n === 0);
  r = await as('anon', `select * from vin_pattern('JTNBV58E09J000999')`); ok('vin: the public cannot query patterns', !!r.error);
  r = await as('A', `select * from plate_memory('SMPL32', 'QLD')`); ok('plate: members cannot query plate memory', !!r.error);
  r = await as('A', `select * from vin_patterns`); ok('vin: members cannot read patterns', r.rows?.length === 0 || !!r.error);
  await c.query(`insert into lots (id, status, title, make, model, vin) values (10997, 'draft', 'Draft ute', 'Toyota', 'HiLux', 'MR0FB22G400000997')`);
  r = await as('service', `select count(*)::int n from vin_pattern('MR0FB22G400000123')`); ok('vin: drafts do not teach', r.rows?.[0]?.n === 0);
  await c.query(`update lots set status = 'live' where id = 10997`);
  r = await as('service', `select make, model from vin_pattern('MR0FB22G400000123')`); ok('vin: publishing a listing teaches its VIN pattern', r.rows?.[0]?.model === 'HiLux', JSON.stringify(r));
  await c.query(`update lots set model = 'HiLux SR5' where id = 10997`);
  r = await as('service', `select string_agg(model, ',' order by model) m from vin_patterns where left(prefix, 8) = 'MR0FB22G'`); ok('vin: a corrected model is learned too', r.rows?.[0]?.m === 'HiLux,HiLux SR5', JSON.stringify(r));
}

// ---------- listing accuracy: corrections, removing bids ----------
{
  await c.query(`insert into lots (id, status, title, make, model, year, odometer, transmission, start_price, ends_at, registration, runs, verified, published_at)
    values (10960, 'live', 'Correction test ute', 'Ford', 'Ranger', 2018, 85000, 'Manual', 1000, now() + interval '2 hours', 'unregistered', 'drives', listing_check_keys(), now())`);
  await c.query(`insert into lot_private (lot_id) values (10960)`);
  r = await as('A', `select place_bid(10960, 2000) r`); ok('corrections: A bids', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r));
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.ADM}', 10960) on conflict do nothing`);
  r = await as('service', `select count(*)::int n from lot_corrections where lot_id = 10960`); ok('corrections: bidding is not a correction', r.rows?.[0]?.n === 0);
  r = await as('ADM', `update lots set odometer = 58000, transmission = 'Automatic' where id = 10960`); ok('corrections: staff correct the listing', !r.error, r.error);
  r = await as('anon', `select field, before, after from lot_corrections where lot_id = 10960 order by field`);
  ok('corrections: shown publicly with before and after', r.rows?.length === 2 && r.rows[0].before === '85,000 km' && r.rows[0].after === '58,000 km' && r.rows[1].after === 'Automatic', JSON.stringify(r.rows));
  r = await as('service', `select ends_at > now() + interval '23 hours' e, corrected_at is not null c from lots where id = 10960`); ok('corrections: at least 24 hours of bidding left', r.rows?.[0]?.e === true && r.rows[0].c === true, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and title like 'Correction to a vehicle you bid on%'`); ok('corrections: bidders are told', r.rows?.[0]?.n === 1);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.ADM}' and title like 'Correction to a vehicle you''re watching%'`); ok('corrections: watchers are told', r.rows?.[0]?.n === 1);
  r = await as('ADM', `update lots set disclosures = disclosures || '{"accident":"Yes: rear bar replaced"}' where id = 10960`);
  r = await as('anon', `select label, after from lot_corrections where lot_id = 10960 and field = 'disclosures.accident'`); ok('corrections: seller declarations are tracked', r.rows?.[0]?.after === 'Yes: rear bar replaced', JSON.stringify(r.rows));
  r = await as('A', `insert into lot_corrections (lot_id, field, label) values (10960, 'x', 'x')`); ok("corrections: members can't write them", !!r.error);

  r = await as('B', `select place_bid(10960, 3000) r`); ok('remove bids: B takes the lead', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r));
  r = await as('B', `select admin_remove_bidder(10960, '${U.B}', 'asked out')`); ok('remove bids: staff only', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_remove_bidder(10960, '${U.B}', '')`); ok('remove bids: needs a reason', r.error?.includes('reason_required'), r.error);
  r = await as('ADM', `select admin_remove_bidder(10960, '${U.B}', 'Bid before the odometer correction and asked out') r`); ok('remove bids: staff remove B', !r.error, r.error);
  r = await as('service', `select current_bid, leader_id, bid_count, (select count(*)::int from bids where lot_id = 10960 and bidder_id = '${U.B}') b, (select max(amount) from bids where lot_id = 10960) top from lots where id = 10960`);
  ok('remove bids: price worked out again without them', Number(r.rows?.[0]?.current_bid) === 1000 && r.rows[0].leader_id === U.A && r.rows[0].b === 0 && Number(r.rows[0].top) === 1000, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and title like 'You''re the highest bidder again%'`); ok('remove bids: the new leader is told', r.rows?.[0]?.n === 1);
  r = await as('B', `select place_bid(10960, 1500) r`); ok('remove bids: bidding carries on normally', r.rows?.[0]?.r?.status === 'outbid' && Number(r.rows[0].r.current_bid) === 1600, JSON.stringify(r));
}

// ---------- relisting and offers to the next bidder ----------
{
  await c.query(`insert into lots (id, status, title, make, model, start_price, ends_at, registration, runs, verified, ppsr_checked_at, vin, has_reserve)
    values (10961, 'live', 'Relist test car', 'Mazda', 'CX-5', 1000, now() + interval '1 day', 'unregistered', 'drives', listing_check_keys(), now(), 'JM0KF4W7A00000961', true)`);
  await c.query(`insert into lot_private (lot_id, reserve_price, seller_name) values (10961, 9000, 'Rae Seller')`);
  await c.query(`insert into lot_photos (lot_id, path, sort) values (10961, 'x/1.jpg', 0), (10961, 'x/2.jpg', 1)`);
  await as('A', `select place_bid(10961, 5000)`);
  await as('B', `select place_bid(10961, 4000)`);
  await c.query(`update lots set ends_at = now() - interval '1 second' where id = 10961`);
  await as('service', `select close_due_lots()`);
  // seller accepts the referred bid, then the buyer doesn't pay
  r = await as('ADM', `select admin_accept(10961, null) i`); const RINV = r.rows?.[0]?.i; ok('next bidder: sale made', !!RINV, r.error);
  await c.query(`update invoices set status = 'cancelled' where id = '${RINV}'`);
  await c.query(`update lots set status = 'passed' where id = 10961`);
  r = await as('A', `select admin_offer_next_bidder(10961)`); ok('next bidder: staff only', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_offer_next_bidder(10961)`); ok('next bidder: below the reserve needs the seller to agree', r.error?.includes('below_reserve'), r.error);
  r = await as('ADM', `select admin_offer_next_bidder(10961, 24, true) o`); const OFF = r.rows?.[0]?.o;
  ok('next bidder: offered to the next highest bidder at their highest bid', OFF && Number(OFF.amount) === 4000, JSON.stringify(r));
  r = await as('service', `select user_id from second_chance_offers where id = '${OFF?.id}'`); ok('next bidder: not the buyer who did not pay', r.rows?.[0]?.user_id === U.B);
  r = await as('ADM', `select admin_offer_next_bidder(10961, 24, true)`); ok('next bidder: one offer open at a time', r.error?.includes('offer_open'), r.error);
  r = await as('A', `select * from second_chance_offers`); ok("next bidder: others can't see the offer", r.rows?.length === 0);
  r = await as('A', `select respond_second_chance('${OFF?.id}', true)`); ok("next bidder: only they can answer", r.error?.includes('offer_not_found'), r.error);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.B}' and title like 'You can still buy%'`); ok('next bidder: they are told', r.rows?.[0]?.n === 1);
  r = await as('B', `select respond_second_chance('${OFF?.id}', true) i`); const SCI = r.rows?.[0]?.i; ok('next bidder: accepting makes the sale', !!SCI, r.error);
  r = await as('service', `select l.status, l.winner_id, l.sold_price, i.price from lots l join invoices i on i.lot_id = l.id and i.id = '${SCI}' where l.id = 10961`);
  ok('next bidder: invoice at their bid', r.rows?.[0]?.status === 'sold' && r.rows[0].winner_id === U.B && Number(r.rows[0].price) === 4000, JSON.stringify(r.rows));
  r = await as('B', `select respond_second_chance('${OFF?.id}', true)`); ok('next bidder: can only be answered once', r.error?.includes('offer_closed'), r.error);

  // relist a vehicle that didn't sell
  await c.query(`insert into lots (id, status, title, make, model, start_price, ends_at, registration, runs, verified, ppsr_checked_at, vin)
    values (10962, 'passed', 'Unsold boat', 'Quintrex', '420', 500, now() - interval '1 day', 'unregistered', 'untested', listing_check_keys(), now(), 'AUQXN42000000962')`);
  await c.query(`insert into lot_private (lot_id, seller_name) values (10962, 'Bo Seller')`);
  await c.query(`insert into lot_photos (lot_id, path, sort) values (10962, 'y/1.jpg', 0)`);
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.A}', 10962)`);
  r = await as('A', `select admin_relist(10962)`); ok('relist: staff only', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_relist(10961)`); ok('relist: not a sold vehicle', r.error?.includes('not_relistable'), r.error);
  r = await as('ADM', `select admin_relist(10962) id`); const NEWL = r.rows?.[0]?.id; ok('relist: copies to a new draft', !!NEWL, r.error);
  r = await as('service', `select status, relisted_from, title, ppsr_checked_at, verified, (select count(*)::int from lot_photos where lot_id = ${NEWL}) ph, (select seller_name from lot_private where lot_id = ${NEWL}) sn from lots where id = ${NEWL}`);
  ok('relist: draft with photos and seller details, PPSR and checks to redo', r.rows?.[0]?.status === 'draft' && Number(r.rows[0].relisted_from) === 10962 && r.rows[0].ph === 1 && r.rows[0].sn === 'Bo Seller' && r.rows[0].ppsr_checked_at === null && r.rows[0].verified.length === 0, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_relist(10962)`); ok('relist: only once', r.error?.includes('already_relisted'), r.error);
  await c.query(`update lots set status = 'live', ends_at = now() + interval '3 days' where id = ${NEWL}`);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and title = 'Back for auction: Unsold boat'`); ok('relist: past watchers told when it is back', r.rows?.[0]?.n === 1);
}

// ---------- fleet sales, search filters, seller type ----------
{
  r = await as('A', `insert into sales (slug, title) values ('my-sale', 'My sale')`); ok("sales: members can't create sales", !!r.error);
  r = await as('ADM', `insert into sales (slug, title, seller_label, published) values ('council-fleet', 'Ex-council fleet', 'Local council', false) returning id`); const SID = r.rows?.[0]?.id; ok('sales: staff create a sale', !!SID, r.error);
  r = await as('anon', `select * from sales`); ok('sales: hidden until published', r.rows?.length === 0);
  await c.query(`insert into lots (id, status, title, sale_id, start_price, ends_at, runs, registration) values
    (10963, 'live', 'Fleet ute 1', ${SID}, 1000, now() + interval '3 days', 'drives', 'registered'),
    (10964, 'draft', 'Fleet ute 2', ${SID}, 1000, now() + interval '3 days', 'starts', 'unregistered'),
    (10965, 'draft', 'Fleet ute 3', ${SID}, 1000, now() + interval '3 days', 'no_start', 'unregistered')`);
  await as('ADM', `update sales set published = true where id = ${SID}`);
  r = await as('anon', `select title from sales`); ok('sales: shown once published', r.rows?.length === 1);
  r = await as('anon', `select sale_stats(${SID}) s`); ok('sales: stats count live vehicles', r.rows?.[0]?.s?.live === 1, JSON.stringify(r.rows));
  r = await as('anon', `select count(*)::int n from search_lots('{"sale":"${SID}"}'::jsonb, 50, 0)`); ok('search: sale filter', r.rows?.[0]?.n === 1, JSON.stringify(r));
  r = await as('A', `select admin_stagger_sale(${SID}, now() + interval '2 days', 3)`); ok('sales: staff only stagger end times', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_stagger_sale(${SID}, now() + interval '2 days', 3) n`); ok('sales: end times staggered', r.rows?.[0]?.n === 3, r.error);
  r = await as('service', `select extract(epoch from (max(ends_at) - min(ends_at)))::int s from lots where sale_id = ${SID}`); ok('sales: one closes every 3 minutes', r.rows?.[0]?.s === 360, JSON.stringify(r.rows));
  r = await as('anon', `select count(*)::int n, bool_and(runs = 'drives') d from search_lots('{"runs":"drives"}'::jsonb, 50, 0)`); ok('search: starts-and-drives filter', r.rows?.[0]?.n > 0 && r.rows[0].d === true, JSON.stringify(r));
  await c.query(`update lots set status = 'draft' where id = 10963`);
  await c.query(`update lots set disclosures = '{"business":"yes"}' where id = 10964`);
  r = await as('service', `select seller_type from lots where id = 10964`); ok('seller type: business when the seller says so', r.rows?.[0]?.seller_type === 'business');
  await c.query(`update lots set disclosures = '{"business":"no"}', gst_status = 'inc' where id = 10965`);
  r = await as('service', `select seller_type from lots where id = 10965`); ok('seller type: GST-registered sellers are business sellers', r.rows?.[0]?.seller_type === 'business');
  r = await as('anon', `select count(*)::int n, bool_and(seller_type = 'private') p from search_lots('{"seller":"private"}'::jsonb, 50, 0)`); ok('search: private seller filter uses seller type', r.rows?.[0]?.p === true, JSON.stringify(r));
}

// ---------- price ranges, notes, partners, audits, newsletter ----------
{
  await c.query(`insert into lots (id, status, title, make, model, year, sold_price, ends_at) values
    (10970, 'sold', 'Sold 1', 'Isuzu', 'D-Max', 2019, 20000, now() - interval '10 days'),
    (10971, 'sold', 'Sold 2', 'Isuzu', 'D-Max', 2020, 24000, now() - interval '20 days')`);
  r = await as('anon', `select price_estimate('isuzu', 'd-max', 2019) e`); ok('estimate: needs at least 3 sales', r.rows?.[0]?.e?.count === 2 && r.rows[0].e.mid === undefined, JSON.stringify(r.rows));
  await c.query(`insert into lots (id, status, title, make, model, year, sold_price, ends_at) values (10972, 'sold', 'Sold 3', 'Isuzu', 'D-Max', 2021, 28000, now() - interval '30 days')`);
  r = await as('anon', `select price_estimate('Isuzu', 'D-Max', 2020) e`); ok('estimate: range from our own sales', r.rows?.[0]?.e?.count === 3 && Number(r.rows[0].e.mid) === 24000 && Number(r.rows[0].e.low) <= Number(r.rows[0].e.high), JSON.stringify(r.rows));

  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.B}', 10432) on conflict do nothing`);
  r = await as('A', `update watchlist set note = 'Check the tow bar' where lot_id = 10962 returning note`); ok('notes: members add a note to a watched vehicle', r.rows?.[0]?.note === 'Check the tow bar', r.error);
  r = await as('A', `update watchlist set note = 'mine now' where user_id = '${U.B}'`); ok("notes: can't touch someone else's", r.count === 0);

  r = await as('ADM', `insert into partners (kind, slug, name) values ('transport', 'test-carrier', 'Test Carrier'), ('warranty', 'test-warranty', 'Test Warranty')`); ok('partners: transport and warranty partners', !r.error, r.error);
  r = await as('ADM', `insert into partners (kind, slug, name) values ('bogus', 'bogus-kind', 'Bogus')`); ok('partners: unknown kinds refused', !!r.error);

  r = await as('A', `insert into listing_audits (lot_id, ok) values (10432, true)`); ok("audits: members can't record audits", !!r.error);
  r = await as('ADM', `insert into listing_audits (lot_id, checks, ok, note) values (10432, '{"odometer":true}', true, 'Matches') returning id`); ok('audits: staff record audits', !r.error, r.error);
  r = await as('A', `select * from listing_audits`); ok("audits: members can't read them", r.rows?.length === 0);

  await c.query(`update profiles set notify = notify || '{"marketing":{"sms":false,"email":true}}' where id = '${U.A}'`);
  r = await as('A', `select queue_newsletter('News', 'Body', '/auctions', 'nl:test')`); ok('newsletter: only the server sends it', !!r.error);
  r = await as('service', `select queue_newsletter('This week at Super Trucker', 'New vehicles', '/auctions', 'nl:test') n`); ok('newsletter: only to members who opted in', r.rows?.[0]?.n === 1, JSON.stringify(r));
  r = await as('service', `select queue_newsletter('This week at Super Trucker', 'New vehicles', '/auctions', 'nl:test') n`); ok('newsletter: never sent twice', r.rows?.[0]?.n === 0);
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'nl:test:%' and user_id = '${U.B}'`); ok('newsletter: nothing for members who did not opt in', r.rows?.[0]?.n === 0);
}

// ---------- terms of sale (version 10 October 2026): fees locked, failed charges, late bids, reserve, corrections ----------
{
  await c.query(`insert into lots (id, status, title, start_price, ends_at, runs, registration) values
    (10980, 'live', 'Fee lock ute', 1000, now() + interval '3 days', 'drives', 'unregistered')`);
  r = await as('service', `select (fees->>'premium_rate')::numeric p from lots where id = 10980`); ok('fees: locked when a vehicle goes live', r.rows?.[0]?.p != null, JSON.stringify(r.rows));
  const before = (await as('service', `select (lot_price_breakdown(10980, 10000)->>'total')::numeric t`)).rows?.[0]?.t;
  await c.query(`update settings set value = value || '{"premium_rate": 0.02}' where key = 'fees'`);
  r = await as('service', `select (lot_price_breakdown(10980, 10000)->>'total')::numeric t, (price_breakdown(10000)->>'total')::numeric n`);
  ok('fees: a fee change never applies to a vehicle already live', Number(r.rows?.[0]?.t) === Number(before) && Number(r.rows[0].n) > Number(before), JSON.stringify(r.rows));
  r = await as('service', `select create_invoice(10980, '${U.B}', 10000, 'auction') id`); const FI = r.rows?.[0]?.id;
  r = await as('service', `select total from invoices where id = '${FI}'`); ok('fees: the invoice uses the fees locked on the vehicle', Number(r.rows?.[0]?.total) === Number(before), JSON.stringify(r.rows));
  r = await as('service', `select terms_version from invoices where id = '${FI}'`); ok('terms: each invoice records the terms version the buyer accepted', r.rows?.[0]?.terms_version === '2026-12-02', JSON.stringify(r.rows));
  await c.query(`insert into lots (id, status, title, start_price, ends_at) values (10981, 'live', 'New fees ute', 1000, now() + interval '3 days')`);
  r = await as('service', `select (fees->>'premium_rate')::numeric p from lots where id = 10981`); ok('fees: vehicles listed after the change get the new fees', Number(r.rows?.[0]?.p) === 0.02);
  await c.query(`update settings set value = value || '{"premium_rate": 0.015}' where key = 'fees'`);
  await c.query(`update lots set status = 'draft' where id = 10981`);
  r = await as('service', `select fees from lots where id = 10981`); ok('fees: a draft (or relisted copy) starts from current fees again', r.rows?.[0]?.fees === null);

  await as('service', `update invoices set status = 'payment_failed' where id = '${FI}'`);
  r = await as('service', `select failed_at is not null f from invoices where id = '${FI}'`); ok('payments: the time a card charge failed is recorded', r.rows?.[0]?.f === true);

  // a leader raising their maximum to meet the reserve in the closing minutes extends bidding
  await c.query(`insert into lots (id, status, title, start_price, ends_at, has_reserve) values (10982, 'live', 'Late reserve ute', 1000, now() + interval '2 minutes', true)`);
  await c.query(`insert into lot_private (lot_id, reserve_price) values (10982, 5000)`);
  r = await as('A', `select place_bid(10982, 2000) r`); ok('late bids: first bid placed', r.rows?.[0]?.r?.status === 'leading', r.error);
  await c.query(`update lots set ends_at = now() + interval '2 minutes' where id = 10982`);
  r = await as('A', `select place_bid(10982, 6000) r`);
  r = await as('service', `select current_bid, ends_at > now() + interval '9 minutes' x from lots where id = 10982`);
  ok('late bids: a jump to the reserve extends the auction too', Number(r.rows?.[0]?.current_bid) === 5000 && r.rows[0].x === true, JSON.stringify(r.rows));

  r = await as('ADM', `update lot_private set reserve_price = 7000 where lot_id = 10982`); ok("reserve: can't be raised once there are bids", r.error?.includes('reserve_locked'), r.error);
  r = await as('ADM', `update lot_private set reserve_price = 4500 where lot_id = 10982 returning reserve_price`); ok('reserve: can be lowered', Number(r.rows?.[0]?.reserve_price) === 4500, r.error);
  r = await as('ADM', `update lot_private set reserve_price = null where lot_id = 10982 returning lot_id`); ok('reserve: can be removed', r.rows?.length === 1, r.error);
  r = await as('ADM', `update lot_private set reserve_price = 9000 where lot_id = 10982`); ok("reserve: can't be added back once there are bids", r.error?.includes('reserve_locked'), r.error);

  r = await as('ADM', `update lots set title = 'Late reserve ute (dual cab)' where id = 10982`);
  r = await as('service', `select count(*)::int n from lot_corrections where lot_id = 10982 and field = 'title'`); ok('corrections: a title change is a correction', r.rows?.[0]?.n === 1, r.error);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and title = 'Correction to a vehicle you bid on: Late reserve ute (dual cab)'`); ok('corrections: bidders told', r.rows?.[0]?.n === 1, JSON.stringify(r));

  r = await as('ADM', `insert into lot_flaws (lot_id, title, note) values (10982, 'Dent', 'Rear door') returning id`); const FL = r.rows?.[0]?.id; ok('flaws: staff add a flaw to a live listing', !!FL, r.error);
  await as('ADM', `update lot_flaws set note = 'Rear left door, 5 cm' where id = '${FL}'`);
  r = await as('service', `select announce_flaw_changes(interval '1 hour') n`); ok('flaws: nothing announced while staff are still editing', r.rows?.[0]?.n === 0, r.error);
  r = await as('service', `select announce_flaw_changes(interval '0 seconds') n`); ok('flaws: announced once editing stops', r.rows?.[0]?.n === 1, r.error);
  r = await as('service', `select before, after from lot_corrections where lot_id = 10982 and field = 'flaws'`);
  ok('flaws: one correction showing before and after', r.rows?.length === 1 && r.rows[0].before === 'none listed' && r.rows[0].after === 'Dent: Rear left door, 5 cm', JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and body like '%Damage and flaws: Dent%'`); ok('flaws: bidders told', r.rows?.[0]?.n === 1, JSON.stringify(r));
  r = await as('service', `select ends_at > now() + interval '23 hours' x from lots where id = 10982`); ok('flaws: at least 24 hours of bidding left', r.rows?.[0]?.x === true);
  r = await as('service', `select announce_flaw_changes(interval '0 seconds') n`); ok('flaws: announced only once', r.rows?.[0]?.n === 0);
}

// ---------- the information machine: traffic, the metric store, insights and SEO tables ----------
{
  await c.query(`insert into web_events (kind, path, page, lot_id, visitor, source, device, region, query, results) values
    ('view', '/', 'home', null, 'v1', 'google', 'mobile', 'QLD', null, null),
    ('view', '/lot/10432', 'lot', 10432, 'v1', 'google', 'mobile', 'QLD', null, null),
    ('view', '/lot/10432', 'lot', 10432, 'v2', 'direct', 'desktop', 'NSW', null, null),
    ('search', '/auctions', 'auctions', null, 'v2', 'direct', 'desktop', 'NSW', 'Toyota LandCruiser 79', 0),
    ('search', '/auctions', 'auctions', null, 'v1', 'google', 'mobile', 'QLD', 'Toyota LandCruiser 79', 0),
    ('search', '/auctions', 'auctions', null, 'v1', 'google', 'mobile', 'QLD', 'Utes in QLD', 14),
    ('search', '/auctions', 'auctions', null, 'v1', 'google', 'mobile', 'QLD', 'my name is joe bloggs', 0),
    ('view', '/', 'home', null, 'v9', 'spamtag', 'desktop', null, null, null)`);
  await c.query(`insert into web_events (at, kind, path, page, visitor, source, device) values (now() - interval '100 days', 'view', '/', 'home', 'old', 'direct', 'desktop')`);
  r = await as('service', `select compute_daily_metrics((now() at time zone 'Australia/Brisbane')::date) n`); ok('metrics: computed for today', r.rows?.[0]?.n > 20, r.error);
  const m = async (metric, dim = '') => Number((await as('service', `select value from metric_values where day = (now() at time zone 'Australia/Brisbane')::date and metric = '${metric}' and dim = '${dim}'`)).rows?.[0]?.value ?? -1);
  ok('metrics: page views', await m('views') === 4);
  ok('metrics: visitors are distinct people', await m('visitors') === 3);
  ok('metrics: rare unknown sources folded into "other"', await m('visitors', 'src:other') === 1 && await m('visitors', 'src:spamtag') === -1);
  ok('metrics: visitors by source', await m('visitors', 'src:google') === 1 && await m('views', 'src:google') === 2);
  ok('metrics: by device and state', await m('visitors', 'dev:mobile') === 1 && await m('visitors', 'region:NSW') === 1);
  ok('metrics: vehicle page views', await m('lot_views') === 2);
  ok('metrics: searches and searches with no results', await m('searches') === 4 && await m('searches_zero') === 3);
  ok('metrics: what was searched by 2+ people (lower case)', await m('search_terms_zero', 'q:toyota landcruiser 79') === 2 && await m('search_terms', 'q:toyota landcruiser 79') === 2);
  ok('metrics: a search only one person made is never kept', await m('search_terms', 'q:utes in qld') === -1 && await m('search_terms_zero', 'q:my name is joe bloggs') === -1);
  r = await as('service', `select coalesce(sum(price), 0) g, count(*)::int n from invoices where status <> 'cancelled' and (created_at at time zone 'Australia/Brisbane')::date = (now() at time zone 'Australia/Brisbane')::date`);
  ok('metrics: sales and vehicle sales match the invoices', await m('sales') === r.rows[0].n && await m('gmv') === Number(r.rows[0].g), JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from lots where status = 'live'`);
  ok('metrics: live now (a stock level)', await m('live_lots') === r.rows[0].n);
  r = await as('service', `select coalesce(sum(premium), 0) + coalesce(sum(round(admin_fee / 1.1, 2)), 0) v from invoices where status <> 'cancelled' and (created_at at time zone 'Australia/Brisbane')::date = (now() at time zone 'Australia/Brisbane')::date`);
  ok('metrics: revenue includes premium and admin fees ex GST', await m('revenue') >= Number(r.rows[0].v), `${await m('revenue')} vs ${r.rows[0].v}`);
  r = await as('service', `select total, latest from metrics_range((now() at time zone 'Australia/Brisbane')::date - 6, (now() at time zone 'Australia/Brisbane')::date, 'views') where dim = ''`);
  ok('metrics: totals over a range', Number(r.rows?.[0]?.total) === 4, JSON.stringify(r));
  r = await as('service', `select metrics_totals((now() at time zone 'Australia/Brisbane')::date - 6, (now() at time zone 'Australia/Brisbane')::date) t`);
  ok('metrics: all totals as one value (no API row limit), search terms left out', Number(r.rows?.[0]?.t?.sum?.views) === 4 && Number(r.rows[0].t.sum['visitors|src:google']) === 1 && !Object.keys(r.rows[0].t.sum).some((k) => k.startsWith('search_terms')), JSON.stringify(r).slice(0, 300));
  r = await as('service', `select search_terms_top((now() at time zone 'Australia/Brisbane')::date - 6, (now() at time zone 'Australia/Brisbane')::date, 'search_terms_zero', 5) t`);
  ok('metrics: top searches that found nothing', JSON.stringify(r.rows?.[0]?.t) === JSON.stringify([['toyota landcruiser 79', 2]]), JSON.stringify(r.rows));
  r = await as('service', `select metrics_series((now() at time zone 'Australia/Brisbane')::date - 6, (now() at time zone 'Australia/Brisbane')::date, array['views','visitors'], '') s`);
  ok('metrics: daily series for charts', Object.values(r.rows?.[0]?.s?.views || {}).map(Number).includes(4), JSON.stringify(r.rows));
  r = await as('service', `select refresh_metrics(2) n`); ok('metrics: refresh the last few days', r.rows?.[0]?.n > 20, r.error);
  ok('metrics: recomputing replaces, never doubles', await m('views') === 4);
  r = await as('service', `select compute_daily_metrics((now() at time zone 'Australia/Brisbane')::date, false) n`);
  ok('metrics: recomputing without traffic keeps the traffic numbers', await m('views') === 4 && await m('visitors', 'src:google') === 1);
  r = await as('service', `select count(*)::int n from profiles where created_at >= ((now() at time zone 'Australia/Brisbane')::date)::timestamp at time zone 'Australia/Brisbane' and id_verified_at is not null`);
  ok('metrics: of today\'s new members, how many verified', await m('signups_verified') === r.rows[0].n, JSON.stringify(r.rows));

  for (const who of ['anon', 'A', 'ADM']) {
    r = await as(who, `select count(*)::int n from web_events`); ok(`privacy: ${who} can't read raw traffic`, !!r.error || r.rows?.[0]?.n === 0);
    r = await as(who, `select count(*)::int n from metric_values`); ok(`privacy: ${who} can't read the metric store directly`, !!r.error || r.rows?.[0]?.n === 0);
  }
  r = await as('A', `select compute_daily_metrics(current_date)`); ok("privacy: members can't run the metrics", !!r.error);
  r = await as('A', `select * from reserve_gap(30)`); ok("privacy: reserves stay private (members can't ask)", !!r.error);
  r = await as('A', `insert into web_events (kind, visitor) values ('view', 'x')`); ok("privacy: members can't write traffic rows", !!r.error);
  r = await as('A', `select * from insights`); ok("privacy: members can't read insights", !!r.error || r.rows?.length === 0);
  r = await as('A', `select * from seo_issues`); ok("privacy: members can't read SEO findings", !!r.error || r.rows?.length === 0);

  r = await as('service', `select prune_web_events(90) n`); ok('traffic: rows older than 90 days deleted', r.rows?.[0]?.n === 1);
  r = await as('service', `select count(*)::int n from web_events`); ok('traffic: recent rows kept', r.rows?.[0]?.n === 8);

  await c.query(`update profiles set id_status = 'pending', id_verified_at = null where id = '${U.NEW}'`);
  await c.query(`update profiles set id_status = 'verified' where id = '${U.NEW}'`);
  r = await as('service', `select id_verified_at is not null v from profiles where id = '${U.NEW}'`); ok('funnel: the time an ID is verified is recorded', r.rows?.[0]?.v === true);
  r = await as('NEW', `update profiles set id_verified_at = now() - interval '1 year' where id = '${U.NEW}' returning id_verified_at > now() - interval '1 day' fresh`); ok("funnel: members can't change it", r.rows?.[0]?.fresh === true || !!r.error, JSON.stringify(r));
  r = await as('service', `select count(*)::int n from invoices where status = 'cancelled' and cancelled_at is null`); ok('payments: every cancelled sale has a cancelled time', r.rows?.[0]?.n === 0);
  r = await as('service', `select push_wanted('{}'::jsonb, 'insights') a, push_wanted('{"insights":{"push":true}}'::jsonb, 'insights') b, push_wanted('{}'::jsonb, 'won') w`);
  ok('briefings: email only unless push is turned on', r.rows?.[0]?.a === false && r.rows[0].b === true && r.rows[0].w === true);
  r = await as('service', `select value from settings where key = 'insights'`); ok('briefings: weekly on by default', r.rows?.[0]?.value?.weekly === true && r.rows[0].value.daily === false);

  await c.query(`insert into seo_search_daily (day, query, page, clicks, impressions, position) values
    (current_date - 3, 'ute auction brisbane', '/for-sale/utes/qld', 2, 300, 7.2), (current_date - 2, 'ute auction brisbane', '/for-sale/utes/qld', 1, 200, 6.8),
    (current_date - 2, 'super trucker', '/', 40, 60, 1.0)`);
  r = await as('service', `select * from seo_opportunities(28, 10)`);
  ok('seo: searches we could win (page 1-2, not the top)', r.rows?.length === 1 && r.rows[0].query === 'ute auction brisbane' && Number(r.rows[0].impressions) === 500 && Number(r.rows[0].position) === 7.0, JSON.stringify(r.rows));
  r = await as('service', `select * from seo_top(28, 'query', 5)`); ok('seo: top searches by clicks', r.rows?.[0]?.key === 'super trucker', JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from seo_lot_audit(100)`); const liveN = (await as('service', `select count(*)::int n from lots where status = 'live'`)).rows[0].n;
  ok('seo: the audit sees every live listing', r.rows?.[0]?.n === liveN, JSON.stringify(r));
  r = await as('service', `select count(*)::int n from seo_changed_lots(now() - interval '1 hour', 100)`); ok('seo: recently changed listings for the search engine ping', r.rows?.[0]?.n > 0);
  await c.query(`update lots set seo_changed_at = now() - interval '2 hours' where id = 10982`);
  r = await as('B', `select place_bid(10982, 9000) r`);
  r = await as('service', `select count(*)::int n from seo_changed_lots(now() - interval '1 hour', 100) where id = 10982`); ok("seo: a bid alone doesn't re-send the page to search engines", r.rows?.[0]?.n === 0, JSON.stringify(r));
  await as('ADM', `update lots set title = 'Late reserve ute (dual cab, towbar)' where id = 10982`);
  r = await as('service', `select count(*)::int n from seo_changed_lots(now() - interval '1 hour', 100) where id = 10982`); ok('seo: an edit does', r.rows?.[0]?.n === 1);
  await c.query(`insert into lots (id, status, title, start_price, ends_at, bid_count, current_bid, has_reserve, category) values (10990, 'passed', 'Gap ute', 1000, now() - interval '1 day', 3, 40000, true, 'utes')`);
  await c.query(`insert into lot_private (lot_id, reserve_price) values (10990, 50000)`);
  r = await as('service', `select avg_gap from reserve_gap(30) where category = 'utes'`); ok('insights: reserve gap measured against the final bid (50k reserve, 40k bid = 25%)', Number(r.rows?.[0]?.avg_gap) === 0.25, JSON.stringify(r.rows));
  r = await as('service', `select * from lot_recent_views(array[10432]::bigint[], 7)`); ok('insights: recent views per vehicle', Number(r.rows?.[0]?.views) === 2, JSON.stringify(r.rows));
}

// ---------- site health: errors, checks, the clock's heartbeat, alerts and Claude Code fixes ----------
{
  // nobody but the server can touch any of it
  for (const t of ['app_errors', 'app_error_hours', 'health_checks', 'health_events', 'health_marks', 'clock_runs', 'fix_requests']) {
    r = await as('anon', `select * from ${t}`); ok(`health: anon can't read ${t}`, r.rows?.length === 0 || !!r.error, JSON.stringify(r));
    r = await as('A', `select * from ${t}`); ok(`health: members can't read ${t}`, r.rows?.length === 0 || !!r.error);
  }
  for (const f of [`record_error('x','web','E','m',null,null,null,null,'{}',1)`, 'health_snapshot()', `save_health('[]')`, 'prune_health()', 'retry_failed_messages(24)', 'db_activity()', `queue_health_alert('t','b','/','d',true)`, 'error_hours(48, null)']) {
    r = await as('anon', `select ${f}`); ok(`health: anon can't run ${f.split('(')[0]}`, !!r.error);
    r = await as('ADM', `select ${f}`); ok(`health: even admins can't run ${f.split('(')[0]} directly (server only)`, !!r.error);
  }
  // errors are grouped and counted, with hourly buckets
  r = await as('service', `select record_error('web:abc','web','TypeError','x is undefined','at a','/lot/1','/lot/:id','abc1234','{"browser":"Safari"}',1) j`);
  const e1 = r.rows?.[0]?.j; ok('errors: first report is new', e1?.new === true && e1?.reopened === false, JSON.stringify(r));
  r = await as('service', `select record_error('web:abc','web','TypeError','x is undefined','at a','/lot/2','/lot/:id','def5678','{}',4) j`);
  ok('errors: same fingerprint counted', r.rows?.[0]?.j?.new === false && r.rows?.[0]?.j?.id === e1.id);
  r = await c.query(`select count, release, first_release, path from app_errors where id = $1`, [e1.id]);
  ok('errors: count, latest and first release', Number(r.rows[0].count) === 5 && r.rows[0].release === 'def5678' && r.rows[0].first_release === 'abc1234' && r.rows[0].path === '/lot/2', JSON.stringify(r.rows));
  r = await c.query(`select sum(n)::int n from app_error_hours where error_id = $1`, [e1.id]); ok('errors: hourly buckets', r.rows[0].n === 5);
  r = await as('service', `select error_hours(48, null) j`); ok('errors: hourly totals for the chart', Object.values(r.rows?.[0]?.j || {}).reduce((a, b) => a + b, 0) >= 5, JSON.stringify(r.rows));
  // a fixed error that comes back reopens itself
  await c.query(`update app_errors set status = 'fixed', status_at = now() where id = $1`, [e1.id]);
  r = await as('service', `select record_error('web:abc','web','TypeError','x is undefined',null,null,'/lot/:id',null,'{}',1) j`);
  ok('errors: fixed error that comes back reopens', r.rows?.[0]?.j?.reopened === true);
  r = await c.query(`select status, regressed, stack from app_errors where id = $1`, [e1.id]); ok('errors: marked as came back, stack kept', r.rows[0].status === 'open' && r.rows[0].regressed === true && r.rows[0].stack === 'at a');
  // ignored stays ignored
  await c.query(`update app_errors set status = 'ignored' where id = $1`, [e1.id]);
  await as('service', `select record_error('web:abc','web','TypeError','x is undefined',null,null,'/lot/:id',null,'{}',1)`);
  r = await c.query(`select status from app_errors where id = $1`, [e1.id]); ok('errors: ignored errors stay ignored', r.rows[0].status === 'ignored');
  r = await as('service', `select record_error('x','nowhere','E','m',null,null,null,null,'{}',1)`); ok('errors: unknown source refused', !!r.error);
  // browser reports can't flood the table with new kinds of error
  await c.query(`insert into app_errors (fingerprint, source, message, first_seen) select 'flood:' || g, 'web', 'f', now() from generate_series(1, 300) g`);
  r = await as('service', `select record_error('web:one-too-many','web','E','another new one',null,null,null,null,'{}',1) j`);
  r = await c.query(`select fingerprint, message from app_errors where id = $1`, [r.rows?.[0]?.j?.id]);
  ok('errors: past 300 new kinds an hour, the rest are counted together', r.rows[0]?.fingerprint === 'overflow:web' && /Too many different errors/.test(r.rows[0]?.message), JSON.stringify(r.rows));
  r = await as('service', `select record_error('server:new','server','E','server errors are always kept',null,null,null,null,'{}',1) j`);
  r = await c.query(`select fingerprint from app_errors where id = $1`, [r.rows?.[0]?.j?.id]); ok('errors: server errors are never lumped together', r.rows[0]?.fingerprint === 'server:new');
  await c.query(`delete from app_errors where fingerprint like 'flood:%'`);

  // the snapshot the checks read
  await c.query(`insert into clock_runs (job, started_at, ms, ok, failed) values ('process', now() - interval '90 seconds', 2100, true, '{}'), ('process', now() - interval '30 seconds', 1900, false, '{"charge winners"}'), ('process', now() - interval '20 minutes', null, true, '{}'), ('send', now() - interval '40 seconds', 900, true, '{}')`);
  r = await as('service', `select health_snapshot() j`); const snap = r.rows?.[0]?.j;
  ok('snapshot: runs', !!snap && !r.error, r.error);
  ok('snapshot: latest clock run per job', snap?.clock?.process?.failed?.[0] === 'charge winners' && snap?.clock?.send?.ms === 900, JSON.stringify(snap?.clock));
  ok('snapshot: unfinished runs counted', snap?.clock_unfinished === 1);
  ok('snapshot: failed runs this hour', snap?.clock_failed_hour === 1);
  ok('snapshot: every table has row-level security', Array.isArray(snap?.no_rls) && snap.no_rls.length === 0, JSON.stringify(snap?.no_rls));
  ok('snapshot: no open views', Array.isArray(snap?.open_views) && snap.open_views.length === 0);
  ok('snapshot: database size and connections', Number(snap?.db_bytes) > 0 && Number(snap?.db_max_connections) > 0);
  ok('snapshot: error counts', Number(snap?.errors_recent) >= 1 && snap?.errors_by_source?.server >= 1, JSON.stringify([snap?.errors_recent, snap?.errors_by_source]));
  ok('snapshot: settings', snap?.settings?.db_limit_gb === 8);
  await c.query(`create table public.oops_no_rls (id int)`);
  r = await as('service', `select health_snapshot() j`); ok('snapshot: a table without row-level security is spotted', r.rows?.[0]?.j?.no_rls?.includes('oops_no_rls'));
  await c.query(`drop table public.oops_no_rls`);
  await c.query(`create view public.oops_view as select id from lots`);
  r = await as('service', `select health_snapshot() j`); ok('snapshot: a view anyone can read is spotted', r.rows?.[0]?.j?.open_views?.includes('oops_view'));
  await c.query(`drop view public.oops_view`);
  // overdue auctions and waiting charges
  await c.query(`insert into lots (id, status, title, start_price, ends_at) values (10995, 'live', 'Overdue ute', 1000, now() - interval '10 minutes')`);
  r = await as('service', `select health_snapshot() j`); ok('snapshot: overdue auctions', Number(r.rows?.[0]?.j?.auctions_overdue) >= 1);
  await c.query(`update lots set status = 'passed' where id = 10995`);

  // saving checks logs changes and reports them for alerts
  const ck = (status, title) => JSON.stringify([{ key: 'clock.running', area: 'Auction clock', status, title, detail: 'd', fix: 'f', action: 'run-clock', value: 1 }]);
  r = await as('service', `select save_health($1) j`, [ck('ok', 'Running')]); ok('checks: a new OK check is not a change', Array.isArray(r.rows?.[0]?.j) && r.rows[0].j.length === 0, JSON.stringify(r));
  r = await as('service', `select save_health($1) j`, [ck('ok', 'Running')]); ok('checks: no change, nothing reported', r.rows?.[0]?.j?.length === 0);
  r = await as('service', `select save_health($1) j`, [ck('fail', 'Stopped')]); const ch = r.rows?.[0]?.j?.[0];
  ok('checks: change reported', ch?.from === 'ok' && ch?.to === 'fail' && ch?.alerted === false, JSON.stringify(r.rows));
  r = await c.query(`select status, since > now() - interval '5 seconds' fresh from health_checks where key = 'clock.running'`); ok('checks: saved with when it started', r.rows[0].status === 'fail' && r.rows[0].fresh);
  r = await c.query(`select from_status, to_status from health_events where key = 'clock.running' order by id desc limit 1`); ok('checks: change logged', r.rows[0]?.from_status === 'ok' && r.rows[0]?.to_status === 'fail');
  await c.query(`insert into health_checks (key, area, status, title) values ('old.check', 'Old', 'fail', 'Gone')`);
  await as('service', `select save_health($1)`, [ck('fail', 'Stopped')]);
  r = await c.query(`select count(*)::int n from health_checks where key = 'old.check'`); ok('checks: a check no longer produced is removed (never stuck as broken)', r.rows[0].n === 0);
  // ignored errors don't count towards "errors recently"
  r = await as('service', `select health_snapshot() j`); const before = Number(r.rows?.[0]?.j?.errors_recent);
  await c.query(`update app_errors set status = 'ignored' where fingerprint = 'server:new'`);
  r = await as('service', `select health_snapshot() j`); ok('snapshot: ignored errors not counted', Number(r.rows?.[0]?.j?.errors_recent) === before - 1, JSON.stringify([before, r.rows?.[0]?.j?.errors_recent]));
  // alerts go to admins only, by email and app, and by SMS when urgent
  r = await as('service', `select queue_health_alert('Super Trucker problem: clock', 'body', '/admin/health', 'health:test:1', true) n`);
  ok('alerts: queued for each admin', Number(r.rows?.[0]?.n) === 1, JSON.stringify(r));
  r = await c.query(`select channel, priority, kind from outbox where dedupe_key like 'health:test:1:%' order by channel`);
  ok('alerts: email to the admin, top priority', r.rows.some((x) => x.channel === 'email' && x.priority === 1 && x.kind === 'health'), JSON.stringify(r.rows));
  r = await c.query(`select count(*)::int n from notifications where kind = 'health' and user_id = '${U.ADM}' and title not like 'New admin%'`); ok('alerts: in the admin\'s notifications (and app)', r.rows[0].n === 1);
  r = await c.query(`select count(*)::int n from notifications where kind = 'health' and user_id <> '${U.ADM}'`); ok('alerts: members never get them', r.rows[0].n === 0);
  r = await as('service', `select queue_health_alert('again', 'body', '/admin/health', 'health:test:1', true) n`); ok('alerts: the same alert is never sent twice', Number(r.rows?.[0]?.n) === 0);
  await c.query(`update profiles set mobile = '0433333333', mobile_verified = true where id = '${U.ADM}'`);
  await as('service', `select queue_health_alert('urgent', 'b', '/', 'health:test:2', true)`);
  await as('service', `select queue_health_alert('not urgent', 'b', '/', 'health:test:3', false)`);
  r = await c.query(`select dedupe_key from outbox where channel = 'sms' and dedupe_key like 'health:test:%'`);
  ok('alerts: SMS only for urgent ones', r.rows.length === 1 && r.rows[0].dedupe_key.startsWith('health:test:2'), JSON.stringify(r.rows));
  await c.query(`update settings set value = value || '{"sms": false}' where key = 'health'`);
  await as('service', `select queue_health_alert('urgent2', 'b', '/', 'health:test:4', true)`);
  r = await c.query(`select count(*)::int n from outbox where channel = 'sms' and dedupe_key like 'health:test:4%'`); ok('alerts: SMS can be switched off', r.rows[0].n === 0);
  await c.query(`update settings set value = value || '{"alerts": false}' where key = 'health'`);
  r = await as('service', `select queue_health_alert('off', 'b', '/', 'health:test:5', true) n`); ok('alerts: can be switched off', Number(r.rows?.[0]?.n) === 0);
  await c.query(`update settings set value = '{"alerts": true, "sms": true, "db_limit_gb": 8}' where key = 'health'`);
  // retrying failed messages: only recent, still useful ones
  await c.query(`insert into outbox (user_id, channel, to_addr, kind, title, status, attempts, last_error, created_at, dedupe_key) values
    ('${U.A}', 'email', 'a@x.au', 'account', 'Recent', 'failed', 5, 'Resend 500', now() - interval '1 hour', 'retry-test-1'),
    ('${U.A}', 'email', 'a@x.au', 'account', 'Old', 'failed', 5, 'Resend 500', now() - interval '3 days', 'retry-test-2')`);
  await c.query(`insert into outbox (user_id, channel, to_addr, kind, title, status, attempts, expires_at, dedupe_key) values ('${U.A}', 'email', 'a@x.au', 'ending', 'Expired', 'failed', 5, now() - interval '1 minute', 'retry-test-3')`);
  r = await as('service', `select retry_failed_messages(24) n`); ok('retry: only the recent failure', Number(r.rows?.[0]?.n) === 1, JSON.stringify(r));
  r = await c.query(`select status, attempts from outbox where dedupe_key = 'retry-test-1'`); ok('retry: queued again with fresh attempts', r.rows[0].status === 'queued' && r.rows[0].attempts === 0);
  // fix requests keep their error link; prune keeps errors with open fixes
  r = await c.query(`insert into fix_requests (error_id, title, brief, status) values ($1, 'Fix: x', 'task', 'working') returning id`, [e1.id]);
  await c.query(`update app_errors set status = 'fixed', last_seen = now() - interval '100 days' where id = $1`, [e1.id]);
  await c.query(`insert into app_errors (fingerprint, source, message, status, last_seen) values ('old:fixed', 'web', 'old', 'fixed', now() - interval '100 days'), ('old:open', 'web', 'quiet', 'open', now() - interval '40 days')`);
  await c.query(`insert into clock_runs (job, started_at, ms) values ('process', now() - interval '20 days', 1)`);
  r = await as('service', `select prune_health() j`); const pr = r.rows?.[0]?.j;
  ok('prune: runs', !!pr, r.error);
  r = await c.query(`select fingerprint, status from app_errors where fingerprint in ('old:fixed', 'old:open', 'web:abc') order by fingerprint`);
  ok('prune: old fixed errors deleted, quiet ones marked fixed, ones with open fixes kept',
    JSON.stringify(r.rows) === JSON.stringify([{ fingerprint: 'old:open', status: 'fixed' }, { fingerprint: 'web:abc', status: 'fixed' }]), JSON.stringify(r.rows));
  r = await c.query(`select count(*)::int n from clock_runs where started_at < now() - interval '14 days'`); ok('prune: old clock runs deleted', r.rows[0].n === 0);
  r = await as('service', `select db_activity() j`); ok('db activity: readable by the server', Array.isArray(r.rows?.[0]?.j), r.error);
}

// ---------- the safest way to take money: a refundable bidding deposit by PayID or bank transfer, no cards ----------
{
  await c.query(`update settings set value = value || '{"pay_mode": "deposit", "deposit_rate": 0.10, "deposit_min": 500, "deposit_cap": 5000}' where key = 'fees'`);
  await c.query(`insert into auth.users (id,email) values ('${U.C}','c@x.au'),('${U.D}','d@x.au')`);
  await c.query(`update profiles set details_done=true, first_name='Cal', last_name='Cole', mobile='0433333333', mobile_verified=true, id_status='verified', terms_version='2026-12-02' where id = '${U.C}'`);
  await c.query(`update profiles set details_done=true, first_name='Dee', last_name='Dunn', mobile='0444444444', mobile_verified=true, id_status='verified', terms_version='2026-12-02' where id = '${U.D}'`);
  await c.query(`insert into lots (id, status, title, start_price, ends_at, buy_now_price) values
    (20001, 'live', 'Deposit ute one', 1000, now() + interval '3 days', null),
    (20002, 'live', 'Deposit ute two', 1000, now() + interval '3 days', null),
    (20003, 'live', 'Deposit truck', 1000, now() + interval '3 days', 30000),
    (20004, 'live', 'Deposit van', 1000, now() + interval '3 days', null)`);
  r = await as('service', `select deposit_for(1000) a, deposit_for(5000) b, deposit_for(5001) c, deposit_for(12000) d, deposit_for(80000) e`);
  ok('deposit: 10% of the amount, at least $500, at most $5,000', JSON.stringify(r.rows?.[0]) === JSON.stringify({ a: '500', b: '500', c: '501', d: '1200', e: '5000' }), JSON.stringify(r.rows));
  r = await as('C', `select me() j`); const meC = r.rows?.[0]?.j;
  ok('deposit: a new bidder has a payment reference and no deposit yet', /^BID[A-Z2-9]{6}$/.test(meC?.deposit_ref || '') && meC?.payment_ok === false && Number(meC?.deposit?.balance) === 0 && meC?.pay_mode === 'deposit', JSON.stringify(meC));
  r = await as('C', `select place_bid(20001, 2000)`); ok("deposit: can't bid without one", r.error?.includes('not_verified'), r.error);
  r = await as('C', `update profiles set deposit_ref = 'BIDAAAAAA' where id = '${U.C}'`); ok("deposit: members can't change their payment reference", r.error?.includes('protected_field'), r.error);
  r = await as('C', `select record_deposit('${U.C}', 5000, 'bank', 'x', 'Cal Cole')`); ok("deposit: members can't record their own deposit", r.error?.includes('forbidden'), r.error);
  r = await as('C', `insert into bidder_deposits (user_id, kind, amount) values ('${U.C}', 'received', 5000)`); ok("deposit: members can't write to the ledger", !!r.error);
  r = await as('ADM', `select record_deposit('${U.C}', 500, 'bank', '${meC?.deposit_ref}', 'CAL COLE', '062-000', '1234 5678') id`); const DEP1 = r.rows?.[0]?.id;
  ok('deposit: our team records a transfer that arrived', !!DEP1, r.error);
  r = await as('service', `select payer_bsb, payer_account from bidder_deposits where id = '${DEP1}'`); ok('deposit: the account it came from is kept (digits only)', r.rows?.[0]?.payer_bsb === '062000' && r.rows[0].payer_account === '12345678', JSON.stringify(r.rows));
  r = await as('service', `select body from notifications where user_id = '${U.C}' and title = 'Your bidding deposit has arrived'`); ok('deposit: the bidder is told their new limit', r.rows?.[0]?.body?.includes('up to $5,000'), JSON.stringify(r.rows));
  r = await as('C', `select me() j`); ok('deposit: now ready to bid, up to $5,000', r.rows?.[0]?.j?.payment_ok === true && Number(r.rows[0].j.deposit.limit) === 5000, JSON.stringify(r.rows?.[0]?.j?.deposit));
  r = await as('C', `select place_bid(20001, 5000) r`); ok('deposit: bids up to the limit', r.rows?.[0]?.r?.status === 'leading', r.error);
  r = await as('C', `select place_bid(20002, 1500) r`); ok('deposit: the deposit covers one vehicle at a time', r.error?.includes('deposit_short:500:0'), r.error);
  r = await as('C', `select place_bid(20001, 6000) r`); ok('deposit: raising your own maximum needs a deposit for the new maximum', r.error?.includes('deposit_short:600:500'), r.error);
  await as('ADM', `select record_deposit('${U.C}', 1000, 'payid', 'payid', 'Cal Cole')`);
  r = await as('C', `select place_bid(20002, 6000) r`); ok('deposit: a top-up raises the limit', r.rows?.[0]?.r?.status === 'leading', r.error);
  r = await as('service', `select deposit_summary('${U.C}') j`); let sC = r.rows?.[0]?.j;
  ok('deposit: what is held and what is free', Number(sC.balance) === 1500 && Number(sC.committed) === 1100 && Number(sC.available) === 400 && Number(sC.limit) === 0, JSON.stringify(sC));
  await as('ADM', `select record_deposit('${U.D}', 5000, 'bank', 'ref', 'Dee Dunn', '062000', '87654321')`);
  r = await as('D', `select place_bid(20001, 9000) r`); ok('deposit: someone else outbids', r.rows?.[0]?.r?.status === 'leading', r.error);
  r = await as('service', `select deposit_summary('${U.C}') j`); sC = r.rows?.[0]?.j;
  ok('deposit: being outbid frees the deposit straight away', Number(sC.committed) === 600 && Number(sC.available) === 900, JSON.stringify(sC));
  r = await as('D', `select place_bid(20004, 250000) r`); ok('deposit: the cap is per vehicle; other vehicles you lead still hold theirs', r.error?.includes('deposit_short:5000:4100'), r.error);
  await as('ADM', `select record_deposit('${U.D}', 1000, 'bank', 'ref', 'Dee Dunn', '062000', '87654321')`);
  r = await as('service', `select deposit_summary('${U.D}')->>'unlimited' u`); const unl = r.rows?.[0]?.u;
  r = await as('D', `select place_bid(20004, 250000) r`); ok('deposit: at the cap there is no limit', r.rows?.[0]?.r?.status === 'leading' && unl === 'true', r.error);
  r = await as('C', `select my_deposit() j`); const myC = r.rows?.[0]?.j;
  ok('deposit: the bidder sees their history and what is holding their deposit', myC?.history?.length === 2 && myC?.holding?.length === 1 && myC.holding[0].lot_id === 20002 && Number(myC.holding[0].amount) === 600, JSON.stringify(myC?.holding));
  r = await as('D', `select * from bidder_deposits where user_id = '${U.C}'`); ok("deposit: bidders can't see each other's deposits", r.rows?.length === 0, JSON.stringify(r));

  // withdrawals
  r = await as('C', `select request_deposit_withdrawal(1000)`); ok("withdraw: can't take back what's holding a bid", r.error?.includes('withdraw_too_much:900'), r.error);
  r = await as('C', `select request_deposit_withdrawal(400) id`); const WD = r.rows?.[0]?.id; ok('withdraw: what is free comes back', !!WD, r.error);
  r = await as('service', `select status, amount, payer_bsb from bidder_deposits where id = '${WD}'`); ok('withdraw: waits for our team, back to the account it came from', r.rows?.[0]?.status === 'pending' && Number(r.rows[0].amount) === -400 && r.rows[0].payer_bsb === '062000', JSON.stringify(r.rows));
  r = await as('C', `select deposit_withdrawal_paid('${WD}', 'x')`); ok("withdraw: members can't mark their own refund as paid", r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select deposit_withdrawal_paid('${WD}', 'NPP 123')`); ok('withdraw: our team marks it sent', !r.error, r.error);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.C}' and title = 'Your deposit refund is on its way'`); ok('withdraw: the bidder is told', r.rows?.[0]?.n === 1);
  r = await as('C', `select request_deposit_withdrawal(100) id`); const WD2 = r.rows?.[0]?.id;
  r = await as('C', `select cancel_deposit_withdrawal('${WD2}')`); ok('withdraw: a refund not yet sent can be cancelled', !r.error, r.error);
  r = await as('service', `select deposit_balance('${U.C}') b`); ok('withdraw: balance after one refund sent and one cancelled', Number(r.rows?.[0]?.b) === 1100, JSON.stringify(r.rows));

  // winning: the deposit for the price moves onto the invoice, the rest is paid by transfer; no card is ever charged
  await c.query(`update lots set ends_at = now() - interval '1 second' where id = 20002`);
  await as('service', `select close_due_lots()`);
  r = await as('service', `select pay_method, status, price, deposit_applied, card_amount, surcharge, balance_due, total, subtotal from invoices where lot_id = 20002`); const inv2 = r.rows?.[0];
  ok('win: invoice paid by transfer with the deposit applied', inv2?.pay_method === 'bank' && Number(inv2.price) === 1000 && Number(inv2.deposit_applied) === 500 && Number(inv2.card_amount) === 500
    && Number(inv2.surcharge) === 0 && Number(inv2.balance_due) === Number(inv2.subtotal) - 500 && Number(inv2.total) === Number(inv2.subtotal), JSON.stringify(inv2));
  r = await as('service', `select deposit_balance('${U.C}') b, (select count(*)::int from bidder_deposits where user_id = '${U.C}' and kind = 'applied') n`);
  ok('win: the deposit for the price leaves the balance once', Number(r.rows?.[0]?.b) === 600 && r.rows[0].n === 1, JSON.stringify(r.rows));
  r = await as('C', `select request_deposit_withdrawal(100)`); ok("withdraw: not while there's a vehicle to pay for", r.error?.includes('withdraw_unpaid'), r.error);
  r = await as('service', `select (price_breakdown(300)->>'card_amount')::numeric d, (price_breakdown(300)->>'balance_due')::numeric b, price_breakdown(20000)->>'mode' m, (price_breakdown(20000)->>'surcharge')::numeric s`);
  ok('win: a cheap vehicle is paid entirely from the deposit; never a surcharge', Number(r.rows?.[0]?.b) === 0 && Number(r.rows[0].d) === 454 && r.rows[0].m === 'deposit' && Number(r.rows[0].s) === 0, JSON.stringify(r.rows));

  // Buy Now and offers need the deposit too
  r = await as('C', `select buy_now(20003)`); ok('buy now: needs the deposit for the Buy Now price', r.error?.includes('deposit_short:3000:600'), r.error);
  await as('ADM', `select record_deposit('${U.D}', 3000, 'bank', 'ref', 'Dee Dunn', '062000', '87654321')`);
  r = await as('D', `select buy_now(20003) id`); const BN = r.rows?.[0]?.id; ok('buy now: works with enough deposit', !!BN, r.error);
  r = await as('service', `select deposit_applied, pay_method from invoices where id = '${BN}'`); ok('buy now: 10% of the price applied', Number(r.rows?.[0]?.deposit_applied) === 3000 && r.rows[0].pay_method === 'bank', JSON.stringify(r.rows));
  r = await as('ADM', `select return_invoice_deposit('${BN}') a`); ok('refund: a cancelled sale gives the deposit back', Number(r.rows?.[0]?.a) === 3000, r.error);
  await as('ADM', `select return_invoice_deposit('${BN}')`);
  r = await as('service', `select count(*)::int n from bidder_deposits where invoice_id = '${BN}' and kind = 'returned'`); ok('refund: only once', r.rows?.[0]?.n === 1);
  await c.query(`insert into lots (id, status, title, start_price, ends_at, decision_by) values (20005, 'offers', 'Offer car', 1000, now() - interval '1 hour', now() + interval '2 days')`);
  r = await as('C', `select make_offer(20005, 7000)`); ok('offers: an offer needs a deposit for its amount', r.error?.includes('deposit_short:700:600'), r.error);
  r = await as('C', `select make_offer(20005, 6000) id`); ok('offers: within the deposit', !!r.rows?.[0]?.id, r.error);
  r = await as('service', `select deposit_summary('${U.C}') j`); ok('offers: an open offer holds its deposit', Number(r.rows?.[0]?.j?.committed) === 600, JSON.stringify(r.rows?.[0]?.j));

  // our team's corrections, deleting an account
  r = await as('ADM', `select adjust_deposit('${U.C}', 50, 'no')`); ok('adjust: needs a reason', r.error?.includes('note_needed'), r.error);
  r = await as('ADM', `select adjust_deposit('${U.C}', 50, 'Bank fee refunded') id`); ok('adjust: recorded with a reason', !!r.rows?.[0]?.id, r.error);
  r = await as('service', `select account_deletion_blockers('${U.C}') b`); ok('delete account: not while holding a deposit', r.rows?.[0]?.b?.some((x) => x.includes('bidding deposit')), JSON.stringify(r.rows));
  r = await as('service', `select record_deposit('${U.D}', 100, 'payid', 'p', 'Dee Dunn', null, null, null, 'azupay', 'PR-1') a, record_deposit('${U.D}', 100, 'payid', 'p', 'Dee Dunn', null, null, null, 'azupay', 'PR-1') b`);
  ok('payments provider: the same payment is only counted once', r.rows?.[0]?.a === r.rows?.[0]?.b, JSON.stringify(r.rows));
  r = await as('A', `select can_bid('${U.A}') x`); ok('deposit: a card on file alone is no longer enough to bid', r.rows?.[0]?.x === false, JSON.stringify(r));
  r = await as('C', `select my_deposit() j`); const rt = r.rows?.[0]?.j?.refund_to;
  ok('withdraw: the bidder sees where a refund goes, never the full account number', rt?.bsb === '062000' && rt?.ending === '5678' && !JSON.stringify(r.rows).includes('12345678'), JSON.stringify(rt));
  r = await as('C', `select deposit_totals()`); ok("admin totals: members can't read them", !!r.error);
  r = await as('service', `select deposit_totals() t, (select sum(amount) from bidder_deposits where status <> 'cancelled') s`); const tot = r.rows?.[0]?.t;
  ok('admin totals: what we hold matches the ledger', Number(tot?.held) === Number(r.rows?.[0]?.s) && tot.bidders >= 2 && Number(tot.applied_unpaid) > 0, JSON.stringify(r.rows));
  // "today" is Brisbane's day (the CI server runs on UTC)
  await as('service', `select compute_daily_metrics((now() at time zone 'Australia/Brisbane')::date, false)`);
  r = await as('service', `select (select value from metric_values where day = (now() at time zone 'Australia/Brisbane')::date and metric = 'members_verified' and dim = '') m,
    (select count(*) from profiles p where id_status = 'verified' and mobile_verified and deposit_balance(p.id) >= 500) n,
    (select count(*) from profiles p where id_status = 'verified' and mobile_verified and payment_method_id is not null and deposit_balance(p.id) < 500) cards`);
  ok('insights: "ready to bid" counts deposits, not cards', Number(r.rows?.[0]?.m) === Number(r.rows?.[0]?.n) && Number(r.rows[0].n) >= 2 && Number(r.rows[0].cards) >= 1, JSON.stringify(r.rows));
}

// ---------- the default, like Turners: no deposit, a verified ID, pay by transfer after a win; a buyer who doesn't pay is banned ----------
{
  Object.assign(U, { E: 'e0e0e0e0-0000-4000-8000-00000000000e', F: 'f0f0f0f0-0000-4000-8000-00000000000f', G: '9a9a9a9a-0000-4000-8000-00000000009a', H: 'abababab-0000-4000-8000-0000000000ab' });
  await c.query(`update settings set value = value || '{"pay_mode": "transfer"}' where key = 'fees'`);
  await c.query(`insert into auth.users (id,email) values ('${U.E}','e@x.au'),('${U.F}','f@x.au'),('${U.H}','h@x.au')`);
  await c.query(`update profiles set details_done=true, first_name='Eve', last_name='Elder', dob='1990-05-01', mobile='0455555555', mobile_verified=true, id_status='verified', terms_version='2026-12-02' where id='${U.E}'`);
  await c.query(`update profiles set details_done=true, first_name='Fay', last_name='Ford', dob='1985-02-02', mobile='0466666666', mobile_verified=true, id_status='verified', terms_version='2026-12-02' where id='${U.F}'`);
  await c.query(`insert into lots (id, status, title, start_price, ends_at, buy_now_price) values
    (20011, 'live', 'Transfer ute', 1000, now() + interval '3 days', null),
    (20012, 'live', 'Transfer van', 1000, now() + interval '3 days', 40000),
    (20013, 'live', 'Transfer car', 1000, now() + interval '3 days', null)`);
  r = await as('E', `select me() j`); const meE = r.rows?.[0]?.j;
  ok('transfer: a verified mobile and ID is all it takes to bid (no deposit, no card)', meE?.pay_mode === 'transfer' && meE?.payment_ok === true && meE?.deposit === null && !meE?.payment_method_id, JSON.stringify(meE && { p: meE.pay_mode, ok: meE.payment_ok, d: meE.deposit }));
  r = await as('E', `select place_bid(20011, 250000) r`); ok('transfer: bid any amount, no deposit needed', r.rows?.[0]?.r?.status === 'leading', r.error);
  r = await as('F', `select place_bid(20013, 3000) r`); ok('transfer: another bidder', r.rows?.[0]?.r?.status === 'leading', r.error);
  r = await as('H', `select place_bid(20013, 5000) r`); ok('transfer: still no bidding without a verified ID', r.error?.includes('not_verified'), r.error);
  r = await as('E', `select buy_now(20012) id`); const TI = r.rows?.[0]?.id; ok('transfer: Buy Now without a deposit', !!TI, r.error);
  r = await as('service', `select pay_method, deposit_applied, card_amount, surcharge, balance_due, total, subtotal, due_at > now() due from invoices where id = '${TI}'`); const ti = r.rows?.[0];
  ok('transfer: the whole amount is paid by transfer, nothing from a deposit, never a surcharge', ti?.pay_method === 'bank' && Number(ti.deposit_applied) === 0 && Number(ti.card_amount) === 0
    && Number(ti.surcharge) === 0 && Number(ti.balance_due) === Number(ti.subtotal) && Number(ti.total) === Number(ti.subtotal) && ti.due === true, JSON.stringify(ti));
  r = await as('service', `select count(*)::int n from bidder_deposits where user_id = '${U.E}'`); ok('transfer: nothing touches the deposit ledger', r.rows?.[0]?.n === 0);

  // Not paying: banned
  r = await as('E', `select ban_member('${U.E}', 'x')`); ok("ban: members can't ban anyone", r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select ban_member('${U.E}', '')`); ok('ban: needs a reason', r.error?.includes('reason_required'), r.error);
  r = await as('ADM', `select ban_member('${U.E}', 'Didn''t pay for TB-100099') n`); ok('ban: their bids come off live auctions', r.rows?.[0]?.n === 1, r.error);
  r = await as('service', `select suspended, suspended_reason, (select leader_id from lots where id = 20011) leader, (select current_bid from lots where id = 20011) cb from profiles where id = '${U.E}'`);
  ok('ban: suspended with the reason; the auction is as if they never bid', r.rows?.[0]?.suspended === true && r.rows[0].suspended_reason === "Didn't pay for TB-100099" && r.rows[0].leader === null, JSON.stringify(r.rows));
  r = await as('E', `select place_bid(20013, 9000) r`); ok('ban: a banned member is told their account is suspended', r.error?.includes('account_suspended'), r.error);
  r = await as('E', `select buy_now(20013)`); ok('ban: no Buy Now either', r.error?.includes('account_suspended'), r.error);
  r = await as('service', `select count(*)::int n, bool_and(hash ~ '^[0-9a-f]{64}$') coded from banned_identities where user_id = '${U.E}'`);
  ok('ban: name and date of birth, mobile and email kept only as one-way codes', r.rows?.[0]?.n === 3 && r.rows[0].coded === true, JSON.stringify(r.rows));
  r = await as('E', `select * from banned_identities`); ok("ban: members can't read the ban list", (r.rows || []).length === 0);
  r = await as('E', `update profiles set suspended = false where id = '${U.E}'`); ok("ban: members can't lift their own suspension", r.error?.includes('protected_field'), r.error);

  // ... and can't come back with a new account
  await c.query(`insert into auth.users (id,email) values ('${U.G}','eve.again@x.au')`);
  await c.query(`update profiles set details_done=true, first_name='EVE', last_name='elder', dob='1990-05-01', mobile='0499990000', mobile_verified=true, terms_version='2026-12-02' where id='${U.G}'`);
  r = await as('service', `select suspended from profiles where id = '${U.G}'`); ok('ban: a new account is fine until it verifies an ID', r.rows?.[0]?.suspended === false);
  await c.query(`update profiles set id_status='verified' where id='${U.G}'`);
  r = await as('service', `select suspended, suspended_reason from profiles where id = '${U.G}'`);
  ok('ban: the same person verifying a new account is suspended (case and spacing ignored)', r.rows?.[0]?.suspended === true && r.rows[0].suspended_reason.startsWith('Matches an account closed for'), JSON.stringify(r.rows));
  r = await as('G', `select place_bid(20013, 9000) r`); ok('ban: and can\'t bid', r.error?.includes('account_suspended'), r.error);
  await c.query(`update profiles set details_done=true, first_name='Hal', last_name='Hart', dob='1970-01-01', mobile='+61 455 555 555', id_status='verified', terms_version='2026-12-02' where id='${U.H}'`);
  r = await as('service', `select suspended from profiles where id = '${U.H}'`); ok('ban: not yet: the mobile is only checked once it is verified', r.rows?.[0]?.suspended === false);
  await c.query(`update profiles set mobile_verified = true where id='${U.H}'`);
  r = await as('service', `select suspended from profiles where id = '${U.H}'`); ok('ban: the banned mobile, written another way, verified on a new account', r.rows?.[0]?.suspended === true);
  r = await as('F', `select place_bid(20013, 4000) r`); ok('ban: everyone else carries on', r.rows?.[0]?.r?.status === 'leading', r.error);

  r = await as('ADM', `select unban_member('${U.E}')`); ok('ban: staff can lift it', !r.error, r.error);
  r = await as('service', `select suspended, (select count(*)::int from banned_identities where user_id = '${U.E}') n from profiles where id = '${U.E}'`);
  ok('ban: lifted means the codes are gone too', r.rows?.[0]?.suspended === false && r.rows[0].n === 0, JSON.stringify(r.rows));
}

// ---------- security: two-step for admins, the admin log, nothing sensitive open to the public ----------
{
  r = await as('ADM_PW', `select is_admin() a, admin_access() s`); ok('two-step: an admin with only a password has no admin rights', r.rows?.[0]?.a === false && r.rows[0].s === 'mfa', JSON.stringify(r.rows));
  r = await as('ADM', `select is_admin() a, admin_access() s`); ok('two-step: with the authenticator code they do', r.rows?.[0]?.a === true && r.rows[0].s === 'ok');
  r = await as('A', `select admin_access() s`); ok('two-step: members are simply not admins', r.rows?.[0]?.s === 'no');
  r = await as('ADM_PW', `update settings set value = '{"admin_mfa": false}' where key = 'security' returning key`); ok("two-step: can't be switched off without it", (r.rows || []).length === 0);
  r = await as('ADM_PW', `select id from lot_private limit 1`); ok('two-step: private vehicle data stays hidden without it', (r.rows || []).length === 0);
  r = await as('ADM_PW', `select admin_security()`); ok('two-step: the security page needs it too', r.error?.includes('forbidden'), r.error);
  r = await as('ADM_PW', `select ban_member('${U.B}', 'x')`); ok('two-step: no banning without it', r.error?.includes('forbidden'), r.error);
  await c.query(`insert into auth.mfa_factors (user_id, status) values ('${U.ADM}', 'verified')`);
  r = await as('ADM', `select admin_security() j`); const sec = r.rows?.[0]?.j;
  ok('security page: every admin and whether they use two-step', sec?.mfa_required === true && sec.admins.some((a) => a.id === U.ADM && a.two_step === true), JSON.stringify(sec));

  // the admin log
  r = await as('ADM', `update lots set title = title || ' (checked)' where id = 10599 returning id`);
  r = await as('service', `select action, target, detail->'fields' f, actor from admin_audit where target = 'lots:10599' order by id desc limit 1`);
  ok('admin log: an admin editing a vehicle is recorded, with the fields', r.rows?.[0]?.action === 'update lots' && r.rows[0].actor === U.ADM && JSON.stringify(r.rows[0].f).includes('title'), JSON.stringify(r.rows));
  await as('service', `select audit_admin('${U.ADM}', 'ban', 'profile:x', '{"reason":"test"}', 'ok', '203.0.113.9', 'test')`);
  r = await as('service', `select count(*)::int n from admin_audit where action = 'ban' and ip = '203.0.113.9'`); ok('admin log: the server records actions with the network', r.rows?.[0]?.n === 1);
  r = await as('ADM', `delete from admin_audit returning id`); ok("admin log: admins can't delete it", !!r.error || (r.rows || []).length === 0);
  r = await c.query(`update admin_audit set action = 'x' where id = (select min(id) from admin_audit)`).catch((e) => ({ error: e.message }));
  ok('admin log: nobody can change it, not even the database owner', String(r.error || '').includes('append_only'), JSON.stringify(r).slice(0, 200));
  r = await as('A', `select count(*)::int n from admin_audit`); ok("admin log: members can't read it", r.rows?.[0]?.n === 0);
  r = await as('A', `select audit_admin('${U.A}', 'x', 'y', '{}', 'ok', '1', '1')`); ok("admin log: members can't write to it", !!r.error);

  // a new admin is logged and every admin is told at once
  await c.query(`update profiles set role = 'admin' where id = '${U.B}'`);
  r = await as('service', `select (select count(*)::int from admin_audit where action = 'admin added' and target = 'profile:${U.B}') a,
    (select count(*)::int from notifications where user_id = '${U.ADM}' and kind = 'health' and title like 'New admin%') n`);
  ok('new admin: logged and every admin alerted', r.rows?.[0]?.a === 1 && r.rows[0].n >= 1, JSON.stringify(r.rows));
  await c.query(`update profiles set role = 'buyer' where id = '${U.B}'`);

  // the public can read the settings the site shows, not the internal ones
  r = await as('anon', `select key from settings order by key`); const keys = (r.rows || []).map((x) => x.key);
  ok('settings: public ones readable, internal ones not', keys.includes('fees') && keys.includes('terms') && !keys.includes('health') && !keys.includes('security') && !keys.includes('jobs'), keys.join(','));

  // every table has row-level security, every privileged function pins its search path
  r = await c.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
  ok('every table has row-level security', r.rows.length === 0, r.rows.map((x) => x.relname).join(','));
  r = await c.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')`);
  ok('every privileged (security definer) function pins its search path', r.rows.length === 0, r.rows.map((x) => x.proname).join(','));
  // functions anyone on the internet can call: a fixed list, reviewed. A new one fails this test until it's added here.
  r = await c.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  const ANON_OK = new Set(['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode', 'price_estimate', 'sale_stats', 'search_lots',
    'member_profile', 'lot_seller_card', 'store_page']);
  const extra = r.rows.map((x) => x.proname).filter((n) => !ANON_OK.has(n));
  ok('functions open to the public are only the reviewed ones', extra.length === 0, 'review and add to ANON_OK if safe: ' + [...new Set(extra)].join(', '));
  r = await c.query(`select public_function_allowlist() l`);
  ok('the database allowlist matches the reviewed list', JSON.stringify([...r.rows[0].l].sort()) === JSON.stringify([...ANON_OK].sort()), JSON.stringify(r.rows[0].l));

  // our own sign-in (migration 70): passwords, codes, second steps and sessions, closed to everyone but the API
  r = await c.query(`select has_schema_privilege('anon', 'signin', 'usage') a, has_schema_privilege('authenticated', 'signin', 'usage') m,
    has_schema_privilege('service_role', 'signin', 'usage') s,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'signin' and c.relkind = 'r' and not c.relrowsecurity) no_rls,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'signin' and c.relkind = 'r'
      and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('service_role', c.oid, 'select'))) readable,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'signin'
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) open_fns,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'signin' and not has_function_privilege('service_role', p.oid, 'execute')) api_shut,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'signin' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')) loose`);
  const si = r.rows[0];
  ok('sign-in: members and visitors can\'t reach it, only the API (and only through its functions)', !si.a && !si.m && si.s && si.readable === 0 && si.open_fns === 0 && si.api_shut === 0, JSON.stringify(si));
  ok('sign-in: every table has row-level security, every function pins its search path', si.no_rls === 0 && si.loose === 0, JSON.stringify(si));
  r = await as('B', `select signin.account_for_login('b@x.au')`);
  ok('sign-in: a member can\'t read anyone\'s password hash', !!r.error, JSON.stringify(r));
  r = await as('service', `select signin.join('signin-test@x.au', '$2a$10$abcdefghijklmnopqrstuuJ4RkqXBnF0mWbsl4Y4lD5uPTIhkJ5cS', '{}', decode(repeat('ab', 32), 'hex'), 60) j`);
  const joined = r.rows?.[0]?.j;
  r = await as('service', `select signin.use_code('signin-test@x.au', 'join', decode(repeat('cd', 32), 'hex'), 5) j`);
  ok('sign-in: a wrong code is refused', r.rows?.[0]?.j?.error === 'badCode', JSON.stringify(r));
  r = await as('service', `select signin.use_code('signin-test@x.au', 'join', decode(repeat('ab', 32), 'hex'), 5) j`);
  ok('sign-in: joining makes the account and its profile, confirmed by its code', !!joined?.user && r.rows?.[0]?.j?.user === joined.user
    && (await c.query(`select count(*)::int n from profiles where id = $1 and email = 'signin-test@x.au'`, [joined.user])).rows[0].n === 1, JSON.stringify({ joined, r }));
  r = await as('service', `select signin.join('SIGNIN-TEST@x.au', '$2a$10$abcdefghijklmnopqrstuuJ4RkqXBnF0mWbsl4Y4lD5uPTIhkJ5cS', '{}', decode(repeat('ab', 32), 'hex'), 60) j`);
  ok('sign-in: a confirmed email is taken, whatever its case', r.rows?.[0]?.j?.error === 'emailTaken', JSON.stringify(r));
  await as('service', `select signin.delete_user($1)`, [joined?.user]);
  r = await c.query(`select (select count(*)::int from signin.accounts where user_id = $1) a, (select email from auth.users where id = $1) e, (select count(*)::int from profiles where id = $1) p`, [joined?.user]);
  ok('sign-in: deleting frees the email and keeps the member for their records', r.rows[0].a === 0 && r.rows[0].e === null && r.rows[0].p === 1, JSON.stringify(r.rows));
  // the data move: Supabase's sign-ins copied across as they are (its bcrypt hashes work here), once
  await c.query(`insert into auth.users (id, email, encrypted_password, email_confirmed_at) values
    ('5a5a5a5a-0000-4000-8000-000000000001', 'Moved@x.au', '$2a$10$abcdefghijklmnopqrstuuJ4RkqXBnF0mWbsl4Y4lD5uPTIhkJ5cS', now()),
    ('5a5a5a5a-0000-4000-8000-000000000002', 'nopassword@x.au', '', null)`);
  await c.query(`insert into auth.users (id, email, encrypted_password, deleted_at) values ('5a5a5a5a-0000-4000-8000-000000000003', 'gone@x.au', '$2a$10$abcdefghijklmnopqrstuuJ4RkqXBnF0mWbsl4Y4lD5uPTIhkJ5cS', now())`);
  r = await as('service', `select signin.move_from_supabase() n`);
  const moved = r.rows?.[0]?.n;
  r = await c.query(`select email, password_hash is not null h, email_confirmed_at is not null c from signin.accounts where user_id::text like '5a5a5a5a-%' order by email`);
  ok('sign-in: the data move copies each sign-in as it is (lower-case email, the hash, confirmed or not; never a deleted one)',
    moved >= 2 && JSON.stringify(r.rows) === JSON.stringify([{ email: 'moved@x.au', h: true, c: true }, { email: 'nopassword@x.au', h: false, c: false }]), JSON.stringify({ moved, rows: r.rows }));
  r = await as('service', `select signin.move_from_supabase() n`);
  ok('sign-in: and moves nothing twice', r.rows?.[0]?.n === 0, JSON.stringify(r));

  // site health watches it
  r = await as('service', `select health_snapshot() j`); const hs = r.rows?.[0]?.j;
  ok('health: no privileged function open to the public', Array.isArray(hs?.open_functions) && hs.open_functions.length === 0, JSON.stringify(hs?.open_functions));
  ok('health: two-step state and admins counted', hs?.admin_mfa === true && hs.admins >= 1 && typeof hs.admins_no_two_step === 'number' && hs.admins_added_day >= 1, JSON.stringify({ a: hs?.admin_mfa, n: hs?.admins, x: hs?.admins_no_two_step, d: hs?.admins_added_day }));
  ok('health: the older measurements are still there', typeof hs?.db_bytes === 'number' && Array.isArray(hs?.no_rls) && 'clock' in hs, Object.keys(hs || {}).join(','));
  await c.query(`create function public.oops_open() returns int language sql security definer set search_path = public as 'select 1'`);
  await c.query(`grant execute on function public.oops_open() to anon`);
  r = await as('service', `select health_snapshot() j`);
  ok('health: a privileged function left open is spotted', r.rows?.[0]?.j?.open_functions?.includes('oops_open'), JSON.stringify(r.rows?.[0]?.j?.open_functions));
  await c.query(`drop function public.oops_open()`);
  for (const who of ['anon', 'A', 'ADM']) {
    r = await as(who, `select health_snapshot_core()`); ok(`health: the inner snapshot isn't callable (${who})`, !!r.error, r.error);
  }
}

// ---------- no viewings (buyers never go to the seller's place); dealers; price drops; reviews; inspected ----------
{
  const today = (await c.query(`select ((now() at time zone 'Australia/Brisbane')::date + 1)::text d`)).rows[0];
  const day = today.d;
  const VL = (await c.query(`select id from lots where status = 'live' and ends_at > now() + interval '2 days' and seller_id is distinct from '${U.A}' order by id limit 1`)).rows[0]?.id;
  if (!VL) { await c.query(`update lots set ends_at = now() + interval '5 days' where id = 10599`); }
  const L = VL || 10599;
  const slots = (x) => JSON.stringify(x);
  r = await as('A', `select request_viewing(${L}, 'video', $1::jsonb)`, [slots([{ day, part: 'morning' }])]); ok('no viewings: video calls are not offered', r.error?.includes('viewing_not_offered'), r.error);
  r = await as('A', `select request_viewing(${L}, 'in_person', $1::jsonb)`, [slots([{ day, part: 'morning' }])]); ok('no viewings: in person is not offered', r.error?.includes('viewing_not_offered'), r.error);
  r = await as('anon', `select request_viewing(${L}, 'video', $1::jsonb)`, [slots([{ day, part: 'morning' }])]); ok("no viewings: signed-out visitors can't call it", !!r.error, r.error);
  // (Viewing by appointment came back with Super Trucker; these checks run with it switched off, the way it was.)
  r = await as('ADM', `update lots set in_person_viewing = true where id = ${L} returning id`);
  r = await as('A', `select request_viewing(${L}, 'in_person', $1::jsonb, null, true)`, [slots([{ day, part: 'morning' }])]);
  ok("no viewings: with viewings switched off, a listing's own tick doesn't open them", r.error?.includes('viewing_not_offered'), r.error);
  await c.query(`update lots set in_person_viewing = false where id = ${L}`);
  r = await as('A', `insert into viewings (lot_id, user_id, kind) values (${L}, '${U.A}', 'video')`); ok("no viewings: members can't write bookings directly", !!r.error);
  r = await as('service', `select count(*)::int n from viewings where status in ('requested', 'confirmed')`); ok('no viewings: none open', r.rows?.[0]?.n === 0);

  // dealers
  r = await as('A', `update profiles set dealer_status = 'approved' where id = '${U.A}'`); ok("dealer: members can't approve themselves", r.error?.includes('protected_field'), r.error);
  await as('service', `update profiles set dealer_status = 'pending', company_name = 'Ash Motors Pty Ltd', abn = '51824753556', gst_registered = true, dealer_applied_at = now() where id = '${U.A}'`);
  r = await as('ADM_PW', `select admin_dealer('${U.A}', true)`); ok('dealer: approving needs two-step', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_dealer('${U.A}', true)`); ok('dealer: staff approve', !r.error, r.error);
  await c.query('begin');
  const inv = (await c.query(`select create_invoice(10620, '${U.A}', 12000, 'auction') id`)).rows[0].id;
  const bb = (await c.query(`select buyer_business from invoices where id = $1`, [inv])).rows[0].buyer_business;
  await c.query('rollback');
  ok('dealer: the business name and ABN go on the tax invoice', bb?.name === 'Ash Motors Pty Ltd' && bb.abn === '51824753556' && bb.gst === true && bb.dealer === true, JSON.stringify(bb));
  r = await as('A', `update profiles set abn = '53004085616' where id = '${U.A}' returning dealer_status`); ok('dealer: changing the ABN means it is checked again', r.rows?.[0]?.dealer_status === 'pending', JSON.stringify(r));
  await as('service', `update profiles set dealer_status = 'none', company_name = null, abn = null, gst_registered = false where id = '${U.A}'`);

  // the winning bidder's sale contract (migration 29): a record of the contract made at the hammer, never a
  // condition of it. Two states want the buyer's signature on their auction notice, which is what this discharges.
  {
    const ack = (await c.query(`select create_invoice(10620, '${U.A}', 12000, 'auction') id`)).rows[0].id;
    r = await as('B', `select acknowledge_sale('${ack}', 'Amy Ash')`);
    ok('contract: only the buyer can sign their own', /invoice_not_found/.test(r.error || ''), r.error);
    r = await as('A', `select acknowledge_sale('${ack}', 'Wrong Name')`);
    ok('contract: the name has to be the verified one, and it says which', /sign_name:type your name as it is on your account: Amy Ash/.test(r.error || ''), r.error);
    r = await as('A', `select acknowledge_sale('${ack}', 'A')`);
    ok('contract: too short to be a signature', /sign_name:type your full name/.test(r.error || ''), r.error);
    // a drawn signature, kept as numbers (migration 30). The shape guard refuses anything that isn't stroke data.
    const sig = JSON.stringify({ w: 600, h: 200, strokes: [[10, 10, 60, 40, 120, 20], [140, 30, 180, 60]] });
    r = await c.query(`update invoices set buyer_ack_signature = '{"w":600,"h":200,"strokes":"not an array"}'::jsonb where id = '${ack}'`).then(() => ({})).catch((e) => ({ error: e.message }));
    ok('contract: the database refuses a signature that is not stroke data', /invoices_ack_signature_shape/.test(r.error || ''), r.error);
    r = await c.query(`update invoices set buyer_ack_signature = '{"w":9000,"h":200,"strokes":[[1,2]]}'::jsonb where id = '${ack}'`).then(() => ({})).catch((e) => ({ error: e.message }));
    ok('contract: and one drawn outside a sane box', /invoices_ack_signature_shape/.test(r.error || ''), r.error);
    // the drawing is required everywhere (migration 31), checked after the name so the name's message comes first
    r = await as('A', `select acknowledge_sale('${ack}', 'Amy Ash')`);
    ok('contract: no drawing, no signature', /sign_draw:draw your signature in the box/.test(r.error || ''), r.error);
    r = await as('A', `select acknowledge_sale('${ack}', 'Amy Ash', '{"w":600,"h":200,"strokes":[]}'::jsonb)`);
    ok('contract: an empty box is not a drawing', /sign_draw/.test(r.error || ''), r.error);
    r = await as('A', `select acknowledge_sale('${ack}', 'Wrong Name', '${sig}'::jsonb)`);
    ok('contract: the name is still checked first, drawing or not', /sign_name/.test(r.error || ''), r.error);
    r = await as('A', `select acknowledge_sale('${ack}', '  amy   ASH ', '${sig}'::jsonb) v`);
    ok('contract: signed, ignoring case and extra spaces', r.rows?.[0]?.v?.ok === true && r.rows[0].v.already === false, JSON.stringify(r.rows?.[0]?.v || r.error));
    ok('contract: the drawn signature is kept', r.rows?.[0]?.v?.drawn === true, JSON.stringify(r.rows?.[0]?.v));
    r = await as('service', `select buyer_ack_signature->>'w' w, jsonb_array_length(buyer_ack_signature->'strokes') n from invoices where id = '${ack}'`);
    ok('contract: as numbers, not a picture', r.rows?.[0]?.w === '600' && r.rows[0].n === 2, JSON.stringify(r.rows));
    r = await as('A', `select acknowledge_sale('${ack}', 'Amy Ash', '${sig}'::jsonb) v`);
    ok('contract: signing again is harmless and keeps the first signature', r.rows?.[0]?.v?.already === true, JSON.stringify(r.rows?.[0]?.v || r.error));
    r = await as('service', `select buyer_ack_name, buyer_ack_at is not null signed, buyer_ack_terms from invoices where id = '${ack}'`);
    ok('contract: the signature, when, and the terms version are kept', r.rows?.[0]?.signed === true && !!r.rows[0].buyer_ack_terms, JSON.stringify(r.rows));
    r = await as('A', `select my_sale_contract('${ack}') v`);
    const mv = r.rows?.[0]?.v || {};
    const lotState = (await c.query(`select state from lots where id = 10620`)).rows[0].state;
    ok('contract: the buyer can read their own, with the state that decides the notices',
      mv.ref && mv.state === lotState && ['QLD','NSW','VIC','WA','SA','TAS','ACT','NT'].includes(mv.state) && mv.after_auction === false && !!mv.signed_at, JSON.stringify(mv));
    ok('contract: it never carries the seller\'s name', !JSON.stringify(mv).toLowerCase().includes('marg') && !('owner' in mv) && !('seller' in mv), JSON.stringify(mv));
    r = await as('B', `select my_sale_contract('${ack}')`);
    ok('contract: nobody else can read it', /invoice_not_found/.test(r.error || ''), r.error);
    r = await as('anon', `select acknowledge_sale('${ack}', 'Amy Ash')`);
    ok('contract: closed to anon', !!r.error, r.error);
    await c.query(`delete from invoices where id = '${ack}'`);
  }

  // price drop
  const PD = (await c.query(`select id, buy_now_price from lots where status = 'live' and buy_now_price is not null and current_bid < buy_now_price order by id limit 1`)).rows[0];
  if (PD) {
    await c.query(`insert into watchlist (user_id, lot_id) values ('${U.B}', ${PD.id}) on conflict do nothing`);
    await c.query(`update lots set buy_now_price = buy_now_price + 1000 where id = ${PD.id}`);
    r = await as('service', `select count(*)::int n from notifications where user_id = '${U.B}' and kind = 'price_drop'`); ok('price drop: a rise sends nothing', r.rows?.[0]?.n === 0);
    await c.query(`update lots set buy_now_price = buy_now_price - 2000 where id = ${PD.id}`);
    r = await as('service', `select body from notifications where user_id = '${U.B}' and kind = 'price_drop'`); ok('price drop: watchers told, with the all-in price', (r.rows || []).length === 1 && /all-in/.test(r.rows[0].body), JSON.stringify(r.rows));
    await c.query(`update lots set buy_now_price = ${PD.buy_now_price} where id = ${PD.id}`);
  } else ok('price drop: a Buy Now lot to test with', false);

  // inspected listings and the search filter
  await c.query(`update lots set inspected_at = current_date, inspected_by = 'Test Mechanics' where id = ${L}`);
  r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ inspected: '1' })]); ok('search: inspected only', (r.rows || []).length >= 1 && r.rows.every((x) => Number(x.id) === Number(L)), JSON.stringify(r.rows));
  r = await as('anon', `select inspection_report_path from lot_private where lot_id = ${L}`); ok('inspection report path stays private', (r.rows || []).length === 0 || !!r.error);
  await c.query(`update lots set inspected_at = null, inspected_by = null where id = ${L}`);

  // the inspection before listing comes out of the seller's proceeds
  await c.query('begin');
  await c.query(`update seller_agreements set fees = coalesce(fees, '{}'::jsonb) || '{"pre_inspection_fee": 220}' where lot_id = ${SL}`);
  await c.query(`delete from seller_payouts where invoice_id = '${SINV}'`);
  await c.query(`update invoices set status = 'deposit_paid' where id = '${SINV}'`);
  await c.query(`update invoices set status = 'paid' where id = '${SINV}'`);
  const po = (await c.query(`select net_amount, other_deductions, deductions_note from seller_payouts where invoice_id = '${SINV}'`)).rows[0];
  await c.query('rollback');
  ok('pre-inspection: the fee comes out of the payout', Number(po?.other_deductions) === 220 && Number(po.net_amount) === 880 && po.deductions_note === 'Inspection before listing', JSON.stringify(po));

  // reviews: everyone asked after collection, only once the review link is set
  await c.query('begin');
  const RI = (await c.query(`select id, buyer_id from invoices where collected_at is null order by created_at limit 1`)).rows[0];
  await c.query(`update invoices set collected_at = now() where id = $1`, [RI.id]);
  const none = (await c.query(`select count(*)::int n from notifications where kind = 'review'`)).rows[0].n;
  await c.query(`update invoices set collected_at = null where id = $1`, [RI.id]);
  await c.query(`insert into settings (key, value) values ('business', '{"review_url": "https://g.page/r/tyrebiter/review"}') on conflict (key) do update set value = settings.value || excluded.value`);
  await c.query(`update invoices set collected_at = now() where id = $1`, [RI.id]);
  const rv = (await c.query(`select body from notifications where kind = 'review' and user_id = $1`, [RI.buyer_id])).rows;
  await c.query('rollback');
  ok('reviews: nothing until the review link is set', none === 0, String(none));
  ok('reviews: the buyer is asked after collection, good or bad', rv.length === 1 && /good or bad/.test(rv[0].body) && rv[0].body.includes('https://g.page/r/tyrebiter/review'), JSON.stringify(rv));
}

// ---------- live auctions, tenders, BPAY, damage map, write-off and "how it's sold" filters ----------
{
  // BPAY: every member has a valid CRN (MOD10V01) they can't change themselves
  r = await as('service', `select bpay_check_digit('7992739871') d, count(*) filter (where bpay_crn is null or not bpay_valid(bpay_crn))::int bad from profiles`);
  ok('bpay: the check digit is the MOD10V01 (Luhn) one', r.rows?.[0]?.d === 3, JSON.stringify(r.rows));
  ok('bpay: every member has a valid CRN', r.rows?.[0]?.bad === 0, JSON.stringify(r.rows));
  r = await as('A', `update profiles set bpay_crn = '1234567897' where id = '${U.A}'`); ok("bpay: members can't change their CRN", r.error?.includes('protected_field'), r.error);
  const crnA = (await c.query(`select bpay_crn, deposit_ref from profiles where id = '${U.A}'`)).rows[0];
  r = await as('service', `select deposit_summary('${U.A}') j`); ok('bpay: the CRN is on the deposit summary', r.rows?.[0]?.j?.crn === crnA.bpay_crn, JSON.stringify(r.rows?.[0]?.j));
  r = await as('ADM', `select record_deposit('${U.A}', 100, 'bpay', '${crnA.bpay_crn}', 'Amy Ash') id`); ok('bpay: staff record a BPAY payment', !!r.rows?.[0]?.id, r.error);
  r = await as('A', `select bpay_check_digit('123') d`); ok('bpay: the helper is fine to call', r.rows?.[0]?.d >= 0 || !!r.error);

  const free = (await c.query(`select id from lots where status = 'live' and bid_count = 0 and sale_id is null and coalesce(seller_id::text, '') not in ('${U.A}', '${U.B}')
    and ends_at > now() + interval '1 day' order by id desc limit 6`)).rows.map((x) => Number(x.id));
  ok('test setup: six free live vehicles', free.length === 6, JSON.stringify(free));
  const [T, L1, L2, L3, L4, W] = free;
  await c.query(`insert into lot_private (lot_id) select unnest($1::bigint[]) on conflict do nothing`, [free]);
  await c.query(`update lot_private set reserve_price = null where lot_id = any($1::bigint[])`, [free]);
  await c.query(`update lots set has_reserve = false, reserve_met = true, start_price = 1000, current_bid = 0, buy_now_price = null where id = any($1::bigint[])`, [free]);

  // ---- tender: sealed, revealed at close, the highest tender buys at its own price ----
  await c.query(`update lots set method = 'tender', buy_now_price = 500000 where id = ${T}`);
  r = await as('service', `select buy_now_price from lots where id = ${T}`); ok("tender: no Buy Now on a tender", r.rows?.[0]?.buy_now_price === null, JSON.stringify(r.rows));
  r = await as('A', `select place_bid(${T}, 500) r`); ok('tender: at least the starting amount', r.error?.includes('too_low:1000'), r.error);
  r = await as('A', `select place_bid(${T}, 9000) r`); ok('tender: a member puts in a tender', r.rows?.[0]?.r?.status === 'tendered' && r.rows[0].r.tender_count === 1, JSON.stringify(r));
  r = await as('B', `select place_bid(${T}, 9500) r`); ok('tender: a second tender', r.rows?.[0]?.r?.status === 'tendered' && r.rows[0].r.tender_count === 2, JSON.stringify(r));
  r = await as('A', `select place_bid(${T}, 9600) r`); ok('tender: a member can change their tender', r.rows?.[0]?.r?.status === 'tendered' && r.rows[0].r.tender_count === 2, JSON.stringify(r));
  r = await as('anon', `select current_bid, leader_id, tender_count, bid_count from lots where id = ${T}`);
  ok('tender: nothing public but the count', Number(r.rows?.[0]?.current_bid) === 0 && r.rows[0].leader_id === null && r.rows[0].tender_count === 2 && r.rows[0].bid_count === 0, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from bids where lot_id = ${T}`); ok('tender: no bids in the public history', r.rows?.[0]?.n === 0);
  r = await as('anon', `select * from bid_history(${T}, 20)`); ok('tender: bid history is empty while open', (r.rows || []).length === 0, JSON.stringify(r));
  r = await as('B', `select max_amount from max_bids where lot_id = ${T}`); ok('tender: each member sees only their own', r.rows?.length === 1 && Number(r.rows[0].max_amount) === 9500, JSON.stringify(r.rows));
  r = await as('B', `select buy_now(${T})`); ok('tender: Buy Now refused', r.error?.includes('buy_now_unavailable'), r.error);
  r = await as('service', `select deposit_committed('${U.A}', null) - deposit_committed('${U.A}', ${T}) d, deposit_for(9600) f`);
  ok('tender: counts toward the bidding deposit', Number(r.rows?.[0]?.d) === Number(r.rows?.[0]?.f) && Number(r.rows[0].f) > 0, JSON.stringify(r.rows));
  r = await as('B', `select withdraw_tender(${T}) n`); ok('tender: withdraw before it closes', r.rows?.[0]?.n === 1, r.error);
  r = await as('B', `select withdraw_tender(${T}) n`); ok('tender: nothing to withdraw twice', r.error?.includes('no_tender'), r.error);
  await as('B', `select place_bid(${T}, 9500)`);
  r = await as('ADM', `select admin_remove_bidder(${T}, '${U.B}', 'Test removal') j`); ok('tender: staff can remove a tender', r.rows?.[0]?.j?.tender_count === 1, r.error);
  r = await as('service', `select current_bid, leader_id from lots where id = ${T}`); ok('tender: removing one reveals nothing', Number(r.rows?.[0]?.current_bid) === 0 && r.rows[0].leader_id === null, JSON.stringify(r.rows));
  await as('B', `select place_bid(${T}, 9500)`);
  r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ how: 'tender' })]); ok('search: tenders only', r.rows?.length === 1 && Number(r.rows[0].id) === T, JSON.stringify(r.rows));
  r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ how: 'timed' })]); ok('search: timed auctions leave tenders out', (r.rows || []).length > 0 && !r.rows.some((x) => Number(x.id) === T));
  await c.query(`update lot_private set reserve_price = 9000 where lot_id = ${T}`);
  await c.query(`update lots set ends_at = now() - interval '1 second' where id = ${T}`);
  await as('service', `select close_due_lots()`);
  r = await as('service', `select status, sold_price, winner_id, bid_count from lots where id = ${T}`);
  ok('tender: the highest tender buys at its own price', r.rows?.[0]?.status === 'sold' && Number(r.rows[0].sold_price) === 9600 && r.rows[0].winner_id === U.A && r.rows[0].bid_count === 2, JSON.stringify(r.rows));
  r = await as('service', `select price from invoices where lot_id = ${T}`); ok('tender: the winner is invoiced', Number(r.rows?.[0]?.price) === 9600, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.B}' and title like 'Your tender for the%'`); ok('tender: the others are told', r.rows?.[0]?.n === 1);
  r = await as('ADM', `update lots set method = 'auction' where id = ${T}`); ok("tender: can't switch once there are tenders", r.error?.includes('method_locked'), r.error);

  // ---- write-off / salvage filter ----
  await c.query(`update lots set write_off_status = 'repairable' where id = ${W}`);
  r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ wo: 'writeoff' })]); ok('search: write-offs only', (r.rows || []).some((x) => Number(x.id) === W) && r.rows.length >= 1, JSON.stringify(r.rows));
  r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ wo: 'clear' })]); ok('search: never written off leaves it out', (r.rows || []).length > 0 && !r.rows.some((x) => Number(x.id) === W));
  await c.query(`update lots set write_off_status = 'none' where id = ${W}`);

  // ---- damage map ----
  r = await as('ADM', `insert into lot_flaws (lot_id, title, zone) values (${L4}, 'Stone chip', 'bonnet') returning id`); ok('damage map: a flaw pinned to the bonnet', !!r.rows?.[0]?.id, r.error);
  r = await as('ADM', `insert into lot_flaws (lot_id, title, zone) values (${L4}, 'Dent', 'wing')`); ok('damage map: only known parts', !!r.error);

  // ---- live auction ----
  r = await as('A', `insert into sales (slug, title, published, mode, starts_at) values ('live-nope', 'Nope', true, 'live', now())`); ok("live: members can't create sales", !!r.error);
  r = await as('ADM', `insert into sales (slug, title, published, mode) values ('live-nostart', 'No start', true, 'live')`); ok('live: a live sale needs a start time', !!r.error);
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, lot_seconds, extend_seconds) values ('live-test-sale', 'Live test', true, 'live', now() + interval '1 hour', 30, 15) returning id`);
  const SA = r.rows?.[0]?.id; ok('live: staff create a live sale', !!SA, r.error);
  r = await as('ADM', `update sales set stream_url = 'https://www.youtube.com/embed/abcDEF123_-' where id = ${SA}`); ok("live: no video stream (the room shows the listing's photos and the seller's video)", r.error?.includes('sales_no_stream'), r.error);
  await as('B', `select place_bid(${L4}, 1500)`);
  r = await as('ADM', `update lots set sale_id = ${SA} where id = ${L4}`); ok("live: a timed auction with bids can't move into a live sale", r.error?.includes('sale_move_bids'), r.error);
  r = await as('ADM', `update lots set sale_id = ${SA} where id in (${L1}, ${L2}, ${L3})`); ok('live: vehicles join the sale', !r.error, r.error);
  r = await as('service', `select id, live_state, sale_order, ends_at > now() + interval '1 hour' later from lots where id in (${L1}, ${L2}, ${L3}) order by sale_order`);
  ok('live: they wait their turn, in order, with an estimated time after the start', r.rows?.length === 3 && r.rows.every((x) => x.live_state === 'waiting' && x.later) && new Set(r.rows.map((x) => x.sale_order)).size === 3, JSON.stringify(r.rows));
  const order = r.rows.map((x) => Number(x.id));
  r = await as('A', `select place_bid(${order[0]}, 2000) r`); ok('live: early bids before the sale', r.rows?.[0]?.r?.status === 'leading' && r.rows[0].r.extended === false, JSON.stringify(r));
  r = await as('anon', `select auction_calendar(21) j`); const cal = r.rows?.[0]?.j;
  ok('calendar: the live sale is on it', (cal?.sales || []).some((x) => x.slug === 'live-test-sale' && x.mode === 'live' && x.count === 3), JSON.stringify(cal?.sales));
  ok('calendar: timed closings counted by day', Array.isArray(cal?.days) && cal.days.length > 0 && cal.days.every((d) => typeof d.timed === 'number'), JSON.stringify(cal?.days?.slice(0, 2)));
  r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ how: 'live' })]); ok('search: live auction vehicles', r.rows?.length === 3, JSON.stringify(r.rows));
  r = await as('A', `select admin_live_start(${SA})`); ok("live: only staff run the sale", r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_live_next(${SA})`); ok('live: start before the next vehicle', r.error?.includes('sale_not_started'), r.error);
  r = await as('ADM', `select admin_live_start(${SA})`); ok("live: a live auction can't start until the auctioneer is named (shown for the whole auction)", r.error?.includes('auctioneer_needed'), r.error);
  await as('ADM', `update sales set auctioneer = 'Pat Gavel' where id = ${SA}`);
  r = await as('ADM', `select admin_live_start(${SA})`); ok('live: never before its published start time', r.error?.includes('sale_early') && r.error.includes('(Brisbane time)'), r.error);
  await c.query(`update sales set starts_at = now() - interval '1 second' where id = ${SA}`);
  r = await as('ADM', `select admin_live_start(${SA}) id`); ok('live: the sale starts with the first vehicle', Number(r.rows?.[0]?.id) === order[0], JSON.stringify(r));
  r = await as('service', `select l.live_state, l.extend_seconds, l.ends_at < now() + interval '31 seconds' soon, s.live_status, s.current_lot_id from lots l join sales s on s.id = l.sale_id where l.id = ${order[0]}`);
  ok('live: the vehicle is up with a short countdown', r.rows?.[0]?.live_state === 'open' && r.rows[0].soon && r.rows[0].extend_seconds === 15 && r.rows[0].live_status === 'running' && Number(r.rows[0].current_lot_id) === order[0], JSON.stringify(r.rows));
  r = await as('ADM', `select admin_live_start(${SA})`); ok("live: can't start twice", r.error?.includes('sale_started'), r.error);
  await c.query(`update sales set starts_at = now() + interval '1 hour' where id = ${SA}`);
  r = await as('service', `select bool_and(ends_at < now() + interval '10 minutes') x, count(*)::int n from lots where sale_id = ${SA} and live_state = 'waiting'`);
  ok('live: once it has started, the times for the vehicles still to come count from now', r.rows?.[0]?.x === true && r.rows[0].n === 2, JSON.stringify(r.rows));
  r = await as('ADM', `update sales set mode = 'timed' where id = ${SA}`); ok("live: can't switch to timed while it runs", r.error?.includes('sale_running'), r.error);
  await c.query(`update lots set buy_now_price = 900000 where id = ${order[0]}`);
  r = await as('B', `select buy_now(${order[0]})`); ok('live: no Buy Now while the vehicle is up', r.error?.includes('buy_now_unavailable'), r.error);
  await c.query(`update lots set ends_at = now() + interval '5 seconds' where id = ${order[0]}`);
  r = await as('B', `select place_bid(${order[0]}, 3000)`); ok("live: no bid in the room until the auction's conditions are accepted", r.error?.includes('enter_first'), r.error);
  r = await as('anon', `select enter_sale(${SA})`); ok('live: only members accept the conditions', !!r.error);
  r = await as('B', `select enter_sale(${SA}) t`); ok('live: B accepts the conditions on entering the room', !!r.rows?.[0]?.t, r.error);
  r = await as('service', `select terms_version from sale_entries where sale_id = ${SA} and user_id = '${U.B}'`); ok('live: recorded with the version of the terms', r.rows?.[0]?.terms_version === '2026-12-02', JSON.stringify(r.rows));
  r = await as('A', `select count(*)::int n from sale_entries`); ok("live: members see only their own entries", r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  r = await as('B', `insert into sale_entries (sale_id, user_id) values (${SA}, '${U.A}')`); ok('live: entries are written only by enter_sale', !!r.error);
  r = await as('B', `select place_bid(${order[0]}, 3000) r`); ok('live: an online bid in the last seconds', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r));
  r = await as('service', `select ends_at > now() + interval '13 seconds' and ends_at < now() + interval '16 seconds' x from lots where id = ${order[0]}`); ok("live: the countdown resets to the sale's short window", r.rows?.[0]?.x === true, JSON.stringify(r.rows));
  r = await as('A', `select admin_floor_bid(${SA}, '${crnA.deposit_ref}', 5000)`); ok('live: only staff take floor bids', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_floor_bid(${SA}, 'NOBODY1', 5000)`); ok('live: a floor bid needs a real bidder number', r.error?.includes('bidder_not_found'), r.error);
  r = await as('ADM', `select admin_floor_bid(${SA}, '${crnA.deposit_ref.toLowerCase()}', 5000) r`); ok('live: the auctioneer takes a floor bid for a registered member', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r));
  r = await as('service', `select source, bidder_id from bids where lot_id = ${order[0]} order by id desc limit 1`); ok('live: floor bids are marked as floor bids', r.rows?.[0]?.source === 'floor' && r.rows[0].bidder_id === U.A, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_floor_bid(${SA}, '${crnA.bpay_crn}', 5600) r`); ok('live: the BPAY CRN works as a bidder number too', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r));
  r = await as('ADM', `select admin_live_message(${SA}, 'Fair warning')`); ok('live: the auctioneer calls fair warning', !r.error, r.error);
  r = await as('anon', `select live_message from sales where id = ${SA}`); ok('live: everyone sees it', r.rows?.[0]?.live_message === 'Fair warning', JSON.stringify(r.rows));
  r = await as('ADM', `select admin_live_pause(${SA}, null)`); ok('live: pause', !r.error, r.error);
  r = await as('B', `select place_bid(${order[0]}, 9000)`); ok('live: no bids while paused', r.error?.includes('live_paused'), r.error);
  r = await as('service', `select status, live_state from lots where id = ${order[0]}`); await as('service', `select close_due_lots()`);
  r = await as('service', `select status from lots where id = ${order[0]}`); ok("live: the clock doesn't close a paused vehicle", r.rows?.[0]?.status === 'live');
  r = await as('ADM', `select admin_live_resume(${SA})`); ok('live: resume', !r.error, r.error);
  r = await as('service', `select ends_at > now() and ends_at < now() + interval '1 minute' x from lots where id = ${order[0]}`); ok('live: the countdown carries on after the pause', r.rows?.[0]?.x === true);
  r = await as('ADM', `select admin_live_next(${SA})`); ok("live: can't skip a vehicle that's still up", r.error?.includes('live_lot_open'), r.error);
  r = await as('ADM', `select admin_live_time(${SA}, 30) t`); ok('live: more time on the vehicle', !!r.rows?.[0]?.t, r.error);
  r = await as('ADM', `select admin_live_close(${SA}) s`); ok('live: knock it down on the bids it has', r.rows?.[0]?.s === 'sold', JSON.stringify(r));
  r = await as('anon', `select live_message from sales where id = ${SA}`); ok('live: the hammer replaces the last call with the result', r.rows?.[0]?.live_message === 'Sold!', JSON.stringify(r.rows));
  r = await as('service', `select status, live_state, sold_price, winner_id from lots where id = ${order[0]}`);
  ok('live: sold to the highest bidder', r.rows?.[0]?.status === 'sold' && r.rows[0].live_state === 'closed' && Number(r.rows[0].sold_price) === 3100 && r.rows[0].winner_id === U.A, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_sale_order(${SA}, array[${order[2]}, ${order[1]}]::bigint[]) n`); ok('live: staff reorder what is left', r.rows?.[0]?.n === 2, r.error);
  r = await as('ADM', `select admin_live_next(${SA}) id`); ok('live: next vehicle in the new order', Number(r.rows?.[0]?.id) === order[2], JSON.stringify(r));
  await c.query(`update lots set ends_at = now() - interval '1 second' where id = ${order[2]}`);
  await c.query(`update lots set ends_at = now() - interval '1 second' where id = ${order[1]}`);
  await as('service', `select close_due_lots()`);
  r = await as('service', `select id, status, live_state from lots where id in (${order[1]}, ${order[2]}) order by id`);
  const st = Object.fromEntries((r.rows || []).map((x) => [Number(x.id), x]));
  ok('live: a vehicle whose countdown ran out is closed by the clock', st[order[2]]?.status === 'passed' && st[order[2]].live_state === 'closed', JSON.stringify(r.rows));
  ok("live: a vehicle waiting its turn isn't closed, even past its estimate", st[order[1]]?.status === 'live' && st[order[1]].live_state === 'waiting', JSON.stringify(r.rows));
  r = await as('anon', `select live_message from sales where id = ${SA}`); ok('live: closed by the clock, the room still hears the result', r.rows?.[0]?.live_message === 'Passed in: no bids.', JSON.stringify(r.rows));
  r = await as('B', `select place_bid(${order[1]}, 1200) r`); ok('live: early bids still work while it waits', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r));
  r = await as('service', `select live_sweep() n`); ok('live: the clock keeps the sale moving if the console is closed', r.rows?.[0]?.n === 1, JSON.stringify(r));
  r = await as('service', `select live_state, ends_at > now() x from lots where id = ${order[1]}`); ok('live: the last vehicle is up', r.rows?.[0]?.live_state === 'open' && r.rows[0].x, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_live_end(${SA}) n`); ok('live: end the sale', r.rows?.[0]?.n === 1, JSON.stringify(r));
  r = await as('service', `select l.status, s.live_status from lots l join sales s on s.id = l.sale_id where l.id = ${order[1]}`);
  ok('live: what was left closes on its bids, and the sale ends', r.rows?.[0]?.status === 'sold' && r.rows[0].live_status === 'ended', JSON.stringify(r.rows));
  r = await as('ADM', `select admin_live_next(${SA})`); ok("live: nothing more once it's ended", r.error?.includes('sale_ended'), r.error);
  for (const fn of [`place_bid_for('${U.A}', ${L4}, 5000, 'online')`, `close_one_lot(${L4})`, `live_advance(${SA}, null)`, `reveal_tenders(10)`, `live_sweep()`, `live_estimates(${SA})`, `admin_live_due(${SA})`]) {
    r = await as('A', `select ${fn}`); ok(`live: members can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
}

// ---------- depots, the transport in the premium, a change noted at pickup, a sale cancelled after pickup ----------
{
  r = await as('anon', `select name, suburb, state, hours from depots`); ok('depots: everyone can read the active depots', (r.rows || []).length >= 9 && r.rows.every((x) => x.name && x.suburb), JSON.stringify(r.rows?.slice(0, 2)));
  r = await as('anon', `select * from depot_private`); ok('depots: the street address and contacts are private', (r.rows || []).length === 0 || !!r.error);
  r = await as('A', `select * from depot_private`); ok("depots: members can't read them either", (r.rows || []).length === 0 || !!r.error);
  r = await as('ADM', `select count(*)::int n from depot_private`); ok('depots: staff can', r.rows?.[0]?.n >= 9, JSON.stringify(r));
  r = await as('ADM', `insert into depots (name, suburb, state, postcode) values ('X depot', 'Hendra', 'QLD', '4011')`); ok('depots: written only through the server', !!r.error);
  r = await as('service', `insert into depots (name, suburb, state, postcode, hours) values ('Test Depot', 'Hendra', 'QLD', '4011', 'Weekdays') returning id`); const TD = r.rows?.[0]?.id;
  await as('service', `insert into depot_private (depot_id, address, email) values ('${TD}', '9 Test Rd, Hendra QLD 4011', 'test-depot@x.au')`);
  await c.query(`update depots set active = false where id = '${TD}'`);
  r = await as('anon', `select id from depots where id = '${TD}'`); ok('depots: an inactive one is hidden', (r.rows || []).length === 0);
  await c.query(`update depots set active = true where id = '${TD}'`);

  // the transport is in the all-in price, locked when bidding opens (a scheduled listing can still change it)
  await c.query(`insert into lots (id, status, title, start_price, ends_at, depot_id, transport_fee, statutory_warranty) values
    (10940, 'live', 'Depot test car', 1000, now() + interval '3 days', '${TD}', 280, false),
    (10941, 'live', 'Old listing car', 1000, now() + interval '3 days', '${TD}', 500, false),
    (10942, 'scheduled', 'Scheduled car', 1000, now() + interval '3 days', '${TD}', 100, false),
    (10943, 'live', 'Cancelled sale car', 1000, now() + interval '3 days', '${TD}', 200, false),
    (10944, 'live', 'Early cancel car', 1000, now() + interval '3 days', '${TD}', 200, false)`);
  r = await as('service', `select suburb, (fees->>'transport')::numeric t from lots where id = 10940`); ok('depot: a listing takes the depot suburb and locks the transport', r.rows?.[0]?.suburb === 'Hendra' && Number(r.rows[0].t) === 280, JSON.stringify(r.rows));
  r = await as('service', `select lot_price_breakdown(10940, 10000) b`);
  ok('transport: in the all-in price (1.5% + $280, GST on both)', Number(r.rows?.[0]?.b?.premium) === 430 && Number(r.rows[0].b.transport) === 280 && Number(r.rows[0].b.gst) === 43 && Number(r.rows[0].b.total) === 10473, JSON.stringify(r.rows?.[0]?.b));
  r = await as('service', `select price_breakdown_with(10000, '{"premium_rate": 0.1, "admin_fee": 99}'::jsonb) b`); ok('transport: none unless a listing has it', Number(r.rows?.[0]?.b?.transport) === 0 && Number(r.rows[0].b.premium) === 1000, JSON.stringify(r.rows?.[0]?.b));
  await c.query(`update lots set fees = fees - 'transport' where id = 10941`);
  r = await as('service', `select lot_price_breakdown(10941, 10000) b`); ok('transport: a listing that went live before transport was in the premium carries none', Number(r.rows?.[0]?.b?.transport) === 0, JSON.stringify(r.rows?.[0]?.b));
  r = await as('ADM', `update lots set transport_fee = 150 where id = 10942`); r = await as('service', `select (fees->>'transport')::numeric t from lots where id = 10942`);
  ok('transport: a scheduled listing takes a new amount', Number(r.rows?.[0]?.t) === 150, JSON.stringify(r.rows));
  await c.query(`update lots set status = 'live' where id = 10942`);
  r = await as('ADM', `update lots set transport_fee = 200 where id = 10942`); ok('transport: locked once bidding opens', r.error?.includes('transport_locked'), r.error);

  // the depot moves: its listings follow, and bidders are told (a correction)
  await as('service', `update depots set suburb = 'Pinkenba', postcode = '4008' where id = '${TD}'`);
  r = await as('service', `select suburb, postcode from lots where id = 10940`); ok('depot: listings follow a depot that moves', r.rows?.[0]?.suburb === 'Pinkenba' && r.rows[0].postcode === '4008', JSON.stringify(r.rows));
  r = await as('service', `select label, before, after from lot_corrections where lot_id = 10940`); ok('depot: shown as a correction on a live listing', r.rows?.some((x) => x.label === 'Collect from' && x.before === 'Hendra' && x.after === 'Pinkenba'), JSON.stringify(r.rows));
  r = await as('ADM', `update lots set statutory_warranty = true where id = 10940`);
  r = await as('service', `select count(*)::int n from lot_corrections where lot_id = 10940 and field = 'statutory_warranty'`); ok('statutory warranty: a change on a live listing is a correction', r.rows?.[0]?.n === 1);

  // the driver notes a change at pickup: the buyer goes ahead (or cancels for a refund) before collecting
  const paid = async (lot, price) => {
    const id = (await c.query(`select create_invoice(${lot}, '${U.A}', ${price}, 'auction') id`)).rows[0].id;
    await c.query(`update lots set status = 'sold', winner_id = '${U.A}', sold_price = ${price} where id = ${lot}`);
    await c.query(`update invoices set status = 'paid', paid_at = now() where id = '${id}'`);
    return { inv: id, job: (await c.query(`select id from transport_jobs where invoice_id = '${id}'`)).rows[0]?.id };
  };
  const P1 = await paid(10940, 9000);
  r = await as('service', `select transport, premium from invoices where id = '${P1.inv}'`); ok('transport: on the invoice', Number(r.rows?.[0]?.transport) === 280 && Number(r.rows[0].premium) === 420, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_transport('${P1.job}', 'picked_up', '{"ok": false}')`); ok('pickup: a change needs a note for the buyer', r.error?.includes('transport_note'), r.error);
  r = await as('ADM', `select admin_transport('${P1.job}', 'picked_up', '{"ok": false, "note": "A crack in the windscreen that the photos do not show."}') s`); ok('pickup: picked up with a change noted', r.rows?.[0]?.s === 'picked_up', r.error);
  r = await as('service', `select body from outbox where dedupe_key like 'transport-change:${P1.job}%' limit 1`);
  ok('pickup: the buyer is told what changed and can cancel for a full refund', /crack in the windscreen/.test(r.rows?.[0]?.body || '') && /full refund/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('A', `select condition_ok, condition_note from invoice_transport('${P1.inv}')`); ok('pickup: the change is on their invoice', r.rows?.[0]?.condition_ok === false && /windscreen/.test(r.rows[0].condition_note), JSON.stringify(r.rows));
  await as('ADM', `select admin_transport('${P1.job}', 'at_depot', '{}')`);
  r = await as('A', `select transfer_submit('${P1.inv}', 'unregistered', 'carrier', '', '{}') s`); ok('transfer: the unregistered paperwork is done', r.rows?.[0]?.s === 'complete', r.error);
  r = await as('service', `select collect_by is null c from invoices where id = '${P1.inv}'`); ok('collection: no window while the buyer decides about the change', r.rows?.[0]?.c === true, JSON.stringify(r.rows));
  r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${P1.inv}', 10940, '${U.A}', 'Mon', 'Morning')`);
  ok("collection: not until the buyer has answered", r.error?.includes('change_not_answered'), r.error);
  r = await as('B', `select transport_decision('${P1.inv}', true)`); ok("pickup: only the buyer decides", r.error?.includes('not_found'), r.error);
  r = await as('A', `select transport_decision('${P1.inv}', true) d`); ok('pickup: the buyer goes ahead', r.rows?.[0]?.d === 'proceed', r.error);
  r = await as('A', `select transport_decision('${P1.inv}', false) d`); ok('pickup: the answer stands once given', r.rows?.[0]?.d === 'proceed', r.error);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.ADM}' and title like 'Buyer is going ahead:%'`); ok('pickup: our team hears the answer', r.rows?.[0]?.n >= 1);
  r = await as('service', `select collect_by > now() c from invoices where id = '${P1.inv}'`); ok('collection: the window starts once they go ahead', r.rows?.[0]?.c === true, JSON.stringify(r.rows));
  r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${P1.inv}', 10940, '${U.A}', 'Mon', 'Morning') returning id`);
  ok('collection: now it can be booked', !!r.rows?.[0]?.id, r.error);

  // a sale cancelled after pickup: our team arranges the vehicle's return; before pickup, the pickup is cancelled
  const P2 = await paid(10943, 5000);
  await as('ADM', `select admin_transport('${P2.job}', 'book', $1::jsonb)`, [JSON.stringify({ day: (await c.query(`select ((now() at time zone 'Australia/Brisbane')::date + 2)::text d`)).rows[0].d, window: 'day' })]);
  await as('ADM', `select admin_transport('${P2.job}', 'picked_up', '{"ok": true}')`);
  r = await as('ADM', `select admin_transport('${P2.job}', 'returned', '{}')`); ok("pickup: only a cancelled sale goes back to the seller", r.error?.includes('transport_step'), r.error);
  await as('service', `update invoices set status = 'cancelled', cancel_reason = 'not_buyer_fault: test' where id = '${P2.inv}'`);
  r = await as('service', `select status, sale_cancelled_at is not null x from transport_jobs where id = '${P2.job}'`); ok('pickup: a sale cancelled after pickup is flagged', r.rows?.[0]?.status === 'picked_up' && r.rows[0].x, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.ADM}' and title like 'Sale cancelled after pickup:%'`); ok('pickup: our team is told to arrange the return', r.rows?.[0]?.n >= 1);
  r = await as('ADM', `select admin_transport('${P2.job}', 'returned', '{"note": "Back with the seller"}') s`); ok('pickup: returned to the seller', r.rows?.[0]?.s === 'returned', r.error);
  const P3 = await paid(10944, 5000);
  r = await as('ADM', `select admin_transport('${P3.job}', 'cancel', '{}')`); ok('pickup: cancelling needs a reason', r.error?.includes('transport_note'), r.error);
  await as('service', `update invoices set status = 'cancelled', cancel_reason = 'not_buyer_fault: test' where id = '${P3.inv}'`);
  r = await as('service', `select status from transport_jobs where id = '${P3.job}'`); ok('pickup: a sale cancelled before pickup cancels the pickup', r.rows?.[0]?.status === 'cancelled', JSON.stringify(r.rows));
  for (const fn of [`collection_ready('${P1.inv}')`, `transport_on_cancel()`]) {
    r = await as('A', `select ${fn}`); ok(`pickup: members can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
}

// ---------- live auctions only, like Turners Live: an estimate on every listing, early bids that can be withdrawn,
// sold under the hammer or passed in (nothing referred, no offers, no Buy Now), the seller lowering their reserve ----------
{
  await c.query(`update settings set value = value || '{"live_only": true}' where key = 'auction'`);
  await c.query(`update settings set value = value || '{"pay_mode": "transfer"}' where key = 'fees'`);
  r = await as('anon', `select live_only() x`); ok('live only: the switch is on, and anyone can read it', r.rows?.[0]?.x === true, r.error);
  U.X = '7e7e7e7e-0000-4000-8000-00000000007e';
  await c.query(`insert into auth.users (id, email) values ('${U.X}', 'xan@x.au')`);
  await c.query(`update profiles set details_done=true, first_name='Xan', last_name='Xavier', dob='1981-03-03', mobile='0477777001', mobile_verified=true, id_status='verified', terms_version='2026-12-02' where id='${U.X}'`);
  await c.query(`update settings set value = value || '{"require_checks": false}' where key = 'selling'`);
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, lot_seconds, extend_seconds, auctioneer) values ('lo-thursday', 'Thursday night live', true, 'live', now() + interval '2 days', 30, 15, 'Pat Gavel') returning id`);
  const LS = r.rows?.[0]?.id; ok('live only: staff create a live auction', !!LS, r.error);
  const [E1, E4, E2, E3] = (await c.query(`select nextval('lot_number_seq')::bigint id from generate_series(1, 4)`)).rows.map((x) => Number(x.id));
  for (const [id, t] of [[E1, 'Live only ute'], [E4, 'Live only wagon'], [E2, 'Live only van'], [E3, 'Live only hatch']]) {
    await c.query(`insert into lots (id, status, title, category, start_price, ends_at, registration, method) values (${id}, 'draft', '${t}', 'cars', 1000, now() + interval '7 days', 'unregistered', 'auction')`);
  }
  await c.query(`insert into lot_private (lot_id, reserve_price) values (${E1}, 9500), (${E4}, 9500), (${E2}, 9500), (${E3}, null)`);
  await c.query(`update lots set seller_id = '${U.S}' where id = ${E4}`);

  // publishing: a live auction, no tender or Buy Now, an estimate with its basis
  await as('ADM', `update lots set method = 'tender' where id = ${E1}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${E1}`); ok('live only: a tender can\'t be published', r.error?.includes('from a tender to an auction'), r.error);
  await as('ADM', `update lots set method = 'auction', buy_now_price = 15000 where id = ${E1}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${E1}`); ok('live only: no Buy Now', r.error?.includes('Remove the Buy Now price'), r.error);
  await as('ADM', `update lots set buy_now_price = null where id = ${E1}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${E1}`); ok('live only: it must be in a live auction', r.error?.includes('live auction it will be offered in'), r.error);
  for (const id of [E1, E4, E2, E3]) await as('ADM', `update lots set sale_id = ${LS} where id = ${id}`);
  r = await as('service', `select id, live_state, sale_order from lots where id in (${E1}, ${E4}, ${E2}, ${E3}) order by sale_order`);
  ok('live only: they wait their turn in the order they joined', r.rows?.map((x) => Number(x.id)).join() === [E1, E4, E2, E3].join() && r.rows.every((x) => x.live_state === 'waiting'), JSON.stringify(r.rows));
  r = await as('ADM', `update lots set status = 'live' where id = ${E1}`); ok('live only: an estimate is needed', r.error?.includes('auction estimate'), r.error);
  r = await as('ADM', `update lots set estimate_low = 10000, estimate_high = 20000 where id = ${E1}`); ok('estimate: no wider than 25% (or $1,000)', r.error?.includes('lots_estimate_range'), r.error);
  r = await as('ADM', `update lots set estimate_low = 9000, estimate_high = 11000 where id = ${E1}`); ok("estimate: the low end can't be below the seller's reserve", r.error?.includes('estimate_rule') && r.error?.includes('$9,500'), r.error);
  r = await as('ADM', `update lots set estimate_low = 10000, estimate_high = 12500 where id = ${E1}`); ok('estimate: low and high set', !r.error, r.error);
  r = await as('ADM', `update lot_private set reserve_price = 11000 where lot_id = ${E1}`); ok("estimate: the reserve can't go above the low estimate", r.error?.includes('estimate_rule'), r.error);
  r = await as('ADM', `update lots set status = 'live' where id = ${E1}`); ok('estimate: what it is based on must be written down', r.error?.includes('based on'), r.error);
  await as('ADM', `update lot_private set estimate_basis = 'Three similar utes sold at auction in September 2026: $10,200, $11,500 and $12,100' where lot_id = ${E1}`);
  r = await as('service', `select estimate_by, estimate_at is not null t from lot_private where lot_id = ${E1}`); ok('estimate: who wrote the basis, and when, is kept', r.rows?.[0]?.estimate_by === U.ADM && r.rows[0].t, JSON.stringify(r.rows));
  r = await as('ADM', `update lots set status = 'live' where id = ${E1}`); ok('live only: publishes with an estimate in a live auction', !r.error, r.error);
  r = await as('anon', `select estimate_low, estimate_high from lots where id = ${E1}`); ok('estimate: public', Number(r.rows?.[0]?.estimate_low) === 10000 && Number(r.rows[0].estimate_high) === 12500, JSON.stringify(r.rows));
  r = await as('anon', `select estimate_basis from lot_private where lot_id = ${E1}`); ok('estimate: its basis stays private', (r.rows || []).length === 0);
  for (const [id, lo, hi] of [[E4, 9500, 11000], [E2, 9500, 11000], [E3, 5000, 6000]]) {
    await as('ADM', `update lots set estimate_low = ${lo}, estimate_high = ${hi} where id = ${id}`);
    await as('ADM', `update lot_private set estimate_basis = 'Recent sales of the same model and year on our results page' where lot_id = ${id}`);
    r = await as('ADM', `update lots set status = 'live' where id = ${id}`); ok(`live only: lot ${id} published`, !r.error, r.error);
  }
  r = await as('service', `select body from outbox where dedupe_key like 'live:${E4}%' limit 1`); ok('seller: told the auction day, early bids, and that they can lower the reserve', /live auction on/.test(r.rows?.[0]?.body || '') && /lower your reserve/.test(r.rows[0].body), r.rows?.[0]?.body);

  // early bids, withdrawn until the hammer falls
  r = await as('A', `select place_bid(${E1}, 9000) r`); ok('early bid: A', r.rows?.[0]?.r?.status === 'leading' && Number(r.rows[0].r.current_bid) === 1000, JSON.stringify(r));
  r = await as('B', `select place_bid(${E1}, 8000) r`); ok('early bid: B is outbid by A', r.rows?.[0]?.r?.status === 'outbid' && Number(r.rows[0].r.current_bid) === 8250, JSON.stringify(r));
  r = await as('B', `select withdraw_bid(${E1}) j`); ok('withdraw: B takes their early bid back', !r.error, r.error);
  r = await as('anon', `select current_bid, bid_count, leader_id is not null l from lots where id = ${E1}`);
  ok('withdraw: the price is worked out as if B never bid', Number(r.rows?.[0]?.current_bid) === 1000 && r.rows[0].bid_count === 1, JSON.stringify(r.rows));
  r = await as('B', `select withdraw_bid(${E1})`); ok('withdraw: nothing left to withdraw', r.error?.includes('no_bids'), r.error);
  r = await as('service', `select reason, removed_by from bid_removals where lot_id = ${E1} and bidder_id = '${U.B}'`); ok('withdraw: recorded as the bidder\'s own', r.rows?.[0]?.removed_by === U.B && /before the vehicle was offered/.test(r.rows[0].reason), JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.B}' and title like 'Your bid on the Live only ute was withdrawn'`); ok('withdraw: the bidder gets a confirmation', r.rows?.[0]?.n === 1);
  await as('A', `select withdraw_bid(${E1})`);
  r = await as('anon', `select current_bid, bid_count, leader_id from lots where id = ${E1}`); ok('withdraw: the last bidder out leaves no bids', Number(r.rows?.[0]?.current_bid) === 0 && r.rows[0].bid_count === 0 && r.rows[0].leader_id === null, JSON.stringify(r.rows));
  await as('A', `select place_bid(${E1}, 9000)`);
  r = await as('B', `select place_bid(${E1}, 9600) r`); ok('early bid: a maximum over the reserve jumps to it', r.rows?.[0]?.r?.status === 'leading' && Number(r.rows[0].r.current_bid) === 9500, JSON.stringify(r));
  const seedTimed = (await c.query(`select id from lots where status = 'live' and live_state is null and method = 'auction' limit 1`)).rows[0]?.id;
  r = await as('A', `select withdraw_bid(${seedTimed})`); ok('withdraw: only in a live auction', r.error?.includes('withdraw_closed'), r.error);

  // the seller lowers their reserve before the vehicle is offered (no higher, and only the seller)
  await as('A', `select place_bid(${E4}, 9000)`); await as('B', `select place_bid(${E4}, 8500)`);
  r = await as('S', `select seller_lot_reserve(${E4}) j`); ok('seller: sees their own reserve', Number(r.rows?.[0]?.j?.reserve) === 9500, JSON.stringify(r));
  r = await as('A', `select seller_lot_reserve(${E4})`); ok("seller: nobody else sees it", r.error?.includes('forbidden'), r.error);
  r = await as('S', `select seller_set_reserve(${E4}, 9600)`); ok("seller: a reserve can't be raised", r.error?.includes('only be lowered'), r.error);
  r = await as('A', `select seller_set_reserve(${E4}, 1000)`); ok("seller: only the seller lowers it", r.error?.includes('forbidden'), r.error);
  r = await as('S', `select seller_set_reserve(${E4}, 9200) j`); ok('seller: lowers the reserve', Number(r.rows?.[0]?.j?.reserve) === 9200 && r.rows[0].j.reserve_met === false, JSON.stringify(r));
  r = await as('service', `select action, amount, via from seller_decisions where lot_id = ${E4}`); ok("seller: the change is recorded as the seller's instruction", r.rows?.[0]?.action === 'lower_reserve' && Number(r.rows[0].amount) === 9200 && r.rows[0].via === 'portal', JSON.stringify(r.rows));
  r = await as('S', `select place_bid(${E4}, 20000)`); ok("seller: still can't bid on their own vehicle", r.error?.includes('own_vehicle'), r.error);

  // early bids on E2 and E3; a correction to E3 holds it back 24 hours
  await as('A', `select place_bid(${E2}, 9000)`); await as('B', `select place_bid(${E2}, 8500)`);
  await as('A', `select place_bid(${E3}, 3000)`);
  // the hour-before reminder for a watched vehicle in a live auction: "up in about an hour", with the live room
  await c.query(`insert into watchlist (user_id, lot_id, remind) values ('${U.X}', ${E2}, true) on conflict (user_id, lot_id) do update set remind = true, reminded_at = null`);
  await c.query(`update lots set ends_at = now() + interval '30 minutes' where id = ${E2}`);
  await as('service', `select queue_ending_reminders(100)`);
  r = await as('service', `select title, link from notifications where user_id = '${U.X}' and kind = 'ending'`);
  ok('reminder: a watched vehicle in a live auction is "up in about an hour", with a link to the room', r.rows?.length === 1 && r.rows[0].title === 'Up in about an hour: Live only van' && r.rows[0].link === '/live/lo-thursday', JSON.stringify(r.rows));
  await as('service', `select live_estimates(${LS})`);
  r = await as('ADM', `update lots set estimate_low = 4500, estimate_high = 5500 where id = ${E3}`); ok('correction: the estimate changed on a listed vehicle', !r.error, r.error);
  r = await as('anon', `select label, before, after from lot_corrections where lot_id = ${E3} order by label`);
  ok('correction: shown on the listing, in dollars', r.rows?.length === 2 && r.rows[0].label === 'Estimate (high)' && r.rows[1].before === '$5,000' && r.rows[1].after === '$4,500', JSON.stringify(r.rows));
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title like 'Correction to a vehicle you bid on: Live only hatch' order by created_at desc limit 1`);
  ok("correction: early bidders hear it won't be offered for 24 hours, and that they can withdraw", /won't be offered until at least 24 hours/.test(r.rows?.[0]?.body || '') && /withdraw your early bid/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select live_state, ends_at < now() + interval '3 days' x from lots where id = ${E3}`); ok("correction: it keeps its place (its time isn't pushed out)", r.rows?.[0]?.live_state === 'waiting' && r.rows[0].x === true, JSON.stringify(r.rows));
  await c.query(`update lots set buy_now_price = 20000 where id = ${E3}`);
  r = await as('B', `select buy_now(${E3})`); ok('live only: Buy Now refused', r.error?.includes('buy_now_unavailable'), r.error);
  await c.query(`update lots set buy_now_price = null where id = ${E3}`);

  // the auction, at its published start time
  r = await as('ADM', `select admin_live_start(${LS})`); ok('auction: never before its published start time', r.error?.includes('sale_early'), r.error);
  await c.query(`update sales set starts_at = now() - interval '1 second' where id = ${LS}`);
  r = await as('ADM', `select admin_live_start(${LS}) id`); ok('auction: starts with the first vehicle', Number(r.rows?.[0]?.id) === E1, JSON.stringify(r));
  r = await as('X', `select place_bid(${E1}, 10000)`); ok('auction: the conditions come first', r.error?.includes('enter_first'), r.error);
  await as('X', `select enter_sale(${LS})`);
  r = await as('X', `select place_bid(${E1}, 10000) r`); ok('auction: a live bid', r.rows?.[0]?.r?.status === 'leading' && Number(r.rows[0].r.current_bid) === 9850, JSON.stringify(r));
  await c.query(`update lots set ends_at = now() + interval '2 seconds' where id = ${E1}`);
  r = await as('X', `select withdraw_bid(${E1}) j`); ok('auction: a live bid withdrawn before the hammer', r.rows?.[0]?.j?.leader_changed === true && Number(r.rows[0].j.current_bid) === 9500, JSON.stringify(r));
  r = await as('service', `select leader_id, ends_at > now() + interval '13 seconds' x from lots where id = ${E1}`); ok('auction: the previous bidder is back in front, and the room gets time to answer', r.rows?.[0]?.leader_id === U.B && r.rows[0].x === true, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.B}' and title like 'You''re the highest bidder again on the Live only ute'`); ok('auction: and is told', r.rows?.[0]?.n === 1);
  r = await as('ADM', `select admin_live_close(${LS}) s`); ok('auction: sold under the hammer', r.rows?.[0]?.s === 'sold', JSON.stringify(r));
  r = await as('anon', `select live_message from sales where id = ${LS}`); ok('hammer: the room is told "Sold!"', r.rows?.[0]?.live_message === 'Sold!', JSON.stringify(r.rows));
  r = await as('service', `select status, sold_price, winner_id, sold_via from lots where id = ${E1}`); ok('auction: to the highest bidder, at their bid', r.rows?.[0]?.status === 'sold' && Number(r.rows[0].sold_price) === 9500 && r.rows[0].winner_id === U.B && r.rows[0].sold_via === 'auction', JSON.stringify(r.rows));
  r = await as('B', `select withdraw_bid(${E1})`); ok("withdraw: not once the hammer has fallen", r.error?.includes('withdraw_closed'), r.error);

  r = await as('ADM', `select admin_live_next(${LS}) id`); ok('auction: the next vehicle', Number(r.rows?.[0]?.id) === E4, JSON.stringify(r));
  r = await as('anon', `select live_message from sales where id = ${LS}`); ok('hammer: the call clears when the next vehicle is up', r.rows?.[0]?.live_message === null, JSON.stringify(r.rows));
  r = await as('A', `select admin_live_reserve(${LS}, 8900)`); ok('auctioneer: only staff record the seller\'s instruction', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_live_reserve(${LS}, 8900) j`); ok("auctioneer: records the seller's instruction to lower the reserve; the leader's max covers it", Number(r.rows?.[0]?.j?.current_bid) === 8900 && r.rows[0].j.reserve_met === true, JSON.stringify(r));
  r = await as('service', `select via from seller_decisions where lot_id = ${E4} order by created_at desc limit 1`); ok('auctioneer: recorded as given through us', r.rows?.[0]?.via === 'admin', JSON.stringify(r.rows));
  r = await as('A', `select admin_live_due(${LS})`); ok('hammer: only staff knock a vehicle down', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_live_due(${LS}) s`); ok('hammer: not while the countdown is still running', !r.error && r.rows?.[0]?.s === null, JSON.stringify(r));
  r = await as('service', `select status, live_state from lots where id = ${E4}`); ok('hammer: so it stays open', r.rows?.[0]?.status === 'live' && r.rows[0].live_state === 'open', JSON.stringify(r.rows));
  await c.query(`update lots set ends_at = now() - interval '1 second' where id = ${E4}`);
  r = await as('ADM', `select admin_live_due(${LS}) s`); ok('auction: sold once the reserve was lowered, when its countdown ran out', r.rows?.[0]?.s === 'sold', JSON.stringify(r));
  r = await as('ADM', `select admin_live_due(${LS}) s`); ok('hammer: only once', !r.error && r.rows?.[0]?.s === null, JSON.stringify(r));

  // the auctions after this one: tomorrow's is too soon to relist into, an unpublished one doesn't count
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, lot_seconds, extend_seconds, auctioneer) values
    ('lo-next', 'Next Thursday live', true, 'live', now() + interval '9 days', 30, 15, 'Pat Gavel'),
    ('lo-soon', 'Tomorrow live', true, 'live', now() + interval '1 day', 30, 15, 'Pat Gavel'),
    ('lo-hidden', 'Not published yet', false, 'live', now() + interval '5 days', 30, 15, 'Pat Gavel') returning id, slug`);
  const NEXT = Number(r.rows?.find((x) => x.slug === 'lo-next')?.id); ok('relist: later live auctions to relist into', NEXT > 0, r.error);
  await c.query(`update lots set seller_id = '${U.S}' where id in (${E2}, ${E3})`);
  await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${E3}, '${U.S}', 'test', 'Sam Seller', now() - interval '85 days', '{}', '{}', '{"title":"test"}', now(), now())`);
  r = await as('ADM', `select admin_live_next(${LS}) id`); ok('auction: the third vehicle', Number(r.rows?.[0]?.id) === E2, JSON.stringify(r));
  r = await as('ADM', `select admin_live_close(${LS}) s`); ok('auction: below the reserve it is passed in, never referred to the seller', r.rows?.[0]?.s === 'passed', JSON.stringify(r));
  r = await as('anon', `select live_message from sales where id = ${LS}`); ok('hammer: the room is told it was passed in', r.rows?.[0]?.live_message === 'Passed in: below the reserve.', JSON.stringify(r.rows));
  r = await as('service', `select status, decision_by, (select count(*)::int from invoices where lot_id = ${E2}) inv from lots where id = ${E2}`);
  ok('passed in: no sale, no decision window, no invoice', r.rows?.[0]?.status === 'passed' && r.rows[0].decision_by === null && r.rows[0].inv === 0, JSON.stringify(r.rows));
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select title, body from notifications where user_id = '${U.A}' and title = 'You were the highest bidder on the Live only van'`);
  ok('passed in: the highest bidder is told one of our sales consultants will be in touch, and nothing is promised in between', r.rows?.length === 1 && /One of our sales consultants will be in touch about it, including whether it'll be offered at a later auction/.test(r.rows[0].body) && /don't owe anything/.test(r.rows[0].body), JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id in ('${U.A}', '${U.B}') and title = 'The Live only van was passed in'`); ok('passed in: the other bidders are told nobody owes anything', r.rows?.[0]?.n === 1);
  r = await as('service', `select id, status, sale_id, live_state, fees, estimate_low, estimate_high, bid_count, p.estimate_basis, p.reserve_price from lots left join lot_private p on p.lot_id = lots.id where relisted_from = ${E2}`);
  const RL = Number(r.rows?.[0]?.id);
  ok('relist: passed in, it goes straight into the next live auction far enough ahead (not tomorrow\'s, not an unpublished one), as a draft', r.rows?.length === 1 && r.rows[0].status === 'draft' && Number(r.rows[0].sale_id) === NEXT && r.rows[0].live_state === 'waiting', JSON.stringify(r.rows));
  ok("relist: it doesn't carry the old auction's fees, bids or estimate (a fresh one, with fresh grounds), but keeps the reserve", r.rows?.[0]?.fees === null && r.rows[0].estimate_low === null && r.rows[0].estimate_high === null && r.rows[0].estimate_basis === null && Number(r.rows[0].reserve_price) === 9500 && r.rows[0].bid_count === 0, JSON.stringify(r.rows));
  r = await as('service', `select to_addr, title, body, link from outbox where dedupe_key like 'passed-followup:${E2}%' and kind = 'staff'`);
  ok("passed in: the consultant (or the admins) gets the highest bidder's details to follow up", (r.rows || []).length >= 1 && r.rows.every((x) => /0411111111/.test(x.body) && /below the seller's reserve of \$9,500/.test(x.body)), JSON.stringify(r.rows));
  ok("passed in: and whether it can be sold after the auction (not without a state on it)", (r.rows || []).length >= 1 && r.rows.every((x) => /It can't be sold after the auction: Record the vehicle's state first/.test(x.body) && /the bidder can leave an early bid on it/.test(x.body)), JSON.stringify(r.rows));
  ok('relist: and the relist, with what to do before it goes live', (r.rows || []).length >= 1 && r.rows.every((x) => x.body.includes(`relisted as lot ${RL} (a draft) for Next Thursday live`) && /fresh estimate/.test(x.body) && /fresh PPSR search/.test(x.body) && x.link === `/admin/lots/${RL}`), JSON.stringify(r.rows));
  r = await as('service', `select body from outbox where dedupe_key like 'seller-passed:${E2}%' limit 1`);
  ok("relist: the seller hears it's going into the next live auction, and that they can say no for free", /It was passed in at \$\d/.test(r.rows?.[0]?.body || '') && /We're offering it again in our live auction on/.test(r.rows[0].body) && /there's no fee/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('A', `select make_offer(${E2}, 9400)`); ok('live only: no offers after the auction', r.error?.includes('offers_closed'), r.error);
  r = await as('ADM', `select admin_accept(${E2}, null)`); ok("live only: staff can't accept a bid after the auction", r.error?.includes('live_only'), r.error);
  r = await as('S', `select seller_decide(${E4}, 'accept_referral', null)`); ok("live only: sellers can't accept a bid after the auction", r.error?.includes('live_only'), r.error);
  r = await as('ADM', `select admin_offer_next_bidder(${E2}, 24, true)`); ok('live only: no second-chance offers', r.error?.includes('live_only'), r.error);
  r = await as('A', `select respond_second_chance(gen_random_uuid(), true)`); ok("live only: a second-chance offer can't be accepted", r.error?.includes('live_only'), r.error);

  r = await as('ADM', `select admin_live_next(${LS}, ${E3})`); ok("auction: a vehicle corrected in the last 24 hours can't be offered", r.error?.includes('corrected_recently'), r.error);
  r = await as('ADM', `select admin_live_next(${LS}) id`); ok('auction: nothing else can be offered, so the sale ends', r.rows?.[0]?.id === null, JSON.stringify(r));
  r = await as('service', `select l.status, l.live_state, s.live_status from lots l join sales s on s.id = l.sale_id where l.id = ${E3}`);
  ok("auction: what wasn't offered is passed in, not sold on its early bids", r.rows?.[0]?.status === 'passed' && r.rows[0].live_state === 'closed' && r.rows[0].live_status === 'ended', JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and title = 'The Live only hatch wasn''t offered'`); ok("auction: its early bidders are told", r.rows?.[0]?.n === 1);
  r = await as('service', `select status, sale_id, not_offered, (select not_offered from lots where id = ${E3}) was from lots where relisted_from = ${E3}`);
  ok("relist: what wasn't offered is relisted too, but not into an auction after the seller's authority ends", r.rows?.length === 1 && r.rows[0].status === 'draft' && r.rows[0].sale_id === null, JSON.stringify(r.rows));
  ok("passed in: a vehicle not offered says so (and its relist starts afresh)", r.rows?.[0]?.was === true && r.rows[0].not_offered === false, JSON.stringify(r.rows));
  r = await as('service', `select body from outbox where dedupe_key like 'passed-followup:${E3}%' limit 1`);
  ok("relist: the consultant hears it wasn't offered, and when the seller's authority ends", /wasn't offered before the auction finished/.test(r.rows?.[0]?.body || '') && /not yet in an auction/.test(r.rows[0].body) && /authority to sell ends on/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select body from outbox where dedupe_key like 'seller-not-offered:${E3}%' limit 1`);
  ok("relist: and the seller that it's going into the next auction (date to come)", /we'll tell you the date/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.A}' and title = 'The Live only hatch was passed in'`); ok("auction: and aren't told twice", r.rows?.[0]?.n === 0);

  // the seller doesn't want it offered again: free while the relist is a draft
  r = await as('A', `select seller_decline_relist(${RL})`); ok("relist: only the seller can say no", r.error?.includes('forbidden'), r.error);
  r = await as('anon', `select seller_decline_relist(${RL})`); ok("relist: not without signing in", !!r.error);
  r = await as('S', `select seller_decline_relist(${RL}) id`); ok('relist: the seller says no', Number(r.rows?.[0]?.id) === E2, r.error);
  r = await as('service', `select (select status from lots where id = ${RL}) st, (select string_agg(action || '/' || via, ',') from seller_decisions where lot_id = ${E2}) d,
    (select count(*)::int from outbox where dedupe_key like 'relist-declined:${E2}%') m`);
  ok('relist: the draft is cancelled, the decision recorded and the consultant told', r.rows?.[0]?.st === 'cancelled' && r.rows[0].d === 'decline_relist/portal' && r.rows[0].m >= 1, JSON.stringify(r.rows));
  r = await as('service', `select relist_auto(${E2}) p`); ok('relist: never again by itself once the seller has said no', r.rows?.[0]?.p === null, JSON.stringify(r.rows));
  // the seller changes their mind: staff relist it by hand, and the copy is a fresh draft for a later auction
  r = await as('A', `select admin_relist(${E2})`); ok('relist: only staff relist by hand', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_relist(${E2}) id`); const RL2 = Number(r.rows?.[0]?.id); ok('relist: a fresh draft', RL2 > 0 && RL2 !== RL, r.error);
  r = await as('ADM', `select admin_relist(${E2})`); ok('relist: only one at a time', r.error?.includes('already_relisted'), r.error);
  r = await as('service', `select status, sale_id, live_state, fees, estimate_low, bid_count from lots where id = ${RL2}`);
  ok("relist: by hand, it isn't in an auction until staff choose one", r.rows?.[0]?.status === 'draft' && r.rows[0].sale_id === null && r.rows[0].live_state === null && r.rows[0].fees === null && r.rows[0].estimate_low === null && r.rows[0].bid_count === 0, JSON.stringify(r.rows));
  r = await as('A', `select admin_decline_relist(${RL2})`); ok('relist: only staff record a no on the seller\'s behalf', r.error?.includes('forbidden'), r.error);
  // listed again: everyone who bid or watched hears when, and its watchers keep watching it
  await as('ADM', `update lots set sale_id = ${NEXT}, estimate_low = 9500, estimate_high = 11000 where id = ${RL2}`);
  await as('ADM', `update lot_private set estimate_basis = 'Passed in at $9,000 with a $9,500 reserve; two similar vans sold for $9,800 and $10,400' where lot_id = ${RL2}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${RL2}`); ok('relist: listed in the next auction', !r.error, r.error);
  r = await as('service', `select user_id, body from notifications where title = 'Back for auction: Live only van' order by user_id`);
  ok('relist: its bidders and watchers hear it\'s back, with the live auction\'s day', r.rows?.length === 3 && [U.A, U.B, U.X].every((u) => r.rows.some((x) => x.user_id === u)) && r.rows.every((x) => /back, in our live auction on/.test(x.body) && /Leave an early bid now/.test(x.body)), JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from watchlist where user_id = '${U.X}' and lot_id = ${RL2}`); ok('relist: its watchers keep watching the new listing', r.rows?.[0]?.n === 1);
  r = await as('S', `select seller_decline_relist(${E2})`); ok("relist: once it's listed, saying no is a withdrawal (call us)", r.error?.includes('relist_listed'), r.error);

  // the certificate a state needs to transfer a registered vehicle
  r = await as('service', `select roadworthy_needed('QLD', 2015, 'cars', null) q, roadworthy_needed('NSW', 2005, 'cars', null) n, roadworthy_needed('VIC', 2020, 'trailers', 2000) vt,
    roadworthy_needed('VIC', 2020, 'utes', null) vu, roadworthy_needed('ACT', extract(year from current_date)::int - 3, 'cars', null) a3, roadworthy_needed('ACT', extract(year from current_date)::int - 8, 'cars', null) a8,
    roadworthy_needed('NT', extract(year from current_date)::int - 7, 'cars', null) nt, roadworthy_needed('SA', 2015, 'cars', null) sac, roadworthy_needed('SA', 2015, 'trailers', 2000) sat,
    roadworthy_needed('QLD', 2015, 'boats', null) b, roadworthy_needed('WA', 2001, 'cars', null) w, roadworthy_needed('QLD', 2015, 'trailers', 600) qt,
    roadworthy_needed('QLD', 2015, 'trucks', 22500) qh, roadworthy_needed('QLD', 2015, 'trucks', 4495) ql, roadworthy_needed('QLD', 2015, 'trucks', null) qn,
    roadworthy_needed('NSW', 2015, 'trucks', 22500) nh, roadworthy_needed('WA', 2015, 'trucks', 22500) wh, roadworthy_needed('NSW', 2015, 'boats', null) nb`);
  const rw = r.rows?.[0] || {};
  ok('roadworthy: the right certificate for each state', rw.q === 'safety certificate' && rw.n === 'inspection report' && rw.vt === null && rw.vu === 'roadworthy certificate' && rw.a3 === null && rw.a8 === 'roadworthy inspection'
    && rw.nt === 'roadworthy inspection' && rw.sac === null && rw.sat === 'inspection' && rw.b === null && rw.w === null && rw.qt === null, JSON.stringify(rw));
  ok('roadworthy: a Queensland heavy truck needs a certificate of inspection, a light one a safety certificate', rw.qh === 'certificate of inspection' && rw.ql === 'safety certificate' && rw.qn === 'safety certificate', JSON.stringify(rw));
  ok('roadworthy: New South Wales wants an inspection report to auction it with plates on; Western Australia wants nothing', rw.nh === 'inspection report' && rw.wh === null && rw.nb === null, JSON.stringify(rw));

  for (const fn of [`buy_now_core(${E3})`, `make_offer_core(${E2}, 1)`, `seller_decide_core(${E4}, 'accept_referral', null)`, `admin_accept_core(${E2}, null)`,
    `admin_offer_next_bidder_core(${E2}, 24, false)`, `respond_second_chance_core(gen_random_uuid(), true)`, `remove_bids_core(${E3}, '${U.A}', 'x', '${U.A}', false)`,
    `set_reserve_core(${E3}, 1, 'portal')`, `live_pass_unoffered(${LS})`, `queue_passed_followup(${E2})`, `relist_core(${E2})`, `relist_auto(${E2})`,
    `relist_decline_core(${E2}, 'portal')`, `relist_seller_text(null)`, `queue_staff_email(${E2}, 'x', 'x', 'x', 'x')`]) {
    r = await as('A', `select ${fn}`); ok(`live only: members can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
  await c.query(`update settings set value = value || '{"require_checks": true}' where key = 'selling'`);
  const E5 = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
  await c.query(`insert into lots (id, status, title, category, start_price, ends_at, registration, method, seller_id, estimate_low, estimate_high) values (${E5}, 'draft', 'Live only sedan', 'cars', 1000, now() + interval '7 days', 'unregistered', 'auction', '${U.S}', 5000, 6000)`);
  await c.query(`insert into lot_private (lot_id, reserve_price, estimate_basis) values (${E5}, 4000, 'Recent sales of the same model and year on our results page')`);
  await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${E5}, '${U.S}', 'test', 'Sam Seller', now() - interval '85 days', '{}', '{}', '{"title":"test"}', now(), now())`);
  await as('ADM', `update lots set sale_id = ${NEXT} where id = ${E5}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${E5}`);
  ok("authority: a vehicle can't go into an auction after the seller's 90-day authority ends", r.error?.includes('authority to sell ends on') && r.error?.includes('sign the agreement again'), r.error);
  await c.query(`update seller_agreements set signed_at = now() - interval '10 days' where lot_id = ${E5}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${E5}`);
  ok('authority: inside it, the other checks carry on', !!r.error && !r.error.includes('authority to sell'), r.error);

  // ---------- selling after the auction, by agreement, where the state allows it (migration 26) ----------
  // five vehicles passed in, one per state: A leads each one below its reserve, B bid too, X watches
  await c.query(`update settings set value = value || '{"require_checks": false}' where key = 'selling'`);
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, lot_seconds, extend_seconds, auctioneer) values ('aa-friday', 'Friday live', true, 'live', now() + interval '1 hour', 30, 15, 'Pat Gavel') returning id`);
  const AS = Number(r.rows?.[0]?.id);
  const AA = {};
  const YR = Number((await c.query(`select extract(year from now() at time zone 'Australia/Brisbane')::int y`)).rows[0].y);
  for (const [st, t] of [['QLD', 'Brisbane ute'], ['SA', 'Adelaide wagon'], ['NSW', 'Sydney hatch'], ['VIC', 'Melbourne van'], ['TAS', 'Hobart sedan']]) {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    AA[st] = id;
    // Queensland's is recent (no statutory warranty on a consignment there); elsewhere we only sell after the auction where
    // none applies, so those are older, higher-kilometre cars
    await c.query(`insert into lots (id, status, title, category, start_price, ends_at, registration, method, seller_id, state, estimate_low, estimate_high, year, odometer)
      values (${id}, 'draft', '${t}', 'cars', 1000, now() + interval '7 days', 'unregistered', 'auction', '${U.S}', '${st}', 9000, 11000, ${st === 'QLD' ? '2019, 80000' : `${YR - 18}, 250000`})`);
    await c.query(`insert into lot_private (lot_id, reserve_price, estimate_basis) values (${id}, 9000, 'Two of the same model and year sold for $9,800 and $10,400')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${id}, '${U.S}', 'test', 'Sam Seller', now() - interval '5 days', '{}', '{}', '{"title":"test"}', now(), now())`);
    await as('ADM', `update lots set sale_id = ${AS} where id = ${id}`);
    r = await as('ADM', `update lots set status = 'live' where id = ${id}`); ok(`after: ${st} vehicle listed`, !r.error, r.error);
    await as('A', `select place_bid(${id}, 8000)`); await as('B', `select place_bid(${id}, 7500)`);
    await c.query(`insert into watchlist (user_id, lot_id) values ('${U.X}', ${id}) on conflict do nothing`);
  }
  await c.query(`update sales set starts_at = now() - interval '1 second' where id = ${AS}`);
  r = await as('ADM', `select admin_live_start(${AS}) id`); ok('after: the auction starts', Number(r.rows?.[0]?.id) === AA.QLD, JSON.stringify(r));
  for (let i = 0; i < 5; i++) {
    r = await as('ADM', `select admin_live_close(${AS}) s`); ok(`after: vehicle ${i + 1} passed in below the reserve`, r.rows?.[0]?.s === 'passed', JSON.stringify(r));
    if (i < 4) await as('ADM', `select admin_live_next(${AS})`);
  }
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select state, (after_auction_check(id)->>'ok')::boolean ok, after_auction_check(id)->>'why' why, (after_auction_check(id)->'rule'->>'cooling_days')::int cd from lots where id in (${Object.values(AA).join(',')}) order by state`);
  const chk = Object.fromEntries((r.rows || []).map((x) => [x.state, x]));
  ok('after: Queensland, New South Wales and South Australia can sell after the auction', chk.QLD?.ok && chk.NSW?.ok && chk.SA?.ok, JSON.stringify(r.rows));
  ok('after: never in Victoria (a consigned vehicle can only be sold at auction)', chk.VIC?.ok === false && /Victoria: a consigned vehicle can only be sold at auction/.test(chk.VIC.why), JSON.stringify(chk.VIC));
  ok('after: not in Tasmania until a trader licence is held', chk.TAS?.ok === false && /motor vehicle trader licence/.test(chk.TAS.why), JSON.stringify(chk.TAS));
  ok('after: the cooling-off a business day longer than the law (NSW 2, SA 3), none in Queensland', chk.NSW?.cd === 2 && chk.SA?.cd === 3 && chk.QLD?.cd === 0, JSON.stringify(r.rows));
  r = await as('service', `select body from outbox where dedupe_key like 'passed-followup:${AA.QLD}%' limit 1`);
  ok('after: the consultant hears it can be sold after the auction, under Queensland rules', /It can be sold after the auction until the new listing goes live \(QLD rules\)/.test(r.rows?.[0]?.body || '') && !/forms|cooling-off period/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select body from outbox where dedupe_key like 'passed-followup:${AA.SA}%' limit 1`);
  ok("after: and for South Australia, the state's forms and the buyer's cooling-off", /section 18C/.test(r.rows?.[0]?.body || '') && /The buyer gets a cooling-off period/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select body from outbox where dedupe_key like 'passed-followup:${AA.VIC}%' limit 1`);
  ok("after: for Victoria, that it can't be (it goes into the next auction)", /It can't be sold after the auction: Victoria/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);
  r = await as('service', `select (select body from outbox where dedupe_key like 'seller-passed:${AA.QLD}%' limit 1) q, (select body from outbox where dedupe_key like 'seller-passed:${AA.VIC}%' limit 1) v`);
  ok('after: the seller hears they can accept the highest bid from their dashboard (not in Victoria)', /You can also sell it before then: accept the highest bid \(\$7,750\) on your seller dashboard/.test(r.rows?.[0]?.q || '') && !/sell it before then/.test(r.rows[0].v || ''), JSON.stringify(r.rows));
  r = await as('S', `select seller_lot_after(${AA.QLD}) j`); const sv = r.rows?.[0]?.j || {};
  ok("after: the seller's dashboard view: open, the highest bid, who could be offered it, no price agreed yet", sv.open === true && Number(sv.highest) === 7750 && sv.price === null && sv.offer === null
    && sv.interested === 3 && sv.defaulted === false, JSON.stringify(r));
  r = await as('A', `select seller_lot_after(${AA.QLD})`); ok("after: nobody else sees the seller's view", r.error?.includes('forbidden'), r.error);
  // nobody to offer it to: the seller isn't promised an offer; a watcher changes that
  const AQ2 = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
  await c.query(`insert into lots (id, status, title, category, start_price, ends_at, registration, method, seller_id, state, year, not_offered)
    values (${AQ2}, 'passed', 'Brisbane caravan', 'caravans', 1000, now() - interval '1 hour', 'unregistered', 'auction', '${U.S}', 'QLD', 2018, true)`);
  await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${AQ2}, '${U.S}', 'test', 'Sam Seller', now() - interval '5 days', '{}', '{}', '{"title":"test"}', now(), now())`);
  r = await as('service', `select (after_auction_check(${AQ2})->>'ok')::boolean ok, after_interested(${AQ2}) n, after_seller_text(${AQ2}) t`);
  ok("after: with nobody who bid on it or watched it, the seller isn't promised an offer", r.rows?.[0]?.ok === true && r.rows[0].n === 0 && r.rows[0].t === '', JSON.stringify(r.rows));
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.X}', ${AQ2}), ('${U.NEW}', ${AQ2}), ('${U.S}', ${AQ2})`);
  r = await as('service', `select after_interested(${AQ2}) n, after_seller_text(${AQ2}) t`);
  ok('after: a watcher counts (never the seller or a suspended account), and the seller hears they can name a price', r.rows?.[0]?.n === 1
    && /tell us on your seller dashboard the lowest price you'd take, and we'll offer it to the people who watched it/.test(r.rows[0].t), JSON.stringify(r.rows));
  r = await as('S', `select seller_lot_after(${AQ2}) j`); const sv2 = r.rows?.[0]?.j || {};
  ok("after: the seller's view of it: one person, no bid to accept, wasn't offered", sv2.open === true && sv2.interested === 1 && sv2.highest === null && sv2.defaulted === false && sv2.not_offered === true, JSON.stringify(sv2));

  // we never give a statutory warranty: state by state, a vehicle is clear of them only well past the limits (two years past
  // the age, because the law counts from build, compliance or first registration; or over the distance; or a kind not covered)
  r = await as('service', `select warranty_free_for('NSW', ${YR - 3}, 60000, 'cars', null) a, warranty_free_for('NSW', ${YR - 10}, 90000, 'cars', null) b,
    warranty_free_for('NSW', ${YR - 11}, 90000, 'cars', null) c, warranty_free_for('NSW', ${YR - 12}, 90000, 'cars', null) d, warranty_free_for('NSW', ${YR - 3}, 160001, 'cars', null) e,
    warranty_free_for('NSW', ${YR - 2}, 20000, 'trucks', 8000) f, warranty_free_for('SA', ${YR - 2}, 5000, 'motorbikes', null) g, warranty_free_for('WA', ${YR - 13}, 150000, 'utes', null) h,
    warranty_free_for('WA', ${YR - 14}, 150000, 'utes', null) i, warranty_free_for('ACT', ${YR - 1}, 1000, 'motorbikes', null) j, warranty_free_for('QLD', ${YR - 1}, 1000, 'cars', null) k,
    warranty_free_for('NSW', null, 50000, 'cars', null) l, warranty_free_for('SA', ${YR - 5}, null, 'boats', null) m, warranty_free_for('NSW', ${YR - 8}, null, 'caravans', null) n,
    warranty_free_for('TAS', ${YR - 9}, 60000, 'cars', null) o, warranty_free_for('NT', ${YR - 2}, 31000, 'motorbikes', null) q`);
  const wf = r.rows?.[0] || {};
  const WF = {
    a: [false, `New South Wales: the dealer guarantee covers a vehicle sold by a dealer, even for its owner, up to 10 years old and 160,000 km, and this one may be within it (${YR - 3}, 60,000 km)`],
    b: [false, null], c: [false, null],
    d: [true, `New South Wales: the dealer guarantee doesn't cover a vehicle more than 10 years old (this one is from ${YR - 12})`],
    e: [true, "New South Wales: the dealer guarantee doesn't cover a vehicle over 160,000 km"],
    f: [true, "New South Wales: the dealer guarantee doesn't cover a vehicle over 4.5 tonnes GVM"],
    g: [true, "South Australia: the dealer's duty to repair doesn't cover a second-hand motorcycle"],
    h: [false, null], i: [true, null], j: [true, "The ACT: the dealer's duty to repair doesn't cover a second-hand motorcycle"],
    k: [true, "Queensland: no statutory warranty on a sale on consignment for an owner who isn't a motor dealer"],
    l: [null, "New South Wales: add its year and odometer to check that the dealer guarantee doesn't cover it"],
    m: [true, "South Australia: the dealer's duty to repair doesn't cover boats"],
    n: [false, `New South Wales: the dealer guarantee covers a trailer or caravan sold by a dealer, even for its owner, up to 10 years old, and this one may be within it (${YR - 8})`],
    o: [true, `Tasmania: the statutory warranty doesn't cover a vehicle more than 7 years old (this one is from ${YR - 9})`],
    q: [true, "The Northern Territory: the statutory warranty doesn't cover a motorcycle over 30,000 km"],
  };
  const wbad = Object.entries(WF).filter(([k, [free, why]]) => (wf[k]?.free ?? null) !== free || (why !== null && wf[k]?.why !== why)).map(([k]) => `${k}: ${JSON.stringify(wf[k])}`);
  ok('warranty: clear of every statutory warranty only well past the limits, state by state (same words as warrantyFree())', wbad.length === 0, wbad.join(' | '));
  // a recent car in New South Wales: the dealer guarantee would cover it, so it can't be sold after the auction
  const ANSW = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
  await c.query(`insert into lots (id, status, title, category, start_price, ends_at, registration, method, seller_id, state, year, odometer, current_bid, bid_count, leader_id)
    values (${ANSW}, 'passed', 'Sydney SUV', 'cars', 1000, now() - interval '1 hour', 'unregistered', 'auction', '${U.S}', 'NSW', ${YR - 3}, 60000, 9000, 1, '${U.A}')`);
  await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${ANSW}, '${U.S}', 'test', 'Sam Seller', now() - interval '5 days', '{}', '{}', '{"title":"test"}', now(), now())`);
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.X}', ${ANSW})`);
  r = await as('service', `select after_auction_check(${ANSW}) j, after_seller_text(${ANSW}) t`);
  ok("warranty: a recent NSW car the dealer guarantee would cover can't be sold after the auction (and the seller isn't told it can)", r.rows?.[0]?.j?.code === 'warranty'
    && /^New South Wales: the dealer guarantee covers a vehicle sold by a dealer, even for its owner/.test(r.rows[0].j.why) && /We never give a statutory warranty, so it can't be sold after the auction\.$/.test(r.rows[0].j.why) && r.rows[0].t === '', JSON.stringify(r.rows));
  r = await as('S', `select seller_accept_after(${ANSW}, 9000)`); ok('warranty: so the seller can\'t agree a price for it', r.error?.includes('after_closed') && r.error?.includes('dealer guarantee'), r.error);
  r = await as('ADM', `select admin_after_offer(${ANSW}, '${U.X}', 9000, 24, false, null, '[]', 'Pat Consultant')`); ok('warranty: and staff can\'t offer it', r.error?.includes('after_closed'), r.error);
  await c.query(`update lots set year = null where id = ${ANSW}`);
  r = await as('service', `select after_auction_check(${ANSW}) j`); ok('warranty: without its year, we can\'t tell, so it can\'t be sold after the auction either', r.rows?.[0]?.j?.code === 'warranty_unknown', JSON.stringify(r.rows));
  // never a listing with a statutory warranty; in the ACT never a vehicle its duty to repair could cover (it applies at auction too)
  const ACTL = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
  await c.query(`insert into lots (id, status, title, category, start_price, ends_at, registration, method, seller_id, state, estimate_low, estimate_high, year, odometer)
    values (${ACTL}, 'draft', 'Canberra hatch', 'cars', 1000, now() + interval '7 days', 'unregistered', 'auction', '${U.S}', 'ACT', 9000, 11000, ${YR - 3}, 40000)`);
  r = await as('ADM', `update lots set status = 'live' where id = ${ACTL}`);
  ok("ACT: a vehicle its dealer's duty to repair could cover can't be listed, even for auction", r.error?.includes('In the ACT it applies even at auction') && r.error?.includes('up to 10 years old and 160,000 km'), r.error);
  await c.query(`update lots set year = ${YR - 13}, odometer = 170000 where id = ${ACTL}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${ACTL}`); ok('ACT: one clearly outside it goes on to the other checks', !!r.error && !r.error.includes('ACT') && !r.error.includes('statutory warranty'), r.error);
  await c.query(`update lots set statutory_warranty = true where id = ${ACTL}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${ACTL}`); ok('never a listing with a statutory warranty', r.error?.includes('we never give a statutory warranty'), r.error);

  // Queensland: the seller accepts the highest bid from their dashboard; the consultant offers it; the buyer signs; sold
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.A}', 8000, 24, false, null, '[]', 'Pat Consultant')`); ok("after: no offer before the seller's written agreement", r.error?.includes('seller_not_agreed'), r.error);
  r = await as('A', `select seller_accept_after(${AA.QLD}, 8000)`); ok('after: only the seller agrees a price', r.error?.includes('forbidden'), r.error);
  r = await as('anon', `select seller_accept_after(${AA.QLD}, 8000)`); ok('after: not signed out', !!r.error);
  r = await as('S', `select seller_accept_after(${AA.QLD}, 8000.5)`); ok('after: a price in whole dollars', r.error?.includes('amount_needed'), r.error);
  r = await as('S', `select seller_accept_after(${AA.QLD}, 8000) id`); const DQ = r.rows?.[0]?.id; ok('after: the seller agrees to sell for $8,000 or more', !!DQ, r.error);
  r = await as('service', `select action, amount, via from seller_decisions where id = '${DQ}'`); ok("after: recorded as the seller's own written instruction", r.rows?.[0]?.action === 'accept_after' && Number(r.rows[0].amount) === 8000 && r.rows[0].via === 'portal', JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'after-agreed:${DQ}%'`); ok('after: and the consultant is told', r.rows?.[0]?.n >= 1);
  r = await as('A', `select admin_after_offer(${AA.QLD}, '${U.A}', 8000, 24, false, null, '[]', 'Pat Consultant')`); ok('after: only staff send offers', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.A}', 7900, 24, false, null, '[]', 'Pat Consultant')`); ok("after: never below the seller's price", r.error?.includes('below_seller_price') && r.error?.includes('$8,000'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.ADM}', 8000, 24, false, null, '[]', 'Pat Consultant')`); ok('after: only to someone who bid on it or watched it', r.error?.includes('not_interested'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.NEW}', 8000, 24, false, null, '[]', 'Pat Consultant')`); ok('after: never to a suspended account', r.error?.includes('account_suspended'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.S}', 8000, 24, false, null, '[]', 'Pat Consultant')`); ok('after: never to the seller', r.error?.includes('own_vehicle'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.A}', 8000, 24, null, null, '[]', 'Pat Consultant')`); ok('after: staff confirm no statutory warranty applies', r.error?.includes('warranty_needed'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.A}', 8000, 24, true, 'Dealer guarantee: 3 months', '[]', 'Pat Consultant')`); ok('after: never with a statutory warranty', r.error?.includes('warranty_applies'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.A}', 8000, 24, false, null, '[]', '')`); ok('after: someone signs it for us', r.error?.includes('consultant_needed'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.A}', 8250, 24, false, null, '[]', 'Pat Consultant') j`); const OQ = r.rows?.[0]?.j?.id;
  ok('after: Queensland needs no forms beyond our contract: the offer goes to the highest bidder (above the seller\'s price is fine)', !!OQ && Number(r.rows[0].j.total) > 8250, JSON.stringify(r));
  r = await as('service', `select title, body, link from notifications where user_id = '${U.A}' and title = 'An offer for you: the Brisbane ute'`);
  ok('after: the bidder gets the offer, with the all-in price and the time it closes', r.rows?.length === 1 && /for \$8,250 \(\$[\d,]+\.\d\d all-in with fees\), after the auction/.test(r.rows[0].body) && r.rows[0].link === `/offers/${OQ}`, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_after_offer(${AA.QLD}, '${U.B}', 8250, 24, false, null, '[]', 'Pat Consultant')`); ok('after: one open offer at a time', r.error?.includes('offer_open'), r.error);
  r = await as('A', `select count(*)::int n from second_chance_offers where id = '${OQ}'`); ok('after: the buyer reads their own offer', r.rows?.[0]?.n === 1);
  r = await as('B', `select count(*)::int n from second_chance_offers where id = '${OQ}'`); ok('after: nobody else does', r.rows?.[0]?.n === 0);
  r = await as('B', `select respond_after_offer('${OQ}', true, 'Amy Ash')`); ok('after: only the buyer it was made to can answer', r.error?.includes('offer_not_found'), r.error);
  r = await as('A', `select respond_after_offer('${OQ}', true, 'Someone Else')`); ok('after: signing means typing the name on the account', r.error?.includes('sign_name') && r.error?.includes('Amy Ash'), r.error);
  r = await as('A', `select respond_after_offer('${OQ}', true, '  amy   ash ') j`); const ansQ = r.rows?.[0]?.j || {};
  ok('after: Queensland (no cooling-off): signed and sold at once', ansQ.status === 'accepted' && !!ansQ.invoice_id, JSON.stringify(r));
  r = await as('service', `select l.status, l.sold_via, l.winner_id, l.sold_price, i.sold_via iv, i.price, o.status os, o.signed_name, o.terms_version, o.invoice_id = i.id same
    from lots l join invoices i on i.lot_id = l.id join second_chance_offers o on o.lot_id = l.id where l.id = ${AA.QLD}`);
  ok('after: the vehicle is sold after the auction, the invoice made, the signature and terms version kept', r.rows?.[0]?.status === 'sold' && r.rows[0].sold_via === 'after_auction' && r.rows[0].winner_id === U.A
    && Number(r.rows[0].sold_price) === 8250 && r.rows[0].iv === 'after_auction' && r.rows[0].os === 'accepted' && r.rows[0].signed_name === 'amy ash' && r.rows[0].terms_version === '2026-12-02' && r.rows[0].same, JSON.stringify(r.rows));
  r = await as('service', `select status from lots where relisted_from = ${AA.QLD}`); ok('after: its relist for the next auction is cancelled', r.rows?.length === 1 && r.rows[0].status === 'cancelled', JSON.stringify(r.rows));
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select (select body from outbox where dedupe_key like 'seller-sold:${AA.QLD}%' limit 1) s, (select body from notifications where user_id = '${U.B}' and title = 'The Brisbane ute has sold') b`);
  ok('after: the seller hears it is sold after the auction, and the other bidders that it sold', /sold after the auction, at the price you agreed/.test(r.rows?.[0]?.s || '') && /after the auction/.test(r.rows[0].b || ''), JSON.stringify(r.rows));

  // South Australia: the seller agrees in writing to the consultant; the state's forms; a cooling-off period, then sold
  r = await as('ADM', `select admin_seller_agreed(${AA.SA}, 7800, 'phone')`); ok('after: staff record how the seller confirmed it in writing', r.error?.includes('note_needed'), r.error);
  r = await as('A', `select admin_seller_agreed(${AA.SA}, 7800, 'Email from the seller, 26 Oct 10:15 am')`); ok('after: only staff record it', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_seller_agreed(${AA.SA}, 7800, 'Email from the seller, 26 Oct 10:15 am') id`); ok('after: recorded', !!r.rows?.[0]?.id, r.error);
  r = await as('service', `select body from outbox where dedupe_key like 'after-agreed-seller:%' and body like '%$7,800 or more%' limit 1`); ok('after: and confirmed to the seller in writing', /If that isn't right, tell us straight away/.test(r.rows?.[0]?.body || ''), JSON.stringify(r.rows));
  r = await as('ADM', `select admin_after_offer(${AA.SA}, '${U.B}', 7800, 24, false, null, '[]', 'Pat Consultant')`);
  ok("after: South Australia needs the state's forms with the offer", r.error?.includes('forms_needed') && r.error?.includes('section 18C'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.SA}, '${U.B}', 7800, 24, false, null, $1::jsonb, 'Pat Consultant')`, [JSON.stringify([{ name: 'Form', path: '999/x.pdf' }])]);
  ok('after: only documents uploaded for this vehicle', r.error?.includes('bad_docs'), r.error);
  const docs = [1, 2, 3].map((n) => ({ name: `SA form ${n}`, path: `${AA.SA}/${'0'.repeat(8)}-0000-4000-8000-00000000000${n}.pdf` }));
  r = await as('ADM', `select admin_after_offer(${AA.SA}, '${U.B}', 7800, 24, false, null, $1::jsonb, 'Pat Consultant') j`, [JSON.stringify(docs)]);
  const OS = r.rows?.[0]?.j?.id; ok('after: with the forms, the offer goes', !!OS, r.error);
  r = await as('B', `select respond_after_offer('${OS}', true, 'Amy Ash') j`); const ansS = r.rows?.[0]?.j || {};
  ok('after: South Australia: signed, then a cooling-off period of 3 business days (the law gives 2)', ansS.status === 'cooling_off' && new Date(ansS.cooling_off_until) > new Date(Date.now() + 2 * 86400_000), JSON.stringify(r));
  r = await as('service', `select status, (select count(*)::int from invoices where lot_id = ${AA.SA}) inv, deposit_committed('${U.B}') dc from lots where id = ${AA.SA}`);
  ok('after: nothing is sold or invoiced during it (and it holds a bidding deposit, where those are on)', r.rows?.[0]?.status === 'passed' && r.rows[0].inv === 0 && Number(r.rows[0].dc) > 0, JSON.stringify(r.rows));
  r = await as('service', `select (select body from notifications where user_id = '${U.B}' and title = 'Agreed: the Adelaide wagon for $7,800') b, (select body from outbox where dedupe_key like 'after-agreed-seller-buyer:${OS}%' limit 1) s`);
  ok('after: the buyer is told when the cooling-off ends (SA time) and that nothing is taken before then; the seller that it isn\'t final', /until .+ \(SA time\): cancel on the offer page, free/.test(r.rows?.[0]?.b || '') && /We don't take any money before then/.test(r.rows[0].b) && /it isn't final yet/.test(r.rows[0].s || ''), JSON.stringify(r.rows));
  r = await as('ADM', `select admin_after_offer(${AA.SA}, '${U.A}', 7800, 24, false, null, $1::jsonb, 'Pat Consultant')`, [JSON.stringify(docs)]); ok('after: no second offer during the cooling-off period', r.error?.includes('offer_open'), r.error);
  r = await as('S', `select seller_withdraw_after(${AA.SA})`); ok("after: once a buyer has signed, the seller can't back out from the dashboard", r.error?.includes('after_agreed'), r.error);
  r = await as('ADM', `select admin_after_withdraw('${OS}', 'x')`); ok("after: nor can staff withdraw it (only the buyer can cancel in cooling-off)", r.error?.includes('after_agreed'), r.error);
  r = await as('service', `select id from lots where relisted_from = ${AA.SA} and status = 'draft'`); const RSA = Number(r.rows?.[0]?.id);
  await as('ADM', `update lots set sale_id = ${NEXT} where id = ${RSA}`);
  r = await as('ADM', `update lots set status = 'live' where id = ${RSA}`); ok("after: its relist can't go live while the deal is open", r.error?.includes('open offer to sell it after the auction'), r.error);
  await as('service', `select finish_after_offers()`);
  r = await as('service', `select status from second_chance_offers where id = '${OS}'`); ok('after: the clock leaves it until the cooling-off ends', r.rows?.[0]?.status === 'cooling_off', JSON.stringify(r.rows));
  await c.query(`update second_chance_offers set cooling_off_until = now() - interval '1 second' where id = '${OS}'`);
  r = await as('B', `select cancel_after_offer('${OS}')`); ok("after: no cancelling once the cooling-off period is over", r.error?.includes('cooling_over'), r.error);
  r = await as('service', `select finish_after_offers() n`); ok('after: then the clock makes the sale', Number(r.rows?.[0]?.n) >= 1, r.error);
  r = await as('service', `select l.status, l.sold_via, i.price, o.status os, o.invoice_id = i.id same, (select status from lots where id = ${RSA}) rel from lots l join invoices i on i.lot_id = l.id join second_chance_offers o on o.id = '${OS}' where l.id = ${AA.SA}`);
  ok('after: sold after the auction at the end of the cooling-off, with its invoice; the relist cancelled', r.rows?.[0]?.status === 'sold' && r.rows[0].sold_via === 'after_auction' && Number(r.rows[0].price) === 7800 && r.rows[0].os === 'accepted' && r.rows[0].same && r.rows[0].rel === 'cancelled', JSON.stringify(r.rows));

  // New South Wales: the buyer changes their mind in the cooling-off period (free)
  r = await as('S', `select seller_accept_after(${AA.NSW}, 7600) id`); ok('after: NSW seller agrees', !!r.rows?.[0]?.id, r.error);
  const docsN = [1, 2].map((n) => ({ name: `NSW Form ${n}`, path: `${AA.NSW}/${'0'.repeat(8)}-0000-4000-8000-00000000001${n}.pdf` }));
  r = await as('ADM', `select admin_after_offer(${AA.NSW}, '${U.A}', 7600, 24, false, null, $1::jsonb, 'Pat Consultant') j`, [JSON.stringify(docsN)]);
  const ON = r.rows?.[0]?.j?.id; ok('after: NSW offer with Forms 5 and 12', !!ON, r.error);
  r = await as('A', `select respond_after_offer('${ON}', true, 'Amy Ash') j`); ok('after: NSW buyer signs: cooling-off', r.rows?.[0]?.j?.status === 'cooling_off', JSON.stringify(r));
  r = await as('B', `select cancel_after_offer('${ON}')`); ok('after: only the buyer cancels', r.error?.includes('offer_not_found'), r.error);
  r = await as('A', `select cancel_after_offer('${ON}') id`); ok('after: the buyer cancels in the cooling-off period', Number(r.rows?.[0]?.id) === AA.NSW, r.error);
  r = await as('service', `select o.status, o.cancel_reason, l.status ls, (select count(*)::int from invoices where lot_id = ${AA.NSW}) inv,
    (select count(*)::int from outbox where dedupe_key like 'after-cancelled-seller:${ON}%') s from second_chance_offers o join lots l on l.id = o.lot_id where o.id = '${ON}'`);
  ok("after: free: nothing invoiced, still the seller's, and the seller is told", r.rows?.[0]?.status === 'cancelled' && r.rows[0].cancel_reason === 'cooling_off' && r.rows[0].ls === 'passed' && r.rows[0].inv === 0 && r.rows[0].s >= 1, JSON.stringify(r.rows));
  r = await as('A', `select cancel_after_offer('${ON}')`); ok('after: only once', r.error?.includes('offer_closed'), r.error);
  // a new offer to B, which nobody answers in time; then the seller changes their mind
  r = await as('ADM', `select admin_after_offer(${AA.NSW}, '${U.B}', 7600, 4, false, null, $1::jsonb, 'Pat Consultant') j`, [JSON.stringify(docsN)]);
  const ON2 = r.rows?.[0]?.j?.id; ok('after: a fresh offer to another bidder', !!ON2, r.error);
  await c.query(`update second_chance_offers set expires_at = now() - interval '1 second' where id = '${ON2}'`);
  r = await as('B', `select respond_after_offer('${ON2}', true, 'Amy Ash')`); ok("after: an offer can't be accepted once it has expired", r.error?.includes('offer_expired'), r.error);
  await as('service', `select finish_after_offers()`);
  r = await as('ADM', `select admin_after_offer(${AA.NSW}, '${U.X}', 7700, 24, false, null, $1::jsonb, 'Pat Consultant') j`, [JSON.stringify(docsN)]);
  const ON3 = r.rows?.[0]?.j?.id; ok('after: offered to a watcher', !!ON3, r.error);
  r = await as('S', `select seller_withdraw_after(${AA.NSW}) id`); ok('after: the seller changes their mind before anyone accepts', !!r.rows?.[0]?.id, r.error);
  r = await as('service', `select status, cancel_reason from second_chance_offers where id = '${ON3}'`); ok("after: the open offer is withdrawn with them", r.rows?.[0]?.status === 'withdrawn' && /changed their mind/.test(r.rows[0].cancel_reason), JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.X}' and title = 'The offer for the Sydney hatch has been withdrawn'`); ok('after: and the buyer is told', r.rows?.[0]?.n === 1);
  r = await as('ADM', `select admin_after_offer(${AA.NSW}, '${U.B}', 7700, 24, false, null, $1::jsonb, 'Pat Consultant')`, [JSON.stringify(docsN)]); ok('after: no offer without the seller\'s agreement', r.error?.includes('seller_not_agreed'), r.error);

  // Victoria and Tasmania
  r = await as('S', `select seller_accept_after(${AA.VIC}, 7000)`); ok('after: Victoria: the seller can\'t agree a sale after the auction', r.error?.includes('after_closed') && r.error?.includes('Victoria'), r.error);
  r = await as('ADM', `select admin_after_offer(${AA.VIC}, '${U.A}', 8000, 24, false, null, '[]', 'Pat Consultant')`); ok('after: and staff can\'t offer it', r.error?.includes('after_closed'), r.error);
  await c.query(`update settings set value = value || '{"after_auction_states": ["QLD","NSW","WA","SA","ACT","TAS","VIC"]}' where key = 'selling'`);
  r = await as('service', `select (after_auction_check(${AA.TAS})->>'ok')::boolean t, (after_auction_check(${AA.VIC})->>'ok')::boolean v, after_auction_states() s`);
  ok('after: Tasmania once switched on (with the licence); Victoria never, whatever the setting', r.rows?.[0]?.t === true && r.rows[0].v === false && !r.rows[0].s.includes('VIC'), JSON.stringify(r.rows));
  await c.query(`update settings set value = value || '{"after_auction_states": ["QLD","NSW","WA","SA","ACT"]}' where key = 'selling'`);
  r = await as('service', `select after_auction_check(${AA.QLD})->>'code' c`); ok('after: a sold vehicle can\'t be sold again', r.rows?.[0]?.c === 'not_passed', JSON.stringify(r.rows));
  await c.query(`update seller_agreements set signed_at = now() - interval '91 days' where lot_id = ${AA.TAS}`);
  await c.query(`update settings set value = value || '{"after_auction_states": ["QLD","NSW","WA","SA","ACT","TAS"]}' where key = 'selling'`);
  r = await as('service', `select after_auction_check(${AA.TAS})->>'code' c`); ok("after: not once the seller's 90-day authority has ended", r.rows?.[0]?.c === 'authority', JSON.stringify(r.rows));
  await c.query(`update settings set value = value || '{"after_auction_states": ["QLD","NSW","WA","SA","ACT"]}' where key = 'selling'`);

  // the cooling-off period: business days after the day of signing, in the state's own time
  r = await as('service', `select cooling_off_end('2026-10-23 10:00+10', 3, 'Australia/Adelaide', 'SA') = ('2026-10-28 23:59:59'::timestamp at time zone 'Australia/Adelaide') sa,
    cooling_off_end('2026-12-24 12:00+10', 2, 'Australia/Sydney', 'NSW') = ('2026-12-30 23:59:59'::timestamp at time zone 'Australia/Sydney') xmas,
    cooling_off_end(now(), 0, 'Australia/Sydney', 'NSW') is null none`);
  ok('cooling-off: counts business days in the state\'s time, skipping weekends and public holidays', r.rows?.[0]?.sa === true && r.rows[0].xmas === true && r.rows[0].none === true, JSON.stringify(r.rows));

  // migration 28: the holidays are per state, so a cooling-off period ends on the right day where the buyer lives.
  // The old version asked for the day with no state filter against a table of Queensland's holidays, which both
  // added days a buyer's state doesn't observe and -- the dangerous way round -- missed the ones it does.
  const co = (from, days, tz, st) => `cooling_off_end(('${from}'::timestamp at time zone '${tz}'), ${days}, '${tz}', '${st}')`;
  const endOf = (day, tz) => `('${day} 23:59:59'::timestamp at time zone '${tz}')`;
  const SYD = 'Australia/Sydney';
  r = await as('service', `select
    ${co('2027-08-09 10:00', 2, SYD, 'NSW')} = ${endOf('2027-08-11', SYD)} qld_show_ignored,
    ${co('2027-10-01 10:00', 2, SYD, 'NSW')} = ${endOf('2027-10-06', SYD)} nsw_labour_counted,
    ${co('2027-05-28 10:00', 4, SYD, 'ACT')} = ${endOf('2027-06-04', SYD)} act_reconciliation,
    ${co('2027-05-28 10:00', 4, SYD, 'NSW')} = ${endOf('2027-06-03', SYD)} nsw_same_week,
    ${co('2027-03-25 10:00', 1, 'Australia/Perth', 'WA')} = ${endOf('2027-03-30', 'Australia/Perth')} national_easter,
    ${co('2027-06-11 10:00', 1, SYD, 'NSW')} = ${endOf('2027-06-15', SYD)} nsw_kings_birthday`);
  const co2 = r.rows?.[0] || {};
  ok('cooling-off: a Queensland-only holiday never lengthens a New South Wales buyer\'s period (the Ekka is ignored)', co2.qld_show_ignored === true, JSON.stringify(co2));
  ok('cooling-off: the buyer\'s own state\'s holiday does lengthen it (NSW Labour Day, NSW King\'s Birthday)', co2.nsw_labour_counted === true && co2.nsw_kings_birthday === true, JSON.stringify(co2));
  ok('cooling-off: the ACT\'s Reconciliation Day counts in the ACT and not in New South Wales', co2.act_reconciliation === true && co2.nsw_same_week === true, JSON.stringify(co2));
  ok('cooling-off: a national holiday counts in every state (Good Friday and Easter Monday in WA)', co2.national_easter === true, JSON.stringify(co2));

  // Our own business days stay Brisbane's: national holidays and Queensland's, never another state's.
  r = await as('service', `select
    (business_days_from(('2027-06-11 10:00'::timestamp at time zone '${SYD}'), 1) at time zone 'Australia/Brisbane')::date = date '2027-06-14' kings_birthday_is_a_work_day,
    (business_days_from(('2027-08-09 10:00'::timestamp at time zone '${SYD}'), 2) at time zone 'Australia/Brisbane')::date = date '2027-08-12' ekka_skipped`);
  ok('business days: Brisbane\'s -- King\'s Birthday elsewhere is a working day here, the Ekka is not', r.rows?.[0]?.kings_birthday_is_a_work_day === true && r.rows[0].ekka_skipped === true, JSON.stringify(r.rows));

  // the old unfiltered signature is gone, so nothing can quietly count the wrong state's holidays
  r = await as('service', `select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'cooling_off_end' and pg_get_function_identity_arguments(p.oid) = 'timestamp with time zone, integer, text'`);
  ok('cooling-off: the three-argument version is dropped, not left as a quiet fallback', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));

  r = await as('service', `select
    (select count(*)::int from public_holidays where day between '2027-01-01' and '2027-12-31') y2027,
    (select count(*)::int from public_holidays where day between '2027-01-01' and '2027-12-31' and state = '') national,
    (select count(*)::int from public_holidays where extract(isodow from day) >= 6) weekend_rows,
    (select count(*)::int from public_holidays where day = '2027-08-11' and state = 'QLD') ekka,
    (select count(*)::int from public_holidays where name like '%(Qld)%' and state <> 'QLD') legacy_qld_unmoved`);
  const ph = r.rows?.[0] || {};
  ok('holidays: 2027 is seeded per state, with the national ones shared', ph.y2027 === 42 && ph.national === 6, JSON.stringify(ph));
  ok('holidays: no weekend rows (they could never change a business-day count)', ph.weekend_rows === 0, JSON.stringify(ph));
  ok('holidays: the legacy Queensland rows moved to QLD', ph.ekka === 1 && ph.legacy_qld_unmoved === 0, JSON.stringify(ph));

  r = await as('service', `select holidays_ahead() h`);
  ok('holidays: Site health can see how many are left and how far ahead they run', (r.rows?.[0]?.h?.days ?? 0) > 0 && String(r.rows?.[0]?.h?.until || '').startsWith('2027-'), JSON.stringify(r.rows?.[0]?.h));
  r = await as('anon', `select holidays_ahead()`).catch(() => ({ error: true }));
  ok('holidays: holidays_ahead() is closed to anon', !!r.error || !r.rows, JSON.stringify(r.rows || r));

  for (const fn of [`after_auction_check(${AA.NSW})`, `after_seller_price(${AA.NSW})`, `after_seller_agree_core(${AA.NSW}, 1, 'portal', null)`, `after_sale_complete(gen_random_uuid())`,
    `finish_after_offers()`, `after_seller_text(${AA.NSW})`, `after_interested(${AA.NSW})`]) {
    r = await as('A', `select ${fn}`); ok(`after: members can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
  for (const fn of [`seller_accept_after(${AA.NSW}, 1)`, `seller_withdraw_after(${AA.NSW})`, `respond_after_offer(gen_random_uuid(), false, '')`, `cancel_after_offer(gen_random_uuid())`,
    `admin_after_offer(${AA.NSW}, '${U.A}', 1, 24, false, null, '[]', 'x')`, `seller_lot_after(${AA.NSW})`, `admin_seller_agreed(${AA.NSW}, 1, 'xxxxxxxxxxxx')`]) {
    r = await as('anon', `select ${fn}`); ok(`after: signed-out visitors can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
  await c.query(`update settings set value = value || '{"require_checks": true}' where key = 'selling'`);
}

// ---------- Super Trucker: trucks only, in three states, viewed by appointment and collected at the seller's (migration 36) ----------
{
  await c.query(`update settings set value = value || $1::jsonb where key = 'selling'`, [JSON.stringify({ ...NEW_WAY, require_checks: true })]);
  await c.query(`update settings set value = value || '{"premium_rate": 0.06, "pay_mode": "transfer"}' where key = 'fees'`);
  await c.query(`update settings set value = value || '{"exclusivity_days": 90, "live_only": true}' where key = 'auction'`);
  ok('Queensland first: the launch sells trucks kept in Queensland only, with our mobile mechanic at $495', LAUNCH_STATES.s.join() === 'QLD'
    && LAUNCH_STATES.v.mechanic === true && Number(LAUNCH_STATES.v.mechanic_fee) === 495, JSON.stringify(LAUNCH_STATES));
  r = await as('anon', `select selling_categories() c, selling_states() s, collection_mode() m, viewings_on() v, exclusivity_days() d`);
  ok('super trucker: trucks only, in Queensland, New South Wales and Western Australia, collected from the seller, viewing on',
    r.rows?.[0]?.c?.join() === 'trucks' && r.rows[0].s.join() === 'QLD,NSW,WA' && r.rows[0].m === 'seller' && r.rows[0].v === true && r.rows[0].d === 90, JSON.stringify(r.rows || r.error));

  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, lot_seconds, extend_seconds, auctioneer) values ('st-trucks', 'Truck auction', true, 'live', now() + interval '5 days', 30, 15, 'Pat Gavel') returning id`);
  const ST = Number(r.rows?.[0]?.id); ok('super trucker: a live truck auction', ST > 0, r.error);
  const mk = async (o) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    const v = { title: '2016 Isuzu FVR 1000 Tray', category: 'trucks', state: 'QLD', suburb: 'Rocklea', postcode: '4106', registration: 'registered', rego_plate: 'ST' + String(id).slice(-4),
      rego_state: o.state || 'QLD', rego_expiry: 'D+200', gvm_kg: 16000, roadworthy_issued_on: 'D-30', roadworthy_note: null, plates_note: null, lo: 40000, hi: 48000, reserve: 38000, ...o };
    const day = (x) => x === null ? 'null' : /^D[+-]\d+$/.test(x) ? `(current_date ${x[1]} ${x.slice(2)})` : `'${x}'`;
    const txt = (x) => x === null || x === undefined ? 'null' : `'${String(x).replace(/'/g, "''")}'`;
    await c.query(`insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, rego_plate, rego_state, rego_expiry, method, seller_id,
        estimate_low, estimate_high, vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, gvm_kg, roadworthy_issued_on, roadworthy_note, plates_note, sale_id, odometer)
      values (${id}, 'draft', ${txt(v.title)}, ${txt(v.category)}, 'tray', 2016, 'Isuzu', 'FVR', ${txt(v.state)}, ${txt(v.suburb)}, ${txt(v.postcode)}, 5000, now() + interval '5 days', ${txt(v.registration)},
        ${v.registration === 'registered' ? txt(v.rego_plate) : 'null'}, ${v.registration === 'registered' ? txt(v.rego_state) : 'null'}, ${v.registration === 'registered' ? day(v.rego_expiry) : 'null'}, 'auction', '${U.S}',
        ${v.lo}, ${v.hi}, 'JALFVR34PG7${String(id).padStart(6, '0')}', now(), 'none', 'drives', false, listing_check_keys(), ${v.gvm_kg === null ? 'null' : v.gvm_kg}, ${day(v.roadworthy_issued_on)}, ${txt(v.roadworthy_note)}, ${txt(v.plates_note)}, ${ST}, 412000)`);
    await c.query(`insert into lot_private (lot_id, reserve_price, estimate_basis, ownership_checked_at, seller_address, pickup_notes)
      values (${id}, ${v.reserve}, 'Recent sales of the same model and year on our results page', now(), ${txt(v.address === undefined ? '12 Sample Street, ' + v.suburb + ' ' + v.state + ' ' + v.postcode : v.address)}, 'Ask for Dave at the workshop office.')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${id}, '${U.S}', 'test', 'Sam Seller', now() - interval '2 days', '{}', '{}', '{"title":"test"}', now(), now())`);
    return id;
  };
  const live = (id) => as('ADM', `update lots set status = 'live' where id = ${id} returning status`);

  // a new listing is collected from the seller and open for viewing; the rules a truck must meet to go live
  const T1 = await mk({});
  r = await as('service', `select collect_from, in_person_viewing, depot_id from lots where id = ${T1}`);
  ok('super trucker: a new listing is collected from the seller and can be viewed by appointment', r.rows?.[0]?.collect_from === 'seller' && r.rows[0].in_person_viewing === true && r.rows[0].depot_id === null, JSON.stringify(r.rows));
  await c.query(`update lots set category = 'cars' where id = ${T1}`);
  r = await live(T1); ok('super trucker: only trucks are listed', r.error?.includes('we only sell trucks'), r.error);
  await c.query(`update lots set category = 'trucks', state = 'VIC' where id = ${T1}`);
  r = await live(T1); ok('super trucker: only in the states we sell in', r.error?.includes('we sell in QLD, NSW, WA only') && r.error.includes('VIC'), r.error);
  await c.query(`update lots set state = 'QLD', gvm_kg = null where id = ${T1}`);
  r = await live(T1); ok('super trucker: a truck needs its GVM', r.error?.includes('add the GVM'), r.error);
  await c.query(`update lots set gvm_kg = 16000 where id = ${T1}`);
  const anyDepot = (await c.query(`select id from depots limit 1`)).rows[0]?.id;
  r = await as('ADM', `update lots set depot_id = '${anyDepot}' where id = ${T1}`); ok('super trucker: collected from the seller, it has no depot', r.error?.includes('it has no depot'), r.error);
  r = await as('ADM', `update lots set transport_fee = 500 where id = ${T1}`); ok('super trucker: and nothing for transport', r.error?.includes('no transport amount'), r.error);
  await c.query(`update lot_private set seller_address = '' where lot_id = ${T1}`);
  r = await live(T1); ok('super trucker: the address where it is kept must be on file', r.error?.includes('the address where it is kept'), r.error);
  await c.query(`update lot_private set seller_address = '12 Sample Street, Rocklea QLD 4106' where lot_id = ${T1}`);
  await c.query(`update lots set roadworthy_issued_on = null where id = ${T1}`);
  r = await live(T1); ok('super trucker: a Queensland heavy truck needs a certificate of inspection to be transferred', r.error?.includes('certificate of inspection'), r.error);
  await c.query(`update lots set roadworthy_issued_on = current_date - 400 where id = ${T1}`);
  r = await live(T1); ok('super trucker: and one that will still be current at the auction (12 months)', r.error?.includes('lasts 12 months'), r.error);
  await c.query(`update lot_private set reserve_price = 900 where lot_id = ${T1}`);
  await c.query(`update lots set roadworthy_issued_on = current_date - 30, estimate_low = 1000, estimate_high = 1500 where id = ${T1}`);
  r = await live(T1); ok('super trucker: a truck too cheap for our minimum premium to beat the market is refused, without blaming a tow', r.error?.includes('over_market') && r.error.includes('too cheap') && !/transport/.test(r.error), r.error);
  await c.query(`update lots set estimate_low = 40000, estimate_high = 48000 where id = ${T1}`);
  await c.query(`update lot_private set reserve_price = 38000 where lot_id = ${T1}`);
  r = await live(T1); ok('super trucker: with everything in place it goes live', r.rows?.[0]?.status === 'live', r.error);
  r = await as('service', `select fees->>'premium_rate' rate, fees->>'transport' tow, live_state, lot_price_breakdown(${T1}, 50000) b from lots where id = ${T1}`);
  const b1 = r.rows?.[0]?.b || {};
  ok('super trucker: the premium is 6% with nothing for transport: $50,000 is $53,300 all-in', Number(r.rows?.[0]?.rate) === 0.06 && Number(r.rows[0].tow) === 0 && Number(b1.premium) === 3000 && Number(b1.transport) === 0
    && Number(b1.gst) === 300 && Number(b1.total) === 53300, JSON.stringify(r.rows));
  r = await as('service', `select beats_market(50000, fees, 'trucks') ok, market_fee(50000, fees, 'trucks') m from lots where id = ${T1}`);
  ok('super trucker: under what a truck buyer pays elsewhere', r.rows?.[0]?.ok === true && Number(r.rows[0].m) > 3300, JSON.stringify(r.rows));
  r = await as('ADM', `update lots set collect_from = 'depot' where id = ${T1}`); ok("super trucker: where it's collected from can't change once bidding has opened", r.error?.includes('collect_locked'), r.error);

  // New South Wales: plates on needs a current inspection report shown with it; plates off needs the reason
  const T2 = await mk({ state: 'NSW', suburb: 'Wetherill Park', postcode: '2164', roadworthy_issued_on: null });
  r = await live(T2); ok("NSW: a truck can't be auctioned with its plates on without a current inspection report", r.error?.includes('plates on') && r.error.includes('inspection report'), r.error);
  await c.query(`update lots set roadworthy_issued_on = current_date - 50 where id = ${T2}`);
  r = await live(T2); ok('NSW: the report must be within 42 days of the auction', r.error?.includes('within 42 days'), r.error);
  await c.query(`update lots set roadworthy_issued_on = null, roadworthy_note = 'Exempt: the registration was renewed on 20 October, within 90 days of the auction' where id = ${T2}`);
  r = await live(T2); ok('NSW: or the registration was renewed within 90 days (written down)', r.rows?.[0]?.status === 'live', r.error);
  const T3 = await mk({ state: 'NSW', suburb: 'Dubbo', postcode: '2830', registration: 'unregistered', roadworthy_issued_on: null });
  r = await live(T3); ok('NSW: sold without plates, the reason is shown with it', r.error?.includes('without number plates'), r.error);
  await c.query(`update lots set plates_note = 'The registration lapsed in June and the plates were handed in (receipt on file).' where id = ${T3}`);
  r = await live(T3); ok('NSW: with the reason, it goes live', r.rows?.[0]?.status === 'live', r.error);
  const T4 = await mk({ state: 'WA', suburb: 'Welshpool', postcode: '6106', roadworthy_issued_on: null });
  r = await live(T4); ok('WA: nothing more is needed to list a registered truck', r.rows?.[0]?.status === 'live', r.error);

  // viewing by appointment: verified members only, who agree we introduced them; the address only on a confirmed booking
  const d1 = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), dAuction = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
  const sl = (day) => JSON.stringify([{ day, part: 'morning' }]);
  r = await as('anon', `select request_viewing(${T1}, 'in_person', $1::jsonb, null, true)`, [sl(d1)]); ok("viewing: signed-out visitors can't ask", !!r.error, r.error);
  U.V = '77777777-7777-4777-8777-777777777777';
  await c.query(`insert into auth.users (id, email) values ('${U.V}', 'visitor@x.au')`);
  r = await as('V', `select request_viewing(${T1}, 'in_person', $1::jsonb, null, true)`, [sl(d1)]); ok('viewing: only members who could bid (ID and mobile verified)', r.error?.includes('viewing_needs_id'), r.error);
  r = await as('A', `select request_viewing(${T1}, 'video', $1::jsonb, null, true)`, [sl(d1)]); ok('viewing: in person only, no video calls with an owner', r.error?.includes('viewing_not_offered'), r.error);
  r = await as('A', `select request_viewing(${T1}, 'in_person', $1::jsonb)`, [sl(d1)]); ok("viewing: not without agreeing that we're making the introduction", r.error?.includes('viewing_ack'), r.error);
  r = await as('S', `select request_viewing(${T1}, 'in_person', $1::jsonb, null, true)`, [sl(d1)]); ok("viewing: not your own truck", r.error?.includes('viewing_own_vehicle'), r.error);
  r = await as('A', `select request_viewing(${T1}, 'in_person', $1::jsonb, null, true)`, [sl(dAuction)]); ok('viewing: not on or after the auction day', r.error?.includes('viewing_times_range'), r.error);
  r = await as('A', `select request_viewing(${T1}, 'in_person', $1::jsonb, 'Bringing my mechanic', true) v`, [sl(d1)]);
  const VW = r.rows?.[0]?.v?.id, VREF = r.rows?.[0]?.v?.ref; ok('viewing: a verified member asks for a time', !!VW && /^VW-/.test(VREF || ''), r.error);
  r = await as('service', `select ack_text, ack_version, ack_at, address_sent_at, viewing_ack_text() t from viewings where id = '${VW}'`);
  const ackTs = (fs.readFileSync(ROOT + '/src/lib/viewings.ts', 'utf8').match(/export const viewingAck = \(days: number\) =>\s*`([^`]+)`/) || [])[1]?.replace('${days}', '90');
  ok('viewing: what they agreed to is kept word for word, with the terms version and the time', r.rows?.[0]?.ack_text === r.rows[0].t && r.rows[0].ack_version === '2026-12-02' && !!r.rows[0].ack_at && r.rows[0].address_sent_at === null, JSON.stringify(r.rows));
  ok('viewing: the agreement names us, the 90 days, the premium, the address and the owner being told', /Super Trucker/.test(r.rows[0].t) && /within 90 days after/.test(r.rows[0].t) && /buyer's premium/.test(r.rows[0].t)
    && /won't share it/.test(r.rows[0].t) && /gives the owner my name/.test(r.rows[0].t) && /no road test/.test(r.rows[0].t), r.rows[0].t);
  ok('viewing: the website shows the same words the database records', ackTs === r.rows[0].t, JSON.stringify([ackTs, r.rows[0].t]));
  r = await as('A', `select request_viewing(${T1}, 'in_person', $1::jsonb, null, true)`, [sl(d1)]); ok('viewing: one open request per truck', r.error?.includes('viewing_already'), r.error);
  r = await as('A', `select seller_address from lot_private where lot_id = ${T1}`); ok("viewing: asking doesn't show the address", (r.rows || []).length === 0, JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.ADM}' and kind = 'staff' and title = 'Viewing request ${VREF}'`); ok('viewing: staff are told to agree a time with the owner', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));
  r = await as('A', `select admin_viewing('${VW}', 'confirm', now() + interval '2 days')`); ok("viewing: members can't confirm one", r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_viewing('${VW}', 'confirm', now() + interval '2 days', null, 'Gate 3 on the service road.')`); ok('viewing: staff confirm the time agreed with the owner', !r.error, r.error);
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title like 'Viewing booked:%' order by created_at desc limit 1`);
  ok('viewing: the member gets the address, the owner\'s notes and the rules, only now', /12 Sample Street, Rocklea QLD 4106/.test(r.rows?.[0]?.body || '') && r.rows[0].body.includes(VREF) && /Ask for Dave/.test(r.rows[0].body)
    && /no road test/.test(r.rows[0].body) && /every sale goes through Tyrebiter/.test(r.rows[0].body) && /Gate 3/.test(r.rows[0].body), r.rows?.[0]?.body);
  ok('viewing: the time is on the truck\'s own clock, named', /\(Queensland time\) at 12 Sample Street/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);
  r = await as('service', `select local_when('2026-12-01 02:00+00', 'WA') wa, local_when('2026-11-30 23:00+00', 'NSW') nsw, local_when('2026-12-01 00:00+00', 'QLD') qld`);
  ok('viewing times: Perth two hours behind, Sydney an hour ahead in summer, each named', r.rows?.[0]?.wa === 'Tuesday 1 December, 10:00 am (Perth time)' && r.rows[0].nsw === 'Tuesday 1 December, 10:00 am (Sydney time)' && r.rows[0].qld === 'Tuesday 1 December, 10:00 am (Queensland time)', JSON.stringify(r.rows || r.error));
  r = await as('service', `update lots set configuration = 'six by four' where id = ${T1}`); ok('truck specs: a configuration is axles by driven axles', !!r.error, r.error);
  r = await as('service', `update lots set cab = 'penthouse' where id = ${T1}`); ok('truck specs: the cab is day, sleeper or crew', !!r.error, r.error);
  r = await as('service', `select body from outbox where dedupe_key like 'viewing-seller:${VW}%' limit 1`);
  ok('viewing: the owner is told who is coming, by name, and that we introduced them', /Amy Ash will come to view it/.test(r.rows?.[0]?.body || '') && /We introduced them to you/.test(r.rows[0].body) && /section 2 of your agreement/.test(r.rows[0].body)
    && /say no and tell us/.test(r.rows[0].body) && !/0411111111/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select status, host, address_sent_at from viewings where id = '${VW}'`); ok('viewing: when the address left our hands is on the booking', r.rows?.[0]?.status === 'confirmed' && !!r.rows[0].address_sent_at, JSON.stringify(r.rows));
  r = await as('ADM', `select name, how, ref from lot_introductions(${T1})`); ok('introductions: staff can list everyone we introduced to a truck', r.rows?.some((x) => x.name === 'Amy Ash' && x.how === 'viewing' && x.ref === VREF), JSON.stringify(r.rows || r.error));
  r = await as('A', `select * from lot_introductions(${T1})`); ok("introductions: members can't", (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select * from lot_introductions(${T1})`); ok("introductions: nor can visitors", !!r.error, JSON.stringify(r.rows));
  await c.query(`update lots set in_person_viewing = false where id = ${T4}`);
  r = await as('A', `select request_viewing(${T4}, 'in_person', $1::jsonb, null, true)`, [sl(d1)]); ok("viewing: not where the owner can't host one", r.error?.includes('viewing_in_person_off'), r.error);

  // our mobile mechanic (migration 38): a paid service. Staff book a time with the owner, the member pays, the report
  // goes to the member, and it can't be closed until what it found is on the listing for every bidder.
  const ms = (day, part = 'morning') => JSON.stringify([{ day, part }]);
  r = await as('anon', `select request_inspection(${T1}, $1::jsonb, null, true)`, [ms(d1)]); ok("mechanic: signed-out visitors can't book", !!r.error, r.error);
  r = await as('V', `select request_inspection(${T1}, $1::jsonb, null, true)`, [ms(d1)]); ok('mechanic: only members who could bid (ID and mobile verified)', r.error?.includes('inspection_needs_id'), r.error);
  r = await as('A', `select request_inspection(${T1}, $1::jsonb)`, [ms(d1)]); ok('mechanic: not without agreeing to how it works', r.error?.includes('inspection_ack'), r.error);
  r = await as('S', `select request_inspection(${T1}, $1::jsonb, null, true)`, [ms(d1)]); ok('mechanic: not your own truck', r.error?.includes('inspection_own_vehicle'), r.error);
  r = await as('A', `select request_inspection(${T1}, $1::jsonb, null, true)`, [ms(d1, 'evening')]); ok('mechanic: mornings or afternoons', r.error?.includes('inspection_times'), r.error);
  r = await as('A', `select request_inspection(${T1}, $1::jsonb, null, true)`, [ms(dAuction)]); ok('mechanic: not on or after the auction day', r.error?.includes('inspection_times_range'), r.error);
  r = await as('A', `select request_inspection(${T1}, $1::jsonb, 'Please check the hoist rams', true) v`, [ms(d1)]);
  const MI = r.rows?.[0]?.v?.id, MREF = r.rows?.[0]?.v?.ref;
  ok('mechanic: a verified member books our mechanic, at the set fee', !!MI && /^IN-/.test(MREF || '') && Number(r.rows[0].v.fee) === 495, JSON.stringify(r.rows || r.error));
  r = await as('service', `select ack_text, ack_version, inspection_ack_text(495) t, fee from mechanic_inspections where id = '${MI}'`);
  const mackTs = (fs.readFileSync(ROOT + '/src/lib/inspections.ts', 'utf8').match(/export const inspectionAck = \(fee: number\) =>\s*`([^`]+)`/) || [])[1]?.replace('${feeText(fee)}', '495');
  ok('mechanic: what they agreed to is kept word for word, with the terms version', r.rows?.[0]?.ack_text === r.rows[0].t && r.rows[0].ack_version === '2026-12-02' && Number(r.rows[0].fee) === 495, JSON.stringify(r.rows));
  ok('mechanic: the agreement says no road test, an opinion on the day, the owner is told, faults go on the listing, and the refund rule',
    /no road test/.test(r.rows[0].t) && /opinion on the day/.test(r.rows[0].t) && /owner is told what the mechanic finds/.test(r.rows[0].t)
    && /added to the listing for every bidder/.test(r.rows[0].t) && /full refund until 24 hours before/.test(r.rows[0].t) && /\$495 including GST/.test(r.rows[0].t), r.rows[0].t);
  ok('mechanic: the website shows the same words the database records', mackTs === r.rows[0].t, JSON.stringify([mackTs, r.rows[0].t]));
  r = await as('A', `select request_inspection(${T1}, $1::jsonb, null, true)`, [ms(d1)]); ok('mechanic: one open booking per truck', r.error?.includes('inspection_already'), r.error);
  r = await as('B', `select count(*)::int n from mechanic_inspections where id = '${MI}'`); ok("mechanic: other members can't see someone's booking", r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
  r = await as('A', `select status from mechanic_inspections where id = '${MI}'`); ok('mechanic: the member sees their own', r.rows?.[0]?.status === 'requested', JSON.stringify(r.rows || r.error));
  r = await as('A', `update mechanic_inspections set status = 'done' where id = '${MI}'`); ok("mechanic: members can't change a booking themselves", !!r.error || r.count === 0, JSON.stringify(r));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.ADM}' and kind = 'staff' and title = 'Mechanic inspection asked for: ${MREF}'`);
  ok('mechanic: staff are told to agree a time', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));
  r = await as('A', `select admin_inspection('${MI}', 'book', now() + interval '2 days', 'Kev Walsh')`); ok("mechanic: members can't book the time", r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'paid')`); ok('mechanic: nothing is paid before a time is booked', r.error?.includes('inspection_not_booked'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'book', now() + interval '1 hour', 'Kev Walsh')`); ok('mechanic: booked at least 12 hours ahead', r.error?.includes('inspection_time'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'book', now() + interval '10 days', 'Kev Walsh')`); ok('mechanic: never after the auction', r.error?.includes('inspection_after_auction'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'book', now() + interval '2 days', '')`); ok('mechanic: staff name who goes', r.error?.includes('inspection_mechanic'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'book', now() + interval '2 days', 'Kev Walsh, Super Trucker mobile mechanic')`); ok('mechanic: staff book the time agreed with the owner', !r.error, r.error);
  r = await as('service', `select status, pay_by >= now() + interval '5 hours' and pay_by <= starts_at - interval '3 hours' good from mechanic_inspections where id = '${MI}'`);
  ok('mechanic: booked, to be paid before the visit', r.rows?.[0]?.status === 'booked' && r.rows[0].good, JSON.stringify(r.rows));
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title like 'Inspection booked:%' order by created_at desc limit 1`);
  ok("mechanic: the member is sent the amount, the reference and the time on the truck's clock, and never the address",
    new RegExp(`pay \\$495 \\(including GST\\) by bank transfer with the reference ${MREF}`).test(r.rows?.[0]?.body || '') && /\(Queensland time\)/.test(r.rows[0].body)
    && /You don't need to be there/.test(r.rows[0].body) && !/Sample Street|Ask for Dave/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select body from outbox where dedupe_key like 'inspection-seller:${MI}%' limit 1`);
  ok("mechanic: the owner is told when, what they'll do and that there's no road test, but not who booked it",
    /Our mechanic, Kev Walsh/.test(r.rows?.[0]?.body || '') && /no road test, and nothing taken apart/.test(r.rows[0].body) && !/Amy|Ash/.test(r.rows[0].body), r.rows?.[0]?.body);
  const REPORT = `bookings/${MI}/report-1.pdf`, FOUND = 'Starts and idles well. Front left brake chamber leaking; both steer tyres at 40%.';
  r = await as('ADM', `select admin_inspection('${MI}', 'done', null, null, null, '${REPORT}', '${FOUND}', true)`); ok('mechanic: not closed before it is paid', r.error?.includes('inspection_not_paid'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'paid', null, null, 'Bank ref 4471')`); ok('mechanic: staff record the payment', !r.error, r.error);
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title = 'Paid: your inspection of the 2016 Isuzu FVR 1000 Tray' limit 1`);
  ok('mechanic: the member is told it is paid, with their tax invoice', /\$495 for inspection/.test(r.rows?.[0]?.body || '') && /tax invoice/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('ADM', `select admin_inspection('${MI}', 'done', null, null, null, 'bookings/someone-else/report.pdf', '${FOUND}', true)`); ok('mechanic: the report is the one uploaded for this booking', r.error?.includes('inspection_report'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'done', null, null, null, '${REPORT}', 'All fine.', true)`); ok('mechanic: with the findings written down', r.error?.includes('inspection_summary'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'done', null, null, null, '${REPORT}', '${FOUND}', false)`); ok('mechanic: not closed until what it found is on the listing for every bidder', r.error?.includes('inspection_faults_listed'), r.error);
  r = await as('ADM', `select admin_inspection('${MI}', 'done', null, null, null, '${REPORT}', '${FOUND}', true)`); ok('mechanic: closed with the report', !r.error, r.error);
  r = await as('A', `select status, report_path, summary, faults_listed from mechanic_inspections where id = '${MI}'`);
  ok('mechanic: the member who booked it has the report and the findings', r.rows?.[0]?.status === 'done' && r.rows[0].report_path === REPORT && r.rows[0].summary === FOUND && r.rows[0].faults_listed === true, JSON.stringify(r.rows));
  r = await as('service', `select body from outbox where dedupe_key like 'inspection-seller-done:${MI}%' limit 1`);
  ok('mechanic: the owner is told what was found, and that every bidder sees it', /brake chamber leaking/.test(r.rows?.[0]?.body || '') && /every bidder sees it/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('A', `select cancel_inspection('${MI}')`); ok("mechanic: a finished one can't be cancelled", r.error?.includes('inspection_not_open'), r.error);
  // paid, then cancelled more than 24 hours out: a full refund, recorded once
  r = await as('B', `select request_inspection(${T1}, $1::jsonb, null, true) v`, [ms(d1, 'afternoon')]); const MI2 = r.rows?.[0]?.v?.id;
  await as('ADM', `select admin_inspection('${MI2}', 'book', now() + interval '3 days', 'Kev Walsh')`);
  await as('ADM', `select admin_inspection('${MI2}', 'paid')`);
  r = await as('B', `select cancel_inspection('${MI2}') c`); ok('mechanic: cancelled more than 24 hours out, the fee comes back', Number(r.rows?.[0]?.c?.refund) === 495, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'inspection-off:${MI2}%'`); ok('mechanic: and the owner is told nobody is coming', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows));
  r = await as('service', `select account_deletion_blockers('${U.B}') b`); ok('mechanic: a refund still to come holds the account open', (r.rows?.[0]?.b || []).some((x) => /mechanic inspection/.test(x)), JSON.stringify(r.rows));
  r = await as('ADM', `select admin_inspection('${MI2}', 'refunded')`); ok('mechanic: staff record the refund', !r.error, r.error);
  r = await as('ADM', `select admin_inspection('${MI2}', 'refunded')`); ok('mechanic: only once', r.error?.includes('inspection_no_refund'), r.error);
  // within 24 hours of a paid visit: no cancelling online
  r = await as('B', `select request_inspection(${T1}, $1::jsonb, null, true) v`, [ms(d1)]); const MI3 = r.rows?.[0]?.v?.id;
  await as('ADM', `select admin_inspection('${MI3}', 'book', now() + interval '13 hours', 'Kev Walsh')`);
  await as('ADM', `select admin_inspection('${MI3}', 'paid')`);
  r = await as('B', `select cancel_inspection('${MI3}')`); ok('mechanic: within 24 hours of the visit it can only be called off by us', r.error?.includes('inspection_too_late'), r.error);
  r = await as('ADM', `select admin_inspection('${MI3}', 'decline', null, null, 'Owner unavailable')`); ok("mechanic: a paid booking isn't declined, it's cancelled (with the refund)", r.error?.includes('inspection_paid_cancel'), r.error);
  r = await as('ADM', `select admin_inspection('${MI3}', 'cancel', null, null, 'The owner has to move the truck that day.')`); ok('mechanic: staff can cancel a paid one', !r.error, r.error);
  r = await as('service', `select status, refund_due::int rd from mechanic_inspections where id = '${MI3}'`); ok('mechanic: with a full refund due', r.rows?.[0]?.status === 'cancelled' && r.rows[0].rd === 495, JSON.stringify(r.rows));
  // not paid in time: it lapses on the clock
  r = await as('B', `select request_inspection(${T1}, $1::jsonb, null, true) v`, [ms(d1)]); const MI4 = r.rows?.[0]?.v?.id;
  await as('ADM', `select admin_inspection('${MI4}', 'book', now() + interval '2 days', 'Kev Walsh')`);
  await c.query(`update mechanic_inspections set pay_by = now() - interval '1 minute' where id = '${MI4}'`);
  await as('service', `select inspection_sweep()`);
  r = await as('service', `select status, staff_note from mechanic_inspections where id = '${MI4}'`); ok("mechanic: a booking that isn't paid in time lapses", r.rows?.[0]?.status === 'cancelled' && /paid in time/.test(r.rows[0].staff_note || ''), JSON.stringify(r.rows));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.B}' and title = 'Your inspection booking lapsed'`); ok('mechanic: and the member is told', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));
  r = await as('A', `select inspection_sweep()`); ok("mechanic: members can't run the clock", !!r.error, r.error);
  // a request left open when the truck closes is called off by the clock (asserted after the sale below)
  r = await as('B', `select request_inspection(${T1}, $1::jsonb, null, true) v`, [ms(d1)]); const MI5 = r.rows?.[0]?.v?.id;
  ok('mechanic: a member can ask again after a booking closes', !!MI5, r.error);

  // the details truck buyers look for: checked values, and a change on a listing that's open is a key fact
  r = await as('service', `update lots set brakes = 'magnetic' where id = ${T1}`); ok('truck details: brakes from the list', !!r.error, r.error);
  r = await as('service', `update lots set features = array['aircon', 'jacuzzi'] where id = ${T1}`); ok('truck details: features from the list', !!r.error, r.error);
  r = await as('service', `update lots set wheelbase_mm = 50 where id = ${T1}`); ok('truck details: a wheelbase in millimetres', !!r.error, r.error);
  r = await as('service', `update lots set engine_hp = 330, gcm_kg = 32000, features = array['aircon', 'pto'] where id = ${T1} returning status`);
  ok('truck details: staff can fill them in on a live listing', r.rows?.[0]?.status === 'live', JSON.stringify(r.rows || r.error));
  r = await as('anon', `select field, before, after from lot_corrections where lot_id = ${T1} and field in ('engine_hp', 'gcm_kg', 'features') order by field`);
  ok('truck details: every change is logged where bidders can see it, in plain words', r.rows?.length === 3 && r.rows[0].after === '330 hp' && r.rows[0].before === 'not stated' && r.rows[1].after === 'Air conditioning, PTO' && r.rows[2].after === '32,000 kg', JSON.stringify(r.rows || r.error));

  // sold and paid: no tow, no depot. The buyer books a time, and the address comes with the confirmation.
  const sold = async (lot, price, buyer = U.A) => {
    const id = (await c.query(`select create_invoice(${lot}, '${buyer}', ${price}, 'auction') id`)).rows[0].id;
    await c.query(`update lots set status = 'sold', winner_id = '${buyer}', sold_price = ${price} where id = ${lot}`);
    await c.query(`update invoices set status = 'paid', paid_at = now() where id = '${id}'`);
    return id;
  };
  const I1 = await sold(T1, 45000);
  r = await as('service', `select total, premium, transport, gst from invoices where id = '${I1}'`);
  ok('seller collection: $45,000 is invoiced at $47,970 (6% premium of $2,700, no transport)', Number(r.rows?.[0]?.premium) === 2700 && Number(r.rows[0].transport) === 0 && Number(r.rows[0].total) === 47970, JSON.stringify(r.rows));
  r = await as('service', `select (select count(*)::int from transport_jobs where invoice_id = '${I1}') jobs, (select registration from ownership_transfers where invoice_id = '${I1}') reg, (select collect_by from invoices where id = '${I1}') by`);
  ok('seller collection: no transport job, and no collection window until the notice of disposal is lodged', r.rows?.[0]?.jobs === 0 && r.rows[0].reg === 'registered' && r.rows[0].by === null, JSON.stringify(r.rows));
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title like 'Paid in full.%' order by created_at desc limit 1`);
  ok('seller collection: the buyer is told to book a time to collect it from the seller', /collect the 2016 Isuzu FVR 1000 Tray from the seller in Rocklea, QLD/.test(r.rows?.[0]?.body || '') && /release code/.test(r.rows[0].body) && !/depot|transport partner/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select body from outbox where dedupe_key like 'transfer-seller:${I1}%' limit 1`);
  ok('seller collection: the seller is told to hand it over only on the release code, and never to take money', /release code/.test(r.rows?.[0]?.body || '') && /never take money/.test(r.rows[0].body) && /We lodge the notice of disposal for you/.test(r.rows[0].body)
    && !/transport partner/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.ADM}' and kind = 'staff' and title like 'Paid in full:%'`); ok('seller collection: staff are told to lodge the notice of disposal', r.rows?.[0]?.n >= 1);
  r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${I1}', ${T1}, '${U.A}', 'Sat', 'Morning')`);
  ok("seller collection: no booking until the seller's side is lodged", r.error?.includes('transfer_not_done'), r.error);
  const TID1 = (await c.query(`select id from ownership_transfers where invoice_id = '${I1}'`)).rows[0].id;
  r = await as('ADM', `select admin_transfer_lodged('${TID1}', 'NOD-5521')`); ok('seller collection: staff lodge it for the owner', !r.error, r.error);
  r = await as('service', `select collect_by from invoices where id = '${I1}'`); const by1 = r.rows?.[0]?.collect_by; ok('seller collection: that opens the collection window, with nothing to wait for at a depot', !!by1, JSON.stringify(r.rows));
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title like 'Ready to collect:%' order by created_at desc limit 1`);
  ok('seller collection: ready to collect, from the seller', /from the seller in Rocklea, QLD/.test(r.rows?.[0]?.body || '') && !/depot/.test(r.rows[0].body), r.rows?.[0]?.body);
  await as('service', `select collection_ready('${I1}')`);
  r = await as('service', `select collect_by from invoices where id = '${I1}'`); ok("seller collection: asking again doesn't move the deadline", String(r.rows?.[0]?.collect_by) === String(by1), JSON.stringify(r.rows));
  r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${I1}', ${T1}, '${U.A}', 'Sat', 'Morning') returning id, seller_token, release_code`);
  const C1 = r.rows?.[0] || {}; ok('seller collection: the buyer books a time', !!C1.seller_token, r.error);
  r = await as('A', `select * from invoice_pickup('${I1}')`);
  ok('seller collection: before the time is confirmed the buyer sees the suburb, not the street', r.rows?.[0]?.collect_from === 'seller' && r.rows[0].suburb === 'Rocklea' && r.rows[0].address === null && r.rows[0].notes === null, JSON.stringify(r.rows || r.error));
  r = await as('S', `select * from seller_lot_collection(${T1})`); ok("seller collection: the seller sees a request, with no name and no link yet", r.rows?.[0]?.status === 'requested' && r.rows[0].collector === null && r.rows[0].seller_token === null, JSON.stringify(r.rows || r.error));
  await as('service', `update collections set status = 'confirmed', confirmed_for = 'Saturday 10am' where id = '${C1.id}'`);
  r = await as('A', `select * from invoice_pickup('${I1}')`);
  ok('seller collection: once confirmed, the buyer has the address and the owner\'s notes', r.rows?.[0]?.address === '12 Sample Street, Rocklea QLD 4106' && /Ask for Dave/.test(r.rows[0].notes || ''), JSON.stringify(r.rows || r.error));
  r = await as('B', `select * from invoice_pickup('${I1}')`); ok("seller collection: nobody else's invoice shows it", (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select * from invoice_pickup('${I1}')`); ok("seller collection: nor a visitor", !!r.error, JSON.stringify(r.rows));
  r = await as('S', `select * from seller_lot_collection(${T1})`);
  ok('seller collection: the seller sees the time, who is coming and their handover link', r.rows?.[0]?.confirmed_for === 'Saturday 10am' && r.rows[0].collector === 'Amy Ash' && r.rows[0].seller_token === C1.seller_token, JSON.stringify(r.rows || r.error));
  r = await as('B', `select * from seller_lot_collection(${T1})`); ok("seller collection: only that truck's seller", (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select complete_handover('${C1.seller_token}', '${C1.release_code === '000000' ? '111111' : '000000'}', 412050, 2, '') h`); ok('seller collection: the wrong code hands nothing over', r.rows?.[0]?.h?.ok === false, JSON.stringify(r.rows || r.error));
  r = await as('service', `select complete_handover('${C1.seller_token}', '${C1.release_code}', 412050, 2, 'All as listed') h`); ok('seller collection: the seller hands it over on the release code', r.rows?.[0]?.h?.ok === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select body from notifications where user_id = '${U.A}' and title like 'Collected: 2016 Isuzu%' order by created_at desc limit 1`);
  ok('seller collection: the buyer is told it is theirs now, with no depot in it', /^Handed over\. The vehicle is now your responsibility/.test(r.rows?.[0]?.body || '') && !/depot/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select body from outbox where dedupe_key like 'collected-seller:${C1.id}%' limit 1`); ok('seller collection: the seller hears when they are paid', /The handover is recorded\./.test(r.rows?.[0]?.body || '') && /claim window/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `select claim_until, collected_at from invoices where id = '${I1}'`); ok('seller collection: the claim window starts at the handover', !!r.rows?.[0]?.claim_until && !!r.rows[0].collected_at, JSON.stringify(r.rows));
  await as('service', `select viewing_sweep()`);
  r = await as('service', `select status from viewings where id = '${VW}'`); ok('viewing: a booking on a truck that has sold is called off', r.rows?.[0]?.status === 'cancelled', JSON.stringify(r.rows));
  await as('service', `select inspection_sweep()`);
  r = await as('service', `select status, refund_due from mechanic_inspections where id = '${MI5}'`);
  ok('mechanic: a request on a truck that has sold is called off, with nothing to refund', r.rows?.[0]?.status === 'cancelled' && r.rows[0].refund_due === null, JSON.stringify(r.rows));
  r = await as('service', `select status from mechanic_inspections where id = '${MI}'`); ok('mechanic: a finished inspection stays finished', r.rows?.[0]?.status === 'done', JSON.stringify(r.rows));
  r = await as('ADM', `select how from lot_introductions(${T1})`); ok('introductions: the record of the viewing outlives the booking', r.rows?.some((x) => x.how === 'viewing'), JSON.stringify(r.rows));

  // an unregistered truck: nothing to lodge, so the window opens at payment; it still can't be driven off without a permit
  const I3 = await sold(T3, 56000, U.B);
  r = await as('service', `select collect_by, (select count(*)::int from transport_jobs where invoice_id = '${I3}') jobs from invoices where id = '${I3}'`);
  ok('seller collection: an unregistered truck can be booked as soon as it is paid for', !!r.rows?.[0]?.collect_by && r.rows[0].jobs === 0, JSON.stringify(r.rows));
  r = await as('service', `select body from notifications where user_id = '${U.B}' and title like 'Paid in full.%' order by created_at desc limit 1`);
  ok('seller collection: its buyer is asked how they will move it', /sold unregistered/.test(r.rows?.[0]?.body || '') && /a carrier, your own float or trailer, or a permit/.test(r.rows[0].body) && /from the seller in Dubbo, NSW/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('service', `insert into collections (invoice_id, lot_id, buyer_id, preferred_day, preferred_time) values ('${I3}', ${T3}, '${U.B}', 'Mon', 'Morning') returning id, seller_token, release_code`);
  const C3 = r.rows?.[0] || {}; ok('seller collection: and books a time', !!C3.seller_token, r.error);
  await as('service', `update collections set status = 'confirmed', confirmed_for = 'Monday 9am' where id = '${C3.id}'`);
  r = await as('service', `select complete_handover('${C3.seller_token}', '${C3.release_code}', 1240000, 2, '')`); ok("seller collection: the seller can't let an unregistered truck go without saying how it left", r.error?.includes('unreg_how'), r.error);
  r = await as('service', `select complete_handover('${C3.seller_token}', '${C3.release_code}', 1240000, 2, '', 'carrier') h`); ok('seller collection: on a float, it goes', r.rows?.[0]?.h?.ok === true, JSON.stringify(r.rows || r.error));

  // a truck that didn't sell goes into the next auction: never sold by private treaty afterwards
  await c.query(`alter table lots disable trigger user`);
  await c.query(`update lots set status = 'passed' where id = ${T4}`);
  await c.query(`alter table lots enable trigger user`);
  r = await as('service', `select after_auction_check(${T4}) x`);
  ok('after the auction: a truck is sold under the hammer only', r.rows?.[0]?.x?.ok === false && r.rows[0].x.code === 'heavy' && /next auction/.test(r.rows[0].x.why), JSON.stringify(r.rows || r.error));
  await c.query(`update settings set value = value || '{"after_auction_heavy": true}' where key = 'selling'`);
  r = await as('service', `select after_auction_check(${T4}) x`); ok('after the auction: unless the setting is changed', r.rows?.[0]?.x?.code !== 'heavy', JSON.stringify(r.rows || r.error));
  await c.query(`update settings set value = value || '{"after_auction_heavy": false}' where key = 'selling'`);

  // the older way still works for a listing that was sold on the depot promise
  r = await as('service', `select count(*)::int n from lots where collect_from = 'depot'`); ok('depot: listings made the old way keep their depot', r.rows?.[0]?.n > 0, JSON.stringify(r.rows));
}

// ---------- the seller's appointment on Queensland's approved form (Form 9): countersigned, copied, 30 days' notice (migration 39) ----------
{
  for (const fn of [`appointment_in_force(1)`, `appointment_copy_sent(gen_random_uuid())`, `appointment_notice_core(1, 'us', null)`]) {
    r = await as('A', `select ${fn}`); ok(`appointment: members can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
  for (const fn of [`seller_end_appointment(1)`, `admin_end_appointment(1, null)`, `admin_countersign_appointment(gen_random_uuid(), 'x')`, `seller_lot_appointment(1)`]) {
    r = await as('anon', `select ${fn}`); ok(`appointment: signed-out visitors can't call ${fn.split('(')[0]}`, !!r.error, r.error);
  }
  await c.query(`update settings set value = value || '{"require_checks": true}' where key = 'selling'`);
  await c.query(`update settings set value = value || '{"live_only": true}' where key = 'auction'`);
  const sale = async (slug, startsIn) => Number((await as('ADM', `insert into sales (slug, title, published, mode, starts_at, lot_seconds, extend_seconds, auctioneer)
    values ('${slug}', 'Appointment check', true, 'live', now() + interval '${startsIn}', 30, 15, 'Pat Gavel') returning id`)).rows?.[0]?.id);
  const truck = async (saleId, order, signedAgo, status = 'live') => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, start_price, ends_at, method, seller_id, estimate_low, estimate_high, state)
      values (${id}, '${status}', 'Appointment truck ${order}', 'trucks', 1000, now() + interval '1 day', 'auction', '${U.S}', 20000, 24000, 'QLD')`);
    await c.query(`insert into lot_private (lot_id, estimate_basis) values (${id}, 'Recent sales of the same model and year on our results page') on conflict (lot_id) do update set estimate_basis = excluded.estimate_basis`);
    await c.query(`update lots set sale_id = ${saleId}, sale_order = ${order} where id = ${id}`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at)
      values (${id}, '${U.S}', 'test', 'Sam Seller', now() - interval '${signedAgo} days', '{}', '{}', '{"title":"test"}', now(), now())`);
    return id;
  };

  // the live room never offers a truck whose appointment has ended; relisting stays inside the term
  const NOW = await sale('ap-now', '-1 minute');
  const OLD = await truck(NOW, 1, 100), CUR = await truck(NOW, 2, 5);
  r = await as('service', `select appointment_in_force(${OLD}) o, appointment_in_force(${CUR}) c`);
  ok('appointment: 90 days from signing, then it has ended', r.rows?.[0]?.o === false && r.rows[0].c === true, JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_live_start(${NOW}) id`);
  ok('appointment: the live room skips a truck whose appointment has ended', Number(r.rows?.[0]?.id) === CUR, JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_live_end(${NOW})`); ok('appointment: the sale ends', !r.error, r.error);
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select status, not_offered from lots where id = ${OLD}`);
  ok("appointment: the one it couldn't offer is passed in as not offered", r.rows?.[0]?.status === 'passed' && r.rows[0].not_offered === true, JSON.stringify(r.rows));
  r = await as('service', `select (select count(*)::int from lots where relisted_from = ${OLD}) o, (select count(*)::int from lots where relisted_from = ${CUR}) c`);
  ok("appointment: no relisting after the appointment ends; inside it, it's relisted", r.rows?.[0]?.o === 0 && r.rows[0].c === 1, JSON.stringify(r.rows));

  // either side may end it on 30 days' written notice
  const LATER = await sale('ap-later', '40 days');
  const NT = await truck(LATER, 1, 1, 'draft'), NU = await truck(LATER, 2, 1, 'draft');
  r = await as('S', `select seller_lot_appointment(${NT}) x`);
  ok("appointment: the seller's dashboard shows their appointment", !!r.rows?.[0]?.x?.id && r.rows[0].x.has_form === true && !!r.rows[0].x.countersigned_at, JSON.stringify(r.rows || r.error));
  r = await as('A', `select seller_lot_appointment(${NT}) x`); ok("appointment: and no one else's", r.rows?.[0]?.x === null, JSON.stringify(r.rows || r.error));
  r = await as('A', `select seller_end_appointment(${NT})`); ok("appointment: only the seller can give the seller's notice", r.error?.includes('forbidden'), r.error);
  r = await as('S', `select seller_end_appointment(${NT}) x`); const nx = r.rows?.[0]?.x;
  ok("appointment: the seller's notice ends it 30 days from now", !!nx && Math.abs(new Date(nx.ends_at) - Date.now() - 30 * 864e5) < 6e5 && nx.by === 'seller' && nx.already === false, JSON.stringify(r.rows || r.error));
  ok('appointment: and flags the auction after the end', Array.isArray(nx?.late) && nx.late.some((x) => Number(x.lot) === NT), JSON.stringify(nx));
  r = await as('S', `select seller_end_appointment(${NT}) x`); ok('appointment: notice is given once', r.rows?.[0]?.x?.already === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'appointment-notice:%'`); ok('appointment: staff and the seller are told', r.rows?.[0]?.n >= 2, JSON.stringify(r.rows));
  r = await as('service', `select body from outbox where dedupe_key like 'appointment-notice:%' and kind = 'seller' limit 1`);
  ok("appointment: the seller's confirmation gives the end date and how to end it sooner", /30 days from today/.test(r.rows?.[0]?.body || '') && /withdrawal/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('ADM', `update lots set status = 'live' where id = ${NT}`);
  ok("appointment: it can't go into an auction after the notice ends it", r.error?.includes("after 30 days' notice"), r.error);
  r = await as('A', `select admin_end_appointment(${NU}, 'x')`); ok("appointment: only staff give our notice", r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_end_appointment(${NU}, 'The seller asked us to') x`); ok('appointment: we can give notice too', r.rows?.[0]?.x?.by === 'us', JSON.stringify(r.rows || r.error));
  r = await as('service', `select notice_by, notice_note from seller_agreements where lot_id = ${NU}`); ok('appointment: who gave notice is recorded, with the note', r.rows?.[0]?.notice_by === 'us' && r.rows[0].notice_note === 'The seller asked us to', JSON.stringify(r.rows));
  r = await as('ADM', `select admin_countersign_appointment((select id from seller_agreements where lot_id = ${OLD}), 'Rory McGann')`);
  ok("appointment: an appointment that has ended can't be countersigned", r.error?.includes('already countersigned') || r.error?.includes('already ended'), r.error);
}

// ---------- The weekly auction, Truck Dealers Australia's fees, a card on file and a hold when you win (migration 40) ----------
{
  await c.query(`update settings set value = $1::jsonb where key = 'fees'`, [JSON.stringify(WEEKLY_REAL.f)]);
  await c.query(`update settings set value = value || $1::jsonb where key = 'auction'`, [JSON.stringify({ format: 'weekly', payment_days: 3, live_only: true,
    weekly: { ...WEEKLY_REAL.a.weekly, auctioneer: 'Pat Gavel' } })]);
  await c.query(`update settings set value = value || $1::jsonb where key = 'selling'`, [JSON.stringify({ ...NEW_WAY, states: ['QLD'], require_checks: true })]);
  ok('weekly: the migration sets the weekly auction, the tiered premium, the $300 admin fee before GST, the card hold and 3 business days to pay',
    WEEKLY_REAL.a.format === 'weekly' && Number(WEEKLY_REAL.a.payment_days) === 3 && WEEKLY_REAL.a.live_only === true
    && Number(WEEKLY_REAL.f.premium_rate) === 0.135 && Number(WEEKLY_REAL.f.premium_rate_high) === 0.099 && Number(WEEKLY_REAL.f.premium_tier) === 40000
    && Number(WEEKLY_REAL.f.admin_fee) === 300 && WEEKLY_REAL.f.admin_gst === true && Number(WEEKLY_REAL.f.premium_min) === 0 && WEEKLY_REAL.f.pay_mode === 'hold'
    && Number(WEEKLY_REAL.f.hold_amount) === 1000 && Number(WEEKLY_REAL.f.hold_high) === 5000 && Number(WEEKLY_REAL.f.hold_high_from) === 100000 && WEEKLY_REAL.f.benchmark === undefined,
    JSON.stringify(WEEKLY_REAL));
  let r = await as('anon', `select weekly_format() w, live_only() l`); ok('weekly: the format is the weekly auction, still sold only under the hammer', r.rows?.[0]?.w === true && r.rows[0].l === true, r.error);

  // the weekly auctions themselves
  await c.query(`delete from sales where weekly`);
  r = await as('service', `select ensure_weekly_sales(3) n`); const made = Number(r.rows?.[0]?.n);
  r = await as('service', `select id, slug, title, intro, starts_at, closes_at, auctioneer, published, mode,
      extract(isodow from starts_at at time zone 'Australia/Brisbane')::int od, to_char(starts_at at time zone 'Australia/Brisbane', 'HH24:MI') ot,
      extract(isodow from closes_at at time zone 'Australia/Brisbane')::int cd, to_char(closes_at at time zone 'Australia/Brisbane', 'HH24:MI') ct from sales where weekly order by closes_at`);
  const W = r.rows || [];
  ok("weekly: the coming weeks' auctions, open Monday 11am, closing Thursday 8pm, Brisbane time", made >= 3 && W.length === made
    && W.every((x) => x.od === 1 && x.ot === '11:00' && x.cd === 4 && x.ct === '20:00' && x.mode === 'timed' && x.published && new Date(x.closes_at) > new Date() && x.auctioneer === 'Pat Gavel'), JSON.stringify(W));
  ok('weekly: each named for the day it closes, saying when bidding opens and closes', /^Weekly auction, closes Thursday \d{1,2} [A-Z][a-z]+ \d{4}$/.test(W[0]?.title || '')
    && /^Bidding opens Monday \d{1,2} [A-Z][a-z]+ at 11am and closes Thursday \d{1,2} [A-Z][a-z]+ from 8pm, Brisbane time\. A late bid extends the close\.$/.test(W[0]?.intro || ''), JSON.stringify(W[0]));
  r = await as('service', `select ensure_weekly_sales(3) n`); ok('weekly: made once (running it again adds nothing)', Number(r.rows?.[0]?.n) === 0, JSON.stringify(r.rows));
  r = await as('A', `select ensure_weekly_sales(3)`); ok('weekly: only the clock makes them', !!r.error, r.error);
  await c.query(`update settings set value = value || '{"format": "live"}' where key = 'auction'`);
  r = await as('service', `select ensure_weekly_sales(6) n`); ok('weekly: none are made in the live format', Number(r.rows?.[0]?.n) === 0, JSON.stringify(r.rows));
  await c.query(`update settings set value = value || '{"format": "weekly"}' where key = 'auction'`);
  const NEXT = W.find((x) => new Date(x.starts_at) - Date.now() > 864e5);   // next week's, not open yet
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, closes_at, auctioneer) values
      ('wk-open', 'Open now', true, 'timed', now() - interval '1 day', now() + interval '3 days', 'Pat Gavel'),
      ('wk-soon', 'Closes soon', true, 'timed', now() - interval '3 days', now() + interval '12 hours', 'Pat Gavel'),
      ('wk-other', 'Another week', true, 'timed', now() + interval '6 days', now() + interval '9 days', 'Pat Gavel') returning id, slug`);
  const SALE = Object.fromEntries((r.rows || []).map((x) => [x.slug, Number(x.id)]));
  ok('weekly: staff can add a timed auction with its own open and close', Object.keys(SALE).length === 3, r.error);

  const mkw = async (sale, o = {}) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
        vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, gvm_kg, plates_note, sale_id, odometer)
      values (${id}, 'draft', '2015 Hino 500 Tipper', 'trucks', 'tipper', 2015, 'Hino', '500', 'QLD', 'Rocklea', '4106', ${o.start ?? 5000}, now() + interval '30 days', 'unregistered', 'auction', '${U.S}',
        'JHDFG8JLMXX${String(id).padStart(6, '0')}', now(), 'none', 'drives', false, listing_check_keys(), 16000, 'Registration expired in March, plates handed in', ${sale}, 300000)`);
    await c.query(`insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address) values (${id}, ${o.reserve === undefined ? 'null' : o.reserve}, now(), '12 Sample Street, Rocklea QLD 4106')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, signed_at, fees, disclosures, appointment, countersigned_at, copy_sent_at) values (${id}, '${U.S}', 'test', 'Sam Seller', now() - interval '2 days', '{}', '{}', '{"title":"test"}', now(), now())`);
    return id;
  };
  const pub = (id) => as('ADM', `update lots set status = 'live' where id = ${id} returning status`);

  // a truck in a weekly auction takes its times from it
  const N = (await c.query(`select id, starts_at, closes_at from sales where slug = $1`, [NEXT.slug])).rows[0];
  const L1 = await mkw(N.id);
  r = await as('service', `select starts_at, ends_at, live_state, sale_order from lots where id = ${L1}`);
  ok('weekly: a truck put into a weekly auction opens and closes with it', new Date(r.rows?.[0]?.starts_at).getTime() === new Date(N.starts_at).getTime()
    && new Date(r.rows[0].ends_at).getTime() === new Date(N.closes_at).getTime() && r.rows[0].live_state === null && Number(r.rows[0].sale_order) >= 1, JSON.stringify(r.rows));
  r = await pub(L1); ok('weekly: it goes live without an estimate (optional in the weekly format)', r.rows?.[0]?.status === 'live', r.error);
  const LE = await mkw(N.id);
  await c.query(`update lots set estimate_low = 20000, estimate_high = 24000 where id = ${LE}`);
  r = await pub(LE); ok('weekly: an estimate that is shown needs its grounds on file (Terms s 3)', r.error?.includes('what the estimate is based on'), r.error);
  await c.query(`update lot_private set estimate_basis = 'Three Hino 500 tippers sold this year for $21,000 to $25,000' where lot_id = ${LE}`);
  r = await pub(LE); ok('weekly: with its grounds, it goes live showing the estimate', r.rows?.[0]?.status === 'live', r.error);
  r = await as('service', `select fees->>'premium_rate' a, fees->>'premium_rate_high' b, fees->>'premium_tier' t, fees->>'admin_fee' f, fees->>'admin_gst' g, fees ? 'benchmark' bm from lots where id = ${L1}`);
  ok("weekly: Truck Dealers Australia's fees are locked on it when it goes live", Number(r.rows?.[0]?.a) === 0.135 && Number(r.rows[0].b) === 0.099 && Number(r.rows[0].t) === 40000
    && Number(r.rows[0].f) === 300 && r.rows[0].g === 'true' && r.rows[0].bm === false, JSON.stringify(r.rows));
  r = await as('A', `select place_bid(${L1}, 9000) r`); ok("weekly: no bids before the auction opens on Monday", !!r.error && !r.rows?.[0]?.r?.status, JSON.stringify(r.rows || r.error));
  const L2 = await mkw(SALE['wk-soon']);
  r = await pub(L2); ok('weekly: not into an auction that closes within a day', r.error?.includes('closes within a day'), r.error);
  await c.query(`update sales set auctioneer = null where id = ${SALE['wk-open']}`);
  const L3 = await mkw(SALE['wk-open'], { start: 9000, reserve: 10000 });
  r = await pub(L3); ok("weekly: not until the auction's auctioneer is named (it shows on the listing all auction)", r.error?.includes('name the auctioneer'), r.error);
  await c.query(`update sales set auctioneer = 'Pat Gavel' where id = ${SALE['wk-open']}`);
  r = await pub(L3); ok('weekly: with the auctioneer named, it goes live', r.rows?.[0]?.status === 'live', r.error);
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, auctioneer) values ('wk-live', 'Live one', true, 'live', now() + interval '4 days', 'Pat Gavel') returning id`);
  const LIVE = Number(r.rows?.[0]?.id);
  const L4 = await mkw(LIVE);
  r = await pub(L4); ok('weekly: in the weekly format a truck goes into a weekly auction, not a live one', r.error?.includes('choose the weekly auction'), r.error);

  // next bid meets reserve (the reserve itself never shows)
  r = await as('service', `select reserve_near from lots where id = ${L3}`); ok('reserve: no sign while the opening bid is under the reserve', r.rows?.[0]?.reserve_near === false, JSON.stringify(r.rows));
  r = await as('A', `select place_bid(${L3}, 9800) r`); ok('weekly: a card on file and a verified ID: A bids', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r.rows || r.error));
  r = await as('service', `select current_bid, reserve_near from lots where id = ${L3}`); ok('reserve: still under after the first bid', r.rows?.[0]?.reserve_near === false, JSON.stringify(r.rows));
  r = await as('B', `select place_bid(${L3}, 9900) r`);
  r = await as('service', `select current_bid, reserve_met, reserve_near, lot_live_payload(lots) p from lots where id = ${L3}`);
  ok('reserve: "next bid meets reserve" when the next bid would reach it', Number(r.rows?.[0]?.current_bid) === 9900 && r.rows[0].reserve_met === false && r.rows[0].reserve_near === true
    && r.rows[0].p.reserve_near === true && !('reserve_price' in r.rows[0].p), JSON.stringify(r.rows));
  const L6 = await mkw(SALE['wk-open'], { start: 9000, reserve: 10000 }); await pub(L6);
  r = await as('service', `select reserve_near from lots where id = ${L6}`); const n6 = r.rows?.[0]?.reserve_near;
  await c.query(`update lot_private set reserve_price = 9000 where lot_id = ${L6}`);
  r = await as('service', `select reserve_near from lots where id = ${L6}`); ok('reserve: a lowered reserve recomputes the sign', n6 === false && r.rows?.[0]?.reserve_near === true, JSON.stringify([n6, r.rows]));
  r = await as('ADM', `update lots set sale_id = ${SALE['wk-other']} where id = ${L3}`); ok("weekly: a truck with bids can't move to another auction", r.error?.includes('already has bids'), r.error);
  // staff moving an auction's times: the trucks without bids follow it; those with bids move later (an extension), never earlier
  const L5 = await mkw(SALE['wk-open']); await pub(L5);
  await as('ADM', `update sales set closes_at = closes_at + interval '1 hour' where id = ${SALE['wk-open']}`);
  const sameClose = async () => (await as('service', `select l.id, l.ends_at = s.closes_at same from lots l join sales s on s.id = l.sale_id where l.id in (${L3}, ${L5}) order by l.id`)).rows || [];
  let sc = await sameClose();
  ok("weekly: a later close moves every truck in the auction, with bids or without (an extension, Terms s 17)", sc.find((x) => Number(x.id) === L5)?.same === true && sc.find((x) => Number(x.id) === L3)?.same === true, JSON.stringify(sc));
  await as('ADM', `update sales set closes_at = closes_at - interval '30 minutes' where id = ${SALE['wk-open']}`);
  sc = await sameClose();
  ok("weekly: an earlier close moves the trucks without bids, never one with bids", sc.find((x) => Number(x.id) === L5)?.same === true && sc.find((x) => Number(x.id) === L3)?.same === false, JSON.stringify(sc));

  // a bid can be withdrawn until the auction closes (Sale of Goods Act 1896 (Qld) s 59), and a late withdrawal extends it
  r = await as('B', `select withdraw_bid(${L3}) j`);
  ok('weekly: a bidder can withdraw their bid until the auction closes', r.rows?.[0]?.j?.leader_changed === true, JSON.stringify(r.rows || r.error));
  await c.query(`update lots set ends_at = now() + interval '3 minutes' where id = ${L3}`);
  r = await as('A', `select withdraw_bid(${L3}) j`);
  r = await as('service', `select ends_at > now() + interval '9 minutes' ext, bid_count from lots where id = ${L3}`);
  ok('weekly: a withdrawal in the last minutes extends the close the way a late bid does', r.rows?.[0]?.ext === true && Number(r.rows[0].bid_count) === 0, JSON.stringify(r.rows));
  await as('A', `select place_bid(${L3}, 9800)`);
  await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${L3}`);
  r = await as('A', `select withdraw_bid(${L3})`); ok('weekly: not once it has closed', r.error?.includes('withdraw_closed'), r.error);

  // the fees, Truck Dealers Australia's way
  r = await as('service', `select price_breakdown_with(40000, f) a, price_breakdown_with(43000, f) b, price_breakdown_with(150000, f) c, price_breakdown_with(800, f) d from (select value f from settings where key = 'fees') s`);
  const fa = r.rows?.[0]?.a || {}, fb = r.rows?.[0]?.b || {}, fc = r.rows?.[0]?.c || {}, fd = r.rows?.[0]?.d || {};
  ok('fees: $40,000 pays 13.5% ($5,400) and the $300 admin fee, GST on both: $46,270 all-in', Number(fa.rate) === 0.135 && Number(fa.premium) === 5400 && Number(fa.gst) === 570 && Number(fa.admin_fee) === 300 && Number(fa.total) === 46270, JSON.stringify(fa));
  ok("fees: $43,000 pays 9.9% of the whole bid: their own example, $47,557 before GST", Number(fb.rate) === 0.099 && Number(fb.premium) === 4257 && Number(fb.price) + Number(fb.premium) + Number(fb.admin_fee) === 47557
    && Number(fb.gst) === 455.7 && Number(fb.total) === 48012.7, JSON.stringify(fb));
  ok('fees: $150,000 pays 9.9%: $166,665 all-in', Number(fc.premium) === 14850 && Number(fc.total) === 166665, JSON.stringify(fc));
  r = await as('service', `select price_breakdown_with(50000, value || '{"premium_rate_high": 0}') a, price_breakdown_with(50000, value - 'premium_tier') b from settings where key = 'fees'`);
  ok('fees: a tier set to 0 or left empty means one rate for every price', Number(r.rows?.[0]?.a?.rate) === 0.135 && Number(r.rows[0].b.rate) === 0.135, JSON.stringify(r.rows));
  ok('fees: no premium floor, all of it paid by transfer (the hold is not a payment)', Number(fd.premium) === 108 && Number(fd.total) === 1248.8 && Number(fd.balance_due) === 1248.8 && Number(fd.card_amount) === 0, JSON.stringify(fd));

  // a listing locked before migration 40 keeps the fees it was locked with
  const OLDL = await mkw(SALE['wk-open']); await pub(OLDL);
  await c.query(`update lots set fees = '{"premium_rate": 0.06, "premium_min": 140, "admin_fee": 0, "transport": 0}' where id = ${OLDL}`);
  r = await as('service', `select lot_price_breakdown(${OLDL}, 50000) b`);
  ok('fees: a truck locked at 6% before the change still prices at 6% (no tiers, no admin fee)', Number(r.rows?.[0]?.b?.premium) === 3000 && Number(r.rows[0].b.total) === 53300 && Number(r.rows[0].b.admin_fee) === 0, JSON.stringify(r.rows));

  // a card on file to bid
  U.Y = 'e1e1e1e1-0000-4000-8000-0000000000e1';
  await c.query(`insert into auth.users (id, email) values ('${U.Y}', 'y@x.au')`);
  await c.query(`update profiles set details_done=true, first_name='Yas', last_name='York', dob='1988-08-08', mobile='0488888001', mobile_verified=true, id_status='verified', terms_version='2026-12-02' where id='${U.Y}'`);
  r = await as('service', `select can_bid('${U.Y}') b`); ok('card: verified mobile and ID, but no card: not yet', r.rows?.[0]?.b === false, JSON.stringify(r.rows));
  r = await as('Y', `select me() m`); ok("card: the member's page says a card is still needed", r.rows?.[0]?.m?.pay_mode === 'hold' && r.rows[0].m.payment_ok === false && r.rows[0].m.card_expired === false, JSON.stringify(r.rows?.[0]?.m && { pm: r.rows[0].m.pay_mode, ok: r.rows[0].m.payment_ok }));
  r = await as('Y', `update profiles set payment_method_id = 'pm_fake' where id = '${U.Y}'`); ok("card: members can't put a card on their own profile", r.error?.includes('protected_field'), r.error);
  r = await as('Y', `update profiles set card_funding = 'credit' where id = '${U.Y}'`); ok("card: or its details", r.error?.includes('protected_field'), r.error);
  await c.query(`update profiles set payment_method_id = 'pm_y', card_brand = 'Visa', card_last4 = '4242', card_funding = 'debit', card_exp_month = 1, card_exp_year = 2020 where id = '${U.Y}'`);
  r = await as('Y', `select can_bid('${U.Y}') b, me() m`); ok('card: an expired card is no good for a hold', r.rows?.[0]?.b === false && r.rows[0].m.card_expired === true && r.rows[0].m.payment_ok === false, JSON.stringify(r.rows?.[0]?.b));
  await c.query(`update profiles set card_exp_year = extract(year from now())::int + 2 where id = '${U.Y}'`);
  r = await as('Y', `select can_bid('${U.Y}') b, me() m`); ok('card: a credit or debit card in date: ready to bid', r.rows?.[0]?.b === true && r.rows[0].m.payment_ok === true, JSON.stringify(r.rows?.[0]?.b));

  // the hold on the winner's card
  const HL = [];
  for (let k = 0; k < 6; k++) { const id = await mkw(SALE['wk-open']); await pub(id); HL.push(id); }
  const inv = async (lot, price, who = 'B') => (await as('service', `select create_invoice(${lot}, '${U[who]}', ${price}, 'auction') i`)).rows?.[0]?.i;
  const I1 = await inv(HL[0], 50000), I2 = await inv(HL[1], 120000), I3 = await inv(HL[2], 500), I4 = await inv(HL[3], 30000), I5 = await inv(HL[4], 20000), I6 = await inv(HL[5], 25000);
  r = await as('service', `select i.id, i.due_at = business_days_from(i.created_at, 3) due3, i.total, h.amount, h.status, h.user_id from invoices i left join card_holds h on h.invoice_id = i.id
    where i.id in ('${I1}','${I2}','${I3}') order by i.price`);
  const byPrice = r.rows || [];
  ok('hold: a win gets a hold to place: $1,000, $5,000 from $100,000, never more than the invoice', byPrice.length === 3 && byPrice[0].status === 'pending'
    && Number(byPrice[0].amount) === Number(byPrice[0].total) && Number(byPrice[0].total) < 1000 && Number(byPrice[1].amount) === 1000 && Number(byPrice[2].amount) === 5000 && byPrice.every((x) => x.user_id === U.B), JSON.stringify(byPrice));
  ok('hold: the balance is due in 3 business days', byPrice.every((x) => x.due3 === true), JSON.stringify(byPrice));
  r = await as('service', `select bool_and(admin_gst) a from invoices where id in ('${I1}', '${I2}', '${I3}')`);
  ok('invoice: the admin fee is recorded as before GST, so the tax invoice never counts its GST twice', r.rows?.[0]?.a === true, JSON.stringify(r.rows));
  r = await as('B', `select invoice_id from card_holds`); ok('hold: the buyer sees their own holds', (r.rows || []).length === 6, JSON.stringify(r.rows || r.error));
  r = await as('A', `select invoice_id from card_holds`); ok("hold: and nobody else's", (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('B', `update card_holds set status = 'released' where invoice_id = '${I1}'`); ok("hold: members can't change a hold", !!r.error, r.error);
  r = await as('B', `select * from claim_card_holds(10, null)`); ok('hold: only the clock claims holds', !!r.error, r.error);
  r = await as('service', `select * from claim_card_holds(20, null)`);
  const cl = r.rows || [];
  ok('hold: the clock claims each new hold to place, with the card to use', cl.length === 6 && cl.every((x) => x.action === 'place' && x.payment_method_id === 'pm_a' && x.invoice_ref), JSON.stringify(cl));
  r = await as('service', `select count(*)::int n from claim_card_holds(20, null)`); ok('hold: a claimed hold is not handed out twice', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  const H = Object.fromEntries(cl.map((x) => [x.invoice_id, Number(x.hold_id)]));
  r = await as('service', `select card_hold_done(${H[I1]}, 'place', true, 'pi_1') x`);
  r = await as('service', `select status, stripe_pi, expires_at between now() + interval '4 days 17 hours' and now() + interval '4 days 19 hours' exp,
      capture_after between now() + interval '4 days 15 hours' and now() + interval '4 days 17 hours' cap from card_holds where id = ${H[I1]}`);
  ok("hold: placed; when the card company doesn't say how long it lasts, it's taken (if unpaid) 2 hours before a Visa hold we place would lapse (4 days 18 hours)",
    r.rows?.[0]?.status === 'held' && r.rows[0].stripe_pi === 'pi_1' && r.rows[0].exp === true && r.rows[0].cap === true, JSON.stringify(r.rows));
  await as('service', `select card_hold_done(${H[I3]}, 'place', false, null, 'Your card was declined.')`);
  r = await as('service', `select status, failure from card_holds where id = ${H[I3]}`); ok('hold: a declined card is recorded', r.rows?.[0]?.status === 'failed' && /declined/.test(r.rows[0].failure), JSON.stringify(r.rows));
  await as('service', `select card_hold_done(${H[I2]}, 'place', false, null, 'Stripe busy', true)`);
  r = await as('service', `select action from claim_card_holds(20, null) where invoice_id = '${I2}'`); ok('hold: a hold Stripe was too busy for is tried again', r.rows?.[0]?.action === 'place', JSON.stringify(r.rows));
  for (const i of [I2, I4, I5, I6]) await as('service', `select card_hold_done(${H[i]}, 'place', true, 'pi_${i.slice(0, 6)}', null, false, now() + interval '7 days')`);
  r = await as('service', `select capture_after between now() + interval '5 days 23 hours' and now() + interval '6 days 1 hour' six from card_holds where id = ${H[I2]}`);
  ok('hold: a 7-day hold (most cards) is taken, if still unpaid, 6 days after it was placed (settings hold_days)', r.rows?.[0]?.six === true, JSON.stringify(r.rows));
  // paid in full: released
  await as('service', `update invoices set status = 'paid' where id = '${I1}'`);
  r = await as('service', `select action from claim_card_holds(20, '${I1}')`); ok('hold: paid in full, the hold is released', r.rows?.[0]?.action === 'release', JSON.stringify(r.rows));
  await as('service', `select card_hold_done(${H[I1]}, 'release', true)`);
  r = await as('service', `select status, released_at is not null r from card_holds where id = ${H[I1]}`); ok('hold: released', r.rows?.[0]?.status === 'released' && r.rows[0].r, JSON.stringify(r.rows));
  // still unpaid when the hold is 6 days old: taken, and it comes off what's owed
  await as('service', `update invoices set status = 'deposit_paid' where id in ('${I2}', '${I4}', '${I5}', '${I6}')`);
  r = await as('service', `select count(*)::int n from claim_card_holds(20, '${I2}')`); ok('hold: not taken before 6 days', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  await c.query(`update card_holds set capture_after = now() - interval '1 minute' where id = ${H[I2]}`);
  r = await as('service', `select action from claim_card_holds(20, '${I2}')`); ok('hold: unpaid after 6 days, the hold is taken', r.rows?.[0]?.action === 'capture', JSON.stringify(r.rows));
  const before2 = Number((await c.query(`select balance_due from invoices where id = '${I2}'`)).rows[0].balance_due);
  r = await as('service', `select card_hold_done(${H[I2]}, 'capture', true) x`);
  const after2 = (await c.query(`select balance_due, hold_taken, status from invoices where id = '${I2}'`)).rows[0];
  ok("hold: what's taken comes off the balance", r.rows?.[0]?.x?.applied === true && Number(after2.hold_taken) === 5000 && Number(after2.balance_due) === before2 - 5000 && after2.status === 'deposit_paid', JSON.stringify([r.rows, after2]));
  // cancelled because the buyer didn't pay: taken and kept
  await as('service', `update invoices set status = 'cancelled', cancel_reason = 'buyer_default' where id = '${I4}'`);
  r = await as('service', `select action from claim_card_holds(20, '${I4}')`); ok("hold: a sale cancelled because the buyer didn't pay takes the hold", r.rows?.[0]?.action === 'capture', JSON.stringify(r.rows));
  const before4 = Number((await c.query(`select balance_due from invoices where id = '${I4}'`)).rows[0].balance_due);
  r = await as('service', `select card_hold_done(${H[I4]}, 'capture', true) x`);
  const after4 = (await c.query(`select balance_due, hold_taken from invoices where id = '${I4}'`)).rows[0];
  ok('hold: and keeps it (it is not applied to a sale that is cancelled)', r.rows?.[0]?.x?.kept === true && Number(after4.hold_taken) === 1000 && Number(after4.balance_due) === before4, JSON.stringify([r.rows, after4]));
  // cancelled through no fault of the buyer: released if held, refunded if taken (and nothing until the reason is known)
  await as('service', `update invoices set status = 'cancelled' where id = '${I5}'`);
  r = await as('service', `select count(*)::int n from claim_card_holds(20, '${I5}')`); ok('hold: a cancelled sale with no reason yet is left alone', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  await as('service', `update invoices set cancel_reason = 'not_buyer_fault: title problem' where id = '${I5}'`);
  r = await as('service', `select action from claim_card_holds(20, '${I5}')`); ok("hold: a sale cancelled through no fault of the buyer releases the hold", r.rows?.[0]?.action === 'release', JSON.stringify(r.rows));
  await as('service', `select card_hold_done(${H[I5]}, 'release', true)`);
  await c.query(`update card_holds set capture_after = now() - interval '1 minute' where id = ${H[I6]}`);
  await as('service', `select action from claim_card_holds(20, '${I6}')`);
  await as('service', `select card_hold_done(${H[I6]}, 'capture', true)`);
  await as('service', `update invoices set status = 'cancelled', cancel_reason = 'not_buyer_fault: damaged before handover' where id = '${I6}'`);
  r = await as('service', `select action from claim_card_holds(20, '${I6}')`); ok('hold: one already taken is refunded', r.rows?.[0]?.action === 'refund', JSON.stringify(r.rows));
  await as('service', `select card_hold_done(${H[I6]}, 'refund', true)`);
  r = await as('service', `select h.status, i.refunded_amount from card_holds h join invoices i on i.id = h.invoice_id where h.id = ${H[I6]}`);
  ok('hold: refunded, and recorded on the invoice', r.rows?.[0]?.status === 'refunded' && Number(r.rows[0].refunded_amount) === 1000, JSON.stringify(r.rows));
  // paid before the hold was placed: there's nothing to hold
  const HL7 = await mkw(SALE['wk-open']); await pub(HL7);
  const I7 = await inv(HL7, 15000);
  await as('service', `update invoices set status = 'paid' where id = '${I7}'`);
  r = await as('service', `select count(*)::int n from claim_card_holds(20, '${I7}')`);
  const h7 = (await c.query(`select status from card_holds where invoice_id = '${I7}'`)).rows[0];
  ok('hold: paid before it was placed, it is never placed', r.rows?.[0]?.n === 0 && h7?.status === 'cancelled', JSON.stringify([r.rows, h7]));
  // only in the hold mode
  await c.query(`update settings set value = value || '{"pay_mode": "transfer"}' where key = 'fees'`);
  const HL8 = await mkw(SALE['wk-open']); await pub(HL8);
  const I8 = await inv(HL8, 15000);
  r = await as('service', `select count(*)::int n from card_holds where invoice_id = '${I8}'`); ok('hold: none when the money is taken another way', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  await c.query(`update settings set value = value || '{"pay_mode": "hold"}' where key = 'fees'`);

  // passed in: back into the next weekly auction at least 2 days away
  const PI = await mkw(SALE['wk-open']); await pub(PI);
  await c.query(`update lots set status = 'passed' where id = ${PI}`);
  r = await as('service', `select relist_auto(${PI}) x`);
  const rx = r.rows?.[0]?.x || {};
  r = await as('service', `select s.weekly, s.starts_at >= now() + interval '2 days' later, l.status from lots l join sales s on s.id = l.sale_id where l.id = ${Number(rx.lot) || 0}`);
  ok('weekly: a truck passed in goes into a coming weekly auction (2 days away or more) as a draft', !!rx.lot && r.rows?.[0]?.weekly === true && r.rows[0].later === true && r.rows[0].status === 'draft', JSON.stringify([rx, r.rows]));

  // every truck sold unregistered, the Truck Dealers Australia way (migration 41)
  ok('unregistered: the migration sells every truck unregistered', UNREG_REAL === true, String(UNREG_REAL));
  await c.query(`update settings set value = value || '{"unregistered_only": true}' where key = 'selling'`);
  r = await as('anon', `select unregistered_only() u`); ok('unregistered: the rule is on, and anyone can read it', r.rows?.[0]?.u === true, r.error);
  r = await as('service', `select registration, plates_note from lots where id = ${Number(rx.lot) || 0}`);
  ok('unregistered: the relisted draft keeps it unregistered, with why it has no plates', r.rows?.[0]?.registration === 'unregistered' && (r.rows[0].plates_note || '').length >= 10, JSON.stringify(r.rows));
  const UN = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
  await c.query(`insert into lots (id, status, title, category, state, start_price, ends_at) values (${UN}, 'draft', '2016 Hino 300 Tipper', 'trucks', 'QLD', 1000, now() + interval '30 days')`);
  r = await as('service', `select registration from lots where id = ${UN}`); ok('unregistered: a new listing starts as sold unregistered', r.rows?.[0]?.registration === 'unregistered', JSON.stringify(r.rows));
  const UR = await mkw(SALE['wk-open']);
  await c.query(`update lots set registration = 'registered', rego_plate = 'ABC123', rego_state = 'QLD', rego_expiry = current_date + 60, roadworthy_issued_on = current_date - 3 where id = ${UR}`);
  r = await pub(UR); ok("unregistered: a registered truck can't go live", r.error?.includes('every truck is sold unregistered'), r.error);
  await c.query(`update lots set registration = 'unregistered', rego_expiry = null, roadworthy_issued_on = null, plates_note = '  ' where id = ${UR}`);
  r = await pub(UR); ok("unregistered: nor one that doesn't say how we know it isn't registered", r.error?.includes('how you know'), r.error);
  await c.query(`update lots set plates_note = 'Registration cancelled 2 December 2026, plates handed in, receipt on file' where id = ${UR}`);
  r = await pub(UR); ok('unregistered: saying why it has no plates, it goes live', r.rows?.[0]?.status === 'live', r.error);
  r = await as('ADM', `update lots set registration = 'registered', rego_plate = 'ABC123', rego_state = 'QLD', rego_expiry = current_date + 60 where id = ${UR}`);
  ok("unregistered: a live truck can't be switched to registered", r.error?.includes('every truck is sold unregistered'), r.error);
  r = await as('service', `select registration from lots where id = ${UR}`); ok('unregistered: and it stays unregistered', r.rows?.[0]?.registration === 'unregistered', JSON.stringify(r.rows));
  await c.query(`update settings set value = value || '{"unregistered_only": false}' where key = 'selling'`);
  const UO = await mkw(SALE['wk-open']);
  await c.query(`update lots set registration = 'registered', rego_plate = 'ABC124', rego_state = 'QLD', rego_expiry = current_date + 60, roadworthy_issued_on = current_date - 3 where id = ${UO}`);
  r = await pub(UO); ok('unregistered: with the rule off, a registered truck with its certificate can go live again', r.rows?.[0]?.status === 'live', r.error);
}

// ---------- creators: links and codes, half our buyer's premium on what their members buy, monthly statements (migration 42) ----------
{
  const P = (n) => `c4ea7e40-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const DAVE_U = P(1), SAM_U = P(2), M1 = P(11), M2 = P(12), M3 = P(13), OLD = P(14), M4 = P(15), M5 = P(16);
  await c.query(`insert into auth.users (id, email, raw_user_meta_data) values ('${DAVE_U}', 'dave@x.au', '{}'), ('${SAM_U}', 'sam@x.au', '{}'),
    ('${M1}', 'm1@x.au', '{}'), ('${M2}', 'm2@x.au', '{"creator_code": "@Sam-Hauls"}'), ('${M3}', 'm3@x.au', '{}'), ('${OLD}', 'old@x.au', '{}'),
    ('${M4}', 'm4@x.au', '{"creator_code": "nobody-here"}')`);
  await c.query(`update profiles set created_at = now() - interval '1 year' where id = '${OLD}'`);
  Object.assign(U, { CRD: DAVE_U, CRS: SAM_U });
  const THIS = (await c.query(`select brisbane_month(now())::text m, (brisbane_month(now()) - interval '1 month')::date::text p`)).rows[0];
  // the weekly fees, locked on each truck so the sums don't depend on the settings the older checks use
  const FEES = '{"premium_rate": 0.135, "premium_rate_high": 0.099, "premium_tier": 40000, "premium_min": 0, "admin_fee": 300, "admin_gst": true, "transport": 0}';
  const lotFor = async (title, ends = `now() - interval '1 day'`) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, state, start_price, ends_at, fees) values (${id}, 'draft', $1, 'trucks', 'QLD', 1000, ${ends}, $2::jsonb)`, [title, FEES]);
    return id;
  };
  const invoiceFor = async (lot, buyer, price) => (await as('service', `select create_invoice(${lot}, '${buyer}', ${price}, 'auction') i`)).rows?.[0]?.i;
  const complete = (id) => as('service', `update invoices set status = 'paid', paid_at = now(), collected_at = now() - interval '8 days', claim_until = now() - interval '1 minute' where id = '${id}'`);
  const lastMonth = (id) => c.query(`update creator_commissions set month = $1::date where invoice_id = $2 and kind = 'commission'`, [THIS.p, id]);
  const dueFor = async (id) => (await as('ADM', `select * from creator_payments_due()`)).rows?.find((x) => x.creator_id === id);

  // staff add creators from their signed agreements: two-step admins only
  const args = `null, 'bigrigdave', 'Dave Smith', null, null, null, null, false, false, null, null, null, null`;
  r = await as('ADM_PW', `select admin_creator_save(${args})`); ok("creators: an admin without two-step can't add one", r.error?.includes('forbidden'), r.error);
  r = await as('A', `select admin_creator_save(${args})`); ok("creators: nor a member", r.error?.includes('forbidden'), r.error);
  r = await as('anon', `select admin_creator_save(${args})`); ok('creators: nor the public', r.error?.includes('permission denied'), r.error);
  r = await as('ADM', `select admin_creator_save(null, '@BigRigDave', 'Dave Smith', '@bigrigdave on TikTok', 'Dave@X.au', '51 824 753 556', 'Big Rig Dave Media Pty Ltd', true, false, null, current_date, '2 December 2026', 'Met at the truck show') id`);
  const DAVE = r.rows?.[0]?.id;
  r = await c.query(`select code, user_id, abn, gst_registered, commission_rate, status from creators where id = $1`, [DAVE]);
  ok('creators: saved with a clean code, the ABN, GST, 50%, and their account linked by its email', r.rows[0]?.code === 'bigrigdave' && r.rows[0].user_id === DAVE_U && r.rows[0].abn === '51824753556'
    && r.rows[0].gst_registered === true && Number(r.rows[0].commission_rate) === 0.5 && r.rows[0].status === 'active', JSON.stringify(r.rows));
  r = await as('ADM', `select admin_creator_save(null, 'ab', 'Al Bee', null, null, null, null, false, false, null, null, null, null)`); ok('creators: a code is 3 to 24 letters, numbers or hyphens', r.error?.includes('creator_code_bad'), r.error);
  r = await as('ADM', `select admin_creator_save(null, 'BigRigDave', 'Other', null, null, null, null, false, false, null, null, null, null)`); ok('creators: codes are unique, whatever the case', r.error?.includes('creator_code_taken'), r.error);
  r = await as('ADM', `select admin_creator_save(null, 'other-one', 'Other', null, null, '51824753557', null, false, false, null, null, null, null)`); ok("creators: the ABN's check digits must work", r.error?.includes('creator_abn_bad'), r.error);
  r = await as('ADM', `select admin_creator_save(null, 'other-one', 'Other', null, null, null, null, true, false, null, null, null, null)`); ok('creators: registered for GST needs an ABN', r.error?.includes('creator_gst_needs_abn'), r.error);
  r = await as('ADM', `select admin_creator_save(null, 'sam-hauls', 'Sam Jones', '@samhauls', 'sam@x.au', null, null, false, false, null, null, null, null) id`);
  const SAM = r.rows?.[0]?.id; ok('creators: a second creator, with no ABN', !!SAM, r.error);

  // who counts for whom (clause 6.2): the first creator link, within 30 days, a new account; or a code typed when joining
  r = await as('A', `select creator_claim('${M1}', 'bigrigdave', now())`); ok('claim: only the server records who joined through a link', !!r.error, r.error);
  r = await as('service', `select creator_claim('${M1}', 'bigrigdave', now() - interval '2 hours') x`);
  ok('claim: a new account opened after using the link counts for that creator', r.rows?.[0]?.x === 'attached', JSON.stringify(r));
  r = await as('service', `select creator_claim('${M1}', 'sam-hauls', now() - interval '1 hour') x`);
  ok('claim: the creator they joined through keeps them', r.rows?.[0]?.x === 'creator_already', JSON.stringify(r));
  r = await as('service', `select creator_claim('${OLD}', 'bigrigdave', now() - interval '1 hour') x`);
  ok('claim: someone who was already a member never counts (clause 6.5(b))', r.rows?.[0]?.x === 'creator_member_older', JSON.stringify(r));
  r = await as('service', `select creator_claim('${M3}', 'bigrigdave', now() - interval '31 days') x`);
  ok("claim: an account opened more than 30 days after using the link doesn't count", r.rows?.[0]?.x === 'creator_link_expired', JSON.stringify(r));
  r = await as('service', `select creator_claim('${M3}', null, null) x`); ok('claim: no link and no code, nothing', r.rows?.[0]?.x === 'none', JSON.stringify(r));
  r = await as('service', `select creator_claim('${M2}', null, null) x`);
  r = await c.query(`select creator_id, via from creator_referrals where member_id = $1 and ended_at is null`, [M2]);
  ok('claim: a code typed when joining counts the same (any case, with or without the @)', r.rows[0]?.creator_id === SAM && r.rows[0].via === 'code', JSON.stringify(r.rows));
  r = await as('service', `select creator_claim('${M4}', null, null) x`); ok('claim: an unknown code counts for nobody', r.rows?.[0]?.x === 'creator_unknown', JSON.stringify(r));
  r = await as('service', `select creator_claim('${DAVE_U}', 'bigrigdave', now() - interval '1 hour') x`);
  ok("claim: a creator's own account never counts for them", r.rows?.[0]?.x === 'creator_own_account', JSON.stringify(r));

  // a truck bought: half our premium, before GST and transport, plus GST for a creator registered for it (clause 6)
  const L1 = await lotFor('2019 Kenworth T610 prime mover');
  const I1 = await invoiceFor(L1, M1, 60000);
  r = await c.query(`select count(*)::int n from creator_commissions where invoice_id = $1`, [I1]); ok('commission: nothing until the truck is paid for', r.rows[0].n === 0, JSON.stringify(r.rows));
  await as('service', `update invoices set status = 'paid', paid_at = now() where id = '${I1}'`);
  r = await c.query(`select x.creator_id, x.status, x.amount, x.gst, i.premium, x.base = i.premium - i.transport b_ok, x.amount = round((i.premium - i.transport) * 0.5, 2) a_ok,
    x.gst = round(x.amount * 0.1, 2) g_ok from creator_commissions x join invoices i on i.id = x.invoice_id where x.invoice_id = $1 and x.kind = 'commission'`, [I1]);
  const k1 = r.rows[0];
  ok('commission: paid in full, 50% of our premium before GST and transport, plus GST, waiting to be earned', k1?.creator_id === DAVE && k1.status === 'pending' && k1.b_ok && k1.a_ok && k1.g_ok
    && Number(k1.premium) === 5940 && Number(k1.amount) === 2970 && Number(k1.gst) === 297, JSON.stringify(r.rows));
  r = await as('CRD', `select my_creator() j`); let mc = r.rows?.[0]?.j;
  ok('creator page: one member and the sale waiting, never who bought', mc?.code === 'bigrigdave' && Number(mc.joined) === 1 && Number(mc.pending_count) === 1 && Number(mc.pending) === 3267
    && !JSON.stringify(mc).includes(M1) && !JSON.stringify(mc).includes('m1@x.au'), JSON.stringify(mc));
  r = await as('A', `select my_creator() j`); ok("creator page: nothing for a member who isn't a creator", r.rows?.[0]?.j === null, JSON.stringify(r));
  r = await as('CRD', `select (select count(*) from creator_commissions)::int a, (select count(*) from creator_referrals)::int b, (select count(*) from creators)::int c`);
  ok("creator page: creators can't read the tables themselves (who joined, other creators)", r.rows?.[0]?.a === 0 && r.rows[0].b === 0 && r.rows[0].c === 0, JSON.stringify(r));
  r = await as('CRD', `select me() j`); ok("me(): a creator's account says so (their page in the account menu)", r.rows?.[0]?.j?.is_creator === true, JSON.stringify(r.rows?.[0]?.j?.is_creator));
  r = await as('A', `select me() j`); ok("me(): a member's doesn't", r.rows?.[0]?.j?.is_creator === false, JSON.stringify(r.rows?.[0]?.j?.is_creator));

  // earned once it's a Sale: collected, and the claim window over with no claim open
  await as('service', `select creator_commission_sweep()`);
  const status1 = async () => (await c.query(`select status, month = brisbane_month(now()) this_month from creator_commissions where invoice_id = $1 and kind = 'commission'`, [I1])).rows[0];
  ok('commission: not earned before the truck is collected', (await status1())?.status === 'pending');
  await c.query(`update invoices set collected_at = now() - interval '8 days', claim_until = now() - interval '1 minute' where id = $1`, [I1]);
  await c.query(`insert into claims (invoice_id, lot_id, buyer_id, reason, details) values ($1, $2, $3, 'other', 'A sleeper cab light is broken')`, [I1, L1, M1]);
  await as('service', `select creator_commission_sweep()`);
  ok('commission: not while a claim is open', (await status1())?.status === 'pending');
  await c.query(`update claims set status = 'rejected', decided_at = now() where invoice_id = $1`, [I1]);
  await as('service', `select creator_commission_sweep()`);
  let s1 = await status1();
  ok("commission: earned once collected with the claim window over and no claim open, on this month's statement", s1?.status === 'earned' && s1.this_month === true, JSON.stringify(s1));

  // the month's statement: the creator's own, or staff
  r = await as('CRD', `select creator_statement('${DAVE}', '${THIS.m}') j`); let st = r.rows?.[0]?.j;
  ok('statement: the truck, our premium, their share and GST, never the buyer', st?.lines?.length === 1 && st.lines[0].title === '2019 Kenworth T610 prime mover' && Number(st.total) === 3267
    && st.closed === false && !JSON.stringify(st).includes(M1), JSON.stringify(st));
  r = await as('A', `select creator_statement('${DAVE}', '${THIS.m}') j`); ok("statement: nobody else's", r.error?.includes('forbidden'), r.error);
  r = await as('anon', `select creator_statement('${DAVE}', '${THIS.m}') j`); ok('statement: not the public', r.error?.includes('permission denied'), r.error);
  r = await as('ADM', `select creator_statement('${DAVE}', '${THIS.m}') j`); ok("statement: staff see any creator's", r.rows?.[0]?.j?.lines?.length === 1, r.error);

  // paid by the 15th for the month that has ended (clause 8)
  r = await as('ADM', `select admin_creator_pay('${DAVE}', 'WBC 778812') j`); ok("pay: this month's isn't due until the month has ended", r.error?.includes('creator_nothing_due'), r.error);
  await lastMonth(I1);
  let d = await dueFor(DAVE);
  ok('pay: due by the 15th, nothing withheld with an ABN', Number(d?.to_pay) === 3267 && Number(d.withheld) === 0 && d.below_minimum === false, JSON.stringify(d));
  r = await as('A', `select * from creator_payments_due()`); ok("pay: members can't see what creators are owed", r.error?.includes('forbidden'), r.error);
  r = await as('ADM_PW', `select admin_creator_pay('${DAVE}', 'WBC 778812') j`); ok('pay: two-step admins only', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_creator_pay('${DAVE}', 'x') j`); ok("pay: needs the bank's reference", r.error?.includes('creator_ref_needed'), r.error);
  r = await as('ADM', `select admin_creator_pay('${DAVE}', 'WBC 778812') j`); const pay1 = r.rows?.[0]?.j;
  ok('pay: recorded with its number', pay1?.number?.startsWith('CP-') && Number(pay1.paid) === 3267 && Number(pay1.withheld) === 0, JSON.stringify(r));
  r = await c.query(`select status, payment_id is not null p from creator_commissions where invoice_id = $1 and kind = 'commission'`, [I1]); ok('pay: the line is paid', r.rows[0]?.status === 'paid' && r.rows[0].p, JSON.stringify(r.rows));
  r = await as('CRD', `select creator_statement('${DAVE}', '${THIS.p}') j`); st = r.rows?.[0]?.j;
  ok("statement: last month's shows the payment and nothing owing", st?.closed === true && st.payments?.length === 1 && st.payments[0].ref === 'WBC 778812' && Number(st.unpaid) === 0, JSON.stringify(st));
  r = await as('ADM', `select admin_creator_pay('${DAVE}', 'WBC 778813') j`); ok('pay: never twice', r.error?.includes('creator_nothing_due'), r.error);

  // under $50 rolls over (clause 8.4); without an ABN, 47% is withheld for the ATO (clause 8.2)
  const I2 = await invoiceFor(await lotFor('2008 Isuzu FRR 500 tipper'), M2, 300);
  await complete(I2); await as('service', `select creator_commission_sweep()`); await lastMonth(I2);
  d = await dueFor(SAM);
  ok('pay: under $50 rolls over to next month', d?.below_minimum === true && Number(d.to_pay) === 20.25, JSON.stringify(d));
  r = await as('ADM', `select admin_creator_pay('${SAM}', 'WBC 2000') j`); ok("pay: and can't be paid yet", r.error?.includes('creator_below_minimum'), r.error);
  const I5 = await invoiceFor(await lotFor('2015 Hino 500 FG1628 curtainsider'), M2, 20000);
  await complete(I5); await as('service', `select creator_commission_sweep()`); await lastMonth(I5);
  d = await dueFor(SAM);
  ok("pay: with what rolled over it's due, and 47% is withheld for the ATO without an ABN", d?.below_minimum === false && Number(d.amount) === 1370.25 && Number(d.gst) === 0
    && Number(d.withheld) === 644.02 && Number(d.to_pay) === 726.23, JSON.stringify(d));
  await as('ADM', `select admin_creator_save('${SAM}', 'sam-hauls', 'Sam Jones', '@samhauls', 'sam@x.au', null, null, false, true, null, null, null, null)`);
  d = await dueFor(SAM); ok("pay: nothing withheld with the ATO's statement by a supplier on file", Number(d?.withheld) === 0 && Number(d.to_pay) === 1370.25, JSON.stringify(d));
  await as('ADM', `select admin_creator_save('${SAM}', 'sam-hauls', 'Sam Jones', '@samhauls', 'sam@x.au', null, null, false, false, null, null, null, null)`);
  r = await as('ADM', `select admin_creator_pay('${SAM}', 'WBC 2001') j`);
  ok('pay: paid, with the amount withheld recorded', Number(r.rows?.[0]?.j?.withheld) === 644.02 && Number(r.rows[0].j.paid) === 726.23, JSON.stringify(r));

  // cancelled: before it was a Sale, nothing; after the creator was paid, taken back on the next statement (clause 6.6)
  const I3 = await invoiceFor(await lotFor('2012 Mack Trident tipper'), M1, 30000);
  await as('service', `update invoices set status = 'paid', paid_at = now() where id = '${I3}'`);
  await as('service', `update invoices set status = 'cancelled', cancel_reason = 'not_buyer_fault: damaged before handover' where id = '${I3}'`);
  r = await c.query(`select kind, status from creator_commissions where invoice_id = $1`, [I3]);
  ok('cancelled: a sale cancelled before it was complete earns nothing, and nothing is taken back', r.rows.length === 1 && r.rows[0].status === 'void', JSON.stringify(r.rows));
  r = await as('service', `update invoices set status = 'cancelled', cancel_reason = 'not_buyer_fault: claim upheld' where id = '${I1}'`);
  r = await c.query(`select x.amount, x.gst, x.status, x.month = brisbane_month(now()) this_month from creator_commissions x where x.invoice_id = $1 and x.kind = 'clawback'`, [I1]);
  ok('cancelled: one cancelled after the creator was paid is taken back on the next statement', r.rows.length === 1 && Number(r.rows[0].amount) === -2970 && Number(r.rows[0].gst) === -297
    && r.rows[0].status === 'earned' && r.rows[0].this_month === true, JSON.stringify(r.rows));
  r = await as('CRD', `select creator_statement('${DAVE}', '${THIS.p}') j`); st = r.rows?.[0]?.j;
  ok("cancelled: last month's issued statement doesn't change", st?.lines?.length === 1 && st.lines[0].kind === 'commission' && st.lines[0].status === 'paid', JSON.stringify(st?.lines));

  // staff take a member off (their household or business, or a mistake) and count one on, with a reason
  r = await as('ADM', `select admin_creator_detach('${M2}', 'short')`); ok('detach: needs a reason', r.error?.includes('creator_reason_needed'), r.error);
  r = await as('ADM', `select admin_creator_detach('${M2}', 'Sam''s brother, the same household (clause 6.5)')`); ok('detach: staff take a member off', !r.error, r.error);
  r = await c.query(`select count(*)::int n, min(note) note from creator_commissions where creator_id = $1 and kind = 'clawback'`, [SAM]);
  ok("detach: what Sam was paid for them is taken back, without our reason on Sam's statement", r.rows[0].n === 2 && r.rows[0].note === 'Not one of your Referred Buyers (clause 6.5)', JSON.stringify(r.rows));
  r = await c.query(`select ended_reason from creator_referrals where member_id = $1`, [M2]); ok('detach: the reason stays in our records', /household/.test(r.rows[0]?.ended_reason || ''), JSON.stringify(r.rows));
  const M6 = P(17);
  await c.query(`insert into auth.users (id, email) values ('${M6}', 'm6@x.au')`);
  r = await as('ADM', `select admin_creator_attach('${M6}', '${SAM}', 'Joined on the app the day after using the link')`); ok('attach: staff count a member for a creator, with a reason', !r.error, r.error);
  r = await as('ADM', `select admin_creator_attach('${OLD}', '${SAM}', 'Says they saw the video last week')`); ok("attach: never someone who was a member before the creator's link existed", r.error?.includes('creator_member_older'), r.error);
  r = await as('ADM', `select admin_creator_attach('${SAM_U}', '${SAM}', 'Their own account, by mistake')`); ok("attach: never the creator's own account", r.error?.includes('creator_own_account'), r.error);
  r = await as('ADM', `select admin_creator_attach('${M6}', '${DAVE}', 'The wrong creator was recorded first')`); ok('attach: one creator per member', r.error?.includes('creator_already'), r.error);
  r = await as('A', `select admin_creator_attach('${M4}', '${SAM}', 'Trying it on as a member')`); ok('attach: staff only', r.error?.includes('forbidden'), r.error);

  // the agreement ended (clause 11): the link stops counting new members; auctions that closed before still pay (11.4)
  r = await as('ADM', `select admin_creator_end('${DAVE}', 'Missed three weeks of posts (clause 3.4)')`); ok('end: staff end an agreement, with the reason', !r.error, r.error);
  await c.query(`insert into auth.users (id, email) values ('${M5}', 'm5@x.au')`);
  r = await as('service', `select creator_claim('${M5}', 'bigrigdave', now() - interval '1 hour') x`); ok('end: their link no longer counts new members', r.rows?.[0]?.x === 'creator_not_active', JSON.stringify(r));
  const I6 = await invoiceFor(await lotFor('2017 Volvo FH16 prime mover', `now() - interval '3 days'`), M1, 50000);
  const I7 = await invoiceFor(await lotFor('2020 Scania R620 prime mover', `now() + interval '3 days'`), M1, 50000);
  await as('service', `update invoices set status = 'paid', paid_at = now() where id in ('${I6}', '${I7}')`);
  r = await c.query(`select invoice_id from creator_commissions where invoice_id in ($1, $2) and kind = 'commission'`, [I6, I7]);
  ok("end: a sale from an auction that closed before the end still pays, a later one doesn't", r.rows.length === 1 && r.rows[0].invoice_id === I6, JSON.stringify(r.rows));
  r = await as('CRD', `select my_creator() j`); ok('end: their page says so', r.rows?.[0]?.j?.status === 'ended', JSON.stringify(r.rows?.[0]?.j?.status));
  r = await as('ADM', `select admin_creator_reinstate('${DAVE}')`);
  const n7 = (await c.query(`select count(*)::int n from creator_commissions where invoice_id = $1 and kind = 'commission'`, [I7])).rows[0].n;
  ok('reinstate: ended by mistake, active again, and what their members paid for meanwhile counts', !r.error && n7 === 1, JSON.stringify([r.error, n7]));

  // corrections on the next statement; the code on their posts can't change
  r = await as('ADM', `select admin_creator_adjust('${SAM}', 0, 'Nothing at all')`); ok('adjust: needs an amount', r.error?.includes('creator_amount_bad'), r.error);
  await as('ADM', `select admin_creator_adjust('${SAM}', 120, 'Repaid commission on a cancelled sale')`);
  r = await c.query(`select amount, gst, status, month = brisbane_month(now()) m from creator_commissions where creator_id = $1 and kind = 'adjustment'`, [SAM]);
  ok("adjust: on this month's statement, before GST (none for a creator who isn't registered)", r.rows.length === 1 && Number(r.rows[0].amount) === 120 && Number(r.rows[0].gst) === 0 && r.rows[0].status === 'earned' && r.rows[0].m === true, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_creator_save('${DAVE}', 'dave-two', 'Dave Smith', null, 'dave@x.au', '51824753556', null, true, false, null, null, null, null)`);
  ok("codes: a code that's on their posts, with members, can't change", r.error?.includes('creator_code_locked'), r.error);

  // the statement notice: in the first week of the month, once (the clock)
  const dayNow = Number((await c.query(`select extract(day from now() at time zone 'Australia/Brisbane')::int d`)).rows[0].d);
  await as('service', `select creator_commission_sweep()`); await as('service', `select creator_commission_sweep()`);
  r = await c.query(`select count(*)::int n from notifications where kind = 'creator' and user_id = $1`, [DAVE_U]);
  ok(dayNow <= 7 ? "notice: in the month's first week, last month's statement is announced once" : 'notice: after the first week, no statement notices', r.rows[0].n === (dayNow <= 7 ? 1 : 0), JSON.stringify([dayNow, r.rows]));

  // only the server and staff touch any of it
  for (const f of ["creator_claim(null, null, null)", 'creator_commission_sweep()', 'creator_accrue(null)', 'creator_attach_core(null, null, null, null, null, null)', 'creator_take_back(null, null)', 'creator_overview()']) {
    r = await as('A', `select * from ${f}`); ok(`creators: a member can't call ${f.split('(')[0]}`, !!r.error, JSON.stringify(r));
  }
  r = await as('A', `insert into creators (code, name) values ('sneaky', 'Sneaky Pete')`); ok("creators: a member can't make themselves a creator", !!r.error || r.count === 0, JSON.stringify(r));
  r = await as('A', `insert into creator_commissions (creator_id, kind, amount, status) values ('${SAM}', 'adjustment', 1000, 'pending')`); ok("creators: nor write commission", !!r.error || r.count === 0, JSON.stringify(r));
}

// ---------- our ad spots: banners we place ourselves, the checks before one runs, counted as totals (migration 43) ----------
{
  const CHECKS = `array['plain', 'true', 'allowed', 'rights', 'link', 'licensed']`;
  const IMG = (n) => `banners/0b0e8f0e-1111-4222-8333-94445555${String(n).padStart(4, '0')}.png`;
  const homeImgs = JSON.stringify({ '970x250': IMG(1), '728x90': IMG(2), '300x250': IMG(3), '300x600': IMG(4) });
  const save = (who, { id = 'null', kind = 'paid', name = 'Dealer December', adv = 'Dealer Pty Ltd', link = 'https://dealer.com.au/offer', alt = 'New tippers in stock',
    spots = `array['home', 'lot']`, images = homeImgs, starts = 'null', ends = 'null', active = 'true', checks = CHECKS, deal = '$400 a week' } = {}) =>
    as(who, `select admin_ad_save(${id}, '${kind}', '${name}', ${adv === null ? 'null' : `'${adv}'`}, $1, '${alt}', ${spots}, $2::jsonb, ${starts}, ${ends}, ${active}, ${checks}, '${deal}', null) id`, [link, images]);

  r = await as('anon', `select value from settings where key = 'ads'`);
  ok('ads: the spot settings are public, with the "Ad space" card on the home page, the rail and truck pages to start', r.rows?.[0]?.value?.spots?.home === true && r.rows[0].value.placeholder.home === true
    && r.rows[0].value.placeholder.search === false && r.rows[0].value.placeholder.watch === false, JSON.stringify(r));
  r = await as('anon', `select ad_spot_sizes('home') h, ad_spot_sizes('rail') r, ad_check_keys() k`);
  ok('ads: the sizes and checks', r.rows?.[0]?.h.join() === '300x250,728x90,970x250' && r.rows[0].r.join() === '300x600' && r.rows[0].k.length === 6, JSON.stringify(r));
  for (const [link, good] of [['/sell', true], ['/', true], ['https://dealer.com.au/a?b=1', true], ['//evil.example/x', false], ['/\\evil.example', false], ['http://dealer.com.au', false], ['javascript:alert(1)', false], ['https://deal er.com.au', false], ['/a b', false]]) {
    r = await as('anon', `select ad_link_ok($1) ok`, [link]);
    ok(`ads: link ${good ? 'allowed' : 'refused'}: ${link}`, r.rows?.[0]?.ok === good, JSON.stringify(r));
  }

  // only staff with two-step add banners, and only complete ones
  r = await save('A'); ok("ads: a member can't add a banner", r.error?.includes('not_admin') || r.error?.includes('permission denied'), JSON.stringify(r));
  r = await save('ADM_PW'); ok('ads: an admin without two-step can\'t either', r.error?.includes('not_admin'), JSON.stringify(r));
  r = await save('ADM', { adv: null }); ok('ads: a paid ad names its advertiser', r.error?.includes('ad_advertiser'), JSON.stringify(r));
  r = await save('ADM', { link: '//evil.example' }); ok('ads: a link elsewhere must be a secure page; ours start with /', r.error?.includes('ad_link'), JSON.stringify(r));
  r = await save('ADM', { images: JSON.stringify({ '728x90': IMG(2), '300x250': IMG(3) }) }); ok('ads: every size its spots need (the billboard for the home page)', r.error?.includes('ad_image:970x250'), JSON.stringify(r));
  r = await save('ADM', { images: JSON.stringify({ '970x250': 'https://elsewhere.example/x.png', '728x90': IMG(2), '300x250': IMG(3) }) }); ok('ads: only images we stored', r.error?.includes('ad_image'), JSON.stringify(r));
  r = await save('ADM', { checks: `array['plain', 'true']` }); ok("ads: it doesn't run until every check is made", r.error?.includes('ad_checks'), JSON.stringify(r));
  r = await save('ADM', { spots: `array['home', 'sidebar']` }); ok('ads: only our five spots', r.error?.includes('ad_spots'), JSON.stringify(r));
  r = await save('ADM', { starts: `'2026-12-20T00:00:00+10:00'`, ends: `'2026-12-10T00:00:00+10:00'` }); ok('ads: the end comes after the start', r.error?.includes('ad_dates'), JSON.stringify(r));
  r = await save('ADM', { checks: `array[]::text[]`, active: 'false' }); ok('ads: one can be saved switched off before the checks', !r.error, JSON.stringify(r));
  const OFF = r.rows?.[0]?.id;
  r = await save('ADM');
  ok('ads: a complete paid ad is saved, and runs', !r.error && r.rows?.[0]?.id > 0, JSON.stringify(r));
  const PAID = r.rows?.[0]?.id;
  r = await c.query(`select b.kind, b.spots, b.images, b.external, b.active, p.link, p.checks, p.checked_by, p.checked_at is not null checked from ad_banners b join ad_banner_private p on p.banner_id = b.id where b.id = $1`, [PAID]);
  ok('ads: who made the checks, and the images for its spots only (no stray half page)', r.rows[0]?.checked_by === U.ADM && r.rows[0].checked && r.rows[0].external === true
    && Object.keys(r.rows[0].images).sort().join() === '300x250,728x90,970x250' && r.rows[0].checks.length === 6, JSON.stringify(r.rows));
  r = await save('ADM', { kind: 'ours', adv: null, name: 'Sell with us', link: '/sell', spots: `array['search']`, images: JSON.stringify({ '728x90': IMG(5), '300x250': IMG(6) }) });
  const OURS = r.rows?.[0]?.id;
  ok('ads: one of ours, to our own page', !r.error && OURS > 0, JSON.stringify(r));
  r = await save('ADM', { name: 'Next week', starts: `now() + interval '7 days'` });
  const LATER = r.rows?.[0]?.id;

  // what everyone sees: running banners only, without the link, advertiser or deal
  r = await as('anon', `select id from ad_banners order by id`);
  const seen = (r.rows || []).map((x) => x.id);
  ok('ads: visitors see the running banners, not the one switched off or the one booked for next week', seen.includes(PAID) && seen.includes(OURS) && !seen.includes(OFF) && !seen.includes(LATER), JSON.stringify(seen));
  r = await as('anon', `select * from ad_banner_private`); ok("ads: visitors never see the link, advertiser or deal", (r.rows || []).length === 0 || !!r.error, JSON.stringify(r));
  r = await as('A', `select * from ad_banner_private`); ok("ads: nor do members", (r.rows || []).length === 0 || !!r.error, JSON.stringify(r));
  r = await as('ADM', `select count(*)::int n from ad_banner_private`); ok('ads: staff see them all', r.rows?.[0]?.n >= 4, JSON.stringify(r));
  r = await as('anon', `update ad_banners set active = false where id = ${PAID}`); ok("ads: visitors can't change a banner", !!r.error || r.count === 0, JSON.stringify(r));

  // counting: the server adds to the day's totals; nobody else can
  await as('service', `select ad_count(${PAID}, 'home', 'view')`); await as('service', `select ad_count(${PAID}, 'home', 'view')`); await as('service', `select ad_count(${PAID}, 'home', 'click')`);
  await as('service', `select ad_count(${PAID}, 'search', 'view')`); await as('service', `select ad_count(${PAID}, 'home', 'stare')`);
  r = await c.query(`select spot, views, clicks from ad_stats where banner_id = $1 order by spot`, [PAID]);
  ok('ads: two views and a click on the home page; nothing for a spot it isn\'t in, or anything but a view or click', r.rows.length === 1 && r.rows[0].spot === 'home' && r.rows[0].views === 2 && r.rows[0].clicks === 1, JSON.stringify(r.rows));
  r = await as('anon', `select ad_count(${PAID}, 'home', 'view')`); ok("ads: visitors can't count", !!r.error, JSON.stringify(r));
  r = await as('A', `select ad_count(${PAID}, 'home', 'view')`); ok("ads: nor members", !!r.error, JSON.stringify(r));
  r = await as('anon', `select * from ad_stats`); ok("ads: the totals are for staff", (r.rows || []).length === 0 || !!r.error, JSON.stringify(r));

  // changing and stopping, logged
  r = await save('ADM', { id: PAID, ends: `now() + interval '14 days'`, checks: `array['plain', 'true', 'allowed', 'rights', 'link']` });
  ok('ads: a change still needs every check made', r.error?.includes('ad_checks'), JSON.stringify(r));
  r = await save('ADM', { id: PAID, ends: `now() + interval '14 days'` });
  ok('ads: a change with every check made is saved', !r.error && r.rows?.[0]?.id === PAID, JSON.stringify(r));
  r = await as('A', `select admin_ad_stop(${PAID})`); ok("ads: a member can't take an ad down", !!r.error, JSON.stringify(r));
  r = await as('ADM', `select admin_ad_stop(${PAID})`); ok('ads: staff take one down', !r.error, JSON.stringify(r));
  r = await as('anon', `select id from ad_banners where id = ${PAID}`); ok('ads: and it disappears from the site', r.rows?.length === 0, JSON.stringify(r));
  r = await c.query(`select count(*)::int n from admin_audit where target like 'ad_banners:%' or target like 'ad_banner_private:%'`);
  ok('ads: every staff change is in the admin log', r.rows[0].n >= 4, JSON.stringify(r.rows));
  r = await c.query(`select public, file_size_limit from storage.buckets where id = 'ad-banners'`);
  ok('ads: the banner images are public, 300 KB at most', r.rows[0]?.public === true && Number(r.rows[0].file_size_limit) === 307200, JSON.stringify(r.rows));
}

// ---------- Tyrebiter, the marketplace (migration 44): owners sell their own vehicles, no buyer fees, the buyer pays the seller, a listing fee ----------
{
  ok('marketplace: the migration switches the marketplace on', MODEL_REAL.m === 'platform' && MODEL_REAL.p === true, JSON.stringify(MODEL_REAL));
  await c.query(`update settings set value = $1::jsonb where key = 'fees'`, [JSON.stringify(WEEKLY_REAL.f)]);
  await c.query(`update settings set value = value || $1::jsonb where key = 'auction'`, [JSON.stringify({ format: 'weekly', payment_days: 3, live_only: true })]);
  await c.query(`update settings set value = value || '{"model": "platform", "require_checks": false, "unregistered_only": true}' where key = 'selling'`);
  await c.query(`update settings set value = $1::jsonb where key = 'terms'`, [JSON.stringify(TERMS_REAL)]);
  ok('marketplace: new terms (21 December 2026: standard listing text), which members accept again before they bid', TERMS_REAL.buyer_version === '2026-12-21' && TERMS_REAL.seller_version === '2026-12-21', JSON.stringify(TERMS_REAL));
  { const t0 = await as('A', `select topup_start(10, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_auth_A')`);
    const r0 = await as('A', `select place_bid(10599, 900000)`); ok('marketplace: a member on the old terms is asked to accept the new ones first', r0.error?.includes('terms_outdated'), r0.error); }
  let r = await as('anon', `select platform_mode() p, live_only() lo, unregistered_only() u, selling_states() s, selling_categories() c, listing_fee_amount()::int f`);
  const M0 = r.rows?.[0] || {};
  ok('marketplace: sold by auction, Buy Now or offer, registered or not, every state and the 13 categories Trade Me Motors sells, $49 to list (whatever the agent settings say)',
    M0.p === true && M0.lo === false && M0.u === false && M0.s?.join() === 'QLD,NSW,VIC,WA,SA,TAS,ACT,NT'
    && M0.c?.join() === 'aircraft,boats,buses,car-parts,car-stereos,caravans,cars,horse-floats,motorbikes,specialist-cars,trailers,trucks,wrecked-cars' && M0.f === 49, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select pay_mode() pm`); ok('marketplace: the buyer pays the seller directly', r.rows?.[0]?.pm === 'direct', JSON.stringify(r.rows || r.error));
  r = await as('service', `select price_breakdown(30000) b`);
  ok('marketplace: no buyer fees: the price is what the buyer pays', Number(r.rows?.[0]?.b?.premium) === 0 && Number(r.rows[0].b.admin_fee) === 0 && Number(r.rows[0].b.total) === 30000, JSON.stringify(r.rows));
  r = await as('service', `select passed_in_top_text() t, relist_seller_text(null) s, viewing_ack_text() v, inspection_ack_text(495) i`);
  const T0 = r.rows?.[0] || {};
  ok('marketplace: no consultants, no introduction fee, no agent in the words', /If the seller lists it again/.test(T0.t) && !/consultant/i.test(T0.t + T0.s + T0.v + T0.i)
    && /free within 90 days/.test(T0.s) && !/premium|Super Trucker/.test(T0.v + T0.i) && /Tyrebiter/.test(T0.v) && /pays Tyrebiter to list/.test(T0.i), JSON.stringify(T0));

  // the people: a private seller, a business seller, two buyers
  Object.assign(U, { PS: 'a1a1a1a1-0000-4000-8000-0000000000a1', BS: 'b2b2b2b2-0000-4000-8000-0000000000b2', B1: 'c3c3c3c3-0000-4000-8000-0000000000c3', B2: 'd4d4d4d4-0000-4000-8000-0000000000d4' });
  await c.query(`insert into auth.users (id, email) values ('${U.PS}', 'pip@x.au'), ('${U.BS}', 'bea@x.au'), ('${U.B1}', 'bo@x.au'), ('${U.B2}', 'bel@x.au')`);
  for (const [k, first, last, mob] of [['PS', 'Pip', 'Private', '0477000001'], ['BS', 'Bea', 'Business', '0477000002'], ['B1', 'Bo', 'Buyer', '0477000003'], ['B2', 'Bel', 'Bidder', '0477000004']]) {
    await c.query(`update profiles set details_done=true, first_name=$2, last_name=$3, mobile=$4, mobile_verified=true, id_status='verified', terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id=$1`, [U[k], first, last, mob]);
  }
  // the business seller has a business membership (migration 87: its business name makes it one), registered for GST
  await c.query(`update profiles set company_name = 'Bea Trucks Pty Ltd', abn = '51824753556', gst_registered = true where id = '${U.BS}'`);
  r = await as('service', `select membership, business_since is not null s from profiles where id = '${U.BS}'`);
  ok('marketplace: a business name makes a business membership', r.rows?.[0]?.membership === 'business' && r.rows[0].s === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select can_bid('${U.B1}') b`); ok("marketplace: a checked mobile isn't enough to bid: members are authenticated by a top-up (migration 50)", r.rows?.[0]?.b === false, JSON.stringify(r.rows || r.error));
  for (const k of ['PS', 'BS', 'B1', 'B2']) {
    const t0 = await as(k, `select topup_start(10, 'card') t`);
    await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_auth_${k}')`);
  }
  r = await as('service', `select can_bid('${U.B1}') b`); ok('marketplace: authenticated by a $10 top-up, they can bid (no photo ID, no card on file, no deposit)', r.rows?.[0]?.b === true, JSON.stringify(r.rows || r.error));
  const mkp = async (seller, o = {}) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
        vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, sale_id, odometer, buy_now_price, gst_status)
      values (${id}, 'draft', '2016 Toyota Hilux SR', 'cars', 'ute', 2016, 'Toyota', 'Hilux', '${o.state || 'QLD'}', 'Rocklea', '4106', ${o.start ?? 1000}, now() + interval '30 days', 'unregistered', 'auction', '${seller}',
        'MR0FB3CD000${String(id).padStart(6, '0')}', now(), 'none', 'drives', false, listing_check_keys(), ${o.sale ?? 'null'}, 180000, ${o.buyNow ?? 'null'}, '${o.gst || 'private'}')`);
    await c.query(`insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address, pickup_notes) values (${id}, ${o.reserve ?? 'null'}, now(), '1 Sample Street, Rocklea QLD 4106', 'Ring on arrival')`);
    if (o.agree !== false) await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${seller}', 'test', 'Seller', '{}', '{}')`);
    return id;
  };
  const pub = (id) => as('ADM', `update lots set status = 'live' where id = ${id} returning status`);
  let n = 0;
  const pay = (id, seller) => as('service', `select record_listing_fee(${id}, '${seller}', 49, 'pi_mk_${id}_${++n}') id`);

  // the listing fee
  const P1 = await mkp(U.PS);
  r = await pub(P1); ok("marketplace: a listing doesn't go live until the seller has paid the listing fee", r.error?.includes('listing fee'), r.error);
  r = await as('PS', `select record_listing_fee(${P1}, '${U.PS}', 49, 'pi_self')`); ok('marketplace: only the server records a listing fee (once Stripe has taken it)', !!r.error, r.error);
  r = await as('service', `select record_listing_fee(${P1}, '${U.PS}', 49, 'pi_once') id`); const FEE1 = Number(r.rows?.[0]?.id);
  r = await as('service', `select record_listing_fee(${P1}, '${U.PS}', 49, 'pi_once') id`); ok('marketplace: the same payment counts once', FEE1 > 0 && Number(r.rows?.[0]?.id) === FEE1, JSON.stringify(r.rows || r.error));
  r = await as('service', `select record_listing_fee(${P1}, '${U.PS}', 49, 'pi_twice') id`); ok('marketplace: and a listing is paid for once', r.error?.includes('already_paid'), r.error);
  r = await as('service', `select record_listing_fee(${P1}, '${U.BS}', 49, 'pi_wrong') id`); ok("marketplace: only the vehicle's own seller pays for it", r.error?.includes('not_seller'), r.error);
  r = await as('PS', `select amount::int a, gst::numeric g, kind, status from listing_fees where lot_id = ${P1}`);
  ok('marketplace: the seller sees their fee, GST one eleventh of it', r.rows?.length === 1 && r.rows[0].a === 49 && Number(r.rows[0].g) === 4.45 && r.rows[0].kind === 'fee', JSON.stringify(r.rows || r.error));
  r = await as('B1', `select count(*)::int n from listing_fees`); ok("marketplace: nobody else does", r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  r = await pub(P1); ok('marketplace: paid for, it goes live', r.rows?.[0]?.status === 'live', r.error);
  r = await as('service', `select sale_id, live_state, to_char(ends_at at time zone 'Australia/Brisbane', 'HH24:MI') t,
      (ends_at at time zone 'Australia/Brisbane')::date - (starts_at at time zone 'Australia/Brisbane')::date d, starts_at > now() - interval '1 minute' fresh from lots where id = ${P1}`);
  ok('marketplace: its own timed auction, no weekly auction: 14 days at 7pm on the vehicle\'s clock unless the seller chose', r.rows?.[0]?.sale_id === null && r.rows[0].live_state === null
    && r.rows[0].t === '19:00' && r.rows[0].d === 14 && r.rows[0].fresh, JSON.stringify(r.rows || r.error));
  r = await as('service', `select fees->>'premium_rate' p, fees->>'admin_fee' a, fees->>'premium_rate_high' h, published_at is not null pa from lots where id = ${P1}`);
  ok('marketplace: no buyer fees locked into it', Number(r.rows?.[0]?.p) === 0 && Number(r.rows[0].a) === 0 && Number(r.rows[0].h) === 0 && r.rows[0].pa, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_refund_listing_fee(${P1}, 'Changed their mind')`); ok('marketplace: a listing that has gone live keeps its fee', r.error?.includes('refund_live'), r.error);
  const P0 = await mkp(U.PS, { agree: false });
  await pay(P0, U.PS);
  r = await pub(P0); ok('marketplace: the seller confirms the listing and accepts the seller terms first', r.error?.includes('accepted the seller terms'), r.error);
  r = await as('ADM', `select admin_refund_listing_fee(${P0}, 'We could not check the papers')::numeric a`); ok('marketplace: a fee is refunded when we don\'t publish the listing', Number(r.rows?.[0]?.a) > 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select listing_fee_ok(${P0}) ok`); ok('marketplace: a refunded fee no longer counts', r.rows?.[0]?.ok === false, JSON.stringify(r.rows));

  // owners set their own prices; private sellers list 3 vehicles in 12 months
  const P2 = await mkp(U.PS, { reserve: 9000 }); await pay(P2, U.PS);
  await c.query(`update lots set estimate_low = 9000, estimate_high = 11000 where id = ${P2}`);
  r = await pub(P2); ok('marketplace: no auction estimate (owners set their own prices)', r.error?.includes('no auction estimate'), r.error);
  await c.query(`update lots set estimate_low = null, estimate_high = null where id = ${P2}`);
  r = await pub(P2); ok('marketplace: without it, it goes live', r.rows?.[0]?.status === 'live', r.error);
  const P3 = await mkp(U.PS); await pay(P3, U.PS);
  r = await pub(P3); ok("marketplace: a private seller's third vehicle in 12 months goes live", r.rows?.[0]?.status === 'live', r.error);
  const P4 = await mkp(U.PS); await pay(P4, U.PS);
  r = await pub(P4); ok('marketplace: but not a fourth (every state treats more as dealing)', r.error?.includes('3 vehicles in 12 months'), r.error);
  const Q = [];
  for (let i = 0; i < 4; i++) { const q = await mkp(U.BS, { gst: 'inc' }); await pay(q, U.BS); Q.push(q); }
  const qs = []; for (const q of Q) qs.push((await pub(q)).rows?.[0]?.status);
  r = await as('service', `select seller_type from lots where id = ${Q[0]}`);
  ok('marketplace: a business selling vehicles from its own business is not capped', qs.every((x) => x === 'live') && r.rows?.[0]?.seller_type === 'business', JSON.stringify(qs));

  // the seller chooses how long it runs and when it closes (Trade Me style: 2 to 30 days, any hour, the vehicle's own clock)
  const P7 = await mkp(U.BS, { gst: 'inc', state: 'WA' });
  r = await as('B1', `select seller_listing_options(${P7}, 3, 20, null)`); ok('marketplace: only the seller sets how long their listing runs', r.error?.includes('not_found'), r.error);
  r = await as('BS', `select seller_listing_options(${P7}, 31, 20, null)`); ok('marketplace: 30 days at most', r.error?.includes('bad_days'), r.error);
  r = await as('BS', `select seller_listing_options(${P7}, 1, 20, null)`); ok('marketplace: 2 days at least', r.error?.includes('bad_days'), r.error);
  r = await as('BS', `select seller_listing_options(${P7}, 3, 20, 'Call 0412 345 678')`); ok('marketplace: no phone number in the subtitle', r.error?.includes('no_contact_details'), r.error);
  r = await as('BS', `select seller_listing_options(${P7}, 3, 20, 'see www.mytrucks.com')`); ok('marketplace: or a website', r.error?.includes('no_contact_details'), r.error);
  r = await as('BS', `select seller_listing_options(${P7}, 3, 20, 'One owner, full service history') x`); ok('marketplace: the seller picks 3 days, closing at 8pm', r.rows?.[0]?.x === true, r.error);
  await pay(P7, U.BS); r = await pub(P7); ok('marketplace: and it goes live', r.rows?.[0]?.status === 'live', r.error);
  r = await as('service', `select to_char(ends_at at time zone 'Australia/Perth', 'HH24:MI') t, (ends_at at time zone 'Australia/Perth')::date - (starts_at at time zone 'Australia/Perth')::date d, subtitle from lots where id = ${P7}`);
  ok("marketplace: it closes 3 days later at 8pm Perth time (the vehicle's own clock)", r.rows?.[0]?.t === '20:00' && r.rows[0].d === 3 && r.rows[0].subtitle === 'One owner, full service history', JSON.stringify(r.rows || r.error));
  r = await as('BS', `select seller_listing_options(${P7}, 5, 20, null)`); ok("marketplace: once it's live, the close stays", r.error?.includes('already_listed'), r.error);
  r = await as('ADM', `insert into sales (slug, title, published, mode, starts_at, closes_at) values ('mk-event', 'An event', true, 'timed', now() - interval '1 day', now() + interval '3 days') returning id`);
  const P8 = await mkp(U.BS, { gst: 'inc', sale: Number(r.rows?.[0]?.id) }); await pay(P8, U.BS);
  r = await pub(P8); ok('marketplace: no weekly auctions or events: each listing closes when its seller chose', r.error?.includes('closes when its seller chose'), r.error);
  r = await as('B1', `select place_bid(${Q[0]}, 3000) r`);
  r = await as('B1', `select withdraw_bid(${Q[0]}) j`); ok('marketplace: a bid can be withdrawn until the listing closes', !r.error, r.error);

  // packages, Trade Me style: priced by the band (the reserve, else the Buy Now price), extras one by one, upgrades pay the difference
  const P9 = await mkp(U.BS, { gst: 'inc', reserve: 25000 });
  r = await as('BS', `select listing_quote(${P9}, '{"package":"basic"}') q`); let q = r.rows?.[0]?.q || {};
  ok('marketplace: Basic in the top band is $49', Number(q.price) === 49 && q.band === 2 && Number(q.due) === 49 && q.has_paid === false, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select listing_quote(${P9}, '{"package":"basic","extras":["highlight","feature","bogus","feature"]}') q`); q = r.rows?.[0]?.q || {};
  ok('marketplace: extras are paid for one by one ($9 to highlight it, $29 on the home page)', Number(q.price) === 87 && JSON.stringify(q.extras) === '["feature","highlight"]', JSON.stringify(q));
  r = await as('BS', `select listing_quote(${P9}, '{"package":"standard","extras":["subtitle"]}') q`); q = r.rows?.[0]?.q || {};
  ok('marketplace: Standard includes the subtitle', Number(q.price) === 89 && JSON.stringify(q.extras) === '[]', JSON.stringify(q));
  r = await as('BS', `select listing_quote(${Q[1]}, '{"package":"premium"}') q`); q = r.rows?.[0]?.q || {};
  ok('marketplace: no reserve and no Buy Now price: the lowest band (an upgrade priced in the band it was paid in)', q.band === 0 && Number(q.price) === 69 && Number(q.due) === 20, JSON.stringify(q));
  r = await as('B1', `select listing_quote(${P9}, null) q`); ok("marketplace: nobody else sees a seller's quote", r.error?.includes('not_found'), r.error);
  r = await as('service', `select record_listing_fee(${P9}, '${U.BS}', 149, 'pi_mk_premium', '{"package":"premium","extras":["highlight"]}') id`);
  r = await as('service', `select package, extras, promo_rank, highlighted, home_feature, card_subtitle, lot_media_max(id) m from lots where id = ${P9}`);
  ok('marketplace: Premium paid for: top of search, highlighted, on the home page, a subtitle, 20 photos and videos', r.rows?.[0]?.package === 'premium' && r.rows[0].extras.length === 0
    && r.rows[0].promo_rank === 4 && r.rows[0].highlighted && r.rows[0].home_feature && r.rows[0].card_subtitle && r.rows[0].m === 20, JSON.stringify(r.rows || r.error));
  r = await as('service', `select plan from listing_fees where lot_id = ${P9}`); ok('marketplace: the payment records what it bought, and the band', r.rows?.[0]?.plan?.package === 'premium' && r.rows[0].plan.band === 2, JSON.stringify(r.rows));
  r = await pub(P9); ok('marketplace: Premium goes live', r.rows?.[0]?.status === 'live', r.error);
  r = await as('service', `select lot_media_max(${P1}) m`); ok('marketplace: Basic has 10 photos and videos', r.rows?.[0]?.m === 10, JSON.stringify(r.rows));
  r = await as('PS', `select listing_quote(${P2}, '{"package":"standard"}') q`); q = r.rows?.[0]?.q || {};
  ok('marketplace: promoting a live listing costs only the difference', Number(q.price) === 69 && Number(q.paid) === 49 && Number(q.due) === 20 && q.more === true, JSON.stringify(q));
  r = await as('service', `select apply_listing_plan(${P2}, '${U.PS}', '{"package":"standard"}') q`); ok('marketplace: and it has to be paid for', r.error?.includes('fee_due:20'), r.error);
  r = await as('service', `select record_listing_fee(${P2}, '${U.PS}', 20, 'pi_mk_up', '{"package":"standard"}') id`); ok('marketplace: the upgrade is paid', Number(r.rows?.[0]?.id) > 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select package, promo_rank, card_subtitle, lot_media_max(id) m from lots where id = ${P2}`);
  ok('marketplace: now Standard: above Basic in search, a subtitle, 20 photos and videos', r.rows?.[0]?.package === 'standard' && r.rows[0].promo_rank === 2 && r.rows[0].card_subtitle && r.rows[0].m === 20, JSON.stringify(r.rows));
  r = await as('service', `select record_listing_fee(${P2}, '${U.PS}', 20, 'pi_mk_up2', '{"package":"basic"}') id`); ok('marketplace: a live listing is never moved down', r.error?.includes('already_paid'), r.error);
  r = await as('anon', `select id from search_lots('{"cat":"cars","type":"ute"}'::jsonb, 50, 0)`); const order = (r.rows || []).map((x) => Number(x.id));
  ok('marketplace: Featured first: Premium, then Standard, then the rest', order[0] === P9 && order[1] === P2 && order.indexOf(P1) > 1, JSON.stringify(order));
  r = await as('anon', `select id from search_lots('{"cat":"cars","type":"ute","sort":"ending"}'::jsonb, 50, 0)`); const ending = (r.rows || []).map((x) => Number(x.id));
  ok('marketplace: "Closing soonest" goes by the close alone', ending.indexOf(P7) >= 0 && ending.indexOf(P7) < ending.indexOf(P9) && ending.indexOf(P1) < ending.indexOf(P9), JSON.stringify(ending));

  // sold: a record between buyer and seller, paid to the seller directly
  r = await as('PS', `select place_bid(${P1}, 6000) r`); ok("marketplace: the seller can't bid on their own vehicle", !!r.error, JSON.stringify(r.rows || r.error));
  r = await as('B1', `select place_bid(${P1}, 5000) r`); ok('marketplace: a buyer bids', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r.rows || r.error));
  r = await as('B2', `select place_bid(${P1}, 7000) r`); ok('marketplace: and another outbids them', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r.rows || r.error));
  r = await as('service', `select close_one_lot(${P1}) s`); ok('marketplace: the highest bid at the close buys it', r.rows?.[0]?.s === 'sold', JSON.stringify(r.rows || r.error));
  r = await as('service', `select i.*, l.sold_price from invoices i join lots l on l.id = i.lot_id where i.lot_id = ${P1}`);
  const INV = r.rows?.[0] || {};
  ok('marketplace: the sale record: paid to the seller directly, nothing added to the price', INV.pay_method === 'direct' && Number(INV.premium) === 0 && Number(INV.admin_fee) === 0
    && Number(INV.gst) === 0 && Number(INV.total) === Number(INV.sold_price) && Number(INV.balance_due) === Number(INV.sold_price) && Number(INV.card_amount) === 0 && Number(INV.deposit_applied) === 0
    && INV.buyer_id === U.B2, JSON.stringify(INV));
  r = await as('service', `select count(*)::int n from card_holds where invoice_id = '${INV.id}'`); ok('marketplace: no hold on the buyer\'s card', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  await c.query(`update invoices set status = 'deposit_paid' where id = '${INV.id}'`);   // as the server does once it's announced
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select body from outbox where dedupe_key like 'seller-sold:${P1}%' limit 1`);
  ok('marketplace: the seller is told the buyer pays them directly, and to hand over only once the money is in their account', /pays you the \$/.test(r.rows?.[0]?.body || '') && /never on a screenshot/.test(r.rows[0].body), r.rows?.[0]?.body);
  // Trade Me's sale emails (migration 64): the email (only) carries the other side's name, mobile and email, and a reply goes to them
  r = await as('service', `select o.meta, (select string_agg(body, ' ') from notifications where user_id = '${U.PS}') n, (select email from profiles where id = '${U.B2}') e
    from outbox o where o.dedupe_key like 'seller-sold:${P1}%' and o.channel = 'email' limit 1`);
  let SM = r.rows?.[0] || {};
  ok("marketplace: the seller's sold email carries the buyer's name, mobile and email, and a reply goes to them", (SM.meta?.email_extra || '').startsWith('Your buyer, to sort out the payment and the pick-up or delivery:\nBel Bidder\nMobile: 0477 000 004\nEmail: ')
    && SM.meta.email_extra.endsWith('\nReply to this email and it goes straight to them.') && SM.meta.reply_to && SM.meta.email_extra.includes(SM.meta.reply_to), JSON.stringify(SM));
  ok("marketplace: only the email: the notification (what a push shows) has none of it", !/0477 000 004|0477000004/.test(SM.n || '') && !(SM.n || '').includes(SM.meta?.reply_to || '@@'), SM.n);
  r = await as('service', `select sale_contact_meta('${U.PS}', 'seller') m`);
  ok("marketplace: the buyer's won email carries the seller's", (r.rows?.[0]?.m?.email_extra || '').startsWith('The seller, to sort out the payment and the pick-up or delivery:\nPip Private\nMobile: 0477 000 001\nEmail: pip@x.au'), JSON.stringify(r.rows || r.error));
  r = await as('B2', `select sale_contact_meta('${U.PS}', 'seller') m`); ok('marketplace: only the server reads anyone\'s details that way', !!r.error, JSON.stringify(r.rows || r.error));

  // each other's details
  await c.query(`insert into seller_bank (seller_id, account_name, bsb, account_number, payid) values ('${U.PS}', 'Pip Private', '062-000', '12345678', 'pip@x.au')`);
  r = await as('B2', `select sale_contacts('${INV.id}') x`); let X = r.rows?.[0]?.x || {};
  ok("marketplace: the buyer gets the seller's name, mobile, email and account, not the address yet", X.role === 'buyer' && X.seller?.name === 'Pip Private' && X.seller.mobile === '0477000001'
    && X.seller.email === 'pip@x.au' && X.pay?.bsb === '062-000' && X.pay.account_number === '12345678' && X.pay.payid === 'pip@x.au' && !X.pickup && !X.buyer, JSON.stringify(X));
  r = await as('PS', `select sale_contacts('${INV.id}') x`); X = r.rows?.[0]?.x || {};
  ok("marketplace: the seller gets the buyer's name, mobile and email, and nothing of their own", X.role === 'seller' && X.buyer?.name === 'Bel Bidder' && X.buyer.mobile === '0477000004' && !X.pay && !X.seller, JSON.stringify(X));
  r = await as('PS', `select seller_lot_sale(${P1}) x`); X = r.rows?.[0]?.x || {};
  ok("marketplace: the seller's dashboard view of the sale: the buyer, nothing of their own", X.role === 'seller' && X.buyer?.name === 'Bel Bidder' && X.invoice === INV.id && X.problem === null && !X.pay, JSON.stringify(X));
  r = await as('B2', `select seller_lot_sale(${P1}) x`); ok("marketplace: only the seller sees it", r.rows?.[0]?.x === null, JSON.stringify(r.rows || r.error));
  r = await as('B1', `select sale_contacts('${INV.id}') x`); ok('marketplace: nobody else gets anything', r.rows?.[0]?.x === null, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select sale_contacts('${INV.id}') x`); ok('marketplace: not even a glimpse signed out', !!r.error, JSON.stringify(r.rows || r.error));

  // paying the seller
  r = await as('B2', `select buyer_says_paid('${INV.id}') x`); ok('marketplace: the buyer says they have sent it', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select body from outbox where dedupe_key like 'buyer-says-paid:${INV.id}%' limit 1`);
  ok('marketplace: and the seller is asked to check their account before confirming', /Check your bank account/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);
  r = await as('B2', `select seller_confirm_paid('${INV.id}')`); ok("marketplace: the buyer can't mark it paid", !!r.error, JSON.stringify(r.rows || r.error));
  r = await as('PS', `select seller_confirm_paid('${INV.id}') x`); ok('marketplace: the seller confirms the money is in their account', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select i.status, (select count(*)::int from seller_payouts where invoice_id = i.id) payouts from invoices i where i.id = '${INV.id}'`);
  ok('marketplace: paid, and nothing is paid out by us', r.rows?.[0]?.status === 'paid' && r.rows[0].payouts === 0, JSON.stringify(r.rows));
  r = await as('B2', `select sale_contacts('${INV.id}') x`); X = r.rows?.[0]?.x || {};
  ok('marketplace: once paid, the buyer gets the pickup address', X.pickup?.address === '1 Sample Street, Rocklea QLD 4106' && X.pickup.notes === 'Ring on arrival', JSON.stringify(X));
  r = await as('service', `select body from outbox where dedupe_key like 'direct-paid:${INV.id}%' limit 1`); ok('marketplace: and is told so', /pickup address/.test(r.rows?.[0]?.body || ''), r.rows?.[0]?.body);

  // feedback on every account (migration 48): both sides rate each other once, the other replies once, reports go to our team
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'feedback-ask-buyer:${INV.id}%' or dedupe_key like 'feedback-ask-seller:${INV.id}%'`);
  ok('feedback: once paid, the buyer and the seller are both asked how it went', r.rows?.[0]?.n >= 2, JSON.stringify(r.rows));
  r = await as('PS', `select set_member_name('pip_sells') n`); ok('feedback: a member chooses a member name', r.rows?.[0]?.n === 'pip_sells', JSON.stringify(r.rows || r.error));
  r = await as('B2', `select set_member_name('PIP_SELLS')`); ok('feedback: names are unique, whatever the case', r.error?.includes('name_taken'), r.error);
  r = await as('B2', `select set_member_name('tyrebiter_help')`); ok("feedback: nobody can look like our team", r.error?.includes('reserved_name'), r.error);
  r = await as('B2', `select set_member_name('0412345678')`); ok('feedback: no phone numbers as names', r.error?.includes('bad_name'), r.error);
  r = await as('B2', `select set_member_name('belbuys') n`); ok('feedback: the buyer has one too', r.rows?.[0]?.n === 'belbuys', JSON.stringify(r.rows || r.error));
  r = await as('B2', `select set_member_name('bel_buys')`); ok('feedback: and changes it once every 30 days at most', r.error?.includes('name_recent'), r.error);
  r = await as('B1', `select leave_feedback('${INV.id}', 'positive', 'Great')`); ok('feedback: only the buyer and the seller of the sale leave it', r.error?.includes('not_found'), r.error);
  r = await as('B2', `select leave_feedback('${INV.id}', 'positive', 'Call me on 0412 345 678')`); ok('feedback: no contact details', r.error?.includes('no_contact_details'), r.error);
  r = await as('B2', `select leave_feedback('${INV.id}', 'meh', 'Fine')`); ok('feedback: positive, neutral or negative', r.error?.includes('bad_rating'), r.error);
  r = await as('B2', `select leave_feedback('${INV.id}', 'neutral', 'Ute as described, a slow handover') id`); const FB1 = Number(r.rows?.[0]?.id);
  ok('feedback: the buyer rates the seller', FB1 > 0, JSON.stringify(r.rows || r.error));
  r = await as('B2', `select leave_feedback('${INV.id}', 'positive', 'Ute as described, easy to deal with') id`); ok('feedback: and can change it within 30 days (once each, not twice)', Number(r.rows?.[0]?.id) === FB1, JSON.stringify(r.rows || r.error));
  r = await as('PS', `select leave_feedback('${INV.id}', 'positive', 'Paid quickly, picked up on time') id`); const FB2 = Number(r.rows?.[0]?.id);
  ok('feedback: the seller rates the buyer', FB2 > 0 && FB2 !== FB1, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'feedback:${FB1}:%' or dedupe_key like 'feedback:${FB2}:%' or dedupe_key in ('feedback:${FB1}', 'feedback:${FB2}')`); ok('feedback: each is told', r.rows?.[0]?.n >= 2, JSON.stringify(r.rows));
  r = await as('PS', `select reply_feedback(${FB1}, 'Thanks, enjoy the ute') x`); ok('feedback: the person it\'s about replies', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('PS', `select reply_feedback(${FB1}, 'Again')`); ok('feedback: once', r.error?.includes('already_replied'), r.error);
  r = await as('B2', `select reply_feedback(${FB1}, 'Me too')`); ok('feedback: and only them', r.error?.includes('not_found'), r.error);
  r = await as('anon', `select member_profile('PIP_SELLS') p`); let MP = r.rows?.[0]?.p || {};
  ok('feedback: anyone sees a seller\'s record and feedback, with the buyer\'s name masked', MP.name === 'pip_sells' && MP.summary?.positive === 1 && MP.summary.percent === 100 && MP.id_verified === true
    && MP.feedback?.[0]?.comment === 'Ute as described, easy to deal with' && MP.feedback[0].from_name === 'be***s' && MP.feedback[0].reply === 'Thanks, enjoy the ute' && MP.feedback[0].lot_title === '2016 Toyota Hilux SR'
    && !JSON.stringify(MP).includes('Bel') && !JSON.stringify(MP).includes(U.B2), JSON.stringify(MP));
  ok("feedback: and their live listings", Array.isArray(MP.listings) && MP.listings.map(Number).includes(P2), JSON.stringify(MP.listings));
  r = await as('anon', `select member_profile('belbuys') p`); MP = r.rows?.[0]?.p || {};
  ok("feedback: a buyer's record shows the seller's name (sellers are public)", MP.summary?.positive === 1 && MP.feedback?.[0]?.from_name === 'pip_sells', JSON.stringify(MP));
  r = await as('anon', `select lot_seller_card(${P2}) c`); const SC = r.rows?.[0]?.c || {};
  ok('feedback: beside the listing, the seller\'s member name and record', SC.name === 'pip_sells' && SC.summary?.positive === 1 && SC.business === false, JSON.stringify(SC));
  r = await as('anon', `select member_profile('nobody-here') p`); ok('feedback: no such member, nothing', r.rows?.[0]?.p === null, JSON.stringify(r.rows));
  r = await as('B1', `select * from member_feedback`); ok('feedback: the table itself is private (only the two people and our team)', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('B2', `select report_feedback(${FB2}, 'short')`); ok('feedback: a report says which rule and why', r.error?.includes('bad_note'), r.error);
  r = await as('B2', `select report_feedback(${FB2}, 'It names the street I live in, which is personal')`); ok('feedback: the person it\'s about reports it', r.rows?.[0]?.report_feedback === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'feedback-report:${FB2}%'`); ok('feedback: the report reaches our team', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows));
  r = await as('B2', `select admin_feedback(${FB2}, 'remove', 'Personal details')`); ok('feedback: only our team takes feedback down', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_feedback(${FB2}, 'remove', 'x')`); ok('feedback: with the rule it broke', r.error?.includes('reason_needed'), r.error);
  r = await as('ADM', `select admin_feedback(${FB2}, 'remove', 'It included personal details') x`); ok('feedback: taken down', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select member_profile('belbuys') p`); MP = r.rows?.[0]?.p || {};
  ok('feedback: gone from the record, and both are told why', MP.summary?.total === 0 && (MP.feedback || []).length === 0, JSON.stringify(MP));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'feedback-removed-from:${FB2}%' or dedupe_key like 'feedback-removed-to:${FB2}%'`); ok('feedback: both told', r.rows?.[0]?.n >= 2, JSON.stringify(r.rows));
  r = await as('PS', `select leave_feedback('${INV.id}', 'positive', 'Trying again')`); ok('feedback: feedback taken down can\'t be left again', r.error?.includes('feedback_removed'), r.error);
  r = await as('B2', `select sale_feedback('${INV.id}') f`); const SF = r.rows?.[0]?.f || {};
  ok('feedback: each sees what they left and what they got on their sale', SF.role === 'buyer' && SF.mine?.rating === 'positive' && SF.theirs?.removed_at && SF.has_name === true && !('report_note' in (SF.theirs || {})), JSON.stringify(SF));
  await c.query(`update member_feedback set created_at = now() - interval '31 days' where id = ${FB1}`);
  r = await as('B2', `select leave_feedback('${INV.id}', 'negative', 'Changed my mind')`); ok('feedback: after 30 days it stands', r.error?.includes('feedback_final'), r.error);
  r = await as('anon', `select lot_seller_card(${Q[2]}) c`); ok('feedback: a business seller without a member name still shows its record', r.rows?.[0]?.c?.business === true && r.rows[0].c.name === null, JSON.stringify(r.rows));

  // store pages for businesses (migration 49): set up by the owner, live while paid for by the month, the licence shown once checked
  r = await as('PS', `select store_save('{"slug":"pips-cars","name":"Pip''s Cars"}'::jsonb)`); ok('stores: a store is for a business (its name and ABN on the account)', r.error?.includes('not_business'), r.error);
  await c.query(`update profiles set company_name = 'Bea Trucks Pty Ltd', abn = '51824753556' where id = '${U.BS}'`);
  r = await as('BS', `select store_save('{"slug":"tyrebiter-deals","name":"Deals"}'::jsonb)`); ok('stores: nothing that looks like ours', r.error?.includes('reserved_slug'), r.error);
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","tagline":"Call 0412 345 678"}'::jsonb)`); ok('stores: contact details in their own boxes', r.error?.includes('no_contact_details'), r.error);
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","tagline":"Ex-fleet trucks, serviced","about":"Family business since 1998.","colour":"#0B6E4F","phone":"07 3000 0000","website":"https://beatrucks.com.au","suburb":"Rocklea","state":"qld","dealer_licence":"3401234","dealer_licence_state":"QLD"}'::jsonb) id`);
  const ST = Number(r.rows?.[0]?.id); ok('stores: the business sets up its store', ST > 0, JSON.stringify(r.rows || r.error));
  // its own pages (migration 65; Trade Me Stores' help panel): up to five, each titled and saying something, no two alike
  const storePages = (pages) => `select store_save('${JSON.stringify({ slug: 'bea-trucks', name: 'Bea Trucks', pages }).replace(/'/g, "''")}'::jsonb) id`;
  r = await as('BS', storePages(Array.from({ length: 6 }, (_, i) => ({ title: `Page ${i}`, body: 'Yes' })))); ok('stores: up to five pages', r.error?.includes('too_many_pages'), r.error);
  r = await as('BS', storePages([{ title: 'H', body: 'Open 8 to 5' }])); ok("stores: a page's title is 2 to 40 characters", r.error?.includes('bad_page_title'), r.error);
  r = await as('BS', storePages([{ title: 'Opening hours', body: ' \n ' }])); ok('stores: a page says something', r.error?.includes('bad_page_body'), r.error);
  r = await as('BS', storePages([{ title: 'Delivery', body: 'Australia-wide' }, { title: ' delivery ', body: 'Again' }])); ok('stores: no two pages titled alike', r.error?.includes('page_twice'), r.error);
  r = await as('BS', storePages('Opening hours')); ok('stores: pages come as a list', r.error?.includes('bad_pages'), r.error);
  r = await as('BS', storePages([{ title: '  Opening hours ', body: '\nMonday to Friday 8 am to 5 pm\nSaturday 8 am to noon\n' }, { title: 'Payment and pick-up', body: 'Bank transfer before pick-up.' }]));
  r = await as('BS', `select pages from stores where id = ${ST}`);
  ok('stores: the pages are kept, tidied', (r.rows?.[0]?.pages || []).map((x) => `${x.title}=${x.body}`).join('|') === 'Opening hours=Monday to Friday 8 am to 5 pm\nSaturday 8 am to noon|Payment and pick-up=Bank transfer before pick-up.'
    && (r.rows?.[0]?.pages || []).every((x) => Object.keys(x).length === 2), JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","tagline":"Ex-fleet trucks, serviced","about":"Family business since 1998.","colour":"#0B6E4F","phone":"07 3000 0000","website":"https://beatrucks.com.au","suburb":"Rocklea","state":"qld","dealer_licence":"3401234","dealer_licence_state":"QLD"}'::jsonb) id`);
  r = await as('BS', `select jsonb_array_length(pages) n from stores where id = ${ST}`); ok('stores: saved without them, the pages stay', r.rows?.[0]?.n === 2, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_pages_clean('[]'::jsonb)`); ok('stores: the page check is the server\'s', !!r.error, r.error);
  // its banners (migration 66; Trade Me Stores' carousel of up to five): pictures from its own uploads, what each says, a category or a search
  const promo = (n, who = U.BS) => `${who}/promo-${String(n).padStart(8, '0')}-1b2a-4c6d-8e9f-a1b2c3d4e5f6.jpg`;
  const storePromos = (promos) => `select store_save('${JSON.stringify({ slug: 'bea-trucks', name: 'Bea Trucks', promos }).replace(/'/g, "''")}'::jsonb) id`;
  r = await as('BS', storePromos(Array.from({ length: 6 }, (_, i) => ({ path: promo(i + 1), alt: 'Sale' })))); ok('stores: up to five banners', r.error?.includes('too_many_promos'), r.error);
  r = await as('BS', storePromos([{ path: promo(1, U.B1), alt: 'Sale' }])); ok("stores: a banner is a picture from the store's own uploads", r.error?.includes('bad_promo_picture'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: 'S' }])); ok('stores: a banner says what it says', r.error?.includes('bad_promo_words'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: 'See beatrucks.com' }])); ok('stores: no contact details in a banner\'s words (a web address ending in .com)', r.error?.includes('no_contact_details'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: 'Sale', cat: 'trucks', q: 'tipper' }])); ok('stores: a banner goes to a category or a search, not both', r.error?.includes('promo_link'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: 'Sale', cat: 'utes' }])); ok('stores: to a category the marketplace sells', r.error?.includes('bad_promo_category'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: 'Sale', q: 'x' }])); ok("stores: a banner's search is 2 to 40 characters", r.error?.includes('bad_promo_search'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: 'One' }, { path: promo(1), alt: 'Two' }])); ok('stores: no picture twice', r.error?.includes('promo_twice'), r.error);
  r = await as('BS', storePromos([{ path: promo(1), alt: '  Tippers on sale  ', cat: 'trucks', extra: 'dropped' }, { path: promo(2), alt: 'Trailers', q: ' tag trailer ' }, { path: promo(3), alt: 'Open Saturdays', cat: '', q: '' }]));
  r = await as('BS', `select promos from stores where id = ${ST}`);
  ok('stores: the banners are kept, tidied, in order', JSON.stringify(r.rows?.[0]?.promos) === JSON.stringify([{ alt: 'Tippers on sale', cat: 'trucks', path: promo(1) }, { q: 'tag trailer', alt: 'Trailers', path: promo(2) },
    { alt: 'Open Saturdays', path: promo(3) }].map((x) => Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.length - b.length || a.localeCompare(b))))), JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","tagline":"Ex-fleet trucks, serviced","about":"Family business since 1998.","colour":"#0B6E4F","phone":"07 3000 0000","website":"https://beatrucks.com.au","suburb":"Rocklea","state":"qld","dealer_licence":"3401234","dealer_licence_state":"QLD"}'::jsonb) id`);
  r = await as('BS', `select jsonb_array_length(promos) n from stores where id = ${ST}`); ok('stores: saved without them, the banners stay', r.rows?.[0]?.n === 3, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_promos_clean('[]'::jsonb, '${U.BS}')`); ok("stores: the banner check is the server's", !!r.error, r.error);
  r = await as('service', `select has_contact_details('tia.com') a, has_contact_details('tia.com.au') b, has_contact_details('tia.community days') c`);
  ok('contact details: a web address ending in .com or .au, read as the websites read it', r.rows?.[0]?.a === true && r.rows[0].b === true && r.rows[0].c === false, JSON.stringify(r.rows));
  // our team approves a store before it goes live (migration 66): saving it asks, staff decline (saying why) or approve
  r = await as('BS', `select approval, asked_at is not null asked from stores where id = ${ST}`); ok('stores: saving it asks our team to approve it', r.rows?.[0]?.approval === 'asked' && r.rows[0].asked, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'store-asked:${ST}:%'`); ok('stores: the business is told we check every store first, usually within two business days', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows));
  r = await as('service', `select (market_ops_facts()->>'stores')::int n`); ok("stores: it's on the team's to-do list", r.rows?.[0]?.n >= 1, JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select (admin_today()->>'stores')::int n`); ok('stores: and on the staff home ("Stores to check")', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select admin_store(${ST}, 'approve')`); ok('stores: only our team approves a store', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_store(${ST}, 'decline', 'No')`); ok('stores: declining says why', r.error?.includes('reason_needed'), r.error);
  r = await as('ADM', `select admin_store(${ST}, 'decline', 'The ABN isn''t active on ABN Lookup.') x`); ok('stores: our team declines it', r.rows?.[0]?.x === true, r.error);
  r = await as('BS', `select s.approval, p.declined_why from stores s join store_private p on p.store_id = s.id where s.id = ${ST}`);
  ok('stores: the business sees why', r.rows?.[0]?.approval === 'declined' && r.rows[0].declined_why === "The ABN isn't active on ABN Lookup.", JSON.stringify(r.rows || r.error));
  r = await as('service', `select body from outbox where dedupe_key like 'store-declined:${ST}:%' limit 1`);
  ok('stores: and is told, with what to do', /active on ABN Lookup\. Change it on Your store and save it/.test(r.rows?.[0]?.body || ''), JSON.stringify(r.rows));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","tagline":"Ex-fleet trucks, serviced","about":"Family business since 1998.","colour":"#0B6E4F","phone":"07 3000 0000","website":"https://beatrucks.com.au","suburb":"Rocklea","state":"qld","dealer_licence":"3401234","dealer_licence_state":"QLD"}'::jsonb) id`);
  r = await as('BS', `select approval from stores where id = ${ST}`); ok('stores: saved again, it asks again', r.rows?.[0]?.approval === 'asked', JSON.stringify(r.rows || r.error));
  r = await as('anon', `select count(*)::int n from stores where slug = 'bea-trucks'`); ok("stores: it isn't on show until it's approved and paid for", r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  r = await as('anon', `select store_page('bea-trucks') p`); ok('stores: no page yet', r.rows?.[0]?.p === null, JSON.stringify(r.rows));
  r = await as('BS', `select record_store_payment(${ST}, 199, 'in_test_1', now(), now() + interval '1 month')`); ok('stores: only the server records a payment', !!r.error, r.error);
  r = await as('service', `select record_store_payment(${ST}, 199, 'in_test_1', now(), now() + interval '1 month', 'cus_1', 'sub_1') id`); const SPAY = Number(r.rows?.[0]?.id);
  r = await as('service', `select record_store_payment(${ST}, 199, 'in_test_1', now(), now() + interval '1 month') id`); ok('stores: a payment counts once', SPAY > 0 && Number(r.rows?.[0]?.id) === SPAY, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select store_page('bea-trucks') p, store_names() n`);
  ok("stores: paid for but not approved, it isn't on show (the websites and the API never take a payment before then)", r.rows?.[0]?.p === null && !(r.rows[0].n || []).some((x) => x.slug === 'bea-trucks'), JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_store(${ST}, 'approve') x`); ok('stores: our team approves it', r.rows?.[0]?.x === true, r.error);
  r = await as('ADM', `select admin_store(${ST}, 'approve') x`); ok('stores: approving twice is the same', r.rows?.[0]?.x === true, r.error);
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'store-approved:${ST}:%' and channel = 'email'`); ok('stores: the business is told, once', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_store(${ST}, 'decline', 'Too late to decline now')`); ok('stores: an approved store is suspended, not declined', r.error?.includes('store_approved'), r.error);
  r = await as('BS', `select amount::int a, gst::numeric g from store_payments where store_id = ${ST}`); ok('stores: the owner sees it, GST one eleventh', r.rows?.length === 1 && r.rows[0].a === 199 && Number(r.rows[0].g) === 18.09, JSON.stringify(r.rows));
  r = await as('B1', `select count(*)::int n from store_payments`); ok("stores: nobody else does", r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  r = await as('anon', `select store_page('Bea-Trucks') p`); let SPG = r.rows?.[0]?.p || {};
  ok('stores: paid for, the page is live with its branding and the owner\'s listings', SPG.store?.name === 'Bea Trucks' && SPG.store.colour === '#0B6E4F' && SPG.store.state === 'QLD'
    && (SPG.listings || []).map(Number).includes(Q[0]) && SPG.store.licence === null && !('owner_id' in SPG.store), JSON.stringify(SPG));
  ok("stores: the page shows the store's own pages", (SPG.store?.pages || []).map((x) => x.title).join('|') === 'Opening hours|Payment and pick-up', JSON.stringify(SPG.store?.pages));
  ok('stores: and its banners, never how our decision went', (SPG.store?.promos || []).map((x) => x.alt).join('|') === 'Tippers on sale|Trailers|Open Saturdays'
    && !('approval' in SPG.store) && !('asked_at' in SPG.store) && !('decided_at' in SPG.store), JSON.stringify(SPG.store));
  r = await as('anon', `select store_names() n`);
  ok('stores: by name among the search bar\'s suggestions, with what it has live', (r.rows?.[0]?.n || []).some((x) => x.slug === 'bea-trucks' && x.name === 'Bea Trucks' && x.n >= 1 && Object.keys(x).length === 3), JSON.stringify(r.rows || r.error));
  r = await as('anon', `select stripe_customer from store_private`); ok('stores: the payment details stay private', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select lot_seller_card(${Q[0]}) c`); ok('stores: beside each of its listings, the store', r.rows?.[0]?.c?.store?.slug === 'bea-trucks' && r.rows[0].c.store.licence === null, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_store(${ST}, 'licence_ok') x`); ok('stores: our team checks the licence on the state register', r.rows?.[0]?.x === true, r.error);
  r = await as('anon', `select store_page('bea-trucks') p`); ok('stores: then it\'s shown', r.rows?.[0]?.p?.store?.licence === 'QLD motor dealer licence 3401234', JSON.stringify(r.rows));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","dealer_licence":"3409999","dealer_licence_state":"QLD"}'::jsonb) id`);
  r = await as('anon', `select store_page('bea-trucks') p`); ok('stores: a changed licence is checked again before it\'s shown', r.rows?.[0]?.p?.store?.licence === null, JSON.stringify(r.rows));
  // was/now sale prices on a store's asking-price listings (migration 67): the price held 28 days first, a sale of up to 28
  // days, lower again during it, then back to its price (which holds another 28 days before the next sale)
  const SA = await mkp(U.BS, { start: 1, gst: 'inc' });
  await c.query(`update lots set title = 'Isuzu NPR tipper', method = 'classified', asking_price = 10000 where id = ${SA}`);
  await pay(SA, U.BS); r = await as('service', `update lots set status = 'live' where id = ${SA} returning status`);
  ok("sale price: a store's asking-price listing goes live (published by the server, as List an item does)", r.rows?.[0]?.status === 'live', r.error);
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.B2}', ${SA}) on conflict do nothing`);
  r = await as('B1', `select seller_sale_price(${SA}, 9000, 14)`); ok("sale price: only the listing's own seller puts it on sale", r.error?.includes('not_found'), r.error);
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 14)`);
  ok('sale price: not before its price has been the same for 28 days (and it says when it can)', /sale_too_soon:it can go on sale from \w+ \d+ \w+, once its price has been the same for 28 days/.test(r.error || ''), r.error);
  await c.query(`update lots set price_since = now() - interval '30 days', published_at = now() - interval '30 days' where id = ${SA}`);
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 0) a`); ok('sale price: a sale runs 1 to 28 days', r.error?.includes('sale_days'), r.error);
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 29) a`); ok('sale price: never more than 28', r.error?.includes('sale_days'), r.error);
  r = await as('BS', `select seller_sale_price(${SA}, 10000, 14) a`); ok('sale price: below the price it is', r.error?.includes('sale_price'), r.error);
  r = await as('BS', `select seller_sale_price(${SA}, 9501, 14) a`); ok('sale price: at least 5% off ($9,500 or less from $10,000)', r.error?.includes('sale_price:a sale price is whole dollars, at least 5% off'), r.error);
  r = await as('BS', `select seller_sale_price(${SA}, 8999.5, 14) a`); ok('sale price: in whole dollars', r.error?.includes('sale_price'), r.error);
  await c.query(`update stores set paid_until = now() - interval '1 day' where id = ${ST}`);
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 14) a`); ok('sale price: only while the store is on show', r.error?.includes('sale_store'), r.error);
  await c.query(`update stores set paid_until = now() + interval '1 month' where id = ${ST}`);
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 14) x`); let SSX = r.rows?.[0]?.x || {};
  ok('sale price: on sale at $9,000, was $10,000, for 14 days', Number(SSX.price) === 9000 && Number(SSX.was) === 10000 && Math.abs(Date.parse(SSX.ends_at) - Date.now() - 14 * 86400000) < 60000, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select asking_price::numeric a, start_price::numeric s, was_price::numeric w, sale_ends_at is not null e, price_since < now() - interval '29 days' held from lots where id = ${SA}`);
  ok('sale price: everyone sees the sale price and the price it was (and search reads the sale price)', Number(r.rows?.[0]?.a) === 9000 && Number(r.rows[0].s) === 9000 && Number(r.rows[0].w) === 10000
    && r.rows[0].e === true && r.rows[0].held === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select body from notifications where user_id = '${U.B2}' and kind = 'price_drop' and link = '/lot/${SA}' order by created_at desc limit 1`);
  ok('sale price: everyone watching hears the price dropped', r.rows?.[0]?.body === 'The asking price is down to $9,000, from $10,000.', JSON.stringify(r.rows || r.error));
  r = await as('BS', `select seller_sale_price(${SA}, 9500, null)`); ok('sale price: during a sale, only lower', r.error?.includes('sale_lower'), r.error);
  r = await as('BS', `select seller_sale_price(${SA}, 8500, 3) x`); SSX = r.rows?.[0]?.x || {};
  ok('sale price: lower again keeps the price it was and the end', Number(SSX.price) === 8500 && Number(SSX.was) === 10000 && Math.abs(Date.parse(SSX.ends_at) - Date.now() - 14 * 86400000) < 60000, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select seller_sale_end(${SA}) x`); ok('sale price: the seller ends it early', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select asking_price::numeric a, was_price, sale_ends_at, price_since > now() - interval '1 minute' fresh from lots where id = ${SA}`);
  ok('sale price: back to its price, which holds another 28 days', Number(r.rows?.[0]?.a) === 10000 && r.rows[0].was_price === null && r.rows[0].sale_ends_at === null && r.rows[0].fresh === true, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select seller_sale_end(${SA}) x`); ok('sale price: ending a sale that isn\'t on is nothing', r.rows?.[0]?.x === false, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 7)`); ok('sale price: no sale straight after one', r.error?.includes('sale_too_soon'), r.error);
  await c.query(`update lots set price_since = now() - interval '29 days' where id = ${SA}`);
  r = await as('BS', `select seller_sale_price(${SA}, 9000, 7) x`); ok('sale price: 28 days later, another', Number(r.rows?.[0]?.x?.price) === 9000, JSON.stringify(r.rows || r.error));
  await c.query(`update lots set sale_ends_at = now() - interval '1 minute' where id = ${SA}`);
  r = await as('BS', `select end_due_sales()`); ok('sale price: only the clock ends sales that have run their time', !!r.error, r.error);
  r = await as('service', `select end_due_sales() n`); ok('sale price: the clock ends a sale that has run its time', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select asking_price::numeric a, was_price from lots where id = ${SA}`); ok('sale price: and it goes back to its price', Number(r.rows?.[0]?.a) === 10000 && r.rows[0].was_price === null, JSON.stringify(r.rows || r.error));
  await c.query(`update lots set price_since = now() - interval '29 days' where id = ${SA}`);
  r = await as('BS', `select seller_sale_price(${SA}, 9200, 28) x`); ok('sale price: on sale again', Number(r.rows?.[0]?.x?.was) === 10000, JSON.stringify(r.rows || r.error));
  r = await as('service', `update lots set asking_price = 9900 where id = ${SA} returning was_price, sale_ends_at, price_since > now() - interval '1 minute' fresh`);
  ok('sale price: any other change of the price ends the sale (a new price, from now)', r.rows?.[0]?.was_price === null && r.rows[0].sale_ends_at === null && r.rows[0].fresh === true, JSON.stringify(r.rows || r.error));
  await c.query(`update lots set price_since = now() - interval '29 days' where id = ${SA}`);
  r = await as('BS', `select seller_sale_price(${SA}, 9400, 28) x`); ok('sale price: and once more', Number(r.rows?.[0]?.x?.was) === 9900, JSON.stringify(r.rows || r.error));
  r = await as('service', `select relist_core(${SA}) id`).catch((e) => ({ error: e.message }));
  ok('sale price: a listing on sale is relisted only once it has come down', r.error?.includes('not_relistable'), r.error);
  // a store's numbers for the month (Trade Me Stores' monthly email): counts only
  const ev = (o) => c.query(`insert into web_events (at, kind, path, page, lot_id, visitor, source, device, region) values (now(), 'view', $1, $2, $3, $4, $5, $6, $7)`,
    [o.path ?? `/lot/${SA}`, o.page ?? 'lot', 'lot' in o ? o.lot : SA, o.v ?? 'v1', o.src ?? 'google', o.dev ?? 'mobile', o.region === undefined ? 'QLD' : o.region]);
  for (const [v, src, dev, region] of [['v1', 'google', 'mobile', 'QLD'], ['v1', 'google', 'mobile', 'QLD'], ['v2', 'direct', 'desktop', 'NSW'], ['v3', 'facebook', 'ios-app', null]]) await ev({ v, src, dev, region });
  await ev({ path: '/stores/bea-trucks', page: 'other', lot: null, v: 'v4' });
  const SMONTH = `(now() at time zone 'Australia/Brisbane')::date`;
  r = await as('BS', `select store_month_stats(${ST}, ${SMONTH})`); ok("stats: the numbers are the server's to read", !!r.error, r.error);
  r = await as('service', `select store_month_stats(${ST}, ${SMONTH}) s`); const SMS = r.rows?.[0]?.s || {};
  ok("stats: a store's month: views (a visitor counts again each view), visitors, its page's views, where, on what and how found",
    SMS.views >= 4 && SMS.visitors >= 3 && SMS.store_views === 1 && SMS.regions?.QLD >= 2 && SMS.regions?.NSW >= 1 && SMS.regions?.[''] >= 1 && SMS.devices?.mobile >= 2 && SMS.devices?.['ios-app'] >= 1
      && SMS.sources?.google >= 2 && SMS.sources?.facebook >= 1 && SMS.live >= 1 && SMS.watchers >= 1, JSON.stringify(SMS));
  ok('stats: and its most viewed listings, nothing about anyone', SMS.top?.[0]?.id === SA && SMS.top[0].title === 'Isuzu NPR tipper' && SMS.top[0].views >= 4 && !JSON.stringify(SMS).includes(U.B2)
    && !JSON.stringify(SMS).includes('v1'), JSON.stringify(SMS.top));
  r = await as('service', `select store_stats_due(${SMONTH}) d`); const SDUE = (r.rows?.[0]?.d || []).find((x) => Number(x.id) === ST);
  ok('stats: the store is due its email for the month', SDUE?.name === 'Bea Trucks' && SDUE.stats?.views === SMS.views, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select queue_store_stats(${ST}, ${SMONTH}, 'Mine', 'Mine')`); ok('stats: only the server queues it', !!r.error, r.error);
  r = await as('service', `select queue_store_stats(${ST}, ${SMONTH}, 'Your store in December 2026', E'Here''s how your store did.\nNobody viewed your listings this month.') x`);
  ok('stats: queued to the owner', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select queue_store_stats(${ST}, ${SMONTH}, 'Again', 'Again') x`); ok('stats: once a month', r.rows?.[0]?.x === false, JSON.stringify(r.rows || r.error));
  r = await as('service', `select o.channel, o.kind, o.to_addr = p.email own, o.link from outbox o join profiles p on p.id = o.user_id where o.dedupe_key like 'store-stats:${ST}:%'`);
  ok('stats: an email, to the store\'s owner, linking to Your store', r.rows?.length === 1 && r.rows[0].channel === 'email' && r.rows[0].kind === 'store_stats' && r.rows[0].own === true && r.rows[0].link === '/account/store', JSON.stringify(r.rows || r.error));
  r = await as('service', `select store_stats_due(${SMONTH}) d`); ok('stats: and then it isn\'t due', !(r.rows?.[0]?.d || []).some((x) => Number(x.id) === ST), JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","stats_email":false}'::jsonb) id`);
  r = await as('BS', `select stats_email from stores where id = ${ST}`); ok('stats: the store turns the email off', r.rows?.[0]?.stats_email === false, JSON.stringify(r.rows || r.error));
  r = await as('service', `select store_stats_due((${SMONTH} + interval '1 month')::date) d`); ok('stats: and none is due', !(r.rows?.[0]?.d || []).some((x) => Number(x.id) === ST), JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","stats_email":"no"}'::jsonb) id`);
  r = await as('BS', `select stats_email from stores where id = ${ST}`); ok('stats: only a yes or no changes it', r.rows?.[0]?.stats_email === false, JSON.stringify(r.rows || r.error));
  r = await as('BS', `select store_save('{"slug":"bea-trucks","name":"Bea Trucks","stats_email":true}'::jsonb) id`);
  r = await as('anon', `select store_page('bea-trucks') p`); ok("stats: a store's page never says how it's emailed", r.rows?.[0]?.p?.store && !('stats_email' in r.rows[0].p.store), JSON.stringify(r.rows?.[0]?.p?.store || r.error));
  // sold during a sale, it stays sold at the sale price
  r = await as('BS', `select seller_end_listing(${SA}, 'sold') x`); ok('sale price: the seller marks it sold during the sale', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select end_due_sales() n`);
  r = await as('service', `select asking_price::numeric a, was_price, sale_ends_at from lots where id = ${SA}`);
  ok('sale price: sold, it keeps the price it sold at, and the sale is over', Number(r.rows?.[0]?.a) === 9400 && r.rows[0].was_price === null && r.rows[0].sale_ends_at === null, JSON.stringify(r.rows || r.error));
  r = await as('service', `select (store_month_stats(${ST}, ${SMONTH})->>'sold')::int n, (store_month_stats(${ST}, ${SMONTH})->>'sold_value')::numeric v`);
  ok('stats: what sold, and for how much', r.rows?.[0]?.n >= 1 && Number(r.rows[0].v) >= 9400, JSON.stringify(r.rows || r.error));
  r = await as('service', `select relist_core(${SA}) id`); const SR = Number(r.rows?.[0]?.id);
  r = await as('service', `select was_price, sale_ends_at, price_since > now() - interval '1 minute' fresh from lots where id = ${SR}`);
  ok('sale price: a relist starts afresh, its price held 28 days from now', SR > SA && r.rows?.[0]?.was_price === null && r.rows[0].sale_ends_at === null && r.rows[0].fresh === true, JSON.stringify(r.rows || r.error));
  await c.query(`update lots set status = 'cancelled' where id = ${SR}`);
  r = await as('BS', `select store_save('{"slug":"bea-trucks-2","name":"Bea Trucks"}'::jsonb)`); ok('stores: the web address stays once it has gone live', r.error?.includes('slug_fixed'), r.error);
  r = await as('B1', `select admin_store(${ST}, 'suspend', 'Misleading listings')`); ok('stores: only our team suspends a store', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_store(${ST}, 'suspend', 'Misleading listings') x`);
  r = await as('anon', `select store_page('bea-trucks') p`); ok('stores: a suspended store comes down', r.rows?.[0]?.p === null, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_store(${ST}, 'reinstate') x`);
  r = await as('service', `select store_cancelled('sub_1', now() - interval '4 days') x`); ok('stores: cancelled, it stays up only until what was paid for ends', r.rows?.[0]?.x === true, r.error);
  r = await as('anon', `select store_page('bea-trucks') p`); ok('stores: and then comes down', r.rows?.[0]?.p === null, JSON.stringify(r.rows));

  // a sale that falls through
  r = await as('B1', `select place_bid(${P2}, 9500) r`); ok('marketplace: a bid at the reserve leads', r.rows?.[0]?.r?.status === 'leading', JSON.stringify(r.rows || r.error));
  r = await as('service', `select close_one_lot(${P2}) s`);
  const INV2 = (await c.query(`select id from invoices where lot_id = ${P2}`)).rows[0]?.id;
  ok('marketplace: sold at the reserve', r.rows?.[0]?.s === 'sold' && !!INV2, JSON.stringify(r.rows || r.error));
  await c.query(`update invoices set status = 'deposit_paid' where id = '${INV2}'`);
  r = await as('PS', `select seller_report_failed_sale('${INV2}', 'no_pay', 'Nothing has arrived')`); ok('marketplace: not before the buyer\'s time to pay is up', r.error?.includes('not_due'), r.error);
  await c.query(`update invoices set due_at = now() - interval '1 hour' where id = '${INV2}'`);
  r = await as('B1', `select seller_report_failed_sale('${INV2}', 'no_pay', 'x')`); ok('marketplace: only the seller reports it', r.error?.includes('not_found'), r.error);
  r = await as('PS', `select seller_report_failed_sale('${INV2}', 'no_pay', 'Nothing has arrived') id`); const SP = Number(r.rows?.[0]?.id);
  ok('marketplace: the seller reports the buyer hasn\'t paid', SP > 0, JSON.stringify(r.rows || r.error));
  r = await as('PS', `select seller_report_failed_sale('${INV2}', 'no_pay', 'again')`); ok('marketplace: once', r.error?.includes('already_reported'), r.error);
  r = await as('service', `select body from outbox where dedupe_key like 'sale-problem:${SP}%' limit 1`);
  ok('marketplace: the buyer is told and can answer within 2 business days', /payment hasn't arrived/.test(r.rows?.[0]?.body || '') && /2 business days/.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('B1', `select count(*)::int n from sale_problems`); ok("marketplace: the report is the seller's and staff's to read", r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  r = await as('PS', `select admin_failed_sale(${SP}, true, true, 'No payment after 3 business days')`); ok('marketplace: staff decide, not the seller', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_failed_sale(${SP}, true, true, 'No') x`); ok('marketplace: with a reason', r.error?.includes('reason_needed'), r.error);
  r = await as('ADM', `select admin_failed_sale(${SP}, true, true, 'No payment after 3 business days') x`); const D = r.rows?.[0]?.x || {};
  ok('marketplace: approved: the sale is cancelled, the buyer banned and a free relist made', D.status === 'approved' && D.banned === true && Number(D.relist) > 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select (select status from invoices where id = '${INV2}') inv, (select status from lots where id = ${P2}) lot, (select suspended from profiles where id = '${U.B1}') ban,
      (select status from lots where id = ${Number(D.relist)}) rs, (select relisted_from from lots where id = ${Number(D.relist)}) rf, listing_fee_ok(${Number(D.relist)}) free,
      (select kind from listing_fees where lot_id = ${Number(D.relist)}) k`);
  const E = r.rows?.[0] || {};
  ok('marketplace: the relist is a draft for the seller to confirm, its listing fee waived', E.inv === 'cancelled' && E.lot === 'passed' && E.ban === true && E.rs === 'draft'
    && Number(E.rf) === P2 && E.free === true && E.k === 'credit', JSON.stringify(E));
  r = await as('ADM', `select admin_failed_sale(${SP}, true, true, 'Again please')`); ok('marketplace: decided once', r.error?.includes('decided'), r.error);
  r = await as('service', `select count(*)::int n from outbox where dedupe_key like 'sale-cancelled:${INV2}%' or dedupe_key like 'sale-problem-yes:${SP}%'`);
  ok('marketplace: the buyer and the seller are both told', r.rows?.[0]?.n >= 2, JSON.stringify(r.rows));

  // nobody bid: the seller lists it again (free within 90 days of first going live), and a relist doesn't count against the private limit
  r = await as('service', `select close_one_lot(${P3}) s`); ok('marketplace: no bids and no reserve: passed', r.rows?.[0]?.s === 'passed', JSON.stringify(r.rows || r.error));
  await as('service', `select queue_status_notices()`);
  r = await as('service', `select body from outbox where dedupe_key like 'seller-passed:${P3}%' limit 1`);
  ok('marketplace: the seller is told they can list it again (no consultant calls)', /list it again from your seller dashboard/.test(r.rows?.[0]?.body || '') && !/consultant/i.test(r.rows[0].body), r.rows?.[0]?.body);
  r = await as('B2', `select seller_relist(${P3})`); ok("marketplace: only the vehicle's seller lists it again", r.error?.includes('not_found'), r.error);
  r = await as('PS', `select seller_relist(${P3}) id`); const R3 = Number(r.rows?.[0]?.id);
  r = await as('service', `select l.status, l.relisted_from, l.sale_id, listing_fee_ok(l.id) paid, listing_paid_value(l.id)::int v from lots l where l.id = ${R3}`);
  ok('marketplace: the seller lists it again: a draft, free (within 90 days), in no auction event', r.rows?.[0]?.status === 'draft' && Number(r.rows[0].relisted_from) === P3
    && r.rows[0].sale_id === null && r.rows[0].paid === true && r.rows[0].v === 49, JSON.stringify(r.rows || r.error));
  r = await pub(R3); ok('marketplace: a relist goes live straight away like any listing (no staff checks, migration 50), and doesn\'t count against the 3 a year', r.rows?.[0]?.status === 'live', r.error);
  r = await as('PS', `select seller_relist(${P1})`); ok('marketplace: a sold vehicle is not relisted', r.error?.includes('not_relistable'), r.error);
  r = await as('service', `select close_one_lot(${R3}) s`);
  await c.query(`update lots set published_at = now() - interval '100 days' where id = ${P3}`);
  r = await as('PS', `select seller_relist(${R3}) id`); const R3b = Number(r.rows?.[0]?.id);
  r = await as('service', `select listing_fee_ok(${R3b}) ok`); ok('marketplace: more than 90 days after it first went live, listing it again is a new fee', R3b > 0 && r.rows?.[0]?.ok === false, JSON.stringify(r.rows || r.error));

  // below the reserve: the bid goes to the seller to accept (no "live only" rule)
  const P5 = await mkp(U.BS, { reserve: 20000, gst: 'inc' }); await pay(P5, U.BS); await pub(P5);
  r = await as('B2', `select place_bid(${P5}, 15000) r`);
  r = await as('service', `select close_one_lot(${P5}) s`); ok('marketplace: below the reserve, the highest bid goes to the seller', r.rows?.[0]?.s === 'referred', JSON.stringify(r.rows || r.error));
  r = await as('BS', `select seller_decide(${P5}, 'accept_referral', null) x`); ok('marketplace: who can accept it', !r.error, r.error);
  r = await as('service', `select pay_method, total::int t, price::int p from invoices where lot_id = ${P5}`);
  ok('marketplace: a sale between them, paid directly', r.rows?.[0]?.pay_method === 'direct' && r.rows[0].t === r.rows[0].p, JSON.stringify(r.rows || r.error));

  // Buy Now
  const P6 = await mkp(U.BS, { buyNow: 12000, gst: 'inc' }); await pay(P6, U.BS);
  r = await pub(P6); ok('marketplace: a Buy Now price is fine', r.rows?.[0]?.status === 'live', r.error);
  r = await as('B2', `select buy_now(${P6}) x`); ok('marketplace: Buy Now buys it', !r.error, r.error);
  r = await as('service', `select pay_method, total::int t from invoices where lot_id = ${P6}`); ok('marketplace: at the price, paid to the seller', r.rows?.[0]?.pay_method === 'direct' && r.rows[0].t === 12000, JSON.stringify(r.rows || r.error));

  // switching back restores the agent model exactly
  await c.query(`update settings set value = value || '{"model": "agent"}' where key = 'selling'`);
  r = await as('anon', `select platform_mode() p, live_only() lo, unregistered_only() u`); const A0 = r.rows?.[0] || {};
  r = await as('service', `select pay_mode() pm`);
  ok('marketplace: switched back, the agent settings rule again', A0.p === false && A0.lo === true && A0.u === true && r.rows?.[0]?.pm === WEEKLY_REAL.f.pay_mode, JSON.stringify([A0, r.rows]));
  await c.query(`update settings set value = value || '{"model": "platform"}' where key = 'selling'`);
}

// ---------- Tyrebiter the Trade Me way (migration 50): the balance, authentication by top-up, parts, listings live straight away ----------
{
  Object.assign(U, { T1: 'e5e5e5e5-0000-4000-8000-0000000000e5', T2: 'f6f6f6f6-0000-4000-8000-0000000000f6', T3: 'a7a7a7a7-0000-4000-8000-0000000000a7' });
  await c.query(`insert into auth.users (id, email) values ('${U.T1}', 'tia@x.au'), ('${U.T2}', 'tom@x.au'), ('${U.T3}', 'tess@x.au')`);
  for (const [k, first, mob] of [['T1', 'Tia', '0477000011'], ['T2', 'Tom', '0477000012'], ['T3', 'Tess', '0477000013']]) {
    await c.query(`update profiles set details_done=true, first_name=$2, last_name='Trader', mobile=$3, mobile_verified=true, terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id=$1`, [U[k], first, mob]);
  }
  let r = await as('anon', `select topup_fee(10)::numeric a, topup_fee(39)::numeric b, topup_fee(100)::numeric c, topup_fee(1000)::numeric d, success_fee_for(450)::numeric e, success_fee_for(10000)::numeric f, success_fee_for(1)::numeric g`);
  const F0 = r.rows?.[0] || {};
  ok('balance: the top-up fee is 2.5%, at least $1 ($1 on $10 and $39, $2.50 on $100, $25 on $1,000)', Number(F0.a) === 1 && Number(F0.b) === 1 && Number(F0.c) === 2.5 && Number(F0.d) === 25, JSON.stringify(F0));
  ok('parts: a 9.9% success fee ($44.55 on $450), at most $409, none on $1', Number(F0.e) === 44.55 && Number(F0.f) === 409 && Number(F0.g) === 0, JSON.stringify(F0));
  r = await as('anon', `select value from settings where key = 'balance'`);
  ok('balance: the fees are public settings ($10 minimum, $4.10 to withdraw)', Number(r.rows?.[0]?.value?.min_topup) === 10 && Number(r.rows[0].value.withdrawal_fee) === 4.1, JSON.stringify(r.rows || r.error));

  // authentication: a top-up of at least $10
  r = await as('service', `select can_bid('${U.T2}') b`); ok('authentication: a checked mobile alone can\'t bid', r.rows?.[0]?.b === false, JSON.stringify(r.rows));
  r = await as('T2', `select place_bid(10432, 900)`); ok('authentication: bidding asks them to authenticate', r.error?.includes('not_authenticated'), r.error);
  r = await as('T2', `select topup_start(9, 'card') t`); ok('balance: a top-up is at least $10', r.error?.includes('topup_min:10'), r.error);
  r = await as('T2', `select topup_start(10, 'cash') t`); ok('balance: by card, PayID or bank transfer', r.error?.includes('bad_method'), r.error);
  r = await as('T2', `select topup_start(10, 'card') t`); const TU1 = r.rows?.[0]?.t || {};
  ok('balance: $10 plus the $1 fee is $11 to pay, with a reference', Number(TU1.amount) === 10 && Number(TU1.fee) === 1 && Number(TU1.total) === 11 && /^TU\d{7}$/.test(TU1.reference || ''), JSON.stringify(TU1));
  r = await as('T2', `select record_topup(${TU1.id}, 'pi_self')`); ok('balance: only the server records a top-up', !!r.error, r.error);
  r = await as('service', `select record_topup(${TU1.id}, 'pi_tu1') x`); const RT1 = r.rows?.[0]?.x || {};
  ok('balance: recorded, $10 is on the balance and they are authenticated', Number(RT1.credited) === 10 && RT1.authenticated === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select record_topup(${TU1.id}, 'pi_tu1') x`); ok('balance: the same top-up counts once', r.rows?.[0]?.x?.already === true, JSON.stringify(r.rows || r.error));
  r = await as('T2', `select my_balance() b`); const MB = r.rows?.[0]?.b || {};
  ok('balance: the member sees $10, their authentication and the entry', Number(MB.balance) === 10 && !!MB.authenticated_at && MB.entries?.length === 1 && MB.entries[0].kind === 'topup', JSON.stringify(MB));
  r = await as('service', `select can_bid('${U.T2}') b`); ok('authentication: now they can bid (no photo ID)', r.rows?.[0]?.b === true, JSON.stringify(r.rows));
  r = await as('T2', `update profiles set authenticated_at = null where id = '${U.T2}'`); ok('authentication: members can\'t change it themselves', r.error?.includes('protected_field'), r.error);
  r = await as('T1', `select count(*)::int n from balance_entries where user_id = '${U.T2}'`); ok("balance: nobody sees another member's balance", r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
  r = await as('T2', `insert into balance_entries (user_id, kind, amount) values ('${U.T2}', 'adjustment', 1000)`); ok('balance: members can\'t write to it', !!r.error, r.error);

  // a bank top-up, matched by our team
  r = await as('T2', `select topup_start(50, 'bank') t`); const TU2 = r.rows?.[0]?.t || {};
  ok('balance: $50 by bank transfer is $51.25 with the fee', Number(TU2.total) === 51.25, JSON.stringify(TU2));
  r = await as('T2', `select admin_record_topup('${TU2.reference}', 51.25, 'NAB 123')`); ok('balance: only our team matches a bank payment', r.error?.includes('not_allowed'), r.error);
  r = await as('ADM', `select admin_record_topup('${TU2.reference}', 30, 'NAB 123') x`); ok('balance: a different amount: the fee comes off what arrived', Number(r.rows?.[0]?.x?.credited) === 28.75, JSON.stringify(r.rows || r.error));
  r = await as('service', `select balance_of('${U.T2}')::numeric b`); ok('balance: $38.75 now', Number(r.rows?.[0]?.b) === 38.75, JSON.stringify(r.rows));

  // withdrawals: Trade Me's NZ$5 fee in Australian dollars
  r = await as('T2', `select request_withdrawal(5, 'Tom Trader', '062000', '12345678')`); ok('withdrawal: at least $10', r.error?.includes('withdrawal_min'), r.error);
  r = await as('T2', `select request_withdrawal(1000, 'Tom Trader', '062000', '12345678')`); ok('withdrawal: not more than the balance', r.error?.includes('withdrawal_over'), r.error);
  r = await as('T2', `select request_withdrawal(20, 'Tom Trader', '062-000', '1234 5678') w`); const W1 = r.rows?.[0]?.w || {};
  ok('withdrawal: $20 out is $15.90 to the bank after the $4.10 fee', Number(W1.payout) === 15.9 && Number(W1.fee) === 4.1, JSON.stringify(r.rows || r.error));
  r = await as('T2', `select request_withdrawal(10, 'Tom Trader', '062000', '12345678')`); ok('withdrawal: one at a time', r.error?.includes('withdrawal_open'), r.error);
  r = await as('T2', `select cancel_withdrawal(${W1.id})`); r = await as('service', `select balance_of('${U.T2}')::numeric b`);
  ok('withdrawal: cancelled, the money is back', Number(r.rows?.[0]?.b) === 38.75, JSON.stringify(r.rows));
  r = await as('T2', `select request_withdrawal(10, 'Tom Trader', '062000', '12345678') w`); const W2 = r.rows?.[0]?.w || {};
  r = await as('T2', `select admin_withdrawal(${W2.id}, 'paid', 'NAB 999')`); ok('withdrawal: only our team marks it paid', r.error?.includes('not_allowed'), r.error);
  r = await as('ADM', `select admin_withdrawal(${W2.id}, 'paid', '')`); ok('withdrawal: with the bank reference', r.error?.includes('bank_ref_needed'), r.error);
  r = await as('ADM', `select admin_withdrawal(${W2.id}, 'paid', 'NAB 999')`); r = await as('service', `select status, paid_ref from balance_withdrawals where id = ${W2.id}`);
  ok('withdrawal: paid', r.rows?.[0]?.status === 'paid' && r.rows[0].paid_ref === 'NAB 999', JSON.stringify(r.rows));
  r = await as('ADM', `select balance_totals() t`); ok('balance: our team sees what is held and the fees', Number(r.rows?.[0]?.t?.held) > 0 && Number(r.rows[0].t.withdrawal_fees_30d) === 4.1, JSON.stringify(r.rows || r.error));

  // listing: parts are free, paid for from the balance, live straight away
  const mkt = async (seller, o = {}) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    const partsCat = ['car-parts', 'car-stereos'].includes(o.cat || 'car-parts');
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method, seller_id, buy_now_price, registration, year, condition)
      values (${id}, 'draft', '${o.title || 'Steel bull bar'}', '${o.cat || 'car-parts'}', ${o.kind ? `'${o.kind}'` : 'null'}, '${o.vt || 'part'}', 'Toyota', 'HiLux', 'NSW', 'Penrith', '2750', ${o.start ?? 300}, now() + interval '30 days', 'auction', '${seller}', ${o.buyNow ?? 'null'}, ${o.rego ? `'${o.rego}'` : 'null'}, ${o.year ?? 'null'}, ${partsCat ? "'used'" : 'null'})`);
    await c.query(`insert into lot_private (lot_id, reserve_price, seller_address) values (${id}, ${o.reserve ?? 'null'}, 'Sample address, Penrith NSW 2750')`);
    if (o.agree !== false) await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${seller}', 'test', 'Seller', '{}', '{}')`);
    return id;
  };
  const live = (id) => as('service', `update lots set status = 'live' where id = ${id} returning status`);
  const K1 = await mkt(U.T1, { buyNow: 450 });
  r = await as('T1', `select listing_quote(${K1}, '{"package":"basic"}') q`); let q = r.rows?.[0]?.q || {};
  ok('parts: free to list (the parts band)', q.band === 3 && Number(q.price) === 0 && Number(q.due) === 0, JSON.stringify(q));
  r = await as('T1', `select listing_quote(${K1}, '{"package":"premium"}') q`); q = r.rows?.[0]?.q || {};
  ok("parts: promotions at Trade Me's general-item prices in Australian dollars (Premium $3.24)", Number(q.price) === 3.24, JSON.stringify(q));
  r = await as('T1', `select pay_listing_from_balance(${K1}, '{"package":"basic"}') q`); ok('parts: the seller authenticates first', r.error?.includes('not_authenticated'), r.error);
  r = await as('T1', `select topup_start(10, 'card') t`); await as('service', `select record_topup(${r.rows?.[0]?.t?.id}, 'pi_t1')`);
  r = await as('T1', `select pay_listing_from_balance(${K1}, '{"package":"basic"}') q`); ok('parts: nothing to pay, the listing is ready', !r.error && r.rows?.[0]?.q?.has_paid === true, JSON.stringify(r.rows || r.error));
  r = await live(K1); ok('parts: it goes live straight away: no staff checks, no VIN, no PPSR', r.rows?.[0]?.status === 'live', r.error);

  // a vehicle: the listing fee comes off the balance
  const K2 = await mkt(U.T1, { title: '2018 Toyota HiLux SR5', cat: 'cars', kind: 'ute', vt: 'ute', start: 20000, reserve: 25000, rego: 'unregistered', year: 2018 });
  r = await as('T1', `select pay_listing_from_balance(${K2}, '{"package":"basic"}') q`); ok('listing: $49 to list a $25,000 ute, and the balance has $10', r.error?.includes('balance_short:49:10'), r.error);
  r = await as('T1', `select topup_start(50, 'card') t`); await as('service', `select record_topup(${r.rows?.[0]?.t?.id}, 'pi_t1b')`);
  r = await as('T1', `select pay_listing_from_balance(${K2}, '{"package":"basic"}') q`); ok('listing: topped up, the fee is paid from the balance', !r.error && r.rows?.[0]?.q?.has_paid === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select balance_of('${U.T1}')::numeric b, (select amount from listing_fees where lot_id = ${K2} and status = 'paid')::numeric f, (select stripe_payment_intent from listing_fees where lot_id = ${K2}) i`);
  ok('listing: $11 left, the $49 fee recorded against the balance', Number(r.rows?.[0]?.b) === 11 && Number(r.rows[0].f) === 49 && /^balance:/.test(r.rows[0].i || ''), JSON.stringify(r.rows));
  r = await live(K2); ok('listing: live straight away', r.rows?.[0]?.status === 'live', r.error);

  // the rules that stay
  const K3 = await mkt(U.T3);
  await as('service', `select record_listing_fee(${K3}, '${U.T3}', 0.01, 'pi_t3')`);
  r = await live(K3); ok("publishing: an unauthenticated seller's listing doesn't go live", r.error?.includes("isn't authenticated"), r.error);
  const K4 = await mkt(U.T1, { agree: false }); await as('T1', `select pay_listing_from_balance(${K4}, '{"package":"basic"}')`);
  r = await live(K4); ok('publishing: the seller accepts the seller terms first', r.error?.includes('seller terms'), r.error);

  // the success fee
  r = await as('T2', `select buy_now(${K1}) x`); ok('parts: Buy Now by an authenticated member', !r.error, r.error);
  r = await as('service', `select i.id, i.pay_method, (select amount from balance_entries where invoice_id = i.id and kind = 'success_fee')::numeric fee from invoices i where i.lot_id = ${K1}`);
  const INV = r.rows?.[0] || {};
  ok('parts: sold for $450, the $44.55 success fee comes off the seller\'s balance', INV.pay_method === 'direct' && Number(INV.fee) === -44.55, JSON.stringify(r.rows));
  r = await as('service', `select balance_of('${U.T1}')::numeric b`); ok('parts: the seller is $33.55 in debt', Number(r.rows?.[0]?.b) === -33.55, JSON.stringify(r.rows));
  const K5 = await mkt(U.T1); await as('T1', `select pay_listing_from_balance(${K5}, '{"package":"basic"}')`);
  r = await live(K5); ok('publishing: a seller in debt tops up before listing again', r.error?.includes('in debt'), r.error);
  await as('service', `update invoices set status = 'cancelled' where id = '${INV.id}'`);
  r = await as('service', `select balance_of('${U.T1}')::numeric b, (select count(*) from balance_entries where invoice_id = '${INV.id}' and kind = 'refund')::int n`);
  ok('parts: the sale fell through, the success fee comes back once', Number(r.rows?.[0]?.b) === 11 && r.rows[0].n === 1, JSON.stringify(r.rows));
  await as('service', `update invoices set status = 'paid' where id = '${INV.id}'`); await as('service', `update invoices set status = 'cancelled' where id = '${INV.id}'`);
  r = await as('service', `select count(*)::int n from balance_entries where invoice_id = '${INV.id}' and kind = 'refund'`); ok('parts: and only once', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));

  // the information machine counts the marketplace's own money (migration 61): Tyrebiter's fees, ex GST, less refunds
  const TODAY = `(now() at time zone 'Australia/Brisbane')::date`;
  r = await as('service', `select compute_daily_metrics(${TODAY}) n`); ok('metrics: computed in the marketplace', r.rows?.[0]?.n > 20, r.error);
  r = await as('service', `select jsonb_object_agg(metric, value) m from metric_values where day = ${TODAY} and dim = '' and metric in ('revenue', 'listing_fees', 'success_fees', 'store_fees', 'balance_fees', 'premium', 'id_verified')`);
  const MM = r.rows?.[0]?.m || {};
  r = await as('service', `select (select coalesce(sum(amount - gst), 0) from listing_fees where kind = 'fee' and paid_at >= ${TODAY}::timestamp at time zone 'Australia/Brisbane')
      - (select coalesce(sum(amount - gst), 0) from listing_fees where kind = 'fee' and status = 'refunded' and refunded_at >= ${TODAY}::timestamp at time zone 'Australia/Brisbane') lf,
    round((select coalesce(sum(fee), 0) from balance_topups where status = 'paid' and paid_at >= ${TODAY}::timestamp at time zone 'Australia/Brisbane') / 1.1, 2) tf`);
  const MX = r.rows?.[0] || {};
  ok('metrics: the listing fees and promotions paid today, ex GST, less refunds', Number(MM.listing_fees) === Number(MX.lf) && Number(MX.lf) > 0, JSON.stringify([MM, MX]));
  ok('metrics: the success fee given back the same day nets to nothing', Number(MM.success_fees) === 0, JSON.stringify(MM));
  ok('metrics: top-up fees ex GST', Number(MM.balance_fees) >= Number(MX.tf) && Number(MX.tf) > 0, JSON.stringify([MM, MX]));
  // (this database ran the agent model's auctions earlier today: their premium is still counted on its own line, never as revenue)
  ok('metrics: revenue is the marketplace\'s fees, never $0 while fees come in, and never a buyer\'s premium',
    Number(MM.revenue) === Math.round((Number(MM.listing_fees) + Number(MM.success_fees) + Number(MM.store_fees) + Number(MM.balance_fees)) * 100) / 100 && Number(MM.revenue) > 0, JSON.stringify(MM));
  ok('metrics: authenticated by a top-up counts as ready to bid', Number(MM.id_verified) >= 2, JSON.stringify(MM));
  r = await as('A', `select * from market_daily_money(current_date)`); ok("metrics: members can't read the money", r.error?.includes('permission denied'), r.error);
  r = await as('A', `select compute_daily_metrics_core(current_date)`); ok("metrics: nor run the agent model's half", r.error?.includes('permission denied'), r.error);
  // migration 62: new members counted by whether they can bid (a first top-up), and what the team has waiting
  r = await as('service', `select (select value from metric_values where day = ${TODAY} and metric = 'signups_verified' and dim = '')::int v,
    (select count(*) from profiles where created_at >= ${TODAY}::timestamp at time zone 'Australia/Brisbane' and authenticated_at is not null)::int n`);
  ok('metrics: of today\'s new members, how many are authenticated (the marketplace\'s step to bid)', r.rows?.[0]?.v === r.rows?.[0]?.n, JSON.stringify(r.rows));
  r = await as('service', `select market_ops_facts() f, (select count(*) from balance_withdrawals where status = 'requested')::int w, (select count(*) from reports where status = 'open')::int rp,
    (select count(*) from sale_problems where status = 'open')::int sp, (select count(*) from member_feedback where reported_at is not null and report_done_at is null)::int fb`);
  const OF = r.rows?.[0]?.f || {};
  ok('team: the marketplace\'s waiting work, as the dashboard counts it', OF.cashouts?.length === r.rows[0].w && OF.reports === r.rows[0].rp && OF.problems + OF.problemsWaiting === r.rows[0].sp
    && OF.feedback === r.rows[0].fb && OF.feedbackDue <= OF.feedback && Array.isArray(OF.ending) && typeof OF.sent === 'number', JSON.stringify([OF, r.rows?.[0]]).slice(0, 400));
  r = await as('service', `select market_ops_facts(now() + interval '30 days') f`);
  ok("team: a sale that fell through waits on the buyer's 2 business days, then it's staff's to decide", (r.rows?.[0]?.f?.problemsWaiting ?? 1) === 0 && r.rows[0].f.problems === OF.problems + OF.problemsWaiting, JSON.stringify(r.rows));
  r = await as('A', `select market_ops_facts()`); ok("team: members can't read it", r.error?.includes('permission denied'), r.error);

  // monthly GST receipts (migration 56): the fees with no tax invoice of their own, once the month has ended
  r = await as('T1', `select my_gst_receipts() m, my_gst_receipt(to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM')) now_r`);
  ok('GST receipts: nothing until the month has ended', JSON.stringify(r.rows?.[0]?.m) === '[]' && r.rows?.[0]?.now_r === null, JSON.stringify(r.rows || r.error));
  const LAST = `(date_trunc('month', now() at time zone 'Australia/Brisbane') - interval '10 days') at time zone 'Australia/Brisbane'`;
  await as('service', `update balance_topups set paid_at = ${LAST} where user_id = '${U.T1}' and status = 'paid'`);
  await as('service', `update balance_entries set created_at = ${LAST} where user_id = '${U.T1}' and (kind = 'success_fee' or (kind = 'refund' and invoice_id is not null))`);
  r = await as('service', `select to_char((date_trunc('month', now() at time zone 'Australia/Brisbane') - interval '10 days'), 'YYYY-MM') m`); const GM = r.rows?.[0]?.m;
  r = await as('T1', `select my_gst_receipts() m`); const GR = r.rows?.[0]?.m || [];
  ok('GST receipts: last month, $2.25 (the $1 and $1.25 top-up fees; the $44.55 success fee given back), four fees',
    GR.length === 1 && GR[0].month === GM && Number(GR[0].total) === 2.25 && GR[0].lines === 4, JSON.stringify(GR));
  r = await as('T1', `select my_gst_receipt('${GM}') g`); const G1 = r.rows?.[0]?.g || {};
  ok('GST receipts: each fee, and who it is made out to (not the listing fee, which has its own tax invoice)',
    JSON.stringify((G1.lines || []).map((l) => l.kind).sort()) === '["success_fee","success_refund","topup_fee","topup_fee"]' && G1.who?.id === U.T1
      && (G1.lines || []).every((l) => l.kind !== 'topup_fee' || /^TU\d{7}$/.test(l.ref)), JSON.stringify(G1).slice(0, 400));
  r = await as('T2', `select my_gst_receipt('${GM}') g`); ok("GST receipts: never another member's", r.rows?.[0]?.g === null, JSON.stringify(r.rows || r.error));
  r = await as('T1', `select my_gst_receipt('2026-13') a, my_gst_receipt('26-12') b, my_gst_receipt(null) c, my_gst_receipt('2099-01') d`);
  ok('GST receipts: only a real month that has ended', ['a', 'b', 'c', 'd'].every((k) => r.rows?.[0]?.[k] === null), JSON.stringify(r.rows || r.error));
  r = await as('anon', `select my_gst_receipts()`); ok('GST receipts: signed-out visitors get none', !!r.error, r.error);
  r = await as('T1', `select * from gst_receipt_rows('${U.T2}', now() - interval '1 year', now())`); ok('GST receipts: only the server reads anyone\'s fees', r.error?.includes('permission denied'), r.error);

  // certificates
  r = await as('anon', `select roadworthy_needed('NSW', 2015, 'car-parts', null) a, roadworthy_needed('NSW', 2015, 'horse-floats', null) b, roadworthy_needed('NSW', 2015, 'trailers', null) c,
    roadworthy_needed('QLD', 1978, 'aircraft', null) d, roadworthy_needed('QLD', 2009, 'specialist-cars', null) e, roadworthy_needed('QLD', 2009, 'cars', null) f`);
  const C0 = r.rows?.[0] || {};
  ok('certificates: none for parts or aircraft; a horse float is a trailer, a specialist car is a car', C0.a === null && C0.d === null && C0.b === C0.c && C0.e === C0.f && !!C0.f, JSON.stringify(C0));

  // me(): the balance and authentication (migration 51)
  r = await as('T1', `select me() m`); const ME1 = r.rows?.[0]?.m || {};
  ok('me: the balance, authenticated, ready to bid', Number(ME1.balance) === 11 && ME1.authenticated === true && ME1.payment_ok === true && ME1.marketplace === true && ME1.pay_mode === 'direct', JSON.stringify(ME1).slice(0, 300));
  r = await as('T3', `select me() m`); const ME3 = r.rows?.[0]?.m || {};
  ok('me: not topped up, not authenticated and not ready to bid', ME3.authenticated === false && ME3.payment_ok === false && Number(ME3.balance) === 0, JSON.stringify(ME3).slice(0, 300));

  // questions go to the seller (migration 51)
  const KQ = await mkt(U.T1, { title: 'Alloy wheels, set of four', start: 400 }); await as('T1', `select pay_listing_from_balance(${KQ}, '{"package":"basic"}')`); await live(KQ);
  r = await as('T3', `select ask_question(${KQ}, 'Do these fit a 2016 Ranger?')`); ok('questions: only authenticated members ask', r.error?.includes('not_authenticated'), r.error);
  r = await as('T1', `select ask_question(${KQ}, 'Asking my own listing a question')`); ok('questions: not on your own listing', r.error?.includes('own_listing'), r.error);
  r = await as('T2', `select ask_question(${KQ}, 'Call me on 0412 345 678 about these')`); ok('questions: no phone numbers', r.error?.includes('no_contact_details'), r.error);
  r = await as('T2', `select ask_question(${KQ}, 'Hi?')`); ok('questions: a real question', r.error?.includes('question_short'), r.error);
  r = await as('T2', `select ask_question(${KQ}, 'Do these fit a 2016 Ranger?') id`); const QID = r.rows?.[0]?.id;
  ok('questions: an authenticated member asks', !!QID, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.T1}' and kind = 'question'`); ok('questions: the seller is told', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));
  r = await as('T1', `select seller_questions() q`); ok('questions: the seller sees it to answer', r.rows?.[0]?.q?.[0]?.id === QID && r.rows[0].q[0].status === 'open', JSON.stringify(r.rows));
  r = await as('T3', `select count(*)::int n from lot_questions where id = '${QID}'`); ok('questions: unanswered, other members don\'t see it', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
  r = await as('T2', `select seller_answer_question('${QID}', 'Yes, they do')`); ok('questions: only the seller answers', r.error?.includes('question_not_found'), r.error);
  r = await as('T1', `select seller_answer_question('${QID}', 'Yes. Email me at tia@example.com')`); ok('questions: no emails in answers', r.error?.includes('no_contact_details'), r.error);
  r = await as('T1', `select seller_answer_question('${QID}', 'Yes, 6x139.7 stud pattern, they fit.')`); ok('questions: the seller answers', !r.error, r.error);
  r = await as('anon', `select answer from lot_questions where id = '${QID}'`); ok('questions: the answer is public', /fit/.test(r.rows?.[0]?.answer || ''), JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from notifications where user_id = '${U.T2}' and kind = 'question'`); ok('questions: the asker is told', r.rows?.[0]?.n === 1, JSON.stringify(r.rows));
  r = await as('T1', `select seller_answer_question('${QID}', 'Changed my mind')`); ok('questions: an answer stays as it was given', r.error?.includes('question_answered'), r.error);

  // List an item (migration 52): pick-up, shipping and payment, and what a listing needs to go live
  r = await as('service', `select shipping_ok('[{"label":"Sydney metro","cost":25},{"label":"Free in NSW","cost":0}]') a, shipping_ok('[{"label":"x","cost":5}]') b,
    shipping_ok('[{"label":"Anywhere","cost":-1}]') c, shipping_ok('[{"label":"Anywhere"}]') d, shipping_ok('[1,2]') e`);
  const SH = r.rows?.[0] || {};
  ok('shipping: up to six options, each a place and a price ($0 is free)', SH.a === true && SH.b === false && SH.c === false && SH.d === false && SH.e === false, JSON.stringify(SH));
  r = await as('service', `update lots set pay_methods = '{bitcoin}' where id = ${KQ}`); ok('payment: bank, PayID, cash or another way the seller describes', !!r.error, r.error);
  const KL = await mkt(U.T1, { title: 'Steel bull bar' });
  await as('T1', `select pay_listing_from_balance(${KL}, '{"package":"basic"}')`);
  await c.query(`update lots set condition = null where id = ${KL}`);
  r = await live(KL); ok('listing: parts say new or used before going live', r.error?.includes('new or used'), r.error);
  await c.query(`update lots set condition = 'new', pickup = 'none', shipping = '[]', ship_arrange = false where id = ${KL}`);
  r = await live(KL); ok('listing: with no pick-ups, it offers shipping', r.error?.includes('offer shipping'), r.error);
  await c.query(`update lots set shipping = '[{"label":"Anywhere in Australia","cost":19.95}]', postcode = null where id = ${KL}`);
  r = await live(KL); ok('listing: where it is (suburb, state and postcode)', r.error?.includes('suburb, state and postcode'), r.error);
  await c.query(`update lots set postcode = '2750', title = 'Bar' where id = ${KL}`);
  r = await live(KL); ok('listing: a title of 5 characters or more', r.error?.includes('title'), r.error);
  await c.query(`update lots set title = 'Steel bull bar, new in box' where id = ${KL}`);
  r = await live(KL); ok('listing: goes live once it has what it needs', !r.error, r.error);
  r = await as('anon', `select pickup, shipping, pay_methods, condition from lots where id = ${KL}`);
  ok('listing: pick-up, shipping, payment and condition are public', r.rows?.[0]?.pickup === 'none' && r.rows[0].shipping?.[0]?.cost === 19.95 && r.rows[0].condition === 'new', JSON.stringify(r.rows || r.error));

  // ---------- editing a live listing, the Trade Me way (migration 57): until the first bid ----------
  const KE = await mkt(U.T1, { title: '2012 Toyota Corolla Ascent', cat: 'cars', kind: 'hatch', vt: 'car', start: 3000, reserve: 4500, rego: 'unregistered', year: 2012 });
  await c.query(`update lots set model = 'Corolla', run_days = 7, end_hour = 19, odometer = 150000, take = 'A tidy Corolla, one owner, serviced every year.' where id = ${KE}`);
  r = await as('T1', `select topup_start(10, 'card') t`); await as('service', `select record_topup(${r.rows?.[0]?.t?.id}, 'pi_t1e')`);
  r = await as('T1', `select pay_listing_from_balance(${KE}, '{"package":"basic"}') q`);
  ok('editing: a $4,500 reserve is listed in the lowest band ($19 on Basic)', !r.error && Number(r.rows?.[0]?.q?.paid) === 19, JSON.stringify(r.rows || r.error));
  r = await live(KE); ok('editing: the listing is live', r.rows?.[0]?.status === 'live', r.error);
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.T2}', ${KE})`);
  const CUR = { category: 'cars', kind: 'hatch', title: '2012 Toyota Corolla Ascent', take: 'A tidy Corolla, one owner, serviced every year.', make: 'Toyota', model: 'Corolla',
    year: 2012, odometer: 150000, registration: 'unregistered', state: 'NSW', suburb: 'Penrith', postcode: '2750', start_price: 3000, buy_now_price: null, run_days: 7, end_hour: 19,
    pickup: 'allowed', shipping: [], ship_arrange: false, pay_methods: ['bank'], pay_note: null };
  const edit = (o = {}, reserve = 4500, pay = null, seller = U.T1) =>
    as('service', `select seller_edit_listing(${KE}, '${seller}', '${JSON.stringify({ ...CUR, ...o })}'::jsonb, ${reserve ?? 'null'}, ${pay ?? 'null'}) x`);
  r = await as('T1', `select seller_edit_listing(${KE}, '${U.T1}', '{}'::jsonb, 4500)`); ok('editing: only the server calls it, for the signed-in seller', r.error?.includes('permission denied'), r.error);
  r = await as('anon', `select seller_edit_listing(${KE}, '${U.T1}', '{}'::jsonb, 4500)`); ok('editing: never anyone signed out', r.error?.includes('permission denied'), r.error);
  r = await edit({}, 4500, null, U.T2); ok("editing: never someone else's listing", r.error?.includes('edit_not_yours'), r.error);
  r = await edit({ title: '2012 Toyota Corolla Ascent, one owner', odometer: 152000 });
  ok('editing: until the first bid, the seller changes their live listing (closing more than a day away, the close stays)', r.rows?.[0]?.x?.ok === true && r.rows[0].x.extended === false && Number(r.rows[0].x.paid) === 0, JSON.stringify(r.rows || r.error));
  Object.assign(CUR, { title: '2012 Toyota Corolla Ascent, one owner', odometer: 152000 });
  r = await as('anon', `select field, before, after from lot_corrections where lot_id = ${KE} order by id`);
  ok('editing: each change to a key fact is shown on the listing', JSON.stringify((r.rows || []).map((x) => [x.field, x.before, x.after])) === JSON.stringify([['title', '2012 Toyota Corolla Ascent', '2012 Toyota Corolla Ascent, one owner'], ['odometer', '150,000 km', '152,000 km']]), JSON.stringify(r.rows || r.error));
  r = await as('service', `select title, body, kind from notifications where user_id = '${U.T2}' and link = '/lot/${KE}#changes' order by created_at desc limit 1`);
  const EN = r.rows?.[0] || {};
  ok("editing: watchers are told in the marketplace's words, with when it closes on the listing's own clock",
    EN.kind === 'ending' && EN.title === "A listing you're watching has changed: 2012 Toyota Corolla Ascent, one owner"
      && /^This listing has changed: Title: 2012 Toyota Corolla Ascent → 2012 Toyota Corolla Ascent, one owner; Odometer: 150,000 km → 152,000 km\. It closes \w+ \d+ \w+, \d+:\d\d [ap]m \(Sydney time\)\.$/.test(EN.body || ''), JSON.stringify(EN));
  r = await edit({ status: 'sold', seller_id: U.T2, current_bid: 99999, package: 'premium', fees: {} });
  r = await as('service', `select status, seller_id, current_bid::numeric, package, fees->>'pay_mode' pm from lots where id = ${KE}`);
  ok("editing: only the seller's own details are taken from the form", r.rows?.[0]?.status === 'live' && r.rows[0].seller_id === U.T1 && Number(r.rows[0].current_bid) === 0 && r.rows[0].package === 'basic' && r.rows[0].pm === 'direct', JSON.stringify(r.rows || r.error));
  r = await edit({ category: 'trucks' }); ok('editing: the category stays', r.error?.includes('edit_category'), r.error);
  r = await edit({ state: 'QLD' }); ok('editing: the state stays (it closes on that clock)', r.error?.includes('edit_state'), r.error);
  r = await edit({ run_days: 10 }); ok('editing: how long it runs stays', r.error?.includes('edit_close'), r.error);
  r = await edit({ end_hour: 20 }); ok('editing: and when it closes', r.error?.includes('edit_close'), r.error);
  r = await edit({ buy_now_price: 9000 }); ok("editing: a Buy Now price can't be added once it's live", r.error?.includes('edit_buy_now'), r.error);
  r = await edit({ start_price: 5000 }); ok('editing: the reserve stays at least the starting price', r.error?.includes('invalid_amount'), r.error);
  // a higher price band costs the difference, from the balance, once the seller has seen it (Trade Me: a higher price may cost more)
  r = await edit({}, 8000); ok('editing: a reserve in a higher band asks the seller to agree the difference first ($39 on Basic, less the $19 paid)', r.error?.includes('edit_fee:20'), r.error);
  r = await edit({}, 8000, 10); ok('editing: agreeing to less than that is no agreement', r.error?.includes('edit_fee:20'), r.error);
  r = await edit({}, 8000, 20); ok("editing: agreed, but the balance hasn't got it", r.error?.includes('balance_short:20:2'), r.error);
  r = await as('T1', `select topup_start(30, 'card') t`); await as('service', `select record_topup(${r.rows?.[0]?.t?.id}, 'pi_t1f')`);
  r = await edit({}, 8000, 20); ok('editing: agreed and paid from the balance', Number(r.rows?.[0]?.x?.paid) === 20, JSON.stringify(r.rows || r.error));
  r = await as('service', `select balance_of('${U.T1}')::numeric b, listing_lot_band(${KE}) band, (select reserve_price from lot_private where lot_id = ${KE})::numeric res, (select has_reserve from lots where id = ${KE}) hr,
    (select jsonb_agg(jsonb_build_object('amount', amount, 'gst', gst, 'raised', plan->'raised', 'band', plan->'band', 'package', plan->'package') order by id) from listing_fees where lot_id = ${KE}) f`);
  const EB = r.rows?.[0] || {};
  ok('editing: $12 left; the $20 is its own fee (GST $1.82) in the higher band; the reserve is $8,000',
    Number(EB.b) === 12 && EB.band === 1 && Number(EB.res) === 8000 && EB.hr === true && EB.f?.length === 2 && Number(EB.f[1].amount) === 20 && Number(EB.f[1].gst) === 1.82 && EB.f[1].raised === true && EB.f[1].band === 1 && EB.f[1].package === 'basic', JSON.stringify(EB));
  r = await as('T1', `select listing_quote(${KE}, '{"package":"standard"}') q`); q = r.rows?.[0]?.q || {};
  ok('editing: an upgrade is priced in the higher band from now on (Standard $69, less the $39 paid)', q.band === 1 && Number(q.price) === 69 && Number(q.due) === 30, JSON.stringify(q));
  r = await edit({}, 4500); ok('editing: lowering it costs nothing (and refunds nothing)', Number(r.rows?.[0]?.x?.paid) === 0, JSON.stringify(r.rows || r.error));
  r = await edit({}, 8000); ok('editing: back up into a band already paid for, nothing more', Number(r.rows?.[0]?.x?.paid) === 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from lot_corrections where lot_id = ${KE}`); ok("editing: the reserve stays private (it isn't a correction)", r.rows?.[0]?.n === 2, JSON.stringify(r.rows));
  // closing within a day: a change keeps it open 24 hours after it
  await c.query(`update lots set ends_at = now() + interval '2 hours' where id = ${KE}`);
  r = await edit({ odometer: 152500 }, 8000); const EX = r.rows?.[0]?.x || {};
  ok('editing: with less than a day to go, a change to a key fact keeps it open 24 hours after it', EX.extended === true && new Date(EX.ends_at).getTime() > Date.now() + 23.9 * 3600e3, JSON.stringify(r.rows || r.error));
  Object.assign(CUR, { odometer: 152500 });
  // after 7 days live, a vehicle's make, model, year and kind stay (Trade Me's rule for a car)
  await c.query(`update lots set published_at = now() - interval '8 days' where id = ${KE}`);
  r = await edit({ make: 'Mazda', model: '3' }, 8000); ok("editing: after 7 days live, a vehicle's make and model stay", r.error?.includes('edit_vehicle'), r.error);
  r = await edit({ year: 2013 }, 8000); ok('editing: and its year', r.error?.includes('edit_vehicle'), r.error);
  r = await edit({ kind: 'sedan' }, 8000); ok('editing: and its kind', r.error?.includes('edit_vehicle'), r.error);
  r = await edit({ take: 'A tidy Corolla, one owner, serviced every year. New tyres.' }, 8000); ok('editing: its other details still change', r.rows?.[0]?.x?.ok === true, JSON.stringify(r.rows || r.error));
  Object.assign(CUR, { take: 'A tidy Corolla, one owner, serviced every year. New tyres.' });
  // once there's a bid, the details stay as bidders saw them
  r = await as('T2', `select place_bid(${KE}, 3000)`); ok('editing: a member bids', !r.error, r.error);
  r = await edit({ odometer: 153000 }, 8000); ok('editing: once there is a bid, the details stay as bidders saw them', r.error?.includes('edit_bids'), r.error);
  r = await edit({}, 9000); ok('editing: and the reserve only comes down, the existing way', r.error?.includes('edit_bids'), r.error);
  await as('service', `update lots set odometer = 153000 where id = ${KE}`);
  r = await as('service', `select title, body, kind from notifications where user_id = '${U.T2}' and link = '/lot/${KE}#changes' order by created_at desc limit 1`);
  const EC = r.rows?.[0] || {};
  ok('corrections: a bidder is told the listing changed, and that they can withdraw their bid until it closes',
    EC.kind === 'account' && EC.title === 'A listing you bid on has changed: 2012 Toyota Corolla Ascent, one owner'
      && /Odometer: 152,500 km → 153,000 km\. It closes .* \(Sydney time\)\. If this changes your mind, you can withdraw your bid on the listing until it closes\.$/.test(EC.body || ''), JSON.stringify(EC));
  await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${KE}`);
  r = await edit({}, 8000); ok('editing: not once it has closed', r.error?.includes('edit_closed'), r.error);
  await c.query(`delete from watchlist where lot_id = ${KE}`); await c.query(`update lots set status = 'cancelled' where id = ${KE}`);

  // ---------- watchlist reminders: 1, 12 or 24 hours before it closes, and the member's own choice (migration 54) ----------
  const KW = await mkt(U.T1, { title: 'Alloy bull bar, new', start: 500 }); await as('T1', `select pay_listing_from_balance(${KW}, '{"package":"basic"}')`); await live(KW);
  const KW2 = await mkt(U.T1, { title: 'Rooftop tent, used twice', start: 300 }); await as('T1', `select pay_listing_from_balance(${KW2}, '{"package":"basic"}')`); await live(KW2);
  r = await as('T2', `select remind_default from profiles where id = '${U.T2}'`); ok('reminders: members start on an hour before it closes', r.rows?.[0]?.remind_default === 1, JSON.stringify(r.rows || r.error));
  r = await as('T2', `insert into watchlist (user_id, lot_id) values ('${U.T2}', ${KW}) returning remind, remind_hours`);
  ok('reminders: a new watch takes their choice', r.rows?.[0]?.remind === true && r.rows[0].remind_hours === 1, JSON.stringify(r.rows || r.error));
  r = await as('T2', `update profiles set remind_default = 24 where id = '${U.T2}'`); ok('reminders: members choose their own ("Always use this")', !r.error, r.error);
  r = await as('T2', `update profiles set remind_default = 6 where id = '${U.T2}'`); ok('reminders: 1, 12 or 24 hours only', !!r.error, r.error);
  r = await as('T2', `insert into watchlist (user_id, lot_id) values ('${U.T2}', ${KW2}) returning remind, remind_hours`);
  ok('reminders: the next watch takes 24 hours', r.rows?.[0]?.remind === true && r.rows[0].remind_hours === 24, JSON.stringify(r.rows || r.error));
  await as('T3', `update profiles set remind_default = null where id = '${U.T3}'`);
  r = await as('T3', `insert into watchlist (user_id, lot_id) values ('${U.T3}', ${KW}) returning remind`); ok('reminders: or none at all', r.rows?.[0]?.remind === false, JSON.stringify(r.rows || r.error));
  r = await as('T3', `insert into watchlist (user_id, lot_id, remind, remind_hours) values ('${U.T3}', ${KW2}, true, 12) returning remind, remind_hours`);
  ok('reminders: a watch that says keeps what it says', r.rows?.[0]?.remind === true && r.rows[0].remind_hours === 12, JSON.stringify(r.rows || r.error));
  r = await as('T3', `update watchlist set remind_hours = 6 where lot_id = ${KW2}`); ok('reminders: a watch is 1, 12 or 24 hours too', !!r.error, r.error);
  r = await as('T2', `select my_lot_state(${KW2}) s`); ok('reminders: the listing knows the member\'s reminder', r.rows?.[0]?.s?.remind_hours === 24 && r.rows[0].s.favourite_seller === false, JSON.stringify(r.rows || r.error));
  const endingFor = async (who, lot) => (await c.query(`select title, body, link from notifications where user_id = $1 and kind = 'ending' and link = $2 order by created_at`, [U[who], `/lot/${lot}`])).rows;
  await c.query(`update lots set ends_at = now() + interval '20 hours' where id = ${KW2}`);
  await as('service', `select queue_ending_reminders(100)`);
  let e2 = await endingFor('T2', KW2), e3 = await endingFor('T3', KW2);
  ok('reminders: 24 hours before', e2.length === 1 && e2[0].title === 'Closing within 24 hours: Rooftop tent, used twice' && /^It closes .+\. Starting price \$300\.$/.test(e2[0].body), JSON.stringify(e2));
  ok('reminders: not yet for the 12-hour reminder', e3.length === 0, JSON.stringify(e3));
  await c.query(`update lots set ends_at = now() + interval '10 hours' where id = ${KW2}`);
  await as('service', `select queue_ending_reminders(100)`);
  e2 = await endingFor('T2', KW2); e3 = await endingFor('T3', KW2);
  ok('reminders: 12 hours before, and the 24-hour one only once', e3.length === 1 && e3[0].title === 'Closing within 12 hours: Rooftop tent, used twice' && e2.length === 1, JSON.stringify([e2, e3]));
  await c.query(`update lots set ends_at = now() + interval '30 minutes' where id in (${KW}, ${KW2})`);
  await as('service', `select queue_ending_reminders(100)`);
  e2 = await endingFor('T2', KW2); e3 = await endingFor('T3', KW2);
  ok('reminders: and again in the last hour', e2.length === 2 && e2[1].title === 'Closing within the hour: Rooftop tent, used twice' && e3.length === 2, JSON.stringify([e2, e3]));
  ok('reminders: the hour-before one names the price, not a "vehicle"', /Starting price \$300\./.test(e2[1].body) && !/vehicle/i.test(e2[1].body), e2[1]?.body);
  const k2 = await endingFor('T2', KW), k3 = await endingFor('T3', KW);
  ok('reminders: nothing for a watch with no reminder', k2.length === 1 && k2[0].title === 'Closing within the hour: Alloy bull bar, new' && k3.length === 0, JSON.stringify([k2, k3]));
  await as('service', `select queue_ending_reminders(100)`);
  ok('reminders: each one once', (await endingFor('T2', KW2)).length === 2 && (await endingFor('T2', KW)).length === 1);

  // ---------- favourite sellers: save a seller, hear when they list (migration 54) ----------
  r = await as('T1', `select set_member_name('tia_trades') n`); ok('favourites: the seller has a member name', r.rows?.[0]?.n === 'tia_trades', JSON.stringify(r.rows || r.error));
  r = await as('T3', `select favourite_seller(' TIA_Trades ', true) x`); ok('favourites: saved by their member name, whatever the case', r.rows?.[0]?.x?.name === 'tia_trades' && r.rows[0].x.on === true, JSON.stringify(r.rows || r.error));
  r = await as('T1', `select favourite_seller('tia_trades', true)`); ok('favourites: not yourself', r.error?.includes('own_account'), r.error);
  r = await as('T3', `select favourite_seller('nobody_here', true)`); ok('favourites: only members who exist', r.error?.includes('no_such_member'), r.error);
  r = await as('anon', `select favourite_seller('tia_trades', true)`); ok('favourites: signed-in members only', !!r.error, r.error);
  r = await as('T3', `select favourite_seller_state('tia_trades') s`); ok('favourites: the button knows', r.rows?.[0]?.s?.on === true && r.rows[0].s.self === false, JSON.stringify(r.rows || r.error));
  r = await as('T1', `select favourite_seller_state('tia_trades') s`); ok("favourites: and that it's the seller's own page", r.rows?.[0]?.s?.self === true, JSON.stringify(r.rows || r.error));
  r = await as('T3', `select my_favourite_sellers() f`); const FS = r.rows?.[0]?.f || [];
  ok('favourites: the list has their name, feedback and what they have live', FS.length === 1 && FS[0].name === 'tia_trades' && FS[0].live >= 2 && FS[0].summary && !('seller_id' in FS[0]), JSON.stringify(FS));
  r = await as('T2', `select count(*)::int n from favourite_sellers`); ok("favourites: nobody sees another member's list", r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
  r = await as('T2', `insert into favourite_sellers (user_id, seller_id) values ('${U.T2}', '${U.T1}')`); ok('favourites: written only through favourite_seller()', !!r.error, r.error);
  const favFor = async () => (await c.query(`select title, body, link from notifications where user_id = $1 and kind = 'favourites' order by created_at`, [U.T3])).rows;
  const KF = await mkt(U.T1, { title: 'Snatch strap kit', start: 40 }); await as('T1', `select pay_listing_from_balance(${KF}, '{"package":"basic"}')`); await live(KF);
  let FN = await favFor();
  ok('favourites: a new listing tells the members who saved the seller', FN.length === 1 && FN[0].title === 'tia_trades listed something new' && FN[0].link === `/lot/${KF}` && /^Snatch strap kit\. Starting price \$40\.$/.test(FN[0].body), JSON.stringify(FN));
  ok('favourites: the seller is never told who', (await c.query(`select count(*)::int n from notifications where user_id = $1 and kind = 'favourites'`, [U.T1])).rows[0].n === 0);
  const KF2 = await mkt(U.T1, { title: 'Recovery boards, pair', start: 60 }); await as('T1', `select pay_listing_from_balance(${KF2}, '{"package":"basic"}')`); await live(KF2);
  FN = await favFor(); ok('favourites: at most one alert a day per seller', FN.length === 1, JSON.stringify(FN));
  r = await as('T3', `select my_lot_state(${KF2}) s`); ok('favourites: the listing knows the seller is saved', r.rows?.[0]?.s?.favourite_seller === true, JSON.stringify(r.rows || r.error));
  await c.query(`insert into favourite_seller_alerts (user_id, seller_id, day) values ('${U.T3}', '${U.T1}', current_date - 5)`);
  r = await as('service', `select prune_favourite_alerts(100) n`); ok("favourites: the clock clears old once-a-day marks, not today's", r.rows?.[0]?.n === 1 && (await c.query(`select count(*)::int n from favourite_seller_alerts where user_id = $1`, [U.T3])).rows[0].n === 1, JSON.stringify(r.rows || r.error));
  r = await as('T3', `select prune_favourite_alerts(100)`); ok('favourites: only the server clears them', !!r.error, r.error);
  r = await as('T3', `select favourite_seller('tia_trades', false) x`); ok('favourites: and forgotten', r.rows?.[0]?.x?.on === false, JSON.stringify(r.rows || r.error));
  r = await as('T3', `select my_favourite_sellers() f`); ok('favourites: gone from the list', (r.rows?.[0]?.f || []).length === 0, JSON.stringify(r.rows || r.error));

  // ---------- email and push only, the way Trade Me sends alerts (Rory, 12 December 2026; migration 55) ----------
  await c.query(`update profiles set mobile = '+61400000099', mobile_verified = true,
    notify = coalesce(notify, '{}'::jsonb) || '{"ending":{"sms":true,"email":true},"account":{"sms":true,"email":true}}'::jsonb where id = $1`, [U.T2]);
  r = await as('service', `select queue_notice_many(array['${U.T2}'::uuid], 'ending', 'Closing within the hour: Text check', 'It closes soon.', '/lot/1', 'sms-check-ending')`);
  ok('alerts: queued', !r.error, r.error);
  await as('service', `select queue_notice_many(array['${U.T2}'::uuid], 'account', 'Your balance is topped up', 'Text check.', '/account/balance', 'sms-check-account')`);
  let sx = (await c.query(`select channel, kind from outbox where dedupe_key like 'sms-check-%' order by kind, channel`)).rows;
  ok('alerts: members hear by email (and push), never a text, even after choosing texts', sx.length === 2 && sx.every((x) => x.channel === 'email'), JSON.stringify(sx));
  sx = (await c.query(`select channels from notifications where user_id = $1 and body = 'Text check.'`, [U.T2])).rows;
  ok("alerts: and the notification doesn't say it went by text", sx.length === 1 && !sx[0].channels.includes('sms') && sx[0].channels.includes('email'), JSON.stringify(sx));
  r = await c.query(`insert into outbox (channel, to_addr, kind, title, dedupe_key) values ('sms', '+61400000098', 'health', 'Site health: the clock has stopped', 'sms-check-health') returning id`);
  ok('alerts: an urgent Site health alert still texts the admins', r.rows.length === 1, JSON.stringify(r.rows));
  r = await as('anon', `select member_sms_off('ending')`); ok('alerts: the rule is the server\'s', !!r.error, r.error);
  {
    // a new member's watchlist reminders come by email (migration 59): never a text, so without the app there'd be none
    const fresh = '00000000-0000-4000-8000-0000000000e5';
    await c.query(`insert into auth.users (id, email) values ($1, 'fresh.reminders@x.au') on conflict do nothing`, [fresh]);
    const n = (await c.query(`select notify from profiles where id = $1`, [fresh])).rows[0]?.notify;
    ok('alerts: a new member gets watchlist reminders by email', n?.ending?.email === true && n?.outbid?.email === true, JSON.stringify(n));
  }

  // ---------- asking-price listings, the Trade Me Motors way (migration 64): phone and email, sold off the site ----------
  {
    // the seller is T3 (T1 has listed its three vehicles for the year), the buyer T2
    r = await as('T3', `select topup_start(100, 'card') t`); await as('service', `select record_topup(${r.rows?.[0]?.t?.id}, 'pi_t3_ask')`);
    const KA = await mkt(U.T3, { title: '2015 Mazda 3 Maxx', cat: 'cars', kind: 'hatch', vt: 'car', start: 1, rego: 'unregistered', year: 2015 });
    r = await as('service', `update lots set method = 'classified', asking_price = 12500, near_offer = true, buy_now_price = 15000, run_days = 7, end_hour = 19
      where id = ${KA} returning start_price::numeric s, buy_now_price, run_days, end_hour, has_reserve`);
    const A0 = r.rows?.[0] || {};
    ok('asking price: search reads the asking price (the starting price mirrors it), and an auction\'s choices go',
      Number(A0.s) === 12500 && A0.buy_now_price === null && A0.run_days === null && A0.end_hour === null && A0.has_reserve === false, JSON.stringify(r.rows || r.error));
    r = await as('T3', `select listing_quote(${KA}, '{"package":"basic"}') b, listing_quote(${KA}, '{"package":"standard"}') s, listing_quote(${KA}, '{"package":"premium"}') p`);
    const AQ = r.rows?.[0] || {};
    ok('asking price: priced by its asking price, $10 less than an auction in its band ($29, $59 or $99 from $5,000 to $19,999)',
      AQ.b?.band === 5 && Number(AQ.b.price) === 29 && Number(AQ.s?.price) === 59 && Number(AQ.p?.price) === 99, JSON.stringify(AQ));
    r = await as('anon', `select listing_price('{"package":"basic"}', 4)::numeric a, listing_price('{"package":"basic"}', 6)::numeric b, listing_price('{"package":"premium","extras":[]}', 6)::numeric c,
      listing_price('{"package":"basic","extras":["highlight"]}', 4)::numeric d`);
    const AP = r.rows?.[0] || {};
    ok('asking price: $9 under $5,000 and $39 from $20,000 on Basic, $139 on Premium; the extras cost what they do on an auction',
      Number(AP.a) === 9 && Number(AP.b) === 39 && Number(AP.c) === 139 && Number(AP.d) === 18, JSON.stringify(AP));
    r = await as('T3', `select pay_listing_from_balance(${KA}, '{"package":"basic"}') q`);
    ok('asking price: paid from the balance', !r.error && Number(r.rows?.[0]?.q?.paid) === 29, JSON.stringify(r.rows || r.error));
    r = await live(KA); ok('asking price: it goes live', r.rows?.[0]?.status === 'live', r.error);
    // Listing type and Sort, the way Trade Me's Refine has them (migration 68)
    r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ how: 'classified' })]);
    const CLS = (r.rows || []).map((x) => Number(x.id));
    r = await as('anon', `select id from search_lots($1::jsonb, 100, 0)`, [JSON.stringify({ how: 'auction' })]);
    const AUC = (r.rows || []).map((x) => Number(x.id));
    ok('listing type: classifieds find the asking price, auctions leave it out', CLS.includes(KA) && !AUC.includes(KA) && AUC.length > 0, JSON.stringify({ CLS, auctions: AUC.length, e: r.error }));
    for (const sort of ['buynow', 'buynow_desc', 'year_asc', 'km_desc']) {
      r = await as('anon', `select id from search_lots($1::jsonb, 5, 0)`, [JSON.stringify({ sort })]);
      ok(`sort: ${sort} runs`, !r.error && (r.rows || []).length > 0, r.error);
    }
    r = await as('anon', `select year from search_lots($1::jsonb, 30, 0)`, [JSON.stringify({ sort: 'year_asc' })]);
    const YS = (r.rows || []).map((x) => x.year).filter((y) => y != null);
    ok('sort: oldest vehicles first', YS.length > 1 && YS.every((y, i) => i === 0 || YS[i - 1] <= y), JSON.stringify(YS));
    r = await as('anon', `select buy_now_price::numeric b from search_lots($1::jsonb, 30, 0)`, [JSON.stringify({ sort: 'buynow_desc' })]);
    const BN = (r.rows || []).map((x) => x.b);
    const BNN = BN.filter((b) => b != null).map(Number);
    const FIRST_NONE = BN.findIndex((b) => b == null);
    ok('sort: highest Buy Now first, those without one last', BNN.length > 0 && BNN.every((b, i) => i === 0 || BNN[i - 1] >= b)
      && (FIRST_NONE === -1 || BN.slice(FIRST_NONE).every((b) => b == null)), JSON.stringify(BN));
    // The search engine's feed (migration 69): each listing that changes is queued once, its document holds only what
    // search reads, and the engine's answer is read back through the database's own rules
    await c.query(`delete from search_queue`);
    await c.query(`update lots set title = title where id = ${KA}`);
    await c.query(`update lots set title = title where id = ${KA}`);
    r = await c.query(`select lot_id from search_queue`);
    ok('search engine: a listing that changes is queued, once however often it changes', r.rows.length === 1 && Number(r.rows[0].lot_id) === KA, JSON.stringify(r.rows));
    r = await as('service', `select id, doc from search_docs(array[${KA}, 10999, 987654321]::bigint[]) order by id`);
    const SD = Object.fromEntries((r.rows || []).map((x) => [Number(x.id), x.doc]));
    const KD = SD[KA] || {};
    ok('search engine: a live listing\'s document is what search reads (its price, its words, how it\'s sold)',
      KD.status === 'live' && KD.method === 'classified' && Number(KD.price_live) === 12500 && /mazda/.test(KD.search || '') && KD.make_lc === String(KD.make).toLowerCase() && typeof KD.ends_at === 'string',
      JSON.stringify(r.rows || r.error));
    ok('search engine: nothing private goes to the engine (no seller, no reserve, no contact details)',
      !Object.keys(KD).some((k) => /seller_id|reserve_price|phone|email|address|vin|plate/.test(k)), JSON.stringify(Object.keys(KD)));
    ok('search engine: a draft or a listing that isn\'t there has no document (the engine drops it)', SD[10999] === null && SD[987654321] === null, JSON.stringify(SD));
    r = await as('anon', `select search_queue_take(5)`); ok('search engine: the public can\'t take from the queue', !!r.error, JSON.stringify(r));
    r = await as('anon', `select * from search_docs(array[${KA}]::bigint[])`); ok('search engine: the public can\'t read the documents', !!r.error, JSON.stringify(r));
    r = await as('anon', `select * from search_queue`); ok('search engine: the public can\'t read the queue', !!r.error || r.rows?.length === 0, JSON.stringify(r));
    r = await as('service', `select search_queue_take(10) t`);
    ok('search engine: the indexer takes what\'s queued, and it\'s gone from the queue', (r.rows?.[0]?.t || []).map(Number).includes(KA), JSON.stringify(r.rows || r.error));
    r = await as('service', `select search_queue_put(array[${KA}, ${KA}]::bigint[]) n, (search_queue_state()->>'waiting')::int w`);
    ok('search engine: what the engine didn\'t take goes back, once', Number(r.rows?.[0]?.n) === 1, JSON.stringify(r.rows || r.error));
    r = await as('service', `select search_queue_all() n`);
    const QALL = Number(r.rows?.[0]?.n);
    r = await c.query(`select count(*)::int n from lots where status in ('live', 'offers', 'sold', 'passed', 'referred')`);
    ok('search engine: a new index starts with every listing a search can show', QALL === r.rows[0].n - 1, JSON.stringify({ QALL, all: r.rows[0].n }));
    r = await as('service', `select search_queue_clear() n, (search_queue_state()->>'waiting')::int w`);
    ok('search engine: with no engine the queue is only emptied', Number(r.rows?.[0]?.n) === QALL + 1, JSON.stringify(r.rows || r.error));
    r = await as('anon', `select id from search_lots_by_ids($1::jsonb, $2::bigint[])`, [JSON.stringify({ how: 'classified' }), [10999, KA, AUC[0]]]);
    ok('search engine: the engine\'s listings are read back by the database\'s rules (a draft and an auction drop out)',
      JSON.stringify((r.rows || []).map((x) => Number(x.id))) === JSON.stringify([KA]), JSON.stringify(r.rows || r.error));
    r = await as('anon', `select id from search_lots_by_ids('{}'::jsonb, $1::bigint[])`, [[AUC[1], AUC[0]]]);
    ok('search engine: in the engine\'s order', JSON.stringify((r.rows || []).map((x) => Number(x.id))) === JSON.stringify([AUC[1], AUC[0]]), JSON.stringify(r.rows || r.error));
    r = await as('anon', `select ends_at - published_at d, method, asking_price::numeric a, near_offer, show_phone from lots where id = ${KA}`);
    ok('asking price: it runs 90 days, on show to everyone', r.rows?.[0]?.d?.days === 90 && r.rows[0].method === 'classified' && Number(r.rows[0].a) === 12500 && r.rows[0].near_offer === true && r.rows[0].show_phone === true,
      JSON.stringify(r.rows || r.error));
    r = await as('service', `select title, body, kind from notifications where user_id = '${U.T3}' and link = '/sell/dashboard' and title = 'Your 2015 Mazda 3 Maxx is live'`);
    ok('asking price: the seller hears it\'s live, in the marketplace\'s words',
      r.rows?.length === 1 && /^It's listed at \$12,500 or near offer until \w+ \d+ \w+, \d+:\d\d [ap]m \(Sydney time\)\. Buyers can ring you, or email you through Tyrebiter: their messages come to your email, and you reply to them direct\. Once it's sold, take it down from My listings\.$/.test(r.rows[0].body),
      JSON.stringify(r.rows || r.error));
    // nothing is bought here
    r = await c.query(`insert into max_bids (lot_id, bidder_id, max_amount) values (${KA}, '${U.T2}', 13000)`).catch((e) => ({ error: e.message }));
    ok('asking price: nobody bids', r.error?.includes('classified_listing'), r.error);
    r = await c.query(`insert into bids (lot_id, bidder_id, amount) values (${KA}, '${U.T2}', 12500)`).catch((e) => ({ error: e.message }));
    ok('asking price: or buys it on the site', r.error?.includes('classified_listing'), r.error);
    r = await c.query(`insert into offers (lot_id, user_id, amount) values (${KA}, '${U.T2}', 11000)`).catch((e) => ({ error: e.message }));
    ok('asking price: or makes an offer on the site', r.error?.includes('classified_listing'), r.error);
    r = await as('service', `update lots set method = 'auction' where id = ${KA}`); ok('asking price: once listed, it stays an asking price', r.error?.includes('method_locked'), r.error);
    // the seller's number: signed-in members only, if they chose to show it
    r = await as('anon', `select lot_phone(${KA})`); ok('phone: never to anyone signed out', !!r.error, r.error);
    r = await as('T2', `select lot_phone(${KA}) p`); ok('phone: a signed-in member sees the seller\'s verified mobile', r.rows?.[0]?.p?.phone === '0477000013', JSON.stringify(r.rows || r.error));
    r = await as('anon', `select to_jsonb(l) ? 'phone' p, to_jsonb(l)::text like '%0477000013%' n from lots l where id = ${KA}`);
    ok('phone: it is never in the listing itself', r.rows?.[0]?.p === false && r.rows[0].n === false, JSON.stringify(r.rows || r.error));
    const KB = await mkt(U.T3, { title: 'Snorkel kit', start: 200 });
    r = await as('T3', `select pay_listing_from_balance(${KB}, '{"package":"basic"}')`); await live(KB);
    r = await as('T2', `select lot_phone(${KB})`); ok("phone: an auction's seller isn't rung (questions go on the listing)", r.error?.includes('phone_hidden'), r.error);
    await c.query(`update lots set show_phone = false where id = ${KA}`);
    r = await as('T2', `select lot_phone(${KA})`); ok('phone: hidden when the seller chose email only', r.error?.includes('phone_hidden'), r.error);
    await c.query(`update lots set show_phone = true where id = ${KA}`);
    let lim = null;
    for (let i = 0; i < 31 && !lim; i++) { r = await as('T1', `select lot_phone(${KA})`); if (r.error) lim = r.error; }
    ok('phone: 30 an hour for each member', lim?.includes('phone_limit'), lim);
    // "Email the seller"
    r = await as('anon', `select send_enquiry(${KA}, 'Is it still for sale?')`); ok('email: never anyone signed out', !!r.error, r.error);
    r = await as('T2', `select send_enquiry(${KA}, 'For sale?')`); ok('email: a little more than that', r.error?.includes('enquiry_short'), r.error);
    r = await as('T3', `select send_enquiry(${KA}, 'Testing my own listing here')`); ok('email: not your own listing', r.error?.includes('enquiry_own'), r.error);
    r = await as('T2', `select send_enquiry(${KB}, 'Is the snorkel still for sale?')`); ok('email: an auction\'s questions go on the listing', r.error?.includes('enquiry_closed'), r.error);
    r = await as('T2', `select send_enquiry(${KA}, E'Is it still for sale?\\r\\n\\n\\n\\nCould I see it on Saturday morning?') x`);
    ok('email: a member emails the seller', r.rows?.[0]?.x?.ok === true, JSON.stringify(r.rows || r.error));
    r = await as('service', `select n.kind, n.title, n.body, o.to_addr, o.meta from notifications n join outbox o on o.user_id = n.user_id and o.channel = 'email' and o.title = n.title
      where n.user_id = '${U.T3}' and n.title = 'Message about your 2015 Mazda 3 Maxx' order by n.created_at desc limit 1`);
    const EQ = r.rows?.[0] || {};
    ok('email: the seller gets the message, the member\'s name and email, and replies to them direct',
      EQ.kind === 'seller' && EQ.to_addr === 'tess@x.au' && EQ.meta?.reply_to === 'tom@x.au'
        && EQ.body === "Tom sent you a message about your 2015 Mazda 3 Maxx (listing " + KA + "):\n\nIs it still for sale?\n\nCould I see it on Saturday morning?\n\nReply to this email to answer: it goes straight to tom@x.au, and Tyrebiter doesn't see it. Meet somewhere safe to show it, and hand it over only once the money is in your account.",
      JSON.stringify(EQ));
    r = await as('T2', `select count(*)::int n from lot_enquiries`); ok('email: nobody reads who emailed whom', r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
    await as('T2', `select send_enquiry(${KA}, 'One more question about the tyres.')`); await as('T2', `select send_enquiry(${KA}, 'And one about the service books.')`);
    r = await as('T2', `select send_enquiry(${KA}, 'And another thing about the keys.')`); ok('email: three a day to each seller', r.error?.includes('enquiry_limit'), r.error);
    // watching it (emailing the seller put it on the watchlist, migration 79): no reminders before it runs out, and a lower asking price is news
    r = await as('T2', `insert into watchlist (user_id, lot_id, remind, remind_hours) values ('${U.T2}', ${KA}, true, 24)
      on conflict (user_id, lot_id) do update set remind = true, remind_hours = 24 returning remind`);
    ok('watching: an asking price never reminds before it runs out', r.rows?.[0]?.remind === false, JSON.stringify(r.rows || r.error));
    const AROW = { category: 'cars', kind: 'hatch', title: '2015 Mazda 3 Maxx', take: 'Tidy Mazda with books.', make: 'Toyota', model: 'HiLux', year: 2015, registration: 'unregistered',
      state: 'NSW', suburb: 'Penrith', postcode: '2750', start_price: 12500, asking_price: 11000, near_offer: false, show_phone: true, buy_now_price: null, run_days: null, end_hour: null,
      pickup: 'allowed', shipping: [], ship_arrange: false, pay_methods: ['bank'], pay_note: null };
    const aedit = (o = {}, pay = null) => as('service', `select seller_edit_listing(${KA}, '${U.T3}', '${JSON.stringify({ ...AROW, ...o })}'::jsonb, null, ${pay ?? 'null'}) x`);
    r = await aedit(); ok('asking price: the seller changes it while it\'s listed', r.rows?.[0]?.x?.ok === true && Number(r.rows[0].x.paid) === 0, JSON.stringify(r.rows || r.error));
    r = await as('service', `select title, body from notifications where user_id = '${U.T2}' and kind = 'price_drop' order by created_at desc limit 1`);
    ok('asking price: everyone watching hears the price dropped', r.rows?.[0]?.title === 'Price drop: 2015 Mazda 3 Maxx' && r.rows[0].body === 'The asking price is down to $11,000, from $12,500.', JSON.stringify(r.rows || r.error));
    r = await as('anon', `select asking_price::numeric a, start_price::numeric s, near_offer from lots where id = ${KA}`);
    ok('asking price: the new price shows (and search reads it)', Number(r.rows?.[0]?.a) === 11000 && Number(r.rows[0].s) === 11000 && r.rows[0].near_offer === false, JSON.stringify(r.rows || r.error));
    r = await aedit({ asking_price: 21000 }); ok('asking price: a higher band costs the difference ($39 less the $29 paid)', r.error?.includes('edit_fee:10'), r.error);
    r = await aedit({ method: 'auction' }); ok('asking price: how it\'s sold stays', r.error?.includes('edit_method'), r.error);
    r = await aedit({ asking_price: 0 }); ok('asking price: at least $1', r.error?.includes('invalid_amount'), r.error);
    r = await as('anon', `select lot_price_line('classified', 9500, true, 0, 0, 9500) a, lot_price_line('auction', null, false, 2, 650, 300) b, lot_price_line('auction', null, false, 0, 0, 300) c`);
    ok('words: a listing\'s price in a line', r.rows?.[0]?.a === 'Asking price $9,500 or near offer.' && r.rows[0].b === 'Current bid $650.' && r.rows[0].c === 'Starting price $300.', JSON.stringify(r.rows || r.error));
    // the team's dashboard: "closing with no bids" is an auction's
    await c.query(`update lots set ends_at = now() + interval '2 hours' where id in (${KA}, ${KB})`);
    r = await as('service', `select market_ops_facts() f`); const OE = (r.rows?.[0]?.f?.ending || []).map((x) => Number(x.id));
    ok('ops: an asking price never "closes with no bids"', OE.includes(KB) && !OE.includes(KA), JSON.stringify(OE));
    // the end of its time: the seller hears how to renew it, nobody hears it "didn't sell"
    await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${KA}`);
    await as('service', `select close_due_lots(500)`);
    await as('service', `select queue_status_notices(500)`);
    r = await as('service', `select status, notified_status from lots where id = ${KA}`);
    ok('ended: it closes when its time is up', r.rows?.[0]?.status === 'passed' && r.rows[0].notified_status === 'passed', JSON.stringify(r.rows || r.error));
    r = await as('service', `select title, body from notifications where user_id = '${U.T3}' and (title like '%Mazda%' and title not like 'Message%' and title not like 'Your 2015%is live') order by created_at`);
    ok('ended: the seller hears how to renew it, and nothing about bids',
      r.rows?.length === 1 && r.rows[0].title === 'Your listing has ended: 2015 Mazda 3 Maxx'
        && r.rows[0].body === "It's run its time. If it's still for sale, renew it from My listings within 45 days: it's free on Basic, and runs another 30 days. If it's sold, there's nothing more to do.",
      JSON.stringify(r.rows || r.error));
    // renewed free on Basic for 30 days, within 45 days of ending (Trade Me's renewal)
    r = await as('T3', `select seller_relist(${KA}) id`); const KR = Number(r.rows?.[0]?.id);
    ok('renewal: the seller renews it', KR > KA, JSON.stringify(r.rows || r.error));
    r = await as('service', `select package, method, asking_price::numeric a, withdrawn_at, (select jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'plan', plan)) from listing_fees where lot_id = ${KR}) f from lots where id = ${KR}`);
    const RN = r.rows?.[0] || {};
    ok('renewal: free on Basic (a $29 credit in its band), still an asking price',
      RN.package === 'basic' && RN.method === 'classified' && Number(RN.a) === 11000 && RN.f?.length === 1 && RN.f[0].kind === 'credit' && Number(RN.f[0].amount) === 29
        && RN.f[0].plan?.renewal === true && RN.f[0].plan?.band === 5, JSON.stringify(RN));
    r = await as('T3', `select listing_quote(${KR}, '{"package":"standard"}') q`); ok('renewal: Standard for the difference ($59 less $29)', Number(r.rows?.[0]?.q?.due) === 30, JSON.stringify(r.rows || r.error));
    r = await as('T3', `select pay_listing_from_balance(${KR}, '{"package":"basic"}') q`); ok('renewal: nothing to pay on Basic', !r.error && Number(r.rows?.[0]?.q?.due) === 0, JSON.stringify(r.rows || r.error));
    r = await live(KR); ok('renewal: it goes live', r.rows?.[0]?.status === 'live', r.error);
    r = await as('anon', `select (ends_at - published_at) d from lots where id = ${KR}`); ok('renewal: for 30 days', r.rows?.[0]?.d?.days === 30, JSON.stringify(r.rows || r.error));
    // the seller takes it down once it's sold
    r = await as('T2', `select seller_end_listing(${KR}, 'sold')`); ok("ending: not someone else's", r.error?.includes('not_found'), r.error);
    await c.query(`update lots set bid_count = 1 where id = ${KB}`);
    r = await as('T3', `select seller_end_listing(${KB}, 'not_selling')`); ok('ending: an auction with a bid stays up until bidding closes', r.error?.includes('end_bids'), r.error);
    await c.query(`update lots set bid_count = 0 where id = ${KB}`);
    r = await as('T3', `select seller_end_listing(${KB}, 'not_selling') x`); ok('ending: before its first bid, its seller takes an auction down', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
    r = await as('service', `select l.status, p.withdrawn_reason from lots l join lot_private p on p.lot_id = l.id where l.id = ${KB}`);
    ok('ending: no longer for sale', r.rows?.[0]?.status === 'cancelled' && r.rows[0].withdrawn_reason === 'No longer for sale', JSON.stringify(r.rows || r.error));
    r = await as('T3', `select seller_lot_ended(${KB}) e`); ok('ending: My listings says the seller took it down', r.rows?.[0]?.e === 'taken', JSON.stringify(r.rows || r.error));
    r = await as('T2', `select seller_lot_ended(${KB}) e`); ok('ending: and only to its seller', r.rows?.[0]?.e === null, JSON.stringify(r.rows || r.error));
    r = await as('T3', `select seller_end_listing(${KR}, 'gone')`); ok('ending: sold, or no longer for sale', r.error?.includes('end_reason'), r.error);
    r = await as('T3', `select seller_end_listing(${KR}, 'sold') x`); ok('ending: the seller marks it sold', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
    r = await as('service', `select l.status, l.withdrawn_at is not null w, p.withdrawn_reason, p.withdrawn_by from lots l join lot_private p on p.lot_id = l.id where l.id = ${KR}`);
    ok('ending: it comes down, marked sold by the seller', r.rows?.[0]?.status === 'cancelled' && r.rows[0].w === true && r.rows[0].withdrawn_reason === 'Sold' && r.rows[0].withdrawn_by === U.T3, JSON.stringify(r.rows || r.error));
    r = await as('T2', `select lot_phone(${KR})`); ok('ending: its number goes with it', r.error?.includes('phone_hidden'), r.error);
    r = await as('T3', `select seller_lot_ended(${KR}) e`); ok('ending: My listings says the seller sold it', r.rows?.[0]?.e === 'sold', JSON.stringify(r.rows || r.error));
    r = await as('T3', `select seller_end_listing(${KR}, 'sold')`); ok("ending: once only", r.error?.includes('end_closed'), r.error);
    // parts are auctions, as Trade Me's general items are
    const KP = await mkt(U.T3, { title: 'Roof racks, pair', start: 1 });
    await c.query(`update lots set method = 'classified', asking_price = 150 where id = ${KP}`);
    await as('T3', `select pay_listing_from_balance(${KP}, '{"package":"basic"}')`);
    r = await live(KP); ok('parts: sold by auction or Buy Now, not with an asking price', r.error?.includes('parts and accessories are sold by auction'), r.error);
    await c.query(`delete from watchlist where lot_id in (${KA}, ${KB}, ${KR})`); await c.query(`update lots set status = 'cancelled' where id in (${KB}, ${KP})`);
  }

  // ---------- the staff's listing tools (migration 58): find, take down, correct on the seller's word, refund a fee to the balance ----------
  {
    const KS = await mkt(U.T1, { title: '2015 Mazda BT-50 XTR', cat: 'cars', kind: 'ute', vt: 'ute', start: 15000, reserve: 20000, rego: 'unregistered', year: 2015 });
    await c.query(`update lots set model = 'BT-50', odometer = 180000, take = 'Dual cab, towbar, serviced on time. Some scratches on the tray.' where id = ${KS}`);
    r = await as('T1', `select topup_start(100, 'card') t`); await as('service', `select record_topup(${r.rows?.[0]?.t?.id}, 'pi_t1staff')`);
    r = await as('T1', `select pay_listing_from_balance(${KS}, '{"package":"basic"}') q`); ok('staff tools: a listing paid for from the balance', !r.error, r.error);
    r = await live(KS); ok('staff tools: it is live', r.rows?.[0]?.status === 'live', r.error);
    await c.query(`insert into watchlist (user_id, lot_id) values ('${U.T3}', ${KS}) on conflict do nothing`);
    r = await as('T2', `select place_bid(${KS}, 15000)`); ok('staff tools: a member bids', !r.error, r.error);

    // finding it, and what staff see
    for (const who of ['T1', 'ADM_PW', 'anon']) {
      r = await as(who, `select admin_listings('${KS}', '')`); ok(`staff tools: only an admin with two-step finds listings (${who})`, !!r.error, r.error);
    }
    const found = async (q, status = '') => ((await as('ADM', `select admin_listings($1, $2) x`, [q, status])).rows?.[0]?.x?.rows || []).map((x) => x.id);
    ok('staff tools: found by its number, with or without #', (await found(String(KS))).includes(KS) && (await found(`#${KS}`)).includes(KS) && (await found(` #${KS} `)).length === 1, String(await found(`#${KS}`)));
    ok("staff tools: found by the title's words, or the seller's email", (await found('bt-50 xtr')).includes(KS) && (await found('tia@x.au')).includes(KS), String(await found('tia@x.au')));
    ok("staff tools: found by the seller's member name, where % and _ are only themselves", (await found('tia_trades')).includes(KS) && !(await found('t_a@x.au')).includes(KS)
      && !(await found('%')).includes(KS), String(await found('t_a@x.au')));
    ok('staff tools: by status', (await found('', 'live')).includes(KS) && !(await found('', 'sold')).includes(KS), '');
    r = await as('ADM', `select admin_listings('${KS}', '') x`); const LR = r.rows?.[0]?.x?.rows?.[0] || {};
    ok('staff tools: each row has the seller and its open reports', LR.seller_email === 'tia@x.au' && LR.bid_count === 1 && LR.reports_open === 0 && LR.status === 'live', JSON.stringify(LR));
    r = await as('ADM', `select admin_listing(${KS}) x`); const LD = r.rows?.[0]?.x || {};
    ok('staff tools: one listing: its reserve, seller, fees (from the balance), bidder and watchers (a bid watches it too)',
      LD.lot?.id === KS && Number(LD.private?.reserve_price) === 20000 && LD.seller?.email === 'tia@x.au' && LD.fees?.length === 1 && LD.fees[0].paid_by === 'balance'
        && LD.bidders?.length === 1 && LD.bidders[0].first_name === 'Tom' && LD.bidders[0].leading === true && LD.watchers === 2 && LD.lot.search === undefined, JSON.stringify(LD).slice(0, 600));
    r = await as('ADM', `select admin_listing(987654321) x`); ok('staff tools: no such listing is null', r.rows?.[0]?.x === null, JSON.stringify(r.rows || r.error));
    r = await as('T1', `select admin_listing(${KS})`); ok("staff tools: the seller can't read the staff's view", r.error?.includes('not_admin'), r.error);

    // correcting it on the seller's word, once there's a bid
    r = await as('T1', `select admin_correct_listing(${KS}, '{"odometer": 182000}', 'Seller rang about the odometer')`); ok('staff tools: only staff correct a listing', r.error?.includes('not_admin'), r.error);
    r = await as('ADM', `select admin_correct_listing(${KS}, '{"odometer": 182000}', 'ok')`); ok('staff tools: a correction says what the seller asked', r.error?.includes('reason_needed'), r.error);
    r = await as('ADM', `select admin_correct_listing(${KS}, '{"odometer": 182000, "status": "sold", "start_price": 1, "category": "trucks", "state": "QLD", "seller_id": "${U.T2}"}', 'Seller rang: the odometer reads 182,000 km') x`);
    ok('staff tools: corrected', r.rows?.[0]?.x?.ok === true, JSON.stringify(r.rows || r.error));
    r = await as('service', `select odometer, status, start_price::int sp, category, state, seller_id from lots where id = ${KS}`);
    ok('staff tools: only its details change: never its status, prices, category, state or seller', r.rows?.[0]?.odometer === 182000 && r.rows[0].status === 'live' && r.rows[0].sp === 15000
      && r.rows[0].category === 'cars' && r.rows[0].state === 'NSW' && r.rows[0].seller_id === U.T1, JSON.stringify(r.rows));
    r = await as('anon', `select field, before, after from lot_corrections where lot_id = ${KS}`);
    ok('staff tools: the change is shown on the listing', JSON.stringify((r.rows || []).map((x) => [x.field, x.before, x.after])) === JSON.stringify([['odometer', '180,000 km', '182,000 km']]), JSON.stringify(r.rows || r.error));
    r = await as('service', `select title, body from notifications where user_id = '${U.T2}' and link = '/lot/${KS}#changes' order by created_at desc limit 1`);
    ok('staff tools: and its bidder is told, in the marketplace\'s words', r.rows?.[0]?.title === 'A listing you bid on has changed: 2015 Mazda BT-50 XTR' && /Odometer: 180,000 km → 182,000 km/.test(r.rows[0].body), JSON.stringify(r.rows));
    r = await as('ADM', `select admin_correct_listing(10432, '{"odometer": 1}', 'Not a marketplace listing')`); ok("staff tools: the agent model's listings are corrected in its editor", r.error?.includes('not_market'), r.error);

    // removing a bidder: a listing, not a vehicle
    r = await as('ADM', `select admin_remove_bidder(${KS}, '${U.T2}', 'Bidding for the seller')`); ok('staff tools: a bidder removed', !r.error, r.error);
    r = await as('service', `select body from notifications where user_id = '${U.T2}' and title = 'Your bids on the 2015 Mazda BT-50 XTR were cancelled'`);
    ok('staff tools: the bidder is told it was this listing, and why', r.rows?.[0]?.body === "We've cancelled your bids on this listing. Reason: Bidding for the seller", JSON.stringify(r.rows));
    r = await as('ADM', `select admin_listing(${KS}) x`);
    ok('staff tools: the removal is on the staff view', r.rows?.[0]?.x?.bidders?.length === 0 && r.rows[0].x.removed?.[0]?.reason === 'Bidding for the seller' && r.rows[0].x.removed[0].first_name === 'Tom', JSON.stringify(r.rows?.[0]?.x?.removed));
    r = await as('T2', `select place_bid(${KS}, 15500)`); ok('staff tools: a member bids again', !r.error, r.error);

    // taking it down
    r = await as('T1', `select admin_withdraw_listing(${KS}, 'Breaks the rules')`); ok('staff tools: only staff take a listing down', r.error?.includes('not_admin'), r.error);
    r = await as('ADM', `select admin_withdraw_listing(${KS}, 'no')`); ok('staff tools: taking one down says why', r.error?.includes('reason_needed'), r.error);
    r = await as('ADM', `select admin_withdraw_listing(${KS}, 'The seller sold it elsewhere and asked us to take it down') x`);
    ok('staff tools: taken down, with its one bidder', r.rows?.[0]?.x?.status === 'cancelled' && r.rows[0].x.was === 'live' && r.rows[0].x.bidders === 1, JSON.stringify(r.rows || r.error));
    r = await as('anon', `select status, withdrawn_at is not null w from lots where id = ${KS}`); ok('staff tools: the listing says it was taken down', r.rows?.[0]?.status === 'cancelled' && r.rows[0].w === true, JSON.stringify(r.rows || r.error));
    r = await as('service', `select withdrawn_by, withdrawn_reason from lot_private where lot_id = ${KS}`);
    ok('staff tools: who took it down and why are kept privately', r.rows?.[0]?.withdrawn_by === U.ADM && r.rows[0].withdrawn_reason === 'The seller sold it elsewhere and asked us to take it down', JSON.stringify(r.rows));
    r = await as('anon', `select withdrawn_reason from lot_private where lot_id = ${KS}`); ok('staff tools: not publicly', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
    r = await as('service', `select title, body, link from notifications where user_id = '${U.T1}' and title like 'We''ve taken down your listing%'`);
    ok('staff tools: the seller is told why, and that the bidders were told', r.rows?.[0]?.title === "We've taken down your listing: 2015 Mazda BT-50 XTR"
      && r.rows[0].body === `We've taken down your listing #${KS}. Why: The seller sold it elsewhere and asked us to take it down. Its bids are cancelled and the bidders have been told. If you have a question about it, contact us.`
      && r.rows[0].link === '/sell/dashboard', JSON.stringify(r.rows));
    r = await as('service', `select body from notifications where user_id = '${U.T2}' and title = 'A listing you bid on was taken down: 2015 Mazda BT-50 XTR'`);
    ok('staff tools: the bidder hears nothing was sold (not why)', r.rows?.[0]?.body === "We've taken this listing down, so your bid is cancelled and nothing was sold.", JSON.stringify(r.rows));
    r = await as('service', `select count(*)::int n from notifications where user_id = '${U.T3}' and title like 'A listing you bid on was taken down%'`); ok('staff tools: a watcher who never bid isn\'t sent it', r.rows?.[0]?.n === 0, JSON.stringify(r.rows));
    r = await as('T2', `select place_bid(${KS}, 16000)`); ok('staff tools: nobody can bid on it', !!r.error, r.error);
    r = await as('ADM', `select admin_withdraw_listing(${KS}, 'Again, by mistake')`); ok('staff tools: once', r.error?.includes('listing_withdrawn'), r.error);
    const KSold = await mkt(U.T1, { title: 'Tow bar, used' }); await c.query(`update lots set status = 'sold' where id = ${KSold}`);
    r = await as('ADM', `select admin_withdraw_listing(${KSold}, 'Trying to take a sold one down')`); ok("staff tools: a sold listing isn't taken down", r.error?.includes('listing_sold'), r.error);
    r = await as('ADM', `select admin_correct_listing(${KS}, '{"odometer": 183000}', 'Too late to correct this one')`); ok('staff tools: a closed listing isn\'t corrected', r.error?.includes('correct_closed'), r.error);

    // the fee back on the balance (the terms: "When we refund a fee, it goes back on your balance")
    r = await as('service', `select balance_of('${U.T1}')::numeric b, (select sum(amount) from listing_fees where lot_id = ${KS} and status = 'paid')::numeric f`); const B0 = r.rows?.[0] || {};
    r = await as('T1', `select admin_refund_listing_fee(${KS}, 'Our mistake')`); ok('staff tools: only staff refund a fee', r.error?.includes('not_admin'), r.error);
    r = await as('ADM', `select admin_refund_listing_fee(${KS}, 'We took it down by mistake')::numeric a`);
    ok('staff tools: the fee is refunded', Number(r.rows?.[0]?.a) === Number(B0.f) && Number(B0.f) > 0, JSON.stringify([r.rows || r.error, B0]));
    r = await as('service', `select balance_of('${U.T1}')::numeric b, (select status from listing_fees where lot_id = ${KS}) s,
      (select jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'note', note)) from balance_entries where lot_id = ${KS} and kind = 'refund') e`);
    ok('staff tools: back on the balance, once', Number(r.rows?.[0]?.b) === Number(B0.b) + Number(B0.f) && r.rows[0].s === 'refunded' && r.rows[0].e?.length === 1
      && r.rows[0].e[0].note === 'Listing fee refunded: 2015 Mazda BT-50 XTR', JSON.stringify([r.rows, B0]));
    r = await as('service', `select body from notifications where user_id = '${U.T1}' and title = 'We''ve refunded your listing fee' order by created_at desc limit 1`);
    ok('staff tools: and the seller is told where it went', r.rows?.[0]?.body === `We've put $${Number(B0.f).toFixed(2)} back on your Tyrebiter balance for listing #${KS} (2015 Mazda BT-50 XTR). Why: We took it down by mistake.`, JSON.stringify(r.rows));
    r = await as('ADM', `select admin_refund_listing_fee(${KS}, 'We took it down by mistake')`); ok('staff tools: a fee is refunded once', r.error?.includes('nothing_to_refund'), r.error);

    // the admin home, the spreadsheets and the sitemap
    r = await as('ADM', `select admin_today() t`); const AT = r.rows?.[0]?.t || {};
    ok("staff tools: the admin home's numbers", ['live', 'closing', 'listed', 'joined', 'topups', 'withdrawals', 'sales_problems', 'reports', 'feedback', 'licences', 'messages', 'leads'].every((k) => typeof AT[k] === 'number')
      && AT.live >= 1 && AT.listed >= 1 && Array.isArray(AT.sales), JSON.stringify(AT));
    r = await as('T1', `select admin_today()`); ok('staff tools: for staff only', r.error?.includes('not_admin'), r.error);
    r = await as('T1', `select my_listings_report() x`); const MR = r.rows?.[0]?.x || {};
    const mrRow = (MR.rows || []).find((x) => x[0] === String(KS)) || [];
    ok("staff tools: a seller's own report, in the marketplace's words", MR.name === 'tyrebiter-my-listings.csv' && MR.head?.[0] === 'Listing' && MR.head.length === 13
      && mrRow[1] === '2015 Mazda BT-50 XTR' && mrRow[2] === 'Taken down' && mrRow[3] === '1' && mrRow[4] === '15000' && mrRow[8] === 'Sydney' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(mrRow[7])
      && mrRow[10] === String(Number(B0.f)) && mrRow[11] === String(Number(B0.f)) && mrRow[12] === null && (MR.rows || []).every((x) => x.length === 13), JSON.stringify([MR.head, mrRow]));
    r = await as('T2', `select my_listings_report() x`); ok("staff tools: nobody else's listings", !(r.rows?.[0]?.x?.rows || []).some((x) => x[0] === String(KS)), JSON.stringify(r.rows?.[0]?.x?.rows?.length));
    r = await as('anon', `select my_listings_report()`); ok('staff tools: signed in only', !!r.error, r.error);
    r = await as('ADM', `select admin_leads_csv(null) x`); const LC = r.rows?.[0]?.x || {};
    ok('staff tools: the leads spreadsheet', /^tyrebiter-leads-\d{4}-\d{2}-\d{2}\.csv$/.test(LC.name || '') && LC.head?.length === 14 && Array.isArray(LC.rows), JSON.stringify(LC).slice(0, 300));
    r = await as('T1', `select admin_leads_csv(null)`); ok('staff tools: staff only', r.error?.includes('not_admin'), r.error);
    r = await as('anon', `select sitemap_rows(548) x`); const SM = r.rows?.[0]?.x || {};
    ok('sitemap: open listings, not taken-down ones or drafts, and live stores', SM.listings?.some((x) => x.id === KW && x.status === 'live' && x.category === 'car-parts')
      && !SM.listings.some((x) => x.id === KS) && SM.listings.every((x) => ['live', 'offers', 'referred', 'sold'].includes(x.status)) && Array.isArray(SM.stores), JSON.stringify(SM).slice(0, 300));
    r = await as('service', `select sitemap_rows(548) x`); ok('sitemap: the same for the server', JSON.stringify(r.rows?.[0]?.x) === JSON.stringify(SM), '');
    const SMK = SM.listings?.find((x) => x.id === KW) || {};
    ok('sitemap: each listing has its make and model for the make pages, and its sale price', SMK.make === 'Toyota' && SMK.model === 'HiLux' && 'sold_price' in SMK, JSON.stringify(SMK));
  }

  // ---------- deleting an account in the marketplace (migration 60): nothing in progress, and the balance paid back first ----------
  {
    Object.assign(U, { X1: 'c8c8c8c8-0000-4000-8000-0000000000c8', X2: 'd9d9d9d9-0000-4000-8000-0000000000d9' });
    await c.query(`insert into auth.users (id, email) values ('${U.X1}', 'xena@x.au'), ('${U.X2}', 'xavier@x.au')`);
    for (const [k, first, mob] of [['X1', 'Xena', '0477000021'], ['X2', 'Xavier', '0477000022']]) {
      await c.query(`update profiles set details_done=true, first_name=$2, last_name='Seller', mobile=$3, mobile_verified=true, terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id=$1`, [U[k], first, mob]);
    }
    const blockers = async (u) => (await as('service', `select account_deletion_blockers('${u}') b`)).rows?.[0]?.b || [];
    const topUp = async (who, amount, pi) => { const t = await as(who, `select topup_start(${amount}, 'card') t`); await as('service', `select record_topup(${t.rows?.[0]?.t?.id}, '${pi}')`); };
    ok('delete (marketplace): a new member has nothing in the way', (await blockers(U.X1)).length === 0, JSON.stringify(await blockers(U.X1)));

    // the balance is paid back first
    await topUp('X1', 10, 'pi_x1a');
    let b = await blockers(U.X1);
    ok("delete (marketplace): not with money on the balance: cash it out, or under the minimum we pay it back", b.length === 1
      && b[0] === "You have $10 on your balance. Cash it out first, or if it's less than $10, ask us and we'll pay it back.", JSON.stringify(b));

    // selling: a draft doesn't stop it, an open listing does, and so does a sale the seller hasn't confirmed
    const KX = await mkt(U.X1, { title: 'Alloy roof racks', buyNow: 450 });
    await c.query(`insert into seller_bank (seller_id, account_name, bsb, account_number) values ('${U.X1}', 'Xena Seller', '062000', '12345678')`);
    ok('delete (marketplace): a draft listing is no reason to wait', (await blockers(U.X1)).length === 1, JSON.stringify(await blockers(U.X1)));
    r = await as('X1', `select pay_listing_from_balance(${KX}, '{"package":"basic"}') q`); r = await live(KX);
    ok('delete (marketplace): (a listing goes live)', r.rows?.[0]?.status === 'live', r.error);
    b = await blockers(U.X1); ok("delete (marketplace): not with a listing that's still open", b.includes("You have a listing that's still open."), JSON.stringify(b));
    await topUp('X2', 10, 'pi_x2a');
    r = await as('X2', `select place_bid(${KX}, 300)`); ok('delete (marketplace): (a member bids)', !r.error, r.error);
    b = await blockers(U.X2); ok('delete (marketplace): not with a bid on an open listing (it can be withdrawn)', b.includes('You have bids on listings that are still open. Withdraw them, or wait until they close.'), JSON.stringify(b));
    r = await as('X2', `select buy_now(${KX}) x`); ok('delete (marketplace): (then buys it now)', !r.error, r.error);
    r = await as('service', `select id, pay_method, status from invoices where lot_id = ${KX}`); const IX = r.rows?.[0] || {};
    ok('delete (marketplace): (a sale paid straight to the seller)', IX.pay_method === 'direct', JSON.stringify(r.rows || r.error));
    await c.query(`update invoices set status = 'deposit_paid' where id = '${IX.id}'`);   // as the server does once it's announced
    b = await blockers(U.X2); ok("delete (marketplace): the buyer waits until the seller confirms the payment", b.includes("You've bought something and the seller hasn't confirmed your payment yet.")
      && !b.some((x) => /bids on listings/.test(x)), JSON.stringify(b));
    b = await blockers(U.X1); ok("delete (marketplace): and the seller until they confirm it, with the success fee owed on the balance",
      b.includes("You've sold something and haven't confirmed the buyer's payment yet (or told us the sale fell through).") && b.some((x) => /^You owe \$34\.55 in fees\. Top up your balance to clear it first\.$/.test(x))
      && !b.some((x) => /still open/.test(x)), JSON.stringify(b));
    r = await as('X2', `select buyer_says_paid('${IX.id}') x`); r = await as('X1', `select seller_confirm_paid('${IX.id}') x`);
    ok('delete (marketplace): (the seller confirms the money arrived)', r.rows?.[0]?.x === true, JSON.stringify(r.rows || r.error));
    b = await blockers(U.X2); ok('delete (marketplace): a finished purchase is no reason to wait (it is never "collected")', b.length === 1 && /^You have \$10 on your balance/.test(b[0]), JSON.stringify(b));

    // a store still being paid for
    await c.query(`insert into stores (owner_id, slug, name, status, paid_until) values ('${U.X1}', 'xenas-racks', 'Xena''s Racks', 'active', now() + interval '20 days')`);
    await c.query(`insert into store_private (store_id, stripe_subscription) select id, 'sub_xena' from stores where owner_id = '${U.X1}'`);
    b = await blockers(U.X1); ok('delete (marketplace): not with a store still being paid for', b.includes('Your store is still open. Stop it first, on Your store.'), JSON.stringify(b));
    await c.query(`update store_private set cancel_at = now() + interval '20 days' where stripe_subscription = 'sub_xena'`);
    b = await blockers(U.X1); ok('delete (marketplace): a store stopped at the end of its month is fine', !b.some((x) => /store/.test(x)), JSON.stringify(b));

    // clearing the balance: top up what's owed, cash out the rest
    await topUp('X1', 50, 'pi_x1b');
    b = await blockers(U.X1); ok('delete (marketplace): what is left after the fee shows to the cent', b.length === 1 && b[0].startsWith('You have $15.45 on your balance.'), JSON.stringify(b));
    r = await as('X1', `select request_withdrawal(15.45, 'Xena Seller', '062000', '12345678') w`); const WX = r.rows?.[0]?.w || {};
    b = await blockers(U.X1); ok('delete (marketplace): not while a cash-out is on its way', b.length === 1 && b[0] === 'Your cash-out is still on its way.', JSON.stringify(b));
    r = await as('ADM', `select admin_withdrawal(${WX.id}, 'paid', 'NAB 777')`);
    const KD = await mkt(U.X1, { title: 'Spare wheel carrier' });
    await c.query(`insert into favourite_sellers (user_id, seller_id) values ('${U.X2}', '${U.X1}'), ('${U.X1}', '${U.T1}')`);
    ok('delete (marketplace): cashed out, nothing in the way', (await blockers(U.X1)).length === 0, JSON.stringify(await blockers(U.X1)));
    r = await as('service', `select delete_account('${U.X1}') r`); ok('delete (marketplace): deleted', r.rows?.[0]?.r?.ok === true, JSON.stringify(r.rows || r.error));
    r = await as('service', `select (select status from lots where id = ${KD}) draft, (select seller_address from lot_private where lot_id = ${KD}) addr, (select status from lots where id = ${KX}) sold,
      (select count(*)::int from favourite_sellers where user_id = '${U.X1}' or seller_id = '${U.X1}') favs, (select count(*)::int from seller_bank where seller_id = '${U.X1}') bank,
      (select store_live(s) from stores s where owner_id = '${U.X1}') store, (select count(*)::int from invoices where lot_id = ${KX}) inv, balance_of('${U.X1}')::numeric bal`);
    const DX = r.rows?.[0] || {};
    ok("delete (marketplace): an unfinished listing goes with its address, saved sellers both ways, the store comes down and the account buyers paid into goes; the sale's record stays",
      DX.draft === 'cancelled' && DX.addr === null && DX.sold === 'sold' && DX.favs === 0 && DX.bank === 0 && DX.store === false && DX.inv === 1 && Number(DX.bal) === 0, JSON.stringify(DX));

    // the agent model keeps its own list
    await c.query(`update settings set value = value || '{"model": "agent"}' where key = 'selling'`);
    b = await blockers(U.X2); ok("delete: the agent model's list is unchanged (its purchases wait to be collected)", b.includes("You have a purchase that isn't fully paid for and collected yet."), JSON.stringify(b));
    await c.query(`update settings set value = value || '{"model": "platform"}' where key = 'selling'`);
  }
}

// ---------- the money ledger (migration 71): every dollar posted twice, each member's ledger their balance, Xero's journals ----------
{
  // everything every block above did with money (top-ups, withdrawals, listing fees and refunds, stores, success fees,
  // corrections), posted as it happened
  let r = await as('service', `select ledger_check() c`); let CK = r.rows?.[0]?.c || {};
  ok('ledger: everything the tests above did adds up: every journal balanced, every money row posted, each member\'s ledger their balance',
    Number(CK.journals) > 20 && Number(CK.total) === 0 && Number(CK.unbalanced) === 0 && Number(CK.unposted) === 0 && Number(CK.members_off) === 0 && Number(CK.held) !== 0, JSON.stringify(CK));
  r = await as('service', `select count(*)::int n from ledger_journals j where j.source = 'store_payment'`);
  ok('ledger: store payments are posted', r.rows?.[0]?.n > 0, JSON.stringify(r.rows));

  Object.assign(U, { L1: 'b6b6b6b6-0000-4000-8000-0000000000b6', L2: 'b7b7b7b7-0000-4000-8000-0000000000b7' });
  await c.query(`insert into auth.users (id, email) values ('${U.L1}', 'lena@x.au'), ('${U.L2}', 'leo@x.au')`);
  for (const [k, first, mob] of [['L1', 'Lena', '0477000031'], ['L2', 'Leo', '0477000032']]) {
    await c.query(`update profiles set details_done=true, first_name=$2, last_name='Ledger', mobile=$3, mobile_verified=true, terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id=$1`, [U[k], first, mob]);
  }
  // a journal's lines: account → amount (Members' balances with whose it is)
  const lines = async (source, ref, event) => {
    const q = await as('service', `select coalesce(jsonb_object_agg(l.account || coalesce(':' || l.member, ''), l.amount), '{}') l, min(j.day)::text d, min(j.memo) memo
      from ledger_journals j join ledger_lines l on l.journal_id = j.id where j.source = $1 and j.ref = $2 and j.event = $3`, [source, String(ref), event]);
    const o = q.rows?.[0] || {};
    return { ...Object.fromEntries(Object.entries(o.l || {}).map(([k, v]) => [k.replace(/:.*/, (m) => m === `:${U.L1}` ? ':L1' : m === `:${U.L2}` ? ':L2' : ':?'), Number(v)])), _day: o.d, _memo: o.memo };
  };
  const same = (a, b) => JSON.stringify(Object.keys(b).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]))
    && Object.keys(a).filter((k) => !k.startsWith('_')).length === Object.keys(b).length;

  // a card top-up: the payment waits in Stripe, the balance goes up, the fee and its GST are ours
  r = await as('L1', `select topup_start(50, 'card') t`); const TC = r.rows?.[0]?.t || {};
  await as('service', `select record_topup(${TC.id}, 'pi_ledger_1')`);
  let J = await lines('topup', TC.id, 'paid');
  ok('ledger: a $50 card top-up: $51.25 in at Stripe, $50 on her balance, the $1.25 fee $1.14 and GST $0.11',
    same(J, { '1110': 51.25, '2110:L1': -50, '4140': -1.14, '2200': -0.11 }) && /^Top-up TU\d{7} \(card\)$/.test(J._memo || ''), JSON.stringify(J));
  // a bank top-up matched by our team, short of what it should have been: the fee comes off what arrived
  r = await as('L1', `select topup_start(20, 'bank') t`); const TB = r.rows?.[0]?.t || {};
  await as('ADM', `select admin_record_topup('${TB.reference}', 15, 'CBA 777')`);
  J = await lines('topup', TB.id, 'paid');
  ok('ledger: a bank top-up of $15 that arrived: in as a bank transfer, $14 on her balance, the $1 fee $0.91 and GST $0.09',
    same(J, { '1120': 15, '2110:L1': -14, '4140': -0.91, '2200': -0.09 }), JSON.stringify(J));
  r = await as('service', `select ledger_topup(t) id from balance_topups t where id = ${TC.id}`);
  ok('ledger: posting the same top-up again does nothing', r.rows?.[0]?.id === null, JSON.stringify(r.rows || r.error));

  // listing fees: from the balance, by card, and refunded to the balance
  const lot = async (title) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method, seller_id, registration, year)
      values (${id}, 'draft', '${title}', 'cars', 'ute', 'ute', 'Toyota', 'HiLux', 'NSW', 'Penrith', '2750', 20000, now() + interval '30 days', 'auction', '${U.L1}', 'unregistered', 2018)`);
    await c.query(`insert into lot_private (lot_id, reserve_price, seller_address) values (${id}, 25000, 'Sample address, Penrith NSW 2750')`);
    return id;
  };
  const LA = await lot('2018 Toyota HiLux SR'), LB = await lot('2019 Toyota HiLux SR5');
  r = await as('L1', `select pay_listing_from_balance(${LA}, '{"package":"basic"}') q`);
  r = await as('service', `select id, amount::numeric a, gst::numeric g from listing_fees where lot_id = ${LA} and kind = 'fee'`); const FA = r.rows?.[0] || {};
  J = await lines('listing_fee', FA.id, 'paid');
  ok('ledger: a listing fee from the balance: off her balance, the fee and its GST (the tax invoice\'s) ours',
    Number(FA.a) > 0 && same(J, { '2110:L1': Number(FA.a), '4110': -(Number(FA.a) - Number(FA.g)), '2200': -Number(FA.g) }) && /from the balance/.test(J._memo || ''), JSON.stringify([FA, J]));
  r = await as('service', `select record_listing_fee(${LB}, '${U.L1}', 49, 'pi_ledger_fee') id`); const FB = Number(r.rows?.[0]?.id);
  J = await lines('listing_fee', FB, 'paid');
  ok('ledger: a $49 listing fee by card: in at Stripe, $44.55 and GST $4.45', same(J, { '1110': 49, '4110': -44.55, '2200': -4.45 }), JSON.stringify(J));
  r = await as('ADM', `select admin_refund_listing_fee(${LB}, 'We could not check the papers')::numeric a`);
  J = await lines('listing_fee', FB, 'refunded');
  ok('ledger: refunded to her balance: the fee and its GST given back', Number(r.rows?.[0]?.a) === 49 && same(J, { '4110': 44.55, '2200': 4.45, '2110:L1': -49 }), JSON.stringify([r.rows || r.error, J]));

  // a correction by our team
  r = await as('ADM', `select admin_balance_adjust('${U.L1}', 5, 'Sorry for the wait') id`); const ADJ = r.rows?.[0]?.id;
  J = await lines('balance_entry', ADJ, 'posted');
  ok('ledger: a $5 credit from our team is a balance adjustment', same(J, { '6110': 5, '2110:L1': -5 }) && J._memo === 'Balance adjustment: Sorry for the wait', JSON.stringify(J));

  // withdrawals: asked for, then paid or cancelled
  r = await as('L1', `select request_withdrawal(20, 'Lena Ledger', '062000', '12345678') w`); const W1 = r.rows?.[0]?.w || {};
  J = await lines('withdrawal', W1.id, 'requested');
  ok('ledger: asking to withdraw $20 moves it off her balance to withdrawals to pay', same(J, { '2110:L1': 20, '2120': -20 }), JSON.stringify(J));
  await as('ADM', `select admin_withdrawal(${W1.id}, 'paid', 'NAB 4321')`);
  J = await lines('withdrawal', W1.id, 'paid');
  ok('ledger: paid: $15.90 out of the bank, the $4.10 fee $3.73 and GST $0.37 ours', same(J, { '2120': 20, '1120': -15.9, '4150': -3.73, '2200': -0.37 }) && J._memo === 'Withdrawal paid (NAB 4321)', JSON.stringify(J));
  r = await as('L1', `select request_withdrawal(10, 'Lena Ledger', '062000', '12345678') w`); const W2 = r.rows?.[0]?.w || {};
  await as('L1', `select cancel_withdrawal(${W2.id})`);
  J = await lines('withdrawal', W2.id, 'cancelled');
  ok('ledger: a cancelled withdrawal goes back on her balance, no fee', same(J, { '2120': 10, '2110:L1': -10 }), JSON.stringify(J));

  // a success fee and giving it back, and a store's payment, as the blocks above posted them
  r = await as('service', `select e.id, e.amount::numeric a, (select r.id from balance_entries r where r.invoice_id = e.invoice_id and r.kind = 'refund') back
    from balance_entries e where e.kind = 'success_fee' and e.amount = -44.55 order by e.id limit 1`); const SF = r.rows?.[0] || {};
  const sfl = async (id) => (await as('service', `select jsonb_object_agg(l.account, l.amount) l from ledger_journals j join ledger_lines l on l.journal_id = j.id
    where j.source = 'balance_entry' and j.ref = $1`, [String(id)])).rows?.[0]?.l || {};
  let SL = await sfl(SF.id);
  ok('ledger: a $44.55 success fee: off the seller\'s balance, $40.50 and GST $4.05', Number(SL['2110']) === 44.55 && Number(SL['4130']) === -40.5 && Number(SL['2200']) === -4.05, JSON.stringify([SF, SL]));
  SL = await sfl(SF.back);
  ok('ledger: given back when the sale fell through', !!SF.back && Number(SL['2110']) === -44.55 && Number(SL['4130']) === 40.5 && Number(SL['2200']) === 4.05, JSON.stringify([SF, SL]));
  r = await as('service', `select p.amount::numeric a, p.gst::numeric g, jsonb_object_agg(l.account, l.amount) l, min(j.member::text) m, (select owner_id::text from stores where id = p.store_id) o
    from store_payments p join ledger_journals j on j.source = 'store_payment' and j.ref = p.id::text and j.event = 'paid' join ledger_lines l on l.journal_id = j.id
    group by p.id order by p.id limit 1`); const SP = r.rows?.[0] || {};
  ok("ledger: a store's payment: in at Stripe, the store fee and its GST", Number(SP.l?.['1110']) === Number(SP.a) && Number(SP.l?.['4120']) === -(Number(SP.a) - Number(SP.g))
    && Number(SP.l?.['2200']) === -Number(SP.g) && SP.m === SP.o, JSON.stringify(SP));

  // it can't be read by members, changed or deleted, and a journal has to add up
  r = await as('L1', `select count(*) from ledger_lines`); ok('ledger: members can\'t read it', !!r.error, JSON.stringify(r));
  r = await as('L1', `select ledger_check()`); ok('ledger: members can\'t run the check', !!r.error, r.error);
  r = await as('service', `update ledger_lines set amount = amount * 2 where account = '4110'`); ok('ledger: a posting is never changed', r.error?.includes('The ledger is never changed'), r.error);
  r = await as('service', `delete from ledger_journals where source = 'topup'`); ok('ledger: or deleted', !!r.error, r.error);
  try { await c.query(`truncate ledger_lines, ledger_journals`); ok('ledger: or emptied', false); } catch (e) { ok('ledger: or emptied', /The ledger is never changed/.test(e.message), e.message); }
  try { await c.query(`select ledger_post('topup', 'x1', 'paid', now(), null, null, 'one-sided', jsonb_build_array(ledger_line('1110', 10)))`); ok('ledger: a journal that doesn\'t add up is refused', false); }
  catch (e) { ok('ledger: a journal that doesn\'t add up is refused', /The ledger didn't add up: topup x1 paid is out by 10/.test(e.message), e.message); }
  try {
    await c.query('begin');
    const j = (await c.query(`insert into ledger_journals (at, day, source, ref, event, memo) values (now(), current_date, 'topup', 'x2', 'paid', 'by hand') returning id`)).rows[0].id;
    await c.query(`insert into ledger_lines (journal_id, account, amount) values (${j}, '1110', 10)`);
    await c.query('commit');
    ok('ledger: lines written by hand that don\'t add up are refused when the transaction ends', false);
  } catch (e) { await c.query('rollback').catch(() => {}); ok('ledger: lines written by hand that don\'t add up are refused when the transaction ends', /The ledger didn't add up: journal \d+/.test(e.message), e.message); }

  // a row the triggers missed is found by the check and posted by the backfill, once
  await c.query(`alter table balance_topups disable trigger zz_ledger`);
  r = await as('L2', `select topup_start(10, 'card') t`); const TM = r.rows?.[0]?.t || {};
  await as('service', `select record_topup(${TM.id}, 'pi_ledger_missed')`);
  await c.query(`alter table balance_topups enable trigger zz_ledger`);
  r = await as('service', `select ledger_check() c`); CK = r.rows?.[0]?.c || {};
  ok('ledger: the check finds a top-up that wasn\'t posted, and his balance out', Number(CK.unposted) === 1 && Number(CK.members_off) === 1 && Number(CK.members_gap) === 10, JSON.stringify(CK));
  r = await as('service', `select ledger_backfill() n`); ok('ledger: the backfill posts it', r.rows?.[0]?.n === 1, JSON.stringify(r.rows || r.error));
  r = await as('service', `select ledger_backfill() n`); ok('ledger: and posts nothing twice', r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select ledger_check_mark() c`); CK = r.rows?.[0]?.c || {};
  const MK = (await as('service', `select value from health_marks where key = 'ledger'`)).rows?.[0]?.value;
  ok('ledger: everything adds up again, and Site health keeps the check', Number(CK.unposted) === 0 && Number(CK.members_off) === 0 && Number(CK.unbalanced) === 0 && Number(CK.total) === 0
    && JSON.stringify(MK) === JSON.stringify(CK), JSON.stringify([CK, MK]));

  // staff: the month, the file for Xero, and each account's Xero code
  r = await as('L1', `select ledger_month(null)`); ok('ledger: only staff see the books', r.error?.includes('not_admin'), r.error);
  r = await as('ADM_PW', `select ledger_month(null)`); ok('ledger: staff who passed two-step sign-in', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select ledger_month(null) m, (select coalesce(sum(amount), 0) from balance_entries)::numeric held`); const MO = r.rows?.[0]?.m || {};
  const acct = (code) => (MO.accounts || []).find((a) => a.code === code) || {};
  const cents = (n) => Math.round(Number(n) * 100);
  ok("ledger: this month: every account, Members' balances owing exactly what members hold, and the latest check",
    MO.accounts?.length === 17 && cents(acct('2110').closing) === -cents(r.rows[0].held) && MO.journals > 0 && MO.xero_lines > 0 && MO.check?.value?.unposted === 0
    && cents(acct('2110').opening) + cents(acct('2110').debit) - cents(acct('2110').credit) === cents(acct('2110').closing), JSON.stringify(MO).slice(0, 600));
  ok('ledger: the accounts add up to nothing at the end of the month', (MO.accounts || []).reduce((s, a) => s + cents(a.closing), 0) === 0, JSON.stringify(MO.accounts));
  r = await as('ADM', `select ledger_month('2020-01') m`); ok('ledger: a month before anything happened is empty', r.rows?.[0]?.m?.journals === 0 && r.rows[0].m.ended === true && r.rows[0].m.accounts.every((a) => Number(a.closing) === 0), JSON.stringify(r.rows?.[0]?.m).slice(0, 300));
  const today = (await c.query(`select (now() at time zone 'Australia/Brisbane')::date::text d`)).rows[0].d;
  r = await as('ADM', `select ledger_xero('${today}'::date - 30, '${today}'::date) x`); const X = r.rows?.[0]?.x || {};
  ok("ledger: the file for Xero has Xero's manual journal columns", JSON.stringify(X.head) === JSON.stringify(['*Narration', '*Date', 'Description', '*AccountCode', '*TaxRate', '*Amount', 'TrackingName1', 'TrackingOption1', 'TrackingName2', 'TrackingOption2'])
    && /^tyrebiter-xero-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/.test(X.name || ''), JSON.stringify(X.head));
  const xdays = {};
  for (const row of X.rows || []) (xdays[row[1]] ||= []).push(row);
  ok('ledger: a journal a day, each with its date as Xero reads it, our fees marked GST on Income without their GST, and no GST line (Xero works it out)',
    Object.keys(xdays).length > 0 && Object.entries(xdays).every(([d, rows]) => /^\d{2}\/\d{2}\/\d{4}$/.test(d) && rows.every((x) => x[0] === rows[0][0] && /^Tyrebiter marketplace, \d{1,2} [A-Z][a-z]+ \d{4}$/.test(x[0])))
    && (X.rows || []).every((x) => x[3] !== '820' && x[3] !== '2200' && (x[4] === 'GST on Income') === ['4110', '4120', '4130', '4140', '4150'].includes(x[3]) && /^-?\d+\.\d{2}$/.test(x[5])),
    JSON.stringify((X.rows || []).slice(0, 12)));
  ok("ledger: each day balances once Xero adds the GST it works out (rounded line by line), the cents to rounding",
    Object.values(xdays).every((rows) => rows.reduce((s, x) => s + cents(x[5]) + (x[4] === 'GST on Income' ? Math.sign(cents(x[5])) * Math.round(Math.abs(cents(x[5])) / 10) : 0), 0) === 0), JSON.stringify(xdays).slice(0, 800));
  r = await as('ADM', `select ledger_xero('${today}'::date - 31, '${today}'::date)`); ok('ledger: up to 31 days at a time', r.error?.includes('ledger_range'), r.error);
  r = await as('ADM', `select ledger_xero('${today}'::date, '${today}'::date - 1)`); ok('ledger: from a day to a later one', r.error?.includes('ledger_range'), r.error);
  r = await as('L1', `select ledger_xero('${today}'::date, '${today}'::date)`); ok('ledger: only staff take the file', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_ledger_account('4110', '200') a`); ok("ledger: staff set an account's Xero code", r.rows?.[0]?.a?.xero === '200', JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select ledger_xero('${today}'::date - 30, '${today}'::date) x`);
  ok("ledger: and the file uses it", (r.rows?.[0]?.x?.rows || []).some((x) => x[3] === '200' && x[2] === 'Listing fees and promotions') && !(r.rows[0].x.rows || []).some((x) => x[3] === '4110'), JSON.stringify(r.rows?.[0]?.x?.rows?.slice(0, 6)));
  r = await as('ADM', `select admin_ledger_account('4110', '') a`); ok('ledger: an empty code goes back to ours', r.rows?.[0]?.a?.xero === '4110', JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_ledger_account('4110', 'not a code!')`); ok('ledger: a Xero code is up to 10 letters and numbers', r.error?.includes('xero_code'), r.error);
  r = await as('ADM', `select admin_ledger_account('9999', '200')`); ok('ledger: of one of our accounts', r.error?.includes('no_ledger_account'), r.error);
  r = await as('L1', `select admin_ledger_account('4110', '200')`); ok('ledger: only staff change the codes', r.error?.includes('not_admin'), r.error);
  r = await as('service', `select count(*)::int n from admin_audit where target = 'ledger_accounts:4110'`); ok('ledger: a code change goes in the admin log', r.rows?.[0]?.n >= 2, JSON.stringify(r.rows || r.error));
}

// ---------- matching with Stripe (migration 72): each of Stripe's balance lines kept once, its fees and payouts posted, the rest matched or left for a person ----------
{
  const now = Number((await c.query(`select extract(epoch from now())::bigint n`)).rows[0].n);
  let at = now - 3600;
  // a balance transaction as the API sends it (amounts in cents)
  const line = (id, o) => ({ id, created: (at += 60), currency: 'aud', fee: 0, fee_gst: 0, description: null, source: null, intent: null, invoice: null, ...o, net: (o.amount || 0) - (o.fee || 0) });
  const keep = async (l) => (await as('service', `select stripe_line($1::jsonb) x`, [JSON.stringify(l)]));
  const journal = async (ref, event) => {
    const q = await as('service', `select coalesce(jsonb_object_agg(l.account, l.amount), '{}') l, count(distinct j.id)::int n from ledger_journals j join ledger_lines l on l.journal_id = j.id
      where j.source = 'stripe' and j.ref = $1 and j.event = $2`, [ref, event]);
    return { ...Object.fromEntries(Object.entries(q.rows?.[0]?.l || {}).map(([k, v]) => [k, Number(v)])), _n: q.rows?.[0]?.n };
  };
  const eq = (a, b) => Object.keys(b).every((k) => a[k] === b[k]) && Object.keys(a).filter((k) => !k.startsWith('_')).length === Object.keys(b).length;
  const T = (await as('service', `select id, total::numeric t from balance_topups where provider_ref = 'pi_ledger_1'`)).rows?.[0] || {};
  const F = (await as('service', `select id from listing_fees where stripe_payment_intent = 'pi_ledger_fee' and kind = 'fee'`)).rows?.[0] || {};

  // a card payment we recorded (Lena's $50 top-up, $51.25 with its fee): matched, Stripe's fee and the GST in it posted
  let r = await keep(line('txn_sm_topup', { type: 'charge', category: 'charge', amount: 5125, fee: 117, fee_gst: 11, source: 'ch_sm_1', intent: 'pi_ledger_1', description: 'Top-up' }));
  let X = r.rows?.[0]?.x || {};
  let J = await journal('txn_sm_topup', 'fee');
  ok("stripe: a card payment we recorded matches its top-up, nothing for a person", X.new === true && X.matched === `topup:${T.id}` && X.problem === null, JSON.stringify(r.rows || r.error));
  ok("stripe: Stripe's $1.17 fee is a cost: $1.06 and the $0.11 GST in it claimed back, out of Card payments (Stripe)", eq(J, { '6120': 1.06, '2210': 0.11, '1110': -1.17 }) && J._n === 1, JSON.stringify(J));
  r = await keep(line('txn_sm_topup', { type: 'charge', category: 'charge', amount: 5125, fee: 117, fee_gst: 11, intent: 'pi_ledger_1' }));
  J = await journal('txn_sm_topup', 'fee');
  ok('stripe: the same line again changes nothing', r.rows?.[0]?.x?.new === false && J._n === 1 && eq(J, { '6120': 1.06, '2210': 0.11, '1110': -1.17 }), JSON.stringify([r.rows || r.error, J]));
  // a listing fee by card, Stripe not showing the GST in its fee: a tenth of the fee with it
  r = await keep(line('txn_sm_fee', { type: 'charge', category: 'charge', amount: 4900, fee: 113, intent: 'pi_ledger_fee' }));
  J = await journal('txn_sm_fee', 'fee');
  ok("stripe: a listing fee paid by card matches (given back to the balance since: the card payment still happened)", r.rows?.[0]?.x?.matched === `listing_fee:${F.id}` && r.rows[0].x.problem === null, JSON.stringify(r.rows || r.error));
  ok("stripe: where Stripe doesn't show the GST in its fee, it's a tenth of the fee with it", eq(J, { '6120': 1.03, '2210': 0.1, '1110': -1.13 }), JSON.stringify(J));
  // a store's month, matched by its invoice
  const SPm = (await as('service', `select id, amount::numeric a from store_payments where stripe_invoice = 'in_test_1'`)).rows?.[0] || {};
  r = await keep(line('txn_sm_store', { type: 'charge', category: 'charge', amount: Math.round(Number(SPm.a) * 100), fee: 368, intent: 'pi_sm_store', invoice: 'in_test_1' }));
  ok("stripe: a store's month matches its payment by Stripe's invoice", r.rows?.[0]?.x?.matched === `store_payment:${SPm.id}` && r.rows[0].x.problem === null, JSON.stringify(r.rows || r.error));

  // what needs a person: a payment we didn't record, one that doesn't match, a refund of something recorded, a dispute
  const L2T = (await as('service', `select id, total::numeric t from balance_topups where provider_ref = 'pi_ledger_missed'`)).rows?.[0] || {};
  r = await keep(line('txn_sm_short', { type: 'charge', category: 'charge', amount: Math.round(Number(L2T.t) * 100) + 100, fee: 50, intent: 'pi_ledger_missed' }));
  ok('stripe: an amount that doesn\'t match what we recorded is left for a person, saying both', r.rows?.[0]?.x?.problem === `Stripe took $${(Number(L2T.t) + 1).toFixed(2)}; we recorded $${Number(L2T.t).toFixed(2)}`, JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_ghost', { type: 'charge', category: 'charge', amount: 3000, fee: 81, intent: 'pi_sm_ghost' }));
  ok("stripe: a card payment we haven't recorded is left for a person (its fee is still Stripe's)", r.rows?.[0]?.x?.problem === "A card payment we haven't recorded" && r.rows[0].x.matched === null
    && eq(await journal('txn_sm_ghost', 'fee'), { '6120': 0.74, '2210': 0.07, '1110': -0.81 }), JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_ghost_back', { type: 'refund', category: 'refund', amount: -3000, intent: 'pi_sm_ghost', source: 're_sm_1' }));
  const G = (await as('service', `select problem from stripe_lines where id = 'txn_sm_ghost'`)).rows?.[0] || {};
  ok('stripe: given straight back (a second payment for something already paid), neither needs a person', r.rows?.[0]?.x?.problem === null && G.problem === null, JSON.stringify([r.rows || r.error, G]));
  r = await keep(line('txn_sm_late', { type: 'charge', category: 'charge', amount: 2100, fee: 66, intent: 'pi_sm_late' }));
  const TL = (await as('L2', `select topup_start(20, 'card') t`)).rows?.[0]?.t || {};
  ok('stripe: a payment whose webhook hasn\'t come is left for a person', r.rows?.[0]?.x?.problem === "A card payment we haven't recorded", JSON.stringify(r.rows || r.error));
  await as('service', `select record_topup(${TL.id}, 'pi_sm_late')`);
  r = await keep(line('txn_sm_late', { type: 'charge', category: 'charge', amount: 2100, fee: 66, intent: 'pi_sm_late' }));
  ok('stripe: once it\'s recorded, seeing the line again matches it', r.rows?.[0]?.x?.matched === `topup:${TL.id}` && r.rows[0].x.problem === null && (await journal('txn_sm_late', 'fee'))._n === 1, JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_refund', { type: 'refund', category: 'refund', amount: -5125, intent: 'pi_ledger_1' }));
  ok('stripe: a card refund of a top-up we recorded as paid is left for a person', r.rows?.[0]?.x?.problem === 'A card refund of something we recorded as paid', JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_dispute', { type: 'adjustment', category: 'dispute', amount: -4900, fee: 2500, intent: 'pi_ledger_fee' }));
  ok("stripe: a dispute is left for a person (Stripe's dispute fee is posted)", r.rows?.[0]?.x?.problem === "Stripe did something we don't post (adjustment, dispute)"
    && eq(await journal('txn_sm_dispute', 'fee'), { '6120': 22.73, '2210': 2.27, '1110': -25 }), JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_nzd', { type: 'charge', category: 'charge', amount: 1000, fee: 59, currency: 'nzd', intent: 'pi_sm_nzd' }));
  ok('stripe: a payment not in Australian dollars is left for a person, and nothing of it posted', r.rows?.[0]?.x?.problem === 'Not in Australian dollars (NZD)' && (await journal('txn_sm_nzd', 'fee'))._n === 0, JSON.stringify(r.rows || r.error));

  // payouts to the bank, and Stripe's fees on their own
  r = await keep(line('txn_sm_payout', { type: 'payout', category: 'payout', amount: -20000, source: 'po_sm_1', description: 'STRIPE PAYOUT' }));
  ok('stripe: a payout moves $200 from Card payments (Stripe) to the bank', r.rows?.[0]?.x?.problem === null && eq(await journal('txn_sm_payout', 'payout'), { '1100': 200, '1110': -200 }), JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_payout_back', { type: 'payout_failure', category: 'payout_reversal', amount: 5000, source: 'po_sm_2' }));
  ok('stripe: a payout that came back moves it back', r.rows?.[0]?.x?.problem === null && eq(await journal('txn_sm_payout_back', 'payout'), { '1100': -50, '1110': 50 }), JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_radar', { type: 'stripe_fee', category: 'fee', amount: -550, description: 'Radar for Fraud Teams' }));
  ok("stripe: one of Stripe's fees on its own is a cost too, with the GST in it", r.rows?.[0]?.x?.problem === null && eq(await journal('txn_sm_radar', 'fee'), { '6120': 5, '2210': 0.5, '1110': -5.5 }), JSON.stringify(r.rows || r.error));
  r = await keep(line('txn_sm_mystery', { type: 'reserve_transaction', category: 'risk_reserved_funds', amount: -1000 }));
  ok("stripe: anything else Stripe does is left for a person, saying what", r.rows?.[0]?.x?.problem === "Stripe did something we don't post (reserve_transaction, risk_reserved_funds)", JSON.stringify(r.rows || r.error));
  r = await as('service', `select stripe_line('{"id":"not an id!"}'::jsonb)`); ok('stripe: a line needs Stripe\'s id', r.error?.includes('stripe_line'), r.error);

  // only the server keeps them, only staff deal with them
  r = await as('L1', `select stripe_line('{"id":"txn_sm_x","amount":1}'::jsonb)`); ok('stripe: members can\'t add a line', !!r.error, r.error);
  r = await as('L1', `select count(*) from stripe_lines`); ok('stripe: or read them', !!r.error, r.error);
  r = await as('service', `select stripe_mark('{"healed":1,"read":14}'::jsonb) m`); let M = r.rows?.[0]?.m || {};
  const open = Number((await as('service', `select count(*)::int n from stripe_lines where problem is not null and resolved_at is null`)).rows[0].n);
  ok('stripe: the mark says what the run did and how many lines need a person', M.healed === 1 && M.read === 14 && M.problems === open && open === 5 && M.lines === 14 && !!M.last, JSON.stringify([M, open]));
  const at1 = (await as('service', `select at from health_marks where key = 'stripe'`)).rows?.[0]?.at;
  r = await as('L1', `select admin_stripe_resolve('txn_sm_short', 'Refunded the extra dollar')`); ok('stripe: only staff deal with a line', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_stripe_resolve('txn_sm_short', 'ok')`); ok('stripe: saying how, in a few words', r.error?.includes('stripe_note'), r.error);
  r = await as('ADM', `select admin_stripe_resolve('txn_sm_short', 'Refunded the extra dollar on Stripe') x`); ok('stripe: staff deal with it and say how', !!r.rows?.[0]?.x?.resolved_at, JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_stripe_resolve('txn_sm_short', 'Refunded the extra dollar on Stripe')`); ok('stripe: once', r.error?.includes('stripe_line_closed'), r.error);
  r = await as('ADM', `select admin_stripe_resolve('txn_sm_payout', 'Nothing to do here')`); ok('stripe: only a line that needs a person', r.error?.includes('stripe_line_closed'), r.error);
  M = (await as('service', `select value, at from health_marks where key = 'stripe'`)).rows?.[0] || {};
  ok("stripe: the mark counts it straight away, without changing when the clock last matched", M.value?.problems === 4 && M.value?.healed === 1 && String(M.at) === String(at1), JSON.stringify([M, at1]));
  r = await keep(line('txn_sm_short', { type: 'charge', category: 'charge', amount: 1, intent: 'pi_ledger_missed' }));
  ok('stripe: a line dealt with stays dealt with', r.rows?.[0]?.x?.new === false && r.rows[0].x.problem !== null
    && (await as('service', `select resolved_at is not null r from stripe_lines where id = 'txn_sm_short'`)).rows?.[0]?.r === true, JSON.stringify(r.rows || r.error));
  r = await as('service', `select count(*)::int n from admin_audit where target = 'stripe_lines:txn_sm_short'`); ok('stripe: and it goes in the admin log', r.rows?.[0]?.n >= 1, JSON.stringify(r.rows || r.error));

  // the books still add up, and the month and the file for Xero carry Stripe's fees
  r = await as('service', `select ledger_check() c`); const CK = r.rows?.[0]?.c || {};
  ok('stripe: the ledger still adds up', Number(CK.total) === 0 && Number(CK.unbalanced) === 0 && Number(CK.unposted) === 0 && Number(CK.members_off) === 0, JSON.stringify(CK));
  r = await as('ADM', `select ledger_month(null) m`); const MO = r.rows?.[0]?.m || {};
  const acct = (code) => (MO.accounts || []).find((a) => a.code === code) || {};
  const cents = (n) => Math.round(Number(n) * 100);
  ok("stripe: the month has the bank, Stripe's fees and the GST on them, and the four lines left for a person, oldest first",
    cents(acct('1100').closing) === 15000 && cents(acct('6120').debit) === 3496 && cents(acct('2210').closing) === 349 && acct('2210').xero === '820'
    && JSON.stringify((MO.stripe?.open || []).map((x) => x.id)) === JSON.stringify(['txn_sm_refund', 'txn_sm_dispute', 'txn_sm_nzd', 'txn_sm_mystery'])
    && MO.stripe?.mark?.value?.problems === 4, JSON.stringify(MO.stripe).slice(0, 600));
  const today = (await c.query(`select (now() at time zone 'Australia/Brisbane')::date::text d`)).rows[0].d;
  r = await as('ADM', `select ledger_xero('${today}'::date - 2, '${today}'::date) x`); const XR = r.rows?.[0]?.x?.rows || [];
  const days = {};
  for (const row of XR) (days[row[1]] ||= []).push(row);
  ok("stripe: in the file for Xero Stripe's fees are a cost marked GST on Expenses, without their GST, and neither GST account is a line",
    XR.some((x) => x[3] === '6120' && x[4] === 'GST on Expenses') && XR.every((x) => !['820', '2200', '2210'].includes(x[3])), JSON.stringify(XR.slice(0, 20)));
  ok("stripe: Stripe's payouts aren't in it (Xero can't journal to a bank account: it gets them from its bank feed)", XR.length > 0 && !XR.some((x) => x[3] === '1100'), JSON.stringify(XR.slice(0, 20)));
  ok('stripe: each day still balances once Xero adds the GST on income and on costs, the cents to rounding',
    Object.values(days).every((rows) => rows.reduce((s, x) => s + cents(x[5]) + (x[4] !== 'BAS Excluded' ? Math.sign(cents(x[5])) * Math.round(Math.abs(cents(x[5])) / 10) : 0), 0) === 0), JSON.stringify(days).slice(0, 800));
}

// ---------- matching the bank statement (migration 73): each line kept once, top-ups recorded from it, cash-outs and Stripe's payouts matched, the rest for a person ----------
{
  const today = (await c.query(`select (now() at time zone 'Australia/Brisbane')::date::text d`)).rows[0].d;
  const start = async (who, amount, method) => (await as(who, `select topup_start(${amount}, '${method}') t`)).rows?.[0]?.t || {};
  const PAY = await start('L2', 25, 'payid'), BNK = await start('L2', 40, 'bank'), HAND = await start('L2', 30, 'bank'), ODD = await start('L2', 30, 'bank');
  const SMALL = await start('L2', 10, 'payid'), GONE = await start('L1', 15, 'payid');
  await as('L1', `select cancel_topup(${GONE.id})`);
  await as('ADM', `select admin_record_topup('${HAND.reference}', 31, 'CBA 1')`);
  await as('ADM', `select admin_record_topup('${ODD.reference}', 31, 'CBA 2')`);
  const CARD = (await as('service', `select reference from balance_topups where provider_ref = 'pi_ledger_1'`)).rows?.[0] || {};
  const W = (await as('L2', `select request_withdrawal(23, 'Leo Ledger', '062000', '87654321') w`)).rows?.[0]?.w || {};
  await as('ADM', `select admin_withdrawal(${W.id}, 'paid', 'NAB 99')`);
  const digits = (ref) => String(Number(String(ref).slice(2)));
  const lines = [
    { day: today, amount: 26, description: `FAST TRANSFER FROM L LEDGER ${PAY.reference}`, balance: 1026 },
    { day: today, amount: 41, description: `Direct Credit 012345 tu-${digits(BNK.reference)}`, balance: 1067 },
    { day: today, amount: 26, description: `FAST TRANSFER FROM L LEDGER ${PAY.reference} AGAIN`, balance: 1093 },
    { day: today, amount: 15, description: `PAYID FROM LENA ${GONE.reference}`, balance: 1108 },
    { day: today, amount: -18.9, description: 'OSKO PAYMENT TO LEO LEDGER', balance: 1089.1 },
    { day: today, amount: 200, description: 'STRIPE PAYOUT', balance: 1292.1 },
    { day: today, amount: -2.5, description: 'MONTHLY ACCOUNT FEE', balance: 1289.6 },
    { day: today, amount: 55.55, description: 'TRANSFER FROM J CITIZEN', balance: 1345.15 },
    { day: today, amount: 4.5, description: 'REFUND', balance: null },
    { day: today, amount: 4.5, description: 'REFUND', balance: null },
    { day: today, amount: 50, description: `DEPOSIT ${CARD.reference}`, balance: 1404.15 },
    { day: today, amount: 31, description: `DEPOSIT ${HAND.reference}`, balance: 1435.15 },
    { day: today, amount: 35, description: `DEPOSIT ${ODD.reference}`, balance: 1470.15 },
    { day: today, amount: 0.5, description: `DEPOSIT ${SMALL.reference}`, balance: 1470.65 },
  ];
  const upload = (who, l, name = 'CSVData.csv') => as(who, `select bank_statement($1, $2::jsonb) r`, [name, JSON.stringify(l)]);
  let r = await upload('L1', lines); ok('bank: only staff upload a statement', r.error?.includes('not_admin'), r.error);
  r = await upload('ADM', lines); const R = r.rows?.[0]?.r || {};
  ok('bank: a statement of 14 lines: all kept, 2 top-ups recorded from it, 3 more lines matched, 9 for a person',
    R.read === 14 && R.added === 14 && R.recorded === 2 && R.matched_now === 3 && R.problems === 9 && R.file === 'CSVData.csv' && R.last_day === today, JSON.stringify(r.rows || r.error));
  const line = async (d, nth = 1) => (await as('service', `select matched, problem from bank_lines where description = $1 order by id offset ${nth - 1} limit 1`, [d])).rows?.[0] || {};
  let L = await line(lines[0].description);
  const T1 = (await as('service', `select status, provider_ref, amount::numeric a from balance_topups where id = ${PAY.id}`)).rows?.[0] || {};
  ok("bank: a deposit naming a PayID top-up's reference records it, as staff would (the fee off what arrived)", L.matched === `topup:${PAY.id}` && L.problem === null
    && T1.status === 'paid' && /^bank:statement line \d+$/.test(T1.provider_ref) && Number(T1.a) === 25, JSON.stringify([L, T1]));
  L = await line(lines[1].description);
  ok('bank: the reference found however it was typed (tu-, no leading zeros)', L.matched === `topup:${BNK.id}`, JSON.stringify(L));
  L = await line(lines[2].description);
  ok('bank: a second deposit for the same top-up is for a person', L.problem === `A second payment in for top-up ${PAY.reference}`, JSON.stringify(L));
  L = await line(lines[3].description);
  ok('bank: a deposit for a cancelled top-up is for a person', L.problem === `A payment in for top-up ${GONE.reference}, which was cancelled`, JSON.stringify(L));
  L = await line(lines[4].description);
  ok("bank: a payment out of a cash-out's payout, around when it was paid, is that cash-out", L.matched === `withdrawal:${W.id}`, JSON.stringify(L));
  L = await line(lines[5].description);
  ok("bank: a deposit of one of Stripe's payouts is that payout", L.matched === 'stripe:txn_sm_payout', JSON.stringify(L));
  L = await line(lines[6].description);
  ok("bank: a payment out that isn't a cash-out is for a person", L.problem === "A payment out we can't match to a cash-out", JSON.stringify(L));
  L = await line(lines[7].description);
  ok('bank: a deposit that names no top-up is for a person', L.problem === "A payment in we can't match: it names no top-up", JSON.stringify(L));
  r = await as('service', `select count(*)::int n from bank_lines where description = 'REFUND'`);
  ok('bank: two identical lines on a day are both kept', r.rows?.[0]?.n === 2, JSON.stringify(r.rows));
  L = await line(lines[10].description);
  ok("bank: a deposit naming a card top-up's reference is for a person", L.problem === `A payment in naming ${CARD.reference}, which isn't a PayID or bank top-up`, JSON.stringify(L));
  L = await line(lines[11].description);
  ok('bank: a top-up already recorded by hand is matched to its deposit', L.matched === `topup:${HAND.id}` && L.problem === null, JSON.stringify(L));
  L = await line(lines[12].description);
  ok("bank: one recorded by hand for a different amount is for a person, saying both", L.problem === `Top-up ${ODD.reference} was recorded as $31.00; this payment in is $35.00`, JSON.stringify(L));
  L = await line(lines[13].description);
  ok('bank: a deposit smaller than its fee is for a person', L.problem === `A payment in for top-up ${SMALL.reference} smaller than its $1.00 fee`
    && (await as('service', `select status from balance_topups where id = ${SMALL.id}`)).rows?.[0]?.status === 'pending', JSON.stringify(L));

  // the books: what the statement matched moves from on its way to the bank account; Xero has the bank from its feed
  r = await as('service', `select l.account, sum(l.amount)::numeric a from ledger_journals j join ledger_lines l on l.journal_id = j.id where j.source = 'bank' group by 1 order by 1`);
  ok('bank: the matched top-ups and cash-out move between PayID and bank transfers and the bank account: $79.10 in all',
    JSON.stringify((r.rows || []).map((x) => [x.account, Number(x.a)])) === JSON.stringify([['1100', 79.1], ['1120', -79.1]]), JSON.stringify(r.rows || r.error));
  r = await as('service', `select ledger_check() c`); const CK = r.rows?.[0]?.c || {};
  ok('bank: the ledger still adds up, each member\'s ledger their balance', Number(CK.total) === 0 && Number(CK.unbalanced) === 0 && Number(CK.unposted) === 0 && Number(CK.members_off) === 0, JSON.stringify(CK));
  r = await as('ADM', `select ledger_xero('${today}'::date - 2, '${today}'::date) x`);
  ok("bank: the file for Xero leaves the bank account to Xero's feed", (r.rows?.[0]?.x?.rows || []).length > 0 && !(r.rows[0].x.rows || []).some((x) => x[3] === '1100'), JSON.stringify(r.rows?.[0]?.x?.rows?.slice(0, 12)));

  // the same days again add nothing; staff deal with what's left and say how
  r = await upload('ADM', lines.slice(4, 9), 'CSVData (1).csv');
  ok('bank: the same days uploaded again add nothing', r.rows?.[0]?.r?.added === 0 && r.rows[0].r.recorded === 0 && r.rows[0].r.problems === 9, JSON.stringify(r.rows || r.error));
  r = await upload('ADM', [{ day: today, amount: 'lots', description: 'x' }]); ok('bank: a line it can\'t read is refused, and nothing of the file kept', r.error?.includes('bank_line'), r.error);
  r = await upload('ADM', []); ok('bank: an empty statement is refused', r.error?.includes('bank_empty'), r.error);
  r = await as('L1', `select count(*) from bank_lines`); ok('bank: members can\'t read the lines', !!r.error, r.error);
  const FEE = (await as('service', `select id from bank_lines where description = 'MONTHLY ACCOUNT FEE'`)).rows?.[0]?.id;
  r = await as('L1', `select admin_bank_resolve(${FEE}, 'The bank\'\'s monthly fee')`); ok('bank: only staff deal with a line', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_bank_resolve(${FEE}, 'fee')`); ok('bank: saying how, in a few words', r.error?.includes('bank_note'), r.error);
  r = await as('ADM', `select admin_bank_resolve(${FEE}, 'The bank''s monthly fee, in Xero') x`); ok('bank: staff deal with it', !!r.rows?.[0]?.x?.resolved_at, JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_bank_resolve(${FEE}, 'The bank''s monthly fee, in Xero')`); ok('bank: once', r.error?.includes('bank_line_closed'), r.error);
  const M = (await as('service', `select value from health_marks where key = 'bank'`)).rows?.[0]?.value || {};
  r = await as('ADM', `select ledger_month(null) m`); const MO = r.rows?.[0]?.m || {};
  ok("bank: Site health's mark and the month's open lines count it straight away, oldest first", M.problems === 8 && M.lines === 14
    && (MO.bank?.open || []).length === 8 && MO.bank.open.every((x) => x.problem) && MO.bank.open[0].description.endsWith(' AGAIN') && MO.bank?.mark?.value?.problems === 8,
    JSON.stringify([M, MO.bank]).slice(0, 600));
}

// ---------- the catalogue (migration 74): every price over time, written into the settings by the clock, a rise only with the Terms' notice ----------
{
  const today = (await c.query(`select (now() at time zone 'Australia/Brisbane')::date::text d`)).rows[0].d;
  const words = async (n) => (await c.query(`select to_char('${today}'::date + ${n}, 'FMDay FMDD FMMonth YYYY') a, to_char('${today}'::date + ${n}, 'FMDD FMMonth YYYY') b`)).rows[0];
  const plan = (who, product, band, amount, rate, lim, days, why = 'Our costs went up', dry = false) =>
    as(who, `select admin_price_plan($1, $2::int, $3::numeric, $4::numeric, $5::numeric, '${today}'::date + ${days}, $6, $7) p`, [product, band, amount, rate, lim, why, dry]);
  let q = await c.query(`select catalogue_check() k, (select count(*)::int from catalogue_products) n, (select count(*)::int from catalogue_prices where planned_by is null and applied_at is not null) launch,
    (select amount::numeric from catalogue_prices where product = 'auction.premium' and band = 2) top, (select rate::numeric || '/' || lim::numeric from catalogue_prices where product = 'topup.fee') fee`);
  ok("catalogue: 25 products, 37 prices at launch (each listing package in three bands, the five dealer packages), the settings' own", q.rows[0].n === 25 && q.rows[0].launch === 37
    && q.rows[0].k.length === 0 && Number(q.rows[0].top) === 149 && q.rows[0].fee === '0.0250/1.00', JSON.stringify(q.rows));
  q = await c.query(`select catalogue_price_words(null, 0.025, 1, 'min') a, catalogue_price_words(null, 0.099, 409, 'cap') b, catalogue_price_words(4.1, null, null, null) c,
    catalogue_price_words(149, null, null, null) d, catalogue_name('Basic auction listing', 1) e, catalogue_name('Premium auction listing', 2) f, catalogue_name('Subtitle', null) g`);
  ok('catalogue: prices and bands as members read them', JSON.stringify(Object.values(q.rows[0])) === JSON.stringify(['2.5% (at least $1)', '9.9% (at most $409)', '$4.10', '$149',
    'Basic auction listing, $5,000 to $19,999', 'Premium auction listing, $20,000 and over', 'Subtitle']), JSON.stringify(q.rows));

  // planning: staff only, each refusal in its own words
  let r = await plan('A', 'auction.basic', 0, 25, null, null, 20); ok('catalogue: only staff plan a price', r.error?.includes('not_admin'), r.error);
  r = await plan('ADM', 'nothing.here', null, 25, null, null, 20); ok('catalogue: a product we sell', r.error?.includes('price_product'), r.error);
  r = await plan('ADM', 'store.month', null, 80, null, null, 40); ok("catalogue: a store's price changes with billing, not here", r.error?.includes('price_store'), r.error);
  r = await plan('ADM', 'auction.basic', null, 25, null, null, 20); ok("catalogue: a listing package's price is for a band", r.error?.includes('price_band'), r.error);
  r = await plan('ADM', 'topup.fee', null, 2, null, null, 20); ok('catalogue: a fee that is a rate takes a rate and its least', r.error?.includes('price_value'), r.error);
  r = await plan('ADM', 'auction.basic', 0, 25, null, null, 0); ok('catalogue: a change starts after today', r.error?.includes('price_date'), r.error);
  r = await plan('ADM', 'auction.basic', 0, 25, null, null, 20, 'x'); ok('catalogue: staff say why', r.error?.includes('price_why'), r.error);
  r = await plan('ADM', 'auction.basic', 0, 19, null, null, 20); ok("catalogue: a change that isn't one", r.error?.includes('price_same'), r.error);
  const W15 = await words(15), W1 = await words(1);
  r = await plan('ADM', 'auction.basic', 0, 25, null, null, 14);
  ok("catalogue: a rise can't start until 14 full days after members are told, saying the earliest day", r.error?.includes(`price_notice:members are told at least 14 days before a price rises, so the earliest this can start is ${W15.a}`), r.error);

  // a rise, checked first (nothing done), then planned: every member emailed now, never texted or pushed
  const members = (await c.query(`select count(*)::int n from catalogue_members()`)).rows[0].n;
  r = await plan('ADM', 'auction.basic', 0, 25, null, null, 15, 'Our costs went up', true); const D = r.rows?.[0]?.p || {};
  ok('catalogue: checking a rise first says who is told, and exactly what', D.dry === true && D.rise === true && D.members === members && members > 3 && D.earliest === (await c.query(`select ('${today}'::date + 15)::text d`)).rows[0].d
    && D.title === `Our fees are changing on ${W15.b}` && D.body === `From ${W15.a}, a Basic auction listing (under $5,000) costs $25, up from $19. Anything you've already paid for stays as it is. If you don't accept the change, you can close your account before then.`
    && D.was === '$19' && D.price === '$25', JSON.stringify(r.rows || r.error));
  q = await c.query(`select (select count(*)::int from catalogue_prices where planned_by is not null) n, (select count(*)::int from outbox where dedupe_key like 'price:%') o`);
  ok('catalogue: checking does nothing', q.rows[0].n === 0 && q.rows[0].o === 0, JSON.stringify(q.rows));
  r = await plan('ADM', 'auction.basic', 0, 25, null, null, 15); const RISE = r.rows?.[0]?.p || {};
  q = await c.query(`select count(*)::int n, count(*) filter (where channel = 'email' and kind = 'account' and title = $1)::int e,
    count(distinct user_id)::int u, bool_or(p.suspended or p.deleted_at is not null) gone from outbox o join profiles p on p.id = o.user_id where o.dedupe_key like $2`, [`Our fees are changing on ${W15.b}`, `price:${RISE.id}:%`]);
  ok('catalogue: a rise is emailed to every member when it is planned (none suspended or closed), and kept as told', RISE.rise === true && RISE.told === members && q.rows[0].n === members
    && q.rows[0].e === members && q.rows[0].u === members && q.rows[0].gone === false && RISE.price === '$25', JSON.stringify([RISE, q.rows]));
  r = await plan('ADM', 'auction.basic', 0, 29, null, null, 30); ok('catalogue: one change waits at a time for each price', r.error?.includes('price_planned'), r.error);
  r = await plan('ADM', 'cashout.fee', null, 3.5, null, null, 1, 'Cheaper to pay out now'); const CUT = r.rows?.[0]?.p || {};
  q = await c.query(`select count(*)::int n from outbox where dedupe_key like $1`, [`price:${CUT.id}:%`]);
  ok('catalogue: a cut can start tomorrow, and nobody is emailed', CUT.rise === false && CUT.told === 0 && q.rows[0].n === 0 && CUT.price === '$3.50', JSON.stringify([CUT, q.rows]));
  r = await plan('ADM', 'topup.fee', null, null, 0.03, 1, 15); const RATE = r.rows?.[0]?.p || {};
  q = await c.query(`select body from outbox where dedupe_key like $1 limit 1`, [`price:${RATE.id}:%`]);
  ok("catalogue: a fee that's a rate, risen", RATE.rise === true && RATE.told === members
    && q.rows[0]?.body?.startsWith(`From ${W15.a}, the top-up fee is 3% (at least $1), up from 2.5% (at least $1).`), JSON.stringify([RATE, q.rows]));

  // cancelling: the members told hear it won't go ahead, and what it stays
  r = await as('A', `select admin_price_cancel(${RATE.id})`); ok('catalogue: only staff cancel a change', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_price_cancel(${RATE.id}) x`);
  q = await c.query(`select count(*)::int n, min(title) t, min(body) b from outbox where dedupe_key like $1`, [`price-cancel:${RATE.id}:%`]);
  ok("catalogue: cancelling a rise members were told about tells them it won't go ahead", r.rows?.[0]?.x?.told === members && q.rows[0].n === members
    && q.rows[0].t === `The change to our fees on ${W15.b} won't go ahead`
    && q.rows[0].b === `We told you that from ${W15.a}, the top-up fee would be 3% (at least $1). That change won't go ahead: it stays 2.5% (at least $1).`, JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('ADM', `select admin_price_cancel(${RATE.id})`); ok('catalogue: once', r.error?.includes('price_started'), r.error);

  // what staff see
  r = await as('A', `select catalogue_now()`); ok('catalogue: only staff see it', r.error?.includes('not_admin'), r.error);
  r = await as('anon', `select catalogue_now()`); ok('catalogue: closed to visitors', !!r.error, r.error);
  r = await as('ADM', `select catalogue_now() n`); const N = r.rows?.[0]?.n || {};
  const basic0 = (N.products || []).find((x) => x.code === 'auction.basic' && x.band === 0) || {};
  ok("catalogue: staff see every price with since when, what's planned (soonest first) and what was cancelled", (N.products || []).length === 37 && basic0.words === '$19'
    && basic0.name === 'Basic auction listing, under $5,000' && basic0.since === '2026-01-01' && basic0.earliest === D.earliest && basic0.plannable === true
    && (N.planned || []).map((x) => x.id).join() === [CUT.id, RISE.id].join() && N.planned[1].told === members && N.planned[1].words === '$25'
    && (N.changed || []).length === 1 && N.changed[0].cancelled === true && N.members === members
    && (N.products || []).find((x) => x.code === 'store.month')?.plannable === false, JSON.stringify(N).slice(0, 900));
  r = await as('A', `select count(*) from catalogue_prices`); ok("catalogue: members can't read it", !!r.error, r.error);
  r = await as('A', `select catalogue_apply('${today}')`); ok("catalogue: members can't run the clock's step", !!r.error, r.error);

  // the clock: a change written into the settings on its day (time moved on here), once; the marketplace charges it
  await c.query(`update catalogue_prices set starts_on = '${today}' where id in (${CUT.id}, ${RISE.id})`);
  r = await as('service', `select catalogue_apply('${today}') a`); const A1 = r.rows?.[0]?.a || {};
  q = await c.query(`select s.value->>'withdrawal_fee' w, l.value->'packages'->'basic'->>0 b, listing_price('{"package": "basic"}'::jsonb, 0)::numeric p,
    (select count(*)::int from catalogue_prices where id in (${CUT.id}, ${RISE.id}) and applied_at is not null) done from settings s, settings l where s.key = 'balance' and l.key = 'selling'`);
  ok('catalogue: on its day each change goes into the settings, where the marketplace reads it', A1.applied === 2 && A1.wrong === 0
    && q.rows[0].w === '3.5' && q.rows[0].b === '25' && Number(q.rows[0].p) === 25 && q.rows[0].done === 2, JSON.stringify([A1, q.rows]));
  r = await as('service', `select catalogue_apply('${today}') a`); ok('catalogue: once', r.rows?.[0]?.a?.applied === 0, JSON.stringify(r.rows || r.error));

  // a price changed any other way shows on Site health, and staff put the catalogue's back
  await c.query(`update settings set value = jsonb_set(value, '{extras,highlight}', '12') where key = 'selling'`);
  r = await as('service', `select catalogue_apply('${today}') a`); const A2 = r.rows?.[0]?.a || {};
  const HM = (await c.query(`select value from health_marks where key = 'catalogue'`)).rows[0]?.value || {};
  ok("catalogue: a price changed outside it is found, and kept for Site health", A2.wrong === 1 && HM.wrong === 1
    && JSON.stringify(HM.products) === JSON.stringify([{ band: null, name: 'Highlight', product: 'extra.highlight', settings: '$12', catalogue: '$9' }]), JSON.stringify([A2, HM]));
  r = await as('A', `select admin_prices_restore()`); ok("catalogue: only staff put the prices back", r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_prices_restore() x`);
  q = await c.query(`select value->'extras'->>'highlight' h from settings where key = 'selling'`);
  ok("catalogue: staff put the catalogue's prices back", r.rows?.[0]?.x?.restored === 1 && r.rows[0].x.wrong === 0 && q.rows[0].h === '9', JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('ADM', `select catalogue_now() n`);
  ok('catalogue: what changed, newest first, and the latest check', (r.rows?.[0]?.n?.changed || []).length === 3 && r.rows[0].n.planned.length === 0
    && r.rows[0].n.check?.value?.wrong === 0 && r.rows[0].n.check.value.restored === 1, JSON.stringify(r.rows?.[0]?.n?.changed));
  r = await plan('ADM', 'cashout.fee', null, 3, null, null, 1, 'Cheaper again'); const AGAIN = r.rows?.[0]?.p || {};
  ok('catalogue: a price is planned again once its last change has started', AGAIN.rise === false && AGAIN.price === '$3', JSON.stringify(r.rows || r.error));
  r = await as('ADM', `select admin_price_cancel(${AGAIN.id}) x`);
  ok("catalogue: cancelling a cut nobody was told about tells nobody", r.rows?.[0]?.x?.told === 0
    && (await c.query(`select count(*)::int n from outbox where dedupe_key like $1`, [`price-cancel:${AGAIN.id}:%`])).rows[0].n === 0, JSON.stringify(r.rows || r.error));
}

// ---------- dealer packages (migration 75): Trade Me's levels in Australian dollars, by the month on a store, listings up to its number with no listing fee ----------
{
  Object.assign(U, { DL: 'd5d5d5d5-0000-4000-8000-0000000000d5' });
  await c.query(`insert into auth.users (id, email) values ('${U.DL}', 'dee@x.example')`);
  await c.query(`update profiles set details_done=true, first_name='Dee', last_name='Dealer', mobile='0491570001', mobile_verified=true, id_status='verified',
    company_name='Dee Motors Pty Ltd', abn='51824753556', terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id='${U.DL}'`);
  { const t0 = await as('DL', `select topup_start(10, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_auth_DL')`); }
  const mkd = async (o = {}) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
        vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status, asking_price)
      values (${id}, 'draft', '2019 Toyota Corolla', '${o.cat || 'cars'}', '${o.kind || 'hatch'}', 2019, 'Toyota', 'Corolla', 'QLD', 'Rocklea', '4106', ${o.start ?? 15000}, now() + interval '30 days',
        'unregistered', '${o.method || 'auction'}', '${U.DL}', 'JTDKB000000${String(id).padStart(6, '0')}', now(), 'none', 'drives', false, listing_check_keys(), 60000, 'inc', ${o.asking ?? 'null'})`);
    await c.query(`insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address) values (${id}, ${o.reserve ?? 'null'}, now(), '1 Sample Street, Rocklea QLD 4106')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${U.DL}', 'test', 'Dee', '{}', '{}')`);
    return id;
  };
  const live = (id) => as('service', `update lots set status = 'live' where id = ${id} returning status`);
  const lot = async (id) => (await c.query(`select status, package, extras, dealer_tier, promo_rank, listing_paid_value(id)::numeric paid, listing_lot_band(id) band, listing_fee_ok(id) ok,
    ends_at from lots where id = $1`, [id])).rows[0];
  const worth = async (plan, band) => Number((await c.query(`select listing_price($1::jsonb, $2::int)::numeric p`, [JSON.stringify(plan), band])).rows[0].p);

  // the prices: Trade Me's rates in Australian dollars, GST included, each listing a month; one catalogue
  let q = await c.query(`select value->'dealer_packages' p, value->'dealer_limits' l from settings where key = 'selling'`);
  ok("dealers: Trade Me's five levels in Australian dollars, GST included, each listing a month ($43, 74, 87, 148 and 213 before GST), from 10 to 500 listings",
    JSON.stringify(q.rows[0].p) === JSON.stringify({ lite: 47.3, premium: 162.8, enhanced: 95.7, standard: 81.4, ultimate: 234.3 }) && q.rows[0].l.min === 10 && q.rows[0].l.max === 500, JSON.stringify(q.rows));
  q = await c.query(`select store_plan_price('premium', 20)::numeric a, store_plan_price('lite', 10)::numeric b, store_plan_price('store', null)::numeric c, store_plan_price('nothing', 10) d,
    dealer_limits() l, catalogue_check() k, (select count(*)::int from catalogue_products where code like 'dealer.%' and not plannable and account = '4160' and notice_days = 30) n,
    (select string_agg(catalogue_price_words(amount, null, null, null), ' ' order by product) from catalogue_prices where product like 'dealer.%') w`);
  ok('dealers: a plan by the month (each listing times how many), the catalogue holding every level, none planned there', Number(q.rows[0].a) === 3256 && Number(q.rows[0].b) === 473
    && Number(q.rows[0].c) === 71.5 && q.rows[0].d === null && q.rows[0].l.join() === '10,500' && q.rows[0].k.length === 0 && q.rows[0].n === 5
    && q.rows[0].w === '$95.70 $47.30 $162.80 $81.40 $234.30', JSON.stringify(q.rows));
  let r = await as('ADM', `select admin_price_plan('dealer.premium', null, 170, null, null, (now() at time zone 'Australia/Brisbane')::date + 40, 'Our costs went up') p`);
  ok("dealers: a package's price changes with its billing, not on Prices", r.error?.includes('price_store'), r.error);

  // the store, then the plan: a level only for a business our team has cleared
  r = await as('DL', `select store_save('{"slug":"dee-motors","name":"Dee Motors","dealer_licence":"3401111","dealer_licence_state":"QLD"}'::jsonb) id`); const ST = Number(r.rows?.[0]?.id);
  await as('ADM', `select admin_store(${ST}, 'approve')`);
  r = await as('DL', `select store_plan_set('premium', 20) p`); ok('dealers: a level is for a business our team has cleared (its licence checked)', r.error?.includes('plan_dealer'), r.error);
  r = await as('ADM', `select admin_store(${ST}, 'dealer_ok', 'ok')`); ok('dealers: clearing one without a licence says why', r.error?.includes('reason_needed'), r.error);
  r = await as('DL', `select admin_store(${ST}, 'dealer_ok', 'A boat dealer: no licence needed')`); ok('dealers: only our team clears a business', r.error?.includes('forbidden'), r.error);
  r = await as('ADM', `select admin_store(${ST}, 'dealer_ok', 'A boat dealer: no licence needed') x`);
  r = await as('DL', `select store_plan_set('premium', 20) p`); ok('dealers: cleared without a licence, it can choose a level', r.rows?.[0]?.p?.plan === 'premium', JSON.stringify(r.rows || r.error));
  await as('ADM', `select admin_store(${ST}, 'dealer_clear')`); await as('ADM', `select admin_store(${ST}, 'licence_ok')`);
  r = await as('DL', `select store_plan_set('gold', 20) p`); ok('dealers: one of the five levels', r.error?.includes('plan_unknown'), r.error);
  r = await as('DL', `select store_plan_set('premium', 9) p`); ok('dealers: at least 10 listings', r.error?.includes('plan_limit:a package covers from 10 to 500 listings at once'), r.error);
  r = await as('DL', `select store_plan_set('premium', 20) p`); ok('dealers: with its licence checked, the plan and its price by the month', r.rows?.[0]?.p?.limit === 20 && Number(r.rows[0].p.price) === 3256, JSON.stringify(r.rows || r.error));
  r = await as('DL', `select store_plan_change(${ST}, 'ultimate', 30) p`); ok('dealers: only the server changes a plan that is being paid for (once Stripe has)', !!r.error, r.error);
  r = await as('DL', `select dealer_sweep() s`); ok("dealers: members can't run the clock's step", !!r.error, r.error);
  r = await as('anon', `select plan, listing_limit from store_private`); ok('dealers: the plan stays private', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));

  // its first month: recorded with its plan, posted to Dealer packages; the plan stays as it was paid for until it ends
  r = await as('service', `select record_store_payment(${ST}, 3256, 'in_dee_1', now(), now() + interval '30 days', 'cus_dee', 'sub_dee') id`); const PAY1 = Number(r.rows?.[0]?.id);
  q = await c.query(`select p.plan, p.listing_limit, p.part, (select string_agg(l.account || ' ' || trim_scale(l.amount), ', ' order by l.account) from ledger_lines l join ledger_journals j on j.id = l.journal_id
    where j.source = 'store_payment' and j.ref = p.id::text) lines, (select body from notifications where user_id = '${U.DL}' and title = 'Your store is live') body from store_payments p where p.id = ${PAY1}`);
  ok('dealers: a month paid is kept with its plan, and posted to 4160 Dealer packages', q.rows[0]?.plan === 'premium' && q.rows[0].listing_limit === 20 && q.rows[0].part === false
    && q.rows[0].lines === '1110 3256, 2200 -296, 4160 -2960', JSON.stringify(q.rows));
  ok('dealers: the store live, with what its package covers', q.rows[0]?.body?.includes('Your Premium dealer package covers 20 listings at once, with no listing fee.'), q.rows[0]?.body);
  r = await as('DL', `select store_plan_set('lite', 10) p`); ok('dealers: while a month is running, the plan changes only through billing', r.error?.includes('plan_paying'), r.error);

  // a listing it covers: nothing to pay for the level's options, its credit recorded, shown its level's way
  const L1 = await mkd({ method: 'classified', asking: 18000 });
  r = await as('DL', `select listing_quote(${L1}, '{"package": "basic"}'::jsonb) q`); const Q1 = r.rows?.[0]?.q || {};
  const premium5 = await worth({ package: 'premium' }, 5);
  ok('dealers: the quote counts the package as paid for, saying so', Q1.due === 0 && Q1.package === 'premium' && Number(Q1.paid) === premium5 && Q1.covered?.tier === 'premium'
    && Q1.covered.now === true && Q1.covered.used === 0 && Q1.covered.limit === 20 && Q1.current?.package === 'premium', JSON.stringify(Q1));
  r = await as('service', `select apply_listing_plan(${L1}, '${U.DL}', '{"package": "basic"}'::jsonb) q`);
  q = await c.query(`select kind, amount::numeric, gst::numeric, dealer, reason, plan->>'band' band, status from listing_fees where lot_id = ${L1}`);
  ok('dealers: applying it records the credit, no money moved', q.rows.length === 1 && q.rows[0].kind === 'credit' && Number(q.rows[0].amount) === premium5 && Number(q.rows[0].gst) === 0
    && q.rows[0].dealer === 'premium' && q.rows[0].reason === 'Covered by your Premium dealer package' && q.rows[0].band === '5', JSON.stringify(q.rows));
  r = await live(L1); let LT = await lot(L1);
  ok('dealers: it goes live on Premium, placed with Premium', r.rows?.[0]?.status === 'live' && LT.package === 'premium' && LT.dealer_tier === 'premium' && LT.promo_rank === 4 && LT.ok === true, JSON.stringify([r, LT]));
  q = await c.query(`select (select count(*)::int from ledger_journals where source = 'listing_fee' and lot_id = ${L1}) j, dealer_package_of('${U.DL}') p`);
  ok("dealers: a covered listing isn't in the books, and counts against the package", q.rows[0].j === 0 && q.rows[0].p.used === 1 && q.rows[0].p.limit === 20, JSON.stringify(q.rows));
  q = await c.query(`select (select promo_rank from lots where dealer_tier is null and package = 'premium' limit 1) p, (select promo_rank from lots where dealer_tier is null and package = 'standard' limit 1) s,
    (select promo_rank from lots where dealer_tier is null and package = 'basic' limit 1) b`);
  ok("dealers: a private seller's Premium places with a Premium package's, Standard with Standard's, Basic last", q.rows[0].p === 4 && q.rows[0].s === 2 && q.rows[0].b === 0, JSON.stringify(q.rows));
  const PARTS = await mkd({ cat: 'car-parts', kind: 'wheels', start: 100 });
  r = await as('DL', `select listing_quote(${PARTS}, null) q`); ok('dealers: parts are never covered (they list free)', r.rows?.[0]?.q?.covered === null, JSON.stringify(r.rows || r.error));

  // editing a covered listing into a higher price band: the level's part costs nothing
  r = await as('service', `select seller_edit_listing(${L1}, '${U.DL}', '{"asking_price": 30000}'::jsonb, null) e`); LT = await lot(L1);
  q = await c.query(`select reason, dealer, plan->>'band' band, (plan->>'raised')::boolean raised from listing_fees where lot_id = ${L1} order by id desc limit 1`);
  ok('dealers: a covered listing moved into a higher band pays nothing for its level, and is in that band', Number(r.rows?.[0]?.e?.paid) === 0 && LT.band === 6
    && q.rows[0].reason === 'Covered by your Premium dealer package, in a higher price band' && q.rows[0].dealer === 'premium' && q.rows[0].raised === true
    && Number(LT.paid) === await worth({ package: 'premium' }, 6), JSON.stringify([r.rows || r.error, LT, q.rows]));

  // over its number, a listing pays its own fee, as anyone's does
  await c.query(`update store_private set listing_limit = 1 where store_id = ${ST}`);
  const L2 = await mkd({ reserve: 25000 });
  r = await as('DL', `select listing_quote(${L2}, '{"package": "basic"}'::jsonb) q`);
  ok("dealers: over the package's number, a listing pays its own fee", r.rows?.[0]?.q?.covered === null && r.rows[0].q.due === await worth({ package: 'basic' }, 2), JSON.stringify(r.rows || r.error));
  await c.query(`update store_private set listing_limit = 20 where store_id = ${ST}`);

  // changing the plan: dearer starts now (Stripe charged the rest of the month), cheaper with the next month
  r = await as('service', `select store_plan_change(${ST}, 'premium', 20) p`); ok('dealers: the same plan is no change', r.error?.includes('plan_same'), r.error);
  r = await as('service', `select store_plan_change(${ST}, 'lite', 10, true) p`); let PC = r.rows?.[0]?.p || {};
  ok('dealers: checking a change first says when it starts and what it costs, changing nothing', PC.when === 'next' && Number(PC.price) === 473 && Number(PC.from_price) === 3256 && PC.used === 1 && PC.over === 0,
    JSON.stringify(PC));
  r = await as('service', `select store_plan_change(${ST}, 'lite', 10) p`); PC = r.rows?.[0]?.p || {};
  q = await c.query(`select p.plan, p.next_plan, p.next_limit, p.next_from = s.paid_until - interval '3 days' at_end from store_private p join stores s on s.id = p.store_id where p.store_id = ${ST}`);
  ok('dealers: cheaper waits for the end of the month paid for', PC.when === 'next' && q.rows[0].plan === 'premium' && q.rows[0].next_plan === 'lite' && q.rows[0].next_limit === 10 && q.rows[0].at_end === true,
    JSON.stringify([PC, q.rows]));
  r = await as('service', `select store_plan_change(${ST}, 'premium', 20) p`); q = await c.query(`select next_plan from store_private where store_id = ${ST}`);
  ok('dealers: choosing the plan it has takes back the change waiting', r.rows?.[0]?.p?.when === 'kept' && q.rows[0].next_plan === null, JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('service', `select store_plan_change(${ST}, 'ultimate', 30) p`); LT = await lot(L1);
  ok('dealers: dearer starts now, and the listings it covers move up with it', r.rows?.[0]?.p?.when === 'now' && Number(r.rows[0].p.price) === 7029 && LT.dealer_tier === 'ultimate'
    && LT.promo_rank === 5 && LT.package === 'premium', JSON.stringify([r.rows || r.error, LT]));
  r = await as('service', `select record_store_payment(${ST}, 1200, 'in_dee_part', now(), now() + interval '20 days', null, 'sub_dee', true) id`);
  q = await c.query(`select plan, listing_limit, part from store_payments where stripe_invoice = 'in_dee_part'`);
  ok('dealers: the rest of the month, charged by Stripe, is kept as a part of a month on the new plan', q.rows[0]?.plan === 'ultimate' && q.rows[0].listing_limit === 30 && q.rows[0].part === true,
    JSON.stringify(q.rows));

  // a Lite package (from its next month), and a listing that wants more than Lite gives: the payment is for the rest
  await as('service', `select store_plan_change(${ST}, 'lite', 10)`);
  await c.query(`update store_private set next_from = now() - interval '1 hour' where store_id = ${ST}`);
  r = await as('service', `select record_store_payment(${ST}, 473, 'in_dee_2', now(), now() + interval '30 days', null, 'sub_dee') id`); LT = await lot(L1);
  q = await c.query(`select plan, listing_limit from store_payments where stripe_invoice = 'in_dee_2'`);
  ok("dealers: the cheaper plan starts with its month's payment, and what it covers moves down with it", q.rows[0]?.plan === 'lite' && q.rows[0].listing_limit === 10
    && LT.dealer_tier === 'lite' && LT.package === 'basic' && LT.promo_rank === 1 && Number(LT.paid) === await worth({ package: 'basic' }, 6), JSON.stringify([q.rows, LT]));
  r = await as('DL', `select listing_quote(${L2}, '{"package": "premium"}'::jsonb) q`); const Q2 = r.rows?.[0]?.q || {};
  const premium2 = await worth({ package: 'premium' }, 2), basic2 = await worth({ package: 'basic' }, 2);
  ok('dealers: on Lite, Premium costs the difference', Q2.due === premium2 - basic2 && Q2.covered?.tier === 'lite', JSON.stringify(Q2));
  r = await as('service', `select record_listing_fee(${L2}, '${U.DL}', ${premium2 - basic2}, 'pi_dee_l2', '{"package": "premium"}'::jsonb) id`); LT = await lot(L2);
  q = await c.query(`select string_agg(kind || ':' || trim_scale(amount) || ':' || coalesce(dealer, '-'), ' ' order by id) f, (select count(*)::int from ledger_journals where source = 'listing_fee' and lot_id = ${L2}) j
    from listing_fees where lot_id = ${L2}`);
  ok("dealers: paying the difference records the package's credit beside it; only the payment is in the books", q.rows[0].f === `fee:${premium2 - basic2}:- credit:${basic2}:lite` && q.rows[0].j === 1
    && LT.package === 'premium' && LT.dealer_tier === 'lite' && LT.promo_rank === 4 && Number(LT.paid) === premium2, JSON.stringify([q.rows, LT]));
  r = await live(L2);

  // the clock: a covered asking price that's due to end runs on while the package does
  await c.query(`update lots set ends_at = now() + interval '2 hours' where id = ${L1}`);
  r = await as('service', `select dealer_sweep() s`); LT = await lot(L1);
  ok("dealers: a covered asking price doesn't need relisting", r.rows?.[0]?.s?.renewed === 1 && new Date(LT.ends_at) > new Date(Date.now() + 89 * 86400000) && LT.status === 'live',
    JSON.stringify([r.rows || r.error, LT]));
  const L3 = await mkd({ method: 'classified', asking: 9000 }); await as('service', `select apply_listing_plan(${L3}, '${U.DL}', null)`); await live(L3);
  const L4 = await mkd({ method: 'classified', asking: 9500 }); await as('service', `select apply_listing_plan(${L4}, '${U.DL}', null)`);

  // fewer listings from a plan's next month: those not up yet first, then the newest asking price comes down; auctions run on
  await c.query(`update store_private set next_plan = 'lite', next_limit = 2, next_from = now() - interval '1 minute' where store_id = ${ST}`);
  r = await as('service', `select dealer_sweep() s`);
  const [a1, a2, a3, a4] = [await lot(L1), await lot(L2), await lot(L3), await lot(L4)];
  q = await c.query(`select status from listing_fees where lot_id = ${L4} and dealer is not null`);
  ok('dealers: over a lower number, the one not up yet stops being covered first (Basic again, its credit no longer counting)', a4.status === 'draft' && a4.dealer_tier === null && a4.package === 'basic'
    && a4.ok === false && q.rows[0]?.status === 'refunded', JSON.stringify([a4, q.rows]));
  ok('dealers: then the newest asking price comes down, the rest still covered', a3.status === 'cancelled' && a3.dealer_tier === null && a1.status === 'live' && a1.dealer_tier === 'lite'
    && a2.status === 'live' && a2.dealer_tier === 'lite' && r.rows?.[0]?.s?.changed === 1, JSON.stringify([r.rows || r.error, a1, a2, a3]));
  r = await as('DL', `select seller_lot_ended(${L3}) e`); ok('dealers: My listings says the package stopped covering it', r.rows?.[0]?.e === 'package', JSON.stringify(r.rows || r.error));
  q = await c.query(`select body from notifications where user_id = '${U.DL}' and title = 'Your dealer package has changed'`);
  ok('dealers: the dealer is told what came down', q.rows[0]?.body === 'Your Lite dealer package covers 2 listings at once now, so 1 asking-price listing it covered came down. Your auctions run on until they close.',
    JSON.stringify(q.rows));

  // the package ends: the asking prices it covered come down, its auctions run on as they were paid for, one notice
  await c.query(`update stores set paid_until = now() - interval '1 minute' where id = ${ST}`);
  r = await as('service', `select dealer_sweep() s`); const [e1, e2] = [await lot(L1), await lot(L2)];
  ok('dealers: when a package ends, the asking prices it covered come down', r.rows?.[0]?.s?.down === 1 && e1.status === 'cancelled' && e1.dealer_tier === null, JSON.stringify([r.rows || r.error, e1]));
  ok('dealers: and its auctions run on as they were paid for, its credit counting for nothing', e2.status === 'live' && e2.dealer_tier === null && e2.package === 'premium'
    && Number(e2.paid) === premium2 - basic2 && e2.promo_rank === 4, JSON.stringify(e2));
  q = await c.query(`select count(*)::int n, min(body) b from notifications where user_id = '${U.DL}' and title = 'Your dealer package has ended'`);
  ok('dealers: the dealer is told once', q.rows[0].n === 1 && q.rows[0].b?.startsWith('Your dealer package has ended, so the 1 asking-price listing it covered came down.'), JSON.stringify(q.rows));
  r = await as('service', `select dealer_sweep() s`); ok('dealers: once', r.rows?.[0]?.s?.down === 0 && r.rows[0].s.kept === 0, JSON.stringify(r.rows || r.error));
  q = await c.query(`select ledger_check() k`);
  ok('dealers: the books still add up', q.rows[0].k.unbalanced === 0 && q.rows[0].k.unposted === 0 && q.rows[0].k.members_off === 0, JSON.stringify(q.rows[0].k));
}

// ---------- the dealer dashboard (migration 76): views by the day, calls, the stock, similar listings, how quickly stock sells, the market ----------
{
  Object.assign(U, { DD: 'd6d6d6d6-0000-4000-8000-0000000000d6', DV: 'd7d7d7d7-0000-4000-8000-0000000000d7', DO: 'd8d8d8d8-0000-4000-8000-0000000000d8' });
  await c.query(`insert into auth.users (id, email) values ('${U.DD}', 'dan@x.example'), ('${U.DV}', 'viv@x.example'), ('${U.DO}', 'otto@x.example')`);
  const terms = `(select value->>'buyer_version' from settings where key = 'terms')`;
  await c.query(`update profiles set details_done=true, first_name='Dan', last_name='Dash', mobile='0491570002', mobile_verified=true, id_status='verified',
    company_name='Dash Floats Pty Ltd', abn='51824753556', terms_version=${terms} where id='${U.DD}'`);
  await c.query(`update profiles set details_done=true, first_name='Viv', last_name='Visitor', mobile='0491570003', mobile_verified=true, terms_version=${terms} where id='${U.DV}'`);
  await c.query(`update profiles set details_done=true, first_name='Otto', last_name='Other', terms_version=${terms} where id='${U.DO}'`);
  let r = await as('DD', `select store_save('{"slug":"dash-floats","name":"Dash Floats"}'::jsonb) id`);
  ok('dealer dashboard: a business with a store (any plan, approved or not) has one', Number(r.rows?.[0]?.id) > 0, JSON.stringify(r.rows || r.error));
  const day = async (k) => (await c.query(`select ((now() at time zone 'Australia/Brisbane')::date + $1::int)::text d`, [k])).rows[0].d;
  const T = await day(0);

  // the listings, as they are once live (or sold, or a draft), put in without the publishing triggers so their dates can be set
  await c.query(`set session_replication_role = replica`);
  const put = async (o) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    const pub = o.pub == null ? 'null' : `now() - interval '${o.pub} days'`;
    await c.query(`insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
        published_at, starts_at, ends_at, withdrawn_at, show_phone, take, registration, collect_from)
      values (${id}, '${o.status || 'live'}', '${o.title || '2018 Bloomfield Statesman'}', '${o.cat || 'horse-floats'}', 'two-horse', 2018, 'Bloomfield', 'Statesman', 'QLD', 'Rocklea', '4106',
        ${o.price ?? 15000}, ${o.method === 'auction' ? 'null' : (o.price ?? 15000)}, '${o.method || 'classified'}', '${o.seller || U.DD}',
        ${o.status === 'draft' ? 'null' : `'{"pay_mode": "direct"}'::jsonb`}, ${pub}, ${o.starts === false ? 'null' : pub}, now() + interval '30 days',
        ${o.gone == null ? 'null' : `now() - interval '${o.gone} days'`}, true, '${o.body || 'Two horse float, tidy, new tyres.'}', 'unregistered', 'seller')`);
    if (o.reason) await c.query(`insert into lot_private (lot_id, withdrawn_by, withdrawn_reason) values (${id}, '${o.seller || U.DD}', '${o.reason}')`);
    return id;
  };
  const views = async (id, from, to, n) => { for (let k = from; k <= to; k++) await c.query(`insert into lot_daily (lot_id, day, views) values ($1, $2::date, $3)`, [id, await day(k), n]); };
  // another seller's six floats like the dealer's, each seen twice a day for the last 10 days, and five sold 20 days after going live
  const others = [];
  for (let i = 0; i < 6; i++) { const id = await put({ seller: U.DO, pub: 10 }); others.push(id); await views(id, -10, -1, 2); }
  for (let i = 0; i < 5; i++) await put({ seller: U.DO, status: 'cancelled', pub: 23, gone: 3, reason: 'Sold' });
  // the dealer's: one doing well, one not, one too new to compare, an aged auction of a boat, one nearly aged, a draft, one sold and a draft deleted
  const A = await put({ pub: 10, price: 16000 }); await views(A, -10, -1, 6); await views(A, -40, -40, 7);
  const B = await put({ pub: 10, price: 14000 }); await views(B, -10, -1, 1);
  const C = await put({ pub: 1, price: 12000 });
  const D = await put({ pub: 70, cat: 'boats', method: 'auction', price: 60000, title: '2012 Haines Hunter 600R' });
  const E = await put({ pub: 50, price: 15500 });
  const F = await put({ status: 'draft' });
  const G = await put({ status: 'cancelled', pub: 14, gone: 2, reason: 'Sold' });
  const H = await put({ status: 'cancelled', starts: false });
  await c.query(`set session_replication_role = origin`);

  // views by the day: counted as each view is, a draft's never
  await as('service', `select bump_view(${A})`); await as('service', `select bump_view(${F})`);
  let q = await c.query(`select (select views from lot_daily where lot_id = ${A} and day = '${T}') a, (select count(*)::int from lot_daily where lot_id = ${F}) f, (select views from lots where id = ${A}) total`);
  ok("dealer dashboard: a listing's views are counted by Brisbane's day as each is, a draft's never", q.rows[0].a === 1 && q.rows[0].f === 0 && q.rows[0].total === 1, JSON.stringify(q.rows));

  // calls: a member shown the number, once a listing a day; the seller looking at their own isn't one
  r = await as('DV', `select lot_phone(${A}) p`); await as('DV', `select lot_phone(${A})`); await as('DD', `select lot_phone(${A})`);
  q = await c.query(`select count(*)::int n, min(member::text) m from lot_calls where lot_id = ${A}`);
  ok('dealer dashboard: a member shown the number is a call, once a listing a day; the seller looking at their own is not', r.rows?.[0]?.p?.phone === '0491570002' && q.rows[0].n === 1
    && q.rows[0].m === U.DV, JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('DV', `select * from lot_calls`); ok('dealer dashboard: nobody reads the calls or the daily views directly', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('DD', `select * from lot_daily`); ok('dealer dashboard: not even the seller', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));

  // the other leads, now and in the 30 days before
  await c.query(`insert into lot_enquiries (lot_id, buyer_id) values (${A}, '${U.DV}'), (${A}, '${U.DV}')`);
  await c.query(`insert into lot_questions (lot_id, user_id, question) values (${A}, '${U.DV}', 'Does it come with a spare wheel?')`);
  await c.query(`insert into watchlist (user_id, lot_id) values ('${U.DV}', ${A})`);
  await c.query(`insert into watchlist (user_id, lot_id, created_at) values ('${U.DO}', ${B}, now() - interval '40 days')`);
  await c.query(`set session_replication_role = replica`);
  await c.query(`insert into bids (lot_id, bidder_id, amount) values (${D}, '${U.DV}', 60500), (${D}, '${U.DV}', 61000)`);
  await c.query(`insert into offers (lot_id, user_id, amount) values (${D}, '${U.DV}', 55000)`);
  await c.query(`set session_replication_role = origin`);
  await c.query(`insert into web_events (kind, path, page, lot_id, visitor, source, device, region) values
    ('view', '/lot/${A}', 'lot', ${A}, 'dd-v1', 'google', 'mobile', 'QLD'), ('view', '/lot/${A}', 'lot', ${A}, 'dd-v2', 'direct', 'desktop', 'NSW'),
    ('view', '/stores/dash-floats', 'other', null, 'dd-v1', 'google', 'mobile', 'QLD')`);

  // each night: similar listings and what buyers looked at, for the day before
  r = await as('DD', `select dealer_numbers_fill() x`); ok("dealer dashboard: only the clock works out the night's numbers", !!r.error, r.error);
  r = await as('service', `select dealer_numbers_fill() x`); const Y = await day(-1);
  q = await c.query(`select listings, views::numeric v, sold, days_to_sell::numeric d, photos, words from market_benchmarks where day = '${Y}' and category = 'horse-floats' and band = 2`);
  ok("dealer dashboard: similar listings (the same category and price band, up 3 days or more): the middle views a day, and the middle days to sell over the year",
    r.rows?.[0]?.x?.day === Y && q.rows[0]?.listings === 9 && Number(q.rows[0].v) === 2 && q.rows[0].sold === 6 && Number(q.rows[0].d) === 20 && q.rows[0].photos === 0 && q.rows[0].words === 6,
    JSON.stringify([r.rows || r.error, q.rows]));
  q = await c.query(`select views, watches from market_demand where day = '${Y}' and category = 'horse-floats' and band = 2 and make = 'Bloomfield' and model = 'Statesman'`);
  ok('dealer dashboard: what buyers looked at, by make and model', q.rows[0]?.views === 19 && q.rows[0].watches === 0, JSON.stringify(q.rows));

  // the dashboard: the period's numbers against the days before, each day's, the store, the stock and the audience
  r = await as('DD', `select dealer_dashboard(30) d`); const DB = r.rows?.[0]?.d || {};
  const t = DB.totals || {}, w = DB.was || {};
  ok("dealer dashboard: the last 30 days' views and leads", t.views === 71 && t.calls === 1 && t.emails === 2 && t.questions === 1 && t.watchers === 1 && t.bidders === 1
    && t.offers === 1 && t.sold === 1 && Number(t.sold_value) === 15000 && t.store_views === 1, JSON.stringify(t));
  ok('dealer dashboard: against the 30 days before', w.views === 7 && w.watchers === 1 && w.calls === 0 && w.store_views === 0, JSON.stringify(w));
  ok('dealer dashboard: each day of the 30', DB.daily?.length === 30 && DB.daily[29].day === T && DB.daily[29].views === 1 && DB.daily[29].calls === 1 && DB.daily[19].views === 7
    && DB.period?.from === await day(-29) && DB.before?.to === await day(-30), JSON.stringify([DB.period, DB.before, DB.daily?.slice(18, 21), DB.daily?.[29]]));
  ok("dealer dashboard: the stock: live, drafts, aged (up 60 days or more) and nearly aged (45 or more)", DB.stock?.live === 5 && DB.stock.drafts === 1 && DB.stock.aged === 1
    && DB.stock.soon === 1 && DB.stock.aged_days === 60 && DB.stock.soon_days === 45, JSON.stringify(DB.stock));
  ok('dealer dashboard: the store on its own plan, and who looked from where (never who)', DB.store?.name === 'Dash Floats' && DB.store.plan === 'store' && DB.audience?.views === 2
    && DB.audience.visitors === 2 && DB.audience.regions?.QLD === 1 && DB.audience.sources?.google === 1 && DB.audience.devices?.desktop === 1, JSON.stringify([DB.store, DB.audience]));
  r = await as('DD', `select dealer_dashboard(8) d`); ok('dealer dashboard: 7, 14, 30 or 90 days', r.error?.includes('dealer_days'), r.error);
  r = await as('DV', `select dealer_dashboard(30) d`); ok('dealer dashboard: a member without a store has none', r.error?.includes('no_store'), r.error);
  r = await as('anon', `select dealer_dashboard(30) d`); ok('dealer dashboard: closed to visitors', r.error?.includes('permission denied'), r.error);

  // the stock: drafts, live and those ended lately, each with its numbers and how it's doing against similar listings
  r = await as('DD', `select dealer_stock(30) s`); const S = r.rows?.[0]?.s || []; const row = (id) => S.find((x) => x.id === id) || {};
  ok("dealer dashboard: the stock is every listing but a deleted draft (another seller's never)", S.length === 7 && !S.some((x) => x.id === H || others.includes(x.id))
    && row(F).status === 'draft' && row(G).ended === 'sold' && S[S.length - 1].id === G, JSON.stringify(S.map((x) => [x.id, x.status])));
  ok("dealer dashboard: each listing's numbers for the period", row(A).views === 61 && row(A).views_total === 1 && row(A).calls === 1 && row(A).emails === 2 && row(A).questions === 1
    && row(A).watchers === 1 && row(A).age === 10 && row(A).words === 6 && row(D).bidders === 1 && row(D).offers === 1, JSON.stringify([row(A), row(D)]));
  ok('dealer dashboard: aged and nearly aged', row(D).aged === 'aged' && row(D).age === 70 && row(E).aged === 'soon' && row(A).aged === null, JSON.stringify([row(D).aged, row(E).aged, row(A).aged]));
  ok('dealer dashboard: against similar listings: more views (a quarter more), fewer (a quarter fewer), too new, or too few to compare',
    row(A).rating?.is === 'above' && Number(row(A).rating.mine) === 6 && Number(row(A).rating.similar) === 2 && row(A).rating.listings === 9
    && row(B).rating?.is === 'below' && row(E).rating?.is === 'below' && row(C).rating?.why === 'new' && row(D).rating?.why === 'few' && row(G).rating === null,
    JSON.stringify([row(A).rating, row(B).rating, row(C).rating, row(D).rating, row(E).rating]));

  // the market: how quickly its stock sells against similar listings, what buyers searched for and looked at
  await c.query(`insert into metric_values (day, metric, dim, value) values ('${Y}', 'search_terms', 'q:Horse floats in Queensland', 4), ('${Y}', 'search_terms', 'q:Boats under $20,000', 2)`);
  r = await as('DD', `select dealer_market(30) m`); const M = r.rows?.[0]?.m || {};
  const fl = (M.sell?.rows || []).find((x) => x.category === 'horse-floats' && x.band === 2) || {};
  ok("dealer dashboard: how quickly the dealer's stock sells, against similar listings (5 sales or more)", M.sell?.sold === 1 && Number(M.sell.days) === 12 && fl.sold === 1
    && Number(fl.days) === 12 && fl.market_sold === 6 && Number(fl.market_days) === 20 && fl.range?.lo === 10000 && fl.range.hi === 19999, JSON.stringify(M.sell));
  ok('dealer dashboard: what buyers searched for (3 searches or more), and the makes, models and price bands they looked at in its categories',
    M.searches?.some((x) => x.term === 'Horse floats in Queensland' && x.n === 4) && !M.searches.some((x) => x.term === 'Boats under $20,000')
    && M.makes?.[0]?.make === 'Bloomfield' && M.makes[0].views === 19 && M.bands?.some((x) => x.category === 'horse-floats' && x.band === 2 && x.views === 19)
    && M.categories?.join() === 'boats,horse-floats' && M.bench_day === Y, JSON.stringify(M));
  q = await c.query(`select dealer_price_band(4999) a, dealer_price_band(5000) b, dealer_price_band(150000) c, dealer_price_band(null) d, dealer_band_range(0) e, dealer_band_range(7) f`);
  ok('dealer dashboard: the price bands', q.rows[0].a === 0 && q.rows[0].b === 1 && q.rows[0].c === 7 && q.rows[0].d === null && q.rows[0].e.hi === 4999 && q.rows[0].f.lo === 100000
    && q.rows[0].f.hi === null, JSON.stringify(q.rows));

  // the spreadsheet: the database's own cells
  r = await as('DD', `select dealer_stock_csv(30) x`); const X = r.rows?.[0]?.x || {};
  const xr = (id) => (X.rows || []).find((x) => x[0] === String(id)) || [];
  ok('dealer dashboard: the stock as a spreadsheet', X.name === `tyrebiter-stock-${T}.csv` && X.head?.length === 19 && X.head[1] === 'Stock number' && X.head[7] === 'Views (last 30 days)' && X.rows?.length === 7
    && xr(G)[3] === 'Sold' && xr(A)[18] === 'More views than similar listings' && xr(D)[4] === 'Auction' && xr(F)[3] === 'Draft' && xr(C)[18] === 'Too new to compare'
    && xr(A)[1] === '', JSON.stringify(X).slice(0, 1500));

  // the menu: me() says who has a store
  r = await as('DD', `select me()->'has_store' a`); const r2 = await as('DV', `select me()->'has_store' a`);
  ok('dealer dashboard: me() says whether the member has a store', r.rows?.[0]?.a === true && r2.rows?.[0]?.a === false, JSON.stringify([r.rows, r2.rows]));
}

// ---------- stock uploads and dealer feeds (migration 77): a business's file brought in, its listings matched by their stock numbers ----------
{
  Object.assign(U, { DS: 'e7e7e7e7-0000-4000-8000-0000000000e7' });
  await c.query(`insert into auth.users (id, email) values ('${U.DS}', 'stella@x.example')`);
  await c.query(`update profiles set details_done=true, first_name='Stella', last_name='Stock', mobile='0491570009', mobile_verified=true, id_status='verified',
    company_name='Stella Motors Pty Ltd', abn='51824753556', terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id='${U.DS}'`);
  { const t0 = await as('DS', `select topup_start(10, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_auth_DS')`); }
  const V = (await c.query(`select value->>'seller_version' v from settings where key = 'terms'`)).rows[0]?.v || 'v';
  const ACKS = `array['stock','price','duties','true','handover']`;
  const row = (o = {}) => JSON.stringify({ method: 'classified', asking_price: o.price ?? 25000, near_offer: false, show_phone: true, category: 'cars', kind: o.kind || 'ute',
    vehicle_type: 'ute', backdrop: 'sky', title: o.title || '2019 Toyota HiLux SR5', subtitle: null, take: 'One owner, full service history, new tyres and a tow bar.',
    condition: null, make: 'Toyota', model: o.model || 'HiLux', variant: 'SR5', year: 2019, odometer: 84500, hours: null, transmission: 'auto', fuel: 'diesel', colour: null,
    engine_cc: null, gvm_kg: null, berths: null, length_m: null, lams: null, registration: 'unregistered', rego_plate: null, rego_state: null, rego_expiry: null,
    suburb: 'Eagle Farm', state: o.state || 'QLD', postcode: '4009', start_price: o.price ?? 25000, buy_now_price: null, run_days: null, end_hour: null, pickup: 'allowed',
    shipping: [], ship_arrange: false, pay_methods: ['bank'], pay_note: null });

  // nobody but the server reads or runs any of it
  let r = await as('DS', `select * from stock_feeds`); const r1 = await as('DS', `select * from stock_imports`); const r2 = await as('DS', `select * from stock_photos`);
  ok('stock uploads: the settings, files and photos are the server\'s alone', [r, r1, r2].every((x) => !!x.error || (x.rows || []).length === 0), JSON.stringify([r, r1, r2]));
  r = await as('DS', `select stock_store('${U.DS}', 'v') s`); ok('stock uploads: a member can\'t run its functions', !!r.error, r.error);
  r = await as('anon', `select stock_feed_by_key('x') s`); ok('stock uploads: nor can a visitor', !!r.error, r.error);

  // a business with a store but no dealer package can't; with one, the settings come first
  r = await as('service', `select stock_store('${U.DS}', '${V}') s`); ok('stock uploads: no store', r.rows?.[0]?.s?.cant === 'no_store', JSON.stringify(r.rows || r.error));
  r = await as('DS', `select store_save('{"slug":"stella-motors","name":"Stella Motors","dealer_licence":"3402222","dealer_licence_state":"QLD"}'::jsonb) id`); const ST = Number(r.rows?.[0]?.id);
  await as('ADM', `select admin_store(${ST}, 'approve')`); await as('ADM', `select admin_store(${ST}, 'licence_ok')`);
  r = await as('service', `select stock_store('${U.DS}', '${V}') s`); ok('stock uploads: a store not yet paid for isn\'t on show', r.rows?.[0]?.s?.cant === 'not_live' && r.rows[0].s.live === false, JSON.stringify(r.rows));
  await as('DS', `select store_plan_set('lite', 10) p`);
  await as('service', `select record_store_payment(${ST}, 473, 'in_stella_1', now(), now() + interval '30 days', 'cus_stella', 'sub_stella') id`);
  r = await as('service', `select stock_store('${U.DS}', '${V}') s`); let S = r.rows?.[0]?.s || {};
  ok('stock uploads: with a package, its GST answer is wanted first', S.cant === 'gst' && S.package === true && S.tier === 'lite' && S.limit === 10 && S.used === 0, JSON.stringify(S));
  r = await as('service', `select stock_settings_save('${U.DS}', 'Eagle Farm', 'QLD', '4009', true, true, null, null, '${V}') s`);
  ok('stock uploads: then its declarations', r.rows?.[0]?.s?.cant === 'acks', JSON.stringify(r.rows || r.error));
  r = await as('service', `select stock_settings_save('${U.DS}', 'Eagle Farm', 'QLD', '4009', true, true, 'https://dms.example/stella.csv', ${ACKS}, '${V}') s`); S = r.rows?.[0]?.s || {};
  ok('stock uploads: settings done, nothing stops it', S.cant === null && S.settings?.acks_version === V && S.settings.feed_url === 'https://dms.example/stella.csv', JSON.stringify(S));
  r = await as('service', `select stock_settings_save('${U.DS}', 'Eagle Farm', 'QLD', '4009', true, true, 'http://dms.example/stella.csv', null, '${V}') s`);
  ok('stock uploads: a feed is read from an https address only', !!r.error, r.error);
  r = await as('service', `select stock_store('${U.DS}', 'an older version') s`); ok('stock uploads: declarations accepted at an older version are asked for again', r.rows?.[0]?.s?.cant === 'acks', JSON.stringify(r.rows));

  // one at a time for a business
  r = await as('service', `select stock_import_start(${ST}, '${U.DS}', '${U.DS}', 'upload', 'stock.csv', false, '[]'::jsonb, '{}'::jsonb, '[]'::jsonb, null, null) id`); const IM = Number(r.rows?.[0]?.id);
  r = await as('service', `select stock_import_start(${ST}, '${U.DS}', '${U.DS}', 'upload', 'again.csv', false, '[]'::jsonb, '{}'::jsonb, '[]'::jsonb, null, null) id`);
  ok('stock uploads: one file at a time', r.error?.includes('stock_running'), r.error);
  r = await as('service', `select stock_import_claim(${IM}) c`); const r3 = await as('service', `select stock_import_claim(${IM}) c`);
  ok('stock uploads: a file is worked on by one at a time (its lease)', r.rows?.[0]?.c?.id === IM && r3.rows?.[0]?.c === null, JSON.stringify([r.rows, r3.rows]));

  // a row without photos: listed, covered, live straight away, with the business's declarations recorded for it
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'U1', $1::jsonb, '{}') a`, [row()]); const A1 = r.rows?.[0]?.a || {};
  let q = await c.query(`select l.status, l.stock_ref, l.dealer_tier, l.gst_status, l.seller_type, l.method, l.title, a.version, a.acknowledgements::text acks, a.owner_type, a.abn,
    (select count(*)::int from listing_fees f where f.lot_id = l.id and f.dealer = 'lite') credit from lots l join seller_agreements a on a.lot_id = l.id where l.id = $1`, [A1.id]);
  ok('stock uploads: a new listing from a file is live straight away without photos, covered by the package, its declarations kept', A1.state === 'live' && q.rows[0]?.status === 'live'
    && q.rows[0].stock_ref === 'U1' && q.rows[0].dealer_tier === 'lite' && q.rows[0].gst_status === 'inc' && q.rows[0].seller_type === 'business' && q.rows[0].method === 'classified'
    && q.rows[0].version === `stock-${V}` && q.rows[0].acks === '{stock,price,duties,true,handover}' && q.rows[0].owner_type === 'company' && q.rows[0].abn === '51824753556'
    && q.rows[0].credit === 1, JSON.stringify([A1, q.rows]));
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'u1', $1::jsonb, '{}') a`, [row()]); ok('stock uploads: one open listing a stock number (any case)', r.error?.includes('stock_listed'), r.error);
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'U9', $1::jsonb, '{}') a`, [JSON.stringify({ ...JSON.parse(row()), method: 'auction' })]);
  ok('stock uploads: a file never lists an auction', r.error?.includes('stock_row'), r.error);

  // a row with photos waits for them; the clock brings each in, and the listing goes live once none are left
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'U2', $1::jsonb, array['https://img.example/u2-1.jpg', 'https://img.example/u2-2.jpg']) a`, [row({ model: 'Corolla', kind: 'hatch' })]);
  const A2 = r.rows?.[0]?.a || {};
  ok('stock uploads: one with photos waits for them, a draft holding its place in the package', A2.state === 'photos'
    && (await c.query(`select status from lots where id = ${A2.id}`)).rows[0].status === 'draft' && Number((await c.query(`select dealer_used('${U.DS}') n`)).rows[0].n) === 2, JSON.stringify(A2));
  r = await as('service', `select stock_photo_claim(10) p`); const PH = r.rows?.[0]?.p || [];
  ok('stock uploads: the clock claims the photos waiting', PH.length === 2 && PH[0].url === 'https://img.example/u2-1.jpg' && PH[0].tries === 1, JSON.stringify(PH));
  r = await as('service', `select stock_photo_claim(10) p`); ok('stock uploads: a photo being fetched isn\'t claimed twice', (r.rows?.[0]?.p || []).length === 0, JSON.stringify(r.rows));
  r = await as('service', `select stock_photo_done(${PH[0].id}, '${A2.id}/one.jpg', null) d`);
  ok('stock uploads: a photo in is the listing\'s, with where it came from', (await c.query(`select source_url, sort from lot_photos where lot_id = ${A2.id}`)).rows[0]?.source_url === 'https://img.example/u2-1.jpg'
    && r.rows?.[0]?.d?.state === null, JSON.stringify(r.rows || r.error));
  r = await as('service', `select stock_photo_done(${PH[1].id}, null, 'unreachable') d`);
  ok('stock uploads: one that didn\'t answer is tried again later', r.rows?.[0]?.d?.retry === true, JSON.stringify(r.rows));
  await c.query(`update stock_photos set tries = 3 where id = ${PH[1].id}`);
  r = await as('service', `select stock_photo_done(${PH[1].id}, null, 'unreachable') d`);
  q = await c.query(`select status, (select status from stock_photos where id = ${PH[1].id}) ps, (select why from stock_photos where id = ${PH[1].id}) why from lots where id = ${A2.id}`);
  ok('stock uploads: three tries, then it\'s left out, and the listing goes live', r.rows?.[0]?.d?.state === 'live' && q.rows[0].status === 'live' && q.rows[0].ps === 'failed'
    && q.rows[0].why === 'unreachable', JSON.stringify([r.rows, q.rows]));
  r = await as('service', `select stock_photo_done(${PH[0].id}, '${A2.id}/again.jpg', null) d`);
  ok('stock uploads: a photo answered twice: the second copy is removed', r.rows?.[0]?.d?.remove === `${A2.id}/again.jpg`, JSON.stringify(r.rows));

  // a change: a live listing through the seller's own edit, the photos as the file now lists them
  r = await as('service', `select stock_change(${IM}, '${U.DS}', ${A2.id}, $1::jsonb, array['https://img.example/u2-3.jpg', 'https://img.example/u2-1.jpg']) x`, [row({ model: 'Corolla', kind: 'hatch', price: 23500 })]);
  q = await c.query(`select asking_price::numeric p, stock_photo_urls::text u, (select string_agg(url || ':' || sort, ',' order by sort) from stock_photos where lot_id = ${A2.id} and status = 'waiting') w,
    (select string_agg(source_url || ':' || sort, ',') from lot_photos where lot_id = ${A2.id}) k from lots where id = ${A2.id}`);
  ok('stock uploads: a change from the file is the seller\'s own edit; the photos it still lists keep their place in its order, the new one is fetched',
    Number(q.rows[0].p) === 23500 && q.rows[0].u === '{https://img.example/u2-3.jpg,https://img.example/u2-1.jpg}' && q.rows[0].w === 'https://img.example/u2-3.jpg:0'
    && q.rows[0].k === 'https://img.example/u2-1.jpg:1', JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('service', `select stock_change(${IM}, '${U.DS}', ${A2.id}, $1::jsonb, null) x`, [row({ model: 'Corolla', kind: 'hatch', state: 'NSW' })]);
  ok('stock uploads: what it was listed under stays (its state)', r.error?.includes('edit_state'), r.error);

  // taken down: marked sold in the file, or no longer in it; the stock numbers a file can list again
  r = await as('service', `select stock_down(${IM}, '${U.DS}', ${A1.id}, false) d`);
  q = await c.query(`select l.status, l.stock_ended is not null e, p.withdrawn_reason w, p.withdrawn_by = l.seller_id mine from lots l join lot_private p on p.lot_id = l.id where l.id = ${A1.id}`);
  ok('stock uploads: one no longer in the file comes down, said so', r.rows?.[0]?.d?.ok === true && q.rows[0].status === 'cancelled' && q.rows[0].e === true
    && q.rows[0].w === 'Not in the stock file' && q.rows[0].mine === true, JSON.stringify(q.rows));
  r = await as('DS', `select seller_end_listing(${A2.id}, 'sold') x`);
  r = await as('service', `select stock_ended('${U.DS}', 30) e`); const E = r.rows?.[0]?.e || {};
  ok('stock uploads: one marked sold by hand isn\'t listed again by a file; one a file took down is', E.u2?.by === 'sold' && !E.u1, JSON.stringify(E));
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'U1', $1::jsonb, '{}') a`, [row()]);
  ok('stock uploads: a stock number a file took down can be listed again', r.rows?.[0]?.a?.state === 'live', JSON.stringify(r.rows || r.error));

  // no room left: nothing kept; drafts never listed go as a deleted draft does
  await c.query(`update store_private set listing_limit = 1 where store_id = ${ST}`);
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'U3', $1::jsonb, '{}') a`, [row({ model: 'Yaris', kind: 'hatch' })]);
  ok('stock uploads: with no room left in the package, nothing is kept', r.error?.includes('stock_full')
    && Number((await c.query(`select count(*) n from lots where seller_id = '${U.DS}' and stock_ref = 'U3'`)).rows[0].n) === 0, r.error);
  await c.query(`update store_private set listing_limit = 10 where store_id = ${ST}`);
  r = await as('service', `select stock_add(${IM}, '${U.DS}', 'U4', $1::jsonb, array['https://img.example/u4.jpg']) a`, [row({ model: 'Camry', kind: 'sedan' })]); const A4 = r.rows?.[0]?.a || {};
  r = await as('service', `select stock_down(${IM}, '${U.DS}', ${A4.id}, false) d`);
  q = await c.query(`select status, withdrawn_at, (select status from stock_photos where lot_id = ${A4.id}) ps from lots where id = ${A4.id}`);
  ok('stock uploads: one never listed is cancelled with nothing to fetch', q.rows[0].status === 'cancelled' && q.rows[0].withdrawn_at === null && q.rows[0].ps === 'dropped', JSON.stringify(q.rows));

  // its progress, its view for the owner, and done
  await as('service', `select stock_import_step(${IM}, 3, '{"added": 2, "down": 1}'::jsonb, '[{"n": 4, "ref": "U3", "why": "Waiting"}]'::jsonb, false)`);
  await as('service', `select stock_import_step(${IM}, 4, '{"added": 1}'::jsonb, '[]'::jsonb, true)`);
  r = await as('service', `select stock_import_view('${U.DS}', ${IM}) v, stock_import_view('${U.DD}', ${IM}) w, stock_imports_recent('${U.DS}') x`);
  const IV = r.rows?.[0]?.v || {};
  ok('stock uploads: its owner sees its progress (nobody else does)', IV.status === 'done' && IV.result?.added === 3 && IV.result.down === 1 && IV.next === 4 && IV.problems?.length === 1
    && IV.photos?.failed?.length === 1 && IV.photos.failed[0].why === 'unreachable' && r.rows[0].w === null && r.rows[0].x?.[0]?.id === IM, JSON.stringify(r.rows));
  r = await as('service', `select stock_import_start(${ST}, '${U.DS}', null, 'pull', 'stella.csv', true, '[]'::jsonb, '{}'::jsonb, '[]'::jsonb, null, null) id`);
  ok('stock uploads: once it\'s done, the next can start', Number(r.rows?.[0]?.id) > IM, JSON.stringify(r.rows || r.error));

  // a feed: its key (kept as a hash), the feeds due to be read
  await as('service', `select stock_feed_key('${U.DS}', 'f00d', 'b1e5')`);
  r = await as('service', `select stock_feed_by_key('f00d') k, stock_feed_by_key('beef') n`);
  ok('stock uploads: a feed\'s key finds its business', r.rows?.[0]?.k?.seller === U.DS && r.rows[0].n === null, JSON.stringify(r.rows));
  r = await as('service', `select stock_feeds_due(1) d`);
  ok('stock uploads: a feed being brought in isn\'t read again', !(r.rows?.[0]?.d || []).some((f) => f.store === ST), JSON.stringify(r.rows));
  await c.query(`update stock_imports set status = 'done' where store_id = ${ST} and status = 'running'`);
  r = await as('service', `select stock_feeds_due(1) d`); const r4 = await as('service', `select stock_feed_pulled(${ST}, null)`); const r5 = await as('service', `select stock_feeds_due(1) d`);
  ok('stock uploads: a feed is read each hour', (r.rows?.[0]?.d || []).some((f) => f.store === ST && f.url === 'https://dms.example/stella.csv')
    && !(r5.rows?.[0]?.d || []).some((f) => f.store === ST), JSON.stringify([r.rows, r4.error, r5.rows]));

  // listing one again keeps its stock number, unless another open listing has it now
  const RL = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
  await c.query(`insert into lots (id, status, title, category, kind, state, suburb, postcode, start_price, method, seller_id, stock_ref, relisted_from, registration, collect_from)
    values (${RL}, 'draft', 'Copy', 'cars', 'ute', 'QLD', 'Eagle Farm', '4009', 1, 'classified', '${U.DS}', 'U1', ${A1.id}, 'unregistered', 'seller')`);
  q = await c.query(`select stock_ref from lots where id = ${RL}`);
  ok('stock uploads: a copy of a listing whose stock number is open again takes none', q.rows[0].stock_ref === null, JSON.stringify(q.rows));
  r = await as('service', `select stock_prune() p`); ok('stock uploads: the tidy-up runs', !!r.rows?.[0]?.p, JSON.stringify(r.rows || r.error));
}

// ---------- enquiry forms and the automatic reply (migration 79): a viewing, a trade-in, a copy, the watchlist, the business's reply ----------
{
  Object.assign(U, { BE: 'e7e7e7e7-0000-4000-8000-0000000000be' });
  await c.query(`insert into auth.users (id, email) values ('${U.BE}', 'bea@x.example')`);
  await c.query(`update profiles set first_name = 'Bea', last_name = 'Buyer', mobile = '0491570079', mobile_verified = true where id = '${U.BE}'`);
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const SNAME = (await c.query(`select name from stores where id = ${STD}`)).rows[0]?.name;
  const OTHER = Number((await c.query(`select l.id from lots l where l.status = 'live' and l.method = 'classified' and l.seller_id = '${U.DO}'
    and not exists (select 1 from stores s where s.owner_id = l.seller_id) order by l.id limit 1`)).rows[0]?.id || 0);
  ok('enquiry forms: a business\'s asking-price listing and a private seller\'s to try them on', LU1 > 0 && STD > 0 && OTHER > 0, JSON.stringify([LU1, STD, OTHER]));

  // the times, on the store's own clock (fixed times, so these never depend on when the test runs)
  const SAT = `'{"sat":["09:00","12:00"]}'::jsonb`, NOW = `'2027-01-01 22:00:00+00'::timestamptz`; // 9 am on Saturday 2 January in Melbourne
  let r = await as('service', `select store_viewing_days(${SAT}, 'VIC', ${NOW}) d`); const D = r.rows?.[0]?.d || [];
  ok('enquiry forms: the days and times offered: from an hour ahead, each half hour to the last before closing, 14 days', D.length === 2 && D[0].day === '2027-01-02'
    && D[0].times.join() === '10:00,10:30,11:00,11:30' && D[1].day === '2027-01-09' && D[1].times.join() === '09:00,09:30,10:00,10:30,11:00,11:30', JSON.stringify(D));
  r = await as('service', `select store_viewing_at(${SAT}, 'VIC', '2027-01-02', '09:30', ${NOW}) a, store_viewing_at(${SAT}, 'VIC', '2027-01-02', '09:00', ${NOW}) past,
    store_viewing_at(${SAT}, 'VIC', '2027-01-02', '12:00', ${NOW}) shut, store_viewing_at(${SAT}, 'VIC', '2027-01-16', '10:00', ${NOW}) far,
    store_viewing_at(${SAT}, 'VIC', '2027-01-03', '10:00', ${NOW}) sunday, store_viewing_at(${SAT}, 'VIC', '2027-01-09', '10:15', ${NOW}) quarter,
    store_viewing_at(${SAT}, 'VIC', '2027-02-30', '10:00', ${NOW}) bad`);
  let X = r.rows?.[0] || {};
  ok('enquiry forms: a time is one it offers, from half an hour ahead (a little leeway), never past, closing, after 13 days, a closed day or off the half hour',
    X.a?.toISOString() === '2027-01-01T22:30:00.000Z' && X.past === null && X.shut === null && X.far === null && X.sunday === null && X.quarter === null && X.bad === null,
    JSON.stringify(X));
  r = await as('service', `select store_open_now(${SAT}, 'VIC', ${NOW}) open, store_open_now(${SAT}, 'VIC', '2027-01-02 01:30:00+00') shut,
    store_open_now(null, 'VIC', ${NOW}) unset, enquiry_when('2027-01-02 00:30:00+00', 'VIC') w, enquiry_when('2027-01-02 00:30:00+00', 'ACT') act`);
  X = r.rows?.[0] || {};
  ok('enquiry forms: open or closed by its hours (no hours counts as open), and a time in words on its clock', X.open === true && X.shut === false && X.unset === true
    && X.w === 'Saturday 2 January at 11:30 am (Melbourne time)' && X.act === 'Saturday 2 January at 11:30 am (Canberra time)', JSON.stringify(X));
  // the automatic reply, word for word with fillReply() and replyBody() (tests/unit/dealers.test.mjs holds the same)
  r = await as('service', `select dealer_reply_body(dealer_reply_fill('Hi {first_name},\n\nThanks for asking about the {year} {make} {model}. {dealer} will be in touch.',
    '{"first_name":"Bea","listing":"2019 Toyota HiLux SR5","year":"2019","make":"Toyota","model":"HiLux","dealer":"Stella Motors"}'), 'Sam', 'Stella Motors', '07 3000 0000',
    'Eagle Farm', 'QLD', 'https://stella.example', '2019 Toyota HiLux SR5') b, dealer_reply_body('Thanks.', null, 'Stella Motors', null, null, null, null, 'Boat') bare`);
  X = r.rows?.[0] || {};
  ok('enquiry forms: the reply\'s words filled in and signed', X.b === 'Hi Bea,\n\nThanks for asking about the 2019 Toyota HiLux. Stella Motors will be in touch.\n\nSam\nStella Motors\n07 3000 0000\nEagle Farm, QLD\nhttps://stella.example\n\nThis is an automatic reply from Stella Motors to your email about their 2019 Toyota HiLux SR5 on Tyrebiter. Reply to this email to reach them.'
    && X.bare === 'Thanks.\n\nStella Motors\n\nThis is an automatic reply from Stella Motors to your email about their Boat on Tyrebiter. Reply to this email to reach them.', JSON.stringify(X));

  // nothing on the listing until the business turns the forms on; nobody but it reads or changes them
  r = await as('anon', `select lot_seller_card(${LU1}) s`);
  ok('enquiry forms: none on its listings until it turns them on', r.rows?.[0]?.s?.store?.name === SNAME && r.rows[0].s.store.forms === null, JSON.stringify(r.rows || r.error));
  r = await as('BE', `select send_enquiry(${LU1}, '', 'viewing', '{"day":"2027-01-02","time":"10:00"}') x`);
  ok('enquiry forms: no viewing request while its form is off', r.error?.includes('enquiry_form:'), r.error);
  r = await as('BE', `select send_enquiry(${LU1}, '', 'trade_in', null, '{"year":2015,"make":"Toyota","model":"Corolla"}') x`);
  ok('enquiry forms: nor a trade-in', r.error?.includes('enquiry_form:'), r.error);
  r = await as('BE', `select send_enquiry(${LU1}, 'Is it still for sale, please?', 'swap') x`); ok('enquiry forms: only its three kinds', r.error?.includes('enquiry_kind:'), r.error);
  r = await as('anon', `select store_forms() f`); ok('enquiry forms: the settings aren\'t a visitor\'s', !!r.error, r.error);
  r = await as('BE', `select store_forms() f`); ok('enquiry forms: nor a member\'s without a store', r.error?.includes('no_store'), r.error);
  r = await as('DS', `select store_forms() f`); let F = r.rows?.[0]?.f || {};
  ok('enquiry forms: the business\'s own, all off to start with', F.viewings === false && F.trade_ins === false && F.hours === null && F.reply?.on === false
    && F.email === 'stella@x.example' && F.store?.name === SNAME && F.store.live === true, JSON.stringify(F));
  r = await as('DS', `select * from store_private where store_id = ${STD}`);
  ok('enquiry forms: its reply is its own to read', (r.rows || []).length === 1, JSON.stringify(r.rows || r.error));
  r = await as('BE', `select reply_open from store_private where store_id = ${STD}`); ok('enquiry forms: and no one else\'s', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));

  // saved together, each part checked
  const save = (o) => as('DS', `select store_forms_save($1::jsonb) f`, [JSON.stringify(o)]);
  const ALL = { mon: ['00:00', '23:30'], tue: ['00:00', '23:30'], wed: ['00:00', '23:30'], thu: ['00:00', '23:30'], fri: ['00:00', '23:30'], sat: ['00:00', '23:30'], sun: ['00:00', '23:30'] };
  const REPLY = { on: true, name: 'Sam', email: 'Sales@Stella.example', subject: 'Thanks for your enquiry about the {listing}',
    open: 'Hi {first_name}, thanks for asking about the {year} {make} {model}.', closed: 'Hi {first_name}, we\'re closed: we\'ll be in touch when we open.' };
  r = await save({ viewings: true }); ok('enquiry forms: viewings need opening hours', r.error?.includes('store_forms:add your opening hours'), r.error);
  r = await save({ hours: { mon: ['17:00', '08:00'] } }); ok('enquiry forms: a day opens before it closes', r.error?.includes('store_forms:'), r.error);
  r = await save({ hours: { mon: ['08:15', '17:00'] } }); ok('enquiry forms: on the hour or half hour', r.error?.includes('store_forms:'), r.error);
  r = await save({ hours: { funday: ['08:00', '17:00'] } }); ok('enquiry forms: only the days of the week', r.error?.includes('store_forms:'), r.error);
  r = await save({ viewing_note: 'x'.repeat(301) }); ok('enquiry forms: what the viewing form says is up to 300 characters', r.error?.includes('store_forms:'), r.error);
  r = await save({ reply: { ...REPLY, subject: '' } }); ok('enquiry forms: a reply needs a subject and a message', r.error?.includes('store_forms:give your automatic reply'), r.error);
  r = await save({ reply: { ...REPLY, open: 'Hi {frist_name}' } }); ok('enquiry forms: a word it doesn\'t fill in is a mistake', r.error?.includes('{frist_name}'), r.error);
  r = await save({ reply: { ...REPLY, email: 'sales at stella' } }); ok('enquiry forms: replies go to a real email address', r.error?.includes('store_forms:'), r.error);
  r = await c.query(`update stores set hours = '{"tue":["12:00","09:00"]}' where id = ${STD}`).then(() => ({}), (e) => ({ error: e.message }));
  ok('enquiry forms: the table keeps hours that make sense', !!r.error, r.error);
  r = await save({ hours: { ...ALL, sun: null }, viewings: true, viewing_note: '  Test drives welcome 7 days.  ', trade_ins: true, reply: REPLY }); F = r.rows?.[0]?.f || {};
  ok('enquiry forms: saved together', F.viewings === true && F.trade_ins === true && F.viewing_note === 'Test drives welcome 7 days.' && F.hours?.mon?.join() === '00:00,23:30'
    && F.hours.sun === null && F.reply?.on === true && F.reply.email === 'sales@stella.example' && F.reply.name === 'Sam' && F.reply.subject === REPLY.subject, JSON.stringify(r.rows || r.error));
  r = await save({ hours: ALL, viewings: true, viewing_note: 'Test drives welcome 7 days.', trade_ins: true, reply: REPLY });
  r = await as('anon', `select lot_seller_card(${LU1}) s`); const FM = r.rows?.[0]?.s?.store?.forms || {};
  ok('enquiry forms: its listing shows them, with the days and times on its clock', FM.viewing === true && FM.trade_in === true && FM.note === 'Test drives welcome 7 days.'
    && FM.state === 'QLD' && FM.days?.length >= 13 && FM.days.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.day) && d.times.length > 0), JSON.stringify(r.rows || r.error));
  r = await as('anon', `select store_page((select slug from stores where id = ${STD})) p`); const SP = r.rows?.[0]?.p?.store || {};
  ok('enquiry forms: its page shows its hours and that it takes trade-ins, never its reply', SP.hours?.sat?.join() === '00:00,23:30' && SP.trade_ins === true
    && !('reply_open' in SP), JSON.stringify(SP));

  // a viewing request: the business gets it by email and in its inbox; Bea gets its reply and a copy, and it's on her watchlist
  const ask = FM.days[FM.days.length - 1];
  const open = (await as('service', `select store_open_now(hours, 'QLD') o from stores where id = ${STD}`)).rows?.[0]?.o;
  await c.query(`delete from watchlist where user_id = '${U.BE}'`);
  r = await as('BE', `select send_enquiry(${LU1}, '', 'viewing', $1::jsonb, null, true, true) x`, [JSON.stringify({ day: ask.day, time: ask.times[0] })]);
  ok('enquiry forms: Bea asks to see it, with her mobile and a copy', r.rows?.[0]?.x?.ok === true && r.rows[0].x.watched === true && r.rows[0].x.replied === true, JSON.stringify(r.rows || r.error));
  let q = await c.query(`select kind, viewing_at, viewing_state, phone, replied_at is not null replied, message, trade_in from dealer_leads where store_id = ${STD} and buyer_id = '${U.BE}'`);
  const WHEN = (await as('service', `select enquiry_when($1::timestamptz, 'QLD') w`, [q.rows[0]?.viewing_at])).rows?.[0]?.w;
  ok('enquiry forms: in its inbox, what and when, her mobile, and that its reply went', q.rows.length === 1 && q.rows[0].kind === 'viewing' && q.rows[0].viewing_state === 'QLD'
    && q.rows[0].phone === '0491 570 079' && q.rows[0].replied === true && q.rows[0].message === '' && q.rows[0].trade_in === null
    && WHEN?.startsWith(new Date(`${ask.day}T00:00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', timeZone: 'UTC' })), JSON.stringify([q.rows, WHEN]));
  q = await c.query(`select title, body from notifications where user_id = '${U.DS}' order by created_at desc limit 1`);
  ok('enquiry forms: the business\'s email says when, and that it isn\'t booked until they confirm', q.rows[0]?.title === 'Viewing request: 2019 Toyota HiLux SR5'
    && q.rows[0].body === `Bea would like to see your 2019 Toyota HiLux SR5 (listing ${LU1}) on ${WHEN}. It isn't booked until you reply to confirm the time, or suggest another.\n\nTheir mobile: 0491 570 079\n\nReply to this email to answer: it goes straight to bea@x.example, and Tyrebiter doesn't see it. Meet somewhere safe to show it, and hand it over only once the money is in your account.`,
    JSON.stringify(q.rows));
  q = await c.query(`select to_addr, title, body, link, meta, priority from outbox where kind = 'dealer_reply' and user_id = '${U.BE}'`);
  ok('enquiry forms: its automatic reply goes to Bea by email, filled in and signed, replying to the business', q.rows.length === 1 && q.rows[0].to_addr === 'bea@x.example'
    && q.rows[0].title === 'Thanks for your enquiry about the 2019 Toyota HiLux SR5' && q.rows[0].link === `/lot/${LU1}` && q.rows[0].meta?.reply_to === 'sales@stella.example'
    && q.rows[0].meta?.from_name === SNAME && q.rows[0].body.startsWith(open ? 'Hi Bea, thanks for asking about the 2019 Toyota HiLux.\n\nSam\n' + SNAME : 'Hi Bea, we\'re closed')
    && q.rows[0].body.endsWith(`This is an automatic reply from ${SNAME} to your email about their 2019 Toyota HiLux SR5 on Tyrebiter. Reply to this email to reach them.`),
    JSON.stringify(q.rows));
  q = await c.query(`select title, body, kind from outbox where kind = 'account' and user_id = '${U.BE}' and dedupe_key like 'enquiry-copy:%'`);
  ok('enquiry forms: her copy, by email only', q.rows.length === 1 && q.rows[0].title === 'Your email about the 2019 Toyota HiLux SR5'
    && q.rows[0].body.startsWith(`A copy of what you sent ${SNAME} about the 2019 Toyota HiLux SR5 (listing ${LU1}):\n\nYou asked to see it on ${WHEN}.`)
    && q.rows[0].body.includes('Your mobile went with it: 0491 570 079') && Number((await c.query(`select count(*) n from notifications where user_id = '${U.BE}'`)).rows[0].n) === 0,
    JSON.stringify(q.rows));
  ok('enquiry forms: and it\'s on her watchlist', Number((await c.query(`select count(*) n from watchlist where user_id = '${U.BE}' and lot_id = ${LU1}`)).rows[0].n) === 1, 'watch');
  r = await as('BE', `select send_enquiry(${LU1}, '', 'viewing', $1::jsonb) x`, [JSON.stringify({ day: ask.day, time: '23:30' })]);
  ok('enquiry forms: a time it doesn\'t offer', r.error?.includes('enquiry_time:'), r.error);
  r = await as('BE', `select send_enquiry(${LU1}, '', 'viewing', '{"day":"2099-01-01","time":"10:00"}') x`); ok('enquiry forms: nor a day too far ahead', r.error?.includes('enquiry_time:'), r.error);
  await c.query(`update profiles set mobile_verified = false where id = '${U.BE}'`);
  r = await as('BE', `select send_enquiry(${LU1}, 'Can I see it tomorrow?', 'general', null, null, true) x`);
  ok('enquiry forms: a mobile goes only once it\'s checked', r.error?.includes('enquiry_phone:'), r.error);
  await c.query(`update profiles set mobile_verified = true where id = '${U.BE}'`);

  // a trade-in: checked, sent, kept; the business's reply went already today
  const trade = (t) => as('BE', `select send_enquiry(${LU1}, '', 'trade_in', null, $1::jsonb) x`, [JSON.stringify(t)]);
  for (const [t, why] of [[{ year: 'abcd', make: 'Toyota', model: 'Corolla' }, 'the year'], [{ year: 1850, make: 'Toyota', model: 'Corolla' }, 'a year too long ago'],
    [{ year: 2015, make: 'Toyota' }, 'a model'], [{ year: 2015, make: 'Toyota', model: 'Corolla', km: '12.5' }, 'whole kilometres'],
    [{ year: 2015, make: 'Toyota', model: 'Corolla', rego: '!!' }, 'a rego'], [null, 'something']]) {
    r = await trade(t); ok(`enquiry forms: a trade-in needs ${why}`, r.error?.includes('enquiry_trade:'), r.error);
  }
  r = await as('BE', `select send_enquiry(${LU1}, 'Happy to bring it in on Saturday.', 'trade_in', null, $1::jsonb) x`,
    [JSON.stringify({ year: '2015', make: ' Toyota ', model: 'Corolla  Ascent', km: '120500', rego: 'abc 123' })]);
  ok('enquiry forms: Bea offers a trade-in; one automatic reply a day from each business', r.rows?.[0]?.x?.ok === true && r.rows[0].x.replied === false && r.rows[0].x.watched === false,
    JSON.stringify(r.rows || r.error));
  q = await c.query(`select title, body from notifications where user_id = '${U.DS}' order by created_at desc limit 1`);
  ok('enquiry forms: the business\'s email says what it is', q.rows[0]?.title === 'Trade-in enquiry: 2019 Toyota HiLux SR5'
    && q.rows[0].body.startsWith(`Bea would like to trade in something for your 2019 Toyota HiLux SR5 (listing ${LU1}):\n\n2015 Toyota Corolla Ascent\nKilometres: 120,500\nRego: ABC 123\n\nHappy to bring it in on Saturday.\n\nReply to this email`),
    JSON.stringify(q.rows));
  ok('enquiry forms: still one reply', Number((await c.query(`select count(*) n from outbox where kind = 'dealer_reply' and user_id = '${U.BE}'`)).rows[0].n) === 1, 'one');
  ok('enquiry forms: each email is counted by what it\'s about', (await c.query(`select string_agg(kind, ',' order by id) k from lot_enquiries where buyer_id = '${U.BE}'`)).rows[0].k === 'viewing,trade_in', 'kinds');

  // a buyer who turns them off gets none
  await c.query(`delete from outbox where kind = 'dealer_reply' and user_id = '${U.BE}'`);
  await c.query(`update profiles set notify = coalesce(notify, '{}'::jsonb) || '{"dealer_reply":{"email":false}}' where id = '${U.BE}'`);
  r = await as('BE', `select send_enquiry(${LU1}, 'Does it have a tow bar?') x`);
  ok('enquiry forms: a buyer who turned the replies off gets none', r.rows?.[0]?.x?.replied === false
    && Number((await c.query(`select count(*) n from outbox where kind = 'dealer_reply' and user_id = '${U.BE}'`)).rows[0].n) === 0, JSON.stringify(r.rows || r.error));

  // a private seller: an email, with a copy and on the watchlist, but no forms
  r = await as('BE', `select send_enquiry(${OTHER}, '', 'viewing', '{"day":"2099-01-01","time":"10:00"}') x`);
  ok('enquiry forms: a private seller has no viewing form', r.error?.includes('enquiry_form:'), r.error);
  r = await as('BE', `select send_enquiry(${OTHER}, 'Is it still for sale, please?', 'general', null, null, false, true) x`);
  q = await c.query(`select body from outbox where kind = 'account' and user_id = '${U.BE}' and title like 'Your email about%' order by id desc limit 1`);
  ok('enquiry forms: an email to a private seller, with a copy and on the watchlist', r.rows?.[0]?.x?.ok === true && r.rows[0].x.watched === true && r.rows[0].x.replied === false
    && q.rows[0]?.body.includes('A copy of what you sent the seller about') && q.rows[0].body.includes('Is it still for sale, please?'), JSON.stringify([r.rows || r.error, q.rows]));

  // the inbox, by what each is about
  r = await as('DS', `select dealer_inbox(null, 'viewing') i`); let I = r.rows?.[0]?.i || {};
  ok('enquiry forms: the inbox by what each is about', I.leads?.length === 1 && I.leads[0].kind === 'viewing' && !!I.leads[0].viewing_at && I.leads[0].viewing_state === 'QLD'
    && I.kinds?.viewing === 1 && I.kinds.trade_in === 1 && I.kinds.general >= 1 && I.counts?.all === 1, JSON.stringify(I));
  r = await as('DS', `select dealer_inbox(null, 'swap') i`); ok('enquiry forms: only its kinds', r.error?.includes('inbox_kind'), r.error);
  r = await as('DS', `select dealer_inbox(null, null, 'corolla') i`); I = r.rows?.[0]?.i || {};
  ok('enquiry forms: a trade-in found by what it is', I.leads?.length === 1 && I.leads[0].kind === 'trade_in' && I.leads[0].trade_in?.model === 'Corolla Ascent', JSON.stringify(I));
  r = await as('DS', `select dealer_lead(${I.leads?.[0]?.id ?? 0}) l`); const TL = r.rows?.[0]?.l || {};
  ok('enquiry forms: opened, with the trade-in, and the same buyer\'s others and what each was', TL.trade_in?.km === 120500 && TL.trade_in.rego === 'ABC 123' && TL.phone === null
    && TL.replied_at === null && TL.others?.some((o) => o.kind === 'viewing'), JSON.stringify(TL));
  r = await as('DS', `select dealer_leads_csv() s`); const CS = r.rows?.[0]?.s || {};
  const crow = (k) => CS.rows?.find((x) => x[1] === k && x[5] === 'Bea') || [];
  ok('enquiry forms: the spreadsheet says what each is, when, the trade-in and the mobile', CS.head?.join('|') === 'Received|About|Listing|Stock number|Title|Name|Member name|Email|Mobile|Message|Viewing asked for|Trade-in|Status|Note'
    && crow('Viewing')[8] === '0491 570 079' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Brisbane time$/.test(crow('Viewing')[10])
    && crow('Trade-in')[11] === '2015 Toyota Corolla Ascent, Kilometres: 120,500, Rego: ABC 123' && crow('Email')[0] !== undefined, JSON.stringify(CS.rows?.filter((x) => x[5] === 'Bea')));

  // a buyer who deletes their account: their mobile and trade-in come out too
  await c.query(`update profiles set deleted_at = now() where id = '${U.BE}'`);
  q = await c.query(`select count(*) filter (where phone is null and trade_in is null and email is null and message = '' and deleted_at is not null)::int gone, count(*)::int n
    from dealer_leads where buyer_id = '${U.BE}'`);
  ok('enquiry forms: a buyer who deletes their account takes their mobile and trade-in with them', q.rows[0].n === 3 && q.rows[0].gone === 3, JSON.stringify(q.rows));

  // back as the leads inbox's checks expect it
  await c.query(`delete from dealer_leads where buyer_id = '${U.BE}'`);
  await save({ hours: null, viewings: false, trade_ins: false, reply: { on: false } });
}

// ---------- team log-ins (migration 80): staff with log-ins of their own and a role, invitations by email, the activity list ----------
{
  Object.assign(U, { TM: 'e7e7e7e7-0000-4000-8000-0000000000a1', TS: 'e7e7e7e7-0000-4000-8000-0000000000a2', TK: 'e7e7e7e7-0000-4000-8000-0000000000a3',
    NP: 'e7e7e7e7-0000-4000-8000-0000000000a4' });
  for (const [k, e, f] of [['TM', 'tom@x.example', 'Tom'], ['TS', 'sue@x.example', 'Sue'], ['TK', 'kim@x.example', 'Kim']]) {
    await c.query(`insert into auth.users (id, email) values ('${U[k]}', '${e}')`);
    await c.query(`update profiles set first_name = '${f}', last_name = 'Staff' where id = '${U[k]}'`);
  }
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const SNAME = (await c.query(`select name from stores where id = ${STD}`)).rows[0]?.name;
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  ok('team log-ins: a business with a listing to work on', STD > 0 && !!SNAME && LU1 > 0, JSON.stringify([STD, SNAME, LU1]));

  // what each role may do (word for word with TEAM_ROLES: tests/unit/team.test.mjs reads them here too)
  let r = await as('service', `select dealer_rights('owner') o, dealer_rights('manager') m, dealer_rights('sales') s, dealer_rights('stock') k, dealer_rights('boss') x,
    dealer_role_name('sales') n, dealer_role_can('stock') can`);
  let X = r.rows?.[0] || {};
  // (360° spins since migration 88: every role)
  ok('team log-ins: each role\'s rights', X.o?.join() === 'reports,leads,stock,spins,settings,team,store' && X.m?.join() === 'reports,leads,stock,spins,settings,team'
    && X.s?.join() === 'reports,leads,spins' && X.k?.join() === 'reports,stock,spins' && X.x?.length === 0 && X.n === 'Sales' && X.can === 'the dashboard and reports, stock uploads and 360° spins',
    JSON.stringify(X));

  // nobody's on the team yet: the owner is the business; anyone else has no business to work on
  r = await as('DS', `select dealer_access() a`); X = r.rows?.[0]?.a || {};
  ok('team log-ins: the owner, with every right', X.role === 'owner' && Number(X.store) === STD && X.owner === U.DS && X.rights?.includes('store') && X.team === null, JSON.stringify(X));
  r = await as('TM', `select dealer_access() a`); ok('team log-ins: a member on no team has no business', r.error?.includes('no_store'), r.error);
  r = await as('TM', `select dealer_team() t`); ok('team log-ins: nor its team', r.error?.includes('no_store'), r.error);
  r = await as('anon', `select dealer_team() t`); ok('team log-ins: nothing signed out', !!r.error, r.error);
  r = await as('TM', `select * from store_team`); ok('team log-ins: nobody reads the team directly', !!r.error || (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('TM', `select store_activity_add(${STD}, '${U.TM}', 'join') x`); ok('team log-ins: nor writes the activity list', !!r.error, r.error);

  // the owner invites: a member (a notice and an email to them) and an address with no account yet (an email to it)
  const invite = (who, email, role) => as(who, `select dealer_team_invite($1, $2) t`, [email, role]);
  r = await invite('DS', '  Tom@X.example ', 'manager'); let T = r.rows?.[0]?.t || {};
  const TOMI = T.invites?.[0]?.id;
  ok('team log-ins: invited by email with a role', T.manage === true && T.invites?.length === 1 && T.invites[0].email === 'tom@x.example' && T.invites[0].role === 'manager'
    && T.members?.length === 0 && T.owner?.email === 'stella@x.example' && T.limit === 30, JSON.stringify(r.rows || r.error));
  let q = await c.query(`select n.title, n.body, n.link, o.to_addr from notifications n join outbox o on o.user_id = n.user_id and o.kind = 'account' and o.channel = 'email'
    and o.dedupe_key like 'team-invite:${TOMI}:%' where n.user_id = '${U.TM}' and n.kind = 'account' order by n.created_at desc limit 1`);
  ok('team log-ins: Tom is told, in My Tyrebiter and by email', q.rows[0]?.title === `Join the ${SNAME} team on Tyrebiter` && q.rows[0].link === '/account/teams'
    && q.rows[0].body.startsWith(`Stella`) && q.rows[0].body.includes(`has invited you to join the ${SNAME} team on Tyrebiter, as Manager: everything on the dealer dashboard`)
    && q.rows[0].body.endsWith('Accept or decline it in My Tyrebiter, under Business teams. It\'s open for 14 days.') && q.rows[0].to_addr === 'tom@x.example', JSON.stringify(q.rows));
  r = await invite('DS', 'new.person@x.example', 'stock'); const NPI = (r.rows?.[0]?.t?.invites || []).find((i) => i.email === 'new.person@x.example')?.id;
  q = await c.query(`select user_id, to_addr, body from outbox where dedupe_key like 'team-invite:${NPI}:%'`);
  ok('team log-ins: an address with no account gets the invitation, and how to sign up for it', q.rows.length === 1 && q.rows[0].user_id === null
    && q.rows[0].to_addr === 'new.person@x.example' && q.rows[0].body.includes('sign up on Tyrebiter with this email address (new.person@x.example)')
    && q.rows[0].body.endsWith('If you weren\'t expecting it, you can ignore this email.'), JSON.stringify(q.rows));
  r = await invite('DS', 'not an email', 'sales'); ok('team log-ins: a real email address', r.error?.includes('store_team:enter the email address'), r.error);
  r = await invite('DS', 'sue@x.example', 'owner'); ok('team log-ins: one of its three roles', r.error?.includes('store_team:choose Manager, Sales or Stock'), r.error);
  r = await invite('DS', 'STELLA@x.example', 'sales'); ok('team log-ins: not the business\'s own account', r.error?.includes('store_team:that\'s the email of the business'), r.error);
  r = await invite('DS', 'tom@x.example', 'sales'); ok('team log-ins: once until it\'s answered', r.error?.includes('store_team:you\'ve already invited them'), r.error);
  r = await invite('TM', 'sue@x.example', 'sales'); ok('team log-ins: inviting is the business\'s', r.error?.includes('no_store'), r.error);

  // Tom sees his invitation (nobody else does) and accepts it: he's on the team, and the owner is told
  r = await as('TM', `select team_invites() i, me() m`); let I = r.rows?.[0]?.i || {}; let M = r.rows?.[0]?.m || {};
  ok('team log-ins: the invitation waiting for him, in his own account', I.invites?.length === 1 && I.invites[0].id === TOMI && I.invites[0].store?.name === SNAME
    && I.invites[0].role === 'manager' && I.invites[0].can.startsWith('everything on the dealer dashboard') && I.invites[0].by === 'Stella Stock' && I.team === null && I.owner === false
    && M.team_invites === 1 && M.dealer === null, JSON.stringify([I, M]));
  r = await as('TS', `select team_invites() i`); ok('team log-ins: no one else\'s', r.rows?.[0]?.i?.invites?.length === 0, JSON.stringify(r.rows || r.error));
  r = await as('TS', `select team_invite_answer(${TOMI}, true) x`); ok('team log-ins: nor accepted by anyone else', r.error?.includes('store_team:we couldn\'t find that invitation'), r.error);
  r = await as('TM', `select team_invite_answer(${TOMI}, true) x`); I = r.rows?.[0]?.x || {};
  ok('team log-ins: Tom accepts, and he\'s on the team', I.team?.role === 'manager' && I.team.store?.name === SNAME && I.invites?.length === 0, JSON.stringify(r.rows || r.error));
  q = await c.query(`select title, body from notifications where user_id = '${U.DS}' and title = 'Tom Staff joined your team'`);
  ok('team log-ins: the owner is told', q.rows.length === 1 && q.rows[0].body === `Tom Staff accepted your invitation to the ${SNAME} team, as Manager.`, JSON.stringify(q.rows));
  r = await as('TM', `select dealer_access() a, me() m`); X = r.rows?.[0]?.a || {}; M = r.rows?.[0]?.m || {};
  ok('team log-ins: he works on the business\'s dashboard as its manager', X.role === 'manager' && X.owner === U.DS && Number(X.store) === STD && X.rights?.includes('team')
    && !X.rights.includes('store') && M.dealer?.role === 'manager' && M.dealer.store === SNAME && M.has_store === false && M.team_invites === 0, JSON.stringify([X, M]));
  r = await as('TM', `select team_invite_answer(${TOMI}, true) x`); ok('team log-ins: an invitation is answered once', r.error?.includes('store_team:we couldn\'t find'), r.error);

  // the manager invites Sue (sales) and Kim (stock); they accept
  r = await invite('TM', 'sue@x.example', 'sales'); const SUEI = (r.rows?.[0]?.t?.invites || []).find((i) => i.email === 'sue@x.example')?.id;
  r = await invite('TM', 'kim@x.example', 'stock'); const KIMI = (r.rows?.[0]?.t?.invites || []).find((i) => i.email === 'kim@x.example')?.id;
  ok('team log-ins: a manager invites too', !!SUEI && !!KIMI && (r.rows?.[0]?.t?.invites || []).find((i) => i.id === KIMI)?.by === 'Tom Staff', JSON.stringify(r.rows || r.error));
  await as('TS', `select team_invite_answer(${SUEI}, true)`);
  await as('TK', `select team_invite_answer(${KIMI}, true)`);
  q = await c.query(`select count(*)::int n from notifications where user_id = '${U.TM}' and title in ('Sue Staff joined your team', 'Kim Staff joined your team')`);
  ok('team log-ins: the manager who invited them is told too', q.rows[0].n === 2, JSON.stringify(q.rows));

  // everyone sees the dashboard and the reports; the inbox is the owner's, the managers' and sales'; the settings the owner's and managers'
  for (const who of ['TM', 'TS', 'TK']) {
    r = await as(who, `select dealer_dashboard(30) d`);
    ok(`team log-ins: ${who} sees the dashboard`, r.rows?.[0]?.d?.store?.name === SNAME, JSON.stringify(r.rows || r.error));
  }
  r = await as('TK', `select dealer_stock(30) s`); ok('team log-ins: and the stock', Array.isArray(r.rows?.[0]?.s) && r.rows[0].s.length > 0, JSON.stringify(r.rows || r.error));
  r = await as('TS', `select dealer_inbox() i`); ok('team log-ins: sales reads the inbox', !!r.rows?.[0]?.i?.counts, JSON.stringify(r.rows || r.error));
  r = await as('TK', `select dealer_inbox() i`); ok('team log-ins: stock doesn\'t', r.error?.includes('dealer_right:your role on this business\'s team doesn\'t include the inbox'), r.error);
  r = await as('TK', `select dealer_inbox_counts() n`); ok('team log-ins: nor its counts', r.error?.includes('dealer_right:'), r.error);
  r = await as('TK', `select dealer_leads_csv() s`); ok('team log-ins: nor its spreadsheet', r.error?.includes('dealer_right:'), r.error);
  r = await as('TS', `select store_forms() f`); ok('team log-ins: sales can\'t change the settings', r.error?.includes('dealer_right:only the business\'s owner or a manager can change its settings'), r.error);
  r = await as('TM', `select store_forms() f`); ok('team log-ins: a manager can', r.rows?.[0]?.f?.store?.name === SNAME, JSON.stringify(r.rows || r.error));
  r = await as('TM', `select store_forms_save('{"hours":null,"viewings":false,"trade_ins":true,"reply":{"on":false}}'::jsonb) f`);
  ok('team log-ins: and saves them', r.rows?.[0]?.f?.trade_ins === true, JSON.stringify(r.rows || r.error));
  r = await as('TS', `select dealer_need('stock') a`); ok('team log-ins: stock uploads aren\'t sales\'', r.error?.includes('dealer_right:your role on this business\'s team doesn\'t include stock uploads'), r.error);
  r = await as('TK', `select dealer_need('stock') a`); ok('team log-ins: they\'re stock\'s, as the business\'s owner', r.rows?.[0]?.a?.owner === U.DS, JSON.stringify(r.rows || r.error));
  r = await as('TK', `select dealer_need('settings') a`); ok('team log-ins: the stock settings and the feed\'s key aren\'t', r.error?.includes('dealer_right:'), r.error);
  r = await invite('TS', 'pat@x.example', 'sales'); ok('team log-ins: nor the team sales\'', r.error?.includes('dealer_right:only the business\'s owner or a manager can change its team'), r.error);

  // sales answers a question for the business, and moves an email on; stock can't
  await c.query(`insert into lot_questions (lot_id, user_id, question) values (${LU1}, '${U.DO}', 'Has it had its timing belt done?')`);
  r = await as('TS', `select dealer_questions() q`); const QN = (r.rows?.[0]?.q || []).find((x) => x.question === 'Has it had its timing belt done?');
  ok('team log-ins: the business\'s questions, for sales', !!QN && QN.status === 'open' && Number(QN.lot_id) === LU1, JSON.stringify(r.rows || r.error));
  r = await as('TK', `select dealer_questions() q`); ok('team log-ins: not for stock', r.error?.includes('dealer_right:'), r.error);
  r = await as('TK', `select dealer_answer_question('${QN?.id}', 'Yes, at 100,000 km.')`); ok('team log-ins: nor answered by stock', r.error?.includes('dealer_right:'), r.error);
  r = await as('TS', `select dealer_answer_question('${QN?.id}', 'Ring 0412 345 678')`); ok('team log-ins: an answer still has no contact details', r.error?.includes('no_contact_details:'), r.error);
  r = await as('TS', `select dealer_answer_question('${QN?.id}', 'Yes, at 100,000 km.')`);
  q = await c.query(`select status, answer, public from lot_questions where id = '${QN?.id}'`);
  const asked = await c.query(`select count(*)::int n from notifications where user_id = '${U.DO}' and title = 'Your question was answered'`);
  ok('team log-ins: sales answers it for the business, and the buyer is told', !r.error && q.rows[0]?.status === 'answered' && q.rows[0].answer === 'Yes, at 100,000 km.'
    && q.rows[0].public === true && asked.rows[0].n >= 1, JSON.stringify([r.error, q.rows]));
  r = await as('DO', `select send_enquiry(${LU1}, 'Is it still for sale, please?') x`);
  const LEAD = Number((await c.query(`select id from dealer_leads where store_id = ${STD} and buyer_id = '${U.DO}' order by id desc limit 1`)).rows[0]?.id || 0);
  r = await as('TS', `select dealer_lead_update(${LEAD}, 'contacted', null) l`); ok('team log-ins: sales moves an email on', r.rows?.[0]?.l?.status === 'contacted', JSON.stringify(r.rows || r.error));
  r = await as('TK', `select dealer_lead(${LEAD}) l`); ok('team log-ins: stock can\'t open it', r.error?.includes('dealer_right:'), r.error);

  // the activity list: the owner's and managers', newest first, with who did what
  r = await as('DS', `select dealer_team() t`); T = r.rows?.[0]?.t || {};
  const acts = (T.activity || []).map((a) => `${a.who}:${a.action}`);
  ok('team log-ins: what each did, newest first', acts[0] === 'Sue Staff:lead' && acts[1] === 'Sue Staff:answer' && acts.includes('Tom Staff:forms')
    && acts.includes('Kim Staff:join') && acts.includes('Tom Staff:invite') && acts.includes('Stella Stock:invite') && (T.activity || [])[0].detail?.status === 'contacted'
    && (T.activity || [])[0].detail.title === '2019 Toyota HiLux SR5', JSON.stringify(acts));
  ok('team log-ins: the team, the owner first and then in the order they joined', T.members?.map((m) => m.name).join() === 'Tom Staff,Sue Staff,Kim Staff'
    && T.members.map((m) => m.role).join() === 'manager,sales,stock' && T.members.every((m) => !!m.email && m.you === false) && T.owner?.name === 'Stella Stock',
    JSON.stringify(T.members));
  r = await as('TS', `select dealer_team() t`); T = r.rows?.[0]?.t || {};
  ok('team log-ins: sales sees who\'s on the team, never their emails, the invitations or the activity', T.manage === false && T.members?.length === 3 && T.invites === null
    && T.activity === null && T.members.every((m) => !('email' in m)) && !('email' in (T.owner || {})) && T.members.find((m) => m.you)?.name === 'Sue Staff', JSON.stringify(T));

  // roles change, people are removed or leave, and each is told; their access goes with it
  const SUE = (await c.query(`select id from store_team where user_id = '${U.TS}' and status = 'active'`)).rows[0]?.id;
  const KIM = (await c.query(`select id from store_team where user_id = '${U.TK}' and status = 'active'`)).rows[0]?.id;
  r = await as('TM', `select dealer_team_change(${SUE}, 'role', 'stock') t`);
  ok('team log-ins: a manager changes a role', r.rows?.[0]?.t?.members?.find((m) => Number(m.team) === Number(SUE))?.role === 'stock', JSON.stringify(r.rows || r.error));
  q = await c.query(`select body from notifications where user_id = '${U.TS}' and title = 'Your role on the ${SNAME} team is now Stock'`);
  ok('team log-ins: and she\'s told what she can use now', q.rows[0]?.body === 'You can now use the dashboard and reports, stock uploads and 360° spins.', JSON.stringify(q.rows));
  r = await as('TS', `select dealer_inbox() i`); ok('team log-ins: her new role straight away', r.error?.includes('dealer_right:'), r.error);
  r = await as('TM', `select dealer_team_change(${SUE}, 'role', 'owner') t`); ok('team log-ins: never the owner\'s role', r.error?.includes('store_team:choose Manager, Sales or Stock'), r.error);
  r = await as('DD', `select dealer_team_change(${SUE}, 'remove') t`); ok('team log-ins: another business can\'t touch them', r.error?.includes('store_team:they\'re not on your team'), r.error);
  r = await as('DS', `select dealer_team_change(${KIM}, 'remove') t`);
  ok('team log-ins: the owner removes someone', r.rows?.[0]?.t?.members?.length === 2, JSON.stringify(r.rows || r.error));
  q = await c.query(`select count(*)::int n from notifications where user_id = '${U.TK}' and title = 'You''re no longer on the ${SNAME} team'`);
  r = await as('TK', `select dealer_access() a`);
  ok('team log-ins: they\'re told, and their access is gone', q.rows[0].n === 1 && r.error?.includes('no_store'), JSON.stringify([q.rows, r.error]));
  r = await as('TS', `select dealer_team_leave() x`); ok('team log-ins: Sue leaves', r.rows?.[0]?.x?.team === null, JSON.stringify(r.rows || r.error));
  q = await c.query(`select body from notifications where user_id = '${U.DS}' and title = 'Sue Staff left your team'`);
  ok('team log-ins: the owner is told', q.rows[0]?.body === `Sue Staff is no longer on the ${SNAME} team.`, JSON.stringify(q.rows));
  r = await as('TS', `select dealer_team_leave() x`); ok('team log-ins: leaving once', r.error?.includes('store_team:you\'re not on a business\'s team'), r.error);

  // invitations sent again (not twice in a day), cancelled, or run out; one team at a time, and never a store owner
  r = await as('DS', `select dealer_team_change(${NPI}, 'again') t`); ok('team log-ins: not sent again within a day', r.error?.includes('store_team:you sent it in the last day'), r.error);
  await c.query(`update store_team set sent_at = now() - interval '2 days' where id = ${NPI}`);
  r = await as('DS', `select dealer_team_change(${NPI}, 'again') t`);
  q = await c.query(`select count(*)::int n from outbox where dedupe_key like 'team-invite:${NPI}:%'`);
  ok('team log-ins: sent again, open another 14 days', !r.error && q.rows[0].n === 2, JSON.stringify([r.error, q.rows]));
  r = await invite('DS', 'dan@x.example', 'sales'); const DANI = (r.rows?.[0]?.t?.invites || []).find((i) => i.email === 'dan@x.example')?.id;
  r = await as('DD', `select team_invite_answer(${DANI}, true) x`); ok('team log-ins: a store owner can\'t join another business\'s team', r.error?.includes('store_team:you have a store of your own'), r.error);
  r = await as('DD', `select team_invite_answer(${DANI}, false) x`); ok('team log-ins: but declines it', r.rows?.[0]?.x?.invites?.length === 0, JSON.stringify(r.rows || r.error));
  r = await as('DD', `select dealer_team_invite('tom@x.example', 'sales') t`); const TOM2 = (r.rows?.[0]?.t?.invites || []).find((i) => i.email === 'tom@x.example')?.id;
  r = await as('TM', `select team_invite_answer(${TOM2}, true) x`); ok('team log-ins: one team at a time', r.error?.includes('store_team:you\'re on another business\'s team'), r.error);
  r = await as('DD', `select dealer_team_change(${TOM2}, 'cancel') t`); ok('team log-ins: an invitation cancelled', r.rows?.[0]?.t?.invites?.length === 0, JSON.stringify(r.rows || r.error));
  r = await as('TM', `select team_invite_answer(${TOM2}, true) x`); ok('team log-ins: and can\'t be accepted', r.error?.includes('store_team:we couldn\'t find'), r.error);
  for (let i = 0; i < 2; i++) {
    r = await as('DD', `select dealer_team_invite('tom@x.example', 'manager') t`); const again = (r.rows?.[0]?.t?.invites || []).find((x) => x.email === 'tom@x.example')?.id;
    await as('DD', `select dealer_team_change(${again}, 'cancel')`);
  }
  r = await as('DD', `select dealer_team_invite('tom@x.example', 'manager') t`);
  ok('team log-ins: never a flood to one address (3 a day from a business)', r.error?.includes('store_team:you\'ve invited them 3 times today'), r.error);

  // the person with no account signs up with that address, and accepts; when one runs out, it can't be
  await c.query(`insert into auth.users (id, email) values ('${U.NP}', 'New.Person@x.example')`);
  await c.query(`update profiles set first_name = 'Nell', last_name = 'Person' where id = '${U.NP}'`);
  r = await as('NP', `select team_invites() i`); I = r.rows?.[0]?.i || {};
  ok('team log-ins: their invitation is there once they sign up with it', I.invites?.length === 1 && I.invites[0].id === NPI && I.invites[0].role === 'stock', JSON.stringify(I));
  await c.query(`update store_team set expires_at = now() - interval '1 minute' where id = ${NPI}`);
  r = await as('NP', `select team_invite_answer(${NPI}, true) x`); ok('team log-ins: one that\'s run out can\'t be accepted', r.error?.includes('store_team:that invitation has run out'), r.error);
  await c.query(`update store_team set expires_at = now() + interval '1 day' where id = ${NPI}`);
  r = await as('NP', `select team_invite_answer(${NPI}, true) x`); ok('team log-ins: accepted', r.rows?.[0]?.x?.team?.role === 'stock', JSON.stringify(r.rows || r.error));

  // up to 30 people, counting the invitations waiting
  const open = Number((await c.query(`select count(*) n from store_team where store_id = ${STD} and (status = 'active' or (status = 'invited' and expires_at > now()))`)).rows[0].n);
  await c.query(`insert into store_team (store_id, email, role, invited_by) select ${STD}, 'fill' || g || '@x.example', 'sales', '${U.DS}' from generate_series(1, ${30 - open}) g`);
  r = await invite('DS', 'one.more@x.example', 'sales'); ok('team log-ins: up to 30 people', r.error?.includes('store_team:a team has up to 30 people'), r.error);
  await c.query(`delete from store_team where store_id = ${STD} and email like 'fill%@x.example'`);

  // a member on a team who opens a store of their own leaves it; one who deletes their account too
  await c.query(`insert into stores (owner_id, slug, name) values ('${U.NP}', 'nell-motors', 'Nell Motors')`);
  q = await c.query(`select status from store_team where id = ${NPI}`);
  const told = await c.query(`select body from notifications where user_id = '${U.DS}' and title = 'Nell Person left your team'`);
  ok('team log-ins: opening a store of their own takes them off the team, and the owner is told', q.rows[0]?.status === 'left'
    && told.rows[0]?.body === `Nell Person opened a store of their own, so they're no longer on the ${SNAME} team.`, JSON.stringify([q.rows, told.rows]));
  await c.query(`update profiles set deleted_at = now() where id = '${U.TK}'`);
  r = await invite('DS', 'kim@x.example', 'sales'); const KIM2 = (r.rows?.[0]?.t?.invites || []).find((i) => i.email === 'kim@x.example')?.id;
  r = await as('TM', `select dealer_team() t`);
  ok('team log-ins: and the manager\'s view of it', r.rows?.[0]?.t?.members?.length === 1 && (r.rows[0].t.invites || []).some((i) => i.id === KIM2), JSON.stringify(r.rows || r.error));
  await c.query(`update store_team set status = 'active', user_id = '${U.TK}', joined_at = now() where id = ${KIM2}`);
  await c.query(`update profiles set deleted_at = null where id = '${U.TK}'`);
  await c.query(`update profiles set deleted_at = now() where id = '${U.TK}'`);
  q = await c.query(`select status from store_team where id = ${KIM2}`);
  ok('team log-ins: deleting their account takes them off it', q.rows[0]?.status === 'left', JSON.stringify(q.rows));

  // the tidy-up: invitations that ran out, and the activity list's 12 months
  await invite('DS', 'late@x.example', 'sales');
  await c.query(`update store_team set expires_at = now() - interval '1 day' where store_id = ${STD} and status = 'invited'`);
  await c.query(`update store_activity set at = now() - interval '13 months' where id = (select min(id) from store_activity where store_id = ${STD})`);
  r = await as('service', `select dealer_leads_prune() n`);
  q = await c.query(`select count(*) filter (where status = 'invited')::int waiting, count(*) filter (where status = 'expired')::int expired from store_team where store_id = ${STD}`);
  const old = await c.query(`select count(*)::int n from store_activity where at < now() - interval '12 months'`);
  ok('team log-ins: invitations that ran out are marked, and the activity is kept 12 months', !r.error && q.rows[0].waiting === 0 && q.rows[0].expired >= 1 && old.rows[0].n === 0,
    JSON.stringify([r.error, q.rows, old.rows]));

  // the owner's own seller pages still work as they did
  r = await as('DS', `select seller_questions() q`); ok('team log-ins: the owner\'s My listings questions as before', Array.isArray(r.rows?.[0]?.q), JSON.stringify(r.rows || r.error));

  // back as the leads inbox's checks expect it: no emails or questions from here, its forms off
  await c.query(`delete from dealer_leads where store_id = ${STD}`);
  await c.query(`delete from lot_questions where lot_id = ${LU1}`);
  await as('DS', `select store_forms_save('{"hours":null,"viewings":false,"trade_ins":false,"reply":{"on":false}}'::jsonb)`);
}
// ---------- the partner API (migration 81): a business's software connected with a client ID and a secret, its tokens, its stock and leads ----------
{
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const hash = async (s) => (await c.query(`select encode(sha256(convert_to($1, 'UTF8')), 'hex') h`, [s])).rows[0].h;
  const CA = 'tbc_' + 'a'.repeat(32);
  const asVia = async (who, via, sql, params = []) => {
    await c.query('begin');
    try {
      await c.query(`set local role authenticated`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U[who], role: 'authenticated', aal: 'aal1', via })]);
      const res = await c.query(sql, params);
      await c.query('commit');
      return { rows: res.rows };
    } catch (e) { await c.query('rollback'); return { error: e.message }; }
  };
  ok('partner API: a business with a listing to work on', STD > 0 && LU1 > 0, JSON.stringify([STD, LU1]));

  // nobody but the server reads or runs any of it
  let r = await as('DS', `select * from partner_clients`); const r1 = await as('DS', `select * from partner_tokens`);
  ok('partner API: connections and tokens are the server\'s alone', [r, r1].every((x) => !!x.error || (x.rows || []).length === 0), JSON.stringify([r, r1]));
  r = await as('DS', `select partner_clients_of(${STD}) x`); ok('partner API: a member can\'t run its functions', !!r.error, r.error);
  r = await as('anon', `select partner_token_check('x', 10) x`); ok('partner API: nor can a visitor', !!r.error, r.error);

  // connecting software: its name, what it may do (stock, leads or both), up to 5 a business
  const make = async (name, scopes, id, secret, hint = 'ab12') => as('service', `select partner_client_make(${STD}, '${U.DS}', $1, $2::text[], $3, $4, $5) x`,
    [name, scopes, id, await hash(secret), hint]);
  r = await make('  DMS   Pro ', ['stock', 'leads', 'stock'], CA, 'secret-a');
  let L = r.rows?.[0]?.x || [];
  ok('partner API: software connected with its name and what it may do (its secret never shown)', L.length === 1 && L[0].name === 'DMS Pro' && L[0].client_id === CA
    && L[0].scopes?.join() === 'leads,stock' && L[0].hint === 'ab12' && L[0].made_by === 'Stella Stock' && L[0].used_at === null && !('secret_hash' in L[0]), JSON.stringify(r.rows || r.error));
  const CID = L[0]?.id;
  r = await make('x', ['stock'], 'tbc_' + 'b'.repeat(32), 'secret-b'); ok('partner API: a name of 2 characters or more', r.error?.includes('partner:give it the name of the software'), r.error);
  r = await make('Feed Bot', [], 'tbc_' + 'b'.repeat(32), 'secret-b'); ok('partner API: something it may do', r.error?.includes('partner:choose what it can do'), r.error);
  r = await make('Feed Bot', ['money'], 'tbc_' + 'b'.repeat(32), 'secret-b'); ok('partner API: only stock and leads', r.error?.includes('partner:choose what it can do'), r.error);
  r = await make('Copy', ['stock'], CA, 'secret-b'); ok('partner API: each client ID once', !!r.error, r.error);
  for (const n of [2, 3, 4, 5]) await make(`Tool ${n}`, ['stock'], 'tbc_' + String(n).repeat(32), `secret-${n}`);
  r = await make('Tool 6', ['stock'], 'tbc_' + '6'.repeat(32), 'secret-6'); ok('partner API: up to 5 a business', r.error?.includes('partner:a business can connect up to 5'), r.error);
  let q = await c.query(`select detail->>'name' n, detail->'scopes' s, actor from store_activity where store_id = ${STD} and action = 'api_connect' order by id limit 1`);
  ok('partner API: connecting it is in the activity list', q.rows[0]?.n === 'DMS Pro' && q.rows[0].actor === U.DS && q.rows[0].s?.join() === 'leads,stock', JSON.stringify(q.rows));

  // a token: the secret traded for one good for an hour, narrowed if asked; a wrong secret gets nothing
  const issue = async (id, secret, scopes, token) => as('service', `select partner_token_issue($1, $2, $3::text[], $4, 3600) x`, [id, await hash(secret), scopes, await hash(token)]);
  r = await issue(CA, 'secret-a', null, 'token-1'); let T = r.rows?.[0]?.x || {};
  ok('partner API: a token for its scopes and an hour', T.scopes?.join() === 'leads,stock' && T.expires_in === 3600 && T.store === STD, JSON.stringify(r.rows || r.error));
  r = await issue(CA, 'not it', null, 'token-x'); ok('partner API: a wrong secret gets no token', r.error?.includes('partner_client'), r.error);
  r = await issue('tbc_' + 'z'.repeat(32), 'secret-a', null, 'token-x'); ok('partner API: nor does a client ID that isn\'t one', r.error?.includes('partner_client'), r.error);
  r = await issue(CA, 'secret-a', ['leads'], 'token-2'); ok('partner API: a token narrowed to what\'s asked for', r.rows?.[0]?.x?.scopes?.join() === 'leads', JSON.stringify(r.rows || r.error));
  r = await issue(CA, 'secret-a', ['money'], 'token-x'); ok('partner API: never more than the connection may do', r.error?.includes('partner_scope'), r.error);
  r = await issue('tbc_' + '2'.repeat(32), 'secret-2', ['leads'], 'token-x'); ok('partner API: a stock-only connection can\'t ask for leads', r.error?.includes('partner_scope'), r.error);
  const check = async (token, max = 300) => as('service', `select partner_token_check($1, $2) x`, [await hash(token), max]);
  r = await check('token-1'); let K = r.rows?.[0]?.x || {};
  ok('partner API: a token says whose it is and what it may do', K.owner === U.DS && Number(K.store) === STD && K.client === CID && K.client_id === CA && K.name === 'DMS Pro'
    && K.slug === 'stella-motors' && K.scopes?.join() === 'leads,stock' && K.allowed === true, JSON.stringify(r.rows || r.error));
  q = await c.query(`select used_at is not null u from partner_clients where id = ${CID}`); ok('partner API: when it was last used', q.rows[0]?.u === true, JSON.stringify(q.rows));
  r = await check('token-x'); ok('partner API: a token that isn\'t one is nothing', r.rows?.[0]?.x === null, JSON.stringify(r.rows || r.error));
  r = await check('token-1', 1); ok('partner API: over its calls a minute, it says so', r.rows?.[0]?.x?.allowed === false, JSON.stringify(r.rows || r.error));
  await c.query(`update partner_tokens set expires_at = now() - interval '1 second' where hash = $1`, [await hash('token-2')]);
  r = await check('token-2'); ok('partner API: a token that\'s run out is nothing', r.rows?.[0]?.x === null, JSON.stringify(r.rows || r.error));
  for (let i = 0; i < 25; i++) await issue(CA, 'secret-a', null, `many-${i}`);
  q = await c.query(`select count(*)::int n from partner_tokens where client = ${CID}`); ok('partner API: a connection keeps 20 tokens at most', q.rows[0].n === 20, JSON.stringify(q.rows));
  r = await check('many-24'); const r2 = await check('many-0');
  ok('partner API: the newest kept, the oldest gone', r.rows?.[0]?.x?.client === CID && r2.rows?.[0]?.x === null, JSON.stringify([r.rows, r2.rows]));
  await c.query(`update profiles set suspended = true where id = '${U.DS}'`);
  r = await check('many-24'); const r3 = await issue(CA, 'secret-a', null, 'token-s');
  ok('partner API: nothing for a business whose owner is suspended', r.rows?.[0]?.x === null && r3.error?.includes('partner_client'), JSON.stringify([r.rows, r3.error]));
  await c.query(`update profiles set suspended = false where id = '${U.DS}'`);

  // stock through the API: an "api" import of one row; calls don't wait for each other, but none starts while a file is coming in
  const start = (source, name) => as('service', `select stock_import_start(${STD}, '${U.DS}', null, '${source}', '${name}', false, '[]'::jsonb, '{}'::jsonb, '[]'::jsonb, '203.0.113.9', 'DMS Pro/1.0') id`);
  r = await start('api', 'DMS Pro'); const IA = Number(r.rows?.[0]?.id); r = await start('api', 'DMS Pro'); const IB = Number(r.rows?.[0]?.id);
  ok('partner API: its calls don\'t wait for each other', IA > 0 && IB > IA, JSON.stringify(r.rows || r.error));
  r = await start('upload', 'stock.csv'); const IF = Number(r.rows?.[0]?.id); ok('partner API: a file can start while they run', IF > IB, JSON.stringify(r.rows || r.error));
  r = await start('api', 'DMS Pro'); ok('partner API: but no call starts while a file is being brought in', r.error?.includes('stock_running'), r.error);
  await c.query(`update stock_imports set status = 'done', finished_at = now() where id = ${IF}`);
  const row = JSON.stringify({ method: 'classified', asking_price: 31990, near_offer: false, show_phone: true, category: 'cars', kind: 'ute', vehicle_type: 'ute', backdrop: 'sky',
    title: '2020 Ford Ranger XLT', subtitle: null, take: 'One owner, dealer serviced, tow pack and canopy.', condition: null, make: 'Ford', model: 'Ranger', variant: 'XLT',
    year: 2020, odometer: 61000, hours: null, transmission: 'auto', fuel: 'diesel', colour: null, engine_cc: null, gvm_kg: null, berths: null, length_m: null, lams: null,
    registration: 'unregistered', rego_plate: null, rego_state: null, rego_expiry: null, suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', start_price: 31990,
    buy_now_price: null, run_days: null, end_hour: null, pickup: 'allowed', shipping: [], ship_arrange: false, pay_methods: ['bank'], pay_note: null });
  r = await as('service', `select stock_add(${IA}, '${U.DS}', 'P1', $1::jsonb, '{}') a`, [row]); const P1 = r.rows?.[0]?.a?.id;
  r = await as('service', `select stock_add(${IB}, '${U.DS}', 'P2', $1::jsonb, array['https://img.example/p2.jpg']) a`, [row]); const P2 = r.rows?.[0]?.a?.id;
  ok('partner API: a call lists as a file does', P1 > 0 && P2 > 0 && (await c.query(`select status from lots where id = ${P1}`)).rows[0].status === 'live', JSON.stringify(r.rows || r.error));
  r = await as('service', `select stock_imports_recent('${U.DS}') x`);
  ok('partner API: its calls stay out of the latest files', (r.rows?.[0]?.x || []).every((i) => i.source !== 'api') && (r.rows?.[0]?.x || []).some((i) => i.id === IF), JSON.stringify(r.rows));
  q = await c.query(`select last_import from stock_feeds where store_id = ${STD}`); ok('partner API: nor are they the feed\'s last file', Number(q.rows[0]?.last_import) === IF, JSON.stringify(q.rows));

  // what the API shows of each: where it's up to, what it is, its photos and numbers
  const listing = async (ref) => (await as('service', `select partner_stock('${U.DS}', $1, null, null, null) v`, [ref])).rows?.[0]?.v;
  let V = await listing('p1');
  ok('partner API: a listing by its stock number (any case): live, what it is, its price and numbers', V?.stock_number === 'P1' && V.listing_id === P1 && V.status === 'live'
    && V.title === '2020 Ford Ranger XLT' && V.make === 'Ford' && Number(V.price) === 31990 && V.covered === true && V.path === `/lot/${P1}` && V.photos?.count === 0
    && V.numbers?.views === 0 && V.numbers.watchers === 0 && V.ended_by === null && V.problem === null, JSON.stringify(V));
  V = await listing('P2'); ok('partner API: one waiting for its photos says so', V?.status === 'waiting' && V.photos?.waiting === 1, JSON.stringify(V));
  await c.query(`update stock_imports set problems = problems || jsonb_build_array(jsonb_build_object('lot', ${P2}, 'code', 'publish_photos')) where id = ${IB}`);
  await c.query(`update stock_photos set status = 'failed', why = 'unreachable', done_at = now() where lot_id = ${P2}`);
  V = await listing('P2'); ok('partner API: one left as a draft says why, and its photos that didn\'t come in', V?.status === 'draft' && V.problem === 'publish_photos'
    && V.photos?.failed?.[0]?.why === 'unreachable' && V.photos.failed[0].url === 'https://img.example/p2.jpg', JSON.stringify(V));
  r = await as('service', `select stock_down(${IA}, '${U.DS}', ${P1}, false) d`);
  V = await listing('P1'); q = await c.query(`select withdrawn_reason w from lot_private where lot_id = ${P1}`);
  ok('partner API: one the software takes down says so', r.rows?.[0]?.d?.ok === true && V?.status === 'ended' && V.ended_by === 'software'
    && q.rows[0]?.w === 'Taken down by your software', JSON.stringify([V, q.rows]));
  r = await as('service', `select stock_down(${IB}, '${U.DS}', ${P2}, true) d`); V = await listing('P2');
  ok('partner API: one never listed goes as a deleted draft does', V?.status === 'deleted', JSON.stringify(V));
  r = await as('service', `select stock_add(${IA}, '${U.DS}', 'P3', $1::jsonb, '{}') a`, [row]); const P3 = r.rows?.[0]?.a?.id;
  await as('service', `select stock_down(${IA}, '${U.DS}', ${P3}, true) d`); V = await listing('P3');
  ok('partner API: one marked sold', V?.status === 'sold' && V.ended_by === 'sold', JSON.stringify(V));
  r = await as('service', `select partner_stock('${U.DS}', null, 'open', 1, 500) v`); let VS = r.rows?.[0]?.v || {};
  ok('partner API: the open ones, a page at a time (200 at most)', VS.page === 1 && VS.page_size === 200 && VS.total >= 1 && VS.listings?.some((v) => v.stock_number === 'U1')
    && VS.listings.every((v) => ['live', 'waiting', 'draft'].includes(v.status)), JSON.stringify(VS).slice(0, 600));
  r = await as('service', `select partner_stock('${U.DS}', null, 'ended', 1, 2) v`); VS = r.rows?.[0]?.v || {};
  ok('partner API: the ended ones, newest first', VS.page_size === 2 && VS.listings?.length === 2 && VS.listings[0].stock_number === 'P3' && VS.total >= 3, JSON.stringify(VS).slice(0, 600));
  r = await as('service', `select partner_stock('${U.DS}', null, 'everything', 1, 2) v`); ok('partner API: only open, ended or all', r.error?.includes('partner_status'), r.error);
  r = await as('service', `select partner_stock('${U.DD}', 'P1', null, null, null) v`); ok('partner API: never another business\'s', r.rows?.[0]?.v === null, JSON.stringify(r.rows));

  // leads: oldest first after the last one the software has, 100 at most; a buyer who's deleted their account comes without their details
  await c.query(`insert into dealer_leads (store_id, seller_id, lot_id, buyer_id, first_name, handle, email, message, title, stock_ref, kind, viewing_at, viewing_state, phone)
    values (${STD}, '${U.DS}', ${LU1}, '${U.A}', 'Alex', 'alex_buys', 'alex@x.example', 'Is it still for sale?', '2019 Toyota HiLux SR5', 'U1', 'general', null, null, null),
           (${STD}, '${U.DS}', ${LU1}, '${U.A}', 'Alex', 'alex_buys', 'alex@x.example', 'Can I see it Saturday?', '2019 Toyota HiLux SR5', 'U1', 'viewing', '2026-12-26 23:30+00', 'QLD', '0491570110'),
           (${STD}, '${U.DS}', ${LU1}, null, 'Gone', 'gone_member', 'gone@x.example', 'Hello', '2019 Toyota HiLux SR5', 'U1', 'general', null, null, null)`);
  await c.query(`update dealer_leads set deleted_at = now(), first_name = null, email = null, message = '' where store_id = ${STD} and handle = 'gone_member'`);
  const leadIds = (await c.query(`select id from dealer_leads where store_id = ${STD} order by id`)).rows.map((x) => Number(x.id));
  r = await as('service', `select partner_leads('${U.DS}', 0, 2) x`); let LD = r.rows?.[0]?.x || {};
  ok('partner API: leads oldest first, with the id to ask after next', LD.leads?.length === 2 && Number(LD.leads[0].id) === leadIds[0] && Number(LD.next) === leadIds[1]
    && LD.leads[0].buyer?.email === 'alex@x.example' && LD.leads[0].listing?.stock_number === 'U1' && LD.leads[0].listing.listing_id === LU1 && LD.leads[0].status === 'new',
    JSON.stringify(LD).slice(0, 600));
  ok('partner API: a viewing with its time on the business\'s clock, and the mobile they sent', LD.leads[1].kind === 'viewing' && LD.leads[1].viewing?.local === '2026-12-27T09:30'
    && LD.leads[1].viewing.zone === 'Brisbane' && LD.leads[1].buyer?.mobile === '0491570110', JSON.stringify(LD.leads[1]));
  r = await as('service', `select partner_leads('${U.DS}', ${leadIds[1]}, 100) x`); LD = r.rows?.[0]?.x || {};
  ok('partner API: a deleted buyer\'s lead comes without their details or words', LD.leads?.length === 1 && LD.leads[0].deleted === true && LD.leads[0].buyer === null
    && LD.leads[0].message === '' && Number(LD.next) === leadIds[2], JSON.stringify(LD));
  r = await as('service', `select partner_leads('${U.DS}', ${leadIds[2]}, 100) x`);
  ok('partner API: nothing new, the same id to ask after', r.rows?.[0]?.x?.leads?.length === 0 && Number(r.rows[0].x.next) === leadIds[2], JSON.stringify(r.rows));
  r = await as('service', `select partner_leads('${U.DD}', 0, 100) x`); ok('partner API: never another business\'s leads', r.rows?.[0]?.x?.leads?.length === 0, JSON.stringify(r.rows));

  // what's done through the software is in the activity list with its name; what a person does, without
  r = await asVia('DS', 'DMS Pro', `select dealer_lead_update(${leadIds[0]}, 'contacted', null) x`);
  q = await c.query(`select detail->>'via' via, actor from store_activity where store_id = ${STD} and action = 'lead' order by id desc limit 1`);
  ok('partner API: a lead marked through the software, in the activity list with its name', !r.error && q.rows[0]?.via === 'DMS Pro' && q.rows[0].actor === U.DS, JSON.stringify([r.error, q.rows]));
  await as('DS', `select dealer_lead_update(${leadIds[0]}, 'sold', null) x`);
  q = await c.query(`select detail ? 'via' v from store_activity where store_id = ${STD} and action = 'lead' order by id desc limit 1`);
  ok('partner API: one marked by a person, without', q.rows[0]?.v === false, JSON.stringify(q.rows));

  // switched off: its tokens go, and so does it
  r = await as('service', `select partner_client_revoke(${STD}, '${U.DS}', ${CID}) x`);
  q = await c.query(`select count(*)::int n from partner_tokens where client = ${CID}`); const r4 = await check('many-24'); const r5 = await issue(CA, 'secret-a', null, 'token-z');
  ok('partner API: switched off, its tokens and its secret are no good', !(r.rows?.[0]?.x || []).some((x) => x.id === CID) && q.rows[0].n === 0 && r4.rows?.[0]?.x === null
    && r5.error?.includes('partner_client'), JSON.stringify([r.rows, q.rows, r4.rows, r5.error]));
  r = await as('service', `select partner_client_revoke(${STD}, '${U.DS}', ${CID}) x`); ok('partner API: switched off once', r.error?.includes('partner:that connection has already been switched off'), r.error);
  r = await as('service', `select partner_client_revoke(${STD + 999}, '${U.DS}', (select min(id) from partner_clients where revoked_at is null and store_id = ${STD})) x`);
  ok('partner API: only by its own business', r.error?.includes('partner:that connection has already been switched off'), r.error);
  q = await c.query(`select detail->>'name' n from store_activity where store_id = ${STD} and action = 'api_disconnect' order by id desc limit 1`);
  ok('partner API: switching it off is in the activity list', q.rows[0]?.n === 'DMS Pro', JSON.stringify(q.rows));

  // the tidy-up: the API's calls after a week, tokens a day after they run out
  await c.query(`update stock_imports set status = 'done', finished_at = now(), created_at = now() - interval '8 days' where id in (${IA}, ${IB})`);
  await c.query(`update partner_tokens set expires_at = now() - interval '2 days' where hash = $1`, [await hash('token-1')]);
  r = await as('service', `select stock_prune() p`);
  q = await c.query(`select (select count(*)::int from stock_imports where id in (${IA}, ${IB})) calls, (select count(*)::int from stock_imports where id = ${IF}) files`);
  ok('partner API: its calls are tidied after a week, files as before', !r.error && q.rows[0].calls === 0 && q.rows[0].files === 1, JSON.stringify([r.error, q.rows]));

  // back as the leads inbox's checks expect it: no emails from here, no connections
  await c.query(`delete from dealer_leads where store_id = ${STD}`);
  await c.query(`update partner_clients set revoked_at = now() where store_id = ${STD} and revoked_at is null`);
}
// ---------- the leads inbox (migration 78): a business's emails kept for its inbox, where each is up to, 12 months ----------
{
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const OTHER = Number((await c.query(`select l.id from lots l where l.status = 'live' and l.method = 'classified' and l.seller_id = '${U.DO}'
    and not exists (select 1 from stores s where s.owner_id = l.seller_id) order by l.id limit 1`)).rows[0]?.id || 0);

  // nobody reads it but through its functions, and only a business with a store has one
  let r = await as('DS', `select * from dealer_leads`);
  ok('leads inbox: nobody reads the emails directly', !!r.error || (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select dealer_inbox() i`); ok('leads inbox: nor runs its functions signed out', !!r.error, r.error);
  r = await as('DV', `select dealer_inbox() i`); ok('leads inbox: a member without a store has none', r.error?.includes('no_store'), r.error);

  // an email to a business is kept for its inbox as it was sent; one to a seller without a store isn't
  r = await as('DV', `select send_enquiry(${LU1}, E'Is the HiLux still available?\\nCould I see it on Saturday?') x`);
  ok('leads inbox: a buyer emails a business from its listing', r.rows?.[0]?.x?.ok === true, JSON.stringify(r.rows || r.error));
  let q = await c.query(`select first_name, handle, email, message, title, stock_ref, status, lot_id, enquiry_id is not null e from dealer_leads where store_id = ${STD}`);
  ok('leads inbox: kept as the email had it', q.rows.length === 1 && q.rows[0].first_name === 'Viv' && q.rows[0].email === 'viv@x.example'
    && q.rows[0].message === 'Is the HiLux still available?\nCould I see it on Saturday?' && q.rows[0].stock_ref === 'U1' && q.rows[0].status === 'new'
    && Number(q.rows[0].lot_id) === LU1 && q.rows[0].e === true && q.rows[0].title === '2019 Toyota HiLux SR5', JSON.stringify(q.rows));
  ok('leads inbox: a seller without a store to email', OTHER > 0, 'none');
  if (OTHER) {
    r = await as('DV', `select send_enquiry(${OTHER}, 'Is it still for sale, please?') x`);
    q = await c.query(`select count(*)::int n from dealer_leads where lot_id = ${OTHER}`);
    ok('leads inbox: an email to a seller without a store goes in no inbox', r.rows?.[0]?.x?.ok === true && q.rows[0].n === 0, JSON.stringify([r.rows || r.error, q.rows]));
  }

  // the business sees it (another doesn't), opens it, and it's read
  r = await as('DS', `select dealer_inbox() i`); let I = r.rows?.[0]?.i || {};
  const L1 = I.leads?.[0] || {};
  ok('leads inbox: the business sees it, new and unread', I.counts?.all === 1 && I.counts.new === 1 && L1.first_name === 'Viv' && L1.read === false
    && L1.preview === 'Is the HiLux still available? Could I see it on Saturday?' && L1.status === 'new' && I.more === false && Number(L1.lot) === LU1, JSON.stringify(I));
  r = await as('DD', `select dealer_inbox() i`); ok('leads inbox: another business doesn\'t', r.rows?.[0]?.i?.counts?.all === 0, JSON.stringify(r.rows || r.error));
  r = await as('DD', `select dealer_lead(${L1.id}) l`); ok('leads inbox: nor opens it', r.error?.includes('lead_gone'), r.error);
  r = await as('DS', `select dealer_lead(${L1.id}) l`); const LV = r.rows?.[0]?.l || {};
  ok('leads inbox: opened in full, with the listing as it is now, and read', LV.message === 'Is the HiLux still available?\nCould I see it on Saturday?' && LV.read === true
    && LV.listing?.id === LU1 && LV.listing.status === 'live' && LV.listing.method === 'classified' && LV.listing.stock_ref === 'U1' && (LV.others || []).length === 0
    && !!(await c.query(`select read_at from dealer_leads where id = ${L1.id}`)).rows[0].read_at, JSON.stringify(LV));

  // the same buyer again: their other emails to the business are beside it
  await as('DV', `select send_enquiry(${LU1}, 'Also, does it come with a tow bar?')`);
  r = await as('DS', `select dealer_lead(${L1.id}) l`); const OT = r.rows?.[0]?.l?.others || [];
  ok('leads inbox: the same buyer\'s other emails to the business', OT.length === 1 && OT[0].status === 'new' && OT[0].title === '2019 Toyota HiLux SR5', JSON.stringify(OT));

  // found by a name, email, listing number, stock number or words, never by a wildcard; 30 at a time
  const find = async (s) => ((await as('DS', `select dealer_inbox(null, null, $1) i`, [s])).rows?.[0]?.i?.leads || []).length;
  ok('leads inbox: found by a name, email, listing, stock number or words', await find('viv') === 2 && await find('X.EXAMPLE') === 2 && await find(String(LU1)) === 2
    && await find('u1') === 2 && await find('tow bar') === 1 && await find('hilux') === 2, 'search');
  ok('leads inbox: never by a wildcard, and nothing for no match', await find('%') === 0 && await find('_') === 0 && await find('nobody') === 0 && await find('99999999999999999999') === 0, 'search');
  r = await as('DS', `select dealer_inbox(null, null, null, null, 1) i`); const P1 = r.rows?.[0]?.i || {};
  r = await as('DS', `select dealer_inbox(null, null, null, ${P1.leads?.[0]?.id ?? 0}, 1) i`); const P2 = r.rows?.[0]?.i || {};
  ok('leads inbox: a page at a time, newest first', P1.leads?.length === 1 && P1.more === true && P2.leads?.length === 1 && P2.more === false && P2.leads[0].id === L1.id
    && P1.leads[0].id > L1.id, JSON.stringify([P1, P2]));

  // where it's up to, and a private note
  r = await as('DS', `select dealer_lead_update(${L1.id}, 'contacted', '  Rang back: Saturday 10am  ') l`); const S1 = r.rows?.[0]?.l || {};
  ok('leads inbox: where it\'s up to, and a private note', S1.status === 'contacted' && S1.note === 'Rang back: Saturday 10am' && !!S1.contacted_at && !!S1.status_at && S1.noted === true,
    JSON.stringify(r.rows || r.error));
  r = await as('DS', `select dealer_lead_update(${L1.id}, 'maybe', null) l`); ok('leads inbox: only its four steps', r.error?.includes('lead_status'), r.error);
  r = await as('DS', `select dealer_lead_update(${L1.id}, null, repeat('x', 1001)) l`); ok('leads inbox: a note is up to 1,000 characters', r.error?.includes('lead_note'), r.error);
  r = await as('DS', `select dealer_lead_update(${L1.id}, 'sold', null) l`); const S2 = r.rows?.[0]?.l || {};
  ok('leads inbox: the note stays when only the step changes, and it was first contacted when it was', S2.status === 'sold' && S2.note === 'Rang back: Saturday 10am'
    && S2.contacted_at === S1.contacted_at, JSON.stringify(S2));
  r = await as('DS', `select dealer_lead_update(${L1.id}, null, '') l`); ok('leads inbox: an empty note takes it away', r.rows?.[0]?.l?.note === null && r.rows[0].l.status === 'sold', JSON.stringify(r.rows || r.error));
  r = await as('DD', `select dealer_lead_update(${L1.id}, 'lost', null) l`); ok('leads inbox: another business can\'t change it', r.error?.includes('lead_gone'), r.error);
  r = await as('DS', `select dealer_inbox('sold') i`); I = r.rows?.[0]?.i || {};
  ok('leads inbox: each step counted, and each shown on its own', I.counts?.sold === 1 && I.counts.new === 1 && I.counts.all === 2 && I.leads?.length === 1 && I.leads[0].id === L1.id,
    JSON.stringify(I));
  r = await as('DS', `select dealer_inbox('maybe') i`); ok('leads inbox: a step it doesn\'t have', r.error?.includes('lead_status'), r.error);

  // the menu's count: new emails, and questions waiting for an answer
  await c.query(`insert into lot_questions (lot_id, user_id, question) values (${LU1}, '${U.DO}', 'Has it had its timing belt done?')`);
  r = await as('DS', `select dealer_inbox_counts() n`);
  ok('leads inbox: new emails and questions waiting', r.rows?.[0]?.n?.new === 1 && r.rows[0].n.questions === 1, JSON.stringify(r.rows || r.error));

  // as a spreadsheet
  r = await as('DS', `select dealer_leads_csv() s`); const CS = r.rows?.[0]?.s || {};
  ok('leads inbox: as a spreadsheet, newest first', CS.head?.join('|') === 'Received|About|Listing|Stock number|Title|Name|Member name|Email|Mobile|Message|Viewing asked for|Trade-in|Status|Note'
    && CS.rows?.length === 2 && CS.rows[0][12] === 'New' && CS.rows[1][12] === 'Sold' && CS.rows[1][5] === 'Viv' && CS.rows[1][7] === 'viv@x.example' && CS.rows[1][1] === 'Email'
    && CS.rows[1][2] === String(LU1) && CS.rows[1][3] === 'U1' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(CS.rows[1][0]) && /^tyrebiter-leads-\d{4}-\d{2}-\d{2}\.csv$/.test(CS.name),
    JSON.stringify(CS));

  // a buyer who deletes their account is taken out (where each was up to stays); a business owner's inbox goes with theirs
  await c.query(`update profiles set deleted_at = now() where id = '${U.DV}'`);
  q = await c.query(`select count(*) filter (where deleted_at is not null and email is null and first_name is null and message = '')::int gone, count(*)::int n,
    string_agg(status, ',' order by id) s from dealer_leads where store_id = ${STD}`);
  ok('leads inbox: a buyer who deletes their account is taken out of it', q.rows[0].gone === 2 && q.rows[0].n === 2 && q.rows[0].s === 'sold,new', JSON.stringify(q.rows));
  r = await as('DS', `select dealer_inbox() i`); I = r.rows?.[0]?.i || {};
  ok('leads inbox: and shown that way', I.leads?.every((l) => l.deleted === true && l.email === null && l.preview === ''), JSON.stringify(I));

  // kept for 12 months
  await c.query(`update dealer_leads set created_at = now() - interval '13 months' where id = ${L1.id}`);
  r = await as('DS', `select dealer_leads_prune() n`); ok('leads inbox: the tidy-up is the server\'s', !!r.error, r.error);
  r = await as('service', `select dealer_leads_prune() n`);
  ok('leads inbox: kept for 12 months', r.rows?.[0]?.n === 1 && Number((await c.query(`select count(*) n from dealer_leads where id = ${L1.id}`)).rows[0].n) === 0, JSON.stringify(r.rows || r.error));
  await c.query(`update profiles set deleted_at = now() where id = '${U.DS}'`);
  ok('leads inbox: a business owner who deletes their account loses its inbox',
    Number((await c.query(`select count(*) n from dealer_leads where store_id = ${STD}`)).rows[0].n) === 0, 'owner');
}

// ---------- monthly invoicing (migration 82): a business's account, its charges as they're made, one invoice a month, the direct debit, holds ----------
{
  Object.assign(U, { BZ: '8a8a8a8a-0000-4000-8000-00000000008a', BY: '8b8b8b8b-0000-4000-8000-00000000008b', NB: '8c8c8c8c-0000-4000-8000-00000000008c' });
  await c.query(`insert into auth.users (id, email) values ('${U.BZ}', 'billie@x.example'), ('${U.BY}', 'bo@x.example'), ('${U.NB}', 'nell@x.example')`);
  for (const [k, first, mob] of [['BZ', 'Billie', '0491570011'], ['BY', 'Bo', '0491570012'], ['NB', 'Nell', '0491570013']]) {
    await c.query(`update profiles set details_done=true, first_name=$2, last_name='Bizz', mobile=$3, mobile_verified=true, id_status='verified',
      terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id=$1`, [U[k], first, mob]);
  }
  await c.query(`update profiles set company_name = 'Billie Bizz Wreckers Pty Ltd', abn = '51824753556' where id = '${U.BZ}'`);
  for (const k of ['BZ', 'BY', 'NB']) { const t = await as(k, `select topup_start(10, 'card') t`); await as('service', `select record_topup(${t.rows?.[0]?.t?.id}, 'pi_auth_${k}')`); }
  const mkb = async (o = {}) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    const parts = o.cat === 'car-parts';
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
        vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status, asking_price, buy_now_price, condition)
      values (${id}, 'draft', '${o.title || '2019 Toyota Corolla'}', '${o.cat || 'cars'}', ${parts ? 'null' : "'hatch'"}, ${parts ? "'part'" : "'car'"}, ${parts ? 'null' : 2019}, 'Toyota', 'Corolla', 'QLD', 'Rocklea', '4106',
        ${o.start ?? 15000}, now() + interval '30 days', ${parts ? 'null' : "'unregistered'"}, '${o.method || 'auction'}', '${o.seller || U.BZ}', ${parts ? 'null' : `'JTDKB000000${String(id).padStart(6, '0')}'`}, now(), 'none', 'drives', false,
        listing_check_keys(), ${parts ? 'null' : 60000}, 'inc', ${o.asking ?? 'null'}, ${o.buyNow ?? 'null'}, ${parts ? "'used'" : 'null'})`);
    await c.query(`insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address) values (${id}, ${o.reserve ?? 'null'}, now(), '1 Sample Street, Rocklea QLD 4106')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${o.seller || U.BZ}', 'test', 'Billie', '{}', '{}')`);
    return id;
  };
  const nums = async () => (await c.query(`select billing_numbers(id) n from billing_accounts where user_id = '${U.BZ}'`)).rows[0]?.n || {};
  const lines = async (source, ref) => (await c.query(`select string_agg(l.account || ' ' || trim_scale(l.amount), ', ' order by l.account, l.amount) s from ledger_lines l
    join ledger_journals j on j.id = l.journal_id where j.source = $1 and j.ref = $2`, [source, String(ref)])).rows[0].s;
  const notice = async (title) => (await c.query(`select body from notifications where user_id = '${U.BZ}' and title = $1 order by created_at desc limit 1`, [title])).rows[0]?.body || '';
  const ver = (await c.query(`select value->>'seller_version' v from settings where key = 'terms'`)).rows[0].v || '2026-12-21';

  // who can: a business (its name and a valid ABN), authenticated, with a way to pay saved, the terms agreed
  let r = await as('NB', `select my_invoicing() m`); ok('invoicing: a member who isn\'t a business is told so', r.rows?.[0]?.m?.business === false && r.rows[0].m.account === null, JSON.stringify(r.rows || r.error));
  r = await as('NB', `select billing_ask($1) a`, [ver]); ok('invoicing: it\'s for businesses (a name and a valid ABN)', r.error?.includes('billing_business'), r.error);
  r = await as('BZ', `select billing_ask($1) a`, [ver]); ok('invoicing: a way to pay comes first', r.error?.includes('billing_no_method'), r.error);
  r = await as('BZ', `select billing_method_saved('${U.BZ}', 'direct_debit', 'cus_bz', 'pm_bz', 'mandate_bz', 'https://stripe.example/mandate', null, '3456')`);
  ok('invoicing: only the server saves a way to pay (after Stripe has)', !!r.error, r.error);
  r = await as('service', `select billing_method_saved('${U.BZ}', 'direct_debit', 'cus_bz', 'pm_bz', 'mandate_bz', 'https://stripe.example/mandate', null, '3456') x`);
  ok('invoicing: a bank account saved for direct debit, not asked yet', r.rows?.[0]?.x?.status === 'new', JSON.stringify(r.rows || r.error));
  r = await as('BZ', `select billing_ask('not a version') a`); ok('invoicing: asking says which terms were agreed', r.error?.includes('terms_outdated'), r.error);
  r = await as('BZ', `select billing_ask($1) a`, [ver]); ok('invoicing: a business asks', r.rows?.[0]?.a?.status === 'asked', JSON.stringify(r.rows || r.error));
  r = await as('BZ', `select billing_ask($1) a`, [ver]); ok('invoicing: once until our team decides', r.error?.includes('billing_asked'), r.error);
  ok('invoicing: told we\'re checking it', (await notice("We've got your request for monthly invoicing")).includes('usually within a business day'));
  r = await as('ADM', `select admin_today() t`); ok('invoicing: the staff dashboard counts it', r.rows?.[0]?.t?.invoicing >= 1, JSON.stringify(r.rows?.[0]?.t?.invoicing));
  r = await as('BZ', `select * from billing_accounts`); ok('invoicing: the accounts are server only', !!r.error || (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('BZ', `select admin_billing_list() l`); ok('invoicing: only staff see the businesses', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_billing_list() l`); const ACC = (r.rows?.[0]?.l || []).find((a) => a.user_id === U.BZ) || {};
  ok('invoicing: staff see it first, to decide', ACC.status === 'asked' && r.rows[0].l[0].status === 'asked' && ACC.company_name === 'Billie Bizz Wreckers Pty Ltd' && ACC.last4 === '3456', JSON.stringify(ACC));
  r = await as('BZ', `select admin_billing(${ACC.id}, 'approve', 2000) x`); ok('invoicing: only staff decide', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_billing(${ACC.id}, 'approve', 50) x`); ok('invoicing: a limit from $100 to $100,000', r.error?.includes('billing_limit_value'), r.error);
  r = await as('ADM', `select admin_billing(${ACC.id}, 'decline', null, 'no') x`); ok('invoicing: declining says why', r.error?.includes('reason_needed'), r.error);
  r = await as('ADM', `select admin_billing(${ACC.id}, 'approve', 2000) x`); ok('invoicing: approved with a $2,000 limit', r.rows?.[0]?.x?.status === 'open' && r.rows[0].x.move_store === null, JSON.stringify(r.rows || r.error));
  ok('invoicing: told it\'s on, with its limit and how it\'s paid', (await notice('Monthly invoicing is on')).includes('Your limit is $2,000') && (await notice('Monthly invoicing is on')).includes('your bank account ending 3456'));
  r = await as('BZ', `select me() m`); ok('invoicing: me() says it\'s on', r.rows?.[0]?.m?.invoicing?.status === 'open' && r.rows[0].m.invoicing.hold === null, JSON.stringify(r.rows?.[0]?.m?.invoicing));

  // a listing put on the account: charged as it's made, posted to Business accounts, the listing fee not posted again
  const L1 = await mkb({ reserve: 15000 });
  r = await as('BZ', `select listing_quote(${L1}, '{"package":"standard"}'::jsonb) q`); const DUE1 = Number(r.rows?.[0]?.q?.due);
  r = await as('BZ', `select pay_listing_on_account(${L1}, '{"package":"standard"}'::jsonb) q`); ok('invoicing: a listing\'s fee goes on the account', r.rows?.[0]?.q?.has_paid === true && DUE1 > 0, JSON.stringify(r.rows || r.error));
  let q = await c.query(`select f.stripe_payment_intent i, c.id, c.kind, c.amount::numeric a, c.gst::numeric g, c.fee_account, c.invoice_id, c.plan->>'package' p
    from listing_fees f join billing_charges c on 'account:' || c.id = f.stripe_payment_intent where f.lot_id = ${L1}`); const C1 = q.rows[0] || {};
  ok('invoicing: the fee records its charge, its GST a tenth of it to the cent', C1.kind === 'listing' && Number(C1.a) === DUE1 && Number(C1.g) === Math.round(DUE1 / 11 * 100) / 100
    && C1.fee_account === '4110' && C1.invoice_id === null && C1.p === 'standard', JSON.stringify(q.rows));
  const gst1 = Math.round(DUE1 / 11 * 100) / 100;
  ok('invoicing: posted as the charge (1130 for the business, the fee before GST, the GST)', (await lines('billing_charge', C1.id)) === `1130 ${DUE1}, 2200 ${-gst1}, 4110 ${-(Math.round((DUE1 - gst1) * 100) / 100)}`, await lines('billing_charge', C1.id));
  q = await c.query(`select count(*)::int n from ledger_journals where source = 'listing_fee' and lot_id = ${L1}`); ok("invoicing: the listing fee isn't posted a second time", q.rows[0].n === 0, JSON.stringify(q.rows));
  r = await as('service', `update lots set status = 'live' where id = ${L1} returning status`); ok('invoicing: the listing goes live, paid for', r.rows?.[0]?.status === 'live', r.error);
  r = await as('BZ', `select pay_listing_on_account(${L1}, '{"package":"premium"}'::jsonb) q`);
  q = await c.query(`select kind from billing_charges where lot_id = ${L1} order by id`); ok('invoicing: promoting it later is an upgrade on the account', q.rows.map((x) => x.kind).join() === 'listing,upgrade', JSON.stringify([q.rows, r.error, r.rows]));
  r = await as('BY', `select pay_listing_on_account(${L1}, null) q`); ok("invoicing: only the seller puts their listing on their account", r.error?.includes('not_seller'), r.error);
  const L0 = await mkb({ seller: U.BY, reserve: 15000 });
  r = await as('BY', `select pay_listing_on_account(${L0}, '{"package":"basic"}'::jsonb) q`); ok('invoicing: not without an account of their own', r.error?.includes('billing_off'), r.error);

  // its limit, and holds: nothing new goes on it
  let N = await nums();
  ok('invoicing: what\'s on it is counted against the limit', Number(N.unbilled) > 0 && Number(N.exposure) === Number(N.unbilled) && Number(N.room) === 2000 - Number(N.unbilled), JSON.stringify(N));
  await as('ADM', `select admin_billing(${ACC.id}, 'limit', 100)`);
  const L2 = await mkb({ reserve: 15000 });
  r = await as('BZ', `select pay_listing_on_account(${L2}, '{"package":"premium"}'::jsonb) q`);
  ok('invoicing: over its limit it\'s refused, in words', r.error?.includes('billing:That would take your account over its limit of $100'), r.error);
  await as('ADM', `select admin_billing(${ACC.id}, 'limit', 2000)`);
  r = await as('ADM', `select admin_billing(${ACC.id}, 'hold', null, 'Checking a payment') x`); ok('invoicing: staff put it on hold, saying why', r.rows?.[0]?.x?.hold === 'staff', JSON.stringify(r.rows || r.error));
  r = await as('BZ', `select pay_listing_on_account(${L2}, '{"package":"premium"}'::jsonb) q`); ok('invoicing: on hold, nothing new goes on it', r.error?.includes('billing_hold'), r.error);
  r = await as('ADM', `select admin_billing(${ACC.id}, 'release') x`); ok('invoicing: and take it off', r.rows?.[0]?.x?.hold === null, JSON.stringify(r.rows || r.error));

  // a higher price band, while it's on: on the account, not the balance
  const before = Number((await c.query(`select balance_of('${U.BZ}')::numeric b`)).rows[0].b);
  r = await as('service', `select seller_edit_listing(${L1}, '${U.BZ}', '{"start_price": 15000}'::jsonb, 40000, 1000) e`);
  q = await c.query(`select kind, amount::numeric a, plan->>'raised' raised from billing_charges where lot_id = ${L1} order by id desc limit 1`);
  ok('invoicing: a higher price band goes on the account', q.rows[0]?.kind === 'raised' && Number(q.rows[0].a) > 0 && q.rows[0].raised === 'true', JSON.stringify([q.rows, r.error]));
  ok('invoicing: ...and not on the balance', Number((await c.query(`select balance_of('${U.BZ}')::numeric b`)).rows[0].b) === before);

  // parts sold: the success fee on the account (whatever its limit), given back if the sale falls through
  const P1 = await mkb({ cat: 'car-parts', title: 'Four alloy wheels', start: 300, buyNow: 450 });
  await as('BZ', `select pay_listing_on_account(${P1}, '{"package":"basic"}'::jsonb)`);
  await as('service', `update lots set status = 'live' where id = ${P1}`);
  r = await as('BY', `select buy_now(${P1}) x`); ok('invoicing: parts bought with Buy Now', !r.error, r.error);
  q = await c.query(`select c.id, c.kind, c.amount::numeric a, c.fee_account, c.sale_invoice, (select count(*)::int from balance_entries e where e.lot_id = ${P1} and e.kind = 'success_fee') b
    from billing_charges c where c.lot_id = ${P1} and c.kind = 'success_fee'`); const SF = q.rows[0] || {};
  ok('invoicing: the $44.55 success fee goes on the account, not the balance', Number(SF.a) === 44.55 && SF.fee_account === '4130' && SF.b === 0, JSON.stringify(q.rows));
  ok('invoicing: the seller is told it\'s on their account', (await notice('Success fee: Four alloy wheels')).includes('has gone on your account'));
  await as('service', `update invoices set status = 'cancelled' where id = '${SF.sale_invoice}'`);
  await as('service', `update invoices set status = 'paid' where id = '${SF.sale_invoice}'`); await as('service', `update invoices set status = 'cancelled' where id = '${SF.sale_invoice}'`);
  q = await c.query(`select kind, amount::numeric a, note, credits from billing_charges where credits = ${SF.id}`);
  ok('invoicing: the sale fell through, the success fee is given back once', q.rows.length === 1 && Number(q.rows[0].a) === -44.55 && q.rows[0].note === 'the sale fell through', JSON.stringify(q.rows));
  r = await as('service', `select metric, value::numeric v from market_daily_money((now() at time zone 'Australia/Brisbane')::date) where metric = 'success_fees'`);
  ok('invoicing: the day\'s success fees count the account\'s, given back', r.rows?.length === 1, JSON.stringify(r.rows || r.error));

  // a refunded listing fee comes off the account
  const L3 = await mkb({ reserve: 15000 });
  await as('BZ', `select pay_listing_on_account(${L3}, '{"package":"standard"}'::jsonb)`);
  await as('service', `update lots set status = 'cancelled' where id = ${L3}`);
  r = await as('ADM', `select admin_refund_listing_fee(${L3}, 'Listed by mistake') x`); const RF = Number(r.rows?.[0]?.x);
  q = await c.query(`select c.amount::numeric a, c.note, (select status from listing_fees where lot_id = ${L3}) s from billing_charges c join billing_charges o on o.id = c.credits where o.lot_id = ${L3}`);
  ok('invoicing: a refunded fee on the account is a credit on it', RF > 0 && Number(q.rows[0]?.a) === -RF && q.rows[0].note === 'Listed by mistake' && q.rows[0].s === 'refunded', JSON.stringify([q.rows, r.error]));
  ok('invoicing: ...and the business is told it\'s off their account', (await notice("We've refunded your listing fee")).includes('off your account'));
  q = await c.query(`select count(*)::int n from ledger_journals where source = 'listing_fee' and lot_id = ${L3}`); ok('invoicing: the refund is posted as the credit only', q.rows[0].n === 0, JSON.stringify(q.rows));

  // its store's months on the account: started, a dearer plan's rest of the month, renewed by the clock
  r = await as('BZ', `select store_save('{"slug":"billie-bizz","name":"Billie Bizz Wreckers"}'::jsonb) id`); const BST = Number(r.rows?.[0]?.id);
  await as('ADM', `select admin_store(${BST}, 'approve')`);
  r = await as('BZ', `select billing_store_start(${BST}) x`); ok('invoicing: members can\'t start a store on the account themselves (the API does)', !!r.error, r.error);
  r = await as('service', `select billing_store_start(${BST}) x`); const SS = r.rows?.[0]?.x || {};
  q = await c.query(`select s.paid_until > now() live, p.billing, p.stripe_subscription sub, (select string_agg(kind || ' ' || trim_scale(amount), ', ' order by id) from billing_charges where store_id = ${BST}) ch,
    (select stripe_invoice from store_payments where store_id = ${BST} order by id desc limit 1) inv, (select setup::numeric from store_payments where store_id = ${BST} order by id desc limit 1) setup
    from stores s join store_private p on p.store_id = s.id where s.id = ${BST}`); const SQ = q.rows[0] || {};
  ok('invoicing: the store starts on the account, its first month and setup on it', SS.live === true && SQ.live === true && SQ.billing === 'account' && SQ.sub === `account:${BST}`
    && SQ.ch === 'store 71.5, store_setup 359.7' && /^account:\d+$/.test(SQ.inv) && Number(SQ.setup) === 359.7, JSON.stringify([SS, SQ]));
  q = await c.query(`select count(*)::int n from ledger_journals where source = 'store_payment' and member = '${U.BZ}'`); ok("invoicing: the store's payment isn't posted again", q.rows[0].n === 0);
  ok('invoicing: told its store is live, on its account', (await notice('Your store is live')).includes("It's on your account, for your next monthly invoice."));
  await as('ADM', `select admin_store(${BST}, 'dealer_ok', 'A wrecker: no dealer licence needed')`);
  r = await as('service', `select billing_store_change(${BST}, 'lite', 10) x`); const CH = r.rows?.[0]?.x || {};
  q = await c.query(`select plan, listing_limit from store_private where store_id = ${BST}`);
  ok('invoicing: a dearer plan starts now, the rest of the month on the account', CH.when === 'now' && Number(CH.charged) > 0 && q.rows[0].plan === 'lite' && q.rows[0].listing_limit === 10, JSON.stringify([CH, q.rows, r.error]));
  q = await c.query(`select kind, part from billing_charges c join store_payments p on p.stripe_invoice = 'account:' || c.id where c.store_id = ${BST} order by c.id desc limit 1`);
  ok("invoicing: ...recorded as the rest of the month", q.rows[0]?.kind === 'store_part' && q.rows[0].part === true, JSON.stringify(q.rows));

  // the month's invoice, on the 1st: every charge so far, due on the 20th, emailed
  const NEXT = `(date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '1 month' + interval '2 hours') at time zone 'Australia/Brisbane'`;
  r = await as('BZ', `select billing_issue(now())`); ok('invoicing: only the clock issues invoices', !!r.error, r.error);
  r = await as('service', `select billing_issue(now()) n`); ok("invoicing: nothing's issued before the month ends", r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select billing_issue(${NEXT}) n`); ok('invoicing: on the 1st, one invoice', r.rows?.[0]?.n === 1, JSON.stringify(r.rows || r.error));
  r = await as('service', `select billing_issue(${NEXT}) n`); ok('invoicing: and only one', r.rows?.[0]?.n === 0, JSON.stringify(r.rows || r.error));
  q = await c.query(`select i.id, i.total::numeric t, i.gst::numeric g, to_char(i.due_on, 'DD') due, to_char(i.issued_on, 'DD') iss, i.billed_to->>'abn' abn,
    (select sum(amount)::numeric from billing_charges where invoice_id = i.id) s, (select sum(gst)::numeric from billing_charges where invoice_id = i.id) sg,
    (select count(*)::int from billing_charges where account_id = i.account_id and invoice_id is null) left_over from billing_invoices i where i.user_id = '${U.BZ}'`);
  const INV1 = q.rows[0] || {};
  ok("invoicing: it's every charge, its GST theirs, issued on the 1st and due on the 20th", Number(INV1.t) === Number(INV1.s) && Number(INV1.g) === Number(INV1.sg) && Number(INV1.t) > 0
    && INV1.due === '20' && INV1.iss === '01' && INV1.abn === '51824753556' && INV1.left_over === 0, JSON.stringify(q.rows));
  const no1 = `INV-${String(INV1.id).padStart(5, '0')}`;
  r = await as('service', `select body from notifications where user_id = '${U.BZ}' and title like 'Your Tyrebiter invoice for %' order by created_at desc limit 1`);
  ok('invoicing: emailed, with what it is, when it\'s due and how it\'s taken', (r.rows?.[0]?.body || '').includes(`Your invoice ${no1} for `) && r.rows[0].body.includes('due on ')
    && r.rows[0].body.includes('your bank account ending 3456') && r.rows[0].body.includes(`with ${no1} as the reference`), JSON.stringify(r.rows));
  r = await as('BZ', `select billing_invoice_doc(${INV1.id}) d`); const DOC = r.rows?.[0]?.d || {};
  ok('invoicing: the business reads its invoice, line by line', DOC.number === no1 && DOC.lines?.length >= 6 && DOC.status === 'open' && DOC.lines.some((l) => l.kind === 'credit' && l.of?.kind === 'success_fee'), JSON.stringify(DOC).slice(0, 400));
  r = await as('BY', `select billing_invoice_doc(${INV1.id}) d`); ok("invoicing: nobody else's", r.error?.includes('not_found'), r.error);
  r = await as('ADM', `select billing_invoice_doc(${INV1.id}) d`); ok('invoicing: staff read any', r.rows?.[0]?.d?.number === no1, r.error);

  // the 20th: taken by direct debit once, on its way, then in
  const DUE20 = `((date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '1 month' + interval '19 days 10 hours') at time zone 'Australia/Brisbane')`;
  r = await as('service', `select billing_debits_due(${NEXT}) d`); ok('invoicing: nothing taken before its due day', (r.rows?.[0]?.d || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select billing_debits_due(${DUE20}) d`); const D1 = (r.rows?.[0]?.d || [])[0] || {};
  ok("invoicing: on the 20th, a debit for what's owing from its bank account", Number(D1.amount) === Number(INV1.t) && D1.method === 'direct_debit' && D1.payment_method === 'pm_bz' && D1.mandate === 'mandate_bz',
    JSON.stringify(r.rows || r.error));
  await as('service', `select billing_debit_result(${D1.id}, 'pi_debit_1', 'processing')`);
  r = await as('service', `select billing_debits_due(${DUE20}) d`); ok('invoicing: once a due day, and not while one is on its way', (r.rows?.[0]?.d || []).length === 0, JSON.stringify(r.rows));
  N = await nums(); ok('invoicing: on its way, nothing more is due', Number(N.due) === 0 && Number(N.pending) === Number(INV1.t), JSON.stringify(N));
  r = await as('service', `select billing_stripe_paid('pi_debit_1', '${U.BZ}', ${INV1.t}, 'direct_debit') p`);
  N = await nums(); ok('invoicing: in, nothing owing', Number(N.owing) === 0 && Number(N.paid) === Number(INV1.t), JSON.stringify(N));
  ok('invoicing: the payment posted (Stripe against Business accounts)', (await lines('billing_payment', D1.id)) === `1110 ${Number(INV1.t)}, 1130 ${-Number(INV1.t)}`, await lines('billing_payment', D1.id));
  r = await as('service', `select * from stripe_payment_of('pi_debit_1', null)`); ok("invoicing: matching with Stripe knows the payment", r.rows?.[0]?.matched === `billing_payment:${D1.id}`, JSON.stringify(r.rows));
  r = await as('BZ', `select my_invoicing() m`); const MI = r.rows?.[0]?.m || {};
  ok('invoicing: the business sees its invoice paid and the payment', MI.invoices?.[0]?.status === 'paid' && MI.payments?.[0]?.status === 'paid' && MI.account?.last4 === '3456', JSON.stringify(MI).slice(0, 300));

  // next month: a debit that didn't go through, overdue, on hold, paid by bank transfer naming the invoice
  const L4 = await mkb({ reserve: 15000 });
  await as('BZ', `select pay_listing_on_account(${L4}, '{"package":"premium"}'::jsonb)`);
  const NEXT2 = `(date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '2 months' + interval '2 hours') at time zone 'Australia/Brisbane'`;
  await c.query(`update billing_charges set charged_at = ${NEXT} where lot_id = ${L4}`);
  r = await as('service', `select billing_issue(${NEXT2}) n`); q = await c.query(`select id, total::numeric t from billing_invoices where user_id = '${U.BZ}' order by id desc limit 1`); const INV2 = q.rows[0] || {};
  const DUE2 = `((date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '2 months' + interval '19 days 10 hours') at time zone 'Australia/Brisbane')`;
  r = await as('service', `select billing_debits_due(${DUE2}) d`); const D2 = (r.rows?.[0]?.d || [])[0] || {};
  r = await as('service', `select billing_debit_result(${D2.id}, 'pi_debit_2', 'failed', 'Insufficient funds') s`); ok("invoicing: a debit that didn't go through", r.rows?.[0]?.s === 'failed', JSON.stringify(r.rows || r.error));
  ok('invoicing: the business is told, and when it goes on hold', (await notice("Your payment didn't go through")).includes('goes on hold'));
  const LATE = `((date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '2 months' + interval '24 days 10 hours') at time zone 'Australia/Brisbane')`;
  r = await as('service', `select billing_sweep(${DUE2}) s`); ok("invoicing: not on hold on the day it was due", r.rows?.[0]?.s?.held === 0, JSON.stringify(r.rows || r.error));
  r = await as('service', `select billing_sweep(${LATE}) s`); ok('invoicing: three days past due, on hold', r.rows?.[0]?.s?.held === 1, JSON.stringify(r.rows || r.error));
  ok('invoicing: told it\'s on hold', (await notice('Your account is on hold')).includes('overdue'));
  // (its store's dealer package covers its listings now: a part's promotion still costs)
  const P2 = await mkb({ cat: 'car-parts', title: 'Tow bar', start: 100 });
  r = await as('BZ', `select pay_listing_on_account(${P2}, '{"package":"premium"}'::jsonb) q`); ok('invoicing: on hold for being overdue, nothing new goes on it', r.error?.includes('billing_hold'), r.error);
  // (its invoices overdue by today's date too, as staff see it: each due day moved back the same, so they stay in order)
  await c.query(`update billing_invoices set due_on = due_on - ((select due_on from billing_invoices where id = ${INV2.id}) - ((now() at time zone 'Australia/Brisbane')::date - 10))
    where account_id = ${ACC.id}`);
  r = await as('ADM', `select admin_billing(${ACC.id}, 'release') x`); ok("invoicing: staff can't take it off hold while it's overdue", r.error?.includes('billing_overdue'), r.error);
  const today = (await c.query(`select (now() at time zone 'Australia/Brisbane')::date::text d`)).rows[0].d;
  r = await as('ADM', `select bank_statement('CSVData.csv', $1::jsonb) r`, [JSON.stringify([
    { day: today, amount: Number(INV2.t), description: `TRANSFER FROM BILLIE BIZZ inv ${INV2.id}`, balance: 5000 },
    { day: today, amount: 12, description: 'TRANSFER REF INV-99999', balance: 5012 }])]);
  const BR = r.rows?.[0]?.r || {};
  q = await c.query(`select b.matched, b.problem from bank_lines b where b.description like '%BILLIE BIZZ%' or b.description like '%INV-99999%' order by b.id`);
  ok('invoicing: a bank transfer naming the invoice is recorded and matched; one naming no invoice of ours is for a person', /^billing:\d+$/.test(q.rows[0]?.matched || '') && q.rows[1]?.problem?.includes("isn't one of our invoices"),
    JSON.stringify([BR, q.rows]));
  const PB = Number(String(q.rows[0]?.matched || '').split(':')[1]);
  ok('invoicing: posted as a bank transfer, then the bank', (await lines('billing_payment', PB)) === `1120 ${Number(INV2.t)}, 1130 ${-Number(INV2.t)}`, await lines('billing_payment', PB));
  r = await as('service', `select hold from billing_accounts where id = ${ACC.id}`); ok('invoicing: paid, it comes off hold', r.rows?.[0]?.hold === null, JSON.stringify(r.rows));
  ok('invoicing: and the business is told', (await notice('Monthly invoicing is back on')).includes('off hold'));

  // the store renews on the account at the end of its month; not while on hold
  await c.query(`update stores set paid_until = now() + interval '2 days' where id = ${BST}`);
  r = await as('service', `select billing_sweep(now()) s`); q = await c.query(`select paid_until > now() + interval '27 days' p from stores where id = ${BST}`);
  ok("invoicing: the store's next month goes on the account", r.rows?.[0]?.s?.renewed === 1 && q.rows[0].p === true, JSON.stringify([r.rows || r.error, q.rows]));
  await as('ADM', `select admin_billing(${ACC.id}, 'hold', null, 'Checking the account')`);
  await c.query(`update stores set paid_until = now() + interval '1 day' where id = ${BST}`);
  r = await as('service', `select billing_sweep(now()) s`); ok("invoicing: on hold, the store doesn't renew", r.rows?.[0]?.s?.renewed === 0 && r.rows[0].s.waiting === 1, JSON.stringify(r.rows || r.error));
  ok('invoicing: told it hasn\'t renewed', (await notice("Your store hasn't renewed")).includes('while it'));
  await as('ADM', `select admin_billing(${ACC.id}, 'release')`);

  // the month's store renewals invoiced, then a month of nothing but a credit: an adjustment note, off what's owing straight away
  const NEXT3 = `(date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '3 months' + interval '2 hours') at time zone 'Australia/Brisbane'`;
  const NEXT4 = `(date_trunc('month', now() at time zone 'Australia/Brisbane') + interval '4 months' + interval '2 hours') at time zone 'Australia/Brisbane'`;
  await c.query(`update billing_charges set charged_at = ${NEXT2} where invoice_id is null and account_id = ${ACC.id}`);
  await as('service', `select billing_issue(${NEXT3})`);
  const UP = (await c.query(`select id, amount::numeric a from billing_charges where lot_id = ${L1} and kind = 'upgrade'`)).rows[0] || {};
  r = await as('service', `select billing_credit(${UP.id}, 'Goodwill') x`); const CR = Number(r.rows?.[0]?.x);
  await c.query(`update billing_charges set charged_at = ${NEXT3} where id = ${CR}`);
  r = await as('service', `select billing_issue(${NEXT4}) n`);
  q = await c.query(`select id, total::numeric t, due_on = issued_on same from billing_invoices where user_id = '${U.BZ}' order by id desc limit 1`); const ADJ = q.rows[0] || {};
  ok('invoicing: a month of nothing but a credit is an adjustment note, off what\'s owing straight away', r.rows?.[0]?.n === 1 && Number(ADJ.t) === -Number(UP.a) && ADJ.same === true, JSON.stringify([q.rows, UP]));
  r = await as('service', `select body from notifications where user_id = '${U.BZ}' and title like 'Your Tyrebiter adjustment note for %' order by created_at desc limit 1`);
  ok('invoicing: emailed as an adjustment note', (r.rows?.[0]?.body || '').includes(`takes $${Number(UP.a)} (including GST) off what you owe`), JSON.stringify(r.rows));
  r = await as('service', `select billing_credit(${UP.id}, 'Again') x`); ok('invoicing: a charge is given back once', Number(r.rows?.[0]?.x) === CR, JSON.stringify(r.rows || r.error));
  r = await as('BZ', `select my_invoicing() m`); ok('invoicing: shown as a credit', r.rows?.[0]?.m?.invoices?.[0]?.status === 'credit', JSON.stringify(r.rows?.[0]?.m?.invoices?.[0]));

  // the books hold every business's account to its charges and payments
  r = await as('service', `select ledger_check() k`); const K = r.rows?.[0]?.k || {};
  ok('invoicing: the money check holds every account to its charges and payments', K.unbalanced === 0 && K.members_off === 0 && K.unposted === 0, JSON.stringify(K));

  // turning it off: nothing new on it, the store not renewed on it, and what's owing stops the account being deleted
  r = await as('service', `select account_deletion_blockers('${U.BZ}') b`);
  ok('invoicing: an account can\'t be deleted while monthly invoicing is on', (r.rows?.[0]?.b || []).some((x) => x.includes('Monthly invoicing is still on')), JSON.stringify(r.rows));
  r = await as('BZ', `select billing_close() x`); ok('invoicing: the business turns it off', r.rows?.[0]?.x?.status === 'closed', JSON.stringify(r.rows || r.error));
  q = await c.query(`select cancel_at is not null stopping from store_private where store_id = ${BST}`); ok("invoicing: its store isn't renewed on it", q.rows[0].stopping === true, JSON.stringify(q.rows));
  r = await as('BZ', `select pay_listing_on_account(${P2}, '{"package":"premium"}'::jsonb) q`); ok('invoicing: off, nothing goes on it', r.error?.includes('billing_off'), r.error);
  r = await as('BZ', `select billing_close() x`); ok("invoicing: off is off", r.error?.includes('billing_off'), r.error);
  r = await as('anon', `select my_invoicing() m`); ok('invoicing: visitors have no account', !!r.error, r.error);
}

// ---------- entitlements (migration 83): what a listing has, the nightly check that nothing shows more, free promotions ----------
{
  Object.assign(U, { EN: '8d8d8d8d-0000-4000-8000-00000000008d' });
  await c.query(`insert into auth.users (id, email) values ('${U.EN}', 'enid@x.example')`);
  await c.query(`update profiles set details_done=true, first_name='Enid', last_name='Entwistle', mobile='0491570021', mobile_verified=true, id_status='verified',
    terms_version=(select value->>'buyer_version' from settings where key = 'terms') where id='${U.EN}'`);
  { const t = await as('EN', `select topup_start(300, 'card') t`); await as('service', `select record_topup(${t.rows?.[0]?.t?.id}, 'pi_auth_EN')`); }
  const mke = async (o = {}) => {
    const id = Number((await c.query(`select nextval('lot_number_seq')::bigint id`)).rows[0].id);
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, year, make, model, state, suburb, postcode, start_price, ends_at, registration, method, seller_id,
        vin, ppsr_checked_at, write_off_status, runs, statutory_warranty, verified, odometer, gst_status)
      values (${id}, 'draft', '${o.title || '2018 Mazda CX-5 Maxx'}', 'cars', 'suv', 'car', 2018, 'Mazda', 'CX-5', 'QLD', 'Rocklea', '4106', 12000, now() + interval '30 days', 'unregistered',
        'auction', '${U.EN}', 'JM0KF000000${String(id).padStart(6, '0')}', now(), 'none', 'drives', false, listing_check_keys(), 80000, 'inc')`);
    await c.query(`insert into lot_private (lot_id, reserve_price, ownership_checked_at, seller_address) values (${id}, 12000, now(), '2 Sample Street, Rocklea QLD 4106')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${U.EN}', 'test', 'Enid', '{}', '{}')`);
    return id;
  };
  const ent = async (who, lot) => (await as(who, `select listing_entitled(${lot}) e`)).rows?.[0]?.e ?? null;
  const check = async () => (await c.query(`select entitlement_check() v`)).rows[0].v;
  const said = async (title) => (await c.query(`select body from notifications where user_id = '${U.EN}' and title = $1 order by created_at desc limit 1`, [title])).rows[0]?.body || '';

  // a plan in words, as planName() writes it
  let q = await c.query(`select listing_plan_name('{"package":"basic"}') a, listing_plan_name('{"package":"basic","extras":["highlight","feature"]}') b,
    listing_plan_name('{"package":"standard","extras":["feature","subtitle"]}') c2, listing_plan_name('{"package":"premium","extras":["highlight"]}') d, listing_plan_name(null) e`);
  ok('entitlements: a plan in words, as the website writes it', q.rows[0].a === 'Basic' && q.rows[0].b === 'Basic + Home page + Highlight' && q.rows[0].c2 === 'Standard + Home page'
    && q.rows[0].d === 'Premium' && q.rows[0].e === 'Basic', JSON.stringify(q.rows[0]));

  // a draft has nothing yet, and isn't counted against it
  const E1 = await mke();
  let e = await ent('EN', E1);
  ok("entitlements: a draft has nothing paid for yet, and that isn't a problem", e?.has === null && e.beyond === false && e.shows_name === 'Basic', JSON.stringify(e));
  let r = await as('EN', `select pay_listing_from_balance(${E1}, '{"package":"standard"}'::jsonb) q`); ok('entitlements: Standard paid for from the balance', r.rows?.[0]?.q?.has_paid === true, JSON.stringify(r.rows || r.error));
  await as('service', `update lots set status = 'live' where id = ${E1}`);
  e = await ent('EN', E1);
  ok('entitlements: live, it has what was paid for, and shows no more', e?.has_name === 'Standard' && e.shows_name === 'Standard' && e.beyond === false, JSON.stringify(e));
  r = await as('B', `select listing_entitled(${E1}) e`); ok("entitlements: another member doesn't see what someone's listing has", r.rows?.[0]?.e === null, JSON.stringify(r.rows || r.error));
  r = await as('EN', `select entitlement_check() v`); ok('entitlements: the check is the server\'s', !!r.error, r.error);
  r = await as('EN', `select listing_has(${E1}) v`); ok('entitlements: and so is what a listing has, worked out', !!r.error, r.error);
  let v = await check(); ok('entitlements: a listing paid for isn\'t a problem', !(v.examples || []).some((x) => x.id === E1), JSON.stringify(v));

  // promoted any other way: the check finds it
  await c.query(`update lots set package = 'premium' where id = ${E1}`);
  e = await ent('EN', E1); ok('entitlements: shown Premium with Standard paid for is more than it has', e?.beyond === true && e.shows_name === 'Premium' && e.has_name === 'Standard', JSON.stringify(e));
  v = await check(); const X1 = (v.examples || []).find((x) => x.id === E1);
  ok('entitlements: the nightly check names it, with what it shows and what it has', v.listings >= 1 && X1?.kind === 'listing' && X1.shows === 'Premium' && X1.has === 'Standard' && X1.title === '2018 Mazda CX-5 Maxx' && v.live >= 1, JSON.stringify(v));
  await c.query(`update lots set package = 'standard', extras = '{feature}' where id = ${E1}`);
  e = await ent('EN', E1); ok("entitlements: an extra it wasn't paid for is more than it has too", e?.beyond === true && e.shows_name === 'Standard + Home page', JSON.stringify(e));
  await c.query(`update lots set extras = '{subtitle}' where id = ${E1}`);
  e = await ent('EN', E1); ok("entitlements: an extra its package includes isn't (Standard has a subtitle)", e?.beyond === false, JSON.stringify(e));
  await c.query(`update lots set package = 'premium', extras = '{}' where id = ${E1}`);

  // a free promotion, given by staff: Trade Me's promotional credit
  r = await as('EN', `select admin_give_listing(${E1}, '{"package":"premium"}'::jsonb, 'Sorry about the outage') g`); ok('entitlements: only staff give a promotion', r.error?.includes('not_admin'), r.error);
  r = await as('ADM_PW', `select admin_give_listing(${E1}, '{"package":"premium"}'::jsonb, 'Sorry about the outage') g`); ok('entitlements: staff with two-step only', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_give_listing(${E1}, '{"package":"premium"}'::jsonb, 'no') g`); ok('entitlements: giving one says why', r.error?.includes('reason_needed'), r.error);
  q = await c.query(`select listing_price('{"package":"premium"}'::jsonb, listing_lot_band(${E1})) - listing_paid_value(${E1}) d`); const GIFT = Number(q.rows[0].d);
  r = await as('ADM', `select admin_give_listing(${E1}, '{"package":"premium"}'::jsonb, 'Sorry about Tuesday''s outage') g`); const G1 = r.rows?.[0]?.g || {};
  ok('entitlements: given Premium, worth what it would have cost on top', G1.ok === true && G1.name === 'Premium' && Number(G1.value) === GIFT && GIFT > 0, JSON.stringify(r.rows || r.error));
  q = await c.query(`select kind, amount::numeric a, gst::numeric g, reason, given_by, plan->>'package' p, (plan->>'given')::boolean gv from listing_fees where id = ${G1.id}`);
  ok('entitlements: a credit row, no GST, saying who gave it and why', q.rows[0]?.kind === 'credit' && Number(q.rows[0].a) === GIFT && Number(q.rows[0].g) === 0
    && q.rows[0].reason === "Given by Tyrebiter: Sorry about Tuesday's outage" && q.rows[0].given_by === U.ADM && q.rows[0].p === 'premium' && q.rows[0].gv === true, JSON.stringify(q.rows));
  e = await ent('EN', E1);
  ok('entitlements: now it has what it shows, and the seller sees what was given and why', e?.beyond === false && e.has_name === 'Premium'
    && e.given?.[0]?.name === 'Premium' && e.given[0].why === "Sorry about Tuesday's outage", JSON.stringify(e));
  v = await check(); ok('entitlements: the check is clear of it', !(v.examples || []).some((x) => x.id === E1), JSON.stringify(v.examples));
  ok('entitlements: the seller is told it\'s free, and has no cash value', (await said('A free promotion for your listing')) === `We've given your listing "2018 Mazda CX-5 Maxx" Premium, free: Sorry about Tuesday's outage. It has no cash value, and it lasts as long as the listing does.`,
    await said('A free promotion for your listing'));
  q = await c.query(`select count(*)::int n from ledger_journals where source = 'listing_fee' and ref = '${G1.id}'`); ok('entitlements: no money moved, so the books post nothing', q.rows[0].n === 0, JSON.stringify(q.rows));
  r = await as('ADM', `select admin_give_listing(${E1}, '{"package":"standard"}'::jsonb, 'Second time round') g`); ok('entitlements: nothing to give what it already has', r.error?.includes('give_nothing'), r.error);
  r = await as('ADM', `select admin_give_listing(${E1}, '{"package":"premium","extras":["feature"]}'::jsonb, 'Home page as well') g`);
  ok("entitlements: an extra Premium includes isn't more", r.error?.includes('give_nothing'), r.error);
  r = await as('ADM', `select admin_listing(${E1}) l`); const AL = r.rows?.[0]?.l || {};
  const GF = (AL.fees || []).find((f) => f.id === G1.id);
  ok("entitlements: staff's view of the listing names the gift, who gave it, and what it has", GF?.given === true && GF.given_by?.first_name === null && AL.has?.has_name === 'Premium' && AL.has.beyond === false,
    JSON.stringify([GF, AL.has]));
  r = await as('ADM', `select admin_give_listing(10432, '{"package":"premium"}'::jsonb, 'A sample listing') g`); ok('entitlements: only a listing with a seller', r.error?.includes('give_listing'), r.error);
  await c.query(`update lots set status = 'sold' where id = ${E1}`);
  r = await as('ADM', `select admin_give_listing(${E1}, '{"package":"premium","extras":["subtitle"]}'::jsonb, 'Too late for this one') g`); ok("entitlements: not once it's sold", r.error?.includes('give_listing'), r.error);
  e = await ent('EN', E1); ok("entitlements: a sold listing isn't checked", e?.beyond === false, JSON.stringify(e));

  // a draft given one lists free, and promoting it later pays only the difference
  const E2 = await mke({ title: '2016 Subaru Forester' });
  r = await as('ADM', `select admin_give_listing(${E2}, '{"package":"standard"}'::jsonb, 'Free listing to say thanks') g`); const G2 = r.rows?.[0]?.g || {};
  ok('entitlements: a draft given Standard', G2.name === 'Standard' && Number(G2.value) > 0, JSON.stringify(r.rows || r.error));
  r = await as('EN', `select listing_quote(${E2}, '{"package":"standard"}'::jsonb) q`); ok('entitlements: it lists free', Number(r.rows?.[0]?.q?.due) === 0 && r.rows[0].q.has_paid === true, JSON.stringify(r.rows || r.error));
  q = await c.query(`select listing_price('{"package":"premium"}'::jsonb, listing_lot_band(${E2})) - listing_price('{"package":"standard"}'::jsonb, listing_lot_band(${E2})) d`);
  r = await as('EN', `select listing_quote(${E2}, '{"package":"premium"}'::jsonb) q`); ok('entitlements: Premium later costs only the difference', Number(r.rows?.[0]?.q?.due) === Number(q.rows[0].d), JSON.stringify([r.rows || r.error, q.rows]));
  ok('entitlements: the draft\'s gift isn\'t "more than it has"', (await ent('EN', E2))?.beyond === false);

  // a dealer package's cover counts at the level it covers now
  const E3 = await mke({ title: '2020 Kia Sportage' });
  await c.query(`insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, dealer) values (${E3}, '${U.EN}', 'credit', 0, 0, 'Covered by your Standard dealer package', '{"package":"standard","extras":[]}', 'standard')`);
  await c.query(`update lots set status = 'live', dealer_tier = 'premium', package = 'premium' where id = ${E3}`);
  e = await ent('EN', E3); ok('entitlements: covered at Premium now, it has Premium', e?.has_name === 'Premium' && e.beyond === false, JSON.stringify(e));

  // a store on show past what's been paid for
  await c.query(`insert into stores (owner_id, slug, name, status, approval, paid_until) values ('${U.EN}', 'enids-cars', 'Enid''s Cars', 'active', 'approved', now() + interval '20 days')`);
  const S1 = Number((await c.query(`select id from stores where slug = 'enids-cars'`)).rows[0].id);
  v = await check(); const XS = (v.examples || []).find((x) => x.kind === 'store' && x.id === S1);
  ok('entitlements: a store on show with nothing paid is named', v.stores >= 1 && XS?.name === "Enid's Cars" && XS.covered === null, JSON.stringify(v));
  await c.query(`select record_store_payment(${S1}, 71.5, 'test_ent_${S1}', now() - interval '1 day', now() + interval '25 days', null, null)`);
  v = await check(); ok('entitlements: paid for, with the days a card has to pay, it isn\'t', !(v.examples || []).some((x) => x.kind === 'store' && x.id === S1), JSON.stringify(v.examples));
  await c.query(`update stores set paid_until = now() + interval '40 days' where id = ${S1}`);
  v = await check(); ok('entitlements: kept up past its month any other way, it is', (v.examples || []).some((x) => x.kind === 'store' && x.id === S1), JSON.stringify(v.examples));
  await c.query(`update stores set paid_until = now() - interval '1 day' where id = ${S1}`);

  // kept for Site health by the clock
  q = await c.query(`select entitlement_check_mark() v`);
  q = await c.query(`select value v, at from health_marks where key = 'entitlements'`);
  ok('entitlements: the check is kept for Site health', q.rows[0]?.v && typeof q.rows[0].v.listings === 'number' && typeof q.rows[0].v.stores === 'number' && Array.isArray(q.rows[0].v.examples), JSON.stringify(q.rows));
  // the agent model checks nothing about listings
  await c.query(`update settings set value = jsonb_set(value, '{model}', '"agent"') where key = 'selling'`);
  q = await c.query(`select entitlement_check() v`); ok("entitlements: the agent model's listings aren't checked", q.rows[0].v.listings === 0 && q.rows[0].v.live === 0, JSON.stringify(q.rows[0].v));
  await c.query(`update settings set value = jsonb_set(value, '{model}', '"platform"') where key = 'selling'`);
}

// ---------- watchlist offers (migration 84): Trade Me's Watchlist Activator, an offer to everyone watching a business's listing ----------
{
  Object.assign(U, { W1: 'abababab-0000-4000-8000-0000000000a1', W2: 'abababab-0000-4000-8000-0000000000a2', W3: 'abababab-0000-4000-8000-0000000000a3',
    WS: 'abababab-0000-4000-8000-0000000000a4', WK: 'abababab-0000-4000-8000-0000000000a5', WX: 'abababab-0000-4000-8000-0000000000a6' });
  for (const [k, f] of [['W1', 'Wendy'], ['W2', 'Walt'], ['W3', 'Wes'], ['WS', 'Sal'], ['WK', 'Kev'], ['WX', 'Xena']]) {
    await c.query(`insert into auth.users (id, email) values ('${U[k]}', '${k.toLowerCase()}@x.example')`);
    await c.query(`update profiles set first_name = '${f}', last_name = 'Watcher' where id = '${U[k]}'`);
  }
  // the leads inbox's block deleted the business owner's account last: back for these
  await c.query(`update profiles set deleted_at = null where id = '${U.DS}'`);
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const SNAME = (await c.query(`select name from stores where id = ${STD}`)).rows[0]?.name;
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const L1 = (await c.query(`select title, asking_price::numeric a, state from lots where id = ${LU1}`)).rows[0] || {};
  const PLAN = (await c.query(`select plan from store_private where store_id = ${STD}`)).rows[0]?.plan;
  const OTHER = Number((await c.query(`select l.id from lots l where l.status = 'live' and l.method = 'classified' and l.seller_id is not null and l.seller_id <> '${U.DS}' order by l.id limit 1`)).rows[0]?.id || 0);
  const AUCTION = Number((await c.query(`select id from lots where status = 'live' and method = 'auction' order by id limit 1`)).rows[0]?.id || 0);
  ok('watch offers: a business\'s live asking-price listing to try them on', STD > 0 && LU1 > 0 && Number(L1.a) > 2000 && OTHER > 0 && AUCTION > 0, JSON.stringify([STD, LU1, L1, OTHER, AUCTION]));
  // watching it: three members, the owner, a member of its team (sales), one on its team with stock only, and one suspended
  await c.query(`insert into store_team (store_id, email, user_id, role, status, joined_at) values (${STD}, 'ws@x.example', '${U.WS}', 'sales', 'active', now()),
    (${STD}, 'wk@x.example', '${U.WK}', 'stock', 'active', now())`);
  for (const k of ['W1', 'W2', 'W3', 'DS', 'WS', 'WK', 'WX']) await c.query(`insert into watchlist (user_id, lot_id) values ('${U[k]}', ${LU1}) on conflict do nothing`);
  await c.query(`update profiles set suspended = true where id = '${U.WX}'`);
  const WATCHERS = Number((await c.query(`select count(*) n from watchlist where lot_id = ${LU1} and user_id not in ('${U.DS}', '${U.WS}', '${U.WK}', '${U.WX}')
    and user_id in (select id from profiles where not suspended and deleted_at is null)`)).rows[0].n);
  let q;
  let r = await as('service', `select watch_offer_audience(${LU1}) a`); const AUD = r.rows?.[0]?.a || [];
  ok('watch offers: they go to the members watching it, never the business\'s own people or a suspended account',
    AUD.length === WATCHERS && AUD.includes(U.W1) && AUD.includes(U.W3) && !AUD.includes(U.DS) && !AUD.includes(U.WS) && !AUD.includes(U.WK) && !AUD.includes(U.WX), JSON.stringify([AUD, WATCHERS]));

  // only for a business, and only with a Premium or Ultimate package (its store on show)
  r = await as('anon', `select dealer_offers() o`); ok('watch offers: not a visitor\'s', !!r.error, r.error);
  r = await as('W1', `select dealer_offers() o`); ok('watch offers: nor a member\'s without a business', r.error?.includes('no_store'), r.error);
  r = await as('WK', `select dealer_offers() o`); ok('watch offers: a team member without the inbox\'s right can\'t', r.error?.includes('dealer_right:'), r.error);
  await c.query(`update store_private set plan = 'standard' where store_id = ${STD}`);
  r = await as('DS', `select dealer_offers() o`); let O = r.rows?.[0]?.o || {};
  ok('watch offers: a package without them says so', O.can === false && O.plan === 'standard' && O.store === SNAME && Array.isArray(O.listings), JSON.stringify(r.rows || r.error));
  r = await as('DS', `select watch_offer_send(${LU1}, 'discount', 2000, null, 3) x`); ok('watch offers: refused without Premium or Ultimate', r.error?.includes('watch_offer_package'), r.error);
  await c.query(`update store_private set plan = 'premium' where store_id = ${STD}`);
  r = await as('DS', `select dealer_offers() o`); O = r.rows?.[0]?.o || {};
  let ROW = (O.listings || []).find((x) => Number(x.id) === LU1) || {};
  ok('watch offers: with Premium, its live asking-price listings and how many are watching each', O.can === true && ROW.watchers === WATCHERS && ROW.running === null
    && ROW.next_at === null && ROW.title === L1.title && Number(ROW.asking_price) === Number(L1.a) && (O.offers || []).length === 0, JSON.stringify(O));

  // each part checked, in words
  const send = (who, lot, kind, amount, extra, days, dry = false) =>
    as(who, `select watch_offer_send($1::bigint, $2::text, $3::numeric, $4::text, $5::int, $6::boolean) x`, [lot, kind, amount, extra, days, dry]);
  r = await send('DS', OTHER, 'discount', 100, null, 3); ok('watch offers: only on the business\'s own listings', r.error?.includes('watch_offer_listing'), r.error);
  r = await send('DS', AUCTION, 'discount', 100, null, 3); ok('watch offers: only on an asking price', r.error?.includes('watch_offer_listing'), r.error);
  r = await send('DS', LU1, 'cashback', 100, null, 3); ok('watch offers: a discount or something extra', r.error?.includes('watch_offer_kind'), r.error);
  r = await send('DS', LU1, 'discount', 100, null, 0); ok('watch offers: at least a day', r.error?.includes('watch_offer_days'), r.error);
  r = await send('DS', LU1, 'discount', 100, null, 8); ok('watch offers: at most 7 more days', r.error?.includes('watch_offer_days'), r.error);
  r = await send('DS', LU1, 'discount', 0, null, 3); ok('watch offers: a discount is at least $1', r.error?.includes('watch_offer_amount'), r.error);
  r = await send('DS', LU1, 'discount', 99.5, null, 3); ok('watch offers: in whole dollars', r.error?.includes('watch_offer_amount'), r.error);
  r = await send('DS', LU1, 'discount', Number(L1.a), null, 3); ok('watch offers: and less than the asking price', r.error?.includes('watch_offer_amount'), r.error);
  r = await send('DS', LU1, 'extra', null, 'ok', 3); ok('watch offers: something extra in 3 to 50 characters', r.error?.includes('watch_offer_extra'), r.error);
  r = await send('DS', LU1, 'extra', null, 'x'.repeat(51), 3); ok('watch offers: not more', r.error?.includes('watch_offer_extra'), r.error);
  r = await send('DS', LU1, 'extra', null, 'Call Sam on 0491 570 110', 3); ok('watch offers: no phone numbers', r.error?.includes('watch_offer_extra'), r.error);
  r = await send('DS', LU1, 'extra', null, 'See www.stella.example', 3); ok('watch offers: no websites', r.error?.includes('watch_offer_extra'), r.error);

  // checked first: what it would say, to how many, and nothing sent
  const DAY = (await c.query(`select to_char((now() at time zone state_tz('${L1.state}'))::date + 3, 'FMDay FMDD FMMonth') d, state_zone_name('${L1.state}') z,
    (((now() at time zone state_tz('${L1.state}'))::date + 4)::timestamp at time zone state_tz('${L1.state}')) e`)).rows[0];
  const money = (n) => '$' + Number(n).toLocaleString('en-AU', { maximumFractionDigits: 0 });
  const SIGN = (await c.query(`select name || coalesce(' · ' || nullif(btrim(coalesce(suburb, '') || ' ' || coalesce(state, '')), ''), '') || coalesce(' · ' || phone, '') s from stores where id = ${STD}`)).rows[0].s;
  const CO = (await c.query(`select company_name, abn from profiles where id = '${U.DS}'`)).rows[0];
  const abnWords = String(CO.abn || '').replace(/\D/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');
  const LEGAL = `Sent by Tyrebiter for ${String(CO.company_name || '').trim() || SNAME}${abnWords ? `, ABN ${abnWords}` : ''}.`;
  const BODY = `${SNAME} is offering it to you for ${money(Number(L1.a) - 2000)}, $2,000 off its asking price of ${money(L1.a)}, until the end of ${DAY.d} (${DAY.z} time).`
    + ` It's for the members watching this listing, and it ends early if the listing comes down. To take it up, contact ${SNAME} from the listing before then.\n\n${SIGN}\n${LEGAL}`;
  ok('watch offers: the email names who sent it for whom, the business by its legal name and ABN', /^Sent by Tyrebiter for .+, ABN \d{2} \d{3} \d{3} \d{3}\.$/.test(LEGAL), LEGAL);
  r = await send('WS', LU1, 'discount', 2000, null, 3, true); let X = r.rows?.[0]?.x || {};
  ok('watch offers: checked first, by the team\'s sales member too: what it says and to how many', X.dry === true && X.watchers === WATCHERS && X.title === `An offer on the ${L1.title} you're watching`
    && X.body === BODY && X.what === '$2,000 off' && Number(X.price) === Number(L1.a) - 2000 && new Date(X.ends_at).getTime() === new Date(DAY.e).getTime(), JSON.stringify([X, BODY]));
  q = await c.query(`select (select count(*) from watch_offers where lot_id = ${LU1}) o, (select count(*) from notifications where kind = 'watch_offer') n`);
  ok('watch offers: checking sends nothing', Number(q.rows[0].o) === 0 && Number(q.rows[0].n) === 0, JSON.stringify(q.rows));

  // sent: to every watcher, by email (never a push), ending at the end of its last day on the listing's clock
  r = await send('WS', LU1, 'discount', 2000, null, 3); X = r.rows?.[0]?.x || {};
  const OID = Number(X.id);
  ok('watch offers: sent', X.ok === true && X.sent === WATCHERS && X.what === '$2,000 off', JSON.stringify(r.rows || r.error));
  q = await c.query(`select kind, amount, price::numeric p, was::numeric w, extra, last_day::text d, ends_at, sent_to, sent_by from watch_offers where id = ${OID}`);
  let OF = q.rows[0] || {};
  ok('watch offers: kept as it was sent, and who sent it', OF.kind === 'discount' && OF.amount === 2000 && Number(OF.p) === Number(L1.a) - 2000 && Number(OF.w) === Number(L1.a)
    && OF.extra === null && OF.ends_at.getTime() === new Date(DAY.e).getTime() && OF.sent_to === WATCHERS && OF.sent_by === U.WS, JSON.stringify(OF));
  q = await c.query(`select array_agg(user_id::text order by user_id) u from watch_offer_recipients where offer_id = ${OID}`);
  ok('watch offers: who got it is kept, to show it to them', [...(q.rows[0].u || [])].sort().join() === [...AUD].sort().join(), JSON.stringify(q.rows));
  q = await c.query(`select n.user_id::text u, n.title, n.body, n.link from notifications n where n.kind = 'watch_offer' order by n.user_id`);
  ok('watch offers: each watcher told, in the offer\'s own words', q.rows.length === WATCHERS && q.rows.every((x) => x.title === X.title || x.title === `An offer on the ${L1.title} you're watching`)
    && q.rows.every((x) => x.body === BODY && x.link === `/lot/${LU1}`), JSON.stringify(q.rows.slice(0, 2)));
  q = await c.query(`select channel, count(*) n, min(expires_at) e from outbox where kind = 'watch_offer' group by channel`);
  const CH = Object.fromEntries(q.rows.map((x) => [x.channel, x]));
  ok('watch offers: by email, never a push or a text, and not sent once it has ended', Number(CH.email?.n) === WATCHERS && !CH.push && !CH.sms
    && CH.email.e.getTime() === new Date(DAY.e).getTime(), JSON.stringify(q.rows));
  q = await c.query(`select actor::text a, detail from store_activity where store_id = ${STD} and action = 'offer' order by id desc limit 1`);
  ok('watch offers: in the business\'s activity, with how many and what (never who)', q.rows[0]?.a === U.WS && q.rows[0].detail.n === WATCHERS && q.rows[0].detail.what === '$2,000 off'
    && q.rows[0].detail.title === L1.title && !JSON.stringify(q.rows[0].detail).includes(U.W1), JSON.stringify(q.rows));

  // one a listing every 7 days, and it can't be changed
  r = await send('DS', LU1, 'extra', null, 'Free rego transfer', 2);
  ok('watch offers: one a listing every 7 days, saying when the next can go', r.error?.includes('watch_offer_soon:') && /\((Brisbane|Sydney|Melbourne|Perth|Adelaide|Hobart|Darwin|Canberra) time\)/.test(r.error), r.error);

  // the members who got it see it on the listing; nobody else does
  r = await as('W1', `select my_lot_state(${LU1}) s`); let MO = r.rows?.[0]?.s?.watch_offer || {};
  ok('watch offers: the listing shows it to a member who got it', Number(MO.id) === OID && MO.store === SNAME && MO.kind === 'discount' && Number(MO.price) === Number(L1.a) - 2000
    && Number(MO.asking) === Number(L1.a) && MO.last_day === OF.d && MO.state === L1.state, JSON.stringify(r.rows || r.error));
  r = await as('BE', `select my_lot_state(${LU1}) s`);
  ok('watch offers: not to a member who didn\'t get it', (AUD.includes(U.BE) ? Number(r.rows?.[0]?.s?.watch_offer?.id) === OID : r.rows?.[0]?.s?.watch_offer === null), JSON.stringify(r.rows || r.error));
  r = await as('EN', `select my_lot_state(${LU1}) s`); ok('watch offers: nor to anyone else', r.rows?.[0]?.s?.watch_offer === null, JSON.stringify(r.rows || r.error));
  r = await as('DS', `select my_lot_state(${LU1}) s`); ok('watch offers: nor to the business', r.rows?.[0]?.s?.watch_offer === null, JSON.stringify(r.rows || r.error));
  r = await as('W1', `select * from watch_offers`); ok('watch offers: the offers aren\'t a member\'s to read', !!r.error || (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('W1', `select * from watch_offer_recipients`); ok('watch offers: nor who got them', !!r.error || (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));
  r = await as('W1', `select watch_offer_audience(${LU1}) a`); ok('watch offers: nor who\'s watching', !!r.error, r.error);
  // the asking price comes down below it: the public price is the better one, so the offer isn't shown
  await c.query(`update lots set asking_price = ${Number(L1.a) - 2500} where id = ${LU1}`);
  r = await as('W1', `select my_lot_state(${LU1}) s`); ok('watch offers: not shown once the asking price is lower', r.rows?.[0]?.s?.watch_offer === null, JSON.stringify(r.rows || r.error));
  await c.query(`update lots set asking_price = ${Number(L1.a)} where id = ${LU1}`);

  // the business's page: the offer running on the listing, when the next can go, the offers sent with their numbers
  await c.query(`insert into lot_calls (lot_id, member, day) values (${LU1}, '${U.W2}', current_date) on conflict do nothing`);
  r = await as('DS', `select dealer_offers() o`); O = r.rows?.[0]?.o || {};
  ROW = (O.listings || []).find((x) => Number(x.id) === LU1) || {};
  let SENT = (O.offers || [])[0] || {};
  ok('watch offers: the listing shows the offer running and when the next can go', Number(ROW.running?.id) === OID && ROW.running.kind === 'discount' && ROW.running.sent_to === WATCHERS
    && new Date(ROW.next_at).getTime() > Date.now() + 6 * 86400000, JSON.stringify(ROW));
  ok('watch offers: the offers sent, with how many it went to, who sent it and the leads while it runs', Number(SENT.id) === OID && SENT.status === 'running' && SENT.sent_to === WATCHERS
    && SENT.by === 'Sal Watcher' && SENT.title === L1.title && SENT.calls === 1 && SENT.emails === 0 && !JSON.stringify(O).includes(U.W1), JSON.stringify(SENT));

  // something extra, 8 days on (the clock moved back), and the earlier one over
  await c.query(`update watch_offers set sent_at = sent_at - interval '8 days', ends_at = now() - interval '1 day', last_day = current_date - 2 where id = ${OID}`);
  r = await send('DS', LU1, 'extra', null, '  Free rego   transfer and a full tank ', 1); X = r.rows?.[0]?.x || {};
  const OID2 = Number(X.id);
  q = await c.query(`select extra, kind, price, amount from watch_offers where id = ${OID2}`);
  ok('watch offers: something extra, tidied', X.ok === true && X.what === '"Free rego transfer and a full tank"' && q.rows[0]?.extra === 'Free rego transfer and a full tank'
    && q.rows[0].kind === 'extra' && q.rows[0].price === null && q.rows[0].amount === null, JSON.stringify([X, q.rows]));
  q = await c.query(`select body from notifications where kind = 'watch_offer' and body like '%something extra%' limit 1`);
  ok('watch offers: worded for something extra', (q.rows[0]?.body || '').startsWith(`${SNAME} is offering you something extra with it, at its asking price of ${money(L1.a)}: "Free rego transfer and a full tank". It's on until the end of `), JSON.stringify(q.rows));
  r = await as('W2', `select my_lot_state(${LU1}) s`); MO = r.rows?.[0]?.s?.watch_offer || {};
  ok('watch offers: the newer one shows', Number(MO.id) === OID2 && MO.kind === 'extra' && MO.extra === 'Free rego transfer and a full tank', JSON.stringify(MO));
  r = await as('DS', `select dealer_offers() o`); O = r.rows?.[0]?.o || {};
  ok('watch offers: the earlier one has ended', (O.offers || []).find((x) => Number(x.id) === OID)?.status === 'ended' && (O.offers || [])[0]?.status === 'running', JSON.stringify(O.offers));
  // the listing comes down: the offer with it
  await c.query(`update lots set status = 'cancelled', withdrawn_at = now() where id = ${LU1}`);
  await c.query(`insert into lot_private (lot_id, withdrawn_reason, withdrawn_by) values (${LU1}, 'Sold', '${U.DS}')
    on conflict (lot_id) do update set withdrawn_reason = excluded.withdrawn_reason, withdrawn_by = excluded.withdrawn_by`);
  r = await as('W2', `select my_lot_state(${LU1}) s`); ok('watch offers: gone from the listing once it comes down', r.rows?.[0]?.s?.watch_offer === null, JSON.stringify(r.rows || r.error));
  r = await as('DS', `select dealer_offers() o`); O = r.rows?.[0]?.o || {};
  ok('watch offers: and said to have sold', (O.offers || []).find((x) => Number(x.id) === OID2)?.status === 'sold' && !(O.listings || []).some((x) => Number(x.id) === LU1), JSON.stringify(O.offers));
  await c.query(`update lots set status = 'live', withdrawn_at = null where id = ${LU1}`);
  await c.query(`update lot_private set withdrawn_reason = null, withdrawn_by = null where lot_id = ${LU1}`);

  // tidied: who got one goes 30 days after it ends, the offer itself (counts only) after a year
  await c.query(`update watch_offers set ends_at = now() - interval '31 days' where id = ${OID}`);
  r = await as('service', `select watch_offers_prune() p`); X = r.rows?.[0]?.p || {};
  q = await c.query(`select (select count(*) from watch_offer_recipients where offer_id = ${OID}) a, (select count(*) from watch_offer_recipients where offer_id = ${OID2}) b,
    (select count(*) from watch_offers where id = ${OID}) o`);
  ok('watch offers: who got one goes 30 days after it ends, the offer stays', X.recipients === WATCHERS && Number(q.rows[0].a) === 0 && Number(q.rows[0].b) === WATCHERS && Number(q.rows[0].o) === 1,
    JSON.stringify([X, q.rows]));
  r = await as('DS', `select watch_offers_prune() p`); ok('watch offers: tidying is the server\'s', !!r.error, r.error);
  // an email-only alert: the push rule never sends it, and the one-click unsubscribe covers it
  r = await as('service', `select push_wanted('{}'::jsonb, 'watch_offer') a, push_wanted('{"watch_offer":{"push":true}}'::jsonb, 'watch_offer') b, push_wanted('{}'::jsonb, 'price_drop') c`);
  ok('watch offers: never a push, whatever is set', r.rows?.[0]?.a === false && r.rows[0].b === false && r.rows[0].c === true, JSON.stringify(r.rows));
  // the roles say so
  r = await as('service', `select dealer_role_can('sales') s, dealer_role_can('manager') m`);
  ok('watch offers: a sales member and a manager can send them', r.rows?.[0]?.s?.includes('watchlist offers') && r.rows[0].m.includes('watchlist offers'), JSON.stringify(r.rows));

  // put back as the later blocks expect
  await c.query(`update store_private set plan = '${PLAN}' where store_id = ${STD}`);
  await c.query(`update profiles set deleted_at = now() where id = '${U.DS}'`);
  await c.query(`delete from store_team where store_id = ${STD} and user_id in ('${U.WS}', '${U.WK}')`);
  await c.query(`update profiles set suspended = false where id = '${U.WX}'`);
}

// ---------- branded listing pages (migration 85): Trade Me's Premium Listing Page, with an Enhanced, Premium or Ultimate package ----------
{
  await c.query(`update profiles set deleted_at = null where id = '${U.DS}'`);
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const WAS = (await c.query(`select s.tagline, s.about, s.banner_path, s.website, s.promos, s.paid_until, p.plan, p.listing_limit
    from stores s join store_private p on p.store_id = s.id where s.id = ${STD}`)).rows[0] || {};
  ok('branded pages: a business\'s live listing to look at', STD > 0 && LU1 > 0 && !!WAS.plan, JSON.stringify([STD, LU1, WAS.plan]));
  const ABOUT = 'We are a family business in Brisbane. '.repeat(20).trim();
  const PROMOS = [{ path: `${U.DS}/promo-1.jpg`, alt: 'Summer floats sale', cat: 'horse-floats' }];
  await c.query(`update stores set tagline = 'Floats you can trust', about = $1, banner_path = 'banner-1.jpg', website = 'https://floats.example.com.au',
    promos = $2::jsonb where id = ${STD}`, [ABOUT, JSON.stringify(PROMOS)]);
  const LIVE = Number((await c.query(`select count(*) n from lots where seller_id = '${U.DS}' and status = 'live' and fees->>'pay_mode' = 'direct'`)).rows[0].n);
  const plan = (p) => c.query(p === 'store' ? `update store_private set plan = 'store', listing_limit = null where store_id = ${STD}`
    : `update store_private set plan = '${p}', listing_limit = coalesce(listing_limit, 10) where store_id = ${STD}`);
  const card = async () => (await as('anon', `select lot_seller_card(${LU1}) c`)).rows?.[0]?.c?.store || null;

  // the store on its own and the lower packages: the store's band as before, with nothing more
  for (const p of ['store', 'lite', 'standard']) {
    await plan(p);
    const st = await card();
    const r = await as('service', `select store_branded(${STD}) b`);
    ok(`branded pages: not with ${p === 'store' ? 'the store on its own' : `a ${p} package`}`, r.rows?.[0]?.b === false && st?.branded === false
      && !('tagline' in st) && !('about' in st) && !('banner_path' in st) && !('promos' in st) && st.name && st.slug, JSON.stringify([r.rows, st]));
  }
  // Enhanced, Premium and Ultimate: the branding section, from the store's own words and pictures
  for (const p of ['enhanced', 'premium', 'ultimate']) {
    await plan(p);
    const st = await card();
    ok(`branded pages: with a ${p} package, its listings show its branding`, st?.branded === true && st.tagline === 'Floats you can trust'
      && st.banner_path === 'banner-1.jpg' && st.website === 'https://floats.example.com.au' && Number(st.listings) === LIVE
      && st.promos?.length === 1 && st.promos[0].path === PROMOS[0].path && st.promos[0].alt === PROMOS[0].alt && st.promos[0].cat === PROMOS[0].cat
      && st.about.endsWith('…') && st.about.length <= 450
      && ABOUT.startsWith(st.about.slice(0, -1).trim()), JSON.stringify(st));
  }
  {
    const r = await as('service', `select branded_levels() l, store_about_short('A few words.') a, store_about_short('   ') e, char_length(store_about_short(repeat('x', 600))) n`);
    ok('branded pages: Enhanced, Premium and Ultimate; words cut to 450 characters at a word, short ones as they are',
      JSON.stringify(r.rows?.[0]?.l) === '["enhanced","premium","ultimate"]' && r.rows[0].a === 'A few words.' && r.rows[0].e === null && r.rows[0].n === 450, JSON.stringify(r.rows));
  }
  // a store that isn't on show isn't branded (and its listings don't name it)
  await c.query(`update stores set paid_until = now() - interval '1 day' where id = ${STD}`);
  let r = await as('service', `select store_branded(${STD}) b`);
  ok('branded pages: not while the store isn\'t on show', r.rows?.[0]?.b === false && (await card()) === null, JSON.stringify(r.rows));
  await c.query(`update stores set paid_until = $1 where id = ${STD}`, [WAS.paid_until]);
  r = await as('anon', `select store_branded(${STD}) b`); ok('branded pages: whether a store is branded is worked out by the server only', !!r.error, r.error);
  r = await as('DS', `select store_branded(${STD}) b`); ok('branded pages: not even by its owner', !!r.error, r.error);

  // put back as the later blocks expect
  await c.query(`update stores set tagline = $1, about = $2, banner_path = $3, website = $4, promos = $5::jsonb where id = ${STD}`,
    [WAS.tagline, WAS.about, WAS.banner_path, WAS.website, JSON.stringify(WAS.promos ?? [])]);
  await c.query(`update store_private set plan = $1, listing_limit = $2 where store_id = ${STD}`, [WAS.plan, WAS.listing_limit]);
  await c.query(`update profiles set deleted_at = now() where id = '${U.DS}'`);
}

// ---------- standard listing text (migration 86): DealerBase's standard vehicle text and default subtitle ----------
{
  await c.query(`update profiles set deleted_at = null where id = '${U.DS}'`);
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const OWN = (await c.query(`select subtitle from lots where id = ${LU1}`)).rows[0]?.subtitle;
  const WAS = (await c.query(`select paid_until from stores where id = ${STD}`)).rows[0] || {};
  ok('listing text: a business\'s live listing to show it on', STD > 0 && LU1 > 0, JSON.stringify([STD, LU1]));
  for (const k of ['W1', 'WS', 'WK']) await c.query(`update profiles set suspended = false, deleted_at = null where id = '${U[k]}'`);
  await c.query(`insert into store_team (store_id, email, user_id, role, status, joined_at) values (${STD}, 'w1@x.example', '${U.W1}', 'manager', 'active', now()),
    (${STD}, 'wk@x.example', '${U.WK}', 'stock', 'active', now()) on conflict do nothing`);
  await c.query(`update lots set subtitle = null where id = ${LU1}`);

  let r = await as('DS', `select store_listing_text() t`); let T = r.rows?.[0]?.t || {};
  ok('listing text: none to start with, and the store is on show', T.subtitle === null && T.text === null && T.store?.live === true && Number(T.listings) >= 1, JSON.stringify(r.error || T));
  // the listing's own rules, and nothing that takes away a buyer's rights
  for (const [sub, text, words] of [['Call 0412 345 678 today', null, 'phone numbers'], [null, 'See www.dealer.example for more', 'phone numbers'],
    ['x'.repeat(71), null, 'up to 70'], [null, 'y'.repeat(1001), 'up to 1,000'], [null, 'All our cars are sold as is, where is.', 'no refunds'],
    ['No refunds on clearance stock', null, 'no refunds'], [null, 'Every car is sold without warranty.', 'no refunds']]) {
    r = await as('DS', `select store_listing_text_save($1::jsonb)`, [JSON.stringify({ subtitle: sub, text })]);
    ok(`listing text: refused (${words})`, !!r.error && r.error.includes('listing_text:') && r.error.includes(words), r.error);
  }
  // saved by its owner: its words on each of its listings, and in its team's activity
  const TEXT = 'Westside Trucks has sold work trucks from Wacol since 1998.\n\nFinance, delivery Australia-wide and trade-ins welcome.';
  r = await as('DS', `select store_listing_text_save($1::jsonb) t`, [JSON.stringify({ subtitle: '  Finance available,   trade-ins welcome ', text: TEXT + '\n\n\n\n' })]);
  T = r.rows?.[0]?.t || {};
  ok('listing text: saved, tidied', T.subtitle === 'Finance available, trade-ins welcome' && T.text === TEXT, JSON.stringify(r.error || T));
  let q = await c.query(`select count(*) n from store_activity where store_id = ${STD} and action = 'listing_text'`);
  ok('listing text: in the team\'s activity', Number(q.rows[0].n) === 1, q.rows[0].n);
  r = await as('DS', `select store_listing_text_save($1::jsonb)`, [JSON.stringify({ subtitle: 'Finance available, trade-ins welcome', text: TEXT })]);
  q = await c.query(`select count(*) n from store_activity where store_id = ${STD} and action = 'listing_text'`);
  ok('listing text: saving the same again changes nothing', !r.error && Number(q.rows[0].n) === 1, r.error || q.rows[0].n);
  r = await as('anon', `select lot_seller_card(${LU1}) c, lot_subtitle(null, '${U.DS}') a, lot_subtitle('  Its own  ', '${U.DS}') b, lot_subtitle('', '${U.DS}') e`);
  ok('listing text: each listing shows its text, and the subtitle where it has none of its own', r.rows?.[0]?.c?.store?.standard_text === TEXT
    && r.rows[0].a === 'Finance available, trade-ins welcome' && r.rows[0].b === 'Its own' && r.rows[0].e === 'Finance available, trade-ins welcome', JSON.stringify(r.error || r.rows));
  q = await c.query(`select subtitle from lots where id = ${LU1}`);
  ok('listing text: never copied into a listing (its own words, no correction logged)', q.rows[0].subtitle === null
    && Number((await c.query(`select count(*) n from lot_corrections where lot_id = ${LU1} and created_at > now() - interval '1 minute'`)).rows[0].n) === 0, JSON.stringify(q.rows));
  // a manager can change it; someone with stock only can't; nobody signed out
  r = await as('W1', `select store_listing_text_save($1::jsonb) t`, [JSON.stringify({ subtitle: 'Finance available', text: TEXT })]);
  ok('listing text: a manager on its team changes it', r.rows?.[0]?.t?.subtitle === 'Finance available', r.error);
  r = await as('WK', `select store_listing_text()`); ok('listing text: not someone with stock only', !!r.error && r.error.includes('dealer_right'), r.error);
  r = await as('anon', `select store_listing_text()`); ok('listing text: not signed out', !!r.error, r.error);
  // a store not on show adds nothing to its listings
  await c.query(`update stores set paid_until = now() - interval '1 day' where id = ${STD}`);
  r = await as('anon', `select lot_subtitle(null, '${U.DS}') a`);
  ok('listing text: nothing while the store isn\'t on show', r.rows?.[0]?.a === null, JSON.stringify(r.rows));
  await c.query(`update stores set paid_until = $1 where id = ${STD}`, [WAS.paid_until]);
  // taken away by leaving both empty
  r = await as('DS', `select store_listing_text_save($1::jsonb) t`, [JSON.stringify({ subtitle: ' ', text: '' })]);
  T = r.rows?.[0]?.t || {};
  r = await as('anon', `select lot_seller_card(${LU1}) c, lot_subtitle(null, '${U.DS}') a`);
  ok('listing text: left empty, it\'s gone', T.subtitle === null && T.text === null && r.rows?.[0]?.c?.store?.standard_text === null && r.rows[0].a === null, JSON.stringify([T, r.rows]));
  r = await as('anon', `select listing_text_problem('Finance available', 'Ask us about finance.') p`);
  ok('listing text: its rules are anyone\'s to check', r.rows?.[0]?.p === null, JSON.stringify(r.error || r.rows));

  // put back as the later blocks expect
  await c.query(`update lots set subtitle = $1 where id = ${LU1}`, [OWN ?? null]);
  await c.query(`delete from store_team where store_id = ${STD} and user_id in ('${U.W1}', '${U.WK}')`);
  await c.query(`update profiles set deleted_at = now() where id = '${U.DS}'`);
}

// ---------- personal and business memberships (migration 87): Trade Me's two kinds, chosen at sign-up; business for good ----------
{
  Object.assign(U, { MP: 'f1f1f1f1-0000-4000-8000-0000000000f1', MQ: 'f2f2f2f2-0000-4000-8000-0000000000f2' });
  await c.query(`insert into auth.users (id, email) values ('${U.MP}', 'mia@x.example'), ('${U.MQ}', 'max@x.example')`);
  for (const [k, first] of [['MP', 'Mia'], ['MQ', 'Max']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Member', mobile_verified = true where id = $1`, [U[k], first]);
  }
  const [L1, L2] = (await c.query(`select nextval('lot_number_seq')::bigint a, nextval('lot_number_seq')::bigint b`)).rows.map((x) => [Number(x.a), Number(x.b)])[0];
  let r = await as('MP', `select me() m`); let M = r.rows?.[0]?.m || {};
  ok('memberships: everyone starts personal', M.membership === 'personal' && M.business_since === null && M.gst_registered === false, JSON.stringify(r.error || M));
  // a personal member's listing is a private seller's, and a private sale has no GST, whatever it says
  await c.query(`insert into lots (id, status, title, category, seller_id, gst_status, disclosures) values (${L1}, 'draft', '2018 Isuzu D-Max', 'cars', '${U.MP}', 'inc', '{"business":"yes"}')`);
  let q = await c.query(`select seller_type, gst_status from lots where id = ${L1}`);
  ok('memberships: a personal member\'s listing is private, with no GST', q.rows[0].seller_type === 'private' && q.rows[0].gst_status === 'private', JSON.stringify(q.rows));

  // members can't make themselves a business, or write a business name, except through the switch
  r = await as('MP', `update profiles set membership = 'business' where id = auth.uid()`);
  ok('memberships: a member can\'t change their own membership', r.error?.includes('protected_field'), r.error);
  r = await as('MP', `update profiles set company_name = 'Mia Motors' where id = auth.uid()`);
  ok('memberships: nor write a business name without switching', r.error?.includes('protected_field'), r.error);
  r = await as('MP', `select profile_business('{"company":"","abn":"","gst":false}'::jsonb) b`);
  ok('memberships: an empty form changes nothing', r.rows?.[0]?.b?.membership === 'personal', JSON.stringify(r.error || r.rows));
  r = await as('MP', `select profile_business('{"company":"Mia Motors"}'::jsonb)`);
  ok('memberships: switching needs the member\'s word that it\'s for good', r.error?.includes('membership:') && r.error.includes("can't be changed back"), r.error);
  for (const [body, words] of [[{ company: 'M', switch: true }, "business's name"], [{ company: 'Mia Motors', abn: '12 345 678 901', switch: true }, "ABN doesn't look right"],
    [{ company: 'Mia Motors', gst: true, switch: true }, 'add your ABN']]) {
    r = await as('MP', `select profile_business($1::jsonb)`, [JSON.stringify(body)]);
    ok(`memberships: refused (${words})`, r.error?.includes('membership:') && r.error.includes(words), r.error);
  }
  r = await as('anon', `select profile_business('{"company":"Mia Motors","switch":true}'::jsonb)`); ok('memberships: not signed out', !!r.error, r.error);

  // switching: for good, with its details tidied, and its open listings show it's a business
  r = await as('MP', `select profile_business($1::jsonb) b`, [JSON.stringify({ company: '  Mia   Motors Pty Ltd ', abn: '51 824 753 556', gst: true, switch: true })]);
  let B = r.rows?.[0]?.b || {};
  ok('memberships: a personal member switches to business', B.membership === 'business' && B.company_name === 'Mia Motors Pty Ltd' && B.abn === '51824753556'
    && B.gst_registered === true && !!B.business_since, JSON.stringify(r.error || B));
  q = await c.query(`select seller_type from lots where id = ${L1}`);
  ok('memberships: its open listings show it\'s a business now', q.rows[0].seller_type === 'business', JSON.stringify(q.rows));
  await c.query(`insert into lots (id, status, title, category, seller_id, gst_status) values (${L2}, 'draft', '2020 Isuzu NPR', 'trucks', '${U.MP}', 'inc')`);
  q = await c.query(`select seller_type, gst_status from lots where id = ${L2}`);
  ok('memberships: and every new one, with GST as the business says', q.rows[0].seller_type === 'business' && q.rows[0].gst_status === 'inc', JSON.stringify(q.rows));
  r = await as('MP', `update profiles set membership = 'personal', company_name = null where id = auth.uid()`);
  ok('memberships: a business membership can\'t be changed back by its member', r.error?.includes('protected_field'), r.error);
  // a business member keeps its details up to date, never without a name
  r = await as('MP', `select profile_business('{"company":"Mia Motors","abn":"","gst":false}'::jsonb) b`);
  B = r.rows?.[0]?.b || {};
  ok('memberships: a business changes its details', B.membership === 'business' && B.company_name === 'Mia Motors' && B.abn === null && B.gst_registered === false, JSON.stringify(r.error || B));
  r = await as('MP', `select profile_business('{"company":" "}'::jsonb)`);
  ok('memberships: a business keeps a name', r.error?.includes("business's name"), r.error);
  // its public page says it's a business
  await c.query(`insert into member_names (user_id, name) values ('${U.MP}', 'miamotors') on conflict do nothing`);
  r = await as('anon', `select member_profile('miamotors') p`);
  ok('memberships: its member page says it\'s a business', r.rows?.[0]?.p?.business === true, JSON.stringify(r.error || r.rows?.[0]?.p?.business));

  // our team: a business membership where it's clear someone sells in trade, back to personal only when nothing was sold as a business
  r = await as('MQ', `select admin_membership('${U.MQ}', 'business', 'Selling many utes')`); ok('memberships: staff only', r.error?.includes('not_admin'), r.error);
  r = await as('ADM', `select admin_membership('${U.MQ}', 'business', 'no')`); ok('memberships: staff say why', r.error?.includes('reason_needed'), r.error);
  r = await as('ADM', `select admin_membership('${U.MQ}', 'business', 'Selling utes bought to resell') m`);
  q = await c.query(`select membership, business_since is not null s from profiles where id = '${U.MQ}'`);
  const N1 = (await c.query(`select count(*) n from notifications where user_id = '${U.MQ}' and title = 'Your membership is now a business membership' and body like '%Selling utes bought to resell%'`)).rows[0].n;
  ok('memberships: staff make it a business membership, and the member is told why', r.rows?.[0]?.m?.membership === 'business' && q.rows[0].membership === 'business' && q.rows[0].s && Number(N1) === 1,
    JSON.stringify([r.error, q.rows, N1]));
  r = await as('ADM', `select admin_membership('${U.MQ}', 'business', 'Selling utes again')`); ok('memberships: not twice', r.error?.includes("it's a business membership already"), r.error);
  r = await as('ADM', `select admin_membership('${U.MQ}', 'personal', 'Chose business by mistake') m`);
  q = await c.query(`select membership, business_since, company_name from profiles where id = '${U.MQ}'`);
  ok('memberships: back to personal when nothing was sold as a business', r.rows?.[0]?.m?.membership === 'personal' && q.rows[0].membership === 'personal' && q.rows[0].business_since === null,
    JSON.stringify([r.error, q.rows]));
  await c.query(`update lots set published_at = now() where id = ${L2}`);
  r = await as('ADM', `select admin_membership('${U.MP}', 'personal', 'Asked to be personal')`);
  ok('memberships: never once it has sold as a business', r.error?.includes("stays a business membership"), r.error);
  r = await as('anon', `select admin_membership('${U.MP}', 'personal', 'Asked to be personal')`); ok('memberships: not signed out', !!r.error, r.error);

  await c.query(`delete from lots where id in (${L1}, ${L2})`);
}

// ---------- 360° spins (migration 88): Trade Me's Dealer 360°, made from a walk-around, second in a listing's photos ----------
{
  await c.query(`update profiles set deleted_at = null where id = '${U.DS}'`);
  const STD = Number((await c.query(`select id from stores where owner_id = '${U.DS}'`)).rows[0]?.id);
  const LU1 = Number((await c.query(`select id from lots where seller_id = '${U.DS}' and stock_ref = 'U1' and status = 'live'`)).rows[0]?.id);
  const WAS = (await c.query(`select s.paid_until, p.plan, p.listing_limit from stores s join store_private p on p.store_id = s.id where s.id = ${STD}`)).rows[0] || {};
  const OTHER = Number((await c.query(`select id from lots where status = 'live' and seller_id is not null and seller_id <> '${U.DS}' order by id limit 1`)).rows[0]?.id || 0);
  ok('spins: a business\'s live listing to spin, with a dealer package', STD > 0 && LU1 > 0 && OTHER > 0 && WAS.plan && WAS.plan !== 'store', JSON.stringify([STD, LU1, OTHER, WAS]));
  for (const k of ['W1', 'WS', 'WK']) await c.query(`update profiles set suspended = false, deleted_at = null where id = '${U[k]}'`);
  await c.query(`delete from store_team where store_id = ${STD} and user_id in ('${U.W1}', '${U.WS}', '${U.WK}')`);
  await c.query(`insert into store_team (store_id, email, user_id, role, status, joined_at) values (${STD}, 'w1@x.example', '${U.W1}', 'manager', 'active', now()),
    (${STD}, 'ws@x.example', '${U.WS}', 'sales', 'active', now()), (${STD}, 'wk@x.example', '${U.WK}', 'stock', 'active', now())`);
  const PARTS = Number((await c.query(`select nextval('lot_number_seq') n`)).rows[0].n);
  const ENDED = Number((await c.query(`select nextval('lot_number_seq') n`)).rows[0].n);
  const DRAFT = Number((await c.query(`select nextval('lot_number_seq') n`)).rows[0].n);
  await c.query(`insert into lots (id, status, title, category, seller_id, gst_status) values (${PARTS}, 'draft', 'Hilux bull bar', 'car-parts', '${U.DS}', 'inc'),
    (${ENDED}, 'sold', '2015 Isuzu FRR', 'trucks', '${U.DS}', 'inc'), (${DRAFT}, 'draft', '2019 Hino 500', 'trucks', '${U.DS}', 'inc')`);
  const key = () => crypto.randomUUID();
  const save = (who, lot, k, frames = 36, w = 1280, h = 720, rev = false, src = 'video') =>
    as(who, `select spin_save(${lot}, '${k}', ${frames}, ${w}, ${h}, ${rev}, '${src}') x`);

  // every role on the team takes spins, as each of Trade Me's roles with the Dealer 360° app does
  let r = await as('service', `select dealer_rights('owner') o, dealer_rights('manager') m, dealer_rights('sales') s, dealer_rights('stock') k, dealer_rights('boss') b`);
  ok('spins: a right of every role', ['o', 'm', 's', 'k'].every((x) => r.rows?.[0]?.[x]?.includes('spins')) && r.rows[0].b.length === 0, JSON.stringify(r.rows));
  r = await as('DS', `select dealer_spins() d`); let D = r.rows?.[0]?.d || {};
  ok('spins: the page lists its open listings, but not parts or ended ones', D.can === true && D.live === true && D.limits?.min_frames === 12 && D.limits.max_frames === 72
    && D.listings?.some((l) => Number(l.id) === LU1 && l.spin === null) && D.listings.some((l) => Number(l.id) === DRAFT)
    && !D.listings.some((l) => [PARTS, ENDED].includes(Number(l.id))), JSON.stringify(r.error || D));
  for (const k of ['W1', 'WS', 'WK']) {
    r = await as(k, `select dealer_spins() d`);
    ok(`spins: the page for ${k === 'W1' ? 'a manager' : k === 'WS' ? 'sales' : 'stock'}`, r.rows?.[0]?.d?.can === true, r.error);
  }
  r = await as('B1', `select dealer_spins()`); ok('spins: not someone without a business', !!r.error && r.error.includes('no_store'), r.error);
  r = await as('anon', `select dealer_spins()`); ok('spins: not signed out', !!r.error, r.error);

  // what can't be saved
  for (const [lot, frames, w, h, src, words, what] of [[LU1, 11, 1280, 720, 'video', '12 to 72', 'too few pictures'], [LU1, 73, 1280, 720, 'video', '12 to 72', 'too many'],
    [LU1, 36, 100, 720, 'video', 'odd size', 'too narrow'], [LU1, 36, 1280, 3000, 'video', 'odd size', 'too tall'], [LU1, 36, 1280, 720, 'film', 'video or photos', 'made some other way'],
    [OTHER, 36, 1280, 720, 'video', "couldn't find", 'someone else\'s listing'], [PARTS, 36, 1280, 720, 'video', 'parts listings', 'parts'],
    [ENDED, 36, 1280, 720, 'video', 'has ended', 'an ended listing']]) {
    r = await save('DS', lot, key(), frames, w, h, false, src);
    ok(`spins: refused (${what})`, !!r.error && r.error.includes('spin:') && r.error.includes(words), r.error);
  }
  r = await as('WS', `select spin_ready(${LU1}) x`);
  ok('spins: the API asks first whether one can be made', Number(r.rows?.[0]?.x?.lot) === LU1 && Number(r.rows[0].x.store) === STD && r.rows[0].x.owner === U.DS, JSON.stringify(r.error || r.rows));
  r = await as('anon', `select spin_ready(${LU1})`); ok('spins: not signed out', !!r.error, r.error);
  // saved by its sales person: shown on the listing and its card, the pictures' order and size public, not who made it or how
  const K1 = key();
  r = await save('WS', LU1, K1); let X = r.rows?.[0]?.x || {};
  ok('spins: saved by sales on its team', X.ok === true && X.gone === null && X.spin?.frames === 36 && X.spin.key === K1, JSON.stringify(r.error || X));
  let q = await c.query(`select made_by, source from lot_spins where lot_id = ${LU1}`);
  ok('spins: who made it, and how', q.rows[0]?.made_by === U.WS && q.rows[0].source === 'video', JSON.stringify(q.rows));
  q = await c.query(`select action, detail from store_activity where store_id = ${STD} and action like 'spin%' order by id`);
  ok('spins: in the team\'s activity', q.rows.length === 1 && q.rows[0].action === 'spin' && q.rows[0].detail.title && q.rows[0].detail.frames === 36, JSON.stringify(q.rows));
  r = await as('anon', `select lot_spin_shown(${LU1}, '${U.DS}') s, (select jsonb_build_object('key', key, 'frames', frames, 'w', width, 'h', height, 'rev', reverse) from lot_spins where lot_id = ${LU1}) p`);
  ok('spins: anyone sees it on the listing and its card', r.rows?.[0]?.s === true && r.rows[0].p?.key === K1 && r.rows[0].p.frames === 36 && r.rows[0].p.w === 1280 && r.rows[0].p.rev === false,
    JSON.stringify(r.error || r.rows));
  r = await as('anon', `select made_by from lot_spins where lot_id = ${LU1}`); ok('spins: not who on the team made it', !!r.error, r.error);
  r = await as('anon', `select source from lot_spins where lot_id = ${LU1}`); ok('spins: nor how', !!r.error, r.error);
  r = await as('anon', `select lot_spin_shown(${DRAFT}, '${U.DS}') s`); ok('spins: a listing without one has none', r.rows?.[0]?.s === false, JSON.stringify(r.rows));
  r = await save('DS', LU1, K1); ok('spins: the same pictures can\'t be saved twice', !!r.error && r.error.includes('saved already'), r.error);
  r = await as('DS', `select dealer_spins() d`);
  ok('spins: the page shows it, and who made it', r.rows?.[0]?.d?.listings?.find((l) => Number(l.id) === LU1)?.spin?.by === 'Sal Watcher', JSON.stringify(r.error || r.rows?.[0]?.d?.listings?.find((l) => Number(l.id) === LU1)));
  // made again by its owner: the old pictures are named to go
  const K2 = key();
  r = await save('DS', LU1, K2, 48, 1600, 900, true, 'photos'); X = r.rows?.[0]?.x || {};
  ok('spins: made again, the old pictures go', X.ok === true && X.gone?.key === K1 && X.gone.frames === 36 && X.spin.reverse === true, JSON.stringify(r.error || X));
  q = await c.query(`select action from store_activity where store_id = ${STD} and action like 'spin%' order by id`);
  ok('spins: "made again" in the activity', q.rows.map((x) => x.action).join() === 'spin,spin_again', JSON.stringify(q.rows));
  r = await as('W1', `select spin_turn(${LU1}, false) x`); q = await c.query(`select reverse from lot_spins where lot_id = ${LU1}`);
  ok('spins: turned the other way round by a manager', r.rows?.[0]?.x?.reverse === false && q.rows[0].reverse === false, JSON.stringify(r.error || r.rows));
  r = await as('DS', `select spin_turn(${DRAFT}, true)`); ok('spins: not one that isn\'t there', !!r.error && r.error.includes('no spin'), r.error);
  r = await as('B1', `select spin_turn(${LU1}, true)`); ok('spins: not by someone outside the business', !!r.error && r.error.includes('no_store'), r.error);

  // a business without a dealer package can't make one; one already made stays while its store is on show
  await c.query(`update store_private set plan = 'store', listing_limit = null where store_id = ${STD}`);
  r = await save('DS', DRAFT, key()); ok('spins: they come with a dealer package', !!r.error && r.error.includes('dealer package'), r.error);
  r = await as('DS', `select dealer_spins() d`); ok('spins: the page says so', r.rows?.[0]?.d?.can === false && r.rows[0].d.plan === 'store', JSON.stringify(r.error || r.rows?.[0]?.d?.can));
  r = await as('anon', `select lot_spin_shown(${LU1}, '${U.DS}') s`); ok('spins: one already made stays while the store is on show', r.rows?.[0]?.s === true, JSON.stringify(r.rows));
  await c.query(`update store_private set plan = $1, listing_limit = $2 where store_id = ${STD}`, [WAS.plan, WAS.listing_limit]);
  await c.query(`update stores set paid_until = now() - interval '1 day' where id = ${STD}`);
  r = await as('anon', `select lot_spin_shown(${LU1}, '${U.DS}') s`); ok('spins: none while the store isn\'t on show', r.rows?.[0]?.s === false, JSON.stringify(r.rows));
  r = await save('DS', DRAFT, key()); ok('spins: nor made', !!r.error && r.error.includes('dealer package'), r.error);
  await c.query(`update stores set paid_until = $1 where id = ${STD}`, [WAS.paid_until]);

  // a relist (an asking price's free renewal) keeps it; the pictures go 90 days after the last listing with them ends
  const K3 = key();
  r = await save('WK', DRAFT, K3, 24); ok('spins: saved on a draft by stock', r.rows?.[0]?.x?.ok === true, r.error);
  await c.query(`update lots set status = 'cancelled', ends_at = now() - interval '100 days' where id = ${DRAFT}`);
  r = await as('service', `select relist_core(${DRAFT}) n`); const RELIST = Number(r.rows?.[0]?.n || 0);
  q = await c.query(`select key, frames from lot_spins where lot_id = ${RELIST}`);
  ok('spins: a relist keeps its spin', RELIST > 0 && q.rows[0]?.key === K3 && q.rows[0].frames === 24, JSON.stringify(r.error || q.rows));
  r = await as('service', `select spins_prune() x`); X = r.rows?.[0]?.x || {};
  q = await c.query(`select lot_id from lot_spins where key = '${K3}'`);
  ok('spins: the ended listing\'s goes, but its pictures stay with the relist', X.gone?.length === 0 && q.rows.length === 1 && Number(q.rows[0].lot_id) === RELIST, JSON.stringify(r.error || [X, q.rows]));
  await c.query(`update lots set status = 'cancelled', ends_at = now() - interval '91 days' where id = ${RELIST}`);
  r = await as('service', `select spins_prune() x`); X = r.rows?.[0]?.x || {};
  ok('spins: then the pictures go too', X.gone?.length === 1 && X.gone[0].key === K3 && X.gone[0].frames === 24, JSON.stringify(r.error || X));
  r = await as('service', `select spins_prune() x`); ok('spins: once', r.rows?.[0]?.x?.gone?.length === 0, JSON.stringify(r.rows));
  q = await c.query(`select count(*) n from lot_spins where lot_id = ${LU1}`); ok('spins: a live listing\'s stays', Number(q.rows[0].n) === 1, q.rows[0].n);

  // taken off by stock
  r = await as('WK', `select spin_remove(${LU1}) x`); X = r.rows?.[0]?.x || {};
  ok('spins: taken off, its pictures named to go', X.ok === true && X.gone?.key === K2 && X.gone.frames === 48, JSON.stringify(r.error || X));
  r = await as('WK', `select spin_remove(${LU1})`); ok('spins: not twice', !!r.error && r.error.includes('no spin'), r.error);
  q = await c.query(`select action from store_activity where store_id = ${STD} and action like 'spin%' order by id`);
  ok('spins: each change in the activity', q.rows.map((x) => x.action).join() === 'spin,spin_again,spin,spin_remove', JSON.stringify(q.rows));
  r = await as('anon', `select lot_spin_shown(${LU1}, '${U.DS}') s`); ok('spins: gone from the listing', r.rows?.[0]?.s === false, JSON.stringify(r.rows));
  for (const [who, sql, what] of [['anon', `select spin_save(${LU1}, '${key()}', 36, 1280, 720, false, 'video')`, 'saving, signed out'],
    ['DS', `select spins_prune()`, 'tidying, by a member'], ['DS', `select store_spins(${STD})`, 'the package check, by a member'],
    ['anon', `select spin_remove(${LU1})`, 'taking off, signed out'], ['DS', `select spin_gone('${K1}', 36)`, 'naming pictures to go, by a member']]) {
    r = await as(who, sql); ok(`spins: not ${what}`, !!r.error, r.error);
  }
  r = await as('anon', `select spin_limits() l`); ok('spins: the limits are anyone\'s to read', r.rows?.[0]?.l?.keep_days === 90, JSON.stringify(r.rows));

  // put back as the later blocks expect
  await c.query(`delete from lots where id in (${PARTS}, ${ENDED}, ${DRAFT}, ${RELIST})`);
  await c.query(`delete from store_team where store_id = ${STD} and user_id in ('${U.W1}', '${U.WS}', '${U.WK}')`);
  await c.query(`update profiles set deleted_at = now() where id = '${U.DS}'`);
}

// ---------- Buy Now only listings, with a quantity (migration 89): Trade Me's multiple-quantity listings for parts ----------
{
  Object.assign(U, { QS: 'a8a8a8a8-0000-4000-8000-0000000000a8', QB: 'a9a9a9a9-0000-4000-8000-0000000000a9', QC: 'aaaaaaa1-0000-4000-8000-0000000000aa' });
  await c.query(`insert into auth.users (id, email) values ('${U.QS}', 'quinn@x.example'), ('${U.QB}', 'bea@x.example'), ('${U.QC}', 'cal@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  for (const [k, first, mobile] of [['QS', 'Quinn', '0491570081'], ['QB', 'Bea', '0491570082'], ['QC', 'Cal', '0491570083']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Parts', mobile = $3, mobile_verified = true, authenticated_at = now(),
      terms_version = $4 where id = $1`, [U[k], first, mobile, TERMS]);
  }
  // the seller's balance pays its success fees (a seller in debt can't list)
  let t = await as('QS', `select topup_start(100, 'card') t`); await as('service', `select record_topup(${t.rows?.[0]?.t?.id}, 'pi_qs_parts')`);
  const ids = (await c.query(`select nextval('lot_number_seq')::bigint a, nextval('lot_number_seq')::bigint b, nextval('lot_number_seq')::bigint c,
    nextval('lot_number_seq')::bigint d, nextval('lot_number_seq')::bigint e`)).rows[0];
  const [Q1, Q2, Q3, QV, QA] = ['a', 'b', 'c', 'd', 'e'].map((k) => Number(ids[k]));
  const draft = async (id, o = {}) => {
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, method, seller_id,
        buy_now_price, quantity, condition, run_days, end_hour)
      values (${id}, 'draft', '${o.title || 'Bosch alternator 12V 90A'}', '${o.cat || 'car-parts'}', null, 'part', 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', ${o.start ?? 1},
        '${o.method || 'buynow'}', '${U.QS}', ${o.price ?? 35}, ${o.qty ?? 5}, ${o.cat === 'cars' ? 'null' : "'used'"}, 7, 19)`);
    await c.query(`insert into lot_private (lot_id, seller_address) values (${id}, 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${U.QS}', 'test', 'Quinn Parts', '{}', '{}')`);
  };
  const publish = async (id) => {
    await as('QS', `select pay_listing_from_balance(${id}, '{"package":"basic"}')`);
    return as('service', `update lots set status = 'live' where id = ${id} returning status, ends_at`);
  };

  // a Buy Now only listing: its price is the Buy Now price, with no reserve; a quantity is only for one
  await draft(Q1);
  let q = await c.query(`select start_price, has_reserve, reserve_met, quantity, quantity_sold from lots where id = ${Q1}`);
  ok('quantity: a Buy Now only listing\'s price is its Buy Now price, with no reserve', Number(q.rows[0].start_price) === 35 && q.rows[0].has_reserve === false
    && q.rows[0].reserve_met === true && q.rows[0].quantity === 5 && q.rows[0].quantity_sold === 0, JSON.stringify(q.rows));
  let r = await as('service', `insert into lots (id, status, title, category, method, seller_id, quantity) values (nextval('lot_number_seq'), 'draft', 'Five tyres', 'car-parts', 'auction', '${U.QS}', 5) returning id, quantity`);
  ok('quantity: an auction is one thing (a draft changed back to one has its quantity put back)', r.rows?.[0]?.quantity === 1, JSON.stringify(r.error || r.rows));
  await c.query(`delete from lots where id = ${r.rows?.[0]?.id ?? 0}`);
  r = await as('service', `update lots set quantity = 1001 where id = ${Q1}`); ok('quantity: 1,000 at most', !!r.error && r.error.includes('lots_quantity_check'), r.error);
  await draft(QV, { title: '2016 Toyota HiLux SR', cat: 'cars', qty: 1 });
  r = await publish(QV); ok('quantity: Buy Now only is for parts and accessories', !!r.error && r.error.includes('Buy Now only is for parts'), r.error);
  r = await publish(Q1); ok('quantity: a parts listing goes live Buy Now only', r.rows?.[0]?.status === 'live' && !!r.rows[0].ends_at, r.error);
  r = await as('service', `update lots set method = 'auction' where id = ${Q1}`); ok('quantity: how it\'s sold stays once it\'s listed', !!r.error && r.error.includes('method_locked'), r.error);

  // nothing to bid on
  r = await as('QB', `select place_bid(${Q1}, 40)`); ok('quantity: no bidding on Buy Now only', !!r.error && r.error.includes('buy_now_only'), r.error);
  r = await as('service', `select lot_live_payload(l) p from lots l where id = ${Q1}`);
  ok('quantity: the live copy carries how many and how many are sold', r.rows?.[0]?.p?.quantity === 5 && r.rows[0].p.quantity_sold === 0, JSON.stringify(r.rows));

  // the seller can change it until the first purchase: its price and how many
  const ROW = (o) => JSON.stringify({ title: 'Bosch alternator 12V 90A', take: 'Bosch alternator, tested and working.', condition: 'used', make: 'Toyota', model: 'HiLux',
    suburb: 'Eagle Farm', postcode: '4009', state: 'QLD', category: 'car-parts', method: 'buynow', run_days: 7, end_hour: 19, start_price: 35, buy_now_price: 35,
    quantity: 5, pickup: 'allowed', shipping: [], ship_arrange: false, pay_methods: ['bank'], ...o });
  r = await as('service', `select seller_edit_listing(${Q1}, '${U.QS}', '${ROW({ buy_now_price: 32, start_price: 32, quantity: 6 })}'::jsonb, 500) x`);
  q = await c.query(`select buy_now_price, start_price, quantity from lots where id = ${Q1}`); let p = await c.query(`select reserve_price from lot_private where lot_id = ${Q1}`);
  ok('quantity: before a sale, the price and how many change (never a reserve)', !r.error && Number(q.rows[0].buy_now_price) === 32 && Number(q.rows[0].start_price) === 32
    && q.rows[0].quantity === 6 && p.rows[0].reserve_price === null, JSON.stringify([r.error, q.rows, p.rows]));
  r = await as('service', `select seller_edit_listing(${Q1}, '${U.QS}', '${ROW({ buy_now_price: 32, quantity: 0 })}'::jsonb, null) x`);
  ok('quantity: at least one', !!r.error && r.error.includes('invalid_amount'), r.error);

  // buying: how many, each purchase its own sale with its own success fee, and the seller told each time
  r = await as('QB', `select buy_now(${Q1}, 0)`); ok('quantity: buying none is refused', !!r.error && r.error.includes('buy_now_quantity'), r.error);
  r = await as('QS', `select buy_now(${Q1}, 1)`); ok('quantity: not the seller', !!r.error && r.error.includes('own_vehicle'), r.error);
  r = await as('QB', `select buy_now(${Q1}, 2) x`); const I1 = r.rows?.[0]?.x;
  q = await c.query(`select i.quantity, i.unit_price, i.price, i.pay_method, l.quantity_sold, l.status from invoices i join lots l on l.id = i.lot_id where i.id = '${I1}'`);
  ok('quantity: two bought, one purchase of $64 at $32 each, and it\'s still listed', !!I1 && q.rows[0]?.quantity === 2 && Number(q.rows[0].unit_price) === 32
    && Number(q.rows[0].price) === 64 && q.rows[0].pay_method === 'direct' && q.rows[0].quantity_sold === 2 && q.rows[0].status === 'live', JSON.stringify([r.error, q.rows]));
  q = await c.query(`select title, body from notifications where user_id = '${U.QS}' and kind = 'seller' and title like 'Sold:%' order by created_at desc limit 1`);
  ok('quantity: the seller hears of each purchase', q.rows[0]?.title === 'Sold: 2 × Bosch alternator 12V 90A for $64' && q.rows[0].body.includes("It's still listed, with 4 left.")
    && q.rows[0].body.includes('hand it over or send it'), JSON.stringify(q.rows));
  q = await c.query(`select amount from balance_entries where invoice_id = '${I1}' and kind = 'success_fee'`);
  ok('quantity: the success fee is on the purchase (9.9% of $64)', Number(q.rows[0]?.amount) === -6.34, JSON.stringify(q.rows));
  r = await as('QC', `select buy_now(${Q1}, 5)`); ok('quantity: not more than are left', !!r.error && r.error.includes("buy_now_left:there are only 4 left"), r.error);
  r = await as('service', `select seller_edit_listing(${Q1}, '${U.QS}', '${ROW({ buy_now_price: 30 })}'::jsonb, null) x`);
  ok('quantity: once one has sold it stays as it is', !!r.error && r.error.includes('edit_sold'), r.error);
  r = await as('QC', `select buy_now(${Q1}, 4) x`); const I2 = r.rows?.[0]?.x;
  q = await c.query(`select status, quantity_sold, winner_id, sold_price, notified_status, ends_at <= now() closed from lots where id = ${Q1}`);
  ok('quantity: the last of them closes it, sold', !!I2 && q.rows[0].status === 'sold' && q.rows[0].quantity_sold === 6 && q.rows[0].winner_id === U.QC
    && Number(q.rows[0].sold_price) === 32 && q.rows[0].notified_status === 'sold' && q.rows[0].closed === true, JSON.stringify([r.error, q.rows]));
  q = await c.query(`select body from notifications where user_id = '${U.QS}' and kind = 'seller' and title = 'Sold: 4 × Bosch alternator 12V 90A for $128'`);
  ok('quantity: the seller is told the last one closed it', q.rows[0]?.body?.endsWith('That was the last one, so the listing has closed.'), JSON.stringify(q.rows));
  r = await as('QB', `select buy_now(${Q1}, 1)`); ok('quantity: nothing to buy once they\'ve all sold', !!r.error && r.error.includes('buy_now_closed'), r.error);

  // what each side sees
  r = await as('QB', `select my_lot_state(${Q1}) s`); let S = r.rows?.[0]?.s || {};
  ok('quantity: the buyer sees their purchase from it', S.purchases?.length === 1 && S.purchases[0].quantity === 2 && Number(S.purchases[0].price) === 64 && S.invoice_id === I1, JSON.stringify(S));
  r = await as('QS', `select seller_lot_sales(${Q1}) s`); let SS = r.rows?.[0]?.s || [];
  ok('quantity: the seller sees every purchase, newest first, with each buyer', SS.length === 2 && SS[0].quantity === 4 && SS[1].quantity === 2
    && SS[0].sale?.buyer?.name === 'Cal Parts' && SS[1].sale?.buyer?.name === 'Bea Parts' && SS[0].sale.quantity === 4 && Number(SS[0].sale.unit_price) === 32, JSON.stringify(SS).slice(0, 500));
  r = await as('QB', `select seller_lot_sales(${Q1}) s`); ok('quantity: not a buyer', r.rows?.[0]?.s === null, JSON.stringify(r.rows || r.error));
  r = await as('anon', `select seller_lot_sales(${Q1})`); ok('quantity: not signed out', !!r.error, r.error);
  r = await as('QB', `select sale_contacts('${I1}') c`); ok('quantity: the buyer\'s purchase says how many', r.rows?.[0]?.c?.quantity === 2 && Number(r.rows[0].c.unit_price) === 32, JSON.stringify(r.rows));
  r = await as('ADM', `select admin_listing(${Q1}) a`);
  ok('quantity: our team sees every purchase from it', r.rows?.[0]?.a?.sales?.length === 2 && r.rows[0].a.sales[0].quantity === 4, JSON.stringify(r.error || r.rows?.[0]?.a?.sales));

  // a purchase that falls through: its items come back as unsold, for the seller to relist with the rest
  await c.query(`update invoices set status = 'deposit_paid' where id in ('${I1}', '${I2}')`);
  r = await as('QS', `select seller_report_failed_sale('${I1}', 'pulled_out', 'They said they no longer need it') x`); const SP = r.rows?.[0]?.x;
  r = await as('ADM', `select admin_failed_sale(${SP}, true, false, 'The buyer pulled out') x`);
  q = await c.query(`select l.status, l.quantity_sold, i.status inv from lots l join invoices i on i.lot_id = l.id where l.id = ${Q1} and i.id = '${I1}'`);
  ok('quantity: the purchase is cancelled and its two count as unsold; the rest stand', r.rows?.[0]?.x?.relist === null && r.rows[0].x.back === false && q.rows[0].status === 'sold'
    && q.rows[0].quantity_sold === 4 && q.rows[0].inv === 'cancelled', JSON.stringify([r.error, r.rows, q.rows]));
  q = await c.query(`select body from notifications where user_id = '${U.QS}' and title = 'The sale of 2 × Bosch alternator 12V 90A is cancelled'`);
  ok('quantity: the seller can relist them', q.rows[0]?.body === "We've cancelled it. You can relist them with anything else left, from My listings.", JSON.stringify(q.rows));
  q = await c.query(`select count(*)::int n from balance_entries where invoice_id = '${I1}' and kind = 'refund'`); ok('quantity: its success fee comes back', q.rows[0].n === 1, JSON.stringify(q.rows));
  r = await as('QS', `select seller_relist(${Q1}) x`); const R1 = Number(r.rows?.[0]?.x);
  q = await c.query(`select status, method, quantity, quantity_sold, relisted_from, buy_now_price from lots where id = ${R1}`);
  ok('quantity: relisted with the two left', !!R1 && q.rows[0]?.status === 'draft' && q.rows[0].method === 'buynow' && q.rows[0].quantity === 2 && q.rows[0].quantity_sold === 0
    && Number(q.rows[0].relisted_from) === Q1 && Number(q.rows[0].buy_now_price) === 32, JSON.stringify([r.error, q.rows]));
  r = await as('QS', `select seller_relist(${Q1})`); ok('quantity: once', !!r.error && r.error.includes('already_relisted'), r.error);

  // while it's listed, a cancelled purchase's items go back on sale
  await draft(Q2, { title: 'Brake pads, front set', price: 60, qty: 3 }); await publish(Q2);
  r = await as('QB', `select buy_now(${Q2}, 2) x`); const I3 = r.rows?.[0]?.x;
  await c.query(`update invoices set status = 'deposit_paid' where id = '${I3}'`);
  r = await as('QS', `select seller_report_failed_sale('${I3}', 'pulled_out', 'Changed their mind') x`);
  r = await as('ADM', `select admin_failed_sale(${r.rows?.[0]?.x}, true, false, 'The buyer pulled out') x`);
  q = await c.query(`select status, quantity_sold from lots where id = ${Q2}`);
  ok('quantity: while it\'s listed, they go back on it for someone else', r.rows?.[0]?.x?.back === true && q.rows[0].status === 'live' && q.rows[0].quantity_sold === 0, JSON.stringify([r.error, q.rows]));

  // closing when it runs its time: sold if any were bought, the seller told what's left; unsold if none were
  r = await as('QC', `select buy_now(${Q2}, 1) x`);
  await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${Q2}`);
  await draft(Q3, { title: 'Wheel nuts, set of 20', price: 25, qty: 4 }); await publish(Q3);
  await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${Q3}`);
  await as('service', `select close_due_lots()`);
  q = await c.query(`select id, status, sold_price, notified_status from lots where id in (${Q2}, ${Q3}) order by id`);
  ok('quantity: closed by time, sold with some bought, unsold with none', q.rows[0].status === 'sold' && Number(q.rows[0].sold_price) === 60 && q.rows[0].notified_status === 'sold'
    && q.rows[1].status === 'passed' && q.rows[1].notified_status === 'passed', JSON.stringify(q.rows));
  q = await c.query(`select title, body from notifications where user_id = '${U.QS}' and title like 'Your listing has closed:%' order by created_at`);
  ok('quantity: the seller hears what\'s left to relist', q.rows.some((n) => n.title === 'Your listing has closed: Brake pads, front set' && n.body === "1 of 3 sold. If you've still got the 2, relist them from My listings.")
    && q.rows.some((n) => n.title === 'Your listing has closed: Wheel nuts, set of 20' && n.body === "Nobody bought it this time. If you've still got the 4, relist them from My listings."), JSON.stringify(q.rows));
  r = await as('service', `select queue_status_notices() n`);
  q = await c.query(`select count(*)::int n, count(*) filter (where body like '%hand the vehicle over%')::int auction from notifications where user_id = '${U.QS}' and title like 'Sold: your Brake pads%'`);
  ok('quantity: one sold notice for the one bought, and no auction\'s as well', q.rows[0].n === 1 && q.rows[0].auction === 0, JSON.stringify(q.rows));

  // an auction's Buy Now is one, as it always was
  await draft(QA, { title: 'Steel bull bar', method: 'auction', start: 200, price: 450, qty: 1 }); await publish(QA);
  r = await as('service', `update lots set quantity = 3 where id = ${QA}`); ok('quantity: a live auction is one thing', !!r.error && r.error.includes('lots_quantity_check'), r.error);
  r = await as('QB', `select buy_now(${QA}, 2)`); ok('quantity: an auction\'s Buy Now is one thing', !!r.error && r.error.includes('buy_now_quantity'), r.error);
  r = await as('QB', `select buy_now(${QA}) x`); q = await c.query(`select l.status, i.quantity, i.unit_price from lots l join invoices i on i.lot_id = l.id where l.id = ${QA}`);
  ok('quantity: and still closes it', q.rows[0]?.status === 'sold' && q.rows[0].quantity === 1 && q.rows[0].unit_price === null, JSON.stringify([r.error, q.rows]));

  // who can call what
  r = await as('QB', `select create_invoice(${Q2}, '${U.QB}', 60, 'buy_now', 1)`); ok('quantity: members can\'t make a sale', !!r.error && r.error.includes('permission denied'), r.error);
  r = await as('anon', `select buy_now(${Q2}, 1)`); ok('quantity: not signed out', !!r.error, r.error);
  r = await as('service', `select has_function_privilege('authenticated', 'public.lot_buynow_closed()', 'execute') a`); ok('quantity: the closing rule is the database\'s', r.rows?.[0]?.a === false, JSON.stringify(r.rows));

}

// ---------- shipping, the Trade Me way (migration 90): free, ten costs, each item's or the order's, the buyer's choice ----------
{
  Object.assign(U, { HS: 'c9c9c9c9-0000-4000-8000-0000000000c9', HB: 'caca1111-0000-4000-8000-0000000000ca', HC: 'cbcb2222-0000-4000-8000-0000000000cb' });
  await c.query(`insert into auth.users (id, email) values ('${U.HS}', 'hal@x.example'), ('${U.HB}', 'mel@x.example'), ('${U.HC}', 'kit@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  for (const [k, first, mobile] of [['HS', 'Hal', '0491570091'], ['HB', 'Mel', '0491570092'], ['HC', 'Kit', '0491570093']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Ship', mobile = $3, mobile_verified = true, authenticated_at = now(),
      terms_version = $4 where id = $1`, [U[k], first, mobile, TERMS]);
  }
  let t = await as('HS', `select topup_start(1000, 'card') t`); await as('service', `select record_topup(${t.rows?.[0]?.t?.id}, 'pi_hs_ship')`);
  const ids = (await c.query(`select nextval('lot_number_seq')::bigint a, nextval('lot_number_seq')::bigint b, nextval('lot_number_seq')::bigint c,
    nextval('lot_number_seq')::bigint d, nextval('lot_number_seq')::bigint e`)).rows[0];
  const [S1, S2, S3, S4, S5] = ['a', 'b', 'c', 'd', 'e'].map((k) => Number(ids[k]));
  const COSTS = JSON.stringify([{ label: 'Courier Australia-wide', cost: 25 }, { label: 'Brisbane metro', cost: 8.5 }]);
  const draft = async (id, o = {}) => {
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, method, seller_id,
        buy_now_price, quantity, condition, run_days, end_hour, pickup, shipping, ship_arrange, ship_free, ship_per)
      values (${id}, 'draft', '${o.title || 'Bosch alternator 12V 90A'}', 'car-parts', null, 'part', 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', ${o.start ?? 1},
        '${o.method || 'buynow'}', '${U.HS}', ${o.price ?? 289}, ${o.qty ?? 12}, 'used', 7, 19, '${o.pickup || 'allowed'}', '${o.shipping ?? COSTS}'::jsonb,
        ${o.later ?? true}, ${o.free ?? false}, '${o.per || 'item'}')`);
    await c.query(`insert into lot_private (lot_id, seller_address) values (${id}, 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009')`);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values (${id}, '${U.HS}', 'test', 'Hal Ship', '{}', '{}')`);
  };
  const publish = async (id) => {
    await as('HS', `select pay_listing_from_balance(${id}, '{"package":"basic"}')`);
    return as('service', `update lots set status = 'live' where id = ${id} returning status`);
  };
  const ADDR = JSON.stringify({ name: '  Mel   Ship ', line1: '12 Example St', line2: '', suburb: 'Paddington', state: 'qld', postcode: '4064' });

  // the listing: up to ten costs, free shipping on its own, each item's or the order's
  await draft(S1);
  let r = await as('service', `update lots set shipping = '${JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ label: 'Zone ' + i, cost: 10 })))}' where id = ${S1}`);
  ok('shipping: ten costs at most', !!r.error && r.error.includes('lots_shipping'), r.error);
  r = await as('service', `update lots set shipping = '${JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ label: 'Zone ' + i, cost: 10 })))}' where id = ${S1} returning jsonb_array_length(shipping) n`);
  ok('shipping: ten costs, as Trade Me takes', r.rows?.[0]?.n === 10, JSON.stringify(r.error || r.rows));
  await c.query(`update lots set shipping = '${COSTS}' where id = ${S1}`);
  r = await as('service', `update lots set ship_free = true where id = ${S1}`); ok('shipping: free shipping is one way on its own', !!r.error && r.error.includes('lots_ship_free_alone'), r.error);
  r = await as('service', `update lots set ship_per = 'box' where id = ${S1}`); ok('shipping: each item\'s or the order\'s', !!r.error && r.error.includes('lots_ship_per_check'), r.error);
  r = await as('service', `select lot_delivery_choices(l) c from lots l where id = ${S1}`);
  ok('shipping: the choices, in order: pick-up, each cost (each item\'s on a listing of several), then arranged after the sale', JSON.stringify(r.rows?.[0]?.c) === JSON.stringify([
    { key: 'pickup', cost: 0, kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD' },
    { key: 'ship:0', per: 'item', cost: 25, kind: 'ship', label: 'Courier Australia-wide' },
    { key: 'ship:1', per: 'item', cost: 8.5, kind: 'ship', label: 'Brisbane metro' },
    { key: 'later', cost: null, kind: 'later', label: 'Shipping arranged after the sale' }]), JSON.stringify(r.rows));
  r = await as('anon', `select lot_delivery_choices(l) c from lots l where id = 10432`); ok('shipping: anyone reads a live listing\'s choices', !r.error && Array.isArray(r.rows?.[0]?.c), r.error);
  await draft(S5, { title: 'Steel bull bar', shipping: '[]', later: false, pickup: 'none', qty: 1 });
  r = await publish(S5); ok('shipping: no pick-ups and no shipping can\'t go live', !!r.error && r.error.includes("with no pick-ups, offer shipping (free, your shipping costs, or shipping you'll arrange later)"), r.error);
  await c.query(`update lots set ship_free = true where id = ${S5}`);
  r = await publish(S5); ok('shipping: free shipping is a way to get it there', r.rows?.[0]?.status === 'live', r.error);
  r = await as('service', `select lot_delivery_choices(l) c from lots l where id = ${S5}`);
  ok('shipping: free shipping\'s choice', JSON.stringify(r.rows?.[0]?.c) === JSON.stringify([{ key: 'free', cost: 0, kind: 'free', label: 'Free shipping Australia-wide' }]), JSON.stringify(r.rows));
  r = await as('service', `select lot_delivery_choices(jsonb_populate_record(l, '{"pickup":"must"}'::jsonb)) c from lots l where id = ${S1}`);
  ok('shipping: a buyer who must pick it up has nothing else to choose', JSON.stringify(r.rows?.[0]?.c) === JSON.stringify([{ key: 'pickup', cost: 0, kind: 'pickup', label: 'Pick-up from Eagle Farm, QLD' }]), JSON.stringify(r.error || r.rows));

  // the seller changes it until the first sale; the order's cost once
  await publish(S1);
  const ROW = (o) => JSON.stringify({ title: 'Bosch alternator 12V 90A', take: 'Bosch alternator, tested and working.', condition: 'used', make: 'Toyota', model: 'HiLux',
    suburb: 'Eagle Farm', postcode: '4009', state: 'QLD', category: 'car-parts', method: 'buynow', run_days: 7, end_hour: 19, start_price: 289, buy_now_price: 289,
    quantity: 12, pickup: 'allowed', shipping: JSON.parse(COSTS), ship_arrange: true, ship_free: false, ship_per: 'item', pay_methods: ['bank'], ...o });
  r = await as('service', `select seller_edit_listing(${S1}, '${U.HS}', '${ROW({ ship_per: 'order' })}'::jsonb, null) x`);
  let q = await c.query(`select ship_per from lots where id = ${S1}`);
  ok('shipping: the seller changes each item\'s to the order\'s', !r.error && q.rows[0].ship_per === 'order', JSON.stringify([r.error, q.rows]));
  r = await as('service', `select seller_edit_listing(${S1}, '${U.HS}', '${ROW({ ship_per: 'item' })}'::jsonb, null) x`);
  q = await c.query(`select stock_row_columns() c`); ok('shipping: a stock file\'s row writes them too', q.rows[0].c.includes('ship_free') && q.rows[0].c.includes('ship_per'), JSON.stringify(q.rows));

  // buying, with how they'll get it: checked first, nothing bought on a wrong choice or a missing address
  r = await as('HB', `select buy_now(${S1}, 3, 'ship:7', '${ADDR}'::jsonb)`);
  ok('shipping: a choice the listing doesn\'t offer is refused', !!r.error && r.error.includes("delivery_pick:choose how you'll get it, from the seller's options"), r.error);
  r = await as('HB', `select buy_now(${S1}, 3, 'ship:0', '{"name":"Mel Ship","line1":"12 Example St","suburb":"Paddington","state":"QLD","postcode":"406"}'::jsonb)`);
  ok('shipping: shipping needs the address to send it to', !!r.error && r.error.includes('ship_to:add the 4-digit postcode'), r.error);
  r = await as('HB', `select buy_now(${S1}, 3, 'ship:0', null)`); ok('shipping: and a name', !!r.error && r.error.includes('ship_to:add the name to send it to'), r.error);
  q = await c.query(`select quantity_sold from lots where id = ${S1}`); ok('shipping: nothing bought when it\'s refused', q.rows[0].quantity_sold === 0, JSON.stringify(q.rows));
  r = await as('HB', `select buy_now(${S1}, 3, 'ship:0', '${ADDR}'::jsonb) x`); const I1 = r.rows?.[0]?.x;
  q = await c.query(`select delivery, shipping, ship_to, delivery_at is not null at, price from invoices where id = '${I1}'`);
  ok('shipping: three bought with courier: $25 each, $75, and the address tidied', !!I1 && q.rows[0]?.delivery?.key === 'ship:0' && q.rows[0].delivery.label === 'Courier Australia-wide'
    && q.rows[0].delivery.shipping === undefined && Number(q.rows[0].shipping) === 75 && Number(q.rows[0].price) === 867 && q.rows[0].at
    && JSON.stringify(q.rows[0].ship_to) === JSON.stringify({ name: 'Mel Ship', line1: '12 Example St', state: 'QLD', suburb: 'Paddington', postcode: '4064' }), JSON.stringify([r.error, q.rows]));
  q = await c.query(`select title, body from notifications where user_id = '${U.HS}' and kind = 'seller' and title like 'Sold:%' order by created_at desc limit 1`);
  ok('shipping: the seller hears the total, the shipping and how', q.rows[0]?.title === 'Sold: 3 × Bosch alternator 12V 90A for $867'
    && q.rows[0].body === "Congratulations. The buyer pays you the $942 directly ($867 plus $75 shipping), into the account in your seller dashboard, where you'll also find their name and number. "
      + "They chose shipping: Courier Australia-wide. Their address is in your seller dashboard. Confirm there when the money is in your account, and hand it over or send it only once it is: "
      + "never on a screenshot, an email or a call saying it's been paid. It's still listed, with 9 left.", JSON.stringify(q.rows));
  q = await c.query(`select amount from balance_entries where invoice_id = '${I1}' and kind = 'success_fee'`);
  ok('shipping: the success fee is on the price, as it was (9.9% of $867)', Number(q.rows[0]?.amount) === -85.83, JSON.stringify(q.rows));
  r = await as('HB', `select my_lot_state(${S1}) s`);
  ok('shipping: the buyer\'s address fills in their next purchase', JSON.stringify(r.rows?.[0]?.s?.ship_to) === JSON.stringify({ name: 'Mel Ship', line1: '12 Example St', state: 'QLD', suburb: 'Paddington', postcode: '4064' }), JSON.stringify(r.rows));
  r = await as('HC', `select my_lot_state(${S1}) s`); ok('shipping: never another member\'s', r.rows?.[0]?.s?.ship_to === null, JSON.stringify(r.rows));
  r = await as('HB', `select buy_now(${S1}, 1, 'pickup', null) x`); const I2 = r.rows?.[0]?.x;
  q = await c.query(`select delivery->>'kind' k, shipping, ship_to from invoices where id = '${I2}'`);
  ok('shipping: a pick-up needs no address', q.rows[0]?.k === 'pickup' && Number(q.rows[0].shipping) === 0 && q.rows[0].ship_to === null, JSON.stringify([r.error, q.rows]));

  // what each side sees: the seller the address and the total; the buyer the same of their own
  r = await as('HS', `select sale_contacts('${I1}') c`); let C = r.rows?.[0]?.c || {};
  ok('shipping: the seller sees how, the shipping, the total and where to send it', C.delivery?.kind === 'ship' && Number(C.shipping) === 75 && Number(C.total) === 942
    && C.ship_to?.suburb === 'Paddington' && C.choices === null, JSON.stringify(C).slice(0, 400));
  r = await as('HB', `select sale_contacts('${I1}') c`); C = r.rows?.[0]?.c || {};
  ok('shipping: the buyer sees theirs', C.role === 'buyer' && Number(C.total) === 942 && C.ship_to?.postcode === '4064', JSON.stringify(C).slice(0, 400));
  r = await as('HC', `select sale_contacts('${I1}') c`); ok('shipping: nobody else does', r.rows?.[0]?.c === null, JSON.stringify(r.rows));
  await c.query(`update invoices set status = 'deposit_paid' where id in ('${I1}', '${I2}')`);
  r = await as('HB', `select buyer_says_paid('${I1}')`);
  q = await c.query(`select body from notifications where user_id = '${U.HS}' and title = 'The buyer says they''ve paid for the Bosch alternator 12V 90A' order by created_at desc limit 1`);
  ok('shipping: "they say they\'ve sent" the total', q.rows[0]?.body?.startsWith("They say they've sent the $942 (reference"), JSON.stringify(q.rows));
  r = await as('HS', `select seller_confirm_paid('${I1}')`);
  q = await c.query(`select body from notifications where user_id = '${U.HB}' and title = 'Paid: the Bosch alternator 12V 90A is yours' and link = '/account/invoices/${I1}'`);
  // (without a handling time, within a week: 5 business days on the seller's clock, migration 95)
  const WK = (await c.query(`select to_char(ship_sent_by(now(), ship_week_days(), null, state), 'FMDay FMDD FMMonth') d from lots l join invoices i on i.lot_id = l.id where i.id = $1`, [I1])).rows[0]?.d;
  ok('shipping: paid: the seller sends it to the address they gave', q.rows[0]?.body === `The seller has confirmed your payment of $942. They send it to the address you gave, by ${WK}.`, JSON.stringify([q.rows, WK]));
  r = await as('HB', `select sale_contacts('${I1}') c`); ok('shipping: and the seller\'s street address stays with them', r.rows?.[0]?.c?.pickup === null, JSON.stringify(r.rows?.[0]?.c?.pickup));
  r = await as('HS', `select seller_confirm_paid('${I2}')`); r = await as('HB', `select sale_contacts('${I2}') c`);
  ok('shipping: a buyer picking it up gets it once it\'s paid', r.rows?.[0]?.c?.pickup?.address === 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009', JSON.stringify(r.rows?.[0]?.c?.pickup));

  // a purchase without a choice (the first website, the Expo app): chosen on the purchase page, once
  r = await as('HC', `select buy_now(${S1}, 2) x`); const I3 = r.rows?.[0]?.x;
  q = await c.query(`select body from notifications where user_id = '${U.HS}' and title = 'Sold: 2 × Bosch alternator 12V 90A for $578'`);
  ok('shipping: the seller hears they\'ll choose', q.rows[0]?.body?.includes("They'll choose on their purchase page how they get it, pick-up or your shipping, and we'll tell you."), JSON.stringify(q.rows));
  r = await as('HC', `select sale_contacts('${I3}') c`); C = r.rows?.[0]?.c || {};
  ok('shipping: the buyer is given the ways to choose from', C.delivery === null && C.choices?.length === 4 && C.choices[1].per === 'item', JSON.stringify(C).slice(0, 500));
  r = await as('HS', `select sale_contacts('${I3}') c`); ok('shipping: the seller isn\'t', r.rows?.[0]?.c?.choices === null, JSON.stringify(r.rows?.[0]?.c?.choices));
  r = await as('HB', `select purchase_delivery('${I3}', 'later', '${ADDR}'::jsonb)`); ok('shipping: only the buyer chooses', !!r.error && r.error.includes('not_found'), r.error);
  r = await as('HC', `select purchase_delivery('${I3}', 'later', '${ADDR}'::jsonb) c`); C = r.rows?.[0]?.c || {};
  ok('shipping: shipping arranged after the sale: nothing to pay for it yet', C.delivery?.kind === 'later' && C.shipping === null && Number(C.total) === 578, JSON.stringify([r.error, C]).slice(0, 400));
  q = await c.query(`select title, body from notifications where user_id = '${U.HS}' and title = 'How your buyer''s getting the Bosch alternator 12V 90A'`);
  ok('shipping: the seller hears how, and the total', q.rows[0]?.title === 'How your buyer\'s getting the Bosch alternator 12V 90A'
    && q.rows[0].body === "They want it shipped: send them the cost from your seller dashboard, where you'll find their address. They pay you $578.", JSON.stringify(q.rows));
  r = await as('HC', `select purchase_delivery('${I3}', 'pickup', null)`); ok('shipping: once chosen it stays', !!r.error && r.error.includes("you've already chosen how you'll get it"), r.error);

  // the seller sends the shipping cost (Trade Me's "Send shipping costs"), and can change it until it's paid
  r = await as('HC', `select seller_send_shipping('${I3}', 35, 'Courier')`); ok('shipping: only the seller sends it', !!r.error && r.error.includes('not_found'), r.error);
  r = await as('HS', `select seller_send_shipping('${I3}', -1, null)`); ok('shipping: a real amount', !!r.error && r.error.includes('ship_cost:enter the shipping cost, from $0 to $20,000'), r.error);
  r = await as('HS', `select seller_send_shipping('${I3}', 35, 'Call 0412 345 678')`); ok('shipping: no contact details in the note', !!r.error && r.error.includes('ship_cost:keep the note'), r.error);
  r = await as('HS', `select seller_send_shipping('${I1}', 35, null)`); ok('shipping: only for shipping arranged after the sale', !!r.error && r.error.includes('ship_cost:'), r.error);
  r = await as('HS', `select seller_send_shipping('${I3}', 35.5, '  Courier,   tracked ') c`); C = r.rows?.[0]?.c || {};
  ok('shipping: sent: the shipping, its note and the total', Number(C.shipping) === 35.5 && C.ship_note === 'Courier, tracked' && Number(C.total) === 613.5 && !!C.ship_sent_at, JSON.stringify([r.error, C]).slice(0, 400));
  q = await c.query(`select title, body, link from notifications where user_id = '${U.HC}' and title like 'Shipping for the%'`);
  ok('shipping: the buyer hears it, and what that makes in all', q.rows[0]?.title === 'Shipping for the Bosch alternator 12V 90A: $35.50'
    && q.rows[0].body === "The seller has sent the shipping cost: $35.50 (Courier, tracked). With the price, that's $613.50 in all: pay them into the account on your purchase page."
    && q.rows[0].link === `/account/invoices/${I3}`, JSON.stringify(q.rows));
  r = await as('HS', `select seller_send_shipping('${I3}', 40, 'Courier, tracked') c`);
  q = await c.query(`select count(*)::int n from notifications where user_id = '${U.HC}' and title like 'Shipping for the%'`);
  ok('shipping: a change is sent again', Number(r.rows?.[0]?.c?.shipping) === 40 && q.rows[0].n === 2, JSON.stringify([r.error, q.rows]));
  await c.query(`update invoices set status = 'paid' where id = '${I3}'`);
  r = await as('HS', `select seller_send_shipping('${I3}', 45, null)`); ok('shipping: not once it\'s paid', !!r.error && r.error.includes("ship_cost:this sale's already paid"), r.error);

  // an auction: its Buy Now chooses as it buys; a winner by bidding chooses after (the earlier blocks' own test listings,
  // one marked sold by hand with no price, are left out of the clock's notices here)
  await c.query(`update lots set notified_status = status where id < ${S1} and status in ('referred', 'offers', 'sold', 'passed') and notified_status is distinct from status`);
  await draft(S2, { title: 'Steel bull bar', method: 'auction', start: 200, price: 450, qty: 1 }); await publish(S2);
  r = await as('HB', `select buy_now(${S2}, 1, 'ship:1', '${ADDR}'::jsonb) x`); const I4 = r.rows?.[0]?.x;
  q = await c.query(`select delivery->>'label' l, delivery->>'per' per, shipping from invoices where id = '${I4 || '00000000-0000-0000-0000-000000000000'}'`);
  ok('shipping: an auction\'s Buy Now keeps the choice, the cost once', !!I4 && q.rows[0]?.l === 'Brisbane metro' && q.rows[0].per === null && Number(q.rows[0].shipping) === 8.5, JSON.stringify([r.error, q.rows]));
  await as('service', `select queue_status_notices()`);
  q = await c.query(`select body from notifications where user_id = '${U.HS}' and title = 'Sold: your Steel bull bar for $450'`);
  ok('shipping: the seller\'s sold notice says so', q.rows[0]?.body?.startsWith("Congratulations. The buyer pays you the $458.50 directly ($450 plus $8.50 shipping)")
    && q.rows[0].body.includes('They chose shipping: Brisbane metro.') && !/vehicle/.test(q.rows[0].body), JSON.stringify(q.rows));
  await draft(S3, { title: 'Roof racks, pair', method: 'auction', start: 50, price: null, qty: 1 }); await publish(S3);
  r = await as('HC', `select place_bid(${S3}, 80)`);
  await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${S3}`);
  await as('service', `select close_due_lots()`); await as('service', `select queue_status_notices()`);
  q = await c.query(`select i.id, i.delivery from invoices i where i.lot_id = ${S3}`);
  const I5 = q.rows[0]?.id || '00000000-0000-0000-0000-000000000000';
  ok('shipping: a winner by bidding hasn\'t chosen yet', q.rows.length === 1 && q.rows[0].delivery === null, JSON.stringify([r.error, q.rows]));
  q = await c.query(`select body from notifications where user_id = '${U.HS}' and title = 'Sold: your Roof racks, pair for $50'`);
  ok('shipping: and the seller hears they\'ll choose', q.rows[0]?.body?.includes("They'll choose on their purchase page how they get it"), JSON.stringify(q.rows));
  r = await as('HC', `select purchase_delivery('${I5}', 'ship:0', '${ADDR}'::jsonb) c`);
  ok('shipping: the winner chooses: one, so the cost once', Number(r.rows?.[0]?.c?.shipping) === 25 && Number(r.rows[0].c.total) === 75, JSON.stringify([r.error, r.rows?.[0]?.c]).slice(0, 300));

  // a listing whose only way is pick-up is a pick-up
  await draft(S4, { title: 'Tow bar, heavy duty', method: 'buynow', shipping: '[]', later: false, qty: 2, price: 120 }); await publish(S4);
  r = await as('HB', `select buy_now(${S4}, 1) x`);
  q = await c.query(`select delivery->>'kind' k, delivery->>'label' l, shipping from invoices where id = '${r.rows?.[0]?.x}'`);
  ok('shipping: pick-up only: recorded as pick-up', q.rows[0]?.k === 'pickup' && q.rows[0].l === 'Pick-up from Eagle Farm, QLD' && Number(q.rows[0].shipping) === 0, JSON.stringify([r.error, q.rows]));

  // the words, held to src/lib/shipping.ts (tests/unit/shipping.test.mjs checks the same sentences)
  q = await c.query(`select sale_seller_text(867, '{"kind":"ship","label":"Courier Australia-wide"}', 75) a, sale_seller_text(289, '{"kind":"pickup"}', 0) b,
    sale_seller_text(289, '{"kind":"free"}', 0) c, sale_seller_text(289, '{"kind":"later"}', null) d, sale_seller_text(25000, null, null) e`);
  const SELLER = (pay, said) => `The buyer pays you the ${pay}, into the account in your seller dashboard, where you'll also find their name and number. ${said} `
    + "Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call saying it's been paid.";
  ok('shipping: the seller\'s words, each way', q.rows[0].a === SELLER('$942 directly ($867 plus $75 shipping)', 'They chose shipping: Courier Australia-wide. Their address is in your seller dashboard.')
    && q.rows[0].b === SELLER('$289 directly', "They'll pick it up from you.")
    && q.rows[0].c === SELLER('$289 directly', 'They chose free shipping. Their address is in your seller dashboard.')
    && q.rows[0].d === SELLER('$289 directly', "They want it shipped: send them the cost from your seller dashboard, where you'll find their address.")
    && q.rows[0].e === SELLER('$25,000 directly', "They'll choose on their purchase page how they get it, pick-up or your shipping, and we'll tell you."), JSON.stringify(q.rows));

  // who can call what
  r = await as('anon', `select purchase_delivery('${I3}', 'pickup', null)`); ok('shipping: not signed out', !!r.error && r.error.includes('permission denied'), r.error);
  r = await as('anon', `select buy_now(${S1}, 1, 'pickup', null)`); ok('shipping: buying isn\'t for signed-out visitors', !!r.error && r.error.includes('permission denied'), r.error);
  for (const fn of ['lot_delivery_pick(public.lots, text, int)', 'ship_to_clean(jsonb)', 'invoice_delivery_set(uuid, jsonb, jsonb)', 'sale_seller_text(numeric, jsonb, numeric)']) {
    r = await as('service', `select has_function_privilege('authenticated', 'public.${fn}', 'execute') a`); ok(`shipping: ${fn.split('(')[0]} is the database's own`, r.rows?.[0]?.a === false, JSON.stringify(r.rows));
  }
}

// ---------- bulk listings for parts (migration 91): Trade Me's My Products, a business's parts from its file or its software ----------
{
  Object.assign(U, { PK: 'cccc3333-0000-4000-8000-0000000000cc', PY: 'cdcd4444-0000-4000-8000-0000000000cd' });
  await c.query(`insert into auth.users (id, email) values ('${U.PK}', 'pia@x.example'), ('${U.PY}', 'ray@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  const V = (await c.query(`select value->>'seller_version' v from settings where key = 'terms'`)).rows[0]?.v || 'v';
  await c.query(`update profiles set details_done = true, first_name = 'Pia', last_name = 'Parts', mobile = '0491570094', mobile_verified = true, id_status = 'verified',
    company_name = 'Pia Parts Pty Ltd', abn = '53004085616', terms_version = $2 where id = $1`, [U.PK, TERMS]);
  await c.query(`update profiles set details_done = true, first_name = 'Ray', last_name = 'Buyer', mobile = '0491570095', mobile_verified = true, authenticated_at = now(),
    terms_version = $2 where id = $1`, [U.PY, TERMS]);
  { const t0 = await as('PK', `select topup_start(50, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_auth_PK')`); }
  const part = (o = {}) => JSON.stringify({ method: o.method || 'buynow', asking_price: null, near_offer: false, show_phone: true, category: o.cat || 'car-parts',
    kind: o.kind || 'engine', vehicle_type: 'part', backdrop: 'lilac', title: o.title || 'Bosch alternator 12V 90A', subtitle: null,
    take: 'Bosch alternator, tested and working. Fits a HiLux from 2005 to 2015.', condition: 'used', make: 'Toyota', model: 'HiLux', variant: null, year: null,
    odometer: null, hours: null, transmission: null, fuel: null, colour: null, engine_cc: null, gvm_kg: null, berths: null, length_m: null, lams: null, registration: null,
    rego_plate: null, rego_state: null, rego_expiry: null, suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', start_price: o.price ?? 35, buy_now_price: o.price ?? 35,
    quantity: o.qty ?? 5, run_days: 30, end_hour: 19, pickup: 'allowed', shipping: [{ label: 'Courier Australia-wide', cost: 15 }, { label: 'Brisbane metro', cost: 8 }],
    ship_arrange: false, ship_free: false, ship_per: 'order', pay_methods: ['bank'], pay_note: null });
  const car = JSON.stringify({ ...JSON.parse(part()), method: 'classified', category: 'cars', kind: 'ute', vehicle_type: 'ute', backdrop: 'sky', title: '2019 Toyota HiLux SR5',
    condition: null, year: 2019, odometer: 84500, asking_price: 25000, start_price: 25000, buy_now_price: null, quantity: 1, run_days: null, end_hour: null, ship_per: 'item', shipping: [] });

  // a store on show is enough: car parts and car stereos list free, with no dealer package
  let r = await as('PK', `select store_save('{"slug":"pia-parts","name":"Pia Parts"}'::jsonb) id`); const ST = Number(r.rows?.[0]?.id);
  r = await as('service', `select stock_store('${U.PK}', '${V}') s`); ok('bulk parts: a store waiting for our team isn\'t on show yet', r.rows?.[0]?.s?.cant === 'not_live', JSON.stringify(r.rows || r.error));
  await as('ADM', `select admin_store(${ST}, 'approve')`);
  await as('service', `select record_store_payment(${ST}, 431.2, 'in_pia_1', now(), now() + interval '30 days', 'cus_pia', 'sub_pia') id`);
  await as('service', `select stock_settings_save('${U.PK}', 'Eagle Farm', 'QLD', '4009', true, true, null, array['stock','price','duties','true','handover'], '${V}') s`);
  r = await as('service', `select stock_store('${U.PK}', '${V}') s`); const S = r.rows?.[0]?.s || {};
  ok('bulk parts: a store on show with no package can load stock', S.cant === null && S.live === true && S.package === false && S.tier === null && S.limit === null, JSON.stringify(S));

  // a part from the file: Buy Now only, its quantity, condition and shipping, free to list and live straight away
  r = await as('service', `select stock_import_start(${ST}, '${U.PK}', '${U.PK}', 'upload', 'parts.csv', false, '[]'::jsonb, '{}'::jsonb, '[]'::jsonb, null, null) id`); const IM = Number(r.rows?.[0]?.id);
  r = await as('service', `select stock_add(${IM}, '${U.PK}', 'P1', $1::jsonb, '{}') a`, [part()]); const P1 = r.rows?.[0]?.a || {};
  let q = await c.query(`select l.status, l.method, l.quantity, l.quantity_sold, l.buy_now_price::numeric p, l.start_price::numeric s, l.condition, l.ship_per, jsonb_array_length(l.shipping) n,
      l.dealer_tier, l.seller_type, l.stock_ref, (select string_agg(f.kind || ':' || f.amount::int || ':' || f.reason, ',') from listing_fees f where f.lot_id = l.id) fees
    from lots l where l.id = $1`, [P1.id ?? 0]);
  ok('bulk parts: a part from a file is Buy Now only, free to list, and live straight away', P1.state === 'live' && q.rows[0]?.status === 'live' && q.rows[0].method === 'buynow'
    && q.rows[0].quantity === 5 && Number(q.rows[0].p) === 35 && Number(q.rows[0].s) === 35 && q.rows[0].condition === 'used' && q.rows[0].ship_per === 'order' && q.rows[0].n === 2
    && q.rows[0].dealer_tier === null && q.rows[0].seller_type === 'business' && q.rows[0].fees === 'credit:0:Free listing', JSON.stringify([P1, r.error, q.rows]));
  r = await as('service', `select stock_add(${IM}, '${U.PK}', 'P2', $1::jsonb, '{}') a`, [part({ cat: 'car-stereos', kind: 'head-unit', title: 'Pioneer head unit with Apple CarPlay', qty: 1, price: 289 })]);
  ok('bulk parts: a car stereo too', r.rows?.[0]?.a?.state === 'live', JSON.stringify(r.rows || r.error));
  r = await as('service', `select stock_add(${IM}, '${U.PK}', 'C1', $1::jsonb, '{}') a`, [car]);
  ok('bulk parts: anything else still comes with a dealer package (nothing kept)', r.error?.includes('stock_full')
    && Number((await c.query(`select count(*) n from lots where seller_id = '${U.PK}' and stock_ref = 'C1'`)).rows[0].n) === 0, r.error);
  r = await as('service', `select stock_add(${IM}, '${U.PK}', 'C2', $1::jsonb, '{}') a`, [JSON.stringify({ ...JSON.parse(car), method: 'buynow', buy_now_price: 25000 })]);
  ok('bulk parts: Buy Now only is for parts alone', r.error?.includes('stock_row'), r.error);

  // a stock level: once some have sold, only how many are left changes
  r = await as('PY', `select buy_now(${P1.id}, 2, 'pickup', null) x`); ok('bulk parts: a buyer buys two', !r.error, r.error);
  r = await as('service', `select stock_quantity(${IM}, '${U.PK}', ${P1.id}, 7) x`); q = await c.query(`select quantity, quantity_sold from lots where id = ${P1.id}`);
  ok('bulk parts: the file\'s quantity is how many are left (2 sold, 7 left)', r.rows?.[0]?.x?.changed === true && q.rows[0].quantity === 9 && q.rows[0].quantity_sold === 2, JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('service', `select stock_quantity(${IM}, '${U.PK}', ${P1.id}, 7) x`); ok('bulk parts: the same number changes nothing', r.rows?.[0]?.x?.changed === false, JSON.stringify(r.rows));
  r = await as('service', `select stock_quantity(${IM}, '${U.PK}', ${P1.id}, 0) x`); ok('bulk parts: at least one is left (0 takes it down instead)', r.error?.includes('buy_now_quantity'), r.error);
  r = await as('service', `select stock_quantity(${IM}, '${U.PK}', ${P1.id}, 999) x`); ok('bulk parts: 1,000 at most, with those sold', r.error?.includes('buy_now_quantity'), r.error);
  r = await as('service', `select stock_quantity(${IM}, '${U.DS}', ${P1.id}, 3) x`); ok('bulk parts: only the business\'s own listing', r.error?.includes('stock_gone'), r.error);
  r = await as('PK', `select stock_quantity(${IM}, '${U.PK}', ${P1.id}, 3) x`); ok('bulk parts: the server\'s alone', !!r.error, r.error);

  // out of stock: taken down, said so, and listed again when it's back
  r = await as('service', `select stock_down(${IM}, '${U.PK}', ${P1.id}, false, 'stock') d`);
  q = await c.query(`select l.status, l.stock_ended is not null e, p.withdrawn_reason w from lots l join lot_private p on p.lot_id = l.id where l.id = ${P1.id}`);
  ok('bulk parts: a quantity of 0 takes its listing down as out of stock', r.rows?.[0]?.d?.ok === true && q.rows[0].status === 'cancelled' && q.rows[0].e === true
    && q.rows[0].w === 'Out of stock', JSON.stringify([r.rows || r.error, q.rows]));
  r = await as('service', `select partner_stock_doc(l, '${U.PK}') d from lots l where l.id = ${P1.id}`); const D = r.rows?.[0]?.d || {};
  ok('bulk parts: the software sees why, and the part as Buy Now only with what\'s left and sold', D.status === 'ended' && D.ended_by === 'stock' && D.how === 'buy_now'
    && Number(D.price) === 35 && D.quantity === 7 && D.sold_count === 2 && D.condition === 'used', JSON.stringify(D));
  r = await as('service', `select stock_ended('${U.PK}', 30) e`); ok('bulk parts: one out of stock isn\'t held back', !(r.rows?.[0]?.e || {}).p1, JSON.stringify(r.rows));
  r = await as('service', `select stock_add(${IM}, '${U.PK}', 'P1', $1::jsonb, '{}') a`, [part({ qty: 3 })]);
  ok('bulk parts: back in stock, listed again', r.rows?.[0]?.a?.state === 'live' && r.rows[0].a.id !== P1.id, JSON.stringify(r.rows || r.error));
  r = await as('service', `select stock_down(${IM}, '${U.PK}', ${P1.id}, false) d`); ok('bulk parts: one already down is left as it is', r.rows?.[0]?.d?.ok === false, JSON.stringify(r.rows));

  // a note (only how many are left changed) isn't a row left out
  await as('service', `select stock_import_step(${IM}, 4, '{"added": 3}'::jsonb, '[{"n": 2, "ref": "P1", "why": "Only how many are left changed.", "note": true}, {"n": 3, "ref": "C1", "why": "Waiting"}]'::jsonb, true)`);
  r = await as('service', `select stock_imports_recent('${U.PK}') x`);
  ok('bulk parts: the latest files count the rows left out, never a note', r.rows?.[0]?.x?.[0]?.problems === 1, JSON.stringify(r.rows));
}

// ---------- shipping templates, combined shipping and the success fee on shipping (migration 92): Trade Me's Shipping Templates ----------
{
  Object.assign(U, { TS: 'cece5555-0000-4000-8000-0000000000ce', TP: 'cfcf6666-0000-4000-8000-0000000000cf', TB: 'd0d07777-0000-4000-8000-0000000000d0',
    TX: 'd1d18888-0000-4000-8000-0000000000d1' });
  await c.query(`insert into auth.users (id, email) values ('${U.TS}', 'tia@x.example'), ('${U.TP}', 'pat@x.example'), ('${U.TB}', 'bea@x.example'), ('${U.TX}', 'xan@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  for (const [k, first, mobile] of [['TS', 'Tia', '0491570096'], ['TP', 'Pat', '0491570097'], ['TB', 'Bea', '0491570098'], ['TX', 'Xan', '0491570099']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Template', mobile = $3, mobile_verified = true, authenticated_at = now(),
      terms_version = $4 where id = $1`, [U[k], first, mobile, TERMS]);
  }
  // Tia sells as a business (a business membership: migration 87), Pat as a person
  await c.query(`update profiles set company_name = 'Tia Parts Pty Ltd', abn = '53004085616' where id = $1`, [U.TS]);
  let q = await c.query(`select membership from profiles where id = $1`, [U.TS]); ok('templates: Tia is a business member', q.rows[0]?.membership === 'business', JSON.stringify(q.rows));
  for (const k of ['TS', 'TP', 'TX']) { const t0 = await as(k, `select topup_start(100, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_tpl_${k}')`); }
  const COSTS = [{ label: 'Courier Australia-wide', cost: 15 }, { label: 'Brisbane metro', cost: 8 }];
  // shipping as the database keeps it (its keys in its own order)
  const SH = (a) => JSON.stringify((a || []).map((x) => [x.label, Number(x.cost)]));
  const N = async (n) => (await c.query(`select ${Array.from({ length: n }, (_, i) => `nextval('lot_number_seq')::bigint x${i}`).join(', ')}`)).rows[0];
  const draft = async (id, seller, o = {}) => {
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, method, seller_id,
        buy_now_price, quantity, condition, run_days, end_hour, pickup, shipping, ship_arrange, ship_free, ship_per)
      values ($1, 'draft', $2, 'car-parts', null, 'part', 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', $3, $4, $5, $6, $7, 'used', 7, 19, 'allowed', $8::jsonb, false, false, 'item')`,
      [id, o.title || 'Bosch alternator 12V 90A', o.start ?? o.price ?? 100, o.method || 'buynow', U[seller], o.method === 'auction' ? null : o.price ?? 100, o.qty ?? 5,
        JSON.stringify(o.shipping ?? [{ label: 'Own courier', cost: 20 }])]);
    await c.query(`insert into lot_private (lot_id, seller_address) values ($1, 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009')`, [id]);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Tia Template', '{}', '{}')`, [id, U[seller]]);
  };
  const publish = async (id, seller) => {
    await as(seller, `select pay_listing_from_balance(${id}, '{"package":"basic"}')`);
    return as('service', `update lots set status = 'live' where id = ${id} returning status`);
  };
  const save = (who, t) => as(who, `select shipping_template_save($1::jsonb) s`, [JSON.stringify(t)]);
  const ADDR = { name: 'Bea Template', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' };

  // a template: its name, its pick-up and shipping as List an item takes them, and combined shipping beside the costs
  let r = await save('TS', { name: '  Courier   parcel ', pickup: 'allowed', shipping: COSTS, ship_per: 'item', combine: 2 });
  const T1 = Number(r.rows?.[0]?.s?.id);
  ok('templates: saved, its name tidied, with how many listings are on it', !!T1 && r.rows[0].s.templates?.length === 1 && r.rows[0].s.templates[0].name === 'Courier parcel'
    && r.rows[0].s.templates[0].listings === 0 && Number(r.rows[0].s.templates[0].combine) === 2 && SH(r.rows[0].s.templates[0].shipping) === SH(COSTS), JSON.stringify(r.rows || r.error));
  for (const [what, t, words] of [
    ['a name of letters, numbers and spaces (Trade Me: no special characters)', { name: 'Courier & parcel', shipping: COSTS }, 'ship_template:give it a name of 2 to 40 letters, numbers and spaces'],
    ['a name at least 2 long', { name: 'C', shipping: COSTS }, 'ship_template:give it a name of 2 to 40'],
    ['each name once', { name: 'COURIER PARCEL', shipping: COSTS }, 'ship_template:you already have a template called that'],
    ['ten shipping costs at most', { name: 'Zones', shipping: Array.from({ length: 11 }, (_, i) => ({ label: 'Zone ' + i, cost: 10 })) }, 'ship_template:offer up to 10 shipping options'],
    ['each cost with words and a price', { name: 'Zones', shipping: [{ label: 'x', cost: 10 }] }, 'ship_template:each shipping option needs a description'],
    ['a price in cents', { name: 'Zones', shipping: [{ label: 'Zone 1', cost: 10.005 }] }, 'ship_template:each shipping option needs a description'],
    ['free shipping is one way on its own', { name: 'Free', ship_free: true, shipping: COSTS }, "ship_template:choose one: free shipping, your shipping costs, or shipping you'll arrange later"],
    ['no pick-ups needs shipping', { name: 'Nothing', pickup: 'none' }, 'ship_template:with no pick-ups, offer shipping'],
    ['combined shipping beside shipping costs', { name: 'Free', ship_free: true, combine: 0 }, 'ship_template:combined shipping goes with your shipping costs: add one first'],
    ['combined shipping from $0 to $1,000', { name: 'Zones', shipping: COSTS, combine: 1000.5 }, 'ship_template:enter the combined shipping cost, from $0 to $1,000'],
    ['combined shipping as a number', { name: 'Zones', shipping: COSTS, combine: '2' }, 'ship_template:enter the combined shipping cost'],
  ]) {
    r = await save('TS', t); ok(`templates: ${what}`, !!r.error && r.error.includes(words), r.error);
  }
  r = await save('TS', { name: 'Pick up only', pickup: 'must', shipping: COSTS, ship_free: true, ship_arrange: true });
  q = await c.query(`select pickup, ship_free, ship_arrange, shipping, combine from shipping_templates where id = $1`, [r.rows?.[0]?.s?.id ?? 0]);
  ok('templates: a buyer who must pick it up has no shipping', q.rows[0]?.pickup === 'must' && !q.rows[0].ship_free && !q.rows[0].ship_arrange && q.rows[0].shipping.length === 0
    && q.rows[0].combine === null, JSON.stringify([r.error, q.rows]));
  const T2 = Number(r.rows?.[0]?.s?.id);
  r = await save('TS', { name: 'Free shipping', ship_free: true }); const T3 = Number(r.rows?.[0]?.s?.id);
  ok('templates: free shipping, on its own', !!T3, r.error);
  await c.query(`insert into shipping_templates (seller_id, name) select $1, 'Spare ' || g from generate_series(1, 17) g`, [U.TS]);
  r = await save('TS', { name: 'One too many', shipping: COSTS }); ok('templates: 20 at most', !!r.error && r.error.includes('ship_template:you can have up to 20 shipping templates'), r.error);
  r = await save('TS', { id: T1, name: 'Courier parcel', shipping: COSTS, combine: 2 }); ok('templates: changing one isn\'t adding one', !r.error, r.error);
  await c.query(`delete from shipping_templates where seller_id = $1 and name like 'Spare %'`, [U.TS]);
  r = await save('TX', { id: T1, name: 'Mine now', shipping: COSTS }); ok('templates: never another seller\'s', !!r.error && r.error.includes("ship_template:we couldn't find that template"), r.error);
  r = await as('TX', `select my_shipping_templates(true) m`); ok('templates: each seller sees their own', r.rows?.[0]?.m?.templates?.length === 0 && r.rows[0].m.max === 20, JSON.stringify(r.rows));
  r = await as('anon', `select my_shipping_templates()`); ok('templates: not signed out', !!r.error && r.error.includes('permission denied'), r.error);
  r = await as('TS', `select * from shipping_templates`); ok('templates: read only through the functions', (r.rows || []).length === 0, JSON.stringify(r.rows || r.error));

  // a listing on it takes its pick-up and shipping, and its combined shipping; one changed by hand comes off it
  const ids = await N(9); const [D1, D2, L1, L2, L3, L4, L5, P1, X1] = Object.values(ids).map(Number);
  for (const [id, who, o] of [[D1, 'TS', {}], [D2, 'TS', {}], [L1, 'TS', {}], [L2, 'TS', {}], [L3, 'TS', {}], [L4, 'TS', { price: 100, qty: 5 }],
    [L5, 'TS', { title: 'Narva spotlights, pair', price: 80, qty: 1 }], [P1, 'TP', { title: 'Pat\'s alternator', price: 100, qty: 3 }], [X1, 'TX', {}]]) await draft(id, who, o);
  r = await as('service', `select shipping_template_link('${U.TS}', ${D1}, ${T1}) a`);
  q = await c.query(`select ship_template, ship_combine::numeric c, pickup, shipping, ship_free, ship_arrange, ship_per from lots where id = ${D1}`);
  ok('templates: a listing put on it takes its shipping and its combined shipping', r.rows?.[0]?.a === true && Number(q.rows[0].ship_template) === T1 && Number(q.rows[0].c) === 2
    && SH(q.rows[0].shipping) === SH(COSTS) && q.rows[0].pickup === 'allowed', JSON.stringify([r.error, q.rows]));
  r = await as('service', `select shipping_template_link('${U.TX}', ${X1}, ${T1}) a`); ok('templates: never on another seller\'s listing', r.rows?.[0]?.a === false, JSON.stringify(r.rows));
  r = await as('service', `select shipping_template_link('${U.TS}', ${X1}, ${T1}) a`); ok('templates: nor another seller\'s listing on yours', r.rows?.[0]?.a === false, JSON.stringify(r.rows));
  r = await as('service', `select lot_delivery_choices(l) c from lots l where id = ${D1}`);
  ok('templates: combined shipping after the shipping costs, each item\'s like them', JSON.stringify((r.rows?.[0]?.c || []).map((x) => [x.key, x.cost, x.per ?? null])) === JSON.stringify([
    ['pickup', 0, null], ['ship:0', 15, 'item'], ['ship:1', 8, 'item'], ['combine', 2, 'item']]) && r.rows[0].c[3].label === "Combine with another item you've bought from this seller", JSON.stringify(r.rows));
  await c.query(`update lots set shipping = '[{"label":"Own courier","cost":20}]' where id = ${D1}`);
  q = await c.query(`select ship_template, ship_combine from lots where id = ${D1}`);
  ok('templates: its own shipping, changed, takes it off (and its combined shipping)', q.rows[0].ship_template === null && q.rows[0].ship_combine === null, JSON.stringify(q.rows));
  await c.query(`update lots set ship_combine = 5 where id = ${D1}`);
  q = await c.query(`select ship_combine from lots where id = ${D1}`); ok('templates: combined shipping comes with a template', q.rows[0].ship_combine !== null, JSON.stringify(q.rows));
  await c.query(`update lots set title = 'Bosch alternator, 12V' where id = ${D1}`); q = await c.query(`select ship_combine::numeric c from lots where id = ${D1}`);
  ok('templates: anything else changed keeps it', Number(q.rows[0].c) === 5, JSON.stringify(q.rows));
  await c.query(`update lots set shipping = '[{"label":"Own courier","cost":22}]', ship_combine = 5 where id = ${D1}`); q = await c.query(`select ship_combine from lots where id = ${D1}`);
  ok('templates: off a template, shipping changed drops combined shipping', q.rows[0].ship_combine === null, JSON.stringify(q.rows));

  // bulk: put on many at once; those with a bid or a sale keep their own
  for (const id of [L1, L2, L3, L4, L5]) await publish(id, 'TS');
  await as('service', `select shipping_template_link('${U.TS}', ${L2}, ${T1})`);
  r = await as('TB', `select buy_now(${L2}, 1, 'pickup', null) x`); ok('templates: a buyer buys one (it has a sale now)', !r.error, r.error);
  r = await as('TS', `select shipping_template_apply(${T1}, array[${D2}, ${L1}, ${L3}, ${L4}, ${L5}, ${X1}, ${D2}]::bigint[]) a`); const A = r.rows?.[0]?.a || {};
  ok('templates: put on the seller\'s listings that can still change, never another\'s', A.applied === 5 && A.kept === 1 && A.templates?.find((t) => t.id === T1)?.listings === 6, JSON.stringify(r.rows || r.error));
  r = await as('TS', `select shipping_template_apply(${T1}, array[]::bigint[]) a`); ok('templates: choose the listings', !!r.error && r.error.includes('ship_template:choose the listings to use it on'), r.error);
  r = await as('TX', `select shipping_template_apply(${T1}, array[${X1}]::bigint[]) a`); ok('templates: only the seller\'s own template', !!r.error && r.error.includes("we couldn't find that template"), r.error);
  r = await as('TS', `select my_shipping_templates(true) m`); const M = r.rows?.[0]?.m || {};
  ok('templates: the page: templates and the listings each could go on', M.templates?.length === 3 && M.listings?.some((l) => l.id === L2 && l.can === false && Number(l.template) === T1)
    && M.listings.some((l) => l.id === D2 && l.can === true && Number(l.template) === T1) && !M.listings.some((l) => l.id === X1), JSON.stringify(M).slice(0, 600));

  // changing the template changes every listing on it that can still change; the rest keep theirs until they're relisted
  const NEW = [{ label: 'Courier Australia-wide', cost: 18 }];
  r = await save('TS', { id: T1, name: 'Courier parcel', shipping: NEW, ship_per: 'order', combine: 0 });
  ok('templates: changed: 5 listings change, 1 with a sale keeps its own', r.rows?.[0]?.s?.changed === 5 && r.rows[0].s.kept === 1, JSON.stringify(r.rows || r.error));
  q = await c.query(`select id, shipping, ship_per, ship_combine::numeric c, ship_template from lots where id in (${D2}, ${L1}, ${L2}) order by id`);
  const byId = Object.fromEntries(q.rows.map((x) => [Number(x.id), x]));
  ok('templates: a draft and a live listing with no sale take it', SH(byId[D2].shipping) === SH(NEW) && byId[L1].ship_per === 'order' && Number(byId[L1].c) === 0
    && Number(byId[L1].ship_template) === T1, JSON.stringify(q.rows));
  ok('templates: one with a sale keeps what its buyers saw, still on it', SH(byId[L2].shipping) === SH(COSTS) && Number(byId[L2].c) === 2
    && Number(byId[L2].ship_template) === T1, JSON.stringify(byId[L2]));
  await c.query(`update lots set status = 'cancelled' where id = ${L2}`);
  r = await as('service', `select relist_core(${L2}) n`); q = await c.query(`select shipping, ship_per, ship_combine::numeric c, ship_template from lots where id = $1`, [r.rows?.[0]?.n ?? 0]);
  ok('templates: relisted, it takes the template as it is now', SH(q.rows[0]?.shipping) === SH(NEW) && q.rows[0].ship_per === 'order' && Number(q.rows[0].c) === 0
    && Number(q.rows[0].ship_template) === T1, JSON.stringify([r.error, q.rows]));
  r = await save('TS', { id: T1, name: 'Courier parcel', shipping: NEW, ship_per: 'order', combine: 0 }); ok('templates: saved the same, nothing changes', r.rows?.[0]?.s?.changed === 0, JSON.stringify(r.rows));

  // combined shipping: only with another purchase from the seller that's on its way and not paid for yet, to its address
  r = await as('TB', `select my_lot_state(${L5}) s`); ok('combined: nothing to combine with yet', r.rows?.[0]?.s?.combine === null, JSON.stringify(r.rows));
  r = await as('TB', `select buy_now(${L5}, 1, 'combine', null)`);
  ok('combined: refused with nothing to send it with', !!r.error && r.error.includes("delivery_pick:combined shipping is only for an item sent with another you've bought from this seller and haven't paid for yet"), r.error);
  r = await as('TB', `select buy_now(${L4}, 2, 'ship:0', $1::jsonb) x`, [JSON.stringify(ADDR)]); const IA = r.rows?.[0]?.x;
  q = await c.query(`select ref, shipping::numeric s from invoices where id = $1`, [IA ?? '00000000-0000-0000-0000-000000000000']); const REF = q.rows[0]?.ref;
  ok('combined: two bought with courier, $18 for the order', Number(q.rows[0]?.s) === 18, JSON.stringify([r.error, q.rows]));
  r = await as('TB', `select my_lot_state(${L5}) s`); const CW = r.rows?.[0]?.s?.combine || {};
  ok('combined: the purchase it would go with, and where', CW.invoice === IA && CW.ref === REF && CW.title === 'Bosch alternator 12V 90A' && CW.ship_to?.postcode === '4064', JSON.stringify(r.rows));
  r = await as('TX', `select my_lot_state(${L5}) s`); ok('combined: never another member\'s', r.rows?.[0]?.s?.combine === null, JSON.stringify(r.rows));
  r = await as('TB', `select buy_now(${L5}, 1, 'combine', null) x`); const IB = r.rows?.[0]?.x;
  q = await c.query(`select delivery, shipping::numeric s, ship_to, price::numeric p from invoices where id = $1`, [IB ?? '00000000-0000-0000-0000-000000000000']);
  ok('combined: chosen: $0, with that purchase, to its address', q.rows[0]?.delivery?.kind === 'combine' && q.rows[0].delivery.with === REF && Number(q.rows[0].s) === 0
    && q.rows[0].ship_to?.line1 === '12 Example St' && Number(q.rows[0].p) === 80, JSON.stringify([r.error, q.rows]));
  q = await c.query(`select body from notifications where user_id = $1 and title = 'Sold: your Narva spotlights, pair for $80'`, [U.TS]);
  ok('combined: the seller hears to send it with the other', q.rows[0]?.body?.includes(`They chose combined shipping: send it with their other purchase from you (${REF}). Their address is in your seller dashboard.`), JSON.stringify(q.rows));
  r = await as('TS', `select sale_contacts('${IB}') c`); ok('combined: the seller sees where to send it', r.rows?.[0]?.c?.ship_to?.postcode === '4064' && Number(r.rows[0].c.total) === 80, JSON.stringify(r.rows?.[0]?.c).slice(0, 300));
  await c.query(`update invoices set status = 'deposit_paid' where id in ($1, $2)`, [IA, IB]);
  r = await as('TS', `select seller_confirm_paid('${IB}')`);
  q = await c.query(`select body from notifications where user_id = $1 and link = $2 and title like 'Paid:%'`, [U.TB, `/account/invoices/${IB}`]);
  const WKC = (await c.query(`select to_char(ship_sent_by(now(), ship_week_days(), null, state), 'FMDay FMDD FMMonth') d from lots l join invoices i on i.lot_id = l.id where i.id = $1`, [IB])).rows[0]?.d;
  ok('combined: paid: it comes with the other', q.rows[0]?.body === `The seller has confirmed your payment of $80. They send it with your other purchase, to the address you gave, by ${WKC}.`, JSON.stringify([q.rows, WKC]));
  r = await as('TS', `select seller_confirm_paid('${IA}')`);
  r = await as('TB', `select my_lot_state(${L4}) s`); ok('combined: once the other\'s paid (and so sent), there\'s nothing to combine with', r.rows?.[0]?.s?.combine === null, JSON.stringify(r.rows));

  // an auction's winner chooses combined shipping on their purchase page, never with the same purchase
  const [AU] = Object.values(await N(1)).map(Number);
  await draft(AU, 'TS', { title: 'Roof racks, pair', method: 'auction', start: 50, qty: 1 }); await publish(AU, 'TS');
  await as('service', `select shipping_template_link('${U.TS}', ${AU}, ${T1})`);
  await as('TB', `select place_bid(${AU}, 90)`);
  await c.query(`update lots set ends_at = now() - interval '1 minute' where id = ${AU}`); await as('service', `select close_due_lots()`);
  q = await c.query(`select id from invoices where lot_id = ${AU}`); const IC = q.rows[0]?.id || '00000000-0000-0000-0000-000000000000';
  r = await as('TB', `select sale_contacts('${IC}') c`); ok('combined: the winner is offered it only with something to send it with', r.rows?.[0]?.c?.combine === null && r.rows[0].c.choices?.some((x) => x.key === 'combine'), JSON.stringify(r.rows?.[0]?.c).slice(0, 400));
  r = await as('TB', `select purchase_delivery('${IC}', 'combine', null)`); ok('combined: refused with nothing to send it with', !!r.error && r.error.includes('delivery_pick:combined shipping is only for'), r.error);
  r = await as('TB', `select buy_now(${L4}, 1, 'ship:0', $1::jsonb) x`, [JSON.stringify(ADDR)]); const ID = r.rows?.[0]?.x;
  r = await as('TB', `select purchase_delivery('${IC}', 'combine', null) c`);
  ok('combined: chosen once there is', r.rows?.[0]?.c?.delivery?.kind === 'combine' && r.rows[0].c.delivery.with && Number(r.rows[0].c.total) === 50, JSON.stringify([r.error, r.rows?.[0]?.c]).slice(0, 400));
  q = await c.query(`select body from notifications where user_id = $1 and title = 'How your buyer''s getting the Roof racks, pair'`, [U.TS]);
  ok('combined: the seller hears how', q.rows[0]?.body?.startsWith('They chose combined shipping: send it with their other purchase from you (TB-'), JSON.stringify(q.rows));

  // the success fee: a business's on the price and the shipping it chose (Trade Me's in-trade sellers); a person's on the price
  const fee = async (inv) => (await c.query(`select amount::numeric a from balance_entries where invoice_id = $1 and kind = 'success_fee'`, [inv])).rows.map((x) => Number(x.a));
  ok('fee: on the price and the shipping for a business: 9.9% of $218 (two at $100, $18 courier)', JSON.stringify(await fee(IA)) === JSON.stringify([-21.58]), JSON.stringify(await fee(IA)));
  q = await c.query(`select body from notifications where user_id = $1 and title = 'Success fee: Bosch alternator 12V 90A' and body like 'Your 2 × %'`, [U.TS]);
  ok('fee: the seller is told what it\'s on', q.rows[0]?.body === 'Your 2 × Bosch alternator 12V 90A sold for $200.00, plus $18.00 shipping. The success fee of $21.58 (on the price and the shipping) '
    + 'has come off your Tyrebiter balance. If the sale falls through, tell us and it comes back.', JSON.stringify(q.rows));
  ok('fee: combined shipping of $0 adds nothing', JSON.stringify(await fee(IB)) === JSON.stringify([-7.92]), JSON.stringify(await fee(IB)));
  ok('fee: a pick-up, on the price', JSON.stringify(await fee((await c.query(`select id from invoices where lot_id = ${L2} limit 1`)).rows[0]?.id)) === JSON.stringify([-9.9]), 'L2');
  // a business's fee waits for how the buyer's getting it, then is on what they chose
  r = await as('TB', `select buy_now(${L4}, 1) x`); const IE = r.rows?.[0]?.x;
  ok('fee: a business\'s waits while the buyer\'s still to choose', (await fee(IE)).length === 0, JSON.stringify(await fee(IE)));
  r = await as('TB', `select purchase_delivery('${IE}', 'ship:0', $1::jsonb)`, [JSON.stringify(ADDR)]);
  ok('fee: chosen: on the price and the shipping (9.9% of $118)', JSON.stringify(await fee(IE)) === JSON.stringify([-11.68]), JSON.stringify([r.error, await fee(IE)]));
  r = await as('TB', `select buy_now(${L4}, 1) x`); const IF = r.rows?.[0]?.x;
  await c.query(`update invoices set status = 'deposit_paid' where id = $1`, [IF]); await as('TS', `select seller_confirm_paid('${IF}')`);
  ok('fee: paid before they chose: on the price', JSON.stringify(await fee(IF)) === JSON.stringify([-9.9]), JSON.stringify(await fee(IF)));
  r = await as('TB', `select buy_now(${L1}, 1) x`); const IG = r.rows?.[0]?.x;
  await c.query(`update invoices set created_at = now() - interval '8 days' where id = $1`, [IG]);
  r = await as('service', `select parts_success_due() n`);
  ok('fee: a week on with no choice, the clock takes it on the price', r.rows?.[0]?.n >= 1 && JSON.stringify(await fee(IG)) === JSON.stringify([-9.9]), JSON.stringify([r.rows || r.error, await fee(IG)]));
  r = await as('service', `select parts_success_due() n`); ok('fee: once', JSON.stringify(await fee(IG)) === JSON.stringify([-9.9]), JSON.stringify(r.rows));
  r = await as('TB', `select buy_now(${L1}, 1) x`); const IH = r.rows?.[0]?.x;
  await c.query(`update invoices set status = 'cancelled' where id = $1`, [IH]);
  r = await as('TB', `select buy_now(${L1}, 1) x`); const II = r.rows?.[0]?.x;
  await as('TB', `select purchase_delivery('${II}', 'ship:0', $1::jsonb)`, [JSON.stringify(ADDR)]);
  await c.query(`update invoices set status = 'cancelled' where id = $1`, [II]);
  q = await c.query(`select kind, amount::numeric a from balance_entries where invoice_id = $1 order by id`, [II]);
  ok('fee: cancelled before it was taken: none; after: given back whole, once', (await fee(IH)).length === 0
    && JSON.stringify(q.rows.map((x) => [x.kind, Number(x.a)])) === JSON.stringify([['success_fee', -11.68], ['refund', 11.68]]), JSON.stringify(q.rows));
  // a person's fee is on the price, whatever the shipping, straight away
  await publish(P1, 'TP');
  r = await as('TB', `select buy_now(${P1}, 1, 'ship:0', $1::jsonb) x`, [JSON.stringify(ADDR)]);
  ok('fee: a personal seller\'s is on the price alone (9.9% of $100), as Trade Me\'s casual sellers\' was', JSON.stringify(await fee(r.rows?.[0]?.x)) === JSON.stringify([-9.9]), JSON.stringify([r.error, await fee(r.rows?.[0]?.x)]));

  // deleting a template leaves its listings' shipping as it is, off it
  r = await as('TX', `select shipping_template_delete(${T1})`); ok('templates: only the seller deletes theirs', !!r.error && r.error.includes("we couldn't find that template"), r.error);
  r = await as('TS', `select shipping_template_delete(${T1}) d`);
  q = await c.query(`select ship_template, shipping, ship_combine::numeric c from lots where id = ${L1}`);
  ok('templates: deleted: its listings keep their shipping and combined shipping, off it', r.rows?.[0]?.d?.listings === 4 && q.rows[0].ship_template === null
    && SH(q.rows[0].shipping) === SH(NEW) && Number(q.rows[0].c) === 0, JSON.stringify([r.rows || r.error, q.rows]));
  for (const fn of ['shipping_templates_of(uuid)', 'shipping_template_link(uuid, bigint, bigint)', 'ship_combine_with(uuid, uuid, uuid)', 'parts_success_charge(uuid)', 'parts_success_due(int)']) {
    r = await as('service', `select has_function_privilege('authenticated', 'public.${fn}', 'execute') a`); ok(`templates: ${fn.split('(')[0]} is the server's own`, r.rows?.[0]?.a === false, JSON.stringify(r.rows));
  }
  void T2;
}

// ---------- delivery times, sending it and the Free shipping filter (migration 93): Trade Me's handling time, order cut-off and delivery times ----------
{
  Object.assign(U, { DS: 'd2d2aaaa-0000-4000-8000-0000000000d2', DB: 'd3d3bbbb-0000-4000-8000-0000000000d3', DX: 'd4d4cccc-0000-4000-8000-0000000000d4' });
  await c.query(`insert into auth.users (id, email) values ('${U.DS}', 'dee@x.example'), ('${U.DB}', 'dan@x.example'), ('${U.DX}', 'dot@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  for (const [k, first, mobile] of [['DS', 'Dee', '0491570101'], ['DB', 'Dan', '0491570102'], ['DX', 'Dot', '0491570103']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Delivery', mobile = $3, mobile_verified = true, authenticated_at = now(),
      terms_version = $4 where id = $1`, [U[k], first, mobile, TERMS]);
  }
  await c.query(`update profiles set company_name = 'Dee Parts Pty Ltd', abn = '53004085616' where id = $1`, [U.DS]);
  for (const k of ['DS', 'DX']) { const t0 = await as(k, `select topup_start(100, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_dt_${k}')`); }

  // business days on the seller's clock: weekends and the national and their state's public holidays don't count
  const day = async (sql) => (await c.query(`select to_char(${sql}, 'YYYY-MM-DD') d`)).rows[0]?.d;
  for (const [what, sql, want] of [
    ['paid on a business day before the cut-off: that day, plus 2', `ship_sent_by('2026-12-21 10:00+10', 2, '14:00', 'QLD')`, '2026-12-23'],
    ['paid after the cut-off: from the next business day', `ship_sent_by('2026-12-21 15:00+10', 2, '14:00', 'QLD')`, '2026-12-24'],
    ['Christmas, a weekend and Boxing Day (observed) skipped', `ship_sent_by('2026-12-23 15:00+10', 1, '14:00', 'QLD')`, '2026-12-29'],
    ['paid on a Saturday, sent the same business day: the next one', `ship_sent_by('2026-12-26 09:00+10', 0, '14:00', 'QLD')`, '2026-12-29'],
    ['on the seller\'s own clock: 2 pm in Perth is past a 2 pm cut-off', `ship_sent_by('2026-12-21 14:00+08', 0, '14:00', 'WA')`, '2026-12-22'],
    ['no cut-off: any time on a business day counts', `ship_sent_by('2026-12-21 23:00+10', 0, null, 'QLD')`, '2026-12-21'],
    ['delivery days from it, New Year\'s Day skipped', `ship_add_days('2026-12-23', 5, 'QLD')`, '2027-01-04'],
  ]) {
    const got = await day(sql); ok(`delivery times: ${what}`, got === want, got);
  }
  let q = await c.query(`select ship_sent_by(now(), null, '14:00', 'QLD') s, ship_time_days('2-5') a, ship_time_days('1') b, ship_time_days('2-9') x`);
  ok('delivery times: no handling time, no day; the delivery times a seller chooses', q.rows[0].s === null && q.rows[0].a.join() === '2,5' && q.rows[0].b.join() === '1,1'
    && q.rows[0].x === null, JSON.stringify(q.rows));

  // (each with where it delivers to: a template with delivery times names one for every option, migration 94)
  const COSTS = [{ label: 'Courier Australia-wide', cost: 15, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }];
  const TIMES = { handling: 2, cutoff: '14:00', times: ['2-5', '1-2'] };
  const save = (who, t) => as(who, `select shipping_template_save($1::jsonb) s`, [JSON.stringify(t)]);
  let r = await save('DS', { name: 'Courier with times', shipping: COSTS, ...TIMES });
  const T1 = Number(r.rows?.[0]?.s?.id); const TT = r.rows?.[0]?.s?.templates?.find((t) => Number(t.id) === T1) || {};
  ok('delivery times: a template keeps its handling time, cut-off and each option\'s delivery time', !!T1 && TT.handling === 2 && TT.cutoff === '14:00'
    && JSON.stringify(TT.times) === '["2-5","1-2"]', JSON.stringify(r.rows || r.error));
  for (const [what, t, words] of [
    ['a handling time from 0 to 10 business days', { shipping: COSTS, ...TIMES, handling: 11 }, 'ship_template:choose how many business days you take to send it, from 0 to 10'],
    ['a handling time as a number', { shipping: COSTS, ...TIMES, handling: '2' }, 'ship_template:choose how many business days'],
    ['all together: a cut-off alone isn\'t enough', { shipping: COSTS, cutoff: '14:00' }, 'ship_template:choose how many business days'],
    ['a cut-off time', { shipping: COSTS, ...TIMES, cutoff: '24:00' }, 'ship_template:choose your order cut-off time'],
    ['a delivery time for each option', { shipping: COSTS, ...TIMES, times: ['2-5'] }, 'ship_template:choose how long delivery takes for each shipping option'],
    ['one of the delivery times', { shipping: COSTS, ...TIMES, times: ['2-5', '2-9'] }, 'ship_template:choose how long delivery takes'],
    ['free shipping\'s one delivery time', { ship_free: true, ...TIMES }, 'ship_template:choose how long delivery takes'],
  ]) {
    r = await save('DS', { name: 'Refused', ...t }); ok(`delivery times: ${what}`, !!r.error && r.error.includes(words), r.error);
  }
  r = await save('DS', { name: 'Free and fast', ship_free: true, handling: 0, cutoff: '12:30', times: ['1-3'] }); const T2 = Number(r.rows?.[0]?.s?.id);
  ok('delivery times: free shipping with its delivery time', !!T2, r.error);
  r = await save('DS', { name: 'Pick up only', pickup: 'must', ...TIMES });
  q = await c.query(`select handling, cutoff, times from shipping_templates where id = $1`, [r.rows?.[0]?.s?.id ?? 0]);
  ok('delivery times: none for a template that doesn\'t ship', q.rows[0] && q.rows[0].handling === null && q.rows[0].times === null, JSON.stringify([r.error, q.rows]));
  r = await save('DS', { name: 'No times', shipping: COSTS }); const T3 = Number(r.rows?.[0]?.s?.id);
  ok('delivery times: a template can still say none (one made before them)', !!T3, r.error);

  const N = async (n) => (await c.query(`select ${Array.from({ length: n }, (_, i) => `nextval('lot_number_seq')::bigint x${i}`).join(', ')}`)).rows[0];
  const draft = async (id, seller, o = {}) => {
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, method, seller_id,
        buy_now_price, quantity, condition, run_days, end_hour, pickup, shipping, ship_arrange, ship_free, ship_per)
      values ($1, 'draft', $2, 'car-parts', null, 'part', 'Toyota', 'HiLux', 'QLD', 'Eagle Farm', '4009', $3, 'buynow', $4, $3, $5, 'used', 7, 19, 'allowed', $6::jsonb, false, false, 'item')`,
      [id, o.title || 'Ryco oil filter Z411', o.price ?? 40, U[seller], o.qty ?? 5, JSON.stringify(o.shipping ?? [{ label: 'Own courier', cost: 20 }])]);
    await c.query(`insert into lot_private (lot_id, seller_address) values ($1, 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009')`, [id]);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Dee Delivery', '{}', '{}')`, [id, U[seller]]);
  };
  const publish = async (id, seller) => {
    await as(seller, `select pay_listing_from_balance(${id}, '{"package":"basic"}')`);
    return as('service', `update lots set status = 'live', published_at = now() where id = ${id} returning status`);
  };
  const ids = await N(6); const [L1, L2, L3, F1, F2, X1] = Object.values(ids).map(Number);
  for (const [id, who, o] of [[L1, 'DS', {}], [L2, 'DS', {}], [L3, 'DS', {}], [F1, 'DS', { title: 'Freeshiptest wheel nuts' }],
    [F2, 'DS', { title: 'Freeshiptest wheel studs' }], [X1, 'DX', {}]]) await draft(id, who, o);

  // a listing on the template takes its delivery times; changing its shipping by hand takes them off with the template
  await as('service', `select shipping_template_link('${U.DS}', ${L1}, ${T1})`);
  q = await c.query(`select ship_handling h, ship_cutoff c, ship_times t from lots where id = ${L1}`);
  ok('delivery times: a listing on the template takes them', q.rows[0].h === 2 && q.rows[0].c === '14:00' && JSON.stringify(q.rows[0].t) === '["2-5","1-2"]', JSON.stringify(q.rows));
  r = await save('DX', { name: 'Short lived', shipping: COSTS, ...TIMES }); const TX = Number(r.rows?.[0]?.s?.id);
  await as('service', `select shipping_template_link('${U.DX}', ${X1}, ${TX})`);
  r = await as('DX', `select shipping_template_delete(${TX}) d`);
  q = await c.query(`select ship_template, ship_handling h, ship_times t from lots where id = ${X1}`);
  ok('delivery times: a template deleted leaves its listings their times, as it leaves their shipping', !r.error && q.rows[0].ship_template === null && q.rows[0].h === 2
    && JSON.stringify(q.rows[0].t) === '["2-5","1-2"]', JSON.stringify([r.error, q.rows]));
  await as('service', `select shipping_template_link('${U.DS}', ${L2}, ${T1})`);
  await c.query(`update lots set shipping = '[{"label":"Own courier","cost":22}]' where id = ${L2}`);
  q = await c.query(`select ship_template, ship_handling, ship_cutoff, ship_times from lots where id = ${L2}`);
  ok('delivery times: its own shipping, changed, takes them off with the template', q.rows[0].ship_template === null && q.rows[0].ship_handling === null
    && q.rows[0].ship_cutoff === null && q.rows[0].ship_times === null, JSON.stringify(q.rows));
  await as('service', `select shipping_template_link('${U.DS}', ${L2}, ${T1})`);
  await as('service', `select shipping_template_link('${U.DS}', ${L2}, null)`);
  q = await c.query(`select ship_template, ship_handling from lots where id = ${L2}`);
  ok('delivery times: taken off a template, they go too', q.rows[0].ship_template === null && q.rows[0].ship_handling === null, JSON.stringify(q.rows));

  // each shipped way to get it: its delivery time and the estimated delivery if it's paid now
  r = await as('service', `select lot_delivery_choices(l) c from lots l where id = ${L1}`);
  const C = r.rows?.[0]?.c || [];
  q = await c.query(`select to_char(ship_add_days(ship_sent_by(now(), 2, '14:00', 'QLD'), 2, 'QLD'), 'YYYY-MM-DD') a, to_char(ship_add_days(ship_sent_by(now(), 2, '14:00', 'QLD'), 5, 'QLD'), 'YYYY-MM-DD') b,
    to_char(ship_add_days(ship_sent_by(now(), 2, '14:00', 'QLD'), 1, 'QLD'), 'YYYY-MM-DD') c`);
  const E = q.rows[0];
  ok('delivery times: each option with its days and estimated delivery, worked out now', JSON.stringify(C.map((x) => [x.key, x.days ?? null, x.arrive ?? null])) === JSON.stringify([
    ['pickup', null, null], ['ship:0', [2, 5], [E.a, E.b]], ['ship:1', [1, 2], [E.c, E.a]]]), JSON.stringify([C, E]));
  await as('service', `select shipping_template_link('${U.DS}', ${F1}, ${T2})`);
  r = await as('service', `select lot_delivery_choices(l) c from lots l where id = ${F1}`);
  q = await c.query(`select to_char(ship_add_days(ship_sent_by(now(), 0, '12:30', 'QLD'), 3, 'QLD'), 'YYYY-MM-DD') b`);
  const FC = (r.rows?.[0]?.c || []).find((x) => x.key === 'free');
  ok('delivery times: free shipping\'s too', JSON.stringify(FC?.days) === '[1,3]' && FC?.arrive?.[1] === q.rows[0].b, JSON.stringify([r.rows, q.rows]));
  await as('service', `select shipping_template_link('${U.DS}', ${L3}, ${T3})`);
  r = await as('service', `select lot_delivery_choices(l) c from lots l where id = ${L3}`);
  ok('delivery times: none from a template without them', (r.rows?.[0]?.c || []).every((x) => !x.days && !x.arrive), JSON.stringify(r.rows));

  // a template's new handling time reaches the listings on it that can still change
  r = await save('DS', { id: T1, name: 'Courier with times', shipping: COSTS, ...TIMES, handling: 3 });
  q = await c.query(`select ship_handling from lots where id = ${L1}`);
  ok('delivery times: changing them changes the listings on it', r.rows?.[0]?.s?.changed === 1 && q.rows[0].ship_handling === 3, JSON.stringify([r.rows || r.error, q.rows]));
  await save('DS', { id: T1, name: 'Courier with times', shipping: COSTS, ...TIMES });

  // buying: the choice recorded keeps its delivery time, never a date that would go stale
  for (const id of [L1, L3, F1, F2]) await publish(id, 'DS');
  r = await as('anon', `select lot_delivery_choices(l) c from lots l where id = ${L1}`);
  ok('delivery times: worked out for a visitor who isn\'t signed in', !r.error && (r.rows?.[0]?.c || []).find((x) => x.key === 'ship:0')?.arrive?.length === 2, JSON.stringify(r.rows || r.error));
  const ADDR = { name: 'Dan Delivery', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' };
  r = await as('DB', `select buy_now(${L1}, 1, 'ship:0', $1::jsonb) x`, [JSON.stringify(ADDR)]); const I1 = r.rows?.[0]?.x;
  q = await c.query(`select delivery, send_by from invoices where id = $1`, [I1 || null]);
  ok('delivery times: the choice keeps its days, not the estimated dates', JSON.stringify(q.rows[0]?.delivery?.days) === '[2,5]' && !('arrive' in (q.rows[0]?.delivery || {}))
    && q.rows[0].send_by === null, JSON.stringify([r.error, q.rows]));
  r = await as('DB', `select buy_now(${L1}, 1, 'pickup', null) x`); const I2 = r.rows?.[0]?.x;
  r = await as('DB', `select buy_now(${L1}, 1, 'ship:1', $1::jsonb) x`, [JSON.stringify(ADDR)]); const I3 = r.rows?.[0]?.x;

  // sending it: only once it's paid, and only what's sent
  r = await as('DS', `select seller_mark_sent('${I3}', 'Australia Post', null) s`);
  ok('sending: only once the payment\'s confirmed', !!r.error && r.error.includes("ship_sent:confirm the payment's in your account first"), r.error);
  await c.query(`update invoices set status = 'deposit_paid' where id in ($1, $2)`, [I1, I2]);
  r = await as('DS', `select seller_confirm_paid('${I1}')`);
  q = await c.query(`select to_char(send_by, 'YYYY-MM-DD') d, to_char(ship_sent_by(now(), 2, '14:00', 'QLD'), 'YYYY-MM-DD') w, to_char(send_by, 'FMDay FMDD FMMonth') words
    from invoices where id = $1`, [I1]);
  const SB = q.rows[0];
  ok('sending: confirming the payment sets the day it\'s to be sent by', !r.error && SB?.d && SB.d === SB.w, JSON.stringify([r.error, q.rows]));
  q = await c.query(`select body from notifications where user_id = $1 and link = $2 and title like 'Paid:%'`, [U.DB, `/account/invoices/${I1}`]);
  ok('sending: the buyer\'s told when', q.rows[0]?.body?.endsWith(`They send it to the address you gave, by ${SB?.words}.`), JSON.stringify(q.rows));
  await as('DS', `select seller_confirm_paid('${I2}')`);
  q = await c.query(`select send_by, (select body from notifications where user_id = $2 and link = $3 and title like 'Paid:%') b from invoices where id = $1`,
    [I2, U.DB, `/account/invoices/${I2}`]);
  ok('sending: nothing to send for a pick-up', q.rows[0].send_by === null && q.rows[0].b?.endsWith('and bring your licence.'), JSON.stringify(q.rows));
  r = await as('DS', `select seller_mark_sent('${I2}', null, null) s`);
  ok('sending: not one being picked up', !!r.error && r.error.includes("ship_sent:this one's being picked up, not sent"), r.error);
  for (const [what, courier, number, words] of [
    ['a courier\'s name in words', 'Aus Post!!', null, "ship_sent:give the courier's name"],
    ['never contact details for a courier', 'call 0491570101', null, "ship_sent:give the courier's name"],
    ['a tracking number of letters and numbers', null, 'ABC 123 !!', 'ship_sent:give the tracking number'],
    ['a tracking number 40 long at most', null, 'A'.repeat(41), 'ship_sent:give the tracking number'],
  ]) {
    r = await as('DS', `select seller_mark_sent($1::uuid, $2, $3) s`, [I1, courier, number]); ok(`sending: ${what}`, !!r.error && r.error.includes(words), r.error);
  }
  r = await as('DX', `select seller_mark_sent('${I1}', null, null) s`); ok('sending: only the seller', !!r.error && r.error.includes('not_found'), r.error);
  r = await as('anon', `select seller_mark_sent('${I1}', null, null) s`); ok('sending: not signed out', !!r.error && r.error.includes('permission denied'), r.error);
  r = await as('DS', `select seller_mark_sent('${I1}', 'Australia   Post', null) s`);
  ok('sending: marked as sent, with its courier', !r.error && !!r.rows?.[0]?.s?.sent_at && r.rows[0].s.sent_courier === 'Australia Post' && r.rows[0].s.sent_number === null, JSON.stringify(r.rows || r.error));
  r = await as('DS', `select seller_mark_sent('${I1}', 'Australia Post', '33 ABC 1234') s`);
  ok('sending: the tracking number added after, without its spaces', r.rows?.[0]?.s?.sent_number === '33ABC1234', JSON.stringify(r.rows || r.error));
  r = await as('DS', `select seller_mark_sent('${I1}', 'Australia Post', '33ABC1234') s`);
  q = await c.query(`select title, body from notifications where user_id = $1 and link = $2 and (title like 'Sent:%' or title like 'Tracking%') order by created_at, title`,
    [U.DB, `/account/invoices/${I1}`]);
  ok('sending: the buyer\'s told it\'s sent, then its tracking number, once each', q.rows.length === 2 && q.rows[0].title === 'Sent: the Ryco oil filter Z411'
    && q.rows[0].body === 'The seller has sent it to the address you gave. Sent with Australia Post.'
    && q.rows[1].title === 'Tracking for the Ryco oil filter Z411' && q.rows[1].body === 'The seller has added how to track it. Tracking number: 33ABC1234 (Australia Post).', JSON.stringify(q.rows));
  r = await as('DB', `select sale_contacts('${I1}') s`); const S = r.rows?.[0]?.s || {};
  ok('sending: the buyer sees the day, that it\'s sent, and how', S.send_by === SB?.d && !!S.sent_at && S.sent_courier === 'Australia Post' && S.sent_number === '33ABC1234', JSON.stringify(S).slice(0, 400));
  q = await c.query(`select ship_tracking_line('Couriers Please', null) a, ship_tracking_line(null, 'CP123') b, ship_tracking_line(null, null) c`);
  ok('sending: the tracking line\'s words', q.rows[0].a === 'Sent with Couriers Please.' && q.rows[0].b === 'Tracking number: CP123.' && q.rows[0].c === null, JSON.stringify(q.rows));

  // searching for free shipping (Trade Me's Free shipping filter), and saved searches alert only to those
  r = await as('anon', `select id from search_lots($1::jsonb, 10, 0)`, [JSON.stringify({ q: 'freeshiptest', free: '1' })]);
  ok('free shipping: the filter finds only listings with free shipping', JSON.stringify((r.rows || []).map((x) => Number(x.id))) === JSON.stringify([F1]), JSON.stringify(r.rows || r.error));
  r = await as('anon', `select id from search_lots($1::jsonb, 10, 0)`, [JSON.stringify({ q: 'freeshiptest' })]);
  ok('free shipping: without it, both', (r.rows || []).length === 2, JSON.stringify(r.rows || r.error));
  r = await as('service', `select search_doc(l) d from lots l where id = ${F1}`); ok('free shipping: the engine\'s document says so', r.rows?.[0]?.d?.ship_free === true, JSON.stringify(r.rows));
  await c.query(`insert into saved_searches (user_id, label, query, last_notified_at) values ('${U.DX}', 'Free wheel bits', '{"q":"freeshiptest","free":"1"}', now() - interval '1 hour')`);
  await as('service', `select queue_search_alerts() n`);
  q = await c.query(`select body from notifications where user_id = $1 and kind = 'searches' and title like '%Free wheel bits%'`, [U.DX]);
  ok('free shipping: a saved search alerts only to those with it', q.rows[0]?.body?.includes('wheel nuts') && !q.rows[0].body.includes('wheel studs'), JSON.stringify(q.rows));
}

// ---------- shipping by destination (migration 94): Trade Me's "Shipping costs by destination", and a delivery address that fits ----------
{
  Object.assign(U, { ES: 'e5e5aaaa-0000-4000-8000-0000000000e5', EB: 'e6e6bbbb-0000-4000-8000-0000000000e6' });
  await c.query(`insert into auth.users (id, email) values ('${U.ES}', 'erin@x.example'), ('${U.EB}', 'eli@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  for (const [k, first, mobile] of [['ES', 'Erin', '0491570104'], ['EB', 'Eli', '0491570105']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Destination', mobile = $3, mobile_verified = true, authenticated_at = now(),
      terms_version = $4 where id = $1`, [U[k], first, mobile, TERMS]);
  }
  await c.query(`update profiles set company_name = 'Erin Spares Pty Ltd', abn = '53004085616' where id = $1`, [U.ES]);
  const t0 = await as('ES', `select topup_start(100, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_dest_es')`);

  // where an option delivers to: anywhere in Australia, or one state or territory
  let q = await c.query(`select shipping_ok('[{"label":"Courier","cost":12,"to":"QLD"},{"label":"Courier","cost":18,"to":"AU"}]') a,
    shipping_ok('[{"label":"Courier","cost":12,"to":"XX"}]') b, shipping_ok('[{"label":"Courier","cost":12,"to":4}]') c,
    shipping_ok('[{"label":"Courier","cost":12}]') d, ship_place('AU') p1, ship_place('NT') p2, ship_place('act') p3, ship_place('QLD') p4, ship_place('XX') p5`);
  const P = q.rows[0];
  ok('destinations: Australia-wide or one state or territory, and an option may say none', P.a === true && P.b === false && P.c === false && P.d === true, JSON.stringify(P));
  ok('destinations: their words', P.p1 === 'Australia-wide' && P.p2 === 'the Northern Territory' && P.p3 === 'the Australian Capital Territory' && P.p4 === 'Queensland'
    && P.p5 === null, JSON.stringify(P));

  // a template with delivery times names a destination for every option (Trade Me's "Select the shipping destination")
  const COSTS = [{ label: 'Courier', cost: 18, to: 'AU' }, { label: 'Courier', cost: 12, to: 'QLD' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }];
  const TIMES = { handling: 1, cutoff: '15:00', times: ['3-7', '1-3', '1'] };
  const save = (t) => as('ES', `select shipping_template_save($1::jsonb) s`, [JSON.stringify(t)]);
  for (const [what, t] of [
    ['one for every option, with delivery times', { shipping: [{ label: 'Courier', cost: 18 }, ...COSTS.slice(1)], ...TIMES }],
    ['a destination that\'s a state or Australia-wide', { shipping: [{ label: 'Courier', cost: 18, to: 'Sydney' }, ...COSTS.slice(1)], ...TIMES }],
  ]) {
    const r = await save({ name: 'Refused', ...t });
    ok(`destinations: ${what}`, !!r.error && r.error.includes('ship_template:choose where each shipping option delivers to'), r.error);
  }
  let r = await save({ name: 'Courier by state', shipping: COSTS, ...TIMES }); const T1 = Number(r.rows?.[0]?.s?.id);
  const TT = (r.rows?.[0]?.s?.templates || []).find((t) => Number(t.id) === T1) || {};
  ok('destinations: a template keeps each option\'s', !!T1 && JSON.stringify(TT.shipping?.map((o) => o.to)) === '["AU","QLD","QLD"]', JSON.stringify(r.rows || r.error));
  r = await save({ name: 'No times no places', shipping: [{ label: 'Courier', cost: 18 }] });
  ok('destinations: one without delivery times may still say none', !r.error, r.error);

  const ids = (await c.query(`select nextval('lot_number_seq')::bigint a, nextval('lot_number_seq')::bigint b`)).rows[0];
  const [L1, L2] = [Number(ids.a), Number(ids.b)];
  for (const id of [L1, L2]) {
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, method, seller_id,
        buy_now_price, quantity, condition, run_days, end_hour, pickup, shipping, ship_arrange, ship_free, ship_per)
      values ($1, 'draft', 'Bosch wiper blade 22in', 'car-parts', null, 'part', 'Toyota', 'Corolla', 'QLD', 'Eagle Farm', '4009', 30, 'buynow', $2, 30, 9, 'new', 7, 19,
        'allowed', '[{"label":"Own courier","cost":20}]', false, false, 'item')`, [id, U.ES]);
    await c.query(`insert into lot_private (lot_id, seller_address) values ($1, 'Unit 4, 12 Sample Street, Eagle Farm QLD 4009')`, [id]);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Erin Destination', '{}', '{}')`, [id, U.ES]);
    await as('service', `select shipping_template_link('${U.ES}', ${id}, ${T1})`);
  }
  q = await c.query(`select shipping, ship_template from lots where id = ${L1}`);
  ok('destinations: a listing on the template carries them in its shipping', JSON.stringify(q.rows[0].shipping.map((o) => o.to)) === '["AU","QLD","QLD"]'
    && Number(q.rows[0].ship_template) === T1, JSON.stringify(q.rows));

  // a form that sends the options back unchanged without them (the apps' List an item has none) keeps them, and the template
  await c.query(`update lots set shipping = '[{"label":"Courier","cost":18},{"label":"Courier","cost":12},{"label":"Brisbane metro","cost":8}]' where id = ${L1}`);
  q = await c.query(`select shipping, ship_template, ship_handling, ship_times from lots where id = ${L1}`);
  ok('destinations: sent back unchanged without them, they\'re kept, and so is its template', JSON.stringify(q.rows[0].shipping.map((o) => o.to)) === '["AU","QLD","QLD"]'
    && Number(q.rows[0].ship_template) === T1 && q.rows[0].ship_handling === 1 && JSON.stringify(q.rows[0].ship_times) === '["3-7","1-3","1"]', JSON.stringify(q.rows));
  await c.query(`update lots set shipping = '[{"label":"Courier","cost":18},{"label":"Courier","cost":14},{"label":"Brisbane metro","cost":8}]' where id = ${L2}`);
  q = await c.query(`select shipping, ship_template, ship_times from lots where id = ${L2}`);
  ok('destinations: an option that changed has none, the others keep theirs, and it\'s off its template', JSON.stringify(q.rows[0].shipping.map((o) => o.to ?? null)) === '["AU",null,"QLD"]'
    && q.rows[0].ship_template === null && q.rows[0].ship_times === null, JSON.stringify(q.rows));
  r = await as('service', `update lots set shipping = '[{"label":"Courier","cost":12,"to":"Brisbane"}]' where id = ${L2}`);
  ok('destinations: never one that isn\'t', !!r.error && r.error.includes('check constraint'), r.error);

  // the ways to get it say where they deliver to
  await as('service', `select shipping_template_link('${U.ES}', ${L2}, ${T1})`);
  for (const id of [L1, L2]) {
    await as('ES', `select pay_listing_from_balance(${id}, '{"package":"basic"}')`);
    await as('service', `update lots set status = 'live', published_at = now() where id = ${id}`);
  }
  r = await as('anon', `select lot_delivery_choices(l) c from lots l where id = ${L1}`);
  ok('destinations: each shipping option says where it delivers to', JSON.stringify((r.rows?.[0]?.c || []).map((x) => [x.key, x.to ?? null])) === JSON.stringify([
    ['pickup', null], ['ship:0', 'AU'], ['ship:1', 'QLD'], ['ship:2', 'QLD']]), JSON.stringify(r.rows || r.error));
  r = await as('anon', `select shipping from search_lots($1::jsonb, 10, 0) where id = ${L1}`, [JSON.stringify({ q: 'wiper blade' })]);
  ok('destinations: a search result carries them, for its card\'s shipping line', JSON.stringify((r.rows?.[0]?.shipping || []).map((o) => o.to)) === '["AU","QLD","QLD"]',
    JSON.stringify(r.rows || r.error));

  // buying: an option for one state goes only to an address in it; Australia-wide anywhere
  const NSW = { name: 'Eli Destination', line1: '3 Example Rd', suburb: 'Newtown', state: 'NSW', postcode: '2042' };
  const QLD = { ...NSW, line1: '7 Sample St', suburb: 'Paddington', state: 'QLD', postcode: '4064' };
  r = await as('EB', `select buy_now(${L1}, 1, 'ship:1', $1::jsonb) x`, [JSON.stringify(NSW)]);
  ok('destinations: never one for Queensland to New South Wales', !!r.error && r.error.includes('delivery_pick:that shipping option only delivers to Queensland'), r.error);
  q = await c.query(`select quantity_sold from lots where id = ${L1}`);
  ok('destinations: and nothing\'s bought', Number(q.rows[0].quantity_sold) === 0, JSON.stringify(q.rows));
  r = await as('EB', `select buy_now(${L1}, 1, 'ship:1', $1::jsonb) x`, [JSON.stringify(QLD)]); const I1 = r.rows?.[0]?.x;
  q = await c.query(`select delivery, shipping from invoices where id = $1`, [I1 || null]);
  ok('destinations: to an address in Queensland, and the choice keeps where it delivers to', !r.error && q.rows[0]?.delivery?.to === 'QLD' && Number(q.rows[0].shipping) === 12,
    JSON.stringify([r.error, q.rows]));
  r = await as('EB', `select buy_now(${L1}, 1, 'ship:0', $1::jsonb) x`, [JSON.stringify(NSW)]);
  ok('destinations: Australia-wide goes anywhere', !r.error && !!r.rows?.[0]?.x, r.error);
}

// ---------- sending it on time (migration 95): a day for every shipped sale, where it's up to, and the seller reminded ----------
{
  Object.assign(U, { SS: 'f7f7aaaa-0000-4000-8000-0000000000f7', SB: 'f8f8bbbb-0000-4000-8000-0000000000f8' });
  await c.query(`insert into auth.users (id, email) values ('${U.SS}', 'sam@x.example'), ('${U.SB}', 'sid@x.example')`);
  const TERMS = (await c.query(`select value->>'buyer_version' v from settings where key = 'terms'`)).rows[0]?.v || null;
  for (const [k, first, mobile] of [['SS', 'Sam', '0491570106'], ['SB', 'Sid', '0491570107']]) {
    await c.query(`update profiles set details_done = true, first_name = $2, last_name = 'Sender', mobile = $3, mobile_verified = true, authenticated_at = now(),
      terms_version = $4 where id = $1`, [U[k], first, mobile, TERMS]);
  }
  await c.query(`update profiles set company_name = 'Sam Spares Pty Ltd', abn = '53004085616' where id = $1`, [U.SS]);
  const t0 = await as('SS', `select topup_start(100, 'card') t`); await as('service', `select record_topup(${t0.rows?.[0]?.t?.id}, 'pi_send_ss')`);

  // a week is 5 business days; where sending it is up to is worked out on the seller's own clock
  let r; let q = await c.query(`select ship_week_days() w`);
  ok('sending on time: a week is 5 business days', q.rows[0].w === 5, JSON.stringify(q.rows));
  for (const [what, args, want] of [
    ['due before its day', `'paid', 'ship', '2026-12-23', null, 'QLD', '2026-12-22 09:00+10'`, 'due'],
    ['due today on its day', `'paid', 'ship', '2026-12-23', null, 'QLD', '2026-12-23 09:00+10'`, 'today'],
    ['late from the day after', `'paid', 'ship', '2026-12-23', null, 'QLD', '2026-12-24 00:30+10'`, 'late'],
    ['on the seller\'s clock: still its day in Perth', `'paid', 'ship', '2026-12-23', null, 'WA', '2026-12-24 01:00+10'`, 'today'],
    ['sent once it\'s marked as sent', `'paid', 'free', '2026-12-23', '2026-12-23 10:00+10', 'QLD', '2026-12-28 09:00+10'`, 'sent'],
    ['nothing before it\'s paid', `'deposit_paid', 'ship', '2026-12-23', null, 'QLD', '2026-12-22 09:00+10'`, null],
    ['nothing for a pick-up', `'paid', 'pickup', null, null, 'QLD', '2026-12-22 09:00+10'`, null],
    ['nothing without a day', `'paid', 'ship', null, null, 'QLD', '2026-12-22 09:00+10'`, null],
  ]) {
    q = await c.query(`select ship_send_state(${args}) s`);
    ok(`sending on time: ${what}`, q.rows[0].s === want, JSON.stringify(q.rows));
  }

  // two listings sold with their seller's own shipping and no handling time: one in Queensland, one in Western Australia
  const ids = (await c.query(`select nextval('lot_number_seq')::bigint a, nextval('lot_number_seq')::bigint b`)).rows[0];
  const [L1, L2] = [Number(ids.a), Number(ids.b)];
  for (const [id, title, state, suburb, postcode] of [[L1, 'Narva LED work light 9in', 'QLD', 'Eagle Farm', '4009'], [L2, 'Hella horn pair 12V', 'WA', 'Osborne Park', '6017']]) {
    await c.query(`insert into lots (id, status, title, category, kind, vehicle_type, make, model, state, suburb, postcode, start_price, method, seller_id,
        buy_now_price, quantity, condition, run_days, end_hour, pickup, shipping, ship_arrange, ship_free, ship_per)
      values ($1, 'draft', $2, 'car-parts', null, 'part', 'Toyota', 'HiLux', $3, $4, $5, 60, 'buynow', $6, 60, 9, 'new', 7, 19,
        'allowed', '[{"label":"Courier Australia-wide","cost":15}]', false, false, 'item')`, [id, title, state, suburb, postcode, U.SS]);
    await c.query(`insert into lot_private (lot_id, seller_address) values ($1, 'Unit 4, 12 Sample Street, ' || $2 || ' ' || $3 || ' ' || $4)`, [id, suburb, state, postcode]);
    await c.query(`insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures) values ($1, $2, 'test', 'Sam Sender', '{}', '{}')`, [id, U.SS]);
    await as('SS', `select pay_listing_from_balance(${id}, '{"package":"basic"}')`);
    await as('service', `update lots set status = 'live', published_at = now() where id = ${id}`);
  }
  const ADDR = { name: 'Sid Sender', line1: '7 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' };
  const buy = async (lot, qty, how) => (await as('SB', `select buy_now(${lot}, ${qty}, '${how}', $1::jsonb) x`, [how === 'pickup' ? null : JSON.stringify(ADDR)])).rows?.[0]?.x;
  const I1 = await buy(L1, 1, 'ship:0'), I2 = await buy(L1, 2, 'ship:0'), I3 = await buy(L1, 1, 'pickup'), I4 = await buy(L1, 1, 'ship:0'), I5 = await buy(L2, 1, 'ship:0');
  ok('sending on time: the purchases are made', [I1, I2, I3, I4, I5].every(Boolean), JSON.stringify([I1, I2, I3, I4, I5]));
  await c.query(`update invoices set status = 'deposit_paid' where id = any($1::uuid[])`, [[I1, I2, I3, I4, I5]]);
  for (const i of [I1, I2, I3, I4, I5]) await as('SS', `select seller_confirm_paid('${i}')`);

  // without a handling time it's sent within a week of being paid, and the buyer's told by when
  q = await c.query(`select to_char(send_by, 'YYYY-MM-DD') d, to_char(ship_sent_by(now(), 5, null, 'QLD'), 'YYYY-MM-DD') w, to_char(send_by, 'FMDay FMDD FMMonth') words
    from invoices where id = $1`, [I1]);
  const SB = q.rows[0];
  ok('sending on time: no handling time: within a week, 5 business days from the day it\'s paid', !!SB?.d && SB.d === SB.w, JSON.stringify(q.rows));
  q = await c.query(`select body from notifications where user_id = $1 and link = $2 and title like 'Paid:%'`, [U.SB, `/account/invoices/${I1}`]);
  ok('sending on time: the buyer\'s told by when', q.rows[0]?.body === `The seller has confirmed your payment of $75. They send it to the address you gave, by ${SB?.words}.`, JSON.stringify(q.rows));
  q = await c.query(`select send_by from invoices where id = $1`, [I3]); ok('sending on time: still no day for a pick-up', q.rows[0].send_by === null, JSON.stringify(q.rows));

  // both sides see where it's up to: due, then due today, then late, then sent
  const state = async (who, i) => (await as(who, `select sale_contacts('${i}') c`)).rows?.[0]?.c?.send_state ?? null;
  ok('sending on time: the seller and the buyer see it\'s due', await state('SS', I1) === 'due' && await state('SB', I1) === 'due', String(await state('SS', I1)));
  ok('sending on time: nothing for a pick-up', await state('SS', I3) === null, String(await state('SS', I3)));
  await c.query(`update invoices set send_by = (now() at time zone 'Australia/Brisbane')::date where id = $1`, [I1]);
  ok('sending on time: due today, on the seller\'s clock', await state('SB', I1) === 'today', String(await state('SB', I1)));
  await c.query(`update invoices set send_by = (now() at time zone 'Australia/Brisbane')::date - 1 where id = $1`, [I1]);
  ok('sending on time: late once its day has passed', await state('SS', I1) === 'late' && await state('SB', I1) === 'late', String(await state('SS', I1)));

  // the reminders: 8 am on the seller's clock on the day it's due (not when the payment was confirmed that day), and the
  // next business day if it's late; never the buyer, and once each
  await c.query(`update invoices set send_by = '2027-01-06', balance_paid_at = '2027-01-04 10:00+10' where id = any($1::uuid[])`, [[I1, I2, I5]]);
  await c.query(`update invoices set send_by = '2027-01-06', balance_paid_at = '2027-01-06 07:00+10' where id = $1`, [I4]);
  const rem = (at) => as('service', `select ship_send_reminders($1::timestamptz) n`, [at]);
  const said = async () => (await c.query(`select title, body, link from notifications where user_id = $1 and (title like 'Send it today:%' or title like 'Late:%')
    order by created_at, title`, [U.SS])).rows;
  await rem('2027-01-06 07:30+10');
  ok('reminders: not before 8 am', (await said()).length === 0, JSON.stringify(await said()));
  await rem('2027-01-06 08:05+10');
  let N = await said();
  const DUE = 'You\'ve confirmed your buyer\'s payment, so it\'s due to be sent today, Wednesday 6 January. Send it to the address they gave, then mark it as sent '
    + 'in My listings, with its courier and tracking number if it has them: we\'ll tell your buyer. If something\'s holding it up, let them know straight away.';
  ok('reminders: on the morning it\'s due, with what to do', N.length === 2 && N.some((x) => x.title === 'Send it today: the Narva LED work light 9in' && x.body === DUE
    && x.link === '/sell/dashboard') && N.some((x) => x.title === 'Send it today: 2 × Narva LED work light 9in'), JSON.stringify(N));
  q = await c.query(`select send_reminded_at is not null r from invoices where id = $1`, [I4]);
  ok('reminders: not when the payment was confirmed that same day (two, not three)', N.length === 2 && q.rows[0].r === true, JSON.stringify([N, q.rows]));
  await rem('2027-01-06 08:10+10');
  ok('reminders: once', (await said()).length === 2, JSON.stringify(await said()));
  await rem('2027-01-06 10:05+10');
  N = await said();
  ok('reminders: on the seller\'s clock (8 am in Perth)', N.length === 3 && N[2].title === 'Send it today: the Hella horn pair 12V', JSON.stringify(N));
  r = await as('SS', `select seller_mark_sent('${I2}', 'Australia Post', null) s`);
  await rem('2027-01-07 07:55+10');
  ok('reminders: late only from 8 am the next day', (await said()).length === 3, JSON.stringify(await said()));
  await rem('2027-01-07 08:01+10');
  N = (await said()).filter((x) => x.title.startsWith('Late:'));
  const LATE = 'It was due to be sent by Wednesday 6 January and isn\'t marked as sent yet. Send it as soon as you can and mark it as sent in My listings '
    + '(if it\'s already on its way, mark it now so your buyer knows), or tell your buyer what\'s holding it up.';
  ok('reminders: late, the next business day, for what isn\'t marked as sent', N.length === 2 && N.some((x) => x.title === 'Late: send the Narva LED work light 9in' && x.body === LATE)
    && !N.some((x) => x.title.includes('2 ×')), JSON.stringify(N));
  await rem('2027-01-07 11:00+10');
  N = (await said()).filter((x) => x.title.startsWith('Late:'));
  ok('reminders: late in Perth from its own 8 am, and each once', N.length === 3 && N.filter((x) => x.title === 'Late: send the Narva LED work light 9in').length === 2
    && N.some((x) => x.title === 'Late: send the Hella horn pair 12V'), JSON.stringify(N));
  // a day due on a Friday is late on the Monday, never the weekend
  await c.query(`update invoices set send_by = '2027-01-08', balance_paid_at = '2027-01-05 10:00+10', send_reminded_at = null, send_late_at = null, sent_at = null where id = $1`, [I2]);
  await rem('2027-01-08 08:30+10'); await rem('2027-01-09 09:00+10');
  N = (await said()).filter((x) => x.title === 'Late: send 2 × Narva LED work light 9in');
  ok('reminders: never late on a weekend', N.length === 0, JSON.stringify(N));
  await rem('2027-01-11 08:30+10');
  N = (await said()).filter((x) => x.title === 'Late: send 2 × Narva LED work light 9in');
  ok('reminders: late on the next business day', N.length === 1, JSON.stringify(N));
  q = await c.query(`select (select count(*)::int from notifications where user_id = $1 and (title like 'Send it today:%' or title like 'Late:%')) n,
    (select send_reminded_at is null and send_late_at is null from invoices where id = $2) pick`, [U.SB, I3]);
  ok('reminders: never to the buyer, and nothing for a pick-up', q.rows[0].n === 0 && q.rows[0].pick === true, JSON.stringify(q.rows));
  r = await as('SS', `select ship_send_reminders(now()) n`); ok('reminders: the clock\'s alone', !!r.error && r.error.includes('permission denied'), r.error);
  r = await as('anon', `select ship_send_reminders(now()) n`); ok('reminders: never a visitor\'s', !!r.error && r.error.includes('permission denied'), r.error);
}

// ---------- the seed as it really runs (the marketplace, migrations 44 and 47): each sample listing is its own timed auction ----------
{
  const sa = new pg.Client({ ...PG, database: 'postgres' }); await sa.connect();
  await sa.query('drop database if exists supertrucker_seedcheck'); await sa.query('create database supertrucker_seedcheck'); await sa.end();
  const sc = new pg.Client({ ...PG, database: 'supertrucker_seedcheck' }); await sc.connect();
  await sc.query(fs.readFileSync(ROOT + '/tests/db/supabase_base.sql', 'utf8'));
  for (const f of fs.readdirSync(M + 'migrations').sort()) { await sc.query(fs.readFileSync(M + 'migrations/' + f, 'utf8')); }
  await sc.query(fs.readFileSync(M + 'seed.sql', 'utf8'));
  let q = await sc.query(`select slug, weekly, mode from sales`);
  ok('seed: no weekly auctions or auction events (each listing closes when its owner chose)', q.rows.length === 0, JSON.stringify(q.rows));
  q = await sc.query(`select l.id, l.live_state, l.method, l.buy_now_price, l.estimate_low::int lo, l.estimate_high::int hi, p.reserve_price, char_length(coalesce(p.estimate_basis, '')) basis,
    l.registration, l.roadworthy_issued_on, roadworthy_needed(coalesce(l.rego_state, l.state), l.year, l.category, l.gvm_kg) cert, l.ends_at > now() future,
    l.category, l.state, l.collect_from, l.depot_id, l.transport_fee, l.in_person_viewing, l.sale_id, l.sale_order, l.fees->>'premium_rate' rate, l.fees->>'transport' tow, l.plates_note, p.seller_address,
    l.fees->>'premium_rate_high' rate_high, l.fees->>'premium_tier' tier, l.fees->>'admin_fee' admin, l.fees->>'admin_gst' admin_gst, l.starts_at, l.ends_at, l.package, l.extras,
    to_char(l.ends_at at time zone state_tz(l.state), 'HH24:MI') local_close, (l.ends_at at time zone state_tz(l.state))::date close_day
    from lots l join lot_private p on p.lot_id = l.id where l.status = 'live' order by l.ends_at, l.id`);
  const lots = q.rows;
  ok('seed: every sample listing is its own auction, closing on its own day at 7pm on its own clock, with a Buy Now price where the owner gave one', lots.length === 20
    && lots.every((x) => x.live_state === null && x.method === 'auction' && x.future && x.sale_id === null && x.sale_order === null && x.local_close === '19:00')
    && new Set(lots.map((x) => String(x.close_day))).size >= 10 && lots.filter((x) => x.buy_now_price !== null).length === 4,
    JSON.stringify(lots.map((x) => [x.id, x.state, x.ends_at, x.local_close, x.sale_id, x.buy_now_price])));
  ok('seed: a few on Standard or Premium, or with an extra, so search shows how the packages look', lots.filter((x) => x.package === 'premium').length >= 1
    && lots.filter((x) => x.package === 'standard').length >= 1 && lots.some((x) => x.extras.length > 0) && lots.filter((x) => x.package === 'basic').length >= 7,
    JSON.stringify(lots.map((x) => [x.id, x.package, x.extras])));
  ok('seed: no auction estimates: owners set their own prices', lots.every((x) => x.lo === null && x.hi === null && x.basis === 0), JSON.stringify(lots.map((x) => [x.id, x.lo, x.hi, x.basis])));
  ok("seed: the seller's certificate where the state needs one to transfer the registration", lots.every((x) => (x.registration === 'registered' && x.cert) ? !!x.roadworthy_issued_on : x.roadworthy_issued_on === null), JSON.stringify(lots));
  ok("seed: something in every one of Trade Me Motors' categories except buses and trailers, from all over Australia",
    ['aircraft','boats','car-parts','car-stereos','caravans','cars','horse-floats','motorbikes','specialist-cars','trucks','wrecked-cars'].every((k) => lots.some((x) => x.category === k))
    && !lots.some((x) => ['utes','vans','machinery'].includes(x.category)) && new Set(lots.map((x) => x.state)).size >= 5,
    JSON.stringify(lots.map((x) => [x.id, x.category, x.state])));
  q = await sc.query(`select selling_states() s, selling_categories() c, mechanic_on() m, mechanic_fee()::int f, platform_mode() p, pay_mode() pm, listing_fee_amount()::int lf, live_only() lo, unregistered_only() u`);
  ok('seed: the marketplace as it launches: every state and kind of vehicle, buyers pay the seller, a $49 listing fee, our mobile mechanic on at $495',
    q.rows[0].p === true && q.rows[0].s.join() === 'QLD,NSW,VIC,WA,SA,TAS,ACT,NT' && q.rows[0].c.length === 13 && q.rows[0].pm === 'direct' && q.rows[0].lf === 49
    && q.rows[0].lo === false && q.rows[0].u === false && q.rows[0].m === true && q.rows[0].f === 495, JSON.stringify(q.rows));
  ok('seed: collected from the seller: no depot, no tow, viewing by appointment, the address on file', lots.every((x) => x.collect_from === 'seller' && x.depot_id === null
    && Number(x.transport_fee || 0) === 0 && Number(x.tow) === 0 && x.in_person_viewing === true && !!x.seller_address), JSON.stringify(lots.map((x) => [x.id, x.collect_from, x.depot_id, x.transport_fee, x.tow, x.in_person_viewing])));
  ok('seed: no buyer fees locked into any listing', lots.every((x) => Number(x.rate) === 0 && Number(x.rate_high) === 0 && Number(x.tier) === 0 && Number(x.admin) === 0 && x.admin_gst === 'false'),
    JSON.stringify(lots.map((x) => [x.rate, x.rate_high, x.tier, x.admin, x.admin_gst])));
  q = await sc.query(`select value->>'pay_mode' pm, value->'benchmark' b from settings where key = 'fees'`);
  ok("seed: the agent model's settings are kept for switching back (a card hold), and no market benchmark", q.rows[0]?.pm === 'hold' && q.rows[0].b === null, JSON.stringify(q.rows));
  q = await sc.query(`select configuration, gcm_kg, cab, suspension, engine_hp from lots where id = 10703`);
  ok('seed: the sample prime mover has its truck specifications', q.rows[0]?.configuration === '6x4' && q.rows[0].gcm_kg === 90000 && q.rows[0].cab === 'sleeper' && q.rows[0].suspension === 'air' && q.rows[0].engine_hp === 600, JSON.stringify(q.rows));
  ok('seed: the truck sold without plates says why', (lots.find((x) => x.id === '10703')?.plates_note || '').length > 10, JSON.stringify(lots.map((x) => [x.id, x.state, x.registration, x.plates_note])));
  ok('seed: owners sell registered or unregistered, as they choose', lots.some((x) => x.registration === 'registered') && lots.some((x) => x.registration === 'unregistered'),
    JSON.stringify(lots.map((x) => [x.id, x.registration])));
  q = await sc.query(`select gearbox, rear_axles, brakes, wheelbase_mm, fuel_capacity_l, features from lots where id = 10703`);
  ok('seed: and the details truck buyers look for', q.rows[0]?.gearbox === 'Volvo I-Shift 12-speed' && q.rows[0].brakes === 'abs_disc_drum' && q.rows[0].wheelbase_mm === 3800
    && q.rows[0].fuel_capacity_l === 1100 && (q.rows[0].features || []).includes('fifth_wheel'), JSON.stringify(q.rows));
  q = await sc.query(`select count(*)::int n from depots`); ok('seed: no sample depots', q.rows[0].n === 0, JSON.stringify(q.rows));
  await sc.end();
  const sd = new pg.Client({ ...PG, database: 'postgres' }); await sd.connect(); await sd.query('drop database if exists supertrucker_seedcheck'); await sd.end();
}

console.log(`\n${pass} passed, ${failN} failed`);
fails.forEach((f) => console.log(process.env.GITHUB_ACTIONS ? '::error title=Database test::' + f.replace(/\n/g, ' ') : 'FAIL: ' + f));
await c.end();
process.exit(failN ? 1 : 0);
