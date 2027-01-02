// Both apps, for somebody who uses them with a screen reader, a switch, their voice or a keyboard (build 30; register section 135): what can be pressed says
// it can, what's typed in says what it's for and has an edge that can be seen, and what's said aloud as something changes goes through the one helper in each,
// since said any other way it's missed or said twice. What only a device can tell (an order that makes sense, a name that does) is Android's pictures with
// words twice the size, and Apple's own audit of each screen (ios/Audit). Run: npm run test:unit
import fs from "node:fs";
import path from "node:path";

let failed = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : ` ${extra}`}`); if (!cond) failed++; };
const repo = new URL("../../", import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, repo), "utf8");
const files = (dir, ext) => fs.readdirSync(new URL(dir, repo), { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
const ANDROID = "android/app/src/main/java/au/com/tyrebiter/app/ui", IOS = "ios/Tyrebiter/Sources";
/** What the code does, without what it says about it (as long as it was, so a place in one is the same place in the other). */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\/|(?<=^\s*)\/\/.*$|(?<=\s)\/\/ .*$/gm, (c) => c.replace(/[^\n]/g, " "));
/** From an opening bracket to the one that closes it. */
const within = (s, from, open = "(", close = ")") => {
  let deep = 0;
  for (let i = s.indexOf(open, from); i < s.length; i++) {
    if (s[i] === open) deep++;
    else if (s[i] === close && --deep === 0) return s.slice(s.indexOf(open, from), i + 1);
  }
  return s.slice(from);
};
const line = (s, at) => s.slice(0, at).split("\n").length;

// ---- Android
const kt = files(ANDROID, ".kt").map((f) => [path.basename(f), code(read(f))]);
const pressed = [], typed = [], alive = [];
for (const [f, s] of kt) {
  for (const m of s.matchAll(/\.(clickable|combinedClickable|toggleable|selectable)\(/g)) {
    // (the dots on a spin are for eyes and fingers alone: each is a button in the list under it)
    if (!/\brole = /.test(within(s, m.index)) && f !== "Spots.kt") pressed.push(`${f}:${line(s, m.index)}`);
  }
  for (const m of s.matchAll(/(?<![\w.])(?:Outlined|Basic)?TextField\(/g)) {
    const its = within(s, m.index);
    if (!/\.fieldEdge\(/.test(its) || !/\.called\(/.test(its)) typed.push(`${f}:${line(s, m.index)}`);
  }
  if (/\bliveRegion = /.test(s)) alive.push(f);
}
ok("Android: everything that can be pressed says what it is (a button, a switch, one of several)", !pressed.length, pressed.join(", "));
ok("Android: everything that's typed in says what it's for, and has an edge", !typed.length, typed.join(", "));
// a live region only speaks when something in it changes while it's there: what comes with its words goes through Said, Asked, Aloud or Notice (Forms.kt).
// These are on the screen all along, and change
const ALL_ALONG = ["Couriers.kt", "DealerSpins.kt", "Forms.kt", "SpinCamera.kt", "SpotsEditor.kt", "StoreMap.kt"];
ok("Android: what's said as it comes goes through the app's own helper", [...new Set(alive)].sort().join() === ALL_ALONG.join(), [...new Set(alive)].join(", "));
ok("Android: a box's name is never in place of what's typed in it", !kt.some(([, s]) => [...s.matchAll(/(?<![\w.])(?:Outlined|Basic)?TextField\(/g)].some((m) => /contentDescription/.test(within(s, m.index)))));
// words that are big take the lines they need: a number of lines is lines(n) (Window.kt), which stops counting then. Not a bidder's made-up name, which is blurred
// for everyone, the tabs along the foot, or a price that gets smaller until it fits
const held = kt.flatMap(([f, s]) => [...s.matchAll(/\bmaxLines = (?!lines\(|maxLines\b)/g)].map((m) => [f, s.slice(s.lastIndexOf("\n", m.index), m.index)]))
  .filter(([f, its]) => !(/Text\(bidder,/.test(its) || /Text\(t\.title,/.test(its) && ["App.kt", "Window.kt"].includes(f) || /autoSize = /.test(its)));
ok("Android: words held to so many lines have as many as they need once they're big", !held.length, held.map(([f, its]) => `${f}: ${its.trim().slice(0, 60)}`).join(", "));
ok("Android: the check read the app", kt.length > 40);

// ---- the iPhone
const swift = [...files(IOS, ".swift"), ...files("ios/Shared", ".swift"), ...files("ios/Watch/Sources", ".swift")].map((f) => [path.basename(f), code(read(f))]);
const nameless = [], boxes = [], said = [], taps = [];
for (const [f, s] of swift) {
  // a button that's only a picture
  for (const m of s.matchAll(/\blabel: \{/g)) {
    const its = within(s, m.index, "{", "}"), after = s.slice(m.index + its.length, m.index + its.length + 420);
    if (/\b(?:Image|Glyph)\(/.test(its) && !/\bText\(|\bLabel\(|accessibilityLabel|[a-z]\w+View\(|Card\(|Row\(|\w+\(/.test(its.replace(/\b(?:Image|Glyph)\([^\n]*/g, "")) && !/accessibilityLabel/.test(after)) nameless.push(`${f}:${line(s, m.index)}`);
  }
  for (const m of s.matchAll(/(?<![\w.])(?:TextField|SecureField|TextEditor)\(("")?/g)) {
    // (a box with words of its own to start with is called that; a large one never is, nor one that starts with nothing)
    const after = s.slice(m.index, m.index + 1500), needs = m[1] !== undefined || m[0].startsWith("TextEditor");
    if (needs && !/accessibilityLabel/.test(after)) boxes.push(`${f}:${line(s, m.index)} has no name`);
    if (!/\.fieldEdge\(/.test(after) && !["Forms.swift", "SearchViews.swift"].includes(f)) boxes.push(`${f}:${line(s, m.index)} has no edge`);
  }
  if (/AccessibilityNotification|UIAccessibility\.post/.test(s)) said.push(f);
  // pressed with a finger, and nothing to say so: only what has a button of its own for it
  if (/\.onTapGesture\b/.test(s)) taps.push(f);
}
ok("iPhone: a button that's only a picture has a name", !nameless.length, nameless.join(", "));
ok("iPhone: everything that's typed in has a name and an edge", !boxes.length, boxes.join(", "));
ok("iPhone: what's said aloud goes through the one helper (but the bid box's own, which is the watch's too)", said.sort().join() === "BidModel.swift,Forms.swift", said.join(", "));
ok("iPhone: nothing's pressed that a screen reader can't press (a spin's and the inside's dots have a button each under them)", [...new Set(taps)].sort().join() === "InsideView.swift,SpinView.swift", [...new Set(taps)].join(", "));
const few = swift.filter(([f]) => fs.existsSync(new URL(`${IOS}/${f}`, repo))).flatMap(([f, s]) => [...s.matchAll(/\.lineLimit\((?!\d\.\.\.)/g)].map((m) => [f, s.slice(s.lastIndexOf("\n", m.index), m.index + 90)]))
  .filter(([f, its]) => f !== "BigWords.swift" && !(/Text\(bidder\)/.test(its) || /(?:Text\(tab\.title\)|WholeWords\(tab\.title, )/.test(its) && f === "Window.swift" || /minimumScaleFactor/.test(its) || /reservesSpace/.test(its)));
ok("iPhone: words held to so many lines have as many as they need once they're big", !few.length, few.map(([f, its]) => `${f}: ${its.trim().slice(0, 60)}`).join(", "));
// (the system's own way of drawing one sets its words down the middle: two lines of a link at the left of a page then start in different places)
const links = [], outside = [];
for (const [f, s] of swift.filter(([x]) => fs.existsSync(new URL(`${IOS}/${x}`, repo)))) for (const m of s.matchAll(/(?<![\w.])Button\(/g)) {
  let i = m.index + 6 + within(s, m.index + 6, "(", ")").length;
  for (let open; (open = /^(?:\s*label:)? *\{/.exec(s.slice(i, i + 200))); ) i += open[0].length - 1 + within(s, i + open[0].length - 1, "{", "}").length;
  const its = [];
  for (let next; (next = /^\s*(\.[a-zA-Z]+)(\(| \{)?/.exec(s.slice(i, i + 200))); ) {
    const at = i + next[0].length;
    i = next[2] ? at - 1 + within(s, at - 1, next[2].trim(), next[2] === "(" ? ")" : "}").length : at;
    its.push(next[1]);
  }
  if (its.includes(".foregroundStyle") && !its.includes(".buttonStyle")) links.push(`${f}:${line(s, m.index)}`);
  // (what's put on the button itself is drawn round it, and can't be pressed)
  if (its.includes(".background") || its.includes(".filled")) outside.push(`${f}:${line(s, m.index)}`);
}
// (and one that goes to another screen; in a list of the system's own, each is a row of its own)
for (const [f, s] of swift.filter(([x]) => x !== "SearchViews.swift" && fs.existsSync(new URL(`${IOS}/${x}`, repo)))) for (const m of s.matchAll(/(?<![\w.])NavigationLink\(/g)) {
  let i = m.index + 14 + within(s, m.index + 14, "(", ")").length;
  const open = /^\s*\{/.exec(s.slice(i, i + 20));
  if (!open) continue;
  const its = within(s, i + open[0].length - 1, "{", "}");
  i += open[0].length - 1 + its.length;
  if (/^\{\s*Text\(/.test(its) && /foregroundStyle\(Palette\.blue\)/.test(its) && !/^\s*(?:\.\w+\([^()]*\)\s*)*\.buttonStyle\(/.test(s.slice(i, i + 200))) links.push(`${f}:${line(s, m.index)}`);
}
ok("iPhone: a link's words line up, however many lines they need (LinkStyle)", !links.length, links.join(", "));
ok("iPhone: a pill's pressed anywhere on it, not only on its words", !outside.length, outside.join(", "));
// (three times the size, "Notifications." by itself is wider than a phone: `WholeWords` makes a heading, or the words that say what a row is, a little smaller rather
// than break one in two. But for words of two kinds in one line, and a business's first letter where it has no logo)
const broken = swift.filter(([f]) => fs.existsSync(new URL(`${IOS}/${f}`, repo))).flatMap(([f, s]) => [...s.matchAll(/(?<!\w)Text\(/g)].flatMap((m) => {
  const its = within(s, m.index + 4, "(", ")"), after = s.slice(m.index + 4 + its.length, m.index + 4 + its.length + 300);
  const joined = /\+\s*$/.test(s.slice(Math.max(0, m.index - 12), m.index)) || /^\s*(?:\.\w+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*)+\+\s/.test(after);
  return /^\s*\.font\(Txt\.(d2|d3|h|title|strong|price)\)/.test(after) && !joined && !/prefix\(1\)/.test(its) ? [`${f}:${line(s, m.index)}`] : [];
}));
ok("iPhone: no heading's words, nor a row's, are broken in two (WholeWords)", !broken.length, broken.join(", "));
// (how wide a word comes out is SwiftUI's to say: a sum of our own, from the system's other ruler, let "accessorie/s" by)
ok("iPhone: whether a word fits is found by setting it, never worked out", /Text\(longest\)\.font\(face\.font\)\.hidden\(\)/.test(read(`${IOS}/BigWords.swift`)) && !swift.some(([, s]) => /UIFontMetrics/.test(s)));
// (what a box says before anything's typed was cut to its first line: "Ask about it…")
const loose = swift.flatMap(([f, s]) => [...s.matchAll(/(?<!\w)TextEditor\(/g)].map((m) => `${f}:${line(s, m.index)}`)).filter((at) => !at.startsWith("Forms.swift:"));
ok("iPhone: every box for more than a line is the one that grows with their words (TypingBox)", !loose.length && /AsTallAsBoth \{/.test(read(`${IOS}/Forms.swift`)), loose.join(", "));
// (and what looks for the rest, with words as big as they go: WORDS=1 draws a box round any that are cut short or broken in two)
ok("iPhone: the pictures can look for words that are cut short or broken in two, all the way down each screen", /textRenderer\(WordFinder\(\)\)/.test(read("ios/Pictures/PicturesApp.swift"))
  && /layout\.isTruncated \|\| Self\.broken\(layout\)/.test(read("ios/Pictures/WordFinder.swift")) && /TYREBITER_WORDS/.test(read("ios/Pictures/draw.sh")));
ok("iPhone: the check read the app", swift.length > 50);

// ---- and the pictures that show what it's like: the main screens with words twice the size
const pictures = read("android/app/src/screenshotTest/kotlin/au/com/tyrebiter/app/Screens.kt");
const big = [...pictures.matchAll(/@Preview\(name = "([^"]+), twice the size"[^)]*fontScale = 2f\)/g)].map((m) => m[1]);
ok("Android: the main screens are drawn with words twice the size", ["Discover", "Search results", "Listing, bidding", "Confirm a bid", "Sign in", "Watchlist", "Balance", "Purchase, to pay", "Help"].every((n) => big.includes(n)) && big.length >= 30, big.join(", "));
ok("Android: every picture looks at its own words (and GitHub says when any are cut short or broken in two)", !/\bTyrebiterTheme\b/.test(pictures) && /private fun Frame\([\s\S]{0,900}?\n {8}Drawn \{/.test(pictures)
  && /-s app\/build\/words\.txt/.test(read(".github/workflows/rebuild.yml")));

console.log(failed ? `\nappaccess: ${failed} failed` : "\nappaccess: all passed");
process.exit(failed ? 1 : 0);
