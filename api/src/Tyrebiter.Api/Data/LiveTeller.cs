using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;

namespace Tyrebiter.Api.Data;

/// <summary>How a change to a listing reaches everyone looking at it ("Prices" in the settings).</summary>
public sealed class PriceOptions
{
    /// <summary>Whether this server listens for changes from the moment it starts (the live service: LiveServer.cs) rather than once somebody's following a listing.</summary>
    public bool Always { get; set; }

    /// <summary>How long someone's kept waiting for a change before they're told there wasn't one. Under what the edge waits for us (infra/fastly.tf).</summary>
    public int HoldMs { get; set; } = 20_000;

    /// <summary>How often what's being followed is checked with the database, whatever's been heard: this when we're hearing of changes, and a second when we aren't.</summary>
    public int CheckMs { get; set; } = 3_000;

    /// <summary>How long this server goes without an answer from the database before it stops saying "nothing's changed": it can't know, so whoever's following is sent to look for themselves.</summary>
    public int LostMs { get; set; } = 5_000;

    /// <summary>How many can be waiting here at once: past it they're asked to come back, and look every few seconds meanwhile.</summary>
    public int Most { get; set; } = 950;

    /// <summary>And how many of those one network can be, so nobody takes every place there is: a phone company's can be a great many people.</summary>
    public int MostEach { get; set; } = 190;

    /// <summary>Between one telling and the next from this server: what changes meanwhile goes together.</summary>
    public int GatherMs { get; set; } = 20;
}

/// <summary>
/// Tells everyone looking at a listing that it's changed, a moment after the change is certain (<see cref="Db"/> says which
/// changed): <c>live_tell()</c> (migration 177) sends what each is now to every live server listening. The first change goes at
/// once and the ones that come while it's going go together, so a rush of bids is a few dozen tellings a second from each server,
/// never one for each bid. One that can't be told is found by the live servers themselves, a few seconds later.
/// </summary>
public sealed class LiveTeller(DbPools pools, IOptions<PriceOptions> options, ILogger<LiveTeller> log)
{
    /// <summary>The most in one go: past it, it's something done to thousands of listings at once, and they go in turn.</summary>
    private const int Most = 200;

    private readonly Lock gate = new();
    private readonly HashSet<long> waiting = [];
    private bool going;

    /// <summary>The numbers of the listings one transaction changed, as it left them: "10599,10600".</summary>
    public void Changed(string lots)
    {
        lock (gate)
        {
            foreach (var part in lots.AsSpan().Split(','))
                if (long.TryParse(lots.AsSpan(part), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var id)) waiting.Add(id);
            if (going || waiting.Count == 0) return;
            going = true;
        }
        // (nothing of whoever changed it goes with it)
        using (ExecutionContext.SuppressFlow()) _ = Task.Run(TellAsync);
    }

    private async Task TellAsync()
    {
        while (true)
        {
            long[] some;
            lock (gate)
            {
                if (waiting.Count == 0)
                {
                    going = false;
                    return;
                }
                some = [.. waiting.Take(Most)];
                waiting.ExceptWith(some);
            }
            var began = Environment.TickCount64;
            try
            {
                await pools.Tell.AskAsync(async (source) =>
                {
                    await using var conn = await source.OpenConnectionAsync();
                    await using var batch = new NpgsqlBatch(conn);
                    batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
                    var tell = new NpgsqlBatchCommand("select live_tell($1)");
                    tell.Parameters.Add(new NpgsqlParameter { Value = some, NpgsqlDbType = NpgsqlDbType.Array | NpgsqlDbType.Bigint });
                    batch.BatchCommands.Add(tell);
                    return await batch.ExecuteNonQueryAsync();
                });
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException or System.Net.Sockets.SocketException or ObjectDisposedException)
            {
                if (e is not DbBusyException) log.LogInformation(e, "{Count} listings' changes weren't told: the live servers find them for themselves", some.Length);
            }
            var left = options.Value.GatherMs - (int)(Environment.TickCount64 - began);
            if (left > 0) await Task.Delay(left);
        }
    }
}
