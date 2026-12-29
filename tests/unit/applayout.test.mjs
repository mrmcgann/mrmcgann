// How both apps lay themselves out on more than a phone (src/lib/appLayout.ts): the widths leave room for what's put side by
// side, both apps know the same screens, neither goes by what the device is called or which way it's held (only by its
// window), either way up and any size is allowed, and the keyboard does the same in both. Run: npm run test:unit
import fs from "node:fs";
import path from "node:path";
import { LAYOUT as L, SCREENS, SPREADS } from "../../src/lib/appLayout.ts";

let failed = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : ` ${extra}`}`); if (!cond) failed++; };
const repo = new URL("../../", import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, repo), "utf8");
const files = (dir, ext) => fs.readdirSync(new URL(dir, repo), { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
const ANDROID = "android/app/src/main/java/au/com/tyrebiter/app/ui", IOS = "ios/Tyrebiter/Sources";
/** What the code does, without what it says about it. */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

// ---- the widths
ok("the layout changes at wider and wider windows", 430 < L.side && L.side < L.two && L.two < L.named && L.menu < L.menuNamed);
const inside = L.two - 2 * L.gutterWide - L.between;
ok("two columns: what's beside the filters is wider than they are", inside - L.filters >= L.filters, `${inside - L.filters}`);
ok("two columns: a listing's photos are wider than its price", inside - L.price >= 340, `${inside - L.price}`);
ok("beside the filters there are two cards across, or more", Math.floor((inside - L.filters + 18) / (L.card + 18)) >= 1 && Math.floor((1024 - L.menu - 2 * L.gutterWide - L.between - L.filters + 18) / (L.card + 18)) >= 2);
ok("My Tyrebiter's menu leaves its page a form's width on a tablet on its side", 1280 - L.menu - L.account - 2 * L.gutterWide >= SPREADS.form);
ok("the menu with names leaves a full page beside it", L.named - L.menuNamed >= 1200);
ok("a page to read is no wider than words can be followed", SPREADS.page <= 760 && SPREADS.form <= SPREADS.page && SPREADS.narrow <= SPREADS.form && SPREADS.full > SPREADS.page);
ok("a dialog is no wider than a form", L.sheet <= SPREADS.form);

// ---- the screens: each app's own compiler holds the list to its routes; here, that it's the same list both ways
const lower = (s) => s[0].toLowerCase() + s.slice(1);
const swiftRoutes = [...code(read("ios/TyrebiterKit/Sources/TyrebiterKit/Route.swift")).split("static func formValue")[0].matchAll(/^    case (.*)$/gm)]
  .flatMap((m) => m[1].replace(/\([^)]*\)/g, "").split(",").map((x) => x.trim())).sort();
const kotlinRoutes = [...code(read(`${ANDROID}/Routes.kt`)).matchAll(/data (?:object|class) (\w+)(?:\([^\n]*\))? : Route\b/g)].map((m) => lower(m[1])).sort();
const names = Object.keys(SCREENS).sort();
ok("the iPhone app's screens are all in the list", swiftRoutes.join() === names.join(), swiftRoutes.filter((x) => !names.includes(x)).concat(names.filter((x) => !swiftRoutes.includes(x))).join());
ok("the Android app's screens are all in the list", kotlinRoutes.join() === names.join(), kotlinRoutes.filter((x) => !names.includes(x)).concat(names.filter((x) => !kotlinRoutes.includes(x))).join());

// ---- by the window, never the device: an iPad's window can be a phone's size, and an open folding phone has a tablet's room
const byDevice = {
  ".swift": /userInterfaceIdiom|(?:horizontal|vertical)SizeClass|UIScreen\.main|UIDevice\.current\.orientation|interfaceOrientation/,
  ".kt": /\bconfiguration\.orientation|ORIENTATION_(?:LANDSCAPE|PORTRAIT)|(?:screenWidth|screenHeight|smallestScreenWidth)Dp|requestedOrientation|\bisTablet\b/i,
};
// but for one screen in each: a 360° spin's pictures are wider than they're tall, so its camera's kept on its side while it's
// open (build 17), and asks which way the screen's turned to know which way is up. What's over the camera is still laid out by
// its window
const SPIN_CAMERA = { "SpinCamera.kt": /requestedOrientation/g, "SpinCameraView.swift": /interfaceOrientation/g };
const cameras = [];
for (const f of [...files(IOS, ".swift"), ...files("android/app/src/main/java", ".kt")]) {
  const name = path.basename(f), its = SPIN_CAMERA[name];
  let text = code(read(f));
  if (its && its.test(text)) cameras.push(name);
  if (its) text = text.replace(its, "");
  const said = text.match(byDevice[path.extname(f)])?.[0];
  if (said) ok(`${name}: laid out by its window`, false, said);
}
ok("only a spin's camera asks to be turned", cameras.sort().join() === Object.keys(SPIN_CAMERA).sort().join(), cameras.join());
ok("the check read both apps", files(IOS, ".swift").length > 40 && files("android/app/src/main/java", ".kt").length > 40);
// a number of its own for how wide a window has to be would drift from the other app's
for (const f of [`${ANDROID}/Window.kt`, `${IOS}/Window.swift`]) ok(`${path.basename(f)}: its widths are the list's`, !/[<>]=? ?(?:600|840|1440)\b/.test(code(read(f))));

// ---- any way up, and any size
const manifest = read("android/app/src/main/AndroidManifest.xml");
ok("Android: never held to one way up or one shape", !/screenOrientation|maxAspectRatio|resizeableActivity="false"/.test(manifest) && manifest.includes('android:resizeableActivity="true"'));
ok("Android: dragged to another size, it's laid out again without starting over", ["orientation", "screenSize", "smallestScreenSize", "screenLayout"].every((k) => manifest.match(/configChanges="([^"]*)"/)?.[1].split("|").includes(k)));
ok("Android: a Chromebook without a touch screen can have it", /hardware\.touchscreen" android:required="false"/.test(manifest));
const project = read("ios/project.yml");
const turns = (key) => project.split(`${key}:`)[1]?.split(/\n {8}[#\w]/)[0].match(/UIInterfaceOrientation\w+/g) ?? [];
ok("iPhone: upright or on its side", ["Portrait", "LandscapeLeft", "LandscapeRight"].every((w) => turns("UISupportedInterfaceOrientations").includes(`UIInterfaceOrientation${w}`)), turns("UISupportedInterfaceOrientations").join());
ok("iPad: any way up", turns("UISupportedInterfaceOrientations~ipad").length === 4, turns("UISupportedInterfaceOrientations~ipad").join());
ok("iPad: in a window of any size", !project.includes("UIRequiresFullScreen") && /TARGETED_DEVICE_FAMILY: "?1,2/.test(project));

// ---- the same keys do the same things: Ctrl on a Chromebook, Command on an iPad
const droidKeys = Object.fromEntries([...read(`${ANDROID}/Keys.kt`).matchAll(/^    (\w+)\(KeyEvent\.KEYCODE_(\w), ([^)\n]+)\)/gm)].map((m) => [m[2], m[3].replaceAll('"', "")]));
const iosKeys = read(`${IOS}/Keys.swift`);
ok("Android's keys", Object.keys(droidKeys).sort().join("") === "1234FNR", JSON.stringify(droidKeys));
ok("searching and loading it again are on the same keys, with the same names", ["F", "R"].every((k) => iosKeys.includes(`Button("${droidKeys[k]}")`) && iosKeys.split(`Button("${droidKeys[k]}")`)[1].split("\n")[0].includes(`.keyboardShortcut("${k.toLowerCase()}")`)));
ok("so is starting a listing", /listItem\(id: nil\)\) \}\.keyboardShortcut\("n"\)/.test(iosKeys) && droidKeys.N === "Start a listing");
ok("and the tabs, by number", iosKeys.includes("AppTab.allCases.enumerated()") && iosKeys.includes('KeyEquivalent(Character("\\(n + 1)"))'));

// ---- words held to one line: Android leaves out what doesn't fit without a word (an iPhone puts "…"), so each says so or gets smaller
const cut = files(ANDROID, ".kt").flatMap((f) => code(read(f)).split("\n").map((l, i) => [`${f.split("/").pop()}:${i + 1}`, l]))
  .filter(([, l]) => /maxLines = 1\b/.test(l) && !/overflow = TextOverflow\.Ellipsis|autoSize = /.test(l)).map(([at]) => at);
ok("Android: words that don't fit their line say so", !cut.length, cut.join(", "));
// "$326" without "Weekly*" is a loan's cost with how often you pay it left off
const figures = [read(`${ANDROID}/Finance.kt`).split("private fun Figure(")[1].split("\n}\n")[0], read(`${IOS}/FinanceViews.swift`).split("private func figure(")[1].split("\n    }\n")[0]];
ok("a loan's figures go on to a second line, never cut or made smaller than each other", figures.every((x) => x.length > 100 && !/maxLines|lineLimit|minimumScaleFactor|autoSize/.test(x)));

console.log(failed ? `${failed} failed` : "the apps' layouts: all passed");
process.exit(failed ? 1 : 0);
