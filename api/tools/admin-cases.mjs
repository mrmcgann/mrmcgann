// Admin's rules (src/lib/adminWords.ts, askWords.ts, claudeBrief.ts, redact.ts), as cases the C# tests check against
// AdminWords.cs, AskWords.cs and ClaudeBrief.cs: the admin log, every setting's checks, Site health's messages, Ask
// Claude's prompt, steps and conversation, and Claude Code's brief on each host. Imported by export-words.mjs.
import { auditDetail } from '../../src/lib/redact.ts';
import { auditTarget, cleanSetting, clockRunMessage, errorStatusMessage, healthSettings, letGoMessage, retryMessage, runMessage } from '../../src/lib/adminWords.ts';
import { askMessages, askSystem, capText, cutText, stepText } from '../../src/lib/askWords.ts';
import { asData, checkFacts, errorFacts, fillWords, issueBody, issueTitle, readablePath, replyBody, sensitiveFiles } from '../../src/lib/claudeBrief.ts';
import { adImageProblem, adjustAmount, adjustProblem, banNote, banNotice, bannerInput, bannerSave, campaignInput, bidsRemovedNote, extendedNote, correctedNote, correctionInput, creatorInput, creatorMember, creatorPaidNotice,
  givePlan, givenNote, leadPatch, likeExact, listingNumber, memberChange, memberEmail, partnerInput, partnerProblem, refundedNote, feeRefundNote, reportNotice, staffReason, topupNote, topupProblem,
  topupReceived, withdrawalProblem, withdrawnNote } from '../../src/lib/adminActions.ts';
import { bannerProblem, stripGif } from '../../src/lib/ads.ts';
import { toCsv } from '../../src/lib/csv.ts';

const ch = (...codes) => String.fromCharCode(...codes);
const car = ch(0xd83d, 0xde97);

const audits = [
  {}, null, [1, 2], 'text', { password: 'hunter2', Token: 'x', apiKey: 'k', api_key: 'k', privateKey: 'p', bsb: '123', accountNo: '1', cardLast4: '4242', cvv: '1', dob: '1990', birthday: 'x',
    licence_number: 'x', license_number: 'y', signature: [1], code: '123456', creatorCode: 'x', secret: 's', passwd: 'p' },
  { note: 'a'.repeat(200), long: 'a'.repeat(201), emoji: car.repeat(150), edge: 'a'.repeat(199) + car, odd: 'x' + ch(0xd800) + 'y', tail: 'a'.repeat(200) + ch(0xdc00) },
  { n: 1.5, b: true, z: null, list: [1, 2, 3], empty: [], nested: { lotId: 7, password: 'x', deeper: { a: 1 }, list: ['a'] }, o: {} },
  { b: 1, 2: 'two', a: 2, 1: 'one', '01': 'x', 4294967294: 'big', 4294967295: 'not' },
  Object.fromEntries(Array.from({ length: 35 }, (_, i) => [`k${i}`, i])),
  { 'ſecret': 'long s', 'TOKEN_ID': 1, 'K': 'kelvin' },
  // a note about a member (migration 129): its words never go into the log, what was done and why do
  { do: 'add', userId: 'a1290000-0000-0000-0000-000000000001', noteText: 'Called about the refund', pin: true },
  { do: 'remove', userId: 'a1290000-0000-0000-0000-000000000001', noteId: 7, why: 'Wrote it on the wrong member', note_text: 'x', NOTETEXT: 'y' },
];

const partners = [
  {}, null, { kind: 'bank' }, { kind: 'finance' }, { kind: 'finance', name: 'Acme', slug: 'Acme' }, { kind: 'finance', name: ' ', slug: 'acme' }, { kind: 'finance', name: 'Acme', slug: 'a' },
  { kind: 'finance', name: ' Acme Finance ', slug: 'acme-finance', licence: ' ACL 123456 ', blurb: 'Car loans', rate_from: '7.49', comparison_rate: '8.12', comparison_basis: '$30,000 secured loan over 5 years',
    establishment_fee: '395', monthly_fee: '8', min_amount: '5000', max_amount: '150000', min_term_months: '12', max_term_months: '84', sort: '2', referral_url: 'https://acme.example/apply?amount={amount}',
    commission_note: 'We receive up to $1,500 if your loan settles.', active: true, sponsored: 'true', accepts_leads: false, sample: true, lead_email: ' Leads@Acme.Example ', contact_name: 'Jo', notes: 'Agreement signed' },
  { kind: 'finance', name: 'Acme', slug: 'acme', rate_from: '7.49' }, { kind: 'finance', name: 'Acme', slug: 'acme', comparison_rate: '8.1' },
  { kind: 'finance', name: 'Acme', slug: 'acme', rate_from: '$7.49' }, { kind: 'finance', name: 'Acme', slug: 'acme', min_term_months: '12.5' }, { kind: 'finance', name: 'Acme', slug: 'acme', sort: 'first' },
  { kind: 'finance', name: 'Acme', slug: 'acme', sort: '' }, { kind: 'finance', name: 'Acme', slug: 'acme', sort: 3 }, { kind: 'finance', name: 'Acme', slug: 'acme', max_amount: '1e5', price_from: ' 249 ' },
  { kind: 'finance', name: 'Acme', slug: 'acme', active: true }, { kind: 'insurance', name: 'Acme', slug: 'acme', active: true, licence: 'AFSL 1' },
  { kind: 'warranty', name: 'Acme', slug: 'acme', active: true }, { kind: 'inspection', name: 'Acme', slug: 'acme', active: true }, { kind: 'mechanic', name: 'Acme', slug: 'acme', active: true, commission_note: 'x' }, { kind: 'transport', name: 'Acme', slug: 'acme', active: true, commission_note: 'x' },
  { kind: 'insurance', name: 'Ins', slug: 'ins', features: { excess_from: ' 600 ', roadside: 'Included', hire_car: '', unknown: 'x', agreed_value: car.repeat(120) } },
  { kind: 'insurance', name: 'Ins', slug: 'ins', features: { excess_from: 'six hundred' } }, { kind: 'insurance', name: 'Ins', slug: 'ins', features: null }, { kind: 'insurance', name: 'Ins', slug: 'ins', features: [1] },
  { kind: 'warranty', name: 'War', slug: 'war', features: { terms: '3 years', claim_limit: 5000, excess: '', age_limit: ' Under 10 years ' } }, { kind: 'transport', name: 'Tow', slug: 'tow', features: { terms: 'x' } },
  // booked on their own site (migration 160): where to, the states they work in and what they look at
  { kind: 'inspection', name: 'Looks', slug: 'looks', active: true, commission_note: 'We receive $20 a booking.', referral_url: 'https://looks.example/book?rego={plate}', price_from: '289', turnaround: 'The same day', states: ['WA', 'QLD', 'QLD'], categories: ['trucks', 'cars'], features: { checks: '180 points', drive: 'Yes', excess: '1' } },
  { kind: 'mechanic', name: 'Garage', slug: 'garage', states: [], categories: '', features: { checks: 'x' } }, { kind: 'mechanic', name: 'Garage', slug: 'garage', states: ['qld'] }, { kind: 'mechanic', name: 'Garage', slug: 'garage', states: 'QLD' },
  { kind: 'inspection', name: 'Looks', slug: 'looks', states: ['QLD'], categories: ['boats'] }, { kind: 'inspection', name: 'Looks', slug: 'looks', categories: [7] }, { kind: 'finance', name: 'Acme', slug: 'acme', states: ['nowhere'], categories: ['nothing'] },
  { kind: 'finance', name: 'Acme', slug: 'acme', pds_url: 'http://acme.example/pds' }, { kind: 'finance', name: 'Acme', slug: 'acme', tmd_url: 'javascript:alert(1)' }, { kind: 'finance', name: 'Acme', slug: 'acme', privacy_url: 'https://acme.example/privacy' },
  { kind: 'finance', name: 'Acme', slug: 'acme', lead_email: 'not an email' }, { kind: 'finance', name: 'Acme', slug: 'acme', lead_email: '' }, { kind: 'finance', name: car.repeat(70), slug: 'acme', blurb: car.repeat(1100) },
  { kind: 'finance', name: 'Acme', slug: 'acme', partnerId: '0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11' }, { kind: 'finance', name: 'Acme', slug: 'acme', partnerId: 7 }, { kind: 'finance', name: 'Acme', slug: 'acme', partnerId: '' },
  { kind: 'finance', name: 7, slug: 'acme', licence: 12, rate_from: 7, comparison_rate: 8, comparison_basis: 9 }, { kind: 'finance', name: 'Acme', slug: 'acme', rate_from: 'Infinity', comparison_rate: '8' },
];

const LOT = { category: 'cars', kind: 'ute', title: '2015 Mazda BT-50 XTR', take: 'Dual cab, towbar, serviced on time. Some scratches on the tray.', make: 'Mazda', model: 'BT-50', variant: 'XTR', year: 2015,
  odometer: 180000, transmission: 'Automatic', fuel: 'Diesel', colour: 'White', registration: 'registered', rego_plate: 'ABC123', rego_state: 'NSW', rego_expiry: '2027-03-01', suburb: 'Penrith', state: 'NSW',
  postcode: '2750', start_price: 15000, run_days: 7, end_hour: 19, pickup: 'allowed', shipping: [], pay_methods: ['bank'] };
const PART = { category: 'car-parts', kind: 'bull-bars', title: 'Steel bull bar', take: 'Fits a 2018 HiLux. Light scratches, all brackets included.', condition: 'used', make: 'Toyota', model: 'HiLux',
  suburb: 'Penrith', state: 'NSW', postcode: '2750', start_price: 300 };
const corrections = [
  [LOT, {}], [LOT, null], [LOT, { changes: { odometer: '182000' } }], [LOT, { changes: { odometer: '182000' }, note: 'Seller rang to say the odometer reads 182,000 km' }],
  [LOT, { changes: { odometer: '180000', title: '2015 Mazda BT-50 XTR' }, note: 'Nothing really changed' }], [LOT, { changes: { odometer: 182000 }, note: 'A number, not text' }],
  [LOT, { changes: { title: 'Call 0400 000 000 for a deal' }, note: 'The seller asked for this' }], [LOT, { changes: { title: 'Ute' }, note: 'The seller asked for this' }],
  [LOT, { changes: { description: 'Dual cab, towbar, serviced on time. New tyres in November.', colour: ' Silver ' }, note: 'Seller emailed about the tyres' }],
  [LOT, { changes: { registration: 'unregistered' }, note: 'The seller cancelled the registration' }], [LOT, { changes: { registration: 'sold' }, note: 'Not one of the choices' }],
  [LOT, { changes: { lams: 'maybe' }, note: 'Not one of the choices' }], [LOT, { changes: { rego_plate: ' xyz 789 ' }, note: 'New plates on it now' }],
  [LOT, { changes: { year: '1850' }, note: 'A typo in the year' }], [LOT, { changes: { odometer: 'lots' }, note: 'A typo in the odometer' }],
  [LOT, { changes: { suburb: 'Parramatta', postcode: '2150' }, note: 'It moved to their other place' }], [LOT, { changes: { postcode: '215' }, note: 'A short postcode' }],
  [LOT, { changes: { start_price: '1', category: 'trucks', state: 'QLD', run_days: '30', constructor: 'x' }, note: 'Things staff never correct' }],
  [LOT, { changes: { subtitle: 'One owner', make: 'Mazda ', variant: '' }, note: 'Seller asked for a subtitle' }],
  [PART, { changes: { condition: 'new' }, note: 'It was new, not used' }], [PART, { changes: { condition: '' }, note: 'Condition cleared' }],
  [PART, { changes: { year: '2018', odometer: '5' }, note: 'Parts have no year' }], [{}, { changes: { title: 'Anything at all here' }, note: 'A listing with nothing' }],
];

const csvs = [
  [['a', 'b'], []], [['Listing', 'Title'], [['10432', 'Plain'], [null, undefined], ['=SUM(A1)', '+61400000000'], ['-5', '-x'], ['@cmd', '\tTab'], ['say "hi"', 'a,b'], ['line\nbreak', 'cr\rhere'], [7, -2.5], ['-', '1.5.2'], ['-0.5', '-.5']]],
  [['x'], [["'quoted"], ['\r'], ['==']]], [['emoji'], [[car + ',' + car]]],
];

const settings = [
  ['nope', {}], [7, {}], [null, null], ['__proto__', {}],
  ['security', { admin_mfa: true }], ['security', { admin_mfa: false }], ['security', { admin_mfa: 'true' }], ['security', { admin_mfa: true, x: 1 }], ['security', null], ['security', [true]], ['security', 'on'], ['security', {}],
  ['fees', {}], ['fees', null], ['fees', 'x'], ['fees', [1]], ['fees', { surcharge_rate: 0.015 }], ['fees', { surcharge_rate: '0' }], ['fees', { surcharge_rate: [] }], ['fees', { surcharge_rate: true }],
  ['fees', { late_interest_rate: -1 }], ['fees', { late_interest_rate: 20 }], ['fees', { late_interest_rate: '20.5' }], ['fees', { late_interest_rate: null }],
  ['fees', { pay_mode: 'hold' }], ['fees', { pay_mode: 'transfer' }], ['fees', { pay_mode: 'card' }], ['fees', { pay_mode: null }], ['fees', { pay_mode: ['deposit'] }],
  ['fees', { pay_mode: 'hold', hold_amount: 1000, hold_high: 5000, hold_high_from: 100000 }], ['fees', { pay_mode: 'hold', hold_amount: '100', hold_high: 100, hold_high_from: 1 }],
  ['fees', { pay_mode: 'hold', hold_amount: 1000, hold_high: 500, hold_high_from: 100000 }], ['fees', { hold_high: 10000 }], ['fees', { hold_high: 10000.01 }], ['fees', { hold_high: null }],
  ['fees', { premium_rate_high: 0.099, premium_tier: 40000 }], ['fees', { premium_rate_high: 0.31, premium_tier: 40000 }], ['fees', { premium_rate_high: 0.1 }], ['fees', { premium_tier: 40000 }],
  ['fees', { premium_rate_high: null, premium_tier: null }], ['fees', { premium_rate_high: 0, premium_tier: 999 }], ['fees', { premium_rate_high: '0.2', premium_tier: '1000' }],
  ['fees', { deposit_rate: 0.02 }], ['fees', { deposit_rate: 0.6 }], ['fees', { deposit_rate: null }], ['fees', { deposit_min: 49 }], ['fees', { deposit_min: 50 }],
  ['fees', { deposit_cap: 0 }], ['fees', { deposit_cap: 49 }], ['fees', { deposit_cap: 100, deposit_min: 200 }], ['fees', { deposit_cap: 100, deposit_min: null }], ['fees', { deposit_cap: '0' }], ['fees', { deposit_cap: null }],
  ['fees', { surcharge_rate: 0.1, late_interest_rate: 50 }],
  ['auction', { format: 'weekly' }], ['auction', { format: 'live' }], ['auction', { format: 'daily' }], ['auction', { format: null }], ['auction', {}], ['auction', { format: ['live'] }],
  ['selling', { after_auction_states: ['QLD', 'NSW'] }], ['selling', { after_auction_states: [] }], ['selling', { after_auction_states: ['VIC'] }], ['selling', { after_auction_states: 'QLD' }],
  ['selling', { after_auction_states: null }], ['selling', { after_auction_states: [['QLD']] }], ['selling', { after_auction_states: [null] }], ['selling', { model: 'platform' }],
  ['business', { qld_licence_expiry: '2028-06-30' }], ['business', { qld_licence_expiry: '30/06/2028' }], ['business', { qld_licence_expiry: '' }], ['business', { qld_licence_expiry: 0 }],
  ['business', { qld_licence_expiry: '٢٠٢٨-06-30' }], ['business', { qld_licence_expiry: '2028-06-30\n' }], ['business', { qld_licence_no: '3456789' }], ['business', { qld_licence_no: 'x'.repeat(41) }],
  ['business', { qld_licence_no: car.repeat(20) }], ['business', { qld_licence_no: car.repeat(21) }], ['business', { qld_licence_no: { a: 1 } }], ['business', { qld_licence_no: null }],
  ['terms', { buyer_version: '2026-12-17' }], ['finance', [1, 2]], ['newsletter', 'off'], ['insights', null], ['seo', { indexnow: false }],
  ['ads', { spots: { home: false }, placeholder: {}, contact: ' ads@tyrebiter.com.au ' }], ['ads', { spots: {}, placeholder: {} }], ['ads', {}], ['ads', null], ['ads', { spots: [], placeholder: {} }],
  ['ads', { spots: { moon: true }, placeholder: {} }], ['ads', { spots: { home: 'yes' }, placeholder: {} }], ['ads', { spots: {}, placeholder: {}, contact: 'not an email' }],
  ['ads', { spots: {}, placeholder: {}, contact: 'a@b.C' }], ['ads', { spots: {}, placeholder: {}, contact: 'a@b.c' }], ['ads', { spots: {}, placeholder: {}, contact: `${'a'.repeat(115)}@b.au` }],
  ['ads', { spots: {}, placeholder: {}, contact: 7 }], ['ads', { spots: { constructor: true }, placeholder: {} }], ['ads', { spots: { watch: false, home: true }, placeholder: { rail: false }, extra: 1 }],
];

const errorRow = (o) => ({ id: 12, source: 'server', name: 'TypeError', message: 'Cannot read x of undefined', stack: 'at a\nat b', path: '/lot/7', route: '/lot/[id]', count: 3,
  first_seen: '2026-12-17T01:00:00+00:00', last_seen: '2026-12-17T02:00:00+00:00', release: 'abc1234', context: { method: 'GET', kind: 'render' }, ...o });
const errors = [errorRow({}), errorRow({ source: 'web', name: null, route: null, path: null, count: 1, release: null, context: null, stack: null }), errorRow({ source: 'clock', context: {} }),
  errorRow({ source: 'app', path: '/lot/[id]', context: { 2: 'b', 1: 'a', nested: { x: 1 }, list: [1, 2], nothing: null } }), errorRow({ source: 'constructor' }),
  errorRow({ message: 'See ```code``` and ~~~ and @someone and @-x and email a@b.c\r\nline' + ch(7, 0x1b) + ' end', name: 'Error' })];
const checks = [{ key: 'clock.running', area: 'Auction clock', status: 'fail', title: 'The clock has stopped', detail: 'No run for 8 minutes.', fix: 'Press Run the clock now.' },
  { key: 'db.size', area: 'Database', status: 'warn', title: 'Big', detail: null, fix: null }];
const tasks = ['Fix the bid button', 'x'.repeat(130), 'Watch ```this``` @claude', '', `emoji ${car.repeat(70)}`];

const steps = [['site_health', {}], ['error_detail', { id: 12 }], ['error_detail', {}], ['error_detail', null], ['error_detail', { id: null }], ['error_detail', { id: 'x' }], ['error_detail', { id: [1, 2] }],
  ['error_detail', { id: { a: 1 } }], ['error_detail', { id: 1.5 }], ['error_detail', { id: true }], ['clock_runs', { job: 'send' }], ['clock_runs', { job: 'process' }], ['clock_runs', {}],
  ['list_files', {}], ['list_files', { folder: '' }], ['list_files', { folder: 'api/src' }], ['list_files', { folder: 0 }], ['read_file', { path: 'CLAUDE.md' }], ['read_file', {}],
  ['suggest_quick_fix', { fix: 'run-clock' }], ['draft_claude_code_task', {}], ['mystery', {}], ['constructor', {}], ['toString', {}], ['', {}]];

const conversations = [undefined, null, 'x', [], [{ role: 'user', text: 'Why is the clock slow?' }], [{ role: 'assistant', text: 'Hi' }, { role: 'user', text: 'Q' }],
  [{ role: 'user', text: 'Q' }, { role: 'assistant', text: 'A' }], [null, 7, 'x', { role: 'system', text: 'x' }, { role: 'user', text: '  ' }, { role: 'user', text: 5 }, { role: 'user', text: 'real' }],
  Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` })), Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` })),
  [{ role: 'user', text: 'x'.repeat(8001) }], [{ role: 'user', text: 'x'.repeat(7999) + car }], [{ role: 'user', text: 'a' + ch(0xd800) + 'b' + ch(0xdc00) }],
  [{ role: 'user', text: ch(0xfeff) + ' ' }, { role: 'user', text: 'ok', extra: 1 }]];

const paths = ['src/lib/fees.ts', 'src/lib/format.ts', '.github/workflows/ci.yml', 'package.json', 'package-lock.json', 'mobile/package.json', 'supabase/migrations/x.sql', 'src/middleware.ts',
  'next.config.ts', 'vercel.json', 'src/app/api/admin/x/route.ts', 'src/app/api/bid/route.ts', 'infra/run.tf', 'api/Dockerfile', 'web/Dockerfile', 'Dockerfile', 'web/src/server.ts',
  'api/src/Tyrebiter.Api/Program.cs', 'api/src/Tyrebiter.Api/Edge.cs', 'api/src/Tyrebiter.Api/Tyrebiter.Api.csproj', 'api/src/Tyrebiter.Api/Data/Db.cs', 'api/src/Tyrebiter.Api/Data/Sub/Db.cs',
  'api/src/Tyrebiter.Api/Endpoints/AuthEndpoints.cs', 'api/src/Tyrebiter.Api/Endpoints/MemberEndpoints.cs', 'api/src/Tyrebiter.Api/Services/SignIn.cs', 'api/src/Tyrebiter.Api/Services/Sender.cs',
  'api/tests/Tyrebiter.Api.Tests/AuthTests.cs', 'docs/rebuild-plan.md', 'CLAUDE.md', 'README.md', '.env', '.env.example', 'infra/terraform.tfvars', 'infra/terraform.tfvars.example',
  'src/lib/../../etc/passwd', 'src/lib/x.pem', 'ios/TyrebiterKit/Sources/Api.swift', 'android/app/src/main/java/A.kt', 'web/src/app/app.ts', 'scripts/a b.mjs', 'src/app/[id]/page.tsx',
  'api/tools/export-words.mjs', 'mobile/src/app/index.tsx', 'tests/unit/admin.test.mjs', 'supabase/seed.sql'];

// GIFs to clean (stripGif): built from their parts, so every kind of block is covered
const bytes = (...xs) => xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : Array.isArray(x) ? x : [x]));
const screen = (packed = 0x80) => bytes(6, 0, 4, 0, packed, 0, 0); // 6 × 4, and its global colours (2 when packed is 0x80)
const colours = (n) => Array.from({ length: 3 * n }, (_, i) => i % 256);
const frame = (local = false) => bytes(0x2c, 0, 0, 0, 0, 6, 0, 4, 0, local ? 0x80 : 0, ...(local ? colours(2) : []), 2, 3, 0x84, 0x51, 0x00, 0); // descriptor, LZW size, one data block, end
const control = bytes(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
const loop = (name = 'NETSCAPE2.0') => bytes(0x21, 0xff, 11, name, 3, 1, 0, 0, 0);
const comment = bytes(0x21, 0xfe, 5, 'hello', 0);
const xmp = bytes(0x21, 0xff, 11, 'XMP DataXMP', 4, '<x/>', 0);
const text = bytes(0x21, 0x01, 12, ...Array(12).fill(0), 3, 'abc', 0);
const gifs = [
  bytes('GIF89a', screen(), colours(2), control, frame(), 0x3b),
  bytes('GIF89a', screen(), colours(2), comment, loop(), control, frame(), xmp, control, frame(true), 0x3b),
  bytes('GIF87a', screen(0), frame(), 0x3b),
  bytes('GIF89a', screen(), colours(2), loop('ANIMEXTS1.0'), text, frame(), 0x3b),
  bytes('GIF89a', screen(), colours(2), loop('NETSCAPE2.1'), frame(), 0x3b),
  bytes('GIF89a', screen(), colours(2), frame()),
  bytes('GIF89a', screen(), colours(2), 0x21),
  bytes('GIF89a', screen(), colours(2), 0x2c, 0, 0),
  bytes('GIF89a', screen(), colours(2), 0x99, 0x3b),
  bytes('GIF89a', screen(0x87)),
  bytes('GIF89a', 1, 0),
  bytes('PNG...'),
  bytes('GIF89a', screen(), colours(2), comment.slice(0, 4)),
];
const b64 = (u) => Buffer.from(u).toString('base64');

const banners = [
  {}, { kind: 'paid' }, { kind: 'ours', name: 'x' }, { kind: 'paid', name: 'Sale', advertiser: ' ' },
  { kind: 'ours', name: 'Sell with us', link: 'http://example.com', alt: 'Sell with us' },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'no' },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'x'.repeat(141) },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'List your boat with us', spots: [] },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'List your boat with us', spots: ['home', 'moon'] },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'List your boat with us', spots: ['home'], images: { '300x250': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.png' } },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'List your boat with us', spots: ['rail'], images: { '300x600': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.gif' }, starts: '2026-12-20', ends: '2026-12-19' },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'List your boat with us', spots: ['rail'], images: { '300x600': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.gif' }, checks: ['plain'] },
  { kind: 'ours', name: 'Sell with us', link: '/sell', alt: 'List your boat with us', spots: ['rail'], images: { '300x600': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.gif' }, active: false, bannerId: '12', deal: '$400 a week', note: ' ' },
  { kind: 'paid', name: ' Boat loans ', advertiser: 'Acme Finance', link: ' https://acme.example/boats?x=1 ', alt: ' Boat loans from 7.99% p.a. (comparison 8.4% p.a.) ', spots: ['lot', 'watch'],
    images: { '300x250': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.webp', '728x90': 'banners/1b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg', extra: 7 }, starts: '2026-12-20', ends: '2027-01-31',
    checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed'], bannerId: 7.5, deal: 'x'.repeat(600), note: car.repeat(600) },
  { kind: 'ours', name: car.repeat(70), link: '/', alt: 'abc', spots: 'home', images: [1], starts: 20261220, checks: 'plain', active: 0, bannerId: 9007199254740993 },
  { kind: 'ours', name: 'Promo', link: '/stores', alt: 'Stores', spots: [null, 7], images: null, bannerId: -3 },
  // in a campaign (migration 118): its id, as a number or its digits, or none
  { kind: 'paid', name: 'Boats summer', advertiser: 'Bayside Boats', link: 'https://bayside.example/', alt: 'Boats on sale', spots: ['lot'], campaignId: 12 },
  { kind: 'paid', name: 'Boats summer', campaignId: '12', bannerId: 3 }, { kind: 'paid', campaignId: 0 }, { kind: 'paid', campaignId: 'x' }, { kind: 'paid', campaignId: 1.5 },
  { kind: 'paid', campaignId: null }, { kind: 'paid', campaignId: 9007199254740993 },
  // a native ad among the listings (migration 120): its words, each tidied to one line and held to the reference site's limits
  ...[
    { headline: ' Summer  sale on\nboats ', body: 'Trailer boats ready to tow away from our Brisbane yard.', cta: 'Get a quote', name: 'Bayside Boats' },
    { headline: 'x'.repeat(31), body: 'Ready to tow', cta: 'Go', name: 'Bayside' }, { headline: 'Sale', body: 'ok', cta: 'Go', name: 'Bayside' },
    { headline: 'Sale', body: 'Ready to tow', cta: 'x'.repeat(26), name: 'Bayside' }, { headline: 'Sale', body: 'Ready to tow', cta: 'Go', name: 'B' },
    { headline: car.repeat(30), body: car.repeat(90), cta: car.repeat(25), name: car.repeat(25) }, { headline: car.repeat(31), body: 'Ready to tow', cta: 'Go', name: 'Bayside' },
    { headline: 7, body: ['x'], cta: null, name: { a: 1 } }, 'words', null, undefined,
  ].map((native) => ({ kind: 'paid', name: 'Boats native', advertiser: 'Bayside Boats', link: 'https://bayside.example/boats', alt: 'ignored', spots: ['native'],
    images: { '702x367': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg', '200x200': 'banners/1b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.png' },
    checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed', 'native'], campaignId: 12, ...(native === undefined ? {} : { native }) })),
  { kind: 'ours', name: 'Sell native', link: '/sell', spots: ['native', 'search'], native: { headline: 'Sell it here', body: 'List your boat with us.', cta: 'Start a listing', name: 'Tyrebiter' } },
  { kind: 'ours', name: 'Sell native', link: '/sell', spots: ['native'], images: { '702x367': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg' },
    native: { headline: 'Sell it here', body: 'List your boat with us.', cta: 'Start a listing', name: 'Tyrebiter' } },
  { kind: 'ours', name: 'Sell native', link: '/sell', spots: ['native'], checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed'],
    images: { '702x367': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg', '200x200': 'banners/1b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.png' },
    native: { headline: 'Sell it here', body: 'List your boat with us.', cta: 'Start a listing', name: 'Tyrebiter' } },
  { kind: 'ours', name: 'Sell banner', link: '/sell', alt: 'List your boat with us', spots: ['search'], native: { headline: 'Kept out', body: 'A banner has no words', cta: 'No', name: 'Tyrebiter' } },
  // a large banner in search results, with its video (migration 146): the path, "" to take it off, or none sent (kept)
  ...[' videos/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.mp4 ', '', undefined, null, 7, 'videos/clip.mov', 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg'].map((video) => ({
    kind: 'paid', name: 'Utes video', advertiser: 'Coastal Utes', link: 'https://coastal.example/utes', alt: 'New utes from Coastal', spots: ['large'],
    images: { '640x360': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg' }, campaignId: 14,
    checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed', 'sound_off', 'flashing', 'loudness'], ...(video === undefined ? {} : { video }) })),
  { kind: 'paid', name: 'Utes video', advertiser: 'Coastal Utes', link: 'https://coastal.example/utes', alt: 'New utes from Coastal', spots: ['large'], campaignId: 14,
    images: { '640x360': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg' }, checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed'], video: 'videos/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.mp4' },
  { kind: 'ours', name: 'Utes video', link: '/sell', alt: 'Sell your ute', spots: ['large', 'search'], video: 'videos/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.mp4',
    images: { '640x360': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg', '728x90': 'banners/1b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg', '300x250': 'banners/2b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.jpg' } },
  // the skyscraper beside search results (migration 146): the rail needs both its sizes
  { kind: 'ours', name: 'Rail sell', link: '/sell', alt: 'Sell with Tyrebiter', spots: ['rail'], images: { '300x600': 'banners/0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.gif', '160x600': 'banners/1b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11.png' },
    checks: ['plain', 'true', 'allowed', 'rights', 'link', 'licensed'] },
];

// a campaign as staff send it (ad-campaign-save, migration 118): the database checks every part, so only the types are tidied
const campaigns = [
  {}, null, 'x', [1],
  { campaignId: 7, name: ' Boats ', advertiser: 'Bayside', contact: '', spot: 'lot', buy: 'views', starts: '2027-01-04', ends: '2027-01-31', views: '50,000', rate: '$25.50',
    categories: ['boats', 7, null], states: 'QLD', priceMin: '', priceMax: 90000, note: '' },
  { name: car.repeat(80), advertiser: 7, contact: ' Ads@Example.com ', spot: 3, buy: true, starts: 20270104, ends: null, views: 1e21, rate: '1e3', categories: null, states: ['QLD', 'nsw'],
    priceMin: ' 10,000 ', priceMax: '0x10', note: car.repeat(400) },
  { campaignId: '12', views: Infinity, rate: 'abc', priceMin: '$', priceMax: '-5', note: ' kept ' },
  { campaignId: -1, views: true, rate: [25], priceMin: { a: 1 }, priceMax: '  ' },
  // Dealer Ads (migration 149): its business, postcodes as a list or typed, and remarketing only when it's true
  { name: 'Boost', store: 68, postcodes: '4350, 4352;4355\n 4356\t', remarket: true },
  { name: 'Boost', store: '68', postcodes: ['4350', 4352, null, ' 4355 '], remarket: 'true' },
  { store: 0, postcodes: ',, ;', remarket: 1 }, { store: -4, postcodes: null }, { store: 1.5, postcodes: 4350, remarket: false }, { store: true, postcodes: [] }, { store: 'x', postcodes: {} },
];

export function adminCases() {
  return [
    ...audits.map((input) => ({ fn: 'auditDetail', input, expect: auditDetail(input) })),
    ...[...audits, { id: 7, lotId: 3 }, { key: 'fees', value: {} }, { id: null, key: 'x' }, { id: [1, 2] }, { id: { a: 1 } }, { id: 1.5e21 }, { bannerId: 'b'.repeat(79) + car },
      { member: 'a'.repeat(200) }, { userId: false }, { userId: '' }, { creatorId: 0 }, { unknown: 1 }, { constructor: 1, toString: 2 }]
      .map((input) => ({ fn: 'auditTarget', input, expect: auditTarget(input) })),
    ...settings.map(([key, value]) => ({ fn: 'cleanSetting', input: { key, value }, expect: cleanSetting(key, value) })),
    ...[[0, 0], [1, 0], [2, 5], [0, 1], [0, 3]].map(([bad, watch]) => ({ fn: 'runMessage', input: { bad, watch }, expect: runMessage(bad, watch) })),
    ...['fixed', 'ignored', 'open', 'x'].map((input) => ({ fn: 'errorStatusMessage', input, expect: errorStatusMessage(input) })),
    ...[[0, 0, 0, 0], [1, 1, 1, 0], [2, 3, 4, 5], [10, 0, 1, 1]].map(([a, b, c, d]) => ({ fn: 'clockRunMessage', input: [a, b, c, d], expect: clockRunMessage(a, b, c, d) })),
    ...[0, 1, 2, 40].map((input) => ({ fn: 'retryMessage', input, expect: retryMessage(input) })),
    ...[0, 1, 2, 5].map((input) => ({ fn: 'letGoMessage', input, expect: letGoMessage(input) })),
    ...[[null, {}], [{ db_limit_gb: 16, x: 1 }, { alerts: false, db_limit_gb: 9000 }], [{}, { db_limit_gb: '2', sms: 0 }], [[1], {}], [{ alerts: false }, { alerts: 'no', sms: false, db_limit_gb: 0.5 }],
      [{ db_limit_gb: null }, {}], ['x', { db_limit_gb: 4096 }], [{ db_limit_gb: 3 }, { db_limit_gb: null }]].map(([current, b]) => ({ fn: 'healthSettings', input: { current, b }, expect: healthSettings(current, b) })),
    ...['vercel', 'cloud'].flatMap((host) => [{ github: true }, { github: false }, { github: true, errorId: 12 }, { github: false, checkKey: 'clock.running' }, { github: true, errorId: 7, checkKey: 'x' }, { github: true, checkKey: "it's {now}" }]
      .map((o) => ({ fn: 'askSystem', input: { host, ...o, now: 'Thursday 17 December 2026 at 11:41 pm' }, expect: askSystem(host, { now: 'Thursday 17 December 2026 at 11:41 pm', ...o }) }))),
    ...steps.map(([name, input]) => ({ fn: 'stepText', input: { name, input }, expect: stepText(name, input) })),
    ...conversations.map((input) => ({ fn: 'askMessages', input: input === undefined ? null : input, expect: askMessages(input === undefined ? null : input) })),
    ...[['abc', 2], ['ab' + car, 3], ['ab' + car, 4], ['a' + ch(0xdc00) + 'b', 9], [ch(0xd800), 1], ['', 5]].map(([text, max]) => ({ fn: 'cutText', input: { text, max }, expect: cutText(text, max) })),
    ...[['abcdef', 3], ['abc', 3], ['ab' + car + 'cd', 3], ['x'.repeat(16001), 16000]].map(([text, max]) => ({ fn: 'capText', input: { text, max }, expect: capText(text, max) })),
    ...['plain', '```x```', '~~~~', 'a\r\nb', '@claude hi @-x @ alone', ch(0, 8, 9, 10, 11, 12, 13, 14, 31, 127, 128), 'x'.repeat(50), car.repeat(30), null].map((input) => ({ fn: 'asData', input, expect: asData(input, 40) })),
    ...['vercel', 'cloud'].flatMap((host) => [false, true].flatMap((publicRepo) => errors.map((e) => ({ fn: 'errorFacts', input: { e, publicRepo, host }, expect: errorFacts(e, publicRepo, host) })))),
    ...[false, true].flatMap((publicRepo) => checks.map((c) => ({ fn: 'checkFacts', input: { c, publicRepo }, expect: checkFacts(c, publicRepo) }))),
    ...tasks.flatMap((task) => [[null, null], [errors[0], null], [errors[1], null], [null, checks[0]], [errors[5], checks[1]]].flatMap(([e, c]) => [false, true].map((publicRepo) =>
      ({ fn: 'issueTitle', input: { task, e, c, publicRepo }, expect: issueTitle(task, e, c, publicRepo) })))),
    ...['vercel', 'cloud'].flatMap((host) => [[tasks[0], null, null, false], [tasks[2], errors[0], checks[0], false], [tasks[1], errors[5], null, true], [tasks[4], null, checks[1], true]].map(([task, error, check, publicRepo]) =>
      ({ fn: 'issueBody', input: { task, error, check, publicRepo, host, fixId: 41, siteUrl: 'https://tyrebiter.com.au' }, expect: issueBody({ task, error, check, publicRepo, host, fixId: 41, siteUrl: 'https://tyrebiter.com.au' }) }))),
    ...['Please also check the deposit', '```oops``` @someone', 'x'.repeat(4100)].map((input) => ({ fn: 'replyBody', input, expect: replyBody(input) })),
    ...[['The tests failed ({names}).', { names: 'test, {names}' }], ['{a}{b}{a}', { a: '$&', b: '1' }], ['{constructor} {toString}', {}], ['{ x } {x-y} {x}', { x: 'y' }]]
      .map(([text, values]) => ({ fn: 'fillWords', input: { text, values }, expect: fillWords(text, values) })),
    { fn: 'sensitiveFiles', input: paths, expect: sensitiveFiles(paths) },
    // the staff's everyday actions (src/lib/adminActions.ts)
    ...['51.25', '$51.25', ' 1,000.5 ', 51.256, 51.255, '0', '', null, '.', '1.2.3', 'abc', true, [1, 2], { a: 1 }, '-5', '1e3', 1e21, '0.005', '0.015'].map((raw) =>
      ({ fn: 'topupReceived', input: raw, expect: String(topupReceived(raw)) })),
    ...['-10', '25', '$-10.50', '--10', '10-', '', null, 'abc', -0.005, ' - 7 ', [-3], '2.675', '-2.675'].map((raw) => ({ fn: 'adjustAmount', input: raw, expect: String(adjustAmount(raw)) })),
    ...['topup_not_found', 'P0001: topup_closed', 'bank_ref_needed', 'reason_needed', 'other', ''].flatMap((m) => [
      { fn: 'topupProblem', input: m, expect: topupProblem(m) }, { fn: 'withdrawalProblem', input: m, expect: withdrawalProblem(m) }, { fn: 'adjustProblem', input: m, expect: adjustProblem(m) }]),
    ...[{ credited: 51.25 }, { credited: 1000, authenticated: true }, { already: true, credited: 5 }, {}, null, 'x', { credited: '10.5' }, { credited: 'x', authenticated: 1 }, { credited: -4.1 }, { credited: 1234567.891 }]
      .map((r) => ({ fn: 'topupNote', input: r, expect: topupNote(r) })),
    ...['Ida@Example.com', ' ida@example.com ', 'ida@example', 'a b@c.d', '', null, 7, 'x_y%z\\@a.co'].map((raw) => ({ fn: 'memberEmail', input: raw, expect: memberEmail(raw) })),
    ...['plain@x.co', 'a_b@x.co', '100%@x.co', 'back\\slash@x.co', '%_\\'].map((t) => ({ fn: 'likeExact', input: t, expect: likeExact(t) })),
    ...[0, 1, 2, null, '3', 'x', 1.5, -1].map((n) => ({ fn: 'banNote', input: n, expect: banNote(n) })),
    ...['Didn\'t pay for three wins', car, '{reason}'].map((r) => ({ fn: 'banNotice', input: r, expect: banNotice(r) })),
    ...[{}, null, { suspended: false }, { suspended: true }, { suspended: 'true' }, { suspended: 0 }, { role: 'admin' }, { role: 'buyer' }, { role: 'owner' }, { idStatus: 'verified' }, { idStatus: 'yes' },
      { idStatus: true }, { suspended: false, role: 'admin', idStatus: 'failed' }].map((b) => ({ fn: 'memberChange', input: b, expect: memberChange(b) })),
    ...[{}, null, { abn: '51 824 753 556' }, { abn: '51-824-753-557' }, { abn: 51824753556 }, { abn: { a: 1 } }, { rate: '0.5' }, { rate: 0 }, { rate: 1.01 }, { rate: true }, { rate: [] }, { rate: '' }, { rate: null },
      { rate: 'abc' }, { creatorId: '' }, { creatorId: 'not-a-uuid' }, { creatorId: 7 }, { creatorId: '0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11', code: 'bigrigdave', name: ' Dave ', handle: ' @bigrigdave ',
        email: ' Dave@Example.com ', business: '', gst: true, noAbnStatement: 'true', signedOn: '2026-12-02', version: '2 December 2026', note: car.repeat(600) },
      { name: car.repeat(70), handle: 'x'.repeat(200), signedOn: '2026-12-2', version: ' ', note: null, code: 0, gst: 1 }].map((b) => ({ fn: 'creatorInput', input: b, expect: creatorInput(b) })),
    ...[{ member: '0b9d2a54-5c43-4d5f-8a4e-7b2a1c9d0e11' }, { member: '-'.repeat(36) }, { member: 'x', email: 'Ida@Example.com' }, { email: 'nope' }, {}, null, { member: 7, email: ' a@b.co ' }]
      .map((b) => ({ fn: 'creatorMember', input: b, expect: creatorMember(b) })),
    ...[{ number: 'CP-00012', paid: 1234.5, withheld: 0 }, { number: 'CP-00013', paid: 100, withheld: 47.01 }, {}, null, { number: 7, paid: '12.3', withheld: '-1' }]
      .map((p) => ({ fn: 'creatorPaidNotice', input: p, expect: creatorPaidNotice(p) })),
    ...banners.map((b) => { const input = bannerInput(b); return { fn: 'banner', input: b, expect: { input, problem: bannerProblem(input), save: bannerSave(b, input) } }; }),
    ...campaigns.map((b) => ({ fn: 'campaignInput', input: b, expect: campaignInput(b) })),
    ...[['300x250', 1000, { kind: 'png', width: 300, height: 250 }], ['300x250', 1000, { kind: 'png', width: 600, height: 500 }], ['300x250', 1000, { kind: 'png', width: 601, height: 500 }],
      ['970x250', 307200, { kind: 'jpeg', width: 970, height: 250 }], ['970x250', 307201, { kind: 'jpeg', width: 970, height: 250 }], ['728x90', 5000, null], ['moon', 5, null], ['300x600', null, null],
      ['300x600', 2048, undefined], ['728x90', 999999, undefined], ['constructor', 10, undefined], ['728x90', 0, { kind: 'gif', width: 0, height: 0 }]]
      .map(([size, n, info]) => ({ fn: 'adImageProblem', input: { size, bytes: n, info: info === undefined ? 'unread' : info }, expect: adImageProblem(size, n, info) })),
    ...[{}, null, { status: 'converted' }, { status: 'gone' }, { status: 7 }, { revenue: '$1,250.50' }, { revenue: '' }, { revenue: null }, { revenue: -1 }, { revenue: 'abc' }, { revenue: true },
      { revenue: ' 12 ' }, { revenue: 0 }, { note: 'Called them', report: 'https://x.example/r.pdf' }, { note: 7 }, { note: car.repeat(300) }, { report: 'http://x.example' }, { report: '' }, { report: 9 },
      { status: 'lost', revenue: '1e3', note: '', report: 'https://' }].map((b) => ({ fn: 'leadPatch', input: b, expect: leadPatch(b) })),
    ...[[10432, 'https://x.example/r.pdf'], [null, 'u'], ['7', '{lot}']].map(([lot, url]) => ({ fn: 'reportNotice', input: { lot, url }, expect: reportNotice(lot, url) })),
    ...gifs.map((g) => ({ fn: 'stripGif', input: b64(g), expect: (() => { const r = stripGif(new Uint8Array(g)); return r ? b64(r) : null; })() })),
    ...paths.map((input) => ({ fn: 'readablePath', input, expect: readablePath(input) ? 'true' : 'false' })),
    // partners (the editor, saved through the server)
    ...partners.map((b) => ({ fn: 'partnerInput', input: b, expect: partnerInput(b) })),
    ...['duplicate key value violates unique constraint "partners_slug_key"', 'P0001: other', ''].map((m) => ({ fn: 'partnerProblem', input: m, expect: partnerProblem(m) })),
    // the staff's tools for listings (migration 58)
    ...[{ lotId: 10432 }, { lotId: '10432' }, { lotId: '#10432' }, { lotId: 0 }, { lotId: -3 }, { lotId: 1.5 }, { lotId: 2 ** 53 }, { lotId: null }, {}, null, { lotId: true }, { lotId: [7] }, { lotId: ' 12 ' }]
      .map((b) => ({ fn: 'listingNumber', input: b, expect: String(listingNumber(b)) })),
    ...[{ reason: 'Sold elsewhere' }, { reason: ' four ' }, { reason: 'fiver' }, { reason: car.repeat(300) }, { reason: 7 }, {}, null, { why: 'Something else' }]
      .map((b) => ({ fn: 'staffReason', input: b, expect: staffReason(b, 'reason') })),
    ...[{ bidders: 0 }, { bidders: 1 }, { bidders: 3 }, {}, null, { bidders: '2' }, { bidders: -1 }].map((r) => ({ fn: 'withdrawnNote', input: r, expect: withdrawnNote(r) })),
    ...[49, '19.5', 0, null, 'x', 1234.567].map((a) => ({ fn: 'refundedNote', input: a, expect: refundedNote(a) })),
    // refunds of our fees (migration 142): done (to the card, the balance or the monthly invoice), on its way, or failed
    ...[{ amount: 10, to: 'card', status: 'done' }, { amount: '39.00', to: 'balance', status: 'done' }, { amount: 9, to: 'account', status: 'done' },
      { amount: 71.5, to: 'card', status: 'pending' }, { amount: 5, to: 'card', status: 'failed', failure: 'Stripe: expired or canceled card' },
      { amount: 5, status: 'failed' }, { amount: 'x', status: 'done' }, {}, null, 'x'].map((r) => ({ fn: 'feeRefundNote', input: r, expect: feeRefundNote(r) })),
    ...[{ extended: true }, { extended: false }, {}, null, { extended: 'true' }].map((r) => ({ fn: 'correctedNote', input: r, expect: correctedNote(r) })),
    // a free promotion (migration 83): the plan staff chose, cleaned, and what they're told
    ...[{ package: 'premium' }, { package: 'standard', extras: ['feature', 'subtitle', 'feature', 'gold'] }, { package: 'gold', extras: 'highlight' }, { extras: [7, null, 'highlight'] }, {}, null,
      { package: ['premium'] }, { package: 'Premium' }].map((b) => ({ fn: 'givePlan', input: b, expect: givePlan(b) })),
    ...[{ name: 'Premium' }, { name: 'Basic + Home page + Highlight' }, { name: '' }, { name: 7 }, {}, null, 'x'].map((r) => ({ fn: 'givenNote', input: r, expect: givenNote(r) })),
    // patterns (migration 99): a bidder's bids taken off the seller's live auctions
    ...[{ removed: 1 }, { removed: 2 }, { removed: 0 }, { removed: '3' }, { removed: 2.7 }, { removed: -1 }, { removed: 'x' }, {}, null].map((r) => ({ fn: 'bidsRemovedNote', input: r, expect: bidsRemovedNote(r) })),
    ...[{ listings: 1 }, { listings: 38903 }, { listings: 0 }, { listings: '3' }, { listings: 2.7 }, { listings: -1 }, { listings: 'x' }, {}, null, []].map((r) => ({ fn: 'extendedNote', input: r, expect: extendedNote(r) })),
    ...corrections.map(([lot, b]) => ({ fn: 'correctionInput', input: { lot, b }, expect: correctionInput(lot, b) })),
    // the spreadsheets (src/lib/csv.ts): formulas never run, quotes where needed, CRLF, a BOM for Excel
    ...csvs.map(([head, rows]) => ({ fn: 'toCsv', input: { head, rows }, expect: toCsv(head, rows) })),
  ];
}
