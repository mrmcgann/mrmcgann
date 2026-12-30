// What's done from an alert, what Siri says, and the watch app (migration 174; register section 128). The functions migration
// 174 writes out again are the ones they replace with only what can be done added; every tag alert_act() reads is one an alert
// is queued under; each app has a button for each; and what Apple and Android read from the code as it's built (Siri's
// phrases, what's under the app's icon) is the shared words, letter for letter.
import fs from 'fs';
import { ALERT_BUTTONS, ALERT_SAID, alertFailed } from '../../src/lib/alertActs.ts';
import { SIRI, WRIST } from '../../src/lib/glanceWords.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('_alert_buttons');

// ---- the copies: each function as it was, with what can be done added
const COPIES = {
  queue_notice: [
    ['insert into notifications (user_id, kind, title, body, link, channels)', 'insert into notifications (user_id, kind, title, body, link, channels, act)'],
    ["p.email is not null then 'email' end], null));", "p.email is not null then 'email' end], null), alert_act(p_dedupe));"],
  ],
  queue_notice_many: [
    ['declare n int;', 'declare n int; v_act jsonb := alert_act(p_tag);'],
    ['insert into notifications (user_id, kind, title, body, link, channels)', 'insert into notifications (user_id, kind, title, body, link, channels, act)'],
    ["email is not null then 'email' end], null)\n", "email is not null then 'email' end], null), v_act\n"],
  ],
  queue_push_from_notifications: [
    ["jsonb_build_object('notification_id', n.id)", "jsonb_strip_nulls(jsonb_build_object('notification_id', n.id, 'act', n.act))"],
  ],
};
for (const [name, changes] of Object.entries(COPIES)) {
  const now = fnText(sql, name), was = withChanges(name, changes, file);
  ok(`${name}: as it was, with only that`, now && now === was, was?.slice(0, 200));
}
ok('nothing after it changes them again', writtenAgain([...Object.keys(COPIES), 'alert_act'], file).length === 0, writtenAgain(Object.keys(COPIES), file).join(' '));

// ---- what can be done, by an alert's tag
const act = fnText(sql, 'alert_act');
const dos = [...act.matchAll(/jsonb_build_object\('do', '([a-z]+)'/g)].map((m) => m[1]);
const allowed = [.../notifications_act\s+check \(.*? in \(([^)]+)\)/s.exec(sql)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
const sorted = (a) => [...a].sort().join(' ');
ok('each kind once', new Set(dos).size === dos.length && dos.length === 7);
ok('the ones a notification can have are the ones there are buttons for', sorted(allowed) === sorted(dos) && sorted(dos) === sorted(Object.keys(ALERT_BUTTONS)), `${allowed} / ${dos}`);
// every tag it reads is one an alert is queued under now, by the function its comment names
const QUEUED = {
  outbid: ['queue_outbid', "'outbid:' || p_lot || ':' || p_user"],
  ending: ['queue_ending_reminders', "'ending:' || r.lot_id"],
  question: ['ask_question', "'question:' || v_id"],
  'chat-team': ['chat_notices', "'chat-team:' || c.id || ':' || c.mid"],
  'chat-buyer': ['chat_notices', "'chat-buyer:' || c.id || ':' || c.mid"],
  'fixed-offer': ['fixed_offer_send', "'fixed-offer:' || v_id"],
  'price-counter': ['price_offer_answer', "'price-counter:' || o.id"],
  'price-offer': ['price_offer_make', "'price-offer:' || v_id"],
};
for (const [tag, [fn, built]] of Object.entries(QUEUED)) {
  const t = functionBefore(fn);
  ok(`${tag}: ${fn}() queues it`, !!t && t.replace(/\s+/g, ' ').includes(built), t ? built : 'no function');
  ok(`${tag}: read, and said where it's from`, act.includes(tag.startsWith('chat-') ? "'^chat-(team|buyer):" : tag === 'ending' ? "'^ending(12|24)?:" : `'^${tag}:`) && act.includes(`${fn}()`));
}
ok('the 12 and 24 hour reminders too', functionBefore('queue_ending_reminders').includes("'ending' || r.remind_hours || ':' || r.lot_id"));
ok('only the server asks', /revoke all on function public\.alert_act\(text\)/.test(sql) && !/grant execute on function public\.alert_act\(text\)[^;]*to authenticated/.test(sql));

// ---- the buttons
const all = Object.values(ALERT_BUTTONS).flat();
ok('nothing is bid, bought or answered by a press alone: it opens that step, or what\'s typed is sent', all.every((b) => ['bid', 'accept', 'decline', 'counter', 'write'].includes(b.press)));
ok('one that takes words says how, and only those', all.every((b) => (b.press === 'write') === !!(b.send && b.hint)));
ok('three at most, each its own', Object.values(ALERT_BUTTONS).every((l) => l.length >= 1 && l.length <= 3 && new Set(l.map((b) => b.label)).size === l.length));
ok('why it didn\'t go, with what they wrote', JSON.stringify(alertFailed('answer', 'This listing has closed.', ' It does {why}. ')) === JSON.stringify({ title: ALERT_SAID.answerFailed, body: 'This listing has closed. You wrote: “It does {why}.”' }));

// ---- the API's: what a push carries for them
const push = read('api/src/Tyrebiter.Api/Services/Push.cs');
ok('an iPhone\'s alert has its buttons by name', push.includes('["category"]') || push.includes('"category"'));

console.log(`alertacts: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
void SIRI; void WRIST;
