// Writes the rows of public.places (migration 123) from GeoNames' Australian postcodes file, so the list can be made again
// from a newer download in a later migration (a migration that's been applied is never changed).
//
//   curl -O https://download.geonames.org/export/zip/AU.zip && unzip AU.zip AU.txt
//   node scripts/places-sql.mjs AU.txt > places.sql
//
// GeoNames' postcodes are under the Creative Commons Attribution 4.0 licence (www.geonames.org): we credit GeoNames where
// the distances are explained (Help, "How do I find listings near me?"). What we change: duplicates of a place's name,
// postcode and state are dropped (the first kept), and a post office, business, mail or delivery centre that's only a
// postcode for mail ("Fortitude Valley Bc", "Canberra Mc") is marked po: never offered as a suburb, and only used for a
// postcode's middle when the postcode has nothing else.
import { readFileSync } from "node:fs";

const STATES = new Set(["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"]);
const PO = /\b(Dc|Bc|Mc|Lpo|Gpo|Po)$|\b(Mail|Delivery|Business) Centre$/;

export function placeRows(text) {
  const seen = new Set();
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const c = line.split("\t");
    const [country, postcode, name, , state] = c;
    const lat = Number(c[9]);
    const lng = Number(c[10]);
    if (country !== "AU" || !/^\d{4}$/.test(postcode) || !STATES.has(state) || !name || name.length > 60) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -45 || lat > -9 || lng < 112 || lng > 160) continue;
    const key = `${name.toLowerCase()}|${postcode}|${state}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ name: name.trim(), postcode, state, lat: lat.toFixed(4), lng: lng.toFixed(4), po: PO.test(name.trim()) });
  }
  return rows.sort((a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : a.postcode < b.postcode ? -1 : a.postcode > b.postcode ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function placesSql(rows, batch = 500) {
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const out = [];
  for (let i = 0; i < rows.length; i += batch) {
    const values = rows.slice(i, i + batch).map((r) => `(${q(r.name)},'${r.postcode}','${r.state}',${r.lat},${r.lng}${r.po ? ",true" : ",false"})`);
    out.push(`insert into public.places (name, postcode, state, lat, lng, po) values\n${values.join(",\n")};`);
  }
  return out.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/places-sql.mjs AU.txt");
    process.exit(2);
  }
  process.stdout.write(placesSql(placeRows(readFileSync(file, "utf8"))) + "\n");
}
