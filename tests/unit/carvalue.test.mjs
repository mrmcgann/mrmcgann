// Value my car (migration 161; register section 115): what one's worth by its make, model, year and kilometres, from what's sold on
// Tyrebiter, and by number plate once a valuer's connected. The limits, the kinds and the refusals are the database's; the
// functions it writes out again are the ones they replace with only this added; a price is never given from too few, never
// called a valuation, and says where it comes from; an address says what's asked and nothing else; and the legal copy says
// the same.
import fs from 'fs';
import {
  VALUE_BLANK, VALUE_CATEGORIES, VALUE_LIMITS, VALUE_PAGE, VALUE_PLATE, VALUE_SAID, askFrom, askParams, askReady, cleanKm, plateNotes, plateTopUp, plateView, startForm, startParams, valueHasKm, valueMakes, valueMark,
  valueModels, valueParamsFor, valueTitle, valueView, valueWhat, valueYears,
} from '../../src/lib/carValue.ts';
import { PRICE_GUIDE_LIMITS, priceGuideView } from '../../src/lib/priceGuide.ts';
import { readTitle } from '../../src/lib/titleCategory.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { CAT } from '../../src/lib/categories.ts';
import { APP_LINK_PATHS } from '../../src/lib/appLinks.ts';
import { vehicleSitemap } from '../../src/lib/sitemap.ts';
import { VEHICLE_CHECKS_ADMIN } from '../../src/lib/staffWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, legalDoc } from '../../src/content/marketplace.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const { file, sql } = migration('000161_value_my_car');
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? String(v) : v && typeof v === 'object' ? Object.values(v).map(text).join(' \n ') : '');

// ---------- the functions written out again ----------
const COPIES = {
  price_guide_match: [
    ["      market_key(l.make) = p_make and market_key(l.model) = p_model\n",
     "      market_key(l.make) = p_make and market_key(l.model) = p_model\n      -- one recorded as written off sells for less: never like one that isn't (migration 161)\n      and (l.category = 'wrecked-cars' or coalesce(l.write_off_status, 'unknown') not in ('repairable', 'inspected', 'statutory'))\n"],
  ],
  price_guide: [
    ["  f_q float8[];\nbegin",
     "  f_q float8[];\n  -- migration 161: only for what one's worth (car_value()), never any year; and what a year and 10,000 km have been worth\n  v_worth boolean := coalesce(p->>'worth', '') = 'true';\n  v_steps value_steps%rowtype;\nbegin"],
    ["    v_tiers := array['near', 'model', 'any'];\n",
     "    v_tiers := case when v_worth then array['near', 'model'] else array['near', 'model', 'any'] end;\n    if v_year is not null then select * into v_steps from value_steps where category = v_cat; end if;\n"],
    ["percentile_cont(array[0.25, 0.5, 0.75]) within group (order by s.price)\n      into v_n, v_q\n      from price_guide_sold(v_cat, v_from, v_how, v_kind, v_make, v_model, v_year, v_km, v_words) s\n     where s.price > 0;",
     "percentile_cont(array[0.25, 0.5, 0.75]) within group (order by case when v_how = 'any' then s.price else value_moved(s.price, l.year, l.odometer, v_year, v_km, v_steps) end)\n      into v_n, v_q\n      from price_guide_sold(v_cat, v_from, v_how, v_kind, v_make, v_model, v_year, v_km, v_words) s join lots l on l.id = s.lot_id\n     where s.price > 0;"],
    ["    'words', to_jsonb(v_words[1:(v_lim->>'words')::int]),\n",
     "    'words', to_jsonb(v_words[1:(v_lim->>'words')::int]), 'found', v_n,\n    'moved', case when v_how = 'any' or v_steps.category is null then null when v_km is not null and v_steps.year_step is not null then 'both' when v_steps.year_alone is not null then 'year' end,\n"],
  ],
  admin_vehicle_checks: [
    ["    'costs', v_costs,\n",
     "    -- Value my car (migration 161): the page and its place in the menus, and valuing by number plate\n    'value', car_value_state() || jsonb_build_object('wanted', coalesce((select (value->>'on')::boolean from settings where key = 'car_value'), true),\n      'show', coalesce((select (value->>'show')::boolean from settings where key = 'car_value'), false), 'needed', (value_limits()->>'shown')::int,\n      'night', (select value || jsonb_build_object('at', at) from health_marks where key = 'car_value'),\n      'plates_wanted', coalesce((select (value->>'plates')::boolean from settings where key = 'car_value'), true), 'plates_off', plate_values_why_off(),\n      'mark', (select value || jsonb_build_object('at', at) from health_marks where key = 'car_valuer'), 'spent', plate_values_spent()),\n    'costs', v_costs,\n"],
    ["'reports', m.reports, 'sold', m.sold)",
     "'reports', m.reports, 'plates', m.plates, 'sold', m.sold)"],
    ["where r.ready_at >= g.f and r.ready_at < g.t) as reports,\n",
     "where r.ready_at >= g.f and r.ready_at < g.t) as reports,\n        (select jsonb_build_object('n', count(*), 'cost', coalesce(sum(v.cost), 0)) from plate_values v where v.asked_at >= g.f and v.asked_at < g.t and v.cost > 0) as plates,\n"],
  ],
  admin_vehicle_costs: [
    ["array['records', 'owing', 'report'] loop",
     "array['records', 'owing', 'report', 'value', 'value_month'] loop"],
  ],
  admin_vehicle_switch: [
    ["p_what not in ('checks', 'reports') or p_on is null",
     "p_what not in ('checks', 'reports', 'value', 'plates', 'value_show') or p_on is null"],
    ["  insert into settings (key, value) values (case p_what when 'checks'",
     "  -- Value my car: the page, valuing by number plate, and showing it in the menus before it shows by itself (migration 161)\n  if p_what in ('value', 'plates', 'value_show') then\n    insert into settings (key, value) values ('car_value', jsonb_build_object(case p_what when 'value' then 'on' when 'plates' then 'plates' else 'show' end, p_on))\n    on conflict (key) do update set value = settings.value || excluded.value;\n    return admin_vehicle_checks();\n  end if;\n  insert into settings (key, value) values (case p_what when 'checks'"],
  ],
};
for (const [name, changes] of Object.entries(COPIES)) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only this added`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file)).sort(), Object.keys(COPIES).sort());
// (migration 175 reads from somewhere quicker and changes no rule: rush.test.mjs and the database test hold it to these)
const later = writtenAgain(Object.keys(COPIES), file).filter((f) => !f.includes('000175_'));
ok('copies: nothing after migration 161 changes them again but migration 175 (or this test moves on with it)', later.length === 0, later);

// ---------- the limits, the kinds and the refusals ----------
same('limits: as value_limits()', JSON.parse(/select '(\{[^']+\})'::jsonb/.exec(fnText(sql, 'value_limits'))[1]), VALUE_LIMITS);
same('kinds: as value_categories()', JSON.parse(`[${/select array\[([^\]]+)\]/.exec(fnText(sql, 'value_categories'))[1].replaceAll("'", '"')}]`), VALUE_CATEGORIES);
ok('kinds: ones the marketplace sells, each with makes and models, and a word for it', VALUE_CATEGORIES.every((c) => MARKET_CATEGORIES.includes(c) && VALUE_PAGE.kinds[c] && valueMakes(c).length > 0 && valueMakes(c).every((m) => valueModels(m, c).length > 0)));
const raises = [...new Set([...sql.matchAll(/raise exception 'car_value:((?:[^']|'')+)'/g)].map((x) => x[1].replaceAll("''", "'")))];
ok('refusals: every one is said in words, with a capital and a full stop', raises.length >= 5 && raises.every((r) => { const t = errorWords(`car_value:${r}`).text; return t === r[0].toUpperCase() + r.slice(1) + '.'; }), raises);
ok("why number plates are off: every reason has its words on our team's page", [...fnText(sql, 'plate_values_why_off').matchAll(/then '(\w+)'/g)].map((x) => x[1]).every((k) => VEHICLE_CHECKS_ADMIN.platesWhy[k]?.length > 10)
  && Object.keys(VEHICLE_CHECKS_ADMIN.platesWhy).length === 6);
ok('costs: the form has every one the database keeps', JSON.stringify(VEHICLE_CHECKS_ADMIN.costFields.map((f) => f[0])) === JSON.stringify(['records', 'owing', 'report', 'value', 'value_month'])
  && sql.includes("array['records', 'owing', 'report', 'value', 'value_month']"));
// a plate is somebody's: it's asked about by the API alone, and never by anyone who isn't authenticated
for (const f of ['car_value(jsonb)', 'plate_value_start(uuid, jsonb)', 'plate_value_record(uuid, jsonb)', 'plate_values_spent()'])
  ok(`${f}: the API's alone`, sql.includes(`'${f}'`) && /revoke all on function public\.%s from public, anon, authenticated/.test(sql));
ok('plates: only for a member who is authenticated, and never over the money', fnText(sql, 'plate_value_start').includes("if pr.authenticated_at is null then raise exception 'not_authenticated'") && fnText(sql, 'plate_values_why_off').includes("(s.c->>'value_month')::numeric then 'spent'"));

// ---------- what an address asks ----------
const Y = 2026;
const from = (q) => askFrom((k) => q[k], Y);
same('an address: whatever case, kilometres however they are written', from({ cat: 'motorbikes', make: 'yamaha', model: 'mt-07', year: '2019', km: '21,500 km', for: 'buying' }), { cat: 'motorbikes', make: 'Yamaha', model: 'MT-07', year: '2019', km: '21500', buying: true });
same('an address: a ute and a van are cars', [from({ make: 'Toyota', model: 'HiLux' }).model, from({ make: 'Toyota', model: 'HiAce' }).model], ['HiLux', 'HiAce']);
same('an address: nothing we do not know', from({ cat: 'spaceships', make: 'Nobody', model: 'HiLux', year: '1850', km: 'a lot' }), VALUE_BLANK);
same("an address: a model that isn't that make's, and a year to come", from({ make: 'Mazda', model: 'HiLux', year: '2029' }), { ...VALUE_BLANK, make: 'Mazda' });
same('an address: a boat and a caravan have no kilometres', [from({ cat: 'boats', km: '90000' }).km, valueHasKm('caravans'), valueHasKm('trucks')], ['', false, true]);
same('an address: only what has been given, a car being the usual', askParams({ ...VALUE_BLANK, make: 'Toyota' }), { make: 'Toyota' });
for (const c of VALUE_CATEGORIES) { const make = valueMakes(c)[1], a = { cat: c, make, model: valueModels(make, c)[0], year: '2015', km: valueHasKm(c) ? '120000' : '', buying: true }; same(`an address: there and back, ${c}`, from(askParams(a)), a); }
ok('ready once it has a make, model and year', askReady(from({ make: 'Toyota', model: 'HiLux', year: '2018' })) && !askReady(from({ make: 'Toyota', model: 'HiLux' })));
same('years: next year back to 1960', [valueYears(Y)[0], valueYears(Y).at(-1), valueYears(Y).length], [2027, 1960, 68]);
same('kilometres', ['84,000 km', '000123', '', '12345678', '0'].map(cleanKm), ['84000', '123', '', '', '0']);
same("a model's own page asks for it", [valueParamsFor('Toyota', 'HiLux'), valueParamsFor('Honda', 'CB650R'), valueParamsFor('Nobody', 'x')], [{ make: 'Toyota', model: 'HiLux' }, { cat: 'motorbikes', make: 'Honda', model: 'CB650R' }, null]);

// ---------- starting a listing with it ----------
const start = startParams({ make: 'Toyota', model: 'HiLux', year: '2018', km: '84000', variant: 'SR5' });
same('a listing: its details, with a title', start, { title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', variant: 'SR5', year: '2018', km: '84000' });
same("a listing: the form's own", startForm((k) => start[k]), { title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', variant: 'SR5', year: '2018', odometer: '84000' });
ok('a listing: nothing given, nothing filled in', startForm(() => null) === null && startForm((k) => ({ km: '90000' })[k]) === null);
same('a listing: as long as its boxes are', Object.values(startForm(() => 'x'.repeat(200))).map((v) => v.length), [80, 40, 60, 60, 0, 0]);
let read = 0;
for (const c of VALUE_CATEGORIES) for (const make of valueMakes(c)) for (const model of valueModels(make, c)) {
  read++;
  const idea = readTitle(startParams({ make, model, year: '2018', km: '' }).title, Y).ideas[0]?.category;
  if (idea !== c) ok(`a listing: "2018 ${make} ${model}" is offered ${c}`, false, idea);
}
ok('a listing: its title says which category it goes in, for every model we price', read > 400);

// ---------- what it says it's worth ----------
const HILUX = { cat: 'cars', make: 'Toyota', model: 'HiLux', year: '2018', km: '95000', buying: false };
const WORTH = { why: null, how: 'near', found: 12, moved: 'both', sold: { n: 12, low: 38000, mid: 40500, high: 42000 }, for_sale: { n: 7, low: 40000, high: 45000 } };
same('a price: the three, and where they come from', valueView(WORTH, HILUX, Y), { prices: { low: '$38,000', mid: '$40,500', high: '$42,000' }, lines: [
  'About half of those like it sold for between $38,000 and $42,000.',
  'Worked out from 12 sold on Tyrebiter in the last 12 months: Toyota HiLux, 2016 to 2020, with about the same kilometres.',
  'Each price is adjusted to 2018 and 95,000 km first, from how age and kilometres have changed prices in our own sales.',
  '7 like it are for sale now, about half of them for $40,000 to $45,000.'] });
same("a price: a new one's years stop at this one, and by its year alone", valueView({ ...WORTH, how: 'model', moved: 'year', for_sale: null }, { ...HILUX, year: '2025', km: '' }, Y).lines.slice(1), [
  'Worked out from 12 sold on Tyrebiter in the last 12 months: Toyota HiLux, 2021 to 2026.', 'Each price is adjusted to 2025 first, from how age has changed prices in our own sales.']);
for (const [found, words] of [[0, VALUE_PAGE.none], [1, "Only one like it has sold on Tyrebiter in the last 12 months. We say what it's worth once 5 have."], [4, "Only 4 like it have sold on Tyrebiter in the last 12 months. We say what it's worth once 5 have."]])
  same(`a price: ${found} is too few, and it says so`, valueView({ ...WORTH, sold: null, moved: null, found, for_sale: null }, HILUX, Y), { prices: null, lines: [words] });
ok("a price: too few sold but some for sale says that's what they're asking", valueView({ ...WORTH, sold: null, moved: null, found: 2 }, HILUX, Y).lines[1].endsWith(VALUE_PAGE.asking) && PRICE_GUIDE_LIMITS.least === 5);
same('a price: the guide in Start a listing says it was adjusted too', priceGuideView({ why: null, parts: false, how: 'near', days: 365, least: 5, sold: WORTH.sold, moved: 'both', auctions: { closed: 0, sold: 0, start: null }, for_sale: null }, 'classified').lines.some((l) => l.includes('Each price is adjusted to your year and kilometres first.')), true);
same('the line: where the middle sits, never right at an end', [valueMark({ low: 10, mid: 15, high: 20 }), valueMark({ low: 10, mid: 10, high: 20 }), valueMark({ low: 10, mid: 20, high: 20 }), valueMark({ low: 10, mid: 10, high: 10 })], [50, 8, 92, 50]);
same('what it is', [valueWhat(HILUX), valueWhat({ ...HILUX, km: '' }), ...VALUE_CATEGORIES.map(valueTitle)], ['2018 Toyota HiLux, 95,000 km', '2018 Toyota HiLux', ...VALUE_CATEGORIES.map((c) => `What's your ${CAT[c].one}`)]);
const PLATE = { id: 'p', at: '2026-12-28T01:00:00Z', km: 120000, make: 'Toyota', model: 'HiLux', variant: 'SR5', year: 2018, low: 36000, mid: 40000, high: 44000 };
same('a plate: what it is and where the prices come from', plateView(PLATE), { what: '2018 Toyota HiLux SR5', prices: { low: '$36,000', mid: '$40,000', high: '$44,000' }, lines: ['Worked out from prices across Australia, for one with 120,000 km.'] });
same('a plate: one said again says when', plateView({ ...PLATE, km: null, variant: null, year: null, again: true }), { what: 'Toyota HiLux', prices: { low: '$36,000', mid: '$40,000', high: '$44,000' }, lines: ['Worked out from prices across Australia. We looked it up on 28 December 2026.'] });
same('a plate: how many, how long it is kept, and what it takes', [...plateNotes(), plateTopUp(10)], ['You can value 3 number plates in 30 days.', "We look the plate up to find out what it is and what it's worth, and delete it after 30 days.",
  'Valuing by number plate is for members who are authenticated: top up your balance with $10 or more first.']);

// ---------- the words ----------
const words = [text(VALUE_PAGE), text(VALUE_PLATE), text(VALUE_SAID)].join(' ');
ok('words: never a valuation, a promise or a recommendation', /not a valuation/.test(VALUE_PAGE.isnt) && /not a valuation/.test(VALUE_PLATE.isnt) && !/\b(guarantee|accurate|exact|recommend|best price|true value|market value)/i.test(words), words.match(/\b(guarantee|accurate|exact|recommend|best price|true value|market value)/i));
ok('words: said on every price, what it leaves out and what never to use it for', ['condition', 'history', 'insurance', 'finance', 'tax'].every((k) => VALUE_PAGE.isnt.includes(k) && VALUE_PLATE.isnt.includes(k)));
ok('words: by number plate it never says nobody needs to log in, or that it is from our own sales', /for members who are authenticated/.test(VALUE_PLATE.lede) && /don't need to log in/.test(VALUE_PAGE.lede) && !/don't need|on Tyrebiter/.test(text(VALUE_PLATE)), VALUE_PLATE.lede);
ok('words: no reference to anyone else', !/trade ?me|autograb|motorweb|infoagent|redbook/i.test(words));
ok('words: its description is what a search engine shows', VALUE_PAGE.description.length >= 70 && VALUE_PAGE.description.length <= 160, VALUE_PAGE.description.length);
ok("sitemap: only while it's in the menus", vehicleSitemap({ value: true }, 'https://x').some((e) => e.url === 'https://x/value-my-car') && !vehicleSitemap({ value: false }, 'https://x').length && !vehicleSitemap(null, 'https://x').length);
ok('the apps open its links', APP_LINK_PATHS.includes('/value-my-car'));

// ---------- Help and Privacy ----------
{
  const docs = (site) => Object.fromEntries(['terms', 'seller-terms', 'help', 'privacy'].map((d) => [d, JSON.stringify(legalDoc(d, { selling: { model: 'platform' }, balance: { min_topup: 10 } }, site).sections)]));
  const off = docs({}), on = docs({ value: true }), plates = docs({ value: true, plates: true });
  ok("Help: what it's worth, only while it's in the menus", on.help.includes("What's my car worth?") && !off.help.includes("What's my car worth?") && !off.help.includes('Value my car'));
  ok('Help: by number plate, only while a valuer is connected', plates.help.includes('Can I value my car by its number plate?') && !on.help.includes('number plate?') && plates.help.includes('topped up your balance with $10 or more'));
  ok('Privacy: a number plate, only while they are looked up', plates.privacy.includes('Valuing a number plate') && !on.privacy.includes('Valuing a number plate'));
  ok('Privacy: by make and model nothing is kept', off.privacy.includes("What you ask Value my car by make and model isn't kept."));
  const help = MARKET_HELP.flatMap((s) => s[2]).find(([q]) => q.includes("What's my car worth?"))[1], plate = MARKET_HELP.flatMap((s) => s[2]).find(([q]) => q.includes('by its number plate?'))[1];
  const guide = MARKET_HELP.flatMap((s) => s[2]).find(([q]) => q === 'How do I choose a price?')[1];
  ok('Help: the numbers are the ones it goes by', help.includes(`fewer than ${PRICE_GUIDE_LIMITS.least}`) && help.includes('last 12 months') && PRICE_GUIDE_LIMITS.days === 365 && plate.includes(`up to ${VALUE_LIMITS.plates} number plates in ${VALUE_LIMITS.plateDays} days`)
    && plate.includes(`after ${VALUE_LIMITS.plateDays} days`) && plates.privacy.includes(`for ${VALUE_LIMITS.plateDays} days, so you can ask again`) && plates.privacy.includes('for 2 years') && VALUE_LIMITS.keepDays === 730);
  ok('Help: never a valuation', help.includes('not a valuation') && plate.includes('not a valuation') && guide.includes('not a valuation'));
  ok('Help: the price guide says prices are adjusted, and write-offs left out', guide.includes('adjusted to your year and kilometres first') && guide.includes('written off are left out') && fnText(sql, 'price_guide_match').includes("not in ('repairable', 'inspected', 'statutory')"));
  ok("Privacy: what's kept is what the database keeps", fnText(sql, 'plate_values_prune').includes('user_id = null, plate = null, plate_state = null, km = null') && fnText(sql, 'plate_values_forget').includes('user_id = null where user_id = new.id'));
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
