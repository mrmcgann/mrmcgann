// Admin's rules (src/lib/adminWords.ts, askWords.ts, claudeBrief.ts, redact.ts), as cases the C# tests check against
// AdminWords.cs, AskWords.cs and ClaudeBrief.cs: the admin log, every setting's checks, Site health's messages, Ask
// Claude's prompt, steps and conversation, and Claude Code's brief on each host. Imported by export-words.mjs.
import { auditDetail } from '../../src/lib/redact.ts';
import { auditTarget, cleanSetting, clockRunMessage, errorStatusMessage, healthSettings, retryMessage, runMessage } from '../../src/lib/adminWords.ts';
import { askMessages, askSystem, capText, cutText, stepText } from '../../src/lib/askWords.ts';
import { asData, checkFacts, errorFacts, fillWords, issueBody, issueTitle, readablePath, replyBody, sensitiveFiles } from '../../src/lib/claudeBrief.ts';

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
    ...paths.map((input) => ({ fn: 'readablePath', input, expect: readablePath(input) ? 'true' : 'false' })),
  ];
}
