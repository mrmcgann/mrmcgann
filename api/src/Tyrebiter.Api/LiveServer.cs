using Microsoft.AspNetCore.Diagnostics;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api;

/// <summary>
/// This image as the live service alone (<c>Server:Only</c> "live"; infra/live.tf): it answers whoever's following listings
/// (<see cref="LiveEndpoints"/>) and does nothing else. Everyone looking at a listing is one more request kept waiting, so a crowd
/// watching an auction would fill the API's servers, where people are trying to bid; here a thousand of them wait on one small
/// server that holds nothing but the prices they're looking at. It knows no secret but the database's address and the edge's own,
/// and with it away every screen asks the API every few seconds instead, as they did before there was one.
/// </summary>
public static class LiveServer
{
    public static bool Wanted(IConfiguration config) => string.Equals(config["Server:Only"], "live", StringComparison.OrdinalIgnoreCase);

    public static WebApplication Build(WebApplicationBuilder builder)
    {
        var config = builder.Configuration;
        Stop(builder.Services);
        builder.Services.Configure<DbOptions>(config.GetSection("Db"));
        builder.Services.AddSingleton<DbPools>();
        // (whether its database is only the other city's copy: it changes nothing, but it writes down what it's counted)
        builder.Services.AddCity(config);
        builder.Services.Configure<PulseOptions>(config.GetSection("Pulse"));
        builder.Services.AddHostedService<DbPulse>();
        builder.Services.AddSingleton<VersionNumbers>();
        builder.Services.AddHostedService((sp) => sp.GetRequiredService<VersionNumbers>());
        AddHub(builder.Services, config);
        // it's what it's for: listening from the start, so the first people aren't waiting for it, and Site health hears that it is
        builder.Services.PostConfigure<PriceOptions>((o) => o.Always = true);

        var app = builder.Build();
        app.Use(app.Services.GetRequiredService<VersionNumbers>().CountAsync);
        app.UseOurHeaders();
        app.UseEdgeGuard(config["Edge:Secret"]);
        app.UseExceptionHandler(new ExceptionHandlerOptions
        {
            SuppressDiagnosticsCallback = (c) => Busy.Is(c.Exception),
            ExceptionHandler = (ctx) =>
            {
                var busy = Busy.Is(ctx.Features.Get<IExceptionHandlerPathFeature>()?.Error);
                ctx.Response.StatusCode = busy ? StatusCodes.Status503ServiceUnavailable : StatusCodes.Status500InternalServerError;
                ctx.Response.Headers.CacheControl = "no-store";
                if (busy) ctx.Response.Headers.RetryAfter = "2";
                return ctx.Response.WriteAsJsonAsync(new { error = busy ? AppConfig.Busy : "Something went wrong. Please try again.", code = busy ? "busy" : "failed" });
            },
        });
        app.MapGet("/healthz", () => Results.Text("ok")).ExcludeFromDescription();
        app.MapGet("/healthz/ready", () => Results.Text("ready")).ExcludeFromDescription();
        app.MapCity();
        VersionEndpoints.MapVersion(app);
        app.MapLiveEndpoints();
        return app;
    }

    /// <summary>
    /// A server that's told to stop (a new version has taken over, or there are fewer people about) finishes what it's been asked and
    /// writes down what it's counted before it goes. Cloud Run gives it ten seconds and then takes it away, so it's done in nine.
    /// </summary>
    public static void Stop(IServiceCollection services) => services.Configure<HostOptions>((o) => o.ShutdownTimeout = TimeSpan.FromSeconds(9));

    /// <summary>What follows listings, here and (for development and the tests) in the API itself.</summary>
    public static void AddHub(IServiceCollection services, IConfiguration config)
    {
        services.Configure<PriceOptions>(config.GetSection("Prices"));
        // (whether our team's turned it off in a hurry)
        services.AddSingleton<Early.Switches>();
        services.AddHostedService((sp) => sp.GetRequiredService<Early.Switches>());
        services.AddSingleton<LiveHub>();
        services.AddHostedService((sp) => sp.GetRequiredService<LiveHub>());
    }

    /// <summary>
    /// Every answer says what it is (no guessing a file's type), can't be shown inside another site's page, and sends no
    /// address on to other sites: the website's own rules (src/lib/webSecurity.ts). And it says it's ours, so the edge knows an
    /// error that's our own words from one that only says we couldn't be reached (infra/fastly.tf). And when it was asked for and
    /// when it's sent, to the thousandth of a second, so every countdown goes by our clock and never the device's
    /// (src/lib/serverClock.ts; the edge says its own as it sends each one on, so an answer it's kept a while never says an old
    /// time). Put on as it's sent, so an answer made after something went wrong has them too. And whatever's in it, a browser that's
    /// shown one by itself runs nothing it finds there, and no other site's page can use one (but a PDF, which its reader needs to draw).
    /// </summary>
    public static IApplicationBuilder UseOurHeaders(this IApplicationBuilder app) => app.Use((ctx, next) =>
    {
        ctx.Response.OnStarting(static (one) =>
        {
            var (h, came) = ((IHeaderDictionary, long))one;
            h.XContentTypeOptions = "nosniff";
            h.XFrameOptions = "DENY";
            h["Referrer-Policy"] = "strict-origin-when-cross-origin";
            h["X-Tyrebiter"] = "api";
            h["Cross-Origin-Resource-Policy"] = "same-origin";
            if (h.ContentSecurityPolicy.Count == 0 && !h.ContentType.ToString().StartsWith("application/pdf", StringComparison.Ordinal)) h.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'; sandbox";
            h["X-Now"] = string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{came} {Math.Max(came, Now())}");
            return Task.CompletedTask;
        }, (ctx.Response.Headers, Now()));
        return next(ctx);
    });

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
}
