// A category from a listing's title (build 4 of the comparison; register section 105): Start a listing asks what it is
// first and offers up to three categories for it, the likeliest first, and the seller chooses. More than 500 titles as
// sellers write them, each answer read through by hand (tests/fixtures/words/titles.json), hold the rules; the lists only
// name categories, kinds, makes and models there are; the API runs the same rules, and nothing's ever picked for anyone.
import fs from 'fs';
import {
  MODEL_KINDS, TITLE_CODES, TITLE_CONSOLES, TITLE_DESCRIBES, TITLE_ELSEWHERE, TITLE_EXTRAS, TITLE_FAINT, TITLE_FEATURES, TITLE_LIMITS, TITLE_LOOSE, TITLE_MAKES, TITLE_MODELS,
  TITLE_MOTORS, TITLE_PART_KINDS, TITLE_TRUCK_KINDS, TITLE_WEAK, TITLE_WHOLE, TITLE_WORDS, TITLE_WRECK, readTitle,
} from '../../src/lib/titleCategory.ts';
import { BLANK_LISTING, KIND_ART, detailFields, fillFromTitle, filledIn, offerTitle } from '../../src/lib/listItem.ts';
import { CAT, MAKES, PARTS_CATEGORIES, PART_BRANDS, categoryOf } from '../../src/lib/vehicles.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { norm, readerPhrases } from '../../src/lib/search.ts';
import { LIST_WORDS } from '../../src/lib/sellWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const json = (p) => JSON.parse(read(p));
const YEAR = 2026;
const say = (t) => { const r = readTitle(t, YEAR); return [r.ideas.map((x) => x.category + (x.kind ? `:${x.kind}` : '')), [r.year, r.make, r.model]]; };
const market = (c) => (c === 'utes' || c === 'vans' ? 'cars' : c);
const kindOf = (cat, kind) => kind === '' || (CAT[cat]?.kinds || []).some(([k]) => k === kind);

// ---- the titles
const titles = json('tests/fixtures/words/titles.json').titles;
ok('more than 500 titles, each once', titles.length > 500 && new Set(titles.map(([t]) => t)).size === titles.length, titles.length);
for (const [title, ideas, says] of titles) ok(`“${title}”`, JSON.stringify(say(title)) === JSON.stringify([ideas, says]), JSON.stringify(say(title)));
const first = (c) => titles.filter(([, ideas]) => ideas[0]?.split(':')[0] === c).length;
ok('every category here is the first idea for some of them', MARKET_CATEGORIES.every((c) => first(c) >= 5), JSON.stringify(MARKET_CATEGORIES.map((c) => [c, first(c)])));
ok('three ideas at most, one a category, only what can be listed here, with a kind it has', titles.every(([, ideas]) => {
  const cats = ideas.map((x) => x.split(':')[0]);
  return ideas.length <= TITLE_LIMITS.ideas && new Set(cats).size === cats.length && ideas.every((x) => { const [c, k = ''] = x.split(':'); return MARKET_CATEGORIES.includes(c) && kindOf(c, k); });
}));
ok('nothing offered: no make or model either', titles.every(([, ideas, [, make, model]]) => ideas.length > 0 || (!make && !model)));

// ---- what a title is about
const at = (t) => say(t)[0].join(' | ');
ok('a part named after a car is the part; a car with extras is the car', at('Toyota HiLux canopy') === 'car-parts:exterior' && at('2018 Toyota HiLux SR5 with canopy') === 'cars:ute');
ok('one that could be either offers both', at('2018 Toyota HiLux canopy') === 'car-parts:exterior | cars:ute');
ok('what it suits isn\'t what it is', at('Canopy to suit HiLux') === 'car-parts:exterior' && at('17 inch alloy wheels off 2019 Ranger') === 'car-parts:wheels-tyres');
ok('something nobody lists here, or that says nothing, has none', ['Honda generator', 'John Deere ride on mower', 'Mountain bike', 'Lego HiLux', 'asdfgh', '12345', '!!!', '', '   '].every((t) => at(t) === ''));
ok('the price, colour and state it\'s in never change it', ['2018 Toyota HiLux SR5 white', 'White 2018 Toyota HiLux SR5 QLD', '2018 toyota hilux sr5 $32,500'].every((t) => at(t) === 'cars:ute'), at('2018 toyota hilux sr5 $32,500'));
ok('a car 30 years old may be a classic, one 45 years old is one first, as the years pass', at('1996 Toyota Corolla') === 'cars | specialist-cars:classic' && at('1981 Toyota Corolla') === 'specialist-cars:classic | cars'
  && readTitle('1997 Toyota Corolla', YEAR).ideas.length === 1 && readTitle('1997 Toyota Corolla', YEAR + 1).ideas.length === 2, JSON.stringify([at('1996 Toyota Corolla'), at('1981 Toyota Corolla')]));
ok('next year\'s model is a year, one after that isn\'t', readTitle('2027 Toyota HiLux', YEAR).year === '2027' && readTitle('2028 Toyota HiLux', YEAR).year === '');
ok('the year is Brisbane\'s when it isn\'t given', readTitle('2018 Toyota HiLux').year === '2018');
ok('anything that isn\'t a title says nothing', [undefined, null].every((t) => readTitle(t, YEAR).ideas.length === 0));

// ---- it's read letter by letter as it's typed, and quickly whatever is typed
const typed = '2018 Toyota HiLux SR5 with canopy, tow bar and 84,000km';
const letters = Array.from({ length: typed.length }, (_, i) => say(typed.slice(0, i + 1))[0][0] ?? '');
ok('as it\'s typed: nothing, then a car, then a ute, and it stays one', letters.indexOf('cars') > 5 && letters.indexOf('cars:ute') > letters.indexOf('cars')
  && letters.slice(letters.indexOf('cars:ute')).every((x) => x === 'cars:ute' || x.startsWith('car')), letters.join(','));
const slow = ['a '.repeat(5000), ' '.repeat(5000), '1'.repeat(5000), '1.1x1 '.repeat(1000), `${'x '.repeat(55)}trailer`, 'and '.repeat(500), ', '.repeat(500), '4 '.repeat(500), 'hilux '.repeat(400), 'for '.repeat(400), '\u{1F697}'.repeat(300)];
readTitle('warm', YEAR);
const took = slow.map((t) => { const from = performance.now(); readTitle(t, YEAR); return performance.now() - from; });
ok('never slow, whatever is typed', took.every((ms) => ms < 250), JSON.stringify(took.map(Math.round)));

// ---- the lists name only what there is
// (parts and gear, migration 155: a boat's motors are boat parts, each kind a part has in another category is one it has, and
// each brand is written as we write it)
ok('a boat\'s motors are its outboards', TITLE_MOTORS.length > 3 && TITLE_MOTORS.every((w) => Object.values(TITLE_WORDS['boat-parts']).flat().includes(w)), TITLE_MOTORS.join());
ok('the kinds a part has elsewhere are kinds there are', Object.entries(TITLE_PART_KINDS).every(([to, from]) => PARTS_CATEGORIES.includes(to)
  && Object.entries(from).every(([c, kinds]) => PARTS_CATEGORIES.includes(c) && Object.entries(kinds).every(([a, b]) => kindOf(c, a) && kindOf(to, b)))));
ok('each brand once, A to Z', Object.values(PART_BRANDS).every((list) => new Set(list).size === list.length && JSON.stringify(list) === JSON.stringify([...list].sort((a, b) => a.localeCompare(b, 'en')))),
  JSON.stringify(Object.values(PART_BRANDS).map((list) => list.filter((b, i) => i && list[i - 1].localeCompare(b, 'en') > 0))));
ok('its words are for categories sold here, and kinds they have', Object.entries(TITLE_WORDS).every(([c, kinds]) => MARKET_CATEGORIES.includes(c) && Object.keys(kinds).every((k) => kindOf(c, k))),
  JSON.stringify(Object.entries(TITLE_WORDS).flatMap(([c, kinds]) => Object.keys(kinds).filter((k) => !kindOf(c, k)).map((k) => `${c}:${k}`))));
const words = Object.values(TITLE_WORDS).flatMap((kinds) => Object.values(kinds).flat());
// (a part's words can be a car's, a motorbike's and a boat's, each with its own kind: "exhaust", "seat")
const twiceIn = (list) => list.filter((w, i) => list.indexOf(w) !== i);
const ofParts = Object.keys(TITLE_WORDS).filter((c) => PARTS_CATEGORIES.includes(c)), rest = Object.keys(TITLE_WORDS).filter((c) => !PARTS_CATEGORIES.includes(c));
const flat = (c) => Object.values(TITLE_WORDS[c]).flat();
const twice = [...twiceIn([...rest.flatMap(flat), ...new Set(ofParts.flatMap(flat))]), ...ofParts.flatMap((c) => twiceIn(flat(c)))];
ok('each word is one thing (a part\'s, one kind in each category it can go in)', twice.length === 0, twice.join(', '));
const every = [...words, ...TITLE_ELSEWHERE, ...TITLE_FEATURES, ...TITLE_WHOLE, ...Object.values(TITLE_WRECK).flat()];
ok('each is written as a title is read (small letters, no punctuation)', every.every((w) => w === norm(w) && w.length > 0), every.filter((w) => w !== norm(w)).join(', '));
const parts = new Set(ofParts.flatMap(flat));
const nouns = new Set([...words, ...readerPhrases().map((p) => p.words.join(' '))]);
ok('the weak ones, and what people add to a vehicle, are parts', [...TITLE_WEAK, ...TITLE_EXTRAS].every((w) => parts.has(w)), [...TITLE_WEAK, ...TITLE_EXTRAS].filter((w) => !parts.has(w)).join(', '));
ok('the faint, loose and describing ones, and a boat\'s console, are words it knows', [...TITLE_FAINT, ...TITLE_LOOSE, ...TITLE_DESCRIBES, ...TITLE_CONSOLES, ...Object.keys(TITLE_TRUCK_KINDS)].every((w) => nouns.has(w)),
  [...TITLE_FAINT, ...TITLE_LOOSE, ...TITLE_DESCRIBES, ...TITLE_CONSOLES, ...Object.keys(TITLE_TRUCK_KINDS)].filter((w) => !nouns.has(w)).join(', '));
ok('a truck\'s bodies are kinds of truck; a wreck\'s, kinds of wrecked car', Object.values(TITLE_TRUCK_KINDS).every((k) => kindOf('trucks', k)) && ['parts', 'statutory', 'repairable'].every((k) => kindOf('wrecked-cars', k)));
const missing = Object.entries(MODEL_KINDS).flatMap(([make, kinds]) => Object.entries(kinds).flatMap(([kind, models]) => models.flatMap((m) => {
  const cat = categoryOf(make, m);
  return !cat ? [`${make} ${m} isn't in the makes`] : !kindOf(market(cat), kind) ? [`${make} ${m}: ${market(cat)} has no ${kind}`] : [];
})));
ok('every model with a usual kind is one the search menus list, and the kind is its category\'s', missing.length === 0, missing.join('; '));
const usual = Object.values(MODEL_KINDS).flatMap((kinds) => Object.values(kinds).flat());
ok('a model has one usual kind', Object.values(MODEL_KINDS).every((kinds) => { const m = Object.values(kinds).flat(); return new Set(m).size === m.length; }) && usual.length > 200);
const extra = Object.entries(TITLE_MAKES);
ok('the makes it adds are for categories sold here, and aren\'t in the menus already', extra.every(([c, makes]) => MARKET_CATEGORIES.includes(c) && makes.every((m) => !(m in MAKES))), extra.flatMap(([, m]) => m).filter((m) => m in MAKES).join(', '));
ok('the models that are everyday words, and the makes with codes, are in the menus', TITLE_MODELS.every(([w, make, model]) => w === norm(model) && !!categoryOf(make, model))
  && Object.entries(TITLE_CODES).every(([make, codes]) => make in MAKES && codes.every(([, c, k = '']) => MARKET_CATEGORIES.includes(c) && kindOf(c, k))));

// ---- what it fills in on the next step
const form = (x) => ({ ...BLANK_LISTING, ...x });
const HILUX = { year: '2018', make: 'Toyota', model: 'HiLux' };
const got = (x, says, before) => { const { form: f, filled } = fillFromTitle(form(x), says, before); return [f.year, f.make, f.model, JSON.stringify(filled)].join('|'); };
ok('an empty form gets what the title says', got({ category: 'cars' }, HILUX) === `2018|Toyota|HiLux|${JSON.stringify(HILUX)}`);
ok('never over what the seller typed', got({ category: 'cars', year: '2017', make: 'Ford' }, HILUX) === `2017|Ford|HiLux|${JSON.stringify({ model: 'HiLux' })}`);
ok('only what its category asks for', got({ category: 'car-parts' }, HILUX) === `|Toyota|HiLux|${JSON.stringify({ make: 'Toyota', model: 'HiLux' })}` && !detailFields('car-parts').includes('year'));
ok('another title changes what the last one filled in, and leaves what they cleared', got({ category: 'cars', ...HILUX }, { year: '2015', make: 'Ford', model: 'Ranger' }, HILUX).startsWith('2015|Ford|Ranger')
  && got({ category: 'cars', year: '2018', make: 'Toyota', model: '' }, HILUX, HILUX).startsWith('2018|Toyota||'));
const kept = form({ category: 'cars', title: 'x' });
fillFromTitle(kept, HILUX);
ok('the form it\'s given isn\'t changed', kept.year === '' && kept.make === '');
ok('it says so only while something it filled in is still there', filledIn(form(HILUX), HILUX) && !filledIn(form({ make: 'Ford' }), HILUX) && !filledIn(form({}), {}) && !filledIn(form({}), { make: '' }));
ok('a title is only offered while theirs leaves some of it out', offerTitle(form({ ...HILUX, category: 'cars', title: 'HiLux SR5 2018, Toyota' })) === '' && offerTitle(form({ ...HILUX, category: 'cars', title: 'HiLux' })) === '2018 Toyota HiLux'
  && offerTitle(form({ ...HILUX, category: 'car-parts', title: 'Canopy' })) === '');
ok('a kind\'s own picture is one of its kinds\'', Object.keys(KIND_ART).every((k) => kindOf('cars', k)));

// ---- the API's copy, and its answer
const shared = json('api/src/Tyrebiter.Api/Search/shared.json').titles;
ok('the API reads the same lists', JSON.stringify([shared.words, shared.weak, shared.extras, shared.kinds, shared.wreck, shared.elsewhere, shared.makes, shared.limits])
  === JSON.stringify([TITLE_WORDS, TITLE_WEAK, TITLE_EXTRAS, MODEL_KINDS, TITLE_WRECK, TITLE_ELSEWHERE, TITLE_MAKES, TITLE_LIMITS]));
const cases = json('api/tests/Tyrebiter.Api.Tests/words.cases.json').cases.filter((c) => c.fn === 'readTitle');
const cased = new Set(cases.map((c) => c.input.title));
ok('and is held to every one of these titles', titles.every(([t]) => cased.has(t)) && cases.length > titles.length + 40 && cases.every((c) => c.input.year === YEAR), cases.length);
const endpoint = read('api/src/Tyrebiter.Api/Endpoints/ListingHelpEndpoints.cs');
const handler = endpoint.slice(endpoint.indexOf('internal static async Task<IResult> Category('));
ok('its answer is for members only, never cached, and the title is never kept or sent to Claude', /MapPost\("\/api\/listings\/category", \(Delegate\)Category\)\.RequireRateLimiting\("poll"\)/.test(endpoint)
  && /Edge\.Private\(ctx\);/.test(handler) && /if \(ctx\.Member\(\) is null\) return Members\.SignInFirst\(\);/.test(handler) && !/\bDb\b|db\.|IClaudeChat|Limits|logs/.test(handler), handler.slice(0, 400));

// ---- the page and the apps: offered, never picked
const page = read('web/src/app/pages/sell/list-item.ts'), box = read('web/src/app/shared/title-ideas.ts');
const files = fs.readdirSync(new URL('../../web/src/', import.meta.url), { recursive: true }).filter((f) => String(f).endsWith('.ts')).map(String);
const loads = files.filter((f) => /import (?!type )[^;]*from '@\/lib\/titleCategory'/.test(read(`web/src/${f}`)));
ok('the browser never carries the rules (only their types)', loads.length === 0, loads.join(', '));
ok('the website picks nothing: a category is set by a tap on a suggestion or the list', (page.match(/pickCategory\(/g) || []).length === 3 && /\(picked\)="pickIdea\(\$event\)"/.test(page)
  && /\(click\)="pickListed\(c\.key\)"/.test(page) && /\(click\)="picked\.emit\(x\)"/.test(box) && (box.match(/picked\.emit/g) || []).length === 1);
const swift = read('ios/Tyrebiter/Sources/ListItemView.swift'), kotlin = read('android/app/src/main/java/au/com/tyrebiter/app/ui/ListItem.kt');
ok('nor does either app', (swift.match(/form\.set\("category"/g) || []).length === 1 && (swift.match(/\bchoose\(c\)/g) || []).length === 2
  && (kotlin.match(/form\.with\("category"/g) || []).length === 1 && (kotlin.match(/pickIdea\(/g) || []).length === 2 && (kotlin.match(/pickListed\(/g) || []).length === 2,
JSON.stringify([swift.match(/\bchoose\(c\)/g)?.length, kotlin.match(/pickIdea\(/g)?.length, kotlin.match(/pickListed\(/g)?.length]));
const KEYS = ['whatHint', 'whatExample', 'ideas', 'ideasNone', 'orChoose', 'chooseOther', 'fromTitle'];
for (const app of ['ios/Tyrebiter/Resources/shared.json', 'android/app/src/main/assets/shared.json']) {
  const sell = json(app).words.sell;
  ok(`${app.split('/')[0]}: the same words, and pictures`, KEYS.every((k) => sell.list[k] === LIST_WORDS[k]) && JSON.stringify(sell.kindArt) === JSON.stringify(KIND_ART));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
