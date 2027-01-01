// Alarms, the doors our team can shut in a hurry, and one member's account locked (migration 184; register section 134): the database's
// lists and the staff pages' words say the same, every function the migration writes out again is the one before with only its own change,
// and nothing that's there to be found says so.
// node --experimental-strip-types tests/unit/alarms.test.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';
import { ALARMS_PAGE, CASHOUTS_SHUT, DOORS, DOOR_ORDER, DOOR_ROLES, LOCK_CARD, LOCK_QUEUE, lockLine, lockTitle } from '../../src/lib/alarmWords.ts';
import { STAFF_ACTIONS, STAFF_PAGES, STAFF_TOUCH } from '../../src/lib/staffRoles.ts';
import { queueDetail, queueFromLine, queueLink, queueTitle } from '../../src/lib/queueWords.ts';
import { HELD } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('184_alarms');
const now = (name) => fnText(sql, name);

// ----- the doors -----
const doors = JSON.parse(fnText(sql, 'security_doors').match(/select '(\{[^']+\})'::jsonb/)[1]);
ok('doors: who can shut each, as the database has it', JSON.stringify(doors) === JSON.stringify(DOOR_ROLES), JSON.stringify(doors));
ok('doors: each has its words, and is shown in the order it is reached for', DOOR_ORDER.length === 5 && [...DOOR_ORDER].sort().join() === Object.keys(DOORS).sort().join() && DOOR_ORDER.every((k) => DOOR_ROLES[k])
  && DOOR_ORDER.every((k) => DOORS[k].name && DOORS[k].does && DOORS[k].press && DOORS[k].ask) && DOOR_ORDER.filter((k) => k !== 'everyone').every((k) => DOORS[k].again && DOORS[k].openNow && DOORS[k].shutNow));
ok('doors: anyone who could shut one can send the action, and it wants their passkey again', [...new Set(Object.values(DOOR_ROLES).flat())].sort().join() === [...STAFF_ACTIONS.door].sort().join() && ['door', 'account-lock', 'alarm-close'].every((a) => STAFF_TOUCH.includes(a)));
ok('doors: only an owner opens one again, and the database says so', /if p_open and not \('owner' = any \(v_roles\)\) then raise exception 'security_door:only an owner can open it again'/.test(now('admin_door')));
ok('doors: everybody is logged out the moment it is pressed, but for whoever pressed it', /'keep', case when p_door = 'everyone' then staff_session\(\) end/.test(now('admin_door')) && /'out', value -> 'everyone' -> 'at'/.test(sql));
ok('doors: money going out asks at its own table, whatever asked for it', /create trigger aa_withdrawals_shut before insert on public\.balance_withdrawals/.test(sql) && /before update of status on public\.balance_withdrawals\s+for each row when \(new\.status = 'paid'/.test(sql));
ok("doors: who opens the page", JSON.stringify(STAFF_PAGES.alarms) === '["safety","tech"]');
// the API: what's refused, and what goes on whatever's shut
const ended = read('api/src/Tyrebiter.Api/Security/EndedSessions.cs');
const goesOn = [...ended.slice(ended.indexOf('GoesOn ='), ended.indexOf('];', ended.indexOf('GoesOn ='))).matchAll(/"(\/api\/[^"]+)"/g)].map((m) => m[1]);
ok('doors: nothing new taken still lets people in and out, our team work, and money that has been paid be written down', ['/api/auth', '/api/admin', '/api/cron', '/api/stripe', '/api/oncall', '/api/alarms'].every((p) => goesOn.includes(p)), goesOn.join());
ok('doors: and nothing that buys, sells, pays or changes anything', !goesOn.some((p) => /bid|offer|buy|listing|balance|purchase|seller|cards|profile|account|watch$|store|chats|disputes|services|couriers/.test(p)), goesOn.join());
ok('doors: other software is all of it', ['/api/partner', '/api/v1', '/api/oauth', '/api/feeds', '/api/shops'].every((p) => ended.includes(`"${p}"`)));
ok('words: what members are told is that nothing of theirs has changed', /Nothing of yours has changed/.test(HELD.changes) && /Nothing of yours has changed/.test(HELD.software) && /still on your balance/.test(HELD.cashouts)
  && !/hack|attack|breach|stolen/i.test(Object.values(HELD).join(' ')));

// ----- alarms -----
ok('alarms: one of a kind open at a time, and it stays until somebody says what it was', /create unique index security_alarms_open on public\.security_alarms \(key\) where closed_at is null/.test(sql) && /char_length\(v_note\) not between 5 and 300 then raise exception 'reason_needed'/.test(now('admin_alarm_close')));
ok("alarms: what's rung first wakes somebody", /when p_key like 'security\.%' then -1/.test(now('oncall_rank')));
ok('alarms: the first few minutes are on the page, in order, ending with the plan', ALARMS_PAGE.first.length === 5 && /On call/.test(ALARMS_PAGE.first[0]) && /docs\/break-in\.md/.test(ALARMS_PAGE.first[4]) && read('docs/break-in.md').length > 2000);
ok('alarms: how many passwords are tried, said as it is', ALARMS_PAGE.guesses(0, 0) === "Nobody we don't know has tried a password in the last day." && ALARMS_PAGE.guesses(1, 3) === "1 wrong password from devices we don't know in the last day, out of 3 tried."
  && ALARMS_PAGE.guesses(1234, 2000).startsWith('1,234 wrong passwords'));

// ----- what's there to be found -----
const alarms = read('api/src/Tyrebiter.Api/Security/Alarms.cs');
ok("found: a member who isn't real is like any other in the database, and nothing there says which they are", !/decoy|pretend|fake|honey/i.test(now('decoy_member').split('\n').slice(3).join('\n').replace(/--.*/g, '')) && /SoftSecret\("decoy"\)/.test(alarms));
ok('found: our own pages never say there are any', !/decoy|pretend|isn't real|aren't real|bait|honey/i.test(JSON.stringify([ALARMS_PAGE, DOORS, LOCK_CARD, LOCK_QUEUE, CASHOUTS_SHUT])) && !/Decoy|Pretend/.test(read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Alarms.cs')));

// ----- one member's account -----
const m181 = migration('181_accounts_locked').sql;
const kinds = [...m181.slice(m181.indexOf('create table signin.changes ('), m181.indexOf('what text not null', m181.indexOf('create table signin.changes ('))).matchAll(/'(\w+)'/g)].map((m) => m[1]);
ok('locked: every change a member can say was not them has its words', kinds.length > 12 && kinds.filter((k) => !['locked', 'opened'].includes(k)).every((k) => lockTitle(k) !== lockTitle('something else')), kinds.filter((k) => lockTitle(k) === lockTitle('something else')).join());
ok('locked: what was put back, in words', lockLine({ email_back: true, mobile: true, business: false, bank: 2, steps: 1, held: 1, sales: 2 })
  === 'Put back: their email address, their mobile and the account their buyers pay. 1 second step that was added taken off. 1 cash-out held. 2 buyers who still have to pay told which account is right. 2 sales of theirs haven\'t been paid for yet.'
  && lockLine({ email_back: false, steps: 0, held: 0, bank: null, mobile: false, business: false, sales: 0 }) === null && lockLine(null) === null, String(lockLine({ email_back: true, mobile: true, business: false, bank: 2, steps: 1, held: 1, sales: 2 })));
const item = { kind: 'locked', id: '7', came: '2027-01-02T00:00:00Z', ready: null, due: '2027-01-04T00:00:00Z', who: { id: 'u-1', name: 'Mia Hart', member: 'mia' }, facts: { why: 'password', opened: false, held: 1 }, claim: null };
ok('locked: in the queue, opening on their own page', queueTitle(item) === "They told us a new password wasn't them" && queueDetail(item) === 'Still locked · 1 cash-out held.' && queueFromLine(item) === 'From Mia Hart'
  && JSON.stringify(queueLink(item)) === '{"path":"/admin/users/u-1","query":{"lock":"7"}}', `${queueTitle(item)} / ${queueDetail(item)}`);
ok('locked: whoever locks it can do nothing else to get in', !/password_hash|password_set|recovery_codes|update signin\.accounts set email/.test(now('admin_account_lock')));

// ----- the functions it writes out again -----
for (const [name, changes] of [
  ['oncall_rank', [["select case when p_key = 'journeys.all'", "select case when p_key like 'security.%' then -1 when p_key = 'journeys.all'"]]],
  ['queue_days', [['{"report": 1,', '{"locked": 1, "report": 1,']]],
  ['staff_queue_roles', [['{"report": ["safety"],', '{"locked": ["safety"], "report": ["safety"],']]],
  ['queue_kind_name', [["case p_kind when 'report'", "case p_kind when 'locked' then 'Somebody in their account' when 'report'"]]],
]) ok(`${name}: as it was, with the new part`, now(name) === withChanges(name, changes, file), (withChanges(name, changes, file) ?? '').slice(0, 200));
const before = functionBefore('queue_items', file);
const samples = before.slice(before.indexOf('  union all'), before.lastIndexOf('\n$$;'));
ok('the queue: everything that was in it still is, as it was, and accounts somebody has been in beside it', before.includes('\n  select * from queue_items_core()\n  union all') && samples.length > 300 && now('queue_items').includes(samples)
  && /from queue_items_core\(\) q\s/.test(now('queue_items')) && now('queue_items').split('union all').length === 3 && /queue_dealt_core\(p_kind, p_item, p_came, p_now\)/.test(now('queue_dealt')));
ok('none of them has been written out again since', writtenAgain(['queue_days', 'staff_queue_roles', 'queue_kind_name', 'queue_items', 'queue_dealt', 'oncall_rank', 'admin_door', 'admin_alarms', 'security_look'], file).length === 0);

// ----- the plan (docs/break-in.md): what it names is really called that -----
const plan = read('docs/break-in.md').replace(/\s+/g, ' ');
const secrets = [...read('infra/secrets.tf').matchAll(/^\s+"([a-z][a-z-]+)"\s+= "(?:api|jobs|both|web|nobody)"/gm)].map((m) => m[1]);
const named = [...new Set([...plan.slice(plan.indexOf('## Change every key'), plan.indexOf('## Who has to be told')).matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)].map((m) => m[1]))];
ok('the plan: every key it says to change is one there is', named.length > 15 && named.every((n) => secrets.includes(n)), named.filter((n) => !secrets.includes(n)).join());
const byHand = ['supabase-database-url', 'supabase-database-ca', 'supabase-secret-key', 'jwt-secret', 'database-reads-url', 'search-api-key', 'shopify-client-secret', 'owner-key'];
ok("the plan: and every key there is, but Supabase's, which is gone by then, and the ones that go with another", secrets.every((n) => named.includes(n) || byHand.includes(n)), secrets.filter((n) => !named.includes(n) && !byHand.includes(n)).join());
const tf = readdirSync(new URL('../../infra/', import.meta.url)).filter((f) => f.endsWith('.tf')).map((f) => read(`infra/${f}`)).join('\n');
ok('the plan: what Terraform makes again is there to be made again', [...plan.matchAll(/-replace=random_password\.([a-z_]+)/g)].every((m) => tf.includes(`resource "random_password" "${m[1]}"`)));
const workflows = readdirSync(new URL('../../.github/workflows/', import.meta.url)).map((f) => read(`.github/workflows/${f}`));
ok('the plan: each of GitHub\'s it sends people to', [...plan.matchAll(/GitHub → Actions → \*\*([^*]+)\*\*/g)].length >= 3 && [...plan.matchAll(/GitHub → Actions → \*\*([^*]+)\*\*/g)].every((m) => workflows.some((w) => w.includes(`name: ${m[1]}\n`)))
  && workflows.some((w) => w.includes('Put the version before back') && w.includes('Put up settings Terraform has changed')));
const rung = [alarms, read('api/src/Tyrebiter.Api/Early/Rounds.cs'), read('api/src/Tyrebiter.Api/Endpoints/VersionEndpoints.cs'), sql.replaceAll("''", "'"), read('infra/watched.tf')].join('\n');
ok('the plan: each alarm by the words it comes with', ['Somebody has read our secrets', 'Somebody has a copy of our database', 'Somebody has a list of our members', "Our pages aren't as we built them", "One of the website's servers isn't running what we built", "members say somebody's been in their accounts", 'Far more money than usual is being cashed out', "Somebody's trying stolen passwords"]
  .every((t) => plan.includes(t) && rung.includes(t)), ['Somebody has read our secrets', 'Somebody has a copy of our database', 'Somebody has a list of our members', "Our pages aren't as we built them", "One of the website's servers isn't running what we built", "members say somebody's been in their accounts", 'Far more money than usual is being cashed out', "Somebody's trying stolen passwords"].filter((t) => !plan.includes(t) || !rung.includes(t)).join(' | '));
ok('the plan: nobody\'s number is in it but those anybody can look up', [...read('docs/break-in.md').matchAll(/\b(?:\+?61|0)[\d ]{8,}\b/g)].length === 0);

// ----- every staff page of its own -----
ok('the page: the new website only, its own route', /path: 'alarms'/.test(read('web/src/app/pages/admin/routes.ts')) && !readdirSync(new URL('../../src/app/admin', import.meta.url)).includes('alarms'));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
