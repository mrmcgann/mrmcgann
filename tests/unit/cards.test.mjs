// Saved cards (migration 132; src/lib/savedCards.ts), the reference site's way: the limits and the brands' names held to the
// database's, when a card is in date, expiring or expired, the words (sentences with blanks the apps fill the same way),
// the database's refusals as members read them, the API's routes and Stripe calls, the website's page and choices, both
// apps' calls, screens and the phone's own check before paying, and the legal copy saying so.
import fs from 'fs';
import * as K from '../../src/lib/savedCards.ts';
import { errorWords as friendly } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const exists = (p) => fs.existsSync(new URL(`../../${p}`, import.meta.url));
const m132 = read('supabase/migrations/20261231000132_saved_cards.sql');

// the limits and the brands, the database's
ok('the limits are the database\'s', m132.includes(`'{"max": ${K.SAVED_CARD_LIMITS.max}, "soonDays": ${K.SAVED_CARD_LIMITS.soonDays}}'`));
const sqlBrands = Object.fromEntries([...m132.matchAll(/when '([a-z_]+)' then '([^']+)'/g)].map((m) => [m[1], m[2]]));
ok('the brands\' names are the database\'s, word for word', JSON.stringify(sqlBrands) === JSON.stringify(K.CARD_BRANDS), JSON.stringify(sqlBrands));
ok('a brand we don\'t name is a card', K.cardName('nonsense', '9999') === 'Card ending 9999' && K.cardName('VISA', '4242') === 'Visa ending 4242'
  && K.cardName(null, '0000') === 'Card ending 0000' && /else 'Card' end \|\| ' ending '/.test(m132));

// a card works to the end of its expiry month; expiring in its last 30 days (saved_card_state(), the DB test's days)
for (const [m, y, today, want] of [[2, 2031, '2031-01-29', 'ok'], [2, 2031, '2031-01-30', 'expiring'], [2, 2031, '2031-02-28', 'expiring'],
  [2, 2031, '2031-03-01', 'expired'], [12, 2030, '2030-12-31', 'expiring'], [12, 2030, '2030-12-02', 'expiring'], [12, 2030, '2030-11-29', 'ok'],
  [12, 2030, '2030-12-01', 'ok'], [12, 2030, '2031-01-01', 'expired'], [1, 2027, '2026-12-24', 'ok']]) {
  ok(`a card's state: ${m}/${y} on ${today}`, K.cardState(m, y, today) === want, K.cardState(m, y, today));
}
ok('the day it stops working', K.cardEnds(12, 2027) === '2028-01-01' && K.cardEnds(2, 2031) === '2031-03-01' && K.cardEnds(1, 2027) === '2027-02-01');
ok('its expiry as it\'s printed', K.cardExpiry(1, 2027) === '01/2027' && K.cardExpiry(12, 2030) === '12/2030');
ok('its line', K.cardLine({ exp_month: 12, exp_year: 2027, state: 'ok' }) === 'Expires 12/2027' && K.cardLine({ exp_month: 1, exp_year: 2027, state: 'expiring' }) === 'Expires soon (01/2027)'
  && K.cardLine({ exp_month: 1, exp_year: 2026, state: 'expired' }) === 'Expired 01/2026');
ok('what it is', K.cardFunding('credit') === 'Credit' && K.cardFunding('debit') === 'Debit' && K.cardFunding('prepaid') === 'Prepaid' && K.cardFunding('unknown') === '' && K.cardFunding(null) === '');
ok('only cards in date are offered to pay with, in the API\'s order', JSON.stringify(K.payableCards([{ id: 1, state: 'ok' }, { id: 2, state: 'expired' }, { id: 3, state: 'expiring' }]).map((c) => c.id)) === '[1,3]'
  && K.payableCards(null).length === 0);
ok('a sentence\'s blanks filled, an unknown one left', K.fillCard(K.SAVED_CARDS_PAGE.removeAsk, { card: 'Visa ending 4242' }) === 'Remove your Visa ending 4242?'
  && K.fillCard('{nothing} here', {}) === '{nothing} here' && K.fillCard(K.PAY_CARD.reason, { amount: '$52.50', card: 'Visa ending 4242' }) === 'Pay $52.50 with your Visa ending 4242');

// the database: one row a card a member, up to 5, the server's alone, never the number
ok('the card stays with Stripe: no number, no security code, no name on the card', !/\b(cvc|cvv|card_number|pan)\b/i.test(m132.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')));
ok('one row a card a member, by Stripe\'s code for it', /create unique index if not exists saved_cards_one_card on public\.saved_cards \(user_id, fingerprint\) where fingerprint is not null/.test(m132));
ok('the table is the server\'s alone', /revoke all on public\.saved_cards from public, anon, authenticated/.test(m132) && !/create policy/i.test(m132));
ok('saving, paying with, removing and the reminder are the server\'s', ['saved_card_add(uuid', 'saved_card_pay(uuid', 'saved_card_remove(uuid', 'saved_card_customer(uuid', 'saved_cards_expiring(timestamptz)']
  .every((f) => m132.includes(`'public.${f}`)) && /revoke all on function %s from public, anon, authenticated/.test(m132));
ok('members read their own, and only through my_saved_cards()', /grant execute on function public\.my_saved_cards\(\) to authenticated, service_role/.test(m132)
  && /where c\.user_id = v_uid/.test(m132));
ok('a member\'s doc never carries Stripe\'s ids', /create or replace function public\.saved_card_doc[\s\S]+?\$\$;/.exec(m132)?.[0].match(/'(method|fingerprint|customer)'/) === null);
ok('linked accounts: a saved card\'s code', /identity_key_put\(new\.user_id, 'card', new\.fingerprint, 'saved', new\.added_at\)/.test(m132)
  && /'payment', 'saved'\)\)/.test(m132));
ok('gone with a deleted account', /after update of deleted_at on public\.profiles/.test(m132) && /delete from saved_cards where user_id = new\.id/.test(m132));
ok('the reminder: once a card, 30 days before it expires, to Saved cards', /'card-expiry:' \|\| c\.id/.test(m132) && /'\/account\/cards'/.test(m132)
  && /saved_card_state\(s\.exp_month, s\.exp_year, v_today\) = 'expiring'/.test(m132));

// the database's refusals, as members read them
for (const [raw, want] of [
  ['saved_card:you can save up to 5 cards. Remove one to save another', 'You can save up to 5 cards. Remove one to save another.'],
  ["saved_card:we couldn't find that card. Choose another way to pay", "We couldn't find that card. Choose another way to pay."],
  ['saved_card:that card has expired. Save your new card, or choose another way to pay', 'That card has expired. Save your new card, or choose another way to pay.'],
  ["saved_card:that card has expired. Save one that's in date", "That card has expired. Save one that's in date."],
]) {
  ok(`said: ${want}`, friendly(raw).text === want, friendly(raw).text);
  ok(`the database says it: ${raw.split(':')[1].slice(0, 30)}`, m132.includes(raw.replace(/'/g, "''").replace('up to 5', 'up to %')));
}

// the words: plain, Australian, never "Sign in"
const all = JSON.stringify([K.SAVED_CARDS_PAGE, K.PAY_CARD, K.SAVED_CARD_SAID]);
ok('the words never say "Sign in", "vehicle" or "non-refundable"', !/sign in|vehicle|non-refundable/i.test(all));
ok('the card stays with Stripe, and we say so', /Stripe keeps your card\. Tyrebiter never sees or stores your card number/.test(K.SAVED_CARDS_PAGE.keep));
ok('only charged when they choose to pay with it', /We only charge it when you choose to pay with it/.test(K.SAVED_CARDS_PAGE.lede));
ok('the phone asks first', K.PAY_CARD.reason.includes('{amount}') && K.PAY_CARD.reason.includes('{card}'));

// shared with the apps and the API, never retyped
const shared = JSON.parse(read('ios/Tyrebiter/Resources/shared.json'));
ok('the apps\' words are these', JSON.stringify(shared.words.cards.page) === JSON.stringify(K.SAVED_CARDS_PAGE) && JSON.stringify(shared.words.cards.pay) === JSON.stringify(K.PAY_CARD)
  && JSON.stringify(shared.words.cards.brands) === JSON.stringify(K.CARD_BRANDS) && shared.words.cards.limits.max === K.SAVED_CARD_LIMITS.max);
const api = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
ok('the API\'s words are these', JSON.stringify(api.cards.words) === JSON.stringify(K.SAVED_CARD_SAID) && api.cards.limits.max === K.SAVED_CARD_LIMITS.max);
const cases = JSON.parse(read('tests/fixtures/words/app.json')).cards;
ok('the apps\' cases are these', cases.length >= 10 && cases.every((c) => c.name === K.cardName(c.brand, c.last4) && c.state === K.cardState(c.month, c.year, c.today)
  && c.line === K.cardLine({ exp_month: c.month, exp_year: c.year, state: c.state })));

// the API: Stripe keeps the card, charged only when the member chooses it, for our own fees
const cardsApi = read('api/src/Tyrebiter.Api/Endpoints/CardsEndpoints.cs');
const balanceApi = read('api/src/Tyrebiter.Api/Endpoints/BalanceEndpoints.cs');
const fees = read('api/src/Tyrebiter.Api/Services/ListingFees.cs');
const hook = read('api/src/Tyrebiter.Api/Endpoints/StripeWebhook.cs');
ok('the API: adding one on Stripe\'s page or sheet, kept once, removed off Stripe first', /case "add":/.test(cardsApi) && /case "added":/.test(cardsApi)
  && /case "remove":/.test(cardsApi) && /DetachCardAsync/.test(cardsApi) && /saved_card_add/.test(cardsApi));
ok('the API: saved, more than 5 refused before Stripe is asked', /SavedCards\.Limits\.Max/.test(cardsApi));
ok('the API: a top-up with a saved card asks the database first, then Stripe with an idempotency key', /saved_card_pay/.test(balanceApi) && /topup-card-/.test(balanceApi)
  && /\["saved_card"\] = "1"/.test(balanceApi));
ok('the API: a listing fee with a saved card, and the bank\'s check confirmed with Stripe', /SavedCardAsync/.test(fees) && /ConfirmIntentAsync/.test(fees) && /listing-fee-card-/.test(fees));
ok('the API: Stripe\'s messages keep cards, the card updater and cards gone', /"setup_intent\.succeeded"/.test(hook) && /"payment_method\.automatically_updated"/.test(hook)
  && /"payment_method\.detached"/.test(hook) && /card\["fingerprint"\]/.test(hook));
ok('the API: the expiry reminder is the clock\'s', /saved_cards_expiring/.test(read('api/src/Tyrebiter.Api/Services/Clock.cs')));
const me = read('api/src/Tyrebiter.Api/Endpoints/MemberEndpoints.cs');
ok('the API: Apple Pay only by a merchant id, Google Pay only production or test', /\["applePay"\]/.test(me) && /\["googlePay"\]/.test(me) && /"production" or "test"/.test(me));

// the new website: the page, the top-up's choice and the plan picker's, the bank's check back from Stripe
const page = read('web/src/app/pages/member/cards.ts');
ok('the website: Saved cards at /account/cards, in My Tyrebiter\'s menu', /path: 'account\/cards'/.test(read('web/src/app/app.routes.ts'))
  && /routerLink="\/account\/cards"/.test(read('web/src/app/shared/account-nav.ts')) && /SAVED_CARDS_PAGE/.test(page));
ok('the website: removing one is asked on the page, never a pop-up', /card-ask-/.test(page) && !/confirm\(|alert\(/.test(page));
ok('the website: back from Stripe\'s page, kept', /op: 'added', sessionId/.test(page));
ok('the website: the top-up and plan picker offer cards in date', /payableCards/.test(read('web/src/app/shared/top-up.ts')) && /payableCards/.test(read('web/src/app/shared/plan-picker.ts')));
ok('the website: the bank\'s check comes back to the balance and My listings', /payment_intent/.test(read('web/src/app/pages/member/balance.ts'))
  && /payment_intent/.test(read('web/src/app/pages/sell/my-listings.ts')));

// the apps: the phone checks it's them first, the bank's check is Stripe's, the wallets beside a new card
const ios = read('ios/Tyrebiter/Sources/BalanceView.swift');
ok('the iPhone app: Face ID, Touch ID or the passcode before a saved card pays', /\.deviceOwnerAuthentication/.test(ios) && /PhoneCheck\.ask/.test(ios));
ok('the iPhone app: the bank\'s check in Stripe\'s screen, then confirmed', /STPPaymentHandler\.shared\(\)/.test(ios) && /confirmCardTopUp/.test(ios));
ok('the iPhone app: Apple Pay beside a new card, and Face ID\'s reason', /config\.applePay = \.init\(merchantId: merchant, merchantCountryCode: "AU"\)/.test(ios)
  && /NSFaceIDUsageDescription/.test(read('ios/project.yml')) && /com\.apple\.developer\.in-app-payments/.test(read('ios/project.yml')));
const android = read('android/app/src/main/java/au/com/tyrebiter/app/StripeCards.kt');
ok('the Android app: its fingerprint, face or lock before a saved card pays', /BiometricPrompt/.test(android) && /DEVICE_CREDENTIAL/.test(android)
  && /class MainActivity : FragmentActivity\(\)/.test(read('android/app/src/main/java/au/com/tyrebiter/app/MainActivity.kt')));
ok('the Android app: the bank\'s check in Stripe\'s screen, Google Pay beside a new card', /handleNextActionForPaymentIntent/.test(android) && /GooglePayConfiguration/.test(android)
  && /com\.google\.android\.gms\.wallet\.api\.enabled/.test(read('android/app/src/main/AndroidManifest.xml')));
ok('both apps open Saved cards from a link', /"\/account\/cards"/.test(read('src/lib/appLinks.ts')) && /case \["account", "cards"\]: return \.savedCards/.test(read('ios/TyrebiterKit/Sources/TyrebiterKit/Route.swift'))
  && /parts == listOf\("account", "cards"\) -> SavedCards/.test(read('android/app/src/main/java/au/com/tyrebiter/app/ui/Routes.kt')));

// the legal copy says so, as the reference site's help does
const legal = read('src/content/marketplace.ts');
ok('the terms: saved cards in section 3, only when they choose to pay with it, never another member', /<b>Saved cards\.<\/b> You can save up to 5 credit or debit cards in your own name/.test(legal)
  && /We charge a saved card only when you choose to pay with it, for the amount you see first, or each Thursday while Autobiller is on with it \(below\), and never to pay another member/.test(legal));
ok('Help: saving a card, Apple Pay and Google Pay, and the phone\'s check', /"Can I save a card\?"/.test(legal) && /"Can I pay with Apple Pay or Google Pay\?"/.test(legal)
  && /"Why does the app ask for Face ID or my fingerprint\?"/.test(legal) && /nothing about your face or fingerprint is sent to us/.test(legal));
ok('Privacy: what we keep of a saved card, never its number, and for how long', /If you save a card \(Saved cards\)/.test(legal)
  && /A saved card is kept until you remove it/.test(legal) && /the cards used to pay us or saved to pay with/.test(legal));
ok('the register says why', /## 80\. Saved cards, Apple Pay and Google Pay/.test(read('docs/legal-basis.md')));

console.log(`cards: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
void exists;
