// Problems with a trade (migration 96): cancelling a sale that isn't sent, its refund, and dispute reports. The limits and
// the words the database says (dispute_limits(), dispute_reason_words(), dispute_outcome_words(), the refusals passed
// through errorWords) are held to the migration word for word, and the lines both websites and both apps show.
import fs from 'fs';
import { DISPUTE_ERRORS, DISPUTE_LIMITS, DISPUTE_OUTCOMES, DISPUTE_REASONS, DISPUTE_WORDS, disputeFacts, disputeFrom, disputeLine, disputeTextProblem, disputeWhen, outcomeWords, partyName, reasonLabel, reasonSaid, reasonWhy } from '../../src/lib/disputes.ts';
import { CANCEL_WORDS, cancelLine, cancelledLine, refundLine, sendByLine } from '../../src/lib/shipping.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { DISPUTES_PAGE, NEW_STAFF_PAGES, STAFF_NAV, TODAY_TILES } from '../../src/lib/staffWords.ts';
import { AUDIT_TARGETS, auditTarget } from '../../src/lib/adminWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m96 = fs.readFileSync(new URL('../../supabase/migrations/20261231000096_trade_problems.sql', import.meta.url), 'utf8');
const sql = (s) => s.replace(/'/g, "''");

// the limits are the database's
const lim = /'reportMin', 20, 'max', 2000, 'replyMin', 2, 'messages', 60, 'pictures', 5, 'picturesAll', 20,\s+'pictureBytes', 2097152, 'days', 30, 'arriveDays', 7, 'answerDays', 2, 'reviewDays', 5, 'keepYears', 2/;
ok('limits: as dispute_limits() has them', lim.test(m96) && DISPUTE_LIMITS.reportMin === 20 && DISPUTE_LIMITS.max === 2000 && DISPUTE_LIMITS.replyMin === 2
  && DISPUTE_LIMITS.messages === 60 && DISPUTE_LIMITS.pictures === 5 && DISPUTE_LIMITS.picturesAll === 20 && DISPUTE_LIMITS.pictureBytes === 2097152
  && DISPUTE_LIMITS.days === 30 && DISPUTE_LIMITS.arriveDays === 7 && DISPUTE_LIMITS.answerDays === 2 && DISPUTE_LIMITS.reviewDays === 5 && DISPUTE_LIMITS.keepYears === 2);
ok('limits: the tables and functions keep to them', m96.includes('octet_length(bytes) between 100 and 2097152') && m96.includes('>= 5 then raise exception \'trade_dispute:up to 5 pictures with each message\'')
  && m96.includes(">= 20 then raise exception 'trade_dispute:a dispute report can have up to 20 pictures'") && m96.includes(">= 60 then") && m96.includes("interval '30 days'")
  && m96.includes("interval '7 days'") && m96.includes("interval '2 years'"));

// each reason and outcome, word for word with the database
for (const [key, , , said] of DISPUTE_REASONS) {
  ok(`reasons: ${key} is told to the seller as the database says it`, m96.includes(`'${key}' then '${sql(said)}'`) || (key === 'other' && m96.includes(`else '${sql(said)}' end`)), said);
  ok(`reasons: ${key} is one the table takes`, m96.includes(`'${key}'`));
}
ok('reasons: six, in the order the form shows them', DISPUTE_REASONS.map((r) => r[0]).join() === 'not_arrived,not_as_described,faulty,cant_arrange,no_refund,other'
  && m96.includes("array['not_arrived', 'not_as_described', 'faulty', 'cant_arrange', 'no_refund', 'other']"));
for (const [key, , words] of DISPUTE_OUTCOMES) ok(`outcomes: ${key} as the database says it`, m96.includes(`'${key}' then '${sql(words)}'`), words);
ok('outcomes: the five our team chooses from', m96.includes("p_outcome not in ('sorted', 'refunded', 'sent', 'no_action', 'unresolved')") && DISPUTE_OUTCOMES.length === 5);
ok('words: a reason and an outcome by key', reasonLabel('faulty') === "It's faulty" && reasonSaid('cant_arrange') === "they can't arrange shipping or pick-up with you"
  && reasonLabel('nonsense') === 'Something else' && outcomeWords('sent') === 'The seller has shown it was sent.' && outcomeWords('nope') === '');

// the database's refusals, passed through errorWords as people read them
for (const [code, words] of [
  ['trade_cancel', "this sale is already cancelled"], ['trade_cancel', "the seller hasn''t confirmed your payment yet. If you''ve paid and they don''t, file a dispute report"],
  ['trade_refund', "only a sale that''s been cancelled is refunded here"], ['trade_dispute', "this dispute report is closed"], ['trade_dispute', "keep it to 2,000 characters"],
  ['trade_dispute', "write what you want to say"]]) {
  const said = words.replace(/''/g, "'");
  const out = errorWords(`${code}:${said}`).text;
  ok(`refusals: "${said.slice(0, 30)}…" passed through`, m96.includes(`'${code}:${words}'`) && out === said[0].toUpperCase() + said.slice(1) + (/[.!?]$/.test(said) ? '' : '.'), out);
}
ok('refusals: the day it can be cancelled from', errorWords("trade_cancel:you can cancel it from Tuesday 12 January, if it hasn't been sent by then").text
  === "You can cancel it from Tuesday 12 January, if it hasn't been sent by then.");
ok('refusals: the form says the same as the database before sending', disputeTextProblem('Broken.', true) === "Say what's happened and what you've done to sort it out with the seller, in at least 20 characters."
  && m96.includes("'trade_dispute:say what''s happened and what you''ve done to sort it out with the seller, in at least 20 characters'")
  && disputeTextProblem(' ', false) === 'Write what you want to say.' && disputeTextProblem('x'.repeat(2001), false) === 'Keep it to 2,000 characters.'
  && disputeTextProblem('  The pin   is bent and won\'t fit.  ', true) === null);
ok('refusals: the API\'s own', DISPUTE_ERRORS.logIn === 'Log in first.' && Object.values(DISPUTE_ERRORS).every((w) => /^[A-Z].*\.$/.test(w)));

// cancelling: the lines while it's late, a cancelled sale and its refund
ok('cancel: the buyer can now', cancelLine('2027-01-12', true, false) === "It's more than a week since the seller confirmed your payment, so you can cancel the sale. Ask the seller first: it may be on its way and just not marked as sent.");
ok('cancel: the buyer from a day', cancelLine('2027-01-12', false, false) === 'If it still isn\'t sent, you can cancel the sale from Tuesday 12 January.');
ok('cancel: the seller is told', cancelLine('2027-01-12', false, true) === "If it isn't marked as sent, your buyer can cancel the sale from Tuesday 12 January."
  && cancelLine(null, true, true) === "Your buyer can now cancel the sale. Send it and mark it as sent, or tell them what's holding it up.");
ok('cancel: nothing without a day', cancelLine(null, false, false) === null && cancelLine('2027-02-30', false, true) === null);
ok('cancel: who cancelled it', cancelledLine('2027-01-12', 'buyer', false) === "You cancelled this sale on Tuesday 12 January, because it wasn't sent."
  && cancelledLine('2027-01-12', 'buyer', true) === "Your buyer cancelled this sale on Tuesday 12 January: it wasn't marked as sent within a week of their payment."
  && cancelledLine('2027-01-12', 'staff', false) === 'Our team cancelled this sale on Tuesday 12 January.' && cancelledLine(null, null, true) === 'This sale was cancelled.');
ok('cancel: the refund the seller owes', refundLine(150, null, true) === 'Refund them the full $150 straight away, only to the account it came from (never to a different one someone asks for), then tell them here that you have.'
  && refundLine(52.5, null, false) === 'The seller must refund your $52.50 straight away, to the account it came from.');
ok('cancel: and once they say they have', refundLine(150, '2027-01-14', true) === 'You told your buyer you refunded them on Thursday 14 January.'
  && refundLine(150, '2027-01-14', false) === 'The seller says they refunded your $150 on Thursday 14 January. Check your bank account.' && refundLine(null, null, false) === null);
ok('cancel: the late line points at the seller first, then the cancel', sendByLine('2027-01-11', false, 'late') === "It was due to be sent by Monday 11 January and isn't marked as sent yet. Ask the seller what's happening.");
ok('cancel: the words', CANCEL_WORDS.button === 'Cancel the sale' && CANCEL_WORDS.confirmLead('$52') === "We'll tell the seller to refund your $52 straight away, to the account it came from. You can't undo it."
  && CANCEL_WORDS.refunded === "I've refunded them");
ok('cancel: the database\'s notices say the same', m96.includes("'trade_cancel:you can cancel it from %, if it hasn''t been sent by then'")
  && m96.includes("Refund them the full ' || v_money") && m96.includes("only to the account it came from"));

// a report's line on a purchase and a sale
ok('reports: the buyer\'s', disputeLine({ status: 'open', reason: 'cant_arrange', day: '2027-01-12' }, false) === "You filed a dispute report on Tuesday 12 January: you can't arrange shipping or pick-up."
  && disputeLine({ status: 'open', reason: 'faulty', day: '2027-01-12' }, false) === "You filed a dispute report on Tuesday 12 January: it's faulty."
  && disputeLine({ status: 'open', reason: 'no_refund', day: null }, false) === "You filed a dispute report: you haven't been refunded.");
ok('reports: the seller\'s', disputeLine({ status: 'open', reason: 'not_arrived', day: '2027-01-12' }, true)
  === "Your buyer filed a dispute report on Tuesday 12 January: they say it hasn't arrived. Give your side on the report within 2 business days.");
ok('reports: closed, with how it ended', disputeLine({ status: 'closed', outcome: 'refunded', day: '2027-01-12', closed_day: '2027-01-15' }, true)
  === 'The dispute report was closed on Friday 15 January. The seller has refunded the buyer.' && disputeLine(null, false) === null);
ok('reports: when something was said, on Brisbane\'s clock', disputeWhen('2027-01-12T03:05:00Z') === '12 January, 1:05 pm' && disputeWhen('2027-01-11T14:30:00Z') === '12 January, 12:30 am'
  && disputeWhen('nope') === '');
ok('reports: the words', DISPUTE_WORDS.file === 'File a dispute report' && DISPUTE_WORDS.until('Friday 22 January') === 'You can file one until Friday 22 January.');

// our team's page: in the menu, the new website's only, a tile, and the admin log names the report
ok('staff: in the menu after sales that fell through', STAFF_NAV.findIndex(([h]) => h === '/admin/disputes') === STAFF_NAV.findIndex(([h]) => h === '/admin/sales-problems') + 1
  && NEW_STAFF_PAGES.includes('/admin/disputes'));
ok('staff: the dashboard\'s tile is admin_today()\'s', TODAY_TILES.some(([, k, h]) => k === 'disputes' && h === '/admin/disputes') && m96.includes("'disputes', (select count(*) from trade_disputes where status = 'open')"));
ok('staff: the admin log names the report', AUDIT_TARGETS.includes('disputeId') && auditTarget({ disputeId: 7, do: 'close' }) === 'disputeId:7');
const STAFF_BAD = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference|\blots?\b/i;
const words = JSON.stringify(DISPUTES_PAGE) + DISPUTES_PAGE.waiting('buyer') + DISPUTES_PAGE.messages(2) + DISPUTES_PAGE.people('a', 'b') + DISPUTES_PAGE.closedOn('x');
ok('staff: in the marketplace\'s words', !STAFF_BAD.test(words), (words.match(STAFF_BAD) || [])[0]);

// a report as each side reads it, both websites and both apps
ok('reasons: why one can\'t be chosen yet, as a sentence', reasonWhy("from Monday 21 December, 7 days after you paid, if it hasn't arrived") === "From Monday 21 December, 7 days after you paid, if it hasn't arrived."
  && reasonWhy('too late!') === 'Too late!' && reasonWhy(null) === '' && reasonWhy('  ') === '');
ok('messages: who said it', disputeFrom({ role: 'buyer', mine: true }) === 'You' && disputeFrom({ role: 'buyer' }) === 'The buyer' && disputeFrom({ role: 'seller', to: 'both' }) === 'The seller'
  && disputeFrom({ role: 'staff', to: 'both' }) === 'Tyrebiter' && disputeFrom({ role: 'staff', to: 'buyer' }) === 'Tyrebiter (to the buyer only)' && disputeFrom({ role: 'staff', to: 'seller' }) === 'Tyrebiter (to the seller only)'
  && disputeFrom({ role: 'staff', to: 'seller', mine: true }) === 'You (to the seller only)' && disputeFrom({ role: 'staff', to: 'both', mine: true }) === 'You');
ok('the other side: their business with their name', partyName({ name: 'Wes Ward', company: 'Westside Trucks Pty Ltd' }) === 'Westside Trucks Pty Ltd (Wes Ward)' && partyName({ name: 'Tia Tester' }) === 'Tia Tester'
  && partyName({ company: 'Westside Trucks Pty Ltd' }) === 'Westside Trucks Pty Ltd' && partyName(null) === '');
{
  const sale = { total: 215, delivery: 'Courier Australia-wide', kind: 'ship', status: 'paid', paid_at: '2026-12-14T00:10:00Z' };
  const says = (o, seller = false) => Object.fromEntries(disputeFacts({ ...sale, ...o }, seller));
  ok('the sale: what it came to, paid and not sent', JSON.stringify(says({})) === JSON.stringify({ Total: '$215 · Courier Australia-wide', Paid: disputeWhen(sale.paid_at), Sent: 'Not marked as sent' }), JSON.stringify(says({})));
  ok('the sale: the buyer says they\'ve paid, until the seller confirms', says({ paid_at: null, buyer_says_paid_at: '2026-12-15T00:00:00Z' }).Paid === disputeWhen('2026-12-15T00:00:00Z') && says({ paid_at: null }).Paid === '–');
  ok('the sale: sent, with its tracking', says({ sent_at: '2026-12-16T01:00:00Z', sent_courier: 'Australia Post', sent_number: '33ABC1234567' }).Sent
    === `${disputeWhen('2026-12-16T01:00:00Z')} · Tracking number: 33ABC1234567 (Australia Post).`);
  ok('the sale: picked up, nothing to send', !('Sent' in says({ kind: 'pickup' })));
  const gone = says({ status: 'cancelled', cancelled_by: 'buyer' }, true);
  ok('the sale: cancelled, and whether it\'s refunded', gone.Cancelled === cancelledLine(null, 'buyer', true) && gone.Refunded === '–', JSON.stringify(gone));
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
