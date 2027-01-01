using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Team log-ins (migration 80; the reference site's dealer tool users, eBay's Team access): a business's staff work on its dealer
/// dashboard with log-ins of their own, each with a role (manager, sales or stock; the owner has everything). The
/// database decides everything, as the member asking:
///  - GET /api/dealer/access: who they are to a business (its owner, or on its team), its name, and what their role
///    allows (dealer_access()). No business is 404.
///  - GET /api/dealer/team: the team (dealer_team()): everyone on it, and for the owner and managers the invitations
///    waiting, everyone's email and the activity list.
///  - POST /api/dealer/team { op }: "invite" { email, role }, "role" { id, role }, "remove" { id }, "again" { id },
///    "cancel" { id } (the owner's and managers'), and "leave" (anyone on the team).
///  - GET /api/account/teams: their own: the invitations sent to the email they log in with, and the team they're on.
///  - POST /api/account/teams { id, accept } (an invitation answered), or { op: "leave" }.
/// A role that doesn't include what was asked is 403, in words.
/// </summary>
public static class TeamEndpoints
{
    private const string SignIn = "Log in to see your business's team.";

    public static void MapTeamEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/access", Access).RequireRateLimiting("member");
        app.MapGet("/api/dealer/team", Team).RequireRateLimiting("member");
        app.MapPost("/api/dealer/team", Change).RequireRateLimiting("member");
        app.MapGet("/api/account/teams", Mine).RequireRateLimiting("member");
        app.MapPost("/api/account/teams", Answer).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Team");

    /// <summary>How a refusal is answered: no business is 404, a role that doesn't include it 403, anything else 400.</summary>
    internal static int Status(PostgresException e) =>
        e.MessageText.Contains("no_store", StringComparison.Ordinal) ? 404 : e.MessageText.Contains("dealer_right", StringComparison.Ordinal) ? 403 : 400;

    /// <summary>A refusal in words, with its status.</summary>
    internal static IResult Refused(HttpContext ctx, PostgresException e) => Members.Fail(Members.Friendly(e, Log(ctx)), Status(e));

    /// <summary>
    /// Whether the member's role on a business allows a part of it (dealer_need(right)): the business's id and name, its
    /// owner (whose listings these are), their role and rights; or the refusal to answer with.
    /// </summary>
    internal static async Task<(JsonObject? Access, IResult? Refusal)> NeedAsync(HttpContext ctx, Db db, Caller who, string right)
    {
        try
        {
            return (JsonNode.Parse(await db.ScalarAsync(who, "select dealer_need($1)::text", [right], ctx.RequestAborted) ?? "null") as JsonObject, null);
        }
        catch (PostgresException e)
        {
            return (null, Refused(ctx, e));
        }
    }

    private static async Task<IResult> Read(HttpContext ctx, Db db, string sql)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, sql, [], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET: dealer_access().</summary>
    internal static Task<IResult> Access(HttpContext ctx, Db db) => Read(ctx, db, "select dealer_access()::text");

    /// <summary>GET: dealer_team().</summary>
    internal static Task<IResult> Team(HttpContext ctx, Db db) => Read(ctx, db, "select dealer_team()::text");

    /// <summary>GET: team_invites(), the member's own.</summary>
    internal static Task<IResult> Mine(HttpContext ctx, Db db) => Read(ctx, db, "select team_invites()::text");

    /// <summary>A whole, positive number as sent (an invitation's or a place's id), else null.</summary>
    private static long? Id(Body b)
    {
        var n = b.Number("id");
        return double.IsFinite(n) && n == Math.Floor(n) && n is >= 1 and <= long.MaxValue ? (long)n : null;
    }

    /// <summary>POST { op }: the team changed by its owner or a manager, or left.</summary>
    internal static async Task<IResult> Change(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var op = b.Text("op") ?? "";
        try
        {
            string? answer;
            switch (op)
            {
                case "invite":
                    if (await Fresh.FirstAsync(ctx) is { } first) return first;
                    if (!await limits.AllowAsync($"team-invite:{who.UserId}", 30, 3600)) return Members.Fail("Too many invitations in an hour. Try again soon.", 429);
                    answer = await db.ScalarAsync(who, "select dealer_team_invite($1, $2)::text",
                        [Js.Slice(b.TextOrEmpty("email"), 300), Js.Slice(b.TextOrEmpty("role"), 20)], ctx.RequestAborted);
                    break;
                case "role" or "remove" or "again" or "cancel":
                    if (Id(b) is not { } id) return Members.Fail("Choose who on the team.");
                    // (more than they could do before; taking somebody off is never held up)
                    if (op == "role" && await Fresh.FirstAsync(ctx) is { } check) return check;
                    answer = await db.ScalarAsync(who, "select dealer_team_change($1, $2, $3)::text",
                        [id, op, op == "role" ? Js.Slice(b.TextOrEmpty("role"), 20) : null], ctx.RequestAborted);
                    break;
                case "leave":
                    answer = await db.ScalarAsync(who, "select dealer_team_leave()::text", [], ctx.RequestAborted);
                    break;
                default:
                    return Members.Fail("Unknown request.");
            }
            if (op != "cancel") outbox.Kick(ctx);
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>POST { id, accept } (an invitation answered) or { op: "leave" }: the member's own.</summary>
    internal static async Task<IResult> Answer(HttpContext ctx, Db db, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            string? answer;
            if (b.Text("op") == "leave") answer = await db.ScalarAsync(who, "select dealer_team_leave()::text", [], ctx.RequestAborted);
            else
            {
                if (Id(b) is not { } id) return Members.Fail("Choose the invitation.");
                if (b["accept"] is not JsonValue a || a.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False)) return Members.Fail("Accept or decline it.");
                answer = await db.ScalarAsync(who, "select team_invite_answer($1, $2)::text", [id, a.GetValueKind() == JsonValueKind.True], ctx.RequestAborted);
            }
            outbox.Kick(ctx);
            return Edge.Json(answer);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }
}
