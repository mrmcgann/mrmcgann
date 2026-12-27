using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Keeps the search engine's index in step with the database (migration 69), the way the reference site feeds its search from
/// events: every listing that changes is queued by the database (search_queue), and this sends what's queued to the
/// engine. It runs on the clock every minute, and straight after a change the API itself made (a bid, a listing saved
/// or paid for), so a change shows in search within a second or two. With no engine set up it only empties the queue.
/// </summary>
public sealed class SearchIndexer(Db db, ISearchEngine engine, ILogger<SearchIndexer> log) : IDisposable
{
    private const int Batch = 500;
    private readonly SemaphoreSlim running = new(1, 1);
    private int kicked;
    /// <summary>When the index is next looked for (Environment.TickCount64; 0: straight away).</summary>
    private long nextIndexCheck;

    public bool Enabled => engine.Enabled;

    public void Dispose() => running.Dispose();

    private static long[] Ids(string? json) =>
        JsonNode.Parse(json ?? "[]") is JsonArray a ? [.. a.Select((x) => x?.GetValue<long>() ?? 0).Where((x) => x > 0)] : [];

    /// <summary>search_docs(): each listing's document, or null for one no search shows (the engine drops it).</summary>
    private async Task<List<(long Id, string? Doc)>> DocsAsync(long[] ids, CancellationToken ct)
    {
        var json = await db.ScalarAsync(Caller.Service,
            "select coalesce(jsonb_agg(jsonb_build_array(d.id, d.doc)), '[]'::jsonb)::text from search_docs($1) d", [ids], ct);
        var docs = new List<(long, string?)>();
        foreach (var row in JsonNode.Parse(json ?? "[]") as JsonArray ?? [])
            if (row is JsonArray pair && pair[0]?.GetValue<long>() is long id)
                docs.Add((id, pair[1] is JsonObject doc ? doc.ToJsonString() : null));
        return docs;
    }

    /// <summary>
    /// Sends what's queued, oldest first, until the queue is empty or the time is up; returns how many listings went.
    /// A new index (none there yet) is filled with every listing first. What the engine didn't take goes back on the queue.
    /// </summary>
    public async Task<int> DrainAsync(TimeSpan budget, CancellationToken ct = default)
    {
        if (!engine.Enabled)
        {
            // nothing reads the queue without an engine: keep it empty (an engine set up later starts with every listing)
            await db.ScalarAsync(Caller.Service, "select search_queue_clear()", null, ct);
            return 0;
        }
        var stop = Environment.TickCount64 + (long)budget.TotalMilliseconds;
        await running.WaitAsync(ct);
        try
        {
            // whether the index is there, checked every five minutes (a new one is filled with every listing)
            if (Environment.TickCount64 >= Interlocked.Read(ref nextIndexCheck))
            {
                if (await engine.EnsureIndexAsync(ct)) await db.ScalarAsync(Caller.Service, "select search_queue_all()", null, ct);
                Interlocked.Exchange(ref nextIndexCheck, Environment.TickCount64 + 300_000);
            }
            var sent = 0;
            while (Environment.TickCount64 < stop)
            {
                var ids = Ids(await db.ScalarAsync(Caller.Service, "select array_to_json(search_queue_take($1))::text", [Batch], ct));
                if (ids.Length == 0) break;
                try
                {
                    await engine.IndexAsync(await DocsAsync(ids, ct), ct);
                    sent += ids.Length;
                }
                catch
                {
                    await db.ScalarAsync(Caller.Service, "select search_queue_put($1)", [ids], CancellationToken.None);
                    // the index may have gone (a new cluster): look again on the next run
                    Interlocked.Exchange(ref nextIndexCheck, 0);
                    throw;
                }
                if (ids.Length < Batch) break;
            }
            return sent;
        }
        finally
        {
            running.Release();
        }
    }

    /// <summary>
    /// After a change the API made: what changed reaches the engine in a moment, several changes together, one run at a
    /// time. A failure waits for the clock's next minute (which reports it).
    /// </summary>
    public void Kick()
    {
        if (!engine.Enabled || Interlocked.Exchange(ref kicked, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(250);
                Interlocked.Exchange(ref kicked, 0);
                await DrainAsync(TimeSpan.FromSeconds(20));
            }
            catch (Exception e)
            {
                Interlocked.Exchange(ref kicked, 0);
                log.LogWarning(e, "Search index: what changed waits for the clock");
            }
        });
    }

    /// <summary>What's waiting to be sent: how many listings, and how long the oldest has waited (search_queue_state()).</summary>
    public async Task<JsonObject> StateAsync(CancellationToken ct = default) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select search_queue_state()::text", null, ct) ?? "{}") as JsonObject ?? [];
}
