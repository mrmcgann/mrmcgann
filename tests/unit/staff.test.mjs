// The staff pages (Admin), phase 2 parts 6 and 7: the marketplace's menu and every page, in both websites' words
// (src/lib/staffWords.ts), held to the API's own lists and the database's, and never in the agent model's words.
import fs from 'fs';
import * as STAFF from '../../src/lib/staffWords.ts';
import { LEAD_STATUSES, PARTNER_KINDS } from '../../src/lib/adminActions.ts';
import { FEEDBACK_RULES } from '../../src/lib/feedback.ts';
import { MARKET_ALERT_ROWS } from '../../src/lib/alerts.ts';
import { AD_CHECKS, NEVER_RUN } from '../../src/lib/ads.ts';
import { marketFees } from '../../src/lib/sellWords.ts';
import { KPIS, MARKET_KPIS, MARKET_MONEY, MARKET_FUNNEL, FUNNEL, kpiDelta, INSIGHT_SERIES } from '../../src/lib/metrics.ts';
import { insightsView, hourPoints, clockBeat, areaOrder, mdBlocks, mdInline, dayList, brisbaneHour } from '../../src/lib/staffViews.ts';
import { chartTicks, chartShort, chartHour, trendCaption, trendLayout, barWidths, sparkLayout } from '../../src/lib/charts.ts';
import { DISCOVER_ORDER } from '../../src/lib/marketplace.ts';

const {
  STAFF_NAV, STAFF_SHELL, TWO_STEP_PAGE, TODAY_TILES, TODAY_PAGE, LISTING_FILTERS, LISTINGS_PAGE, LISTING_PAGE, CORRECT_WORDS, BALANCES_PAGE, bsbText,
  PROBLEMS_PAGE, REPORTS_PAGE, QUESTIONS_PAGE, FEEDBACK_PAGE, MEMBERS_PAGE, STORES_ADMIN, MESSAGES_PAGE, MARKET_PARTNER_KINDS, PARTNER_KIND_LABELS, LEADS_PAGE, PARTNERS_PAGE,
  SECURITY_PAGE, SETTINGS_PAGE, NEWSLETTER_PAGE, ADS_PAGE, CREATORS_PAGE, staffWhen, staffDay, INSIGHTS_PAGE, SEO_PAGE, HEALTH_PAGE,
} = STAFF;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
// the agent model's words, never on the marketplace's staff pages: it can be anything, owners sell and buyers pay them
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;

// ----- the words, all of them -----
for (const [name, value] of Object.entries(STAFF)) {
  // (the Government's own name for its guide, migration 158; and vehicle checks, which only things with a number plate or a
  // VIN have: migration 159)
  const t = text(value).replace(/Green Vehicle Guide|\bvehicle checks\b|\/admin\/vehicle-checks|Vehicle and police records/gi, '');
  ok(`${name}: never the agent model's words`, !AGENT.test(t), t.match(AGENT)?.[0]);
  // (a listing's own address, /lot/1234, is the site's)
  const said = t.replace(/\/lot\/\d/g, '/');
  ok(`${name}: a listing is a listing, never a lot`, !/\blots?\b/i.test(said), said.match(/\blots?\b/i)?.[0]);
}

// ----- the menu, on both websites -----
ok('menu: the marketplace\'s forty-three pages, each under /admin', STAFF_NAV.length === 43 && STAFF_NAV.every(([h]) => h === '/admin' || h.startsWith('/admin/')));
ok('menu: Reviews & advice and the New Car Showroom, before the newsletter, on the new website only (migration 168)',
  STAFF_NAV.slice(STAFF_NAV.findIndex(([h]) => h === '/admin/articles'), STAFF_NAV.findIndex(([h]) => h === '/admin/newsletter')).map(([h]) => h).join() === '/admin/articles,/admin/new-cars'
  && ['/admin/articles', '/admin/new-cars'].every((h) => STAFF.NEW_STAFF_PAGES.includes(h)) && !fs.existsSync(new URL('../../src/app/admin/articles', import.meta.url)));
ok('menu: Staff, before Security, on the new website only (migration 128)', STAFF_NAV.findIndex(([h]) => h === '/admin/staff') === STAFF_NAV.findIndex(([h]) => h === '/admin/security') - 1
  && STAFF.NEW_STAFF_PAGES.includes('/admin/staff') && !fs.existsSync(new URL('../../src/app/admin/staff', import.meta.url)));
ok('menu: Early warning, Updates, Backup city, On call, Alarms and Site status, after Site health, on the new website only (migrations 180, 178, 179, 101 and 184)',
  STAFF_NAV.findIndex(([h]) => h === '/admin/early-warning') === STAFF_NAV.findIndex(([h]) => h === '/admin/health') + 1
  && STAFF_NAV.findIndex(([h]) => h === '/admin/updates') === STAFF_NAV.findIndex(([h]) => h === '/admin/early-warning') + 1
  && STAFF_NAV.findIndex(([h]) => h === '/admin/backup-city') === STAFF_NAV.findIndex(([h]) => h === '/admin/updates') + 1
  && STAFF_NAV.findIndex(([h]) => h === '/admin/on-call') === STAFF_NAV.findIndex(([h]) => h === '/admin/backup-city') + 1
  && STAFF_NAV.findIndex(([h]) => h === '/admin/alarms') === STAFF_NAV.findIndex(([h]) => h === '/admin/on-call') + 1
  && STAFF_NAV.findIndex(([h]) => h === '/admin/site-status') === STAFF_NAV.findIndex(([h]) => h === '/admin/alarms') + 1
  && ['/admin/early-warning', '/admin/updates', '/admin/backup-city', '/admin/on-call', '/admin/alarms', '/admin/site-status'].every((h) => STAFF.NEW_STAFF_PAGES.includes(h)) && !fs.existsSync(new URL('../../src/app/admin/on-call', import.meta.url)));
ok('menu: the queue, straight after the dashboard, on the new website only (migration 97)', STAFF_NAV.findIndex(([h]) => h === '/admin/queue') === 1
  && STAFF.NEW_STAFF_PAGES.includes('/admin/queue') && !fs.existsSync(new URL('../../src/app/admin/queue', import.meta.url)));
ok('menu: Members keeps the first website\'s address', STAFF_NAV.some(([h, l]) => h === '/admin/users' && l === 'Members'));
ok('menu: Money, after Balances', STAFF_NAV.findIndex(([h]) => h === '/admin/money') === STAFF_NAV.findIndex(([h]) => h === '/admin/balances') + 1);
ok('menu: Month-end and Prices, after Money, on the new website only', STAFF_NAV.slice(STAFF_NAV.findIndex(([h]) => h === '/admin/money')).slice(1, 3).map(([h]) => h).join() === '/admin/month-end,/admin/prices'
  && STAFF.NEW_STAFF_PAGES.includes('/admin/prices') && !fs.existsSync(new URL('../../src/app/admin/prices', import.meta.url)));
ok('menu: Dispute reports, after sales that fell through, on the new website only (migration 96)', STAFF_NAV.findIndex(([h]) => h === '/admin/disputes') === STAFF_NAV.findIndex(([h]) => h === '/admin/sales-problems') + 1
  && STAFF.NEW_STAFF_PAGES.includes('/admin/disputes') && !fs.existsSync(new URL('../../src/app/admin/disputes', import.meta.url)));
ok('menu: Invoicing, after Prices, on the new website only', STAFF_NAV.findIndex(([h]) => h === '/admin/invoicing') === STAFF_NAV.findIndex(([h]) => h === '/admin/prices') + 1
  && STAFF.NEW_STAFF_PAGES.includes('/admin/invoicing') && !fs.existsSync(new URL('../../src/app/admin/invoicing', import.meta.url)));
ok('menu: the first website\'s staff layout uses it, less the pages only the new website has',
  /MARKET_NAV = STAFF_NAV\.filter\(\(\[href\]\) => !NEW_STAFF_PAGES\.includes\(href\)\)/.test(read('src/app/admin/layout.tsx'))
  && STAFF.NEW_STAFF_PAGES.every((h) => STAFF_NAV.some(([x]) => x === h)) && !fs.existsSync(new URL('../../src/app/admin/money', import.meta.url)));
const staffRoutes = read('web/src/app/pages/admin/routes.ts');
for (const [href] of STAFF_NAV.slice(1)) {
  const path = href.slice('/admin/'.length);
  ok(`menu: the new website has /admin/${path}, a page of its own`, new RegExp(`path: '${path}', loadComponent`).test(staffRoutes), path);
}
ok('menu: no page waits on the current website any more', !/moving|StaffMovingPage/.test(staffRoutes) && !('moving' in STAFF_SHELL));
ok('menu: the red dot names how many checks are broken', STAFF_SHELL.broken(2) === '2 broken');

// ----- Money: the ledger's month (migration 71), in each balance's own direction, and the file for Xero -----
{
  const { MONEY_PAGE, ledgerBalance, monthShift } = STAFF;
  ok('money: months before and after, across a year', monthShift('2026-12', 1) === '2027-01' && monthShift('2027-01', -1) === '2026-12' && monthShift('2026-06', -18) === '2024-12');
  ok('money: what we hold and costs are debits, what we owe and our fees credits', ledgerBalance('asset', 12.5) === 12.5 && ledgerBalance('expense', -3) === -3
    && ledgerBalance('liability', -80.5) === 80.5 && ledgerBalance('income', -44.55) === 44.55);
  ok("money: the month's name, and Xero's two halves", MONEY_PAGE.month('2026-12') === 'December 2026' && MONEY_PAGE.half(1, 15, '2026-12') === '1 to 15 December'
    && MONEY_PAGE.half(16, 28, '2027-02') === '16 to 28 February');
  ok('money: the file, said with its lines', MONEY_PAGE.download('December 2026', 1) === 'Download December 2026 for Xero (1 line)' && MONEY_PAGE.download('December 2026', 9).endsWith('(9 lines)'));
  ok('money: a kind for every account kind', ['asset', 'liability', 'income', 'expense'].every((k) => typeof MONEY_PAGE.groups[k] === 'string'));
  const m71 = read('supabase/migrations/20261231000071_money_ledger.sql');
  ok("money: Xero's manual journal columns, and its two tax rates", m71.includes("'*Narration', '*Date', 'Description', '*AccountCode', '*TaxRate', '*Amount'")
    && m71.includes("'GST on Income'") && m71.includes("'BAS Excluded'") && /Xero imports up to 300/.test(MONEY_PAGE.split));
  const xeroDefaults = [...m71.matchAll(/\('(\d{4})', '[^']+', '\w+', (?:true|false), '(\d+)'/g)].map((x) => `${x[1]}=${x[2]}`);
  ok("money: GST and rounding are Xero's own accounts, as the page says", xeroDefaults.join() === '2200=820,6190=860' && /GST and rounding are Xero's own \(820 and 860\)/.test(MONEY_PAGE.codesNote), xeroDefaults);
  // matching with Stripe (migration 72): the GST on Stripe's fees is Xero's GST account too, and the payouts come from its bank feed
  const m72 = read('supabase/migrations/20261231000072_stripe_matching.sql');
  ok("money: the GST on our costs is Xero's 820 as well, and the page says payouts come from Xero's bank feed", /\('2210', 'GST on our costs', 'liability', false, '820'/.test(m72)
    && m72.includes("'GST on Expenses'") && /Stripe's payouts aren't in the file/.test(MONEY_PAGE.xeroTax) && /bank feed/.test(MONEY_PAGE.codesNote));
  ok('money: lines from Stripe, counted in words', MONEY_PAGE.stripeOpen(1) === '1 line from Stripe needs a person. Put each one right (on Stripe or here), then say how.'
    && MONEY_PAGE.stripeOpen(3).startsWith('3 lines from Stripe need a person.') && MONEY_PAGE.stripeWhen('5 minutes ago', 1) === 'Matched 5 minutes ago, 1 line from Stripe so far.'
    && MONEY_PAGE.stripeHealed(2) === "Its webhook missed 2 card payments last time: they're recorded now, from Stripe's own record.");
  ok('money: what an upload of the bank statement did, in words', MONEY_PAGE.bankRead({ read: 14, added: 14, recorded: 2, matched_now: 3, problems: 1 }) === 'Read 14 lines, 14 new: 2 top-ups recorded, 3 matched. 1 line needs a person.'
    && MONEY_PAGE.bankRead({ read: 1, added: 0, recorded: 1, matched_now: 0, problems: 0 }) === 'Read 1 line, 0 new: 1 top-up recorded, 0 matched. Nothing needs a person.'
    && MONEY_PAGE.bankRead({}) === 'Read 0 lines, 0 new: 0 top-ups recorded, 0 matched. Nothing needs a person.'
    && MONEY_PAGE.bankWhen('2 hours ago', 'CSVData.csv', 14) === 'Last uploaded 2 hours ago (CSVData.csv), 14 lines kept so far.');
  const m73 = read('supabase/migrations/20261231000073_bank_matching.sql');
  // ----- Prices: the catalogue (migration 74), a change planned with the notice the Terms promise -----
  const { PRICES_PAGE, priceDay } = STAFF;
  ok('prices: a day in words, the same everywhere', priceDay('2027-01-05') === '5 January 2027' && priceDay('2026-12-31T00:00:00') === '31 December 2026' && priceDay('soon') === 'soon');
  ok('prices: a planned change beside its price, and what changed before', PRICES_PAGE.next('$12', '2027-01-05') === '$12 from 5 January 2027'
    && PRICES_PAGE.changedLine({ words: '$8', starts_on: '2027-01-05', cancelled: true }) === '$8 from 5 January 2027: cancelled before it started'
    && PRICES_PAGE.changedLine({ words: '3% (at least $1)', starts_on: '2027-02-01', cancelled: false }) === '3% (at least $1) from 1 February 2027');
  ok('prices: who a rise is emailed to, counted', PRICES_PAGE.rise(1) === "It's a rise, so the 1 member will be emailed this now:" && PRICES_PAGE.rise(40) === "It's a rise, so all 40 members will be emailed this now:"
    && PRICES_PAGE.confirm(true, 40) === 'Plan it and email 40 members' && PRICES_PAGE.confirm(false, 40) === 'Plan it' && PRICES_PAGE.done(1) === 'Planned, and emailed to 1 member.' && PRICES_PAGE.done(0) === 'Planned.'
    && PRICES_PAGE.cancelled(2) === "Cancelled, and 2 members told it won't go ahead." && PRICES_PAGE.toldLine(3, '2026-12-20T01:02:03Z') === 'A rise: emailed to 3 members on 20 December 2026.');
  ok("prices: a price changed outside the catalogue, as Site health words it", PRICES_PAGE.checkBad(1) === "1 price in the settings isn't the one here, so members are charged a price they weren't told about:"
    && PRICES_PAGE.wrongLine({ name: 'Highlight', settings: '$12', catalogue: '$9' }) === 'Highlight: $12 in the settings, $9 here.'
    && PRICES_PAGE.wrongLine({ name: 'Top-up fee', settings: null, catalogue: '2.5% (at least $1)' }) === 'Top-up fee: nothing in the settings, 2.5% (at least $1) here.'
    && PRICES_PAGE.restored(0) === 'Nothing needed putting back.' && PRICES_PAGE.restored(2) === '2 prices put back.');
  const m74 = read('supabase/migrations/20261231000074_catalogue.sql'), terms = read('src/content/marketplace.ts');
  ok('prices: a rise waits 14 full days, as the Terms promise, and members may leave before it starts', /at least 14 days.{1,3}notice of a change that.{1,3}s not in your favour/.test(terms)
    && /notice_days int not null default 14/.test(m74) && /v_today \+ case when v_rise then p\.notice_days \+ 1 else 1 end/.test(m74)
    && m74.includes("If you don''t accept the change, you can close your account before then.") && /14 full days/.test(PRICES_PAGE.notice));
  ok("prices: a store's price is left to billing, as the Terms promise its own 30 days", /We tell you at least 30 days before the price of a store or a dealer package changes/.test(terms)
    && /\('store\.month', [^)]*, 30, false,/.test(m74) && /store's price changes with its billing/.test(PRICES_PAGE.notice));
  ok("money: the bank's lines are left out of the file for Xero, as the page says", m73.includes("and j.source <> 'bank'") && /bank feed/.test(MONEY_PAGE.codesNote));
}

// ----- the dashboard: admin_today()'s numbers (migration 58; "Stores to check" since migration 66), as the latest migration defines it -----
const todaySql = fs.readdirSync(new URL('../../supabase/migrations/', import.meta.url)).sort().map((f) => read(`supabase/migrations/${f}`))
  .filter((x) => x.includes('function public.admin_today')).at(-1);
const todayFn = todaySql.slice(todaySql.indexOf('function public.admin_today'), todaySql.indexOf('$$;', todaySql.indexOf('function public.admin_today')));
for (const [label, key, href] of TODAY_TILES) {
  ok(`today: "${label}" is one of admin_today()'s numbers`, todayFn.includes(`'${key}'`), key);
  ok(`today: "${label}" goes to a staff page`, STAFF_NAV.some(([h]) => h === href.split('?')[0]), href);
}
ok('today: sixteen tiles, the queue\'s first, and the latest sales', TODAY_TILES.length === 16 && TODAY_TILES[0][1] === 'queue' && TODAY_TILES[1][1] === 'queue_overdue'
  && TODAY_PAGE.columns.length === 5);
ok("today: the first website's dashboard leaves out the tiles for pages only the new website has",
  /MARKET_TILES = TODAY_TILES\.filter\(\(\[, , href\]\) => !NEW_STAFF_PAGES\.includes\(href\.split\("\?"\)\[0\]\)\)/.test(read('src/app/admin/page.tsx'))
  && !/\{TODAY_TILES\.map/.test(read('src/app/admin/page.tsx')) && TODAY_TILES.some(([, k, h]) => k === 'invoicing' && STAFF.NEW_STAFF_PAGES.includes(h)));
ok("today: buyers pay sellers directly, nothing of the price through us", /pay sellers directly/.test(TODAY_PAGE.note));

// ----- listings: the API's own statuses (AdminEndpoints.Listings.cs) -----
const listingsCs = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Listings.cs');
const apiStatuses = JSON.parse(listingsCs.match(/ListingStatuses = (\[[^\]]*\])/)[1]);
ok('listings: the statuses staff pick are the API\'s', JSON.stringify(LISTING_FILTERS.map(([k]) => k)) === JSON.stringify(apiStatuses), apiStatuses);
ok('listings: counts read right', LISTINGS_PAGE.reports(1) === '1 report' && LISTINGS_PAGE.reports(3) === '3 reports' && LISTINGS_PAGE.bids('$5', 1) === '$5 · 1 bid');
ok('a listing: its numbers read right', LISTING_PAGE.bids(1) === '(1 bid)' && LISTING_PAGE.views(1) === '1 view' && LISTING_PAGE.views(0) === '0 views');
ok('a listing: taking it down tells the seller why and its bidders that nothing sold', /seller is told why/.test(LISTING_PAGE.takeDownConfirm) && /nothing was sold/.test(LISTING_PAGE.takeDownConfirm));
ok("a listing: a refund goes back on the seller's balance", LISTING_PAGE.refundConfirm('$39.00') === '$39.00 goes back on their balance.');
ok('a listing: a number that isn\'t a listing says so', LISTING_PAGE.missing(7) === "There's no listing #7.");
ok("a listing: Buy Now that's gone from an auction, and why", LISTING_PAGE.buyNowGone('$1,500', true) === '$1,500, gone since bidding met the reserve' && LISTING_PAGE.buyNowGone('$90', false) === '$90, gone since the first bid');
ok('a listing: how it sold, in words', LISTING_PAGE.via.buy_now === 'Buy Now' && LISTING_PAGE.via.offer === 'an offer' && LISTING_PAGE.via.auction === 'the auction');
ok('correcting: only what the seller asked, never its category, state, prices or close', /category, state, prices and close stay/.test(CORRECT_WORDS.note));
const correctable = read('src/lib/adminActions.ts').match(/export const CORRECTABLE[^=]*= \{([\s\S]*?)\n\};/)[1];
for (const k of [...correctable.matchAll(/(\w+): \[/g)].map((m) => m[1])) ok(`correcting: "${k}" has a label`, typeof CORRECT_WORDS.labels[k] === 'string', k);

// ----- balances -----
ok('balances: a BSB as the bank prints it', bsbText('062000') === '062-000' && bsbText('062-000') === '062-000');
ok('balances: a movement on a listing says "listing"', BALANCES_PAGE.onListing(12) === 'listing 12');
ok('balances: the account to pay, its number only once it\'s asked for', BALANCES_PAGE.bsb('062-000') === 'BSB 062-000 · Acct ' && !('account' in BALANCES_PAGE));

// ----- sales that fell through -----
ok("fell through: the buyer is asked first, and we decide only what's left (migration 142)", /ask the buyer to confirm/.test(PROBLEMS_PAGE.lede) && /within 3 days/.test(PROBLEMS_PAGE.lede) && /both sides/.test(PROBLEMS_PAGE.twoDays));
ok("fell through: it never decides their rights against each other", /doesn't decide their rights/.test(PROBLEMS_PAGE.lede));
ok('fell through: relisted as a listing', PROBLEMS_PAGE.relisted(9) === ', relisted as listing 9' && PROBLEMS_PAGE.listing(9) === 'listing 9');
ok('fell through: a person without a mobile', PROBLEMS_PAGE.noMobile === 'no mobile');

// ----- questions: the seller answers; staff only hide -----
const everydayCs = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs');
ok('questions: staff never answer for a seller (no answer buttons, and the API has no such action)',
  !/answer \+|answer privately/i.test(text(QUESTIONS_PAGE)) && !everydayCs.includes('"answer-question"'));
ok('questions: the tabs are the API\'s statuses', QUESTIONS_PAGE.tabs.every(([k]) => ['open', 'answered', 'hidden', 'all'].includes(k)));
ok("questions: the first website refuses a staff answer in the marketplace", /QUESTIONS_PAGE\.sellerAnswers/.test(read('src/app/api/admin/[action]/route.ts')));

// ----- invoicing (migration 82): the page's buttons are the API's actions and admin_billing()'s steps -----
{
  const { INVOICING_ADMIN } = STAFF;
  const page = read('web/src/app/pages/admin/invoicing.ts');
  const m82 = read('supabase/migrations/20261231000082_monthly_invoicing.sql');
  ok('invoicing: every action the page sends, the API takes', ['billing', 'billing-retry', 'billing-store'].every((a) => page.includes(`action="${a}"`))
    && page.includes("'/api/admin/billing-payment'") && /case "billing" or "billing-payment" or "billing-retry" or "billing-store":/.test(everydayCs));
  const steps = [...page.matchAll(/do: '([a-z]+)'/g)].map((x) => x[1]);
  ok("invoicing: each step is one of admin_billing()'s, and says what happened", steps.length >= 6
    && steps.every((k) => m82.includes(`p_action = '${k}'`) || m82.includes(`p_action in ('approve', '${k}')`) || new RegExp(`'${k}'`).test(m82.slice(m82.indexOf('function public.admin_billing('))))
    && steps.every((k) => typeof INVOICING_ADMIN.done[k] === 'string'), steps.join());
  ok("invoicing: a limit is asked for in whole dollars, as the database checks", /dollars/.test(INVOICING_ADMIN.limitPlaceholder) && m82.includes("p_limit <> round(p_limit)"));
  ok('invoicing: the direct debit is tried again only on the business\'s word', /Only once the business has said to/.test(INVOICING_ADMIN.retryConfirm));
  ok('invoicing: each answer of the retry has its words', ['paid', 'processing', 'failed', 'error'].every((k) => INVOICING_ADMIN.debit[k]));
  ok('invoicing: the owing line', INVOICING_ADMIN.owingDue('$10', 'Wednesday 20 January 2027') === '$10 owing, due Wednesday 20 January 2027');
}

// ----- feedback -----
ok('feedback: decided within 7 days, never taken down for being negative', /7 days/.test(FEEDBACK_PAGE.decide));
ok('feedback: a listing, by its number', FEEDBACK_PAGE.listing(4) === 'listing 4');
ok("feedback: the rules say what the terms say (the item, not a vehicle)", /how the item matched its listing, the payment, the pick-up or shipping/.test(FEEDBACK_RULES[0])
  && read('src/content/marketplace.ts').includes('how the item matched its listing, the payment, the pick-up or shipping'), FEEDBACK_RULES[0]);

// ----- members: the marketplace's (authenticated by a top-up, a balance) -----
ok('members: no bidding deposit, BID reference or photo ID', !/deposit|photo ID|ID verified|in person/i.test(text(MEMBERS_PAGE)) && !/\bBID\b/.test(text(MEMBERS_PAGE)), text(MEMBERS_PAGE).match(/deposit|photo ID|ID verified|in person/i)?.[0]);
ok('members: authenticated by a top-up', MEMBERS_PAGE.columns.includes('Balance') && /^Authenticated /.test(MEMBERS_PAGE.authenticated('Mon 1 Dec')));
ok('members: a suspension stops bidding, buying, questions and listing', /bidding, buying, asking questions and listing/.test(MEMBERS_PAGE.suspendConfirm));
ok('members: the search is what the API searches (email, surname, mobile)', MEMBERS_PAGE.search === 'Email, surname or mobile');

// ----- stores, messages -----
ok('stores: a licence shown only once checked on the state\'s register', /public register/.test(STORES_ADMIN.lede) && /state's register/.test(STORES_ADMIN.licenceOkConfirm));
ok('stores: where to check one', STORES_ADMIN.notChecked('QLD').includes('QLD government'));
ok('stores: approved within two business days, the ABN checked on ABN Lookup, and they see why it was declined (migration 66)',
  /two business days/.test(STORES_ADMIN.approveLede) && /ABN Lookup/.test(STORES_ADMIN.approveLede) && /they see/.test(STORES_ADMIN.declineWhy)
  && STORES_ADMIN.toApprove(2) === 'Stores to approve (2)' && STORES_ADMIN.declinedWhy('No ABN') === 'Declined: No ABN');
// a business's software connection switched off by our team (migration 106): its owner sees why
ok('stores: one software connection switched off, saying why, the owner told', /its owner is told/.test(STORES_ADMIN.softwareLede) && /new secret/.test(STORES_ADMIN.softwareLede)
  && /owner sees/.test(STORES_ADMIN.softwareOffWhy) && STORES_ADMIN.softwareOff('LeadDesk') === 'Switch off LeadDesk'
  && STORES_ADMIN.software('LeadDesk', ['stock', 'leads'], '18 December 2026', null) === 'Software: LeadDesk, for its stock and leads, connected 18 December 2026, not used yet'
  && STORES_ADMIN.software('LeadDesk', ['leads'], '18 December 2026', '22 December 2026') === 'Software: LeadDesk, for its leads, connected 18 December 2026, last used 22 December 2026'
  && STORES_ADMIN.softwareStopped('LeadDesk', '22 December 2026', 'Too many calls') === 'Software: LeadDesk, switched off 22 December 2026. Why: Too many calls');
ok('messages: done', MESSAGES_PAGE.done === 'Done');

// ----- leads and partners: the marketplace's are lenders, brokers and insurers -----
const leadKinds = JSON.parse(everydayCs.match(/LeadKinds = (\[[^\]]*\])/)[1]);
ok('leads: the kinds are the API\'s', LEADS_PAGE.kinds.every(([k]) => leadKinds.includes(k)), leadKinds);
ok('leads: open, converted, lost or all, as the API groups them', LEADS_PAGE.statuses.every(([k]) => ['open', 'converted', 'lost', 'all'].includes(k)));
ok('leads: no mobile inspections in the marketplace', !/inspect/i.test(LEADS_PAGE.lede) && !LEADS_PAGE.kinds.some(([k]) => k === 'inspection'));
ok('leads: a spreadsheet, not a "CSV"', /spreadsheet/.test(LEADS_PAGE.spreadsheet) && LEAD_STATUSES.length === 8);
ok("partners: a new one is a lender, broker or insurer, or does inspections or repairs (migration 160)", MARKET_PARTNER_KINDS.map(([k]) => k).join() === 'finance,insurance,inspection,mechanic' && MARKET_PARTNER_KINDS.every(([k]) => PARTNER_KINDS.includes(k)));
ok('partners: every kind already saved has a label', PARTNER_KINDS.every((k) => typeof PARTNER_KIND_LABELS[k] === 'string'));
ok('partners: credit and insurance licences named', /Australian Credit Licence/.test(PARTNERS_PAGE.lede('$0')) && /AFS licence/.test(PARTNERS_PAGE.lede('$0')) && !/inspector/.test(PARTNERS_PAGE.lede('$0')));
ok('partners: counts read right', PARTNERS_PAGE.clicks(1, 1) === '1 click · 1 lead' && PARTNERS_PAGE.clicks(2, 0) === '2 clicks · 0 leads');

// ----- two-step sign-in -----
ok('two-step: three steps, the code, and what to do if the phone is lost', TWO_STEP_PAGE.steps.length === 3 && TWO_STEP_PAGE.code === '6-digit code' && /Lost your phone/.test(TWO_STEP_PAGE.note));
ok('two-step: needed every time you sign in to Admin', /every time you sign in/.test(TWO_STEP_PAGE.verify));

// ----- part 7: security, fees & settings, the newsletter, ads, creators -----
ok('security: one admin, or several, who haven\'t set up two-step', /1 hasn't set up/.test(SECURITY_PAGE.adminsNote(1)) && /3 haven't set up/.test(SECURITY_PAGE.adminsNote(3)) && !/set up two-step yet/.test(SECURITY_PAGE.adminsNote(0)));
ok('security: what an admin changed, from the log', SECURITY_PAGE.fields({ fields: ['reserve', 'title'] }) === 'Changed: reserve, title' && SECURITY_PAGE.fields(null) === '' && SECURITY_PAGE.fields({}) === '');
ok('staff times: Brisbane\'s, with the year', /^18 Dec 2026/.test(staffWhen('2026-12-18T03:40:00Z')) && staffWhen(null) === 'Never' && staffDay('2026-12-17T20:00:00Z') === '18 Dec 2026');
const fees = marketFees({ packages: { basic: [19, 39, 49], standard: [39, 69, 89], premium: [69, 109, 149] }, package_bands: [5000, 20000], extras: { subtitle: 5, highlight: 9, feature: 29 },
  parts: { packages: { basic: 0, standard: 0.81, premium: 3.24 }, extras: { subtitle: 0.45, highlight: 0.81, feature: 2.83 }, success_rate: 0.099, success_cap: 409 }, store_price: 71.5, store_setup: 359.7, free_relist_days: 90, private_limit: 3 },
  { minTopup: 10, feeRate: 0.025, feeMin: 1, withdrawalFee: 4.1 });
ok('settings: the listing fees by band, as the sell page has them', fees.bands.map((b) => b.prices.join('/')).join(' | ') === '$19/$39/$69 | $39/$69/$109 | $49/$89/$149', fees.bands);
ok('settings: parts, stores and the balance in words', SETTINGS_PAGE.partsLine(fees.rate, fees.cap) === 'Free to list. A success fee of 9.9% of the price when it sells (for a business, of the price and the shipping), at most $409, taken from the seller\'s balance.'
  && SETTINGS_PAGE.storeLine(fees.storeEx, fees.store, fees.setupEx, fees.setup) === '$65 + GST a month ($71.50), and $327 + GST ($359.70) once to set one up.'
  && /^Top-ups of \$10 or more, with a fee of 2\.5% \(at least \$1\)/.test(SETTINGS_PAGE.balanceLine(10, 0.025, 1)) && fees.privateLimit === 3 && fees.relistDays === 90);
ok('settings: the Terms\' notice before a price changes, so never changed from the page', /14 days/.test(SETTINGS_PAGE.changes) && /30 days/.test(SETTINGS_PAGE.changes) && /never from this page/.test(SETTINGS_PAGE.changes));
const terms = read('src/content/marketplace.ts');
ok('settings: the Terms say the same', /at least 14 days before a change takes effect/.test(terms) && /at least 30 days before the price of a store or a dealer package changes/.test(terms));
ok('settings: the other settings\' pages are on the staff menu', SETTINGS_PAGE.ownPages.every((h) => STAFF_NAV.some(([x]) => x === h)));
const sellPage = read('web/src/app/pages/sell/sell.ts');
ok('settings: the sell page works its fees out the same way', /marketFees\(/.test(sellPage) && read('src/app/admin/settings/MarketSettings.tsx').includes('marketFees('));
const marketingRow = MARKET_ALERT_ROWS.find(([k]) => k === 'marketing')?.[1];
ok('newsletter: names the alert members tick', marketingRow && NEWSLETTER_PAGE.lede(5).includes(`"${marketingRow}"`), marketingRow);
ok('newsletter: hours and members read right', NEWSLETTER_PAGE.hourLabel(0) === '12 am' && NEWSLETTER_PAGE.hourLabel(12) === '12 pm' && NEWSLETTER_PAGE.hourLabel(17) === '5 pm' && NEWSLETTER_PAGE.sendConfirm(1) === 'Send to 1 member now?');
ok('newsletter: the API previews it as it sends it', /DraftAsync/.test(read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.cs')) && /ListsAsync\(now\)/.test(read('api/src/Tyrebiter.Api/Services/Newsletter.cs')));
ok('ads: every check and the never-run list come from ads.ts', AD_CHECKS.length >= 5 && /^We never run: tobacco/.test(ADS_PAGE.form.never(NEVER_RUN)));
ok('ads: a banner\'s numbers', ADS_PAGE.stats(1000, 25) === '1,000 views · 25 clicks · 2.5%' && ADS_PAGE.stats(0, 0) === '0 views · 0 clicks' && ADS_PAGE.dates('1 Dec 2026', null) === '1 Dec 2026 onwards');
ok('creators: nothing earned in the marketplace yet, and the page says so', /hasn't been set yet/.test(CREATORS_PAGE.earnings) && !/premium|buyer/i.test(CREATORS_PAGE.lede));
ok('creators: how a member came to count', CREATORS_PAGE.joinedBy('1 Dec 2026', 'link', null) === 'Joined 1 Dec 2026 by their link' && CREATORS_PAGE.joinedBy('1 Dec 2026', 'staff', 'Used it on the app').endsWith('staff: Used it on the app'));
ok('creators: a link to one listing', CREATORS_PAGE.link.one === 'Link to one listing' && CREATORS_PAGE.link.paste('tyrebiter.com.au') === "Paste the listing's address, like tyrebiter.com.au/lot/1234");
ok('creators: the form never asks for a share of a premium', !Object.values(CREATORS_PAGE.form).some((v) => /share|premium/i.test(String(v))));
const creatorsPage = read('src/app/admin/creators/page.tsx');
ok('creators: the first website hides the money tools in the marketplace', /!market && <AdjustForm/.test(creatorsPage) && /market=\{market\}/.test(creatorsPage));

// ----- part 7, the information machine: Insights, SEO, Site health -----
for (const k of MARKET_KPIS) {
  const said = `${k.label} ${k.hint}`.replace(/vehicle checks/gi, '');
  ok(`insights: the marketplace's "${k.label}" never in the agent model's words`, !AGENT.test(said) && !/\blots?\b/i.test(said), said.match(AGENT)?.[0] ?? said.match(/\blots?\b/i)?.[0]);
}
ok('insights: the marketplace leaves out the agent model\'s premium, payments, transfers, collections and appraisals',
  !MARKET_KPIS.some((k) => ['premium', 'admin_fees', 'seller_fees', 'avg_pay_hours', 'default_rate', 'card_failures', 'avg_transfer_days', 'collections', 'claim_rate', 'appraisals'].includes(k.key))
  && !MARKET_KPIS.some((k) => k.group === 'After the sale' || k.group === 'Sellers'));
ok('insights: a key both models have is the same number', MARKET_KPIS.filter((k) => KPIS.some((a) => a.key === k.key)).every((k) => k.calc === KPIS.find((a) => a.key === k.key).calc));
const m61 = read('supabase/migrations/20261221000061_market_metrics.sql');
const m159 = read('supabase/migrations/20261231000159_paid_checks.sql'); // the money lines as they are now
const moneyNames = [...m159.slice(m159.indexOf('function public.market_daily_money'), m159.indexOf('$$;', m159.indexOf('function public.market_daily_money'))).matchAll(/select '(\w+)'/g)].map((x) => x[1]);
ok("insights: the marketplace's money lines are the database's (migrations 61 and 159)", JSON.stringify(moneyNames) === JSON.stringify(MARKET_MONEY), moneyNames);
ok('insights: each money line is a Money KPI, and revenue says what it adds up', MARKET_MONEY.every((m) => MARKET_KPIS.some((k) => k.key === m && k.group === 'Money' && k.fmt === 'money'))
  && /Listing fees and promotions, vehicle checks and reports, success fees, stores, and top-up and cash-out fees, ex GST, less refunds/.test(MARKET_KPIS.find((k) => k.key === 'revenue').hint));
ok('insights: only in the marketplace, and the totals are the server\'s alone', /if not public\.platform_mode\(\) then return v_rows; end if;/.test(m61)
  && /revoke execute on function public\.market_daily_money\(date\) from public, anon, authenticated;/.test(m61)
  && /revoke execute on function public\.compute_daily_metrics_core\(date, boolean\) from public, anon, authenticated;/.test(m61)
  && /revoke execute on function public\.compute_daily_metrics\(date, boolean\) from public, anon, authenticated;/.test(m61));
ok("insights: authenticated (a top-up), the marketplace's step to bid", /'id_verified'.*authenticated_at >= v_from/.test(m61) && MARKET_FUNNEL[2][1] === 'Authenticated' && FUNNEL[2][1] === 'Verified to bid');
ok('insights: the marketplace\'s funnel ends at a sale (buyers pay sellers directly)', MARKET_FUNNEL.at(-1)[0] === 'sales' && !MARKET_FUNNEL.some(([m]) => m === 'paid_in_full'));
ok('insights: every chart is a line the API serves', INSIGHTS_PAGE.charts.every(([m]) => INSIGHT_SERIES.includes(m)));
const tot = (sum, latest = {}) => ({ sum, latest });
const cur = tot({ visitors: 200, signups: 20, id_verified: 10, bidders: 6, sales: 3, gmv: 30000, revenue: 120, listing_fees: 100, balance_fees: 20, lots_closed: 4, bids_on_closed: 12,
  'sales|cat:boats': 1, 'lots_published|cat:boats': 2, 'gmv|cat:boats': 9000, 'lots_closed|cat:boats': 1, 'visitors|src:google': 120, 'signups|src:google': 9, 'sales|via:buy_now': 2, 'views|page:lot': 50,
  'visitors|region:QLD': 80, 'visitors|region:?': 5 }, { live_lots: 9, 'live_lots|cat:boats': 3 });
const prev = tot({ visitors: 100, revenue: 150, sales: 3, lots_closed: 6 });
const view = insightsView({ cur, prev, series: { gmv: { '2026-12-17': 1000 }, revenue: { '2026-12-18': 120 } }, from: '2026-12-16', to: '2026-12-18', market: true });
const tile = (key) => view.groups.flatMap((g) => g.kpis).find((k) => k.key === key);
ok('insights: the marketplace\'s tiles, against the period before', tile('visitors').delta.text === '100%' && tile('visitors').delta.good === 'good' && tile('revenue').delta.good === 'bad'
  && tile('listing_fees').value === '$100' && tile('id_verified').label === 'Authenticated' && !tile('premium'), JSON.stringify(tile('revenue')));
ok('insights: a share changes by points', tile('sell_through').delta.text === '25 pts' && tile('sell_through').delta.dir === 'up', JSON.stringify(tile('sell_through')));
ok('insights: a sparkline for every line the page has', tile('gmv').spark.join() === '0,1000,0' && tile('visitors').spark === null);
ok('insights: charts day by day, in the marketplace\'s words', view.charts[0].title === 'Sales value per day' && view.charts[0].points.length === 3 && view.charts[1].points[2].value === 120);
ok('insights: the funnel as a share of the step before', view.funnel.map((f) => f.sub ?? '').join() === ',10%,50%,60%,50%' && view.funnel.at(-1).label === 'Sold', view.funnel.map((f) => f.sub).join());
ok('insights: the breakdowns in words', view.sources[0].label !== 'google' && /9 joined/.test(view.sources[0].sub) && view.via[0].label === 'Buy Now' && view.pages[0].label === 'Listings'
  && view.states.length === 1 && view.states[0].label === 'Queensland', JSON.stringify([view.sources[0], view.via[0], view.pages[0], view.states]));
ok('insights: the categories are the marketplace\'s, in its order, only those with something', view.categories.length === 1 && view.categories[0].c === 'boats' && view.categories[0].live === 3
  && view.categories[0].st === '100%' && DISCOVER_ORDER.includes('boats'), JSON.stringify(view.categories));
const agentView = insightsView({ cur, prev, series: {}, from: '2026-12-16', to: '2026-12-18', market: false });
ok('insights: the agent model keeps its own words', agentView.charts[0].title === 'Vehicle sales per day' && agentView.funnel.at(-1).label === 'Paid in full' && agentView.groups.some((g) => g.name === 'After the sale'));
ok('insights: nothing yet says so', insightsView({ cur: tot({}), prev: tot({}), series: {}, from: '2026-12-18', to: '2026-12-18', market: true }).nothingYet === true && view.nothingYet === false);
ok('insights: a falling bad number is good news', kpiDelta(MARKET_KPIS.find((k) => k.key === 'zero_result_rate'), tot({ searches: 10, searches_zero: 1 }), tot({ searches: 10, searches_zero: 3 })).good === 'good');
ok('insights: days from the first to the last', dayList('2026-12-30', '2027-01-02').join() === '2026-12-30,2026-12-31,2027-01-01,2027-01-02');
ok('insights: the briefing\'s summary never sends anyone\'s details', /never anyone's details/.test(INSIGHTS_PAGE.briefing.note));

ok('charts: clean ticks from nothing up', chartTicks(0).join() === '0,1' && chartTicks(100).join() === '0,50,100' && chartTicks(7).at(-1) >= 7, chartTicks(7).join());
ok('charts: labels short', chartShort(12500, 'money') === '$12.5K' && chartShort(0.4, 'pct') === '40%' && chartShort(1500000, 'count') === '1.5M' && chartShort(950, 'count') === '950');
ok('charts: an hour on Brisbane\'s clock', chartHour('2026-12-18T15') === 'Fri 3 pm' && chartHour('2026-12-18T00') === 'Fri 12 am');
ok('charts: the numbers without hovering', trendCaption([{ day: 'a', value: 2 }, { day: 'b', value: 3 }], 'count') === '5 in total' && trendCaption([{ day: 'a', value: 0.5 }], 'pct') === 'Latest 50%');
const lay = trendLayout([{ day: '2026-12-16', value: 0 }, { day: '2026-12-17', value: 4 }, { day: '2026-12-18', value: 2 }], 600, 'count');
ok('charts: a column for each day with something, the dates under them', lay.bars.length === 2 && lay.axis.length === 3 && lay.axis[0].anchor === 'start' && lay.axis[2].anchor === 'end' && lay.at(lay.x(1)) === 1 && lay.at(0) === null);
ok('charts: a line, with its last point', trendLayout([{ day: '2026-12-17', value: 1 }, { day: '2026-12-18', value: 2 }], 600, 'count', 'line').line.startsWith('M') && trendLayout([], 600, 'count', 'line').line === null);
ok('charts: bars for a breakdown, a sliver for the smallest', barWidths([{ value: 100 }, { value: 0.1 }, { value: 50 }]).join() === '100,1.5,50' && barWidths([{ value: 0 }]).join() === '0');
ok('charts: a sparkline needs two points', sparkLayout([1]) === null && sparkLayout([1, 2, 3]).d.startsWith('M3,'));

const now = Date.parse('2026-12-18T03:30:00Z'); // 1:30 pm in Brisbane
ok("health: hours on Brisbane's clock, oldest first", brisbaneHour(now) === '2026-12-18T13' && hourPoints({ '2026-12-18T13': 4, '2026-12-16T15': 9 }, now).length === 48
  && hourPoints({ '2026-12-18T13': 4 }, now).at(-1).value === 4 && hourPoints({}, now)[0].day === '2026-12-16T14' && hourPoints({ '2026-12-16T13': 9 }, now).every((p) => p.value === 0));
const run = (minsAgo, ok_ = true, ms = 120) => ({ started_at: new Date(now - minsAgo * 60e3 + 1000).toISOString(), ok: ok_, ms });
const beat = clockBeat([run(1), run(2, false), run(3, true, null)], true, now);
ok('health: the clock, a minute at a time', beat.length === 60 && beat[59] === 'ok' && beat[58] === 'part' && beat[57] === 'ok' && beat[0] === 'miss' && clockBeat([], false, now).every((b) => b === 'none'), beat.slice(56).join());
ok('health: the areas in order, then any others, only those with checks', areaOrder(HEALTH_PAGE.areas, ['Setup', 'Payments', 'Other', 'Setup']).join() === 'Payments,Setup,Other');
// (what members do and what's coming up are the API's own: Early/EarlyLook.cs, EarlyChecks.cs)
const checked = ['src/lib/healthChecks.ts', 'api/src/Tyrebiter.Api/Early/EarlyLook.cs', 'api/src/Tyrebiter.Api/Early/EarlyChecks.cs'].map(read).join('\n');
ok('health: the areas are the checks\' own', HEALTH_PAGE.areas.every((a) => checked.includes(`"${a}"`)), HEALTH_PAGE.areas.filter((a) => !checked.includes(`"${a}"`)));
ok('health: Claude\'s answers are never HTML', mdBlocks('<script>alert(1)</script>')[0].lines[0][0].text === '<script>alert(1)</script>' && mdBlocks('<b>x</b>')[0].kind === 'p');
ok('health: only web links become links', mdInline('[a](https://x.au) [b](javascript:alert(1)) [c](http://y.au)').filter((p) => p.kind === 'a').map((p) => p.href).join() === 'https://x.au,http://y.au');
ok('health: and each is written as an address is', mdInline('[a](https://x.au/"a%20b"?q=1&r=100%25#c)')[0].href === 'https://x.au/%22a%20b%22?q=1&r=100%25#c');
const md = mdBlocks('# Heading\n\nOne **bold** and `code`.\nNext line\n\n- one\n- two\n\n1. first\n2) second\n\n```ts\nconst a = 1;\n```');
ok('health: paragraphs, lists and code', md.map((b) => b.kind).join() === 'p,p,ul,ol,pre' && md[0].lines[0][0].text === 'Heading' && md[1].lines.length === 2 && md[1].lines[0][1].kind === 'b'
  && md[1].lines[0][3].kind === 'code' && md[2].items.length === 2 && md[3].items[1][0].text === 'second' && md[4].text.trim() === 'const a = 1;', JSON.stringify(md));
ok('health: each host\'s own words', /Cloud Scheduler/.test(HEALTH_PAGE.beat.none.cloud) && /Vercel/.test(HEALTH_PAGE.beat.none.vercel) && /Secret Manager/.test(HEALTH_PAGE.chat.noKey.cloud)
  && /Vercel/.test(HEALTH_PAGE.chat.noKey.vercel) && /health_alert_email/.test(HEALTH_PAGE.alerts.monitor('cloud', 'x')) && /HEALTH_ALERT_EMAIL/.test(HEALTH_PAGE.alerts.monitor('vercel', 'x'))
  && /github-token/.test(HEALTH_PAGE.setup.steps('cloud').join()) && /GITHUB_TOKEN/.test(HEALTH_PAGE.setup.steps('vercel').join()));
const tf = ['variables', 'secrets', 'outputs'].map((f) => read(`infra/${f}.tf`)).join('\n');
ok('health and SEO: the Terraform they name is there', ['variable "github_repo"', 'variable "health_alert_email"', 'variable "search_console_site"', '"github-token"', '"anthropic-api-key"', 'output "api_service_account"'].every((x) => tf.includes(x))
  && /terraform output api_service_account/.test(SEO_PAGE.setup.steps.cloud.join()) && /search_console_site/.test(SEO_PAGE.setup.steps.cloud.join()));
ok('health: the new website uses the API\'s host, the first website Vercel\'s', /w\.beat\.none\[d\.host\]/.test(read('web/src/app/pages/admin/health.ts')) && /beat\.none\.vercel/.test(read('src/app/admin/health/page.tsx')));
ok('health: the error page\'s task for Claude Code', /phone app/.test(HEALTH_PAGE.send.task('app')) && /visitors' browsers/.test(HEALTH_PAGE.send.task('web')) && /Add a test/.test(HEALTH_PAGE.send.task('server')));
ok('health: counts read right', HEALTH_PAGE.times(1) === '1 time' && HEALTH_PAGE.times(1200) === '1,200 times' && HEALTH_PAGE.tab('Open', 3) === 'Open (3)' && HEALTH_PAGE.fix.files(1, 2, 0) === ' 1 file changed (+2 −0).');
ok('health: nothing goes live without a person pressing the button', /Nothing goes live until you press Put it live/.test(HEALTH_PAGE.fixesNote) && HEALTH_PAGE.fix.live === 'Put it live');
ok('SEO: what each button did, in words', SEO_PAGE.said.ping(0, 'IndexNow is switched off.') === 'IndexNow is switched off.' && SEO_PAGE.said.ping(1, null) === 'Sent 1 listing to Bing and the other IndexNow engines.'
  && SEO_PAGE.said.ping(0, null) === 'Nothing new to send: every change has gone.' && SEO_PAGE.said.audit(0, 12) === 'Checked 12 pages: nothing to fix.' && SEO_PAGE.said.audit(2, 1) === 'Checked 1 page: 2 things to fix.'
  && SEO_PAGE.said.google(0, "Search Console isn't connected.") === "Search Console isn't connected." && SEO_PAGE.said.google(3, null) === 'Got 3 lines of Google data.');
ok('SEO: a listing by its number, and both hosts\' setup', SEO_PAGE.listing(12) === 'Listing #12' && SEO_PAGE.setup.steps.vercel.length === 4 && SEO_PAGE.setup.steps.cloud.length === 3);
const seoFirst = read('src/app/admin/seo/page.tsx');
ok('SEO: the first website sends a marketplace listing to its staff page', /\/admin\/listings\/\$\{/.test(seoFirst) && /isMarketplace/.test(seoFirst));

// ----- both websites use them -----
const FIRST = ['src/app/admin/page.tsx', 'src/app/admin/listings/page.tsx', 'src/app/admin/listings/[id]/page.tsx', 'src/app/admin/listings/[id]/ListingCorrect.tsx', 'src/app/admin/balances/page.tsx',
  'src/app/admin/balances/BalanceForms.tsx', 'src/app/admin/sales-problems/page.tsx', 'src/app/admin/reports/page.tsx', 'src/app/admin/questions/page.tsx', 'src/app/admin/feedback/page.tsx',
  'src/app/admin/users/page.tsx', 'src/app/admin/stores/page.tsx', 'src/app/admin/messages/page.tsx', 'src/app/admin/leads/page.tsx', 'src/app/admin/leads/LeadRow.tsx', 'src/app/admin/partners/page.tsx',
  'src/app/admin/partners/PartnerEditor.tsx', 'src/app/security/two-step/TwoStep.tsx', 'src/app/admin/security/page.tsx', 'src/app/admin/settings/MarketSettings.tsx',
  'src/app/admin/newsletter/page.tsx', 'src/app/admin/newsletter/NewsletterSettings.tsx', 'src/app/admin/ads/page.tsx', 'src/app/admin/ads/SpotsForm.tsx', 'src/app/admin/ads/BannerForm.tsx',
  'src/app/admin/creators/page.tsx', 'src/app/admin/creators/CreatorForm.tsx', 'src/app/admin/creators/Tools.tsx', 'src/components/creators/CreatorLink.tsx',
  'src/app/admin/insights/page.tsx', 'src/app/admin/insights/BriefingSettings.tsx', 'src/app/admin/seo/page.tsx', 'src/app/admin/health/page.tsx', 'src/app/admin/health/errors/[id]/page.tsx',
  'src/components/admin/Health.tsx'];
for (const f of FIRST) ok(`the first website's ${f} uses the shared words`, read(f).includes('@/lib/staffWords'), f);
const NEW = ['today', 'listings', 'listing', 'listing-correct', 'balances', 'problems', 'reports', 'questions', 'feedback', 'members', 'stores', 'messages', 'leads', 'partners', 'shell',
  'security', 'settings', 'newsletter', 'ads', 'creators', 'insights', 'seo', 'health', 'health-error'];
for (const f of NEW) ok(`the new website's pages/admin/${f}.ts uses them`, read(`web/src/app/pages/admin/${f}.ts`).includes('@/lib/staffWords'), f);
ok("the new website's two-step page uses them", read('web/src/app/pages/security/two-step.ts').includes('@/lib/staffWords'));
for (const f of ['ad-banner-form', 'creator-form', 'health-parts']) ok(`the new website's shared/${f}.ts uses them`, read(`web/src/app/shared/${f}.ts`).includes('@/lib/staffWords'), f);
ok('both websites draw their charts from the same maths', read('web/src/app/shared/charts.ts').includes('@/lib/charts') && read('src/components/admin/Charts.tsx').includes('@/lib/charts'));
ok('both websites work Insights out the same way', read('web/src/app/pages/admin/insights.ts').includes('insightsView(') && read('src/app/admin/insights/page.tsx').includes('insightsView('));
ok("both websites show Claude's answers through the same Markdown", read('web/src/app/shared/health-parts.ts').includes('mdBlocks') && read('src/components/admin/Health.tsx').includes('mdBlocks'));
const PRIVATE = new RegExp(read('web/src/server.ts').match(/PRIVATE_PAGES = \/(.*)\/;/)[1]);
ok('the staff pages and two-step sign-in are never kept anywhere', ['/admin', '/admin/listings/10722', '/security/two-step'].every((p) => PRIVATE.test(p)) && !PRIVATE.test('/administer'));
ok('and robots.txt keeps search engines off them', read('src/lib/sitemap.ts').includes('"/admin"'));
ok('the first website\'s marketplace pages link a listing to its staff page, never the agent model\'s',
  !/\/admin\/lots\//.test(read('src/app/admin/sales-problems/page.tsx')) && !/\/admin\/lots\//.test(read('src/app/admin/feedback/page.tsx')));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
