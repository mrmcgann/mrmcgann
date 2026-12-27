// Searching near a place (migration 123; src/lib/places.ts; register section 71): a suburb or postcode and a distance, the
// way Australian sites search, beside the reference site's Location. The rules held to the database's and the API's, the words, the
// chips and saved names, "Nearest first" only with a place, the distance on a card, the places list's source and credit,
// and the legal copy saying so.
import fs from 'fs';
import * as P from '../../src/lib/places.ts';
import { CHIP_TAKES, GROUP_KEYS, cleanFilters, countedSearch, describe, groupValue, searchChips, sortsFor, toQueryString } from '../../src/lib/search.ts';
import { cardFacts } from '../../src/lib/vehicles.ts';
import { placeRows, placesSql } from '../../scripts/places-sql.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m123 = read('supabase/migrations/20261231000123_near_a_place.sql');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// the place: a suburb, its state and postcode, or a postcode alone
ok('near: a suburb as the suggestions write it', P.cleanNear('Toowoomba, QLD 4350') === 'Toowoomba, QLD 4350');
ok('near: tidied (spaces, the state in capitals)', P.cleanNear('  toowoomba ,   qld 4350 ') === 'toowoomba, QLD 4350', P.cleanNear('  toowoomba ,   qld 4350 '));
ok('near: a postcode alone', P.cleanNear('4350') === '4350' && P.cleanNear(' 4350 ') === '4350');
ok("near: GeoNames' own names", P.cleanNear('D’Aguilar, QLD 4514') === 'D’Aguilar, QLD 4514' && P.cleanNear("O'Connor, ACT 2602") === "O'Connor, ACT 2602"
  && P.cleanNear('No. 4 Branch, SA 5291') === 'No. 4 Branch, SA 5291');
ok('near: nothing else', [null, '435', '43500', 'Toowoomba', 'Toowoomba QLD 4350', 'Toowoomba, XX 4350', 'x, QLD 4350', '<b>, QLD 4350', 'a'.repeat(61) + ', QLD 4350']
  .every((v) => P.cleanNear(v ?? '') === null));
ok('the database reads every place the address can say (and more)', m123.includes("'^(?:([^,]{2,60}), (QLD|NSW|VIC|WA|SA|TAS|ACT|NT) )?([0-9]{4})$', 'i'"));

// the distances: the database's, the API's, and 50 km when none is chosen (eBay's)
ok('distances: 10, 25, 50, 100, 250 and 500 km', eq(P.NEAR_WITHIN.map(([k]) => k), ['10', '25', '50', '100', '250', '500']) && P.NEAR_DEFAULT === '50'
  && P.NEAR_WITHIN.every(([k, l]) => l === `Within ${k} km`));
ok('distances: the database offers the same, 50 when none', m123.includes(`when t in (${P.NEAR_WITHIN.map(([k]) => `'${k}'`).join(',')}) then t::int else ${P.NEAR_DEFAULT} end`));
ok('distances: the API has them', eq(JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).nearWithin, P.NEAR_WITHIN.map(([k]) => k)));
ok('near: in words', P.nearLine('Toowoomba, QLD 4350') === 'Within 50 km of Toowoomba, QLD 4350' && P.nearLine('4350', '100') === 'Within 100 km of 4350'
  && P.nearLine('4350', '75') === 'Within 50 km of 4350');

// the filters: kept, chipped and saved with the place; Refine's Location is the state or the place
let f = cleanFilters({ cat: 'cars', state: 'QLD', near: 'Toowoomba, QLD 4350', within: '25', sort: 'near', colour: 'red' });
ok('filters: the place and its distance kept, "Nearest first" too', f.near === 'Toowoomba, QLD 4350' && f.within === '25' && f.sort === 'near', JSON.stringify(f));
ok('filters: a distance without a place goes', eq(cleanFilters({ within: '25' }), {}) && eq(cleanFilters({ within: '75', near: '4350' }), { near: '4350' }));
ok('filters: in the address after the state', toQueryString(f) === 'cat=cars&state=QLD&near=Toowoomba%2C+QLD+4350&within=25&sort=near', toQueryString(f));
ok("a saved search's name says where", describe(f) === 'Cars · QLD · Within 25 km of Toowoomba, QLD 4350', describe(f));
ok('one chip for the place and its distance', eq(searchChips(f), [['state', 'QLD'], ['near', 'Within 25 km of Toowoomba, QLD 4350']]), JSON.stringify(searchChips(f)));
ok("its chip takes its distance with it", eq(CHIP_TAKES.near, ['near', 'within']));
ok("Refine's Location: the place, else the state, else everywhere", groupValue('state', f) === 'Within 25 km of Toowoomba, QLD 4350' && groupValue('state', { state: 'QLD' }) === 'Queensland'
  && groupValue('state', {}) === 'All locations' && eq(GROUP_KEYS.state.slice(0, 4), ['state', 'district', 'near', 'within'])); // (a district: migration 127)
ok('"Nearest first" only while a search is near a place', !sortsFor('cars').some(([k]) => k === 'near') && sortsFor('cars', true).at(-1)[0] === 'near'
  && sortsFor('car-parts', true).at(-1)[1] === 'Nearest first' && !sortsFor('car-parts').some(([k]) => k === 'near'));

// a card: how far it is, after where it is
ok('a card: "12 km away" after where', cardFacts({ category: 'cars', suburb: 'Highfields', state: 'QLD', distance: 11.5 })[0].text === 'Highfields QLD · 12 km away'
  && cardFacts({ category: 'cars', suburb: 'Highfields', state: 'QLD' })[0].text === 'Highfields QLD');
ok('distances in words', P.distanceLine(0) === 'Under 1 km away' && P.distanceLine(0.99) === 'Under 1 km away' && P.distanceLine(1) === '1 km away'
  && P.distanceLine(1061) === '1,061 km away' && P.distanceLine(null) === '' && P.distanceLine(-3) === '' && P.distanceLine(NaN) === '');
ok('a suggestion: the suburb, or a postcode on its own', P.placeLine({ name: 'Toowoomba', state: 'QLD', postcode: '4350', label: 'Toowoomba, QLD 4350' }) === 'Toowoomba, QLD 4350'
  && P.placeLine({ name: null, state: 'QLD', postcode: '4350', label: '4350' }) === 'Postcode 4350');

// the database: a public list nobody writes, each listing's point kept by it, the search and its alerts keep to the distance
ok('places: anyone reads them, nobody writes them', /create policy places_read on public\.places for select using \(true\)/.test(m123)
  && /revoke all on public\.places from public, anon, authenticated;\s*grant select on public\.places to anon, authenticated;/.test(m123));
ok("a listing's point: kept by the database, last of its before-triggers, put back if set another way",
  /create trigger zz_lot_place before insert or update on public\.lots/.test(m123) && /\(new\.suburb, new\.postcode, new\.lat, new\.lng\) is distinct from/.test(m123));
ok("where a search is near is the database's, never what's sent", m123.includes("- '_lot' - '_w' - '_o'"));
ok('the search keeps to the distance with the state (Location), a box of latitude first',
  /when 'state' then[\s\S]*if coalesce\(f->>'near', ''\) <> '' then[\s\S]*l\.lat between[\s\S]*earth_km\(l\.lat, l\.lng/.test(m123));
ok('nearest first, then featured', m123.includes("$o$earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric) asc nulls last, l.promo_rank desc, l.ends_at asc$o$"));
ok("saved searches' alerts keep to the distance, worked out once a sweep", /nearby as materialized[\s\S]*left join nearby nb on nb\.id = s\.id/.test(m123));
ok("the engine gets each listing's point", m123.includes("'location', case when l.lat is not null and l.lng is not null then jsonb_build_object('lat', l.lat, 'lon', l.lng) end"));
ok("the Earth's mean radius, the engine's own (its arc distance)", m123.includes('6371.0088 * 2 * asin('));
const engine = read('api/src/Tyrebiter.Api/Search/EngineQuery.cs');
ok("the engine: within the distance, nearest first, the index's point and version", engine.includes('["geo_distance"]') && engine.includes('["_geo_distance"]')
  && engine.includes('["location"] = T("geo_point")') && Number(/public const int IndexVersion = (\d+);/.exec(engine)?.[1]) >= 3);

// the places list: GeoNames' Australian postcodes, what we changed, credited
const sample = ['AU\t4006\tFortitude Valley\tQueensland\tQLD\tBrisbane\t31000\t\t\t-27.4564\t153.0349\t6',
  'AU\t4006\tFortitude Valley Bc\tQueensland\tQLD\tBrisbane\t31000\t\t\t-27.4474\t153.0335\t6',
  'AU\t4006\tFortitude valley\tQueensland\tQLD\tBrisbane\t31000\t\t\t-27.4564\t153.0349\t6',
  'AU\t2898\tLord Howe Island\tNew South Wales\tNSW\t\t\t\t\t-31.5279\t159.0683\t4',
  "AU\t4514\tD’Aguilar\tQueensland\tQLD\t\t\t\t\t-26.9859\t152.8074\t6", 'NZ\t6011\tWellington\tWellington\tWGN\t\t\t\t\t-41.28\t174.77\t4', 'AU\t999\tShort\tQueensland\tQLD\t\t\t\t\t-27\t153\t1'].join('\n');
const rows = placeRows(sample);
ok('places: the first of each name, postcode and state; mail centres marked; nothing outside Australia', rows.length === 4
  && rows.find((r) => r.name === 'Fortitude Valley Bc').po === true && rows.find((r) => r.name === 'Fortitude Valley').po === false, JSON.stringify(rows));
ok("places: written as the migration's rows", placesSql(rows).includes("('D’Aguilar','4514','QLD',-26.9859,152.8074,false)") && m123.includes("('Fortitude Valley Bc','4006','QLD',-27.4474,153.0335,true)"));
ok("places: the migration's list is GeoNames', made by the script, with what changed said", /GeoNames' Australian postcodes, under the Creative\s+--\s+Commons Attribution 4\.0 licence/.test(m123)
  && m123.split('\n').filter((l) => /^\('/.test(l)).length > 18000);

// never counted: what a search counts as (Insights, the dealer dashboard) leaves the place out, on both websites, and Help
// and Privacy say so, with GeoNames credited
const near = cleanFilters({ cat: 'cars', state: '', near: 'Toowoomba, QLD 4350', within: '25', max: '40000', q: 'turbo' });
ok('counted: the filters in words, never the place searched near or the words typed', countedSearch(near) === countedSearch({ cat: 'cars', max: '40000' })
  && !/Toowoomba|4350|km|turbo/.test(countedSearch(near)) && countedSearch(near) !== '', countedSearch(near));
ok('counted: both websites count a search with it', /counters\.search\(q, n\)/.test(read('web/src/app/pages/search.ts')) && /const q = countedSearch\(r\.filters\)/.test(read('web/src/app/pages/search.ts'))
  && /const described = countedSearch\(f\)/.test(read('src/app/auctions/AuctionsClient.tsx')));
const legal = read('src/content/marketplace.ts');
const { MARKET_HELP } = await import('../../src/content/marketplace.ts');
const answer = MARKET_HELP.flatMap(([, , qs]) => qs).find(([q]) => q === 'How do I find listings near me?')?.[1] ?? '';
ok('help: how to search near a place, as the crow flies, never kept unless saved', /as the crow flies/.test(answer) && /unless you save the search/.test(answer) && /10 to 500 km; 50 km until you choose/.test(answer), answer);
ok("help: the list credited as its licence asks (GeoNames, where it's from, the licence and its address, what we changed)", /GeoNames' postal codes \(download\.geonames\.org\/export\/zip\)/.test(answer)
  && /Creative Commons Attribution 4\.0 licence \(creativecommons\.org\/licenses\/by\/4\.0\)/.test(answer) && /we removed duplicates/.test(answer), answer);
// every website and app shows Help's answers as text, so an answer never holds markup (a link would show as its tags)
ok('help: every answer is plain text', MARKET_HELP.every(([, , qs]) => qs.every(([q, a]) => !/<[a-z/]/i.test(q + a))));
ok('privacy: the place searched near is never counted', /never the words you type or the place you search near/.test(legal));

console.log(`places: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
