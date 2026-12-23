// Staff notes on a member (migration 129; src/lib/noteWords.ts; register section 76): the limits, the tidying, the
// card-number check and the database's refusals are the website's word for word; whoever opens a member's page writes
// them; the admin log never keeps a note's words; and the API, the pages and the privacy policy say what they do.
import fs from 'fs';
import {
  NOTE_CARD, NOTE_ERRORS, NOTE_LIMITS, NOTES_WORDS, hasCardNumber, luhnOk, noteClean, noteError, noteLength, noteProblem,
} from '../../src/lib/noteWords.ts';
import { STAFF_ACTIONS, STAFF_PAGES, staffCanDo } from '../../src/lib/staffRoles.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { auditDetail } from '../../src/lib/redact.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m129 = read(MIG + files.find((f) => f.includes('000129_staff_notes')));
const sql = (words) => words.replace(/'/g, "''");

// ---- the limits and the refusals: the database's, word for word
const limits = JSON.parse(/function public\.member_note_limits\(\) returns jsonb[\s\S]*?select '([\s\S]*?)'::jsonb/.exec(m129)[1]);
ok('limits: the database keeps the same', eq(Object.fromEntries(Object.entries(limits).sort()), Object.fromEntries(Object.entries(NOTE_LIMITS).sort())), limits);
ok('limits: the table holds a note to them', m129.includes(`char_length(body) between ${NOTE_LIMITS.min} and ${NOTE_LIMITS.max}`)
  && m129.includes(`char_length(removed_why) between ${NOTE_LIMITS.whyMin} and ${NOTE_LIMITS.whyMax}`), '');
for (const [key, words] of Object.entries(NOTE_ERRORS)) {
  ok(`refusals: "${key}" is the database's, word for word`, m129.includes(`member_note:${sql(words)}`) || m129.includes(`'${sql(words)}'`), words);
  ok(`refusals: "${key}" reads as errorWords() shows it`, errorWords(`member_note:${words}`).text === noteError(key), errorWords(`member_note:${words}`).text);
}
ok('refusals: the words say the numbers the limits do', NOTE_ERRORS.long.includes(NOTE_LIMITS.max.toLocaleString('en-AU')) && NOTE_ERRORS.pinned.includes(`${NOTE_LIMITS.pinned} pinned`));

// ---- tidying and the card-number check, as the database does them
ok('tidying: line breaks kept, at most one empty line, no spaces at a line\'s end, tabs as spaces', noteClean('  hello \t there  \r\n\r\n\r\n\r\nnext line   \n\x07bell  ') === 'hello   there\n\nnext line\nbell');
ok('tidying: nothing but spaces is nothing', noteClean(' \n \r\n\t ') === '');
ok('tidying: a long run of spaces is quick', (() => { const t = Date.now(); noteClean(' '.repeat(100_000) + 'x' + ' '.repeat(100_000)); return Date.now() - t < 500; })());
ok('tidying: the database\'s steps, in order', m129.includes("chr(13) || chr(10), chr(10)") && m129.includes("'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'")
  && m129.includes("' +' || chr(10), chr(10)") && m129.includes("chr(10) || '{3,}', chr(10) || chr(10)") && m129.includes("' ' || chr(10))"));
ok('length: characters, as the database counts them', noteLength('🚗🚗') === 2 && noteLength('ab') === 2);
ok('luhn: the card check (ISO/IEC 7812)', luhnOk('4111111111111111') && luhnOk('5555555555554444') && !luhnOk('4111111111111112') && !luhnOk('411111111111') && !luhnOk('41111111111111111111'));
ok('cards: one with spaces or dashes, or none', hasCardNumber('Paid with 4111 1111 1111 1111') && hasCardNumber('card 5555-5555-5555-4444 declined') && hasCardNumber('4111111111111111'));
ok('cards: a tracking number, an ABN, a mobile or a number that fails the check is fine', !hasCardNumber('tracking 123456789012345678901234') && !hasCardNumber('ABN 51 824 753 556, mobile 0491 570 006')
  && !hasCardNumber('4111 1111 1111 1112') && !hasCardNumber('41111111111111112') && !hasCardNumber('acct 062-000 12345678'));
ok('cards: the database\'s pattern', m129.includes(`'${NOTE_CARD.source}'`), NOTE_CARD.source);
ok('problems: in the database\'s order', noteProblem(' a ') === noteError('empty') && noteProblem('x'.repeat(2001)) === noteError('long') && noteProblem('Paid with 4111 1111 1111 1111') === noteError('card')
  && noteProblem(' Called them back. ') === null);

// ---- who writes them: whoever opens a member's page
ok('roles: whoever opens a member\'s page writes notes', eq([...STAFF_ACTIONS['member-note']].sort(), [...STAFF_PAGES.users].sort()), STAFF_ACTIONS['member-note']);
ok('roles: not sales, marketing or tech', !staffCanDo(['sales'], 'member-note') && !staffCanDo(['marketing'], 'member-note') && !staffCanDo(['tech'], 'member-note') && staffCanDo(['support'], 'member-note'));
ok('roles: only whoever wrote one, or an owner, removes it', m129.includes("n.written_by is distinct from (select auth.uid()) and not ('owner' = any(staff_roles_of((select auth.uid()))))"));

// ---- the admin log never keeps a note's words; what was done and why, it does
const logged = auditDetail({ do: 'remove', userId: 'x', noteId: 7, why: 'Wrote it on the wrong member', noteText: 'Called about a refund', note_text: 'y' });
ok('admin log: a note\'s words are hidden, why it was removed is kept', logged.noteText === '•••' && logged.note_text === '•••' && logged.why === 'Wrote it on the wrong member' && logged.noteId === 7);
ok('admin log: a reason called "note" elsewhere is still kept', auditDetail({ note: 'Called them.' }).note === 'Called them.');
ok('admin log: the table\'s own trigger logs which fields, never the words', m129.includes("create trigger zz_audit_admin after insert or update or delete on public.member_notes for each row execute function public.audit_admin_write('id')"));

// ---- the API: the action, the member's page, the members list, the queue and the clock
const patterns = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Patterns.cs');
const everyday = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs');
const queue = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Queue.cs');
const clock = read('api/src/Tyrebiter.Api/Services/Clock.cs');
ok('API: the action and its words', everyday.includes('case "member-note":') && patterns.includes('b.Text("noteText")') && patterns.includes('admin_member_note($1::uuid, $2::text, $3)')
  && patterns.includes('admin_member_note_remove($1, $2::uuid, $3::text)') && patterns.includes('admin_member_note_pin($1, $2::uuid, $3)')
  && ['noteMember', 'noteItem', 'noteDo', 'noteAdded', 'noteAddedPinned', 'notePinned', 'noteUnpinned', 'noteRemoved'].every((k) => ACTION_WORDS[k] && patterns.includes(`"${k}"`)));
ok('API: the member\'s page carries their notes', patterns.includes("'notes', admin_member_notes($1::uuid)"));
ok('API: the members list counts them', everyday.includes("'notes', (select count(*) from member_notes n where n.user_id = m.id and n.removed_at is null)")
  && everyday.includes("'pinned', (select count(*) from member_notes n where n.user_id = m.id and n.pinned)"));
ok('API: the queue carries the pinned ones, asked once the roles are checked', queue.includes('member_notes_pinned($1::uuid[])') && queue.includes('GateAsync(ctx, db, "queue")'));
ok('API: the clock tidies them daily', clock.includes('Due("notes_prune", 4, 30)') && clock.includes('CallAsync("member_notes_prune")'));

// ---- the pages
const notesPage = read('web/src/app/pages/admin/member-notes.ts');
const memberPage = read('web/src/app/pages/admin/member.ts');
const queuePage = read('web/src/app/pages/admin/queue.ts');
const membersPage = read('web/src/app/pages/admin/members.ts');
ok('pages: the form sends the API\'s fields, checked here first', notesPage.includes("{ do: 'add', userId: this.userId(), noteText: this.text(), pin: this.pin() }") && notesPage.includes('noteProblem(this.text())'));
ok('pages: removing asks why on the page, never a pop-up', notesPage.includes("[field]=\"{ name: 'why', placeholder: w.removeWhy }\"") && !/confirm\(|alert\(/.test(notesPage));
ok('pages: pinned notes at the top of the member\'s page, in the queue and on the members list', memberPage.includes("'pinned-note-' + n.id") && queuePage.includes('nw.queueLine(n.text, n.by, when(n.at))')
  && membersPage.includes('nw.listTag'));
ok('pages: notes keep their line breaks and are never markup', notesPage.includes('white-space: pre-wrap') && !notesPage.includes('innerHTML'));

// ---- words
ok('words: the lead says who sees them and what never goes in one', NOTES_WORDS.lead.includes('Only our team sees notes') && NOTES_WORDS.lead.includes('notes included')
  && NOTES_WORDS.lead.includes('card number'));
ok('words: the queue line and the count', NOTES_WORDS.queueLine('Call first', 'Sid Support', 'Mon 11 Jan, 9:00 am') === 'Pinned note: Call first (Sid Support, Mon 11 Jan, 9:00 am)'
  && NOTES_WORDS.count(29) === '29 of 2,000' && NOTES_WORDS.listCount(1) === '1 note' && NOTES_WORDS.listCount(3) === '3 notes');
ok('words: a removed note says who removed it and why', NOTES_WORDS.removed('Sid Support', 'Mon 11 Jan', null, 'Tue 12 Jan', 'Wrong member') === 'A note by Sid Support from Mon 11 Jan was removed by someone on our team on Tue 12 Jan: Wrong member');
const staffWords = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i;
const flat = (o) => Object.values(o).map((v) => (typeof v === 'function' ? v('x', 'y', 'z', 'w', 'v') : String(v))).join(' ');
ok('words: never the agent model\'s', !staffWords.test(flat(NOTES_WORDS)) && !/\blots?\b/i.test(flat(NOTES_WORDS)), flat(NOTES_WORDS));

// ---- the privacy policy says so
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('privacy: what we collect includes our team\'s notes', privacy['What we collect'].includes("our team's notes about your account (what you asked us and what we did about it)"));
ok('privacy: how long they\'re kept, as the database keeps them', privacy['How long we keep it'].includes("Our team's notes about an account are kept while it is, and deleted with it, unless we closed it first: then for 2 years after it's deleted.")
  && m129.includes('new.deleted_at is not null and old.deleted_at is null and new.suspended_at is null') && NOTE_LIMITS.keepYears === 2);
ok('privacy: members can ask for a copy, notes included, and for anything wrong to be put right', privacy['Access, correction and deletion'].includes("our team's notes about your account included")
  && privacy['Access, correction and deletion'].includes("to put right anything in it that's wrong"));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
