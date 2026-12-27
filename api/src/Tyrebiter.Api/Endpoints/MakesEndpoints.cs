using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Authorised makes (migration 111; the reference site's "Dealers by Make"): a business asks us to show a make it's an
/// authorised dealer for, and what for; our team checks the maker's own dealer list before it shows on the store's page
/// and in the dealer directory. The database decides everything, as the member asking (the business's owner and its
/// managers); the make is written as our makes list has it (DealerMakes.For) before it's sent.
///  - GET /api/dealer/makes: store_makes(): the store, how many it can show, and its makes (shown, waiting, and those
///    declined or taken off in the last 90 days, with our team's why).
///  - POST /api/dealer/makes { op }: "ask" { category, make, link }, "cancel" { id } (one waiting) and "remove" { id } (one
///    shown).
/// Taking one off changes the store's page and the directory, so this server's copy of each forgets what it had. A role
/// that doesn't include it is 403, in words.
/// </summary>
public static class MakesEndpoints
{
    private const string SignIn = "Log in to see your authorised makes.";

    public static void MapMakesEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/makes", Read).RequireRateLimiting("member");
        app.MapPost("/api/dealer/makes", Change).RequireRateLimiting("member");
    }

    /// <summary>GET: store_makes().</summary>
    internal static async Task<IResult> Read(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select store_makes()::text", [], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>A whole, positive number as sent (a make's id), else null.</summary>
    private static long? Id(Body b)
    {
        var n = b.Number("id");
        return double.IsFinite(n) && n == Math.Floor(n) && n is >= 1 and <= long.MaxValue ? (long)n : null;
    }

    /// <summary>The store's address in an answer of store_makes().</summary>
    private static string? Slug(string? json) =>
        JsonNode.Parse(json ?? "null")?["store"]?["slug"] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;

    /// <summary>POST { op }: asking us to check a make, taking an ask back, or taking a make off.</summary>
    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var op = b.Text("op") ?? "";
        try
        {
            string? answer;
            switch (op)
            {
                case "ask":
                {
                    if (!await limits.AllowAsync($"makes-ask:{who.UserId}", 30, 3600)) return Members.Fail("Too many asks in an hour. Try again soon.", 429);
                    // what it's for, then the make as our list writes it: the database's own words when either isn't
                    var category = Js.Lower(Js.Trim(b.TextOrEmpty("category")));
                    if (!DealerMakes.IsCategory(category)) return Members.Fail(DealerMakes.Word("category"));
                    if (DealerMakes.For(category, Js.Slice(b.TextOrEmpty("make"), 60)) is not { } make) return Members.Fail(DealerMakes.Word("make"));
                    var link = Js.Trim(Js.Slice(b.TextOrEmpty("link"), 400));
                    var ask = new JsonObject { ["category"] = category, ["make"] = make, ["link"] = link.Length > 0 ? link : null };
                    answer = await db.ScalarAsync(who, "select store_makes_ask($1::jsonb)::text", [ask.ToJsonString()], ctx.RequestAborted);
                    break;
                }
                case "cancel":
                    if (Id(b) is not { } waiting) return Members.Fail("Choose the make.");
                    answer = await db.ScalarAsync(who, "select store_makes_cancel($1)::text", [waiting], ctx.RequestAborted);
                    break;
                case "remove":
                    if (Id(b) is not { } shown) return Members.Fail("Choose the make.");
                    answer = await db.ScalarAsync(who, "select store_makes_remove($1)::text", [shown], ctx.RequestAborted);
                    // the store's page and the directory stop showing it
                    if (Slug(answer) is { } slug) cache.Forget($"store:{slug}");
                    cache.Forget("dealers-index");
                    break;
                default:
                    return Members.Fail("Unknown request.");
            }
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }
}
