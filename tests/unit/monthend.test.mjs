// Month-end (migration 172; register section 126): the figures an accountant gets, in words; what's left to do before a
// month can be closed; and the one change to how the books are posted, so nothing goes into a month that's closed.
import fs from 'node:fs';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MONTH_END, MONTH_LIMITS, basPeriod, bookChange, bookDay, bookMoney, bookSide, brisbaneDay, left, monthFill, monthReport, monthState, monthStep, stepView, stuck } from '../../src/lib/monthEnd.ts';
import { STAFF_ACTIONS, STAFF_PAGES, staffCanDo } from '../../src/lib/staffRoles.ts';
import { NEW_STAFF_PAGES, STAFF_NAV } from '../../src/lib/staffWords.ts';
import { fnText, migration, withChanges } from './copies.mjs';
import { SAMPLE_MONTH as D } from './samplemonth.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const { file, sql } = migration('172_month_end');

// ----- the database's half -----
ok('limits: month_limits()', same(JSON.parse(sql.match(/select '(\{"remind"[^']+\})'::jsonb/)[1]), { ...MONTH_LIMITS }));
ok('every posting still goes through ledger_post(), as it was but for a month that\'s closed', fnText(sql, 'ledger_post') === withChanges('ledger_post', [
  ['v_at timestamptz := coalesce(p_at, now());', "v_at timestamptz := coalesce(p_at, now());\n  v_day date := (v_at at time zone 'Australia/Brisbane')::date; v_closed date;"],
  ['  insert into ledger_journals (at, day,', "  -- a month that's closed takes nothing more (migration 172): what turns up late goes on the first open day, saying which day it's from\n  perform pg_advisory_xact_lock_shared(hashtext('ledger.close'));\n  v_closed := month_closed_to();\n  if v_day <= v_closed then\n    p_memo := concat_ws(' ', nullif(left(coalesce(p_memo, ''), 260), ''), '(from ' || to_char(v_day, 'FMDD FMMonth YYYY') || ')');\n    v_day := v_closed + 1;\n  end if;\n  insert into ledger_journals (at, day,"],
  ["values (v_at, (v_at at time zone 'Australia/Brisbane')::date, p_source", 'values (v_at, v_day, p_source'],
], file));
ok('closing waits for every posting to finish', (sql.match(/pg_advisory_xact_lock\(hashtext\('ledger\.close'\)\)/g) ?? []).length === 2 && sql.includes("pg_advisory_xact_lock_shared(hashtext('ledger.close'))"));
const keys = [...sql.slice(sql.indexOf('function public.month_steps('), sql.indexOf('function public.month_by_hand(')).matchAll(/'key', '(\w+)'/g)].map((m) => m[1]);
ok('each step there is has its words and its name', same(keys, Object.keys(MONTH_END.names)) && same(keys, D.steps.map((s) => s.key)), JSON.stringify(keys));
ok('the choices of how GST is reported are the database\'s', MONTH_END.everyChoices.every(([k]) => sql.includes(`'${k}'`)) && /not in \('month', 'quarter'\)/.test(sql) && /not in \('accruals', 'cash'\)/.test(sql)
  && same(MONTH_END.everyChoices.map(([k]) => k).sort(), ['month', 'quarter']) && same(MONTH_END.basisChoices.map(([k]) => k).sort(), ['accruals', 'cash']));
ok('each spreadsheet there is', same(MONTH_END.sheets.map(([k]) => k), [...sql.slice(sql.indexOf('function public.admin_month_sheet(')).matchAll(/p_what = '(\w+)' then\s*\n\s*v_head/g)].map((m) => m[1])));
const refusals = [...sql.matchAll(/raise exception 'month_end:([^']*(?:''[^']*)*)'/g)].map((m) => m[1].replaceAll("''", "'"));
ok('every refusal is said in its own words', refusals.length >= 14 && refusals.every((r) => { const said = errorWords(`month_end:${r}`).text; return said.toLowerCase().startsWith(r.slice(0, 12).toLowerCase()) && said.endsWith('.'); }),
  JSON.stringify(refusals.map((r) => errorWords(`month_end:${r}`).text)));
ok('nobody but our own people can read or close one', /revoke all on function public\.month_limits\(\)[\s\S]+?from public, anon, authenticated;/.test(sql) && sql.includes('revoke all on public.month_closes from anon, authenticated;')
  && ['admin_month_end', 'admin_month_close', 'admin_month_reopen', 'admin_month_settings', 'admin_month_sheet'].every((f) => /if not is_admin\(\) then raise exception 'not_admin'/.test(fnText(sql, f))));

// ----- amounts and days -----
for (const [n, said] of [[0, '$0.00'], [5, '$5.00'], [1234567.891, '$1,234,567.89'], [-5, '-$5.00'], [-0.001, '$0.00'], [999.995, '$1,000.00']]) ok(`money: ${n}`, bookMoney(n) === said, bookMoney(n));
ok('money: beside the month before', bookChange(120.5, 100) === '+$20.50' && bookChange(3, 6) === '-$3.00' && bookChange(0.1 + 0.2, 0.3) === 'no change');
ok('money: which side of the books', bookSide(-43) === '$43.00 Cr' && bookSide(123.5) === '$123.50 Dr' && bookSide(0) === '$0.00');
ok('days: said the same everywhere', bookDay('2026-11-30') === '30 November 2026' && bookDay(null) === '' && brisbaneDay('2026-11-30T13:59:00Z') === '2026-11-30' && brisbaneDay('2026-11-30T14:00:00Z') === '2026-12-01');
ok('days: the months a BAS is for', basPeriod('2026-10-01', '2026-12-31') === 'October to December 2026' && basPeriod('2026-11-01', '2026-11-30') === 'November 2026');
ok('days: over the new year', monthStep('2026-12', 1) === '2027-01' && monthStep('2027-01', -1) === '2026-12' && monthStep('2026-05', 1) === '2026-06');

// ----- the report -----
const report = Object.fromEntries(monthReport(D).map((t) => [t.key, t]));
const row = (t, label) => report[t].rows.find((r) => r.cells[0].startsWith(label))?.cells;
ok('sample: it adds up to nothing, as the books always do', Math.abs(D.figures.accounts.reduce((t, a) => t + a.debit - a.credit, 0)) < 0.005, String(D.figures.accounts.reduce((t, a) => t + a.debit - a.credit, 0)));
ok('report: the month beside the one before', same(report.earned.columns, ['', 'November 2026', 'October 2026', 'Change']));
ok('report: each fee, and them all', same(row('earned', 'Listing fees'), ['Listing fees and promotions', '$2,000.00', '$1,840.00', '+$160.00']) && same(row('earned', 'Our fees'), ['Our fees, before GST', '$3,250.00', '$2,936.50', '+$313.50']), JSON.stringify(report.earned.rows));
ok('report: a fee with nothing in either month isn\'t listed', !row('earned', 'Withdrawal fees') && row('earned', 'Success fees')[2] === '$0.00');
ok('report: less what it cost', same(row('earned', 'Stripe fees'), ['Stripe fees', '$147.69', '$131.20', '+$16.49']) && same(row('earned', 'Left after'), ['Left after these costs', '$3,082.31', '$2,805.30', '+$277.01']), JSON.stringify(report.earned.rows));
ok('report: what came in late says so', report.earned.notes.some((n) => n === '2 things here belong to earlier months (from 29 October 2026): those were already closed when they came in.'));
ok('report: what we held and were owed at the end', report.held.title === 'At the end of 30 November 2026' && same(row('held', 'Held for'), ['Held for 143 members', '$8,931.25']) && same(row('held', 'Owed to us by 2 members'), ['Owed to us by 2 members', '$42.00'])
  && same(row('held', 'Cash-outs'), ['Cash-outs still to pay', '$60.00']) && same(row('held', 'GST'), ['GST we owe on it all', '$1,120.69']), JSON.stringify(report.held.rows));
ok('report: the BAS\'s own labels, on their basis, and the other one in words', report.bas.title === 'GST for the BAS, October to December 2026' && same(report.bas.rows.map((r) => r.cells[1]), ['$6,805.15', '$618.65', '$27.89', '$590.76'])
  && report.bas.notes[0].startsWith('This is on accruals') && report.bas.notes[0].includes('$6,213.15') && report.bas.notes[1] === "Only so far: the period hasn't ended. Due to the tax office by 1 March 2027.", JSON.stringify(report.bas));
const cash = monthReport({ ...D, bas: { ...D.bas, basis: 'cash', cash: { ...D.bas.cash, net: -12 } } })[2];
ok('report: on a cash basis, with money to get back', same(cash.rows.map((r) => r.cells[1]), ['$6,213.15', '$564.83', '$27.89', '$12.00']) && cash.rows[3].cells[0] === 'To get back' && cash.notes[0].startsWith('This is on cash') && cash.notes[0].endsWith('to pay.'));
ok('report: what was changed by hand, with why and who', same(report.hand.rows[0].cells, ['20 November 2026', 'Balance adjusted, bushbasher', '$20.00', 'Charged twice for one top-up (Finn Books)'])
  && same(report.hand.rows[1].cells.slice(0, 3), ['13 November 2026', 'Refund of a listing fee, coastal_towing', '-$26.90']) && same(monthReport({ ...D, hand: [] })[3].notes, ['Nothing was changed by hand.']), JSON.stringify(report.hand.rows));
const total = report.accounts.rows.at(-1).cells;
ok('report: every account, and both sides come to the same', total[2] === total[3] && report.accounts.rows.length === 15 && !report.accounts.rows.some((r) => r.cells[0] === 'Rounding'), JSON.stringify(total));
ok('report: the first month there is has nothing beside it', monthReport({ ...D, before: null })[0].columns.length === 2 && monthReport({ ...D, before: null })[0].rows.every((r) => r.cells.length === 2));
ok('report: it says what it leaves out', /are in Xero\.$/.test(MONTH_END.report.earnedNote) && /Add everything else/.test(MONTH_END.report.basNote));

// ----- what's left to do -----
ok('steps: only what holds it up counts as left', same(left(D.steps).map((s) => s.key), ['bank']) && !stuck(D.steps));
ok('steps: a month that hasn\'t ended, or books that don\'t add up, can\'t be closed by saying why', stuck([{ key: 'ended', must: true, done: false }]) && stuck([{ key: 'books', must: true, done: false }]));
ok('state: closed, by whom', monthState(D).text === 'Closed on 4 December 2026 by Olive Books.' && monthState({ ...D, closed: { ...D.closed, by: null } }).text === 'Closed on 4 December 2026.');
ok('state: still going, left to do, ready', monthState({ ...D, closed: null, ended: false }).key === 'waiting' && monthState({ ...D, closed: null }).key === 'open' && monthState({ ...D, closed: null, steps: D.steps.map((s) => ({ ...s, done: s.done || !s.look })) }).key === 'ready');
const say = (s) => stepView({ must: false, done: false, ...s }, '2026-11');
for (const [s, text, state] of [
  [{ key: 'ended', done: true }, 'November 2026 has ended.', 'done'], [{ key: 'ended', on: '2026-12-01' }, 'November 2026 is still going. It can be closed from 1 December 2026.', 'todo'],
  [{ key: 'earlier', month: '2026-09' }, "Close September 2026 first: they're closed in order.", 'todo'], [{ key: 'books' }, "The books haven't been checked since the month ended.", 'todo'],
  [{ key: 'books', off: true }, "Something in the books doesn't add up. It can't be closed until it does.", 'todo'],
  [{ key: 'stripe', none: true, done: true }, 'Nothing went through Stripe.', 'done'], [{ key: 'stripe', open: 1 }, '1 line from Stripe needs a person.', 'todo'], [{ key: 'stripe', open: 3 }, '3 lines from Stripe need a person.', 'todo'],
  [{ key: 'stripe', open: 0 }, "Stripe hasn't been matched since the month ended. It's matched every hour.", 'todo'],
  [{ key: 'bank', open: 0, last_day: '2026-11-20' }, 'Upload the rest of the bank statement: we have it up to 20 November 2026.', 'todo'], [{ key: 'bank', open: 0, last_day: null }, 'Upload the bank statement.', 'todo'],
  [{ key: 'invoices', done: true, sent: 1 }, 'Its 1 monthly invoice to a business has gone out.', 'done'], [{ key: 'invoices', open: 2 }, '2 businesses are still to be invoiced. They go out on the 1st.', 'todo'],
  [{ key: 'hand', look: true, open: 2, amount: 46.9 }, 'Look over the 2 things our team changed by hand ($46.90 in all), below.', 'look'], [{ key: 'hand', look: true, done: true }, 'Nothing was changed by hand.', 'done'],
  [{ key: 'cashouts', look: true, open: 1, amount: 60 }, '1 cash-out asked for by then was still to pay: $60.00.', 'look'],
]) ok(`step: ${s.key}: ${text.slice(0, 40)}`, say(s).text === text && say(s).state === state, JSON.stringify(say(s)));
ok('steps: each one left says where it\'s done', D.steps.map((s) => stepView({ ...s, done: false, none: false, open: 1 }, '2026-11')).filter((v) => !['ended', 'hand'].includes(v.key)).every((v) => (v.path || v.action) && v.go));

// ----- who sees it, and what's said -----
ok('the page and its buttons are finance\'s; opening one again is an owner\'s', same(STAFF_PAGES['month-end'], ['finance']) && same(STAFF_ACTIONS['month-close'], ['finance']) && same(STAFF_ACTIONS['month-settings'], ['finance']) && same(STAFF_ACTIONS['month-reopen'], [])
  && staffCanDo(['finance'], 'month-close') && !staffCanDo(['support'], 'month-close') && !staffCanDo(['finance'], 'month-reopen') && staffCanDo(['owner'], 'month-reopen'));
ok('in the menu, on the new website only', STAFF_NAV.some(([h, l]) => h === '/admin/month-end' && l === MONTH_END.title) && NEW_STAFF_PAGES.includes('/admin/month-end'));
ok('closing says what it means', /Nothing can be posted into it after that/.test(MONTH_END.closeAsk) && monthFill(MONTH_END.close, { month: 'November 2026' }) === 'Close November 2026');
ok('Site health starts asking when the limits say', fs.readFileSync(new URL('../../src/lib/healthChecks.ts', import.meta.url), 'utf8').includes(`v.open && days >= ${MONTH_LIMITS.remind}`));
ok('the clock keeps an eye on it', fs.readFileSync(new URL('../../api/src/Tyrebiter.Api/Services/Clock.cs', import.meta.url), 'utf8').includes('month_end_mark'));

console.log(`monthend: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
