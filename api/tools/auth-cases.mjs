// Signing in and joining (src/lib/authWords.ts), as cases the C# tests check against AuthWords.cs: the email, code and
// creator code checks, the join form field by field, the words' blanks and the two-step QR code. Imported by
// export-words.mjs, which writes every case to words.cases.json.
import { cleanEmail, codeDigits, emailOk, fillAuth, joinForm, joinProblems, twoStepQr, AUTH_WORDS } from '../../src/lib/authWords.ts';
import { cleanCode } from '../../src/lib/creators.ts';

const ch = (...codes) => String.fromCharCode(...codes);
// JavaScript's own edges: what trim() and \S count as space, lone surrogates, digits that aren't 0-9, case-blindness
const spaces = [ch(0xa0), ch(0xfeff), ch(0x2028), ch(0x3000), ch(0x85), ch(0x180e), ch(0x200b), '\t', '\n', '\v', '\f', ' '];
const emails = ['tia@example.com', 'a@b.c', 'tia@example', '@x.com', 'tia@.com', 'tia@x.', 'tia@@x.com', 'tia@x..com', '', ' ', 'tia example@x.com',
  'TIA@EXAMPLE.COM.AU', 'tia+trades@example.com.au', 'ölaf@bücher.de', 'tia@ex' + ch(0xd83d) + 'ample.com', 'tia@x.c' + ch(0xd83d, 0xde97), 'x@y.z@w.v',
  ...spaces.flatMap((s) => [`tia${s}x@example.com`, `${s}tia@example.com${s}`, `tia@example.com${s}`])];
const codes = ['123456', '123 456', '12-34-56', ' 123456 ', '', '12345', '1234567', ch(0x661, 0x662, 0x663, 0x664, 0x665, 0x666), '１２３４５６', 'abc123def456', '12' + ch(0xd83d) + '34'];
const creators = ['', ' ', 'big-rig-dave', ' @Big-Rig-Dave ', '@@dave', 'Dave', 'ab', 'abc', 'a-b', '-ab', 'ab-', 'a'.repeat(24), 'a'.repeat(25), 'big rig', 'big_rig',
  'ADM' + ch(0x130) + 'N', 'dav' + ch(0x17f), ch(0xfeff) + 'dave' + ch(0xa0), 'dave' + ch(0x85), 'K' + ch(0x212a) + 'k'];
const passwords = ['', 'short', '123456789', '1234567890', ' '.repeat(10), ch(0xd83d, 0xde97).repeat(5), ch(0xd83d, 0xde97).repeat(4) + 'x', ch(0xd83d).repeat(9), 'a long password'];
const terms = [true, false, 'true', 1, null, 'on'];

const form = (v) => joinForm(v);
const joins = [];
for (const [i, email] of emails.entries()) joins.push({ email, password: passwords[i % passwords.length], creator: creators[i % creators.length], terms: terms[i % terms.length] });
for (const [i, creator] of creators.entries()) joins.push({ email: 'tia@example.com', password: 'a long password', creator, terms: true });
for (const password of passwords) joins.push({ email: 'tia@example.com', password, creator: '', terms: true });
for (const t of terms) joins.push({ email: 'tia@example.com', password: 'a long password', terms: t });
joins.push({}, { email: 42, password: 1234567890, creator: 7, terms: true }, { email: null, password: null, creator: null, terms: null });

const fills = [
  [AUTH_WORDS.emailCheck, { email: 'new@x.au', old: 'old@x.au' }], [AUTH_WORDS.resetSent, { email: 'tia@example.com' }], [AUTH_WORDS.resetSent, {}],
  ['{email} and {old}', { email: '{old}', old: 'x' }], ['{email}{email}', { email: '$&$1' }], ['{ email } {e-mail} {émail} {}', { email: 'x' }], ['{a_1}', { a_1: 'y' }],
];
const qrs = ['data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg" fill="#000"><path d="M0 0h1v1z"/></svg>', 'data:image/svg+xml;utf-8,%3Csvg',
  'data:image/png;base64,AAAA', '<svg/>', 'data:image/svg+xml;utf-8,<svg>' + ch(0xe9) + ' ' + ch(0xd83d, 0xde97) + "!'()*~-_.</svg>", 'DATA:image/svg+xml;utf-8,<svg/>', ''];

export function authCases() {
  return [
    ...emails.map((input) => ({ fn: 'emailOk', input, expect: emailOk(input) ? 'true' : 'false' })),
    ...emails.map((input) => ({ fn: 'cleanEmail', input, expect: cleanEmail(input) })),
    ...codes.map((input) => ({ fn: 'codeDigits', input, expect: codeDigits(input) })),
    ...creators.map((input) => ({ fn: 'cleanCode', input, expect: cleanCode(input) })),
    ...joins.map((input) => ({ fn: 'joinProblems', input, expect: joinProblems(form(input)) })),
    ...fills.map(([text, values]) => ({ fn: 'fillAuth', input: { text, values }, expect: fillAuth(text, values) })),
    ...qrs.map((input) => ({ fn: 'twoStepQr', input, expect: twoStepQr(input) })),
  ];
}
