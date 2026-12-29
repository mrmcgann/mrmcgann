// Every vehicle check is paid for (migration 159; register section 113). Rory, 28 December 2026: "The checks are going to be
// built into the listing prices never free automatic". A listing's price has one built in as it's listed and one as an offer's
// accepted; another is bought; and nothing's asked for until every price that has one built in covers what it costs us. The
// limits, names, prices and refusals are the database's; the functions it writes out again are the ones they replace with
// only this added; the words never call one free; and the API, the money pages and the legal copy say the same.
import fs from 'fs';
import {
  BACKGROUND, BACKGROUND_LIMITS, BACKGROUND_OFFER, BACKGROUND_PAYS, BACKGROUND_PLANS, BACKGROUND_SELLER, offerCheckLine, planCheckLine, recordDay,
} from '../../src/lib/background.ts';
import { DEFAULT_SERVICE_PRICES, SERVICE_NAMES, SERVICE_PAY, SERVICE_SAID, serviceCan, serviceGo, servicePrice, serviceWay } from '../../src/lib/services.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { ENTRY_LABEL, BALANCE_PAYS } from '../../src/lib/balance.ts';
import { chargeLine } from '../../src/lib/billing.ts';
import { MARKET_KPIS, MARKET_MONEY } from '../../src/lib/metrics.ts';
import { STAFF_ACTIONS, STAFF_PAGES } from '../../src/lib/staffRoles.ts';
import { VEHICLE_CHECKS_ADMIN } from '../../src/lib/staffWords.ts';
import { evaluate } from '../../src/lib/healthChecks.ts';
import { MARKET_HELP, MARKET_SELLER_TERMS, legalDoc } from '../../src/content/marketplace.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('000159_paid_checks');
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? String(v) : v && typeof v === 'object' ? Object.values(v).map(text).join(' \n ') : '');

// ---------- the functions written out again: the ones they replace, with only this added ----------
const COPIES = {
  background_take: [
    ["  if not (background_state()->>'on')::boolean then return v_out; end if;", "  -- (what's been paid for, even once a price has stopped covering new ones)\n  if not background_asks() then return v_out; end if;"],
  ],
  background_record: [
    ["  if r is null and o is null then return jsonb_build_object('status', v_status, 'news', '[]'::jsonb); end if;",
     "  -- another check its seller bought, and the records couldn't be read: given back\n  if v_status = 'failed' then\n    perform service_refund(x.sale_id, 'The national records couldn''t be read') from background_credits x where x.id = c.credit_id and x.why = 'bought';\n  end if;\n  if r is null and o is null then return jsonb_build_object('status', v_status, 'news', '[]'::jsonb); end if;"],
  ],
  admin_background: [
    ["'copied', c.copied_from is not null,", "'copied', c.copied_from is not null,\n      'paid', (select jsonb_build_object('why', x.why, 'lot', x.lot_id, 'ref', case when x.sale_id is not null then service_ref(x.sale_id) else 'LF-' || lpad(x.fee_id::text, 5, '0') end) from background_credits x where x.id = c.credit_id),"],
  ],
  background_prune: [
    ["declare n int;", "declare n int; v_before timestamptz := now() - make_interval(days => (background_limits()->>'keepDays')::int);"],
    ["     and greatest(coalesce(l.ends_at, l.updated_at), c.queued_at) < now() - make_interval(days => (background_limits()->>'keepDays')::int);\n  get diagnostics n = row_count;",
     "     and greatest(coalesce(l.ends_at, l.updated_at), c.queued_at) < v_before;\n  get diagnostics n = row_count;\n  -- and what paid for it, so nothing that's been used looks as if it hasn't\n  delete from background_credits c using lots l\n   where l.id = c.lot_id and l.status not in ('live', 'scheduled', 'draft') and greatest(coalesce(l.ends_at, l.updated_at), c.made_at) < v_before;"],
  ],
  fee_refund_of: [
    ["  w balance_withdrawals%rowtype; c billing_charges%rowtype;", "  w balance_withdrawals%rowtype; c billing_charges%rowtype; sv service_sales%rowtype;"],
    ["  elsif v_kind = 'store' then\n    select * into s from store_payments where id = v_id;\n    if not found or s.amount <= 0 then return null; end if;",
     "  elsif v_kind = 'service' then\n    select * into sv from service_sales where id = v_id;\n    if not found or sv.status = 'started' then return null; end if;\n    if sv.payment like 'account:%' then\n      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(sv.payment, 9), '[^0-9]', '', 'g'), '')::bigint;\n    end if;\n  elsif v_kind = 'store' then\n    select * into s from store_payments where id = v_id;\n    if not found or s.amount <= 0 then return null; end if;"],
    ["  elsif v_kind = 'success_fee' then\n    select * into e",
     "  elsif v_kind = 'service' then\n    v_user := sv.user_id; v_amount := sv.amount; v_gst := sv.gst; v_lot := sv.lot_id; v_at := sv.paid_at; v_ref := service_ref(sv.id);\n    v_how := case when sv.payment like 'balance:%' then 'balance' else 'card' end;\n    v_intent := case when v_how = 'card' then sv.payment end;\n    v_what := service_name(sv.kind) || ': ' || sv.what;\n  elsif v_kind = 'success_fee' then\n    select * into e"],
    ["'success_fee' then 'Success fee' when 'store' then 'Store month'", "'success_fee' then 'Success fee' when 'service' then 'Vehicle check or report' when 'store' then 'Store month'"],
    ["  if v_kind in ('listing_fee', 'store', 'topup_fee', 'cashout_fee') then", "  if v_kind in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee') then"],
    ["    'note', v_kind in ('listing_fee', 'store'),", "    'note', v_kind in ('listing_fee', 'store', 'service'),"],
  ],
  fee_refund_after: [
    ["  -- the listing fee behind it, given back in full\n  if (v->>'left')::numeric <= 0 then",
     "  -- the listing fee behind it, given back in full\n  if (v->>'left')::numeric <= 0 then\n    -- or what was bought on its own (migration 159)\n    update service_sales set status = 'refunded', refunded_at = now()\n     where status = 'paid' and ((r.kind = 'service' and id = r.fee_id) or (r.kind = 'billing' and payment = 'account:' || r.fee_id));"],
    ["case when r.kind in ('listing_fee', 'store') and r.to_where <> 'account' then ' Your adjustment note", "case when r.kind in ('listing_fee', 'store', 'service') and r.to_where <> 'account' then ' Your adjustment note"],
  ],
  fee_refund_doc: [
    ["'note', case when r.kind in ('listing_fee', 'store') and", "'note', case when r.kind in ('listing_fee', 'store', 'service') and"],
  ],
  fee_refund_note: [
    ["r.kind not in ('listing_fee', 'store') or r.to_where = 'account'", "r.kind not in ('listing_fee', 'store', 'service') or r.to_where = 'account'"],
  ],
  ledger_fee_refund: [
    ["r.kind not in ('listing_fee', 'store', 'topup_fee', 'cashout_fee')", "r.kind not in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee')"],
    ["when 'cashout_fee' then '4150'", "when 'cashout_fee' then '4150' when 'service' then '4170'"],
    ["when 'store' then 'a store payment'", "when 'store' then 'a store payment' when 'service' then 'a vehicle check or report'"],
    ["case when r.kind in ('listing_fee', 'store') then ' (AN-'", "case when r.kind in ('listing_fee', 'store', 'service') then ' (AN-'"],
  ],
  ledger_billing_charge: [
    ["when 'success_fee' then 'success fee'", "when 'success_fee' then 'success fee' when 'service' then 'vehicle check or report'"],
  ],
  ledger_check: [
    ["      + (select count(*) from store_payments p where p.amount > 0",
     "      -- what's bought on its own (migration 159)\n      + (select count(*) from service_sales v where v.status <> 'started' and v.payment not like 'account:%'\n           and not exists (select 1 from ledger_journals j where j.source = 'service' and j.ref = v.id::text and j.event = 'paid'))\n      + (select count(*) from store_payments p where p.amount > 0"],
    ["r.status = 'done' and r.kind in ('listing_fee', 'store', 'topup_fee', 'cashout_fee')", "r.status = 'done' and r.kind in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee')"],
  ],
  admin_fees: [
    ["      (select 'store', s.id, s.paid_at from store_payments s join stores st",
     "      (select 'service', sv.id, sv.paid_at from service_sales sv\n        where sv.status <> 'started' and (sv.lot_id = p_lot or (p_lot is null and sv.user_id = p_user)) order by sv.paid_at desc limit 50)\n      union all\n      (select 'store', s.id, s.paid_at from store_payments s join stores st"],
  ],
  stripe_payment_of: [
    ["    union all\n    select 'store_payment:' || p.id,",
     "    union all\n    select 'service:' || v.id, v.amount, v.status = 'refunded' from service_sales v\n     where p_intent is not null and v.payment = p_intent\n    union all\n    select 'store_payment:' || p.id,"],
  ],
  payment_card_of: [
    ["  union all\n  select sp.id,", "  union all\n  select v.id, v.user_id, v.amount, v.paid_at from service_sales v\n   where p_kind = 'service' and p_ref ~ '^pi_' and v.payment = p_ref\n  union all\n  select sp.id,"],
  ],
  admin_member_cards: [
    ["case c.kind when 'listing_fee' then l.title when 'store' then s.name end, f.lot_id,", "case c.kind when 'listing_fee' then l.title when 'service' then service_name(v.kind) || ': ' || v.what when 'store' then s.name end, coalesce(f.lot_id, v.lot_id),"],
    ["                left join store_payments sp on c.kind = 'store'", "                left join service_sales v on c.kind = 'service' and v.id = c.item\n                left join store_payments sp on c.kind = 'store'"],
  ],
  card_block: [
    ["    elsif v_kind = 'store' then select owner_id", "    elsif v_kind = 'service' then select user_id into v_user from service_sales where id = v_item;\n    elsif v_kind = 'store' then select owner_id"],
    ["  if v_kind not in ('topup', 'listing_fee', 'store', 'billing')", "  if v_kind not in ('topup', 'listing_fee', 'store', 'service', 'billing')"],
  ],
  admin_member_card_blocks: [
    ["when 'listing_fee' then l.title when 'store' then s.name end,", "when 'listing_fee' then l.title when 'service' then service_name(v.kind) || ': ' || v.what when 'store' then s.name end,"],
    ["             'lot', case when b.kind = 'listing_fee' then l.id end,", "             'lot', case when b.kind = 'listing_fee' then l.id when b.kind = 'service' then v.lot_id end,"],
    ["      left join stores s on b.kind = 'store'", "      left join service_sales v on b.kind = 'service' and v.id = b.item\n      left join stores s on b.kind = 'store'"],
  ],
  market_daily_money: [
    ["  union all\n  select 'success_fees', round((",
     "  union all\n  -- another background check, or a vehicle history report (migration 159), less any given back\n  select 'service_fees', coalesce((select sum(v.amount - v.gst) from service_sales v, b where v.status <> 'started' and v.paid_at >= b.f and v.paid_at < b.t), 0)\n       - coalesce((select sum(v.amount - v.gst) from service_sales v, b where v.status = 'refunded' and v.refunded_at >= b.f and v.refunded_at < b.t), 0)\n  union all\n  select 'success_fees', round(("],
  ],
};
for (const [name, changes] of Object.entries(COPIES)) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only what's paid for added`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
// the check's own functions, which this migration changes for good: every one of them asks who's paid
const REWRITTEN = ['background_limits', 'background_state', 'lot_background', 'seller_background', 'background_queue', 'background_ask', 'background_sweep', 'background_sale_start', 'background_mark'];
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file)).sort(), [...Object.keys(COPIES), ...REWRITTEN].sort());
// (migration 162 adds couriers to some of them: courier.test.mjs holds its copies to these)
const later = writtenAgain(Object.keys(COPIES).concat(REWRITTEN), file).filter((f) => !f.includes('000162_'));
ok("copies: nothing after migration 159 changes them again but migration 162 (or this test moves on with it)", later.length === 0, later);

// ---------- never one that isn't paid for ----------
ok('paid: a check needs what paid for it (a listing price, a package, our team or a sale), or is a copy, or our team asked', /create trigger aa_background_checks_paid before insert on public\.background_checks/.test(sql)
  && fnText(sql, 'background_checks_paid').includes("raise exception 'background_unpaid'"));
ok('paid: the seller can\'t have one again for nothing any more', /drop function if exists public\.background_again\(/.test(sql) && !written.includes('background_again') && !('again' in BACKGROUND_LIMITS));
ok('paid: neither can be on until every price covers what its checks cost us', fnText(sql, 'background_state').includes("vehicle_covered('checks')") && fnText(sql, 'vehicle_covered').includes('c.amount / 1.1 >= c.needs'));
ok("paid: what's been paid for is still read once a price stops covering new ones, or given back when it can't be read for a day", fnText(sql, 'background_take').includes('if not background_asks()')
  && !fnText(sql, 'background_asks').includes('vehicle_covered') && fnText(sql, 'background_state').includes('background_asks()') && /not v_asks and r\.made_at < now\(\) - interval '1 day'/.test(fnText(sql, 'background_sweep')));
ok('paid: and no price, planned or tested, can be set below that', ['catalogue_price_covers', 'price_test_covers'].every((n) => fnText(sql, n).includes('vehicle_price_ok(')) && fnText(sql, 'vehicle_price_ok').includes("'price_cost:"));
ok('paid: a listing that costs nothing pays for nothing', /if new\.amount <= 0|amount > 0/.test(fnText(sql, 'background_paid_for')));

// ---------- names, prices and refusals ----------
for (const [k, v] of Object.entries(SERVICE_NAMES)) ok(`names: ${k}, as service_name() says it`, functionBefore('service_name', null).includes(`when '${k}' then '${v}'`));
// (migration 165 adds a boost's: boosts.test.mjs)
same('prices: the launch ones, as the settings have them', JSON.parse(/'(\{"services": \{[^']+\})'::jsonb/.exec(sql)[1]).services, { check: DEFAULT_SERVICE_PRICES.check, report: DEFAULT_SERVICE_PRICES.report });
same('prices: from the settings, or the launch price', [servicePrice('check', { services: { check: 7.7 } }), servicePrice('check', {}), servicePrice('report', null), servicePrice('report', { services: { report: 0 } })], [7.7, 6.6, 24.95, 24.95]);
same('refusals: read as they are', ['service:that isn\'t for sale right now. Try again later', 'service_gone', 'service_twice', "price_cost:the checks it pays for cost us $5.50 with GST, so it can't be less than that", 'vehicle_costs:give each cost in dollars and cents, before GST'].map((m) => errorWords(m).text), [
  "That isn't for sale right now. Try again later.", SERVICE_SAID.gone, SERVICE_SAID.twice, "The checks it pays for cost us $5.50 with GST, so it can't be less than that.", 'Give each cost in dollars and cents, before GST.']);
const raised = [...new Set([...sql.matchAll(/raise exception '([a-z_]+):/g)].map((x) => x[1]))];
ok('refusals: every one is said in words', raised.every((c) => errorWords(`${c}:this`).text !== 'Something went wrong. Please try again.'), raised);

// ---------- paying ----------
const W = (o) => ({ balance: 0, ready: true, ...o });
same('pay: the balance while it covers it, a business\'s account first, else a card', [serviceWay(W({ balance: 6.6 }), 6.6, null), serviceWay(W({ balance: 6.59 }), 6.6, null), serviceWay(W({ balance: 50, account: { hold: false, room: 900 } }), 6.6, null),
  serviceWay(W({ balance: 50, account: { hold: true, room: 900 } }), 6.6, null), serviceWay(W({ balance: 50, account: { hold: false, room: 6 } }), 6.6, null), serviceWay(W({ balance: 50 }), 6.6, 'card'), serviceWay(W({ balance: 1 }), 6.6, 'balance')],
  ['balance', 'card', 'account', 'balance', 'balance', 'card', 'card']);
ok('pay: with AutoPay on, into debt as far as it goes', serviceCan(W({ autopay: { on: true, room: 500 } }), 24.95, 'balance') && !serviceCan(W({ autopay: { on: false, room: 500 } }), 24.95, 'balance') && !serviceCan(W({ balance: -490, autopay: { on: true, room: 500 } }), 24.95, 'balance'));
same('pay: the button says what it costs', [serviceGo(6.6, 'balance'), serviceGo(24.95, 'account'), serviceGo(30, 'card')], ['Pay $6.60', 'Put $24.95 on my account', 'Pay $30']);
ok('pay: in the balance, the monthly invoice and the daily numbers', !!ENTRY_LABEL.service && /vehicle checks and reports/.test(BALANCE_PAYS) && chargeLine({ kind: 'service', note: 'Background check: a ute (Listing #9)' }) === 'Background check: a ute (Listing #9)'
  && MARKET_MONEY.includes('service_fees') && MARKET_KPIS.some((k) => k.key === 'service_fees' && k.group === 'Money'));

// ---------- what's said ----------
const done = { state: 'done', at: '2026-12-28T01:00:00Z' };
same('offers: read again only while its price has paid for that', [offerCheckLine({ ...done, recheck: true }, 'buyer'), offerCheckLine({ ...done, recheck: true }, 'seller'), offerCheckLine(done, 'buyer'), offerCheckLine(done, 'accept'), offerCheckLine(done, 'seller'), offerCheckLine({ state: 'none', need: 'check' }, 'buyer'), offerCheckLine(null, 'buyer')], [
  BACKGROUND_OFFER.buyer, BACKGROUND_OFFER.seller, ...Array(2).fill(BACKGROUND_OFFER.last.replace('{day}', '28 December 2026')), null, null, null]);
same('plan: built into the price, or a free relist keeps its last one', [planCheckLine({ owing: true, pays: true }, 6.6), planCheckLine({ owing: true, pays: false, at: '2026-12-28T01:00:00Z' }, 6.6), planCheckLine({ owing: true, pays: false, at: null }, 6.6), planCheckLine({ owing: true, pays: null, at: null }, 6.6), planCheckLine({ owing: true, pays: false }, null), planCheckLine(null, 6.6)], [
  BACKGROUND_PAYS.pays, 'Listing it again is free, so it keeps its last background check, from 28 December 2026. Another one is $6.60, on My listings.',
  "Listing it again is free, so it doesn't come with a background check. Buyers see that it has none, and you can buy one for $6.60 on My listings.", null, null, null]);
// (a free relist is free; the check on it isn't)
const said = text([BACKGROUND, BACKGROUND_OFFER, BACKGROUND_PLANS, BACKGROUND_SELLER, SERVICE_PAY, SERVICE_SAID]);
ok('words: never that a check is free, or no extra cost', !/\bfree\b|no (extra )?cost|on us\b/i.test(said), said.match(/.{20}(\bfree\b|no (extra )?cost).{20}/i)?.[0]);

// ---------- our team ----------
ok('team: finance types in what they cost us; finance or support turns them on and off', STAFF_ACTIONS['vehicle-costs'].join() === 'finance' && STAFF_ACTIONS['vehicle-switch'].join() === 'finance,support' && STAFF_PAGES['vehicle-checks'].join() === 'finance,support');
ok('team: every reason they can be off is said', ['supplier', 'team', 'costs', 'price'].every((k) => fnText(sql, 'background_why_off').includes(`"${k}"`) || fnText(sql, 'background_why_off').includes(`'${k}'`)) && Object.keys(VEHICLE_CHECKS_ADMIN.why).join() === 'supplier,team,costs,price');
{
  const now = Date.parse('2026-12-28T02:00:00Z');
  const said2 = (value) => evaluate({ marks: { background: { at: new Date(now).toISOString(), value } } }, { supabaseUrl: true }, { ok: true }, { day: '2026-12-28', hour: 12, minute: 0 }, { now }).find((c) => c.key === 'jobs.background');
  const costs = said2({ ready: true, why_off: { why: 'costs' } }), price = said2({ ready: true, why_off: { why: 'price', prices: ['Basic listing', 'Lite dealer package'] } });
  ok('team: Site health says which prices don\'t cover them', costs?.status === 'warn' && /isn't filled in/.test(costs.detail) && price?.status === 'warn' && price.detail.includes('Basic listing; Lite dealer package') && said2({ ready: true, done: 2 })?.status === 'ok', [costs, price]);
}

// ---------- the legal copy ----------
{
  const docs = (services) => Object.fromEntries(['terms', 'seller-terms', 'help', 'privacy'].map((d) => [d, JSON.stringify(legalDoc(d, { selling: { model: 'platform', ...(services ? { services } : {}) } }, { background: true }).sections)]));
  const d = docs(), dear = docs({ check: 8.8 });
  ok('legal: what a listing costs has the check built in, once as it\'s listed and once as an offer\'s accepted', d['seller-terms'].includes('What you pay to list it has the check built in: we look it up once as it’s listed, and once more as you accept an offer')
    && d['seller-terms'].includes('We don’t look it up again by ourselves') && d.help.includes("It's built into the price of your listing: one check as it's listed, and another as you accept an offer."));
  ok('legal: what another costs, from the settings, and money back when it can\'t be done', [d['seller-terms'], d.help].every((x) => x.includes('$6.60')) && [dear['seller-terms'], dear.help].every((x) => x.includes('$8.80') && !x.includes('$6.60'))
    && /If we can’t read the records for a check you bought, we give your money back/.test(d['seller-terms']));
  ok('legal: a free relist keeps its last one as long as the database does', [d['seller-terms'], d.help].every((x) => x.includes(`for up to ${BACKGROUND_LIMITS.shownDays} days`)));
  ok('legal: buyers go by the day it says', /not every day, so go by that day/.test(d.terms) && /It's read when the listing is paid for, not every day, so go by the day it shows/.test(d.help));
  ok('legal: privacy says when it\'s looked up', d.privacy.includes('We look it up again as an offer on it is accepted, and when you buy another check.'));
  ok('legal: never "no extra cost" or a free check', !/no extra cost for|free background check|background check is free/i.test(JSON.stringify([MARKET_HELP, MARKET_SELLER_TERMS])));
}
ok('days: Brisbane\'s', recordDay('2026-12-28T01:00:00Z') === '28 December 2026');

console.log(`paidchecks: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
