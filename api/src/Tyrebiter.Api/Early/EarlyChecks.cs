using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Updates;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>The rest of what's looked at besides members themselves: our own rounds, what's running out, and servers that stop by themselves; and holding on to what's gone wrong until it's really over.</summary>
public static class EarlyChecks
{
    public const string AreaAhead = "Coming up";

    internal static string Clock(DateTimeOffset at) => Suspects.Clock(at);

    private static DateTimeOffset? When(JsonNode? n) => n is not null && DateTimeOffset.TryParse(n.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at) ? at : null;

    private static long Long(JsonNode? n) => long.TryParse(n?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var v) ? v : 0;

    // ---- our own rounds

    private static readonly Dictionary<string, string> MembersDoToo = new(StringComparer.Ordinal) { ["search"] = "search", ["listing"] = "listing", ["login"] = "login", ["me"] = "mine" };

    /// <summary>What our own robot has just done without any trouble, and when: whatever's wrong with one of these, it isn't wrong for everybody. Its last round says so, and only lately enough to go by (they're every five minutes).</summary>
    public static IReadOnlyDictionary<string, DateTimeOffset> Can(JsonArray? last, DateTimeOffset now)
    {
        var round = (last ?? []).OfType<JsonObject>().FirstOrDefault();
        if (When(round?["at"]) is not { } at || now - at > TimeSpan.FromMinutes(7)) return new Dictionary<string, DateTimeOffset>();
        return (round!["steps"] as JsonArray ?? []).OfType<JsonObject>().Where((s) => s["ok"]?.ToString() == "true" && MembersDoToo.ContainsKey(s["key"]?.ToString() ?? ""))
            .ToDictionary((s) => MembersDoToo[s["key"]!.ToString()], (_) => at);
    }

    /// <summary>A step that takes this long is one nobody would wait for (thousandths of a second).</summary>
    private const int TooLong = 5_000;

    /// <summary>
    /// Twice running, it can't: somebody should get up, however few people are about. Once can be the line between us and ourselves, so it's
    /// tried again a minute later (<see cref="Rounds"/>).
    /// </summary>
    public static HealthCheck OfRounds(JsonArray? last, bool on, DateTimeOffset now)
    {
        const string Key = "rounds.site";
        var rounds = (last ?? []).OfType<JsonObject>().ToList();
        if (rounds.Count == 0 || When(rounds[0]["at"]) is not { } at) return new(Key, EarlyLook.AreaMembers, "ok", "Our own rounds", on ? "The first is in the next few minutes." : "They start once the site's live.");
        if (now - at > TimeSpan.FromMinutes(20))
            return on ? new(Key, EarlyLook.AreaMembers, "warn", "Our own rounds have stopped", $"The last was at {Clock(at)}. They're every five minutes, day and night.", "Any of the API's servers does the next one: see whether the database is slow, and whether an update has just gone up.") : new(Key, EarlyLook.AreaMembers, "ok", "Our own rounds", "Not running here.");
        JsonObject? Bad(JsonObject r) => (r["steps"] as JsonArray ?? []).OfType<JsonObject>().FirstOrDefault((s) => s["ok"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.False);
        var bad = Bad(rounds[0]);
        if (bad is null)
        {
            var slow = rounds.Count > 1 && Bad(rounds[1]) is null
                ? (rounds[0]["steps"] as JsonArray ?? []).OfType<JsonObject>().FirstOrDefault((s) => Long(s["ms"]) > TooLong && (rounds[1]["steps"] as JsonArray ?? []).OfType<JsonObject>().Any((p) => p["key"]?.ToString() == s["key"]?.ToString() && Long(p["ms"]) > TooLong))
                : null;
            if (slow is not null) return new(Key, EarlyLook.AreaMembers, "warn", $"Our own robot waits too long to {Rounds.Can(slow["key"]?.ToString())}", $"{Seconds(Long(slow["ms"]))} just now, and as long the time before.", "Look at how the database and the servers are going (below).");
            return new(Key, EarlyLook.AreaMembers, "ok", "Our own rounds", $"Everything worked at {Clock(at)}, in {Seconds(Long(rounds[0]["ms"]))}.");
        }
        var before = rounds.Count > 1 && When(rounds[1]["at"]) is { } then && at - then < TimeSpan.FromMinutes(12) ? Bad(rounds[1]) : null;
        var why = bad["why"]?.ToString();
        if (before is null) return new(Key, EarlyLook.AreaMembers, "ok", "Our own rounds", $"At {Clock(at)} it couldn't {Rounds.Can(bad["key"]?.ToString())}{(why is null ? "" : $" ({why})")}: it's trying again.");
        var same = before["key"]?.ToString() == bad["key"]?.ToString();
        // (the one that isn't something broken: somebody may have changed our pages on their way to people)
        if (same && bad["key"]?.ToString() == "ours")
            return new(Key, EarlyLook.AreaMembers, "fail", "Our pages aren't as we built them", $"It looked twice, as anybody's browser would: {why} (at {Clock(When(rounds[1]["at"])!.Value)} and {Clock(at)}).",
                "Treat it as somebody in our site until you know it isn't: docs/break-in.md says what to do, in order. If a version's going up just now, see whether it was this one.", Value: 1);
        return new(Key, EarlyLook.AreaMembers, "fail", same ? $"Our own robot can't {Rounds.Can(bad["key"]?.ToString())}" : "Our own robot can't get round the site",
            $"{(why is null ? "It tried twice" : $"It tried twice: {why}")} (at {Clock(When(rounds[1]["at"])!.Value)} and {Clock(at)}).", "Try it yourself first. Early warning says what changed just before.", Value: 1);
    }

    private static string Seconds(long ms) => $"{(ms / 1000.0).ToString("0.0", CultureInfo.InvariantCulture)} seconds";

    // ---- what's running out

    /// <summary>What was found this morning (<see cref="Coming"/>), as it was said then, and whether the looking itself has stopped.</summary>
    public static IEnumerable<HealthCheck> OfComing(JsonObject? mark, bool on, DateTimeOffset now)
    {
        if (mark is null || When(mark["at"]) is not { } at)
        {
            if (on) yield return new("coming.looked", AreaAhead, "ok", "What's running out", "It's looked at each morning.");
            yield break;
        }
        if (now - at > TimeSpan.FromHours(50) && on)
            yield return new("coming.looked", AreaAhead, "warn", "Nobody's looked at what's running out", $"The last look was {(int)(now - at).TotalDays} days ago. It's every morning.", "It's one of the clock's jobs: see whether it's failing (Auction clock).");
        foreach (var x in (mark["items"] as JsonArray ?? []).OfType<JsonObject>())
            if (x["key"]?.ToString() is { Length: > 0 } key && x["title"]?.ToString() is { Length: > 0 } title)
                yield return new($"coming.{key}", AreaAhead, x["status"]?.ToString() is "warn" or "fail" ? x["status"]!.ToString() : "ok", title, x["detail"]?.ToString(), x["fix"]?.ToString());
    }

    /// <summary>The dates our team keeps: said a month ahead, and loudly in the last three days.</summary>
    public static HealthCheck OfDates(JsonArray? dates)
    {
        const string Key = "coming.dates";
        var all = (dates ?? []).OfType<JsonObject>().Select((d) => (What: d["what"]?.ToString() ?? "", Days: (int)Long(d["days"]))).OrderBy((d) => d.Days).ToList();
        var due = all.Where((d) => d.Days <= 30).ToList();
        if (due.Count == 0) return new(Key, AreaAhead, "ok", "Dates to keep", all.Count == 0 ? "Nothing's due in the next month." : $"Next: {all[0].What}, {In(all[0].Days)}.");
        // (once it's well past, whoever was told has been told)
        var pressing = due.Any((d) => d.Days is <= 3 and >= -3);
        return new(Key, AreaAhead, pressing ? "fail" : "warn", $"{due[0].What}: due {In(due[0].Days)}", due.Count == 1 ? null : $"Then {string.Join("; ", due.Skip(1).Take(5).Select((d) => $"{d.What}, {In(d.Days)}"))}.",
            "See to it, then press Done beside it (Early warning), and it's due again next year.", Value: due[0].Days);
    }

    public static string In(int days) => days switch { < -1 => $"{-days} days ago", -1 => "yesterday", 0 => "today", 1 => "tomorrow", _ => $"in {days} days" };

    // ---- what our team's turned off

    private static readonly Lazy<Dictionary<string, string>> SwitchNames = new(() =>
    {
        using var stream = typeof(EarlyChecks).Assembly.GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var all = JsonNode.Parse(stream)!["early"]?["switches"] as JsonObject ?? throw new InvalidOperationException("shared.json has no early: run api/tools/export-shared.mjs");
        return all.ToDictionary((x) => x.Key, (x) => x.Value!.ToString(), StringComparer.Ordinal);
    });

    public static string SwitchName(string key) => SwitchNames.Value.GetValueOrDefault(key, key);

    /// <summary>Said until each is on again, so nobody forgets it was only for now.</summary>
    public static HealthCheck OfSwitches(JsonArray? off)
    {
        const string Key = "website.switches", Area = "Website";
        var all = (off ?? []).OfType<JsonObject>().Select((x) => (Name: SwitchName(x["key"]?.ToString() ?? ""), By: x["said"]?["by"]?.ToString(), At: When(x["said"]?["at"]), Why: x["said"]?["why"]?.ToString())).ToList();
        if (all.Count == 0) return new(Key, Area, "ok", "Parts turned off", "Everything's on.");
        return new(Key, Area, "warn", $"Turned off for now: {string.Join(", ", all.Select((x, i) => i == 0 ? x.Name : char.ToLowerInvariant(x.Name[0]) + x.Name[1..]))}",
            string.Join(" ", all.Where((x) => x.By is not null && x.At is not null).Select((x) => $"{x.Name}, by {x.By} at {Clock(x.At!.Value)}: {x.Why?.TrimEnd('.')}.")) is { Length: > 0 } said ? said : null,
            "Turn it back on once it's been seen to (Early warning).", Value: all.Count);
    }

    // ---- servers that stop by themselves

    public static HealthCheck OfServers(JsonArray? gone)
    {
        const string Key = "website.servers", Area = "Website";
        var all = (gone ?? []).OfType<JsonObject>().Select((g) => (Name: g["service"]?.ToString() switch { "api" => "the API", "web" => "the website", "live" => "live prices", { } s => s, _ => "" }, Soon: Long(g["soon"]), Hour: Long(g["hour"]), Six: Long(g["six"]), Running: Long(g["running"]))).ToList();
        long soon = all.Sum((g) => g.Soon), hour = all.Sum((g) => g.Hour), six = all.Sum((g) => g.Six);
        const string Fix = "Google starts another each time. It's nearly always out of memory: Cloud Run → the service → Logs, at the time it stopped, says so.";
        if (all.Any((g) => g.Soon >= 5 && g.Soon >= g.Running))
            return new(Key, Area, "fail", $"Servers keep stopping by themselves: {Verdict.Count(soon)} in the last 20 minutes", $"{Each((g) => g.Soon)}.", Fix, Value: soon);
        if (hour >= 3 || six >= 6)
            return new(Key, Area, "warn", hour >= 3 ? $"Servers are stopping by themselves: {Verdict.Count(hour)} in the last hour" : $"Servers are stopping by themselves: {Verdict.Count(six)} in the last 6 hours", $"{Each((g) => hour >= 3 ? g.Hour : g.Six)}.", Fix, Value: hour);
        return new(Key, Area, "ok", "Servers", six == 0 ? "None has stopped by itself in the last 6 hours." : $"{Verdict.Count(six)} stopped by {(six == 1 ? "itself" : "themselves")} in the last 6 hours, and another took over.");

        string Each(Func<(string Name, long Soon, long Hour, long Six, long Running), long> of)
        {
            var said = string.Join(", ", all.Where((g) => of(g) > 0).Select((g) => $"{Verdict.Count(of(g))} of {g.Name}'s"));
            return said.Length > 0 ? char.ToUpperInvariant(said[0]) + said[1..] : said;
        }
    }

    // ---- until it's really over

    /// <summary>
    /// What's gone wrong stays said for a few minutes after it was last seen: with few people about it comes and goes by the minute, and
    /// nobody should be told "fixed" and "failing again" over and over. Whoever's just fixed it is told how it's looking, and when it'll be over.
    /// </summary>
    public static (IReadOnlyList<HealthCheck> Checks, JsonObject Held) Hold(IReadOnlyList<HealthCheck> checks, JsonObject? held, DateTimeOffset now)
    {
        var keep = new JsonObject();
        var all = new List<HealthCheck>();
        foreach (var c in checks)
        {
            if (!Holds(c.Key))
            {
                all.Add(c);
                continue;
            }
            var was = held?[c.Key] as JsonObject;
            if (Rank(c.Status) >= Rank(was?["status"]?.ToString()) && c.Status is "warn" or "fail")
            {
                keep[c.Key] = new JsonObject { ["status"] = c.Status, ["title"] = c.Title, ["detail"] = c.Detail, ["fix"] = c.Fix, ["at"] = now.UtcDateTime.ToString("o", CultureInfo.InvariantCulture) };
                all.Add(c);
            }
            else if (was is not null && Still(was))
            {
                keep[c.Key] = was.DeepClone();
                all.Add(Kept(c.Key, c.Area, was, c.Status is "warn" or "fail"));
            }
            else
            {
                if (c.Status is "warn" or "fail") keep[c.Key] = new JsonObject { ["status"] = c.Status, ["title"] = c.Title, ["detail"] = c.Detail, ["fix"] = c.Fix, ["at"] = now.UtcDateTime.ToString("o", CultureInfo.InvariantCulture) };
                all.Add(c);
            }
        }
        // (one that's only there while it's wrong)
        foreach (var (key, x) in held ?? [])
            if (x is JsonObject was && Holds(key) && checks.All((c) => c.Key != key) && Still(was))
            {
                keep[key] = was.DeepClone();
                all.Insert(0, Kept(key, EarlyLook.AreaMembers, was, false));
            }
        return (all, keep);

        static bool Holds(string key) => key.StartsWith("journeys.", StringComparison.Ordinal);
        static int Rank(string? status) => status switch { "fail" => 2, "warn" => 1, _ => 0 };
        static TimeSpan For(JsonObject was) => TimeSpan.FromMinutes(was["status"]?.ToString() == "fail" ? 6 : 15);
        bool Still(JsonObject was) => When(was["at"]) is { } at && now - at < For(was) && was["status"]?.ToString() is "fail" or "warn";
        static HealthCheck Kept(string key, string area, JsonObject was, bool wrong) => new(key, area, was["status"]!.ToString(), was["title"]?.ToString() ?? key, was["detail"]?.ToString(),
            wrong ? was["fix"]?.ToString() : $"Nothing's looked wrong since {Clock(When(was["at"])!.Value)}. It's over at {Clock(When(was["at"])!.Value + For(was))} if that lasts.");
    }
}
