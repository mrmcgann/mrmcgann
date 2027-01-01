// Shipping estimates and Book a courier (migration 162; register section 116): the limits, what's wrong with a parcel or a booking and
// what a member can say is wrong with one are the database's, word for word; the functions it writes out again are the ones they
// replace with only this added; a booking is paid for first, at more than it costs us and never for more than was paid; nobody's email
// goes to a courier; what our team sees has words for everything the database can say; and the legal copy says the same.
import fs from 'fs';
import {
  COURIER_FORM, COURIER_HELP, COURIER_LIMITS, COURIER_NEVER, COURIER_PAGE, COURIER_PLACES, COURIER_PROBLEMS, COURIER_SAID, COURIER_SALE, ESTIMATE_WORDS, PARCEL_LIMITS, PARCEL_PROBLEMS, PARCEL_WORDS,
  courierAgree, courierDayLine, courierEndProblem, courierFacts, courierOption, courierOver, courierPickup, courierProblem, courierSaleLine, courierTodo, courierUnder, estimateChoices, estimatePlace, estimateTime,
  parcelDraft, parcelFrom, parcelLine, parcelProblem, withEstimate,
} from '../../src/lib/courier.ts';
import { SHIP_MAX, SHIP_TIMES } from '../../src/lib/shipping.ts';
import { SERVICE_NAMES } from '../../src/lib/services.ts';
import { COURIERS_ADMIN } from '../../src/lib/staffWords.ts';
import { QUEUE_DAYS } from '../../src/lib/queueWords.ts';
import { APP_LINK_PATHS } from '../../src/lib/appLinks.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { legalDoc } from '../../src/content/marketplace.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const { file, sql } = migration('000162_book_a_courier');
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? String(v) : v && typeof v === 'object' ? Object.values(v).map(text).join(' \n ') : '');
const json = (name) => JSON.parse(/'(\{[\s\S]*\})'::jsonb/.exec(fnText(sql, name))[1]);
// the database's refusals, as members read them: 'courier:add the …' and '' for an apostrophe
const refusals = (name) => [...fnText(sql, name).matchAll(/raise exception 'courier:((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
const spoken = (s) => `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;

// ---------- the functions written out again ----------
const COPIES = [
  ['pay_service_on_account', [["s.amount, '4170', service_name", 's.amount, service_account(s.kind), service_name']]],
  ['ledger_service', [["ledger_line('4170', -(s.amount - s.gst))", 'ledger_line(service_account(s.kind), -(s.amount - s.gst))']]],
  ['service_deliver', [["  if s.kind = 'report' then", "  if s.kind = 'courier' then perform courier_paid(s.id); end if;\n  if s.kind = 'report' then"]]],
  ['fee_refund_of', [["when 'service' then 'Vehicle check or report' when", "when 'service' then case c.fee_account when '4180' then 'Courier' else 'Vehicle check or report' end when"]]],
  ['ledger_fee_refund', [["when 'service' then '4170'", "when 'service' then (select service_account(kind) from service_sales where id = r.fee_id)"],
    ["when 'service' then 'a vehicle check or report' when", "when 'service' then (select case when kind in ('courier', 'courier_extra') then 'a courier booking' else 'a vehicle check or report' end from service_sales where id = r.fee_id) when"]]],
  ['ledger_billing_charge', [["when 'service' then 'vehicle check or report' when", "when 'service' then case c.fee_account when '4180' then 'courier' else 'vehicle check or report' end when"]]],
  ['market_daily_money', [['sum(v.amount - v.gst) from service_sales v', 'sum(service_income(v)) from service_sales v', 2],
    ["-- another background check, or a vehicle history report (migration 159), less any given back", "-- another background check, or a vehicle history report (migration 159), and what's ours of a courier (migration 162), less any given back"]]],
  ['shipping_templates_of', [["'times', t.times,\n", "'times', t.times, 'parcel', t.parcel,\n"]]],
  ['sale_contacts', [["    'seller_refunded_at', i.seller_refunded_at,\n", "    'seller_refunded_at', i.seller_refunded_at,\n    -- the courier either of them has booked for it (migration 162), and where it is now; and what one can do for whoever's looking\n    'courier', courier_on_sale(i.id), 'courier_can', courier_can(i.id),\n"]]],
  ['ship_send_reminders', [["       and i.send_by <= (p_now at time zone 'Australia/Sydney')::date\n",
    "       and i.send_by <= (p_now at time zone 'Australia/Sydney')::date\n       -- a courier's coming for it (migration 162): they're reminded of that instead\n       and not exists (select 1 from courier_bookings c where c.invoice_id = i.id and c.status in ('waiting', 'booked') and c.day >= (p_now at time zone state_tz(l.state))::date)\n"]]],
  ['account_deletion_blockers', [["      then 'Your cash-out is still on its way.' end,\n", "      then 'Your cash-out is still on its way.' end,\n    -- a courier they've booked (migration 162): it could still be cancelled, or charged for\n    case when exists (select 1 from courier_bookings k where k.user_id = p_user and k.status in ('waiting', 'booked', 'collected'))\n      then 'A courier you booked hasn''t delivered yet.' end,\n"]]],
  ['queue_days', [['"message": 1, ', '"message": 1, "courier": 1, ']]],
  ['staff_queue_roles', [['"message": ["support"],', '"message": ["support"], "courier": ["support"],']]],
  ['staff_page_roles', [['"messages": ["support"],', '"messages": ["support"], "couriers": ["support", "finance"],']]],
  ['queue_items', [["\n$$;", `
  union all
  -- a courier booking that needs a hand (migration 162): the courier's trouble with it, a charge to look at, or what its member told us
  select 'courier', k.id::text, k.trouble_at, null, business_days_from(k.trouble_at, (d.j->>'courier')::int), k.user_id,
         jsonb_build_object('ref', courier_ref(k.id), 'what', k.trouble, 'note', k.trouble_note, 'carrier', k.carrier, 'route', k.route)
    from d, courier_bookings k
   where k.trouble is not null and k.dealt_at is null
$$;`]]],
];
for (const [name, changes] of COPIES) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only this added`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
// service_name() names what it adds, and is a line long
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file)).sort(), [...COPIES.map(([n]) => n), 'service_name'].sort());
// (migration 163 adds lenders to the queue: listingoffers.test.mjs holds its copies to these; migration 165 a boost to
// what's sold on its own: boosts.test.mjs; migration 168 its two staff pages: articles.test.mjs; and migration 170 the
// listings Claude passed that a person looks at: checks.test.mjs. Migration 175 only reads from somewhere quicker: rush.test.mjs; 178 adds the Updates page:
// safeupdates.test.mjs; 179 the Backup city's: backupcity.test.mjs; 180 Early warning's: earlywarning.test.mjs; 182 Two people: staffroles.test.mjs; and 181 puts sale_contacts() behind one that says when the
// account was changed, leaving this one as it is: kept.test.mjs)
const later = writtenAgain(COPIES.map(([n]) => n), file).filter((f) => !/000(163|165|168|170|175|178|179|180|181|182|184)_/.test(f));
ok('copies: nothing after migration 162 changes them again but migrations 163, 165, 168, 170, 175, 178 to 182 and 184 (or this test moves on with them)', later.length === 0, later);

// ---------- the limits, and what a courier takes ----------
same('limits: as courier_limits() has them', json('courier_limits'), COURIER_LIMITS);
same('limits: as parcel_limits() has them', json('parcel_limits'), PARCEL_LIMITS);
const said = [...fnText(sql, 'parcel_problem').matchAll(/(?:return|then|else) '((?:[^']|'')*)'/g)].map((m) => spoken(m[1].replaceAll("''", "'")));
same('a parcel: what is wrong with it, word for word', [...new Set(said)].sort(), Object.values(PARCEL_PROBLEMS).sort());
const box = { kind: 'box', length: 40, width: 30, height: 20, weight: 5 };
same('a parcel: fine, then each thing that can be wrong', [box, null, { ...box, kind: 'tube' }, { ...box, length: 40.5 }, { ...box, height: 0 }, { ...box, length: 151 }, { ...box, length: 100, width: 60, height: 50 }, { ...box, weight: 25.1 },
  { ...box, weight: undefined }, { ...box, weight: 0.05 }, { ...box, weight: 5.25 }, { ...box, count: 11 }, { ...box, count: 0 }, { ...box, kind: 'bag', length: 46 }, { ...box, kind: 'bag', length: 30, width: 20, height: 10, weight: 5.1 }].map(parcelProblem),
  [null, PARCEL_PROBLEMS.kind, PARCEL_PROBLEMS.kind, PARCEL_PROBLEMS.size, PARCEL_PROBLEMS.size, PARCEL_PROBLEMS.boxSize, PARCEL_PROBLEMS.boxSize, PARCEL_PROBLEMS.boxWeight, PARCEL_PROBLEMS.noWeight, PARCEL_PROBLEMS.weight, PARCEL_PROBLEMS.weight,
    PARCEL_PROBLEMS.count, PARCEL_PROBLEMS.count, PARCEL_PROBLEMS.bagSize, PARCEL_PROBLEMS.bagWeight]);
ok('a parcel: the hints are the limits', PARCEL_WORDS.bagHint.includes(`${PARCEL_LIMITS.bag.side} cm`) && PARCEL_WORDS.bagHint.includes(`${PARCEL_LIMITS.bag.kg} kg`) && PARCEL_WORDS.boxHint.includes(`${PARCEL_LIMITS.box.side} cm`)
  && PARCEL_WORDS.boxHint.includes(`${PARCEL_LIMITS.box.kg} kg`));
same('a parcel: said on one line', [parcelLine(box), parcelLine({ ...box, count: 4 }), parcelLine({ ...box, kind: 'bag', count: 2 }), parcelLine(null)], ['Box, 40 × 30 × 20 cm, 5 kg', '4 boxes, each 40 × 30 × 20 cm, 5 kg', '2 bags, each 40 × 30 × 20 cm, 5 kg', '']);
same('a parcel: typed and back again', parcelFrom(parcelDraft({ ...box, count: 2 })), { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 2 });
same('a parcel: half typed says what is missing, never a wrong number', parcelProblem(parcelFrom({ ...parcelDraft(null), length: '4o', width: '30', height: '20', weight: '5' })), PARCEL_PROBLEMS.size);

// ---------- what a courier would cost, put on a listing ----------
const places = migration('000123_').sql;
ok('estimates: every place is in our list of places', COURIER_PLACES.every((p) => [p.city, p.region].filter(Boolean).every((x) => places.includes(`${x.suburb}`) && places.includes(x.postcode))));
same('estimates: every state and territory once', COURIER_PLACES.map((p) => p.state).sort(), ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA']);
const states = COURIER_PLACES.map((p, i) => ({ state: p.state, city: { price: 10 + i, days: [1, 2] }, region: p.region ? { price: 14.5 + i, days: [2, 5] } : null }));
const ways = estimateChoices(states);
same('estimates: a price for each state, main cities only, or one price', ways.map((w) => [w.key, w.options.length]), [['region', 8], ['city', 8], ['wide', 1]]);
ok('estimates: a price for a state covers its regional areas, and one price covers every state', ways[0].options.every((o) => o.cost === Math.max(states.find((s) => s.state === o.to).city.price, states.find((s) => s.state === o.to).region?.price ?? 0))
  && ways[2].options[0].cost === Math.max(...ways[0].options.map((o) => o.cost)) && ways[2].options[0].to === 'AU');
ok('estimates: every option is one a listing takes', ways.every((w) => w.options.length <= SHIP_MAX && w.options.every((o) => o.label.length <= 40 && SHIP_TIMES.some(([k]) => k === o.time))),
  ways.flatMap((w) => w.options.map((o) => o.label)).filter((l) => l.length > 40));
same('estimates: a state nobody goes to is left out, and then there is no one price', estimateChoices(states.map((s) => (s.state === 'NT' ? { state: 'NT', city: null, region: null } : s))).map((w) => [w.key, w.options.length]), [['region', 7], ['city', 7]]);
same('estimates: the seller\'s own costs stay, the last estimate\'s go', withEstimate([{ label: 'Brisbane metro, I deliver', cost: 10 }, { label: 'Courier to Queensland', cost: 9 }], ways[2].options).map((o) => o.label), ['Brisbane metro, I deliver', 'Courier Australia-wide']);
same('estimates: the delivery time that covers it', [[1, 1], [1, 2], [2, 5], [2, 4], [9, 30], null].map(estimateTime), ['1', '1-2', '2-5', '2-5', '7-15', '1']);
ok('estimates: said to be estimates, and what the real price goes by', /These are estimates/.test(ESTIMATE_WORDS.foot) && /exact price when you book/.test(ESTIMATE_WORDS.foot) && fnText(sql, 'courier_estimate_price').includes('ceil(courier_price(p_cost) * 2) / 2'));
same('estimates: a state as an option names it', ['QLD', 'NT', 'ACT'].map(estimatePlace), ['Queensland', 'the Northern Territory', 'the ACT']);

// ---------- booking one ----------
const end = (o = {}) => ({ name: 'Sam Lee', company: null, line1: '4 Hill St', line2: null, suburb: 'Dubbo', state: 'NSW', postcode: '2830', phone: '0491 570 156', ...o });
const fine = { option: 'swift', day: '2027-01-05', contents: 'Brake calipers', note: '', from: end(), to: end({ name: 'Bo Carter' }), agree: true };
same('a booking: nothing wrong, then what is, in the order the database asks', [fine, { ...fine, option: null }, { ...fine, day: '' }, { ...fine, contents: 'ab' }, { ...fine, note: 'x'.repeat(101) }, { ...fine, agree: false }].map(courierProblem),
  [null, COURIER_PROBLEMS.option, COURIER_PROBLEMS.day, COURIER_PROBLEMS.contents, COURIER_PROBLEMS.note, COURIER_PROBLEMS.agree]);
const start = refusals('courier_start').map(spoken), party = refusals('courier_party').map((s) => spoken(s).replaceAll('%', '{side}'));
for (const k of ['option', 'day', 'contents', 'note', 'agree']) ok(`a booking: "${k}" in courier_start()'s own words`, start.includes(COURIER_PROBLEMS[k]), COURIER_PROBLEMS[k]);
for (const k of ['name', 'company', 'street', 'poBox', 'phone']) ok(`a booking: "${k}" in courier_party()'s own words`, party.includes(COURIER_PROBLEMS[k]), COURIER_PROBLEMS[k]);
ok('a booking: every refusal reads as a sentence', refusals('courier_start').every((r) => { const e = errorWords(`courier:${r}`); return e.text === spoken(r) && !e.unexpected; }), errorWords(`courier:${refusals('courier_start')[0]}`));
same('an address: a street, never a box or a locker', ['PO Box 12', 'P.O. Box 7', 'GPO Box 2', 'Locked Bag 4', 'Parcel Locker 10', '12 Boxer St', '4 Poplar Ave'].map((line1) => courierEndProblem(end({ line1 }), 'to') === null), [false, false, false, false, false, true, true]);
same('an address: an Australian number, however it is typed', ['0491 570 156', '+61 491 570 156', '(07) 3000 0000', '1300 555 555', '13 12 11', '12345', '+64 21 555 5555'].map((phone) => courierEndProblem(end({ phone }), 'from') === null), [true, true, true, true, true, false, false]);
ok('an address: never an email address, theirs or ours', !/email/i.test(fnText(sql, 'courier_party')) && !/'email'/.test(fnText(sql, 'courier_take')) && !/'email'/.test(fnText(sql, 'courier_doc')));
ok('a booking: only ever for a member who is authenticated', fnText(sql, 'courier_start').includes("if f.authenticated_at is null then raise exception 'not_authenticated'") && /authenticated/.test(COURIER_FORM.authenticate));
ok('a sale: only once its payment is confirmed, and one courier at a time', fnText(sql, 'courier_start').includes("if i.status <> 'paid'") && /create unique index if not exists courier_bookings_one[^;]+status in \('waiting', 'booked', 'collected'\)/.test(sql));

// ---------- the money: paid for first, and at more than it costs us ----------
const first = JSON.parse(/values \('couriers', '(\{[^']+\})'::jsonb\)/.exec(sql)[1]);
ok('the money: what goes on top starts inside what our team can set', first.percent >= COURIER_LIMITS.percentLeast && first.percent <= COURIER_LIMITS.percentMost && first.least >= COURIER_LIMITS.leastLeast && first.least <= COURIER_LIMITS.leastMost, first);
// a card payment costs us up to 3.5% and 30 cents (Stripe's price for a card from overseas; the GST on it we claim back): at the least our
// team can set, what's left of what goes on top after its own GST still covers it, from a $5 courier to a $200 one
const left = (cost, percent, least) => { const top = Math.max(cost * percent / 100, least); return top / 1.1 - ((cost + top) * 0.035 + 0.3); };
ok('the money: at the very least our team can set, a card payment is still covered', [5, 8, 12, 20, 21, 40, 80, 120, 200].every((c) => left(c, COURIER_LIMITS.percentLeast, COURIER_LIMITS.leastLeast) > 0), [5, 20, 40, 200].map((c) => left(c, COURIER_LIMITS.percentLeast, COURIER_LIMITS.leastLeast)));
ok('the money: nothing is priced while that is missing or too low', /when p_cost > 0 and x\.percent >= [^\n]+percentLeast[^\n]+ and x\.least >= [^\n]+leastLeast/.test(fnText(sql, 'courier_price')) && fnText(sql, 'courier_why_off').includes('when courier_price(10) is null'));
ok('the money: booked only once it is paid for', fnText(sql, 'service_deliver').includes("if s.kind = 'courier' then perform courier_paid(s.id); end if;") && fnText(sql, 'courier_paid').includes("status = 'waiting', next_at = now()")
  && fnText(sql, 'courier_take').includes("status in ('waiting', 'booked', 'collected', 'delivered')"));
ok('the money: never booked for more than was paid, and given back in full if it would be', fnText(sql, 'courier_prepared').includes('p_cost > b.price') && fnText(sql, 'courier_failed').includes('service_refund(b.sale_id'));
ok('the money: an extra charge is passed on at exactly what it is, and a big one waits for a person', fnText(sql, 'courier_extra').includes('v_more := round(p_total, 2) - b.extra_said') && !/courier_price/.test(fnText(sql, 'courier_extra'))
  && fnText(sql, 'courier_extra').includes("'extraMost'"));
ok('the money: what a courier charges us never reaches a member', fnText(sql, 'courier_quote_put').includes("jsonb_agg(o - 'cost'") && !/'cost'/.test(fnText(sql, 'courier_doc')) && !/'price'/.test(fnText(sql, 'courier_doc').split('if not p_mine then return v; end if;')[0]));
same('the money: what each is called on a tax invoice', [SERVICE_NAMES.courier, SERVICE_NAMES.courier_extra], ['Courier booking', 'Extra courier charge']);
same('over what the buyer paid', [courierOver(20.24, 14), courierOver(12, 14), courierOver(14, 14), courierOver(20, null)], ['$6.24 more than your buyer paid you for shipping.', null, null, null]);

// ---------- what each side's told ----------
const opt = courierOption({ key: 'a', carrier: 'Swift', price: 12.74, days: [1, 2], pickup: ['2027-01-05'], from: '09:00', to: '17:00' });
same('a price: how long, what happens at the door, and when they come', [opt.eta, opt.door, opt.when, opt.pickup[0].label, opt.print], ['1–2 business days', COURIER_FORM.left, 'between 9am and 5pm', 'Tuesday 5 January', true]);
same('the day: who has it ready', [courierDayLine('seller', opt.when), courierDayLine('buyer', null)], [`They come between 9am and 5pm. ${COURIER_FORM.dayHint}`, COURIER_FORM.dayBuyer]);
same('a price: whose printer its label needs', [courierUnder('seller', { eta: '1–2 business days', door: 'Left', print: true }), courierUnder('buyer', { eta: null, door: 'Left', print: true }), courierUnder('buyer', { eta: null, door: 'Left', print: false })],
  ['1–2 business days. Left. You print its label.', 'Left. The seller prints its label.', 'Left. No printer needed.']);
ok('the day: a buyer is never told to pack it, nor ticks that they have', /^The seller packs it/.test(COURIER_FORM.dayBuyer) && courierAgree('buyer') !== courierAgree('seller') && /checked with the seller/.test(courierAgree('buyer')) && courierAgree('other') === COURIER_FORM.agree);
const booked = { status: 'booked', mine: true, role: 'seller', print: true, number: 'SW1', ref: 'CB-00001', day: '2027-01-05', day_from: '09:00', day_to: '17:00', cancelling: false, missed: false, line: 'Swift picks it up on Tuesday 5 January.' };
same('what to do now: whoever hands it over packs it, labels it and puts it out', courierTodo(booked), [COURIER_PAGE.pack, COURIER_PAGE.print, `Leave it where the driver can find it on ${courierPickup('2027-01-05', '09:00', '17:00')}. You don't have to be home.`]);
same('what to do now: nothing once it has gone, or it is being cancelled; a buyer knows the seller has been told', [courierTodo({ ...booked, status: 'collected' }), courierTodo({ ...booked, cancelling: true }), courierTodo({ ...booked, role: 'buyer' }), courierTodo({ ...booked, missed: true })],
  [[], [], [COURIER_PAGE.sellerTold], [COURIER_PAGE.still]]);
ok("the sale: a seller whose buyer has sent one is told what to do, and everyone else where it is", courierSaleLine({ ...booked, mine: false, role: 'buyer' }, true).startsWith('Your buyer has sent a courier. Have it packed and out on Tuesday 5 January') && courierSaleLine(booked, true) === booked.line
  && courierSaleLine({ ...booked, role: 'buyer' }, false) === booked.line);
ok('its facts: the other side never sees what it cost', !courierFacts({ ...booked, parcel: box, contents: 'Brake calipers', signed: false }).some(([k]) => k === COURIER_PAGE.price));
const help = fnText(sql, 'courier_help');
ok("something's wrong: its reasons are courier_help()'s, in the same words", COURIER_HELP.every(([k, w]) => help.includes(`'${k}'`) && help.includes(`'${w.replaceAll("'", "''")}'`)) && COURIER_HELP.length === 5);
ok('something\'s wrong: every way a booking can need a hand has its words for our team', [...sql.matchAll(/check \(trouble in \(([^)]+)\)/g)][0][1].match(/\w+/g).every((k) => COURIERS_ADMIN.trouble[k]?.length > 5) && Object.keys(COURIERS_ADMIN.trouble).length === 5);
ok('our team: every status, and every reason they are off, has its words', [...sql.matchAll(/check \(status in \(([^)]+)\)\)/g)][0][1].match(/\w+/g).filter((k) => k !== 'unpaid').every((k) => COURIERS_ADMIN.status[k]) && ['supplier', 'practice', 'team', 'price'].every((k) => COURIERS_ADMIN.why[k]
  && fnText(sql, 'courier_why_off').includes(`"why": "${k}"`)));
ok("our team: what goes on top, in courier_limits()'s own numbers", COURIERS_ADMIN.percentHint === `From ${COURIER_LIMITS.percentLeast} to ${COURIER_LIMITS.percentMost}.` && COURIERS_ADMIN.leastHint === `From $${COURIER_LIMITS.leastLeast} to $${COURIER_LIMITS.leastMost}.`
  && refusals('admin_courier_settings').some((r) => r.startsWith(`enter from ${COURIER_LIMITS.percentLeast} to ${COURIER_LIMITS.percentMost} per cent`)) && refusals('admin_courier_settings').some((r) => r.startsWith(`enter from $${COURIER_LIMITS.leastLeast} to $${COURIER_LIMITS.leastMost}`)));
ok('the apps open a booking and the list of them', ['/account/couriers', '/account/couriers/'].every((p) => APP_LINK_PATHS.includes(p)), APP_LINK_PATHS.filter((p) => /courier/.test(p)));

// ---------- the legal copy ----------
const site = { legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', phone: '07 3000 0000', email: 'help@tyrebiter.com.au', siteUrl: 'https://tyrebiter.com.au' };
const docs = (o) => Object.fromEntries(['terms', 'seller-terms', 'help', 'privacy'].map((n) => [n, text(legalDoc(n, {}, { ...site, ...o }).content ?? legalDoc(n, {}, { ...site, ...o }))]));
const off = docs({}), on = docs({ couriers: true });
ok('the terms: how a booking works, whether they are on or not, so everyone has agreed to it first', off.terms === on.terms && off['seller-terms'] === on['seller-terms'] && /<b>Booking a courier\.<\/b> Where we offer them/.test(on.terms)
  && /<b>Couriers\.<\/b> Where we offer them/.test(on['seller-terms']));
ok('the terms: bought from us, given back in full until it is picked up', /You buy the booking from us/.test(on.terms) && /cancel it until the courier picks it up, and get back everything you paid/.test(on.terms) && /what you buy from us \(such as a vehicle history report or a courier booking\)/.test(on.terms));
ok('the terms: an extra charge at exactly what it was, and a person first when it is more', /you pay us exactly what they charged, and no more/.test(on.terms) && on.terms.includes(`If that’s more than $${COURIER_LIMITS.extraMost}, someone on our team looks at it first`));
ok('the terms: nothing about insurance we don\'t sell, and nothing that takes away the guarantees', /There’s no insurance on a booking, and we don’t sell any/.test(on.terms) && /None of this takes away the guarantees the law gives you/.test(on.terms) && /no insurance/.test(COURIER_FORM.cover));
ok('Help and Privacy: only once couriers can be booked', !/courier would cost\?|book a courier\?|Tyrebiter courier/.test(off.help) && !/Booking a courier/.test(off.privacy) && /Booking a courier/.test(on.privacy));
for (const q of ["Can I send a courier for something I've bought?", 'What would a courier cost?', 'How do I book a courier?', "What can't I send by courier?", 'Why was I charged more for a courier?', 'My parcel is late, lost or damaged. What now?', 'Someone says a Tyrebiter courier needs a payment or my card details. Is that real?'])
  ok(`Help: "${q}"`, on.help.includes(q) && !off.help.includes(q));
ok('Help: the sizes are the ones we take', on.help.includes(`a bag (up to ${PARCEL_LIMITS.bag.side} cm a side and ${PARCEL_LIMITS.bag.kg} kg) or a box (up to ${PARCEL_LIMITS.box.side} cm a side and ${PARCEL_LIMITS.box.kg} kg)`)
  && on.help.includes(`parcels of up to ${PARCEL_LIMITS.box.kg} kg and ${PARCEL_LIMITS.box.side} cm a side`) && on.help.includes(`Anything over ${PARCEL_LIMITS.box.kg} kg or ${PARCEL_LIMITS.box.side} cm a side`));
ok('Help: when our team looks at it is when the queue says', on.help.includes(`Our team looks at it within ${QUEUE_DAYS.courier} business day,`));
ok('Help: the buttons are called what they are', ['Work out courier costs', 'Book a courier', 'Send something else', "Something's wrong with it"].every((b) => on.help.includes(b)) && ESTIMATE_WORDS.open === 'Work out courier costs' && COURIER_SALE.book === 'Book a courier'
  && COURIER_PAGE.other === 'Send something else' && COURIER_PAGE.help === "Something's wrong with it" && COURIER_SALE.buyer.includes('Send a courier for it') && on.help.includes('Send a courier for it') && on.help.includes(COURIER_PAGE.menu));
ok("Help: what can't go is what the form says", ['Airbags', 'batteries', 'Fuel, oil', 'under pressure', 'Paint, glue', 'Flares', 'Cash'].every((w) => COURIER_NEVER.some((n) => n.toLowerCase().includes(w.toLowerCase())) && on.help.toLowerCase().includes(w.toLowerCase())));
ok('Privacy: what goes, who never gets it, and how long', /never give either of them anyone's email address/.test(on.privacy) && /nothing about who you are/.test(on.privacy) && /a year after it's delivered or cancelled/.test(on.privacy) && COURIER_LIMITS.keepMonths === 12
  && on.privacy.includes(`passing on what a courier charged on top, up to $${COURIER_LIMITS.extraMost}`));
const all = [text(COURIER_FORM), text(COURIER_PAGE), text(COURIER_SAID), text(COURIER_SALE), text(ESTIMATE_WORDS), on.help, on.privacy, on.terms, on['seller-terms']].join('\n');
ok('words: no courier is named, and nothing is promised for one', !/aramex|couriersplease|australia post couriers|transdirect|startrack|guaranteed delivery/i.test(all));
for (const [f, needle] of [['docs/legal-basis.md', '## 116.'], ['docs/ecosystem-plan.md', 'Migration 162, register section 116'], ['infra/README.md', '26. **Shipping estimates and Book a courier**']])
  ok(`records: ${f}`, fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').includes(needle));

console.log(`courier: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
