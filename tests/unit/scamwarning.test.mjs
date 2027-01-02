// A message that reads like a known scam (migration 186; src/lib/scamWords.ts): what's said is the database's word for word, the functions it changes are
// the ones they replace but for the warning, whoever wrote a message never hears of it, our team sees the words only when there's a reason to, and the
// emails say it where somebody will read it. What the rules find in a message is the database's tests' (tests/db, on tests/fixtures/words/scams.json).
import fs from 'fs';
import * as S from '../../src/lib/scamWords.ts';
import { mailFor, mailHtmlFor, withWarningLink } from '../../src/lib/outboxWords.ts';
import { PATTERN_KINDS, PATTERN_KIND_KEYS, patternLabel, patternLine } from '../../src/lib/patternWords.ts';
import { RISK_LIMITS, riskReasonLine } from '../../src/lib/riskWords.ts';
import { queueDetail, queueTitle } from '../../src/lib/queueWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const files = fs.readdirSync(new URL('../../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
const AT = files.find((f) => f.includes('000186_')), m186 = read(`supabase/migrations/${AT}`);
/** A function as a migration writes it, from its own line to the end of its body. */
const body = (sql, name) => new RegExp(`create or replace function public\\.${name}\\(.*?\\n(?:end )?\\$\\$( language [a-z]+[^;]*)?;`, 's').exec(sql)?.[0] ?? null;
/** The one it was before this migration. */
const before = (name) => { for (const f of files.filter((x) => x < AT).reverse()) { const b = body(read(`supabase/migrations/${f}`), name); if (b) return b; } return null; };

// ---- what's said, word for word and in the same order
const lines = Object.fromEntries([...body(m186, 'scam_line').matchAll(/when '(\w+)' then '((?:[^']|'')*)'/g)].map((m) => [m[1], m[2].replaceAll("''", "'")]));
ok('words: the database\'s, one for one', JSON.stringify(lines) === JSON.stringify(S.SCAM_SIGNS), JSON.stringify(lines).slice(0, 300));
ok('words: and how each begins', body(m186, 'scam_warning').includes(`'${S.SCAM_WORDS.head} '`));
const found = [...body(m186, 'scam_signs').matchAll(/s := s \|\| '(\w+)'::text/g)].map((m) => m[1]);
ok('words: said in the order they\'re found, the ones that matter most first', JSON.stringify(found) === JSON.stringify(Object.keys(S.SCAM_SIGNS)), found.join());
ok('words: two at most, and only ones there are', S.scamLines(['elsewhere', 'payid', 'code']).length === 2 && S.scamLines(['elsewhere', 'payid'])[0] === S.SCAM_SIGNS.payid && S.scamLines(['weather']).length === 0
  && S.scamLines(null).length === 0 && S.scamLines('payid').length === 0);
ok('words: short enough to read while somebody\'s in a hurry', Object.values(S.SCAM_SIGNS).every((x) => x.length <= 210 && /\.$/.test(x)), Object.entries(S.SCAM_SIGNS).filter(([, x]) => x.length > 210).map(([k, x]) => `${k} ${x.length}`).join());
ok('limits: the database\'s', JSON.stringify(JSON.parse(/select '(\{.*?\})'::jsonb/.exec(body(m186, 'scam_limits'))[1])) === JSON.stringify(S.SCAM_LIMITS));
ok('refusals: in the database\'s words', errorWords("message_warning:we couldn't find that message").text === "We couldn't find that message.");

// ---- the functions it changes are as they were, with the warning beside the message
const copies = {
  ask_question: [[" || message_warning_text('question', v_id::text)", '']],
  seller_answer_question: [[" || message_warning_text('answer', p_id::text)", '']],
  dealer_answer_question: [[" || message_warning_text('answer', p_id::text)", '']],
  seller_questions: [[", 'warning', message_warning_doc('question', q.id::text))", ')']],
  dealer_questions: [[", 'warning', message_warning_doc('question', q.id::text))", ')']],
  enquiry_mail: [["\n    || coalesce(E'\\n\\n' || scam_warning(scam_signs(replace(coalesce(p_message, ''), coalesce(nullif(p_email, ''), ' '), ' '), 'buyer')), '')", '']],
  send_enquiry: [[' v_warn bigint;', ''], ["  v_warn := message_warn('email', v_id::text, l.id, v_uid, l.seller_id, replace(v_msg, p.email, ' '), 'buyer');\n", ''],
    ["jsonb_strip_nulls(jsonb_build_object('reply_to', p.email, 'warning', v_warn)));", "jsonb_build_object('reply_to', p.email));"]],
  dealer_lead: [[" || jsonb_build_object('warning', (select message_warning_doc('email', d.enquiry_id::text) from dealer_leads d where d.id = p_id))", '']],
  chat_message_doc: [[",\n    'warning', case when m.author <> p_role and m.kind = 'text' and p_role in ('buyer', 'team') then message_warning_doc('chat', m.id::text) end)", ')']],
  chat_notices: [[" || message_warning_text('chat', c.mid::text)", ''], [" || message_warning_text('chat', c.mid::text)", '']],
  dispute_view: [["                    'warning', case when m.role in ('buyer', 'seller') and m.role <> v_role and v_role <> 'staff' then message_warning_doc('dispute', m.id::text) end,\n", '']],
  risk_limits: [['"scam_messages": [40], ', '']],
};
for (const [name, changes] of Object.entries(copies)) {
  let now = body(m186, name) ?? '';
  for (const [a, b] of changes) { ok(`copy: ${name} says it`, now.includes(a), a.slice(0, 80)); now = now.replace(a, b); }
  ok(`copy: ${name} is as it was otherwise`, now === before(name), `${now.length} ${before(name)?.length}`);
}
ok('copy: and no other function that was there is changed', [...m186.matchAll(/create or replace function public\.(\w+)\(/g)].every((m) => m[1] in copies || !before(m[1])));

// ---- who sees what
ok('who: the table is the server\'s alone, and never holds what was written', /alter table public\.message_warnings enable row level security;/.test(m186) && /revoke all on public\.message_warnings from public, anon, authenticated;/.test(m186)
  && !/^ {2}(body|words|message|text)\b/m.test(/create table public\.message_warnings \(([\s\S]*?)\n\);/.exec(m186)[1]));
ok('who: what reads them is never a member\'s to call', /'message_warning_doc\(text, text\)'[\s\S]*?revoke all on function public\.%s from public, anon, authenticated/.test(m186));
ok('who: our team reads the words only once there\'s a reason', /'words', case when v_open or w\.reported_at is not null or w\.source in \('question', 'answer'\) then/.test(body(m186, 'admin_member_warnings')));
ok('who: a message goes whether it can be read or not', /exception when others then\n {2}raise warning/.test(body(m186, 'message_warn')));

// ---- the emails: a box of its own, and where to say what it was when it's on no page of ours
const b = { siteUrl: 'https://www.tyrebiter.test', legalName: 'Tyrebiter Pty Ltd', abn: '11 111 111 111', address: '1 Test St', phone: '1300 000 000' };
const warned = [S.SCAM_WORDS.head, ...S.scamLines(['payid'])].join(' '), text = `Con sent you a message:\n\nUpgrade your PayID\n\n${warned}\n\nReply to this email to answer.`;
const row = { id: 1, user_id: 'u1', channel: 'email', to_addr: 'sal@example.com', kind: 'seller', title: 'Message about your ute', body: text, link: '/lot/10599', meta: { reply_to: 'con@example.com', warning: 42 } };
const mail = mailFor(b, row, (p) => p);
ok('email: says where to tell us, straight after the warning', mail.text.includes(`${warned}\n\nIf it is one, or it isn't, tell us: https://www.tyrebiter.test/account/warning/42\n\nReply to this email`));
ok('email: in a box, its first words bold', mail.html.includes(`background:#FFE9A8;font-size:16px;line-height:1.55;color:#1D1D1F"><b>${S.SCAM_WORDS.head}</b> PayID is free`) && mail.html.includes('<a href="https://www.tyrebiter.test/account/warning/42"'));
ok('email: nothing added to one that\'s fine, or with a number that isn\'t one', withWarningLink(b, text, null) === text && withWarningLink(b, text, { warning: '42' }) === text && withWarningLink(b, text, { warning: -1 }) === text && !mailHtmlFor(b, 'x', 'Is it still for sale?').includes('FFE9A8'));
ok('email: what it\'s about and its language, for a screen reader', /^<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>Message about your ute<\/title><\/head>/.test(mail.html));

// ---- our team's words
ok('team: a pattern like the others', PATTERN_KIND_KEYS.includes('scam_messages') && m186.includes(`check (kind in (${PATTERN_KIND_KEYS.map((k) => `'${k}'`).join(', ')}))`) && patternLabel('scam_messages') === 'Messages that read like a scam' && PATTERN_KINDS.scam_messages.other === null);
ok('team: what was found, in a line', patternLine('scam_messages', { people: 2, messages: 4, reported: 1, signs: ['link', 'payid'] }) === 'Written to 2 people in 30 days · Reported by 1 · PayID "upgrade", a link to be paid'
  && patternLine('scam_messages', { people: 1, signs: [] }) === 'Written to 1 person in 30 days', patternLine('scam_messages', { people: 2, messages: 4, reported: 1, signs: ['link', 'payid'] }));
ok('team: in the queue and the score', queueTitle({ kind: 'pattern', id: 1, facts: { pattern: 'scam_messages', facts: { people: 2 } } }) === 'Messages that read like a scam' && queueDetail({ kind: 'pattern', id: 1, facts: { pattern: 'scam_messages', facts: { people: 2 } } }).includes('Written to 2 people')
  && RISK_LIMITS.points.scam_messages[0] === 40 && riskReasonLine({ key: 'scam_messages', count: 1, points: 40 }) === 'Messages that read like a scam');
ok('team: a few words for each', Object.keys(S.SCAM_STAFF.sign).join() === Object.keys(S.SCAM_SIGNS).join() && ['question', 'answer', 'email', 'chat', 'dispute', 'note'].every((k) => S.SCAM_STAFF.from[k]) && m186.includes("check (source in ('question', 'answer', 'email', 'chat', 'dispute', 'note'))"));

// ---- the messages it's tried on are made up
const said = JSON.parse(read('tests/fixtures/words/scams.json'));
ok('messages: each kind is there, from each side', Object.keys(S.SCAM_SIGNS).every((k) => said.scams.filter((m) => m[2].includes(k)).length >= 4) && ['buyer', 'seller', 'team'].every((who) => said.fine.some((m) => m[0] === who)));
ok('messages: nobody real\'s address in any of them', [...said.scams, ...said.fine].every((m) => (m[1].match(/[\w.-]+\.(com|net|org)(\.au)?\b/gi) ?? []).every((x) => /(^|\.)example\.(com|net|org)$/i.test(x))),
  [...said.scams, ...said.fine].filter((m) => (m[1].match(/[\w.-]+\.(com|net|org)(\.au)?\b/gi) ?? []).some((x) => !/(^|\.)example\.(com|net|org)$/i.test(x))).map((m) => m[1]).slice(0, 3).join(' | '));

// ---- and we say so
const help = JSON.stringify(LEGAL_DOCS.help), privacy = JSON.stringify(LEGAL_DOCS.privacy);
ok('help: why a message says it', help.includes('Why does a message say it reads like a known scam?'));
ok('privacy: read by rules of our own, sent nowhere, and who sees what', /reads like a known scam/.test(privacy) && /rules of our own/.test(privacy));

console.log(`scamwarning: ${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
