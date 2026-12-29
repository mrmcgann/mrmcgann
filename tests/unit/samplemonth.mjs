// A made-up month of Tyrebiter's books, as admin_month_end() gives it (migration 172): what tests/unit/monthend.test.mjs checks
// the report on, and what the API's report is held to (api/tools/export-words.mjs). Nobody in it is real.
const names = [
  ['1100', 'Bank account', 'asset', false], ['1110', 'Card payments (Stripe)', 'asset', false], ['1120', 'PayID and bank transfers', 'asset', false], ['1130', 'Business accounts', 'asset', false],
  ['2110', "Members' balances", 'liability', false], ['2120', 'Withdrawals to pay', 'liability', false], ['2200', 'GST', 'liability', false], ['2210', 'GST on our costs', 'liability', false],
  ['4110', 'Listing fees and promotions', 'income', true], ['4120', 'Store fees', 'income', true], ['4130', 'Success fees', 'income', true], ['4140', 'Top-up fees', 'income', true],
  ['6110', 'Balance adjustments', 'expense', false], ['6120', 'Stripe fees', 'expense', true], ['6190', 'Rounding', 'expense', false],
].map(([code, name, kind, gst]) => ({ code, name, kind, gst, xero: code }));
const cents = (n) => Math.round(n * 100) / 100;
const books = (start, moved) => names.map(({ code }) => {
  const opening = start[code] ?? 0, [debit, credit] = moved[code] ?? [0, 0];
  return { code, opening, debit, credit, closing: cents(opening + debit - credit) };
});
// $4,100 topped up by card and $900 by bank, $2,200 of listing fees from balances, a store's month on account, a success fee, a cash-out, an adjustment
const november = books(
  { 1100: 8200, 1110: 640.5, 1120: 75, 1130: 550, 2110: -6480.25, 2120: 0, 2200: -812.4, 2210: 38.2, 4110: -14250, 4120: -1500, 4130: -930.1, 4140: -402.5, 6110: 40, 6120: 380.55 },
  { 1100: [5350, 200], 1110: [4202.5, 3987.2], 1120: [922.5, 940], 1130: [1100, 550], 2110: [2611, 5020], 2120: [200, 260], 2200: [0, 355], 2210: [8.51, 0], 4110: [0, 2000], 4120: [0, 1000], 4130: [0, 136.36], 4140: [0, 113.64], 6110: [20, 0], 6120: [147.69, 0] },
);
const october = books({}, { 4110: [0, 1840], 4120: [0, 1000], 4130: [0, 0], 4140: [0, 96.5], 6120: [131.2, 0] });

export const SAMPLE_MONTH = {
  month: '2026-11', from: '2026-11-01', to: '2026-11-30', ended: true, first: '2026-09', last: '2026-12',
  closed: { id: 3, at: '2026-12-04T01:15:00Z', by: 'Olive Books', note: 'The bank is still looking for one deposit', undone: ['bank'], latest: true },
  steps: [
    { key: 'ended', must: true, done: true, on: '2026-12-01' }, { key: 'earlier', must: true, done: true, month: null }, { key: 'books', must: true, done: true, off: false, at: '2026-12-03T16:01:00Z' },
    { key: 'stripe', must: false, done: true, none: false, open: 0, at: '2026-12-04T00:17:00Z' }, { key: 'bank', must: false, done: false, none: false, open: 1, last_day: '2026-11-30' },
    { key: 'invoices', must: false, done: true, none: false, open: 0, sent: 2 }, { key: 'hand', must: false, look: true, done: false, open: 2, amount: 46.9 }, { key: 'cashouts', must: false, look: true, done: false, open: 1, amount: 60 },
  ],
  figures: { accounts: november, journals: 214, counts: { 'topup.paid': 61, 'listing_fee.paid': 88 }, late: { n: 2, from: '2026-10-29' },
    members: { held: 8931.25, holding: 143, owed: 42, owing: 2 }, businesses: { owed: 1100, owing: 2, credit: 0 } },
  before: { accounts: october, journals: 187, counts: {}, late: { n: 0, from: null } },
  names,
  hand: [
    { at: '2026-11-20T01:00:00Z', kind: 'adjustment', what: null, amount: 20, why: 'Charged twice for one top-up', member: 'm1', name: 'bushbasher', by: 'Finn Books' },
    { at: '2026-11-12T22:30:00Z', kind: 'refund', what: 'a listing fee', amount: -26.9, why: 'The photos never saved', member: 'm2', name: 'coastal_towing', by: 'Sue Desk' },
  ],
  bas: { from: '2026-10-01', to: '2026-12-31', sales: 6805.15, gst_sales: 618.65, purchases: 306.78, gst_purchases: 27.89, net: 590.76, owed_before: 550, owed_after: 1142,
    cash: { sales: 6213.15, gst_sales: 564.83, net: 536.94 }, every: 'quarter', basis: 'accruals', due: '2027-03-01', ended: false, closed: false },
  xero: { at: '2026-12-04T01:20:00Z', after: true }, parts: 1, settings: { every: 'quarter', basis: 'accruals' },
  log: [{ month: '2026-11', what: 'closed', at: '2026-12-04T01:15:00Z', why: 'The bank is still looking for one deposit', by: 'Olive Books' }],
};
