// The public pages (phase 2, part 4): the legal documents as both websites show them and the API serves them
// (legalDoc() in src/content/marketplace.ts, Words/Legal.cs), the marketplace's own website terms, the pages' words
// (src/lib/pageWords.ts), the store's (STORE_WORDS, ID_CHECK in src/lib/stores.ts), the category pages' and what search
// engines are told about a listing in the marketplace.
import fs from 'fs';
import * as pages from '../../src/lib/pageWords.ts';
import { HELP_PAGE, LEGAL_PAGES, STORE_PAGE, STORES_PAGE, helpSearch } from '../../src/lib/pageWords.ts';
import { ID_CHECK, STORE_WORDS } from '../../src/lib/stores.ts';
import { LEGAL_DOCS, LEGAL_DOC_NAMES, MARKET_PRIVACY, MARKET_WEBSITE_TERMS, MARKET_WEBSITE_TERMS_VERSION_LABEL, legalDoc } from '../../src/content/marketplace.ts';
import { WEBSITE_TERMS, fillLegal, legalValues } from '../../src/content/legal.ts';
import { MARKET_FOR_SALE, forSaleTitle, marketplaceSettings } from '../../src/lib/marketplace.ts';
import { extrasText, pricesText } from '../../src/lib/listingPlans.ts';
import { sellPlace } from '../../src/lib/vehicles.ts';
import { SELL_PAGE } from '../../src/lib/sellWords.ts';
import { lotJsonLd, lotSeoDescription } from '../../src/lib/seo.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const site = { legalName: 'Bits & Bobs <Pty> "Ltd"', abn: '51 824 753 556', phone: '1300 897 324', email: 'help@tyrebiter.com.au', siteUrl: 'https://www.tyrebiter.com.au' };
const S = marketplaceSettings({ selling: { model: 'platform' } });

// ----- the documents, filled -----
for (const name of LEGAL_DOC_NAMES) {
  const d = legalDoc(name, S, site);
  const text = JSON.stringify(d.sections);
  ok(`legal ${name}: every token filled`, !/\{\{\w+\}\}/.test(text), text.match(/\{\{\w+\}\}/)?.[0]);
  ok(`legal ${name}: its name, version and kind`, d.doc === name && d.version === LEGAL_DOCS[name].version && d.html === LEGAL_DOCS[name].html);
  if (/LEGAL_NAME/.test(JSON.stringify(LEGAL_DOCS[name].content))) {
    ok(`legal ${name}: the business's name ${d.html ? 'escaped for the markup' : 'as it is'}`,
      d.html ? text.includes('Bits &amp; Bobs &lt;Pty&gt; &quot;Ltd&quot;') : text.includes('Bits & Bobs <Pty> \\"Ltd\\"'));
  }
}
ok('legal: the documents the API serves', LEGAL_DOC_NAMES.join() === 'terms,seller-terms,website-terms,api-terms,privacy,help');
ok('legal: blank details show the placeholders, and the site without www', (() => {
  const t = JSON.stringify(legalDoc('website-terms', S, { legalName: '', abn: '', phone: '', email: '', siteUrl: 'https://www.tyrebiter.com.au' }).sections);
  return t.includes('[Company name Pty Ltd] (ABN [ABN])') && t.includes('on [1300 XXX XXX]') && t.includes('using tyrebiter.com.au and');
})());
ok('legal: without given details the first website still reads its environment', legalValues({}).LEGAL_NAME === (process.env.NEXT_PUBLIC_LEGAL_NAME || '[Company name Pty Ltd]'));
ok('legal: the API has the documents as the website writes them (api/tools/export-shared.mjs)', (() => {
  const shared = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).legal;
  return LEGAL_DOC_NAMES.every((k) => JSON.stringify(shared[k]) === JSON.stringify({ version: LEGAL_DOCS[k].version, html: LEGAL_DOCS[k].html, content: LEGAL_DOCS[k].content }));
})());
ok('legal: the help prices show cents where they have them', pricesText({ packages: { basic: [19.5, 39, 49] } }).startsWith('Basic $19.50, $39 or $49;') && extrasText({ extras: { subtitle: 0.5 } }).includes('search card $0.50,'));
const helpSell = legalDoc('help', S, site).sections.find(([id]) => id === 'h-selling')[2].find(([q]) => q === 'What does it cost to sell?')[1];
ok('legal: Help says what selling costs from the settings', helpSell.startsWith('Vehicles, boats and aircraft from $9 including GST') && helpSell.includes('By auction: Basic $19, $39 or $49;')
  && helpSell.includes('With an asking price: Basic $9, $29 or $39;') && helpSell.includes('success fee of 9.9% (at most $409)'), helpSell);

// ----- the marketplace's website terms -----
const W = JSON.stringify(MARKET_WEBSITE_TERMS);
const nums = MARKET_WEBSITE_TERMS.map(([, t]) => Number(t.split('.')[0]));
ok('website terms: numbered 1 to 10 in order, ids their own', nums.join() === '1,2,3,4,5,6,7,8,9,10' && new Set(MARKET_WEBSITE_TERMS.map(([id]) => id)).size === 10 && MARKET_WEBSITE_TERMS.every(([id]) => id.startsWith('w-')));
ok('website terms: the version, in the label and at the end', MARKET_WEBSITE_TERMS_VERSION_LABEL === 'Version 31 December 2026' && MARKET_WEBSITE_TERMS.at(-1)[2].at(-1) === 'This version: 31 December 2026.');
ok('website terms: the same tokens as the agent model\'s, no more', [...new Set(W.match(/\{\{\w+\}\}/g))].sort().join() === '{{ABN}},{{DOMAIN}},{{EMAIL}},{{LEGAL_NAME}},{{PHONE}}');
ok('website terms: never claim checks we don\'t make', !/We check the facts|listing-promise|How we check listings|verify mobiles and IDs|condition reports|grades/i.test(W));
ok('website terms: say listings go live unchecked, and are the seller\'s', /We don’t check a listing before it goes live/.test(W) && /Sellers write their own listings and answer for them/.test(W));
ok('website terms: the marketplace\'s documents, never the agent model\'s', /marketplace terms/.test(W) && /seller terms/.test(W) && !/Terms of sale|Seller agency agreement|introduction|viewing we’ve booked|section 18/.test(W));
ok('website terms: email and app alerts, never texts', /by email and app notification \(never by text, apart from the code that checks your mobile\)/.test(W) && /Alerts by email and app notification/.test(W) && !/Alerts by SMS/.test(W));
ok('website terms: "vehicle" only where it means a vehicle (dealing without a licence)', (W.match(/vehicle/g) || []).length === 1 && /trade in vehicles without a dealer’s licence/.test(W));
// the protections every version keeps (register section 10)
ok('website terms: the consumer law can\'t be excluded', /Nothing in these terms excludes, restricts or changes any right you have under the Australian Consumer Law/.test(W));
ok('website terms: our own negligence, never excluded', /We’re responsible for loss caused by our own negligence, fraud or breach of these terms/.test(W));
ok('website terms: 14 days\' notice, never for a sale already made', /at least 14 days’ notice of a change that’s not in your favour/.test(W) && /A change never applies to a sale already made/.test(W));
ok('website terms: suspension only for set reasons, with reasons and a review', /only if:/.test(W) && /We’ll tell you why/.test(W) && /ask us to review the decision/.test(W));
ok('website terms: the indemnity is cut back where we caused the loss', /except to the extent we caused it/.test(W));
ok('website terms: ads are marked, the advertiser answers for them, not our recommendation (register section 24)',
  /Ads on Tyrebiter are marked “Advertisement”/.test(W) && /isn’t a recommendation from us/.test(W) && W.includes(JSON.stringify(WEBSITE_TERMS.find(([id]) => id === 'w-info')[2][2]).slice(1, -1)));
ok('website terms: links that go somewhere on the site', [...W.matchAll(/href=\\"([^"\\]+)\\"/g)].map((m) => m[1]).every((h) => ['/terms', '/seller-agreement', '/privacy', '/api-terms'].includes(h)));
ok('website terms: the agent model keeps its own', /We check the facts in each listing/.test(JSON.stringify(fillLegal(WEBSITE_TERMS, {}))));

// ----- the privacy policy -----
const P = JSON.stringify(MARKET_PRIVACY);
ok('privacy: a store\'s ID check, and what we keep of it', /If you open a store: .*the result of the check of your ID \(our ID check provider sees your licence or passport; we keep the result, not a copy\)/.test(P) && /hosting, payments, ID checks, email and text messages/.test(P));
ok('privacy: an account closed for not paying, whatever was bought', /closed for not paying for something its owner won or bought/.test(P) && !/paying for a vehicle/.test(P));

// ----- the pages' words -----
const texts = [];
const collect = (v) => {
  if (typeof v === 'string') texts.push(v);
  else if (typeof v === 'function') for (const args of [['Version 18 December 2026'], [3], ['Tia Trades'], [null, 'help@tyrebiter.com.au'], ['1300 897 324', 'help@tyrebiter.com.au']]) { try { const r = v(...args); if (typeof r === 'string') texts.push(r); } catch { /* other shapes */ } }
  else if (Array.isArray(v)) v.forEach(collect);
  else if (v && typeof v === 'object') Object.values(v).forEach(collect);
};
[pages, STORE_WORDS, ID_CHECK, MARKET_FOR_SALE].forEach((x) => Object.values(x).forEach(collect));
ok('words: some of everything were read', texts.length > 90, texts.length);
ok('words: never "vehicle" where it can be anything', !texts.some((t) => /vehicle/i.test(t)), texts.find((t) => /vehicle/i.test(t)));
ok('words: never trucks alone, an auctioneer, a hammer or a text', !texts.some((t) => /truck|auctioneer|hammer|we'll text|by SMS/i.test(t)), texts.find((t) => /truck|auctioneer|hammer|we'll text|by SMS/i.test(t)));
ok('legal pages: each at its own address, linking only to pages there are', Object.values(LEGAL_PAGES).every((p) => p.path.startsWith('/') && p.links.every(([, h]) => ['/auctions', '/sell', '/sell/new', '/terms', '/privacy', '/website-terms', '/developers/api'].includes(h))));
ok('legal pages: the seller terms say what listing costs, parts and gear too', /pay us to list it \(or, for parts and gear, a success fee when one sells\)/.test(LEGAL_PAGES['seller-terms'].lede(null)) && LEGAL_PAGES['seller-terms'].lede('Version 17 December 2026').endsWith(' Version 17 December 2026.'));
ok('legal pages: the draft notice names the version', LEGAL_PAGES.terms.notice('Version 17 December 2026').startsWith('Version 17 December 2026. Draft for review.') && !LEGAL_PAGES.terms.notice(null).startsWith('null'));
ok('help: the phone when there is one, else email', HELP_PAGE.still('1300 897 324', 'help@x.au') === 'Call 1300 897 324, Monday to Friday, 8:30 am to 5 pm AEST, or email help@x.au.' && HELP_PAGE.still('', 'help@x.au').startsWith('Email help@x.au'));
ok('help: answers counted', HELP_PAGE.answers(1) === '1 answer ›' && HELP_PAGE.answers(10) === '10 answers ›');
const items = [{ q: 'How do I pay?', a: 'Straight to the seller, by bank transfer.' }, { q: 'Can I get my money back?', a: 'Take what is left back to your bank.' }, ...Array.from({ length: 20 }, (_, i) => ({ q: `Bank question ${i}`, a: 'About the bank.' }))];
ok('help search: every word, in the question or its answer', helpSearch(items, 'pay seller').hits.map((h) => h.q).join() === 'How do I pay?' && helpSearch(items, 'BANK transfer').hits.length === 1);
ok('help search: one-letter words don\'t count, nothing typed finds nothing, at most 12', helpSearch(items, 'a').words.length === 0 && helpSearch(items, '  ').hits.length === 0 && helpSearch(items, 'bank').hits.length === 12);
ok('stores: their words', STORES_PAGE.heading === 'Stores.' && STORE_PAGE.selling(0) === 'Selling now.' && STORE_PAGE.selling(3) === 'Selling now (3).' && STORE_PAGE.aboutDefault('Tia Trades') === 'Tia Trades sells on Tyrebiter.');
// a store's lines, both websites' and (exported, app.json "storeLines") both apps'
ok('stores: the line under its name', pages.storeMeta({ suburb: 'Rocklea', state: 'QLD', licence: 'MD 4321', abn: '51824753556' }) === 'Rocklea QLD · MD 4321 · ABN 51 824 753 556'
  && pages.storeMeta({ suburb: null, state: 'NSW', licence: '', abn: null }) === 'NSW' && pages.storeMeta({}) === '', pages.storeMeta({ suburb: 'Rocklea', state: 'QLD', licence: 'MD 4321', abn: '51824753556' }));
ok('stores: where it is in the list', pages.storePlace({ suburb: 'Wacol', state: 'QLD', licence: null }) === 'Wacol QLD' && pages.storePlace({ state: 'WA', licence: 'DL 77' }) === 'WA · DL 77' && pages.storePlace({}) === '');
ok('stores: its record', pages.storeRecord({ id_verified: true, since: '2026-03-02T10:00:00+10:00' }) === 'ID verified · Member since Monday, 2 March 2026'
  && pages.storeRecord({ id_verified: false, since: null }) === '' && pages.storeRecord({ id_verified: true }) === STORE_PAGE.idVerified, pages.storeRecord({ id_verified: true, since: '2026-03-02T10:00:00+10:00' }));
// the legal copy read as runs for the apps (legalRuns(): bold and links, the entities its filled values are escaped with)
ok('legal runs: bold, links and entities', JSON.stringify(pages.legalRuns('A <b>bold</b> <a class="blue" href="/terms">link</a> &amp; &lt;x&gt; &quot;q&quot; &#39;s')) === JSON.stringify([
  { text: 'A ' }, { text: 'bold', bold: true }, { text: ' ' }, { text: 'link', href: '/terms' }, { text: ' & <x> "q" \'s' },
]), JSON.stringify(pages.legalRuns('A <b>bold</b> <a class="blue" href="/terms">link</a> &amp; &lt;x&gt; &quot;q&quot; &#39;s')));
ok('legal runs: nested, joined, other tags dropped, stray < kept', JSON.stringify(pages.legalRuns('<a href="/x"><b>b</b> c</a><b>d</b><b>e</b> <br/>f < g')) === JSON.stringify([
  { text: 'b', bold: true, href: '/x' }, { text: ' c', href: '/x' }, { text: 'de', bold: true }, { text: ' f < g' },
]));
ok('legal runs: unknown entities and impossible numbers stay as they are', pages.legalRuns('&bogus; &#0; &#xD800; &#1114112; &#65;')[0].text === '&bogus; &#0; &#xD800; &#1114112; A');
// the text a paragraph shows: its tags gone (until none are left) and its entities read, &amp; last so nothing is read twice
const shownText = (h) => {
  let t = h, before;
  do { before = t; t = t.replace(/<[^>]*>/g, ''); } while (t !== before);
  return t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
};
for (const name of ['terms', 'seller-terms', 'website-terms']) {
  const paras = legalDoc(name, S, site).sections.flatMap((x) => x[2]);
  const bad = paras.find((p) => pages.legalRuns(p).map((r) => r.text).join('') !== shownText(p));
  ok(`legal runs: every paragraph of ${name} reads back as its text`, !bad, bad);
}
ok('legal runs: the website terms\' links are our own pages', legalDoc('website-terms', S, site).sections.flatMap((x) => x[2]).flatMap((p) => pages.legalRuns(p)).filter((r) => r.href).every((r) => /^\/[a-z-]+$/.test(r.href)));
ok('both websites use the store\'s lines', read('web/src/app/pages/store.ts').includes('storeMeta') && read('web/src/app/pages/store.ts').includes('storeRecord') && read('web/src/app/pages/stores.ts').includes('storePlace')
  && read('src/app/stores/[slug]/page.tsx').includes('storeMeta') && read('src/app/stores/page.tsx').includes('storePlace'));

// ----- your store -----
ok('your store: the first payment carries the setup, to the cent', STORE_WORDS.start(71.5, 359.7) === 'Put my store live: $431.20 now, then $71.50 a month' && STORE_WORDS.start(71.5, 0) === 'Put my store live: $71.50 a month' && STORE_WORDS.keep(71.5) === 'Keep my store: $71.50 a month');
ok('your store: saving says what happens next: shown soon when live, checked by our team first, or paid for once approved (migration 66)',
  /in a minute/.test(STORE_WORDS.saved('live')) && /two business days/.test(STORE_WORDS.saved('asked')) && /Pay for your first month/.test(STORE_WORDS.saved('approved'))
  && /two business days/.test(STORE_WORDS.asked) && STORE_WORDS.declined(null).startsWith("We can't approve your store yet.") && STORE_WORDS.promoAdd(true) === '+ Add another banner');
ok('your store: its web address and what\'s left', STORE_WORDS.slugHint('', false) === 'tyrebiter.com.au/stores/your-name' && STORE_WORDS.slugHint('tia', true).endsWith("(fixed once it's live)") && STORE_WORDS.suspended(null).startsWith('Your store is suspended.') && STORE_WORDS.suspended('unpaid').startsWith('Your store is suspended: unpaid.'));
ok('your store: the ID check, for a store, never for bidding', /A store is for a business/.test(ID_CHECK.sub) && !/bid|auctioneer/i.test(JSON.stringify(ID_CHECK)) && ID_CHECK.start(true).includes('test mode') && ID_CHECK.checking('Sal Seller') === 'Checking Sal Seller, and the date of birth you gave us.');

// ----- the category pages -----
ok('category pages: titled by place, Australia when it\'s everywhere', forSaleTitle('Utes & 4x4', 'Queensland') === 'Utes & 4x4 for sale in Queensland' && forSaleTitle('Boats & marine') === 'Boats & marine for sale in Australia');
ok('category pages: every state is Australia, never all eight named', sellPlace(['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT']) === 'Australia' && sellPlace(['QLD']) === 'Queensland' && sellPlace(['QLD', 'NSW']) === 'Queensland and New South Wales');
ok('category pages: their words', MARKET_FOR_SALE.eyebrow('Australia') === 'For sale · Australia' && MARKET_FOR_SALE.sold(null) === 'Recently sold.' && MARKET_FOR_SALE.sold('Queensland') === 'Recently sold in Queensland.');

// ----- the sell page: every fee to the cent -----
ok('sell page: the cash-out fee to the cent', SELL_PAGE.balanceBack(4.1) === "Take what's left back to your bank any time, less $4.10." && /at least \$1\)/.test(SELL_PAGE.balanceLine(10, 0.025, 1)));
ok('sell page: the new website shows fees with their cents', read('web/src/app/pages/sell/sell.ts').includes('marketFees(') && /export function marketFees[\s\S]*moneyAuto\(packagePrice/.test(read('src/lib/sellWords.ts'))
  && read('src/app/sell/MarketSell.tsx').includes('import { moneyAuto as money } from "@/lib/format";'));

// ----- a listing, for search engines -----
const lot = { id: 9, title: 'Alloy bull bar', status: 'live', year: null, make: null, model: null, variant: null, odometer: null, hours: null, transmission: null, fuel: null,
  suburb: 'Penrith', state: 'NSW', current_bid: 400, start_price: 100, ends_at: '2026-12-20T09:00:00Z', sold_price: null, category: 'car-parts', bid_count: 3, buy_now_price: 650, condition: 'new',
  verified: ['photos', 'video', 'papers', 'privacy'], ppsr_checked_at: '2026-12-01T00:00:00Z' };
const d = lotSeoDescription(lot, 400, true);
ok('listing description: for sale, the bid and Buy Now, never all-in or a check we don\'t make', d.startsWith('Alloy bull bar for sale. Current bid $400, Buy Now $650, ends ') && !/all-in|auction\.|checked|PPSR/i.test(d), d);
ok('listing description: sold, without "at auction"', lotSeoDescription({ ...lot, status: 'sold', sold_price: 500 }, null, true).includes('Sold for $500.'));
ok('listing description: the agent model\'s stays', lotSeoDescription({ ...lot, buy_now_price: null }, 440).includes('($440 all-in)'));
const ld = lotJsonLd(lot, { url: 'https://tyrebiter.com.au/lot/9', images: [], buyNowAllIn: 650, siteUrl: 'https://tyrebiter.com.au', market: true });
ok('listing data: the member sells, never Tyrebiter, and new is new', ld.offers.price === 650 && !('seller' in ld.offers) && ld.itemCondition.endsWith('NewCondition') && ld.offers.itemCondition.endsWith('NewCondition'));
ok('listing data: the agent model\'s offer names us', lotJsonLd(lot, { url: 'u', images: [], buyNowAllIn: 650, siteUrl: 's' }).offers.seller.name === 'Tyrebiter');

// ----- the pages use the shared words, and never write to the database themselves -----
for (const p of ['web/src/app/pages/legal.ts', 'web/src/app/pages/help.ts', 'web/src/app/pages/for-sale.ts', 'web/src/app/pages/stores.ts', 'web/src/app/pages/store.ts', 'web/src/app/pages/member/store.ts']) {
  ok(`pages: ${p} never asks with a pop-up or writes to the database itself`, !/\bconfirm\(|\balert\(|supabase/i.test(read(p)));
}
{
  const src = read('web/src/app/pages/legal.ts') + read('web/src/app/pages/help.ts') + read('web/src/app/pages/sell/sell.ts');
  ok('pages: the new website reads the documents from the API, never the copy itself',
    !/content\/legal|LEGAL_DOCS|MARKET_TERMS|MARKET_HELP|legalDoc\(|marketLegal|fillLegal/.test(src) && [...src.matchAll(/^import (.*) from '@\/content\/.*$/gm)].every((m) => m[1].startsWith('type ')));
}
for (const p of ['src/app/terms/page.tsx', 'src/app/seller-agreement/page.tsx', 'src/app/website-terms/page.tsx', 'src/app/privacy/page.tsx', 'src/app/help/page.tsx']) {
  ok(`first website: ${p} fills the marketplace's document the API's way`, read(p).includes('legalDoc('));
}
ok('first website: the category pages and stores use the shared words', read('src/app/for-sale/ForSale.tsx').includes('MARKET_FOR_SALE') && read('src/app/stores/page.tsx').includes('STORES_PAGE')
  && read('src/app/stores/[slug]/page.tsx').includes('STORE_PAGE') && read('src/app/account/store/StoreEditor.tsx').includes('STORE_WORDS') && read('src/app/account/store/StorePay.tsx').includes('STORE_WORDS'));
ok('first website: the listing page tells search engines the marketplace\'s words', read('src/app/lot/[id]/page.tsx').includes('lotSeoDescription(l, allIn, isMarketLot(l))') && read('src/app/lot/[id]/page.tsx').includes('market: isMarketLot(l)'));

// Angular drops a space that stands alone between two things ("Listing:2019 Toyota"): &ngsp; between them keeps it
const webApp = new URL('../../web/src/app/', import.meta.url);
const lost = fs.readdirSync(webApp, { recursive: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).flatMap((f) => fs.readFileSync(new URL(f, webApp), 'utf8').split('\n')
  .flatMap((l, i) => (/<\/(b|span|a|i|em|strong|code|time|small)> <(b|span|a|i|em|strong|code|time|small)[ >]/.test(l) ? [`${f}:${i + 1}`] : [])));
ok('the website: no space between two things is lost', !lost.length, lost);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
