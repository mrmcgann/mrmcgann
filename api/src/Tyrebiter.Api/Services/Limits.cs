using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Limits every server shares (hit_rate_limit() in the database, the same counts the website's allow() keeps), for
/// things that cost us or annoy someone: questions, feedback, member names, views. A hiccup never locks anyone out.
/// </summary>
public sealed class Limits(Db db, ILogger<Limits> log)
{
    public async Task<bool> AllowAsync(string key, int max, int windowSeconds)
    {
        try
        {
            return await db.ScalarAsync(Caller.Service, "select hit_rate_limit($1, $2, $3)", [key, max, windowSeconds]) == "True";
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "The shared rate limit didn't answer; allowing {Key}", key);
            return true;
        }
    }

    /// <summary>The visitor's address: Fastly's, then the proxies', then the connection's.</summary>
    public static string ClientIp(HttpContext ctx)
    {
        var h = ctx.Request.Headers;
        var ip = h["Fastly-Client-IP"].ToString();
        if (ip.Length == 0) ip = h["X-Real-IP"].ToString();
        if (ip.Length == 0) ip = h["X-Forwarded-For"].ToString().Split(',')[0];
        if (ip.Length == 0) ip = ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        return ip.Trim();
    }
}
