// AutoPay (migration 133; register section 81), the reference site's way: the limits held to the database's, the charge day,
// the balance's and the page's words (sentences with blanks the apps fill the same way), the database's refusals as members
// read them, the functions migration 133 copies held to the ones they replace (only AutoPay added), the API's routes,
// clock, webhook and staff action, the website's page and choices, both apps' lines and screens, and the legal copy.
import fs from 'fs';
import { asRenamed } from '../../scripts/renamed.mjs';
import * as A from '../../src/lib/autopay.ts';
import { SAVED_CARDS_PAGE } from '../../src/lib/savedCards.ts';
import { leastTopUp } from '../../src/lib/balance.ts';
import { money } from '../../src/lib/format.ts';
import { errorWords as friendly } from '../../src/lib/errorWords.ts';
import { STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_TERMS_VERSION } from '../../src/content/marketplace.ts';
// (the older database steps name the site our rules follow, and they're never edited: here it's put together, so the name stays out)
const NAME = ['Trade', 'Me'].join(' ');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m133file = files.find((f) => f.includes('000133_autobiller'));
// (in the names migration 156 gave it)
const m133 = asRenamed(read(MIG + m133file));

// ---- the limits, the database's
const L = A.AUTOPAY_LIMITS;
ok('the limits are the database\'s', m133.includes(`'{"day": ${L.day}, "hour": ${L.hour}, "limit": ${L.limit}, "least": ${L.least}, "tries": ${L.tries}, "late": ${L.late}}'`));
ok('the charge day is Thursday, from 9 am Brisbane', L.day === 4 && L.hour === 9 && /'Australia\/Brisbane'/.test(m133));

// ---- the charge day: next Thursday, never the day itself (autopay_next_day())
for (const [today, next] of [['2026-12-30', '2026-12-31'], ['2026-12-31', '2027-01-07'], ['2027-01-01', '2027-01-07'], ['2027-01-03', '2027-01-07'], ['2028-02-28', '2028-03-02'], ['nope', '']]) {
  ok(`next charge day after ${today}`, A.nextChargeDay(today) === next, A.nextChargeDay(today));
}
ok('the database works the day out the same way', /\(\(\(\(autopay_limits\(\)->>'day'\)::int - extract\(isodow from p_today \+ 1\)::int\) \+ 7\) % 7\)/.test(m133));
ok('a day in the emails\' words', A.chargeDay('2027-01-07') === 'Thursday 7 January' && A.chargeDay('2026-12-31') === 'Thursday 31 December' && A.chargeDay(null) === '' && A.chargeDay('x') === '');
ok('the email\'s day is the database\'s, the same words', /to_char\(v_due, 'FMDay FMDD FMMonth'\)/.test(m133));

// ---- the words
const on = { on: true, card: { id: 1, name: 'Visa ending 4242', brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030, state: 'ok' }, balance: -49, owe: 49, next_on: '2027-01-07',
  charge: { id: 3, due_on: '2027-01-07', owed: 49, fee: 1.23, total: 50.23, status: 'told', card: 'Visa ending 4242' } };
ok('the balance\'s line: on, with its card', A.balanceLine(on) === 'AutoPay is on: each Thursday we charge your Visa ending 4242 what you owe in fees.');
ok('the balance\'s line: off, what it does', A.balanceLine({ on: false, balance: 0, owe: 0 }) === A.AUTOPAY_BALANCE.off && A.balanceLine(null) === A.AUTOPAY_BALANCE.off);
ok('under the balance: when it\'s charged', A.owesLine(on) === 'AutoPay charges $50.23 on Thursday 7 January.'
  && A.owesLine({ ...on, charge: null, owe: 20 }) === 'AutoPay charges what you owe on Thursday 7 January.' && A.owesLine({ ...on, owe: 0 }) === null && A.owesLine({ ...on, on: false }) === null);
ok('the page: the week\'s charge in full', A.nextLine(on) === 'Next charge: Thursday 7 January, $50.23 ($49.00 in fees and the $1.23 top-up fee).');
ok('the page: nothing owed', A.nextLine({ ...on, owe: 0, charge: null }) === 'Nothing\'s owed. On Thursday 7 January we\'ll charge only if you owe something by then.');
ok('the page: why it went off', A.offLine({ on: false, balance: 0, owe: 0, off: { at: '', why: 'staff', note: 'Asked us to.' } }) === 'Our team turned it off: Asked us to.'
  && A.offLine({ on: false, balance: 0, owe: 0, off: { at: '', why: 'member' } }) === null);
ok('a charge\'s line', A.chargeLine({ id: 1, due_on: '2027-01-07', owed: 7.5, fee: 1, total: 8.5, charged: 8.5, status: 'failed', failure: 'Your card was declined.', card: 'Visa ending 4242' })
  === 'Thursday 7 January: $8.50 didn\'t go through (Your card was declined)'
  && A.chargeLine({ id: 2, due_on: '2027-01-14', owed: 7.5, fee: 1, total: 8.5, status: 'cancelled', why: 'paid', card: 'Visa' }) === 'Thursday 14 January: not charged: you\'d paid it yourself');
ok('its terms say the limit the database keeps', A.termsPoints()[2].includes(money(L.limit)) && m133.includes(`'$' || to_char((autopay_limits()->>'limit')::numeric, 'FM999,999,990')`));
ok('every reason it can go off has its words, as the table allows', ['failed', 'card', 'expired', 'staff'].every((k) => A.AUTOPAY_PAGE.offWhy[k])
  && /off_why text check \(off_why is null or off_why in \('member', 'failed', 'card', 'expired', 'staff', 'suspended', 'closed'\)\)/.test(m133));
ok('why a charge was cancelled, as the table allows', Object.keys(A.CANCELLED_WHY).sort().join() === 'card,closed,late,off,paid,suspended');
ok('the agreement names the Terms\' section, and the plan picker says Thursday', /section 3 of the Terms/.test(A.AUTOPAY_PAGE.agree) && /Thursday/.test(A.PAY_AUTOPAY.covers));
ok('staff words don\'t speak the agent model\'s', !Object.values(A.AUTOPAY_STAFF).flatMap((v) => typeof v === 'string' ? [v] : Object.values(v))
  .some((w) => /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference|\blots?\b/i.test(w)));
ok('the saved cards page says which card it charges', /AutoPay/.test(SAVED_CARDS_PAGE.lede) && SAVED_CARDS_PAGE.autopay && /turns AutoPay off/.test(SAVED_CARDS_PAGE.removeAutoPay));

// ---- the database's refusals, as members read them
for (const [raw, want] of [
  ['autopay_owe:7.5', 'You owe $7.50 in fees. Pay it first, then turn AutoPay on.'],
  ['autopay_over:49:-495:500', 'This needs $49. AutoPay lets your fees take your balance below zero by up to $500 between its Thursday charges, and this would take you past that. Pay it by card, or top up first.'],
  ['autopay:AutoPay is already off', 'AutoPay is already off.'],
]) ok(`said: ${want}`, friendly(raw).text === want, friendly(raw).text);
ok('in debt, a top-up can be exactly what\'s owed, below the usual least', leastTopUp(-7.5, { min_topup: 10 }) === 7.5 && leastTopUp(-49, { min_topup: 10 }) === 10
  && leastTopUp(25, { min_topup: 10 }) === 10 && /least\(balance_setting\('min_topup', 10\), -v_bal\)/.test(m133));

// ---- the functions migration 133 copies are the ones they replace, with only AutoPay added
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
const copied = { topup_start: '000050_', record_topup: '000050_', my_balance: '000050_', pay_listing_from_balance: '000050_', lot_market_rules: '000050_',
  seller_edit_listing: '000090_', stock_store: '000091_' };
// migration 145 (price tests) copies seller_edit_listing again with only the member's own price for the plan, and migration 157
// (background checks) with the VIN, and 164 with how an asking price shows: units `pricetests`, `background` and `priceways`
// hold each to the one before. Migration 176 (a card payment that arrives after its top-up was closed still counts) copies
// record_topup: unit `breaks`; 183 (how long a cash-out waits, said to whoever's waiting) my_balance: unit `kept`
const movedOn = { seller_edit_listing: ['000145_', '000157_', '000164_'], record_topup: ['000176_'], my_balance: ['000183_'] };
const later = files.filter((f) => f > m133file && Object.keys(copied).some((n) => !movedOn[n]?.some((x) => f.includes(x))
  && read(MIG + f).includes(`function public.${n}(`)));
ok('copies: nothing after migration 133 changes them again (or this test moves on with it)', later.length === 0, later);
for (const [name, from] of Object.entries(copied)) {
  const prior = files.filter((f) => f < m133file && read(MIG + f).includes(`create or replace function public.${name}(`));
  ok(`copies: ${name} replaces the one in migration ${from.slice(3, 6)}`, prior.at(-1)?.includes(from), prior.at(-1));
}
const undo = {
  topup_start: (t) => t.replace('\n  v_bal numeric; v_min numeric;', '')
    .replace(`  -- in debt, the least is what's owed, so it can be paid exactly (migration 133; ${NAME}: "when your ${NAME} account
  -- balance is in debt there is no minimum top up")
  v_bal := balance_of(v_uid);
  v_min := case when v_bal < 0 then least(balance_setting('min_topup', 10), -v_bal) else balance_setting('min_topup', 10) end;
  if v_amount < v_min then raise exception 'topup_min:%', trim_scale(v_min); end if;`,
    "  if v_amount < balance_setting('min_topup', 10) then raise exception 'topup_min:%', balance_setting('min_topup', 10); end if;"),
  // ($$ is one $ in a replacement)
  record_topup: (t) => t.replace(`  if t.source = 'autopay' then
    -- AutoPay's weekly charge (migration 133): what it paid, and from which card
    perform queue_notice(t.user_id, 'account', 'AutoPay paid your fees',
      'We charged your ' || coalesce((select card_name from autopay_charges where topup_id = t.id), 'card') || ' '
        || autopay_money(v_credit + t.fee) || ': ' || autopay_money(v_credit) || ' for the Tyrebiter fees you owed, and the '
        || autopay_money(t.fee) || ' top-up fee (GST included). It''s on your balance as a top-up.',
      '/account/autopay', 'topup:' || t.id);
  else
    perform queue_notice(t.user_id, 'account',
      case when v_first then 'You''re authenticated' else 'Your balance is topped up' end,
      '$' || to_char(v_credit, 'FM999,990.00') || ' is on your Tyrebiter balance'
        || case when v_first then '. You can now bid, buy, make offers, ask questions and list.' else '.' end,
      '/account/balance', 'topup:' || t.id);
  end if;`, `  perform queue_notice(t.user_id, 'account',
    case when v_first then 'You''re authenticated' else 'Your balance is topped up' end,
    '$$' || to_char(v_credit, 'FM999,990.00') || ' is on your Tyrebiter balance'
      || case when v_first then '. You can now bid, buy, make offers, ask questions and list.' else '.' end,
    '/account/balance', 'topup:' || t.id);`),
  my_balance: (t) => t.replace(`    -- AutoPay (migration 133): whether it's on, its card, and the week's charge
    'autopay', autopay_doc(auth.uid()),
`, ''),
  pay_listing_from_balance: (t) => t.replace(' v_entry bigint; v_room numeric;', ' v_entry bigint;')
    .replace(`  -- with AutoPay on (migration 133), the fee can take the balance into debt, within its limit
  v_room := autopay_room(v_uid);
  if v_bal + v_room < v_due then
    if v_room > 0 then raise exception 'autopay_over:%:%:%', trim_scale(v_due), trim_scale(v_bal), trim_scale(v_room); end if;
    raise exception 'balance_short:%:%', v_due, v_bal;
  end if;`, "  if v_bal < v_due then raise exception 'balance_short:%:%', v_due, v_bal; end if;"),
  seller_edit_listing: (t) => t.replace(' v_marker text; v_room numeric;', ' v_marker text;')
    .replace(`      -- with AutoPay on (migration 133), the fee can take the balance into debt, within its limit
      v_room := autopay_room(p_seller);
      if v_bal + v_room < v_due then
        if v_room > 0 then raise exception 'autopay_over:%:%:%', trim_scale(v_due), trim_scale(v_bal), trim_scale(v_room); end if;
        raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal);
      end if;`, "      if v_bal < v_due then raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal); end if;"),
  lot_market_rules: (t) => t.replace(`    -- in debt: not while AutoPay is on and what's owed is within its limit (migration 133)
    if (select coalesce(sum(amount), 0) from balance_entries where user_id = new.seller_id) + autopay_room(new.seller_id) < 0 then
      raise exception 'not_ready:the seller''s Tyrebiter balance is in debt%. Top up to clear it first',
        case when autopay_room(new.seller_id) > 0 then ' by more than AutoPay covers' else '' end;`,
    `    if (select coalesce(sum(amount), 0) from balance_entries where user_id = new.seller_id) < 0 then
      raise exception 'not_ready:the seller''s Tyrebiter balance is in debt. Top up to clear it first';`),
  stock_store: (t) => t.replace("where user_id = p_seller) + autopay_room(p_seller) < 0 then 'in_debt'", "where user_id = p_seller) < 0 then 'in_debt'"),
};
for (const [name, back] of Object.entries(undo)) {
  const priorFile = files.filter((f) => f < m133file && read(MIG + f).includes(`create or replace function public.${name}(`)).at(-1);
  const was = fnText(read(MIG + priorFile), name), now = fnText(m133, name);
  ok(`copies: ${name} is the one it replaces with only AutoPay added`, !!now && now !== was && back(now) === was, `${back(now ?? '')}\n---\n${was}`);
}
ok('the room is never told to another member', /\(\(select auth\.uid\(\)\) is null or \(select auth\.uid\(\)\) = p_user or \(select is_admin\(\)\)\)/.test(m133));
ok('the server\'s functions are closed to members and visitors', /revoke all on function %s from public, anon, authenticated/.test(m133)
  && /'public\.autopay_take\(timestamptz, int\)'/.test(m133) && /'public\.autopay_result\(bigint, text, text, text\)'/.test(m133));
ok('the terms\' version moves, so members agree to them again', MARKET_TERMS_VERSION >= '2026-12-25' && /"buyer_version": "2026-12-25", "seller_version": "2026-12-25"/.test(m133));

// ---- the API: the member's routes, the bank's check off session, the clock, Stripe's messages, the plan picker, staff
const ep = read('api/src/Tyrebiter.Api/Endpoints/AutoPayEndpoints.cs');
const svc = read('api/src/Tyrebiter.Api/Services/AutoPay.cs');
const pay = read('api/src/Tyrebiter.Api/Services/Payments.cs');
ok('the API: GET and POST /api/autopay, signed in, rate-limited', /MapGet\("\/api\/autopay"/.test(ep) && /MapPost\("\/api\/autopay", Post\)\.RequireRateLimiting\("member"\)/.test(ep)
  && /case "on":/.test(ep) && /case "checked":/.test(ep) && /case "off":/.test(ep) && /MapAutoPayEndpoints/.test(read('api/src/Tyrebiter.Api/Program.cs')));
ok('the API: the terms agreed before the bank is asked', /"agree"/.test(ep) && /autopay_check_start/.test(svc));
ok('the bank checks the card for charges later, without them there', /Usage = "off_session"/.test(pay) && /Confirm = true/.test(pay) && /CheckCardForLaterAsync/.test(pay));
ok('each week\'s charge is one payment, however many tries: its own key, off session', /\$"autopay-\{id\}"/.test(svc) && /OffSession = becs \? null : true/.test(pay));
ok('the clock runs it every five minutes', /minute % 5 == 1/.test(read('api/src/Tyrebiter.Api/Services/Clock.cs')) && /autopay\.RunAsync\(now\)/.test(read('api/src/Tyrebiter.Api/Services/Clock.cs')));
const hook = read('api/src/Tyrebiter.Api/Endpoints/StripeWebhook.cs');
ok('Stripe\'s messages finish a check and a charge, once', /"autopay" && \(string\?\)obj\["id"\] is \{ \} check/.test(hook) && /AutoPay\.StripeSaidAsync\(db, meta, intent, "paid", null\)/.test(hook)
  && /AutoPay\.StripeSaidAsync\(db, obj\["metadata"\] as JsonObject \?\? \[\], \(string\?\)obj\["id"\] \?\? "", "failed"/.test(hook));
ok('the plan picker knows the room', /\["autopay"\] = JsonNode\.Parse/.test(read('api/src/Tyrebiter.Api/Endpoints/SellingEndpoints.cs')));
ok('our team turns it off saying why, as finance or support', /case "autopay-off":/.test(read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs'))
  && JSON.stringify(STAFF_ACTIONS['autopay-off']) === '["finance","support"]' && /admin_member_autopay/.test(read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Patterns.cs')));
ok('Site health watches it', /money\.autopay/.test(read('src/lib/healthChecks.ts')) && /money\.autopay/.test(read('api/src/Tyrebiter.Api/Words/HealthChecks.cs')));

// ---- the website, and both apps
const page = read('web/src/app/pages/member/autopay.ts');
ok('the website: AutoPay at /account/autopay, in My Tyrebiter\'s menu', /path: 'autopay'/.test(read('web/src/app/pages/member/routes.ts'))
  && /routerLink="\/account\/autopay"/.test(read('web/src/app/shared/account-nav.ts')));
ok('the website: turning it off is asked on the page, never a pop-up', /autopay-off-ask/.test(page) && !/confirm\(|alert\(/.test(page));
ok('the website: back from the bank\'s page, finished', /op: 'checked', setupIntent/.test(page) && /setup_intent/.test(page));
ok('the website: the balance, the top-up and the plan picker know it', /balanceLine/.test(read('web/src/app/pages/member/balance.ts'))
  && /leastTopUp/.test(read('web/src/app/shared/top-up.ts')) && /PAY_AUTOPAY/.test(read('web/src/app/shared/plan-picker.ts')));
ok('the apps show it on the balance and open the website to change it', /\/account\/autopay/.test(read('ios/Tyrebiter/Sources/BalanceView.swift'))
  && /\/account\/autopay/.test(read('android/app/src/main/java/au/com/tyrebiter/app/ui/Balance.kt')));
ok('the apps\' plan pickers know the room', /v\.short\(due\)/.test(read('ios/Tyrebiter/Sources/PlanPickerView.swift'))
  && /func short\(_ due: Double\) -> Double \{ max\(Words\.jsRound\(\(due - spendable\)/.test(read('ios/TyrebiterKit/Sources/TyrebiterKit/Selling.swift')) && /v\.spendable/.test(read('android/app/src/main/java/au/com/tyrebiter/app/ui/PlanPicker.kt')));

// ---- the legal copy says so, as the reference site's help does
const T = JSON.stringify(MARKET_TERMS), S = JSON.stringify(MARKET_SELLER_TERMS), H = JSON.stringify(MARKET_HELP), P = JSON.stringify(MARKET_PRIVACY);
ok('the terms: AutoPay in section 3, with its limit, the email the day before, and turning it off', /<b>AutoPay\.<\/b> You can turn on AutoPay with one of your saved cards/.test(T)
  && T.includes(`below zero by up to ${money(L.limit)}`) && /We email you the day before with the amount and the card, and we never charge more than that email says/.test(T)
  && /you authorise us to charge that card in this way until AutoPay is off/.test(T) && /If a charge doesn’t go through, or its card is removed or expires, AutoPay turns off/.test(T));
ok('the terms: a fee in debt while it\'s on', /with AutoPay on, it’s charged to your card each Thursday instead/.test(T));
ok('the seller terms: a fee can take the balance below zero with it on', /with AutoPay on, a fee can take your balance below zero/.test(S));
ok('Help: what it is, turning it on, a charge that doesn\'t go through', /"What's AutoPay\?"/.test(H) && /"How do I turn on AutoPay\?"/.test(H) && /"What happens if an AutoPay charge doesn't go through\?"/.test(H)
  && H.includes(`by up to ${money(L.limit)}`));
ok('Privacy: what we keep of it, and that a program turns it off', /If you turn on AutoPay: the card it charges, when you agreed to it/.test(P)
  && /turning AutoPay off when its charge doesn't go through/.test(P) && /AutoPay's weekly charges are kept with your balance's records/.test(P));
ok('the register says why', /## 81\. AutoPay/.test(read('docs/legal-basis.md')));

console.log(`autopay: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
