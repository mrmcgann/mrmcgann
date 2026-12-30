using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// "Tyrebiter is very busy right now. Try again in a moment." (BUSY in src/lib/errorWords.ts): the answer when the database can't
/// be reached or didn't answer in time, or too many people are waiting for the same thing. 503 with Retry-After, never kept, and recorded for Site health as one thing however many
/// people it happens to.
/// </summary>
internal static class Busy
{
    public static bool Is(Exception? e) => e is DbBusyException;

    public static Task AnswerAsync(HttpContext ctx, Exception e)
    {
        ErrorReports.Later(new ErrorReport("server", "Database busy", e is DbBusyException b ? b.Trouble switch
        {
            Trouble.Full => "Every connection to the database was in use",
            Trouble.Slow => "The database didn't answer in time",
            Trouble.Line => "Too many people were waiting their turn",
            _ => "The database couldn't be reached",
        } : e.Message, null, null, "database"));
        ctx.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        ctx.Response.Headers.RetryAfter = "2";
        ctx.Response.Headers.CacheControl = "no-store";
        return ctx.Response.WriteAsJsonAsync(new { error = AppConfig.Busy, code = "busy" });
    }
}
