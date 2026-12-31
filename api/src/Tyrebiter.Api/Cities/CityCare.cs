using System.Globalization;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// Looking after the city nobody's in, so it's ready if it's ever needed (the job "city", run there):
/// <para>
/// <b>check</b>, once a day: that its database is a copy of the one people are using, and how far behind it is; that its servers run the same
/// versions, start, and answer; that nothing there's been left going that costs us for nothing; that the edge and the clocks are as they should be.
/// What it can put right it does; the rest is Site health's to say. A move can be asked for while it's looking, and never waits for it: it changes
/// nothing once there's one.
/// </para>
/// <para>
/// <b>again</b>: a new copy of the database made there, once a city that was lost is back (its old one stays as it is, for a person to look
/// through and then delete: nothing here ever deletes a database), and the first time too.
/// </para>
/// </summary>
public sealed class CityCare(CityWorld world)
{
    private readonly CityOptions options = world.Options;
    private static string Name(string city) => CityOptions.Name(city);

    /// <summary>What's wrong, if anything; and it's all written down in the database that's in charge.</summary>
    public async Task<IReadOnlyList<string>> CheckAsync(CancellationToken ct)
    {
        var problems = new List<string>();
        var facts = new JsonObject();
        var marker = (await world.MarkerAsync(ct)).Marker ?? await FirstAsync(ct);
        var (here, there) = (marker.City, world.Other(marker.City));
        facts["city"] = here;
        facts["other"] = there;
        async Task TryAsync(string what, Func<Task> look)
        {
            try { await look(); }
            catch (Exception e) when (e is CloudException or HttpRequestException or NpgsqlException or TimeoutException or IOException)
            {
                problems.Add($"{what}: {e.Message.TrimEnd('.')}");
            }
        }

        if (await OvertakenAsync(marker, ct)) throw new CityStopException(Later);
        if (await MovingAsync(ct) is { } half) problems.Add($"A move to {Name(half["to"]!.ToString())} stopped half way, and nobody's carried on with it");

        if (!string.Equals(await world.Databases.AskAsync(here, "select city_now($1)", [here], ct), $"here {marker.Turn}", StringComparison.Ordinal))
            problems.Add($"{Name(here)}'s database doesn't say it's in charge at turn {marker.Turn}, which is what's kept outside both");

        await TryAsync($"{Name(here)}'s own backups couldn't be looked at", async () =>
        {
            if (await world.AlloyDb.BackedUpAsync(world.Region(here), marker.Clusters.GetValueOrDefault(here, options.Cluster), options.Pace.Switch, null, ct)) world.Say($"{Name(here)}'s database wasn't keeping its own backups: it is now.");
        });

        // the other one's database, or what it would be made from (one's made there to go home to even when none's kept)
        var (region, cluster) = (world.Region(there), marker.Clusters.GetValueOrDefault(there, options.Cluster));
        var standing = options.Standby;
        if (!standing) await TryAsync($"{Name(there)}'s database couldn't be looked for", async () => standing = AlloyDb.IsCopy(await world.AlloyDb.ClusterAsync(region, cluster, ct)));
        if (!standing) await TryAsync($"The backups kept in {Name(there)} couldn't be looked at", async () =>
        {
            var newest = await world.AlloyDb.NewestAsync(region, Of(here, marker), ct);
            if (newest is null) problems.Add($"There's no backup of the database kept in {Name(there)}");
            else
            {
                facts["backup"] = CityWorld.Time(AlloyDb.TakenAt(newest));
                if (AlloyDb.TakenAt(newest) < DateTimeOffset.UtcNow.AddHours(-options.Old)) problems.Add($"The newest backup kept in {Name(there)} is more than {options.Old} hours old");
            }
        });
        else await TryAsync($"{Name(there)}'s database couldn't be looked at", async () =>
        {
            var found = await world.AlloyDb.ClusterAsync(region, cluster, ct);
            facts["copy"] = found is null ? "none" : AlloyDb.IsCopy(found) ? found["state"]?.ToString() ?? "READY" : "its own";
            if (found is null) problems.Add($"There's no copy of the database in {Name(there)} (\"{cluster}\")");
            else if (!AlloyDb.IsCopy(found)) problems.Add($"The database in {Name(there)} isn't a copy: it's the one it was left with. Make a new one there (\"again\")");
            else
            {
                if (await world.Databases.BehindAsync(here, there, options.Pace.CatchUp, ct) is { } behind) facts["behind"] = behind;
                else problems.Add($"{Name(there)}'s copy is more than {options.Pace.CatchUp} seconds behind");
                var machine = await world.AlloyDb.InstanceAsync(region, cluster, options.Instance, ct);
                if ((int?)machine?["machineConfig"]?["cpuCount"] is { } processors) facts["processors"] = processors;
            }
        });

        // its servers: the same versions, and they start and answer (asking wakes them; they go back to sleep by themselves)
        await TryAsync($"{Name(there)}'s servers couldn't be looked at", async () =>
        {
            var changed = await StillAsync(marker, ct) ? await world.SameAsync(here, there, null, ct) : [];
            if (changed.Count > 0) facts["changed"] = new JsonArray([.. changed.Select((x) => (JsonNode)x)]);
            // (with no database there they've nothing to answer with)
            if (!standing) return;
            if (await world.Servers(there).ReadyAsync(options.Pace.Wake, options.Pace.PollMs, null, ct) is { } why) problems.Add($"{char.ToUpperInvariant(why[0])}{why[1..]}");
            else if (await world.Servers(there).CityAsync(ct) is not { } said) problems.Add($"{Name(there)}'s servers don't say which city they're in");
            else if (said["city"]?.ToString() != there) problems.Add($"{Name(there)}'s servers think they're in \"{said["city"]}\", so they'd never take charge");
            else if (said["in_charge"]?.GetValue<bool>() == true) problems.Add($"{Name(there)}'s servers think they're in charge as well");
        });

        // where people are sent, and whose clock's going
        await TryAsync("The edge couldn't be asked where it sends people", async () =>
        {
            if (!world.Door.Ready) problems.Add("Nothing says how to send people to the other city: the edge's list and token aren't set");
            else if (await world.Door.SaysAsync(ct) is var says && says != here && !(says is null && marker.Turn == 1)) problems.Add($"The edge's list sends people to {(says is null ? "nowhere in particular" : Name(says))}, not {Name(here)}");
        });
        await TryAsync("The clocks couldn't be looked at", async () =>
        {
            if (await world.Clocks.SaysAsync(here, ct) is var ours and not "going") problems.Add($"{Name(here)}'s clock is {ours}");
            // (one that was lost comes back with its clock going, and is told each minute that it isn't in charge)
            if (await world.Clocks.SaysAsync(there, ct) is var theirs and not "stopped")
            {
                if (theirs is not ("going" or "some")) problems.Add($"{Name(there)}'s clock is {theirs}");
                else if (await StillAsync(marker, ct)) await world.Clocks.SetAsync(there, going: false, ct);
            }
        });

        // the one people are using is ready for whoever comes next, however quiet it's been; and the other's put to rest. (Terraform, run as if they
        // were in the other one, has it the wrong way round; and a move that was put back, or a city that's come back, leaves it costing as much)
        await TryAsync($"{Name(here)}'s servers couldn't be kept going", async () =>
        {
            if (await StillAsync(marker, ct)) await world.KeepAsync(here, going: true, null, ct);
        });
        await TryAsync($"{Name(there)} couldn't be put to rest", async () =>
        {
            if (!await StillAsync(marker, ct) || !await world.RestAsync(there, cluster, null, ct)) return;
            facts["processors"] = options.CopyProcessors;
            world.Say($"{Name(there)}'s copy had been left as big as the one people are using: it's small again ({options.CopyProcessors} processors).");
        });

        if (await OvertakenAsync(marker, ct)) throw new CityStopException(Later);
        facts["problems"] = new JsonArray([.. problems.Select((x) => (JsonNode)x)]);
        await world.Databases.AskAsync(here, "select city_checked($1)::text", [facts], ct);
        facts["at"] = CityWorld.Time(DateTimeOffset.UtcNow);
        await world.Store.WriteAsync(CityStore.Look, facts, (await world.Store.ReadAsync(CityStore.Look, ct))?.Generation ?? 0, ct);
        world.Say(problems.Count == 0
            ? $"{Name(there)}'s ready{((long?)facts["behind"] is { } ms ? $": its copy is {(ms / 1000.0).ToString("0.0", CultureInfo.InvariantCulture)} seconds behind" : ", with a backup to begin from")}."
            : $"{Name(there)} isn't ready:\n  {string.Join("\n  ", problems)}");
        return problems;
    }

    private const string Later = "Everyone's being moved just now, or has just been, so this look's left for later.";

    /// <summary>A move that isn't finished, whether or not anything's still doing it.</summary>
    private async Task<JsonObject?> MovingAsync(CancellationToken ct) => (await world.Store.ReadAsync(CityStore.Moving, ct))?.Value is { } m && m["status"]?.ToString() == "going" ? m : null;

    private async Task<bool> SameTurnAsync(Marker marker, CancellationToken ct) => (await world.MarkerAsync(ct)).Marker is { } now && now.City == marker.City && now.Turn == marker.Turn;

    /// <summary>
    /// Whether nobody's in the other city yet, or on their way there: asked just before anything's changed that would get in the way of a move that's
    /// been begun, or done, since this look was (or of one that's stopped half way, and is to be carried on with).
    /// </summary>
    private async Task<bool> StillAsync(Marker marker, CancellationToken ct) => await MovingAsync(ct) is null && await SameTurnAsync(marker, ct);

    /// <summary>Whether somebody's moving everyone now, or has since this look began: what it finds is how things were.</summary>
    private async Task<bool> OvertakenAsync(Marker marker, CancellationToken ct) => !await SameTurnAsync(marker, ct)
        || (await MovingAsync(ct) is { } m && DateTimeOffset.UtcNow - DateTimeOffset.Parse(m["seen"]!.ToString(), CultureInfo.InvariantCulture) < TimeSpan.FromSeconds(options.Pace.Unheard));

    /// <summary>The very first look: the city whose database can be written to is the one in charge. Said in the database, and outside both.</summary>
    private async Task<Marker> FirstAsync(CancellationToken ct)
    {
        foreach (var city in options.Regions.Keys)
        {
            string? now;
            try { now = await world.Databases.AskAsync(city, "select city_now($1)", [city], ct, 10); }
            catch (Exception e) when (CityDatabases.Away(e)) { continue; }
            if (now is null || !now.StartsWith("here", StringComparison.Ordinal)) continue;
            await world.Databases.AskAsync(city, "select city_start($1)::text", [city], ct);
            var first = new Marker(city, 1, options.Regions.Keys.ToDictionary((c) => c, (_) => options.Cluster, StringComparer.Ordinal));
            await world.SayInChargeAsync(first, "the first look", ct);
            if (world.Door.Ready) await world.Door.SendToAsync(city, ct);
            world.Say($"{Name(city)}'s in charge: it's said so in its database, and outside both cities.");
            return first;
        }
        throw new CityStopException("Neither city has a database that can be written to.");
    }

    /// <summary>A city's database, by Google's whole name for it.</summary>
    private string Of(string city, Marker marker) => $"{world.AlloyDb.Place(world.Region(city))}/clusters/{marker.Clusters.GetValueOrDefault(city, options.Cluster)}";

    /// <summary>A new copy of the database that's in charge, in the other city, and that city's servers told where it is.</summary>
    public async Task AgainAsync(CancellationToken ct)
    {
        var marker = (await world.MarkerAsync(ct)).Marker ?? await FirstAsync(ct);
        var (here, there) = (marker.City, world.Other(marker.City));
        var region = world.Region(there);
        var was = marker.Clusters.GetValueOrDefault(there, options.Cluster);
        var old = await world.AlloyDb.ClusterAsync(region, was, ct);
        if (AlloyDb.IsCopy(old) && old?["state"]?.ToString() is null or "READY" && await world.AlloyDb.InstanceAsync(region, was, options.Instance, ct) is not null) throw new CityStopException($"There's a copy in {Name(there)} already (\"{was}\").");
        var of = Of(here, marker);
        var name = was;
        if (old is not null && !AlloyDb.IsCopy(old))
        {
            // what it was left with is backed up whole, and stays as it is: whatever was done there in its last moments is only there
            var kept = $"left-{was}-{DateTimeOffset.UtcNow.ToString("yyyyMMdd", CultureInfo.InvariantCulture)}";
            world.Say($"What {Name(there)} was left with (\"{was}\") is backed up first, as \"{kept}\".");
            await world.AlloyDb.BackUpAsync($"{world.AlloyDb.Place(region)}/clusters/{was}", region, kept, options.Pace.Copy, null, ct);
            name = $"{options.Cluster}-{marker.Turn}";
            for (var n = 2; await world.AlloyDb.ClusterAsync(region, name, ct) is { } taken && !AlloyDb.IsCopy(taken); n++) name = $"{options.Cluster}-{marker.Turn}-{n}";
        }
        world.Say($"Making a copy of {Name(here)}'s database in {Name(there)}, as \"{name}\". That takes from a few minutes to a few hours.");
        await world.AlloyDb.CopyAsync(region, name, of, options.CopyProcessors, options.Pace.Copy, null, ct);
        var at = (await world.AlloyDb.InstanceAsync(region, name, options.Instance, ct))?["ipAddress"]?.ToString() ?? throw new CloudException("Google doesn't say where the new copy answers.");
        await world.PointAsync(there, at, ct);
        try { await world.Clocks.SetAsync(there, going: false, ct); }
        catch (CloudException e) { world.Say($"{Name(there)}'s clock couldn't be stopped, and does nothing there: {e.Message}"); }
        await world.SayInChargeAsync(marker with { Clusters = marker.Clusters.ToDictionary((x) => x.Key, (x) => x.Key == there ? name : x.Value, StringComparer.Ordinal) }, "a new copy", ct);
        world.Say($"{Name(there)} has a copy again (\"{name}\"){(name == was ? "" : $". The one it was left with, \"{was}\", is there until somebody deletes it: it's costing us as much as it did")}.");
    }
}
