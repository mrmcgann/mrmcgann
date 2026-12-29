// Taking a 360° spin in our apps (build 17; migration 167; src/lib/spinCapture.ts): which way the device has turned and how
// level it's held, a lap walked every way someone might (both ways round, a wobble, a tilt, a rush, going back for what was
// missed, sensors that run short), a turn by the clock, the spin each makes, what an unsent one waits for, the words, and
// the database's copy of spin_save(). The apps are held to the same answers by app.json.
import fs from 'fs';
import * as C from '../../src/lib/spinCapture.ts';
import * as S from '../../src/lib/spins.ts';
import { functionBefore, fnText, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const L = C.CAPTURE, marks = L.marks;

// ---- which way it's facing
const flat = { x: 0, y: 0, z: 1 }, onSide = { x: 1, y: 0, z: 0 }, otherSide = { x: -1, y: 0, z: 0 }, upright = { x: 0, y: 1, z: 0 };
ok('turned: lying face up and turned to its left, as a screw comes out, is above 0', near(C.turnedBy({ x: 0, y: 0, z: Math.PI }, flat, 0.5), 90)
  && near(C.turnedBy({ x: 0, y: 0, z: -Math.PI }, flat, 0.5), -90));
ok('turned: held on its side (its right edge up), turning about that edge is turning round', near(C.turnedBy({ x: Math.PI / 2, y: 0, z: 0 }, onSide, 1), 90)
  && near(C.turnedBy({ x: -Math.PI / 2, y: 0, z: 0 }, otherSide, 1), 90) && near(C.turnedBy({ x: 0, y: Math.PI / 2, z: 0 }, upright, 1), 90));
ok('turned: rolling it over or tipping it up isn\'t turning round', C.turnedBy({ x: 0, y: 1, z: 1 }, onSide, 1) === 0);
ok('turned: whichever units up comes in (iPhone\'s 1, Android\'s 9.8), and nothing without them', near(C.turnedBy({ x: 1, y: 0, z: 0 }, { x: 9.81, y: 0, z: 0 }, 1), 180 / Math.PI)
  && C.turnedBy({ x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, 1) === 0 && C.turnedBy({ x: 1, y: 0, z: 0 }, onSide, 0) === 0);
ok('tilt: level on its side, whichever way its screen turned', near(C.tiltOf(onSide, 90), 0) && near(C.tiltOf(otherSide, 270), 0) && near(C.tiltOf(upright, 0), 0)
  && near(C.tiltOf({ x: 0, y: -1, z: 0 }, 180), 0));
ok('tilt: held upright with its screen on its side is a quarter turn out', near(Math.abs(C.tiltOf(upright, 90)), 90) && near(Math.abs(C.tiltOf(onSide, 270)), 180));
const lean = (d) => ({ x: Math.cos((d * Math.PI) / 180), y: Math.sin((d * Math.PI) / 180), z: 0 });
ok('tilt: in degrees either way', near(C.tiltOf(lean(10), 90), -10) && near(C.tiltOf(lean(-10), 90), 10), C.tiltOf(lean(10), 90));
ok('tip: above and below level', near(C.tipOf(onSide), 0) && near(C.tipOf({ x: Math.cos(0.2), y: 0, z: Math.sin(0.2) }), (-0.2 * 180) / Math.PI)
  && near(C.tipOf({ x: 9.81 * Math.cos(0.2), y: 0, z: -9.81 * Math.sin(0.2) }), (0.2 * 180) / Math.PI) && C.tipOf({ x: 0, y: 0, z: 0 }) === 0);

// ---- walking round it: `path(t)` is how far round they are (degrees) t seconds in
const walk = (path, { seconds = 90, fps = 30, tilt = () => 0, tip = () => -5, wide = () => true } = {}) => {
  let lap = C.lapStart(), done = false, t = 0;
  const took = [], hints = [];
  for (let i = 0; i <= seconds * fps && !done; i++) {
    t = i / fps;
    const step = C.lapStep(lap, { at: path(t), tilt: tilt(t), tip: tip(t), wide: wide(t), seconds: i ? 1 / fps : 0 });
    lap = step.lap; done = step.done;
    if (step.take !== null) took.push([step.take, path(t)]);
    if (hints.at(-1) !== step.hint) hints.push(step.hint);
  }
  return { lap, done, took, hints, t, spin: C.lapPictures(lap) };
};
const every = (n) => Array.from({ length: n }, (_, i) => i);
const jitter = (took) => Math.max(...took.map(([m, at]) => Math.abs(at - m * 10)));

let w = walk((t) => 8 * t);
ok('lap: round to the right in 45 seconds, 36 pictures, one every ten degrees, in order', w.done && same(w.lap.taken, every(36)) && same(w.spin, every(36)) && w.t < 45 && jitter(w.took) <= 0.55,
  [w.t, w.lap.taken, jitter(w.took)]);
ok('lap: what it says on the way', same(w.hints, ['walk', 'keep', 'nearly']), w.hints);
w = walk((t) => -8 * t);
ok('lap: round to the left makes the same spin: in order round to the right, from where they started', w.done && same(w.lap.taken, every(36).map((k) => -k + 0))
  && same(w.spin, [0, ...every(35).map((k) => k - 35)]), w.spin);
const wobble = (t) => 6 * t + 1.6 * Math.sin(t * 9) + 0.5 * Math.sin(t * 23);
w = walk(wobble);
ok('lap: hands that wobble: still one each, close to its mark, and never told to slow down for it', w.done && new Set(w.lap.taken).size === 36 && jitter(w.took) < 1 && !w.hints.includes('slower'), [jitter(w.took), w.hints]);
w = walk((t) => (t < 10 ? 8 * t : t < 14 ? 80 - 8 * (t - 10) : 48 + 8 * (t - 14)));
ok('lap: walked back over some of it: nothing taken twice', w.done && same(w.lap.taken, every(36)));
w = walk((t) => (t < 5 ? 0 : 8 * (t - 5)));
ok('lap: standing at the start takes one picture there', w.done && w.took.filter(([m]) => m === 0).length === 1 && w.hints[0] === 'walk');

// a tilt: nothing taken until it's level, then what's been missed picked up by going back
w = walk((t) => 8 * t, { tilt: (t) => (t > 10 && t < 10.3 ? 30 : 0) });
ok('lap: a short tilt just past a mark costs nothing (it\'s taken as soon as it\'s level, near enough)', w.done && same(w.lap.taken, every(36)) && w.hints.includes('level') && jitter(w.took) < L.near, jitter(w.took));
w = walk((t) => 8 * t, { tilt: (t) => (t > 10 && t < 13 ? -14 : 0) });
ok('lap: a tilt over two marks is filled with the pictures beside them', w.done && w.lap.taken.length === 34 && w.t < 45 && same(w.spin.slice(7, 13), [7, 8, 8, 11, 11, 12]), [w.lap.taken.length, w.spin.slice(6, 13)]);
const long = (t) => t > 10 && t < 17 ? 25 : 0;
w = walk((t) => 8 * t, { tilt: long, seconds: 65 });
ok('lap: a longer one has them go back for the gap: on round to it, until there\'s little left missing', w.done && w.hints.includes('gap') && w.lap.at > 460 && w.lap.taken.includes(45) && new Set(w.spin).size === 34
  && w.spin.length === 36, [w.done, w.lap.at, w.lap.taken]);
w = walk((t) => (t < 44.6 ? 8 * t : 356.8 - 8 * (t - 44.6)), { tilt: long });
ok('lap: or back the way they came', w.done && w.lap.taken.length === 34 && w.lap.at < 130 && w.lap.taken.at(-1) === 11, [w.lap.taken.length, w.lap.at]);
w = walk((t) => 8 * t, { wide: (t) => t < 4 || t > 20, seconds: 46 });
ok('lap: upright, it takes nothing and says to turn it on its side', !w.done && w.hints.includes('side') && w.lap.taken.every((m) => m <= 3 || m >= 16));
w = walk((t) => 40 * t);
ok('lap: rushed round at 40 degrees a second: told to slow down, and still a whole spin', w.done && w.hints.includes('slower') && w.lap.taken.length >= 34, [w.hints, w.lap.taken.length]);
w = walk((t) => 8 * t, { tip: (t) => (t > 20 && t < 22 ? 12 : -5) });
ok('lap: lifted up to look at something: told, and its pictures still taken', w.done && w.hints.includes('tip') && w.lap.taken.length === 36);
w = walk((t) => 8 * t, { fps: 5 });
ok('lap: a slow old phone (5 pictures a second) still gets them all', w.done && w.lap.taken.length === 36 && jitter(w.took) < L.near);

// sensors that run short: back at the start with 330 on the clock, so they say so themselves
let half = walk((t) => Math.min(8 * t, 330), { seconds: 50 });
ok('by hand: from 300 degrees they can say they\'re back at the start', !half.done && C.lapEnough(half.lap) && same(half.spin, every(33)) && !C.lapEnough({ at: 299, round: false, taken: every(30) }), [half.spin.length, half.lap.at]);
half = walk((t) => Math.max(-8 * t, -330), { seconds: 50 });
ok('by hand: the same to the left', C.lapEnough(half.lap) && same(half.spin, [0, ...every(32).map((k) => k - 32)]), half.spin);
ok('by hand: not with a gap in it', !C.lapEnough({ at: 340, round: false, taken: [...every(10), ...every(20).map((k) => k + 14)] }) && C.lapEnough({ at: 340, round: false, taken: [...every(10), ...every(22).map((k) => k + 12)] }));
ok('by hand: at least the 12 pictures a spin has, however little they went round', C.lapPictures({ at: 45, round: false, taken: [0, 1, 2, 3, 4] }).length === S.SPIN_LIMITS.minFrames && C.lapPictures({ at: 0, round: false, taken: [] }).length === 0);
ok('gap: the longest run missing, round the circle', C.longestGap([true, false, false, true, false]) === 2 && C.longestGap([false, true, true, false, false]) === 3
  && C.longestGap([false, false]) === 2 && C.longestGap([true]) === 0 && C.longestGap([]) === 0);
ok('part: how far round, never more than all of it', C.lapPart({ at: -90, round: false }) === 0.25 && C.lapPart({ at: 200, round: true }) === 1);
ok('never further from the start than it says: a mark is taken within 3 degrees or not at all', [walk((t) => 90 * t, { fps: 15, seconds: 6 }), walk((t) => 60 * t, { fps: 10, seconds: 9 })].every((x) => jitter(x.took) <= L.near));

// ---- by the clock
const turn = (seconds, fps = 30) => {
  let timed = C.timedStart();
  const files = new Set();
  for (let i = 0; i <= Math.round(seconds * fps); i++) {
    const step = C.timedStep(timed, i / fps);
    if (step.take) files.add(timed.count);
    step.drop.forEach((n) => files.delete(n));
    timed = step.timed;
  }
  return { timed, files, spin: C.timedPictures(timed, seconds) };
};
for (const [seconds, frames] of [[8, 36], [12, 36], [45, 36], [90, 36], [240, 36]]) {
  const t = turn(seconds);
  const at = t.spin.map((n) => t.timed.kept.find((k) => k.n === n).at);
  const gaps = at.slice(1).map((x, i) => x - at[i]);
  ok(`clock: a turn of ${seconds} seconds is ${frames} pictures, evenly through it, never its end`, t.spin.length === frames && new Set(t.spin).size === frames && at[0] === 0
    && Math.max(...at) < seconds && Math.max(...gaps) - Math.min(...gaps) <= 2 * t.timed.every + 0.07 && t.timed.kept.length < L.most, [t.spin.length, Math.max(...gaps), Math.min(...gaps)]);
  ok(`clock: and only what's kept is still on the device (${seconds} seconds)`, t.files.size === t.timed.kept.length && t.timed.kept.every((k) => t.files.has(k.n)) && t.spin.every((n) => t.files.has(n)));
}
ok('clock: too quick to be a whole turn', turn(7.9).spin.length === 0 && C.timedPictures(C.timedStart(), 20).length === 0);
ok('clock: a slow phone that manages 3 a second', turn(10, 3).spin.length >= S.SPIN_LIMITS.minFrames);

ok('on its side: a wide screen, held no more than halfway off it', C.onItsSide(true, 0) && C.onItsSide(true, -45) && !C.onItsSide(true, 90) && !C.onItsSide(true, -50) && !C.onItsSide(false, 0));
ok('opens on: turned so it starts there', same(S.startingAt(['a', 'b', 'c', 'd'], 2), ['c', 'd', 'a', 'b']) && same(S.startingAt(['a', 'b'], 0), ['a', 'b']));

// ---- one that hasn't been sent
const lots = [{ id: 7, stock_ref: 'AB-12' }, { id: 9, stock_ref: null }];
const job = (o = {}) => ({ lot: 9, stock: null, sent: false, stopped: false, ...o });
const now = (o = {}) => ({ online: true, wifi: true, wifiOnly: false, lots, ...o });
ok('job: ready, then its background', C.spinJobState(job(), now()).state === 'send' && C.spinJobState(job({ sent: true }), now()).state === 'blur');
ok('job: a stock number not listed yet waits for its listing, then goes on it (in any case)', same(C.spinJobState(job({ lot: null, stock: 'ab-99' }), now()), { state: 'listing', lot: null })
  && same(C.spinJobState(job({ lot: null, stock: ' ab-12 ' }), now()), { state: 'send', lot: 7 }) && C.spinJobState(job({ lot: null, stock: '' }), now()).state === 'listing');
ok('job: waits for a connection, and for Wi-Fi when that\'s the choice', C.spinJobState(job(), now({ online: false, wifi: false })).state === 'offline'
  && C.spinJobState(job(), now({ wifi: false, wifiOnly: true })).state === 'wifi' && C.spinJobState(job(), now({ wifi: false })).state === 'send');
ok('job: one that was refused waits for them', C.spinJobState(job({ stopped: true }), now({ online: false })).state === 'stopped');
ok('stock number: asked for, and as long as a listing\'s', C.stockProblem('  ') === C.SPIN_APP.stockNeeded && C.stockProblem('x'.repeat(41)) === C.SPIN_APP.stockLong && C.stockProblem(' AB-12 ') === null
  && L.stockMax === 40 && migration('000077').sql.includes('char_length(stock_ref) between 1 and 40'));
const listing = { id: 10720, title: '2019 Toyota HiLux SR5', stock_ref: 'WU-1041' };
ok('find: by title, stock number or listing number', ['', 'hilux', 'wu-10', '10720', '#10720'].every((t) => C.spinMatches(listing, t)) && !C.spinMatches(listing, 'ranger') && !C.spinMatches({ ...listing, stock_ref: null }, 'wu'));

// ---- the words
const words = [...Object.values(C.LAP_SAYS), ...Object.values(C.SPIN_APP).flatMap((v) => (typeof v === 'function' ? [v('X', 1)] : v))];
ok('words: never "vehicle", nor "phone" where it could be a tablet', words.every((t) => !/\bvehicles?\b/i.test(t) && !/\bphones?\b/i.test(t)), words.filter((t) => /\bvehicles?\b|\bphones?\b/i.test(t)));
ok('words: short enough to read from arm\'s length while they walk', Object.values(C.LAP_SAYS).every((t) => t.length <= 28));
ok('words: 2 to 3 metres and about a minute, as the website says', C.SPIN_APP.how.some((h) => h.includes('2 to 3 metres')) && C.SPIN_APP.how.some((h) => h.includes('about a minute')));
ok('words: a spin taken in the app says so', S.spinLine({ frames: 36, source: 'app', made_at: '2026-12-30T01:00:00Z', by: 'Sam Spinner' }) === '36 pictures, taken in our app on 30 December 2026 by Sam Spinner');
ok('words: the website says the app does it', S.SPINS_PAGE.app.includes('iPhone and Android apps'));
ok('limits: a spin\'s pictures are within what the API takes', marks >= S.SPIN_LIMITS.minFrames && marks <= S.SPIN_LIMITS.maxFrames && marks === S.SPIN_LIMITS.videoFrames && L.finish / 10 >= S.SPIN_LIMITS.minFrames);

// ---- the database's copy
const m = migration('000167');
ok('database: spin_save() is migration 144\'s, with our app', fnText(m.sql, 'spin_save') === withChanges('spin_save', [
  ["not in ('video', 'photos') then raise exception 'spin:say whether the spin was made from a video or photos'", "not in ('video', 'photos', 'app') then raise exception 'spin:say whether the spin was made from a video, from photos or in our app'"],
], m.file), functionBefore('spin_save', m.file)?.slice(0, 80));
ok('database: and nothing after it writes it out again', writtenAgain(['spin_save'], m.file).length === 0, writtenAgain(['spin_save'], m.file));
ok('database: the table takes the same three', m.sql.includes("check (source in ('video', 'photos', 'app'))"));

console.log(`spincapture: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
