using System.Security;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// POST /api/oncall/reply: a reply to an on-call text (register section 58). Twilio hands it over (the on-call number's
/// "A message comes in" webhook, set to the site's address for this route), and its X-Twilio-Signature is checked against
/// that address and every parameter Twilio sent, with the account's auth token (TwilioSignature). Then oncall_text_reply()
/// (migration 103) says who it's from (someone on the team, by their checked mobile), what it does (the problem's code
/// in it is "I'm on it") and what to text back, which goes back to Twilio as TwiML; someone who isn't on the team gets no
/// answer. A request that's ours but doesn't add up (our account's id, a signature that doesn't match: the token or the
/// address is wrong) is turned away and marked for Site health. Never kept by Fastly; 16 KB at most; 60 an hour from any
/// one number. Not set up here (no on-call number, or no account and token to check with): not found.
/// </summary>
public static class OnCallReplyEndpoints
{
    private const int MaxBytes = 16 * 1024;
    // when this instance last marked a reply turned away (Environment.TickCount64): once a minute is enough for Site health,
    // so a flood of requests that only look like ours never becomes a flood of writes
    private static long lastRefused = long.MinValue / 2;

    public static void MapOnCallReplyEndpoints(this IEndpointRouteBuilder app) => app.MapPost("/api/oncall/reply", Reply);

    internal static async Task<IResult> Reply(HttpContext ctx, Db db, MessageOptions messages, IOptions<SiteOptions> site, Limits limits)
    {
        Edge.Private(ctx);
        if (!messages.RepliesReady) return Results.NotFound();
        if (ctx.Request.ContentLength > MaxBytes) return Results.StatusCode(413);
        if (!ctx.Request.HasFormContentType) return Results.StatusCode(415);
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = MaxBytes;
        IFormCollection form;
        try
        {
            form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
        }
        catch (BadHttpRequestException e) when (e.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return Results.StatusCode(413);
        }
        catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
        {
            return Results.StatusCode(400);
        }
        // the address Twilio called, as it's set there: the site's own, this route, and any query
        var url = site.Value.SiteUrl.TrimEnd('/') + ctx.Request.Path + ctx.Request.QueryString;
        var signature = ctx.Request.Headers["X-Twilio-Signature"].ToString();
        var ours = form["AccountSid"].ToString() == messages.TwilioAccountSid;
        if (!ours || !TwilioSignature.Valid(url, form, messages.TwilioAuthToken, signature))
        {
            if (ours && signature.Length > 0 && MarkRefusedNow()) await db.ScalarAsync(Caller.Service, "select oncall_reply_refused()::text", [], ctx.RequestAborted);
            return Results.StatusCode(403);
        }
        var from = form["From"].ToString();
        if (!await limits.AllowAsync("oncall-reply:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(from)))[..16], 60, 3600)) return Twiml(null);
        var p = new JsonObject
        {
            ["sid"] = form["MessageSid"].ToString(),
            ["from"] = from,
            ["body"] = form["Body"].ToString(),
            ["optout"] = form["OptOutType"].ToString(),
        };
        var answer = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select oncall_text_reply($1::jsonb)::text", [Db.Json(p.ToJsonString())], ctx.RequestAborted) ?? "{}") as JsonObject;
        return Twiml(answer?["reply"] is JsonValue reply && reply.GetValueKind() == System.Text.Json.JsonValueKind.String ? (string?)reply : null);
    }

    private static bool MarkRefusedNow()
    {
        var now = Environment.TickCount64;
        var last = Interlocked.Read(ref lastRefused);
        return now - last >= 60_000 && Interlocked.CompareExchange(ref lastRefused, now, last) == last;
    }

    /// <summary>What Twilio texts back: the words, or nothing.</summary>
    internal static IResult Twiml(string? reply) => Results.Text(
        reply is null ? "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response/>"
            : $"<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response><Message>{SecurityElement.Escape(reply)}</Message></Response>",
        "text/xml; charset=utf-8");
}
