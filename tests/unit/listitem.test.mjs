// List an item (migration 52): the steps, the checks and the words, held together with the database.
import fs from 'fs';
import { BLANK_LISTING, LIST_STEPS, cleanShipping, deliveryLines, detailFields, formFromRow, listingProblem, listingRow, paymentLines, stepProblem, suggestTitle, PAY_METHODS } from '../../src/lib/listItem.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m52 = fs.readFileSync(new URL('../../supabase/migrations/20261211000052_list_an_item.sql', import.meta.url), 'utf8');

const ute = { ...BLANK_LISTING, category: 'cars', kind: 'ute', year: '2018', make: 'Toyota', model: 'HiLux', variant: 'SR5', odometer: '142,000', registration: 'registered',
  title: '2018 Toyota HiLux SR5', description: 'One owner, full service history, new tyres. Tow bar and canopy.', suburb: 'Fortitude Valley', state: 'QLD', postcode: '4006',
  start_price: '20000', reserve: '28000', buy_now: '34000', run_days: '7', end_hour: '19', pay_methods: ['bank', 'cash'] };
const part = { ...BLANK_LISTING, category: 'car-parts', kind: 'exterior', condition: 'used', make: 'Toyota', model: 'HiLux', title: 'Steel bull bar to suit HiLux N80',
  description: 'Used, straight, with the mounting kit. Small scratches on the powder coat.', suburb: 'Penrith', state: 'NSW', postcode: '2750', start_price: '350', buy_now: '450',
  pickup: 'allowed', shipping: [{ label: 'Sydney metro', cost: 40 }], pay_methods: ['bank', 'payid'] };

ok('steps: category, details, photos, price, pick-up and payment, then promote and list', LIST_STEPS.map(([k]) => k).join() === 'category,details,photos,price,delivery,confirm');
ok('a whole ute listing and a whole part listing pass', listingProblem(ute) === null && listingProblem(part) === null, JSON.stringify([listingProblem(ute), listingProblem(part)]));
ok('category: one of the 13, and a kind of it', /Choose a category/.test(stepProblem('category', { ...ute, category: 'utes' })) && /kind/.test(stepProblem('category', { ...ute, kind: 'tipper' })));
ok('details: no contact details in the title or description', /phone numbers/.test(stepProblem('details', { ...ute, title: 'HiLux call 0412 345 678' }))
  && /phone numbers/.test(stepProblem('details', { ...ute, description: 'Great ute, email me at rory@example.com for more photos' })));
ok('details: a year, a make, registration, and where it is', /year/.test(stepProblem('details', { ...ute, year: '' })) && /make/.test(stepProblem('details', { ...ute, make: '' }))
  && /registered/.test(stepProblem('details', { ...ute, registration: '' })) && /suburb/.test(stepProblem('details', { ...ute, postcode: '40' })));
ok('details: parts say new or used, and need no year or registration', /new or used/.test(stepProblem('details', { ...part, condition: '' })) && stepProblem('details', part) === null
  && !detailFields('car-parts').includes('year') && !detailFields('car-parts').includes('registration') && detailFields('cars').includes('registration') && detailFields('boats').includes('hours'));
ok('price: a start of $1 or more, the reserve not below it, Buy Now above it', /at least \$1/.test(stepProblem('price', { ...ute, start_price: '0' }))
  && /reserve can't be below/.test(stepProblem('price', { ...ute, reserve: '1000' })) && /more than the starting price/.test(stepProblem('price', { ...ute, buy_now: '15000' }))
  && /below your reserve/.test(stepProblem('price', { ...ute, buy_now: '25000' })) && /2 to 30 days/.test(stepProblem('price', { ...ute, run_days: '40' })));
ok('delivery: no pick-ups means shipping; another way to pay is described', /offer shipping/.test(stepProblem('delivery', { ...part, pickup: 'none', shipping: [] }))
  && stepProblem('delivery', { ...part, pickup: 'none', shipping: [], ship_arrange: true }) === null && /other way to pay/.test(stepProblem('delivery', { ...part, pay_methods: ['other'], pay_note: '' }))
  && /needs a description/.test(stepProblem('delivery', { ...part, shipping: [{ label: '', cost: 5 }] })));
ok('shipping: at most six, each a place and a price', cleanShipping(Array(8).fill({ label: 'Metro', cost: '12.5' })).length === 6 && cleanShipping([{ label: 'Metro', cost: '12.5' }])[0].cost === 12.5
  && cleanShipping([{ label: 'x', cost: 1 }]).length === 0);
const row = listingRow(ute), prow = listingRow(part);
ok('row: what the database stores', row.category === 'cars' && row.vehicle_type === 'car' && row.odometer === 142000 && row.year === 2018 && row.take.startsWith('One owner')
  && row.registration === 'registered' && row.rego_state === 'QLD' && row.condition === null && row.buy_now_price === 34000 && row.pay_methods.join() === 'bank,cash');
ok('row: a part keeps its condition and leaves out vehicle facts', prow.condition === 'used' && prow.year === null && prow.registration === null && prow.vehicle_type === 'part' && prow.shipping[0].label === 'Sydney metro');
const back = formFromRow({ ...row, id: 1 }, 28000);
ok('row: back into the form for editing', back.title === ute.title && back.reserve === '28000' && back.odometer === '142000' && back.pay_methods.join() === 'bank,cash' && back.registration === 'registered');
ok('title: suggested from the details', suggestTitle(ute) === '2018 Toyota HiLux SR5' && suggestTitle(part) === '');
ok('words: pick-up and shipping as a listing says them', deliveryLines(prow).join('|') === 'Pick-up from Penrith, NSW|Sydney metro: $40'
  && deliveryLines({ pickup: 'none', shipping: [{ label: 'Anywhere', cost: 0 }], ship_arrange: true }).join('|') === 'Anywhere: Free|Shipping by arrangement with the seller');
ok('words: how the buyer pays the seller', paymentLines({ pay_methods: ['bank', 'other'], pay_note: 'Cheque' }).join() === 'Bank transfer,Cheque' && paymentLines({}).join() === 'Bank transfer');
// the database holds the same lists
const pm = m52.match(/pay_methods <@ array\[([^\]]+)\]/)?.[1]?.replace(/'/g, '').split(',').map((s) => s.trim()) || [];
ok('database: the same ways to pay', pm.join() === PAY_METHODS.map(([k]) => k).join(), JSON.stringify(pm));
ok('database: pick-up choices and six shipping options', /pickup in \('allowed', 'must', 'none'\)/.test(m52) && /jsonb_array_length\(p\) <= 6/.test(m52) && /between 2 and 40/.test(m52));
ok('database: going live needs a title, where it is, a start price, a way to the buyer and (for parts) new or used', /title \(at least 5 characters\)/.test(m52)
  && /suburb, state and postcode/.test(m52) && /starting price of at least \$1/.test(m52) && /offer shipping/.test(m52) && /new or used/.test(m52));
ok('every category has details to ask', MARKET_CATEGORIES.every((c) => detailFields(c).length >= 2), MARKET_CATEGORIES.filter((c) => detailFields(c).length < 2).join());

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
