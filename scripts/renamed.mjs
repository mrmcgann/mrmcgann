// The names migration 156 gave what older migrations wrote under others (register section 107): the tests that hold the
// website's words and limits to an older migration's text, and the export of the database's refusals, read it the way the
// database has it now. The words are the migration's own list, so neither can say something the other doesn't.
import fs from 'fs';

const sql = fs.readFileSync(new URL('../supabase/migrations/20261231000156_plain_names.sql', import.meta.url), 'utf8');
const list = sql.slice(sql.indexOf('v_words text[][] := array['), sql.indexOf('  ];'));
const word = (w) => w.replaceAll("''", "'");
/** each old word and its new one, in the order they're changed */
export const RENAMED = [...list.matchAll(/\['((?:[^']|'')*)', '((?:[^']|'')*)'\]/g)].map((m) => [word(m[1]), word(m[2])]);
/** an older migration's text, with the names it has now */
export const asRenamed = (text) => RENAMED.reduce((t, [a, b]) => t.replaceAll(a, b), text);
