// The accessibility robot (tests/access) goes to every page of the website there is: one that's added and not in its list fails here. And what every page
// is held to by reading it: the things a robot in a browser can't see, or only would on a page that happens to have one.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (f) => fs.readFileSync(ROOT + f, "utf8");
const { ALL, ELSEWHERE } = await import("../access/pages.mjs");

/** Every address in a file of routes, under what it's under. */
const routes = (file, base) => [...read(file).matchAll(/\bpath: '([^']*)'/g)].map(([, p]) => `${base}${p ? `/${p}` : ""}` || "/");
const top = routes("web/src/app/app.routes.ts", "").filter((p) => !["/account", "/dealer", "/admin", "/**"].includes(p));
const there = [...top, ...routes("web/src/app/pages/member/routes.ts", "/account"), ...routes("web/src/app/pages/dealer/routes.ts", "/dealer"), ...routes("web/src/app/pages/admin/routes.ts", "/admin")];
const gone = ALL.flatMap(([, pages]) => pages.map(([, at]) => at.split(/[?#]/)[0]));

test("the robot goes to every page there is", () => {
  assert.ok(there.length > 150, `only ${there.length} routes read`);
  // (an address with its own name wins over one that takes anything)
  const plain = new Set(there.filter((p) => !p.includes(":")));
  const missed = there.filter((route) => !(route in ELSEWHERE) && !gone.some((at) => {
    if (at === route) return true;
    if (plain.has(at) || !route.includes(":")) return false;
    return new RegExp(`^${route.replace(/:[a-z]+/gi, "[^/]+")}$`).test(at);
  }));
  assert.deepEqual(missed, [], "add each to tests/access/pages.mjs, with something on it (everything.mjs), or to ELSEWHERE with why not");
  for (const at of Object.keys(ELSEWHERE)) assert.ok(there.includes(at), `${at} isn't a page any more`);
});

test("nobody's looked at twice under one name", () => {
  const names = ALL.flatMap(([, pages]) => pages.map(([name]) => name));
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

test("a button of our team's that only draws the page again says it worked", () => {
  const silent = [];
  for (const f of fs.readdirSync(new URL("../../web/src/app/pages/admin/", import.meta.url)).filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"))) {
    const page = fs.readFileSync(new URL(`../../web/src/app/pages/admin/${f}`, import.meta.url), "utf8");
    for (const [it] of page.matchAll(/<tb-staff-action(?:(?!\/>)[^])*?\/>/g)) if (/\(done\)="\w+\.load\(\)"/.test(it) && !/ says /.test(it)) silent.push(`${f}: ${/\[label\]="([^"]+)"/.exec(it)?.[1]}`);
  }
  assert.deepEqual(silent, [], "add `says`, or show what the API said back in a role=\"status\"");
});
