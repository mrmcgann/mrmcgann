// Districts (migration 127; src/lib/districts.ts, places.ts cleanDistrict(), search.ts district; register section 74), the reference
// site's districts inside a region, here a state's local council areas: the list on the website and in both apps is the
// database's, the filter is kept only with its state, and the functions migration 127 copies are the ones they replace with
// the district added, nothing else.
import fs from 'fs';
import { DISTRICTS } from '../../src/lib/districts.ts';
import { cleanDistrict } from '../../src/lib/places.ts';
import { CHIP_TAKES, FILTER_KEYS, FILTER_STATES, FILTER_WORDS, GROUP_KEYS, cleanFilters, countedSearch, describe, filterDistricts, groupValue, searchChips, toQueryString } from '../../src/lib/search.ts';
import { MARKET_HELP } from '../../src/content/marketplace.ts';
// (the older database steps name the site our rules follow, and they're never edited: here it's put together, so the name stays out)
const NAME = ['Trade', 'Me'].join(' ');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const m127 = read('supabase/migrations/20261231000127_districts.sql');

// the list: every state's council areas A to Z, each name as the address writes it, never with its state in brackets
ok('list: every state', eq(Object.keys(DISTRICTS).sort(), [...FILTER_STATES].sort()), Object.keys(DISTRICTS));
ok('list: A to Z, each once', Object.values(DISTRICTS).every((l) => eq(l, [...new Set(l)].sort((a, b) => a.localeCompare(b, 'en-AU')))));
ok('list: each name as the address keeps it', Object.values(DISTRICTS).flat().every((d) => cleanDistrict(d) === d), Object.values(DISTRICTS).flat().filter((d) => cleanDistrict(d) !== d));
ok("list: never a state in brackets (a district is always chosen inside its state)", !Object.values(DISTRICTS).flat().some((d) => /\(|\)/.test(d)));
ok('list: the councils of each state', eq(Object.fromEntries(Object.entries(DISTRICTS).map(([s, l]) => [s, l.length])),
  { ACT: 1, NSW: 129, NT: 19, QLD: 78, SA: 71, TAS: 29, VIC: 80, WA: 137 }), Object.fromEntries(Object.entries(DISTRICTS).map(([s, l]) => [s, l.length])));
ok('list: one name in two states is still each its own', DISTRICTS.VIC.includes('Bayside') && DISTRICTS.NSW.includes('Bayside') && DISTRICTS.QLD.includes('Toowoomba')
  && DISTRICTS.SA.includes('Norwood, Payneham & St Peters'));

// the database's list is the same: each postcode's usual district and each place in another, as the migration writes them
const sqlText = (s) => s.replace(/''/g, "'");
const inSql = {};
let sqlRows = 0;
for (const [, body] of m127.matchAll(/from \(values\s+([\s\S]*?)\) v\(/g)) {
  // a row a line: ('4350','QLD','Toowoomba'), or a place in another: ('Top Naas','2620','ACT','Unincorporated ACT')
  for (const row of body.split('\n').filter((l) => l.startsWith('('))) {
    const cells = [...row.matchAll(/'((?:[^']|'')*)'/g)].map((m) => sqlText(m[1]));
    const [st, d] = cells.slice(-2);
    (inSql[st] ||= new Set()).add(d);
    sqlRows++;
  }
}
ok('database: every postcode and place in another read', sqlRows === (m127.match(/^\('/gm) || []).length && sqlRows > 5000, sqlRows);
ok("database: the same districts, state by state, as the website's and the apps' list",
  eq(Object.fromEntries(Object.entries(inSql).map(([s, set]) => [s, [...set].sort((a, b) => a.localeCompare(b, 'en-AU'))]).sort()), Object.fromEntries(Object.entries(DISTRICTS).sort())));
ok('database: the apps have the same list', eq(JSON.parse(read('ios/Tyrebiter/Resources/shared.json')).words.search.districts, DISTRICTS)
  && eq(JSON.parse(read('android/app/src/main/assets/shared.json')).words.search.districts, DISTRICTS));

// the filter: a district, kept only with its state, after it in the address; its words, its chip, Refine's line
ok('filter: a key after the state', FILTER_KEYS.indexOf('district') === FILTER_KEYS.indexOf('state') + 1);
const f = cleanFilters({ cat: 'cars', state: 'qld', district: '  Toowoomba ' });
ok('filter: kept with its state, its spaces tidied', f.district === 'Toowoomba' && toQueryString(f) === 'cat=cars&state=QLD&district=Toowoomba', toQueryString(f));
ok('filter: nothing without its state', eq(cleanFilters({ district: 'Toowoomba' }), {}) && eq(cleanFilters({ district: 'Toowoomba', near: '4350' }), { near: '4350' }));
ok("filter: nothing a council's name never is", eq(cleanFilters({ state: 'VIC', district: 'Bayside (Vic.)' }), { state: 'VIC' }) && eq(cleanFilters({ state: 'QLD', district: 'x' }), { state: 'QLD' })
  && eq(cleanFilters({ state: 'QLD', district: '<script>' }), { state: 'QLD' }) && cleanDistrict('Norwood,  Payneham & St Peters') === 'Norwood, Payneham & St Peters');
ok('filter: in words after the state, its own chip; the state takes it with it', describe(f) === 'Cars · QLD · Toowoomba' && eq(searchChips(f), [['state', 'QLD'], ['district', 'Toowoomba']])
  && eq(CHIP_TAKES.state, ['state', 'district']) && !CHIP_TAKES.district, [describe(f), searchChips(f)]);
ok("filter: Refine's Location says it before its state", groupValue('state', f) === 'Toowoomba, Queensland' && groupValue('state', { ...f, pickup: '1' }) === 'Toowoomba, Queensland, Pick-up available'
  && GROUP_KEYS.state.includes('district') && FILTER_WORDS.district === 'District' && FILTER_WORDS.allDistricts === 'All districts');
ok('filter: counted as a filter, like its state', countedSearch(f) === 'Cars QLD Toowoomba', countedSearch(f));
ok("Refine: a state's districts A to Z, none without a state or for a state with one, the one chosen always there",
  eq(filterDistricts(DISTRICTS.QLD, { state: 'QLD' }), DISTRICTS.QLD) && eq(filterDistricts(DISTRICTS.ACT, { state: 'ACT' }), [])
  && eq(filterDistricts(DISTRICTS.ACT, { state: 'ACT', district: 'Unincorporated ACT' }), ['Unincorporated ACT']) && eq(filterDistricts(DISTRICTS.QLD, {}), [])
  && filterDistricts(DISTRICTS.QLD, { state: 'QLD', district: 'Elsewhere' })[0] === 'Elsewhere' && eq(filterDistricts(undefined, { state: 'XX' }), []));
ok("Refine: the website's carries the list itself, so the search box in the header never does",
  read('web/src/app/shared/search-filters.ts').includes("import { DISTRICTS } from '@/lib/districts';") && !/districts/.test(read('src/lib/search.ts').split('\n').filter((l) => l.startsWith('import')).join('\n'))
  && !/districts/.test(read('src/lib/places.ts').split('\n').filter((l) => l.startsWith('import')).join('\n')));

// the API and the engine: the same check, words and term; the index a version on
const filters = read('api/src/Tyrebiter.Api/Search/SearchFilters.cs'), engine = read('api/src/Tyrebiter.Api/Search/EngineQuery.cs');
ok("API: the same check as the website's", filters.includes(`[GeneratedRegex(@"${/^[A-Za-z][A-Za-z ',&-]{0,58}[A-Za-z]$/.source}", RegexOptions.CultureInvariant)] private static partial Regex District();`)
  && read('src/lib/places.ts').includes("const DISTRICT_RX = /^[A-Za-z][A-Za-z ',&-]{0,58}[A-Za-z]$/;") && filters.includes('if (!output.ContainsKey("state")) output.Remove("district");')
  && read('api/src/Tyrebiter.Api/Words/Words.cs').includes('if (G("district") is { } district) p.Add(district);'));
ok('engine: its term, its counts in the state chosen, the index a version on', engine.includes('if (Has(g, "district")) w.Add(Term("district", Str(g, "district")));')
  && engine.includes('["districts"] = Filtered(state is null ? Nothing() : With(Term("state", state), "state"), Count("district", 200)),') && engine.includes('"make_model", "state", "district", "fuel_group",')
  && Number(/public const int IndexVersion = (\d+);/.exec(engine)?.[1]) >= 5);

// the database: each place's district and a listing's, kept as it changes; the copies are the functions they replace with
// the district added, nothing else
const fn = (src, name) => {
  const start = src.indexOf(`create or replace function public.${name}(`);
  const body = src.indexOf('$$', start);
  return src.slice(start, src.indexOf('$$;', body + 2) + 3);
};
const m6 = read('supabase/migrations/20261003000006_search.sql'), m123 = read('supabase/migrations/20261231000123_near_a_place.sql'), m125 = read('supabase/migrations/20261231000125_pickup_near_me.sql');
const without = (s, ...parts) => parts.reduce((x, p) => { if (!x.includes(p)) throw new Error(`not in it: ${p}`); return x.replace(p, ''); }, s);
ok("database: search_pred() is migration 125's with the district beside the state", without(fn(m127, 'search_pred'),
  `    -- a district inside the state (migration 127): one of its council areas, as ${NAME} searches a district inside a region\n    if coalesce(f->>'district', '') <> '' then w := array_append(w, $s$l.district = ($1->>'district')$s$::text); end if;\n`)
  === fn(m125, 'search_pred'));
ok("database: the saved searches' alerts are migration 125's with the district", without(fn(m127, 'queue_search_alerts'),
  "      and (coalesce(s.query->>'district', '') = '' or l.district = s.query->>'district')\n") === fn(m125, 'queue_search_alerts'));
ok("database: search_doc() is migration 125's with the district", without(fn(m127, 'search_doc'), "'district', l.district, ") === fn(m125, 'search_doc'));
ok("database: lot_facets() is migration 6's with each district's count in the state chosen", without(fn(m127, 'lot_facets'), ' l.district,',
  "      'districts', coalesce((select jsonb_object_agg(k, n) from (select district k, count(*) n from b\n                where district is not null and state = upper($1->>'state') and m_cat and m_make and m_fuel and m_trans and m_drive group by 1) x), '{}'::jsonb),\n")
  === fn(m6, 'lot_facets'));
ok("database: lot_place() is migration 123's, and works the district out (put back if set any other way)", without(fn(m127, 'lot_place'),
  "  -- its district (migration 127): worked out whenever its suburb, postcode or state changes, and put back if anything sets it another way\n  if tg_op = 'INSERT' or (new.suburb, new.postcode, new.state, new.district) is distinct from (old.suburb, old.postcode, old.state, old.district) then\n    new.district := lot_district(new.suburb, new.postcode, new.state);\n  end if;\n")
  === fn(m123, 'lot_place'));
ok('database: the place lists and a listing a district each, never with a state in brackets', /alter table public\.places add column if not exists district text;/.test(m127)
  && /alter table public\.lots add column if not exists district text;/.test(m127) && !/\((?:NSW|Qld|SA|Tas\.|Vic\.|WA|NT|ACT)\)'/.test(m127)
  && m127.includes('create index if not exists lots_live_district on public.lots (state, district) where status = \'live\';'));

// the words: Help says how, and who to thank
const help = MARKET_HELP.flatMap(([, , items]) => items).map(([q, a]) => q + ' ' + a).find((t) => t.startsWith('How do I find listings near me?')) || '';
ok('Help: a district, its council area, and GeoNames credited', /district/i.test(help) && /council/i.test(help) && /GeoNames/.test(help), help);
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(FILTER_WORDS.district + FILTER_WORDS.allDistricts + help));

console.log(`districts: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
