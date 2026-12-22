using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Other locations (migration 109; "Explore our ranges at other locations" on a Trade Me Motors dealer's Micro-Site): a
/// business with more than one location, each a store of its own, links them as a group by agreement, and each store's
/// page lists the group's others that are on show. The database decides everything, as the member asking (the business's
/// owner and its managers):
///  - GET /api/dealer/locations: store_locations(): its group, the asks it sent that are open, the asks waiting for it,
///    and why our team took it out of a group, for 90 days.
///  - POST /api/dealer/locations { op }: "ask" { store } (the other store's page address, or its name in it), "cancel"
///    { id } (an ask it sent), "answer" { id, accept } (an ask waiting for it) and "leave" (its group).
/// Linking or leaving changes the store page of every store in the group, so this server's copy of each forgets what it
/// had. A role that doesn't include it is 403, in words.
/// </summary>
public static class LocationsEndpoints
{
    private const string SignIn = "Log in to see your other locations.";

    public static void MapLocationsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/locations", Read).RequireRateLimiting("member");
        app.MapPost("/api/dealer/locations", Change).RequireRateLimiting("member");
    }

    /// <summary>GET: store_locations().</summary>
    internal static async Task<IResult> Read(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select store_locations()::text", [], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>A whole, positive number as sent (an ask's id), else null.</summary>
    private static long? Id(Body b)
    {
        var n = b.Number("id");
        return double.IsFinite(n) && n == Math.Floor(n) && n is >= 1 and <= long.MaxValue ? (long)n : null;
    }

    /// <summary>The addresses of the store pages an answer of store_locations() names: the store's own and its group's.</summary>
    internal static void Pages(string? json, ISet<string> into)
    {
        if (JsonNode.Parse(json ?? "null") is not JsonObject o) return;
        static void Add(JsonNode? n, ISet<string> to)
        {
            if (n is JsonValue v && v.GetValueKind() == JsonValueKind.String) to.Add(v.GetValue<string>());
        }
        Add(o["store"]?["slug"], into);
        if (o["group"] is JsonArray group) foreach (var s in group) Add(s?["slug"], into);
    }

    /// <summary>POST { op }: asking another store, taking an ask back, answering one, or leaving the group.</summary>
    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits, Outbox outbox, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var op = b.Text("op") ?? "";
        var pages = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            string? answer;
            switch (op)
            {
                case "ask":
                    if (!await limits.AllowAsync($"locations-ask:{who.UserId}", 30, 3600)) return Members.Fail("Too many asks in an hour. Try again soon.", 429);
                    answer = await db.ScalarAsync(who, "select store_locations_ask($1)::text", [Js.Slice(b.TextOrEmpty("store"), 300)], ctx.RequestAborted);
                    break;
                case "cancel":
                    if (Id(b) is not { } ask) return Members.Fail("Choose the ask.");
                    answer = await db.ScalarAsync(who, "select store_locations_cancel($1)::text", [ask], ctx.RequestAborted);
                    break;
                case "answer":
                    if (Id(b) is not { } id) return Members.Fail("Choose the ask.");
                    if (b["accept"] is not JsonValue a || a.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False)) return Members.Fail("Accept or decline it.");
                    var accept = a.GetValueKind() == JsonValueKind.True;
                    answer = await db.ScalarAsync(who, "select store_locations_answer($1, $2)::text", [id, accept], ctx.RequestAborted);
                    // accepted: every page in the group lists another store now
                    if (accept) Pages(answer, pages);
                    break;
                case "leave":
                    // the group as it was: each page in it stops listing this store, and this store's stops listing them
                    Pages(await db.ScalarAsync(who, "select store_locations()::text", [], ctx.RequestAborted), pages);
                    answer = await db.ScalarAsync(who, "select store_locations_leave()::text", [], ctx.RequestAborted);
                    break;
                default:
                    return Members.Fail("Unknown request.");
            }
            foreach (var slug in pages) cache.Forget($"store:{slug}");
            if (op != "cancel") outbox.Kick(ctx);
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }
}
