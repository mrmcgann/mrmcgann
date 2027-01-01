using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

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
    private static async Task<IResult> NumbersAsync(HttpContext ctx, VersionNumbers numbers, Early.Journeys journeys, Db db, Security.Alarms alarms)
    {
        if (ctx.Request.Headers.ContainsKey(EdgeGuard.Received)) return Results.NotFound();
        if (ctx.Request.ContentLength > 1024 * 1024) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        try
        {
            var given = await JsonNode.ParseAsync(ctx.Request.Body, cancellationToken: ctx.RequestAborted);
            var said = given as JsonObject;
            // what its version's made of, said once as it starts (Early/OurPages.cs)
            if (Early.OurPages.Read(said?["built"]) is { } built && !await Early.OurPages.SaveAsync(db, built, ctx.RequestAborted))
                alarms.Ring("website.two", Security.Alarms.Now, "One of the website's servers isn't running what we built",
                    $"It says it's version {built.Release}, but it's made of something else than that version was. Look at who put it up, and when (Google Cloud, Cloud Run, Revisions), and put the version before back: Admin, Updates.");
            // and a script that was on a page and isn't ours: no browser ran it, and it's something typed that got through as it was
            foreach (var x in (said?["strangers"] as JsonArray ?? []).OfType<JsonObject>().Take(10))
            {
                ErrorReports.Later(new ErrorReport("server", "StrangeScript", $"A script we didn't write was on a page. No browser ran it. It starts: {x["starts"]}", null, x["path"]?.ToString()));
                alarms.Ring("website.script", Security.Alarms.Look, "Somebody's script was on one of our pages",
                    $"On {ErrorTrack.Scrub(x["path"]?.ToString() ?? "a page", 120)}. No browser ran it: a page of ours only runs what we built. But it got onto the page as it was typed, and nothing should. Site health has what it starts with.");
            }
            return Results.Json(new { ok = true, taken = numbers.Add(given), pages = journeys.AddPages(said?["pages"]) });
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }
    }
}
