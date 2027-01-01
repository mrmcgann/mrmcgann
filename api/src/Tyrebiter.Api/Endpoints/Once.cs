using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A press, done once (migration 176). The website and both apps give each thing they ask us to change a name of its own
/// (Idempotency-Key, as Stripe's API takes one), and send it again themselves when no answer comes back, as happens on a phone
/// going in and out of range: the first one may have been done, and only its answer lost. So the answer to each is kept for a
/// day under that name, and one sent again gets the first one's answer instead of being done twice. What a press makes that
/// matters (a purchase, a bid, a payment, a message) carries its name into the database too, in the same transaction, so
/// even if this server stops between doing it and keeping its answer, it's never made twice (once_claims). Anyone calling our
/// API with their own software can use it the same way.
/// </summary>
internal static partial class Once
{
    public const string Header = "Idempotency-Key";

    /// <summary>One answered from what the first was: said, so software calling us can tell.</summary>
    public const string Replayed = "Idempotent-Replayed";

    /// <summary>More than this sent (a photo, a file) isn't kept by its answer: what it makes is still only made once.</summary>
    private const long MostSent = 128 * 1024;

    /// <summary>A longer answer isn't kept: one sent again is told it's been done.</summary>
    private const int MostKept = 200 * 1024;

    /// <summary>
    /// Never by its answer: signing in (its answers are keys, kept nowhere), what's counted, answers sent a piece at a time, a bid,
    /// whose answer is kept in the bid's own transaction (bid_once()), and what we tell people we don't keep: where their device
    /// is, a title as it's typed, and a description being written for them.
    /// </summary>
    private static readonly PathString[] Never = ["/api/auth", "/api/t", "/api/errors", "/api/ads", "/api/admin/health/ask", "/api/cron", "/api/bid",
        "/api/places", "/api/listings/category", "/api/listings/describe"];

    private static readonly object Secret = new();

    /// <summary>
    /// This answer holds something shown once and kept nowhere (a new key, a code): it isn't kept here either. One sent again is told
    /// it's been done.
    /// </summary>
    public static void HoldsSecret(HttpContext ctx) => ctx.Items[Secret] = true;

    private static readonly object Undone = new();

    /// <summary>
    /// Nothing was done, and the same press is coming again once they've done something else first (shown it's them: Security/Fresh.cs): it
    /// isn't kept, so it's done then.
    /// </summary>
    public static void NotDone(HttpContext ctx) => ctx.Items[Undone] = true;

    public static IApplicationBuilder UseOnce(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        var req = ctx.Request;
        if (HttpMethods.IsGet(req.Method) || HttpMethods.IsHead(req.Method) || HttpMethods.IsOptions(req.Method) || req.Headers[Header].ToString() is not { Length: > 0 } key)
        {
            await next();
            return;
        }
        if (!Name().IsMatch(key))
        {
            await SayAsync(ctx, StatusCodes.Status400BadRequest, AppConfig.Once("bad"), "bad_key");
            return;
        }
        var who = Who(ctx);
        Press.Now = $"{who}:{key}";
        if (Never.Any((p) => req.Path.StartsWithSegments(p)) || !Json(req))
        {
            await next();
            return;
        }
        var what = await WhatAsync(req, ctx.RequestAborted);
        var db = ctx.RequestServices.GetRequiredService<Db>();
        // one still being done, on this server or another: worth a moment's wait, since its answer's the one they want
        JsonObject start;
        for (var tries = 0; ; tries++)
        {
            start = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select once_start($1, $2, $3)::text", [who, key, what]) ?? "{}") as JsonObject ?? [];
            if (start["running"] is null || tries == 12) break;
            await Task.Delay(250, ctx.RequestAborted);
        }
        if (start["running"] is not null)
        {
            ctx.Response.Headers.RetryAfter = "1";
            await SayAsync(ctx, StatusCodes.Status409Conflict, AppConfig.Once("running"), "running");
            return;
        }
        if (start["other"] is not null)
        {
            await SayAsync(ctx, StatusCodes.Status422UnprocessableEntity, AppConfig.Once("other"), "other_request");
            return;
        }
        if ((int?)start["status"] is { } status)
        {
            ctx.Response.Headers[Replayed] = "true";
            if ((string?)start["body"] is not { } body)
            {
                await SayAsync(ctx, StatusCodes.Status409Conflict, AppConfig.Once("done"), "done");
                return;
            }
            Edge.Private(ctx);
            ctx.Response.StatusCode = status;
            ctx.Response.ContentType = "application/json; charset=utf-8";
            // (what we said the first time, as it was said)
            await ctx.Response.Body.WriteAsync(Encoding.UTF8.GetBytes(body), ctx.RequestAborted);
            return;
        }
        await DoAsync(ctx, next, db, who, key);
    });

    /// <summary>Does it, sends the answer, and keeps it. One that failed for our reasons (500 and up), or isn't an answer yet, is forgotten, so the next try does it.</summary>
    private static async Task DoAsync(HttpContext ctx, Func<Task> next, Db db, string who, string key)
    {
        var answer = ctx.Response.Body;
        using var kept = new MemoryStream();
        ctx.Response.Body = kept;
        int? status = null;
        string? body = null;
        try
        {
            await next();
            status = !ctx.Items.ContainsKey(Undone) && ctx.Response.StatusCode is >= 200 and < 500 and not (StatusCodes.Status401Unauthorized or StatusCodes.Status408RequestTimeout or 425 or StatusCodes.Status429TooManyRequests)
                ? ctx.Response.StatusCode : null;
            // (never a cookie's answer, one with a secret in it, or anything that isn't words)
            if (kept.Length <= MostKept && !ctx.Items.ContainsKey(Secret) && !ctx.Response.Headers.ContainsKey("Set-Cookie") && ctx.Response.ContentType?.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) == true)
                body = Encoding.UTF8.GetString(kept.GetBuffer(), 0, (int)kept.Length);
        }
        finally
        {
            ctx.Response.Body = answer;
            try
            {
                await db.ScalarAsync(Caller.Service, "select once_done($1, $2, $3, $4)::text", [who, key, (object?)status ?? DBNull.Value, (object?)body ?? DBNull.Value]);
            }
            catch (NpgsqlException)
            {
                // it stays "being done" for a minute, then the next try does it (what it made is still only made once)
            }
        }
        kept.Position = 0;
        await kept.CopyToAsync(answer, ctx.RequestAborted);
    }

    /// <summary>Whose press it is: the member's, or their software's (by its own token), or nobody's we know.</summary>
    private static string Who(HttpContext ctx)
    {
        if (ctx.User.FindFirst("sub")?.Value is { Length: > 0 } member) return member;
        return ctx.Request.Headers.Authorization.ToString() is { Length: > 0 } token ? "t" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)))[..40] : "anon";
    }

    /// <summary>Nothing sent, or so much JSON at most (and it says how much: one that doesn't is only named, never kept).</summary>
    private static bool Json(HttpRequest req) =>
        req.HttpContext.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == false || req.ContentLength == 0
        || (req.ContentLength <= MostSent && (req.ContentType is null || req.ContentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase)
            || req.ContentType.StartsWith("text/plain", StringComparison.OrdinalIgnoreCase)));

    /// <summary>A fingerprint of what's asked: where, and everything sent.</summary>
    private static async Task<string> WhatAsync(HttpRequest req, CancellationToken ct)
    {
        req.EnableBuffering((int)MostSent);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        hash.AppendData(Encoding.UTF8.GetBytes($"{req.Method} {req.Path}{req.QueryString}\n"));
        var piece = new byte[16 * 1024];
        for (int n; (n = await req.Body.ReadAsync(piece, ct)) > 0;) hash.AppendData(piece, 0, n);
        req.Body.Position = 0;
        return Convert.ToHexStringLower(hash.GetHashAndReset());
    }

    private static Task SayAsync(HttpContext ctx, int status, string error, string code)
    {
        Edge.Private(ctx);
        ctx.Response.StatusCode = status;
        return ctx.Response.WriteAsJsonAsync(new { error, code });
    }

    /// <summary>A bid's own name (bid_once()), without whose it is: the database knows that.</summary>
    public static string? Bid => Press.Now is { } p && p.IndexOf(':', StringComparison.Ordinal) is > 0 and var at ? p[(at + 1)..] : null;

    [GeneratedRegex("^[A-Za-z0-9_-]{8,64}\\z")] private static partial Regex Name();
}
