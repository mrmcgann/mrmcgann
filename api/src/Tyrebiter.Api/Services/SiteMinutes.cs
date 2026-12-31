using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Whether people could bid, minute by minute, as this server saw it (site_minutes, migration 176): its own looks at the
/// database (<see cref="DbPulse"/>), the bids it was asked for and how many had an answer, and how many people's requests it
/// answered at all. Written every few seconds, and kept here while the database is away, so an outage is known about
/// afterwards: auctions that were due to close in it get more time (<c>outage_check()</c>, before anything closes).
/// </summary>
public sealed class SiteMinutes(Db db, Microsoft.Extensions.Options.IOptions<PulseOptions> options, ILogger<SiteMinutes> log, Cities.InCharge? city = null) : BackgroundService
{
    /// <summary>The most minutes kept while there's no writing them: three days.</summary>
    private const int Most = 3 * 24 * 60;

    /// <summary>How many minutes are kept in a city that isn't in charge.</summary>
    private const int Standing = 30;

    private sealed class Minute
    {
        public int Looks, Missed, Bids, Failed, Asked;
    }

    private readonly ConcurrentDictionary<long, Minute> minutes = new();

    private Minute Now => minutes.GetOrAdd(DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60, static (_) => new Minute());

    public void Look(bool answered)
    {
        var m = Now;
        if (answered) Interlocked.Increment(ref m.Looks);
        else Interlocked.Increment(ref m.Missed);
    }

    /// <summary>A person's request, answered (or not: 500 and up), and whether it was a bid or something like one.</summary>
    public void Request(int status, bool bid)
    {
        var m = Now;
        if (status < 500) Interlocked.Increment(ref m.Asked);
        if (!bid) return;
        if (status < 500) Interlocked.Increment(ref m.Bids);
        else Interlocked.Increment(ref m.Failed);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (options.Value.EveryMs <= 0) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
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

    /// <summary>Writes what's been counted (site_minutes_save()); what couldn't be written waits for the next time.</summary>
    public async Task SaveAsync()
    {
        var taken = new List<(long At, Minute M)>();
        foreach (var at in minutes.Keys.Order())
            if (minutes.TryRemove(at, out var m)) taken.Add((at, m));
        if (taken.Count == 0) return;
        // a city that isn't in charge has no say in it. (One that's about to be keeps its last few minutes: people were sent here, and couldn't bid.)
        if (city is { MayChange: false }) taken = [.. taken.Where((x) => x.At > DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60 - Standing)];
        try
        {
            await db.ScalarAsync(Caller.Service, "select site_minutes_save($1)::text", [Db.Json(JsonSerializer.Serialize(taken.Select((x) => new object[]
            {
                DateTimeOffset.FromUnixTimeSeconds(x.At * 60).ToString("O", CultureInfo.InvariantCulture), x.M.Looks, x.M.Missed, x.M.Bids, x.M.Failed, x.M.Asked,
            })))]);
        }
        catch (Npgsql.NpgsqlException e)
        {
            if (e is not DbBusyException) log.LogWarning(e, "The minutes couldn't be written");
            foreach (var (at, x) in taken.TakeLast(Most))
            {
                var m = minutes.GetOrAdd(at, static (_) => new Minute());
                Interlocked.Add(ref m.Looks, x.Looks);
                Interlocked.Add(ref m.Missed, x.Missed);
                Interlocked.Add(ref m.Bids, x.Bids);
                Interlocked.Add(ref m.Failed, x.Failed);
                Interlocked.Add(ref m.Asked, x.Asked);
            }
        }
    }
}
