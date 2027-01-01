// What we keep is no use to a thief (migration 183, and 181's part of it; docs/what-we-keep.md; register section 134): each function it
// writes out again is the one before with only what's said here, what the API seals fits where it's kept, how long is said the same
// everywhere it's said, and nobody who works here is given an account number with a list. The database's own test ("what we keep") holds
// docs/what-we-keep.md to every table there is; KeptApiTests, the API.
// Run: node --experimental-strip-types tests/unit/kept.test.mjs
import fs from 'fs';
import { fnText, functionBefore, migration, migrations, withChanges, writtenAgain } from './copies.mjs';
import { asRenamed } from '../../scripts/renamed.mjs';
import { CASHOUT_WAIT, cashoutLines, cashoutStaffLine } from '../../src/lib/cashout.ts';
import { BIRTHDAY, newName, sameName } from '../../src/lib/memberWords.ts';
import { PURCHASE, accountNote } from '../../src/lib/buyWords.ts';
import { DELETE_PAGE } from '../../src/lib/pageWords.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) pass++; else fails.push(`${name} ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`.slice(0, 900)); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ---- the copies
const { file, sql } = migration('000183_');
const COPIES = {
  bank_key: [["  select case when length(", "  select case when p_account ~ '^[sx]:[0-9a-f]{32}:' then substr(p_account, 3, 32)\n    when length("]],
  seller_bank_pattern: [["if tg_op = 'UPDATE' and platform_mode()\n", "if tg_op = 'UPDATE' and platform_mode() and not only_sealing()\n"]],
  api_forget_own_password: [["  if old.password_hash is not null", "  if not only_sealing() and old.password_hash is not null"]],
  my_balance: [["'at', w.requested_at, 'paid_at', w.paid_at)", "'at', w.requested_at, 'paid_at', w.paid_at,\n                          'wait_until', case when w.status = 'requested' and w.wait_until > now() then w.wait_until end, 'wait_why', w.wait_why, 'held', w.status = 'requested' and w.held_at is not null)"]],
  balance_totals: [["'account', w.account_number, 'at', w.requested_at,\n", "'account', '•••' || right(w.account_number, 3), 'at', w.requested_at,\n                          'wait_until', case when w.wait_until > now() then w.wait_until end, 'wait_why', w.wait_why,\n"]],
  identity_hash: [["    encode(sha256(", "    identity_marked(encode(sha256("], ["'UTF8')), 'hex') end", "'UTF8')), 'hex')) end"]],
  ban_member: [["auth.uid() from identity_hashes(p.first_name, p.last_name, p.dob, p.mobile, p.email) h\n",
    "auth.uid() from (select * from identity_hashes(p.first_name, p.last_name, p.dob, p.mobile, p.email)\n      union select k.kind, k.hash from identity_keys k where k.user_id = p_user and k.kind = 'person') h\n"]],
  profile_ban_check: [["    join identity_hashes(case when", "    join (select * from identity_hashes(case when"],
    ["then new.mobile end, new.email) h\n", "then new.mobile end, new.email)\n      union select k.kind, k.hash from identity_keys k where k.user_id = new.id and k.kind = 'person' and new.id_status = 'verified') h\n"]],
  admin_audit_append_only: [["begin\n", "begin\n  if tg_op = 'DELETE' and old.at < now() - make_interval(years => (public.keep_limits()->>'saleYears')::int) then return old; end if;\n"]],
};
for (const [name, changes] of Object.entries(COPIES)) ok(`copies: ${name}() is the one before with only this`, withChanges(name, changes, file) === fnText(sql, name), withChanges(name, changes, file)?.slice(0, 300));
ok('copies: cash_out() is request_withdrawal() as it was, with the account number kept as it comes', withChanges('request_withdrawal', [['function public.request_withdrawal(', 'function public.cash_out('],
  ["          regexp_replace(coalesce(p_account, ''), '\\D', '', 'g'))", '          p_account)']], file) === fnText(sql, 'cash_out'));
const again = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))].filter((n) => functionBefore(n, file)).sort();
ok("copies: that's every one it writes out again", eq(again, [...Object.keys(COPIES), 'request_withdrawal'].sort()), again);
ok('copies: and nothing after it does (or this test moves on with it)', writtenAgain(again, file).length === 0, writtenAgain(again, file));
const m181 = migration('000181_');
ok("copies: what a buyer's given is migration 162's, and who it's for and when it changed are beside it", m181.sql.includes('alter function public.sale_contacts(uuid) rename to sale_contacts_core;') && fnText(m181.sql, 'sale_contacts').includes('r jsonb := sale_contacts_core(p_invoice)'));

// ---- what's sealed fits where it's kept (Security/Vault.cs)
const vault = read('api/src/Tyrebiter.Api/Security/Vault.cs');
ok('sealed: with AES-256-GCM, a fresh nonce each, to what it is and whose', /RandomNumberGenerator\.Fill\(all\.AsSpan\(0, 12\)\)/.test(vault) && /new AesGcm\(keys\[0\]\.Seals, 16\)/.test(vault) && /Seal\(\$"\{where\}:\{whose:D\}", account\)/.test(vault) && /Seal\(\$"payid:\{whose:D\}", payid\)/.test(vault) && /Seal\(\$"password:\{whose:D\}", hash\)/.test(vault));
const chars = (bytes) => Math.ceil(((bytes + 28) * 4) / 3); // (the nonce and the tag with it, as base64 without its end)
const within = (name, text, lo, hi) => { const m = sql.match(text); ok(`sealed: ${name} fits`, !!m && Number(m[1]) <= lo && Number(m[2]) >= hi, [m?.[0], lo, hi]); };
within('an account number', /seller_bank_account_number_check check \(account_number ~ '\^\(\[0-9\]\{5,10\}\|s:\[0-9a-f\]\{32\}:\[0-9a-f\]\{8\}\[\.\]\[A-Za-z0-9_-\]\{(\d+),(\d+)\}/, chars(5), chars(10));
within("a cash-out's", /withdrawals_account_number_check check \(account_number ~ '\^\(\[0-9\]\{5,10\}\|s:\[0-9a-f\]\{32\}:\[0-9a-f\]\{8\}\[\.\]\[A-Za-z0-9_-\]\{(\d+),(\d+)\}/, chars(5), chars(10));
within('a password', /accounts_password_hash_check check \(password_hash ~ '\^\(\\\$2\[aby\]\\\$\\d\\d\\\$\|\[ue\]:\[0-9a-f\]\{8\}\[\.\]\[A-Za-z0-9_-\]\{(\d+),(\d+)\}/, chars(60), chars(60));
ok('sealed: a PayID fits, however long', /A-Za-z0-9_-\]\{40,\}:\$' and char_length\(payid\) <= (\d+)/.test(sql) && 2 + 33 + 9 + chars(120 * 4) + 1 <= Number(/char_length\(payid\) <= (\d+)/.exec(sql)[1]) && chars(5) >= 40);
ok('sealed: nothing Postgres can\'t count to (it stops at 255)', ![...sql.matchAll(/\{\d+,(\d+)\}/g)].some((m) => Number(m[1]) > 255));
ok("sealed: and the key's never anywhere but Secret Manager", /"vault-key"\s*= "api"/.test(read('infra/secrets.tf')) && !/vault-key/.test(read('infra/secrets.tf').split('locals {')[0].match(/random_\w+[\s\S]*?\n}/g)?.join('') ?? '') && !/random_\w+" "vault/.test(read('infra/secrets.tf')));

// ---- nobody's given an account number with anything else
const last = {};
for (const f of migrations) {
  const s = asRenamed(read(`supabase/migrations/${f}`));
  for (const [, was, is] of s.matchAll(/alter function (?:public\.)?(\w+)\([^)]*\) rename to (\w+)/g)) last[is] = last[was];
  for (const n of new Set([...s.matchAll(/create or replace function (?:public\.)?(\w+)\(/g)].map((x) => x[1]))) last[n] = fnText(s, n) ?? last[n];
}
const gives = Object.entries(last).filter(([, t]) => t && /'(?:account(?:_number)?|payid)',\s*(?:\w+\.)?(?:account_number|payid)\b/.test(t)).map(([n]) => n).sort();
ok("account numbers: only ever given to whoever pays one (the buyer's purchase, and our team one at a time)", eq(gives, ['sale_contacts_core']), gives);
ok('account numbers: and our team asks for each, which is kept', /when 'bank' then \(select w\.account_number from balance_withdrawals/.test(last.admin_detail));

// ---- how long, said the same everywhere
const limits = JSON.parse(/function public\.keep_limits\(\)[\s\S]*?select '([^']+)'::jsonb/.exec(sql)[1]);
ok('how long: what the database goes by', eq(limits, { cashoutDays: 90, messageDays: 90, noticeMonths: 12, contactMonths: 12, addressMonths: 12, writtenMonths: 24, lockMonths: 24, saleYears: 7 }), limits);
const page = read('docs/what-we-keep.md');
const row = (what) => page.split('\n').find((l) => l.startsWith(`| ${what}`)) ?? '';
ok('how long: the page says the same', /sealed, 90 days after it's paid; then only its last three digits/.test(row('Cash-outs')) && /90 days; that it went stays/.test(row("Emails and app alerts we've sent")) && /12 months/.test(row('Alerts in Tyrebiter'))
  && /12 months/.test(row("Who was shown a seller's number")) && /The address 12 months after it ends/.test(row("A listing's private half")) && /The address it was sent to, 12 months/.test(row('A sale: who')) && /2 years after they're dealt with/.test(row('Contact us'))
  && /2 years/.test(row('Accounts that were locked')) && /7 years\. Nobody can change it/.test(row('What they did')));
const privacy = (title) => MARKET_PRIVACY.find(([h]) => h.replace(/^(\[\[\w+\]\])+/, '') === title)?.[1] ?? '';
const long = privacy('How long we keep it');
ok('how long: and so does Privacy', /generally 7 years/.test(long) && /are deleted a year after the sale or the listing ends/.test(long) && /Ninety days after we've paid a cash-out, all we have of the account number is its last three digits/.test(long)
  && /What our emails and alerts to you said is deleted after 90 days/.test(long) && /your notifications on Tyrebiter after 12 months/.test(long) && /shown a seller's number, or emailed a seller, is kept for 12 months/.test(long) && /report about a listing, for 2 years/.test(long) && !/delivery address and shipping/.test(long));
ok('a date of birth: Privacy says we ask, and don\'t keep it', /we ask your date of birth to check, and don't keep it/.test(privacy('What we collect')) && !/^Your name, date of birth/.test(privacy('What we collect')) && /don't keep your date of birth/.test(privacy('Keeping it safe')));
ok('locked: Privacy says what with, and who sees one', /locked with a key that's kept somewhere else/.test(privacy('Keeping it safe')) && /locked with a key that isn't kept with it/.test(privacy('Logging in')));
ok('deleted: the page says what\'s left of a cash-out', /the last three digits of the account we paid your cash-outs into/.test(DELETE_PAGE.keep));
const safety = MARKET_HELP.find(([id]) => id === 'h-scams')[2];
const answer = (q) => safety.find(([x]) => x.replace(/^(\[\[\w+\]\])+/, '') === q)?.[1] ?? '';
ok('Help: what to do when a seller\'s account changes, and how we keep things', /ring the seller on a number you've already spoken to them on/.test(answer("The seller's bank account changed after I bought something. What do I do?")) && /don't keep it/.test(answer('How do you keep my private details safe?')));

// ---- the words: a date of birth, a name that changes, where they pay, and a cash-out that waits
ok("a date of birth: it's asked for again only when it's another name", sameName('Mary-Anne', 'mary anne') && sameName("O'Brien", 'OBrien') && sameName('Zoë', 'ZOË') && !sameName('Sam', 'Sal')
  && newName({ details_done: true, first_name: 'Sam', last_name: 'Lee' }, 'Sam', 'Ng') && !newName({ details_done: true, first_name: 'Sam', last_name: 'Lee' }, 'sam', 'LEE') && !newName({ details_done: false }, 'Sam', 'Lee') && !newName(null, 'Sam', 'Lee'));
ok("a date of birth: and every page that asks says we don't keep it", /We don't keep it/.test(BIRTHDAY.hint));
ok('where they pay: nothing said unless it changed', accountNote(null) === null && accountNote({}) === null && accountNote({ changed_day: null, put_back: false }) === null && accountNote({ changed_day: '2026-12-29', put_back: false }).includes('Tuesday 29 December') && accountNote({ changed_day: '2026-12-29', put_back: true }) === PURCHASE.putBack && accountNote({ gone: true }) === PURCHASE.gone);
const now = Date.parse('2027-01-02T00:00:00Z');
const until = '2027-01-05T05:15:00Z';
ok('a cash-out that waits: said until when and why, to them and to us', cashoutLines({ wait_until: until, wait_why: 'reset' }, now).length === 1 && /from 3:15pm on Tuesday 5 January, Brisbane time\. Your password was reset/.test(cashoutLines({ wait_until: until, wait_why: 'reset' }, now)[0])
  && /^Waits until 3:15pm on Tuesday 5 January: their password was reset/.test(cashoutStaffLine({ wait_until: until, wait_why: 'reset' }, now)) && eq(cashoutLines({ wait_until: until }, Date.parse(until) + 1), []) && cashoutStaffLine({ wait_until: null }, now) === '' && cashoutLines({ held: true }, now)[0] === CASHOUT_WAIT.held,
  [cashoutLines({ wait_until: until, wait_why: 'reset' }, now), cashoutStaffLine({ wait_until: until, wait_why: 'reset' }, now)]);
const whys = [.../wait_why text check \(wait_why in \(([^)]+)\)\)/.exec(m181.sql)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
ok('a cash-out that waits: every reason the database gives has its words', eq([...whys, 'other'].sort(), Object.keys(CASHOUT_WAIT.why).sort()), whys);

console.log(`kept: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL ' + f));
process.exit(fails.length ? 1 : 0);
