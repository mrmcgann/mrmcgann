using Npgsql;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A fresh database for the tests, built the way the database tests build theirs: Supabase's base (auth, roles), every
/// migration in order, then the sample data. Postgres comes from TEST_PG (default: the local socket in /tmp).
/// </summary>
public sealed class TestDatabase : IAsyncLifetime
{
    public const string Name = "tyrebiter_api_test";
    public static string Server => Environment.GetEnvironmentVariable("TEST_PG") ?? "Host=/tmp;Username=postgres";
    public static string ConnectionString => $"{Server};Database={Name};Pooling=false";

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
        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync();
        var files = new List<string> { Path.Combine(RepoRoot, "tests", "db", "supabase_base.sql") };
        files.AddRange(Directory.GetFiles(Path.Combine(RepoRoot, "supabase", "migrations"), "*.sql").Order(StringComparer.Ordinal));
        files.Add(Path.Combine(RepoRoot, "supabase", "seed.sql"));
        foreach (var file in files)
        {
            await using var cmd = new NpgsqlCommand(await File.ReadAllTextAsync(file), db) { CommandTimeout = 300 };
            await cmd.ExecuteNonQueryAsync();
        }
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
