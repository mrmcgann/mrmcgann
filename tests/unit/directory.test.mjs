// The dealer directory (migration 110; src/lib/dealerDirectory.ts): the reference site's Dealer Directory. Every store on show,
// A to Z, by state, suburb and kind of dealer, with its address, phone and how many listings it has live. A store's street
// address and postcode, checked as the database checks them; the suburbs' and postcodes' rules, held to the migration's;
// the pages' addresses and words (70 to 160 characters for search engines, never "vehicle"); the sitemap and robots.txt
// (the dashboard at /dealer stays out, the directory at /dealers is in); the new website's routes, footer and menu.
import fs from 'fs';
import * as D from '../../src/lib/dealerDirectory.ts';
import { POSTCODE_ALSO, POSTCODE_RANGES, STATE_PLACES, postcodeFits, storeProblem } from '../../src/lib/stores.ts';
import { STORE_PAGE, STORES_PAGE, storeAddress } from '../../src/lib/pageWords.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { shipPlace } from '../../src/lib/shipping.ts';
import { ROBOTS_DISALLOW, MARKET_PAGES, directorySitemap, robotsTxt } from '../../src/lib/sitemap.ts';
import { businessJsonLd, businessListJsonLd } from '../../src/lib/seo.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m110 = read('supabase/migrations/20261231000110_dealer_directory.sql');
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?(?:\\$\\$;|end \\$\\$;)`).exec(sql)?.[0] || '';
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// how many a page: the database's
ok('24 a page, as dealer_directory_per() says', D.DIRECTORY_PER === 24 && fnOf(m110, 'dealer_directory_per').includes('select 24'));

// which postcodes are in which state: the migration's ranges, state for state, and the same answers (the DB test has them too)
const sqlRanges = {};
for (const m of fnOf(m110, 'postcode_state_ok').matchAll(/when '([A-Z]+)' then ([^\n]+)/g)) {
  sqlRanges[m[1]] = [...m[2].matchAll(/v between (\d+) and (\d+)/g)].map((x) => [Number(x[1]), Number(x[2])]);
}
ok('postcodes: the migration\'s ranges, state for state', JSON.stringify(Object.keys(sqlRanges).sort()) === JSON.stringify(Object.keys(POSTCODE_RANGES).sort())
  && Object.keys(POSTCODE_RANGES).every((k) => JSON.stringify(POSTCODE_RANGES[k]) === JSON.stringify(sqlRanges[k])), JSON.stringify(sqlRanges));
const also = {};
for (const m of fnOf(m110, 'postcode_state_ok').matchAll(/\('(\d{4})', '([A-Z]+)'\)/g)) (also[m[1]] ||= []).push(m[2]);
ok('postcodes: the migration\'s border postcodes, each in the states it\'s shared with', JSON.stringify(also) === JSON.stringify(POSTCODE_ALSO), JSON.stringify(also));
const fits = [['4207', 'QLD', true], ['9726', 'QLD', true], ['3999', 'QLD', false], ['2000', 'NSW', true], ['2600', 'NSW', false], ['2620', 'NSW', true], ['2620', 'ACT', true],
  ['2600', 'ACT', true], ['2913', 'ACT', true], ['0200', 'ACT', true], ['2921', 'NSW', true], ['3000', 'VIC', true], ['8001', 'VIC', true], ['5000', 'SA', true],
  ['6000', 'WA', true], ['7250', 'TAS', true], ['0800', 'NT', true], ['0870', 'NT', true], ['0800', 'ACT', false], ['800', 'NT', false], ['08000', 'NT', false],
  ['abcd', 'QLD', false], ['4207', null, false], [null, 'QLD', false], ['4207', 'qld', true], ['4207', 'XX', false],
  ['3644', 'NSW', true], ['3644', 'VIC', true], ['3644', 'QLD', false], ['4825', 'NT', true], ['4825', 'QLD', true], ['0872', 'SA', true], ['0872', 'TAS', false],
  ['2618', 'NSW', true], ['2618', 'ACT', true], ['2619', 'NSW', true], ['2619', 'ACT', false], ['2611', 'NSW', true], ['4380', 'NSW', true], ['6743', 'NT', true], ['6743', 'WA', true]];
for (const [p, s, want] of fits) ok(`postcodes: ${p} in ${s}`, postcodeFits(p, s) === want);
ok('postcodes: every state has its own', Object.keys(POSTCODE_RANGES).length === 8);
// a state in a sentence, as ship_place() says it
ok('places: the shipping words\' own', Object.keys(STATE_PLACES).every((k) => STATE_PLACES[k] === shipPlace(k)) && Object.keys(STATE_PLACES).length === 8);

// a suburb's place in the address: the database's dealer_town_slug(), case for case
for (const [s, want] of [['Launceston', 'launceston'], ['Mount Gravatt East', 'mount-gravatt-east'], ["O'Connor", 'oconnor'], ['O’Connor', 'oconnor'], ['St. Kilda', 'st-kilda'],
  ['  Bondi  Beach ', 'bondi-beach'], ['---', null], ['', null], [null, null]]) {
  ok(`suburbs: ${s} is ${want}`, D.townSlug(s) === want, D.townSlug(s));
}
ok('suburbs: written as the database writes them', fnOf(m110, 'dealer_town_slug').includes(`regexp_replace(lower(coalesce(p, '')), '[''’]', '', 'g'), '[^a-z0-9]+', '-', 'g'), '-')`));

// which page an address is
for (const [a, b, want] of [[null, null, { state: null, town: null, type: null }], ['qld', null, { state: 'QLD', town: null, type: null }],
  ['QLD', 'Yatala', { state: 'QLD', town: 'yatala', type: null }], ['qld', 'mount-gravatt-east', { state: 'QLD', town: 'mount-gravatt-east', type: null }],
  ['qld', 'boats', { state: 'QLD', town: null, type: 'boats' }], ['boats', null, { state: null, town: null, type: 'boats' }], ['car-parts', null, { state: null, town: null, type: 'car-parts' }],
  ['boats', 'qld', null], ['xx', null, null], ['queensland', null, null], ['qld', 'yat ala', null], ['qld', '-yatala', null], ['qld', 'yatala-', null], ['qld', 'a'.repeat(61), null],
  ['utes', null, null], [null, 'yatala', null], ['all-categories', null, null]]) {
  ok(`pages: ${a}/${b}`, JSON.stringify(D.directoryPlace(a, b)) === JSON.stringify(want), JSON.stringify(D.directoryPlace(a, b)));
}
for (const [p, want] of [[{}, '/dealers'], [{ state: 'QLD' }, '/dealers/qld'], [{ state: 'QLD', town: 'yatala' }, '/dealers/qld/yatala'], [{ type: 'boats' }, '/dealers/boats'],
  [{ state: 'qld', type: 'boats' }, '/dealers/qld/boats'], [{ state: 'QLD', town: 'yatala', type: 'boats' }, '/dealers/qld/yatala'], [{ state: 'XX' }, '/dealers'], [{ type: 'utes' }, '/dealers'],
  [{ q: '  top   end ' }, '/dealers?q=top+end'], [{ state: 'NT', page: 2 }, '/dealers/nt?page=2'], [{ state: 'NT', q: 'a&b', page: 3 }, '/dealers/nt?q=a%26b&page=3'], [{ page: 1 }, '/dealers']]) {
  ok(`addresses: ${JSON.stringify(p)}`, D.directoryHref(p) === want, D.directoryHref(p));
}

// its words: the reference site's headings in ours, every description 70 to 160 characters for search engines, never "vehicle"
const P = (state, town, type) => ({ state, town, type });
ok('headings', D.directoryTitle(P(null, null, null)) === 'Dealer directory' && D.directoryTitle(P('QLD', null, null)) === 'Dealers in Queensland'
  && D.directoryTitle(P('NT', null, null)) === 'Dealers in the Northern Territory' && D.directoryTitle(P('QLD', 'yatala', null), 'Yatala') === 'Dealers in Yatala, Queensland'
  && D.directoryTitle(P('NT', 'darwin', null), 'Darwin') === 'Dealers in Darwin, Northern Territory' && D.directoryTitle(P(null, null, 'boats')) === 'Boat dealers in Australia'
  && D.directoryTitle(P('ACT', null, 'caravans')) === 'Caravan & motorhome dealers in the Australian Capital Territory');
const places = [P(null, null, null), ...D.DIRECTORY_STATES.map((s) => P(s, null, null)), ...D.DIRECTORY_STATES.map((s) => P(s, 'mount-gravatt-east', null)),
  ...D.DEALER_TYPE_ORDER.map((t) => P(null, null, t)), ...D.DEALER_TYPE_ORDER.flatMap((t) => D.DIRECTORY_STATES.map((s) => P(s, null, t)))];
for (const p of places) {
  const d = D.directoryDescription(p, p.town ? 'Mount Gravatt East' : null);
  ok(`descriptions: 70 to 160 characters (${JSON.stringify(p)})`, d.length >= 70 && d.length <= 160, `${d.length}: ${d}`);
}
ok('descriptions: a suburb with a long name too', [60, 40].every((n) => { const d = D.directoryDescription(P('ACT', 'x', null), 'W'.repeat(n)); return d.length >= 70 && d.length <= 160; }));
ok('descriptions: the categories page\'s too', D.DIRECTORY_WORDS.categoriesDescription.length >= 70 && D.DIRECTORY_WORDS.categoriesDescription.length <= 160);
ok('ledes', D.directoryLede(P('QLD', 'yatala', null), 'Yatala').startsWith('Find dealers in Yatala, Queensland on Tyrebiter.')
  && D.directoryLede(P(null, null, 'boats')) === 'Businesses in Australia with boats & marine for sale on Tyrebiter now, A to Z. See where each one is and get in touch.');
ok('kinds: one for each category the marketplace sells, in its order', JSON.stringify(Object.keys(D.DEALER_TYPES).sort()) === JSON.stringify([...MARKET_CATEGORIES].sort())
  && D.DEALER_TYPE_ORDER.length === MARKET_CATEGORIES.length && D.DEALER_TYPE_ORDER[0] === 'cars');
ok('counts', D.foundLine(0) === 'No dealers found' && D.foundLine(1) === '1 dealer found' && D.foundLine(1234) === '1,234 dealers found'
  && D.listingsLine(0) === STORE_PAGE.locationCount(0) && D.listingsLine(12) === '12 listings');
ok('phone links', D.phoneHref('(07) 3123 4567') === 'tel:0731234567' && D.phoneHref('+61 412 345 678') === 'tel:+61412345678' && D.phoneHref(' 1300 123 456 ') === 'tel:1300123456');
const words = text([D.DIRECTORY_WORDS, D.DEALER_TYPES, places.map((p) => [D.directoryTitle(p, 'Yatala'), D.directoryLede(p, 'Yatala'), D.directoryDescription(p, 'Yatala')]),
  STORES_PAGE.directory]);
ok('words: never "vehicle", "sign in" or "join free"', !/vehicle|sign in|join free/i.test(words));
ok('words: never a promise of who is better', !/\b(best|top-rated|largest|biggest|recommended)\b/i.test(words));

// a store's address: its street, suburb, state and postcode, as its page and the directory show it
for (const [s, want] of [[{ street: '12 Example Street', suburb: 'Launceston', state: 'TAS', postcode: '7250' }, '12 Example Street, Launceston TAS 7250'],
  [{ suburb: 'Launceston', state: 'TAS' }, 'Launceston TAS'], [{ suburb: 'Launceston', state: 'TAS', postcode: '7250' }, 'Launceston TAS 7250'], [{ state: 'TAS' }, 'TAS'], [{}, ''],
  [{ street: ' 12 Example Street ', suburb: null, state: null, postcode: null }, '12 Example Street']]) {
  ok(`addresses: ${want || 'none'}`, storeAddress(s) === want, storeAddress(s));
}
// Your store's checks: where it is, as store_save() checks it (and the API's, by the exported cases)
const store = { slug: 'dirt-road-motors', name: 'Dirt Road Motors' };
for (const [f, want] of [
  [{ suburb: 'Unit 5 Yatala', state: 'QLD' }, 'Check the suburb: letters, spaces, apostrophes and dashes only.'], [{ suburb: "o'connor", state: 'ACT' }, null],
  [{ street: '12 Example Street' }, 'Add the suburb and state with the street address.'], [{ street: '1', suburb: 'Yatala', state: 'QLD' }, 'The street address is 3 to 100 characters.'],
  [{ street: 'Call 0412 345 678', suburb: 'Yatala', state: 'QLD' }, 'Put your phone number and website in their own boxes, not the street address.'],
  [{ street: '12 Example St <b>', suburb: 'Yatala', state: 'QLD' }, "Check the street address: letters, numbers, spaces and , . ' / & # - only."],
  [{ street: " Unit 4/12 O'Brien's  Road, Corner Smith & Co Lane ", suburb: 'Yatala', state: 'QLD', postcode: ' 42 07 ' }, null],
  [{ postcode: '42071', state: 'QLD' }, 'The postcode is 4 numbers.'], [{ postcode: '4207' }, 'Choose the state with the postcode.'],
  [{ postcode: '2000', state: 'qld' }, "That postcode isn't in Queensland."], [{ postcode: '0800', state: 'ACT' }, "That postcode isn't in the Australian Capital Territory."],
  [{ postcode: '', street: '', suburb: '' }, null]]) {
  ok(`your store: ${JSON.stringify(f)}`, storeProblem({ ...store, ...f }) === want, storeProblem({ ...store, ...f }));
}
// the database says the same
const save = fnOf(m110, 'store_save');
for (const w of ["bad_suburb:check the suburb: letters, spaces, apostrophes and dashes only", 'bad_street:the street address is 3 to 100 characters',
  'no_contact_details:put your phone number and website in their own boxes, not the street address', "bad_street:check the street address: letters, numbers, spaces and , . '' / & # - only",
  'bad_street:add the suburb and state with the street address', 'bad_postcode:the postcode is 4 numbers', 'bad_postcode:choose the state with the postcode',
  "bad_postcode:that postcode isn''t in %"]) {
  ok(`your store: the database's words (${w.slice(0, 30)})`, save.includes(`'${w}'`));
}
ok('your store: suburbs and street addresses to the same pattern', save.includes("'^[A-Za-z][A-Za-z ''’.-]{1,59}$'") && save.includes("'^[A-Za-z0-9][A-Za-z0-9 ,.''’/&#-]*$'")
  && read('src/lib/stores.ts').includes("/^[A-Za-z][A-Za-z '’.-]{1,59}$/") && read('src/lib/stores.ts').includes("/^[A-Za-z0-9][A-Za-z0-9 ,.'’/&#-]*$/"));

// the sitemap: the directory and its places, the new website's only; robots.txt keeps the dashboard out, not the directory
const index = { states: [{ state: 'QLD', dealers: 3 }, { state: 'XX', dealers: 1 }, { state: 'NT', dealers: 0 }],
  towns: [{ state: 'QLD', slug: 'yatala', name: 'Yatala', dealers: 2 }, { state: 'QLD', slug: 'boats', name: 'Boats', dealers: 1 }, { state: 'QLD', slug: 'bad slug', name: 'x', dealers: 1 }],
  types: [{ type: 'boats', dealers: 1 }, { type: 'utes', dealers: 2 }], state_types: [{ state: 'QLD', type: 'boats', dealers: 1 }] };
ok('sitemap: each state, suburb and kind with a dealer', JSON.stringify(D.directoryPaths(index)) === JSON.stringify(['/dealers/qld', '/dealers/qld/yatala', '/dealers/boats', '/dealers/qld/boats']),
  JSON.stringify(D.directoryPaths(index)));
ok('sitemap: with the directory\'s own two', JSON.stringify(directorySitemap({ listings: [], stores: [], directory: index }, 'https://t.au').map((e) => e.url).slice(0, 3))
  === JSON.stringify(['https://t.au/dealers', 'https://t.au/dealers/all-categories', 'https://t.au/dealers/qld']) && directorySitemap({ listings: [], stores: [] }, 'https://t.au').length === 2);
ok('sitemap: not the first website\'s', !MARKET_PAGES.some((p) => p.startsWith('/dealers')) && !read('src/app/sitemap.ts').includes('directorySitemap')
  && read('web/src/server.ts').includes('directorySitemap(rows, publicOrigin)'));
ok('robots: the dashboard stays out and the directory is in', robotsTxt('https://t.au').includes('Disallow: /dealer$\n') && robotsTxt('https://t.au').includes('Disallow: /dealer/\n')
  && !ROBOTS_DISALLOW.filter((d) => !d.endsWith('$')).some((d) => '/dealers/qld'.startsWith(d) || '/dealers'.startsWith(d)));
ok('robots: the sitemap\'s rows carry the directory', fnOf(m110, 'sitemap_rows').includes("'directory', dealer_directory_index()"));

// structured data: a business with its address, the directory's list of them
const b = { slug: 'dirt-road-motors', name: 'Dirt Road Motors', phone: '(03) 6123 4567', logo_url: 'https://photos.example/logo.png', street: '12 Example Street',
  suburb: 'Launceston', state: 'TAS', postcode: '7250' };
const j = businessJsonLd(b, 'https://t.au');
ok('structured data: a business', j['@type'] === 'LocalBusiness' && j.url === 'https://t.au/stores/dirt-road-motors' && j.telephone === b.phone && j.image === b.logo_url
  && j.address.streetAddress === '12 Example Street' && j.address.addressLocality === 'Launceston' && j.address.addressRegion === 'TAS' && j.address.postalCode === '7250'
  && j.address.addressCountry === 'AU', JSON.stringify(j));
ok('structured data: no address without a place', !('address' in businessJsonLd({ slug: 'a', name: 'A' }, 'https://t.au')));
const l = businessListJsonLd([b, { slug: 'a', name: 'A' }], 'https://t.au');
ok('structured data: the list', l['@type'] === 'ItemList' && l.itemListElement.length === 2 && l.itemListElement[1].position === 2 && !('@context' in l.itemListElement[0].item)
  && l.itemListElement[0].item.name === 'Dirt Road Motors', JSON.stringify(l));

// the new website: its pages, the footer, the phone's menu and the stores page link to it; never kept private
const routes = read('web/src/app/app.routes.ts');
ok('website: the directory\'s pages', ["path: 'dealers'", "path: 'dealers/all-categories'", "path: 'dealers/:a'", "path: 'dealers/:a/:b'"].every((r) => routes.includes(r))
  && routes.indexOf("path: 'dealers/all-categories'") < routes.indexOf("path: 'dealers/:a'"));
ok('website: in the footer, the phone\'s menu and on the stores page', read('web/src/app/layout/site-footer.ts').includes("['Dealer directory', '/dealers']")
  && read('web/src/app/layout/site-header.ts').includes('routerLink="/dealers"') && read('web/src/app/pages/stores.ts').includes('w.directory'));
const PRIVATE = new RegExp(read('web/src/server.ts').match(/PRIVATE_PAGES = \/(.*)\/;/)[1]);
ok('website: never kept private', !PRIVATE.test('/dealers') && !PRIVATE.test('/dealers/qld/yatala') && PRIVATE.test('/dealer/inbox'));

// what the documents say: Help, the seller and buyer terms, Privacy
const docs = text(LEGAL_DOCS);
ok('legal: Help says how to find one, and how a business gets in', docs.includes('How do I find a dealer near me?') && docs.includes('How does my business get into the dealer directory?'));
ok('legal: the terms and Privacy say so', docs.includes('<b>Dealer directory.</b>') && /street address and postcode/.test(docs));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
