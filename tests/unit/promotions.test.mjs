// Promotions for dealers (migration 148; src/lib/promotions.ts; register section 97): the reference site's paid first place
// (a business's listing first in our weekly email of listings you might like, when it's one of the member's own matches,
// marked Sponsored) and emails about a dealer (an email about the business to members who watch one of its listings or look
// at it more than three times), in the Premium and Ultimate dealer packages. The limits held to the database's, the two
// functions migration 148 copies held to the ones they replace, the alert row and unsubscribe on every side, the API's
// sender and clock, the packages' words, and the legal copy saying so.
import fs from 'fs';
import * as P from '../../src/lib/promotions.ts';
import * as E from '../../src/lib/suggestEmails.ts';
import { ALERT_KINDS, EMAIL_ONLY_ALERTS, MARKET_ALERT_ROWS, OFF_BY_DEFAULT, alertOn } from '../../src/lib/alerts.ts';
import { OPTIONAL, mailCards, mailFor } from '../../src/lib/outboxWords.ts';
import { DEALER_LEVELS } from '../../src/lib/dealers.ts';
import { OFFER_LEVELS } from '../../src/lib/dealerWords.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_TERMS_VERSION } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m148file = files.find((f) => f.includes('000148_dealer_promotions'));
const m148 = read(MIG + m148file);
const m135 = read(MIG + files.find((f) => f.includes('000135_suggestion_emails')));
const m122 = read(MIG + files.find((f) => f.includes('000122_recently_viewed')));

// ---- the limits and levels: the database's are the words'
const lim = m148.match(/promotion_limits\(\) returns jsonb[^$]*\$\$\s*select '([^']+)'::jsonb/);
ok("limits: the database's", lim && JSON.stringify(JSON.parse(lim[1])) === JSON.stringify(P.PROMOTION_LIMITS), lim?.[1]);
ok('limits: the 4th look (more than three), 30 minutes apart, once a business every 30 days, one a day, three a week, an hour on, 9 am to 8 pm, 4 listings',
  P.PROMOTION_LIMITS.views === 4 && P.PROMOTION_LIMITS.gap === 30 && P.PROMOTION_LIMITS.storeDays === 30 && P.PROMOTION_LIMITS.perDay === 1 && P.PROMOTION_LIMITS.perWeek === 3
  && P.PROMOTION_LIMITS.wait === 60 && P.PROMOTION_LIMITS.from === 9 && P.PROMOTION_LIMITS.until === 20 && P.PROMOTION_LIMITS.items === 4 && P.PROMOTION_LIMITS.keep === 90);
ok("levels: Premium and Ultimate, the database's and the watchlist offers' own", /promotion_levels\(\) returns text\[\]\s*language sql immutable as \$\$ select array\['premium', 'ultimate'\] \$\$/.test(m148)
  && JSON.stringify(P.PROMOTION_LEVELS) === '["premium","ultimate"]' && JSON.stringify(P.PROMOTION_LEVELS) === JSON.stringify(OFFER_LEVELS));
ok("the API reads them from the website's (shared.json)", JSON.stringify(JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).promotions)
  === JSON.stringify({ levels: P.PROMOTION_LEVELS, limits: P.PROMOTION_LIMITS, words: P.DISCOVER_EMAIL }));

// ---- the functions migration 148 copies: migration 135's weekly pick and migration 122's look, with only the promotions added
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  return sql.slice(start, sql.indexOf('end $$;', start) + 'end $$;'.length);
};
// (migration 175 keeps a member's looks a second's worth at a time: recent_view_core(), the same rules for whoever it's told looked, which the database test holds)
const later = files.filter((f) => f > m148file && !f.includes('000175_') && /function public\.(suggest_email_pick|recent_view)\(/.test(read(MIG + f)));
ok('copies: nothing after migration 148 changes them again but migration 175 (or this test moves on with it)', later.length === 0, later);
const undo = (text, pairs) => pairs.reduce((t, [a, b]) => (t !== null && t.split(a).length === 2 ? t.replace(a, b) : null), text);
const pick = undo(fnText(m148, 'suggest_email_pick'), [
  [`  v_closing interval := make_interval(hours => (v_rules->>'closing')::int);
  v_ids bigint[];
  v_paid bigint;
  v_store bigint;
`, ''],
  [`  v_ids := suggestions_for(p_user, greatest(v_items * 2, (promotion_limits()->>'depth')::int), v_since, true);
  -- the first place: the most alike from a business whose package includes it
  select x.id, seller_promotions(l.seller_id) into v_paid, v_store
    from unnest(v_ids) with ordinality x(id, n) join lots l on l.id = x.id
   where l.status = 'live' and (l.ends_at is null or l.ends_at > p_now + v_closing) and seller_promotions(l.seller_id) is not null
   order by x.n limit 1;
`, ''],
  [`else coalesce(p_photo, '') || '/lot-photos/' || s.cover_path end)
        || case when s.paid then jsonb_build_object('sponsored', true, 'store', v_store) else '{}'::jsonb end
        order by s.paid desc, s.n)`, `else coalesce(p_photo, '') || '/lot-photos/' || s.cover_path end) order by s.n)`],
  [`l.cover_path, x.n, l.id = v_paid as paid`, `l.cover_path, x.n`],
  [`from unnest(v_ids) with ordinality x(id, n)
              join lots l`, `from unnest(suggestions_for(p_user, v_items * 2, v_since, true)) with ordinality x(id, n)
              join lots l`],
  [`(l.ends_at is null or l.ends_at > p_now + v_closing)
               and (x.n <= v_items * 2 or l.id = v_paid)
             order by l.id = v_paid desc, x.n limit v_items`, `(l.ends_at is null or l.ends_at > p_now + make_interval(hours => (v_rules->>'closing')::int))
             order by x.n limit v_items`],
]);
ok("copies: suggest_email_pick() is migration 135's with only the first place added", pick === fnText(m135, 'suggest_email_pick'), pick);
const look = undo(fnText(m148, 'recent_view'), [
  [`declare
  v_uid uuid := auth.uid();
  v_gap interval := make_interval(mins => (promotion_limits()->>'gap')::int);
  v_views int;
  v_counted boolean;
begin`, `declare v_uid uuid := auth.uid();
begin`],
  [`insert into recently_viewed as r (member, lot_id, viewed_at, views, counted_at) values (v_uid, p_lot, now(), 1, now())
    on conflict (member, lot_id) do update set viewed_at = excluded.viewed_at,
      views = case when r.counted_at <= now() - v_gap then r.views + 1 else r.views end,
      counted_at = case when r.counted_at <= now() - v_gap then now() else r.counted_at end
    returning r.views, r.counted_at = now() into v_views, v_counted;`, `insert into recently_viewed (member, lot_id, viewed_at) values (v_uid, p_lot, now())
    on conflict (member, lot_id) do update set viewed_at = excluded.viewed_at;`],
  [`  -- Discover More Buyers: the look that makes it more than three times, as it's counted (never stopping the look being kept)
  if v_counted and v_views = (promotion_limits()->>'views')::int then
    begin
      perform discover_note(v_uid, p_lot, 'views');
    exception when others then
      raise warning 'discover_note: %', sqlerrm;
    end;
  end if;
`, ''],
]);
ok("copies: recent_view() is migration 122's with only the looks counted and the 4th noted", look === fnText(m122, 'recent_view'), look);
ok('the weekly email still asks for the same first 12: its matches are in one order however many are asked',
  /select id, row_number\(\) over \(order by rn > 3, score desc, ends_at, id\) o from ranked\) x where x\.o <= v_lim/.test(m135));

// ---- who can call what: the server, but a member's own look and a business's counts
ok('grants: only the server works them out and sends them', ['store_promotions(bigint)', 'seller_promotions(uuid)', 'suggest_email_pick(uuid, timestamptz, text)', 'discover_member_ok(uuid, bigint)',
  'discover_note(uuid, bigint, text)', 'discover_due(timestamptz, int)', 'discover_pick(bigint, timestamptz, text)', 'queue_discover_email(bigint, text, text, jsonb, timestamptz)',
  'discover_skip(bigint, text, timestamptz)', 'promotion_counted(bigint, text, timestamptz)', 'promotions_prune(timestamptz)']
  .every((f) => m148.includes(`revoke all on function public.${f} from public, anon, authenticated;`) && m148.includes(`grant execute on function public.${f} to service_role;`)));
ok("grants: a member's own look, and a business's counts (through its team's rights)", m148.includes('grant execute on function public.recent_view(bigint) to authenticated, service_role;')
  && m148.includes('grant execute on function public.dealer_promotions(int) to authenticated, service_role;') && /dealer_need\('leads'\)/.test(m148));
ok('the tables: the server only', /revoke all on public\.discover_mores from public, anon, authenticated;/.test(m148) && /revoke all on public\.promotion_days from public, anon, authenticated;/.test(m148));
ok("the member's own switch, on until they turn it off", /coalesce\(\(p\.notify -> 'discover' ->> 'email'\)::boolean, true\)/.test(m148)
  && alertOn(null, 'discover', 'email', true) && !alertOn({ discover: { email: false } }, 'discover', 'email', true) && !OFF_BY_DEFAULT.includes('discover'));
ok('the terms: members accept them again', /"buyer_version": "2026-12-27", "seller_version": "2026-12-27"/.test(m148) && MARKET_TERMS_VERSION >= '2026-12-27');

// ---- the alert row and the unsubscribe, everywhere
ok("the alert settings' row: its own kind, by email only", ALERT_KINDS.includes('discover') && EMAIL_ONLY_ALERTS.includes('discover')
  && MARKET_ALERT_ROWS.some(([k, w]) => k === 'discover' && w === P.DISCOVER_ALERT));
ok('its emails carry the manage link and one-click unsubscribe, and the link turns them off on both websites', OPTIONAL.has('discover')
  && read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs').includes('"suggestions", "chat", "discover"]') && read('src/app/api/unsubscribe/route.ts').includes('"suggestions", "chat", "discover"]'));
ok('both apps: the row from shared.json, by email only', ['ios/Tyrebiter/Resources/shared.json', 'android/app/src/main/assets/shared.json'].every((f) => {
  const j = JSON.parse(read(f));
  return JSON.stringify(j).includes(P.DISCOVER_ALERT) && JSON.stringify(j).includes('"discover"');
}));

// ---- the email's words
const pick0 = { why: 'watch', store: { name: 'Bree Motors', slug: 'bree-148', suburb: 'Toowoomba', state: 'QLD', tagline: 'Family owned since 1988' },
  lot: { id: 1, title: '2017 Ford Ranger XLT 3.2' }, sender: 'Sent by Tyrebiter for Bree Motors Pty Ltd, ABN 51 824 753 556.',
  lots: [{ id: 2, title: '2019 Toyota Hilux SR5', suburb: 'Toowoomba', state: 'QLD', method: 'classified', asking_price: 48990, photo: 'https://tyrebiter.com.au/media/lot-photos/2/a.jpg' }] };
ok('the subject: the business and the listing that started it', P.discoverEmailTitle(pick0) === 'Bree Motors has more like the 2017 Ford Ranger XLT 3.2'
  && P.discoverEmailTitle({ store: { name: 'Bree Motors' } }) === 'More from Bree Motors');
const body0 = P.discoverEmailBody(pick0);
ok("the body: why it came, the business's own words, who it's for and how to stop them", body0 === [
  "You're watching the 2017 Ford Ranger XLT 3.2 from Bree Motors in Toowoomba, QLD. Here's what else they have for sale.",
  'In their own words: \u201cFamily owned since 1988\u201d', 'Sent by Tyrebiter for Bree Motors Pty Ltd, ABN 51 824 753 556.', P.DISCOVER_EMAIL.why].join('\n\n'), body0);
ok('the body: by looks, and without a place or words', P.discoverEmailBody({ ...pick0, why: 'views', store: { name: 'Westside Trucks' }, sender: '' }).startsWith(
  "You've looked at the 2017 Ford Ranger XLT 3.2 from Westside Trucks a few times. Here's what else they have for sale.\n\nYou're getting this"));
ok('the body: how to stop them, by the alert row and the unsubscribe link', P.DISCOVER_EMAIL.why.includes(`turn off \u201c${P.DISCOVER_ALERT}\u201d in your alert settings`)
  && /unsubscribe link below/.test(P.DISCOVER_EMAIL.why));
ok("the cards: the business's other listings, as the weekly email shows them", JSON.stringify(P.discoverEmailCards(pick0)) === JSON.stringify(E.suggestEmailCards(pick0.lots))
  && P.discoverEmailCards({ lots: 'x' }).length === 0);
const words = JSON.stringify(P.DISCOVER_EMAIL) + JSON.stringify(P.PROMOTIONS_PAGE) + P.DISCOVER_ALERT;
ok('never "recommend", "vehicle", "Sign in" or a promise of views or sales', !/recommend|\bvehicles?\b|sign in|guarantee|more buyers|will sell/i.test(words), words);

// ---- the email as it goes: the cards after the first paragraph, the button to the store page, the opt-out
const business = { siteUrl: 'https://tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Queen St', phone: '1300 000 000' };
const sent = mailFor(business, { id: 1, user_id: 'u1', channel: 'email', to_addr: 'a@b.au', kind: 'discover', title: P.discoverEmailTitle(pick0), body: body0, link: '/stores/bree-148',
  meta: { cards: P.discoverEmailCards(pick0) } }, (p) => 'SIG' + p.length);
ok('the email: its listings after the first paragraph, "See all their listings" to its store page, and the one-click unsubscribe',
  sent.text.startsWith("You're watching the 2017 Ford Ranger XLT 3.2 from Bree Motors in Toowoomba, QLD. Here's what else they have for sale.\n\n2019 Toyota Hilux SR5\n")
  && sent.html.includes('See all their listings') && sent.html.includes('href="https://tyrebiter.com.au/stores/bree-148"') && Boolean(sent.headers?.['List-Unsubscribe']), sent.text);
ok("the API's sender says the same", read('api/src/Tyrebiter.Api/Words/OutboxWords.cs').includes('r.Kind == "discover" ? "See all their listings"'));

// ---- the weekly email's first place: marked on its card, in the text and the HTML; a mark is a word or two in letters
const weekly = mailFor(business, { id: 2, user_id: 'u1', channel: 'email', to_addr: 'a@b.au', kind: 'suggestions', title: 'x', body: E.suggestEmailBody([{ sponsored: true }]), link: '/',
  meta: { cards: E.suggestEmailCards([{ id: 9, title: 'Paid one', sponsored: true }, { id: 10, title: 'Theirs' }]) } }, (p) => 'SIG' + p.length);
ok('the first place: "Sponsored" above its title, in the text and the HTML, and the body says what it means', weekly.text.includes('Sponsored: Paid one\nstarting price $0\nhttps://tyrebiter.com.au/lot/9')
  && !weekly.text.includes('Sponsored: Theirs') && /<div[^>]*>Sponsored<\/div><a href="https:\/\/tyrebiter\.com\.au\/lot\/9"/.test(weekly.html) && weekly.text.includes(E.SUGGEST_EMAIL.sponsored), weekly.text);
ok("a card's mark: a word or two in letters, 30 at most, else left off", JSON.stringify(mailCards({ cards: [{ href: '/lot/1', title: 'A', tag: ' Sponsored ' }, { href: '/lot/2', title: 'B', tag: 'Two words' },
  { href: '/lot/3', title: 'C', tag: '<b>' }, { href: '/lot/4', title: 'D', tag: 'A'.repeat(31) }, { href: '/lot/5', title: 'E', tag: 5 }] }).map((c) => c.tag ?? null))
  === JSON.stringify(['Sponsored', 'Two words', null, null, null]));

// ---- the API: the clock runs them; the weekly email's first place is counted for the business
const clock = read('api/src/Tyrebiter.Api/Services/Clock.cs');
const sender = read('api/src/Tyrebiter.Api/Services/DiscoverEmails.cs');
ok('the clock: every five minutes, the database deciding who', /minute % 5 == 3 && Left\(\) > 120_000\)\s*await Guard\("emails about a business"/.test(clock)
  && sender.includes('select to_jsonb(discover_due($1, 100))::text') && sender.includes('select discover_pick($1, $2, $3)::text')
  && sender.includes('select queue_discover_email($1, $2, $3, $4, $5)::text') && sender.includes('select discover_skip($1, $2, $3)::text'));
ok('the clock: tidied daily', clock.includes('Due("promotions_prune", 5, 30)') && clock.includes('CallAsync("promotions_prune")'));
ok("the weekly email's first place: counted for the business once it's queued", read('api/src/Tyrebiter.Api/Services/SuggestEmails.cs').includes("select promotion_counted($1, 'first', $2)::text")
  && read('api/src/Tyrebiter.Api/Services/SuggestEmails.cs').includes('SuggestEmailWords.Body(lots)'));
ok('the words: read from shared.json, never retyped', read('api/src/Tyrebiter.Api/Words/Promotions.cs').includes('["promotions"]'));

// ---- the packages' words: Premium and Ultimate include them; the others don't
ok("the packages: Premium and Ultimate say they include them", ['premium', 'ultimate'].every((k) => /your listings first in our weekly email/.test(DEALER_LEVELS[k].extras)
  && /emails about your business to members who watch or keep looking at your listings/.test(DEALER_LEVELS[k].extras))
  && ['lite', 'standard', 'enhanced'].every((k) => !/weekly email|emails about your business/.test(DEALER_LEVELS[k].extras)));

// ---- the legal copy
const terms = JSON.stringify(MARKET_TERMS.find(([id]) => id === 'm-stores'));
const seller = JSON.stringify(MARKET_SELLER_TERMS.find(([id]) => id === 's-store'));
const help = JSON.stringify(MARKET_HELP);
const privacy = JSON.stringify(MARKET_PRIVACY);
ok("the terms: paid placement, not our recommendation, and how to stop the emails", /also gets two promotions\. One of its listings/.test(terms) && /marked “Sponsored”: nobody pays for the rest of that email/.test(terms)
  && /look at one more than three times/.test(terms) && /at most one about the same business every 30 days/.test(terms) && /Both are paid placement, not our recommendation/.test(terms));
ok('the seller terms: what they are, who gets them, and what the business sees', /<b>Promotions\.<\/b> With a Premium or Ultimate dealer package/.test(seller)
  && /signed with your business’s name and ABN/.test(seller) && /never to your own team/.test(seller) && /You see how many of each went out, never to whom/.test(seller));
ok("Help: why a member got one, how to stop them; the weekly email's first place; what a dealer gets", /Why did a business email me about its other listings\?/.test(help)
  && help.includes(`(${P.DISCOVER_ALERT})`) && /The first can be from a business that pays to be shown first when one of its listings is among your matches, marked Sponsored; nobody pays for the rest/.test(help)
  && !/none closes within 12 hours, and nobody can pay to be in it/.test(help) && /What promotions come with Premium and Ultimate\?/.test(help));
ok('Privacy: a section of its own, what we collect, who sees what, decisions, how long, and marketing', /\["Emails about a business","When you watch a live listing/.test(privacy)
  && /how many times you've come back to each/.test(privacy) && /Fixed Price Offers and the emails about it to members who watch or keep looking at its listings\) give the business's name and ABN/.test(privacy)
  && /who gets an email about a business \(see Emails about a business\)/.test(privacy) && /Who got an email about a business is kept for 90 days/.test(privacy)
  && /We only send our own marketing if you opt in/.test(privacy) && /The first in an email can be from a business that pays to be shown first/.test(privacy));

console.log(`promotions: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
