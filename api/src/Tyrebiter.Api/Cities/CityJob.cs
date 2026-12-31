using System.Globalization;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// The job "city" (infra/cities.tf runs this image with "city" and one of these), in whichever city it's about:
///   check  the other city looked at, and put right where it can be: once a day (the clock sends for it)
///   over   everyone moved to it, with nothing lost: asked for on Admin > Backup city, or from GitHub (.github/workflows/cities.yml)
///   lost   everyone moved to it because the one they're in has gone: only ever asked for by a person, from GitHub
///   again  a new copy of the database made in the other city: the first time, and once one that was lost is back
/// Exit codes: 0 it's settled (done, or nothing's changed and it says why), 3 it stopped half way: Cloud Run starts it again, and it carries on
/// from where it was.
/// </summary>
public static class CityJob
{
    public const string Name = "city";
    public static readonly IReadOnlyList<string> Commands = ["check", "over", "lost", "again"];

    /// <summary>How many times Cloud Run starts it again (infra/cities.tf's max_retries).</summary>
    private const int Retries = 3;

    public static CityWorld World(IConfiguration config, HttpClient http, HttpClient plain, Action<string> say)
    {
        var options = config.GetSection("City").Get<CityOptions>() ?? new CityOptions();
        var addresses = config.GetSection("City:Databases").GetChildren().Where((x) => Set(x.Value).Length > 0).ToDictionary((x) => x.Key.ToLowerInvariant(), (x) => x.Value!, StringComparer.Ordinal);
        return new CityWorld(http, plain, options, addresses, Set(config["Edge:Secret"]), say);
    }

    internal static string Set(string? value) => value is { Length: > 0 } && value != "none" ? value : "";

    public static async Task<int> RunAsync(string command, IConfiguration config, Action<string> say, CancellationToken ct = default)
    {
        using var http = Broken.Client(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2), AutomaticDecompression = System.Net.DecompressionMethods.All, ConnectTimeout = TimeSpan.FromSeconds(5) });
        using var plain = Broken.Client(new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromSeconds(10), ConnectTimeout = TimeSpan.FromSeconds(5) });
        var world = World(config, http, plain, say);
        if (world.Options.Project.Length == 0 || !world.Store.Ready || !world.Options.Regions.Keys.Any(world.Databases.Has))
        {
            say("City:Project, City:Bucket and City:Databases aren't all set: nothing was done.");
            return 0;
        }
        try
        {
            switch (command)
            {
                case "check":
                    await new CityCare(world).CheckAsync(ct);
                    break;
                case "again":
                    await new CityCare(world).AgainAsync(ct);
                    await new CityCare(world).CheckAsync(ct);
                    break;
                default:
                    if (world.Options.Why.Trim().Length < 5 && world.Options.Move == 0)
                    {
                        say("Say why (--City:Why=…): nothing was done.");
                        return 0;
                    }
                    var tries = int.TryParse(config["CLOUD_RUN_TASK_ATTEMPT"], NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : 0;
                    await new Mover(world, command, last: tries >= Retries).RunAsync(ct);
                    break;
            }
            return 0;
        }
        catch (CityStopException e)
        {
            say(e.Message);
            return 0;
        }
        catch (Exception e)
        {
            say($"It stopped, and carries on from where it was when it's next started: {e.GetType().Name}: {e.Message}");
            return 3;
        }
    }
}
