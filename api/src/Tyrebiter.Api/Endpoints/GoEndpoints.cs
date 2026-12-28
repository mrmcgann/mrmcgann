using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Our outbound links (src/app/go): a click on a banner (/go/ad/[id]) and on a partner (/go/[slug]); and the way in, a
/// creator's link (/c/[code]). Each is counted
/// once in a while for real people only (no robots, link previews or prefetches; after the answer has gone), then sent
/// on: a banner to the advertiser's page tagged with the spot, or our own page; a partner to its link filled with the
/// listing's and loan's details. A link that can't be followed goes to our own page instead.
/// </summary>
public static class GoEndpoints
{
    private static readonly HashSet<string> ClickSources = ["lot", "finance", "insurance", "invoice", "app", "inspections", "mechanics"];

    public static void MapGoEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/go/ad/{id}", Banner);
        app.MapGet("/go/{slug}", Partner);
        app.MapGet("/c/{code}", Creator);
    }

    /// <summary>
    /// GET /c/{code}, or /c/{code}?to=/lot/1234 for one listing: a creator's link (src/app/c/[code]/route.ts). It notes which
    /// creator's link this browser used first (the creator agreement, clause 6.2: the first link counts, for 30 days, in
    /// the signed st_ref cookie) and goes to the page, tagged so Insights counts the visit as the creator's. The note counts
    /// only if the person opens an account (creator_claim(), as they join); nothing about the visitor is kept here. An
    /// ended creator's link still opens the site but notes nothing (clause 11.3).
    /// </summary>
    internal static async Task<IResult> Creator(string code, HttpContext ctx, Db db, PublicCache cache, SignedLinks links, IHostEnvironment env, IOptions<SiteOptions> site)
    {
        var c = Links.CleanCode(code);
        var to = Words.SafePath(QueryOf(ctx)("to"), "/");
        var ok = Links.IsCode(c);
        ctx.Response.Headers.CacheControl = "private, no-store";
        var go = Results.Redirect(OnSite(site, ok ? Links.LandingPath(to, c) : to), permanent: false, preserveMethod: true);
        if (!ok) return go;
        async Task<bool> Active(string x) => await cache.GetAsync($"creator:{x}", TimeSpan.FromMinutes(5),
            () => db.ScalarAsync(Caller.Service, "select (status = 'active')::text from creators where code = $1", [x])) == "true";
        try
        {
            if (links.CreatorRef(ctx.Request.Cookies[SignedLinks.CreatorCookie]) is { } first && (first.Code == c || await Active(first.Code))) return go;
            if (await Active(c))
                ctx.Response.Cookies.Append(SignedLinks.CreatorCookie, links.CreatorRefValue(c), new CookieOptions
                {
                    HttpOnly = true, SameSite = SameSiteMode.Lax, Secure = env.IsProduction(), Path = "/", MaxAge = TimeSpan.FromDays(30), IsEssential = true,
                });
        }
        catch (NpgsqlException)
        {
            // the link still takes them to the page
        }
        return go;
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

    /// <summary>GET /go/ad/{id}?s=spot&amp;z=size&amp;c=category&amp;st=state: a banner that's running (ad_banner_runs(): switched on, on its dates, its campaign not paused or cancelled) sends the click on, counted by the size it was shown at and the page's category and state (migration 119); any other goes to our home page.</summary>
    internal static async Task<IResult> Banner(string id, HttpContext ctx, Db db, Limits limits, IOptions<SiteOptions> site)
    {
        IResult Home() => Redirect(ctx, OnSite(site, "/"));
        if (Js.Id(Js.StringToNumber(id)) is not { } banner || banner <= 0) return Home();
        var q = QueryOf(ctx);
        var spot = q("s");
        string? Part(string key) => q(key) is { Length: > 0 and <= 40 } x ? x : null;
        var (size, cat, state) = (Part("z"), Part("c"), Part("st"));
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('runs', ad_banner_runs(b.id), 'link', coalesce(p.link, ''))::text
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
                        await db.ScalarAsync(Caller.Service, "select ad_count($1, $2, 'click', $3::text, $4::text, $5::text)::text", [banner, spot, size, cat, state]);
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
        var query = QueryOf(ctx);
        // booked from a listing (an inspection of it, or a mechanic near it: migration 160), where the partner's link takes them:
        // what the listing shows anyone, never who's looking at it
        var listing = (string?)p["kind"] is "inspection" or "mechanic" && Js.Id(Js.StringToNumber(query("lot") ?? "")) is > 0 and var from ? await ListingAsync(db, from, OnSite(site, $"/lot/{from}"), ctx.RequestAborted) : null;
        var (lot, source, target) = Links.ReferralTarget(url.GetValue<string>(), query, listing);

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
        if (WebUrl.Parse(target) is not { } to)
            return Redirect(ctx, OnSite(site, (string?)p["kind"] switch { "insurance" => "/insurance", "inspection" => "/inspections", "mechanic" => "/mechanics", _ => "/finance" }));
        return Redirect(ctx, to.Href, outbound: true);
    }

    /// <summary>What a listing on show says of itself, for the company somebody books with: nothing for one that isn't.</summary>
    private static async Task<JsonObject?> ListingAsync(Db db, long id, string address, CancellationToken cancel)
    {
        var l = JsonNode.Parse(await db.ScalarAsync(Caller.Anon, """
            select jsonb_build_object('make', l.make, 'model', l.model, 'year', l.year, 'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode,
                'rego_plate', case when l.registration = 'registered' then l.rego_plate end)::text
              from lots l where l.id = $1 and l.status = 'live'
            """, [id], cancel) ?? "null") as JsonObject;
        if (l is not null) l["address"] = address;
        return l;
    }
}
