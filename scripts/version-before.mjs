// node scripts/version-before.mjs find | test <folder> [half] | shapes <folder>
//
// While a new version goes up, the one before is still answering people, on the database as the new one has already changed it; and pages
// left open and apps not yet updated go on asking what they always did. So before any version goes up, the one before is tried on the new
// one's database, and everything it says is held to what it said (CLAUDE.md, "Safe updates"). CI runs it on every pull request and push
// (.github/workflows/rebuild.yml, "The version before, on the new database").
//
//   find            which version that is: the one everyone's on (SITE, once there is one), else the commit this one's made from (BASE). Its
//                   number, and whether the database has changed since, to GITHUB_OUTPUT as `sha` and `changed`
//   test <folder>   its API's own tests (a half of them: scripts/api-tests.mjs), in a copy of it that's been given the new migrations. One that
//                   fails is tried once more by itself
//   shapes <folder> what the API's answers said then that they don't say now (tests/fixtures/api)
//
// Something that's meant to change goes in tests/updates/on-purpose.txt, with why.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HALVES } from './api-tests.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** What's changed on purpose: a line each, "<test's name or answer's part>  <why>". One without a why doesn't count. */
export function onPurpose(text) {
  return new Map(text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => /^(\S+)\s+(.{5,})$/.exec(l)?.slice(1)).filter(Boolean));
}

/** What one answer says that the other doesn't, by its name ("lots[].price"): the updater's own look at it does the same (Updates/Tries.cs). */
export function gone(was, now, at = '', deep = 0, listed = false) {
  if (was === null || was === undefined || now === null || now === undefined || deep > 8) return [];
  const kind = (x) => (Array.isArray(x) ? 'a list' : typeof x === 'object' ? 'it was' : typeof x === 'number' ? 'a number' : typeof x === 'string' ? 'words' : 'yes or no');
  if (kind(was) !== kind(now)) return [`${at || 'it'} as ${kind(was)}`];
  if (Array.isArray(was)) return was.length && now.length ? gone(together(was), together(now), `${at}[]`, deep + 1, true) : [];
  if (typeof was !== 'object') return [];
  // (how many of each there are, cars 12, boats 3, is data: one that's gone isn't something taken away)
  const counted = !listed && Object.values(was).length > 0 && Object.values(was).every((v) => typeof v === 'number');
  const out = [];
  for (const [name, value] of Object.entries(was)) {
    if (!/^[a-z][A-Za-z_]*$/.test(name)) continue;
    const here = at ? `${at}.${name}` : name;
    if (!(name in now)) { if (!counted) out.push(here); } else out.push(...gone(value, now[name], here, deep + 1));
  }
  return out;
}

/** Everything any of the first of them says. */
function together(all) {
  const first = all.find((x) => x !== null && x !== undefined);
  if (typeof first !== 'object' || Array.isArray(first)) return first;
  const one = {};
  for (const x of all.slice(0, 12)) for (const [k, v] of Object.entries(x ?? {})) if (v !== null && (one[k] ?? null) === null) one[k] = v;
  return one;
}

/** The tests that failed, by name, from what `dotnet test` wrote down (.trx). */
export const failedIn = (trx) => [...trx.matchAll(/<UnitTestResult\b[^>]*>/g)].map((m) => m[0]).filter((t) => /outcome="Failed"/.test(t)).map((t) => /testName="([^"(]+)/.exec(t)?.[1]).filter(Boolean);

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
const say = (s) => console.log(s);

async function find() {
  let sha = null;
  if (process.env.SITE) {
    const html = await fetch(`${process.env.SITE}/`, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.text() : ''), () => '');
    const release = /data-release="([0-9a-f]{7})"/.exec(html)?.[1];
    if (release) { try { sha = git('rev-parse', '--verify', `${release}^{commit}`); say(`Everyone's on ${release} now.`); } catch { say(`Everyone's on ${release}, which isn't in this history.`); } }
  }
  sha ??= git('merge-base', process.env.BASE || 'HEAD^', 'HEAD');
  const here = git('ls-files', 'supabase/migrations').split('\n'), then = new Set(git('ls-tree', '-r', '--name-only', sha, 'supabase/migrations').split('\n'));
  const added = here.filter((f) => f.endsWith('.sql') && !then.has(f));
  say(`The version before is ${sha.slice(0, 7)}. ${added.length ? `New since: ${added.map((f) => path.basename(f, '.sql')).join(', ')}.` : "The database hasn't changed since."}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\nchanged=${added.length > 0}\n`);
  return 0;
}

const allowed = () => onPurpose(fs.readFileSync(`${ROOT}/tests/updates/on-purpose.txt`, 'utf8'));

function test(folder, half) {
  fs.cpSync(`${ROOT}/supabase/migrations`, path.join(folder, 'supabase/migrations'), { recursive: true });
  const results = path.join(folder, 'api/before');
  if (half && !HALVES[half]) return say(`Which half? ${Object.keys(HALVES).join(' or ')}.`), 2;
  const run = (filter, built = false) => {
    fs.rmSync(results, { recursive: true, force: true });
    const r = spawnSync('dotnet', ['test', '--logger', 'trx', '--results-directory', results, '--blame-hang', '--blame-hang-timeout', '5m', '--blame-hang-dump-type', 'none', ...(built ? ['--no-build'] : []), ...(filter ? ['--filter', filter] : [])], { cwd: path.join(folder, 'api'), stdio: 'inherit' });
    const trx = fs.existsSync(results) ? fs.readdirSync(results).filter((f) => f.endsWith('.trx')) : [];
    // (one that couldn't be built, or fell over, has nothing to say about its tests)
    if (!trx.length) return null;
    const failed = [...new Set(trx.flatMap((f) => failedIn(fs.readFileSync(path.join(results, f), 'utf8'))))];
    return r.status !== 0 && !failed.length ? null : failed;
  };
  const first = run(HALVES[half]);
  if (first === null) return say("The version before couldn't be tried at all: the log above says why."), 1;
  const known = allowed();
  const why = (n) => [...known].find(([k]) => n.endsWith(k))?.[1];
  for (const n of first.filter(why)) say(`Changed on purpose: ${n}: ${why(n)}`);
  let left = first.filter((n) => !why(n));
  if (left.length) { say(`${left.length} failed: tried once more by themselves.`); left = run(left.map((n) => `FullyQualifiedName=${n}`).join('|'), true) ?? left; }
  if (left.length) return say(`On the new database, the version before gets these wrong, and people would still be on it:\n  ${left.join('\n  ')}\nChange the database by adding first, and take away in a later version (CLAUDE.md, "Safe updates"); or say why it's meant to in tests/updates/on-purpose.txt.`), 1;
  say('The version before works with the new database.');
  return 0;
}

function shapes(folder) {
  const at = 'tests/fixtures/api', known = allowed(), wrong = [];
  for (const f of fs.readdirSync(path.join(folder, at)).filter((x) => x.endsWith('.json'))) {
    const now = path.join(ROOT, at, f);
    // (an answer that isn't kept any more is a test that's gone, not an answer that is)
    if (!fs.existsSync(now)) continue;
    const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    for (const g of gone(read(path.join(folder, at, f)), read(now))) if (!known.has(`${f}:${g.replaceAll(' ', '_')}`)) wrong.push(`${f}:${g.replaceAll(' ', '_')}`);
  }
  if (wrong.length) return say(`These answers used to say something they don't now, and pages left open and apps not yet updated go by it:\n  ${wrong.join('\n  ')}\nKeep saying it (the old way beside the new) until nobody's on a version that asks; or say why not in tests/updates/on-purpose.txt.`), 1;
  say('Everything the API used to say, it still does.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [what, folder, half] = process.argv.slice(2);
  process.exitCode = what === 'find' ? await find() : what === 'test' && folder ? test(path.resolve(folder), half) : what === 'shapes' && folder ? shapes(path.resolve(folder)) : (say('What? find, test <folder> or shapes <folder>.'), 2);
}
