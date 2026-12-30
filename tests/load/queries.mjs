// The statements that cost the database most since it was last cleared (pg_stat_statements).
//   node tests/load/queries.mjs [clear] [how many]
import { client } from './lib.mjs';

const db = await client();
if (process.argv.includes('clear')) {
  await db.query('select pg_stat_statements_reset()');
  console.log('Cleared.');
} else {
  const most = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 25);
  const rows = (
    await db.query(
      `select calls::int, round(total_exec_time::numeric) as total_ms, round(mean_exec_time::numeric, 2) as mean_ms, round(max_exec_time::numeric, 1) as max_ms,
              round((shared_blks_hit + shared_blks_read)::numeric / calls) as pages, round(shared_blks_dirtied::numeric / calls, 1) as dirtied, round(wal_bytes / calls) as wal,
              left(regexp_replace(query, '\\s+', ' ', 'g'), 150) as query
         from pg_stat_statements s join pg_database d on d.oid = s.dbid
        where d.datname = current_database() and query !~ '^(begin|commit|BEGIN|COMMIT|DISCARD)' order by total_exec_time desc limit $1`,
      [most],
    )
  ).rows;
  for (const r of rows) console.log(`${String(r.calls).padStart(7)} × ${String(r.mean_ms).padStart(8)} ms (most ${r.max_ms}), ${r.pages} pages, ${r.dirtied} dirtied, ${r.wal} WAL  ${r.query}`);
}
await db.end();
