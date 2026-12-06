// Creators: codes, links, the commission sums, withholding, statement months and the words for the database's answers.
// node --experimental-strip-types tests/unit/creators.test.mjs
import fs from 'fs';
import path from 'path';
import { CODE_RE, cleanCode, isCode, codeFromHandle, creatorLink, sitePath, landingPath, commissionBase, commissionFor, withholdingFor, monthKey,
  isMonthKey, monthLabel, payByLabel, prevMonth, lineLabel, statementTitle, statementNumber, creatorError, LINK_DAYS, RCTI_TERMS, SUPPLY_WORDS } from '../../src/lib/creators.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20261202000042_creators.sql'), 'utf8');

// codes: the database's rule, word for word
ok("codes: the rule is the database's, word for word", sql.includes(`code ~ '${CODE_RE.source}'`) && sql.includes(`v_code !~ '${CODE_RE.source}'`), CODE_RE.source);
ok('codes: 3 to 24 lower-case letters, numbers or hyphens', isCode('bigrigdave') && isCode('sam-hauls') && isCode('abc') && isCode('a'.repeat(24))
  && !isCode('ab') && !isCode('a'.repeat(25)) && !isCode('-dave') && !isCode('dave-') && !isCode('dave_s') && !isCode('dave smith') && !isCode(''));
ok('codes: case and a leading @ are ignored', cleanCode('@BigRigDave ') === 'bigrigdave' && isCode('@BigRigDave'));
ok('codes: suggested from a handle', codeFromHandle('@Big Rig Dave') === 'big-rig-dave' && codeFromHandle('@sam_hauls!!') === 'sam-hauls' && codeFromHandle('@x') === ''
  && codeFromHandle('@' + 'a'.repeat(30)).length === 24, codeFromHandle('@sam_hauls!!'));

// links
ok('link: the code on our site', creatorLink('https://supertrucker.com.au/', 'BigRigDave') === 'https://supertrucker.com.au/c/bigrigdave');
ok('link: to one truck', creatorLink('https://supertrucker.com.au', 'dave', '/lot/1234') === 'https://supertrucker.com.au/c/dave?to=%2Flot%2F1234');
ok('link: a pasted address on our site becomes its page', sitePath('https://www.supertrucker.com.au/lot/1234?x=1', 'https://supertrucker.com.au') === '/lot/1234?x=1'
  && sitePath('/lot/9', 'https://supertrucker.com.au') === '/lot/9' && sitePath('supertrucker.com.au/lot/5', 'https://supertrucker.com.au') === '/lot/5');
ok("link: another website isn't ours", sitePath('https://evil.example/lot/1', 'https://supertrucker.com.au') === null && sitePath('//evil.example/x', 'https://supertrucker.com.au') === null
  && sitePath('', 'https://supertrucker.com.au') === null);
ok('link: the page it lands on is tagged for Insights, unless it already is', landingPath('/lot/12', 'Dave') === '/lot/12?utm_source=creator&utm_medium=creator&utm_campaign=dave'
  && landingPath('/?utm_source=x', 'dave') === '/?utm_source=x', landingPath('/lot/12', 'Dave'));
ok('link: counts for 30 days (clause 6.2)', LINK_DAYS === 30 && /interval '30 days'/.test(sql));

// the money (clause 6): the database's sums
ok('commission: our premium before GST, without the transport', commissionBase(6440, 500) === 5940 && commissionBase(100, 200) === 0);
let k = commissionFor(5940, 0, 0.5, true);
ok('commission: the agreement\'s example: half of $5,940 is $2,970, plus $297 GST (clause 6.7)', k.base === 5940 && k.amount === 2970 && k.gst === 297, JSON.stringify(k));
k = commissionFor(40.5, 0, 0.5, false); ok('commission: to the cent, and no GST for a creator who isn\'t registered', k.amount === 20.25 && k.gst === 0, JSON.stringify(k));
k = commissionFor(67.55, 0, 0.5, false); ok('commission: half a cent rounds up, as the database rounds', k.amount === 33.78, JSON.stringify(k));
ok('withholding: 47% without an ABN, on a payment over $75 (clause 8.2)', withholdingFor(1370.25, 0, { abn: false }) === 644.02);
ok("withholding: none with an ABN, with the ATO's statement by a supplier, or on $75 or less", withholdingFor(1370.25, 0, { abn: true }) === 0
  && withholdingFor(1370.25, 0, { abn: false, statement: true }) === 0 && withholdingFor(75, 0, { abn: false }) === 0);
ok("settings: the migration's defaults are the ones this file assumes", /"commission_rate": 0\.5/.test(sql) && /"min_payout": 50/.test(sql) && /"no_abn_rate": 0\.47/.test(sql) && /"no_abn_threshold": 75/.test(sql));

// statement months, in Brisbane time
ok('months: Brisbane time', monthKey('2026-11-30T14:30:00Z') === '2026-12' && monthKey('2026-11-30T13:59:00Z') === '2026-11');
ok('months: names, and the 15th of the next month (clause 8.1)', monthLabel('2026-11') === 'November 2026' && monthLabel('2026-11-01') === 'November 2026'
  && payByLabel('2026-11') === '15 December 2026' && payByLabel('2026-12') === '15 January 2027');
ok('months: the one before', prevMonth('2027-01') === '2026-12' && prevMonth('2026-11') === '2026-10');
ok('months: only real ones', isMonthKey('2026-11') && !isMonthKey('2026-13') && !isMonthKey('2026-1') && !isMonthKey('x') && !isMonthKey(null));

// statements
ok('statement: a recipient-created tax invoice for a creator registered for GST, otherwise a commission statement', statementTitle(true) === 'Recipient created tax invoice' && statementTitle(false) === 'Commission statement');
ok('statement: numbered per creator and month', statementNumber('BigRigDave', '2026-11-01') === 'ST-BIGRIGDAVE-2026-11');
ok("statement: an RCTI carries the agreement's terms (RCTI Determination 2023 s 8)", /won't issue a tax invoice/.test(RCTI_TERMS) && /registered for GST/.test(RCTI_TERMS) && /stop being registered/.test(RCTI_TERMS)
  && /written agreement/.test(RCTI_TERMS) && /Creator Agreement clause 8\.3/.test(RCTI_TERMS));
ok('statement: says what was supplied (a tax invoice describes it)', /Promotion of the Super Trucker auction and referral of buyers/.test(SUPPLY_WORDS));
ok('statement: lines name the truck, never a buyer', lineLabel({ kind: 'commission', title: '2019 Kenworth T610' }) === '2019 Kenworth T610'
  && lineLabel({ kind: 'clawback', title: '2019 Kenworth T610', note: 'Sale cancelled (clause 6.6)' }) === 'Taken back: 2019 Kenworth T610 (Sale cancelled)'
  && lineLabel({ kind: 'adjustment', note: 'Repaid commission' }) === 'Adjustment: Repaid commission');

// every answer the database gives has plain words
const codes = [...new Set([...sql.matchAll(/(?:raise exception|return) '(creator_[a-z_]+)'/g)].map((m) => m[1]))];
const missing = codes.filter((c) => !creatorError(`ERROR: ${c}`));
ok("errors: every creator answer from the database has plain words", codes.length >= 15 && missing.length === 0, missing.join(', ') || String(codes.length));
ok('errors: nothing else is taken for one', creatorError('auction_closed') === null);

console.log(`creators: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
