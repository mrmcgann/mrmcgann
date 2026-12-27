// Other locations (migration 109; src/lib/dealerWords.ts): "Explore our ranges at other locations" on a reference-site
// dealer's store page. A business's stores link up as a group by agreement, and each store's page lists the group's
// others on show; the database's rules and refusals, word for word; the store's page as it was, with them added; who links
// them (the settings right); the menu, the team's activity, our team's words; and the words, never "vehicle".
import fs from 'fs';
import * as W from '../../src/lib/dealerWords.ts';
import * as TW from '../../src/lib/teamWords.ts';
import { STORE_PAGE } from '../../src/lib/pageWords.ts';
import { STORES_ADMIN } from '../../src/lib/staffWords.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m108 = read('supabase/migrations/20261231000108_top_picks.sql');
const m109 = read('supabase/migrations/20261231000109_other_locations.sql');
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?\\$\\$;`).exec(sql)?.[0] || '';
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// how many: the database's
ok('max: 20, as store_group_max() says', W.LOCATIONS_MAX === 20 && fnOf(m109, 'store_group_max').includes('select 20'));

// every refusal, word for word with the database's (a passthrough, capitalised with a full stop), and each one there
const said = (t) => `${t[0].toUpperCase()}${t.slice(1)}.`;
const refusals = [...m109.matchAll(/'store_locations:((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'").replace(/%/g, String(W.LOCATIONS_MAX)));
const words = Object.values(W.LOCATION_ERRORS);
ok('refusals: the database\'s are all here', refusals.length >= 13 && refusals.every((r) => words.includes(said(r))), refusals.filter((r) => !words.includes(said(r))));
ok('refusals: and each here is the database\'s', words.every((w) => refusals.map(said).includes(w)), words.filter((w) => !refusals.map(said).includes(w)));
ok('refusals: passed through in the API\'s words', errorWords("store_locations:that's your own store").text === W.LOCATION_ERRORS.own
  && errorWords('store_locations:a group has up to 20 locations').text === W.LOCATION_ERRORS.many
  && errorWords("store_locations:there's no store on show at that address").text === W.LOCATION_ERRORS.none);

// the other store's page from its address as copied, as store_locations_ask() reads it
const ask = fnOf(m109, 'store_locations_ask');
ok('address: read the database\'s way', ask.includes("if v_slug ~ '(^|/)stores/' then v_slug := substring(v_slug from '(?:^|/)stores/([^/?#[:space:]]*)'); end if;")
  && ask.includes("if v_slug !~ '^[a-z0-9][a-z0-9-]{2,39}$' then"));
for (const [given, want] of [['stella-motors', 'stella-motors'], ['  Stella-Motors ', 'stella-motors'], ['https://www.tyrebiter.com.au/stores/stella-motors', 'stella-motors'],
  ['https://tyrebiter.com.au/stores/Stella-Motors-Yatala?cat=trucks#top', 'stella-motors-yatala'], ['tyrebiter.com.au/stores/stella-motors/', 'stella-motors'],
  ['stores/stella-motors', 'stella-motors'], ['https://tyrebiter.com.au/stores/', null], ['Stella Motors', null], ['', null], ['st', null],
  ['https://tyrebiter.com.au/lot/10590', null], ['-stella', null], [`a${'b'.repeat(40)}`, null]]) {
  ok(`address: ${JSON.stringify(given)}`, W.locationSlug(given) === want, W.locationSlug(given));
}

// the store's page: migration 108's, with its other locations added
const page = fnOf(m109, 'store_page');
const line = ",\n      'locations', store_locations_shown(s.id))";
ok("store page: migration 108's, with its other locations added", page.includes(line) && page.replace(line, ')') === fnOf(m108, 'store_page'), page.slice(-300));
const shown = fnOf(m109, 'store_locations_shown');
ok('listed: the group\'s others on show, by name, with what a card needs and never whose it is', shown.includes('g.store_id <> m.store_id') && shown.includes('store_live(o)')
  && shown.includes('order by lower(o.name), o.id') && !shown.includes("'owner_id'") && !shown.includes("'id'") && shown.includes("'listings'"));
ok('the server\'s own: what shows, the groups and tidying', ['store_group_of(bigint)', 'store_locations_shown(bigint)', 'store_location_out(bigint)', 'store_locations_prune()']
  .every((f) => m109.includes(`'public.${f}'`)) && m109.includes('revoke all on public.store_groups, public.store_group_members, public.store_location_asks from public, anon, authenticated;'));

// who links them: the settings (the owner, a manager), in the team's activity
for (const f of ['store_locations', 'store_locations_ask', 'store_locations_cancel', 'store_locations_answer', 'store_locations_leave']) {
  ok(`right: ${f} needs the settings`, fnOf(m109, f).includes("dealer_need('settings')"));
}
ok('right: the page needs the settings', TW.pageRight('/dealer/locations') === 'settings'
  && TW.TEAM_ROLES.filter((r) => r.rights.includes('settings')).map((r) => r.id).join() === 'owner,manager');
ok('activity: the kinds the database keeps', m109.includes("'location_ask', 'location_cancel', 'location_answer', 'location_leave'));"));
const line_ = (action, detail) => TW.activityLine({ who: 'Sue Staff', action, detail });
ok('activity: in words', line_('location_ask', { store: 'Coast Utes' }) === 'Sue Staff asked Coast Utes to link your stores'
  && line_('location_cancel', { store: 'Coast Utes' }) === 'Sue Staff cancelled the ask to Coast Utes'
  && line_('location_answer', { store: 'Coast Utes', accept: true }) === 'Sue Staff linked your store with Coast Utes'
  && line_('location_answer', { store: 'Coast Utes', accept: false }) === "Sue Staff declined Coast Utes's ask to link your stores"
  && line_('location_leave', {}) === 'Sue Staff unlinked your store from its other locations'
  && line_('location_leave', { tyrebiter: true, why: 'x' }) === 'Tyrebiter unlinked your store from its other locations');
const nav = W.DEALER_NAV.map(([p]) => p);
ok('menu: Other locations after Dealer services', nav.indexOf('/dealer/locations') === nav.indexOf('/dealer/services') + 1
  && W.DEALER_NAV.some(([p, n]) => p === '/dealer/locations' && n === W.LOCATIONS_PAGE.title));

// the page's words
ok('words: an ask, and what accepting does', W.LOCATIONS_PAGE.asks('Coast Utes', 'Caloundra QLD') === 'Coast Utes (Caloundra QLD) would like to link its store with yours.'
  && W.LOCATIONS_PAGE.asks('Coast Utes', '') === 'Coast Utes would like to link its store with yours.'
  && W.LOCATIONS_PAGE.joinsThem(['A', 'B', 'C']) === "It's linked with A, B and C already: accept, and your store joins them."
  && W.nameList(['A']) === 'A' && W.nameList(['A', 'B']) === 'A and B' && W.nameList([]) === '');
ok('words: what our team did, with why', W.LOCATIONS_PAGE.removed('21 December 2026', "It isn't one of yours.") === "Tyrebiter took your store out of its group on 21 December 2026: It isn't one of yours."
  && W.LOCATIONS_PAGE.removed('21 December 2026', null) === 'Tyrebiter took your store out of its group on 21 December 2026.'
  && W.locationPlace({ suburb: 'Wacol', state: 'QLD' }) === 'Wacol QLD' && W.locationPlace({ suburb: null, state: 'QLD' }) === 'QLD');
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(text(W.LOCATIONS_PAGE) + text(W.LOCATION_ERRORS) + STORE_PAGE.locations + STORES_ADMIN.locationsLede));

// the store's page heading, the reference site's, and each location's count
ok('store page: the reference site\'s heading', STORE_PAGE.locations === 'Explore our ranges at other locations.');
ok('store page: how many each has live', STORE_PAGE.locationCount(0) === 'Nothing live right now' && STORE_PAGE.locationCount(1) === '1 listing'
  && STORE_PAGE.locationCount(12) === '12 listings');

// our team's: taking a store out, saying why, in the admin log
const out = fnOf(m109, 'admin_store_location_out');
ok('staff: only our team, saying why', out.includes("if not is_admin() then raise exception 'forbidden'; end if;") && out.includes("raise exception 'reason_needed'")
  && STORES_ADMIN.locations(['A', 'B']) === 'Other locations: A, B' && /owner sees/.test(STORES_ADMIN.locationOutWhy)
  && ACTION_WORDS.locationOut.includes('its owner has been told why'));
const storesPage = read('web/src/app/pages/admin/stores.ts');
const everyday = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs');
ok('staff: Admin -> Stores takes one out, and the API takes it', storesPage.includes('action="location-out"') && everyday.includes('case "location-out":'));

// the legal copy says it
const terms = text(LEGAL_DOCS);
ok('legal: the buyer terms, seller terms, Help and Privacy say so', terms.includes('<b>Other locations.</b>') && terms.includes("What are a store's other locations?")
  && terms.includes('the other locations it') && terms.includes('An ask to link a store with another location'));

console.log(`other locations: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
