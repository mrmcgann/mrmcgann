// Special offers and finance offers on a business's listings (migration 163; register section 117): what's wrong with one, its
// limits and what a comparison rate comes to are the database's, word for word; the functions it writes out again are the ones they
// replace with only this added; nothing about finance shows without its rate, its comparison rate and its warning together, whoever
// made it and however it's drawn; nobody but the business picks which listing shows what; and the legal copy says the same.
import fs from 'fs';
import * as L from '../../src/lib/listingOffers.ts';
import { COMPARISON_WARNING, repayment } from '../../src/lib/finance.ts';
import { ENQUIRY_KINDS, ENQUIRY_WORDS } from '../../src/lib/enquiries.ts';
import { DEALER_NAV, INBOX_PAGE, OFFER_LEVELS } from '../../src/lib/dealerWords.ts';
import { DEALER_LEVELS } from '../../src/lib/dealers.ts';
import { DEALER_PAGE_RIGHTS, activityLine } from '../../src/lib/teamWords.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { legalDoc } from '../../src/content/marketplace.ts';
import { QUEUE_DAYS } from '../../src/lib/queueWords.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const { file, sql } = migration('000163_listing_offers');
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const CASES = JSON.parse(read('tests/fixtures/words/listing-offers.json'));
const text = (v) => (typeof v === 'string' ? v : typeof v === 'function' ? String(v) : v && typeof v === 'object' ? Object.values(v).map(text).join(' \n ') : '');
const { LISTING_OFFER_LIMITS: LIM, OFFER_ERRORS: E, LENDER_ERRORS: N, OFFER_VIEW: W, LISTING_OFFERS_PAGE: P, LISTING_OFFERS_STAFF: S } = L;

// ---------- the functions written out again ----------
const COPIES = [
  ['enquiry_mail', [['p_message text, p_when text, p_trade jsonb) returns text', 'p_message text, p_when text, p_trade jsonb, p_offer text default null) returns text'],
    ["         else ' sent you a message about your '", `         when 'finance' then ' would like to know more about finance on your ' || p_title || ' (listing ' || p_lot || ').'
           || case when coalesce(p_offer, '') <> '' then ' The offer it showed: ' || p_offer || '.' else '' end
           || case when coalesce(p_message, '') <> '' then E'\\n\\n' || p_message else '' end
         else ' sent you a message about your '`]]],
  ['enquiry_title', [["when 'trade_in' then 'Trade-in enquiry: '", "when 'trade_in' then 'Trade-in enquiry: ' when 'finance' then 'Finance enquiry: '"]]],
  ['send_enquiry', [['v_live boolean := false;\n', 'v_live boolean := false; v_offer text;\n'],
    ["v_kind not in ('general', 'viewing', 'trade_in')", "v_kind not in ('general', 'viewing', 'trade_in', 'finance')"],
    ["  elsif char_length(v_msg) < 10 then", `  -- finance (migration 163): only while its listing shows a finance offer, which goes with it
  elsif v_kind = 'finance' then
    v_offer := listing_offer_line(listing_offer_for(l.id, 'finance'));
    if v_offer is null then raise exception 'enquiry_form:the seller doesn''t have a finance offer on this now. Email them instead'; end if;
  elsif char_length(v_msg) < 10 then`],
    ['v_msg, v_when, v_trade),', 'v_msg, v_when, v_trade, v_offer),'],
    ['kind, viewing_at, viewing_state, trade_in, phone)', 'kind, viewing_at, viewing_state, trade_in, phone, offer)'],
    ['case when v_at is not null then v_state end, v_trade, v_phone)', 'case when v_at is not null then v_state end, v_trade, v_phone, v_offer)'],
    ["enquiry_trade_lines(v_trade) || E'\\n\\n' else '' end", "enquiry_trade_lines(v_trade) || E'\\n\\n'\n                       when 'finance' then 'You asked about finance on it.' || E'\\n\\n' else '' end"]]],
  ['dealer_lead_line', [["'trade_in', d.trade_in, 'chat', d.chat_id)", "'trade_in', d.trade_in, 'offer', d.offer, 'chat', d.chat_id)"]]],
  ['dealer_inbox_core', [["p_kind not in ('general', 'viewing', 'trade_in', 'chat')", "p_kind not in ('general', 'viewing', 'trade_in', 'finance', 'chat')"],
    ["'trade_in', count(*) filter (where kind = 'trade_in'), 'chat'", "'trade_in', count(*) filter (where kind = 'trade_in'), 'finance', count(*) filter (where kind = 'finance'), 'chat'"]]],
  ['dealer_leads_csv_core', [["'Viewing asked for', 'Trade-in', 'Status', 'Note')", "'Viewing asked for', 'Trade-in', 'Finance offer', 'Status', 'Note')"],
    ["when 'trade_in' then 'Trade-in' when 'chat'", "when 'trade_in' then 'Trade-in' when 'finance' then 'Finance' when 'chat'"],
    ["replace(enquiry_trade_lines(d.trade_in), E'\\n', ', ') else '' end,\n", "replace(enquiry_trade_lines(d.trade_in), E'\\n', ', ') else '' end,\n        coalesce(d.offer, ''),\n"]]],
  ['partner_leads', [["'trade_in', case when d.deleted_at is null then d.trade_in end,\n", "'trade_in', case when d.deleted_at is null then d.trade_in end, 'finance_offer', d.offer,\n"]]],
  ['queue_days', [['"make": 2, ', '"make": 2, "lender": 2, ']]],
  ['staff_queue_roles', [['"make": ["sales"],', '"make": ["sales"], "lender": ["sales", "safety"],']]],
  ['queue_items', [["\n$$;", `
  union all
  -- a business's lender to check before its finance offers show, or to check again a year on (migration 163)
  select 'lender', n.id::text, case when n.status = 'asked' then n.asked_at else n.checked_at + interval '1 year' end, null,
         business_days_from(case when n.status = 'asked' then n.asked_at else n.checked_at + interval '1 year' end, (d.j->>'lender')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'lender', n.name, 'licence', n.licence, 'how', n.how, 'again', n.status = 'approved', 'checked_at', n.checked_at)
    from d, store_lenders n join stores s on s.id = n.store_id join profiles u on u.id = s.owner_id
   where (n.status = 'asked' or (n.status = 'approved' and n.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
$$;`]]],
  ['public_function_allowlist', [["'lot_ratings', 'lot_report']", "'lot_ratings', 'lot_report',\n    'lot_listing_offers_shown']"]]],
];
for (const [name, changes] of COPIES) {
  const want = withChanges(name, changes, file);
  ok(`copies: ${name}() is the one before with only this added`, want === fnText(sql, name), want?.slice(0, 160));
}
const written = [...sql.matchAll(/create or replace function public\.([a-z_0-9]+)\(/g)].map((m) => m[1]);
same('copies: every function it writes out again is one of these', written.filter((n) => functionBefore(n, file)).sort(), COPIES.map(([n]) => n).sort());
// (migration 170 adds the listings Claude passed that a person looks at: checks.test.mjs; migration 177 how a listing changes: liveprices.test.mjs; migration 184 accounts somebody's been in: alarms.test.mjs;
// migration 186 an email that reads like a scam: scamwarning.test.mjs)
const later = writtenAgain(COPIES.map(([n]) => n), file).filter((f) => !/000(170|177|184|186)_/.test(f));
ok('copies: nothing after migration 163 changes them again but migrations 170, 177, 184 and 186 (or this list moves on)', later.length === 0, later.join(', '));

// ---------- the limits, the packages, the terms ----------
const json = (name) => JSON.parse(/'(\{[\s\S]*?\})'::jsonb/.exec(fnText(sql, name))[1]);
const listed = (name) => /array\[([^\]]*)\]/.exec(fnText(sql, name))[1].replace(/'/g, '').split(',').map((x) => x.trim());
same("limits: the database's", json('listing_offer_limits'), LIM);
same('packages: the ones watchlist offers come with', [listed('listing_offer_levels'), L.LISTING_OFFER_LEVELS], [L.LISTING_OFFER_LEVELS, [...OFFER_LEVELS]]);
same('terms: 1 to 7 years', listed('listing_offer_terms').map(Number), [...L.OFFER_TERMS]);
ok("finance talk: one pattern, the database's and ours", fnText(sql, 'listing_offer_finance_claim').includes(`~* '${L.FINANCE_CLAIM}'`)
  && fnText(sql, 'listing_offer_finance_talk').includes(`listing_offer_finance_claim(p) or coalesce(p, '') ~* '${L.FINANCE_TALK.slice(L.FINANCE_CLAIM.length + 1)}'`), L.FINANCE_CLAIM);
ok('packages: what comes with Premium and Ultimate says so, and with nothing less', Object.entries(DEALER_LEVELS).filter(([, l]) => /finance offers/.test(text(l))).map(([k]) => k).join() === 'premium,ultimate');

// ---------- what's wrong with one ----------
const today = '2026-12-29', day = (d) => (/^[+-][0-9]+$/.test(d) ? L.addDays(today, Number(d)) : d);
const lenders = [{ id: 1, how: 'exempt' }, { id: 2, how: 'business' }], lender = (x) => ({ A: 1, B: 2 })[x] ?? x;
const wrong = CASES.offers.filter(([o, want]) => L.offerProblem({ ...o, last_day: day(o.last_day), ...('lender' in o ? { lender: lender(o.lender) } : {}) }, today, lenders) !== want);
ok(`offers: ${CASES.offers.length} of them, each as the database has it`, CASES.offers.length > 90 && wrong.length === 0, JSON.stringify(wrong.slice(0, 3)));
const wrongLender = CASES.lenders.filter(([l, want]) => L.lenderProblem(l) !== want);
ok(`lenders: ${CASES.lenders.length} of them, the same`, CASES.lenders.length > 15 && wrongLender.length === 0, JSON.stringify(wrongLender.slice(0, 3)));
const wrongRate = CASES.rates.filter(([rate, setup, monthly, basis, want]) => L.comparisonFor(rate, setup, monthly, basis) !== want);
ok(`comparison rates: ${CASES.rates.length} of them, to the hundredth`, CASES.rates.length >= 40 && wrongRate.length === 0, JSON.stringify(wrongRate.slice(0, 3)));

// every refusal the database can say is one of ours, as people read it
const refusals = (code) => [...sql.matchAll(new RegExp(`raise exception '${code}:((?:[^']|'')*)'`, 'g'))].map((m) => m[1].replaceAll("''", "'"));
const spoken = (code, s) => errorWords(`${code}:${s}`).text;
const ours = [...Object.values(E).filter((x) => typeof x === 'string'), E.comparisonLow('%', '%').replace('%%', '%')];
const plain = (s) => s.replaceAll('%%', '%').replace(/[0-9.]+%/g, '%');
// (a business's rights are store_rights_words()' own words; one that's off already is our team's to hear)
const strange = refusals('listing_offer').filter((s) => s !== '%' && s !== "that offer's off already").map((s) => spoken('listing_offer', s)).filter((s) => !ours.some((o) => plain(o) === plain(s)));
ok('refusals: each one the database makes about an offer is one of ours', refusals('listing_offer').length > 20 && strange.length === 0, JSON.stringify(strange));
const staffOnly = ['Approve, decline, confirm or take it off.', "That lender isn't on the business's list.", "That lender isn't waiting to be checked.", "We couldn't find that lender."];
const strangeLender = refusals('store_lender').map((s) => spoken('store_lender', s)).filter((s) => !Object.values(N).includes(s) && !staffOnly.includes(s));
ok('refusals: and about a lender', refusals('store_lender').length > 8 && strangeLender.length === 0, JSON.stringify(strangeLender));

// ---------- the sums ----------
const loan = { rate: 7.99, deposit: 10, term: 60, balloon: 30, setup: 395, monthly: 10 };
same('sums: what a $52,990 ute comes to', L.offerSums(loan, 52990), { price: 52990, deposit: 5299, loan: 48086, final: 14307, weeks: 260, weekly: 182, total: 66926 });
{
  // never under what the lender would ask: the weekly amount and the final payment, at the rate, pay the loan off
  let short = 0;
  for (const price of [3000, 9999, 24990, 52990, 187500]) for (const rate of [0, 5.5, 7.99, 14.5, 29.99]) for (const term of L.OFFER_TERMS) for (const deposit of [0, 10, 50]) for (const balloon of [0, 30, 60]) {
    const s = L.offerSums({ rate, deposit, term, balloon, setup: 395, monthly: 12.5 }, price);
    const i = rate / 100 / 52, pay = s.weekly - (12.5 * 12) / 52;
    const worth = (i === 0 ? pay * s.weeks : (pay * (1 - Math.pow(1 + i, -s.weeks))) / i) + s.final * Math.pow(1 + i, -s.weeks);
    if (worth < s.loan - 0.01 || s.total !== s.deposit + s.weekly * s.weeks + s.final || s.deposit + s.loan < price) short++;
  }
  ok('sums: the weekly amount always pays the loan off, whatever the price, rate, time, deposit and final payment', short === 0, short);
}
ok('sums: rounded up to the dollar, never down', L.offerSums(loan, 52990).weekly >= repayment(48086, 7.99, 60, 'weekly', 14307) + (10 * 12) / 52);
ok('for: a year, a price, and finance never on a small one', L.offerFits({ kind: 'special', min_year: 2020 }, { year: 2020, price: 1 }) && !L.offerFits({ kind: 'special', min_year: 2020 }, { year: 2019, price: 1 }) && !L.offerFits({ kind: 'special', min_year: 2020 }, { year: null, price: 1 })
  && !L.offerFits({ kind: 'finance' }, { year: 2024, price: LIM.least - 1 }) && L.offerFits({ kind: 'finance' }, { year: null, price: LIM.least }) && !L.offerFits({ kind: 'special', max_price: 20000 }, { price: 20001 }) && !L.offerFits({ kind: 'finance' }, { price: null }));

// ---------- how buyers read one: nothing about finance without the rest of it ----------
const context = { store: 'Westside Trucks', state: 'QLD', ask: true, on: 'asking' };
const finance = { title: 'Low-rate finance on late models', subtitle: null, link: 'https://westside.example.com.au/apply', last_day: '2027-01-29', conditions: 'Approved applicants only.', business_only: false, ...loan, comparison: 9.25, basis: 30000, secured: true,
  lender: { name: 'Saltbush Motor Finance', licence: '123456', how: 'exempt', own_no: null } };
const views = [];
for (const how of ['exempt', 'licence', 'rep', 'business']) for (const business_only of how === 'business' ? [true] : [false, true]) for (const basis of [30000, 10000]) for (const on of ['asking', 'buy', 'now']) for (const zero of [false, true]) for (const secured of [true, false]) {
  const o = { ...finance, business_only, comparison: business_only ? null : 9.25, basis: business_only ? null : basis, secured, ...(zero ? { deposit: 0, balloon: 0, setup: 0, monthly: 0 } : {}),
    lender: { name: 'Saltbush Motor Finance', licence: how === 'business' ? null : '123456', how, own_no: how === 'licence' ? '234567' : how === 'rep' ? '345678' : null } };
  views.push([o, L.financeView({ ...o, sums: L.offerSums(o, 24990) }, { ...context, on })]);
}
const consumer = views.filter(([o]) => !o.business_only), business = views.filter(([o]) => o.business_only);
ok('finance: three figures, always: a week, its rate and its comparison rate (or that it\'s for businesses)', views.length > 80 && views.every(([, v]) => v.figures.length === 3 && v.figures[0].value.endsWith(' a week*') && v.figures[1].value === '7.99% p.a.')
  && consumer.every(([, v]) => v.figures[2].label === 'Comparison rate' && v.figures[2].value === '9.25% p.a.*') && business.every(([, v]) => v.figures[2].label === "Who it's for" && v.figures[2].value === 'Businesses'));
ok('finance: the warning, and the loan its comparison rate is worked out on, in the note under them (reg 99, s 163), never only a tap away', consumer.every(([o, v]) => v.note.includes(COMPARISON_WARNING)
  && v.note.includes(`Comparison rate for ${o.secured ? 'a secured' : 'an unsecured'} loan of ${o.basis === 30000 ? '$30,000 over 5 years' : '$10,000 over 3 years'}.`)));
ok("finance: a business loan says it's for businesses, and has no comparison rate or warning", business.every(([, v]) => v.note.includes('For business use, by a buyer with an ABN.') && !/comparison rate/i.test(v.note)));
ok('finance: an estimate, not an offer of credit; the price it is on; other fees; and who decides', views.every(([, v]) => v.note.startsWith('*An estimate, not an offer of credit.') && /of \$24,990/.test(v.note) && v.note.includes('Other fees and charges are payable in some cases') && /decides who it lends to\.$/.test(v.note)));
ok('finance: no blank left over, no fee of $0 said', views.every(([, v]) => !/[{}]|undefined|null|NaN|\$0\b/.test(text({ ...v, conditions: '' }))), views.find(([, v]) => /[{}]|undefined|null|NaN|\$0\b/.test(text({ ...v, conditions: '' })))?.[1]);
ok("finance: how the business may arrange it, and that we don't", consumer.every(([o, v]) => v.who.length === 2 && v.who[1] === W.notUs && (o.lender.how === 'exempt' ? v.who[0] === "Westside Trucks can help you apply. It isn't the lender."
  : o.lender.how === 'licence' ? v.who[0].includes('Australian credit licence, 234567') : v.who[0].includes('credit representative, number 345678'))));
const special = L.specialView({ title: 'Free towbar, fitted', subtitle: null, body: 'We fit a towbar.', link: 'https://westside.example.com.au/towbar', last_day: '2027-01-29' }, context);
same('special: its last day on the business\'s own clock, who honours it, and asking', [special.until, special.foot.startsWith('Offered by Westside Trucks, which has to honour it'), special.link.label, special.ask.text, special.picture],
  ['On until the end of Friday 29 January (Brisbane time).', true, 'See it on their website ›', "Hi, I'd like to know more about your offer: Free towbar, fitted.", null]);
ok('asking: only while the business can be emailed about it', L.specialView({ ...special, last_day: '2027-01-29' }, { ...context, ask: false }).ask === null && L.financeView({ ...finance, sums: L.offerSums(finance, 24990) }, { ...context, ask: false }).ask === null
  && L.financeView({ ...finance, sums: L.offerSums(finance, 24990) }, context).ask === W.askFinance);
// what draws it draws all of it: the figures and the note beside each other, on the website and in both apps
const drawn = read('web/src/app/shared/listing-offer.ts');
ok('website: the figures, each the same size, and the note straight under them, before anything to press', /@for \(f of o\.figures; track f\.label\)/.test(drawn) && drawn.indexOf('finance-offer-note') > drawn.indexOf('finance-offer-figures') && drawn.indexOf('finance-offer-note') < drawn.indexOf('finance-offer-about')
  && (drawn.match(/\.fo-fig dd\{/g) ?? []).length === 1);

// ---------- pictures ----------
ok('pictures: wide enough, and shaped to be seen', L.offerPictureOk(640, 480) && L.offerPictureOk(1200, 1200) && L.offerPictureOk(1500, 500) && !L.offerPictureOk(639, 400) && !L.offerPictureOk(800, 900) && !L.offerPictureOk(1501, 500));

// ---------- whose it is to decide ----------
ok('the dashboard: its place in the menu, for the owner and managers', DEALER_NAV.some(([to, l]) => to === '/dealer/special-offers' && l === P.title) && DEALER_PAGE_RIGHTS.some(([p, right]) => p === '/dealer/special-offers' && right === 'settings')
  && [...sql.matchAll(/dealer_need\('([a-z]+)'\)/g)].every((m) => m[1] === 'settings') && (sql.match(/dealer_need\('settings'\)/g) ?? []).length >= 6);
const [shut, members] = [...sql.slice(sql.lastIndexOf('do $$')).matchAll(/foreach f in array array\[([^\]]*)\]/g)].map((m) => m[1]);
for (const fn of ['dealer_listing_offers()', 'listing_offer_save(jsonb)', 'listing_offer_remove(bigint)', 'listing_offer_pick(jsonb)', 'store_lender_ask(jsonb)', 'store_lender_off(bigint)', 'admin_store_lender(bigint, text, text)', 'admin_listing_offer_off(bigint, text)'])
  ok(`who: ${fn} is a member's to call (and checks who inside), never a visitor's`, shut.includes(`'${fn}'`) && members.includes(`'${fn}'`));
ok("who: the rest are the server's own", ['listing_offer_for(bigint, text)', 'store_offers_staff(bigint)', 'listing_offers_remind(timestamptz)', 'listing_offers_prune()', 'listing_offer_line(bigint)'].every((fn) => shut.includes(`'${fn}'`) && !members.includes(`'${fn}'`)));
ok('who: a visitor reads one thing, a listing\'s offers', /'lot_listing_offers_shown'/.test(fnText(sql, 'public_function_allowlist')));
ok('staff: lenders are sales\' and safety\'s, and so is taking an offer off', ['store-lender', 'listing-offer-off'].every((a) => STAFF_ACTIONS[a].includes('sales') && STAFF_ACTIONS[a].includes('safety')) && [ACTION_WORDS.lenderApproved, ACTION_WORDS.lenderDeclined, ACTION_WORDS.lenderConfirmed, ACTION_WORDS.lenderRemoved, ACTION_WORDS.listingOfferOff].every((w) => typeof w === 'string' && w.length > 10));
const act = (action, facts, more = {}) => activityLine({ actor: 'Mel', action, facts, ...more });
ok('activity: each thing the team can do, and our team\'s, has its words', ['listing_offer', 'listing_offer_remove', 'listing_offer_off', 'lender_ask', 'lender_off', 'lender_decision'].every((a) => { const s = act(a, { name: 'Towbar', kind: 'special', lender: 'Saltbush Motor Finance', status: 'approved' }, a.endsWith('_off') && a.startsWith('listing') ? { tyrebiter: true } : {}); return s && !/undefined|null|\{/.test(s) && s.length > 12; }),
  ['listing_offer', 'listing_offer_remove', 'listing_offer_off', 'lender_ask', 'lender_off', 'lender_decision'].map((a) => act(a, { name: 'Towbar', kind: 'special', lender: 'Saltbush Motor Finance', status: 'approved' })).join(' | '));

// ---------- asking about finance ----------
ok('enquiries: finance is one of the things a buyer can write about', ENQUIRY_KINDS.some(([k, w]) => k === 'finance' && /finance/i.test(w)) && [ENQUIRY_WORDS.financeLead, ENQUIRY_WORDS.sendFinance, ENQUIRY_WORDS.sentFinance].every((w) => w.length > 5) && INBOX_PAGE.financeHead && INBOX_PAGE.financeAsked);

// ---------- the words ----------
const words = text([W, P, S, E, N, L.LENDER_HOWS, L.OFFER_PICTURE]);
ok('words: "Log in", never "Sign in"; "listing", never "ad"; nothing promised we can\'t promise', !/\bsign in\b/i.test(words) && !/\bguaranteed\b|\bpre-?approved\b|\bbest rate\b|\blowest rate\b/i.test(words));
ok('words: we never say we arrange, recommend or are paid for it', /we don't arrange this loan, recommend it or get paid for it/.test(W.notUs));

// ---------- the terms, Help and Privacy ----------
const site = { name: 'Tyrebiter', legalName: 'Tyrebiter Pty Ltd', abn: '', url: 'https://tyrebiter.com.au', supportEmail: '', phone: '', address: '' };
const copy = (n) => { const d = legalDoc(n, {}, site); return text(d.content ?? d).replace(/’/g, "'"); };
const terms = copy('terms'), sellers = copy('seller-terms'), help = copy('help'), privacy = copy('privacy');
ok('buyer terms: whose they are, that a special offer is honoured, and what a finance offer is and isn\'t', /the business must honour it for anyone who buys while it's on/.test(terms) && /an estimate from the figures the business gives us, not an offer of credit/.test(terms)
  && /We're not the lender or a broker: we don't arrange the loan or recommend it, and nobody pays us for it/.test(terms) && /holds an Australian credit licence or, if it lends only to businesses, that it's a real company/.test(terms));
ok('seller terms: how many, for how long, checked when, and kept how long', sellers.includes(`up to ${LIM.each} at a time`) && sellers.includes(`up to ${LIM.each} finance offers at a time`) && sellers.includes(`up to ${LIM.days} days away`)
  && sellers.includes(`usually within ${QUEUE_DAYS.lender} business days, and again every year`) && sellers.includes(`for ${LIM.versionsDays / 365} years`));
ok('seller terms: who may arrange a loan, whose figures they are, and who answers for them', /under your own Australian credit licence, as a credit representative, or under the law's exemption/.test(sellers) && /they have to be the lender's own, and right every day the offer shows/.test(sellers) && /you still answer for what your offers say/.test(sellers));
ok('Help: for buyers and for businesses, with the limits', /What's a special offer on a listing\?/.test(help) && /nobody pays us for the loan/.test(help) && help.includes(`Make up to ${LIM.each} special offers`) && help.includes(`up to ${LIM.each} finance offers`)
  && help.includes(`up to ${LIM.days} days away`) && help.includes(`usually within ${QUEUE_DAYS.lender} business days`) && help.includes(P.title + ' page of your dealer dashboard') && !/the Offers page/.test(help));
ok('Privacy: what we keep of them, and for how long', /makes special offers or finance offers for its listings: what each says/.test(privacy) && privacy.includes(`kept for ${LIM.versionsDays / 365} years after they're changed or taken away`));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
