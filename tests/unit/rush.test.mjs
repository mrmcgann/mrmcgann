// A launch-day rush (migration 175; tests/load has the test itself and its numbers). Nothing here changes a rule: each
// function that only reads from somewhere quicker now is held to the one it replaces, with each change listed. The ones
// written afresh (searching, counting, similar listings, the price guide, saved searches' emails) are held to the old
// answers by the database test, which every filter, order and count went through before and after. Then what else has to
// agree: the columns kept in step, the clock's two lanes and its jobs, and how many connections every server can have.
import fs from 'fs';
import { functionBefore, fnText, migration } from './copies.mjs';
import { MARKET_ALERT_ROWS } from '../../src/lib/alerts.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';
import { FILTER_KEYS } from '../../src/lib/search.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const M = migration('launch_day_rush');

// ---- the functions that only read from somewhere quicker: [what it was, what it is, how many times]
const LIVE = (t) => [`from lots ${t} where`, `from live_lots ${t} where`];
const OWN = (t) => [` and ${t}.status = 'live' and ${t}.fees->>'pay_mode' = 'direct'`, ` and ${t}.direct`];
const SLUG = ["and e.path = '/stores/'", "and e.path like '/stores/%' and e.path = '/stores/'"];
const BRISBANE = ["at time zone 'australia/brisbane') s join", "at time zone 'australia/brisbane', p_uid) s join"];
const LED = (who) => ['where l.leader_id =', `where l.id in (select mb.lot_id from max_bids mb where mb.bidder_id = ${who}) and l.leader_id =`];
const COPIES = {
  search_count_since: [['from lots l where', 'from %s l where'], ["x', search_where(g))", "x', search_from(g), search_where(g))"]],
  store_month_stats: [SLUG],
  dealer_market: [["interval '1 second') where seller_id = v_uid)", "interval '1 second', v_uid))"]],
  dealer_totals: [['from span)) s where s.seller_id = p_seller)', 'from span), p_seller) s)'], SLUG],
  insight_pace: [BRISBANE], insight_you: [BRISBANE], insight_months: [BRISBANE],
  boost_count: [['any (boost_categories(p_cars))', 'any ((select boost_categories(p_cars))::text[])']],
  boost_counts: [['any (boost_categories(p_cars))', 'any ((select boost_categories(p_cars))::text[])']],
  boost_begin: [['any (boost_categories(b.cars))', 'any ((select boost_categories(b.cars))::text[])']],
  boost_flags: [["from lots where status = 'live' and boosted and", 'from live_lots where boosted and']],
  dealer_listing_offers: [['any (parts_categories())', 'any ((select parts_categories())::text[])']],
  dealer_spins: [['any (parts_categories())', 'any ((select parts_categories())::text[])']],
  // (its pin on the map was added in place by migration 166)
  lot_seller_card: [["'standard_text', s.standard_text) ||", "'standard_text', s.standard_text, 'pin', store_pin(s)) ||"], LIVE('o'), OWN('o')],
  dealer_directory: [LIVE('l'), OWN('l')], dealer_directory_index: [LIVE('l'), OWN('l')], store_locations_shown: [LIVE('l'), OWN('l')], store_names: [LIVE('l'), OWN('l')],
  deposit_committed: [LED('p_user')], my_deposit: [LED('auth.uid()')], account_deletion_blockers: [[...LED('p_user'), 2]],
  finish_outbox: [["case when o.attempts >= 5 then 'failed'", "case when f.later is null and o.attempts >= 5 or f.later is not null and o.created_at < now() - interval '1 day' then 'failed'"],
    ["'queued' end, run_after = now() + make_interval(mins => o.attempts * o.attempts),", "'queued' end, attempts = case when f.later is null then o.attempts else greatest(o.attempts - 1, 0) end, run_after = now() + case when f.later is null then make_interval(mins => o.attempts * o.attempts) else make_interval(secs => least(greatest(f.later, 1), 900)) end,"],
    ['err text) where', 'err text, later integer) where']],
};
// what a function does, however it's laid out: its body, without its comments, its spaces or its capitals
const body = (t) => {
  const tag = /\$[a-z]*\$/.exec(t.slice(t.search(/\bas \$/i)))[0];
  return t.slice(t.indexOf(tag) + tag.length, t.lastIndexOf(tag)).split('\n').map((l) => l.replace(/--.*$/, '')).join(' ').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim().replace(/;$/, '').toLowerCase();
};
for (const [name, changes] of Object.entries(COPIES)) {
  const was = functionBefore(name, M.file), is = fnText(M.sql, name);
  let t = was && body(was), wrong = null;
  for (const [a, b, n = 1] of changes) {
    const found = t.split(a).length - 1;
    if (found !== n) wrong = `${found} of ${JSON.stringify(a.slice(0, 70))}, not ${n}`;
    t = t.replaceAll(a, () => b);
  }
  if (wrong || t !== body(is)) {
    const now = body(is); let i = 0; while (i < t.length && t[i] === now[i]) i++;
    ok(`${name} is the one before it, but for where it reads`, false, wrong ?? [t.slice(Math.max(0, i - 60), i + 120), now.slice(Math.max(0, i - 60), i + 120)]);
  } else ok(`${name} is the one before it, but for where it reads`, true);
}
// searching finds which listings first, then reads those: in the same orders, and nobody can pay to be higher in any but the default one
const orders = (t) => { const b = body(t); return b.slice(b.indexOf('ord := case'), b.indexOf('return query')); };
ok('search: every order is as it was', orders(fnText(M.sql, 'search_ids')).length > 600 && orders(fnText(M.sql, 'search_ids')) === orders(functionBefore('search_lots', M.file)), orders(fnText(M.sql, 'search_ids')).slice(0, 200));
ok("search: what's for sale is asked of its own table, and what has closed or takes offers of the listings", body(fnText(M.sql, 'search_from')) === "select case when coalesce(nullif(g->>'view', ''), 'live') in ('offers', 'closed') then 'lots' else 'live_lots' end");
// a sweep of every one of them asks once a dealer now: the same dealers, by the same rule
ok('dealer packages: whose has ended is the same question', body(fnText(M.sql, 'dealer_sweep')).includes("p.plan <> 'store' and store_live(s)") && body(functionBefore('dealer_package_of', M.file)).includes('store_live(s)'));

// ---- what searches read, kept by the listing's own trigger: a column added to the table and not to the trigger would go stale
const table = /create table if not exists public\.live_lots \(([\s\S]*?)\n\) with/.exec(M.sql)[1];
const columns = table.split('\n').map((l) => l.trim()).filter((l) => /^[a-z_]+ /.test(l) && !l.startsWith('--')).map((l) => l.split(' ')[0]).filter((k) => !['id', 'status'].includes(k));
const keep = fnText(M.sql, 'live_lots_keep').replace(/\s+/g, ' ');
const count = (word) => keep.split(new RegExp(`\\b${word.replace('.', '\\.')}\\b`)).length - 1;
ok('live_lots: every column is one a search, a count or an order asks for', columns.length > 45 && columns.includes('direct'), columns.length);
// each one compared with what it was, then written both when it changes and when it goes live, from the listing as it is now
const whole = (k) => count(`old.${k}`) === 1 && count(`new.${k}`) === 1 && count(`l.${k}`) === 2 && count(k) === 6;
const stale = columns.filter((k) => k !== 'direct' && !whole(k));
ok('live_lots: every column is kept in step', stale.length === 0, stale.map((k) => [k, count(`old.${k}`), count(`new.${k}`), count(`l.${k}`), count(k)]));
ok("live_lots: buyers paying the seller directly is the listing's own locked fees", keep.split("coalesce(l.fees->>'pay_mode', '') = 'direct'").length === 3 && count('direct') === 6);
ok('live_lots: kept in step whatever else is switched off', M.sql.includes('alter table public.lots enable always trigger zz_lots_live;'));

// ---- what each API server searches in its own memory: a filter it doesn't read goes to the database, so one that's new is right, only slower. All of them are read there
const known = [...new RegExp('HashSet<string> Known = [^{]*\\{([^}]*)\\}').exec(read('api/src/Tyrebiter.Api/Search/LiveQuery.cs'))[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
ok('search in memory: every filter is read there', JSON.stringify([...known].sort()) === JSON.stringify([...FILTER_KEYS].sort()), [known, FILTER_KEYS]);

// ---- the clock's two lanes: every step is in one of them, and what people wait for never waits behind the rest
const clock = read('api/src/Tyrebiter.Api/Services/Clock.cs');
const prompt = [.../Prompt = new\(StringComparer\.Ordinal\)\s*\{([\s\S]*?)\};/.exec(clock)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const steps = [...clock.matchAll(/\b(?:Guard|Step)\("([^"]+)"/g)].map((m) => m[1]);
ok('clock: each step once', steps.length > 100 && new Set(steps).size === steps.length, steps.filter((s, i) => steps.indexOf(s) !== i));
ok('clock: every one in the prompt lane is a step there is', prompt.filter((s) => !steps.includes(s)).length === 0, prompt.filter((s) => !steps.includes(s)));
for (const s of ['close auctions', 'charge winners', 'status alerts', 'ending reminders', 'live chat', 'offers', 'health']) ok(`clock: ${s} never waits for the chores`, prompt.includes(s));
for (const s of ['memberGroups', 'marketInsights', 'saved-search alerts', 'online shops', 'matching with Stripe', 'stock photos']) ok(`clock: ${s} is a chore`, steps.includes(s) && !prompt.includes(s));
const jobs = read('infra/jobs.tf');
ok('clock: production starts both lanes and the sender each minute', jobs.includes('clock = "/api/cron/process?lane=prompt", chores = "/api/cron/process?lane=chores", sender = "/api/cron/send"') && jobs.includes('schedule         = "* * * * *"'));

// ---- the connections every server could have open at once, and how many the database takes
const pools = read('api/src/Tyrebiter.Api/Data/DbPools.cs');
const most = (k) => Number(new RegExp(`public int ${k} \\{ get; set; \\} = ([\\d_]+);`).exec(pools)[1].replaceAll('_', ''));
const run = read('infra/run.tf');
// (and while a new version's going up, the fewest there ever are of the one nobody's on: CLAUDE.md, "Safe updates")
const [each, live, spare] = /\(var\.api_max_instances \+ var\.api_min_instances\) \* (\d+) \+ \(var\.live_max_instances \+ var\.live_min_instances\) \* (\d+) \+ (\d+) <= local\.database_connections/.exec(run).slice(1).map(Number);
// (one each for what's for sale, the pulse, telling everyone a price has changed, and closing on the second; live prices, for listening and the pulse)
ok('connections: what Terraform counts for each server is what one can have', each === most('ReadPool') + most('Pool') + 4 && live === most('LivePool') + 2, [each, most('ReadPool'), most('Pool'), live, most('LivePool')]);
const lanes = [...pools.matchAll(/ Lane\([^"\n]+"(tyrebiter[a-z-]*)", /g)].map((m) => m[1]);
ok('connections: none it doesn\'t count', lanes.length === 8 && lanes.every((l) => ['tyrebiter', 'tyrebiter-reads', 'tyrebiter-copy', 'tyrebiter-clock', 'tyrebiter-feed', 'tyrebiter-tell', 'tyrebiter-live'].includes(l)), lanes);
const servers = (name) => Number(new RegExp(`variable "${name}" \\{[\\s\\S]*?default\\s+= (\\d+)`).exec(read('infra/variables.tf'))[1]);
const connections = Number(/database_connections = (\d+)/.exec(read('infra/database.tf'))[1]);
const both = (s) => servers(`${s}_max_instances`) + servers(`${s}_min_instances`);
ok('connections: every server at once still leaves the database room', both('api') * each + both('live') * live + spare <= connections && spare >= 50, [both('api'), each, both('live'), live, connections]);
ok('connections: two versions between them never have more servers with people on them than one may', /^  scaling \{\n    min_instance_count = .*\n    max_instance_count = var\.api_max_instances\n  \}/m.test(run) && /^  scaling \{\n    min_instance_count = .*\n    max_instance_count = var\.live_max_instances\n  \}/m.test(read('infra/live.tf')));
ok('a new server is sent nobody until it has what\'s for sale in memory', /startup_probe \{[\s\S]*?path = "\/healthz\/ready"/.test(run));

// ---- the words: an email about a saved search once a day at most
const alerts = fnText(M.sql, 'queue_search_alerts');
ok('saved searches: an email once a day at most, in the database and in words', alerts.includes("w.sent_at + interval '1 day'") && MARKET_ALERT_ROWS.find(([k]) => k === 'searches')[1].includes('an email once a day at most')
  && JSON.stringify(LEGAL_DOCS.help).includes('an email about one comes once a day at most, with everything new on it'));

console.log(`launch-day rush: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
