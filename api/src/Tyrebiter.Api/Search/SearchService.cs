using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Search;

/// <summary>
/// Search. What's for sale is in this server's own memory (<see cref="LiveIndex"/>, a second behind the database), so
/// finding, ordering and counting it asks nobody; the cards are kept too (<see cref="ListCards"/>). A search it doesn't answer
/// (listings that have closed), or one asked before it's been filled, goes to the search engine when there's one set up
/// (Search:Url, the way the reference site runs it: EngineQuery), else to the database, whose rules (search_ids(),
/// lot_facets()) the other two are held to. With the engine down the database answers, and with the database down what's in
/// memory does, however far behind it's got (fifteen minutes at most).
/// </summary>
public sealed class SearchService(Db db, LiveIndex index, LiveFeed feed, ListCards cards, ISearchEngine engine, IOptions<SearchEngineOptions> options, ILogger<SearchService> log)
{
    public bool EngineOn => engine.Enabled;

    private long restsUntil;
    private bool EngineUp => engine.Enabled && Environment.TickCount64 >= Volatile.Read(ref restsUntil);

    /// <summary>Where each place searched near is (place_point()): the same few thousand, which never move.</summary>
    private readonly ConcurrentDictionary<string, (decimal Lat, decimal Lng)?> places = new(StringComparer.Ordinal);

    /// <summary>search_prep(): the filters with the words to look for (<c>_w</c>) or a listing number (<c>_lot</c>).</summary>
    private async Task<JsonObject> PrepAsync(string filters, CancellationToken ct) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Anon, "select search_prep($1)::text", [Db.Json(filters)], ct) ?? "{}") as JsonObject ?? [];

    private CancellationTokenSource Deadline() => new(TimeSpan.FromMilliseconds(Math.Clamp(options.Value.SearchTimeoutMs, 200, 30_000)));

    private void Failed(Exception e, string what)
    {
        // not asked again for a few seconds, so nobody else waits on it either
        Volatile.Write(ref restsUntil, Environment.TickCount64 + 10_000);
        log.LogWarning(e, "Search engine: {What} answered by the database instead", what);
        ErrorReports.Later(new ErrorReport("server", "Search engine", $"{what}: {e.Message}", e.StackTrace, "/api/lots/search", "search engine"));
    }

    private static bool EngineTrouble(Exception e) =>
        e is SearchEngineException or HttpRequestException or TaskCanceledException or OperationCanceledException or JsonException or InvalidOperationException or FormatException;

    /// <summary>A search taken apart for the copy in memory; null when it isn't one it answers.</summary>
    private async Task<LiveQuery?> LiveAsync(JsonObject f, CancellationToken ct)
    {
        if (LiveQuery.Text(f["near"]) is { Length: > 0 } near && !places.ContainsKey(near))
        {
            var point = JsonNode.Parse(await db.ScalarAsync(Caller.Anon, "select to_json(place_point($1))::text", [near], ct) ?? "null") as JsonArray;
            if (places.Count > 20_000) places.Clear();
            places[near] = point is { Count: 2 } ? ((decimal)point[0]!, (decimal)point[1]!) : null;
        }
        return LiveQuery.From(f, (near) => places.GetValueOrDefault(near));
    }

    /// <summary>
    /// Asks what's in memory when it's up to date, else <paramref name="other"/>; and if that can't answer because the
    /// database is away, what's in memory after all.
    /// </summary>
    private async Task<T> AskAsync<T>(string filters, Func<LiveQuery, T> live, Func<Task<T>> other, CancellationToken ct)
    {
        LiveQuery? q = null;
        if (JsonNode.Parse(filters) is JsonObject f)
            try
            {
                q = await LiveAsync(f, ct);
            }
            catch (DbBusyException)
            {
                // a place we haven't looked up yet, and nobody to ask
            }
        if (q is not null && await feed.ReadyAsync(ct: ct)) return live(q);
        try
        {
            return await other();
        }
        catch (DbBusyException) when (q is not null && index.Loaded)
        {
            if (!await feed.ReadyAsync(anyway: true, ct: ct)) throw;
            OldCopy.Note((long)index.Behind.TotalMilliseconds);
            return live(q);
        }
    }

    /// <summary>
    /// A page of results: the listings' cards, at most <paramref name="pageSize"/>, each with how far away it is on a search near a
    /// place (<c>distance</c>, whole kilometres), and whether there's another page.
    /// </summary>
    public async Task<(IReadOnlyList<byte[]> Cards, bool More)> PageAsync(string filters, int page, int pageSize, CancellationToken ct = default)
    {
        var (ids, km) = await AskAsync(filters, (q) => index.Search(q, pageSize + 1, (page - 1) * pageSize), () => IdsAsync(filters, pageSize + 1, (page - 1) * pageSize, ct), ct);
        var kept = await cards.GetAsync(ids.Length > pageSize ? ids[..pageSize] : ids);
        var shown = new List<byte[]>(kept.Length);
        for (var i = 0; i < kept.Length; i++)
            if (kept[i] is { } card) shown.Add(km[i] is { } away ? JsonParts.With(card, "distance", away.ToString(CultureInfo.InvariantCulture)) : card);
        return (shown, ids.Length > pageSize);
    }

    private async Task<(long[] Ids, int?[] Km)> IdsAsync(string filters, int limit, int offset, CancellationToken ct)
    {
        if (EngineUp)
        {
            try
            {
                var g = await PrepAsync(filters, ct);
                JsonObject answer;
                using (var deadline = Deadline())
                using (var both = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token))
                    answer = await engine.SearchAsync(EngineQuery.Search(g, limit, offset), both.Token);
                var (found, _) = EngineQuery.Hits(answer);
                // the database's own rules again, so nothing it wouldn't show is shown
                return found.Length == 0 ? ([], []) : await RowsAsync("select s.id, near_km($1, s.lat, s.lng) from search_lots_by_ids($1, $2) with ordinality s order by s.ordinality", [Db.Json(filters), found], ct);
            }
            catch (Exception e) when (EngineTrouble(e) && !ct.IsCancellationRequested)
            {
                Failed(e, "a page of results");
            }
        }
        return await RowsAsync("select id, km from search_ids($1, $2, $3) order by n", [Db.Json(filters), limit, offset], ct);
    }

    private Task<(long[] Ids, int?[] Km)> RowsAsync(string sql, object?[] args, CancellationToken ct) => db.ReadAsync(Caller.Anon, sql, args, static async (r) =>
    {
        List<long> ids = [];
        List<int?> km = [];
        while (await r.ReadAsync())
        {
            ids.Add(r.GetInt64(0));
            km.Add(r.IsDBNull(1) ? null : r.GetInt32(1));
        }
        return (ids.ToArray(), km.ToArray());
    }, ct);

    /// <summary>The cards of these listings, in order, any that aren't there any more left out.</summary>
    public async Task<IReadOnlyList<byte[]>> CardsAsync(IReadOnlyList<long> ids) => ids.Count == 0 ? [] : [.. (await cards.GetAsync(ids)).OfType<byte[]>()];

    /// <summary>The same, null for one that isn't there any more.</summary>
    public async Task<byte[]?[]> CardsOfAsync(IReadOnlyList<long> ids) => ids.Count == 0 ? [] : await cards.GetAsync(ids);

    /// <summary>The home page's listings: closing soonest, just listed, and the paid spots on it (their numbers).</summary>
    public async Task<(long[] Ending, long[] Fresh, long[] Promoted)> HomeAsync()
    {
        if (await feed.ReadyAsync()) return index.Home();
        try
        {
            return await db.ReadAsync(Caller.Anon, """
                select array(select id from live_lots where method <> 'classified' order by ends_at, id limit 8), array(select id from live_lots order by published_at desc nulls last, id desc limit 4),
                       array(select id from live_lots where home_feature order by ends_at, id limit 48)
                """, [], static async (r) => await r.ReadAsync() ? (r.GetFieldValue<long[]>(0), r.GetFieldValue<long[]>(1), r.GetFieldValue<long[]>(2)) : ([], [], []));
        }
        catch (DbBusyException) when (index.Loaded)
        {
            OldCopy.Note((long)index.Behind.TotalMilliseconds);
            return index.Home();
        }
    }

    /// <summary>
    /// Listings like this one (lot_similar()), the most alike first: worked out here for one that's for sale, else by the
    /// database (null: ask it).
    /// </summary>
    public async Task<long[]?> SimilarAsync(long id, int limit) => await feed.ReadyAsync() ? index.Similar(id, limit) : null;

    /// <summary>
    /// How many live listings match each search and went live after its time, counting no further than <paramref name="most"/>
    /// (search_count_since(), migration 153): the new ones on a member's saved searches. All of them in one go, the engine's
    /// multi-search or one statement to the database. Each search's filters (a JSON object) without its order or view.
    /// </summary>
    public async Task<int[]> CountSinceAsync(IReadOnlyList<(string Filters, string Since)> searches, int most, CancellationToken ct = default)
    {
        if (searches.Count == 0) return [];
        if (await feed.ReadyAsync(ct: ct))
        {
            // every one of them here, or none (one that isn't one of ours is rare enough to ask about them all)
            var counts = new int[searches.Count];
            var here = true;
            for (var i = 0; i < counts.Length && here; i++)
            {
                var f = JsonNode.Parse(searches[i].Filters) as JsonObject ?? [];
                f.Remove("view");
                f.Remove("sort");
                here = await LiveAsync(f, ct) is { } q && DateTimeOffset.TryParse(searches[i].Since, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var since)
                    && (counts[i] = index.CountSince(q, since, most)) >= 0;
            }
            if (here) return counts;
        }
        var asked = new JsonArray([.. searches.Select((s) => (JsonNode)new JsonObject { ["f"] = JsonNode.Parse(s.Filters), ["since"] = s.Since })]).ToJsonString();
        if (EngineUp)
        {
            try
            {
                return await EngineCountsAsync(asked, searches, most, ct);
            }
            catch (Exception e) when (EngineTrouble(e) && !ct.IsCancellationRequested)
            {
                Failed(e, "saved searches' new listings");
            }
        }
        var json = await db.ScalarAsync(Caller.Anon, """
            select coalesce(jsonb_agg(search_count_since(x->'f', (x->>'since')::timestamptz, $2) order by n), '[]')::text
              from jsonb_array_elements($1::jsonb) with ordinality as t(x, n)
            """, [Db.Json(asked), most], ct);
        return [.. (JsonNode.Parse(json ?? "[]") as JsonArray ?? []).Select((n) => (int?)n ?? 0)];
    }

    private async Task<int[]> EngineCountsAsync(string asked, IReadOnlyList<(string Filters, string Since)> searches, int most, CancellationToken ct)
    {
        var prepared = JsonNode.Parse(await db.ScalarAsync(Caller.Anon,
            "select coalesce(jsonb_agg(search_prep(x->'f') order by n), '[]')::text from jsonb_array_elements($1::jsonb) with ordinality as t(x, n)", [Db.Json(asked)], ct) ?? "[]") as JsonArray ?? [];
        using var deadline = Deadline();
        using var both = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
        var answers = await engine.SearchManyAsync([.. prepared.Select((g, i) => EngineQuery.CountSince(g as JsonObject ?? [], searches[i].Since, most))], both.Token);
        return [.. answers.Select((a) => EngineQuery.Counted(a, most))];
    }

    /// <summary>The counts beside the filters, in lot_facets()' shape (JSON).</summary>
    public Task<byte[]?> FacetsAsync(string filters, CancellationToken ct = default) => AskAsync<byte[]?>(filters, (q) => index.Facets(q), async () =>
    {
        if (EngineUp)
        {
            try
            {
                var g = await PrepAsync(filters, ct);
                using var deadline = Deadline();
                using var both = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
                return JsonSerializer.SerializeToUtf8Bytes(EngineQuery.FacetsAnswer(await engine.SearchAsync(EngineQuery.Facets(g), both.Token)));
            }
            catch (Exception e) when (EngineTrouble(e) && !ct.IsCancellationRequested)
            {
                Failed(e, "the counts");
            }
        }
        return await db.BytesAsync(Caller.Anon, "select lot_facets($1)::text", [Db.Json(filters)], ct);
    }, ct);
}
