using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Limits every server shares (hit_rate_limit() in the database, the same counts the website's allow() keeps), for
/// things that cost us or annoy someone: questions, feedback, member names, views. A hiccup never locks anyone out, but of
/// what costs us each time.
/// </summary>
public sealed class Limits(Db db, ILogger<Limits> log)
{
    /// <param name="costs">Each one costs us money: one that can't be counted waits, so nobody runs up a bill of ours while the counting's away.</param>
    public async Task<bool> AllowAsync(string key, int max, int windowSeconds, bool costs = false)
    {
        try
        {
            return await db.ScalarAsync(Caller.Service, "select hit_rate_limit($1, $2, $3)", [key, max, windowSeconds]) == "True";
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            // (never which one: it can have somebody's number or their network in it)
            log.Log(DbTrouble.Level(e), e, "The shared rate limit didn't answer: {What}", costs ? "something that costs us waits" : "it's allowed");
            return !costs;
        }
    }

    /// <summary>
    /// Whoever's asking, for a limit: the member, else the network they're on (one address, or an IPv6 home or phone's own block
    /// of them). Never the connection's own address: behind Fastly that's Fastly's server, which thousands of people share.
    /// </summary>
    public static string Who(HttpContext ctx) => ctx.User.FindFirst("sub")?.Value ?? Network(ctx);

    public static string Network(HttpContext ctx)
    {
        var ip = ClientIp(ctx);
        if (!ip.Contains(':') || !System.Net.IPAddress.TryParse(ip, out var a)) return ip;
        if (a.IsIPv4MappedToIPv6) return a.MapToIPv4().ToString();
        var b = a.GetAddressBytes();
        Array.Clear(b, 8, 8);
        return new System.Net.IPAddress(b) + "/64";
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
