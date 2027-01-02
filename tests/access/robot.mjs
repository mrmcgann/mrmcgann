// A robot that opens every page of the website in a real browser and looks at each the way somebody who can't see it, can't use a mouse, needs it big
// or can't have it moving would (checks.mjs). See README.md.
//
//   node --experimental-strip-types --no-warnings tests/access/robot.mjs               every page (about twelve minutes)
//   node --experimental-strip-types --no-warnings tests/access/robot.mjs listing home  only these ("dealer*" for all of a kind)
//   … --read    what a screen reader would say on each, kept in web/dist/access/<page>.txt      … --pictures    and how each looks
//   … --part=2/3    the second third of them (GitHub goes round in parts)
//   … --journeys    instead, what people come here to do, each done with a keyboard alone (journeys.mjs; words from their names for only those)
//   … --stay    stays up afterwards, and goes round again for each line it's given (the pages to look at), on the website as it's been built since;
//               "try <file>" runs a file of your own in the same browser: its default export is given the stage, its people and browser()
import fs from 'node:fs';
import readline from 'node:readline';
process.env.ATTACKS_WORK ||= new URL('../../web/dist/access/work', import.meta.url).pathname;
const { AT, as, keep, open, shape, sleep } = await import('./stage.mjs');
const { everything } = await import('./everything.mjs');
const { MINE } = await import('./saved.mjs');
const { ALL } = await import('./pages.mjs');
const C = await import('./checks.mjs');

const ROOT = new URL('../..', import.meta.url).pathname, OUT = `${ROOT}web/dist/access`, BUILT = `${ROOT}web/dist/web/server/server.mjs`;
fs.mkdirSync(OUT, { recursive: true });
const began = Date.now(), at = () => `${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s`;
const built = () => fs.statSync(BUILT).mtimeMs;

const s = await open();
let people, here = null, since = built();

/** Somebody's own browser, opened again every ten minutes: they log in again by themselves, as a browser does, and the next one's given what it was left with. */
async function browser(who, laid) {
  if (here && here.who === who && here.laid === laid && Date.now() - here.since < 600_000) return here.p;
  await shut();
  here = { who, laid, since: Date.now(), p: await as(s, people[who], laid) };
  return here.p;
}
async function shut() {
  if (!here) return;
  const { p, who } = here;
  here = null;
  await keep(p, people[who]);
  await p.close();
}

/** One page, as it is on a computer and on a phone, and 320 wide. */
async function look(name, where, who, laid, has, say) {
  const p = await browser(who, laid);
  for (const size of ['wide', 'phone']) {
    await shape(p, size);
    p.said.length = 0;
    await p.goto('about:blank');
    const no = await p.goto(`${AT}${where.replace('{annie}', people.annie.id)}`, { settle: 900 });
    if (no) return say(`it couldn't be opened: ${no}`, { rule: 'robot' });
    await p.until(() => !document.querySelector('[aria-busy="true"]') && !/^(Loading|One moment)/.test(document.querySelector('main')?.innerText ?? 'Loading'), 6000);
    await sleep(150);
    const a = await C.axe(p);
    for (const v of a.bad) for (const n of v.nodes) say(`${v.what}`, { shape: size, rule: v.rule, at: n.at, more: n.why, tags: v.tags.join(' ') });
    if (has('maybe')) for (const v of a.maybe) for (const n of v.nodes) say(`(to look at) ${v.what}`, { shape: size, rule: `maybe-${v.rule}`, at: n.at, more: n.why });
    for (const x of await C.onlyClicked(p)) say('it can be clicked, and never reached with a keyboard', { shape: size, rule: 'keyboard', at: x });
    for (const x of await C.names(p)) say(x.what, { shape: size, rule: 'name', at: x.at });
    if (size === 'wide') for (const x of await C.heard(p)) say(x.what, { shape: size, rule: 'heard', at: x.at });
    for (const x of await C.alike(p)) say('there are others called the same that do something else', { shape: size, rule: 'alike', at: x.at, more: x.more });
    const w = await C.walk(p);
    for (const x of w.wrong) say(x.what, { shape: size, rule: 'focus', at: x.at, more: x.more });
    if (size === 'wide') {
      const o = await C.outline(p);
      if (!o.title || o.title === 'Tyrebiter') say('its title says nothing', { rule: 'title', at: o.title });
      const ones = o.heads.filter(([l]) => l === 1);
      if (ones.length !== 1) say(`it has ${ones.length} main headings`, { rule: 'heading', at: ones.map(([, t]) => t).join(' | ') });
      for (const x of await C.spread(p)) say('with its words spread out, some are cut off', { rule: 'spread', at: x });
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await sleep(100);
      for (const x of await C.moving(p)) say('it moves for somebody who has asked for nothing to', { rule: 'motion', at: x });
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      if (has('read')) fs.writeFileSync(`${OUT}/${name}.txt`, `${o.title}\n${(await C.read(p)).join('\n')}\n\nThe keyboard:\n${w.path.map((x) => x.at).join('\n')}\n`);
      await shape(p, 'narrow');
      await sleep(200);
      for (const x of await C.narrow(p)) say("at 320 wide there's something to scroll sideways for", { rule: 'narrow', at: x });
    }
    for (const x of p.said.filter((x) => x.startsWith('thrown') || x.includes('ERROR')).slice(0, 2)) say(`something went wrong on it: ${x.slice(0, 200)}`, { rule: 'broken', shape: size });
    if (has('pictures')) {
      await shape(p, size);
      await p.run(() => { document.activeElement?.blur?.(); scrollTo(0, 0); });
      const { cssContentSize: c } = await p.send('Page.getLayoutMetrics');
      const r = await p.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size === 'wide' ? 1280 : 390, height: Math.min(c.height, 5000), scale: size === 'wide' ? 0.6 : 1 } });
      fs.writeFileSync(`${OUT}/${name}-${size}.png`, Buffer.from(r.data, 'base64'));
    }
  }
}

/** Round the pages asked for (all of them with none), then what's wrong, said once for each thing however many pages it's on. */
async function round(args) {
  const has = (x) => args.includes(`--${x}`), only = args.filter((a) => a && !a.startsWith('--')), [part, parts] = (args.find((a) => a.startsWith('--part='))?.slice(7) ?? '1/1').split('/').map(Number);
  const pages = ALL.flatMap(([who, list]) => list.map(([name, where, , laid]) => ({ who, name, where, laid })))
    .filter(({ name }, i) => (!only.length || only.some((o) => name === o || (o.endsWith('*') && name.startsWith(o.slice(0, -1))))) && i % parts === part - 1);
  const found = []; // { page, shape, what, at, more, rule }
  let done = 0;
  for (const { who, name, where, laid } of pages) {
    const say = (what, more = {}) => found.push({ page: name, ...more, what });
    try { await look(name, where, who, laid, has, say); } catch (e) { say(`the robot couldn't look at it: ${String(e.message ?? e).slice(0, 200)}`, { rule: 'robot' }); await shut().catch(() => undefined); }
    if (++done % 20 === 0) console.log(`${at()}  ${done} pages, ${found.length} things found`);
  }
  fs.writeFileSync(`${OUT}/found.json`, JSON.stringify(found, null, 1));
  const by = new Map();
  for (const f of found) { const k = `${f.rule} ${f.what} @ ${String(f.at ?? '').replace(/"[^"]*"/g, '"…"')}`; const g = by.get(k) ?? by.set(k, { f, pages: new Set(), n: 0 }).get(k); g.n++; g.pages.add(f.page); }
  for (const { f, pages: on, n } of [...by.values()].sort((a, b) => b.pages.size - a.pages.size)) {
    console.log(`${String(f.rule).padEnd(24)} ${f.what.slice(0, 110)}\n${' '.repeat(25)}${f.at ?? ''}${f.more ? ` (${String(f.more).slice(0, 220)})` : ''}\n${' '.repeat(25)}${n} on ${[...on].slice(0, 8).join(', ')}${on.size > 8 ? ` and ${on.size - 8} more` : ''}`);
  }
  console.log(`${at()}  ${done} pages looked at: ${found.length ? `${by.size} different things to put right (${found.length} in all)` : 'nothing wrong'}`);
  return found.length;
}

/** What people come here to do, done with a keyboard alone (journeys.mjs): each in a browser of its own. How many they couldn't. */
async function journeys(only) {
  const { JOURNEYS } = await import('./journeys.mjs'), { Hands } = await import('./hands.mjs');
  let stuck = 0;
  for (const [name, j] of Object.entries(JOURNEYS)) {
    if (only.length && !only.some((o) => name.includes(o))) continue;
    const p = await as(s, people[j.who]), h = await Hands.of(p), t = Date.now();
    await p.send('Emulation.setDeviceMetricsOverride', { width: j.wide ?? 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    try { await j.go(h, { s, people }); console.log(`${at()}  fine   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
    catch (e) { stuck++; console.log(`${at()}  STUCK  ${name}: ${e.message}\n        so far: ${h.trail.join(' › ')}`); }
    await keep(p, people[j.who]);
    await p.close();
  }
  console.log(`${at()}  ${stuck ? `${stuck} of them can't be done with a keyboard alone` : 'everything can be done with a keyboard alone'}`);
  return stuck;
}

let wrong = 1;
try {
  people = await everything(s);
  for (const w of people.wrong) console.log(`${at()}  not put in: ${w}`);
  for (const [k, [, answers]] of Object.entries(MINE)) s.laid(k, answers);
  console.log(`${at()}  up, with everything in it`);
  const args = process.argv.slice(2);
  if (args.includes('--journeys')) wrong = await journeys(args.filter((a) => !a.startsWith('--')));
  else if (!args.includes('--stay')) wrong = await round(args);
  else {
    console.log('ready');
    for await (const line of readline.createInterface({ input: process.stdin })) {
      if (line.trim() === 'bye') break;
      if (built() !== since) { await shut(); await s.shownAgain(); since = built(); }
      const mine = /^try (\S+)$/.exec(line.trim())?.[1];
      if (mine) await (await import(`${mine}?${Date.now()}`)).default({ s, people, browser, shape, sleep, AT, C }).catch((e) => console.log(e.stack));
      else await round(line.trim().split(/\s+/));
      console.log('ready');
    }
  }
} finally {
  await shut().catch(() => undefined);
  await s.close().catch(() => undefined);
}
process.exit(wrong ? 1 : 0);
