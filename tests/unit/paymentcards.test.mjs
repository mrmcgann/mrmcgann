// Fraud checks on card payments (migration 130; register section 77): Stripe's rating of every card payment to us, not
// only a top-up's. The functions migration 130 copies are migration 100's with only every card payment added; Stripe's
// ratings are the ones the table allows, worded for our team; the API keeps the card wherever a card payment is recorded;
// and Privacy says so.
import fs from 'fs';
import { CARD_RATINGS, RISK_PAGE, cardRating, cardRatingLook, riskReasonLine } from '../../src/lib/riskWords.ts';
import { MEMBER_PAGE } from '../../src/lib/patternWords.ts';
import { MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m130file = files.find((f) => f.includes('000130_payment_cards'));
const m130 = read(MIG + m130file);
const m100 = read(MIG + files.find((f) => f.includes('000100_risk_scores')));

// ---- the functions migration 130 copies are migration 100's, with only every card payment to us added
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
// migration 147 copies member_risk() again, with the cards Stripe blocked a payment on (unit cardblocks holds it to this one)
const later = files.filter((f) => f > m130file && !f.includes('000147_card_blocks') && /function public\.(member_risk|risk_on_stripe_line)\(/.test(read(MIG + f)));
ok('copies: nothing after migration 130 changes them again but migration 147 (or this test moves on with it)', later.length === 0
  && !/function public\.risk_on_stripe_line\(/.test(read(MIG + files.find((f) => f.includes('000147_card_blocks')))), later);
const undo = {
  member_risk: (t) => t
    .replace("  -- a listing fee, a store's month, or a business's monthly invoice\n", "  -- a listing fee, or a business's monthly invoice\n")
    .replace("                 where a.user_id = p_user and b.stripe_payment_intent is not null\n          union select c.intent from payment_cards c where c.user_id = p_user) m\n",
      "                 where a.user_id = p_user and b.stripe_payment_intent is not null) m\n")
    .replace(`  -- Stripe's rating of their card payments to us in the last 90 days (a top-up, a listing fee, a store's month or a
  -- business's monthly invoice): the worse of highest and elevated
  select count(*) filter (where x.r = 'highest')::int, count(*) filter (where x.r = 'elevated')::int,
         max(x.s) filter (where x.r = 'highest'), max(x.s) filter (where x.r = 'elevated'),
         max(x.at) filter (where x.r = 'highest'), max(x.at) filter (where x.r = 'elevated')
    into n, n2, v_s1, v_s2, v_at, v_at2
    from (select card_risk r, card_risk_score s, paid_at at from balance_topups
           where user_id = p_user and method = 'card' and status = 'paid' and card_risk in ('elevated', 'highest')
          union all
          select risk, risk_score, paid_at from payment_cards where user_id = p_user and risk in ('elevated', 'highest')) x
   where x.at > now() - make_interval(days => (v->>'cardDays')::int);
`, `  -- Stripe's rating of their card top-ups in the last 90 days: the worse of highest and elevated
  select count(*) filter (where card_risk = 'highest')::int, count(*) filter (where card_risk = 'elevated')::int,
         max(card_risk_score) filter (where card_risk = 'highest'), max(card_risk_score) filter (where card_risk = 'elevated'),
         max(paid_at) filter (where card_risk = 'highest'), max(paid_at) filter (where card_risk = 'elevated')
    into n, n2, v_s1, v_s2, v_at, v_at2
    from balance_topups
   where user_id = p_user and method = 'card' and status = 'paid' and card_risk in ('elevated', 'highest')
     and paid_at > now() - make_interval(days => (v->>'cardDays')::int);
`),
  risk_on_stripe_line: (t) => t.replace(" where b.stripe_payment_intent = new.intent\n      union select c.user_id from payment_cards c where c.intent = new.intent));",
    " where b.stripe_payment_intent = new.intent));"),
};
for (const [name, back] of Object.entries(undo)) {
  const was = fnText(m100, name), now = fnText(m130, name);
  ok(`copies: ${name} is migration 100's with only every card payment to us added`, !!now && now !== was && back(now) === was, `${back(now ?? '')}\n---\n${was}`);
}

// ---- Stripe's ratings: the ones the table keeps, each worded for our team; elevated and highest are the ones to look at
const allowed = /risk text check \(risk is null or risk in \(([^)]+)\)\)/.exec(m130)?.[1].split(',').map((x) => x.trim().replace(/'/g, '')) ?? [];
ok("ratings: the table keeps Stripe's, as top-ups do", JSON.stringify(allowed) === JSON.stringify(Object.keys(CARD_RATINGS))
  && m100.includes(`check (card_risk is null or card_risk in (${allowed.map((x) => `'${x}'`).join(', ')}))`), allowed);
ok('ratings: in words', cardRating('elevated', 72) === 'Stripe rated it elevated risk (score 72)' && cardRating('highest') === 'Stripe rated it highest risk'
  && cardRating('normal', 4) === 'Stripe rated it normal (score 4)' && cardRating('not_assessed') === "Stripe didn't rate it" && cardRating('unknown', 3) === "Stripe didn't rate it"
  && cardRating(null) === '' && cardRating('dodgy', 9) === '' && cardRating('constructor') === '');
ok('ratings: elevated and highest are the ones to look at', cardRatingLook('elevated') && cardRatingLook('highest') && !cardRatingLook('normal')
  && !cardRatingLook('not_assessed') && !cardRatingLook(null) && !cardRatingLook('toString'));
ok("ratings: the risk reasons say a card payment, not only a top-up", riskReasonLine({ key: 'card_highest', count: 1 }) === 'A card payment Stripe rated highest risk'
  && riskReasonLine({ key: 'card_elevated', count: 3 }) === '3 card payments Stripe rated elevated risk' && RISK_PAGE.howLines[1].includes("Stripe's rating of a card payment for 90 days"));

// ---- staff: each card payment by what it paid for
ok('staff: what each card payment paid for', MEMBER_PAGE.paidFor('topup', 'TU0000052') === 'Top-up TU0000052' && MEMBER_PAGE.paidFor('listing_fee', 'Hilux tail light') === 'Listing fee: Hilux tail light'
  && MEMBER_PAGE.paidFor('listing_fee', null) === 'Listing fee' && MEMBER_PAGE.paidFor('store', 'Westside Trucks') === 'Store: Westside Trucks'
  && MEMBER_PAGE.paidFor('billing', null) === 'Monthly invoicing' && MEMBER_PAGE.paidFor('other', 'x') === 'Payment');
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;
const said = JSON.stringify([CARD_RATINGS, MEMBER_PAGE.cardPayments, MEMBER_PAGE.cardPaymentsLead, ['topup', 'listing_fee', 'store', 'billing'].map((k) => MEMBER_PAGE.paidFor(k, null))]);
ok("staff: never the agent model's words", !AGENT.test(said) && !/\blots?\b/i.test(said), said.match(AGENT)?.[0]);
ok('staff: the member page asks for them, as their roles allow', read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Patterns.cs').includes("'cards', admin_member_cards($1::uuid)"));

// ---- the API keeps the card wherever a card payment is recorded
const api = (p) => read(`api/src/Tyrebiter.Api/${p}`);
ok('api: a listing fee, whichever way it was recorded', api('Services/ListingFees.cs').includes('await PaymentCards.RecordAsync(db, payments, "listing_fee", intent);'));
ok("api: a store's month, from Stripe's message, matching with Stripe or the owner's return", api('Endpoints/StripeWebhook.cs').includes('await PaymentCards.RecordAsync(db, payments, "store", invoiceId, InvoiceIntentOf(inv));')
  && api('Endpoints/StripeWebhook.cs').includes('await RecordStoreInvoiceAsync(db, obj, payments);') && api('Services/StripeMatching.cs').includes('RecordStoreInvoiceAsync(db, obj, payments)')
  && api('Services/StoreBilling.cs').includes('RecordStoreInvoiceAsync(db, inv, payments)'));
ok('api: monthly invoicing paid by card: its webhook, Pay now and the debit', api('Endpoints/StripeWebhook.cs').includes('await PaymentCards.RecordAsync(db, payments, "billing", intent);')
  && api('Services/Invoicing.cs').includes('await PaymentCards.RecordAsync(db, payments, "billing", s.ProviderRef);')
  && api('Services/Invoicing.cs').includes('await PaymentCards.RecordAsync(db, payments, "billing", paid);'));
ok('api: Stripe is asked only while the database wants it', api('Services/PaymentCards.cs').includes('"select payment_card_due($1, $2)::text"'));

// ---- never a member's: the table and the recording are the server's, and Stripe's rating and code aren't theirs to read
ok('members: the table and its functions are the server\'s', m130.includes('revoke all on public.payment_cards from public, anon, authenticated;')
  && /'public\.payment_card\(text, text, text, text, text, text, text, text, int\)'/.test(m130));
const grant = /grant select \(([^)]+)\)\s+on public\.balance_topups to authenticated;/.exec(m130)?.[1].split(',').map((x) => x.trim()) ?? [];
ok("members: their own top-ups, never Stripe's code for the card or its rating", m130.includes('revoke select on public.balance_topups from anon, authenticated;')
  && grant.includes('card_last4') && grant.includes('reference') && !grant.includes('card_fingerprint') && !grant.includes('card_risk') && !grant.includes('card_risk_score'), grant);

// ---- Privacy says so
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok("privacy: what Stripe tells us when you pay us by card", (privacy['What we collect'] || '').includes('When you pay us by card (a top-up, a listing fee or promotion, a vehicle check or history report, your store, or your monthly invoice), our payment provider tells us')
  && (privacy['What we collect'] || '').includes('how risky its fraud checks rated the payment'));
ok('privacy: the cards used to pay us (or saved to pay with: migration 132) link accounts', (privacy['Linked accounts'] || '').includes("the cards used to pay us or saved to pay with (by our payment provider's code for each)"));
ok('privacy: and count in the risk score', (privacy['Risk scores'] || '').includes("how risky our payment provider's fraud checks rated their card payments to us")
  && (privacy['Decisions made with computer programs'] || '').includes('your top-ups, card payments and cash-outs'));

console.log(`paymentcards: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
