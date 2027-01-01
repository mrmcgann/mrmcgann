// Keeping on when an answer doesn't come (src/lib/steady.ts; build 24): what counts as no answer, when it's asked for or sent
// again and what's said, how old an old copy is, and that everybody who has a part in it (the API, the edge, the website,
// both apps) goes by the same names, times and words.
// node --experimental-strip-types tests/unit/steady.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import { STEADY, TROUBLE, fromLine, noAnswer, oldBy, pressAgain, pressSaid, saysNothing, statusPageFor, waitBefore } from '../../src/lib/steady.ts';
import { TROUBLE_SCRIPT, troublePage } from '../../src/lib/troublePage.ts';
import { ONCE } from '../../src/lib/errorWords.ts';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 400)}` : ''}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- what counts as no answer
ok('nothing got through, or only somebody between us said so', noAnswer(0) && [502, 503, 504].every((s) => noAnswer(s) && noAnswer(s, null) && noAnswer(s, '<html>') && noAnswer(s, {}) && noAnswer(s, { error: '' })));
ok('our own "not now" is only one when it says to ask again', ['busy', 'stripe_waiting', 'unreached'].every((code) => noAnswer(503, { error: 'Not now.', code }))
  && !noAnswer(503, { error: "Searching with a photo isn't on just now." }) && !noAnswer(503, { error: 'Off.', code: 'off' }));
ok('an answer is an answer', [200, 204, 304, 400, 401, 402, 403, 404, 409, 410, 422, 429, 500, 501].every((s) => !noAnswer(s, null)));
ok('something wrong on our side, or being asked too often, says nothing about what was asked for', [500, 429, 408, 0, 502].every((s) => saysNothing(s, null)) && [200, 401, 403, 404, 409, 410, 501].every((s) => !saysNothing(s, null)));
ok("a press is sent again while the first one's still going, never once it's been answered", pressAgain(409, { error: 'x', code: 'running' }) && pressAgain(0) && pressAgain(503, { error: 'x', code: 'busy' })
  && [[409, { error: 'x', code: 'done' }], [409, { error: 'The Terms.' }], [409, null], [200, {}], [500, { error: 'x' }], [400, { error: 'x' }], [402, { error: 'x' }], [503, { error: 'Off.' }]].every(([s, b]) => !pressAgain(s, b)));

// ---- what's said once it's been sent enough
const busy = { status: 503, said: { error: 'Tyrebiter is very busy right now.', code: 'busy' } }, nothing = { status: 0, said: null };
ok("our own words only when every try was us saying it hadn't been done", pressSaid([busy, busy]) === busy.said.error && [[nothing], [busy, nothing, busy], [busy, { status: 502, said: '<html>' }],
  [busy, { status: 503, said: { ...busy.said, unsure: true } }, busy], [{ status: 503, said: { error: 'x', code: 'unreached' } }], []].every((h) => pressSaid(h) === TROUBLE.unsure));
ok('one still being done says so, unless an earlier one was never answered', pressSaid([{ status: 409, said: { error: 'Still going.', code: 'running' } }]) === 'Still going.'
  && pressSaid([nothing, { status: 409, said: { error: 'Still going.', code: 'running' } }]) === TROUBLE.unsure);

// ---- how long before the next try
ok('a page asks for what it shows for as long as it\'s open, a little later each time', same([1, 2, 3, 4, 5, 6, 7, 50].map((t) => waitBefore('reads', t, 0.5)), [1, 2, 4, 8, 15, 30, 30, 30]));
ok('a press only while whoever pressed it is watching', same([1, 2, 3, 4, 5].map((t) => waitBefore('presses', t, 0.5)), [0.5, 1, 2, 4, null]));
ok("an app's screen a couple of times, then it says so", same([1, 2, 3].map((t) => waitBefore('app', t, 0.5)), [1, 2, null]));
ok('never everybody at the same moment', waitBefore('reads', 3, 0) === 3 && waitBefore('reads', 3, 1) === 5);
ok('no sooner than we asked for, half a minute at most', waitBefore('presses', 1, 0.5, '3') === 3 && waitBefore('reads', 1, 0.5, '600') === 30 && waitBefore('reads', 6, 0.5, '3') === 30
  && ['', 'soon', '-3', '1.5', 'Wed, 30 Dec 2026 10:00:00 GMT', null].every((v) => waitBefore('reads', 1, 0.5, v) === 1));
ok('a press is over, at the longest, well inside the time its name is kept', STEADY.enough + STEADY.presses.at(-1) * 1.25 + STEADY.tries.press < STEADY.same * 60);

// ---- how old
ok('a new one is new however long the edge has kept it', oldBy(null, '4000') === 0 && oldBy('0', '40') === 0 && oldBy('', '40') === 0 && oldBy('x', '40') === 0);
ok("an old one is as old as it was, and as long as the edge has had it since", oldBy('1', '83') === 84 && oldBy('600', '12') === 612 && oldBy('90', null) === 90 && oldBy('90', 'x') === 90);
const NOW = 1_797_951_600_000, said = (at) => new Date(at).toISOString().slice(11, 16);
ok('it says when it\'s from once that\'s a few minutes ago', fromLine(null, NOW, said) === null && fromLine(NOW - STEADY.old * 60_000 + 1, NOW, said) === null
  && fromLine(NOW - STEADY.old * 60_000, NOW, said) === TROUBLE.from.replace('{time}', said(NOW - STEADY.old * 60_000)));
ok('the status page is where anybody would look for it', statusPageFor('https://www.tyrebiter.com.au') === 'https://status.tyrebiter.com.au' && ['http://localhost:4300', 'http://10.0.2.2', 'nonsense'].every((u) => statusPageFor(u) === null));

// ---- the words
const words = Object.entries({ ...TROUBLE, ...ONCE });
ok('plain, whole and never their fault', words.every(([k, w]) => typeof w !== 'string' || ['again', 'reload', 'status'].includes(k) || (/[.}]$/.test(w) && !/\b(sorry|oops|error|server|timed? ?out|database)\b/i.test(w) && !/ [—–-] /.test(w))),
  words.filter(([k, w]) => typeof w === 'string' && !['again', 'reload', 'status'].includes(k) && !/[.}]$/.test(w)).map(([k]) => k).join());
ok("never that something was done or wasn't when we can't know", /can't say yet/.test(TROUBLE.unsure) && /only ever done once/.test(TROUBLE.unsure) && ONCE.unsure === TROUBLE.unsure && !/only ever done once/.test(ONCE.unknown));

// ---- the API's side
const once = read('api/src/Tyrebiter.Api/Endpoints/Once.cs'), oldCopy = read('api/src/Tyrebiter.Api/Data/OldCopy.cs');
ok("a press's name goes in the header the API reads", once.includes(`Header = "${STEADY.header}"`));
ok('logging in never takes a name (a password goes with it)', /Never = \[[^\]]*"\/api\/auth"/.test(once) && read('ios/TyrebiterKit/Sources/TyrebiterKit/Steady.swift').includes('hasPrefix("/api/auth/")')
  && /val ours = path\.startsWith\("\/api\/auth\/"\)[\s\S]{0,900}text == null \|\| ours\) null/.test(read('android/app/src/main/java/au/com/tyrebiter/app/data/Api.kt')) && read('web/src/app/core/steady.ts').includes('NAMELESS = /^\\/api\\/auth\\//'));
// Privacy says these aren't kept, so no answer to them ever is
ok("what we say we don't keep never is", ['/api/places', '/api/listings/category', '/api/listings/describe'].every((p) => new RegExp(`Never = \\[[^\\]]*"${p}"`).test(once)));
ok("only what anyone can see is kept on a device", read('ios/TyrebiterKit/Sources/TyrebiterKit/Steady.swift').includes('SteadyRules.anyones(a.headers["cache-control"])')
  && read('android/app/src/main/java/au/com/tyrebiter/app/data/Steady.kt').includes('SteadyRules.anyones(a.headers["Cache-Control"])'));
ok('how old a copy is goes in one header', oldCopy.includes('Header = "X-Old-Copy"') && read('web/src/app/core/steady.ts').includes("'X-Old-Copy'") && read('ios/TyrebiterKit/Sources/TyrebiterKit/Steady.swift').includes('"x-old-copy"')
  && read('android/app/src/main/java/au/com/tyrebiter/app/data/Steady.kt').includes('"X-Old-Copy"'));

// ---- the edge's
const fastly = read('infra/fastly.tf'), edge = JSON.parse(/synthetic \{"(\{ "error": .*?\})"\};/.exec(fastly)[1]);
ok('what the edge says for us is in our words, and worth asking again', edge.error === TROUBLE.away && noAnswer(503, edge) && pressSaid([{ status: 503, said: edge }]) === TROUBLE.unsure);
ok('it says how old its own copies are, and nobody else\'s', fastly.includes('if (resp.stale.is_error && !resp.http.X-Old-Copy) {') && fastly.includes('set resp.http.X-Old-Copy = "1";'));
ok('each answer says for itself how long its last copy may be given', /^ {2}stale_if_error = false$/m.test(fastly) && !/stale_if_error_ttl/.test(fastly));
const timeouts = Object.fromEntries([...fastly.matchAll(/^ {4}name\s+= "(\w+)"\n\s+address[\s\S]*?first_byte_timeout\s*=\s*(\d+)\b/gm)].map((m) => [m[1], Number(m[2])]));
// (live prices are waited for on purpose, and nobody presses anything for them: liveprices.test.mjs)
ok('the edge gives up on the API before whoever pressed something does', timeouts.api === 30000 && Object.entries(timeouts).every(([k, ms]) => k === 'live' || ms / 1000 < STEADY.tries.press), JSON.stringify(timeouts));
ok('and with a copy to give, long before anybody would', /bereq\.first_byte_timeout = 6s/.test(fastly) && 6 < STEADY.tries.read);
ok('a photo, or a person\'s own, is never given our page', fastly.includes('req.url.path !~ "^/media/"') && fastly.includes('set obj.http.Cache-Control = "no-store";'));
const page = read('infra/trouble.html');
ok("the edge's page is the one we wrote, and ends where it should", page === troublePage({ status: '__STATUS__', scriptHash: crypto.createHash('sha256').update(TROUBLE_SCRIPT, 'utf8').digest('base64') }) && !page.includes('"}'));
ok('it needs nothing from the site that isn\'t answering', !/<(img|link|script)[^>]+(src|href)=/i.test(page) && !/url\(/.test(page) && page.includes(TROUBLE.away.split('.')[0].replaceAll("'", '&#39;')));

// ---- both apps'
const apps = ['ios/Tyrebiter/Resources/shared.json', 'android/app/src/main/assets/shared.json', 'ios/Watch/Resources/shared.json'].map((p) => JSON.parse(read(p)).words.steady);
ok('both apps and the watch go by the same times and words', apps.every((s) => s && s.header === STEADY.header && same(s.presses, STEADY.presses) && s.enough === STEADY.enough && s.same === STEADY.same && s.old === STEADY.old
  && s.press === STEADY.tries.press && same(s.reads, STEADY.app.reads) && s.unsure === TROUBLE.unsure && s.bidIn === TROUBLE.bidIn && s.bidOut === TROUBLE.bidOut));
ok('a copy on the device is given soon, sooner once we know, and never kept long', STEADY.app.known < STEADY.app.copy && STEADY.app.copy < 10 && STEADY.app.keep <= 24);

console.log(`steady: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
