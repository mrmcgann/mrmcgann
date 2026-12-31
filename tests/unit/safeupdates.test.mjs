// Safe updates (build 26; CLAUDE.md, "Safe updates"): every migration since the site was made ready to be updated while it's in use
// works with the version before it and keeps nobody waiting, as far as reading it can tell (scripts/safe-migrations.mjs, tried here on
// each way it can go wrong), and what goes up is put together from parts that agree with each other.
import fs from 'fs';
import { fnText, functionBefore, migration, migrations, withChanges, writtenAgain } from './copies.mjs';
import { OUTSIDE, statements } from '../../scripts/sql.mjs';
import { madeBy, problems } from '../../scripts/safe-migrations.mjs';
import { UPDATES_PAGE, UPDATE_LIMITS, updateMinutes, updateQuiet, updateStep, updateWhenLine } from '../../src/lib/updateWords.ts';
import { STAFF_PAGES, staffCanDo } from '../../src/lib/staffRoles.ts';
import { WITHIN } from '../../web/src/numbers.ts';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 600)}` : ''}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const sqlOf = (f) => read(`supabase/migrations/${f}`);

// ---- a migration's statements, never cut in half
{
  const s = statements(`-- first
-- safe: nobody asks for it any more
drop table a; /* two
lines */ select 'it''s; -- not a comment', "a;b" -- after
  , 3;
create function f() returns text language plpgsql as $fn$ begin return ';'; -- $$ ; end $fn$;
select 4`);
  ok('statements: five, each whole', s.length === 4 && s[2].text.includes('end $fn$') && s[3].text === 'select 4', JSON.stringify(s.map((x) => x.text)));
  ok('statements: the comments above each go with it, and nobody else\'s', s[0].above === 'first\nsafe: nobody asks for it any more' && s[1].above === 'two\nlines' && s[2].above === '' && s[3].above === '', JSON.stringify(s.map((x) => x.above)));
  ok('statements: where each starts', s.map((x) => x.line).join() === '3,4,6,7', s.map((x) => x.line).join());
}

// ---- what a migration may do while the version before is answering everyone, and what it has to give a reason for
{
  const before = madeBy([`create table public.lots (id bigint, title text not null); create table bids (id bigint);
    create or replace function public.price(p_lot bigint, p_now timestamptz default now()) returns numeric language sql as $$ select 1 $$;
    create function gone(a int) returns int language sql as $$ select 1 $$; drop function gone(int);`]);
  const cases = {
    // nothing that's there is changed, or it's only added to
    "alter table lots add column if not exists rev integer not null default 0, add column seen timestamptz": 0,
    "alter table public.lots add column price_from numeric check (price_from > 0)": 0,
    "create table asks (id bigint primary key, lot_id bigint not null references lots); create index asks_lot on asks (lot_id); revoke all on asks from anon": 0,
    "create or replace function price(p_lot bigint, p_now timestamp with time zone default now()) returns numeric language sql as $$ select 2 $$": 0,
    "create or replace function price_of(p_lot bigint) returns numeric language sql as $$ delete from lots; drop table lots; $$; revoke all on function price_of(bigint) from public": 0,
    "create function gone(a bigint) returns int language sql as $$ select 1 $$": 0,
    "drop trigger if exists zz_a on lots; create trigger zz_a before update on lots for each row execute function f()": 0,
    "drop policy if exists lots_read on lots; create policy lots_read on lots for select using (true)": 0,
    "insert into settings (key, value) values ('updates', '{}') on conflict do nothing; comment on column lots.rev is 'to rename'": 0,
    "alter table lots add constraint lots_price check (price > 0) not valid": 0,
    "insert into health_marks select key, now() from jsonb_each('{}')": 0,
    // the version before would fail, or read the wrong thing
    "drop table bids": 1, "drop function if exists price(bigint, timestamptz)": 1, "drop trigger zz_a on lots": 1, "drop view v": 1, "drop index lots_live": 1,
    "alter table lots drop column title": 1, "alter table lots rename column title to name": 1, "alter function price(bigint) rename to cost": 1,
    "alter table lots alter column title type varchar(80)": 1, "alter table lots alter column title set not null, alter title drop default": 2,
    "alter table lots add column rev integer not null": 1, "alter table lots enable row level security": 1,
    "create function price(p_lot bigint) returns numeric language sql as $$ select 1 $$": 1,
    "create or replace function price(p_lot bigint, p_who uuid) returns numeric language sql as $$ select 1 $$": 1,
    "revoke select on bids from authenticated": 1, "revoke execute on function price(bigint, timestamptz) from anon": 1,
    // everyone would wait
    "create index lots_rev on lots (rev)": 1, "create unique index if not exists b on public.bids (id)": 1, "create index concurrently if not exists lots_rev on lots (rev)": 1,
    "alter table lots add constraint lots_price check (price > 0)": 1, "alter table lots add foreign key (seller) references profiles": 1,
    "update lots set rev = 1": 1, "delete from bids where id < 5": 1, "truncate bids": 1, "insert into bids select id from lots": 1, "with x as (select 1) insert into bids select id from lots": 1,
    "do $$ begin update lots set rev = 1; end $$": 1,
    // never, whatever the reason
    "-- safe: it has to wait for as long as it takes\nset lock_timeout = '1h'": 1, "-- safe: only for a moment while it is changed\nlock table lots": 1, "commit": 1, "vacuum lots": 1,
  };
  const wrong = Object.entries(cases).filter(([sql, n]) => problems(sql, before).length !== n);
  ok('what a migration may do, and what it has to give a reason for', !wrong.length, wrong.map(([sql, n]) => `${sql}: ${JSON.stringify(problems(sql, before))}, not ${n}`).join('\n'));
  ok('a reason straight above it is enough, in a sentence', !problems("-- safe: nothing has asked for it since the version before last\ndrop table bids", before).length
    && problems("-- safe: ok\ndrop table bids", before).length === 1 && problems("-- safe: nothing has asked for it since the version before last\nselect 1; drop table bids", before).length === 1);
  const outside = (s) => problems(`${OUTSIDE}: lots is big, and people are bidding on it\n${s}`, before);
  ok('outside a transaction: only what keeps nobody waiting', !outside('create index concurrently if not exists lots_rev on lots (rev); analyze lots; alter table public.lots validate constraint lots_price; drop index concurrently if exists lots_old').length
    && outside('create index lots_rev on lots (rev)').length === 1 && outside('create index concurrently lots_rev on lots (rev)').length === 1 && outside('update lots set rev = 1').length === 1
    && problems(`${OUTSIDE}\nanalyze lots`, before).length === 1);
}

// ---- every one since then
{
  const from = migrations.findIndex((f) => f.includes('_live_prices')) + 1;
  ok('the last one before these is where it was', from > 176, from);
  const all = migrations.map(sqlOf);
  for (let i = from; i < migrations.length; i++) {
    const said = problems(all[i], madeBy(all.slice(0, i)));
    ok(`${migrations[i]}: it works with the version before, and keeps nobody waiting`, !said.length, `\n   ${said.join('\n   ')}`);
  }
}

// ---- and the migrator that runs them allows the same outside a transaction, and starts one the same way
{
  const cs = read('api/src/Tyrebiter.Api/Data/Migrator.cs');
  ok('the migrator knows one by the same first line', cs.includes(`public const string Outside = "${OUTSIDE}";`));
  const theirs = /\[GeneratedRegex\(@"\^\((.*)\) \?", RegexOptions\.IgnoreCase\)\]\n\s*private static partial Regex OutsideStatement/.exec(cs)?.[1].replace('(?<index>[a-z_][a-z0-9_]*)', '[a-z_][a-z0-9_]*');
  const ours = /if \(!\/\^\((.*)\)\\b\/i\.test\(one\(s\.text\)\)\)/.exec(read('scripts/safe-migrations.mjs'))?.[1];
  ok('and allows the same there', !!ours && theirs === ours, `${theirs}\n${ours}`);
}

// ---- the numbers and the words, the same wherever they're kept
{
  const { file, sql } = migration('_safe_updates');
  const limits = JSON.parse(/function public\.update_limits\(\)[\s\S]*?'(\{.*?\})'::jsonb/.exec(sql)[1]);
  ok("the limits are the database's", JSON.stringify(limits) === JSON.stringify(UPDATE_LIMITS), JSON.stringify(limits));
  const times = /function public\.version_times\(\)[\s\S]*?array\[([\d, ]+)\]/.exec(sql)[1].split(', ').map(Number);
  const theirs = /int\[\] Within = \[([\d, ]+)\]/.exec(read('api/src/Tyrebiter.Api/Updates/Verdict.cs'))[1].split(', ').map(Number);
  ok('how long answers took is counted alike by the database, the API and the website', times.join() === WITHIN.join() && theirs.join() === WITHIN.join() && WITHIN.length === 9, `${times}\n${theirs}\n${WITHIN}`);
  ok('copies: staff_page_roles() is the one before with only this page', withChanges('staff_page_roles', [['"health": ["tech"],', '"health": ["tech"], "updates": ["tech"],']], file) === fnText(sql, 'staff_page_roles'));
  const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
  ok("copies: that's the only one it writes out again", written.filter((n) => functionBefore(n, file)).join() === 'staff_page_roles', written.filter((n) => functionBefore(n, file)).join());
  ok('copies: and nothing after it does (or this test moves on with it)', writtenAgain(['staff_page_roles'], file).length === 0);
  ok('who: tech, and the owners', STAFF_PAGES.updates.join() === 'tech' && ['update-hold', 'update-now', 'update-undo'].every((a) => staffCanDo(['tech'], a) && !staffCanDo(['support'], a)));
  const said = updateWhenLine({ ok: false, why: 'hours', at: '2027-02-15T23:00:00Z' });
  ok('when: the hours are the limits', said.includes('between 9 am and 3 pm') && UPDATE_LIMITS.from === 9 && UPDATE_LIMITS.to === 15 && /^It goes up on Tue 16 Feb/.test(said), said);
  ok('when: each reason has its own words', new Set([{ ok: true }, { ok: false, why: 'hold' }, { ok: false, why: 'trouble' }, { ok: false, why: 'closing', n: 41 }, { ok: false, why: 'hours', at: null }].map(updateWhenLine)).size === 5);
  const now = new Date('2027-02-16T00:02:00Z');
  ok('its updater: quiet after a minute and a half', updateQuiet({ status: 'going', seen_at: '2027-02-16T00:00:00Z' }, now) && !updateQuiet({ status: 'going', seen_at: '2027-02-16T00:01:00Z' }, now) && !updateQuiet({ status: 'done', seen_at: '2027-02-16T00:00:00Z' }, now));
  ok('steps: each is one of the four on the way', ['database', 'after', 'servers', 'website', 'watching'].map(updateStep).join() === 'Database,Database,Servers,Website,Watching' && updateStep(null) === 'Starting' && updateMinutes({ started_at: '2027-02-16T00:00:00Z', ended_at: '2027-02-16T01:08:10Z' }) === 68);
  // the updater's own steps are the page's
  const cs = read('api/src/Tyrebiter.Api/Updates/Updater.cs');
  const steps = [...new Set([...cs.matchAll(/step = "(\w+)"/g)].map((x) => x[1]).concat([...cs.matchAll(/PartAsync\("(\w+)"/g)].map((x) => x[1])))];
  ok('steps: every one the updater says has its name', steps.length >= 7 && steps.every((x) => updateStep(x) !== 'Starting'), steps.join());
  const words = JSON.stringify(UPDATES_PAGE) + said;
  ok("words: they're for people", !/deploy|revision|rollback|canary|release\b/i.test(words));
}

console.log(`safeupdates: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
