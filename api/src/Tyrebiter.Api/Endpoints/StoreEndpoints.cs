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
/// Stores (migration 49; src/app/api/stores): a business sets up its store page, uploads its logo and banner, pays for
/// it by the month and cancels; and the ID check a store needs (src/app/api/identity: Stripe Identity, a live photo of
/// the member's own driver licence or passport, the name and date of birth checked against their details). The store's
/// monthly tax invoice comes with the other PDFs.
/// </summary>
public static partial class StoreEndpoints
{
    public const string ImageFolder = "store-images";
    private const long MaxImageBytes = 1024 * 1024;
    private const int YearSeconds = 31536000;
    private static readonly string[] Pictures = ["logo_path", "banner_path"];

    public static void MapStoreEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/stores", Save).RequireRateLimiting("member");
        app.MapPost("/api/stores/image", Image).RequireRateLimiting("member");
        app.MapPost("/api/stores/subscribe", Subscribe).RequireRateLimiting("member");
        app.MapPost("/api/stores/cancel", Cancel).RequireRateLimiting("member");
        app.MapPost("/api/identity/start", IdentityStart).RequireRateLimiting("member");
        app.MapPost("/api/identity/refresh", IdentityRefresh).RequireRateLimiting("member");
    }

    private static bool IsText(JsonNode? v, out string text)
    {
        text = v is JsonValue s && s.GetValueKind() == JsonValueKind.String ? s.GetValue<string>() : "";
        return v is JsonValue t && t.GetValueKind() == JsonValueKind.String;
    }

    /// <summary>POST the store's details: checked here and again by store_save(), which decides who may have a store.</summary>
    internal static async Task<IResult> Save(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"store:{who.UserId}", 30, 3600)) return Members.Fail("Too many changes. Try again in a while.", 429);
        if (Stores.StoreProblem(b.Root) is { } problem) return Members.Fail(problem);
        var clean = new JsonObject
        {
            ["slug"] = Stores.Lower(Js.Trim(Js.String(b["slug"]))), ["name"] = Js.Trim(Js.String(b["name"])),
            ["tagline"] = b["tagline"]?.DeepClone(), ["about"] = b["about"]?.DeepClone(), ["colour"] = b["colour"]?.DeepClone(),
            ["phone"] = b["phone"]?.DeepClone(), ["website"] = b["website"]?.DeepClone(), ["suburb"] = b["suburb"]?.DeepClone(), ["state"] = b["state"]?.DeepClone(),
            ["dealer_licence"] = b["dealer_licence"]?.DeepClone(), ["dealer_licence_state"] = b["dealer_licence_state"]?.DeepClone(),
        };
        // pictures only from our own upload (the path it gave back), or none
        var mine = $"{who.UserId}/";
        foreach (var k in Pictures)
        {
            if (!b.Has(k)) continue;
            var isText = IsText(b[k], out var v);
            if (b[k] is null || (isText && v.Length == 0)) clean[k] = "";
            else if (isText && v.StartsWith(mine, StringComparison.Ordinal) && PictureName().IsMatch(v[mine.Length..])) clean[k] = v;
        }
        try
        {
            var id = await db.ScalarAsync(who, "select store_save(p => $1)::text", [Db.Json(clean.ToJsonString())]);
            return Edge.Json($"{{\"ok\":true,\"id\":{id ?? "null"}}}");
        }
        catch (PostgresException e)
        {
            return Members.Fail(Stores.StoreError(e.MessageText));
        }
    }

    /// <summary>
    /// POST (form data: kind "logo" or "banner", file): a JPEG, PNG or WebP of 1 MB or less, big enough for its place,
    /// everything but the picture removed, stored under a new name. The store is saved separately with the path.
    /// </summary>
    internal static async Task<IResult> Image(HttpContext ctx, Limits limits, IMediaStore media)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"store-image:{who.UserId}", 30, 3600)) return Members.Fail("Too many uploads. Try again in a while.", 429);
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
        var kind = form is not null && form.TryGetValue("kind", out var k) ? k.FirstOrDefault() ?? "" : "";
        var file = form?.Files.GetFile("file");
        if (kind is not ("logo" or "banner") || file is null) return Members.Fail("Choose an image.");
        if (file.Length > MaxImageBytes) return Members.Fail("The image must be 1 MB or less. Save it smaller, or as a JPEG or WebP.");
        byte[] bytes;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            bytes = ms.ToArray();
        }
        var info = Stores.ImageInfo(bytes);
        if (info is null || info.Kind == "gif") return Members.Fail("Use a JPEG, PNG or WebP image.");
        if (kind == "logo" && (info.Width < 120 || info.Height < 120)) return Members.Fail("The logo needs to be at least 120 × 120.");
        if (kind == "banner" && (info.Width < 960 || info.Width < info.Height * 2))
            return Members.Fail("The banner needs to be wide: at least 960 pixels across, and twice as wide as it is tall.");
        if (ImageMetadata.Strip(bytes) is not { } clean) return Members.Fail("We couldn't read that image. Save it again and try again.");
        var path = $"{who.UserId}/{kind}-{Guid.NewGuid()}.{Stores.ImageExt(info.Kind)}";
        if (!await media.PutAsync(ImageFolder, path, clean.Bytes, Stores.ImageMime(info.Kind), YearSeconds)) return Members.Fail("Couldn't store the image. Please try again.");
        return Results.Json(new { ok = true, path, width = info.Width, height = info.Height });
    }

    /// <summary>POST {} starts paying by the month (Stripe's page, or test mode); POST { sessionId } confirms it on the way back.</summary>
    internal static async Task<IResult> Subscribe(HttpContext ctx, Limits limits, StoreBilling billing)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"store-pay:{who.UserId}", 20, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        if (b.Truthy("sessionId")) return Results.Json(new { ok = await billing.ConfirmAsync(Js.String(b["sessionId"]), who.UserId!.Value) });
        var r = await billing.StartAsync(who.UserId!.Value, who.Email);
        if (r.Error is not null) return Members.Fail(r.Error);
        return r.Url is not null ? Results.Json(new { url = r.Url }) : Results.Json(new { live = true });
    }

    /// <summary>The owner stops paying: it stays up until the end of the month paid for.</summary>
    internal static async Task<IResult> Cancel(HttpContext ctx, StoreBilling billing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var (until, error) = await billing.CancelAsync(who.UserId!.Value);
        return error is not null ? Members.Fail(error) : Results.Json(new { ok = true, until });
    }

    /// <summary>
    /// POST { returnTo? }: starts an ID check on Stripe's page (or, in test mode without Stripe, passes it). A flood of
    /// them is a sign of someone testing stolen documents, and each costs money: six a day.
    /// </summary>
    internal static async Task<IResult> IdentityStart(HttpContext ctx, Db db, Limits limits, IPayments payments, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var back = IsText(b["returnTo"], out var to) && to.StartsWith('/') && !to.StartsWith("//", StringComparison.Ordinal) ? to : "/join?step=5&identity=return";
        if (ctx.Member() is not { } who || JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null") is not JsonObject profile) return Members.SignInFirst();
        if (!Js.Truthy(profile["details_done"])) return Members.Fail("Add your details first.");
        if (!await limits.AllowAsync($"identity:{who.UserId}", 6, 86400)) return Members.Fail("Too many ID checks today. Try again tomorrow, or call us.", 429);
        if (!payments.Ready)
        {
            if (!site.Value.TestMode) return Members.Fail("ID checks aren't set up yet.");
            await db.ScalarAsync(Caller.Service, "update profiles set id_status = 'verified' where id = $1", [who.UserId]);
            return Results.Json(new { test = true });
        }
        var email = string.IsNullOrEmpty(who.Email) ? (Js.Truthy(profile["email"]) ? Js.String(profile["email"]) : "") : who.Email;
        var s = await payments.IdentityStartAsync(email, who.UserId!.Value, $"{site.Value.SiteUrl}{back}");
        await db.ScalarAsync(Caller.Service, "update profiles set id_status = 'pending', id_session_id = $2 where id = $1", [who.UserId, s.Id]);
        return Results.Json(new { url = s.Url });
    }

    /// <summary>POST: the ID check's result now (read from Stripe), or what's on the member's account.</summary>
    internal static async Task<IResult> IdentityRefresh(HttpContext ctx, Db db, IPayments payments)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who || JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null") is not JsonObject profile) return Members.SignInFirst();
        var kept = profile["id_status"]?.DeepClone();
        var status = Js.Truthy(profile["id_session_id"]) ? await StripeWebhook.SyncIdentityAsync(db, payments, Js.String(profile["id_session_id"])) : null;
        return Results.Json(new JsonObject { ["status"] = string.IsNullOrEmpty(status) ? kept : status });
    }

    [GeneratedRegex(@"^(logo|banner)-[0-9a-f-]{36}\.(jpg|png|webp)\z")] private static partial Regex PictureName();
}
