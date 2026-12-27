// Listings you might like by email (migration 135; src/lib/suggestEmails.ts; register section 84), the way the reference site sends
// its active buyers vehicle recommendation emails (similar listings in the same locations): only to members who tick for
// it (the Spam Act's express consent), with a record of each yes and no and how; at most weekly, Saturday from 9 am on
// their own clock, while they're active; up to 6 listings new since the last one by the home page's own rules, vehicles
// in the same state; nobody paid for them but the first place, a business's when one of its listings is among the
// member's matches, marked Sponsored (migration 148: src/lib/promotions.ts, tests/unit/promotions.test.mjs); with its
// cards, our details and a one-click unsubscribe that turns it off. The limits and rules held to the database's, the API's
// copies and both apps', and the legal copy saying so.
import fs from 'fs';
import * as E from '../../src/lib/suggestEmails.ts';
import { SUGGEST_SWITCH } from '../../src/lib/suggestWords.ts';
import { ALERT_KINDS, EMAIL_ONLY_ALERTS, MARKET_ALERT_ROWS, OFF_BY_DEFAULT, alertOn } from '../../src/lib/alerts.ts';
import { OPTIONAL, mailCards, mailFor } from '../../src/lib/outboxWords.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m134 = read('supabase/migrations/20261231000134_listings_you_might_like.sql');
const m135 = read('supabase/migrations/20261231000135_suggestion_emails.sql');
const fn = (name, next) => m135.slice(m135.indexOf(`create or replace function public.${name}`), next ? m135.indexOf(next) : undefined);
const squash = (t) => t.replace(/\s+/g, ' ').trim();

// the limits: the database's own
const lim = m135.match(/suggest_email_limits\(\) returns jsonb[^$]*\$\$\s*select '([^']+)'::jsonb/);
ok("the limits are the database's", lim && JSON.stringify(JSON.parse(lim[1])) === JSON.stringify(E.SUGGEST_EMAIL_LIMITS), lim?.[1]);
ok('6 at most, never fewer than 3, new this week, active in 30 days, Saturday from 9 am, none closing within 12 hours',
  E.SUGGEST_EMAIL_LIMITS.items === 6 && E.SUGGEST_EMAIL_LIMITS.least === 3 && E.SUGGEST_EMAIL_LIMITS.fresh === 7 && E.SUGGEST_EMAIL_LIMITS.active === 30
  && E.SUGGEST_EMAIL_LIMITS.weekday === 6 && E.SUGGEST_EMAIL_LIMITS.hour === 9 && E.SUGGEST_EMAIL_LIMITS.closing === 12 && E.SUGGEST_EMAIL_LIMITS.keep === 730);
ok("the API reads them from the website's (shared.json)", JSON.stringify(JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).suggestEmail)
  === JSON.stringify({ limits: E.SUGGEST_EMAIL_LIMITS, words: E.SUGGEST_EMAIL }));

// the home page's rules, shared: suggestions_for() is migration 134's my_suggestions() for any member, with the email's
// two filters and nothing else changed
const body134 = m134.slice(m134.indexOf('with seen as ('), m134.indexOf("where x.o <= v_lim), '[]'::jsonb);") + "where x.o <= v_lim), '[]'::jsonb);".length);
const shared = fn('suggestions_for', 'create or replace function public.my_suggestions');
const body135 = shared.slice(shared.indexOf('with seen as ('), shared.indexOf("where x.o <= v_lim), '{}'::bigint[]);") + "where x.o <= v_lim), '{}'::bigint[]);".length);
const since = "and (p_since is null or c.published_at >= p_since)";
const near = "and (not p_near or not (t.s ? 'state') or c.category = any(v_parts) or upper(c.state) = t.s->>'state')";
ok('shared rules: each candidate list takes only new listings, and a vehicle only in its interest\'s state', body135.split(since).length === 4 && body135.split(near).length === 4);
const want = squash(body134.replaceAll('v_uid', 'p_user').replace('select jsonb_agg(x.id order by x.o)', 'select array_agg(x.id order by x.o)')
  .replace("where x.o <= v_lim), '[]'::jsonb);", "where x.o <= v_lim), '{}'::bigint[]);"));
ok("shared rules: otherwise word for word migration 134's", squash(body135.replaceAll(since, '').replaceAll(near, '')) === want);
const mine = fn('my_suggestions', 'create table if not exists public.email_consents');
ok("a member's own: as them, only while their switch is on, from the shared rules", /v_uid uuid := auth\.uid\(\)/.test(mine) && /p\.suggest_listings into v_on/.test(mine)
  && /case when v_on and v_lim > 0 then to_jsonb\(suggestions_for\(v_uid, v_lim\)\)/.test(mine));
ok('parts ship anywhere: only vehicles kept to a state', /v_parts text\[\] := parts_categories\(\)/.test(shared));

// who's due: ticked, Listings you might like on, open, an address; Saturday from 9 am on their own clock; weekly; active
const due = fn('suggest_emails_due', 'create or replace function public.suggest_email_pick');
ok("due: only those who ticked for it, with Listings you might like on, never a closed or deleted account",
  /\(p\.notify -> 'suggestions' ->> 'email'\) = 'true' and p\.deleted_at is null and not p\.suspended/.test(due) && /p\.suggest_listings and p\.email is not null/.test(due));
ok('due: on their own clock', /p_now at time zone state_tz\(p\.state\)\) = v_day/.test(due) && /p_now at time zone state_tz\(p\.state\)\) >= v_hour/.test(due));
ok('due: once a week', /e\.checked_at > p_now - interval '6 days'/.test(due));
ok("due: only while they're active (looked at, watched or bid on something)", /from recently_viewed r where r\.member = p\.id/.test(due)
  && /from watchlist w where w\.user_id = p\.id/.test(due) && /from max_bids b where b\.bidder_id = p\.id/.test(due));
ok("due: nobody's Saturday morning yet, nobody's looked at", /if not exists \(select 1 from unnest\(array\['QLD', 'NSW', 'ACT', 'VIC', 'TAS', 'SA', 'NT', 'WA'\]\)/.test(due));
const pick = fn('suggest_email_pick', 'create or replace function public.queue_suggest_email');
ok('pick: new since the last one or this week, in the same locations, none closing soon', /suggestions_for\(p_user, v_items \* 2, v_since, true\)/.test(pick)
  && /greatest\(v_since, coalesce\(e\.sent_at, v_since\)\)/.test(pick) && /l\.ends_at > p_now \+ make_interval\(hours => \(v_rules->>'closing'\)::int\)/.test(pick));
ok('pick: never what anyone paid', !/promo_rank|package|extras|featured|home_feature|dealer_tier/.test(pick + shared));
const queue = fn('queue_suggest_email', 'create or replace function public.suggest_email_skip');
ok('queue: email only, as marketing goes (last in the queue), not after a day, once a day on their clock', /'email', v_email, 'suggestions'/.test(queue)
  && /9, p_now \+ interval '1 day'/.test(queue) && /'suggestions:' \|\| p_user \|\| ':' \|\| to_char\(p_now at time zone state_tz\(v_state\), 'YYYY-MM-DD'\) \|\| ':email'/.test(queue));
ok('queue: only if they still want it, and never empty', /\(p\.notify -> 'suggestions' ->> 'email'\) = 'true'/.test(queue) && /jsonb_array_length\(p_cards\) = 0 then return null/.test(queue));
ok('queue: nothing about what was in it is kept but the email', /create table if not exists public\.suggest_emails \(\s*user_id uuid primary key[^;]*checked_at timestamptz not null,\s*sent_at timestamptz,\s*sent int not null default 0\s*\)/.test(m135));

// the record of each yes and no: who, which, which way, when and how
const consent = fn('profile_email_consent', 'drop trigger if exists zz_profile_email_consent');
ok('record: every way it changes (a trigger on the profile), the newsletter too', /create trigger zz_profile_email_consent after insert or update of notify on public\.profiles/.test(m135)
  && /select array\['marketing', 'suggestions'\]/.test(m135) && /insert into email_consents \(user_id, kind, given, how\)/.test(consent));
ok('record: how, from the API, else the alert settings; a deleted account says so', /current_setting\('tyrebiter\.consent_how', true\)/.test(consent)
  && /'their alert settings'/.test(consent) && /how := 'their account was deleted'/.test(consent));
ok("record: the newsletter's yeses from before it began, never with a date we don't know", /'it was on before this record began \(migration 135\)'/.test(m135));
ok('record: kept 2 years after the account is deleted', /p\.deleted_at < p_now - make_interval\(days => \(suggest_email_limits\(\)->>'keep'\)::int\)/.test(fn('suggest_emails_prune', 'revoke all on function public.suggest_email_limits()')));
const tick = fn('suggest_email_on', 'create or replace function public.suggest_emails_prune');
ok("the tick: the member's own, the alert settings' row, never a text, saying where", /v_uid uuid := auth\.uid\(\)/.test(tick)
  && /jsonb_build_object\('email', coalesce\(p_on, false\), 'sms', false\)/.test(tick) && /'Listings you might like on Recently viewed, '/.test(tick)
  && /when 'ios' then 'in the iPhone app' when 'android' then 'in the Android app' else 'on the website'/.test(tick));

// who can call what: the record, the rules for anyone and the steps are the server's; the tick is the member's
for (const f of ['suggestions_for(uuid, int, timestamptz, boolean)', 'suggest_emails_due(timestamptz, int)', 'suggest_email_pick(uuid, timestamptz, text)',
  'queue_suggest_email(uuid, text, text, jsonb, timestamptz)', 'suggest_email_skip(uuid, timestamptz)', 'suggest_emails_prune(timestamptz)']) {
  ok(`server only: ${f}`, m135.includes(`revoke all on function public.${f} from public, anon, authenticated;`) && m135.includes(`grant execute on function public.${f} to service_role;`));
}
ok('server only: the record and when they went', /revoke all on public\.email_consents from public, anon, authenticated/.test(m135) && /revoke all on public\.suggest_emails from public, anon, authenticated/.test(m135));
ok("the tick: a member's own", /grant execute on function public\.suggest_email_on\(boolean, text\) to authenticated, service_role/.test(m135)
  && /revoke all on function public\.suggest_email_on\(boolean, text\) from public, anon/.test(m135));

// the alert settings' row: off until they tick it, email only, with the opt-out link, and the unsubscribe turns it off
ok("the alert settings' row: its own kind, email only", ALERT_KINDS.includes('suggestions') && EMAIL_ONLY_ALERTS.includes('suggestions')
  && MARKET_ALERT_ROWS.some(([k, w]) => k === 'suggestions' && /^Listings you might like/.test(w)));
ok('off until they choose it, as the newsletter is', OFF_BY_DEFAULT.includes('suggestions') && OFF_BY_DEFAULT.includes('marketing')
  && !alertOn(null, 'suggestions', 'email', true) && alertOn({ suggestions: { email: true } }, 'suggestions', 'email', true) && !alertOn(null, 'suggestions', 'push', true));
ok('its emails carry the manage link and one-click unsubscribe', OPTIONAL.has('suggestions'));
ok('the unsubscribe link turns it off, on both websites', read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs').includes('"fixed_offer", "suggestions", "chat"')
  && read('src/app/api/unsubscribe/route.ts').includes('"fixed_offer", "suggestions", "chat"'));
ok('both apps: off until chosen', read('ios/TyrebiterKit/Sources/TyrebiterKit/MemberWords.swift').includes('offByDefault: Set<String> = ["marketing", "suggestions"]')
  && read('android/app/src/main/java/au/com/tyrebiter/app/data/MemberWords.kt').includes('OFF_BY_DEFAULT = setOf("marketing", "suggestions")'));

// how it was said: the API's words for the record
const recent = read('api/src/Tyrebiter.Api/Endpoints/RecentEndpoints.cs');
const member = read('api/src/Tyrebiter.Api/Endpoints/MemberEndpoints.cs');
const account = read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs');
ok('Recently viewed: the tick, saying where', recent.includes('select suggest_email_on($1::boolean, $2)::text') && recent.includes('Members.Via(ctx)') && recent.includes("'suggest_email'"));
ok("the alert settings and the unsubscribe link: said so in the record", member.includes("set_config('tyrebiter.consent_how', $5, true)") && member.includes('"the manage alerts link in an email"')
  && member.includes('$"their alert settings {Members.ViaWords(Members.Via(ctx))}"') && account.includes("set_config('tyrebiter.consent_how', 'the unsubscribe link in an email', true)"));

// the email's words: what they are, who paid (only the first place, marked), never "recommended", how to stop
const words = JSON.stringify(E.SUGGEST_EMAIL);
ok('never "recommend", "vehicle" or "Sign in"', !/recommend|\bvehicles?\b|sign in/i.test(words + JSON.stringify(SUGGEST_SWITCH)), words);
ok('nobody paid to be in it, or only the first place, marked, and it says how to stop it', /Nobody paid to be in this email/.test(E.SUGGEST_EMAIL.paid)
  && /The first listing is from a business that pays to be shown first/.test(E.SUGGEST_EMAIL.sponsored) && /marked Sponsored\. Nobody paid for the rest\./.test(E.SUGGEST_EMAIL.sponsored)
  && E.SUGGEST_EMAIL.tag === 'Sponsored' && /turn off \u201cListings you might like\u201d in your alert settings/.test(E.SUGGEST_EMAIL.why)
  && /unsubscribe link below/.test(E.SUGGEST_EMAIL.why));
ok('the body says which: nobody paid, or the first is sponsored', E.suggestEmailBody().includes(E.SUGGEST_EMAIL.paid) && E.suggestEmailBody([{ sponsored: false }]).includes(E.SUGGEST_EMAIL.paid)
  && E.suggestEmailBody([{ sponsored: true }, {}]).includes(E.SUGGEST_EMAIL.sponsored) && !E.suggestEmailBody([{ sponsored: true }]).includes(E.SUGGEST_EMAIL.paid)
  && !E.suggestEmailBody([{ sponsored: 'true' }]).includes(E.SUGGEST_EMAIL.sponsored));
ok("the subject names the member's own first match, never the sponsored one", E.suggestEmailTitle([{ title: 'Paid', sponsored: true }, { title: 'Theirs' }, { title: 'x' }]) === 'Listings you might like: Theirs and 2 more'
  && E.suggestEmailTitle([{ title: 'Paid', sponsored: true }]) === 'A listing you might like: Paid');
ok('the sponsored card is marked, the rest are not', JSON.stringify(E.suggestEmailCards([{ id: 1, title: 'A', sponsored: true }, { id: 2, title: 'B' }, { id: 3, title: 'C', sponsored: 1 }]).map((c) => c.tag ?? null))
  === JSON.stringify(['Sponsored', null, null]));
ok('the subject: the first and how many more', E.suggestEmailTitle([{ title: ' Ranger ' }, { title: 'x' }, { title: 'y' }]) === 'Listings you might like: Ranger and 2 more'
  && E.suggestEmailTitle([{ title: 'Ranger' }]) === 'A listing you might like: Ranger');
ok("a line: an auction's bid, Buy Now and close on its own clock", E.suggestEmailLine({ id: 1, title: 'x', suburb: 'Perth', state: 'WA', method: 'auction', current_bid: 9100,
  start_price: 5000, bid_count: 3, buy_now_price: 12000, ends_at: '2027-01-05T11:30:00Z' }) === 'Perth, WA · current bid $9,100 · Buy Now $12,000 · closes Tuesday 5 January at 7:30pm Perth time');
ok('a line: an asking price on sale, near offer; a part each, with its cents', E.suggestEmailLine({ id: 2, title: 'x', state: 'VIC', method: 'classified', asking_price: 29500,
  near_offer: true, was_price: 31000 }) === 'VIC · asking price $29,500 or near offer (was $31,000)'
  && E.suggestEmailLine({ id: 3, title: 'x', method: 'buynow', buy_now_price: 9.5, quantity: 12 }) === 'Buy Now $9.50 each');
ok('cards: our own page, and a photo only from an https address', JSON.stringify(E.suggestEmailCards([{ id: 4, title: 'A', photo: 'http://x/p.jpg' }, { id: 5, title: 'B', photo: 'https://x/p.jpg' }])
  .map((c) => [c.href, c.img])) === JSON.stringify([['/lot/4', null], ['/lot/5', 'https://x/p.jpg']]));
ok("the tick's words, here and in both apps", SUGGEST_SWITCH.email === 'Email me new ones each week' && /Saturday mornings, never more than once a week/.test(SUGGEST_SWITCH.emailHint)
  && ['ios/Tyrebiter/Resources/shared.json', 'android/app/src/main/assets/shared.json'].every((f) => JSON.parse(read(f)).words.suggest.switch.email === SUGGEST_SWITCH.email));

// the cards in an email: after its first paragraph, only our own pages and https photos, at most 12, escaped
const business = { siteUrl: 'https://tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Queen St', phone: '1300 000 000' };
ok('cards: another site\'s page, a quote, no title or a bad photo are left out', JSON.stringify(mailCards({ cards: [{ href: '//evil.example', title: 'x' }, { href: '/lot/1"', title: 'x' },
  { href: '/lot/2', title: ' ' }, { href: '/lot/3', title: 'Ok', img: 'javascript:x' }] })) === JSON.stringify([{ href: '/lot/3', img: null, title: 'Ok', line: '' }]));
ok('cards: at most 12', mailCards({ cards: Array.from({ length: 20 }, (_, i) => ({ href: `/lot/${i}`, title: `T${i}` })) }).length === 12);
ok('cards: none unless a list', mailCards({ cards: 'x' }).length === 0 && mailCards(null).length === 0);
const sent = mailFor(business, { id: 1, user_id: 'u1', channel: 'email', to_addr: 'a@b.au', kind: 'suggestions', title: 'Listings you might like: A and 1 more', body: E.suggestEmailBody(), link: '/',
  meta: { cards: [{ href: '/lot/7', img: 'https://tyrebiter.com.au/media/lot-photos/7/a.jpg', title: 'A <b>', line: 'Perth, WA' }, { href: '/lot/8', title: 'B', line: '' }] } }, (p) => 'SIG' + p.length);
ok('the email: cards after the first paragraph, in the text and the HTML', sent.text.startsWith(`${E.SUGGEST_EMAIL.lede}\n\nA <b>\nPerth, WA\nhttps://tyrebiter.com.au/lot/7\n\nB\nhttps://tyrebiter.com.au/lot/8\n\n${E.SUGGEST_EMAIL.paid}`)
  && sent.html.includes(E.SUGGEST_EMAIL.lede) && sent.html.indexOf('href="https://tyrebiter.com.au/lot/7"') > sent.html.indexOf(E.SUGGEST_EMAIL.lede)
  && sent.html.indexOf('/lot/7') < sent.html.indexOf('/lot/8') && sent.html.indexOf('/lot/8') < sent.html.indexOf('Nobody paid'), sent.text);
ok('the email: escaped, "See more you might like", and the one-click unsubscribe', sent.html.includes('A &lt;b&gt;') && sent.html.includes('See more you might like')
  && Boolean(sent.headers?.['List-Unsubscribe']) && sent.text.includes('Manage alerts or unsubscribe'));
ok("the API's sender says the same", read('api/src/Tyrebiter.Api/Words/OutboxWords.cs').includes('r.Kind == "suggestions" ? "See more you might like"')
  && read('api/src/Tyrebiter.Api/Words/SuggestEmails.cs').includes('["suggestEmail"]'));

// the clock: every five minutes, and tidied daily
const clock = read('api/src/Tyrebiter.Api/Services/Clock.cs');
ok('the clock: every five minutes, the database deciding who', /minute % 5 == 0 && Left\(\) > 120_000\)\s*await Guard\("listings you might like emails"/.test(clock)
  && read('api/src/Tyrebiter.Api/Services/SuggestEmails.cs').includes('select to_jsonb(suggest_emails_due($1, 100))::text'));
ok('the clock: tidied daily', clock.includes('Due("suggest_emails_prune", 3, 35)') && clock.includes('CallAsync("suggest_emails_prune")'));
ok('too few new ones that week: nothing sent', read('api/src/Tyrebiter.Api/Services/SuggestEmails.cs').includes('lots.Count < SuggestEmailWords.Limits.Least'));

// the website and both apps: the tick under the switch, only while it's on
const page = read('web/src/app/pages/member/recently-viewed.ts');
ok('website: the tick under the switch, while it is on', page.includes('data-testid="recent-suggest-email"') && page.includes("op: 'suggest-email'") && page.includes('@if (d.suggest !== false)'));
ok('iPhone app: the toggle under the switch', read('ios/Tyrebiter/Sources/RecentViews.swift').includes('app.api.suggestEmails(on)')
  && read('ios/TyrebiterKit/Sources/TyrebiterKit/Recent.swift').includes('"op": "suggest-email"'));
ok('Android app: the toggle under the switch', read('android/app/src/main/java/au/com/tyrebiter/app/ui/Recent.kt').includes('member.api.suggestEmails(on)')
  && read('android/app/src/main/java/au/com/tyrebiter/app/data/Recent.kt').includes('put("op", "suggest-email")'));

// the legal copy: Help says how to get them and stop them; Privacy what's kept and how long
const help = JSON.stringify(MARKET_HELP);
const privacy = JSON.stringify(MARKET_PRIVACY);
ok('Help: how to get them, when, and how to stop', /Can you email me listings I might like\?/.test(help) && /Email me new ones each week/.test(help)
  && /Saturday mornings/.test(help) && /unsubscribe link in any of them/.test(help));
ok('Privacy: only if you ask, what we keep and for how long', /If you ask us to \(Email me new ones each week/.test(privacy)
  && /a record of when and how you said yes or no to/.test(privacy) && /kept while your account is open and for 2 years after it's deleted/.test(privacy)
  && /our weekly newsletter, and Listings you might like by email/.test(privacy));

console.log(`suggestemails: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
