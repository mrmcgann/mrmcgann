using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// The little of AlloyDB's own controls the backup city uses, by its published addresses (its API, v1): the database in each city, the two
/// changing places, a copy let go of, a copy made again, and backups. Nothing here can delete a database but one it made itself to look
/// through a backup (<see cref="Checking"/>): the old city's, once everyone's been moved, is a person's to delete.
/// </summary>
public sealed class AlloyDb(CloudApi google, CityOptions options)
{
    /// <summary>What a database made only to look through a backup is called: nothing else is ever deleted.</summary>
    public const string Checking = "check-";

    public string Place(string region) => $"projects/{options.Project}/locations/{region}";

    private string At(string region, string cluster) => $"{options.DatabaseUrl}/{Place(region)}/clusters/{cluster}";

    // ---- what's there

    /// <summary>The database in a region, or null when there isn't one by that name.</summary>
    public Task<JsonObject?> ClusterAsync(string region, string cluster, CancellationToken ct, int tries = 8) => google.FindAsync(At(region, cluster), ct, tries);

    public Task<JsonObject?> InstanceAsync(string region, string cluster, string instance, CancellationToken ct, int tries = 8) => google.FindAsync($"{At(region, cluster)}/instances/{instance}", ct, tries);

    /// <summary>Whether it's a copy of another (SECONDARY) rather than the one that's written to.</summary>
    public static bool IsCopy(JsonObject? cluster) => cluster?["clusterType"]?.ToString() == "SECONDARY";

    /// <summary>Whether a machine has another beside it, in another zone, to carry on from if it stops.</summary>
    public static bool Spare(JsonObject? machine) => machine?["availabilityType"]?.ToString() == "REGIONAL";

    public async Task<IReadOnlyList<JsonObject>> ClustersAsync(string region, CancellationToken ct) =>
        [.. ((await google.AskAsync(HttpMethod.Get, $"{options.DatabaseUrl}/{Place(region)}/clusters", null, ct))["clusters"] as JsonArray ?? []).OfType<JsonObject>()];

    // ---- changing which one's written to

    /// <summary>The two change places with nothing lost: the copy's the one that's written to, and the other becomes its copy.</summary>
    public Task SwitchAsync(string region, string cluster, int seconds, Func<Task>? meanwhile, CancellationToken ct) => ChangeAsync(region, cluster, HttpMethod.Post, ":switchover", Asked, seconds, meanwhile, ct);

    /// <summary>A copy's let go of, and is a database of its own from then on, whatever's become of the one it was a copy of.</summary>
    public Task LetGoAsync(string region, string cluster, int seconds, Func<Task>? meanwhile, CancellationToken ct) => ChangeAsync(region, cluster, HttpMethod.Post, ":promote", Asked, seconds, meanwhile, ct);

    /// <summary>(One name for one asking: asked again because no answer came, Google knows it's the same one.)</summary>
    private static JsonObject Asked() => new() { ["requestId"] = Guid.NewGuid().ToString() };

    /// <summary>
    /// Something changed about a database or its machine, begun and waited for. Google won't begin one thing while it's still at another (the machine being
    /// made bigger for a move, and then the city goes), and that can be minutes: it's asked again until that's done with, rather than given up on.
    /// </summary>
    private async Task ChangeAsync(string region, string cluster, HttpMethod method, string what, Func<JsonObject> body, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        JsonObject? begun = null;
        var calm = false;
        for (var until = Environment.TickCount64 + seconds * 1000L; begun is null;)
        {
            try
            {
                begun = await google.AskAsync(method, $"{At(region, cluster)}{what}", body(), ct);
            }
            catch (CloudException) when (Environment.TickCount64 < until)
            {
                // (one that isn't busy has said no, unless it finished just as it was asked: once more, to be sure)
                var busy = Busy(await ClusterAsync(region, cluster, ct)) || Busy(await InstanceAsync(region, cluster, options.Instance, ct));
                if (!busy && calm) throw;
                calm = !busy;
                await Task.Delay(options.Pace.PollMs, ct);
                if (meanwhile is not null) await meanwhile();
            }
        }
        await google.WaitAsync(options.DatabaseUrl, begun, seconds, meanwhile, ct);
    }

    /// <summary>Whether Google's in the middle of something with a database, or a machine.</summary>
    private static bool Busy(JsonObject? it) => it is not null && (it["state"]?.ToString() is not (null or "READY") || it["reconciling"]?.GetValue<bool>() == true);

    /// <summary>A new copy, in a region, of a database in another: the cluster, then its machine. Asked again, it carries on from what's there.</summary>
    public async Task CopyAsync(string region, string cluster, string of, int processors, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        if (await ClusterAsync(region, cluster, ct) is null)
            await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Post, $"{options.DatabaseUrl}/{Place(region)}/clusters:createsecondary?clusterId={cluster}", new JsonObject
            {
                ["networkConfig"] = new JsonObject { ["network"] = options.Network },
                ["secondaryConfig"] = new JsonObject { ["primaryClusterName"] = of },
                // (a copy can't have backups of its own: BackedUpAsync() gives it them once it's in charge)
                ["continuousBackupConfig"] = new JsonObject { ["enabled"] = false },
            }, ct), seconds, meanwhile, ct);
        if (await InstanceAsync(region, cluster, options.Instance, ct) is null)
            await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Post, $"{At(region, cluster)}/instances:createsecondary?instanceId={options.Instance}", new JsonObject
            {
                ["instanceType"] = "SECONDARY", ["availabilityType"] = "ZONAL", ["machineConfig"] = new JsonObject { ["cpuCount"] = processors },
                ["databaseFlags"] = new JsonObject { ["max_connections"] = options.Connections.ToString(CultureInfo.InvariantCulture) },
            }, ct), seconds, meanwhile, ct);
    }

    /// <summary>
    /// A database's machine made as big as it's to be, with another beside it in case it stops when it's the one in charge, or none while it's only a
    /// copy (AlloyDB does it while it's in use, with a moment's pause). Whether it had to be.
    /// </summary>
    public async Task<bool> SizeAsync(string region, string cluster, int processors, bool inCharge, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var (now, kind) = (await InstanceAsync(region, cluster, options.Instance, ct), inCharge ? "REGIONAL" : "ZONAL");
        if ((int?)now?["machineConfig"]?["cpuCount"] == processors && Spare(now) == inCharge) return false;
        await ChangeAsync(region, cluster, HttpMethod.Patch, $"/instances/{options.Instance}?updateMask=machineConfig.cpuCount,availabilityType",
            () => new JsonObject { ["machineConfig"] = new JsonObject { ["cpuCount"] = processors }, ["availabilityType"] = kind }, seconds, meanwhile, ct);
        return true;
    }

    /// <summary>
    /// A database that's in charge keeps backups of its own: every moment of the last fortnight, and each night's for a month, as infra/database.tf
    /// says. A copy has none, so one that's taken over is given them. Whether it had to be.
    /// </summary>
    public async Task<bool> BackedUpAsync(string region, string cluster, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        var now = await ClusterAsync(region, cluster, ct);
        if (now?["continuousBackupConfig"]?["enabled"]?.GetValue<bool>() == true && now["automatedBackupPolicy"]?["enabled"]?.GetValue<bool>() == true) return false;
        await ChangeAsync(region, cluster, HttpMethod.Patch, "?updateMask=continuousBackupConfig,automatedBackupPolicy", () => new JsonObject
        {
            ["continuousBackupConfig"] = new JsonObject { ["enabled"] = true, ["recoveryWindowDays"] = 14 },
            ["automatedBackupPolicy"] = new JsonObject
            {
                ["enabled"] = true, ["location"] = region, ["backupWindow"] = "3600s",
                ["weeklySchedule"] = new JsonObject
                {
                    ["daysOfWeek"] = new JsonArray("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"), ["startTimes"] = new JsonArray(new JsonObject { ["hours"] = 2 }),
                },
                ["quantityBasedRetention"] = new JsonObject { ["count"] = 30 },
            },
        }, seconds, meanwhile, ct);
        return true;
    }

    // ---- backups

    /// <summary>A whole backup of a database, kept in whichever region's asked for.</summary>
    public async Task BackUpAsync(string of, string region, string name, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        if (await google.FindAsync($"{options.DatabaseUrl}/{Place(region)}/backups/{name}", ct) is not null) return;
        await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Post, $"{options.DatabaseUrl}/{Place(region)}/backups?backupId={name}",
            new JsonObject { ["clusterName"] = of, ["type"] = "ON_DEMAND", ["displayName"] = name }, ct), seconds, meanwhile, ct);
    }

    /// <summary>Whether two names are one database's: Google says a project by its number in some places, and by its name in others.</summary>
    public static bool Same(string? a, string? b) => a is not null && b is not null && string.Equals(Within(a), Within(b), StringComparison.Ordinal);

    private static string Within(string name) => name.IndexOf("/locations/", StringComparison.Ordinal) is >= 0 and var at ? name[at..] : name;

    /// <summary>The newest backup of a database that's kept in a region, or null.</summary>
    public async Task<JsonObject?> NewestAsync(string region, string of, CancellationToken ct) => (await BackupsAsync(region, ct)).FirstOrDefault((b) => Same(b["clusterName"]?.ToString(), of));

    /// <summary>The backups kept in a region that can be put back, newest first.</summary>
    public async Task<IReadOnlyList<JsonObject>> BackupsAsync(string region, CancellationToken ct) =>
        [.. ((await google.AskAsync(HttpMethod.Get, $"{options.DatabaseUrl}/{Place(region)}/backups?pageSize=500", null, ct))["backups"] as JsonArray ?? []).OfType<JsonObject>()
            .Where((b) => b["state"]?.ToString() is null or "READY").OrderByDescending((b) => TakenAt(b))];

    public static DateTimeOffset TakenAt(JsonObject backup) =>
        DateTimeOffset.TryParse(backup["createCompletionTime"]?.ToString() ?? backup["createTime"]?.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : DateTimeOffset.MinValue;

    public async Task ForgetBackupAsync(string name, int seconds, CancellationToken ct) =>
        await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Delete, $"{options.DatabaseUrl}/{name}", null, ct), seconds, null, ct);

    /// <summary>A backup put back as a database of its own, to look through: where it answers.</summary>
    public Task<string> PutBackAsync(string backup, string region, string cluster, int processors, int seconds, Func<Task>? meanwhile, CancellationToken ct) => cluster.StartsWith(Checking, StringComparison.Ordinal)
        ? RestoreAsync(backup, region, cluster, processors, inCharge: false, seconds, meanwhile, ct)
        : throw new InvalidOperationException($"A backup to look through is only ever put back as something called {Checking}…, never over anything.");

    /// <summary>
    /// A backup put back as a new database, the cluster and then its machine: to look through, or (<paramref name="inCharge"/>) to carry on from when
    /// a city's gone and the other has no copy of its own. Never over one that's there: asked again, it carries on from what's there.
    /// </summary>
    public async Task<string> RestoreAsync(string backup, string region, string cluster, int processors, bool inCharge, int seconds, Func<Task>? meanwhile, CancellationToken ct)
    {
        if (await ClusterAsync(region, cluster, ct) is null)
            await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Post, $"{options.DatabaseUrl}/{Place(region)}/clusters:restore", new JsonObject
            {
                ["clusterId"] = cluster,
                ["cluster"] = new JsonObject
                {
                    ["databaseVersion"] = "POSTGRES_16", ["networkConfig"] = new JsonObject { ["network"] = options.Network },
                    // (one to look through is gone within hours, and nothing's kept of it; one to carry on from is given its own as it takes charge)
                    ["continuousBackupConfig"] = new JsonObject { ["enabled"] = false }, ["automatedBackupPolicy"] = new JsonObject { ["enabled"] = false },
                },
                ["backupSource"] = new JsonObject { ["backupName"] = backup },
            }, ct), seconds, meanwhile, ct);
        for (var until = Environment.TickCount64 + seconds * 1000L; (await ClusterAsync(region, cluster, ct))?["state"]?.ToString() is not (null or "READY");)
        {
            if (Environment.TickCount64 > until) throw new CloudException($"\"{cluster}\" wasn't put back within {seconds} seconds.");
            await Task.Delay(options.Pace.PollMs, ct);
            if (meanwhile is not null) await meanwhile();
        }
        if (await InstanceAsync(region, cluster, options.Instance, ct) is null)
            await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Post, $"{At(region, cluster)}/instances?instanceId={options.Instance}", new JsonObject
            {
                ["instanceType"] = "PRIMARY", ["availabilityType"] = inCharge ? "REGIONAL" : "ZONAL", ["machineConfig"] = new JsonObject { ["cpuCount"] = processors },
                ["databaseFlags"] = new JsonObject { ["max_connections"] = options.Connections.ToString(CultureInfo.InvariantCulture) },
            }, ct), seconds, meanwhile, ct);
        return (await InstanceAsync(region, cluster, options.Instance, ct))?["ipAddress"]?.ToString() ?? throw new CloudException("Google didn't say where the one that was put back answers.");
    }

    /// <summary>One that was made to look through a backup is done with. Nothing else can be deleted here.</summary>
    public async Task DoneWithAsync(string region, string cluster, int seconds, CancellationToken ct)
    {
        if (!cluster.StartsWith(Checking, StringComparison.Ordinal)) throw new InvalidOperationException($"\"{cluster}\" isn't one that was made to look through a backup: it's never deleted here.");
        await google.WaitAsync(options.DatabaseUrl, await google.AskAsync(HttpMethod.Delete, $"{At(region, cluster)}?force=true", null, ct), seconds, null, ct);
    }
}
