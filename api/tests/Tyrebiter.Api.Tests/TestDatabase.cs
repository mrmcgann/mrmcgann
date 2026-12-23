using Npgsql;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A fresh database for the tests, built the way the database job builds production's on AlloyDB (Data/Migrator.cs:
/// the base, every migration, the server's policies), then the sample data. As on AlloyDB, the server role can't skip
/// row security (it reaches every row through its policies), and the API logs in as its own login, which can only act
/// as each caller. Postgres comes from TEST_PG (default: the local socket in /tmp); the database tests (tests/db), which
/// give the server role back its BYPASSRLS as Supabase's has, run against a cluster of their own in CI.
/// </summary>
public sealed class TestDatabase : IAsyncLifetime
{
    public const string Name = "tyrebiter_api_test";
    public static string Server => Environment.GetEnvironmentVariable("TEST_PG") ?? "Host=/tmp;Username=postgres";

    /// <summary>The database's owner, for setting tests up (and the database tests' own checks).</summary>
    public static string ConnectionString => $"{Server};Database={Name};Pooling=false";

    /// <summary>A password for the API's login, new each run (never one written down).</summary>
    private static readonly string ApiPassword = Guid.NewGuid().ToString("N");

    /// <summary>The API's own login (Migrator.ApiLogin), as production's database-url has it.</summary>
    public static string ApiConnectionString => new NpgsqlConnectionStringBuilder(ConnectionString)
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
        await using (var admin = new NpgsqlConnection($"{Server};Database=postgres;Pooling=false"))
        {
            await admin.OpenAsync();
            await using var drop = new NpgsqlCommand($"drop database if exists {Name} with (force)", admin);
            await drop.ExecuteNonQueryAsync();
            await using var create = new NpgsqlCommand($"create database {Name}", admin);
            await create.ExecuteNonQueryAsync();
        }
        // the API's login first, so the migrator lets it act as each caller (roles are the server's, not the database's)
        await using (var admin = new NpgsqlConnection($"{Server};Database=postgres;Pooling=false"))
        {
            await admin.OpenAsync();
            var login = Tyrebiter.Api.Data.Migrator.ApiLogin;
            await using var role = new NpgsqlCommand($$"""
                do $$ begin create role {{login}} login noinherit; exception when duplicate_object then null; end $$;
                alter role {{login}} login noinherit password '{{ApiPassword}}';
                alter role service_role nobypassrls;
                """, admin);
            await role.ExecuteNonQueryAsync();
        }
        await Tyrebiter.Api.Data.Migrator.RunAsync(ConnectionString, (_) => { });
        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync();
        await using var seed = new NpgsqlCommand(await File.ReadAllTextAsync(Path.Combine(RepoRoot, "supabase", "seed.sql")), db) { CommandTimeout = 300 };
        await seed.ExecuteNonQueryAsync();
    }

    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>Runs SQL as the database owner (setting up a test), returning the first value.</summary>
    public async Task<object?> RunAsync(string sql, params object?[] args)
    {
        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        foreach (var a in args) cmd.Parameters.Add(new NpgsqlParameter { Value = a ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync();
    }
}
