// Dealer packages (migration 75; src/lib/dealers.ts): the reference site's levels at its rates in Australian dollars, what each
// lists with (as the database's dealer_plan()), a plan's price by the month (store_plan_price()), and words that say
// what each level does, never a number of views or enquiries.
import fs from 'fs';
import * as D from '../../src/lib/dealers.ts';
import { PLAN_WORDS, MY_WORDS } from '../../src/lib/sellWords.ts';
import { STORES_ADMIN } from '../../src/lib/staffWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { storeInvoice } from '../../src/lib/paper.ts';
import * as W from '../../src/lib/dealerWords.ts';
import * as TW from '../../src/lib/teamWords.ts';
import { SUBTITLE_MAX } from '../../src/lib/listingPlans.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m75 = read('supabase/migrations/20261231000075_dealer_packages.sql');
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// the prices: the reference site's rates per listing from July 2024 (AutoTalk: Enhanced NZ$96, Premium NZ$164, Ultimate NZ$236 before
// GST), up 5% in July 2025 and at least 5% in October 2026, at A$0.82 to the NZ dollar; Lite and Standard from Enhanced by
// the reference site's own engagement figures (1, 1.7 and 2); whole dollars before GST, GST added
const enhanced = 96 * 1.05 * 1.05 * 0.82;
const exGst = { lite: Math.round(enhanced / 2), standard: Math.round(enhanced * 1.7 / 2), enhanced: Math.round(enhanced),
  premium: Math.round(164 * 1.05 * 1.05 * 0.82), ultimate: Math.round(236 * 1.05 * 1.05 * 0.82) };
ok("prices: the reference site's rates in Australian dollars, $43, $74, $87, $148 and $213 before GST", JSON.stringify(exGst) === JSON.stringify({ lite: 43, standard: 74, enhanced: 87, premium: 148, ultimate: 213 }), exGst);
const prices = D.dealerPrices(null);
ok('prices: GST included, each listing a month, the settings the migration writes', D.DEALER_TIERS.every((t) => Math.round(exGst[t] * 1.1 * 100) / 100 === prices[t])
  && m75.includes(`'lite', ${prices.lite}, 'standard', ${prices.standard}, 'enhanced', ${prices.enhanced}, 'premium', ${prices.premium}, 'ultimate', ${prices.ultimate}`), prices);
ok('prices: the settings win, and nonsense falls back', D.dealerPrices({ dealer_packages: { lite: 50, premium: 'x', ultimate: -1 } }).lite === 50
  && D.dealerPrices({ dealer_packages: { premium: 'x' } }).premium === prices.premium && D.dealerPrices({ dealer_packages: { ultimate: -1 } }).ultimate === prices.ultimate);
ok('limits: 10 to 500 listings, as the settings say', JSON.stringify(D.dealerLimits(null)) === '{"min":10,"max":500}' && m75.includes("'dealer_limits', jsonb_build_object('min', 10, 'max', 500)")
  && JSON.stringify(D.dealerLimits({ dealer_limits: { min: 5, max: 50 } })) === '{"min":5,"max":50}' && JSON.stringify(D.dealerLimits({ dealer_limits: { min: 'a', max: 2.5 } })) === '{"min":10,"max":500}');
ok("a plan's price by the month: each listing times how many (store_plan_price()), or the store on its own", D.planPrice('premium', 20, null) === 3256 && D.planPrice('lite', 10, null) === 473
  && D.planPrice('ultimate', 30, null) === 7029 && D.planPrice('store', null, null) === 71.5 && D.planPrice('store', 20, { store_price: 80 }) === 80 && D.planPrice('enhanced', 13, null) === 1244.1);
ok('plans: the five levels in order, and the store on its own', D.DEALER_TIERS.join() === 'lite,standard,enhanced,premium,ultimate' && D.isStorePlan('store') && D.isStorePlan('ultimate')
  && !D.isStorePlan('gold') && !D.isDealerTier('store') && !D.isDealerTier(null) && m75.includes("array['lite', 'standard', 'enhanced', 'premium', 'ultimate']"));

// what each level lists with: word for word with dealer_plan()
for (const t of D.DEALER_TIERS) {
  const p = D.DEALER_PLAN[t];
  ok(`${t}: lists with ${p.package}${p.extras.length ? ' and ' + p.extras.join() : ''}, as dealer_plan() says`, m75.includes(`when '${t}' then '{"package": "${p.package}", "extras": [${p.extras.map((e) => `"${e}"`).join(', ')}]}'::jsonb`));
  ok(`${t}: its name is the level's (Dealers.cs names it the same)`, D.DEALER_LEVELS[t].name === t[0].toUpperCase() + t.slice(1) && D.dealerName(t) === D.DEALER_LEVELS[t].name);
}
ok('the promotion rank puts each level in its place: Ultimate, Premium, Enhanced, Standard, Lite, then Basic', /case when dealer_tier = 'ultimate' then 5 when package = 'premium' then 4 when dealer_tier = 'enhanced' then 3\s+when package = 'standard' then 2 when dealer_tier = 'lite' then 1 else 0 end/.test(m75));

// the words: what each level does, never a number of views, enquiries or sales (ACL s 4)
const words = text({ L: D.DEALER_LEVELS, P: D.DEALER_PERKS, W: D.DEALER_WORDS, S: D.DEALER_SERVER_WORDS });
ok('words: no promise of views, enquiries or sales', !/views|enquir|more sales|guarantee|\d+(\.\d+)?\s*(x|times)/i.test(words), words.match(/views|enquir|guarantee/i));
ok('words: never "vehicle" (a package covers any listing)', !/\bvehicles?\b/i.test(words));
ok('words: a business price is "+ GST", the full price beside it', D.DEALER_WORDS.month(3256) === '$2,960 + GST a month ($3,256)' && D.DEALER_WORDS.each(162.8) === '$148 + GST each listing a month'
  && D.DEALER_WORDS.storeOnlyLine(71.5) === 'Your store page on its own, $65 + GST a month. Each listing pays its own listing fee.');
ok('words: what a change does, and when', D.DEALER_WORDS.changeNow(7029, 'Wednesday 20 January').startsWith('$6,390 + GST a month from now. We charge the difference for the rest of this month')
  && D.DEALER_WORDS.changeNext(473, 'Wednesday 20 January') === '$430 + GST a month from Wednesday 20 January, when your next month starts. Until then you keep what you have.'
  && D.DEALER_WORDS.over(1).startsWith('1 listing over its number') && D.DEALER_WORDS.over(3).startsWith('3 listings over its number')
  && D.DEALER_WORDS.waiting(null, null, 'Friday 1 January') === 'From Friday 1 January, your store has no dealer package.');
ok('the plan picker: covered, saying how much of the package is in use', D.coveredLine('premium', 3, 20, true) === 'Covered by your Premium dealer package (3 of 20 in use): its options cost nothing. Choose more and you pay just the difference.'
  && D.coveredLine('lite', 1, 10, false) === 'Covered by your Lite dealer package.' && D.DEALER_WORDS.byPackage('Enhanced') === 'Your Enhanced dealer package');
ok("Stripe's lines, filled in", D.fillWords(D.DEALER_SERVER_WORDS.dealerLine, { name: 'Premium', store: 'Dee Motors' }) === 'Tyrebiter Premium dealer package: Dee Motors'
  && D.fillWords(D.DEALER_SERVER_WORDS.dealerAbout, { limit: 20 }).startsWith('Up to 20 listings at once') && D.fillWords('{a}{b}', { a: 1 }) === '1');
ok('Your store: the pay line for a package', D.dealerPayLine('premium', 20, 3256).startsWith('Premium dealer package for 20 listings at once: $2,960 + GST a month ($3,256), by card.'));
ok('My listings: a listing the package stopped covering', MY_WORDS.endedPackage.includes('dealer package') && m75.includes("then 'package'") && !!PLAN_WORDS.paid);
ok("staff words: never a level's name (the staff words' own rule)", !/premium/i.test(text(STORES_ADMIN)) && STORES_ADMIN.plan('Lite', 10, 3) === 'Lite dealer package, 10 listings at once (3 in use)');

// the refusals, in words
for (const [code, want] of [['plan_dealer', 'licensed motor dealers'], ['plan_paying', 'Change my package'], ['plan_same', "That's the package you have."], ['plan_unknown', 'Choose one of the packages.'],
  ['plan_cancelled', 'stopped paying'], ['plan_not_paying', 'pay for your first month'], ['no_store', 'Set up your store first.']]) {
  ok(`refusal ${code} in words`, errorWords(code).text.includes(want) && !errorWords(code).unexpected && m75.includes(`'${code}'`), errorWords(code));
}
ok('refusal plan_limit says the fewest and most', errorWords('plan_limit:a package covers from 10 to 500 listings at once').text === 'A package covers from 10 to 500 listings at once.');

// the tax invoice for a month of a package, and for the rest of one
const b = { legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Example Street, Brisbane QLD 4000', phone: '1300 000 000', email: 'help@tyrebiter.example', site: 'tyrebiter.com.au' };
const lines = (pay) => storeInvoice(pay, null, b).paper.ops.filter((o) => o.text).map((o) => o.text).join('|');
const month = lines({ id: 5, amount: 3256, gst: 296, status: 'paid', paid_at: '2026-12-20T02:00:00Z', plan: 'premium', listing_limit: 20, part: false, stores: { name: 'Dee Motors' } });
const part = lines({ id: 6, amount: 1200, gst: 109.09, status: 'paid', paid_at: '2026-12-20T02:00:00Z', plan: 'ultimate', listing_limit: 30, part: true, stores: null });
const store = lines({ id: 7, amount: 71.5, gst: 6.5, status: 'paid', paid_at: '2026-12-20T02:00:00Z', plan: 'store', stores: null });
ok('invoice: a month of a dealer package names its level and number', month.includes('Premium dealer package on Tyrebiter') && month.includes('Premium dealer package, 20 listings: one month'), month);
ok('invoice: the rest of a month after a dearer change', part.includes('Ultimate dealer package, 30 listings: the rest of the month'), part);
ok('invoice: the store on its own as before', store.includes('Store page on Tyrebiter') && store.includes('Store page: one month') && !store.includes('dealer package'), store);

// ---------- the dealer dashboard (migration 76; src/lib/dealerWords.ts): the database's numbers in words ----------
const m76 = read('supabase/migrations/20261231000076_dealer_dashboard.sql');
ok('dashboard: the last 7, 14, 30 or 90 days (30 unless asked), as the database takes', W.DEALER_DAYS.join() === '7,14,30,90' && W.dealerDays('90') === 90 && W.dealerDays(8) === 30
  && W.dealerDays(undefined) === 30 && m76.includes('p_days not in (7, 14, 30, 90)') && errorWords('dealer_days').text.includes('7, 14, 30 or 90 days'));
ok('dashboard: against the same days before, in words', W.dealerChange(12, 10, 30).text === 'Up 20% on the 30 days before' && W.dealerChange(12, 10, 30).dir === 'up'
  && W.dealerChange(8, 10, 7).text === 'Down 20% on the 7 days before' && W.dealerChange(10, 10, 30).dir === 'flat' && W.dealerChange(5, 0, 30).text === 'None in the 30 days before'
  && W.dealerChange(5, 0, 30).dir === 'new' && W.dealerChange(0, 0, 30).dir === 'none' && W.dealerChange(3, null, 30).text === '', JSON.stringify(W.dealerChange(12, 10, 30)));
ok('dashboard: leads are emails, chats (migration 137), numbers shown, questions, bidders and offers (watchlist adds apart)',
  W.leadsOf({ emails: 1, chats: 6, calls: 2, questions: 3, bidders: 4, offers: 5, watchers: 99 }) === 21
  && W.LEAD_KINDS.map((k) => k[0]).join() === 'emails,chats,calls,questions,bidders,offers'
  && W.dayPoints([{ day: '2026-12-20', views: 3, watchers: 1, emails: 1, chats: 1, calls: 1, questions: 0, bidders: 0, offers: 0 }], 'leads')[0].value === 3);
ok('dashboard: price bands in words, from the database\'s ranges', W.bandWords({ lo: 0, hi: 4999 }) === 'Under $5,000' && W.bandWords({ lo: 10000, hi: 19999 }) === '$10,000 to $19,999'
  && W.bandWords({ lo: 100000, hi: null }) === '$100,000 and over' && m76.includes('array[0, 5000, 10000, 20000, 35000, 50000, 75000, 100000]'));
ok("dashboard: a listing's status and tab", W.stockStatus({ status: 'cancelled', ended: 'sold' }) === 'Sold' && W.stockStatus({ status: 'cancelled', ended: 'package' }) === 'Came down with your dealer package'
  && W.stockStatus({ status: 'live', ended: null }) === 'Live' && W.stockTab({ status: 'scheduled' }) === 'drafts' && W.stockTab({ status: 'offers' }) === 'live' && W.stockTab({ status: 'passed' }) === 'ended');
ok('dashboard: the spreadsheet says the statuses and comparisons the pages do (the database\'s own cells)',
  [...Object.values(W.STOCK_STATUS), ...Object.values(W.STOCK_ENDED), ...Object.values(W.RATING_WORDS)].every((w) => m76.includes(`'${w.replace(/'/g, "''")}'`)),
  [...Object.values(W.STOCK_STATUS), ...Object.values(W.STOCK_ENDED), ...Object.values(W.RATING_WORDS)].filter((w) => !m76.includes(`'${w.replace(/'/g, "''")}'`)));
const rated = (is, extra = {}) => ({ is, mine: 1, similar: 2, listings: 9, photos: 12, words: 80, ...extra });
ok("dashboard: how a listing does against similar ones, in words and colour", W.ratingWords(rated('above')).tone === 'good' && W.ratingWords(rated('below')).label === 'Fewer views than similar listings'
  && W.ratingWords({ is: null, why: 'new' }).label === 'Too new to compare' && W.ratingWords({ is: null, why: 'few' }).tone === 'none' && W.ratingWords(null).label === ''
  && W.ratingWords(rated('about')).note === '1.0 views a day, against 2.0 for the 9 similar listings (the same category and price band) over the last 14 days.');
ok('dashboard: what might help says only facts about photos and words', W.ratingTips({ photos: 4, words: 20, rating: rated('below') }).join(' ')
  === "Similar listings have about 12 photos; this one has 4. Similar listings' descriptions run to about 80 words; this one's is 20."
  && W.ratingTips({ photos: 11, words: 70, rating: rated('below') }).length === 0 && W.ratingTips({ photos: 1, words: 1, rating: { is: null, why: 'few' } }).length === 0);
const sr = (o) => ({ id: 1, title: 't', status: 'live', age: 10, views: 0, rating: null, emails: 0, calls: 0, questions: 0, bidders: 0, offers: 0, watchers: 0, ...o });
const rows = [sr({ id: 1, views: 50, age: 4 }), sr({ id: 2, views: 60, age: 30 }), sr({ id: 3, views: 2, rating: { is: 'below' } }), sr({ id: 4, status: 'draft', views: 99, age: null }), sr({ id: 5, views: 1, age: 1 })];
ok('dashboard: the most viewed a day (however long each has been up), and those that need a hand first', W.mostViewed(rows, 30).map((r) => r.id).join() === '1,2,5,3'
  && W.needAttention(rows, 30).map((r) => r.id).join() === '3,2,1');
ok('dashboard: who looked, from where, in words, biggest first', JSON.stringify(W.audienceRows('regions', { QLD: 3, overseas: 1, '': 2 }))
  === JSON.stringify([{ label: 'Queensland', value: 3 }, { label: 'Not known', value: 2 }, { label: 'Overseas', value: 1 }])
  && W.audienceRows('devices', { 'ios-app': 1 })[0].label === 'iPhone app' && W.audienceRows('sources', { google: 1 })[0].label === 'Google');
ok('dashboard: aged stock is 60 days or more, nearly aged 45, as the database draws the lines', m76.includes("'aged_days', 60, 'soon_days', 45") && m76.includes(">= 60 then 'aged'")
  && m76.includes(">= 45 then 'soon'") && W.AGED_PAGE.lede(60, 45).startsWith("Aged stock is a listing that's been up for 60 days or more; nearly aged, 45 to 59 days."));
ok('dashboard: the package in words', W.packageWords({ plan: 'premium', used: 3, limit: 20 }) === 'Premium dealer package: 3 of 20 listings covered.'
  && W.packageWords({ plan: 'store', used: 0, limit: null }) === W.DEALER_HOME.storeOnly);
ok('dashboard: a business sees how many (who emailed and what was asked are in its inbox; who was shown its number, never)', W.LEADS_PAGE.lede.includes('you never see')
  && W.LEADS_PAGE.lede.includes('in your inbox') && W.AUDIENCE_PAGE.lede.includes('never who') && m76.includes('a business only ever sees how many'));
const allWords = text([W.DEALER_HOME, W.STOCK_PAGE, W.LEADS_PAGE, W.AGED_PAGE, W.POPULAR_PAGE, W.TIME_TO_SELL_PAGE, W.AUDIENCE_PAGE, W.WANT_PAGE, W.LEAD_KINDS, W.RATING_WORDS, W.DEALER_NAV,
  W.INBOX_PAGE, W.LEAD_STATUS, W.OFFERS_PAGE]);
ok('dashboard: never "vehicle", never a promise of views or sales', !/\bvehicles?\b/i.test(allWords) && !/guarantee|will sell|more buyers/i.test(allWords));
ok('dashboard: the menu, in the dealer tool\'s order (the inbox, live chat, its offers on listings and to the members watching them, its boosts, and its forms after the dashboard, dealer services, other locations and authorised makes after the listing text, top picks after the stock, the online shop after stock uploads, then 360° spins, market insights before the reports, the team and connected software last)', W.DEALER_NAV.map((n) => n[1]).join() === 'Dashboard,Inbox,Live chat,Special and finance offers,Watchlist offers,Boosts,Enquiry forms,Listing text,Dealer services,Other locations,Authorised makes,Stock,Top picks,Stock upload,Online shop,360° spins,Market insights,Leads,Aged stock,Popular listings,Time to sell,Audience,What buyers want,Team,Software');

// the leads inbox (migration 78): the database's steps and the spreadsheet's words, who an email is from, the menu's
// number, and "Reply by email" (the business's own email app, never sent by Tyrebiter)
const m78 = read('supabase/migrations/20261231000078_leads_inbox.sql');
ok('inbox: its steps are the database\'s, in its order, worded as the spreadsheet words them', W.LEAD_STATUS.map(([k]) => k).join() === 'new,contacted,sold,lost'
  && m78.includes("check (status in ('new', 'contacted', 'sold', 'lost'))") && m78.includes("case d.status when 'new' then 'New' when 'contacted' then 'Contacted' when 'sold' then 'Sold' else 'No sale' end")
  && W.LEAD_STATUS.map(([, w]) => w).join() === 'New,Contacted,Sold,No sale' && W.leadStatusName('lost') === 'No sale' && W.leadStatusName('odd') === 'odd');
ok('inbox: kept 12 months, as the words say', m78.includes("interval '12 months'") && W.INBOX_PAGE.keep === 'Emails stay in your inbox for 12 months.');
ok('inbox: who an email is from', W.leadFrom({ first_name: 'Bea', handle: 'beab', deleted: false }) === 'Bea (beab)' && W.leadFrom({ first_name: ' Bea ', handle: null, deleted: false }) === 'Bea'
  && W.leadFrom({ first_name: null, handle: 'beab', deleted: false }) === 'beab' && W.leadFrom({ first_name: null, handle: null, deleted: false }) === 'A member'
  && W.leadFrom({ first_name: 'Bea', handle: 'beab', deleted: true }) === 'Deleted member');
ok('inbox: the menu\'s number', W.inboxWaiting({ new: 2, questions: 1 }) === 3 && W.inboxWaiting(null) === 0 && W.inboxWaiting({ new: -1, questions: 'x' }) === 0
  && W.INBOX_PAGE.waiting(1) === '1 waiting' && W.INBOX_PAGE.waiting(3) === '3 waiting');
ok('inbox: what\'s waiting, in words', W.INBOX_PAGE.waitingLine(2, 1) === '2 new emails and 1 question waiting in your inbox.'
  && W.INBOX_PAGE.waitingLine(1, 0) === '1 new email waiting in your inbox.' && W.INBOX_PAGE.waitingLine(0, 3) === '3 questions waiting in your inbox.');
const mail = W.leadReplyHref({ email: 'bea+cars@example.com', title: '2018 Bloomfield Statesman', message: 'Still for sale?\nCould I see it Saturday?', first_name: 'Bea', at: '2026-12-20T03:00:00Z' });
const [addr, query] = mail.slice('mailto:'.length).split('?');
const sp = new URLSearchParams(query);
ok('inbox: "Reply by email" opens their own email app, to the buyer, about the listing, their message quoted', addr === 'bea%2Bcars@example.com' && decodeURIComponent(addr) === 'bea+cars@example.com'
  && sp.get('subject') === 'Your enquiry about the 2018 Bloomfield Statesman'
  && sp.get('body') === '\r\n\r\nOn Sun, 20 Dec, 1:00 pm, Bea wrote:\r\n> Still for sale?\r\n> Could I see it Saturday?', mail);
ok('inbox: no address, nothing to reply to; a long message is quoted in part', W.leadReplyHref({ email: null, title: 'x', message: 'y', first_name: null, at: '2026-12-20T03:00:00Z' }) === null
  && W.leadReplyHref({ email: 'not an address', title: 'x', message: 'y', first_name: null, at: '2026-12-20T03:00:00Z' }) === null
  && new URLSearchParams(W.leadReplyHref({ email: 'a@b.example', title: 'x', message: 'z'.repeat(3000), first_name: null, at: '2026-12-20T03:00:00Z' }).split('?')[1]).get('body').length < 1100);

// watchlist offers (migration 84; the reference site's watchlist offers): the packages that include them, how long one
// runs and how often, as the database decides, and the offer in a few words as watch_offer_text() says it
const m84 = read('supabase/migrations/20261231000084_watchlist_offers.sql');
const fnOf = (sql, name) => new RegExp(`create or replace function public\\.${name}\\b[\\s\\S]*?\\$\\$;`).exec(sql)?.[0] || '';
const levels = /select array\[([^\]]*)\]/.exec(fnOf(m84, 'watch_offer_levels'))?.[1] || '';
ok('offers: Premium and Ultimate packages, as watch_offer_levels() says', W.OFFER_LEVELS.join() === 'premium,ultimate'
  && levels.replace(/[\s']/g, '') === W.OFFER_LEVELS.join() && W.OFFER_LEVELS.every((l) => D.DEALER_TIERS.includes(l)), levels);
const m105 = read('supabase/migrations/20261231000105_offer_switch.sql');
const send = fnOf(m105, 'watch_offer_send') || fnOf(m84, 'watch_offer_send');
ok('offers: the rest of today and 1 to 7 more days, one a listing every 7 days, an extra of 3 to 50 characters, as the database checks',
  send.includes(`p_days not between ${W.OFFER_LIMITS.daysMin} and ${W.OFFER_LIMITS.daysMax}`) && send.includes(`v_last + interval '${W.OFFER_LIMITS.gapDays} days' > now()`)
  && send.includes(`not between ${W.OFFER_LIMITS.extraMin} and ${W.OFFER_LIMITS.extraMax}`) && W.OFFER_LIMITS.defaultDays >= W.OFFER_LIMITS.daysMin
  && W.OFFER_LIMITS.defaultDays <= W.OFFER_LIMITS.daysMax, send.slice(0, 200));
ok('offers: in a few words, as the email says them', W.offerWhat({ kind: 'discount', amount: 2000 }) === '$2,000 off'
  && W.offerWhat({ kind: 'discount', price: 39990, was: 41990 }) === '$2,000 off' && W.offerWhat({ kind: 'extra', extra: 'Free rego transfer' }) === '"Free rego transfer"'
  && fnOf(m84, 'watch_offer_text').includes(`'$' || to_char(p_was - p_price, 'FM999,999,990') || ' off'`) && fnOf(m84, 'watch_offer_text').includes(`'"' || p_extra || '"'`));
ok('offers: the page says what the reference site says: honour it, no contact details, can\'t be changed or taken back, never who got one',
  W.OFFERS_PAGE.rules.some((r) => r.includes('Honour it')) && W.OFFERS_PAGE.rules.some((r) => r.includes("can't be changed or taken back"))
  && W.OFFERS_PAGE.rules.some((r) => r.includes('No phone numbers, emails or websites')) && W.OFFERS_PAGE.sentLede.includes("Who got one isn't shown")
  && W.OFFERS_PAGE.sendGo(1) === 'Send it to 1 member' && W.OFFERS_PAGE.sendGo(12) === 'Send it to 12 members' && W.OFFERS_PAGE.daysChoice(1) === 'Today and tomorrow'
  && W.OFFERS_PAGE.leads(1, 0) === '1 email, 0 calls' && Object.keys(W.OFFERS_PAGE.status).join() === 'running,ended,sold,down');

// our team stops one business's offers without suspending it (migration 105): each function is the one it replaces with
// only the stop added, and the page's words say why and what happens to what was sent
const fnAll = (sql, name) => { const i = sql.indexOf(`create or replace function public.${name}(`); return i < 0 ? '' : sql.slice(i, sql.indexOf('end $$;', i) + 7); };
const without = (text, added) => added.reduce((t, a) => t.replace(a, ''), text);
const stopCheck = "  -- stopped by our team (migration 105): no new offer goes until it's let back on\n  if p.offers_stopped_at is not null then raise exception 'watch_offer_stopped'; end if;\n";
ok('offers stopped: sending is migration 84\'s with the stop checked first', fnAll(m105, 'watch_offer_send').includes(stopCheck)
  && without(fnAll(m105, 'watch_offer_send'), [stopCheck]) === fnAll(m84, 'watch_offer_send'));
const pageAdds = ["    -- stopped by our team (migration 105): when, and why (the business was told)\n",
  "    'stopped', case when p.offers_stopped_at is not null then jsonb_build_object('at', p.offers_stopped_at, 'why', p.offers_stopped_why) end,\n"];
ok('offers stopped: the Offers page is migration 84\'s, saying so, with nothing to send', pageAdds.every((a) => fnAll(m105, 'dealer_offers').includes(a))
  && without(fnAll(m105, 'dealer_offers'), pageAdds).replace(' and p.offers_stopped_at is null,', ',') === fnAll(m84, 'dealer_offers'));
const store105 = fnAll(m105, 'admin_store');
const stopBranch = store105.slice(store105.indexOf("  -- a business's watchlist offers stopped"), store105.indexOf("  else raise exception 'bad_action';"));
ok('offers stopped: staff\'s store actions are migration 75\'s with stopping and letting them back on', !!stopBranch && store105.replace(stopBranch, '') === fnAll(m75, 'admin_store')
  && stopBranch.includes("elsif p_action = 'offers_stop' then") && stopBranch.includes("elsif p_action = 'offers_resume' then") && stopBranch.includes("raise exception 'reason_needed'"));
ok('offers stopped: the business\'s page says why, and that what it sent runs on', W.OFFERS_PAGE.stopped('Too many offers.  ')
  === "Our team has stopped your business sending watchlist offers: Too many offers. Offers you've already sent run to their end, so honour them for any member who takes one up."
  && W.OFFERS_PAGE.stopped('Too many offers') === W.OFFERS_PAGE.stopped('Too many offers.') && W.OFFERS_PAGE.contact === 'Contact us');
ok('offers stopped: staff see why, and when', STORES_ADMIN.offersStopped('22 December 2026', 'Too many offers') === 'Watchlist offers stopped 22 December 2026: Too many offers'
  && /its owner is told/.test(STORES_ADMIN.offersLede) && /runs to its end/.test(STORES_ADMIN.offersLede));
ok('offers stopped: refused in words', errorWords('watch_offer_stopped').text.startsWith('Our team has stopped your business sending watchlist offers'));

// branded listing pages (migration 85): the reference site's branded listing page with Enhanced, Premium and Ultimate, as branded_levels() says
const m85 = read('supabase/migrations/20261231000085_branded_listing_pages.sql');
const branded = /select array\[([^\]]*)\]/.exec(fnOf(m85, 'branded_levels'))?.[1] || '';
ok('branded: Enhanced, Premium and Ultimate packages, as branded_levels() says', D.BRANDED_LEVELS.join() === 'enhanced,premium,ultimate'
  && branded.replace(/[\s']/g, '') === D.BRANDED_LEVELS.join(), branded);
ok('branded: each level says what it includes, branded listing pages from Enhanced and offers from Premium, the lower levels nothing',
  D.DEALER_TIERS.every((t) => D.DEALER_LEVELS[t].extras.startsWith('Branded listing pages') === D.BRANDED_LEVELS.includes(t)
    && D.DEALER_LEVELS[t].extras.includes('offers') === W.OFFER_LEVELS.includes(t)), D.DEALER_TIERS.map((t) => D.DEALER_LEVELS[t].extras));
ok('branded: a store\'s words on its listings are cut at 450 characters, the reference site\'s limit', /char_length\(btrim\(p\)\) <= 450/.test(fnOf(m85, 'store_about_short'))
  && fnOf(m85, 'store_about_short').includes("left(btrim(p), 449)"));

// standard listing text (migration 86): the dealer tool's standard vehicle text and default subtitle, by a listing's own limits
const m86 = read('supabase/migrations/20261231000086_standard_listing_text.sql');
const m112 = read('supabase/migrations/20261231000112_listing_words.sql');
ok('listing text: a subtitle up to a listing\'s own (50 since migration 112), the text up to 1,000, as the migrations keep them',
  W.LISTING_TEXT_MAX.subtitle === SUBTITLE_MAX && SUBTITLE_MAX === 50 && W.LISTING_TEXT_MAX.text === 1000
  && m86.includes('char_length(standard_subtitle) between 1 and 70') && m86.includes('char_length(standard_text) between 1 and 1000')
  && fnOf(m112, 'listing_text_problem').includes("> 50 then 'the standard subtitle is up to 50 characters'")
  && fnOf(m112, 'listing_text_problem').includes("> 1000 then 'the standard text is up to 1,000 characters'"));
ok('listing text: on the menu after the enquiry forms, for the owner and managers', W.DEALER_NAV.some(([p, n]) => p === '/dealer/listing-text' && n === W.LISTING_TEXT_PAGE.title)
  && TW.pageRight('/dealer/listing-text') === 'settings');
ok('listing text: its words say a buyer\'s rights apply whatever a listing says, and never "vehicle"', W.LISTING_TEXT_PAGE.rules.includes('Australian Consumer Law')
  && !/\bvehicles?\b/i.test(text(W.LISTING_TEXT_PAGE)) && W.LISTING_TEXT_PAGE.own(1, 8) === '1 of your 8 live listings has its own subtitle, which it keeps.'
  && W.LISTING_TEXT_PAGE.own(3, 8) === '3 of your 8 live listings have their own subtitles, which they keep.' && W.LISTING_TEXT_PAGE.own(0, 8) === ''
  && W.LISTING_TEXT_PAGE.count(1000, 1000) === '1,000 of 1,000');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
