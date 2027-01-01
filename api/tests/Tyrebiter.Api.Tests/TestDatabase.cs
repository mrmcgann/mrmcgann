using Npgsql;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A fresh database for the tests, built the way the database job builds production's on AlloyDB (Data/Migrator.cs:
/// the base, every migration, the server's policies), then the sample data. As on AlloyDB, the server role can't skip
/// row security (it reaches every row through its policies), and the API logs in as its own login, which can only act
/// as each caller. Postgres comes from TEST_PG (default: the local socket in /tmp); the database tests (tests/db), which
/// give the server role back its BYPASSRLS as Supabase's has, run against a cluster of their own in CI.
/// </summary>
public sealed class TestDatabase(string name = TestDatabase.Name) : IAsyncLifetime
{
    public const string Name = "tyrebiter_api_test";

    /// <summary>Made once a run, and never used itself: each group of tests that wants a database to itself has a copy of it, in a moment.</summary>
    private const string Made = "tyrebiter_test_made";
    private static readonly Lazy<Task> Making = new(MakeAsync);
    public static string Server => Environment.GetEnvironmentVariable("TEST_PG") ?? "Host=/tmp;Username=postgres";

    /// <summary>The database's owner, for setting tests up (and the database tests' own checks).</summary>
    public static string ConnectionString => At(Name);

    /// <summary>The same, of this one.</summary>
    public string Connection => At(name);

    private static string At(string database) => $"{Server};Database={database};Pooling=false";

    /// <summary>A password for the API's login, new each run (never one written down).</summary>
    private static readonly string ApiPassword = Guid.NewGuid().ToString("N");

    /// <summary>The API's own login (Migrator.ApiLogin), as production's database-url has it.</summary>
    public static string ApiConnectionString => AsTheApi(ConnectionString);

    /// <summary>The same, to this one.</summary>
    public string ApiConnection => AsTheApi(Connection);

    private static string AsTheApi(string owner) => new NpgsqlConnectionStringBuilder(owner)
    {
        Username = Tyrebiter.Api.Data.Migrator.ApiLogin,
        Password = ApiPassword,
        Pooling = true,
    }.ConnectionString;

    public static string RepoRoot
    {
        get
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "supabase", "migrations"))) dir = dir.Parent;
            return dir?.FullName ?? throw new InvalidOperationException("Can't find the repository (supabase/migrations).");
        }
    }

    public async Task InitializeAsync()
    {
        await Making.Value;
        await using var admin = await BuildingAsync();
        await using (var drop = new NpgsqlCommand($"drop database if exists {name} with (force)", admin))
            await drop.ExecuteNonQueryAsync();
        await using var copy = new NpgsqlCommand($"create database {name} template {Made}", admin) { CommandTimeout = 300 };
        await copy.ExecuteNonQueryAsync();
    }

    private static async Task MakeAsync()
    {
        // one test database made at a time: roles are the server's, shared by every database on it (the first made
        // here, on a new server, makes them)
        await using var admin = await BuildingAsync();
        await using (var drop = new NpgsqlCommand($"drop database if exists {Made} with (force)", admin))
            await drop.ExecuteNonQueryAsync();
        await using (var create = new NpgsqlCommand($"create database {Made}", admin))
            await create.ExecuteNonQueryAsync();
        // the API's login first, so the migrator lets it act as each caller
        var login = Tyrebiter.Api.Data.Migrator.ApiLogin;
        await using (var role = new NpgsqlCommand($$"""
            do $$ begin create role {{login}} login noinherit; exception when duplicate_object then null; end $$;
            alter role {{login}} login noinherit password '{{ApiPassword}}';
            """, admin))
            await role.ExecuteNonQueryAsync();
        await Tyrebiter.Api.Data.Migrator.RunAsync(At(Made), (_) => { });
        // as on AlloyDB, the server's role can't skip row security (the migrator's policies let it reach every row)
        await using (var server = new NpgsqlCommand("alter role service_role nobypassrls", admin))
            await server.ExecuteNonQueryAsync();
        await using var db = new NpgsqlConnection(At(Made));
        await db.OpenAsync();
        await using var seed = new NpgsqlCommand(await File.ReadAllTextAsync(Path.Combine(RepoRoot, "supabase", "seed.sql")), db) { CommandTimeout = 300 };
        await seed.ExecuteNonQueryAsync();
    }

    /// <summary>
    /// The server's postgres database, held by this test run's lock on making databases until it's closed: two made at
    /// once would make the server's roles at once, and one would fail.
    /// </summary>
    public static async Task<NpgsqlConnection> BuildingAsync()
    {
        var admin = new NpgsqlConnection($"{Server};Database=postgres;Pooling=false");
        await admin.OpenAsync();
        await using var take = new NpgsqlCommand("select pg_advisory_lock(hashtext('tyrebiter.test-databases'))", admin);
        await take.ExecuteNonQueryAsync();
        return admin;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>Runs SQL as the database owner (setting up a test), returning the first value.</summary>
    public async Task<object?> RunAsync(string sql, params object?[] args)
    {
        await using var db = new NpgsqlConnection(Connection);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        foreach (var a in args) cmd.Parameters.Add(new NpgsqlParameter { Value = a ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync();
    }
}
