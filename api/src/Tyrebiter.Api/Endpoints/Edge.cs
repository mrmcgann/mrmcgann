namespace Tyrebiter.Api.Endpoints;

/// <summary>How long Fastly (the edge) and browsers may keep an answer.</summary>
public static class Edge
{
    /// <summary>The same for everyone: Fastly keeps it for a few seconds and serves the old copy while it fetches a new one.</summary>
    public static void Public(HttpContext ctx, int seconds, int stale)
    {
        ctx.Response.Headers.CacheControl = $"public, max-age=0, s-maxage={seconds}, stale-while-revalidate={stale}";
        ctx.Response.Headers["Surrogate-Control"] = $"max-age={seconds}, stale-while-revalidate={stale}, stale-if-error=86400";
    }

    /// <summary>One member's own: never kept by Fastly or shared caches.</summary>
    public static void Private(HttpContext ctx) => ctx.Response.Headers.CacheControl = "private, no-store";

    /// <summary>JSON the database built, as it is.</summary>
    public static IResult Json(string? json, int status = 200) => Results.Text(json ?? "null", "application/json; charset=utf-8", statusCode: status);
}
