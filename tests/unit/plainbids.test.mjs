// Plain bids beside auto-bids (migration 154; register section 103): all of a plain bid goes in, up to a limit; an auto-bid
// is the most a member would pay, and we bid for them only as far as it takes. The rules are the database's: these hold the
// website's copy (src/lib/bidding.ts, which both apps are held to by app.json's cases) to it, the refusals' words and all.
import fs from 'fs';
import { BID_LIMIT, bidIncrement, bidLimit, money } from '../../src/lib/format.ts';
import { BIDDING, bidAuto, bidBig, bidButton, bidCheck, bidDone, bidEither, bidFront, bidHint, bidLeast, bidMost, bidNext, bidProblem, bidStart, bidTag, bidYours } from '../../src/lib/bidding.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { marketplaceSettings } from '../../src/lib/marketplace.ts';
import { legalDoc } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const file = (n) => files.find((f) => f.includes(`${String(n).padStart(6, '0')}_`));
const sql = read(MIG + file(154));
const fnText = (t, name) => {
  const start = t.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = t.indexOf('$$;', t.indexOf('$$', t.indexOf('as $$', start)) + 2);
  return t.slice(start, end + 3);
};
const before = (name) => { let t = null; for (const f of files) { if (f >= file(154)) break; const x = fnText(read(MIG + f), name); if (x) t = x; } return t; };

// ---- the limit
ok('the limit: ten times the price, or $1,000, as the database has it', BID_LIMIT.times === 10 && BID_LIMIT.least === 1000
  && sql.includes(`create or replace function public.bid_limit(p_price numeric) returns numeric language sql immutable as $$ select greatest(${BID_LIMIT.times} * coalesce(p_price, 0), ${BID_LIMIT.least}) $$;`));
ok('the limit: at $500, $5,000, so never $50,000', bidLimit(500) === 5000 && bidLimit(0) === 1000 && bidLimit(99) === 1000 && bidLimit(100) === 1000 && bidLimit(24950) === 249500);
{
  // one zero too many on any bid that could go in is over the limit from $100 up; below that, never more than $1,000
  let bad = 0;
  for (let price = 100; price <= 60_000; price += price < 1000 ? 1 : 37) if ((price + bidIncrement(price)) * 10 <= bidLimit(price)) bad++;
  ok('the limit: one zero too many never goes in', bad === 0, bad);
}

// ---- the functions migration 154 replaces: the ones before with only these changes
const lines = (t) => t.split('\n');
const minus = (a, b) => lines(a).filter((x) => !lines(b).includes(x)).map((x) => x.trim());
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
{
  const was = before('place_bid_for'), now = fnText(sql, 'place_bid_for');
  const out = minus(was, now);
  ok('copies: place_bid_for() loses only the lines the two kinds of bid replace', same(out, [
    "create or replace function public.place_bid_for(p_user uuid, p_lot bigint, p_max numeric, p_source text default 'online')",
    "if p_max <= pr.leader_max then raise exception 'max_not_higher'; end if;",
    'v_new := bid_lands(l.current_bid, p_max, pr.reserve_price);',
    "return jsonb_build_object('status','leading','current_bid', l.current_bid, 'max', p_max,",
    'v_new := bid_lands(v_min, p_max, pr.reserve_price);',
    'v_new := bid_lands(least(p_max, pr.leader_max + bid_increment(pr.leader_max)), p_max, pr.reserve_price);',
    // (the one after a new leader's bid; a tender's, indented, stays)
    'insert into max_bids (lot_id, bidder_id, max_amount) values (p_lot, p_user, p_max)',
    'on conflict (lot_id, bidder_id) do update set max_amount = excluded.max_amount, updated_at = clock_timestamp();',
    "return jsonb_build_object('status', v_status, 'current_bid', v_new, 'max', p_max,",
  ]), out);
  // a plain bid's amount is all of it, in each of the three places a bid lands; the leader's answer is still their auto-bid's
  const lands = now.match(/v_new := case when p_auto then bid_lands\([^;]*\) else p_max end;/g) || [];
  ok('copies: a plain bid lands in full wherever a bid lands', lands.length === 3 && (now.match(/bid_lands\(/g) || []).length === 4
    && was.includes('v_new := bid_lands(least(pr.leader_max, p_max + bid_increment(p_max)), pr.leader_max, pr.reserve_price);') && now.includes('v_new := bid_lands(least(pr.leader_max, p_max + bid_increment(p_max)), pr.leader_max, pr.reserve_price);'), lands);
  ok('the agent model: auto-bids only, going up only', now.includes('p_auto := coalesce(p_auto, true) or not platform_mode();') && now.includes("elsif p_max <= pr.leader_max then raise exception 'max_not_higher'; end if;"));
}
const COPIES = {
  place_bid: [['p_max numeric, p_auto boolean default true)', 'p_max numeric)'], ["p_max, 'online', p_auto);", "p_max, 'online');"]],
  queue_outbid: [["'. Bid again to get back in front.'", "'. Raise your maximum to get back in front.'"]],
  remove_bids_core: [['v_top_max numeric; v_top_plain numeric;', 'v_top_max numeric;'], ['select bidder_id, max_amount, plain_amount, first_set_at into v_top, v_top_max, v_top_plain, v_top_at', 'select bidder_id, max_amount, first_set_at into v_top, v_top_max, v_top_at'],
    ['    -- what they bid in full stands, whoever else has gone\n    v_new := greatest(v_new, coalesce(v_top_plain, 0));\n', '']],
  my_lot_state: [["    -- whether that's an auto-bid with more to go than the bid they placed in full themselves (migration 154)\n    'my_auto', (select max_amount > coalesce(plain_amount, 0) from max_bids where lot_id = p_lot and bidder_id = auth.uid()),\n", '']],
};
for (const [name, edits] of Object.entries(COPIES)) {
  let t = fnText(sql, name);
  for (const [a, b] of edits) { if (!t.includes(a)) ok(`copies: ${name} has what's new`, false, a); t = t.replace(a, () => b); }
  const was = before(name);
  ok(`copies: ${name}() is the one it replaces with only these changes`, t === was, t === was ? '' : [...t].findIndex((ch, i) => ch !== was?.[i]));
}
ok('one way to bid: the old ones dropped, so a caller that doesn\'t say sets an auto-bid', sql.includes('drop function if exists public.place_bid_for(uuid, bigint, numeric, text);') && sql.includes('drop function if exists public.place_bid(bigint, numeric);'));

// ---- the refusals: the database's word for word
{
  const said = [...fnText(sql, 'place_bid_for').matchAll(/raise exception 'bid_rule:((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
  const own = ['high', 'buyNowOnly', 'buyNow', 'front', 'same', 'under'].map((k) => BIDDING.problems[k].replace(/\{\w+\}/g, '$%').replace(/\.$/, ''));
  const lower = (t) => (t.startsWith('Buy Now') ? t : t[0].toLowerCase() + t.slice(1));
  ok('refusals: the same words, in the same order', same(said, own.map(lower)), [said, own]);
  for (const [k, code, values] of [['high', 'bid_rule:the most you can bid right now is $5,000. To go higher, set an auto-bid', { most: '$5,000' }], ['front', "bid_rule:you're already in front. To stay there, set an auto-bid", {}]])
    ok(`refusals: ${k}, as a member reads it`, errorWords(code).text === BIDDING.problems[k].replace(/\{(\w+)\}/g, (_, x) => values[x]), errorWords(code).text);
  ok('refusals: too low, as the engine always said it', errorWords('too_low:505').text === BIDDING.problems.low.replace('{next}', '$505'));
}

// ---- what a bid box does, side by side with the engine's rules
const S = (o = {}) => ({ bid: 500, bids: 4, start: 100, reserve: false, buyNow: null, leading: false, max: null, auto: false, ...o });
ok('box: a plain bid until the switch is turned on, or for one who has an auto-bid already', bidAuto(S(), null) === false && bidAuto(S(), true) === true && bidAuto(S({ max: 450, auto: true }), null) === true && bidAuto(S({ max: 450, auto: true }), false) === false && bidAuto(S({ max: 450 }), null) === false);
ok('box: in front there\'s only an auto-bid, but to meet a reserve', !bidEither(S({ leading: true, max: 500 })) && bidAuto(S({ leading: true, max: 500 }), false) === true && bidEither(S({ leading: true, max: 500, reserve: true })) && bidAuto(S({ leading: true, max: 500, reserve: true }), false) === false);
ok('box: starts at the next bid, or at the auto-bid they have to change', bidStart(S(), false) === 505 && bidStart(S(), true) === 505 && bidStart(S({ leading: true, max: 1000, auto: true }), true) === 1000 && bidStart(S({ leading: true, max: 500, auto: true }), true) === 505
  && bidLeast(S({ leading: true, max: 1000, auto: true }), true) === 500 && bidLeast(S(), true) === 505);
ok('box: before anyone bids, the limit goes by the starting price', bidNext(S({ bid: 0, bids: 0, start: 24000 })) === 24000 && bidMost(S({ bid: 0, bids: 0, start: 24000 })) === 240000 && bidMost(S({ bid: 0, bids: 0, start: 1 })) === 1000);
{
  const P = BIDDING.problems, why = (s, n, auto) => bidProblem(s, n, auto);
  ok('box: a plain bid\'s refusals', why(S(), 504, false) === 'Enter $505 or more.' && why(S(), 505, false) === null && why(S(), 5000, false) === null && why(S(), 5001, false) === P.high.replace('{most}', '$5,000')
    && why(S({ buyNow: 1500, reserve: true }), 1500, false) === P.buyNow.replace('{price}', '$1,500') && why(S({ buyNow: 1500, reserve: true }), 1499, false) === null && why(S({ leading: true, max: 500 }), 700, false) === P.front
    && why(S({ leading: true, max: 500, reserve: true }), 700, false) === null && why(S(), NaN, false) === 'Enter $505 or more.');
  // Buy Now's price a step away: whatever they type, they can have it now for that (and an auto-bid still goes as far as it takes)
  const near = S({ bid: 995, bids: 9, reserve: true, buyNow: 1000 });
  ok('box: Buy Now a step away', [996, 1000, 4000].every((n) => why(near, n, false) === 'Buy Now is $1,000, so buy it now for that.') && why(near, 1000, true) === null && bidHint(near, false) === 'Buy Now is $1,000, so buy it now for that.'
    && bidHint(near, true).startsWith('Minimum $1,000. ') && why(S({ bid: 990, bids: 9, reserve: true, buyNow: 1000 }), 995, false) === null);
  ok('box: an auto-bid\'s', why(S(), 504, true) === 'Enter $505 or more.' && why(S({ buyNow: 1500, reserve: true }), 90000, true) === null && why(S({ leading: true, max: 1000, auto: true }), 1000, true) === P.same.replace('{max}', '$1,000')
    && why(S({ leading: true, max: 1000, auto: true }), 499, true) === P.under.replace('{bid}', '$500') && why(S({ leading: true, max: 1000, auto: true }), 500, true) === null && why(S({ leading: true, max: 1000, auto: true }), 700, true) === null);
}
ok('box: what it says over and under the amount', bidFront(S()) === null && bidFront(S({ leading: true, max: 1000, auto: true })) === "You're in front, and we'll bid for you up to $1,000." && bidFront(S({ leading: true, max: 500 })) === BIDDING.front
  && bidHint(S(), false) === 'Minimum $505. All of your bid goes in. The most you can bid right now is $5,000. A bid in the last 2 minutes adds 2 minutes.'
  && bidHint(S({ reserve: true, buyNow: 1500 }), false) === 'Minimum $505. All of your bid goes in. Buy Now is $1,500, so bid less than that. A bid in the last 2 minutes adds 2 minutes.'
  && bidHint(S({ reserve: true, buyNow: 9000 }), false).includes('The most you can bid right now is $5,000.') && bidHint(S({ reserve: true }), true).includes('a max up to the reserve goes in as your bid in full'));
ok('box: the button', bidButton(S(), false) === 'Place bid' && bidButton(S(), true) === 'Set auto-bid' && bidButton(S({ leading: true, max: 1000, auto: true }), true) === 'Change auto-bid' && bidButton(S({ leading: true, max: 500, auto: true }), true) === 'Set auto-bid');
ok('box: their own bid', bidYours(505, false) === 'your bid $505' && bidYours(1000, true) === 'your auto-bid $1,000' && bidTag(S()) === null && bidTag(S({ max: 450 })) === 'Outbid · your bid $450' && bidTag(S({ leading: true, max: 1000, auto: true })) === 'Winning · your auto-bid $1,000');
ok('confirm: a second tick far above the next bid, sooner for a plain one', bidBig(505, 1011, false) && !bidBig(505, 1010, false) && !bidBig(505, 1011, true) && bidBig(505, 2605, true) && !bidBig(10, 40, false) && bidBig(10, 70, false) && bidBig(61200, 61200, true));
{
  const c = bidCheck(S(), 'Test Cub', 700, false), big = bidCheck(S({ bid: 61200, bids: 40 }), 'Test Cub', 61300, false), r = bidCheck(S({ reserve: true }), 'Test Cub', 700, false);
  ok('confirm: a plain bid above the next one, what it needn\'t have been', c.spare === "The next bid is $505, so that's $195 more than you need to bid. An auto-bid only goes as far as it takes." && c.sure === null && c.pay === 'If you win, you pay the seller' && c.go === 'Place bid of $700');
  ok('confirm: a big bid says so, never that it\'s far above the next when it isn\'t', big.sure === "That's a big bid. Tick to confirm $61,300 is right.");
  ok('confirm: with a reserve to meet, nothing about an auto-bid saving anything', r.spare === null);
}
ok('after: in front in full, or up to a maximum, or all in; the reserve and the close', bidDone({ status: 'leading', current_bid: 700, max: 700, auto: false, reserve_met: true }).text === "You're the highest bidder at $700."
  && bidDone({ status: 'leading', current_bid: 700, max: 700, auto: false, reserve_met: false, extended: true }).text === "You're the highest bidder at $700. The reserve isn't met yet. The auction has been extended by 2 minutes."
  && bidDone({ status: 'leading', current_bid: 505, max: 900, auto: true, reserve_met: true }).text === "You're the highest bidder at $505. We'll bid for you up to $900." && bidDone({ status: 'leading', current_bid: 900, max: 900, auto: true, reserve_met: true }).text === "You're the highest bidder at $900, your full maximum.");
ok('after: outbid, and what to do next', bidDone({ status: 'outbid', current_bid: 705, max: 700, auto: false }).text === "Another bidder's auto-bid is higher, so they're in front at $705. Bid again, or set an auto-bid."
  && bidDone({ status: 'outbid', current_bid: 700, max: 700, auto: true }).text === "Another bidder set an auto-bid for the same amount before you, so they're in front at $700. Try a higher maximum." && !bidDone({ status: 'outbid', current_bid: 700, max: 700, auto: true }).ok);
ok('words: never "vehicle", as it can be anything', !/vehicle/i.test(JSON.stringify(BIDDING)));

// ---- the pages and the APIs
for (const [p, need] of [
  ['api/src/Tyrebiter.Api/Endpoints/TradeEndpoints.cs', ['select bid_live($1, $2, $3::numeric, $4)::text', '!b.IsFalse("auto")']],
  ['src/app/api/bid/route.ts', ['p_auto: auto !== false']],
  ['api/src/Tyrebiter.Api/Endpoints/BuyingEndpoints.cs', ["'my_auto', b.auto", 'max_amount > coalesce(plain_amount, 0) as auto']],
  ['web/src/app/shared/bid-panel.ts', ['{ lotId: this.lot().id, max, auto }', 'this.draft.review()', 'tb-bid-amount']],
  ['web/src/app/pages/member/watchlist.ts', ['{ lotId: i.id, max, auto }', 'this.draft.review()', 'tb-bid-amount']],
]) { const t = read(p); ok(`pages: ${p} says which kind of bid it is`, need.every((x) => t.includes(x)), need.filter((x) => !t.includes(x))); }

// ---- the legal copy: the limit as it is, and both kinds of bid
const settings = marketplaceSettings({ selling: { model: 'platform' } });
const filled = (doc) => JSON.stringify(legalDoc(doc, settings, { legalName: 'Tyrebiter Pty Ltd', abn: '', phone: '', email: '', siteUrl: 'https://tyrebiter.com.au' }));
const BT = filled('terms'), H = filled('help'), LIMIT = `${BID_LIMIT.times} times the price at the time, or ${money(BID_LIMIT.least)} while the price is under ${money(BID_LIMIT.least / BID_LIMIT.times)}`;
ok('terms: a bid in full with its limit, an auto-bid without one', BT.includes('A bid goes in at the full amount you enter.') && BT.includes(`a bid can be no more than ${LIMIT}`) && BT.includes('an auto-bid has no limit, as it only goes as far as it takes')
  && BT.includes('A bid can’t reach a Buy Now price that can still be used') && BT.includes('lower it to what you’ve already bid'));
ok('Help: the two kinds of bid, and the limit', H.includes("What's the difference between a bid and an auto-bid?") && H.includes('Is there a limit on how much I can bid?') && H.includes(`up to ${LIMIT}`) && H.includes(`So at $500, the most you can bid is ${money(bidLimit(500))}`));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
