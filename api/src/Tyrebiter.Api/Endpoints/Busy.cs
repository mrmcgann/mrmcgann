using System.Collections.Concurrent;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// "Tyrebiter is very busy right now. Try again in a moment." (BUSY in src/lib/errorWords.ts): the answer when the database can't
/// be reached or didn't answer in time, or too many people are waiting for the same thing. 503 with Retry-After, never kept, and
/// recorded for Site health as one thing however many people it happens to. Something they pressed that was sent to the
/// database, and may have been done, says that instead (<c>unsure</c>): never "try again" where it might be done twice, and that
/// it's safe where it can't be (Endpoints/Once.cs).
/// </summary>
internal static class Busy
{
    /// <summary>How often it's logged, however many it's said to.</summary>
    private const int EveryMs = 10_000;
    private static readonly ConcurrentDictionary<string, int> Told = new();
    private static long said = long.MinValue / 2;

    public static bool Is(Exception? e) => e is DbBusyException or StripeNoAnswerException;

    public static Task AnswerAsync(HttpContext ctx, Exception e)
    {
        if (e is StripeNoAnswerException s) return StripeAsync(ctx, s);
        if (e is DbBusyException { Trouble: Trouble.Moving }) return MovingAsync(ctx);
        var why = e is DbBusyException b ? b.Trouble switch
        {
            Trouble.Full => "Every connection to the database was in use",
            Trouble.Slow => "The database didn't answer in time",
            Trouble.Line => "Too many people were waiting their turn",
            _ => "The database couldn't be reached",
        } : e.Message;
        ErrorReports.Later(new ErrorReport("server", "Database busy", why, null, null, "database"));
        Log(ctx, why);
        ctx.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        ctx.Response.Headers.RetryAfter = "2";
        ctx.Response.Headers.CacheControl = "no-store";
        var req = ctx.Request;
        if (e is not DbBusyException { MayBeDone: true } || HttpMethods.IsGet(req.Method) || HttpMethods.IsHead(req.Method)) return ctx.Response.WriteAsJsonAsync(new { error = AppConfig.Busy, code = "busy" });
        return ctx.Response.WriteAsJsonAsync(new { error = AppConfig.Once(req.Headers.ContainsKey(Once.Header) ? "unsure" : "unknown"), code = "busy", unsure = true });
    }

    /// <summary>
    /// Nothing can be changed in this city just now: everyone's being moved to the other one, or to this one (Cities/InCharge.cs). It wasn't done,
    /// so their page sends it again by itself for a while. Nothing's recorded: whoever's moving them is writing it all down.
    /// </summary>
    public static Task MovingAsync(HttpContext ctx)
    {
        ctx.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        ctx.Response.Headers.RetryAfter = "5";
        ctx.Response.Headers.CacheControl = "no-store";
        return ctx.Response.WriteAsJsonAsync(new { error = AppConfig.Moving, code = "busy" });
    }

    /// <summary>
    /// One line for however many it happens to (the exception handler says nothing about these itself: Program.cs). A line for
    /// each, with where in the code it was, is a hundred thousand lines a minute from one server in the thick of it.
    /// </summary>
    private static void Log(HttpContext ctx, string why)
    {
        Told.AddOrUpdate(why, 1, static (_, n) => n + 1);
        var now = Environment.TickCount64;
        var last = Volatile.Read(ref said);
        if (now - last < EveryMs || Interlocked.CompareExchange(ref said, now, last) != last) return;
        var counts = string.Join(", ", Told.Keys.Select((k) => Told.TryRemove(k, out var n) ? $"{k} ({n})" : "").Where((x) => x.Length > 0));
        ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Busy")
            .LogWarning("People were told we're very busy, since this was last logged: {Counts}", counts);
    }

    /// <summary>
    /// Stripe didn't answer (Site health hears about that from Outside, once, not from everyone it happens to). Somebody back
    /// from paying is told it's safe, and the page asks again (503); somebody about to pay, that there's no paying by card for
    /// now, and what still works.
    /// </summary>
    private static Task StripeAsync(HttpContext ctx, StripeNoAnswerException e)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        if (!e.Looking)
        {
            ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
            return ctx.Response.WriteAsJsonAsync(new { error = OutsideWords.Said("notCharged"), code = "cards_down" });
        }
        ctx.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        ctx.Response.Headers.RetryAfter = "3";
        return ctx.Response.WriteAsJsonAsync(new { error = OutsideWords.Said("waiting"), code = "stripe_waiting" });
    }
}
