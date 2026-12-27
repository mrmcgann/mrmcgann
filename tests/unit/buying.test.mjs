// Buying on the marketplace: the words both websites share (src/lib/buyWords.ts, the feedback form's prompts, the watch
// note), and the pages that use them instead of typing their own.
import fs from 'fs';
import * as buy from '../../src/lib/buyWords.ts';
import {
  BID_WORDS, BUY_NOW, CONFIRM_BID, PURCHASE, WATCH_TABS, WATCH_TOAST, bidHelp, bidLeading, bidOutbid, payWays, quickBidHint,
  quickBidResult, reserveTag, watchResult, watchState, watchSummary, outbidOn,
} from '../../src/lib/buyWords.ts';
import { FEEDBACK_ASK } from '../../src/lib/feedback.ts';
import { WATCH_NOTE_MAX, watchNote } from '../../src/lib/reminders.ts';
import { nextBid } from '../../src/lib/live.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// every word: a listing can be anything with tyres, so never "vehicle" (CLAUDE.md), and never buyer fees or "all-in"
const texts = [];
const collect = (v) => {
  if (typeof v === 'string') texts.push(v);
  else if (typeof v === 'function') { try { const r = v(1000, 2000, '2026-12-20T09:00:00Z'); if (typeof r === 'string') texts.push(r); } catch { /* takes other shapes */ } }
  else if (Array.isArray(v)) v.forEach(collect);
  else if (v && typeof v === 'object') Object.values(v).forEach(collect);
};
Object.values(buy).forEach(collect);
ok('words: some of everything were read', texts.length > 80, texts.length);
for (const t of texts) {
  ok(`words: no "vehicle" in ${JSON.stringify(t).slice(0, 60)}`, !/vehicle/i.test(t));
  ok(`words: no all-in in ${JSON.stringify(t).slice(0, 60)}`, !/all-in/i.test(t));
}

// the bid box
ok('bid: the minimum and the 2 minutes', bidHelp(1100) === 'Minimum $1,100. We bid for you, one increment at a time, up to your max. A bid in the last 2 minutes adds 2 minutes.');
ok('bid: leading, extended', bidLeading(1200, 2000, true) === `You're the highest bidder at $1,200. We'll bid for you up to $2,000. ${BID_WORDS.extended}`);
ok('bid: outbid', bidOutbid(1500) === "Another bidder's maximum is higher. The current bid is now $1,500. Try a higher maximum.");
ok('bid: paid to the seller, how the listing says', payWays(['Bank transfer', 'Cash'], true) === 'No buyer fees. The price includes GST. Pay the seller directly: bank transfer, cash.');
ok('confirm: binding until the close, paid to the seller', CONFIRM_BID.binding.includes('withdraw') && CONFIRM_BID.payNote.startsWith('No buyer fees.'));
ok('buy now: the auction ends straight away', BUY_NOW.lead('Test Cub') === "Test Cub. The auction ends straight away and it's yours.");
ok('next bid: the opening price, then up an increment', nextBid({ current_bid: 0, bid_count: 0, start_price: 100 }) === 100 && nextBid({ current_bid: 1000, bid_count: 3, start_price: 100 }) > 1000);

// the watchlist
const me = 'me', now = Date.parse('2026-12-18T00:00:00Z');
const at = (h) => new Date(now + h * 3_600_000).toISOString();
const lot = (o) => ({ status: 'live', ends_at: at(5), my_max: null, leader_id: null, winner_id: null, current_bid: 500, sold_price: null, ...o });
const k = (o) => watchState(lot(o), me, now).k;
ok('state: watching, not bid', k({}) === 'watch');
ok('state: winning', k({ my_max: 600, leader_id: me }) === 'winning');
ok('state: outbid', k({ my_max: 600, leader_id: 'them' }) === 'outbid');
ok('state: closed, the result being worked out', k({ ends_at: at(-1) }) === 'ended');
ok('state: won', k({ status: 'sold', winner_id: me, sold_price: 900 }) === 'won');
ok('state: bid and lost', k({ status: 'sold', winner_id: 'them', my_max: 600 }) === 'lost');
ok('state: watched and sold to someone', k({ status: 'sold', winner_id: 'them' }) === 'sold');
ok('state: with the seller', k({ status: 'referred', leader_id: me, my_max: 600 }) === 'referred' && k({ status: 'referred', leader_id: 'them', my_max: 600 }) === 'lost');
ok('state: offers open', k({ status: 'offers' }) === 'offers');
ok('state: passed in, and withdrawn', k({ status: 'passed' }) === 'passed' && watchState(lot({ status: 'cancelled' }), me, now).t === 'Withdrawn');
ok('result: won', watchResult(lot({ status: 'sold', winner_id: me, sold_price: 900 }), 'won') === 'You won it for $900');
ok('result: withdrawn', watchResult(lot({ status: 'cancelled' }), 'passed') === 'Withdrawn: nothing was sold');
ok('result: closed', watchResult(lot({ ends_at: at(-1) }), 'ended') === 'Closed at $500. Working out the result');
ok('summary: nothing', watchSummary({ total: 0, live: 0, soon: 0, winning: 0, outbid: 0 }) === 'Nothing yet.');
ok('summary: everything', watchSummary({ total: 3, live: 2, soon: 1, winning: 1, outbid: 1 }) === "3 listings, 2 still live, 1 ending today, you're winning 1, outbid on 1.");
ok('summary: one listing', watchSummary({ total: 1, live: 1, soon: 0, winning: 0, outbid: 0 }) === '1 listing, 1 still live.');
ok('outbid: counted', outbidOn(2) === "You've been outbid on 2 listings." && outbidOn(1) === "You've been outbid on 1 listing.");
ok('tabs: every state has one', JSON.stringify(WATCH_TABS.map((t) => t[0])) === '["all","soon","winning","outbid","won","lost"]');
ok('reserve: none, met, not met', reserveTag({ has_reserve: false, reserve_met: false }).t === 'No reserve'
  && reserveTag({ has_reserve: true, reserve_met: true }).t === 'Reserve met' && reserveTag({ has_reserve: true, reserve_met: false }).t === 'Reserve not met');
ok('quick bid: no buyer fees', quickBidHint(1100, 1500) === 'Minimum $1,100. We bid for you, one increment at a time, only as far as needed. If you win at $1,500 you pay the seller $1,500: no buyer fees.');
ok('quick bid: winning, extended', quickBidResult('Test Cub', true, 1200, 2000, true) === `You're winning Test Cub at $1,200. We'll bid for you up to $2,000. ${BID_WORDS.extended}`);
ok('quick bid: outbid', quickBidResult('Test Cub', false, 1500, 1400) === "Another bidder's maximum is higher. The bid on Test Cub is now $1,500.");
ok('toast: removed', WATCH_TOAST.removed('Test Cub') === 'Removed Test Cub from your watchlist.');

// the note (the API keeps it the same way: words.cases.json)
ok('note: trimmed', watchNote('  Ask about the tow bar  ') === 'Ask about the tow bar');
ok('note: nothing at all clears it', watchNote('   ') === null && watchNote('') === null);
ok('note: cut at 500', watchNote('a'.repeat(WATCH_NOTE_MAX + 20)).length === WATCH_NOTE_MAX);
ok('note: never through a character', watchNote('a'.repeat(WATCH_NOTE_MAX - 1) + '\u{1F697}') === 'a'.repeat(WATCH_NOTE_MAX - 1));
ok('note: half a character replaced', watchNote('x\ud83dy') === 'x\ufffdy');

// a purchase
ok('purchase: the whole price, paid to the seller', PURCHASE.bought('Wanda', 52000) === "You bought it from Wanda for $52,000. No buyer fees: that's the whole price, paid to the seller.");
ok('purchase: pay by', PURCHASE.pay('Wanda', 52000, null) === 'Pay Wanda $52,000.' && PURCHASE.pay('Wanda', 52000, '2026-12-20T09:00:00Z').startsWith('Pay Wanda $52,000 by '));
ok('purchase: cancelled', PURCHASE.cancelled(true) === "This sale has been cancelled because it wasn't paid for. If you think that's wrong, contact us.");
ok('feedback: what the form asks for', FEEDBACK_ASK.rating === 'Choose positive, neutral or negative.' && FEEDBACK_ASK.reply === 'Write a short reply.' && FEEDBACK_ASK.report === 'Tell us which rule it breaks, and why.');

// the pages: both websites (and the app's purchase screen) use the shared words, not their own
const uses = [
  ['src/components/watchlist/WatchBoard.tsx', ['watchState(', 'watchResult(', 'watchSummary(', 'quickBidHint(', 'quickBidResult(', 'WATCH_TOAST', 'WATCH_EMPTY']],
  ['web/src/app/pages/member/watchlist.ts', ['watchState(', 'watchResult', 'watchSummary(', 'bidDone(', 'bidYours(', 'tb-bid-amount', 'WATCH_TOAST', 'WATCH_EMPTY', 'nextBid(']],
  ['src/app/account/invoices/[id]/MarketPurchase.tsx', ['PURCHASE.bought(', 'PURCHASE.pay(', 'PURCHASE.pickup(', 'PURCHASE.rego']],
  ['web/src/app/pages/member/purchase.ts', ['w.bought(', 'w.pay(', 'w.pickup(', 'w.rego', 'PAY_SELLER_WARNING']],
  ['mobile/src/ui/MarketPurchase.tsx', ['PURCHASE.bought(', 'PURCHASE.pay(', 'PURCHASE.rego']],
  ['src/components/feedback/FeedbackBox.tsx', ['FEEDBACK_ASK.rating', 'FEEDBACK_ASK.reply', 'FEEDBACK_ASK.report']],
  ['web/src/app/shared/feedback-box.ts', ['FEEDBACK_ASK.rating', 'FEEDBACK_ASK.reply', 'FEEDBACK_ASK.report']],
  ['src/app/api/feedback/route.ts', ['FEEDBACK_ASK.rating', 'FEEDBACK_ASK.reply', 'FEEDBACK_ASK.report']],
  ['web/src/app/shared/bid-panel.ts', ['bidDone(', 'bidTag(', 'tb-bid-amount', 'BID_GATE', 'soldLine(', 'bidNext(']],
  ['web/src/app/shared/bid-confirm.ts', ['CONFIRM_BID', 'bidCheck(', 'rightsLine(']],
  ['web/src/app/shared/bid-amount.ts', ['bidHint(', 'bidFront(', 'bidProblem(', 'bidStart(', 'bidButton(']],
  ['web/src/app/pages/lot.ts', ['MARKET_SAFE_LINE', 'tb-bid-panel', 'tb-question-box', 'tb-favourite-seller', 'tb-report-button']],
];
for (const [p, names] of uses) for (const n of names) ok(`pages: ${p} uses ${n}`, read(p).includes(n));
for (const p of ['src/app/account/invoices/[id]/MarketPurchase.tsx', 'mobile/src/ui/MarketPurchase.tsx', 'web/src/app/pages/member/purchase.ts'])
  ok(`pages: ${p} doesn't type the purchase words itself`, !read(p).includes("that's the whole price") && !read(p).includes('Lot {inv.lot_id}') && !/registered vehicle/.test(read(p)));
for (const p of ['src/components/watchlist/WatchBoard.tsx', 'web/src/app/pages/member/watchlist.ts'])
  ok(`pages: ${p} doesn't type the watchlist words itself`, !read(p).includes('Your watchlist is empty.') && !read(p).includes('from your watchlist.`'));
ok('pages: the new website\'s pages never write to the database themselves', !/supabase/i.test(read('web/src/app/pages/member/watchlist.ts') + read('web/src/app/pages/member/purchase.ts') + read('web/src/app/pages/member/member-profile.ts')));

// a business's offer to the members watching its listing (migration 84): shown on the listing to a member who got it,
// in the alert settings by email only (never a push or a text), with the opt-out link in the email
const { ALERT_KINDS, EMAIL_ONLY_ALERTS, MARKET_ALERT_ROWS, alertOn } = await import('../../src/lib/alerts.ts');
const { OPTIONAL } = await import('../../src/lib/outboxWords.ts');
const m84 = read('supabase/migrations/20261231000084_watchlist_offers.sql');
// a bid in the history: to the second today, when a close finish is seconds apart, else its day too, on the reader's clock
const noon = Date.parse('2026-12-27T02:00:00Z');
const when = (iso, zone = 'Australia/Brisbane') => buy.bidWhen(iso, zone, noon);
ok('history: when each bid was made', when('2026-12-27T01:59:07Z') === '11:59:07 am' && when('2026-12-26T14:00:00Z') === '12:00:00 am'
  && when('2026-12-26T13:59:59Z') === 'Yesterday, 11:59 pm' && when('2026-12-08T06:05:30Z') === '8 Dec, 4:05 pm' && when('2025-12-31T01:00:00Z') === '31 Dec 2025, 11:00 am'
  && when('2026-12-27T01:59:07Z', 'Australia/Perth') === '9:59:07 am' && when('') === '' && when(null) === '' && when('soon') === '',
  [when('2026-12-27T01:59:07Z'), when('2026-12-26T14:00:00Z'), when('2026-12-26T13:59:59Z'), when('2026-12-08T06:05:30Z'), when('2025-12-31T01:00:00Z')]);
// how it's paid for, by how it's sold: only an auction is won
ok('paying: no buyer fees, in the words of how it\'s sold', buy.noFeesLine('auction') === buy.LOT_WORDS.noFees && buy.noFeesLine(null) === buy.LOT_WORDS.noFees
  && buy.noFeesLine('buynow') === buy.LOT_WORDS.noFeesBuy && buy.noFeesLine('classified') === buy.LOT_WORDS.noFeesAsking
  && /If you win/.test(buy.LOT_WORDS.noFees) && !/win/.test(buy.LOT_WORDS.noFeesBuy + buy.LOT_WORDS.noFeesAsking));
ok('offers: the listing\'s offer box in words', buy.WATCH_OFFER.title('Stella Motors') === 'Your offer from Stella Motors'
  && buy.WATCH_OFFER.off('$2,000') === '$2,000 off the asking price' && buy.WATCH_OFFER.ends('Wednesday 23 December', 'Brisbane') === 'Until the end of Wednesday 23 December (Brisbane time).'
  && buy.WATCH_OFFER.askText('$2,000 off') === "Hi, I'd like to take up your offer: $2,000 off. What's the next step?");
ok('offers: in the alert settings, by email only, on unless turned off, with the opt-out link', ALERT_KINDS.includes('watch_offer') && EMAIL_ONLY_ALERTS.includes('watch_offer')
  && MARKET_ALERT_ROWS.some(([k]) => k === 'watch_offer') && alertOn(null, 'watch_offer', 'email', true) && OPTIONAL.has('watch_offer')
  && read('src/app/api/unsubscribe/route.ts').includes('"watch_offer"') && read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs').includes('"watch_offer"')
  && /when p_kind = 'watch_offer' then false/.test(m84));

// a business's listing (migration 85): its store's other listings, and its hours today on its own clock, wherever the buyer is
const hrs = { mon: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null };
ok('branded: more from a store, and every listing it has', buy.moreFromLine('Westside Trucks') === 'More from Westside Trucks'
  && buy.seeAllLine(8) === 'See all 8 listings ›' && buy.seeAllLine(1) === 'See all 1 listing ›' && buy.seeAllLine(null) === 'See all 0 listings ›');
ok("branded: today's hours on the business's clock: Monday morning in Brisbane is still Sunday night in Perth",
  buy.todayLine(hrs, 'QLD', new Date('2026-12-20T23:00:00Z')) === 'Open today 8:30 am to 5:30 pm (Brisbane time)'
  && buy.todayLine(hrs, 'WA', new Date('2026-12-20T15:59:00Z')) === 'Closed today' && buy.todayLine(hrs, 'WA', new Date('2026-12-20T16:00:00Z')).startsWith('Open today')
  && buy.todayLine(hrs, 'VIC', new Date('2026-12-19T12:59:00Z')) === 'Open today 9:00 am to 12:00 pm (Melbourne time)'
  && buy.todayLine(hrs, 'VIC', new Date('2026-12-19T13:00:00Z')) === 'Closed today');
ok('branded: no hours set, nothing said', buy.todayLine(null, 'QLD') === '' && buy.todayLine({}, 'QLD') === '' && buy.todayLine({ mon: null }, 'QLD') === '');
ok('branded: the words a dealer\'s listing uses, the reference site\'s "about the dealer"', buy.LOT_WORDS.dealer === 'About the dealer' && buy.LOT_WORDS.from === 'From'
  && !/\bvehicles?\b/i.test(JSON.stringify(buy.LOT_WORDS)));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
