using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;

namespace Tyrebiter.Api.Updates;

/// <summary>
/// Puts a new version up without anyone noticing, and puts the one before back by itself if it's any worse (CLAUDE.md, "Safe updates";
/// tests/updates rehearses it with a crowd). In order:
///   the database's own changes, which the version before works with too (they're never undone), and a minute to see that it does;
///   the API and live prices, then the website, each: put up beside the one before with nobody sent to it, tried at its own address, then
///   5 in a hundred people sent to it, 25, 50 and everyone, a few minutes at each, held to what the one before answers over the same
///   minutes; then half an hour with everyone on it and the one before still running, ready to take them all back.
/// <para>
/// It runs outside everything it changes (a Cloud Run job, from the image that was up already), so a bad version can't stop it being put
/// right. Where it's up to is written down as it goes: one that stops half way is started again by the clock, and carries on.
/// </para>
/// </summary>
public sealed partial class Updater(CloudRun cloud, IUpdateRecord record, Tries tries, UpdateOptions options, Action<string> say, TimeProvider? time = null)
{
    /// <summary>The version before's own tag, and the new one's: each answers at an address of its own while it has one.</summary>
    private const string Before = "before", Next = "next";

    /// <summary>Where a service keeps the name of the version before the one everyone's on, once that's stopped running.</summary>
    public const string Was = "tyrebiter-before";

    /// <summary>The first images are Google's own hello page (infra/variables.tf): nobody's on it, so there's nobody to be careful of.</summary>
    private const string Placeholder = "cloudrun/container/hello";

    private static readonly string[] Servers = ["api", "live"], Website = ["web"];

    private readonly TimeProvider clock = time ?? TimeProvider.System;
    private readonly List<Happened> happened = [];
    private JsonObject state = [];
    private long id;
    private string release = "", before = "";
    private string? step;
    private int share;
    private long heard = Environment.TickCount64;
    private bool hurry, settings;

    /// <summary>It's to be put back: why, in words.</summary>
    private sealed class PutBackException(string why) : Exception(why);

    /// <summary>It can't go on, and nobody's been sent to it: why, in words.</summary>
    private sealed class StopException(string why) : Exception(why);

    private static string Short(string? release) => release is { Length: > 7 } ? release[..7] : release ?? "";

    private DateTimeOffset Now => clock.GetUtcNow();

    /// <summary>The database's own time, which everything's counted by; near enough our own while it can't be asked.</summary>
    private async Task<DateTimeOffset> NowAsync(CancellationToken ct)
    {
        try { return await record.NowAsync(ct); }
        catch (Exception e) when (e is NpgsqlException or TimeoutException) { return Now; }
    }

    // ---- what there is to do

    /// <summary>Whatever there is to do: 0 when it's done (or there's nothing), 1 when one was put back, 2 when it couldn't go on and nobody was on it.</summary>
    public async Task<int> RunAsync(CancellationToken ct)
    {
        var take = await record.TakeAsync(ct);
        if (take["do"]?.ToString() is not { } what)
        {
            say(take["why"]?.ToString() switch
            {
                "taken" => "Another updater has it.",
                "hold" => $"Updates are on hold ({take["when"]?["hold"]?["why"]}): it waits until somebody lets them go.",
                "hours" => $"It's outside the hours updates go up in: it waits until {take["when"]?["at"]}.",
                "closing" => $"{take["when"]?["n"]} auctions with bids on them close within the hour: it waits until it's quieter.",
                "trouble" => "Something's wrong on the site already: it waits until that's fixed (a fix can be sent up now).",
                _ => "There's nothing to do.",
            });
            return 0;
        }
        var u = take["update"] as JsonObject ?? [];
        id = (long)u["id"]!;
        release = u["release"]!.ToString();
        before = u["took_over"]?.ToString() ?? "";
        state = u["state"]?.DeepClone() as JsonObject ?? [];
        share = (int)(u["share"] ?? 0);
        hurry = state["hurry"]?.GetValue<bool>() == true;
        settings = u["what"]?.ToString() == "settings";
        say($"Version {Short(release)}{(settings ? "'s new settings" : "")}: {what switch { "undo" => "to be put back", "carry_on" => $"carrying on from \"{u["step"] ?? "the start"}\"", _ => "going up" }}.");
        try
        {
            if (what == "undo") throw new PutBackException($"Our team asked for it to be put back: {u["undo_why"]}");
            if (what == "carry_on")
            {
                // one that was being put back is still to be put back
                if (state["undoing"]?.ToString() is { } because) throw new PutBackException(because);
                // one whose updater keeps stopping isn't one to go on with
                var again = (int)(state["again"] ?? 0) + 1;
                state["again"] = again;
                if (again > 3) throw Stuck("Whatever was looking after it stopped three times");
                await TellAsync(new Happened("note", "Whatever was looking after it had stopped: this carries on from there."));
            }
            await GoAsync(u, ct);
            return 0;
        }
        catch (PutBackException e)
        {
            await UndoAsync(e.Message, ct);
            return 1;
        }
        catch (StopException e)
        {
            await StopAsync(e.Message, ct);
            return 2;
        }
        catch (CloudException e)
        {
            // Google wouldn't, or couldn't be reached for minutes on end
            var stuck = Stuck($"It couldn't be finished: {e.Message}");
            if (stuck is PutBackException) await UndoAsync(stuck.Message, ct);
            else await StopAsync(stuck.Message, ct);
            return stuck is PutBackException ? 1 : 2;
        }
        catch (Exception e) when (e is NpgsqlException or TimeoutException && e is not PostgresException { SqlState: "P0001" })
        {
            var stuck = Stuck($"Our own record couldn't be reached: {e.Message}");
            if (stuck is PutBackException) await UndoAsync(stuck.Message, ct);
            else await StopAsync(stuck.Message, ct);
            return stuck is PutBackException ? 1 : 2;
        }
    }

    private Exception Stuck(string why) => share > 0 || Done("servers") ? new PutBackException(why) : new StopException(why);

    private bool Done(string part) => state["done"] is JsonArray d && d.Any((x) => x?.ToString() == part);

    private void Finished(string part)
    {
        if (state["done"] is not JsonArray d) state["done"] = d = [];
        if (!Done(part)) d.Add(part);
    }

    private string? Revision(string which, string service) => state[which]?[service]?.ToString();

    private void Remember(string which, string service, string revision)
    {
        if (state[which] is not JsonObject o) state[which] = o = [];
        o[service] = revision;
    }

    // ---- saying where it's up to

    private Task TellAsync(Happened what) => TellAsync(what.Words, what);

    /// <summary>Says what's happened, here and on the Updates page; and hears whether somebody wants it put back.</summary>
    private async Task TellAsync(string? words, params Happened[] what)
    {
        if (words is not null) say(words);
        happened.AddRange(what);
        await HereAsync(true);
    }

    /// <summary>
    /// Says it's still here (every few seconds, whatever it's waiting for). When our own record can't be written for a minute while people
    /// are on the new version, nobody can tell how it's doing: they're sent back.
    /// </summary>
    private async Task HereAsync(bool now = false)
    {
        if (id == 0 || (!now && Environment.TickCount64 - heard < options.Pace.Look * 1000L)) return;
        try
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var (undo, why) = await record.SawAsync(id, step, share, state, before.Length > 0 ? before : null, happened, limit.Token);
            happened.Clear();
            heard = Environment.TickCount64;
            if (undo && !undoing) throw new PutBackException($"Our team asked for it to be put back: {why}");
        }
        catch (Exception e) when (e is NpgsqlException or OperationCanceledException or TimeoutException && e is not PostgresException { SqlState: "P0001" })
        {
            say($"Our own record can't be written just now: {e.Message}");
            if (!undoing && Environment.TickCount64 - heard > (options.Pace.Lost + options.Pace.Look) * 1000L)
                throw Stuck("Our own record couldn't be reached for a minute, so nobody could tell how it was doing");
        }
    }

    private bool undoing;

    /// <summary>Waits, saying it's here.</summary>
    private async Task RestAsync(int seconds, CancellationToken ct)
    {
        var until = Environment.TickCount64 + seconds * 1000L;
        while (Environment.TickCount64 < until)
        {
            await Task.Delay((int)Math.Clamp(until - Environment.TickCount64, 1, 1000), ct);
            await HereAsync();
        }
    }

    // ---- going up

    private async Task GoAsync(JsonObject u, CancellationToken ct)
    {
        state["started"] ??= (await NowAsync(ct)).ToString("O", CultureInfo.InvariantCulture);
        if (!Done("database"))
        {
            step = "database";
            await RememberWhatsUpAsync(ct);
            if (!settings)
            {
                await TellAsync(new Happened("step", "The database's own changes come first. The version everyone's on works with them too."));
                await TellAsync(new Happened("step", await DatabaseAsync(InThisCity(u["images"]?["api"]?.ToString() ?? throw new StopException("It doesn't say which image the API is.")), ct)));
                await StillWellAsync(ct);
            }
            Finished("database");
        }
        if (!Done("servers")) await PartAsync("servers", Servers, InThisCity(u["images"]!["api"]!.ToString()), ct);
        if (!Done("website")) await PartAsync("website", Website, InThisCity(u["images"]?["web"]?.ToString() ?? throw new PutBackException("It doesn't say which image the website is.")), ct);
        await WatchAsync(ct);
        await SettleDownAsync(InThisCity(u["images"]!["api"]!.ToString()), ct);
    }

    /// <summary>
    /// The same image as it's kept in this city: both have every one of them (ship.yml), and one can be handed over in one city and go up, or be
    /// put back, in the other. (There's a number in every region's name, so nothing kept anywhere else is touched.)
    /// </summary>
    private string InThisCity(string image) => Registry().Replace(image, $"{options.Region}-docker.pkg.dev/");

    [GeneratedRegex(@"^[a-z]+-[a-z]+\d+-docker\.pkg\.dev/")]
    private static partial Regex Registry();

    /// <summary>The versions everyone's on now, which is where they're put back to.</summary>
    private async Task RememberWhatsUpAsync(CancellationToken ct)
    {
        if (state["old"] is not null) return;
        foreach (var service in Servers.Concat(Website))
        {
            var s = await cloud.ServiceAsync(service, ct);
            var up = CloudRun.Serving(s) ?? throw new StopException($"Nothing's up at \"{service}\" yet: set it up first (infra/README.md).");
            if (s["template"]?["containers"]?[0]?["image"]?.ToString().Contains(Placeholder, StringComparison.Ordinal) == true) state["first"] = true;
            Remember("old", service, up);
            // (what it is, too: that's the same in either city, and its name isn't)
            if (await cloud.ImageOfAsync(service, up, ct) is { } image) Remember("was", service, image);
            if (service == "api" && s["uri"]?.ToString() is { } at && await tries.ReleaseAsync(at, ct) is { } was) before = was;
        }
        await TellAsync(new Happened("step", before.Length > 0 ? $"Everyone's on version {Short(before)}: that's what they'd be put back to." : "This is the first version to go up this way."));
    }

    /// <summary>The database's own job, run with the new version's image: what it did, in words.</summary>
    public async Task<string> DatabaseAsync(string image, CancellationToken ct)
    {
        var from = Now;
        bool did;
        try
        {
            await cloud.JobImageAsync("database", image, ct);
            did = await cloud.RunJobAsync("database", options.Pace.Database, id > 0 ? () => HereAsync() : null, ct);
        }
        catch (CloudException e)
        {
            throw new StopException($"The database's own job couldn't be run, so nothing else was touched: {e.Message}");
        }
        string? said = null;
        try { said = await record.DatabaseSaidAsync(from.AddMinutes(-1), ct); }
        catch (NpgsqlException) { /* it's only what it said */ }
        if (!did) throw new StopException($"The database couldn't be brought up to date, so nothing else was touched and everyone's still on the version before. {said ?? "Its job's log says why."}");
        return said ?? "The database is up to date.";
    }

    /// <summary>
    /// The version everyone's on is still well after the database has changed. If it isn't, the change can't be undone, and the new version was
    /// made for it: so that goes up without waiting, as long as it's well itself, and our team's told straight away.
    /// </summary>
    private async Task StillWellAsync(CancellationToken ct)
    {
        if (state["first"] is not null) return;
        step = "after";
        var from = await NowAsync(ct);
        await RestAsync(options.Pace.AfterDatabase, ct);
        foreach (var service in Servers.Concat(Website))
        {
            var now = await record.AnswersAsync(service, Revision("old", service)!, from, null, ct);
            var was = await record.AnswersAsync(service, Revision("old", service)!, from.AddMinutes(-40), Started, ct);
            if (Verdict.Failing(now, was, together: false) is not { } why) continue;
            hurry = true;
            state["hurry"] = true;
            await TellAsync(new Happened("look", $"The version everyone's on doesn't get on with what's changed in the database ({Name(service)}: {why}). The new one was made for it, so it's going up without waiting.", service));
            return;
        }
        await TellAsync(new Happened("look", "The version everyone's on is as well as it was before that."));
    }

    private static string Name(string service) => service switch { "api" => "the API", "live" => "live prices", _ => "the website" };

    /// <summary>One part of it, from being put up beside the one before to everyone being on it.</summary>
    private async Task PartAsync(string part, string[] services, string image, CancellationToken ct)
    {
        step = part;
        // one that was part way, carried on: from the share it had
        var had = state["part"]?.ToString() == part ? share : 0;
        state["part"] = part;
        share = had;
        if (had == 0)
        {
            await BesideAsync(services, image, ct);
            await TryAsync(services, ct);
        }
        var steps = state["first"] is not null || hurry ? [100] : options.Pace.Steps;
        foreach (var next in steps.Where((x) => x > had).DefaultIfEmpty(100))
        {
            await ShareAsync(services, next, ct);
            if (state["first"] is null) await HoldAsync(services, ct);
        }
        Finished(part);
        await HereAsync(true);
    }

    /// <summary>Puts each up beside the version before, with nobody sent to it and an address of its own.</summary>
    private async Task BesideAsync(string[] services, string image, CancellationToken ct)
    {
        foreach (var service in services)
        {
            if (Revision("new", service) is not null) continue;
            var old = Revision("old", service)!;
            JsonObject s;
            // (written down first, so it's tidied up whatever happens next)
            Remember("beside", service, old);
            await HereAsync(true);
            try
            {
                s = await cloud.ChangeAsync(service, "template,traffic", (x) =>
                {
                    var template = (JsonObject)x["template"]!;
                    template["containers"]![0]!["image"] = image;
                    // (Google gives each its own name)
                    template.Remove("revision");
                    // as many of it kept going as there are of the service: that's shared out by how many people are on each, and nobody's on this one,
                    // so whoever's sent to it first would wait for a server to start (and it would look slower than the one before)
                    CloudRun.KeepOwn(template, CloudRun.Kept(x));
                    x["traffic"] = new JsonArray(CloudRun.To(old, 100, Before), new JsonObject { ["type"] = CloudRun.Latest, ["percent"] = 0, ["tag"] = Next });
                }, options.Pace.Start, () => HereAsync(), ct);
            }
            catch (CloudException e)
            {
                throw Stuck($"The new version of {Name(service)} wouldn't start, so nobody was sent to it: {e.Message}");
            }
            var made = CloudRun.Last(s["latestCreatedRevision"]);
            if (made is null || made != CloudRun.Last(s["latestReadyRevision"])) throw Stuck($"The new version of {Name(service)} wouldn't start, so nobody was sent to it: {s["terminalCondition"]?["message"] ?? "Google didn't say why"}");
            // (nothing about this one has changed, so there's nothing to send anyone to)
            if (made == old) continue;
            Remember("new", service, made);
            await cloud.ChangeAsync(service, "traffic", (x) => x["traffic"] = new JsonArray(CloudRun.To(old, 100, Before), CloudRun.To(made, 0, Next)), 60, () => HereAsync(), ct);
        }
        var up = services.Where((s) => Revision("new", s) is not null).ToArray();
        await TellAsync(new Happened("step", up.Length == 0 ? $"Nothing about {string.Join(" or ", services.Select(Name))} has changed." : $"The new version of {string.Join(" and ", up.Select(Name))} is up beside the one before, with nobody sent to it."));
    }

    private string[] Changing(string[] services) => [.. services.Where((s) => Revision("new", s) is not null)];

    /// <summary>Tried where nobody can see it, and held to what the version before says.</summary>
    private async Task TryAsync(string[] services, CancellationToken ct)
    {
        foreach (var service in Changing(services))
        {
            var s = await cloud.ServiceAsync(service, ct);
            var next = CloudRun.AddressOf(s, Next) ?? throw Stuck($"Google gave the new version of {Name(service)} no address of its own.");
            var old = state["first"] is null ? CloudRun.AddressOf(s, Before) ?? s["uri"]?.ToString() : null;
            var api = service == "api" ? next : (await cloud.ServiceAsync("api", ct))["uri"]!.ToString();
            await HereAsync(true);
            var is_ = await tries.ReleaseAsync(next, ct);
            if (is_ != Short(release)) throw Stuck($"What's up beside {Name(service)} says it's version {is_ ?? "nothing"}, not {Short(release)}.");
            var wrong = service switch
            {
                "api" => await tries.ApiAsync(next, old, ct),
                "live" => await tries.LiveAsync(next, api, ct),
                _ => await tries.WebsiteAsync(next, Short(release), api, ct),
            };
            if (wrong.Count > 0) throw Stuck($"Tried at its own address before anyone was sent to it, {Name(service)} wasn't right: {string.Join("; ", wrong)}.");
            await TellAsync(new Happened("look", $"Tried at its own address, {Name(service)} answered everything it was asked, with nothing missing that the version before says.", service));
        }
    }

    // ---- people

    private async Task ShareAsync(string[] services, int percent, CancellationToken ct)
    {
        // (written down first: if it stops here, whoever carries on knows people may be on it)
        share = percent;
        await HereAsync(true);
        foreach (var service in Changing(services))
        {
            var (old, made) = (Revision("old", service)!, Revision("new", service)!);
            await cloud.ChangeAsync(service, "traffic", (x) => x["traffic"] = new JsonArray(CloudRun.To(old, 100 - percent, Before), CloudRun.To(made, percent, Next)), 60, null, ct);
        }
        await TellAsync(new Happened("share", percent == 100 ? $"Everyone's on the new version of {string.Join(" and ", Changing(services).Select(Name))}." : $"{percent} in a hundred people are on the new version of {string.Join(" and ", Changing(services).Select(Name))}.",
            null, new JsonObject { ["share"] = percent }));
    }

    /// <summary>
    /// Holds it there and looks, every few seconds, until it's been asked enough to tell. Whatever's wrong is said by throwing it out
    /// (<see cref="PutBackException"/>).
    /// </summary>
    private async Task HoldAsync(string[] services, CancellationToken ct)
    {
        var p = options.Pace;
        await RestAsync(p.Settle, ct);
        var from = await NowAsync(ct);
        var began = Environment.TickCount64;
        // everyone being on it leaves nothing to hold it to but how things were: a shorter look, and the long one's at the end
        var least = hurry ? Math.Min(p.Least, 60) : share == 100 ? p.Least / 2 : p.Least;
        // (one that's been asked nothing has told us nothing: when it's quiet, it's given longer)
        // (and whatever has everyone on it already is looked at too: some things only go wrong with time)
        var look = new Look(services, [.. Servers.Except(services).Where((_) => Done("servers"))]);
        while (true)
        {
            await RestAsync(p.Look, ct);
            var asked = await LookAsync(look, from, ct);
            var held = (Environment.TickCount64 - began) / 1000;
            if (held >= least && (asked >= p.Asked || hurry || held >= p.Most)) break;
        }
        // (what it's done with this many on it goes on counting once there are more)
        if (share < 100)
        {
            var to = await NowAsync(ct);
            foreach (var service in Changing(services)) Held(service).Add((JsonNode)new JsonArray(from.ToString("O", CultureInfo.InvariantCulture), to.ToString("O", CultureInfo.InvariantCulture)));
        }
        await TellAsync(new Happened("look", $"{Held(began)} with {(share == 100 ? "everyone" : $"{share} in a hundred")} on it: {look.Words}", null, new JsonObject { ["share"] = share }));
    }

    private static string Held(long began)
    {
        var s = (Environment.TickCount64 - began) / 1000;
        return s < 100 ? $"{s} seconds" : $"{Math.Round(s / 60.0).ToString("0", CultureInfo.InvariantCulture)} minutes";
    }

    /// <summary>What's been seen so far of the ones people are being sent to, and of those that have everyone on them already.</summary>
    private sealed class Look(string[] moving, string[] settled)
    {
        public string[] Moving { get; } = moving;
        public string[] Settled { get; } = settled;
        public Dictionary<string, int> Slow { get; } = [];
        public Dictionary<string, int> Silent { get; } = [];
        public Dictionary<string, int> Stopping { get; } = [];
        public string Words { get; set; } = "";
        public long Google { get; set; } = Environment.TickCount64;
    }

    /// <summary>
    /// One look at it: how many things the least asked of the services people are being sent to has answered. Anything worse than the version
    /// before is thrown.
    /// </summary>
    private async Task<long> LookAsync(Look look, DateTimeOffset from, CancellationToken ct)
    {
        var least = long.MaxValue;
        var words = new List<string>();
        var own = new Dictionary<string, long>();
        try
        {
            var time = await NowAsync(ct);
            foreach (var service in Changing([.. look.Moving, .. look.Settled]))
            {
                // held to what the version before answers over the same minutes; once nobody's on that, to how it was before any of this
                var together = share < 100 && look.Moving.Contains(service);
                var (now, was) = (Answers.None, Answers.None);
                // our own count, ten seconds at a time, as each server wrote it down: since people were sent to it, and (when that's a while
                // ago) the last two minutes by themselves, so something that's just begun isn't lost in all that went well before
                foreach (var since in time - from > TimeSpan.FromMinutes(4) ? [time.AddMinutes(-2), from] : new[] { from })
                {
                    now = await record.AnswersAsync(service, Revision("new", service)!, since, null, ct);
                    was = together ? await record.AnswersAsync(service, Revision("old", service)!, since, null, ct) : await record.AnswersAsync(service, Revision("old", service)!, Started.AddMinutes(-60), Started, ct);
                    if (Verdict.Failing(now, was, together) is { } failing) throw new PutBackException($"{Upper(Name(service))}: {failing}.");
                }
                // (and since anybody was sent to it: a few that failed at each share are more than a few)
                var each = await EachShareAsync(service, now, was, (version, a, b) => record.AnswersAsync(service, version, a, b, ct));
                if (together && Verdict.Failing(each) is { } altogether) throw new PutBackException($"{Upper(Name(service))}: {altogether}.");
                own[service] = each.Sum((s) => s.Now.Failed);
                // (how long a price is waited for says nothing about how quick the live service is)
                if (service != "live" && Verdict.Slower(now, was, together) is { } slower)
                {
                    if ((look.Slow[service] = look.Slow.GetValueOrDefault(service) + 1) >= 3) throw new PutBackException($"{Upper(Name(service))} is slower: {slower}.");
                }
                else look.Slow[service] = 0;
                // servers that stop by themselves take what they were doing with them, so they can't count it; twice running, as they all
                // go quiet together for a moment when it's the database that's away
                var gone = await record.GoneAsync(service, Revision("new", service)!, Started, ct);
                if (gone > 0 && Verdict.Stopping(gone, await record.GoneAsync(service, Revision("old", service)!, Started.AddMinutes(-60), ct), service == "web" ? 2 : 1) is { } stopping)
                {
                    if ((look.Stopping[service] = look.Stopping.GetValueOrDefault(service) + 1) >= 2) throw new PutBackException($"{Upper(Name(service))}: {stopping}.");
                }
                else look.Stopping[service] = 0;
                if (look.Moving.Contains(service))
                {
                    // (a price is waited for, twenty seconds at a time, so live prices answer a tenth as often as anything else)
                    least = Math.Min(least, service == "live" ? now.Asked * 10 : now.Asked);
                    words.Add(Verdict.Heard(Name(service), now, together ? was : null, service != "live"));
                }
                // and still there, at its own address
                var s = await cloud.ServiceAsync(service, ct);
                if (CloudRun.AddressOf(s, Next) is { } at && await tries.StillAsync(service, at, ct) is { } silent)
                {
                    if ((look.Silent[service] = look.Silent.GetValueOrDefault(service) + 1) >= 3) throw new PutBackException($"{Upper(Name(service))} stopped answering at its own address ({silent}).");
                }
                else look.Silent[service] = 0;
            }
            // something nobody had ever seen go wrong until this version
            foreach (var f in settings ? [] : (await record.FaultsAsync(release, Started, ct)).OfType<JsonObject>())
            {
                var (many, here) = ((long)(f["count"] ?? 0), f["source"]?.ToString() is "server" or "clock");
                if (many >= (here ? 3 : 8)) throw new PutBackException($"Something new went wrong {Verdict.Count(many)} times {(here ? "on our servers" : "in people's browsers")}: {f["name"]}: {f["message"]} ({f["route"]}).");
            }
            // what Google counted, a few minutes behind: a server that's crashed can't count its own
            if (Environment.TickCount64 - look.Google >= options.Pace.Counted * 1000L)
            {
                look.Google = Environment.TickCount64;
                foreach (var service in Changing([.. look.Moving, .. look.Settled]))
                {
                    var together = share < 100 && look.Moving.Contains(service);
                    try
                    {
                        var now = await cloud.CountedAsync(service, Revision("new", service)!, from, Now, ct);
                        var was = await cloud.CountedAsync(service, Revision("old", service)!, together ? from : Started.AddMinutes(-60), together ? Now : Started, ct);
                        var why = Verdict.Failing(now, was, together);
                        if (together) why ??= Verdict.Failing(await EachShareAsync(service, now, was, (version, a, b) => cloud.CountedAsync(service, version, a, b, ct)));
                        if (why is not null) throw new PutBackException($"{Upper(Name(service))}, as Google counts it: {why}.{Verdict.Uncounted(own.GetValueOrDefault(service))}");
                    }
                    catch (CloudException e)
                    {
                        // (it's a second opinion)
                        say($"What Google's counted couldn't be read: {e.Message}");
                    }
                }
            }
            var rest = Changing(look.Settled);
            look.Words = string.Join("; ", words) + (rest.Length > 0 ? $"; and {string.Join(" and ", rest.Select(Name))} {(rest.Length == 1 && rest[0] != "live" ? "is" : "are")} still well." : ".");
        }
        catch (Exception e) when (e is NpgsqlException or TimeoutException && e is not PostgresException { SqlState: "P0001" })
        {
            // (how long that can go on is HereAsync's to say)
            say($"How it's doing can't be read just now: {e.Message}");
        }
        return least == long.MaxValue ? 0 : least;
    }

    /// <summary>
    /// What it's answered at each share so far, and the version before with it: this one, and those before it, which are read again each time, as
    /// some of what's done is only counted a while after (by Google, most of all).
    /// </summary>
    private async Task<List<(Answers Now, Answers Before)>> EachShareAsync(string service, Answers now, Answers was, Func<string, DateTimeOffset, DateTimeOffset, Task<Answers>> answered)
    {
        var shares = new List<(Answers, Answers)> { (now, was) };
        foreach (var one in Held(service))
        {
            var (from, to) = (At(one![0]), At(one[1]));
            shares.Add((await answered(Revision("new", service)!, from, to), await answered(Revision("old", service)!, from, to)));
        }
        return shares;
        static DateTimeOffset At(JsonNode? x) => DateTimeOffset.Parse(x!.ToString(), CultureInfo.InvariantCulture);
    }

    /// <summary>When it was held at each share so far, from and to: kept with where the update's up to, so whoever carries on with it knows.</summary>
    private JsonArray Held(string service)
    {
        if (state["held"] is not JsonObject o) state["held"] = o = [];
        if (o[service] is not JsonArray times) o[service] = times = [];
        return times;
    }

    private DateTimeOffset Started => DateTimeOffset.Parse(state["started"]?.ToString() ?? Now.ToString("O", CultureInfo.InvariantCulture), CultureInfo.InvariantCulture);

    private static string Upper(string s) => char.ToUpperInvariant(s[0]) + s[1..];

    /// <summary>Everyone's on all of it, and the version before is still running: watched for a good while, as some things only show with time.</summary>
    private async Task WatchAsync(CancellationToken ct)
    {
        if (state["first"] is not null || Done("watching")) return;
        step = "watching";
        await TellAsync(new Happened("step", $"Everyone's on version {Short(release)}. The one before is kept running for {Math.Round(options.Pace.Watch / 60.0).ToString("0", CultureInfo.InvariantCulture)} minutes, ready to take them back."));
        var from = await NowAsync(ct);
        var began = Environment.TickCount64;
        var look = new Look([.. Servers, .. Website], []);
        while ((Environment.TickCount64 - began) / 1000 < options.Pace.Watch)
        {
            await RestAsync(options.Pace.Look, ct);
            await LookAsync(look, from, ct);
        }
        await TellAsync(new Happened("look", $"{Held(began)} with everyone on it: {look.Words}"));
        Finished("watching");
    }

    /// <summary>The version before stops running (it can still be started again), and the next update's looked after by this version.</summary>
    private async Task SettleDownAsync(string image, CancellationToken ct)
    {
        step = "done";
        foreach (var service in Servers.Concat(Website))
        {
            var (old, made) = (Revision("old", service)!, Revision("new", service));
            await cloud.ChangeAsync(service, "traffic,annotations", (x) =>
            {
                x["traffic"] = new JsonArray(CloudRun.To(made ?? old, 100));
                if (x["annotations"] is not JsonObject notes) x["annotations"] = notes = [];
                // (one that hasn't changed goes nowhere if this version's put back)
                notes[Was] = old;
            }, 60, () => HereAsync(), ct);
        }
        try
        {
            await cloud.JobImageAsync("update", image, ct);
        }
        catch (CloudException e)
        {
            await TellAsync(new Happened("note", $"The updater itself couldn't be moved on to this version, so the next update's looked after by the one before: {e.Message}"));
        }
        await HereAsync(true);
        await record.EndAsync(id, "done", null, ct);
        say($"Done: everyone's on version {Short(release)}.");
    }

    // ---- and back

    /// <summary>It couldn't go on, and nobody's on it: what's beside the version before is taken away, and that's that.</summary>
    private async Task StopAsync(string why, CancellationToken ct)
    {
        undoing = true;
        say(why);
        foreach (var service in Servers.Concat(Website).Where((s) => Revision("beside", s) is not null))
        {
            try { await cloud.ChangeAsync(service, "traffic", (x) => x["traffic"] = new JsonArray(CloudRun.To(Revision("old", service)!, 100)), 60, null, ct); }
            catch (CloudException e) { say(e.Message); }
        }
        await EndedAsync("stopped", why, ct);
    }

    /// <summary>
    /// Everyone back on the version before: the website first, which may need the new API, then the API and live prices. When it's been a while
    /// since that ran, it's started and seen to be answering before anyone's sent to it. However long it takes, it's tried until it's done.
    /// </summary>
    private async Task UndoAsync(string why, CancellationToken ct)
    {
        undoing = true;
        say($"Putting version {Short(before)} back: {why}");
        // (written down first: whoever carries on from here puts it back too)
        step = "undoing";
        state["undoing"] = why;
        happened.Add(new Happened("undo", why));
        await HereAsync(true);
        await BackAsync(ct);
        await EndedAsync("undone", why, ct);
    }

    /// <summary>Everyone's sent back, whatever can and can't be written down.</summary>
    private async Task BackAsync(CancellationToken ct)
    {
        foreach (var services in new[] { Changing(Website), Changing(Servers) })
        {
            foreach (var service in services)
            {
                for (var go = 1; ; go++)
                {
                    try
                    {
                        await HereTooAsync(service, ct);
                        var (old, made) = (Revision("old", service)!, Revision("new", service)!);
                        var s = await cloud.ServiceAsync(service, ct);
                        if (CloudRun.AddressOf(s, Before) is null || CloudRun.Serving(s) != old && !Running(s, old))
                        {
                            s = await cloud.ChangeAsync(service, "traffic", (x) => x["traffic"] = new JsonArray(CloudRun.To(made, 100, Next), CloudRun.To(old, 0, Before)), 60, null, ct);
                            await ReadyAsync(CloudRun.AddressOf(s, Before), ct);
                        }
                        await cloud.ChangeAsync(service, "traffic", (x) => x["traffic"] = new JsonArray(CloudRun.To(old, 100, Before), CloudRun.To(made, 0)), 60, null, ct);
                        break;
                    }
                    catch (CloudException e) when (go < 20)
                    {
                        say($"{Upper(Name(service))} couldn't be put back yet: {e.Message}");
                        await HereAsync(true);
                        await Task.Delay(TimeSpan.FromSeconds(Math.Min(20, 2 * go)), ct);
                    }
                }
                await TellAsync(new Happened("share", $"Everyone's back on version {Short(before)} of {Name(service)}.", service, new JsonObject { ["share"] = 0 }));
            }
        }
        share = 0;
        // its address of its own goes once nobody needs it (it's what everyone's on)
        foreach (var service in Changing([.. Website, .. Servers]))
        {
            try { await cloud.ChangeAsync(service, "traffic", (x) => x["traffic"] = new JsonArray(CloudRun.To(Revision("old", service)!, 100)), 60, null, ct); }
            catch (CloudException e) { say(e.Message); }
        }
    }

    /// <summary>
    /// Everyone may have been moved to the other city since it went up (migration 179), where each version has a name of its own: the one before is
    /// put up there, beside the one everyone's on, so they can be sent back to it as they would have been in the first.
    /// </summary>
    private async Task HereTooAsync(string service, CancellationToken ct)
    {
        if (Revision("was", service) is not { } was) return;
        var image = InThisCity(was);
        if (await cloud.ImageOfAsync(service, Revision("old", service)!, ct) == image) return;
        string? on = null;
        var s = await cloud.ChangeAsync(service, "template,traffic", (x) =>
        {
            on = CloudRun.Serving(x)!;
            var template = (JsonObject)x["template"]!;
            template["containers"]![0]!["image"] = image;
            template.Remove("revision");
            CloudRun.KeepOwn(template, CloudRun.Kept(x));
            x["traffic"] = new JsonArray(CloudRun.To(on, 100, Next), new JsonObject { ["type"] = CloudRun.Latest, ["percent"] = 0, ["tag"] = Before });
        }, options.Pace.Start, () => HereAsync(), ct);
        var made = CloudRun.Last(s["latestCreatedRevision"]);
        if (made is null || made != CloudRun.Last(s["latestReadyRevision"])) throw new CloudException($"version {Short(before)} wouldn't start here: {s["terminalCondition"]?["message"] ?? "Google didn't say why"}");
        Remember("old", service, made);
        Remember("new", service, on!);
        await TellAsync(new Happened("step", $"Everyone's been moved to the other city since this version went up, so the one before it is up here too now ({Name(service)}).", service));
        await ReadyAsync(CloudRun.AddressOf(s, Before), ct);
    }

    /// <summary>
    /// Put back when our own record can't be reached, going by what Google says is up: the version before is the one an update that's under
    /// way has beside the new one, or the one the last to finish left its name of (<see cref="Was"/>).
    /// </summary>
    public async Task<int> BlindAsync(string why, CancellationToken ct)
    {
        undoing = true;
        foreach (var service in Servers.Concat(Website))
        {
            var s = await cloud.ServiceAsync(service, ct);
            var tagged = (s["traffic"] as JsonArray ?? []).OfType<JsonObject>();
            var old = CloudRun.Last(tagged.FirstOrDefault((t) => t["tag"]?.ToString() == Before)?["revision"]) ?? s["annotations"]?[Was]?.ToString();
            var made = CloudRun.Last(tagged.FirstOrDefault((t) => t["tag"]?.ToString() == Next)?["revision"]) ?? CloudRun.Serving(s);
            if (old is null || made is null || old == made) continue;
            Remember("old", service, old);
            Remember("new", service, made);
        }
        if (Changing([.. Servers, .. Website]).Length == 0)
        {
            say("Google knows of no version before the one that's up: nothing was changed.");
            return 3;
        }
        await BackAsync(ct);
        say("Everyone's back on the version before.");
        for (var go = 1; go <= 40; go++)
        {
            try
            {
                await record.PutBackAsync(why, ct);
                say("And it's written down.");
                return 1;
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException)
            {
                await Task.Delay(TimeSpan.FromSeconds(15), ct);
            }
        }
        say("It couldn't be written down (our own record still can't be reached): press Put it back on the Updates page once it can, so the page says what's so.");
        return 1;
    }

    /// <summary>Whether that version's servers are running now: it has people on it, or an address of its own, which keeps the fewest it ever has going.</summary>
    private static bool Running(JsonObject service, string revision) =>
        (service["trafficStatuses"] as JsonArray ?? []).OfType<JsonObject>().Any((t) => CloudRun.Last(t["revision"]) == revision && ((int)(t["percent"] ?? 0) > 0 || t["tag"] is not null));

    private async Task ReadyAsync(string? address, CancellationToken ct)
    {
        var until = Environment.TickCount64 + 90_000;
        while (address is not null && Environment.TickCount64 < until)
        {
            if (await tries.ReleaseAsync(address, ct) is not null) return;
            await Task.Delay(500, ct);
        }
    }

    /// <summary>Written down, however long our own record takes to be reached: it's what our team hears, and what stops this version going up again.</summary>
    private async Task EndedAsync(string status, string why, CancellationToken ct)
    {
        for (var go = 1; ; go++)
        {
            try
            {
                await HereAsync(true);
                await record.EndAsync(id, status, why, ct);
                say(status == "undone" ? $"Everyone's back on version {Short(before)}." : "It was stopped, and nobody was ever on it.");
                return;
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException && e is not PostgresException { SqlState: "P0001" } && go < 60)
            {
                say($"That couldn't be written down yet: {e.Message}");
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(30, go)), ct);
            }
        }
    }
}
