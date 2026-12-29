// Which map of Australia to make next, for .github/workflows/map-data.yml (infra/README.md, step 27). Protomaps makes a
// new map of the whole world from OpenStreetMap's data every day; ours is Australia and its islands cut out of one
// (infra/map-region.geojson), a new one each quarter, kept in our own private bucket under its own name with
// australia.json saying which is the newest (api/src/Tyrebiter.Api/Maps/MapFile.cs reads it).
//
//   node scripts/map-data.mjs plan <file of the names in the bucket>          what to make, as GitHub's step outputs
//   node scripts/map-data.mjs old <file of the names in the bucket> <name>    the maps to take away once <name> is in place
//
// Pure but for the last few lines; checked by tests/unit/storemap.test.mjs.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const BUILDS = 'https://build-metadata.protomaps.dev/builds.json';
/** How Protomaps names what's on its maps changes with the first number; ours is drawn from this one (Maps/MapPainter.cs). */
export const SCHEMA = 4;
/** Australia comes to about 2.2 GB: much less or much more is a map gone wrong, never put in place. */
export const SIZE = { least: 1_500_000_000, most: 6_000_000_000 };

/** The newest of Protomaps' maps we can draw: its day ("20261228"), or null. Read as a number, so nothing else in their
 * list goes any further. */
export function newestBuild(builds) {
  const days = (Array.isArray(builds) ? builds : [])
    .filter((b) => /^20\d{6}\.pmtiles$/.test(String(b?.key)) && String(b?.version).split('.')[0] === String(SCHEMA))
    .map((b) => Number(b.key.slice(0, 8)));
  return days.length > 0 ? String(Math.max(...days)) : null;
}
/** What a map made from that day's is called in the bucket. */
export const mapName = (day) => `australia-${day}.pmtiles`;
/** The maps among a bucket's names ("gs://bucket/australia-20261228.pmtiles"), the oldest first. */
export const mapsIn = (names) => names.map((n) => n.trim().split('/').at(-1)).filter((n) => /^australia-20\d{6}\.pmtiles$/.test(n)).sort();
/** The ones to take away once a new one's in place: all but it and the newest before it, which a server may still be reading. */
export function oldMaps(names, now) {
  const before = mapsIn(names).filter((n) => n < now);
  return before.slice(0, -1);
}

async function main([what, file, now]) {
  const names = fs.readFileSync(file, 'utf8').split('\n');
  if (what === 'old') {
    for (const n of oldMaps(names, now)) console.log(n);
    return;
  }
  const res = await fetch(BUILDS);
  if (!res.ok) throw new Error(`Protomaps' list of maps answered ${res.status}`);
  const day = newestBuild(await res.json());
  if (!day) throw new Error(`Protomaps has no version ${SCHEMA} map: see what changed before drawing from a newer one (Maps/MapPainter.cs)`);
  const name = mapName(day), make = !mapsIn(names).includes(name);
  const said = `make=${make}\nbuild=${day}\nname=${name}\nleast=${SIZE.least}\nmost=${SIZE.most}\n`;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, said);
  console.log(make ? `Making ${name}` : `${name} is already there`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
