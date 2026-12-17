// The staff pages (Admin), phase 2 part 6: the marketplace's menu and the everyday pages, in both websites' words
// (src/lib/staffWords.ts), held to the API's own lists and the database's, and never in the agent model's words.
import fs from 'fs';
import * as STAFF from '../../src/lib/staffWords.ts';
import { LEAD_STATUSES, PARTNER_KINDS } from '../../src/lib/adminActions.ts';
import { FEEDBACK_RULES } from '../../src/lib/feedback.ts';

const {
  STAFF_NAV, STAFF_SHELL, TWO_STEP_PAGE, TODAY_TILES, TODAY_PAGE, LISTING_FILTERS, LISTINGS_PAGE, LISTING_PAGE, CORRECT_WORDS, BALANCES_PAGE, bsbText,
  PROBLEMS_PAGE, REPORTS_PAGE, QUESTIONS_PAGE, FEEDBACK_PAGE, MEMBERS_PAGE, STORES_ADMIN, MESSAGES_PAGE, MARKET_PARTNER_KINDS, PARTNER_KIND_LABELS, LEADS_PAGE, PARTNERS_PAGE,
} = STAFF;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
// the agent model's words, never on the marketplace's staff pages: it can be anything, owners sell and buyers pay them
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;

// ----- the words, all of them -----
for (const [name, value] of Object.entries(STAFF)) {
  const t = text(value);
  ok(`${name}: never the agent model's words`, !AGENT.test(t), t.match(AGENT)?.[0]);
  ok(`${name}: a listing is a listing, never a lot`, !/\blots?\b/i.test(t), t.match(/\blots?\b/i)?.[0]);
}

// ----- the menu, on both websites -----
ok('menu: the marketplace\'s twenty pages, each under /admin', STAFF_NAV.length === 20 && STAFF_NAV.every(([h]) => h === '/admin' || h.startsWith('/admin/')));
ok('menu: Members keeps the first website\'s address', STAFF_NAV.some(([h, l]) => h === '/admin/users' && l === 'Members'));
ok('menu: the first website\'s staff layout uses it', /MARKET_NAV = STAFF_NAV/.test(read('src/app/admin/layout.tsx')));
const staffRoutes = read('web/src/app/pages/admin/routes.ts');
for (const [href] of STAFF_NAV.slice(1)) {
  const path = href.slice('/admin/'.length);
  ok(`menu: the new website has /admin/${path} (its page, or "moves next")`, staffRoutes.includes(`path: '${path}'`) || staffRoutes.includes(`'${path}'`), path);
}
ok('menu: the red dot names how many checks are broken', STAFF_SHELL.broken(2) === '2 broken');
ok('menu: a page still to move says where it is meanwhile', /current website/.test(STAFF_SHELL.moving('Insights')));

// ----- the dashboard: admin_today()'s numbers (migration 58) -----
const todaySql = read('supabase/migrations/20261218000058_staff_tools.sql');
const todayFn = todaySql.slice(todaySql.indexOf('function public.admin_today'), todaySql.indexOf('$$;', todaySql.indexOf('function public.admin_today')));
for (const [label, key, href] of TODAY_TILES) {
  ok(`today: "${label}" is one of admin_today()'s numbers`, todayFn.includes(`'${key}'`), key);
  ok(`today: "${label}" goes to a staff page`, STAFF_NAV.some(([h]) => h === href.split('?')[0]), href);
}
ok('today: twelve tiles, and the latest sales', TODAY_TILES.length === 12 && TODAY_PAGE.columns.length === 5);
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
ok('a listing: how it sold, in words', LISTING_PAGE.via.buy_now === 'Buy Now' && LISTING_PAGE.via.offer === 'an offer' && LISTING_PAGE.via.auction === 'the auction');
ok('correcting: only what the seller asked, never its category, state, prices or close', /category, state, prices and close stay/.test(CORRECT_WORDS.note));
const correctable = read('src/lib/adminActions.ts').match(/export const CORRECTABLE[^=]*= \{([\s\S]*?)\n\};/)[1];
for (const k of [...correctable.matchAll(/(\w+): \[/g)].map((m) => m[1])) ok(`correcting: "${k}" has a label`, typeof CORRECT_WORDS.labels[k] === 'string', k);

// ----- balances -----
ok('balances: a BSB as the bank prints it', bsbText('062000') === '062-000' && bsbText('062-000') === '062-000');
ok('balances: a movement on a listing says "listing"', BALANCES_PAGE.onListing(12) === 'listing 12');
ok('balances: the account to pay', BALANCES_PAGE.account('062-000', '12345678') === 'BSB 062-000 · Acct 12345678');

// ----- sales that fell through -----
ok('fell through: the buyer has 2 business days first', /2 business days/.test(PROBLEMS_PAGE.lede) && /2 business days/.test(PROBLEMS_PAGE.twoDays));
ok("fell through: it never decides their rights against each other", /doesn't decide their rights/.test(PROBLEMS_PAGE.lede));
ok('fell through: relisted as a listing', PROBLEMS_PAGE.relisted(9) === ', relisted as listing 9' && PROBLEMS_PAGE.listing(9) === 'listing 9');
ok('fell through: a person without a mobile', PROBLEMS_PAGE.person('Ann Lee', null) === 'Ann Lee (no mobile)');

// ----- questions: the seller answers; staff only hide -----
const everydayCs = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs');
ok('questions: staff never answer for a seller (no answer buttons, and the API has no such action)',
  !/answer \+|answer privately/i.test(text(QUESTIONS_PAGE)) && !everydayCs.includes('"answer-question"'));
ok('questions: the tabs are the API\'s statuses', QUESTIONS_PAGE.tabs.every(([k]) => ['open', 'answered', 'hidden', 'all'].includes(k)));
ok("questions: the first website refuses a staff answer in the marketplace", /QUESTIONS_PAGE\.sellerAnswers/.test(read('src/app/api/admin/[action]/route.ts')));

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
ok('messages: done', MESSAGES_PAGE.done === 'Done');

// ----- leads and partners: the marketplace's are lenders, brokers and insurers -----
const leadKinds = JSON.parse(everydayCs.match(/LeadKinds = (\[[^\]]*\])/)[1]);
ok('leads: the kinds are the API\'s', LEADS_PAGE.kinds.every(([k]) => leadKinds.includes(k)), leadKinds);
ok('leads: open, converted, lost or all, as the API groups them', LEADS_PAGE.statuses.every(([k]) => ['open', 'converted', 'lost', 'all'].includes(k)));
ok('leads: no mobile inspections in the marketplace', !/inspect/i.test(LEADS_PAGE.lede) && !LEADS_PAGE.kinds.some(([k]) => k === 'inspection'));
ok('leads: a spreadsheet, not a "CSV"', /spreadsheet/.test(LEADS_PAGE.spreadsheet) && LEAD_STATUSES.length === 8);
ok("partners: a new one is a lender, broker or insurer", MARKET_PARTNER_KINDS.map(([k]) => k).join() === 'finance,insurance' && MARKET_PARTNER_KINDS.every(([k]) => PARTNER_KINDS.includes(k)));
ok('partners: every kind already saved has a label', PARTNER_KINDS.every((k) => typeof PARTNER_KIND_LABELS[k] === 'string'));
ok('partners: credit and insurance licences named', /Australian Credit Licence/.test(PARTNERS_PAGE.lede('$0')) && /AFS licence/.test(PARTNERS_PAGE.lede('$0')) && !/inspector/.test(PARTNERS_PAGE.lede('$0')));
ok('partners: counts read right', PARTNERS_PAGE.clicks(1, 1) === '1 click · 1 lead' && PARTNERS_PAGE.clicks(2, 0) === '2 clicks · 0 leads');

// ----- two-step sign-in -----
ok('two-step: three steps, the code, and what to do if the phone is lost', TWO_STEP_PAGE.steps.length === 3 && TWO_STEP_PAGE.code === '6-digit code' && /Lost your phone/.test(TWO_STEP_PAGE.note));
ok('two-step: needed every time you sign in to Admin', /every time you sign in/.test(TWO_STEP_PAGE.verify));

// ----- both websites use them -----
const FIRST = ['src/app/admin/page.tsx', 'src/app/admin/listings/page.tsx', 'src/app/admin/listings/[id]/page.tsx', 'src/app/admin/listings/[id]/ListingCorrect.tsx', 'src/app/admin/balances/page.tsx',
  'src/app/admin/balances/BalanceForms.tsx', 'src/app/admin/sales-problems/page.tsx', 'src/app/admin/reports/page.tsx', 'src/app/admin/questions/page.tsx', 'src/app/admin/feedback/page.tsx',
  'src/app/admin/users/page.tsx', 'src/app/admin/stores/page.tsx', 'src/app/admin/messages/page.tsx', 'src/app/admin/leads/page.tsx', 'src/app/admin/leads/LeadRow.tsx', 'src/app/admin/partners/page.tsx',
  'src/app/admin/partners/PartnerEditor.tsx', 'src/app/security/two-step/TwoStep.tsx'];
for (const f of FIRST) ok(`the first website's ${f} uses the shared words`, read(f).includes('@/lib/staffWords'), f);
const NEW = ['today', 'listings', 'listing', 'listing-correct', 'balances', 'problems', 'reports', 'questions', 'feedback', 'members', 'stores', 'messages', 'leads', 'partners', 'shell', 'routes'];
for (const f of NEW) ok(`the new website's pages/admin/${f}.ts uses them`, read(`web/src/app/pages/admin/${f}.ts`).includes('@/lib/staffWords'), f);
ok("the new website's two-step page uses them", read('web/src/app/pages/security/two-step.ts').includes('@/lib/staffWords'));
const PRIVATE = new RegExp(read('web/src/server.ts').match(/PRIVATE_PAGES = \/(.*)\/;/)[1]);
ok('the staff pages and two-step sign-in are never kept anywhere', ['/admin', '/admin/listings/10722', '/security/two-step'].every((p) => PRIVATE.test(p)) && !PRIVATE.test('/administer'));
ok('and robots.txt keeps search engines off them', read('src/lib/sitemap.ts').includes('"/admin"'));
ok('the first website\'s marketplace pages link a listing to its staff page, never the agent model\'s',
  !/\/admin\/lots\//.test(read('src/app/admin/sales-problems/page.tsx')) && !/\/admin\/lots\//.test(read('src/app/admin/feedback/page.tsx')));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
