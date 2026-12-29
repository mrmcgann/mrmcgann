// The queue (migration 97): everything members are waiting on our team for, most urgent first. The times each kind may
// wait are the database's (queue_days()) and the ones we told members (Contact us, the terms, the store, invoicing and
// balance pages, dispute reports); the words put each item, and its due time on Brisbane's clock.
import fs from 'fs';
import {
  QUEUE_DAYS, QUEUE_KINDS, QUEUE_PAGE, queueClaimLine, queueDetail, queueDue, queueFromLine, queueKind, queueLink, queueTitle, queueWaiting, queueWhen, queueWho,
} from '../../src/lib/queueWords.ts';
import { STAFF_NAV, TODAY_TILES, NEW_STAFF_PAGES } from '../../src/lib/staffWords.ts';
import { STORE_WORDS } from '../../src/lib/stores.ts';
import { INVOICING_PAGE } from '../../src/lib/billing.ts';
import { MAKES_PAGE } from '../../src/lib/dealerMakes.ts';
import { CONTACT_PAGE } from '../../src/lib/pageWords.ts';
import { DISPUTE_WORDS } from '../../src/lib/disputes.ts';
import { AD_OPTIONS } from '../../src/lib/adOptions.ts';
import { MARKET_TERMS } from '../../src/content/marketplace.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { AUDIT_TARGETS, auditTarget } from '../../src/lib/adminWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m142 = fs.readFileSync(new URL('../../supabase/migrations/20261231000142_refunds.sql', import.meta.url), 'utf8');
// the automatic checks (migration 98) added a kind, patterns (migration 99) another, risk scores (migration 100) a third,
// dealers by make (migration 111) a fourth, advertisers' reports (migration 119) a fifth, ads in the apps (migration 121)
// a sixth, live chat (migration 137) a seventh, API applications (migration 140) an eighth and background checks
// (migration 157) a ninth, and so on to some of what Claude passed (migration 170): queue_days() and the claims' kinds are
// migration 170's now
const m98 = fs.readFileSync(new URL('../../supabase/migrations/20261231000098_automatic_checks.sql', import.meta.url), 'utf8');
const m99 = fs.readFileSync(new URL('../../supabase/migrations/20261231000099_patterns.sql', import.meta.url), 'utf8');
const m100 = fs.readFileSync(new URL('../../supabase/migrations/20261231000100_risk_scores.sql', import.meta.url), 'utf8');
const m111 = fs.readFileSync(new URL('../../supabase/migrations/20261231000111_dealers_by_make.sql', import.meta.url), 'utf8');
const m119 = fs.readFileSync(new URL('../../supabase/migrations/20261231000119_ad_reports.sql', import.meta.url), 'utf8');
const m121 = fs.readFileSync(new URL('../../supabase/migrations/20261231000121_ads_in_apps.sql', import.meta.url), 'utf8');
const m137 = fs.readFileSync(new URL('../../supabase/migrations/20261231000137_live_chat.sql', import.meta.url), 'utf8');
const m163 = fs.readFileSync(new URL('../../supabase/migrations/20261231000163_listing_offers.sql', import.meta.url), 'utf8');
const terms = MARKET_TERMS.map(([, , ps]) => ps.join(' ')).join(' ');

// ----- the times are the database's, and what members were told -----
const m170 = fs.readFileSync(new URL('../../supabase/migrations/20261231000170_sample_checks.sql', import.meta.url), 'utf8');
const days = JSON.parse(m170.match(/select '(\{"report[^']+\})'::jsonb/)[1]);
ok('days: as queue_days() has them', JSON.stringify(days) === JSON.stringify(QUEUE_DAYS), JSON.stringify(days));
ok('kinds: the same twenty-one, in the database\'s claims too', QUEUE_KINDS.map((k) => k.key).join() === Object.keys(QUEUE_DAYS).join() && QUEUE_KINDS.length === 21
  && m170.includes(`check (kind in (${Object.keys(QUEUE_DAYS).map((k) => `'${k}'`).join(', ')}))`), QUEUE_KINDS.map((k) => k.key).join());
ok('days: an ad campaign behind or short the next business day, as the reference site talks to its advertisers before the end date', QUEUE_DAYS.campaign === 1
  && /before it ends/.test(QUEUE_KINDS.find((k) => k.key === 'campaign').basis));
ok('days: a member at high risk, as a pattern: the next business day', QUEUE_DAYS.risk === QUEUE_DAYS.pattern
  && /business_days_from\(case when r\.seen_at is null then r\.high_since else r\.rose_at end, \(d\.j->>'risk'\)::int\)/.test(m100));
ok('days: a pattern, as a listing report: the next business day, or before the auction it\'s about closes', QUEUE_DAYS.pattern === QUEUE_DAYS.report
  && /least\(business_days_from\(p\.opened_at, \(d\.j->>'pattern'\)::int\), \(p\.facts->>'ends_at'\)::timestamptz\)/.test(m99));
ok('days: what the automatic checks flagged, as a listing report', QUEUE_DAYS.check === QUEUE_DAYS.report
  && /least\(business_days_from\(c\.checked_at, \(d\.j->>'check'\)::int\), l\.ends_at\)/.test(m98));
ok('days: a store is checked within two business days, as businesses are told', QUEUE_DAYS.store === 2 && QUEUE_DAYS.licence === 2
  && STORE_WORDS.approvalLine.includes('usually within two business days') && STORE_WORDS.asked.includes('usually within two business days'));
ok('days: a make within two business days, as a store is, and each one shown again a year after its last check', QUEUE_DAYS.make === QUEUE_DAYS.store
  && MAKES_PAGE.asked('Toyota (cars)').includes('usually within two business days') && MAKES_PAGE.rules.includes('and again every year')
  && /business_days_from\(case when m\.status = 'asked' then m\.asked_at else m\.checked_at \+ interval '1 year' end, \(d\.j->>'make'\)::int\)/.test(m111));
// migration 111's queue_items() is migration 100's with the makes added, and nothing else changed
const fn = (m) => m.slice(m.indexOf('create or replace function public.queue_items()'), m.indexOf('$$;', m.indexOf('create or replace function public.queue_items()')) + 3);
const makeBlock = fn(m111).match(/  union all\n  -- authorised makes \(migration 111\)[\s\S]*?u\.deleted_at is null\n/)?.[0] ?? '';
ok('queue_items(): migration 100\'s, with the makes added', makeBlock.length > 200 && fn(m111).replace(makeBlock, '') === fn(m100), makeBlock.slice(0, 80));
// migration 119's is migration 111's with ad campaigns added, and nothing else changed
const campaignBlock = fn(m119).match(/  union all\n  -- ad campaigns \(migration 119\)[\s\S]*?where w\.why is not null and c\.status = 'booked'\n/)?.[0] ?? '';
ok('queue_items(): migration 111\'s, with ad campaigns added', campaignBlock.length > 200 && fn(m119).replace(campaignBlock, '').replace('(migration 111\'s), and now ad campaigns to look at', '(migration 100\'s), and now authorised makes to check') === fn(m111),
  campaignBlock.slice(0, 80));
// migration 121's is migration 119's with ads people reported added, and nothing else changed
const adBlock = fn(m121).match(/  union all\n  -- an ad someone reported \(migration 121\)[\s\S]*?left join ad_banner_private p on p\.banner_id = b\.id\n/)?.[0] ?? '';
ok('queue_items(): migration 119\'s, with ads people reported added', adBlock.length > 200 && fn(m121).replace(adBlock, '').replace('(migration 119\'s), and now ads people have reported', '(migration 111\'s), and now ad campaigns to look at') === fn(m119),
  adBlock.slice(0, 80));
ok('days: an ad someone reported, the next business day, as the apps tell them', QUEUE_DAYS.adcomplaint === 1 && AD_OPTIONS.sent.includes('usually within a business day')
  && AD_OPTIONS.reportLede.includes('usually within a business day'));
ok('days: monthly invoicing within a business day, as businesses are told', QUEUE_DAYS.invoicing === 1 && INVOICING_PAGE.asked.includes('usually within a business day'));
ok('days: a message within 1 business day, as Contact us says', QUEUE_DAYS.message === 1 && CONTACT_PAGE.lede(null).includes('reply within 1 business day')
  && CONTACT_PAGE.lede('1300 000 000').includes('reply within 1 business day'));
ok('days: a dispute report within 5 business days, as members are told', QUEUE_DAYS.dispute === 5 && DISPUTE_WORDS.formLead.includes('within 5 business days')
  && /our team looks at both sides within 5 business days/.test(terms));
ok('days: reported feedback within 7 days, as the terms say', QUEUE_DAYS.feedback === 7 && /decide within 7 days/.test(terms));
ok('days: a cash-out the next business day, as the terms say', QUEUE_DAYS.cashout === 1 && /we usually pay it the next business day/.test(terms));
ok('days: a sale that fell through comes to our team only once it\'s needed, as the terms say (migration 142)', QUEUE_DAYS.sale === 1
  && /our team looks at both sides and decides/.test(terms) && /if the buyer doesn’t answer within 3 days, our team looks at it/.test(terms)
  && /business_days_from\(coalesce\(p\.answered_at, p\.created_at \+ make_interval\(days => \(failed_sale_limits\(\)->>'answerDays'\)::int\)\), \(d\.j->>'sale'\)::int\)/.test(m142)
  && /Our team looks at it within a business day and tells you both/.test(m142));
ok('days: each kind says why it\'s due when it is', QUEUE_KINDS.every((k) => k.basis.length > 20 && k.label && k.tab && k.colour));

// ----- the menu, the dashboard and the admin log -----
ok('menu: the queue, on the new website only', STAFF_NAV.some(([h, l]) => h === '/admin/queue' && l === 'Queue') && NEW_STAFF_PAGES.includes('/admin/queue'));
ok('dashboard: what\'s waiting and what\'s overdue', TODAY_TILES.some(([, k, h]) => k === 'queue' && h === '/admin/queue')
  && TODAY_TILES.some(([, k, h]) => k === 'queue_overdue' && h === '/admin/queue?show=overdue'));
ok('admin log: the item is the target', AUDIT_TARGETS.includes('queueItem') && auditTarget({ do: 'take', queueItem: 'message:abc' }) === 'queueItem:message:abc');
ok('words: the action\'s own refusals', !!ACTION_WORDS.queueItem && !!ACTION_WORDS.queueDo);
const passed = errorWords('queue:Ada Admin is on it already');
ok('words: the database\'s refusals pass through in its words', passed.text.startsWith('Ada Admin is on it already') && !passed.unexpected, JSON.stringify(passed));

// ----- when it's due, on Brisbane's clock -----
const NOW = '2027-01-11T02:00:00Z'; // Monday 11 January, 12:00 pm in Brisbane
for (const [what, due, want, state] of [
  ['25 minutes late', '2027-01-11T01:35:00Z', 'Overdue by 25 minutes', 'late'],
  ['a minute late at the least', '2027-01-11T02:00:00Z', 'Overdue by 1 minute', 'late'],
  ['3 hours late', '2027-01-10T23:00:00Z', 'Overdue by 3 hours', 'late'],
  ['1 hour late', '2027-01-11T00:59:00Z', 'Overdue by 1 hour', 'late'],
  ['2 days late', '2027-01-09T01:00:00Z', 'Overdue by 2 days', 'late'],
  ['1 day late', '2027-01-10T01:00:00Z', 'Overdue by 1 day', 'late'],
  ['due soon today', '2027-01-11T03:15:00Z', 'Due today by 1:15 pm', 'soon'],
  ['due later today', '2027-01-11T07:00:00Z', 'Due today by 5:00 pm', 'later'],
  ['due tomorrow morning', '2027-01-11T23:30:00Z', 'Due tomorrow by 9:30 am', 'later'],
  ['due later in the week', '2027-01-14T05:00:00Z', 'Due Thu 14 Jan by 3:00 pm', 'later'],
  ['due just after midnight', '2027-01-11T14:05:00Z', 'Due tomorrow by 12:05 am', 'later'],
]) {
  const d = queueDue(due, NOW);
  ok(`due: ${what}`, d.text === want && d.state === state, JSON.stringify(d));
}
ok('due: from a date as well as a time', queueDue('2027-01-11T03:15:00Z', new Date(NOW)).text === 'Due today by 1:15 pm');
ok('when: Brisbane\'s clock, fixed names', queueWhen('2027-01-08T05:00:00Z') === 'Fri 8 Jan, 3:00 pm' && queueWhen('2026-12-31T14:30:00Z') === 'Fri 1 Jan, 12:30 am'
  && queueWhen('2027-01-08T02:07:00+10:00') === 'Fri 8 Jan, 2:07 am', queueWhen('2026-12-31T14:30:00Z'));

// ----- each kind, put in a line or two -----
const item = (kind, facts, extra = {}) => ({ kind, id: '7', came: '2027-01-08T05:00:00Z', ready: null, due: '2027-01-11T05:00:00Z', who: null, facts, claim: null, ...extra });
const cases = [
  [item('report', { type: 'Listing is inaccurate', details: 'The photos are of a different one.', lot: 10835, title: '2019 Toyota HiLux SR5', live: true }),
    '2019 Toyota HiLux SR5', 'Listing is inaccurate: The photos are of a different one.', '/admin/reports', { id: '7' }],
  [item('report', { type: 'Suspicious bidding', details: null, lot: 10835, title: null }), 'Listing #10835', 'Suspicious bidding', '/admin/reports', { id: '7' }],
  [item('dispute', { reason: 'faulty', ref: 'TB-100231', title: 'Bosch wiper blade 22in', answered: false }),
    'Bosch wiper blade 22in', "TB-100231 · It's faulty · The seller hasn't answered yet", '/admin/disputes', { d: '7' }],
  [item('dispute', { reason: 'not_arrived', ref: 'TB-100231', title: 'Bosch wiper blade 22in', answered: true }),
    'Bosch wiper blade 22in', "TB-100231 · It hasn't arrived · The seller has answered", '/admin/disputes', { d: '7' }],
  [item('feedback', { rating: 'negative', comment: 'Never sent it.', note: "That isn't what happened.", from: 'dan_t' }),
    'Negative feedback from dan_t', `"Never sent it." · Their report: That isn't what happened.`, '/admin/feedback', { id: '7' }],
  [item('sale', { reason: 'no_pay', note: 'No word since it sold.', ref: 'TB-100231', title: 'Ironman snorkel kit' }),
    'Ironman snorkel kit', null, '/admin/sales-problems', { id: '7' }],
  [item('message', { name: 'Sam Visitor', email: 'sam@x.example', topic: 'Buying', message: 'Is the ute on page two still for sale?' }),
    'Sam Visitor · Buying', 'Is the ute on page two still for sale?', '/admin/messages', { id: '7' }],
  [item('store', { name: 'Dot Spares', slug: 'dot-spares', licence: true }), 'Dot Spares', "Asking to go live, with a dealer's licence to check", '/admin/stores', { id: '7' }],
  [item('store', { name: 'Dot Spares', slug: 'dot-spares', licence: false }), 'Dot Spares', 'Asking to go live', '/admin/stores', { id: '7' }],
  [item('licence', { name: 'Dan Motors', licence: 'MD 77002', state: 'NSW' }), 'Dan Motors', "NSW dealer's licence MD 77002", '/admin/stores', { id: '7' }],
  [item('invoicing', { company: 'Dee Parts Pty Ltd', abn: '53004085616', pay_by: 'direct_debit' }), 'Dee Parts Pty Ltd', 'ABN 53004085616 · Pays by direct debit', '/admin/invoicing', { a: '7' }],
  [item('cashout', { payout: 16.5, amount: 20 }), '$16.50 to pay out', '$20.00 off their balance, less the fee', '/admin/balances', { id: '7' }],
];
for (const [it, title, detail, path, query] of cases) {
  const d = queueDetail(it);
  ok(`${it.kind}: what it's about`, queueTitle(it) === title, queueTitle(it));
  if (detail !== null) ok(`${it.kind}: what's to decide`, d === detail, d);
  const l = queueLink(it);
  ok(`${it.kind}: opened on its own page, just that one`, l.path === path && JSON.stringify(l.query) === JSON.stringify(query) && STAFF_NAV.some(([h]) => h === l.path), JSON.stringify(l));
  ok(`${it.kind}: has its name`, !!queueKind(it.kind)?.label);
}
ok('sale: the reason in the failed sale\'s own words, with the note', queueDetail(cases[5][0]).startsWith('TB-100231 · ') && queueDetail(cases[5][0]).endsWith(': No word since it sold.'),
  queueDetail(cases[5][0]));
// what the automatic checks flagged, or couldn't check (migration 98)
const flagged = item('check', { what: 'listing', lot: 10835, title: '2019 Toyota HiLux SR5', reasons: ['contact', 'photos'], note: 'A phone number painted on the tray.',
  photos: 1, qid: null, failed: false, live: true }, { who: { name: 'Dee Trader', member: null } });
ok('check: what it\'s about', queueTitle(flagged) === '2019 Toyota HiLux SR5', queueTitle(flagged));
ok('check: what it found, and the photos it pointed to', queueDetail(flagged) === 'Contact details, Photos: A phone number painted on the tray. · 1 photo', queueDetail(flagged));
ok('check: opened on the listing\'s staff page', JSON.stringify(queueLink(flagged)) === '{"path":"/admin/listings/10835","query":{}}', JSON.stringify(queueLink(flagged)));
ok('check: the seller listed it', queueFromLine(flagged) === 'Listed by Dee Trader' && queueKind('check')?.label === 'Automatic check');
const asked = item('check', { what: 'question', lot: 10835, title: '2019 Toyota HiLux SR5', reasons: ['scam'], note: 'Asks to pay by gift card.', photos: 0,
  question: 'Can I pay with a gift card?', qid: '0d6f2c1e-5a8b-4c1d-9e2f-3a4b5c6d7e8f', failed: false });
ok('check: a question', queueTitle(asked) === 'A question on 2019 Toyota HiLux SR5' && queueDetail(asked) === 'Scam signs: Asks to pay by gift card. · "Can I pay with a gift card?"'
  && JSON.stringify(queueLink(asked)) === '{"path":"/admin/questions","query":{"id":"0d6f2c1e-5a8b-4c1d-9e2f-3a4b5c6d7e8f"}}' && queueFromLine(asked) === null, queueDetail(asked));
const couldnt = item('check', { what: 'listing', lot: 10835, title: null, reasons: [], note: "Claude didn't answer (529: Overloaded).", photos: 0, failed: true });
ok('check: one Claude couldn\'t check says why', queueTitle(couldnt) === 'Listing #10835' && queueDetail(couldnt) === "Claude couldn't check it: Claude didn't answer (529: Overloaded).",
  queueDetail(couldnt));
// patterns (migration 99): whose it is, who the other member is, and what the database found
const pat = item('pattern', { pattern: 'linked_bidder', member: '9a9a0002-0000-4000-8000-000000000902', reopened: false,
  other: { id: '9a9a0001-0000-4000-8000-000000000901', name: 'Sal Seller', member: 'sals' }, facts: { kinds: ['mobile', 'address'], count: 2, live: 1, won: 0 } },
{ who: { name: 'Bea Bidwell', member: null } });
ok('pattern: what it is', queueTitle(pat) === "Bidding for someone they're linked to" && queueKind('pattern')?.label === 'Pattern to look at', queueTitle(pat));
ok('pattern: who the other member is, and what was found', queueDetail(pat) === 'Seller: Sal Seller · Same mobile and address · Bid on 2 of their auctions (1 live)', queueDetail(pat));
ok('pattern: opened on their history, the pattern picked out', JSON.stringify(queueLink(pat)) === '{"path":"/admin/users/9a9a0002-0000-4000-8000-000000000902","query":{"pattern":"7"}}'
  && queueFromLine(pat) === 'About Bea Bidwell', JSON.stringify(queueLink(pat)));
const bank = item('pattern', { pattern: 'bank_changed', member: 'x', other: null, facts: { open: 1, live: 4 } });
ok('pattern: a seller\'s bank account changed', queueTitle(bank) === "A seller's bank account changed" && queueDetail(bank) === 'Changed with 1 sale waiting for payment and 4 listings live',
  queueDetail(bank));
// a member at high risk (migration 100): the score, the reasons, and their page
const high = item('risk', { score: 72, level: 'high', again: false, reasons: [{ key: 'chargeback', count: 1, points: 50 }, { key: 'card_elevated', count: 2, points: 20 },
  { key: 'new', count: 1, points: 10 }, { key: 'negative', count: 1, points: 5 }] }, { id: '9b9b0003-0000-4000-8000-000000000903', who: { id: '9b9b0003-0000-4000-8000-000000000903', name: 'Kit Charged', member: null } });
ok('risk: what it is', queueTitle(high) === 'High risk · 72' && queueKind('risk')?.label === 'Member at high risk' && queueKind('risk')?.tab === 'High risk', queueTitle(high));
ok('risk: its biggest reasons, and how many more', queueDetail(high) === 'A card payment disputed with their bank · 2 card payments Stripe rated elevated risk · An account under 30 days old · 1 more',
  queueDetail(high));
ok('risk: back after someone said it looked fine', queueDetail(item('risk', { score: 61, again: true, reasons: [{ key: 'unpaid', count: 2, points: 45 }] }))
  === "Back: it's gone up since someone said it looked fine · 2 sales that fell through: they didn't pay, pulled out or couldn't be reached");
ok('risk: opened on their history', JSON.stringify(queueLink(high)) === '{"path":"/admin/users/9b9b0003-0000-4000-8000-000000000903","query":{}}'
  && queueFromLine(high) === 'About Kit Charged', JSON.stringify(queueLink(high)));
// a make to check (migration 111): the make, what for and whose store; the store's page, just that one
const mk = item('make', { store: 42, name: 'Wacol Toyota', slug: 'wacol-toyota', make: 'Toyota', category: 'cars', kind: 'cars', link: 'https://www.toyota.example/dealers/wacol', again: false },
  { id: '7', who: { id: '9b9b0004-0000-4000-8000-000000000904', name: 'Mia Makes', member: null } });
ok('make: what it is', queueTitle(mk) === 'Toyota (cars): Wacol Toyota' && queueKind('make')?.label === 'Make to check' && queueKind('make')?.tab === 'Makes to check', queueTitle(mk));
ok('make: asked, with where they say the maker lists them', queueDetail(mk) === "Asking to show it: check the maker's own dealer list · Where they say the maker lists them: https://www.toyota.example/dealers/wacol",
  queueDetail(mk));
ok('make: back a year on', queueDetail(item('make', { make: 'Isuzu', kind: 'trucks', name: 'Coast Isuzu', again: true })) === "Back: a year since it was last checked on the maker's dealer list");
ok('make: opened on its store, just that one', JSON.stringify(queueLink(mk)) === '{"path":"/admin/stores","query":{"id":"42"}}' && queueFromLine(mk) === 'From Mia Makes',
  JSON.stringify(queueLink(mk)));
// an ad campaign to look at (migration 119): whose, why, and its page
const behind = item('campaign', { why: 'behind', ref: 'AD-00012', name: 'Utes, our name', advertiser: 'Coast Utes', spot: 'search', buy: 'views', starts_on: '2027-01-04', ends_on: '2027-01-31',
  started: true, views: 50000, shown: 8200, expected: 12903 }, { id: '12' });
ok('campaign: whose and which', queueTitle(behind) === 'Coast Utes: Utes, our name (AD-00012)' && queueKind('campaign')?.label === 'Ad campaign to look at' && queueKind('campaign')?.tab === 'Ad campaigns', queueTitle(behind));
ok('campaign: behind, to talk to them before it ends', queueDetail(behind) === 'Behind: 8,200 of the 12,903 views it should have had by now. Talk to them before it ends on Sun 31 Jan', queueDetail(behind));
ok('campaign: finished short', queueDetail(item('campaign', { why: 'short', views: 50000, shown: 41204 })) === "Finished short: 41,204 of the 50,000 views booked. Its report told them we'd be in touch");
ok('campaign: no banner', queueDetail(item('campaign', { why: 'banners', starts_on: '2027-01-04', started: false })) === 'No banner showing yet, and it starts on Mon 4 Jan'
  && queueDetail(item('campaign', { why: 'banners', starts_on: '2027-01-04', started: true })) === 'No banner showing since it started on Mon 4 Jan');
ok('campaign: opened on its page in Admin → Ads', JSON.stringify(queueLink(behind)) === '{"path":"/admin/ads","query":{"c":"12"}}', JSON.stringify(queueLink(behind)));
// an ad someone reported (migration 121): which, how many and why, and its page
const reported = item('adcomplaint', { banner: 77, name: 'Boats native', advertiser: 'Bayside Boats', alt: 'Summer sale', kind: 'paid', spots: ['native'], active: true,
  reports: 3, reasons: { offensive: 1, misleading: 2 }, note: 'Says  free but it is not' }, { id: '77' });
ok('ad reported: which', queueTitle(reported) === 'Boats native (Bayside Boats)' && queueKind('adcomplaint')?.label === 'Ad reported' && queueKind('adcomplaint')?.tab === 'Ads reported'
  && queueTitle(item('adcomplaint', { name: 'Sell banner', kind: 'ours' })) === 'Sell banner (ours)', queueTitle(reported));
ok('ad reported: how many and why, in the apps\' order, and the latest note', queueDetail(reported) === "3 reports · It's misleading or looks like a scam (2), It's offensive or inappropriate · \"Says  free but it is not\"",
  queueDetail(reported));
ok('ad reported: already off', queueDetail(item('adcomplaint', { reports: 1, reasons: { age: 1 }, active: false })) === "1 report · It isn't suitable for young people · Already switched off");
ok('ad reported: opened on its reports in Admin → Ads', JSON.stringify(queueLink(reported)) === '{"path":"/admin/ads","query":{"r":"77"}}', JSON.stringify(queueLink(reported)));
const held = item('cashout', { payout: 25.9, amount: 30, held: true, held_reason: "The account isn't in your name.", risks: [{ key: 'card', amount: 50, count: 1 }, { key: 'name' }] });
ok('cashout: held, and what to look at first', queueDetail(held) === "$30.00 off their balance, less the fee · Held: The account isn't in your name. · 2 things to look at first",
  queueDetail(held));
const long = item('message', { name: 'Sam', message: 'x'.repeat(400) });
ok('message: a long one cut to a line', queueDetail(long).length === 160 && queueDetail(long).endsWith('…'));

// ----- who's waiting, and who's on it -----
ok('who: a member\'s name', queueWho(item('cashout', {}, { who: { name: 'Dot Trader', member: 'dot_t' } })) === 'Dot Trader'
  && queueFromLine(item('cashout', {}, { who: { name: 'Dot Trader', member: 'dot_t' } })) === 'From Dot Trader');
ok('who: their member name when that\'s all there is', queueWho(item('report', {}, { who: { name: null, member: 'dot_t' } })) === 'dot_t');
ok('who: a message without an account, by the name it came with', queueWho(item('message', { name: 'Sam Visitor' })) === 'Sam Visitor');
ok('who: feedback is reported by the member it\'s about', queueFromLine(item('feedback', {}, { who: { name: 'Dee Trader', member: null } })) === 'Reported by Dee Trader');
ok('who: nobody named, nothing said', queueFromLine(item('store', {})) === null);
ok('claim: nobody on it', queueClaimLine(null) === null);
ok('claim: you', queueClaimLine({ name: 'Ada Admin', me: true, at: '2027-01-11T00:12:00Z' }) === "You're on it (since Mon 11 Jan, 10:12 am)");
ok('claim: someone else', queueClaimLine({ name: 'Quinn Staff', me: false, at: '2027-01-11T00:12:00Z' }) === 'Quinn Staff is on it (since Mon 11 Jan, 10:12 am)');
ok('waiting: a sale in the buyer\'s 2 business days waits on a member', queueWaiting(item('sale', {}, { ready: '2027-01-12T05:00:00Z' }), NOW) === true
  && queueWaiting(item('sale', {}, { ready: '2027-01-10T05:00:00Z' }), NOW) === false && queueWaiting(item('message', {}), NOW) === false);

// ----- the page's words -----
ok('page: the summary', QUEUE_PAGE.summary(1, 0, 0) === '1 waiting on the team' && QUEUE_PAGE.summary(12, 2, 3) === '12 waiting on the team · 2 overdue · 3 taken by you');
ok('page: taking over is asked on the page', QUEUE_PAGE.takeOverAsk('Ada Admin') === 'Ada Admin is on it. Take it over?' && !!QUEUE_PAGE.takeOver);
ok('page: a sale waiting on the buyer says until when', QUEUE_PAGE.waitingLine('Tue 12 Jan, 3:00 pm') === "Waiting for the buyer's side until Tue 12 Jan, 3:00 pm");
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;
const said = JSON.stringify([QUEUE_PAGE, QUEUE_KINDS, Object.fromEntries(Object.entries(QUEUE_PAGE).filter(([, v]) => typeof v === 'function').map(([k, f]) => [k, f('X', 'Y', 1)]))]);
ok('words: never the agent model\'s words, and a listing is never a lot', !AGENT.test(said) && !/\blots?\b/i.test(said), said.match(AGENT)?.[0] || said.match(/\blots?\b/i)?.[0]);

console.log(`queue: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
