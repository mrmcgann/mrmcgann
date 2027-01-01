using System.Security.Claims;
using System.Text.RegularExpressions;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>The signed-in member behind a request, from their token.</summary>
public static partial class Members
{
    public static Caller? Member(this HttpContext ctx)
    {
        var user = ctx.User;
        if (user.Identity?.IsAuthenticated != true) return null;
        // an application a member allowed (the API for businesses, migration 140) calls as them, with its name ("via")
        return Guid.TryParse(user.FindFirstValue("sub"), out var id)
            ? Caller.Member(id, user.FindFirstValue("aal") ?? "aal1", user.FindFirstValue("email")) with
            {
                Via = user.FindFirstValue("via"),
                Session = Guid.TryParse(user.FindFirstValue("session_id"), out var session) ? session : null,
            }
            : null;
    }

    /// <summary>
    /// The address they log in with. A pass of ours doesn't have it in it: an old one, out of a copy of somebody's browser, would say who they are for
    /// good. (Supabase's do, until our own takes over.)
    /// </summary>
    public static async Task<string?> EmailAsync(this Caller who, Db db, CancellationToken ct = default) =>
        who.Email ?? (who.UserId is { } id ? await db.ScalarAsync(Caller.Service, "select signin.account_email($1)", [id], ct) : null);

    public static IResult SignInFirst(string message = "Log in first.") => Results.Json(new { error = message }, statusCode: 401);

    /// <summary>
    /// Where a member's request came from, for the record of what they chose (email_consents, migration 135): "ios" (the
    /// iPhone app's own networking), "android" (the Android app's), else "website".
    /// </summary>
    public static string Via(HttpContext ctx)
    {
        var ua = ctx.Request.Headers.UserAgent.ToString();
        if (ua.Contains("CFNetwork", StringComparison.OrdinalIgnoreCase)) return "ios";
        return ua.Contains("okhttp", StringComparison.OrdinalIgnoreCase) || ua.Contains("Dalvik", StringComparison.OrdinalIgnoreCase) ? "android" : "website";
    }

    /// <summary>Via() in the record's words: "on the website", "in the iPhone app", "in the Android app".</summary>
    public static string ViaWords(string via) => via switch { "ios" => "in the iPhone app", "android" => "in the Android app", _ => "on the website" };

    // what's said when it was us that couldn't ("We couldn't save that. Try again."), or Stripe, and nothing they did or gave us
    [GeneratedRegex("^(We couldn't (?!find |read |check |send a code to that number)|Stripe didn't start )")] private static partial Regex OurDoing();

    public static IResult Fail(string message, int status = 400)
    {
        if (OurDoing().IsMatch(message)) Early.Journeys.Faulty();
        return Results.Json(new { error = message }, statusCode: status);
    }

    /// <summary>A refusal that has words of its own rather than friendly()'s: a fault of ours is still noticed, and never said to be anything they did.</summary>
    public static IResult Fail(PostgresException e, string words, int status = 400)
    {
        var (text, ours) = Noticed(e, ErrorReports.Log);
        return ours ? Fail(text) : Fail(words, status);
    }

    /// <summary>Stripe isn't answering, so nobody can pay by card for now: said with what still works, and marked, so a page can offer it.</summary>
    public static IResult CardsDown()
    {
        Early.Journeys.Faulty();
        return Results.Json(new { error = OutsideWords.Said("notCharged"), code = "cards_down" }, statusCode: 400);
    }

    /// <summary>A refusal in the website's words (friendly()); an unexpected one is logged and recorded for Site health.</summary>
    public static string Friendly(PostgresException e, ILogger log) => Noticed(e, log).Text;

    private static (string Text, bool Ours) Noticed(PostgresException e, ILogger? log)
    {
        Early.Journeys.TurnedAway(e.MessageText);
        var (text, unexpected) = ErrorWords.Friendly(e.MessageText);
        if (unexpected)
        {
            Early.Journeys.Faulty();
            log?.LogError(e, "Unexpected database error");
            ErrorReports.Told(e);
            ErrorReports.Later(new ErrorReport("server", ErrorReports.DatabaseFault, e.MessageText, null, null));
        }
        return (text, unexpected);
    }

    /// <summary>
    /// A refusal from bidding, Buy Now or an offer (failBid()): a deposit that's too small comes back as 402 with the
    /// amounts, a bid in the live room before its conditions were accepted as 403, outdated terms as 409.
    /// </summary>
    public static IResult FailBid(PostgresException e, ILogger log)
    {
        var words = Friendly(e, log);
        if (ErrorWords.DepositShort(e.MessageText) is { } d)
            return Results.Json(new { error = words, code = "deposit_short", need = d.Need, have = d.Have, topUp = Math.Max(0, Math.Ceiling(d.Need - d.Have)) }, statusCode: 402);
        if (e.MessageText.Contains("enter_first", StringComparison.Ordinal)) return Results.Json(new { error = words, code = "enter_first" }, statusCode: 403);
        return Fail(words, e.MessageText.Contains("terms_outdated", StringComparison.Ordinal) ? 409 : 400);
    }

    /// <summary>A database refusal (raise exception 'some_code') in words; anything else is a plain "try again".</summary>
    public static string Words(PostgresException e, IReadOnlyDictionary<string, string> words)
    {
        Early.Journeys.TurnedAway(e.MessageText);
        return words.FirstOrDefault((w) => e.MessageText.Contains(w.Key, StringComparison.Ordinal)).Value ?? "That didn't work. Try again.";
    }
}
