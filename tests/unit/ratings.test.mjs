// Safety and fuel ratings on cars' listings (migration 158; docs/legal-basis.md, section 112): the words both websites and the
// apps use, the ratings' file read into the migration, the filter, and the database's copies held to the ones they replace.
import fs from 'node:fs';
import { CAR_RATINGS, RATING_GRADES, RATING_GROUPS, RATING_LIMITS, fuelView, ratingsView, safetyCell, safetyView } from '../../src/lib/carRatings.ts';
import { SAFETY_RATINGS, cleanFilters, describeParts, filterGroups, groupTitle, groupValue, parseQuery, searchChips } from '../../src/lib/search.ts';
import { marketCompareRows } from '../../src/lib/compareRows.ts';
import { readTitle } from '../../src/lib/titleCategory.ts';
import { MAKES } from '../../src/lib/vehicles.ts';
import { MODELS, readCsv, ratingRows, ratingsSql } from '../../scripts/safety-ratings-sql.mjs';
import { errorWords } from '../../src/lib/errorWords.ts';
import { legalDoc } from '../../src/content/marketplace.ts';

let pass = 0; const fails = [];
const ok = (cond, name, extra = '') => { if (cond) pass++; else fails.push(`${name} ${extra}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const mig = (n) => read(`supabase/migrations/${fs.readdirSync(new URL('../../supabase/migrations/', import.meta.url)).find((f) => f.includes(`000${n}_`) && f.startsWith('20261231'))}`);
const M = mig(158);
const NAME = ['Trade', 'Me'].join(' '); // put together, so this test doesn't say it either
const fn = (sql, name) => { const i = sql.indexOf(`create or replace function public.${name}(`); if (i < 0) return ''; const m = /^(end )?\$\$;[^\n]*\n/m.exec(sql.slice(i)); return sql.slice(i, i + m.index + m[0].length); };

// ---- the words
const rated = (o = {}) => ({ name: 'Toyota Corolla', series: null, from: 2007, to: 2013, overall: null, driver: 2, others: 3, avoid: 3, group: 'Small', pick: false, ...o });
const car = (models, year = 2010, model = 'Corolla') => ({ edition: 2021, year, model, models });
let v = safetyView(car([rated()]));
ok(v.of === 'Toyota Corolla, 2007 to 2013' && v.lead === null && v.lines.map((l) => `${l.stars}: ${l.line}`).join('|') === '2: 2 out of 5 for protecting its driver|3: 3 out of 5 for protecting other people|3: 3 out of 5 for avoiding a crash, against other small cars',
  'one model: which years, and each rating in words', JSON.stringify(v));
v = safetyView(car([rated(), rated({ from: 2012, to: 2019, driver: 3 })], 2013));
ok(v.of === null && v.lead.startsWith('More than one Corolla was sold in 2013') && v.lines.length === 2 && v.lines[1].line === 'Toyota Corolla, 2012 to 2019: 3 out of 5 for protecting its driver', 'two generations rated differently: both, and to ask', JSON.stringify(v));
v = safetyView(car([rated({ series: 'CE', from: 1996, to: 2003 }), rated({ series: 'CG', from: 2002, to: 2003 }), rated({ series: 'CH', from: 2003, to: 2007, others: 4 })], 2003));
ok(v.of === 'Toyota Corolla CE/CG/CH, 1996 to 2007' && v.lines.length === 2 && !v.lines.some((l) => l.line.includes('other people')), 'generations with the same stars: one answer, with only what they share', JSON.stringify(v));
v = safetyView(car([], 2021, 'Model 3'));
ok(v.lines.length === 0 && v.lead.includes("isn't in the Used Car Safety Ratings, 2021 edition") && v.href === CAR_RATINGS.ancapHref && v.foot === '', 'not rated: says so, and where to look', JSON.stringify(v));
ok(safetyView(car([], 1992)) === null && ratingsView(null) === null && ratingsView({}) === null, 'nothing to say: nothing shown');
ok(safetyView(car([rated({ pick: true })])).pick === 'The 2021 edition names it one of its Safer Picks.', 'a Safer Pick says so');
ok(safetyView(car([rated({ overall: 4 })])).lines[0].line === '4 out of 5 overall', 'an edition with an overall rating leads with it');
const f = fuelView({ litres: [7.1, 8.3], co2: [186, 218], grade: 'diesel', price: 1.95, km_year: 15000, cost: [2080, 2430] });
ok(f.lines[0] === '7.1 to 8.3 litres every 100 km' && f.lines[1] === "About $2,080 to $2,430 of fuel a year, if it's driven 15,000 km a year, at $1.95 a litre" && f.lines[2] === '186 to 218 g of CO2 a kilometre', 'fuel: what it uses, what a year costs and on what, and its CO2', JSON.stringify(f));
ok(fuelView({ co2: [180, 180] }) === null && fuelView(null) === null, 'fuel: nothing without a figure');
ok(safetyCell({ safety: 2, safety_top: 4 }) === '2 to 4 out of 5' && safetyCell({ safety: 3, safety_top: 3 }) === '3 out of 5' && safetyCell({ safety: null }) === 'Not rated', 'compare: its stars in words');
const all = JSON.stringify(CAR_RATINGS);
ok(!/\bsafe car\b|\bvery safe\b|guarantee|\bsafest\b/i.test(all), 'never says a car is safe');
ok(all.includes("not this car's condition") && all.includes('Australia and New Zealand'), "says it's for the model as built, from real crashes");
const groups = [...new Set(readCsv(read('scripts/data/used-car-safety-ratings-2021.csv')).map((r) => r.group))].sort();
ok(JSON.stringify(groups) === JSON.stringify(Object.keys(RATING_GROUPS).sort()), "every size the ratings use has its words", groups.join());

// ---- the filter
ok(filterGroups('cars').includes('safety') && filterGroups('cars').indexOf('safety') === filterGroups('cars').indexOf('seller') - 1 && ['', 'wrecked-cars', 'trucks', 'boats', 'car-parts', 'motorbikes'].every((c) => !filterGroups(c).includes('safety')), 'Refine: on cars, before the seller');
ok(groupTitle('safety', 'cars') === 'Safety rating' && groupValue('safety', { safety: '4' }) === '4 stars or more' && groupValue('safety', {}) === 'Any', 'Refine: its name and what is chosen', groupValue('safety', {}));
ok(cleanFilters({ safety: '5' }).safety === '5' && !cleanFilters({ safety: '6' }).safety && !cleanFilters({ safety: 'five' }).safety, 'only 3, 4 or 5');
ok(describeParts({ cat: 'cars', safety: '4' }).includes('Safety rating: 4 stars or more') && searchChips({ cat: 'cars', safety: '4' }).some(([k, w]) => k === 'safety' && w === 'Safety rating: 4 stars or more'), 'its words and its chip');
ok(SAFETY_RATINGS.map((s) => s[0]).join() === '3,4,5', 'three choices');
ok(parseQuery('ford 4 star safety').f.safety === '4' && parseQuery('five star safety rated suv').f.safety === '5' && parseQuery('5 star safety').f.cat === 'cars' && !parseQuery('5 star mags').f.safety && !parseQuery('4 star').f.safety, 'the search box reads it, only when safety is said',
  JSON.stringify([parseQuery('ford 4 star safety').f, parseQuery('5 star mags').f]));
ok(readTitle('2015 Mazda CX-5 5 star safety').ideas[0]?.category === 'cars' && !readTitle('5 star mags').ideas.some((i) => i.category === 'cars'), "a listing's title is still read for what it is", JSON.stringify([readTitle('2015 Mazda CX-5 5 star safety'), readTitle('5 star mags')]));
const lots = [{ id: 1, status: 'live', category: 'cars', bid_count: 0, safety: 2, safety_top: 4 }, { id: 2, status: 'live', category: 'cars', bid_count: 0 }, { id: 3, status: 'live', category: 'boats', bid_count: 0 }];
ok(JSON.stringify(marketCompareRows(lots, (x) => x).find((r) => r.label === 'Safety rating')?.cells) === '["2 to 4 out of 5","Not rated","Not rated"]' && !marketCompareRows(lots.slice(1), (x) => x).some((r) => r.label === 'Safety rating'), 'compare: a row when any has one');

// ---- the ratings read into the migration
const rows = ratingRows();
ok(M.includes(ratingsSql(rows).trim()), "the migration's rows are the script's: run node scripts/safety-ratings-sql.mjs sql after changing either");
const csv = readCsv(read('scripts/data/used-car-safety-ratings-2021.csv'));
ok(csv.length === 378 && csv.every((r) => r.code in MODELS), 'every rated model is mapped', csv.filter((r) => !(r.code in MODELS)).map((r) => r.code).join());
ok(Object.keys(MODELS).every((code) => csv.some((r) => r.code === code)), 'and nothing is mapped that the file does not have', Object.keys(MODELS).filter((code) => !csv.some((r) => r.code === code)).join());
ok(rows.every((r) => r.first_year >= r.sold_from && r.last_year <= r.sold_to && r.first_year <= r.last_year), 'each is only for years it was sold');
const key = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ours = new Set(Object.entries(MAKES).flatMap(([make, cats]) => Object.values(cats).flat().map((m) => `${key(make)}|${key(m)}`)));
const makes = new Set(Object.keys(MAKES).map(key));
const strange = [...new Set(rows.filter((r) => makes.has(key(r.make)) && !ours.has(`${key(r.make)}|${key(r.model)}`)).map((r) => `${r.make} ${r.model}`))];
// the models sellers choose from are ours; the rest are older names people still type ("Mirage", "323")
ok(rows.filter((r) => ours.has(`${key(r.make)}|${key(r.model)}`)).length > 330, 'most are models our menus have', `${rows.length} rows, not in the menus: ${strange.length}`);

// ---- the database
const lim = JSON.parse(/function public\.rating_limits\(\)[\s\S]*?select '(\{[\s\S]*?\})'::jsonb/.exec(M)[1]);
ok(JSON.stringify(lim) === JSON.stringify(RATING_LIMITS), 'the limits are the same', JSON.stringify(lim));
ok(/function public\.rating_grades\(\)[\s\S]*?select array\[([^\]]*)\]/.exec(M)[1].replace(/'/g, '').split(', ').join() === RATING_GRADES.map((g) => g[0]).join(), 'and what fuel is priced by');
// the copies: each function it replaces, with only what this migration adds (and the reference site called that, as every new
// migration does)
const was = (n, name) => fn(mig(n), name).replaceAll(NAME, 'the reference site');
const without = (sql, ...added) => added.reduce((s, a) => { ok(s.split(a).length === 2, `the copy adds: ${a.trim().slice(0, 70)}`); return s.replace(a, ''); }, sql);
const pickup = `    if f->>'pickup' = '1' then w := array_append(w, $s$l.pickup <> 'none'$s$::text); end if;\n`;
ok(was(127, 'search_pred').includes(pickup) && without(fn(M, 'search_pred'), `    -- a car with a safety rating of this many stars or more (migration 158); one that could be either of two goes by the lower
    if f->>'safety' in ('3','4','5') then w := array_append(w, $s$l.safety >= f_num($1->>'safety')$s$::text); end if;\n`) === was(127, 'search_pred'), "search_pred() is migration 127's with the safety filter");
ok(without(fn(M, 'queue_search_alerts'), `      and (coalesce(s.query->>'safety', '') not in ('3', '4', '5') or l.safety >= f_num(s.query->>'safety'))\n`) === was(127, 'queue_search_alerts'), "queue_search_alerts() is migration 127's with it");
ok(without(fn(M, 'search_doc'), ` 'safety', l.safety,`) === was(127, 'search_doc'), "search_doc() is migration 127's with it");
ok(without(fn(M, 'staff_page_roles'), `"car-ratings": ["support"],\n    `) === was(140, 'staff_page_roles'), "staff_page_roles() is migration 140's with the page");
ok(without(fn(M, 'public_function_allowlist'), `, 'lot_ratings'`) === was(157, 'public_function_allowlist'), "public_function_allowlist() is migration 157's with a listing's ratings");
const say = (m) => errorWords(m).text;
ok(say("car_ratings:we couldn't find that car's listing") === "We couldn't find that car's listing.", 'its refusals come through in words', say("car_ratings:we couldn't find that car's listing"));
// what the filter goes by is the fewest stars, never the most
ok(/l\.safety >= /.test(M) && !/l\.safety_top >= /.test(M), 'one that could be either of two is found by the lower');

// ---- Help and the terms: the link from a listing lands on them, the ratings' owner is credited as their licence asks (who,
// where, which licence, what we changed), and the fuel figures are only there once they're on listings
const help = (site = {}) => legalDoc('help', {}, { legalName: 'Tyrebiter', siteUrl: 'https://www.tyrebiter.com.au', ...site }).sections;
const mine = (site) => help(site).find(([id]) => id === CAR_RATINGS.aboutHref.split('#')[1])?.[2] || [];
const edition = MODELS && Number(/"edition": (\d{4})/.exec(M)?.[1]);
const from = mine().find(([q]) => q.startsWith('Where do the safety ratings come from'))?.[1] || '';
ok(CAR_RATINGS.aboutHref.startsWith('/help#h-') && mine().length >= 5, 'a listing links to its own section of Help', String(mine().length));
ok(edition > 2000 && from.includes(`${edition} edition`) && from.includes('Transport for NSW') && from.includes('opendata.transport.nsw.gov.au/data/dataset/used-car-safety-ratings')
  && from.includes('Creative Commons Attribution 3.0 Australia licence (creativecommons.org/licenses/by/3.0/au)') && from.includes('We match them'), 'credited as the licence asks, for the edition we show', from);
ok(!mine().some(([q, a]) => /fuel|green vehicle/i.test(q + a)) && mine({ fuel: true }).some(([q, a]) => q === 'What are the fuel figures on a car?' && a.includes('greenvehicleguide.gov.au')), 'fuel once it is connected');
ok([{}, { fuel: true }].every((site) => !/\[\[[a-z]/.test(JSON.stringify(help(site)))), 'no tag is ever shown');
const terms = JSON.stringify(legalDoc('terms', {}, {}).sections);
ok(terms.includes('<b>Car ratings.</b>') && terms.includes('not the condition of the car for sale'), 'and the terms say what a rating is');

console.log(`ratings: ${pass} passed, ${fails.length} failed`);
for (const x of fails) console.log(`FAIL: ${x}`);
process.exit(fails.length ? 1 : 0);
