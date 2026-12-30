// Boosts for dealers (migration 165; register section 119): the limits, who has them, what they lift and every refusal are the
// database's, word for word; the functions it writes out again are the ones they replace with only this changed; the default
// order is the one place anybody pays to be higher, it's the same in the database, its index and the search engine, and
// it's said wherever its results show, on the website and in both apps; nobody's told they'll be first when somebody else
// can pay to come above them; nothing promises views; and the legal copy says the same.
import fs from 'fs';
import * as B from '../../src/lib/boosts.ts';
import { DEALER_LEVELS, DEALER_TIERS } from '../../src/lib/dealers.ts';
import { DEALER_NAV, OFFER_LEVELS } from '../../src/lib/dealerWords.ts';
import { DEALER_PAGE_RIGHTS, pageRight, TEAM_ROLES } from '../../src/lib/teamWords.ts';
import { STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { cardLook, FEATURED_LABEL, FEATURED_NOTE, FEATURED_WHY, PACKAGES } from '../../src/lib/listingPlans.ts';
import { FILTER_WORDS, SORTS, paidOrder } from '../../src/lib/search.ts';
import { DEFAULT_SERVICE_PRICES, SERVICE_NAMES, servicePrice } from '../../src/lib/services.ts';
import { serviceInvoice } from '../../src/lib/paper.ts';
import { CATEGORIES, PARTS_CATEGORIES } from '../../src/lib/categories.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { legalDoc } from '../../src/content/marketplace.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const { file, sql } = migration('000165_dealer_boosts');
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { BOOST_ERRORS: E, BOOST_LIMITS: LIM, BOOSTS_PAGE: P, BOOSTS_STAFF: S } = B;

// ---------- the functions written out again ----------
const COPIES = [
  ['service_name', [["when 'courier_extra' then 'Extra courier charge' end", "when 'courier_extra' then 'Extra courier charge'\n    when 'boost' then '7-day boost' end"]]],
  ['service_account', [["then '4180' else '4170' end", "then '4180' when p_kind = 'boost' then '4190' else '4170' end"]]],
  ['service_deliver', [["  if s.kind = 'courier' then perform courier_paid(s.id); end if;\n", "  if s.kind = 'courier' then perform courier_paid(s.id); end if;\n  if s.kind = 'boost' then perform boost_paid(s.id); end if;\n"]]],
  ['search_lots', [
    ['then featured first for listings the same distance away\n', 'then the soonest to close for listings the same distance away\n'],
    [`asc nulls last, l.promo_rank desc, l.ends_at asc$o$
      when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.promo_rank desc, l.ends_at asc' end
    else case when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.promo_rank desc, l.ends_at asc' end end;
`, `asc nulls last, l.ends_at asc$o$ end
    else null end;
  ord := coalesce(ord, case when g->>'view' = 'closed' then 'l.ends_at desc'
    else 'l.boosted desc, l.promo_rank desc, case when l.promo_rank > 0 then l.top_at end desc nulls last, l.ends_at asc' end);
`],
  ]],
];
for (const [name, changes] of COPIES) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only this changed`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...new Set([...sql.matchAll(/create or replace function public\.([a-z_0-9]+)\(/g)].map((m) => m[1]))];
// (catalogue_members(product) is beside catalogue_members(), which stays as it was)
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file) && n !== 'catalogue_members').sort(), COPIES.map(([n]) => n).sort());
// (migration 175 reads from somewhere quicker and changes no rule: rush.test.mjs and the database test hold it to these)
const later = writtenAgain([...COPIES.map(([n]) => n), ...written.filter((n) => n !== 'catalogue_members')], file).filter((f) => !f.includes('000175_'));
ok('copies: nothing after migration 165 changes them again but migration 175 (or this list moves on)', later.length === 0, later.join(', '));
// the ones too long to write out again are changed where they stand, each found exactly as many times as it says
const patched = [...sql.matchAll(/^ {4}\['public\.(\w+)\([^)]*\)', /gm)].map((m) => m[1]);
same('copies: and these are changed where they stand', patched, ['search_doc', 'fee_refund_of', 'ledger_billing_charge', 'ledger_fee_refund', 'admin_price_plan']);
ok("copies: which stops if one isn't as it was", /if n <> w\[4\]::int then raise exception/.test(sql));

// ---------- limits, levels and what one lifts ----------
const said = (name) => fnText(sql, name);
same('limits: the same as the database\'s', JSON.parse(/'(\{[^']+\})'::jsonb/.exec(said('boost_limits'))[1]), LIM);
const list = (name) => [...said(name).matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
same('levels: the packages with one', list('boost_levels'), B.BOOST_LEVELS);
ok("levels: the two dearest, which have watchlist offers too", B.BOOST_LEVELS.join() === DEALER_TIERS.slice(-2).join() && B.BOOST_LEVELS.join() === OFFER_LEVELS.join());
same("cars: the categories that aren't lifted", list('boost_car_categories'), B.BOOST_CARS);
ok('cars: each is a category sold here, and the rest is parts and gear or something it lifts', B.BOOST_CARS.every((c) => MARKET_CATEGORIES.includes(c) && CATEGORIES.some((x) => x.key === c)) && B.BOOST_CARS.every((c) => !PARTS_CATEGORIES.includes(c)));
ok('settings: for sale to start with, and not for cars', sql.includes(`values ('boosts', '{"on": true, "cars": false}'::jsonb)`));

// ---------- its price ----------
same('price: $15 + GST for each listing, in the settings, on the price list and by default', [DEFAULT_SERVICE_PRICES.boost, servicePrice('boost', null), servicePrice('boost', { services: { boost: 19.8 } }), sql.includes(`'{"boost": 16.5}'::jsonb`), /select 'boost\.week', null, date '2026-01-01', 16\.5,/.test(sql)], [16.5, 16.5, 19.8, true, true]);
ok('price: a rise needs 14 days, as every price does, and is on the page it links to', /'boost\.week', '7-day boost for a dealer, each listing', 'a 7-day boost \(each listing\)', 'selling', array\['services', 'boost'\], false, '4190', 14, true, '\/dealer\/boosts'/.test(sql));
ok('name: as the database names it', SERVICE_NAMES.boost === '7-day boost' && said('service_name').includes(`when 'boost' then '${SERVICE_NAMES.boost}'`));
const paper = serviceInvoice({ kind: 'boost', ref: 'VS-00017', name: '7-day boost', what: '12 listings', amount: 198, gst: 18, status: 'paid', paid_at: '2027-01-14T02:30:00Z', who: null }, { legalName: 'Tyrebiter Pty Ltd', abn: '51 824 753 556' });
const lines = JSON.stringify(paper.paper).replace(/\s+/g, ' ');
ok('tax invoice: what it was, and that it promises nothing', /aren't boosted/.test(lines) && !/PPSR|courier/.test(lines), lines.slice(0, 300));

// ---------- the refusals ----------
const refusals = [...sql.matchAll(/raise exception 'boost:((?:[^']|'')+)'/g)].map((m) => m[1].replaceAll("''", "'"));
same('refusals: one for each reason, and one for a price that has changed', refusals.length, 6);
for (const [k, v] of Object.entries(E)) {
  if (typeof v === 'function') continue;
  const raw = refusals.find((r) => `${r[0].toUpperCase()}${r.slice(1)}.` === v);
  ok(`refusals: ${k}, word for word`, !!raw && errorWords(`boost:${raw}`).text === v, v);
}
ok('refusals: a price that has changed, word for word', refusals.some((r) => r === 'it lifts % now, so the price has changed to %. Check it, then pay')
  && E.price(3, 49.5) === 'It lifts 3 listings now, so the price has changed to $49.50. Check it, then pay.' && E.price(1, 16.5).startsWith('It lifts 1 listing now')
  && errorWords('boost:it lifts 3 listings now, so the price has changed to $49.50. Check it, then pay').text === E.price(3, 49.5));
const whys = [...said('boost_offer').matchAll(/then '(\w+)'/g)].map((m) => m[1]);
same("the page: a line for every reason it can't be bought, and where to put it right", whys.map((w) => [w, B.boostWhyNot({ why: w }).line === E[w], B.boostWhyNot({ why: w }).to]),
  [['package', true, '/account/store'], ['store', true, '/account/store'], ['off', true, null], ['ahead', true, null], ['none', true, null]]);
ok('the page: nothing to say when it can be', B.boostWhyNot({ why: null }) === null);

// ---------- what it did (the same three as tests/db holds boost_results_words() to) ----------
const R = (days, a, b) => ({ days, during: { views: a[0], leads: a[1] }, before: { views: b[0], leads: b[1] } });
same('results: said as the notice says them', [R(5, [1200, 4], [60, 1]), R(1, [1, 0], [0, 2]), null].map(B.boostResultsLine), [
  'In its 5 full days your listings had 1,200 views and 4 leads, against 60 views and 1 lead in the 5 days before.',
  'In its full day your listings had 1 view and 0 leads, against 0 views and 2 leads in the day before.', '']);
const dbtest = read('tests/db/auction.test.mjs');
ok("results: and the database's, checked there", ['In its 5 full days your listings had 1,200 views and 4 leads, against 60 views and 1 lead in the 5 days before.', 'In its full day your listings had 1 view and 0 leads, against 0 views and 2 leads in the day before.'].every((x) => dbtest.includes(x)));

// ---------- the one order anybody pays to be higher in ----------
const order = /else '(l\.boosted desc[^']+)' end\);/.exec(said('search_lots'))[1];
same('order: boosted, by level, the last put at the top first, then the soonest to close', order.split(/,(?![^(]*\))\s*/), ['l.boosted desc', 'l.promo_rank desc', 'case when l.promo_rank > 0 then l.top_at end desc nulls last', 'l.ends_at asc']);
ok("order: the index has the same one", sql.includes(`on public.lots (${order.replaceAll('l.', '').replace('ends_at asc', 'ends_at').replace('case when promo_rank > 0 then top_at end', '(case when promo_rank > 0 then top_at end)')}, id) where status = 'live'`));
const sorts = said('search_lots').slice(0, said('search_lots').indexOf('ord := coalesce('));
ok('order: and no other has anything anybody pays for in it', !/promo_rank|boosted|top_at/.test(sorts));
const engine = read('api/src/Tyrebiter.Api/Search/EngineQuery.cs');
ok('order: the search engine has it too', engine.includes('[Desc("boosted", nullsLast: true), Desc("promo_rank"), Desc("top_at", nullsLast: true), Asc("ends_at")]') && (engine.match(/Desc\("(promo_rank|boosted|top_at)"/g) || []).length === 3
  && engine.includes('["boosted"] = T("boolean")') && engine.includes('["top_at"] = T("long")') && sql.includes("case when l.promo_rank > 0 then (extract(epoch from l.top_at) * 1000000)::bigint end"));
same('order: which results are in it', [{}, { sort: 'featured' }, { sort: 'near' }, { sort: 'near', near: '4350' }, { view: 'closed' }, ...SORTS.slice(1).filter(([k]) => k !== 'near').map(([k]) => ({ sort: k }))].map(paidOrder),
  [true, true, true, false, false, ...SORTS.slice(1).filter(([k]) => k !== 'near').map(() => false)]);

// ---------- said wherever it shows ----------
ok('label: on Premium and on boosted listings, whatever package a boosted one is on', cardLook({ package: 'premium' }).featured && cardLook({ package: 'basic', boosted: true }).featured && !cardLook({ package: 'standard', boosted: false }).featured && !cardLook(null).featured);
ok('label: with why, in words', FEATURED_LABEL === 'Featured' && /paid for this listing/.test(FEATURED_WHY) && /can pay to be higher/.test(FILTER_WORDS.paid) && FILTER_WORDS.paid.includes(FEATURED_LABEL));
const web = Object.fromEntries(['web/src/app/shared/lot-card.ts', 'web/src/app/pages/search.ts', 'web/src/app/pages/for-sale.ts', 'src/components/LotCard.tsx'].map((p) => [p, read(p)]));
ok('website: the label says why on both cards, and results in that order say so', (web['web/src/app/shared/lot-card.ts'].match(/\[title\]="featuredWhy"/g) || []).length === 2 && web['src/components/LotCard.tsx'].includes('title={FEATURED_WHY}')
  && ['web/src/app/pages/search.ts', 'web/src/app/pages/for-sale.ts'].every((p) => web[p].includes('data-testid="paid-order"') && /fragment="h-buying"/.test(web[p])));
const ios = ['ios/TyrebiterKit/Sources/TyrebiterKit/Models.swift', 'ios/Tyrebiter/Sources/SearchViews.swift'].map(read), droid = ['android/app/src/main/java/au/com/tyrebiter/app/data/Models.kt', 'android/app/src/main/java/au/com/tyrebiter/app/ui/SearchScreens.kt'].map(read);
ok("apps: the label goes by what the seller paid for, and the results say so", /plan == "premium" \|\| boosted/.test(ios[0]) && ios[1].includes('"paid"') && /plan == "premium" \|\| boosted/.test(droid[0]) && droid[1].includes('"paid"'));
// what a private seller buys: nobody's sold "first" when a dealer can pay to come above them
ok("packages: Premium isn't sold as first", !/first/i.test(PACKAGES.premium.does.join(' ')) && !/come first/.test(FEATURED_NOTE) && !/every other listing/.test(DEALER_LEVELS.ultimate.place));
ok('packages: the two dearest say they have boosts, and no other does', DEALER_TIERS.every((t) => /two weeks/.test(DEALER_LEVELS[t].place) === B.BOOST_LEVELS.includes(t) && /7-day boosts/.test(DEALER_LEVELS[t].extras) === B.BOOST_LEVELS.includes(t)));

// ---------- the dealer dashboard's page, and our team's ----------
const at = DEALER_NAV.findIndex(([p]) => p === '/dealer/boosts');
ok('menu: Boosts, after the watchlist offers', at > 0 && DEALER_NAV[at][1] === 'Boosts' && DEALER_NAV[at - 1][0] === '/dealer/offers');
ok('menu: for everyone on the team, since it says how the listings did; only the owner buys', pageRight('/dealer/boosts') === 'reports' && !DEALER_PAGE_RIGHTS.some(([p]) => p === '/dealer/boosts') && said('dealer_boosts').includes("dealer_need('reports')") && said('boost_start').includes("dealer_need('store')") && TEAM_ROLES.filter((r) => r.rights.includes('store')).map((r) => r.id).join() === 'owner');
ok("words: when one ran, its clock named once", P.ran("Tuesday 29 December, 4:00 pm (Queensland time)", "Tuesday 5 January, 4:00 pm (Queensland time)") === "Tuesday 29 December, 4:00 pm to Tuesday 5 January, 4:00 pm (Queensland time)" && P.ran("a (x)", "b (y)") === "a (x) to b (y)");
const words = JSON.stringify([P, S, E]) + [P.packageOn, P.covered, P.lifts, P.carsStay, P.each, P.total, P.go, P.startsNext, P.until, P.from, P.ran].map(String).join(' ');
ok("words: no promise of views or a sale, but that there isn't one", /can't promise more views or a sale/.test(P.fair) && !/guarantee|more buyers|sell faster|double|times (more|the)/i.test(words) && /isn't always the boost/.test(P.pastLede));
ok('words: said for one and for many', P.go(1) === 'Boost my listing' && P.go(12) === 'Boost my 12 listings' && P.total(1, 16.5) === '1 listing: $15 + GST ($16.50)' && P.total(3, 49.5) === '3 listings: $45 + GST ($49.50)' && P.carsStay(1).startsWith('Your car stays where your package puts it') && P.carsStay(1200).startsWith('Your 1,200 cars stay where your package puts them'));
same('staff: sales turn them on and off', STAFF_ACTIONS['boost-settings'], ['sales']);
ok('staff: with a note, and what it changes', /bought from now on/.test(ACTION_WORDS.boostSettings) && S.state(true, 16.5) === 'For sale at $15 + GST a listing.' && S.state(false, 16.5) === 'Not for sale.');

// ---------- the legal copy ----------
const plain = (x) => JSON.stringify(x).split(/<[^>]+>/).join('');
const site = { domain: 'tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '51 824 753 556', address: '1 Sample Street, Brisbane QLD 4000', phone: '1300 000 000', email: 'support@tyrebiter.com.au' };
const doc = (n) => plain(legalDoc(n, { selling: { services: { boost: 19.8 } } }, site));
const T = doc('terms'), M = doc('seller-terms'), H = doc('help');
ok("terms: the default order is paid placement, what's marked, and that no other order is", /the listings a dealer has paid to boost come first/.test(T) && /Every Premium listing and every boosted one is marked “Featured”/.test(T) && /it’s the only order sellers can pay to be higher in/.test(T) && /not our recommendation/.test(T));
ok('seller terms: what a boost lifts, for how long, for how much and where', /at \$19\.80 including GST for each listing it lifts when you buy it/.test(M) && M.includes(`buy a boost for ${LIM.days} days`) && /two weeks after a listing it covers/.test(M) && LIM.again === 14 && /everything you have live but cars, parts and gear/.test(M) && /in our default search order only/.test(M));
ok("seller terms: no promise, when money goes back, and the consumer law", /we don’t promise any number of views, enquiries or a sale/.test(M) && /we give back the share of it you didn’t get/.test(M) && /Nothing here takes away your rights under the Australian Consumer Law/.test(M));
ok('seller terms: somebody buying Premium is told who can come above it', /A dealer can pay to come above Premium in that order/.test(M) && !/Ultimate first|Premium comes first/.test(M + H));
ok('help: how results are ordered, what Featured means and what a boost is', /How are search results ordered\?/.test(H) && /What does Featured mean\?/.test(H) && /What's a boost\?/.test(H) && /\$19\.80 \(including GST\)/.test(H) && !/Closing soonest/.test(H + T));
ok('no leftover tokens', !/\{\{BOOST/.test(T + M + H));

console.log(`boosts: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
