using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A signed-in member's own reads and writes. Each runs as the member, so the database's row rules keep them to their
/// own rows and its functions check everything else; nothing here is cached or kept by Fastly.
/// </summary>
public static class MemberEndpoints
{
    private static readonly int[] RemindHours = [1, 12, 24];
    private static readonly int[] AllSteps = [1, 2, 3, 4, 5];

    public static void MapMemberEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/me", Me);
        app.MapPost("/api/watch", Watch).RequireRateLimiting("member");
        app.MapGet("/api/favourites", Favourites);
        app.MapPost("/api/favourites", Favourite).RequireRateLimiting("member");
    }

    /// <summary>The member, their profile (me()), the joining steps still to do, and (with ?watched=1) what they watch.</summary>
    internal static async Task<IResult> Me(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Results.Json(new { user = (object?)null, profile = (object?)null, missing = AllSteps, watched = Array.Empty<long>() });
        var profileJson = await db.ScalarAsync(who, "select me()::text");
        var profile = profileJson is null ? null : JsonNode.Parse(profileJson)!.AsObject();
        var watched = ctx.Request.Query["watched"] == "1"
            ? await db.ScalarAsync(who, "select coalesce(jsonb_agg(lot_id order by created_at desc), '[]')::text from (select lot_id, created_at from watchlist where user_id = auth.uid() order by created_at desc limit 1000) w")
            : "[]";
        var body = new JsonObject
        {
            ["user"] = new JsonObject { ["id"] = who.UserId.ToString(), ["email"] = who.Email },
            ["profile"] = profile?.DeepClone(),
            ["missing"] = new JsonArray(MissingSteps(profile).Select((n) => (JsonNode)n).ToArray()),
            ["watched"] = JsonNode.Parse(watched ?? "[]"),
            ["config"] = new JsonObject { ["testMode"] = site.Value.TestMode, ["payMode"] = profile?["pay_mode"]?.DeepClone() },
        };
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>The joining steps not done yet (missingSteps() in src/lib/auth.ts): details, mobile, then the top-up.</summary>
    internal static int[] MissingSteps(JsonObject? p)
    {
        if (p is null) return AllSteps;
        var m = new List<int>();
        if (p["details_done"]?.GetValue<bool>() != true) m.Add(2);
        if (p["mobile_verified"]?.GetValue<bool>() != true) m.Add(3);
        if ((string?)p["pay_mode"] == "direct")
        {
            if (p["authenticated"]?.GetValue<bool>() != true) m.Add(4);
            return [.. m];
        }
        if ((string?)p["id_status"] != "verified") m.Add(5);
        if (p["payment_ok"]?.GetValue<bool>() != true) m.Add(4);
        return [.. m];
    }

    public sealed record WatchBody(long LotId, bool? On, bool? Remind, JsonElement? RemindHours, bool? Always);

    /// <summary>
    /// Watch or stop watching a listing, and its reminder: 1, 12 or 24 hours before it closes, or none (null). "Always"
    /// keeps the choice for the next listing they watch. A watch that doesn't say takes the member's own choice.
    /// </summary>
    internal static async Task<IResult> Watch(HttpContext ctx, Db db, WatchBody body)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Sign in to use your watchlist.");
        if (body.LotId <= 0) return Members.Fail("Which listing?");
        // remindHours: absent (no change), null (no reminder) or 1, 12 or 24
        var hoursGiven = body.RemindHours is { } rh;
        int? hours = null;
        if (hoursGiven && body.RemindHours!.Value.ValueKind != JsonValueKind.Null)
        {
            if (body.RemindHours.Value.ValueKind != JsonValueKind.Number || !body.RemindHours.Value.TryGetInt32(out var h) || !RemindHours.Contains(h))
                return Members.Fail("Choose 1, 12 or 24 hours, or no reminder.");
            hours = h;
        }
        try
        {
            if (body.On == false)
            {
                await db.ScalarAsync(who, "delete from watchlist where user_id = auth.uid() and lot_id = $1", [body.LotId]);
                return Results.Json(new { ok = true });
            }
            if (body.On == true)
            {
                // a new choice resets the early reminder, so a 12-hour one still comes after a 24-hour one was sent
                await db.ScalarAsync(who, hoursGiven
                    ? """
                      insert into watchlist (user_id, lot_id, remind, remind_hours) values (auth.uid(), $1, $2, coalesce($3, (select remind_default from profiles where id = auth.uid()), 1))
                      on conflict (user_id, lot_id) do update set remind = excluded.remind, remind_hours = excluded.remind_hours, reminded_early_at = null
                      """
                    : "insert into watchlist (user_id, lot_id) values (auth.uid(), $1) on conflict (user_id, lot_id) do nothing",
                    hoursGiven ? [body.LotId, hours is not null, (object?)hours] : [body.LotId]);
            }
            else if (hoursGiven)
            {
                await db.ScalarAsync(who, hours is null
                    ? "update watchlist set remind = false where user_id = auth.uid() and lot_id = $1"
                    : "update watchlist set remind = true, remind_hours = $2, reminded_early_at = null where user_id = auth.uid() and lot_id = $1",
                    hours is null ? [body.LotId] : [body.LotId, (object?)hours]);
            }
            else if (body.Remind is { } remind)
            {
                await db.ScalarAsync(who, "update watchlist set remind = $2 where user_id = auth.uid() and lot_id = $1", [body.LotId, remind]);
            }
            else return Members.Fail("Nothing to change.");
            if (body.Always == true && hoursGiven)
                await db.ScalarAsync(who, "update profiles set remind_default = $1 where id = auth.uid()", [(object?)hours]);
            return Results.Json(new { ok = true });
        }
        catch (PostgresException)
        {
            return Members.Fail("Couldn't change your watchlist. Try again.");
        }
    }

    private static readonly Dictionary<string, string> FavouriteWords = new()
    {
        ["own_account"] = "That's you: you can't save yourself.",
        ["no_such_member"] = "We couldn't find that member.",
        ["too_many_favourites"] = "That's 500 favourite sellers: remove some first.",
        ["not_signed_in"] = "Sign in first.",
    };

    /// <summary>The member's favourite sellers, or (with ?name=) whether they've saved that seller and whether it's them.</summary>
    internal static async Task<IResult> Favourites(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var name = ctx.Request.Query["name"].ToString();
        if (ctx.Request.Query.ContainsKey("name"))
            return Edge.Json($"{{\"state\":{await db.ScalarAsync(who, "select favourite_seller_state($1)::text", [name]) ?? "null"}}}");
        return Edge.Json($"{{\"sellers\":{await db.ScalarAsync(who, "select my_favourite_sellers()::text") ?? "[]"}}}");
    }

    public sealed record FavouriteBody(string? Name, bool? On);

    /// <summary>Save or forget a seller, by member name.</summary>
    internal static async Task<IResult> Favourite(HttpContext ctx, Db db, FavouriteBody body)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Sign in to save sellers.");
        var name = body.Name?.Trim();
        if (string.IsNullOrEmpty(name) || body.On is null) return Members.Fail("Which seller?");
        try
        {
            var json = await db.ScalarAsync(who, "select favourite_seller($1, $2)::text", [name.Length > 40 ? name[..40] : name, body.On.Value]);
            var result = JsonNode.Parse(json ?? "{}")!.AsObject();
            result["ok"] = true;
            return Edge.Json(result.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Words(e, FavouriteWords));
        }
    }
}
