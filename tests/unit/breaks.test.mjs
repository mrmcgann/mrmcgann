// When something breaks (migration 176; build 24): the functions it writes again are the ones they were, with only what
// changed, and the limits and words the database and the website both hold.
import fs from 'fs';
import { functionBefore, withChanges, fnText, migration, writtenAgain } from './copies.mjs';
import { OUTSIDE, OUTSIDE_TROUBLE, outsidePosts } from '../../src/lib/outside.ts';
import { STATUS_LIMITS, STATUS_PARTS } from '../../src/lib/statusWords.ts';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 400)}` : ''}`); };
const { file, sql } = migration('_when_something_breaks');
const tidy = (s) => (s ?? '').replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').replace(/\( /g, '(').trim().toLowerCase();

// ---- the functions written again
const topup = withChanges('record_topup', [["if t.status <> 'pending' then raise exception 'topup_closed'; end if;", "if t.status <> 'pending' and not (t.method = 'card' and t.status in ('cancelled', 'failed')) then raise exception 'topup_closed'; end if;"]], file);
ok("record_topup() is what it was, but a card that was charged always counts", tidy(fnText(sql, 'record_topup')) === tidy(topup), topup);
const before = functionBefore('admin_extend_closing', file), now = fnText(sql, 'admin_extend_closing');
const checks = (t) => tidy(t.slice(t.indexOf('if not is_admin()'), t.indexOf("perform pg_advisory_xact_lock"))).replace('v_by := extend_by(p_from, p_hours, now());', '').trim();
ok("admin_extend_closing() asks what it always asked", checks(now) === checks(before), checks(now));
const said = (t) => [...t.matchAll(/queue_(?:notice_many|seller_notice)\(([\s\S]*?)\);/g)].map((m) => tidy(m[1]).replaceAll('v_ext', 'e.id'));
ok('one auction moved later tells the same people the same things', said(fnText(sql, 'extend_closing_lot')).join('|') === said(before).join('|') && said(before).length === 3, said(fnText(sql, 'extend_closing_lot')).join('|'));
const claim = withChanges('claim_outbox', [
  ['p_limit int default 200, p_ids bigint[] default null)', 'p_limit int default 200, p_ids bigint[] default null, p_not text[] default null)'],
  ['and (expires_at is null or expires_at > now())', 'and (expires_at is null or expires_at > now()) and (p_not is null or channel <> all(p_not))'],
], file);
ok("claim_outbox() is what it was, but for the ways that aren't going", tidy(fnText(sql, 'claim_outbox')).replaceAll('public.', '') === tidy(claim).replaceAll('public.', ''), claim);
ok('the later migrations keep these', writtenAgain(['record_topup', 'admin_extend_closing', 'extend_closing_lot', 'extend_targets', 'claim_outbox'], file).length === 0);

// ---- the companies we ask things of: one list, and what people are told while one isn't answering
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const watched = [...read('api/src/Tyrebiter.Api/Services/Outside.cs').matchAll(/^ {12}new\("([a-z-]+)", \[?/gm)].map((m) => m[1]);
ok('each company the API watches has its words, and the other way round', watched.length === 15 && [...watched].sort().join() === OUTSIDE.map((c) => c.key).sort().join(), watched.join());
const between = (s, [least, most]) => s.length >= least && s.length <= most;
const posts = Object.entries(outsidePosts());
ok("the status page's posts are within its limits, about parts it has", posts.length >= 8 && posts.every(([, p]) => between(p.title, STATUS_LIMITS.title) && between(p.body, STATUS_LIMITS.body) && between(p.over, STATUS_LIMITS.body)
  && p.parts.length > 0 && p.parts.every((x) => STATUS_PARTS.some(([k]) => k === x))), JSON.stringify(posts.map(([k, p]) => [k, p.title.length, p.body.length])));
const lines = OUTSIDE.filter((c) => c.members).map((c) => [c.key, c.members.line]);
ok('a line says it\'s only for now, and is never news of a payment (nobody may have tried one, or we may not know)', lines.every(([, l]) => /just now/.test(l) && /isn't answering/.test(l) && l.endsWith('.') && !/charged/.test(l)), JSON.stringify(lines));
ok('what still works is said wherever there is something', /PayID, bank transfer and your Tyrebiter balance still work/.test(lines[0][1]) && lines.slice(1).filter(([k]) => !k.endsWith('-push')).every(([, l]) => /Try again in a few minutes/.test(l)), JSON.stringify(lines));
ok("only one we know never got there says a card wasn't charged", Object.entries(OUTSIDE_TROUBLE).every(([k, l]) => /hasn't been charged/.test(l) === (k === 'notCharged')) && OUTSIDE_TROUBLE.notCharged.includes(lines[0][1].split('. ')[0]));
ok('and one we don\'t says not to pay again', ['checking', 'stillChecking', 'waiting'].every((k) => /(Don't pay again|no need to pay again)/.test(OUTSIDE_TROUBLE[k])));
ok('nobody is told it\'s their mistake, or in anyone else\'s words', [...lines.map(([, l]) => l), ...Object.values(OUTSIDE_TROUBLE), ...posts.flatMap(([, p]) => [p.title, p.body, p.over])].every((s) => !/\b(sorry|oops|invalid|error|failed|server|API|outage|vehicle)\b/i.test(s) && !s.includes('who take ') && !s.includes('who do ') && !s.includes('who send ')));
const cs = fs.readdirSync(new URL('../../api/src/Tyrebiter.Api/', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.cs') && !/(^|\/)(obj|bin)\//.test(f)).map((f) => read(`api/src/Tyrebiter.Api/${f}`)).join('\n');
const askedFor = [...cs.matchAll(/OutsideWords\.(Said|Line)\("([a-zA-Z-]+)"\)/g)];
ok('the API only asks for words there are', askedFor.length >= 6 && askedFor.every(([, how, k]) => (how === 'Said' ? OUTSIDE_TROUBLE[k] : OUTSIDE.find((c) => c.key === k)?.members?.line)), askedFor.map((m) => m[0]).join());

// ---- what Help tells people about it is what the database does
const help = read('src/content/marketplace.ts').split('\n').find((l) => l.includes("What if Tyrebiter isn't working when an auction closes?"));
const limits = JSON.parse(/select '(\{[^']*"least"[^']*\})'/.exec(sql)[1]), hours = fnText(sql, 'outage_hours');
ok('Help says how long, and how much later', limits.least === 2 && limits.after === 30 && /for two minutes or more, nothing closes until they can/.test(help) && /in the half hour after/.test(help)
  && /then 1\b/.test(hours) && /< 120/.test(hours) && /else 24/.test(hours) && /an hour later after a short problem/.test(help) && /a day later after two hours or more/.test(help), `${JSON.stringify(limits)} ${hours}`);

console.log(`breaks: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
