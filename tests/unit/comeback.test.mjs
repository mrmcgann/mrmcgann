// Who comes back (migration 173; register section 127): the limits and groups are the database's, a share never says more than
// it knows, nothing's said about a small group, and only which days a member was here is ever kept about them.
import fs from 'node:fs';
import { COME_BACK, COMEBACK_LIMITS, FIRST_STEPS, againRows, firstRows, groupChoices, groupName, keptRows, latest, shade, shareOf, weekView } from '../../src/lib/comeBack.ts';
import { STAFF_PAGES } from '../../src/lib/staffRoles.ts';
import { NEW_STAFF_PAGES, STAFF_NAV } from '../../src/lib/staffWords.ts';
import { trendCaption, trendLayout } from '../../src/lib/charts.ts';
import { MARKET_PRIVACY } from '../../src/content/marketplace.ts';
import { fnText, migration } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const { sql } = migration('173_who_comes_back');
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// ----- the database's half -----
ok('limits: comeback_limits()', same(JSON.parse(sql.match(/select '(\{"keep"[^']+\})'::jsonb/)[1]), { ...COMEBACK_LIMITS }));
const table = sql.slice(sql.indexOf('create table public.member_weeks'), sql.indexOf(');', sql.indexOf('create table public.member_weeks')));
ok('kept about a member: the week, which days, and the website or an app; nothing else', same([...table.matchAll(/^ {2}(\w+) (?:uuid|date|smallint|text|timestamptz|jsonb)/gm)].map((m) => m[1]), ['member', 'week', 'days', 'via']));
ok('it goes with their account', /member uuid not null references public\.profiles\(id\) on delete cascade/.test(table) && /new\.deleted_at is not null and old\.deleted_at is null then delete from member_weeks/.test(sql));
ok('and nobody but the server reads it', sql.includes('revoke all on public.member_weeks from anon, authenticated;') && sql.includes('revoke all on public.member_groups from anon, authenticated;'));
const fill = fnText(sql, 'member_groups_fill');
ok('each first step on the page is one the night works out', FIRST_STEPS.every((k) => fill.includes(`'${k}', jsonb_build_array(`)));
ok('our own team is never in it', (sql.match(/role <> 'admin'/g) ?? []).length >= 2);
ok('nothing about a small group leaves the database', /g\.n >= \(comeback_limits\(\)->>'least'\)::int then g\.n end/.test(sql) && /where g\.n >= v_least and g\.v \? t\.k/.test(fnText(sql, 'admin_customers_csv')));
const dims = fnText(sql, 'member_dims');
ok('the groups are where they came from, their state, and their membership', ["'src:'", "'state:'", "'as:'"].every((d) => dims.includes(d)));

// ----- the API's half -----
const seen = read('api/src/Tyrebiter.Api/Services/MemberSeen.cs');
ok('a browser that asks not to be tracked isn\'t marked', /headers\["DNT"\]/.test(seen) && /headers\["Sec-GPC"\]/.test(seen) && /AsksNotTo\(ctx\.Request\.Headers\)\) return;/.test(seen));
ok('the clock works it out each night and tidies up', (() => { const c = read('api/src/Tyrebiter.Api/Services/Clock.cs'); return c.includes('member_groups_fill') && c.includes('member_weeks_prune'); })());

// ----- shares -----
for (const [x, said] of [[null, '–'], [[0, 0], '–'], [[0, 40], 'none'], [[40, 40], 'all'], [[1, 400], 'under 1%'], [[399, 400], '99%'], [[12, 30], '40%'], [[1, 30], '3%']]) ok(`share: ${JSON.stringify(x)}`, shareOf(x) === said, shareOf(x));
ok('shades: deeper as more come back', same([[0, 50], [2, 50], [7, 50], [12, 50], [20, 50], [30, 50]].map(shade), [0, 1, 2, 3, 4, 5]) && shade(null) === 0);

// ----- the page -----
const g = (at, n, v = {}) => ({ at, n, v: n === null ? null : v });
const joined = [g('2026-12-01', 18 + 200, { fees: [436, 218] }), g('2026-11-01', null), g('2026-10-01', 220, { whole: true, topped: [110, 220], watched: [99, 220], bid: [44, 220], bought: [11, 221], listed: [22, 220], sold: [2, 220], p1: [90, 220], fees: [1650, 220] }),
  g('2026-09-01', 200, { whole: true, topped: [80, 200], p1: [76, 200], p2: [50, 200], fees: [1000, 200] }), g('2026-08-01', 25, { p1: [3, 19], p2: [0, 25] })];
const kept = keptRows(joined);
ok('kept: a box for each month on, empty until it\'s over', kept.length === 5 && kept.every((r) => r.cells.length === 12) && same(kept[2].cells.slice(0, 3).map((c) => c.share), ['41%', null, null]) && same(kept[3].cells.slice(0, 3).map((c) => c.share), ['38%', '25%', null]), JSON.stringify(kept[2].cells.slice(0, 3)));
ok('kept: what a box means is said', kept[3].cells[1].said === '50 of 200, 2 months on' && kept[2].cells[0].said === '90 of 220, 1 month on');
ok('kept: a small month says so, and a number out of fewer than 20 isn\'t shown', kept[1].small && kept[1].n === 'Under 20' && kept[4].cells[0].share === null && kept[4].cells[1].share === 'none');
const first = firstRows(joined);
ok('first: each step, and what they\'ve paid us', same(first.map((r) => r.month), ['December 2026', 'October 2026', 'September 2026', 'August 2026']) && same(first[1].shares, ['50%', '45%', '20%', '5%', '10%', 'under 1%']) && first[1].fees === '$7.50' && first[0].shares[0] === '–', JSON.stringify(first[1]));
const again = againRows([g('2026-09-01', 40, { again: [10, 40] }), g('2026-10-01', 30, {}), g('2026-11-01', null)]);
ok('again: once they\'ve all had 90 days', same(again.map((r) => [r.n, r.again]), [['40', '25%'], ['30', '–']]));
const l = latest(joined, 'p1', COME_BACK.monthNote);
ok('latest: the newest month that\'s over, beside the one before', l.value === '41%' && l.note === 'of the 220 who joined in October 2026' && l.was === "It was 38% for September 2026's." && latest([], 'p1', COME_BACK.monthNote) === null, JSON.stringify(l));
const weeks = [g('2026-12-07', 900, { new: 100, back: 500 }), g('2026-12-14', 1000, { new: 120, back: 610, days: 2350, web: 700, ios: 260, android: 130 })];
const w = weekView(weeks);
ok('week: how many, and how many of the week before\'s are back', w.n === '1,000' && w.note === '900 the week before' && w.back === '68%' && w.backNote === '610 of the 900 who used it then' && w.days === '2.4 days each, on average.', JSON.stringify(w));
ok('week: everyone in it is one of three', same(w.split.map((s) => s.value), [120, 610, 270]) && w.split.reduce((t, s) => t + s.value, 0) === 1000);
ok('week: nothing to compare it with when a week\'s missing', (() => { const x = weekView([{ ...weeks[0], at: '2026-11-30' }, weeks[1]]); return x.back === '–' && x.note === 'in the week from Monday 14 December'; })());
ok('week: nothing at all, or too few to say', weekView([]) === null && weekView([g('2026-12-14', null)]) === null);
ok('groups: each has a name', same(['', 'src:google', 'src:unknown', 'src:direct', 'state:QLD', 'as:business', 'as:personal'].map(groupName), ['Everyone', 'Came from Google', "We don't know where from", 'Came straight to us', 'In Queensland', 'Businesses', 'Personal members']), JSON.stringify(['', 'src:google', 'src:unknown', 'src:direct', 'state:QLD', 'as:business', 'as:personal'].map(groupName)));
ok('groups: each kind together, only the ones there are', same(groupChoices([{ dim: 'src:google', n: 90 }, { dim: 'as:business', n: 30 }, { dim: 'src:direct', n: 20 }]).map((x) => [x.label, x.options.length]), [['Personal or business', 1], ['Where they came from', 2]]));
ok('chart: weeks', trendLayout([{ day: '2026-12-14', value: 5 }], 400, 'count', 'column', 'weeks').n === 1 && trendCaption([{ day: '2026-12-14', value: 5 }], 'count', false) === 'Latest 5');

// ----- who sees it, and what's said -----
ok('marketing\'s page, in the menu, on the new website only', same(STAFF_PAGES.customers, ['marketing']) && STAFF_NAV.some(([h, t]) => h === '/admin/customers' && t === COME_BACK.title) && NEW_STAFF_PAGES.includes('/admin/customers'));
ok('it says who isn\'t in it, and how long it\'s kept', COME_BACK.howLines.some((x) => x.includes("aren't logged in can't be followed")) && COME_BACK.howLines.some((x) => x.includes(`${COMEBACK_LIMITS.keep} months`)) && COME_BACK.howLines.some((x) => x.includes('asks not to be tracked')));

// ----- what members are told -----
const privacy = (title) => MARKET_PRIVACY.find(([t]) => t === title)?.[1] ?? '';
ok('privacy: what\'s kept, what isn\'t, and that it\'s only totals', ['which days you used Tyrebiter, and whether that was on the website or in an app', 'never what you looked at', 'not when your browser asks not to be tracked', 'only ever looked at as totals'].every((x) => privacy('How you use the site').includes(x)));
ok('privacy: it\'s in what we collect, and how long it\'s kept is the database\'s', privacy('What we collect').includes('the days you use Tyrebiter while logged in') && privacy('How long we keep it').includes(`Which days you used Tyrebiter is kept for ${COMEBACK_LIMITS.keep} months, or until your account is deleted.`));

console.log(`comeback: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
