using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Services;

/// <summary>
/// What this version has answered, ten seconds at a time: how many, how many it couldn't (500 and up) and how long they took
/// (version_slots, migration 178). While a new version's going up, some people are on each, and it's held to the one before by these,
/// over the same minutes (Updates/Updater.cs); so they're written every few seconds, and kept here while the database is away. With them
/// goes that this server's still here (version_servers): one that goes without having been told to has stopped by itself. The website's
/// servers send theirs here to be written with ours.
/// </summary>
public sealed partial class VersionNumbers(DbPools pools, IConfiguration config, ILogger<VersionNumbers> log, Cities.InCharge? city = null) : BackgroundService
{
    private const string UpdaterAgent = "Tyrebiter-Update", WarmupAgent = "Tyrebiter-Warmup", WebsiteAgent = "Tyrebiter-Website";

    private sealed class Slot
    {
        public long Asked, Failed;
        public readonly long[] Times = new long[Answers.Within.Length + 1];
    }

    private readonly ConcurrentDictionary<(long At, string Service, string Version), Slot> slots = new();

    /// <summary>The website's servers that have said they're here since that was last written down.</summary>
    private readonly ConcurrentDictionary<Guid, (string Version, bool Told)> theirs = new();

    private readonly Guid me = Guid.NewGuid();

    /// <summary>Whether this one's been told to stop.</summary>
    private volatile bool told;

    /// <summary>Which of the two this image is being: the API, or live prices.</summary>
    private readonly bool live = LiveServer.Wanted(config);

    /// <summary>Cloud Run's own name for this version (the same code with other settings is another), or the commit it's from.</summary>
    public string Version { get; } = Named(Environment.GetEnvironmentVariable("K_REVISION")) ?? Named(ErrorReports.ReleaseOf(config)) ?? "local";

    [GeneratedRegex("^[0-9a-z][0-9a-z-]{0,62}\\z")]
    private static partial Regex Name();

    private static string? Named(string? x) => x is not null && Name().IsMatch(x) ? x : null;

    private Slot At(long at, string service, string version) => slots.GetOrAdd((at / 10 * 10, service, version), static (_) => new Slot());

    /// <summary>Our own looking isn't people: the health checks, the clock, the watchers, our own rounds, what the servers tell each other, what the website's servers ask for themselves, a version being tried.</summary>
    internal static bool Ours(HttpContext ctx)
    {
        var p = ctx.Request.Path;
        if (p.StartsWithSegments("/healthz") || p.StartsWithSegments("/api/cron") || p.StartsWithSegments("/api/health") || p.StartsWithSegments("/api/watcher") || p.StartsWithSegments("/api/errors") || p.StartsWithSegments("/api/numbers")) return true;
        var agent = ctx.Request.Headers.UserAgent.ToString();
        return agent.StartsWith(UpdaterAgent, StringComparison.Ordinal) || agent.StartsWith(WarmupAgent, StringComparison.Ordinal) || agent.StartsWith(WebsiteAgent, StringComparison.Ordinal) || agent.StartsWith(Cities.CityServers.Agent, StringComparison.Ordinal)
            || agent.StartsWith(Early.Rounds.Agent, StringComparison.Ordinal) || agent.StartsWith(Health.Agent, StringComparison.Ordinal);
    }

    /// <summary>Counts each answer once it's been given.</summary>
    public async Task CountAsync(HttpContext ctx, RequestDelegate next)
    {
        var from = Stopwatch.GetTimestamp();
        await next(ctx);
        // (what's kept waiting on purpose is the live service's, and says nothing about how long answers take)
        var waits = ctx.Request.Path.StartsWithSegments("/api/live");
        if (waits != live || Ours(ctx)) return;
        var slot = At(DateTimeOffset.UtcNow.ToUnixTimeSeconds(), live ? "live" : "api", Version);
        Interlocked.Increment(ref slot.Asked);
        // (one of ours that's said politely is ours all the same)
        if (Early.Journeys.StatusOf(ctx) >= 500) Interlocked.Increment(ref slot.Failed);
        // (nor does one whose asker went away first)
        else if (!waits && !ctx.RequestAborted.IsCancellationRequested) Interlocked.Increment(ref slot.Times[Answers.SlotOf(Stopwatch.GetElapsedTime(from).TotalMilliseconds)]);
    }

    /// <summary>One of the website's servers' own (web/src/numbers.ts), to be written with these: how many were taken.</summary>
    public int Add(JsonNode? given)
    {
        if (given is not JsonObject from || Named(from["version"]?.ToString()) is not { } version || !Guid.TryParse(from["id"]?.ToString(), out var id)) return 0;
        theirs[id] = (version, from["told"]?.ToString() == "true");
        var n = 0;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        foreach (var x in (from["slots"] as JsonArray ?? []).Take(400).OfType<JsonObject>())
        {
            if (x["times"] is not JsonArray { Count: 10 } times) continue;
            if (!long.TryParse(x["at"]?.ToString(), out var at) || at < now - 3600 || at > now + 60) continue;
            long Read(JsonNode? v) => long.TryParse(v?.ToString(), out var i) && i is >= 0 and < 1_000_000 ? i : 0;
            var slot = At(at, "web", version);
            Interlocked.Add(ref slot.Asked, Read(x["asked"]));
            Interlocked.Add(ref slot.Failed, Read(x["failed"]));
            for (var i = 0; i < 10; i++) Interlocked.Add(ref slot.Times[i], Read(times[i]));
            n++;
        }
        return n;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // (said straight away, so it's known whatever comes of what it's still finishing)
        void Tell(PosixSignalContext signal)
        {
            told = true;
            _ = SaveAsync();
        }
        using var term = PosixSignalRegistration.Create(PosixSignal.SIGTERM, Tell);
        using var stop = PosixSignalRegistration.Create(PosixSignal.SIGINT, Tell);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        await SaveAsync();
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken)) await SaveAsync();
        }
        catch (OperationCanceledException)
        {
            // the server's stopping: what's left goes below
        }
        await SaveAsync();
    }

    public async Task SaveAsync()
    {
        // (a city that isn't in charge can't write any: what's been counted there waits, an hour's worth at most)
        if (city is { MayChange: false }) return;
        var taken = new List<((long At, string Service, string Version) Key, Slot S)>();
        foreach (var key in slots.Keys)
            if (slots.TryRemove(key, out var s)) taken.Add((key, s));
        var here = new List<(Guid Id, string Service, string Version, bool Told)> { (me, live ? "live" : "api", Version, told) };
        foreach (var id in theirs.Keys)
            if (theirs.TryRemove(id, out var t)) here.Add((id, "web", t.Version, t.Told));
        var servers = JsonSerializer.Serialize(here.Select((x) => new { id = x.Id, service = x.Service, version = x.Version, told = x.Told }));
        var p = JsonSerializer.Serialize(taken.Select((x) => new { at = x.Key.At, service = x.Key.Service, version = x.Key.Version, asked = x.S.Asked, failed = x.S.Failed, times = x.S.Times }));
        try
        {
            var pool = live ? pools.Live : pools.For(Caller.Service);
            await pool.AskAsync(async (source) =>
            {
                await using var conn = await source.OpenConnectionAsync();
                await using var batch = new NpgsqlBatch(conn);
                batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
                foreach (var (sql, what) in taken.Count > 0 ? [("select version_slots_save($1)", p), ("select version_servers_save($1)", servers)] : new[] { ("select version_servers_save($1)", servers) })
                {
                    var save = new NpgsqlBatchCommand(sql);
                    save.Parameters.Add(new NpgsqlParameter { Value = what, NpgsqlDbType = NpgsqlDbType.Jsonb });
                    batch.BatchCommands.Add(save);
                }
                return await batch.ExecuteNonQueryAsync();
            });
        }
        catch (Exception e)
        {
            // (whatever it was, counting never stops a server)
            if (e is not DbBusyException) log.LogWarning(e, "What this version has answered couldn't be written");
            // (the website's that have been told to stop won't say so again)
            foreach (var x in here.Where((x) => x.Service == "web")) theirs.TryAdd(x.Id, (x.Version, x.Told));
            // (an hour's worth at most: nobody asks about longer ago)
            foreach (var ((at, service, version), s) in taken.Where((x) => x.Key.At > DateTimeOffset.UtcNow.ToUnixTimeSeconds() - 3600))
            {
                var slot = At(at, service, version);
                Interlocked.Add(ref slot.Asked, s.Asked);
                Interlocked.Add(ref slot.Failed, s.Failed);
                for (var i = 0; i < 10; i++) Interlocked.Add(ref slot.Times[i], s.Times[i]);
            }
        }
    }
}
