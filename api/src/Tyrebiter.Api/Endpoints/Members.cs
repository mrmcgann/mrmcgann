using System.Security.Claims;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>The signed-in member behind a request, from their token.</summary>
public static class Members
{
    public static Caller? Member(this HttpContext ctx)
    {
        var user = ctx.User;
        if (user.Identity?.IsAuthenticated != true) return null;
        // an application a member allowed (the API for businesses, migration 140) calls as them, with its name ("via")
        return Guid.TryParse(user.FindFirstValue("sub"), out var id)
            ? Caller.Member(id, user.FindFirstValue("aal") ?? "aal1", user.FindFirstValue("email")) with { Via = user.FindFirstValue("via") }
            : null;
    }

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

    public static IResult Fail(string message, int status = 400) => Results.Json(new { error = message }, statusCode: status);

    /// <summary>Stripe isn't answering, so nobody can pay by card for now: said with what still works, and marked, so a page can offer it.</summary>
    public static IResult CardsDown() => Results.Json(new { error = OutsideWords.Said("notCharged"), code = "cards_down" }, statusCode: 400);

    /// <summary>A refusal in the website's words (friendly()); an unexpected one is logged and recorded for Site health.</summary>
    public static string Friendly(PostgresException e, ILogger log)
    {
        var (text, unexpected) = ErrorWords.Friendly(e.MessageText);
        if (unexpected)
        {
            log.LogError(e, "Unexpected database error");
            ErrorReports.Later(new ErrorReport("server", "Unexpected database error", e.MessageText, null, null));
        }
        return text;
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
    public static string Words(PostgresException e, IReadOnlyDictionary<string, string> words) =>
        words.FirstOrDefault((w) => e.MessageText.Contains(w.Key, StringComparison.Ordinal)).Value ?? "That didn't work. Try again.";
}
