// node scripts/cities.mjs check | over | lost | again
//
// Asks for something to be done about the two cities (CLAUDE.md, "The backup city"), from outside both of them: GitHub runs it
// (.github/workflows/cities.yml), so it works from a phone and with everything of ours gone. It's signed in to Google Cloud as an account that
// can start the job "city", see how it went and read the bucket both cities share, and nothing else.
//
//   check   the city nobody's in looked at, and put right where it can be
//   over    everyone moved to it, with nothing lost, while the one they're in still answers
//   lost    everyone moved to it because the one they're in has gone (WHY; ANYWAY when it answers and can't be used)
//   again   a new copy of the database made in it: the first time, and once one that was lost is back
//
// The job runs in the city it's about, since the other may not be there.
import { pathToFileURL } from 'node:url';

export const COMMANDS = ['check', 'over', 'lost', 'again'];

/** "sydney=australia-southeast1,melbourne=australia-southeast2" as it's kept in the repository's Actions variables. */
export const regionsOf = (list) => Object.fromEntries(String(list ?? '').split(',').map((x) => x.split('=').map((y) => y.trim())).filter(([a, b]) => a && b));
const name = (city) => city.charAt(0).toUpperCase() + city.slice(1);

/** The job's own words for it (api/src/Tyrebiter.Api/Cities/CityJob.cs). What was typed is only ever a value of one of them. */
export function askOf(what, env, to) {
  const say = (key, value) => (value ? [`--City:${key}=${value}`] : []);
  return ['city', what, ...(['over', 'lost'].includes(what) ? [...say('To', to), ...say('Why', env.WHY?.trim()), ...say('By', env.BY), ...(env.ANYWAY === 'true' ? ['--City:Anyway=true'] : [])] : [])];
}

/**
 * Which city's in charge, by what's kept outside both: { city, turn, … }, or null when it's never been said. `google` asks Google, signed in.
 * (Putting a version up goes to the one in charge too: scripts/ship.mjs.)
 */
export async function inCharge(env, google) {
  const r = await google(`${env.STORAGE_URL || 'https://storage.googleapis.com'}/storage/v1/b/${env.BUCKET}/o/in-charge.json?alt=media`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The cities' bucket answered ${r.status}`);
  return r.json();
}

/**
 * Signed in again, the way it was the first time (Workload Identity Federation: GitHub says who's asking, and Google gives it a pass for an
 * hour): null when it can't be. A new copy of the database, or a backup put back, can take longer than one pass lasts.
 */
export async function signInAgain(env, fetch) {
  if (!env.PROVIDER || !env.ACCOUNT || !env.ACTIONS_ID_TOKEN_REQUEST_URL) return null;
  const json = async (r) => { if (!r.ok) throw new Error(`answered ${r.status}`); return r.json(); };
  const post = (address, body, bearer) => fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) }).then(json);
  try {
    const who = await fetch(`${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(`https://iam.googleapis.com/${env.PROVIDER}`)}`, { headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } }).then(json);
    const pass = await post('https://sts.googleapis.com/v1/token', {
      audience: `//iam.googleapis.com/${env.PROVIDER}`, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'https://www.googleapis.com/auth/cloud-platform', subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt', subjectToken: who.value,
    });
    return (await post(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${env.ACCOUNT}:generateAccessToken`, { scope: ['https://www.googleapis.com/auth/cloud-platform'], lifetime: '3600s' }, pass.access_token)).accessToken ?? null;
  } catch {
    return null;
  }
}

/** Everything it talks to is passed in, so the tests can stand in for it. */
export async function run(env, [what], io) {
  const { say, fetch, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = io;
  if (!COMMANDS.includes(what)) return say(`What? ${COMMANDS.join(', ')}.`), 1;
  if (!env.TOKEN) return say("It isn't signed in to Google Cloud: set the repository's Actions variables from `terraform output cities` (infra/README.md, \"The backup city\")."), 1;
  if (['over', 'lost'].includes(what) && !((env.WHY ?? '').trim().length >= 5)) return say('Say why (at least 5 characters): it\'s kept with the move.'), 1;
  const regions = regionsOf(env.CITIES);
  if (Object.keys(regions).length !== 2) return say('CITIES doesn\'t name two cities.'), 1;
  let token = env.TOKEN;
  const google = async (address, how = {}, tries = 6) => {
    for (let go = 1; ; go++) {
      const r = await fetch(address, { ...how, headers: { Authorization: `Bearer ${token}`, ...how.headers } }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
      if (r.status === 401 && go < tries) {
        const next = await signInAgain(env, fetch);
        if (!next) return r;
        token = next;
        continue;
      }
      if (r.ok || go >= tries || ![0, 408, 429, 500, 502, 503, 504].includes(r.status)) return r;
      await sleep(1000 * Math.min(2 ** go, 15));
    }
  };
  const kept = async (file) => {
    const r = await google(`${env.STORAGE_URL || 'https://storage.googleapis.com'}/storage/v1/b/${env.BUCKET}/o/${file}?alt=media`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`The cities' bucket answered ${r.status}`);
    return r.json();
  };

  // (the very first look says which city's in charge: until then it's the first)
  const marker = await inCharge(env, google);
  const here = marker?.city ?? Object.keys(regions)[0], to = Object.keys(regions).find((c) => c !== here);
  say(marker ? `${name(here)}'s in charge (turn ${marker.turn}).` : `Nobody's said which city's in charge yet: ${name(here)}, to begin with.`);
  if (!marker && ['over', 'lost'].includes(what)) return say('Look at the backup city first ("check"): until that\'s been done there\'s nothing to move to.'), 1;

  const from = Date.now();
  const url = env.RUN_URL || 'https://run.googleapis.com/v2';
  const r = await google(`${url}/projects/${env.PROJECT}/locations/${regions[to]}/jobs/city:run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overrides: { containerOverrides: [{ args: askOf(what, env, to) }] } }),
  });
  if (!r.ok) return say(`Google wouldn't start it in ${name(to)} (${r.status}): ${(await r.text()).slice(0, 400)}`), 1;
  const { metadata } = await r.json();
  say(`Started in ${name(to)}${metadata?.logUri ? `: ${metadata.logUri}` : '.'}`);

  // where it's up to, as it goes: a move's a matter of minutes; a new copy, or a backup put back because there's no copy, can be hours
  let step = '', done = null;
  for (const until = Date.now() + (['again', 'lost'].includes(what) ? 5.5 * 3600_000 : 50 * 60_000); Date.now() < until && !done;) {
    await sleep(Number(env.POLL_MS) || 5_000);
    if (['over', 'lost'].includes(what)) {
      const move = await kept('move.json').catch(() => null);
      if (move && move.kind === what && Date.parse(move.began) > from - 60_000 && move.step !== step) say(`  ${(step = move.step)}`);
    }
    const e = await google(`${url}/${metadata.name}`);
    if (e.ok) { const is = await e.json(); if (is.completionTime) done = is; }
  }
  if (!done) return say('It\'s still going, and goes on whether or not this is watching: look at the log above, or run "check" later to see how it ended.'), 1;
  if (!done.succeededCount) say('It stopped, however many times it was started again: the log above says why. Run this again and it carries on from where it was.');
  if (['over', 'lost'].includes(what)) {
    const move = await kept('move.json');
    // (the city went while they were being moved in good order: somebody's asked for the other one, and it's taken over from this)
    if (move && move.kind !== what && Date.parse(move.began) > from) return say(`"${move.kind}" was asked for since, and has taken over from this one: watch that instead.`), 1;
    if (move && move.status !== 'going') say(move.words);
    return done.succeededCount && move?.status === 'done' && move.to === to ? 0 : 1;
  }
  const look = await kept('look.json');
  if (!look || Date.parse(look.at) < from) {
    const move = await kept('move.json').catch(() => null);
    if (move?.status === 'going') return say(`Everyone's being moved to ${name(move.to)} just now: look again once that's done.`), 1;
    return say(move?.status === 'done' && Date.parse(move.seen) >= from ? `Everyone's just been moved to ${name(move.to)}: look again.` : 'It didn\'t say what it found: the log above does.'), 1;
  }
  for (const p of look.problems) say(`  ${p}.`);
  say(look.problems.length ? `${name(look.other)} isn't ready.` : `${name(look.other)}'s ready to take over${look.behind != null ? `, ${(look.behind / 1000).toFixed(1)} seconds behind` : ''}.`);
  return look.problems.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run(process.env, process.argv.slice(2), { say: console.log, fetch }).catch((e) => (console.log(`${e.message}. Nothing more could be done from here: try again.`), 1));
