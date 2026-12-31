using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Updates;

/// <summary>
/// The updater's commands (the Cloud Run job "update" runs this image with "update" and one of these: infra/update.tf):
///   new   hands a version over (what .github/workflows/ship.yml runs once it's built), then does whatever there is to do
///   go    whatever there is to do: one that's waiting whose time has come, one whose updater stopped half way, or one to put back
///         (what the clock and our team's buttons run)
///   undo  puts the version before back now, whatever else is wrong, our own database included (GitHub's "Put it back")
/// Exit codes: 0 what was asked for is done (or there was nothing to do), 1 the new version was put back, 2 it couldn't go on and nobody was
/// on it, 3 it stopped (said where).
/// </summary>
public static class UpdateJob
{
    public const string Name = "update";
    public static readonly IReadOnlyList<string> Commands = ["new", "go", "undo"];

    public static async Task<int> RunAsync(string command, IConfiguration config, Action<string> say, CancellationToken ct = default)
    {
        var options = config.GetSection("Update").Get<UpdateOptions>() ?? new UpdateOptions();
        // (a stop is Google's, a minute's notice at most: whoever comes next carries on from what's written down)
        using var http = Broken.Client(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2), AutomaticDecompression = System.Net.DecompressionMethods.All });
        var cloud = new CloudRun(http, options, say);
        // (what's tried answers as it would to anyone: an address that sends us on is an answer too)
        using var plain = Broken.Client(new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromSeconds(20) });
        var tries = new Tries(plain, options, Set(config["Edge:Secret"]));
        var address = Set(config.GetConnectionString("Database"));
        if (options.Project.Length == 0 || address.Length == 0)
        {
            say("Update:Project and ConnectionStrings:Database aren't both set: nothing was done.");
            return 3;
        }
        await using var record = new UpdateRecord(address);
        var updater = new Updater(cloud, record, tries, options, say);
        try
        {
            switch (command)
            {
                case "new":
                    if (await AskAsync(record, cloud, updater, options, say, ct) is { } no) return no;
                    break;
                case "undo":
                    if (options.Why.Trim().Length < 5)
                    {
                        say("Say why it's to be put back (--Update:Why=…): nothing was done.");
                        return 3;
                    }
                    try
                    {
                        await record.UndoAsync(options.Why, options.By, ct);
                    }
                    catch (Exception e) when (e is NpgsqlException or TimeoutException && e is not PostgresException { SqlState: "P0001" })
                    {
                        say($"Our own record can't be reached ({e.Message}): going by what Google says is up.");
                        return await updater.BlindAsync($"{options.Why} (asked for from outside, by {(options.By.Length > 0 ? options.By : "our team")})", ct) is var gone && gone == 1 ? 0 : gone;
                    }
                    break;
            }
            var ended = await updater.RunAsync(ct);
            if (ended is 0 or 1) await OtherCityAsync(CityJob.World(config, http, plain, say), ct);
            // (putting it back is what was asked for, so that's done, not a version that didn't go up)
            return command == "undo" && ended == 1 ? 0 : ended;
        }
        catch (PostgresException e) when (e.SqlState == "P0001")
        {
            // our own refusal, in words
            say(Words(e.MessageText));
            return 3;
        }
        catch (Exception e)
        {
            say($"It stopped, and carries on from what's written down when it's next started: {e.GetType().Name}: {e.Message}");
            return 3;
        }
    }

    /// <summary>
    /// The city nobody's in is put on whatever everyone's on now, when there is one (Cities/CityWorld.cs), so it's never a version behind if it's
    /// needed. It answers nobody, so it's all at once; and if it can't be, its daily look tries again and Site health says so.
    /// </summary>
    internal static async Task OtherCityAsync(CityWorld world, CancellationToken ct)
    {
        if (world.Options.Project.Length == 0 || !world.Store.Ready || !(world.Options.Standby || world.Options.Copies)) return;
        try
        {
            if ((await world.MarkerAsync(ct)).Marker is not { } marker || marker.City != world.Options.Here) return;
            var there = world.Other(marker.City);
            if (await world.SameAsync(marker.City, there, null, ct) is { Count: > 0 } changed) world.Say($"{CityOptions.Name(there)}'s servers are on the same version now ({string.Join(", ", changed)}).");
        }
        catch (Exception e) when (e is CloudException or HttpRequestException or IOException or TimeoutException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            world.Say($"The backup city couldn't be put on the same version ({e.Message.TrimEnd('.')}): its daily look tries again.");
        }
    }

    private static string Set(string? value) => value is { Length: > 0 } && value != "none" ? value : "";

    private static string Words(string message)
    {
        var at = message.IndexOf(':', StringComparison.Ordinal);
        var words = message.StartsWith("site_update:", StringComparison.Ordinal) ? message[(at + 1)..] : message;
        return char.ToUpperInvariant(words[0]) + words[1..] + ".";
    }

    /// <summary>Writes down what's been handed over. The first time there's nowhere to write it yet, so the database is made first.</summary>
    private static async Task<int?> AskAsync(UpdateRecord record, CloudRun cloud, Updater updater, UpdateOptions options, Action<string> say, CancellationToken ct)
    {
        var settings = options.What == "settings";
        if (!settings && (options.Release.Length != 40 || options.ApiImage.Length == 0 || options.WebImage.Length == 0))
        {
            say("Say what's going up: --Update:Release (the whole commit), --Update:ApiImage and --Update:WebImage. Nothing was done.");
            return 3;
        }
        var what = new JsonObject
        {
            ["what"] = options.What, ["release"] = options.Release, ["by"] = options.By, ["urgent"] = options.Urgent, ["again"] = options.Again,
            ["images"] = new JsonObject { ["api"] = options.ApiImage, ["web"] = options.WebImage },
            ["changes"] = new JsonArray([.. options.Changes.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select((x) => (JsonNode)x)]),
        };
        JsonObject asked;
        try
        {
            asked = await record.AskAsync(what, ct);
        }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.InvalidCatalogName or PostgresErrorCodes.UndefinedFunction or PostgresErrorCodes.InvalidSchemaName && !settings)
        {
            say("There's nowhere to write this down yet: the database is brought up to date first.");
            await updater.DatabaseAsync(options.ApiImage, ct);
            asked = await record.AskAsync(what, ct);
        }
        if (asked["already"]?.ToString() is { } already) say(already == "up" ? $"Everyone's on version {options.Release} already." : "That one's on its way up already.");
        else say(asked["when"]?["ok"]?.GetValue<bool>() == true ? $"Version {options.Release} is handed over, and it's time." : $"Handed over. It waits for its time ({asked["when"]?["why"]}): the Updates page says when.");
        return null;
    }
}
