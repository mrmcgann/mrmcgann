using System.Security.Cryptography;
using System.Text;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api;

/// <summary>
/// Only Fastly may reach the API: in production Fastly adds the edge secret (made by Terraform, kept in Secret
/// Manager) to every request it passes on, and anything without it is refused, so nobody can go around the edge's
/// cache and firewall by calling Cloud Run's own address. The health checks are open (Cloud Run calls them directly), and
/// so is everything when no secret is set (development, tests).
/// <para>
/// It also says when each request reached us (<see cref="Press.At"/>): the edge nearest whoever sent it wrote that down, so a bid
/// made in Perth in an auction's last moment isn't late for having further to come. Only the edge is believed, and never that it
/// was later than now, or long ago (<c>received_at()</c> in the database holds it to that too).
/// </para>
/// </summary>
public static class EdgeGuard
{
    public const string Header = "X-Edge-Secret";

    /// <summary>When the edge had the request, in thousandths of a second since 1970.</summary>
    public const string Received = "X-Received";

    /// <summary>Longer ago than this and it isn't when this request was sent.</summary>
    private const long LongestMs = 10_000;

    private static long At(HttpContext ctx, bool fromEdge)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return fromEdge && long.TryParse(ctx.Request.Headers[Received].ToString(), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var at)
            && at <= now && now - at < LongestMs ? at : now;
    }

    public static IApplicationBuilder UseEdgeGuard(this IApplicationBuilder app, string? secret)
    {
        if (string.IsNullOrEmpty(secret)) return app.Use((ctx, next) =>
        {
            Press.At = At(ctx, fromEdge: false);
            return next(ctx);
        });
        var expected = Encoding.UTF8.GetBytes(secret);
        var city = app.ApplicationServices.GetService<Cities.InCharge>();
        return app.Use(async (ctx, next) =>
        {
            var fromEdge = Matches(ctx.Request.Headers[Header].ToString(), expected);
            Press.At = At(ctx, fromEdge);
            // (somebody's been sent to this city: Cities/InCharge.cs. Our own, looking at it, haven't been)
            if (fromEdge && city is { Only: false } && !VersionNumbers.Ours(ctx)) city.Visitor();
            // the clock comes straight from Cloud Scheduler with its own token (checked by CronAuth), not through Fastly
            if (ctx.Request.Path.StartsWithSegments("/healthz", StringComparison.Ordinal) || ctx.Request.Path.StartsWithSegments("/api/cron", StringComparison.Ordinal) || fromEdge)
            {
                await next(ctx);
                return;
            }
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
        });
    }

    /// <summary>Compared in constant time, so the secret can't be guessed a character at a time.</summary>
    internal static bool Matches(string given, byte[] expected) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), expected);
}
