using System.Collections.Frozen;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Early;

/// <summary>
/// Parts of the site that can be turned off in a hurry (Admin → Early warning; admin_switch(), migration 180), because something simpler
/// does the same job a little worse. Each server looks every few seconds and keeps what it last knew, so turning one off reaches everyone
/// within that, and none of them waits on the database to know.
/// <list type="bullet">
/// <item><c>live</c>: live prices stop being sent, and every screen looks for itself every few seconds (LiveEndpoints)</item>
/// <item><c>closer</c>: auctions are closed by the clock, once a minute, instead of on the second (Closer)</item>
/// <item><c>memory</c>: searches go to the database instead of each server's own copy of what's for sale (LiveFeed)</item>
/// <item><c>causes</c>: Claude isn't asked why something's gone wrong; what changed just before is still worked out (Causes)</item>
/// </list>
/// Search by photo, writing descriptions, the automatic checks and the background blur have settings of their own that this turns off too.
/// </summary>
public sealed class Switches(DbPools pools, ILogger<Switches> log) : BackgroundService
{
    private FrozenSet<string> off = FrozenSet<string>.Empty;

    /// <summary>Whether our team has turned it off.</summary>
    public bool Off(string key) => Volatile.Read(ref off).Contains(key);

    /// <summary>Looks now.</summary>
    public async Task LookAsync()
    {
        try
        {
            var said = await pools.For(Caller.Service).AskAsync(async (source) =>
            {
                await using var conn = await source.OpenConnectionAsync();
                await using var batch = new NpgsqlBatch(conn);
                batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
                batch.BatchCommands.Add(new NpgsqlBatchCommand("select early_off()"));
                await using var rows = await batch.ExecuteReaderAsync();
                await rows.NextResultAsync();
                return await rows.ReadAsync() ? await rows.GetFieldValueAsync<string[]>(0) : [];
            });
            Volatile.Write(ref off, said.ToFrozenSet(StringComparer.Ordinal));
        }
        catch (Exception e)
        {
            // (what was known a moment ago still stands)
            if (e is not DbBusyException) log.LogWarning(e, "What's been turned off couldn't be looked at");
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        do await LookAsync();
        while (await timer.WaitForNextTickAsync(stoppingToken).AsTask().ContinueWith((t) => t.IsCompletedSuccessfully && t.Result, TaskScheduler.Default));
    }
}
