// Writes each place's district (migration 127) from GeoNames' Australian postcodes file, and the districts' list for the
// websites and the apps (src/lib/districts.ts), so both can be made again from a newer download in a later migration (a
// migration that's been applied is never changed).
//
//   curl -O https://download.geonames.org/export/zip/AU.zip && unzip AU.zip AU.txt
//   node scripts/districts-sql.mjs AU.txt sql > districts.sql
//   node scripts/districts-sql.mjs AU.txt ts > src/lib/districts.ts
//
// the reference site's Location is a region, then a district inside it; here a state, then one of its local council areas: GeoNames
// gives each place the council it's in (its "admin name 2", with the ABS's council code), under the Creative Commons
// Attribution 4.0 licence. What we change: the state in brackets that tells councils of one name apart across states
// ("Bayside (Vic.)") is left off, since a district is always chosen inside its state; a place in another state's council
// (a postcode across a border, such as 2620's places in the ACT) takes its own state's council most of its postcode's
// places are in, or none. The places are the ones migration 123 listed (scripts/places-sql.mjs: the same rows, the same
// way).
import { readFileSync } from "node:fs";

const STATES = new Set(["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"]);
/** The ABS's council codes start with their state's number. */
const CODE_STATE = { 1: "NSW", 2: "VIC", 3: "QLD", 4: "SA", 5: "WA", 6: "TAS", 7: "NT", 8: "ACT" };
/** The state in brackets that tells two councils of one name apart: "Bayside (NSW)", "Kingston (SA)", "Latrobe (Tas.)". */
const STATE_SUFFIX = / \((NSW|Qld|SA|Tas\.|Vic\.|WA|NT|ACT)\)$/;

/** Each place (as migration 123's places table has it) with its district: { name, postcode, state, district }. */
export function districtRows(text) {
  const seen = new Set();
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const c = line.split("\t");
    const [country, postcode, name, , state, council, code] = c;
    const lat = Number(c[9]);
    const lng = Number(c[10]);
    // migration 123's places: the same rows, kept the same way
    if (country !== "AU" || !/^\d{4}$/.test(postcode) || !STATES.has(state) || !name || name.length > 60) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -45 || lat > -9 || lng < 112 || lng > 160) continue;
    const key = `${name.toLowerCase()}|${postcode}|${state}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const own = council && CODE_STATE[String(code || "")[0]] === state ? council.trim().replace(STATE_SUFFIX, "") : null;
    rows.push({ name: name.trim(), postcode, state, district: own });
  }
  // a place in another state's council: its own state's council most of its postcode's places are in, or none
  const usual = usualDistricts(rows);
  return rows.map((r) => (r.district ? r : { ...r, district: usual.get(`${r.postcode}|${r.state}`) ?? null }));
}

/** Each postcode's usual district in its state: the one most of its places are in (the first by name when it's even). */
export function usualDistricts(rows) {
  const counts = new Map();
  for (const r of rows) {
    if (!r.district) continue;
    const k = `${r.postcode}|${r.state}`;
    const m = counts.get(k) ?? new Map();
    m.set(r.district, (m.get(r.district) ?? 0) + 1);
    counts.set(k, m);
  }
  const usual = new Map();
  for (const [k, m] of counts) {
    usual.set(k, [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0]);
  }
  return usual;
}

/** Each state's districts, A to Z. */
export function districtLists(rows) {
  const by = {};
  for (const st of [...STATES].sort()) by[st] = new Set();
  for (const r of rows) if (r.district) by[r.state].add(r.district);
  return Object.fromEntries(Object.entries(by).map(([st, s]) => [st, [...s].sort((a, b) => a.localeCompare(b, "en-AU"))]));
}

/** The migration's updates: each postcode's usual district, then each place in another. */
export function districtsSql(rows, batch = 500) {
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const usual = usualDistricts(rows);
  const keys = [...usual.keys()].sort();
  const out = [];
  for (let i = 0; i < keys.length; i += batch) {
    const values = keys.slice(i, i + batch).map((k) => {
      const [postcode, state] = k.split("|");
      return `('${postcode}','${state}',${q(usual.get(k))})`;
    });
    out.push(`update public.places p set district = v.d from (values\n${values.join(",\n")}\n) v(pc, st, d) where p.postcode = v.pc and p.state = v.st;`);
  }
  const others = rows.filter((r) => r.district && usual.get(`${r.postcode}|${r.state}`) !== r.district);
  for (let i = 0; i < others.length; i += batch) {
    const values = others.slice(i, i + batch).map((r) => `(${q(r.name)},'${r.postcode}','${r.state}',${q(r.district)})`);
    out.push(`update public.places p set district = v.d from (values\n${values.join(",\n")}\n) v(n, pc, st, d) where p.name = v.n and p.postcode = v.pc and p.state = v.st;`);
  }
  return out.join("\n");
}

/** src/lib/districts.ts: the lists, with what they are. */
export function districtsTs(rows) {
  const lists = districtLists(rows);
  const body = Object.entries(lists).map(([st, names]) => `  ${st}: ${JSON.stringify(names)},`).join("\n");
  return `// Each state's districts (migration 127; register section 74): its local council areas, as the reference site's Refine has a
// district inside each region, A to Z, as GeoNames gives each place its council (Creative Commons Attribution 4.0; the
// state in brackets that tells councils of one name apart across states is left off). Written by scripts/districts-sql.mjs
// from the same file as the database's (places.district): never edit it by hand. Refine's District, on the website and
// (through shared.json) in both apps. Pure: no Next, Node or Angular imports.

export const DISTRICTS: Record<string, readonly string[]> = {
${body}
};
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, what] = process.argv.slice(2);
  if (!file || !["sql", "ts"].includes(what)) {
    console.error("Usage: node scripts/districts-sql.mjs AU.txt sql|ts");
    process.exit(2);
  }
  const rows = districtRows(readFileSync(file, "utf8"));
  process.stdout.write(what === "sql" ? districtsSql(rows) + "\n" : districtsTs(rows));
}
