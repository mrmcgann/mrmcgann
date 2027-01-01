// The outside watcher (register section 57): what GitHub's checks read from the site, when it texts and whom (the person
// on call, the backup, everyone, as On call does), "I'm on it" from the issue or a reply with the round's code (register
// section 58), back up and down again, the texts and the issue in plain words (no names on the public issue or log), and
// the script end to end with the site, GitHub and Twilio pretended. node --experimental-strip-types tests/unit/watch.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ISSUE_LINK, REPLY_TRIES, WATCH_CANT, WATCH_CARD, WATCH_ISSUE, WATCH_LIMITS, WATCH_TEXTS, WATCH_WHAT, ackFrom, cantText, freshState, namesLine, needsWatcher, onCallAt,
  readHealth, readState, readWeb, textReplies, watchReport, watchStep, whatKey,
} from '../../src/lib/watchWords.ts';
import { ONCALL_LIMITS } from '../../src/lib/onCallWords.ts';
import { cleanCopy, run, seal, unseal } from '../../scripts/watch.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20261231000102_outside_watcher.sql'), 'utf8');
const jsonOf = (fn) => JSON.parse(sql.match(new RegExp(`function public\\.${fn}\\(\\) returns jsonb language sql immutable as \\$\\$\\s*select '([^']+)'::jsonb`))[1]);
const MIN = 60_000;
const T0 = Date.parse('2026-12-22T17:00:00Z'); // 3:00 am Wednesday in Brisbane
const at = (min) => new Date(T0 + min * MIN).toISOString();

// ---------- the numbers, word for word ----------
ok('limits: watch_limits()', JSON.stringify(jsonOf('watch_limits')) === JSON.stringify(WATCH_LIMITS), JSON.stringify(jsonOf('watch_limits')));
ok('limits: two checks in a row before anyone is texted', WATCH_LIMITS.confirm < WATCH_LIMITS.every && WATCH_LIMITS.confirm > 0);
ok("limits: a run's tries fit in GitHub's 5 minutes", WATCH_LIMITS.tries * WATCH_LIMITS.timeout + (WATCH_LIMITS.tries - 1) * WATCH_LIMITS.gap < 150);

// ---------- what the site said ----------
ok('health: fine', readHealth(200, '{"ok":true}') === 'ok');
ok('health: a check failing is still the site answering', readHealth(503, '{"ok":false,"reason":"check"}') === 'check');
ok('health: the clock', readHealth(503, '{"ok":false,"reason":"clock"}') === 'clock');
ok('health: the database', readHealth(503, '{"ok":false,"reason":"database"}') === 'database');
for (const [s, b] of [[503, '<html>Backend unavailable</html>'], [0, ''], [502, '{"ok":true}'], [200, '{"ok":false}'], [200, '[]'], [503, '{"ok":false,"reason":"other"}'], [200, 'null'], [404, '{}']]) {
  ok(`health: anything else is unreachable (${s} ${b})`, readHealth(s, b) === 'unreachable');
}
ok('website: 200 only', readWeb(200) === 'ok' && readWeb(503) === 'down' && readWeb(0) === 'down' && readWeb(301) === 'down');
ok('what: the API first', whatKey({ api: 'database', web: 'down' }) === 'database' && whatKey({ api: 'unreachable', web: 'down' }) === 'unreachable');
ok('what: the website when the API answers', whatKey({ api: 'ok', web: 'down' }) === 'web' && whatKey({ api: 'check', web: 'down' }) === 'web');
ok('what: nothing', whatKey({ api: 'ok', web: 'ok' }) === null && whatKey({ api: 'check', web: 'ok' }) === null);
ok('who pages: the watcher when nothing inside can', needsWatcher({ api: 'unreachable', web: 'down' }, false) && needsWatcher({ api: 'clock', web: 'ok' }, true)
  && needsWatcher({ api: 'database', web: 'ok' }, true));
ok('who pages: the site, when it answers and the watcher told it (Site health pages through On call)', !needsWatcher({ api: 'ok', web: 'down' }, true) && !needsWatcher({ api: 'check', web: 'down' }, true));
ok("who pages: the watcher, when it couldn't tell the site", needsWatcher({ api: 'ok', web: 'down' }, false));
ok('who pages: nobody when all is well', !needsWatcher({ api: 'ok', web: 'ok' }, false) && !needsWatcher({ api: 'check', web: 'ok' }, true));

// ---------- the rota copy ----------
const pia = { id: 'a1', name: 'Pia Low', mobile: '+61491570201', everyone: true };
const ben = { id: 'a2', name: 'Ben Ng', mobile: '+61491570202', everyone: true };
const cy = { id: 'a3', name: 'Cy Day', mobile: '+61491570203', everyone: true };
const late = { id: 'a4', name: 'Di Late', mobile: '+61491570204', everyone: false };
const sms = { account: 'AC0000', service: 'MG0000', from: null };
const copyOf = (patch = {}) => ({ at: at(-60), alerts: true, texts: true, sms, staff: [pia, ben, cy, late],
  shifts: [{ id: 1, role: 'primary', staff: 'a1', from: at(-600), to: at(6000) }, { id: 2, role: 'backup', staff: 'a2', from: at(-600), to: at(6000) }], ...patch });
let o = onCallAt(copyOf(), T0);
ok('on call: the shifts on now', o.primary?.id === 'a1' && o.backup?.id === 'a2');
o = onCallAt(copyOf({ shifts: [{ id: 1, role: 'primary', staff: 'a1', from: at(-600), to: at(6000) }, { id: 5, role: 'primary', staff: 'a4', from: at(-60), to: at(60) }] }), T0);
ok('on call: the latest shift if two meet (oncall_now())', o.primary?.id === 'a4' && o.backup === null);
o = onCallAt(copyOf({ shifts: [{ id: 1, role: 'primary', staff: 'zz', from: at(-600), to: at(6000) }] }), T0);
ok("on call: someone who can't get texts isn't in the copy, so nobody", o.primary === null);
ok('on call: none at a time outside the shifts', onCallAt(copyOf(), T0 + 7000 * MIN).primary === null && onCallAt(null, T0).primary === null);
ok('names: as a sentence says them', namesLine(['Pia']) === 'Pia' && namesLine(['Pia', 'Ben']) === 'Pia and Ben' && namesLine(['Pia', 'Ben', 'Cy']) === 'Pia, Ben and Cy' && namesLine([]) === null);
ok('names: oncall_names() says them the same way', /when cardinality\(p_names\) = 1 then p_names\[1\]/.test(fs.readFileSync(path.join(root, 'supabase/migrations/20261231000101_on_call.sql'), 'utf8')));

// ---------- the rounds ----------
const down = { api: 'unreachable', web: 'down' };
const up = { api: 'ok', web: 'ok' };
const input = (min, saw = down, patch = {}) => ({ now: at(min), saw, checkedIn: false, canText: true, ack: null, ...patch });
let s = { ...freshState(), copy: copyOf() };
let st = watchStep(s, input(0, up));
ok('fine: nothing to do', !st.texts.length && !st.issue.length && st.state.downSince === null && st.state.round === null);
st = watchStep(s, input(0));
ok('down once: noted, nobody texted yet (it could be a moment)', st.state.downSince === at(0) && !st.texts.length && !st.issue.length);
const once = st.state;
st = watchStep(once, input(3));
ok('down again within the 4 minutes: still waiting', !st.texts.length && st.state.round === null && st.state.downSince === at(0));
st = watchStep(once, input(5));
ok('down two checks in a row: the issue opens', st.issue[0]?.op === 'open' && st.issue[0].title === WATCH_ISSUE.title('unreachable'));
ok('down two checks in a row: the person on call is texted', st.texts.length === 1 && st.texts[0].id === 'a1' && st.texts[0].level === 1 && st.texts[0].kind === 'page');
ok('the text: since when, what, the link, and who next', st.texts[0].body.startsWith('Site down: Tyrebiter\'s been down since Wed 23 Dec, 3:00 am (it can\'t be reached).')
  && st.texts[0].body.includes(ISSUE_LINK) && st.texts[0].body.endsWith(`within ${ONCALL_LIMITS.escalate} minutes, it goes to Ben Ng, the backup.`), st.texts[0].body);
ok('the issue: says who was texted, without their name', st.issue[1]?.op === 'comment' && st.issue[1].body.endsWith('Texted the person on call.') && !st.issue[1].body.includes('Pia'));
let r1 = st.state;
ok('the round: level 1, since it was first seen down', r1.round.level === 1 && r1.round.since === at(0) && r1.round.texted.length === 1 && r1.round.pagedAt === at(5));
r1.round.issue = 41;
st = watchStep(r1, input(14));
ok('9 minutes on: nothing more yet', !st.texts.length && !st.issue.length && st.state.round.level === 1);
st = watchStep(r1, input(15));
ok('10 minutes on: the backup', st.texts.length === 1 && st.texts[0].id === 'a2' && st.texts[0].level === 2
  && st.texts[0].body.startsWith("Nobody's on it yet: Tyrebiter's been down since Wed 23 Dec, 3:00 am (it can't be reached). It went to Pia Low 10 minutes ago. You're the backup"), st.texts[0]?.body);
const r2 = st.state;
st = watchStep(r2, input(26));
ok('10 minutes after that: everyone on the team (the first 20)', st.texts.map((t) => t.id).join() === 'a1,a2,a3' && st.texts.every((t) => t.level === 3)
  && st.texts[0].body.includes('It went to Pia Low and Ben Ng and nobody has said they\'re on it, so it\'s gone to everyone on the team.'), st.texts[0]?.body);
ok('the issue: how many, never who', st.issue[0].body.endsWith('Texted everyone on the team (3 people).'));
let r3 = st.state;
for (let k = 1; k <= ONCALL_LIMITS.repeats; k++) {
  st = watchStep(r3, input(26 + k * ONCALL_LIMITS.repeat - 1));
  ok(`everyone again ${k}: not before ${ONCALL_LIMITS.repeat} minutes`, !st.texts.length);
  st = watchStep(r3, input(26 + k * ONCALL_LIMITS.repeat));
  ok(`everyone again ${k}`, st.texts.length === 3 && st.texts[0].body.startsWith('Still nobody on it: Tyrebiter\'s been down for') && st.issue[0].body.endsWith(`(${k} of ${ONCALL_LIMITS.repeats}).`), st.issue[0]?.body);
  r3 = st.state;
}
st = watchStep(r3, input(26 + 9 * ONCALL_LIMITS.repeat));
ok('then no more', !st.texts.length && st.state.round.repeats === ONCALL_LIMITS.repeats);

// someone on it
const github = (by, min) => ({ by, at: at(min), how: 'github', id: null });
st = watchStep(r2, input(18, down, { ack: github('rory-m', 17) }));
ok("I'm on it: everyone texted hears, by text", st.texts.map((t) => `${t.id}:${t.kind}`).join() === 'a1:ack,a2:ack' && st.texts[0].body.startsWith('Someone\'s on it: rory-m said so on GitHub'));
ok("I'm on it: the issue says so", st.issue[0].body.endsWith(WATCH_ISSUE.ack('rory-m')));
const acked = st.state;
st = watchStep(acked, input(40));
ok("I'm on it: the paging stops", !st.texts.length && !st.issue.length && acked.round.ack.by === 'rory-m');
st = watchStep(acked, input(41, down, { ack: github('someone-else', 41) }));
ok("I'm on it: told once", !st.texts.length && st.state.round.ack.by === 'rory-m');

// back up
st = watchStep(acked, input(50, up));
ok('back up: everyone texted hears', st.texts.map((t) => `${t.id}:${t.kind}`).join() === 'a1:back,a2:back' && st.texts[0].body === WATCH_TEXTS.back('50 minutes'));
ok('back up: the issue closes', st.issue.length === 1 && st.issue[0].op === 'close' && st.issue[0].body.endsWith(WATCH_ISSUE.back('50 minutes')));
ok('back up: kept as the last round', st.state.round === null && st.state.last?.to === at(50) && st.state.last.issue === 41 && st.state.downSince === null);
const back = st.state;
st = watchStep(acked, input(50, { api: 'ok', web: 'down' }, { checkedIn: true }));
ok("the API back but not the website: it doesn't say it's back, and hands over to the site's own alerts", st.texts.length === 2 && st.texts[0].body === WATCH_TEXTS.handed('50 minutes')
  && st.issue[0].op === 'close' && st.issue[0].body.endsWith(WATCH_ISSUE.handed('50 minutes')) && st.state.round === null && st.state.last?.to === at(50), JSON.stringify(st.texts[0]));
// down again soon after
st = watchStep(back, input(60));
ok('down again: confirmed first', !st.texts.length && st.state.downSince === at(60));
st = watchStep(st.state, input(65));
ok('down again within half an hour, someone was on it: the same issue, opened again; they (the person on call) hear',
  st.issue[0].op === 'reopen' && st.issue[0].body.endsWith(WATCH_ISSUE.again('unreachable', '10 minutes')) && st.texts.length === 1 && st.texts[0].kind === 'again' && st.texts[0].id === 'a1'
  && st.texts[0].body.includes('rory-m was on it'), JSON.stringify(st.issue));
ok('down again: its round carries on, still with whoever was on it', st.state.round.issue === 41 && st.state.round.ack.by === 'rory-m' && st.state.last === null);
// down again soon after, nobody on it
const noAck = { ...back, last: { ...back.last, ack: null } };
st = watchStep(watchStep(noAck, input(60)).state, input(65));
ok('down again, nobody was on it: the paging starts again, saying so', st.issue[0].op === 'reopen' && st.texts.length === 1 && st.texts[0].level === 1
  && st.texts[0].body.startsWith('Down again: Tyrebiter\'s been down since Wed 23 Dec, 4:00 am'), st.texts[0]?.body);
// down again much later: a new one
st = watchStep(watchStep(back, input(90)).state, input(95));
ok('down again after half an hour: a new issue', st.issue[0].op === 'open' && st.texts[0].body.startsWith('Site down:'));

// nobody on call, or no backup
s = { ...freshState(), copy: copyOf({ shifts: [{ id: 2, role: 'backup', staff: 'a2', from: at(-600), to: at(6000) }] }) };
st = watchStep(watchStep(s, input(0)).state, input(5));
ok("nobody on call: the backup, saying so", st.texts.length === 1 && st.texts[0].id === 'a2' && st.texts[0].body.includes("Nobody's on call, so it's come to you as the backup."), st.texts[0]?.body);
s = { ...freshState(), copy: copyOf({ shifts: [] }) };
st = watchStep(watchStep(s, input(0)).state, input(5));
ok('nobody on call or backup: everyone, straight away', st.texts.length === 3 && st.texts[0].body.includes("Nobody's on call, so this has gone to everyone on the team."));
s = { ...freshState(), copy: copyOf({ shifts: [{ id: 1, role: 'primary', staff: 'a1', from: at(-600), to: at(6000) }] }) };
st = watchStep(watchStep(s, input(0)).state, input(5));
ok('no backup: the text says everyone is next', st.texts[0].body.endsWith('it goes to everyone on the team.'));
st = watchStep(st.state, input(15));
ok('no backup: everyone next', st.texts.length === 3 && st.texts.every((t) => t.level === 3));

// can't text
for (const [why, state, can] of [[WATCH_CANT.noCopy, { ...freshState() }, true], [WATCH_CANT.noKey, { ...freshState(), copy: copyOf() }, false],
  [WATCH_CANT.noSender, { ...freshState(), copy: copyOf({ sms: null }) }, true], [WATCH_CANT.alertsOff, { ...freshState(), copy: copyOf({ alerts: false }) }, true]]) {
  st = watchStep(watchStep(state, input(0, down, { canText: can })).state, input(5, down, { canText: can }));
  ok(`can't text (${why}): the issue says why, nobody's texted`, !st.texts.length && st.issue[0].op === 'open' && st.issue[0].body.includes(`**Nobody can be texted:** ${why}.`) && st.issue.length === 1);
}
ok('cantText: in order', cantText(null, true) === WATCH_CANT.noCopy && cantText(copyOf(), true) === null && cantText(copyOf(), false) === WATCH_CANT.noKey);
s = { ...freshState(), copy: copyOf({ texts: false }) };
st = watchStep(watchStep(s, input(0)).state, input(5));
ok('texts to the whole team off: the person on call still is', st.texts.length === 1 && st.texts[0].level === 1);
st = watchStep(watchStep(st.state, input(15)).state, input(26));
ok('texts to the whole team off: the team isn\'t, and the issue says so', !st.texts.length && st.issue[0].body.endsWith(WATCH_ISSUE.nobody(WATCH_CANT.textsOff)));
s = { ...freshState(), copy: copyOf({ staff: [], shifts: [] }) };
st = watchStep(watchStep(s, input(0)).state, input(5));
ok('nobody with a mobile: the issue says so', !st.texts.length && st.issue.some((i) => i.body.endsWith(WATCH_ISSUE.nobody(WATCH_CANT.nobody))));

// handing over to the site
s = { ...freshState(), copy: copyOf() };
st = watchStep(watchStep(s, input(0, { api: 'ok', web: 'down' }, { checkedIn: true })).state, input(5, { api: 'ok', web: 'down' }, { checkedIn: true }));
ok('the website down, the API answering and told: the watcher leaves it to Site health', !st.texts.length && !st.issue.length && st.state.downSince === null);
st = watchStep(watchStep(s, input(0, { api: 'clock', web: 'ok' }, { checkedIn: true })).state, input(5, { api: 'clock', web: 'ok' }, { checkedIn: true }));
ok("the checks stopped: the watcher pages, though it checked in", st.texts.length === 1 && st.texts[0].body.includes('(its checks have stopped running)'));
st = watchStep(watchStep(s, input(0, { api: 'ok', web: 'down' })).state, input(5, { api: 'ok', web: 'down' }));
ok("the website down and the site not told: the watcher pages", st.texts.length === 1 && st.texts[0].body.includes("(its website can't be reached)"));

// what it keeps, and what it tells the site
ok('state: anything else starts afresh', JSON.stringify(readState(null)) === JSON.stringify(freshState()) && JSON.stringify(readState({ v: 2 })) === JSON.stringify(freshState()));
const rep = watchReport(r3, down, true, 'mrmcgann/mrmcgann', '9');
ok('report: who was texted by id, once each', JSON.stringify(rep.round.texted) === '["a1","a2","a3"]' && rep.key === true && rep.repo === 'mrmcgann/mrmcgann');
ok('report: never a name or a mobile', !/Pia|Ben|Cy|\+61/.test(JSON.stringify(rep)));

// someone on it, from GitHub
ok('ack: an assignee', JSON.stringify(ackFrom({ assignees: [{ login: 'rory-m' }] }, [], at(0), at(9))) === JSON.stringify({ by: 'rory-m', at: at(9), how: 'github', id: null }));
ok('ack: a comment from someone on the repository, after the round began', ackFrom({ assignees: [] }, [{ user: { login: 'pia-l', type: 'User' }, author_association: 'COLLABORATOR', created_at: at(3) }], at(0), at(9))?.at === at(3));
ok("ack: not from anyone else (it's public)", ackFrom({ assignees: [] }, [{ user: { login: 'x', type: 'User' }, author_association: 'NONE', created_at: at(3) },
  { user: { login: 'github-actions[bot]', type: 'Bot' }, author_association: 'MEMBER', created_at: at(3) }, { user: { login: 'pia-l', type: 'User' }, author_association: 'OWNER', created_at: at(-3) }], at(0), at(9)) === null);

// ---------- replying to say you're on it (register section 58): the round's code, read from Twilio's record ----------
const replying = (patch = {}) => copyOf({ sms: { account: 'AC0000', service: null, from: '+61491570180', replies: true }, ...patch });
s = { ...freshState(), copy: replying() };
st = watchStep(watchStep(s, input(0, down, { code: '9999' })).state, input(5, down, { code: '4821' }));
ok("replies: a round's code is the one from when it began", st.state.round.code === '4821' && JSON.stringify(st.state.round.nudged) === '[]');
ok('replies: its texts ask for it back, the issue last', st.texts[0].body.includes("You're on call. Reply 4821 if you're on it - if nobody does within 10 minutes, it goes to Ben Ng, the backup.")
  && st.texts[0].body.endsWith(`the backup. ${ISSUE_LINK}`), st.texts[0]?.body);
ok("replies: the issue says so", st.issue[0].body.includes("**If you're on it, reply to the text with its code, or assign yourself to this issue**"));
let rr = st.state;
rr.round.issue = 41;
st = watchStep(rr, input(15, down, { code: '1111' }));
ok("replies: the backup's text asks for the same code", st.state.round.code === '4821' && st.texts[0].body.includes("You're the backup: reply 4821 if you're on it - if nobody does within"), st.texts[0]?.body);
rr = st.state;
st = watchStep(watchStep({ ...freshState(), copy: copyOf() }, input(0, down, { code: '4821' })).state, input(5, down));
ok("replies: texts from a sender name (no replies) don't ask for a code", st.texts[0].body.includes(`. If you're on it, assign yourself: ${ISSUE_LINK}`) && !st.texts[0].body.includes('4821')
  && st.issue[0].body.includes("**If you're on it, assign yourself to this issue**"));
st = watchStep({ ...freshState(), copy: replying() }, input(0, down, { code: '48a1' }));
ok("replies: a code is 4 digits", watchStep(st.state, input(5, down)).state.round.code === null);

// what Twilio's record says: the first reply with the code from someone on the team, since the round began
const msg = (from, body, min, more = {}) => ({ from, body, direction: 'inbound', date_sent: new Date(T0 + min * MIN).toUTCString(), to: '+61491570180', ...more });
let said = textReplies([msg(ben.mobile, 'ok 4821 on it', 17), msg(pia.mobile, '4821', 18)], rr.round, rr.copy);
ok('replies: the first with the code says they\'re on it, by name', JSON.stringify(said.ack) === JSON.stringify({ by: 'Ben Ng', at: at(17), how: 'text', id: 'a2' }) && !said.nudge.length, JSON.stringify(said));
said = textReplies([msg(pia.mobile, '4821', -5), msg('+61491570299', '4821', 7), msg(pia.mobile, '4821', 8, { direction: 'outbound-api' }), msg(pia.mobile, '48215', 9),
  msg(pia.mobile, '4 821', 9), { from: pia.mobile }, null, 'x', msg(pia.mobile, '4821', NaN)], rr.round, rr.copy);
ok("replies: not from before the round, anyone not on the team, our own texts, or not the code on its own", said.ack === null, JSON.stringify(said));
said = textReplies([msg(pia.mobile, "I'm on it", 7), msg(pia.mobile, 'again', 8), msg(ben.mobile, 'me too', 9), msg(cy.mobile, 'hi', 9)], rr.round, rr.copy);
ok('replies: someone it texted who replied without the code is told it, once (not someone it never texted, nor before their text)',
  said.ack === null && JSON.stringify(said.nudge) === '["a1"]', JSON.stringify(said));
said = textReplies([...Array(REPLY_TRIES)].map((_, k) => msg(pia.mobile, String(1000 + k), 6 + k)).concat([msg(pia.mobile, '4821', 20), msg(ben.mobile, '4821', 21)]), rr.round, rr.copy);
ok(`replies: ${REPLY_TRIES} codes that matched nothing, then theirs aren't read this round`, said.ack?.id === 'a2', JSON.stringify(said));
ok('replies: nothing to read without a code or a copy', textReplies([msg(pia.mobile, '4821', 7)], { ...rr.round, code: null }, rr.copy).ack === null
  && textReplies([msg(pia.mobile, '4821', 7)], rr.round, null).ack === null && textReplies('x', rr.round, rr.copy).ack === null);

// a reply with the code stops the paging, like GitHub; one without it is told the code, once
st = watchStep(rr, input(18, down, { nudge: ['a1', 'a3', 'a9'] }));
ok("replies: someone it texted who replied without the code is told it (once a round)", st.texts.length === 1 && st.texts[0].id === 'a1' && st.texts[0].kind === 'nudge'
  && st.texts[0].body === WATCH_TEXTS.nudge('4821') && JSON.stringify(st.state.round.nudged) === '["a1"]', JSON.stringify(st.texts));
ok('replies: a nudge is no page', st.state.round.level === 2 && st.state.round.texted.length === rr.round.texted.length);
st = watchStep(st.state, input(19, down, { nudge: ['a1'] }));
ok('replies: told the code once a round', !st.texts.length);
st = watchStep(rr, input(19, down, { ack: { by: 'Ben Ng', at: at(18), how: 'text', id: 'a2' }, nudge: ['a1'] }));
ok("replies: the code: everyone texted hears who replied (by text), and no nudge", st.texts.map((t) => `${t.id}:${t.kind}`).join() === 'a1:ack,a2:ack'
  && st.texts[0].body === WATCH_TEXTS.ack('Ben Ng', at(18), 'text') && st.texts[0].body.startsWith("Someone's on it: Ben Ng replied to the text at Wed 23 Dec, 3:18 am."), JSON.stringify(st.texts));
ok("replies: the issue says someone replied, never who (it's public)", st.issue[0].body.endsWith(WATCH_ISSUE.ack('Ben Ng', 'text')) && !st.issue[0].body.includes('Ben'));
const viaText = st.state;
st = watchStep(viaText, input(40, down, { nudge: ['a1'] }));
ok('replies: on it: nothing more, no nudges', !st.texts.length && !st.issue.length);
let rep2 = watchReport({ ...viaText, replies: true }, down, true, 'mrmcgann/mrmcgann', '9');
ok("replies: the report: the round's code, who replied by id, and that replies are read", rep2.round.code === '4821' && rep2.round.ack === null && rep2.round.ack_id === 'a2'
  && rep2.round.ack_how === 'text' && rep2.replies === true && !/Ben|Pia|\+61/.test(JSON.stringify(rep2)), JSON.stringify(rep2));
rep2 = watchReport(acked, down, true, 'mrmcgann/mrmcgann', '9');
ok("replies: GitHub's acks by name, as before", rep2.round.ack === 'rory-m' && rep2.round.ack_id === null && rep2.round.ack_how === 'github' && rep2.replies === null);
st = watchStep(watchStep(viaText, input(50, up)).state, input(60));
st = watchStep(st.state, input(65));
ok('replies: down again soon after: the same code, the same person told', st.state.round.code === '4821' && st.texts[0]?.kind === 'again' && st.texts[0].body.includes('Ben Ng was on it'), JSON.stringify(st.texts));
ok("replies: the last round's report has no code", watchReport(watchStep(viaText, input(50, up)).state, up, true, 'r/r', '1').last.code === undefined);
ok('replies: a state kept before codes reads back', JSON.stringify(readState({ v: 1, round: { since: at(0), ack: { login: 'rory-m', at: at(3) }, texted: [] } }).round.ack)
  === JSON.stringify({ by: 'rory-m', at: at(3), how: 'github', id: null }) && readState({ v: 1, round: { since: at(0), texted: [] } }).round.code === null
  && JSON.stringify(readState({ v: 1, round: { since: at(0), texted: [], nudged: ['a1', 7] } }).round.nudged) === '["a1"]' && readState({ v: 1 }).replies === null);
// the database's side: the same number of tries, and the codes it keeps
const sql103 = fs.readFileSync(path.join(root, 'supabase/migrations/20261231000103_oncall_replies.sql'), 'utf8');
ok("replies: the same tries as the site's (oncall_text_reply())", sql103.includes(`v_tries >= ${REPLY_TRIES}`));
ok("replies: the site keeps the round's code", sql103.includes("p #>> '{round,code}' ~ '^[0-9]{4}$'") && /'ack_how', case when r ->> 'ack_how' in \('github', 'text'\)/.test(sql103));

// ---------- the words ----------
const gsm = /^[A-Za-z0-9 @£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà]*$/;
const sample = { again: false, first: false, since: at(0), what: 'database', backup: 'Ben Ng', paged: 'Pia Low', ago: '12 minutes', downFor: '45 minutes' };
const bodies = [1, 2, 3, 4].flatMap((n) => [null, '4821'].flatMap((code) => [WATCH_TEXTS.page(n, { ...sample, code }), WATCH_TEXTS.page(n, { ...sample, first: true, again: true, backup: null, code })]))
  .concat([WATCH_TEXTS.ack('rory-m', at(0)), WATCH_TEXTS.ack('Pia Low', at(0), 'text'), WATCH_TEXTS.again('web', '5 minutes', 'rory-m'), WATCH_TEXTS.back('35 minutes'),
    WATCH_TEXTS.handed('35 minutes'), WATCH_TEXTS.test('github'), WATCH_TEXTS.test('cloudflare'), WATCH_TEXTS.nudge('4821')]);
const long = 'https://github.com/mrmcgann/mrmcgann/issues/1234';
ok('texts: plain characters a text message carries (no curly quotes or dashes)', bodies.every((b) => gsm.test(b.replace(ISSUE_LINK, long))), bodies.find((b) => !gsm.test(b.replace(ISSUE_LINK, long))));
ok('texts: two text messages at most', bodies.every((b) => b.replace(ISSUE_LINK, long).length <= 306), Math.max(...bodies.map((b) => b.replace(ISSUE_LINK, long).length)));
const longNames = [1, 2, 3, 4].map((n) => WATCH_TEXTS.page(n, { ...sample, backup: 'Alexandra Papadopoulos-Nguyen', paged: 'Alexandra Papadopoulos-Nguyen and Bartholomew Fitzgerald', code: '4821' }).replace(ISSUE_LINK, long));
ok('texts: three at most, even with long names', longNames.every((b) => b.length <= 459), Math.max(...longNames.map((b) => b.length)));
const issueWords = [WATCH_ISSUE.body(at(0), 'clock', WATCH_CANT.noKey), WATCH_ISSUE.body(at(0), 'clock', null, true), ...Object.keys(WATCH_WHAT).map((k) => WATCH_ISSUE.title(k)), WATCH_ISSUE.paged(3, 3, 0),
  WATCH_ISSUE.ack('rory-m'), WATCH_ISSUE.ack('Pia Low', 'text'), WATCH_ISSUE.back('a minute')].join('\n');
ok("the issue: points to the status page's own button", WATCH_ISSUE.body(at(0), 'clock', null).includes('Actions → Post to the status page')
  && fs.readFileSync(path.join(root, '.github/workflows/status-notice.yml'), 'utf8').includes('name: Post to the status page'));
const withCities = (what, cities) => WATCH_ISSUE.body(at(0), what, null, false, cities);
ok('the issue: how everyone\'s moved to the backup city, only when there is one and the city could be what\'s gone', withCities('unreachable', true).includes('Actions → Backup city → Run workflow → lost') && withCities('database', true).includes('Backup city')
  && !withCities('clock', true).includes('Backup city') && !withCities('web', true).includes('Backup city') && !withCities('unreachable', false).includes('Backup city')
  && fs.readFileSync(path.join(root, '.github/workflows/cities.yml'), 'utf8').includes('\nname: Backup city\n') && /- "lost: /.test(fs.readFileSync(path.join(root, '.github/workflows/cities.yml'), 'utf8')));
st = watchStep(watchStep(s, { ...input(0), cities: true }).state, { ...input(5), cities: true });
ok('the issue is opened saying so', st.issue.find((x) => x.op === 'open')?.body.includes('Backup city') === true);
const staffWords = [issueWords, withCities('unreachable', true), ...Object.values(WATCH_CANT), ...bodies, ...Object.values(WATCH_CARD).map((v) => (typeof v === 'function' ? v('x', 'y', 'z') : v))].join('\n');
ok("staff words: never the agent model's", !/\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i.test(staffWords) && !/\blots?\b/i.test(staffWords));

// ---------- the script: sealed state, the copy, and a night's outage end to end ----------
const secret = 'w'.repeat(48);
const sealed = seal(secret, { v: 1, copy: copyOf(), downSince: null, round: null, last: null });
ok('sealed: back with the same secret', unseal(secret, sealed)?.copy?.staff?.[0]?.mobile === '+61491570201');
// changed: its first character, to another (an "A" left as "A" would change nothing, one time in 64)
const changed = sealed.replace(/"data":"(.)/, (_, c) => `"data":"${c === 'A' ? 'B' : 'A'}`);
ok('sealed: nothing with another, or once changed', changed !== sealed && unseal('x'.repeat(48), sealed) === null && unseal(secret, changed) === null && unseal(secret, 'nope') === null);
// every name and mobile it holds, whole: three letters of one turn up in sealed text by chance, one time in seventy
ok('sealed: no mobile or name in the clear', copyOf().staff.every((x) => x.name.includes(' ') && !sealed.includes(x.name) && !sealed.includes(x.mobile)));
ok('copy: only its own shape', cleanCopy({ at: at(0), alerts: true, texts: false, sms, shifts: [{ id: 1, role: 'primary', staff: 'a1', from: at(0), to: at(9) }, { id: 'x' }],
  staff: [pia, { id: 'b', name: 'B', mobile: '0491' }, { id: 'c', name: '<b>', mobile: '+61491570205', everyone: 'yes', extra: 1 }] })?.staff.length === 2
  && cleanCopy({ shifts: [], staff: [] }).sms === null && cleanCopy([]) === null && cleanCopy({ staff: [] }) === null);

const world = { api: 'ok', web: 'ok', checkIn: 200, net: true, twilio: 201, assignees: [], issue: 7, clock: T0 };
const calls = [];
const respond = (status, body) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const fakeFetch = async (url, init = {}) => {
  calls.push({ url, method: init.method ?? 'GET', body: init.body, headers: init.headers });
  if (!world.net) throw new Error('offline');
  const u = new URL(url);
  if (u.host === 'tyrebiter.example') {
    if (u.pathname === '/api/health') {
      if (world.api === 'unreachable') throw new Error('refused');
      return world.api === 'ok' ? respond(200, { ok: true }) : respond(503, { ok: false, reason: world.api });
    }
    if (u.pathname === '/healthz') return world.web === 'ok' ? respond(200, 'ok') : respond(503, '<html>Error 503</html>');
    if (u.pathname === '/api/watcher') return world.checkIn === 200 ? respond(200, { ...(world.copy ?? copyOf()), at: new Date(world.clock).toISOString() }) : respond(world.checkIn, '{}');
  }
  if (u.host === 'api.github.com') {
    if (u.pathname === '/rate_limit') return respond(200, {});
    if (u.pathname.endsWith('/issues') && init.method === 'POST') return respond(201, { number: world.issue });
    if (u.pathname.endsWith('/comments')) return init.method === 'POST' ? respond(201, {}) : respond(200, []);
    if (/\/issues\/\d+$/.test(u.pathname)) return init.method === 'PATCH' ? respond(200, {}) : respond(200, { assignees: world.assignees });
    if (u.pathname.endsWith('/lock')) return respond(204, '');
  }
  if (u.host === 'api.twilio.com') {
    // Twilio's record of the messages to the on-call number (the replies), or sending one
    if ((init.method ?? 'GET') === 'GET') return world.list === 200 ? respond(200, { messages: world.inbox ?? [] }) : respond(world.list, { code: 20003, message: 'Authenticate' });
    return respond(world.twilio, world.twilio === 201 ? { sid: 'SM1' } : { code: 20003, message: 'Authenticate' });
  }
  throw new Error(`unexpected ${url}`);
};
let kept = null;
const logs = [], masks = [], outputs = [];
const io = {
  fetch: fakeFetch, sleep: async () => {}, now: () => new Date(world.clock), read: () => kept, write: (t) => { kept = t; }, mask: (v) => masks.push(v),
  output: (k, v) => outputs.push(`${k}=${v}`), summary: (l) => logs.push(l), log: { info: (m) => logs.push(m), error: (m) => logs.push(m) },
};
const env = { SITE: 'https://tyrebiter.example/', WATCH_SECRET: secret, TWILIO_KEY_SID: 'SK0000', TWILIO_KEY_SECRET: 'keysecret', GITHUB_TOKEN: 'ghs_x', GITHUB_REPOSITORY: 'mrmcgann/mrmcgann', GITHUB_RUN_ID: '9' };
const texts = () => calls.filter((c) => c.url.startsWith('https://api.twilio.com/') && c.method === 'POST').map((c) => Object.fromEntries(new URLSearchParams(c.body)));
const step = async (min, patch = {}, e = env) => { Object.assign(world, patch, { clock: T0 + min * MIN }); calls.length = 0; outputs.length = 0; return run(e, io); };

ok('setup: no address, no run', (await step(0, {}, { ...env, SITE: '' })) === 1 && (await step(0, {}, { ...env, SITE: 'http://tyrebiter.example' })) === 1);
ok('setup: no secret, no run', (await step(0, {}, { ...env, WATCH_SECRET: 'short' })) === 1);
let code = await step(0);
ok('all well: it checks in and keeps the copy, sealed', code === 0 && outputs.includes('save=true') && unseal(secret, kept)?.copy?.staff?.length === 4 && !texts().length);
const sent = JSON.parse(calls.find((c) => c.url === 'https://tyrebiter.example/api/watcher').body);
ok('check-in: what it saw, with the secret, never a name', sent.saw.api === 'ok' && sent.key === true && sent.run === '9'
  && calls.find((c) => c.url.endsWith('/api/watcher')).headers.Authorization === `Bearer ${secret}` && !/Pia|\+61/.test(JSON.stringify(sent)));
ok('it asks fresh each time (never the edge\'s copy)', calls.filter((c) => c.url.includes('/api/health?watch=') || c.url.includes('/healthz?watch=')).length === 2);
ok('the mobiles and names are masked in the log', masks.includes('+61491570201') && masks.includes('Pia Low'));
code = await step(5);
ok('all well again: nothing new to keep', code === 0 && outputs.includes('save=false'));
code = await step(10, { api: 'unreachable', web: 'down', checkIn: 0 });
ok('down once: noted', code === 0 && outputs.includes('save=true') && !texts().length && unseal(secret, kept).downSince === at(10));
ok('down: it tried three times, 20 seconds apart', calls.filter((c) => c.url.includes('/api/health')).length === WATCH_LIMITS.tries);
code = await step(15, { assignees: [] });
const t1 = texts();
// the one link in the text is the issue's, exactly (the link ends at a space or the end of the text)
const t1Links = t1.length ? t1[0].Body.match(/https:\/\/\S+/g) ?? [] : [];
ok('down twice: the person on call is texted, with the issue\'s link', code === 0 && t1.length === 1 && t1[0].To === '+61491570201' && t1[0].MessagingServiceSid === 'MG0000'
  && t1Links.length === 1 && t1Links[0] === 'https://github.com/mrmcgann/mrmcgann/issues/7', JSON.stringify(t1));
ok('down twice: the issue is opened and locked (only the team can say they\'re on it)', calls.some((c) => c.url.endsWith('/repos/mrmcgann/mrmcgann/issues') && c.method === 'POST')
  && calls.some((c) => c.url.endsWith('/issues/7/lock') && c.method === 'PUT'));
ok('twilio: with the key, never the account\'s own token', calls.find((c) => c.url.startsWith('https://api.twilio.com/')).headers.Authorization === `Basic ${Buffer.from('SK0000:keysecret').toString('base64')}`
  && calls.find((c) => c.url.startsWith('https://api.twilio.com/')).url === 'https://api.twilio.com/2010-04-01/Accounts/AC0000/Messages.json');
code = await step(20, { assignees: [{ login: 'rory-m' }] });
ok('assigned on GitHub: the paging stops, and the person on call hears', code === 0 && texts().length === 1 && texts()[0].Body.startsWith("Someone's on it: rory-m"));
code = await step(40);
ok('still down, someone on it: nothing more', code === 0 && !texts().length);
code = await step(45, { api: 'ok', web: 'ok', checkIn: 200 });
ok('back up: the person texted hears, and the issue closes', code === 0 && texts().length === 1 && texts()[0].Body.startsWith('Back up:')
  && calls.some((c) => c.url.endsWith('/issues/7') && c.method === 'PATCH' && JSON.parse(c.body).state === 'closed'));
const report = JSON.parse(calls.find((c) => c.url.endsWith('/api/watcher')).body);
ok('back up: the next check-in tells the site about the round', report.last === null || report.round?.ack === 'rory-m');
code = await step(50, { twilio: 401 }, { ...env, TEST: 'true' });
ok("a test text: when Twilio won't, the run fails (GitHub tells whoever's watching)", code === 1 && logs.some((l) => l.startsWith("The test text didn't go: Twilio said 401 (error 20003)")));
code = await step(55, { twilio: 201 }, { ...env, TEST: 'true' });
ok('a test text: to the person on call', code === 0 && texts().length === 1 && texts()[0].To === '+61491570201' && texts()[0].Body === WATCH_TEXTS.test('github'));
code = await step(60, { api: 'unreachable', web: 'down', net: false });
ok("GitHub's own network down: the check doesn't count", code === 0 && outputs.includes('save=false') && logs.some((l) => l.startsWith("GitHub's runner couldn't reach")));
// replying to the text (register section 58): texts from the on-call number ask for the round's code, and the replies are
// read from Twilio's record of the messages to it, each run
Object.assign(world, { copy: replying(), inbox: [], list: 200, net: true, twilio: 201, assignees: [] });
kept = null;
await step(100, { api: 'ok', web: 'ok', checkIn: 200 });
await step(105, { api: 'unreachable', web: 'down', checkIn: 0 });
code = await step(110);
const t2 = texts();
const sentCode = t2[0]?.Body.match(/Reply (\d{4}) if you're on it/)?.[1];
ok('e2e replies: the text comes from the on-call number and asks for the code', code === 0 && t2.length === 1 && t2[0].From === '+61491570180' && !t2[0].MessagingServiceSid
  && /^\d{4}$/.test(sentCode ?? '') && !logs.some((l) => l.includes(sentCode)), JSON.stringify(t2));
world.inbox = [msg(pia.mobile, 'on it', 111)];
code = await step(112);
ok('e2e replies: read from Twilio (the messages to the on-call number since the round began), with the key',
  calls.some((c) => c.method === 'GET' && c.url === 'https://api.twilio.com/2010-04-01/Accounts/AC0000/Messages.json?To=%2B61491570180&DateSent%3E=2026-12-22&PageSize=100'
    && c.headers.Authorization === `Basic ${Buffer.from('SK0000:keysecret').toString('base64')}`), JSON.stringify(calls.filter((c) => c.method === 'GET').map((c) => c.url)));
ok('e2e replies: a reply without the code is told it', texts().length === 1 && texts()[0].Body === WATCH_TEXTS.nudge(sentCode) && texts()[0].To === pia.mobile, JSON.stringify(texts()));
world.inbox = [msg(pia.mobile, 'on it', 111), msg(pia.mobile, `${sentCode} on it`, 113)];
code = await step(114);
ok('e2e replies: the code stops the paging, and everyone texted hears', code === 0 && texts().length === 1 && texts()[0].Body.startsWith("Someone's on it: Pia Low replied to the text at")
  && calls.some((c) => c.url.endsWith('/issues/7/comments') && c.method === 'POST' && JSON.parse(c.body).body.endsWith(WATCH_ISSUE.ack('Pia Low', 'text'))), JSON.stringify(texts()));
code = await step(130);
ok('e2e replies: nothing more', !texts().length);
code = await step(135, { api: 'ok', web: 'ok', checkIn: 200 });
const rep3 = JSON.parse(calls.find((c) => c.url.endsWith('/api/watcher')).body);
ok('e2e replies: the site hears who replied (by id), the code, and that replies are read', rep3.round?.ack_id === 'a1' && rep3.round.ack_how === 'text'
  && rep3.round.code === sentCode && rep3.replies === true, JSON.stringify(rep3));
kept = null;
world.list = 401;
await step(200, { api: 'ok', web: 'ok', checkIn: 200 });
await step(205, { api: 'unreachable', web: 'down', checkIn: 0 });
await step(210);
await step(212);
ok("e2e replies: a key that can't read them: said so", logs.some((l) => l.startsWith("Couldn't read the replies to its texts: Twilio said 401")) && unseal(secret, kept)?.replies === false);
ok('the log: never a name or a mobile (the repository is public)', !logs.some((l) => /Pia|Ben|\+61|0491/.test(l)), logs.find((l) => /Pia|Ben|\+61|0491/.test(l)));

// ---------- what GitHub runs ----------
const seen = new Set();
const walk = (file) => {
  if (seen.has(file)) return;
  seen.add(file);
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+'(\.{1,2}\/[^']+)'|from\s+"(\.{1,2}\/[^"]+)"/g)) walk(path.resolve(path.dirname(file), m[1] ?? m[2]));
};
walk(path.join(root, 'scripts/watch.mjs'));
const outside = [...seen].map((f) => path.relative(root, f)).filter((f) => !f.startsWith('scripts/') && !f.startsWith('src/lib/'));
ok('the watcher needs only scripts/ and src/lib/ (all the workflow checks out)', seen.size > 2 && outside.length === 0, outside.join(', '));
const wf = fs.readFileSync(path.join(root, '.github/workflows/watch.yml'), 'utf8');
ok('workflow: every 5 minutes, away from the top of the hour', /cron: "(\d)-59\/5 \* \* \* \*"/.test(wf) && wf.match(/cron: "(\d)-59\/5/)[1] !== '0');
ok('workflow: only once set up', wf.includes("if: vars.WATCH_SITE != ''"));
ok('workflow: reads the code, writes issues, nothing else', /permissions:\n {2}contents: read\n {2}issues: write\n/.test(wf));
ok('workflow: checks out only scripts and src/lib', /sparse-checkout: \|\n\s+scripts\n\s+src\/lib\n/.test(wf));
ok('workflow: runs the script with its setup', wf.includes('node --experimental-strip-types --no-warnings scripts/watch.mjs')
  && ['SITE: ${{ vars.WATCH_SITE }}', 'WATCH_SECRET: ${{ secrets.WATCH_SECRET }}', 'TWILIO_KEY_SID: ${{ secrets.TWILIO_KEY_SID }}', 'TWILIO_KEY_SECRET: ${{ secrets.TWILIO_KEY_SECRET }}',
    'GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}', 'TEST: ${{ inputs.test }}'].every((l) => wf.includes(l)));
ok('workflow: keeps its state in the cache, only when it changed', /uses: actions\/cache\/restore@[0-9a-f]{40} # v4/.test(wf) && /uses: actions\/cache\/save@[0-9a-f]{40} # v4/.test(wf)
  && wf.includes("if: always() && steps.watch.outputs.save == 'true'") && wf.includes('restore-keys: watch-v1-'));
ok('workflow: one at a time', /concurrency:\n {2}group: watch\n {2}cancel-in-progress: false/.test(wf));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
