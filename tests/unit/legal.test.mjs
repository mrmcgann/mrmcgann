// Terms of sale, seller agreement, website terms and help: node --experimental-strip-types tests/unit/legal.test.mjs
import { TERMS, SELLER_AGREEMENT, WEBSITE_TERMS, HELP, PRIVACY, fillLegal, legalValues, SELLER_AGREEMENT_VERSION_LABEL } from '../../src/content/legal.ts';
import { COMPARISON_WARNING } from '../../src/lib/finance.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const settings = { fees: { late_interest_rate: 10 }, business: {} };
const all = JSON.stringify(fillLegal({ TERMS, SELLER_AGREEMENT, WEBSITE_TERMS, HELP, PRIVACY }, settings));

ok('every {{TOKEN}} is filled', !/\{\{\w+\}\}/.test(all), (all.match(/\{\{\w+\}\}/g) || []).join(','));
ok('never says "no warranty"', !/no warranty/i.test(all));
ok('no "non-refundable" deposit wording', !/non-refundable/i.test(all));
ok('interest shown as a yearly rate', all.includes('10% a year'));
ok('interest token follows the setting', legalValues({ fees: { late_interest_rate: 7.5 } }).LATE_INTEREST === '7.5%');
ok('interest defaults to 10%', legalValues({}).LATE_INTEREST === '10%');

// Numbered sections run 1..n with no gaps or repeats (the summary isn't numbered)
const nums = (doc) => doc.map(([, t]) => (t.match(/^(\d+)\./) || [])[1]).filter(Boolean).map(Number);
const seq = (a) => a.every((n, i) => n === i + 1);
ok('terms numbered 1..20', seq(nums(TERMS)) && nums(TERMS).length === 20, nums(TERMS).join(','));
ok('seller agreement numbered in order', seq(nums(SELLER_AGREEMENT)), nums(SELLER_AGREEMENT).join(','));
ok('website terms numbered in order', seq(nums(WEBSITE_TERMS)), nums(WEBSITE_TERMS).join(','));
ok('section ids are unique', new Set([...TERMS, ...SELLER_AGREEMENT, ...WEBSITE_TERMS].map(([id]) => id)).size === TERMS.length + SELLER_AGREEMENT.length + WEBSITE_TERMS.length);

// Cross-references point at the right sections
const title = (id) => TERMS.find(([i]) => i === id)[1];
ok('section 9 is collection (storage, abandonment)', title('t-title').startsWith('9.'));
ok('section 11 is default', title('t-default').startsWith('11.'));
ok('section 12 is claims', title('t-claims').startsWith('12.'));
ok('section 16 is collecting it from where it is kept', title('t-site').startsWith('16.') && /where it’s kept/.test(title('t-site')));
ok('section 17 is outages and events outside control', title('t-errors').startsWith('17.'));
ok('general is last', TERMS[TERMS.length - 1][0] === 't-general');

// The consumer-law protections the unfair contract terms laws look for
const terms = JSON.stringify(TERMS);
ok('ACL carve-out in liability', /Nothing in these terms excludes, restricts or changes any right/.test(terms));
ok('we answer for our own negligence', /responsible for loss caused by our own negligence/.test(terms));
ok('deposit kept or nothing, never a fee as well', /it’s the deposit or nothing, never both/.test(terms) && /There’s no cancellation fee/.test(terms));
ok('shortfall capped at actual loss', /won’t claim more than our and the seller’s actual loss/.test(terms));
ok('reminder before cancelling', /remind you by SMS and email/.test(terms));
ok('force majeure gives a refund after 20 business days', /more than 20 business days/.test(terms));
ok('changes never apply to a sale already made', /never applies to a sale already made/.test(terms));
ok('indemnity reduced where we caused it', /doesn’t apply to the extent the loss was caused by us/.test(terms));
const web = JSON.stringify(WEBSITE_TERMS);
ok('website: suspension only on listed grounds, with reasons', /only if:/.test(web) && /We’ll tell you why/.test(web));
ok('website: notice of changes', /at least 14 days’ notice/.test(web));
ok('seller: listed vehicles keep their terms', /doesn’t apply to a vehicle already listed/.test(JSON.stringify(SELLER_AGREEMENT)));

const help = JSON.stringify(HELP);
const filled = JSON.stringify(fillLegal({ TERMS, HELP }, { fees: { pay_mode: 'deposit', deposit_rate: 0.1, deposit_min: 500, deposit_cap: 5000 } }));
const byMode = (mode) => JSON.stringify(fillLegal({ TERMS, HELP, PRIVACY, WEBSITE_TERMS }, { fees: { pay_mode: mode } }));
ok('deposit and no-deposit modes: no card wording left for buyers', ['deposit', 'transfer'].every((m) => !/your card|card on file|add a card|card surcharge|a hold on/i.test(byMode(m))), ['deposit', 'transfer'].map((m) => (byMode(m).match(/.{50}(your card|card on file|add a card|card surcharge|a hold on).{50}/i) || [''])[0]).join(' | '));
ok('deposit: rule in words', filled.includes('The deposit is 10% of the most you want to bid, at least $500. A deposit of $5,000 lets you bid any amount.'));
ok('deposit: example follows the settings', filled.includes('a $2,000 deposit lets you bid up to $20,000'));
ok('deposit: no cap, no "any amount"', !JSON.stringify(fillLegal(TERMS, { fees: { pay_mode: 'deposit', deposit_cap: 0 } })).includes('any amount') && legalValues({ fees: { deposit_cap: 0 } }).DEPOSIT_CAP_PART === '');
ok('deposit: refunded in full unless the buyer didn’t pay', /kept only if the sale is cancelled because you didn’t pay/.test(terms) && /returned to your deposit in full/.test(terms));
ok('deposit: withdraw any time, back to where it came from', /We send it to the account it came from/.test(terms) && /How do I get my deposit back/.test(help));
ok('deposit: the payer must be the buyer', /Pay from an account in your own name/.test(terms));
ok('deposit: half of a kept deposit to the seller (both documents)', /half of it goes to the seller/.test(terms) && /we pay you half of it/.test(JSON.stringify(SELLER_AGREEMENT)));
ok('business day is defined', /“Business day” means/.test(terms));
ok('no storage before it is ready or when the delay is ours or the seller’s', /none before the seller’s notice of disposal is lodged/.test(terms) && /caused by us or the seller/.test(terms));
ok('title passes on payment; the transfer is the registration', /Ownership \(title\) passes to you when we receive full payment/.test(terms) && /Registration transfer:/.test(terms));
ok('help: passed in below the reserve goes into a later auction; nothing is sold privately in between', /it goes into a later auction \(usually the next one\)/.test(help) && /Every truck is sold under the hammer, or not at all/.test(help) && /passed in/.test(help));
ok('help and summary agree on risk', /until your collection window ends/.test(terms) && /from the end of your collection window/.test(help));
ok('claims: longer window for title-type problems', /within 30 days of handover/.test(terms));
ok('seller: can pursue a non-paying buyer after 30 days', /you may pursue them yourself/.test(JSON.stringify(SELLER_AGREEMENT)));


// How bidders pay can be switched: a card on file and a hold when you win (the default, like Truck Dealers Australia),
// no deposit and no card (like Turners), or a bidding deposit. Each shows only its own words.
const T = (mode, auction) => JSON.stringify(fillLegal({ TERMS, HELP, PRIVACY, WEBSITE_TERMS }, { fees: mode ? { pay_mode: mode } : {}, ...(auction ? { auction } : {}) }));
const tr = T('transfer'), dp = T('deposit'), hd = T(null);
ok('modes: no marker is left on any page', [tr, dp, hd, T('transfer', { format: 'live' })].every((x) => !/\[\[[a-z|]+\]\]/.test(x)));
ok('modes: the default is the card hold', hd === T('hold') && hd.includes('a credit or debit card saved in your account') && !/bidding deposit/i.test(hd) && !/Do I need a deposit or a card to bid\?/.test(hd), (hd.match(/.{60}bidding deposit.{40}/i) || [''])[0]);
ok('modes: no deposit and no card says neither', !/bidding deposit/i.test(tr) && !/Bidding deposit/.test(tr) && !/a hold on your card/.test(tr), (tr.match(/.{60}(bidding deposit|a hold on your card).{40}/i) || [''])[0]);
ok('no deposit: a verified mobile and ID is enough', tr.includes('To bid you need a verified mobile and a verified ID') && tr.includes('Do I need a deposit or a card to bid?'));
ok('no deposit: pay in full by transfer, lender can pay', tr.includes('pay the full amount by PayID or bank transfer within 3 business days') && tr.includes('Your lender can pay us directly'));
ok('no deposit: a non-payer is banned and can’t come back', tr.includes('we close your account for bidding') && tr.includes('you can’t open a new account') && tr.includes('If an account is closed for not paying'));
ok('no deposit: no fee for not paying, shortfall capped at actual loss', tr.includes('There’s no cancellation fee') && tr.includes('won’t claim more than our and the seller’s actual loss'));
ok('deposit: its own words only when switched on', dp.includes('Bidding deposit: before you bid') && dp.includes('What is the bidding deposit?') && !dp.includes('Do I need a deposit or a card to bid?'));
ok('both: the ban and the one-way code', dp.includes('we close your account for bidding') && dp.includes('one-way code'));
ok('both: never "non-refundable" or "no warranty"', !/non-refundable|no warranty/i.test(tr + dp));
const ids = (doc) => fillLegal(doc, {}).map(([id]) => id);
ok('modes: only the deposit mode has the deposit help section', !ids(HELP).includes('h-deposit') && !fillLegal(HELP, { fees: { pay_mode: 'transfer' } }).some(([id]) => id === 'h-deposit') && fillLegal(HELP, { fees: { pay_mode: 'deposit' } }).some(([id]) => id === 'h-deposit') && ids(TERMS).length === TERMS.length);

// The card hold (migration 40): a card to bid, nothing charged to bid, a hold when you win, released when the transfer
// clears, taken (and taken off what's owed) if it's still unpaid 6 days on, kept (half to the seller) only if the buyer
// doesn't pay, and never a cancellation fee as well. Pay by transfer; the card is only for the hold.
ok('hold: a card to bid, and nothing charged to bid', hd.includes('save a credit or debit card in your account (section 8)') && hd.includes('Nothing is charged to your card to bid') && hd.includes('not a prepaid or gift card'));
ok('hold: how much is held follows the settings, never more than the invoice', hd.includes('put a hold on your card for $1,000 ($5,000 if the price is $100,000 or more), never more than your invoice')
  && T(null).includes('A hold isn’t a payment') && JSON.stringify(fillLegal(TERMS, { fees: { hold_amount: 1500, hold_high: 0 } })).includes('put a hold on your card for $1,500, never more than your invoice'));
ok('hold: released when the payment clears; taken just before it lapses if still unpaid, and taken off what’s owed', hd.includes('When your payment clears, we release the hold straight away') && hd.includes('if you still haven’t paid when it’s about to lapse, we take the held amount, and it comes off what you owe; the rest is still due by the due date'));
ok('hold: kept only if the buyer doesn’t pay, half to the seller, never a fee as well; otherwise released or refunded in full', hd.includes('it’s the held amount or nothing, never both') && hd.includes('half of it goes to the seller')
  && hd.includes('we release the hold, or refund what we took to your card, in full') && /we pay you half of it/.test(JSON.stringify(SELLER_AGREEMENT)));
ok('hold: payment by transfer only, the card only for the hold, no surcharge', hd.includes('We don’t take payment by card (your card is only for the hold), cash or cheque.') && hd.includes('There’s no surcharge or payment fee. You pay by PayID or bank transfer; your card is only for the hold') && !hd.includes('We don’t accept cards, cash or cheques'));
ok('hold: the privacy policy says Stripe holds the card, and what we keep', hd.includes('Your card is held by Stripe, our payment provider, never by Super Trucker') && hd.includes('Stripe for your card and the holds on it') && !hd.includes('We don’t take cards.'));
ok('hold: help answers why a card, paying, and not paying', ['Why do I need a card to bid?', 'How do I pay for a truck I win?', 'What if I don’t pay?'].every((q) => hd.includes(q)) && hd.includes('we take the amount held on your card, cancel the sale'));

// Signing up the way Truck Dealers Australia does (18+, one registration, not bankrupt or insolvent, a card), plus the
// licence or passport photo Queensland requires before anyone bids (MDCA Regulation s 28(4)(b)); no selfie
ok('sign-up: their eligibility rules, and the evidence of identity the law needs, with no selfie', hd.includes('You must be 18 or over and not an undischarged bankrupt')
  && hd.includes('a business mustn’t bid while it’s insolvent or under external administration') && hd.includes('Queensland law lets the auctioneer register you only once you’ve shown evidence of your identity')
  && hd.includes('your identity with a photo of your driver licence or passport, through Stripe Identity') && !/and a selfie/.test(hd + tr + dp), (hd + tr + dp).match(/.{60}and a selfie.{20}/)?.[0]);

// The weekly auction (migration 40), the default: timed, Monday to Thursday, late bids extend, bids withdrawable until
// the close (the hammer), "Next bid meets reserve", the estimate optional, the auctioneer named on every listing.
const live = T(null, { format: 'live' });
ok('weekly: the default format, with its days and times from the settings', hd.includes('Every truck is sold in our <b>weekly online auction</b>') && hd.includes('bidding opens Monday at 11am and closes Thursday from 8pm, Brisbane time')
  && T(null, { weekly: { open_day: 2, open_time: '09:30', close_day: 5, close_time: '19:00' } }).includes('bidding opens Tuesday at 9:30am and closes Friday from 7pm, Brisbane time'));
ok('weekly: the rules have their own anchor; the live room’s are gone', hd.includes('id=\\"t-weekly\\"') && !hd.includes('id=\\"t-live\\"') && live.includes('id=\\"t-live\\"') && !live.includes('id=\\"t-weekly\\"'));
ok('weekly: a late bid extends the close, the close is the hammer', hd.includes('A bid in the last 10 minutes before a truck closes moves its close to 10 minutes after that bid, and again for every later bid') && hd.includes('When bidding on a truck closes, the hammer falls'));
ok('weekly: a bid can be withdrawn until the close, and a late withdrawal extends it (SGA s 59)', hd.includes('You can withdraw a bid until the hammer falls, that is, until bidding on the truck closes') && hd.includes('a withdrawal in the last 10 minutes extends the close as a late bid does'));
ok('weekly: “Next bid meets reserve”, never the reserve', hd.includes('“Next bid meets reserve” when a bid of the next amount would reach it; it never shows the reserve itself'));
ok('weekly: the estimate is optional, and one that is shown keeps its rules', hd.includes('A listing may show an auction estimate. Where it does, the estimate is our opinion, made with reasonable care') && hd.includes('we keep a written record of that basis') && !hd.includes('Every listing has an <b>auction estimate</b>'));
ok('weekly: the auctioneer is named on every listing for the whole auction (Reg s 12); in the live format, in the room', hd.includes('The auctioneer’s name is shown on the listing of every truck in the auction, for the whole auction') && live.includes('The auctioneer’s name is shown in the live room for the whole auction'));
ok('weekly: a correction keeps 24 hours of bidding; an outage extends the close', hd.includes('a corrected vehicle always has at least 24 hours of bidding left after the change') && hd.includes('the auctioneer extends the close of the vehicles affected'));
ok('weekly: no live room words (floor bids, countdown, early bids) in the weekly documents', !/floor bids|countdown|Early bids:|live room|in the room or by phone/i.test(JSON.stringify(fillLegal({ TERMS, HELP }, {}))), (JSON.stringify(fillLegal({ TERMS, HELP }, {})).match(/.{60}(floor bids|countdown|Early bids:|live room|in the room or by phone).{40}/i) || [''])[0]);
ok('weekly: help answers when bidding closes, withdrawing and how it works', ['When does bidding close?', 'Can I withdraw a bid?', 'How do your auctions work?'].every((q) => hd.includes(q)) && !hd.includes('How do live auctions work?') && live.includes('How do live auctions work?'));


// Values from settings can't add markup to the HTML copy, and plain-text copy keeps them as typed
const evil = { fees: {}, business: { licences: { QLD: '<img src=x onerror=alert(1)> "A&B"' } } };
const t1 = JSON.stringify(fillLegal(TERMS, evil));
ok('security: settings values are escaped in the Terms', !t1.includes('<img') && t1.includes('&lt;img src=x onerror=alert(1)&gt; &quot;A&amp;B&quot;'));
const p1 = JSON.stringify(fillLegal(PRIVACY, { fees: {} }, { text: true }));
ok('security: plain-text copy is filled as typed and still valid', !/\{\{\w+\}\}/.test(p1) && JSON.parse(p1).length === PRIVACY.filter(([t]) => !/^\[\[/.test(t)).length + 1);

// Super Trucker: viewing by appointment, collecting it from the seller, and every sale going through us
{
  const t = JSON.stringify(fillLegal({ TERMS, HELP, PRIVACY, SELLER_AGREEMENT, WEBSITE_TERMS }, { selling: { pre_inspection_fee: 249 } }));
  const seller = JSON.stringify(SELLER_AGREEMENT), privacy = JSON.stringify(PRIVACY), web = JSON.stringify(WEBSITE_TERMS);
  ok('nothing of the depot way is left in any document', !/our depot|transport partner|to our depot|at the depot|the depot’s|No viewings|no viewings or test drives|buyers never visit/i.test(t), (t.match(/.{50}(our depot|transport partner|to our depot|at the depot|the depot’s|No viewings|no viewings or test drives|buyers never visit).{50}/i) || [''])[0]);
  ok('viewing: by appointment, for verified members, the address only on a booking', /in person, by appointment, where it’s kept/.test(terms) && /Viewings are for verified members/.test(terms) && /We agree a time with the owner and send you the address/.test(terms) && /No booking, no visit/.test(terms));
  ok('viewing: looking and listening only; the yard is the owner’s workplace, and we are not there', /There’s no road test, and nothing is taken apart/.test(terms) && /Nobody from Super Trucker is there/.test(terms) && /follow the site’s rules/.test(terms));
  ok('viewing: what an owner says isn’t the listing; ask us to confirm it in writing', /What an owner tells you at a viewing isn’t part of the listing/.test(terms) && /ask us to confirm it in writing before the auction/.test(terms) && /if you tell a visitor something that isn’t in the listing, tell us too/.test(seller));
  ok('viewing: the listing says when an owner can’t host one', /Some owners can’t host viewings/.test(terms) && /If you can’t host viewings at all, tell us before it’s listed/.test(seller));
  ok('we list without visiting, and nothing says we inspect it to list it', /We list a vehicle without visiting it/.test(terms) && /We list your vehicle without visiting it/.test(seller) && !/we (walk around|inspect|photograph|visit) (it|the vehicle|every)/i.test(t));
  ok('introductions (buyers): no dealing direct; our premium on a sale around us; collected once', terms.includes('id=\\"t-intro\\"') && /you won’t make the owner an offer or ask them to deal direct/.test(terms)
    && /you pay us the buyer’s premium we would have earned on the price you paid/.test(terms) && /That is what we lose when a sale we set up goes around us, and no more/.test(terms) && /We collect it once: from you or from the owner/.test(terms) && /Every sale goes through us/.test(terms));
  ok('introductions (sellers): exclusive while the appointment lasts, then buyers we introduced', /For as long as your appointment lasts \(section 1\), including any notice period, only we sell the vehicle/.test(seller) && /by you or anyone else, to anyone, you pay us an amount equal to the buyer’s premium we would have earned on the actual sale price/.test(seller) && /It’s the commission set out in Part 6 of your appointment/.test(seller)
    && /anyone we named to you in writing \(every viewing and collection we book names the visitor\), anyone who bid on it with us/.test(seller) && /say no and tell us the same day/.test(seller));
  ok('introductions: proportionate, paid once, and a clean withdrawal costs only the withdrawal fee', /what we lose when a sale we advertised, checked and set up goes around us, and no more/.test(seller) && /We don’t also collect it from the buyer/.test(seller) && /you pay only the withdrawal fee/.test(seller));
  ok('introductions: the tail follows the setting in every document', t.includes('within 90 days after') && JSON.stringify(fillLegal({ TERMS, SELLER_AGREEMENT }, { auction: { exclusivity_days: 60 } })).includes('For 60 days after your appointment ends, however it ends') && legalValues({}).EXCLUSIVITY_DAYS === '90');
  ok('the address: suburb on the listing, street only for a booked viewing or a confirmed collection (every document)', /The street address isn’t published/.test(terms) && /it shows your suburb, not your street/.test(seller)
    && /only to a verified member whose viewing we’ve booked and to the buyer whose collection time is confirmed/.test(privacy) && /We tell the owner the name of whoever is coming/.test(privacy) && /We never give either side the other’s phone, email or home address/.test(privacy));
  ok('website terms: an address is for its viewing or sale only; no sales around us', /for anything other than the viewing or sale they were given for/.test(web) && /don’t arrange to buy or sell a vehicle listed with us outside Super Trucker to avoid our fees/.test(web));
  const one = JSON.stringify(fillLegal({ TERMS, HELP, SELLER_AGREEMENT }, { fees: { premium_rate: 0.06, premium_rate_high: 0, premium_tier: 0, premium_min: 140, admin_fee: 0 } }));
  ok('fees: one rate with its floor, GST on the premium, and nothing for transport or admin', one.includes('A buyer’s premium of 6% of the price (at least $140), plus GST on the premium. No surcharge, payment fee or transport charge.') && /Nothing is added for transport/.test(terms)
    && one.includes('There’s no admin or documentation fee.') && !/admin fee of \$0|Admin fee: \$0/.test(one) && !one.includes('whole winning bid'));
  ok('fees: by default Truck Dealers Australia’s premium (13.5% to $40,000, 9.9% of the whole bid above) and $300 admin fee, GST on both', t.includes('A buyer’s premium of 13.5% of the price (9.9% of the whole price if it’s over $40,000) and an admin fee of $300 per truck, plus GST on both.')
    && t.includes('a winning bid of $40,000 pays 13.5% ($5,400), and one of $43,000 pays 9.9% of the whole bid ($4,257)') && t.includes('Admin fee: $300 per truck, plus GST.')
    && t.includes('a buyer’s premium of 13.5% of the price (9.9% of the whole price if it’s over $40,000) and an admin fee of $300 per truck, plus GST on both, and to bidders being told about it'));
  ok('fees: an admin fee that includes GST says so', JSON.stringify(fillLegal(TERMS, { fees: { premium_rate_high: 0, admin_fee: 55, admin_gst: false } })).includes('13.5% of the price and an admin fee of $55 per truck (including GST), plus GST on the premium'));
  ok('fees: the seller agrees in writing to the premium being charged and shown', /you agree in writing to us charging the buyer a buyer’s premium/.test(seller) && /The seller has agreed in writing to us charging it/.test(terms));
  ok('collection: from where it is kept, after payment and the notice of disposal, with a release code', /Collecting it from where it’s kept/.test(terms) && /We agree it with the seller and send you the address and a 6-digit release code/.test(terms)
    && /The seller hands over the vehicle only when the release code works/.test(terms) && /The vehicle is handed over only once the buyer has paid us in full/.test(seller));
  ok('handover: check it first; the code is the sign-off; something wrong means no code and a full refund', /check the vehicle against the listing before you give the release code/.test(terms) && /The code is your sign-off/.test(terms)
    && /don’t give the code: call us from the yard. You choose: go ahead, or cancel the sale for a full refund/.test(terms) && /If the code doesn’t work, don’t hand it over: call us/.test(seller));
  ok('handover: nobody pays the seller, and the seller takes money from nobody', /Never pay the seller anything/.test(terms) && /Never accept money from anyone for it/.test(seller) && /Pay Super Trucker only, never the seller/.test(terms));
  ok('risk: with the seller until the handover; the money in trust is the buyer’s protection', /Until then the vehicle is in the seller’s hands and at the seller’s risk/.test(terms) && /We never have the vehicle/.test(terms)
    && /we hold your money in trust until the handover is done and your claim window has closed/.test(terms) && /The vehicle stays at your risk, and insured by you, until the handover is recorded/.test(seller));
  ok('unregistered: leaves on a carrier or float, or under a permit number recorded at the handover (both documents)', /whose number the seller records on the handover page before the keys change hands/.test(terms) && /an offence by whoever permits it as well as whoever drives it/.test(terms)
    && /the handover page won’t complete without one of those/.test(seller) && /A written-off vehicle can’t be driven away at all/.test(terms));
  ok('permits: each state’s is named for what it is', /Queensland’s unregistered vehicle permit/.test(terms) && /New South Wales issues one at a service centre, not online/.test(terms) && /Western Australia’s temporary movement permit lasts 48 hours/.test(terms) && /not simply to drive it home/.test(terms));
  ok('certificates: Queensland heavy and light, the New South Wales plates rule, Western Australia', /over 4\.5 tonnes GVM is transferred on a current certificate of inspection/.test(terms) && /the law doesn’t let a vehicle be auctioned with its plates on unless a current inspection report \(issued in the 42 days before\) is shown with it/.test(terms)
    && /first issued or renewed in the 90 days before the auction/.test(terms) && /the listing says why it has none/.test(terms) && /Western Australia<\/b>: nothing more is needed/.test(terms)
    && /a certificate of inspection for a vehicle over 4\.5 tonnes GVM/.test(seller) && /otherwise you hand the plates in and it’s sold unregistered/.test(seller));
  ok('statutory warranty: we never give one; none applies at auction in our three states; trade owners kept off', /we never give a statutory warranty or take on a dealer’s duty to repair/.test(terms) && /says that none applies to the sale/.test(terms)
    && /none applies in Queensland \(a commercial vehicle, and a vehicle sold on consignment for an owner who isn’t a motor dealer, are both excluded\)/.test(terms) && /in Western Australia, a vehicle whose owner bought it to resell/.test(terms)
    && /you didn’t buy this vehicle to resell it, unless you’ve told us/.test(seller) && /We don’t list a vehicle that would carry one/.test(terms));
  ok('a goods vehicle is covered by the ACL at any price, and the auction rule is the same', /a truck bought to carry goods on public roads is covered by the Australian Consumer Law at any price/.test(terms));
  ok('never sold after the auction (terms, agreement, help)', terms.includes('id=\\"t-after\\"') && /Nothing is sold after the auction/.test(terms) && /We don’t sell trucks by private treaty after an auction/.test(seller) && /Can I buy a truck after the auction\?/.test(help)
    && !/offer page|cooling-off period your state gives|sign an offer/.test(t));
  ok('a listed truck is parked, not worked', /A listed truck is parked, not worked/.test(terms) && /A listed vehicle is parked, not worked/.test(seller));
  ok('inspection: two ways, yourself or our mobile mechanic; the fee, the limits, the faults on the listing, the refund rule and due care',
    /two ways to inspect a truck before you bid: inspect it yourself/.test(terms) && /send our mobile mechanic/.test(terms) && /id=\\"t-mechanic\\"/.test(terms) && /\{\{MECHANIC_FEE\}\} including GST/.test(terms)
    && /There’s no road test, nothing is taken apart, and it isn’t a safety certificate or a certificate of inspection/.test(terms) && /mechanic’s opinion of the truck on the day/.test(terms)
    && /anything that needs attention is added to the listing’s damage and wear for every bidder/.test(terms) && /full refund if you cancel more than 24 hours before the booked time/.test(terms)
    && /due care and skill/.test(terms) && /ordinarily acquired for personal, domestic or household use/.test(terms) && /How does your mobile mechanic work\?/.test(help) && /Without a hoist/.test(help)
    && legalValues({ selling: { mechanic_fee: 495 } }).MECHANIC_FEE === '$495' && legalValues({}).MECHANIC_FEE === '$495');
  ok('pre-inspection: fee from the proceeds, only if it sells', t.includes('$249 including GST') && /only if it sells|nothing to pay/.test(t));
  ok('big payments: check the bank’s limit before the auction', /check your bank’s daily transfer limit before the auction/.test(terms) && /Will my bank let it through\?/.test(help));
  ok('the seller sends the photos and walkaround video, and gives a mechanic access', /Photos and video: send us the photos/.test(seller) && /walkaround video/.test(seller) && /A bidder may also book our mobile mechanic: give the mechanic access/.test(seller) && /We tell you what they find/.test(seller));
  ok('where our messages come from follows the site address', t.includes('Our emails come from @tyrebiter.com.au') && legalValues({}).DOMAIN === 'tyrebiter.com.au' && !/privacy@/.test(t));
  ok('the states we sell in follow the setting (Queensland first)', t.includes('in Queensland.') && legalValues({}).SELL_STATES === 'Queensland' && legalValues({ selling: { states: ['QLD', 'NSW', 'WA'] } }).SELL_STATES === 'Queensland, New South Wales and Western Australia' && legalValues({ selling: { states: ['QLD', 'VIC'] } }).SELL_STATES === 'Queensland and Victoria');
  ok('settled: no lawyer or accountant placeholders left in any document', !/LAWYER|ACCOUNTANT|\[STATE\]|TRUST ACCOUNT|TO CONFIRM/.test(t), (t.match(/.{40}(LAWYER|ACCOUNTANT|\[STATE\]|TO CONFIRM).{40}/) || [''])[0]);
  ok('settled: Queensland law governs the terms, the agreement and the website terms', /governed by the laws of Queensland/.test(terms) && /governed by the laws of Queensland/.test(seller) && /governed by the laws of Queensland/.test(web));
  ok('settled: selling for an owner the listing doesn’t name, and what we answer for', /the law allows an agent to contract for an owner it doesn’t name/.test(terms) && /If the owner doesn’t complete a sale through no fault of yours, we refund everything you paid/.test(terms) && /where a state’s law puts the owner’s name on your sale paperwork \(Queensland does\)/.test(terms));
  ok('settled: money is held in our trust account (both documents)', /paid into our trust account and held there for the seller/.test(terms) && /Sale money is held in our trust account for you/.test(seller) && /Agents Financial Administration Act 2014/.test(seller));
  ok('settled: GST through Subdivision 153-B', /Subdivision 153-B of the GST Act applies to the sale/.test(seller) && /we issue the buyer’s tax invoice in our name/.test(seller));
  ok('settled: the appointment on Queensland’s Form 9, 90 days, either side may end it on 30 days’ written notice (s 82(1)(i))', /Annexure A to your appointment of Super Trucker on Queensland’s approved form \(Form 9, under the Motor Dealers and Chattel Auctioneers Act 2014\)/.test(seller)
    && /consignment appointment the motor dealer law requires/.test(seller) && /It’s a single appointment for 90 days from the day you sign/.test(seller) && /Either of us can end it sooner by giving the other at least 30 days’ written notice/.test(seller)
    && /countersigns it, and we email you a signed copy before we act on it/.test(seller));
  ok('settled: ending with notice is free and waits 30 days; withdrawing after listing ends it at once with the fee', /<b>Ending it with notice\.<\/b> Either of us can end your appointment by giving the other at least 30 days’ written notice, as Part 4 of your appointment says, with no fee/.test(seller)
    && /It ends 30 days after the notice is given, and until then it carries on as agreed: if the vehicle is in an auction before that day, it stays in it and can sell; an auction after that day doesn’t go ahead/.test(seller)
    && /we agree to end your appointment straight away and take the vehicle out of the auction/.test(seller));
  ok('settled: the introduction fee is worked out only on the actual sale price (s 87)', /worked out only on the price the vehicle actually sold for/.test(seller) && !/low end of our estimate\), within 7 days/.test(seller));
  ok('help: what Form 9 is, and how to end the appointment', /What’s the appointment form \(Form 9\)\?/.test(t) && /independent legal advice before signing/.test(t) && /Can I end my appointment\?/.test(t));
  ok('settled: uncollected goods laws named for our three states', /Disposal of Uncollected Goods Act 1967 in Queensland/.test(terms) && /Uncollected Goods Act 1995 in New South Wales/.test(terms) && /Disposal of Uncollected Goods Act 1970 in Western Australia/.test(terms));
  ok('dealers: one transfer for several invoices', /several invoices with one transfer/.test(t));
}

// live auctions, tenders and BPAY: the wording matches the engine
ok('live: the terms explain live auctions, with an anchor the room links to', terms.includes('id=\\"t-live\\"') && /auctioneer decides/.test(terms) && /floor bids/.test(terms), '');
ok('live: the page counts; the room shows the photos and the seller’s video, no stream', /The price and countdown on the page are what count; delays in your own connection are your risk/.test(terms) && /the room shows its photos and the seller’s walkaround video/.test(terms) && !/stream/i.test(terms));
ok('live: the auction’s conditions are read and accepted on entering the room, and recorded', /you read the auction’s conditions \(the key points of these terms\) and accept them once, on entering; we record that you did/.test(terms));
ok('live: the passed-in highest bidder hears from one of our sales consultants; in the auction, only the hammer sells', /If you were the highest bidder, one of our sales consultants will be in touch about it, including whether it’ll be offered at a later auction/.test(terms) && /a vehicle offered in the live auction is sold only under the hammer, or not at all/.test(terms));
ok('live: a vehicle not offered before the sale finishes is passed in, not sold', /that vehicle is passed in, not sold: its early bids lapse/.test(terms));
// live auctions only: every sale under the hammer, an estimate on every listing, bids withdrawable until the hammer falls
{
  const tt = JSON.stringify(fillLegal({ TERMS, HELP, SELLER_AGREEMENT }, {}));
  ok('live only: no tenders, Buy Now, offers or referrals anywhere', !/\btenders?\b|Buy Now|Make an Offer|offers open|referral period|referred bid/i.test(tt), (tt.match(/.{40}(\btenders?\b|Buy Now|Make an Offer|offers open|referral period|referred bid).{40}/i) || [''])[0]);
  ok('live only: every truck in a live auction, sold under the hammer', /Every truck is sold in a <b>live online auction<\/b>/.test(terms) && /a vehicle offered in the live auction is sold only under the hammer, or not at all/.test(terms));
  ok('live only: below the reserve it is passed in, nobody owes anything', /the vehicle is <b>passed in<\/b>: it isn’t sold, and neither you nor the seller owes anything/.test(terms));
  ok('live only: a bid can be withdrawn until the hammer falls (terms and help)', /You can withdraw a bid until the hammer falls/.test(terms) && /Once the hammer falls on your bid, the sale is made/.test(terms) && /Can I withdraw a bid\?/.test(help) && !/Bids can’t be withdrawn/.test(tt));
  ok('estimate: what it is, its basis kept, the reserve never above the low end, at most 25% wide', /The auction estimate is our opinion, made with reasonable care/.test(terms) && /we keep a written record of that basis/.test(terms) && /reserve is never above the estimate’s low end/.test(terms) && /never more than 25% wide/.test(terms));
  ok('estimate: agreed with the seller, reserve no higher than its low end', /we agree an auction estimate with you/.test(JSON.stringify(SELLER_AGREEMENT)) && /it can’t be above the estimate’s low end/.test(JSON.stringify(SELLER_AGREEMENT)));
  ok('no vendor bids, ever (terms and agreement)', /we never bid on a seller’s behalf \(there are no vendor bids\)/.test(terms) && /we never bid on your behalf/.test(JSON.stringify(SELLER_AGREEMENT)));
  ok('the seller lowers the reserve until the hammer falls, never raises it', /lower or remove the reserve at any time until the hammer falls/.test(JSON.stringify(SELLER_AGREEMENT)) && /The seller may lower or remove the reserve until the hammer falls, never raise it/.test(terms));
  ok('remote: we list without visiting; seller content is labelled and passed on', /We list a vehicle without visiting it/.test(terms) && /We don’t adopt it as our own statement/.test(terms) && /We list your vehicle without visiting it/.test(JSON.stringify(SELLER_AGREEMENT)));
  ok('remote: the seller promises recent, unedited photos and video of this vehicle', /taken by you for this listing in the last 14 days/.test(JSON.stringify(SELLER_AGREEMENT)));
  ok('only registered bidders, the auctioneer named for the whole auction', /Only registered bidders can bid/.test(terms) && JSON.stringify(fillLegal(TERMS, { auction: { format: 'live' } })).includes('The auctioneer’s name is shown in the live room for the whole auction'));
  ok('every sale is a sale by auction under the ACL, whoever the seller is', /“sale by auction” under the Australian Consumer Law/.test(terms) && /sections 51 to 53/.test(terms) && /sections 54 to 59/.test(terms));
}
ok('bpay: CRN explained, never cards for payment', /Customer Reference Number \(CRN\)/.test(terms) && tr.includes('We don’t accept cards, cash or cheques') && hd.includes('We don’t take payment by card (your card is only for the hold), cash or cheque'));
ok('help: live auctions, the estimate, withdrawing, passed in, calendar, results and BPAY answered', ['How do live auctions work?', 'What’s the auction estimate?', 'Can I withdraw a bid?', 'What does “passed in” mean?', 'Where can I see what’s coming up?', 'Can I see what vehicles sold for?', 'Can I pay by BPAY?', 'Can I lower my reserve during the auction?'].every((q) => JSON.stringify(HELP).includes(q)));
ok('seller agreement: its last line carries its version (the label on the signed copy)', JSON.stringify(SELLER_AGREEMENT).includes(`${SELLER_AGREEMENT_VERSION_LABEL}.`), SELLER_AGREEMENT_VERSION_LABEL);
ok('seller agreement: our auction, by a licensed auctioneer, in the format that runs', JSON.stringify(fillLegal(SELLER_AGREEMENT, {})).includes('sell the vehicle in our weekly online auction, conducted by a licensed auctioneer') && JSON.stringify(fillLegal(SELLER_AGREEMENT, { auction: { format: 'live' } })).includes('sell the vehicle in our live online auction, conducted by a licensed auctioneer'));
{
  // a vehicle that didn't sell goes into the next live auction for its state (never sold afterwards, in any state), unless
  // the seller says no: free until it's listed; the state's rules and the 90-day authority checked for the new auction
  const sa = JSON.stringify(SELLER_AGREEMENT);
  ok('relist: offered again at the next auction, unless the seller says no', /We offer it again at our next auction unless you tell us not to \(section 12\)/.test(sa) && /If it isn’t sold, we offer it again at our next auction for your state, while your appointment lasts/.test(sa));
  ok('relist: saying no is free until it is listed; after that it is a withdrawal', /tell us before it’s listed, from your seller dashboard or by calling us. There’s no fee, and the vehicle stays yours/.test(sa) && /taking it out is a withdrawal \(section 8\)/.test(sa));
  ok('relist: fresh checks, the state’s certificate rules for the new date, and a new signature after 90 days', /fresh PPSR search and listing check, set a fresh estimate with you/.test(sa) && /New South Wales inspection report must be no more than 42 days old at the auction/.test(sa) && /you sign a new appointment for it/.test(sa));
  ok('relist: help for sellers and buyers says the same', /We offer it again at our next auction for your state/.test(help) && /it goes into a later auction \(usually the next one\), and its bidders and watchers hear when it’s back/.test(help));
}
{
  // trucks are never sold after the auction (migration 36): the documents say so, and the versions moved
  const sa = JSON.stringify(SELLER_AGREEMENT);
  ok('after: to sell on the day the seller lowers the reserve, by phone if need be', JSON.stringify(fillLegal(SELLER_AGREEMENT, { auction: { format: 'live' } })).includes('lower your reserve before the hammer falls (section 4): our auctioneer can take your instruction by phone while it’s up')
    && JSON.stringify(fillLegal(SELLER_AGREEMENT, {})).includes('lower your reserve before the hammer falls (section 4): our auctioneer can take your instruction by phone before bidding closes'));
  ok("Western Australia's prescribed consignment contract", /Schedule 4 terms of the Motor Vehicle Dealers \(Sales\) Regulations 1974/.test(sa));
  ok('seller: told up front we never give a statutory warranty, and to say if they are in the trade', /We never give a statutory warranty, so we don’t list a vehicle that would carry one: tell us if you’re a motor dealer, or if you bought this vehicle to resell it/.test(sa));
  ok('new versions: the Terms and the seller agreement for the weekly auction and the card hold (2 December 2026); the website terms for our ads (6 December 2026)', /This version: 2 December 2026/.test(terms) && SELLER_AGREEMENT_VERSION_LABEL === 'Version 2 December 2026' && /Version 2 December 2026\.$/.test(SELLER_AGREEMENT.at(-1)[2].at(-1)) && /This version: 6 December 2026/.test(JSON.stringify(WEBSITE_TERMS)));
}

{
  // No "[LAWYER ...]" placeholders anywhere: every position is settled from the primary source and recorded in
  // docs/legal-basis.md, which the lawyer reads beside the finished wording. A placeholder means a position we never
  // settled, and it would ship to members as a square-bracketed note.
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = new URL('../../', import.meta.url).pathname;
  const skip = new Set(['node_modules', '.next', '.git', 'dist', 'ios', 'android', 'coverage']);
  const found = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(ts|tsx|sql|md)$/.test(e.name)) continue;
      const text = fs.readFileSync(p, 'utf8');
      // the test's own description of the rule doesn't count
      if (p.endsWith('tests/unit/legal.test.mjs')) continue;
      if (/\[LAWYER/i.test(text)) found.push(p.slice(root.length));
    }
  };
  for (const d of ['src', 'supabase', 'docs', 'mobile/src', 'mobile/store']) {
    const full = path.join(root, d);
    if (fs.existsSync(full)) walk(full);
  }
  ok('no "[LAWYER ...]" placeholders: every position is settled and in docs/legal-basis.md', found.length === 0, found.join(', '));
  const reg = fs.readFileSync(path.join(root, 'docs/legal-basis.md'), 'utf8');
  ok('register: the comparison rate warning is prescribed, with its regulation', /reg 99 \("Warnings about comparison rate"\)/.test(reg) && /National Consumer Credit Protection Regulations 2010/.test(reg));
  ok('register: the Super Trucker positions are recorded with their sources', /## 15\. Trucks are never sold after the auction/.test(reg) && /Australian Consumer Law s 3\(1\)/.test(reg)
    && /## 16\. Viewings and introductions/.test(reg) && /Paciocco v Australia and New Zealand Banking Group Ltd \[2016\] HCA 28/.test(reg)
    && /Motor Dealers and Repairers Act 2013 \(NSW\) ss 55-59/.test(reg) && /Motor Dealers and Repairers Regulation 2025 \(NSW\) cl 55/.test(reg)
    && /Motor Vehicle Dealers \(Prescribed Vehicles\) Regulations 1974 \(WA\) r 3/.test(reg) && /Auction Sales Act 1973/.test(reg)
    && /certificate of inspection/.test(reg) && /SMS Sender ID Register/.test(reg));
  ok('register: the Form 9 appointment, the 30-day notice, and why Form 12 doesn\'t apply, with their sections', /## 20\. The seller's appointment on Form 9 \(Queensland\)/.test(reg)
    && /s 82\(1\)\(i\)/.test(reg) && /s 84\(2\)/.test(reg) && /s 87\(2\)/.test(reg) && /Acts Interpretation Act 1954 \(Qld\) s 48A/.test(reg) && /Electronic Transactions \(Queensland\) Act 2001 s 14/.test(reg)
    && /Form 12 doesn't apply to our truck auctions/.test(reg) && /ss 98 \(definition of used motor vehicle, para \(b\)\), 100\(2\)\(a\)-\(b\), 102; Schedule 1 ss 1 \(commercial vehicle\), 3 \(warranted vehicle\), 6/.test(reg)
    && /MDCA Act s 11 \(meaning of in charge\), ss 51-55/.test(reg));
  ok('register: the weekly auction, the fees and the card hold, with their sources (section 21)', /## 21\. The weekly online auction, Truck Dealers Australia's fees and the card hold/.test(reg)
    && /MDCA Regulation 2014 \(Qld\) s 28\(2\), \(4\)\(b\)/.test(reg) && /SGA \(Qld\) s 59/.test(reg) && /Visa merchant-initiated holds shortened to 5 days/.test(reg)
    && /We don't charge their flat \$5,000 cancellation fee/.test(reg) && /docs\.stripe\.com\/payments\/place-a-hold-on-a-payment-method/.test(reg));
  ok('register: every truck sold unregistered, with the Queensland sources (section 22)', /## 22\. Every truck sold unregistered/.test(reg)
    && /no longer required before offering a registered vehicle for sale/.test(reg) && /qld\.gov\.au\/transport\/buying\/rules\/selling/.test(reg)
    && /`lot_unregistered_rule`/.test(reg) && /re-register/.test(reg));
  ok('register: the creator programme, with its tax and privacy sources (section 23)', /## 23\. The creator programme/.test(reg)
    && /Recipient Created Tax Invoice Determination 2023 \(F2023L00785\) ss 6\(2\), 7\(b\), 8/.test(reg) && /Taxation Administration Act 1953 \(Cth\) Sch 1 s 12-190/.test(reg)
    && /APP 6\.2\(a\)/.test(reg) && /Corporations\s+Act 2001 s 113\(1\)/.test(reg) && /`creator_claim`/.test(reg) && /`admin_creator_pay`/.test(reg));
  const pv = JSON.stringify(PRIVACY), hp = JSON.stringify(HELP);
  ok("privacy: creator links explained, and a creator never gets the buyer's name", /Creator links/.test(pv) && /never your name, contact details or anything else about you/.test(pv));
  ok("help: creators are paid, their posts are ads, and it doesn't change what you pay", /Do creators get paid to post about Super Trucker\?/.test(hp) && /marked as ads/.test(hp) && /doesn’t change what you pay/.test(hp));
  ok('register: advertising we place ourselves, with its sources (section 24)', /## 24\. Advertising we place ourselves/.test(reg)
    && /AANA Code of Ethics cl 2\.7/.test(reg) && /Google Inc v ACCC \[2013\] HCA 1/.test(reg) && /ACL s 209/.test(reg)
    && /Public Health \(Tobacco and Other Products\) Act 2023 \(Cth\) Part 2\.2/.test(reg) && /`admin_ad_save`/.test(reg) && /`adFreePath`/.test(reg)
    && /Privacy Amendment \(Personal Data Protection\) Bill 2026, exposure draft/.test(reg) && /hcourt\.gov\.au\/sites\/default\/files\/eresources\/2013\/HCA\/1\.pdf/.test(reg));
  ok('privacy: our ads set no cookies, aren\'t chosen by anything about you, and advertisers get totals only', /\["Advertising","Some pages show ads, each marked “Advertisement”/.test(pv)
    && /They set no cookies, load nothing from anyone else and don’t follow you around the web/.test(pv) && /give the advertiser those totals and nothing else: never your name/.test(pv)
    && /We don’t put ads in the live auction room/.test(pv));
  ok('privacy: we still say we use no advertising cookies, and it\'s still true', /We don’t use advertising cookies or sell this information/.test(pv) && !/Google, use cookies|googlesyndication|AdSense/.test(pv));
  ok('website terms: ads are marked, the advertiser is responsible, not a recommendation', /Ads on Super Trucker are marked “Advertisement”/.test(JSON.stringify(WEBSITE_TERMS)) && /isn’t a recommendation from us/.test(JSON.stringify(WEBSITE_TERMS)));
  ok('help: how to advertise, and what we don\'t run', /Can I advertise on Super Trucker\?/.test(hp) && /we don’t run ads for gambling, tobacco or vaping, or other auction houses/.test(hp));
  ok('the comparison rate warning is the prescribed words, unchanged', COMPARISON_WARNING === 'WARNING: This comparison rate is true only for the examples given and may not include all fees and charges. Different terms, fees or other loan amounts might result in a different comparison rate.');
}

// Every truck sold unregistered (settings selling.unregistered_only, migration 41): the [[unreg]] wording shows and the
// registered-sale wording (the certificate, the notice of disposal, the transfer) doesn't; off, the reverse.
{
  const docs = { TERMS, SELLER_AGREEMENT, HELP, PRIVACY, WEBSITE_TERMS };
  const un = fillLegal(docs, { fees: {}, selling: { unregistered_only: true } });
  const re = fillLegal(docs, { fees: {}, selling: { unregistered_only: false } });
  const u = JSON.stringify(un), r = JSON.stringify(re);
  ok('unregistered: no tag is left in the copy', !/\[\[(unreg|rego)\]\]/.test(u) && !/\[\[(unreg|rego)\]\]/.test(r));
  ok('unregistered: nothing about a notice of disposal or transferring the registration in the sale', !/(lodge|lodged|lodging)[^.]{0,40}notice of disposal|notice of disposal (is|was) lodged/.test(u) && !/transfer the registration within/.test(u)
    && !/Every listing says whether the vehicle is registered/.test(u), (u.match(/.{80}notice of disposal.{40}/g) || []).join(' | '));
  ok('unregistered: the Terms say every truck is sold unregistered, and the buyer registers it with its own inspection', /Every truck is sold unregistered, without plates, and the listing says why it has none/.test(u)
    && /Registering it is yours, with your own state’s transport authority/.test(u) && /a certificate of inspection for a truck over 4\.5 tonnes GVM/.test(u)
    && /the certificate of sale in your name is your record of ownership/.test(u));
  ok('unregistered: the seller cancels the registration before it goes live, and knows what re-registering takes', /Before the listing goes live you cancel the registration/.test(JSON.stringify(un.SELLER_AGREEMENT))
    && /registering it again needs an inspection first/.test(JSON.stringify(un.SELLER_AGREEMENT)) && !/If the vehicle is registered, you give us what its state needs/.test(JSON.stringify(un.SELLER_AGREEMENT)));
  const qs = (h) => h.flatMap(([, , q]) => q.map(([x]) => x));
  ok('unregistered: one answer to each registration question in Help', qs(un.HELP).filter((x) => x === 'Is it registered?').length === 1 && qs(re.HELP).filter((x) => x === 'Is it registered?').length === 1
    && qs(un.HELP).includes('Do I need a safety certificate or certificate of inspection?') && !qs(re.HELP).includes('Do I need a safety certificate or certificate of inspection?'));
  ok('unregistered: "Is it registered?" says no', un.HELP.flatMap(([, , q]) => q).find(([x]) => x === 'Is it registered?')?.[1].startsWith('No. Every truck is sold unregistered'));
  ok('registered listings allowed: the earlier wording, and none of the unregistered-only wording', /notice of disposal/.test(r) && /Every listing says whether the vehicle is registered/.test(r)
    && !/Every truck is sold unregistered/.test(r));
  ok('unregistered: same section numbering either way', JSON.stringify(un.TERMS.map(([id, t]) => [id, t])) === JSON.stringify(re.TERMS.map(([id, t]) => [id, t])));
}
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
