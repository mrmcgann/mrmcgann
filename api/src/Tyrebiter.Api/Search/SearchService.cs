using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Search;

/// <summary>
/// Search, the way the reference site runs it: with a search engine set up (Search:Url), the engine finds which listings match and
/// in what order, and counts them (EngineQuery), and the listings themselves are read back from the database through
/// search_lots_by_ids(), which applies the database's own rules again, so nothing the database wouldn't show is shown
/// and every price is the one in the database now. Without an engine, or when it's slow or down, the database answers
/// as it always has (search_lots(), lot_facets()), and the failure is reported to Site health.
/// </summary>
public sealed class SearchService(Db db, ISearchEngine engine, IOptions<SearchEngineOptions> options, ILogger<SearchService> log)
{
    public bool EngineOn => engine.Enabled;

    /// <summary>search_prep(): the filters with the words to look for (<c>_w</c>) or a listing number (<c>_lot</c>).</summary>
    private async Task<JsonObject> PrepAsync(string filters, CancellationToken ct) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Anon, "select search_prep($1)::text", [Db.Json(filters)], ct) ?? "{}") as JsonObject ?? [];

    /// <summary>A result's card (PublicEndpoints.SearchCard) and, on a search near a place, how far it is in whole kilometres
    /// (migration 123: near_km(); eBay's and carsguide's distance on each card). The filters are $2.</summary>
    private static string Card() => $"({PublicEndpoints.SearchCard("s")} || jsonb_strip_nulls(jsonb_build_object('distance', near_km($2, s.lat, s.lng))))";

    private CancellationTokenSource Deadline() => new(TimeSpan.FromMilliseconds(Math.Clamp(options.Value.SearchTimeoutMs, 200, 30_000)));

    private void Failed(Exception e, string what)
    {
        log.LogWarning(e, "Search engine: {What} answered by the database instead", what);
        ErrorReports.Later(new ErrorReport("server", "Search engine", $"{what}: {e.Message}", e.StackTrace, "/api/lots/search", "search engine"));
    }

    private static bool EngineTrouble(Exception e) =>
        e is SearchEngineException or HttpRequestException or TaskCanceledException or OperationCanceledException or JsonException or InvalidOperationException or FormatException;

    /// <summary>
    /// A page of results: <c>{"lots": [...], "more": true|false}</c>, the listings as search cards (PublicEndpoints.SearchCard),
    /// at most <paramref name="pageSize"/> of them, and whether there's another page.
    /// </summary>
    public async Task<string> PageAsync(string photoBase, string filters, int page, int pageSize, CancellationToken ct = default)
    {
        if (engine.Enabled)
        {
            try
            {
                return await EnginePageAsync(photoBase, filters, page, pageSize, ct);
            }
            catch (Exception e) when (EngineTrouble(e) && !ct.IsCancellationRequested)
            {
                Failed(e, "a page of results");
            }
        }
        var json = await db.ScalarAsync(Caller.Anon,
            $"select coalesce(jsonb_agg({Card()} order by s.ordinality), '[]')::text from search_lots($2, $3, $4) with ordinality s",
            [photoBase, Db.Json(filters), pageSize + 1, (page - 1) * pageSize], ct);
        var lots = JsonNode.Parse(json ?? "[]") as JsonArray ?? [];
        return Page(lots, lots.Count > pageSize, pageSize);
    }

    private static string Page(JsonArray lots, bool more, int pageSize) =>
        new JsonObject { ["lots"] = new JsonArray([.. lots.Take(pageSize).Select((n) => n?.DeepClone())]), ["more"] = more }.ToJsonString();

    private async Task<string> EnginePageAsync(string photoBase, string filters, int page, int pageSize, CancellationToken ct)
    {
        var g = await PrepAsync(filters, ct);
        JsonObject answer;
        using (var deadline = Deadline())
        using (var both = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token))
            answer = await engine.SearchAsync(EngineQuery.Search(g, pageSize + 1, (page - 1) * pageSize), both.Token);
        var (ids, _) = EngineQuery.Hits(answer);
        if (ids.Length == 0) return Page([], false, pageSize);
        var json = await db.ScalarAsync(Caller.Anon,
            $"select coalesce(jsonb_agg({Card()} order by s.ordinality), '[]')::text from search_lots_by_ids($2, $3) with ordinality s",
            [photoBase, Db.Json(filters), ids], ct);
        return Page(JsonNode.Parse(json ?? "[]") as JsonArray ?? [], ids.Length > pageSize, pageSize);
    }

    /// <summary>
    /// How many live listings match each search and went live after its time, counting no further than <paramref name="most"/>
    /// (search_count_since(), migration 153): the new ones on a member's saved searches. All of them in one go, the engine's
    /// multi-search or one statement to the database. Each search's filters (a JSON object) without its order or view.
    /// </summary>
    public async Task<int[]> CountSinceAsync(IReadOnlyList<(string Filters, string Since)> searches, int most, CancellationToken ct = default)
    {
        if (searches.Count == 0) return [];
        var asked = new JsonArray([.. searches.Select((s) => (JsonNode)new JsonObject { ["f"] = JsonNode.Parse(s.Filters), ["since"] = s.Since })]).ToJsonString();
        if (engine.Enabled)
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

    /// <summary>The counts beside the filters, in lot_facets()' shape: from the engine when there is one, else the database.</summary>
    public async Task<string?> FacetsAsync(string filters, CancellationToken ct = default)
    {
        if (engine.Enabled)
        {
            try
            {
                var g = await PrepAsync(filters, ct);
                using var deadline = Deadline();
                using var both = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token);
                return EngineQuery.FacetsAnswer(await engine.SearchAsync(EngineQuery.Facets(g), both.Token)).ToJsonString();
            }
            catch (Exception e) when (EngineTrouble(e) && !ct.IsCancellationRequested)
            {
                Failed(e, "the counts");
            }
        }
        return await db.ScalarAsync(Caller.Anon, "select lot_facets($1)::text", [Db.Json(filters)], ct);
    }
}
