// Hotspots on 360° spins and the background blur (migration 144; src/lib/spinSpots.ts, spinBlur.ts and insides.ts):
// the limits word for word with the database's, where a hotspot sits on each picture and inside (the apps' sums are held
// to the same answers by app.json), placing one, its checks in the database's words, finding what's listed for the blur,
// the team's activity, the copies of the functions migration 144 changes, and the words.
import fs from 'fs';
import * as S from '../../src/lib/spinSpots.ts';
import * as B from '../../src/lib/spinBlur.ts';
import * as I from '../../src/lib/insides.ts';
import { STORE_WORDS_WHERE, LISTING_WORDS } from '../../src/lib/listingWords.ts';
import { activityLine } from '../../src/lib/teamWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const mig = (n) => read(MIG + files.find((f) => f.includes(n)));
const m88 = mig('000088_spins'), m98 = mig('000098_automatic_checks'), m136 = mig('000136_spin_insides'), m139 = mig('000139_online_shops'), m144 = mig('000144_spin_hotspots');
const fn = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  return start < 0 ? '' : sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6)) + 3);
};
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

// the limits, the database's own
const lim = JSON.parse(/spot_limits\(\) returns jsonb[\s\S]*?select '([^']+)'::jsonb/.exec(m144)?.[1] || '{}');
const L = S.SPOT_LIMITS;
ok('limits: spot_limits() is SPOT_LIMITS', lim.max === L.max && lim.label_min === L.labelMin && lim.label_max === L.labelMax && lim.note_max === L.noteMax
  && lim.points === L.points && lim.reach === L.reach && lim.pitch_max === L.pitchMax && L.pitchMax === I.INSIDE_LIMITS.pitchMax, lim);
ok('limits: the table holds them too', m144.includes('check (char_length(label) between 2 and 60)') && m144.includes('check (note is null or char_length(note) between 1 and 300)')
  && m144.includes('pitch between -85 and 85') && m144.includes("check (kind in ('feature', 'damage'))"));
ok('kinds: a feature or wear and damage, each its own colour (the design\'s own tokens)', S.SPOT_KIND_KEYS.join() === 'feature,damage' && S.SPOT_KINDS.feature.colour === 'blue'
  && S.SPOT_KINDS.damage.colour === 'urgent' && S.SPOT_KINDS.damage.name === 'Wear or damage' && read('web/src/styles.css').includes('--urgent:#C2410C'));

// the shorter way round, and where an outside one is on each picture
ok('offset: the shorter way round, never more than half', S.spotOffset(30, 32, 36) === 2 && S.spotOffset(30, 2, 36) === 8 && S.spotOffset(2, 30, 36) === -8
  && S.spotOffset(0, 18, 36) === 18 && S.spotOffset(0, 19, 36) === -17 && S.spotOffset(71, 0, 72) === 1 && S.spotOffset(1, 2, 0) === 0);
const tow = { frame: 30, track: [{ d: -2, x: 0.4, y: 0.6 }, { d: 0, x: 0.5, y: 0.55 }, { d: 2, x: 0.6123, y: 0.5 }] };
ok('at: on each picture it was placed on', JSON.stringify(S.spotAt(tow, 30, 36)) === '{"x":0.5,"y":0.55}' && JSON.stringify(S.spotAt(tow, 28, 36)) === '{"x":0.4,"y":0.6}');
ok('at: in a straight line between them', JSON.stringify(S.spotAt(tow, 29, 36)) === '{"x":0.45,"y":0.575}' && S.spotAt(tow, 31, 36)?.y === 0.525);
ok('at: not past either end of where it was followed', S.spotAt(tow, 33, 36) === null && S.spotAt(tow, 27, 36) === null && S.spotAt(tow, 12, 36) === null);
ok('at: round past the first picture', JSON.stringify(S.spotAt({ frame: 35, track: [{ d: 0, x: 0.2, y: 0.3 }, { d: 3, x: 0.5, y: 0.3 }] }, 1, 36)) === '{"x":0.4,"y":0.3}');
ok('at: one placed once is only on its own picture', S.spotAt({ frame: 0, track: [{ d: 0, x: 0.5, y: 0.5 }] }, 1, 12) === null
  && S.spotAt({ frame: 0, track: [{ d: 0, x: 0.5, y: 0.5 }] }, 0, 12)?.x === 0.5);
ok('at: its places in any order', JSON.stringify(S.spotAt({ frame: 4, track: [{ d: 3, x: 0.2, y: 0.2 }, { d: 0, x: 0.8, y: 0.8 }] }, 6, 24)) === '{"x":0.4,"y":0.4}');
ok('at: nothing without a place or pictures', S.spotAt({ frame: null, track: tow.track }, 30, 36) === null && S.spotAt({ frame: 0, track: [] }, 0, 36) === null
  && S.spotAt(tow, 30, 0) === null);

// placing one as it's tapped
let d = S.spotPlace({ frame: null, track: [] }, 40, 0.51234, 1.2, 36);
ok('place: the first tap places it (its picture round the spin, on the picture)', d !== 'far' && d !== 'full' && d.frame === 4 && JSON.stringify(d.track) === '[{"d":0,"x":0.5123,"y":1}]', d);
d = S.spotPlace({ frame: 30, track: [{ d: 0, x: 0.5, y: 0.5 }] }, 32, 0.6, 0.5, 36);
ok('place: a tap on another picture follows it round', d !== 'far' && d !== 'full' && d.track.map((p) => p.d).join() === '0,2', d);
d = S.spotPlace({ frame: 30, track: [{ d: 0, x: 0.5, y: 0.5 }, { d: 2, x: 0.6, y: 0.5 }] }, 32, 0.7, 0.4, 36);
ok('place: tapped again on that picture, it moves', d !== 'far' && d !== 'full' && d.track.length === 2 && d.track[1].x === 0.7, d);
ok('place: never more than a quarter of the way round', S.spotPlace({ frame: 30, track: [{ d: 0, x: 0.5, y: 0.5 }] }, 4, 0.5, 0.5, 36) === 'far'
  && S.spotPlace({ frame: 30, track: [{ d: 0, x: 0.5, y: 0.5 }] }, 3, 0.5, 0.5, 36) !== 'far' && S.spotReach(36) === 9 && S.spotReach(72) === 18 && S.spotReach(12) === 3);
const five = [-4, -2, 0, 2, 4].map((dd) => ({ d: dd, x: 0.5, y: 0.5 }));
ok('place: on 5 pictures at most, but one of those can move', S.spotPlace({ frame: 10, track: five }, 11, 0.5, 0.5, 36) === 'full'
  && S.spotPlace({ frame: 10, track: five }, 12, 0.1, 0.5, 36) !== 'full');

// its checks, in the database's words (the page says them first)
const said = (s) => errorWords(`spin:${s}`).text;
const raised = [...fn(m144, 'spin_spot_save').matchAll(/raise exception 'spin:([^']*(?:''[^']*)*)'/g)].map((x) => x[1].replace(/''/g, "'"));
ok('checks: the kind, what it shows and more about it, word for word with the database', S.SPOT_ERRORS.kind === said(raised.find((t) => t.includes('feature, or wear')))
  && S.SPOT_ERRORS.label === said('say what the hotspot shows') && raised.includes('say what the hotspot shows')
  && S.SPOT_ERRORS.labelLong === said('keep what the hotspot shows to 60 characters') && raised.includes('keep what the hotspot shows to % characters')
  && S.SPOT_ERRORS.noteLong === said('keep more about it to 300 characters') && raised.includes('keep more about it to % characters'), raised);
ok('checks: no contact details, word for word', S.SPOT_ERRORS.contact === said(raised.find((t) => t.startsWith('leave phone numbers'))));
ok('checks: a video is a YouTube video\'s id, word for word, as a listing\'s is kept', S.SPOT_ERRORS.video === said("that isn't a YouTube video")
  && raised.includes("that isn't a YouTube video") && m144.includes("constraint lot_spin_spots_video check (video is null or video ~ '^[A-Za-z0-9_-]{11}$')")
  && m144.includes("v_video !~ '^[A-Za-z0-9_-]{11}$'"));
ok('checks: a business never says its buyers have no rights, at its own place', STORE_WORDS_WHERE.spot === 'a hotspot' && m144.includes(`store_rights_words('${STORE_WORDS_WHERE.spot}')`)
  && S.SPOT_ERRORS.rights === LISTING_WORDS.storeRights('a hotspot')
  && said(`leave out of a hotspot anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: your buyers' rights under the Australian Consumer Law apply whatever you write. "No refunds for change of mind" is fine`) === S.SPOT_ERRORS.rights);
const form = (o) => ({ kind: 'feature', label: 'Tow bar', note: '', ...o });
ok('checks: in order', S.spotProblem(form({})) === null && S.spotProblem(form({ kind: 'good' })) === S.SPOT_ERRORS.kind && S.spotProblem(form({ label: ' x ' })) === S.SPOT_ERRORS.label
  && S.spotProblem(form({ label: 'x'.repeat(61) })) === S.SPOT_ERRORS.labelLong && S.spotProblem(form({ note: 'y'.repeat(301) })) === S.SPOT_ERRORS.noteLong
  && S.spotProblem(form({ note: 'Call 0412 345 678' })) === S.SPOT_ERRORS.contact && S.spotProblem(form({ note: 'Sold as is' })) === S.SPOT_ERRORS.rights
  && S.spotProblem(form({ note: 'No refunds for change of mind' })) === null && S.spotProblem(form({ label: '  Tow   bar  ' })) === null);
ok('refusals: each a sentence a business can act on', raised.length >= 12 && raised.filter((t) => t !== '%').every((t) => t.length > 10 && !/\bvehicles?\b/i.test(t)), raised);

// the inside: where a point on the photo shows in the view, and the other way round
const at = { yaw: 0, pitch: 0, fov: 75 };
ok('project: straight ahead is the middle of the view', JSON.stringify(I.insideProject(0, 0, at, 800, 600)) === '{"x":400,"y":300}');
ok('project: to the right and up shows right and up; behind or off the side, not at all', I.insideProject(30, 10, at, 800, 600).x > 400 && I.insideProject(30, 10, at, 800, 600).y < 300
  && I.insideProject(180, 0, at, 800, 600) === null && I.insideProject(90, 0, at, 800, 600) === null && I.insideProject(0, 0, at, 0, 0) === null);
ok('project: turned to face it, it\'s in the middle', JSON.stringify(I.insideProject(330, -20, { yaw: 330, pitch: -20, fov: 60 }, 390, 700)) === '{"x":195,"y":350}');
for (const [x, y, look, w, h] of [[400, 300, at, 800, 600], [100, 500, { yaw: 250, pitch: 30, fov: 90 }, 800, 600], [380, 20, { yaw: 10, pitch: -50, fov: 60 }, 390, 700],
  [600, 400, { yaw: 359, pitch: 0, fov: 40 }, 1200, 800]]) {
  const aim = I.insideAim(x, y, look, w, h);
  const back = I.insideProject(aim.yaw, aim.pitch, look, w, h);
  ok(`aim: a tap and where it shows again are the same place (${x}, ${y})`, back && near(back.x, x, 2) && near(back.y, y, 2) && aim.yaw >= 0 && aim.yaw < 360, [aim, back]);
}
const tenth = (v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9;
ok('aim: to a tenth of a degree, never past 85 up or down', I.insideAim(400, 250, { yaw: 0, pitch: 85, fov: 40 }, 800, 600).pitch === 85
  && I.insideAim(400, 350, { yaw: 0, pitch: -85, fov: 40 }, 800, 600).pitch === -85 && tenth(I.insideAim(123, 77, at, 800, 600).yaw) && tenth(I.insideAim(123, 77, at, 800, 600).pitch));
// the programs' sums, worked out here as the shader does them: a point projected and read back is the same place on the photo
const uv = (look, vx, vy, w, h) => {
  const ff = I.insideFocal(look.fov, w, h);
  let v = [vx * ff.x, vy * ff.y, -1];
  const n = Math.hypot(...v); v = v.map((k) => k / n);
  const p = (look.pitch * Math.PI) / 180, q = (look.yaw * Math.PI) / 180;
  v = [v[0], v[1] * Math.cos(p) - v[2] * Math.sin(p), v[1] * Math.sin(p) + v[2] * Math.cos(p)];
  v = [v[0] * Math.cos(q) - v[2] * Math.sin(q), v[1], v[0] * Math.sin(q) + v[2] * Math.cos(q)];
  return [Math.atan2(v[0], -v[2]) * 180 / Math.PI, Math.asin(Math.max(-1, Math.min(1, v[1]))) * 180 / Math.PI];
};
const lk = { yaw: 300, pitch: -10, fov: 60 };
const pr = I.insideProject(330, -20.5, lk, 390, 700);
const [yy, pp] = uv(lk, (pr.x / 390) * 2 - 1, 1 - (pr.y / 700) * 2, 390, 700);
ok('project: where the drawing program shows that place on the photo', near(((yy % 360) + 360) % 360, 330, 0.05) && near(pp, -20.5, 0.05), [yy, pp]);

// the blur: what's listed in each picture, the pictures sent, every picture's box, and what stays sharp
const f = (name, score, box) => ({ name, score, box });
ok('blur: the vehicle over the middle, not a person or a part of it', JSON.stringify(B.vehicleBox([f('Person', 0.9, [0.4, 0.3, 0.2, 0.6]), f('Wheel', 0.9, [0.3, 0.6, 0.1, 0.2]),
  f('Car', 0.8, [0.1, 0.25, 0.8, 0.55])])) === '{"x":0.1,"y":0.25,"w":0.8,"h":0.55}');
ok('blur: the biggest over the middle, not one off to the side', JSON.stringify(B.vehicleBox([f('Car', 0.9, [0.0, 0.3, 0.2, 0.3]), f('Car', 0.8, [0.25, 0.3, 0.5, 0.4]),
  f('Car', 0.7, [0.35, 0.4, 0.3, 0.2])])) === '{"x":0.25,"y":0.3,"w":0.5,"h":0.4}');
ok('blur: a truck and its trailer found apart, together', JSON.stringify(B.vehicleBox([f('Truck', 0.9, [0.1, 0.2, 0.5, 0.6]), f('Land vehicle', 0.6, [0.4, 0.3, 0.55, 0.45])]))
  === '{"x":0.1,"y":0.2,"w":0.85,"h":0.6}');
ok('blur: something not called a vehicle over the middle when nothing is (a caravan, say)', JSON.stringify(B.vehicleBox([f('Tree', 0.9, [0, 0, 1, 0.5]), f('Box', 0.5, [0.2, 0.3, 0.6, 0.5])]))
  === '{"x":0.2,"y":0.3,"w":0.6,"h":0.5}');
ok('blur: nothing it\'s sure enough of, or over the middle', B.vehicleBox([f('Car', 0.3, [0.1, 0.1, 0.8, 0.8])]) === null && B.vehicleBox([f('Car', 0.9, [0.0, 0.0, 0.2, 0.2])]) === null
  && B.vehicleBox([]) === null);
ok('blur: the pictures sent, evenly round it', B.blurPicks(12).length === 12 && B.blurPicks(36).length === 24 && B.blurPicks(36).slice(0, 4).join() === '0,1,3,4'
  && B.blurPicks(72).slice(0, 3).join() === '0,3,6' && B.blurPicks(0).length === 0 && B.blurPicks(24).length === 24);
const box = (x) => ({ x, y: 0.2, w: 0.5, h: 0.5 });
let boxes = B.spinBoxes([box(0.1), null, box(0.3), box(0.1)], [0, 3, 6, 9], 12);
ok('blur: every picture\'s box, worked out between those found and evened out', boxes?.length === 12 && near(boxes[0].x, 0.1, 0.03) && boxes.every((b) => b.w === 0.5 && b.h === 0.5)
  && boxes[3].x > boxes[0].x && boxes[3].x < boxes[6].x + 0.01, boxes);
ok('blur: not when it was found in fewer than half the pictures sent', B.spinBoxes([box(0.1), null, null, null], [0, 3, 6, 9], 12) === null
  && B.spinBoxes([box(0.1), null], [0, 6], 12)?.length === 12);
ok('blur: what stays sharp: room round it and the ground under it, within the picture', JSON.stringify(B.sharpArea({ x: 0.1, y: 0.25, w: 0.8, h: 0.55 })) === '{"x":0.07,"y":0.21,"w":0.86,"h":0.67}'
  && JSON.stringify(B.sharpArea({ x: 0, y: 0, w: 1, h: 0.95 })) === '{"x":0,"y":0,"w":1,"h":1}');

// the team's activity: every action there was, and the five new ones, in words
const actions = (sql) => /add constraint store_activity_action_check check \(action in \(([^)]*)\)\)/.exec(sql)?.[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1)) || [];
const before = actions(m139), now = actions(m144);
ok('activity: every action there was, and hotspots\' and the blur\'s', before.length > 40 && before.every((a) => now.includes(a))
  && now.filter((a) => !before.includes(a)).join() === 'spot,spot_remove,spin_blur,spin_blur_off,spin_blur_setting', now);
const line = (action, detail) => activityLine({ who: 'Sue Staff', action, detail: { title: '2021 Toyota LandCruiser GXL', label: 'Tow bar', ...detail } });
ok('activity: in words', line('spot', { op: 'add', place: 'outside' }) === 'Sue Staff added the hotspot "Tow bar" to the 360° spin of the 2021 Toyota LandCruiser GXL'
  && line('spot', { op: 'change', place: 'inside' }) === 'Sue Staff changed the hotspot "Tow bar" on the inside of the 2021 Toyota LandCruiser GXL'
  && line('spot_remove', { place: 'outside' }) === 'Sue Staff took the hotspot "Tow bar" off the 360° spin of the 2021 Toyota LandCruiser GXL'
  && line('spin_blur') === 'Sue Staff blurred the background of the 360° spin of the 2021 Toyota LandCruiser GXL'
  && line('spin_blur_off') === 'Sue Staff took the blur off the 360° spin of the 2021 Toyota LandCruiser GXL'
  && line('spin_blur_setting', { on: true }) === 'Sue Staff set new 360° spins to be blurred' && line('spin_blur_setting', { on: false }) === 'Sue Staff set new 360° spins not to be blurred');

// the copies migration 144 makes of earlier functions: each the one it replaces with only its change
const spotsCopy = `  insert into lot_spin_spots (lot_id, place, kind, label, note, photo_id, video, frame, track, yaw, pitch, made_by, made_at)
  select v_new, s.place, s.kind, s.label, s.note,
         (select np.id from lot_photos op join lot_photos np on np.lot_id = v_new and np.path = op.path where op.id = s.photo_id order by np.sort, np.id limit 1),
         s.video, s.frame, s.track, s.yaw, s.pitch, s.made_by, s.made_at
    from lot_spin_spots s where s.lot_id = p_lot order by s.id;
`;
ok('copies: relist_core() is migration 136\'s, with the hotspots copied', fn(m144, 'relist_core').replace(spotsCopy, '') === fn(m136, 'relist_core') && fn(m144, 'relist_core').includes(spotsCopy));
const spotLine = /    'Hotspots on its 360° spin: '[\s\S]*?from lot_spin_spots h where h\.lot_id = p_lot\), ''\),\n/;
ok('copies: screen_listing_doc() is migration 98\'s, with the hotspots before the description', fn(m144, 'screen_listing_doc').replace(spotLine, '') === fn(m98, 'screen_listing_doc')
  && spotLine.test(fn(m144, 'screen_listing_doc')));
ok('copies: spin_save() is migration 88\'s, made again unblurred and naming the old blurred pictures to go',
  fn(m144, 'spin_save').replace('select 1 from lot_spins where key = p_key or blur_key = p_key', 'select 1 from lot_spins where key = p_key')
    .replace(',\n    blur_key = null, blurred_at = null, blurred_by = null;', ';').replace(", 'blur_gone', spin_gone(old.blur_key, old.frames));", ');') === fn(m88, 'spin_save'));
ok('copies: spin_remove() is migration 88\'s, naming its blurred pictures to go', fn(m144, 'spin_remove').replace(", 'blur_gone', spin_gone(old.blur_key, old.frames));", ');') === fn(m88, 'spin_remove'));
ok('copies: spin_gone() is migration 88\'s, for either key', fn(m144, 'spin_gone').replace(' or blur_key = p_key', '') === fn(m88, 'spin_gone'));
ok('copies: dealer_spins() is migration 136\'s, with the blur and the hotspots counted', (() => {
  const a = fn(m144, 'dealer_spins'), b = fn(m136, 'dealer_spins');
  return a.includes("'blur', jsonb_build_object('on', coalesce(p.spin_blur, false), 'set', coalesce((a->'rights') ? 'settings', false))") && a.includes("'blur_key', sp.blur_key")
    && a.replace(", 'spot_limits', spot_limits()", '').replace(/\n    'blur', jsonb_build_object[^\n]*/, '').replace(", 'blur_key', sp.blur_key, 'blurred_at', sp.blurred_at", '')
      .replace(/,\n          'spots', jsonb_build_object\([\s\S]*?'inside'\)\)\) x/, ') x') === b;
})());
ok('who can: hotspots and the blur are spin_ready()\'s, as a spin is; the setting is the owner\'s or a manager\'s', /function public\.spin_spot_save[\s\S]*?r jsonb := spin_ready\(p_lot\)/.test(m144)
  && /function public\.spin_blur_save[\s\S]*?r jsonb := spin_ready\(p_lot\)/.test(m144) && /function public\.spin_blur_default[\s\S]*?dealer_need\('settings'\)/.test(m144));
ok('who can call what: members save and take off their own; the server copies and tidies; our team takes one down',
  m144.includes('grant execute on function public.spin_spot_save(bigint, jsonb) to authenticated, service_role;')
  && m144.includes('revoke all on function public.spot_track_clean(jsonb, int) from public, anon, authenticated;')
  && m144.includes('grant select (id, lot_id, place, kind, label, note, photo_id, video, frame, track, yaw, pitch) on public.lot_spin_spots to anon, authenticated;')
  && m144.includes('grant select (blur_key) on public.lot_spins to anon, authenticated;') && /function public\.admin_spin_spot_off[\s\S]*?if not is_admin\(\)/.test(m144));

// the words
const all = JSON.stringify([S.SPOT_WORDS, S.SPOTS_PAGE, S.SPOT_ERRORS, B.BLUR_WORDS, B.BLUR_PAGE], (_, v) => (typeof v === 'function' ? v('x', 1).toString() : v));
ok('words: never "vehicle", never a promise of views or a sale', !/\bvehicles?\b/i.test(all) && !/guarantee your|will sell|more buyers|more views/i.test(all));
ok('words: wear and damage is never hidden, and Google is named before a picture goes', S.SPOTS_PAGE.rules.some((r) => r.includes('Never hide it'))
  && B.BLUR_PAGE.how.includes('Google Cloud Vision') && B.BLUR_PAGE.how.includes("nothing's kept"));
ok('words: the viewer\'s', S.SPOT_WORDS.dot('Wear or damage', 'Scratch on the rear bumper') === 'Wear or damage: Scratch on the rear bumper' && S.SPOT_WORDS.count(1) === '1 hotspot'
  && S.SPOT_WORDS.count(3) === '3 hotspots' && S.SPOTS_PAGE.open(0) === 'Add hotspots' && S.SPOTS_PAGE.open(2) === 'Hotspots (2)');

// shared with the API and the apps
const api = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
const app = JSON.parse(read('ios/Tyrebiter/Resources/shared.json'));
const cases = JSON.parse(read('tests/fixtures/words/app.json'));
ok('shared: the API has the blur\'s limits and words', api.spinBlur?.limits?.pictures === B.BLUR_LIMITS.pictures && api.spinBlur.limits.site === B.BLUR_LIMITS.site
  && api.spinBlur.words.notReady === B.BLUR_WORDS.notReady);
ok('shared: the apps have each kind and the viewer\'s words', app.words.spots?.kinds?.map((k) => `${k.key}:${k.colour}`).join() === 'feature:blue,damage:urgent'
  && app.words.spots.words.dot === '{kind}: {label}' && app.words.spots.words.count === '{n} hotspots' && app.words.spots.words.one === '1 hotspot');
ok('shared: the apps\' sums are held to these answers', cases.spotAt?.length >= 10 && cases.spotAt.every((x) => JSON.stringify(S.spotAt({ frame: x.frame, track: x.track }, x.at, x.frames)) === JSON.stringify(x.out))
  && cases.insideProject?.every((x) => JSON.stringify(I.insideProject(x.yaw, x.pitch, x.look, x.width, x.height)) === JSON.stringify(x.out))
  && cases.spotOffset?.every((x) => S.spotOffset(x.from, x.at, x.frames) === x.out));

// what members and businesses are told (register section 93): the seller terms say what a hotspot may say and that we take
// one down, and how the blur works; Help says how; Privacy says what goes to Google and that nothing's kept; the
// numbers are the limits'
const { MARKET_SELLER_TERMS, MARKET_HELP, MARKET_PRIVACY } = await import('../../src/content/marketplace.ts');
const sellerTerms = JSON.stringify(MARKET_SELLER_TERMS);
const help = Object.fromEntries(MARKET_HELP.flatMap(([, , qs]) => qs));
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('seller terms: hotspots in their own words, never hiding a fault, and taken down when they break the rules',
  sellerTerms.includes(`up to ${L.max} hotspots on a spin and ${L.max} on its inside`) && sellerTerms.includes('never hides a fault you know of')
  && sellerTerms.includes('never says buyers have no refunds or that it’s sold as is') && sellerTerms.includes('We may take down a hotspot that breaks these rules, and tell you why'));
ok('seller terms: the blur, Google named, drawn on the device, and the plain pictures kept', sellerTerms.includes('blur the background of a spin of the outside')
  && sellerTerms.includes('Google Cloud Vision (see our Privacy Policy)') && sellerTerms.includes('the blur is drawn on your device')
  && sellerTerms.includes('so you can take the blur off at any time') && sellerTerms.includes('we delete their pictures 90 days after the listing ends'));
const spinHelp = help["What's a 360° spin?"] ?? '', addHelp = help['How do I add a 360° spin?'] ?? '';
ok('Help: hotspots and the blur for buyers, and how a business adds them', spinHelp.includes('Some have hotspots: press a dot') && spinHelp.includes('Some have the background blurred')
  && addHelp.includes(`tick ${B.BLUR_PAGE.tick}`) && addHelp.includes(`press ${S.SPOTS_PAGE.open(0)}`) && addHelp.includes(B.BLUR_PAGE.setting)
  && addHelp.includes(B.BLUR_PAGE.off) && addHelp.includes(`up to ${L.max} on the spin and ${L.max} inside`) && addHelp.includes('Google Cloud Vision')
  && !/[<>]/.test(spinHelp + addHelp), addHelp);
ok('Help: the automatic checks look at hotspots too', (help['How do you check listings?'] ?? '').includes("its 360° spin's hotspots too"));
ok("a hotspot's video: in the seller terms, Help and Privacy, playing as a listing's does", sellerTerms.includes('with one of the listing’s photos or a YouTube video of it if you choose')
  && sellerTerms.includes('a hotspot’s video, like a listing’s, is your own or one you’re allowed to use') && addHelp.includes("a YouTube video's link if it helps")
  && spinHelp.includes('some with a photo or a video') && (help['Why does a video play from YouTube?'] ?? '').includes("A hotspot's video on a 360° spin plays the same way")
  && (privacy['Videos'] ?? '').startsWith("A listing's video, and a video on a hotspot of its 360° spin, is on YouTube"));
const blurPrivacy = privacy["Blurring a spin's background"] ?? '';
ok("Privacy: what goes to Google, how much, where, and that nothing's kept", blurPrivacy.includes(`up to ${B.BLUR_LIMITS.pictures} of the spin's pictures (${B.BLUR_LIMITS.side} pixels across at most)`)
  && blurPrivacy.includes('Google Cloud Vision') && blurPrivacy.includes('may process them outside Australia')
  && blurPrivacy.includes("doesn't keep them or use them to train anything") && blurPrivacy.includes("we don't keep the small copies either")
  && blurPrivacy.includes("The blur is drawn on the business's device"), blurPrivacy);
ok('Privacy: Google among the service providers, hotspots collected, and nothing kept', /and Google for blurring a 360° spin's background\) handle information for us/.test(privacy['Who sees what'] ?? '')
  && (privacy['What we collect'] ?? '').includes('their hotspots (what each says, where it is and the photo it shows)')
  && (privacy['How long we keep it'] ?? '').includes('with their hotspots and blurred pictures, are deleted 90 days after the listing ends')
  && (privacy['How long we keep it'] ?? '').includes("The small copies of a spin's pictures sent to blur its background aren't kept either"), 'privacy');

console.log(`spinspots: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
