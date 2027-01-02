// Safe updates (build 26; CLAUDE.md, "Safe updates"): every migration since the site was made ready to be updated while it's in use
// works with the version before it and keeps nobody waiting, as far as reading it can tell (scripts/safe-migrations.mjs, tried here on
// each way it can go wrong), and what goes up is put together from parts that agree with each other.
import fs from 'fs';
import { fnText, functionBefore, migration, migrations, withChanges, writtenAgain } from './copies.mjs';
import { OUTSIDE, statements } from '../../scripts/sql.mjs';
import { madeBy, problems } from '../../scripts/safe-migrations.mjs';
import { failedIn, gone, onPurpose } from '../../scripts/version-before.mjs';
import { HALVES } from '../../scripts/api-tests.mjs';
import { ALSO, CHECKS, askOf, filesIn, readyOf, run as ship, uploadOf } from '../../scripts/ship.mjs';
import { SITE_FILE, siteFileType } from '../../src/lib/siteFiles.ts';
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
  const [wait, soon] = [Number(cs.match(/Patience\(int WaitMs = (\d+)/)?.[1]), Number(read('api/src/Tyrebiter.Api/Data/PublicCache.cs').match(/SoonMs = (\d+)/)?.[1])];
  ok("a change to the database waits for less time than anyone's kept waiting for a new answer when there's one from a moment ago to give", wait >= 200 && wait + 150 <= soon);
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
  // (179 adds the Backup city's page, and has no version go up while everyone's being moved: backupcity.test.mjs; 180 Early warning's page; 182 Two people: staffroles.test.mjs)
  ok('copies: and nothing after it does but 179, 180 and 182 (or this test moves on with it)', writtenAgain(['staff_page_roles'], file).filter((f) => !/000(179|180|182)_/.test(f)).length === 0);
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

// ---- the version before, held to what it said
{
  const is = (was, now) => gone(was, now).join('; ');
  ok("answers: what's gone is named, wherever it was", is({ a: 1, b: { c: 'x', d: 2 }, lots: [{ id: 1 }, { id: 2, price: 5 }] }, { a: '1', b: { d: 3 }, lots: [{ id: 9 }] }) === 'a as a number; b.c; lots[].price', is({ a: 1, b: { c: 'x', d: 2 }, lots: [{ id: 1 }, { id: 2, price: 5 }] }, { a: '1', b: { d: 3 }, lots: [{ id: 9 }] }));
  ok("answers: more is never less, nor is nothing there just now", is({ a: 1, s: { n: 'x' }, l: [{ id: 1 }], on: true }, { a: 2, b: 3, s: null, l: [], on: false }) === '');
  ok("answers: how many of each there are isn't something it says", is({ cars: 12, boats: 3 }, { cars: 9 }) === '' && is({ cats: { cars: 12, boats: 3 } }, { cats: { cars: 1 } }) === '' && is({ 'lots:12': 1, x: 'y' }, { x: 'y' }) === '');
  const trx = '<UnitTestResult testId="1" testName="A.B.One" outcome="Passed"/><UnitTestResult testName="A.B.Two(how: &quot;x&quot;)" duration="1" outcome="Failed" ><Output/></UnitTestResult><UnitTestResult outcome="Failed" testName="A.C.Three"/>';
  ok('tests: the ones that failed, by name', failedIn(trx).join() === 'A.B.Two,A.C.Three', failedIn(trx).join());
  // in halves, on two machines: every test in one of them, and only one
  const inHalf = (filter, name) => (filter.includes('|') ? filter.split('|').some((f) => name.includes(f.split('~')[1])) : filter.split('&').every((f) => !name.includes(f.split('!~')[1])));
  const classes = fs.readdirSync(new URL('../../api/tests/Tyrebiter.Api.Tests', import.meta.url), { recursive: true }).filter((f) => /Tests\.cs$/.test(f)).map((f) => `Tyrebiter.Api.Tests.${f.replace('.cs', '').replaceAll('/', '.')}.ATest`);
  const where = classes.map((c) => Object.values(HALVES).filter((h) => inHalf(h, c)).length);
  ok('halves: every test class is in just one of them, and there are some in each', classes.length > 100 && where.every((n) => n === 1) && Object.values(HALVES).every((h) => classes.filter((c) => inHalf(h, c)).length > 30), `${classes.length}`);
  const rebuild = read('.github/workflows/rebuild.yml');
  ok("halves: GitHub has the same two, for this version's and the one before's", [...rebuild.matchAll(/half: \[(.*)\]/g)].map((m) => m[1]).join('|') === [Object.keys(HALVES).join(', '), Object.keys(HALVES).join(', ')].join('|'));
  const p = onPurpose('# a note\nATests.One   because nobody would notice\nATests.Two\nlot.json:a.b  it was never read\n');
  ok('on purpose: only with why', p.size === 2 && p.get('ATests.One') === 'because nobody would notice' && !p.has('ATests.Two'));
}

// ---- handed over by GitHub: once everything's passed, with everything that goes with it
{
  // (a job in halves is a check for each: its name, with each half's in it)
  const jobs = (f) => read(`.github/workflows/${f}`).split(/^jobs:\n/m)[1].split(/^(?=  [\w-]+:\n)/m).filter((j) => /^  [\w-]+:\n/.test(j)).flatMap((j) => {
    const name = /^    name: (.*)$/m.exec(j)?.[1] ?? /^  ([\w-]+):/.exec(j)[1], halves = /^        (half|language|part): \[(.*)\]$/m.exec(j);
    return halves ? halves[2].split(', ').map((h) => name.replace(`\${{ matrix.${halves[1]} }}`, h)) : [name];
  });
  const all = [...jobs('rebuild.yml'), ...jobs('ci.yml'), ...jobs('codeql.yml')];
  ok("ready: it waits for every check there is but the iPhone app's", CHECKS.slice().sort().join('|') === all.sort().join('|'), all.join(' | '));
  const y = read('.github/workflows/ship.yml');
  const names = ['rebuild.yml', 'ci.yml', 'codeql.yml', 'rehearse.yml', 'rehearse-cities.yml', 'rehearse-warnings.yml', 'rehearse-attacks.yml', 'access.yml'].map((f) => /^name: (.*)$/m.exec(read(`.github/workflows/${f}`))[1]);
  ok('ready: asked as each of them finishes', y.includes(`workflows: [${names.map((n) => (n.includes(',') ? `"${n}"` : n)).join(', ')}]`), names.join());
  ok('ready: and the rehearsals too, on what they are run on', ALSO.join('|') === [...jobs('rehearse.yml'), ...jobs('rehearse-cities.yml'), ...jobs('rehearse-warnings.yml'), ...jobs('rehearse-attacks.yml'), ...jobs('access.yml')].join('|')
    && !readyOf([...CHECKS.map((name, id) => ({ id, name, status: 'completed', conclusion: 'success' })), { id: 80, name: ALSO[0], status: 'in_progress' }]).go
    && /rehearsed didn't pass/.test(readyOf([...CHECKS.map((name, id) => ({ id, name, status: 'completed', conclusion: 'success' })), { id: 80, name: ALSO[0], status: 'completed', conclusion: 'failure' }]).why));
  // what puts a version up is what they're run on
  const rehearsed = read('.github/workflows/rehearse.yml').split('pull_request:').map((x) => [...x.split('workflow_dispatch:')[0].matchAll(/^      - ([^"\s]+)$/gm)].map((m) => m[1]));
  ok("rehearsals: run when anything they'd tell on changes, on a pull request as on main", rehearsed[0].join() === rehearsed[1].join() && rehearsed[0].every((p) => fs.existsSync(new URL(`../../${p.replace(/\/\*\*$/, '')}`, import.meta.url))) && rehearsed[0].length > 8, rehearsed[0].join());
  // and the robot that goes round the website, when anything it'd see changes
  const round = read('.github/workflows/access.yml').split('pull_request:').map((x) => [...x.split('workflow_dispatch:')[0].matchAll(/^      - ([^"\s]+)$/gm)].map((m) => m[1]));
  ok('round the website: when anything it would see changes, on a pull request as on main', round[0].join() === round[1].join() && round[0].every((p) => fs.existsSync(new URL(`../../${p.replace(/\/\*\*$/, '')}`, import.meta.url))) && round[0].includes('web/**') && round[0].includes('src/lib/**'), round[0].join());
  ok('ready: and never by one of the others by itself', ['Rebuild', 'Tests', 'Code scanning'].every((n) => names.includes(n)) && /github\.event\.workflow_run\.event == 'push'/.test(y));
  const runs = (over = {}) => CHECKS.map((name, id) => ({ id, name, status: 'completed', conclusion: 'success', ...(over[name] ?? {}) }));
  ok('ready: when everything has passed', readyOf(runs()).go && readyOf([...runs(), { id: 99, name: 'iPhone app (Swift/SwiftUI)', status: 'queued' }]).go);
  ok('ready: not while one is going, nor when one failed', !readyOf(runs({ test: { status: 'in_progress', conclusion: null } })).go && /test hasn't finished/.test(readyOf(runs({ test: { status: 'in_progress' } })).why) && /test, secrets didn't pass/.test(readyOf(runs({ test: { conclusion: 'failure' }, secrets: { conclusion: 'cancelled' } })).why)
    && !readyOf(runs().slice(1)).go);
  ok('ready: one run again counts by its latest', readyOf([{ id: 50, name: 'test', status: 'completed', conclusion: 'success' }, ...runs({ test: { conclusion: 'failure' } })]).go);

  // the words it uses are the updater's own
  const cs = read('api/src/Tyrebiter.Api/Updates/UpdateOptions.cs');
  const env = { RELEASE: 'a'.repeat(40), API_IMAGE: `r/api@sha256:${'1'.repeat(64)}`, WEB_IMAGE: `r/web@sha256:${'2'.repeat(64)}`, BY: 'rory', URGENT: 'true', AGAIN: 'true', CHANGES: 'One\nTwo', WHY: 'It broke' };
  const asked = [askOf('update', env), askOf('undo', env), askOf('settings', { ...env, AGAIN: '' })];
  const settings = asked.flat().map((a) => /^--Update:(\w+)=/.exec(a)?.[1]).filter(Boolean);
  ok('asked: every setting is one the updater has', settings.length === 12 && settings.every((n) => new RegExp(`public \\w+ ${n} \\{ get; set; \\}`).test(cs)), settings.join());
  ok('asked: a version, one to put back, and new settings', asked[0].slice(0, 2).join() === 'update,new' && asked[0].at(-1) === '--Update:Changes=One\nTwo' && asked[1].slice(0, 2).join() === 'update,undo' && !asked[1].some((a) => /Release|Urgent/.test(a)) && asked[2].includes('--Update:What=settings') && !asked[2].some((a) => /Release|Image/.test(a)), JSON.stringify(asked));

  // everything it's told, and what it does about it
  const go = async (args, more, answers) => {
    const said = [], calls = [], out = [];
    const code = await ship({ TOKEN: 't', PROJECT: 'p', REGION: 'r', POLL_MS: '1', ...env, ...more }, args, { say: (l) => { said.push(l); }, output: (l) => { out.push(l); }, sleep: async () => {},
      fetch: async (a, h) => { calls.push([a, h]); const x = answers(a, h, calls.length); return { ok: (x.status ?? 200) < 400, status: x.status ?? 200, json: async () => x.body, text: async () => JSON.stringify(x.body ?? '') }; } });
    return { code, said: said.join('\n'), calls, out: out.join() };
  };
  const running = (over = {}) => (a) => (a.endsWith(':run') ? { body: { metadata: { name: 'projects/p/x/executions/e1', logUri: 'https://log' } } } : /executions\/e1$/.test(a) ? { body: over } : { body: { template: { template: { containers: [{ image: 'r/api@sha256:1' }] } } } });
  let r = await go(['update'], {}, running({ completionTime: 'x', succeededCount: 1 }));
  ok('handed over: the updater is started with it', r.code === 0 && /written down/.test(r.said) && r.calls[1][0] === 'https://run.googleapis.com/v2/projects/p/locations/r/jobs/update:run'
    && JSON.stringify(JSON.parse(r.calls[1][1].body).overrides.containerOverrides[0].args) === JSON.stringify(asked[0]), JSON.stringify(r));
  r = await go(['update'], {}, running({ completionTime: 'x', failedCount: 1, logUri: 'https://log' }));
  ok("handed over: and it says when the updater won't have it", r.code === 1 && /stopped/.test(r.said) && r.said.includes('https://log'));
  r = await go(['update'], { API_IMAGE: 'r/api:latest' }, running());
  ok("handed over: never an image by a name that could come to mean another", r.code === 1 && r.calls.length === 0);
  r = await go(['update'], {}, () => ({ body: { template: { template: { containers: [{ image: 'us-docker.pkg.dev/cloudrun/container/hello' }] } } } }));
  ok('the first time: what to do, once', r.code === 1 && r.said.includes(`gcloud run jobs update update --project=p --region=r --image=${env.API_IMAGE}`) && r.calls.length === 1);
  r = await go(['undo'], {}, running({ completionTime: 'x', succeededCount: 1 }));
  ok('put back: waited for', r.code === 0 && /back on the version before/.test(r.said) && r.calls[0][0].endsWith(':run'));
  r = await go(['undo'], { WHY: ' no ' }, running());
  ok('put back: only with why', r.code === 1 && r.calls.length === 0);
  let n = 0;
  r = await go(['undo'], {}, (a) => (a.endsWith(':run') && n++ < 3 ? { status: 503, body: 'away' } : running({ completionTime: 'x', succeededCount: 1 })(a)));
  ok("put back: Google's asked again when it doesn't answer", r.code === 0 && n === 4, `${n} ${r.said}`);
  r = await go(['update'], { TOKEN: '' }, running());
  ok("not signed in: it says what's missing", r.code === 1 && /terraform output ship/.test(r.said) && r.calls.length === 0);
  const main = (status) => (a) => ({ body: a.includes('/compare/') ? { status } : { check_runs: runs() } });
  r = await go(['ready'], { REPO: 'o/r' }, main('ahead'));
  ok('ready: said to GitHub, with the commit the rest goes by', r.out === `go=true,release=${env.RELEASE}` && r.calls[0][0] === `https://api.github.com/repos/o/r/commits/${env.RELEASE}/check-runs?per_page=100&page=1`
    && r.calls[1][0] === `https://api.github.com/repos/o/r/compare/${env.RELEASE}...main`, r.out);
  ok("ready: never one that isn't on main, whatever's passed on it, nor anything that isn't a commit", (await go(['ready'], { REPO: 'o/r' }, main('diverged'))).out === 'go=false' && (await go(['ready'], { REPO: 'o/r' }, main('behind'))).out === 'go=false'
    && (await go(['ready'], { REPO: 'o/r' }, main('identical'))).out.startsWith('go=true') && (await go(['ready'], { REPO: 'o/r', RELEASE: 'main' }, main('ahead'))).code === 1);
  ok('ready: and everything after it goes by that one commit', (y.match(/RELEASE: \$\{\{ (?!needs\.ready\.outputs\.release)/g) ?? []).length === 1 && (y.match(/^ {10}ref: (.*)$/gm) ?? []).every((l) => l.endsWith('${{ needs.ready.outputs.release }}')) && (y.match(/^ {10}ref: /gm) ?? []).length === 2);

  // the website's files
  const dir = fs.mkdtempSync(`${process.env.TMPDIR ?? '/tmp'}/site-files-`);
  fs.mkdirSync(`${dir}/fonts`);
  for (const f of ['main-ABCD1234.js', 'chunk-B_x-9aZ0.js', 'styles-QNOEOU7P.css', 'fonts/plus-jakarta-sans-latin-wght-normal-XZSBT77D.woff2', 'favicon.ico', 'index.csr.html']) fs.writeFileSync(`${dir}/${f}`, f);
  r = await go(['files', dir], { FILES_BUCKET: 'b' }, (a, h) => ({ status: String(h.body).includes('"name":"main-') ? 412 : 200, body: {} }));
  ok("files: every one that's named by what's in it, and only if it isn't there", r.code === 0 && r.said === '3 files put up, and 1 were there from versions before.' && r.calls.every(([a]) => a.endsWith('/b/o?uploadType=multipart&ifGenerationMatch=0')) && filesIn(dir).length === 6, r.said);
  const up = String(uploadOf('b', 'fonts/a-12345678.woff2', Buffer.from('x')).body);
  ok('files: each with what it is, kept for good', up.includes('"contentType":"font/woff2"') && up.includes('"cacheControl":"public, max-age=31536000, immutable"'));
  r = await go(['files', dir], { FILES_BUCKET: 'b' }, (a, h) => ({ status: String(h.body).includes('styles') ? 403 : 200, body: 'no' }));
  ok("files: one that couldn't be put up stops it", r.code === 1 && /styles-QNOEOU7P\.css: 403/.test(r.said));
  fs.writeFileSync(`${dir}/odd.js`, 'x');
  r = await go(['files', dir], { FILES_BUCKET: 'b' }, () => ({ body: {} }));
  ok("files: nor is one the website wouldn't know as one of them left out quietly", r.code === 1 && /odd\.js/.test(r.said) && r.calls.length === 0);
  fs.rmSync(dir, { recursive: true });
  ok('files: the ones a page names, and nothing else', ['/main-FUVUHCSV.js', '/chunk-6S0znu7Z.js', '/chunk-AOjhr6RC.js', '/styles-QNOEOU7P.css', '/fonts/fraunces-latin-ext-600-italic-EXNKI4WS.woff'].every((f) => SITE_FILE.test(f) && siteFileType(f)) && ['/main.js', '/api/main-ABCD1234.js', '/fonts/../x-ABCD1234.js', '/index.csr.html', '/media/a-ABCD1234.js', '/main-ABCD1234.js.map', '/favicon.ico'].every((f) => !SITE_FILE.test(f) && !siteFileType(f)));
  const server = read('web/src/server.ts');
  ok('files: the website looks for the rest where they are all kept', server.includes('app.get(SITE_FILE,') && server.indexOf('app.use(express.static(browserDistFolder') < server.indexOf('app.get(SITE_FILE,') && /name  = "FILES_BASE"\n        value = "https:\/\/storage\.googleapis\.com\/\$\{google_storage_bucket\.files\.name\}"/.test(read('infra/run.tf')));
}

// ---- Google Cloud, set up for it
{
  const tf = read('infra/update.tf'), run = read('infra/run.tf'), live = read('infra/live.tf'), job = read('infra/database.tf');
  ok('set up: which version has people on it is the updater\'s, never Terraform\'s', [run, live].join('').match(/ignore_changes = \[template\[0\]\.containers\[0\]\.image, template\[0\]\.revision, template\[0\]\.scaling\[0\]\.min_instance_count, traffic, client, client_version\]/g)?.length === 3);
  const cs = read('api/src/Tyrebiter.Api/Updates/Updater.cs');
  ok('set up: the services and jobs are the ones it knows', ['api', 'web'].every((n) => run.includes(`name                = "${n}"`) || run.includes(`name     = "${n}"`)) && /name\s+= "live"/.test(live) && /name\s+= "database"/.test(job) && /name\s+= "update"/.test(tf)
    && cs.includes('Servers = ["api", "live"], Website = ["web"]') && cs.includes('JobImageAsync("database"') && cs.includes('JobImageAsync("update"'));
  ok('set up: its settings', ['Update__Project', 'Update__Region', 'Update__SiteUrl', 'ConnectionStrings__Database', 'Edge__Secret'].every((n) => tf.includes(`name  = "${n}"`) || tf.includes(`name = "${n}"`)) && ['Update__Project', 'Update__Region'].every((n) => run.includes(`name  = "${n}"`)));
  // the longest it could take: the database's own job, every share waited for as long as it may be, and the watch at the end
  const pace = Object.fromEntries([...read('api/src/Tyrebiter.Api/Updates/UpdateOptions.cs').matchAll(/public int (\w+) \{ get; set; \} = (\d+);/g)].map((m) => [m[1], Number(m[2])]));
  const longest = pace.Database + pace.AfterDatabase + 2 * (2 * pace.Start + 4 * (pace.Settle + pace.Most + 60)) + pace.Watch;
  const timeout = Number(/timeout = "(\d+)s"/.exec(tf)[1]);
  ok('set up: it has the time it could need', timeout >= longest * 1.2, `${longest} of ${timeout}`);
  ok("set up: GitHub's account can put files up and never change one", /resource "google_storage_bucket_iam_member" "ship"[\s\S]*?role   = "roles\/storage\.objectCreator"/.test(tf) && !/ship[\s\S]{0,200}objectAdmin/.test(tf) && tf.includes('.github/workflows/ship.yml@refs/heads/main'));
  const outs = read('infra/outputs.tf'), y = read('.github/workflows/ship.yml');
  const vars = [...new Set([...y.matchAll(/vars\.(SHIP_\w+)/g)].map((m) => m[1]))];
  ok('set up: what GitHub needs is what Terraform gives it', vars.length === 8 && vars.every((v) => new RegExp(`^    ${v} +=`, 'm').test(outs)), vars.join());
}

console.log(`safeupdates: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
