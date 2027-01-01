// Background checks on vehicle listings, read again as an offer is accepted (migration 157; register section 111), each one
// paid for (migration 159, which paidchecks.test.mjs holds; register section 113). The limits,
// the categories, every refusal and every record in words are the database's; the functions migration 157 writes out again
// are the ones they replace with only the check added; the lines buyers and sellers read say what was recorded and no more;
// the plan, the queue, the staff's roles, the stock file, the API and the legal copy say the same.
import fs from 'fs';
import {
  BACKGROUND, BACKGROUND_BRIEF, BACKGROUND_LIMITS, BACKGROUND_OFFER, BACKGROUND_PLANS, BACKGROUND_SAID, BACKGROUND_SALE, BACKGROUND_SELLER, IDENTITY, SAME_MAKES, VIN_OPTIONAL,
  backgroundBrief, backgroundFlags, backgroundFoot, backgroundLook, backgroundRows, backgroundWhyNot, cleanPlate, cleanVin, hasBackground, identityProblem, packageCheck, plateProblem,
  recordDay, recordIs, recordPlace, registrationLine, sameMake, sameVehicle, sellerCheck, sellerBackgroundAct, sellerBackgroundLines, stoppedLine, vinProblem,
} from '../../src/lib/background.ts';
import { ROAD_VEHICLES } from '../../src/lib/categories.ts';
import { MARKET_CATEGORIES } from '../../src/lib/marketplace.ts';
import { CHECK_EXTRA, EXTRAS, INCLUDED, PLAN_EXTRAS, extraPrice, extrasFor, planName } from '../../src/lib/listingPlans.ts';
import { BLANK_LISTING, stepProblem } from '../../src/lib/listItem.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { QUEUE_KINDS, queueDetail, queueLink, queueTitle } from '../../src/lib/queueWords.ts';
import { QUEUE_ROLES, STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { CORRECTABLE } from '../../src/lib/adminActions.ts';
import { STOCK_COLUMNS, STOCK_WORDS } from '../../src/lib/stockFile.ts';
import { MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_TERMS_VERSION, legalDoc } from '../../src/content/marketplace.ts';
import { asRenamed } from '../../scripts/renamed.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m157file = files.find((f) => f.includes('000157_background_checks'));
const m157 = read(MIG + m157file);
const m159 = read(MIG + files.find((f) => f.includes('000159_paid_checks')));
const NAME = ['Trade', 'Me'].join(' ');
const sql = (s) => s.replaceAll("'", "''");
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? String(v) : v && typeof v === 'object' ? Object.values(v).map(text).join(' \n ') : '');
/** a function in a migration, however its body is quoted */
const fnText = (all, name) => {
  const start = Math.max(all.lastIndexOf(`create or replace function public.${name}(`), all.lastIndexOf(`create or replace function ${name}(`));
  if (start < 0) return null;
  const as = all.indexOf('as $', start), tag = /\$[a-z]*\$/.exec(all.slice(as))[0], open = all.indexOf(tag, as);
  return all.slice(start, all.indexOf(';', all.indexOf(tag, open + tag.length)) + 1);
};
/** as the last migration before 157 left it, in today's names */
const before = (name) => {
  let t = null;
  for (const f of files) { if (f >= m157file) break; const x = fnText(asRenamed(read(MIG + f)), name); if (x) t = x; }
  return t?.replaceAll(`${NAME}'s`, "the reference site's").replaceAll(NAME, 'the reference site').replaceAll(`(${['Community', 'Watch'].join(' ')})`, '(the community watch)');
};

// ---------- the limits, and which categories have one ----------
same('limits: as background_limits()', JSON.parse(/select '(\{[^']+\})'::jsonb/.exec(fnText(m159, 'background_limits'))[1]), BACKGROUND_LIMITS);
same('categories: as background_categories()', [...fnText(m157, 'background_categories').matchAll(/'([a-z-]+)'/g)].map((x) => x[1]), ROAD_VEHICLES);
ok('categories: anything with a number plate or a VIN, all of them sold here, and never a boat, an aircraft or a part', ROAD_VEHICLES.every((c) => MARKET_CATEGORIES.includes(c) && hasBackground(c))
  && !['boats', 'aircraft', 'car-parts', 'car-stereos', 'motorbike-parts', 'motorbike-gear', 'boat-parts', '', null, undefined].some(hasBackground));

// ---------- what the records say, in the same words as the database's (a change shown on the listing, and the notices) ----------
const said = fnText(m157, 'background_text');
for (const [name, words] of Object.entries({
  "stolen': case true": `when true then '${BACKGROUND.stolenYes}' when false then '${BACKGROUND.stolenNo}'`,
  'written off: none': `when 'none' then '${BACKGROUND.writtenNo}'`,
  ...Object.fromEntries(Object.entries(BACKGROUND.written).map(([k, v]) => [`written off: ${k}`, `when '${k}' then '${v}'`])),
  registered: `when 'registered' then '${BACKGROUND.registered}' when 'unregistered' then '${BACKGROUND.registeredNo}'`,
  suspended: `when 'suspended' then '${BACKGROUND.suspended}'`,
  owing: `when true then '${BACKGROUND.owingYes}' when false then '${BACKGROUND.owingNo}'`,
})) ok(`words: ${name}, as background_text() says it`, said.includes(words), words);
ok("words: what hasn't been read, as background_text() says it", said.split(`else '${BACKGROUND.owingNot}'`).length === 5);
for (const k of ['stolen', 'owing']) ok(`words: ${k} in a notice, as the seller and buyer read it on the page`, fnText(m157, 'background_against').includes(`'${sql(BACKGROUND_OFFER[k])}'`));
same("words: every write-off the database keeps", /written_off in \(([^)]+)\)\), written_state/.exec(m157)[1].match(/'(\w+)'/g).map((x) => x.slice(1, -1)), ['none', ...Object.keys(BACKGROUND.written)]);
// every refusal, word for word but its first letter and full stop
const raises = [...new Set([...(m157 + m159).matchAll(/raise exception 'background:((?:[^']|'')+)'/g)].map((x) => x[1].replaceAll("''", "'")))];
const lower = (s) => s[0].toLowerCase() + s.slice(1).replace(/\.$/, '');
for (const [k, v] of Object.entries(BACKGROUND_SAID)) ok(`refusals: ${k}, as the database says it`, raises.includes(lower(v)), v);
ok('refusals: said as they are, with a capital and a full stop', errorWords('background:' + lower(BACKGROUND_SAID.stolen)).text === BACKGROUND_SAID.stolen, errorWords('background:' + lower(BACKGROUND_SAID.stolen)));

// ---------- the functions written out again: the ones they replace, with only the check added ----------
const copies = {
  listing_included: [["then array['subtitle', 'highlight', 'feature']", "then array['subtitle', 'highlight', 'feature', 'owing']"], ["then array['subtitle'] else", "then array['subtitle', 'owing'] else"]],
  listing_plan_clean: [["where e in ('subtitle', 'highlight', 'feature')", "where e in ('subtitle', 'highlight', 'feature', 'owing')"]],
  listing_plan_name: [["when 'highlight' then 'Highlight' else 'Home page'", "when 'highlight' then 'Highlight' when 'owing' then 'Money owing check' else 'Home page'"]],
  listing_price_on: [['\'{"subtitle": 5, "highlight": 9, "feature": 29}\'', '\'{"subtitle": 5, "highlight": 9, "feature": 29, "owing": 3.3}\''],
    ['\'{"subtitle": 0.45, "highlight": 0.81, "feature": 2.83}\'', '\'{"subtitle": 0.45, "highlight": 0.81, "feature": 2.83, "owing": 0}\'']],
  stock_row_columns: [["'rego_state', 'rego_expiry',", "'rego_state', 'rego_expiry', 'vin',"]],
  seller_edit_listing: [["'rego_state', 'rego_expiry', 'suburb', 'postcode', 'start_price',", "'rego_state', 'rego_expiry', 'vin', 'suburb', 'postcode', 'start_price',"],
    ['rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb', 'rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, vin = v_new.vin, suburb']],
  admin_correct_listing: [["'rego_plate', 'rego_state', 'rego_expiry',\n", "'rego_plate', 'rego_state', 'rego_expiry', 'vin',\n"],
    ['rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb', 'rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, vin = v_new.vin, suburb']],
  lot_corrections_log: [["    if o->f.field is distinct from n->f.field then\n      insert into lot_corrections (lot_id, field, label, before, after)\n        values (new.id, f.field,",
    "    if o->f.field is distinct from n->f.field and not (f.field = 'write_off_status' and platform_mode()) then\n      insert into lot_corrections (lot_id, field, label, before, after)\n        values (new.id, f.field,"]],
  queue_days: [['"check": 1,', '"check": 1, "background": 1,']],
  staff_queue_roles: [['"check": ["safety"],', '"check": ["safety"], "background": ["safety"],']],
  public_function_allowlist: [["'ad_served'", "'ad_served', 'lot_background'"]],
};
for (const [name, pairs] of Object.entries(copies)) {
  let was = before(name);
  ok(`copies: ${name}() had each part it changes once`, pairs.every(([a]) => was.split(a).length === 2));
  for (const [a, b] of pairs) was = was.split(a).join(b);
  ok(`copies: ${name}() is the one before with only the check added`, fnText(m157, name) === was);
}
/** the rest have a part of their own put in: taken out again, they're the one before */
const added = {
  listing_plan_merge: /  -- the money owing check is offered on a road vehicle[\s\S]*?  end if;\n/,
  bid_guard: /  if background_stolen\(p_lot\) then raise exception 'background:[^\n]+\n/,
  close_one_lot: /  elsif platform_mode\(\) and background_stolen\(l\.id\) then\n[\s\S]*?    perform background_not_sold\(l\.id\);\n/,
  price_offer_sell: /  if background_stolen\(l\.id\) then raise exception 'background:[^\n]+\n/,
  price_offer_closed_text: /    when 'check' then '[^\n]+\n    when 'stolen' then '[^\n]+\n/,
  queue_items: /  union all\n  -- background checks \(migration 157\)[\s\S]*?\(background_result\(l\.id\)->>'id'\)::bigint = c\.id\n/,
};
for (const [name, part] of Object.entries(added)) {
  const now = fnText(m157, name), its = part.exec(now)?.[0] ?? '';
  ok(`copies: ${name}() is the one before with only the check added`, its.length > 60 && now.replace(its, '') === before(name), its.slice(0, 80));
}
const written = [...m157.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]);
same('copies: every function the migration writes out again is one of these', written.filter((n) => before(n)).sort(), [...Object.keys(copies), ...Object.keys(added)].sort());
// (migration 158 adds a car's ratings to what the public can read, and 160 whether a history report's sold: ratings.test.mjs and
// beforeyoubuy.test.mjs hold their copies to this one; 162 adds couriers to the queue, and 163 lenders: courier.test.mjs, listingoffers.test.mjs; 164 how a price shows: priceways.test.mjs;
// 170 the listings Claude passed that a person looks at: checks.test.mjs; 184 accounts somebody's been in: alarms.test.mjs)
const later = files.filter((f) => f > m157file && !/000(158|160|162|163|164|170|177|184)_/.test(f) && [...Object.keys(copies), ...Object.keys(added)].some((n) => read(MIG + f).includes(`function public.${n}(`)));
ok('copies: nothing after migration 157 changes them again but migrations 158, 160, 162, 163, 164, 170, 177 and 184 (or this test moves on with it)', later.length === 0, later);
// where a stolen one is stopped
for (const [name, where] of [['a bid, a Buy Now or an offer', 'bid_guard'], ['an auction closing', 'close_one_lot'], ['an offer accepted', 'price_offer_sell']]) ok(`stolen: stops ${name}`, fnText(m157, where).includes('background_stolen('));
for (const t of ['lot_calls', 'chats', 'lot_enquiries']) ok(`stolen: nobody's put in touch through ${t}`, m157.includes(`before insert on public.${t} for each row execute function background_no_contact()`));

// ---------- who can use what ----------
const rights = m157.slice(m157.indexOf('-- Who can use what'));
for (const n of written.filter((x) => x.startsWith('background_') || /_background/.test(x))) ok(`rights: ${n}() is closed before anyone's given it`, new RegExp(`'${n}\\(`).test(rights));
ok('rights: only a listing\'s own check is everyone\'s', /grant execute on function public\.lot_background\(bigint\) to anon, authenticated;/.test(rights) && rights.split('to anon').length === 2);
ok('rights: the table is the server\'s', /revoke all on public\.background_checks from anon, authenticated;/.test(m157) && /alter table public\.background_checks enable row level security;/.test(m157) && !/create policy [^;]*background_checks/.test(m157));

// ---------- the lines ----------
const done = { state: 'done', at: '2026-12-28T01:00:00Z', owing_at: '2026-12-28T01:00:00Z', vin_end: '123456', stolen: false, written_off: 'none', written_state: null, written_on: null,
  registered: 'registered', rego_state: 'QLD', rego_until: '2027-06-30', owing: false, owing_waiting: false };
const texts = (b) => backgroundRows(b).map((r) => r.text);
same('lines: a clear one', texts(done), ['Not recorded as stolen', 'Not recorded as written off', 'Registered in Queensland until 30 June 2027', 'No money owing recorded']);
same('lines: each says how it looks', backgroundRows(done).map((r) => r.look), ['ok', 'ok', 'ok', 'ok']);
same('lines: in the reference site\'s order', backgroundRows(done).map((r) => r.key), ['stolen', 'written', 'registered', 'owing']);
same('lines: stolen is one to walk away from, and says so', backgroundRows({ ...done, stolen: true })[0], { key: 'stolen', label: 'Reported stolen', look: 'bad', text: 'Recorded as stolen', help: BACKGROUND.stolenHelp });
same('lines: recorded as stolen, one thing to do and nothing about buying it', backgroundRows({ ...done, stolen: true, written_off: 'repairable', registered: 'suspended', owing: null, owing_at: null }).map((r) => [r.look, r.help]),
  [['bad', BACKGROUND.stolenHelp], ['note', null], ['note', null], ['none', null]]);
ok('lines: a statutory write-off is only good for parts, and one repaired and inspected is one to ask about', backgroundRows({ ...done, written_off: 'statutory' })[1].look === 'bad'
  && backgroundRows({ ...done, written_off: 'inspected' })[1].look === 'note' && backgroundRows({ ...done, written_off: 'repairable' })[1].look === 'note');
same('lines: where and when it was written off', texts({ ...done, written_off: 'repairable', written_state: 'NSW', written_on: '2021-03-09' })[1], 'Recorded as a repairable write-off (New South Wales, March 2021)');
same('lines: only when is fine', texts({ ...done, written_off: 'other', written_on: '2021-03-09' })[1], 'Recorded as written off (March 2021)');
same('lines: registered, with nothing more', texts({ ...done, rego_state: null, rego_until: null })[2], 'Registered');
ok('lines: not registered, or suspended, and what that means', backgroundRows({ ...done, registered: 'unregistered' })[2].help === BACKGROUND.registeredNoHelp && backgroundRows({ ...done, registered: 'suspended' })[2].help === BACKGROUND.suspendedHelp);
same('lines: money owing not checked, being checked, or recorded', [texts({ ...done, owing: null })[3], texts({ ...done, owing: null, owing_waiting: true })[3], texts({ ...done, owing: true })[3]], ['Not checked', 'Being checked now', 'Money owing recorded']);
same('lines: what the records leave out is never called clear', texts({ state: 'done', at: done.at }).slice(0, 3), Array(3).fill("The records didn't say"));
ok('lines: and never gets a tick', backgroundRows({ state: 'done', at: done.at }).every((r) => r.look === 'none'));
same('lines: none until it\'s done', [backgroundRows(null), backgroundRows({ state: 'waiting' }), backgroundRows({ state: 'unmatched' })], [[], [], []]);
same('why not: each way there isn\'t one', [backgroundWhyNot({ state: 'none', need: 'plate' }), backgroundWhyNot({ state: 'none', need: 'vin' }), backgroundWhyNot({ state: 'none', need: 'check' }), backgroundWhyNot({ state: 'old', at: '2026-09-20T01:00:00Z' }), backgroundWhyNot({ state: 'waiting' }), backgroundWhyNot({ state: 'failed' }), backgroundWhyNot({ state: 'unmatched' }), backgroundWhyNot(done), backgroundWhyNot(null)],
  [BACKGROUND.none.plate, BACKGROUND.none.vin, BACKGROUND.none.check, "Its last background check was on 20 September 2026. That's too long ago to go by, so ask the seller for a new one.", BACKGROUND.waiting, BACKGROUND.failed, BACKGROUND.unmatched, null, null]);
same('foot: read the same day, two days, or only the one', [backgroundFoot(done)[0], backgroundFoot({ ...done, owing_at: '2026-12-29T01:00:00Z' })[0], backgroundFoot({ ...done, owing: null, owing_at: null })[0]], [
  'Read from the national vehicle and police records, and from the PPSR for money owing, on 28 December 2026.',
  'Read from the national vehicle and police records on 28 December 2026, and from the PPSR for money owing on 29 December 2026.',
  'Read from the national vehicle and police records on 28 December 2026.']);
ok('foot: which one it\'s for, and to search the PPSR yourself (a purchase says that above)', backgroundFoot(done)[1].includes('ending in 123456') && backgroundFoot(done)[2].endsWith(BACKGROUND.ownSearch) && !backgroundFoot(done, true)[2].includes(BACKGROUND.ownSearch));
same('foot: recorded as stolen, nothing about paying for it', backgroundFoot({ ...done, stolen: true })[2], BACKGROUND.own);
same('foot: without one, only that; on a purchase nothing', [backgroundFoot({ state: 'failed' }), backgroundFoot({ state: 'waiting' }), backgroundFoot({ state: 'failed' }, true), backgroundFoot(null)], [[BACKGROUND.ownSearch], [], [], []]);
same('brief: what someone about to bid reads', [done, { ...done, owing: null }, { ...done, stolen: true, owing: true }, { ...done, registered: 'unregistered' }, { ...done, registered: 'suspended' }, { state: 'waiting' }, { state: 'none', need: 'vin' }, { state: 'none', need: 'check' }, { state: 'old' }, null].map(backgroundBrief), [
  BACKGROUND_BRIEF.clear, BACKGROUND_BRIEF.owingNot, 'Recorded as stolen · Money owing recorded', BACKGROUND_BRIEF.clear, 'Registration suspended', BACKGROUND_BRIEF.waiting, BACKGROUND_BRIEF.none, BACKGROUND_BRIEF.noCheck, BACKGROUND_BRIEF.old, '']);
same('look: a tick only once all of it has been read and nothing is against it', [done, { ...done, owing: null }, { ...done, owing: true }, { ...done, stolen: true }, { ...done, written_off: 'statutory' }, { ...done, registered: 'unregistered' }, { state: 'waiting' }].map(backgroundLook),
  ['ok', 'none', 'note', 'bad', 'bad', 'ok', 'none']);
same('flags: only what to ask about', backgroundFlags({ ...done, written_off: 'inspected', owing: true }).map((r) => r.key), ['written', 'owing']);
same('days: a date as written, a moment on Brisbane\'s day, and never the system\'s', [recordDay('2027-06-30'), recordDay('2026-12-27T14:30:00Z'), recordDay('2026-12-27T13:30:00Z'), recordDay('nonsense'), recordDay(null), recordDay('2027-13-01')], ['30 June 2027', '28 December 2026', '27 December 2026', '', '', '']);
same('details: its registration as its seller gives it', [registrationLine({ registration: 'registered', rego_state: 'QLD', rego_expiry: '2027-03-14' }), registrationLine({ registration: 'registered' }), registrationLine({ registration: 'unregistered', rego_state: 'QLD' }), registrationLine({})],
  ['Registered (QLD), until 14 March 2027', 'Registered', 'Unregistered', null]);
ok('places: a territory as a sentence says it', recordPlace('NT') === 'the Northern Territory' && recordPlace('act') === 'the Australian Capital Territory' && recordPlace('ZZ') === '');

// ---------- a number plate or a VIN ----------
same('plate and VIN: letters and numbers only', [cleanPlate(' 123·abc '), cleanPlate('ABCDEFGHIJK'), cleanVin('6t1 bf3-ek00x123456'), cleanVin(null)], ['123ABC', 'ABCDEFGHI', '6T1BF3EK00X123456', '']);
same('VIN: 17 letters and numbers without I, O or Q; or a chassis number', ['6T1BF3EK00X123456', '6T1BF3EK0OX123456', 'JH4-001234', 'AB1', 'unknown', '', 'A1'.repeat(11)].map(vinProblem),
  [null, IDENTITY.badVin, null, IDENTITY.badChassis, IDENTITY.badChassis, null, IDENTITY.badChassis]);
same('plate: up to 9', ['1ABC2DE', '!!!', '', '1234567890'].map(plateProblem), [null, IDENTITY.badPlate, null, IDENTITY.badPlate]);
const car = { category: 'cars', registration: 'registered', rego_plate: '', rego_state: 'QLD', vin: '' };
same('identity: what Start a listing asks for while they\'re on', [
  identityProblem(car, true), identityProblem(car, false), identityProblem({ ...car, registration: 'unregistered' }, true), identityProblem({ ...car, registration: 'unregistered' }, false),
  identityProblem({ ...car, category: 'trailers', registration: 'unregistered' }, true), identityProblem({ ...car, category: 'boats' }, true), identityProblem({ ...car, rego_plate: '1ABC2DE' }, true),
  identityProblem({ ...car, rego_plate: '1ABC2DE', rego_state: 'NZ' }, true), identityProblem({ ...car, registration: 'unregistered', vin: 'nope' }, false)],
  [IDENTITY.noPlate, null, IDENTITY.noVin, null, null, null, null, IDENTITY.noState, IDENTITY.badChassis]);
ok('identity: a trailer, caravan or float may never have had a VIN', VIN_OPTIONAL.every((c) => ROAD_VEHICLES.includes(c)) && VIN_OPTIONAL.length === 3);
{
  const f = { ...BLANK_LISTING, category: 'cars', kind: 'ute', make: 'Toyota', model: 'HiLux', year: '2018', odometer: '90000', title: '2018 Toyota HiLux SR5', description: 'One owner from new, serviced on time, two keys and its books. A small dent in the tailgate, and the tyres are due.', registration: 'registered', rego_state: 'QLD', rego_plate: '' };
  ok('identity: Start a listing asks for it only while they\'re on', stepProblem('details', f, { identity: true }) === IDENTITY.noPlate && stepProblem('details', f, {}) !== IDENTITY.noPlate, stepProblem('details', f, { identity: true }));
}

// ---------- whether the records are for the one in the listing ----------
ok('match: a make written another way', sameMake('Mercedes-Benz', 'MERC') && sameMake('Volkswagen', 'VW') && sameMake('Holden', 'GMH') && sameMake('Land Rover', 'LANDROVER') && sameMake('Toyota', 'TOYOT') && !sameMake('Toyota', 'MAZDA') && !sameMake('Ford', 'HOLDEN'));
ok('match: one that isn\'t given is no reason to say they aren\'t', sameMake('', 'MAZDA') && sameMake('Mazda', null));
ok('match: the year to within two, and a trailer under any make', sameVehicle({ category: 'cars', make: 'Mazda', year: 2015 }, { make: 'MAZDA', year: 2016 }) && !sameVehicle({ category: 'cars', make: 'Mazda', year: 2015 }, { make: 'MAZDA', year: 2019 })
  && sameVehicle({ category: 'cars', make: 'Mazda' }, { make: 'MAZDA', year: 2019 }) && sameVehicle({ category: 'trailers', make: 'Home made', year: 2001 }, { make: 'TRLR', year: 1988 }));
ok('match: every make in a list is written as it\'s compared', SAME_MAKES.flat().every((m) => /^[A-Z]+$/.test(m)) && new Set(SAME_MAKES.flat()).size === SAME_MAKES.flat().length);
same('match: what the records say it is', [recordIs({ year: 2009, make: 'HOLDEN', model: 'COMMODORE  VE' }), recordIs({ make: 'ISUZU', model: 'D-MAX' }), recordIs({ year: 2015, make: 'BMW', model: 'X5' }), recordIs({ model: 'X5' })],
  ['a 2009 Holden Commodore VE', 'an Isuzu D-MAX', 'a 2015 BMW X5', null]);

// ---------- the seller's side ----------
const mine = { ...done, open: true, can_edit: true, check_price: 6.6, plate: '1ABC2DE', plate_state: 'QLD', vin: null };
same('seller: nothing to do about a clear one', [sellerBackgroundLines(mine), sellerBackgroundAct(mine)], [[], false]);
same('seller: what to do about each', sellerBackgroundLines({ ...mine, stolen: true, written_off: 'other', registered: 'unregistered', says_registered: true, owing: true, holders: ['ACME FINANCE', 'BANK OF X'] }).map((x) => x.key), ['stolen', 'written', 'registered', 'owing']);
ok('seller: who it\'s owed to', sellerBackgroundLines({ ...mine, owing: true, holders: ['A', 'B', 'C'] })[0].text.startsWith('Recorded for A, B and C.') && sellerBackgroundLines({ ...mine, owing: true, holders: [] })[0].text === BACKGROUND_SELLER.owingNoName);
ok('seller: a money owing check can be added, with its price, but not to a stolen one', sellerBackgroundLines({ ...mine, owing: null, owing_price: 3.3 })[0].text.includes('Add it for $3.30') && !JSON.stringify(sellerBackgroundLines({ ...mine, owing: null, owing_price: 3.3, stolen: true })).includes('Add it'));
same('seller: never told what only a buyer does (search the PPSR before they pay, ask the seller why)', [sellerBackgroundLines({ ...mine, owing: null, owing_price: null }), sellerBackgroundLines({ ...mine, owing: null, owing_price: 3.3, stolen: true }).map((x) => [x.key, !!x.text]),
  sellerBackgroundLines({ ...mine, owing: null, owing_waiting: true }), sellerBackgroundLines({ ...mine, registered: 'suspended' })],
  [[{ key: 'owing', text: '' }], [['stolen', true], ['owing', false]], [], [{ key: 'registered', text: BACKGROUND_SELLER.suspended }]]);
ok('seller: the records are for something else, or don\'t know it', sellerBackgroundLines({ ...mine, state: 'unmatched', is: 'a 2015 Mazda CX-5' })[0].text === `The records say number plate 1ABC2DE (QLD) is a 2015 Mazda CX-5. ${BACKGROUND_SELLER.fix}`
  && sellerBackgroundLines({ ...mine, state: 'unmatched', is: null, plate: null, vin: 'X12345', can_edit: false })[0].text === `We couldn't find VIN X12345 in the records. ${BACKGROUND_SELLER.fixAsk}`);
same('seller: it has no number plate or VIN to look up', [['plate', true], ['vin', true], ['vin', false]].map(([need, can_edit]) => sellerBackgroundLines({ ...mine, state: 'none', need, can_edit }).map((x) => [x.key, x.text])), [
  [['', 'Add its number plate in Edit listing, and buyers see a background check.']], [['', 'Add its VIN in Edit listing, and buyers see a background check.']],
  [['', "Buyers see that there's no background check. Contact us to add its VIN: its details can't change once it's had a bid."]]]);
same('seller: nothing\'s paid for one, or the last is too old to show', [{ ...mine, state: 'none', need: 'check' }, { ...mine, state: 'old', at: '2026-09-20T01:00:00Z' }].map((b) => sellerBackgroundLines(b).map((x) => x.text)), [
  ["Buyers see that it doesn't have a background check."], ["Its last one was on 20 September 2026, so buyers don't see what it said any more."]]);
ok('seller: its box opens by itself when there\'s something to do', ['none', 'unmatched', 'failed', 'old'].every((state) => sellerBackgroundAct({ ...mine, state })) && !sellerBackgroundAct({ ...mine, state: 'waiting' }) && sellerBackgroundAct({ ...mine, owing: true }) && sellerBackgroundAct({ ...mine, registered: 'suspended' }) && !sellerBackgroundAct({ ...mine, owing: null, owing_price: null }) && !sellerBackgroundAct({ ...mine, registered: 'unregistered', says_registered: false }) && !sellerBackgroundAct(null));
same('seller: another check, what it costs, and when there isn\'t one to buy', [mine, { ...mine, state: 'none', need: 'check' }, { ...mine, state: 'failed' }, { ...mine, state: 'old' }, { ...mine, checking: true }, { ...mine, open: false }, { ...mine, check_price: null }, { ...mine, state: 'waiting' }, null].map(sellerCheck), [
  { go: 'Check it again for $6.60', price: 6.6, why: null }, { go: 'Check it for $6.60', price: 6.6, why: null }, { go: 'Check it for $6.60', price: 6.6, why: null }, { go: 'Check it again for $6.60', price: 6.6, why: null },
  { go: null, price: null, why: BACKGROUND_SELLER.checking }, ...Array(4).fill({ go: null, price: null, why: null })]);

// ---------- offers, the plan and the price ----------
same('offers: what turned up, to each side', [stoppedLine('seller', ['stolen']), stoppedLine('buyer', ['written', 'owing'])], [
  "We checked it again, and it's recorded as stolen, so the sale hasn't gone ahead. Your buyer's been told, and buyers can see it on your listing now.",
  "We checked it again, and it's recorded as written off and money owing is recorded on it, so the sale hasn't gone ahead and you don't owe anything."]);
same('plan: what each package says, with and without money owing', [packageCheck('basic', true), packageCheck('standard', true), packageCheck('premium', true), packageCheck('premium', false)], [BACKGROUND_PLANS.basic, BACKGROUND_PLANS.more, BACKGROUND_PLANS.more, BACKGROUND_PLANS.basic]);
ok('plan: money owing comes with Standard and Premium, and is added to a Basic one', INCLUDED.standard.includes(CHECK_EXTRA) && INCLUDED.premium.includes(CHECK_EXTRA) && !INCLUDED.basic.includes(CHECK_EXTRA) && PLAN_EXTRAS.includes(CHECK_EXTRA) && extraPrice(CHECK_EXTRA) === 3.3);
ok('plan: only while it can be read', extrasFor('cars', true).includes(CHECK_EXTRA) && !extrasFor('cars', false).includes(CHECK_EXTRA) && !extrasFor('boats', true).includes(CHECK_EXTRA));
ok('plan: named as the database names it', EXTRAS.owing.name === 'Money owing check' && planName({ package: 'basic', extras: ['owing'] }) === 'Basic + Money owing check', planName({ package: 'basic', extras: ['owing'] }));

// ---------- our team ----------
{
  const k = QUEUE_KINDS.find((x) => x.key === 'background');
  const x = { kind: 'background', id: '5', facts: { lot: 12, title: '2018 Toyota HiLux', stolen: true, matched: true, plate: '1ABC2DE' } };
  ok('team: it\'s in the queue for the safety role, and opens on the listing', !!k && QUEUE_ROLES.background.join() === 'safety' && queueLink(x)?.path === '/admin/listings/12' && /HiLux/.test(queueTitle(x)) && /stolen/i.test(queueDetail(x)), [queueLink(x), queueTitle(x), queueDetail(x)]);
  ok('team: what the action needs', STAFF_ACTIONS.background?.includes('safety'));
  ok('team: a correction can put its plate or VIN right, and never what the records say', !!CORRECTABLE.vin && !!CORRECTABLE.rego_plate && !!CORRECTABLE.rego_state && !Object.values(CORRECTABLE).flat().includes('write_off_status'));
}

// ---------- a stock file ----------
ok('stock file: its VIN and the state it\'s registered in', ['vin', 'rego_state', 'rego_plate'].every((k) => STOCK_COLUMNS.some((c) => c.key === k)) && !!STOCK_WORDS.background);

// ---------- never more than the records say ----------
const all = text([BACKGROUND, BACKGROUND_BRIEF, BACKGROUND_OFFER, BACKGROUND_PLANS, BACKGROUND_SAID, BACKGROUND_SALE, BACKGROUND_SELLER, IDENTITY]);
ok('words: never that it\'s safe, clear, clean, checked over or guaranteed', !/\bsafe\b|clear title|\bclean\b|guarant|all clear|nothing to worry|certified|\bverified\b/i.test(all));
ok('words: never "car" where it could be a truck, a motorbike or a trailer', !/\bcars?\b/i.test(all));
ok('words: a record can be late or wrong, and it isn\'t an inspection', /late or wrong/.test(BACKGROUND.own) && /isn't an inspection/.test(BACKGROUND.own));
ok('words: never "no warranty" or a promise to pay', !/no warranty|refund|compensat/i.test(all));

// ---------- the legal copy ----------
{
  const flat = (x) => JSON.stringify(x), settings = { selling: { model: 'platform' } };
  const docs = (background, s = settings) => Object.fromEntries(['terms', 'seller-terms', 'help', 'privacy'].map((d) => [d, flat(legalDoc(d, s, { background }).sections)]));
  const on = docs(true), off = docs(false);
  ok('legal: members agree to the terms again, and the database asks them to', MARKET_TERMS_VERSION >= '2026-12-28' && m157.includes("'buyer_version', '2026-12-28', 'seller_version', '2026-12-28'"));
  // the terms say it whether checks are on or not (they're agreed to by their version); Help and Privacy only while they are
  ok('legal: the terms read the same with checks on and off', on.terms === off.terms && on['seller-terms'] === off['seller-terms']);
  // (that an offer closes when one changes, and how long they're kept, are true either way)
  const times = (d) => (d.match(/background check/gi) || []).length;
  ok('legal: Help and Privacy don\'t describe them until they\'re on', !/\[\[\w/.test(off.help + off.privacy) && times(off.help) === 1 && times(off.privacy) === 2
    && ["What's a background check?", 'What does written off mean?', "My listing's background check is wrong", 'Does a background check cost anything?', "Why didn't a sale go ahead when an offer was accepted?"].every((q) => on.help.includes(q) && !off.help.includes(q))
    && on.privacy.includes('"Background checks"') && !off.privacy.includes('"Background checks"') && !/\[\[\w/.test(on.help + on.privacy));
  const buyer = flat(MARKET_TERMS), seller = flat(MARKET_SELLER_TERMS), kinds = 'car, motorbike, truck, bus, caravan, trailer or horse float';
  ok('legal: on the kinds that have one, said the same way everywhere', [buyer, seller, on.help, on.privacy].every((d) => d.includes(kinds))
    && ROAD_VEHICLES.every((c) => ({ cars: 'car', 'specialist-cars': 'car', 'wrecked-cars': 'car', motorbikes: 'motorbike', trucks: 'truck', buses: 'bus', caravans: 'caravan', trailers: 'trailer', 'horse-floats': 'horse float' })[c]?.length));
  ok('legal: what one is, and isn\'t', /It isn’t an inspection, a certificate or our word that the vehicle is sound or clear: records can be late, incomplete or wrong/.test(buyer)
    && /search the PPSR yourself just before you pay \(section 10\)/.test(buyer) && /doesn’t replace that/.test(buyer) && /It isn't an inspection or a promise/.test(on.help));
  ok('legal: recorded as stolen, nobody can bid on it, buy it, offer on it or reach its seller', /nobody can bid on it, buy it, make an offer on it or be put in touch with its seller through Tyrebiter, and if it’s in an auction, it doesn’t sell when bidding closes/.test(buyer)
    && /nobody can bid on it, buy it or be put in touch with you through its listing, its auction closes without a sale/.test(seller));
  ok('legal: checked again as an offer is accepted, for both sides, with nobody owing anything', /Where a listing’s price has paid for it, we check its background again \(section 4\) as an offer or a counter-offer on it is accepted, for stolen and money owing/.test(buyer) && /there’s no sale: the offer closes, nobody owes anything, and we tell you both/.test(buyer)
    && /Where your listing’s price has a background check built in \(section 3\), we check it again as an offer or a counter-offer is accepted, for stolen and money owing: if that shows something new against it, there’s no sale, your open offers close, and we tell you both/.test(seller));
  ok('legal: and what happens when the records are too slow', /If the records can’t be read in time, the sale goes ahead, and we tell you both if they show something new before it’s paid for/.test(buyer));
  ok('legal: nobody can change a result by hand, and a check is never free or asked for by itself', /Nobody can change a result by hand, our team included/.test(seller) && /Nobody can change a result by hand, our team included/.test(on.help)
    && !/up to 3 times|a day apart/.test(seller + on.help));
  ok('legal: included with Standard and Premium, and what adding it to Basic costs, from the settings', on['seller-terms'].includes('you can add that to Basic for $3.30') && on.help.includes('with Basic you can add it for $3.30')
    && docs(true, { selling: { model: 'platform', extras: { owing: 4 } } }).help.includes('with Basic you can add it for $4'));
  ok('legal: privacy: what\'s sent and what isn\'t, who sees what, and how long it\'s kept', /Nothing else goes with it: not your name, your account or where it is, and we don't ask who it's registered to/.test(on.privacy)
    && on.privacy.includes('the last six characters of the VIN the records have') && /right\([^)]*, 6\)/.test(fnText(m157, 'lot_background')) && /buyers see only that it is/.test(on.privacy)
    && on.privacy.includes('are kept for a year after it ends') && BACKGROUND_LIMITS.keepDays === 365 && /stopping bids on a vehicle recorded as stolen and its sale, or a sale by an offer when its background check shows something new against it/.test(on.privacy));
  const said = [buyer, seller, on.help, on.privacy].flatMap((d) => d.split('","')).filter((p) => /[Bb]ackground check/.test(p)).join(' ');
  ok('legal: never that it\'s safe, clear title, or guaranteed by us', !/clear title|\bclean\b|we guarantee|all clear|certified|no warranty/i.test(said));
}

console.log(`background: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
