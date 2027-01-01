using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Npgsql;

namespace Tyrebiter.Api.Data;

/// <summary>A migration as the image carries it: supabase/migrations/&lt;version&gt;_&lt;name&gt;.sql.</summary>
public sealed record Migration(string Version, string Name, string Sql)
{
    /// <summary>
    /// How a migration's first line starts when it can't be done in a transaction: an index built on a big table while people use it
    /// (<c>create index concurrently</c>), which Postgres does in steps of its own.
    /// </summary>
    public const string Outside = "-- outside a transaction";

    public bool OutsideTransaction => Sql.StartsWith(Outside, StringComparison.Ordinal);
}

/// <summary>
/// How much a migration may hold anyone up, and how long it keeps trying: people are bidding while it runs. It waits half a second for
/// what it needs (everyone who wants the same thing after it is waiting too, and that's less than a search or a page is given before it's
/// answered from the last one kept: PublicCache), lets go, and tries again a little later; and one that's had somebody waiting on it for
/// two seconds is stopped, having changed nothing.
/// </summary>
public sealed record Patience(int WaitMs = 500, int HoldMs = 2_000, int Tries = 40, int Holds = 3, int PauseMs = 1_000, int LongestPauseMs = 20_000);

/// <summary>Something the database jobs won't do, in words for whoever runs them (nothing was changed).</summary>
public sealed class DatabaseJobException(string message) : Exception(message);

/// <summary>
/// Builds the database and keeps it up to date, the way Supabase's own tool does (its record of what's run,
/// supabase_migrations.schema_migrations, as on Supabase): the database itself if it isn't there yet, the base
/// (Data/base.sql) once, then each migration the image carries that hasn't run, oldest first, each in its own transaction
/// with its record. Then what AlloyDB needs that Supabase gave (EnsureAsync): the server's policy on every table with
/// row-level security, and the API's own login able to act as each caller. Safe to run again: nothing runs twice, and two
/// runs at once take turns. It runs while the site's open, with the version before still answering everyone, so it never keeps
/// anyone waiting (<see cref="Patience"/>), and what each migration does has to suit that version too (CLAUDE.md, "Safe updates").
/// </summary>
public static partial class Migrator
{
    /// <summary>The API's own login (Terraform's google_alloydb_user.api): it can only act as anon, authenticated or service_role.</summary>
    public const string ApiLogin = "tyrebiter_api";

    /// <summary>The policy that lets the server (service_role) reach every row, where AlloyDB can't give it BYPASSRLS.</summary>
    public const string ServerPolicy = "tyrebiter_server";

    /// <summary>The lock every database job takes, so a migration and a move never run at once.</summary>
    internal const string LockSql = "select pg_advisory_lock(hashtext('tyrebiter.database'))";

    internal const string UnlockSql = "select pg_advisory_unlock(hashtext('tyrebiter.database'))";

    [GeneratedRegex(@"^(\d{14})_([a-z0-9_]+)\.sql\z")]
    private static partial Regex FileName();

    [GeneratedRegex(@"^[a-z_][a-z0-9_]{0,62}\z")]
    private static partial Regex DatabaseName();

    /// <summary>The base (Data/base.sql), as the image carries it.</summary>
    public static string Base => Read("database/base.sql");

    /// <summary>Every migration the image carries (supabase/migrations), oldest first.</summary>
    public static IReadOnlyList<Migration> All { get; } = Load();

    private static List<Migration> Load()
    {
        var list = new List<Migration>();
        foreach (var resource in typeof(Migrator).Assembly.GetManifestResourceNames())
        {
            if (!resource.StartsWith("migrations/", StringComparison.Ordinal)) continue;
            var file = resource["migrations/".Length..];
            var m = FileName().Match(file);
            if (!m.Success) throw new InvalidOperationException($"A migration's name isn't <version>_<name>.sql: {file}");
            list.Add(new Migration(m.Groups[1].Value, m.Groups[2].Value, Read(resource)));
        }
        list.Sort((a, b) => string.CompareOrdinal(a.Version, b.Version));
        for (var i = 1; i < list.Count; i++)
            if (list[i].Version == list[i - 1].Version) throw new InvalidOperationException($"Two migrations share the version {list[i].Version}.");
        return list;
    }

    private static string Read(string resource)
    {
        using var stream = typeof(Migrator).Assembly.GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException($"The image doesn't carry {resource}.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    /// <summary>
    /// Brings the database up to date (making it first if it isn't there) and says what it did; the base is the
    /// production one unless another is given (the tests' own). Returns the migrations it ran. Throws DatabaseJobException
    /// for what it won't do.
    /// </summary>
    public static async Task<IReadOnlyList<Migration>> RunAsync(string connectionString, Action<string> say, string? baseSql = null,
        IReadOnlyList<Migration>? migrations = null, Patience? patience = null, CancellationToken ct = default)
    {
        await using var conn = await OpenOrMakeAsync(connectionString, say, ct);
        return await RunAsync(conn, connectionString, say, baseSql ?? Base, migrations ?? All, patience ?? new Patience(), ct);
    }

    private static async Task<IReadOnlyList<Migration>> RunAsync(NpgsqlConnection conn, string address, Action<string> say, string baseSql, IReadOnlyList<Migration> all, Patience patience, CancellationToken ct)
    {
        // another job first (an update's migrate, a move) is waited for; after that nothing's waited for long
        await ExecAsync(conn, LockSql, ct);
        try
        {
            await ExecAsync(conn, $"set lock_timeout = {patience.WaitMs}", ct);
            if (await ScalarAsync<bool>(conn, "select to_regclass('supabase_migrations.schema_migrations') is null", ct))
            {
                if (await ScalarAsync<bool>(conn, "select exists (select 1 from pg_namespace where nspname = 'auth')", ct))
                    throw new DatabaseJobException("This database already has an auth schema but no record of its migrations, so it wasn't made here: nothing was changed.");
                await using var tx = await conn.BeginTransactionAsync(ct);
                await ExecAsync(conn, baseSql, ct, tx);
                await ExecAsync(conn, "create schema supabase_migrations; create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text)", ct, tx);
                await tx.CommitAsync(ct);
                say("Made the base (what Supabase gives a database).");
            }

            var applied = await AppliedAsync(conn, ct);
            var newest = applied.Count == 0 ? "" : applied.Max(StringComparer.Ordinal)!;
            var pending = all.Where((m) => !applied.Contains(m.Version)).ToList();
            var early = pending.FirstOrDefault((m) => string.CompareOrdinal(m.Version, newest) < 0);
            if (early is not null)
                throw new DatabaseJobException($"Migration {early.Version}_{early.Name} is older than {newest}, which has already run here: migrations run in order, so nothing was changed.");

            foreach (var m in pending)
            {
                var name = $"{m.Version}_{m.Name}";
                double took;
                if (m.OutsideTransaction)
                {
                    var started = Environment.TickCount64;
                    await OutsideAsync(conn, m, ct);
                    await RecordAsync(conn, m, null, ct);
                    took = Environment.TickCount64 - started;
                }
                else
                {
                    took = await QuicklyAsync(conn, address, name, patience, say, async (tx) =>
                    {
                        await ExecAsync(conn, m.Sql, ct, tx);
                        await RecordAsync(conn, m, tx, ct);
                    }, ct);
                }
                say($"Ran {name} ({(took / 1000).ToString("0.0", CultureInfo.InvariantCulture)} s).");
            }

            var unknown = applied.Where((v) => all.All((m) => m.Version != v)).Order(StringComparer.Ordinal).ToList();
            if (unknown.Count > 0)
                say($"This image is older than the database: it doesn't carry {unknown.Count} that ran here ({string.Join(", ", unknown)}).");

            var (policies, grants) = (0, 0);
            await QuicklyAsync(conn, address, "What AlloyDB needs", patience, say, async (tx) => (policies, grants) = await EnsureAsync(conn, tx, ct), ct);
            await WrittenDownAsync(conn, say, ct);
            say($"Up to date: {pending.Count} migration{(pending.Count == 1 ? "" : "s")} run now, {all.Count} in all"
                + (policies > 0 ? $", the server's policy added to {policies} table{(policies == 1 ? "" : "s")}" : "")
                + (grants > 0 ? $", {ApiLogin} given {grants} right{(grants == 1 ? "" : "s")}" : "") + ".");
            return pending;
        }
        finally
        {
            // a broken connection lets the lock go by itself
            try { await ExecAsync(conn, UnlockSql, CancellationToken.None); } catch (NpgsqlException) { }
        }
    }

    private static async Task RecordAsync(NpgsqlConnection conn, Migration m, NpgsqlTransaction? tx, CancellationToken ct)
    {
        await using var record = new NpgsqlCommand("insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)", conn, tx);
        record.Parameters.Add(new NpgsqlParameter { Value = m.Version });
        record.Parameters.Add(new NpgsqlParameter { Value = m.Name });
        await record.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Does something in one transaction without holding anyone up, however many tries it takes (<see cref="Patience"/>): none of it's
    /// kept until all of it's done. Returns how long the try that did it took, in thousandths of a second.
    /// </summary>
    private static async Task<double> QuicklyAsync(NpgsqlConnection conn, string address, string name, Patience p, Action<string> say, Func<NpgsqlTransaction, Task> work, CancellationToken ct)
    {
        var held = 0;
        for (var go = 1; ; go++)
        {
            var started = Environment.TickCount64;
            string why;
            await using var lookout = await Lookout.StartAsync(address, conn.ProcessID, p, ct);
            try
            {
                await using var tx = await conn.BeginTransactionAsync(ct);
                await work(tx);
                await lookout.DisposeAsync();
                await tx.CommitAsync(ct);
                return Environment.TickCount64 - started;
            }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.QueryCanceled && lookout.Stopped)
            {
                if (++held >= p.Holds)
                    throw new DatabaseJobException($"{name} had people waiting for more than {Seconds(p.HoldMs)} each of the {held} times it was tried, so it hasn't been done: do it in smaller pieces (CLAUDE.md, \"Safe updates\").");
                why = $"{name} had somebody waiting for {Seconds(p.HoldMs)}, so it was stopped and none of it was kept";
            }
            catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.LockNotAvailable or PostgresErrorCodes.DeadlockDetected)
            {
                why = $"{name} needs something that's in use{(lookout.Whose is { } whose ? $" ({whose})" : "")}, so it let go";
            }
            if (go >= p.Tries)
                throw new DatabaseJobException($"{why}. That was {go} tries, so it hasn't been done: find what's using it, then run this again.");
            var pause = (int)Math.Min(p.LongestPauseMs, p.PauseMs * Math.Pow(2, Math.Min(go - 1, 16)));
            say($"{why}: trying again in {Seconds(pause)}.");
            await Task.Delay(pause + RandomNumberGenerator.GetInt32(1 + pause / 4), ct);
        }
    }

    private static string Seconds(int ms) => ms == 1000 ? "a second" : $"{(ms / 1000.0).ToString("0.#", CultureInfo.InvariantCulture)} seconds";

    /// <summary>
    /// Looks on while a migration's going, from a connection of its own: anyone who's been waiting for something it has for too long, and
    /// it's stopped (which undoes it). What it's waiting for itself is noted, to say whose it was.
    /// </summary>
    private sealed class Lookout : IAsyncDisposable
    {
        private readonly NpgsqlConnection look;
        private readonly CancellationTokenSource done = new();
        private readonly Task looking;
        private volatile bool stopped;
        private volatile string? whose;

        /// <summary>Whether it was us that stopped it.</summary>
        public bool Stopped => stopped;

        public string? Whose => whose;

        private Lookout(NpgsqlConnection look, int pid, Patience p)
        {
            this.look = look;
            looking = Task.Run(() => LookAsync(pid, p));
        }

        public static async Task<Lookout> StartAsync(string address, int pid, Patience p, CancellationToken ct)
        {
            var look = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(address)
            {
                Pooling = false, GssEncryptionMode = GssEncryptionMode.Disable, ApplicationName = "tyrebiter-lookout", CommandTimeout = 5,
            }.ConnectionString);
            await look.OpenAsync(ct);
            return new Lookout(look, pid, p);
        }

        private async Task LookAsync(int pid, Patience p)
        {
            try
            {
                while (!done.IsCancellationRequested)
                {
                    await using var ask = new NpgsqlCommand("""
                        select (select max(extract(epoch from clock_timestamp() - l.waitstart) * 1000) from pg_locks l
                                where not l.granted and l.pid <> $1 and $1 = any(pg_blocking_pids(l.pid)))::float8,
                               (select string_agg(distinct coalesce(nullif(a.application_name, ''), 'somebody') || ' for ' || round(extract(epoch from clock_timestamp() - a.xact_start)) || ' s', ', ')
                                from pg_stat_activity a where exists (select 1 from pg_locks m where m.pid = $1 and not m.granted) and a.pid = any(pg_blocking_pids($1)))
                        """, look);
                    ask.Parameters.Add(new NpgsqlParameter { Value = pid });
                    double? waited = null;
                    await using (var r = await ask.ExecuteReaderAsync())
                    {
                        await r.ReadAsync();
                        if (!await r.IsDBNullAsync(0)) waited = r.GetDouble(0);
                        if (!await r.IsDBNullAsync(1)) whose = r.GetString(1);
                    }
                    if (waited >= p.HoldMs && !done.IsCancellationRequested)
                    {
                        stopped = true;
                        await using var stop = new NpgsqlCommand("select pg_cancel_backend($1)", look);
                        stop.Parameters.Add(new NpgsqlParameter { Value = pid });
                        await stop.ExecuteNonQueryAsync();
                        return;
                    }
                    await Task.Delay(100, done.Token);
                }
            }
            catch (OperationCanceledException)
            {
                // it's done
            }
            catch (NpgsqlException)
            {
                // nobody's looking on any more: it still waits no longer than half a second for anything
            }
        }

        public async ValueTask DisposeAsync()
        {
            if (done.IsCancellationRequested) return;
            await done.CancelAsync();
            await looking;
            await look.DisposeAsync();
            done.Dispose();
        }
    }

    [GeneratedRegex(@"^(create (unique )?index concurrently if not exists (?<index>[a-z_][a-z0-9_]*) on|drop index concurrently if exists|analyze|alter table [a-z_.]+ validate constraint) ?", RegexOptions.IgnoreCase)]
    private static partial Regex OutsideStatement();

    /// <summary>What a migration outside a transaction asks for, one at a time (its comments left out).</summary>
    internal static List<string> OutsideStatements(Migration m)
    {
        var text = string.Join('\n', m.Sql.Split('\n').Where((l) => !l.TrimStart().StartsWith("--", StringComparison.Ordinal)));
        var all = text.Split(';').Select((x) => string.Join(' ', x.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))).Where((x) => x.Length > 0).ToList();
        var other = all.FirstOrDefault((x) => !OutsideStatement().IsMatch(x));
        if (other is not null)
            throw new DatabaseJobException($"Migration {m.Version}_{m.Name} says it's outside a transaction, where only indexes are built or dropped (concurrently, if not exists or if exists), constraints validated and tables analysed. This isn't one of those: {(other.Length > 80 ? other[..80] + "…" : other)}");
        return all;
    }

    /// <summary>
    /// Each of them by itself, waiting as long as it needs: none of them keeps anyone from reading or changing anything. One that was
    /// stopped half way leaves an index nothing uses, which is taken away first, so running it again is safe.
    /// </summary>
    private static async Task OutsideAsync(NpgsqlConnection conn, Migration m, CancellationToken ct)
    {
        var all = OutsideStatements(m);
        await using var was = new NpgsqlCommand("select current_setting('lock_timeout')", conn);
        var before = (string)(await was.ExecuteScalarAsync(ct))!;
        await ExecAsync(conn, "set lock_timeout = 0", ct);
        foreach (var statement in all)
        {
            if (OutsideStatement().Match(statement).Groups["index"] is { Success: true, Value: var index }
                && await ScalarAsync<bool>(conn, $"select exists (select 1 from pg_index where indexrelid = to_regclass('{index}') and not indisvalid)", ct))
                await ExecAsync(conn, $"drop index concurrently {index}", ct);
            await ExecAsync(conn, statement, ct);
        }
        await ExecAsync(conn, $"set lock_timeout = '{before}'", ct);
    }

    /// <summary>
    /// What AlloyDB needs that Supabase gave: the server (service_role) reaches every row of every table with row-level
    /// security through a policy of its own (AlloyDB's postgres user can't give it BYPASSRLS), and the API's login, once
    /// it's there, can act as each caller and nothing else (never inheriting what they can do). Returns how many of each
    /// it added (none when they're all there).
    /// </summary>
    private static async Task<(int Policies, int Grants)> EnsureAsync(NpgsqlConnection conn, NpgsqlTransaction tx, CancellationToken ct)
    {
        var tables = new List<string>();
        await using (var find = new NpgsqlCommand(
            "select c.oid::regclass::text from pg_class c join pg_namespace s on s.oid = c.relnamespace " +
            "where c.relkind in ('r', 'p') and c.relrowsecurity and s.nspname in ('public', 'signin') " +
            "and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = $1) order by 1", conn, tx))
        {
            find.Parameters.Add(new NpgsqlParameter { Value = ServerPolicy });
            await using var rows = await find.ExecuteReaderAsync(ct);
            while (await rows.ReadAsync(ct)) tables.Add(rows.GetString(0));
        }
        foreach (var table in tables)
            await ExecAsync(conn, $"create policy {ServerPolicy} on {table} as permissive for all to service_role using (true) with check (true)", ct, tx);

        var grants = 0;
        if (await ScalarAsync<bool>(conn, $"select exists (select 1 from pg_roles where rolname = '{ApiLogin}')", ct, tx))
        {
            var modern = await ScalarAsync<int>(conn, "select current_setting('server_version_num')::int", ct, tx) >= 160000;
            foreach (var role in new[] { "anon", "authenticated", "service_role" })
            {
                var has = await ScalarAsync<bool>(conn,
                    $"select exists (select 1 from pg_auth_members m where m.roleid = '{role}'::regrole and m.member = '{ApiLogin}'::regrole)", ct, tx);
                if (has) continue;
                await ExecAsync(conn, $"grant {role} to {ApiLogin}" + (modern ? " with inherit false, set true" : ""), ct, tx);
                grants++;
            }
            // it reads the statements it asks most before it's any caller (Db.cs), so it has to be able to find what they name.
            // Only find it: running or reading any of it is still each caller's to be allowed
            foreach (var schema in new[] { "auth", "signin" })
            {
                if (await ScalarAsync<bool>(conn, $"select to_regnamespace('{schema}') is null or has_schema_privilege('{ApiLogin}', '{schema}', 'usage')", ct, tx)) continue;
                await ExecAsync(conn, $"grant usage on schema {schema} to {ApiLogin}", ct, tx);
                grants++;
            }
        }
        return (tables.Count, grants);
    }

    /// <summary>
    /// Everything that's asked of the database as its owner is written down, where the server can (pgAudit: infra/database.tf turns it on, and
    /// infra/watched.tf keeps it for 400 days): the statement, and never what was put in it. Only for that log-in: it's ours, for jobs like this
    /// one, so anybody else using it is somebody who's got in. The API's own would be every page that's ever opened.
    /// </summary>
    private static async Task WrittenDownAsync(NpgsqlConnection conn, Action<string> say, CancellationToken ct)
    {
        try
        {
            if (!await ScalarAsync<bool>(conn, "select coalesce(current_setting('alloydb.enable_pgaudit', true), 'off') = 'on' and exists (select 1 from pg_available_extensions where name = 'pgaudit')", ct)) return;
            await ExecAsync(conn, "create extension if not exists pgaudit; alter role current_user set pgaudit.log = 'all'; alter role current_user set pgaudit.log_parameter = 'off'", ct);
        }
        catch (PostgresException e)
        {
            // (nothing else here waits on it)
            say($"What's asked of the database as its owner isn't being written down: {e.MessageText}");
        }
    }

    /// <summary>The migrations that have run here (by version).</summary>
    internal static async Task<HashSet<string>> AppliedAsync(NpgsqlConnection conn, CancellationToken ct, NpgsqlTransaction? tx = null)
    {
        var applied = new HashSet<string>(StringComparer.Ordinal);
        if (await ScalarAsync<bool>(conn, "select to_regclass('supabase_migrations.schema_migrations') is null", ct, tx)) return applied;
        await using var cmd = new NpgsqlCommand("select version from supabase_migrations.schema_migrations", conn, tx);
        await using var rows = await cmd.ExecuteReaderAsync(ct);
        while (await rows.ReadAsync(ct)) applied.Add(rows.GetString(0));
        return applied;
    }

    /// <summary>
    /// Opens the database, making it first (from the server's own postgres database) the first time: our own database,
    /// owned by the login that made it, where AlloyDB's postgres database isn't.
    /// </summary>
    internal static async Task<NpgsqlConnection> OpenOrMakeAsync(string connectionString, Action<string> say, CancellationToken ct)
    {
        // never Kerberos (the image has no library for it: asking only writes an error to the log)
        var csb = new NpgsqlConnectionStringBuilder(connectionString) { Pooling = false, GssEncryptionMode = GssEncryptionMode.Disable, ApplicationName = "tyrebiter-migrate" };
        var conn = new NpgsqlConnection(csb.ConnectionString);
        try
        {
            await conn.OpenAsync(ct);
            return conn;
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.InvalidCatalogName)
        {
            await conn.DisposeAsync();
        }
        var name = csb.Database ?? "";
        if (!DatabaseName().IsMatch(name)) throw new DatabaseJobException($"The database \"{name}\" isn't there, and its name isn't one this job makes (small letters, numbers and _).");
        await using (var server = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(csb.ConnectionString) { Database = "postgres" }.ConnectionString))
        {
            await server.OpenAsync(ct);
            await ExecAsync(server, $"create database {name}", ct);
        }
        say($"Made the database {name}.");
        conn = new NpgsqlConnection(csb.ConnectionString);
        await conn.OpenAsync(ct);
        return conn;
    }

    internal static async Task ExecAsync(NpgsqlConnection conn, string sql, CancellationToken ct, NpgsqlTransaction? tx = null)
    {
        await using var cmd = new NpgsqlCommand(sql, conn, tx) { CommandTimeout = 0 };
        await cmd.ExecuteNonQueryAsync(ct);
    }

    internal static async Task<T> ScalarAsync<T>(NpgsqlConnection conn, string sql, CancellationToken ct, NpgsqlTransaction? tx = null)
    {
        await using var cmd = new NpgsqlCommand(sql, conn, tx) { CommandTimeout = 0 };
        var value = await cmd.ExecuteScalarAsync(ct);
        return (T)Convert.ChangeType(value!, typeof(T), System.Globalization.CultureInfo.InvariantCulture);
    }
}
