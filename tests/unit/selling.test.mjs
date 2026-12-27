// Selling on the marketplace: the words both websites share (src/lib/sellWords.ts), and the pages that use them instead
// of typing their own.
import fs from 'fs';
import * as sell from '../../src/lib/sellWords.ts';
import { DECIDE, LIST_WORDS, MY_STATUS, MY_TABS, MY_WORDS, PLAN_WORDS, RESERVE_WORDS, SALE_WORDS, SELL_PAGE, myListingsTab } from '../../src/lib/sellWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// every word: never "vehicle" where it can be anything, the marketplace never texts, and nothing under a hammer
const texts = [];
const collect = (v) => {
  if (typeof v === 'string') texts.push(v);
  else if (typeof v === 'function') {
    for (const args of [[1000, 2000, '2026-12-20T09:00:00Z'], ['Basic', '14 days, closing 7pm'], [true, false, true], ['cars', 'hours']]) {
      try { const r = v(...args); if (typeof r === 'string') texts.push(r); } catch { /* takes other shapes */ }
    }
  } else if (Array.isArray(v)) v.forEach(collect);
  else if (v && typeof v === 'object') Object.values(v).forEach(collect);
};
Object.values(sell).forEach(collect);
ok('words: some of everything were read', texts.length > 250, texts.length);
// the sell page's fees are by kind: vehicles pay to list, parts pay when they sell
const byKind = [SELL_PAGE.lede, SELL_PAGE.vehicles];
for (const t of texts) {
  if (!byKind.includes(t)) ok(`words: no "vehicle" in ${JSON.stringify(t).slice(0, 60)}`, !/vehicle/i.test(t));
  ok(`words: never "text" a member in ${JSON.stringify(t).slice(0, 60)}`, !/\btext you\b|we'll text/i.test(t));
  ok(`words: no hammer in ${JSON.stringify(t).slice(0, 60)}`, !/hammer|instruction to us/i.test(t));
}

// My listings
const counts = (o) => ({ pending: 0, active: 0, referred: 0, sold: 0, unsold: 0, ...o });
ok('tab: a decision first', myListingsTab(null, counts({ referred: 1, active: 3 })) === 'referred');
ok('tab: then what is live', myListingsTab(undefined, counts({ active: 2, sold: 1 })) === 'active');
ok('tab: then sold, then pending', myListingsTab('', counts({ sold: 1, pending: 1 })) === 'sold' && myListingsTab('', counts({ pending: 1 })) === 'pending');
ok('tab: nothing yet opens on active', myListingsTab(null, counts({})) === 'active');
ok('tab: the one asked for', myListingsTab('unsold', counts({ active: 5 })) === 'unsold' && myListingsTab('nonsense', counts({ sold: 1 })) === 'sold');
ok('tabs: every status has a tab, and only one', ['draft', 'scheduled', 'live', 'referred', 'offers', 'sold', 'passed', 'cancelled']
  .every((s) => MY_TABS.filter(([, , st]) => st.includes(s)).length === 1 && MY_STATUS[s]));
ok('words: the marketplace\'s statuses', MY_STATUS.live[0] === 'Live' && MY_STATUS.passed[0] === "Didn't sell");
ok('words: tax invoices', MY_WORDS.feeInvoice(false, false, false) === 'Listing tax invoice ›' && MY_WORDS.feeInvoice(true, true, true) === 'Higher price band tax invoice (refunded) ›'
  && MY_WORDS.feeInvoice(false, true, false) === 'Upgrade tax invoice ›');
ok('words: referred', MY_WORDS.referred(5000, null).startsWith('Bidding ended at $5,000, below your reserve. Decide by'));
ok('words: bidders are authenticated, not ID-checked', MY_WORDS.bidsHint.includes('authenticated') && !/\bID\b/.test(MY_WORDS.bidsHint));
ok('words: deciding is binding, and the buyer pays the seller', DECIDE.acceptAsk(5000) === "Accept $5,000? It's binding: it's sold at this price, and the buyer pays you directly.");
ok('words: the reserve only goes down', RESERVE_WORDS.lowerAsk(4000) === "Lower your reserve to $4,000? Once it's lowered it can't go back up." && RESERVE_WORDS.lowered(4000, true).includes('when it closes'));
ok('words: a sale', SALE_WORDS.sold(299, null) === 'Sold for $299. Your buyer pays you directly.');
ok('words: paying to list', PLAN_WORDS.go(19, true, false) === 'Pay $19 from my balance and list it' && PLAN_WORDS.go(0, false, false) === 'List it now'
  && PLAN_WORDS.go(9, false, true) === 'Pay $9 by card to promote it' && PLAN_WORDS.go(0, false, true) === 'Save the subtitle');
ok('words: run days', LIST_WORDS.days(14, 14) === '14 days (most choose this)' && LIST_WORDS.days(7, 14) === '7 days');
ok('words: hours', LIST_WORDS.hours('aircraft', 'hours') === 'Airframe hours' && LIST_WORDS.hours('boats', 'hours') === 'Engine hours' && LIST_WORDS.hours('cars', 'km') === 'Hours');
ok('words: an edit saved', LIST_WORDS.saved('$20', 'Sunday 7pm') === 'Saved: your listing shows the changes now. $20 came off your balance; the tax invoice is in My listings. It now closes Sunday 7pm.'
  && LIST_WORDS.saved(null, null) === 'Saved: your listing shows the changes now.'
  && LIST_WORDS.saved('$20', null, true) === 'Saved: your listing shows the changes now. $20 went on your account, on your next monthly invoice.');

// under what a plan costs: GST and its tax invoice only while there's something to pay, the monthly invoice's own on the account, then listing it again
{
  const again = "If it doesn't sell, list it again free within 90 days of when it first went live.", renew = sell.planUnder({ due: 0, live: false, asking: true });
  const under = (o) => sell.planUnder({ due: 49, live: false, asking: false, ...o });
  ok('plan: under the total', under({}) === `Including GST. Your tax invoice will be in My listings. ${again}`, under({}));
  ok('plan: on the monthly account, the invoice is the month\'s', under({ onAccount: true }) === `Including GST. ${again}`);
  ok('plan: nothing to pay, nothing about GST', under({ due: 0 }) === again && under({ due: 0, live: true }) === '');
  ok('plan: live, nothing about listing it again', under({ live: true }) === 'Including GST. Your tax invoice will be in My listings.');
  ok('plan: an asking price is renewed', renew.includes('90 days') && renew.includes('30 days') && !renew.includes('GST'), renew);
  ok('plan: the settings\' own days', under({ due: 0, prices: { free_relist_days: 60 } }) === again.replace('90', '60'));
}
ok('words: the sell page', SELL_PAGE.partsFee(0.099, 409) === 'A success fee of 9.9% of the price when it sells (for a business, of the price and the shipping), at most $409, taken from your balance.');

// the pages: both websites use the shared words, not their own
const uses = [
  ['src/app/sell/MarketSell.tsx', ['SELL_PAGE.lede', 'SELL_STEPS.map(', 'SELL_SAFE.map(']],
  ['web/src/app/pages/sell/sell.ts', ['SELL_PAGE', 'SELL_STEPS', 'SELL_SAFE', '/api/app/config']],
  ['src/app/sell/new/ListItem.tsx', ['W.category', 'W.details', 'W.photosLine(', 'W.closesLine(', 'W.payHint', 'W.confirmGo']],
  ['web/src/app/pages/sell/list-item.ts', ['w.category', 'w.details', 'w.closesLine(', 'w.payHint', 'w.confirmGo', 'stepProblem(', 'editProblem(']],
  ['web/src/app/shared/list-photos.ts', ['w.photosLine(', 'cleanPhoto(', '/api/listings/photos']],
  ['src/components/seller/ListingPlanPicker.tsx', ['P.go(', 'P.noPromise', 'P.closesLine(']],
  ['web/src/app/shared/plan-picker.ts', ['w.go(', 'w.noPromise', 'w.closesLine(', 'mergePlan(']],
  ['src/app/sell/dashboard/page.tsx', ['MY_WORDS.referred(', 'MY_WORDS.feeInvoice(', 'MY_STATUS']],
  ['web/src/app/pages/sell/my-listings.ts', ['w.referred(', 'w.feeInvoice(', 'MY_STATUS', 'myListingsTab(', '/api/seller/listings']],
  ['src/app/sell/dashboard/MarketSale.tsx', ['SALE_WORDS.sold(', 'SALE_WORDS.tellHint']],
  ['web/src/app/shared/seller-parts.ts', ['w.sold(', 'w.tellHint', 'w.lowerAsk(', 'w.title(']],
  ['src/app/sell/dashboard/SellerReserve.tsx', ['RESERVE_WORDS.lowerAsk(', 'RESERVE_WORDS.sellAsk(']],
  ['src/components/seller/SellerQuestions.tsx', ['SELLER_Q.title(', 'SELLER_Q.placeholder']],
  ['src/app/sell/dashboard/SellerDecision.tsx', ['DECIDE.acceptAsk(', 'DECIDE.accept(']],
];
for (const [p, names] of uses) for (const n of names) ok(`pages: ${p} uses ${n}`, read(p).includes(n));
for (const p of ['web/src/app/pages/sell/my-listings.ts', 'web/src/app/pages/sell/list-item.ts', 'web/src/app/shared/seller-parts.ts', 'web/src/app/shared/plan-picker.ts'])
  ok(`pages: ${p} never asks with a pop-up or writes to the database itself`, !/\bconfirm\(|\balert\(|supabase/i.test(read(p)));
ok('pages: the cards don\'t carry List an item\'s rules into every page', !read('web/src/app/shared/lot-card.ts').includes("@/lib/listItem"));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
