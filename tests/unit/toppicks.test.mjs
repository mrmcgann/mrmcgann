// Top picks (migration 108; src/lib/dealerWords.ts): the "Top picks" on a Trade Me Motors dealer's Micro-Site. Up to 10 of
// a business's own live listings, in its own order, shown first on its store's page; the database's rules and refusals,
// word for word; the store's page as it was, with them added; who chooses them (the stock right); the menu, the team's
// activity and roles; and the words, never "vehicle", never our recommendation.
import fs from 'fs';
import * as W from '../../src/lib/dealerWords.ts';
import * as TW from '../../src/lib/teamWords.ts';
import { STORE_PAGE } from '../../src/lib/pageWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m107 = read('supabase/migrations/20261231000107_dealer_services.sql');
const m108 = read('supabase/migrations/20261231000108_top_picks.sql');
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?\\$\\$;`).exec(sql)?.[0] || '';
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// how many: the database's, in its function and its check
ok('max: 10, as top_picks_max() and the stores\' check say', W.TOP_PICKS_MAX === 10 && fnOf(m108, 'top_picks_max').includes('select 10')
  && m108.includes('check (cardinality(top_picks) <= 10 and array_position(top_picks, null) is null)'));

// the refusals, word for word with store_top_picks_save()'s (a passthrough, capitalised with a full stop), in its order
const save = m108.slice(m108.indexOf('create or replace function public.store_top_picks_save('), m108.indexOf('end $$;', m108.indexOf('create or replace function public.store_top_picks_save(')));
const said = (t) => `${t[0].toUpperCase()}${t.slice(1)}.`;
for (const [key, sql] of [['shape', "top_picks:your top picks didn''t come through, so try again"], ['once', 'top_picks:each listing is picked once'],
  ['many', 'top_picks:choose up to % listings'], ['live', 'top_picks:choose from your live listings']]) {
  const words = sql.replace('top_picks:', '').replace(/''/g, "'").replace(/%/g, String(W.TOP_PICKS_MAX));
  ok(`refusal (${key}): the database's words`, save.includes(`'${sql}'`) && W.TOP_PICK_ERRORS[key] === said(words), [W.TOP_PICK_ERRORS[key], words]);
}
ok('refusals: in the database\'s order (each once, then how many, then whose)', save.indexOf('picked once') < save.indexOf('choose up to') && save.indexOf('choose up to') < save.indexOf('your live listings'));
ok('refusals: passed through in the API\'s words', errorWords('top_picks:choose from your live listings').text === W.TOP_PICK_ERRORS.live
  && errorWords('top_picks:each listing is picked once').text === W.TOP_PICK_ERRORS.once);
const live = [11, 12, 13, 14];
for (const [picks, want] of [[[], null], [[12, 11], null], [[11, 11], W.TOP_PICK_ERRORS.once], [[1.5], W.TOP_PICK_ERRORS.shape], [[0], W.TOP_PICK_ERRORS.shape],
  [Array.from({ length: 11 }, (_, i) => 900 + i), W.TOP_PICK_ERRORS.many], [[11, 99], W.TOP_PICK_ERRORS.live], [[11, 11, ...Array.from({ length: 10 }, (_, i) => 900 + i)], W.TOP_PICK_ERRORS.once]]) {
  ok(`problem: ${JSON.stringify(picks).slice(0, 40)}`, W.topPicksProblem(picks, live) === want, W.topPicksProblem(picks, live));
}

// the store's page: migration 107's, with its top picks (still live, in its order) and never the column itself
const page = fnOf(m108, 'store_page');
const page107 = fnOf(m107, 'store_page');
const picksLine = ",\n      'top_picks', to_jsonb(store_top_picks_live(s.id)))";
ok("store page: migration 107's, with its top picks added and the column left out", page.includes(picksLine) && page.includes("'stats_email' - 'top_picks')")
  && page.replace(picksLine, ')').replace("'stats_email' - 'top_picks')", "'stats_email')") === page107, page.slice(0, 300));
const liveFn = fnOf(m108, 'store_top_picks_live');
ok('what shows: its own live listings among them, in its order', liveFn.includes('with ordinality t(id, n)') && liveFn.includes('order by t.n')
  && liveFn.includes("l.seller_id = s.owner_id and l.status = 'live'") && m108.includes('revoke all on function public.store_top_picks_live(bigint) from public, anon, authenticated;'));

// who chooses them: the stock (the owner, a manager, its stock person), in the team's activity
ok('right: the stock', m108.includes("declare a jsonb := dealer_need('stock');") && TW.pageRight('/dealer/top-picks') === 'stock'
  && TW.TEAM_ROLES.filter((r) => r.rights.includes('stock')).map((r) => r.id).join() === 'owner,manager,stock');
ok('roles: a manager\'s and its stock person\'s say so, a sales person\'s doesn\'t', TW.roleCan('stock').includes('top picks') && TW.roleCan('manager').includes('top picks')
  && !TW.roleCan('sales').includes('top picks'));
ok('activity: a change to them', TW.activityLine({ who: 'Sue Staff', action: 'top_picks', detail: { count: 3 } }) === 'Sue Staff changed the top picks'
  && m108.includes("'services', 'top_picks'));"));
const nav = W.DEALER_NAV.map(([p]) => p);
ok('menu: Top picks after Stock', nav.indexOf('/dealer/top-picks') === nav.indexOf('/dealer/stock') + 1
  && W.DEALER_NAV.some(([p, n]) => p === '/dealer/top-picks' && n === W.TOP_PICKS_PAGE.title));

// finding a listing by its title, stock number or number
const l = { id: 10590, title: '2008 Kenworth T401 Prime Mover', stock_ref: 'KW-77' };
ok('find: by its title, stock number or number, any case', W.topPickMatches(l, 'kenworth') && W.topPickMatches(l, 'kw-7') && W.topPickMatches(l, '10590')
  && W.topPickMatches(l, '#10590') && W.topPickMatches(l, '  ') && !W.topPickMatches(l, '1059') && !W.topPickMatches(l, 'isuzu'));
ok('words: a listing\'s line', W.TOP_PICKS_PAGE.listing(10590, 'KW-77', '$89,990') === 'Listing 10590, stock number KW-77 · $89,990'
  && W.TOP_PICKS_PAGE.listing(10591, null, null) === 'Listing 10591' && W.TOP_PICKS_PAGE.picks(3, 10) === 'Your top picks (3 of 10)'
  && W.TOP_PICKS_PAGE.full(10) === "You've chosen 10. Remove one to add another.");

// the store's page heading, and the words: never "vehicle", never our recommendation
ok('store page: its heading', STORE_PAGE.topPicks === 'Top picks.');
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(text(W.TOP_PICKS_PAGE) + text(W.TOP_PICK_ERRORS) + STORE_PAGE.topPicks));
const terms = text(LEGAL_DOCS);
ok('legal: the buyer terms, seller terms and Help say they\'re the business\'s own choice, not our recommendation',
  terms.includes('Its top picks are its own choice, not our recommendation of the business or its listings.')
  && terms.includes('<b>Top picks.</b>') && terms.includes("not our recommendation, and what we say above about your store applies to them")
  && terms.includes("What are a store's top picks?"));

console.log(`top picks: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
