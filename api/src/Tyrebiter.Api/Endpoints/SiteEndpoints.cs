using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The contact form, reporting a listing, what similar ones sold for (src/app/api/contact, reports, estimate), what our
/// ad spots show (/api/ads), and the legal documents as the website shows them (the new website and the apps read them here: the apps never hold legal
/// wording).
/// </summary>
public static class SiteEndpoints
{
    private static readonly Regex EmailShape = JsRegex.Create(@"^\S+@\S+\.\S+$");

    public static void MapSiteEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/contact", Contact).RequireRateLimiting("member");
        app.MapPost("/api/reports", Report).RequireRateLimiting("member");
        app.MapGet("/api/estimate", Estimate);
        app.MapGet("/api/legal/{doc}", LegalDoc);
        app.MapGet("/api/ads", Ads);
        app.MapGet("/api/status", Status);
    }

    /// <summary>
    /// GET /api/status: the status page (status_page(), migration 101: how each part of Tyrebiter is now, what's happening,
    /// the maintenance planned for the next 14 days and the last 30 days; never who on our team wrote it), with where it's
    /// also kept apart from the site once that's set up (elsewhere: https://status.&lt;domain&gt;). The same for everyone:
    /// 30 seconds at the edge, which keeps a day-old copy to answer with if we can't (stale-if-error).
    /// </summary>
    internal static async Task<IResult> Status(HttpContext ctx, Db db, StatusSite statusSite)
    {
        var json = await db.ScalarAsync(Caller.Anon, "select status_page()::text", ct: ctx.RequestAborted);
        Edge.Public(ctx, 30, 60);
        if (statusSite.Ready && statusSite.Url is { } url && JsonNode.Parse(json ?? "null") is JsonObject page)
        {
            page["elsewhere"] = url;
            return Edge.Json(page.ToJsonString());
        }
        return Edge.Json(json ?? "null");
    }

    /// <summary>
    /// GET /api/ads: our ad spots' settings (the public settings key 'ads', as stored: adSettings() in src/lib/ads.ts cleans
    /// it) and the banners running now (ad_served(), migration 118: never the link, the advertiser or the price; a
    /// campaign's banners with how it was bought, and one bought by the thousand views with its weight and aim, while it
    /// has views to show today), for the website's spots to pick from (adFor()), and (migration 121) the apps': each
    /// banner's pictures by their addresses too (urls), as the website makes them from their paths (Site.adImage). The
    /// same for everyone: kept here for a minute (forgotten when staff change a banner or a campaign) and at the edge, so a
    /// campaign's pace is a minute old.
    /// </summary>
    internal static async Task<IResult> Ads(HttpContext ctx, Db db, Settings settings, PublicCache cache, IOptions<SiteOptions> site)
    {
        var json = await cache.GetAsync("ads", TimeSpan.FromSeconds(60), async () =>
        {
            var banners = JsonNode.Parse(await db.ScalarAsync(Caller.Anon, "select ad_served()::text") ?? "[]") as JsonArray ?? [];
            foreach (var b in banners.OfType<JsonObject>())
            {
                // a large banner's video (migration 146): its address beside its pictures', in the same folder
                if (b["video"] is JsonObject video && video["path"] is JsonValue vp && vp.GetValueKind() == JsonValueKind.String)
                    video["url"] = AdImage(site.Value.PhotoBase, vp.GetValue<string>());
                if (b["images"] is not JsonObject images) continue;
                var urls = new JsonObject();
                foreach (var (size, path) in images)
                    if (path is JsonValue v && v.GetValueKind() == JsonValueKind.String) urls[size] = AdImage(site.Value.PhotoBase, v.GetValue<string>());
                b["urls"] = urls;
            }
            return new JsonObject { ["settings"] = (await settings.AllAsync())["ads"]?.DeepClone(), ["banners"] = banners }.ToJsonString();
        });
        Edge.Public(ctx, 60, 300);
        return Edge.Json(json!);
    }

    /// <summary>A banner's picture: a full address or a site path as it is, otherwise in the public ad-banners folder (Site.adImage on the website).</summary>
    internal static string AdImage(string photoBase, string path) =>
        path.StartsWith("https://", StringComparison.Ordinal) || path.StartsWith("http://", StringComparison.Ordinal) || path.StartsWith('/')
            ? path : $"{photoBase.TrimEnd('/')}/{AdminEndpoints.AdImageFolder}/{path}";

    /// <summary>
    /// GET /api/legal/{doc} (terms, seller-terms, website-terms, api-terms, privacy, help): the document filled with the live
    /// settings and the business's details, the way the website fills it (Legal.Doc; legalDoc() in
    /// src/content/marketplace.ts), with our own sign-in's words while it signs members in, and background checks' and
    /// cars' fuel figures' while they're on, and history reports', inspections' and mechanics', and
    /// Reviews &amp; advice's and the showroom's, while there are any. The same for everyone: kept here and at the edge for five minutes.
    /// </summary>
    internal static async Task<IResult> LegalDoc(string doc, HttpContext ctx, Settings settings, PublicCache cache, IOptions<SiteOptions> site, ISignIn signIn, IMobileCheck mobile, VehicleState vehicle, IFuelGuide fuel, ReadingState reading)
    {
        if (!Legal.Names.Contains(doc))
        {
            ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=300";
            return Results.Json(new { error = "Not found" }, statusCode: 404);
        }
        var s = site.Value;
        // (read outside the kept copy: a load never waits on another kept value's)
        var on = await vehicle.NowAsync();
        var read = await reading.NowAsync();
        var json = await cache.GetAsync($"legal:{doc}", TimeSpan.FromSeconds(60), async () =>
            Legal.Doc(doc, AppConfig.Overlay(await settings.AllAsync()),
                new Legal.Site(s.LegalName, s.Abn, s.Phone, s.SupportEmail, s.SiteUrl, signIn is OwnSignIn ? "own" : "supabase", mobile.WhatsApp,
                    on.Checks, fuel.Ready, on.Reports, on.Inspections, on.Mechanics, on.ValueShown, on.ValuePlates, on.Couriers,
                    read.Reading, (string?)read.Showroom?["show"] == "ours"))!.ToJsonString());
        Edge.Public(ctx, 300, 3600);
        return Edge.Json(json);
    }

    private static string Cut(string s, int n) => s.Length > n ? s[..n] : s;

    /// <summary>String(x || ""): nothing, or anything falsy, is "".</summary>
    private static string Or(JsonNode? v) => Js.Truthy(v) ? Js.String(v) : "";

    /// <summary>POST { name, email, topic, message }: kept for the team and emailed to them (replies go to the sender).</summary>
    internal static async Task<IResult> Contact(HttpContext ctx, Db db, Limits limits, IEmail email, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var name = Cut(Js.Trim(Or(b["name"])), 120);
        var from = Cut(Js.Trim(Or(b["email"])), 200);
        var topic = Cut(Js.Truthy(b["topic"]) ? Js.String(b["topic"]) : "General", 60);
        var message = Cut(Js.Trim(Or(b["message"])), 4000);
        if (name.Length == 0 || !EmailShape.IsMatch(from) || message.Length < 10) return Members.Fail("Please add your name, a valid email and a message.");
        if (!await limits.AllowAsync($"contact:{Limits.ClientIp(ctx)}", 5, 3600)) return Members.Fail("Too many messages. Please call us instead.", 429);
        try
        {
            await db.ScalarAsync(Caller.Service, "insert into contact_messages (user_id, name, email, topic, message) values ($1, $2, $3, $4, $5)",
                [ctx.Member()?.UserId, name, from, topic, message]);
        }
        catch (NpgsqlException)
        {
            // the email still goes, as on the website
        }
        await email.SendAsync(site.Value.SupportEmail, $"[{topic}] {name}", $"{message}\n\nReply to: {from}", from);
        return Results.Json(new { ok = true });
    }

    /// <summary>POST { lotId, type, details }: a member reports a listing to the team.</summary>
    internal static async Task<IResult> Report(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (!b.Parsed) return Members.Fail("That didn't work. Try again.");
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"report:{who.UserId}", 20, 3600)) return Members.Fail("Too many reports. Please call us.", 429);
        // as the website inserts it: lot_id as sent (the database reads it), String(type), String(details || "")
        var row = new JsonObject
        {
            ["user_id"] = who.UserId.ToString(),
            ["type"] = Cut(b.Has("type") ? Js.String(b["type"]) : "undefined", 80),
            ["details"] = Cut(Or(b["details"]), 4000),
        };
        if (b.Has("lotId")) row["lot_id"] = b["lotId"]?.DeepClone();
        try
        {
            await db.ScalarAsync(who, """
                insert into reports (lot_id, user_id, type, details)
                select lot_id, user_id, type, details from jsonb_populate_record(null::reports, $1)
                """, [Db.Json(row.ToJsonString())]);
        }
        catch (NpgsqlException)
        {
            // not checked on the website either
        }
        return Results.Json(new { ok = true });
    }

    /// <summary>
    /// GET ?make&amp;model&amp;year: what similar ones sold for here (same make and model, within two years, sold in the last
    /// 18 months), only with at least 3 sales so the range has a real basis. Cached for an hour.
    /// </summary>
    internal static async Task<IResult> Estimate(HttpContext ctx, Db db, PublicCache cache)
    {
        var q = ctx.Request.Query;
        var make = Cut(Js.Trim(q["make"].FirstOrDefault() ?? ""), 40);
        var model = Cut(Js.Trim(q["model"].FirstOrDefault() ?? ""), 40);
        var y = Js.StringToNumber(q["year"].FirstOrDefault() ?? "");
        if (make.Length == 0 || model.Length == 0) return Edge.Json("""{"count":0}""");
        int? year = Js.Id(y) is { } whole && whole > 1900 && whole < 2100 ? (int)whole : null;
        var key = JsonSerializer.Serialize(new object?[] { "estimate", Js.Lower(make), Js.Lower(model), year });
        var answer = await cache.GetAsync(key,
            TimeSpan.FromHours(1), async () =>
            {
                try
                {
                    return await db.ScalarAsync(Caller.Anon, "select price_estimate($1, $2, $3)::text", [make, model, year]);
                }
                catch (NpgsqlException)
                {
                    return null;
                }
            });
        Edge.Public(ctx, 3600, 86400);
        return Edge.Json(answer ?? """{"count":0}""");
    }
}
