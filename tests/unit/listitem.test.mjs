// List an item (migration 52): the steps, the checks and the words, held together with the database.
import fs from 'fs';
import { BLANK_LISTING, LIST_STEPS, cleanShipping, deliveryLines, detailFields, formFromRow, listingProblem, listingRow, paymentLines, stepProblem, suggestTitle, PAY_METHODS,
  EDIT_LOCK_DAYS, EDIT_WORDS, editError, editLocks, editProblem, editState, SALE_KINDS, canAsk } from '../../src/lib/listItem.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m52 = fs.readFileSync(new URL('../../supabase/migrations/20261211000052_list_an_item.sql', import.meta.url), 'utf8');
const m90 = fs.readFileSync(new URL('../../supabase/migrations/20261231000090_shipping.sql', import.meta.url), 'utf8');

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
ok('shipping: at most ten (migration 90), each a place and a price', cleanShipping(Array(12).fill({ label: 'Metro', cost: '12.5' })).length === 10 && cleanShipping([{ label: 'Metro', cost: '12.5' }])[0].cost === 12.5
  && cleanShipping([{ label: 'x', cost: 1 }]).length === 0);
const row = listingRow(ute), prow = listingRow(part);
ok('row: what the database stores', row.category === 'cars' && row.vehicle_type === 'car' && row.odometer === 142000 && row.year === 2018 && row.take.startsWith('One owner')
  && row.registration === 'registered' && row.rego_state === 'QLD' && row.condition === null && row.buy_now_price === 34000 && row.pay_methods.join() === 'bank,cash');
ok('row: a part keeps its condition and leaves out vehicle facts', prow.condition === 'used' && prow.year === null && prow.registration === null && prow.vehicle_type === 'part' && prow.shipping[0].label === 'Sydney metro');
const back = formFromRow({ ...row, id: 1 }, 28000);
ok('row: back into the form for editing', back.title === ute.title && back.reserve === '28000' && back.odometer === '142000' && back.pay_methods.join() === 'bank,cash' && back.registration === 'registered');
ok('title: suggested from the details', suggestTitle(ute) === '2018 Toyota HiLux SR5' && suggestTitle(part) === '');
ok('words: pick-up and shipping as a listing says them', deliveryLines(prow).join('|') === 'Pick-up from Penrith, NSW|Sydney metro: $40'
  && deliveryLines({ pickup: 'none', shipping: [{ label: 'Anywhere', cost: 0 }], ship_arrange: true }).join('|') === 'Anywhere: Free|Shipping arranged after the sale: the seller sends you the cost');
ok('words: how the buyer pays the seller', paymentLines({ pay_methods: ['bank', 'other'], pay_note: 'Cheque' }).join() === 'Bank transfer,Cheque' && paymentLines({}).join() === 'Bank transfer');
// the database holds the same lists
const pm = m52.match(/pay_methods <@ array\[([^\]]+)\]/)?.[1]?.replace(/'/g, '').split(',').map((s) => s.trim()) || [];
ok('database: the same ways to pay', pm.join() === PAY_METHODS.map(([k]) => k).join(), JSON.stringify(pm));
ok('database: pick-up choices and ten shipping options (migration 90)', /pickup in \('allowed', 'must', 'none'\)/.test(m52) && /jsonb_array_length\(p\) <= 10/.test(m90) && /between 2 and 40/.test(m90));
ok('database: going live needs a title, where it is, a start price, a way to the buyer and (for parts) new or used', /title \(at least 5 characters\)/.test(m52)
  && /suburb, state and postcode/.test(m52) && /starting price of at least \$1/.test(m52) && /offer shipping/.test(m52) && /new or used/.test(m52));
ok('every category has details to ask', MARKET_CATEGORIES.every((c) => detailFields(c).length >= 2), MARKET_CATEGORIES.filter((c) => detailFields(c).length < 2).join());

// editing a live listing (migration 57): until the first bid, and not what it was listed under
const m57 = fs.readFileSync(new URL('../../supabase/migrations/20261217000057_edit_live_listing.sql', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-17T06:00:00Z'), DAY = 86_400_000;
const liveUte = { status: 'live', category: 'cars', bid_count: 0, ends_at: new Date(NOW + 3 * DAY).toISOString(), live_state: null, published_at: new Date(NOW - 2 * DAY).toISOString(), buy_now_price: 34000 };
ok('editing: open while it is live with no bid; "bids" with one; "closed" once it closes, before it is live, or in a live room',
  editState(liveUte, NOW) === 'open' && editState({ ...liveUte, bid_count: 1 }, NOW) === 'bids' && editState({ ...liveUte, ends_at: new Date(NOW - 1).toISOString() }, NOW) === 'closed'
  && editState({ ...liveUte, status: 'draft' }, NOW) === 'closed' && editState({ ...liveUte, live_state: 'waiting' }, NOW) === 'closed' && editState({ ...liveUte, ends_at: null }, NOW) === 'closed');
ok("editing: the category, state and close never change; a Buy Now can't be added; after 7 days a vehicle's make, model, year and kind stay",
  editLocks(liveUte, NOW).join() === 'category,state,sale,run_days,end_hour' && editLocks({ ...liveUte, buy_now_price: null }, NOW).join() === 'category,state,sale,run_days,end_hour,buy_now'
  && editLocks({ ...liveUte, published_at: new Date(NOW - EDIT_LOCK_DAYS * DAY).toISOString() }, NOW).join() === 'category,state,sale,run_days,end_hour,kind,make,model,year'
  && editLocks({ ...liveUte, published_at: null, starts_at: new Date(NOW - 8 * DAY).toISOString() }, NOW).includes('make')
  && !editLocks({ ...liveUte, category: 'car-parts', published_at: new Date(NOW - 30 * DAY).toISOString() }, NOW).includes('make')
  && /interval '7 days'/.test(m57) && EDIT_LOCK_DAYS === 7);
const late = editLocks({ ...liveUte, buy_now_price: null, published_at: new Date(NOW - 9 * DAY).toISOString() }, NOW);
ok('editing: what changed and can\'t, in the words the database uses',
  editProblem(ute, { ...ute, odometer: '150,000', title: '2018 Toyota HiLux SR5, one owner', reserve: '30000', buy_now: '' }, late) === null
  && editProblem(ute, { ...ute, category: 'trucks' }, late) === EDIT_WORDS.edit_category && editProblem(ute, { ...ute, state: 'NSW' }, late) === EDIT_WORDS.edit_state
  && editProblem(ute, { ...ute, run_days: '10' }, late) === EDIT_WORDS.edit_close && editProblem(ute, { ...ute, end_hour: '20' }, late) === EDIT_WORDS.edit_close
  && editProblem({ ...ute, buy_now: '' }, { ...ute, buy_now: '40000' }, late) === EDIT_WORDS.edit_buy_now && editProblem(ute, { ...ute, model: 'HiAce' }, late) === EDIT_WORDS.edit_vehicle
  && editProblem(ute, { ...ute, year: ' 2018 ' }, late) === null && editProblem(ute, { ...ute, model: 'HiAce' }, editLocks(liveUte, NOW)) === null);
const m64 = fs.readFileSync(new URL('../../supabase/migrations/20261224000064_asking_price.sql', import.meta.url), 'utf8');
const m89 = fs.readFileSync(new URL('../../supabase/migrations/20261231000089_quantity.sql', import.meta.url), 'utf8');
ok('editing: the refusals say what to do, and a higher price band says what it costs',
  Object.keys(EDIT_WORDS).every((k) => (m57.includes(`'${k}'`) || m64.includes(`'${k}'`) || m89.includes(`'${k}'`)) && errorWords(k).text === EDIT_WORDS[k]) && editError('edit_closed') === EDIT_WORDS.edit_closed && editError('edit_close') === EDIT_WORDS.edit_close
  && errorWords('edit_fee:20').text === 'That puts it in a higher price band, so it costs $20 more to list. It comes off your balance.' && /edit_fee:20\.50 /.test('edit_fee:20.50 ') && editError('edit_fee:20.5')?.includes('$20.50')
  && editError('something_else') === null && /edit_fee:%/.test(m57));

// ---- asking-price listings (migration 64): the reference site's way ----
const ask = { ...ute, sale: 'classified', asking_price: '$27,500', near_offer: true, start_price: '', reserve: '', buy_now: '', run_days: '', end_hour: '' };
ok('asking price: the ways to sell (Buy Now only is parts\' own: migration 89), and parts never have an asking price', SALE_KINDS.map(([k]) => k).join() === 'auction,classified,buynow' && canAsk('cars') && canAsk('boats') && !canAsk('car-parts') && !canAsk('car-stereos') && !canAsk(''));
ok('asking price: a whole listing passes on its asking price alone', listingProblem(ask) === null && stepProblem('price', ask) === null, JSON.stringify(listingProblem(ask)));
ok('asking price: it needs one, a sensible one, and never on parts', stepProblem('price', { ...ask, asking_price: '' }) === 'Set the asking price.' && stepProblem('price', { ...ask, asking_price: '0' }) === 'Set the asking price.'
  && stepProblem('price', { ...ask, asking_price: '10000001' }) === 'Check the asking price.' && /Parts and accessories sell by auction/.test(stepProblem('price', { ...part, sale: 'classified', asking_price: '300' })));
const arow = listingRow(ask);
ok('asking price: the row: how it is sold, the price (search reads it as the starting price), nothing an auction has, and the number shown',
  arow.method === 'classified' && arow.asking_price === 27500 && arow.near_offer === true && arow.show_phone === true && arow.start_price === 27500 && arow.buy_now_price === null
  && arow.run_days === null && arow.end_hour === null && listingRow({ ...ask, show_phone: false }).show_phone === false && listingRow(ute).method === 'auction' && listingRow(ute).asking_price === null
  && listingRow(ute).near_offer === false && listingRow({ ...part, sale: 'classified', asking_price: '300' }).method === 'auction', JSON.stringify(arow));
const aback = formFromRow({ ...arow, take: ask.description });
ok('asking price: back into the form as it was', aback.sale === 'classified' && aback.asking_price === '27500' && aback.near_offer === true && aback.show_phone === true && aback.start_price === ''
  && formFromRow({ ...arow, show_phone: false }).show_phone === false && formFromRow(listingRow(ute)).sale === 'auction', JSON.stringify(aback));
const liveAsk = { ...liveUte, method: 'classified', buy_now_price: null };
ok('asking price: while it is live, how it is sold stays (and it has no Buy Now to add)', editLocks(liveAsk, NOW).join() === 'category,state,sale,run_days,end_hour'
  && editProblem(ask, { ...ask, sale: 'auction', start_price: '20000' }, editLocks(liveAsk, NOW)) === EDIT_WORDS.edit_method && editProblem(ask, { ...ask, asking_price: '25000', near_offer: false }, editLocks(liveAsk, NOW)) === null
  && editState(liveAsk, NOW) === 'open');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
