// Dealer services (migrations 107 and 160; src/lib/dealerServices.ts): the reference site's Dealer Services, the six it shows in its
// order, each one's own page on the business's website (the database's rule, word for word) or "Ask about …", where they
// show (a branded store's listings and page), and the words, never "vehicle", saying who may show finance or insurance.
import fs from 'fs';
import * as S from '../../src/lib/dealerServices.ts';
import { WARRANTY_RIGHTS } from '../../src/lib/listing.ts';
import { REFERRER_NOTE } from '../../src/lib/partners.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import * as D from '../../src/lib/dealers.ts';
import * as W from '../../src/lib/dealerWords.ts';
import * as TW from '../../src/lib/teamWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m107 = read('supabase/migrations/20261231000107_dealer_services.sql');
const m160 = read('supabase/migrations/20261231000160_before_you_buy.sql'); // a workshop's licence
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?\\$\\$;`).exec(sql)?.[0] || '';
const fnAll = (sql, name) => { const i = sql.indexOf(`create or replace function public.${name}(`); return i < 0 ? '' : sql.slice(i, sql.indexOf('end $$;', i) + 7); };
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// the six, in the reference site's order: Workshop & Servicing, Parts and Accessories, Trade ins, Finance, Warranties, Insurance
const kinds = /select array\[([^\]]*)\]/.exec(fnOf(m107, 'dealer_service_kinds'))?.[1] || '';
ok("kinds: the reference site's six, in its order, as dealer_service_kinds() says", kinds.replace(/[\s']/g, '') === S.DEALER_SERVICES.map((s) => s.key).join()
  && S.DEALER_SERVICES.map((s) => s.name).join('|') === 'Workshop & servicing|Parts & accessories|Trade-ins|Finance|Warranties|Insurance', kinds);

// a link: the same rule in both places, and the same limit
const sqlRule = /p ~ '(\^https[^\n]*?\$)'/.exec(fnOf(m107, 'dealer_service_link_ok'))?.[1]?.replace(/''/g, "'") || '';
ok('link: the rule is the database\'s, character for character, up to 200 characters', sqlRule === S.SERVICE_LINK.source.replace(/\\\//g, '/') && S.SERVICE_LINK_MAX === 200
  && fnOf(m107, 'dealer_service_link_ok').includes('char_length(p) <= 200'), [sqlRule, S.SERVICE_LINK.source]);
for (const [link, good] of [['https://westside.example.com.au/service', true], ['https://westside.example.com.au', true],
  ["https://westside.example.com.au/parts?brand=isuzu&o=a,b;c=(1)#top", true], ['https://shop.westside.example/p/a%20b', true],
  ['http://westside.example.com.au', false], ['https://westside', false], ['https://localhost/parts', false], ['https://user@westside.example.com.au/x', false],
  ['https://westside.example.com.au:8443/x', false], ['https://westside.example.com.au/a b', false], ['https://westside.example.com.au/<b>', false],
  ['https://westside.example.com.au/"x"', false], ['javascript:alert(1)//https://x.example.com', false], ['HTTPS://WESTSIDE.EXAMPLE.COM.AU', false],
  ['https://192.168.0.1/x', false], [`https://westside.example.com.au/${'x'.repeat(169)}`, false], [`https://westside.example.com.au/${'x'.repeat(168)}`, true]]) {
  ok(`link: ${good ? 'kept' : 'refused'} ${link.slice(0, 60)}`, S.serviceLinkOk(link) === good, link.length);
}

// refused in the database's words, word for word, with the same checks in the same order
const raised = [...(fnAll(m160, 'dealer_services_clean') + fnAll(m160, 'store_services_save') + fnAll(m160, 'stores_workshop_licence')).matchAll(/raise exception 'dealer_services:([^']*(?:''[^']*)*)'/g)].map((m) => m[1].replace(/''/g, "'"));
const said = (w) => errorWords(`dealer_services:${w}`).text;
// (the last two name the workshop's state: ship_place() there, the same words here)
const errorsNow = Object.values(S.SERVICE_ERRORS).map((e) => (typeof e === 'function' ? e('%') : e));
ok('errors: each of the database\'s refusals is one of ours, as members read it', raised.length === 9
  && raised.every((r) => errorsNow.includes(said(r))) && errorsNow.every((e) => raised.some((r) => said(r) === e)), raised);
// a workshop's motor vehicle repairer licence: where one's needed, and how it's written (migration 160)
const licenceStates = /select array\[([^\]]*)\]/.exec(fnOf(m160, 'repair_licence_states'))?.[1].replace(/[\s']/g, '');
const licenceSql = /p ~ '(\^\[A-Za-z0-9\][^\n]*?\$)'/.exec(fnOf(m160, 'repair_licence_ok'))?.[1]?.replace(/''/g, "'");
ok("licence: New South Wales, Western Australia and the ACT, and the database's own rule", licenceStates === S.REPAIR_LICENCE_STATES.join() && licenceSql === S.REPAIR_LICENCE.source.replace(/\\\//g, '/')
  && fnOf(m160, 'repair_licence_ok').includes(`between 3 and ${S.REPAIR_LICENCE_MAX}`), [licenceStates, licenceSql, S.REPAIR_LICENCE.source]);
for (const [n, good] of [['MVRL 12345', true], ['MRB4821', true], ['17000123', true], ['L012345 (WA)', true], ['pending', false], ['12', false], ['', false], ['<b>12345</b>', false], [' 12345', false], ['1'.repeat(61), false]])
  ok(`licence: ${good ? 'kept' : 'refused'} ${n.slice(0, 20)}`, S.repairLicenceOk(n) === good);
const P = S.servicesProblem;
ok('problems: none, or a list of them, is fine; links tidied as the database tidies them', P(null) === null && P(undefined) === null && P([]) === null
  && P([{ kind: 'workshop', link: ' https://westside.example.com.au/service\n' }, { kind: 'finance', link: '' }, { kind: 'parts', link: null }, { kind: 'insurance' }]) === null);
ok('problems: anything but a list of services', P({ workshop: true }) === S.SERVICE_ERRORS.shape && P(['finance']) === S.SERVICE_ERRORS.shape
  && P([null]) === S.SERVICE_ERRORS.shape && P([[{ kind: 'finance' }]]) === S.SERVICE_ERRORS.shape);
ok('problems: the reference site\'s six only, each once', P([{ kind: 'detailing' }]) === S.SERVICE_ERRORS.kind && P([{ kind: 5 }]) === S.SERVICE_ERRORS.kind
  && P([{}]) === S.SERVICE_ERRORS.kind && P([{ kind: 'finance' }, { kind: 'finance', link: '' }]) === S.SERVICE_ERRORS.once);
ok('problems: a workshop gives its licence where one is needed, and only a real one', P([{ kind: 'workshop' }], 'NSW') === S.SERVICE_ERRORS.licenceNeeded('NSW') && P([{ kind: 'workshop', licence: '  ' }], 'WA') === S.SERVICE_ERRORS.licenceNeeded('WA')
  && P([{ kind: 'workshop' }], 'QLD') === null && P([{ kind: 'workshop' }]) === null && P([{ kind: 'parts' }], 'NSW') === null && P([{ kind: 'workshop', licence: ' MVRL  12345 ' }], 'NSW') === null
  && P([{ kind: 'workshop', licence: 'pending' }], 'QLD') === S.SERVICE_ERRORS.licence && P([{ kind: 'parts', licence: 'pending' }], 'NSW') === null
  && S.SERVICE_ERRORS.licenceNeeded('ACT') === 'A workshop in the Australian Capital Territory shows its motor vehicle repairer licence number, so add yours.');
ok('licence: a store with a workshop gives it before it moves to where one is needed, whoever moves it', /create trigger aa_stores_workshop_licence before update of state on public\.stores/.test(m160)
  && fnOf(m160, 'stores_workshop_licence').includes('new.state = any (repair_licence_states())') && S.SERVICE_ERRORS.licenceMove('WA') === 'A workshop in Western Australia shows its motor vehicle repairer licence number. Add yours on Dealer services, then change your state.');
ok('problems: each link its own page, starting https://, up to 200 characters', P([{ kind: 'parts', link: 'http://x.example.com' }]) === S.SERVICE_ERRORS.link
  && P([{ kind: 'parts', link: `https://x.example.com/${'y'.repeat(200)}` }]) === S.SERVICE_ERRORS.long && P([{ kind: 'parts', link: 5 }]) === S.SERVICE_ERRORS.link);

// the tiles: the reference site's order whatever order they come in, unknown ones left out, a link only while it's one we'd keep
const tiles = S.serviceTiles([{ kind: 'insurance', link: null }, { kind: 'detailing', link: 'https://x.example.com' }, { kind: 'parts', link: 'javascript:alert(1)' },
  { kind: 'workshop', link: ' https://westside.example.com.au/service ' }]);
ok('tiles: in the reference site\'s order, each with its name and words, a link only if it\'s one we\'d keep', JSON.stringify(tiles.map((t) => [t.key, t.name, t.about, t.link])) === JSON.stringify([
  ['workshop', 'Workshop & servicing', 'servicing', 'https://westside.example.com.au/service'], ['parts', 'Parts & accessories', 'parts and accessories', null],
  ['insurance', 'Insurance', 'insurance', null]]) && S.serviceTiles(null).length === 0 && S.serviceTiles(undefined).length === 0, tiles);
ok("tiles: a workshop's licence, only a real one, and never another service's", JSON.stringify([[{ kind: 'workshop', licence: ' MVRL  12345 ' }], [{ kind: 'workshop', licence: 'pending' }], [{ kind: 'parts', licence: 'MVRL 12345' }]]
  .map((l) => S.serviceTiles(l)[0].licence ?? null)) === '["MVRL 12345",null,null]');
ok('words: "Ask about finance", the email it fills in, and asking them anywhere else', S.SERVICE_WORDS.ask('finance') === 'Ask about finance'
  && S.SERVICE_WORDS.askText('trade-ins') === "Hi, I'd like to ask about trade-ins." && S.SERVICE_WORDS.askThem === 'Ask them about it'
  && S.SERVICE_WORDS.view === 'View' && S.SERVICE_WORDS.title === 'Dealer services');
ok("words: beside a business's warranties, what a buyer has without one, word for word with a partner's warranty note",
  S.SERVICE_WORDS.warranty === WARRANTY_RIGHTS && REFERRER_NOTE.warranty.endsWith(` ${WARRANTY_RIGHTS}`) && WARRANTY_RIGHTS.includes('consumer guarantee'));

// where they show: with the packages that brand a business's listings (branded_levels()), on its listings and its page
const card = fnOf(m107, 'lot_seller_card');
const card86 = fnOf(read('supabase/migrations/20261231000086_standard_listing_text.sql'), 'lot_seller_card');
const servicesLine = "                       'services', coalesce(s.services, '[]'::jsonb),\n";
ok("listings: a branded store's card is migration 86's with its services added", card.includes(servicesLine) && card.replace(servicesLine, '') === card86);
const page = fnOf(m107, 'store_page');
const page67 = fnOf(read('supabase/migrations/20261227000067_store_sales_stats.sql'), 'store_page');
const pageAdds = ["(to_jsonb(s) -", "'stats_email')\n        || jsonb_build_object('services', case when store_branded(s.id) then coalesce(s.services, '[]'::jsonb) else '[]'::jsonb end),"];
ok("store page: migration 67's, its services while it's branded and none otherwise", page.includes(pageAdds[1])
  && page.replace(pageAdds[0], 'to_jsonb(s) -').replace(pageAdds[1], "'stats_email',") === page67, page.slice(0, 400));
ok('packages: Enhanced, Premium and Ultimate say they include them, the lower levels nothing',
  D.DEALER_TIERS.every((t) => D.DEALER_LEVELS[t].extras.includes('dealer services') === D.BRANDED_LEVELS.includes(t)), D.DEALER_TIERS.map((t) => D.DEALER_LEVELS[t].extras));
const levelNames = D.BRANDED_LEVELS.map((t) => D.DEALER_LEVELS[t].name);
ok('page: says which packages show them, by name', W.SERVICES_PAGE.notBranded.includes(`${levelNames.slice(0, -1).join(', ')} or ${levelNames.at(-1)}`)
  && W.SERVICES_PAGE.savedLater.includes(`${levelNames.slice(0, -1).join(', ')} or ${levelNames.at(-1)}`), levelNames);

// the dealer dashboard: after Listing text, for the owner and managers, in the team's activity
const nav = W.DEALER_NAV.map(([p]) => p);
ok('menu: Dealer services after Listing text, for the owner and managers', nav.indexOf('/dealer/services') === nav.indexOf('/dealer/listing-text') + 1
  && W.DEALER_NAV.some(([p, n]) => p === '/dealer/services' && n === W.SERVICES_PAGE.title) && TW.pageRight('/dealer/services') === 'settings'
  && m107.includes("perform dealer_need('settings');") && fnAll(m107, 'store_services_save').includes("dealer_need('settings')"));
ok('activity: a change to them', TW.activityLine({ who: 'Sue Staff', action: 'services', detail: { count: 4 } }) === 'Sue Staff changed the dealer services'
  && m107.includes("'spin_remove', 'services'));"));
ok("words: who may show finance and insurance, and never \"vehicle\"", W.SERVICES_PAGE.rules.includes('need a licence') && W.SERVICES_PAGE.rules.includes('licensed lender or insurer')
  && !/\bvehicles?\b/i.test((text(W.SERVICES_PAGE) + text(S.SERVICE_WORDS) + text(S.DEALER_SERVICES) + text(S.SERVICE_ERRORS)).replaceAll('motor vehicle repairer licence', '')));

console.log(`services: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
