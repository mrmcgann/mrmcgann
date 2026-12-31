using System.Security.Cryptography.X509Certificates;
using Npgsql;

namespace Tyrebiter.Api.Data;

/// <summary>
/// The database's own jobs, run from the API's image as the Cloud Run job "database" (infra/database.tf), named by the
/// image's first argument:
///   migrate  the database made, if it isn't there, and brought up to date (Migrator: what deploys run first)
///   move     everything moved across from Supabase, then held to it (DataMove.MoveAsync: the rehearsals and the real one)
///   compare  this database held to Supabase, changing neither (DataMove.CompareAsync)
///   live     this database marked live, so nothing is moved into it again (the switch-over's last step)
/// The database is ConnectionStrings:Database (the jobs' own login, which owns what the migrations make; never the API's),
/// Supabase's ConnectionStrings:Source, and Supabase's certificate Move:SourceCa, so the copy's way across is checked.
/// Exit codes: 0 done, 1 the two differ, 2 refused (said why; nothing changed), 3 it stopped (said where).
/// </summary>
public static class DatabaseJobs
{
    public static readonly IReadOnlyList<string> Names = ["migrate", "move", "compare", "live"];

    public static async Task<int> RunAsync(string job, IConfiguration config, Action<string> say, CancellationToken ct = default)
    {
        try
        {
            var database = Set(config.GetConnectionString("Database")) ?? throw new DatabaseJobException("ConnectionStrings:Database (this database) isn't set: nothing was done.");
            switch (job)
            {
                case "migrate":
                    try
                    {
                        var from = Environment.TickCount64;
                        var ran = await Migrator.RunAsync(database, say, ct: ct);
                        await SaidAsync(database, Did(ran, Environment.TickCount64 - from));
                        return 0;
                    }
                    catch (Exception e) when (e is DatabaseJobException or PostgresException)
                    {
                        await SaidAsync(database, e is PostgresException p ? $"A migration couldn't be done, and none of it was kept: {p.MessageText}." : e.Message);
                        throw;
                    }
                case "live":
                    await using (var here = Open(database))
                        return await DataMove.MarkLiveAsync(here, say, ct) ? 0 : 2;
                case "move" or "compare":
                    var source = Set(config.GetConnectionString("Source")) ?? throw new DatabaseJobException("ConnectionStrings:Source (Supabase's database) isn't set: nothing was done.");
                    await using (var there = OpenSource(source, Set(config["Move:SourceCa"])))
                    await using (var here = Open(database))
                        return job == "move" ? await DataMove.MoveAsync(there, here, say, ct) : await DataMove.CompareAsync(there, here, say, ct);
                default:
                    throw new DatabaseJobException($"There's no database job called {job}: {string.Join(", ", Names)}.");
            }
        }
        catch (DatabaseJobException e)
        {
            say(e.Message);
            return 2;
        }
        catch (Exception e)
        {
            say("It stopped, and what it was doing wasn't kept: " + (e is PostgresException p ? $"{p.MessageText}{(p.Detail is { } d ? $" ({d})" : "")}" : e.Message));
            return 3;
        }
    }

    private static string Did(IReadOnlyList<Migration> ran, long ms) => ran.Count == 0
        ? "The database had nothing to change."
        : $"The database took {(ran.Count == 1 ? "a change" : $"{ran.Count} changes")} ({string.Join(", ", ran.Take(5).Select((m) => m.Name.Replace('_', ' ')))}{(ran.Count > 5 ? "…" : "")}) in {(ms / 1000.0).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture)} seconds.";

    /// <summary>What the migrate job did, left where the updater reads it (Updates/UpdateRecord.cs); it's only words, so nothing stops for it.</summary>
    private static async Task SaidAsync(string database, string said)
    {
        try
        {
            await using var here = Open(database);
            await using var mark = here.CreateCommand("insert into public.health_marks (key, at, value) values ('migrate', clock_timestamp(), jsonb_build_object('said', $1::text)) on conflict (key) do update set at = excluded.at, value = excluded.value");
            mark.Parameters.Add(new NpgsqlParameter { Value = said });
            await mark.ExecuteNonQueryAsync();
        }
        catch (NpgsqlException)
        {
            // (a database so new it has nowhere to say it)
        }
    }

    /// <summary>A setting that's set: "none" is how a secret not used yet is left in Secret Manager (infra/README.md).</summary>
    private static string? Set(string? value) => value is { Length: > 0 } && value != "none" ? value : null;

    private static NpgsqlDataSource Open(string connectionString)
    {
        var builder = new NpgsqlDataSourceBuilder(connectionString) { Name = "database" };
        builder.ConnectionStringBuilder.Pooling = false;
        builder.ConnectionStringBuilder.GssEncryptionMode = GssEncryptionMode.Disable;
        return builder.Build();
    }

    /// <summary>Supabase's database, its certificate checked against Supabase's own (refused where it can't be).</summary>
    internal static NpgsqlDataSource OpenSource(string connectionString, string? certificate)
    {
        var builder = new NpgsqlDataSourceBuilder(connectionString) { Name = "supabase" };
        builder.ConnectionStringBuilder.Pooling = false;
        builder.ConnectionStringBuilder.GssEncryptionMode = GssEncryptionMode.Disable;
        if (certificate is not null)
        {
            var roots = new X509Certificate2Collection();
            try { roots.ImportFromPem(certificate); }
            catch (System.Security.Cryptography.CryptographicException) { roots.Clear(); }
            if (roots.Count == 0) throw new DatabaseJobException("Move:SourceCa isn't a certificate (the PEM text Supabase gives): nothing was done.");
            builder.ConnectionStringBuilder.SslMode = SslMode.VerifyFull;
            builder.UseRootCertificates(roots);
        }
        if (TlsProblem(builder.ConnectionStringBuilder) is { } problem) throw new DatabaseJobException(problem);
        return builder.Build();
    }

    /// <summary>
    /// Why Supabase's database can't be read as asked: anywhere but this machine, its certificate must be checked (the
    /// copy carries every member's details and their passwords' hashes).
    /// </summary>
    internal static string? TlsProblem(NpgsqlConnectionStringBuilder csb)
    {
        var host = csb.Host ?? "";
        var local = host.Length == 0 || host.StartsWith('/') || host is "localhost" or "127.0.0.1" or "::1";
        return local || csb.SslMode is SslMode.VerifyFull or SslMode.VerifyCA
            ? null
            : "Supabase's database is reached over the internet, so its certificate must be checked: put Supabase's (Database settings, SSL configuration) in the supabase-database-ca secret. Nothing was done.";
    }
}
