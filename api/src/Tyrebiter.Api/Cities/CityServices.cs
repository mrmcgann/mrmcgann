using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>What a server needs to know of the cities, and the little it answers about them.</summary>
public static class CityServices
{
    public static void AddCity(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<CityOptions>(config.GetSection("City"));
        services.AddHttpClient("cities", (c) => c.Timeout = TimeSpan.FromSeconds(25));
        services.AddSingleton((sp) =>
        {
            var o = sp.GetRequiredService<IOptions<CityOptions>>().Value;
            return new CityStore(sp.GetRequiredService<IHttpClientFactory>().CreateClient("cities"), o, new CloudToken(o.Token));
        });
        services.AddSingleton<InCharge>();
        services.AddHostedService((sp) => sp.GetRequiredService<InCharge>());
    }

    /// <summary>And what sends for the jobs that look after them (the API's alone).</summary>
    public static void AddCityJobs(this IServiceCollection services, IConfiguration config)
    {
        if (config["City:Project"] is { Length: > 0 })
            services.AddSingleton<ICityStart>((sp) => new CloudCityStart(sp.GetRequiredService<IHttpClientFactory>().CreateClient("cities"), sp.GetRequiredService<IOptions<CityOptions>>()));
        else services.AddSingleton<ICityStart, NoCityStart>();
        services.AddSingleton<CityStarter>();
    }

    /// <summary>
    /// While this city isn't in charge, or everyone's being moved, nothing's taken: a press is refused before anything's begun, and the page
    /// or app it came from sends it again by itself for a while (src/lib/steady.ts), by when it's gone to the city that is. Looking around
    /// carries on: a copy can be read. (The clock's own calls say they're standing by, for themselves.)
    /// </summary>
    public static void UseCity(this IApplicationBuilder app)
    {
        var city = app.ApplicationServices.GetRequiredService<InCharge>();
        if (city.Only) return;
        app.Use((ctx, next) =>
        {
            var method = ctx.Request.Method;
            return city.Yes || HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method) || ctx.Request.Path.StartsWithSegments("/api/cron", StringComparison.Ordinal)
                ? next(ctx) : Busy.MovingAsync(ctx);
        });
    }

    /// <summary>What this server says of its city, for whoever's looking after them.</summary>
    public static void MapCity(this IEndpointRouteBuilder app) => app.MapGet("/healthz/city", (HttpContext ctx, InCharge city) =>
    {
        Edge.Private(ctx);
        return Results.Json(new { city = city.Here, in_charge = city.Yes, why = city.Why, turn = city.Turn });
    }).ExcludeFromDescription();
}

/// <summary>Sends for one of the jobs that look after the cities and the backups (Cloud Run's "city" and "backup"; infra/cities.tf).</summary>
public interface ICityStart
{
    bool Ready { get; }

    /// <summary>What's to be done, as city_due() says it: { job, command, to?, move? }.</summary>
    Task StartAsync(JsonObject due, CancellationToken ct = default);
}

public sealed class NoCityStart : ICityStart
{
    public bool Ready => false;
    public Task StartAsync(JsonObject due, CancellationToken ct = default) => Task.CompletedTask;
}

public sealed class CloudCityStart(HttpClient http, IOptions<CityOptions> options) : ICityStart
{
    public bool Ready => true;

    public Task StartAsync(JsonObject due, CancellationToken ct = default)
    {
        var o = options.Value;
        var job = due["job"]?.ToString() ?? "";
        var command = due["command"]?.ToString() ?? "";
        List<string> args = [job, command];
        if (due["to"]?.ToString() is { Length: > 0 } to) args.Add($"--City:To={to}");
        if (due["move"]?.ToString() is { Length: > 0 } move) args.Add($"--City:Move={move}");
        return new CloudRun(new CloudApi(http, new CloudToken(o.Token), 1000), o.Project, o.Regions[In(o, job, command, due["to"]?.ToString())], o.RunUrl, 1000).StartJobAsync(job, ct, [.. args]);
    }

    /// <summary>
    /// Which city it's run in. The other one looks at itself, and does the moving: if this one goes in the middle of it, what's doing it hasn't.
    /// A backup's put back where it's kept (the other city, when they're kept there); the rest is done here, where the database is.
    /// </summary>
    internal static string In(CityOptions o, string job, string command, string? to)
    {
        // (with only one, no server's told which it's in)
        var here = o.Here.Length > 0 ? o.Here : o.Regions.Keys.First();
        var other = o.Regions.Keys.FirstOrDefault((c) => c != here) ?? here;
        return job == "city" ? to is { Length: > 0 } ? to : other : command == "restored" && (o.Copies || o.Standby) ? other : here;
    }
}

/// <summary>
/// When one of those jobs has something to do (city_due(), migration 179), sees that it's sent for: each minute from the clock, and straight
/// after one of our team's buttons.
/// </summary>
public sealed class CityStarter(Db db, ICityStart jobs, IOptions<CityOptions> options, InCharge city, ErrorReports errors)
{
    /// <summary>Whether there's anything to send for them with (the backups' is there with only the one city too).</summary>
    public bool Ready => jobs.Ready;

    /// <summary>And whether there's anywhere to move everyone to.</summary>
    public bool Two => jobs.Ready && !city.Only;

    /// <summary>What was sent for, if anything.</summary>
    public async Task<string?> CheckAsync(CancellationToken ct = default)
    {
        if (!Ready) return null;
        var o = options.Value;
        var set = new JsonObject { ["standby"] = o.Standby, ["copies"] = o.Copies, ["sealed"] = o.Sealed, ["restores"] = o.Restores };
        if (JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select city_due($1)::text", [Db.Json(set.ToJsonString())], ct) ?? "null") is not JsonObject due) return null;
        try
        {
            await jobs.StartAsync(due, ct);
        }
        catch
        {
            // (whoever looks next, within the minute, sends again)
            await db.ScalarAsync(Caller.Service, "select city_unsent($1)::text", [Db.Json(due.ToJsonString())], CancellationToken.None);
            throw;
        }
        return $"{due["job"]} {due["command"]}";
    }

    public void Kick() => _ = Task.Run(async () =>
    {
        try { await CheckAsync(); }
        catch (Exception e) { await errors.ReportAsync(new ErrorReport("server", e.GetType().Name, e.Message, e.StackTrace, "backup city")); }
    });
}
