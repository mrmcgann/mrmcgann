// How long members wait for our team (migration 171; register section 124): the lists and limits are the database's, a wait
// is put in words the way people say it, and what's overdue always counts against us.
import fs from 'fs';
import { QUEUE_DAYS, QUEUE_KINDS } from '../../src/lib/queueWords.ts';
import { QUEUE_ROLES, STAFF_PAGES } from '../../src/lib/staffRoles.ts';
import { NEW_STAFF_PAGES, STAFF_NAV } from '../../src/lib/staffWords.ts';
import { QUEUE_ASKED, WAIT_LIMITS, WAITS_PAGE, cameRows, onTime, onTimeWords, waitKind, waitWords, wasLine } from '../../src/lib/waitWords.ts';
import { migration } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const { sql } = migration('171_waiting_times');

// ----- the database's lists -----
ok('limits: wait_limits()', JSON.stringify(JSON.parse(sql.match(/select '(\{"months"[^']+\})'::jsonb/)[1])) === JSON.stringify(WAIT_LIMITS));
const asked = sql.match(/queue_asked_kinds\(\) returns text\[\][\s\S]*?select array\[([^\]]+)\]/)[1].match(/'(\w+)'/g).map((x) => x.slice(1, -1));
ok('the kinds a member waits to hear about', JSON.stringify(asked) === JSON.stringify(QUEUE_ASKED));
ok('and every one is a kind there is', QUEUE_ASKED.every((k) => QUEUE_KINDS.some((x) => x.key === k)));
// (migration 184 adds the accounts members say somebody's been in, which nobody waits to hear about)
const m184 = migration('184_alarms').sql;
const names = Object.fromEntries([...m184.slice(m184.indexOf('queue_kind_name(p_kind text)'), m184.indexOf('else p_kind end')).matchAll(/when '(\w+)' then '([^']+)'/g)].map((m) => [m[1], m[2]]));
ok('each kind\'s name in the spreadsheet is the queue\'s', QUEUE_KINDS.every((k) => names[k.key] === k.label) && Object.keys(names).length === QUEUE_KINDS.length, JSON.stringify(QUEUE_KINDS.filter((k) => names[k.key] !== k.label)));
const dealt = sql.slice(sql.indexOf('function public.queue_dealt('), sql.indexOf('end case;')) + (/if p_kind <> 'locked' then return queue_dealt_core\(/.test(m184) ? "when 'locked' then" : '');
ok('when each kind was dealt with is read from its own table', Object.keys(QUEUE_DAYS).every((k) => dealt.includes(`when '${k}' then`)), Object.keys(QUEUE_DAYS).filter((k) => !dealt.includes(`when '${k}' then`)).join());
ok('nothing about whose it was, or who dealt with it, is kept', !/user_id|staff|member|name/.test(sql.slice(sql.indexOf('create table public.queue_waits'), sql.indexOf(');', sql.indexOf('create table public.queue_waits')))));

// ----- a wait in words -----
for (const [h, said] of [[null, '–'], [undefined, '–'], [NaN, '–'], [0, 'under a minute'], [1 / 60, '1 minute'], [0.4, '24 minutes'], [0.99, '59 minutes'], [0.999, '1 hour'], [1, '1 hour'], [5.2, '5 hours'], [23.4, '23 hours'], [23.6, '1 day'], [24, '1 day'], [25, '1 day 1 hour'],
  [28, '1 day 4 hours'], [48.2, '2 days'], [167, '6 days 23 hours'], [168, '7 days'], [180, '8 days'], [700, '29 days']]) ok(`wait: ${h} hours`, waitWords(h) === said, `${waitWords(h)} not ${said}`);

// ----- on time -----
ok('on time: what\'s late counts against it, and nothing says nothing', onTime({ on_time: 9, late: 1 }) === 0.9 && onTime({ on_time: 0, late: 0 }) === null && onTimeWords(null) === '–');
ok('on time: never rounded up to all of them, or down to none', onTimeWords({ on_time: 999, late: 1 }) === '99%' && onTimeWords({ on_time: 1, late: 999 }) === '1%' && onTimeWords({ on_time: 3, late: 0 }) === '100%' && onTimeWords({ on_time: 0, late: 3 }) === '0%');
ok('beside the time before', wasLine('5 hours', '8 hours', 91) === 'It was 8 hours the 3 months before.' && wasLine('5 hours', '5 hours', 28) === 'The same as the 4 weeks before.' && wasLine('5 hours', '–', 28) === '' && wasLine('–', '5 hours', 28) === '');
ok('when they come in: every day of the week, even with nothing', cameRows(null).length === 7 && cameRows([1, 2, 3, 4, 5, 6, 7])[6].label === 'Sunday' && cameRows([1, 2, 3, 4, 5, 6, 7])[6].value === 7);
ok('a kind in words', waitKind('sample') === 'One Claude passed, to check' && waitKind('nope') === 'nope');

// ----- who sees it, and what it says of itself -----
ok('the page is for every role that has something in the queue', JSON.stringify([...STAFF_PAGES.waits].sort()) === JSON.stringify([...new Set(Object.values(QUEUE_ROLES).flat())].sort()));
ok('in the menu, on the new website only', STAFF_NAV.some(([h, l]) => h === '/admin/waits' && l === WAITS_PAGE.title) && NEW_STAFF_PAGES.includes('/admin/waits'));
ok('how it\'s worked out: the overdue ones count, who did what never shows, and how long it\'s kept', WAITS_PAGE.howLines.some((l) => l.includes("What's overdue now counts as late")) && WAITS_PAGE.howLines.some((l) => l.includes('never says who on the team'))
  && WAITS_PAGE.howLines.some((l) => l.includes(`${WAIT_LIMITS.months} months`)));
for (const d of WAIT_LIMITS.periods) ok(`a tab for ${d} days`, /week|month/.test(WAITS_PAGE.tab(d)));
ok('the clock keeps them, and tidies up', (() => { const c = fs.readFileSync(new URL('../../api/src/Tyrebiter.Api/Services/Clock.cs', import.meta.url), 'utf8'); return c.includes('CallAsync("queue_waits_sweep")') && c.includes('CallAsync("queue_waits_prune")'); })());

console.log(`waits: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
