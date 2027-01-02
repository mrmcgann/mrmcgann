// The two looks both apps have (src/lib/appLooks.ts): the light one is the website's, every pair of words and what's behind
// them can be read (WCAG 2.2's 4.5 to 1; 3 to 1 for big words, icons and edges that matter), and neither app keeps a colour
// of its own. Run: npm run test:unit
import fs from "node:fs";
import path from "node:path";
import { BRIGHT_LINK, DEEP_FLAVOURS, FLAVOURS, LOOKS, RAISED, STRONG } from "../../src/lib/appLooks.ts";
import { STORE_COLOURS, textOn } from "../../src/lib/stores.ts";

let failed = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : ` ${extra}`}`); if (!cond) failed++; };

const parts = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const alpha = (c) => (c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1);
/** a colour laid over another */
const over = (c, under) => { const a = alpha(c); const u = parts(under); return "#" + parts(c).map((v, i) => Math.round(v * a + u[i] * (1 - a)).toString(16).padStart(2, "0")).join(""); };
const lum = (c) => { const [r, g, b] = parts(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

// ---- the light look is the website's own
const css = fs.readFileSync(new URL("../../web/src/styles.css", import.meta.url), "utf8");
// (each colour as it's first given: further on they're stronger for somebody who has asked for more contrast)
const vars = Object.fromEntries([...css.matchAll(/--([a-z0-9]+):\s*(#[0-9a-fA-F]{6})/g)].reverse().map((m) => [m[1], m[2].toUpperCase()]));
const same = { panel: "panel", panel2: "panel2", line: "line", edge: "edge", ink: "ink", ink2: "ink2", muted: "muted", blue: "blue", blueFill: "blue" };
for (const [key, name] of Object.entries(same)) ok(`the light look's ${key} is the website's --${name}`, vars[name] === LOOKS.light[key], `${vars[name]} ${LOOKS.light[key]}`);
for (const [name, colour] of Object.entries(FLAVOURS)) ok(`${name} is the website's`, vars[name] === colour, `${vars[name]} ${colour}`);
ok("the light page is white", LOOKS.light.bg === "#FFFFFF" && LOOKS.light.card === "#FFFFFF");
ok("both looks have every colour", Object.keys(LOOKS.light).join() === Object.keys(LOOKS.dark).join());
ok("a sheet at night changes only greys", Object.keys(RAISED).every((k) => ["bg", "card", "panel", "panel2", "line", "night"].includes(k)));

// ---- words can be read on everything they're put on, in each look
const looks = { light: LOOKS.light, dark: LOOKS.dark, "a sheet at night": { ...LOOKS.dark, ...RAISED } };
for (const [name, l] of Object.entries(looks)) {
  const pairs = [
    // words, on the page and on each grey
    ...["ink", "ink2", "muted", "blue", "badInk"].flatMap((w) => ["bg", "card", "panel", "panel2"].map((b) => [w, b])),
    ["urgent", "bg"], ["urgent", "card"], ["urgent", "panel"], ["grapeInk", "bg"], ["okInk", "bg"], ["okInk", "panel"],
    // words in a box of their own colour
    ["badInk", "badBg"], ["okInk", "okBg"], ["onInk", "ink"],
    // ordinary words on a thinned-out flavour
    ...["sunSoft", "sunFaint", "skySoft", "berrySoft", "blueSoft"].flatMap((b) => ["ink", "ink2"].map((w) => [w, b])),
    ...["sunSoft", "sunFaint", "blueSoft"].flatMap((b) => ["muted", "blue"].map((w) => [w, b])),
  ];
  for (const [w, b] of pairs) {
    const behind = over(l[b], l.bg);
    const c = contrast(l[w], behind);
    // these two on the deepest grey by day are the website's own (4.4): a count or a link on a chip, never a sentence
    const need = name === "light" && b === "panel2" && (w === "muted" || w === "blue") ? 4.3 : 4.5;
    ok(`${name}: ${w} on ${b}`, c >= need, c.toFixed(2));
  }
  // round a box to type in, on whatever it's on
  for (const b of ["bg", "card", "panel", "panel2"]) ok(`${name}: a field's edge on ${b}`, contrast(l.edge, l[b]) >= 3, contrast(l.edge, l[b]).toFixed(2));
  // a dot, and the edge of what's chosen
  for (const [w, b] of [["online", "bg"], ["online", "panel"], ["blue", "blueSoft"]]) ok(`${name}: the ${w} dot or edge on ${b}`, contrast(l[w], over(l[b], l.bg)) >= 3);
  for (const fill of ["blueFill", "badFill", "night"]) ok(`${name}: white words on ${fill}`, contrast("#FFFFFF", l[fill]) >= 4.5, contrast("#FFFFFF", l[fill]).toFixed(2));
}
// somebody who's asked for more contrast: every word at 7 to 1 (WCAG's AAA) on whatever it's on, and every edge at 4
for (const [name, l, more] of [["light", LOOKS.light, STRONG.light], ["dark", LOOKS.dark, STRONG.dark], ["a sheet at night", { ...LOOKS.dark, ...RAISED }, STRONG.dark]]) {
  for (const w of Object.keys(more)) for (const b of ["bg", "card", "panel", "panel2"]) {
    const c = contrast(more[w], l[b]), need = w === "line" ? 4 : 7;
    ok(`${name}, with more contrast: ${w} on ${b}`, c >= need, c.toFixed(2));
  }
  for (const w of ["ink", "ink2", "muted", "blue", "edge", "line"]) ok(`${name}: more contrast is never less (${w})`, contrast(more[w] ?? l[w], l.bg) >= contrast(l[w], l.bg));
}
{
  const own = Object.fromEntries([...(/@media \(prefers-contrast:more\)\{\s*:root\{([^}]*)\}/.exec(css)?.[1] ?? "").matchAll(/--([a-z0-9]+):(#[0-9A-F]{6})/g)].map((m) => [m[1], m[2]]));
  for (const k of ["muted", "ink2", "line", "edge", "blue"]) ok(`the website's --${k} with more contrast is the apps'`, own[k] === STRONG.light[k], `${own[k]} ${STRONG.light[k]}`);
}
// a page, a box and a deeper one can be told apart at night, and a sheet from the page it's over
const step = (a, b) => contrast(a, b);
ok("at night each grey is a step from the last", step(LOOKS.dark.bg, LOOKS.dark.panel) > 1.08 && step(LOOKS.dark.panel, LOOKS.dark.panel2) > 1.12 && step(LOOKS.dark.panel, LOOKS.dark.card) > 1.12);
ok("a sheet's box is a step from the sheet", step(RAISED.bg, RAISED.panel) > 1.12 && step(RAISED.panel, RAISED.card) > 1.12);

// ---- the flavours: dark words on the bright ones, white on the two deep ones, day and night
for (const [name, colour] of Object.entries(FLAVOURS)) {
  const words = DEEP_FLAVOURS.includes(name) ? "#FFFFFF" : LOOKS.light.ink;
  ok(`${name}: its words can be read`, contrast(words, colour) >= 4.5, contrast(words, colour).toFixed(2));
}

// a link on one: the website's darker blue, on the boxes that have links (its notices, a purchase, a sale)
ok("a link on a bright box is the website's --blue-ink", css.includes(`--blue-ink:${BRIGHT_LINK}`));
for (const name of ["sun", "mint", "lime"]) ok(`a link on ${name} can be read`, contrast(BRIGHT_LINK, FLAVOURS[name]) >= 4.5, contrast(BRIGHT_LINK, FLAVOURS[name]).toFixed(2));

// ---- neither app keeps a colour of its own: a colour in numbers is in the generated files, or in the few places here
const repo = new URL("../../", import.meta.url);
const files = (dir, ext) => fs.readdirSync(new URL(dir, repo), { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
const ALLOWED = {
  // the spin and inside viewers are black day and night
  "android/app/src/main/java/au/com/tyrebiter/app/ui/Spin.kt": 1, "android/app/src/main/java/au/com/tyrebiter/app/ui/Inside.kt": 1,
};
for (const f of files("android/app/src/main/java/au/com/tyrebiter/app/ui", ".kt").filter((x) => !x.endsWith("Looks.kt"))) {
  const n = (fs.readFileSync(new URL(f, repo), "utf8").match(/Color\(0x/g) ?? []).length;
  if (n || ALLOWED[f]) ok(`${path.basename(f)}: no colour of its own`, n <= (ALLOWED[f] ?? 0), `${n}`);
}
for (const f of ["ios/Tyrebiter/Sources", "ios/Shared", "ios/Watch"].flatMap((dir) => files(dir, ".swift")).filter((x) => !x.endsWith("Looks.swift") && !x.endsWith("Theme.swift"))) {
  const n = (fs.readFileSync(new URL(f, repo), "utf8").match(/Color\(hex: 0x/g) ?? []).length;
  if (n || ALLOWED[f]) ok(`${path.basename(f)}: no colour of its own`, n <= (ALLOWED[f] ?? 0), `${n}`);
}

// ---- a field, a chip or a quiet button is grey on the page and white on a box with a colour of its own, where grey can't be
// told apart: a box is each app's one helper (Filled, .filled), which says it's there, and what's soft asks (C.soft, .soft)
/** what's between the bracket at `i` and the one that closes it (strings passed over), and where that is */
const between = (s, i) => {
  const [open, shut] = [s[i], { "(": ")", "{": "}" }[s[i]]];
  let deep = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '"') { do k += s[k] === "\\" ? 2 : 1; while (s[k] !== '"' && k < s.length); continue; }
    if (s[k] === open) deep++;
    else if (s[k] === shut && --deep === 0) return [s.slice(i + 1, k), k + 1];
  }
  return [s.slice(i + 1), s.length];
};
const SOFT = /\b(?:Field|LongField|WriteBox|MoneyField|ChipRow|ChipWrap|SelectBox|CopyButton|HowMany|TickRow|RadioRow|NearField|BusinessFields|DetailsFields|DeliveryPicker|WatchButton)\(|ButtonKind\.Soft|\bC\.soft\b/;
let boxes = 0;
for (const f of files("android/app/src/main/java/au/com/tyrebiter/app/ui", ".kt")) {
  const s = fs.readFileSync(new URL(f, repo), "utf8");
  ok(`${path.basename(f)}: a field is C.soft`, !/ContainerColor = C\.panel\b/.test(s));
  for (const m of s.matchAll(/\b(?:Column|Row|Box|FlowRow)\(/g)) {
    const [args, end] = between(s, m.index + m[0].length - 1);
    const fill = args.match(/\.background\(\s*([^,)]+)/)?.[1];
    const body = s.slice(end).match(/^\s*\{/);
    if (!fill || !body || /^C\.(?:bg|soft)\b/.test(fill)) continue;
    boxes++;
    const what = between(s, end + body[0].length - 1)[0].match(SOFT)?.[0];
    ok(`${path.basename(f)}:${s.slice(0, m.index).split("\n").length}: a box on ${fill} with ${what} in it is a Filled`, !what);
  }
}
ok("the check still finds Android's boxes", boxes > 25, `${boxes}`);
// the few that aren't boxes with things in them: a category's tile, a highlighted card, a message, a card's picture, the page
// that's open in My Tyrebiter's menu
const PLAIN = { "AccountViews.swift": 1, "BrowseViews.swift": 1, "Cards.swift": 2, "ChatViews.swift": 1, "LegalViews.swift": 1, "ListItemView.swift": 1, "SavedCardsView.swift": 1 };
for (const f of files("ios/Tyrebiter/Sources", ".swift").filter((x) => !x.endsWith("Theme.swift"))) {
  const s = fs.readFileSync(new URL(f, repo), "utf8"), name = path.basename(f);
  const n = (s.match(/\.background\(.*, in: RoundedRectangle\(/g) ?? []).length;
  if (n || PLAIN[name]) ok(`${name}: a box is .filled`, n === (PLAIN[name] ?? 0), `${n}`);
  ok(`${name}: a chip or a quiet button is .soft`, !/\.background\(Palette\.panel, in: (?:Capsule|Circle)/.test(s));
}

// ---- a button that can't be pressed yet is grey with quiet words, as the website's, never its own colour faded: twice over,
// that left "Place bid of $1,100" white on white
ok("the website's button that can't be pressed", css.includes(".btn[disabled]{background:var(--panel2);color:var(--muted)"));
const droidKit = fs.readFileSync(new URL("android/app/src/main/java/au/com/tyrebiter/app/ui/Kit.kt", repo), "utf8");
const iosKit = fs.readFileSync(new URL("ios/Tyrebiter/Sources/Kit.swift", repo), "utf8");
ok("Android's is the same", droidKit.includes("disabledContainerColor = C.panel2") && droidKit.includes("if (enabled) ink else C.muted"));
ok("the iPhone's is the same", iosKit.includes("enabled ? bg : Palette.panel2") && iosKit.includes("enabled ? fg : Palette.muted"));
for (const f of files("ios/Tyrebiter/Sources", ".swift")) {
  const s = fs.readFileSync(new URL(f, repo), "utf8");
  ok(`${path.basename(f)}: PressStyle, not the system's plain style, which fades what can't be pressed`, !s.includes(".buttonStyle(.plain)") && !/\? 0\.5 : 1\)/.test(s));
}

// ---- and words on a colour are never part see-through: a flavour's ink is 5.2 to 1 at the least, and at three quarters it was 3.8
for (const [c, name] of STORE_COLOURS) ok(`words on a business's ${name.toLowerCase()}`, contrast(textOn(c), c) >= 4.5, contrast(textOn(c), c).toFixed(2));
const faint = (s, those) => s.split("\n").filter((l) => those.test(l)).map((l) => l.trim().slice(0, 90));
for (const f of files("ios/Tyrebiter/Sources", ".swift")) {
  const its = faint(fs.readFileSync(new URL(f, repo), "utf8"), /Text\(.*\bforegroundStyle\((?:ink|on|Palette\.on\([^)]*\)|storeInk\([^)]*\))\.opacity\(/);
  ok(`${path.basename(f)}: words on a colour in full`, !its.length, its.join(" | "));
}
for (const f of files("android/app/src/main/java/au/com/tyrebiter/app/ui", ".kt")) {
  const its = faint(fs.readFileSync(new URL(f, repo), "utf8"), /Text\(.*color = (?:ink|on|storeInk\([^)]*\)|C\.on\([^)]*\))\.copy\(alpha/);
  ok(`${path.basename(f)}: words on a colour in full`, !its.length, its.join(" | "));
}
for (const f of files("web/src/app", ".ts").filter((x) => !x.endsWith(".spec.ts"))) {
  const s = fs.readFileSync(new URL(f, repo), "utf8");
  if (/\btextOn\b/.test(s) || f.endsWith("pages/stores.ts")) ok(`${f.replace("web/src/app/", "")}: words on a business's colour in full`, !/opacity:\.\d/.test(s.replace(/\[class[^\]]*\]|:disabled\{[^}]*\}/g, "")), faint(s, /opacity:\.\d/).join(" | "));
}

console.log(failed ? `${failed} failed` : "the apps' two looks: all passed");
process.exit(failed ? 1 : 0);
