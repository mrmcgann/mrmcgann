using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>How often what's been counted is written (<c>Tally:EveryMs</c>; 0: straight away, for tests).</summary>
public sealed class TallyOptions
{
    public int EveryMs { get; set; } = 1000;
}

/// <summary>
/// Everything counted as people look around: looks at a listing, a member's Recently viewed, visits for Insights, ads seen.
/// Each used to be a write or two of its own; now each server adds them up and writes them together, once a second, in one
/// call (tally_save(), migration 175). Nobody waits on it, and a listing's own row (the one bids need) isn't touched for
/// a look. When the database can't take them they wait here, so many at most, and go with the next write.
/// </summary>
public sealed class Tally(Db db, IOptions<TallyOptions> options, ILogger<Tally> log) : BackgroundService
{
    /// <summary>The most of each kept while there's no writing them (a few minutes of a very busy server).</summary>
    private const int Most = 60_000;

    /// <summary>The most written at once.</summary>
    private const int AtOnce = 2_000;

    private readonly ConcurrentQueue<(long Lot, string Network)> looks = new();
    private readonly ConcurrentQueue<(Guid Member, long Lot, DateTimeOffset At)> recent = new();
    private readonly ConcurrentQueue<JsonObject> visits = new();
    private readonly ConcurrentDictionary<(long Banner, string Spot, string What, string? Size, string? Cat, string? State, decimal? Seconds), int> ads = new();
    private readonly SemaphoreSlim writing = new(1, 1);

    private bool AtOnceEach => options.Value.EveryMs <= 0;

    /// <summary>A look at a listing, from this network (120 an hour count from one).</summary>
    public Task LookAsync(long lot, string network)
    {
        if (looks.Count < Most) looks.Enqueue((lot, network));
        return AtOnceEach ? FlushAsync() : Task.CompletedTask;
    }

    /// <summary>A member's own look, for their Recently viewed.</summary>
    public Task RecentAsync(Guid member, long lot)
    {
        if (recent.Count < Most) recent.Enqueue((member, lot, DateTimeOffset.UtcNow));
        return AtOnceEach ? FlushAsync() : Task.CompletedTask;
    }

    /// <summary>A page or a search for Insights (web_events' columns, by their names).</summary>
    public Task VisitAsync(JsonObject visit)
    {
        visit["at"] = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
        if (visits.Count < Most) visits.Enqueue(visit);
        return AtOnceEach ? FlushAsync() : Task.CompletedTask;
    }

    /// <summary>An ad seen, clicked or played (ad_count(): migrations 118, 119 and 146).</summary>
    public Task AdAsync(long banner, string spot, string what, string? size, string? cat, string? state, decimal? seconds = null)
    {
        if (ads.Count < Most) ads.AddOrUpdate((banner, spot, what, size, cat, state, seconds), 1, static (_, n) => n + 1);
        return AtOnceEach ? FlushAsync() : Task.CompletedTask;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (AtOnceEach) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(options.Value.EveryMs));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken)) await FlushAsync();
        }
        catch (OperationCanceledException)
        {
            // the server's stopping: what's left goes below
        }
        await FlushAsync();
    }

    /// <summary>Writes what's waiting. Never fails: what couldn't be written goes back to wait for the next time.</summary>
    public async Task FlushAsync()
    {
        await writing.WaitAsync();
        try
        {
            while (true)
            {
                var l = Take(looks);
                var r = Take(recent);
                var v = Take(visits);
                var a = ads.IsEmpty ? [] : ads.Keys.Take(AtOnce).Select((k) => ads.TryRemove(k, out var n) ? (Key: k, N: n) : (Key: k, N: 0)).Where((x) => x.N > 0).ToList();
                if (l.Count + r.Count + v.Count + a.Count == 0) return;
                try
                {
                    await db.ScalarAsync(Caller.Service, "select tally_save($1)::text", [Db.Json(Json(l, r, v, a))]);
                    // (written straight away, a listing's own count is too: otherwise the clock adds them in each minute)
                    if (AtOnceEach && l.Count > 0) await db.ScalarAsync(Caller.Service, "select looks_fold(1000)::text");
                }
                catch (Exception e)
                {
                    log.Log(DbTrouble.Level(e), e, "What was counted couldn't be written just now");
                    // the database was away: these wait. One it refused would be refused again, so those go
                    if (e is not DbBusyException) return;
                    foreach (var x in l) if (looks.Count < Most) looks.Enqueue(x);
                    foreach (var x in r) if (recent.Count < Most) recent.Enqueue(x);
                    foreach (var x in v) if (visits.Count < Most) visits.Enqueue(x);
                    foreach (var (k, n) in a) ads.AddOrUpdate(k, n, (_, m) => m + n);
                    return;
                }
                if (l.Count < AtOnce && r.Count < AtOnce && v.Count < AtOnce && a.Count < AtOnce) return;
            }
        }
        finally
        {
            writing.Release();
        }
    }

    private static List<T> Take<T>(ConcurrentQueue<T> from)
    {
        var list = new List<T>();
        while (list.Count < AtOnce && from.TryDequeue(out var x)) list.Add(x);
        return list;
    }

    private static string Json(List<(long Lot, string Network)> looks, List<(Guid Member, long Lot, DateTimeOffset At)> recent, List<JsonObject> visits,
        List<((long Banner, string Spot, string What, string? Size, string? Cat, string? State, decimal? Seconds) Key, int N)> ads)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartObject();
            w.WriteStartArray("looks");
            foreach (var (lot, net) in looks) { w.WriteStartArray(); w.WriteNumberValue(lot); w.WriteStringValue(net); w.WriteEndArray(); }
            w.WriteEndArray();
            w.WriteStartArray("recent");
            foreach (var (member, lot, at) in recent) { w.WriteStartArray(); w.WriteStringValue(member); w.WriteNumberValue(lot); w.WriteStringValue(at); w.WriteEndArray(); }
            w.WriteEndArray();
            w.WriteStartArray("visits");
            foreach (var v in visits) v.WriteTo(w);
            w.WriteEndArray();
            w.WriteStartArray("ads");
            foreach (var (k, n) in ads)
            {
                w.WriteStartObject();
                w.WriteNumber("banner", k.Banner);
                w.WriteString("spot", k.Spot);
                w.WriteString("what", k.What);
                w.WriteString("size", k.Size);
                w.WriteString("cat", k.Cat);
                w.WriteString("state", k.State);
                if (k.Seconds is { } s) w.WriteNumber("seconds", s);
                w.WriteNumber("n", n);
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return System.Text.Encoding.UTF8.GetString(stream.GetBuffer(), 0, (int)stream.Length);
    }
}
