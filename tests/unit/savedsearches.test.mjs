// Saved searches that say how many listings are new (migration 153; register section 102; src/lib/savedSearches.ts), as
// the reference site's app counts them: the limits held to the database's, a count worked out by the search's own rules (the
// database's and the search engine's), a visit that lasts through a reload, the words ("New listing", never "New" alone:
// the listing's new, not what's for sale), what opens one, both apps and the API with the same, the pages they're on, and
// Help and Privacy saying so.
import fs from 'fs';
import * as S from '../../src/lib/savedSearches.ts';
import { FILTER_KEYS, cleanFilters, countedSearch } from '../../src/lib/search.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m153 = read('supabase/migrations/20261231000153_saved_search_counts.sql');
const fn = (name) => { const a = m153.indexOf(`create or replace function public.${name}(`); return a < 0 ? '' : m153.slice(a, m153.indexOf('$$;', a)); };
const W = S.SAVED_SEARCHES, id = '0d0e0f00-1111-4222-8333-444455550000';

// ---- the database
ok('the limits are the database\'s', fn('saved_search_limits').includes(`'${JSON.stringify(S.SAVED_SEARCH_LIMITS).replace(/([:,])/g, '$1 ')}'::jsonb`), fn('saved_search_limits'));
const count = fn('search_count_since');
ok('a count: live listings that match by the search\'s own rules, gone live since', count.includes('search_prep(') && count.includes('search_where(g)') && count.includes('l.published_at > $2') && !/current_date|starts_at/.test(count), count);
ok('a count: what\'s live now, whichever order they saved, and no further than asked', count.includes("f - 'view' - 'sort'") && count.includes('limit $3'));
const seen = fn('saved_search_seen').replace(/\s+/g, ' ');
ok('opening one: their own only', seen.includes('s.id = p_id and s.user_id = (select auth.uid())') && !/security definer/.test(seen));
ok('opening one again within half an hour is the same visit, and a look is taken to be a little earlier',
  seen.includes("make_interval(mins => (v_limits->>'gapMinutes')::int) then s.seen_at else coalesce(s.seen_before, s.seen_at) end")
  && seen.includes("greatest(s.seen_at, now() - make_interval(secs => (v_limits->>'graceSeconds')::int))"), seen);
ok('only a member opens one', m153.includes('revoke all on function public.saved_search_seen(uuid) from public, anon;'));
ok('a look is taken to be at least as far back as results can be old: listed as they looked, it\'s counted next time, never missed', (() => {
  // what the API searches is a second behind the database (LiveFeed; so many more when it's struggling, and past ten it asks the database), it keeps a
  // page of results for a while, then Fastly keeps the API's answer, and serves the old one while it asks again
  const pub = read('api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs');
  const lots = pub.slice(pub.indexOf('Task<IResult> SearchLots('), pub.indexOf('Task<IResult> Lot('));
  const kept = Number(/\$"search:\{f\}:\{page\}:\{\(counts \? 1 : 0\)\}", TimeSpan\.FromSeconds\((\d+)\)/.exec(lots)?.[1]);
  const behind = Number(/EveryMs \{ get; set; \} = (\d+)/.exec(read('api/src/Tyrebiter.Api/Search/LiveFeed.cs'))?.[1]) / 1000;
  const [, edge, stale] = (/Edge\.Public\(ctx, (\d+), (\d+)\)/.exec(lots) || []).map(Number);
  return kept > 0 && edge > 0 && stale > 0 && behind > 0 && S.SAVED_SEARCH_LIMITS.graceSeconds >= 2 * behind + kept + edge + stale;
})());

// ---- the words and the sums
ok('beside each: "3 new", "99+ new", nothing at none', S.newCount(3) === '3 new' && S.newCount(99) === '99 new' && S.newCount(100) === '99+ new' && S.newCount(0) === null && S.newCount(null) === null);
ok('over its results', S.newLine(1) === '1 new listing since you last looked.' && S.newLine(12) === '12 new listings since you last looked.' && S.newLine(500) === '99+ new listings since you last looked.'
  && S.newLine(0) === 'Nothing new since you last looked.' && S.newLine(null) === null && S.newLine(undefined) === null);
ok('the mark is "New listing", never "New" alone (a used ute marked "New" would mislead)', W.tag === 'New listing' && !Object.values(W).includes('New'));
ok('the words: never "vehicle" or "sign in"', !/\bvehicles?\b|sign in/i.test(JSON.stringify(W)));
ok('new is what went live after they looked', S.isNew('2026-12-27T01:00:00Z', '2026-12-26T01:00:00Z') && !S.isNew('2026-12-26T01:00:00Z', '2026-12-26T01:00:00Z') && !S.isNew(null, '2026-12-26T01:00:00Z') && !S.isNew('2026-12-27T01:00:00Z', undefined));
ok('those with something new first, six at the most', (() => {
  const list = [0, 2, null, 5, 0, 0, 1, 0].map((n, i) => ({ id: String(i), new_count: n }));
  return S.savedFirst(list).map((s) => s.id).join() === '1,3,6,0,2,4' && S.savedFirst(list, 2).length === 2 && S.savedFirst([]).length === 0;
})());

// ---- what opens one
ok('its filters, newest first while something\'s new, and which one it is', JSON.stringify(S.savedParams({ id, query: { cat: 'cars', make: 'Toyota' }, new_count: 2 })) === JSON.stringify({ cat: 'cars', make: 'Toyota', sort: 'newest', saved: id })
  && JSON.stringify(S.savedParams({ id, query: { cat: 'cars' }, new_count: 0 })) === JSON.stringify({ cat: 'cars', saved: id }) && JSON.stringify(S.savedParams({ id, query: null })) === JSON.stringify({ saved: id }));
ok('an address only ever names one written as ours are', S.savedId(id) === id && S.savedId(id.toUpperCase()) === id && S.savedId('everything') === null && S.savedId("0d0e0f00-1111-4222-8333-444455550000'--") === null && S.savedId(null) === null);
ok('which one it is is never a filter, nor counted with the searches', !FILTER_KEYS.includes(S.SAVED_PARAM) && !(S.SAVED_PARAM in cleanFilters({ cat: 'cars', saved: id })) && !JSON.stringify(countedSearch({ cat: 'cars', saved: id })).includes(id));

// ---- the API: the same rules in the database and in the search engine, a saved search's own words from here
const api = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).saved;
ok('the API\'s words and the most it counts are these', api.most === S.SAVED_SEARCH_LIMITS.most && api.words.gone === W.gone && api.words.login === W.login);
const engine = read('api/src/Tyrebiter.Api/Search/EngineQuery.cs'), service = read('api/src/Tyrebiter.Api/Search/SearchService.cs'), ends = read('api/src/Tyrebiter.Api/Endpoints/SavedSearchEndpoints.cs');
ok('the search engine counts by the same filters as its searches, the database when it can\'t', engine.includes('CountSince(') && service.includes('EngineCountsAsync(') && service.includes('search_count_since('));
ok('counts are the member\'s own, never kept at the edge', (ends.match(/Edge\.Private\(ctx\)/g) || []).length === 2 && ends.includes('SavedSearches.Most + 1'));
ok('the watchlist\'s saved searches say the same', read('api/src/Tyrebiter.Api/Endpoints/BuyingEndpoints.cs').includes('SavedSearchEndpoints.Row('));

// ---- both apps: the same words, the same cases
const shared = JSON.stringify({ limits: { most: S.SAVED_SEARCH_LIMITS.most, home: S.SAVED_SEARCH_LIMITS.home }, words: W });
for (const [app, p] of [['iPhone', 'ios/Tyrebiter/Resources/shared.json'], ['Android', 'android/app/src/main/assets/shared.json']]) {
  const w = JSON.parse(read(p)).words.saved;
  ok(`the ${app} app has the same limits and words`, w.limits.most === S.SAVED_SEARCH_LIMITS.most && w.limits.home === S.SAVED_SEARCH_LIMITS.home
    && Object.entries(w.words).every(([k, v]) => W[k] === v) && ['title', 'lede', 'all', 'count', 'nothing', 'one', 'some', 'none', 'results', 'tag'].every((k) => w.words[k]), shared);
}
const cases = JSON.parse(read('tests/fixtures/words/app.json'));
ok('and is held to these sums', ['savedCounts', 'savedNew', 'savedFirst', 'savedParams'].every((k) => cases[k]?.length >= 5));
const ios = read('ios/TyrebiterKit/Sources/TyrebiterKit/Route.swift'), droid = read('android/app/src/main/java/au/com/tyrebiter/app/ui/Routes.kt');
ok('an alert about new matches opens the saved searches in both apps', ios.includes('url?.fragment == "searches" ? .savedSearches : .watchlists') && droid.includes('if (uri.rawFragment == "searches") SavedSearches else Watchlists'));
ok('back in the app, both ask again what\'s new', read('ios/Tyrebiter/Sources/DiscoverView.swift').includes('.onReturn { await model.load(app.api); await saved.load(')
  && read('android/app/src/main/java/au/com/tyrebiter/app/ui/SavedSearches.kt').includes('LifecycleResumeEffect(signedIn, pulls)'));
ok('neither app marks a listing "New" alone', !/"New"/.test(read('ios/Tyrebiter/Sources/SavedSearchViews.swift') + read('ios/Tyrebiter/Sources/SearchViews.swift')
  + read('android/app/src/main/java/au/com/tyrebiter/app/ui/SavedSearches.kt') + read('android/app/src/main/java/au/com/tyrebiter/app/ui/SearchScreens.kt')));

// ---- the website
const home = read('web/src/app/pages/home.ts'), row = read('web/src/app/shared/saved-searches.ts');
ok('the home page: after its ad spot, before Look again', home.indexOf('<tb-saved-searches />') > home.indexOf('spot="home"') && home.indexOf('<tb-saved-searches />') < home.indexOf('<tb-look-again />'));
ok('the home page: in the browser, only logged in', row.includes('afterNextRender') && row.includes('hasCookie()'));
const page = read('web/src/app/pages/search.ts');
ok('the results: which one it is, kept through the order and the next page, dropped when the search changes', /sort\(v: string\)[^\n]*SAVED_PARAM/.test(page) && /pageParams\(page: number\)[^\n]*SAVED_PARAM/.test(page));
ok('the results: opened once they\'re here, each new one marked', page.includes('/api/saved-searches/${id}/seen') && page.includes('[mark]='));

// ---- the copy
const help = JSON.stringify(MARKET_HELP), privacy = JSON.stringify(MARKET_PRIVACY);
ok('Help: what the numbers are', help.includes('What do the numbers on my saved searches mean?') && help.includes(`${S.SAVED_SEARCH_LIMITS.most}+ means more than ${S.SAVED_SEARCH_LIMITS.most}`)
  && help.includes(`each marked ${W.tag}`) && help.includes("New means just listed on Tyrebiter, not that what's for sale is new"));
ok('Help: how many can be saved is the API\'s number', help.includes('Save a search from its results (up to 50)') && /count\(\*\) from saved_searches[^\n]*>= 50\)/.test(read('api/src/Tyrebiter.Api/Endpoints/MemberEndpoints.cs')));
ok('Privacy: we keep when they last opened each', privacy.includes("the searches you save (with when you last opened each, so we can count what's new on it)"));
ok('they go with the account', /delete from saved_searches where user_id = p_user/.test(read('supabase/migrations/20261220000060_marketplace_account_deletion.sql')));

console.log(`saved searches: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
