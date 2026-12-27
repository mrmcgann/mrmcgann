// Parts and gear (migration 155; register section 106): motorbike parts, motorbike helmets and clothing, and boat parts
// beside car parts and car stereos. The website's lists, the database's, the API's and both apps' name the same
// categories; each is listed, searched and paid for as a part; and the words are about whatever it is.
import fs from 'fs';
import { CAT, CATEGORY_GROUPS, GOES_WITH, OWN_BRAND, PARTS_CATEGORIES } from '../../src/lib/categories.ts';
import { DISCOVER_ORDER, HOME_TILES, MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { PARTS_SUIT, PART_BRANDS, makesFor, modelsFor } from '../../src/lib/vehicles.ts';
import { canAsk, canBuyOnly, detailFields, isPartsCategory, isRoadVehicle, ownBrand, partFacts, partRows, saleKindsFor } from '../../src/lib/listItem.ts';
import { bandLabel, isParts, lotBand, PARTS_BAND } from '../../src/lib/listingPlans.ts';
import { alsoSee, filterAnyMake, filterGroups, filterMakeTitle, filterMakes, filterModels, parseQuery, quickGroups, quickKinds, sortsFor, FILTER_WORDS, QUICK_KINDS, SHIP_FILTER_CATEGORIES } from '../../src/lib/search.ts';
import { TITLE_EXAMPLES, partAsks } from '../../src/lib/sellWords.ts';
import { certNeeded } from '../../src/lib/transfer.ts';
import { DEALER_TYPES } from '../../src/lib/dealerDirectory.ts';
import { describeTagsFor } from '../../src/lib/describe.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, MARKET_SELLER_TERMS, MARKET_TERMS } from '../../src/content/marketplace.ts';
import { readTitle } from '../../src/lib/titleCategory.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NEW = ['motorbike-parts', 'motorbike-gear', 'boat-parts'];

// ---- the lists
ok('five of them, in the order members read them', same(PARTS_CATEGORIES, ['car-parts', 'motorbike-parts', 'motorbike-gear', 'boat-parts', 'car-stereos']));
ok('each is sold here, once, right after Car parts', NEW.every((c) => MARKET_CATEGORIES.includes(c)) && same(DISCOVER_ORDER.slice(3, 7), ['car-parts', ...NEW]));
ok('named the way the reference site names them, and what one is called', CAT['motorbike-parts'].label === 'Motorbike parts & accessories' && CAT['motorbike-gear'].label === 'Motorbike helmets & clothing'
  && CAT['boat-parts'].label === 'Boat parts & accessories' && CAT['motorbike-gear'].one === 'item' && CAT['boat-parts'].one === 'boat part');
ok('each has its own picture and kinds, an "other" last', NEW.every((c) => CAT[c].kinds.length >= 11 && CAT[c].kinds.at(-1)[0] === 'other') && new Set(PARTS_CATEGORIES.map((c) => CAT[c].silhouette)).size === 5);
ok('kinds: each key and name once', PARTS_CATEGORIES.every((c) => new Set(CAT[c].kinds.map(([k]) => k)).size === CAT[c].kinds.length && new Set(CAT[c].kinds.map(([, l]) => l)).size === CAT[c].kinds.length));
ok('the menus keep them together', same([...CATEGORY_GROUPS.find((g) => g.key === 'parts').cats].sort(), [...PARTS_CATEGORIES].sort()));
ok('the home page keeps the reference site\'s six tiles', HOME_TILES.length === 6 && !NEW.some((c) => HOME_TILES.includes(c)));
ok('what goes with what: only categories there are, never itself', Object.entries(GOES_WITH).every(([k, list]) => MARKET_CATEGORIES.includes(k) && list.length > 0 && list.every((c) => MARKET_CATEGORIES.includes(c) && c !== k)));
ok('a motorbike\'s parts and gear, a boat\'s parts, and back', same(GOES_WITH.motorbikes, ['motorbike-parts', 'motorbike-gear']) && same(GOES_WITH.boats, ['boat-parts']) && GOES_WITH['boat-parts'].includes('boats'));

// ---- the database's
const m = read('supabase/migrations/20261231000155_parts_and_gear.sql');
const list = (re) => (m.match(re)?.[1] ?? '').replace(/['"\s]/g, '').split(',');
ok('database: the same categories sold, and the same are parts', same(list(/then array\[([^\]]+)\]/), MARKET_CATEGORIES)
  && same(list(/array\['car-parts',([^\]]+)\]\);\n\$\$;\nupdate/).length, 4) && same(list(/jsonb_set\(value, '\{parts,categories\}', '\[([^\]]+)\]'/), PARTS_CATEGORIES));
ok('database: a listing can be in each, with its picture', MARKET_CATEGORIES.every((c) => m.match(/lots_category_check\n  check \(category in \(([^)]+)\)/)[1].includes(`'${c}'`))
  && PARTS_CATEGORIES.every((c) => m.match(/lots_vehicle_type_check\n  check \(vehicle_type in \(([^)]+)\)/)[1].includes(`'${CAT[c].silhouette}'`)));
ok('database: an online shop\'s product can be in any of them', same(list(/shop_items_my_category_check\n  check \(my_category in \(([^)]+)\)/), PARTS_CATEGORIES)
  && (m.match(/<> all \(parts_categories\(\)\)/g) || []).length >= 4);
ok('database: nothing to inspect on one, as the website says', PARTS_CATEGORIES.every((c) => m.match(/when p_category in \(([^)]+)\) then null/)[1].includes(`'${c}'`)
  && ['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'].every((s) => certNeeded(s, 2000, c, null) === null)));

// ---- listed as a part is
ok('listing: by auction or Buy Now only, never an asking price', PARTS_CATEGORIES.every((c) => isPartsCategory(c) && isParts(c) && !canAsk(c) && canBuyOnly(c) && same(saleKindsFor(c), ['auction', 'buynow'])));
ok('listing: free, in the parts band', PARTS_CATEGORIES.every((c) => lotBand(c, 90000) === PARTS_BAND) && bandLabel(PARTS_BAND) === 'Parts and gear');
ok('listing: never registered, never a vehicle\'s questions', PARTS_CATEGORIES.every((c) => !isRoadVehicle(c) && !detailFields(c).some((f) => ['year', 'odometer', 'registration', 'transmission', 'fuel', 'colour'].includes(f))));
ok('details: what a part suits; gear\'s brand and size; a boat part\'s brand and model', same(detailFields('car-parts'), ['condition', 'make', 'model']) && same(detailFields('motorbike-parts'), ['condition', 'make', 'model'])
  && same(detailFields('motorbike-gear'), ['condition', 'make', 'variant']) && same(detailFields('boat-parts'), ['condition', 'make', 'model']));
ok('details: asked for by those names, each with an example', PARTS_CATEGORIES.every((c) => same(['condition', ...partAsks(c).map(([k]) => k)], detailFields(c)) && partAsks(c).every(([, label, example]) => label && example)));
ok('details: its own brand, or what it suits', OWN_BRAND.every(ownBrand) && PARTS_CATEGORIES.filter((c) => !OWN_BRAND.includes(c)).every((c) => !ownBrand(c) && partRows(c)[0].label === 'Suits'));
ok('details: as the listing shows them', same(partFacts({ category: 'motorbike-gear', kind: 'helmets', condition: 'new', make: 'Shoei', variant: 'Large' }), [['Condition', 'New'], ['Type', 'Helmets'], ['Brand', 'Shoei'], ['Size', 'Large']]));
ok('titles: an example for each, that reads as its own category', PARTS_CATEGORIES.every((c) => readTitle(TITLE_EXAMPLES[c], 2026).ideas[0]?.category === c), PARTS_CATEGORIES.map((c) => readTitle(TITLE_EXAMPLES[c], 2026).ideas[0]?.category).join());
ok('help writing one: something to pick for each', PARTS_CATEGORIES.every((c) => describeTagsFor(c).flatMap((g) => g.tags).length >= 8));

// ---- searched as a part is
ok('Refine: a type, what it suits or its brand, shipping; no year, kilometres or registration', PARTS_CATEGORIES.every((c) => { const g = filterGroups(c); return ['type', 'make', 'shipping'].every((x) => g.includes(x)) && !['year', 'kms', 'hours', 'rego', 'wo'].some((x) => g.includes(x)); }));
ok('Refine: named for what it is', filterMakeTitle('car-parts') === 'Suits make' && filterMakeTitle('motorbike-gear') === 'Brand' && filterMakeTitle('cars') === 'Make' && filterAnyMake('boat-parts') === 'Any brand' && filterAnyMake('motorbike-parts') === 'Any make');
ok('Refine: its makes are what it can suit, or its brands', PARTS_CATEGORIES.every((c) => (PART_BRANDS[c] ? same(makesFor(c), PART_BRANDS[c]) : PARTS_SUIT[c].length > 0 && makesFor(c).length > 5))
  && filterMakes({ cat: 'motorbike-parts' }, null).includes('Ducati') && !filterMakes({ cat: 'motorbike-parts' }, null).includes('Toyota') && filterMakes({ cat: 'motorbike-gear' }, null).includes('Shoei'));
ok('Refine: a part\'s models are its make\'s there; a brand has none', modelsFor('Yamaha', 'motorbike-parts').includes('MT-07') && !modelsFor('Yamaha', 'motorbike-parts').some((x) => /WaveRunner/.test(x))
  && modelsFor('Toyota', 'car-parts').includes('HiLux') && filterModels({ cat: 'boat-parts', make: 'Yamaha' }, null).length === 0);
ok('Refine: the make beside it, and no order by year or kilometres', PARTS_CATEGORIES.every((c) => quickGroups(c).includes('make') && !sortsFor(c).some(([k]) => ['new', 'old', 'km', 'kmhigh'].includes(k))) && same(SHIP_FILTER_CATEGORIES, PARTS_CATEGORIES));
{
  // beside Refine: every kind of a category with a few, and for one with a lot the ten with the most listed, in the category's own order
  const keys = (f, counts) => quickKinds(f, counts).kinds.map(([k]) => k);
  const all = CAT['motorbike-parts'].kinds.map(([k]) => k);
  ok('Refine: a helmet\'s kinds all show', same(keys({ cat: 'motorbike-gear' }), CAT['motorbike-gear'].kinds.map(([k]) => k)) && quickKinds({ cat: 'motorbike-gear' }).all === null);
  ok('Refine: a motorbike part\'s first ten, and how many there are', same(keys({ cat: 'motorbike-parts' }), all.slice(0, QUICK_KINDS)) && quickKinds({ cat: 'motorbike-parts' }, null).all === 24 && FILTER_WORDS.allTypes(24) === 'All 24 types');
  const some = keys({ cat: 'motorbike-parts', type: 'other' }, { wrecking: 9, lights: 2, exhausts: 40 });
  ok('Refine: those with the most listed, and the one chosen, in the list\'s own order', some.length === QUICK_KINDS && ['wrecking', 'lights', 'exhausts', 'other'].every((k) => some.includes(k)) && same(some, all.filter((k) => some.includes(k))), some.join());
  ok('Refine: none for cars (their makes are beside it), or no category', !keys({ cat: 'cars' }).length && !keys({}).length && !keys({ cat: 'cheap' }).length);
}
ok('also see: a motorbike\'s make and model go with it to its parts, never to a helmet\'s brand', same(alsoSee({ cat: 'motorbikes', make: 'Yamaha', model: 'MT-07', state: 'QLD' }).map((x) => x.f),
  [{ cat: 'motorbike-parts', make: 'Yamaha', model: 'MT-07' }, { cat: 'motorbike-gear' }]));
const q = (text) => { const { f } = parseQuery(text); return [f.cat, f.type, f.make, f.model].filter(Boolean).join(' '); };
ok('the search box: what people type finds them', q('helmets') === 'motorbike-gear helmets' && q('yamaha outboard') === 'boat-parts outboards Yamaha' && q('harley parts') === 'motorbike-parts Harley-Davidson' && q('mt-07 parts') === 'motorbike-parts Yamaha MT-07'
  && q('hilux bull bar') === 'car-parts exterior Toyota HiLux' && q('boat parts') === 'boat-parts' && q('parts') === 'car-parts' && q('quintrex') === 'boats Quintrex', [q('helmets'), q('yamaha outboard'), q('harley parts'), q('mt-07 parts'), q('hilux bull bar')].join(' | '));

// ---- the API and both apps read the same lists
const api = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
const android = JSON.parse(read('android/app/src/main/assets/shared.json')), ios = JSON.parse(read('ios/Tyrebiter/Resources/shared.json'));
ok('API: the same fields for each', PARTS_CATEGORIES.every((c) => same(api.listItem.categories[c].parts, partRows(c).flatMap((r) => r.of)) && api.listItem.categories[c].ownBrand === ownBrand(c)) && api.listItem.categories.cars.parts === null);
for (const [name, a] of [['iPhone', ios], ['Android', android]]) {
  ok(`${name}: the same categories, details rows, brands and what goes with what`, same(a.categories.map((c) => c.key), DISCOVER_ORDER) && a.categories.every((c) => c.parts === isPartsCategory(c.key) && same(c.rows ?? null, c.parts ? partRows(c.key) : null))
    && same(Object.keys(a.words.search.parts), PARTS_CATEGORIES) && same(a.words.search.goesWith.motorbikes.map((c) => c.key), GOES_WITH.motorbikes));
}

// ---- the words
const T = JSON.stringify(MARKET_TERMS), S = JSON.stringify(MARKET_SELLER_TERMS), H = JSON.stringify(MARKET_HELP);
const means = /parts and gear(?: are|, which are) car, motorbike and boat parts and accessories, motorbike helmets and clothing, and car stereos/;
ok('terms: both say what parts and gear are, once each', (T.match(new RegExp(means, 'g')) || []).length === 1 && (S.match(new RegExp(means, 'g')) || []).length === 1);
ok('terms and Help: nothing still says car parts and car stereos', ![T, S, H].some((x) => /car parts (and|or) car stereos|car part or car stereo/i.test(x)));
ok('seller terms: legal to sell, and up to its national standard from a business', /It’s legal to sell, and it isn’t banned or recalled/.test(S) && /must meet a national safety standard \(jacks, support stands, ramps and recovery straps among them\)/.test(S));
ok('Help: which category a part goes in, and selling a helmet', /A part goes with what it's for/.test(H) && /\["Can I sell a motorbike helmet\?","Yes, new or used/.test(H) && /AS\/NZS 1698, or UN ECE 22\.05 or 22\.06/.test(H));
ok('dealers of each, by name', NEW.every((c) => /dealers$|shops$|stores$/.test(DEALER_TYPES[c])), NEW.map((c) => DEALER_TYPES[c]).join());
ok('refusals: in the seller\'s words', errorWords('listing_video:only a business with a store can add a video to parts and gear').text === 'Only a business with a store can add a video to parts and gear.'
  && errorWords('online_shop:choose a category for your parts and gear').text === 'Choose a category for your parts and gear.');

console.log(`parts and gear: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
