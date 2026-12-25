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
/// And its 360° photo of the inside (migration 136), Dealer 360°'s interior spin, shown in the listing's spin:
///  - POST /api/dealer/spins/inside (form data: lotId, heading 0 to 359, and its two pictures, "large" at 4,096 by 2,048
///    and "small" at half that, drawn afresh on the device): asked first whether it can (spin_ready()), then each
///    checked (a JPEG of exactly its size, within its limit), stripped of everything but the picture, kept under a new
///    key, and saved (inside_save()); the pictures of the one it replaces are taken away.
///  - POST /api/dealer/spins/{lotId} { op: "inside-turn", heading } is where it starts facing (inside_turn()),
///    { op: "inside-remove" } takes it off and its pictures away (inside_remove()).
/// Hotspots and the background blur (migration 144), the rest of Dealer 360°:
///  - GET /api/dealer/spins/{lotId}/spots: a listing's hotspots to change (dealer_spin_spots()), with its spin's
///    pictures, its inside's and its photos' addresses; POST { op: "save", spot } saves one (spin_spot_save(); its video
///    the YouTube link pasted, read and checked as a listing's video is),
///    { op: "remove", id } takes one off (spin_spot_remove()).
///  - POST /api/dealer/spins/find (form data: lotId and up to 24 small copies of the spin's pictures, each a "picture"):
///    where things are in each, from Google Cloud Vision (IVehicleFinder), for the dealer's device to blur round what's
///    listed; nothing kept. Only while it's set up and settings "spin_blur" isn't { on: false }; 20 an hour and 60 a day a
///    member, 600 a day for the site.
///  - POST /api/dealer/spins/blur (form data: lotId and the blurred pictures in order, each a "frame", the spin's own
///    number and size): kept under a new key beside the spin's own (spin_blur_save()); the earlier blurred ones go.
///  - POST /api/dealer/spins/{lotId} { op: "blur-off" } shows the spin's own pictures again (spin_blur_off()), and POST
///    /api/dealer/spins/settings { blur } is whether the business's new spins are blurred (spin_blur_default()).
/// No business is 404, a role without the right 403, any other refusal 400, in words.
/// </summary>
public static class SpinsEndpoints
{
    public static void MapSpinsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/spins", List).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins", Make).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/inside", MakeInside).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/find", Find).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/blur", Blur).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/settings", Setting).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/{lotId:long}", Change).RequireRateLimiting("member");
        app.MapGet("/api/dealer/spins/{lotId:long}/spots", Spots).RequireRateLimiting("member");
        app.MapPost("/api/dealer/spins/{lotId:long}/spots", ChangeSpot).RequireRateLimiting("member");
    }

    private static IResult Fail(string key, int status = 400) => Members.Fail(Spins.Words(key), status);

    private static IResult InsideFail(string key, int status = 400) => Members.Fail(Insides.Words(key), status);

    private static IResult BlurFail(string key, int status = 400) => Members.Fail(SpinBlur.Words(key), status);

    /// <summary>Whether the blur can be made here: Cloud Vision set up, and settings "spin_blur" not { on: false }.</summary>
    internal static async Task<bool> BlurReadyAsync(IVehicleFinder finder, Settings settings) =>
        finder.Ready && ((await settings.GetAsync("spin_blur"))?["on"] is not JsonValue on || on.GetValueKind() != JsonValueKind.False);

    /// <summary>A spin's pictures buyers see: its blurred ones while its background is blurred, else its own.</summary>
    internal static string ShownUrls(string spin) => PublicEndpoints.SpinUrls($"coalesce({spin}->>'blur_key', {spin}->>'key')", $"{spin}->>'frames'");

    /// <summary>GET: dealer_spins(), each listing with its cover photo's address, its spin's pictures' and its inside's.</summary>
    internal static async Task<IResult> List(HttpContext ctx, Db db, IOptions<SiteOptions> site, IVehicleFinder finder, Settings settings)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Spins.Words("signIn"));
        var ready = await BlurReadyAsync(finder, settings);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, $"""
                select (d || jsonb_build_object('blur', coalesce(d->'blur', '{"{}"}'::jsonb) || jsonb_build_object('ready', $2::boolean))
                  || jsonb_build_object('listings', coalesce((select jsonb_agg(r || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(r->>'cover_path')")})
                    || case when jsonb_typeof(r->'spin') = 'object'
                         then jsonb_build_object('spin', (r->'spin') || jsonb_build_object('urls', {ShownUrls("(r->'spin')")})
                           || case when r->'spin'->>'blur_key' is not null
                                then jsonb_build_object('plain', {PublicEndpoints.SpinUrls("r->'spin'->>'key'", "r->'spin'->>'frames'")}) else '{"{}"}'::jsonb end)
                         else '{"{}"}'::jsonb end
                    || case when jsonb_typeof(r->'inside') = 'object'
                         then jsonb_build_object('inside', (r->'inside') || jsonb_build_object('urls', jsonb_build_object(
                           'large', {PublicEndpoints.InsideUrl("r->'inside'->>'key'", "large")}, 'small', {PublicEndpoints.InsideUrl("r->'inside'->>'key'", "small")})))
                         else '{"{}"}'::jsonb end order by n)
                  from jsonb_array_elements(d->'listings') with ordinality e(r, n)), '[]'::jsonb)))::text
                from (select dealer_spins() d) x
                """, [site.Value.PhotoBase, ready], ctx.RequestAborted));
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

        var (pictures, width, height, problem) = await FramesAsync(form, ctx.RequestAborted);
        if (problem is not null) return problem;

        // kept under a new key (each name new, so browsers and Fastly keep them for a month), then saved
        var (key, paths) = await KeepAsync(media, pictures!);
        if (key is null) return Fail("notKept");
        string? answer;
        try
        {
            answer = await db.ScalarAsync(who, "select spin_save($1, $2, $3, $4, $5, $6, $7)::text",
                [lotId, key, pictures!.Count, width, height, reverse, source], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            await media.DeleteAsync(SpinStore.Folder, paths);
            return TeamEndpoints.Refused(ctx, e);
        }
        var body = JsonNode.Parse(answer ?? "{}")!.AsObject();
        await spins.RemoveAsync(body["gone"]);
        await spins.RemoveAsync(body["blur_gone"]);
        body.Remove("gone");
        body.Remove("blur_gone");
        if (body["spin"] is JsonObject spin) spin["urls"] = new JsonArray([.. paths.Select((p) => (JsonNode?)$"{site.Value.PhotoBase}/{SpinStore.Folder}/{p}")]);
        cache.Forget($"lot:{lotId}");
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>A spin's pictures from the form, in order (each a "frame"): 12 to 72 JPEGs, all the same size within the
    /// limits, 1 MB each and 25 MB in all, each stripped of everything but the picture; else the refusal, in words.</summary>
    private static async Task<(List<byte[]>? Pictures, int Width, int Height, IResult? Problem)> FramesAsync(IFormCollection form, CancellationToken cancel)
    {
        var max = Spins.Limits;
        var files = form.Files.GetFiles("frame");
        if (files.Count == 0) return (null, 0, 0, Fail("noPictures"));
        if (files.Count < max.MinFrames || files.Count > max.MaxFrames) return (null, 0, 0, Fail("count"));
        var pictures = new List<byte[]>(files.Count);
        long total = 0;
        int width = 0, height = 0;
        foreach (var file in files)
        {
            total += file.Length;
            if (file.Length > max.FrameBytes || total > max.TotalBytes) return (null, 0, 0, Fail("tooBig"));
            byte[] raw;
            using (var ms = new MemoryStream())
            {
                await file.CopyToAsync(ms, cancel);
                raw = ms.ToArray();
            }
            if (ImageMetadata.Strip(raw) is not { Kind: ImageKind.Jpeg } clean || Stores.ImageInfo(clean.Bytes) is not { Kind: "jpeg" } info) return (null, 0, 0, Fail("notJpeg"));
            if (pictures.Count == 0)
            {
                (width, height) = ((int)info.Width, (int)info.Height);
            }
            else if (info.Width != width || info.Height != height)
            {
                return (null, 0, 0, Fail("sameSize"));
            }
            pictures.Add(clean.Bytes);
        }
        if (width < max.MinWidth || width > max.MaxWidth || height < max.MinHeight || height > max.MaxHeight) return (null, 0, 0, Fail("oddSize"));
        return (pictures, width, height, null);
    }

    /// <summary>A spin's pictures kept under a new key (each name new, so browsers and Fastly keep them for a month); none
    /// kept (null) when storage wouldn't keep every one.</summary>
    private static async Task<(Guid? Key, string[] Paths)> KeepAsync(IMediaStore media, List<byte[]> pictures)
    {
        var key = Guid.NewGuid();
        var paths = SpinStore.FramePaths(key, pictures.Count);
        var kept = new bool[pictures.Count];
        await Parallel.ForEachAsync(Enumerable.Range(0, pictures.Count), new ParallelOptions { MaxDegreeOfParallelism = 6 },
            async (i, _) => kept[i] = await media.PutAsync(SpinStore.Folder, paths[i], pictures[i], "image/jpeg", 30 * 86400));
        if (kept.Any((k) => !k))
        {
            await media.DeleteAsync(SpinStore.Folder, [.. paths.Where((_, i) => kept[i])]);
            return (null, paths);
        }
        return (key, paths);
    }

    /// <summary>A form of pictures (the spin's, or a few of them for the blur), its size limited, or null when it isn't one.</summary>
    private static async Task<(IFormCollection? Form, bool TooBig)> FormAsync(HttpContext ctx, long most)
    {
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = most + (1 << 20);
        if (!ctx.Request.HasFormContentType) return (null, false);
        try
        {
            return (await ctx.Request.ReadFormAsync(ctx.RequestAborted), false);
        }
        catch (BadHttpRequestException e) when (e.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return (null, true);
        }
        catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
        {
            return (null, false);
        }
    }

    /// <summary>POST (form data): where things are in a few of a spin's pictures, for the dealer's device to blur round
    /// what's listed (Google Cloud Vision; nothing kept).</summary>
    internal static async Task<IResult> Find(HttpContext ctx, Db db, Limits limits, IVehicleFinder finder, Settings settings, ILoggerFactory logs)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SpinBlur.Words("signIn"));
        if (!await BlurReadyAsync(finder, settings)) return BlurFail("notReady", 503);
        var max = SpinBlur.Limits;
        var (form, tooBig) = await FormAsync(ctx, max.TotalBytes);
        if (tooBig) return BlurFail("tooBig");
        var lotId = form is not null && form.TryGetValue("lotId", out var lotText) ? Js.Id(Js.StringToNumber(lotText.FirstOrDefault() ?? "")) : null;
        if (form is null || lotId is not > 0) return BlurFail("chooseListing");
        var files = form.Files.GetFiles("picture");
        if (files.Count == 0) return BlurFail("noPictures");
        if (files.Count > max.Pictures) return BlurFail("tooMany");
        try
        {
            await db.ScalarAsync(who, "select spin_ready($1)::text", [lotId], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
        var pictures = new List<byte[]>(files.Count);
        long total = 0;
        foreach (var file in files)
        {
            total += file.Length;
            if (file.Length > max.PictureBytes || total > max.TotalBytes) return BlurFail("tooBig");
            byte[] raw;
            using (var ms = new MemoryStream())
            {
                await file.CopyToAsync(ms, ctx.RequestAborted);
                raw = ms.ToArray();
            }
            if (ImageMetadata.Strip(raw) is not { Kind: ImageKind.Jpeg } clean || Stores.ImageInfo(clean.Bytes) is not { Kind: "jpeg" } info) return BlurFail("notJpeg");
            if (Math.Max(info.Width, info.Height) > max.Side) return BlurFail("tooBig");
            pictures.Add(clean.Bytes);
        }
        // each costs us Google's price for the pictures sent: a member's hour and day, and the site's day
        if (!await limits.AllowAsync($"spin-blur:{who.UserId}", max.Hour, 3600)) return BlurFail("hour", 429);
        if (!await limits.AllowAsync($"spin-blur-day:{who.UserId}", max.Day, 86400)) return BlurFail("day", 429);
        if (!await limits.AllowAsync("spin-blur-site", max.Site, 86400)) return BlurFail("busy", 503);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(30));
            var found = await finder.FindAsync(pictures, cts.Token);
            return Edge.Json(new JsonObject { ["found"] = VisionVehicleFinder.Answer(found) }.ToJsonString());
        }
        catch (Exception e) when (!ctx.RequestAborted.IsCancellationRequested)
        {
            logs.CreateLogger("SpinBlur").LogWarning("Cloud Vision couldn't look at a spin's pictures: {Why}", e.Message);
            ErrorReports.Later(new ErrorReport("server", "SpinBlur", $"Cloud Vision couldn't look at a spin's pictures: {e.Message}", null, "/api/dealer/spins/find"));
            return BlurFail("failed", 503);
        }
    }

    /// <summary>POST (form data): the spin's pictures with the background blurred, in order, the spin's own number and size.</summary>
    internal static async Task<IResult> Blur(HttpContext ctx, Db db, Limits limits, IMediaStore media, SpinStore spins, PublicCache cache, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SpinBlur.Words("signIn"));
        if (!await limits.AllowAsync($"spins:{who.UserId}", 30, 3600)) return Fail("tooMany", 429);
        var (form, tooBig) = await FormAsync(ctx, Spins.Limits.TotalBytes);
        if (tooBig) return Fail("tooBig");
        var lotId = form is not null && form.TryGetValue("lotId", out var lotText) ? Js.Id(Js.StringToNumber(lotText.FirstOrDefault() ?? "")) : null;
        if (form is null || lotId is not > 0) return Fail("chooseListing");
        try
        {
            await db.ScalarAsync(who, "select spin_ready($1)::text", [lotId], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
        var (pictures, width, height, problem) = await FramesAsync(form, ctx.RequestAborted);
        if (problem is not null) return problem;
        var (key, paths) = await KeepAsync(media, pictures!);
        if (key is null) return Fail("notKept");
        string? answer;
        try
        {
            answer = await db.ScalarAsync(who, "select spin_blur_save($1, $2, $3, $4, $5)::text", [lotId, key, pictures!.Count, width, height], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            await media.DeleteAsync(SpinStore.Folder, paths);
            return TeamEndpoints.Refused(ctx, e);
        }
        var body = JsonNode.Parse(answer ?? "{}")!.AsObject();
        await spins.RemoveAsync(body["gone"]);
        body.Remove("gone");
        body["urls"] = new JsonArray([.. paths.Select((p) => (JsonNode?)$"{site.Value.PhotoBase}/{SpinStore.Folder}/{p}")]);
        cache.Forget($"lot:{lotId}");
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>POST { blur }: whether the business's new spins are blurred (its owner or a manager).</summary>
    internal static async Task<IResult> Setting(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SpinBlur.Words("signIn"));
        if (b["blur"] is not JsonValue v || v.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False)) return BlurFail("noSetting");
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select spin_blur_default($1)::text", [v.GetValueKind() == JsonValueKind.True], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>GET: a listing's hotspots to change, with its spin's pictures (those buyers see), its inside's and its
    /// photos' addresses, and each hotspot's photo's.</summary>
    internal static async Task<IResult> Spots(long lotId, HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Spins.Words("signIn"));
        try
        {
            return Edge.Json(await db.ScalarAsync(who, $"""
                select (d || jsonb_build_object(
                  'spin', case when jsonb_typeof(d->'spin') = 'object' then (d->'spin') || jsonb_build_object('urls', {ShownUrls("(d->'spin')")}) end,
                  'inside', case when jsonb_typeof(d->'inside') = 'object' then (d->'inside') || jsonb_build_object('urls', jsonb_build_object(
                    'large', {PublicEndpoints.InsideUrl("d->'inside'->>'key'", "large")}, 'small', {PublicEndpoints.InsideUrl("d->'inside'->>'key'", "small")})) end,
                  'photos', coalesce((select jsonb_agg(p || jsonb_build_object('url', {PublicEndpoints.Photo("(p->>'path')")}) order by n)
                    from jsonb_array_elements(d->'photos') with ordinality e(p, n)), '[]'::jsonb),
                  'spots', coalesce((select jsonb_agg(s || jsonb_build_object('photo_url', (select {PublicEndpoints.Photo("(p->>'path')")}
                      from jsonb_array_elements(d->'photos') p where p->>'id' = s->>'photo_id' limit 1)) order by n)
                    from jsonb_array_elements(d->'spots') with ordinality e(s, n)), '[]'::jsonb)))::text
                from (select dealer_spin_spots($2) d) x
                """, [site.Value.PhotoBase, lotId], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>POST { op: "save", spot } or { op: "remove", id }. A hotspot's video is the YouTube link the business pasted,
    /// read as a listing's video is (<see cref="ListingVideo.YouTubeId"/>, then YouTube asked whether it plays on other
    /// sites), and kept by its id.</summary>
    internal static async Task<IResult> ChangeSpot(long lotId, HttpContext ctx, Db db, PublicCache cache, IVideoCheck videos)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Spins.Words("signIn"));
        try
        {
            string? answer;
            switch (b.TextOrEmpty("op"))
            {
                case "save":
                    var spot = b["spot"] is JsonObject given ? (JsonObject)given.DeepClone() : null;
                    if (spot?["video"] is JsonValue link && link.GetValueKind() == JsonValueKind.String)
                    {
                        var text = Js.Trim(link.GetValue<string>());
                        string? youtube = null;
                        if (text.Length > 0)
                        {
                            if (ListingVideo.YouTubeId(text) is not { } found) return Members.Fail(ListingVideo.Word("notYouTube"));
                            if (await videos.CheckAsync(found, ctx.RequestAborted) == VideoState.Not) return Members.Fail(ListingVideo.Word("cantPlay"));
                            youtube = found;
                        }
                        spot["video"] = youtube;
                    }
                    answer = await db.ScalarAsync(who, "select spin_spot_save($1, $2::jsonb)::text", [lotId, spot?.ToJsonString()], ctx.RequestAborted);
                    break;
                case "remove":
                    if (b["id"] is not JsonValue v || !v.TryGetValue<double>(out var id) || id != Math.Floor(id) || id <= 0) return Members.Fail("We couldn't find that hotspot on the listing.");
                    answer = await db.ScalarAsync(who, "select spin_spot_remove($1, $2)::text", [lotId, (long)id], ctx.RequestAborted);
                    break;
                default:
                    return Members.Fail("Unknown action");
            }
            cache.Forget($"lot:{lotId}");
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }
    }

    /// <summary>POST (form data): a 360° photo of the inside, as its two pictures, and where it starts facing.</summary>
    internal static async Task<IResult> MakeInside(HttpContext ctx, Db db, Limits limits, IMediaStore media, SpinStore spins, PublicCache cache, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Insides.Words("signIn"));
        if (!await limits.AllowAsync($"insides:{who.UserId}", 30, 3600)) return InsideFail("tooMany", 429);
        var max = Insides.Limits;
        // the two pictures and the form's few words, and a little over for the form itself
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = max.LargeBytes + max.SmallBytes + (1 << 20);
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (BadHttpRequestException e) when (e.StatusCode == StatusCodes.Status413PayloadTooLarge)
            {
                return InsideFail("tooBig");
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                form = null;
            }
        }
        var lotId = form is not null && form.TryGetValue("lotId", out var lotText) ? Js.Id(Js.StringToNumber(lotText.FirstOrDefault() ?? "")) : null;
        if (form is null || lotId is not > 0) return InsideFail("chooseListing");
        var heading = form.TryGetValue("heading", out var headingText) ? Js.StringToNumber(headingText.FirstOrDefault() ?? "") : double.NaN;
        if (!(heading >= 0 && heading <= 359) || heading != Math.Floor(heading)) return InsideFail("noHeading");
        var files = new[] { form.Files.GetFile("large"), form.Files.GetFile("small") };
        if (files[0] is null || files[1] is null) return InsideFail("noPictures");
        if (files[0]!.Length > max.LargeBytes || files[1]!.Length > max.SmallBytes) return InsideFail("tooBig");

        // whether they can, before a picture is kept
        try
        {
            await db.ScalarAsync(who, "select spin_ready($1)::text", [lotId], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return TeamEndpoints.Refused(ctx, e);
        }

        // each picture: a JPEG of exactly its size, stripped of everything but the picture
        (int Width, int Height)[] sizes = [(max.Width, max.Height), (max.SmallWidth, max.SmallHeight)];
        var pictures = new byte[2][];
        for (var i = 0; i < 2; i++)
        {
            byte[] raw;
            using (var ms = new MemoryStream())
            {
                await files[i]!.CopyToAsync(ms, ctx.RequestAborted);
                raw = ms.ToArray();
            }
            if (ImageMetadata.Strip(raw) is not { Kind: ImageKind.Jpeg } clean || Stores.ImageInfo(clean.Bytes) is not { Kind: "jpeg" } info) return InsideFail("notJpeg");
            if (info.Width != sizes[i].Width || info.Height != sizes[i].Height) return InsideFail("oddSize");
            pictures[i] = clean.Bytes;
        }

        // kept under a new key (each name new, so browsers and Fastly keep them for a month), then saved
        var key = Guid.NewGuid();
        var paths = SpinStore.InsidePaths(key);
        var kept = new bool[2];
        for (var i = 0; i < 2; i++) kept[i] = await media.PutAsync(SpinStore.Folder, paths[i], pictures[i], "image/jpeg", 30 * 86400);
        if (kept.Any((k) => !k))
        {
            await media.DeleteAsync(SpinStore.Folder, [.. paths.Where((_, i) => kept[i])]);
            return InsideFail("notKept");
        }
        string? answer;
        try
        {
            answer = await db.ScalarAsync(who, "select inside_save($1, $2, $3, $4, $5)::text", [lotId, key, max.Width, max.Height, (int)heading], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            await media.DeleteAsync(SpinStore.Folder, paths);
            return TeamEndpoints.Refused(ctx, e);
        }
        var body = JsonNode.Parse(answer ?? "{}")!.AsObject();
        await spins.RemoveInsideAsync(body["gone"]);
        body.Remove("gone");
        if (body["inside"] is JsonObject inside)
        {
            inside["urls"] = new JsonObject
            {
                ["large"] = $"{site.Value.PhotoBase}/{SpinStore.Folder}/{paths[0]}",
                ["small"] = $"{site.Value.PhotoBase}/{SpinStore.Folder}/{paths[1]}",
            };
        }
        cache.Forget($"lot:{lotId}");
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>POST { op: "turn", reverse } or { op: "remove" }, and for the inside { op: "inside-turn", heading } or { op: "inside-remove" }.</summary>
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
                    await spins.RemoveAsync(removed["blur_gone"]);
                    removed.Remove("gone");
                    removed.Remove("blur_gone");
                    cache.Forget($"lot:{lotId}");
                    return Edge.Json(removed.ToJsonString());
                }
                case "blur-off":
                {
                    var off = JsonNode.Parse(await db.ScalarAsync(who, "select spin_blur_off($1)::text", [lotId], ctx.RequestAborted) ?? "{}")!.AsObject();
                    await spins.RemoveAsync(off["gone"]);
                    off.Remove("gone");
                    cache.Forget($"lot:{lotId}");
                    return Edge.Json(off.ToJsonString());
                }
                case "inside-turn":
                {
                    if (b["heading"] is not JsonValue h || !h.TryGetValue<double>(out var heading) || !(heading >= 0 && heading <= 359) || heading != Math.Floor(heading))
                    {
                        return InsideFail("noHeading");
                    }
                    var turned = await db.ScalarAsync(who, "select inside_turn($1, $2)::text", [lotId, (int)heading], ctx.RequestAborted);
                    cache.Forget($"lot:{lotId}");
                    return Edge.Json(turned);
                }
                case "inside-remove":
                {
                    var removed = JsonNode.Parse(await db.ScalarAsync(who, "select inside_remove($1)::text", [lotId], ctx.RequestAborted) ?? "{}")!.AsObject();
                    await spins.RemoveInsideAsync(removed["gone"]);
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
