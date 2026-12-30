// Tyrebiter, the marketplace (migration 44): the words the database sends match the website's, and the wording
// never slips back into the agent model (no premium, no consultants, no introduction fee).
import fs from 'fs';
import { sellerSoldLine, buyerWonDirectLine } from '../../src/lib/shipping.ts';
import { MARKET_PASSED_IN_TOP, marketPassedInTop, MARKET_RELIST_LINE, MARKET_VIEWING_ACK, marketInspectionAck,
  NO_BUYER_FEES, PAY_SELLER_WARNING, PAY_SELLER_STEPS, FAILED_SALE_REASONS, MARKET_RESERVE_NOTE, listingFeeLine, privateLimitLine, isMarketplace,
  listingFee, privateLimit, marketplaceError } from '../../src/lib/marketplace.ts';
import { timeLeft } from '../../src/lib/format.ts';
import { ALL_CATEGORIES, DISCOVER_ORDER, FINDER_WORDS, HOME_TILES, HOME_TILE_NAMES, MARKET_CATEGORIES as ALL_CATS } from '../../src/lib/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m44 = fs.readFileSync(new URL('../../supabase/migrations/20261206000044_marketplace.sql', import.meta.url), 'utf8');
const m47 = fs.readFileSync(new URL('../../supabase/migrations/20261207000047_listing_plans.sql', import.meta.url), 'utf8');
// a SQL string literal with its '' quotes, joined across || lines
const sql = (s) => s.split(/'\s*\|\|\s*'/).join('').replace(/''/g, "'");

const top = (m44.match(/'That''s below the seller''s reserve, so it''s passed in: it isn''t sold, and you don''t owe anything. '\s*\|\|\s*case when platform_mode\(\) then '([^']*(?:''[^']*)*)'/) || [])[1];
ok('passed in: the database sends the same words', `That's below the seller's reserve, so it's passed in: it isn't sold, and you don't owe anything. ${sql(top || '')}` === MARKET_PASSED_IN_TOP,
  JSON.stringify([top, MARKET_PASSED_IN_TOP]));
ok('passed in: with the amount it reached', marketPassedInTop(48000) === `Bidding reached $48,000. ${MARKET_PASSED_IN_TOP}` && marketPassedInTop(null) === MARKET_PASSED_IN_TOP);

// migration 131 (Fixed Price Offers) is the line's latest: it says the seller can send one first
const m131 = fs.readFileSync(new URL('../../supabase/migrations/20261231000131_fixed_price_offers.sql', import.meta.url), 'utf8');
const relist = (m131.match(/when platform_mode\(\) then '(Send the members who bid on it[^']*)'/) || [])[1];
ok('relist: the database sends the same words', relist === MARKET_RELIST_LINE, JSON.stringify([relist, MARKET_RELIST_LINE]));

const viewing = (m44.match(/select case when platform_mode\(\) then\s+('I''m asking Tyrebiter to arrange[\s\S]*?')\s+else/) || [])[1];
ok('viewing: the database stores the same words on the booking', sql((viewing || '').slice(1, -1)) === MARKET_VIEWING_ACK, JSON.stringify([viewing && sql(viewing.slice(1, -1)), MARKET_VIEWING_ACK]));
ok('viewing: no introduction fee and no premium in the marketplace', !/premium|introduc|exclusiv|Super Trucker/i.test(MARKET_VIEWING_ACK) && /no road test/.test(MARKET_VIEWING_ACK));

const insp = marketInspectionAck(495);
ok('mechanic: the fee in whole dollars, and the owner pays us to list (not "we sell for the owner")', insp.includes('for $495 including GST') && /The owner pays Tyrebiter to list the vehicle/.test(insp)
  && !/agent|Super Trucker/.test(insp) && marketInspectionAck(1250).includes('$1,250'));
const inspSql = m44.match(/'The owner pays Tyrebiter to list the vehicle: the owner is told what the mechanic finds, and '/);
ok('mechanic: the database says the same about who pays whom', !!inspSql);

// the seller's "Sold" notice: sale_seller_text() in the database (migration 90: the price, any shipping, how the buyer's
// getting it), held word for word by the database test and tests/unit/shipping.test.mjs
const m90 = fs.readFileSync(new URL('../../supabase/migrations/20261231000090_shipping.sql', import.meta.url), 'utf8');
ok("sold: the seller's notice says what the dashboard says", sellerSoldLine(7000) === "The buyer pays you the $7,000 directly, into the account in your seller dashboard, "
  + "where you'll also find their name and number. They'll choose on their purchase page how they get it, pick-up or your shipping, and we'll tell you. "
  + "Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call saying it's been paid."
  && m90.includes("'Congratulations. ' || sale_seller_text(l.sold_price, v_d, v_ship)"), sellerSoldLine(7000));
ok('sold: hand over only once the money is in the account', /never on a screenshot, an email or a call/.test(sellerSoldLine(7000)));

const won = buyerWonDirectLine('2016 Toyota Hilux SR', 25000, '2026-12-10T10:00:00Z', { kind: 'pickup' });
ok('won: pay the seller directly, the details only on the purchase page, and check the name', /Pay the seller \$25,000 directly by bank transfer by /.test(won) && /only there/.test(won)
  && /never asks you to pay anyone else/.test(won) && /account name matches the seller's name/.test(won) && won.endsWith('you get the pick-up address.'));
ok('won: within 3 business days when there is no date', /within 3 business days/.test(buyerWonDirectLine('x', 1, null)));
ok('won: an auction\'s winner chooses how they get it first (migration 90)', buyerWonDirectLine('x', 50, null).startsWith("You've won the x. First, choose on your purchase page how you'll get it"));
{
  const { SELLER_PAID_STEPS, sellerSteps } = await import('../../src/lib/marketplace.ts'), { ARRANGE_WORDS } = await import('../../src/lib/shipping.ts');
  ok('the seller\'s steps: the notice of disposal is the last, and only for something that\'s registered', [SELLER_PAID_STEPS, ARRANGE_WORDS.sellerSteps].every((s) => s.length === 4 && s.at(-1).startsWith('Lodge your notice of disposal')
    && !sellerSteps(s, true).some((x) => /notice of disposal|registr/i.test(x)) && sellerSteps(s, true).length === 3 && sellerSteps(s, false).join() === s.join()
    // once it's paid, it's all there is left to do
    && sellerSteps(s, false, true).join() === s.at(-1) && sellerSteps(s, true, true).length === 0));
}
ok('scams: the warning says never to pay anywhere else', /don't pay: it's a scam/.test(PAY_SELLER_WARNING) && PAY_SELLER_STEPS.length === 4);
ok('fees: no buyer fees, and listing costs from the cheapest package, with nothing off the price', /No buyer fees/.test(NO_BUYER_FEES) && listingFeeLine(19).startsWith('From $19 to list, including GST')
  && /Nothing comes off the price/.test(listingFeeLine(19)) && /2 to 30 days/.test(listingFeeLine(19)) && /free within 90 days/.test(listingFeeLine(19)));
ok('reserve: below it the seller decides, and the bid stays binding until then', /seller to accept or decline/.test(MARKET_RESERVE_NOTE) && /stays binding/.test(MARKET_RESERVE_NOTE)
  && !/consultant/i.test(MARKET_RESERVE_NOTE));
ok('limit: 3 a year for private sellers, and why', /3 vehicles in any 12 months/.test(privateLimitLine(3)) && /dealer's licence/.test(privateLimitLine(3)));
// migration 142: the reference site's order, and "we've both agreed to cancel" (tests/unit/refunds.test.mjs holds the words)
const m142 = fs.readFileSync(new URL('../../supabase/migrations/20261231000142_refunds.sql', import.meta.url), 'utf8');
ok('reasons: the five the database accepts', FAILED_SALE_REASONS.map(([k]) => k).join() === 'no_contact,no_pay,pulled_out,agreed,other'
  && /reason in \('no_pay', 'pulled_out', 'no_contact', 'agreed', 'other'\)/.test(m142));
ok('settings: the marketplace switch, the fee and the limit', isMarketplace({ model: 'platform' }) && !isMarketplace({ model: 'agent' }) && !isMarketplace(null)
  && listingFee({ listing_fee: '59' }) === 59 && listingFee(null) === 49 && privateLimit({}) === 3);
ok('errors: friendly words for the database refusals', marketplaceError('already_paid') === 'This listing is already paid for.' && marketplaceError('nope') === null
  && /Tell us after that/.test(marketplaceError('not_due:the buyer has until Thursday 10 December') || ''));
ok('migration: every listing fee is GST-inclusive, one eleventh GST', /round\(p_amount \/ 11, 2\)/.test(m44));

// ---- the marketplace's legal copy (src/content/marketplace.ts) ----
const { MARKET_TERMS, MARKET_SELLER_TERMS, MARKET_HELP, MARKET_PRIVACY, marketLegal, MARKET_TERMS_VERSION } = await import('../../src/content/marketplace.ts');
const { consumerRights, rightsLine } = await import('../../src/lib/listing.ts');
const { marketplaceSettings, isMarketLot, MARKET_SELLER_ACKS } = await import('../../src/lib/marketplace.ts');
const { premiumLabel } = await import('../../src/lib/transport.ts');
const S = { selling: { model: 'platform', listing_fee: 49, private_limit: 3 }, fees: { premium_rate: 0.135, admin_fee: 300, pay_mode: 'hold' }, auction: { live_only: true, format: 'weekly' } };
const numbered = (doc) => doc.every(([, t], i) => t.startsWith(`${i + 1}. `));
ok('terms: numbered 1 to 16, and the seller terms 1 to 13', MARKET_TERMS.length === 16 && numbered(MARKET_TERMS) && MARKET_SELLER_TERMS.length === 13 && numbered(MARKET_SELLER_TERMS));
// monthly invoicing (migration 82; register section 36): what the terms promise is what the engine does
{
  const inv = MARKET_SELLER_TERMS.find(([id]) => id === 's-invoicing');
  const said = inv ? inv[2].join(' ') : '';
  const m82 = fs.readFileSync(new URL('../../supabase/migrations/20261231000082_monthly_invoicing.sql', import.meta.url), 'utf8');
  const set = JSON.parse(/'billing', '(\{[^']*\})'/.exec(m82)?.[1] ?? '{}');
  ok('invoicing: the seller terms have it, as section 12, before their information', inv?.[1] === '12. Monthly invoicing (for businesses)'
    && MARKET_SELLER_TERMS.findIndex(([id]) => id === 's-invoicing') + 1 === MARKET_SELLER_TERMS.findIndex(([id]) => id === 's-privacy'));
  ok('invoicing: invoiced on the 1st, due on the 20th, held three days after, as the settings are', /On the 1st of each month/.test(said) && /due on the 20th/.test(said)
    && /three days after it was due/.test(said) && set.due_day === 20 && set.hold_days === 3);
  ok("invoicing: Stripe's Direct Debit Request: 30 days' notice of a change, 7 business days to change or stop one, the next business day", /at least 30 days’ notice in writing/.test(said)
    && /at least 7 business days before the 20th/.test(said) && /If the 20th isn’t a business day, a direct debit is drawn on the next one/.test(said));
  ok('invoicing: no interest or fee for paying this way, and nothing past the limit or while on hold', /We don’t charge interest or any fee/.test(said) && /past its limit or while it’s on hold/.test(said)
    && m82.includes("raise exception 'billing_hold'") && m82.includes("That would take your account over its limit"));
  ok('invoicing: its own tax invoice, so the fees on it get none of their own', /It’s the tax invoice for each fee on it/.test(said));
}
const all = JSON.stringify([MARKET_TERMS, MARKET_SELLER_TERMS, MARKET_HELP, MARKET_PRIVACY]);
ok('terms: never "no warranty" or "non-refundable", and no agent words', !/no warranty|non-refundable|Super Trucker|buyer.s premium|consultant|Form 9|as agent for/i.test(all));
const filled = JSON.stringify(marketLegal([MARKET_TERMS, MARKET_SELLER_TERMS, MARKET_HELP], S)) + JSON.stringify(marketLegal(MARKET_PRIVACY, S, { text: true }));
const T0 = JSON.stringify(MARKET_TERMS);
ok('terms: every token filled', !/\{\{\w+\}\}/.test(filled), (filled.match(/\{\{\w+\}\}/g) || []).join());
ok('terms: the prices, the free relist, the store and the private limit from the settings', filled.includes('from $9 including GST') && filled.includes('Basic $19, $39 or $49; Standard $39, $69 or $89; Premium $69, $109 or $149')
  && filled.includes('with an asking price, Basic $9, $29 or $39; Standard $29, $59 or $79; Premium $59, $99 or $139 (for an asking price under $5,000, from $5,000 to $19,999, and from $20,000)')
  && filled.includes('runs up to 90 days') && filled.includes('renewed free on Basic within 45 days of ending, for 30 more days')
  && filled.includes('a highlighted card $9') && filled.includes('free within 90 days') && filled.includes('$71.50 a month and $359.70 once to set it up, including GST') && filled.includes('A private seller can list 3 vehicles in any 12 months')
  && filled.includes('at least $10') && filled.includes('2.5% of the top-up, at least $1') && filled.includes('less a $4.10 fee') && filled.includes('a success fee of 9.9% of the price, at most $409'));
ok('terms: each auction listing is its own auction, closing when its seller chose (no weekly auction)', /Each auction listing is its own online auction/.test(T0) && /2 to 30 days/.test(T0) && !/weekly (auction|sale)|auctions? (each|every) week/i.test(T0), '');
ok('terms: paid placement is called what it is', /That’s paid placement, not our recommendation/.test(T0) && /marked “Featured”/.test(T0));
ok('terms: feedback is never taken down for being negative, and reports are decided within 7 days', /We don’t take feedback down because it’s negative/.test(T0) && /decide within 7 days/.test(T0) && /used to pressure someone/.test(T0));
ok('terms: a store is the business’s own words, and not our recommendation', /What a store says is the business’s own/.test(T0) && /isn’t our recommendation of the business/.test(T0));
ok('terms: a licensed dealer meets its own dealer duties', /From a licensed motor dealer/.test(T0) && /you meet every duty your licence brings/.test(JSON.stringify(MARKET_SELLER_TERMS)));
const SL = JSON.stringify(MARKET_SELLER_TERMS);
ok('seller terms: packages change how a listing is shown, never a promise of views, bids or a sale', /we don’t promise any number of views, bids or a sale/.test(SL) && /never moved down/.test(SL) && /pay only the difference/.test(SL));
ok('seller terms: stores stop any time, 30 days’ notice of a price change, a refund if we close one for no fault', /stays up until the end of the month you’ve paid for/.test(SL)
  && /at least 30 days before the price of a store or a dealer package changes/.test(SL) && /no fault of yours, we refund/.test(SL));
// dealer packages (migration 75): what a level covers and how it's shown, a change and when it starts, what comes down
// when one ends, and never a promise of views; the buyer terms say the placement is paid for, not our recommendation
ok('seller terms: dealer packages as the reference site runs them, the levels in the database\'s words', /<b>Dealer packages\.<\/b>/.test(SL) && /from 10 to 500/.test(filled)
  && /Lite \$47\.30, Standard \$81\.40, Enhanced \$95\.70, Premium \$162\.80 and Ultimate \$234\.30, including GST/.test(filled)
  && /Lite on Basic, Standard on Standard, Enhanced on Standard with Highlight, Premium and Ultimate on Premium/.test(SL) && /a listing over the number pays its own fee/.test(SL)
  && /we don’t promise any number of views, enquiries or a sale/.test(SL) && /A dearer one starts straight away/.test(SL) && /if your card doesn’t pay it, nothing changes/.test(SL)
  && /A cheaper one starts with your next month/.test(SL) && /its auctions run on until they close/.test(SL), SL.match(/Dealer packages.{0,300}/)?.[0]);
ok('terms: a dealer package places listings by what the business pays, never our recommendation', /placed higher in our default search order the way a Premium or Standard listing is, by what the business pays, and with some packages they also go back to the top of their level every two weeks/.test(T0)
  && /None of it is our recommendation of the business or its listings/.test(T0)
  && /or for a dealer package \(each listing a month: Lite \$47\.30/.test(filled));
ok('help: what a dealer package is', MARKET_HELP.find(([k]) => k === 'h-stores')?.[2].some(([q]) => q === "What's a dealer package?"));
ok('help: the feedback and stores sections the site links to', MARKET_HELP.some(([k]) => k === 'h-feedback') && MARKET_HELP.some(([k]) => k === 'h-stores'));
const T = JSON.stringify(MARKET_TERMS);
ok("terms: we don't sell, buy or act for either side, and the contract is theirs", /We don’t sell or buy anything listed, and we don’t act for the seller or the buyer/.test(T) && /the contract for the item is between them/.test(T));
ok('terms: the balance pays only our own fees, never another member, and comes back less the fee', /It never pays another member/.test(T) && /isn’t a bank account or a deposit, it earns no interest/.test(T)
  && /take what’s left back to a bank account in your name at any time/.test(T) && /the same whichever way you pay/.test(T));
ok('terms: authenticated by a top-up to bid, buy, offer, ask or list; browsing, the watchlist and contacting an asking-price seller free', /get authenticated by topping up your Tyrebiter balance/.test(T) && /keep a watchlist, save searches, and see the phone number on an asking-price listing or email its seller/.test(T));
ok('terms: listings go live without a staff check, and say so', /we don’t check them first/.test(T) && /without our checking it first/.test(JSON.stringify(MARKET_SELLER_TERMS)));
ok('terms: no photo ID check or mobile mechanic any more', !/photo ID|mobile mechanic|MECHANIC_FEE/.test(JSON.stringify([MARKET_TERMS, MARKET_SELLER_TERMS, MARKET_HELP, MARKET_PRIVACY])));
ok('terms: no buyer fees, the buyer pays the seller directly, and never anywhere else', /Buyers pay no fees/.test(T) && /The money never comes to us/.test(T) && /Never pay anywhere else/.test(T));
ok('terms: the consumer guarantees from a business apply at auction here (not a sale by auction)', /isn’t a “sale by auction” for the consumer guarantees/.test(T));
ok('terms: nothing takes away the Australian Consumer Law, and our own services carry the guarantees', /Nothing in any of them takes away a right you have under the Australian Consumer Law/.test(T) && /consumer guarantees that come with our services apply/.test(T));
ok('terms: a falling-through sale, the reference site\'s way: the buyer is asked to confirm, and their rights against each other stay', /ask them to confirm it\. Before/.test(T)
  && /the sale is cancelled if the buyer agrees, or doesn’t answer within 3 days/.test(T) && /our team looks at both sides and decides/.test(T)
  && /they don’t decide the buyer’s and the seller’s legal rights/.test(T));
ok('terms: changes with 14 days’ notice, Queensland law without taking away your own state’s', /at least 14 days before a change/.test(T) && /Queensland law governs/.test(T));
ok('seller terms: the owner sells for themselves, never for someone else, and Tyrebiter is not their agent', /Tyrebiter isn’t your agent/.test(JSON.stringify(MARKET_SELLER_TERMS)) && /not for anyone else/.test(JSON.stringify(MARKET_SELLER_TERMS)));
ok('seller acknowledgements: the owner declaration comes first', MARKET_SELLER_ACKS[0][0] === 'owner' && /not someone else's/.test(MARKET_SELLER_ACKS[0][1]) && MARKET_SELLER_ACKS.length === 4);
ok('version: the database asks members to accept these', MARKET_TERMS_VERSION === '2026-12-31' && /"buyer_version": "2026-12-31", "seller_version": "2026-12-31"/.test(fs.readFileSync(new URL('../../supabase/migrations/20261231000168_reviews_new_cars.sql', import.meta.url), 'utf8')));
// asking-price listings (migration 64): an advertisement, not a sale on Tyrebiter, the way the reference site runs classifieds
const SL2 = JSON.stringify(MARKET_SELLER_TERMS), H2 = JSON.stringify(MARKET_HELP), P2 = JSON.stringify(MARKET_PRIVACY);
ok('terms: an asking-price listing has no bidding, and a deal made off Tyrebiter isn\'t a sale here: the price, payment and pick-up are between buyer and seller (an accepted offer is the one sale on it: migration 150)',
  /An asking-price listing has no bidding/.test(T) && /it’s off Tyrebiter and isn’t a sale here/.test(T) && /The one way to buy it on Tyrebiter is an offer made on the listing, where its seller takes them/.test(T)
  && /signed-in members see their number, if they show it/.test(T) && /the seller takes the listing down once it’s sold/.test(T));
ok('terms: never a deposit for something unseen, and the consumer guarantees from a business apply to it', /never pay a deposit to hold something you haven’t seen/.test(T) && /and to a sale from an asking-price listing/.test(T));
ok('seller terms: with an asking price the deal is the seller\'s own, off Tyrebiter, and they take it down once it\'s sold', /With an asking price, there’s no bidding on Tyrebiter/.test(SL2) && /take the listing down from My listings as soon as it’s sold/.test(SL2)
  && /your mobile number shows in its own place, to signed-in members, if you choose/.test(SL2));
ok('seller terms: a seller takes their own listing down (an auction before its first bid)', /You take your listing down yourself, from My listings: an asking-price listing at any time/.test(SL2) && /an auction before any bid is made/.test(SL2));
ok('help and privacy: who sees the phone number, and what emailing a seller sends', /Who sees my phone number\?/.test(H2) && /What's an asking-price listing\?/.test(H2) && /Auction or asking price\?/.test(H2)
  && /signed-in members see the seller's mobile number if the seller chooses to show it/.test(P2) && /we send them your message, your first name, your member name and your email address/.test(P2));
ok('rights: a private owner gives title, possession and no hidden debts; a business the consumer guarantees', /clear title, undisturbed possession and no undisclosed securities/.test(consumerRights('market', 'private'))
  && /consumer guarantees under the Australian Consumer Law, including acceptable quality, apply/.test(consumerRights('market', 'business')) && !/auction sales/.test(consumerRights('market', 'business'))
  && rightsLine('market', 'business') === 'Business seller · the consumer guarantees apply');
const M = marketplaceSettings(S);
ok('settings: the marketplace means no buyer fees, the buyer pays the seller, every state and kind, not live only', M.fees.premium_rate === 0 && M.fees.admin_fee === 0 && M.fees.pay_mode === 'direct'
  && M.selling.states.length === 8 && M.selling.categories.length === 16 && M.auction.live_only === false && M.selling.unregistered_only === false);
ok('settings: the agent model untouched when it is on', marketplaceSettings({ ...S, selling: { model: 'agent' } }).fees.premium_rate === 0.135);
ok('listing: a marketplace listing is known by its locked fees', isMarketLot({ fees: { pay_mode: 'direct' } }) && !isMarketLot({ fees: { pay_mode: 'hold' } }) && !isMarketLot(null));
ok('fees: the label says no buyer fees when there are none', premiumLabel({ premium_rate: 0, premium_rate_high: 0, premium_tier: 0, transport: 0 }) === 'No buyer fees'
  && premiumLabel({ premium_rate: 0.06 }).startsWith("Buyer's premium"));

// ---- listing plans, the reference site's style (migration 47): the database and the website price them the same ----
const LP = await import('../../src/lib/listingPlans.ts');
{
  const pk = JSON.parse((m47.match(/"basic": \[19, 39, 49\], "standard": \[39, 69, 89\], "premium": \[69, 109, 149\]/) || ['{}'])[0].replace(/^/, '{').replace(/$/, '}'));
  ok('plans: the database\'s default prices are the website\'s', ['basic', 'standard', 'premium'].every((k) => [0, 1, 2].every((b) => LP.packagePrice(k, b) === pk[k][b])), JSON.stringify(pk));
  const ex = JSON.parse((m47.match(/'(\{"subtitle": \d+, "highlight": \d+, "feature": \d+\})'::jsonb ex/) || [, '{}'])[1]);
  ok('plans: and the extras', LP.EXTRA_KEYS.every((e) => LP.extraPrice(e) === ex[e]) && ex.subtitle === 5 && ex.highlight === 9 && ex.feature === 29, JSON.stringify(ex));
  ok('plans: the settings say the same', /'package_bands', jsonb_build_array\(5000, 20000\)/.test(m47) && /'packages', jsonb_build_object\('basic', jsonb_build_array\(19, 39, 49\), 'standard', jsonb_build_array\(39, 69, 89\), 'premium', jsonb_build_array\(69, 109, 149\)\)/.test(m47)
    && /'extras', jsonb_build_object\('subtitle', 5, 'highlight', 9, 'feature', 29\)/.test(m47) && /'free_relist_days', 90/.test(m47));
  // (migration 157's: the money owing check with Standard and Premium)
  const m157 = fs.readFileSync(new URL('../../supabase/migrations/20261231000157_background_checks.sql', import.meta.url), 'utf8');
  const inc = (k) => ((m157.match(new RegExp(`when '${k}' then array\\[([^\\]]*)\\]`)) || [, ''])[1]).replace(/'/g, '').split(',').map((x) => x.trim()).filter(Boolean);
  ok('plans: what each package includes, the same in both', JSON.stringify(inc('premium')) === JSON.stringify(LP.INCLUDED.premium) && JSON.stringify(inc('standard')) === JSON.stringify(LP.INCLUDED.standard)
    && LP.INCLUDED.basic.length === 0, JSON.stringify([inc('premium'), inc('standard')]));
  {
    const m64 = fs.readFileSync(new URL('../../supabase/migrations/20261224000064_asking_price.sql', import.meta.url), 'utf8');
    const cpk = JSON.parse((m64.match(/'(\{"basic": \[9, 29, 39\], "standard": \[29, 59, 79\], "premium": \[59, 99, 139\]\})'::jsonb cpk/) || [, '{}'])[1]);
    ok('asking price: the database\'s default prices are the website\'s (bands 4 to 6)', ['basic', 'standard', 'premium'].every((k) => [0, 1, 2].every((b) => LP.packagePrice(k, LP.CLASSIFIED_BAND + b) === cpk[k][b])), JSON.stringify(cpk));
    ok('asking price: the settings say the same, $10 less than an auction in each band', /'classified_packages', jsonb_build_object\('basic', jsonb_build_array\(9, 29, 39\), 'standard', jsonb_build_array\(29, 59, 79\),\s+'premium', jsonb_build_array\(59, 99, 139\)\)/.test(m64)
      && ['basic', 'standard', 'premium'].every((k) => [0, 1, 2].every((b) => LP.packagePrice(k, b) - LP.packagePrice(k, LP.CLASSIFIED_BAND + b) === 10))
      && /'classified_days', 90, 'renew_days', 30, 'renew_window_days', 45/.test(m64));
    ok('asking price: its band is its asking price\'s (parts stay parts)', LP.lotBand('cars', 12500, undefined, 'classified') === 5 && LP.lotBand('cars', 12500) === 1 && LP.lotBand('car-parts', 150, undefined, 'classified') === 3
      && LP.lotBand('boats', 25000, undefined, 'classified') === 6 && LP.bandLabel(5) === '$5,000 to $19,999' && LP.bandLabel(4) === 'Under $5,000');
    ok('asking price: an extra costs what it does on an auction', LP.planPrice({ package: 'basic', extras: ['highlight'] }, 4) === 18 && LP.planPrice({ package: 'standard', extras: ['feature'] }, 6) === 108);
    // the plan view's own prices for the apps (bandPrices(): what each package and extra costs in its band)
    ok("plans: a listing's own prices add up to its plan's price, in every band", [0, 1, 2, 3, 4, 5, 6].every((b) => {
      const { packagePrices, extraPrices } = LP.bandPrices(b);
      return LP.PACKAGE_KEYS.every((k) => packagePrices[k] === LP.packagePrice(k, b)) && LP.EXTRA_KEYS.every((e) => extraPrices[e] === LP.extraPrice(e, undefined, b))
        && Math.round((packagePrices.basic + extraPrices.highlight + extraPrices.feature) * 100) / 100 === LP.planPrice({ package: 'basic', extras: ['highlight', 'feature'] }, b);
    }));
    ok('asking price: its run and renewal', LP.classifiedDays() === 90 && LP.renewDays() === 30 && LP.renewWindowDays() === 45 && LP.classifiedDays({ classified_days: '60' }) === 60
      && LP.renewLine() === "It runs 90 days. If it's still for sale after that, renew it free on Basic within 45 days: it runs another 30 days.");
  }
  ok('plans: the bands', LP.bandFor(0) === 0 && LP.bandFor(4999) === 0 && LP.bandFor(5000) === 1 && LP.bandFor(19999) === 1 && LP.bandFor(20000) === 2 && LP.bandFor(null) === 0
    && LP.bandLabel(0) === 'Under $5,000' && LP.bandLabel(1) === '$5,000 to $19,999' && LP.bandLabel(2) === '$20,000 and over');
  ok('plans: a plan is tidied (known extras, once, not ones its package includes)', JSON.stringify(LP.cleanPlan({ package: 'standard', extras: ['subtitle', 'feature', 'bogus', 'feature'] })) === JSON.stringify({ package: 'standard', extras: ['feature'] })
    && LP.cleanPlan({ package: 'gold' }).package === 'basic' && LP.cleanPlan(null).extras.length === 0);
  ok('plans: priced the same as the database (Basic + highlight + home page in the top band is $87; Standard includes the subtitle)', LP.planPrice({ package: 'basic', extras: ['highlight', 'feature'] }, 2) === 87
    && LP.planPrice({ package: 'standard', extras: ['subtitle'] }, 2) === 89 && LP.planPrice({ package: 'premium', extras: ['highlight'] }, 0) === 69);
  ok('plans: more is a better package or an extra it lacks', LP.planMore({ package: 'basic', extras: [] }, { package: 'standard', extras: [] })
    && LP.planMore({ package: 'standard', extras: [] }, { package: 'standard', extras: ['highlight'] }) && !LP.planMore({ package: 'premium', extras: [] }, { package: 'standard', extras: ['highlight'] })
    && !LP.planMore({ package: 'standard', extras: [] }, { package: 'basic', extras: ['subtitle'] }));
  ok('plans: a paid-for listing is never moved down', JSON.stringify(LP.mergePlan({ package: 'standard', extras: ['feature'] }, { package: 'basic', extras: ['highlight'] })) === JSON.stringify({ package: 'standard', extras: ['feature', 'highlight'] })
    && LP.mergePlan({ package: 'basic', extras: ['highlight'] }, { package: 'premium', extras: [] }).extras.length === 0);
  ok('plans: 10 photos and videos on Basic, 20 on Standard and Premium (lot_media_max())', LP.mediaMax('basic') === 10 && LP.mediaMax(undefined) === 10 && LP.mediaMax('standard') === 20 && LP.mediaMax('premium') === 20
    && /when \(select package from lots where id = p_lot\) in \('standard', 'premium'\) then 20 else 10/.test(m47));
  // when it closes: the days chosen after it goes live, at the hour chosen, on the vehicle's own clock (listing_close_at())
  const start = new Date('2026-12-07T02:00:00Z');   // Monday noon in Brisbane
  const qld = LP.closeAt(start, 14, 19, 'QLD');
  ok('close: 14 days at 7pm Brisbane time', qld.toISOString() === '2026-12-21T09:00:00.000Z' && LP.closeLabel(qld, 'QLD') === 'Monday 21 December at 7pm Brisbane time', qld.toISOString() + ' ' + LP.closeLabel(qld, 'QLD'));
  const wa = LP.closeAt(start, 3, 20, 'WA');
  ok('close: 3 days at 8pm Perth time', wa.toISOString() === '2026-12-10T12:00:00.000Z' && /Perth time$/.test(LP.closeLabel(wa, 'WA')), wa.toISOString());
  const nsw = LP.closeAt(new Date('2027-03-30T00:00:00Z'), 7, 19, 'NSW');   // across the end of daylight saving (4 April 2027)
  ok('close: daylight saving is the zone\'s (7pm Sydney after it ends is 09:00 UTC)', nsw.toISOString() === '2027-04-06T09:00:00.000Z', nsw.toISOString());
  ok('close: the days are kept to 2 to 30, and the default is 14 at 7pm', LP.closeAt(start, 99, null, 'QLD').getTime() === LP.closeAt(start, 30, 19, 'QLD').getTime()
    && LP.closeAt(start, null, null, 'QLD').getTime() === qld.getTime() && /least\(greatest\(coalesce\(p_days, 14\), 2\), 30\)/.test(m47) && /coalesce\(p_hour, 19\)/.test(m47));
  // the listing's close as the reference site's listing says it, with the zone it closes in (fixed names: "Sep", never the system's "Sept")
  ok('closes: "Closes: Mon 21st Dec, 7:00pm Brisbane time"', LP.closesLine(qld, 'QLD') === 'Closes: Mon 21st Dec, 7:00pm Brisbane time', LP.closesLine(qld, 'QLD'));
  ok('closes: on the listing\'s own clock, the minutes always shown', LP.closesLine('2026-12-10T12:19:00Z', 'WA') === 'Closes: Thu 10th Dec, 8:19pm Perth time'
    && LP.closesLine('2027-01-02T08:19:00Z', 'NSW') === 'Closes: Sat 2nd Jan, 7:19pm Sydney time' && LP.closesLine('2026-09-23T14:05:00Z', 'QLD') === 'Closes: Thu 24th Sep, 12:05am Brisbane time'
    && LP.closesLine('2026-12-13T02:00:00Z', 'QLD') === 'Closes: Sun 13th Dec, 12:00pm Brisbane time' && LP.closesLine('2026-12-11T02:00:00Z', null) === 'Closes: Fri 11th Dec, 12:00pm Brisbane time',
    [LP.closesLine('2026-12-10T12:19:00Z', 'WA'), LP.closesLine('2027-01-02T08:19:00Z', 'NSW'), LP.closesLine('2026-09-23T14:05:00Z', 'QLD')].join(' | '));
  ok('closes: 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, 22nd, 23rd, 31st', [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map((d) => LP.closesLine(`2026-12-${String(d).padStart(2, '0')}T02:00:00Z`, 'QLD').split(' ')[2]).join(' ')
    === '1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 23rd 31st');
  // one category order (the reference site's own), its six home tiles and the home page's "Find your next car"
  ok('categories: one order, every category once, Cars first', DISCOVER_ORDER.length === 16 && new Set(DISCOVER_ORDER).size === 16 && DISCOVER_ORDER.every((c) => ALL_CATS.includes(c))
    && DISCOVER_ORDER.slice(0, 7).join() === 'cars,motorbikes,boats,car-parts,motorbike-parts,motorbike-gear,boat-parts' && JSON.stringify(DISCOVER_ORDER.slice(7)) === JSON.stringify([...DISCOVER_ORDER.slice(7)].sort()));
  ok('home tiles: the reference site\'s six, each named, then All categories', HOME_TILES.join() === 'cars,motorbikes,caravans,boats,trucks,car-parts'
    && HOME_TILES.every((k) => DISCOVER_ORDER.includes(k) && HOME_TILE_NAMES[k]) && HOME_TILE_NAMES.boats === 'Boats' && ALL_CATEGORIES === 'All categories');
  ok('finder: "Find your next car", and never "vehicle" for everything', FINDER_WORDS.heading('car') === 'Find your next car' && FINDER_WORDS.heading(null) === 'Find anything with tyres'
    && !/vehicle/i.test(FINDER_WORDS.heading(null)));
  ok('time left: in words, as the reference site counts it down', timeLeft(((13 * 24 + 23) * 60 + 56) * 60_000 + 30_000) === '13 days, 23 hours, 56 minutes'
    && timeLeft(((24 + 1) * 60 + 1) * 60_000) === '1 day, 1 hour, 1 minute' && timeLeft((5 * 3600 + 3 * 60 + 9) * 1000) === '5 hours, 3 minutes, 9 seconds'
    && timeLeft((3 * 60 + 1) * 1000) === '3 minutes, 1 second' && timeLeft(999) === '0 minutes, 1 second' && timeLeft(1001) === '0 minutes, 2 seconds' && timeLeft(0) === 'Closed' && timeLeft(-5) === 'Closed');
  ok('close: the hour in words', LP.hourLabel(0) === '12am' && LP.hourLabel(12) === '12pm' && LP.hourLabel(19) === '7pm' && LP.runLine(null, null) === 'Runs 14 days, closing at 7pm');
  ok('options: the seller\'s choices are checked', LP.optionsProblem({ run_days: 31 }) && LP.optionsProblem({ run_days: 1 }) && LP.optionsProblem({ end_hour: 24 }) && !LP.optionsProblem({ run_days: 2, end_hour: 0, subtitle: 'One owner' })
    && /phone number/.test(LP.optionsProblem({ subtitle: 'Call 0412 345 678' }) || '') && /website/.test(LP.optionsProblem({ subtitle: 'see www.trucks.com' }) || '') && LP.optionsProblem({ subtitle: 'x'.repeat(71) }));
  const words = JSON.stringify([LP.PACKAGES, LP.EXTRAS, LP.FEATURED_NOTE]);
  ok('claims: no promise of more views, ever (we say what each one does)', !/\d+\s*(x|times|%)\s*(more)?\s*views?/i.test(words) && !/more views|guarantee/i.test(words), words);
  ok('claims: paid placement is labelled', LP.FEATURED_LABEL === 'Featured' && /paid for Premium/.test(LP.FEATURED_NOTE));
  ok('relist: free within 90 days of first going live', /free within 90 days of when it first went live/.test(LP.freeRelistLine(LP.freeRelistDays({}))) && LP.freeRelistDays({ free_relist_days: 60 }) === 60);
}

// ---- feedback (migration 48): the website checks what the database checks ----
const FB = await import('../../src/lib/feedback.ts');
{
  const m48 = fs.readFileSync(new URL('../../supabase/migrations/20261207000048_feedback.sql', import.meta.url), 'utf8');
  ok('names: the same pattern in both', m48.includes("v !~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,19}$' or v ~ '^[0-9._-]+$'") && m48.includes("lower(v) ~ '(tyrebiter|admin|staff|support|official|moderator|help)'"));
  ok('names: good ones pass', !FB.memberNameProblem('hilux_dave') && !FB.memberNameProblem('Bea.Trucks-2') && !FB.memberNameProblem('pip'));
  ok('names: bad ones don\'t', !!FB.memberNameProblem('ab') && !!FB.memberNameProblem('_dave') && !!FB.memberNameProblem('123456') && !!FB.memberNameProblem('x'.repeat(21))
    && /team/.test(FB.memberNameProblem('TyrebiterHelp') || '') && /phone/.test(FB.memberNameProblem('dave0412345678') || '') && !!FB.memberNameProblem('dave smith'));
  ok('names: a buyer\'s is masked as the database masks it', FB.maskMemberName('belbuys') === 'be***s' && FB.maskMemberName(null) === 'A member'
    && m48.includes("left(p, 2) || '***' || right(p, 1)"));
  ok('summary: in words', FB.summaryLine({ positive: 49, neutral: 2, negative: 1, total: 52, percent: 98 }) === '98% positive feedback (52)' && FB.summaryLine({ total: 0 }) === 'No feedback yet');
  ok('comments: no contact details, a few words, 280 at most', !FB.commentProblem('As described, easy to deal with') && /phone|email|website/i.test(FB.commentProblem('ring 0412 345 678') || '')
    && !!FB.commentProblem('hi') && !!FB.commentProblem('x'.repeat(281)) && /email/.test(FB.commentProblem('me@x.com') || ''));
  ok('rules: feedback is never taken down for being negative', /because it's negative/.test(FB.FEEDBACK_NOT_REMOVED) && FB.FEEDBACK_RULES.length === 4 && /7 days/.test(FB.REPORT_PROMISE));
  ok('errors: in words', /taken/.test(FB.feedbackError('name_taken')) && /30 days/.test(FB.feedbackError('feedback_final:x')) && /60 days/.test(FB.feedbackError('feedback_closed')));
  ok('the database keeps the same windows', m48.includes("interval '60 days'") && m48.includes("interval '30 days'") && FB.FEEDBACK_DAYS === 60 && FB.CHANGE_DAYS === 30);
}

// ---- stores (migration 49): the website checks what the database checks ----
const STO = await import('../../src/lib/stores.ts');
const read2 = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
{
  const m49 = fs.readFileSync(new URL('../../supabase/migrations/20261207000049_stores.sql', import.meta.url), 'utf8');
  ok('stores: the same web address pattern', m49.includes("slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'") && !STO.storeProblem({ slug: 'bea-trucks', name: 'Bea Trucks' })
    && !!STO.storeProblem({ slug: 'Bea Trucks', name: 'Bea Trucks' }) && !!STO.storeProblem({ slug: 'ab', name: 'Bea' }) && /kept/.test(STO.storeProblem({ slug: 'tyrebiter-deals', name: 'x y' }) || ''));
  ok('stores: contact details go in their own boxes', /own boxes/.test(STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', tagline: 'Call 0412 345 678' }) || '') && m49.includes("has_contact_details(coalesce(p->>'tagline', ''))"));
  ok('stores: a website is https, a licence comes with its state', !!STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', website: 'http://x.com' }) && !STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', website: 'https://beatrucks.com.au' })
    && !!STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', dealer_licence: '3401234' }) && !STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', dealer_licence: '3401234', dealer_licence_state: 'QLD' }));
  const m50 = fs.readFileSync(new URL('../../supabase/migrations/20261211000050_balance_authentication.sql', import.meta.url), 'utf8');
  const SPL = STO.STORE_PAY_LINE(71.5, 359.7);
  ok("stores: the reference site's NZ$79 a month and NZ$399 setup in Australian dollars ($65 and $327 + GST), the same in both", STO.storePrice({}) === 71.5 && STO.storePrice({ store_price: 99 }) === 99
    && STO.storeSetup({}) === 359.7 && STO.storeSetup({ store_setup: 0 }) === 0 && m50.includes("'store_price', 71.50") && m50.includes("'store_setup', 359.70")
    && /^\$65 \+ GST a month \(\$71\.50\), and \$327 \+ GST \(\$359\.70\) once to set it up/.test(SPL) && /Cancel any time/.test(SPL) && /own listing fee/.test(SPL)
    && !/once to set it up/.test(STO.STORE_PAY_LINE(71.5, 0)), SPL);
  ok('stores: every brand colour is readable', STO.STORE_COLOURS.every(([c]) => ['#FFFFFF', '#1D1D1F'].includes(STO.textOn(c))) && STO.textOn('#FFC93C') === '#1D1D1F' && STO.textOn('#1D1D1F') === '#FFFFFF');
  const perks = JSON.stringify(STO.STORE_PERKS);
  ok('stores: no promise of views or sales, and the licence only once checked', !/views|more sales|guarantee/i.test(perks) && /once we've checked it/.test(perks) && m49.includes("'licence_ok'"));
  // its own pages and its search box (migration 65; the reference site's help panel and "search this store")
  const m65 = fs.readFileSync(new URL('../../supabase/migrations/20261225000065_store_pages.sql', import.meta.url), 'utf8');
  const sp = (pages) => STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', pages });
  ok('stores: the same page rules as the database, in its words', m65.includes('jsonb_array_length(pages) <= 5') && m65.includes('char_length(t) > 40') && m65.includes('char_length(b) > 3000')
    && STO.STORE_PAGES_MAX === 5 && STO.STORE_PAGE_TITLE_MAX === 40 && STO.STORE_PAGE_BODY_MAX === 3000
    && !sp(undefined) && !sp([]) && !sp(STO.STORE_PAGE_IDEAS.map((title) => ({ title, body: 'Yes' })))
    && sp(Array.from({ length: 6 }, (_, i) => ({ title: `Page ${i}`, body: 'x' }))) === 'A store has up to 5 pages.' && m65.includes("'too_many_pages:a store has up to 5 pages'")
    && sp([{ title: 'H', body: 'x' }]) === "Each page's title is 2 to 40 characters." && m65.includes("'bad_page_title:each page''s title is 2 to 40 characters'")
    && sp([{ title: 'Hours', body: '  ' }]) === 'Each page says something, in up to 3,000 characters.' && m65.includes("'bad_page_body:each page says something, in up to 3,000 characters'")
    && sp([{ title: 'Hours', body: 'x' }, { title: ' HOURS', body: 'y' }]) === 'Two of your pages have the same title.' && m65.includes("'page_twice:two of your pages have the same title'")
    && STO.storeError('too_many_pages:a store has up to 5 pages') === 'A store has up to 5 pages.');
  const lots = [{ id: 1, title: 'Hilux SR5 dual cab', make: 'Toyota', model: 'Hilux', year: 2019, category: 'cars' }, { id: 2, title: 'Tandem box trailer', category: 'trailers' },
    { id: 3, title: 'Ranger XLT', make: 'Ford', model: 'Ranger', year: 2021, category: 'cars', subtitle: 'One owner, full service history' }];
  ok('stores: searching a store reads every word in its listings, in the category picked', STO.storeSearch(lots, '').length === 3 && STO.storeSearch(lots, 'toyota 2019').map((l) => l.id).join() === '1'
    && STO.storeSearch(lots, '  ONE owner ').map((l) => l.id).join() === '3' && STO.storeSearch(lots, '', 'trailers').map((l) => l.id).join() === '2' && !STO.storeSearch(lots, 'hilux', 'trailers').length
    && JSON.stringify(STO.storeCategories(lots)) === '[["cars",2],["trailers",1]]' && STO.STORE_SEARCH_FROM === 7);
  // approval before going live, its banners and stores in the search bar's suggestions (migration 66; the reference site)
  const m66 = fs.readFileSync(new URL('../../supabase/migrations/20261226000066_store_extras.sql', import.meta.url), 'utf8');
  const uid = '0d4f5c3e-1b2a-4c6d-8e9f-a1b2c3d4e5f6';
  const pic = (n = 1) => `${uid}/promo-${String(n).padStart(8, '0')}-1b2a-4c6d-8e9f-a1b2c3d4e5f6.jpg`;
  const bp = (promos) => STO.storeProblem({ slug: 'bea-trucks', name: 'Bea', promos });
  ok('stores: the same banner rules as the database, in its words', m66.includes('jsonb_array_length(promos) <= 5') && STO.STORE_PROMOS_MAX === 5 && STO.STORE_PROMO_ALT_MAX === 100 && STO.STORE_PROMO_Q_MAX === 40
    && !bp(undefined) && !bp([]) && !bp([{ path: pic(), alt: 'Utes on sale', cat: 'cars' }, { path: pic(2), alt: 'Bull bars', q: 'bull bar' }, { path: pic(3), alt: 'Open Saturdays' }])
    && bp(Array.from({ length: 6 }, (_, i) => ({ path: pic(i + 1), alt: 'Sale' }))) === 'A store has up to 5 banners.' && m66.includes("'too_many_promos:a store has up to 5 banners'")
    && bp([{ path: 'x/logo-' + '0'.repeat(36) + '.jpg', alt: 'Sale' }]) === "Add the banner's picture again." && m66.includes("'bad_promo_picture:add the banner''s picture again'")
    && bp([{ path: pic(), alt: 'S' }]) === 'Say what each banner says, in 2 to 100 characters.' && m66.includes("'bad_promo_words:say what each banner says, in 2 to 100 characters'")
    && bp([{ path: pic(), alt: 'Call 0412 345 678' }]) === "Put your phone number and website in their own boxes, not a banner's words."
    && bp([{ path: pic(), alt: 'Sale', cat: 'cars', q: 'ute' }]) === 'A banner takes buyers to a category or a search, not both.' && m66.includes("'promo_link:a banner takes buyers to a category or a search, not both'")
    && bp([{ path: pic(), alt: 'Sale', cat: 'utes' }]) === 'Choose one of the categories.' && m66.includes("'bad_promo_category:choose one of the categories'")
    && bp([{ path: pic(), alt: 'Sale', q: 'u' }]) === "A banner's search is 2 to 40 characters." && m66.includes("'bad_promo_search:a banner''s search is 2 to 40 characters'")
    && bp([{ path: pic(), alt: 'One' }, { path: pic(), alt: 'Two' }]) === 'Each banner is a different picture.' && m66.includes("'promo_twice:each banner is a different picture'")
    && STO.storeError("bad_promo_search:a banner's search is 2 to 40 characters") === "A banner's search is 2 to 40 characters.");
  ok('stores: a banner takes buyers to the store\'s own listings in a category or a search, and its address starts the page there',
    STO.storePromoHref('bea-trucks', { cat: 'trucks' }) === '/stores/bea-trucks?cat=trucks#listings' && STO.storePromoHref('bea-trucks', { q: 'dual cab' }) === '/stores/bea-trucks?q=dual%20cab#listings'
    && STO.storePromoHref('bea-trucks', {}) === null && JSON.stringify(STO.storeStart(new URLSearchParams('cat=trucks&q=tipper'))) === '{"cat":"trucks","q":"tipper"}'
    && STO.storeStart(new URLSearchParams('cat=utes')).cat === null && STO.storeStart(new URLSearchParams('q=' + 'x'.repeat(60))).q.length === 40);
  ok('stores: a banner is wide (at least 960 across, 3 to 5 times as wide as tall), shown 4 to 1, each taking its turn',
    STO.promoSizeOk(1200, 300) && STO.promoSizeOk(960, 320) && STO.promoSizeOk(1500, 300) && !STO.promoSizeOk(959, 300) && !STO.promoSizeOk(960, 321) && !STO.promoSizeOk(1501, 300)
    && STO.STORE_PROMO_SECONDS === 6 && /1200 × 300/.test(STO.STORE_SERVER_WORDS.promoSize) && /aspect-ratio:4\/1/.test(fs.readFileSync(new URL('../../src/app/globals.css', import.meta.url), 'utf8')));
  ok('stores: our team approves a store before it goes live, and nobody pays before then', m66.includes("check (approval in ('asked', 'approved', 'declined'))")
    && /s\.approval = 'approved'/.test(m66.slice(m66.indexOf('function public.store_live'))) && m66.includes("approval = 'approved' and paid_until > now()")
    && /two business days/.test(STO.STORE_SERVER_WORDS.notApproved) && /pay nothing until it's approved/.test(STO.STORE_WORDS.approvalLine)
    && /two business days/.test(m66.slice(m66.indexOf("'We''ve got your store'"))) && STO.STORE_WORDS.declined('No ABN on the register.').startsWith('We can\'t approve your store yet: No ABN on the register.')
    && read2('src/lib/storesServer.ts').includes('STORE_SERVER_WORDS.notApproved') && read2('api/src/Tyrebiter.Api/Services/StoreBilling.cs').includes('ServerWords("notApproved")'));
  ok('stores: what a store gives a business, including its banners and its name among the suggestions', /Up to 5 banners/.test(perks) && /search bar's suggestions/.test(perks));
  // was/now sale prices and the monthly stats email (migration 67; the reference site, and Motors' discounted vehicle policy)
  const m67 = fs.readFileSync(new URL('../../supabase/migrations/20261227000067_store_sales_stats.sql', import.meta.url), 'utf8');
  const SW = await import('../../src/lib/sellWords.ts'), BW = await import('../../src/lib/buyWords.ts'), SS = await import('../../src/lib/storeStats.ts');
  ok('sale price: the same rules as the database: the price held 28 days, at least 5% off, up to 28 days',
    SW.SALE_HOLD_DAYS === 28 && SW.SALE_MAX_DAYS === 28 && SW.SALE_MIN_OFF === 5 && m67.includes("+ interval '28 days'") && m67.includes('p_days < 1 or p_days > 28')
    && m67.includes('p_price > trunc(v_was * 95 / 100)') && SW.saleMost(10000, false) === 9500 && SW.saleMost(9999, false) === 9499 && SW.saleMost(9000, true) === 8999
    && SW.SALE_PRICE.dayChoices.every((d) => d >= 1 && d <= SW.SALE_MAX_DAYS) && SW.SALE_PRICE.priceProblem(9500) === 'A sale price is whole dollars, $9,500 or less.');
  ok('sale price: when it can go on sale, as lot_sale_from() says', SW.saleFrom({ published_at: '2026-12-01T00:00:00Z', price_since: '2026-12-05T00:00:00Z' }) === '2027-01-02T00:00:00.000Z'
    && SW.saleFrom({ published_at: '2026-12-01T00:00:00Z', price_since: '2026-11-01T00:00:00Z' }) === '2026-12-29T00:00:00.000Z'
    && SW.saleFrom({ published_at: '2026-12-01T00:00:00Z', price_since: null }) === '2026-12-29T00:00:00.000Z' && SW.saleFrom({ published_at: null }) === null
    && m67.includes("greatest(coalesce(l.price_since, l.published_at), l.published_at) + interval '28 days'"));
  const now = Date.parse('2026-12-18T05:00:00Z');
  ok('sale price: what a listing on sale shows, only while the sale runs', JSON.stringify(BW.saleLines({ method: 'classified', asking_price: 9000, was_price: 10000, sale_ends_at: '2027-01-02T09:00:00Z' }, now))
      === '{"was":"Was $10,000","off":"10% off","ends":"Sale ends Saturday 2 January"}'
    && BW.saleLines({ method: 'classified', asking_price: 9000, was_price: 10000, sale_ends_at: '2026-12-18T05:00:00Z' }, now) === null
    && BW.saleLines({ method: 'auction', asking_price: 9000, was_price: 10000, sale_ends_at: '2027-01-02T09:00:00Z' }, now) === null
    && BW.saleLines({ method: 'classified', asking_price: 9800, was_price: 10000, sale_ends_at: '2027-01-02T09:00:00Z' }, now).off === null && BW.ON_SALE === 'On sale');
  ok('sale price: the legal copy says it, and the "Was" price is a fact the database makes true', /for the 28 days before the sale, for at least 5% off and for up to 28 days/.test(T)
    && /Sale prices\.<\/b> You can put one of your store’s asking-price listings on sale once its price has been the same for 28 days/.test(SL2)
    && /you answer for your prices under the Australian Consumer Law/.test(SL2) && /What does \\"Was\\" mean on a listing\?/.test(H2)
    && m67.includes("'sale_too_soon:it can go on sale from %, once its price has been the same for 28 days'"));
  ok('stats: a store hears its month by email, counts only, and can turn it off', /never who anyone is\. Turn the email off on Your store/.test(SL2) && /never who viewed them/.test(P2)
    && /Turn these emails off on Your store\.$/.test(SS.storeStatsBody({ views: 0 }, '2026-11')) && SS.storeStatsTitle('2026-11') === 'Your store in November 2026'
    && SS.statsMonthFor('2026-12-01T00:00:00Z') === '2026-11' && SS.statsMonthFor('2027-01-01T05:00:00Z') === '2026-12' && SS.STATS_SHARES_FROM === 20
    && m67.includes("'store-stats:' || s.id || ':' || to_char(p_month, 'YYYY-MM') || ':email'") && m67.includes('stats_email boolean not null default true'));
  ok('stats: every source and device the traffic counts has its group', (await import('../../src/lib/traffic.ts')).SOURCES.every((x) => SS.STATS_SOURCES.some(([, keys]) => keys.includes(x)))
    && ['mobile', 'tablet', 'desktop', 'ios-app', 'android-app'].every((d) => SS.STATS_DEVICES.some(([, keys]) => keys.includes(d))));
}

console.log(`marketplace: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
