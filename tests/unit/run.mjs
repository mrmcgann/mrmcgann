// npm run test:unit [-- search finance]: every unit test here (tests/unit/<name>.test.mjs), or the ones named, each on its
// own. A new one is run without being listed anywhere: while package.json named each, two were written and CI never ran them.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const wanted = process.argv.slice(2);
const names = fs.readdirSync(here).filter((f) => f.endsWith(".test.mjs")).map((f) => f.slice(0, -".test.mjs".length)).filter((n) => !wanted.length || wanted.includes(n)).sort();
const missing = wanted.filter((n) => !names.includes(n));
if (missing.length || !names.length) { console.error(`no unit test called ${missing.join(", ") || "anything"}`); process.exit(2); }

const failed = [];
for (const name of names) {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", `${here}${name}.test.mjs`], { cwd: `${here}../..`, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const said = `${run.stdout ?? ""}${run.stderr ?? ""}`.trimEnd();
  if (run.status === 0) { console.log(`ok    ${name}: ${said.split("\n").at(-1)}`); continue; }
  failed.push(name);
  // what failed, without the hundreds that passed
  console.log(`FAIL  ${name}\n${said.split("\n").filter((l) => !/^\s*(?:PASS|ok)\b/.test(l)).join("\n")}\n`);
}
console.log(failed.length ? `\n${failed.length} of ${names.length} failed: ${failed.join(", ")}` : `\nall ${names.length} passed`);
process.exit(failed.length ? 1 : 0);
