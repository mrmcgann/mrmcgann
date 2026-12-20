using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// 360° spins (migration 88), Trade Me Motors' Dealer 360°: a business with a dealer package makes a spin of one of its
/// listings from a walk-around (the website turns a video into still pictures on the device, so the video is never
/// sent). As the member asking (the owner, or anyone on its team: every role has the "spins" right):
///  - GET /api/dealer/spins: its open listings, each with its spin and the pictures' addresses (dealer_spins()).
///  - POST /api/dealer/spins (form data: lotId, source "video" or "photos", reverse "true", and the pictures in order,
///    each a "frame"): asked first whether it can (spin_ready()), then each picture checked (a JPEG, all the same size,
///    1 MB at most and 25 MB in all), stripped of everything but the picture, kept under a new key, and saved
///    (spin_save()); the pictures of the spin it replaces are taken away.
///  - POST /api/dealer/spins/{lotId} { op: "turn", reverse } turns it the other way round (spin_turn()), { op: "remove" }
///    takes it off and its pictures away (spin_remove()).
/// No business is 404, a role without the right 403, any other refusal 400, in words.
/// </summary>
public static class SpinsEndpoints
{
    public static void MapSpinsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/spins", List).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins", Make).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/{lotId:long}", Change).RequireRateLimiting("member");
    }

    private static IResult Fail(string key, int status = 400) => Members.Fail(Spins.Words(key), status);

    /// <summary>GET: dealer_spins(), each listing with its cover photo's address and its spin's pictures'.</summary>
    internal static async Task<IResult> List(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Spins.Words("signIn"));
        try
        {
            return Edge.Json(await db.ScalarAsync(who, $"""
                select (d || jsonb_build_object('listings', coalesce((select jsonb_agg(r || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(r->>'cover_path')")})
                    || case when jsonb_typeof(r->'spin') = 'object'
                         then jsonb_build_object('spin', (r->'spin') || jsonb_build_object('urls', {PublicEndpoints.SpinUrls("r->'spin'->>'key'", "r->'spin'->>'frames'")}))
                         else '{"{}"}'::jsonb end order by n)
                  from jsonb_array_elements(d->'listings') with ordinality e(r, n)), '[]'::jsonb)))::text
                from (select dealer_spins() d) x
                """, [site.Value.PhotoBase], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>POST (form data): a spin made of the pictures sent, in their order.</summary>
    internal static async Task<IResult> Make(HttpContext ctx, Db db, Limits limits, IMediaStore media, SpinStore spins, PublicCache cache, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Spins.Words("signIn"));
        if (!await limits.AllowAsync($"spins:{who.UserId}", 30, 3600)) return Fail("tooMany", 429);
        var max = Spins.Limits;
        // the pictures and the form's few words: 25 MB, and a little over for the form itself
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = max.TotalBytes + (1 << 20);
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (BadHttpRequestException e) when (e.StatusCode == StatusCodes.Status413PayloadTooLarge)
            {
                return Fail("tooBig");
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                form = null;
            }
        }
        var lotId = form is not null && form.TryGetValue("lotId", out var lotText) ? Js.Id(Js.StringToNumber(lotText.FirstOrDefault() ?? "")) : null;
        if (form is null || lotId is not > 0) return Fail("chooseListing");
        var files = form.Files.GetFiles("frame");
        if (files.Count == 0) return Fail("noPictures");
        if (files.Count < max.MinFrames || files.Count > max.MaxFrames) return Fail("count");
        var source = form["source"].ToString() is "video" or "photos" ? form["source"].ToString() : "";
        var reverse = form["reverse"].ToString() == "true";

        // whether they can, before a picture is kept
        try
        {
            await db.ScalarAsync(who, "select spin_ready($1)::text", [lotId], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }

        // each picture: a JPEG, all the same size, stripped of everything but the picture
        var pictures = new List<byte[]>(files.Count);
        long total = 0;
        long width = 0, height = 0;
        foreach (var file in files)
        {
            total += file.Length;
            if (file.Length > max.FrameBytes || total > max.TotalBytes) return Fail("tooBig");
            byte[] raw;
            using (var ms = new MemoryStream())
            {
                await file.CopyToAsync(ms, ctx.RequestAborted);
                raw = ms.ToArray();
            }
            if (ImageMetadata.Strip(raw) is not { Kind: ImageKind.Jpeg } clean || Stores.ImageInfo(clean.Bytes) is not { Kind: "jpeg" } info) return Fail("notJpeg");
            if (pictures.Count == 0)
            {
                (width, height) = (info.Width, info.Height);
            }
            else if (info.Width != width || info.Height != height)
            {
                return Fail("sameSize");
            }
            pictures.Add(clean.Bytes);
        }
        if (width < max.MinWidth || width > max.MaxWidth || height < max.MinHeight || height > max.MaxHeight) return Fail("oddSize");

        // kept under a new key (each name new, so browsers and Fastly keep them for a month), then saved
        var key = Guid.NewGuid();
        var paths = SpinStore.FramePaths(key, pictures.Count);
        var kept = new bool[pictures.Count];
        await Parallel.ForEachAsync(Enumerable.Range(0, pictures.Count), new ParallelOptions { MaxDegreeOfParallelism = 6 },
            async (i, _) => kept[i] = await media.PutAsync(SpinStore.Folder, paths[i], pictures[i], "image/jpeg", 30 * 86400));
        if (kept.Any((k) => !k))
        {
            await media.DeleteAsync(SpinStore.Folder, [.. paths.Where((_, i) => kept[i])]);
            return Fail("notKept");
        }
        string? answer;
        try
        {
            answer = await db.ScalarAsync(who, "select spin_save($1, $2, $3, $4, $5, $6, $7)::text",
                [lotId, key, pictures.Count, (int)width, (int)height, reverse, source], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            await media.DeleteAsync(SpinStore.Folder, paths);
            return TeamEndpoints.Refused(ctx, e);
        }
        var body = JsonNode.Parse(answer ?? "{}")!.AsObject();
        await spins.RemoveAsync(body["gone"]);
        body.Remove("gone");
        if (body["spin"] is JsonObject spin) spin["urls"] = new JsonArray([.. paths.Select((p) => (JsonNode?)$"{site.Value.PhotoBase}/{SpinStore.Folder}/{p}")]);
        cache.Forget($"lot:{lotId}");
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>POST { op: "turn", reverse } or { op: "remove" }.</summary>
    internal static async Task<IResult> Change(long lotId, HttpContext ctx, Db db, SpinStore spins, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Spins.Words("signIn"));
        try
        {
            switch (b.TextOrEmpty("op"))
            {
                case "turn":
                {
                    if (b["reverse"] is not JsonValue v || v.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False)) return Fail("noReverse");
                    var reverse = v.GetValueKind() == JsonValueKind.True;
                    var turned = await db.ScalarAsync(who, "select spin_turn($1, $2)::text", [lotId, reverse], ctx.RequestAborted);
                    cache.Forget($"lot:{lotId}");
                    return Edge.Json(turned);
                }
                case "remove":
                {
                    var removed = JsonNode.Parse(await db.ScalarAsync(who, "select spin_remove($1)::text", [lotId], ctx.RequestAborted) ?? "{}")!.AsObject();
                    await spins.RemoveAsync(removed["gone"]);
                    removed.Remove("gone");
                    cache.Forget($"lot:{lotId}");
                    return Edge.Json(removed.ToJsonString());
                }
                default:
                    return Members.Fail("Unknown action");
            }
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }
}
