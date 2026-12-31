// What a migration may do while people are using the site (CLAUDE.md, "Safe updates"). Two things have to be true of every one:
// the version before it still works with it (that version answers everyone until the new one takes over, and again if it's put
// back: migrations are never undone), and nobody's kept waiting for it. This reads each statement for the ways either usually goes
// wrong. A statement it doesn't like is still allowed with the reason straight above it: "-- safe: …", in a sentence somebody can
// check. The other half is tried for real: the version before is run on the new database (.github/workflows/rebuild.yml), and
// the migrator stops anything that holds people up (api/src/Tyrebiter.Api/Data/Migrator.cs).
import { OUTSIDE, statements } from './sql.mjs';

const NAME = '(?:public\\.|signin\\.|auth\\.)?"?([a-z_][a-z0-9_]*)"?';
const one = (s) => s.replace(/\s+/g, ' ').trim();
/** Cut at its own commas, never one inside brackets or a string. */
function parts(s) {
  const out = [''];
  let depth = 0, quote = false;
  for (const c of s) {
    if (c === "'") quote = !quote;
    if (!quote && c === '(') depth++;
    if (!quote && c === ')') depth--;
    if (c === ',' && !depth && !quote) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map(one).filter(Boolean);
}
/** What's in the brackets that start at `from`. */
function inside(s, from) {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '(') depth++;
    if (s[i] === ')' && !--depth) return s.slice(from + 1, i);
  }
  return '';
}
/** A type by one name, however it's written, and without the name of what has it when there's one ("p_lot bigint"). */
const TYPE = /^(integer|bigint|smallint|numeric|text|boolean|uuid|jsonb?|bytea|date|time|interval|double precision|real|timestamp|char|varchar|inet|record|any)/;
const typed = (p) => {
  const t = one(p).toLowerCase().replace(/^(in|inout|variadic) /, '').replace(/\bint4?\b/, 'integer').replace(/\bint8\b/, 'bigint').replace(/\bbool\b/, 'boolean').replace(/\btimestamptz\b/, 'timestamp with time zone');
  return (TYPE.test(t) || !t.includes(' ') ? t : t.slice(t.indexOf(' ') + 1)).replace(/^public\./, '');
};
/** A function's name and the types it takes: "bid_limit(numeric)". */
function takes(text) {
  const m = new RegExp(`^create (?:or replace )?function ${NAME}\\s*\\(`, 'i').exec(text);
  if (!m) return null;
  const types = parts(inside(text, m[0].length - 1)).filter((p) => !/^(out|table) /i.test(p)).map((p) => typed(p.replace(/\s+(default\b|=|:=)[\s\S]*$/i, '')));
  return { name: m[1].toLowerCase(), types: types.join(', ') };
}

/** What every migration before this one has made: its tables, and each function's ways of being called. */
export function madeBy(sqls) {
  const tables = new Set(), functions = new Map();
  for (const sql of sqls) {
    for (const { text } of statements(sql)) {
      const t = one(text);
      const table = new RegExp(`^create table (?:if not exists )?${NAME}`, 'i').exec(t);
      if (table) tables.add(table[1].toLowerCase());
      const f = takes(t);
      if (f) functions.set(f.name, (functions.get(f.name) ?? new Set()).add(f.types));
      for (const d of t.matchAll(new RegExp(`drop function (?:if exists )?${NAME}\\s*\\(([^)]*)\\)`, 'gi')))
        functions.get(d[1].toLowerCase())?.delete(parts(d[2]).map(typed).join(', '));
    }
  }
  return { tables, functions };
}

/** What's wrong with a migration: ["line 12: …"]. `before` is madeBy() everything older than it. */
export function problems(sql, before) {
  const all = statements(sql), said = [];
  const here = madeBy([sql]);
  const old = (table) => !here.tables.has(table.toLowerCase());
  const say = (s, what) => {
    if (!/(^|\n)safe: [^\n]{20,}/i.test(s.above)) said.push(`line ${s.line}: ${what}`);
  };
  if (sql.startsWith(OUTSIDE)) {
    if (!/^-- outside a transaction: .{20,}/.test(sql)) said.push('line 1: say why it has to be outside a transaction, on its first line');
    for (const s of all)
      if (!/^(create (unique )?index concurrently if not exists [a-z_][a-z0-9_]* on|drop index concurrently if exists|analyze|alter table [a-z_.]+ validate constraint)\b/i.test(one(s.text)))
        said.push(`line ${s.line}: only an index built or dropped concurrently (if not exists, if exists), a constraint validated or a table analysed can be outside a transaction`);
    return said;
  }
  for (const s of all) {
    const t = one(s.text), low = t.toLowerCase();
    if (/^(begin|commit|rollback|start transaction|vacuum|cluster|reindex|lock|set (local |session )?(lock_timeout|statement_timeout))\b/.test(low)) {
      said.push(`line ${s.line}: a migration is one transaction that waits for nobody: "${t.slice(0, 40)}" isn't for one`);
      continue;
    }
    if (/^do\b/.test(low)) { say(s, "what a do block does can't be read here: say what it changes and that it's quick"); continue; }
    if (/^(update|delete from|truncate|merge)\b/.test(low) || (/^(with|insert)\b/.test(low) && /\bselect\b/.test(low) && /\bfrom (public\.)?[a-z_]+\b(?!\s*\()/.test(low))) {
      say(s, 'every row it changes is held until the whole migration is done: do it a few at a time from the clock, or say how few there are');
      continue;
    }
    const made = takes(t);
    if (made) {
      const was = before.functions.get(made.name);
      if (was?.size && !was.has(made.types))
        say(s, `the version before still calls ${made.name}(${[...was].join(' | ')}), and this one takes (${made.types}): say how each call still finds the right one`);
      continue;
    }
    const drop = /^drop (materialized view|event trigger|[a-z]+)\s+(?:if exists\s+)?(.*)$/i.exec(t);
    if (drop) {
      const [, kind, what] = drop, name = new RegExp(NAME, 'i').exec(what)?.[1] ?? '';
      // one that's put straight back (a trigger or a rule about who can read, written again) is a change, not a loss
      const again = /^(trigger|policy)$/i.test(kind) && new RegExp(`(^|;)\\s*create (constraint )?${kind} "?${name}"?\\b`, 'i').test(all.map((x) => one(x.text)).join(';'));
      if (!again) say(s, `the version before may still use that ${kind.toLowerCase()}: take it away in a later version, once nothing running asks for it`);
      continue;
    }
    if (/^(alter|comment on|revoke|grant)\b/.test(low) && /\brename\b/.test(low.replace(/'[^']*'/g, ''))) { say(s, 'the version before still calls it by its old name: add the new one beside it instead'); continue; }
    const index = new RegExp(`^create (?:unique )?index (concurrently )?(?:if not exists )?.*? on (?:only )?${NAME}`, 'i').exec(t);
    if (index) {
      if (index[1]) said.push(`line ${s.line}: an index built concurrently goes in a migration of its own that starts "${OUTSIDE}: why"`);
      else if (old(index[2])) say(s, `nothing can be changed in ${index[2]} while its index is built: build it concurrently, in a migration of its own that starts "${OUTSIDE}: why"`);
      continue;
    }
    const table = new RegExp(`^alter table (?:if exists )?(?:only )?${NAME}\\s+(.*)$`, 'i').exec(t);
    if (table && old(table[1])) {
      for (const p of parts(table[2])) {
        if (/^(alter (column )?"?[a-z0-9_]+"? (type|set data type|set not null|drop default)|drop )/i.test(p)) say(s, `the version before still uses ${table[1]} as it is ("${p.slice(0, 60)}"): add beside it, and take away in a later version`);
        else if (/^add (column )?(if not exists )?(?!constraint|check|unique|primary|foreign|exclude)/i.test(p)) {
          if (/\bnot null\b/i.test(p) && !/\b(default|generated)\b/i.test(p)) say(s, `the version before adds rows to ${table[1]} without this column: give it a default, or leave it empty`);
        } else if (/^add (constraint|check|unique|primary|foreign|exclude)/i.test(p)) {
          if (!/\bnot valid\b/i.test(p)) say(s, `every row of ${table[1]} is read with it held, and the version before may still write what it refuses: add it "not valid", then validate it in a migration outside a transaction`);
        } else if (/^(enable|force) row level security/i.test(p)) say(s, `the version before can still read ${table[1]}: say who can after this`);
      }
      continue;
    }
    if (/^revoke\b/.test(low)) {
      const f = new RegExp(`\\bon (?:function )?${NAME}`, 'i').exec(t)?.[1]?.toLowerCase();
      if (f && !here.functions.has(f) && !here.tables.has(f)) say(s, 'the version before may still ask for it: take it away in a later version');
    }
  }
  return said;
}
