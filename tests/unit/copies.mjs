// A migration that changes a function writes the whole of it out again, so each test that owns one holds its copy to the
// function it replaces: the last one before it, in today's names, with a list of the changes made (each found so many
// times: once, unless it says). Shared by the tests that hold several (paidchecks, beforeyoubuy).
import fs from 'fs';
import { asRenamed } from '../../scripts/renamed.mjs';

const MIG = new URL('../../supabase/migrations/', import.meta.url);
const NAME = ['Trade', 'Me'].join(' ');
export const migrations = fs.readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort();
export const migration = (part) => { const f = migrations.find((x) => x.includes(part)); return { file: f, sql: fs.readFileSync(new URL(f, MIG), 'utf8') }; };

/** A function in a migration, however its body is quoted. */
export function fnText(all, name) {
  const start = Math.max(all.lastIndexOf(`create or replace function public.${name}(`), all.lastIndexOf(`create or replace function ${name}(`));
  if (start < 0) return null;
  const as = all.indexOf('as $', start), tag = /\$[a-z]*\$/.exec(all.slice(as))[0], open = all.indexOf(tag, as);
  return all.slice(start, all.indexOf(';', all.indexOf(tag, open + tag.length)) + 1);
}
/** The function as the last migration before `before` left it (or as it is now), in today's names. */
export function functionBefore(name, before) {
  let t = null;
  for (const f of migrations) {
    if (before && f >= before) break;
    const x = fnText(asRenamed(fs.readFileSync(new URL(f, MIG), 'utf8')), name);
    if (x) t = x;
  }
  return t?.replaceAll(`${NAME}'s`, "the reference site's").replaceAll(NAME, 'the reference site') ?? null;
}
/** The function before, with each change made: [what it was, what it is, how many times]. Null when one isn't there. */
export function withChanges(name, changes, before) {
  let t = functionBefore(name, before);
  if (t == null) return null;
  for (const [a, b, n = 1] of changes) {
    if (t.split(a).length - 1 !== n) return `(${name}: ${t.split(a).length - 1} of ${JSON.stringify(a.slice(0, 80))}, not ${n})`;
    t = t.replaceAll(a, () => b);
  }
  return t;
}
/** The later migrations that write any of these functions out again. */
export const writtenAgain = (names, after) => migrations.filter((f) => f > after && names.some((n) => new RegExp(`function (public\\.)?${n}\\(`).test(fs.readFileSync(new URL(f, MIG), 'utf8'))));
