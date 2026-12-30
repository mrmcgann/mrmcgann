// Pick-up near me (migration 125; src/lib/places.ts NEAR_ME, src/lib/search.ts pickup; register section 73), the reference site's
// "Pickup near me" in its apps: the phone's place rounded to about a kilometre and sent once to find the nearest suburb,
// then a search near it with only what can be picked up. The rules held to the database's, the API's and both apps', the
// words, where it is (the apps only: never the website, which keeps location off), and the legal copy saying so.
import fs from 'fs';
import * as P from '../../src/lib/places.ts';
import { CHIP_TAKES, FILTER_KEYS, FILTER_WORDS, GROUP_KEYS, cleanFilters, countedSearch, describe, describeParts, groupValue, searchChips, toQueryString } from '../../src/lib/search.ts';
import { SECURITY_HEADERS } from '../../src/lib/webSecurity.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const m125 = read('supabase/migrations/20261231000125_pickup_near_me.sql');

// rounding: two decimal places, halves away from zero, as the apps send it and the API and database round it again
ok('round: two decimal places', P.nearMeRound(-27.4576) === -27.46 && P.nearMeRound(153.0379) === 153.04 && P.nearMeRound(131.0369) === 131.04);
ok('round: halves away from zero, either side', P.nearMeRound(0.015) === 0.02 && P.nearMeRound(-0.015) === -0.02, [P.nearMeRound(0.015), P.nearMeRound(-0.015)]);
ok('round: nothing for what isn\'t a number', Number.isNaN(P.nearMeRound(NaN)) && Number.isNaN(P.nearMeRound(Infinity)));
const api = read('api/src/Tyrebiter.Api/Endpoints/PlacesEndpoints.cs');
ok('round: the API rounds again the same way', api.includes('Math.Round(x, 2, MidpointRounding.AwayFromZero)'));
ok('round: and the database before it reads the list', m125.includes('select round(p_lat, 2) lat, round(p_lng, 2) lng where p_lat between -90 and 90 and p_lng between -180 and 180'));
const kit = read('ios/TyrebiterKit/Sources/TyrebiterKit/Places.swift'), droid = read('android/app/src/main/java/au/com/tyrebiter/app/data/Places.kt');
ok("round: both apps as the website (app.json's cases)", kit.includes('let r = (abs(x) * 100).rounded() / 100') && droid.includes('val r = Math.round(abs(x) * 100).toDouble() / 100')
  && JSON.parse(read('tests/fixtures/words/app.json')).nearMeRound.every((c) => c.out === P.nearMeRound(c.x)));

// the words: what it does, that it isn't kept, and what to do when it can't
ok('words: Pick-up near me, finding, the note, off, settings, failed, none', eq(Object.keys(P.NEAR_ME), ['button', 'finding', 'note', 'off', 'settings', 'failed', 'none']));
ok("words: it says it isn't kept", /just this once/.test(P.NEAR_ME.note) && /We don't keep it\./.test(P.NEAR_ME.note));
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(JSON.stringify(P.NEAR_ME) + FILTER_WORDS.pickup));
ok("words: the apps' and the API's", eq(JSON.parse(read('ios/Tyrebiter/Resources/shared.json')).words.search.near.me, P.NEAR_ME)
  && eq(JSON.parse(read('android/app/src/main/assets/shared.json')).words.search.near.me, P.NEAR_ME)
  && eq(JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).nearMe, P.NEAR_ME));

// the filter: pick-up available, kept only as "1", in the address after the place, its chip, its words, Refine's line
ok('filter: a key after the place', FILTER_KEYS.indexOf('pickup') === FILTER_KEYS.indexOf('within') + 1);
let f = cleanFilters({ cat: 'car-parts', near: 'Fortitude Valley, QLD 4006', within: '25', pickup: '1' });
ok('filter: kept with the place', f.pickup === '1' && toQueryString(f) === 'cat=car-parts&near=Fortitude+Valley%2C+QLD+4006&within=25&pickup=1', toQueryString(f));
ok('filter: only "1"', eq(cleanFilters({ pickup: 'yes' }), {}) && eq(cleanFilters({ pickup: '0' }), {}) && eq(cleanFilters({ pickup: '1' }), { pickup: '1' }));
ok('filter: in words, its own chip (taking only itself)', describeParts({ pickup: '1' })[0] === 'Pick-up available' && FILTER_WORDS.pickup === 'Pick-up available'
  && eq(searchChips(f), [['near', 'Within 25 km of Fortitude Valley, QLD 4006'], ['pickup', 'Pick-up available']]) && !CHIP_TAKES.pickup);
ok("filter: a saved search's name", describe(f) === 'Car parts & accessories · Within 25 km of Fortitude Valley, QLD 4006 · Pick-up available', describe(f));
ok("filter: Refine's Location, with the place or on its own", GROUP_KEYS.state.includes('pickup')
  && groupValue('state', f) === 'Within 25 km of Fortitude Valley, QLD 4006, Pick-up available' && groupValue('state', { pickup: '1' }) === 'Pick-up available'
  && groupValue('state', { state: 'QLD', pickup: '1' }) === 'Queensland, Pick-up available' && groupValue('state', {}) === 'All locations');
ok('filter: counted as the filters in words (never the place)', countedSearch(f).includes('Pick-up available') && !/Fortitude|4006/.test(countedSearch(f)), countedSearch(f));

// the database: the suburb nearest a point (never a mail centre, 500 km at most, invoker: only the public list read), and
// pick-up available in the search, the alerts and the engine
ok('database: the nearest suburb, never a mail centre, within 500 km', /create or replace function public\.place_nearest\(p_lat numeric, p_lng numeric\) returns jsonb\nlanguage sql stable/.test(m125)
  && m125.includes('where not x.po and x.lat between') && m125.includes('where p.km <= place_near_max()') && /place_near_max\(\) returns int\nlanguage sql immutable parallel safe as \$\$ select 500 \$\$/.test(m125));
ok('database: it keeps nothing (no table written, not a security definer)', !/security definer/.test(m125.split('-- 2. Pick-up available')[0]) && !/insert into|update public\./i.test(m125.split('-- 2. Pick-up available')[0]));
ok('database: the search, the alerts and the engine', m125.includes("if f->>'pickup' = '1' then w := array_append(w, $s$l.pickup <> 'none'$s$::text); end if;")
  && m125.includes("and ((s.query->>'pickup') is distinct from '1' or l.pickup <> 'none')") && m125.includes("'pickup_ok', l.pickup <> 'none'"));
const engine = read('api/src/Tyrebiter.Api/Search/EngineQuery.cs');
ok('engine: its field and term, the index a version on', engine.includes('if (Str(g, "pickup") == "1") w.Add(Term("pickup_ok", true));') && engine.includes('["pickup_ok"] = T("boolean")')
  && Number(/public const int IndexVersion = (\d+);/.exec(engine)?.[1]) >= 4); // 4, or later (5: migration 127's district)
ok('API: the filter and its words', read('api/src/Tyrebiter.Api/Search/SearchFilters.cs').includes('or "free" or "pickup" => v == "1" ? v : null')
  && read('api/src/Tyrebiter.Api/Words/Words.cs').includes('if (G("pickup") is not null) p.Add("Pick-up available");'));

// the API: a POST (never in an address or a log), no sign-in, never cached, 404 in words outside Australia
ok('API: POST /api/places/nearest, private, as nobody', api.includes('app.MapPost("/api/places/nearest", Nearest);') && api.includes('Edge.Private(ctx);')
  && api.includes('Caller.Anon, "select place_nearest($1::numeric, $2::numeric)::text"') && api.includes('Members.Fail(SearchFilters.NearMe("none"), 404)'));
ok('apps: sent with no sign-in', /raw\("POST", "\/api\/places\/nearest",[\s\S]*?token: nil[,)]/.test(kit) && droid.includes('publicPost("/api/places/nearest"'));

// where it is: the apps only (the reference site's is), approximate location, asked when tapped; the websites keep location off
const plist = read('ios/project.yml'), manifest = read('android/app/src/main/AndroidManifest.xml');
ok("iPhone: while using the app, kilometre accuracy, one look", /NSLocationWhenInUseUsageDescription: .*isn't kept\./.test(plist) && !/NSLocationAlways/.test(plist)
  && read('ios/Tyrebiter/Sources/NearMe.swift').includes('m.desiredAccuracy = kCLLocationAccuracyKilometer') && read('ios/Tyrebiter/Sources/NearMe.swift').includes('manager.requestLocation()'));
ok('Android: approximate location only, never precise or in the background', manifest.includes('<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />')
  && manifest.includes('<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" tools:node="remove" />') && !manifest.includes('ACCESS_BACKGROUND_LOCATION'));
ok('Android: asked through the screen, never in what the screenshots draw', read('android/app/src/main/java/au/com/tyrebiter/app/ui/SearchScreens.kt').includes('val nearMe = rememberNearMe(api)')
  && !read('android/app/src/main/java/au/com/tyrebiter/app/ui/NearField.kt').includes('rememberLauncherForActivityResult'));
ok('websites: location stays off', SECURITY_HEADERS['Permissions-Policy'].includes('geolocation=()') && read('next.config.ts').includes('geolocation=()'));
const webFiles = (dir) => fs.readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? webFiles(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []));
ok('websites: neither asks where you are', !webFiles('web/src/app').some((p) => read(p).includes('navigator.geolocation')) && !/navigator\.geolocation/.test(read('src/components/SearchFilters.tsx')));
ok("website: Refine's Location has the switch", read('web/src/app/shared/search-filters.ts').includes('data-testid="filter-pickup"')
  && read('src/components/SearchFilters.tsx').includes('{FILTER_WORDS.pickup}'));

// the legal copy: Help says how, Privacy says it isn't kept
const { MARKET_HELP, MARKET_PRIVACY } = await import('../../src/content/marketplace.ts');
const answer = MARKET_HELP.flatMap(([, , qs]) => qs).find(([q]) => q === 'How do I find listings near me?')?.[1] ?? '';
ok('help: Pick-up near me in the app, and Pick-up available', /In the Tyrebiter app you can tap Pick-up near me instead/.test(answer) && /rounded to about a kilometre, just that once/.test(answer)
  && /Pick-up available is also a filter of its own/.test(answer) && /we never keep where your phone was/.test(answer), answer);
const how = MARKET_PRIVACY.find(([h]) => h === 'How you use the site')?.[1] ?? '';
ok("privacy: where the phone is, with permission, once, rounded, without a name, never kept or tracked", /If you tap Pick-up near me in our app/.test(how)
  && /with your permission/.test(how) && /rounded to about a kilometre and without your name/.test(how) && /we don't keep it, or track where you go/.test(how), how);

console.log(`pickup: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
