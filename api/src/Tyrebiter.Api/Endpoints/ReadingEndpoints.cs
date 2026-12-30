using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Reviews &amp; advice and the New Car Showroom (migration 168; src/lib/articles.ts, src/lib/newCars.ts), as anyone reads them:
/// the front page's sections (GET /api/articles), a section a page at a time, by topic, make, model or words
/// (/api/articles/list), one of them whole (/api/articles/{slug}); and the makes there are new cars and demonstrators of
/// (/api/new-cars), a make's models, and a model's cars for sale here, its versions, who's authorised to sell it and what
/// there is to read about it. A minute here and at the edge.
/// </summary>
public static partial class ReadingEndpoints
{
    public static void MapReadingEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/articles", Home);
        app.MapGet("/api/articles/list", List);
        app.MapGet("/api/articles/{slug}", One);
        app.MapGet("/api/new-cars", Showroom);
        app.MapGet("/api/new-cars/{make}", Make);
        app.MapGet("/api/new-cars/{make}/{model}", Model);
    }

    private static readonly TimeSpan Kept = TimeSpan.FromSeconds(60);

    [GeneratedRegex(@"\A[a-z0-9]+(?:-[a-z0-9]+)*\z")]
    private static partial Regex Slug();

    private static bool Named(string? s, int max) => s is { Length: > 0 } && s.Length <= max && Slug().IsMatch(s);

    private static IResult NotFound(HttpContext ctx)
    {
        ctx.Response.Headers.CacheControl = "public, max-age=0, s-maxage=30";
        return Results.Json(new { error = "Not found" }, statusCode: 404);
    }

    private static IResult Kept60(HttpContext ctx, JsonNode body)
    {
        Edge.Public(ctx, 60, 300);
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>Every picture in it given its address: ours, from the media route, never another site's.</summary>
    internal static JsonNode? WithPictures(JsonNode? n, string photoBase)
    {
        if (n is JsonArray a) { foreach (var x in a) WithPictures(x, photoBase); return n; }
        if (n is not JsonObject o) return n;
        if ((string?)(o["path"] as JsonValue) is { } path && !o.ContainsKey("url")) { o["url"] = $"{photoBase}/{ArticlePictures.Folder}/{path}"; o.Remove("path"); return o; }
        foreach (var k in new[] { "picture", "body", "related", "items", "sections", "articles" }) WithPictures(o[k], photoBase);
        return o;
    }

    /// <summary>GET /api/articles: { sections: [{ section, count, items }] }, each with its newest four.</summary>
    internal static async Task<IResult> Home(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        var json = await cache.GetAsync(cache.In(ReadingState.Family, "home"), Kept, () => db.ScalarAsync(Caller.Service, "select jsonb_build_object('sections', articles_home())::text"));
        return Kept60(ctx, WithPictures(JsonNode.Parse(json ?? """{"sections":[]}"""), site.Value.PhotoBase)!);
    }

    /// <summary>GET /api/articles/list?section=&amp;topic=&amp;make=&amp;model=&amp;q=&amp;page=: 24 a page. What anyone types isn't kept.</summary>
    internal static async Task<IResult> List(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        string? Get(string k, int max) => ctx.Request.Query[k].ToString().Trim() is { Length: > 0 } v ? (v.Length > max ? v[..max] : v) : null;
        var (section, topic, make, model, q) = (Get("section", 20), Get("topic", 20), Get("make", 60)?.ToLowerInvariant(), Get("model", 80)?.ToLowerInvariant(), Get("q", 80));
        if ((make is not null && !Named(make, 60)) || (model is not null && !Named(model, 80))) return NotFound(ctx);
        var page = 1;
        if (Get("page", 6) is { } p && (!int.TryParse(p, NumberStyles.None, CultureInfo.InvariantCulture, out page) || page < 1)) return NotFound(ctx);
        var ask = new JsonObject { ["section"] = section, ["topic"] = topic, ["make"] = make, ["model"] = model, ["q"] = q, ["page"] = page }.ToJsonString();
        Task<string?> Load() => db.ScalarAsync(Caller.Service, "select articles_list($1::jsonb)::text", [Db.Json(ask)]);
        var json = q is null ? await cache.GetAsync(cache.In(ReadingState.Family, $"list:{section}:{topic}:{make}:{model}:{page}"), Kept, Load) : await Load();
        if (json is null) return NotFound(ctx);
        var body = JsonNode.Parse(json)!;
        if (page > 1 && page > (int?)body["pages"]) return NotFound(ctx);
        return Kept60(ctx, WithPictures(body, site.Value.PhotoBase)!);
    }

    /// <summary>GET /api/articles/{slug}: one of them, with its pictures, three to read next, and the showroom's page for the car it's
    /// about (`showroom`) while there is one; 404 for a draft or one that's down.</summary>
    internal static async Task<IResult> One(HttpContext ctx, string slug, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        if (!Named(slug, 100)) return NotFound(ctx);
        var json = await cache.GetAsync(cache.In(ReadingState.Family, $"one:{slug}"), Kept, async () =>
        {
            if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select article_get($1)::text", [slug]) ?? "null") is not JsonObject o) return "null";
            if ((string?)o["make_slug"] is { } make && await db.ScalarAsync(Caller.Service, "select new_cars_place($1, $2::text)", [make, (string?)o["model_slug"]]) is { } at) o["showroom"] = $"/new-cars/{at}";
            return o.ToJsonString();
        });
        return json is null or "null" ? NotFound(ctx) : Kept60(ctx, WithPictures(JsonNode.Parse(json), site.Value.PhotoBase)!);
    }

    /// <summary>These listings as cards, in the order they're given.</summary>
    private static async Task<JsonArray> CardsAsync(Db db, JsonNode? ids, string photoBase) =>
        ids is JsonArray { Count: > 0 } a
            ? JsonNode.Parse(await db.ScalarAsync(Caller.Anon, $"""
                select coalesce(jsonb_agg({PublicEndpoints.ListCard("l")} order by t.n), '[]'::jsonb)::text
                  from unnest($2::bigint[]) with ordinality t(id, n) join lots l on l.id = t.id where l.status = 'live'
                """, [photoBase, a.Select((x) => (long)x!).ToArray()]) ?? "[]")!.AsArray() : [];

    /// <summary>GET /api/new-cars: { makes, new, demo, kinds, latest (cards) }.</summary>
    internal static async Task<IResult> Showroom(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        var json = await cache.GetAsync(cache.In(ReadingState.Family, "showroom"), Kept, async () =>
        {
            var o = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select new_cars_home()::text") ?? "{}")!.AsObject();
            o["latest"] = await CardsAsync(db, o["latest"], site.Value.PhotoBase);
            return o.ToJsonString();
        });
        return Kept60(ctx, JsonNode.Parse(json!)!);
    }

    /// <summary>GET /api/new-cars/{make}: its models, the newest listed, and what there is to read about it; 404 when there's nothing.</summary>
    internal static async Task<IResult> Make(HttpContext ctx, string make, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        if (!Named(make, 60)) return NotFound(ctx);
        var json = await cache.GetAsync(cache.In(ReadingState.Family, $"make:{make}"), Kept, async () =>
        {
            if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select new_cars_make($1)::text", [make]) ?? "null") is not JsonObject o) return "null";
            foreach (var m in o["models"]!.AsArray().OfType<JsonObject>())
                if ((string?)m["picture"] is { } p) { m["picture_url"] = p.StartsWith("http", StringComparison.Ordinal) || p.StartsWith('/') ? p : $"{site.Value.PhotoBase}/lot-photos/{p}"; m.Remove("picture"); }
            o["latest"] = await CardsAsync(db, o["latest"], site.Value.PhotoBase);
            await BesideAsync(o, db, make, null, site.Value.PhotoBase);
            return o.ToJsonString();
        });
        return json is null or "null" ? NotFound(ctx) : Kept60(ctx, JsonNode.Parse(json)!);
    }

    /// <summary>GET /api/new-cars/{make}/{model}: what's for sale here, its versions, who's authorised, and what there is to read.</summary>
    internal static async Task<IResult> Model(HttpContext ctx, string make, string model, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        if (!Named(make, 60) || !Named(model, 80)) return NotFound(ctx);
        var json = await cache.GetAsync(cache.In(ReadingState.Family, $"model:{make}:{model}"), Kept, async () =>
        {
            if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select new_cars_model($1, $2)::text", [make, model]) ?? "null") is not JsonObject o) return "null";
            o["items"] = await CardsAsync(db, o["ids"], site.Value.PhotoBase);
            o.Remove("ids");
            await BesideAsync(o, db, make, model, site.Value.PhotoBase);
            return o.ToJsonString();
        });
        return json is null or "null" ? NotFound(ctx) : Kept60(ctx, JsonNode.Parse(json)!);
    }

    /// <summary>Beside a make or model: the first four businesses our team has checked are authorised to sell it (migration 111), and its reviews and news.</summary>
    private static async Task BesideAsync(JsonObject o, Db db, string make, string? model, string photoBase)
    {
        var dealers = JsonNode.Parse(await db.ScalarAsync(Caller.Anon, $"""
            select jsonb_build_object('total', d->'total', 'items', coalesce((select jsonb_agg(e || jsonb_build_object('logo_url', {StoreEndpoints.Picture("e->>'logo_path'")}) order by n)
                from jsonb_array_elements(d->'dealers') with ordinality x(e, n) where n <= 4), '[]'::jsonb))::text
              from dealer_directory(null, null, null, null, 1, $2::text) d where d is not null and d->'make' <> 'null'::jsonb
            """, [photoBase, make]) ?? "null");
        o["dealers"] = dealers ?? new JsonObject { ["total"] = 0, ["items"] = new JsonArray() };
        o["articles"] = WithPictures(JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select articles_about($1, $2)::text", [make, model]) ?? "[]"), photoBase);
    }
}
