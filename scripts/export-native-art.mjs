// node --experimental-strip-types scripts/export-native-art.mjs [--check]
// The drawings the native apps share with the website and the first app, so every screen shows the same shapes:
//  - the silhouettes shown when a listing has no photo yet, from the website's web/src/app/shared/car-art.ts (itself
//    rendered from the first website's CarArt);
//  - the line icons (24 x 24, 2-point stroke, round ends), from the first app's mobile/src/ui/art.tsx.
//   Android: vector drawables (res/drawable/art_<name>.xml, ic_<name>.xml) and ArtResources.kt, and the icons under the
//            app's own when it's held (res/mipmap-anydpi/shortcut_<name>.xml: src/lib/glanceWords.ts APP_SHORTCUTS)
//   iPhone:  SVGs in the asset catalogue (Resources/Assets.xcassets/art-<name>, icon-<name>) and ArtNames.swift
//  - the apps' two looks, light and dark, from src/lib/appLooks.ts.
//   Android: ui/Looks.kt, and the window's own colour before the app draws (res/values and values-night/looks.xml)
//   iPhone:  Looks.swift, and the launch screen's and accent's colours in the asset catalogue
//   watch:   its own Looks.swift: the dark one alone, on black
//  - the widths they lay themselves out by, from src/lib/appLayout.ts (Android: ui/Layouts.kt; iPhone: Layouts.swift)
// CI runs it with --check and fails when the apps are out of step.
import fs from 'node:fs';
import { LAYOUT, PRIVATE, SCREENS, SPREADS } from '../src/lib/appLayout.ts';
import { BRIGHT_LINK, DEEP_FLAVOURS, FLAVOURS, LOOKS, RAISED, STRONG } from '../src/lib/appLooks.ts';
import { APP_SHORTCUTS } from '../src/lib/glanceWords.ts';

const root = new URL('../', import.meta.url);
const source = fs.readFileSync(new URL('web/src/app/shared/car-art.ts', root), 'utf8');

// every @case ('name') { <svg:g>…</svg:g> } and the @default (the car)
const shapes = new Map();
for (const m of source.matchAll(/@case \('([a-z-]+)'\) \{\s*<svg:g>([\s\S]*?)<\/svg:g>/g)) shapes.set(m[1], m[2]);
const def = source.match(/@default \{\s*<svg:g>([\s\S]*?)<\/svg:g>/);
if (!def) throw new Error('car-art.ts has no @default shape');
shapes.set('car', def[1]);
if (shapes.size < 10) throw new Error(`only ${shapes.size} shapes found in car-art.ts`);

const VIEW = { w: 300, h: 110 };

/** Each element as { tag, attrs }. The markup is flat: no groups, transforms or nesting inside the shape. */
function elements(markup) {
  const out = [];
  for (const m of markup.matchAll(/<(path|circle|ellipse|rect)\b([^>]*)>/g)) {
    const attrs = {};
    for (const a of m[2].matchAll(/([a-z-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    out.push({ tag: m[1], attrs });
  }
  return out;
}

const n = (v) => Number(Number(v).toFixed(3)).toString();

/** The element's outline as path data (Android's vector drawables only draw paths). */
function pathData({ tag, attrs }) {
  if (tag === 'path') return attrs.d;
  if (tag === 'circle' || tag === 'ellipse') {
    const cx = +attrs.cx, cy = +attrs.cy;
    const rx = tag === 'circle' ? +attrs.r : +attrs.rx, ry = tag === 'circle' ? +attrs.r : +attrs.ry;
    return `M${n(cx - rx)},${n(cy)}a${n(rx)},${n(ry)} 0 1,0 ${n(2 * rx)},0a${n(rx)},${n(ry)} 0 1,0 ${n(-2 * rx)},0Z`;
  }
  // rect, with rounded corners when rx is set
  const x = +attrs.x, y = +attrs.y, w = +attrs.width, h = +attrs.height;
  const r = Math.min(+(attrs.rx ?? attrs.ry ?? 0), w / 2, h / 2);
  if (!r) return `M${n(x)},${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
  return `M${n(x + r)},${n(y)}h${n(w - 2 * r)}a${n(r)},${n(r)} 0 0,1 ${n(r)},${n(r)}v${n(h - 2 * r)}a${n(r)},${n(r)} 0 0,1 ${n(-r)},${n(r)}`
    + `h${n(-(w - 2 * r))}a${n(r)},${n(r)} 0 0,1 ${n(-r)},${n(-r)}v${n(-(h - 2 * r))}a${n(r)},${n(r)} 0 0,1 ${n(r)},${n(-r)}Z`;
}

/** A CSS colour (#RRGGBB or rgba()) as Android's #AARRGGBB, folding in any separate opacity. */
function argb(colour, opacity = 1) {
  let r, g, b, a = 1;
  const hex = colour.match(/^#([0-9a-f]{6})$/i);
  const rgba = colour.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (hex) [r, g, b] = [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
  else if (rgba) { [r, g, b] = rgba.slice(1, 4).map(Number); a = rgba[4] === undefined ? 1 : Number(rgba[4]); }
  else throw new Error(`unknown colour ${colour}`);
  const h2 = (v) => Math.round(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${h2(a * opacity * 255)}${h2(r)}${h2(g)}${h2(b)}`;
}

function vectorDrawable(markup) {
  const paths = elements(markup).map((el) => {
    const a = el.attrs;
    const lines = [`android:pathData="${pathData(el)}"`];
    if (a.fill && a.fill !== 'none') lines.push(`android:fillColor="${argb(a.fill, a['fill-opacity'] ? +a['fill-opacity'] : 1)}"`);
    if (a.stroke && a.stroke !== 'none') {
      lines.push(`android:strokeColor="${argb(a.stroke, a['stroke-opacity'] ? +a['stroke-opacity'] : 1)}"`);
      lines.push(`android:strokeWidth="${a['stroke-width'] ?? 1}"`);
      if (a['stroke-linecap']) lines.push(`android:strokeLineCap="${a['stroke-linecap']}"`);
    }
    return `    <path\n        ${lines.join('\n        ')} />`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/export-native-art.mjs from web/src/app/shared/car-art.ts: don't edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${VIEW.w / 2}dp"
    android:height="${VIEW.h / 2}dp"
    android:viewportWidth="${VIEW.w}"
    android:viewportHeight="${VIEW.h}">
${paths.join('\n')}
</vector>
`;
}

const svg = (markup) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW.w} ${VIEW.h}" width="${VIEW.w}" height="${VIEW.h}">${markup.replace(/<\/(path|circle|ellipse|rect)>/g, '').replace(/<(path|circle|ellipse|rect)\b([^>]*)>/g, '<$1$2/>')}</svg>\n`;

// the icons: one stroke path each; "heartOn" keeps its own colours (a watched listing), "star" is filled
const artTsx = fs.readFileSync(new URL('mobile/src/ui/art.tsx', root), 'utf8');
const iconBlock = artTsx.match(/const ICON: Record<IconName, string> = \{([\s\S]*?)\n\};/);
if (!iconBlock) throw new Error('mobile/src/ui/art.tsx has no ICON map');
const icons = new Map([...iconBlock[1].matchAll(/^\s*([a-zA-Z]+): "([^"]+)",/gm)].map((m) => [m[1], m[2]]));
if (icons.size < 10) throw new Error(`only ${icons.size} icons found in art.tsx`);
const kebab = (s) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
const ICON_LOOK = {
  heartOn: { fill: '#FF4F79', stroke: '#E0305C', width: 2, tint: false },
  star: { fill: '#000000', stroke: '#000000', width: 1.2, tint: true },
};
const iconLook = (name) => ICON_LOOK[name] ?? { fill: null, stroke: '#000000', width: 2, tint: true };

function iconDrawable(name) {
  const look = iconLook(name);
  const lines = [`android:pathData="${icons.get(name)}"`, `android:fillColor="${look.fill ? argb(look.fill) : '#00000000'}"`,
    `android:strokeColor="${argb(look.stroke)}"`, `android:strokeWidth="${look.width}"`, 'android:strokeLineCap="round"', 'android:strokeLineJoin="round"'];
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/export-native-art.mjs from mobile/src/ui/art.tsx: don't edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        ${lines.join('\n        ')} />
</vector>
`;
}

const iconSvg = (name) => {
  const look = iconLook(name);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path d="${icons.get(name)}" fill="${look.fill ?? 'none'}" stroke="${look.stroke}" stroke-width="${look.width}" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`;
};

const names = [...shapes.keys()].sort();
const iconNames = [...icons.keys()].sort();
const files = new Map();
for (const name of names) {
  const id = name.replace(/-/g, '_');
  files.set(`android/app/src/main/res/drawable/art_${id}.xml`, vectorDrawable(shapes.get(name)));
  files.set(`ios/Tyrebiter/Resources/Assets.xcassets/art-${name}.imageset/art-${name}.svg`, svg(shapes.get(name)));
  files.set(`ios/Tyrebiter/Resources/Assets.xcassets/art-${name}.imageset/Contents.json`, JSON.stringify({
    images: [{ filename: `art-${name}.svg`, idiom: 'universal' }],
    info: { author: 'xcode', version: 1 },
    properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'original' },
  }, null, 2) + '\n');
}
for (const name of iconNames) {
  const k = kebab(name);
  files.set(`android/app/src/main/res/drawable/ic_${k.replace(/-/g, '_')}.xml`, iconDrawable(name));
  files.set(`ios/Tyrebiter/Resources/Assets.xcassets/icon-${k}.imageset/icon-${k}.svg`, iconSvg(name));
  files.set(`ios/Tyrebiter/Resources/Assets.xcassets/icon-${k}.imageset/Contents.json`, JSON.stringify({
    images: [{ filename: `icon-${k}.svg`, idiom: 'universal' }],
    info: { author: 'xcode', version: 1 },
    properties: { 'preserves-vector-representation': true, 'template-rendering-intent': iconLook(name).tint ? 'template' : 'original' },
  }, null, 2) + '\n');
}
// what's under the Android app's icon when it's held: each one's line icon in the light look's blue on its grey, 44 across the
// 108 the launcher cuts its own shape from
const SHORTCUT_ICONS = { search: 'search', watchlist: 'heart', listings: 'tag', sell: 'plus' };
for (const id of Object.keys(APP_SHORTCUTS)) {
  const path = icons.get(SHORTCUT_ICONS[id]);
  if (!path) throw new Error(`no icon for the shortcut "${id}"`);
  files.set(`android/app/src/main/res/drawable/shortcut_${id}_mark.xml`, `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/export-native-art.mjs: don't edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group
        android:translateX="32"
        android:translateY="32"
        android:scaleX="1.8333"
        android:scaleY="1.8333">
        <path
            android:pathData="${path}"
            android:fillColor="#00000000"
            android:strokeColor="${argb(LOOKS.light.blue)}"
            android:strokeWidth="2"
            android:strokeLineCap="round"
            android:strokeLineJoin="round" />
    </group>
</vector>
`);
  files.set(`android/app/src/main/res/mipmap-anydpi/shortcut_${id}.xml`, `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/export-native-art.mjs: don't edit by hand. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/shortcut" />
    <foreground android:drawable="@drawable/shortcut_${id}_mark" />
</adaptive-icon>
`);
}
files.set('ios/Tyrebiter/Resources/Assets.xcassets/Contents.json', JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
files.set('android/app/src/main/java/au/com/tyrebiter/app/ui/ArtResources.kt', `// Generated by scripts/export-native-art.mjs from web/src/app/shared/car-art.ts: don't edit by hand.
package au.com.tyrebiter.app.ui

import au.com.tyrebiter.app.R

/** The silhouette for a kind of listing (the website's tb-car-art), or the car when the kind has none. */
fun artResource(type: String?): Int = when (type) {
${names.filter((x) => x !== 'car').map((x) => `    "${x}" -> R.drawable.art_${x.replace(/-/g, '_')}`).join('\n')}
    else -> R.drawable.art_car
}

/** The line icons (the first app's set): tint them, except HeartOn, which keeps its own colours. */
enum class Ico(val res: Int, val tint: Boolean = true) {
${iconNames.map((x) => `    ${x[0].toUpperCase() + x.slice(1)}(R.drawable.ic_${kebab(x).replace(/-/g, '_')}${iconLook(x).tint ? '' : ', tint = false'}),`).join('\n')}
}
`);
files.set('ios/Tyrebiter/Sources/Generated/ArtNames.swift', `// Generated by scripts/export-native-art.mjs from web/src/app/shared/car-art.ts: don't edit by hand.

/// The silhouette for a kind of listing (the website's tb-car-art), or the car when the kind has none.
enum ArtNames {
    static let all: Set<String> = [${names.map((x) => `"${x}"`).join(', ')}]

    static func asset(for type: String?) -> String {
        guard let type, all.contains(type) else { return "art-car" }
        return "art-\\(type)"
    }
}

/// The line icons (the first app's set), as template images except heartOn, which keeps its own colours.
enum Ico: String, CaseIterable {
${iconNames.map((x) => `    case ${x} = "icon-${kebab(x)}"`).join('\n')}
}
`);

// the two looks: every colour by the name appLooks.ts gives it
const LOOK_KEYS = Object.keys(LOOKS.light);
if (LOOK_KEYS.join() !== Object.keys(LOOKS.dark).join()) throw new Error('appLooks.ts: the two looks have different colours');
if (Object.keys(STRONG.light).join() !== Object.keys(STRONG.dark).join()) throw new Error('appLooks.ts: the two stronger looks change different colours');
const rgba = (c) => {
  const m = /^#([0-9A-F]{6})([0-9A-F]{2})?$/.exec(c);
  if (!m) throw new Error(`appLooks.ts: ${c} isn't #RRGGBB or #RRGGBBAA`);
  return { rgb: m[1], a: m[2] ?? 'FF' };
};
const kotlin = (c) => { const { rgb, a } = rgba(c); return `Color(0x${a}${rgb})`; };
const swift = (c) => { const { rgb, a } = rgba(c); return a === 'FF' ? `0x${rgb}` : `0x${rgb}, 0x${a}`; };
const wide = (list, by) => { const rows = []; for (let i = 0; i < list.length; i += by) rows.push(list.slice(i, i + by).join(', ')); return rows; };
files.set('android/app/src/main/java/au/com/tyrebiter/app/ui/Looks.kt', `// Generated by scripts/export-native-art.mjs from src/lib/appLooks.ts, which says what each is for: don't edit by hand.
package au.com.tyrebiter.app.ui

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/** The app's colours in one of its two looks. */
@Immutable
data class Look(
    val dark: Boolean,
${wide(LOOK_KEYS.map((k) => `val ${k}: Color`), 4).map((r) => `    ${r},`).join('\n')}
)

val LightLook = Look(
    dark = false,
${wide(LOOK_KEYS.map((k) => `${k} = ${kotlin(LOOKS.light[k])}`), 4).map((r) => `    ${r},`).join('\n')}
)

val DarkLook = Look(
    dark = true,
${wide(LOOK_KEYS.map((k) => `${k} = ${kotlin(LOOKS.dark[k])}`), 4).map((r) => `    ${r},`).join('\n')}
)

/** A dialog at night: its greys a step lighter than the page it's over. */
val RaisedLook = DarkLook.copy(
${wide(Object.keys(RAISED).map((k) => `${k} = ${kotlin(RAISED[k])}`), 4).map((r) => `    ${r},`).join('\n')}
)

/** The same look for somebody who's asked for more contrast: what changes. */
fun Look.strong(): Look = if (dark) copy(
${wide(Object.keys(STRONG.dark).map((k) => `${k} = ${kotlin(STRONG.dark[k])}`), 4).map((r) => `    ${r},`).join('\n')}
) else copy(
${wide(Object.keys(STRONG.light).map((k) => `${k} = ${kotlin(STRONG.light[k])}`), 4).map((r) => `    ${r},`).join('\n')}
)

/** The flavours, the same in both looks. */
object Flavour {
${Object.entries(FLAVOURS).map(([k, c]) => `    val ${k} = ${kotlin(c)}`).join('\n')}

    val all = setOf(${Object.keys(FLAVOURS).join(', ')})

    /** The two white words go on; dark words go on the rest. */
    val deep = setOf(${DEEP_FLAVOURS.join(', ')})

    /** A link on one of the bright ones. */
    val link = ${kotlin(BRIGHT_LINK)}
}
`);
for (const [look, dir] of [['light', 'values'], ['dark', 'values-night']]) {
  files.set(`android/app/src/main/res/${dir}/looks.xml`, `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/export-native-art.mjs from src/lib/appLooks.ts: don't edit by hand. -->
<resources>
    <!-- the page's colour, behind the app before it draws -->
    <color name="page">${LOOKS[look].bg}</color>${look === 'light' ? `
    <!-- behind each icon under the app's own, when it's held -->
    <color name="shortcut">${LOOKS.light.panel}</color>` : ''}
</resources>
`);
}
files.set('ios/Tyrebiter/Sources/Generated/Looks.swift', `// Generated by scripts/export-native-art.mjs from src/lib/appLooks.ts, which says what each is for: don't edit by hand.
import SwiftUI

/// Tyrebiter's colours: each follows the phone's own look, light or dark (and raised: a sheet's, at night; and strong, by
/// day and by night: for somebody who has Increase Contrast on).
extension Palette {
${LOOK_KEYS.map((k) => `    static let ${k} = Color.look(light: Hex(${swift(LOOKS.light[k])}), dark: Hex(${swift(LOOKS.dark[k])})${RAISED[k] ? `, raised: Hex(${swift(RAISED[k])})` : ''}${STRONG.light[k] ? `, strong: [Hex(${swift(STRONG.light[k])}), Hex(${swift(STRONG.dark[k])})]` : ''})`).join('\n')}
}

/// The flavours, the same in both looks.
extension Palette {
${Object.entries(FLAVOURS).map(([k, c]) => `    static let ${k} = Color(hex: ${swift(c)})`).join('\n')}

    /// Dark words on a bright flavour, or on a white label over a photo: the light look's ink, day and night.
    static let brightInk = Color(hex: ${swift(LOOKS.light.ink)})

    /// A link on a bright flavour.
    static let brightLink = Color(hex: ${swift(BRIGHT_LINK)})

    /// What dark words go on in both looks, and the two flavours white ones go on.
    static let bright: Set<Color> = [.white, ${Object.keys(FLAVOURS).filter((k) => !DEEP_FLAVOURS.includes(k)).join(', ')}]
    static let deep: Set<Color> = [${DEEP_FLAVOURS.join(', ')}]
}
`);
// the watch is dark day and night, on the black every watch app has behind it: one colour each, and no page of its own
files.set('ios/Watch/Sources/Generated/Looks.swift', `// Generated by scripts/export-native-art.mjs from src/lib/appLooks.ts, which says what each is for: don't edit by hand.
import SwiftUI

/// Tyrebiter's colours on a watch: the app's own at night, on black.
enum Palette {
${LOOK_KEYS.filter((k) => k !== 'bg').map((k) => `    static let ${k} = Color(hex: ${swift(LOOKS.dark[k])})`).join('\n')}
}

/// The flavours, as they are everywhere.
extension Palette {
${Object.entries(FLAVOURS).map(([k, c]) => `    static let ${k} = Color(hex: ${swift(c)})`).join('\n')}

    /// Dark words on a bright flavour.
    static let brightInk = Color(hex: ${swift(LOOKS.light.ink)})
}
`);
const component = (c) => { const { rgb } = rgba(c); return { 'color-space': 'srgb', components: { alpha: '1.000', blue: `0x${rgb.slice(4)}`, green: `0x${rgb.slice(2, 4)}`, red: `0x${rgb.slice(0, 2)}` } }; };
for (const [name, key] of [['AccentColor', 'blue'], ['Page', 'bg']]) {
  files.set(`ios/Tyrebiter/Resources/Assets.xcassets/${name}.colorset/Contents.json`, JSON.stringify({
    colors: [{ color: component(LOOKS.light[key]), idiom: 'universal' },
      { appearances: [{ appearance: 'luminosity', value: 'dark' }], color: component(LOOKS.dark[key]), idiom: 'universal' }],
    info: { author: 'xcode', version: 1 },
  }, null, 2) + '\n');
}

// the widths: where the layout changes, what the parts beside each other get, and how far each screen spreads. Each app's own
// compiler holds the list to its screens: one that's missing, or that isn't there any more, doesn't build.
const capital = (k) => k[0].toUpperCase() + k.slice(1);
const spreadsOf = (spread, name) => Object.keys(SCREENS).filter((s) => SCREENS[s] === spread).map(name);
/** A list over as many lines as it needs, 120 or so wide. */
const wrapped = (items, indent) => items.reduce((lines, item) => {
  const last = lines[lines.length - 1];
  if (last && (last + item).length < 118 - indent) lines[lines.length - 1] = `${last}, ${item}`;
  else lines.push(item);
  return lines;
}, []).join(`,\n${' '.repeat(indent)}`);
files.set('android/app/src/main/java/au/com/tyrebiter/app/ui/Layouts.kt', `// Generated by scripts/export-native-art.mjs from src/lib/appLayout.ts, which says what each is for: don't edit by hand.
package au.com.tyrebiter.app.ui

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The widths where the layout changes, and what the parts beside each other get. */
object Layouts {
${Object.entries(LAYOUT).map(([k, v]) => `    val ${k} = ${v}.dp`).join('\n')}
}

/** How far a screen's words and boxes may spread. */
enum class Spread(val max: Dp) { ${Object.entries(SPREADS).map(([k, v]) => `${capital(k)}(${v}.dp)`).join(', ')} }

/** Every screen, and how far its own go. */
val Route.spread: Spread get() = when (this) {
${Object.keys(SPREADS).map((k) => `    ${wrapped(spreadsOf(k, (s) => `is Route.${capital(s)}`), 4)} -> Spread.${capital(k)}`).join('\n')}
}

/** The member's own: never in the picture kept as the app's put away, and never under another app's window (PrivateScreens.kt). */
val Route.isPrivate: Boolean get() = when (this) {
    ${wrapped(PRIVATE.map((s) => `is Route.${capital(s)}`), 4)} -> true
    else -> false
}
`);
files.set('ios/Tyrebiter/Sources/Generated/Layouts.swift', `// Generated by scripts/export-native-art.mjs from src/lib/appLayout.ts, which says what each is for: don't edit by hand.
import CoreGraphics
import TyrebiterKit

/// The widths where the layout changes, and what the parts beside each other get.
enum Layouts {
${Object.entries(LAYOUT).map(([k, v]) => `    static let ${k}: CGFloat = ${v}`).join('\n')}
}

/// How far a screen's words and boxes may spread.
enum Spread: CGFloat {
${Object.entries(SPREADS).map(([k, v]) => `    case ${k} = ${v}`).join('\n')}
}

extension Route {
    /// How far this screen's own go.
    var spread: Spread {
        switch self {
${Object.keys(SPREADS).map((k) => `        case ${wrapped(spreadsOf(k, (s) => `.${s}`), 13)}: .${k}`).join('\n')}
        }
    }

    /// The member's own: never in the picture iOS keeps as the app's put away (PrivateScreens.swift).
    var isPrivate: Bool {
        switch self {
        case ${wrapped(PRIVATE.map((s) => `.${s}`), 13)}: true
        default: false
        }
    }
}
`);

const check = process.argv.includes('--check');
let stale = 0;
for (const [rel, text] of files) {
  const file = new URL(rel, root);
  if (check) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${rel} is out of date: run node --experimental-strip-types scripts/export-native-art.mjs`); stale++; }
  } else {
    fs.mkdirSync(new URL('.', file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}
if (check && stale) process.exit(1);
console.log(check ? `the apps' ${names.length} silhouettes, ${iconNames.length} icons, two looks and layouts are up to date` : `wrote ${files.size} files: ${names.length} silhouettes, ${iconNames.length} icons, two looks, their layouts`);
