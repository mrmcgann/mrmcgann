// Search bar parser and suggestions: node --experimental-strip-types tests/unit/search.test.mjs
import { parseQuery, suggest, cleanFilters, describe, toQueryString, asTyped, plainWords, isAsTyped, filtersFromParams } from '../../src/lib/search.ts';
import { searchHeading, searchChips, filterGroups, filterMakes, filterModels, filterCount, filterYears, chipTakes, CATEGORY_CLEARS, FILTER_WORDS, FILTER_KMS, FILTER_BIG_KMS, BIG_KM_CATEGORIES, sortsFor, saveLabel, filterTypeTitle, SORTS, VEHICLE_SORTS } from '../../src/lib/search.ts';
import { versionOlder, UPDATE_WORDS, STORE_FALLBACK } from '../../src/lib/appConfig.ts';
import { specLine, cardFacts, CATEGORIES, CATEGORY_GROUPS, CAT, PARTS_CATEGORIES, groupCats } from '../../src/lib/vehicles.ts';

let pass = 0, fail = 0;
const sortObj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortObj(o[k])])) : o);
const eq = (a, b) => JSON.stringify(sortObj(a)) === JSON.stringify(sortObj(b));
function t(q, expect) {
  const { f } = parseQuery(q);
  const got = Object.fromEntries(Object.keys(expect).map((k) => [k, f[k]]));
  const extra = Object.keys(f).filter((k) => !(k in expect));
  if (eq(got, expect) && !extra.length) pass++; else { fail++; console.log('FAIL', JSON.stringify(q), '\n  want', JSON.stringify(expect), '\n  got ', JSON.stringify(f)); }
}
t('hilux', { make: 'Toyota', model: 'HiLux', cat: 'cars' });
t('Toyota Hilux SR5 under 30k qld diesel', { make: 'Toyota', model: 'HiLux', cat: 'cars', max: '30000', state: 'QLD', fuel: 'diesel', q: 'sr5' });
t('land cruiser 79 series', { make: 'Toyota', model: 'LandCruiser 70', cat: 'cars' });
t('landcruiser', { make: 'Toyota', model: 'LandCruiser', cat: 'cars' });
t('prado 2015-2018', { make: 'Toyota', model: 'LandCruiser Prado', cat: 'cars', ymin: '2015', ymax: '2018' });
t('ford ranger', { make: 'Ford', model: 'Ranger', cat: 'cars' });
t('ranger', { q: 'ranger' });
t('cx-5 automatic', { make: 'Mazda', model: 'CX-5', cat: 'cars', trans: 'auto' });
t('mazda 3 hatch', { make: 'Mazda', model: 'Mazda3', cat: 'cars', type: 'hatch' });
t('toyota 86', { make: 'Toyota', model: '86', cat: 'cars' });
t('porsche 911', { make: 'Porsche', model: '911', cat: 'cars' });
t('dual cab ute 4x4 under $25,000', { cat: 'cars', type: 'ute', drive: '4WD', max: '25000' });
t('motorbike', { cat: 'motorbikes' });
t('lams bike under 5k', { cat: 'motorbikes', lams: '1', max: '5000' });
t('250cc dirt bike', { cat: 'motorbikes', type: 'dirt', ccmin: '225', ccmax: '275' });
t('harley fat boy', { make: 'Harley-Davidson', model: 'Fat Boy', cat: 'motorbikes' });
t('yamaha mt-07', { make: 'Yamaha', model: 'MT-07', cat: 'motorbikes' });
t('jayco pop top sleeps 4', { make: 'Jayco', cat: 'caravans', type: 'pop-top', berths: '4' });
t('caravan under 6m', { cat: 'caravans', lenmax: '6' });
t('caravan sleeps 4 qld', { cat: 'caravans', berths: '4', state: 'QLD' });
t('motorhome nsw', { cat: 'caravans', type: 'motorhome', state: 'NSW' });
t('tinny', { cat: 'boats', type: 'tinny' });
t('jet ski under 10k', { cat: 'boats', type: 'jet-ski', max: '10000' });
t('5m boat', { cat: 'boats', lenmin: '4.3', lenmax: '5.8' });
t('tipper car licence', { cat: 'trucks', type: 'tipper', lic: 'C' });
t('isuzu npr tipper', { make: 'Isuzu', model: 'NPR', cat: 'trucks', type: 'tipper' });
t('prime mover', { cat: 'trucks', type: 'prime-mover' });
t('kenworth t909', { make: 'Kenworth', model: 'T909', cat: 'trucks' });
t('mini excavator', { cat: 'machinery', type: 'excavator' });
t('mini cooper', { make: 'Mini', model: 'Cooper', cat: 'cars' });
t('kubota tractor under 2000 hours', { make: 'Kubota', cat: 'machinery', type: 'tractor', hrs: '2000' });
t('forklift', { cat: 'machinery', type: 'forklift' });
t('box trailer', { cat: 'trailers', type: 'box' });
t('horse float', { cat: 'horse-floats' });
t('car trailer', { cat: 'trailers', type: 'car' });
t('toyota coaster', { make: 'Toyota', model: 'Coaster', cat: 'buses' });
t('2015 corolla', { make: 'Toyota', model: 'Corolla', cat: 'cars', ymin: '2015', ymax: '2015' });
t('corolla after 2015', { make: 'Toyota', model: 'Corolla', cat: 'cars', ymin: '2015' });
t('corolla under 100,000km', { make: 'Toyota', model: 'Corolla', cat: 'cars', km: '100000' });
t('low km hatch', { cat: 'cars', type: 'hatch', km: '100000' });
t('car under 5000', { cat: 'cars', max: '5000' });
t('first car 3k-6k', { cat: 'cars', min: '3000', max: '6000', q: 'first' });
t('cars brisbane', { cat: 'cars', state: 'QLD' });
t('silver commodore', { make: 'Holden', model: 'Commodore', cat: 'cars', q: 'silver' });
t('no reserve ute', { cat: 'cars', type: 'ute', nores: '1' });
t('buy now', { buynow: '1' });
t('ending today', { ending: 'today' });
t('electric', { fuel: 'electric' });
t('tesla model 3', { make: 'Tesla', model: 'Model 3', cat: 'cars' });
t('vw golf gti', { make: 'Volkswagen', model: 'Golf', cat: 'cars', q: 'gti' });
t('gti', { make: 'Volkswagen', model: 'Golf', cat: 'cars', q: 'gti' });
t('xr6 turbo', { make: 'Ford', model: 'Falcon', cat: 'cars', q: 'xr6 turbo' });
t('merc sprinter', { make: 'Mercedes-Benz', model: 'Sprinter', cat: 'cars' });
t('10432', { q: '10432' });
t('lot 10432', { q: '10432' });
t('toowoomba', { q: 'toowoomba' });
t('', {});
t('   ', {});
t('$%^&*', {});
t('lexus is', { make: 'Lexus', model: 'IS', cat: 'cars' });
t('ute in perth', { cat: 'cars', type: 'ute', state: 'WA' });
t('northern territory', { state: 'NT' });
t('hiace van', { make: 'Toyota', model: 'HiAce', cat: 'cars', type: 'van' });
t('d-max', { make: 'Isuzu', model: 'D-Max', cat: 'cars' });
t('bt50 manual', { make: 'Mazda', model: 'BT-50', cat: 'cars', trans: 'manual' });
t('triton or navara', { make: 'Mitsubishi', model: 'Triton', cat: 'cars', q: 'navara' });

// clean filters
const c = cleanFilters({ cat: 'spaceships', min: 'abc', ymin: '2015', state: 'qld', trans: 'Auto', sort: 'featured', body: 'Tipper', junk: 'x' });
if (eq(c, { ymin: '2015', state: 'QLD', trans: 'auto', q: 'Tipper' })) pass++; else { fail++; console.log('FAIL cleanFilters', JSON.stringify(c)); }
// "featured" is the default order (migration 47), so it's dropped; "ending" (closing soonest whatever the package) is kept
const c2 = cleanFilters({ sort: 'ending' });
if (eq(c2, { sort: 'ending' })) pass++; else { fail++; console.log('FAIL cleanFilters keeps ending', JSON.stringify(c2)); }
const qs = toQueryString({ make: 'Toyota', model: 'HiLux', max: '30000' });
if (qs === 'make=Toyota&model=HiLux&max=30000') pass++; else { fail++; console.log('FAIL toQueryString', qs); }
const d = describe({ make: 'Toyota', model: 'HiLux', max: '30000', state: 'QLD', fuel: 'diesel' });
if (d === 'Toyota HiLux · Under $30,000 · Diesel · QLD') pass++; else { fail++; console.log('FAIL describe', d); }

// suggestions
function s(q, want, n = 4) {
  const got = suggest(q, { makes: { Toyota: 40 }, models: { 'Toyota|HiLux': 12 }, cats: { motorbikes: 9 } }).slice(0, n).map((x) => x.label);
  if (want.every((w) => got.includes(w))) pass++; else { fail++; console.log('FAIL suggest', JSON.stringify(q), '\n  want', want, '\n  got ', got); }
}
s('hil', ['Toyota HiLux']);
s('toyota h', ['Toyota HiLux', 'Toyota HiAce']);
s('moto', ['Motorbikes', 'Motorbike helmets & clothing', 'Motorbike parts & accessories']);
s('jet', ['Jet ski']);
s('hilux under 30k', ['Toyota HiLux · Under $30,000']);
s('10432', ['Go to listing #10432'], 2);
s('queens', ['Queensland']);
s('carav', ['Caravans & motorhomes']);
// only what the marketplace sells: a HiLux is a car (as the reference site lists it), the ute kinds are the car's, and the
// categories and makes it doesn't sell aren't suggested
const hx = suggest('hilux').find((x) => x.label === 'Toyota HiLux');
if (hx && hx.sub === 'Cars' && hx.f.cat === 'cars' && hx.href === '/auctions?cat=cars&make=Toyota&model=HiLux') pass++; else { fail++; console.log('FAIL a HiLux is a car', JSON.stringify(hx)); }
const dual = suggest('dual')[0];
if (dual && dual.label === 'Ute' && dual.f.cat === 'cars' && dual.f.type === 'ute') pass++; else { fail++; console.log('FAIL dual cab is a ute', JSON.stringify(dual)); }
const offered = ['utes', 'van', 'mach', 'excav', 'forkl', 'caterp', 'bobc', 'kubo'].flatMap((q) => suggest(q));
if (!offered.some((x) => ['utes', 'vans', 'machinery'].includes(x.f.cat) || ['Utes & 4x4', 'Vans', 'Machinery'].includes(x.sub) || x.label.startsWith('Caterpillar'))) pass++;
else { fail++; console.log('FAIL suggests what the marketplace does not sell', JSON.stringify(offered.filter((x) => ['utes', 'vans', 'machinery'].includes(x.f.cat)))); }
if (suggest('hilu').at(-1)?.label === 'Search all listings for “hilu”') pass++; else { fail++; console.log('FAIL the keyword line', JSON.stringify(suggest('hilu').at(-1))); }
// stores by name (migration 66; the reference site: "your Store name appears in autosuggest"): at most two, after the rest, before the keyword line
{
  const stores = [{ slug: 'bea-trucks', name: 'Bea Trucks', n: 12 }, { slug: 'hilux-heaven', name: 'HiLux Heaven', n: 3 }, { slug: 'hilux-hub', name: 'Hilux Hub', n: 0 }, { slug: 'hilux-house', name: 'Hilux House', n: 5 }];
  const bea = suggest('bea tr', { stores });
  const shop = bea.find((x) => x.kind === 'store');
  const hil = suggest('hilu', { stores });
  const kinds = hil.map((x) => x.kind);
  const checks = [
    ['a store by its name, with what it has live, to its page', shop && shop.label === 'Bea Trucks' && shop.sub === 'Store' && shop.count === 12 && shop.href === '/stores/bea-trucks'],
    ['two stores at most, after the rest and before the keyword line', kinds.filter((k) => k === 'store').length === 2 && kinds.at(-1) === 'keyword' && kinds.lastIndexOf('store') === kinds.length - 2 && hil.length <= 9],
    ['no stores without their list, and none that don\'t match', !suggest('bea tr').some((x) => x.kind === 'store') && !suggest('zz top', { stores }).some((x) => x.kind === 'store')],
    ['a short list keeps a place for the rest', suggest('hilu', { stores }, 2).filter((x) => x.kind === 'store').length === 0 && suggest('hilu', { stores }, 3).filter((x) => x.kind === 'store').length === 1
      && suggest('hilu', { stores }, 3)[0].label === 'Toyota HiLux'],
  ];
  for (const [what, good] of checks) { if (good) pass++; else { fail++; console.log('FAIL stores:', what); } }
}
const hl = suggest('hilux under 30k qu').find((x) => x.label === 'Queensland');
if (hl && hl.f.make === 'Toyota' && hl.f.max === '30000' && hl.f.state === 'QLD') pass++; else { fail++; console.log('FAIL suggestion keeps earlier words', JSON.stringify(hl)); }

// spec lines
const sl = [specLine({ category: 'motorbikes', odometer: 12000, engine_cc: 689, lams: true }), specLine({ category: 'boats', kind: 'tinny', length_m: 4.2, hours: 140 }), specLine({ category: 'cars', odometer: 1000, transmission: 'Auto', fuel: 'Petrol' }),
  // new or a demonstrator, said first (migration 168); used is never said, and a part's card says its own
  specLine({ category: 'cars', condition: 'new', odometer: 38, transmission: 'Automatic' }), specLine({ category: 'trucks', condition: 'demo', odometer: 2900 }), specLine({ category: 'cars', condition: 'used', odometer: 5 }), specLine({ category: 'car-parts', condition: 'new' })];
if (eq(sl, ['12,000 km · 689 cc · LAMS', 'Tinny · 4.2 m · 140 hrs', '1,000 km · Auto · Petrol', 'New · 38 km · Automatic', 'Demonstrator · 2,900 km', '5 km', ''])) pass++; else { fail++; console.log('FAIL specLine', sl); }

// speed: the parser runs on every keystroke
const t0 = performance.now(); for (let i = 0; i < 2000; i++) { parseQuery('toyota hilux sr5 dual cab 4x4 under 30k in qld diesel auto 2015-2020'); suggest('toyota hil'); }
const ms = (performance.now() - t0) / 2000;
if (ms < 2) pass++; else { fail++; console.log('FAIL too slow per keystroke', ms.toFixed(2), 'ms'); }

// The menus group the categories (header and the phone sheet). Browsing only: a search still filters on one
// category, so every category has to appear in exactly one group or it becomes unreachable from the menus.
{
  const listed = CATEGORY_GROUPS.flatMap((g) => g.cats);
  const missing = CATEGORIES.map((c) => c.key).filter((k) => !listed.includes(k));
  const twice = listed.filter((k, i) => listed.indexOf(k) !== i);
  const unknown = listed.filter((k) => !CAT[k]);
  if (!missing.length) pass++; else { fail++; console.log('FAIL categories missing from every menu group:', missing.join(', ')); }
  if (!twice.length) pass++; else { fail++; console.log('FAIL categories in more than one menu group:', twice.join(', ')); }
  if (!unknown.length) pass++; else { fail++; console.log('FAIL menu group names a category that does not exist:', unknown.join(', ')); }
  const labelled = CATEGORY_GROUPS.every((g) => g.label && g.key && groupCats(g).length === g.cats.length);
  if (labelled) pass++; else { fail++; console.log('FAIL a menu group has no label, no key, or a category that did not resolve'); }
}

// The results page's heading and chips, and the filter panel's rules (both websites and both apps: the API sends the
// heading and the chips with each page; the apps run filterGroups(), filterMakes() and filterModels() themselves, held by
// tests/fixtures/words/app.json)
{
  const ok = (cond, what) => { if (cond) pass++; else { fail++; console.log('FAIL', what); } };
  ok(searchHeading({ make: 'Toyota', model: 'HiLux', q: 'sr5', cat: 'cars' }) === 'Toyota HiLux for sale', 'the heading is the make and model first, "for sale" as the reference site words it');
  ok(searchHeading({ q: 'bull bar', cat: 'car-parts' }) === 'Results for “bull bar”', 'then the words searched for');
  ok(searchHeading({ cat: 'boats' }) === 'Boats & marine for sale', 'then the category');
  ok(searchHeading({ cat: 'cars', cond: 'new' }) === 'New cars for sale' && searchHeading({ make: 'Toyota', model: 'HiLux', cond: 'demo', cat: 'cars' }) === 'Demonstrator Toyota HiLux for sale' && searchHeading({ cat: 'caravans', cond: 'used' }) === 'Used caravans & motorhomes for sale' && searchHeading({ cond: 'new' }) === 'Everything for sale', 'only new, demonstrators or used says so first (migration 168)');
  ok(searchHeading({ cat: 'cheap' }) === 'Everything for sale' && searchHeading({ sort: 'ending' }) === 'Closing soon' && searchHeading({ sort: 'newest' }) === 'Just listed', 'then what the order shows');
  ok(JSON.stringify(searchChips({ cat: 'cars', q: 'x', sort: 'ending', make: 'Toyota', max: '30000', nores: '1' })) === JSON.stringify([['make', 'Toyota'], ['max', 'Under $30,000'], ['nores', 'No reserve']]),
    'chips are the filters in order, never the category, the order or the words typed');
  ok(JSON.stringify(searchChips({ wo: 'nope' })) === JSON.stringify([['wo', 'nope']]), 'a chip with no words of its own shows its value');
  ok(JSON.stringify(chipTakes('make')) === JSON.stringify(['make', 'model']) && JSON.stringify(chipTakes('max')) === JSON.stringify(['max']), 'a make chip takes its model with it');
  ok(['type', 'km', 'hrs', 'lams', 'lic'].every((k) => CATEGORY_CLEARS.includes(k)) && !CATEGORY_CLEARS.includes('make') && !CATEGORY_CLEARS.includes('state'), 'changing the category clears only what some categories have');
  const parts = filterGroups('car-parts');
  ok(!parts.includes('year') && !parts.includes('kms') && parts.includes('price') && parts.includes('auction'), 'parts have no year or kilometres');
  ok(PARTS_CATEGORIES.every((c) => filterGroups(c).includes('make')), 'parts and gear: what they suit, or their own brand (migration 155)');
  ok(filterGroups('trucks').includes('lic') && !filterGroups('trucks').includes('cc') && filterGroups('motorbikes').includes('cc'), 'trucks ask the licence, bikes the engine size');
  ok(filterGroups('boats').includes('hours') && !filterGroups('boats').includes('kms'), 'boats count engine hours');
  ok(!filterGroups('buses').includes('drive') && filterGroups(null).includes('drive'), 'drive only where the category has it');
  ok(!filterGroups('trailers').includes('fuel') && !filterGroups('caravans').includes('fuel'), 'nothing to fuel on a trailer');
  ok(BIG_KM_CATEGORIES.includes('trucks') && FILTER_BIG_KMS.at(-1)[1] === 'Under 1,500,000 km' && FILTER_KMS[0][1] === 'Under 10,000 km', 'kilometres to suit');
  const facets = { makes: { Toyota: 5, Ford: 5, Isuzu: 9 }, models: { 'Toyota|HiLux': 3, 'Toyota|Corolla': 3, 'Ford|Ranger': 5 } };
  const makes = filterMakes({ cat: 'cars' }, facets);
  ok(makes.slice(0, 3).join() === 'Isuzu,Ford,Toyota' && makes.indexOf('Mazda') > 2, 'makes: most listed first, ties A to Z, then the rest A to Z');
  ok(filterMakes({ cat: 'cars', make: 'Zzz' }, null)[0] === 'Zzz', 'the make chosen is always there');
  ok(filterModels({ cat: 'cars', make: 'toyota' }, facets).slice(0, 2).join() === 'Corolla,HiLux', 'models: most listed first, ties A to Z');
  ok(filterModels({}, facets).length === 0, 'no models without a make');
  ok(filterCount(null) === '' && filterCount(1234) === ' (1,234)', 'counts beside a choice');
  ok(filterYears(2026)[0][0] === '2027' && filterYears(2026).length === 45, 'years from next year back');
  // a result card's facts, the reference site's row under the title
  const facts = (l) => cardFacts(l).map((f) => `${f.icon}:${f.text}`).join('|');
  ok(facts({ category: 'cars', suburb: 'Dandenong', state: 'VIC', kind: 'ute', odometer: 142000, fuel: 'Diesel', transmission: 'Auto', engine_cc: 3200, registration: 'registered' })
    === 'place:Dandenong VIC|odometer:142,000 km|fuel:Diesel|gearbox:Auto|engine:3,200 cc', "a car's facts: where, kilometres, fuel, gearbox and engine, never its body");
  ok(cardFacts({ category: 'cars', kind: 'ute', odometer: 142000, fuel: 'Diesel' }, true).map((f) => f.text).join('|') === 'Ute|142,000 km|Diesel', "on the listing's own page, a car's body too");
  ok(facts({ category: 'boats', suburb: 'Hobart', state: 'TAS', hours: 320, length_m: 5.2, odometer: 9 }) === 'place:Hobart TAS|hours:320 hrs|length:5.2 m', 'a boat has hours and length, never kilometres');
  ok(facts({ category: 'trailers', suburb: 'Dubbo', state: 'NSW', kind: 'box', gvm_kg: 750, registration: 'unregistered' }) === 'place:Dubbo NSW|kind:Box trailer|weight:ATM 750 kg|plates:Unregistered', "a trailer's ATM, and unregistered");
  ok(facts({ category: 'car-parts', suburb: 'Perth', state: 'WA', condition: 'used' }) === 'place:Perth WA|condition:Used', "a part's condition");
  ok(facts({ category: 'motorbikes', lams: true, engine_cc: 660 }) === 'engine:660 cc|lams:LAMS approved' && facts({ category: 'cars', lams: true }) === '', 'LAMS only where it means something');
  ok(FILTER_WORDS.show(1) === 'View 1 result' && FILTER_WORDS.show(1234) === 'View 1,234 results' && FILTER_WORDS.show(null) === 'View results', 'the show button, in the reference site\'s words');
  ok(FILTER_WORDS.count(1) === 'Showing 1 result' && FILTER_WORDS.count(74105) === 'Showing 74,105 results', 'the count, in the reference site\'s words');
  // Refine: the reference site's order for each kind of category, and the orders only a vehicle has
  ok(JSON.stringify(filterGroups('cars').slice(0, 6)) === JSON.stringify(['category', 'state', 'make', 'year', 'price', 'type']), "a car's Refine starts as the reference site's");
  ok(filterGroups('car-parts').every((g) => !['year', 'kms', 'trans', 'fuel', 'rego', 'wo'].includes(g)) && filterGroups('car-parts').includes('how'), 'a part has no vehicle filters, but a listing type');
  ok(!filterGroups('boats').includes('trans') && !filterGroups('boats').includes('wo') && filterGroups('boats').includes('hours'), 'a boat has hours, no gearbox and no write-off history');
  ok(sortsFor('car-parts').every(([k]) => !VEHICLE_SORTS.includes(k)) && sortsFor('cars').length === SORTS.length - 1 && sortsFor('cars', true).length === SORTS.length, 'a part is never sorted by year or kilometres (and Nearest first only near a place)');
  ok(saveLabel({ cat: 'cars' }) === 'Save this category' && saveLabel({ cat: 'cars', sort: 'price' }) === 'Save this category' && saveLabel({ cat: 'cars', make: 'Ford' }) === 'Save this search' && saveLabel({ q: 'tinny' }) === 'Save this search', 'Save this category, or this search');
  ok(filterTypeTitle('cars') === 'Body style' && filterTypeTitle('motorbikes') === 'Style' && filterTypeTitle('boats') === 'Type', "the type group's name");
  ok(versionOlder('1.0.0', '1.0.1') && !versionOlder('1.10.0', '1.9.9') && !versionOlder('1.2', '1.2.0') && versionOlder('', '1.0.0'), 'an older version is older');
  ok(UPDATE_WORDS.button === 'Update Tyrebiter' && STORE_FALLBACK.ios.includes('tyrebiter') && !STORE_FALLBACK.ios.includes('super'), 'the update screen names Tyrebiter');
}

// typed searches (register section 123): more than one of a kind, about how much, and words in quotes searched for as they are
{
  const ok = (good, what, got) => { if (good) pass++; else { fail++; console.log('FAIL', what, got === undefined ? '' : JSON.stringify(got)); } };
  t('tippers', { cat: 'trucks', type: 'tipper' });
  t('tinnies', { cat: 'boats', type: 'tinny' });
  t('sedans under 10k', { cat: 'cars', type: 'sedan', max: '10000' });
  t('hilux around 30k', { cat: 'cars', make: 'Toyota', model: 'HiLux', min: '24000', max: '36000' });
  t('around 2015', { ymin: '2015', ymax: '2015' });
  t('truck about 6 tonne', { cat: 'trucks', q: 'about 6 tonne' });
  t('"supreme"', { q: '"supreme"' });
  t('\u201cHot  Rod\u201d', { q: '"Hot Rod"' });
  t('supreme', { cat: 'caravans', make: 'Supreme' });
  ok(asTyped(' a "b"  c ') === '"a b c"' && plainWords('"a b"') === 'a b' && plainWords('a "b"') === 'a "b"' && isAsTyped('\u201ca\u201d') && !isAsTyped('""') && !isAsTyped('a'), 'words in quotes, and without them');
  ok(asTyped('x'.repeat(200)).length === 80 && cleanFilters({ q: asTyped('x'.repeat(200)) }).q.endsWith('"'), 'an address keeps both quotes, however long the words');
  ok(searchHeading({ q: '"supreme"' }) === 'Results for \u201csupreme\u201d' && describe({ q: '"supreme"' }) === '\u201csupreme\u201d', 'and they are said back once', [searchHeading({ q: '"supreme"' }), describe({ q: '"supreme"' })]);
  ok(eq(filtersFromParams(new URLSearchParams({ q: '"mini"', cat: 'cars' })), { q: '"mini"', cat: 'cars' }), 'an address with words in quotes is left as it is');
  // the last line of the search bar is the words themselves: the only way to find a polish called Supreme
  const last = suggest('supreme').at(-1);
  ok(last.kind === 'keyword' && last.label === 'Search all listings for \u201csupreme\u201d' && last.href === '/auctions?q=%22supreme%22', 'the words themselves, in quotes', last);
  ok(!suggest('hilux under 30k').some((x) => x.kind === 'keyword'), 'never for a price: no title says it');
  ok(suggest('hilu').at(-1).href === '/auctions?q=hilu', 'and plain when nothing was read out of them');
  const red = suggest('red hilux').find((x) => x.kind === 'model' || x.kind === 'smart');
  ok(red.f.q === '"red"' && red.href.includes('q=%22red%22'), "words the reader didn't place are never read again", red);
}

console.log(`\n${pass} passed, ${fail} failed (parse + suggest ${ms.toFixed(2)} ms per keystroke)`);
process.exit(fail ? 1 : 0);
