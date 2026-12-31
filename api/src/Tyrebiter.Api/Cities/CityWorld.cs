using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>It can't be done, and why, for whoever asked: nothing's been changed, or it's all been put back as it was.</summary>
public sealed class CityStopException(string why) : Exception(why);

/// <summary>
/// Both cities, as the jobs that look after them see them: the databases and what Google lets us do with them, the servers, the clocks, the
/// edge's door, and the word kept outside both. Everything's asked by published addresses, so a rehearsal stands in for all of it.
/// </summary>
public sealed class CityWorld
{
    private readonly Dictionary<string, CityServers> servers = new(StringComparer.Ordinal);

    public CityWorld(HttpClient http, HttpClient plain, CityOptions options, IReadOnlyDictionary<string, string> addresses, string edgeSecret, Action<string> say)
    {
        (Options, Say, Plain) = (options, say, plain);
        var token = new CloudToken(options.Token);
        Google = new CloudApi(http, token, options.Pace.PollMs, say);
        Store = new CityStore(http, options, token);
        Databases = new CityDatabases(addresses);
        AlloyDb = new AlloyDb(Google, options);
        Clocks = new CityClocks(Google, options);
        Door = new EdgeDoor(http, options);
        foreach (var (city, region) in options.Regions) servers[city] = new CityServers(new CloudRun(Google, options.Project, region, options.RunUrl, options.Pace.PollMs, say), plain, edgeSecret);
    }

    public CityOptions Options { get; }
    public Action<string> Say { get; }
    public CloudApi Google { get; }
    public CityStore Store { get; }
    public CityDatabases Databases { get; }
    public AlloyDb AlloyDb { get; }
    public CityClocks Clocks { get; }
    public EdgeDoor Door { get; }

    /// <summary>For looking at the site as anybody would.</summary>
    public HttpClient Plain { get; }

    public CityServers Servers(string city) => servers.TryGetValue(city, out var s) ? s : throw new CloudException($"Nothing says where {CityOptions.Name(city)} is.");

    public string Region(string city) => Options.Regions.TryGetValue(city, out var r) ? r : throw new CloudException($"Nothing says where {CityOptions.Name(city)} is.");

    /// <summary>The other one of the two (or the same one, when that's all there is: backups are looked through with only one city too).</summary>
    public string Other(string city) => Options.Regions.Keys.FirstOrDefault((c) => c != city) ?? city;

    public async Task<(Marker? Marker, long Generation)> MarkerAsync(CancellationToken ct)
    {
        for (var go = 1; ; go++)
            try
            {
                var kept = await Store.ReadAsync(CityStore.InCharge, ct);
                return (Marker.From(kept?.Value), kept?.Generation ?? 0);
            }
            catch (Exception e) when (go < 6 && (e is CloudException or HttpRequestException or IOException || (e is OperationCanceledException && !ct.IsCancellationRequested)))
            {
                await Task.Delay(TimeSpan.FromSeconds(go), ct);
            }
    }

    /// <summary>
    /// Says which city's in charge, once: whoever says it says which word it's changing, so nobody's is ever written over. Said twice (one
    /// that's carrying on) is nothing.
    /// </summary>
    public async Task SayInChargeAsync(Marker next, string by, CancellationToken ct)
    {
        for (var go = 1; ; go++)
        {
            var (was, generation) = await MarkerAsync(ct);
            if (was is not null && was.City == next.City && was.Turn == next.Turn && was.Clusters.OrderBy((x) => x.Key, StringComparer.Ordinal).SequenceEqual(next.Clusters.OrderBy((x) => x.Key, StringComparer.Ordinal))) return;
            if (was is not null && was.Turn > next.Turn) throw new CityStopException($"It's been moved again since (turn {was.Turn}).");
            try
            {
                if (await Store.WriteAsync(CityStore.InCharge, next.Json(by), generation, ct) is not null) return;
            }
            catch (Exception e) when (go < 8 && e is CloudException or HttpRequestException or IOException)
            {
                Say($"{e.Message}. Saying it again.");
            }
            await Task.Delay(TimeSpan.FromMilliseconds(500 * Math.Min(go, 6)), ct);
        }
    }

    /// <summary>
    /// Puts a city's servers on the versions people are on in the other: what's in them, and what its jobs run. They answer nobody, so nobody's
    /// sent a few at a time. What was changed.
    /// </summary>
    public async Task<IReadOnlyList<string>> SameAsync(string from, string to, Func<Task>? meanwhile, CancellationToken ct)
    {
        var changed = new List<string>();
        var (there, here) = (Servers(from).Run, Servers(to).Run);
        string? api = null;
        foreach (var name in CityServers.Names)
        {
            if (await there.ImageAsync(name, await there.ServiceAsync(name, ct), ct) is not { } on) continue;
            var image = ImageIn(on, from, to);
            if (name == "api") api = image;
            var service = await here.ServiceAsync(name, ct);
            var had = await here.ImageAsync(name, service, ct);
            if (had == image && Newest(service)) continue;
            await here.ChangeAsync(name, "template,traffic,annotations", (s) =>
            {
                // (the one it was on, for whoever has to put it back there with nothing but Google to go by: Updater.BlindAsync)
                if (had is not null && had != image)
                {
                    if (s["annotations"] is not JsonObject notes) s["annotations"] = notes = [];
                    notes[Updater.Was] = CloudRun.Serving(s);
                }
                s["template"]!["containers"]![0]!["image"] = image;
                CityServers.Asleep(s);
            }, Options.Pace.Wake, meanwhile, ct);
            changed.Add(name);
        }
        // (what each job runs is the API's own image)
        if (api is not null)
            foreach (var job in (string[])["database", "update", "backup", "city"])
                try { await here.JobImageAsync(job, api, ct); }
                catch (CloudException e) when (e.Message.StartsWith("Google answered 404", StringComparison.Ordinal)) { /* it isn't set up there */ }
        return changed;
    }

    /// <summary>Whether everyone there would be sent to the newest there is: how a city nobody's in is left.</summary>
    private static bool Newest(JsonObject service) => (service["traffic"] as JsonArray ?? []) is var t && (t.Count == 0 || (t.Count == 1 && t[0]?["type"]?.ToString() == CloudRun.Latest));

    /// <summary>The same image as it's kept in the other city: known by what's in it, so it's the same one wherever it is.</summary>
    internal string ImageIn(string image, string from, string to) => image.Replace($"{Region(from)}-docker.pkg.dev/", $"{Region(to)}-docker.pkg.dev/", StringComparison.Ordinal);

    /// <summary>Which city's API answers people now, through the edge, or null when it doesn't say.</summary>
    public async Task<string?> SeenAsync(CancellationToken ct)
    {
        if (Options.SiteUrl.Length == 0) return null;
        try
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(8));
            using var ask = new HttpRequestMessage(HttpMethod.Get, $"{Options.SiteUrl}/api/health?city={DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture)}");
            ask.Headers.UserAgent.ParseAdd($"{CityServers.Agent}/1.0");
            using var answer = await Plain.SendAsync(ask, limit.Token);
            return JsonNode.Parse(await answer.Content.ReadAsStringAsync(limit.Token))?["city"]?.ToString();
        }
        catch (Exception e) when (e is HttpRequestException or IOException or System.Text.Json.JsonException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return null;
        }
    }

    /// <summary>How many of each service are kept going in the city in charge.</summary>
    public IEnumerable<(string Name, int Servers)> Kept => CityOptions.Pairs(Options.Servers).Select((x) => (x.Key, int.Parse(x.Value, CultureInfo.InvariantCulture)));

    public async Task KeepAsync(string city, bool going, Func<Task>? meanwhile, CancellationToken ct)
    {
        foreach (var (name, n) in Kept) await Servers(city).KeepAsync(name, going ? n : 0, Options.Pace.Wake, meanwhile, ct);
    }

    /// <summary>
    /// A city nobody's in left costing as little as it can while it's still ready for them: none of its servers kept going, and its database, while it's
    /// only a copy, as small as one's kept. Whether the copy had to be made smaller.
    /// </summary>
    public async Task<bool> RestAsync(string city, string cluster, Func<Task>? meanwhile, CancellationToken ct)
    {
        await KeepAsync(city, going: false, meanwhile, ct);
        return Options.Processors > 0 && AlloyDb.IsCopy(await AlloyDb.ClusterAsync(Region(city), cluster, ct))
            && await AlloyDb.SizeAsync(Region(city), cluster, Options.CopyProcessors, inCharge: false, Options.Pace.Copy, meanwhile, ct);
    }

    /// <summary>That city's servers and jobs told where its database is: a new version of the secret that says so, and new servers that have read it.</summary>
    public async Task PointAsync(string city, string address, CancellationToken ct)
    {
        foreach (var secret in CityOptions.Pairs(Options.Secrets).TryGetValue(city, out var names) ? names.Split('+') : [])
        {
            var at = $"{Options.SecretUrl}/projects/{Options.Project}/secrets/{secret}";
            var now = Encoding.UTF8.GetString(Convert.FromBase64String((await Google.AskAsync(HttpMethod.Get, $"{at}/versions/latest:access", null, ct))["payload"]?["data"]?.ToString() ?? ""));
            var next = new NpgsqlConnectionStringBuilder(now) { Host = address.Split(':')[0] };
            if (address.Split(':') is [_, var port]) next.Port = int.Parse(port, CultureInfo.InvariantCulture);
            Databases.Point(city, secret, next.ConnectionString);
            if (next.ConnectionString == new NpgsqlConnectionStringBuilder(now).ConnectionString) continue;
            await Google.AskAsync(HttpMethod.Post, $"{at}:addVersion", new JsonObject { ["payload"] = new JsonObject { ["data"] = Convert.ToBase64String(Encoding.UTF8.GetBytes(next.ConnectionString)) } }, ct);
        }
        foreach (var service in (string[])["api", "live"])
            await Servers(city).Run.ChangeAsync(service, "template,traffic", (s) =>
            {
                var template = (JsonObject)s["template"]!;
                template.Remove("revision");
                if (template["annotations"] is not JsonObject notes) template["annotations"] = notes = [];
                notes["tyrebiter-database"] = address;
                s["traffic"] = new JsonArray(new JsonObject { ["type"] = CloudRun.Latest, ["percent"] = 100 });
            }, Options.Pace.Wake, null, ct);
    }

    /// <summary>"6:41:07 pm on 31 December (Brisbane time)".</summary>
    public static string Brisbane(DateTimeOffset at) =>
        at.ToOffset(TimeSpan.FromHours(10)).ToString("h:mm:ss tt 'on' d MMMM", CultureInfo.InvariantCulture).Replace("AM", "am", StringComparison.Ordinal).Replace("PM", "pm", StringComparison.Ordinal) + " (Brisbane time)";

    public static string Time(DateTimeOffset at) => at.UtcDateTime.ToString("O", CultureInfo.InvariantCulture);
}
