// On call and the status page (migration 101): the numbers and lists held to the migration, the times as the database
// writes them, the record's lines, and the words (staff: never the agent model's; members: plain).
// node --experimental-strip-types tests/unit/oncall.test.mjs
import fs from 'fs';
import { ONCALL_LIMITS, ONCALL_PAGE, ONCALL_ROLES, PAGE_LEVELS, brisbaneInput, brisbaneLocal, incidentEventLine, nextPageLine, onCallDuration, onCallWhen, problemStarted, roleLabel } from '../../src/lib/onCallWords.ts';
import {
  CLOSING_STATUSES, EXTEND_LIMITS, EXTEND_REASONS, IMPACTS, PAGE_STATES, PART_STATES, POST_STATUSES, SITE_STATUS_PAGE, STATUS_LIMITS, STATUS_PAGE, STATUS_PARTS,
  partLabel, statusLabel, statusWhen,
} from '../../src/lib/statusWords.ts';
import { ACTION_WORDS, extendedNote } from '../../src/lib/adminActions.ts';
import { AUDIT_TARGETS } from '../../src/lib/adminWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const sql = fs.readFileSync(new URL('../../supabase/migrations/20261231000101_on_call.sql', import.meta.url), 'utf8');
const jsonOf = (fn) => JSON.parse(sql.match(new RegExp(`function public\\.${fn}\\(\\) returns jsonb language sql immutable as \\$\\$\\s*select '([^']+)'::jsonb`))[1]);
const call = (f) => { for (const args of [['Pia', '2026-12-23T01:00:00Z', 'x'], [2, 3, 'x', 'y'], [1, true]]) { try { return f(...args); } catch { /* the next */ } } return ''; };
const text = (v) => typeof v === 'function' ? text(call(v)) : typeof v === 'string' ? v : Array.isArray(v) ? v.map(text).join(' ') : v && typeof v === 'object' ? Object.values(v).map(text).join(' ') : String(v ?? '');

// ---------- the numbers and lists, word for word ----------
ok('limits: oncall_limits()', JSON.stringify(jsonOf('oncall_limits')) === JSON.stringify(ONCALL_LIMITS), JSON.stringify(jsonOf('oncall_limits')));
ok('limits: status_limits()', JSON.stringify(jsonOf('status_limits')) === JSON.stringify(STATUS_LIMITS), JSON.stringify(jsonOf('status_limits')));
ok('limits: extend_limits()', JSON.stringify(jsonOf('extend_limits')) === JSON.stringify(EXTEND_LIMITS), JSON.stringify(jsonOf('extend_limits')));
const parts = sql.match(/function public\.status_parts\(\) returns text\[\] language sql immutable as \$\$\s*select array\[([^\]]+)\]/)[1].match(/'([a-z]+)'/g).map((x) => x.slice(1, -1));
ok('parts: status_parts(), in order', JSON.stringify(parts) === JSON.stringify(STATUS_PARTS.map(([k]) => k)), JSON.stringify(parts));
ok('statuses: a problem\'s and planned maintenance\'s, as the table allows them',
  sql.includes(`kind = 'incident' and status in (${POST_STATUSES.incident.map(([k]) => `'${k}'`).join(', ')})`)
  && sql.includes(`kind = 'maintenance' and status in (${POST_STATUSES.maintenance.map(([k]) => `'${k}'`).join(', ')})`)
  && sql.includes(`(status in (${CLOSING_STATUSES.map((k) => `'${k}'`).join(', ')})) = (resolved_at is not null)`));
ok('statuses: the last of each closes it', POST_STATUSES.incident.at(-1)[0] === 'resolved' && POST_STATUSES.maintenance.at(-1)[0] === 'completed');
ok('impacts and reasons, as the tables allow them', sql.includes(`impact text check (impact in (${IMPACTS.map(([k]) => `'${k}'`).join(', ')}))`)
  && sql.includes(`reason text not null check (reason in (${EXTEND_REASONS.map(([k]) => `'${k}'`).join(', ')}))`));
ok('roles, as the table allows them', sql.includes(`role text not null check (role in (${ONCALL_ROLES.map(([k]) => `'${k}'`).join(', ')}))`)
  && roleLabel('primary') === 'On call' && roleLabel('backup') === 'Backup');
ok('part and page states', JSON.stringify(Object.keys(PART_STATES)) === '["ok","minor","major","maintenance"]' && JSON.stringify(Object.keys(PAGE_STATES)) === JSON.stringify(Object.keys(PART_STATES))
  && /'major' when 2 then 'minor' when 1 then 'maintenance' else 'ok'/.test(sql));
ok('labels', partLabel('buying') === 'Bidding and buying' && statusLabel('incident', 'monitoring') === 'Fixed: keeping an eye on it' && statusLabel('maintenance', 'in_progress') === 'Under way'
  && statusLabel('incident', 'nope') === 'nope');

// ---------- times, as the database writes them ----------
ok('status_when(): Brisbane, the day and month in full', statusWhen('2026-12-23T01:00:00Z') === 'Wednesday 23 December, 11:00 am' && statusWhen('2027-01-01T02:05:00Z') === 'Friday 1 January, 12:05 pm'
  && statusWhen('2026-12-22T14:00:00Z') === 'Wednesday 23 December, 12:00 am' && statusWhen('x') === '', statusWhen('2026-12-23T01:00:00Z'));
ok("status_when()'s format", sql.includes(`to_char(p_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am')`));
ok('oncall_when(): the queue\'s short form', onCallWhen('2026-12-22T15:08:00Z') === 'Wed 23 Dec, 1:08 am' && sql.includes(`'FMDy FMDD Mon, FMHH12:MI am'`), onCallWhen('2026-12-22T15:08:00Z'));
ok('oncall_duration(): a minute, minutes, hours, days', onCallDuration(0) === 'a minute' && onCallDuration(60_000) === 'a minute' && onCallDuration(119_000) === 'a minute'
  && onCallDuration(120_000) === '2 minutes' && onCallDuration(10 * 60_000 + 5_000) === '10 minutes'
  && onCallDuration(119 * 60_000) === '119 minutes' && onCallDuration(120 * 60_000) === '2 hours' && onCallDuration(150 * 60_000) === '3 hours'
  && onCallDuration(2879 * 60_000) === '48 hours' && onCallDuration(3 * 86400_000) === '3 days' && onCallDuration(-5) === 'a minute');
ok('the form\'s times are Brisbane time', brisbaneInput('2026-12-23T09:00') === '2026-12-23T09:00:00+10:00' && brisbaneInput('23/12/2026 9am') === null && brisbaneInput('') === null
  && brisbaneLocal(Date.parse('2026-12-22T23:00:00Z')) === '2026-12-23T09:00');

// ---------- a problem's record ----------
const ev = (kind, extra = {}) => ({ at: '2026-12-22T15:00:00Z', kind, level: null, name: 'Pia Staff', me: false, text: false, email: false, note: null, ...extra });
ok('record: opened, another check, again, fixed', incidentEventLine(ev('opened', { note: 'The auction clock has stopped' })) === 'It started: The auction clock has stopped'
  && incidentEventLine(ev('check', { note: "The site isn't loading" })) === "Also failing: The site isn't loading"
  && incidentEventLine(ev('again', { note: 'x' })) === 'Failing again: x' && incidentEventLine(ev('resolved', { name: null })) === "Fixed: nothing's failing now");
ok('record: who was paged, how, at what level', incidentEventLine(ev('page', { level: 1, text: true, email: true })) === 'Texted and emailed Pia Staff (on call)'
  && incidentEventLine(ev('page', { level: 2, email: true })) === 'Emailed Pia Staff (the backup)' && incidentEventLine(ev('page', { level: 3, text: true })) === 'Texted Pia Staff (everyone)'
  && incidentEventLine(ev('page', { level: 3, email: true, note: 'repeat' })) === 'Emailed Pia Staff again' && incidentEventLine(ev('page', { level: 3 })) === 'Told in Tyrebiter Pia Staff (everyone)'
  && PAGE_LEVELS[1] === 'on call');
ok("record: who's on it", incidentEventLine(ev('ack')) === "Pia Staff said they're on it" && incidentEventLine(ev('ack', { me: true })) === "You said you're on it");
ok("record: who replied to the text (migration 103)", incidentEventLine(ev('ack', { note: 'text' })) === "Pia Staff replied to the text to say they're on it"
  && incidentEventLine(ev('ack', { note: 'text', me: true })) === "You replied to the text to say you're on it");
ok("who's on it, and how they said so", ONCALL_PAGE.onItBy('Pia Staff', 'Wed 23 Dec, 3:05 am', false, 'text') === "Pia Staff replied to the text at Wed 23 Dec, 3:05 am to say they're on it."
  && ONCALL_PAGE.onItBy('Pia Staff', 'x', true, 'text') === "You replied to the text at x to say you're on it." && ONCALL_PAGE.onItBy('Pia Staff', 'x', false, 'site') === "Pia Staff said they're on it at x."
  && ONCALL_PAGE.onItBy('Pia Staff', 'x', true) === "You said you're on it at x.");
const began = (at, failing = true) => ({ key: 'x', title: 'x', at, failing, fix: null });
const since = { opened_at: '2026-12-20T15:00:00Z', began: '2026-12-22T15:00:00Z' };
ok("record: when it started is when what it's called by did, which can be days after something small (migration 180)",
  problemStarted({ opened_at: since.opened_at, checks: [began(since.opened_at)] }) === 'Started Mon 21 Dec, 1:00 am'
  && problemStarted({ ...since, checks: [began(since.began), began(since.opened_at)] }) === 'Started Wed 23 Dec, 1:00 am. Something else was failing already.'
  && problemStarted({ ...since, checks: [began(since.began), began(since.opened_at), began('2026-12-21T15:00:00Z'), began(since.opened_at, false)] }) === 'Started Wed 23 Dec, 1:00 am. 2 other things were failing already.');
ok('record: and one that came back began when it first did', problemStarted({ ...since, checks: [began(since.began), began(since.opened_at, false)] }) === 'Started Mon 21 Dec, 1:00 am');
ok('record: who was told what', incidentEventLine(ev('told', { note: 'ack', text: true, email: true })) === "Texted and emailed Pia Staff: someone's on it"
  && incidentEventLine(ev('told', { note: 'fixed', email: true })) === "Emailed Pia Staff: it's fixed"
  && incidentEventLine(ev('told', { note: 'also', text: true, email: true })) === 'Texted and emailed Pia Staff: something else is failing'
  && incidentEventLine(ev('told', { note: 'again', text: true })) === "Texted Pia Staff: it's failing again");

// ---------- what happens next ----------
const nextAt = '2026-12-22T15:10:00Z';
ok('next: to the backup by name', nextPageLine({ status: 'open', level: 1, repeats: 0, next: { at: nextAt, level: 2, name: 'Ben Staff' } })
  === "If nobody says they're on it by Wed 23 Dec, 1:10 am, it goes to Ben Staff, the backup.");
ok('next: to everyone', nextPageLine({ status: 'open', level: 2, repeats: 0, next: { at: nextAt, level: 3, name: null } })
  === "If nobody says they're on it by Wed 23 Dec, 1:10 am, it goes to everyone on the team.");
ok('next: everyone again', nextPageLine({ status: 'open', level: 3, repeats: 1, next: { at: nextAt, level: 3, name: null } })
  === "If nobody says they're on it, everyone on the team is texted again at Wed 23 Dec, 1:10 am.");
ok('next: nothing more once everyone has been paged every time', nextPageLine({ status: 'open', level: 3, repeats: 3, next: null }) === ONCALL_PAGE.exhausted
  && nextPageLine({ status: 'acknowledged', level: 1, repeats: 0, next: null }) === null && nextPageLine({ status: 'open', level: 0, repeats: 0, next: null }) === null);
ok('how it works says the numbers', ONCALL_PAGE.how().join(' ').includes('within 10 minutes') && ONCALL_PAGE.how().join(' ').includes('every 30 minutes, 3 more times')
  && ONCALL_PAGE.how().join(' ').includes('within 30 minutes'));

// ---------- the staff actions ----------
ok('actions: moving closes, counted', extendedNote({ listings: 1 }) === ACTION_WORDS.extendedOne && extendedNote({ listings: 38903 }) === 'Done: 38903 auctions close later, and their bidders, watchers and sellers have been told.'
  && extendedNote(null) === 'Done: 0 auctions close later, and their bidders, watchers and sellers have been told.');
ok('actions: the admin log names the shift, the staff member, the problem or the post', ['shiftId', 'staffId', 'incidentId', 'postId'].every((k) => AUDIT_TARGETS.includes(k))
  && AUDIT_TARGETS.indexOf('shiftId') > AUDIT_TARGETS.indexOf('patternId'));

// ---------- the words ----------
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;
for (const [name, v] of Object.entries({ ONCALL_PAGE, SITE_STATUS_PAGE, STATUS_PAGE, PAGE_STATES, PART_STATES, POST_STATUSES, IMPACTS, EXTEND_REASONS, STATUS_PARTS })) {
  const t = text(v);
  ok(`${name}: never the agent model's words`, !AGENT.test(t), t.match(AGENT)?.[0]);
  ok(`${name}: a listing is a listing, never a lot`, !/\blots?\b/i.test(t), t.match(/\blots?\b/i)?.[0]);
}
// the migration's own words (the texts, emails and notices it writes)
const said = [...sql.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]).filter((x) => / /.test(x) && !x.includes('\n') && !/\b(select|from|where|update|insert)\b/.test(x)).join(' | ');
ok("the migration's words: never a vehicle or a lot", !/\bvehicles?\b|\blots?\b|premium|hammer|deposit/i.test(said), said.match(/\bvehicles?\b|\blots?\b|premium|hammer|deposit/i)?.[0]);
ok("the migration's words: the pages and what members are told", sql.includes("'Site problem: '") && sql.includes("'Nobody''s on it yet: '") && sql.includes("'Still nobody on it: '")
  && sql.includes("'More time to bid: '") && sql.includes("'Your auction closes later: '") && sql.includes("Tyrebiter wasn''t working properly around when it was due to close"));
ok('members: the page says closes move when the site has problems', /move those auctions' closes later/.test(STATUS_PAGE.closes) && STATUS_PAGE.affects(['website', 'buying']) === 'Affects: website, bidding and buying');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
