// What Tyrebiter's built from: every part somebody else made, read from the files that say exactly which one each is, and what's asked of
// each before it's let in (CLAUDE.md, "Security").
//
//   node scripts/parts.mjs list [file]    a record of every part, which each version carries with it: Site health asks each morning whether
//                                         anything in what's running has turned out to have a hole in it, or to be somebody's trap
//   node scripts/parts.mjs known          the same question, asked of a change before it goes in
//   node scripts/parts.mjs new <commit>   what's new since that commit, and whether each has been out long enough. Packages that were taken
//                                         over are nearly always found within days, so nothing goes in until it's a week old
//   node scripts/parts.mjs pins           whether each commit our workflows name is the one that version really is
//
// Only Node's own parts, so this one can't be what lets a bad one in.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** How old a part has to be, in days. A fix for a hole that's being used can't wait: say why in scripts/parts-early.json. */
export const WAIT_DAYS = 7;

/** Where each list of parts is, what reads it, and what it ends up in. `ships` is what runs in front of people; the rest only builds or tests. */
export const LISTS = [
  { file: "web/package-lock.json", read: npmParts, in: "website" },
  { file: "api/src/Tyrebiter.Api/packages.lock.json", read: nugetParts, in: "API" },
  { file: "api/tests/Tyrebiter.Api.Tests/packages.lock.json", read: nugetParts, in: "the API's tests", ships: false },
  { file: "android/gradle/verification-metadata.xml", read: gradleParts, in: "Android app", ships: false },
  { file: "ios/project.yml", read: swiftParts, in: "iPhone app" },
  { file: "watcher/package-lock.json", read: npmParts, in: "the outside watcher's tools", ships: false },
  { file: "package-lock.json", read: npmParts, in: "the first website", ships: false },
  { file: "mobile/package-lock.json", read: npmParts, in: "the first app", ships: false },
  { file: "infra/.terraform.lock.hcl", read: terraformParts, in: "Terraform", ships: false },
];

/** An npm lock file's packages. What only builds the site (`dev`) is never in front of anybody, but it does write what is. */
export function npmParts(text) {
  return Object.entries(JSON.parse(text).packages ?? {}).filter(([path, p]) => path && !p.link && p.version).map(([path, p]) => ({
    kind: "npm", name: p.name ?? path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length), version: p.version, holds: p.integrity ?? "", builds: !!(p.dev || p.devOptional), from: p.resolved ?? "", scripts: !!p.hasInstallScript, within: !!p.inBundle,
  }));
}

/** NuGet's. */
export function nugetParts(text) {
  return Object.values(JSON.parse(text).dependencies ?? {}).flatMap((of) => Object.entries(of)).filter(([, p]) => p.type !== "Project" && p.resolved)
    .map(([name, p]) => ({ kind: "NuGet", name, version: p.resolved, holds: p.contentHash ?? "" }));
}

/** Gradle's own record of what each file it fetches has to add up to. */
export function gradleParts(text) {
  return [...text.matchAll(/<component group="([^"]+)" name="([^"]+)" version="([^"]+)">([\s\S]*?)<\/component>/g)].map(([, group, name, version, files]) => ({
    kind: "Maven", name: `${group}:${name}`, version, holds: /<(?:sha256|sha512|pgp) value="([^"]+)"/.exec(files)?.[1] ?? "",
  }));
}

/** The iPhone app's Swift packages, each by the commit it is: `revision: <commit> # 1.2.3`. */
export function swiftParts(text) {
  return [...text.matchAll(/^\s+url: (https:\/\/github\.com\/(\S+))\n(?:\s*#.*\n)*\s+(revision|exactVersion|from|branch|version): (\S+)(?: +# (\S+))?/gm)]
    .map(([, url, name, how, is, version]) => ({ kind: "Swift", name, version: version ?? is, holds: how === "revision" && /^[0-9a-f]{40}$/.test(is) ? is : "", from: url }));
}

/** Terraform's providers. */
export function terraformParts(text) {
  return [...text.matchAll(/provider "([^"]+)" \{\s*version\s*=\s*"([^"]+)"([\s\S]*?)\n\}/g)].map(([, name, version, rest]) => ({ kind: "Terraform", name, version, holds: /"(h1:[^"]+|zh:[^"]+)"/.exec(rest)?.[1] ?? "" }));
}

/** What a workflow runs that somebody else wrote: `uses: owner/name@<commit> # v1.2.3`. */
export function actionParts(text) {
  return [...text.matchAll(/^\s*(?:- )?uses: *([^@\s]+)@(\S+)(?: +# (\S+))?/gm)].filter(([, name]) => !name.startsWith("./"))
    .map(([, path, is, version]) => ({ kind: "GitHub Actions", name: path.split("/").slice(0, 2).join("/"), version: version ?? is, holds: /^[0-9a-f]{40}$/.test(is) ? is : "" }));
}

/** What an image is built on and from: `FROM name:tag@sha256:… AS build`. */
export function imageParts(text) {
  const ours = new Set([...text.matchAll(/^FROM .* AS (\S+)/gim)].map(([, as]) => as));
  return [...text.matchAll(/^FROM (?:--\S+ )*(\S+)/gim)].map(([, is]) => is).filter((is) => !ours.has(is)).map((is) => {
    const [, name, tag, digest] = /^(.*?)(?::([^/@]+))?(?:@(sha256:[0-9a-f]{64}))?$/.exec(is);
    return { kind: "image", name, version: tag ?? "", holds: digest ?? "" };
  });
}

const workflows = (read = (f) => readFileSync(join(root, f), "utf8")) => readdirSync(join(root, ".github/workflows")).filter((f) => /\.ya?ml$/.test(f)).flatMap((f) => actionParts(read(`.github/workflows/${f}`)).map((p) => ({ ...p, in: `.github/workflows/${f}` })));

/** Every part, each once for each place it's in, as the files stood at a commit (or as they are now). */
export function everyPart(read = (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : "")) {
  const all = LISTS.flatMap((l) => {
    const text = read(l.file);
    return text ? l.read(text).map((p) => ({ ...p, in: l.in, ships: l.ships !== false && !p.builds })) : [];
  });
  for (const [file, where] of [["api/Dockerfile", "API"], ["web/Dockerfile", "website"]]) {
    const images = imageParts(read(file) || "");
    images.forEach((p, i) => all.push({ ...p, in: where, ships: i === images.length - 1 }));
  }
  const seen = new Map();
  for (const p of all) {
    const key = `${p.in} ${p.kind} ${p.name} ${p.version}`;
    if (!seen.has(key) || (p.ships && !seen.get(key).ships)) seen.set(key, p);
  }
  return [...seen.values()];
}

// ---- asked of each

async function ask(url, options = {}, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000), headers: { "user-agent": "tyrebiter-parts", ...options.headers } });
      if (r.ok || r.status === 404 || i >= tries) return r;
    } catch (e) {
      if (i >= tries) throw new Error(`${new URL(url).host} didn't answer (${e.message})`);
    }
    await new Promise((done) => setTimeout(done, 1500 * i * i));
  }
}

/** What the world's list of known holes (OSV: GitHub's, each language's own, and packages found to be traps) calls each kind of part. */
export const LISTED_AS = { npm: "npm", NuGet: "NuGet", Maven: "Maven", "GitHub Actions": "GitHub Actions", Swift: "SwiftURL" };
const listedName = (p) => (p.kind === "Swift" ? `github.com/${p.name}` : p.name);

/** How bad one is, as whoever listed it says: a trap is always the worst. */
export function howBad(hole) {
  if (/^MAL-/.test(hole.id) || (hole.aliases ?? []).some((a) => /^MAL-/.test(a))) return "trap";
  const said = String(hole.database_specific?.severity ?? "").toLowerCase();
  return { critical: "critical", high: "high", moderate: "moderate", medium: "moderate", low: "low" }[said] ?? "unsaid";
}

/** Whether one stops a change: a trap anywhere; a bad hole in what runs in front of people. What only builds or tests is said, and doesn't stop it. */
export const stops = (part, bad) => bad === "trap" || (part.ships && ["critical", "high", "unsaid"].includes(bad));

/** What's known about each of these parts. */
export async function known(parts, fetched = ask) {
  const asked = parts.filter((p) => LISTED_AS[p.kind]);
  const found = [];
  for (let i = 0; i < asked.length; i += 500) {
    const some = asked.slice(i, i + 500);
    const r = await fetched("https://api.osv.dev/v1/querybatch", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ queries: some.map((p) => ({ version: p.version.replace(/^v/, ""), package: { ecosystem: LISTED_AS[p.kind], name: listedName(p) } })) }),
    });
    if (!r.ok) throw new Error(`The list of known holes answered ${r.status}`);
    (await r.json()).results.forEach((x, k) => (x.vulns ?? []).forEach((v) => found.push({ part: some[k], id: v.id })));
  }
  const holes = new Map();
  for (const id of new Set(found.map((f) => f.id))) holes.set(id, await (await fetched(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`)).json());
  return found.map(({ part, id }) => {
    const hole = holes.get(id);
    const fixed = (hole.affected ?? []).filter((a) => a.package?.name === listedName(part)).flatMap((a) => (a.ranges ?? []).flatMap((x) => (x.events ?? []).map((e) => e.fixed).filter(Boolean)));
    return { part, id, bad: howBad(hole), what: hole.summary ?? "", fixed: [...new Set(fixed)] };
  });
}

/** The day a part came out, from where it's kept; null where nobody says. */
export async function cameOut(part, fetched = ask) {
  if (part.kind === "npm") {
    const r = await fetched(`https://registry.npmjs.org/${encodeURIComponent(part.name)}`);
    return r.ok ? ((await r.json()).time?.[part.version] ?? null) : null;
  }
  if (part.kind === "NuGet") {
    const r = await fetched(`https://api.nuget.org/v3/registration5-gz-semver2/${part.name.toLowerCase()}/${part.version.toLowerCase()}.json`);
    return r.ok ? ((await r.json()).published ?? null) : null;
  }
  if (part.kind === "Maven") {
    const [group, name] = part.name.split(":");
    for (const from of ["https://repo1.maven.org/maven2", "https://dl.google.com/dl/android/maven2", "https://plugins.gradle.org/m2"]) {
      const r = await fetched(`${from}/${group.replaceAll(".", "/")}/${name}/${part.version}/${name}-${part.version}.pom`, { method: "HEAD" });
      if (r.ok && r.headers.get("last-modified")) return new Date(r.headers.get("last-modified")).toISOString();
    }
  }
  return null;
}

/** The parts one list has that another hasn't (the same part in two places is one). */
export function newParts(now, before) {
  const had = new Set(before.map((p) => `${p.kind} ${p.name} ${p.version}`));
  return [...new Map(now.filter((p) => !had.has(`${p.kind} ${p.name} ${p.version}`)).map((p) => [`${p.kind} ${p.name} ${p.version}`, p])).values()];
}

/** Whether a part's been out long enough, and if not, whether somebody has said why it can't wait. */
export function oldEnough(part, out, now, early = []) {
  if (out && now - Date.parse(out) >= WAIT_DAYS * 86_400_000) return true;
  return early.some((e) => e.name === part.name && e.version === part.version && String(e.why ?? "").trim().length >= 10);
}

// ---- asked for by name

const say = (s) => console.log(s);

async function main(what, arg) {
  if (what === "list") {
    const parts = everyPart().map(({ kind, name, version, in: where, ships }) => ({ kind, name, version, in: where, ships }));
    const record = JSON.stringify({ made: new Date().toISOString(), release: process.env.RELEASE ?? "", parts }) + "\n";
    if (arg) writeFileSync(arg, record);
    say(arg ? `${parts.length} parts, ${parts.filter((p) => p.ships).length} of them in front of people: ${arg}` : record);
    return 0;
  }
  if (what === "known") {
    const all = [...everyPart(), ...workflows()];
    const found = await known([...new Map(all.map((p) => [`${p.kind} ${p.name} ${p.version} ${p.ships}`, p])).values()]);
    const waived = JSON.parse(readFileSync(join(root, "scripts/parts-early.json"), "utf8")).holes ?? [];
    let stop = 0;
    for (const f of found.sort((a, b) => Number(stops(b.part, b.bad)) - Number(stops(a.part, a.bad)))) {
      const let_in = waived.find((w) => w.id === f.id && Date.parse(w.until) > Date.now());
      const stopped = stops(f.part, f.bad) && !let_in;
      if (stopped) stop++;
      say(`${stopped ? "STOPS IT" : "said"}: ${f.part.name} ${f.part.version} (${f.part.in}): ${f.bad}, ${f.id}: ${f.what}${f.fixed.length ? ` Fixed in ${f.fixed.join(" or ")}.` : ""}${let_in ? ` Let in until ${let_in.until}: ${let_in.why}` : ""}`);
    }
    say(`${all.length} parts asked about: ${found.length} known holes, ${stop} that stop it.`);
    return stop ? 1 : 0;
  }
  if (what === "new") {
    if (!/^[0-9a-f]{7,40}$/.test(arg ?? "")) throw new Error("Which commit? node scripts/parts.mjs new <commit>");
    const then = (f) => { try { return execFileSync("git", ["show", `${arg}:${f}`], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; } };
    const early = JSON.parse(readFileSync(join(root, "scripts/parts-early.json"), "utf8")).parts ?? [];
    // (a list that wasn't there before has nothing to be held to: the day it's first written down isn't the day its parts came in)
    const listed = new Set(LISTS.filter((l) => then(l.file)).map((l) => l.in));
    const news = newParts(everyPart().filter((p) => listed.has(p.in)), everyPart(then));
    let young = 0;
    for (const p of news) {
      const out = ["npm", "NuGet", "Maven"].includes(p.kind) ? await cameOut(p) : null;
      const checked = ["npm", "NuGet", "Maven"].includes(p.kind);
      const fine = !checked || oldEnough(p, out, Date.now(), early);
      if (!fine) young++;
      say(`${fine ? "fine" : "TOO NEW"}: ${p.kind} ${p.name} ${p.version} (${p.in})${checked ? `, out ${out ? out.slice(0, 10) : "nobody says when"}` : ""}${p.scripts ? ", wants to run a script as it's installed (never let)" : ""}`);
    }
    say(`${news.length} new, ${young} too new. A part goes in once it's ${WAIT_DAYS} days old, or with why it can't wait in scripts/parts-early.json.`);
    return young ? 1 : 0;
  }
  if (what === "pins") {
    let wrong = 0;
    const named = [...workflows(), ...swiftParts(readFileSync(join(root, "ios/project.yml"), "utf8"))];
    for (const [key, p] of new Map(named.map((p) => [`${p.name} ${p.version} ${p.holds}`, p]))) {
      const tags = execFileSync("git", ["ls-remote", "--tags", `https://github.com/${p.name}`, `refs/tags/${p.version}`, `refs/tags/${p.version}^{}`], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
      // (a tag with words of its own is a thing in itself: the commit's the one it points to)
      const is = (tags.find((t) => t.endsWith("^{}")) ?? tags[0] ?? "").split("\t")[0];
      if (is !== p.holds) { wrong++; say(`WRONG: ${key}: that version is ${is || "nowhere to be found"}`); }
    }
    say(wrong ? `${wrong} wrong.` : "Every commit our workflows and the iPhone app name is the version it says it is.");
    return wrong ? 1 : 0;
  }
  throw new Error("node scripts/parts.mjs list | known | new <commit> | pins");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv[2], process.argv[3]).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });
