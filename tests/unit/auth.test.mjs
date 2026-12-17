// node --experimental-strip-types tests/unit/auth.test.mjs
// Signing in and joining: the shared words (src/lib/authWords.ts) and the checks the website and the API both make.
import fs from 'node:fs';
import { AUTH_WORDS, EMAIL_RE, PASSWORD_MIN, codeDigits, cleanEmail, emailOk, fillAuth, joinForm, joinProblems, twoStepQr } from '../../src/lib/authWords.ts';
import { BREACHED } from '../../src/lib/passwords.ts';
import { CROSS_SITE } from '../../src/lib/csrf.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, detail); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// the words
ok('words: every one is a sentence', Object.values(AUTH_WORDS).every((w) => /^[A-Z].*[.]$/.test(w)), Object.values(AUTH_WORDS).find((w) => !/^[A-Z].*[.]$/.test(w)));
ok('words: a breached password says so in the usual words', AUTH_WORDS.breached === BREACHED && AUTH_WORDS.crossSite === CROSS_SITE);
ok('words: 10 characters at least, as Supabase is set (README step 12)', PASSWORD_MIN === 10 && AUTH_WORDS.shortPassword === 'Use at least 10 characters.' && /minimum password length to \*\*10\*\*/.test(read('README.md')));
ok('words: never "vehicle" or a promise of an email arriving', !Object.values(AUTH_WORDS).some((w) => /vehicle|will arrive/i.test(w)));
ok('words: the reset code and the reset link each have their words', /a code to reset/.test(AUTH_WORDS.resetSent) && /a link to reset/.test(AUTH_WORDS.resetLinkSent));
ok('fill: each blank once', fillAuth(AUTH_WORDS.emailCheck, { email: 'new@x.au', old: 'old@x.au' }) === 'Check new@x.au (and old@x.au) for a confirmation link.');
ok('fill: what is filled in is never read for blanks', fillAuth('{email} and {old}', { email: '{old}', old: 'x' }) === '{old} and x');
ok('fill: a blank with nothing to fill stays', fillAuth('Hi {who}', {}) === 'Hi {who}');

// the checks
ok('email: something@something.something with no spaces', emailOk('tia@example.com') && emailOk('a@b.c') && !emailOk('tia@example') && !emailOk('tia example@x.com') && !emailOk('@x.com') && !emailOk(''));
ok('email: JavaScript\'s idea of a space (non-breaking spaces too)', !emailOk('tia\u00a0x@example.com') && !emailOk('tia@exa\ufeffmple.com') && EMAIL_RE.source === '^\\S+@\\S+\\.\\S+$');
ok('email: tidied of the spaces around it', cleanEmail('  tia@example.com \n') === 'tia@example.com' && cleanEmail(null) === '' && cleanEmail(undefined) === '');
ok('code: only its digits', codeDigits('123 456') === '123456' && codeDigits('12-34-56') === '123456' && codeDigits(null) === '' && codeDigits('\u0661\u0662') === '');
const join = (v) => joinProblems(joinForm(v));
ok('join: everything fine', Object.keys(join({ email: 'tia@example.com', password: 'a long password', creator: '', terms: true })).length === 0);
ok('join: each field says what is wrong', JSON.stringify(join({ email: 'tia', password: 'short', creator: 'Big Rig!', terms: false })) === JSON.stringify({
  email: AUTH_WORDS.badEmail, password: AUTH_WORDS.shortPassword, creator: AUTH_WORDS.creatorCode, terms: AUTH_WORDS.terms }));
ok('join: a creator code is tidied first (@, capitals, spaces)', Object.keys(join({ email: 'tia@example.com', password: 'a long password', creator: ' @Big-Rig-Dave ', terms: true })).length === 0
  && joinForm({ creator: ' @Big-Rig-Dave ' }).creator === 'big-rig-dave');
ok('join: the terms only when ticked (true, not "true")', join({ email: 'tia@example.com', password: 'a long password', terms: 'true' }).terms === AUTH_WORDS.terms);
ok('join: 10 characters counted as JavaScript counts them', !join({ email: 'a@b.c', password: '\ud83d\ude97'.repeat(5), terms: true }).password && join({ email: 'a@b.c', password: '\ud83d\ude97'.repeat(4) + 'x', terms: true }).password);
ok('qr: raw SVG is encoded', twoStepQr('data:image/svg+xml;utf-8,<svg fill="#000"/>') === 'data:image/svg+xml;charset=utf-8,%3Csvg%20fill%3D%22%23000%22%2F%3E');
ok('qr: anything else is left alone', twoStepQr('data:image/png;base64,AAAA') === 'data:image/png;base64,AAAA' && twoStepQr('data:image/svg+xml;utf-8,%3Csvg') === 'data:image/svg+xml;utf-8,%3Csvg');

// the website's pages say these words (and the API's answers come from the same export)
const pages = ['src/app/signin/SignInForm.tsx', 'src/app/join/JoinWizard.tsx', 'src/app/forgot/page.tsx', 'src/app/reset/page.tsx', 'src/app/account/AccountExtras.tsx', 'src/app/security/two-step/TwoStep.tsx'];
for (const p of pages) ok(`pages: ${p} uses the shared words`, read(p).includes('@/lib/authWords'));
const typed = ['That email and password don', 'Use at least 10', 'Enter all 6 digits', 'That code didn', 'Two-step sign-in couldn', 'already has an account'];
for (const p of pages) for (const t of typed) ok(`pages: ${p} doesn't type "${t}" itself`, !read(p).includes(t));
const shared = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
ok('export: the API has the same words and checks', JSON.stringify(shared.auth.words) === JSON.stringify(AUTH_WORDS) && shared.auth.passwordMin === PASSWORD_MIN && shared.auth.email.source === EMAIL_RE.source);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
