// Every word an app asks for by its name is one there is. The words are shared.json's (api/tools/export-shared.mjs), and
// a name that isn't in it comes back empty: the screen draws without a word, and nothing else would say so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0; const fails = [];
const ok = (name, cond, got) => { if (cond) pass++; else fails.push([name, got]); };

const APPS = {
  iPhone: { words: 'ios/Tyrebiter/Resources/shared.json', screens: ['ios/Tyrebiter/Sources', 'ios/Shared'], ends: '.swift', plenty: 500 },
  // the watch app has its own copy, of only what it shows
  watch: { words: 'ios/Watch/Resources/shared.json', screens: ['ios/Watch/Sources', 'ios/Watch/Common', 'ios/Watch/Face', 'ios/Shared'], ends: '.swift', plenty: 70 },
  Android: { words: 'android/app/src/main/assets/shared.json', screens: ['android/app/src/main/java/au/com/tyrebiter/app/ui'], ends: '.kt', plenty: 500 },
};
// what a form says is wrong with each of its boxes, what an enquiry sends, and what a push carries: not words
const NOT_WORDS = new Set(['errors', 'problems', 'sent', 'd', 'info']);

for (const [app, { words, screens, ends, plenty }] of Object.entries(APPS)) {
  const names = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { names.add(k); walk(x); }
  };
  walk(JSON.parse(fs.readFileSync(path.join(root, words), 'utf8')));
  let asked = 0; const missing = [];
  for (const f of screens.flatMap((folder) => fs.readdirSync(path.join(root, folder)).filter((x) => x.endsWith(ends)).map((x) => `${folder}/${x}`))) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    // words["key"], and words.fill("key", …)
    for (const m of text.matchAll(/(\w+)[)\]?!]*\["([A-Za-z]\w*)"\]|\bfill\("([A-Za-z]\w*)"/g)) {
      if (m[1] && NOT_WORDS.has(m[1])) continue;
      asked++;
      if (!names.has(m[2] ?? m[3])) missing.push(`${path.basename(f)}:${text.slice(0, m.index).split('\n').length} ${m[2] ?? m[3]}`);
    }
  }
  ok(`${app}: every word it asks for is there`, missing.length === 0, missing);
  ok(`${app}: and it asks for plenty`, asked > plenty, asked);
}

console.log(`${pass} passed, ${fails.length} failed`);
for (const [name, got] of fails) console.log('FAIL', name, got ?? '');
if (fails.length) process.exit(1);
