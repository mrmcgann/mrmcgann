// What's done from an alert, what Siri says, and the watch app (migration 174; register section 128). The functions migration
// 174 writes out again are the ones they replace with only what can be done added; every tag alert_act() reads is one an alert
// is queued under; each app has a button for each; and what Apple and Android read from the code as it's built (Siri's
// phrases, what's under the app's icon) is the shared words, letter for letter.
import fs from 'fs';
import { ALERT_BUTTONS, ALERT_SAID, alertFailed } from '../../src/lib/alertActs.ts';
import { APP_SHORTCUTS, SIRI, WRIST } from '../../src/lib/glanceWords.ts';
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

// ---- both apps know each kind of alert and each button, and what's typed in one is only sent from an unlocked device
const kit = read('ios/TyrebiterKit/Sources/TyrebiterKit/AlertActs.swift'), droid = read('android/app/src/main/java/au/com/tyrebiter/app/data/AlertActs.kt');
const names = [...Object.keys(ALERT_BUTTONS), ...new Set(all.map((b) => b.press))];
ok('the iPhone\'s kit has each', names.every((n) => new RegExp(`case [^\\n]*\\b${n}\\b`).test(kit)), names.filter((n) => !new RegExp(`case [^\\n]*\\b${n}\\b`).test(kit)).join(' '));
ok('and Android has each', names.every((n) => droid.includes(`@SerialName("${n}")`)), names.filter((n) => !droid.includes(`@SerialName("${n}")`)).join(' '));
ok('typed in only once it\'s unlocked', read('ios/Tyrebiter/Sources/AlertButtons.swift').includes('options: [.authenticationRequired]') && read('android/app/src/main/java/au/com/tyrebiter/app/push/Alerts.kt').includes('.setAuthenticationRequired(true)'));
ok('and on Android nothing else can send one', /<receiver\s+android:name="\.push\.AlertReply"\s+android:exported="false" \/>/.test(read('android/app/src/main/AndroidManifest.xml')));

// ---- Siri: Apple reads what's said to it, and each shortcut's name, from the code as it's built, so they're written out there
const siri = read('ios/Tyrebiter/Sources/Siri.swift'), answers = read('ios/Shared/SiriAnswers.swift'), onWatch = read('ios/Watch/Sources/WatchSiri.swift');
const INTENTS = { bids: 'CheckBidsIntent', closing: 'ClosingSoonIntent', search: 'SearchTyrebiterIntent', listings: 'CheckListingsIntent', sell: 'StartListingIntent', saved: 'OpenSavedSearchIntent' };
ok('a shortcut for each of the words', sorted(Object.keys(INTENTS)) === sorted(Object.keys(SIRI.shortcuts)));
for (const [key, name] of Object.entries(INTENTS)) {
  const body = new RegExp(`struct ${name}: AppIntent \\{([\\s\\S]*?)\\n\\}`).exec(siri + answers)?.[1] ?? '', w = SIRI.shortcuts[key];
  ok(`Siri's "${w.title}": its name, and what it does`, body.includes(`static let title: LocalizedStringResource = "${w.title}"`) && body.includes(`IntentDescription("${w.about}")`));
}
const phrase = (t) => t.replaceAll('\\(.applicationName)', '{app}').replaceAll('\\(\\.$search)', '{search}');
const listed = (code) => [...code.matchAll(/AppShortcut\(intent: (\w+)\(\),\s+phrases: \[([^\n]*)\],\s+shortTitle: "([^"]*)"/g)]
  .map((m) => ({ intent: m[1], phrases: [...phrase(m[2]).matchAll(/"([^"]*)"/g)].map((x) => x[1]), short: m[3] }));
const wanted = (keys) => keys.map((k) => ({ intent: INTENTS[k], phrases: [...SIRI.shortcuts[k].phrases], short: SIRI.shortcuts[k].short }));
ok('what\'s said to it on the iPhone', JSON.stringify(listed(siri)) === JSON.stringify(wanted(Object.keys(INTENTS))), JSON.stringify(listed(siri)));
ok('and on the watch, the three it answers there', JSON.stringify(listed(onWatch)) === JSON.stringify(wanted(['bids', 'closing', 'listings'])), JSON.stringify(listed(onWatch)));
// Apple's own rules: ten at most, and every phrase names the app
ok('as Apple asks', listed(siri).length <= 10 && Object.values(SIRI.shortcuts).every((w) => w.phrases.every((p) => p.split('{app}').length === 2)));
ok('what it asks for', siri.includes(`@Parameter(title: "${SIRI.asks.searchName}", requestValueDialog: "${SIRI.asks.search}")`) && siri.includes(`@Parameter(title: "${SIRI.asks.savedName}", requestValueDialog: "${SIRI.asks.saved}")`)
  && siri.includes(`TypeDisplayRepresentation = "${SIRI.asks.savedKind}"`));
ok('it never bids, buys or answers an offer', !/\.(bid|buyNow|acceptFixedOffer|declineFixedOffer|answerOffer|replyToOffer|makeOffer|send)\(/.test(siri + answers + onWatch));

// ---- the watch: every word of its own is said somewhere
const files = (dir) => fs.readdirSync(new URL(`../../${dir}`, import.meta.url), { recursive: true }).filter((f) => f.endsWith('.swift')).map((f) => read(`${dir}/${f}`)).join('\n');
const worn = files('ios/Watch') + files('ios/TyrebiterKit/Sources') + files('ios/Shared') + read('ios/Tyrebiter/Sources/WristLink.swift');
const unsaid = Object.keys(WRIST).filter((k) => !worn.includes(`"${k}"`));
ok('each of the watch\'s words is used', unsaid.length === 0, unsaid.join(' '));

// ---- what's under the Android app's icon when it's held
const icon = read('android/app/src/main/java/au/com/tyrebiter/app/IconShortcuts.kt');
const held = /fun held\(shortcut: String\)[\s\S]*?\n {8}\}/.exec(read('android/app/src/main/java/au/com/tyrebiter/app/ui/Routes.kt'))?.[0] ?? '';
for (const id of Object.keys(APP_SHORTCUTS)) ok(`${id}: an icon, and a screen to open`, icon.includes(`"${id}" to R.mipmap.shortcut_${id}`) && held.includes(`"${id}" ->`));
ok('four, as many as are shown', Object.keys(APP_SHORTCUTS).length === 4 && [...icon.matchAll(/R\.mipmap\.shortcut_/g)].length === 4);

console.log(`alertacts: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
