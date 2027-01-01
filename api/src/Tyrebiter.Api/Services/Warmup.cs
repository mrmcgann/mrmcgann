using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Security;

namespace Tyrebiter.Api.Services;

/// <summary>
/// A new server gets itself ready before anyone's sent to it (Cloud Run's startup check, /healthz/ready): in a rush, new
/// ones start because the others are full, and the first people on a cold one would wait while it reads what's for sale
/// and works out each piece of code for the first time. So it waits for what's for sale to be in memory, then asks itself for
/// what most people ask for. It never keeps itself out of use for long: after twenty seconds it's ready whatever's happened,
/// as one that has to ask the database for everything beats none.
/// </summary>
public sealed class Warmup(LiveFeed live, KeptDesk kept, IServer server, IOptions<LiveOptions> options, IConfiguration config, IHostApplicationLifetime life, ILogger<Warmup> log, Cities.InCharge? city = null) : BackgroundService
{
    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(20);

    private volatile bool ready;

    public bool Ready => ready;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var from = Environment.TickCount64;
        try
        {
            using var enough = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            enough.CancelAfter(Longest);
            var started = new TaskCompletionSource();
            await using (life.ApplicationStarted.Register(started.SetResult)) await started.Task.WaitAsync(enough.Token);
            while (options.Value.EveryMs > 0 && !await live.ReadyAsync(ct: enough.Token)) await Task.Delay(100, enough.Token);
            // (and whether this city's in charge, so the first person's bid isn't turned away for want of knowing)
            while (city is { Known: false }) await Task.Delay(50, enough.Token);
            if (!await kept.KeyFitsAsync(enough.Token))
            {
                // never ready, so nobody's ever sent to it (Security/KeptDesk.cs)
                const string Wrong = "This server was given another key than the one what's kept was sealed with (Vault:Key), so it isn't taking anybody";
                log.LogCritical("{Wrong}", Wrong);
                ErrorReports.Later(new ErrorReport("server", "WrongVaultKey", Wrong, null, "/healthz/ready"));
                return;
            }
            await AskAsync(enough.Token);
        }
        catch (Exception e) when (!stoppingToken.IsCancellationRequested)
        {
            // it's as ready as it's going to be: the database, or what it asked, will be said by whoever asks next
            log.LogWarning(e, "This server didn't get everything ready before taking visitors");
        }
        catch (OperationCanceledException)
        {
            return;
        }
        ready = true;
        log.LogInformation("Ready for visitors after {Ms} ms", Environment.TickCount64 - from);
    }

    /// <summary>The home page, searches, a listing: each a few times, as the edge asks for them.</summary>
    private async Task AskAsync(CancellationToken ct)
    {
        // none in the tests, where nothing's listening
        if (server.Features.Get<IServerAddressesFeature>()?.Addresses.FirstOrDefault() is not { } address) return;
        var port = BindingAddress.Parse(address).Port;
        using var web = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}"), Timeout = TimeSpan.FromSeconds(10) };
        web.DefaultRequestHeaders.Add("User-Agent", "Tyrebiter-Warmup");
        web.DefaultRequestHeaders.Add("Accept-Encoding", "br");
        if (config["Edge:Secret"] is { Length: > 0 } secret and not "none") web.DefaultRequestHeaders.Add(EdgeGuard.Header, secret);
        async Task<byte[]> Get(string path)
        {
            using var r = await web.GetAsync(path, ct);
            return await r.Content.ReadAsByteArrayAsync(ct);
        }
        await Get("/api/app/config");
        await Get("/api/home");
        foreach (var cat in new[] { "cars", "motorbikes", "trucks", "boats", "caravans", "car-parts" })
        {
            await Get($"/api/lots/search?cat={cat}");
            await Get($"/api/lots/facets?cat={cat}");
            await Get($"/api/lots/search?cat={cat}&sort=price&max=20000");
        }
        web.DefaultRequestHeaders.Remove("Accept-Encoding");
        if (JsonNode.Parse(await Get("/api/lots/search")) is JsonObject page && page["lots"] is JsonArray lots)
            foreach (var id in lots.Take(8).Select((x) => (long)x!["id"]!))
            {
                await Get($"/api/lots/{id}");
                await Get($"/api/lots/{id}/live");
            }
    }
}
