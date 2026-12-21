// node --experimental-strip-types --no-warnings scripts/export-status-site.mjs [--check]
// The status page kept apart from the site (status.<domain>; docs/legal-basis.md section 56), as the files the API puts
// on the page's own server (api/src/Tyrebiter.Api/Status/, built into the API; Services/StatusSite.cs uploads them):
//  - status-words.<hash>.js and status-site.<hash>.js: src/lib/statusWords.ts and src/lib/statusSite.ts as the browser
//    runs them, their types stripped and nothing else changed (the site's script then starts the page);
//  - status.<hash>.css: web/status-site/status.css after the website's colours (web/src/styles.css);
//  - index.html: web/status-site/index.html with the words, the logo (web/src/app/shared/logo.ts) and those names in it
//    (the API puts the site's address in for __SITE__);
//  - favicon.ico: the website's own;
//  - files.json: what to upload, each with its type and how long browsers and the CDN keep it (index.html last, so it
//    never names a file that isn't there yet). A file's name changes with what's in it, so each can be kept for a year.
// CI runs it with --check and fails when the API's copy is out of step.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { SKIP_TO_CONTENT } from '../src/lib/marketplace.ts';
import { STATUS_SITE } from '../src/lib/statusSite.ts';
import { STATUS_PAGE } from '../src/lib/statusWords.ts';

const root = new URL('../', import.meta.url);
const read = (path) => fs.readFileSync(new URL(path, root), 'utf8');
const outDir = new URL('api/src/Tyrebiter.Api/Status/', root);
const check = process.argv.includes('--check');

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 10);
/** A TypeScript file as the browser runs it: its types stripped (Node's own stripping: nothing else is changed), the
 *  spaces they leave at the ends of lines trimmed, and no more than one empty line in a row. */
const browserJs = (path) => stripTypeScriptTypes(read(path), { mode: 'strip' })
  .split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---- the scripts: the words, then the page that imports them
const wordsJs = browserJs('src/lib/statusWords.ts');
if (/^\s*import\b/m.test(wordsJs)) throw new Error('statusWords.ts imports something: the status page can only carry it alone');
const wordsFile = `status-words.${hash(wordsJs)}.js`;
let siteJs = browserJs('src/lib/statusSite.ts');
const imports = [...siteJs.matchAll(/^\s*import\b[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);
if (imports.length !== 1 || imports[0] !== './statusWords.ts') throw new Error(`statusSite.ts may import statusWords.ts alone, not ${JSON.stringify(imports)}`);
siteJs = siteJs.replace('from "./statusWords.ts";', `from "./${wordsFile}";`) + '\n// the page\'s own script: draw it now and every minute after\nstart(document, window);\n';
const siteFile = `status-site.${hash(siteJs)}.js`;

// ---- the styles: the website's colours first
const palette = read('web/src/styles.css').match(/:root\{[^}]*--bg:[^}]*\}/)?.[0] ?? '';
const tokens = new Map([...palette.matchAll(/--([a-z0-9-]+):\s*([^;}]+?)\s*[;}]/g)].map((m) => [m[1], m[2]]));
const COLOURS = ['bg', 'line', 'ink', 'ink2', 'muted', 'blue', 'sun', 'berry', 'mint', 'sky'];
const missing = COLOURS.filter((k) => !/^#[0-9A-Fa-f]{6}$/.test(tokens.get(k) ?? ''));
if (missing.length) throw new Error(`web/src/styles.css has no colour for ${missing.join(', ')}`);
const css = `:root{${COLOURS.map((k) => `--${k}:${tokens.get(k)}`).join(';')};color-scheme:light}\n${read('web/status-site/status.css').replace(/^\/\*[\s\S]*?\*\/\s*/, '')}`;
const cssFile = `status.${hash(css)}.css`;

// ---- the logo: the website's ring and word
const logo = read('web/src/app/shared/logo.ts');
const ring = logo.match(/readonly ring = \[([^\]]+)\]/)?.[1].match(/#[0-9A-Fa-f]{6}/g);
const svg = logo.match(/(<svg [^>]+>)\s*@for \(c of ring; track \$index\) \{\s*(<circle [^>]+\/>)\s*\}\s*<\/svg>/);
const word = logo.match(/<span class="logo-word">([^<]+)<\/span>/)?.[1];
const home = logo.match(/aria-label="([^"]+)"/)?.[1];
const offset = svg?.[2].match(/\[attr\.stroke-dashoffset\]="(-?[\d.]+) \* \$index"/)?.[1];
if (!ring || ring.length < 3 || !svg || !word || !home || !offset || !svg[2].includes('[attr.stroke]="c"')) throw new Error('web/src/app/shared/logo.ts is no longer the ring this reads');
const ringSvg = svg[1] + ring.map((colour, i) => svg[2]
  .replace('[attr.stroke]="c"', `stroke="${colour}"`)
  .replace(/\[attr\.stroke-dashoffset\]="[^"]+"/, `stroke-dashoffset="${Number((Number(offset) * i).toFixed(2))}"`)).join('') + '</svg>';

// ---- the page
const values = {
  title: STATUS_SITE.title, description: STATUS_PAGE.description, heading: STATUS_PAGE.heading, loading: STATUS_SITE.loading,
  noScript: STATUS_SITE.noScript, skip: SKIP_TO_CONTENT, home, brand: word, css: cssFile, script: siteFile,
};
const used = new Set();
const html = read('web/status-site/index.html').replace(/^<!--[\s\S]*?-->\s*/, '').replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (key === 'ring') return ringSvg;
  if (!(key in values)) throw new Error(`index.html asks for {{${key}}}, which isn't a word this has`);
  used.add(key);
  return escapeHtml(values[key]);
});
const unused = Object.keys(values).filter((k) => !used.has(k));
if (unused.length) throw new Error(`index.html never uses ${unused.join(', ')}`);
if (!html.includes('__SITE__') || !html.includes('id="tb-status"')) throw new Error('index.html needs __SITE__ (the logo\'s link) and #tb-status (where the page goes)');

// ---- what goes up, index.html last
const YEAR = 'public, max-age=31536000, immutable';
const files = [
  { name: wordsFile, type: 'text/javascript; charset=utf-8', cache: YEAR, bytes: Buffer.from(wordsJs) },
  { name: siteFile, type: 'text/javascript; charset=utf-8', cache: YEAR, bytes: Buffer.from(siteJs) },
  { name: cssFile, type: 'text/css; charset=utf-8', cache: YEAR, bytes: Buffer.from(css) },
  { name: 'favicon.ico', type: 'image/x-icon', cache: 'public, max-age=86400', bytes: fs.readFileSync(new URL('web/public/favicon.ico', root)) },
  { name: 'index.html', type: 'text/html; charset=utf-8', cache: 'public, max-age=300', bytes: Buffer.from(html) },
];
const manifest = `${JSON.stringify({ files: files.map(({ name, type, cache }) => ({ name, type, cache })) }, null, 2)}\n`;
const want = new Map([...files.map((f) => [f.name, f.bytes]), ['files.json', Buffer.from(manifest)]]);

const have = fs.existsSync(outDir) ? fs.readdirSync(outDir) : [];
if (check) {
  const wrong = [...want].filter(([name, bytes]) => !have.includes(name) || !fs.readFileSync(new URL(name, outDir)).equals(bytes)).map(([name]) => name);
  const extra = have.filter((name) => !want.has(name));
  if (wrong.length || extra.length) {
    console.error(`The status page's files are out of step (${[...wrong, ...extra.map((n) => `${n} (not needed)`)].join(', ')}): run node --experimental-strip-types --no-warnings scripts/export-status-site.mjs`);
    process.exit(1);
  }
  console.log(`The status page's ${want.size} files are up to date.`);
} else {
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of have) if (!want.has(name)) fs.rmSync(new URL(name, outDir));
  for (const [name, bytes] of want) fs.writeFileSync(new URL(name, outDir), bytes);
  console.log(`Wrote the status page's ${want.size} files to api/src/Tyrebiter.Api/Status/.`);
}
