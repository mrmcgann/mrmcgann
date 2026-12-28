using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Value my car (migration 161; register section 115), the way the reference site does it:
/// <c>GET /api/value?cat=&amp;make=&amp;model=&amp;year=&amp;km=</c>, for anyone: what ones like it have sold for here in the last 12 months
/// (car_value(): the lower, middle and higher prices, from 5 or more), what they're for sale for now, and the searches to look
/// at them. The same for everyone, so it's kept an hour here and at the edge, its kilometres to the nearest thousand.
/// <c>POST /api/value/plate { plate, state, km }</c>, for a member who's authenticated, once a valuer's connected and our team has said
/// what each costs and the most to spend in a month (<see cref="PlateValues"/>). In the body, so a plate is never in an address or a
/// log, and never cached.
/// </summary>
public static class ValueEndpoints
{
    public static void MapValueEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/value", Value).RequireRateLimiting("poll");
        app.MapPost("/api/value/plate", Plate).RequireRateLimiting("member");
    }

    /// <summary>Kilometres to the nearest thousand (at least one), so the same answer serves everyone near them.</summary>
    internal static string RoundKm(string? typed)
    {
        var digits = new string([.. (typed ?? "").Where(char.IsAsciiDigit)]);
        return digits.Length is 0 or > 6 ? "" : Math.Max(1000, (int)Math.Round(int.Parse(digits, CultureInfo.InvariantCulture) / 1000d, MidpointRounding.AwayFromZero) * 1000).ToString(CultureInfo.InvariantCulture);
    }

    internal static async Task<IResult> Value(HttpContext ctx, Db db, PublicCache cache)
    {
        string Asked(string key, int most)
        {
            var v = Js.Trim(ctx.Request.Query[key].FirstOrDefault() ?? "");
            return v.Length > most ? v[..most] : v;
        }
        var (cat, make, model, year) = (Asked("cat", 40), Asked("make", 40), Asked("model", 60), Asked("year", 4));
        if (cat.Length == 0) cat = "cars";
        var km = RoundKm(ctx.Request.Query["km"].FirstOrDefault());
        var json = await cache.GetAsync(JsonSerializer.Serialize(new[] { "value", cat, Js.Lower(make), Js.Lower(model), year, km }), TimeSpan.FromHours(1), async () =>
        {
            var p = new JsonObject { ["cat"] = cat, ["make"] = make, ["model"] = model, ["year"] = year, ["km"] = km };
            if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select car_value($1::jsonb)::text", [Db.Json(p.ToJsonString())]) ?? "null") is not JsonObject v) return null;
            if (v["why"] is null && int.TryParse(year, NumberStyles.None, CultureInfo.InvariantCulture, out var made))
            {
                // the searches for ones like it: the years its price came from
                var years = (string?)v["how"] == "near" ? PriceGuideWords.Limits.YearsNear : PriceGuideWords.Limits.YearsWide;
                var search = SearchFilters.Clean([new("cat", cat), new("make", make), new("model", model), new("ymin", (made - years).ToString(CultureInfo.InvariantCulture)), new("ymax", (made + years).ToString(CultureInfo.InvariantCulture))]);
                v["search"] = SearchFilters.Href(search);
                search["view"] = "closed";
                v["closed"] = SearchFilters.Href(search);
            }
            return v.ToJsonString();
        });
        if (json is null)
        {
            Edge.Private(ctx);
            return Members.Fail(CarValue.Said("off"), 404);
        }
        Edge.Public(ctx, 3600, 86400);
        return Edge.Json(json);
    }

    internal static async Task<IResult> Plate(HttpContext ctx, Limits limits, PlateValues values, ILoggerFactory logs)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"value-plate:{who.UserId}", 20, 3600)) return Members.Fail(CarValue.Said("many"), 429);
        string? Typed(string k) => b[k] is { } v ? AskWords.CutText(Js.String(v), 40) : null;
        try
        {
            var v = await values.AskAsync(who.UserId!.Value, new JsonObject { ["plate"] = Typed("plate"), ["state"] = Typed("state"), ["km"] = Typed("km") }, ctx.RequestAborted);
            return (string?)v["status"] switch
            {
                "ready" => Edge.Json(new JsonObject { ["ok"] = true, ["value"] = v }.ToJsonString()),
                "unknown" => Members.Fail(CarValue.Said("unknown"), 422),
                _ => Members.Fail(CarValue.Said("failed"), 503),
            };
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, logs.CreateLogger("Tyrebiter.Value")), e.MessageText.Contains("not_authenticated", StringComparison.Ordinal) ? 403 : 400);
        }
    }
}
