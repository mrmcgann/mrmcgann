// New, a demonstrator or used, and the New Car Showroom (build 18; migration 168; src/lib/newOrUsed.ts, newCars.ts;
// docs/legal-basis.md section 122). This holds the lists, limits and refusals to the migration's, what each category can say,
// the search's filter and how it's read, the showroom's sums (a price only ever a whole one, with where it's for), the
// functions changed where they stand, the menus' settings, the sitemap, and who on our team can change any of it.
import fs from 'node:fs';
import * as N from '../../src/lib/newOrUsed.ts';
import * as S from '../../src/lib/newCars.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { cleanFilters, describeParts, FILTER_KEYS, FILTER_WORDS, filterGroups, parseQuery, searchChips } from '../../src/lib/search.ts';
import { BLANK_LISTING, detailFields, listingRow, partFacts, pickCondition, stepProblem } from '../../src/lib/listItem.ts';
import { cardFacts } from '../../src/lib/vehicles.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { STOCK_VALUES } from '../../src/lib/stockFile.ts';
import { MARKET_PAGES, readingSitemap, ROBOTS_DISALLOW } from '../../src/lib/sitemap.ts';
import { staffCanDo, staffCanOpen } from '../../src/lib/staffRoles.ts';
import { ARTICLE_LIMITS } from '../../src/lib/articles.ts';
import { LEGAL_DOCS, legalDoc, MARKET_TERMS_VERSION } from '../../src/content/marketplace.ts';
import { fnText, migration, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('000168_reviews_new_cars');
const words = (codes) => codes.map((c) => errorWords(c).text);

// ---------- the lists and limits, the database's ----------
const limits = JSON.parse(/select '(\{[^']*\})'::jsonb/.exec(fnText(sql, 'condition_limits'))[1]);
same('limits: the most a new one has on it', limits.km, N.NEW_KM_MAX);
same('limits: never asked', limits.never, N.NO_CONDITION);
same('words: each one as the database says it', [...fnText(sql, 'condition_word').matchAll(/when '(\w+)' then '([^']+)'/g)].map((m) => [m[1], m[2]]).sort(), [...N.CONDITIONS].sort());
ok('the table takes these three and nothing else', new RegExp(`lots_condition_check check \\(condition in \\(${N.CONDITIONS.map(([k]) => `'${k}'`).join(', ')}\\)\\)`).test(sql));
const raised = [...fnText(sql, 'lot_condition_rules').matchAll(/raise exception '(condition:(?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
same('refusals: every one, word for word', words(raised).sort(), Object.values(N.CONDITION_ERRORS).filter((x) => words(raised).includes(x)).sort());
ok('refusals: a demonstrator, one that\'s registered and one that\'s been driven', ['demo', 'registered', 'far'].every((k) => words(raised).includes(N.CONDITION_ERRORS[k])), words(raised));
ok('refusals: the limit in words is the limit', N.CONDITION_ERRORS.far.includes(N.NEW_KM_MAX.toLocaleString('en-AU')));

// ---------- what each category can say ----------
same('cars: a business has three, a private seller two', [N.conditionsFor('cars', true).map(([k]) => k), N.conditionsFor('cars', false).map(([k]) => k)], [['new', 'demo', 'used'], ['new', 'used']]);
same('parts: new or used, whoever sells them', [N.conditionsFor('car-parts', true).map(([k]) => k), N.conditionsFor('boat-parts', false).map(([k]) => k)], [['new', 'used'], ['new', 'used']]);
same('wrecked and specialist cars: never asked', N.NO_CONDITION.map((c) => [N.saysCondition(c), N.conditionsFor(c, true).length, N.conditionFrom(c)]), [[false, 0, ''], [false, 0, '']]);
same('the form starts with used, but parts are chosen', [N.conditionFrom('cars'), N.conditionFrom('boats'), N.conditionFrom('motorbike-gear'), N.conditionFrom('')], ['used', 'used', '', '']);
same('a card: a vehicle only when it\'s new or a demonstrator', [N.conditionTag('cars', 'used'), N.conditionTag('cars', 'demo'), N.conditionTag('trucks', 'new'), N.conditionTag('cars', null), N.conditionTag('car-parts', 'used')], [null, 'Demonstrator', 'New', null, 'Used']);
const say = (f, business = true) => N.conditionProblem({ category: 'cars', registration: 'unregistered', odometer: 20, ...f }, business);
same('new: never registered, and hardly driven', [say({ condition: 'new' }), say({ condition: 'new', registration: 'registered' }), say({ condition: 'new', odometer: '5,000' }), say({ condition: 'new', odometer: 5001 })],
  [null, N.CONDITION_ERRORS.registered, null, N.CONDITION_ERRORS.far]);
same('a demonstrator: a business\'s, registered or not, however far it\'s been', [say({ condition: 'demo', registration: 'registered', odometer: 9000 }), say({ condition: 'demo' }, false)], [null, N.CONDITION_ERRORS.demo]);
same('one that doesn\'t say is left as it is', [say({ condition: '' }), say({ condition: null }), say({ condition: 'mint' })], [null, null, N.CONDITION_ERRORS.none]);
ok('every category sells something with an answer, or is never asked', MARKET_CATEGORIES.every((c) => N.saysCondition(c) !== N.NO_CONDITION.includes(c)));

// ---------- Start a listing ----------
const form = (over) => ({ ...BLANK_LISTING, category: 'cars', kind: 'suv', suburb: 'Yatala', state: 'QLD', postcode: '4207', title: '2026 Bilby Outback GX', year: '2026', make: 'Bilby', model: 'Outback', odometer: '12', fuel: 'Petrol', transmission: 'Automatic', registration: 'unregistered',
  description: 'On the floor in Yatala, with the maker\'s warranty, the full service book, both keys and a tank of fuel. Come and drive it.', ...over });
same('the form asks for it first, with everything but wrecked and specialist cars', MARKET_CATEGORIES.filter((c) => detailFields(c)[0] !== 'condition').sort(), [...N.NO_CONDITION].sort());
same('a private seller\'s demonstrator is refused, a business\'s isn\'t', [stepProblem('details', form({ condition: 'demo' }), { business: false }), stepProblem('details', form({ condition: 'demo' }), { business: true })], [N.CONDITION_ERRORS.demo, null]);
same('it\'s kept as it\'s said, and not at all for a wrecked one', [listingRow(form({ condition: 'demo' })).condition, listingRow({ ...form({ condition: 'new' }), category: 'wrecked-cars' }).condition], ['demo', null]);
ok('a part\'s details say it, and a card says it of a car only when it\'s new or a demonstrator', partFacts({ category: 'car-parts', condition: 'new' }).some(([k, v]) => k === 'Condition' && v === 'New')
  && JSON.stringify(['new', 'demo', 'used'].map((condition) => cardFacts({ category: 'cars', condition, state: 'QLD' }).find((x) => x.icon === 'condition')?.text ?? null)) === '["New","Demonstrator",null]');
ok('a stock file says it the same three ways', N.CONDITIONS.every(([k]) => STOCK_VALUES.conditions[k]?.length), JSON.stringify(STOCK_VALUES.conditions));

// ---------- searching ----------
ok('the filter\'s one of the search\'s own', FILTER_KEYS.includes('cond') && cleanFilters({ cond: 'demo' }).cond === 'demo' && cleanFilters({ cond: 'mint' }).cond === undefined);
ok('Refine has it for cars and parts, never for wrecked ones', ['cars', 'boats', 'car-parts', undefined].every((c) => filterGroups(c).includes('cond')) && !filterGroups('wrecked-cars').includes('cond'), JSON.stringify(filterGroups('wrecked-cars')));
ok('its chip', searchChips({ cat: 'cars', cond: 'demo' }).some(([k, w]) => k === 'cond' && /emonstrator/.test(w)) && describeParts({ cond: 'new' }).length === 1 && !!FILTER_WORDS.condition);
const reads = (t) => { const { f } = parseQuery(t); return [f.cond ?? null, f.make ?? null, f.model ?? null]; };
same('read from what people type', ['new toyota hilux', 'brand new ranger', 'demo mazda cx-5', 'ex demo isuzu d-max', 'used toyota corolla', 'second hand hilux'].map((t) => reads(t)[0]), ['new', 'new', 'demo', 'demo', 'used', 'used']);
ok('and never out of a place or a make', parseQuery('hilux new south wales').f.cond === undefined && parseQuery('new south wales utes').f.cond === undefined && parseQuery('new holland tractor').f.cond === undefined,
  JSON.stringify(['hilux new south wales', 'new south wales utes', 'new holland tractor'].map((t) => parseQuery(t).f)));

// ---------- the functions changed where they stand ----------
const patched = [...sql.matchAll(/^ {4}\['public\.(\w+)\([^)]*\)', /gm)].map((m) => m[1]);
same('changed where they stand', [...new Set(patched)].sort(), ['fact_text', 'lot_corrections_log', 'queue_search_alerts', 'search_doc', 'search_pred']);
const later = writtenAgain([...new Set(patched)], file).filter((f) => !/condition/.test(read(`supabase/migrations/${f}`)));
ok('nothing after migration 168 writes them out again without it', later.length === 0, later.join(', '));
ok('one that doesn\'t say counts as used in the database and the search engine', (sql.match(/coalesce\(l?\.?condition, 'used'\)/g) || []).length >= 2 && /"cond"/.test(read('api/src/Tyrebiter.Api/Search/EngineQuery.cs')));

// ---------- the showroom ----------
same('its addresses', [S.showroomHref(), S.showroomHref('bilby'), S.showroomHref('bilby', 'outback'), S.showroomHref(null, 'outback')], ['/new-cars', '/new-cars/bilby', '/new-cars/bilby/outback', '/new-cars']);
same('what\'s here of one', [S.hereLine({ new: 3, demo: 1 }), S.hereLine({ new: 0, demo: 2 }), S.hereLine({ new: 1, demo: 0 }), S.hereLine({ new: 0, demo: 0 }), S.hereLine({ new: 1200, demo: 0 })],
  ['3 new, 1 demonstrator', '2 demonstrators', '1 new', 'None here right now', '1,200 new']);
same('its price: what one here asks, else a whole drive-away price with where it\'s for, else none',
  [S.fromLine({ here_from: 42990, from: 40990, state: 'QLD' }), S.fromLine({ from: 40990, state: 'QLD' }), S.fromLine({ from: 40990 }), S.fromLine({})], ['From $42,990 here', 'From $40,990 drive-away in QLD', null, null]);
same('how many models', [S.modelCount(1), S.modelCount(1200)], ['1 model', '1,200 models']);
const versions = { year: 2027, state: 'QLD', source: 'Sample Car Data', at: '2026-12-30T00:00:00Z', rows: [{ name: 'GX', price: 42990, fuel: 'Petrol', power_kw: 140 }, { name: 'Electric', fuel: 'Electric', power_kw: 230, range_km: 480 }] };
same('versions: the price first, each thing any of them says, and nothing made up', S.versionRows(versions), [
  { label: 'Drive-away price', key: 'price', cells: ['$42,990', 'Ask the dealer'] }, { label: 'Fuel', key: 'fuel', cells: ['Petrol', 'Electric'] },
  { label: 'Power', key: 'power_kw', cells: ['140 kW', '230 kW'] }, { label: 'Range', key: 'range_km', cells: [null, '480 km'] }]);
ok('versions: without a price there\'s no price row', S.versionRows({ rows: [{ name: 'GX', fuel: 'Petrol' }] })[0].key === 'fuel');
ok('versions: a price always says where, when and whose it is', ['Queensland', 'Sample Car Data', '30 December 2026', 'whole price'].every((w) => S.versionNote(versions, '30 December 2026', 'Queensland').includes(w))
  && !S.versionNote(versions, '30 December 2026', null).includes('rive-away'), S.versionNote(versions, '30 December 2026', 'Queensland'));
ok('versions: a price before on-road costs is never shown as one', !/plus on-?road|before on-?road/i.test(JSON.stringify(S.SHOWROOM_PAGE)));
const cleared = fnText(sql, 'new_cars_fresh');
ok('a data company\'s prices go by themselves once they\'re a week old', /interval '7 days'/.test(cleared)
  && ['new_cars_state', 'new_cars_home', 'new_cars_make', 'new_cars_model', 'new_cars_sitemap'].every((f) => fnText(sql, f).includes('new_cars_fresh()') && !/from new_car_models/.test(fnText(sql, f))));
ok('only what businesses list as new or a demonstrator is in it', /category = 'cars' and l\.condition in \('new', 'demo'\)/.test(fnText(sql, 'new_car_listings')));
// a hundred thousand cars for sale, and a make's page still asks for its own alone
ok('scale: its cars, and the used ones beside them, are found by the names in its addresses', ['lots_live_new_cars', 'lots_live_cars_named'].every((n) => sql.includes(`create index if not exists ${n} on public.lots (dealer_make_slug(make), dealer_make_slug(model)) where status = 'live' and category = 'cars'`)));
ok('scale: and what names them is one Postgres can look inside (it pins no search path)', ['new_car_listings', 'new_cars_fresh'].every((f) => /language sql stable as \$\$/.test(fnText(sql, f)) && /from public\./.test(fnText(sql, f))));

// ---------- choosing it on the form ----------
same('something new was never registered, so that\'s answered with it until they say otherwise', [
  pickCondition({ category: 'cars', registration: '' }, 'new'), pickCondition({ category: 'cars', registration: 'registered' }, 'new'), pickCondition({ category: 'cars', registration: '' }, 'demo'), pickCondition({ category: 'boats', registration: '' }, 'new'), pickCondition({ category: 'car-parts', registration: '' }, 'new')],
  [{ condition: 'new', registration: 'unregistered' }, { condition: 'new' }, { condition: 'demo' }, { condition: 'new' }, { condition: 'new' }]);

// ---------- our team's settings ----------
const set = fnText(sql, 'admin_new_cars_set');
same('the menu\'s settings, the database\'s', /v_show not in \(([^)]*)\)/.exec(set)[1].split(', ').map((x) => x.replaceAll("'", '')), S.SHOWROOM_SHOW.map(([k]) => k));
same('their refusals, word for word', words([...set.matchAll(/raise exception '(new_cars:(?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"))), Object.values(S.SHOWROOM_ERRORS));
ok('it starts by showing itself once there\'s something in it', /'new_cars', '\{"show": "auto"\}'/.test(sql));
ok('who changes them', staffCanOpen(['sales'], '/admin/new-cars') && staffCanOpen(['marketing'], '/admin/new-cars') && staffCanDo(['sales'], 'new-cars-set') && !staffCanDo(['support'], 'new-cars-set'));

// ---------- the sitemap ----------
const rows = { listings: [], stores: [], showroom: ['bilby/digger', 'bilby/outback', 'wombat/one'] };
same('sitemap: the showroom, each make and each model', readingSitemap(rows, 'https://t').map((e) => e.url), ['https://t/new-cars', 'https://t/new-cars/bilby', 'https://t/new-cars/wombat', 'https://t/new-cars/bilby/digger', 'https://t/new-cars/bilby/outback', 'https://t/new-cars/wombat/one']);
ok('sitemap: nothing while it isn\'t shown, or is a partner\'s', readingSitemap({ listings: [], stores: [], showroom: null }, 'https://t').length === 0 && readingSitemap({ listings: [], stores: [] }, 'https://t').length === 0
  && !MARKET_PAGES.some((p) => p.startsWith('/new-cars')) && !ROBOTS_DISALLOW.some((p) => '/new-cars'.startsWith(p)));

// ---------- the legal copy ----------
const docs = (site) => Object.fromEntries(Object.keys(LEGAL_DOCS).map((d) => [d, JSON.stringify(legalDoc(d, {}, { siteUrl: 'https://t', ...site }))]));
const shut = docs({}), open = docs({ reading: true, showroom: true });
ok('Help: what a demonstrator is comes first where its link goes, always', S.SHOWROOM_PAGE.aboutHref === '/help#h-new-cars' && [shut, open].every((x) => /"h-new-cars","New cars, and reviews and advice",\[\["What's a demonstrator\?/.test(x.help)));
ok('Help: the showroom only while ours is open, and the articles only once there are some', !/What's the New Car Showroom\?|Who writes the reviews/.test(shut.help) && /What's the New Car Showroom\?/.test(open.help) && /Who writes the reviews/.test(open.help)
  && !/Who writes the reviews/.test(docs({ showroom: true }).help) && !/What's the New Car Showroom\?/.test(docs({ reading: true }).help) && !/\[\[[a-z|]+\]\]/.test(shut.help + open.help + shut.privacy + open.privacy));
ok('Privacy: what reading an article tells anybody, once there are some', !/Reviews and advice/.test(shut.privacy) && /tells its writer or publisher nothing about you/.test(open.privacy));
ok('Help: a data company\'s prices are the whole price, and go once they\'re a week old', /the whole price for a private buyer in the state it names, on the day it says/.test(open.help) && /more than a week old/.test(open.help));
ok('Help: our guides are checked at least once a year, as our team\'s list asks', ARTICLE_LIMITS.checkDays === 365 && /checks each guide against the rules at least once a year/.test(open.help));
ok('seller terms: what new and a demonstrator mean, as the form says them', /New means it has never been registered and never been used/.test(shut['seller-terms']) && /never sold to anyone: only a business can list one/.test(shut['seller-terms'])
  && /never been registered and never used/.test(N.CONDITION_WORDS.hints.new) && /never sold to anyone/.test(N.CONDITION_WORDS.hints.demo));
ok('terms: the seller answers for it, and our articles aren\'t legal advice', /whether it’s new, a demonstrator or used/.test(shut.terms) && /not legal or financial advice/.test(shut['website-terms']));
ok('terms: their version is the database\'s', sql.includes(`"buyer_version": "${MARKET_TERMS_VERSION}", "seller_version": "${MARKET_TERMS_VERSION}"`));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
