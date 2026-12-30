using System.Security.Cryptography;
using System.Text;

namespace Tyrebiter.Api;

/// <summary>
/// Only Fastly may reach the API: in production Fastly adds the edge secret (made by Terraform, kept in Secret
/// Manager) to every request it passes on, and anything without it is refused, so nobody can go around the edge's
/// cache and firewall by calling Cloud Run's own address. The health checks are open (Cloud Run calls them directly), and
/// so is everything when no secret is set (development, tests).
/// </summary>
public static class EdgeGuard
{
    public const string Header = "X-Edge-Secret";

    public static IApplicationBuilder UseEdgeGuard(this IApplicationBuilder app, string? secret)
    {
        if (string.IsNullOrEmpty(secret)) return app;
        var expected = Encoding.UTF8.GetBytes(secret);
        return app.Use(async (ctx, next) =>
        {
            // the clock comes straight from Cloud Scheduler with its own token (checked by CronAuth), not through Fastly
            if (ctx.Request.Path.StartsWithSegments("/healthz", StringComparison.Ordinal) || ctx.Request.Path.StartsWithSegments("/api/cron", StringComparison.Ordinal)
                || Matches(ctx.Request.Headers[Header].ToString(), expected))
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
