using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The outside watcher's secret (Watch__Secret: Secret Manager's watch-secret, which Terraform makes, and the same in
/// GitHub's secrets as WATCH_SECRET). 32 characters at least; unset or "none" is no watcher.
/// </summary>
public sealed class WatchOptions
{
    public string Secret { get; set; } = "";

    public bool Ready => Secret.Length >= 32;
}

/// <summary>
/// POST /api/watcher: an outside watcher checks in (scripts/watch.mjs, which GitHub runs every 5 minutes at best, and watcher/worker.ts, every
/// minute at Cloudflare: neither's in Google Cloud; register sections 57 and 133). With "Authorization: Bearer &lt;Watch:Secret&gt;" (compared in constant time), what it saw
/// and the round it's on (or the last one) are kept as Site health's mark 'watcher', and the copy of the rota comes back
/// (watch_check_in(), migration 180), with the API's Twilio sender (its account, and the on-call number its texts can be
/// replied to from, else its Messaging Service; never a key or a token: the watcher has its own key). Never kept by Fastly; 120 an hour; 16 KB at most. No secret here: not found.
/// </summary>
public static class WatchEndpoints
{
    private const int MaxBytes = 16 * 1024;

    public static void MapWatchEndpoints(this IEndpointRouteBuilder app) => app.MapPost("/api/watcher", CheckIn);

    private static bool Same(string a, string b) => CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    internal static async Task<IResult> CheckIn(HttpContext ctx, Db db, IOptions<WatchOptions> options, MessageOptions messages, Limits limits)
    {
        Edge.Private(ctx);
        var o = options.Value;
        if (!o.Ready) return Results.NotFound();
        if (!Same(ctx.Request.Headers.Authorization.ToString(), $"Bearer {o.Secret}"))
        {
            ctx.Response.Headers.WWWAuthenticate = "Bearer";
            return Results.StatusCode(401);
        }
        if (ctx.Request.ContentLength > MaxBytes) return Results.StatusCode(413);
        if (!await limits.AllowAsync("watch", 120, 3600)) return Results.StatusCode(429);
        var body = await Body.ReadAsync(ctx, MaxBytes);
        var copy = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select watch_check_in($1::jsonb)::text", [Db.Json(body.Root.ToJsonString())], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        // the on-call number when there is one (so its texts can be replied to: the watcher reads the replies from Twilio
        // itself), else the usual sender
        var number = messages.OnCallNumber;
        var service = number.Length == 0 && messages.TwilioMessagingServiceSid.Length > 0;
        copy["sms"] = messages.TwilioAccountSid.Length > 0 && (number.Length > 0 || service || messages.TwilioFrom.Length > 0)
            ? new JsonObject
            {
                ["account"] = messages.TwilioAccountSid,
                ["service"] = service ? messages.TwilioMessagingServiceSid : null,
                ["from"] = number.Length > 0 ? number : service ? null : messages.TwilioFrom,
                ["replies"] = number.Length > 0,
            }
            : null;
        return Edge.Json(copy.ToJsonString());
    }
}
