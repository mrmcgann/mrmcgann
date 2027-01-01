// The backup city (build 27; CLAUDE.md, "The backup city"; tests/cities rehearses it): what the database, the API, the pages, Terraform and
// GitHub each say of it is the same, the functions migration 179 writes out again are the ones before them but for what it means to change,
// and GitHub's button is tried here with everything it talks to stood in for.
import fs from 'fs';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';
import { COMMANDS, askOf, regionsOf, run as cities, signInAgain } from '../../scripts/cities.mjs';
import { ALSO, run as ship } from '../../scripts/ship.mjs';
import { BACKUP_HEALTH, BACKUP_KINDS, CITY_LIMITS, CITY_PAGE, backupFacts, backupsSet, behindBy, lasted, moveLines, moveName, moveNow, notNowLine, weighs } from '../../src/lib/cityWords.ts';
import { evaluate } from '../../src/lib/healthChecks.ts';
import { MARKET_PRIVACY } from '../../src/content/marketplace.ts';
import { STAFF_PAGES, staffCanDo } from '../../src/lib/staffRoles.ts';
import { STAFF_NAV, HEALTH_PAGE } from '../../src/lib/staffWords.ts';
import { updateWhenLine } from '../../src/lib/updateWords.ts';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 700)}` : ''}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('_backup_city');
const cs = (name) => read(`api/src/Tyrebiter.Api/${name}.cs`);

// ---- the functions it writes out again
{
  const moving = (key) => `  if exists (select 1 from city_moves where status in ('asked', 'going')) then return '{${key}, "why": "moving"}'; end if;\n`;
  const copies = {
    // a listing's copy still goes up by one with everything a screen shows changing, and by a turn's million only while it's being raised
    lot_rev: [["declare v text;", "declare v text; v_raise text := coalesce(current_setting('tyrebiter.raise', true), '');"], ['  if (old.status,', "  if v_raise = '' and (old.status,"],
      ['  new.rev := old.rev + 1;', "  new.rev := case when v_raise = '' then old.rev + 1 else greatest(old.rev + 1, v_raise::bigint + old.rev % (city_limits() ->> 'raise')::int) end;"]],
    // each debit's own name goes with it
    billing_debits_due: [["jsonb_build_object('id', p.id, 'amount'", "jsonb_build_object('id', p.id, 'key', p.debit_key, 'amount'"]],
    admin_billing_retry: [['v_due numeric; v_id bigint;', 'v_due numeric; v_id bigint; v_key text;'], ['returning id into v_id;', 'returning id, debit_key into v_id, v_key;'], ["jsonb_build_object('id', v_id, 'amount'", "jsonb_build_object('id', v_id, 'key', v_key, 'amount'"]],
    // nothing goes up while everyone's being moved
    update_when: [["  if p_urgent then return", `${moving('"ok": false')}  if p_urgent then return`]],
    update_take: [["  select * into u from updates where status = 'going';\n", `${moving('"do": null')}  select * into u from updates where status = 'going';\n`],
      // (and it keeps which city it went up in)
      ['holder = p_holder, seen_at = p_now where id = u.id returning', "holder = p_holder, seen_at = p_now, state = state || jsonb_strip_nulls(jsonb_build_object('city', (select value ->> 'city' from settings where key = 'city'))) where id = u.id returning"]],
    // settings are each city's own, so they can only be put back in the one they went up in
    update_undo_core: [['declare u updates%rowtype;', 'declare u updates%rowtype; v_city text;'], ['  update updates set undo_asked_at = now()', `  select value ->> 'city' into v_city from settings where key = 'city';
  if u.what = 'settings' and coalesce(u.state ->> 'city', v_city) is distinct from v_city then
    raise exception 'site_update:everyone''s been moved to the other city since those settings went up: change them back in Terraform instead';
  end if;
  update updates set undo_asked_at = now()`]],
    staff_page_roles: [['"updates": ["tech"], ', '"updates": ["tech"], "backup-city": ["tech"], ']],
  };
  for (const [name, changes] of Object.entries(copies)) ok(`copies: ${name}() is the one before, with only that`, withChanges(name, changes, file) === fnText(sql, name), withChanges(name, changes, file));
  const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
  ok("copies: they're the only ones it writes out again", written.filter((n) => functionBefore(n, file)).sort().join() === Object.keys(copies).sort().join(), written.filter((n) => functionBefore(n, file)).join());
  // (180 adds Early warning's page to who opens what, and 182 Two people: earlywarning.test.mjs, staffroles.test.mjs)
  const later = writtenAgain(Object.keys(copies), file).filter((f) => !/000(180|182)_/.test(f));
  ok('copies: and nothing after it does but 180 and 182 (or this test moves on with it)', later.length === 0, later.join());
  // everything it makes is the server's, but for the three our team press (each asks who's pressing)
  const revoked = /revoke all on function ([\s\S]*?)\n  from public, anon, authenticated;/.exec(sql)[1], given = /to service_role;\ngrant execute on function (.*) to authenticated, service_role;/.exec(sql)[1];
  const fresh = written.filter((n) => !functionBefore(n, file));
  ok('who: none of it is for anybody to ask but the server and our team', fresh.every((n) => revoked.includes(`public.${n}(`)) && given.match(/public\.\w+/g).join() === 'public.admin_city,public.admin_city_move,public.admin_city_cancel', fresh.filter((n) => !revoked.includes(`public.${n}(`)).join());
  ok('who: only an owner moves everyone', ['admin_city_move', 'admin_city_cancel'].every((n) => fnText(sql, n).includes('perform staff_owner_only();')) && fnText(sql, 'admin_city').includes('if not is_admin()'));
  ok('who: each function keeps to its own schema', fresh.every((n) => fnText(sql, n).includes('set search_path = public')), fresh.filter((n) => !fnText(sql, n).includes('set search_path = public')).join());
}

// ---- the limits, and everything said of it
{
  const limits = JSON.parse(/function public\.city_limits\(\)[\s\S]*?'(\{.*?\})'::jsonb/.exec(sql)[1]);
  ok("the limits are the database's", JSON.stringify(limits) === JSON.stringify(CITY_LIMITS), JSON.stringify(limits));
  ok("the job's own copy limit is the same", new RegExp(`public int Old \\{ get; set; \\} = ${CITY_LIMITS.copy};`).test(cs('Cities/CityOptions')) && cs('Cities/Mover').includes(`city_hold(${CITY_LIMITS.hold})`));
  const kinds = /check \(kind in \('copied', (.*?)\)\)/.exec(sql)[1].match(/\w+/g);
  ok('backups: every kind has its words, and what Site health says of it', ['copied', ...kinds].join() === Object.keys(BACKUP_KINDS).join() && Object.keys(BACKUP_HEALTH).join() === ['copied', ...kinds].join()
    && Object.values(BACKUP_HEALTH).every((h) => ['good', 'late', 'wrong'].every((k) => h[k].includes('{t}')) && !h.never.includes('{t}')));
  const whys = [...fnText(sql, 'city_not_now').matchAll(/'why', '(\w+)'|"why": "(\w+)"/g)].map((m) => m[1] ?? m[2]);
  const theirs = [...fnText(sql, 'city_not_now_words').matchAll(/when '(\w+)' then/g)].map((m) => m[1]);
  const lines = whys.map((why) => notNowLine({ why, n: 1 }));
  ok('not now: each reason has words, on the page and in the database', whys.join() === theirs.join() && whys.length === 4 && new Set(lines).size === 4 && lines.every((l) => /^[A-Z].*\.$/.test(l)), lines.join('\n'));
  ok('not now: how many', notNowLine({ why: 'closing', n: 1 }).startsWith('An auction with bids on it closes') && notNowLine({ why: 'closing', n: 12 }).startsWith('12 auctions with bids on them close') && notNowLine({ why: 'closing', n: 12 }).includes('half hour') && CITY_LIMITS.closing === 30 && notNowLine(null) === null);
  ok('and no new version goes up meanwhile, in words', updateWhenLine({ ok: false, why: 'moving' }).length > 20 && updateWhenLine({ ok: false, why: 'moving' }) !== updateWhenLine({ ok: false, why: 'trouble' }));
  ok('how long, how far behind, how big', lasted(1) === '1 second' && lasted(5.52) === '5.5 seconds' && lasted(61) === '61 seconds' && lasted(118) === '2 minutes' && lasted(60 * 118) === '2 hours' && behindBy(240) === 'less than a second' && behindBy(2400) === '2.4 seconds'
    && weighs(65_011_712) === '62.0 MB' && weighs(3 * 1024 ** 3) === '3.0 GB', [lasted(1), lasted(5.52), lasted(61), lasted(118), lasted(7080), behindBy(240), behindBy(2400), weighs(65_011_712), weighs(3 * 1024 ** 3)].join(' | '));
  const m = (o) => ({ id: 1, kind: 'over', from_city: 'sydney', to_city: 'melbourne', turn: 2, by: 'Tess', why: 'A rehearsal', status: 'going', asked_at: '2027-02-04T01:00:00Z', began_at: '2027-02-04T01:01:00Z', held_at: null, open_at: null, ended_at: null, lost_from: null, lost_to: null, words: null, ...o });
  const steps = [m({ status: 'asked', began_at: null }), m({}), m({ held_at: '2027-02-04T01:02:00Z' }), m({ held_at: '2027-02-04T01:02:00Z', open_at: '2027-02-04T01:02:06Z' })].map(moveNow);
  ok('a move: each step has its own words', new Set(steps).size === 4 && steps.every((s) => /^[A-Z].*\.$/.test(s)), steps.join('\n'));
  ok('a move: what it cost', moveLines(m({ status: 'done', held_at: '2027-02-04T01:02:00Z', open_at: '2027-02-04T01:02:06Z' })).join(' ').includes('Nothing could be sent for 6.0 seconds') && moveLines(m({ status: 'done', kind: 'lost', lost_from: '2027-01-08T03:00:00Z', lost_to: '2027-01-08T03:04:00Z' })).join(' ').includes('was lost')
    && moveName(m({ status: 'stopped' })) !== moveName(m({ status: 'done' })) && moveName(m({ kind: 'lost' })) !== moveName(m({})), moveLines(m({ status: 'done', held_at: '2027-02-04T01:02:00Z', open_at: '2027-02-04T01:02:06Z' })).join(' '));
  ok('a move: and says it once', moveLines(m({ status: 'done', held_at: '2027-02-04T01:02:00Z', open_at: '2027-02-04T01:02:06Z', words: "Everyone's in Melbourne, and nothing was lost. Nothing could be sent for 6 seconds; looking around carried on." })).join(' ').split('Nothing could be sent').length === 2
    && / Nothing could be sent for \{gap\} seconds; looking around carried on\./.test(cs('Cities/Mover')) && CITY_PAGE.quiet('6 seconds').startsWith('Nothing could be sent for'));
  ok('backups: which are set up', backupsSet({ two: false, standby: false, copies: false, sealed: false, restores: true, ready: true, cities: ['sydney'] }).join() === 'restored'
    && backupsSet({ two: true, standby: true, copies: true, sealed: true, restores: true, ready: true, cities: ['sydney', 'melbourne'] }).join() === Object.keys(BACKUP_KINDS).join() && backupsSet({ two: true, standby: true, copies: true, sealed: true, restores: false, ready: true, cities: [] }).join() === 'copied,sealed');
  ok('backups: what one was', backupFacts({ id: 1, kind: 'restored', started_at: 'x', ended_at: '2027-02-05T01:00:00Z', ok: true, name: 'a', taken_at: '2027-02-04T16:06:00Z', tables: 214, row_count: 5_200_000, bytes: null, seconds: 1260, words: 'x' }).length > 0);
  // for people: none of the trade's own names for things
  const words = [JSON.stringify(CITY_PAGE), ...Object.values(CITY_PAGE).filter((v) => typeof v === 'function').map((f) => String(f('Melbourne', 'Sydney', 3))), ...steps, ...lines, JSON.stringify(BACKUP_KINDS), JSON.stringify(BACKUP_HEALTH)].join('\n');
  ok("words: they're for people", !/failover|switchover|standby|replica|cluster|region\b|promot|\bRTO\b|\bRPO\b|encrypt|datacen/i.test(words), /.{0,40}(failover|switchover|standby|replica|cluster|region\b|promot|\bRTO\b|\bRPO\b|encrypt|datacen).{0,40}/i.exec(words)?.[0]);
  ok('the page: tech look, owners press, and everybody in tech finds it', STAFF_PAGES['backup-city'].join() === 'tech' && ['city-move', 'city-cancel'].every((a) => !staffCanDo(['tech'], a, { to: 'melbourne' }) && staffCanDo(['owner'], a, { to: 'melbourne' })) && STAFF_NAV.some(([p]) => p === '/admin/backup-city') && HEALTH_PAGE.areas.includes('Backups'));
}

// ---- Site health
{
  const NOW = Date.parse('2027-02-04T04:00:00Z'), H = 3600_000, ago = (h) => new Date(NOW - h * H).toISOString();
  const checks = (marks, set = { two: true, copies: true, sealed: true, restores: true }) => Object.fromEntries(evaluate({ now: ago(0), marks }, { host: 'cloud', production: true, testMode: false, siteUrl: 'https://x.example', stripe: 'live', stripeWebhook: true, email: true, sms: true, smsVerify: true, cronSecret: true, linkSecret: true, ...(set ? { cities: set } : {}) },
    null, { day: '2027-02-04', hour: 14, minute: 0 }, { now: NOW }).filter((c) => c.area === 'Backups').map((c) => [c.key, c]));
  const good = (h) => ({ good: { ok: true, ended_at: ago(h) }, last: { ok: true, ended_at: ago(h) } }), bad = (h, was) => ({ ...(was ? { good: { ok: true, ended_at: ago(was) } } : {}), last: { ok: false, ended_at: ago(h), words: 'It has 3 bids, and there are 900 now. Tell a@b.example' } });
  const well = { copied: good(12), sealed: good(11), restored: good(20 * 24), opened: good(19 * 24) };
  const marks = (o = {}, look = {}, looked = 5) => ({ city: { at: ago(0), value: { city: { city: 'sydney', turn: 1 }, backups: well, ...o } }, ...(look ? { city_check: { at: ago(looked), value: { city: 'sydney', other: 'melbourne', problems: [], behind: 240, ...look } } } : {}) });
  let c = checks(marks());
  ok('health: all well', Object.keys(c).join() === 'backups.city,backups.copied,backups.sealed,backups.restored,backups.opened' && Object.values(c).every((x) => x.status === 'ok') && c['backups.city'].title.startsWith("Melbourne's ready to take over"), JSON.stringify(c));
  ok('health: nothing is said of what is not set up', Object.keys(checks(marks(), null)).length === 0 && Object.keys(checks(marks(), { two: false, copies: false, sealed: false, restores: true })).join() === 'backups.restored' && !checks(marks(), { two: true, copies: true, sealed: true, restores: false })['backups.opened']);
  ok('health: never looked at, or not for a day', checks(marks({}, null))['backups.city'].status === 'warn' && checks(marks({}, {}, 31))['backups.city'].title.includes('31 hours') && checks(marks({}, {}, 29))['backups.city'].status === 'ok');
  ok("health: what's wrong with it is said", checks(marks({}, { problems: ["The API in Melbourne wasn't ready"] }))['backups.city'].detail === "The API in Melbourne wasn't ready.");
  const move = (o) => marks({ move: { kind: 'over', status: 'going', to_city: 'melbourne', asked_at: ago(0.5), ...o } });
  ok('health: one that never ends pages whoever is on call, and one that was put back is said for a day', checks(move({}))['backups.city'].status === 'ok' && checks(move({ asked_at: ago(1.2) }))['backups.city'].status === 'fail'
    && checks(move({ status: 'stopped', began_at: ago(3), ended_at: ago(2.9) }))['backups.city'].status === 'warn' && checks(move({ status: 'stopped', began_at: ago(30), ended_at: ago(29) }))['backups.city'].status === 'ok');
  c = checks(marks({ backups: { ...well, copied: bad(12, 36), restored: bad(3, 30 * 24) } }));
  ok("health: a night's that went wrong is a warning, and one that couldn't be put back is an alarm, with why and nobody's address", c['backups.copied'].status === 'warn' && c['backups.restored'].status === 'fail' && c['backups.restored'].detail.includes('900 now') && !c['backups.restored'].detail.includes('@b'), JSON.stringify(c['backups.restored']));
  c = checks(marks({ backups: { copied: good(31), sealed: bad(5, 95), restored: good(41 * 24) } }));
  ok('health: late, too late, and never', c['backups.copied'].status === 'warn' && c['backups.sealed'].status === 'fail' && c['backups.restored'].status === 'warn' && c['backups.opened'].status === 'warn' && c['backups.opened'].title === BACKUP_HEALTH.opened.never, Object.values(c).map((x) => `${x.key} ${x.status}`).join());
}

// ---- the API, Terraform and the database say the same of it
{
  const tf = Object.fromEntries(['cities', 'run', 'live', 'database', 'update', 'jobs', 'fastly', 'secrets', 'variables', 'outputs', 'network', 'storage', 'registry'].map((f) => [f, read(`infra/${f}.tf`)]));
  const all = Object.values(tf).join('\n'), props = (f, prefix) => [...cs(f).matchAll(/public [\w?<>]+ (\w+) \{ get; set; \}/g)].map((m) => `${prefix}__${m[1]}`);
  const known = [...props('Cities/CityOptions', 'City'), ...props('Backups/BackupJob', 'Backup'), 'City__Databases'];
  const told = [...new Set([...all.matchAll(/\b((?:City|Backup)__[A-Za-z]+)/g)].map((m) => m[1]))];
  ok('settings: every one Terraform gives is one the API has', told.length >= 16 && told.every((n) => known.includes(n)), told.filter((n) => !known.includes(n)).join());
  ok('off until somebody says otherwise', /variable "backup_city" \{[\s\S]*?default\s+= "off"/.test(tf.variables) && /contains\(\["off", "copies", "standby"\], var\.backup_city\)/.test(tf.variables));
  ok("the clocks: each city's are called what the job calls them", ['clock', 'chores', 'sender'].every((n) => cs('Cities/CityParts').includes(`"${n}"`) && new RegExp(`\\b${n} = "/api/cron/`).test(tf.jobs)) && tf.jobs.includes('"${name}${c.tail}" =>') && cs('Cities/CityParts').includes('city == "sydney" ? job : $"{job}-{city}"') && tf.cities.includes('tail = "-melbourne"'), tf.jobs.match(/name\s+= .*/g)?.join('; '));
  ok("the clocks: an apply never starts one that's stopped, or stops one that's going", /resource "google_cloud_scheduler_job" "clock" \{\n  for_each         = local\.clocks\n[\s\S]*?ignore_changes = \[paused\]/.test(tf.jobs));
  // the edge: one word says where everyone's sent, and only Terraform's first apply writes it
  ok('the edge: sent by the word the job changes', cs('Cities/EdgeDoor').includes('Item = "in_charge"') && tf.fastly.includes(String.raw`table.lookup(cities, \"in_charge\", \"sydney\") == \"melbourne\"`) && /manage_items\s+= false/.test(tf.cities));
  const store = cs('Cities/CityStore');
  ok("the bucket: GitHub reads what the job writes", ['in-charge.json', 'move.json', 'look.json'].every((f) => store.includes(`"${f}"`) && read('scripts/cities.mjs').includes(f)));
  ok('the secrets: the ones a new database is said in are there', cs('Cities/CityOptions').match(/Secrets \{ get; set; \} = "(.*?)"/)[1].split(/[=+,]/).filter((x) => x.startsWith('database-')).every((s) => new RegExp(`"?${s}"?\\s+=`).test(all)));
  ok('the job: started again as often as it thinks it will be', cs('Cities/CityJob').includes(`Retries = ${/resource "google_cloud_run_v2_job" "city"[\s\S]*?max_retries\s+= (\d+)/.exec(tf.cities)?.[1]};`));
  ok('the job: its commands are the ones GitHub and the clock ask for', cs('Cities/CityJob').includes(`Commands = [${COMMANDS.map((c) => `"${c}"`).join(', ')}]`) && ['check', 'over'].every((c) => fnText(sql, 'city_due').includes(`'${c}'`) || fnText(sql, 'city_due').includes(`"command": "${c}"`)));
  // what looks at us from inside is never counted as somebody using it, or waited for
  ok('our own looking is known by its name', cs('Services/VersionNumbers').includes('agent.StartsWith(Cities.CityServers.Agent, StringComparison.Ordinal)') && /Agent = "Tyrebiter-\w+"/.test(cs('Cities/CityParts')) && read('web/src/server.ts').includes('/^Tyrebiter(-|HealthCheck)/.test('));
  // a page that's left open never waits longer than it would for anything else
  const o = cs('Cities/CityOptions'), n = (k) => Number(new RegExp(`public int ${k} \\{ get; set; \\} = ([\\d_]+);`).exec(o)[1].replaceAll('_', ''));
  ok("a city that's cut off stops well before the other one starts", n('Lease') * 1000 >= n('SureMs') + 55_000 && n('LongMs') >= 2 * n('SureMs') - 1 && n('ReadMs') * 3 <= n('SureMs'), [n('Lease'), n('SureMs'), n('LongMs'), n('ReadMs')].join());
  ok('nobody can be moved by a machine deciding to', !/"lost"/.test(cs('Cities/CityServices')) && !fnText(sql, 'city_due').includes("'lost'") && /kind = 'over'/.test(fnText(sql, 'city_due')));
}

// ---- what members are told of the backups, and what whoever sets it up is told to do, is what's so
{
  const privacy = Object.fromEntries(MARKET_PRIVACY)['Backups'], readme = read('infra/README.md'), database = read('infra/database.tf');
  const longest = Number(/and a rule that deletes them after (\d+)\./.exec(readme)?.[1]), google = [Number(/quantity_based_retention \{\s+count = (\d+)/.exec(database)?.[1]), Number(/recovery_window_days = (\d+)/.exec(database)?.[1]), Number(/public int Keep \{ get; set; \} = (\d+);/.exec(cs('Backups/BackupJob'))?.[1])];
  ok('Privacy: how long a backup can be kept is the longest any of them is', longest === 60 && google.every((n) => n > 0 && n <= longest) && privacy.includes(`each for up to ${longest} days`), `${longest} ${google}`);
  ok("Privacy: and that what's been deleted is in them until then, and may be back if one's ever used", /something you've deleted, or your account once you've closed it, is in them until then/.test(privacy) && /may be there again/.test(privacy) && /kept in Australia/.test(privacy) && /locked before they leave us/.test(privacy));
  ok('the guide: the lock is as long as the job looks for', new RegExp(`set to keep each thing for at least ${/public int Locked \{ get; set; \} = (\d+);/.exec(cs('Backups/BackupJob'))[1]} days`).test(readme) && /\*\*Somewhere to keep them\*\*, in Australia/.test(readme));
  // everything the daily look can find wrong is in the guide's list of what to do about each (Site health sends them there), and nothing in the list
  // is something it no longer says
  const list = /\*\*When the daily look finds something\*\*([\s\S]*?)\n    - \*\*Google itself gone/.exec(readme)[1].replace(/\s+/g, ' '), care = cs('Cities/CityCare');
  const finds = [...care.matchAll(/problems\.Add\((?:\$?"((?:[^"\\]|\\.)*)")?/g)].map((m) => m[1] ?? '').filter((w) => !w.startsWith('{what}'));
  const found = [
    [/database doesn't say it's in charge/, "its database doesn't say it's in charge"], [/^There's no backup of the database kept/, "there's no backup of the database kept there"], [/^The newest backup kept/, 'the newest backup kept there is more than 30 hours old'],
    [/^There's no copy of the database/, "there's no copy of the database"], [/isn't a copy/, "the database there isn't a copy"], [/seconds behind/, 'its copy is more than 60 seconds behind'], [/^(\{char\.ToUpperInvariant\(why\[0\]\)\}\{why\[1\.\.\]\})?$/, "there wasn't ready"],
    [/don't say which city/, "its servers don't say which city they're in"], [/servers think they're in \\"/, "think they're in"], [/in charge as well/, 'in charge as well'], [/list and token aren't set/, "the edge's list and token aren't set"],
    [/^The edge's list sends people to/, "the edge's list sends people to"], [/'s clock is/, 'its clock is stopped'], [/^A move to /, 'stopped half way'],
  ];
  const tries = [...care.matchAll(/TryAsync\(\$?"[^"]*?(couldn't be (?:looked at|looked for|asked|[a-z ]+?))(?: where [^"]*)?", async/g)].map((m) => m[1]);
  const lost = finds.filter((w) => !found.some(([rx]) => rx.test(w)));
  ok('the guide: what to do about everything the daily look can find', finds.length >= 14 && !lost.length && found.every(([rx, said]) => finds.some((w) => rx.test(w)) && list.includes(said)), JSON.stringify([finds.length, lost, found.filter(([rx, said]) => !finds.some((w) => rx.test(w)) || !list.includes(said)).map(([, said]) => said)]));
  ok('the guide: and about everything it can fail to do', tries.length === 9 && tries.every((t) => list.includes(`*${t}*`)), JSON.stringify(tries));
  ok('the guide: and by the limits it really goes by', /public int CatchUp \{ get; set; \} = 60;/.test(cs('Cities/CityOptions')) && /public int Old \{ get; set; \} = 30;/.test(cs('Cities/CityOptions')) && /"backup_cpus"/.test(read('infra/variables.tf')) && /in_charge/.test(read('infra/fastly.tf')));
  // what everything that goes wrong sends somebody to read is there, by the name it's called
  for (const [where, text] of [['the job', cs('Cities/Mover')], ['what the look says', cs('Cities/CityCare')], ['the backups', cs('Backups/BackupJob')], ['the button', read('scripts/cities.mjs')]])
    for (const m of text.matchAll(/infra\/README\.md, \\?"([^"\\]+)\\?"/g)) ok(`the guide has "${m[1]}", which ${where} says to read`, new RegExp(`(^#+ |^\\d+\\. \\*\\*|\\*\\*)${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').test(readme), m[0]);
}

// ---- GitHub: the button, what it's allowed, and what a new version does while everyone's elsewhere
{
  const y = read('.github/workflows/cities.yml'), re = read('.github/workflows/rehearse-cities.yml');
  const options = [...y.matchAll(/^          - "(\w+): /gm)].map((m) => m[1]);
  ok('the button: what it can be asked for', options.join() === COMMANDS.join() && y.includes('default: "check: ') && y.includes('node scripts/cities.mjs "${DO%%:*}"'), options.join());
  const vars = [...new Set([...y.matchAll(/vars\.(\w+)/g)].map((m) => m[1]))], outs = read('infra/outputs.tf');
  ok('the button: what it needs is what Terraform gives', vars.length >= 5 && vars.every((v) => new RegExp(`^    ${v} +=`, 'm').test(outs)), vars.filter((v) => !new RegExp(`^    ${v} +=`, 'm').test(outs)).join());
  ok('the button: nothing typed is ever part of a command', !/run:.*\$\{\{/.test(y) && /permissions:\n  contents: read\n  id-token: write\n/.test(y));
  const alone = /^concurrency:\n  group: cities-\$\{\{ \((.+?)\) && github\.run_id \|\| 'look' \}\}\n  cancel-in-progress: false$/m.exec(y)?.[1] ?? '';
  ok("the button: a move never waits for a look, or another move, that GitHub's still watching", ['over', 'lost'].every((x) => alone.includes(`startsWith(inputs.do, '${x}')`) && options.includes(x)) && !/check|again/.test(alone), alone);
  const page = read('src/lib/cityWords.ts');
  ok('the button: what our own page says to press is there', ['over', 'lost'].every((x) => page.includes(`Run workflow → ${x}`) && options.includes(x)) && page.includes('with "anyway" ticked') && /^      anyway:$/m.test(y));
  ok('the button: only from main', read('infra/cities.tf').includes('.github/workflows/cities.yml@refs/heads/main'));
  const runs = re.split('jobs:')[0].split('pull_request:').map((x) => [...x.matchAll(/^      - ([^"\s]+)$/gm)].map((m) => m[1])), twice = runs;
  ok('rehearsed: when anything it would tell on changes, on a pull request as on main', twice[0].join() === twice[1].join() && twice[0].length > 6 && runs[0].every((p) => fs.existsSync(new URL(`../../${p.replace(/\/\*\*$/, '')}`, import.meta.url))), runs.join());
  const name = /^name: (.*)$/m.exec(re)[1];
  ok('rehearsed: and a new version waits for it', ALSO.includes(name) && re.includes(`\n    name: ${name}\n`) && /workflows: \[.*\]/.exec(read('.github/workflows/ship.yml'))[0].includes(`"${name}"`));
  const rehearsals = [...read('tests/cities/rehearse.mjs').split('const REHEARSALS = {')[1].split('\nasync function rehearse')[0].matchAll(/^  (\w+): \{$/gm)].map((m) => m[1]);
  ok('rehearsed: every one there is', rehearsals.length >= 9 && /rehearse\.mjs "\$\{which\[@\]\}"/.test(re) && /wanted\.length \? wanted : Object\.keys\(REHEARSALS\)/.test(read('tests/cities/rehearse.mjs')), rehearsals.join());

  const env = { TOKEN: 't', PROJECT: 'p', CITIES: 'sydney=s1,melbourne=m2', BUCKET: 'b', POLL_MS: '1', WHY: 'It has gone', BY: 'rory' };
  ok('where each city is', JSON.stringify(regionsOf(' sydney = s1 , melbourne=m2,x')) === '{"sydney":"s1","melbourne":"m2"}');
  ok('asked: why, who and where are only ever values', askOf('lost', { ...env, WHY: ' $(rm) ', ANYWAY: 'true' }, 'melbourne').join('|') === 'city|lost|--City:To=melbourne|--City:Why=$(rm)|--City:By=rory|--City:Anyway=true' && askOf('check', env, 'melbourne').join() === 'city,check' && askOf('over', { ...env, ANYWAY: 'false' }, 'sydney').length === 5);

  const now = () => new Date().toISOString();
  const go = async (args, more, world = {}) => {
    const said = [], calls = [], kept = { 'in-charge.json': { city: 'sydney', turn: 1 }, ...world.kept };
    let asked = 0;
    const answer = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
    const code = await cities({ ...env, ...more }, args, { say: (l) => said.push(l), sleep: async () => {}, fetch: async (a, h = {}) => {
      calls.push([a, h]);
      const own = world.first?.(a, h, calls.length);
      if (own) return typeof own === 'function' ? own(answer) : answer(own[0], own[1]);
      const f = /\/o\/([\w.-]+)\?alt=media$/.exec(a)?.[1];
      if (f) return kept[f] ? answer(200, kept[f]) : answer(404, {});
      if (a.endsWith(':run')) { Object.assign(kept, world.after?.()); return answer(200, { metadata: { name: 'projects/p/locations/m2/jobs/city/executions/e1', logUri: 'https://log' } }); }
      if (a.endsWith('/executions/e1')) return answer(200, ++asked < (world.long ?? 2) ? {} : { completionTime: 'x', ...(world.failed ? { failedCount: 1 } : { succeededCount: 1 }) });
      return answer(500, {});
    } });
    return { code, said: said.join('\n'), calls };
  };
  const moved = (o) => () => ({ 'move.json': { kind: 'over', step: 'done', status: 'done', to: 'melbourne', began: now(), words: "Everyone's in Melbourne, and nothing was lost.", ...o } });
  const looked = (o) => () => ({ 'look.json': { city: 'sydney', other: 'melbourne', at: now(), problems: [], behind: 240, ...o } });
  let r = await go(['over'], {}, { after: moved() });
  const run = r.calls.find(([a]) => a.endsWith(':run'));
  ok('over: the job in the other city, asked once, and how it went', r.code === 0 && r.said.includes('nothing was lost') && run[0].includes('/locations/m2/jobs/city:run') && r.calls.filter(([a]) => a.endsWith(':run')).length === 1
    && JSON.parse(run[1].body).overrides.containerOverrides[0].args.join('|') === 'city|over|--City:To=melbourne|--City:Why=It has gone|--City:By=rory', r.said);
  r = await go(['over'], {}, { after: moved({ status: 'stopped', words: "Nothing's changed: everyone's still in Sydney." }) });
  ok('over: put back is said as it is', r.code === 1 && r.said.includes("still in Sydney"));
  r = await go(['lost'], {}, { kept: { 'in-charge.json': { city: 'melbourne', turn: 4 } }, after: moved({ kind: 'lost', to: 'sydney', words: "Everyone's in Sydney." }) });
  ok("lost: whichever they're in, it's the other one that's asked", r.code === 0 && r.calls.find(([a]) => a.endsWith(':run'))[0].includes('/locations/s1/') && r.said.startsWith("Melbourne's in charge (turn 4)."), r.said);
  r = await go(['lost'], { WHY: ' no ' });
  ok('never without why, and nothing is asked of anybody', r.code === 1 && r.calls.length === 0 && /Say why/.test(r.said));
  r = await go(['over'], {}, { kept: { 'in-charge.json': null } });
  ok('nor before the other city has ever been looked at', r.code === 1 && !r.calls.some(([a]) => a.endsWith(':run')) && /check/.test(r.said));
  r = await go(['check'], { WHY: '' }, { kept: { 'in-charge.json': null }, after: looked() });
  ok('check: the first look needs nothing said before it', r.code === 0 && r.said.includes("Melbourne's ready to take over, 0.2 seconds behind."), r.said);
  r = await go(['check'], {}, { after: looked({ problems: ["The API in Melbourne wasn't ready"] }) });
  ok("check: what's wrong is said, and GitHub shows it went wrong", r.code === 1 && r.said.includes("  The API in Melbourne wasn't ready.") && r.said.includes("Melbourne isn't ready."));
  r = await go(['again'], {}, { after: looked({ at: '2020-01-01T00:00:00Z' }) });
  ok('a look from before is never taken for this one', r.code === 1 && /didn't say what it found/.test(r.said));
  r = await go(['over'], {}, { failed: true, after: moved({ status: 'going' }) });
  ok('one that stops half way: how to carry on', r.code === 1 && /carries on from where it was/.test(r.said));
  r = await go(['over'], {}, { after: moved({ kind: 'lost', status: 'going', began: new Date(Date.now() + 5_000).toISOString() }) });
  ok("one that's been taken over from, because the city went meanwhile: which to watch", r.code === 1 && /"lost" was asked for since, and has taken over from this one/.test(r.said), r.said);
  r = await go(['dance'], {});
  ok('nothing it does not know', r.code === 1 && r.calls.length === 0);
  r = await go(['check'], { TOKEN: '' });
  ok("not signed in: it says what's missing", r.code === 1 && /terraform output cities/.test(r.said) && r.calls.length === 0);
  // its pass runs out while a copy's being made
  let tokens = 0;
  r = await go(['check'], { PROVIDER: 'projects/1/x', ACCOUNT: 'a@p.iam', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://gh/id?v=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'g' }, { after: looked(), first: (a, h, n) => {
    if (a.startsWith('https://gh/id')) return [200, { value: 'who' }];
    if (a.startsWith('https://sts.googleapis.com/')) return [200, { access_token: 'pass' }];
    if (a.includes(':generateAccessToken')) { tokens++; return [200, { accessToken: 'again' }]; }
    return a.endsWith('/executions/e1') && h.headers.Authorization === 'Bearer t' && n > 3 ? [401, {}] : null;
  } });
  ok('its pass runs out: it signs in again and goes on watching', r.code === 0 && tokens === 1 && r.calls.at(-1)[1].headers.Authorization === 'Bearer again', `${tokens} ${r.said}`);
  ok('and without a way to, it says so rather than going round for ever', await signInAgain({}, async () => { throw new Error('asked'); }) === null);

  // a new version goes to whichever city's in charge
  const where = async (marker, more = {}) => {
    const out = [], said = [];
    const code = await ship({ TOKEN: 't', PROJECT: 'p', REGION: 's1', REGISTRY: 's1-docker.pkg.dev/p/tyrebiter', CITIES: 'sydney=s1,melbourne=m2', BUCKET: 'b', ...more }, ['city'], { say: (l) => said.push(l), output: (l) => out.push(l), sleep: async () => {},
      fetch: async () => ({ ok: !!marker, status: marker ? 200 : 404, json: async () => marker, text: async () => '' }) });
    return { code, out: out.join('|'), said: said.join() };
  };
  let w = await where({ city: 'melbourne', turn: 2 });
  ok('a new version: put up where people are, its images kept in both', w.code === 0 && w.out.includes('region=m2') && w.out.includes('registry=m2-docker.pkg.dev/p/tyrebiter') && w.out.includes('s1-docker.pkg.dev/p/tyrebiter'), w.out);
  w = await where({ city: 'sydney', turn: 1 }, { CITIES: '', BUCKET: '' });
  ok('a new version: with one city it is as it always was', w.code === 0 && w.out.includes('registry=s1-docker.pkg.dev/p/tyrebiter') && !w.out.includes('m2'), w.out);
}

console.log(`backupcity: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
