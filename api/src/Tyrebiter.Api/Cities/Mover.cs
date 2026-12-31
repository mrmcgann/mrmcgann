using System.Globalization;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// Moves everyone from one city to the other, from outside both (the Cloud Run job "city", run in the one they're going to). Two ways:
/// <para>
/// <b>over</b>: with nothing lost, while the city they're leaving still answers. The other one's servers are woken and looked at first; then,
/// for a minute or two, nothing's taken; the two databases change places; and the other city's in charge. Anything that isn't right before
/// that puts it back as it was, and nobody's noticed. ("Anyway": the city's in trouble, so it waits for nothing it needn't, neither auctions
/// that are about to close nor the other database being made as big: that's done once everyone's there.)
/// </para>
/// <para>
/// <b>lost</b>: the city they're in has gone, and a person has said so. Everyone's sent to the other one at once, to look around. Then it's
/// said, outside both, that it's in charge, and nothing more's done until whatever might be left of the first must have stopped; its copy of
/// the database is let go of, and it carries on from the last moment it had. One that was moving everyone in good order meanwhile is taken
/// over from, even while it's still at it.
/// </para>
/// Where it's up to is written outside both cities after each step ("move.json"), and every step can be done twice, so one that's stopped half
/// way is carried on by the next (Cloud Run starts it again by itself). A person always starts it: a cut in the line between two cities looks
/// just like one of them going, and a tool that moved everyone by itself for that would do more harm than the cut (register section 132).
/// </summary>
/// <param name="last">Nobody carries on after this one: what it can't finish, it puts back if that can still be done.</param>
public sealed class Mover(CityWorld world, string kind, bool last = false)
{
    private static readonly string[] OverSteps = ["look", "wake", "hold", "begin", "settle", "grow", "rest", "done"];
    private static readonly string[] LostSteps = ["look", "putback", "wake", "door", "say", "wait", "letgo", "takeover", "raise", "settle", "grow", "done"];

    private readonly string me = Guid.NewGuid().ToString("N");
    private readonly CityOptions options = world.Options;
    private JsonObject move = [];
    private long generation;
    private bool holding;
    private long held = long.MinValue / 2, seen = long.MinValue / 2;

    private CityPace Pace => options.Pace;
    private string Kind => move["kind"]!.ToString();
    private string From => move["from"]!.ToString();
    private string To => move["to"]!.ToString();
    private int Turn => (int)move["turn"]!;
    private string Step => move["step"]!.ToString();
    private bool Anyway => move["anyway"]?.GetValue<bool>() == true;
    private JsonObject Facts => (JsonObject)(move["facts"] ??= new JsonObject());
    private string Cluster(string city) => move["clusters"]?[city]?.ToString() ?? options.Cluster;
    private Marker Next => new(To, Turn, options.Regions.Keys.ToDictionary((c) => c, Cluster, StringComparer.Ordinal));

    /// <summary>How it ended, in words: done, or why nothing was changed.</summary>
    public string Ended { get; private set; } = "";
    public bool Done { get; private set; }

    public async Task RunAsync(CancellationToken ct)
    {
        try
        {
            if (await TakeAsync(ct)) await ThroughAsync(ct);
        }
        catch (TakenOverException)
        {
            Say(Ended = "Another one has carried on with it from here.");
        }
    }

    private async Task ThroughAsync(CancellationToken ct)
    {
        try
        {
            if (Kind == "over") await OverAsync(ct);
            else await LostAsync(ct);
        }
        catch (CityStopException e)
        {
            await StopAsync(e.Message, ct);
        }
        catch (Exception e) when (last && Kind == "over" && !Past("hold") && e is CloudException or HttpRequestException or NpgsqlException or TimeoutException or IOException)
        {
            // (whichever they are by now: once they've changed places there's no putting it back, only carrying on)
            if (!AlloyDb.IsCopy(await SettledAsync(ct))) throw;
            await StopAsync($"It couldn't be finished ({e.Message.TrimEnd('.')})", ct);
        }
    }

    // ---- where it's up to

    private sealed class TakenOverException : Exception;

    /// <summary>
    /// This one's to do: a new move, or one that stopped half way (whatever was asked for: that has to be finished first). False when somebody's
    /// at it already.
    /// </summary>
    private async Task<bool> TakeAsync(CancellationToken ct)
    {
        for (var waited = 0; ; waited += 3)
        {
            var kept = await world.Store.ReadAsync(CityStore.Moving, ct);
            if (kept?.Value is { } was && was["status"]?.ToString() == "going")
            {
                var quiet = DateTimeOffset.UtcNow - DateTimeOffset.Parse(was["seen"]!.ToString(), CultureInfo.InvariantCulture);
                // (one that's moving everyone in good order while the city goes from under it can be minutes finding that out, waiting for Google to make a
                // database bigger, say. Nobody waits for that: it hears that it's been taken over from as it next says it's still here, which it does before
                // anything else)
                if (quiet < TimeSpan.FromSeconds(Pace.Unheard) && !(kind == "lost" && was["kind"]?.ToString() == "over" && (options.Anyway || await AliveAsync(was["from"]!.ToString(), ct) is null)))
                {
                    // (one that's only just stopped says nothing of it: it's waited for, a little longer than it could be quiet)
                    if (waited > Pace.Unheard + 20)
                    {
                        Say(Ended = $"Everyone's being moved to {Name(was["to"]!.ToString())} already ({was["step"]}).");
                        return false;
                    }
                    await Task.Delay(TimeSpan.FromSeconds(3), ct);
                    continue;
                }
                // (one that was moving everyone in good order when the city went: this takes over from it)
                if (!(kind == "lost" && was["kind"]?.ToString() == "over"))
                {
                    move = (JsonObject)was.DeepClone();
                    generation = kept.Generation;
                    move["holder"] = me;
                    move["again"] = (int)(move["again"] ?? 0) + 1;
                    if (!await TrySaveAsync(ct)) continue;
                    Say($"One that was moving everyone to {Name(To)} had stopped at \"{Step}\": this carries on from there.");
                    return true;
                }
            }
            var marker = (await world.MarkerAsync(ct)).Marker ?? throw new CityStopException("It's never been said which city's in charge: look at the backup city first (\"check\").");
            var to = options.To.Length > 0 ? options.To : world.Other(marker.City);
            if (!options.Regions.ContainsKey(to)) throw new CityStopException($"There's no city called \"{to}\".");
            var from = world.Other(to);
            // (it's said that city's in charge already, but its database hasn't heard: the last one stopped in between, and what's left is done again)
            var turn = Math.Max(marker.Turn, (int?)kept?.Value["turn"] is { } t && kept.Value["status"]?.ToString() == "going" ? t : 0) + 1;
            if (marker.City == to && await SaysHereAsync(to, ct)) throw new CityStopException($"Everyone's in {Name(to)} already.");
            move = new JsonObject
            {
                ["id"] = Guid.NewGuid().ToString("N"), ["kind"] = kind, ["from"] = from, ["to"] = to, ["turn"] = turn, ["clusters"] = new JsonObject(marker.Clusters.Select((x) => KeyValuePair.Create(x.Key, (JsonNode?)x.Value))),
                ["step"] = "look", ["status"] = "going", ["why"] = options.Why, ["by"] = options.By, ["move"] = options.Move, ["anyway"] = options.Anyway, ["began"] = CityWorld.Time(DateTimeOffset.UtcNow), ["holder"] = me,
                ["facts"] = new JsonObject(),
            };
            generation = kept?.Generation ?? 0;
            if (!await TrySaveAsync(ct)) continue;
            Say(kind == "over" ? $"Moving everyone from {Name(from)} to {Name(to)}, with nothing lost." : $"{Name(from)} has gone, we're told: switching everyone to {Name(to)}.");
            if (kept?.Value is { } other && other["status"]?.ToString() == "going") Say($"(One that was moving them in good order had got as far as \"{other["step"]}\": this takes over from it.)");
            return true;
        }
    }

    private async Task<string?> NowAsync(string city, CancellationToken ct)
    {
        try { return await world.Databases.AskAsync(city, "select city_now($1)", [city], ct, 5); }
        catch (Exception e) when (CityDatabases.Away(e)) { return null; }
    }

    private async Task<bool> SaysHereAsync(string city, CancellationToken ct) => (await NowAsync(city, ct))?.StartsWith("here", StringComparison.Ordinal) == true;

    /// <summary>What of a city that's in charge (or handing over) still answers, or null when nothing does.</summary>
    private async Task<string?> AliveAsync(string city, CancellationToken ct) =>
        await NowAsync(city, ct) is { } now && (now.StartsWith("here", StringComparison.Ordinal) || now.StartsWith("hold", StringComparison.Ordinal)) ? "database still answers"
        : await world.Servers(city).CityAsync(ct, Pace.Gone, tries: 1) is { } said && said["in_charge"]?.GetValue<bool>() == true ? "servers still answer, and say they're in charge"
        : null;

    /// <summary>Whether nobody's taken over from this one (when that can't be found out, it's taken that they haven't).</summary>
    private async Task<bool> OursAsync(CancellationToken ct)
    {
        try { return await world.Store.ReadAsync(CityStore.Moving, ct) is not { } now || now.Value["holder"]?.ToString() == me; }
        catch (Exception e) when (e is CloudException or HttpRequestException or IOException) { return true; }
    }

    private async Task<bool> TrySaveAsync(CancellationToken ct)
    {
        move["seen"] = CityWorld.Time(DateTimeOffset.UtcNow);
        if (await world.Store.WriteAsync(CityStore.Moving, move, generation, ct) is not { } next) return false;
        generation = next;
        seen = Environment.TickCount64;
        return true;
    }

    private async Task SaveAsync(CancellationToken ct)
    {
        for (var go = 1; ; go++)
            try
            {
                if (await TrySaveAsync(ct)) return;
                // (ours, that we never heard had been written? or somebody else's)
                if (await world.Store.ReadAsync(CityStore.Moving, ct) is not { } now || now.Value["holder"]?.ToString() != me) throw new TakenOverException();
                generation = now.Generation;
            }
            catch (Exception e) when (go < 8 && (e is CloudException or HttpRequestException or IOException || (e is OperationCanceledException && !ct.IsCancellationRequested)))
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(go, 5)), ct);
            }
    }

    /// <summary>Whether that step's been finished (the one it says is the one it's on).</summary>
    private bool Past(string step)
    {
        var steps = Kind == "over" ? OverSteps : LostSteps;
        return Array.IndexOf(steps, Step) > Array.IndexOf(steps, step);
    }

    private async Task AtAsync(string step, string words, CancellationToken ct)
    {
        move["step"] = step;
        Say(words);
        await SaveAsync(ct);
    }

    /// <summary>While something's waited for: it's said that this one's still here, and that nothing's to be taken yet.</summary>
    private async Task MeanwhileAsync(CancellationToken ct)
    {
        var now = Environment.TickCount64;
        if (holding && now - held > 10_000)
        {
            held = now;
            try { await world.Databases.AskAsync(From, "select city_hold(60)::text", [], ct, 5); }
            // (it's handing over: a copy takes nothing anyway)
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException) { }
        }
        if (now - seen > 10_000) await SaveAsync(ct);
    }

    /// <summary>The move as our own page shows it, in whichever database can be written to. Never what stops it.</summary>
    private async Task TellAsync(string city, JsonObject p, CancellationToken ct)
    {
        if ((long)(move["move"] ?? 0) is not (> 0 and var id)) return;
        p["facts"] ??= Facts.DeepClone();
        for (var go = 1; go <= 3; go++)
            try
            {
                await world.Databases.AskAsync(city, "select city_move_saw($1, $2)::text", [id, p], ct, 10);
                return;
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException or CloudException)
            {
                if (go == 3) Say($"The move couldn't be written down in {Name(city)}'s database: {e.Message}");
                else await Task.Delay(1000, ct);
            }
    }

    private DateTimeOffset? At(string what) => move[what]?.ToString() is { Length: > 0 } at ? DateTimeOffset.Parse(at, CultureInfo.InvariantCulture) : null;

    private static string Name(string city) => CityOptions.Name(city);
    private void Say(string words) => world.Say(words);

    // ---- with nothing lost

    private async Task OverAsync(CancellationToken ct)
    {
        if (!Past("wake"))
        {
            await LookAsync(ct);
            await WakeAsync(ct);
        }
        if (!Past("hold")) await HandOverAsync(ct);
        if (!Past("begin")) await BeginAsync(ct);
        if (!Past("settle")) await SettleAsync(ct);
        if (!Past("grow")) await GrowAsync(ct);
        if (!Past("rest")) await RestAsync(ct);
        // (none when their places had been changed by hand)
        var gap = At("open") is { } open && At("held") is { } since ? Math.Round((open - since).TotalSeconds) : (double?)null;
        if (gap is not null) Facts["gap"] = gap;
        await EndAsync($"Everyone's in {Name(To)}, and nothing was lost.{(gap is null ? "" : $" Nothing could be sent for {gap} seconds; looking around carried on.")}", ct);
    }

    /// <summary>Whether it can be done, before anything is.</summary>
    private async Task LookAsync(CancellationToken ct)
    {
        string? now;
        try
        {
            now = await world.Databases.AskAsync(From, "select city_now($1)", [From], ct, 10);
        }
        catch (Exception e) when (CityDatabases.Away(e))
        {
            throw new CityStopException($"{Name(From)}'s database doesn't answer, so everyone can't be moved with nothing lost. If all of {Name(From)}'s gone, that's another one to ask for (\"lost\").");
        }
        if (now is null || !(now.StartsWith("here ", StringComparison.Ordinal) || now.StartsWith("hold ", StringComparison.Ordinal))) throw new CityStopException($"{Name(From)}'s database says it isn't in charge ({now}).");
        if (!world.Door.Ready) throw new CityStopException("Nothing says how to send people there: the edge's list and token aren't set (infra/README.md).");
        if ((long)(move["move"] ?? 0) == 0)
        {
            // (asked for from outside, not on our own page: it's written down as that one's would be, and held to the same)
            try
            {
                move["move"] = long.Parse(await world.Databases.AskAsync(From, "select city_move_ask($1, $2, null, $3, $4)", [To, options.Why, options.By, options.Anyway], ct) ?? "0", CultureInfo.InvariantCulture);
            }
            catch (PostgresException e) when (e.SqlState == "P0001")
            {
                throw new CityStopException(Refused(e));
            }
            await SaveAsync(ct);
        }
        await TellAsync(From, new JsonObject { ["status"] = "going", ["began"] = move["began"]!.DeepClone(), ["turn"] = Turn }, ct);
        await CopyReadyAsync(ct);
    }

    internal static string Refused(PostgresException e)
    {
        var words = e.MessageText.StartsWith("city:", StringComparison.Ordinal) ? e.MessageText[5..] : e.MessageText;
        return char.ToUpperInvariant(words[0]) + words[1..] + ".";
    }

    private async Task CopyReadyAsync(CancellationToken ct)
    {
        var copy = await world.AlloyDb.ClusterAsync(world.Region(To), Cluster(To), ct) ?? throw new CityStopException($"There's no database in {Name(To)} yet.");
        if (!AlloyDb.IsCopy(copy)) throw new CityStopException($"The database in {Name(To)} isn't a copy of {Name(From)}'s: make a new one there first (\"again\").");
        if (copy["state"]?.ToString() is { } state and not "READY") throw new CityStopException($"The copy in {Name(To)} isn't ready ({state}).");
    }

    /// <summary>The other city's database as big as this one's, and its servers on the same version, kept going and ready for people, on a copy that's up to date.</summary>
    private async Task WakeAsync(CancellationToken ct)
    {
        await AtAsync("wake", $"Waking {Name(To)}'s servers.", ct);
        try
        {
            // (nobody's using it yet, so it can take as long as it likes: minutes, which one that can't wait does without until everyone's there)
            if (options.Processors > 0 && !Anyway && await world.AlloyDb.SizeAsync(world.Region(To), Cluster(To), options.Processors, inCharge: true, Pace.Copy, () => MeanwhileAsync(ct), ct))
                Say($"{Name(To)}'s database has been made as big as {Name(From)}'s ({options.Processors} processors).");
            var changed = await world.SameAsync(From, To, () => MeanwhileAsync(ct), ct);
            if (changed.Count > 0) Say($"{string.Join(", ", changed)} in {Name(To)} {(changed.Count == 1 ? "was" : "were")} on another version, and {(changed.Count == 1 ? "is" : "are")} on the same one now.");
            await world.KeepAsync(To, going: true, () => MeanwhileAsync(ct), ct);
        }
        catch (CloudException e)
        {
            throw new CityStopException($"{Name(To)} couldn't be got ready: {e.Message}");
        }
        if (await world.Servers(To).ReadyAsync(Pace.Wake, Pace.PollMs, () => MeanwhileAsync(ct), ct) is { } why) throw new CityStopException($"{char.ToUpperInvariant(why[0])}{why[1..]}.");
        if (await world.Servers(To).CityAsync(ct) is not { } said || said["city"]?.ToString() != To) throw new CityStopException($"{Name(To)}'s servers don't say they're in {Name(To)}: they'd never take charge there (City__Here).");
        if (await world.Databases.BehindAsync(From, To, Pace.CatchUp, ct, () => MeanwhileAsync(ct)) is not { } behind) throw new CityStopException($"{Name(To)}'s copy is more than {Pace.CatchUp} seconds behind.");
        Facts["behind"] = behind;
        Say($"{Name(To)}'s ready, and its copy is {Seconds(behind)} behind.");
    }

    private static string Seconds(long ms) => $"{(ms / 1000.0).ToString("0.0", CultureInfo.InvariantCulture)} seconds";

    /// <summary>
    /// Nothing's taken; what was being done is finished; the copy has all of it; and the two databases change places. Until they've begun to, any
    /// trouble puts it back as it was.
    /// </summary>
    private async Task HandOverAsync(CancellationToken ct)
    {
        await AtAsync("hold", $"Handing over: nothing's taken in {Name(From)} until {Name(To)} is in charge.", ct);
        // (one that's carrying on: they may be changing places now, or have)
        if (AlloyDb.IsCopy(await SettledAsync(ct)))
        {
            holding = true;
            try
            {
                await world.Databases.AskAsync(From, "select city_hold(60)::text", [], ct);
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException)
            {
                throw new CityStopException($"{Name(From)}'s database couldn't be told to hold on: {e.Message}");
            }
            held = Environment.TickCount64;
            move["held"] ??= CityWorld.Time(DateTimeOffset.UtcNow);
            await SaveAsync(ct);
            await TellAsync(From, new JsonObject { ["held"] = move["held"]!.DeepClone() }, ct);
            // every server hears within a second or two; then what was being done has time to finish
            await Task.Delay(TimeSpan.FromSeconds(Pace.Settle), ct);
            var busy = 0;
            for (var until = Environment.TickCount64 + Pace.Quiet * 1000L; Environment.TickCount64 < until; await Task.Delay(200, ct))
            {
                busy = int.Parse(await world.Databases.AskAsync(From, "select city_busy()", [], ct) ?? "0", CultureInfo.InvariantCulture);
                if (busy == 0) break;
                await MeanwhileAsync(ct);
            }
            // (it's undone by the database as it hands over, and done again there: whatever does things over minutes picks up where it was)
            if (busy > 0) Say($"{busy} {(busy == 1 ? "thing was" : "things were")} still being done after {Pace.Quiet} seconds: it'll be done again in {Name(To)}.");
            if (await world.Databases.BehindAsync(From, To, Pace.CatchUp, ct, () => MeanwhileAsync(ct)) is null) throw new CityStopException($"{Name(To)}'s copy didn't catch up within {Pace.CatchUp} seconds.");
            // everyone's sent there from here on, to look around: by the time it's in charge, that's where their presses go
            try { await world.Door.SendToAsync(To, ct); }
            catch (CloudException e) { throw new CityStopException($"People couldn't be sent to {Name(To)}: {e.Message}"); }
            move["door"] = To;
            await SaveAsync(ct);
            Say("The two databases are changing places.");
            try
            {
                await world.AlloyDb.SwitchAsync(world.Region(To), Cluster(To), Pace.Switch, () => MeanwhileAsync(ct), ct);
            }
            catch (CloudException e)
            {
                // whatever Google says of it, what matters is which they are now
                if (AlloyDb.IsCopy(await SettledAsync(ct))) throw new CityStopException($"The two databases couldn't change places ({e.Message.TrimEnd('.')}).");
            }
        }
        holding = false;
        Say($"{Name(To)}'s database is the one that's written to now.");
    }

    /// <summary>The database in the city we're going to, once it's neither one thing nor the other.</summary>
    private async Task<JsonObject> SettledAsync(CancellationToken ct)
    {
        for (var until = Environment.TickCount64 + Pace.Switch * 1000L; ;)
        {
            var cluster = await world.AlloyDb.ClusterAsync(world.Region(To), Cluster(To), ct) ?? throw new CityStopException($"There's no database in {Name(To)}.");
            if (cluster["state"]?.ToString() is null or "READY") return cluster;
            if (Environment.TickCount64 > until) throw new CloudException($"{Name(To)}'s database has been \"{cluster["state"]}\" for {Pace.Switch} seconds.");
            await Task.Delay(Pace.PollMs, ct);
            await MeanwhileAsync(ct);
        }
    }

    /// <summary>It's said outside both cities, then in the database itself, that the other one's in charge: its servers hear within a second.</summary>
    private async Task BeginAsync(CancellationToken ct)
    {
        await AtAsync("begin", $"Saying {Name(To)}'s in charge.", ct);
        await world.SayInChargeAsync(Next, Who, ct);
        await UntilAsync(async () => await world.Databases.AskAsync(To, "select city_begin($1, $2)::text", [To, Turn], ct, 10) is not null, 180, $"{Name(To)}'s database couldn't be told it's in charge", ct);
        await OpenAsync(ct);
        await TellAsync(To, new JsonObject { ["open"] = move["open"]!.DeepClone(), ["held"] = move["held"]?.DeepClone() }, ct);
    }

    private string Who => options.By.Length > 0 ? options.By : "our team";

    /// <summary>Until its servers say they're in charge: from then on, bids and everything else are taken again.</summary>
    private async Task OpenAsync(CancellationToken ct)
    {
        await UntilAsync(async () => await world.Servers(To).CityAsync(ct) is { } said && said["in_charge"]?.GetValue<bool>() == true, 180, $"{Name(To)}'s servers don't say they're in charge", ct, 200);
        move["open"] ??= CityWorld.Time(DateTimeOffset.UtcNow);
        await SaveAsync(ct);
        Say($"{Name(To)}'s taking bids, and everything else.");
    }

    private async Task UntilAsync(Func<Task<bool>> so, int seconds, string otherwise, CancellationToken ct, int pollMs = 500)
    {
        var last = "";
        for (var until = Environment.TickCount64 + seconds * 1000L; ;)
        {
            try
            {
                if (await so()) return;
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException or CloudException)
            {
                last = $": {e.Message}";
            }
            if (Environment.TickCount64 > until) throw new CloudException($"{otherwise} after {seconds} seconds{last}");
            await Task.Delay(pollMs, ct);
            await MeanwhileAsync(ct);
        }
    }

    /// <summary>The clocks, and the edge seen to send people there.</summary>
    private async Task SettleAsync(CancellationToken ct)
    {
        await AtAsync("settle", $"Starting {Name(To)}'s clock and stopping {Name(From)}'s.", ct);
        await world.Clocks.SetAsync(To, going: true, ct);
        var gone = Kind == "lost";
        try
        {
            if (await world.AlloyDb.BackedUpAsync(world.Region(To), Cluster(To), Pace.Switch, () => MeanwhileAsync(ct), ct)) Say($"{Name(To)}'s database keeps its own backups from here on.");
        }
        catch (CloudException e) { Say($"{Name(To)}'s database couldn't be given backups of its own, so do that by hand: {e.Message}"); Facts["unbacked"] = true; }
        // (left going, it only hears that it's standing by)
        try { await world.Clocks.SetAsync(From, going: false, ct, gone ? 1 : 8); }
        catch (Exception e) when (e is CloudException or HttpRequestException) { Say($"{Name(From)}'s clock couldn't be stopped, and does nothing there: {e.Message}"); }
        if (options.SiteUrl.Length > 0)
        {
            var until = Environment.TickCount64 + Pace.Door * 1000L;
            string? city;
            while ((city = await world.SeenAsync(ct)) != To && Environment.TickCount64 < until)
            {
                await Task.Delay(Pace.PollMs, ct);
                await MeanwhileAsync(ct);
            }
            Say(city == To ? $"The site's answered from {Name(To)}." : $"The site wasn't seen to be answered from {Name(To)} within {Pace.Door} seconds: look at it.");
            Facts["seen"] = city == To;
        }
    }

    /// <summary>The city they've left, put to rest: once the one they're in has all it needs.</summary>
    private async Task RestAsync(CancellationToken ct)
    {
        await AtAsync("rest", $"Putting {Name(From)} to rest.", ct);
        try { await world.RestAsync(From, Cluster(From), () => MeanwhileAsync(ct), ct); }
        catch (CloudException e) { Say($"{Name(From)} couldn't all be put to rest, so it's costing us for nothing until the daily look at it: {e.Message}"); }
    }

    // ---- when the city's gone

    private async Task LostAsync(CancellationToken ct)
    {
        if (!Past("putback"))
        {
            if (Step == "look") await ReallyGoneAsync(ct);
            await PutBackAsync(ct);
            // (that can have taken an hour, and everything since the backup's still there if the city's come back meanwhile)
            if (move["backup"] is not null) await ReallyGoneAsync(ct);
        }
        if (!Past("wake")) await WakeAnywayAsync(ct);
        if (!Past("door"))
        {
            await AtAsync("door", $"Sending everyone to {Name(To)}, to look around until it's in charge.", ct);
            await world.Door.SendToAsync(To, ct);
            move["door_at"] ??= CityWorld.Time(DateTimeOffset.UtcNow);
            await SaveAsync(ct);
        }
        if (!Past("say"))
        {
            await AtAsync("say", $"Saying, outside both cities, that {Name(To)}'s in charge.", ct);
            await world.SayInChargeAsync(Next, Who, ct);
            move["said_at"] = CityWorld.Time(DateTimeOffset.UtcNow);
        }
        if (!Past("wait"))
        {
            await AtAsync("wait", $"Waiting until whatever's left of {Name(From)} must have stopped.", ct);
            var until = At("said_at")!.Value.AddSeconds(Pace.Lease);
            while (DateTimeOffset.UtcNow < until)
            {
                await Task.Delay(Math.Min(1000, Pace.PollMs), ct);
                await MeanwhileAsync(ct);
            }
        }
        if (!Past("letgo"))
        {
            await AtAsync("letgo", move["backup"] is null ? $"Letting go of {Name(From)}: its copy in {Name(To)} is a database of its own from here on." : $"The one that was put back in {Name(To)} is a database of its own, so there's nothing to let go of.", ct);
            var cluster = await SettledAsync(ct);
            if (AlloyDb.IsCopy(cluster))
            {
                // (the last moment it has anything from)
                move["last"] ??= await LastAsync(ct);
                await SaveAsync(ct);
                await world.AlloyDb.LetGoAsync(world.Region(To), Cluster(To), Pace.Switch, () => MeanwhileAsync(ct), ct);
            }
        }
        if (!Past("takeover"))
        {
            await AtAsync("takeover", $"{Name(To)} takes over.", ct);
            var p = new JsonObject
            {
                ["city"] = To, ["turn"] = Turn, ["by"] = Who, ["why"] = move["why"]?.DeepClone(), ["asked"] = move["began"]!.DeepClone(), ["began"] = move["began"]!.DeepClone(), ["lost_from"] = move["last"]?.DeepClone(), ["lost_to"] = move["door_at"]?.DeepClone(),
                ["backup"] = move["backup"]?.ToString().Split('/')[^1],
            };
            await UntilAsync(async () =>
            {
                var said = JsonNode.Parse(await world.Databases.AskAsync(To, "select city_take_over($1)::text", [p], ct, 60) ?? "{}");
                if (said?["move"] is { } id) move["move"] = (long)id;
                return true;
            }, 300, $"{Name(To)}'s database couldn't be told to take over", ct);
            await OpenAsync(ct);
            await TellAsync(To, new JsonObject { ["open"] = move["open"]!.DeepClone() }, ct);
        }
        if (!Past("raise"))
        {
            await AtAsync("raise", "Bringing every page that's open up to date, and telling people what may not have been kept.", ct);
            for (var left = true; left;)
            {
                var said = await world.Databases.ObjectAsync(To, "select city_raise(500)::text", [], ct);
                left = said["left"]?.GetValue<bool>() == true;
                // (whatever's left is being bid on just now)
                if (left && (int)(said["raised"] ?? 0) == 0) await Task.Delay(100, ct);
                await MeanwhileAsync(ct);
            }
            // (whatever's wrong with that, the clock still has to be started)
            try { await world.Databases.AskAsync(To, "select city_lost_tell($1)::text", [(long)(move["move"] ?? 0)], ct); }
            catch (PostgresException e) { Say($"People couldn't be told what may be missing: {e.MessageText}"); Facts["untold"] = true; }
        }
        if (!Past("settle")) await SettleAsync(ct);
        if (!Past("grow")) await GrowAsync(ct);
        await EndAsync($"Everyone's in {Name(To)}.{(At("last") is { } word ? $" The last it had from {Name(From)} was at {Brisbane(word)}: anything done after that wasn't kept." : "")}{(Facts["untold"] is null ? "" : " Nobody's been told that yet: say so on the status page.")} When {Name(From)}'s back, it does nothing until it's given a new copy (\"again\").", ct);
    }

    /// <summary>Asked of what's left of it, as far as that can be. A person's said it's gone, and can say "anyway"; this is so nobody's sorry they did.</summary>
    private async Task ReallyGoneAsync(CancellationToken ct)
    {
        if (!Anyway && await AliveAsync(From, ct) is { } alive)
            throw new CityStopException(move["backup"] is null
                ? $"{Name(From)}'s {alive}, so everyone can be moved with nothing lost: ask for that instead (\"over\"). If people can't use it even so, ask for this again and say \"anyway\"."
                : $"{Name(From)}'s back while its backup was being put back in {Name(To)} (its {alive}), and it has everything since. What was put back, \"{Cluster(To)}\", isn't needed: delete it, since it's costing us. If people can't use {Name(From)} even so, ask for this again and say \"anyway\".");
    }

    /// <summary>
    /// With no copy of the database kept there (only backups: infra/README.md), the newest one is put back, as a database of its own under a name of
    /// its own, and the servers there are told where it is. Everyone waits for that, and what was done since it was taken isn't in it.
    /// </summary>
    private async Task PutBackAsync(CancellationToken ct)
    {
        var region = world.Region(To);
        if (move["backup"] is null)
        {
            if (await world.AlloyDb.ClusterAsync(region, Cluster(To), ct) is not null) return;
            var of = $"{world.AlloyDb.Place(world.Region(From))}/clusters/{Cluster(From)}";
            var newest = await world.AlloyDb.NewestAsync(region, of, ct)
                ?? throw new CityStopException($"There's no copy of the database in {Name(To)}, and no backup of it there either. The one sealed and kept with another company is all there is (infra/README.md, \"If a whole city goes\").");
            move["backup"] = newest["name"]!.ToString();
            move["last"] = CityWorld.Time(AlloyDb.TakenAt(newest));
            (move["clusters"] as JsonObject ?? [])[To] = $"{options.Cluster}-{Turn}";
        }
        await AtAsync("putback", $"There's no copy of the database in {Name(To)}, so the newest backup there, from {Brisbane(At("last")!.Value)}, is being put back. That can take an hour or more.", ct);
        var at = await world.AlloyDb.RestoreAsync(move["backup"]!.ToString(), region, Cluster(To), options.Processors > 0 ? options.Processors : options.CopyProcessors, inCharge: true, Pace.Copy, () => MeanwhileAsync(ct), ct);
        await world.PointAsync(To, at, ct);
        Say($"It's put back, as \"{Cluster(To)}\".");
    }

    /// <summary>As a planned move does, but there's nothing to compare it with, and it goes on with whatever there is.</summary>
    private async Task WakeAnywayAsync(CancellationToken ct)
    {
        await AtAsync("wake", $"Waking {Name(To)}'s servers.", ct);
        await world.KeepAsync(To, going: true, () => MeanwhileAsync(ct), ct);
        if (await world.Servers(To).ReadyAsync(Pace.Wake, Pace.PollMs, () => MeanwhileAsync(ct), ct) is { } why) Say($"Going on even so: {why}.");
    }

    private async Task<JsonNode?> LastAsync(CancellationToken ct)
    {
        try
        {
            return await world.Databases.AskAsync(To, "select to_char(city_last() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')", [], ct);
        }
        catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException)
        {
            Say($"When its copy was last up to date couldn't be found out: {e.Message}");
            return null;
        }
    }

    /// <summary>
    /// A copy that's kept smaller than the one in charge has to be is made as big, once everyone's there: it's a moment's pause then, and a slow evening
    /// otherwise. And it's given another beside it to carry on from if it stops, which no copy has, however big it was.
    /// </summary>
    private async Task GrowAsync(CancellationToken ct)
    {
        if (options.Processors <= 0) return;
        var machine = await world.AlloyDb.InstanceAsync(world.Region(To), Cluster(To), options.Instance, ct);
        if ((int?)machine?["machineConfig"]?["cpuCount"] is not { } now || (now >= options.Processors && AlloyDb.Spare(machine))) return;
        var small = now < options.Processors;
        await AtAsync("grow", small ? $"{Name(To)}'s database is made as big as {Name(From)}'s was ({options.Processors} processors, from {now})." : $"{Name(To)}'s database is given another beside it, to carry on from if it stops.", ct);
        try { await world.AlloyDb.SizeAsync(world.Region(To), Cluster(To), Math.Max(now, options.Processors), inCharge: true, Pace.Copy, () => MeanwhileAsync(ct), ct); }
        catch (CloudException e) { Say($"That couldn't be done, so do it by hand: {e.Message}"); Facts[small ? "small" : "alone"] = now; }
    }

    private static string Brisbane(DateTimeOffset at) => CityWorld.Brisbane(at);

    // ---- how it ends

    private async Task EndAsync(string words, CancellationToken ct)
    {
        move["step"] = "done";
        move["status"] = "done";
        move["words"] = words;
        await SaveAsync(ct);
        await TellAsync(To, new JsonObject { ["status"] = "done", ["words"] = words }, ct);
        Say(Ended = words);
        Done = true;
    }

    /// <summary>It couldn't be done, so it's put back as it was: people sent where they were, what was held let go of, and the other city back to sleep.</summary>
    private async Task StopAsync(string why, CancellationToken ct)
    {
        if (move["from"] is null)
        {
            Say(Ended = why);
            return;
        }
        // (somebody's taken over from this one: what's to be put back, if anything is, is theirs to say)
        if (!await OursAsync(ct)) throw new TakenOverException();
        Say(why);
        var gone = false;
        if (move["door"] is not null)
            try { await world.Door.SendToAsync(From, ct); move.Remove("door"); }
            catch (CloudException e) { why += $" People couldn't be sent back to {Name(From)} either ({e.Message}): that has to be put right at once."; }
        if (holding || move["held"] is not null)
        {
            holding = false;
            // (it lapses by itself within a minute, too)
            try { await world.Databases.AskAsync(From, "select city_hold(0)::text", [], ct); }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException)
            {
                Say($"It couldn't be let go of straight away: {e.Message}");
                gone = true;
            }
        }
        if (!gone && Step != "look") gone = await AliveAsync(From, ct) is null;
        // (not when it looks as if everyone will have to be sent there after all. Its copy's left as big as it's been made, either way: whoever asked
        // may well ask again in a minute. The daily look makes it small again, CityCare.cs)
        try { if (Step != "look" && !gone) await world.KeepAsync(To, going: false, () => MeanwhileAsync(ct), ct); }
        catch (CloudException e) { Say($"{Name(To)}'s servers couldn't be put back to sleep, so they're costing us for nothing until the daily look at them: {e.Message}"); }
        var words = $"{why.TrimEnd('.')}. " + (gone
            ? $"Everyone's still sent to {Name(From)}, but its database doesn't answer now: if all of {Name(From)}'s gone, ask for the other one (\"lost\")."
            : $"Nothing's changed: everyone's still in {Name(From)}.");
        move["status"] = "stopped";
        move["words"] = words;
        await SaveAsync(ct);
        await TellAsync(From, new JsonObject { ["status"] = "stopped", ["words"] = words }, ct);
        Say(Ended = words);
    }
}
