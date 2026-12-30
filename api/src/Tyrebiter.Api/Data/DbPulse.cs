using Microsoft.Extensions.Options;
using Npgsql;

namespace Tyrebiter.Api.Data;

/// <summary>How often each server looks at the database (<c>Pulse:EveryMs</c>; 0: never, for tests), and how long one look is given.</summary>
public sealed class PulseOptions
{
    public int EveryMs { get; set; } = 1000;

    public int LookMs { get; set; } = 1000;
}

/// <summary>
/// One look at the database a second, on a connection of its own. A database that's gone says so (the connection's refused),
/// and <see cref="Breaker"/> soon stops everyone asking; one that's stuck takes every call and never answers it, so without
/// this everyone waits their whole time on it, connection after connection, while pages we have a copy of wait too. Two
/// looks in a row without an answer, and nothing else getting one either, and it's left alone: whatever was waiting is told
/// at once, and everything after it, until a look is answered again.
/// </summary>
public sealed class DbPulse(DbPools pools, IOptions<PulseOptions> options, ILogger<DbPulse> log, Services.SiteMinutes? minutes = null) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        options.Value.EveryMs <= 0 ? Task.CompletedTask : Task.WhenAll(pools.Watched.Select((w) => WatchAsync(w, stoppingToken)));

    private async Task WatchAsync(WatchedDatabase db, CancellationToken stop)
    {
        var look = new Look(db, options.Value.LookMs);
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(options.Value.EveryMs));
        var missed = 0;
        long first = 0;
        try
        {
            while (await timer.WaitForNextTickAsync(stop))
            {
                var began = Environment.TickCount64;
                var there = await look.AsksAsync();
                // (only the database itself is what people bid on: a read copy that's away is answered for)
                if (db.Main) minutes?.Look(there);
                if (there)
                {
                    missed = 0;
                    if (db.Release()) log.LogWarning("The database ({Name}) is answering again", db.Name);
                    continue;
                }
                if (missed++ == 0) first = began;
                // a server that's only short of breath itself would miss looks too, so nothing else can have had an answer since
                if (missed >= 2 && db.Answered < first && db.Hold()) log.LogError("The database ({Name}) isn't answering: left alone until it does", db.Name);
            }
        }
        catch (OperationCanceledException)
        {
            // the server's stopping
        }
        finally
        {
            await look.DisposeAsync();
        }
    }

    /// <summary>
    /// One connection, asked "select 1" again and again, and given up on (never waited for) when it doesn't answer in time. While
    /// the database is stuck another can't even be opened, which has two seconds to happen, so they never add up.
    /// </summary>
    private sealed class Look(WatchedDatabase db, int ms) : IAsyncDisposable
    {
        private NpgsqlConnection? conn;

        public async Task<bool> AsksAsync()
        {
            var ask = AskAsync();
            try
            {
                return await ask.WaitAsync(TimeSpan.FromMilliseconds(ms));
            }
            catch (TimeoutException)
            {
                // (it came just as we gave up on it)
                if (ask.IsCompleted) return await ask;
                // it's stuck: the connection's let go of in its own time, and the next look opens another
                var stuck = conn;
                conn = null;
                _ = ask.ContinueWith((_) => stuck is null ? Task.CompletedTask : stuck.DisposeAsync().AsTask(), TaskScheduler.Default);
                return false;
            }
        }

        private async Task<bool> AskAsync()
        {
            var c = conn;
            try
            {
                if (c is null)
                {
                    c = new NpgsqlConnection(db.Address);
                    await c.OpenAsync();
                    conn = c;
                }
                await using var cmd = new NpgsqlCommand("select 1", c);
                return await cmd.ExecuteScalarAsync() is 1;
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException or System.Net.Sockets.SocketException or InvalidOperationException or ObjectDisposedException)
            {
                if (ReferenceEquals(conn, c)) conn = null;
                if (c is not null) await c.DisposeAsync();
                return false;
            }
        }

        public async ValueTask DisposeAsync()
        {
            if (conn is not null) await conn.DisposeAsync();
        }
    }
}

/// <summary>A database this server watches (the main one, or the read copies' address), and every lane that uses it.</summary>
public sealed record WatchedDatabase(string Name, string Address, bool Main, IReadOnlyList<DbPool> Lanes)
{
    /// <summary>When anything last had an answer from it.</summary>
    public long Answered => Lanes.Max((l) => l.Breaker.Answered);

    /// <summary>Leaves it alone: true the first time. What was waiting on it is told, and there'll be new connections (the old ones lead nowhere).</summary>
    public bool Hold()
    {
        var first = false;
        foreach (var lane in Lanes)
        {
            if (!lane.Breaker.Hold()) continue;
            first = true;
            lane.Renew();
        }
        return first;
    }

    public bool Release()
    {
        var first = false;
        foreach (var lane in Lanes) first |= lane.Breaker.Release();
        return first;
    }
}
