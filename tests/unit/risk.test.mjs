// Risk scores (migration 100): each member's risk with the reasons behind it, so our team looks at the riskiest first.
// The numbers and reasons are the database's (risk_limits(), risk_reason(), member_risk()); the words put each one for
// our team, and Privacy tells members (APP 1.7 and 1.8: what's decided by a program alone, and what a program helps a
// person decide).
import fs from 'fs';
import {
  RISK_LEVELS, RISK_LIMITS, RISK_PAGE, RISK_REASON_KEYS, atRisk, riskChip, riskLevel, riskPoints, riskReasonLine, riskReasonsLine, riskScore,
} from '../../src/lib/riskWords.ts';
import { PATTERN_KIND_KEYS } from '../../src/lib/patternWords.ts';
import { QUEUE_KINDS, QUEUE_PAGE } from '../../src/lib/queueWords.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { AUDIT_TARGETS, auditTarget } from '../../src/lib/adminWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m100 = fs.readFileSync(new URL('../../supabase/migrations/20261231000100_risk_scores.sql', import.meta.url), 'utf8');
// the latest copy of a function: member_risk() and risk_limits() were last changed by migration 147 (the cards Stripe
// blocked a payment on; held to the ones before by unit cardblocks)
const MIGS = new URL('../../supabase/migrations/', import.meta.url);
const latest = (name) => {
  for (const f of fs.readdirSync(MIGS).sort().reverse()) {
    const sql = fs.readFileSync(new URL(f, MIGS), 'utf8');
    const i = sql.lastIndexOf(`create or replace function public.${name}(`);
    if (i >= 0) return sql.slice(i, sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', i) + 6) - 1) + 3);
  }
  return '';
};
const memberRisk = latest('member_risk');

// ----- the database's numbers and reasons -----
const limits = JSON.parse(latest('risk_limits').match(/select '(\{"levels"[^']+\})'::jsonb/)[1]);
ok('limits: as risk_limits() has them', JSON.stringify(limits) === JSON.stringify(RISK_LIMITS), JSON.stringify(limits));
ok('reasons: every pattern kind is one', PATTERN_KIND_KEYS.every((k) => RISK_REASON_KEYS.includes(k)) && /risk_reason\(r\.kind, r\.c,/.test(memberRisk));
const own = RISK_REASON_KEYS.filter((k) => !PATTERN_KIND_KEYS.includes(k));
const found = [...memberRisk.matchAll(/risk_reason\('([a-z_]+)'/g)].map((x) => x[1]);
ok('reasons: member_risk() works out each of the rest, and nothing else', JSON.stringify([...new Set(found)].sort()) === JSON.stringify([...own].sort()), JSON.stringify(found));
ok('reasons: a line for each', RISK_REASON_KEYS.every((k) => riskReasonLine({ key: k, count: 1 }) !== 'Something else on their account' && riskReasonLine({ key: k, count: 3 }).length > 10),
  RISK_REASON_KEYS.filter((k) => riskReasonLine({ key: k, count: 1 }) === 'Something else on their account').join());
ok('levels: elevated and high, as the table keeps them', /level text not null check \(level in \('elevated', 'high'\)\)/.test(m100)
  && Object.keys(RISK_LEVELS).join() === 'normal,elevated,high');

// ----- the points, the score and the level (risk_reason(), member_risk()) -----
for (const [key, count, want] of [['unpaid', 1, 20], ['unpaid', 2, 45], ['unpaid', 9, 45], ['negative', 1, 5], ['negative', 2, 10], ['negative', 3, 20], ['negative', 30, 20],
  ['chargeback', 4, 50], ['new', 1, 10], ['new', 0, 0], ['nothing', 2, 0], ['linked_closed', 2, 40]]) {
  ok(`points: ${key} ×${count}`, riskPoints(key, count) === want, String(riskPoints(key, count)));
}
ok('levels: elevated from 30, high from 60', riskLevel(0) === 'normal' && riskLevel(29) === 'normal' && riskLevel(30) === 'elevated' && riskLevel(59) === 'elevated'
  && riskLevel(60) === 'high' && riskLevel(99) === 'high');
ok('score: the points added up', riskScore([{ key: 'chargeback', count: 1 }, { key: 'new', count: 1 }]) === 60
  && riskScore([{ key: 'card_elevated', count: 1 }, { key: 'new', count: 1 }]) === 30 && riskScore([]) === 0);
ok('score: never over 99', riskScore([{ key: 'linked_closed', count: 1 }, { key: 'card_highest', count: 1 }, { key: 'negative', count: 3 }]) === 99);
ok('score: two unpaid sales in a year are elevated (eBay lets sellers block buyers with two); one isn\'t',
  riskLevel(riskScore([{ key: 'unpaid', count: 2 }])) === 'elevated' && riskLevel(riskScore([{ key: 'unpaid', count: 1 }])) === 'normal');
ok('score: a new account alone is normal; with a card Stripe rated elevated, elevated (as Stripe asks for a closer look)',
  riskLevel(riskScore([{ key: 'new', count: 1 }])) === 'normal' && riskLevel(riskScore([{ key: 'new', count: 1 }, { key: 'card_elevated', count: 1 }])) === 'elevated');

// ----- the words -----
for (const [r, want] of [
  [{ key: 'unpaid', count: 1 }, "A sale that fell through: they didn't pay, pulled out or couldn't be reached"],
  [{ key: 'unpaid', count: 2 }, "2 sales that fell through: they didn't pay, pulled out or couldn't be reached"],
  [{ key: 'negative', count: 3 }, 'Negative feedback from 3 members'],
  [{ key: 'chargeback', count: 1 }, 'A card payment disputed with their bank'],
  [{ key: 'card_highest', count: 2 }, '2 card payments Stripe rated highest risk'],
  [{ key: 'shill_seller', count: 1 }, 'Someone linked to them bids on their auctions'],
  [{ key: 'linked_bidder', count: 2 }, "Bidding for someone they're linked to (2)"],
  [{ key: 'new', count: 1 }, 'An account under 30 days old'],
  [{ key: 'dispute_open', count: 2 }, '2 dispute reports about their sales are open'],
]) ok(`line: ${r.key} ×${r.count}`, riskReasonLine(r) === want, riskReasonLine(r));
ok('line: the biggest three, then how many more', riskReasonsLine([{ key: 'chargeback', count: 1 }, { key: 'new', count: 1 }]) === 'A card payment disputed with their bank · An account under 30 days old'
  && riskReasonsLine([{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }, { key: 'e' }]).endsWith(' · 2 more') && riskReasonsLine(null) === '' && riskReasonsLine([null, 3]) === '');
ok('chip: elevated and high; normal only when asked', riskChip({ score: 72, level: 'high' })?.text === 'High risk · 72' && riskChip({ score: 45, level: 'elevated' })?.colour === 'sun'
  && riskChip({ score: 10, level: 'normal' }) === null && riskChip({ score: 10, level: 'normal' }, true)?.text === 'Normal risk · 10' && riskChip(null) === null
  && riskChip({ score: 61 })?.level === 'high');
ok('at risk: elevated or high', atRisk({ level: 'elevated' }) && atRisk({ level: 'high' }) && !atRisk({ level: 'normal' }) && !atRisk(null));
ok('page: its lines', RISK_PAGE.score(72) === '72 out of 99' && RISK_PAGE.points(20) === '+20' && RISK_PAGE.queueTitle(61) === 'High risk · 61'
  && RISK_PAGE.seen('Ada Admin', 'Tue 22 Dec', 60, 'Called their bank.') === 'Ada Admin said it looks fine at 60, Tue 22 Dec: "Called their bank."'
  && RISK_PAGE.seen(null, 'Tue 22 Dec', 60, null) === 'Our team said it looks fine at 60, Tue 22 Dec' && RISK_PAGE.howLines.length === 4);
ok('page: how it\'s worked out, in the numbers it uses', RISK_PAGE.howLines[0] === 'Each reason adds points, up to 99: elevated from 30, high from 60.'
  && RISK_PAGE.howLines[1].includes('for 90 days') && RISK_PAGE.howLines[1].includes('for 30 days') && RISK_PAGE.howLines[1].includes('first 30'));

// ----- the queue, the staff action and the admin log -----
const kind = QUEUE_KINDS.find((k) => k.key === 'risk');
ok('queue: a member at high risk, with why it\'s due when it is', kind?.label === 'Member at high risk' && kind.tab === 'High risk' && kind.basis.includes('next business day')
  && QUEUE_PAGE.riskiest === 'Riskiest first');
ok('queue: only high risk, and not when a pattern of theirs is there already', /where r\.level = 'high' and \(r\.seen_at is null or r\.score > r\.seen_score\)/.test(m100)
  && /not exists \(select 1 from member_patterns mp where mp\.user_id = r\.user_id and mp\.status = 'open'\)/.test(m100));
ok('action: its words', !!ACTION_WORDS.riskMember && !!ACTION_WORDS.riskDo && ACTION_WORDS.riskSeen.includes('only if their risk goes up'));
ok('admin log: the member is the target', AUDIT_TARGETS.includes('userId') && auditTarget({ do: 'seen', userId: 'abc', note: 'Called their bank.' }) === 'userId:abc');
const passed = errorWords("risk:their risk isn't elevated or high now");
ok('refusals: the database\'s own words pass through', passed.text === "Their risk isn't elevated or high now." && !passed.unexpected, JSON.stringify(passed));

// ----- staff words: never the agent model's, and a listing is never a lot -----
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;
const lines = RISK_REASON_KEYS.flatMap((k) => [riskReasonLine({ key: k, count: 1 }), riskReasonLine({ key: k, count: 2 })]);
const fns = Object.fromEntries(Object.entries(RISK_PAGE).filter(([, v]) => typeof v === 'function').map(([k, f]) => [k, f('X', 'Y', 3, 'Z')]));
const said = JSON.stringify([RISK_PAGE, fns, RISK_LEVELS, lines, kind, QUEUE_PAGE.riskAgain, ACTION_WORDS.riskMember, ACTION_WORDS.riskDo, ACTION_WORDS.riskSeen]);
ok('words: never the agent model\'s', !AGENT.test(said) && !/\blots?\b/i.test(said), said.match(AGENT)?.[0] || said.match(/\blots?\b/i)?.[0]);

// ----- what members are told -----
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('privacy: Stripe\'s rating of a card payment to us (migration 130: a top-up, a listing fee, a store or a monthly invoice)', /When you pay us by card \(a top-up, a listing fee or promotion, a vehicle check or history report, your store, or your monthly invoice\)/.test(privacy['What we collect'])
  && /how risky its fraud checks rated the payment/.test(privacy['What we collect']));
ok('privacy: risk scores: what goes into them, that a person decides, and who sees them', /risk score/.test(privacy['Risk scores'] || '')
  && /without a person looking/.test(privacy['Risk scores']) && /Only our team sees it/.test(privacy['Risk scores'])
  && ['card payments to us', 'disputed with their bank', 'fell through', 'in time', 'dispute reports', 'negative feedback', 'cash-outs', 'how new'].every((w) => privacy['Risk scores'].includes(w)),
  privacy['Risk scores']);
const adm = privacy['Decisions made with computer programs'] || '';
ok('privacy: decisions made by a program alone, and those a program helps a person make (APP 1.8)', /made by a program alone/.test(adm) && /decline a card payment they rate as too risky/.test(adm)
  && /closed straight away/.test(adm) && /our team decides/.test(adm) && /risk scores/.test(adm) && /a person will look at it again/.test(adm), adm);
ok('privacy: and the kinds of information they use', /They use the information under What we collect and Linked accounts/.test(adm));
ok('privacy: how long a risk score is kept', /A risk score is kept only while it's elevated or high/.test(privacy['How long we keep it']));

console.log(`risk: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
