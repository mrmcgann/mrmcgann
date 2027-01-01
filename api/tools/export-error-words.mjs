// node --experimental-strip-types --no-warnings api/tools/export-error-words.mjs [--check]
// The words for the database's refusals ("auction_closed", "too_low:500"), taken from the website's own functions
// (src/lib/errorWords.ts and the marketplace, feedback and balance words) so the C# API says exactly the same:
//  - api/src/Tyrebiter.Api/Words/error-words.json: every code whose words never change, the codes that pass their own
//    message through ("not_live:the auction has closed" -> "The auction has closed."), and the families that share a
//    fallback ("viewing_*"). The few codes whose words carry amounts are written in C# (ErrorWords.cs) and listed here,
//    so a new one in TypeScript fails this check until C# has it too.
//  - api/tests/Tyrebiter.Api.Tests/error-words.cases.json: every code with four kinds of detail after it, and what each
//    function says; the C# tests check every one.
// The codes come from the migrations (every `raise exception 'code…`) and from the word functions themselves.
import fs from 'node:fs';
import { errorWords } from '../../src/lib/errorWords.ts';
import { marketplaceError } from '../../src/lib/marketplace.ts';
import { feedbackError } from '../../src/lib/feedback.ts';
import { balanceError } from '../../src/lib/balance.ts';
import { asRenamed } from '../../scripts/renamed.mjs';

const root = new URL('../../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

// the codes whose words carry amounts or a reason: written in C# (api/src/Tyrebiter.Api/Words/ErrorWords.cs)
const SPECIAL = {
  friendly: ['too_low', 'offer_not_higher', 'deposit_short', 'withdraw_too_much', 'not_ready',
    'topup_min', 'topup_max', 'withdrawal_min', 'withdrawal_over', 'withdrawal_waiting', 'balance_short', 'not_authenticated', 'edit_fee', 'autopay_owe', 'autopay_over'],
  marketplace: ['not_due'],
  balance: ['not_authenticated', 'topup_min', 'topup_max', 'topup_busy', 'bad_method', 'balance_short', 'withdrawal_min', 'withdrawal_over', 'withdrawal_open', 'withdrawal_closed',
    'withdrawal_waiting', 'autopay_owe', 'autopay_over'],
};

const codes = new Set();
for (const f of fs.readdirSync(new URL('supabase/migrations/', root)).sort()) {
  for (const m of asRenamed(read(`supabase/migrations/${f}`)).matchAll(/raise exception '([a-z][a-z0-9_]*)/g)) codes.add(m[1]);
}
for (const f of ['errorWords', 'viewings', 'inspections', 'transport', 'live', 'creators', 'ads', 'balance', 'marketplace', 'feedback', 'listItem']) {
  for (const m of read(`src/lib/${f}.ts`).matchAll(/["'`/(|]([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?=["'`:/)|\\]|$)/g)) codes.add(m[1]);
}
const sorted = [...codes].sort();

const DETAIL = 'the seller has until Friday 5pm';
const SUFFIXES = ['', ':123', ':4500:1200', `:${DETAIL}`];
const OTHER_RULES = { min_topup: 20, max_topup: 5000, topup_fee_rate: 0.03, topup_fee_min: 2, withdrawal_fee: 5.5, min_withdrawal: 5 };
const mappers = {
  friendly: (m) => errorWords(m).text,
  marketplace: (m) => marketplaceError(m),
  feedback: (m) => feedbackError(m),
  balance: (m) => balanceError(m),
};

const words = { friendly: { static: {}, passthrough: {}, prefixes: {}, special: SPECIAL.friendly }, marketplace: { static: {}, special: SPECIAL.marketplace }, feedback: { static: {} }, balance: { special: SPECIAL.balance } };
const problems = [];

// friendly(): fixed words, passed-through messages, and the special few
{
  const fn = mappers.friendly, def = fn('zzqq_unknown');
  for (const c of sorted) {
    const outs = SUFFIXES.map((s) => fn(c + s));
    if (SPECIAL.friendly.includes(c)) continue;
    if (outs.every((o) => o === outs[0])) { if (outs[0] !== def) words.friendly.static[c] = outs[0]; continue; }
    // "code:the reason" says the reason: capitalised, with a full stop (unless it ends in one, for most codes), the
    // first line only; "code:" and the bare code have words of their own
    if (fn(`${c}:${DETAIL}`) === 'The seller has until Friday 5pm.') {
      const done = fn(`${c}:done!`), padded = fn(`${c}: padded`);
      words.friendly.passthrough[c] = {
        bare: outs[0], empty: fn(`${c}:`), punct: done === 'Done!', trim: padded === 'Padded.',
      };
      if (!['Done!', 'Done!.'].includes(done) || !['Padded.', ' padded.'].includes(padded)) problems.push(`friendly: "${c}" passes its reason through in a way ErrorWords.cs doesn't know`);
    } else problems.push(`friendly: "${c}" has words that depend on its detail: write it in ErrorWords.cs and add it to SPECIAL`);
  }
  // families with a shared fallback ("viewing_" -> "We couldn't book that viewing…")
  for (const p of [...new Set(sorted.map((c) => c.split('_')[0] + '_'))].sort()) {
    const out = fn(`${p}zzqq`);
    if (out !== def) words.friendly.prefixes[p] = out;
  }
}
// marketplaceError(): whole-code words, and not_due's own
for (const c of sorted) {
  const out = mappers.marketplace(c);
  if (out !== null && !SPECIAL.marketplace.includes(c)) words.marketplace.static[c] = out;
}
// feedbackError(): fixed words; anything else passes its detail through
for (const c of sorted) {
  const out = mappers.feedback(c), passed = mappers.feedback(`${c}:${DETAIL}`);
  if (passed !== 'The seller has until Friday 5pm.') words.feedback.static[c] = out;
}
// balanceError(): every code it knows is written in C#, with the settings' own amounts
for (const c of sorted) {
  if (mappers.balance(c) !== null && !SPECIAL.balance.includes(c)) problems.push(`balance: "${c}" is new: write it in ErrorWords.cs and add it to SPECIAL`);
}

// every code with every kind of detail, and what each function says (plus messages that aren't codes at all)
const inputs = sorted.flatMap((c) => SUFFIXES.map((s) => c + s)).concat([
  'zzqq_unknown', '', 'permission denied for function place_bid', 'value too long for type character varying(120)',
  'new row for relation "lots" violates check constraint "lots_estimate_range"', 'deposit_short:5000.5:0', 'too_low:12500.75',
  'withdraw_too_much:0', 'no_contact_details:', 'not_ready:', 'not_due:the buyer has until Friday', 'balance_short:49:-3.5',
  'withdrawal_over:-2', 'topup_min:', 'not_live:done.', 'feedback_final', 'bad_rating:', 'not_live:two lines\nCONTEXT: x',
  'no_contact_details: leave out the number', 'transport_step: booked', 'not_live: spaced out',
  'edit_fee:20.5', 'edit_fee:1.2.3', 'edit_fee:', 'credit_fee:20', 'credit_bids', 'edit_fee:20\nCONTEXT: x', 'xedit_fee:20', ' edit_fee:7',
]);
const cases = [];
for (const input of inputs) {
  const w = errorWords(input);
  cases.push({ fn: 'friendly', input, expect: w.text, unexpected: w.unexpected });
  cases.push({ fn: 'marketplace', input, expect: mappers.marketplace(input) });
  cases.push({ fn: 'feedback', input, expect: mappers.feedback(input) });
  cases.push({ fn: 'balance', input, expect: mappers.balance(input) });
  if (input.split(':')[0] in Object.fromEntries(SPECIAL.balance.map((c) => [c, 1]))) cases.push({ fn: 'balance', input, rules: OTHER_RULES, expect: balanceError(input, OTHER_RULES) });
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

const files = [
  [new URL('api/src/Tyrebiter.Api/Words/error-words.json', root), words],
  [new URL('api/tests/Tyrebiter.Api.Tests/error-words.cases.json', root), cases],
];
let stale = false;
for (const [file, data] of files) {
  const text = JSON.stringify(data, null, 1) + '\n';
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${file.pathname} is out of date: run node --experimental-strip-types api/tools/export-error-words.mjs`); stale = true; }
  } else {
    fs.mkdirSync(new URL('.', file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}
if (stale) process.exit(1);
console.log(`${Object.keys(words.friendly.static).length} fixed, ${Object.keys(words.friendly.passthrough).length} passed through, ${SPECIAL.friendly.length} written in C#; ${cases.length} cases`);
