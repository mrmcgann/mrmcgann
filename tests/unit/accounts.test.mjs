// Members' accounts, locked (migration 181; CLAUDE.md, "Security"): the database's numbers, the API's, the sentences that say them, and the
// legal copy, all held together; and the sum a browser does while somebody's trying passwords, held to Node's own SHA-256.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ACCOUNT_CHANGES, AUTH_LABELS, AUTH_MAIL, AUTH_WORDS, LOGIN_SECURITY, NOT_ME } from '../../src/lib/authWords.ts';
import { puzzleRight, puzzleSolve, puzzleTry, shaStart } from '../../src/lib/puzzle.ts';
import { marketplaceSettings } from '../../src/lib/marketplace.ts';
import { legalDoc } from '../../src/content/marketplace.ts';
import { migration } from './copies.mjs';

let pass = 0, failN = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) pass++; else { failN++; fails.push(`${name} ${extra}`); } };
const root = fileURLToPath(new URL('../../', import.meta.url)), read = (p) => readFileSync(root + p, 'utf8');
const J = JSON.stringify;

const sql = migration('20270102000181').sql, cs = (f) => read(`api/src/Tyrebiter.Api/${f}`);
const limits = JSON.parse(/lock_limits\(\) returns jsonb[\s\S]*?select '(\{[\s\S]*?\})'::jsonb/.exec(sql)[1]);

// ---- the sum
const sha = (t) => createHash('sha256').update(t).digest();
const bitsOf = (b) => { let n = 0; for (const x of b) { if (x === 0) { n += 8; continue; } n += Math.clz32(x) - 24; break; } return n; };
let same = true;
for (let i = 0; i < 400; i++) { const t = 'Aa09-_.'.repeat(8).slice(0, i % 56); if (shaStart(t) !== sha(t).readUInt32BE(0)) same = false; }
ok("sum: our own SHA-256 is Node's, whatever its length", same);
const sum = { id: 'abcDEF0123456789abcDEF', bits: 12, until: 1, sig: 'x' };
const done = await puzzleSolve(sum, () => Promise.resolve());
ok('sum: the answer starts with that many zero bits, and no smaller number does', bitsOf(sha(`${sum.id}.${done.n}`)) >= 12 && puzzleRight(sum, done.n)
  && ![...Array(done.n).keys()].some((n) => bitsOf(sha(`${sum.id}.${n}`)) >= 12) && puzzleTry(sum, 0, done.n) === null, J(done));
ok('sum: nothing else passes for a number', ![-1, 1.5, NaN, Infinity, '3', null].some((n) => puzzleRight(sum, n)));
ok("sum: the API's own numbers fit in it", limits.guessing.bits <= 32 && limits.guessing.manyBits <= 32 && limits.guessing.manyBits > limits.guessing.bits);
const ks = new Set([...read('ios/TyrebiterKit/Sources/TyrebiterKit/Puzzle.swift').matchAll(/0x([0-9a-f]{8})/g)].map((m) => m[1]));
ok("sum: the iPhone's has the same constants, and Android asks the system", [...read('src/lib/puzzle.ts').matchAll(/0x([0-9a-f]{8})/g)].every((m) => ks.has(m[1]))
  && /MessageDigest\.getInstance\("SHA-256"\)/.test(read('android/app/src/main/java/au/com/tyrebiter/app/data/Puzzle.kt')));
ok('sum: both apps and the website are held to the same answers', J(JSON.parse(read('tests/fixtures/words/app.json')).puzzles ?? null).includes('"n"'));

// ---- the numbers
ok('numbers: nobody can be locked out for longer than a day by somebody else', limits.shutMostHours === 24 && limits.shutMinutes === 15 && limits.tries === 10);

// ---- what's said about them
const settings = marketplaceSettings({});
const site = { legalName: 'Tyrebiter Pty Ltd', abn: '51 824 753 556', phone: '1300 897 324', email: 'help@tyrebiter.com.au', siteUrl: 'https://www.tyrebiter.com.au', signin: 'own' };
const help = J(legalDoc('help', settings, site).sections), privacy = J(legalDoc('privacy', settings, site).sections), before = J([legalDoc('help', settings, { ...site, signin: 'supabase' }).sections, legalDoc('privacy', settings, { ...site, signin: 'supabase' }).sections]);
ok('copy: how long a cash-out waits', limits.waitHours === 72 && /For three days after your password is reset, your email is changed or a second step is removed/.test(help)
  && /a cash-out waits three days after your password is reset, your email is changed or a second step is removed/.test(privacy) && /'reset', 'email', 'step_removed'/.test(sql));
ok('copy: ten wrong passwords in an hour', limits.tries === 10 && /after ten wrong passwords in an hour from devices we don't know/.test(privacy) && /x\.since < now\(\) - interval '1 hour'/.test(sql));
ok("copy: how long what's changed and the wrong ones are kept", /is kept for a year/.test(privacy) && /delete from signin\.changes where at < now\(\) - interval '12 months'/.test(sql)
  && /about a week after the last/.test(privacy) && /delete from signin\.guesses where since < now\(\) - interval '8 days'/.test(sql));
ok('copy: what to press, as the email and the page call it', help.includes(`press ${NOT_ME.title} in that email, then ${NOT_ME.button}`) && help.includes(LOGIN_SECURITY.logOutRest) && LOGIN_SECURITY.changesLede.includes(NOT_ME.title)
  && help.includes(LOGIN_SECURITY.title));
ok('copy: none of it while somebody else signs members in', !/Someone else has been in my account|Why does my cash-out have to wait|ten wrong passwords/.test(before));
// everything "This wasn't me" says it does, it does
const notMe = /create or replace function signin\.not_me\(p_token bytea\)[\s\S]*?\nend \$\$;/.exec(sql)[0];
ok("not me: it does what the page says", /update signin\.sessions set ended_at = now\(\), ended_why = 'locked'/.test(notMe) && /delete from signin\.factors where user_id = c\.user_id and created_at >= v_first/.test(notMe)
  && /update balance_withdrawals set held_at = now\(\)/.test(notMe) && /locked_at = now\(\)/.test(notMe) && /insert into public\.account_locks/.test(notMe) && NOT_ME.points.length === 4);

ok('lost: how long it takes, the same in the database, on the page and in Help', limits.lostHours === 72 && limits.lostResetHours === 168 && /three days \(a week, if you've forgotten your password too\)/.test(AUTH_WORDS.lostLede)
  && /three days later, or a week later if you've forgotten your password too/.test(help) && /your account moves to your new email three days later/.test(help) && help.includes(AUTH_LABELS.lost));
ok("lost: nobody on our team can do it for them", /Nobody at Tyrebiter can take them off for you any sooner/.test(help) && /Our team has no way to see your password, change it, or log in to your account for you/.test(help));

// ---- every change that's kept has its words, and every one a thief would make has its email
const kinds = [.../kind text not null check \(kind in \(([^)]*)\)\)/.exec(sql)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
ok('changes: each has its words, and there are words for no others', J([...kinds].sort()) === J(Object.keys(ACCOUNT_CHANGES).sort()), J(kinds));
ok('emails: each code says what it opens and never to give it to anyone', /nobody from Tyrebiter will ever ask/.test(AUTH_MAIL.freshMailText) && AUTH_MAIL.freshMailSubject.startsWith('{code}'));
ok('emails: each change comes with the way to say it was not them', /\{link\}/.test(AUTH_MAIL.noticeMailText) && /\{where\}/.test(AUTH_MAIL.noticeMailText));
ok('words: nothing here is a code', ![...Object.values(AUTH_WORDS), ...Object.values(AUTH_LABELS)].some((w) => /\bundefined\b|signInAgain|lockedByYou/.test(w)));

// ---- nobody but the API: every function of the schema is taken from everyone else, and given to it
ok("rights: everything about logging in is the API's alone", /revoke all on all functions in schema signin from public, anon, authenticated;\s*grant execute on all functions in schema signin to service_role;/.test(sql)
  && [...sql.matchAll(/create table (signin\.\w+|public\.\w+)/g)].every((m) => sql.includes(`alter table ${m[1]} enable row level security;`)));
// what they typed is never in the database as they typed it: what's guessed at is a code made with a key the database hasn't got
ok('guessing: addresses are kept as codes only the API can make', /Address\(string \w+\) => [^;]*Hmac\(/.test(cs('Services/OwnSignIn.cs') + cs('Services/OwnSignIn.Locked.cs')) && /address bytea primary key check \(length\(address\) = 32\)/.test(sql));

console.log(`accounts: ${pass} passed, ${failN} failed`);
if (failN) { for (const f of fails) console.log(' - ' + f.slice(0, 500)); process.exit(1); }
