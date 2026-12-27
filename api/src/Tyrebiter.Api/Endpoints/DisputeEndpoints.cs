using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Dispute reports (migration 96), the reference site's way: the buyer of a purchase files one when they and the seller can't
/// sort a problem out (GET /api/purchases/{id}/dispute: dispute_reasons(), each reason with why it can't be chosen yet;
/// POST /api/disputes: dispute_open(), with up to 5 pictures); both of them see it and add to it, the buyer closes it
/// once it's sorted out (GET and POST /api/disputes/{id}: dispute_view(), dispute_add(), dispute_sorted()); and a picture
/// is read only by the two of them and our team (GET /api/disputes/{id}/pictures/{picture}: dispute_picture()). Each runs
/// as the member, so the database decides who may; pictures are checked and stripped of everything but the picture
/// (ImageMetadata.Strip) and kept in the database, never in the public media bucket.
/// </summary>
public static class DisputeEndpoints
{
    public static void MapDisputeEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/purchases/{id:guid}/dispute", Reasons);
        app.MapPost("/api/disputes", Open).RequireRateLimiting("member");
        app.MapGet("/api/disputes/{id:long}", View);
        app.MapPost("/api/disputes/{id:long}", Change).RequireRateLimiting("member");
        app.MapGet("/api/disputes/{id:long}/pictures/{picture:long}", Picture);
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Disputes");

    private static IResult Refused(HttpContext ctx, PostgresException e) =>
        Members.Fail(Members.Friendly(e, Log(ctx)), e.MessageText.StartsWith("not_found", StringComparison.Ordinal) ? 404 : 400);

    /// <summary>GET: the buyer's form for a purchase (its reasons, a report already open), or "not found".</summary>
    internal static async Task<IResult> Reasons(Guid id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Disputes.Words("logIn"));
        var json = await db.ScalarAsync(who, "select dispute_reasons($1)::text", [id], ctx.RequestAborted);
        return json is null or "null" ? Members.Fail(Disputes.Words("noPurchase"), 404) : Edge.Json(json);
    }

    /// <summary>GET: one report as the member (or our team) sees it, or "not found".</summary>
    internal static async Task<IResult> View(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Disputes.Words("logIn"));
        var json = await db.ScalarAsync(who, "select dispute_view($1)::text", [id], ctx.RequestAborted);
        return json is null or "null" ? Members.Fail(Disputes.Words("notFound"), 404) : Edge.Json(json);
    }

    /// <summary>GET: one picture on a report, for the two of them and our team; never kept by a browser or the edge.</summary>
    internal static async Task<IResult> Picture(long id, long picture, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        ctx.Response.Headers.CacheControl = "private, no-store";
        if (ctx.Member() is not { } who) return Members.SignInFirst(Disputes.Words("logIn"));
        var json = await db.ScalarAsync(who, "select dispute_picture($1)::text", [picture], ctx.RequestAborted);
        if (JsonNode.Parse(json ?? "null") is not JsonObject p || Js.String(p["type"]) is not ("image/jpeg" or "image/png" or "image/webp") || p["data"] is null)
            return Members.Fail(Disputes.Words("notFound"), 404);
        // the picture must be on this report (a link names both)
        var on = await db.ScalarAsync(Caller.Service, "select dispute_id from trade_dispute_pictures where id = $1", [picture], ctx.RequestAborted);
        if (on != id.ToString(System.Globalization.CultureInfo.InvariantCulture)) return Members.Fail(Disputes.Words("notFound"), 404);
        ctx.Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
        ctx.Response.Headers.ContentDisposition = "inline";
        return Results.Bytes(Convert.FromBase64String(Js.String(p["data"])), Js.String(p["type"]));
    }

    /// <summary>What a member sent: its fields and its pictures (form data), or a JSON body without pictures.</summary>
    private sealed record Sent(Dictionary<string, string> Fields, List<(byte[] Bytes, string Type, long Width, long Height)> Pictures, string? Problem);

    private static async Task<Sent> ReadAsync(HttpContext ctx)
    {
        var max = Disputes.Limits;
        var fields = new Dictionary<string, string>(StringComparer.Ordinal);
        var pictures = new List<(byte[], string, long, long)>();
        if (!ctx.Request.HasFormContentType)
        {
            var b = await Body.ReadAsync(ctx);
            foreach (var key in new[] { "invoiceId", "reason", "body", "op" })
                if (b.Has(key) && b[key] is not null) fields[key] = Js.String(b[key]);
            return new(fields, pictures, null);
        }
        // the pictures and the words: up to 5 pictures of 2 MB, and a little over for the rest
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = max.Pictures * max.PictureBytes + (1 << 20);
        IFormCollection form;
        try
        {
            form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
        }
        catch (BadHttpRequestException e) when (e.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return new(fields, pictures, Disputes.Words("tooBig"));
        }
        catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
        {
            return new(fields, pictures, Disputes.Words("choose"));
        }
        foreach (var key in new[] { "invoiceId", "reason", "body", "op" })
            if (form.TryGetValue(key, out var v)) fields[key] = v.ToString();
        var files = form.Files.GetFiles("picture");
        if (files.Count > max.Pictures) return new(fields, pictures, Disputes.Words("pictureCount"));
        foreach (var file in files)
        {
            if (file.Length > max.PictureBytes) return new(fields, pictures, Disputes.Words("pictureBig"));
            byte[] raw;
            using (var ms = new MemoryStream())
            {
                await file.CopyToAsync(ms, ctx.RequestAborted);
                raw = ms.ToArray();
            }
            // a picture, and only the picture: no place it was taken, no camera, nothing after it
            if (ImageMetadata.Strip(raw) is not { } clean || Stores.ImageInfo(clean.Bytes) is not { Kind: "jpeg" or "png" or "webp" } info)
                return new(fields, pictures, Disputes.Words("pictureType"));
            if (clean.Bytes.Length > max.PictureBytes) return new(fields, pictures, Disputes.Words("pictureBig"));
            pictures.Add((clean.Bytes, ImageMetadata.ContentType(clean.Kind), info.Width, info.Height));
        }
        return new(fields, pictures, null);
    }

    /// <summary>Each picture with what was just said; the first that can't be kept says why.</summary>
    private static async Task<string?> AddPicturesAsync(HttpContext ctx, Db db, Caller who, long message, Sent sent)
    {
        foreach (var (bytes, type, width, height) in sent.Pictures)
        {
            try
            {
                await db.ScalarAsync(who, "select dispute_picture_add($1, $2, $3, $4::int, $5::int)::text", [message, bytes, type, (int)width, (int)height], ctx.RequestAborted);
            }
            catch (PostgresException e)
            {
                return Members.Friendly(e, Log(ctx));
            }
        }
        return null;
    }

    /// <summary>POST (form data: invoiceId, reason, body, picture…): the buyer files a report; the seller and our team hear.</summary>
    internal static async Task<IResult> Open(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Disputes.Words("logIn"));
        if (!await limits.AllowAsync($"disputes:{who.UserId}", 30, 3600)) return Members.Fail(Disputes.Words("tooMany"), 429);
        var sent = await ReadAsync(ctx);
        if (sent.Problem is not null) return Members.Fail(sent.Problem);
        if (!Guid.TryParse(sent.Fields.GetValueOrDefault("invoiceId"), out var invoice)) return Members.Fail(Disputes.Words("noPurchase"), 404);
        JsonObject made;
        try
        {
            made = JsonNode.Parse(await db.ScalarAsync(who, "select dispute_open($1, $2, $3)::text",
                [invoice, sent.Fields.GetValueOrDefault("reason") ?? "", sent.Fields.GetValueOrDefault("body") ?? ""], ctx.RequestAborted) ?? "null") as JsonObject ?? [];
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
        var id = Js.Id(Js.Number(made["id"]));
        var said = Js.Id(Js.Number(made["message"]));
        var pictures = said is { } m ? await AddPicturesAsync(ctx, db, who, m, sent) : null;
        outbox.Kick(ctx);
        return Results.Json(new { ok = true, id, pictures });
    }

    /// <summary>POST { op: "add", body, picture… } adds to an open report (either side); { op: "sorted" } is the buyer closing it.</summary>
    internal static async Task<IResult> Change(long id, HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Disputes.Words("logIn"));
        if (!await limits.AllowAsync($"disputes:{who.UserId}", 30, 3600)) return Members.Fail(Disputes.Words("tooMany"), 429);
        var sent = await ReadAsync(ctx);
        if (sent.Problem is not null) return Members.Fail(sent.Problem);
        try
        {
            switch (sent.Fields.GetValueOrDefault("op"))
            {
                case "add":
                {
                    var message = Js.Id(Js.StringToNumber(await db.ScalarAsync(who, "select dispute_add($1, $2)::text", [id, sent.Fields.GetValueOrDefault("body") ?? ""], ctx.RequestAborted) ?? ""));
                    var pictures = message is { } m ? await AddPicturesAsync(ctx, db, who, m, sent) : null;
                    outbox.Kick(ctx);
                    return Results.Json(new { ok = true, message, pictures });
                }
                case "sorted":
                {
                    var closed = await db.ScalarAsync(who, "select dispute_sorted($1)::text", [id], ctx.RequestAborted) == "true";
                    outbox.Kick(ctx);
                    return Results.Json(new { ok = true, closed });
                }
                default:
                    return Members.Fail(Disputes.Words("choose"));
            }
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }
}
