// Listings you might like (migration 134; src/lib/suggestWords.ts; register section 83), the way the reference site's home page has
// "Recommended for You" and compares a car with similar cars by make, model, age and price: the limits held to the
// database's, likeness never paid for, a member's worked out for them alone (never one they've looked at, watch, bid on
// or are selling) with a switch that turns them off, a listing's similar listings matched on make and model, the
// website's home row (after what sellers paid for) and switch, both apps' Discover and switch, never called
// "recommended", and the legal copy saying so.
import fs from 'fs';
import * as S from '../../src/lib/suggestWords.ts';
import { LOT_WORDS } from '../../src/lib/buyWords.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m134 = read('supabase/migrations/20261231000134_listings_you_might_like.sql');
const words = JSON.stringify({ row: S.SUGGESTIONS, sw: S.SUGGEST_SWITCH });

// the limits: the database's own
const lim = m134.match(/suggest_limits\(\) returns jsonb[^$]*\$\$\s*select '([^']+)'::jsonb/);
ok("the limits are the database's", lim && JSON.stringify(JSON.parse(lim[1])) === JSON.stringify(S.SUGGEST_LIMITS), lim?.[1]);
ok('a row of 8, 8 similar, 24 at most, the strongest 12 interests', S.SUGGEST_LIMITS.home === 8 && S.SUGGEST_LIMITS.similar === 8
  && S.SUGGEST_LIMITS.max === 24 && S.SUGGEST_LIMITS.seeds === 12);
ok('the API asks for at most the most there can be', read('api/src/Tyrebiter.Api/Endpoints/SuggestEndpoints.cs').includes(`Math.Min(n, ${S.SUGGEST_LIMITS.max})`));

// likeness: the subject's own facts, never what anyone paid
const like = m134.slice(m134.indexOf('create or replace function public.lot_likeness'), m134.indexOf('create index if not exists lots_live_cat_kind'));
ok('likeness: the make and model, kind, year, price, kilometres, fuel, gearbox and state', ['make', 'model', 'kind', 'year', 'price', 'km', 'fuel', 'trans', 'state']
  .every((k) => like.includes(`'${k}'`)), like.slice(0, 200));
ok('likeness: nothing in another category', /s->>'cat' is distinct from c\.category then return 0/.test(like));
ok('likeness: never a package, a promotion or a dealer\'s level', !/promo_rank|package|extras|featured|home_feature|highlighted|dealer_tier/.test(like));
const similar = m134.slice(m134.indexOf('create or replace function public.lot_similar'), m134.indexOf('alter table public.profiles add column if not exists suggest_listings'));
ok("similar: never the seller's own, only live, read as the caller", /c\.seller_id is distinct from me\.seller_id/.test(similar)
  && /c\.status = 'live'/.test(similar) && !/security definer/.test(similar) && !/promo_rank/.test(similar));
ok('similar: the same make and model first', similar.indexOf('lower(c.model) = me.md') > 0 && similar.indexOf('lower(c.model) = me.md') < similar.indexOf('c.kind = me.kind'));

// a member's: as them, the switch, never what they've looked at, watch, bid on or sell, nothing kept
const mine = m134.slice(m134.indexOf('create or replace function public.my_suggestions'), m134.indexOf('create or replace function public.suggestions_on'));
ok('a member\'s: as the member, only while their switch is on', /v_uid uuid := auth\.uid\(\)/.test(mine) && /p\.suggest_listings into v_on/.test(mine) && /if v_on and v_lim > 0/.test(mine));
ok("never one they've looked at, watch, bid on or are selling", /not exists \(select 1 from recently_viewed r where r\.member = v_uid/.test(mine)
  && /not exists \(select 1 from watchlist x where x\.user_id = v_uid/.test(mine) && /not exists \(select 1 from max_bids b where b\.bidder_id = v_uid/.test(mine)
  && /l\.seller_id is distinct from v_uid/.test(mine));
ok('from what they looked at, watched and bid on in the last 90 days, and their saved searches', /recently_viewed_days\(\)/.test(mine)
  && /from recently_viewed r/.test(mine) && /from watchlist x/.test(mine) && /from max_bids b/.test(mine) && /saved_search_seed\(ss\)/.test(mine));
ok('never paid for, and nothing new kept', !/promo_rank|package|featured|home_feature/.test(mine) && !/create table/i.test(m134)
  && !/insert into/i.test(m134));
ok('the switch: on unless they turn it off', /add column if not exists suggest_listings boolean not null default true/.test(m134));
ok("anyone not logged in can't ask for anyone's", /revoke all on function public\.my_suggestions\(int\) from public, anon/.test(m134)
  && /revoke all on function public\.suggestions_on\(boolean\) from public, anon/.test(m134)
  && /revoke all on function public\.saved_search_seed\(public\.saved_searches\) from public, anon, authenticated/.test(m134));

// the words: never "recommended" (paid placement, stores and ads aren't our recommendation), never "vehicle"
ok('the words never say recommend', !/recommend/i.test(words), words);
ok('the words: never "vehicle", "Sign in" or a pop-up\'s', !/\bvehicles?\b|sign in|\bOK\b/i.test(words), words);
ok('the switch says only they see them and nobody pays', /Only you see them/.test(S.SUGGEST_SWITCH.hint) && /nobody can pay to be in them/.test(S.SUGGEST_SWITCH.hint));
ok("a listing's own: the reference site's words", LOT_WORDS.similar === 'Other listings you might like');
ok('the apps have the same words', (() => {
  const ios = JSON.parse(read('ios/Tyrebiter/Resources/shared.json')).words.suggest;
  const android = JSON.parse(read('android/app/src/main/assets/shared.json')).words.suggest;
  const ours = JSON.stringify({ limits: S.SUGGEST_LIMITS, row: S.SUGGESTIONS, switch: S.SUGGEST_SWITCH });
  return JSON.stringify(ios) === ours && JSON.stringify(android) === ours;
})());

// the API: a listing's similar listings in its bundle, a member's suggestions, and the switch on Recently viewed
const pub = read('api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs');
// (worked out from what each server has in memory, LiveIndex.Similar(), by lot_similar()'s own rules: LiveIndexTests holds one to the other)
ok("the listing's page carries its similar listings, in order", new RegExp(`SimilarShown = ${S.SUGGEST_LIMITS.similar};`).test(pub) && pub.includes('await search.SimilarAsync(id, SimilarShown)') && pub.includes('select to_json(lot_similar($1, $2))::text'));
const sug = read('api/src/Tyrebiter.Api/Endpoints/SuggestEndpoints.cs');
ok("a member's at /api/suggestions, never kept at the edge", /MapGet\("\/api\/suggestions"/.test(sug) && /Edge\.Private\(ctx\)/.test(sug) && /my_suggestions\(\$1::int\)/.test(sug));
ok('mapped', read('api/src/Tyrebiter.Api/Program.cs').includes('doors.MapSuggestEndpoints();'));
const recent = read('api/src/Tyrebiter.Api/Endpoints/RecentEndpoints.cs');
ok('the switch rides on Recently viewed', recent.includes("'suggest', p.suggest_listings and p.deleted_at is null") && recent.includes('select suggestions_on($1::boolean)'));

// the website: the home row after what sellers paid for, the switch on Recently viewed
const home = read('web/src/app/pages/home.ts');
ok('the home page: after Featured, before Closing soon', home.indexOf('<tb-you-might-like />') > home.indexOf('home-featured')
  && home.indexOf('<tb-you-might-like />') < home.indexOf('home-ending'));
const row = read('web/src/app/shared/you-might-like.ts');
ok('the home row: asked in the browser, only when logged in, About these to the switch', /afterNextRender/.test(row) && /hasCookie\(\)/.test(row)
  && row.includes('routerLink="/account/recently-viewed" fragment="suggest"'));
const page = read('web/src/app/pages/member/recently-viewed.ts');
ok("the switch on Recently viewed (#suggest), changed at once", page.includes('id="suggest"') && page.includes("op: 'suggest'"));

// both apps: Discover after the featured listings, the switch on Recently viewed
const discover = read('ios/Tyrebiter/Sources/DiscoverView.swift');
ok("the iPhone app's Discover: after Featured", discover.indexOf('suggestedRow(w)') > discover.indexOf('row("Featured."') && discover.indexOf('suggestedRow(w)') < discover.indexOf('Closing soon.'));
ok("the iPhone app's switch", read('ios/Tyrebiter/Sources/RecentViews.swift').includes('app.api.suggestListings(on)'));
const droid = read('android/app/src/main/java/au/com/tyrebiter/app/ui/Discover.kt');
ok("Android's Discover: after Featured", droid.indexOf('"you-might-like"') > droid.indexOf('SectionHead("Featured."') && droid.indexOf('"you-might-like"') < droid.indexOf('SectionHead("Closing soon."'));
ok("Android's switch", read('android/app/src/main/java/au/com/tyrebiter/app/ui/Recent.kt').includes('member.api.suggestListings(on)'));

// the legal copy: what's used, only theirs, never paid for, not our recommendation, the switch by its name
const privacy = Object.fromEntries(MARKET_PRIVACY);
const p = privacy['Listings you might like'] ?? '';
ok('Privacy: a section of its own', p.length > 0 && MARKET_PRIVACY.findIndex(([h]) => h === 'Listings you might like') === MARKET_PRIVACY.findIndex(([h]) => h === 'How you use the site') + 1);
ok('Privacy: what they come from, nothing new kept, only theirs, never paid for, and the switch', /looked at/.test(p) && /watched and bid on/.test(p)
  && /saved searches/.test(p) && /nothing new is kept/.test(p) && /Only you see them/.test(p) && /nobody can pay to be in them/.test(p) && p.includes(S.SUGGEST_SWITCH.title));
ok('Privacy: a program picks them, and that only changes what we show', /A program also picks the listings we suggest you might like/.test(privacy['Decisions made with computer programs']));
ok("Privacy: they're not kept", /The listings we suggest you might like aren't kept/.test(privacy['How long we keep it']));
ok('Privacy: yours alone', /the listings we suggest you might like are yours alone/.test(privacy['Who sees what']));
const help = MARKET_HELP.flatMap(([, , qs]) => qs).find(([q]) => q === 'Why am I seeing listings I might like?')?.[1] ?? '';
ok("Help: what they are, not our recommendation, nobody pays, and the switch", help.length > 0 && /aren't our recommendation/.test(help)
  && /nobody can pay to be in them/.test(help) && help.includes(S.SUGGEST_SWITCH.title) && /same make and model first/.test(help));

console.log(`suggestions: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
