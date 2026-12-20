// Monthly invoicing for businesses (migration 82; register section 36): the words and sums the business's page, the
// plan picker, List an item, Your store and the monthly invoice share, held to the migration's own rules and words.
import fs from 'fs';
import {
  ACCOUNT_INVOICE, ACCOUNT_PAY, BILLING_BRANDS, BILLING_SAID, INVOICE_STATUS, INVOICING_PAGE, PAYMENT_METHOD, PAYMENT_STATUS,
  billingDate, billingMonth, chargeDay, chargeLine, invoiceNumber, methodLabel, methodWords,
} from '../../src/lib/billing.ts';
import { accountInvoice } from '../../src/lib/paper.ts';

let passed = 0;
let failed = 0;
const ok = (name, cond, detail) => {
  if (cond) passed++;
  else { failed++; console.log(`FAIL ${name}${detail !== undefined ? ` (${JSON.stringify(detail)})` : ''}`); }
};
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m82 = read('supabase/migrations/20261231000082_monthly_invoicing.sql');
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? '' : Object.values(v ?? {}).map(text).join(' '));

// ----- days, months and numbers, as the paperwork names them -----
ok('a day', billingDate('2027-01-20') === '20 January 2027' && billingDate('2027-01-20', true) === 'Wednesday 20 January 2027');
ok('a day that isn\'t one is nothing', billingDate('2027-02-30') === '' && billingDate('20/01/2027') === '' && billingDate(null) === '');
ok('a timestamp is read as its day', billingDate('2027-03-01T00:00:00+10:00') === '1 March 2027');
ok("a charge's day is Brisbane's", chargeDay('2026-12-31T15:30:00Z') === '1 January 2027' && chargeDay(null) === '');
ok('a month', billingMonth('2026-12') === 'December 2026');
ok('an invoice number, as billing_number() writes it', invoiceNumber(12) === 'INV-00012' && invoiceNumber(123456) === 'INV-123456'
  && m82.includes("'INV-' || lpad(p_id::text, 5, '0')"));

// ----- how an account pays: the same words as billing_method_words() -----
ok('a bank account', methodLabel('direct_debit', null, '3456') === 'Bank account ending 3456' && methodWords('direct_debit', null, '3456') === 'your bank account ending 3456');
ok('a card by its brand', methodLabel('card', 'visa', '4242') === 'Visa ending 4242' && methodWords('card', 'amex', '0005') === 'your American Express ending 0005');
ok("a brand we don't know is a card", methodLabel('card', 'discover', '1117') === 'Card ending 1117' && methodWords('card', 'discover', null) === 'your card');
ok('nothing saved', methodLabel(null) === '' && methodWords(null) === 'your account');
for (const [key, words] of Object.entries(BILLING_BRANDS)) {
  ok(`the migration names ${key} the same: ${words}`, m82.includes(`when '${key}' then '${words}'`));
}

// ----- each charge, as a line of the page and of the invoice -----
const at = '2026-12-03T01:00:00Z';
ok('a listing fee', chargeLine({ kind: 'listing', lot_id: 10842, title: '2019 Toyota Corolla Ascent', plan: { package: 'standard', extras: [] }, at })
  === 'Listing: Standard, 2019 Toyota Corolla Ascent (Listing #10842)', chargeLine({ kind: 'listing', lot_id: 10842, title: '2019 Toyota Corolla Ascent', plan: { package: 'standard' } }));
ok('an upgrade', chargeLine({ kind: 'upgrade', lot_id: 7, title: 'A ute', plan: { package: 'premium' } }) === 'Listing upgrade to Premium, A ute (Listing #7)');
ok('a higher price band', /^Listing: .+ in a higher price band, A ute \(Listing #7\)$/.test(chargeLine({ kind: 'raised', lot_id: 7, title: 'A ute', plan: { package: 'basic', raised: true } })));
ok('a success fee', chargeLine({ kind: 'success_fee', lot_id: 9, title: 'Four alloy wheels' }) === 'Success fee: Four alloy wheels (Listing #9)');
ok("a store's month, by its dealer package", /^Premium dealer package, 20 listings: one month from \d+ December 2026, Billie Bizz Wreckers$/
  .test(chargeLine({ kind: 'store', store: 'Billie Bizz Wreckers', plan: { plan: 'premium', limit: 20 }, start: '2026-12-20T10:00:00Z' })));
ok('a store setup', /^Store setup \(once\)/.test(chargeLine({ kind: 'store_setup', store: 'Billie Bizz Wreckers' })));
ok('the rest of a month', /: the rest of the month to /.test(chargeLine({ kind: 'store_part', store: 'B', plan: { plan: 'lite', limit: 10 }, end: '2027-01-03T00:00:00Z' })));
ok('given back, saying why', chargeLine({ kind: 'credit', note: 'the sale fell through', of: { kind: 'success_fee', lot_id: 9, title: 'Four alloy wheels' } })
  === 'Given back: Success fee: Four alloy wheels (Listing #9) (the sale fell through)');
ok('every kind the database charges has its line', [...m82.matchAll(/kind in \(([^)]*)\)/g)].some((x) => /'listing'.*'credit'/.test(x[1]))
  && ['listing', 'upgrade', 'raised', 'success_fee', 'store', 'store_part', 'store_setup', 'credit'].every((k) => m82.includes(`'${k}'`) && chargeLine({ kind: k, title: 'x', lot_id: 1 }) !== 'Fee'));

// ----- the statuses: billing_invoice_rows()'s and the payments' -----
for (const s of ['paid', 'part', 'open', 'overdue', 'credit']) ok(`an invoice that's ${s} has its words`, !!INVOICE_STATUS[s] && m82.includes(`'${s}'`));
for (const s of ['processing', 'paid', 'failed']) ok(`a payment that's ${s} has its words`, !!PAYMENT_STATUS[s]);
for (const s of ['direct_debit', 'card', 'transfer']) ok(`a payment by ${s} has its words`, !!PAYMENT_METHOD[s] && m82.includes(`'${s}'`));

// ----- the rules the page states are the migration's -----
const settings = /'billing', '(\{[^']*\})'/.exec(m82)?.[1];
const s = settings ? JSON.parse(settings) : {};
ok("the settings: a limit, the 20th, and a hold three days after", s.limit === 3000 && s.due_day === 20 && s.hold_days === 3, settings);
ok('invoiced on the 1st, due on the 20th', /On the 1st/.test(INVOICING_PAGE.how[1]) && /due on the 20th/.test(INVOICING_PAGE.how[1]) && /20th/.test(INVOICING_PAGE.lede));
ok('taken on the 20th unless paid before', /On the 20th we take it/.test(INVOICING_PAGE.how[2]) && /unless/.test(INVOICING_PAGE.how[2]));
ok('three days overdue holds it, and paying takes it off', /three days after/.test(INVOICING_PAGE.how[3]) && /straight away/.test(INVOICING_PAGE.heldOverdue));
ok('the Direct Debit Request is with Stripe, which debits for us', /Direct Debit Request with Stripe/.test(INVOICING_PAGE.directDebitNote));
ok('only the last digits are kept', /only the last few digits/.test(INVOICING_PAGE.stepPayNote) && !/stripe_method|stripe_mandate/.test(m82.slice(m82.indexOf('function public.my_invoicing'), m82.indexOf('$$;', m82.indexOf('function public.my_invoicing')))));
ok('a limit in words', INVOICING_PAGE.limit(3000) === 'Your limit is $3,000: how much can be owing at once, invoiced or not.');
ok('declined, with why or without', INVOICING_PAGE.declined('ABN not active') === "We can't offer your business monthly invoicing at the moment: ABN not active."
  && INVOICING_PAGE.declined(null) === "We can't offer your business monthly invoicing at the moment.");
ok('pay now', INVOICING_PAGE.payNow(81.4) === 'Pay $81.40 now by card');

// ----- putting something on the account -----
ok('the plan picker', ACCOUNT_PAY.go(43.5, false) === 'Put $43.50 on my account and list it' && ACCOUNT_PAY.go(20, true) === 'Put $20 on my account to promote it');
ok('a full account says how much room is left, never less than nothing', ACCOUNT_PAY.full(-5) === 'Your account has $0 left before its limit, so pay this from your balance or by card.');
ok('editing a live listing', ACCOUNT_PAY.edit(43) === 'Put $43 on my account and save'
  && BILLING_SAID.editFee.replace('{due}', '$43') === 'That puts it in a higher price band, so it costs $43 more to list. It goes on your account, for your next monthly invoice.');
ok('a fee on an invoice', ACCOUNT_PAY.onInvoice('INV-00012') === 'On invoice INV-00012' && ACCOUNT_PAY.nextInvoice === 'On your next monthly invoice');

// ----- never the words we don't use -----
const all = text({ INVOICING_PAGE, ACCOUNT_PAY, BILLING_SAID, ACCOUNT_INVOICE });
ok("never a deposit, a vehicle or a lot", !/deposit|\bvehicles?\b|\blots?\b/i.test(all), all.match(/deposit|\bvehicles?\b|\blots?\b/i)?.[0]);
ok('never non-refundable', !/non-refundable/i.test(all));
ok("Log in, never Sign in", !/\bsign in\b/i.test(all));

// ----- the monthly invoice itself -----
const shop = { legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: '1 Queen St, Brisbane QLD 4000', phone: '1300 000 000', supportEmail: 'help@tyrebiter.example' };
const who = { first_name: 'Billie', last_name: 'Bizz', email: 'billie@example.com', company_name: 'Billie Bizz Wreckers Pty Ltd', abn: '51824753556' };
const doc = (o) => ({ id: 12, month: '2026-12', issued_on: '2027-01-01', due_on: '2027-01-20', total: 69, gst: 6.27, status: 'open', billed_to: who, pay_by: 'direct_debit', last4: '3456',
  lines: [{ kind: 'listing', amount: 69, at, lot_id: 10842, title: '2019 Toyota Corolla Ascent', plan: { package: 'standard' } }], ...o });
const words = (d, bank = { name: 'Commonwealth Bank', bsb: '064-000', account: '1234 5678', payid: null }) =>
  accountInvoice(d, bank, shop).paper.pages.flat().filter((x) => x.op === 'text').map((x) => x.text).join(' | ');
const open = words(doc({}));
ok('a tax invoice, its number and its day', /Tax invoice/.test(open) && /INV-00012/.test(open) && /Issued 1 January 2027/.test(open));
ok('due on the 20th, taken from the bank account that day', /DUE 20 January 2027/.test(open) && open.includes("We'll take it from your bank account ending 3456 on Wednesday 20 January 2027, unless it's paid before then."));
ok('a transfer quotes the invoice number', /with INV-00012 as the reference/.test(open));
ok('who supplied it, and that we never sell for the business', /Supplied by Tyrebiter Pty Ltd \(ABN 12 345 678 901\)/.test(open) && /doesn't sell the business's items or act for it/.test(open));
ok('GST included, shown', /GST included/.test(open) && /\$6\.27/.test(open));
const paid = words(doc({ status: 'paid' }));
ok('paid: nothing more to do', /PAID/.test(paid) && !/We'll take it/.test(paid));
const note = words(doc({ total: -44.55, gst: -4.05, status: 'credit', lines: [{ kind: 'credit', amount: -44.55, at, note: 'the sale fell through', of: { kind: 'success_fee', lot_id: 9, title: 'Wheels' } }] }));
ok('less than nothing is an adjustment note, taken off what they owe', /Adjustment note/.test(note) && /Taken off what you owe/.test(note) && !/We'll take it/.test(note));
const many = accountInvoice(doc({ lines: Array.from({ length: 60 }, (_, i) => ({ kind: 'listing', amount: 10, at, lot_id: 100 + i, title: `Listing number ${i}`, plan: { package: 'basic' } })) }), null, shop);
ok('a long month carries on over pages, each naming the invoice', many.paper.pages.length >= 2
  && many.paper.pages.slice(1).every((p) => p.some((x) => x.op === 'text' && x.text === ACCOUNT_INVOICE.continued('INV-00012'))));

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
