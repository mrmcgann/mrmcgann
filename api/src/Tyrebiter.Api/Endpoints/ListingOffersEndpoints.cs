using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Special offers and finance offers on a business's listings (migration 163), for its owner and managers: up to three of
/// each, one of each on a listing, with a Premium or Ultimate dealer package. The database decides everything, as the
/// member asking (listing_offer_save() and its neighbours; refusals listing_offer:… and store_lender:…, in words); what
/// buyers see of one is worked out where a listing is read (PublicEndpoints, ListingOffers.Shown).
///  - GET /api/dealer/special-offers: dealer_listing_offers(), each offer with its picture's address and each listing with its
///    cover photo's.
///  - POST /api/dealer/special-offers { op }: "save" { offer }, "remove" { id }, "pick" { lots, kind, pick }, "lender" { name,
///    licence, how, own_no } and "lender-off" { id }. Every one but "pick" answers with the page as it is now.
///  - POST /api/dealer/special-offers/picture (form data: file): a special offer's picture, everything but the picture taken
///    out, kept in the business's own folder; its path then goes with the offer.
/// </summary>
public static class ListingOffersEndpoints
{
    private const string SignIn = "Log in to see your offers.";
    private const int MaxBody = 64 * 1024;

    public static void MapListingOffersEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/special-offers", Read).RequireRateLimiting("member");
        app.MapPost("/api/dealer/special-offers", Change).RequireRateLimiting("member");
        app.MapPost("/api/dealer/special-offers/picture", Picture).RequireRateLimiting("member");
    }

    /// <summary>dealer_listing_offers() with each picture's and cover photo's address ($1 the photos' own).</summary>
    private static readonly string Page = $"""
        select (x.p || jsonb_build_object(
          'offers', (select coalesce(jsonb_agg(o || jsonb_build_object('picture_url', {StoreEndpoints.Picture("o->>'picture'")}) order by n), '[]'::jsonb) from jsonb_array_elements(x.p->'offers') with ordinality t(o, n)),
          'listings', (select coalesce(jsonb_agg((l - 'cover_path') || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(l->>'cover_path')")}) order by n), '[]'::jsonb) from jsonb_array_elements(x.p->'listings') with ordinality t(l, n))))::text
          from (select dealer_listing_offers() p) x
        """;

    internal static async Task<IResult> Read(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, Page, [site.Value.PhotoBase], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits, PublicCache cache, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx, MaxBody);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        if (!await limits.AllowAsync($"listing-offers:{who.UserId}", 600, 3600)) return Members.Fail("That's a lot of changes in an hour. Try again soon.", 429);
        var op = b.Text("op") ?? "";
        try
        {
            string? answer;
            switch (op)
            {
                case "save":
                    // as it's sent: the database reads each part, and refuses what it can't
                    answer = await db.ScalarAsync(who, "select listing_offer_save($1::jsonb)::text", [(b["offer"] as JsonObject)?.ToJsonString() ?? "null"], ctx.RequestAborted);
                    break;
                case "remove":
                    answer = await db.ScalarAsync(who, "select listing_offer_remove($1::bigint)::text", [Js.Id(b.Number("id"))], ctx.RequestAborted);
                    break;
                case "lender":
                    answer = await db.ScalarAsync(who, "select store_lender_ask($1::jsonb)::text",
                        [new JsonObject { ["name"] = b.TextOrEmpty("name"), ["licence"] = b.TextOrEmpty("licence"), ["how"] = b.TextOrEmpty("how"), ["own_no"] = b.TextOrEmpty("own_no") }.ToJsonString()], ctx.RequestAborted);
                    break;
                case "lender-off":
                    answer = await db.ScalarAsync(who, "select store_lender_off($1::bigint)::text", [Js.Id(b.Number("id"))], ctx.RequestAborted);
                    break;
                case "pick":
                {
                    var pick = new JsonObject { ["lots"] = b["lots"]?.DeepClone(), ["kind"] = b.TextOrEmpty("kind"), ["pick"] = b["pick"] is JsonValue v ? Js.String(v) : null };
                    answer = await db.ScalarAsync(who, "select listing_offer_pick($1::jsonb)::text", [pick.ToJsonString()], ctx.RequestAborted);
                    // each listing's page here forgets what it had
                    if (JsonNode.Parse(answer ?? "null")?["lots"] is JsonArray lots)
                        foreach (var l in lots) cache.Forget($"lot:{Js.String(l)}");
                    return Edge.Json(answer);
                }
                default:
                    return Members.Fail("Unknown request.");
            }
            var done = JsonNode.Parse(answer ?? "{}") as JsonObject ?? [];
            done["page"] = JsonNode.Parse(await db.ScalarAsync(who, Page, [site.Value.PhotoBase], ctx.RequestAborted) ?? "null");
            return Results.Json(done);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>A special offer's picture: a JPEG, PNG or WebP of 1 MB or less, wide enough to read, in the business's own folder whoever on its team sends it.</summary>
    internal static async Task<IResult> Picture(HttpContext ctx, Db db, Limits limits, IMediaStore media, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var (access, refusal) = await TeamEndpoints.NeedAsync(ctx, db, who, "settings");
        if (access is null) return refusal!;
        if (!await limits.AllowAsync($"offer-picture:{who.UserId}", 30, 3600)) return Members.Fail("Too many uploads. Try again in a while.", 429);
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                form = null;
            }
        }
        if (form?.Files.GetFile("file") is not { } file) return Members.Fail("Choose a picture.");
        if (file.Length > StoreEndpoints.MaxImageBytes) return Members.Fail("The picture must be 1 MB or less. Save it smaller, or as a JPEG or WebP.");
        byte[] bytes;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            bytes = ms.ToArray();
        }
        var info = Stores.ImageInfo(bytes);
        if (info is null || info.Kind == "gif") return Members.Fail("Use a JPEG, PNG or WebP picture.");
        if (!ListingOffers.PictureOk(info.Width, info.Height)) return Members.Fail(ListingOffers.PictureWord);
        if (ImageMetadata.Strip(bytes) is not { } clean) return Members.Fail("We couldn't read that picture. Save it again and try again.");
        var path = $"{Guid.Parse(Js.String(access["owner"])):D}/offer-{Guid.NewGuid():D}.{Stores.ImageExt(info.Kind)}";
        if (!await media.PutAsync(StoreEndpoints.ImageFolder, path, clean.Bytes, Stores.ImageMime(info.Kind), StoreEndpoints.YearSeconds)) return Members.Fail("Couldn't keep the picture. Please try again.");
        return Results.Json(new { ok = true, path, url = $"{site.Value.PhotoBase}/{StoreEndpoints.ImageFolder}/{path}" });
    }
}
