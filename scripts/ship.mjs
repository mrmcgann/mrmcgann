// node --experimental-strip-types --no-warnings scripts/ship.mjs ready | city | files <folder> | update | undo | settings
//
// Hands a new version over to the updater, which sends a few people to it first and puts it back if it's any worse (CLAUDE.md, "Safe
// updates"). GitHub runs it (.github/workflows/ship.yml), signed in to Google Cloud as an account that can put images and the
// website's files up and start the updater, and nothing else.
//
//   ready       whether everything that has to pass on this commit has, and it's on main: "go=true" and "release=<commit>" to
//               GITHUB_OUTPUT when it's time
//   city        where it's to go: the region of the city that's in charge and the registry there, and the other city's (CLAUDE.md, "The backup city")
//   files <dir> the website's files, by their names, put where every version's are kept for good (infra/update.tf)
//   update      this version, handed over: API_IMAGE and WEB_IMAGE by what's in them (…@sha256:…), what's in it, who sent it
//   settings    the version that's up, with the settings Terraform's given it since
//   undo        the version before, back now, whatever else is wrong (WHY)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SITE_FILE, SITE_FILE_KEPT, siteFileType } from '../src/lib/siteFiles.ts';
import { inCharge, regionsOf } from './cities.mjs';

/** What has to have passed on a commit before anyone's sent to it: every check there is but the iPhone app's, which waits for a Mac. */
export const CHECKS = [
  'test', 'secrets', "What we're built from", 'Code scanning, javascript-typescript', 'Code scanning, csharp', 'Code scanning, actions',
  'Shared lists and drawings are up to date', 'API (C#/.NET), A to K', 'API (C#/.NET), L to Z',
  "The API's image", 'The version before, on the new database, A to K', 'The version before, on the new database, L to Z', 'Website (Angular)',
  'Android app (Kotlin)', "iPhone app's shared code (Swift, on Linux)", 'Infrastructure (Terraform)',
];

/** What's only run when it has something to say (the rehearsals, rehearse*.yml, and the robot that goes round the website, access.yml): waited for on the commits it's run on. */
export const ALSO = [
  'Updates, rehearsed', 'Cities, rehearsed', 'Quiet faults, rehearsed', 'Attacks, rehearsed',
  'Everybody can use it, 1 of 3', 'Everybody can use it, 2 of 3', 'Everybody can use it, 3 of 3', 'Everybody can use it, with a keyboard alone',
];

/** Whether it's time, from the checks GitHub's run on the commit: go, wait (some are still going, and it's asked again as they finish) or no. */
export function readyOf(runs) {
  // (one that's been run again counts by its latest)
  const last = new Map();
  for (const r of runs) if (!last.has(r.name) || last.get(r.name).id < r.id) last.set(r.name, r);
  const wanted = [...CHECKS, ...ALSO.filter((n) => last.has(n))];
  const failed = wanted.filter((n) => last.get(n)?.status === 'completed' && !['success', 'neutral'].includes(last.get(n).conclusion));
  if (failed.length) return { go: false, why: `It isn't going up: ${failed.join(', ')} didn't pass.` };
  const waiting = wanted.filter((n) => last.get(n)?.status !== 'completed');
  if (waiting.length) return { go: false, why: `Not yet: ${waiting.join(', ')} ${waiting.length === 1 ? "hasn't" : "haven't"} finished.` };
  return { go: true, why: 'Everything has passed.' };
}

/** Every file in a folder, as the site's address for it: "/fonts/a.woff2". */
export function filesIn(folder) {
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    .map((f) => `/${path.relative(folder, path.join(f.parentPath, f.name)).split(path.sep).join('/')}`).sort();
}

/** Cloud Storage's one-request upload: only if there's nothing of that name yet, so nothing that's there is ever changed. */
export function uploadOf(bucket, name, body) {
  const boundary = 'tyrebiter-file';
  const type = siteFileType(`/${name}`);
  const meta = { name, contentType: type, cacheControl: SITE_FILE_KEPT };
  return {
    url: `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=multipart&ifGenerationMatch=0`,
    type: `multipart/related; boundary=${boundary}`,
    body: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`), body, Buffer.from(`\r\n--${boundary}--\r\n`)]),
  };
}

/** The updater's own words for each thing it can be asked (api/src/Tyrebiter.Api/Updates/UpdateJob.cs). */
export function askOf(what, env) {
  const say = (name, value) => (value ? [`--Update:${name}=${value}`] : []);
  const by = say('By', env.BY);
  if (what === 'undo') return ['update', 'undo', ...say('Why', env.WHY), ...by];
  const how = [...by, ...(env.URGENT === 'true' ? ['--Update:Urgent=true'] : []), ...(env.AGAIN === 'true' ? ['--Update:Again=true'] : [])];
  if (what === 'settings') return ['update', 'new', '--Update:What=settings', ...how];
  return ['update', 'new', ...say('Release', env.RELEASE), ...say('ApiImage', env.API_IMAGE), ...say('WebImage', env.WEB_IMAGE), ...how, ...say('Changes', env.CHANGES)];
}

/** Everything it talks to is passed in, so the tests can stand in for it. */
export async function run(env, args, io) {
  const { say, fetch, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), output = () => {} } = io;
  const [what, folder] = args;
  const google = async (address, how = {}, tries = 4) => {
    for (let go = 1; ; go++) {
      const r = await fetch(address, { ...how, headers: { Authorization: `Bearer ${env.TOKEN}`, ...how.headers } }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
      // (a moment's trouble at Google is asked again; anything it said no to isn't)
      if (r.ok || go >= tries || ![0, 408, 429, 500, 502, 503, 504].includes(r.status)) return r;
      await sleep(1000 * 2 ** go);
    }
  };

  if (what === 'ready') {
    const github = (at) => fetch(`https://api.github.com/repos/${env.REPO}/${at}`, { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } });
    if (!/^[0-9a-f]{40}$/.test(env.RELEASE ?? '')) return say("That isn't a commit."), 1;
    const runs = [];
    for (let page = 1; page <= 5; page++) {
      const r = await github(`commits/${env.RELEASE}/check-runs?per_page=100&page=${page}`);
      if (!r.ok) return say(`GitHub wouldn't say what's passed (${r.status}).`), 1;
      const got = (await r.json()).check_runs;
      runs.push(...got);
      if (got.length < 100) break;
    }
    const { go, why } = readyOf(runs);
    if (!go) return say(why), output('go=false'), 0;
    // only what's on main, whoever or whatever this was started by: the rest of it goes by the commit this names
    const r = await github(`compare/${env.RELEASE}...main`);
    if (!r.ok) return say(`GitHub wouldn't say whether it's on main (${r.status}).`), 1;
    if (!['ahead', 'identical'].includes((await r.json()).status)) return say("It isn't going up: it isn't on main."), output('go=false'), 0;
    say(why);
    output('go=true');
    output(`release=${env.RELEASE}`);
    return 0;
  }

  if (!env.TOKEN) return say("It isn't signed in to Google Cloud: set the repository's Actions variables from `terraform output ship` (infra/README.md)."), 1;

  // (with only the one city there's nothing to ask)
  const regions = regionsOf(env.CITIES), two = Boolean(env.BUCKET) && Object.keys(regions).length === 2;
  const city = two && what !== 'files' ? await inCharge(env, google).then((m) => m?.city ?? Object.keys(regions)[0], (e) => {
    // (putting one back works whatever's wrong)
    if (what !== 'undo') throw e;
    say(`${e.message}, so it's taken to be the first of them.`);
    return Object.keys(regions)[0];
  }) : null;
  const region = city ? regions[city] : env.REGION;
  // the same place in whichever city's registry: only the region at the front of its name is different
  const registryIn = (r) => (env.REGISTRY ?? '').replace(/^[a-z0-9-]+(?=-docker\.pkg\.dev\/)/, r);

  if (what === 'city') {
    const other = city ? Object.keys(regions).find((c) => c !== city) : null;
    output(`region=${region}`);
    output(`registry=${city ? registryIn(region) : env.REGISTRY}`);
    output(`other=${other ? registryIn(regions[other]) : ''}`);
    say(city ? `It goes to ${city[0].toUpperCase()}${city.slice(1)}, which is in charge.` : 'There\'s only the one city.');
    return 0;
  }

  if (what === 'files') {
    const all = filesIn(folder);
    const files = all.filter((f) => SITE_FILE.test(f));
    // one the website's server wouldn't know as one of them would never be looked for there
    const odd = all.filter((f) => /\.(?:js|css|woff2?)$/.test(f) && !SITE_FILE.test(f));
    if (!files.length || odd.length) return say(odd.length ? `These aren't named as the website looks for them (src/lib/siteFiles.ts): ${odd.slice(0, 5).join(', ')}` : `There's nothing of the website's in ${folder}.`), 1;
    let put = 0, there = 0;
    const no = [];
    const left = [...files];
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let f; (f = left.shift());) {
        const up = uploadOf(env.FILES_BUCKET, f.slice(1), fs.readFileSync(path.join(folder, f)));
        const r = await google(up.url, { method: 'POST', headers: { 'Content-Type': up.type }, body: up.body });
        if (r.ok) put++;
        else if (r.status === 412) there++; // the same file, from a version before
        else no.push(`${f}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      }
    }));
    if (no.length) return say(`${no.length} files couldn't be put up:\n${no.slice(0, 5).join('\n')}`), 1;
    say(`${put} files put up, and ${there} were there from versions before.`);
    return 0;
  }

  if (!['update', 'undo', 'settings'].includes(what)) return say('What? ready, city, files, update, undo or settings.'), 1;
  if (what === 'update' && (!/^[0-9a-f]{40}$/.test(env.RELEASE ?? '') || ![env.API_IMAGE, env.WEB_IMAGE].every((i) => /@sha256:[0-9a-f]{64}$/.test(i ?? '')))) return say('Say what to put up: RELEASE (the whole commit), and API_IMAGE and WEB_IMAGE by what\'s in them (…@sha256:…).'), 1;
  if (what === 'undo' && (env.WHY ?? '').trim().length < 5) return say('Say why it\'s to be put back.'), 1;
  const run_ = env.RUN_URL || 'https://run.googleapis.com/v2';
  const job = `${run_}/projects/${env.PROJECT}/locations/${region}/jobs/update`;
  // The very first time, the updater's still the page Google puts there: it's given a version of its own by hand, once, since nothing
  // that hands versions over may change what looks after them.
  const is = what === 'undo' ? null : await google(job);
  if (is?.ok && /cloudrun\/container\/hello/.test(JSON.stringify(await is.json()))) return say(`The updater has no version of its own yet. Give it this one, once (infra/README.md, step 6), then run this again:\n  gcloud run jobs update update --project=${env.PROJECT} --region=${region} --image=${env.API_IMAGE || '…'}`), 1;
  const r = await google(`${job}:run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overrides: { containerOverrides: [{ args: askOf(what, env) }] } }),
  }, what === 'undo' ? 8 : 4);
  if (!r.ok) return say(`Google wouldn't start the updater (${r.status}): ${(await r.text()).slice(0, 400)}`), 1;
  const { metadata } = await r.json();
  say(`The updater has it${metadata?.logUri ? `: ${metadata.logUri}` : '.'}`);
  // Putting one back is waited for; a new one takes an hour and more, so only that it's been taken up is.
  const until = Date.now() + (what === 'undo' ? 15 * 60_000 : 90_000);
  while (Date.now() < until) {
    await sleep(Number(env.POLL_MS) || 5_000);
    const e = await google(`${run_}/${metadata.name}`);
    if (!e.ok) continue;
    const is = await e.json();
    if (!is.completionTime) continue;
    if (is.succeededCount) return say(what === 'undo' ? 'Everyone\'s back on the version before.' : 'It\'s written down. If it hasn\'t gone up already, it waits for its time: Admin → Updates says when.'), 0;
    return say(`The updater stopped, and Admin → Updates says why${is.logUri ? ` (so does ${is.logUri})` : ''}.`), 1;
  }
  if (what === 'undo') return say('It\'s still being put back: look at Admin → Updates, or the updater\'s log above.'), 1;
  say('It\'s going up: a few people first, then everyone, over the best part of an hour. Admin → Updates shows how it\'s doing, and it puts itself back if it\'s any worse.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = (line) => (process.env.GITHUB_OUTPUT ? fs.appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`) : console.log(line));
  process.exitCode = await run(process.env, process.argv.slice(2), { say: console.log, fetch, output });
}
