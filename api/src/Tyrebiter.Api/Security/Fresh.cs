using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Security;

/// <summary>
/// Another check, before what somebody who'd got into an account would do first: change how it's logged in to, where its money goes,
/// who can act for it, or close it. Being logged in isn't enough for any of those: they have to have shown it's them in this session in
/// the last quarter of an hour, with a passkey, their authenticator app or a code. Until then the answer is 403 "fresh", and nothing's
/// been done; the website and both apps ask for the check (/api/auth/fresh) and send the same press again by themselves.
/// <para>And each of those, once it's done, is told to the member by email with a way to say it wasn't them (<see cref="ToldAsync"/>).</para>
/// </summary>
public static class Fresh
{
    /// <summary>Null to go ahead, or the answer to give. `app`: what to say to an application a member allowed, which can't be asked to show who it is.</summary>
    public static async Task<IResult?> FirstAsync(HttpContext ctx, string? app = null)
    {
        // (while Supabase signs members in there's nothing to ask: our own takes over before anything's live)
        if (ctx.RequestServices.GetService<ISignIn>() is not OwnSignIn own) return null;
        if (ctx.Member() is not { UserId: { } user } who) return Members.SignInFirst();
        if (who.Via is not null) return Results.Json(new { error = app ?? "That can only be changed on Tyrebiter itself.", code = "on_tyrebiter" }, statusCode: StatusCodes.Status403Forbidden);
        if (Guid.TryParse(ctx.User.FindFirst("session_id")?.Value, out var session) && await own.IsFreshAsync(user, session, ctx.RequestAborted)) return null;
        // (not done, so the same press under the same name is done next time)
        Once.NotDone(ctx);
        Early.Journeys.AskedFirst();
        return Results.Json(new { error = AuthWords.Word("freshFirst"), code = "fresh" }, statusCode: StatusCodes.Status403Forbidden);
    }

    /// <summary>
    /// It's been done: kept, and the member told. `kind` and `word` are the change's (signin.changes, AUTH_MAIL). Never stops what was done:
    /// one that couldn't be told is Site health's to know about. `was`: what it was before, for "This wasn't me" to put back (kept a month).
    /// </summary>
    public static async Task ToldAsync(HttpContext ctx, string kind, string word, string what, Dictionary<string, string>? blanks = null, Guid? of = null, System.Text.Json.Nodes.JsonNode? was = null)
    {
        if (ctx.RequestServices.GetService<ISignIn>() is not OwnSignIn own || (of ?? ctx.Member()?.UserId) is not { } user) return;
        try
        {
            if (await own.EmailOfAsync(user) is { } to) await own.ChangedAsync(user, to, kind, word, AuthEndpoints.Call(ctx), default, what, blanks, was is null ? null : new System.Text.Json.Nodes.JsonObject { ["old"] = was }, money: true);
        }
        catch (Exception e) when (e is NpgsqlException or DbBusyException)
        {
            ErrorReports.Later(new ErrorReport("server", "A change to an account wasn't told to its member", $"{kind}: {e.Message}", e.StackTrace, null, "security"));
        }
    }
}
