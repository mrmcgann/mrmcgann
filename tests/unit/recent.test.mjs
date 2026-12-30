// Recently viewed (migration 122; src/lib/recentWords.ts), the way the reference site keeps them in its account pages: the limits held to
// the database's and the API's, the words, the switch that forgets them all, the member's look kept as the view is
// counted (never their own listing), the website's page, menus and Look again, both apps' calls and screens, and the
// legal copy saying so.
import fs from 'fs';
import * as R from '../../src/lib/recentWords.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m122 = read('supabase/migrations/20261231000122_recently_viewed.sql');
const words = JSON.stringify({ page: R.RECENT_PAGE, again: R.LOOK_AGAIN });

// what's kept: the database's limits, the API's cap
ok('the newest 50, for 90 days: the database says so too', /recently_viewed_max\(\) returns int[^$]*\$\$ select 50 \$\$/.test(m122)
  && /recently_viewed_days\(\) returns int[^$]*\$\$ select 90 \$\$/.test(m122) && R.RECENT_LIMITS.max === 50 && R.RECENT_LIMITS.days === 90);
const api = read('api/src/Tyrebiter.Api/Endpoints/RecentEndpoints.cs');
ok('the API asks for at most the 50 kept', api.includes(`Math.Min(n, ${R.RECENT_LIMITS.max})`));
ok("the home page's row: a row of 4", R.RECENT_LIMITS.home === 4);

// the database: server only, a member's own, never their own listing, a draft or one that's gone; the switch forgets
ok('the table is the server\'s alone', /revoke all on public\.recently_viewed from public, anon, authenticated/.test(m122) && !/create policy/i.test(m122));
ok('a look: as the member, never their own listing, a draft or one cancelled, never while the switch is off',
  /v_uid uuid := auth\.uid\(\)/.test(m122) && /remember_viewed and deleted_at is null/.test(m122)
  && /status not in \('draft', 'cancelled'\) and seller_id is distinct from v_uid/.test(m122) && /offset recently_viewed_max\(\)/.test(m122));
ok('turned off or the account deleted: forgotten at once', /after update of remember_viewed[\s\S]*new\.remember_viewed is false/.test(m122)
  && /after update of deleted_at[\s\S]*new\.deleted_at is not null/.test(m122));
ok('anyone not logged in can call nothing but the limits', /revoke all on function %s from public, anon'/.test(m122)
  && /'public\.recently_viewed_forget\(\)', 'public\.recently_viewed_prune\(\)'/.test(m122));

// the words
ok('the keep line', R.recentKeepLine() === 'We keep the last 50 you looked at, for 90 days.' && R.recentKeepLine(10, 30) === 'We keep the last 10 you looked at, for 30 days.');
ok('how many', R.recentCountLine(1) === '1 listing' && R.recentCountLine(12) === '12 listings' && R.recentCountLine(0) === '0 listings');
ok("the reference site's names: Recently viewed and Look again", R.RECENT_PAGE.title === 'Recently viewed' && R.LOOK_AGAIN.title === 'Look again');
ok('the words: never "vehicle", "Sign in" or a pop-up\'s', !/\bvehicles?\b|sign in|\bOK\b|cancel/i.test(words), words);
ok('turning it off and clearing say they can\'t be undone, and the switch says it forgets them', /can't undo/.test(R.RECENT_PAGE.offAsk)
  && /can't undo/.test(R.RECENT_PAGE.clearAsk) && /forget them all/.test(R.RECENT_PAGE.rememberHint));
ok('the apps have the same words', (() => {
  const ios = JSON.parse(read('ios/Tyrebiter/Resources/shared.json')).words.recent;
  const android = JSON.parse(read('android/app/src/main/assets/shared.json')).words.recent;
  const ours = JSON.stringify({ limits: R.RECENT_LIMITS, page: R.RECENT_PAGE, lookAgain: R.LOOK_AGAIN });
  return JSON.stringify(ios) === ours && JSON.stringify(android) === ours;
})());

// the API: a look kept as the view is counted (before the once-a-day count, so looking again moves it to the top), the
// clock tidies them each day
const pub = read('api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs');
const view = pub.slice(pub.indexOf('internal static async Task<IResult> View('));
ok('the view count keeps a member\'s look first', view.indexOf('tally.RecentAsync(member, id)') > 0 && view.indexOf('tally.RecentAsync(member, id)') < view.indexOf('tb_seen'));
ok("the clock's daily tidy-up", /Due\("recent_prune", 3, 45\)[\s\S]{0,200}recently_viewed_prune/.test(read('api/src/Tyrebiter.Api/Services/Clock.cs')));

// the website
const routes = read('web/src/app/app.routes.ts');
ok('the page: /account/recently-viewed', routes.includes("path: 'account/recently-viewed'"));
ok("My Tyrebiter's menu, after Favourite sellers", /fragment="sellers">Favourite sellers<\/a>\s*<a routerLink="\/account\/recently-viewed"/.test(read('web/src/app/shared/account-nav.ts')));
ok("the header's My Tyrebiter, after Won (a phone's way in)", /fragment="invoices">Won<\/a>\s*<a routerLink="\/account\/recently-viewed">Recently viewed<\/a>/.test(read('web/src/app/layout/site-header.ts')));
const home = read('web/src/app/pages/home.ts');
ok('Look again on the home page, after its ad spot', home.indexOf('<tb-look-again />') > home.indexOf('spot="home"') && home.indexOf('<tb-look-again />') < home.indexOf('home-featured'));
const look = read('web/src/app/shared/look-again.ts');
ok('Look again: in the browser, only logged in, still for sale', look.includes('afterNextRender') && look.includes('hasCookie()') && look.includes("open: '1'"));
const page = read('web/src/app/pages/member/recently-viewed.ts');
ok('turning it off and clearing are asked on the page, never in a pop-up', page.includes("asking.set('off')") && page.includes("asking.set('clear')") && !/confirm\(/.test(page));
const lot = read('web/src/app/pages/lot.ts');
ok('the listing page counts the view once the member\'s pass is fresh', /const me = this\.loadMe\(\);[\s\S]{0,400}me\.then\(\(\) => firstValueFrom\(this\.api\.post\(`\/api\/lots\/\$\{id\}\/view`\)\)\)/.test(lot));

// the legal copy
const help = JSON.stringify(MARKET_HELP);
const privacy = JSON.stringify(MARKET_PRIVACY);
ok('Help: where they are, for how long, nobody else sees them, and the switch', /Where can I see the listings I've looked at\?/.test(help)
  && /the last 50 listings you looked at while logged in, newest first, each kept for 90 days/.test(help) && /Look again/.test(help)
  && /a seller is never told who looked/.test(help) && /Remember the listings I look at/.test(help));
ok('Privacy: collected, yours alone, and how long', /the listings you look at while logged in, and how many times you've come back to each \(your Recently viewed, unless you turn it off\)/.test(privacy)
  && /favourite sellers, Recently viewed and the listings we suggest you might like are yours alone: a seller isn't told who saved them, who looked at their listings or who they're suggested to/.test(privacy)
  && /Your Recently viewed keeps the last 50 listings you looked at, each for 90 days, and they're deleted at once when you clear them or turn it off/.test(privacy));

console.log(`recently viewed: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
