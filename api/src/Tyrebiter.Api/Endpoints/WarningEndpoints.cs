using Npgsql;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A message that reads like a known scam (migration 186; register section 135): the database reads each one as it's written, and whoever it was
/// written to sees a warning beside it, with what to do (src/lib/scamWords.ts). The warning comes with the message, wherever that's read
/// (<c>warning</c>: its number, what it reads like, and whether they've reported it). What they say about it, as the member asking:
///  - GET /api/messages/warnings/{id}: one by itself (an email to a seller links to it): who wrote it, about which listing, and what's been said.
///  - POST /api/messages/warnings/{id} { op: "fine" } or { op: "report" }: it's fine (that person's messages don't say the same again), or our team
///    looks at whoever wrote it. Either answers as GET does.
/// Only ever whoever it was written to, or for a business whoever on its team answers people; whoever wrote it never hears of any of it.
/// </summary>
public static class WarningEndpoints
{
    private const string SignIn = "Log in to see the message.";
    private const string NotThere = "We couldn't find that message.";

    public static void MapWarningEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/messages/warnings/{id:long}", One).RequireRateLimiting("member");
        app.MapPost("/api/messages/warnings/{id:long}", Say).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Warnings");

    /// <summary>GET: one of theirs.</summary>
    internal static async Task<IResult> One(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var json = await db.ScalarAsync(who, "select message_warning($1)::text", [id], ctx.RequestAborted);
        return json is null ? Members.Fail(NotThere, 404) : Edge.Json(json);
    }

    /// <summary>POST: what they say about it.</summary>
    internal static async Task<IResult> Say(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var body = await Body.ReadAsync(ctx);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select message_warning_done($1, $2)::text", [id, body.Text("op")], ctx.RequestAborted) ?? "null");
        }
        catch (PostgresException e)
        {
            var words = Members.Friendly(e, Log(ctx));
            return Members.Fail(words, e.MessageText.StartsWith("message_warning:we couldn't find", StringComparison.Ordinal) ? 404 : 400);
        }
    }
}
