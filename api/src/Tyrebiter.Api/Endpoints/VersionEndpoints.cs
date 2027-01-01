using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>What the servers, the updater and the pages people have open need to know about versions (CLAUDE.md, "Safe updates").</summary>
public static class VersionEndpoints
{
    public static void MapVersionEndpoints(this IEndpointRouteBuilder app)
    {
        MapVersion(app);
        app.MapGet("/api/version", FineAsync);
        app.MapPost("/api/numbers", NumbersAsync).ExcludeFromDescription();
    }

    /// <summary>Which version this server is, for the updater (Updates/Tries.cs).</summary>
    public static void MapVersion(IEndpointRouteBuilder app) =>
        app.MapGet("/healthz/version", (IConfiguration config) => Results.Text(ErrorReports.ReleaseOf(config))).ExcludeFromDescription();

    /// <summary>
    /// The versions a page can be left open on (releases_fine(), migration 178). One that's open on any other, a version that was put back
    /// say, opens the next link pressed afresh (web/src/app/shared/afresh.ts). None while there's nothing to go by.
    /// </summary>
    private static async Task<IResult> FineAsync(HttpContext ctx, Db db, PublicCache cache)
    {
        Edge.Public(ctx, 30, 60);
        return Edge.Json(await cache.GetAsync("version", TimeSpan.FromSeconds(15), () =>
            db.ScalarAsync(Caller.Service, "select jsonb_build_object('fine', to_jsonb(releases_fine()))::text")));
    }

    /// <summary>
    /// What the website's servers have answered, sent every few seconds to be written down with ours (web/src/numbers.ts). Only from one of
    /// our own servers: anything that's come through the edge says when that had it.
    /// </summary>
    private static async Task<IResult> NumbersAsync(HttpContext ctx, VersionNumbers numbers, Early.Journeys journeys)
    {
        if (ctx.Request.Headers.ContainsKey(EdgeGuard.Received)) return Results.NotFound();
        if (ctx.Request.ContentLength > 64 * 1024) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        try
        {
            var given = await JsonNode.ParseAsync(ctx.Request.Body, cancellationToken: ctx.RequestAborted);
            return Results.Json(new { ok = true, taken = numbers.Add(given), pages = journeys.AddPages((given as JsonObject)?["pages"]) });
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }
    }
}
