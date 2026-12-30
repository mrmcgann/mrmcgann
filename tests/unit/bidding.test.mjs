// Bidding, the last of the reference site's rules (migration 152; register section 101): a bid in the last 2 minutes adds 2 minutes,
// a maximum at or below a reserve that isn't met goes in in full, the same maximum set first stays in front, and an
// auction's Buy Now goes once bidding meets the reserve (or, with none, at the first bid). The numbers and the words are the
// database's, and the functions migration 152 copies are the ones they replace with only these changes.
import fs from 'fs';
import { LATE_BID_MINUTES } from '../../src/lib/format.ts';
import { MARKET_CATEGORIES, marketplaceSettings } from '../../src/lib/marketplace.ts';
import { BID_WORDS, CONFIRM_BID, LATE_BID_LINE, RESERVE_BID, bidHelp, bidLeading, bidOutbid, olderCopy, quickBidHint, quickBidResult, reserveOpen } from '../../src/lib/buyWords.ts';
import { LIST_WORDS, PLAN_WORDS } from '../../src/lib/sellWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_HELP, MARKET_SELLER_TERMS, MARKET_TERMS, legalDoc } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const file = (n) => files.find((f) => f.includes(`${String(n).padStart(6, '0')}_`));
const m152 = read(MIG + file(152));
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf('as $$', start)) + 2);
  return sql.slice(start, end + 3);
};
const before = (name, at) => { let t = null; for (const f of files) { if (f >= at) break; const x = fnText(read(MIG + f), name); if (x) t = x; } return t; };

// ---- the numbers
ok('late bids: 2 minutes, as late_bid_minutes() has them', LATE_BID_MINUTES === 2 && /create or replace function public\.late_bid_minutes\(\) returns int language sql immutable as \$\$ select 2 \$\$;/.test(m152));
const over = marketplaceSettings({ selling: { model: 'platform' }, auction: { extend_minutes: 10, referral_days: 2 } });
ok('late bids: the marketplace\'s settings say 2, whatever the agent model keeps', over.auction.extend_minutes === LATE_BID_MINUTES && over.auction.referral_days === 2 && over.selling.categories === MARKET_CATEGORIES
  && marketplaceSettings({ selling: { model: 'agent' }, auction: { extend_minutes: 10 } }).auction.extend_minutes === 10);
const close = fnText(m152, 'late_bid_close');
ok('late bids: added to the close it had, not counted from the bid', close.includes('when platform_mode() then case when p_ends < now() + make_interval(mins => late_bid_minutes()) then p_ends + make_interval(mins => late_bid_minutes()) else p_ends end'), close);
const lands = fnText(m152, 'bid_lands').replace(/\s+/g, ' ');
ok('maximums: at the reserve when it\'s covered, in full when it isn\'t', lands.includes('when p_reserve is null or p_bid >= p_reserve then p_bid when p_max >= p_reserve then p_reserve when platform_mode() then greatest(p_bid, p_max) else p_bid end'), lands);

// ---- the functions it copies, and what's different in each
const lines = (t) => t.split('\n');
const gone = (a, b) => lines(a).filter((x) => !lines(b).includes(x)).map((x) => x.trim());
const P0 = before('place_bid_for', file(152)), P1 = fnText(m152, 'place_bid_for');
const out = gone(P0, P1), added = gone(P1, P0);
ok('copies: place_bid_for() loses only the lines these rules replace', JSON.stringify(out) === JSON.stringify([
  "v_extend interval := make_interval(mins => setting_num('auction','extend_minutes')::int);",
  'if l.extend_seconds is not null then v_extend := make_interval(secs => l.extend_seconds); end if;',
  'if pr.reserve_price is not null and l.current_bid < pr.reserve_price and p_max >= pr.reserve_price then',
  'update lots set current_bid = pr.reserve_price, bid_count = bid_count + 1, reserve_met = true, updated_at = now()',
  'insert into bids (lot_id, bidder_id, amount, is_auto, source) values (p_lot, p_user, pr.reserve_price, true, p_source);',
  'l.current_bid := pr.reserve_price;',
  "'ends_at', l.ends_at, 'extended', false, 'outbid_user', null);",
  'v_new := v_min;',
  'if pr.reserve_price is not null and p_max >= pr.reserve_price then v_new := greatest(v_new, pr.reserve_price); end if;',
  'v_new := least(p_max, pr.leader_max + bid_increment(pr.leader_max));',
  'if pr.reserve_price is not null and p_max >= pr.reserve_price then v_new := greatest(v_new, pr.reserve_price); end if;',
  'v_new := least(pr.leader_max, p_max + bid_increment(p_max));',
  'if v_new > p_max then',
  'if l.live_state is distinct from \'waiting\' and l.ends_at - now() < v_extend then',
  'l.ends_at := now() + v_extend;',
  'v_extended := true;',
  "'ends_at', l.ends_at, 'extended', v_extended, 'outbid_user', v_outbid,",
  "'previous_leader', v_prev_leader);",
]), out);
ok('copies: and gains only them', added.length === 22 && added.every((x) => /^--|bid_lands\(|v_ends|v_new|reserve_met|select \* into l from lots where id = p_lot;|platform_mode\(\)|live_state is distinct from 'waiting' then|'previous_leader', v_prev_leader, 'live',/.test(x)), added);
ok('copies: with the listing as the bid left it in both answers', (P1.match(/'live', lot_live_payload\(l\)\);/g) || []).length === 1 && (P1.match(/'live', \(select lot_live_payload\(x\) from lots x where x\.id = p_lot\)\);/g) || []).length === 1);
ok('copies: each branch says where the bid lands', (P1.match(/bid_lands\(/g) || []).length === 4 && P1.includes('v_new := bid_lands(v_min, p_max, pr.reserve_price);')
  && P1.includes('v_new := bid_lands(least(p_max, pr.leader_max + bid_increment(pr.leader_max)), p_max, pr.reserve_price);') && P1.includes('v_new := bid_lands(l.current_bid, p_max, pr.reserve_price);')
  && P1.includes('v_new := bid_lands(least(pr.leader_max, p_max + bid_increment(p_max)), pr.leader_max, pr.reserve_price);'));
const COPIES = {
  withdraw_bid: [[/declare v_user uuid := auth\.uid\(\); l lots%rowtype; v_out jsonb; v_sale text; v_weekly boolean;\n/, (x) => `${x}  v_extend interval := make_interval(mins => coalesce(setting_num('auction','extend_minutes'), 10)::int);\n`],
    ['set ends_at = late_bid_close(ends_at), updated_at', 'set ends_at = now() + v_extend, updated_at'], ['ends_at > now() and late_bid_close(ends_at) > ends_at;', 'ends_at > now() and ends_at < now() + v_extend;'],
    ["return v_out || jsonb_build_object('live', (select lot_live_payload(x) from lots x where x.id = p_lot));", 'return v_out;']],
  remove_bids_core: [['    v_new := bid_lands(v_new, v_top_max, pr.reserve_price);\n', '    if pr.reserve_price is not null and v_top_max >= pr.reserve_price then v_new := greatest(v_new, pr.reserve_price); end if;\n']],
  listing_basis: [['(select coalesce(buy_now_price, buy_now_was) from lots where id = p_lot)', '(select buy_now_price from lots where id = p_lot)']],
  lot_live_payload: [["(l public.lots)", '(l lots)'], [", 'rev', l.rev);", ');']],
};
for (const [name, edits] of Object.entries(COPIES)) {
  let t = fnText(m152, name);
  for (const [a, b] of edits) { const had = typeof a === 'string' ? t.includes(a) : a.test(t); if (!had) ok(`copies: ${name} has what's new`, false, String(a)); t = t.replace(a, typeof b === 'function' ? b : () => b); }
  const was = before(name, file(152));
  ok(`copies: ${name}() is the one it replaces with only these rules changed`, t === was, t === was ? '' : [...t].findIndex((ch, i) => ch !== was?.[i]));
}

// ---- which copy of a listing is the newer
// (since migration 177 it goes up only when something a screen shows of it as people bid does: liveprices.test.mjs)
ok('newer copies: a number that only goes up', /alter table public\.lots add column if not exists rev bigint not null default 0;/.test(m152) && fnText(m152, 'lot_rev').includes('new.rev := old.rev + 1;')
  && /create trigger zzz_lot_rev before update on public\.lots for each row execute function public\.lot_rev\(\);/.test(m152));
ok('newer copies: an older one is known by it, never by how many bids there are', olderCopy({ rev: 4 }, { rev: 5 }) && !olderCopy({ rev: 5 }, { rev: 5 }) && !olderCopy({ rev: 6 }, { rev: 5 }) && olderCopy({}, { rev: 1 }) && !olderCopy({ rev: 1 }, {}) && !olderCopy({}, {}));
for (const [p, need, never] of [
  ['api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs', ['live_docs('], ['leader_id, ', 'winner_id, ']],
  ['web/src/app/shared/bid-panel.ts', ['olderCopy(next, was)) return;', 'if (d.live) this.apply(d.live);', 'if (d?.live) this.apply(d.live);'], ['bid_count + 1', '< prev.bid_count']],
  ['web/src/app/shared/buy-box.ts', ['olderCopy(next, this.live())) return;'], ['< prev.quantity_sold']],
  ['web/src/app/pages/member/watchlist.ts', ['if (olderCopy(next, i)) return i;', 'if (d.live) this.apply([d.live]);'], ['bid_count + 1', '< i.bid_count']],
  ['ios/TyrebiterKit/Sources/TyrebiterKit/BuyLines.swift', ['public func older(_ next: LiveState) -> Bool { next.rev < live.rev }', 'if older(next) { return false }'], ['next.bidCount < live.bidCount']],
  // (the iPhone's bid box and the watch's go by the one model)
  ['ios/Shared/BidModel.swift', ['guard next.id == lotId, !box.older(next) else { return }', 'if let live = answer.live { heard(live, nil, now: now) }'], ['bidCount += 1']],
  ['ios/Tyrebiter/Sources/BidPanel.swift', ['model.withdrawn(try await app.api.withdrawBid(lot.id), now: app.now())'], ['bidCount += 1']],
  ['ios/Tyrebiter/Sources/WatchlistsView.swift', ['if let live = answer.live { x.apply(live) }'], ['bidCount += 1']],
  ['android/app/src/main/java/au/com/tyrebiter/app/data/Buying.kt', ['fun older(next: LiveState): Boolean = next.rev < live.rev', 'if (older(next)) this else copy(live = next.copy(bids = null))'], ['next.bidCount < live.bidCount']],
  ['android/app/src/main/java/au/com/tyrebiter/app/ui/BidPanel.kt', ['|| box.older(next)) return false', 'answer.live?.let { heard(it) }', 'model.withdrawn(model.api.withdrawBid(lot.id))'], ['bidCount + 1']],
  ['android/app/src/main/java/au/com/tyrebiter/app/ui/Watchlists.kt', ['answer.live?.let { theirs.now(it) } ?: theirs'], ['bidCount + 1']],
]) { const t = read(p); ok(`newer copies: ${p}`, need.every((x) => t.includes(x)) && never.every((x) => !t.includes(x)), [need.filter((x) => !t.includes(x)), never.filter((x) => t.includes(x))]); }

// ---- Buy Now going, and coming back
const goes = fnText(m152, 'lot_buy_now_gone');
ok('Buy Now: gone once the reserve\'s met, or with no reserve at the first bid; in the marketplace, while it\'s live', goes.includes('case when new.has_reserve then coalesce(new.reserve_met, false) else coalesce(new.bid_count, 0) > 0 end')
  && goes.includes("new.method = 'auction' and new.status = 'live' and coalesce(new.fees->>'pay_mode', '') = 'direct'") && goes.includes('new.buy_now_was := new.buy_now_price;') && goes.includes('new.buy_now_price := coalesce(new.buy_now_price, new.buy_now_was);'));
ok('Buy Now: kept right by every change that could matter', /create trigger lot_b_buy_now before insert or update of current_bid, bid_count, has_reserve, reserve_met, status, method on public\.lots/.test(m152));
ok('Buy Now: the refusal says "listing", as it can be anything', errorWords('buy_now_unavailable').text === 'Buy Now is no longer available on this listing.');

// ---- the words, before and after a bid
ok('words: a late bid, in the hint, when it\'s moved the close, and withdrawing', LATE_BID_LINE === 'A bid in the last 2 minutes adds 2 minutes.' && BID_WORDS.extended === 'The auction has been extended by 2 minutes.'
  && BID_WORDS.withdrawAsk === 'Withdraw your bid? The price is worked out again without it. A withdrawal in the last 2 minutes adds 2 minutes to the close.');
ok('words: when a listing has a reserve to meet', reserveOpen({ has_reserve: true, reserve_met: false }) && !reserveOpen({ has_reserve: true, reserve_met: true }) && !reserveOpen({ has_reserve: false, reserve_met: true }) && !reserveOpen({}));
ok('words: the hint', bidHelp(1100) === `Minimum $1,100. We bid for you, one increment at a time, up to your max. ${LATE_BID_LINE}` && bidHelp(1100, true) === `Minimum $1,100. ${RESERVE_BID} ${LATE_BID_LINE}`);
ok('words: what a maximum does below the reserve is said before it\'s placed, in the hint and as it\'s confirmed', /goes in as your bid in full/.test(RESERVE_BID) && /goes to the reserve and we bid for you from there/.test(RESERVE_BID)
  && CONFIRM_BID.lead('Ford diff', 600, true) === "Ford diff. The reserve isn't met yet. If $600 is at or below it, your bid goes in at the full $600. If it's more, your bid goes to the reserve, and we bid for you from there, only as far as needed to keep you in front."
  && CONFIRM_BID.lead('Ford diff', 600) === "Ford diff. We'll bid for you, one increment at a time, only as far as needed to keep you in front, up to $600.");
ok('words: leading, with some of the maximum left', bidLeading(1000, 1700) === "You're the highest bidder at $1,000. We'll bid for you up to $1,700." && bidLeading(1000, 1700, true) === "You're the highest bidder at $1,000. We'll bid for you up to $1,700. The auction has been extended by 2 minutes.");
ok('words: leading with all of it in', bidLeading(600, 600, false, false) === "You're the highest bidder at $600, your full maximum. The reserve isn't met yet." && bidLeading(1000, 1000) === "You're the highest bidder at $1,000, your full maximum.");
ok('words: outbid by more, or by the same maximum set first', bidOutbid(1210, 1200) === "Another bidder's maximum is higher. The current bid is now $1,210. Try a higher maximum."
  && bidOutbid(1700, 1700) === "Another bidder set the same maximum before you, so they're in front at $1,700. Try a higher maximum.");
ok('words: the same from the watchlist', quickBidHint(605, 700, true) === `Minimum $605. ${RESERVE_BID} If you win at $700 you pay the seller $700: no buyer fees.`
  && quickBidResult('Ford diff', true, 700, 700, true, false) === "You're winning Ford diff at $700, your full maximum. The reserve isn't met yet. The auction has been extended by 2 minutes."
  && quickBidResult('Ford diff', false, 700, 700) === "Another bidder set the same maximum before you, so they're in front. The bid on Ford diff is now $700.");
ok('words: selling: late bids and Buy Now', LIST_WORDS.closesLine('Fri 1st Jan').endsWith('A bid in the last 2 minutes adds 2 minutes, so nobody is sniped.') && PLAN_WORDS.closesLine('Fri 1st Jan').endsWith('A bid in the last 2 minutes adds 2 minutes, so nobody is sniped.')
  && LIST_WORDS.buyNowHint === 'A price someone can pay to buy it straight away, until bidding meets your reserve (or, with no reserve, until the first bid).');
const here = [['src/components/BidPanel.tsx', ['bidHelp(', 'bidLeading(', 'bidOutbid(', 'BID_WORDS.withdrawAsk', 'reserveOpen(']], ['src/components/BidConfirm.tsx', ['CONFIRM_BID.lead(']], ['src/components/watchlist/WatchBoard.tsx', ['quickBidHint(floor, typed || min, reserveOpen(i))', 'data.reserve_met']],
  ['mobile/src/ui/BidPanel.tsx', ['bidHelp(', 'bidLeading(', 'bidOutbid(', 'CONFIRM_BID.lead(', 'reserveOpen(']], ['web/src/app/shared/bid-panel.ts', ['reserve: this.reserve()', 'reserveOpen(']],
  ['web/src/app/pages/member/watchlist.ts', ['reserve: !!i && reserveOpen(i)']]];
for (const [p, need] of here) { const t = read(p); ok(`words: ${p} says it`, need.every((x) => t.includes(x)), need.filter((x) => !t.includes(x))); }

// ---- the legal copy
const settings = marketplaceSettings({ selling: { model: 'platform' }, auction: { extend_minutes: 10 } });
const filled = (doc) => JSON.stringify(legalDoc(doc, settings, { legalName: 'Tyrebiter Pty Ltd', abn: '', phone: '', email: '', siteUrl: 'https://tyrebiter.com.au' }));
const BT = filled('terms'), ST = filled('seller-terms'), H = filled('help');
ok('terms: 2 minutes, every time, for a bid and a withdrawal', BT.includes('A bid in the last 2 minutes moves the close 2 minutes later, every time') && BT.includes('a withdrawal in the last 2 minutes extends the close, like a bid'));
ok('terms: how an auto-bid works, below the reserve and when two are the same', /<b>Bids and auto-bids\.<\/b> A bid goes in at the full amount you enter\. With an auto-bid, you enter the most you’d pay, and we bid for you/.test(BT)
  && /an auto-bid at or below the reserve goes in as your bid in full; with one above it, your bid goes to the reserve, and we bid for you from there/.test(BT) && /so does the first of two auto-bids that are the same/.test(BT));
ok('terms: until when Buy Now can be used, for buyers and sellers', /it can be used until bidding meets the reserve or, with no reserve, until the first bid/.test(BT) && /On an auction, Buy Now can be used until bidding meets your reserve or, with no reserve, until the first bid/.test(ST));
ok('Help: late bids, maximums and Buy Now going', H.includes('A bid in the last 2 minutes adds 2 minutes to the close, every time') && H.includes('A bid in the last 2 minutes adds 2 minutes, every time.') && ['What\'s the difference between a bid and an auto-bid?', 'Why has Buy Now gone from an auction?'].every((q) => H.includes(q)));
ok('Help: an auto-bid below the reserve, in the same words as the terms', /an auto-bid at or below the reserve goes in as your bid in full, and with a higher one your bid goes to the reserve/.test(H));
ok('the legal copy: no 10 minutes left anywhere', !/last 10 minutes|10 minutes later|10 minutes to the close/.test(BT + ST + H) && !/\b10 minutes\b.*close/.test(JSON.stringify([MARKET_TERMS, MARKET_SELLER_TERMS, MARKET_HELP])));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
