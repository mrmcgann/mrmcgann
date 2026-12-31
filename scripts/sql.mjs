// A migration's statements, one by one, each with the comments above it: enough of SQL's own reading to never cut one in half
// (its strings, its quoted names, a function's $$ body, its comments). For the check on what a migration may do while people are
// using the site (safe-migrations.mjs), and for running one that has to be done outside a transaction a statement at a time.

/** How a migration starts when it can't be done in a transaction (api/src/Tyrebiter.Api/Data/Migrator.cs). */
export const OUTSIDE = '-- outside a transaction';

/** [{ text, above, line }]: what's asked for without its comments or its semicolon, the comments straight above it, and where it starts. */
export function statements(sql) {
  const all = [];
  let text = '', above = '', from = 0, line = 1, counted = 0;
  const lineAt = (i) => {
    for (; counted < i; counted++) if (sql.charCodeAt(counted) === 10) line++;
    return line;
  };
  const end = () => {
    if (text.trim()) all.push({ text: text.trim(), above: above.trim(), line: from });
    text = ''; above = '';
  };
  const add = (i, to) => {
    const more = sql.slice(i, to);
    if (!text.trim() && more.trim()) from = lineAt(i + more.search(/\S/));
    text += more;
    return to;
  };
  const to = (what, i) => { const at = sql.indexOf(what, i); return at < 0 ? sql.length : at + what.length; };
  const next = /--|\/\*|\$(?:[a-z_][a-z0-9_]*)?\$|['";]/gi;
  for (let i = 0; i < sql.length;) {
    next.lastIndex = i;
    const m = next.exec(sql);
    if (!m) { add(i, sql.length); break; }
    if (m.index > i) add(i, m.index);
    i = m.index;
    if (m[0] === ';') { end(); i++; }
    else if (m[0] === '--' || m[0] === '/*') {
      const last = m[0] === '--' ? to('\n', i) : to('*/', i + 2);
      if (!text.trim()) above += `${m[0] === '--' ? sql.slice(i, last).replace(/^-+ ?/, '').trimEnd() : sql.slice(i + 2, last - 2).trim()}\n`;
      // (a comment's as good as a space between two words)
      text += '\n';
      i = last;
    // a quote inside a string is written twice, so it closes and opens again
    } else i = add(i, to(m[0], i + m[0].length));
  }
  end();
  return all;
}

/** Runs a migration on a database that isn't in use (the tests'): all of it at once, or a statement at a time when it can't be. */
export async function runMigration(query, sql) {
  if (!sql.startsWith(OUTSIDE)) return void await query(sql);
  for (const s of statements(sql)) await query(s.text);
}
