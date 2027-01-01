// node scripts/scan-found.mjs <folder>
//
// What GitHub's scanner has found in all of our code, not only in what's just been changed (.github/workflows/codeql.yml), from the files it
// leaves in that folder. One that matters and that nobody's been through stops a version going up (CHECKS, scripts/ship.mjs).
//
// What this says can be read by anybody while the code's public, so it says how many of each kind there are and never where: the places are
// under the repository's Security tab, for the people who work on it.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** What it found that isn't a hole, each gone through by hand: which rule, in which file, and why not. */
export const KNOWN = [
  {
    rule: 'js/http-to-file-access', file: 'scripts/sample-photos.mjs',
    why: "A tool one of us runs by hand for made-up listings' photos, never anything live: it reads only the photo library's own address, keeps a file only when it's a JPEG by its first bytes and under 20 MB, and under a name of ours.",
  },
];

/** From here up it matters: GitHub's own line between a low one and the rest. */
export const MATTERS = 4;

/** Everything in one of its files: what kind, how bad out of ten, and where. */
export function foundIn(sarif) {
  return (sarif.runs ?? []).flatMap((run) => {
    const rules = [run.tool?.driver, ...(run.tool?.extensions ?? [])].flatMap((x) => x?.rules ?? []);
    const bad = new Map(rules.map((r) => [r.id, Number(r.properties?.['security-severity'] ?? 0)]));
    return (run.results ?? []).map((r) => ({
      rule: r.ruleId ?? r.rule?.id, bad: bad.get(r.ruleId ?? r.rule?.id) ?? 0, file: r.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '', line: r.locations?.[0]?.physicalLocation?.region?.startLine ?? 0,
    }));
  });
}

/** What's to be said of them, and whether any of them matters. */
export function judge(found, known = KNOWN) {
  const isKnown = (f) => known.some((k) => k.rule === f.rule && k.file === f.file);
  const kinds = new Map();
  for (const f of found) {
    const k = kinds.get(f.rule) ?? { rule: f.rule, bad: f.bad, all: 0, left: 0 };
    k.all += 1;
    if (!isKnown(f)) k.left += 1;
    kinds.set(f.rule, k);
  }
  const all = [...kinds.values()].sort((a, b) => b.bad - a.bad || a.rule.localeCompare(b.rule)), left = all.filter((k) => k.left && k.bad >= MATTERS);
  return {
    ok: left.length === 0,
    lines: [
      ...all.map((k) => `${k.rule} (${k.bad ? `${k.bad} out of 10` : 'not a matter of security'}): ${k.all}${k.all === k.left ? '' : `, ${k.all - k.left} gone through already`}`),
      left.length ? `${left.reduce((n, k) => n + k.left, 0)} to go through: they're under the repository's Security tab, and no new version goes up until they are.` : "Nothing that matters that hasn't been gone through.",
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const folder = process.argv[2];
  const files = folder && fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.sarif')) : [];
  if (!files.length) {
    console.error('There are no results to read.');
    process.exit(1);
  }
  const { ok, lines } = judge(files.flatMap((f) => foundIn(JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')))));
  for (const l of lines) console.log(l);
  process.exit(ok ? 0 : 1);
}
