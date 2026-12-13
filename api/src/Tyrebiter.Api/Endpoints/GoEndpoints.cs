using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Our outbound links (src/app/go): a click on a banner (/go/ad/[id]) and on a partner (/go/[slug]). Each is counted
/// once in a while for real people only (no robots, link previews or prefetches; after the answer has gone), then sent
/// on: a banner to the advertiser's page tagged with the spot, or our own page; a partner to its link filled with the
/// listing's and loan's details. A link that can't be followed goes to our own page instead.
/// </summary>
public static class GoEndpoints
{
    private static readonly HashSet<string> ClickSources = ["lot", "finance", "insurance", "invoice", "app"];

    public static void MapGoEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/go/ad/{id}", Banner);
        app.MapGet("/go/{slug}", Partner);
    }

    /// <summary>new URL(path, the site's address).href.</summary>
    private static string OnSite(IOptions<SiteOptions> site, string path) => WebUrl.Resolve(path, site.Value.SiteUrl)?.Href ?? path;

    private static IResult Redirect(HttpContext ctx, string to, bool outbound = false)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        if (outbound) ctx.Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        return Results.Redirect(to);
    }

    /// <summary>url.searchParams.get(name), from the request's own query.</summary>
    private static Func<string, string?> QueryOf(HttpContext ctx)
    {
        var raw = ctx.Request.QueryString.Value ?? "";
        var pairs = WebUrl.FormParse(raw.StartsWith('?') ? raw[1..] : raw);
        return (name) => pairs.Where((p) => p.Name == name).Select((p) => p.Value).FirstOrDefault((string?)null);
    }

    private static bool Person(HttpContext ctx)
    {
        var h = ctx.Request.Headers;
        return Traffic.PersonClicked(h.UserAgent.ToString(), [h["Purpose"].ToString(), h["Sec-Purpose"].ToString(), h["X-Purpose"].ToString()]);
    }

    /// <summary>GET /go/ad/{id}?s=spot: a banner that's running sends the click on; any other goes to our home page.</summary>
    internal static async Task<IResult> Banner(string id, HttpContext ctx, Db db, Limits limits, IOptions<SiteOptions> site)
    {
        IResult Home() => Redirect(ctx, OnSite(site, "/"));
        if (Js.Id(Js.StringToNumber(id)) is not { } banner || banner <= 0) return Home();
        var spot = QueryOf(ctx)("s");
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('runs', b.active and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now()), 'link', coalesce(p.link, ''))::text
            from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.id = $1
            """, [banner]) ?? "null");
        var link = (string?)row?["link"] ?? "";
        if (row?["runs"]?.GetValue<bool>() != true || !Links.AdLinkOk(link)) return Home();
        if (Links.AdTarget(link, spot, site.Value.SiteUrl) is not { } target) return Home();

        // people, once in a while: at most 5 an hour from one network
        if (Person(ctx) && Links.IsSpot(spot))
        {
            var ip = Limits.ClientIp(ctx);
            ctx.Response.OnCompleted(async () =>
            {
                try
                {
                    if (await limits.AllowAsync($"adclick:{banner}:{ip}", 5, 3600))
                        await db.ScalarAsync(Caller.Service, "select ad_count($1, $2, 'click')::text", [banner, spot]);
                }
                catch (NpgsqlException)
                {
                    // a click that didn't count
                }
            });
        }
        return Redirect(ctx, target, outbound: true);
    }

    /// <summary>GET /go/{slug}?amount&amp;term&amp;lot&amp;make&amp;model&amp;year&amp;postcode&amp;src: on to the partner, the details filled in.</summary>
    internal static async Task<IResult> Partner(string slug, HttpContext ctx, Partners partners, Db db, Limits limits, IOptions<SiteOptions> site)
    {
        var p = (await partners.ActiveAsync()).OfType<JsonObject>().FirstOrDefault((x) => x["slug"] is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() == slug);
        if (p?["referral_url"] is not JsonValue url || url.GetValueKind() != JsonValueKind.String || url.GetValue<string>().Length == 0)
            return Redirect(ctx, OnSite(site, "/finance"));
        var (lot, source, target) = Links.ReferralTarget(url.GetValue<string>(), QueryOf(ctx));

        // people, once per partner a day from one network
        if (Person(ctx))
        {
            var ip = Limits.ClientIp(ctx);
            var partner = (string)p["id"]!;
            ctx.Response.OnCompleted(async () =>
            {
                try
                {
                    if (await limits.AllowAsync($"click:{partner}:{ip}", 1, 86400))
                        await db.ScalarAsync(Caller.Service, "insert into partner_clicks (partner_id, lot_id, source) values ($1::uuid, $2, $3)",
                            [partner, lot is { } l ? (long)l : null, source is not null && ClickSources.Contains(source) ? source : null]);
                }
                catch (NpgsqlException)
                {
                    // a click that didn't count
                }
            });
        }
        if (WebUrl.Parse(target) is not { } to) return Redirect(ctx, OnSite(site, (string?)p["kind"] == "insurance" ? "/insurance" : "/finance"));
        return Redirect(ctx, to.Href, outbound: true);
    }
}
