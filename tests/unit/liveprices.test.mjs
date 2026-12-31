// Live prices, and auctions that close on the second (migration 177; build 25): the functions it writes again are the ones they
// were, with only what changed; which bids count and when; nobody's account number goes out with a listing; and the rules for
// following listings and telling the time, which the website and both apps share.
import fs from 'fs';
import { functionBefore, withChanges, fnText, migration, writtenAgain } from './copies.mjs';
import { LIVE, LIVE_FIELDS, askAgainIn, canMove, isLeading, isWinner, liveAddress, livePick, lookAddress, lookAgainIn, lookAsWell, toFollow } from '../../src/lib/livePrices.ts';
import { clockAhead, clockSaid, clockTuned } from '../../src/lib/serverClock.ts';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 400)}` : ''}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('_live_prices');
const tidy = (s) => (s ?? '').replace(/--[^\n]*/g, '').replaceAll('public.', '').replace(/\s+/g, ' ').replace(/\( /g, '(').trim();

// ---- the functions written again: only what's listed changed
const copies = {
  place_bid_for: [["l.ends_at <= now() and l.live_state is distinct from 'waiting'", "l.ends_at <= received_at() and l.live_state is distinct from 'waiting'"]],
  bid_extends_auction: [['and ends_at > now() and', 'and ends_at > received_at() and']],
  withdraw_bid: [["if l.status <> 'live' or l.ends_at <= now() then", "if l.status <> 'live' or l.ends_at <= received_at() then"],
    ["(l.live_state = 'open' and l.ends_at <= now())", "(l.live_state = 'open' and l.ends_at <= received_at())"],
    ["and status = 'live' and ends_at > now() and late_bid_close(ends_at) > ends_at", "and status = 'live' and ends_at > received_at() and late_bid_close(ends_at) > ends_at"]],
  buy_now: [["if l.status <> 'live' or l.ends_at <= now() or", "if l.status <> 'live' or l.ends_at <= received_at() or"]],
  extend_by: [["p_made + interval '1 hour' - p_from)", "date_trunc('minute', p_made + interval '1 hour' - p_from + interval '59.999999 seconds'))"]],
  close_due_lots: [['  perform reveal_tenders(p_limit);\n', "  -- (the marketplace takes none, and looking for them goes through everything that's due)\n  if not platform_mode() then perform reveal_tenders(p_limit); end if;\n"],
    ["where status = 'live' and ends_at <= now() and live_state is distinct from 'waiting'\n           order by ends_at limit p_limit",
    "where status = 'live' and ends_at <= now() and (ends_at <= now() - close_pause() or live_state is not null or method = 'tender')\n             and live_state is distinct from 'waiting' and not exists (select 1 from lot_failures f where f.what = 'close' and f.lot_id = lots.id and f.again_at > now())\n           order by (bid_count > 0) desc, ends_at limit p_limit"],
  ['    perform close_one_lot(l.id);\n    n := n + 1;\n', '    if close_or_note(l.id) then n := n + 1; end if;\n']],
  queue_status_notices: [['and notified_status is distinct from status\n           order by id limit p_limit for update skip locked loop\n',
    "and notified_status is distinct from status\n             and not exists (select 1 from lot_failures f where f.what = 'notices' and f.lot_id = lots.id and f.again_at > now())\n           order by id limit p_limit for update skip locked loop\n    begin\n"],
  ['    n := n + 1;\n  end loop;\n', `    n := n + 1;
    exception when others then
      perform lot_failed('notices', l.id, sqlstate, sqlerrm);
    end;
  end loop;
  if exists (select 1 from lot_failures where what = 'notices') then
    delete from lot_failures f using lots x where f.what = 'notices' and x.id = f.lot_id and x.notified_status is not distinct from x.status;
  end if;
`]],
};
for (const [name, changes] of Object.entries(copies)) {
  const want = withChanges(name, changes, file);
  ok(`${name}() is what it was, with only what this changes`, tidy(fnText(sql, name)) === tidy(want) && !!want, want?.startsWith('(') ? want : tidy(fnText(sql, name)).slice(0, 200));
}
// (an auction's Buy Now was put away under this name by migration 22, so it's held to what it was before that)
const wasBuyNow = functionBefore('buy_now', '20261022000022_live_auctions_only.sql').replace('buy_now(p_lot bigint)', 'buy_now_core(p_lot bigint)').replace('l.ends_at <= now() or (l.starts_at', 'l.ends_at <= received_at() or (l.starts_at');
ok('buy_now_core() too', tidy(fnText(sql, 'buy_now_core')) === tidy(wasBuyNow) && /ends_at <= received_at\(\)/.test(wasBuyNow));
// (179 raises a listing's copy after a takeover: backupcity.test.mjs)
ok('the later migrations keep these', writtenAgain([...Object.keys(copies), 'buy_now_core', 'lot_rev', 'lot_live_doc', 'live_docs', 'received_at', 'close_pause'], file).filter((f) => !f.includes('000179_')).length === 0);

// ---- which bids count
const at = fnText(sql, 'received_at');
ok('a bid counts from when it reached us: never later than now, and never long ago', /least\(now\(\)/.test(at) && /interval '10 seconds'/.test(at), at);
const edge = read('api/src/Tyrebiter.Api/Edge.cs');
ok('and only the edge is believed about when', /LongestMs = 10_000/.test(edge) && /fromEdge && long\.TryParse/.test(edge) && /At\(ctx, fromEdge: false\)/.test(edge) && /var fromEdge = Matches\(/.test(edge) && /Press\.At = At\(ctx, fromEdge\);/.test(edge));
ok("it closes a moment after it says, so what was here in time is in first", /interval '1 second'/.test(fnText(sql, 'close_pause')) && /close_pause\(\)/.test(fnText(sql, 'close_wait')));
const closer = read('api/src/Tyrebiter.Api/Services/Closer.cs');
ok('nothing closes while people can\'t bid', closer.indexOf('await HeldAsync()') > 0 && closer.indexOf('await HeldAsync()') < closer.indexOf('select close_ended(') && /outage_check\(\)/.test(closer) && /look\["hold"\]/.test(closer) && /look\["moving"\]/.test(closer));

// ---- what's told of a listing, and to whom
const doc = fnText(sql, 'lot_live_doc'), rev = fnText(sql, 'lot_rev');
const said = [...tidy(doc).matchAll(/\bl\.([a-z_]+)(?=,| from)/g)].map((m) => m[1]);
ok("what's told is what a screen shows of it", LIVE_FIELDS.filter((k) => !['leader', 'winner'].includes(k)).every((k) => said.includes(k)) && / as leader\b/.test(doc) && / as winner\b/.test(doc), said.join());
const watched = (side) => [...rev.matchAll(new RegExp(`\\b${side}\\.([a-z_]+)`, 'g'))].map((m) => m[1]).filter((x) => !['rev', 'id'].includes(x));
const cares = said.filter((k) => !['id', 'rev', 'leader_id', 'winner_id'].includes(k));
ok('and a change to any of it is what counts as one', cares.every((k) => watched('old').includes(k) && watched('new').includes(k)) && ['leader_id', 'winner_id'].every((k) => watched('old').includes(k)), cares.filter((k) => !watched('new').includes(k)).join());
ok('the bids are the last thing in it (who only wants the price is given it without)', /as bids\) x;\s*return v_out;/.test(doc));
ok("never an account number: who's in front and who won are made-up names", !/leader_id(?!::text| is|,)/.test(tidy(doc).replaceAll('array[l.leader_id, l.winner_id]', '')) && /v_names ->> l\.leader_id::text as leader/.test(doc)
  && /l\.sold_via in \('auction', 'buy_now'\)/.test(doc) && /- 'outbid_user' - 'previous_leader'/.test(fnText(sql, 'bid_live')));
const cs = fs.readdirSync(new URL('../../api/src/Tyrebiter.Api/Endpoints/', import.meta.url)).map((f) => [f, read(`api/src/Tyrebiter.Api/Endpoints/${f}`)]);
ok('and every listing the API gives anyone leaves them out', /- '\{\{ordinality,leader_id,winner_id\}\}'::text\[\]/.test(read('api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs'))
  && cs.every(([, t]) => !/'leader_id'|"leader_id"|"outbid_user"|"winner_id"/.test(t)), cs.filter(([, t]) => /'leader_id'|"leader_id"|"outbid_user"|"winner_id"/.test(t)).map(([f]) => f).join());
const screens = ['web/src/app', 'ios/TyrebiterKit/Sources', 'ios/Tyrebiter', 'ios/Watch', 'ios/Shared', 'android/app/src/main'];
const files = screens.flatMap((d) => fs.readdirSync(new URL(`../../${d}`, import.meta.url), { recursive: true }).filter((f) => /\.(ts|swift|kt)$/.test(f)).map((f) => `${d}/${f}`));
const ids = files.filter((f) => /leader_id|winner_id|leaderId|winnerId/.test(read(f)));
ok('no screen of ours looks for one', files.length > 200 && ids.length === 0, ids.join());
const mask = (t) => tidy(t).replace(/.*?(initcap\(translate\(substr\(h, 1.*?'naeltroiskmhduvy'\)\)).*/, '$1');
ok('the names are the ones the bid history has', mask(fnText(sql, 'bidder_names')) === mask(functionBefore('bidder_mask')) && /md5\(s\.value \|\| ':' \|\| w::text \|\| ':' \|\| p_lot::text\)/.test(fnText(sql, 'bidder_names')));

// ---- following listings
const now = Date.parse('2026-12-31T09:00:00Z'), ends = (min) => new Date(now + min * 60_000).toISOString();
const l = (id, o = {}) => ({ id, rev: id % 7, status: 'live', method: 'auction', ends_at: ends(30), ...o });
ok('the API takes as many as a screen asks about', new RegExp(`Most = ${LIVE.most};`).test(read('api/src/Tyrebiter.Api/Endpoints/LiveEndpoints.cs')));
ok('an auction or Buy Now for sale can move; an asking price, or one that\'s over, can\'t', canMove(l(1)) && canMove(l(1, { method: 'buynow' })) && canMove(l(1, { method: null })) && canMove(l(1, { ends_at: ends(-1) }))
  && !canMove(l(1, { method: 'classified' })) && !canMove(l(1, { status: 'sold' })) && !canMove(l(1, { status: 'cancelled' })));
const many = [l(9), l(3, { ends_at: ends(300) }), l(5, { ends_at: ends(-0.1) }), l(4, { method: 'classified' }), l(9), l(2, { ends_at: null })];
ok('a member\'s own list follows all that can, once each, in order', toFollow(many, now, true).map((x) => x.id).join() === '2,3,5,9');
ok('a list anyone has, what closes within the hour', toFollow(many, now, false).map((x) => x.id).join() === '5,9');
const lots = Array.from({ length: 100 }, (_, i) => l(1000 - i, { ends_at: ends(i + 1) }));
ok('the soonest to close, when there are more than can be asked about', toFollow(lots, now, true).length === LIVE.most && Math.min(...toFollow(lots, now, true).map((x) => x.id)) === 1000 - LIVE.most + 1
  && toFollow(lots, now, true).every((x, i, a) => !i || a[i - 1].id < x.id));
ok('everyone with the same thing asks for the same address', liveAddress([{ id: 9, rev: 2 }, { id: 3, rev: null }]) === '/api/live?l=3.0,9.2' && liveAddress([{ id: 3 }, { id: 9, rev: 2 }]) === '/api/live?l=3.0,9.2'
  && liveAddress([{ id: 9, rev: 2 }], { bids: true }) === '/api/live?l=9.2&h=1' && liveAddress([{ id: 9, rev: 2 }], { extra: true }) === '/api/live?l=9.2&x=1');
ok('and the API answers the same question at once', lookAddress([{ id: 9, rev: 2 }, { id: 3 }], { bids: true }) === '/api/lots/live?l=3.0,9.2&h=1' && /MapGet\("\/api\/lots\/live", LiveEndpoints\.Look\)/.test(read('api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs')));
ok('only what changes is taken from an answer', JSON.stringify(livePick({ id: 5, title: 'x', status: 'sold', rev: 3, leader: null, leader_id: 'x', bids: [] })) === '{"status":"sold","leader":null,"rev":3}');
ok('asked again later each time, never all at once', askAgainIn(1, 0) === 1.5 && askAgainIn(1, 1) === 2.5 && askAgainIn(4, 0.5) === 30 && askAgainIn(40, 0.5) === 30 && askAgainIn(0, 0.5) === 2);
ok('and looked at for itself meanwhile, more often near the close', lookAgainIn([l(1, { ends_at: ends(1) }), l(2)], now) === 2 && lookAgainIn([l(2)], now) === 5 && lookAgainIn([l(1, { ends_at: ends(-3) })], now) === 2 && lookAgainIn([], now) === 5);
ok("as well as waiting: in an auction's last two minutes, and once it couldn't be told, until it has been", !lookAsWell([l(2)], now, 0) && lookAsWell([l(2)], now, 1) && lookAsWell([l(1, { ends_at: ends(1) }), l(2)], now, 0) && !lookAsWell([], now, 0));
ok('an answer is waited for longer than we keep anyone', LIVE.wait * 1000 > Number(/HoldMs \{ get; set; \} = ([\d_]+);/.exec(read('api/src/Tyrebiter.Api/Data/LiveTeller.cs'))[1].replaceAll('_', '')) + 5000);
ok('in front, by the name their own bids go by', isLeading({ leader: 'Lusa Tino', mask: 'Lusa Tino' }) && !isLeading({ leader: 'Oure Snavi', mask: 'Lusa Tino' }) && !isLeading({ leader: null, mask: null }) && !isLeading({ leader: 'Lusa Tino' }));
ok('and theirs once it\'s sold, by that or by their purchase', isWinner({ winner: 'Lusa Tino', mask: 'Lusa Tino' }) && isWinner({ winner: null, mask: 'Lusa Tino', invoice_id: 'x' }) && !isWinner({ winner: null, mask: 'Lusa Tino', invoice_id: null }) && !isWinner({ winner: null, mask: null }));

// ---- the time by our clock
{
  // ours is 5,000,000 ahead of the device's steady one; answers take 40 ms there and 60 back
  const true_ = 5_000_000, near = (c, ms) => Math.abs(clockAhead(c) - true_) <= ms, at = (came, left = came) => ({ came: came + true_, left: left + true_ });
  let c = clockTuned(null, 1000, 1100, at(1040));
  ok('one answer: right to within half its time there and back', near(c, 51), clockAhead(c) - true_);
  c = clockTuned(c, 2000, 2030, at(2010));
  ok('a quicker one: closer', near(c, 16), clockAhead(c) - true_);
  const held = clockTuned(c, 3000, 23_000, at(3020, 22_970));
  ok('one that was kept waiting never makes it worse', near(held, 16), clockAhead(held) - true_);
  ok('nor is it out by half the wait when that\'s all there is', near(clockTuned(null, 3000, 23_000, at(3020, 22_970)), 26));
  const day = clockSaid(null, new Date(1040 + true_).toUTCString());
  ok('an ordinary date, to the second', !day.exact && near(clockTuned(null, 1000, 1100, day), 1000), clockAhead(clockTuned(null, 1000, 1100, day)) - true_);
  const woke = clockTuned(held, 30_000, 30_050, at(630_020));
  ok('a device that\'s been asleep starts again', Math.abs(clockAhead(woke) - true_ - 600_000) <= 30, clockAhead(woke) - true_);
  ok('an old answer, kept somewhere on the way, never puts it back', clockTuned(held, 30_000, 30_050, at(30_020 - 45_000)) === held);
  ok('and one that was first is put right by the next', near(clockTuned(clockTuned(null, 1000, 1010, at(1005 - 45_000)), 2000, 2030, at(2010)), 16));
  ok('what an answer says', JSON.stringify([clockSaid('1700000000000 1700000020123', 'x'), clockSaid('nonsense', 'Thu, 31 Dec 2026 00:00:00 GMT'), clockSaid('5 4', null), clockSaid(null, null)])
    === '[{"came":1700000000000,"left":1700000020123,"exact":true},{"came":1798675200999,"left":1798675200000,"exact":false},null,null]',
    JSON.stringify([clockSaid('1700000000000 1700000020123', 'x'), clockSaid('nonsense', 'Thu, 31 Dec 2026 00:00:00 GMT'), clockSaid('5 4', null), clockSaid(null, null)]));
}

// ---- the edge, and the live service on its own servers
{
  const tf = read('infra/fastly.tf'), live = read('infra/live.tf'), prices = read('api/src/Tyrebiter.Api/Data/LiveTeller.cs');
  const number = (k) => Number(new RegExp(`${k} \\{ get; set; \\} = ([\\d_]+);`).exec(prices)[1].replaceAll('_', ''));
  // (the paths have a name of their own: the backup city's servers are sent the same ones, while it's in charge)
  const when = (name) => { const is = new RegExp(`name\\s+= "${name}"[\\s\\S]*?statement = (.*)`).exec(tf)[1]; return JSON.parse(is.startsWith('local.') ? new RegExp(`^  ${is.slice(6)}\\s+= (".*")$`, 'm').exec(tf)[1] : is); };
  ok('live prices go to their own servers, and nothing else does', when('to-live') === 'req.url.path == "/api/live"' && when('to-api') === 'req.url.path ~ "^/(api|go|c)/" && req.url.path != "/api/live"', [when('to-live'), when('to-api')].join(' | '));
  const waits = Number(/live_wait = <<-VCL[\s\S]*?first_byte_timeout = (\d+)s/.exec(tf)[1]), backend = Number(/name\s+= "live"[\s\S]*?first_byte_timeout = (\d+)/.exec(tf)[1]);
  ok('the edge waits longer than anyone is kept, and so does each screen', waits * 1000 > number('HoldMs') + 5000 && backend === waits * 1000 && LIVE.wait * 1000 > number('HoldMs') + 5000 && LIVE.wait < waits, `${waits} ${backend} ${LIVE.wait}`);
  ok('each server turns people away before Cloud Run would', number('Most') < Number(/max_instance_request_concurrency = (\d+)/.exec(live)[1]));
  ok('there is always more than one', Number(/variable "live_min_instances"[\s\S]*?default\s+= (\d+)/.exec(read('infra/variables.tf'))[1]) > 1);
  // which city it's in, the database's address and the edge's own secret: it can't take a payment, send a message or read a photo
  ok('it knows nothing else the API does', JSON.stringify([...live.matchAll(/^\s*name\s+= "([A-Z][A-Za-z]+__[A-Za-z_]+)"/gm)].map((m) => m[1])) === '["Server__Only","City__Here","ConnectionStrings__Database","Edge__Secret"]'
    && live.includes('for_each  = toset(concat(["edge-secret"], [for c in local.cities : "database-url${c.tail}"]))') && /toset\(\["roles\/alloydb\.client", "roles\/monitoring\.metricWriter"\]\)/.test(live));
  ok('a bid counts from when it reached the edge, which only the edge says', /destination\s+= "http\.X-Received"\s+source\s+= "time\.start\.msec"\s+request_condition = "from-visitor"/.test(tf));
  ok('and every answer says when it was asked for and when it left', /set resp\.http\.X-Now = time\.start\.msec \+ " " \+ var\.now;/.test(tf) && /set var\.now \+= std\.atoi\(time\.elapsed\.msec\);/.test(tf));
}

console.log(`liveprices: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
