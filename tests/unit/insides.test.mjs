// 360° spins of the inside (migration 136; src/lib/insides.ts): the sizes word for word with the database's, the
// viewer's sums (the apps' are held to the same answers by app.json), the drawing programs the same on the website and
// both apps, the words, the team's activity and how the website reads the refusals.
import fs from 'fs';
import * as I from '../../src/lib/insides.ts';
import { SPINS_PAGE } from '../../src/lib/spins.ts';
import { activityLine } from '../../src/lib/teamWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m88 = read('supabase/migrations/20261231000088_spins.sql');
const m89 = read('supabase/migrations/20261231000089_quantity.sql');
const m111 = read('supabase/migrations/20261231000111_dealers_by_make.sql');
const m136 = read('supabase/migrations/20261231000136_spin_insides.sql');
const L = I.INSIDE_LIMITS;
const near = (a, b) => Math.abs(a - b) < 1e-9;

// the sizes, the database's own
const lim = /function public\.inside_limits\(\)[\s\S]*?jsonb_build_object\(([^)]*)\)/.exec(m136)?.[1] || '';
const dbLimit = (k) => Number(new RegExp(`'${k}', (\\d+)`).exec(lim)?.[1]);
ok('limits: inside_limits() is INSIDE_LIMITS', dbLimit('width') === L.width && dbLimit('height') === L.height && dbLimit('small_width') === L.smallWidth
  && dbLimit('small_height') === L.smallHeight && dbLimit('keep_days') === L.keepDays, lim);
ok('limits: the larger is twice as wide as it is tall and the smaller half of it, as the table holds them', L.width === 2 * L.height && L.smallWidth * 2 === L.width
  && L.smallHeight * 2 === L.height && m136.includes('check (width between 2048 and 8192 and width = height * 2)') && m136.includes('check (heading between 0 and 359)'));
ok('limits: what the API takes covers a JPEG of each at its lowest quality', L.largeBytes === 6 * 1048576 && L.smallBytes === 2 * 1048576
  && L.qualities[0] === 0.85 && L.qualities.at(-1) === 0.65 && L.keepDays === 90);
ok('limits: the photo chosen is at least 4,000 across, as the page says', L.minWidth === 4000 && I.INSIDES_PAGE.tooSmall.includes('4,000 pixels'));

// where it starts, and moving it
ok('start: facing the business\'s way, level, at its usual width', JSON.stringify(I.insideStart(90)) === '{"yaw":90,"pitch":0,"fov":75}'
  && I.insideStart(360).yaw === 0 && I.insideStart(-30).yaw === 330 && I.insideStart(NaN).yaw === 0);
const at = { yaw: 0, pitch: 0, fov: 75 };
let d = I.insideDrag(at, 100, 0, 390, 700);
ok('drag: right turns left (the photo moves with the finger), by the view\'s width across its shorter side', near(d.yaw, 360 - (100 * 75) / 390) && d.pitch === 0 && d.fov === 75, d);
d = I.insideDrag(at, -390, 0, 390, 700);
ok('drag: a drag of the whole shorter side turns the view\'s whole width', near(d.yaw, 75), d);
d = I.insideDrag({ yaw: 350, pitch: 20, fov: 60 }, 0, 600, 1200, 800);
ok('drag: down looks up, never past 85 degrees', d.pitch === 65 && I.insideDrag(at, 0, 10000, 400, 400).pitch === 85 && I.insideDrag(at, 0, -10000, 400, 400).pitch === -85, d);
ok('zoom: a pinch out zooms in, never past its limits', I.insideZoom(at, 1.5).fov === 50 && I.insideZoom(at, 0.5).fov === 100 && I.insideZoom(at, 3).fov === 40
  && I.insideZoom(at, 0).fov === 75);
ok('turn: the arrow keys, round the back and never past straight up', I.insideTurn(at, -10, 0).yaw === 350 && I.insideTurn({ yaw: 355, pitch: 80, fov: 75 }, 10, 10).yaw === 5
  && I.insideTurn({ yaw: 355, pitch: 80, fov: 75 }, 10, 10).pitch === 85);
ok('angle and facing: whole degrees, 0 to 359, from where it starts', I.insideAngle(89.5) === 90 && I.insideAngle(359.6) === 0 && I.insideAngle(-90) === 270
  && I.insideFacing(120, 90) === 30 && I.insideFacing(10, 350) === 20 && I.insideFacing(270, 0) === 270);
ok('facing: in words', I.insideFacingLine(0) === 'Facing the front' && I.insideFacingLine(180) === 'Facing the back' && I.insideFacingLine(90) === 'Turned 90° right'
  && I.insideFacingLine(270) === 'Turned 90° left' && I.insideFacingLine(359) === 'Turned 1° left' && I.insideFacingLine(360) === 'Facing the front');
let f = I.insideFocal(90, 800, 400);
ok('focal: the view\'s width across its shorter side, the longer side wider', near(f.y, 1) && near(f.x, 2) && near(I.insideFocal(90, 400, 800).x, 1)
  && near(I.insideFocal(90, 400, 800).y, 2) && near(I.insideFocal(90, 0, 0).x, 1), f);
const c = I.insideCrop({ yaw: 0, pitch: 0, fov: 90 }, 800, 800, 4096, 2048);
ok('flat: the part of the photo the view covers, round its middle', near(c.w, 1024) && near(c.h, 1024) && near(c.x, 2048 - 512) && near(c.y, 512), c);
const back = I.insideCrop({ yaw: 180, pitch: 0, fov: 90 }, 800, 800, 4096, 2048);
ok('flat: behind, it runs past the right edge and carries on from the left', near(back.x, 4096 - 512), back);
ok('a 360° photo: twice as wide as it is tall, and big enough', I.panoramaProblem(5376, 2688) === null && I.panoramaProblem(4000, 2000) === null
  && I.panoramaProblem(4032, 3024) === 'notPanorama' && I.panoramaProblem(3840, 1920) === 'tooSmall' && I.panoramaProblem(4096, 2070) === 'notPanorama'
  && I.panoramaProblem(0, 0) === 'notPanorama');

// the drawing programs: the website's, and the apps' in their own words, the same sums
const shaderOf = (text) => (text.replace(/\s+/g, ' ').match(/atan2?\(d\.x, ?-d\.z\)/) ? 'round' : '') + (text.includes('0.5-asin(clamp(d.y,-1.0,1.0))') || text.includes('0.5 - asin(clamp(d.y, -1.0, 1.0))') ? '+up' : '');
const web = read('web/src/app/shared/inside-view.ts');
const ios = read('ios/Tyrebiter/Sources/InsideView.swift');
const android = read('android/app/src/main/java/au/com/tyrebiter/app/ui/Inside.kt');
ok('programs: the website\'s and Android\'s are word for word', (() => {
  const w = /const FRAGMENT = `([\s\S]*?)`;/.exec(web)?.[1];
  const a = /INSIDE_FRAGMENT = """([\s\S]*?)"""/.exec(android)?.[1];
  return !!w && w === a;
})());
ok('programs: the iPhone\'s turns and looks up the same way', [web, ios, android].every((t) => shaderOf(t) === 'round+up')
  && ios.includes('d.y * cp - d.z * sp, d.y * sp + d.z * cp') && ios.includes('d.x * cy - d.z * sy, d.y, d.x * sy + d.z * cy')
  && web.includes('d.y*cp-d.z*sp,d.y*sp+d.z*cp') && web.includes('d.x*cy-d.z*sy,d.y,d.x*sy+d.z*cy'));
ok('programs: the photo\'s width wraps round, its height doesn\'t', web.includes('gl.TEXTURE_WRAP_S, gl.REPEAT') && web.includes('gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE')
  && ios.includes('s_address::repeat, t_address::clamp_to_edge') && android.includes('GL_TEXTURE_WRAP_S, GLES20.GL_REPEAT'));
// the sums the programs make, worked out here as they do it: straight ahead is the photo's middle, right a quarter on
const uv = (look, x, y, w, h) => {
  const ff = I.insideFocal(look.fov, w, h);
  let v = [x * ff.x, y * ff.y, -1];
  const n = Math.hypot(...v); v = v.map((k) => k / n);
  const p = (look.pitch * Math.PI) / 180, q = (look.yaw * Math.PI) / 180;
  v = [v[0], v[1] * Math.cos(p) - v[2] * Math.sin(p), v[1] * Math.sin(p) + v[2] * Math.cos(p)];
  v = [v[0] * Math.cos(q) - v[2] * Math.sin(q), v[1], v[0] * Math.sin(q) + v[2] * Math.cos(q)];
  return [0.5 + Math.atan2(v[0], -v[2]) / (2 * Math.PI), 0.5 - Math.asin(Math.max(-1, Math.min(1, v[1]))) / Math.PI];
};
ok('programs: straight ahead is the photo\'s middle; turned right a quarter on; looking up nearer its top',
  JSON.stringify(uv(at, 0, 0, 800, 600).map((k) => +k.toFixed(6))) === '[0.5,0.5]' && near(uv({ ...at, yaw: 90 }, 0, 0, 800, 600)[0], 0.75)
  && near(uv({ ...at, pitch: 45 }, 0, 0, 800, 600)[1], 0.25) && uv(at, 1, 0, 800, 600)[0] > 0.5 && uv(at, 0, 1, 800, 600)[1] < 0.5);

// the words
const all = JSON.stringify([I.INSIDES_PAGE, I.INSIDE_VIEW, I.INSIDE_WORDS], (_, v) => (typeof v === 'function' ? v('x', 1).toString() : v));
ok('words: never "vehicle", never a promise of views or a sale', !/\bvehicles?\b/i.test(all) && !/guarantee|will sell|more buyers|more views/i.test(all));
ok('words: nobody in it, and nothing personal', I.INSIDES_PAGE.how.some((h) => h.includes("so nobody's in it")) && I.INSIDES_PAGE.how.some((h) => h.includes('anything personal'))
  && I.INSIDES_PAGE.how.some((h) => h.includes('number plate')));
ok('words: it shows once there\'s a spin of the outside, as the reference site\'s does', I.INSIDES_PAGE.needsSpin.includes('360° spin of the outside')
  && I.INSIDES_PAGE.savedNoSpin.includes('once the listing has a 360° spin of the outside') && SPINS_PAGE.rules.some((r) => r.includes('one 360° photo of its inside')));
ok('words: a line on the page', I.insideLine({ made_at: '2026-12-25T02:00:00Z', by: 'Sam Spinner' }) === 'A 360° photo, added on 25 December 2026 by Sam Spinner'
  && I.insideLine({ made_at: '2026-12-25T02:00:00Z', by: null }) === 'A 360° photo, added on 25 December 2026');
ok('words: the viewer\'s', I.INSIDE_VIEW.insideLabel('2019 Toyota HiLux SR5') === '360° view of the inside of the 2019 Toyota HiLux SR5'
  && I.INSIDE_VIEW.outside === 'Outside' && I.INSIDE_VIEW.inside === 'Inside' && I.INSIDE_VIEW.turnedRight(30) === 'Turned 30° right');

// the team's activity, every action the database keeps
const actions = (sql) => /add constraint store_activity_action_check check \(action in \(([^)]*)\)\)/.exec(sql)?.[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1)) || [];
const before = actions(m111), now = actions(m136);
ok('activity: every action there was, and the inside\'s three', before.length > 20 && before.every((a) => now.includes(a))
  && now.filter((a) => !before.includes(a)).join() === 'inside,inside_again,inside_remove', now);
const line = (action) => activityLine({ who: 'Sue Staff', action, detail: { title: '2019 Toyota HiLux SR5' } });
ok('activity: in words', line('inside') === 'Sue Staff added a 360° photo of the inside to the 2019 Toyota HiLux SR5'
  && line('inside_again') === 'Sue Staff took the 360° photo of the inside of the 2019 Toyota HiLux SR5 again'
  && line('inside_remove') === 'Sue Staff took the 360° photo of the inside off the 2019 Toyota HiLux SR5');

// relist_core: migration 89's, with the inside copied too; spin_ready() decides who can, as for a spin
const relist = (sql) => /create or replace function public\.relist_core\(p_lot bigint\)[\s\S]*?end \$\$;/.exec(sql)?.[0] || '';
ok('relist: migration 89\'s, with the inside copied', relist(m136).replace("  perform copy_lot_rows('lot_spin_insides', p_lot, v_new, array[]::text[]);\n", '') === relist(m89)
  && relist(m136).includes("copy_lot_rows('lot_spin_insides'"));
ok('who can: spin_ready()\'s, as for a spin', /function public\.inside_save[\s\S]*?r jsonb := spin_ready\(p_lot\)/.test(m136) && m88.includes('function public.spin_ready(p_lot bigint)'));
ok('who can call what: members save, turn and take off their own; the server tidies and names pictures to go',
  m136.includes('grant execute on function public.inside_save(bigint, uuid, int, int, int) to authenticated, service_role;')
  && m136.includes('revoke all on function public.insides_prune() from public, anon, authenticated;')
  && m136.includes('revoke all on function public.inside_gone(uuid) from public, anon, authenticated;')
  && m136.includes('grant select (lot_id, key, width, height, heading, made_at) on public.lot_spin_insides to anon, authenticated;'));

// the database's refusals, in its own words
const raised = [...m136.matchAll(/raise exception 'spin:([^']*(?:''[^']*)*)'/g)].map((x) => x[1].replace(/''/g, "'"));
ok('refusals: each is a sentence a business can act on', raised.length >= 7 && raised.every((t) => t.length > 10 && !/\bvehicles?\b/i.test(t)), raised);
ok('refusals: the database\'s words, as they are', errorWords('spin:that listing has no 360° photo of the inside').text === 'That listing has no 360° photo of the inside.');

// shared with the API and the apps
const api = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
const app = JSON.parse(read('ios/Tyrebiter/Resources/shared.json'));
ok('shared: the API has the sizes and its words', api.insides?.limits?.width === L.width && api.insides.limits.smallBytes === L.smallBytes && api.insides.words.noHeading === I.INSIDE_WORDS.noHeading);
ok('shared: the apps have the viewer\'s words beside the spin\'s, and its rules', app.words.spins.insideTag === '360° inside' && app.words.spins.tag === '360°'
  && app.words.spins.insideLabel === '360° view of the inside of the {title}' && app.words.spins.turnedLeft === 'Turned {deg}° left'
  && JSON.stringify(app.words.insides) === JSON.stringify({ fovStart: L.fovStart, fovMin: L.fovMin, fovMax: L.fovMax, pitchMax: L.pitchMax }));

console.log(`insides: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
