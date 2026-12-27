// 360° spins (migration 88; src/lib/spins.ts): the limits word for word with the database's, the spin maker's and the
// viewer's sums (the apps' are held to the same answers by app.json), the words, and how the website reads its refusals.
import fs from 'fs';
import * as S from '../../src/lib/spins.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { DEALER_NAV } from '../../src/lib/dealerWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m88 = read('supabase/migrations/20261231000088_spins.sql');
const L = S.SPIN_LIMITS;

// the limits, the database's own
const lim = /function public\.spin_limits\(\)[\s\S]*?jsonb_build_object\(([^)]*)\)/.exec(m88)?.[1] || '';
const dbLimit = (k) => Number(new RegExp(`'${k}', (\\d+)`).exec(lim)?.[1]);
ok('limits: spin_limits() is SPIN_LIMITS', dbLimit('min_frames') === L.minFrames && dbLimit('max_frames') === L.maxFrames && dbLimit('min_width') === L.minWidth
  && dbLimit('max_width') === L.maxWidth && dbLimit('min_height') === L.minHeight && dbLimit('max_height') === L.maxHeight && dbLimit('keep_days') === L.keepDays, lim);
ok('limits: and the table holds to them', m88.includes(`check (frames between ${L.minFrames} and ${L.maxFrames})`)
  && m88.includes(`check (width between ${L.minWidth} and ${L.maxWidth} and height between ${L.minHeight} and ${L.maxHeight})`));
ok('limits: a video makes 36, each at most 1,280 on its longer side, within what the API takes', L.videoFrames === 36 && L.longSide === 1280
  && L.videoFrames >= L.minFrames && L.videoFrames <= L.maxFrames && L.frameBytes === 1048576 && L.totalBytes === 25 * 1048576);

// the times a video's pictures are taken at: from the start, evenly, finishing before the end (back where it began)
ok('times: evenly from the start, not the end', JSON.stringify(S.spinTimes(0, 36, 36)) === JSON.stringify(Array.from({ length: 36 }, (_, i) => i))
  && JSON.stringify(S.spinTimes(2.5, 47.5, 4)) === '[2.5,13.75,25,36.25]' && S.spinTimes(10, 10, 36).length === 0 && S.spinTimes(0, 30, 0).length === 0
  && S.spinTimes(1, 2, 3).every((t) => t >= 1 && t < 2));

// dragging: a whole turn in one and a quarter widths, right turning it as a turntable would
ok('step: a whole turn in a drag of 1.25 widths, never under 4px', S.spinStep(390, 36) === 487.5 / 36 && S.spinStep(900, 36) === 31.25
  && S.spinStep(100, 72) === 4 && S.spinStep(0, 36) === 4 && S.spinStep(390, 0) === 4);
ok('frame: a drag to the right goes back through the pictures, to the left forwards; reversed the other way',
  S.spinFrame(0, 0, 13.5, 36) === 0 && S.spinFrame(0, 14, 13.5, 36) === 35 && S.spinFrame(0, -14, 13.5, 36) === 1
  && S.spinFrame(0, 14, 13.5, 36, true) === 1 && S.spinFrame(35, -20, 13.5, 36) === 0 && S.spinFrame(5, 486, 13.5, 36) === 5
  && S.spinFrame(10, 6.7, 13.5, 36) === 10 && S.spinFrame(10, 6.8, 13.5, 36) === 9 && S.spinFrame(3, 100, 0, 12) === 2 && S.spinFrame(0, 50, 10, 0) === 0);
ok('angle: how far round, in degrees', S.spinAngle(0, 36) === 0 && S.spinAngle(9, 36) === 90 && S.spinAngle(35, 36) === 350 && S.spinAngle(36, 36) === 0
  && S.spinAngle(-1, 36) === 350 && S.spinAngle(5, 24) === 75 && S.spinAngle(7, 0) === 0);

// the pictures' size and order
ok('size: the longer side at most 1,280, never made bigger', JSON.stringify(S.spinSize(1920, 1080)) === '{"width":1280,"height":720}'
  && JSON.stringify(S.spinSize(1080, 1920)) === '{"width":720,"height":1280}' && JSON.stringify(S.spinSize(800, 600)) === '{"width":800,"height":600}'
  && JSON.stringify(S.spinSize(4032, 3024)) === '{"width":1280,"height":960}');
ok('photos: in the order they were taken, as cameras number them', ['IMG_0010.jpg', 'IMG_0009.jpg', 'img_0011.JPG', 'IMG_0100.jpg'].sort(S.spinPhotoOrder).join()
  === 'IMG_0009.jpg,IMG_0010.jpg,img_0011.JPG,IMG_0100.jpg');
const frame = (o = {}) => ({ width: 1280, height: 720, bytes: 150000, ...o });
ok('problem: how many, the same size, a size it takes, not too big', S.spinProblem(Array(36).fill(frame())) === null
  && S.spinProblem(Array(11).fill(frame())) === S.SPIN_WORDS.count && S.spinProblem(Array(73).fill(frame())) === S.SPIN_WORDS.count
  && S.spinProblem([...Array(35).fill(frame()), frame({ height: 721 })]) === S.SPIN_WORDS.sameSize
  && S.spinProblem(Array(36).fill(frame({ width: 200, height: 150 }))) === S.SPIN_WORDS.oddSize
  && S.spinProblem([...Array(35).fill(frame()), frame({ bytes: L.frameBytes + 1 })]) === S.SPIN_WORDS.tooBig
  && S.spinProblem(Array(72).fill(frame({ bytes: 400000 }))) === S.SPIN_WORDS.tooBig);

// the words
ok('words: a spin\'s line', S.spinLine({ frames: 36, source: 'video', made_at: '2026-12-20T23:10:00Z', by: 'Sam Spinner' }) === '36 pictures, made from a video on 21 December 2026 by Sam Spinner'
  && S.spinLine({ frames: 24, source: 'photos', made_at: '2026-12-21T02:00:00Z', by: null }) === '24 pictures, made from photos on 21 December 2026');
ok('words: the viewer\'s', S.SPIN_VIEW.tag === '360°' && S.SPIN_TAG === S.SPIN_VIEW.tag && S.SPIN_VIEW.label('2019 Toyota HiLux SR5') === '360° spin of the 2019 Toyota HiLux SR5'
  && S.SPIN_VIEW.loading(45) === 'Loading the spin… 45%' && S.SPIN_VIEW.angle(90) === '90° round');
const all = JSON.stringify([S.SPINS_PAGE, S.SPIN_VIEW, S.SPIN_WORDS], (_, v) => (typeof v === 'function' ? v('x', 1).toString() : v));
ok('words: never "vehicle" (spins are of whatever is listed), never a promise of views or a sale', !/\bvehicles?\b/i.test(all) && !/guarantee|will sell|more buyers|more views/i.test(all));
ok('words: the video stays on the device, as the Privacy policy says', S.SPINS_PAGE.rules.some((r) => r.includes('A video stays on your device')));
ok('words: the reference site\'s 2 to 3 metres and 45 seconds to a minute', S.SPINS_PAGE.how.some((h) => h.includes('2 to 3 metres')) && S.SPINS_PAGE.how.some((h) => h.includes('45 seconds to a minute')));
ok('menu: after stock uploads and the online shop (migration 139)', DEALER_NAV.findIndex(([p]) => p === '/dealer/spins') === DEALER_NAV.findIndex(([p]) => p === '/dealer/upload') + 2
  && DEALER_NAV.findIndex(([p]) => p === '/dealer/shop') === DEALER_NAV.findIndex(([p]) => p === '/dealer/upload') + 1
  && DEALER_NAV.some(([p, n]) => p === '/dealer/spins' && n === S.SPINS_PAGE.menu));

// the database's refusals, in its own words
ok('refusals: the database\'s words, as they are', errorWords("spin:that listing has no spin").text === 'That listing has no spin.'
  && errorWords("spin:360° spins come with a dealer package, while your store is on show").text === '360° spins come with a dealer package, while your store is on show.');
const raised = [...m88.matchAll(/raise exception 'spin:([^']*(?:''[^']*)*)'/g)].map((x) => x[1].replace(/''/g, "'"));
ok('refusals: each is a sentence a business can act on', raised.length >= 8 && raised.every((t) => t.length > 10 && !/\bvehicles?\b/i.test(t)), raised);

console.log(`spins: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
