// A map on each business's page and its listings (build 16; migration 166; src/lib/storeMap.ts; docs/legal-basis.md section
// 120). The business puts its own pin on; the map is ours, drawn by our own API from OpenStreetMap's data. This holds the
// limits and refusals to the migration's, the sums the pin's moved by, what a listing kept somewhere else says, that no page
// or app ever loads a map from anyone else, that OpenStreetMap's credited wherever one shows, the job that makes each map to
// what the API reads, and the legal copy.
import fs from 'node:fs';
import path from 'node:path';
import * as M from '../../src/lib/storeMap.ts';
import { storeError, STORE_PERKS } from '../../src/lib/stores.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { activityLine } from '../../src/lib/teamWords.ts';
import { STAFF_ACTIONS } from '../../src/lib/staffRoles.ts';
import { STORES_ADMIN } from '../../src/lib/staffWords.ts';
import { businessJsonLd } from '../../src/lib/seo.ts';
import { contentSecurityPolicy } from '../../src/lib/webSecurity.ts';
import { LEGAL_DOCS } from '../../src/content/marketplace.ts';
import { BUILDS, SCHEMA, SIZE, mapName, mapsIn, newestBuild, oldMaps } from '../../scripts/map-data.mjs';
import { fnText, migration, migrations, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { file, sql } = migration('000166_store_pins');

// ---------- the limits and refusals, the database's ----------
same('limits: how far from its suburb a pin can be', JSON.parse(/select '(\{[^']*\})'::jsonb/.exec(fnText(sql, 'store_pin_limits'))[1]), M.PIN_LIMITS);
ok('limits: a pin is kept to five decimal places, about a metre, as it\'s sent', /lat numeric\(7, 5\)/.test(sql) && /lng numeric\(8, 5\)/.test(sql)
  && JSON.stringify(M.pinKept({ lat: -27.123456789, lng: 153.987654321 })) === '{"lat":-27.12346,"lng":153.98765}');
const put = fnText(sql, 'store_pin_put');
const raised = [...`${put}${fnText(sql, 'admin_store_pin_off')}`.matchAll(/raise exception '((?:bad_pin|store_pin):(?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
same('refusals: these four', raised.length, 4);
same('refusals: the store form\'s, word for word', raised.filter((x) => x.startsWith('bad_pin:')).map((x) => storeError(x.replaceAll('%', 'Yatala'))), [M.PIN_ERRORS.shape, M.PIN_ERRORS.address, M.PIN_ERRORS.far('Yatala')]);
same('refusals: our team\'s, passed through in words', errorWords(raised.find((x) => x.startsWith('store_pin:'))).text, M.PIN_ERRORS.none);
// changed where they stand: each found once, and nothing after writes them out again without it
const patched = [...sql.matchAll(/^ {4}\['public\.(\w+)\([^)]*\)', /gm)].map((m) => m[1]);
same('copies: these two are changed where they stand', patched, ['store_save', 'lot_seller_card']);
const later = writtenAgain(patched, file).filter((f) => !/store_pin/.test(read(`supabase/migrations/${f}`)));
ok('copies: nothing after migration 166 writes them out again without the pin', later.length === 0, later.join(', '));
// the business's activity list: everything it could keep before, and a pin taken off
const kinds = (f) => /store_activity_action_check check \(action in \(([\s\S]*?)\)\)/.exec(read(`supabase/migrations/${f}`))[1].match(/'(\w+)'/g).map((x) => x.slice(1, -1));
const lists = migrations.filter((f) => /store_activity_action_check check/.test(read(`supabase/migrations/${f}`)));
const at = lists.indexOf(file);
same('activity: every kind the list before had, and this one', kinds(file).sort(), [...kinds(lists[at - 1]), 'pin_off'].sort());
same('activity: said as ours, never which of us', activityLine({ who: 'Ada', action: 'pin_off', detail: { tyrebiter: true } }), 'Tyrebiter took your pin off the map');

// ---------- the pictures ----------
ok('steps: the closest first, each said in words, and it opens on the streets around', M.MAP_STEPS.length === M.MAP_WORDS.steps.length && M.MAP_STEPS.every((z, i) => i === 0 || z < M.MAP_STEPS[i - 1])
  && M.MAP_START === 1 && /streets/.test(M.MAP_WORDS.steps[M.MAP_START]));
ok('steps: within what the pin\'s own map can show', M.MAP_STEPS.every((z) => z >= M.PIN_ZOOM.min && z <= M.PIN_ZOOM.max) && [M.PIN_ZOOM.number, M.PIN_ZOOM.street, M.PIN_ZOOM.suburb].every((z) => z > M.PIN_ZOOM.min && z < M.PIN_ZOOM.max));
same('a pin as every maps app reads it', [M.pinText({ lat: -27.74212, lng: 153.2 }), M.directionsHref({ lat: -27.74212, lng: 153.2 }), M.placeHref({ lat: -27.74212, lng: 153.2 })],
  ['-27.74212,153.20000', 'https://www.google.com/maps/dir/?api=1&destination=-27.74212%2C153.20000', 'https://www.google.com/maps/search/?api=1&query=-27.74212%2C153.20000']);
const yatala = { suburb: 'Yatala', state: 'QLD' };
same('a listing kept at the business says nothing, whatever its letters', [M.elsewhereLine({ suburb: ' yatala ', state: 'qld' }, yatala), M.elsewhereLine({ suburb: null, state: 'QLD' }, yatala)], ['', '']);
same('one kept anywhere else says where', M.elsewhereLine({ suburb: 'Wacol', state: 'QLD' }, yatala), 'This listing is in Wacol, QLD, not at this address. Ask them where you can see it.');
ok('and the same suburb\'s name in another state is somewhere else', M.elsewhereLine({ suburb: 'Yatala', state: 'NSW' }, yatala).startsWith('This listing is in Yatala, NSW'));

// ---------- moving the pin ----------
same('an address is the same however it\'s typed, and none until it\'s all there', [M.pinAddress({ street: ' 3  Peachey  RD ', suburb: 'Yatala', state: 'QLD', postcode: '4207' }), M.pinAddress({ street: '3 Peachey Rd', suburb: 'Yatala', state: 'QLD' })],
  ['3 peachey rd|yatala|qld|4207', '']);
const middle = { lat: -27.75, lng: 153.22 };
const moved = M.dragged(middle, 100, -60, 17);
ok('dragged right and up, the middle goes west and south', moved.lng < middle.lng && moved.lat < middle.lat, JSON.stringify(moved));
const back = M.dragged(moved, -100, 60, 17);
ok('and back again, it\'s where it was', Math.abs(back.lat - middle.lat) < 1e-9 && Math.abs(back.lng - middle.lng) < 1e-9, JSON.stringify(back));
const drawn = M.drawnAt({ ...middle, zoom: 17 }, moved, 17);
ok('the old picture sits where it was dragged to until the new one comes', Math.abs(drawn.x - 100) < 1e-6 && Math.abs(drawn.y + 60) < 1e-6 && drawn.scale === 1, JSON.stringify(drawn));
same('and doubles as it comes one step closer', M.drawnAt({ ...middle, zoom: 16 }, middle, 17).scale, 2);
ok('nowhere near a pole: a street is about 100 metres in 90 points at the closest number', Math.abs((M.dragged(middle, 0, 90, 17).lat - middle.lat) * 111320 - 95) < 10, String((M.dragged(middle, 0, 90, 17).lat - middle.lat) * 111320));

// ---------- never anyone else's map ----------
// where people look at one: our own pictures; a maps company only behind a link somebody presses
const walk = (dir) => fs.readdirSync(new URL(`../../${dir}/`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const sources = ['web/src', 'src/lib', 'src/content', 'ios/Tyrebiter/Sources', 'ios/TyrebiterKit/Sources', 'android/app/src/main/java'].flatMap(walk).filter((f) => /\.(ts|tsx|html|css|swift|kt)$/.test(f) && !f.endsWith('.spec.ts'));
const strangers = /tile\.openstreetmap|maps\.googleapis|maps\.gstatic|api\.mapbox|api\.maptiler|tiles\.stadiamaps|api\.protomaps|build\.protomaps|maps\/embed|staticmap|cdn\.apple-mapkit|MKMapView|MKMapSnapshotter|MKLookAround|MapCameraPosition|MKCoordinateRegion|com\.google\.android\.gms\.maps|maplibre|leaflet/i;
const theirs = sources.filter((f) => strangers.test(read(f)));
ok('no page or app loads a map from a map company', theirs.length === 0, theirs.join(', '));
const links = sources.filter((f) => /\bgoogle\.[a-z]+\/maps\b|\bmaps\.apple\b/.test(read(f)));
same('Google Maps is a link, the website\'s and the Android app\'s, each made in one place', links.sort(), ['android/app/src/main/java/au/com/tyrebiter/app/data/StoreMap.kt', 'src/lib/storeMap.ts']);
same('and the iPhone app only hands Apple Maps the place', sources.filter((f) => f.endsWith('.swift') && /import MapKit/.test(read(f))), ['ios/Tyrebiter/Sources/StoreMapView.swift']);
ok('and the website\'s security policy lets no picture in from one', !/google|apple|openstreetmap|protomaps|https:\s|https:;/.test(contentSecurityPolicy([], { https: true }).split(';').find((x) => x.trim().startsWith('img-src')) ?? 'missing'));
// OpenStreetMap's credit, linked, beside every map: the website's two, and both apps'
for (const f of ['web/src/app/shared/store-map.ts', 'web/src/app/shared/pin-editor.ts', 'ios/Tyrebiter/Sources/StoreMapView.swift', 'android/app/src/main/java/au/com/tyrebiter/app/ui/StoreMap.kt']) {
  ok(`the credit: ${path.basename(f)}`, /creditHref/.test(read(f)) && /\.credit\b|\["credit"\]/.test(read(f)));
}
same('the credit: as OpenStreetMap asks', [M.MAP_WORDS.credit, M.MAP_WORDS.creditHref], ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright']);
const csproj = read('api/src/Tyrebiter.Api/Tyrebiter.Api.csproj');
ok('the lettering on it goes with its licence', /SIL OPEN FONT LICENSE Version 1\.1/i.test(read('api/src/Tyrebiter.Api/Maps/PlusJakartaSans-OFL.txt')) && /PlusJakartaSans-OFL\.txt/.test(csproj));

// ---------- each map, made and read ----------
ok('the map\'s name is the one the API reads', new RegExp(/\[GeneratedRegex\(@"(\^australia-[^"]+)\\z"\)\]/.exec(read('api/src/Tyrebiter.Api/Maps/MapFile.cs'))[1] + '$').test(mapName('20261228')));
same('the newest it can draw, never a newer kind or a file that isn\'t one', [
  newestBuild([{ key: '20261227.pmtiles', version: '4.15.2' }, { key: '20261228.pmtiles', version: '4.15.2' }, { key: '20261229.pmtiles', version: '5.0.0' }, { key: 'notes.txt', version: '4.0.0' }]), newestBuild([]), newestBuild({ no: 1 })], ['20261228', null, null]);
const names = ['gs://b/australia.json', 'gs://b/australia-20260702.pmtiles', 'gs://b/australia-20261002.pmtiles ', 'gs://b/australia-20260402.pmtiles', ''];
same('what\'s in the bucket, the oldest first', mapsIn(names), ['australia-20260402.pmtiles', 'australia-20260702.pmtiles', 'australia-20261002.pmtiles']);
same('and what goes once a new one\'s there: all but the last before it', [oldMaps(names, 'australia-20270102.pmtiles'), oldMaps(names.slice(0, 2), 'australia-20270102.pmtiles')], [['australia-20260402.pmtiles', 'australia-20260702.pmtiles'], []]);
ok('sizes: Australia is about 2.2 GB', SIZE.least < 2.2e9 && SIZE.most > 2.2e9 && SCHEMA === 4 && BUILDS.startsWith('https://build-metadata.protomaps.dev/'));
const job = read('.github/workflows/map-data.yml'), tf = read('infra/maps.tf');
ok('the job: nothing until it\'s set up, only from main, checked before it\'s put in place', /if: vars\.MAPS_BUCKET != ''/.test(job) && /map-data\.yml@refs\/heads\/main/.test(tf) && job.indexOf('verify') < job.indexOf('gcloud storage cp')
  && job.indexOf('--no-clobber') < job.lastIndexOf('gs://$BUCKET/australia.json'));
ok('the bucket: private, and the API\'s to read', /public_access_prevention\s+=\s+"enforced"/.test(tf) && /roles\/storage\.objectViewer/.test(tf) && /"Maps__Bucket"/.test(read('infra/run.tf')) && /MAPS_BUCKET/.test(read('infra/outputs.tf')));
const region = JSON.parse(read('infra/map-region.geojson'));
const rings = (region.type === 'FeatureCollection' ? region.features.map((f) => f.geometry) : [region.geometry ?? region]).flatMap((g) => (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]).map((p) => p[0]));
const inside = ([lng, lat]) => rings.some((r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > lat) !== (r[j][1] > lat) && lng < ((r[j][0] - r[i][0]) * (lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; });
for (const [name, at] of [['Brisbane', [153.03, -27.47]], ['Hobart', [147.33, -42.88]], ['Perth', [115.86, -31.95]], ['Darwin', [130.84, -12.46]], ['Thursday Island', [142.22, -10.58]], ['Norfolk Island', [167.96, -29.03]], ['Christmas Island', [105.68, -10.42]], ['Lord Howe Island', [159.08, -31.55]]]) {
  ok(`the map has ${name} on it`, inside(at));
}
ok('and never New Zealand', !inside([174.76, -36.85]) && !inside([172.64, -43.53]));
// a picture's address is only ever ours, and only its own shape's asked for
ok('the API draws only the four steps in two looks, at an address that changes with the pin and the map', /\[GeneratedRegex\(@"\^\(\[0-9a-f\]\{12\}\)-\(\[0-9\]\)-\(light\|dark\)\\\.webp\\z"\)\]/.test(read('api/src/Tyrebiter.Api/Maps/StoreMaps.cs')));
ok('the image is asked whether it can draw before it\'s used', /tyrebiter-api draw-check/.test(read('.github/workflows/rebuild.yml')));

// ---------- the words ----------
const legal = (d) => [LEGAL_DOCS[d].content].flat(9).join('\n');
const terms = legal('terms'), seller = legal('seller-terms'), help = legal('help'), privacy = legal('privacy');
ok('terms: the business puts the pin there, not us, and a listing may be somewhere else', /The business puts the pin there, not us/.test(terms) && /a listing in another suburb says so beside the map/.test(terms) && /drawn from OpenStreetMap’s/.test(terms));
ok('seller terms: put it where buyers can really find you, we can take it off saying why, and it goes with the address', /Put the pin where buyers can really find you: a wrong one would mislead them, and we can take it off, telling you why/.test(seller)
  && /comes off by itself when your address changes/.test(seller) && /Leave it off if you work from home/.test(seller));
ok('Help: how, in the page\'s own words', /How do I put my business on the map\?/.test(help) && help.includes(`press ${M.PIN_PAGE.put}`) && /included with every store/.test(help));
ok('Privacy: whose map it is, and what a link tells anyone', /looking at one tells no map company anything about you/.test(privacy) && /never where you are/.test(privacy) && /its pin if you put it on the map/.test(privacy));
ok('every store has it: it\'s among what a store comes with', STORE_PERKS.some((p) => /pin on a map/.test(p)));
ok('staff: sales and safety take one off, saying why', JSON.stringify(STAFF_ACTIONS['store-pin-off']) === JSON.stringify(['sales', 'safety']) && !!STORES_ADMIN.pinOff && !!STORES_ADMIN.pinOffWhy);
const spoken = JSON.stringify([M.MAP_WORDS, M.PIN_PAGE, M.PIN_SAID, M.PIN_ERRORS], (_, v) => (typeof v === 'function' ? v('Yatala') : v));
ok('words: plain ones', !/vehicle|geolocat|co-?ordinate|latitude|zoom|tile\b/i.test(spoken), spoken.match(/vehicle|geolocat|co-?ordinate|latitude|zoom|tile\b/i)?.[0]);
// search engines hear where it is only from its own pin
const about = { name: 'A', slug: 'a', suburb: 'Yatala', state: 'QLD' };
ok('search engines: where it is, from its pin and nothing else', JSON.stringify(businessJsonLd({ ...about, lat: -27.5, lng: 153.1 }, 'https://tyrebiter.com.au')).includes('"geo":{"@type":"GeoCoordinates","latitude":-27.5,"longitude":153.1}')
  && !JSON.stringify(businessJsonLd(about, 'https://tyrebiter.com.au')).includes('Geo'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
