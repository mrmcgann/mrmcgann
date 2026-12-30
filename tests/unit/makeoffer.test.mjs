// Make an offer, with counter-offers (migration 150; register section 100): the reference site's way, between a private seller and a
// buyer on a listing that's still open. The limits, the range and the words are the database's; the functions migration 150
// copies are the ones they replace with only offers added; and migration 151's two fixes (what a paid marketplace sale says,
// and the steps bidding goes up by).
import fs from 'fs';
import { MAKE_OFFER, OFFER_CLOSED, OFFER_LIMITS, SELL_OFFERS, acceptAskLine, counterHint, counterProblem, earlierOfferLine, myOfferLines, offerAmount, offerDeliveryLine,
  offerHint, offerMoney, offerProblem, offerRange, offerWatchLine, offersNowLine, offersToAnswer, sellerOfferLines, takesOffers } from '../../src/lib/makeOffer.ts';
import { SOLD_BY_OFFER, soldLine, watchResult, watchState } from '../../src/lib/buyWords.ts';
import { comparePrice } from '../../src/lib/compareRows.ts';
import { ARRANGE_WORDS, buyerBoughtDirectLine, directPayLine, sellerArrangeLine } from '../../src/lib/shipping.ts';
import { BID_STEPS, BID_STEP_TOP, agentIncrement, bidIncrement } from '../../src/lib/format.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const file = (n) => files.find((f) => f.includes(`${String(n).padStart(6, '0')}_`));
const m150 = read(MIG + file(150)), m151 = read(MIG + file(151));
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf('as $$', start)) + 2);
  return sql.slice(start, end + 3);
};
const before = (name, at) => { let t = null; for (const f of files) { if (f >= at) break; const x = fnText(read(MIG + f), name); if (x) t = x; } return t; };

// ---- the limits and the range are the database's
const lim = JSON.parse(/select '(\{[^']+\})'::jsonb/.exec(fnText(m150, 'price_offer_limits'))[1]);
ok('limits: 24 hours, seven a buyer on a listing, up to $10,000,000 (price_offer_limits())', lim.hours === OFFER_LIMITS.hours && lim.most === OFFER_LIMITS.most && lim.price_max === OFFER_LIMITS.priceMax && lim.keep_days === 90, lim);
ok('range: an asking price is the most', JSON.stringify(offerRange({ method: 'classified', asking_price: 12000 })) === '{"min":1,"max":12000}');
ok('range: Buy Now only: under its price', JSON.stringify(offerRange({ method: 'buynow', buy_now_price: 40 })) === '{"min":1,"max":39}');
ok('range: an auction: any amount, more than the bidding', JSON.stringify(offerRange({ method: 'auction', current_bid: 0, bid_count: 0 })) === '{"min":1,"max":null}'
  && JSON.stringify(offerRange({ method: 'auction', current_bid: '50', bid_count: 2 })) === '{"min":51,"max":null}');
ok('range: an auction with a Buy Now price: under it while it can be bought at it', JSON.stringify(offerRange({ method: 'auction', current_bid: 50, bid_count: 2, buy_now_price: 400 })) === '{"min":51,"max":399}'
  && offerRange({ method: 'auction', current_bid: 400, bid_count: 2, buy_now_price: 400 }).max === null);
const max = fnText(m150, 'price_offer_max'), min = fnText(m150, 'price_offer_min');
ok('range: as price_offer_max() and price_offer_min() work it out', max.includes("when l.method = 'classified' then l.asking_price") && max.includes("when l.method = 'buynow' then l.buy_now_price - 1")
  && max.includes('coalesce(l.current_bid, 0) < l.buy_now_price then l.buy_now_price - 1') && min.includes('then l.current_bid + 1 else 1 end'));

// ---- whether a listing takes offers, from what anyone sees
const now = Date.parse('2026-12-27T00:00:00Z');
const L = { status: 'live', method: 'auction', takes_offers: true, seller_type: 'private', ends_at: '2026-12-30T00:00:00Z', starts_at: '2026-12-20T00:00:00Z', has_reserve: true, reserve_met: false, current_bid: 0, bid_count: 0 };
ok('takes offers: a private seller\'s open listing', takesOffers(L, now) && takesOffers({ ...L, method: 'classified', asking_price: 9000 }, now) && takesOffers({ ...L, method: 'buynow', buy_now_price: 40, quantity: 5, quantity_sold: 4 }, now));
for (const [what, o] of [['off', { takes_offers: false }], ['a business', { seller_type: 'business' }], ['closed', { status: 'sold' }], ['past its close', { ends_at: '2026-12-26T00:00:00Z' }], ['not started', { starts_at: '2026-12-28T00:00:00Z' }],
  ['reserve met', { reserve_met: true }], ['all sold', { method: 'buynow', buy_now_price: 40, quantity: 2, quantity_sold: 2 }], ['no room under a $1 Buy Now', { method: 'buynow', buy_now_price: 1, quantity: 1 }]]) {
  ok(`takes offers: not when it's ${what}`, !takesOffers({ ...L, ...o }, now));
}
ok('takes offers: without a reserve, for as long as it runs', takesOffers({ ...L, has_reserve: false, reserve_met: true, current_bid: 50, bid_count: 3 }, now));

// ---- the amounts
ok('hint: what it can be', offerHint(1, null) === 'Whole dollars.' && offerHint(1, 39) === 'Whole dollars, up to $39.' && offerHint(51, null) === 'Whole dollars, $51 or more.' && offerHint(51, 399) === 'Whole dollars, from $51 to $399.');
ok('amount: as it\'s typed', offerAmount('$1,250') === 1250 && offerAmount(' 40 ') === 40 && offerAmount('') === null && offerAmount('12.50') === null && offerAmount('0') === null && offerAmount('abc') === null && offerAmount('10000001') === null);
ok('problem: in words, before it\'s sent', offerProblem('', 1, 39) === MAKE_OFFER.notWhole && offerProblem('40', 1, 39) === 'Offer $39 or less.' && offerProblem('50', 51, null) === 'Bidding is at $50, so offer $51 or more.'
  && offerProblem('51', 51, null) === null && offerProblem('$39', 1, 39) === null);
ok('counter-offer: more than theirs, up to the price', counterProblem('250', 250, 399) === 'Make it more than their offer of $250.' && counterProblem('400', 250, 399) === 'Make it $399 or less.' && counterProblem('300', 250, 399) === null
  && counterProblem('5000', 250, null) === null && counterProblem('1.5', 1, null) === SELL_OFFERS.notWhole);
ok('counter-offer: its hint', counterHint(250, 399).startsWith('Whole dollars, more than $250 and up to $399.') && counterHint(250, null).startsWith('Whole dollars, more than $250. They have 24 hours'));

// ---- money and how they'd get it, word for word with the seller's notice
ok('money: for one, or for several', offerMoney(250) === '$250' && offerMoney(11500, 1) === '$11,500' && offerMoney(30, 2) === '$60 for 2 ($30 each)');
ok('money: as price_offer_money() says it', fnText(m150, 'price_offer_money').includes(`|| ' for ' || p_quantity || ' ($' ||`) && fnText(m150, 'price_offer_money').includes(`|| ' each)'`));
const del = fnText(m150, 'price_offer_delivery');
for (const [d, ship, said] of [[{ kind: 'free' }, 0, "They'd have it sent, with your free shipping."], [{ kind: 'later' }, null, "They'd like it sent, with the shipping cost arranged after the sale."], [{ kind: 'pickup' }, 0, "They'd pick it up."]]) {
  ok(`delivery: ${d.kind}, as the notice says it`, offerDeliveryLine(d, ship) === said && del.includes(`'${said.replace(/'/g, "''")}'`), offerDeliveryLine(d, ship));
}
ok('delivery: a shipping cost on top', offerDeliveryLine({ kind: 'ship', label: 'Courier Australia-wide' }, 15) === "They'd have it sent: Courier Australia-wide, $15 on top." && offerDeliveryLine({ kind: 'ship', label: 'Post' }, 0) === "They'd have it sent: Post, free."
  && offerDeliveryLine({ kind: 'combine' }, 12.5) === "They'd have it sent with their other purchase from you, $12.50 on top." && offerDeliveryLine({ kind: 'combine' }, 0) === "They'd have it sent with their other purchase from you."
  && del.includes("'They''d have it sent: ' || (p->>'label')") && del.includes("' on top.' else ', free.' end") && del.includes("'They''d have it sent with their other purchase from you'"));

// ---- why one closed, word for word with the notice
// (migration 157's: two more, for what turned up as an offer was accepted; background.test.mjs holds it to migration 150's)
const m157 = fs.readFileSync(new URL('../../supabase/migrations/20261231000157_background_checks.sql', import.meta.url), 'utf8');
const closed = fnText(m157, 'price_offer_closed_text');
const reasons = /price_offers_why_check\s+check \(why = any \(array\[([^\]]+)\]/.exec(m157)[1].match(/'(\w+)'/g).map((x) => x.slice(1, -1));
ok('closed: every reason the database has, and only those, on both sides', JSON.stringify([...reasons].sort()) === JSON.stringify(Object.keys(OFFER_CLOSED).sort()) && reasons.every((k) => typeof SELL_OFFERS.how[k] === 'string'), reasons);
for (const [k, said] of Object.entries(OFFER_CLOSED)) ok(`closed: ${k}, as price_offer_closed_text() says it`, closed.includes(`when '${k}' then '${said.replace(/'/g, "''")}'`), said);

// ---- the buyer's side
const o = { id: 7, n: 1, amount: 250, quantity: 1, delivery: { kind: 'pickup' }, shipping: 0, sent_at: '2026-12-27T00:00:00Z', ends_at: '2026-12-28T00:00:00Z', status: 'open', why: null, counter: null, counter_ends_at: null };
const mine = (x, y = {}) => myOfferLines({ can: false, problem: null, min: 1, max: 399, stock: 1, used: 1, left: 6, offer: x ? { ...o, ...x } : null, ...y }, 'QLD');
ok('mine: none', mine(null) === null);
let m = mine({});
ok('mine: with the seller', m.line === "You've offered $250." && m.until === 'The seller has until Mon 28th Dec, 10:00am Brisbane time to answer.' && m.act === 'takeBack' && m.again === null, m);
m = mine({ status: 'countered', counter: 320, counter_ends_at: '2026-12-28T09:00:00Z' }, { can: true });
ok('mine: a counter-offer to answer', m.title === MAKE_OFFER.forYou && m.line === 'The seller would take $320.' && m.until === 'You offered $250. You have until Mon 28th Dec, 7:00pm Brisbane time to answer.' && m.act === 'answer' && m.again === 'You can make another offer (6 left).', m);
const C = { counter: 320, counter_ends_at: '2026-12-28T09:00:00Z' };
for (const [x, want] of [[{ status: 'accepted' }, "The seller accepted your offer of $250, so you've bought it."], [{ status: 'accepted', ...C }, "You accepted the counter-offer of $320, so you've bought it."],
  [{ status: 'declined' }, 'The seller declined your offer of $250.'], [{ status: 'declined', ...C }, 'You said no to the counter-offer of $320.'], [{ status: 'withdrawn' }, 'You took back your offer of $250.'],
  [{ status: 'withdrawn', ...C }, 'The seller took back their counter-offer of $320.'], [{ status: 'ended' }, "The seller didn't answer your offer of $250 in time."], [{ status: 'ended', ...C }, 'The counter-offer of $320 ran out before you answered it.'],
  [{ status: 'closed', why: 'reserve' }, `Your offer of $250 has closed. ${OFFER_CLOSED.reserve}`], [{ status: 'closed', why: 'sold', ...C }, "The counter-offer of $320 has closed. It's sold."],
  [{ status: 'declined', amount: 30, quantity: 2 }, 'The seller declined your offer of $60 for 2 ($30 each).']]) {
  ok(`mine: ${x.status}${x.counter ? ' (a counter-offer)' : ''}${x.why ? `, ${x.why}` : ''}`, mine(x).line === want && mine(x).act === null, mine(x).line);
}
ok('mine: seven is the most, said once they\'re used', mine({ status: 'declined' }, { left: 0, used: 7 }).again === "You've made 7 offers on it, which is the most." && mine({ status: 'accepted' }, { left: 0 }).again === null
  && mine({ status: 'closed', why: 'sold' }, { problem: "it isn't listed now", left: 0 }).again === null);
ok('watchlist: one still going', offerWatchLine({ ...o }, 'WA') === 'Your offer: $250, with the seller until Mon 28th Dec, 8:00am Perth time' && offerWatchLine({ ...o, status: 'countered', ...C }, 'QLD') === 'Counter-offer: $320. Answer by Mon 28th Dec, 7:00pm Brisbane time'
  && offerWatchLine({ ...o, status: 'declined' }, 'QLD') === null && offerWatchLine(null, 'QLD') === null);

// ---- the seller's side
const S = { ...o, from: 'Ava150', feedback: { positive: 11, neutral: 0, negative: 1, total: 12, percent: 92 } };
let s = sellerOfferLines(S, 'QLD');
ok('seller: who, their feedback, how much, how they\'d get it, and until when', s.who === 'Ava150' && s.feedback === '92% positive feedback (12)' && s.price === '$250' && s.how === "They'd pick it up." && s.until === 'Answer by Mon 28th Dec, 10:00am Brisbane time.', s);
s = sellerOfferLines({ ...S, from: null, feedback: null, status: 'countered', ...C }, 'QLD');
ok('seller: a member without a name, and a counter-offer with them', s.who === 'A member' && s.feedback === 'No feedback yet' && s.until === 'Your counter-offer: $320. They have until Mon 28th Dec, 7:00pm Brisbane time to answer.', s);
for (const [x, want] of [[{ status: 'accepted' }, 'you accepted it'], [{ status: 'accepted', ...C }, 'they accepted your counter-offer of $320'], [{ status: 'declined' }, 'you declined it'], [{ status: 'declined', ...C }, "they didn't take your counter-offer of $320"],
  [{ status: 'withdrawn' }, 'they took it back'], [{ status: 'withdrawn', ...C }, 'you took back your counter-offer of $320'], [{ status: 'ended' }, 'it ran out'], [{ status: 'ended', ...C }, 'your counter-offer of $320 ran out'],
  [{ status: 'closed', why: 'bid' }, 'it closed when bidding reached it'], [{ status: 'closed', why: 'account' }, 'their account was closed']]) {
  ok(`seller: earlier, ${x.status}${x.why ? `, ${x.why}` : ''}`, earlierOfferLine({ ...S, ...x }) === `Ava150 offered $250: ${want}`, earlierOfferLine({ ...S, ...x }));
}
ok('seller: whether the listing takes offers now', offersNowLine({ on: true, problem: null }) === 'This listing takes offers.' && offersNowLine({ on: false, problem: "it isn't taking offers" }) === "This listing doesn't take offers."
  && offersNowLine({ on: true, problem: "bidding has met the reserve, so it isn't taking offers any more" }) === "Bidding has met the reserve, so it isn't taking offers any more.");
ok('seller: accepting one is asked first, and says what happens to the listing', acceptAskLine(S) === "Accept $250? That's a sale at that price, and your listing closes."
  && acceptAskLine({ ...S, amount: 30, quantity: 2 }, 5) === "Accept $60 for 2 ($30 each)? That's a sale at that price, and the rest stay listed."
  && acceptAskLine({ ...S, amount: 30, quantity: 2 }, 2) === "Accept $60 for 2 ($30 each)? That's a sale at that price, and your listing closes.");
const wait = offersToAnswer([{ id: 1, title: 'Bonnet', state: 'WA', price_offers: { on: true, can: true, max: null, open: [{ ...S, id: 3, ends_at: '2026-12-29T00:00:00Z' }, { ...S, id: 4, status: 'countered', ...C }], earlier: [] } },
  { id: 2, title: 'Badge', state: 'QLD', price_offers: { on: true, can: true, max: null, open: [{ ...S, id: 5, ends_at: '2026-12-28T00:00:00Z' }], earlier: [] } }, { id: 3, title: 'Mirror', price_offers: null }, { id: 4, title: 'Wheel' }]);
ok('seller: what waits on them, the one that runs out soonest first', JSON.stringify(wait.map((x) => [x.lot, x.offer.id])) === '[[2,5],[1,3]]', wait);
ok('seller: each in a line, on the listing\'s own clock', wait[0].line === '$250 from Ava150. Answer by Mon 28th Dec, 10:00am Brisbane time.' && wait[1].line === '$250 from Ava150. Answer by Tue 29th Dec, 8:00am Perth time.', wait.map((x) => x.line));

// ---- what it sold for stays between them
const sell = fnText(m150, 'price_offer_sell');
ok('sold: the listing never says for how much, only the invoice', /set status = 'sold', winner_id = o\.buyer_id, sold_price = null, sold_via = 'offer'/.test(sell) && !/sold_price = (?!null)/.test(sell) && /create_invoice\(l\.id, o\.buyer_id, v_total, 'offer', o\.quantity\)/.test(sell));
ok('sold: other bidders are told how, never for how much', /The seller was taking offers and accepted one, so the auction has closed and your bid is no longer on it\. Thanks for bidding\./.test(sell) && /between them and the buyer/.test(SOLD_BY_OFFER.line));
ok('sold: a listing, a card and the watchlist say so without a price', soldLine(false, null) === 'Sold. The seller accepted an offer. What it sold for is between them and the buyer.' && soldLine(true, null) === 'You bought it.' && soldLine(false, 900) === 'Sold for $900.'
  && comparePrice({ id: 1, status: 'sold', sold_price: null }) === 'Sold' && comparePrice({ id: 1, status: 'sold', sold_price: 900 }) === '$900 (sold)');
for (const method of ['auction', 'classified']) {
  const w = { status: 'sold', method, ends_at: '2026-12-26T00:00:00Z', my_max: null, leader: null, winner: null, mask: 'Lusa Tino', current_bid: 50, sold_price: null };
  const a = watchState({ ...w, invoice_id: 'inv-1' }, now), b = watchState(w, now), c = watchState({ ...w, my_max: 60 }, now);
  ok(`sold: the watchlist, ${method}`, a.k === 'won' && a.t === 'You bought it' && watchResult(w, a.k) === 'You bought it with an offer' && b.k === 'sold' && b.t === 'Sold' && watchResult(w, b.k) === 'Sold: the seller accepted an offer'
    && (method === 'classified' || (c.k === 'lost' && watchResult(w, c.k) === 'Sold: the seller accepted an offer')), [a, b, c]);
}
ok('sold: the price is for our own figures, and only the server reads it', /revoke all on function[^;]*public\.lot_sold_for\(public\.lots\) from public, anon, authenticated;/s.test(m150));

// ---- a sale the two arrange between them
const arrange = fnText(m150, 'sale_arrange_text');
ok('arranged: the seller\'s notice, word for word', sellerArrangeLine(11500, { kind: 'pickup' }, 0) === "The buyer pays you the $11,500 directly, the way you agree with them. Their name and number are in your seller dashboard: get in touch to arrange it. "
  + "They'll pick it up from you. Confirm there when you have the money, and hand it over or send it only once you do: never on a screenshot, an email or a call saying it's been paid."
  && arrange.includes("', the way you agree with them. Their name and number are in your seller dashboard: get in touch to arrange it. '")
  && arrange.includes("' Confirm there when you have the money, and hand it over or send it only once you do: never on a screenshot, an email or a call saying it''s been paid.'"));
const by = '2026-12-31T00:00:00Z';
ok('arranged: the buyer\'s, with no account to pay into', buyerBoughtDirectLine('2008 Holden Commodore SV6', 1, 11500, by, { kind: 'pickup' }, 0, true) === "You've bought the 2008 Holden Commodore SV6. Pay the seller $11,500 directly, the way you agree with them, by Thursday 31 December. "
  + 'Their name and number are on your purchase page, and only there: get in touch to arrange it. Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else. Look it over before you pay: if you can, pay as you pick it up.',
  buyerBoughtDirectLine('2008 Holden Commodore SV6', 1, 11500, by, { kind: 'pickup' }, 0, true));
for (const d of ['pickup', 'free', 'ship', 'combine', 'later', null]) {
  const a = directPayLine(100, by, d ? { kind: d } : null, 15, true), b = directPayLine(100, by, d ? { kind: d } : null, 15);
  ok(`arranged: ${d ?? 'not chosen yet'}: never a bank transfer or an account; otherwise as before`, !/bank transfer|account name|account are/.test(a) && /the way you agree with them, by Thursday 31 December/.test(a) && /directly by bank transfer by Thursday 31 December/.test(b) && /account name matches/.test(b), a);
}
ok('arranged: safe steps on both sides', ARRANGE_WORDS.steps.length === 3 && ARRANGE_WORDS.sellerSteps.length === 4 && /it's a scam/.test(ARRANGE_WORDS.warning) && /before you pay/.test(ARRANGE_WORDS.steps[1]));

// ---- the functions migration 150 (and 151) copies are the ones they replace, with only this added
const COPIES = {
  sale_contacts: [[', l.state lot_state, sale_arranged(l) arranged\n', ', l.state lot_state\n'], ['if not v_off and not i.arranged then', 'if not v_off then'],
    ["    -- one they arrange between them (migration 150)\n    'arrange', i.arranged,\n", '']],
  buyer_says_paid: [['l.id lot, sale_arranged(l) arranged into i', 'l.id lot into i'],
    [/    case when i\.arranged then 'They say they''ve paid you the '[\s\S]*?\n      else 'They say/, "    'They say"], ["arrange the pick-up or send it.' end,", "arrange the pick-up or send it.',"]],
  seller_confirm_paid: [['l.state lot_state, l.method into i', 'l.state lot_state into i'],
    ["            when i.method = 'classified' then 'Arrange a time and a place to pick it up with the seller if you haven''t yet, and bring your licence.'\n", '']],
  market_sold: [['lot_sold_for(l), l.published_at', 'coalesce(l.sold_price, l.current_bid), l.published_at']],
  market_sales: [['lot_sold_for(l), l.published_at', 'coalesce(l.sold_price, l.current_bid), l.published_at']],
  price_guide_sold: [['lot_sold_for(l)::numeric', 'coalesce(l.sold_price, l.current_bid)::numeric']],
  dealer_price_of: [["coalesce(l.sold_price, case when l.sold_via is distinct from 'offer' then l.current_bid end)", 'coalesce(l.sold_price, l.current_bid)']],
  my_listings_report: [["trim_scale(coalesce(l.sold_price, case when l.status = 'sold' and l.sold_via = 'offer' and l.method <> 'buynow' then (seller_lot_sale(l.id)->>'price')::numeric end))::text", 'trim_scale(l.sold_price)::text']],
  account_deletion_blockers: [[/    -- an offer on a listing that's still open \(migration 150\)[\s\S]*?Take it back or answer it first\.' end,\n/, '']],
  stock_row_columns: [["'show_phone', 'takes_offers', ", "'show_phone', "]],
  fixed_offer_brief: [['not exists (select 1 from lots x where x.id = l.id and x.seller_id = auth.uid())', 'l.seller_id is distinct from auth.uid()']],
};
for (const [name, edits] of Object.entries(COPIES)) {
  let t = fnText(m150, name);
  for (const [a, b] of edits) { const had = typeof a === 'string' ? t.includes(a) : a.test(t); if (!had) ok(`copies: ${name} has what's new`, false, String(a)); t = t.replace(a, () => b); }
  const was = before(name, file(150));
  ok(`copies: ${name} is the one it replaces with only offers added`, t === was, t === was ? '' : [...t].findIndex((ch, i) => ch !== was?.[i]));
}
{
  const t = fnText(m151, 'start_ownership_transfer').replace(/  -- a marketplace sale is between the two of them \(migration 151\)[\s\S]*?if new\.pay_method = 'direct' then return null; end if;\n/, '');
  ok('sale notices: a marketplace sale never starts the agent model\'s handover; the function is otherwise as it was', t === before('start_ownership_transfer', file(151)) && /if new\.pay_method = 'direct' then return null; end if;/.test(m151));
}

// ---- the steps bidding goes up by: the reference site's
ok('bid steps: $1 to $200, $5 to $1,000, $10 to $5,000, $50 to $25,000, then $100', [0, 199, 200, 999, 1000, 4999, 5000, 24999, 25000, 90000].map(bidIncrement).join() === '1,1,5,5,10,10,50,50,100,100');
ok('bid steps: as bid_increment() has them', fnText(m151, 'bid_increment').includes(`case ${BID_STEPS.map(([u, x]) => `when p_amount < ${u} then ${x}`).join(' ')} else ${BID_STEP_TOP} end`)
  && fnText(m151, 'bid_increment').includes('else case when p_amount < 5000 then 100 when p_amount < 20000 then 250 else 500 end end'), fnText(m151, 'bid_increment'));
ok('bid steps: the agent model keeps its own', [0, 4999, 5000, 19999, 20000].map(agentIncrement).join() === '100,100,250,250,500');

// ---- the words: plain, the whole price said, nothing that isn't true
const all = JSON.stringify([MAKE_OFFER, OFFER_CLOSED, SELL_OFFERS, SOLD_BY_OFFER, ARRANGE_WORDS]);
ok('words: never "vehicle", "sign in" or US spelling, and nothing promised', !/vehicle|sign in|\bauthorize|guarantee|no warranty|non-refundable/i.test(all));
ok('words: an accepted offer is a purchase, said before it\'s sent and before a counter-offer is accepted', /If the seller accepts my offer, I've bought it at this price/.test(MAKE_OFFER.ack.join('')) && /buys the \{title\}/.test(MAKE_OFFER.acceptLead) && /24 hours/.test(MAKE_OFFER.rules) && /take your offer back until they do/.test(MAKE_OFFER.rules));
ok('words: bidders are told an auction could sell first', /could sell before the auction closes/.test(MAKE_OFFER.auction));

// ---- the legal copy says what the engine does, with its numbers
const text = (x) => JSON.stringify(x), BT = text(MARKET_TERMS), ST = text(MARKET_SELLER_TERMS), H = text(MARKET_HELP), P = text(MARKET_PRIVACY);
const HOURS = `${OFFER_LIMITS.hours} hours`, MOST = `up to ${OFFER_LIMITS.most} offers on a listing, one at a time`;
ok('the buyer terms: whose listings, until when, how long, how many, and that it binds', /<b>Making an offer\.<\/b> A private seller can let buyers make an offer on a listing that’s still open: an auction until bidding meets its reserve/.test(BT)
  && BT.includes(`It runs for ${HOURS}, or until the listing closes if that’s sooner`) && BT.includes(MOST) && /An offer the seller accepts, or a counter-offer you accept, is a binding purchase at that price/.test(BT)
  && /You can take your offer back until the seller answers it, and the seller can take back a counter-offer until you answer that/.test(BT));
ok('the buyer terms: when one closes by itself, who sees it, and that the price is never shown', /An offer closes by itself, and we tell you why/.test(BT) && /Only the seller sees your offer, with your member name and feedback, and a listing sold by an offer never shows for how much/.test(BT));
ok('the buyer terms: paying for one on an asking price', /your purchase page has their name, mobile and email to arrange it, never an account to pay into/.test(BT) && /When you use Buy Now or make an offer on an open listing, you choose one of them/.test(BT));
ok('the seller terms: free, theirs to turn off, 24 hours each way, one counter-offer, binding, private, and not for a business', /<b>Taking offers\.<\/b> Selling privately/.test(ST) && /It’s free, it’s on for a new listing unless you turn it off/.test(ST)
  && ST.includes(`You have ${HOURS}, or until the listing closes if that’s sooner, to accept it, decline it or send one counter-offer`) && /is a binding sale at that price\.<\/b>/.test(ST)
  && /your listing never shows it/.test(ST) && /totals and averages of 5 sales or more/.test(ST) && /Offers aren’t for business sellers/.test(ST));
ok('Help: making one, a counter-offer, why one closed, and taking them as a seller', ['How do I make an offer?', "What's a counter-offer?", 'Why did my offer close?', 'Can buyers make me an offer?'].every((q) => H.includes(q)) && H.includes(MOST)
  && H.includes(`The seller has ${HOURS}`) && H.includes(`You have ${HOURS}`) && H.includes(`within ${HOURS}`) && /Messages about offers you make or get, and about what you've bought or sold, always go out/.test(H));
ok('Privacy: what we keep, who sees it, and for how long', /Bids, offers you make on listings \(how much, how you'd get the item, any counter-offer and how each ended\)/.test(P) && /its seller sees it with your member name, your feedback and how you'd get the item, and nobody else does/.test(P)
  && P.includes(`An offer you make on a listing is kept until ${lim.keep_days} days after it ends`));
ok('the legal copy never says "no warranty" or "non-refundable"', !/no warranty|non-refundable/i.test(BT + ST + H));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
