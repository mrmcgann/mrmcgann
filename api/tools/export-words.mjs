// node --experimental-strip-types --no-warnings api/tools/export-words.mjs [--check]
// The website's other words the API says too, as cases the C# tests check (api/tests/Tyrebiter.Api.Tests/
// words.cases.json): the member name and feedback checks, a saved search's name, the long date and the message telling
// a buyer to pay the seller. Each is written in C# (api/src/Tyrebiter.Api/Words/Words.cs); these cases keep it the
// website's, word for word.
import fs from 'node:fs';
import { memberNameProblem, commentProblem, COMMENT_MAX } from '../../src/lib/feedback.ts';
import { describe } from '../../src/lib/search.ts';
import { dateLong } from '../../src/lib/format.ts';
import { buyerWonDirectLine } from '../../src/lib/marketplace.ts';
import { safePath } from '../../src/lib/safePath.ts';
import { appConfig } from '../../src/lib/appConfig.ts';
import { cleanPlan, planName, optionsProblem, bandLabel, planFromMeta } from '../../src/lib/listingPlans.ts';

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
const filters = [{}, { cat: 'cars' }, { cat: 'cars', make: 'Toyota' }, { make: 'Toyota', model: 'HiLux' }, { cat: 'cars', make: 'Toyota', model: 'HiLux' },
  { cat: 'cheap' }, { cat: 'cars', type: 'ute' }, { cat: 'cars', type: 'mystery' }, { cat: 'boats', q: 'tinny' }, { ymin: '2015', ymax: '2015' },
  { ymin: '2010', ymax: '2018' }, { ymin: '2010' }, { ymax: '2005' }, { min: '5000', max: '30000' }, { max: '30000' }, { min: '1000' },
  { km: '150000' }, { hrs: '2500' }, { ccmin: '250', ccmax: '660' }, { ccmax: '660' }, { ccmin: '1000' }, { lams: '1' }, { lic: 'C' }, { lic: 'LR' },
  { berths: '4' }, { lenmin: '4.5', lenmax: '6' }, { lenmax: '5.2' }, { lenmin: '3' }, { fuel: 'diesel' }, { fuel: 'steam' }, { trans: 'manual' },
  { drive: '4WD' }, { state: 'QLD' }, { seller: 'private' }, { seller: 'business' }, { rego: 'registered' }, { rego: 'unregistered' }, { runs: 'drives' },
  { inspected: '1' }, { wo: 'writeoff' }, { wo: 'clear' }, { how: 'live' }, { sale: '12' }, { nores: '1' }, { buynow: '1' }, { ending: 'today' },
  { ending: 'never' }, { grade: 'A' }, { grade: 'C' }, { q: 'bull bar' },
  { cat: 'motorbikes', make: 'Honda', ymin: '2018', max: '12000', lams: '1', state: 'NSW', nores: '1', ending: '1h', q: 'CBR' }];
const dates = ['2026-12-18T09:00:00Z', '2026-12-31T14:30:00Z', '2027-01-01T13:59:59Z', '2027-06-15T00:00:00+10:00', null];
const won = [['2018 Toyota HiLux', 20000, '2026-12-18T09:00:00Z'], ['Alloy bull bar, new', 450.5, null], ['Quintrex 420 Hornet tinny', 3000, '2027-01-04T06:00:00Z']];

// paths after paying (the balance's "back"): our own site only, read the way browsers read them
const paths = ['/account/balance', '  /account/balance?x=1#top  ', '/sell/new?step=3', '//evil.example/x', '/\\evil.example', 'https://evil.example/', 'account', '', null,
  '/a/b/../c', '/a/./b/.', '/a/b/..', '/..', '/a/%2E%2e/b', '/a/.%2E', '/%2e', '/a b?c d#e f', '/a"b?c"d#e"f', "/x?it's#it's", '/q?a<b>c', '/p{x}`y`',
  '/a^b|c[d]', '/' + ch(0xe9) + '?' + ch(0xe9) + '#' + ch(0xe9), '/a' + ch(0x7f) + 'b', '/tab' + ch(9) + 'x', '/nl' + ch(10), '/a?', '/a#', '/a?#', '/x?y?z#w#v',
  '/emoji-' + ch(0xd83d, 0xde97), '/lone-' + ch(0xd83d) + '-x'];

// the apps' settings (/api/app/config) from sample settings: the marketplace as it runs, the agent model, nothing set,
// and odd values (the way JavaScript reads them)
const weekly = { open_day: 1, close_day: 4, open_time: '11:00', close_time: '20:00', auctioneer: '', gap_seconds: 0, weeks_ahead: 4 };
const sellingNow = { model: 'platform', parts: { extras: { feature: 2.83, subtitle: 0.45, highlight: 0.81 }, packages: { basic: 0, premium: 3.24, standard: 0.81 }, categories: ['car-parts', 'car-stereos'], success_cap: 409, success_rate: 0.099 },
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
  iosStore: 'https://apps.apple.com/au/app/tyrebiter/id1', androidStore: '' };
const envDev = { siteUrl: 'http://localhost:3000', phone: '[1300 XXX XXX]', supportEmail: 'help@tyrebiter.com.au', legalName: '[Company name Pty Ltd]', abn: '[ABN]', testMode: true, stripe: false, sms: false, iosStore: null, androidStore: null };
const configs = [[settingsNow, envLive], [settingsAgent, envDev], [{}, envDev], [settingsOdd, envLive], [settingsWeek, envDev]];

// listing packages and extras: what a plan is (cleanPlan), its name, the seller's own choices, and the price bands
const plans = [null, {}, 'x', [1], { package: 'premium', extras: ['feature', 'subtitle', 'highlight'] }, { package: 'standard', extras: ['highlight', 'subtitle', 'feature', 'feature', 'bogus'] },
  { package: 'PREMIUM' }, { package: 1 }, { extras: 'feature' }, { package: 'basic', extras: [1, null, 'feature', 'highlight', 'highlight'] }, { package: 'standard', extras: ['subtitle'] }];
const options = [{}, { run_days: '7' }, { run_days: 7.5 }, { run_days: 1 }, { run_days: 31 }, { run_days: '' }, { run_days: null }, { end_hour: '23' }, { end_hour: 24 }, { end_hour: -1 },
  { end_hour: 'x' }, { subtitle: 'a'.repeat(70) }, { subtitle: 'a'.repeat(71) }, { subtitle: '  lots   of   space  ' }, { subtitle: 'call 0412 345 678' }, { subtitle: 'see example.com' },
  { subtitle: 12345678 }, { run_days: true }, { run_days: [7] }, { end_hour: [] }, { run_days: '2', end_hour: '0', subtitle: 'One owner, logbooks' }];
const sellings = [{}, { package_bands: [10000, 50000] }, { package_bands: ['', null] }, { package_bands: 'x' }, { package_bands: [7500.5, 30000] }];
const metas = [null, '', 'not json', '{"package":"standard","extras":["highlight"]}', 'null', '[1]', '"premium"', '{"package":"premium","extras":["feature"]}'];

const cases = [
  ...names.map((input) => ({ fn: 'memberNameProblem', input, expect: memberNameProblem(input) })),
  ...comments.map((input) => ({ fn: 'commentProblem', input, expect: commentProblem(input) })),
  ...filters.map((input) => ({ fn: 'describe', input, expect: describe(input) })),
  ...dates.map((input) => ({ fn: 'dateLong', input, expect: dateLong(input) })),
  ...won.map(([title, price, due]) => ({ fn: 'buyerWonDirectLine', input: { title, price, due }, expect: buyerWonDirectLine(title, price, due) })),
  ...paths.map((input) => ({ fn: 'safePath', input, expect: safePath(input) })),
  ...paths.slice(0, 6).map((input) => ({ fn: 'safePathBalance', input, expect: safePath(input, '/account/balance') })),
  ...configs.map(([settings, env]) => ({ fn: 'appConfig', input: { settings, env }, expect: appConfig(settings, env) })),
  ...plans.map((input) => ({ fn: 'cleanPlan', input, expect: JSON.stringify(cleanPlan(input)) })),
  ...plans.map((input) => ({ fn: 'planName', input, expect: planName(input) })),
  ...options.map((input) => ({ fn: 'optionsProblem', input, expect: optionsProblem(input) })),
  ...sellings.flatMap((selling) => [0, 1, 2, 3, 5].map((band) => ({ fn: 'bandLabel', input: { band, selling }, expect: bandLabel(band, selling) }))),
  ...metas.map((input) => ({ fn: 'planFromMeta', input, expect: JSON.stringify(planFromMeta(input)) })),
];

const file = new URL('../tests/Tyrebiter.Api.Tests/words.cases.json', import.meta.url);
const text = JSON.stringify({ commentMax: COMMENT_MAX, cases }, null, 1) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${file.pathname} is out of date: run node --experimental-strip-types api/tools/export-words.mjs`); process.exit(1); }
} else {
  fs.writeFileSync(file, text);
  console.log(`${cases.length} cases`);
}
