using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Saved searches that say how many listings are new (migration 153; register section 102), as the reference site's app counts the
/// new ones on each since a member's last visit. As the member asking (saving and deleting one are MemberEndpoints'):
///  - GET /api/saved-searches: theirs, the newest saved first, each with its name, its filters and <c>new_count</c>: how many
///    live listings match that went live since they last opened it (one past the most a page shows says there are more;
///    null when they couldn't be counted just now). The watchlist's (GET /api/watchlist) carry the same.
///  - POST /api/saved-searches/{id}/seen: they opened one: when they looked before (<c>since</c>: what's listed after it is
///    marked in its results) and how many that is. Opened again within half an hour, it's the same visit.
/// Counted by the search's own rules (SearchService.CountSinceAsync), so a count is what its results show; kept a minute
/// for the member, and worked out again as soon as they open, save or delete one.
/// </summary>
public static class SavedSearchEndpoints
{
    private static readonly TimeSpan Kept = TimeSpan.FromSeconds(60);

    public static void MapSavedSearchEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/saved-searches", Mine).RequireRateLimiting("member");
        app.MapPost("/api/saved-searches/{id:guid}/seen", Seen).RequireRateLimiting("member");
    }

    /// <summary>What a list of them reads: one search's row, its new listings from the counts (a JSON object by id, <paramref name="counts"/>).</summary>
    internal static string Row(string alias, string counts) =>
        $"jsonb_build_object('id', {alias}.id, 'label', {alias}.label, 'query', {alias}.query, 'created_at', {alias}.created_at, 'new_count', ({counts}::jsonb ->> {alias}.id::text)::int)";

    /// <summary>
    /// How many are new on each of the member's saved searches, as a JSON object by id: {} when they have none, or when they
    /// couldn't be counted just now (the list still shows, without numbers; Site health hears).
    /// </summary>
    internal static async Task<string> CountsAsync(HttpContext ctx, Db db, SearchService search, PublicCache cache, Caller who)
    {
        try
        {
            var asked = await db.ScalarAsync(who, """
                select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'since', s.seen_at,
                    'f', case when jsonb_typeof(s.query) = 'object' then s.query - 'view' - 'sort' else '{}'::jsonb end) order by s.created_at desc), '[]')::text
                  from saved_searches s where s.user_id = auth.uid()
                """, [], ctx.RequestAborted);
            if (JsonNode.Parse(asked ?? "[]") is not JsonArray { Count: > 0 } mine) return "{}";
            // by which searches they are and when each was last opened: opening, saving or deleting one asks again
            var key = $"saved-searches:{who.UserId}:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(asked!)))}";
            return await cache.GetAsync(key, Kept, async () =>
            {
                var counts = await search.CountSinceAsync([.. mine.Select((s) => (s!["f"]!.ToJsonString(), (string)s["since"]!))], SavedSearches.Most + 1);
                return new JsonObject(mine.Select((s, i) => KeyValuePair.Create((string)s!["id"]!, (JsonNode?)counts[i]))).ToJsonString();
            }) ?? "{}";
        }
        catch (Exception e) when (CantCount(e))
        {
            Uncounted(ctx, e);
            return "{}";
        }
    }

    private static bool CantCount(Exception e) => e is NpgsqlException or TimeoutException or JsonException or InvalidOperationException;

    private static void Uncounted(HttpContext ctx, Exception e)
    {
        ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.SavedSearches").Log(DbTrouble.Level(e), e, "A saved search's new listings couldn't be counted");
        ErrorReports.Later(new ErrorReport("server", "Saved searches' new listings", e.Message, e.StackTrace, "/api/saved-searches"));
    }

    /// <summary>GET: theirs, the newest saved first, each with how many are new.</summary>
    internal static async Task<IResult> Mine(HttpContext ctx, Db db, SearchService search, PublicCache cache)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SavedSearches.Word("login"));
        var counts = await CountsAsync(ctx, db, search, cache, who);
        var json = await db.ScalarAsync(who, $"""
            select jsonb_build_object('items', coalesce((select jsonb_agg({Row("s", "$1")} order by s.created_at desc) from saved_searches s where s.user_id = auth.uid()), '[]'::jsonb))::text
            """, [Db.Json(counts)], ctx.RequestAborted);
        return Edge.Json(json ?? """{"items":[]}""");
    }

    /// <summary>POST: the member opened one of theirs: when they looked before, and how many are new since.</summary>
    internal static async Task<IResult> Seen(Guid id, HttpContext ctx, Db db, SearchService search)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SavedSearches.Word("login"));
        var said = await db.ScalarAsync(who, "select saved_search_seen($1)::text", [id], ctx.RequestAborted);
        if (JsonNode.Parse(said ?? "null") is not JsonObject seen) return Members.Fail(SavedSearches.Word("gone"), 404);
        var since = (string)seen["since"]!;
        int? found = null;
        try
        {
            var f = seen["query"] is JsonObject q ? q : [];
            f.Remove("view");
            f.Remove("sort");
            found = (await search.CountSinceAsync([(f.ToJsonString(), since)], SavedSearches.Most + 1, ctx.RequestAborted))[0];
        }
        catch (Exception e) when (CantCount(e))
        {
            Uncounted(ctx, e);
        }
        return Results.Json(new { ok = true, id, label = (string?)seen["label"], since, new_count = found });
    }
}
