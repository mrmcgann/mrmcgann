// node --experimental-strip-types tests/unit/auth.test.mjs
// Signing in and joining: the shared words (src/lib/authWords.ts) and the checks the website and the API both make.
import fs from 'node:fs';
import { AUTH_WORDS, AUTH_LABELS, AUTH_MAIL, LOGIN_SECURITY, EMAIL_RE, PASSWORD_MIN, codeDigits, cleanEmail, emailOk, fillAuth, joinForm, joinProblems, securityDate, stepLine, stepName, twoStepQr } from '../../src/lib/authWords.ts';
import { BREACHED } from '../../src/lib/passwords.ts';
import { fromB64url, toB64url, creationOptions, requestOptions, credentialJson, passkeyCancelled } from '../../src/lib/passkeys.ts';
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
ok('export: and our own log-in\'s labels and emails', JSON.stringify(shared.auth.labels) === JSON.stringify(AUTH_LABELS) && JSON.stringify(shared.auth.mail) === JSON.stringify(AUTH_MAIL));
const apps = JSON.parse(read('ios/Tyrebiter/Resources/shared.json'));
ok('export: the apps have the words and labels (never the emails)', JSON.stringify(apps.words.auth) === JSON.stringify(AUTH_WORDS) && JSON.stringify(apps.words.authLabels) === JSON.stringify(AUTH_LABELS) && !JSON.stringify(apps).includes(AUTH_MAIL.checkMailText));

// our own log-in's labels and emails
ok('labels: short, capital first, no full stop', Object.values(AUTH_LABELS).every((w) => /^[A-Z][^.]{2,30}$/.test(w)), Object.values(AUTH_LABELS).find((w) => !/^[A-Z][^.]{2,30}$/.test(w)));
const codeMails = ['join', 'reset', 'check', 'email', 'manage'];
for (const k of codeMails) {
  ok(`mail: ${k}'s subject starts with its code`, AUTH_MAIL[`${k}MailSubject`].startsWith('{code} '));
  ok(`mail: ${k}'s email has the code and how long it works`, AUTH_MAIL[`${k}MailText`].includes('\n\n{code}\n\n') && AUTH_MAIL[`${k}MailText`].includes('{minutes} minutes'));
}
ok('mail: a new device is named, so a member knows it isn\'t them', AUTH_MAIL.checkMailText.includes('{device}') && /change your password/.test(AUTH_MAIL.checkMailText));
ok('mail: every change to how they log in tells them what to do if it wasn\'t them', /reset your password now/.test(AUTH_MAIL.noticeMailText) && /change your password now/.test(AUTH_MAIL.emailOldMailText));
ok('mail: each one is sentences', Object.entries(AUTH_MAIL).filter(([k]) => !k.endsWith('Subject')).every(([, w]) => /^(\{\w+\}|[A-Z]).*[.]$/s.test(w)));
ok('mail: never "vehicle" or a promise of an email arriving', !Object.values(AUTH_MAIL).some((w) => /vehicle|will arrive/i.test(w)));

// the security page
ok('security: its blanks are the ones filled in', LOGIN_SECURITY.added.includes('{date}') && LOGIN_SECURITY.used.includes('{date}') && LOGIN_SECURITY.smsSent.includes('{to}') && LOGIN_SECURITY.recoveryLeft.includes('{n}')
  && !Object.values(LOGIN_SECURITY).some((w) => /\{(?!(?:date|to|n)\})\w+\}/.test(w)));
ok('security: never "vehicle", and nothing promised it can\'t keep', !Object.values(LOGIN_SECURITY).some((w) => /vehicle|unhackable|guarantee|100%/i.test(w)));
ok('security: the heading is the title with its full stop', LOGIN_SECURITY.heading === LOGIN_SECURITY.title + '.');
ok('export: the apps have the security page\'s words', JSON.stringify(JSON.parse(read('android/app/src/main/assets/shared.json')).words.loginSecurity) === JSON.stringify(LOGIN_SECURITY));

// passkeys: the API's JSON and the browser's bytes
const bytes = (...n) => new Uint8Array(n).buffer;
const same = (a, b) => JSON.stringify([...new Uint8Array(a)]) === JSON.stringify([...new Uint8Array(b)]);
ok('passkeys: base64url both ways, no padding, - and _', toB64url(bytes(0xfb, 0xef, 0xbe)) === '----' && toB64url(bytes(0xff, 0xff)) === '__8' && same(fromB64url('__8'), bytes(0xff, 0xff)) && same(fromB64url(toB64url(bytes(1, 2, 3, 4, 5))), bytes(1, 2, 3, 4, 5)));
ok('passkeys: a view of part of a buffer is just that part', toB64url(new Uint8Array([9, 0xfb, 0xef, 0xbe, 9]).subarray(1, 4)) === '----');
const made = creationOptions({ challenge: 'AQID', rp: { id: 'tyrebiter.com.au', name: 'Tyrebiter' }, user: { id: 'BAU', name: 'a@b.c', displayName: 'a@b.c' }, excludeCredentials: [{ type: 'public-key', id: 'Bgc' }], timeout: 300000 });
ok('passkeys: creation options carry bytes where the API sent base64url, the rest as it was', same(made.challenge, bytes(1, 2, 3)) && same(made.user.id, bytes(4, 5)) && made.user.name === 'a@b.c'
  && same(made.excludeCredentials[0].id, bytes(6, 7)) && made.excludeCredentials[0].type === 'public-key' && made.rp.id === 'tyrebiter.com.au' && made.timeout === 300000);
const asked = requestOptions({ challenge: 'AQID', rpId: 'tyrebiter.com.au', userVerification: 'required' });
ok('passkeys: request options too, with no passkeys named (logging in with one alone)', same(asked.challenge, bytes(1, 2, 3)) && Array.isArray(asked.allowCredentials) && asked.allowCredentials.length === 0 && asked.userVerification === 'required');
const added = credentialJson({ id: 'Bgc', rawId: bytes(6, 7), type: 'public-key', authenticatorAttachment: 'platform',
  response: { clientDataJSON: bytes(1), attestationObject: bytes(2), getTransports: () => ['internal', 'hybrid'] }, getClientExtensionResults: () => ({ credProps: { rk: true } }) });
ok('passkeys: a new passkey as the API reads it', JSON.stringify(added) === JSON.stringify({ id: 'Bgc', rawId: 'Bgc', type: 'public-key', clientExtensionResults: { credProps: { rk: true } },
  response: { clientDataJSON: 'AQ', attestationObject: 'Ag', transports: ['internal', 'hybrid'] }, authenticatorAttachment: 'platform' }), JSON.stringify(added));
const signed = credentialJson({ id: 'Bgc', rawId: bytes(6, 7), type: 'public-key', response: { clientDataJSON: bytes(1), authenticatorData: bytes(3), signature: bytes(4), userHandle: bytes(5) } });
ok('passkeys: a signed challenge as the API reads it', JSON.stringify(signed) === JSON.stringify({ id: 'Bgc', rawId: 'Bgc', type: 'public-key', clientExtensionResults: {},
  response: { clientDataJSON: 'AQ', authenticatorData: 'Aw', signature: 'BA', userHandle: 'BQ' } }), JSON.stringify(signed));
ok('passkeys: a closed prompt says nothing, anything else is an error', passkeyCancelled({ name: 'NotAllowedError' }) && passkeyCancelled({ name: 'AbortError' }) && !passkeyCancelled({ name: 'SecurityError' }) && !passkeyCancelled(null));

// the security page's lines (both websites, both apps)
ok('security: a date is Brisbane\'s day, fixed month names', securityDate('2026-12-19T15:30:00Z') === '20 December 2026' && securityDate('2027-01-01T00:00:00Z') === '1 January 2027', securityDate('2026-12-19T15:30:00Z'));
ok('security: a step\'s line, and when it was last used', stepLine('2026-12-19T01:00:00Z') === 'Added 19 December 2026'
  && stepLine('2026-12-19T01:00:00Z', '2027-02-03T02:00:00Z') === 'Added 19 December 2026 · Last used 3 February 2027', stepLine('2026-12-19T01:00:00Z', '2027-02-03T02:00:00Z'));
ok('security: each step named, a passkey by its device', stepName('passkey', 'Chrome on Mac') === 'A passkey: Chrome on Mac' && stepName('passkey', 'A passkey') === 'A passkey'
  && stepName('passkey', '') === 'A passkey' && stepName('totp', 'Authenticator app') === 'An authenticator app' && stepName('sms', null, '•••• ••• 678') === 'Text message codes: •••• ••• 678');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
