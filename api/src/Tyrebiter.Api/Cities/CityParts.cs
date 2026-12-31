using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// Each city's own database, asked directly (the API's own login, as the server), whichever of them can be written to. A connection each
/// time: one that's changed places, or been made again, is a different one.
/// </summary>
public sealed class CityDatabases(IReadOnlyDictionary<string, string> given)
{
    private readonly Dictionary<string, string> addresses = given.ToDictionary((x) => x.Key, (x) => x.Value, StringComparer.Ordinal);

    public bool Has(string city) => addresses.TryGetValue(city, out var a) && a.Length > 0;

    /// <summary>Where a city's database is, and who we are there: a CloudException when nothing says.</summary>
    public string Address(string city) => addresses.TryGetValue(city, out var a) && a.Length > 0 ? a : throw new CloudException($"Nothing says where {CityOptions.Name(city)}'s database is.");

    /// <summary>One that's been made again is somewhere else (<paramref name="secret"/>: the servers' own login is what's used here).</summary>
    public void Point(string city, string secret, string address)
    {
        if (!secret.Contains("admin", StringComparison.Ordinal)) addresses[city] = address;
    }

    public async Task<string?> AskAsync(string city, string sql, object?[] args, CancellationToken ct, int seconds = 30)
    {
        await using var conn = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(Address(city))
        {
            ApplicationName = "tyrebiter-city", GssEncryptionMode = GssEncryptionMode.Disable, Pooling = false, Timeout = 5, CommandTimeout = seconds,
        }.ConnectionString);
        await conn.OpenAsync(ct);
        await using var batch = new NpgsqlBatch(conn);
        batch.BatchCommands.Add(new NpgsqlBatchCommand("select set_config('role', 'service_role', true)"));
        var ask = new NpgsqlBatchCommand(sql);
        foreach (var x in args) ask.Parameters.Add(x is JsonNode j ? new NpgsqlParameter { Value = j.ToJsonString(), NpgsqlDbType = NpgsqlDbType.Jsonb } : new NpgsqlParameter { Value = x ?? DBNull.Value });
        batch.BatchCommands.Add(ask);
        await using var reader = await batch.ExecuteReaderAsync(ct);
        await reader.NextResultAsync(ct);
        return await reader.ReadAsync(ct) && !await reader.IsDBNullAsync(0, ct) ? reader.GetValue(0).ToString() : null;
    }

    public async Task<JsonObject> ObjectAsync(string city, string sql, object?[] args, CancellationToken ct) => JsonNode.Parse(await AskAsync(city, sql, args, ct) ?? "{}") as JsonObject ?? [];

    /// <summary>Whether it isn't there to be asked (rather than having said no).</summary>
    public static bool Away(Exception e) => e is TimeoutException or IOException or System.Net.Sockets.SocketException or CloudException
        || (e is NpgsqlException && e is not PostgresException) || e is PostgresException { SqlState: "57P01" or "57P02" or "57P03" or "53300" };

    /// <summary>
    /// How long a change takes to reach the copy (thousandths of a second): a moment written down in one, looked for in the other until it's
    /// there. Null when it hadn't after <paramref name="most"/> seconds.
    /// </summary>
    public async Task<long?> BehindAsync(string from, string to, int most, CancellationToken ct, Func<Task>? meanwhile = null)
    {
        var beat = decimal.Parse(await AskAsync(from, "select city_beat()", [], ct) ?? "0", CultureInfo.InvariantCulture);
        var began = Environment.TickCount64;
        while (Environment.TickCount64 - began < most * 1000L)
        {
            if (decimal.TryParse(await AskAsync(to, "select city_beat_seen()", [], ct), NumberStyles.Number, CultureInfo.InvariantCulture, out var seen) && seen >= beat) return Environment.TickCount64 - began;
            await Task.Delay(50, ct);
            if (meanwhile is not null) await meanwhile();
        }
        return null;
    }
}

/// <summary>A city's three services: what they run, how many are kept going, and what they say at their own addresses (never through the edge).</summary>
public sealed class CityServers(CloudRun run, HttpClient http, string edgeSecret)
{
    public static readonly IReadOnlyList<string> Names = ["api", "live", "web"];
    public const string Agent = "Tyrebiter-City";

    private readonly Dictionary<string, string> at = new(StringComparer.Ordinal);

    public CloudRun Run => run;

    public async Task<string> AddressAsync(string service, CancellationToken ct, int tries = 8)
    {
        if (at.TryGetValue(service, out var known)) return known;
        return at[service] = (await run.ServiceAsync(service, ct, tries))["uri"]?.ToString().TrimEnd('/') ?? throw new CloudException($"Google doesn't say where \"{service}\" answers in {run.Region}.");
    }

    /// <summary>
    /// How many of a service are kept going whether or not anybody's asking anything of it. Waking them changes nothing about the version that's up.
    /// Letting them sleep does when that version has some of its own (each new one's given as many as the service had: Updater.cs): the same one, without
    /// them, takes its place, where nobody is.
    /// </summary>
    public async Task KeepAsync(string service, int servers, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var is_ = await run.ServiceAsync(service, ct);
        var own = servers == 0 && CloudRun.KeptOwn(is_) > 0;
        if (CloudRun.Kept(is_) == servers && !own) return;
        await run.ChangeAsync(service, own ? "scaling.minInstanceCount,template,traffic" : "scaling.minInstanceCount", (s) =>
        {
            if (s["scaling"] is not JsonObject scaling) s["scaling"] = scaling = [];
            scaling["minInstanceCount"] = servers;
            if (own) Asleep(s);
        }, seconds, meanwhile, ct);
    }

    /// <summary>A service's newest version with no servers of its own, and everyone there might be sent to it.</summary>
    public static void Asleep(JsonObject service)
    {
        var template = (JsonObject)service["template"]!;
        CloudRun.KeepOwn(template, 0);
        // (Google names each version itself: one that says its own name can't be made again)
        template.Remove("revision");
        service["traffic"] = new JsonArray(new JsonObject { ["type"] = CloudRun.Latest, ["percent"] = 100 });
    }

    /// <summary>What it says to one question, and whether that's an answer; never an exception.</summary>
    public async Task<(int Status, string Body)> AskAsync(string service, string path, int seconds, CancellationToken ct, int tries = 8)
    {
        try
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(seconds));
            using var ask = new HttpRequestMessage(HttpMethod.Get, await AddressAsync(service, limit.Token, tries) + path);
            ask.Headers.UserAgent.Add(new ProductInfoHeaderValue(Agent, "1.0"));
            if (edgeSecret.Length > 0) ask.Headers.Add(EdgeGuard.Header, edgeSecret);
            using var answer = await http.SendAsync(ask, limit.Token);
            return ((int)answer.StatusCode, await answer.Content.ReadAsStringAsync(limit.Token));
        }
        catch (Exception e) when (e is HttpRequestException or IOException or CloudException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return (0, e.Message);
        }
    }

    /// <summary>What a server there says of its own city (/healthz/city): null when none answers.</summary>
    public async Task<JsonObject?> CityAsync(CancellationToken ct, int seconds = 5, int tries = 8)
    {
        var (status, body) = await AskAsync("api", "/healthz/city", seconds, ct, tries);
        try { return status == 200 ? JsonNode.Parse(body) as JsonObject : null; }
        catch (JsonException) { return null; }
    }

    /// <summary>
    /// Until each is ready for people: the API has what's for sale in memory and answers what most people ask for, live prices and the website
    /// answer. In words, what still wasn't after so long.
    /// </summary>
    public async Task<string?> ReadyAsync(int seconds, int pollMs, Func<Task>? meanwhile, CancellationToken ct)
    {
        var until = Environment.TickCount64 + seconds * 1000L;
        (string Service, string Path, string Name)[] all = [("api", "/healthz/ready", "the API"), ("api", "/api/home", "the API's home page"), ("live", "/healthz", "live prices"), ("web", "/", "the website")];
        foreach (var (service, path, name) in all)
            for (var last = (Status: 0, Body: ""); ;)
            {
                last = await AskAsync(service, path, 20, ct);
                if (last.Status == 200) break;
                if (Environment.TickCount64 > until) return $"{name} in {run.Region} wasn't ready after {seconds} seconds ({(last.Status == 0 ? last.Body : $"it answered {last.Status}")})";
                await Task.Delay(pollMs, ct);
                if (meanwhile is not null) await meanwhile();
            }
        return null;
    }
}

/// <summary>Each city's own clock (Cloud Scheduler's jobs that call its API every minute): only the city in charge's goes.</summary>
public sealed class CityClocks(CloudApi google, CityOptions options)
{
    private static readonly string[] Jobs = ["clock", "chores", "sender"];

    public async Task SetAsync(string city, bool going, CancellationToken ct, int tries = 8)
    {
        if (!CityOptions.Pairs(options.Clocks).TryGetValue(city, out var region)) throw new CloudException($"Nothing says where {CityOptions.Name(city)}'s clock is.");
        foreach (var job in Jobs)
            await google.AskAsync(HttpMethod.Post, $"{options.SchedulerUrl}/projects/{options.Project}/locations/{region}/jobs/{Name(city, job)}:{(going ? "resume" : "pause")}", new JsonObject(), ct, tries);
    }

    /// <summary>What a job's called: the first city's are "clock", "chores" and "sender"; the other's have its name after them.</summary>
    public static string Name(string city, string job) => city == "sydney" ? job : $"{job}-{city}";

    /// <summary>Whether a city's clock is going, stopped, or some of each.</summary>
    public async Task<string> SaysAsync(string city, CancellationToken ct)
    {
        if (!CityOptions.Pairs(options.Clocks).TryGetValue(city, out var region)) return "missing";
        var said = new HashSet<string>(StringComparer.Ordinal);
        foreach (var job in Jobs)
            said.Add((await google.FindAsync($"{options.SchedulerUrl}/projects/{options.Project}/locations/{region}/jobs/{Name(city, job)}", ct))?["state"]?.ToString() ?? "missing");
        return said.Count > 1 ? "some" : said.First() switch { "ENABLED" => "going", "PAUSED" => "stopped", var x => x };
    }
}
