using System.Data;
using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using Npgsql;

namespace Tyrebiter.Api.Data;

/// <summary>A table's column: its type as PostgreSQL writes it, whether it can be empty, and whether it's worked out.</summary>
public sealed record DbColumn(string Name, string Type, bool NotNull, bool Generated);

/// <summary>A trigger of the table's own, and how it's switched on ('O' as usual, 'A' always, 'R' replica, 'D' off).</summary>
public sealed record DbTrigger(string Name, string Enabled);

/// <summary>A foreign key: its name, the table it names (schema.table) and when it's checked.</summary>
public sealed record DbParent(string Name, string Parent, bool Deferrable, bool Deferred);

/// <summary>A table as the move sees it (its own triggers and keys only matter here, on the database it moves into).</summary>
public sealed record DbTable(string Schema, string Name, bool Unlogged, IReadOnlyList<DbColumn> Columns, IReadOnlyList<DbTrigger> Triggers, IReadOnlyList<DbParent> Parents)
{
    public string Key => $"{Schema}.{Name}";

    /// <summary>The table's name as SQL writes it: "schema"."name".</summary>
    public string Sql => $"{DataMove.Quote(Schema)}.{DataMove.Quote(Name)}";

    /// <summary>
    /// One of Supabase Auth's own tables (auth.users, auth.mfa_factors): only the columns kept here move, and
    /// Supabase's can be of another type (varchar, its enums), which move as text.
    /// </summary>
    public bool Supabases => Schema == "auth";
}

/// <summary>A database's tables, sequences and the migrations it records (null where it records none).</summary>
public sealed record DbShape(IReadOnlyList<DbTable> Tables, IReadOnlyList<string> Sequences, IReadOnlyList<string>? Migrations);

/// <summary>
/// What the move does, worked out before anything changes: the tables in an order where each comes after those it names
/// (Order), the columns each copies (those not worked out by the database), the keys between tables that name each
/// other, checked once everything's in (Deferred), and the sequences whose places move too.
/// </summary>
public sealed record MovePlan(IReadOnlyList<DbTable> Order, IReadOnlyDictionary<string, IReadOnlyList<string>> Columns, IReadOnlyList<(DbTable Table, DbParent Key)> Deferred, IReadOnlyList<string> Sequences)
{
    /// <summary>
    /// The plan, or why there isn't one: the database here must have had every migration the image carries, the same
    /// migrations as Supabase (where Supabase records them), and the same tables, columns and sequences.
    /// </summary>
    /// <param name="on">Where the other one is, in words: "on Supabase", or "in the copy" (Backups/SealedCopy.cs).</param>
    public static (MovePlan? Plan, IReadOnlyList<string> Problems) Make(DbShape source, DbShape target, IEnumerable<string> carried, string on = "on Supabase")
    {
        var problems = new List<string>();
        var image = carried.ToHashSet(StringComparer.Ordinal);
        var here = new HashSet<string>(target.Migrations ?? [], StringComparer.Ordinal);
        var missing = image.Where((v) => !here.Contains(v)).Order(StringComparer.Ordinal).ToList();
        if (missing.Count > 0)
            problems.Add($"This database hasn't had every migration yet ({Some(missing)}): run the database job's migrate first.");
        if (source.Migrations is { } there)
        {
            var newer = there.Where((v) => !here.Contains(v) && !image.Contains(v)).Order(StringComparer.Ordinal).ToList();
            var onlyHere = here.Where((v) => !there.Contains(v)).Order(StringComparer.Ordinal).ToList();
            if (newer.Count > 0)
                problems.Add($"Supabase has had migrations this image doesn't carry ({Some(newer)}): move with the image that does.");
            if (onlyHere.Count > 0)
                problems.Add($"This database has had migrations Supabase hasn't ({Some(onlyHere)}): bring Supabase up to date first.");
        }

        var src = source.Tables.ToDictionary((t) => t.Key, StringComparer.Ordinal);
        var dst = target.Tables.ToDictionary((t) => t.Key, StringComparer.Ordinal);
        foreach (var key in src.Keys.Where((k) => !dst.ContainsKey(k)).Order(StringComparer.Ordinal))
            problems.Add($"{key} is {on} but not here.");
        foreach (var key in dst.Keys.Where((k) => !src.ContainsKey(k)).Order(StringComparer.Ordinal))
            problems.Add($"{key} is here but not {on}.");
        foreach (var t in target.Tables.Where((t) => src.ContainsKey(t.Key)))
        {
            var s = src[t.Key];
            var theirs = s.Columns.ToDictionary((c) => c.Name, StringComparer.Ordinal);
            foreach (var c in t.Columns)
            {
                if (!theirs.TryGetValue(c.Name, out var sc))
                    problems.Add($"{t.Key}.{c.Name} is here but not {on}.");
                else if (!t.Supabases && (sc.Type != c.Type || sc.NotNull != c.NotNull || sc.Generated != c.Generated))
                    problems.Add($"{t.Key}.{c.Name} is {Describe(sc)} {on} but {Describe(c)} here.");
            }
            if (t.Supabases) continue;
            foreach (var c in s.Columns.Where((c) => t.Columns.All((x) => x.Name != c.Name)))
                problems.Add($"{t.Key}.{c.Name} is {on} but not here.");
        }
        foreach (var seq in source.Sequences.Except(target.Sequences, StringComparer.Ordinal).Order(StringComparer.Ordinal))
            problems.Add($"The sequence {seq} is {on} but not here.");
        foreach (var seq in target.Sequences.Except(source.Sequences, StringComparer.Ordinal).Order(StringComparer.Ordinal))
            problems.Add($"The sequence {seq} is here but not {on}.");
        if (problems.Count > 0) return (null, problems);

        // working counters (unlogged: rate limits) start again empty, and so does what's kept by a database's own transaction
        // numbers (live_changes), which mean nothing in another; everything else moves
        var moved = target.Tables.Where((t) => !t.Unlogged && t.Columns.All((c) => c.Type != "xid8")).OrderBy((t) => t.Key, StringComparer.Ordinal).ToList();
        var keys = moved.Select((t) => t.Key).ToHashSet(StringComparer.Ordinal);
        var waiting = moved.ToDictionary((t) => t.Key, (t) => t.Parents.Where((p) => keys.Contains(p.Parent) && p.Parent != t.Key).ToList(), StringComparer.Ordinal);
        var done = new HashSet<string>(StringComparer.Ordinal);
        var order = new List<DbTable>();
        var deferred = new List<(DbTable, DbParent)>();
        while (order.Count < moved.Count)
        {
            var ready = moved.FirstOrDefault((t) => !done.Contains(t.Key) && waiting[t.Key].All((p) => done.Contains(p.Parent)));
            if (ready is null)
            {
                // tables that name each other (lots and sales): one of the keys around the circle is checked at the end
                var (child, key) = CycleKey(moved.Where((t) => !done.Contains(t.Key)).Select((t) => t.Key).ToList(), waiting, done);
                waiting[child].Remove(key);
                deferred.Add((moved.First((t) => t.Key == child), key));
                continue;
            }
            done.Add(ready.Key);
            order.Add(ready);
        }
        var columns = moved.ToDictionary((t) => t.Key, (t) => (IReadOnlyList<string>)t.Columns.Where((c) => !c.Generated).Select((c) => c.Name).ToList(), StringComparer.Ordinal);
        return (new MovePlan(order, columns, deferred, target.Sequences.Order(StringComparer.Ordinal).ToList()), problems);
    }

    /// <summary>
    /// A key on a circle of tables waiting on each other: from the first table still waiting, follow the first table each
    /// waits on until one comes round again; of the keys on that circle, the first by table and name.
    /// </summary>
    private static (string Child, DbParent Key) CycleKey(List<string> left, Dictionary<string, List<DbParent>> waiting, HashSet<string> done)
    {
        string Next(string t) => waiting[t].Where((p) => !done.Contains(p.Parent)).Select((p) => p.Parent).Min(StringComparer.Ordinal)!;
        var node = left.Min(StringComparer.Ordinal)!;
        var path = new List<string>();
        var seen = new Dictionary<string, int>(StringComparer.Ordinal);
        while (!seen.ContainsKey(node))
        {
            seen[node] = path.Count;
            path.Add(node);
            node = Next(node);
        }
        return path.Skip(seen[node])
            .Select((t) => (Child: t, Key: waiting[t].Where((p) => p.Parent == Next(t)).OrderBy((p) => p.Name, StringComparer.Ordinal).First()))
            .OrderBy((e) => e.Child, StringComparer.Ordinal).ThenBy((e) => e.Key.Name, StringComparer.Ordinal)
            .First();
    }

    private static string Describe(DbColumn c) => c.Type + (c.NotNull ? " not null" : "") + (c.Generated ? " (worked out)" : "");

    private static string Some(List<string> items) => items.Count <= 3 ? string.Join(", ", items) : $"{string.Join(", ", items.Take(3))} and {items.Count - 3} more";
}

/// <summary>
/// Moves the data from Supabase to the database here (docs/rebuild-plan.md, phase 4), and checks the two hold the same:
/// every table of ours (public and signin), with Supabase Auth's accounts and two-step factors as far as this database
/// keeps them (never a factor's secret, Supabase's sessions or anything else of Supabase's). Nothing is ever written to
/// Supabase: it's read in one snapshot, so a rehearsal can run while the site's up. Here, everything is replaced in one
/// transaction (its own triggers off meanwhile, so nothing is sent or worked out twice), then each table's rows and a hash
/// of all of them are held to Supabase's snapshot before it's kept: a difference keeps nothing.
/// </summary>
public static class DataMove
{
    private static readonly JsonSerializerOptions Read = new(JsonSerializerDefaults.Web);

    /// <summary>
    /// The same words for every value on both sides, so a row reads the same on each (and copies exactly); and never a
    /// row left out quietly: with row_security off, a table whose policies would hide rows from this login is an error.
    /// </summary>
    internal const string Settings = "set datestyle = 'ISO, MDY'; set intervalstyle = 'postgres'; set timezone = 'UTC'; set extra_float_digits = 3; " +
        "set bytea_output = 'hex'; set client_encoding = 'UTF8'; set statement_timeout = 0; set idle_in_transaction_session_timeout = 0; set row_security = off";

    public static string Quote(string name) => "\"" + name.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";

    /// <summary>A sequence's name ("schema.name") as SQL writes it.</summary>
    internal static string QuoteQualified(string name)
    {
        var dot = name.IndexOf('.', StringComparison.Ordinal);
        return $"{Quote(name[..dot])}.{Quote(name[(dot + 1)..])}";
    }

    /// <summary>Moves everything across (0), or says why it didn't (1: the copy didn't match; 2: it wouldn't start).</summary>
    public static async Task<int> MoveAsync(NpgsqlDataSource source, NpgsqlDataSource target, Action<string> say, CancellationToken ct = default)
    {
        var clock = Stopwatch.StartNew();
        await using var src = await source.OpenConnectionAsync(ct);
        await using var dst = await target.OpenConnectionAsync(ct);
        await Migrator.ExecAsync(src, Settings, ct);
        await Migrator.ExecAsync(dst, Settings, ct);
        await Migrator.ExecAsync(dst, Migrator.LockSql, ct);
        try
        {
            await using var snapshot = await src.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
            await Migrator.ExecAsync(src, "set transaction read only", ct, snapshot);
            var there = await ShapeAsync(src, snapshot, ct);
            await using var tx = await dst.BeginTransactionAsync(ct);
            if (await LiveSinceAsync(dst, tx, ct) is { } live)
            {
                say($"This database went live on {live:yyyy-MM-dd HH:mm} UTC, so nothing is ever moved into it again: nothing was moved.");
                return 2;
            }
            var here = await ShapeAsync(dst, tx, ct);
            var (plan, problems) = MovePlan.Make(there, here, Migrator.All.Select((m) => m.Version));
            if (plan is null)
            {
                foreach (var p in problems) say(p);
                say("Nothing was moved.");
                return 2;
            }
            say($"Moving {plan.Order.Count} tables from Supabase. Everything in them here is replaced, all at once.");

            // 1 to 3. what's here goes
            await EmptyAsync(dst, tx, plan, ct);
            // 4. each table, straight from Supabase's snapshot, as text (every type reads back exactly from its text, and
            //    Supabase's own columns can be of another type than ours)
            var buffer = new char[1 << 16];
            foreach (var t in plan.Order)
            {
                var cols = string.Join(", ", plan.Columns[t.Key].Select(Quote));
                using var from = await src.BeginTextExportAsync($"copy (select {cols} from {t.Sql}) to stdout", ct);
                await using var to = await dst.BeginTextImportAsync($"copy {t.Sql} ({cols}) from stdin", ct);
                int n;
                while ((n = await from.ReadAsync(buffer, ct)) > 0)
                    await to.WriteAsync(buffer.AsMemory(0, n), ct);
            }
            // 5 to 7. it's all in: each sequence carries on where Supabase's is
            var places = new List<(string, long, bool)>();
            foreach (var seq in plan.Sequences) places.Add(await PlaceAsync(src, snapshot, seq, ct));
            await FilledAsync(dst, tx, plan, places, ct);
            // an API server already following what's for sale here (Search/LiveFeed.cs) reads all of it again
            if (here.Tables.Any((t) => t.Key == "public.live_changes"))
                await Migrator.ExecAsync(dst, "insert into public.live_changes (id) values (0)", ct, tx);
            // 8. every table held to Supabase's snapshot before it's kept
            var (rowsMoved, differ) = await CheckAsync(src, snapshot, dst, tx, plan, say, ct);
            if (differ > 0)
            {
                await tx.RollbackAsync(ct);
                say($"Nothing was moved: {differ} table{(differ == 1 ? "" : "s")} didn't come out the same as Supabase's (above).");
                return 1;
            }
            await RecordAsync(dst, tx, "move", new Dictionary<string, object?>
            {
                ["tables"] = plan.Order.Count,
                ["rows"] = rowsMoved,
                ["seconds"] = Math.Round(clock.Elapsed.TotalSeconds, 1),
                ["from"] = source.ConnectionString is { } cs ? new NpgsqlConnectionStringBuilder(cs).Host : null,
            }, ct);
            await tx.CommitAsync(ct);
            say($"Moved: {plan.Order.Count} tables, {rowsMoved.ToString("N0", CultureInfo.InvariantCulture)} rows, each the same as Supabase's, in {clock.Elapsed.TotalSeconds:0} s.");
            return 0;
        }
        finally
        {
            try { await Migrator.ExecAsync(dst, Migrator.UnlockSql, CancellationToken.None); } catch (NpgsqlException) { }
        }
    }

    /// <summary>Everything in the tables goes, ready for what's to take its place; nothing the database does by itself as rows arrive is done meanwhile.</summary>
    internal static async Task EmptyAsync(NpgsqlConnection dst, NpgsqlTransaction tx, MovePlan plan, CancellationToken ct)
    {
        // 1. this database's own triggers off till everything's in: what was done there is moved as it is, never done again
        foreach (var t in plan.Order.Where((t) => t.Triggers.Any((x) => x.Enabled != "D")))
            await Migrator.ExecAsync(dst, $"alter table {t.Sql} " + string.Join(", ", t.Triggers.Where((x) => x.Enabled != "D").Select((x) => "disable trigger " + Quote(x.Name))), ct, tx);
        // 2. what's here goes (the last rehearsal's, or the migrations' own rows: what's coming has the same, as it is now)
        await Migrator.ExecAsync(dst, "truncate table " + string.Join(", ", plan.Order.Select((t) => t.Sql)), ct, tx);
        // 3. keys between tables that name each other are checked at the end
        foreach (var (t, k) in plan.Deferred)
            await Migrator.ExecAsync(dst, $"alter table {t.Sql} alter constraint {Quote(k.Name)} deferrable initially deferred", ct, tx);
    }

    /// <summary>It's all in: those keys checked, each sequence where it was, and the triggers back on.</summary>
    internal static async Task FilledAsync(NpgsqlConnection dst, NpgsqlTransaction tx, MovePlan plan, IEnumerable<(string Name, long Last, bool Called)> sequences, CancellationToken ct)
    {
        // 5. those keys checked, and back as they were
        if (plan.Deferred.Count > 0)
        {
            await Migrator.ExecAsync(dst, "set constraints all immediate", ct, tx);
            foreach (var (t, k) in plan.Deferred)
                await Migrator.ExecAsync(dst, $"alter table {t.Sql} alter constraint {Quote(k.Name)} " + (!k.Deferrable ? "not deferrable" : k.Deferred ? "deferrable initially deferred" : "deferrable initially immediate"), ct, tx);
        }
        // 6. each sequence carries on where it was
        foreach (var (name, last, called) in sequences)
        {
            await using var set = new NpgsqlCommand("select setval($1::regclass, $2, $3)", dst, tx);
            set.Parameters.Add(new NpgsqlParameter { Value = QuoteQualified(name) });
            set.Parameters.Add(new NpgsqlParameter { Value = last });
            set.Parameters.Add(new NpgsqlParameter { Value = called });
            await set.ExecuteNonQueryAsync(ct);
        }
        // 7. the triggers back on, each as it was
        foreach (var t in plan.Order.Where((t) => t.Triggers.Any((x) => x.Enabled != "D")))
            await Migrator.ExecAsync(dst, $"alter table {t.Sql} " + string.Join(", ", t.Triggers.Where((x) => x.Enabled != "D").Select(Enable)), ct, tx);
    }

    /// <summary>Where a sequence has got to.</summary>
    internal static async Task<(string Name, long Last, bool Called)> PlaceAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string sequence, CancellationToken ct)
    {
        await using var read = new NpgsqlCommand($"select last_value, is_called from {QuoteQualified(sequence)}", conn, tx);
        await using var rows = await read.ExecuteReaderAsync(ct);
        await rows.ReadAsync(ct);
        return (sequence, rows.GetInt64(0), rows.GetBoolean(1));
    }

    /// <summary>
    /// Holds this database to Supabase without changing either (each read in one snapshot): 0 when every table's rows
    /// are the same, 1 when some aren't (each named), 2 when the two aren't the same shape.
    /// </summary>
    public static async Task<int> CompareAsync(NpgsqlDataSource source, NpgsqlDataSource target, Action<string> say, CancellationToken ct = default)
    {
        await using var src = await source.OpenConnectionAsync(ct);
        await using var dst = await target.OpenConnectionAsync(ct);
        await Migrator.ExecAsync(src, Settings, ct);
        await Migrator.ExecAsync(dst, Settings, ct);
        await using var snapshot = await src.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        await Migrator.ExecAsync(src, "set transaction read only", ct, snapshot);
        await using var tx = await dst.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        await Migrator.ExecAsync(dst, "set transaction read only", ct, tx);
        var (plan, problems) = MovePlan.Make(await ShapeAsync(src, snapshot, ct), await ShapeAsync(dst, tx, ct), Migrator.All.Select((m) => m.Version));
        if (plan is null)
        {
            foreach (var p in problems) say(p);
            return 2;
        }
        var (rows, differ) = await CheckAsync(src, snapshot, dst, tx, plan, say, ct);
        say(differ == 0
            ? $"The same: all {plan.Order.Count} tables, {rows.ToString("N0", CultureInfo.InvariantCulture)} rows."
            : $"{differ} of {plan.Order.Count} table{(plan.Order.Count == 1 ? "" : "s")} differ (above).");
        return differ == 0 ? 0 : 1;
    }

    /// <summary>
    /// Marks this database live (the switch-over's last step): from then on nothing is ever moved into it, so a move run by
    /// mistake can't replace what members have done here since. Returns false when it already is.
    /// </summary>
    public static async Task<bool> MarkLiveAsync(NpgsqlDataSource target, Action<string> say, CancellationToken ct = default)
    {
        await using var dst = await target.OpenConnectionAsync(ct);
        await using var tx = await dst.BeginTransactionAsync(ct);
        if (await LiveSinceAsync(dst, tx, ct) is { } live)
        {
            say($"This database has been live since {live:yyyy-MM-dd HH:mm} UTC.");
            return false;
        }
        await RecordAsync(dst, tx, "live", new Dictionary<string, object?>(), ct);
        await tx.CommitAsync(ct);
        say("This database is live: nothing will be moved into it again.");
        return true;
    }

    /// <summary>
    /// Each table's rows counted and hashed on both sides (a hash of every row as text, summed: the same rows in any
    /// order give the same), each difference said; how many rows in all, and how many tables differ.
    /// </summary>
    private static async Task<(long Rows, int Differ)> CheckAsync(NpgsqlConnection src, NpgsqlTransaction snapshot, NpgsqlConnection dst, NpgsqlTransaction tx, MovePlan plan, Action<string> say, CancellationToken ct)
    {
        var rows = 0L;
        var differ = 0;
        foreach (var t in plan.Order)
        {
            var (theirs, theirSum) = await CountAsync(src, snapshot, t, plan.Columns[t.Key], ct);
            var (ours, ourSum) = await CountAsync(dst, tx, t, plan.Columns[t.Key], ct);
            rows += ours;
            if (theirs == ours && theirSum == ourSum) continue;
            differ++;
            say(theirs == ours ? $"{t.Key}: the same {ours} rows in number, but not the same rows." : $"{t.Key}: {theirs} rows on Supabase, {ours} here.");
        }
        return (rows, differ);
    }

    /// <summary>How many rows a table has, and a hash of every one of them as text, summed: the same rows in any order give the same.</summary>
    internal static async Task<(long Count, string Sum)> CountAsync(NpgsqlConnection conn, NpgsqlTransaction tx, DbTable t, IEnumerable<string> columns, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand($"select count(*), coalesce(sum(hashtextextended(x::text, 0)), 0)::text from (select {string.Join(", ", columns.Select(Quote))} from {t.Sql}) x", conn, tx) { CommandTimeout = 0 };
        await using var rows = await cmd.ExecuteReaderAsync(ct);
        await rows.ReadAsync(ct);
        return (rows.GetInt64(0), rows.GetString(1));
    }

    private static string Enable(DbTrigger t) => t.Enabled switch
    {
        "A" => "enable always trigger " + Quote(t.Name),
        "R" => "enable replica trigger " + Quote(t.Name),
        _ => "enable trigger " + Quote(t.Name),
    };

    /// <summary>The tables of ours (public and signin), Supabase Auth's two, their sequences and migrations.</summary>
    internal static async Task<DbShape> ShapeAsync(NpgsqlConnection conn, NpgsqlTransaction tx, CancellationToken ct)
    {
        const string tables = """
            select coalesce(json_agg(t order by t.schema, t.name), '[]')::text from (
              select n.nspname as schema, c.relname as name, c.relpersistence = 'u' as unlogged,
                (select coalesce(json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
                   'notNull', a.attnotnull, 'generated', a.attgenerated <> '') order by a.attnum), '[]')
                 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
                (select coalesce(json_agg(json_build_object('name', g.tgname, 'enabled', g.tgenabled::text) order by g.tgname), '[]')
                 from pg_trigger g where g.tgrelid = c.oid and not g.tgisinternal) as triggers,
                (select coalesce(json_agg(json_build_object('name', f.conname, 'parent', pn.nspname || '.' || pc.relname,
                   'deferrable', f.condeferrable, 'deferred', f.condeferred) order by f.conname), '[]')
                 from pg_constraint f join pg_class pc on pc.oid = f.confrelid join pg_namespace pn on pn.oid = pc.relnamespace
                 where f.conrelid = c.oid and f.contype = 'f') as parents
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where c.relkind in ('r', 'p') and not c.relispartition
                and (n.nspname in ('public', 'signin') or (n.nspname = 'auth' and c.relname in ('users', 'mfa_factors')))
            ) t
            """;
        const string sequences = """
            select coalesce(json_agg(n.nspname || '.' || c.relname order by n.nspname, c.relname), '[]')::text
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where c.relkind = 'S' and n.nspname in ('public', 'signin')
            """;
        var list = JsonSerializer.Deserialize<List<DbTable>>(await Migrator.ScalarAsync<string>(conn, tables, ct, tx), Read) ?? [];
        var seqs = JsonSerializer.Deserialize<List<string>>(await Migrator.ScalarAsync<string>(conn, sequences, ct, tx), Read) ?? [];
        IReadOnlyList<string>? migrations = null;
        if (await Migrator.ScalarAsync<bool>(conn, "select to_regclass('supabase_migrations.schema_migrations') is not null", ct, tx))
            migrations = (await Migrator.AppliedAsync(conn, ct, tx)).Order(StringComparer.Ordinal).ToList();
        return new DbShape(list, seqs, migrations);
    }

    /// <summary>When this database went live (DataMove.MarkLiveAsync), or null.</summary>
    private static async Task<DateTime?> LiveSinceAsync(NpgsqlConnection conn, NpgsqlTransaction tx, CancellationToken ct)
    {
        if (await Migrator.ScalarAsync<bool>(conn, "select to_regclass('supabase_migrations.data_moves') is null", ct, tx)) return null;
        await using var cmd = new NpgsqlCommand("select min(at) from supabase_migrations.data_moves where what = 'live'", conn, tx);
        return await cmd.ExecuteScalarAsync(ct) is DateTime at ? at : null;
    }

    /// <summary>Each move, and the database going live, recorded beside the record of its migrations.</summary>
    private static async Task RecordAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string what, Dictionary<string, object?> detail, CancellationToken ct)
    {
        await Migrator.ExecAsync(conn, "create table if not exists supabase_migrations.data_moves (at timestamptz primary key default clock_timestamp(), " +
            "what text not null check (what in ('move', 'live')), detail jsonb not null default '{}')", ct, tx);
        await using var cmd = new NpgsqlCommand("insert into supabase_migrations.data_moves (what, detail) values ($1, $2)", conn, tx);
        cmd.Parameters.Add(new NpgsqlParameter { Value = what });
        cmd.Parameters.Add(Db.Json(JsonSerializer.Serialize(detail)));
        await cmd.ExecuteNonQueryAsync(ct);
    }
}
