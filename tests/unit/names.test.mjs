// Tyrebiter in its own words (Rory, 27 December 2026; register section 104): the site whose rules ours follow is never named
// in anything people see (the websites, both apps, the terms and Help, the staff's pages, emails, the APIs' guides), nor in
// the code, its tests and its guides, where a comment says "the reference site". It's named only in our own records: docs/
// (what each rule is based on, with its sources), CLAUDE.md, and the comments of the database's older steps, which are never
// edited. Nor are the two names that were that site's own: ours are AutoPay and Dealer Ads (register section 107).
import fs from 'fs';
import { execFileSync } from 'child_process';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const ROOT = new URL('../../', import.meta.url);
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
const read = (f) => fs.readFileSync(new URL(f, ROOT), 'utf8');

// the name in two words or one, or inside an identifier (never "trade messages"), and what that site calls its own tools,
// which we name plainly (the dealer tool, market insights, the shop connector, reporting a listing)
const NAMES = [
  new RegExp(`${'trade'}[ _-]*${'me'}(?![a-z])`, 'i'),
  new RegExp(`${'Trade'}${'Me'}(?=s?(?:[A-Z]|\\b))`),
  new RegExp(`\\b(?:${[['Dealer', 'Base'], ['Del', 've'], ['Trade ', 'Runner'], ['Community ', 'Watch']].map((x) => x.join('')).join('|')})\\b`),
];
// (an older database step's file keeps the name it was given)
const OURS_ONCE = [new RegExp(`(?<!000133_)${'auto'}${'biller'}`, 'i'), new RegExp(`(?<!000149_)${'deal'}[ _-]*${'booster'}`, 'i')];
NAMES.push(...OURS_ONCE);
const finds = (t) => { for (const r of NAMES) { const m = r.exec(t); if (m) return m; } return null; };
/** A file as one line, so a name broken over two lines of a comment is found too, and which line each part came from. */
function named(t) {
  const lines = t.split('\n').map((l) => l.trim().replace(/^(?:\/\/+|\*|#+|--) ?/, ''));
  const m = finds(lines.join(' '));
  if (!m) return null;
  let at = m.index, n = 0;
  while (at > lines[n].length) { at -= lines[n].length + 1; n++; }
  return `${n + 1} ${t.split('\n')[n].trim().slice(0, 140)}`;
}

const RECORDS = /^(docs\/|CLAUDE\.md$|supabase\/migrations\/)/;
const PICTURE = /\.(png|jpe?g|webp|gif|ico|ttf|otf|woff2?|jar|mp4|pdf|keystore)$/i;
{
  const found = [];
  let n = 0;
  for (const f of files) {
    if (RECORDS.test(f) || PICTURE.test(f) || !fs.existsSync(new URL(f, ROOT))) continue;
    n++;
    const x = named(read(f));
    if (x) found.push(`${f}:${x}`);
  }
  ok('names: every file is read', n > 1500, n);
  ok('names: nothing people see names it, nor the code', found.length === 0, `\n  ${found.slice(0, 20).join('\n  ')}`);
}
{
  // the database's words reach members (notices, emails, refusals): the steps up to 153 name it in their comments alone, and
  // the ones after it not at all
  const said = [];
  for (const f of files.filter((x) => x.startsWith('supabase/migrations/'))) {
    const old = f.split('/').pop() < '20261231000154';
    read(f).split('\n').forEach((l, i) => {
      // (what older steps said under our two old names, migration 156 renames in the database itself: its test checks)
      if (OURS_ONCE.some((r) => r.test(l))) return;
      const m = finds(old ? l.split('--')[0] : l);
      if (m) said.push(`${f}:${i + 1} ${l.trim().slice(0, 140)}`);
    });
  }
  ok('names: the database never says it', said.length === 0, `\n  ${said.slice(0, 20).join('\n  ')}`);
}
{
  const [a, b] = ['Trade', 'Me'];
  ok('names: what it looks for', [`${a} ${b}`, `${a}${b}`, `${a.toLowerCase()}${b.toLowerCase()}`, `// as ${a}\n// ${b}'s does`, ` * ${a}\n * ${b}`, `The${a}${b}sWay`, `${a.toLowerCase()}-${b.toLowerCase()}`].every((t) => named(t))
    && [`${'Auto'}${'biller'} is on`, `/account/${'auto'}${'biller'}`, `a ${'Deal'} ${'Booster'}`, `${'DEAL'}_${'BOOSTER'}_PAGE`].every((t) => named(t))
    && !['trade messages', 'tradeMessages', 'a trade meets', 'to trade, me and you', 'delved', 'a brake booster', '20261231000133_autobiller.sql'].some((t) => named(t)));
}

console.log(`names: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
