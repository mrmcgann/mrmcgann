// Refunds (migration 142; register section 91): a sale that falls through, the reference site's way (the seller tells us, the
// buyer confirms or 3 days pass, our team only when they disagree), and one refund flow for every fee of ours, back the
// way it was paid, with an adjustment note for a fee with a tax invoice of its own. The limits and words are the
// database's; the functions migration 142 copies are the ones they replace with only the new process added; staff,
// the API and the business API say the same.
import fs from 'fs';
import { FELL_THROUGH, FELL_THROUGH_BUYER, FELL_THROUGH_LIMITS, brisbaneWhen, ended, fellThroughBuyerLines, fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem, fellThroughSellerLine, fill } from '../../src/lib/fellThrough.ts';
import { FEE_REFUND_LIMITS, REFUNDS_PAGE, REFUND_STAFF, adjustmentNumber, feeLeftLine, refundAmount, refundChecked, refundPaper, refundProblem, refundWhere, refundWhy } from '../../src/lib/refunds.ts';
import { FAILED_SALE_REASONS, marketplaceError } from '../../src/lib/marketplace.ts';
import { SALE_WORDS } from '../../src/lib/sellWords.ts';
import { ACTION_WORDS, feeRefundNote } from '../../src/lib/adminActions.ts';
import { STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { AUDIT_TARGETS } from '../../src/lib/adminWords.ts';
import { cancelledLine } from '../../src/lib/shipping.ts';
import { gstReceiptLine } from '../../src/lib/balance.ts';
import { adjustmentNote } from '../../src/lib/paper.ts';
import { API_ENDPOINTS } from '../../src/lib/publicApi.ts';
import { errorWords as friendly } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_TERMS_VERSION } from '../../src/content/marketplace.ts';
import { QUEUE_DAYS, QUEUE_KINDS, queueDetail } from '../../src/lib/queueWords.ts';
// (the older database steps name the site our rules follow, and they're never edited: here it's put together, so the name stays out)
const NAME = ['Trade', 'Me'].join(' ');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m142file = files.find((f) => f.includes('000142_refunds'));
const m142 = read(MIG + m142file);
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
const before = (name) => { let t = null; for (const f of files) { if (f >= m142file) break; const x = fnText(read(MIG + f), name); if (x) t = x; } return t; };
const jsonOf = (name) => JSON.parse(/select '(\{[^']+\})'::jsonb/.exec(fnText(m142, name))[1]);

// ---- the limits are the database's
ok('limits: a sale that falls through, as failed_sale_limits()', JSON.stringify(jsonOf('failed_sale_limits')) === JSON.stringify(FELL_THROUGH_LIMITS), jsonOf('failed_sale_limits'));
ok('limits: refunds, as fee_refund_limits()', JSON.stringify(jsonOf('fee_refund_limits')) === JSON.stringify(FEE_REFUND_LIMITS), jsonOf('fee_refund_limits'));

// ---- the reasons, the reference site's three and ours, word for word with the database's labels
const labels = fnText(m142, 'failed_sale_reason_label');
ok("reasons: the reference site's order (no answer, not paid, pulled out, agreed, something else)", FAILED_SALE_REASONS.map(([k]) => k).join() === 'no_contact,no_pay,pulled_out,agreed,other');
for (const [k, label] of FAILED_SALE_REASONS) ok(`reasons: ${k} is worded as the database words it`, labels.includes(`'${k}' then '${label.replace(/'/g, "''")}'`), label);
ok('reasons: the database knows each reason, and only these', /reason in \('no_pay', 'pulled_out', 'no_contact', 'agreed', 'other'\)/.test(m142));
ok("reasons: the seller's options list them in the same order", /'no_contact', 'from'.*'no_pay', 'from'.*'pulled_out'.*'agreed'.*'other'/s.test(fnText(m142, 'failed_sale_options')));

// ---- what the buyer's told is word for word what the website and the apps say
const report = fnText(m142, 'seller_report_failed_sale');
for (const [k, said] of Object.entries(FELL_THROUGH_BUYER.said)) {
  const sql = said.replace(/'/g, "''");
  ok(`buyer: what the seller says (${k}) is the notice's own words`, k === 'other' ? report.includes(`else '${sql} '`) : report.includes(`'${k}' then '${sql} '`), said);
}
ok("buyer: the seller's own words quoted, ending as a sentence (as the notice ends them)", report.includes(`'They say: "' || v_note || case when v_note ~ '[.!?]$' then '' else '.' end || '" '`)
  && fill(FELL_THROUGH_BUYER.theySay, { note: ended('Nothing in my account') }) === 'They say: "Nothing in my account."'
  && fill(FELL_THROUGH_BUYER.theySay, { note: ended('Gone?') }) === 'They say: "Gone?"');
const unpaidSql = /else 'If that''s right, you don''t need to do anything: the sale is cancelled at '[\s\S]*?\(Brisbane time\)\. If you still want it, tell us on your purchase page before then\.'/.test(report);
ok("buyer: before it's paid, no answer cancels it, at a moment on Brisbane's clock (the notice says the same)", unpaidSql
  && FELL_THROUGH_BUYER.unpaid.startsWith("If that's right, you don't need to do anything: the sale is cancelled at {when} (Brisbane time). If you still want it, tell us"));
ok("buyer: once it's paid, only their yes cancels it, and the seller refunds them to the account it came from",
  report.includes("'If that''s right, confirm it on your purchase page, and the seller refunds your '") && report.includes("' to the account it came from. If you haven''t agreed, tell us there.'")
  && FELL_THROUGH_BUYER.paid === "If that's right, confirm it, and the seller refunds your {money} to the account it came from. If you haven't agreed, tell us.");

// ---- a moment as the database says it: to_char(… 'FMHH12:MIam') on 'FMDay FMDD FMMonth', Brisbane's clock
ok('when: as the notices say it', brisbaneWhen('2026-12-28T15:27:00Z') === '1:27am on Tuesday 29 December' && brisbaneWhen('2026-12-29T02:00:00Z') === '12:00pm on Tuesday 29 December'
  && brisbaneWhen('2026-12-31T14:30:00Z') === '12:30am on Friday 1 January' && brisbaneWhen(null) === '' && brisbaneWhen('nope') === '', brisbaneWhen('2026-12-28T15:27:00Z'));
ok("when: the notices' format", report.includes("lower(to_char(v_auto at time zone 'Australia/Brisbane', 'FMHH12:MIam')) || ' on '") && report.includes("to_char(v_auto at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth')"));

// ---- the seller's and the buyer's lines
const now = Date.parse('2026-12-26T00:00:00Z');
ok("seller: waiting on the buyer, before it's paid", fellThroughSellerLine({ status: 'open', reason: 'no_pay', auto_at: '2026-12-28T15:27:00Z', answer: null, staff_at: null }, now)
  === "We've asked your buyer to confirm. If they don't answer, the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time).");
ok("seller: a paid one waits on the buyer's yes, then our team", fellThroughSellerLine({ status: 'open', reason: 'agreed', auto_at: null, answer: null, staff_at: '2027-01-01T00:00:00Z' }, now) === FELL_THROUGH.waitingPaid
  && fellThroughSellerLine({ status: 'open', reason: 'agreed', auto_at: null, answer: null, staff_at: '2026-12-20T00:00:00Z' }, now) === FELL_THROUGH.staff);
ok("seller: the buyer says it's going ahead", fellThroughSellerLine({ status: 'open', reason: 'no_pay', auto_at: 'x', answer: 'going_ahead' }, now) === FELL_THROUGH.goingAhead);
ok('seller: our team said it stands, in their words', fellThroughSellerLine({ status: 'rejected', decision_note: 'Cal has paid since' }) === 'Our team looked into it and the sale stands: Cal has paid since.'
  && fellThroughSellerLine({ status: 'rejected', decision_note: null }) === 'Our team looked into it and the sale stands.');
ok("both: nothing once the seller confirmed the payment (the paid sale says so)", fellThroughSellerLine({ status: 'rejected', how: 'paid', decision_note: 'The seller confirmed the payment' }) === null
  && fellThroughBuyerLines({ status: 'rejected', how: 'paid', reason: 'no_pay', decision_note: 'The seller confirmed the payment' }, 1) === null
  && fnText(m142, 'seller_confirm_paid').includes("set status = 'rejected', how = 'paid'"));
ok('seller: withdrawn, and nothing once cancelled (the cancelled sale says how)', fellThroughSellerLine({ status: 'withdrawn' }) === FELL_THROUGH.withdrawn
  && fellThroughSellerLine({ status: 'approved' }) === null && fellThroughSellerLine(null) === null);
const b1 = fellThroughBuyerLines({ status: 'open', reason: 'no_pay', note: 'Nothing in my account', paid: false, auto_at: '2026-12-28T15:27:00Z', answer: null }, 200, now);
ok("buyer: what the seller says, their words, and when it's cancelled; their answer's wanted", b1?.ask === true && b1.title === FELL_THROUGH_BUYER.title && b1.lines.length === 3
  && b1.lines[0] === FELL_THROUGH_BUYER.said.no_pay && b1.lines[1] === 'They say: "Nothing in my account."' && b1.lines[2].includes('1:27am on Tuesday 29 December'), b1);
const b2 = fellThroughBuyerLines({ status: 'open', reason: 'agreed', note: null, paid: true, auto_at: null, answer: null, staff_at: '2026-12-20T00:00:00Z' }, 212.5, now);
ok('buyer: a paid one they agreed to cancel: the refund, and our team once 3 days pass', b2?.title === FELL_THROUGH_BUYER.titleAgreed && b2.lines.length === 3 && b2.lines[1].includes('$212.50')
  && b2.lines[2] === FELL_THROUGH_BUYER.staff, b2);
ok("buyer: answered, or how it ended", fellThroughBuyerLines({ status: 'open', reason: 'no_pay', answer: 'going_ahead' }, 1)?.lines[0] === FELL_THROUGH_BUYER.answered
  && fellThroughBuyerLines({ status: 'rejected', reason: 'no_pay', decision_note: 'They paid!' }, 1)?.lines[0] === "We've looked into it and the sale stands: They paid!"
  && fellThroughBuyerLines({ status: 'approved', reason: 'no_pay' }, 1) === null);
const choices = fellThroughChoices({ reasons: [{ reason: 'no_contact', from: '2026-12-28T15:27:00Z' }, { reason: 'agreed', from: null }] }, FAILED_SALE_REASONS);
ok("seller: the choices, one not open yet saying from when", choices.length === 2 && choices[0].label === "The buyer hasn't answered me" && choices[0].from === 'From 1:27am on Tuesday 29 December'
  && choices[1].from === null && fellThroughChoices(null, FAILED_SALE_REASONS).length === 0, choices);
ok("notes: the buyer's answer needs a few words; nothing over the limit", fellThroughNoteProblem('ok', 5) === FELL_THROUGH_BUYER.short && fellThroughNoteProblem('Paid on Friday', 5) === null
  && fellThroughNoteProblem('x'.repeat(1001)) === 'Keep it under 1,000 characters.' && fellThroughNoteProblem('') === null);
ok("seller: My listings' sale words are these (the apps read them there too)", SALE_WORDS.fellThrough === FELL_THROUGH.button && SALE_WORDS.tellHint === FELL_THROUGH.hint && SALE_WORDS.what === FELL_THROUGH.why);
ok("refusals: the seller's in the process's words", marketplaceError('not_due:the buyer has until Monday 28 December to pay') === 'The buyer has until Monday 28 December to pay. Tell us after that.'
  && /already told us/.test(marketplaceError('already_reported') || '') && friendly('fell_through:give your buyer two business days to answer you, until Monday 28 December').text
  === 'Give your buyer two business days to answer you, until Monday 28 December.', friendly('fell_through:give your buyer two business days').text);

// ---- a cancelled sale says how it fell through
ok('cancelled: how it fell through, to each side', fellThroughCancelledLine({ status: 'approved', how: 'agreed' }, '2027-01-12', true)
    === "You told us the sale wasn't going ahead and your buyer agreed, so it was cancelled on Tuesday 12 January."
  && fellThroughCancelledLine({ status: 'approved', how: 'no_answer' }, '2027-01-12', false)
    === "The seller told us the sale wasn't going ahead and you didn't answer within 3 days, so it was cancelled on Tuesday 12 January."
  && fellThroughCancelledLine({ status: 'approved', how: 'closed' }, '2027-01-12', true) === "We closed your buyer's account, so the sale was cancelled on Tuesday 12 January."
  && fellThroughCancelledLine({ status: 'approved', how: 'closed' }, null, false) === 'We looked into it and cancelled the sale.'
  && fellThroughCancelledLine({ status: 'approved', how: 'staff', decision_note: 'Cal never paid' }, '2027-01-12', true) === 'Our team looked into it and cancelled the sale on Tuesday 12 January: Cal never paid.'
  && fellThroughCancelledLine({ status: 'open' }, '2027-01-12', true) === null && fellThroughCancelledLine(null, null, true) === null);
{
  // the words match what failed_sale_cancel() tells each side
  const cancel = fnText(m142, 'failed_sale_cancel');
  ok("cancelled: the lines say what the notices said", cancel.includes("when 'no_answer' then 'Your buyer didn''t answer within '") && cancel.includes("when 'closed' then 'We''ve closed your buyer''s account")
    && FELL_THROUGH.doneNoAnswer.includes('{days}') && FELL_THROUGH_BUYER.doneNoAnswer.includes('{days}'));
}
ok('cancelled: agreed, to each side', cancelledLine('2027-01-12', 'seller', true, 'agreed') === 'You and your buyer agreed to cancel this sale on Tuesday 12 January.'
  && cancelledLine('2027-01-12', 'seller', false, 'agreed') === 'You and the seller agreed to cancel this sale on Tuesday 12 January.');
ok("cancelled: the seller told us and the buyer didn't answer", /you told us it wasn't going ahead, and your buyer didn't answer within 3 days/.test(cancelledLine('2027-01-12', 'seller', true, 'buyer_default'))
  && /the seller told us it wasn't going ahead, and you didn't answer within 3 days/.test(cancelledLine('2027-01-12', 'seller', false, 'fell_through')));
ok("cancelled: our team's, and the older ways unchanged", cancelledLine('2027-01-12', 'staff', true, 'buyer_default') === 'Our team cancelled this sale on Tuesday 12 January.'
  && cancelledLine('2027-01-12', 'buyer', false) === 'You cancelled this sale on Tuesday 12 January, because it wasn\'t sent.');
ok("cancelled: who cancelled an unpaid one is recorded (so both still see it)", fnText(m142, 'failed_sale_cancel').includes("cancelled_by = case when p_how in ('staff', 'closed') then 'staff' else 'seller' end"));

// ---- the functions migration 142 copies are the ones they replace, with only the new process added
// queue_items() is copied once more by migration 157 (background checks), which background.test.mjs holds to this one, and
// ledger_check() by migration 159 (vehicle checks that are paid for: paidchecks.test.mjs); 162 adds couriers (courier.test.mjs), and
// 163 lenders (listingoffers.test.mjs); 170 the listings Claude passed that a person looks at (checks.test.mjs)
const later = files.filter((f) => f > m142file && !/000(157|159|162|163|170|184)_/.test(f) && /function public\.(queue_items|ledger_check|ledger_listing_fee|gst_receipt_rows|stripe_line_problem|api_sales|market_ops_facts)\(/.test(read(MIG + f))
  // seller_confirm_paid() is copied once more by migration 150, which makeoffer.test.mjs holds to this one
  || (f > m142file && !f.includes('000150_') && /function public\.seller_confirm_paid\(/.test(read(MIG + f))));
ok('copies: nothing after migration 142 changes them again (or this test moves on with it)', later.length === 0, later);
const undo = {
  queue_items: (t) => t.replace(`  -- sales that fell through (migration 142, ${NAME}'s way): only once our team is needed. The buyer says it's going
  -- ahead (ready now), or a paid sale they agreed to cancel that the buyer hasn't confirmed (ready after the 3 days)
  select 'sale', p.id::text, p.created_at,
         coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)),
         business_days_from(coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)), (d.j->>'sale')::int),
         p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title,
                            'answer', p.answer, 'answer_note', left(p.answer_note, 300), 'paid', p.paid)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open' and (p.answer = 'going_ahead' or (p.answer is null and p.auto_at is null))`,
  `  -- sales that fell through (migration 44): the buyer has 2 business days to give their side, then we decide
  select 'sale', p.id::text, p.created_at, business_days_from(p.created_at, 2),
         business_days_from(p.created_at, 2 + (d.j->>'sale')::int), p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open'`),
  ledger_check: (t) => t.replace(`
                    and not exists (select 1 from fee_refunds r where r.kind = 'listing_fee' and r.fee_id = f.id))))`, ')))').replace(`
      -- refunds through the refund flow (migration 142)
      + (select count(*) from fee_refunds r where r.status = 'done' and r.kind in ('listing_fee', 'store', 'topup_fee', 'cashout_fee')
           and not exists (select 1 from ledger_journals j where j.source = 'fee_refund' and j.ref = r.id::text and j.event = 'refunded'))),`, '),'),
  ledger_listing_fee: (t) => t.replace(`    if exists (select 1 from fee_refunds r where r.kind = 'listing_fee' and r.fee_id = f.id) then return null; end if;
`, ''),
  gst_receipt_rows: (t) => t.replace(`  union all
  select r.done_at, r.kind || '_refund', -r.amount, t.reference, coalesce(t.amount, w.amount), null, null
    from fee_refunds r left join balance_topups t on r.kind = 'topup_fee' and t.id = r.fee_id
         left join balance_withdrawals w on r.kind = 'cashout_fee' and w.id = r.fee_id
    where r.user_id = p_user and r.status = 'done' and r.kind in ('topup_fee', 'cashout_fee') and r.done_at >= p_from and r.done_at < p_to
`, ''),
  stripe_line_problem: (t) => t.replace(`    -- a fee we gave back to the card it was paid with (migration 142)
    if exists (select 1 from fee_refunds r where r.stripe_refund = l.source and r.status in ('pending', 'done') and r.amount = -l.amount) then return null; end if;
    if exists (select 1 from fee_refunds r where r.stripe_refund = l.source) then
      return 'Stripe refunded $' || to_char(-l.amount, 'FM999,999,990.00') || '; our refund was for a different amount';
    end if;
`, ''),
  seller_confirm_paid: (t) => t.replace(`set status = 'rejected', how = 'paid', decided_at`, `set status = 'rejected', decided_at`),
  api_sales: (t) => t.replace(`
                     || jsonb_build_object('problem', failed_sale_view(i.id), 'fall_through', failed_sale_options(i.id)) as doc`, ' as doc').replace(`,
                      coalesce((select max(greatest(sp.created_at, coalesce(sp.answered_at, sp.created_at), coalesce(sp.decided_at, sp.created_at)))
                                  from sale_problems sp where sp.invoice_id = i.id), i.created_at)) > p_since)`, ') > p_since)'),
};
for (const [name, back] of Object.entries(undo)) {
  const was = before(name), now2 = fnText(m142, name);
  // the comment above each copy is migration 142's own; the function itself, put back, is the one it replaces
  const strip = (t) => t?.replace(/^create or replace function[^\n]*\n/, '');
  ok(`copies: ${name} is the last one's with only the new process added`, !!now2 && now2 !== was && strip(back(now2)) === strip(was), `${back(now2 ?? '')}\n---\n${was}`);
}

// ---- one refund flow: the words, staff's note, the number and where it's written down
ok('refunds: an adjustment note is numbered as the database numbers it', adjustmentNumber(18) === 'AN-00018' && m142.includes("'AN-' || lpad(r.id::text, 5, '0')"));
ok('refunds: where it went', refundWhere({ to: 'card', status: 'pending' }) === REFUNDS_PAGE.pending && refundWhere({ to: 'card', status: 'done' }) === REFUNDS_PAGE.to.card
  && refundWhere({ to: 'account', status: 'done' }) === REFUNDS_PAGE.to.account && refundWhere({ to: 'balance', status: 'failed' }) === REFUNDS_PAGE.failed);
ok("refunds: where it's written down", refundPaper({ note: 'AN-00018' })?.label === 'Adjustment note AN-00018' && refundPaper({ receipt: '2026-12' })?.label === 'On your GST receipt for December 2026'
  && refundPaper({ invoice: 'INV-00012' })?.label === 'On invoice INV-00012' && refundPaper({}) === null);
ok('refunds: why, as the member reads it', refundWhy('Our mistake') === 'Why: Our mistake.' && refundWhy('Our mistake!') === 'Why: Our mistake!');
ok("refunds: staff's words are the staff note's (one place)", REFUND_STAFF.whereWords.card === ACTION_WORDS.feeRefundToCard && REFUND_STAFF.whereWords.balance === ACTION_WORDS.feeRefundToBalance
  && REFUND_STAFF.whereWords.account === ACTION_WORDS.feeRefundToAccount);
ok("refunds: staff's note, by how it went", feeRefundNote({ amount: 10, to: 'card', status: 'done' }) === "Refunded $10.00 back to their card. They've been told."
  && feeRefundNote({ amount: 71.5, to: 'card', status: 'pending' }).startsWith('Sent to Stripe: $71.50 back to their card')
  && feeRefundNote({ status: 'failed', failure: 'Stripe: expired or canceled card' }) === "Stripe didn't make the refund: Stripe: expired or canceled card");
ok('refunds: checked first, in words', refundChecked({ amount: 10, gst: 0.91, to: 'card' }) === 'Refunds $10.00 ($0.91 GST) back to their card.'
  && feeLeftLine({ left: 39, amount: 49 }) === '$39 left of $49' && feeLeftLine({ left: 0, amount: 49 }) === REFUND_STAFF.all);
ok("refunds: what staff type, checked first (empty: all that's left)", refundProblem('', 49, 'The photos didn\'t load') === null && refundProblem('20', 49, 'No') === REFUND_STAFF.problems.why
  && refundProblem('20.005', 49, 'Good reason') === REFUND_STAFF.problems.amount && refundProblem('$50', 49, 'Good reason') === 'That\'s more than is left of it to refund ($49.00).'
  && refundProblem('0', 49, 'Good reason') === REFUND_STAFF.problems.amount && refundAmount('') === null && refundAmount('$1,234.50') === 1234.5);
ok('refunds: finance makes them, and the admin log names the fee', JSON.stringify(STAFF_ACTIONS['fee-refund']) === '["finance"]' && AUDIT_TARGETS.includes('feeId'));
ok("refunds: the database's refusals pass through in words", friendly("fee_refund:that's more than is left of it to refund ($39)").text === "That's more than is left of it to refund ($39).");
ok('refunds: the GST receipt says what came back', gstReceiptLine({ kind: 'topup_fee_refund', base: 100, ref: 'TU0000060' }) === 'Top-up fee refunded, on $100.00 (TU0000060)'
  && gstReceiptLine({ kind: 'cashout_fee_refund', base: 20 }) === 'Cash-out fee refunded, on $20.00');

// ---- the adjustment note says everything the Determination asks
const shop = { legalName: 'Tyrebiter Pty Ltd', abn: '51 824 753 556', address: '1 Test St, Brisbane QLD 4000', phone: '07 0000 0000', supportEmail: 'help@tyrebiter.example' };
const note = adjustmentNote({ number: 'AN-00018', issued: '2026-12-26T03:10:00Z', ref: 'LF-00119', fee_at: '2026-12-20T01:00:00Z', what: 'Listing fee: #21045 Ute', fee: 49, before: 49, amount: 10, gst: 0.91,
  after: 39, why: "The Home page spot didn't show", to: 'card', card: { last4: '4242' }, who: { first_name: 'Rita', last_name: 'Refund', email: 'rita@x.example' } }, shop);
const text = note.paper.pages.flat().filter((o) => o.op === 'text').map((o) => o.text).join(' | ');
for (const [what, want] of [['it says it is one', 'Adjustment note'], ['its number', 'Adjustment note AN-00018'], ['who we are and our ABN', 'Tyrebiter Pty Ltd  ·  ABN 51 824 753 556'],
  ['who it\'s for', 'Rita Refund'], ['the day', 'Issued 26 December 2026'], ['the tax invoice', 'Price on tax invoice LF-00119'], ['the price after', 'Price now (AUD, includes GST)'],
  ['the difference', 'Decrease in the price (includes GST)'], ['the GST adjustment, decreasing', 'GST adjustment (decreasing)'], ['why', "Why: The Home page spot didn't show."]]) {
  ok(`adjustment note: ${what}`, text.includes(want), text);
}
ok('adjustment note: its file', note.filename === 'Tyrebiter-AN-00018.pdf');

// ---- the API: the buyer's answer, the seller's withdrawal, the staff action, the member's refunds and notes, the clock
const api = (p) => read(`api/src/Tyrebiter.Api/${p}`);
ok('API: the buyer answers on their purchase', api('Endpoints/TradeEndpoints.cs').includes('buyer_answer_failed_sale($1::bigint, $2, $3)') && api('Endpoints/BuyingEndpoints.cs').includes("'problem', failed_sale_view(i.id)"));
ok('API: the seller withdraws it', api('Endpoints/SellingEndpoints.cs').includes('seller_withdraw_failed_sale($1::bigint)'));
ok('API: staff refund a fee, checked first', api('Endpoints/AdminEndpoints.Refunds.cs').includes('admin_fee_refund($1, $2::bigint, $3::numeric, $4, $5, $6)') && api('Endpoints/AdminEndpoints.Everyday.cs').includes('case "fee-refund":'));
ok("API: a member's refunds and adjustment notes", api('Endpoints/PaperEndpoints.cs').includes('app.MapGet("/api/refunds", Refunds)') && api('Endpoints/PaperEndpoints.cs').includes('app.MapGet("/api/refunds/{id}/note", AdjustmentNote)'));
ok('API: the clock cancels the unanswered and asks Stripe again', api('Services/Clock.cs').includes('"failed_sales_due"') && api('Services/Clock.cs').includes('feeRefunds.RunAsync(now)')
  && read('src/app/api/cron/process/route.ts').includes('call("failed_sales_due")'));
ok("API: a card refund is found again by our id before it's made (never twice)", api('Services/Payments.cs').includes('x.Metadata?.GetValueOrDefault("fee_refund") == ours'));
{
  // one sale's answer is api_sales()'s doc for that sale, word for word (and the API answers each change with it)
  const doc = (t) => t.match(/jsonb_build_object\('id', i\.id,[\s\S]*?failed_sale_options\(i\.id\)\)/)?.[0].replace(/\s+/g, ' ');
  ok("business API: one sale's answer is the list's own doc for it", !!doc(fnText(m142, 'api_sale')) && doc(fnText(m142, 'api_sale')) === doc(fnText(m142, 'api_sales'))
    && api('Endpoints/PublicApiEndpoints.cs').includes('"select api_sale($1)::text"'));
}
ok('business API: withdraw, and each sale says where it\'s up to', API_ENDPOINTS.some(([m, p]) => m === 'POST' && p === '/api/v1/sales/{id}/problem/withdraw')
  && api('Endpoints/PublicApiEndpoints.cs').includes('v1.MapPost("/sales/{id}/problem/withdraw", ProblemWithdraw)') && fnText(m142, 'api_sales').includes("'problem', failed_sale_view(i.id)"));

// ----- the legal copy says what the engine does (version 26 December 2026) -----
{
  const lim = JSON.parse(m142.match(/select '(\{"answerDays"[^']*\})'::jsonb/)?.[1] ?? '{}');
  const T = MARKET_TERMS.map(([, , ps]) => ps.join(' ')).join(' '), SL = MARKET_SELLER_TERMS.map(([, , ps]) => ps.join(' ')).join(' ');
  const H = Object.fromEntries(MARKET_HELP.flatMap(([, , qs]) => qs)), P = Object.fromEntries(MARKET_PRIVACY);
  ok('limits: the copy\'s numbers are the database\'s', lim.answerDays === 3 && lim.noContactDays === 2 && lim.applyDays === 45 && FELL_THROUGH_LIMITS.answerDays === lim.answerDays && FELL_THROUGH_LIMITS.applyDays === lim.applyDays);
  ok('terms s 8: the seller tells us, the buyer is asked to confirm, the way the reference site does', T.includes(`Within ${lim.applyDays} days of a sale, the seller can tell us`)
    && T.includes(`hasn’t been in touch for ${lim.noContactDays} business days after the sale`) && T.includes(`or doesn’t answer within ${lim.answerDays} days`)
    && T.includes('ask them to confirm it. Before') && T.includes('it’s cancelled this way only if they’ve both agreed to cancel it and the buyer confirms it'));
  ok('terms s 8: when it\'s cancelled, the seller refunds what was paid and relists free; we can close a non-payer\'s account', T.includes('the seller refunds everything they paid straight away, only to the account it came from')
    && T.includes('The seller lists the item again free') && T.includes('we can close their account') && !T.includes('2 business days to give us their side'));
  const back = 'it goes back the way you paid it: to your balance, to the card you paid with (if the card can’t take it back, we put it on your balance), or off your monthly invoice';
  ok('terms s 3 and seller terms s 4: a refund goes back the way it was paid, with an adjustment note', T.includes(back) && SL.includes(back) && /adjustment note/.test(T) && /adjustment note/.test(SL)
    && !T.includes('When we refund a fee, it goes back on your balance'));
  ok('Help: how long a card refund takes, as Stripe says (5 to 14 business days)', /it usually shows within 5 to 14 business days, depending on your bank/.test(H['How do refunds of your fees work?'] ?? '')
    && /it usually shows within 5 to 14 business days, depending on your bank/.test(fnText(m142, 'fee_refund_after') ?? ''));
  ok('seller terms s 6: telling us the sale has fallen through, within 45 days, the reference site\'s way', SL.includes('<b>If the sale falls through.</b>') && SL.includes(`within ${lim.applyDays} days of the sale. We ask your buyer`)
    && SL.includes(`or don’t answer within ${lim.answerDays} days`) && SL.includes('Tell us only when a sale really has fallen through.') && SL.includes('if a sale falls through and is cancelled (section 6), you list it again free'));
  ok('Help: the buyer\'s question, the seller\'s, and refunds of our fees', /cancelled when the 3 days are up/.test(H["The seller says the sale isn't going ahead. What now?"] ?? '')
    && /within 45 days of the sale/.test(H["What if my buyer doesn't pay?"] ?? '') && /don't answer within 3 days/.test(H["What if my buyer doesn't pay?"] ?? '')
    && /back the way you paid it/.test(H['How do refunds of your fees work?'] ?? '') && /adjustment note/.test(H['Can I get a tax invoice for my fees?'] ?? ''));
  ok('Privacy: what\'s kept, who sees it, and the program\'s decision (APP 1.7)', /what a seller tells us when a sale falls through and the buyer's answer, refunds of our fees/.test(P['What we collect'])
    && /the buyer's answer is seen by them and our team, and the seller is told only whether they still want it/.test(P['Who sees what'])
    && /cancelling a sale whose seller told us it isn't going ahead when the buyer doesn't answer within 3 days/.test(P['Decisions made with computer programs'])
    && /what its seller and buyer told us if it fell through, and any refund of our fees are part of its sale record/.test(P['How long we keep it']));
  ok('version: members agree to the terms again (these, or a later version)', MARKET_TERMS_VERSION >= '2026-12-26' && m142.includes(`{"buyer_version": "2026-12-26", "seller_version": "2026-12-26"}`));
  ok('the seller\'s answer only goes to the buyer and our team (failed_sale_view())', /'answer_note', case when v_buyer or v_staff then sp\.answer_note end/.test(fnText(m142, 'failed_sale_view')));
}

// ----- the queue: only once our team's needed, and what the buyer said -----
ok('queue: a sale that fell through is due the next business day, and says why', QUEUE_DAYS.sale === 1 && /Only once our team's needed/.test(QUEUE_KINDS.find((k) => k.key === 'sale')?.basis ?? ''));
{
  const item = (facts) => ({ kind: 'sale', id: '7', came: '2026-12-26T00:00:00Z', ready: null, due: '2026-12-29T00:00:00Z', who: null, claim: null, facts });
  const base = { reason: 'no_pay', note: 'Nothing arrived', ref: 'TB-100001', title: 'Hilux tow bar', paid: false };
  ok('queue: the buyer\'s answer, in their words', queueDetail(item({ ...base, answer: 'going_ahead', answer_note: 'I paid on Monday' })) === `TB-100001 · ${FAILED_SALE_REASONS.find(([k]) => k === 'no_pay')[1]}: Nothing arrived · The buyer says it's going ahead: I paid on Monday`,
    queueDetail(item({ ...base, answer: 'going_ahead', answer_note: 'I paid on Monday' })));
  ok('queue: a paid one the buyer hasn\'t confirmed', queueDetail(item({ ...base, reason: 'agreed', note: null, paid: true, answer: null })).endsWith(' · Paid, and the buyer hasn\'t confirmed'),
    queueDetail(item({ ...base, reason: 'agreed', note: null, paid: true, answer: null })));
}

console.log(`refunds: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
