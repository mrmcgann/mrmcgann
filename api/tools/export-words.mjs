// node --experimental-strip-types --no-warnings api/tools/export-words.mjs [--check]
// The website's other words the API says too, as cases the C# tests check (api/tests/Tyrebiter.Api.Tests/
// words.cases.json): the member name and feedback checks, a saved search's name, the long date and the message telling
// a buyer to pay the seller. Each is written in C# (api/src/Tyrebiter.Api/Words/Words.cs); these cases keep it the
// website's, word for word.
import fs from 'node:fs';
import { memberNameProblem, commentProblem, COMMENT_MAX, FEEDBACK_ASK } from '../../src/lib/feedback.ts';
import { describe, parseQuery, searchChips, searchHeading, suggest } from '../../src/lib/search.ts';
import { CATEGORIES, MAKES, STATE_NAMES } from '../../src/lib/vehicles.ts';
import { dateLong } from '../../src/lib/format.ts';
import { buyerBoughtDirectLine, buyerWonDirectLine } from '../../src/lib/shipping.ts';
import { safePath } from '../../src/lib/safePath.ts';
import { appConfig } from '../../src/lib/appConfig.ts';
import { photoSearch, photoWords } from '../../src/lib/photoSearch.ts';
import { readTitle } from '../../src/lib/titleCategory.ts';
import { cleanPlate, cleanVin, recordIs, sameVehicle, stoppedLine } from '../../src/lib/background.ts';
import { partnersFor as bookingFor } from '../../src/lib/beforeYouBuy.ts';
import { describeAsk, describeClean, describeDraftProblem, describeFacts, describeProblem, describeTagLabels } from '../../src/lib/describe.ts';
import { legalDoc, LEGAL_DOC_NAMES } from '../../src/content/marketplace.ts';
import { marketplaceSettings } from '../../src/lib/marketplace.ts';
import { watchNote, WATCH_NOTE_MAX } from '../../src/lib/reminders.ts';
import { cleanPlan, planName, optionsProblem, bandLabel, planFromMeta } from '../../src/lib/listingPlans.ts';
import { BLANK_LISTING, LIST_STEPS, stepProblem, listingRow, formFromRow, cleanShipping, editState, editLocks, editProblem } from '../../src/lib/listItem.ts';
import { excludesRights, listingWordsProblem } from '../../src/lib/listingWords.ts';
import { phoneShown, phoneTel } from '../../src/lib/buyWords.ts';
import { isAbn, cleanAbn } from '../../src/lib/abn.ts';
import { stripImageMetadata } from '../../src/lib/mediaPrivacy.ts';
import { storeProblem, storeError, storePrice, storeSetup, promoSizeOk } from '../../src/lib/stores.ts';
import { makeFor } from '../../src/lib/dealerMakes.ts';
import { statsMonthFor, statsMonthName, storeStatsBody, storeStatsTitle } from '../../src/lib/storeStats.ts';
import { imageInfo, adLinkOk, withUtm, adTarget } from '../../src/lib/ads.ts';
import { referralTarget, listingEstimate } from '../../src/lib/finance.ts';
import { cleanCode, isCode, landingPath } from '../../src/lib/creators.ts';
import { consentText } from '../../src/lib/partners.ts';
import { mailCards, mailHtmlFor, mailFor, smsText } from '../../src/lib/outboxWords.ts';
import { SCAM_WORDS, scamLines } from '../../src/lib/scamWords.ts';
import { sizedPhoto } from '../../src/lib/photoSizes.ts';
import { hostOf, classifySource, deviceOf, isBot, pageOf, cleanPath, ipKey, isAppAgent, regionOf, cleanQuery, browserOf, personClicked } from '../../src/lib/traffic.ts';
import { scrub, scrubSql, scrubStack, routeOf, normalise, hash, fingerprint, isNoise } from '../../src/lib/errorTrack.ts';
import { courierOption, estimateChoices, estimateTime } from '../../src/lib/courier.ts';
import { Paper, widthOf, safe, paperDay, aud, columnLines, listingFeeInvoice, storeInvoice, gstReceipt, accountInvoice, adjustmentNote, serviceInvoice, reportPaper } from '../../src/lib/paper.ts';
import { financeView, offerPictureOk, offerSums, specialView } from '../../src/lib/listingOffers.ts';
import { SAMPLE_REPORT, reportFoot, reportSections } from '../../src/lib/vehicleReport.ts';
import { basPeriod, bookChange, bookDay, bookMoney, bookSide, monthReport, monthStep } from '../../src/lib/monthEnd.ts';
import { SAMPLE_MONTH } from '../../tests/unit/samplemonth.mjs';
import { billingDate, chargeLine, methodLabel, methodWords } from '../../src/lib/billing.ts';
import { closeLabel } from '../../src/lib/listingPlans.ts';
import { weekTag, newsletterTitle, newsletterBody } from '../../src/lib/newsletterWords.ts';
import { suggestEmailBody, suggestEmailCards, suggestEmailLine, suggestEmailTitle } from '../../src/lib/suggestEmails.ts';
import { discoverEmailBody, discoverEmailCards, discoverEmailTitle } from '../../src/lib/promotions.ts';
import { DEFAULT_FEES } from '../../src/lib/types.ts';
import { youtubeId } from '../../src/lib/listingVideo.ts';
import { shopDomain, wooAddress } from '../../src/lib/shopWords.ts';
import { clockCases } from './clock-cases.mjs';
import { authCases } from './auth-cases.mjs';
import { adminCases } from './admin-cases.mjs';

// the edges of JavaScript's own rules: what trim() and \s count as space, \d and \b, and case-blindness
const ch = (...codes) => String.fromCharCode(...codes);
const edges = [ch(0xfeff) + 'tia_trades', 'tia_trades' + ch(0x85), ch(0xa0) + 'tia' + ch(0x3000), 'adm' + ch(0x130) + 'n', 'tia_trade' + ch(0x17f)];
const names = [...edges, '', 'ab', 'abc', 'tia_trades', ' tia_trades ', 'Tia.Trades-2', '_tia', '1234', '12345678', 'tia trades', 'a'.repeat(20), 'a'.repeat(21),
  'TyrebiterTeam', 'the_admin', 'helpful_hank', 'sam0412345678', 'sam041234', 'x9', 'support2', 'moderator', 'Ölaf', 'rory.mcgann'];
const commentEdges = ['call ' + ch(0x661, 0x662, 0x663, 0x664, 0x665, 0x666, 0x667, 0x668, 0x669) + ' now', 'go to http' + ch(0x17f) + '://x.y', 'see example.com' + ch(0xe9) + ' ok',
  'tab' + ch(0xa0, 0xa0) + 'spaced' + ch(0xfeff) + ' words', ch(0x85) + 'ok' + ch(0x85), 'line' + ch(0x2028) + 'break here', 'call 0412' + ch(0x2009) + '345' + ch(0x2009) + '678',
  'mixed EXAMPLE.COM case', 'see shop.AU/x', 'the .comma rule', 'try example.com_x'];
const comments = [...commentEdges, '', 'ok', 'Great', 'Great buyer, paid fast', '  spaced   out   words  ', 'a'.repeat(COMMENT_MAX), 'a'.repeat(COMMENT_MAX + 1),
  'call me on 0412 345 678', 'email me at tia@example.com', 'see www.example.org', 'see example.com.au', 'https://x.y', 'number (04) 1234-5678 ok',
  '12345678', '1234567', 'Smooth sale.au', 'Top seller! Would buy again.'];
// a watched listing's private note: spaces JavaScript trims, halves of characters, and the 500 cut through an emoji
const notes = ['', '   ', '  Ask about the tow bar  ', ch(0xfeff) + 'note' + ch(0x3000), 'a'.repeat(WATCH_NOTE_MAX), 'a'.repeat(WATCH_NOTE_MAX + 1),
  'a'.repeat(WATCH_NOTE_MAX - 1) + ch(0xd83d, 0xde97), 'a'.repeat(WATCH_NOTE_MAX - 2) + ch(0xd83d, 0xde97) + 'b', 'lone ' + ch(0xd83d) + ' half', ch(0xde97) + 'low first',
  'a'.repeat(WATCH_NOTE_MAX - 1) + ' ' + 'b', ' '.repeat(WATCH_NOTE_MAX) + 'x', 'line\nbreak\tand tab'];
const filters = [{ cond: 'new' }, { cat: 'cars', cond: 'demo' }, { cat: 'car-parts', cond: 'used', make: 'Toyota' }, { cond: 'mint' }, { cat: 'cars', cond: 'NEW' }, {}, { cat: 'cars' }, { cat: 'cars', make: 'Toyota' }, { make: 'Toyota', model: 'HiLux' }, { cat: 'cars', make: 'Toyota', model: 'HiLux' },
  { cat: 'cheap' }, { cat: 'cars', type: 'ute' }, { cat: 'cars', type: 'mystery' }, { cat: 'boats', q: 'tinny' }, { ymin: '2015', ymax: '2015' },
  { ymin: '2010', ymax: '2018' }, { ymin: '2010' }, { ymax: '2005' }, { min: '5000', max: '30000' }, { max: '30000' }, { min: '1000' },
  { km: '150000' }, { hrs: '2500' }, { ccmin: '250', ccmax: '660' }, { ccmax: '660' }, { ccmin: '1000' }, { lams: '1' }, { lic: 'C' }, { lic: 'LR' },
  { berths: '4' }, { lenmin: '4.5', lenmax: '6' }, { lenmax: '5.2' }, { lenmin: '3' }, { fuel: 'diesel' }, { fuel: 'steam' }, { trans: 'manual' },
  { drive: '4WD' }, { state: 'QLD' }, { seller: 'private' }, { seller: 'business' }, { rego: 'registered' }, { rego: 'unregistered' }, { runs: 'drives' },
  { inspected: '1' }, { wo: 'writeoff' }, { wo: 'clear' }, { safety: '3' }, { cat: 'cars', make: 'Mazda', safety: '5' }, { safety: '2' }, { how: 'live' }, { sale: '12' }, { nores: '1' }, { buynow: '1' }, { ending: 'today' },
  { ending: 'never' }, { grade: 'A' }, { grade: 'C' }, { q: 'bull bar' },
  // near a place (migration 123): with and without a distance, a postcode alone, a distance on its own (nothing)
  { near: 'Toowoomba, QLD 4350' }, { near: '4350', within: '100' }, { within: '25' }, { state: 'QLD', near: 'Fortitude Valley, QLD 4006', within: '10', cat: 'cars' },
  // pick-up available (migration 125): on its own, and as the apps' Pick-up near me sets it with the phone's suburb
  { pickup: '1' }, { near: 'Fortitude Valley, QLD 4006', within: '50', pickup: '1', cat: 'car-parts' }, { pickup: 'yes' },
  // a district inside its state (migration 127): the council area after the state, a name with a comma and an ampersand,
  // and one on its own (described as it is: a link without its state never gets this far)
  { state: 'QLD', district: 'Toowoomba', cat: 'cars' }, { state: 'SA', district: 'Norwood, Payneham & St Peters' }, { district: 'Toowoomba' },
  { state: 'QLD', district: 'Brisbane', near: 'Fortitude Valley, QLD 4006', within: '10', pickup: '1' },
  { cat: 'motorbikes', make: 'Honda', ymin: '2018', max: '12000', lams: '1', state: 'NSW', nores: '1', ending: '1h', q: 'CBR' }];
const dates = ['2026-12-18T09:00:00Z', '2026-12-31T14:30:00Z', '2027-01-01T13:59:59Z', '2027-06-15T00:00:00+10:00', null];
// and how they're getting it (migration 90): not chosen yet, a pick-up, free shipping, a shipping cost, or shipping to come;
// and combined shipping with another purchase from the seller (migration 92)
const deliveries = [[null, null], ['pickup', 0], ['free', 0], ['ship', 75], ['ship', 8.5], ['ship', 0], ['later', null], ['later', 35], ['combine', 2], ['combine', 0], ['combine', 12.5]];
const won = [['2018 Toyota HiLux', 20000, '2026-12-18T09:00:00Z'], ['Alloy bull bar, new', 450.5, null], ['Quintrex 420 Hornet tinny', 3000, '2027-01-04T06:00:00Z']]
  .flatMap((w) => deliveries.flatMap(([delivery, shipping]) => [false, true].map((arrange) => [...w, delivery, shipping, arrange])));
// a purchase from a Buy Now only listing (migration 89): one, or several; each paid into the seller's account, or a sale
// the two of them arrange (migration 150: an asking price sold by an offer, or neither a bank transfer nor PayID taken)
const bought = [['Bosch alternator 12V 90A', 2, 64, '2026-12-18T09:00:00Z'], ['Wheel nuts, set of 20', 1, 25, null], ['LED light bar', 12, 1234.5, '2027-01-04T06:00:00Z']]
  .flatMap((w) => deliveries.flatMap(([delivery, shipping]) => [false, true].map((arrange) => [...w, delivery, shipping, arrange])));

// paths after paying (the balance's "back"): our own site only, read the way browsers read them
const paths = ['/account/balance', '  /account/balance?x=1#top  ', '/sell/new?step=3', '//evil.example/x', '/\\evil.example', 'https://evil.example/', 'account', '', null,
  '/a/b/../c', '/a/./b/.', '/a/b/..', '/..', '/a/%2E%2e/b', '/a/.%2E', '/%2e', '/a b?c d#e f', '/a"b?c"d#e"f', "/x?it's#it's", '/q?a<b>c', '/p{x}`y`',
  '/a^b|c[d]', '/' + ch(0xe9) + '?' + ch(0xe9) + '#' + ch(0xe9), '/a' + ch(0x7f) + 'b', '/tab' + ch(9) + 'x', '/nl' + ch(10), '/a?', '/a#', '/a?#', '/x?y?z#w#v',
  '/emoji-' + ch(0xd83d, 0xde97), '/lone-' + ch(0xd83d) + '-x'];

// the apps' settings (/api/app/config) from sample settings: the marketplace as it runs, the agent model, nothing set,
// and odd values (the way JavaScript reads them)
const weekly = { open_day: 1, close_day: 4, open_time: '11:00', close_time: '20:00', auctioneer: '', gap_seconds: 0, weeks_ahead: 4 };
const sellingNow = { model: 'platform', parts: { extras: { feature: 2.83, subtitle: 0.45, highlight: 0.81 }, packages: { basic: 0, premium: 3.24, standard: 0.81 }, categories: ['car-parts', 'motorbike-parts', 'motorbike-gear', 'boat-parts', 'car-stereos'], success_cap: 409, success_rate: 0.099 },
  extras: { feature: 29, subtitle: 5, highlight: 9 }, states: ['QLD'], mechanic: true, packages: { basic: [19, 39, 49], premium: [69, 109, 149], standard: [39, 69, 89] }, viewings: true, categories: ['trucks'],
  collection: 'seller', listing_fee: 49, store_price: 71.5, store_setup: 359.7, mechanic_fee: 495, package_bands: [5000, 20000], private_limit: 3, require_checks: false, free_relist_days: 90, unregistered_only: true };
const settingsNow = {
  auction: { format: 'weekly', weekly, live_only: true, claim_days: 2, offer_days: 2, payout_days: 3, abandon_days: 10, payment_days: 3, referral_days: 2, extend_minutes: 10, collection_days: 5, exclusivity_days: 90 },
  balance: { max_topup: 10000, min_topup: 10, topup_fee_min: 1, min_withdrawal: 10, topup_fee_rate: 0.025, withdrawal_fee: 4.1 },
  fees: { nrd_low: 500, pay_mode: 'hold', admin_fee: 300, premium_rate: 0.135, withdrawal_fee: 250 },
  selling: sellingNow, terms: { buyer_version: '2026-12-11' }, ads: { spots: { lot: true } },
};
const settingsAgent = {
  ...settingsNow,
  selling: { ...sellingNow, model: 'agent', categories: ['trucks', 'boats', 'trucks', 'spaceships', 7], states: ['qld', 'nsw', 'XX', 'QLD', null], unregistered_only: true, mechanic: false, mechanic_fee: '350.6', free_relist_days: null },
  auction: { format: 'live', live_only: true, payment_days: '5', weekly: { open_day: 3, open_time: '7:05', close_day: 9, close_time: '24:00' } },
  app: { min_ios: '1.2.0', notice: 'Update for the new Terms' },
  balance: { min_topup: '', max_topup: null, topup_fee_rate: '0.03', topup_fee_min: true, withdrawal_fee: 'abc', min_withdrawal: ' 12 ' },
};
const settingsOdd = {
  selling: { model: 'Platform', categories: 'trucks', states: null, mechanic_fee: -5, mechanic: 0 },
  auction: { format: 'own', weekly: 'x', payment_days: 0 },
  app: { notice: 0, min_android: 2 },
  fees: { premium_rate: '0.2', pay_mode: 'transfer' },
};
const settingsWeek = { auction: { weekly: { open_day: '2', open_time: 9, close_day: 7, close_time: '00:00' }, payment_days: 2.5 }, selling: { mechanic_fee: null, packages: null } };
const envLive = { siteUrl: 'https://tyrebiter.com.au', phone: '1300 000 000', supportEmail: 'help@tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', testMode: false, stripe: true, sms: true,
  iosStore: 'https://apps.apple.com/au/app/tyrebiter/id1', androidStore: '', status: 'https://status.tyrebiter.com.au' };
const envDev = { siteUrl: 'http://localhost:3000', phone: '[1300 XXX XXX]', supportEmail: 'help@tyrebiter.com.au', legalName: '[Company name Pty Ltd]', abn: '[ABN]', testMode: true, stripe: false, sms: false, iosStore: null, androidStore: null, status: null };
const configs = [[settingsNow, envLive], [settingsAgent, envDev], [{}, envDev], [settingsOdd, envLive], [settingsWeek, envDev], [settingsNow, { ...envLive, status: '' }],
  [settingsNow, { ...envLive, photo: true }], [settingsNow, { ...envLive, describe: true }], [settingsNow, { ...envLive, photo: true, describe: true }],
  [settingsNow, { ...envLive, background: { on: true, owing: false } }], [settingsNow, { ...envLive, background: { on: true, owing: true } }], [settingsNow, { ...envLive, background: { on: false, owing: true } }],
  [settingsNow, { ...envLive, vehicle: { check: 6.6, report: 24.95, inspections: true, mechanics: true } }], [settingsNow, { ...envLive, vehicle: { check: null, report: null, inspections: false, mechanics: true } }],
  // Value my car (migration 161)
  [settingsNow, { ...envLive, reading: true, showroom: { show: 'ours' } }], [settingsNow, { ...envLive, showroom: { show: 'partner', name: 'Sample Motoring', url: 'https://cars.example.com/new' } }],
  [settingsNow, { ...envLive, value: { on: true, shown: false, plates: false } }], [settingsNow, { ...envLive, value: { on: true, shown: true, plates: true } }], [settingsNow, { ...envLive, value: { on: false, shown: true, plates: true } }], [settingsNow, { ...envLive, couriers: true }]];

// listing packages and extras: what a plan is (cleanPlan), its name, the seller's own choices, and the price bands
const plans = [null, {}, 'x', [1], { package: 'premium', extras: ['feature', 'subtitle', 'highlight'] }, { package: 'standard', extras: ['highlight', 'subtitle', 'feature', 'feature', 'bogus'] },
  { package: 'PREMIUM' }, { package: 1 }, { extras: 'feature' }, { package: 'basic', extras: [1, null, 'feature', 'highlight', 'highlight'] }, { package: 'standard', extras: ['subtitle'] }];
const options = [{}, { run_days: '7' }, { run_days: 7.5 }, { run_days: 1 }, { run_days: 31 }, { run_days: '' }, { run_days: null }, { end_hour: '23' }, { end_hour: 24 }, { end_hour: -1 },
  { end_hour: 'x' }, { subtitle: 'a'.repeat(70) }, { subtitle: 'a'.repeat(71) }, { subtitle: '  lots   of   space  ' }, { subtitle: 'call 0412 345 678' }, { subtitle: 'see example.com' },
  { subtitle: 12345678 }, { run_days: true }, { run_days: [7] }, { end_hour: [] }, { run_days: '2', end_hour: '0', subtitle: 'One owner, logbooks' },
  // the reference site's word rules (migration 112): 50 characters, no word over 20, no "<" or ">"
  { subtitle: 'abcd '.repeat(10) }, { subtitle: 'abcd '.repeat(10) + 'x' }, { subtitle: 'abcd '.repeat(10) + '   ' }, { subtitle: 'a'.repeat(20) + ' fine' },
  { subtitle: 'a'.repeat(21) + ' too long' }, { subtitle: 'One owner <b>logbooks</b>' }, { subtitle: 'Fuel > 10L/100km' }, { subtitle: 'Low kms\u00a0' + 'x'.repeat(20) }];
const sellings = [{}, { package_bands: [10000, 50000] }, { package_bands: ['', null] }, { package_bands: 'x' }, { package_bands: [7500.5, 30000] }];
const metas = [null, '', 'not json', '{"package":"standard","extras":["highlight"]}', 'null', '[1]', '"premium"', '{"package":"premium","extras":["feature"]}'];

// List an item: forms the way the website's form sends them, each changed to trip one check, every step checked, and
// the row each becomes (and rows back into forms)
const car = { ...BLANK_LISTING, category: 'cars', kind: 'sedan', title: '2018 Toyota Camry Ascent', description: 'One owner, full service history, new tyres last year.',
  make: 'Toyota', model: 'Camry', variant: 'Ascent', year: '2018', odometer: '120000', transmission: 'Automatic', fuel: 'Petrol', colour: 'White', registration: 'unregistered',
  suburb: 'Penrith', state: 'NSW', postcode: '2750', start_price: '8000', run_days: '7', end_hour: '19' };
const part = { ...BLANK_LISTING, category: 'car-parts', kind: 'exterior', title: 'Steel bull bar', description: 'Off a 2019 HiLux, straight, a few scratches on the powder coat.',
  condition: 'used', make: 'Toyota', model: 'HiLux', suburb: 'Penrith', state: 'NSW', postcode: '2750', start_price: '300', buy_now: '450' };
const boat = { ...car, category: 'boats', kind: 'tinny', title: 'Quintrex 420 Hornet tinny', make: 'Quintrex', model: '420 Hornet', year: '2015', odometer: '', hours: '450',
  length_m: '4.2', transmission: '', fuel: '', registration: '' };
const bike = { ...car, category: 'motorbikes', kind: 'road', title: 'Honda CBR500R', make: 'Honda', model: 'CBR500R', variant: '', engine_cc: '471', lams: 'yes', transmission: '', fuel: '' };
const registered = { ...car, registration: 'registered', rego_plate: ' abc123xyz999 ', rego_expiry: '2027-05-01' };
const helmet = { ...part, category: 'motorbike-gear', kind: 'helmets', title: 'Shoei NXR2 full face helmet', make: 'Shoei', model: '', variant: 'Large', condition: 'new' };
const outboard = { ...part, category: 'boat-parts', kind: 'outboards', title: 'Yamaha F90 outboard, long shaft', make: 'Yamaha', model: 'F90', start_price: '6000', buy_now: '' };
const exhaust = { ...part, category: 'motorbike-parts', kind: 'exhausts', title: 'Akrapovic slip-on exhaust', make: 'Yamaha', model: 'MT-07' };
const forms = [car, part, boat, bike, registered, helmet, outboard, exhaust, { ...helmet, variant: 'X'.repeat(80) }, { ...outboard, condition: '' }, { ...exhaust, kind: 'helmets' },
  { ...part, kind: 'bull-bar' }, { ...car, category: '' }, { ...car, category: 'spaceships' }, { ...car, category: 'utes', kind: 'dual-cab' }, { ...car, kind: '' }, { ...car, kind: 'tinny' },
  { ...car, title: 'Ute' }, { ...car, title: 'Call 0412345678 now please' }, { ...car, subtitle: 'email me@example.com' }, { ...car, subtitle: 'a'.repeat(71) },
  { ...car, description: 'Too short.' }, { ...car, description: 'x'.repeat(6001) }, { ...car, description: 'Great car, see www.example.com for more photos.' },
  { ...part, condition: '' },
  // new, a demonstrator or used (migration 168): a vehicle's too, checked with its registration, its kilometres and who's selling
  { ...car, condition: 'new', odometer: '12' }, { ...car, condition: 'new' }, { ...car, condition: 'new', odometer: '5,000 km' }, { ...car, condition: 'new', odometer: '5001' }, { ...car, condition: 'demo', odometer: '9000' },
  { ...registered, condition: 'new', odometer: '12' }, { ...registered, condition: 'demo', odometer: '3000' }, { ...car, condition: 'used' }, { ...car, condition: 'mint' }, { ...boat, condition: 'new', hours: '2' },
  { ...part, condition: 'demo' }, { ...car, category: 'wrecked-cars', condition: 'new' }, { ...car, category: 'specialist-cars', condition: 'demo' },
  { ...car, make: 'T' }, { ...car, year: '1899' }, { ...car, year: 'abc' }, { ...car, year: '' }, { ...car, odometer: '-5' },
  { ...car, odometer: '3000001' }, { ...car, odometer: 'lots' }, { ...boat, hours: '250000' }, { ...car, registration: '' }, { ...registered, rego_expiry: '05/2027' },
  { ...car, suburb: '' }, { ...car, state: 'XX' }, { ...car, postcode: '275' },
  { ...car, start_price: '' }, { ...car, start_price: '0' }, { ...car, start_price: '6000000' }, { ...car, reserve: '5000' }, { ...car, reserve: '9000', buy_now: '8000' },
  { ...car, buy_now: '8000' }, { ...car, reserve: '$12,000', buy_now: '$11,000' }, { ...car, run_days: '1' }, { ...car, run_days: '31' }, { ...car, end_hour: '24' },
  { ...car, end_hour: 'x' }, { ...car, start_price: '8000.50', buy_now: '9999.5' },
  { ...car, shipping: [{ label: 'A', cost: 5 }] }, { ...car, pickup: 'none' }, { ...car, pickup: 'none', ship_arrange: true }, { ...car, pay_methods: [] },
  { ...car, pay_methods: ['other'], pay_note: 'ok' }, { ...car, pay_methods: ['other', 'cash'], pay_note: 'Crypto at pick-up' }, { ...car, pay_note: 'ring 0412 345 678' },
  { ...car, shipping: Array.from({ length: 7 }, (_, i) => ({ label: `Zone ${i + 1}`, cost: i * 10 })) }, { ...car, shipping: 'x' },
  { ...car, pickup: 'must', shipping: [{ label: 'Sydney metro', cost: '$50' }, { label: 'Free in Penrith', cost: 0 }] },
  // shipping, the reference site's way (migration 90): free on its own, up to ten costs, each item's or the order's, none to pick up
  { ...car, ship_free: true }, { ...car, ship_free: true, ship_arrange: true }, { ...car, ship_free: 'yes', shipping: [{ label: 'Courier', cost: 5 }] },
  { ...car, pickup: 'none', ship_free: true }, { ...car, pickup: 'none', ship_free: false, ship_arrange: false, shipping: [] },
  { ...car, shipping: Array.from({ length: 11 }, (_, i) => ({ label: `Zone ${i + 1}`, cost: i })) }, { ...car, shipping: Array.from({ length: 10 }, (_, i) => ({ label: `Zone ${i + 1}`, cost: i })) },
  { ...part, sale: 'buynow', buy_now: '35', quantity: '5', ship_per: 'order', shipping: [{ label: 'Courier Australia-wide', cost: '12.50' }] },
  { ...part, sale: 'buynow', buy_now: '35', quantity: '5', shipping: [{ label: 'Courier', cost: 18, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'qld' }, { label: 'Post', cost: 9, to: 'Perth' }] },
  { ...car, pickup: 'must', ship_free: true, ship_arrange: true, ship_per: 'order' }, { ...car, ship_per: 'nonsense' }, { ...car, ship_per: 'item', ship_free: 0 },
  { ...car, pickup: 'must', shipping: [{ label: '', cost: '' }] },
  // an asking price (migration 64): that alone, never on parts, the number shown or not
  { ...car, sale: 'classified', asking_price: '$27,500', near_offer: true }, { ...car, sale: 'classified', asking_price: '' }, { ...car, sale: 'classified', asking_price: '0' },
  { ...car, sale: 'classified', asking_price: '10000001' }, { ...car, sale: 'classified', asking_price: '9999.5', near_offer: 'yes', show_phone: false },
  { ...car, sale: 'classified', asking_price: '12000', start_price: '', reserve: '', buy_now: '', run_days: '', end_hour: '' }, { ...part, sale: 'classified', asking_price: '300' },
  { ...car, sale: 'classified', asking_price: 15000, show_phone: 'false' }, { ...car, sale: 'Classified', asking_price: '15000' }, { ...car, category: '', sale: 'classified', asking_price: '5' },
  { ...boat, sale: 'classified', asking_price: '42000', show_phone: null },
  // Buy Now only, with a quantity (migration 89): parts and accessories only, its price and how many
  { ...part, sale: 'buynow', buy_now: '35', quantity: '12', start_price: '' }, { ...part, sale: 'buynow', buy_now: '', quantity: '2' }, { ...part, sale: 'buynow', buy_now: '0' },
  { ...part, sale: 'buynow', buy_now: '6000000' }, { ...part, sale: 'buynow', buy_now: '35', quantity: '0' }, { ...part, sale: 'buynow', buy_now: '35', quantity: '1001' },
  { ...part, sale: 'buynow', buy_now: '35', quantity: '2.5' }, { ...part, sale: 'buynow', buy_now: '35', quantity: '' }, { ...part, sale: 'buynow', buy_now: '$35', quantity: '1,000' },
  { ...car, sale: 'buynow', buy_now: '9000', quantity: '3' }, { ...part, sale: 'buynow', buy_now: '35', quantity: '4', run_days: '31' }, { ...part, sale: 'auction', quantity: '5' },
  { ...part, sale: 'buynow', buy_now: '35', quantity: 7 }, { ...part, sale: 'buynow', buy_now: '35', quantity: '3', end_hour: '' },
  // taking offers (migration 150): the seller's choice, however it's sold
  { ...car, takes_offers: true }, { ...car, takes_offers: 'yes' }, { ...car, takes_offers: null }, { ...car, takes_offers: 0 }, { ...car, sale: 'classified', asking_price: '9000', takes_offers: true },
  { ...part, sale: 'buynow', buy_now: '35', quantity: '4', takes_offers: true }];
const steps = LIST_STEPS.map(([k]) => k);
// what a seller writes (migration 112): the reference site's word rules for everyone, and a business's buyers' rights, checked on the
// details step by whether a business is selling (the form doesn't say: the member's membership does)
const wordForms = [car, { ...car, subtitle: 'x'.repeat(50) }, { ...car, subtitle: 'abcd '.repeat(12) }, { ...car, title: 'Toyota Camry Ascent-Sport-Hybrid-Edition' },
  { ...car, title: '2018 Toyota Camry Ascent Sport', subtitle: 'Hybrid, logbooks <new tyres>' }, { ...car, description: 'One owner, full service history. Sold as is, where is.' },
  { ...car, description: 'Great car. No refunds for change of mind, though.' }, { ...car, subtitle: 'No warranty, no refunds' }, { ...car, title: 'Toyota Camry sold as is' },
  { ...car, description: 'Change of mind: no refunds or exchanges. Everything else as the law says.' }, { ...car, description: 'NO REFUNDS!!! NO RETURNS!!!' },
  { ...part, description: 'Straight, a few scratches. Sold as-is, no returns.' }, { ...part, description: 'Straight, a few scratches. No returns if you simply change your mind.' }];
// a road vehicle's number plate or VIN (migration 157): needed while background checks are on, and always checked when given
const identityForms = [registered, { ...registered, rego_plate: '' }, { ...registered, rego_plate: '  ' }, { ...registered, rego_plate: 'ABCDEFGHIJ' }, { ...registered, rego_plate: '-- --' }, { ...registered, rego_plate: 'abc 12d', rego_state: 'NSW' },
  { ...registered, rego_state: 'ZZ' }, { ...registered, vin: 'JM0KE1072A0123456' }, { ...registered, vin: 'JM0KE1O72A0123456' }, { ...car, registration: 'unregistered', rego_plate: 'ABC123' },
  { ...car, registration: 'unregistered', vin: ' jm0 ke1072a-0123456 ' }, { ...car, registration: 'unregistered', vin: 'AB1' }, { ...car, registration: 'unregistered', vin: 'HQ81837' }, { ...car, registration: 'unregistered', vin: 'B'.repeat(21) },
  { ...car, category: 'caravans', kind: 'caravan', registration: 'unregistered' }, { ...car, category: 'trailers', kind: 'box', registration: 'registered', rego_plate: '' }, boat, part];
const sameVehicles = [['cars', 'Mazda', '2015', 'MAZDA', 2015], ['cars', 'Mazda', '2015', 'MAZDA', 2013], ['cars', 'Mazda', '2015', 'MAZDA', 2012], ['cars', 'Mazda', '2015', 'HOLDEN', 2015], ['cars', 'Mazda', '', 'Mazda', 1999],
  ['cars', '', '2015', 'MAZDA', 2015], ['cars', 'Mazda', '2015', '', null], ['cars', 'Mercedes-Benz', '2018', 'MERC', 2018], ['cars', 'Mercedes-Benz', '2018', 'MERCEDES BENZ', '2019'], ['cars', 'VW', '2010', 'VOLKSWAGEN', 2010],
  ['trucks', 'UD', '2004', 'NISSAN DIESEL', 2004], ['motorbikes', 'Harley-Davidson', '2012', 'HARLEY DAVIDSON', 2012], ['cars', 'HSV', '2008', 'HOLDEN', 2008], ['caravans', 'Jayco', '2011', 'HMDE', 1988], ['cars', 'Kia', '2020', 'KI', 2020],
  ['cars', 'Land Rover', '2016', 'ROVER', 2016], ['trailers', 'Homemade', '', 'HMDE', null], ['cars', 'GWM', 'abc', 'GREAT WALL', 'n/a'], ['cars', 'Alfa Romeo', '2001', 'ALFA', 2001], ['cars', 'BMW', '2001', 'MG', 2001]];
const recordSays = [{ year: 2009, make: 'HOLDEN', model: 'COMMODORE' }, { year: 2015, make: 'MAZDA', model: 'CX-5' }, { year: null, make: 'ISUZU', model: 'NPR 45-155' }, { year: '2018', make: 'BMW', model: 'X5' }, { make: 'TOYOTA' }, { year: 2018 },
  { year: 0, make: 'Audi', model: '  A4   AVANT ' }, { year: 1968, make: 'FORD', model: 'FALCON GT HO' }, {}, { year: 'n/a', make: 'LAND ROVER', model: 'DEFENDER' }];
// a business's note on how to pay (migration 115): checked only when "other" is a way to pay, after its own rules
const payForms = [{ ...car, pay_methods: ['other'], pay_note: 'Cash on pick-up, no refunds' }, { ...car, pay_methods: ['bank'], pay_note: 'Cash on pick-up, no refunds' },
  { ...car, pay_methods: ['bank', 'other'], pay_note: 'Cash. No refunds for change of mind.' }, { ...car, pay_methods: ['other'], pay_note: 'Ring 0412 345 678, sold as is' },
  { ...car, pay_methods: ['other'], pay_note: 'no' }, { ...car, pay_methods: ['other'], pay_note: 'Cash or bank cheque, SOLD AS-IS' }, { ...car, pay_methods: [], pay_note: 'No warranty' },
  { ...part, pay_methods: ['cash', 'other'], pay_note: 'Bank cheque on pick-up. No warranty.' }];
// a business's shipping options (migration 116): checked after the shipping's own rules, and only while it ships
const shipForms = [{ ...part, pickup: 'allowed', shipping: [{ label: 'Courier, no returns', cost: 15 }] },
  { ...part, pickup: 'allowed', shipping: [{ label: 'Brisbane metro', cost: 8 }, { label: 'Australia-wide, SOLD AS-IS', cost: 20, to: 'AU' }] },
  { ...part, pickup: 'allowed', shipping: [{ label: 'Courier (no returns for change of mind)', cost: 15 }] },
  { ...part, pickup: 'must', shipping: [{ label: 'Courier, no warranty', cost: 15 }] },
  { ...part, pickup: 'allowed', ship_free: true, shipping: [{ label: 'No refunds', cost: 0 }] },
  { ...part, pickup: 'allowed', shipping: [{ label: 'x', cost: 15 }, { label: 'No warranty', cost: 5 }] },
  { ...part, pickup: 'allowed', shipping: [{ label: 'Courier Australia-wide', cost: 15 }], pay_methods: ['other'], pay_note: 'Cash, no refunds' },
  { ...part, pickup: 'allowed', shipping: [{ label: 'Courier, no refunds', cost: 15 }], pay_methods: ['other'], pay_note: 'Cash, no refunds' }];
const rightsPhrases = ['Sold as is', 'SOLD AS-IS!', 'As is, where is.', 'No refunds', 'no refund on sale items', 'No refunds for change of mind.', 'No refunds or returns for a change of mind',
  'no returns if you change your mind', 'Change of mind: no refunds.', 'No refunds (change of mind)', 'no refunds for change of mind no warranty', 'Sold without warranty',
  'No warranty for change of mind', 'Great ute, runs as is perfect', 'no-refunds', 'Returns accepted within 30 days', '', 'Car is sold as inspected', 'refunds: no', 'NO WARRANTIES',
  'No refunds for change of mind. No returns for change of mind.', 'Söld as is', 'no\u00a0refunds', 'no refunds\nfor change of mind', 'nothing about refunds at all'];
const wordParts = [['2019 Toyota HiLux SR5', 'One owner, logbooks', 'Sold as is.', true], ['2019 Toyota HiLux SR5', 'One owner, logbooks', 'Sold as is.', false],
  ['2019 Toyota HiLux SR5', 'x'.repeat(51), null, false], [null, null, 'No refunds for change of mind.', true], ['Supercalifragilisticexpialidocious ute', null, null, false],
  [null, 'Logbooks <full>', null, false], ['No warranty on this one', null, null, true], [null, null, null, true]];
// editing a live listing (migration 57): which state it's in, what stays, and what a change trips
const EDIT_NOW = Date.parse('2026-12-17T06:00:00Z'), H = 3_600_000;
const at = (h) => new Date(EDIT_NOW + h * H).toISOString();
const liveCar = { status: 'live', category: 'cars', bid_count: 0, ends_at: at(72), live_state: null, published_at: at(-48), starts_at: at(-48), buy_now_price: null };
const liveLots = [liveCar, { ...liveCar, bid_count: 1 }, { ...liveCar, bid_count: '2' }, { ...liveCar, ends_at: at(-0.001) }, { ...liveCar, ends_at: at(0) }, { ...liveCar, ends_at: null },
  { ...liveCar, ends_at: 'not a date' }, { ...liveCar, ends_at: '2026-12-24T08:00:00+00:00' }, { ...liveCar, ends_at: '2026-12-24' }, { ...liveCar, status: 'draft' },
  { ...liveCar, status: 'sold' }, { ...liveCar, live_state: 'waiting' }, { ...liveCar, buy_now_price: 25000 }, { ...liveCar, buy_now_price: '' }, { ...liveCar, buy_now_price: 0 },
  { ...liveCar, published_at: at(-7 * 24) }, { ...liveCar, published_at: at(-7 * 24 + 0.001) }, { ...liveCar, published_at: null, starts_at: at(-8 * 24) },
  { ...liveCar, published_at: '', starts_at: null }, { ...liveCar, published_at: 'soon' }, { ...liveCar, category: 'car-parts', published_at: at(-30 * 24) },
  { ...liveCar, category: 'car-stereos', published_at: at(-30 * 24) }, { ...liveCar, category: null, published_at: at(-30 * 24) }, { ...liveCar, category: 'trucks', published_at: at(-9 * 24) },
  { ...liveCar, published_at: '2026-12-01T00:00:00.123456+00:00' }, { ...liveCar, published_at: '2026-12-10T06:00:00+00:00' }, { ...liveCar, published_at: '2026-12-10T06:00:00.001+00:00' },
  { ...liveCar, method: 'classified' }, { ...liveCar, method: 'classified', buy_now_price: 25000 }, { ...liveCar, method: 'auction', buy_now_price: '' }, { ...liveCar, method: 'Classified' },
  { ...liveCar, method: 'classified', published_at: at(-9 * 24) },
  // Buy Now only (migration 89): open until the first sale, its Buy Now price never locked
  { ...liveCar, category: 'car-parts', method: 'buynow', buy_now_price: 35, quantity_sold: 0 }, { ...liveCar, category: 'car-parts', method: 'buynow', buy_now_price: 35, quantity_sold: 2 },
  { ...liveCar, category: 'car-parts', method: 'buynow', buy_now_price: 35, quantity_sold: '1', bid_count: 0 }, { ...liveCar, category: 'car-parts', method: 'buynow', buy_now_price: null },
  { ...liveCar, method: 'buynow', ends_at: at(-1), quantity_sold: 0 }];
const allLocks = ['category', 'state', 'run_days', 'end_hour', 'buy_now', 'kind', 'make', 'model', 'year'];
const someLocks = ['category', 'state', 'run_days', 'end_hour'];
const edits = [{}, { odometer: '125000', title: '2018 Toyota Camry Ascent, one owner' }, { category: 'trucks' }, { category: 'cars' }, { state: 'QLD' }, { run_days: '10' },
  { run_days: ' 7 ' }, { end_hour: '20' }, { end_hour: '19.2' }, { buy_now: '12000' }, { buy_now: '' }, { buy_now: 'none' }, { kind: 'wagon' }, { make: 'Mazda' }, { make: ' Toyota ' },
  { model: 'Corolla' }, { year: '2019' }, { year: '2018.4' }, { reserve: '20000' }, { description: 'One owner, full service history, new tyres last year. Towbar.' },
  { variant: 'SX' }, { shipping: [{ label: 'Sydney metro', cost: 50 }] }];
const editPairs = [
  ...edits.flatMap((o) => [[car, { ...car, ...o }, allLocks], [car, { ...car, ...o }, someLocks], [{ ...car, buy_now: '15000' }, { ...car, buy_now: '15000', ...o }, someLocks]]),
  [part, { ...part, make: 'Ford', model: 'Ranger' }, someLocks], [part, { ...part, condition: 'new' }, allLocks], [boat, { ...boat, hours: '460', make: 'Stacer' }, allLocks],
  [registered, { ...registered, state: 'VIC' }, someLocks], [car, { ...car, state: 'QLD', category: 'trucks' }, allLocks], [car, { ...car, make: 'Mazda', run_days: '9' }, allLocks],
  // an asking price (migration 64): how it's sold stays
  [{ ...car, sale: 'classified', asking_price: '20000' }, { ...car, sale: 'auction', asking_price: '20000' }, [...someLocks, 'sale']],
  [{ ...car, sale: 'classified', asking_price: '20000' }, { ...car, sale: 'classified', asking_price: '18000', near_offer: true }, [...someLocks, 'sale']],
  [car, { ...car, sale: 'classified', asking_price: '20000' }, [...someLocks, 'sale']], [car, { ...car, sale: 'classified', asking_price: '20000' }, someLocks],
  [{ ...part, sale: 'classified', asking_price: '300' }, { ...part, sale: 'auction' }, [...allLocks, 'sale']],
  // Buy Now only (migration 89): its price and how many change; how it's sold doesn't
  [{ ...part, sale: 'buynow', buy_now: '35', quantity: '5' }, { ...part, sale: 'buynow', buy_now: '30', quantity: '6' }, [...someLocks, 'sale']],
  [{ ...part, sale: 'buynow', buy_now: '35', quantity: '5' }, { ...part, sale: 'auction', buy_now: '35' }, [...someLocks, 'sale']],
  [part, { ...part, sale: 'buynow', buy_now: '450', quantity: '2' }, [...someLocks, 'sale']]];
const shippings = [[{ label: ' Sydney metro ', cost: '$50' }, { label: 'X', cost: 5 }, { label: 'Free pick-up', cost: 0 }, { label: 'Too dear', cost: 20001 }, null, 'x', { label: 'Neg', cost: '-5' }],
  'x', null, [{ label: 'a'.repeat(50), cost: 12.345 }], [{ label: 'Half', cost: 0.005 }, { label: 'Up', cost: 19999.995 }],
  Array.from({ length: 12 }, (_, i) => ({ label: `Zone ${i + 1}`, cost: i * 2.5 })),
  // where each delivers to (migration 94): kept when it's Australia-wide or a state, in capitals; never anything else
  [{ label: 'Courier', cost: 18, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: ' qld ' }, { label: 'Post', cost: 9, to: 'Perth' }, { label: 'Darwin', cost: 30, to: 4 },
    { label: 'Hobart', cost: 25, to: null }]];
const rows = [
  { category: 'cars', kind: 'sedan', title: '2018 Toyota Camry', subtitle: null, take: 'One owner.', condition: null, make: 'Toyota', model: 'Camry', variant: null, year: 2018,
    odometer: 120000, hours: null, transmission: 'Automatic', fuel: 'Petrol', colour: 'White', engine_cc: null, gvm_kg: null, berths: null, length_m: null, lams: null,
    registration: 'registered', rego_plate: 'ABC123', rego_expiry: '2027-05-01', suburb: 'Penrith', state: 'NSW', postcode: '2750', start_price: 8000, buy_now_price: null,
    run_days: null, end_hour: 19, pickup: null, shipping: [{ label: 'Sydney metro', cost: 50 }], ship_arrange: true, pay_methods: ['bank', 'cash'], pay_note: null },
  { category: 'boats', kind: 'tinny', title: 'Quintrex', take: 'Tidy.', length_m: 4.2, lams: false, start_price: 3000.5, buy_now_price: 4500, run_days: 10, end_hour: 0, pickup: 'must',
    shipping: null, ship_arrange: false, pay_methods: [], pay_note: 'Cash only' },
  { category: 'motorbikes', lams: true, engine_cc: 471, rego_expiry: '2027-05-01T00:00:00+00:00', pay_methods: null }, {},
  // free shipping, and the order's cost (migration 90)
  { category: 'car-parts', method: 'buynow', quantity: 12, pickup: 'none', shipping: [], ship_free: true, ship_per: 'order' }, { ship_free: 'yes', ship_per: 'ORDER' },
  { category: 'car-parts', method: 'buynow', quantity: 3, pickup: 'none', shipping: [{ label: 'Courier', cost: 18, to: 'AU' }, { label: 'Brisbane metro', cost: 8, to: 'QLD' }] },
  // an asking price (migration 64)
  { category: 'cars', kind: 'hatch', title: '2015 Mazda 3 Maxx', method: 'classified', asking_price: 12500, near_offer: true, show_phone: true, start_price: 12500, run_days: null, end_hour: null },
  { category: 'cars', method: 'classified', asking_price: null, near_offer: null, show_phone: false, start_price: 1 }, { category: 'trucks', method: 'auction', asking_price: 9000, show_phone: null },
  { category: 'boats', method: 'Classified', asking_price: '42000', near_offer: 'yes' },
  { category: 'cars', method: 'auction', start_price: 500, takes_offers: true }, { category: 'car-parts', method: 'buynow', buy_now_price: 35, takes_offers: 'yes' }, { category: 'cars', takes_offers: false },
  // Buy Now only (migration 89): its price and how many
  { category: 'car-parts', kind: 'electrical', title: 'Bosch alternator 12V 90A', take: 'Tested.', condition: 'used', method: 'buynow', start_price: 35, buy_now_price: 35, quantity: 12, run_days: 7, end_hour: 19 },
  { category: 'car-parts', method: 'buynow', buy_now_price: 35, quantity: null }, { category: 'car-stereos', method: 'buynow', buy_now_price: '120', quantity: '3' }];
const abns = ['51 824 753 556', '51-824-753-556', '51824753557', '01824753556', '5182475355', '', 'abc', 51824753556, ' 51 824 753 556 ', '53 004 085 616'];

// photos: JPEG, PNG and WebP with their metadata, broken ones, and things that aren't photos (bytes as base64)
const bytes = (s) => [...s].map((c) => c.charCodeAt(0) & 255);
const seg = (marker, body) => { const len = body.length + 2; return [0xff, marker, (len >> 8) & 255, len & 255, ...body]; };
const scan = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd3, 0x56, 0x78];
const jpegs = [
  [0xff, 0xd8, ...seg(0xe0, bytes('JFIF\0\x01\x02')), ...seg(0xe1, bytes('Exif\0\0GPS -27.4698 153.0251')), ...seg(0xe2, bytes('ICC_PROFILE\0colours')),
    ...seg(0xe1, bytes('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Brisbane</x:xmpmeta>')), ...seg(0xed, bytes('Photoshop 3.0\x008BIM Byline')), ...seg(0xee, bytes('Adobe\0d')),
    ...seg(0xfe, bytes('Taken at 1 Sample St')), ...seg(0xdb, [0, 1, 2, 3]), ...seg(0xc0, [8, 0, 1, 0, 1, 1]), ...seg(0xda, [1, 2, 3]), ...scan, 0xff, 0xd9,
    0xff, 0xd8, ...seg(0xe1, bytes('Exif\0\0GPS2')), 0xff, 0xd9],
  [0xff, 0xd8, 0xff, 0xff, ...seg(0xe0, bytes('XXXX')), ...seg(0xda, [1]), 0x01, 0x02, 0xff, 0xd9],
  [0xff, 0xd8, 0xff, 0xe1, 0, 200, 1, 2],
  [0xff, 0xd8, ...seg(0xdb, [1, 2]), ...seg(0xda, [1]), 0x01, 0x02],
  [0xff, 0xd8, 0x00, 0x01],
];
const chunk = (type, data) => [(data.length >>> 24) & 255, (data.length >> 16) & 255, (data.length >> 8) & 255, data.length & 255, ...bytes(type), ...data, 1, 2, 3, 4];
const pngHead = [0x89, ...bytes('PNG\r\n\x1a\n')];
const pngs = [
  [...pngHead, ...chunk('IHDR', [0, 0, 1, 1, 0, 0, 1, 1, 8, 2, 0, 0, 0]), ...chunk('tEXt', bytes('Location\0Paddington')), ...chunk('eXIf', bytes('MM\0*GPS')), ...chunk('tIME', [7, 234, 12, 13, 1, 2, 3]),
    ...chunk('iTXt', bytes('Author\0\0\0\0\0Sam')), ...chunk('prVW', [9, 9]), ...chunk('pHYs', Array(9).fill(2)), ...chunk('IDAT', [5, 6, 7]), ...chunk('IEND', []), 9, 9],
  [...pngHead, ...chunk('IHDR', [0, 0, 1, 1, 0, 0, 1, 1, 8, 2, 0, 0, 0]), ...chunk('IDAT', [5])],
  [...pngHead, ...chunk('IHDR', [0, 0, 1, 1, 0, 0, 1, 1, 8, 2, 0, 0, 0]).slice(0, 10)],
];
const le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const wchunk = (type, data) => [...bytes(type), ...le(data.length), ...data, ...(data.length % 2 ? [0] : [])];
const webp = (...chunks) => { const body = [...bytes('WEBP'), ...chunks.flat()]; return [...bytes('RIFF'), ...le(body.length), ...body]; };
const webps = [
  webp(wchunk('VP8X', [0x0c | 0x10, 0, 0, 0, 9, 0, 0, 9, 0, 0]), wchunk('VP8 ', [1, 2, 3, 4, 5]), wchunk('EXIF', bytes('Paddington')), wchunk('XMP ', bytes('<x>Seller</x>'))),
  webp(wchunk('EXIF', bytes('GPS'))),
  webp(wchunk('VP8X', []), wchunk('VP8L', [7])),
  [...bytes('RIFF'), ...le(40), ...bytes('WEBP'), ...bytes('VP8 '), ...le(100), 1, 2],
];
const notImages = [[0, 0, 0, 24, ...bytes('ftypheic'), 0, 0, 0, 0], bytes('%PDF-1.7'), [], [0xff, 0xd8]];
const b64 = (a) => Buffer.from(Uint8Array.from(a)).toString('base64');
const images = [...jpegs, ...pngs, ...webps, ...notImages];

// stores: every check, with JavaScript's own edges (toLowerCase()'s Kelvin sign and dotted I, toUpperCase()'s long s,
// what \S and $ count), store_save()'s refusals, the price and setup from odd settings
const store = { slug: 'tia-trades', name: 'Tia Trades' };
const promoPath = (n = 1, ext = 'jpg') => `0d4f5c3e-1b2a-4c6d-8e9f-a1b2c3d4e5f6/promo-${String(n).padStart(8, '0')}-1b2a-4c6d-8e9f-a1b2c3d4e5f6.${ext}`;
const promoCases = [[], '', 'Sale', { path: promoPath(), alt: 'Sale' }, [null], ['Sale'], [[]], [7],
  [{ path: promoPath(), alt: 'Utes on sale this month', cat: 'cars' }], [{ path: promoPath(1, 'png'), alt: 'Bull bars', q: 'bull bar' }], [{ path: promoPath(1, 'webp'), alt: 'Open Saturdays' }],
  [{ path: promoPath(1, 'gif'), alt: 'Sale' }], [{ path: promoPath(1, 'JPG'), alt: 'Sale' }], [{ path: 'promo-1.jpg', alt: 'Sale' }], [{ path: '/promo-' + '0'.repeat(36) + '.jpg', alt: 'Sale' }],
  [{ path: 'x/logo-' + '0'.repeat(36) + '.jpg', alt: 'Sale' }], [{ path: 'x/promo-' + '0'.repeat(36) + '.jpg', alt: 'Sale' }], [{ path: 'x/promo-' + '0'.repeat(36) + '.jpg\n', alt: 'Sale' }],
  [{ path: 'a/b/promo-' + '0'.repeat(36) + '.jpg', alt: 'Sale' }], [{ path: 7, alt: 'Sale' }], [{ alt: 'Sale' }],
  [{ path: promoPath(), alt: 'S' }], [{ path: promoPath(), alt: '  S  ' }], [{ path: promoPath(), alt: 'a'.repeat(100) }], [{ path: promoPath(), alt: 'a'.repeat(101) }], [{ path: promoPath(), alt: 12 }],
  [{ path: promoPath(), alt: ch(0xa0) + 'Sale' + ch(0xfeff) }], [{ path: promoPath(), alt: 'Call 0412 345 678' }], [{ path: promoPath(), alt: 'Visit tia.com.au' }], [{ path: promoPath(), alt: 'tia.community days' }],
  [{ path: promoPath(), alt: 'Sale', cat: 'cars', q: 'ute' }], [{ path: promoPath(), alt: 'Sale', cat: 'utes' }], [{ path: promoPath(), alt: 'Sale', cat: 'Cars' }], [{ path: promoPath(), alt: 'Sale', cat: 'wrecked-cars' }],
  [{ path: promoPath(), alt: 'Sale', cat: '' , q: '' }], [{ path: promoPath(), alt: 'Sale', cat: 5 }], [{ path: promoPath(), alt: 'Sale', cat: null, q: null }], [{ path: promoPath(), alt: 'Sale', q: 'u' }],
  [{ path: promoPath(), alt: 'Sale', q: '  u  ' }], [{ path: promoPath(), alt: 'Sale', q: '   ' }], [{ path: promoPath(), alt: 'Sale', q: 'q'.repeat(40) }], [{ path: promoPath(), alt: 'Sale', q: 'q'.repeat(41) }],
  [{ path: promoPath(), alt: 'Sale', q: 'www.example' }], [{ path: promoPath(), alt: 'Sale', q: ['ute'] }],
  [{ path: promoPath(1), alt: 'One' }, { path: promoPath(1), alt: 'Two' }], [{ path: promoPath(1), alt: 'One' }, { path: promoPath(1, 'png'), alt: 'Two' }],
  Array.from({ length: 5 }, (_, i) => ({ path: promoPath(i + 1), alt: `Banner ${i + 1}` })), Array.from({ length: 6 }, (_, i) => ({ path: promoPath(i + 1), alt: `Banner ${i + 1}` }))];
const promoSizes = [[1200, 300], [960, 320], [960, 192], [959, 300], [960, 321], [960, 191], [1500, 500], [1500, 300], [1501, 300], [4000, 1000], [0, 0], [3000, 600], [3000, 1001]];
const stores = [{}, { slug: 'ab' }, store, { slug: '  Tia-Trades  ', name: '  Tia Trades  ' }, { ...store, slug: 'tyrebiter-cars' }, { ...store, slug: 'my-help-desk' },
  { ...store, slug: ch(0x212a) + 'elvin-cars' }, { ...store, slug: ch(0x130) + 'stanbul-cars' }, { ...store, slug: 12345 }, { ...store, slug: 'a'.repeat(41) },
  { ...store, name: 'T' }, { ...store, name: 'n'.repeat(61) }, { ...store, name: 0 }, { ...store, tagline: 't'.repeat(91) }, { ...store, tagline: 'Call 0412 345 678' },
  { ...store, tagline: 'see www.tia.example' }, { ...store, tagline: 'Best utes in Penrith' }, { ...store, about: 'a'.repeat(2001) }, { ...store, about: 'a'.repeat(2000) },
  { ...store, colour: '#ABCDEF' }, { ...store, colour: '#abcdeg' }, { ...store, colour: 'red' }, { ...store, colour: '#abcdef\n' }, { ...store, colour: 0 }, { ...store, colour: true },
  { ...store, phone: '0412 345 678' }, { ...store, phone: '(07) 3123 4567' }, { ...store, phone: '+61 412 345 678' }, { ...store, phone: '0412-345-678' }, { ...store, phone: '1234567' },
  { ...store, website: 'https://tia.com.au' }, { ...store, website: 'http://tia.com.au' }, { ...store, website: 'https://a b' }, { ...store, website: 'https://ab' + ch(0xa0) + 'cd' },
  { ...store, website: 'https://ab' + ch(0x85) + 'cd' }, { ...store, website: 'https://ab' + ch(0xfeff) + 'cd' }, { ...store, state: 'qld' }, { ...store, state: 'Queensland' },
  { ...store, state: 'n' + ch(0x17f) + 'w' }, { ...store, state: 'w' + ch(0x131) + 'a' }, { ...store, dealer_licence: '1234567' }, { ...store, dealer_licence: '1234567', dealer_licence_state: 'QLD' },
  { ...store, dealer_licence_state: 'QLD' }, { ...store, dealer_licence: '   ', dealer_licence_state: '' }, { ...store, dealer_licence: 0, dealer_licence_state: false },
  // the store's own pages (migration 65)
  { ...store, pages: [] }, { ...store, pages: '' }, { ...store, pages: 'Opening hours' }, { ...store, pages: { title: 'Delivery', body: 'Yes' } },
  { ...store, pages: [{ title: 'Opening hours', body: 'Monday to Friday 8 am to 5 pm' }, { title: 'Payment and pick-up', body: 'Bank transfer' }] },
  { ...store, pages: Array.from({ length: 6 }, (_, i) => ({ title: `Page ${i}`, body: 'Yes' })) }, { ...store, pages: Array.from({ length: 5 }, (_, i) => ({ title: `Page ${i}`, body: 'Yes' })) },
  { ...store, pages: [{ title: 'H', body: 'Open' }] }, { ...store, pages: [{ title: '  H  ', body: 'Open' }] }, { ...store, pages: [{ title: 't'.repeat(40), body: 'Open' }] },
  { ...store, pages: [{ title: 't'.repeat(41), body: 'Open' }] }, { ...store, pages: [{ title: 'Delivery', body: ' \n\t ' }] }, { ...store, pages: [{ title: 'Delivery', body: 'b'.repeat(3000) }] },
  { ...store, pages: [{ title: 'Delivery', body: 'b'.repeat(3001) }] }, { ...store, pages: [{ title: 'Delivery', body: 'x' }, { title: ' DELIVERY ', body: 'y' }] },
  { ...store, pages: [{ title: 12, body: 'x' }] }, { ...store, pages: [{ title: 'Delivery', body: 7 }] }, { ...store, pages: [null] }, { ...store, pages: ['Opening hours'] },
  { ...store, pages: [[]] }, { ...store, pages: [{ title: ch(0x130) + 'stanbul', body: 'x' }, { title: 'i' + ch(0x307) + 'stanbul', body: 'y' }] },
  { ...store, pages: [{ title: ch(0xa0) + 'Hours' + ch(0xfeff), body: ch(0x2003) + 'x' }] },
  // its banners (migration 66): a picture from its own upload, what it says, and a category or a search (or neither)
  ...promoCases.map((promos) => ({ ...store, promos })),
  // what it says never takes away its buyers' rights (migration 114): the tagline, About your business, each page, a
  // banner's words, after each one's own rules; "no refunds for change of mind" is fine
  { ...store, tagline: 'Utes, sold as is' }, { ...store, tagline: 'Call 0412 345 678. No refunds' }, { ...store, tagline: 't'.repeat(91) + ' no refunds' },
  { ...store, tagline: 'No refunds for change of mind' }, { ...store, about: 'Family owned. All cars sold AS-IS, where is.' },
  { ...store, about: 'No refunds for change of mind.' }, { ...store, about: 'No refunds for change of mind. No warranty.' }, { ...store, about: 'a'.repeat(2001) + ' no refunds' },
  { ...store, tagline: 'Sold as is', about: 'No refunds' }, { ...store, about: 'Runs as is perfect' },
  { ...store, pages: [{ title: 'Returns', body: 'No refunds.' }] }, { ...store, pages: [{ title: 'Hours', body: 'Mon to Fri' }, { title: '  No warranty ', body: 'Sorry.' }] },
  { ...store, pages: [{ title: 'Returns', body: 'No refunds for change of mind. Your consumer guarantees always apply.' }] },
  { ...store, pages: [{ title: 'R', body: 'No refunds' }] }, { ...store, pages: [{ title: 'Returns', body: 'No refunds' }, { title: 'returns', body: 'Yes' }] },
  { ...store, pages: [{ title: 'Returns', body: 'Yes' }, { title: 'RETURNS', body: 'No refunds' }] },
  { ...store, about: 'No refunds', pages: [{ title: 'Returns', body: 'No refunds' }] },
  { ...store, promos: [{ path: promoPath(), alt: 'Sale: everything sold as is' }] }, { ...store, promos: [{ path: promoPath(), alt: 'No refunds, call 0412 345 678' }] },
  { ...store, promos: [{ path: promoPath(), alt: 'No refunds for change of mind' }] }, { ...store, pages: [{ title: 'Returns', body: 'No refunds' }], promos: [{ path: promoPath(), alt: 'Sold as is' }] },
  // where it is (migration 110): the suburb in words, the street address with its suburb and state, the postcode in its state
  ...[{ suburb: 'Unit 5 Yatala', state: 'QLD' }, { suburb: '-Yatala', state: 'QLD' }, { suburb: "o'connor", state: 'ACT' }, { suburb: 'O’Connor', state: 'ACT' },
    { suburb: 'St. Kilda', state: 'VIC' }, { suburb: '  Mount   Gravatt East ', state: 'QLD' }, { suburb: 'Y', state: 'QLD' }, { suburb: 'Y'.repeat(60), state: 'QLD' },
    { suburb: 'Y'.repeat(61), state: 'QLD' }, { suburb: 'Yatala' + ch(0xa0) + 'East', state: 'QLD' }, { suburb: 'Ÿatala', state: 'QLD' }, { suburb: 7, state: 'QLD' },
    { street: '12 Example Street' }, { street: '12 Example Street', suburb: 'Yatala' }, { street: '12 Example Street', state: 'QLD' },
    { street: '12 Example Street', suburb: 'Yatala', state: 'QLD' }, { street: '1', suburb: 'Yatala', state: 'QLD' }, { street: '  1 2  ', suburb: 'Yatala', state: 'QLD' },
    { street: 'x'.repeat(100), suburb: 'Yatala', state: 'QLD' }, { street: 'x'.repeat(101), suburb: 'Yatala', state: 'QLD' },
    { street: 'Call 0412 345 678', suburb: 'Yatala', state: 'QLD' }, { street: 'www.dirtroad.example', suburb: 'Yatala', state: 'QLD' },
    { street: 'sales@dirtroad.example', suburb: 'Yatala', state: 'QLD' }, { street: '12 Example St <b>', suburb: 'Yatala', state: 'QLD' },
    { street: "Unit 4/12 O'Brien's Road, Corner Smith & Co Lane #2", suburb: 'Yatala', state: 'QLD' }, { street: '-12 Example Street', suburb: 'Yatala', state: 'QLD' },
    { street: '12 Exampl' + ch(0xe9) + ' Street', suburb: 'Yatala', state: 'QLD' }, { street: '12' + ch(0x2003) + 'Example' + ch(0x0a) + 'Street', suburb: 'Yatala', state: 'QLD' },
    { street: 12, suburb: 'Yatala', state: 'QLD' }, { street: '', suburb: '', state: '' },
    { postcode: '42071', state: 'QLD' }, { postcode: '42O7', state: 'QLD' }, { postcode: '4207' }, { postcode: '4207', state: 'QLD' }, { postcode: ' 42 07 ', state: 'qld' },
    { postcode: '2000', state: 'QLD' }, { postcode: '0800', state: 'ACT' }, { postcode: '0800', state: 'NT' }, { postcode: '2620', state: 'ACT' }, { postcode: '2620', state: 'NSW' },
    { postcode: '2600', state: 'NSW' }, { postcode: '9726', state: 'QLD' }, { postcode: '8001', state: 'VIC' }, { postcode: '7250', state: 'TAS' }, { postcode: '6000', state: 'WA' },
    { postcode: '5000', state: 'SA' }, { postcode: '0200', state: 'ACT' }, { postcode: 4207, state: 'QLD' }, { postcode: '4207', state: 'XX' }, { postcode: '', state: '' },
    { postcode: '4' + ch(0x0663) + '07', state: 'QLD' }, { postcode: '4207' + ch(0xa0), state: 'QLD' },
    // the border postcodes Australia Post shares across a state line
    { postcode: '3644', state: 'NSW' }, { postcode: '3644', state: 'VIC' }, { postcode: '3644', state: 'QLD' }, { postcode: '2619', state: 'ACT' }, { postcode: '2618', state: 'NSW' },
    { postcode: '4825', state: 'NT' }, { postcode: '0872', state: 'WA' }, { postcode: '0872', state: 'TAS' }, { postcode: '6743', state: 'nt' },
  ].map((f) => ({ ...store, ...f }))];
const storeMessages = ['not_signed_in', 'account_suspended', 'slug_taken:that web address is taken', 'slug_fixed:the web address can\'t change once the store has gone live',
  'store_suspended', 'bad_name:the store\'s name is 2 to 60 characters', 'not_business:a store is for a business: add its name and ABN to your account first',
  'not_verified:verify your ID first', 'reserved_slug:that web address is kept for Tyrebiter', ' slug_taken : spaced ', 'code:', 'code: padded reason  ', 'a:b:c', 'weird', '', null,
  'too_many_pages:a store has up to 5 pages', 'page_twice:two of your pages have the same title', 'bad_pages:your store\'s pages didn\'t come through, so try again'];
const storeSettings = [null, {}, { store_price: 71.5, store_setup: 359.7 }, { store_price: '80' }, { store_price: 0 }, { store_price: -5 }, { store_price: 'abc' }, { store_price: [99] },
  { store_setup: 0 }, { store_setup: '' }, { store_setup: null }, { store_setup: '0' }, { store_setup: 'abc' }, { store_setup: false }, { store_setup: [] }, { store_setup: true },
  { store_setup: -1 }, { store_setup: ' 12.5 ' }, 'selling'];

// pictures: which kind and how big, from the first bytes (as base64)
const be = (n, w) => Array.from({ length: w }, (_, i) => Math.floor(n / 256 ** (w - 1 - i)) % 256);
const lew = (n, w) => Array.from({ length: w }, (_, i) => Math.floor(n / 256 ** i) % 256);
const pngOf = (w, h) => [...pngHead, 0, 0, 0, 13, ...bytes('IHDR'), ...be(w, 4), ...be(h, 4), 8, 6, 0, 0, 0];
const gifOf = (v, w, h) => [...bytes(v), ...lew(w, 2), ...lew(h, 2), 0, 0, 0];
const riff = (body) => [...bytes('RIFF'), ...le(body.length + 4), ...bytes('WEBP'), ...body];
const vp8x = (w, h) => riff([...bytes('VP8X'), ...le(10), 0x10, 0, 0, 0, ...lew(w - 1, 3), ...lew(h - 1, 3)]);
const vp8 = (w, h, sig = [0x9d, 0x01, 0x2a]) => riff([...bytes('VP8 '), ...le(14), 0x30, 0x01, 0x00, ...sig, ...lew(w, 2), ...lew(h, 2), 0, 0]);
const vp8l = (w, h, sig = 0x2f) => { const v = (w - 1) | ((h - 1) << 14); return riff([...bytes('VP8L'), ...le(5), sig, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 15]); };
const sof = (m, w, h) => seg(m, [8, ...be(h, 2), ...be(w, 2), 3]);
const pictures = [pngOf(1200, 400), pngOf(4294967295, 1), pngOf(120, 120).slice(0, 23), gifOf('GIF89a', 960, 480), gifOf('GIF87a', 1, 65535), gifOf('GIF90a', 9, 9),
  vp8x(1920, 1080), vp8x(16777216, 1), vp8(1000, 500), vp8(1000, 500, [0x9d, 0x01, 0x2b]), vp8(65535, 65535), vp8l(1200, 400), vp8l(16384, 16384), vp8l(5, 5, 0x2e),
  riff([...bytes('ALPH'), ...le(4), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]), riff([1]),
  [0xff, 0xd8, ...seg(0xe0, bytes('JFIF\0\x01\x02')), ...sof(0xc0, 960, 480), ...seg(0xda, [1]), 0xff, 0xd9],
  [0xff, 0xd8, ...seg(0xc4, [1, 2, 3]), ...seg(0xcc, [1, 2]), ...seg(0xc8, [1]), ...sof(0xc2, 1200, 600)],
  [0xff, 0xd8, 0xff, 0xff, 0xff, 0xd0, ...sof(0xcf, 300, 200)],
  [0xff, 0xd8, ...seg(0xda, [1]), ...sof(0xc0, 960, 480)],
  [0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 8, 1],
  [0xff, 0xd8, ...seg(0xe1, bytes('Exif')), 0x00, 0xc0],
  [0xff, 0xd8, 0xff, 0xd9], [0xff, 0xd8, 0xff], [], bytes('%PDF-1.7 not a picture'), ...jpegs, ...pngs, ...webps];

// a date of birth as new Date(s) reads it, on a server keeping UTC (Vercel's and Cloud Run's clock)
const dobs = ['1990-05-12', '1990-02-30', '1990-13-01', '1990-00-10', '1990-05-32', '1990', '1990-05', '+001990-05-12', '0000-01-01',
  '2010-05-12T10:00', '2010-05-12T10:00:00Z', '2010-05-12T10:00:00.1234+10:00', '2010-05-12T24:00', '2010-05-12T24:01', '2010-05-12T23:60',
  '1990-5-12', '12/05/1990', '1990/05/12', '12 May 1990', '  1990-05-12 ', '19900512', 'abc', ''];
const tzWas = process.env.TZ;
process.env.TZ = 'UTC';
const dobCases = dobs.map((input) => ({ fn: 'dateMs', input, expect: String(new Date(input).getTime()) }));
if (tzWas === undefined) delete process.env.TZ; else process.env.TZ = tzWas;

// visits: where from (the URL constructor's own idea of a host), what device and page, and robots
const urls = ['https://www.google.com.au/', 'https://www.google.com/search?q=hilux', 'http://m.facebook.com/x', 'https://l.facebook.com/l.php?u=x', 'https://t.co/abc',
  'android-app://com.google.android.gm/', 'android-app://com.Google.Android.GM', 'https://WWW.Example.COM:8080/x', 'https://bücher.example/', 'https://xn--bcher-kva.example/',
  'mailto:rory@example.com', 'file:///etc/passwd', 'https://user:pass@host.example.com/', '//host.example.com/', 'not a url', '', 'https:example.com', 'https:\\\\example.com\\x',
  'https://192.168.0.1/', 'https://0x7f.1/', 'https://127.1/', 'https://[::1]:3000/', 'https://foo.123/', 'https://exa mple.com/', 'https://example.com:99999/', 'https://example.com:/x',
  'HTTPS://Tyrebiter.com.au/auctions', ' https://tyrebiter.com.au/ ', 'https://tyre\tbiter.com.au/', 'https://forum.4x4.com.au/thread/1', 'https://%65xample.com/',
  'https://ex%2Fample.com/', 'https://example.com./', 'ftp://files.example.com/x', 'ws://live.example.com/', 'blob:https://tyrebiter.com.au/abc', 'data:text/html,hi',
  'android-app://com.google.android.gm:5/', 'web+app://Thing.example/x', 'https://www.www.example.com/', 'file://host.example/x', 'file://C:/x', 'file://c|/x',
  'file://localhost/x', 'file://LOCALHOST/x', 'file:/x', 'file:x', 'file:\\\\server\\share', 'file:\\\\\\\\server', 'file://a@b/x', 'file://h:1/x', 'FILE://Host.Example/'];
const own = 'tyrebiter.com.au';
const sourcesIn = [...urls.map((referrer) => ({ referrer, ownHost: own })), { utmSource: 'Newsletter', utmMedium: 'email', utmCampaign: 'Week 41', referrer: 'https://www.google.com/', ownHost: own },
  { utmSource: 'facebook', utmCampaign: 'Utes <b>Sale</b>', ownHost: own }, { utmSource: 'fb', ownHost: own }, { utmSource: 'ig', ownHost: own }, { utmSource: 'sms', ownHost: own },
  { utmSource: 'email', ownHost: own }, { utmSource: 'Big Rig Dave!', utmMedium: 'Video', ownHost: own }, { utmSource: ch(0x212a) + 'ELVIN', ownHost: own }, { utmSource: ch(0x130) + 'NSTA', ownHost: own },
  { utmSource: 'x'.repeat(50), utmCampaign: 'y'.repeat(90), ownHost: own }, { utmSource: 12345, utmMedium: true, ownHost: own }, { app: true, utmMedium: 'Push' }, { app: true },
  { ownHost: own }, { referrer: 'https://www.tyrebiter.com.au/', ownHost: own }, { referrer: 'https://news.tyrebiter.com.au/', ownHost: own }, { referrer: 'https://tyrebiter.com.au.evil.example/', ownHost: own },
  { referrer: 'https://outlook.live.com/mail/', ownHost: own }, { referrer: 'https://search.brave.com/', ownHost: own }, { referrer: 'https://www.yandex.ru/', ownHost: own },
  { referrer: 'https://youtu.be/x', ownHost: own }, { referrer: 'https://lnkd.in/x', ownHost: own }, { referrer: 'https://www.reddit.com/r/x', ownHost: own }, { referrer: 'https://example.com/' }];
const agents = ['', 'short', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; SM-X710) Safari/537.36', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0) Edg/131.0', 'Mozilla/5.0 SamsungBrowser/25.0 Mobile', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'Mozilla/5.0 (Macintosh) AppleWebKit/605 Version/18 Safari/605.1.15', 'Mozilla/5.0 (iPhone) CriOS/131.0 Mobile', 'Googlebot/2.1 (+http://www.google.com/bot.html)',
  'facebookexternalhit/1.1', 'curl/8.5.0 something', 'Tyrebiter/12 CFNetwork/1568 Darwin/24.0', 'okhttp/4.12.0 (Android)', 'Expo/2.31 something', 'Super%20Trucker/1.0 CFNetwork',
  'SuperTrucker Android', 'Mozilla/5.0 (Linux; Android 14) HeadlessChrome/131', 'Mozilla/5.0 (compatible; Kindle Silk/1.0)', 'Mozilla/5.0 PlayBook tablet thing', 'Opera Mini/8 something',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8)\u2028Mobile Safari', 'Mozilla/5.0 (Linux; Android 14; Pixel 8)\nMobile Safari', 'Mozilla/5.0 BOT checker ' + ch(0x212a) + 'IT'];
const trafficPaths = ['/', '', '/lot/123', '/lot/123/bids', '/lot/1234567890123', '/lot/abc', '/auctions?make=toyota', '/for-sale#top', '/makes/toyota/hilux', '/constructor', '/__proto__',
  '/u/abc.def', '/handover/abcdef', '/sell/agreement/12', '/account/invoices/55/pdf', '/invoice/7', '/offers/9', '/reset/token', '/auth/callback', 'lot/5', '/a b<c>d"e', '/x/7f9c1a2e-1111-2222-3333-444455556666/y',
  '/x/abcdefghijklmnopqrstuvwxyz', '/' + 'a/'.repeat(120), '/caf' + ch(0xe9), null, 123, true];
const ips = ['203.0.113.5', '2001:db8:1:2:3:4:5:6', '::1', 'unknown', ''];
const regions = [['AU', 'QLD'], ['au', 'au-nsw'], ['AU', 'XX'], ['AU', null], ['NZ', 'AUK'], [null, 'QLD'], ['', 'QLD'], ['AU', 'act']];
const queries = ['  hilux   under 30k  ', '', null, 'x'.repeat(130), 'tab\tand' + ch(0xa0) + 'nbsp', 42, '  '];

// error reports, cleaned and grouped exactly as Site health groups them
const texts = ['failed for rory@example.com.au', 'sms to +61 412 345 678 failed', 'to 0412345678', 'card 4242 4242 4242 4242 declined',
  'GET https://tyrebiter.com.au/api/x?token=abc&email=a@b.co failed', 'Authorization: Bearer abc.def.ghi', 'bearer [already] hidden', 'BEARER xyz123',
  'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl here', 'key=madeUp51HabcdefGHIJ password: hunter2', 'code: 123456 expired', 'Code="abc" API_KEY : "x y"',
  'row 7f9c1a2e-1111-2222-3333-444455556666 missing', 'link /handover/a8f7d6s5a4f3d2s1a0f9d8s7 used', 'duplicate key value violates unique constraint "profiles_pkey"',
  "Cannot read properties of undefined (reading 'title') at lot 12345", 'x'.repeat(5000), 'at https://tyrebiter.com.au/_next/static/chunks/a.js:1:2', '  padded  ',
  'numbers 12-34-56 and 1234-5678 and +1 2', 'secret' + ch(0x17f) + '=x', 'to' + ch(0x212a) + 'en=abc', 'ID 0x1F3A at 3.14 and "' + 'q'.repeat(40) + '" done', null, 42];
const stacks = ['Error: boom\n    at f (https://tyrebiter.com.au/_next/static/chunks/main.js?v=1:1:2)\n    at g (rory@example.com)\n\n' + Array.from({ length: 30 }, (_, i) => `    at h${i} (x.js:${i}:1)`).join('\n'), '', null];
const routes = ['/lot/123/bids', '/handover/7f9c1a2e-1111-2222-3333-444455556666', '/u/abcdefghijklmnopqrstuvwxyz', '/auctions?make=toyota', '/x#y', '', null, '/' + 'a'.repeat(250), '?only'];
const noises = [[{ name: 'TypeError', message: 'Failed to fetch' }, 'web'], [{ name: 'TypeError', message: 'Load failed' }, 'web'], [{ message: 'NetworkError when attempting to fetch resource.' }, 'web'],
  [{ name: 'AbortError', message: 'The user aborted a request.' }, 'app'], [{ name: 'Error', message: 'x', stack: 'at chrome-extension://abc/content.js:1:1' }, 'web'],
  [{ name: 'ChunkLoadError', message: 'Loading chunk 123 failed.' }, 'web'], [{ message: 'Script error.' }, 'web'], [{ message: 'Script error.', stack: 'x' }, 'web'],
  [{ name: 'Error', message: 'NEXT_REDIRECT' }, 'server'], [{ name: 'TypeError', message: 'Failed to fetch' }, 'server'], [{ name: 'Error', message: 'ResizeObserver loop limit exceeded' }, 'web'],
  [{ name: 'TypeError', message: "Cannot read properties of undefined (reading 'title')" }, 'web'], [{ message: 'chun' + ch(0x212a) + ' failed' }, 'web'], [{}, 'web']];

// web addresses, read and written as new URL() does (WebUrl.cs)
const href = (x, base) => { try { return (base === undefined ? new URL(x) : new URL(x, base)).href; } catch { return null; } };
const addresses = [...urls, 'https://a.example/p a?b c#d e', 'data:text/plain,a b?x', 'mailto:a b#c', "https://Ex.com:443/a/../b/./%2e/c?q=1 2'#f`g",
  'https://-lead.example/', 'https://a..b/', 'https://1.2.3.4../', 'https://[::ffff:1.2.3.4]/', 'https://[0:0::1]/', 'https://exa%2Dmple.com/', 'data:a ?x', 'mailto:a #c',
  'data:a  ', 'https://ex.com:0443/', 'http://ex.com:80', 'https://ex.com:65536/', 'https://xn--abc/', 'https://xn--bcher-kva.example/', 'https://XN--BCHER-KVA.example/',
  'https://xn--a.example/', 'https://bücher.example/', 'https://ex.com/^x', 'https://ex.com/{a}|b', 'https://u:p@ex.com/', 'https://u@:p@ex.com/', 'https://@ex.com/',
  'https:////ex.com', 'file:///C|/x', 'file:///c:/a/../../b', 'file://localhost/x', 'non-spec://ex.com/a b', 'non-spec:/a/../../b', 'non-spec:', 'web+x://h:12/p?q#f',
  'non-spec://[::1]:80/', 'non-spec://h%41st/x', 'non-spec://a b/', 'non-spec://Host.Example', 'https://ex.com/%zz', 'https://ex.com?a=1&b', 'https://ex.com/a\\b',
  'https://ex.com/' + ch(0xe9) + '?' + ch(0xe9) + '#' + ch(0xe9), 'https://ex.com/' + ch(0xd83d, 0xde97), 'https://ex.com/' + ch(0xd83d), 'HTTPS://EX.COM', 'https://0x7f.1/',
  'https://[1::]/', 'https://[1:0:0:1::]/', 'https://[::1.2.3.4]/', 'https://[1:2:3:4:5:6:7::]/', 'https://[1:2:3:4:5:6:7:8:9]/', 'https://[::1.2.3]/', 'https://[fe80::1%25eth0]/',
  'https://[0001::]/', 'https://[::ffff:256.1.1.1]/', 'https://[1::2::3]/', 'https://[]/', 'https://[::]/', 'https://[0:0:0:0:0:0:0:1]/', 'https://[1:0:0:2:0:0:0:3]/',
  'https://4294967295/', 'https://4294967296/', 'https://0.0.0.0x100/', 'https://1.2.3.09/', 'https://08/', 'https://0x/', 'https://foo.0x/', 'https://foo.09/',
  'https://ex.com/a/%2E%2e/b', 'https://ex.com/a/.%2E', 'https://ex.com/a/..', 'https://ex.com/a/.', 'https://ex.com#a b`<>', "http://ex.com/?q='x'", "ws://ex.com/?q='x'",
  "non-spec://ex.com/?q='x'", 'https://ex.com/' + ch(0) + 'x', 'https://ex.com/' + ch(0x7f), 'https://ex.' + ch(0x7f) + 'com/', 'https://ex%00.com/', 'https://ex%.com/',
  'https://' + ch(0xff21) + 'B.example/', 'https://faß.example/', 'https://xn--fa-hia.example/', 'https://' + ch(0x200d) + '.example/', 'javascript:alert(1)',
  'https://ex.com:8080', 'https://ex.com:8080:9/', 'https://u%zz@ex.com', 'https://user name:pa ss@ex.com/', 'https://:@ex.com/', 'https://a@b@c/', 'https:/ex.com',
  'https:\\\\ex.com\\x', 'blob:https://ex.com/uuid', 'about:blank', 'https://ex.com/' + 'a/'.repeat(5) + '..', 'file:/c:/x/..', 'file://C:/x', 'file:c:\\x', 'FILE:///x',
  'file://host.example/' + ch(0xe9), 'https://%E2%98%83.example/', 'https://☃.example/', 'https://ex.com/?' + ch(0xd800) + '#' + ch(0xdfff)];
const relatives = [['/sell', 'https://tyrebiter.com.au'], ['/a b?c d#e f', 'https://tyrebiter.com.au'], ['/' + ch(0xe9), 'https://tyrebiter.com.au'], ['/x/../y', 'https://tyrebiter.com.au/'],
  ['/', 'https://tyrebiter.com.au'], ['/?q', 'https://tyrebiter.com.au:8443']];

// banner and partner links (/go/ad/[id], /go/[slug])
const adLinks = ['https://advertiser.example/offer', 'https://advertiser.example/offer?x=1&y=two+words&z=%20q', 'https://advertiser.example/?utm_source=them',
  'https://advertiser.example/p?a=1&a=2#frag', 'https://advertiser.example/p?=x&&y', 'https://advertiser.example/p?x', 'https://ADVERTISER.example:443/a/../b',
  'https://advertiser.example/' + ch(0xe9) + '?q=' + ch(0xe9), 'https://advertiser.example/p?utm_campaign=old&x=1', 'https://advertiser.example/p?q=a%26b%3Dc',
  'https://advertiser.example/p?q=1+1%2B1', 'https://advertiser.example/p?q=*-._~!\'()', '/sell', '/sell?x=1#top', '/' + ch(0xe9), '//evil.example/x', '/\\evil.example',
  'http://advertiser.example/', 'https://advertiser.example/ x', 'https://advertiser.example/<x>', 'https://advertiser.example/"x"', 'https://advertiser.example/\\x',
  'javascript:alert(1)', 'https://', 'https://[::1/', 'https://exa mple.com/', 'https://u@:p@ex.com/', '', '/', 'https://advertiser.example/' + 'x'.repeat(480)];
const adSpots = ['home', 'search', 'lot', 'native', 'toString', null, '', 'nowhere'];
const templates = ['https://lender.example/apply?amount={amount}&term={term}&make={make}&model={model}&year={year}&postcode={postcode}&lot={lot}&ref={ref}',
  'https://lender.example/{make}/{model}?x={unknown}&y={constructor}&z={toString}', 'https://insurer.example/quote#{ref}', 'not a url {ref}', 'https://lender.example/{amount}{amount}'];
const goQueries = ['amount=25000.4&term=60&make=Toyota%20Hilux!&model=SR5+(Dual)&year=2019&postcode=4000ab12&lot=12&src=lot',
  'amount=-5&term=121&year=2101&lot=1e9&make=' + encodeURIComponent('Ölaf <b>') + '&src=nowhere', 'amount=5e6&term=120&lot=1000000001&postcode=+12+34+',
  'amount=0x10&term=+12+&year=2019.5&make=' + 'a'.repeat(50), 'amount=&term=&make=&src=', '', 'amount=1&amount=2&make=%zz&model=a%2Bb', 'lot=12.5&amount=Infinity&term=NaN'];
const clicks = [[null, []], ['', []], ['Mozilla/5.0 Chrome', []], ['Mozilla/5.0 Chrome', [null, 'prefetch', null]], ['Mozilla/5.0 Chrome', ['', '', 'Prerender']],
  ['Mozilla/5.0 Chrome', ['prefetch;anonymous-client-ip', null, null]], ['WhatsApp/2.23', []], ['Mozilla/5.0 (compatible; Googlebot/2.1)', []],
  ['python-requests/2.31', []], ['Mozilla/5.0 HeadlessChrome/120', []], ['Mozilla/5.0 Chrome', ['nope', 'fetch', 'x']], ['ROBOT ' + ch(0x212a), []]];

// a creator's link (/c/[code]): the code as typed, and the page it lands on (only a page of ours), tagged for Insights
const creatorCodes = ['bigrigdave', '@BigRigDave', '  big-rig-dave ', 'ab', 'abc', '-bad', 'bad-', 'a_b', 'x'.repeat(24), 'x'.repeat(25), 'İnci', 'trucks4u', '@@double', '', 'ΣΑΣ'];
const creatorTos = [null, '', '/', '/lot/1234', '/auctions?cat=cars', '/auctions?utm_source=x&a=1', '/lot/1#bid', '//evil.example', 'https://evil.example', '/x?a=1?b=2',
  '/sell?utm_medium=y&utm_medium=z&utm_campaign=q', '/a b?c=d e', '/x?%zz=1&é=ü', '/\\evil', ' /help ', '/x?a=1&a=2&utm_medium=m'];

// the repayment estimate on a listing (the listing's answer, /api/lots/[id]): the lowest advertised rate for the amount
const lenderA = { kind: 'finance', active: true, rate_from: 7.99, comparison_rate: 9.12, comparison_basis: 'a $30,000 secured loan over 5 years', min_amount: 5000, max_amount: 100000 };
const lenderB = { kind: 'finance', active: true, rate_from: 6.49, comparison_rate: 7.5, comparison_basis: 'a $30,000 loan over 5 years', min_amount: null, max_amount: null };
const lenderNoBasis = { ...lenderB, rate_from: 5.99, comparison_basis: '' };
const lenderOff = { ...lenderB, active: false, rate_from: 3.99 };
const lenderNoComparison = { ...lenderB, rate_from: 4.5, comparison_rate: null };
const insurer = { kind: 'insurance', active: true, rate_from: 1, comparison_rate: 1, comparison_basis: 'x' };
const lenderBig = { ...lenderA, rate_from: 6.2, min_amount: 50000, max_amount: null };
const partnerSets = [[], [lenderA], [lenderA, lenderB], [lenderA, lenderNoBasis], [lenderA, lenderOff, lenderNoComparison, insurer], [lenderA, lenderBig], [lenderB, { ...lenderB, comparison_rate: 6.9 }]];
const financeSettings = [null, {}, { show_on_listings: false }, { show_on_listings: true, min_price: 10000 }, { deposit_pct: 20, term_months: 84 }, { min_price: 0, term_months: 12 }];
const estimatePrices = [0, 2999, 3000, 25000, 45000.5, 150000, 2000000];
const estimateCases = partnerSets.flatMap((partners, i) => financeSettings.flatMap((settings, j) => estimatePrices.map((price, k) => {
  const buyNow = (i + j + k) % 2 === 0;
  const est = listingEstimate(price, partners, settings ?? undefined);
  return { fn: 'listingEstimate', input: { price, partners, settings, buyNow }, expect: est ? { weekly: Math.round(est.weekly), amount: est.amount, months: est.months, rate: est.rate,
    comparison_rate: est.comparison, basis: est.basis, buyNow } : null };
})));

// what a member agrees to before an enquiry goes to a partner (/api/leads)
const partnersFor = ['finance', 'insurance', 'inspection', 'transport', 'warranty'].flatMap((kind) => [
  { name: 'Lendco', licence: null, commission_note: null, kind },
  { name: 'Lendco Pty Ltd', licence: 'ACL 123456', commission_note: 'We may receive a referral fee of $150  ', kind },
  { name: 'Cover Co', licence: '', commission_note: 'Fee disclosed.', kind },
  { name: 'Cover Co', licence: 'AFSL 1', commission_note: '   ', kind },
  { name: 'Ünïcode & Co', licence: 'AR 9', commission_note: 'Ends with an emoji ' + ch(0xd83d, 0xde97) + '\n\t', kind },
]);

// queued messages as they're sent (src/lib/outboxWords.ts; OutboxWords.cs): a made-up business and signer
const business = { siteUrl: 'https://tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Queen St, Brisbane QLD 4000', phone: '1300 000 000' };
const placeholderBusiness = { siteUrl: 'https://test.example:8443', legalName: '[Company name Pty Ltd]', abn: '[ABN]', address: '[Business address]', phone: '[1300 XXX XXX]' };
const signer = (payload) => 'SIG.' + payload.replace(/[^a-z0-9]/gi, '');
const bodies = ['', 'One line.', 'Two\nlines.', 'Two\n\nparagraphs.', 'Three\n\n\nnewlines.', 'See https://tyrebiter.com.au/lot/12 and https://tyrebiter.com.au/u/a.b?c=1 now.',
  'Not ours: https://evil.example/tyrebiter.com.au/x', 'Escapes <b>&amp;</b> "quoted" \'single\'', 'Edge https://tyrebiter.com.au/<x> https://tyrebiter.com.au/\tx https://tyrebiter.com.au',
  'Unicode ' + ch(0xe9) + ' ' + ch(0xd83d, 0xde97) + ' · dots', 'Trailing newline\n', '\nLeading newline', 'https://tyrebiter.com.auX/a', 'https://test.example:8443/a?b'];
// Listings you might like by email (src/lib/suggestEmails.ts; Words/SuggestEmails.cs, migration 135): listings as
// suggest_email_pick() hands them over (an auction with and without bids, an asking price on sale and near offer, Buy Now
// only with a quantity, odd values), and the cards made from them
const suggestLots = [
  { id: 201, title: '  2017 Ford Ranger XLT 3.2  ', suburb: 'Toowoomba', state: 'QLD', method: 'auction', current_bid: 0, start_price: 30000, bid_count: 0,
    buy_now_price: 42000, ends_at: '2027-01-02T09:00:00+00:00', photo: 'https://tyrebiter.com.au/media/lot-photos/201/a.jpg' },
  { id: 202, title: '2015 Hyundai i30 Active', suburb: 'Perth', state: 'WA', method: 'auction', current_bid: 9100, start_price: 5000, bid_count: 3,
    buy_now_price: null, ends_at: '2027-01-05T11:30:00+00:00', photo: 'http://insecure.example/p.jpg' },
  { id: 203, title: 'Jayco Starcraft caravan', suburb: 'Ballarat', state: 'VIC', method: 'classified', current_bid: null, start_price: 31000, asking_price: 29500,
    near_offer: true, was_price: 31000, ends_at: '2027-03-01T00:00:00+00:00', photo: '/lot-photos/203/x.jpg' },
  { id: 204, title: 'NGK spark plug BKR6E', suburb: '', state: null, method: 'buynow', current_bid: null, start_price: 9, buy_now_price: 9.5, quantity: 12,
    ends_at: '2027-02-01T00:00:00+00:00', photo: null },
  { id: 205, title: 'Quintrex tinny', suburb: 'Darwin', state: 'NT', method: 'classified', asking_price: null, start_price: 4000, near_offer: false, was_price: 3000,
    photo: 'https://cdn.example/has "quote".jpg' },
  { id: 206, title: 'Kenworth T909', suburb: 'Mackay', state: 'qld', method: 'buynow', buy_now_price: 185000, quantity: 1, photo: 'https://x.example/k.jpg' },
  { id: 208, title: '2027 Isuzu FRR 110-240 tipper', suburb: 'Yatala', state: 'QLD', method: 'classified', asking_price: null, start_price: 0, near_offer: false, was_price: null, photo: null },
  { id: 207, title: 'Odd one', suburb: 7, state: 'SA', method: null, current_bid: '5', start_price: 100, bid_count: '2', buy_now_price: 0, ends_at: '' },
];
// a business's first place (migration 148): marked sponsored with its store, and odd values that aren't
const sponsoredLots = [{ ...suggestLots[5], sponsored: true, store: 41 }, ...suggestLots.slice(0, 3), { ...suggestLots[3], sponsored: 'true', store: 9 }, { ...suggestLots[4], sponsored: 1 }];
const suggestSets = [suggestLots, suggestLots.slice(0, 1), suggestLots.slice(2, 5), [], sponsoredLots, sponsoredLots.slice(0, 1), [suggestLots[6], { ...suggestLots[1], sponsored: true }]];
// emails about a dealer (migration 148): discover_pick()'s answer, by a watch, by looks, with and without a listing, a tagline and
// a place, and odd values
const discoverPicks = [
  { why: 'watch', store: { name: 'Bree Motors', slug: 'bree-148', suburb: 'Toowoomba', state: 'QLD', tagline: 'Family owned since 1988' }, lot: { id: 201, title: '2017 Ford Ranger XLT 3.2' },
    sender: 'Sent by Tyrebiter for Bree Motors Pty Ltd, ABN 51 824 753 556.', lots: suggestLots.slice(1, 4) },
  { why: 'views', store: { name: '  Westside Trucks  ', suburb: 'Wacol', state: null, tagline: '' }, lot: { id: 206, title: ' Kenworth T909 ' }, sender: '', lots: [suggestLots[5]] },
  { why: 'watch', store: { name: 'Stella Parts', suburb: '', state: '' }, lot: null, sender: 'Sent by Tyrebiter for Stella Parts.', lots: [] },
  { why: 'other', store: { name: 'Café Cars & Co.', suburb: 'Hobart', state: 'TAS', tagline: '<b>"Best"</b> in town' }, lot: { title: '' }, sender: null, lots: 'not a list' },
  { store: null, lot: { title: 'No store' } },
  {},
];
const cardSets = [
  suggestEmailCards(suggestLots),
  // what the sender must leave out: another site's page, a page with a quote, no title, a photo that isn't https, too many
  [{ href: '//evil.example/x', title: 'No' }, { href: '/lot/1"><script>', title: 'No' }, { href: '/lot/2', title: '   ' }, { href: '/lot/3', title: 'Yes', img: 'javascript:x' },
    { href: '/lot/4', title: '  Trim me  ', line: '  a line  ', img: 'https://ok.example/i.png' }, 'not a card', null, ['/lot/5'], { href: 7, title: 'No' },
    { href: '/lot/6', title: 'T'.repeat(250), line: 'L'.repeat(350) }],
  Array.from({ length: 15 }, (_, i) => ({ href: `/lot/${300 + i}`, title: `Listing ${i}`, line: i % 2 ? 'Brisbane, QLD' : '' })),
  // a card's mark (migration 148): a word or two in letters, up to 30, else left off
  suggestEmailCards(sponsoredLots),
  [{ href: '/lot/1', title: 'A', tag: '  Sponsored  ' }, { href: '/lot/2', title: 'B', tag: 'Two words' }, { href: '/lot/3', title: 'C', tag: 'Sponsored!' },
    { href: '/lot/4', title: 'D', tag: 'A'.repeat(31) }, { href: '/lot/5', title: 'E', tag: 7 }, { href: '/lot/6', title: 'F', tag: '' },
    { href: '/lot/7', title: 'G', tag: '<script>' }, { href: '/lot/8', title: 'H', tag: 'Two  spaces' }, { href: '/lot/9', title: 'I', tag: 'Caf\u00e9' }],
  // a card's photo at twice the size it's shown (photoSizes.ts): only our media route's listing photos and stores' pictures
  [{ href: '/lot/1', title: 'A', img: 'https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg' }, { href: '/lot/2', title: 'B', img: 'https://tyrebiter.com.au/media/store-images/3/logo.png' },
    { href: '/lot/3', title: 'C', img: 'https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg' }, { href: '/lot/4', title: 'D', img: 'https://tyrebiter.com.au/media/ad-banners/x.jpg' },
    { href: '/lot/5', title: 'E', img: 'https://photos.example/storage/lot-photos/12/f4a0.jpg' }],
];
const htmlCases = bodies.flatMap((body, i) => [
  { b: business, title: i % 2 ? 'You won the <Hilux> & "more"' : 'Plain title', body, link: i % 3 ? 'https://tyrebiter.com.au/lot/1?a=1&b="2"' : undefined, label: i % 4 ? undefined : 'View <it>', footer: i % 5 ? undefined : '<a href="x">Manage</a>' },
  { b: placeholderBusiness, title: 'Placeholders', body, link: 'https://test.example:8443/x', label: 'Open', footer: undefined },
]);
// what scam_warning() says (migration 186)
const scamWarning = (signs) => [SCAM_WORDS.head, ...scamLines(signs)].join(' ');
const outboxRows = [['ending', 'u1', '/lot/12'], ['outbid', 'u2', null], ['won', 'u3', '/account/invoices/9'], ['account', 'u4', '/account'], ['question', null, '/lot/5'],
  ['marketing', 'u5', ''], ['price_drop', 'u6', '/lot/7?x=1'], ['lead', null, null], ['favourites', 'u7', '/members/abc']].map(([kind, user, link], i) => ({
  id: i + 1, user_id: user, channel: 'email', to_addr: 'member' + i + '@example.com', kind, title: 'Title ' + i + (i % 2 ? ' <&>' : ''), body: bodies[i % bodies.length], link, meta: null,
})).concat(
  // a seller's reply goes to the member who emailed them (migration 64): a good address, padded, odd and bad ones
  [' tom@x.au ', 'Tom.O\'Neil+cars@mail.example.com.au', 'not an email', 'a@b', 'x@y.z', 'Tom <tom@x.au>', 42, null].map((reply_to, i) => ({
    id: 100 + i, user_id: i % 2 ? 'u9' : null, channel: 'email', to_addr: 'seller@example.com', kind: i % 3 ? 'seller' : 'question', title: 'Message about your 2015 Mazda 3',
    body: bodies[0], link: '/lot/10599', meta: reply_to === null ? {} : { reply_to },
  })),
  // one that reads like a scam (migration 186): its warning in a box, and where to tell us about it, which only a good number gives
  [[1, 0], ['12', 1], [9007199254740993, 2], [-3, 3], [4.5, 4], [undefined, 5], [88231, 6]].map(([warning, i]) => ({
    id: 150 + i, user_id: 'u' + i, channel: 'email', to_addr: 'seller@example.com', kind: i % 2 ? 'question' : 'seller', title: 'Message about your 2015 Mazda <BT-50>',
    body: 'Con (conlooks) sent you a message about your 2015 Mazda BT-50 (listing 10599):\n\nUpgrade your PayID & I\'ll pay <today>\n\n' + scamWarning(i % 2 ? ['payid'] : ['payid', 'code', 'elsewhere'])
      + (i === 6 ? '\n\nCareful: this reads like a known scam, they say\n\n' : '\n\n') + 'Reply to this email to answer.',
    link: '/lot/10599', meta: warning === undefined ? { reply_to: 'con@x.au' } : { reply_to: 'con@x.au', warning },
  })), [
  // after a sale (migration 64): only the email carries the other side's details (sale_contact_meta()), a reply goes to them
  ['Your buyer, to sort out the payment and the pick-up:\nTom Tester (Tester Haulage)\nMobile: 0477 000 013\nEmail: tom@x.au\nReply to this email and it goes straight to them.', 'tom@x.au', 'seller'],
  ['The seller, to sort out the payment and the pick-up:\nTess <Seller> & "Co"\nMobile: 0411 222 333', null, 'won'],
  ['   ', 'tess@x.au', 'won'], ['x'.repeat(1200), null, 'seller'], [7, null, 'won'],
].map(([email_extra, reply_to, kind], i) => ({
  id: 200 + i, user_id: 'u' + i, channel: 'email', to_addr: 'trader@example.com', kind, title: 'Sold: your 2015 Mazda 3 for $12,500', body: bodies[i % bodies.length],
  link: kind === 'won' ? '/account/invoices/9' : '/sell/dashboard', meta: { email_extra, ...(reply_to ? { reply_to } : {}) },
})), [
  // a business's automatic reply (migration 79): under its name, replying to it, with the opt-out link and "See the listing"
  ['Stella Motors', 'sales@stella.example'], ['  Café Cars & Co. (Qld)  ', null], ['<x@evil.example> "Tyrebiter Support"\r\nBcc: a@b.c', 'x@y.au'], ['', 'a@b.au'],
  ['Z'.repeat(80), null], [42, null], [null, null],
].map(([from_name, reply_to], i) => ({
  id: 300 + i, user_id: i === 3 ? null : 'u' + i, channel: 'email', to_addr: 'buyer@example.com', kind: i === 6 ? 'seller' : 'dealer_reply',
  title: 'Thanks for your enquiry about the 2019 Toyota HiLux SR5', body: bodies[(i + 3) % bodies.length], link: '/lot/10599',
  meta: { ...(from_name === null ? {} : { from_name }), ...(reply_to ? { reply_to } : {}) },
})), [
  // a business's offer to the members watching its listing (migration 84): from us, with the opt-out link and "See the listing"
  ['u1', 'Stella Motors is offering it to you for $23,000, $2,000 off its asking price of $25,000, until the end of Wednesday 23 December (Brisbane time).\n\nStella Motors · Eagle Farm QLD'],
  [null, 'Stella Motors is offering you something extra with it, at its asking price of $25,000: "Free rego transfer". It\'s on until the end of Monday 21 December (Brisbane time).'],
].map(([user_id, body], i) => ({
  id: 400 + i, user_id, channel: 'email', to_addr: 'watcher@example.com', kind: 'watch_offer', title: "An offer on the 2019 Toyota HiLux SR5 you're watching", body, link: '/lot/10835', meta: {},
})), [
  // a seller's Fixed Price Offer (migration 131): from us, with the opt-out link and "See the listing"
  ['u7', 'Fern131 is offering you the Holden VN bonnet for $180, until Mon 28th Dec, 3:42pm Brisbane time. The first member to accept it buys it. Accept or decline it on the listing. You pay the seller directly, with no buyer fees. You got it because you bid on this listing or watched it. Sent by Tyrebiter for the seller, Fern131.'],
  [null, 'Stella Parts is offering you the NGK spark plug BKR6E for $35 each (3 to sell), until Thu 31st Dec, 9:05am Perth time. Each member who accepts chooses how many, while there are some left.'],
].map(([user_id, body], i) => ({
  id: 500 + i, user_id, channel: 'email', to_addr: 'bidder@example.com', kind: 'fixed_offer', title: 'A Fixed Price Offer on the Holden VN bonnet', body, link: '/lot/10836', meta: {},
})), [
  // somebody else's words (migration 185): the last line says so, unless we send them for a business, which the email says already
  ['chat', '/dealer/chat?c=7', {}], ['chat', '/account/chats/7', { email_extra: 'Sent by Tyrebiter for Stella Motors Pty Ltd, ABN 51 824 753 556.' }], ['question', '/lot/10599#questions', {}],
  ['seller', '/lot/10599', { reply_to: 'tom@x.au' }], ['seller', '/sell/dashboard', { reply_to: 'tom@x.au' }], ['dealer_reply', '/lot/10599', { reply_to: 'sales@x.au', from_name: 'Stella Motors' }],
].map(([kind, link, meta], i) => ({
  id: 700 + i, user_id: 'u' + i, channel: 'email', to_addr: 'member@example.com', kind, title: 'About the 2015 Mazda 3', body: 'Tom wrote: "Is it still for sale?"', link, meta,
})), [
  // Listings you might like by email (migration 135): its cards after the first paragraph, "See more you might like", and
  // the opt-out link; cards that aren't a list, and an email with none
  ['u8', suggestEmailCards(suggestLots), suggestEmailBody()], [null, suggestEmailCards(suggestLots.slice(0, 3)), 'Just one paragraph'],
  ['u9', 'not a list', suggestEmailBody()], ['u8', [], suggestEmailBody()], ['u7', [{ href: '/lot/1', title: 'One' }], 'Before\n\n\nAfter'],
].map(([user_id, cards, body], i) => ({
  id: 600 + i, user_id, channel: 'email', to_addr: 'buyer@example.com', kind: 'suggestions', title: 'Listings you might like: 2017 Ford Ranger XLT 3.2 and 5 more', body, link: '/',
  meta: { cards },
})), [
  // live chat (migration 137): a business's answer to a buyer who's away, who it's sent for only in the email, and the
  // team told a buyer's waiting; "Open the chat" and the opt-out link
  ['u8', '/account/chats/9', "Westside Trucks replied about the 2019 Mazda CX-5", 'Sam at Westside Trucks: "Want to come and see it Saturday?"',
    { email_extra: "Sent by Tyrebiter for Westside Trucks Pty Ltd, ABN 51 824 753 556." }],
  ['u7', '/dealer/chat?c=9', 'Waiting in live chat: 2019 Mazda CX-5', 'Cal wrote: "Saturday works"', {}],
].map(([user_id, link, title, body, meta], i) => ({
  id: 700 + i, user_id, channel: 'email', to_addr: 'chat@example.com', kind: 'chat', title, body, link, meta,
})), [
  // emails about a dealer (migration 148): the business's other listings after the first paragraph, "See all their listings" to its
  // store page, the opt-out link; and the weekly email with a business's first place, marked Sponsored
  ['u8', 'discover', discoverEmailTitle(discoverPicks[0]), discoverEmailBody(discoverPicks[0]), '/stores/bree-148', discoverEmailCards(discoverPicks[0])],
  [null, 'discover', discoverEmailTitle(discoverPicks[2]), discoverEmailBody(discoverPicks[2]), '/stores/stella-parts', []],
  ['u7', 'suggestions', suggestEmailTitle(sponsoredLots), suggestEmailBody(sponsoredLots), '/', suggestEmailCards(sponsoredLots)],
].map(([user_id, kind, title, body, link, cards], i) => ({
  id: 800 + i, user_id, channel: 'email', to_addr: 'buyer@example.com', kind, title, body, link, meta: { cards },
})));

// the paperwork (src/lib/paper.ts; Paper.cs and Invoices.cs): measuring, the characters kept, dates and dollars, wrapping,
// and the marketplace's tax invoices from sample rows, page by page
const paperTexts = ['', 'Tyrebiter', 'AVAVA To Ty', 'Tax invoice', '$1,234.50', 'Listing upgrade to Premium + Feature', 'L' + ch(0xa0) + 'T', ch(0xe9) + 'clair ' + ch(0x2013) + ' ' + ch(0x2014) + ' ' + ch(0xb7),
  'quote" \\ (paren)', 'W.A. F,Y. "Yo"', ch(0xff) + ch(0xa0) + ch(0xad) + 'x'];
const paperUnsafe = [...paperTexts, ch(0x2018) + 'single' + ch(0x2019) + ' ' + ch(0x201c) + 'double' + ch(0x201d), 'emoji ' + ch(0xd83d, 0xde97) + ' gone', 'tab\tand\nnewline', ch(0x20ac) + '5 ' + ch(0x2026),
  ch(0x9f) + ch(0x7f) + ch(0x1f) + 'ok', null, undefined, 12.5];
const paperDays = ['2026-12-13T14:30:00.123456+00:00', '2026-12-13T13:59:59Z', '2027-01-01T00:00:00+10:00', '2026-06-30T14:00:00Z', null, ''];
const amounts = [0, 4.1, 49, 71.5, 359.7, 431.2 - 359.7, 1234.5, 1234567.891, 0.125, 2.675, 1.005, -5, null, '12.30', 'x', 1e21];
const columns = [[['Tyrebiter Trading Pty Ltd', 'Tia Trades', 'ABN 12 345 678 901', 'tia@example.com'], 240], [['', null, '  ', 'one'], 240],
  [['A listing title long enough that it has to wrap onto a second line, and maybe a third one too', 'x'], 245],
  [['averyveryveryveryveryveryveryveryveryveryverylongwordthatcannotfitonone line', 'second'], 100], [[' spaced  out ' + ch(0xa0) + ' words '], 30]];
const wraps = [['Supplied by Tyrebiter Pty Ltd (ABN 12 345 678 901), trading as Tyrebiter: listing the item.', 495, 8], ['', 100, 9], ['  lead and trail  ', 60, 9],
  ['averyveryveryveryveryverylongword then short', 50, 9], ['a b c d e f g h i j k l m n o p', 20, 10]];
const paperOf = (p) => ({ y: p.y, pages: p.pages });
const wrapOf = ([t, w, size]) => { const p = new Paper(); p.wrap(t, 50, w, size); return paperOf(p); };
const shop = { legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Queen St, Brisbane QLD 4000', phone: '1300 000 000', supportEmail: 'help@tyrebiter.com.au' };
const shopDev = { legalName: '[Company name Pty Ltd]', abn: '[ABN]', address: '[Business address]', phone: '[1300 XXX XXX]', supportEmail: 'help@tyrebiter.com.au' };
const people = [{ first_name: 'Tia', last_name: 'Trades', email: 'tia@example.com', company_name: null, abn: null },
  { first_name: 'Sam', last_name: 'Seller', email: 'sam.seller.with.a.long.address@example.com.au', company_name: 'Seller & Sons Earthmoving and Haulage Pty Ltd', abn: '51 824 753 556' },
  { first_name: '', last_name: '', email: null, company_name: null, abn: null }, null];
const fees = [
  { id: 12, lot_id: 345, amount: 0, gst: 0, plan: { package: 'basic', extras: [] }, status: 'paid', paid_at: '2026-12-13T14:30:00.123456+00:00', refunded_at: null, lots: { title: 'Steel bull bar', suburb: 'Cleveland', state: 'QLD' } },
  { id: 123456, lot_id: 9, amount: 12.95, gst: 1.18, plan: { package: 'standard', extras: ['highlight', 'subtitle'] }, status: 'paid', paid_at: '2026-12-31T14:30:00Z', lots: { title: 'Quintrex 420 Hornet tinny ' + ch(0x2013) + ' ' + ch(0x201c) + 'Hornet' + ch(0x201d) + ' ' + ch(0xd83d, 0xde97), suburb: null, state: 'NSW' } },
  { id: 7, lot_id: 10, amount: 49, gst: 4.45, plan: null, status: 'refunded', paid_at: '2026-12-08T01:00:00Z', refunded_at: '2026-12-09T23:30:00Z', lots: { title: '2018 Toyota HiLux SR5 double cab with a canopy, a long range tank, a bull bar and a winch, one owner', suburb: 'Mount Isa', state: 'QLD' } },
  { id: 8, lot_id: 11, amount: '3.24', gst: '0.29', plan: { package: 'premium', extras: ['feature', 'highlight', 'subtitle', 'bogus'] }, status: 'paid', paid_at: '2026-12-10T05:00:00Z', lots: null },
  // a higher price band (migration 57): the same package, the reserve raised
  { id: 31, lot_id: 345, amount: 20, gst: 1.82, plan: { package: 'basic', extras: [], band: 1, raised: true }, status: 'paid', paid_at: '2026-12-17T03:00:00Z', lots: { title: '2012 Toyota Corolla Ascent', suburb: 'Penrith', state: 'NSW' } },
  { id: 32, lot_id: 345, amount: 30, gst: 2.73, plan: { package: 'standard', extras: ['highlight'], band: 2, raised: 'true' }, status: 'paid', paid_at: '2026-12-17T04:00:00Z', lots: null },
];
const pays = [
  { id: 1, amount: 431.2, gst: 39.2, setup: 359.7, status: 'paid', paid_at: '2026-12-11T02:00:00Z', period_start: '2026-12-11T02:00:00Z', period_end: '2027-01-11T02:00:00Z', stores: { name: 'Seller & Sons', slug: 'seller-and-sons', abn: '51 824 753 556' } },
  { id: 23, amount: '71.50', gst: '6.50', setup: '0', status: 'refunded', paid_at: '2027-01-11T02:00:00Z', period_start: null, period_end: '2027-02-11T02:00:00Z', stores: { name: 'A store name that runs on long enough to need two lines here', slug: null, abn: null } },
  { id: 4567, amount: 71.5, gst: 6.5, setup: null, status: 'paid', paid_at: '2027-02-11T02:00:00Z', stores: null },
  // dealer packages (migration 75): a month, the rest of a month after a dearer change, a refund, and the store on its own
  { id: 77, amount: 3256, gst: 296, setup: null, status: 'paid', paid_at: '2026-12-20T02:00:00Z', period_start: '2026-12-20T02:00:00Z', period_end: '2027-01-20T02:00:00Z',
    stores: { name: 'Dee Motors', slug: 'dee-motors', abn: '51 824 753 556' }, plan: 'premium', listing_limit: 20, part: false },
  { id: 78, amount: '1200.55', gst: '109.14', setup: '0', status: 'paid', paid_at: '2027-01-02T02:00:00Z', period_start: '2027-01-02T02:00:00Z', period_end: '2027-01-20T02:00:00Z',
    stores: { name: 'Dee Motors', slug: 'dee-motors', abn: null }, plan: 'ultimate', listing_limit: '30', part: true },
  { id: 79, amount: 473, gst: 43, setup: null, status: 'refunded', paid_at: '2027-01-20T02:00:00Z', stores: null, plan: 'lite', listing_limit: 10, part: false },
  { id: 80, amount: 71.5, gst: 6.5, setup: null, status: 'paid', paid_at: '2027-02-20T02:00:00Z', stores: null, plan: 'store', listing_limit: null, part: false },
  { id: 81, amount: 95.7, gst: 8.7, setup: null, status: 'paid', paid_at: '2027-02-20T02:00:00Z', stores: null, plan: 'gold', listing_limit: 1, part: true },
];

// the weekly newsletter (src/lib/newsletterWords.ts; NewsletterWords.cs, the marketplace's): the week it belongs to, when
// a listing closes on its own clock, and the email from sample listings
const weeks = ['2026-12-14T00:30:00Z', '2026-12-13T13:59:59Z', '2026-12-13T14:00:00Z', '2026-12-20T13:59:00Z', '2027-01-03T14:00:00Z', '2026-12-31T20:00:00Z', '2028-02-27T14:00:00Z'];
const closings = ['2026-12-18T09:00:00Z', '2026-12-18T09:30:00.123+00:00', '2027-04-04T08:30:00Z', '2027-04-03T13:00:00Z', '2026-12-31T14:00:00Z', '2027-10-03T16:00:00Z', '2026-12-18T01:05:00Z'];
const closeStates = ['QLD', 'NSW', 'ACT', 'VIC', 'TAS', 'SA', 'NT', 'WA', 'qld', null, '', 'XX'];
const mailLots = [
  { id: 101, title: '2018 Toyota HiLux SR5', suburb: 'Mount Isa', state: 'QLD', current_bid: 0, start_price: 25000, bid_count: 0, buy_now_price: 38000, ends_at: '2026-12-18T09:00:00Z' },
  { id: 102, title: 'Quintrex 420 Hornet tinny', suburb: null, state: 'WA', current_bid: 3150, start_price: 2000, bid_count: 4, buy_now_price: null, ends_at: '2026-12-19T11:30:00Z' },
  { id: 103, title: 'Steel bull bar ' + ch(0x2013) + ' fits 2019 HiLux', suburb: 'Penrith', state: 'NSW', current_bid: 450.5, start_price: 1, bid_count: 2, buy_now_price: 650, ends_at: '2027-04-04T08:30:00Z' },
  { id: 104, title: 'Kenworth T909', suburb: 'Darwin', state: 'NT', current_bid: 0, start_price: 0, bid_count: 0, buy_now_price: 0, ends_at: null },
  { id: 105, title: 'Jayco Starcraft caravan', suburb: '', state: null, current_bid: 18999.99, start_price: 15000, bid_count: 1, buy_now_price: 1234567, ends_at: '2026-12-31T14:00:00Z' },
];
const mailSites = ['https://tyrebiter.com.au', 'http://localhost:3000'];

// asking prices (migrations 64 and 164): the full price, plus GST, and on application
const mailAsks = [{ id: 41, title: 'Jayco Starcraft', suburb: 'Ballarat', state: 'VIC', method: 'classified', price_type: 'asking', asking_price: 29500, start_price: 29500, near_offer: true, bid_count: 0, ends_at: '2027-03-01T00:00:00+00:00' },
  { id: 42, title: 'Isuzu FRR tipper', suburb: 'Yatala', state: 'QLD', method: 'classified', price_type: 'plus_gst', asking_price: 49500, start_price: 49500, near_offer: false },
  { id: 43, title: 'New Stabicraft 1850', suburb: null, state: 'TAS', method: 'classified', price_type: 'poa', asking_price: null, start_price: 0, near_offer: false }, { id: 44, title: 'Older', method: 'classified', asking_price: null, start_price: 4000 }];
const mails = [[mailAsks, mailLots.slice(0, 1)], [mailLots, []], [[], mailLots.slice(1, 3)], [mailLots.slice(0, 1), mailLots.slice(3)], [[], []]];

// the plain-English search reader (parseQuery() in src/lib/search.ts; Search/Reader.cs): makes, models and their
// nicknames, prices, years (never one that becomes valid with time: the reader allows up to next year), distances,
// hours, engine sizes, berths, lengths, options, places, kinds, lot numbers, and odd typing
const reads = ['', '   ', 'hilux', 'Toyota HiLux', 'hilux under 30k in qld diesel', 'toyota hilux sr5 2018 manual 4x4', 'landcruiser 79 series',
  'land cruiser 79 series 2015-2020 manual', 'toyota landcruiser 70 series', 'prado', 'gu patrol', 'nissan gu', 'np300', 'd22 navara', 'vf commodore',
  'xr6 turbo', 'ford falcon xr8', 'fg falcon ute', 'vw golf gti', 'golf gti', 'gti', 'mazda 3', 'mazda3', 'mazda cx-5', 'cx5', 'cx-5', 'bt-50', 'bt50',
  'f-150', 'f150', 'ford f150', 'toyota 86', '86', 'porsche 911', 'lexus is', 'model 3', 'tesla model y', 'harley fatboy', 'harley davidson fat boy',
  'tenere', 'T' + ch(0xe9) + 'n' + ch(0xe9) + 'r' + ch(0xe9) + ' 700', 't7 yamaha', 'bmw gs', 'mini excavator', 'mini cooper', 'mini', 'case loader', 'case',
  'cat excavator', 'caterpillar 320', 'deere tractor', 'kenworth t909', 'mack', 'isuzu npr', 'fuso canter', 'hino 300', 'ud quon',
  'under 30k', '$30k', '30k', '30000', '30,000', '$5k-$10k', '5k to 10k', '10k - 5k', 'over 50k', 'at least 20000', 'budget 15k', '10k and 20k',
  '1.5m', '$1.2m yacht', 'under 500', 'max $750', 'cheaper than 8k', '>= 40k', '<15k',
  'low kms', 'under 100,000 km', '150000km', '200k km', 'low km hilux', '5000 hrs', 'under 3000 hours excavator', '2000hr', '12.5k kms',
  '250cc', 'under 300cc', 'over 600cc lams', 'lams 300cc', '650 cc', 'max 125cc scooter',
  'sleeps 4', '4 berth caravan', '6 sleeper', 'pop top sleeps 2 under 40k', 'tinny 4.2m', '4.5 m boat', 'under 6m', '20ft caravan', '18 foot boat', '21 feet',
  '2018', '2015-2020', '2020-2015', 'after 2015', 'since 2010', '2018+', '2018 onwards', '2016 or newer', 'before 2000', 'pre 1990', '1965 mustang', '1949',
  '2049', '2010 to 2012', '1990-2049', 'older than 2005', '2026', '2027',
  'diesel auto', 'petrol manual', 'hybrid', 'electric', 'ev', 'lpg', '4x4', '4 x 4', 'awd', '2wd', 'lams', 'learner approved', 'heavy rigid', 'hr licence',
  'unregistered', 'no rego', 'registered', 'inspected', 'write off', 'repairable write off', 'never written off', 'salvage hilux', 'tender', 'live auction',
  'online auction', 'runs and drives', 'no reserve', 'buy now', 'ending today', 'closing soon', 'newest', 'cheapest', 'most bids', 'excellent condition',
  'grade a', 'tidy', 'private seller', 'dealer', 'ex fleet',
  'qld', 'in brisbane', 'gold coast', 'new south wales', 'perth', 'wa', 'sa', 'tasmania', 'nt', 'darwin', 'act', 'canberra', 'vic melbourne',
  'ute', 'dual cab ute', 'single cab', 'van', 'panel van', 'people mover', '7 seater', 'tipper', 'tip truck', 'prime mover', 'curtainsider', 'tilt tray',
  'car carrier', 'car trailer', 'box trailer', 'horse float', 'float', 'bus', 'coach', 'motorbike', 'dirt bike', 'quad', 'side by side', 'caravan',
  'camper trailer', 'motorhome', '5th wheeler', 'boat', 'tinnie', 'jet ski', 'yacht', 'pontoon', 'excavator', 'digger', 'skid steer', 'forklift',
  'brand new hilux', 'new hilux', 'demo ranger', 'ex demo suv', 'ex-demo mazda', 'demonstrator', 'used corolla', 'second hand tinny', 'second-hand ute', 'pre-loved vw golf', 'near new ute', 'as new caravan', 'like new', 'new listings', 'new holland',
  'used car parts', 'new tyres', 'new car', 'used cars brisbane', 'new south wales demo',
  'toyota forklift', 'plane', 'helicopter', 'car parts', 'bull bar', 'mags', 'car stereo', 'head unit', 'carplay', 'subwoofer', 'wrecked', 'for parts',
  'muscle car', 'hot rod', 'classic car', 'vintage',
  '#123456', 'lot 1234567', 'lot #12345', '12345', '1234', '123456 hilux', '12345678',
  'HILUX!!!', 'hi-lux', 'Hi Lux', 'land-cruiser', 'LandCruiser', 'hilux' + ch(0x2014) + '2018', 'toyota' + ch(0x2019) + 's hilux', ch(0xc9) + 'T' + ch(0xc9),
  ch(0x130) + 'stanbul', ch(0x65e5, 0x672c) + ' truck', 'emoji ' + ch(0xd83d, 0xde97) + ' ute', 'a the of for', '$ - + #', '100% legit', 'tab\there\nnewline', ch(0xa0) + 'hilux' + ch(0x3000),
  'cheap ute', 'red hilux', 'hilux red', 'toyota corolla hatch 2015 auto under 15k nsw', 'harley davidson softail under 20k vic',
  'jayco starcraft pop top sleeps 4 2016 under 40k', 'quintrex 420 hornet tinny 4.2m', 'kenworth t909 prime mover 2015', 'hino 500 tipper diesel manual',
  'cat 320 excavator 5000 hrs', 'toyota hiace van diesel', 'isuzu dmax 4x4 dual cab ute', 'd-max', 'ranger wildtrak', 'ford ranger wildtrak 2020 auto 4x4 qld under 50k',
  'mercedes sprinter', 'merc sprinter', 'benz', 'range rover sport', 'landrover defender', 'land rover defender 110', 'defender', 'ranger', 'polaris ranger',
  'ford 4 star safety', 'five star safety rated suv', '3 star safety rating under $10k', '5 star mags', '4 star', 'safety boots', 'chief', 'indian chief', 'indian', 'scout', 'can am', 'sea doo', 'seadoo spark', 'yamaha waverunner', 'write off hilux', 'hilux write off qld',
  'great wall', 'haval h6', 'ram 1500', 'man tgx', 'international', 'international prostar', 'toyota landcruiser prado 150 series',
  // more than one, about how much, and words in quotes (register section 123)
  'tippers', 'sedans under 10k', 'tinnies', 'lorries', 'buggies', 'camper trailers', 'pop tops', 'coaches', '4wd wagons', 'jet skis', 'suvs', 'tip trucks qld',
  'around 15k', 'hilux about $20,000', 'boat around 5000', 'around 2015', 'ute around $2015', 'truck about 6 tonne', 'roughly 1.2m yacht', 'approx 499', 'around 50 km',
  '"supreme"', ch(0x201c) + 'hot  rod' + ch(0x201d), '"hilux under 30k"', '""', '" "', '"', 'a "bull bar" b', '"mini"', 'mini'];

// a category from a listing's title (readTitle() in src/lib/titleCategory.ts; Search/TitleReader.cs, register section 105):
// every title in tests/fixtures/words/titles.json, one as it's typed letter by letter, and odd typing
const titleList = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/words/titles.json', import.meta.url), 'utf8')).titles.map(([title]) => title);
const typed = '2018 Toyota HiLux canopy';
const titles = [...titleList, ...Array.from({ length: typed.length }, (_, i) => typed.slice(0, i + 1)), '', '   ', ',', ' - ', 'with', 'with canopy', 'for', 'for sale', 'to suit', 'suits HiLux', 'and', '&', 'and trailer', 'HiLux and',
  'w/ canopy', '2018', '1899 Benz', '1900 Benz', '2099 HiLux', 'x'.repeat(200), `${'very '.repeat(30)}HiLux`, 'HiLux' + ch(0x2014) + 'canopy', 'HILUX\tSR5\nUTE', ch(0xa0) + 'hilux' + ch(0x3000), 'T' + ch(0xe9) + 'n' + ch(0xe9) + 'r' + ch(0xe9) + ' 700',
  ch(0xd83d, 0xde97) + ' Corolla hatch', ch(0x130) + 'suzu NPR', ch(0x65e5, 0x672c) + ' truck', '4 doors', 'door', 'seats', '2 seats', 'seat 2', "Commodore's bonnet", 'HiLux/Ranger wheels', 'HiLux / Ranger wheels', 'bonnet - HiLux - white',
  'fit HiLux', 'to fit HiLux', 'suitable for HiLux', 'canopy suitable for HiLux', 'parts', 'wrecking', 'for parts', 'damaged', 'turbo', 'replica', '4x4', '4wd', 'cruiser', 'centre console', 'log books', 'diesel', 'auto', 'rego', '84,000km'];

// the search bar's suggestions as someone types (suggest() in src/lib/search.ts; Search/Suggest.cs): every few letters
// of makes, models, kinds, categories and states, listing numbers, whole lines the reader understands, and odd typing,
// without live counts and with counts of every size (none, one, the 31 where the bonus stops growing, and more)
const typing = ['', ' ', 'h', 'hi', 'hil', 'hilu', 'hilux', 'HiLux', '  hilux  ', 'toyota', 'toyota h', 'toyota hi', 'toyota hilux', 'toyota hilux s',
  'toy', 'to', 't', '7', '79', 'landc', 'land c', 'land cru', 'land cruiser 7', 'prad', 'lc', 'lc7', 'ford', 'ford r', 'ford ra', 'ford ranger w', 'rang',
  'ranger', 'mazda', 'mazda 3', 'mazda3', 'cx', 'cx-', 'cx-5', 'cx5', 'bt', 'bt-', 'bt5', 'f1', 'f15', 'f-150', 'isu', 'isuzu', 'isuzu d', 'd-m', 'dmax',
  'merc', 'mercedes', 'mercedes s', 'benz', 'harl', 'harley', 'harley d', 'yam', 'yamaha', 'yamaha t', 'kaw', 'ken', 'kenw', 'kenworth t', 'mack', 'mack t',
  'hino', 'hino 3', 'fus', 'fuso c', 'ud', 'volvo', 'volvo f', 'scan', 'western', 'western s', 'intern', 'jay', 'jayco', 'jayco s', 'quin', 'cess', 'robin',
  'ute', 'utes', 'dual', 'dual c', 'single cab', 'van', 'vans', 'hiace', 'sedan', 'hatch', 'wag', 'suv', 'people', 'truck', 'trucks', 'tipp', 'tipper',
  'prime', 'prime m', 'curtain', 'tilt', 'tray', 'pantech', 'trail', 'trailer', 'box', 'box t', 'car t', 'horse', 'horse f', 'float', 'bus', 'buses',
  'coach', 'mini', 'minib', 'motor', 'motorb', 'motorbike', 'dirt', 'quad', 'side', 'scoot', 'cara', 'caravan', 'pop', 'pop-', 'camper', 'motorh',
  'fifth', '5th', 'boat', 'boats', 'tinn', 'jet', 'jet s', 'yacht', 'pont', 'air', 'aircr', 'plane', 'heli', 'parts', 'car p', 'car parts', 'stereo',
  'car s', 'head', 'sub', 'speci', 'classic', 'muscle', 'hot r', 'vintage', 'wreck', 'wrecked', 'write', 'excav', 'digg', 'skid', 'fork', 'tractor', 'mach',
  'q', 'ql', 'qld', 'queens', 'new', 'new s', 'new south', 'nsw', 'vic', 'vict', 'west', 'wa', 'sa', 'south', 'tas', 'nt', 'north', 'act', 'aust', 'capital',
  'hilux qld', 'qld hil', 'nsw hilux', 'hilux under 30k', 'hilux under 30k q', 'hilux under 30k qld', 'under 30k', 'under 30k hil', 'diesel', 'diesel hil',
  'diesel auto ute', 'red hilux', 'hilux red', 'toyota hilux sr5 dual cab', '2018 hil', 'hilux 2018', 'toyota hilux 2018 auto', 'low kms hil', 'lams',
  'lams yam', 'kenworth t909 prime', 'caravan sleeps 4', 'jayco under 40k', 'ford ranger toyota', 'toyota ford r', 'mazda bt', 'mazda toyota', 'hilux ranger',
  '10432', '#10432', '#104321', '1043', '12345678', '#12', '123456 hilux', 'lot 12345',
  'zzz', 'qwerty', 'the', 'a', 'ab', 'abc', 'x', 'xyz truck', 'Ölaf', 'T' + ch(0xe9) + 'n' + ch(0xe9) + 'r' + ch(0xe9), 'hilux' + ch(0x2014), ch(0xa0) + 'hil' + ch(0x3000),
  'emoji ' + ch(0xd83d, 0xde97), '$', '$ 3', '3', '30', '300', '86', 'toyota 86', '911', 'porsche 9', 'model', 'model 3', 'model y', 'tesla m',
  // stores by name (migration 66)
  'bea', 'bea t', 'bea trucks', 'beatr', 'heaven', 'hilux h', 'the ute', 'ute shed', 'tia', "tia's", 'qld boats', 'boats &', 'string', 'missing', 'negative', 'olaf', ch(0xf6) + 'laf',
  'caravans r', 'toyota bris', 'brisbane'];
const tally = [0, 1, 2, 3, 5, 7, 12, 30, 31, 32, 63, 200, 1284];
const someCounts = {
  total: 4821,
  cats: Object.fromEntries(CATEGORIES.map((c, i) => [c.key, tally[(i * 5) % tally.length]])),
  makes: Object.fromEntries(Object.keys(MAKES).filter((_, i) => i % 4 !== 3).map((make, i) => [make, tally[(i * 7) % tally.length]])),
  models: Object.fromEntries(Object.entries(MAKES).flatMap(([make, cats]) => Object.values(cats).flat().map((model) => `${make}|${model}`))
    .filter((_, i) => i % 3 !== 2).map((key, i) => [key, tally[(i * 3) % tally.length]])),
  states: Object.fromEntries(Object.keys(STATE_NAMES).map((st, i) => [st, tally[(i * 2 + 1) % tally.length]])),
  // the stores on show (store_names(), migration 66), named like makes, kinds and places, with odd ones the API skips
  stores: [{ slug: 'bea-trucks', name: 'Bea Trucks', n: 12 }, { slug: 'toyota-brisbane', name: 'Toyota Brisbane', n: 0 }, { slug: 'hilux-heaven', name: 'HiLux Heaven', n: 3 },
    { slug: 'qld-boats', name: 'QLD Boats & Marine', n: 31 }, { slug: 'tias-trades', name: "Tia's Trades", n: 7 }, { slug: 'the-ute-shed', name: 'The Ute Shed', n: 2 },
    { slug: 'olaf-motors', name: ch(0xd6) + 'laf Motors', n: 1 }, null, { name: 5, slug: 'five' }, { slug: 'no-name' }, { slug: 'no-count', name: 'Missing Count' },
    { slug: 'negative', name: 'Negative Cars', n: -3 }, { slug: 'words', name: 'String Count', n: '9' }, { slug: 'caravans-r-us', name: 'Caravans R Us', n: 200 }, 'Bea Trucks'],
};
// (the counts are written once, as "someCounts", and a case says whether it has them)
const suggestions = [
  ...typing.flatMap((text) => [false, true].map((counts) => ({ text, counts, limit: 8 }))),
  ...['hil', 'toyota', 'ute', 'qld', 'hilux under 30k qld', '10432', 'tr'].flatMap((text) => [1, 2, 4, 12].map((limit) => ({ text, counts: true, limit }))),
];

// a store's monthly stats email (storeStats.ts; StoreStats.cs): a busy month, a quiet one, too few views for shares, ties,
// one of each, odd numbers and odd lists, and the month before at each turn of the year
const busyMonth = { views: 1284, visitors: 412, store_views: 96, watchers: 37, questions: 5, enquiries: 8, sold: 3, sold_value: 54500, listed: 4, live: 24,
  regions: { QLD: 590, NSW: 360, VIC: 154, overseas: 40, '': 140 }, devices: { mobile: 783, desktop: 424, tablet: 0, 'ios-app': 50, 'android-app': 27 },
  sources: { google: 600, bing: 55, direct: 411, facebook: 100, referral: 118 },
  top: [{ id: 1, title: '2019 Isuzu NPR 300 tipper', views: 412, watchers: 9 }, { id: 2, title: ' Hino 500 tray ', views: 300, watchers: 0 }, { id: 3, title: 'Tag trailer', views: 1, watchers: 1 }] };
const statsCases = [
  [busyMonth, '2026-11'],
  [{ ...busyMonth, views: 19, store_views: 0, top: [] }, '2026-12'],
  [{ views: 0, store_views: 0, watchers: 0, questions: 0, enquiries: 0, sold: 0, sold_value: 0, listed: 0, live: 0, regions: {}, devices: {}, sources: {}, top: [] }, '2027-01'],
  [{ views: 0, store_views: 7, live: 1, listed: 1, regions: {}, devices: {}, sources: {}, top: [] }, '2026-02'],
  [{ views: 20, watchers: 1, questions: 1, enquiries: 1, sold: 1, sold_value: 12345.5, listed: 1, live: 1, regions: { QLD: 5, NSW: 5, VIC: 5, WA: 5 },
    devices: { mobile: 7, desktop: 7, tablet: 6 }, sources: { google: 10, x: 10 }, top: [{ id: 9, title: 'Bull bar', views: 20, watchers: 1 }] }, '2026-09'],
  [{ views: 21, regions: { QLD: 7, NSW: 7, VIC: 7 }, devices: { mobile: 21 }, sources: { direct: 20, newsletter: 1 }, top: [] }, '2026-10'],
  [{ views: 200, regions: { QLD: 198, TAS: 1, NT: 1 }, devices: { desktop: 199 }, sources: { referral: 1 }, top: [{ id: 1, title: 'A', views: '150', watchers: '2' }] }, '2026-08'],
  [{ views: '50', store_views: '3', watchers: -2, live: 'many', regions: { QLD: '30', overseas: '20' }, devices: null, sources: [], top: 'none' }, '2026-07'],
  [{ views: 40, regions: null, devices: { mobile: 40 }, sources: { google: 40 }, top: [null, { title: 7, views: 9 }, ['x'], { title: 'Kept', views: 0 }, { title: 'Shown', views: 3 }] }, '2026-06'],
  [null, '2026-05'], [busyMonth, '2026-13'], [busyMonth, 'nope'],
];
const statsInstants = ['2026-12-01T00:00:00Z', '2026-11-30T13:59:59Z', '2026-11-30T14:00:00Z', '2027-01-01T05:00:00Z', '2026-12-31T13:59:59Z', '2026-12-31T14:00:00Z',
  '2027-02-28T15:00:00Z', '2026-06-15T00:00:00+10:00'];

// monthly GST receipts (gstReceipt() in src/lib/paper.ts, words in src/lib/balance.ts; Invoices.GstReceipt): every kind
// of fee, the year's turn, a month that's only a refund (an adjustment note), and a long listing title
const gstWho = { id: 'a1b2c3d4-e5f6-4789-9abc-def012345678', first_name: 'Sam', last_name: 'Seller', email: 'sam@example.com', company_name: 'Seller & Sons Pty Ltd', abn: '51 824 753 556' };
const receipts = [
  { month: '2026-11', who: gstWho, lines: [
    { at: '2026-11-03T01:00:00+00:00', kind: 'topup_fee', amount: 1, ref: 'TU0000012', base: 10, lot_id: null, title: null },
    { at: '2026-11-03T02:00:00+00:00', kind: 'topup_fee', amount: 1.25, ref: 'TU0000013', base: 50, lot_id: null, title: null },
    { at: '2026-11-20T05:30:00+00:00', kind: 'success_fee', amount: 44.55, ref: null, base: null, lot_id: 345, title: 'Steel bull bar ' + ch(0x2013) + ' fits 2019 HiLux' },
    { at: '2026-11-29T23:00:00+00:00', kind: 'cashout_fee', amount: 4.1, ref: null, base: 250, lot_id: null, title: null },
  ] },
  { month: '2026-12', who: { id: null, first_name: 'Tia', last_name: null, email: null, company_name: null, abn: null }, lines: [
    { at: '2026-12-31T13:59:00+00:00', kind: 'success_fee', amount: '409.00', lot_id: 9, title: 'A set of four alloy wheels and tyres off a 2022 Ford Ranger Wildtrak, with the wheel nuts, the caps and a spare' },
    { at: '2026-12-31T14:30:00+00:00', kind: 'topup_fee', amount: '2.50', ref: null, base: '100.00' },
  ] },
  { month: '2027-01', who: null, lines: [{ at: '2027-01-05T00:00:00Z', kind: 'success_refund', amount: -44.55, lot_id: 345, title: null }] },
  { month: '2027-02', who: gstWho, lines: [{ at: '2027-02-01T00:00:00Z', kind: 'something_new', amount: 0 }, { at: '2027-02-02T00:00:00Z', kind: 'success_refund', amount: -1.01, lot_id: null, title: 'Mags' }] },
  // a top-up's and a withdrawal's fee given back (migration 142)
  { month: '2027-03', who: gstWho, lines: [
    { at: '2027-03-02T00:00:00Z', kind: 'topup_fee', amount: 2.5, ref: 'TU0000060', base: 100, lot_id: null, title: null },
    { at: '2027-03-03T00:00:00Z', kind: 'topup_fee_refund', amount: -2.5, ref: 'TU0000060', base: 100, lot_id: null, title: null },
    { at: '2027-03-04T00:00:00Z', kind: 'cashout_fee_refund', amount: '-4.10', ref: null, base: '20.00', lot_id: null, title: null },
    { at: '2027-03-05T00:00:00Z', kind: 'topup_fee_refund', amount: -1, ref: null, base: null } ] },
];

// adjustment notes (adjustmentNote() in src/lib/paper.ts; Invoices.AdjustmentNote): a listing fee back to the card in part,
// the rest of one onto the balance after an earlier refund, a store's month in full, and odd ones (no tax invoice, a
// card with no last four, why with and without its full stop, a long what)
const adjustNotes = [
  { number: 'AN-00018', issued: '2026-12-26T03:10:00Z', kind: 'listing_fee', ref: 'LF-00119', fee_at: '2026-12-20T01:00:00Z', what: 'Listing fee: #21045 Refund fee by card',
    fee: 49, fee_gst: 4.45, before: 49, amount: 10, gst: 0.91, after: 39, why: "The Home page spot didn't show", to: 'card', card: { brand: 'visa', last4: '4242' }, store: null, who: gstWho },
  { number: 'AN-00019', issued: '2026-12-31T13:59:00Z', kind: 'listing_fee', ref: 'LF-00119', fee_at: '2026-12-20T01:00:00Z', what: 'Listing fee: #21045 Refund fee by card',
    fee: '49.00', fee_gst: '4.45', before: '39.00', amount: '39.00', gst: '3.54', after: '0.00', why: 'On her balance, as she asked.', to: 'balance', card: null, store: null,
    who: { first_name: 'Tia', last_name: null, email: null, company_name: null, abn: null } },
  { number: 'AN-00020', issued: '2027-01-02T00:00:00Z', kind: 'store', ref: 'ST-00012', fee_at: '2026-12-20T10:00:00Z',
    what: 'Premium dealer package, Billie Bizz Wreckers: 20 December 2026 to 20 January 2027', fee: 3256, fee_gst: 296, before: 3256, amount: 3256, gst: 296, after: 0,
    why: 'Closed the store in its first week', to: 'card', card: { brand: 'amex', last4: null }, store: { name: 'Billie Bizz Wreckers', slug: 'billie', abn: '51824753556' }, who: null },
  { number: 'AN-00021', issued: null, kind: 'listing_fee', ref: null, fee_at: null, what: 'Listing upgrade: #9 A set of four alloy wheels and tyres off a 2022 Ford Ranger Wildtrak, with the wheel nuts, the caps and a spare ' + ch(0x2013) + ' ' + ch(0x201c) + 'mint' + ch(0x201d),
    fee: 20, before: 15.5, amount: 0.01, gst: 0, after: 15.49, why: '  Odd  ', to: 'balance',
    who: { first_name: 'Billie', last_name: 'Bizz', email: 'billie@example.com', company_name: 'Billie Bizz Wreckers Pty Ltd', abn: '51824753556' } },
];

// monthly invoicing (src/lib/billing.ts, accountInvoice() in src/lib/paper.ts; Words/Billing.cs, Invoices.Account): every kind
// of charge and credit, ways to pay, days, and invoices short and long (a second page), owing, paid, nothing and a credit
const billWho = { first_name: 'Billie', last_name: 'Bizz', email: 'billie@example.com', company_name: 'Billie Bizz Wreckers Pty Ltd', abn: '51824753556' };
const charges = [
  { kind: 'listing', amount: 69, at: '2026-12-03T01:00:00Z', lot_id: 10842, title: '2019 Toyota Corolla Ascent', plan: { package: 'standard', extras: [] } },
  { kind: 'upgrade', amount: '40.00', at: '2026-12-04T23:30:00Z', lot_id: 10842, title: '2019 Toyota Corolla Ascent', plan: { package: 'premium', extras: ['feature'] } },
  { kind: 'raised', amount: 20, at: '2026-12-05T02:00:00Z', lot_id: '345', title: null, plan: { package: 'basic', extras: [], band: 2, raised: true } },
  { kind: 'success_fee', amount: 44.55, at: '2026-12-31T13:59:00Z', lot_id: 9, title: 'Four alloy wheels ' + ch(0x2013) + ' 2022 Ford Ranger ' + ch(0x201c) + 'Wildtrak' + ch(0x201d) },
  { kind: 'store', amount: 3256, at: '2026-12-20T10:00:00Z', store: 'Billie Bizz Wreckers', plan: { plan: 'premium', limit: 20 }, start: '2026-12-20T10:00:00Z', end: '2027-01-20T10:00:00Z' },
  { kind: 'store', amount: 71.5, at: '2026-12-20T10:00:00Z', store: null, plan: { plan: 'store', limit: null }, start: null },
  { kind: 'store_part', amount: 401.5, at: '2026-12-21T00:00:00Z', store: 'Billie Bizz Wreckers', plan: { plan: 'lite', limit: '10' }, end: '2027-01-20T10:00:00Z' },
  { kind: 'store_setup', amount: 359.7, at: '2026-12-20T10:00:00Z', store: 'Billie Bizz Wreckers' },
  { kind: 'credit', amount: -44.55, at: '2027-01-02T00:00:00Z', note: 'the sale fell through', of: { kind: 'success_fee', title: 'Four alloy wheels', lot_id: 9 } },
  { kind: 'credit', amount: -69, at: '2027-01-03T00:00:00Z', note: null, of: { kind: 'listing', title: '2019 Toyota Corolla', lot_id: 10842, plan: { package: 'standard' } } },
  { kind: 'credit', amount: -1, at: '2027-01-03T00:00:00Z', note: 'Odd', of: { kind: 'credit' } },
  // another background check, and a history report (migration 159)
  { kind: 'service', amount: 6.6, at: '2027-01-04T00:00:00Z', lot_id: 10842, title: '2019 Toyota Corolla', note: 'Background check: 2019 Toyota Corolla (Listing #10842)' },
  { kind: 'service', amount: 24.95, at: '2027-01-04T00:00:00Z', lot_id: null, title: 'Vehicle history report: VIN ending 0123456', note: null }, { kind: 'service', lot_id: 9, title: 'HiLux', note: '' }, { kind: 'service' },
  { kind: 'credit', amount: -6.6, at: '2027-01-05T00:00:00Z', note: "the records couldn't be read", of: { kind: 'service', title: '2019 Toyota Corolla', lot_id: 10842 } },
  { kind: 'credit', amount: -24.95, at: '2027-01-05T00:00:00Z', note: null, of: { kind: 'service', title: 'Vehicle history report: VIN ending 0123456', lot_id: null } },
  { kind: 'something_new', amount: 5, at: null }, { kind: null }, null, {},
];
// what's bought on its own (serviceInvoice(); Invoices.Service), and vehicle history reports (src/lib/vehicleReport.ts and
// reportPaper(); Words/VehicleReport.cs): a clean one, everything wrong at once, nothing said at all, odd and missing parts
const serviceDocs = [
  { ref: 'VS-00012', name: 'Vehicle history report', what: 'VIN ending 0123456', lot: null, amount: 24.95, gst: 2.27, status: 'paid', paid_at: '2027-01-12T02:30:00Z', refunded_at: null, card: { brand: 'visa', last4: '4242' }, who: gstWho },
  { ref: 'VS-00013', name: 'Background check', what: '2019 Toyota Corolla Ascent Sport with a very long name that has to go over more than one line', lot: 10842, amount: '6.60', gst: '0.60', status: 'refunded', paid_at: '2026-12-31T13:59:00Z', refunded_at: '2027-01-01T01:00:00Z', card: null,
    who: { first_name: 'Billie', last_name: 'Bizz', email: 'billie@example.com', company_name: 'Billie Bizz Wreckers Pty Ltd', abn: '51824753556' } },
  { ref: 'VS-00014', name: 'Background check', what: '#9', lot: '9', amount: 6.6, gst: 0.6, status: 'paid', paid_at: null, who: null },
  { kind: 'courier', ref: 'VS-00015', name: 'Courier booking', what: 'Eagle Farm QLD to Paddington QLD, with Swift Couriers (CB-00007)', lot: 10842, amount: 13.5, gst: 1.23, status: 'paid', paid_at: '2027-01-12T02:30:00Z', who: gstWho },
  { kind: 'boost', ref: 'VS-00017', name: '7-day boost', what: '12 listings', lot: null, amount: 198, gst: 18, status: 'paid', paid_at: '2027-01-14T02:30:00Z', who: gstWho },
  { kind: 'courier_extra', ref: 'VS-00016', name: 'Extra courier charge', what: 'Eagle Farm QLD to Paddington QLD, with Swift Couriers (CB-00007)', lot: 10842, amount: 3.4, gst: 0.31, status: 'paid', paid_at: '2027-01-14T02:30:00Z', who: gstWho },
];
// couriers (src/lib/courier.ts; Words/CourierWords.cs, migration 162): the ways an estimate can go on a listing, and a courier's price in words
const everyState = (city, region) => ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'].map((state, i) => ({ state, city: { price: city + i / 2, days: [1, 1 + (i % 3)] }, region: state === 'ACT' ? null : { price: region + i, days: [2, 4 + i] } }));
const estimates = [everyState(10, 16.5), everyState(20, 12), everyState(10, 16.5).slice(0, 5), everyState(10, 16.5).map((s, i) => ({ ...s, city: i % 2 ? null : s.city, region: i === 6 ? null : s.region })), [{ state: 'QLD', city: null, region: null }],
  [{ state: 'NT', city: { price: 31, days: null }, region: null }], []];
const courierOptions = [{ key: 'swift', carrier: 'Swift Couriers', service: 'Road', price: 13.5, days: [1, 2], signed: false, print: true, pickup: ['2027-01-05', '2027-01-06'], from: '09:00', to: '17:00' },
  { key: 'x', carrier: 'X', service: null, price: 9, days: [1, 1], signed: true, print: false, pickup: ['2027-02-30', ''], from: '12:30', to: '00:15' }, { key: 'y', carrier: 'Y', price: 9, days: [0, 0], pickup: [] }, { key: 'z', carrier: 'Z', price: 100, days: null, pickup: ['2027-12-25'], from: '9:00', to: '17:00' }, { key: 'w', carrier: 'W', price: 1, days: [3, 3], pickup: [] }];
// special and finance offers (src/lib/listingOffers.ts; Words/ListingOffers.cs, migration 163): their sums on all sorts of prices, and
// each as buyers see it, on an asking price, a Buy Now price or the price now, however its lender's loans are arranged
const lender = { name: 'Saltbush Motor Finance', licence: '123456', how: 'exempt', own_no: null };
const financeOffer = { title: 'Low-rate finance on late models', subtitle: null, link: null, last_day: '2027-01-29', conditions: null, business_only: false, rate: 7.99, comparison: 9.25, basis: 30000, secured: true,
  deposit: 10, term: 60, balloon: 30, setup: 395, monthly: 10, lender };
const offerContext = { store: 'Westgate Trucks', state: 'QLD', ask: true, on: 'asking' };
const offerSumCases = (() => {
  // the same picks every time, so the cases only change when the sums do
  let seed = 163;
  const r = () => ((seed = (seed * 48271) % 2147483647) / 2147483647), out = [];
  for (let i = 0; i < 140; i++) {
    const pick = (a) => a[Math.floor(r() * a.length)];
    const o = { rate: pick([0, 0.01, 4.99, 6.5, 7.99, 9.95, 12.9, 19.99, 48]), deposit: pick([0, 5, 10, 20, 33, 50]), term: pick([12, 24, 36, 48, 60, 72, 84]), balloon: pick([0, 0, 10, 25, 30, 45, 60]), setup: pick([0, 0, 250, 395, 599.5, 2000]), monthly: pick([0, 0, 5, 9.95, 12.5, 50]) };
    out.push([o, pick([3000, 4999, 8900.5, 15990, 24000, 52990, 88000, 249999, Math.round(r() * 9_000_000) / 10])]);
  }
  return out;
})();
const financeCases = [
  [financeOffer, 52990, offerContext], [{ ...financeOffer, subtitle: 'On anything built from 2020', link: 'https://westgate.example.com.au/apply', conditions: 'Approved applicants only.\nNew vehicles only.' }, 52990, { ...offerContext, state: 'VIC', on: 'buy' }],
  [{ ...financeOffer, deposit: 0, balloon: 0, setup: 0, monthly: 0, rate: 6.5, comparison: 6.5, term: 12, secured: false }, 15990, { ...offerContext, ask: false, on: 'now', state: null }],
  [{ ...financeOffer, rate: 8.5, comparison: 10, basis: 10000, monthly: 9.95, setup: 599.5, last_day: '2027-02-28', lender: { ...lender, how: 'licence', own_no: '654321' } }, 24000, offerContext],
  [{ ...financeOffer, rate: 0, comparison: 0, setup: 0, monthly: 0, lender: { ...lender, how: 'rep', own_no: '54321' } }, 88000, { ...offerContext, state: 'NT' }],
  [{ ...financeOffer, business_only: true, comparison: null, basis: null, lender: { name: 'Boxer Business Loans', licence: null, how: 'business', own_no: null } }, 249999, { ...offerContext, state: 'WA' }],
  [{ ...financeOffer, business_only: true, comparison: null, basis: null }, 52990.5, offerContext], [{ ...financeOffer, deposit: 50, balloon: 60, term: 84 }, 3000, { ...offerContext, on: 'other', state: 'zz' }],
];
const specialOffer = { title: 'Free towbar, fitted', subtitle: null, body: 'We fit a towbar rated to 3,500 kg before you pick it up, at no charge.', link: null, last_day: '2027-01-29', picture: null };
const specialCases = [
  [specialOffer, offerContext], [{ ...specialOffer, subtitle: 'On every ute this month', body: 'A first service.\n\nAsk for it when you pay.', link: 'https://westgate.example.com.au/towbar', last_day: '2028-02-29', picture: 'x/offer-1.jpg' }, { ...offerContext, ask: false, state: 'WA' }],
  [{ ...specialOffer, title: 'Half price {title} racks', last_day: '2027-02-30' }, { ...offerContext, store: 'Bea & Co {day}', state: null }],
];
const reportDocs = [
  [SAMPLE_REPORT.content, SAMPLE_REPORT.at],
  [{ vehicle: { year: 2009, make: 'HOLDEN', model: 'Commodore SV6', body: ' ute ', colour: null, engine: '', vin: '6G1EXAMPLE9999999', plate: 'ABC12D', plate_state: 'NSW', built: '2009-13', complied: 'late 2009' }, stolen: { now: true, on: '2026-11-03', state: 'VIC' },
    written_off: [{ kind: 'repairable', on: '2014-02-01', state: 'NSW', why: 'Impact: front left' }, { kind: 'statutory', on: '2020-06-30', state: 'VIC', why: ' Water:   to the seats ' }, { kind: 'something', on: null, state: null, why: '' }],
    owing: { any: true, items: [{ holder: 'Sample Finance Pty Ltd', what: 'Motor vehicle', since: '2023-04-12' }, { holder: 'A Bank', since: null }, { holder: ' ' }, null], certificate: '1234 5678 9012 3456' },
    registration: { status: 'suspended', state: 'VIC', until: '2027-01-01' }, odometer: [{ km: 201400, on: '2019-05-01', from: 'Registration' }, { km: 98200, on: '2021-08-09', from: 'Listing' }, { km: 98150, on: '2021-08-10' }],
    listings: [{ on: '2027-01-04', title: 'Commodore', km: 0, where: 'Penrith, NSW', how: 'auction', price: null, state: 'now' }, { on: '2026-09-04', title: 'Commodore', km: 99000, where: null, how: 'classified', price: 8999.5, state: 'unsold' }, { on: '2025-01-01', state: 'sold', price: 7500 }, { on: 'x' }] }, '2027-01-12T13:59:59Z'],
  [{}, '2027-01-12T14:00:00Z'], [{ vehicle: null, stolen: { now: null }, written_off: null, owing: { any: null }, registration: { status: 'other' }, odometer: [], listings: [] }, null],
  [{ vehicle: { make: 'Iveco' }, stolen: { now: true }, written_off: [], owing: { any: false }, registration: { status: 'registered' }, odometer: [{ km: 12, on: '2026-01-02' }], listings: [{ on: '2027-01-04', state: 'now' }] }, '2027-01-12T02:30:00Z'],
  [{ vehicle: { year: '2016', make: 'Mazda' }, stolen: { now: true, on: '2026-02-30' }, written_off: [{ kind: 'inspected', state: 'NT' }], owing: { any: true, items: null }, registration: { status: 'registered', state: 'NT', until: 'soon' },
    odometer: [{ km: 1000, on: '2020-01-01' }, { km: 899, on: '2021-01-01' }], listings: [{ on: '2027-01-04', state: 'sold' }] }, ''],
  [{ vehicle: { year: 1900, model: 'X' }, written_off: [{ kind: 'other' }], registration: { status: 'unregistered', state: 'QLD' }, odometer: [{ km: '45,000', on: '2020-01-01' }, { km: '45000.6', on: '2020-02-01' }, { km: -5, on: '2021-01-01' }, { km: null, on: '2021-02-01' }, { km: '', on: '2021-03-01' }, { km: 46000, on: '2021-04-00' }, { km: 44900.6, on: '2020-03-01', from: 'Inspection' }],
    listings: [{ on: '2027-01-04', km: 12.5, state: 'odd' }] }, '2027-01-12T02:30:00Z'], [null, '2027-01-12T02:30:00Z'],
  // written off, repaired and passed: one write-off; then written off again; and one whose repair came with no day
  [{ written_off: [{ kind: 'inspected', on: '2018-07-19', state: 'NSW' }, { kind: 'repairable', on: '2018-02-01', state: 'NSW', why: 'Impact: front left' }] }, '2027-01-12T02:30:00Z'],
  [{ written_off: [{ kind: 'repairable', on: '2018-02-01', state: 'NSW' }, { kind: 'inspected', on: '2018-07-19', state: 'NSW' }, { kind: 'repairable', on: '2022-03-04T00:00:00Z', state: 'QLD', why: 'Water' }] }, '2027-01-12T02:30:00Z'],
  [{ written_off: [{ kind: 'repairable', on: '2018-02-01' }, { kind: 'inspected' }, { kind: 'inspected', on: '2019-01-01' }, null] }, '2027-01-12T02:30:00Z'],
  // bought for a listing: what it said it was, the same, near enough, something else, and one whose make is recorded any way
  ...[{ category: 'cars', make: 'Mazda', model: 'CX-5', year: 2015 }, { category: 'cars', make: 'Ford', model: 'Ranger XLT', year: 2013 }, { category: 'cars', make: 'MAZDA', model: null, year: 2012 }, { category: 'trailers', make: 'Box', model: null, year: null },
    { category: 'cars', make: null, model: null, year: null }, { category: 'trucks', make: 'Isuzu', model: 'NPR', year: null }, {}].map((said) => [SAMPLE_REPORT.content, SAMPLE_REPORT.at, said]),
];
const payWays = [['direct_debit', null, '3456'], ['card', 'visa', '4242'], ['card', 'amex', '0005'], ['card', 'unknown_brand', '1111'], ['card', 'Mastercard', null],
  ['direct_debit', null, null], ['transfer', null, '1'], [null, null, null], ['card', 'constructor', '1']];
const billDays = ['2027-01-20', '2027-02-29', '2028-02-29', '2027-13-01', '2026-12-01T00:00:00Z', '20 Jan 2027', '', null, '0050-01-01'];
const billBanks = [{ name: 'Commonwealth Bank', bsb: '064-000', account: '1234 5678', payid: 'pay@tyrebiter.example' }, { name: 'NAB', bsb: '082-000', account: '12345678', payid: null }, null];
const invoiceDocs = [
  { id: 12, month: '2026-12', issued_on: '2027-01-01', due_on: '2027-01-20', total: 4157.3, gst: 377.94, status: 'open', billed_to: billWho, pay_by: 'direct_debit', brand: null, last4: '3456', lines: charges.slice(0, 10) },
  { id: 13, month: '2027-01', issued_on: '2027-02-01', due_on: '2027-02-20', total: 70, gst: 6.36, status: 'paid', billed_to: { ...billWho, company_name: null, abn: null }, pay_by: 'card', brand: 'visa', last4: '4242', lines: [charges[0]] },
  { id: 14, month: '2027-02', issued_on: '2027-03-01', due_on: '2027-03-01', total: -40, gst: -3.64, status: 'credit', billed_to: null, pay_by: 'card', brand: 'mastercard', last4: '0001', lines: [charges[8]] },
  { id: 15, month: '2027-03', issued_on: '2027-04-01', due_on: '2027-04-20', total: 0, gst: 0, status: 'paid', billed_to: billWho, pay_by: null, lines: [charges[0], charges[9]] },
  { id: 123456, month: '2027-12', issued_on: '2028-01-01', due_on: '2028-01-20', total: '9999.99', gst: '909.09', status: 'overdue', billed_to: billWho, pay_by: 'direct_debit', last4: '3456',
    lines: Array.from({ length: 48 }, (_, k) => ({ ...charges[k % 8], at: `2027-12-${String(1 + (k % 28)).padStart(2, '0')}T03:00:00Z` })) },
];

// the legal documents (legalDoc() in src/content/marketplace.ts; Words/Legal.cs), filled from the public settings with
// the marketplace's overlay, as the API serves them: the defaults, the live settings, prices with cents and numbers as
// text, values in the wrong shape, the business's details with characters the markup escapes, and addresses odd and bad
const blankSite = { legalName: '', abn: '', phone: '', email: '', siteUrl: '' };
const liveSite = { legalName: 'Tyrebiter Pty Ltd', abn: '51 824 753 556', phone: '1300 897 324', email: 'help@tyrebiter.com.au', siteUrl: 'https://www.tyrebiter.com.au' };
const legals = [
  [{}, blankSite],
  [{ selling: { model: 'platform', listing_fee: 49, private_limit: 3, free_relist_days: 90, store_price: 71.5, store_setup: 359.7, package_bands: [5000, 20000],
      packages: { basic: [19, 39, 49], standard: [39, 69, 89], premium: [69, 109, 149] }, extras: { subtitle: 5, highlight: 9, feature: 29 },
      parts: { success_rate: 0.099, success_cap: 409 } },
    balance: { min_topup: 10, topup_fee_rate: 0.025, topup_fee_min: 1, withdrawal_fee: 4.1 }, auction: { extend_minutes: 10, referral_days: 2, offer_days: 2, payment_days: 3 } }, liveSite],
  [{ selling: { model: 'platform', listing_fee: '', private_limit: '5', free_relist_days: '30', store_price: '99', store_setup: 0, package_bands: ['10000', 'abc'],
      packages: { basic: ['19.50', 39, null], standard: [39.99, '', 89], premium: 'x' }, extras: { subtitle: '0.5', highlight: true, feature: null },
      parts: { success_rate: '0.05', success_cap: '250.5' } },
    balance: { min_topup: '20', topup_fee_rate: '0.0333', topup_fee_min: ' ', withdrawal_fee: '' }, auction: { extend_minutes: '15', referral_days: null, offer_days: 3.5, payment_days: true } },
    { legalName: 'Bits & Bobs <Pty> "Ltd"', abn: '', phone: '', email: 'help@example.com', siteUrl: 'http://localhost:4000' }],
  [{ selling: { model: 'platform', listing_fee: 0, private_limit: 0, free_relist_days: -1, store_price: -1, store_setup: '', parts: 'all', packages: [1, 2], extras: [3],
      package_bands: [0, 1e6] }, balance: 'x', auction: [], fees: { pay_mode: 'deposit' } },
    { legalName: 'Tyrebiter', abn: '', phone: '07 3000 0000', email: '', siteUrl: 'HTTPS://WWW.Tyrebiter.COM.AU:8443/x' }],
  [{ selling: 'platform', fees: { pay_mode: 'transfer' }, auction: { format: 'live', extend_minutes: 5 }, balance: { withdrawal_fee: 2.555 } },
    { legalName: 'Tyrebiter', abn: '1', phone: '', email: '', siteUrl: 'not a url' }],
  [{ selling: { model: 'agent', unregistered_only: true, parts: { success_rate: 0.1234, success_cap: 1234.5 }, store_price: 1999.95 }, auction: { format: 'own' } },
    { legalName: 'Tyrebiter', abn: '', phone: '', email: '', siteUrl: 'https://tyrebiter.com.au' }],
  // our own sign-in signing members in (register section 87): its second steps' words show, and WhatsApp's while it's on
  [{}, { ...liveSite, signin: 'own', whatsApp: true }],
  [{}, { ...liveSite, signin: 'own', whatsApp: false }],
  [{}, { ...liveSite, signin: 'supabase', whatsApp: true }],
  // vehicles' background checks while they're on (register section 111)
  [{ selling: { model: 'platform', extras: { owing: '4.4' } } }, { ...liveSite, background: true }],
  // cars' fuel figures, once the Green Vehicle Guide is connected (register section 112)
  [{}, { ...liveSite, fuel: true }],
  // Value my car once it's in the menus, and by number plate once a valuer's connected (register section 115)
  [{}, { ...liveSite, value: true }],
  [{}, { ...liveSite, value: true, plates: true }],
  // Book a courier, once there's a company to book them through (register section 116)
  [{}, { ...liveSite, couriers: true }],
  // Reviews & advice once there's something in it, and our own New Car Showroom while it's open (register section 122)
  [{}, { ...liveSite, reading: true }],
  [{}, { ...liveSite, reading: true, showroom: true }],
];

// search by photo (register section 82): what Claude's answers become, with the plain-English reader's own reading of
// their words, and the words tidied
const photoAnswers = [
  { found: true, category: 'cars', kind: 'ute', search: 'Toyota HiLux' },
  { found: true, category: 'cars', kind: 'ute', search: 'Toyota HiLux SR5 dual cab' },
  { found: true, category: 'cars', kind: 'suv', search: 'Toyota' },
  { found: true, category: 'cars', kind: 'nope', search: 'ute' },
  { found: true, category: 'motorbikes', kind: 'sport', search: 'Kawasaki Ninja' },
  { found: true, category: 'car-parts', kind: 'exterior', search: 'Ranger bull bar' },
  { found: true, category: 'car-parts', search: 'tow bar' },
  { found: true, category: 'car-parts', kind: 'wheels-tyres', search: 'Ford Ranger alloy wheels' },
  { found: true, category: 'car-stereos', kind: 'head-unit', search: 'Pioneer head unit' },
  { found: true, category: 'motorbike-gear', kind: 'helmets', search: 'Shoei helmet' },
  { found: true, category: 'motorbike-parts', kind: 'exhausts', search: 'Yamaha MT-07 exhaust' },
  { found: true, category: 'boat-parts', kind: 'outboards', search: 'Yamaha outboard' },
  { found: true, category: 'boat-parts', kind: 'propellers', search: '' },
  { found: true, category: 'aircraft', kind: 'aeroplane', search: 'Cessna 172' },
  { found: true, category: 'trucks', kind: 'prime-mover', search: 'Kenworth T909' },
  { found: true, category: 'trucks', kind: 'tipper', search: 'Isuzu NPS tipper' },
  { found: true, category: 'specialist-cars', kind: 'muscle', search: 'Ford Mustang' },
  { found: true, category: 'boats', kind: 'runabout', search: '' },
  { found: true, category: 'boats', kind: 'runabout', search: 'Quintrex' },
  { found: true, category: 'caravans', kind: 'caravan', search: 'Jayco Starcraft' },
  { found: true, category: 'utes', kind: 'dual-cab', search: 'Ford Ranger' },
  { found: true, category: 'nope', search: '2019 white Toyota HiLux in QLD $30k' },
  { found: true, search: 'landcruiser 70 series' },
  { found: true, category: 'horse-floats', kind: 'two-horse' },
  { found: true, category: 'wrecked-cars', kind: 'repairable', search: 'Mazda 3' },
  { found: true }, { found: false, category: 'cars', search: 'Toyota HiLux' }, { found: 'true', category: 'cars' }, {}, null, 'x', [1],
  { found: true, category: 'cars', search: 12 }, { found: true, category: ['cars'], kind: ['ute'] },
];
const photoTexts = ['Toyota HiLux', '  Toyota  HiLux!!! <b>SR5</b> 4x4 dual-cab ute extra words ', 'Citroën C4 Picasso', 'one two three four five six seven',
  'a'.repeat(80), 'tow-bar / hitch & ball', 'Mazda   BT-50\n\tXTR', '', null, 7, 'Ford F-150 Raptor 4x4 ute (2019)'];

// help writing a listing (src/lib/describe.ts; Words/Describe.cs, register section 92): the forms a description is asked
// for, what's picked and the notes, and Claude's answers
const describeForms = [
  { category: 'cars', kind: 'ute', title: '2018 Toyota HiLux SR5', subtitle: 'One owner,   towbar', make: 'Toyota', model: 'HiLux', variant: 'SR5', year: '2018',
    odometer: '84000', transmission: 'Auto', fuel: 'Diesel', colour: 'White', registration: 'registered', rego_plate: 'ABC123', suburb: 'Rocklea', state: 'QLD',
    postcode: '4106', asking_price: '42000', description: 'Selling my ute.\r\n\r\n\r\nIt <b>runs</b> well.' },
  { category: 'cars', kind: 'suv', title: '2026 Mazda CX-5', condition: 'demo', make: 'Mazda', model: 'CX-5', year: '2026', odometer: '3200' },
  { category: 'boats', kind: 'tinny', title: 'New Quintrex 420', condition: 'new', make: 'Quintrex', model: '420', year: '2026' },
  { category: 'car-parts', kind: 'engine', title: 'Bosch alternator', condition: 'used', make: 'Toyota', model: 'HiLux' },
  { category: 'car-stereos', kind: 'nope', title: 'Pioneer head unit', condition: 'new' },
  { category: 'car-stereos', kind: 'head-unit', title: 'Pioneer DMH head unit', condition: 'used', make: 'Pioneer', model: 'DMH-Z5350BT' },
  { category: 'motorbike-gear', kind: 'helmets', title: 'Shoei NXR2 helmet', condition: 'used', make: 'Shoei', variant: 'Large' },
  { category: 'boat-parts', kind: 'outboards', title: 'Yamaha F90 outboard', condition: 'used', make: 'Yamaha', model: 'F90' },
  { category: 'motorbike-parts', kind: 'exhausts', title: 'Akrapovic exhaust', condition: 'new', make: 'Yamaha', model: 'MT-07' },
  { category: 'boats', kind: 'tinnie', title: 'Quintrex 420', make: 'Quintrex', model: '420', year: '2015', hours: '1234.6', length_m: '4.2', colour: '  Silver \n blue ' },
  { category: 'motorbikes', kind: 'road', title: 'Yamaha MT-07', make: 'Yamaha', model: 'MT-07', year: '1899', odometer: '12,345 km', engine_cc: '689', lams: 'yes' },
  { category: 'trucks', kind: 'prime', title: 'Kenworth T909', make: 'Kenworth', model: 'T909', year: 2016, odometer: 1234567, transmission: 'Nope', gvm_kg: '26000',
    registration: 'unregistered', colour: `Red ${'very '.repeat(40)}` },
  { category: 'caravans', kind: 'caravan', title: 'Jayco Starcraft', make: 'Jayco', model: 'Starcraft', year: '2019', berths: '4', length_m: '6.5' },
  { category: 'horse-floats', kind: 'float', title: 'Two horse float', make: 'Bird', model: 'Classic', year: '', registration: '' },
  { category: 'utes', kind: 'ute', title: 'A ute in a category not sold here' }, { category: '', title: 'Nothing' }, { category: 'cars', title: 'Ute' },
  { category: 'cars', kind: 'ute', title: 'A tidy ute', description: 'Call 0412 345 678' },
];
const describeTagSets = [[], ['good'], ['family', 'good', 'excellent', 'owner', 'fishing', 42, 'owner'], ['good', 'owner', 'service', 'serviced', 'tyres', 'covered', 'smoke', 'family'],
  ['good', 'owner', 'service', 'serviced', 'tyres', 'covered', 'smoke', 'family', 'first'], ['tested', 'genuine', 'boxed', 'fit', 'repair', 'excellent'], ['fishing', 'trailer', 'nope', null]];
const describeNotes = ['', 'New tyres <script> in May', 'Timing belt done at 120,000 km.\u0000\u0007 Some scratches.', 'email me at a@b.com', 'x'.repeat(501), 'y'.repeat(600)];
const describeAnswers = ['## A great ute\r\n\r\n\r\n**One owner**, well kept.  \n• Towbar\n* Canopy\n\n\n', 'Too short.', 'A tidy ute, ring me on 0412 345 678 to see it.',
  'A tidy ute, sold as is, where is.', 'A tidy ute with one owner, a towbar and a canopy, well looked after.', '\u00a0\ufeff  ### \t Headline\nText  \t', 'x'.repeat(7000),
  '***bold***\n\n\n\n- item', 42, null, ''];

// how an asking price shows (migration 164; src/lib/priceWays.ts): each way, in categories that can and can't, for what's new and
// what isn't, with the ways its seller has; and rows back into the form
const priceForms = ['trucks', 'boats', 'cars', 'car-parts', 'buses', 'trailers', ''].flatMap((category) => [
  { price_type: 'plus_gst', price_before_gst: '45000' }, { price_type: 'plus_gst', price_before_gst: '45,000.40', asking_price: '49500', near_offer: true }, { price_type: 'plus_gst', price_before_gst: '45454', asking_price: '50000' },
  { price_type: 'plus_gst', price_before_gst: '45455', asking_price: '50000' }, { price_type: 'plus_gst', price_before_gst: '' }, { price_type: 'plus_gst', price_before_gst: '0' }, { price_type: 'plus_gst', price_before_gst: '9090910' },
  { price_type: 'plus_gst', price_before_gst: '9090909' }, { price_type: 'plus_gst', asking_price: '49500' }, { price_type: 'poa' }, { price_type: 'poa', condition: 'new', near_offer: true, asking_price: '49500' },
  { price_type: 'poa', condition: 'used' }, { price_type: 'poa', condition: 'new', registration: 'registered', rego_plate: 'ABC123' }, { price_type: 'poa', condition: 'new', registration: 'unregistered' },
  { price_type: 'asking', asking_price: '49500', condition: 'new', price_before_gst: '45000' }, { price_type: 'nope', asking_price: '49500' }, { price_type: null, asking_price: '49500' }, { price_type: ['poa'], asking_price: 5 },
].map((f) => ({ ...BLANK_LISTING, category, kind: 'x', title: 'A tidy one to test', sale: 'classified', ...f })));
const priceWaysOf = [null, ['asking'], ['asking', 'poa'], ['asking', 'plus_gst', 'poa']];
const priceRows = [{ price_type: 'plus_gst', asking_price: 49500, condition: null }, { price_type: 'plus_gst', asking_price: 50001 }, { price_type: 'poa', asking_price: null, start_price: 0, condition: 'new' },
  { price_type: 'plus_gst', asking_price: null }, { price_type: 'asking', asking_price: 49500 }, { price_type: 'nope', asking_price: '49500' }].map((r) => ({ category: 'trucks', kind: 'tipper', title: 'A tipper', method: 'classified', ...r }));

// month-end's report (src/lib/monthEnd.ts): the sample month, and it changed in every way that says something else
const monthDocs = [
  SAMPLE_MONTH,
  { ...SAMPLE_MONTH, before: null, hand: [], closed: null, bas: { ...SAMPLE_MONTH.bas, basis: 'cash' } },
  { ...SAMPLE_MONTH, month: '2027-01', to: '2027-01-31', figures: { ...SAMPLE_MONTH.figures, late: { n: 1, from: '2026-12-31' }, members: { held: 10, holding: 1, owed: 3.5, owing: 1 }, businesses: { owed: 110, owing: 1, credit: 0 } },
    bas: { ...SAMPLE_MONTH.bas, from: '2027-01-01', to: '2027-01-31', every: 'month', ended: false, net: -12.34, due: '2027-02-22' } },
  { ...SAMPLE_MONTH, figures: { accounts: SAMPLE_MONTH.figures.accounts.map((a) => ({ ...a, opening: 0, debit: 0, credit: 0, closing: 0 })), journals: 0, counts: {}, late: { n: 0, from: null } }, before: null, hand: [{ ...SAMPLE_MONTH.hand[0], name: null, by: null, why: null }] },
];
const cases = [
  ...legals.flatMap(([settings, site]) => LEGAL_DOC_NAMES.map((doc) => ({ fn: 'legal', input: { doc, settings, site }, expect: legalDoc(doc, marketplaceSettings(settings), site) }))),
  ...names.map((input) => ({ fn: 'memberNameProblem', input, expect: memberNameProblem(input) })),
  ...comments.map((input) => ({ fn: 'commentProblem', input, expect: commentProblem(input) })),
  ...Object.keys(FEEDBACK_ASK).map((input) => ({ fn: 'feedbackAsk', input, expect: FEEDBACK_ASK[input] })),
  ...notes.map((input) => ({ fn: 'watchNote', input, expect: watchNote(input) })),
  ...filters.map((input) => ({ fn: 'describe', input, expect: describe(input) })),
  ...[...filters, { sort: 'ending' }, { sort: 'newest' }, { sort: 'price_asc' }, { cat: 'nope' }, { cat: 'trucks', sort: 'ending' }, { model: 'Ranger', q: 'canopy' },
    { cat: 'cars', cond: 'new' }, { cat: 'caravans', cond: 'used' }, { cat: 'cars', make: 'Toyota', model: 'HiLux', cond: 'demo' }, { cond: 'new' }, { cat: 'cars', cond: 'nope' }, { cat: 'car-parts', cond: 'new', q: 'bull bar' }]
    .map((input) => ({ fn: 'searchHeading', input, expect: searchHeading(input) })),
  ...[...filters, { type: 'ute' }, { wo: 'unknown' }, { store: 'kiwi-motors' }, { cat: 'trucks', sort: 'ending', view: 'closed', q: 'kenworth', state: 'WA' }]
    .map((input) => ({ fn: 'searchChips', input, expect: searchChips(input) })),
  ...dates.map((input) => ({ fn: 'dateLong', input, expect: dateLong(input) })),
  ...won.map(([title, price, due, delivery, shipping, arrange]) => ({ fn: 'buyerWonDirectLine', input: { title, price, due, delivery, shipping, arrange },
    expect: buyerWonDirectLine(title, price, due, delivery ? { kind: delivery } : null, shipping, arrange) })),
  ...bought.map(([title, quantity, price, due, delivery, shipping, arrange]) => ({ fn: 'buyerBoughtDirectLine', input: { title, quantity, price, due, delivery, shipping, arrange },
    expect: buyerBoughtDirectLine(title, quantity, price, due, delivery ? { kind: delivery } : null, shipping, arrange) })),
  ...paths.map((input) => ({ fn: 'safePath', input, expect: safePath(input) })),
  ...paths.slice(0, 6).map((input) => ({ fn: 'safePathBalance', input, expect: safePath(input, '/account/balance') })),
  ...configs.map(([settings, env]) => ({ fn: 'appConfig', input: { settings, env }, expect: appConfig(settings, env) })),
  ...photoAnswers.map((input) => ({ fn: 'photoSearch', input, expect: photoSearch(input) })),
  ...photoTexts.map((input) => ({ fn: 'photoWords', input, expect: photoWords(input) })),
  ...describeForms.map((input) => ({ fn: 'describeFacts', input, expect: describeFacts({ ...BLANK_LISTING, ...input }) })),
  ...describeForms.flatMap((form) => describeTagSets.map((tags) => ({ fn: 'describeTagLabels', input: { category: form.category, tags }, expect: describeTagLabels(form.category, tags) }))),
  ...describeForms.flatMap((form, i) => describeNotes.map((notes, j) => {
    const tags = describeTagSets[(i + j) % describeTagSets.length];
    const labels = describeTagLabels(form.category, tags) ?? [];
    const f = { ...BLANK_LISTING, ...form };
    return [{ fn: 'describeAsk', input: { form, tags, notes }, expect: describeAsk(f, labels, notes, f.description) },
      { fn: 'describeProblem', input: { form, tags, notes }, expect: describeProblem(f, tags, notes) }];
  })).flat(),
  ...describeAnswers.map((input) => ({ fn: 'describeClean', input, expect: describeClean(input) })),
  ...describeAnswers.filter((x) => typeof x === 'string').flatMap((input) => [false, true].map((business) => ({ fn: 'describeDraftProblem', input: { text: input, business },
    expect: describeDraftProblem(input, business) }))),
  ...plans.map((input) => ({ fn: 'cleanPlan', input, expect: JSON.stringify(cleanPlan(input)) })),
  ...plans.map((input) => ({ fn: 'planName', input, expect: planName(input) })),
  ...options.map((input) => ({ fn: 'optionsProblem', input, expect: optionsProblem(input) })),
  ...sellings.flatMap((selling) => [0, 1, 2, 3, 4, 5, 6, 7].map((band) => ({ fn: 'bandLabel', input: { band, selling }, expect: bandLabel(band, selling) }))),
  ...metas.map((input) => ({ fn: 'planFromMeta', input, expect: JSON.stringify(planFromMeta(input)) })),
  ...forms.flatMap((form) => steps.map((step) => ({ fn: 'stepProblem', input: { step, form }, expect: stepProblem(step, form) }))),
  ...wordForms.flatMap((form) => [false, true].map((business) => ({ fn: 'stepProblem', input: { step: 'details', form, business }, expect: stepProblem('details', form, { business }) }))),
  ...identityForms.flatMap((form) => [false, true].map((identity) => ({ fn: 'stepProblem', input: { step: 'details', form, identity }, expect: stepProblem('details', form, { identity }) }))),
  ...identityForms.map((form) => ({ fn: 'listingRow', input: form, expect: listingRow(form) })),
  ...sameVehicles.map(([category, make, year, theirMake, theirYear]) => ({ fn: 'sameVehicle', input: { category, make, year, record: { make: theirMake, year: theirYear } },
    expect: String(sameVehicle({ category, make, year }, { make: theirMake, year: theirYear })) })),
  ...recordSays.map((input) => ({ fn: 'recordIs', input, expect: recordIs(input) })),
  ...[' abc 12d ', 'ABC-123-456-7', '', 'ñ1'].flatMap((input) => [{ fn: 'cleanPlate', input, expect: cleanPlate(input) }, { fn: 'cleanVin', input, expect: cleanVin(input) }]),
  ...[['stolen'], ['owing'], ['written', 'owing'], ['owing', 'written', 'stolen'], []].flatMap((news) => ['seller', 'buyer'].map((side) => ({ fn: 'stoppedLine', input: { side, news }, expect: stoppedLine(side, news) }))),
  ...payForms.flatMap((form) => [false, true].map((business) => ({ fn: 'stepProblem', input: { step: 'delivery', form, business }, expect: stepProblem('delivery', form, { business }) }))),
  ...shipForms.flatMap((form) => [false, true].map((business) => ({ fn: 'stepProblem', input: { step: 'delivery', form, business }, expect: stepProblem('delivery', form, { business }) }))),
  ...rightsPhrases.map((input) => ({ fn: 'excludesRights', input, expect: String(excludesRights(input)) })),
  ...wordParts.map(([title, subtitle, description, business]) => ({ fn: 'listingWordsProblem', input: { title, subtitle, description, business },
    expect: listingWordsProblem(title, subtitle, description, business) })),
  ...forms.map((form) => ({ fn: 'listingRow', input: form, expect: listingRow(form) })),
  ...priceForms.flatMap((form) => priceWaysOf.map((ways) => ({ fn: 'stepProblem', input: { step: 'price', form, ways }, expect: stepProblem('price', form, { business: true, ways }) }))),
  ...priceForms.map((form) => ({ fn: 'listingRow', input: form, expect: listingRow(form) })),
  ...priceRows.map((row) => ({ fn: 'formFromRow', input: { row, reserve: null }, expect: formFromRow(row, null) })),
  ...liveLots.flatMap((lot) => [EDIT_NOW, EDIT_NOW + 30 * 24 * H].map((now) => ({ fn: 'editState', input: { lot, now }, expect: editState(lot, now) }))),
  ...liveLots.map((lot) => ({ fn: 'editLocks', input: { lot, now: EDIT_NOW }, expect: editLocks(lot, EDIT_NOW) })),
  ...editPairs.map(([before, after, locks]) => ({ fn: 'editProblem', input: { before, after, locks }, expect: editProblem(before, after, locks) })),
  ...shippings.map((input) => ({ fn: 'cleanShipping', input, expect: cleanShipping(input) })),
  ...rows.flatMap((row) => [null, 12000, 12000.5].map((reserve) => ({ fn: 'formFromRow', input: { row, reserve }, expect: formFromRow(row, reserve) }))),
  // an asking-price listing's number (migration 64): as it's shown, and the number to ring
  ...['0477000013', '+61477000013', '61477000013', '04 7700 0013', '07 3000 0000', '0412345678 ', '', '1300 897 324', '+61 2 9999 0000', '٠٤٧٧'].flatMap((raw) =>
    [{ fn: 'phoneShown', input: raw, expect: phoneShown(raw) }, { fn: 'phoneTel', input: raw, expect: phoneTel(raw) }]),
  // a listing's video (migration 124): the YouTube link a seller pastes, read as the website reads it (the id, or null)
  ...['dQw4w9WgXcQ', 'v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'youtu.be/dQw4w9WgXcQ?si=abc123', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'youtube.com/watch?v=dQw4w9WgXcQ', 'www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ?feature=share', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
    'https://www.youtube.com/live/dQw4w9WgXcQ', 'http://www.youtube.com/v/dQw4w9WgXcQ', '  https://youtu.be/dQw4w9WgXcQ/  ', 'HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=aBcDeFgHiJk', 'https://www.youtube.com/watch?v=dQw4w9WgXc%51', 'https://www.YouTube.com/watch?v=dQw4w9WgXcQ#t=1',
    'https://www.youtube.com:443/watch?v=dQw4w9WgXcQ', 'https://user@www.youtube.com/watch?v=dQw4w9WgXcQ', '', '   ', 'hello', 'dQw4w9WgXc', 'dQw4w9WgXcQQ',
    'https://vimeo.com/123456789', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/@tyrebiter', 'https://www.youtube.com/playlist?list=dQw4w9WgXcQ',
    'javascript:alert(1)//youtu.be/dQw4w9WgXcQ', 'ftp://youtu.be/dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ/extra', 'https://www.youtube.com/watch/dQw4w9WgXcQ',
    'x'.repeat(301), 'data:text/html,dQw4w9WgXcQ', 'https://[::1]/watch?v=dQw4w9WgXcQ', 'https://youtu.be/', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ+']
    .map((input) => ({ fn: 'youtubeId', input, expect: youtubeId(input) })),
  // a business's online shop (migration 139): its Shopify address and its WooCommerce site's, read as the website reads them
  ...['pia-parts', 'Pia-Parts', ' pia-parts.myshopify.com ', 'https://pia-parts.myshopify.com/', 'https://pia-parts.myshopify.com/products/brake-pads?x=1',
    'http://PIA-PARTS.myshopify.com', 'admin.shopify.com/store/pia-parts', 'https://admin.shopify.com/store/pia-parts/products', 'pia2.myshopify.com#top',
    'www.piaparts.com.au', 'pia_parts', '-pia', 'pia parts', 'pia\tparts', 'pia-parts.myshopify.com.evil.example', 'myshopify.com', '.myshopify.com', 'xn--pia.myshopify.com',
    'pia-parts.myshopify.co', '', '   ', 'a'.repeat(95), 'a'.repeat(201), 'pïa-parts', 'https://user@pia-parts.myshopify.com', 'admin.shopify.com/store/', 'admin.shopify.com/store/Pia',
    'pia-parts.myshopify.com:443', 'https://pia-parts.myshopify.com:8443/']
    .map((input) => ({ fn: 'shopDomain', input, expect: shopDomain(input) })),
  ...['www.piaparts.com.au', 'https://www.piaparts.com.au', 'https://www.piaparts.com.au/', 'http://www.piaparts.com.au/shop/', 'https://piaparts.com.au/shop/wp-admin/',
    'https://piaparts.com.au/wp-admin/admin.php?page=wc-settings', 'https://piaparts.com.au/wp-login.php', 'HTTPS://WWW.PIAPARTS.COM.AU/Shop', 'https://piaparts.com.au/a/b/c',
    'https://piaparts.com.au/product/brake-pads/?x=1#y', 'https://piaparts.com.au:8443', 'https://user:pw@piaparts.com.au', 'https://192.168.1.10', 'https://10.0.0.1/shop',
    'https://localhost', 'https://shop.internal', 'https://my.local', 'https://[::1]', 'ftp://piaparts.com.au', 'javascript:alert(1)', 'https://pia parts.com.au', '',
    'https://piaparts.com.au/' + 'a'.repeat(120), 'https://piaparts.com.au/sh%20op', 'https://piaparts.com.au/sh op', 'https://piaparts.com.au/(shop)', 'https://bücher.example',
    'https://piaparts.com.au:443/', 'piaparts', 'https://piaparts.com.au/.', 'https://piaparts.com.au/./shop/../store']
    .map((input) => ({ fn: 'wooAddress', input, expect: wooAddress(input) })),
  ...abns.map((input) => ({ fn: 'isAbn', input, expect: String(isAbn(input)) })),
  ...abns.map((input) => ({ fn: 'cleanAbn', input, expect: cleanAbn(input) })),
  ...images.map((a) => { const r = stripImageMetadata(Uint8Array.from(a)); return { fn: 'stripImage', input: b64(a), expect: r ? `${r.kind}:${b64(r.bytes)}` : null }; }),
  ...stores.map((input) => ({ fn: 'storeProblem', input, expect: storeProblem(input) })),
  // a make a business asks us to check (migration 111): as our makes list writes it, for what it's for, or none
  ...[['cars', 'Toyota'], ['cars', ' toyota '], ['cars', 'TOYOTA'], ['cars', 'mercedes-benz'], ['cars', 'Mercedes  Benz'], ['trucks', 'Mercedes-Benz'], ['buses', 'toyota'],
    ['trucks', 'Toyota'], ['motorbikes', 'harley-davidson'], ['caravans', 'jayco'], ['boats', 'Quintrex'], ['trailers', 'brian james'], ['cars', 'Isuzu'], ['trucks', 'isuzu'],
    ['planes', 'Toyota'], ['', 'Toyota'], ['cars', ''], ['cars', 'Lamborghini'], ['CARS', 'Toyota'], ['cars', 'İsuzu']]
    .map(([category, make]) => ({ fn: 'makeFor', input: { category, make }, expect: makeFor(category, make) })),
  ...storeMessages.map((input) => ({ fn: 'storeError', input, expect: storeError(input) })),
  ...storeSettings.map((input) => ({ fn: 'storePrice', input, expect: String(storePrice(input)) })),
  ...promoSizes.map((input) => ({ fn: 'promoSizeOk', input, expect: String(promoSizeOk(input[0], input[1])) })),
  ...statsCases.map(([stats, month]) => ({ fn: 'storeStatsBody', input: { stats, month }, expect: storeStatsBody(stats, month) })),
  ...statsCases.map(([, month]) => ({ fn: 'storeStatsTitle', input: month, expect: storeStatsTitle(month) })),
  ...statsInstants.map((iso) => ({ fn: 'statsMonthFor', input: iso, expect: statsMonthFor(iso) })),
  ...['2026-01', '2026-12', '1999-07', '2026-00', '2026-1', 'x'].map((m) => ({ fn: 'statsMonthName', input: m, expect: statsMonthName(m) })),
  ...storeSettings.map((input) => ({ fn: 'storeSetup', input, expect: String(storeSetup(input)) })),
  ...dobCases,
  ...htmlCases.map((c) => ({ fn: 'mailHtml', input: c, expect: mailHtmlFor(c.b, c.title, c.body, c.link, c.label, c.footer) })),
  // photos at the size they're shown (photoSizes.ts; Photos.cs): only our media route's listing photos and stores' pictures,
  // at the smallest width that covers the space; anything else as it is
  ...[['https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg', 240], ['https://tyrebiter.com.au/media/lot-photos/12/f4a0.JPEG', 1], ['https://tyrebiter.com.au/media/store-images/3/logo.png', 9999],
    ['/media/lot-photos/12/f4a0.webp', 641], ['https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg', 0], ['https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg', -5],
    ['https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg', 240], ['https://tyrebiter.com.au/media/lot-photos/insides/7c4e/small.jpg', 240],
    ['https://tyrebiter.com.au/media/ad-banners/x.jpg', 240], ['https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg?width=320', 240],
    ['https://tyrebiter.com.au/media/lot-photos/12/f4a0.gif', 240], ['https://photos.example/storage/lot-photos/12/f4a0.jpg', 240], ['', 240]]
    .map(([url, pixels]) => ({ fn: 'sizedPhoto', input: { url, pixels }, expect: sizedPhoto(url, pixels) })),
  // an email's cards after its first paragraph (Listings you might like by email, migration 135)
  ...cardSets.flatMap((cards) => [suggestEmailBody(), 'One paragraph only', 'First\nline two\n\nRest <here>\n\nmore'].map((body) => {
    const c = { b: business, title: 'Listings you might like: Ranger and 5 more', body, link: 'https://tyrebiter.com.au/', label: 'See more you might like', footer: '<a href="m">Manage</a>', cards };
    return { fn: 'mailHtml', input: c, expect: mailHtmlFor(c.b, c.title, c.body, c.link, c.label, c.footer, mailCards({ cards })) };
  })),
  ...suggestLots.map((l) => ({ fn: 'suggestEmailLine', input: l, expect: suggestEmailLine(l) })),
  ...suggestSets.map((lots) => ({ fn: 'suggestEmailTitle', input: lots, expect: suggestEmailTitle(lots) })),
  ...suggestSets.map((lots) => ({ fn: 'suggestEmailCards', input: lots, expect: suggestEmailCards(lots) })),
  { fn: 'suggestEmailBody', input: null, expect: suggestEmailBody() },
  ...suggestSets.map((lots) => ({ fn: 'suggestEmailBody', input: lots, expect: suggestEmailBody(lots) })),
  ...discoverPicks.map((p) => ({ fn: 'discoverEmailTitle', input: p, expect: discoverEmailTitle(p) })),
  ...discoverPicks.map((p) => ({ fn: 'discoverEmailBody', input: p, expect: discoverEmailBody(p) })),
  ...discoverPicks.map((p) => ({ fn: 'discoverEmailCards', input: p, expect: discoverEmailCards(p) })),
  ...outboxRows.flatMap((row) => [business, placeholderBusiness].map((b) => ({ fn: 'outboxMail', input: { b, row }, expect: mailFor(b, row, signer) }))),
  ...outboxRows.flatMap((row) => [business, placeholderBusiness].map((b) => ({ fn: 'outboxSms', input: { b, row }, expect: smsText(b, row, signer) }))),
  // a page's text asks for its problem's code back, only when replies can come back (migration 103)
  ...['4821', '0007', 4821, '48213', ' 4821', '482', '', null, '48a1', '\uff14\uff18\uff12\uff11', { x: 1 }].flatMap((reply_code, i) => [true, false].map((replies) => {
    const row = { id: 500 + i, user_id: 'u' + i, channel: 'sms', to_addr: '0491570151', kind: 'health', title: 'Site problem: The auction clock has stopped', body: bodies[0],
      link: i % 3 ? '/admin/on-call' : null, meta: reply_code === null ? {} : { reply_code } };
    return { fn: 'outboxSms', input: { b: business, row, replies }, expect: smsText(business, row, signer, replies) };
  })),
  ...partnersFor.flatMap((partner) => [true, false].map((withVehicle) => ({ fn: 'consentText', input: { partner, withVehicle }, expect: consentText(partner, withVehicle) }))),
  ...addresses.map((input) => ({ fn: 'webUrl', input, expect: href(input) })),
  ...relatives.map(([x, base]) => ({ fn: 'webUrlBase', input: { x, base }, expect: href(x, base) })),
  ...adLinks.map((input) => ({ fn: 'adLinkOk', input, expect: String(adLinkOk(input)) })),
  ...adLinks.flatMap((link) => ['home', 'lot', 'native'].map((spot) => ({ fn: 'withUtm', input: { link, spot }, expect: withUtm(link, spot) }))),
  ...adLinks.flatMap((link) => adSpots.map((spot) => ({ fn: 'adTarget', input: { link, spot, site: 'https://tyrebiter.com.au' }, expect: adTarget(link, spot, 'https://tyrebiter.com.au') }))),
  ...templates.flatMap((template) => goQueries.map((query) => {
    const r = referralTarget(template, new URLSearchParams(query));
    return { fn: 'referralTarget', input: { template, query }, expect: { lot: r.lot, source: r.source, target: r.target, href: href(r.target) } };
  })),
  // who someone can book with (migration 160), by where it is and what kind of thing it is
  ...[[null, null], ['QLD', 'cars'], ['qld', 'boats'], ['WA', 'cars'], ['', 'trucks'], ['NT', null]].flatMap(([state, category]) => ['inspection', 'mechanic'].map((kind) => {
    const partners = [{ kind: 'inspection', slug: 'a', referral_url: 'https://a.example', states: ['QLD', 'NSW'], categories: ['cars'] }, { kind: 'inspection', slug: 'b', referral_url: 'https://b.example', states: [], categories: [], active: true },
      { kind: 'inspection', slug: 'c', referral_url: null }, { kind: 'inspection', slug: 'd', referral_url: '', states: null }, { kind: 'inspection', slug: 'e', referral_url: 'https://e.example', active: false }, { kind: 'mechanic', slug: 'f', referral_url: 'https://f.example', states: ['WA'] }, { kind: 'finance', slug: 'g', referral_url: 'https://g.example' }];
    return { fn: 'bookingFor', input: { partners, kind, state, category }, expect: bookingFor(partners, kind, state, category).map((p) => p.slug) };
  })),
  // from a listing (migration 160): what it shows of itself, for the company someone books an inspection of it with
  ...['https://looks.example/book?rego={plate}&state={state}&where={suburb}&pc={postcode}&car={year}+{make}+{model}&from={listing}&id={lot}', 'https://garage.example/{state}/{suburb}?x={amount}'].flatMap((template) => ['', 'lot=10842&src=inspections', 'lot=9&make=Ford&model=Ranger&year=2020&postcode=4350', 'postcode=x&make=%3Cb%3E']
    .flatMap((query) => [null, {}, { make: 'Land Rover', model: 'Range Rover <Sport>', year: 2016, suburb: "O'Connor", state: 'WA', postcode: '6163', rego_plate: '1ABC 234', address: 'https://www.tyrebiter.com.au/lot/10842' }, { make: '', model: null, year: null, suburb: 'x'.repeat(60), rego_plate: '' }].map((listing) => {
      const r = referralTarget(template, new URLSearchParams(query), listing);
      return { fn: 'referralTarget', input: { template, query, listing }, expect: { lot: r.lot, source: r.source, target: r.target, href: href(r.target) } };
    }))),
  ...creatorCodes.flatMap((code) => creatorTos.map((to) => {
    const clean = cleanCode(code), ok = isCode(clean), page = safePath(to, '/');
    return { fn: 'creatorLink', input: { code, to }, expect: { clean, ok, path: ok ? landingPath(page, clean) : page } };
  })),
  ...estimateCases,
  ...clicks.map(([ua, purposes]) => ({ fn: 'personClicked', input: { ua, purposes }, expect: String(personClicked(ua, purposes)) })),
  ...urls.map((input) => ({ fn: 'hostOf', input, expect: hostOf(input) })),
  ...sourcesIn.map((input) => ({ fn: 'classifySource', input, expect: classifySource(input) })),
  ...agents.flatMap((ua) => [null, 'ios', 'android'].map((app) => ({ fn: 'deviceOf', input: { ua, app }, expect: deviceOf(ua, app) }))),
  ...agents.map((input) => ({ fn: 'isBot', input, expect: String(isBot(input)) })),
  ...agents.map((input) => ({ fn: 'isAppAgent', input, expect: String(isAppAgent(input)) })),
  ...agents.map((input) => ({ fn: 'browserOf', input, expect: browserOf(input) })),
  ...trafficPaths.map((input) => ({ fn: 'cleanPath', input, expect: cleanPath(input) })),
  ...trafficPaths.filter((p) => typeof p === 'string').map((input) => ({ fn: 'pageOf', input, expect: pageOf(input) })),
  ...ips.map((input) => ({ fn: 'ipKey', input, expect: ipKey(input) })),
  ...regions.map(([c, r]) => ({ fn: 'regionOf', input: { country: c, region: r }, expect: regionOf(c, r) })),
  ...queries.map((input) => ({ fn: 'cleanQuery', input, expect: cleanQuery(input) })),
  ...texts.map((input) => ({ fn: 'scrub', input, expect: scrub(input) })),
  ...[...texts, "update profiles set full_name = 'Pat Smith' where id = 7", "select 'it''s' || name from stores", "select * from lots where title = 'cut off half w", 'lock table max_bids', "", "'"].map((input) => ({ fn: 'scrubSql', input, expect: scrubSql(input) })),
  ...texts.map((input) => ({ fn: 'scrub100', input, expect: scrub(input, 100) })),
  ...stacks.map((input) => ({ fn: 'scrubStack', input, expect: scrubStack(input) })),
  ...routes.map((input) => ({ fn: 'routeOf', input, expect: routeOf(input) })),
  ...texts.filter((t) => typeof t === 'string').map((input) => ({ fn: 'normalise', input, expect: normalise(input) })),
  ...['', 'abc', 'abd', 'Ölaf ' + ch(0xd83d, 0xde97), 'x'.repeat(1000)].map((input) => ({ fn: 'hash', input, expect: hash(input) })),
  ...texts.filter((t) => typeof t === 'string').flatMap((m) => [['web', 'TypeError', '/lot/1'], ['server', '', '/sell?x=1']].map(([source, name, route]) =>
    ({ fn: 'fingerprint', input: { source, name, message: m, route }, expect: fingerprint(source, name, m, route) }))),
  ...noises.map(([f, source]) => ({ fn: 'isNoise', input: { ...f, source }, expect: String(isNoise(f, source)) })),
  ...pictures.map((a) => { const r = imageInfo(Uint8Array.from(a)); return { fn: 'imageInfo', input: b64(a), expect: r ? `${r.kind}:${r.width}:${r.height}` : null }; }),
  ...reads.map((input) => ({ fn: 'parseQuery', input, expect: parseQuery(input) })),
  ...titles.map((title) => ({ fn: 'readTitle', input: { title, year: 2026 }, expect: readTitle(title, 2026) })),
  ...suggestions.map((input) => ({ fn: 'suggest', input, expect: suggest(input.text, input.counts ? someCounts : null, input.limit) })),
  ...weeks.map((input) => ({ fn: 'weekTag', input, expect: weekTag(new Date(input)) })),
  ...closings.flatMap((when) => closeStates.map((state) => ({ fn: 'closeLabel', input: { when, state }, expect: closeLabel(when, state) }))),
  ...[0, 1, 2, 8].map((input) => ({ fn: 'newsletterTitle', input, expect: newsletterTitle(input, true) })),
  ...mails.flatMap(([fresh, ending]) => mailSites.map((siteUrl) => ({ fn: 'newsletterBody', input: { fresh, ending, siteUrl },
    expect: newsletterBody(fresh, ending, { fees: DEFAULT_FEES, siteUrl, market: true }) }))),
  ...paperTexts.flatMap((text) => [[10, false], [22, true], [9, false], [8.5, true]].map(([size, bold]) => ({ fn: 'paperWidth', input: { text, size, bold }, expect: String(widthOf(text, size, bold)) }))),
  ...paperUnsafe.map((input) => ({ fn: 'paperSafe', input: input === undefined ? null : input, expect: safe(input === undefined ? null : input) })),
  ...paperDays.map((input) => ({ fn: 'paperDay', input, expect: paperDay(input) })),
  ...amounts.map((input) => ({ fn: 'aud', input, expect: aud(input) })),
  ...columns.map(([items, width]) => ({ fn: 'columnLines', input: { items, width }, expect: columnLines(items, width) })),
  ...wraps.map(([text, width, size]) => ({ fn: 'paperWrap', input: { text, width, size }, expect: wrapOf([text, width, size]) })),
  ...fees.flatMap((fee, i) => people.map((who, j) => ({ who, b: (i + j) % 2 ? shopDev : shop, earlier: (i + j) % 3 })).map(({ who, b, earlier }) => {
    const r = listingFeeInvoice(fee, who, earlier, b);
    return { fn: 'listingFeeInvoice', input: { fee, who, earlier, b }, expect: { filename: r.filename, ...paperOf(r.paper) } };
  })),
  ...receipts.flatMap((r, i) => [shop, shopDev].map((b) => {
    const x = gstReceipt(r, b);
    return { fn: 'gstReceipt', input: { r, b }, expect: { filename: x.filename, ...paperOf(x.paper) } };
  })),
  ...pays.flatMap((pay, i) => people.map((who, j) => ({ who, b: (i + j) % 2 ? shop : shopDev })).map(({ who, b }) => {
    const r = storeInvoice(pay, who, b);
    return { fn: 'storeInvoice', input: { pay, who, b }, expect: { filename: r.filename, ...paperOf(r.paper) } };
  })),
  ...adjustNotes.flatMap((n) => [shop, shopDev].map((b) => {
    const r = adjustmentNote(n, b);
    return { fn: 'adjustmentNote', input: { n, b }, expect: { filename: r.filename, ...paperOf(r.paper) } };
  })),
  ...charges.map((input) => ({ fn: 'chargeLine', input, expect: chargeLine(input) })),
  ...serviceDocs.flatMap((d) => [shop, shopDev].map((b) => {
    const r = serviceInvoice(d, b);
    return { fn: 'serviceInvoice', input: { d, b }, expect: { filename: r.filename, ...paperOf(r.paper) } };
  })),
  ...estimates.map((states) => ({ fn: 'estimateChoices', input: { states }, expect: estimateChoices(states) })),
  ...[[1, 1], [1, 2], [1, 3], [1, 4], [2, 4], [0, 0], [2, 7], [4, 9], [8, 12], [12, 20], [3, null], [null, null], [5, 2]].map(([from, to]) => ({ fn: 'estimateTime', input: { from, to }, expect: estimateTime(from == null && to == null ? null : [from, to]) })),
  ...courierOptions.map((input) => ({ fn: 'courierOption', input, expect: courierOption(input) })),
  ...offerSumCases.map(([o, price]) => ({ fn: 'offerSums', input: { o, price }, expect: offerSums(o, price) })),
  ...financeCases.map(([o, price, c]) => ({ fn: 'financeView', input: { o, price, c }, expect: financeView({ ...o, sums: offerSums(o, price) }, c) })),
  ...specialCases.map(([o, c]) => ({ fn: 'specialView', input: { o, c }, expect: specialView(o, c) })),
  ...[[640, 640], [640, 641], [639, 400], [1920, 640], [1921, 640], [1200, 628]].map(([w, h]) => ({ fn: 'offerPictureOk', input: { w, h }, expect: String(offerPictureOk(w, h)) })),
  ...reportDocs.map(([r, at, said]) => ({ fn: 'reportSections', input: { r, at, said: said ?? null }, expect: { sections: reportSections(r, at, said), foot: reportFoot(at) } })),
  ...reportDocs.filter(([r, at]) => r && at).flatMap(([content, at, said], i) => [{ ref: 'VS-00012', what: i ? 'VIN 6G1EXAMPLE9999999' : SAMPLE_REPORT.what, at, content, said: said ?? null }].map((r) => {
    const b = i % 2 ? shop : shopDev, x = reportPaper(r, b);
    return { fn: 'reportPaper', input: { r, b }, expect: { filename: x.filename, ...paperOf(x.paper) } };
  })),
  // month-end (monthReport(); Words/MonthEnd.cs): a full month beside the one before, the first there is, cash and accruals, money
  // to get back, one of each thing, nothing at all, and what came in late
  ...monthDocs.map((d) => ({ fn: 'monthReport', input: d, expect: monthReport(d) })),
  ...[0, 5, -5, 1234.5, -0.004, 0.005, 1234567.89, -1000, 0.1 + 0.2].map((n) => ({ fn: 'bookMoney', input: n, expect: `${bookMoney(n)}|${bookSide(n)}|${bookChange(n, 5)}` })),
  ...[['2026-11-30', '2026-11-01', '2026-11'], ['2027-02-28', '2026-12-01', '2027-01'], ['2026-12-31', '2026-10-01', '2026-12']].map(([to, from, m]) => ({ fn: 'monthWords', input: { to, from, m }, expect: [bookDay(to), basPeriod(from, to), monthStep(m, -1), monthStep(m, 1)].join('|') })),
  ...payWays.map(([payBy, brand, last4]) => ({ fn: 'methodWords', input: { payBy, brand, last4 }, expect: `${methodWords(payBy, brand, last4)}|${methodLabel(payBy, brand, last4)}` })),
  ...billDays.flatMap((input) => [false, true].map((weekday) => ({ fn: 'billingDate', input: { day: input, weekday }, expect: billingDate(input, weekday) }))),
  ...invoiceDocs.flatMap((doc, i) => billBanks.map((bank, j) => {
    const b = (i + j) % 2 ? shop : shopDev;
    const r = accountInvoice(doc, bank, b);
    return { fn: 'accountInvoice', input: { doc, bank, b }, expect: { filename: r.filename, ...paperOf(r.paper) } };
  })),
  // the clock's last jobs: SEO, the numbers, insights and the briefing, Site health, Claude Code's progress
  ...clockCases(),
  // signing in and joining: the email, code and creator code checks, the join form, the words' blanks, the QR code
  ...authCases(),
  // admin: the admin log, every setting's checks, Site health's messages, Ask Claude, Claude Code's brief by host
  ...adminCases(),
];

const file = new URL('../tests/Tyrebiter.Api.Tests/words.cases.json', import.meta.url);
const text = JSON.stringify({ commentMax: COMMENT_MAX, someCounts, cases }, null, 1) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${file.pathname} is out of date: run node --experimental-strip-types api/tools/export-words.mjs`); process.exit(1); }
} else {
  fs.writeFileSync(file, text);
  console.log(`${cases.length} cases`);
}
