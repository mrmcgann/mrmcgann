// Fixed Price Offers (migration 131; src/lib/fixedOffers.ts), the reference site's way: the limits held to the database's, the
// words (sentences with blanks the apps fill the same way), the member's and the seller's lines, when one ends on the
// listing's own clock, its alert kind (with an unsubscribe), the relist line, the API's routes, the website's parts, both
// apps' calls and screens, and the legal copy saying so.
import fs from 'fs';
import * as F from '../../src/lib/fixedOffers.ts';
import { ALERT_KINDS, MARKET_ALERT_ROWS } from '../../src/lib/alerts.ts';
import { OPTIONAL } from '../../src/lib/outboxWords.ts';
import { MARKET_RELIST_LINE } from '../../src/lib/marketplace.ts';
import { closesLine, onClock } from '../../src/lib/listingPlans.ts';
import { MARKET_HELP, MARKET_PRIVACY, MARKET_SELLER_TERMS, MARKET_TERMS, MARKET_TERMS_VERSION } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m131 = read('supabase/migrations/20261231000131_fixed_price_offers.sql');

// the limits: within 45 days, 1, 3 or 7 days, up to 1,000, whole dollars to $10,000,000
ok('the limits are the database\'s', m131.includes(`'{"within_days": ${F.FIXED_OFFER_LIMITS.withinDays}, "days": [${F.FIXED_OFFER_LIMITS.days.join(', ')}], "quantity_max": ${F.FIXED_OFFER_LIMITS.quantityMax}, "price_max": ${F.FIXED_OFFER_LIMITS.priceMax}}'`));
ok('the reference site\'s: within 45 days, 1, 3 or 7 days, a Buy Now listing\'s up to 1,000', F.FIXED_OFFER_LIMITS.withinDays === 45 && F.FIXED_OFFER_LIMITS.days.join() === '1,3,7'
  && F.FIXED_OFFER_LIMITS.quantityMax === 1000);
ok('the database refuses the same days and prices', /p_days = any \(array\[1, 3, 7\]\)/.test(m131) && /p_price < 1 or p_price > 10000000 or p_price <> round\(p_price\)/.test(m131)
  && /check \(days in \(1, 3, 7\)\)/.test(m131) && /check \(quantity between 1 and 1000\)/.test(m131));
for (const [p, want] of [['180', null], ['$1,250', null], [180, null], ['0', 'x'], ['179.50', 'x'], ['', 'x'], ['abc', 'x'], ['10000001', 'x'], ['10000000', null]]) {
  ok(`a price: ${JSON.stringify(p)}`, (F.fixedPriceProblem(p) === null) === (want === null), F.fixedPriceProblem(p));
}

// one a listing; server only; once sent, the listing stays as it was
ok('one a listing', /lot_id bigint not null unique references public\.lots\(id\)/.test(m131));
ok('the tables are the server\'s alone', /revoke all on public\.fixed_offers, public\.fixed_offer_members, public\.fixed_offer_asks from public, anon, authenticated/.test(m131)
  && !/create policy/i.test(m131));
ok('never listed again while one is open, nor its questions answered', /before insert or update of relisted_from on public\.lots/.test(m131)
  && /before update of answer on public\.lot_questions/.test(m131) && /fixed_offer_open:its Fixed Price Offer is still open/.test(m131));
ok('its bidders by the names bid history shows them by; never the seller, their team, a suspended or deleted account', /bidder_mask\(e\.u, p_lot\)/.test(m131)
  && /not pr\.suspended and pr\.deleted_at is null and e\.u is distinct from l\.seller_id/.test(m131) && /t\.status = 'active'/.test(m131));
ok('accepting is a purchase, as Buy Now is', /perform bid_gate\(v_user\);\s+perform bid_guard\(p_lot, v_user\);/.test(m131) && /delivery_choose\(v_user, l, p_delivery, v_q, p_ship_to\)/.test(m131)
  && /create_invoice\(p_lot, v_user, v_total, 'fixed_offer', v_q\)/.test(m131) && /sold_via in \('auction', 'buy_now', 'offer', 'referral', 'after_auction', 'fixed_offer'\)/.test(m131));
ok('the seller\'s told who bought it, as a sale\'s email does', /sale_contact_meta\(v_user, 'buyer'\)/.test(m131) && /'Sold by Fixed Price Offer: '/.test(m131));
ok('asking: the seller hears once a day for a listing, never who', /'fixed-ask:' \|\| p_lot \|\| ':' \|\| to_char\(now\(\) at time zone 'Australia\/Brisbane', 'YYYYMMDD'\)/.test(m131));

// when it ends: the listing's own clock, as its close is said (the database's words for the email)
ok('when it ends is said as a close is', closesLine('2026-12-18T09:00:00Z', 'QLD') === `Closes: ${onClock('2026-12-18T09:00:00Z', 'QLD')}`
  && onClock('2026-12-18T09:00:00Z', 'QLD') === 'Fri 18th Dec, 7:00pm Brisbane time' && F.fixedOfferWhen('2027-01-22T03:05:00Z', 'ACT') === 'Fri 22nd Jan, 2:05pm Canberra time');
ok('the database says it the same way', /to_char\(p_at at time zone state_tz\(p_state\), 'Dy FMDDth Mon, FMHH12:MIam'\) \|\| ' ' \|\| state_zone_name\(p_state\) \|\| ' time'/.test(m131));

// the words: blanks filled once, in one pass
ok('a blank is filled once, and one with nothing to fill stays', F.fillOffer('{seller} at {price} {x}', { seller: 'A {price}', price: '$5' }) === 'A {price} at $5 {x}');
const o = { price: 180, left: 1, quantity: 1, buy_only: false, ends_at: '2026-12-28T05:42:00Z', status: 'open', mine: 'sent', state: 'QLD', seller: 'Fern131' };
let L = F.fixedOfferLines(o);
ok('the member\'s offer: who, how much, until when, first in', L.line === 'Fern131 is offering it to you for $180.' && L.until === 'Until Mon 28th Dec, 3:42pm Brisbane time.'
  && L.note === 'Whoever accepts it first buys it, as Buy Now does. You pay the seller directly, with no buyer fees.' && L.open && L.done === null, L);
L = F.fixedOfferLines({ ...o, buy_only: true, left: 3, quantity: 3, price: 35, seller: null });
ok('a Buy Now listing\'s: each, how many, each chooses', L.line === 'The seller is offering them to you for $35 each, with 3 to sell.' && L.note.startsWith(F.FIXED_OFFER_BUY.several), L);
for (const [x, want] of [[{ mine: 'accepted', status: 'sold' }, F.FIXED_OFFER_BUY.accepted], [{ status: 'sold' }, F.FIXED_OFFER_BUY.sold], [{ status: 'withdrawn' }, F.FIXED_OFFER_BUY.withdrawn],
  [{ status: 'ended' }, F.FIXED_OFFER_BUY.ended], [{ mine: 'declined' }, F.FIXED_OFFER_BUY.declined], [{ mine: 'declined', status: 'sold' }, F.FIXED_OFFER_BUY.sold]]) {
  const l = F.fixedOfferLines({ ...o, ...x });
  ok(`where it's up to: ${JSON.stringify(x)}`, l.done === want && !l.open, l);
}
ok('the watchlist\'s line, only while it\'s open to them', F.fixedOfferWatchLine(o) === 'Fixed Price Offer for you: $180, until Mon 28th Dec, 3:42pm Brisbane time'
  && F.fixedOfferWatchLine({ ...o, mine: 'declined' }) === null && F.fixedOfferWatchLine({ ...o, status: 'ended' }) === null && F.fixedOfferWatchLine(null) === null);
const doc = { id: 1, price: 180, quantity: 1, sold: 0, days: 3, sent_to: 2, sent_at: '2026-12-25T05:42:00Z', ends_at: '2026-12-28T05:42:00Z', status: 'open', accepted: 0, declined: 0 };
ok('the seller\'s: sent to how many, at what, until when; how it\'s going', JSON.stringify(F.fixedOfferSentLines(doc, 'QLD', false))
  === JSON.stringify({ sent: 'Sent to 2 members: $180, until Mon 28th Dec, 3:42pm Brisbane time.', progress: 'Nobody has answered yet.' }));
ok('one member, and answers', F.fixedOfferSentLines({ ...doc, sent_to: 1, accepted: 1, declined: 2 }, 'QLD', false).sent.startsWith('Sent to 1 member:')
  && F.fixedOfferSentLines({ ...doc, accepted: 1, declined: 2 }, 'QLD', false).progress === '1 accepted, 2 said no thanks.');
ok('a Buy Now listing\'s: each, how many, how many sold', F.fixedOfferSentLines({ ...doc, price: 35, quantity: 3, sold: 2, accepted: 1 }, 'WA', true).progress === '2 of 3 sold. 1 accepted.'
  && F.fixedOfferSentLines({ ...doc, price: 35, quantity: 3 }, 'WA', true).sent === 'Sent to 2 members: $35 each for 3, until Mon 28th Dec, 1:42pm Perth time.');
ok('sold, withdrawn, ended', F.fixedOfferSentLines({ ...doc, status: 'sold', sold: 1, accepted: 1 }, 'QLD', false).progress === F.FIXED_OFFER_SEND.soldOne
  && F.fixedOfferSentLines({ ...doc, status: 'withdrawn' }, 'QLD', false).progress === `${F.FIXED_OFFER_SEND.withdrawn} Nobody has answered yet.`
  && F.fixedOfferSentLines({ ...doc, status: 'ended', declined: 1 }, 'QLD', false).progress === `${F.FIXED_OFFER_SEND.ended} 1 said no thanks.`);
const words = JSON.stringify([F.FIXED_OFFER_BUY, F.FIXED_OFFER_SEND]);
ok('never "vehicle", "Sign in" or "Join free"', !/\bvehicles?\b|Sign in|Join free/.test(words));

// its own alert, by email and push, with an unsubscribe; the "didn't sell" notice tells the seller they can send one
ok('an alert kind of its own, in the settings', ALERT_KINDS.includes('fixed_offer') && MARKET_ALERT_ROWS.some(([k, w]) => k === 'fixed_offer' && /Fixed Price Offers/.test(w)));
ok('an unsubscribe in every email, on both websites and the API', OPTIONAL.has('fixed_offer') && read('src/app/api/unsubscribe/route.ts').includes('"fixed_offer"')
  && read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs').includes('"fixed_offer"'));
ok('its email opens the listing', read('src/lib/outboxWords.ts').includes('r.kind === "fixed_offer" ? "See the listing"') && read('api/src/Tyrebiter.Api/Words/OutboxWords.cs').includes('or "fixed_offer" ? "See the listing"'));
ok('sent as its own kind, its alerts going no later than it ends', /queue_notice_many\(v_users, 'fixed_offer', v_words->>'title', v_words->>'body', '\/lot\/' \|\| p_lot, 'fixed-offer:' \|\| v_id, v_ends\)/.test(m131));
ok('the "didn\'t sell" line, word for word', m131.includes(`when platform_mode() then '${MARKET_RELIST_LINE}'`) && /Fixed Price Offer within 45 days/.test(MARKET_RELIST_LINE));
ok('a business\'s is sent for it by its legal name and ABN; a private seller\'s by member name', /store_sender_line\(l\.seller_id, coalesce\(mn\.name, 'the seller'\)\)/.test(m131)
  && /'Sent by Tyrebiter for the seller, ' \|\| coalesce\(mn\.name, 'a private seller'\)/.test(m131));

// the API: the seller's and the member's routes, the member's side, My listings, the watchlist, the buyer's notice, the clock
const api = read('api/src/Tyrebiter.Api/Endpoints/FixedOfferEndpoints.cs');
ok('the API\'s routes', api.includes('"/api/seller/fixed-offer"') && api.includes('"/api/fixed-offer"') && api.includes('fixed_offer_send($1, $2, $3, $4, $5, $6, $7)')
  && api.includes('fixed_offer_answer($1, true, $2, $3, $4)') && api.includes('fixed_offer_ask($1)') && api.includes('fixed_offer_withdraw($1)'));
ok('the member\'s side, My listings and the watchlist carry it', read('api/src/Tyrebiter.Api/Endpoints/MemberEndpoints.cs').includes("'fixed_offer', fixed_offer_mine($1), 'fixed_ask', fixed_offer_ask_state($1)")
  && read('api/src/Tyrebiter.Api/Endpoints/SellingEndpoints.cs').includes("'fixed_offer', fixed_offer_brief(l)")
  && read('api/src/Tyrebiter.Api/Endpoints/BuyingEndpoints.cs').includes("then fixed_offer_mine(l.id) end"));
ok('the buyer\'s told they\'ve bought it, not won it', read('api/src/Tyrebiter.Api/Services/Sales.cs').includes('(string?)inv["sold_via"] is "fixed_offer" or "offer"'));
ok('the clock ends them and tidies', read('api/src/Tyrebiter.Api/Services/Clock.cs').includes('CountAsync("fixed_offers_sweep")') && read('api/src/Tyrebiter.Api/Services/Clock.cs').includes('CallAsync("fixed_offers_prune")'));
ok('the API\'s refusals pass through in the database\'s words', read('src/lib/errorWords.ts').includes('"fixed_offer", "fixed_offer_open",'));

// the website: the member's box on the listing, the seller's panel on My listings, the watchlist's line
ok('the listing page shows the member\'s offer, or asking for one', read('web/src/app/pages/lot.ts').includes('<tb-fixed-offer-box [lot]="lot" [me]="me()"'));
ok('My listings sends one', read('web/src/app/pages/sell/my-listings.ts').includes('<tb-fixed-offer-send [lotId]="l.id" [brief]="fo"'));
ok('the watchlist says so', read('web/src/app/pages/member/watchlist.ts').includes('fixedOfferWatchLine(i.fixed_offer)'));
ok('decisions asked on the page, never a pop-up', !/confirm\(/.test(read('web/src/app/shared/fixed-offer-box.ts') + read('web/src/app/shared/fixed-offer-send.ts')));

// both apps: their words from shared.json, their calls and their screens
for (const [app, shared] of [['iPhone', 'ios/Tyrebiter/Resources/shared.json'], ['Android', 'android/app/src/main/assets/shared.json']]) {
  const j = JSON.parse(read(shared));
  ok(`${app}: the words`, j.words.buy.fixedOffer.line === F.FIXED_OFFER_BUY.line && j.words.mine.fixedOffer.sentMany === F.FIXED_OFFER_SEND.sentMany
    && j.words.buy.fixedOffer.limits.withinDays === 45);
}
const kit = read('ios/TyrebiterKit/Sources/TyrebiterKit/FixedOffers.swift');
const kt = read('android/app/src/main/java/au/com/tyrebiter/app/data/FixedOffers.kt');
ok('both kits\' calls', ['/api/fixed-offer', '/api/seller/fixed-offer'].every((p) => kit.includes(p) && kt.includes(p)));
ok('both apps\' screens', read('ios/Tyrebiter/Sources/FixedOfferViews.swift').includes('struct FixedOfferBox') && read('ios/Tyrebiter/Sources/FixedOfferViews.swift').includes('struct FixedOfferSendBox')
  && read('android/app/src/main/java/au/com/tyrebiter/app/ui/FixedOffers.kt').includes('fun FixedOfferBox(') && read('android/app/src/main/java/au/com/tyrebiter/app/ui/FixedOffers.kt').includes('fun FixedOfferSendBox('));

// the legal copy says so (version 24 December 2026)
const text = (d) => JSON.stringify(d);
ok('the terms\' version', MARKET_TERMS_VERSION >= '2026-12-24' && /"buyer_version": "2026-12-24", "seller_version": "2026-12-24"/.test(m131));
ok('the buyer terms: a binding purchase, first to accept, asking for one', /<b>A Fixed Price Offer\.<\/b> Within 45 days/.test(text(MARKET_TERMS)) && /Accepting it is a binding purchase at that price, as Buy Now is/.test(text(MARKET_TERMS))
  && /they’re told someone asked, never who/.test(text(MARKET_TERMS)));
ok('the seller terms: one a listing, honour it, withdraw it until it\'s accepted, nothing listed again while it\'s open', /It’s one a listing, and once it’s sent you can’t change it: honour it while it’s open/.test(text(MARKET_SELLER_TERMS))
  && /While it’s open you can’t list it again or answer its questions/.test(text(MARKET_SELLER_TERMS)));
ok('Help: for buyers and sellers, and the alert', /What's a Fixed Price Offer\?/.test(text(MARKET_HELP)) && /How do I send a Fixed Price Offer\?/.test(text(MARKET_HELP))
  && /price drops and Fixed Price Offers/.test(text(MARKET_HELP)));
ok('Privacy: what we keep, who sees what, for how long', /A seller's Fixed Price Offer: who it went to/.test(text(MARKET_PRIVACY)) && /sees its bidders only by the made-up names/.test(text(MARKET_PRIVACY))
  && /Who got a Fixed Price Offer, and how they answered, is kept until 90 days after it closes/.test(text(MARKET_PRIVACY)));
ok('never "no warranty" or "non-refundable"', !/no warranty|non-refundable/i.test(text([MARKET_TERMS, MARKET_SELLER_TERMS, MARKET_HELP])));

console.log(`fixed price offers: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
