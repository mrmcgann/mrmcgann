// Live chat (migration 137; src/lib/chatWords.ts): the limits and words word for word with the database's, a message
// tidied the same way, when a message was sent on the reader's clock, how each side reads who wrote what and how a chat
// ended, and the places that carry it (the alerts, the emails, the inbox, the dashboard, the queue, the team's roles and
// the menus). The apps are held to the same answers by app.json's chat cases.
import fs from 'fs';
import * as C from '../../src/lib/chatWords.ts';
import { ALERT_KINDS, MARKET_ALERT_ROWS, alertDefault } from '../../src/lib/alerts.ts';
import { OPTIONAL, mailFor } from '../../src/lib/outboxWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { STORE_WORDS_WHERE, LISTING_WORDS } from '../../src/lib/listingWords.ts';
import { DEALER_NAV, INBOX_KINDS, LEAD_KIND_TAG, LEAD_KINDS, inboxWaiting } from '../../src/lib/dealerWords.ts';
import { DEALER_PAGE_RIGHTS, TEAM_ROLES, activityLine, pageRight } from '../../src/lib/teamWords.ts';
import { QUEUE_DAYS, QUEUE_KINDS, queueDetail, queueFromLine, queueLink, queueTitle } from '../../src/lib/queueWords.ts';
import { QUEUE_ROLES, STAFF_ACTIONS, STAFF_PAGES } from '../../src/lib/staffRoles.ts';
import { APP_LINK_PATHS } from '../../src/lib/appLinks.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m137 = read('supabase/migrations/20261231000137_live_chat.sql');
const L = C.CHAT_LIMITS;
// a refusal as the database raises it, through the website's words
const said = (s) => errorWords(`live_chat:${s}`).text;

// ---- the limits: the database's own (snake_case there)
const limits = JSON.parse(`{${/function public\.chat_limits\(\) returns jsonb[\s\S]*?jsonb_build_object\(([\s\S]*?)\)\s*\$\$/.exec(m137)[1]
  .replace(/'([a-z_]+)'\s*,\s*(\d+)/g, '"$1": $2')}}`);
const camel = (k) => k.replace(/_([a-z])/g, (_, x) => x.toUpperCase());
ok('limits: the database\'s, word for word', Object.keys(limits).length === 14 && Object.entries(limits).every(([k, v]) => L[camel(k)] === v), JSON.stringify(limits));
ok('limits: a message of 1,000, 10 chats a day, 30 messages in 10 minutes, 500 in a chat, kept 12 months', L.message === 1000 && L.startsADay === 10 && L.burst === 30
  && L.burstMinutes === 10 && L.most === 500 && L.keepDays === 365 && L.idleDays === 30);
ok('limits: online while seen in the last 90 seconds, said every 30; asked every 3 seconds while open', L.onlineSeconds === 90 && L.here === 30 && L.here * 3 === L.onlineSeconds
  && L.poll === 3 && L.pollQuiet === 10 && L.quietAfter === 120 && L.listPoll === 5);
ok('limits: whoever\'s away hears a minute later, at most every 10 minutes', L.tellAfterSeconds === 60 && L.tellEveryMinutes === 10
  && m137.includes("'tell_after_seconds', 60") && m137.includes("'tell_every_minutes', 10"));

// ---- a message as it's kept: the same rules as chat_clean()
for (const [given, kept] of [['  Is it still\tavailable?  ', 'Is it still available?'], ['a\r\nb\rc', 'a\nb\nc'], ['a\n\n\n\nb', 'a\n\nb'], ['\n\n hi \n\n', 'hi'],
  ['a\u0007b\u0000c\u007fd', 'abcd'], ['a\n\u0007\n\nb', 'a\n\nb'], ['', ''], [null, ''], ['   ', ''], ['😀 ok', '😀 ok']]) {
  ok(`clean: ${JSON.stringify(given)}`, C.chatClean(given) === kept, JSON.stringify(C.chatClean(given)));
}
ok('clean: the database tidies the same way, in the same order', m137.includes(String.raw`regexp_replace(coalesce(p, ''), E'\r\n?', E'\n', 'g'), E'\t', ' ')`)
  && m137.includes(String.raw`'[\x01-\x08\x0B-\x1F\x7F]', '', 'g'), E'\n{3,}', E'\n\n', 'g'), E' \n')`));
ok('clean: trims by counting, never a pattern anchored at the end', !/\$\//.test(C.chatClean.toString()));
ok('problem: a message first, up to 1,000 characters (an emoji is one)', C.chatProblem('  ') === 'Write a message first.' && C.chatProblem('x'.repeat(1001)) === 'A message is up to 1,000 characters.'
  && C.chatProblem('😀'.repeat(1000)) === null && C.chatProblem('hi') === null
  && m137.includes("'live_chat:write a message first'") && m137.includes("'live_chat:a message is up to 1,000 characters'")
  && said('write a message first') === C.chatProblem('') && said('a message is up to 1,000 characters') === C.chatProblem('x'.repeat(1001)));
ok('greeting: one line', C.greetingClean('  Hi!\n  Ask   us\tanything.  ') === 'Hi! Ask us anything.' && C.greetingClean(null) === '');

// ---- why someone can't start one: chat_why_words(), word for word
const why = Object.fromEntries([...m137.matchAll(/when '([a-z]+)' then '([^']*(?:''[^']*)*)'/g)].filter(([, k]) => k in C.CHAT_WHY).map(([, k, w]) => [k, w.replace(/''/g, "'")]));
ok('why: each one the database words', Object.keys(C.CHAT_WHY).every((k) => why[k] && C.CHAT_WHY[k] === why[k][0].toUpperCase() + why[k].slice(1) + '.'), JSON.stringify(why));
ok('why: and as the website says the refusal', said(why.blocked) === C.CHAT_WHY.blocked && said(why.off) === C.CHAT_WHY.off);
ok('why: the reasons a chat can be reported, the database\'s', C.CHAT_REPORT_REASONS.map(([k]) => k).join() === 'scam,abuse,spam,other'
  && m137.includes("reason text not null check (reason in ('scam', 'abuse', 'spam', 'other'))") && m137.includes("p_reason not in ('scam', 'abuse', 'spam', 'other')"));

// ---- the team never says its buyers have no rights, in a message or the greeting (as everything a business writes to buyers)
ok('rights: a message and the greeting, at their own places', STORE_WORDS_WHERE.chat === 'your message' && STORE_WORDS_WHERE.chatGreeting === 'your greeting'
  && m137.includes(`store_rights_words('${STORE_WORDS_WHERE.chat}')`) && m137.includes(`store_rights_words('${STORE_WORDS_WHERE.chatGreeting}')`)
  && m137.includes("if v_role = 'team' and listing_text_excludes_rights(v_body)"));
ok('rights: said in words', said(`leave out of ${STORE_WORDS_WHERE.chat} anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: your buyers' rights under the Australian Consumer Law apply whatever you write. "No refunds for change of mind" is fine`)
  === LISTING_WORDS.storeRights(STORE_WORDS_WHERE.chat));

// ---- when it was sent, on the reader's own clock
const now = Date.parse('2026-12-25T05:00:00Z'); // 3 pm in Brisbane
for (const [iso, zone, out] of [['2026-12-25T04:04:00Z', 'Australia/Brisbane', '2:04 pm'], ['2026-12-24T23:30:00Z', 'Australia/Brisbane', '9:30 am'],
  ['2026-12-24T05:00:00Z', 'Australia/Brisbane', 'Yesterday, 3:00 pm'], ['2026-12-20T01:15:00Z', 'Australia/Brisbane', '20 Dec, 11:15 am'],
  ['2025-12-20T01:15:00Z', 'Australia/Brisbane', '20 Dec 2025, 11:15 am'], ['2026-12-24T14:30:00Z', 'Australia/Brisbane', '12:30 am'],
  ['2026-12-24T14:30:00Z', 'Australia/Perth', 'Yesterday, 10:30 pm'], ['2026-12-25T04:04:00Z', 'Pacific/Auckland', '5:04 pm'], ['nope', 'Australia/Brisbane', ''], [null, 'Australia/Brisbane', '']]) {
  ok(`when: ${iso} in ${zone}`, C.chatWhen(iso, zone, now) === out, C.chatWhen(iso, zone, now));
}

// ---- who wrote it, how it ended, and the list's line, as each side reads them
ok('from: the buyer reads "You" and the team member at the business', C.chatFrom({ from: 'buyer' }, 'buyer', 'Westside Trucks', 'Cal') === 'You'
  && C.chatFrom({ from: 'team', name: 'Sam' }, 'buyer', 'Westside Trucks', null) === 'Sam at Westside Trucks' && C.chatFrom({ from: 'team', name: null }, 'buyer', 'Westside Trucks', null) === 'Westside Trucks');
ok('from: the team reads who on it wrote, and the buyer\'s first name', C.chatFrom({ from: 'team', name: 'Sam' }, 'team', 'Westside Trucks', 'Cal') === 'Sam'
  && C.chatFrom({ from: 'team', name: null }, 'team', 'W', 'Cal') === 'Your team' && C.chatFrom({ from: 'buyer' }, 'team', 'W', 'Cal') === 'Cal'
  && C.chatFrom({ from: 'buyer' }, 'team', 'W', null) === 'A member' && C.chatFrom({ from: 'note' }, 'team', 'W', 'Cal') === '');
ok('ended: who ended it, as each side reads it', C.chatEndedLine('buyer', 'buyer', 'W', 'Cal') === 'You ended the chat.' && C.chatEndedLine('buyer', 'team', 'W', 'Cal') === 'Cal ended the chat.'
  && C.chatEndedLine('team', 'buyer', 'Westside Trucks', null) === 'Westside Trucks ended the chat.' && C.chatEndedLine('team', 'team', 'W', null) === 'Your team ended the chat.'
  && C.chatEndedLine('staff', 'buyer', 'W', null) === 'Tyrebiter ended the chat.' && C.chatEndedLine('idle', 'team', 'W', null) === 'This chat ended after 30 days with no messages.'
  && C.chatEndedLine(null, 'buyer', 'W', null) === 'This chat has ended.');
ok('ended: the database\'s enders', m137.includes("closed_by in ('buyer', 'team', 'staff', 'idle')") && m137.includes("'note', 'idle', 'ended'"));
const line = (last, side) => C.chatLastLine({ last }, side, 'Westside Trucks', 'Cal');
ok('list: the last message in a line', line({ from: 'buyer', body: 'Still there?', kind: 'text' }, 'buyer') === 'You: Still there?'
  && line({ from: 'team', name: 'Sam', body: 'Yes', kind: 'text' }, 'buyer') === 'Sam: Yes' && line({ from: 'team', name: null, body: 'Yes', kind: 'text' }, 'buyer') === 'Westside Trucks: Yes'
  && line({ from: 'buyer', body: 'Hi', kind: 'text' }, 'team') === 'Cal: Hi' && line({ from: 'team', name: 'Jo', body: 'Hey', kind: 'text' }, 'team') === 'Jo: Hey'
  && line({ from: 'note', body: 'team', kind: 'ended' }, 'buyer') === 'Westside Trucks ended the chat.' && line({ from: 'note', body: 'x', kind: 'shared' }, 'team') === 'Cal shared their mobile and email.'
  && line({ from: 'note', body: 'x', kind: 'shared' }, 'buyer') === C.CHAT_WORDS.shared && line(null, 'buyer') === '');
ok('words: blanks filled, a blank not given kept', C.fillChat(C.CHAT_WORDS.button, { store: 'Westside Trucks' }) === 'Chat with Westside Trucks'
  && C.fillChat('{store} {nope}', { store: 'W' }) === 'W {nope}' && C.fillChat(C.CHAT_WORDS.unread, { n: 3 }) === '3 new');
ok('words: who\'s online', C.onlineLine([]) === C.DEALER_CHAT_PAGE.nobody && C.onlineLine(['Sam Chat']) === 'Online now: Sam Chat.'
  && C.onlineLine(['Sam', 'Jo', 'Kim']) === 'Online now: Sam, Jo and Kim.' && C.chatNames(['A', 'B']) === 'A and B');
ok('words: never a bot, never a pop-up, and the safety line', C.CHAT_WORDS.people.includes('never a bot') && /never pay before you've seen it/i.test(C.CHAT_WORDS.safe)
  && !JSON.stringify([C.CHAT_WORDS, C.DEALER_CHAT_PAGE]).includes('—') && !/vehicle/i.test(JSON.stringify([C.CHAT_WORDS, C.DEALER_CHAT_PAGE])));
ok('words: "Log in", never "Sign in"', C.CHAT_WORDS.logIn === 'Log in to chat' && C.CHAT_SAID.logIn === 'Log in to chat.' && !/sign in/i.test(JSON.stringify([C.CHAT_WORDS, C.CHAT_SAID])));

// ---- what whoever's away hears: the bell, a push and an email (they choose: kind 'chat'), the business's words named
ok('alerts: a kind of its own, email and push on until they choose', ALERT_KINDS.includes('chat') && MARKET_ALERT_ROWS.some(([k, w]) => k === 'chat' && w.startsWith('Live chat:'))
  && alertDefault('chat', 'email') && alertDefault('chat', 'push') && !alertDefault('chat', 'sms') && m137.includes("p_kind in ('account','won','outbid','seller','chat') then 1"));
const biz = { siteUrl: 'https://tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: 'Brisbane', phone: '07' };
const mail = mailFor(biz, { id: 1, user_id: 'u1', channel: 'email', to_addr: 'cb@x.au', kind: 'chat', title: "Chloe's Cars replied about the 2019 Mazda CX-5",
  body: 'Sam at Chloe\'s Cars: "Want to come Saturday?"', link: '/account/chats/9', meta: { email_extra: "Sent by Tyrebiter for Chloe's Cars Pty Ltd, ABN 51 824 753 556." } }, () => 'tok');
ok('emails: an unsubscribe link, the chat to open, and who it\'s sent for (never in the push)', OPTIONAL.has('chat') && mail.html.includes('Open the chat') && mail.headers?.['List-Unsubscribe']
  && mail.text.includes("Sent by Tyrebiter for Chloe's Cars Pty Ltd") && m137.includes("jsonb_build_object('email_extra', store_sender_line(c.owner_id, c.sname))"));
ok('emails: one-click unsubscribe turns them off, on both servers', read('src/app/api/unsubscribe/route.ts').includes('"suggestions", "chat"]')
  && read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs').includes('"suggestions", "chat"]') && read('api/src/Tyrebiter.Api/Words/OutboxWords.cs').includes('r.Kind == "chat" ? "Open the chat"'));

// ---- the business: the inbox, the dashboard, the menu, the roles and their activity
ok('inbox: a lead of its own kind, opened in the chat', INBOX_KINDS.some(([k, w]) => k === 'chat' && w === 'Live chats') && LEAD_KIND_TAG.chat === 'Live chat'
  && m137.includes("kind in ('general', 'viewing', 'trade_in', 'chat')") && m137.includes("'chat', count(*) filter (where kind = 'chat')")
  && m137.includes("when 'chat' then 'Live chat'") && inboxWaiting({ new: 2, questions: 1, chats: 5 }) === 3);
ok('dashboard: chats are leads, after emails', LEAD_KINDS.map(([k]) => k).slice(0, 2).join() === 'emails,chats' && m137.includes("'chats', (select count(*) from chats c, span")
  && m137.includes("'chats', coalesce(ch.n, 0)") && m137.includes("'Emails', 'Chats', 'Calls'"));
ok('menu: Live chat after the inbox, for whoever has the inbox', DEALER_NAV.findIndex(([h]) => h === '/dealer/chat') === DEALER_NAV.findIndex(([h]) => h === '/dealer/inbox') + 1
  && pageRight('/dealer/chat') === 'leads' && DEALER_PAGE_RIGHTS.some(([p]) => p === '/dealer/chat'));
ok('roles: its owner, managers and sales answer; its stock person doesn\'t', TEAM_ROLES.filter((r) => r.rights.includes('leads')).map((r) => r.id).join() === 'owner,manager,sales'
  && TEAM_ROLES.find((r) => r.id === 'sales').can.includes('live chat') && TEAM_ROLES.find((r) => r.id === 'manager').can.includes('live chat')
  && m137.includes("'leads' = any(dealer_rights(t.role))"));
const act = (action, detail = {}) => activityLine({ who: 'Sue Staff', action, detail });
ok('activity: in words', act('chat_settings', { on: true }) === 'Sue Staff turned live chat on' && act('chat_settings', { on: false }) === 'Sue Staff turned live chat off'
  && act('chat_block', { title: '2019 Mazda CX-5' }) === 'Sue Staff stopped a member chatting with the business about the 2019 Mazda CX-5'
  && act('chat_unblock', { title: '2019 Mazda CX-5' }) === 'Sue Staff let a member chat with the business again about the 2019 Mazda CX-5'
  && m137.includes("'inside', 'inside_again', 'inside_remove', 'chat_settings', 'chat_block', 'chat_unblock'"));

// ---- our team: the queue, the page, the action, need to know
const item = { kind: 'chat', id: '9', came: '2026-12-25T00:00:00Z', ready: null, due: '2026-12-28T00:00:00Z', who: { id: 'u', name: 'Cal Chat', member: 'calbuys' },
  facts: { chat: 9, store: "Chloe's Cars", title: '2016 Toyota Corolla', reports: 2, reasons: ['scam', 'abuse'], by: ['buyer', 'team'], note: 'Rude messages', status: 'open' }, claim: null };
ok('queue: a reported chat the next business day, for trust & safety', QUEUE_DAYS.chat === 1 && QUEUE_ROLES.chat.join() === 'safety' && STAFF_PAGES.chats.join() === 'safety'
  && STAFF_ACTIONS.chat.join() === 'safety' && QUEUE_KINDS.some((k) => k.key === 'chat' && /reads a chat only once it's reported/.test(k.basis)));
ok('queue: the item in words', queueTitle(item) === "Chloe's Cars: 2016 Toyota Corolla" && queueDetail(item) === 'It looks like a scam, Abusive or threatening · Reported by both sides · "Rude messages"'
  && queueFromLine(item) === 'About Cal Chat' && queueLink(item).path === '/admin/chats/9'
  && queueDetail({ ...item, facts: { ...item.facts, by: ['team'], reasons: ['spam'], note: null, status: 'closed' } }) === 'Spam · Reported by the business · The chat has ended');
ok('need to know: our team reads a chat only once it\'s reported', m137.includes("raise exception 'live_chat:our team reads a chat only when someone''s reported it'")
  && m137.includes("r.status = 'open' or r.dealt_at > now() - interval '90 days'"));
ok('need to know: the buyer\'s email and mobile go to the business only when they share them', m137.includes("'Mobile: ' || v_phone, 'Email: ' || p.email")
  && /insert into dealer_leads \(store_id, seller_id, lot_id, buyer_id, first_name, handle, message, title, stock_ref, kind, chat_id\)/.test(m137));

// ---- the apps open a chat's page
ok('apps: the chats pages open in the apps', APP_LINK_PATHS.includes('/account/chats') && APP_LINK_PATHS.includes('/account/chats/'));

// ---- the legal copy says how it works (register section 86)
const doc = (name) => JSON.stringify(LEGAL_DOCS[name]);
const terms = doc('terms'), sellerTerms = doc('seller-terms'), help = doc('help'), privacy = doc('privacy');
ok('legal: the buyer terms say people answer, never a bot, and our team reads only what\'s reported', terms.includes('people on its team answer you there, never a bot')
  && terms.includes('our team reads a chat only once someone in it reports it') && terms.includes('keep your bank and card details out of chats'));
ok('legal: the seller terms say only people answer, the rights rule and 12 months', sellerTerms.includes('<b>Live chat.</b>')
  && sellerTerms.includes('Never answer with a bot, or with anything that pretends to be a person')
  && sellerTerms.includes('like your listings it can’t say buyers have no refunds, returns, warranty or guarantees, or that it’s sold as is')
  && sellerTerms.includes('kept for 12 months after its last message') && sellerTerms.includes('the inbox and live chat, watchlist offers and 360° spins'));
ok('legal: the roles in the terms match what each can use', TEAM_ROLES.find((r) => r.id === 'sales').can.includes('live chat')
  && TEAM_ROLES.find((r) => r.id === 'manager').can.includes('live chat') && !TEAM_ROLES.find((r) => r.id === 'stock').can.includes('chat'));
ok('legal: Help answers both sides', help.includes('Can I chat with a business?') && help.includes('How do I turn on live chat?')
  && help.includes('your live chats, your watchlist offers'));
ok('legal: Privacy says what\'s kept, who sees it and for how long', privacy.includes('your live chats with businesses')
  && privacy.includes('Our team reads a chat only once someone in it reports it')
  && privacy.includes(`A live chat is kept for ${L.keepDays === 365 ? '12 months' : '?'} after its last message`));

console.log(`chat: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
