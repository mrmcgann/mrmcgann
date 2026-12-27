// Buy Now only listings, with a quantity (migration 89; the reference site's multiple-quantity listings): List an item's rules for
// it, the words a buyer and seller see, and the database sending the same words.
import fs from 'fs';
import { BLANK_LISTING, EDIT_WORDS, QUANTITY_MAX, SALE_KINDS, editLocks, editState, formFromRow, listingRow, saleKindsFor, stepProblem } from '../../src/lib/listItem.ts';
import { BUY_ONLY, availableLine, boughtLine, leftOf, saleWhat, soldCountLine, watchResult, watchState } from '../../src/lib/buyWords.ts';
import { buyerBoughtDirectLine, soldFromListingLine, sellerPayLine } from '../../src/lib/shipping.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MY_WORDS, SALE_WORDS } from '../../src/lib/sellWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m89 = fs.readFileSync(new URL('../../supabase/migrations/20261231000089_quantity.sql', import.meta.url), 'utf8');
const sql = (s) => s.split(/'\s*\|\|\s*'/).join('').replace(/''/g, "'");

// how it's sold: parts by auction or Buy Now only, the rest by auction or an asking price
ok('kinds: parts and accessories sell by auction or Buy Now only', JSON.stringify(saleKindsFor('car-parts')) === '["auction","buynow"]' && JSON.stringify(saleKindsFor('car-stereos')) === '["auction","buynow"]');
ok('kinds: everything else by auction or an asking price', JSON.stringify(saleKindsFor('cars')) === '["auction","classified"]' && JSON.stringify(saleKindsFor('')) === '["auction","classified"]');
ok('kinds: Buy Now only says what it is, never "vehicle"', SALE_KINDS.some(([k, label, detail]) => k === 'buynow' && label === 'Buy Now only' && /each buyer chooses how many/.test(detail) && !/vehicle/i.test(detail)));
ok('kinds: a quantity is 1,000 at most, as the reference site\'s', QUANTITY_MAX === 1000 && m89.includes('quantity between 1 and 1000'));

// the price step
const part = { ...BLANK_LISTING, category: 'car-parts', kind: 'electrical', title: 'Bosch alternator 12V 90A', description: 'Tested and working, off a 2019 HiLux.', condition: 'used',
  suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', sale: 'buynow', buy_now: '35', quantity: '12' };
ok('price: a Buy Now price and how many is all it needs', stepProblem('price', part) === null);
ok('price: the Buy Now price', stepProblem('price', { ...part, buy_now: '' }) === 'Set the Buy Now price.' && stepProblem('price', { ...part, buy_now: '6000000' }) === 'Check the Buy Now price.');
for (const qty of ['0', '1001', '2.5', '', 'lots']) {
  ok(`price: how many (${JSON.stringify(qty)})`, stepProblem('price', { ...part, quantity: qty }) === "Say how many you've got, from 1 to 1,000.", stepProblem('price', { ...part, quantity: qty }));
}
ok('price: 1,000 is fine', stepProblem('price', { ...part, quantity: '1,000' }) === null);
ok('price: not for a car', stepProblem('price', { ...part, category: 'cars', kind: 'ute' }) === 'Buy Now only is for parts and accessories. Choose an auction or an asking price.');

// the row it becomes, and back
const row = listingRow(part);
ok('row: Buy Now only, its price everywhere, and how many', row.method === 'buynow' && row.start_price === 35 && row.buy_now_price === 35 && row.quantity === 12, JSON.stringify(row));
const auction = listingRow({ ...part, sale: 'auction', start_price: '20', quantity: '5' });
ok('row: an auction is one thing, whatever the form says', auction.method === 'auction' && auction.quantity === 1 && auction.start_price === 20, JSON.stringify(auction));
const back = formFromRow({ ...row, take: row.take }, null);
ok('row: back into the form', back.sale === 'buynow' && back.quantity === '12' && back.buy_now === '35' && back.start_price === '', JSON.stringify([back.sale, back.quantity, back.buy_now, back.start_price]));

// editing: until the first sale (the reference site: "MQLs can't be edited after a sale has been made")
const live = { status: 'live', category: 'car-parts', bid_count: 0, ends_at: '2099-01-01T00:00:00Z', live_state: null, method: 'buynow', buy_now_price: 35, quantity_sold: 0 };
ok('edit: open until the first sale', editState(live) === 'open' && editState({ ...live, quantity_sold: 2 }) === 'sold' && editState({ ...live, ends_at: '2000-01-01T00:00:00Z' }) === 'closed');
ok('edit: its Buy Now price is never locked', !editLocks(live).includes('buy_now') && editLocks(live).includes('sale'));
ok('edit: the words once one has sold', /One has sold, so it stays as buyers saw it/.test(EDIT_WORDS.edit_sold) && errorWords('edit_sold').text === EDIT_WORDS.edit_sold);

// a buyer's words
ok('buy: how many are left', availableLine(1) === '1 available' && availableLine(1000) === '1,000 available' && soldCountLine(7) === '7 sold');
ok('buy: confirming one or several', BUY_ONLY.title(1, 35) === 'Buy Now for $35?' && BUY_ONLY.title(3, 105) === 'Buy 3 for $105?'
  && BUY_ONLY.lead('Wheel nuts', 3) === "3 × Wheel nuts. They're yours straight away: there's no bidding." && BUY_ONLY.lead('Wheel nuts', 1) === "Wheel nuts. It's yours straight away: there's no bidding.");
ok('buy: what they bought from it', boughtLine(1) === "You've bought 1 from this listing." && boughtLine(4) === "You've bought 4 from this listing.");
ok('buy: what\'s left', leftOf({ quantity: 10, quantity_sold: 3 }) === 7 && leftOf({}) === 1 && leftOf({ quantity: 2, quantity_sold: 5 }) === 0);
ok('buy: a purchase\'s words are the database\'s (sale_what())', saleWhat('Wheel nuts', 3) === '3 × Wheel nuts' && saleWhat('Wheel nuts', 1) === 'Wheel nuts'
  && m89.includes("select case when coalesce(p_quantity, 1) > 1 then p_quantity || ' × ' || p_title else p_title end"));
const bought = buyerBoughtDirectLine('Wheel nuts', 3, 75, null, { kind: 'pickup' });
ok('buy: the buyer pays the seller, told how many', bought.startsWith("You've bought 3 × Wheel nuts. Pay the seller $75 directly by bank transfer within 3 business days.")
  && buyerBoughtDirectLine('Wheel nuts', 1, 25, null).startsWith("You've bought the Wheel nuts.") && /never asks you to pay anyone else/.test(bought));
for (const [code, words] of [['buy_now_left:there are only 3 left', 'There are only 3 left.'], ['buy_now_closed:it\'s sold out, or the listing has closed', "It's sold out, or the listing has closed."],
  ['buy_now_only:it\'s Buy Now only, so there\'s no bidding or offers. Choose how many and buy it', "It's Buy Now only, so there's no bidding or offers. Choose how many and buy it."]]) {
  ok(`buy: the database's refusal in its words (${code.split(':')[0]})`, errorWords(code).text === words && !errorWords(code).unexpected, errorWords(code).text);
}
const watched = { status: 'live', ends_at: '2099-01-01T00:00:00Z', my_max: null, leader_id: null, winner_id: null, current_bid: 0, sold_price: null, method: 'buynow' };
ok('watchlist: Buy Now only, then sold or ended', watchState(watched, 'me', Date.now()).t === 'Buy Now' && watchResult(watched, 'watch') === 'Buy Now only'
  && watchState({ ...watched, status: 'sold' }, 'me', Date.now()).t === 'Sold' && watchResult({ ...watched, status: 'passed' }, 'passed') === 'Its listing ran its time');

// the seller's words, and the database sends the same
// buy_now()'s notice is sale_seller_text() and what's left (migration 90), held word for word by the database test
const m90 = fs.readFileSync(new URL('../../supabase/migrations/20261231000090_shipping.sql', import.meta.url), 'utf8');
ok("sold: the seller's notice for each purchase says what the website says", soldFromListingLine(64, 3) === sellerPayLine(64, null, null) + " It's still listed, with 3 left."
  && m90.includes("'Congratulations. ' || sale_seller_text(v_total, v_d, v_ship) || ' '"), soldFromListingLine(64, 3));
ok('sold: what\'s left, or that the last one closed it', soldFromListingLine(64, 3).endsWith("It's still listed, with 3 left.") && soldFromListingLine(64, 1).endsWith("It's still listed, with 1 left.")
  && soldFromListingLine(64, 0).endsWith('That was the last one, so the listing has closed.')
  && m89.includes("'That was the last one, so the listing has closed.'") && m89.includes("'It''s still listed, with 1 left.'"));
ok('sold: hand it over or send it, never "vehicle"', /hand it over or send it only once it is/.test(soldFromListingLine(10, 1)) && !/vehicle/i.test(soldFromListingLine(10, 1)));
ok('my listings: how many have sold, and each purchase', MY_WORDS.soldOf(3, 10) === '3 of 10 sold' && MY_WORDS.salesTitle(2) === 'Sales (2)' && MY_WORDS.relistLeft(1) === 'Relist the 1 left'
  && MY_WORDS.relistLeft(7) === 'Relist the 7 left' && MY_WORDS.saleLine(2, 70, '2026-12-18T06:00:00Z') === '2 for $70 · 18 Dec');
ok('my listings: a purchase waiting on payment', SALE_WORDS.soldSome(2, 70, null) === '2 sold for $70. Your buyer pays you directly.');
ok('closing: the seller is told what\'s left to relist', m89.includes("'If you''ve still got it, relist it from My listings.'") && m89.includes("'Nobody bought it this time. '"));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
