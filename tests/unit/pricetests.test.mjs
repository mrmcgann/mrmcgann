// Price tests (migration 145; register section 94), the reference site's way: a listing's package or promotion at another price
// for some members chosen at random, for a limited time. The limits and refusals are the database's word for word; the
// functions migration 145 copies are the ones they replace with only the member's own price for the plan; the member's
// lines, the staff page's sums and words, the API's plan picker, both apps' words and the legal copy say the same.
import fs from 'fs';
import {
  PRICE_TEST_ERRORS, PRICE_TEST_LIMITS, PRICE_TEST_PRODUCTS, PRICE_TEST_STATES, PRICE_TEST_WORDS, PRICE_TESTS_PAGE, brisbaneDayOf, fillBlanks,
  listedDifference, moneyDifference, priceTestBanded, priceTestLine, priceTestProblem, priceTestView, usualLine,
} from '../../src/lib/priceTests.ts';
import { errorWords as friendly } from '../../src/lib/errorWords.ts';
import { STAFF_ACTIONS, STAFF_PAGES } from '../../src/lib/staffRoles.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m145file = files.find((f) => f.includes('000145_price_tests'));
const m145 = read(MIG + m145file);
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
/** a function as the last migration before 145 left it, and the file it's in */
const before = (name) => { let t = null, at = null; for (const f of files) { if (f >= m145file) break; const x = fnText(read(MIG + f), name); if (x) { t = x; at = f; } } return { text: t, file: at }; };
const sqlText = (s) => s.replace(/'/g, "''");
/** a refusal as the database raises it: its words with a small first letter and no full stop */
const raised = (s) => sqlText(s[0].toLowerCase() + s.slice(1).replace(/\.$/, ''));

// ---- the limits and what can be tried are the database's
const limits = JSON.parse(/select '(\{[^']+\})'::jsonb/.exec(fnText(m145, 'price_test_limits'))[1]);
ok('limits: as price_test_limits()', JSON.stringify(limits) === JSON.stringify(PRICE_TEST_LIMITS), limits);
const products = [...fnText(m145, 'price_test_products').matchAll(/'([a-z]+\.[a-z]+)'/g)].map((x) => x[1]);
ok('products: as price_test_products()', JSON.stringify(products) === JSON.stringify(PRICE_TEST_PRODUCTS), products);
ok("products: a listing's packages and promotions and a part's, never the success fee, top-ups, cash-outs or stores",
  PRICE_TEST_PRODUCTS.length === 15 && !PRICE_TEST_PRODUCTS.some((p) => /success|topup|cashout|store|dealer/.test(p)));
ok('products: a package priced by what the listing is worth has a band', priceTestBanded('auction.basic') && priceTestBanded('asking.premium')
  && !priceTestBanded('extra.feature') && !priceTestBanded('parts.basic'));
ok('limits: a test runs 1 to 8 weeks, as the table says', m145.includes('check (ends_on between starts_on + 6 and starts_on + 55)')
  && PRICE_TEST_LIMITS.daysMin === 7 && PRICE_TEST_LIMITS.daysMax === 56);
ok("limits: a higher price waits the Terms' 14 full days", m145.includes("v_earliest := v_today + case when v_rise then (price_test_limits()->>'notice')::int + 1 else 1 end")
  && PRICE_TEST_LIMITS.notice === 14);

// ---- each refusal is the database's own words, and reads the same through the error words
const plan = fnText(m145, 'admin_price_test_plan');
for (const [k, said] of Object.entries(PRICE_TEST_ERRORS)) {
  const inSql = k === 'share' ? `'price_test:${raised(said).replace(/%/g, '%%')}'` : `'price_test:${raised(said)}'`;
  ok(`refusals: ${k} is raised word for word`, plan.includes(inSql), inSql);
  ok(`refusals: ${k} reads the same on every platform`, friendly(`price_test:${raised(said).replace(/''/g, "'")}`).text === said, friendly(`price_test:${raised(said).replace(/''/g, "'")}`).text);
}
ok('refusals: a test that ended says so', friendly("price_test:that test has already ended").text === 'That test has already ended.'
  && fnText(m145, 'admin_price_test_stop').includes("'price_test:that test has already ended'"));
ok("refusals: a higher price too soon says the earliest day, as the catalogue's does", plan.includes("'price_notice:members are told at least 14 days before a price they pay rises, so the earliest this can start is %'"));

// ---- the functions migration 145 copies are the ones they replace, with only the member's own price for the plan
const copies = [
  ['listing_quote', '20261231000075_dealer_packages.sql', [['  v_price := listing_price(v_plan, v_band);', '  v_price := listing_price_lot(p_lot, v_plan, v_band);']]],
  ['seller_edit_listing', '20261231000133_autobiller.sql', [['      v_due := round(greatest(listing_price(v_plan, v_new_band) - listing_paid_value(p_lot) - v_covered, 0), 2);',
    '      v_due := round(greatest(listing_price_lot(p_lot, v_plan, v_new_band) - listing_paid_value(p_lot) - v_covered, 0), 2);']]],
  ['admin_give_listing', '20261231000083_entitlements.sql', [['  v_value := round(listing_price(v_plan, v_band) - listing_paid_value(p_lot), 2);',
    '  v_value := round(listing_price_lot(p_lot, v_plan, v_band) - listing_paid_value(p_lot), 2);']]],
];
const strip = (t) => t.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ').trim();
for (const [name, from, swaps] of copies) {
  const was = before(name);
  let expect = was.text;
  for (const [a, b] of swaps) { ok(`copies: ${name}'s line to change is in migration ${from}`, expect.includes(a), a); expect = expect.replace(a, b); }
  ok(`copies: ${name} is migration ${from}'s, with only the member's own price`, was.file === from && strip(expect) === strip(fnText(m145, name)), was.file);
}
{
  const was = before('seller_relist');
  const now = fnText(m145, 'seller_relist');
  ok("copies: seller_relist is migration 89's", was.file === '20261231000089_quantity.sql');
  const renewal = /values \(v_new, l\.seller_id, 'credit', listing_price_lot\(v_new, '\{"package":"basic"\}'::jsonb, v_band\), 0,/.test(now);
  const relist = now.includes("values (v_new, l.seller_id, 'credit', greatest(listing_paid_value(p_lot), coalesce(listing_price_lot(v_new,");
  ok('copies: a free renewal and a free relist stay free at whatever the price is now', renewal && relist);
  const undo = now
    .replace(`'credit', listing_price_lot(v_new, '{"package":"basic"}'::jsonb, v_band), 0,`, `'credit', listing_price('{"package":"basic"}'::jsonb, v_band), 0,`);
  const relistBlock = /values \(v_new, l\.seller_id, 'credit', greatest\(listing_paid_value\(p_lot\), coalesce\(listing_price_lot\(v_new,\s*\(select plan from listing_fees where lot_id = p_lot and status = 'paid' and plan is not null order by id desc limit 1\),\s*listing_lot_band\(v_new\)\), 0\)\), 0,/;
  const restored = undo.replace(relistBlock, "values (v_new, l.seller_id, 'credit', listing_paid_value(p_lot), 0,");
  ok("copies: otherwise seller_relist is migration 89's", strip(restored).replace(/create or replace function public\.seller_relist\(p_lot bigint\) returns bigint/, '')
    === strip(was.text).replace(/create or replace function public\.seller_relist\(p_lot bigint\) returns bigint/, ''), strip(restored).slice(0, 200));
}
{
  // listing_price_on() is migration 64's listing_price() with its prices given
  const was = before('listing_price');
  const on = fnText(m145, 'listing_price_on');
  const body = (t) => strip(t.slice(t.indexOf('d as (')));
  ok("prices: listing_price_on() works a plan out as migration 64's listing_price() did", was.file === '20261224000064_asking_price.sql' && body(on) === body(was.text));
  ok("prices: listing_price() is the usual prices, from the settings", fnText(m145, 'listing_price').includes("listing_price_on((select value from public.settings where key = 'selling'), p_plan, p_band)"));
}
ok("prices: a dealer package's own part stays the usual price", fnText(m145, 'listing_quote').includes("v_paid := v_paid + listing_price(v_cover->'plan', v_band);")
  && fnText(m145, 'seller_edit_listing').includes('greatest(listing_price(v_cover, v_new_band) - listing_price(v_cover, v_band), 0)'));
ok('prices: a listing a dealer package covers is never in a test', fnText(m145, 'listing_price_lot').includes('when l.dealer_tier is not null or dealer_cover(l.id) is not null then listing_price(p_plan, p_band)')
  && fnText(m145, 'price_test_saw').includes('l.dealer_tier is not null or dealer_cover(p_lot) is not null then return null'));
ok("prices: a test price above the usual one only for a member who was told", fnText(m145, 'listing_selling_for').includes("x.grp = 'test' and x.usual is not null and (x.amount <= x.usual or x.told)"));
ok("groups: a member's place at random from their account number alone", fnText(m145, 'price_test_bucket').includes("md5(p_salt || ':' || p_user::text)"));
ok("groups: a higher price's test group is only those told, and a member who joined later is in neither",
  fnText(m145, 'price_test_group').includes('case when not t.rise or exists (select 1 from price_test_told x')
  && fnText(m145, 'price_test_group').includes('p.created_at <= t.planned_at'));

// ---- who may run what: members never reach the tests, the groups or another member's prices
for (const fn of ['price_test_group(bigint, uuid)', 'price_test_items(uuid, text, int)', 'listing_selling_for(uuid, text, int)', 'listing_price_lot(bigint, jsonb, int)',
  'price_test_saw(bigint)', 'price_test_line(text, int, numeric, numeric, text)', 'price_test_doc(bigint)', 'price_test_results(bigint)', 'price_tests_prune()']) {
  ok(`security: ${fn} is the server's`, m145.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), fn);
}
for (const fn of ['admin_price_test_plan(jsonb, boolean)', 'admin_price_test_stop(bigint, text)', 'admin_price_tests()', 'admin_price_test(bigint)', 'admin_member_price_tests(uuid)']) {
  ok(`security: ${fn} is staff's (it checks is_admin())`, m145.includes(`revoke all on function public.${fn} from public, anon;`)
    && fnText(m145, fn.split('(')[0]).includes("if not is_admin() then raise exception 'not_admin'; end if;"), fn);
}
for (const t of ['price_tests', 'price_test_told', 'price_test_seen']) {
  ok(`security: ${t} is the server's`, m145.includes(`alter table public.${t} enable row level security;`) && m145.includes(`revoke all on public.${t} from anon, authenticated;`), t);
}
ok("staff: price tests are finance's, on Admin → Prices", JSON.stringify(STAFF_ACTIONS['price-test-plan']) === '["finance"]' && JSON.stringify(STAFF_ACTIONS['price-test-stop']) === '["finance"]'
  && JSON.stringify(STAFF_PAGES['prices']) === '["finance"]');
ok("staff: the API's words for a test it can't find, or none sent", ACTION_WORDS.priceTestItem === "We couldn't find that test." && ACTION_WORDS.priceTestWhat === PRICE_TEST_ERRORS.items);

// ---- the member's lines
const lower = { lower: true, higher: false, until: null, untilWords: null, told: null, toldWords: null };
const higher = { lower: false, higher: true, until: '2027-01-09', untilWords: 'Saturday 9 January 2027', told: '2026-12-26', toldWords: 'Saturday 26 December 2026' };
ok('member: lower prices say so', priceTestLine(lower) === PRICE_TEST_WORDS.lower);
ok('member: a higher price says until when, and when we emailed them', priceTestLine(higher)
  === "Some of your prices are higher than usual until Saturday 9 January 2027, as we emailed you on Saturday 26 December 2026: we're trying different prices with members chosen at random.");
ok('member: both', priceTestLine({ ...higher, lower: true }).startsWith('Some of your prices are lower than usual, and some higher until Saturday 9 January 2027'));
ok('member: nothing to say otherwise', priceTestLine(null) === null && priceTestLine({ ...lower, lower: false }) === null);
ok('member: the usual price beside theirs, only when it differs', usualLine(29, 39) === 'Usually $39' && usualLine(0.81, 0.45) === 'Usually $0.45'
  && usualLine(39, 39) === null && usualLine(39.004, 39) === null && usualLine(19, null) === null && usualLine(1299, 1349) === 'Usually $1,349');
ok('member: a blank filled, an unknown one left', fillBlanks('{a} and {b}', { a: 1 }) === '1 and {b}');
ok("member: Help's answer is in the section the link opens", PRICE_TEST_WORDS.href === '/help#h-selling'
  && MARKET_HELP.find(([id]) => id === 'h-selling')[2].some(([q]) => q === 'Why is my price different from the fees page?'));
ok("member: the API's plan picker gives the member's own prices, the usual ones beside them and what it says", (() => {
  const api = read('api/src/Tyrebiter.Api/Endpoints/SellingEndpoints.cs');
  return api.includes("listing_price_lot($2, jsonb_build_object('package', k), $1)") && api.includes("'test', price_test_saw($2)")
    && api.includes('["usualPrices"] = testing ? selling?.DeepClone() : null');
})());

// ---- staff: the form's check (the database's own words first)
const good = { name: 'Standard for less', why: 'Does a lower price sell more?', share: 10, starts_on: '2026-12-27', ends_on: '2027-01-09', categories: null,
  items: [{ product: 'auction.standard', band: 0, amount: 29 }, { product: 'extra.feature', band: null, amount: 19 }] };
const today = '2026-12-26';
const problem = (o) => priceTestProblem({ ...good, ...o }, today, ['cars', 'boats', 'car-parts', 'car-stereos']);
ok('form: a good test', problem({}) === null);
const E = PRICE_TEST_ERRORS;
for (const [o, want, what] of [
  [{ name: 'ab' }, E.name, 'a name'], [{ why: 'x' }, E.why, 'why'], [{ items: [] }, E.items, 'a price'],
  [{ items: Array.from({ length: 13 }, (_, i) => ({ product: 'auction.basic', band: 0, amount: i })) }, E.tooMany, '12 at most'],
  [{ share: 0 }, E.share, 'the share'], [{ share: 51 }, E.share, 'at most half'], [{ share: 12.5 }, E.share, 'whole percent'], [{ share: '' }, E.share, 'a share'],
  [{ starts_on: 'soon' }, E.days, 'a day'], [{ starts_on: '2026-02-30' }, E.days, 'a real day'], [{ starts_on: today }, E.starts, 'from tomorrow'],
  [{ starts_on: '2028-01-01', ends_on: '2028-01-10' }, E.starts, 'within a year'], [{ ends_on: '2027-01-01' }, E.length, 'a week at least'],
  [{ ends_on: '2027-02-22' }, E.length, '8 weeks at most'], [{ items: [{ product: 'parts.success', band: null, amount: 9 }] }, E.product, 'never the success fee'],
  [{ items: [{ product: 'auction.standard', band: null, amount: 9 }] }, E.band, 'a package in its band'],
  [{ items: [{ product: 'extra.feature', band: 1, amount: 9 }] }, E.band, 'a promotion with none'],
  [{ items: [{ product: 'auction.standard', band: 0, amount: -1 }] }, E.amount, 'a price'], [{ items: [{ product: 'auction.standard', band: 0, amount: 10001 }] }, E.amount, 'up to $10,000'],
  [{ items: [{ product: 'auction.standard', band: 0, amount: '' }] }, E.amount, 'a number'],
  [{ items: [{ product: 'auction.standard', band: 0, amount: 29 }, { product: 'auction.standard', band: 0, amount: 25 }] }, E.once, 'each once'],
  [{ categories: ['nonsense'] }, E.categories, 'categories we sell'], [{ categories: ['car-parts'] }, E.noneFor, "a category its prices aren't for"],
]) ok(`form: refused, ${what}`, problem(o) === want, problem(o));
ok('form: the shortest and longest tests', problem({ ends_on: '2027-01-02' }) === null && problem({ ends_on: '2027-02-20' }) === null && problem({ ends_on: '2027-02-21' }) === E.length);
ok("form: a part's prices in a part's category", problem({ categories: ['car-parts'], items: [{ product: 'parts.feature', band: null, amount: 1 }] }) === null);
ok("form: a test price of nothing is fine (a free listing to try)", problem({ items: [{ product: 'auction.standard', band: 0, amount: 0 }] }) === null);

// ---- staff: what came of it
const g = (n, listed, money, moneySq) => ({ n, listed, money, moneySq });
const early = priceTestView({ least: 100, test: g(40, 6, 114, 1500), control: g(400, 40, 1520, 40000), items: [{ product: 'auction.basic', band: 0, test: 5, control: 30 }] },
  [{ name: 'Basic auction listing, under $5,000' }]);
ok("results: too early to tell with fewer than 100 in a group, and no verdict", early.early && early.listed.verdict === 'early' && early.earned.verdict === 'early'
  && early.earlyLine === "Too early to tell: each group needs at least 100 members who've seen their prices (the test group has 40, everyone else 400).");
ok('results: each group side by side', JSON.stringify(early.rows.map((r) => [r.label, r.test, r.control])) === JSON.stringify([
  ['Saw their prices', '40', '400'], ['Listed something', '6 (15.0%)', '40 (10.0%)'], ['Our fees, for each member', '$2.85', '$3.80'],
  ['Chose Basic auction listing, under $5,000', '5 (12.5%)', '30 (7.5%)']]), early.rows);
// 600 of 2,000 listed against 400 of 2,000: 10 points more, between 7.3 and 12.7
const more = priceTestView({ least: 100, test: g(2000, 600, 12000, 600 * 400), control: g(2000, 400, 12000, 400 * 900), items: [] });
const ld = listedDifference(g(2000, 600, 0, 0), g(2000, 400, 0, 0));
ok('results: the test group listed more often, with its range', more.listed.verdict === 'higher' && Math.abs(ld.diff - 0.1) < 1e-12
  && more.listed.line === `The test group listed more often: between ${(ld.low * 100).toFixed(1)} and ${(ld.high * 100).toFixed(1)} percentage points more.`
  && more.listed.line === 'The test group listed more often: between 7.3 and 12.7 percentage points more.', more.listed.line);
// the same fees from each member ($6), spread differently: no clear difference
ok('results: no clear difference in what we earned', more.earned.verdict === 'same' && more.earned.line === 'No clear difference in what we earned from each member yet.', more.earned);
const md = moneyDifference(g(1000, 500, 2000, 1000 * 4), g(1000, 500, 5000, 1000 * 25));
const less = priceTestView({ least: 100, test: g(1000, 500, 2000, 1000 * 4), control: g(1000, 500, 5000, 1000 * 25), items: [] });
ok('results: we earned less from each member in the test group (everyone paying the same, exactly)', md.diff === -3 && md.low === -3 && md.high === -3
  && less.earned.verdict === 'lower' && less.earned.line === 'We earned less from each member in the test group: between $3 and $3 less.', less.earned.line);
ok('results: where each is up to, in words', PRICE_TEST_STATES.stopped === 'Stopped early' && PRICE_TEST_STATES.cancelled === 'Cancelled' && PRICE_TEST_STATES.running === 'Running');
ok("results: a moment's day on Brisbane's clock", brisbaneDayOf('2026-12-25T14:30:00Z') === '2026-12-26' && brisbaneDayOf('2026-12-26') === '2026-12-26');
ok('staff: the rules on the page say what the Terms say', PRICE_TESTS_PAGE.rules.includes("can't start for 14 full days, as the Terms promise of a rise")
  && PRICE_TESTS_PAGE.rules.includes('a listing a dealer package covers is never in one'));

// ---- the legal copy says so
const sellerFees = MARKET_SELLER_TERMS.find(([id]) => id === 's-fees')[2].join(' ');
ok('legal: the seller terms say a test, your price before you pay, the usual price beside it, and 14 days for a higher one',
  sellerFees.includes('we try a different price for a package or extra with some members chosen at random') && sellerFees.includes('with the usual price beside it, and that’s the price you pay')
  && sellerFees.includes('only if we emailed you about it at least 14 days before it started')
  && sellerFees.includes('A test never changes the success fee, a top-up or cash-out fee, a store’s price or a dealer package'));
const help = MARKET_HELP.find(([id]) => id === 'h-selling')[2].find(([q]) => q === 'Why is my price different from the fees page?')[1];
ok('legal: Help answers why a price is different', help.includes('the plan picker shows your price with the usual price beside it') && help.includes('at least 14 days before it started'));
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('legal: Privacy has its own section', privacy['Price tests']?.includes('chosen at random from their account number alone') && privacy['Price tests'].includes('Only our team sees it'));
ok("legal: Privacy says what's collected, how a program decides, and how long it's kept",
  privacy['What we collect'].includes('the price tests you were in (which group, when you first saw their prices, and whether we emailed you about one)')
  && privacy['Decisions made with computer programs'].includes('a program puts members in its test group at random, from their account number alone')
  && privacy['How long we keep it'].includes("Who saw a price test's prices, and who we emailed about one, is kept for 2 years after it ends."));
ok('legal: kept 2 years, as price_tests_prune() keeps them', PRICE_TEST_LIMITS.keepDays === 730 && fnText(m145, 'price_tests_prune').includes("(price_test_limits()->>'keepDays')::int"));

console.log(`price tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
