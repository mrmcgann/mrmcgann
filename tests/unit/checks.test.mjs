// A person checks some of what Claude passed (migration 170; register section 125): the limits are the database's, how sure we
// can be is said honestly, and the functions written out again changed only as they needed to.
import fs from 'fs';
import { CHECKS_PAGE, SAMPLE_LEAST, SAMPLE_LIMITS, flagsLine, missedLine, missedReasons, missedRules, sampleTitle, shareRange, shareWords } from '../../src/lib/checkWords.ts';
import { SCREEN_LIMITS, SCREEN_PAGE, screenReasonsFor } from '../../src/lib/screenWords.ts';
import { QUEUE_DAYS, queueDetail, queueFromLine, queueLink, queueTitle } from '../../src/lib/queueWords.ts';
import { QUEUE_ROLES, STAFF_ACTIONS, STAFF_PAGES, staffCanDo } from '../../src/lib/staffRoles.ts';
import { NEW_STAFF_PAGES, STAFF_NAV } from '../../src/lib/staffWords.ts';
import { fnText, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const { file, sql } = migration('170_sample_checks');

// ----- the database's limits, and the setting it starts with -----
ok('limits: sample_limits()', JSON.stringify(JSON.parse(sql.match(/select '(\{"week"[^']+\})'::jsonb/)[1])) === JSON.stringify(SAMPLE_LIMITS), JSON.stringify(SAMPLE_LIMITS));
ok('ten a week to begin with', sql.includes(`'{"sample": ${SAMPLE_LIMITS.week}}'::jsonb where key = 'screening'`));
ok('the page\'s 90 days and 12 months are the database\'s', CHECKS_PAGE.over(SAMPLE_LIMITS.window) === 'The last 90 days' && CHECKS_PAGE.overYear.includes('12 months') && SAMPLE_LIMITS.year === 365 && CHECKS_PAGE.rulesLead.includes('90 days'));
ok('the photos an owner can choose are the checks\' own most', sql.includes(`not between 0 and ${SCREEN_LIMITS.photosMax} then`) && CHECKS_PAGE.photosHint.includes(String(SCREEN_LIMITS.photosMax)));
ok('about three in ten are questions, as the page says', SAMPLE_LIMITS.questions === 0.3 && CHECKS_PAGE.howLines[0].includes('about three in ten') && CHECKS_PAGE.howLines[0].includes('the last week') && SAMPLE_LIMITS.days === 7);

// ----- the functions written out again: only what they needed -----
const now = (n) => fnText(sql, n);
for (const [name, changes] of [
  ['queue_days', [['"lender": 2,', '"lender": 2, "sample": 5,']]],
  ['staff_queue_roles', [['"chat": ["safety"],', '"chat": ["safety"], "sample": ["safety"],']]],
  ['admin_screen_checks', [["'cleared_note', c.cleared_note", "'cleared_note', c.cleared_note, 'cleared_right', c.cleared_right", 2], ["'cleared_note', h.cleared_note", "'cleared_note', h.cleared_note, 'cleared_right', h.cleared_right"]]],
  ['admin_screen_again', [['cleared_at = null, cleared_by = null, cleared_note = null', 'cleared_at = null, cleared_by = null, cleared_note = null, cleared_right = null']]],
  ['staff_page_roles', [
    ['"reports": ["safety"], "questions": ["safety"],', '"reports": ["safety"], "checks": ["safety"], "questions": ["safety"],'],
    ['"balances": ["finance"], "money": ["finance"],', '"waits": ["support", "safety", "finance", "sales", "tech"],\n    "balances": ["finance"], "money": ["finance"], "month-end": ["finance"],'],
    ['"insights": ["marketing"],', '"insights": ["marketing"], "customers": ["marketing"],']]],
]) ok(`${name}: as it was, with the new part`, now(name) === withChanges(name, changes, file), (withChanges(name, changes, file) ?? '').slice(0, 160));
// (migration 178 adds the Updates page to who opens what, 179 the Backup city's, 180 Early warning's and 182 Two people, and 184 the queue's accounts locked: safeupdates.test.mjs, backupcity.test.mjs, earlywarning.test.mjs, staffroles.test.mjs and alarms.test.mjs hold theirs to the one before)
const since = writtenAgain(['queue_days', 'staff_queue_roles', 'admin_screen_checks', 'admin_screen_again', 'staff_page_roles', 'admin_screen_clear'], file).filter((f) => !/000(178|179|180|182|184)_/.test(f));
ok('none of them has been written out again since but by migrations 178, 179, 180, 182 and 184', since.length === 0, since.join());
ok('the queue\'s own kinds are read as they were, and the new one beside them', /alter function public\.queue_items\(\) rename to queue_items_core;/.test(sql) && /select \* from queue_items_core\(\)\s+union all/.test(now('queue_items')));

// ----- a share, and how sure we can be -----
const r = (a, b) => { const x = shareRange(a, b); return x && [Math.round(x.low * 1000) / 10, Math.round(x.high * 1000) / 10]; };
ok('range: Wilson\'s, for none, one, half and all', shareRange(0, 0) === null && JSON.stringify([r(0, 60), r(1, 60), r(10, 20), r(20, 20)]) === JSON.stringify([[0, 6], [0.3, 8.9], [29.9, 70.1], [83.9, 100]]), JSON.stringify([r(0, 60), r(1, 60), r(10, 20), r(20, 20)]));
ok('range: more looked at is surer', shareRange(0, 500).high < shareRange(0, 60).high && shareRange(10, 1000).high - shareRange(10, 1000).low < shareRange(1, 100).high - shareRange(1, 100).low);
for (const [x, said] of [[0, 'none'], [1, 'all'], [0.0004, 'under 0.1%'], [0.003, '0.3%'], [0.06, '6%'], [0.0885, '8.9%'], [0.123, '12%'], [0.999, '99%']]) ok(`share: ${x}`, shareWords(x) === said, shareWords(x));
ok('missed: nothing said about how often until there are enough', missedLine('listing', SAMPLE_LEAST - 1, 1).includes("That's too few to say") && !missedLine('listing', SAMPLE_LEAST, 1).includes('too few'));
for (const [k, n, m, said] of [
  ['listing', 0, 0, "Nobody's looked at a listing it passed yet."], ['question', 0, 0, "Nobody's looked at a question it passed yet."],
  ['listing', 1, 1, "We've looked at 1 listing it passed, and it missed something in it. That's too few to say how often it does (20 or more will)."],
  ['question', 60, 0, "We've looked at 60 questions it passed, and it was right every time. So it's likely missing something in no more than 6% of the questions it passes."],
  ['listing', 400, 3, "We've looked at 400 listings it passed, and it missed something in 3. So it's likely missing something in between 0.3% and 2.2% of the listings it passes."],
]) ok(`missed: ${n} looked at, ${m} missed`, missedLine(k, n, m) === said, missedLine(k, n, m));
ok('flags: nothing, nobody\'s said, a few, and enough for a share', flagsLine({ n: 0, right: 0, fine: 0, gone: 0, waiting: 0 }) === "It hasn't flagged anything in that time." && flagsLine({ n: 3, right: 0, fine: 0, gone: 1, waiting: 2 }).startsWith("Nobody's said yet")
  && flagsLine({ n: 3, right: 1, fine: 1, gone: 0, waiting: 0 }) === "1 of the 2 we've dealt with was right, and 1 looked fine." && flagsLine({ n: 40, right: 30, fine: 4, gone: 5, waiting: 1 }) === "30 of the 34 we've dealt with were right (88%), and 4 looked fine.");

// ----- what it can have missed, and the queue's words -----
for (const kind of ['listing', 'question']) ok(`the rules a ${kind} can break are the checks' own`, JSON.stringify(missedRules(kind).map((x) => x.key)) === JSON.stringify(screenReasonsFor(kind)));
ok('the rules in words', missedReasons(['contact', 'photos']) === 'Contact details, Photos');
const item = (what) => ({ kind: 'sample', id: '7', came: '', ready: null, due: '', who: { id: 'm', name: 'Mel Member', member: null }, facts: { what, title: '2016 Alto', lot: 12, question: 'Still for sale?' }, claim: null, risk: null });
ok('queue: one to look at, opened on its own page', queueTitle(item('listing')) === 'Claude passed 2016 Alto' && queueTitle(item('question')) === 'A question Claude passed on 2016 Alto' && sampleTitle('listing', null) === 'Claude passed a listing'
  && JSON.stringify(queueLink(item('listing'))) === JSON.stringify({ path: '/admin/checks', query: { s: '7' } }) && queueDetail(item('question')).includes('"Still for sale?"') && queueFromLine(item('listing')) === 'Listed by Mel Member');
ok('queue: within five working days, for trust and safety', QUEUE_DAYS.sample === 5 && JSON.stringify(QUEUE_ROLES.sample) === '["safety"]');
ok('a flag can be said to have been right', SCREEN_PAGE.cleared('Sam', 'today', 'Took it out.', true) === 'Sam said it was right today: Took it out.' && SCREEN_PAGE.cleared('Sam', 'today', null) === 'Sam said it looks fine today.');

// ----- who can do what -----
ok('trust and safety\'s page and actions', JSON.stringify(STAFF_PAGES.checks) === '["safety"]' && ['screen-sample', 'screen-settings'].every((a) => JSON.stringify(STAFF_ACTIONS[a]) === '["safety"]') && staffCanDo(['safety'], 'screen-sample', {}) && !staffCanDo(['support'], 'screen-sample', {}));
ok('only an owner turns the checks themselves off, held in the database', /if p \? 'on' or p \? 'photos' then\s+if not \('owner' = any\(staff_roles_of/.test(sql));
ok('in the menu, on the new website only', STAFF_NAV.some(([h, l]) => h === '/admin/checks' && l === CHECKS_PAGE.title) && NEW_STAFF_PAGES.includes('/admin/checks'));
ok('the clock picks them each working morning', (() => { const c = fs.readFileSync(new URL('../../api/src/Tyrebiter.Api/Services/Clock.cs', import.meta.url), 'utf8'); return c.includes('CallAsync("screen_samples_pick")') && /extract\(isodow from v_local\) > 5 then return 0/.test(sql); })());

// what members are told
{
  const { MARKET_HELP, MARKET_PRIVACY } = await import('../../src/content/marketplace.ts');
  const help = MARKET_HELP.flatMap(([, , list]) => list).find(([q]) => q === 'How do you check listings?')?.[1] ?? '';
  ok('members are told our team looks at some of what it passed', help.includes('Our team also checks some of the ones it passed, picked at random') && (MARKET_PRIVACY.find(([t]) => t === 'Checking listings')?.[1] ?? '').includes('Our team also looks at some of what it passed, picked at random'));
}

console.log(`checks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
