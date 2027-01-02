// The last public pages (phase 2, part 5): contact, deleting an account, the security policy, the alerts link, finance
// and insurance, compare, the make and model pages and advertising, in the marketplace's words (src/lib/pageWords.ts,
// compare.ts, compareRows.ts, ads.ts, partners.ts), both websites', and the make pages in the marketplace's sitemap.
import fs from 'fs';
import { ACCESS_PAGE, ALERTS_PAGE, COMPARE_PAGE, CONTACT_PAGE, DELETE_PAGE, FINANCE_PAGE, INSURANCE_PAGE, MAKE_PAGE, MAKES_PAGE, SECURITY_PAGE } from '../../src/lib/pageWords.ts';
import { financeLink, financeStartPrice, insuranceFeature, insuranceFor, insuranceLink, listingFor, partnerAbout, partnerFees, partnerFits, partnerRange } from '../../src/lib/pageWords.ts';
import { COMPARE_KEY, COMPARE_MAX, COMPARE_WORDS, cleanPicks, compareHref, compareIds } from '../../src/lib/compare.ts';
import { comparePrice, compareStatus, marketCompareRows } from '../../src/lib/compareRows.ts';
import { AD_ASK, AD_SPOT_KEYS, AD_SPOT_MAPS, ADVERTISE_PAGE } from '../../src/lib/ads.ts';
import { KIND_NOUN, LEAD_WORDS, consentText } from '../../src/lib/partners.ts';
import { FINANCE_BOX } from '../../src/lib/finance.ts';
import { makeFromSlug, makeIndexable, makePath, makeSitemapPaths, marketMakeGroups, modelFromSlug } from '../../src/lib/makes.ts';
import { MARKET_PAGES, ROBOTS_DISALLOW, marketSitemap, newSitemap } from '../../src/lib/sitemap.ts';
import { MARKET_HELP } from '../../src/content/marketplace.ts';
import { ALSO } from '../../scripts/ship.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
// the agent model's words, never in the marketplace's pages: it can be anything (never "vehicle" or "truck"), owners sell
// and buyers pay them (no premium, all-in, hammer, deposit, depot or consultant)
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|collected|auction estimate/i;

// ----- contact -----
ok('contact: the scam check says what the marketplace does (buyers pay the seller, into the account on the purchase page)',
  /purchase page/.test(CONTACT_PAGE.scam) && !/never ask you to pay a seller/i.test(CONTACT_PAGE.scam), CONTACT_PAGE.scam);
ok('contact: what people write about, without collecting from a depot', !CONTACT_PAGE.topics.includes('Collection') && CONTACT_PAGE.topics.includes('Your balance'), CONTACT_PAGE.topics);
ok('contact: with a phone, and without one', CONTACT_PAGE.lede('1300 897 324').startsWith('Call 1300 897 324 (') && !/Call/.test(CONTACT_PAGE.lede('')), CONTACT_PAGE.lede(''));

// ----- deleting an account: what the database stops (migration 60) -----
ok("delete: the marketplace's own list: the balance, a cash-out, a store, a sale the seller hasn't confirmed",
  /balance/.test(DELETE_PAGE.wait) && /cash-out/.test(DELETE_PAGE.wait) && /store/.test(DELETE_PAGE.wait) && /confirmed the buyer’s payment/.test(DELETE_PAGE.wait), DELETE_PAGE.wait);
ok('delete: what goes and what stays', /favourite sellers/.test(DELETE_PAGE.keep) && /bank account your buyers paid you into/.test(DELETE_PAGE.keep) && /Feedback/.test(DELETE_PAGE.keep), DELETE_PAGE.keep);
ok("delete: none of the agent model's (a bidding deposit, a saved card, a vehicle for sale)", !AGENT.test(text(DELETE_PAGE)) && !/saved card/.test(text(DELETE_PAGE)), text(DELETE_PAGE).match(AGENT)?.[0]);
ok('delete: the app and the website, in their own words', DELETE_PAGE.app[1].includes('My Tyrebiter') && DELETE_PAGE.web[2].includes('Your details') && DELETE_PAGE.web[1] === 'log in');
ok("delete: can't log in, with or without a phone", DELETE_PAGE.cantSignIn('help@x.au', '1300').includes('or call 1300,') && !DELETE_PAGE.cantSignIn('help@x.au', '').includes('call'));

// ----- the security policy -----
const sec = SECURITY_PAGE.sections('security@tyrebiter.com.au');
ok('security: the email, as a link', sec[0][1][0].includes('href="mailto:security@tyrebiter.com.au"'));
ok("security: in the marketplace's words (members pay sellers: only a different account is a scam)", !AGENT.test(text(sec)) && /purchase page/.test(sec[3][1][0]), text(sec).match(AGENT)?.[0]);

// ----- the alerts link -----
ok('alerts link: who it is for, and an invalid link sends them to log in', ALERTS_PAGE.forEmail('a@b.au').startsWith('For a@b.au.') && /Log in/.test(ALERTS_PAGE.invalid));

// ----- finance, insurance and the lead form -----
ok("finance and insurance: no agent words (it can be anything, and there's no buyer's premium)", !/\btrucks?\b|premium|all-in|collect/i.test(text(FINANCE_PAGE) + text(INSURANCE_PAGE)), (text(FINANCE_PAGE) + text(INSURANCE_PAGE)).match(/\btrucks?\b|premium|all-in|collect/i)?.[0]);
ok('finance: a listing, with no buyer fees', FINANCE_PAGE.listing(10716, true) === '(Listing #10716). The price shown is its Buy Now price. You pay the seller directly: there are no buyer fees.');
ok('insurance: a model a car buyer knows', INSURANCE_PAGE.modelHint === 'e.g. HiLux' && INSURANCE_PAGE.types.length === 4);
// the lenders' and insurers' lines, both websites' and (exported, app.json) both apps'
const loanPartner = { licence: 'ACL 123456', blurb: 'Car and boat loans', min_amount: 5000, max_amount: 100000, min_term_months: 12, max_term_months: 60, establishment_fee: 350, monthly_fee: 10 };
ok('finance: a lender\'s line, range and fees', partnerAbout(loanPartner) === 'ACL 123456 · Car and boat loans' && partnerAbout({ licence: null, blurb: '' }) === ''
  && partnerRange(loanPartner) === '$5,000 to $100,000, 12 to 60 months' && partnerRange({}) === 'any to any, 12 to 84 months'
  && partnerFees(loanPartner) === '$350 upfront, $10/month' && partnerFees({ establishment_fee: 0, monthly_fee: null }) === 'None listed', partnerFees(loanPartner));
ok('finance: a loan inside a lender\'s amounts and terms', partnerFits(loanPartner, 25000, 60) && !partnerFits(loanPartner, 2000, 60) && !partnerFits(loanPartner, 25000, 84) && partnerFits({}, 1, 1));
ok('finance: where it starts', financeStartPrice(null, null) === 25000 && financeStartPrice(null, '500') === 1000 && financeStartPrice(null, '9000000') === 2000000 && financeStartPrice(null, 'x') === 25000
  && financeStartPrice({ method: 'classified', asking_price: 18500, start_price: 18000 }, '5') === 18500 && financeStartPrice({ buy_now_price: 9000, current_bid: 4000 }, null) === 9000
  && financeStartPrice({ buy_now_price: null, current_bid: 4000.4, start_price: 5000 }, null) === 5000);
ok('finance and insurance: the links through /go', financeLink('sample-lender-a', 25000, 60, null) === '/go/sample-lender-a?src=finance&amount=25000&term=60'
  && financeLink('l', 9000, 36, { id: 7, make: 'Toyota', model: 'HiLux SR5', year: 2018 }) === '/go/l?src=finance&amount=9000&term=36&lot=7&make=Toyota&model=HiLux+SR5&year=2018'
  && insuranceLink('i', { make: 'Ford', model: '', year: '2016', postcode: '4006' }, { id: 9 }) === '/go/i?src=insurance&make=Ford&model=&year=2016&postcode=4006&lot=9');
ok('insurance: a feature as the insurer publishes it', insuranceFeature(700, 'excess_from') === '$700' && insuranceFeature(true, 'hire_car') === 'Yes' && insuranceFeature(false, 'roadside') === 'No'
  && insuranceFeature('', 'x') === 'Not stated' && insuranceFeature(undefined, 'x') === 'Not stated' && insuranceFeature('Agreed', 'agreed_value') === 'Agreed' && insuranceFeature(700, 'hire_car') === '700');
ok('finance and insurance: what it\'s about', listingFor({ id: 7, title: 'A boat' }) === 'A boat (Listing #7)' && insuranceFor(null, '2016', 'Ford', '') === '2016 Ford' && insuranceFor(null, '', '', '') === null
  && insuranceFor({ id: 7, title: 'A boat' }, '2016', 'Ford', 'Ranger') === 'A boat (Listing #7)');
const lender = { name: 'Lend Co', licence: 'ACL 1', commission_note: 'We may receive $150', kind: 'finance' };
ok('consent: finance for anything, about the item they are looking at', KIND_NOUN.finance === 'finance' && consentText(lender, true).includes(", the item I'm looking at, the loan amount")
  && consentText(lender, true).includes('about finance. We may receive $150.') && !/vehicle|car finance/.test(consentText(lender, true)), consentText(lender, true));
ok('lead form: its words, per kind', LEAD_WORDS.title('finance', 'Lend Co') === 'Talk to Lend Co.' && LEAD_WORDS.title('insurance', 'Cover Co') === 'Get a quote from Cover Co.'
  && LEAD_WORDS.sent('Lend Co', 'finance') === 'Lend Co will be in touch.' && LEAD_WORDS.postcode('insurance', true) === 'Postcode' && LEAD_WORDS.postcode('finance', false) === 'Postcode (optional)');

// ----- compare -----
ok('compare: the browser keeps four at most, each once, whole numbers only', cleanPicks([{ id: 1, title: 'A' }, { id: 1, title: 'A' }, { id: 2.5 }, { id: '3' }, { id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }]).map((p) => p.id).join() === '1,4,5,6'
  && cleanPicks('x').length === 0 && COMPARE_KEY === 'tb-compare' && COMPARE_MAX === 4);
ok('compare: the address', compareIds('3,1,3,x,-2,4.5,9,10,11') .join() === '3,1,9,10' && compareHref([1, 2]) === '/compare?ids=1,2' && compareIds(null).length === 0);
ok('compare: the tray and the tick', COMPARE_WORDS.tray(1) === 'to compare: pick one more' && COMPARE_WORDS.tray(2) === 'to compare' && COMPARE_WORDS.tickLabel('Ute') === 'Compare Ute');
const when = (iso) => `at ${iso.slice(0, 10)}`;
const L = [
  { id: 1, status: 'live', current_bid: 15000, start_price: 10000, buy_now_price: 22000, bid_count: 4, has_reserve: true, reserve_met: true, ends_at: '2026-12-21T09:00:00Z', year: 2018, category: 'cars', kind: 'ute',
    odometer: 120000, transmission: 'Automatic', fuel: 'Diesel', seller_type: 'private', suburb: 'Penrith', state: 'NSW', pickup: 'allowed', pay_methods: ['bank', 'cash'] },
  { id: 2, status: 'live', current_bid: 0, start_price: 9500, bid_count: 0, has_reserve: false, ends_at: '2026-12-22T09:00:00Z', year: 2016, category: 'cars', kind: 'ute', hours: 1200, seller_type: 'business', suburb: 'Ipswich', state: 'QLD', pickup: 'must', pay_methods: ['bank'] },
  { id: 3, status: 'sold', current_bid: 30000, sold_price: 30000, bid_count: 9, has_reserve: true, reserve_met: true, category: 'boats', state: 'WA', pickup: 'none', shipping: [{ label: 'Perth metro', cost: 250 }], pay_methods: ['other'], pay_note: 'Bank cheque' },
];
const rows = marketCompareRows(L, when);
const row = (label) => rows.find((r) => r.label === label)?.cells;
ok('compare rows: what each costs now: the current bid, the starting price, or what it sold for', row('Price').join('|') === '$15,000 (current bid)|$9,500 (starting price)|$30,000 (sold)', row('Price'));
ok('compare rows: Buy Now only where it can still be used, and no buyer fees', row('Buy Now').join('|') === '$22,000|No|No' && row('Buyer fees').every((x) => x === 'None'));
ok('compare rows: how it is selling, in the reader\'s time', row('Status').join('|') === 'Closes at 2026-12-21|Closes at 2026-12-22|Sold' && compareStatus({ status: 'referred' }, when) === 'Waiting on the seller');
ok('compare rows: the reserve, the bids and the facts', row('Reserve').join('|') === 'Reserve met|No reserve|Reserve met' && row('Bids').join('|') === '4|0|9'
  && row('Odometer')[0] === '120,000 km' && row('Odometer')[1] === '1,200 hrs' && row('Odometer')[2] === null && row('Type')[2] === 'Boats & marine', [row('Odometer'), row('Type')]);
ok('compare rows: how it gets to the buyer and how they pay, as each listing says', row('Pick-up and shipping')[0] === 'Pick-up from Penrith, NSW' && row('Pick-up and shipping')[2] === 'Perth metro: $250'
  && row('Payment').join('|') === 'Bank transfer, Cash on pick-up|Bank transfer|Bank cheque', [row('Pick-up and shipping'), row('Payment')]);
ok("compare rows: a row nobody's listing has is left out, and nothing the marketplace doesn't do", !rows.some((r) => ['Engine', 'Drive'].includes(r.label)) && !AGENT.test(text(rows)), rows.map((r) => r.label));
ok('compare rows: the price on its own', comparePrice({ status: 'live', bid_count: 0, current_bid: 0, start_price: 0 }) === '$0 (starting price)');
ok('compare: the page in the marketplace\'s words', !AGENT.test(text(COMPARE_PAGE)) && /no buyer fees/.test(COMPARE_PAGE.note), COMPARE_PAGE.note);

// ----- the make and model pages -----
ok('makes: for sale, never by auction or the hammer', !/auction|hammer|premium|appraisal|PPSR/i.test(text(MAKE_PAGE) + text(MAKES_PAGE)), (text(MAKE_PAGE) + text(MAKES_PAGE)).match(/auction|hammer|premium|appraisal|PPSR/i)?.[0]);
ok('makes: what is for sale now, and 48+ past a page', MAKE_PAGE.lede('Toyota HiLux', 3) === '3 Toyota HiLux for sale on Tyrebiter across Australia right now.' && MAKE_PAGE.lede('Toyota', 49).startsWith('48+ Toyota')
  && MAKE_PAGE.lede('Ford Ranger', 0).startsWith('No Ford Ranger is for sale'));
ok('makes: recent sales, the prices buyers paid the sellers', MAKE_PAGE.range('Toyota HiLux', '$30,000', '$45,000', '$38,000', 7).includes('the middle half sold for between $30,000 and $45,000 (median $38,000), from 7 sales')
  && MAKE_PAGE.range('a', 'b', 'c', 'd', 3).includes('The prices buyers paid the sellers'));
ok('makes: the title and description', MAKE_PAGE.title('Toyota HiLux') === 'Toyota HiLux for sale' && MAKE_PAGE.description('Toyota HiLux', 0, null).includes('None for sale right now. Buy from owners and stores, with no buyer fees.'));

// ----- advertising -----
ok("advertise: the \"Ad space\" card speaks the marketplace (listing pages, never truck pages)", AD_ASK.points[0] === 'The home page, search and listing pages' && !/\btrucks? pages\b|tyres/i.test(text(AD_ASK)), text(AD_ASK));
ok('advertise: a map of every spot, each with its spot marked', AD_SPOT_KEYS.every((s) => AD_SPOT_MAPS[s]?.some((b) => b[4] === 'ad')) && AD_SPOT_MAPS.lot.some((b) => b[4] === 'bid'));
ok('advertise: the page, booked direct with us (with a native ad\'s needs: migration 120, and a video\'s: migration 146)', ADVERTISE_PAGE.need.length === 7 && ADVERTISE_PAGE.need[1][0] === 'For a native ad:' && ADVERTISE_PAGE.need[2][0] === 'For a video:' && ADVERTISE_PAGE.steps.length === 4 && ADVERTISE_PAGE.email('ads@x.au') === 'Email ads@x.au' && /no ad networks/i.test(ADVERTISE_PAGE.lede));

// ----- a listing's finance box -----
const est = { amount: 25000, months: 60, rate: 6.99, basis: 'a $30,000 secured loan over 5 years' };
ok('finance box: the estimate always with its comparison rate example and the warning', FINANCE_BOX.note(est, true).startsWith('*Estimate only, not an offer of credit. $25,000 (the Buy Now price) over 5 years at 6.99% p.a.')
  && FINANCE_BOX.note(est, false).includes('(the current price)') && FINANCE_BOX.note(est, true).includes('WARNING: This comparison rate is true only for the examples given')
  && FINANCE_BOX.note(est, false, true).includes('(the asking price)'));

// ----- the make pages: their addresses, the hub and the sitemap -----
ok('makes: a page\'s make and model from its address', makeFromSlug('toyota') === 'Toyota' && modelFromSlug('Toyota', 'hilux') === 'HiLux' && makeFromSlug('nobody') === null && modelFromSlug('Toyota', 'x') === null
  && makePath('Toyota', 'HiLux') === '/makes/toyota/hilux' && makePath('Mercedes-Benz') === '/makes/mercedes-benz');
const groups = marketMakeGroups();
ok("makes: the hub's categories are the marketplace's, utes and vans counted as cars", groups.every((g) => !['utes', 'vans', 'machinery'].includes(g.key)) && groups.find((g) => g.key === 'cars')?.makes.includes('Isuzu')
  && groups.some((g) => g.key === 'boats') && !groups.some((g) => g.key === 'car-parts'), groups.map((g) => `${g.key}:${g.makes.length}`));
const day = 86400000, now = Date.UTC(2026, 11, 20);
const sold3 = [1, 2, 3].map(() => ({ status: 'sold', sold_price: 30000, ends_at: new Date(now - 30 * day).toISOString() }));
ok('makes: for search engines while something is for sale, or 3 sold lately', makeIndexable(1, [], now) && makeIndexable(0, sold3, now) && !makeIndexable(0, sold3.slice(0, 2), now)
  && !makeIndexable(0, sold3.map((x) => ({ ...x, ends_at: new Date(now - 600 * day).toISOString() })), now));
const smRows = [{ status: 'live', make: 'toyota', model: 'hilux' }, { status: 'sold', make: 'Ford', model: 'Ranger', sold_price: 30000 }, { status: 'sold', make: 'Ford', model: 'Ranger', sold_price: 31000 },
  { status: 'sold', make: 'Ford', model: 'Ranger', sold_price: 0 }, { status: 'passed', make: 'Mazda', model: 'BT-50' }, { status: 'live', make: 'Made Up Motors', model: 'X' }];
ok('makes: the sitemap lists a make and model while something is open, or 3 priced sales', makeSitemapPaths(smRows).join() === '/makes/toyota,/makes/toyota/hilux'
  && makeSitemapPaths([...smRows, { status: 'sold', make: 'Ford', model: 'Ranger', sold_price: 29000 }]).join() === '/makes/ford,/makes/ford/ranger,/makes/toyota,/makes/toyota/hilux', makeSitemapPaths(smRows));
const sm = marketSitemap({ listings: [{ id: 9, updated_at: '2026-12-01T00:00:00Z', status: 'live', category: 'cars', state: 'NSW', cover_path: null, make: 'Toyota', model: 'HiLux', sold_price: null }], stores: [] }, 'https://t.au', (p) => p);
ok("sitemap: the marketplace's make pages, and the hub", sm.some((e) => e.url === 'https://t.au/makes/toyota/hilux') && MARKET_PAGES.includes('/makes') && ROBOTS_DISALLOW.includes('/c/'));

// ----- both websites use the shared words; the new website's pages never write to the database themselves -----
const NEW = ['web/src/app/pages/contact.ts', 'web/src/app/pages/accessibility.ts', 'web/src/app/pages/delete-account.ts', 'web/src/app/pages/security-policy.ts', 'web/src/app/pages/advertise.ts', 'web/src/app/pages/finance.ts',
  'web/src/app/pages/insurance.ts', 'web/src/app/pages/compare.ts', 'web/src/app/pages/makes.ts', 'web/src/app/pages/member/alerts-link.ts', 'web/src/app/shared/lead-form.ts',
  'web/src/app/shared/ad-slot.ts', 'web/src/app/shared/feed-ad.ts', 'web/src/app/shared/large-ad.ts', 'web/src/app/shared/compare.ts'];
for (const p of NEW) ok(`new website: ${p} never asks with a pop-up or writes to the database itself`, !/\bconfirm\(|\balert\(|supabase/i.test(read(p)));
ok('new website: its words are the shared ones', read('web/src/app/pages/contact.ts').includes('CONTACT_PAGE') && read('web/src/app/pages/delete-account.ts').includes('DELETE_PAGE')
  && read('web/src/app/pages/security-policy.ts').includes('SECURITY_PAGE') && read('web/src/app/pages/advertise.ts').includes('ADVERTISE_PAGE') && read('web/src/app/pages/finance.ts').includes('FINANCE_PAGE')
  && read('web/src/app/pages/insurance.ts').includes('INSURANCE_PAGE') && read('web/src/app/pages/compare.ts').includes('marketCompareRows') && read('web/src/app/pages/makes.ts').includes('MAKE_PAGE')
  && read('web/src/app/shared/lead-form.ts').includes('LEAD_WORDS') && read('web/src/app/shared/ad-slot.ts').includes('AD_ASK') && read('web/src/app/pages/lot.ts').includes('FINANCE_BOX'));
ok('first website: the same words in the marketplace', read('src/app/contact/page.tsx').includes('CONTACT_PAGE') && read('src/app/delete-account/page.tsx').includes('DELETE_PAGE')
  && read('src/app/security-policy/page.tsx').includes('SECURITY_PAGE') && read('src/app/advertise/page.tsx').includes('ADVERTISE_PAGE') && read('src/app/finance/page.tsx').includes('FINANCE_PAGE')
  && read('src/app/insurance/page.tsx').includes('INSURANCE_PAGE') && read('src/app/compare/page.tsx').includes('marketCompareRows') && read('src/app/makes/MakePage.tsx').includes('MAKE_PAGE')
  && read('src/app/makes/page.tsx').includes('MAKES_PAGE') && read('src/components/Partners.tsx').includes('LEAD_WORDS') && read('src/components/ads/AdSlot.tsx').includes('AD_ASK')
  && read('src/components/MarketLotView.tsx').includes('FINANCE_BOX') && read('src/components/Compare.tsx').includes('COMPARE_WORDS') && read('src/app/u/[token]/page.tsx').includes('ALERTS_PAGE'));
ok("first website: no agent words left in the marketplace's contact scam check or ad card", !read('src/components/ads/AdSlot.tsx').includes('truck pages') && read('src/app/contact/page.tsx').includes('market ? CONTACT_PAGE.scam'));
ok('new website: the routes, the footer and the creator link through to the API', ['contact', 'advertise', 'delete-account', 'security-policy', 'finance', 'insurance', 'compare', 'makes', 'makes/:make', 'makes/:make/:model', 'u/:token']
  .every((r) => read('web/src/app/app.routes.ts').includes(`path: '${r}'`)) && read('web/src/server.ts').includes("'/go', '/c'") && read('infra/fastly.tf').includes('^/(api|go|c)/')
  && ['/finance', '/insurance', '/advertise', '/contact', '/security-policy', '/makes'].every((p) => read('web/src/app/layout/site-footer.ts').includes(`'${p}'`)));
// how everybody can use it (build 30): what it says works is what's checked, and somebody it doesn't work for can tell us from it
const access = ACCESS_PAGE.sections.flatMap(([, list]) => list).map(([what, more]) => `${what}: ${more}`).join('\n');
ok('accessibility: its page is in the footer, Help and the sitemap, and the robot goes to it', read('web/src/app/app.routes.ts').includes("path: 'accessibility'") && read('web/src/app/layout/site-footer.ts').includes("'/accessibility'")
  && newSitemap('https://t.au').some((e) => e.url === 'https://t.au/accessibility') && /\{\{DOMAIN\}\}\/accessibility/.test(JSON.stringify(MARKET_HELP)) && read('tests/access/pages.mjs').includes("'/accessibility'"));
ok('accessibility: the key that goes to the search box is the one it says', /Ctrl and K \(Command and K on a Mac\)/.test(access) && /e\.key === 'k' && \(e\.ctrlKey \|\| e\.metaKey\)/.test(read('web/src/app/layout/site-header.ts')));
ok('accessibility: a robot tries every change, as it says, and a version waits for it', /A robot goes round every page/.test(access) && ALSO.filter((n) => n.startsWith('Everybody can use it')).length === 4);
ok("accessibility: it says what doesn't work too, and how to tell us", /What doesn’t work/.test(ACCESS_PAGE.sections.map(([t]) => t).join()) && CONTACT_PAGE.topics.includes(ACCESS_PAGE.topic) && read('web/src/app/pages/contact.ts').includes("get('topic')"));
// the server's own list of private pages, read from it
const PRIVATE = new RegExp(read('web/src/server.ts').match(/PRIVATE_PAGES = \/(.*)\/;/)[1]);
ok('new website: an alert link is never kept anywhere', PRIVATE.test('/u/abc.def') && !PRIVATE.test('/users'));
ok("new website: a business's dealer dashboard is never kept anywhere, nor searched", PRIVATE.test('/dealer') && PRIVATE.test('/dealer/stock') && !PRIVATE.test('/dealers')
  && ROBOTS_DISALLOW.includes('/dealer/') && ROBOTS_DISALLOW.includes('/dealer$'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
