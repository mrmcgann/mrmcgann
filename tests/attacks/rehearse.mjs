// Somebody trying to get in, tried here before they do: the whole of Tyrebiter as it'll be when it's live (stage.mjs), and each way sites like it have been
// broken into, done to it on purpose. What got through, what didn't, and how soon we knew. README.md says how to set it up, and what it found.
//
//   node --experimental-strip-types --no-warnings tests/attacks/rehearse.mjs [passwords cookies …] [--loud] [--keep]
//
// It's only ever our own copy, on this machine: every address in it is this one, and nothing here knows how to attack anything else.
import fs from 'node:fs';
import { SCENES } from './scenes.mjs';
import { Stage, WORK } from './stage.mjs';

const args = process.argv.slice(2), LOUD = args.includes('--loud'), KEEP = args.includes('--keep');
const wanted = args.filter((a) => !a.startsWith('--'));
const unknown = wanted.filter((w) => !(w in SCENES));
if (unknown.length) throw new Error(`There's no scene called ${unknown.join(', ')}. There's ${Object.keys(SCENES).join(', ')}.`);
const t0 = Date.now(), say = (s) => console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(5)} s  ${s}`);

/** What came of a scene: each thing tried, how many times, how many got through, and how soon we knew. */
class Score {
  lines = [];
  constructor(name) { this.name = name; }
  /** Something nobody should manage, tried so many times. */
  tried(what, times, through, note = '') { this.add({ what, times, through, ok: !through, note }); }
  /** Something that has to be so. */
  holds(what, ok, note = '') { this.add({ what, ok: !!ok, note }); }
  /** How soon somebody of ours was told, in seconds: null is never. */
  knew(what, found, within) { this.add({ what, knew: found?.seconds ?? null, ok: !!found && found.seconds <= within, note: found ? '' : 'nobody was told' }); }
  /** What a thief would get all the same, said plainly: nothing's wrong, and it's in the README. */
  still(what) { this.add({ what, still: true, ok: true, note: '' }); }
  add(l) {
    this.lines.push(l);
    const did = l.times !== undefined ? `${l.through} of ${l.times} got through` : l.knew !== undefined ? (l.knew === null ? 'never' : `${l.knew} s`) : l.still ? 'still' : l.ok ? 'yes' : 'NO';
    if (LOUD || !l.ok) say(`   ${l.ok ? '  ' : '✗ '}${l.what}: ${did}${l.note ? ` (${String(l.note).slice(0, 400)})` : ''}`);
  }
}

/** Every alarm there's been, and how many times it's rung: what rings that nothing here set off would wake somebody on the live site, for nothing. */
const rung = async () => new Map((await stage.rows('select key, title, detail, sum(times)::integer as times from security_alarms group by key, title, detail')).map((a) => [`${a.key}: ${a.title}`, a]));

say('everything going up');
const stage = await Stage.make(say);
const scores = [];
let broke = null;
const may = new Set(); // (one that's been set off can ring again a little later)
try {
  for (const name of wanted.length ? wanted : Object.keys(SCENES)) {
    const score = new Score(name), from = Date.now();
    say(`${name}: ${SCENES[name].what}`);
    for (const key of SCENES[name].rings ?? []) may.add(key);
    await SCENES[name].play(stage, score);
    const over = [...(await rung()).values()].filter((a) => !may.has(a.key));
    score.holds('and no alarm’s rung over nothing', !over.length, over.map((a) => `${a.key}: ${a.title}. ${a.detail}`).join('; '));
    scores.push(score);
    say(`${name}: ${score.lines.every((l) => l.ok) ? 'held' : 'SOMETHING GOT THROUGH'} (${score.lines.length} things, ${Math.round((Date.now() - from) / 1000)} s)`);
  }
} catch (e) { broke = e; }
fs.writeFileSync(`${WORK}/results.json`, JSON.stringify(scores.map((s) => ({ scene: s.name, lines: s.lines })), null, 2));
const turned = [...stage.world.turned].map(([host, n]) => `${host} (${n})`).join(', ');
if (turned) say(`and somebody else's address was asked for, and never reached: ${turned}`);
if (!KEEP) await stage.close();
if (broke) { console.error(broke); process.exit(1); }
const bad = scores.flatMap((s) => s.lines.filter((l) => !l.ok).map((l) => `${s.name}: ${l.what}`));
const tried = scores.flatMap((s) => s.lines).reduce((n, l) => n + (l.times ?? 0), 0);
say(bad.length ? `${bad.length} didn't hold:\n${bad.map((b) => `         ${b}`).join('\n')}` : `${tried.toLocaleString('en-AU')} tries, and nothing got through`);
if (!KEEP) process.exit(bad.length ? 1 : 0);
