// Market insights (migration 141; src/lib/marketInsights.ts; register section 90), the way the reference site's market insights shows
// its Ultimate dealers the market and MyListings shows every dealer how each listing sits: the limits, levels and age
// groups word for word with the database's, every figure from sums over listings on Tyrebiter (never who listed or bought
// what, an average only from 5), the words for each figure, a listing's market and what changed, the functions migration
// 141 copies held to the ones they replace (only the market added), who can call what, the places that carry it (the
// dashboard's menu, the API's routes, the clock, the Ultimate package's words) and the legal copy that says it.
import fs from 'fs';
import * as M from '../../src/lib/marketInsights.ts';
import { DEALER_NAV, ratingTips } from '../../src/lib/dealerWords.ts';
import { DEALER_PAGE_RIGHTS } from '../../src/lib/teamWords.ts';
import { DEALER_LEVELS, DEALER_TIERS } from '../../src/lib/dealers.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { trendCaption, chartMonth } from '../../src/lib/charts.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m141file = files.find((f) => f.includes('000141_market_insights'));
const m141 = read(MIG + m141file);
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};

// ---- the limits, the levels and the age groups: the database's own
const lim = m141.match(/insight_limits\(\) returns jsonb[^$]*\$\$\s*select '([^']+)'::jsonb/);
ok("the limits are the database's", lim && JSON.stringify(JSON.parse(lim[1].replace(/\s+/g, ' '))) === JSON.stringify(M.INSIGHT_LIMITS), lim?.[1]);
ok('an average from 5, days supply from 60 days of sales, 12 or 24 months, 25 kept, 10 a table', M.INSIGHT_LIMITS.least === 5 && M.INSIGHT_LIMITS.supplyDays === 60
  && M.INSIGHT_LIMITS.months.join() === '12,24' && M.INSIGHT_LIMITS.monthsKept === 25 && M.INSIGHT_LIMITS.top === 10);
ok("the levels are the database's: Ultimate, as market insights is the reference site's Ultimate dealers'", /insight_levels\(\) returns text\[\] language sql immutable as \$\$ select array\['ultimate'\] \$\$/.test(m141)
  && M.INSIGHT_LEVELS.join() === 'ultimate');
const ageWords = fnText(m141, 'market_age_words');
ok("the age groups' words are the database's", M.AGE_GROUPS.every(([k, w]) => ageWords.includes(`when ${k} then '${w}'`)) && ageWords.includes("else 'No year'"), ageWords);
const ageSql = fnText(m141, 'market_age');
const bounds = [...ageSql.matchAll(/- p_year <= (\d+) then (\d)/g)].map((x) => [Number(x[1]), Number(x[2])]);
ok('age groups: the database draws the same lines (1, 4, 7, 10, 15)', JSON.stringify(bounds) === '[[1,0],[4,1],[7,2],[10,3],[15,4]]', bounds);
ok('age groups: as the database works them out, by the year now', M.ageGroup(2026, '2026-12-25') === 0 && M.ageGroup(2025, '2026-12-25') === 0 && M.ageGroup(2024, '2026-12-25') === 1
  && M.ageGroup(2022, '2026-12-25') === 1 && M.ageGroup(2021, '2026-12-25') === 2 && M.ageGroup(2016, '2026-12-25') === 3 && M.ageGroup(2011, '2026-12-25') === 4
  && M.ageGroup(2010, '2026-12-25') === 5 && M.ageGroup(2027, '2026-12-25') === 0 && M.ageGroup(null, '2026-12-25') === -1 && M.ageGroup(1800, '2026-12-25') === -1);
ok("a make or model is compared as the database writes it (lower case, spaces tidied)", /lower\(regexp_replace\(btrim\(coalesce\(p, ''\)\), '\\s\+', ' ', 'g'\)\)/.test(fnText(m141, 'market_key')));

// ---- every figure from sums over listings, never who: the table and how it's filled
const table = m141.slice(m141.indexOf('create table if not exists public.market_months'), m141.indexOf('alter table public.market_months enable row level security'));
ok('the market: no member, seller, buyer or listing in it, only what each listing is and sums', !/seller_id|buyer|user_id|member|lot_id|\bid\b/.test(table)
  && /primary key \(month, category, kind, make, model, age, fuel, state, seller\)/.test(table), table);
ok('the market: server only (row-level security, no policies; read through the dealer_ functions)', m141.includes('alter table public.market_months enable row level security;')
  && !/create policy/.test(m141) && m141.includes('revoke all on public.market_months from public, anon, authenticated;'));
const fill = fnText(m141, 'market_months_fill');
ok("the night's figures: only the marketplace's listings (buyers pay the seller)", (fill.match(/fees->>'pay_mode' = 'direct'/g) || []).length >= 3);
ok("the night's figures: for sale is what's live (a Buy Now listing of several counts what's left)", /where l\.status = 'live'/.test(fill)
  && /greatest\(coalesce\(l\.quantity, 1\) - coalesce\(l\.quantity_sold, 0\), 0\)/.test(fill));
ok("the night's figures: sales in the month so far and in the 60 days to the night, views and watchlist adds in the 30", /market_sold\(v_ms, v_end\)/.test(fill)
  && /market_sold\(v_s60, v_end\)/.test(fill) && /lot_daily d where d\.day between v_v and v_day/.test(fill) && /from watchlist w/.test(fill));
ok("the night's figures: a month's are never put back to an earlier night's, and 25 months are kept", /where month = v_month and day > v_day\) then/.test(fill)
  && /make_interval\(months => \(v_lim->>'monthsKept'\)::int - 1\)/.test(fill));
const sold = fnText(m141, 'market_sold');
ok('a sale: an auction that sold, an asking price marked sold by its seller, each Buy Now only purchase not cancelled', /l\.status = 'sold' and l\.method is distinct from 'buynow'/.test(sold)
  && /p\.withdrawn_reason = 'Sold' and p\.withdrawn_by = l\.seller_id/.test(sold) && /l\.method = 'buynow'/.test(sold) && /coalesce\(i\.status, ''\) <> 'cancelled'/.test(sold));
const averages = [fnText(m141, 'insight_groups'), fnText(m141, 'insight_now'), fnText(m141, 'insight_months'), fnText(m141, 'insight_breakdown'), fnText(m141, 'dealer_stock_market')].join('\n');
const avg = [...averages.matchAll(/case when [a-z0-9_.]+ - ?[a-z0-9_.]* ?>= lim\.n then round|case when [a-z0-9_.]+ >= lim\.n then round/g)].length;
ok('every average is only from 5 listings or more (lim.n)', avg >= 20 && !/case when [a-z0-9_.]+ > 0 then round\([a-z0-9_.]+ \/ [a-z0-9_.]+, 1\) end,\s+'sold'/.test(averages), avg);
ok("an average's 5 is the limits' least", (averages.match(/\(insight_limits\(\)->>'least'\)::int n/g) || []).length === 5);
ok('days supply: for sale over the sales of the 60 days, a day', (averages.match(/round\([a-z0-9_.]+ \/ \([a-z0-9_.]+ \/ lim\.sd\)\)/g) || []).length >= 4);

// ---- who can see it: the business's team (every role has the reports), an Ultimate package while its store is on show
const page = fnText(m141, 'dealer_insights');
ok("the page: the business's owner or anyone on its team, through dealer_access()", /a jsonb := dealer_access\(\);/.test(page) && /v_uid uuid := \(a->>'owner'\)::uuid/.test(page));
ok('the page: an Ultimate package while the store is on show, else what it needs (can false)', /if not \(v_plan = any\(insight_levels\(\)\) and store_live\(s\)\) then\s+return jsonb_build_object\('can', false/.test(page));
ok('the spreadsheet: the same, refused in words', /'market_insights:market insights come with the Ultimate dealer package, while your store''s on show'/.test(fnText(m141, 'dealer_insights_csv'))
  && errorWords('market_insights:market insights come with the Ultimate dealer package, while your store\'s on show').text === "Market insights come with the Ultimate dealer package, while your store's on show.");
ok("what's selling, sitting and the gaps (5 or more for sale; 3 sold with 30 days supply or less, none of the business's own)", /'selling', coalesce/.test(page)
  && /\(r->>'for_sale'\)::int >= \(v_lim->>'sittingFor'\)::int/.test(page) && /\(r->>'sold'\)::int >= \(v_lim->>'gapSold'\)::int and \(r->>'yours'\)::int = 0/.test(page)
  && /\(r->>'supply'\)::numeric <= \(v_lim->>'gapSupply'\)::numeric/.test(page));
ok('filters: a state not given is the store\'s own, "all" is all of Australia', /case when p \? 'state' then upper\(btrim\(coalesce\(p->>'state', ''\)\)\) else upper\(btrim\(coalesce\(p_state, ''\)\)\) end/.test(fnText(m141, 'insight_filters')));
const grants = m141.slice(m141.indexOf('-- 5. Who can call what'));
ok("grants: the page, its spreadsheet and the stock as the business's team", ["'public.dealer_insights(jsonb)'", "'public.dealer_insights_csv(jsonb)'", "'public.dealer_stock(int)'", "'public.dealer_stock_csv(int)'"]
  .every((f) => grants.includes(f)) && grants.includes("execute format('grant execute on function %s to authenticated, service_role', f)"));
const serverFns = [...m141.matchAll(/^create or replace function public\.([a-z_]+)\(/gm)].map((x) => x[1])
  .filter((f) => !['dealer_insights', 'dealer_insights_csv', 'dealer_stock', 'dealer_stock_csv', 'insight_limits', 'insight_levels', 'market_key', 'market_age', 'market_age_words', 'market_seg_ok'].includes(f));
ok("grants: every other function the server's alone", serverFns.every((f) => new RegExp(`'public\\.${f}\\(`).test(grants))
  && grants.includes("execute format('revoke all on function %s from public, anon, authenticated', f)"), serverFns.filter((f) => !new RegExp(`'public\\.${f}\\(`).test(grants)));

// ---- the functions migration 141 copies, held to the ones they replace (only the market added)
const copied = { dealer_stock: '000137_', dealer_stock_csv: '000137_' };
// (migration 164 adds how a listing's price shows to both: priceways.test.mjs holds its copies to these)
const later = files.filter((f) => f > m141file && !f.includes('000164_') && new RegExp(`function public\\.(${Object.keys(copied).join('|')})\\(`).test(read(MIG + f)));
ok('copies: nothing after migration 141 changes them again (or this test moves on with it)', later.length === 0, later);
const undo = {
  dealer_stock: (t) => t.replace(' v_platform boolean := platform_mode(); v_market jsonb;', ' v_platform boolean := platform_mode();')
    .replace('  v_market := dealer_stock_market(v_uid);\n', '').replace(",\n        'market', v_market->(l.id::text)) doc", ') doc'),
  dealer_stock_csv: (t) => t.replace(`      'Covered by your dealer package', 'Against similar listings', 'Similar for sale', 'Their average asking price', 'Days supply',
      'Similar sold in (days, on average)'),`, `      'Covered by your dealer package', 'Against similar listings'),`)
    .replace(/,\n        coalesce\(r->'market'->>'similar', ''\)[\s\S]*?coalesce\(trim_scale\(\(r->'market'->>'days'\)::numeric\)::text, ''\)\)\n/, ')\n'),
};
for (const [name, from] of Object.entries(copied)) {
  const priorFile = files.filter((f) => f < m141file && read(MIG + f).includes(`create or replace function public.${name}(`)).at(-1);
  ok(`copies: ${name} replaces the one in migration ${from.slice(3, 6)}`, priorFile?.includes(from), priorFile);
  const was = fnText(read(MIG + priorFile), name), now = fnText(m141, name);
  ok(`copies: ${name} is the one it replaces with only the market added`, !!now && now !== was && undo[name](now) === was, `${undo[name](now ?? '')}\n---\n${was}`);
}

// ---- the words
ok('days: "21 days", "1 day", one decimal when it has one, "–" for none', M.daysText(21) === '21 days' && M.daysText(1) === '1 day' && M.daysText(19.44) === '19.4 days'
  && M.daysText(null) === '–');
ok('days supply: its days, no sales in 60 days, or nothing for sale', M.supplyText(107, 16) === '107 days' && M.supplyText(null, 3) === 'No sales in 60 days' && M.supplyText(null, 0) === '–'
  && M.supplyText(0, 0) === '0 days');
ok('shares and prices', M.shareText(0.235) === '24%' && M.shareText(null) === '–' && M.priceText(41222) === '$41,222' && M.priceText(null) === '–' && M.countText(1234) === '1,234');
ok('a day and a month in words (fixed names)', M.longDay('2026-12-25') === 'Friday 25 December 2026' && M.monthName('2026-11-01') === 'November 2026' && M.monthName('2026-11-01', true) === 'November');
ok('a group by its name: a make and model, an age group, or a kind', M.groupName({ make: 'insightco', model: 'ranger', make_name: 'Insightco', model_name: 'Ranger', age: 1, kind: 'ute' }, 'model', 'cars') === 'Insightco Ranger'
  && M.groupName({ make_name: null, model_name: null, age: 1, kind: 'ute' }, 'age', 'cars') === '2 to 4 years old'
  && M.groupName({ make_name: null, model_name: null, age: -1, kind: 'engine' }, 'kind', 'car-parts') === 'Engine & drivetrain'
  && M.groupName({ make: 'kia', model: 'rio', make_name: null, model_name: null, age: 2, kind: '' }, 'model', 'cars') === 'kia rio');
ok('a price against similar listings: 5% either way is in line', M.pricePosition(45000, 41520)?.dir === 'above' && M.pricePosition(45000, 41520)?.pct === 8
  && M.pricePosition(40000, 41520)?.dir === 'about' && M.pricePosition(38000, 41520)?.dir === 'below' && M.pricePosition(null, 41520) === null && M.pricePosition(45000, null) === null);
const open = { now: true, month: '2026-12-01', day: '2026-12-25', similar: 15, asking: 41520, sold: 9, days: 19.4, price: 41222, supply: 107 };
ok("a listing's market: how its price sits, how many similar and the supply, how quickly similar ones sold",
  JSON.stringify(M.marketCell(open, 45000)) === JSON.stringify({ lines: ['8% above similar listings ($41,520 on average)', '15 similar for sale, 107 days supply',
    'Similar ones sold in 19.4 days on average, for $41,222'], dir: 'above' }), JSON.stringify(M.marketCell(open, 45000)));
ok("a listing's market: in line, too few to price, none for sale, no sales", M.marketCell(open, 41000).lines[0] === 'In line with similar listings ($41,520 on average)'
  && M.marketCell({ ...open, asking: null }, 45000).lines[0] === 'Too few similar listings for sale to compare its price'
  && M.marketCell({ ...open, similar: 0, supply: 0 }, 45000).lines[1] === 'No similar listings for sale'
  && M.marketCell({ ...open, supply: null, days: null }, 45000).lines.join('|') === '8% above similar listings ($41,520 on average)|15 similar for sale, no sales in 60 days'
  && M.marketCell(null, 45000).lines.join() === 'No market figures yet');
ok("a listing that came down: the market the month it did", M.marketCell({ ...open, now: false, month: '2026-11-01' }, 43000).lines.join('|')
  === 'When it came down (November 2026):|15 similar for sale, 107 days supply|Similar ones sold in 19.4 days on average, for $41,222');
ok('the price tip: only well above (10%) similar listings for sale, in fact', ratingTips({ photos: 10, words: 100, rating: { is: 'below', photos: 10, words: 100 }, price: 46000, market: open })
  .includes('It\'s 11% above the $41,520 similar listings for sale ask on average.') && ratingTips({ photos: 10, words: 100, rating: { is: 'below', photos: 10, words: 100 }, price: 45000, market: open }).length === 0);
ok('how quickly the business sells: faster, slower, the same, too few, none', M.paceLine({ sold: 12, yours: 15, market: 21.2, of: 12 })
  === 'Your 12 sales in the last 90 days sold in 15 days on average; similar listings across the market took 21.2 days (6.2 days faster).'
  && M.paceLine({ sold: 1, yours: 30, market: 20, of: 1 }) === 'Your sale in the last 90 days sold in 30 days on average; similar listings across the market took 20 days (10 days slower).'
  && M.paceLine({ sold: 3, yours: 20, market: 20.3, of: 3 }).endsWith('(about the same).')
  && M.paceLine({ sold: 0, yours: null, market: null, of: 2 }) === 'Your 2 sales in the last 90 days have too few similar sales across the market to compare with (it takes 5).'
  && M.paceLine({ sold: 0, yours: null, market: null, of: 0 }) === "You've no sales in the last 90 days that fit what's chosen here.");
const h = (o) => M.highlightLine({ key: 'insightco|ranger', make_name: 'Insightco', model_name: 'Ranger', age: 1, kind: 'ute', ...o }, 'model', 'cars', '2026-11-01', '2026-10-01');
ok('what changed: sales, how quickly, what\'s for sale and the price, between the last two full months',
  h({ what: 'sales', dir: 'up', now: 30, was: 20 }) === 'Insightco Ranger: 30 sold in November, up 50% on October.'
  && h({ what: 'sales', dir: 'up', now: 12, was: 0 }) === 'Insightco Ranger: 12 sold in November, against none in October.'
  && h({ what: 'speed', dir: 'down', now: 20, was: 30 }) === 'Insightco Ranger sold faster in November: 20 days on average, down from 30 days.'
  && h({ what: 'speed', dir: 'up', now: 30, was: 20 }) === 'Insightco Ranger sold slower in November: 30 days on average, up from 20 days.'
  && h({ what: 'supply', dir: 'down', now: 15, was: 20 }) === 'Fewer for sale: Insightco Ranger, 15 at the end of November, down 25% on October.'
  && h({ what: 'price', dir: 'up', now: 43000, was: 40000 }) === 'Insightco Ranger sold for $43,000 on average in November, up 8% on October.');
ok("the address: each filter set, the store's own state left out, all of Australia asked for", JSON.stringify(M.insightQuery({ cat: 'cars', state: 'QLD', kind: '', make: 'toyota', model: '', age: null, fuel: '', seller: '', months: 12 }, 'QLD'))
  === '{"cat":"cars","make":"toyota"}' && M.insightQuery({ cat: 'cars', state: '', age: 1, months: 24 }, 'QLD').state === 'all'
  && M.insightQuery({ cat: 'cars', state: '', months: 24 }, null).state === undefined && M.insightQuery({ cat: 'cars', state: 'NSW', months: 24 }, 'QLD').state === 'NSW'
  && M.insightQuery({ cat: 'cars', state: '', age: 1, months: 24 }, null).age === '1' && M.insightQuery({ cat: 'cars', months: 24 }, null).months === '24');
const base = { cat: 'cars', state: 'QLD', kind: 'ute', make: 'toyota', model: 'hilux', age: 1, fuel: 'diesel', seller: '', months: 12 };
ok('a filter changed: a category starts afresh, a kind clears the make and model, a make its model',
  JSON.stringify(M.changeFilter(base, 'cat', 'boats')) === JSON.stringify({ ...base, cat: 'boats', kind: '', make: '', model: '', age: null, fuel: '' })
  && JSON.stringify(M.changeFilter(base, 'kind', 'van')) === JSON.stringify({ ...base, kind: 'van', make: '', model: '' })
  && JSON.stringify(M.changeFilter(base, 'make', 'ford')) === JSON.stringify({ ...base, make: 'ford', model: '' })
  && M.changeFilter(base, 'age', '').age === null && M.changeFilter(base, 'months', '24').months === 24 && M.changeFilter(base, 'state', '').state === '');
ok("the categories in the reference site's order, the business's own marked", JSON.stringify(M.insightCategories(['boats', 'cars', 'trucks'], ['trucks']))
  === JSON.stringify([['cars', 'Cars'], ['boats', 'Boats & marine'], ['trucks', 'Trucks (you sell these)']]), JSON.stringify(M.insightCategories(['boats', 'cars', 'trucks'], ['trucks'])));
ok('the charts: by the month, and a level (a month\'s stock, an average price) captioned by its latest', chartMonth('2026-11-01') === 'Nov 2026'
  && trendCaption([{ day: '2026-11-01', value: 10 }, { day: '2026-12-01', value: 12 }], 'count', false) === 'Latest 12'
  && trendCaption([{ day: '2026-11-01', value: 10 }, { day: '2026-12-01', value: 12 }], 'count') === '22 in total');
const words = JSON.stringify(M.MARKET_PAGE);
ok("the words: never \"vehicle\" (it's every category), never \"recommend\", never a promise of a sale or a valuation", !/vehicle|recommend|guarantee|will sell/i.test(words)
  && words.includes('not a valuation'), words.match(/vehicle|recommend|guarantee|will sell/i));
ok("the words: what each figure is, AutoGrab's and the reference site's definitions", M.MARKET_PAGE.how.map(([k]) => k).join() === 'Only Tyrebiter,For sale,Sold,Days to sell,Days supply,Days online,Average price,Similar,Age,Averages');

// ---- the places that carry it
ok("the menu: market insights before the reports, for every role (the reports' right)", DEALER_NAV.findIndex(([h]) => h === '/dealer/insights') === DEALER_NAV.findIndex(([h]) => h === '/dealer/leads') - 1
  && DEALER_NAV.some(([h, n]) => h === '/dealer/insights' && n === M.MARKET_PAGE.title) && !DEALER_PAGE_RIGHTS.some(([p]) => p === '/dealer/insights'));
ok('the route: the page loads on first use', read('web/src/app/pages/dealer/routes.ts').includes("{ path: 'insights', loadComponent: () => import('./insights').then((m) => m.DealerInsightsPage) },"));
ok("the Ultimate package's words say market insights, and only the levels that have them", DEALER_TIERS.every((t) => DEALER_LEVELS[t].extras.includes('market insights') === M.INSIGHT_LEVELS.includes(t)),
  DEALER_TIERS.map((t) => DEALER_LEVELS[t].extras));
const api = read('api/src/Tyrebiter.Api/Endpoints/DealerEndpoints.cs');
ok('the API: the page and its spreadsheet, as the member, with each filter asked', api.includes('app.MapGet("/api/dealer/insights", Insights).RequireRateLimiting("member");')
  && api.includes('app.MapGet("/api/dealer/insights.csv", InsightsSheet).RequireRateLimiting("member");') && api.includes('"select dealer_insights($1::jsonb)::text"')
  && M.INSIGHT_KEYS.every((k) => api.includes(`"${k}"`)));
const clock = read('api/src/Tyrebiter.Api/Services/Clock.cs');
ok('the clock: each night at 1:35, after the dealer numbers', /Due\("market_insights", 1, 35\)/.test(clock) && clock.indexOf('Due("dealer_numbers", 1, 20)') < clock.indexOf('Due("market_insights", 1, 35)')
  && clock.includes('["marketInsights"] = "market insights"'));

// ---- the legal copy says it
const help = JSON.stringify(MARKET_HELP), privacy = JSON.stringify(MARKET_PRIVACY);
ok('Help: what market insights are, with an Ultimate package, from listings on Tyrebiter only, a guide not a valuation', help.includes('What are market insights?')
  && help.includes('included with an Ultimate dealer package while your store is on show') && help.includes('from listings on Tyrebiter only') && help.includes('not a valuation')
  && help.includes('an average only from 5 listings or more') && help.includes('With an Ultimate dealer package, it has market insights as well.'));
ok('Privacy: totals and averages, never who listed, watched or bought what', privacy.includes('A business with an Ultimate dealer package sees market insights')
  && privacy.includes('never who listed, watched or bought what, and an average only from 5 listings or more'));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
