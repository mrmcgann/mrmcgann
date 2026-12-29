// Enquiry forms and the automatic reply (migration 79; src/lib/enquiries.ts): what an email to a seller is about, a
// viewing's day and time in words, a trade-in, a business's opening hours and its automatic reply, held to the database's
// own functions (send_enquiry(), enquiry_when(), enquiry_trade_lines(), dealer_reply_fill(), dealer_reply_body(),
// dealer_reply_bad_word(), state_zone_name()), and the email they go out as (src/lib/outboxWords.ts).
import fs from 'fs';
import * as E from '../../src/lib/enquiries.ts';
import { ZONE } from '../../src/lib/listingPlans.ts';
import { ALERT_KINDS, EMAIL_ONLY_ALERTS, MARKET_ALERT_ROWS, alertOn } from '../../src/lib/alerts.ts';
import { OPTIONAL, fromName, withFromName, mailFor } from '../../src/lib/outboxWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import * as W from '../../src/lib/dealerWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m79 = read('supabase/migrations/20261231000079_enquiry_forms.sql');
const m137 = read('supabase/migrations/20261231000137_live_chat.sql');
const m163 = read('supabase/migrations/20261231000163_listing_offers.sql');
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// the kinds: the database's four, in the form's order (finance since migration 163), and in the inbox a live chat
// (migration 137) after them
ok('kinds: email, a viewing, a trade-in, finance, as the database keeps them', E.ENQUIRY_KINDS.map(([k]) => k).join() === 'general,viewing,trade_in,finance'
  && m163.includes("check (kind in ('general', 'viewing', 'trade_in', 'finance'))") && m163.includes("check (kind in ('general', 'viewing', 'trade_in', 'finance', 'chat'))")
  && W.INBOX_KINDS.map(([k]) => k).join() === 'general,viewing,trade_in,finance,chat' && Object.keys(W.LEAD_KIND_TAG).join() === 'general,viewing,trade_in,finance,chat');
ok('kinds: the spreadsheet names them as the inbox tags them', Object.values(W.LEAD_KIND_TAG).every((t) => m163.includes(`then '${t}'`) || m163.includes(`else '${t}' end`)), W.LEAD_KIND_TAG);

// a day and a time in words, on fixed names (the apps' cases are the same)
ok('day: "Saturday 2 January"', E.enquiryDay('2027-01-02') === 'Saturday 2 January' && E.enquiryDay('2028-02-29') === 'Tuesday 29 February'
  && E.enquiryDay('2027-02-29') === '' && E.enquiryDay('2027-13-01') === '' && E.enquiryDay('nope') === '' && E.enquiryDay('') === '');
ok('time: "9:30 am", noon and midnight', E.enquiryTime('09:30') === '9:30 am' && E.enquiryTime('12:00') === '12:00 pm' && E.enquiryTime('00:30') === '12:30 am'
  && E.enquiryTime('23:30') === '11:30 pm' && E.enquiryTime('24:00') === '' && E.enquiryTime('9:30') === '');
// on the business's clock, as enquiry_when() says it (tests/db: the same times)
ok('when: on the business\'s clock, its city named', E.enquiryWhen('2027-01-02T00:30:00Z', 'VIC') === 'Saturday 2 January at 11:30 am (Melbourne time)'
  && E.enquiryWhen('2027-01-02T00:30:00Z', 'ACT') === 'Saturday 2 January at 11:30 am (Canberra time)'
  && E.enquiryWhen('2027-01-02T00:30:00Z', 'QLD') === 'Saturday 2 January at 10:30 am (Brisbane time)'
  && E.enquiryWhen('2027-01-02T00:30:00Z', 'WA') === 'Saturday 2 January at 8:30 am (Perth time)' && E.enquiryWhen('nope', 'QLD') === '',
  [E.enquiryWhen('2027-01-02T00:30:00Z', 'VIC'), E.enquiryWhen('2027-01-02T00:30:00Z', 'WA')]);
const zoneSql = /create or replace function public\.state_zone_name[\s\S]*?\$\$;/.exec(m79)?.[0] || '';
ok('when: each state\'s city as the database names it', Object.entries(ZONE).every(([st, city]) => st === 'QLD' ? zoneSql.includes(`else '${city}'`) : zoneSql.includes(`'${st}' then '${city}'`)), zoneSql);

// a trade-in, as the business's email lists it
ok('trade-in: a line each, as enquiry_trade_lines() writes it', E.tradeLines({ year: 2015, make: 'Toyota', model: 'Corolla Ascent', km: 120500, rego: 'ABC 123' }).join('\n')
  === '2015 Toyota Corolla Ascent\nKilometres: 120,500\nRego: ABC 123' && E.tradeLines({ year: 2015, make: 'Toyota', model: 'Corolla' }).join('|') === '2015 Toyota Corolla'
  && E.tradeLines(null).length === 0 && m79.includes("'Kilometres: ' || to_char((t->>'km')::int, 'FM9,999,990')") && m79.includes("'Rego: ' || (t->>'rego')"));
ok('trade-in: what\'s missing before it goes', E.tradeProblem({ year: '15', make: 'Toyota', model: 'Corolla' }) === E.ENQUIRY_WORDS.tradeYear
  && E.tradeProblem({ year: '2015', make: 'Toyota', model: ' ' }) === E.ENQUIRY_WORDS.tradeMakeModel && E.tradeProblem({ year: 2015, make: 'Toyota', model: 'Corolla' }) === null);

// opening hours
ok('hours: the week from Monday, as the database keys it', E.HOURS_DAYS.map(([k]) => k).join() === 'mon,tue,wed,thu,fri,sat,sun'
  && m79.includes("array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']") && m79.includes("('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')"));
ok('hours: each half hour of the day', E.HALF_HOURS.length === 48 && E.HALF_HOURS[0] === '00:00' && E.HALF_HOURS[1] === '00:30' && E.HALF_HOURS[47] === '23:30'
  && m79.includes("'^([01][0-9]|2[0-3]):(00|30)$'"));
ok('hours: a day in words', E.hoursLine({ mon: ['08:30', '17:30'] }, 'mon') === '8:30 am to 5:30 pm' && E.hoursLine({ mon: ['08:30', '17:30'], sun: null }, 'sun') === 'Closed'
  && E.hoursLine(null, 'mon') === 'Closed' && E.hasHours({ sat: ['09:00', '12:00'] }) && !E.hasHours({ sun: null }) && !E.hasHours(null));

// the automatic reply: the words it fills, word for word with the database's (the DB test holds the same sample)
const fillSql = /create or replace function public\.dealer_reply_fill[\s\S]*?\$\$;/.exec(m79)?.[0] || '';
const badSql = /create or replace function public\.dealer_reply_bad_word[\s\S]*?\$\$;/.exec(m79)?.[0] || '';
ok('reply: the words it fills in, in the database\'s order', E.REPLY_WORDS.map(([k]) => k).join() === [...fillSql.matchAll(/'\{(\w+)\}'/g)].map((m) => m[1]).join()
  && badSql.includes(`not in (${E.REPLY_WORDS.map(([k]) => `'${k}'`).join(', ')})`), [...fillSql.matchAll(/'\{(\w+)\}'/g)].map((m) => m[1]));
const vars = { first_name: 'Bea', listing: '2019 Toyota HiLux SR5', year: '2019', make: 'Toyota', model: 'HiLux', dealer: 'Stella Motors' };
ok('reply: filled in and signed, as dealer_reply_body() writes it', E.replyBody(E.fillReply('Hi {first_name},\n\nThanks for asking about the {year} {make} {model}. {dealer} will be in touch.', vars),
  { name: 'Sam', store: 'Stella Motors', phone: '07 3000 0000', suburb: 'Eagle Farm', state: 'QLD', website: 'https://stella.example' }, '2019 Toyota HiLux SR5')
  === 'Hi Bea,\n\nThanks for asking about the 2019 Toyota HiLux. Stella Motors will be in touch.\n\nSam\nStella Motors\n07 3000 0000\nEagle Farm, QLD\nhttps://stella.example\n\nThis is an automatic reply from Stella Motors to your email about their 2019 Toyota HiLux SR5 on Tyrebiter. Reply to this email to reach them.'
  && E.replyBody('Thanks.', { store: 'Stella Motors' }, 'Boat') === 'Thanks.\n\nStella Motors\n\nThis is an automatic reply from Stella Motors to your email about their Boat on Tyrebiter. Reply to this email to reach them.'
  && E.replyBody('Hi.\n', { name: 'Stella Motors', store: 'Stella Motors' }, 'Boat').startsWith('Hi.\n\nStella Motors\n\nThis is'));
// ...and it ends naming who it's sent for, the business by its legal name and ABN (migration 104; the DB test holds the same)
const SENT = 'Sent by Tyrebiter for Stella Motors Pty Ltd, ABN 51 824 753 556.';
ok('reply: it ends with who it\'s sent for, as dealer_reply_body() writes it', E.replyBody('Thanks.', { store: 'Stella Motors', sender: SENT }, 'Boat')
  === `Thanks.\n\nStella Motors\n\nThis is an automatic reply from Stella Motors to your email about their Boat on Tyrebiter. Reply to this email to reach them.\n${SENT}`
  && E.replyBody('Thanks.', { store: 'Stella Motors', sender: '  ' }, 'Boat') === E.replyBody('Thanks.', { store: 'Stella Motors', sender: null }, 'Boat')
  && E.replyBody('Thanks.', { store: 'Stella Motors', sender: null }, 'Boat').endsWith('Reply to this email to reach them.'));
const m104 = read('supabase/migrations/20261231000104_sender_line.sql');
const fnIn = (sql, name) => new RegExp(`create or replace function public\\.${name}\\(([\\s\\S]*?)(?:\\$\\$;|end \\$\\$;)`).exec(sql)?.[0] || '';
const line84 = /select 'Sent by Tyrebiter for '[\s\S]*?\|\| '\.'/.exec(fnIn(read('supabase/migrations/20261231000084_watchlist_offers.sql'), 'watch_offer_send'))?.[0] || '';
const line104 = /select 'Sent by Tyrebiter for '[\s\S]*?\|\| '\.'/.exec(fnIn(m104, 'store_sender_line'))?.[0] || '';
ok('reply: the line is made as the watchlist offer\'s is, word for word (its store\'s name when there\'s no business name)', !!line84 && !!line104
  && line104 === line84.replace('s.name)', 'p_store)'), [line84, line104]);
const send79 = fnIn(m79, 'send_enquiry'), send104 = fnIn(m104, 'send_enquiry');
ok('reply: "Email the seller" is migration 79\'s but for the reply\'s last line', !!send79 && send104.includes('l.title, store_sender_line(l.seller_id, s.name)),')
  && send104.replace('l.title, store_sender_line(l.seller_id, s.name)),', 'l.title),') === send79, send104.slice(0, 120));
ok('reply: the body takes the line last, and the settings carry it for the preview', /p_title text, p_sender text default null\) returns text/.test(fnIn(m104, 'dealer_reply_body'))
  && fnIn(m104, 'dealer_reply_body').includes(`coalesce(E'\\n' || nullif(btrim(coalesce(p_sender, ''), E' \\t\\n'), ''), '')`)
  && fnIn(m104, 'store_forms').includes(`jsonb_build_object('sender', store_sender_line((a->>'owner')::uuid, a->>'name'))`)
  && /revoke all on function public\.store_sender_line\(uuid, text\) from public, anon, authenticated;/.test(m104));
ok('reply: the Enquiry forms page says why it ends that way', W.FORMS_PAGE.replyLede.includes("ends with your business's name and ABN"));
ok('reply: a word it can\'t fill is caught', E.badReplyWord('Hi {frist_name} {listing}') === 'frist_name' && E.badReplyWord('Hi {first_name}, {dealer}') === null
  && E.badReplyWord('Braces {} too') === '' && E.fillReply('{listing}{listing}', vars) === '2019 Toyota HiLux SR52019 Toyota HiLux SR5');
ok('reply: starts filled in, with words it can use', [E.REPLY_DEFAULTS.subject, E.REPLY_DEFAULTS.open, E.REPLY_DEFAULTS.closed].every((t) => E.badReplyWord(t) === null)
  && E.REPLY_DEFAULTS.subject.length <= 150 && E.REPLY_DEFAULTS.open.length <= 1500);

// it goes as an email people can turn off, under the business's name, replying to it
ok('email: a business\'s reply carries the opt-out, and is in the alert settings by email only', OPTIONAL.has('dealer_reply') && ALERT_KINDS.includes('dealer_reply')
  && EMAIL_ONLY_ALERTS.includes('dealer_reply') && MARKET_ALERT_ROWS.some(([k]) => k === 'dealer_reply') && alertOn(null, 'dealer_reply', 'email', true)
  && read('src/app/api/unsubscribe/route.ts').includes('"dealer_reply"') && read('api/src/Tyrebiter.Api/Endpoints/AccountEndpoints.cs').includes('"dealer_reply"'));
ok('email: under its name, never a header or an address', fromName({ from_name: 'Stella Motors' }) === 'Stella Motors via Tyrebiter'
  && fromName({ from_name: '<x@evil.example> "Tyrebiter"\r\nBcc: a' }) === 'xevil.example Tyrebiter Bcc a via Tyrebiter' && fromName({}) === null && fromName({ from_name: '  ' }) === null
  && withFromName('Tyrebiter <hello@tyrebiter.com.au>', 'Stella Motors via Tyrebiter') === '"Stella Motors via Tyrebiter" <hello@tyrebiter.com.au>'
  && withFromName('hello@tyrebiter.com.au', null) === 'hello@tyrebiter.com.au', fromName({ from_name: '<x@evil.example> "Tyrebiter"\r\nBcc: a' }));
const b = { siteUrl: 'https://tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '12 345 678 901', address: 'Brisbane', phone: '1300 000 000' };
const mail = mailFor(b, { id: 1, user_id: 'u1', channel: 'email', to_addr: 'bea@x.example', kind: 'dealer_reply', title: 'Thanks', body: 'Hi Bea', link: '/lot/9',
  meta: { from_name: 'Stella Motors', reply_to: 'sales@stella.example' } }, (p) => 'SIG' + p.length);
ok('email: as it\'s sent', mail.fromName === 'Stella Motors via Tyrebiter' && mail.headers?.['Reply-To'] === 'sales@stella.example' && !!mail.headers?.['List-Unsubscribe']
  && mail.html?.includes('See the listing') && mail.text.includes('Manage alerts or unsubscribe'), mail);
ok('email: every other kind keeps Tyrebiter\'s own name', mailFor(b, { id: 2, user_id: 'u1', channel: 'email', to_addr: 'x@x.example', kind: 'seller', title: 'T', body: 'B', link: null,
  meta: { from_name: 'Stella Motors' } }, (p) => p).fromName === undefined);

// the database's refusals, in words
for (const code of ['enquiry_kind', 'enquiry_form', 'enquiry_time', 'enquiry_trade', 'enquiry_phone', 'store_forms']) {
  const said = /raise exception '(\w+):([^']*(?:''[^']*)*)'/g;
  const first = [...m79.matchAll(said)].find((m) => m[1] === code);
  const t = first ? errorWords(first[0].slice("raise exception '".length).replace(/''/g, "'")).text : '';
  ok(`refusal ${code} in its own words`, !!first && t.length > 10 && !/went wrong/.test(t) && /^[A-Z{]/.test(t), [code, t]);
}
ok('refusal: a kind the inbox doesn\'t have', errorWords('inbox_kind').text === 'Choose emails, viewing requests or trade-ins.');

// the inbox: what the buyer sent, quoted in the reply
const lead = { email: 'bea@x.example', title: '2019 Toyota HiLux SR5', first_name: 'Bea', at: '2026-12-20T03:00:00Z', message: 'Can I bring it Saturday?' };
ok('inbox: a viewing request quoted with its time', W.leadSaid({ ...lead, kind: 'viewing', viewing_at: '2027-01-02T00:30:00Z', viewing_state: 'QLD' })
  === 'Asked to see it on Saturday 2 January at 10:30 am (Brisbane time).\n\nCan I bring it Saturday?'
  && W.leadSaid({ kind: 'trade_in', trade_in: { year: 2015, make: 'Toyota', model: 'Corolla' }, message: '' }) === '2015 Toyota Corolla'
  && W.leadSaid({ kind: 'general', message: ' Hi ' }) === 'Hi');
const href = W.leadReplyHref({ ...lead, kind: 'trade_in', trade_in: { year: 2015, make: 'Toyota', model: 'Corolla', km: 120500 } });
ok('inbox: and in the reply', decodeURIComponent(href.split('&body=')[1]).endsWith('wrote:\r\n> 2015 Toyota Corolla\r\n> Kilometres: 120,500\r\n> \r\n> Can I bring it Saturday?'), href);
ok('inbox: a finance enquiry says it is one, and the menu has the enquiry forms after the inbox, live chat, its offers and its boosts', W.leadSaid({ kind: 'finance', message: 'Could I put $5,000 in?' }) === 'Asked about finance.\n\nCould I put $5,000 in?'
  && W.DEALER_NAV.map(([, l]) => l).slice(0, 7).join() === 'Dashboard,Inbox,Live chat,Special and finance offers,Watchlist offers,Boosts,Enquiry forms');

// the words: a listing (never "vehicle"), never "Sign in", plain sentences
const words = text([E.ENQUIRY_WORDS, E.ENQUIRY_KINDS, E.REPLY_WORDS, E.REPLY_DEFAULTS, W.FORMS_PAGE, W.INBOX_KINDS, W.LEAD_KIND_TAG, W.INBOX_PAGE, MARKET_ALERT_ROWS]);
ok('words: never "vehicle", never "Sign in"', !/\bvehicles?\b/i.test(words) && !/sign in/i.test(words), words.match(/\bvehicles?\b|sign in/i));
ok('words: the buyer\'s placeholders are filled where they\'re shown', E.ENQUIRY_WORDS.zone.includes('{city}') && E.ENQUIRY_WORDS.phone.includes('{mobile}'));
ok('words: nothing is booked until the seller confirms', E.ENQUIRY_WORDS.viewingLead.includes("isn't booked until") && E.ENQUIRY_WORDS.sentViewing.includes("isn't booked until")
  && m79.includes("It isn''t booked until you reply to confirm the time, or suggest another."));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
