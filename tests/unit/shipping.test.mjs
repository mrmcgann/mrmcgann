// Shipping, the reference site's way (migration 90): the listing's shipping, the buyer's choice and address, what a purchase and
// a sale show, and the words the database sends (the database test checks the same sentences from sale_seller_text()).
import fs from 'fs';
import { SHIP_MAX, SHIP_WORDS, SHIP_STATES, DELIVERY_WORDS, pickupFrom, shipTotal, shippingCell, shipToProblem, cleanShipTo, shipToLine,
  sellerDeliverySaid, sellerPayLine, directPayLine, buyerBoughtDirectLine, buyerWonDirectLine } from '../../src/lib/shipping.ts';
import { BLANK_LISTING, cleanShipping, deliveryLines, formFromRow, listingRow, stepProblem } from '../../src/lib/listItem.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m90 = fs.readFileSync(new URL('../../supabase/migrations/20261231000090_shipping.sql', import.meta.url), 'utf8');

// the listing: up to ten costs, free shipping on its own, each item's or the order's
const ten = Array.from({ length: 11 }, (_, i) => ({ label: `Zone ${i}`, cost: 10 }));
ok('listing: ten costs at most, as the reference site takes', SHIP_MAX === 10 && cleanShipping(ten).length === 10 && m90.includes('jsonb_array_length(shipping) <= 10'));
const parts = { ...BLANK_LISTING, category: 'car-parts', kind: 'other', sale: 'buynow', buy_now: '289', quantity: '12', pay_methods: ['bank'] };
ok('listing: eleven is too many', stepProblem('delivery', { ...parts, shipping: ten }) === 'Offer up to 10 shipping options.');
ok('listing: free shipping is one way on its own', stepProblem('delivery', { ...parts, ship_free: true, ship_arrange: true }) === "Choose one: free shipping, your shipping costs, or shipping you'll arrange later.");
ok('listing: with no pick-ups, a way to ship it (free counts)', stepProblem('delivery', { ...parts, pickup: 'none' }) === "With no pick-ups, offer shipping: free, your shipping costs, or shipping you'll arrange later."
  && stepProblem('delivery', { ...parts, pickup: 'none', ship_free: true }) === null && m90.includes("with no pick-ups, offer shipping (free, your shipping costs, or shipping you''ll arrange later)"));
ok('listing: a buyer who must pick it up has no shipping (left off, not refused)', stepProblem('delivery', { ...parts, pickup: 'must', shipping: [{ label: '', cost: '' }] }) === null
  && listingRow({ ...parts, pickup: 'must', shipping: [{ label: 'Courier', cost: '25' }], ship_free: true, ship_arrange: true }).shipping.length === 0
  && listingRow({ ...parts, pickup: 'must', ship_free: true }).ship_free === false);
const row = listingRow({ ...parts, ship_free: true, shipping: [{ label: 'Courier', cost: '25' }], ship_arrange: true, ship_per: 'order' });
ok('listing: free shipping keeps nothing else, and the order\'s cost is kept', row.ship_free === true && row.shipping.length === 0 && row.ship_arrange === false && row.ship_per === 'order');
ok('listing: each item\'s unless it says the order\'s', listingRow(parts).ship_per === 'item' && listingRow({ ...parts, ship_per: 'nonsense' }).ship_per === 'item');
const back = formFromRow({ ...listingRow(parts), ship_free: true, ship_per: 'order', method: 'buynow' });
ok('listing: and back into the form', back.ship_free === true && back.ship_per === 'order' && formFromRow({}).ship_free === false && formFromRow({}).ship_per === 'item');

// what the listing says
const lot = { pickup: 'allowed', suburb: 'Eagle Farm', state: 'QLD', shipping: [{ label: 'Courier Australia-wide', cost: 25 }, { label: 'Brisbane metro', cost: 0 }], ship_arrange: true };
ok('listing page: pick-up, each cost, then shipping arranged after the sale', JSON.stringify(deliveryLines(lot)) === JSON.stringify(['Pick-up from Eagle Farm, QLD',
  'Courier Australia-wide: $25', 'Brisbane metro: Free', 'Shipping arranged after the sale: the seller sends you the cost']));
ok('listing page: each item\'s or the order\'s on a Buy Now only listing of several', JSON.stringify(deliveryLines({ ...lot, method: 'buynow', quantity: 12 }).slice(1, 3))
  === JSON.stringify(['Courier Australia-wide: $25 each', 'Brisbane metro: Free']) && deliveryLines({ ...lot, method: 'buynow', quantity: 12, ship_per: 'order' })[1] === 'Courier Australia-wide: $25 an order'
  && deliveryLines({ ...lot, method: 'buynow', quantity: 1 })[1] === 'Courier Australia-wide: $25');
ok('listing page: free shipping', JSON.stringify(deliveryLines({ pickup: 'none', ship_free: true })) === JSON.stringify(['Free shipping Australia-wide']));
ok('listing page: must pick up shows no shipping', JSON.stringify(deliveryLines({ ...lot, pickup: 'must' })) === JSON.stringify(['The buyer must pick it up from Eagle Farm, QLD']));

// the choices' words are the database's (lot_delivery_choices())
ok('choices: the database labels them the same', m90.includes("'Pick-up from ' || coalesce(nullif(concat_ws(', ', nullif(btrim(l.suburb), ''), nullif(l.state, '')), ''), 'the seller')")
  && pickupFrom('Eagle Farm, QLD') === 'Pick-up from Eagle Farm, QLD' && pickupFrom('') === 'Pick-up from the seller'
  && m90.includes(`'label', '${SHIP_WORDS.free}'`) && m90.includes(`'label', '${SHIP_WORDS.later}'`));

// what a choice comes to
ok('shipping: each item\'s, the order\'s, free, or to come', shipTotal({ kind: 'ship', cost: 25, per: 'item' }, 3) === 75 && shipTotal({ kind: 'ship', cost: 25, per: 'order' }, 3) === 25
  && shipTotal({ kind: 'ship', cost: 8.5, per: null }, 3) === 8.5 && shipTotal({ kind: 'free', cost: 0 }, 3) === 0 && shipTotal({ kind: 'pickup', cost: 0 }) === 0
  && shipTotal({ kind: 'later', cost: null }, 3) === null && shipTotal(null) === null && shipTotal({ kind: 'ship', cost: '12.345', per: 'item' }, 2) === 24.69);
ok('shipping: the cell a purchase shows', shippingCell({ kind: 'ship', cost: 25, per: 'item' }, 75, 3) === '$75 ($25 each)' && shippingCell({ kind: 'ship', cost: 25, per: 'order' }, 25, 3) === '$25 for the order'
  && shippingCell({ kind: 'ship', cost: 8.5 }, 8.5, 1) === '$8.50' && shippingCell({ kind: 'free', cost: 0 }, 0, 2) === 'Free' && shippingCell({ kind: 'pickup' }, 0) === null
  && shippingCell({ kind: 'later' }, null) === 'The seller sends you the cost' && shippingCell({ kind: 'later' }, 35.5, 1, ' Courier, tracked ') === '$35.50 (Courier, tracked)'
  && shippingCell({ kind: 'later' }, 0, 1, null) === '$0');

// the address
const good = { name: '  Mel   Ship ', line1: '12 Example St', line2: '', suburb: 'Paddington', state: 'qld', postcode: '4064' };
ok('address: fine as given', shipToProblem(good) === null);
ok('address: each part, in the database\'s words', shipToProblem({ ...good, name: 'M' }) === 'Add the name to send it to.' && shipToProblem({ ...good, line1: '1' }) === 'Add the street address.'
  && shipToProblem({ ...good, suburb: '' }) === 'Add the suburb.' && shipToProblem({ ...good, state: 'NZ' }) === 'Choose the state.' && shipToProblem({ ...good, postcode: '40640' }) === 'Add the 4-digit postcode.'
  && shipToProblem(null) === 'Add the name to send it to.'
  && ['add the name to send it to', 'add the street address', 'add the suburb', 'choose the state', 'add the 4-digit postcode'].every((w) => m90.includes(`'ship_to:${w}'`))
  && SHIP_STATES.every((st) => m90.includes(`'${st}'`)));
ok('address: tidied as the database keeps it', JSON.stringify(cleanShipTo(good)) === JSON.stringify({ name: 'Mel Ship', line1: '12 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' })
  && cleanShipTo({ ...good, line2: ' Unit 4 ' }).line2 === 'Unit 4');
ok('address: in a line for the seller', shipToLine(cleanShipTo({ ...good, line2: 'Unit 4' })) === 'Mel Ship, 12 Example St, Unit 4, Paddington QLD 4064' && shipToLine(null) === '');
ok('address: the database\'s refusals in its words', errorWords('ship_to:add the suburb').text === 'Add the suburb.' && !errorWords('ship_to:add the suburb').unexpected
  && errorWords("delivery_pick:choose how you'll get it, from the seller's options").text === "Choose how you'll get it, from the seller's options."
  && errorWords('ship_cost:enter the shipping cost, from $0 to $20,000').text === DELIVERY_WORDS.amountProblem
  && errorWords('ship_cost:keep the note to 120 characters, with no phone numbers, emails or websites').text === DELIVERY_WORDS.noteProblem
  && errorWords('membership:x').text === 'X.');

// the seller's sale notice, word for word with the database test's (sale_seller_text())
const SELLER = (pay, said) => `The buyer pays you the ${pay}, into the account in your seller dashboard, where you'll also find their name and number. ${said} `
  + "Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call saying it's been paid.";
ok('seller: shipping, with the total', sellerPayLine(867, { kind: 'ship', label: 'Courier Australia-wide' }, 75)
  === SELLER('$942 directly ($867 plus $75 shipping)', 'They chose shipping: Courier Australia-wide. Their address is in your seller dashboard.'));
ok('seller: pick-up, free, later, not chosen', sellerPayLine(289, { kind: 'pickup' }, 0) === SELLER('$289 directly', "They'll pick it up from you.")
  && sellerPayLine(289, { kind: 'free' }, 0) === SELLER('$289 directly', 'They chose free shipping. Their address is in your seller dashboard.')
  && sellerPayLine(289, { kind: 'later' }, null) === SELLER('$289 directly', "They want it shipped: send them the cost from your seller dashboard, where you'll find their address.")
  && sellerPayLine(25000, null, null) === SELLER('$25,000 directly', "They'll choose on their purchase page how they get it, pick-up or your shipping, and we'll tell you."));
ok('seller: the same sentences the database sends', ['pickup', 'free', 'later'].every((k) => m90.includes(sellerDeliverySaid({ kind: k }).replace(/'/g, "''")))
  && m90.includes("'They chose shipping: ' || (p_delivery->>'label') || '. Their address is in your seller dashboard.'"));

// the buyer: how they pay the seller and get it
const SAFE = "Their name, number and account are on your purchase page, and only there: Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else. "
  + "Check the account name matches the seller's name before you pay.";
ok('buyer: shipping, the price and the shipping in all', buyerBoughtDirectLine('Bosch alternator', 3, 867, null, { kind: 'ship' }, 75)
  === `You've bought 3 × Bosch alternator. Pay the seller $942 ($867 plus $75 shipping) directly by bank transfer within 3 business days. ${SAFE} Once the seller confirms the money has arrived, they send it to the address you gave.`);
ok('buyer: pick-up', directPayLine(289, null, { kind: 'pickup' }) === `Pay the seller $289 directly by bank transfer within 3 business days. ${SAFE} Once the seller confirms the money has arrived, you get the pick-up address.`);
ok('buyer: free shipping, or a free option', directPayLine(289, null, { kind: 'free' }).startsWith('Pay the seller $289 directly by bank transfer within 3 business days: shipping is free.')
  && directPayLine(289, null, { kind: 'ship' }, 0).startsWith('Pay the seller $289 directly by bank transfer within 3 business days: shipping is free.'));
ok('buyer: shipping the seller prices later', directPayLine(289, null, { kind: 'later' }, null).startsWith('Pay the seller $289 directly by bank transfer within 3 business days, and the shipping once they send you the cost.'));
ok('buyer: not chosen yet: choose first', buyerWonDirectLine('Roof racks', 50, '2026-12-23T14:00:00Z').startsWith("You've won the Roof racks. First, choose on your purchase page how you'll get it: pick-up, or the seller's shipping. Then pay the seller $50, plus any shipping, directly by bank transfer by ")
  && buyerWonDirectLine('Roof racks', 50, null).endsWith('Once the seller confirms the money has arrived, you get the pick-up address, or they send it.'));

// the words a buyer and seller see
ok('words: choosing, the address and sending a cost', DELIVERY_WORDS.title === 'How do you want to get it?' && DELIVERY_WORDS.total === 'Total to pay the seller'
  && DELIVERY_WORDS.sent(35.5) === "You sent the shipping cost: $35.50. Change it until the sale's paid." && /Only the seller sees your address/.test(DELIVERY_WORDS.addressNote)
  && !/vehicle/i.test(JSON.stringify(DELIVERY_WORDS)));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
