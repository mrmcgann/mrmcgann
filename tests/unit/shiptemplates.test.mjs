// Shipping templates, combined shipping and the success fee on shipping (migration 92): a template's checks and lines, the
// database's refusals word for word, combined shipping's words (the database test checks the same sentences from
// delivery_seller_said() and sale_seller_text()), and a stock file's template column.
import fs from 'fs';
import { BLANK_TEMPLATE, COMBINE_MAX, TEMPLATE_ERRORS, TEMPLATE_MAX, TEMPLATES_PAGE, templateForm, templateLines, templateName, templateProblem, timeRows } from '../../src/lib/shipTemplates.ts';
import { DELIVERY_WORDS, SHIP_WORDS, combineLine, directPayLine, sellerDeliverySaid, sellerPayLine, shipTotal, shippingCell } from '../../src/lib/shipping.ts';
import { deliveryLines } from '../../src/lib/listItem.ts';
import { STOCK_COLUMNS, STOCK_WORDS } from '../../src/lib/stockFile.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { SELL_PAGE } from '../../src/lib/sellWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m92 = fs.readFileSync(new URL('../../supabase/migrations/20261231000092_shipping_templates.sql', import.meta.url), 'utf8');
const sqlWords = (s) => s.replace(/''/g, "'");

// the limits are the database's
ok('limits: 20 templates, names of 2 to 40, combined shipping to $1,000', TEMPLATE_MAX === 20 && COMBINE_MAX === 1000
  && m92.includes('>= 20 then') && m92.includes("'max', 20") && m92.includes('char_length(name) between 2 and 40') && m92.includes('combine between 0 and 1000'));

// every refusal is the database's, word for word (passed through errorWords)
for (const [key, code] of [['name', 'give it a name of 2 to 40 letters, numbers and spaces'], ['taken', 'you already have a template called that'],
  ['tooMany', 'you can have up to 20 shipping templates'], ['missing', "we couldn''t find that template"], ['combineCost', 'enter the combined shipping cost, from $0 to $1,000'],
  ['combineNeedsCosts', 'combined shipping goes with your shipping costs: add one first'], ['chooseListings', 'choose the listings to use it on']]) {
  ok(`refusals: ${key} is the database's`, m92.includes(`'ship_template:${code}'`) && errorWords(`ship_template:${sqlWords(code)}`).text === TEMPLATE_ERRORS[key], errorWords(`ship_template:${sqlWords(code)}`).text);
}
// List an item's shipping words, which the database's backstop says too
for (const words of ['offer up to 10 shipping options', 'each shipping option needs a description (like "Sydney metro") and a price ($0 for free)',
  "choose one: free shipping, your shipping costs, or shipping you''ll arrange later", "with no pick-ups, offer shipping: free, your shipping costs, or shipping you''ll arrange later"]) {
  ok(`refusals: "${words.slice(0, 24)}…" as List an item says it`, m92.includes(`'ship_template:${words}'`));
}

// a template's checks: its name, then List an item's, then combined shipping
// (each with where it delivers to: a template that ships names one for every cost, migration 94)
const COSTS = [{ label: 'Courier Australia-wide', cost: 15, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }];
const t = (o = {}) => ({ ...BLANK_TEMPLATE, name: 'Courier parcel', shipping: COSTS, handling: 2, cutoff: '14:00', times: ['2-5', '1-2'], ...o });
ok('checks: a good one', templateProblem(t()) === null && templateProblem(t({ combine: 0 })) === null && templateProblem(t({ combine: 1000 })) === null);
ok('checks: names of letters, numbers and spaces, tidied', templateName('  Courier   parcel ') === 'Courier parcel' && templateProblem(t({ name: '  Courier   parcel 2 ' })) === null
  && templateProblem(t({ name: 'Courier & parcel' })) === TEMPLATE_ERRORS.name && templateProblem(t({ name: 'C' })) === TEMPLATE_ERRORS.name
  && templateProblem(t({ name: 'x'.repeat(41) })) === TEMPLATE_ERRORS.name && templateProblem(t({ name: 'Café parcel' })) === TEMPLATE_ERRORS.name);
ok('checks: List an item\'s own shipping words', templateProblem(t({ ship_free: true })) === "Choose one: free shipping, your shipping costs, or shipping you'll arrange later."
  && templateProblem(t({ pickup: 'none', shipping: [] })) === "With no pick-ups, offer shipping: free, your shipping costs, or shipping you'll arrange later."
  && templateProblem(t({ shipping: [{ label: 'x', cost: 5 }] })) === 'Each shipping option needs a description (like "Sydney metro") and a price ($0 for free).');
ok('checks: combined shipping, from $0 to $1,000 in cents', templateProblem(t({ combine: -1 })) === TEMPLATE_ERRORS.combineCost && templateProblem(t({ combine: 1000.5 })) === TEMPLATE_ERRORS.combineCost
  && templateProblem(t({ combine: 2.005 })) === TEMPLATE_ERRORS.combineCost && templateProblem(t({ combine: Number.NaN })) === TEMPLATE_ERRORS.combineCost);
ok('checks: combined shipping beside shipping costs only', templateProblem(t({ shipping: [], ship_free: true, combine: 0 })) === TEMPLATE_ERRORS.combineNeedsCosts
  && templateProblem(t({ pickup: 'must', combine: 2 })) === TEMPLATE_ERRORS.combineNeedsCosts && templateProblem(t({ shipping: [], ship_arrange: true, combine: 2 })) === TEMPLATE_ERRORS.combineNeedsCosts);
ok('checks: its form is List an item\'s, paid by bank', templateForm(t({ ship_per: 'order' })).ship_per === 'order' && templateForm({}).pickup === 'allowed'
  && templateForm({}).pay_methods.join() === 'bank');

// what a template says, as a listing on it would
ok('lines: each cost, combined shipping, and each item\'s or the order\'s', JSON.stringify(templateLines(t({ combine: 2, handling: null, times: [] }))) === JSON.stringify(['Pick-up from the seller',
  'Courier Australia-wide: $15', 'Brisbane metro (Queensland only): $8', 'Combined shipping, with another item from this seller: $2', 'On a listing of several, each shipping cost is for each item']));
ok('lines: free shipping, and a pick-up only', JSON.stringify(templateLines(t({ pickup: 'none', shipping: [], ship_free: true, handling: null }))) === JSON.stringify(['Free shipping Australia-wide'])
  && JSON.stringify(templateLines(t({ pickup: 'must', combine: 2 }))) === JSON.stringify(['The buyer must pick it up']));
ok('lines: the order\'s', templateLines(t({ ship_per: 'order' })).at(-1) === 'On a listing of several, each shipping cost is once for the order');

// the page's words
ok('page: what was saved, changed and kept', TEMPLATES_PAGE.saved(0, 0) === 'Saved.' && TEMPLATES_PAGE.saved(5, 1) === "Saved. 5 listings changed with it. 1 listing with a bid or a sale keeps its shipping until it's relisted."
  && TEMPLATES_PAGE.saved(1, 2) === "Saved. 1 listing changed with it. 2 listings with a bid or a sale keep their shipping until they're relisted.");
ok('page: put on listings, and deleted', TEMPLATES_PAGE.used(3, 0) === '3 listings put on it.' && TEMPLATES_PAGE.used(0, 1) === 'No listings changed. 1 listing with a bid or a sale keeps its own shipping.'
  && TEMPLATES_PAGE.deleted(0) === 'Deleted.' && TEMPLATES_PAGE.deleted(2) === 'Deleted. Its 2 listings keep their shipping as it was.' && TEMPLATES_PAGE.on(0) === 'Not on any listings yet'
  && TEMPLATES_PAGE.on(1) === 'On 1 listing' && TEMPLATES_PAGE.removeAsk(1) === 'Delete it? Its listing keeps its shipping as it is now.');
ok('page: never "vehicle", and what a template is for', !/vehicle/i.test(JSON.stringify(TEMPLATES_PAGE, (k, v) => (typeof v === 'function' ? v(2, 1) : v)))
  && TEMPLATES_PAGE.lede.includes("use it on as many listings as you like."));

// combined shipping: the choice's label is the database's, its line on a listing, what it comes to
ok('combined: the choice\'s words are the database\'s', m92.includes(`'Combine with another item you''ve bought from this seller'`) && SHIP_WORDS.combine === "Combine with another item you've bought from this seller");
ok('combined: a listing\'s line', combineLine(2) === 'Combined shipping, with another item from this seller: $2' && combineLine('3.5', 'item') === 'Combined shipping, with another item from this seller: $3.50 each'
  && combineLine(0, 'order') === 'Combined shipping, with another item from this seller: free' && combineLine(5, 'order') === 'Combined shipping, with another item from this seller: $5 an order');
ok('combined: on a listing, after its costs (none without them)', JSON.stringify(deliveryLines({ pickup: 'none', shipping: COSTS, ship_combine: 2, ship_arrange: true })) === JSON.stringify([
  'Courier Australia-wide: $15', 'Brisbane metro (Queensland only): $8', 'Combined shipping, with another item from this seller: $2', 'Shipping arranged after the sale: the seller sends you the cost'])
  && deliveryLines({ pickup: 'none', ship_free: true, ship_combine: 2 }).length === 1 && deliveryLines({ pickup: 'allowed', shipping: COSTS, ship_combine: null }).length === 3);
const combine = { key: 'combine', kind: 'combine', label: SHIP_WORDS.combine, cost: 2, per: 'item' };
ok('combined: what it comes to, as a shipping cost does', shipTotal(combine, 3) === 6 && shipTotal({ ...combine, per: 'order' }, 3) === 2 && shippingCell(combine, 6, 3) === '$6 ($2 each)'
  && shippingCell({ ...combine, cost: 0 }, 0, 1) === 'Free');
ok('combined: what the buyer\'s told before they choose it', DELIVERY_WORDS.combineOnly === "Only once you've bought another item from this seller that's being sent to you and isn't paid for yet."
  && DELIVERY_WORDS.combineWith('Bosch alternator 12V 90A', 'TB-10432', '12 Example St, Paddington QLD 4064') === "It's sent with your Bosch alternator 12V 90A (TB-10432), to 12 Example St, Paddington QLD 4064."
  && DELIVERY_WORDS.combined('TB-10432') === 'Sent with their other purchase from you (TB-10432).');
// the seller's words are the database's (delivery_seller_said(), sale_seller_text())
const said = sellerDeliverySaid({ kind: 'combine', label: SHIP_WORDS.combine, with: 'TB-10432' });
ok('combined: the seller\'s words', said === 'They chose combined shipping: send it with their other purchase from you (TB-10432). Their address is in your seller dashboard.'
  && m92.includes(`when 'combine' then 'They chose combined shipping: send it with their other purchase from you'`)
  && sellerDeliverySaid({ kind: 'combine' }) === 'They chose combined shipping: send it with their other purchase from you. Their address is in your seller dashboard.');
ok('combined: what the seller\'s paid', sellerPayLine(120, { kind: 'combine', with: 'TB-1' }, 6).startsWith('The buyer pays you the $126 directly ($120 plus $6 shipping),')
  && m92.includes("p_delivery->>'kind' in ('ship', 'combine')"));
ok('combined: what the buyer\'s told to pay', directPayLine(120, null, { kind: 'combine' }, 6).startsWith('Pay the seller $126 ($120 plus $6 combined shipping) directly by bank transfer within 3 business days.')
  && directPayLine(120, null, { kind: 'combine' }, 6).endsWith('they send it with your other purchase, to the address you gave.')
  && directPayLine(120, null, { kind: 'combine' }, 0).startsWith("Pay the seller $120 directly by bank transfer within 3 business days: it's sent with your other purchase, at no extra shipping."));
ok('combined: the database refuses it with nothing to send it with', m92.includes("'delivery_pick:combined shipping is only for an item sent with another you''ve bought from this seller and haven''t paid for yet'")
  && errorWords("delivery_pick:combined shipping is only for an item sent with another you've bought from this seller and haven't paid for yet").text
    === "Combined shipping is only for an item sent with another you've bought from this seller and haven't paid for yet.");

// a stock file names one: its own column, or by name in its shipping (the reference site's bulk listing tool)
const col = STOCK_COLUMNS.find((c) => c.key === 'ship_template');
ok('stock: a Shipping template column, for parts and gear', col?.head === 'Shipping template' && col.what.startsWith('For parts and gear')
  && STOCK_COLUMNS.find((c) => c.key === 'shipping')?.what.includes('the name of one of your shipping templates') && STOCK_WORDS.badShipping.includes('the name of one of your shipping templates'));
ok('stock: a name it hasn\'t got, in words', STOCK_WORDS.noTemplate.replace('{name}', 'Pallet') === "There's no shipping template called Pallet. Check its name on your Shipping templates page.");

// the success fee: a business's on the price and the shipping, the way the reference site charges its in-trade sellers
ok('fee: a business\'s on the price and the shipping chosen with it', m92.includes("l.seller_type = 'business' and i.delivery->>'kind' in ('ship', 'combine')")
  && m92.includes('success_fee_for(i.price + v_ship)') && m92.includes(" (on the price and the shipping)"));
ok('fee: the sell page says so', SELL_PAGE.partsFee(0.099, 409) === 'A success fee of 9.9% of the price when it sells (for a business, of the price and the shipping), at most $409, taken from your balance.');


// ---------- delivery times, sending it and the Free shipping filter (migration 93) ----------
{
  const m93 = fs.readFileSync(new URL('../../supabase/migrations/20261231000093_delivery_times.sql', import.meta.url), 'utf8');
  const { SHIP_TIMES, HANDLING_DAYS, CUTOFFS, cutoffLabel, dispatchLine, arriveLine, sendByLine, trackingLine, sentProblem } = await import('../../src/lib/shipping.ts');
  const { FILTER_KEYS, cleanFilters, describeParts, filterGroups, GROUP_KEYS, parseQuery } = await import('../../src/lib/search.ts');
  ok('times: the delivery times are the database\'s keys', m93.includes(`array[${SHIP_TIMES.map(([k]) => `'${k}'`).join(', ')}]`) && SHIP_TIMES[3][1] === '2–5 business days');
  ok('times: handling times 0 to 10, the database\'s', HANDLING_DAYS.length === 11 && HANDLING_DAYS[0][1] === 'The same business day' && HANDLING_DAYS[10][1] === '10 business days'
    && m93.includes('handling between 0 and 10'));
  ok('times: cut-offs every half hour, 6am to 9pm', CUTOFFS.length === 31 && CUTOFFS[0].join() === '06:00,6am' && CUTOFFS[17].join() === '14:30,2:30pm' && cutoffLabel('12:00') === '12pm'
    && cutoffLabel('00:30') === '12:30am' && cutoffLabel('24:00') === '');
  for (const [key, code] of [['handling', 'choose how many business days you take to send it, from 0 to 10'], ['cutoff', 'choose your order cut-off time'],
    ['times', 'choose how long delivery takes for each shipping option']]) {
    ok(`times: refusal ${key} is the database's`, m93.includes(`'ship_template:${code}'`) && errorWords(`ship_template:${code}`).text === TEMPLATE_ERRORS[key], TEMPLATE_ERRORS[key]);
  }
  ok('times: a template that ships needs them', templateProblem(t({ handling: null })) === TEMPLATE_ERRORS.handling && templateProblem(t({ handling: 11 })) === TEMPLATE_ERRORS.handling
    && templateProblem(t({ cutoff: '25:00' })) === TEMPLATE_ERRORS.cutoff && templateProblem(t({ times: ['2-5'] })) === TEMPLATE_ERRORS.times
    && templateProblem(t({ times: ['2-5', '2-9'] })) === TEMPLATE_ERRORS.times && templateProblem(t({ handling: 0 })) === null);
  ok('times: free shipping\'s one, and none for one that doesn\'t ship', templateProblem(t({ shipping: [], ship_free: true, times: ['1-3'] })) === null
    && templateProblem(t({ shipping: [], ship_free: true })) === TEMPLATE_ERRORS.times && templateProblem(t({ pickup: 'must', shipping: [], handling: null, times: [] })) === null
    && templateProblem(t({ shipping: [], ship_arrange: true, handling: null, times: [] })) === null);
  ok('times: the cut-off is on the seller\'s own clock', templateLines(t(), 'WA').includes('Sent within 2 business days of payment (paid by 2pm Perth time on a business day counts from that day).')
    && templateLines(t(), 'WA')[0] === 'Pick-up from the seller', JSON.stringify(templateLines(t(), 'WA')));
  ok('times: a template\'s lines say them', JSON.stringify(templateLines(t({ state: 'QLD' }))) === JSON.stringify(['Pick-up from the seller', 'Courier Australia-wide: $15 (2–5 business days)',
    'Brisbane metro (Queensland only): $8 (1–2 business days)', 'Sent within 2 business days of payment (paid by 2pm Brisbane time on a business day counts from that day).', TEMPLATES_PAGE.perLine('item')]), JSON.stringify(templateLines(t())));
  ok('times: how quickly it\'s sent, on the seller\'s clock', dispatchLine(2, '14:00', 'WA') === 'Sent within 2 business days of payment (paid by 2pm Perth time on a business day counts from that day).'
    && dispatchLine(1, null, 'QLD') === 'Sent within 1 business day of payment.' && dispatchLine(0, '09:30', 'VIC') === "Sent the same business day when it's paid by 9:30am Melbourne time."
    && dispatchLine(null, '14:00', 'QLD') === null);
  ok('times: the estimated delivery, the day it\'s sent by and how', arriveLine(['2026-12-29', '2027-01-04']) === 'Estimated delivery: Tuesday 29 December to Monday 4 January'
    && arriveLine(['2026-12-24', '2026-12-24']) === 'Estimated delivery: Thursday 24 December' && arriveLine(null) === null
    && sendByLine('2026-12-23', true) === 'Send it by Wednesday 23 December.' && sendByLine('2026-12-23', false) === 'The seller sends it by Wednesday 23 December.'
    && trackingLine('Australia Post', '33ABC1234') === 'Tracking number: 33ABC1234 (Australia Post).' && trackingLine('Couriers Please', '') === 'Sent with Couriers Please.'
    && trackingLine(null, null) === null && m93.includes("'Tracking number: ' || p_number || coalesce(' (' || nullif(p_courier, '') || ')', '') || '.'")
    && m93.includes("'Sent with ' || p_courier || '.'"));
  ok('sending: the courier and number checks are the database\'s words', sentProblem('Aus Post!!', null) === DELIVERY_WORDS.courierProblem && sentProblem(null, 'AB 12 34') === null
    && sentProblem(null, 'A'.repeat(41)) === DELIVERY_WORDS.numberProblem && m93.includes("'ship_sent:give the courier''s name in up to 40 letters and numbers'")
    && errorWords("ship_sent:give the courier's name in up to 40 letters and numbers").text === DELIVERY_WORDS.courierProblem
    && errorWords('ship_sent:give the tracking number in up to 40 letters and numbers').text === DELIVERY_WORDS.numberProblem);
  ok('search: free=1, the reference site\'s Free shipping filter', FILTER_KEYS.includes('free') && cleanFilters({ free: '1' }).free === '1' && !cleanFilters({ free: 'yes' }).free
    && describeParts({ free: '1' }).join() === 'Free shipping' && GROUP_KEYS.shipping.join() === 'free' && m93.includes("if f->>'free' = '1' then w := array_append(w, 'l.ship_free'::text); end if;")
    && m93.includes("and ((s.query->>'free') is distinct from '1' or l.ship_free)") && m93.includes("'ship_free', l.ship_free"));
  ok('search: Shipping in Refine for parts and everything, not a car', filterGroups('car-parts').includes('shipping') && filterGroups(null).includes('shipping')
    && filterGroups('car-stereos').includes('shipping') && !filterGroups('cars').includes('shipping') && !filterGroups('boats').includes('shipping'));
  ok('search: "free shipping" read from words', parseQuery('brake pads free postage').f.free === '1', JSON.stringify(parseQuery('brake pads free postage')));
}

// ---------- shipping by destination, and delivery estimates in search (migration 94) ----------
{
  const m94 = fs.readFileSync(new URL('../../supabase/migrations/20261231000094_delivering_to.sql', import.meta.url), 'utf8');
  const { SHIP_DESTS, shipPlace, shipDestName, destOnly, shipTimeDays, cardShipping, reachProblem, CARD_SHIP, DELIVER_TO } = await import('../../src/lib/shipping.ts');
  const { cleanShipping } = await import('../../src/lib/listItem.ts');
  ok('destinations: Australia-wide or one state or territory, the database\'s', SHIP_DESTS.join() === 'AU,ACT,NSW,NT,QLD,SA,TAS,VIC,WA'
    && m94.includes(`select p in (${SHIP_DESTS.map((c) => `'${c}'`).join(', ')})`) && m94.includes(`e->>'to' in (${SHIP_DESTS.map((c) => `'${c}'`).join(', ')})`));
  ok('destinations: their words, the database\'s', SHIP_DESTS.every((c) => m94.includes(`when '${c}' then '${shipPlace(c)}'`)) && shipPlace('nt') === 'the Northern Territory'
    && shipPlace('XX') === '' && shipDestName('ACT') === 'Australian Capital Territory' && shipDestName('AU') === 'Australia-wide' && destOnly('QLD') === 'Queensland only'
    && destOnly('AU') === null && destOnly(null) === null);
  ok('destinations: the refusals are the database\'s', m94.includes("'ship_template:choose where each shipping option delivers to'")
    && errorWords('ship_template:choose where each shipping option delivers to').text === TEMPLATE_ERRORS.to
    && m94.includes("'delivery_pick:that shipping option only delivers to %', ship_place(v_choice->>'to')")
    && errorWords('delivery_pick:that shipping option only delivers to Queensland').text === reachProblem({ kind: 'ship', to: 'QLD' }, 'NSW'));
  ok('destinations: a template that ships names one for every cost', templateProblem(t({ shipping: [{ label: 'Courier', cost: 15 }, COSTS[1]] })) === TEMPLATE_ERRORS.to
    && templateProblem(t({ shipping: [{ label: 'Courier', cost: 15, to: 'Perth' }] , times: ['2-5'] })) === TEMPLATE_ERRORS.to
    && templateProblem(t({ shipping: [], ship_free: true, times: ['1-3'] })) === null && templateProblem(t({ pickup: 'must', shipping: [], handling: null, times: [] })) === null);
  ok('destinations: kept with a cost, never one that isn\'t', JSON.stringify(cleanShipping([{ label: 'Courier', cost: 15, to: 'qld' }, { label: 'Post', cost: 9, to: 'Perth' }]))
    === JSON.stringify([{ label: 'Courier', cost: 15, to: 'QLD' }, { label: 'Post', cost: 9 }]));
  ok('destinations: a buyer\'s address fits the option', reachProblem({ kind: 'ship', to: 'QLD' }, 'qld') === null && reachProblem({ kind: 'ship', to: 'AU' }, 'WA') === null
    && reachProblem({ kind: 'ship' }, 'WA') === null && reachProblem({ kind: 'free', to: 'QLD' }, 'WA') === null
    && reachProblem({ kind: 'ship', to: 'NT' }, 'SA') === 'That shipping option only delivers to the Northern Territory.');
  ok('destinations: the delivery times\' days', JSON.stringify([shipTimeDays('2-5'), shipTimeDays('1'), shipTimeDays('2-9')]) === '[[2,5],[1,1],null]');
  const L = (o = {}) => ({ status: 'live', pickup: 'allowed', ship_free: false, shipping: COSTS, ship_arrange: false, ship_handling: 2, ship_times: ['2-5', '1-2'], ...o });
  const say = (l, st) => { const x = cardShipping(l, st); return x ? [x.line, x.eta] : null; };
  for (const [what, l, st, want] of [
    ['not knowing where: from the cheapest', L(), null, ['Shipping from $8', null]],
    ['in Queensland: the cheapest that reaches them, and when', L(), 'QLD', ['$8 shipping to Queensland', 'Expected delivery in 3–4 business days']],
    ['in New South Wales: Australia-wide, and when', L(), 'NSW', ['$15 shipping Australia-wide', 'Expected delivery in 4–7 business days']],
    ['not knowing where, an Australia-wide cheapest says so', L({ shipping: [COSTS[0]], ship_times: ['2-5'] }), null, ['$15 shipping Australia-wide', 'Expected delivery in 4–7 business days']],
    ['free shipping, and when', L({ ship_free: true, shipping: [], ship_times: ['1-3'] }), 'VIC', ['Free shipping', 'Expected delivery in 3–5 business days']],
    ['free shipping without delivery times', L({ ship_free: true, shipping: [], ship_handling: null, ship_times: null }), null, ['Free shipping', null]],
    ['options that don\'t say where', L({ shipping: [{ label: 'Own courier', cost: 20 }], ship_handling: null, ship_times: null }), 'VIC', ['Shipping from $20', null]],
    ['none that reach them', L({ shipping: [COSTS[1]], ship_times: ['1-2'] }), 'VIC', ['No shipping to Victoria', null]],
    ['the territories with "the"', L({ shipping: [{ label: 'Darwin courier', cost: 9.5, to: 'NT' }], ship_times: ['1'] }), 'NT', ['$9.50 shipping to the Northern Territory', 'Expected delivery in 3 business days']],
    ['a free cost', L({ shipping: [{ label: 'Courier', cost: 0, to: 'AU' }], ship_handling: 0, ship_times: ['1'] }), 'WA', ['Free shipping Australia-wide', 'Expected delivery in 1 business day']],
    ['priced after the sale', L({ shipping: [], ship_arrange: true }), 'QLD', ['Shipping available', null]],
    ['a pick-up', L({ pickup: 'must', shipping: [] }), 'QLD', null],
    ['nothing once it\'s closed', L({ status: 'sold' }), 'QLD', null],
  ]) {
    const got = say(l, st); ok(`cards: ${what}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
  ok('cards: the reference site\'s words', CARD_SHIP.free === 'Free shipping' && CARD_SHIP.available === 'Shipping available' && CARD_SHIP.eta(3, 5) === 'Expected delivery in 3–5 business days'
    && DELIVER_TO.label === 'Delivering to');
  ok('lines: a cost for one state says so', JSON.stringify(deliveryLines({ pickup: 'none', shipping: COSTS })) === JSON.stringify(['Courier Australia-wide: $15', 'Brisbane metro (Queensland only): $8']));
}

// ---------- sending it on time (migration 95): a week is 5 business days, where it's up to, and what's still to send ----------
{
  const m95 = fs.readFileSync(new URL('../../supabase/migrations/20261231000095_send_reminders.sql', import.meta.url), 'utf8');
  const { SEND_WEEK_DAYS, sendByLine, toSendList } = await import('../../src/lib/shipping.ts');
  const { MY_WORDS } = await import('../../src/lib/sellWords.ts');
  ok('a week: 5 business days, as the database says', SEND_WEEK_DAYS === 5 && /function public\.ship_week_days\(\) returns int\s+language sql immutable as \$\$ select 5 \$\$/.test(m95));
  // the states the database gives are the ones the lines know
  for (const st of ["'sent'", "'late'", "'today'", "'due'"]) ok(`states: ${st} is the database's`, m95.includes(`then ${st}`) || m95.includes(`else ${st}`));
  const D = '2026-12-23';
  ok('lines: due, to the seller and the buyer, as before', sendByLine(D, true) === 'Send it by Wednesday 23 December.' && sendByLine(D, false, 'due') === 'The seller sends it by Wednesday 23 December.'
    && sendByLine(D, true, 'sent') === 'Send it by Wednesday 23 December.');
  ok('lines: due today', sendByLine(D, true, 'today') === 'Send it today, Wednesday 23 December.' && sendByLine(D, false, 'today') === 'The seller sends it today, Wednesday 23 December.');
  ok('lines: late, with what to do now', sendByLine(D, true, 'late') === 'Late: it was due to be sent by Wednesday 23 December. Send it as soon as you can and mark it as sent, or tell your buyer what\'s holding it up.'
    && sendByLine(D, false, 'late') === 'It was due to be sent by Wednesday 23 December and isn\'t marked as sent yet. Ask the seller what\'s happening.');
  ok('lines: none without a day', sendByLine(null, true, 'late') === null && sendByLine('nope', false, 'today') === null);
  // the reminders say the same in their own words: the day it's due, the courier and tracking number, telling the buyer
  ok('reminders: the morning it\'s due, and late the next business day, at 8 am on the seller\'s clock', m95.includes("'Send it today: ' || v_what") && m95.includes("'Late: send ' || v_what")
    && m95.includes("v_at::time < time '08:00'") && m95.includes('ship_business_day(v_today, r.state)') && m95.includes("'ship-due:' || r.id") && m95.includes("'ship-late:' || r.id"));
  const rows = [
    { id: 1, title: 'Alternator', sales: [{ sale: { invoice: 'a', ref: 'TB-3', quantity: 2, send_state: 'due', send_by: '2026-12-30' } },
      { sale: { invoice: 'b', ref: 'TB-2', quantity: 1, send_state: 'sent', send_by: '2026-12-22' } }, { sale: null }], sale: { invoice: 'a', ref: 'TB-3', quantity: 2, send_state: 'due', send_by: '2026-12-30' } },
    { id: 2, title: 'Spotlights', sale: { invoice: 'c', ref: 'TB-5', quantity: 1, send_state: 'late', send_by: '2026-12-21' } },
    { id: 3, title: 'Horn', sale: { invoice: 'd', ref: 'TB-6', quantity: 1, send_state: 'today', send_by: '2026-12-23' } },
    { id: 4, title: 'Wheel nuts', sale: { invoice: 'e', ref: 'TB-7', quantity: 1, send_state: 'due', send_by: '2026-12-24' } },
    { id: 5, title: 'Picked up', sale: { invoice: 'f', ref: 'TB-8', quantity: 1, send_state: null, send_by: null } },
    { id: 6, title: 'Odd', sale: { invoice: 'g', ref: 'TB-9', quantity: 1, send_state: 'constructor', send_by: '2026-12-20' } },
  ];
  ok('to send: late, then today, then by the day; a Buy Now only listing\'s purchases once each; never what\'s sent or picked up',
    JSON.stringify(toSendList(rows).map((x) => [x.lot, x.invoice, x.state, x.what, x.sendBy])) === JSON.stringify([
      [2, 'c', 'late', 'Spotlights', '2026-12-21'], [3, 'd', 'today', 'Horn', '2026-12-23'], [4, 'e', 'due', 'Wheel nuts', '2026-12-24'], [1, 'a', 'due', '2 × Alternator', '2026-12-30']]),
    JSON.stringify(toSendList(rows)));
  ok('to send: its words', MY_WORDS.toSend === 'To send' && MY_WORDS.toSendLead.startsWith('Your buyers have paid') && MY_WORDS.showIt === 'Show it');
}

// a template's delivery times by its rows on the page, however far it's filled in (both websites' form, and both apps')
ok('times: one for each cost, one for free shipping, and kept as they are', JSON.stringify(timeRows({ ship_free: false, shipping: [{}, {}], times: ['2-5'] })) === '["2-5",""]'
  && JSON.stringify(timeRows({ ship_free: true, shipping: [], times: ['1', '2-5'] })) === '["1"]' && JSON.stringify(timeRows({ ship_free: false, shipping: [], times: ['1'] })) === '[]');

console.log(`shiptemplates: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
