// Before you buy (migration 160; register section 114): vehicle history reports to buy, a pre-purchase inspection to book, and
// Find a mechanic. The limits and refusals are the database's; the functions it writes out again are the ones they replace
// with only this added; a report says what was recorded and never that a vehicle is fine; the partners and workshops say
// where they work and who they are; and the legal copy says the same.
import fs from 'fs';
import { REPORT, REPORT_LIMITS, REPORT_PAGE, REPORT_SAID, SAMPLE_REPORT, odometerDrop, reportFlags, reportFoot, reportSections } from '../../src/lib/vehicleReport.ts';
import { BEFORE_YOU_BUY, INSPECTIONS_PAGE, MECHANICS_PAGE, PARTNER_CARD, inspectorFacts, nearState, partnerCovers, partnerFrom, partnerPlaces, partnersFor, reportGo, workshopAway, workshopsFound } from '../../src/lib/beforeYouBuy.ts';
import { ROAD_VEHICLES } from '../../src/lib/categories.ts';
import { NEAR_WITHIN } from '../../src/lib/places.ts';
import { vehicleSitemap } from '../../src/lib/sitemap.ts';
import { PARTNER_CATEGORIES, PARTNER_KINDS, PARTNER_STATES, partnerInput } from '../../src/lib/adminActions.ts';
import { MARKET_PARTNER_KINDS, PARTNER_KIND_LABELS } from '../../src/lib/staffWords.ts';
import { LEAD_KINDS, REFERRER_NOTE } from '../../src/lib/partners.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, MARKET_TERMS, legalDoc } from '../../src/content/marketplace.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const { file, sql } = migration('000160_before_you_buy');
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? String(v) : v && typeof v === 'object' ? Object.values(v).map(text).join(' \n ') : '');

// ---------- the functions written out again ----------
const COPIES = {
  dealer_services_clean: [
    ["declare e jsonb; k text; v_link text;", "declare e jsonb; k text; v_link text; v_licence text;"],
    ["    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', k, 'link', v_link));",
     "    -- a workshop's motor vehicle repairer licence (migration 160)\n    v_licence := case when k = 'workshop' then nullif(btrim(regexp_replace(coalesce(e->>'licence', ''), '\\s+', ' ', 'g')), '') end;\n    if v_licence is not null and not repair_licence_ok(v_licence) then raise exception 'dealer_services:check your repairer licence number: it has a number in it, and it''s up to 60 characters'; end if;\n    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', k, 'link', v_link) || case when v_licence is not null then jsonb_build_object('licence', v_licence) else '{}'::jsonb end);"],
  ],
  store_services_save: [
    ["  if coalesce(s.services, '[]'::jsonb) = v then return store_services(); end if;",
     "  if s.state = any (repair_licence_states()) and v @> '[{\"kind\": \"workshop\"}]' and not exists (select 1 from jsonb_array_elements(v) x where x->>'kind' = 'workshop' and x ? 'licence') then\n    raise exception 'dealer_services:a workshop in % shows its motor vehicle repairer licence number, so add yours', ship_place(s.state);\n  end if;\n  if coalesce(s.services, '[]'::jsonb) = v then return store_services(); end if;"],
  ],
  store_services: [
    ["'live', store_live(s), 'colour', s.colour),", "'live', store_live(s), 'colour', s.colour, 'state', s.state),"],
  ],
  staff_page_roles: [
    ["\"car-ratings\": [\"support\"],", "\"car-ratings\": [\"support\"], \"vehicle-checks\": [\"finance\", \"support\"],"],
  ],
  public_function_allowlist: [["'lot_background', 'lot_ratings']", "'lot_background', 'lot_ratings', 'lot_report']"]],
};
for (const [name, changes] of Object.entries(COPIES)) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only this added`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file)).sort(), [...Object.keys(COPIES), 'service_deliver'].sort());
// (migration 162 adds couriers to some of them, and 163 offers to what the public can read: courier.test.mjs and
// listingoffers.test.mjs hold their copies to these; 168 adds its two staff pages: articles.test.mjs; and 170 the
// last of the staff tools' pages: checks.test.mjs; 178 the Updates page: safeupdates.test.mjs; 179 the Backup city's: backupcity.test.mjs; 180 Early warning's: earlywarning.test.mjs; and 182 Two people: staffroles.test.mjs)
const later = writtenAgain(Object.keys(COPIES), file).filter((f) => !/000(162|163|168|170|177|178|179|180|182)_/.test(f));
ok('copies: nothing after migration 160 changes them again but migrations 162, 163, 168, 170, 177, 178, 179, 180 and 182 (or this test moves on with it)', later.length === 0, later);

// ---------- the limits and refusals ----------
same('limits: as report_limits()', JSON.parse(/select '(\{[^']+\})'::jsonb/.exec(fnText(sql, 'report_limits'))[1]), REPORT_LIMITS);
const raises = [...new Set([...sql.matchAll(/raise exception 'report:((?:[^']|'')+)'/g)].map((x) => x[1].replaceAll("''", "'")))];
ok('refusals: every one is said in words, with a capital and a full stop', raises.length >= 7 && raises.every((r) => { const t = errorWords(`report:${r}`).text; return t === r[0].toUpperCase() + r.slice(1) + '.'; }), raises);
ok('refusals: off, in the page\'s own words', raises.some((r) => errorWords(`report:${r}`).text === REPORT_SAID.off));

// ---------- a report in words ----------
const at = '2027-01-12T02:30:00Z';
const S = (r, day = at) => Object.fromEntries(reportSections(r, day).map((s) => [s.key, s]));
const keys = ['stolen', 'written', 'owing', 'registered', 'km', 'listings', 'vehicle'];
same('report: what would stop someone first, then its past, then what it is', reportSections(SAMPLE_REPORT.content, at).map((s) => s.key), keys);
ok('report: every part is there whatever came back, and nothing left out is ever called clear', [{}, { vehicle: null }, { stolen: {}, owing: {}, registration: {} }].every((r) => reportSections(r, at).map((s) => s.key).join() === keys.join() && reportSections(r, at).every((s) => s.look !== 'ok'))
  && S({}).stolen.says === REPORT.unknown && S({}).written.says === REPORT.unknown && S({}).owing.says === REPORT.unknown && S({}).registered.says === REPORT.unknown);
same('report: nothing at all is nothing', reportSections(null, at), []);
ok('report: stolen, where and when, and what to do', S({ stolen: { now: true, on: '2026-11-03', state: 'VIC' } }).stolen.says === 'Recorded as stolen (Victoria, 3 November 2026)' && S({ stolen: { now: true } }).stolen.look === 'bad'
  && S({ stolen: { now: true } }).stolen.notes[0] === REPORT.stolenHelp);
const wo = S({ written_off: [{ kind: 'repairable', on: '2014-02-01', state: 'NSW', why: 'Impact' }, { kind: 'statutory', on: '2020-06-30', state: 'VIC' }] }).written;
ok('report: written off more than once: each one, and the worst says what it means', wo.look === 'bad' && wo.says === 'Recorded as written off 2 times' && wo.rows.length === 3 && /parts or scrap|registered/.test(wo.notes[0]), wo);
ok('report: written off once: where, when and why', S(SAMPLE_REPORT.content).written.rows.map((r) => r.value).join('|') === 'New South Wales, 21 August 2019|Hail: roof, bonnet and doors' && S(SAMPLE_REPORT.content).written.look === 'note');
ok('report: money owing: to whom and since when, with the certificate', S({ owing: { any: true, items: [{ holder: 'Sample Finance', what: 'Motor vehicle', since: '2023-04-12' }], certificate: '123' } }).owing.rows.map((r) => r.value).join('|') === 'Sample Finance, Motor vehicle, since 12 April 2023|123');
ok('report: none owing protects them that day or the day after, on this VIN', S(SAMPLE_REPORT.content, at).owing.notes[0].includes('on 12 January 2027 or the day after, as long as this is its VIN') && S({ owing: { any: false } }, '').owing.notes.length === 0);
const km = (list) => S({ odometer: list }).km;
ok('report: kilometres that go down are something to ask about, a rounded reading isn\'t', km([{ km: 201400, on: '2019-05-01' }, { km: 98200, on: '2021-08-09' }]).look === 'note' && km([{ km: 201400, on: '2019-05-01' }, { km: 98200, on: '2021-08-09' }]).notes[0].includes('201,400 km on 1 May 2019 to 98,200 km on 9 August 2021')
  && km([{ km: 45000, on: '2020-01-01' }, { km: 44900, on: '2020-02-01' }]).look === 'ok' && odometerDrop([{ km: 45000, on: '2020-01-01' }, { km: 44899, on: '2020-02-01' }])?.b.km === 44899 && odometerDrop([{ km: 9, on: '2021-01-01' }, { km: 5000, on: '2020-01-01' }])?.a.km === 5000);
ok('report: its listings here, each with what it showed', S(SAMPLE_REPORT.content).listings.rows[0].value === 'For sale now, $16,500, 136,200 km, Toowoomba, QLD' && S({ listings: [] }).listings.says === REPORT.listedNever);
ok('report: what it is, and to check the VIN on it', S(SAMPLE_REPORT.content).vehicle.rows.length === 10 && S(SAMPLE_REPORT.content).vehicle.notes[0] === REPORT.vehicleHelp && S({ vehicle: { make: 'Mazda' } }).vehicle.notes.length === 0);
{
  const w = (...list) => S({ written_off: list }).written, off = { kind: 'repairable', on: '2018-02-01', state: 'NSW' }, passed = { kind: 'inspected', on: '2018-07-19', state: 'NSW' };
  ok('report: repaired and passed is one write-off, and says so', w(passed, off).says === 'Written off, then repaired and inspected' && w(passed, off).rows.map((r) => r.label).join('|') === 'Recorded as a repairable write-off|Written off, then repaired and inspected' && /passed the inspection/.test(w(off, passed).notes[0]), w(passed, off));
  ok('report: written off again since: twice, and not passed', w(off, passed, { ...off, on: '2022-03-04' }).says === 'Recorded as written off 2 times' && /not in every state/.test(w(off, passed, { ...off, on: '2022-03-04' }).notes[0]));
  const said = (o) => reportSections(SAMPLE_REPORT.content, at, { category: 'cars', make: 'Mazda', model: 'CX-5', year: 2015, ...o });
  ok('report: the listing said what the records say: in its usual place', said().at(-1).key === 'vehicle' && said().at(-1).look === 'none' && said({ category: 'trailers', make: 'Box' }).at(-1).look === 'none');
  const x = said({ make: 'Ford', model: 'Ranger XLT', year: 2013 });
  ok('report: something else altogether comes first, and says what the listing said', x[0].key === 'vehicle' && x[0].look === 'bad' && x[0].says === '2016 Mazda CX-5 Maxx Sport' && x[0].notes[0].startsWith("The listing says it's a 2013 Ford Ranger XLT. ") && x.length === keys.length
    && reportFlags(x)[0].key === 'vehicle', x[0]);
}
same('report: what to look at first', reportFlags(reportSections(SAMPLE_REPORT.content, at)).map((s) => s.key), ['written']);
ok('report: under it, when it was read and what it isn\'t', /on 12 January 2027/.test(reportFoot(at)) && /isn't an inspection/.test(reportFoot(at)) && reportFoot(null) === '');
ok('example: made up, and says so', /made-up/.test(REPORT_PAGE.sampleNote) && /EXAMPLE/.test(SAMPLE_REPORT.content.vehicle.vin));
const all = text([REPORT, REPORT_PAGE, REPORT_SAID, BEFORE_YOU_BUY, INSPECTIONS_PAGE, MECHANICS_PAGE, PARTNER_CARD]);
ok('words: never that it\'s safe, clear, clean or guaranteed', !/\bsafe\b|clear title|\bclean\b|guarant|all clear|nothing to worry|certified/i.test(all), all.match(/.{20}(\bsafe\b|\bclean\b|guarant|certified).{20}/i)?.[0]);
ok('words: never "non-refundable", and money back is said plainly', !/non-?refundable|no refund/i.test(all) && /you get your money back/.test(REPORT_PAGE.time));

// ---------- partners and workshops ----------
const P = (o = {}) => ({ kind: 'inspection', slug: 'x', active: true, referral_url: 'https://x.example/book', states: [], categories: [], ...o });
ok('partners: the database\'s kinds, states and kinds of listing', PARTNER_KINDS.every((k) => sql.includes(`'${k}'`)) && PARTNER_CATEGORIES.join() === ROAD_VEHICLES.join() && sql.includes(PARTNER_STATES.map((s) => `'${s}'`).join(', ')));
ok('partners: staff can add both, and neither takes enquiries here', MARKET_PARTNER_KINDS.map(([k]) => k).join() === 'finance,insurance,inspection,mechanic' && !!PARTNER_KIND_LABELS.mechanic && !LEAD_KINDS.includes('mechanic'));
ok('partners: one that\'s switched on says where to book and how we\'re paid', 'error' in partnerInput({ kind: 'inspection', name: 'X', slug: 'xx', active: true, commission_note: 'x' }) && !('error' in partnerInput({ kind: 'mechanic', name: 'X', slug: 'xx', active: true, commission_note: 'x', referral_url: 'https://x.example' })));
same('partners: where they work, and what they look at', [partnerCovers(P(), 'TAS', 'trucks'), partnerCovers(P({ states: ['QLD'] }), 'qld'), partnerCovers(P({ states: ['QLD'] }), 'NSW'), partnerCovers(P({ states: ['QLD'] }), null), partnerCovers(P({ categories: ['cars'] }), 'QLD', 'trucks'), partnerCovers(P({ categories: ['cars'] }), 'QLD', null)],
  [true, true, false, true, false, true]);
same('partners: only ones with somewhere to book', partnersFor([P(), P({ slug: 'none', referral_url: null }), P({ slug: 'off', active: false }), P({ slug: 'm', kind: 'mechanic' })], 'inspection').map((p) => p.slug), ['x']);
same('partners: in words', [partnerPlaces(P()), partnerPlaces(P({ states: ['QLD', 'NT'] })), partnerPlaces(P({ states: ['VIC'] })), partnerFrom(P({ price_from: 289 })), partnerFrom(P())], ['All of Australia', 'Covers Queensland and the Northern Territory', 'Covers Victoria', 'From $289', null]);
ok('partners: who does it, that we may be paid, and that we haven\'t compared everyone', /separate company/.test(REFERRER_NOTE.booking) && /we may be paid a commission/.test(REFERRER_NOTE.booking) && /haven't compared every company/.test(REFERRER_NOTE.booking)
  && REFERRER_NOTE.mechanic === REFERRER_NOTE.booking.replace(" Its report is its opinion on the day, not Tyrebiter's.", ''));
same('partners: what an inspector\'s compared by, only what it gives', [inspectorFacts(P({ price_from: 289, turnaround: 'Within 24 hours', features: { photos: 'Yes', checks: '200 points', drive: '' } })), inspectorFacts(P({ features: {} }))],
  [[{ label: 'Price', value: 'From $289' }, { label: 'Report', value: 'Within 24 hours' }, { label: "What's checked", value: '200 points' }, { label: 'Photos', value: 'Yes' }], []]);
same('workshops: which state a place is in', ['Toowoomba, QLD 4350', '4350', 'Toowoomba', null].map(nearState), ['QLD', null, null, null]);
same('workshops: how far, and how many', [workshopAway(0.3), workshopAway(12.4), workshopsFound(3, 50, 'Toowoomba, QLD 4350'), workshopsFound(0, 50, 'Toowoomba, QLD 4350'), reportGo(24.95)], ['Under 1 km away', '12 km away', '3 within 50 km of Toowoomba', 'No businesses on Tyrebiter have a workshop within 50 km of Toowoomba yet.', 'Buy now, $24.95 ›']);
ok('workshops: the same distances as search', NEAR_WITHIN.length > 3 && fnText(sql, 'workshops_near').includes('search_within(p_within)'));
ok('workshops: only a branded store on show, and only with its licence where one is needed', ['store_live(s)', 'store_branded(s.id)', "x.sv->>'licence' is not null or not (s.state = any (repair_licence_states()))"].every((x) => fnText(sql, 'workshops_near').includes(x)));

// ---------- the pages ----------
same('sitemap: each page only while it\'s on', [vehicleSitemap(null, 'https://t'), vehicleSitemap({ report: null, inspections: false, mechanics: true }, 'https://t'), vehicleSitemap({ report: 24.95, inspections: true, mechanics: true }, 'https://t')].map((x) => x.map((e) => e.url)),
  [[], ['https://t/mechanics'], ['https://t/history-report', 'https://t/inspections', 'https://t/mechanics']]);
ok('each page\'s description is as long as a search result shows', [REPORT_PAGE.description, INSPECTIONS_PAGE.description, MECHANICS_PAGE.description].every((d) => d.length >= 70 && d.length <= 160));

// ---------- the legal copy ----------
{
  const docs = (site) => Object.fromEntries(['terms', 'seller-terms', 'help', 'privacy'].map((d) => [d, JSON.stringify(legalDoc(d, { selling: { model: 'platform', services: { report: 29.9 } } }, site).sections)]));
  const on = docs({ reports: true, inspections: true, mechanics: true }), off = docs({});
  ok('legal: Help and Privacy only while there are any', ["What's a vehicle history report?", 'Is a history report enough to protect me from money owing?', 'How do I have something looked at before I buy it?', 'How do I find a mechanic?'].every((q) => on.help.includes(q) && !off.help.includes(q))
    && ['Vehicle history reports', 'Booking an inspection or a mechanic'].every((t) => on.privacy.includes(`"${t}"`) && !off.privacy.includes(`"${t}"`)) && ![on, off].some((d) => /\[\[\w|\{\{\w/.test(d.help + d.privacy)));
  ok('legal: an inspector alone shows the booking words, never a mechanic\'s', docs({ inspections: true }).privacy.includes('"Booking an inspection or a mechanic"') && !docs({ inspections: true }).help.includes('How do I find a mechanic?'));
  ok('legal: what a report costs, from the settings', on.terms.includes('for $29.90 including GST') && on.help.includes("It's $29.90, including GST"));
  ok('legal: money back when it can\'t be got, and consumer law untouched', /If the records can’t be read, or don’t know it, we give your money back without you asking/.test(on.terms) && /Nothing here takes away your rights under the Australian Consumer Law/.test(on.terms));
  ok('legal: kept as long as the database keeps it', on.privacy.includes(`A vehicle history report you buy is kept for ${REPORT_LIMITS.keepYears} years`) && on.help.includes(`we keep it for you for ${REPORT_LIMITS.keepYears} years`) && REPORT_PAGE.mineLede.includes(`${REPORT_LIMITS.keepYears} years`));
  ok('legal: the seller isn\'t told, and it doesn\'t say who owned it', /the seller isn't told that you bought one/.test(on.privacy) && /doesn't say who owns the vehicle or has owned it/.test(on.privacy));
  ok('legal: those who inspect or repair answer for their own work', /they answer for their own work/.test(JSON.stringify(MARKET_TERMS)) && /responsible for its own work/.test(JSON.stringify(MARKET_HELP)));
  ok('legal: a workshop\'s licence, where its state asks for one', /motor vehicle repairer licence number where its state asks for one in an ad \(New South Wales, Western Australia and the Australian Capital Territory\)/.test(on['seller-terms']));
}

console.log(`beforeyoubuy: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
