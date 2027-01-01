using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Updates;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>When it began: somewhere after the first and by the second. With few people about, nobody may have tried for a while in between.</summary>
public sealed record Onset(DateTimeOffset From, DateTimeOffset To);

/// <summary>Something that changed: when, what kind of thing it is, and what happened, in words.</summary>
public sealed record Change(DateTimeOffset At, string Kind, string Words);

/// <summary>Something that could be why: what, why we think so, and how much (0 to 1).</summary>
public sealed record Suspect(string Kind, string Words, string Why, double Score, DateTimeOffset? At = null);

/// <summary>
/// What changed just before a problem, and which of it could be why: worked out by rule, from what we keep a record of, before anybody (or
/// Claude) has a look. What it goes by is what whoever's on call would: what's failing and what that leans on, when it began, what happened
/// just before then, and whether the new version's any worse than the old. (SuspectsTests; tests/warnings tries it on real ones.)
/// </summary>
public static class Suspects
{
    // ---- what leans on what

    /// <summary>
    /// The companies and parts of our own that each thing people do goes through, besides the API and its database, which everything does.
    /// One with a "?" is only gone through some of the time, so its being fine says nothing about them.
    /// </summary>
    private static readonly Dictionary<string, string[]> LeansOn = new(StringComparer.Ordinal)
    {
        ["visits"] = ["website", "edge"], ["pages"] = ["website", "edge"], ["files"] = ["website", "edge"], ["blocked"] = ["website", "edge"], ["crash"] = [], ["browse"] = ["memory?"], ["search"] = ["memory", "search?"], ["listing"] = ["memory?", "photos?"],
        ["bid"] = [], ["login"] = ["login", "verify?", "resend?"], ["stay"] = ["login"], ["join"] = ["login", "verify", "resend"], ["code"] = ["verify?", "resend?"], ["pay"] = ["stripe?"], ["paid"] = ["stripe"],
        ["sell"] = ["photos?", "claude?", "background?"], ["ask"] = ["resend?"], ["mine"] = [], ["business"] = ["photos?", "vision?", "shops?"], ["team"] = ["claude?", "github?"], ["contact"] = [],
    };

    /// <summary>What it goes through, always or now and then.</summary>
    private static IEnumerable<string> Through(string journey) => LeansOn.GetValueOrDefault(journey, []).Select((p) => p.TrimEnd('?'));

    /// <summary>And each of Site health's own checks, by how its name starts.</summary>
    private static readonly (string Check, string[] On)[] ChecksLeanOn =
    [
        ("messages.", ["twilio", "resend", "apple", "google"]), ("money.stripe", ["stripe"]), ("money.autopay", ["stripe"]), ("money.payment", ["stripe"]), ("payments.", ["stripe"]), ("website.up", ["website", "edge"]), ("website.live", ["live"]),
        ("rounds.", ["website", "edge", "live"]), ("jobs.screening", ["claude"]), ("jobs.background", ["background"]), ("jobs.courier", ["courier"]), ("oncall.status_site", ["photos"]), ("clock.", []), ("auctions.", []), ("db.", []),
    ];

    private static readonly Dictionary<string, string> Companies = new(StringComparer.Ordinal)
    {
        ["stripe"] = "Stripe", ["verify"] = "Twilio's codes", ["twilio"] = "Twilio", ["resend"] = "Resend", ["photos"] = "Google Cloud Storage", ["login"] = "Supabase Auth", ["claude"] = "Claude", ["github"] = "GitHub", ["apple"] = "Apple", ["google"] = "Google's alerts",
    };

    /// <summary>What each thing people do goes through besides the API and its database, a line each, for Claude.</summary>
    public static string Map() => string.Join("\n", JourneyList.All.Select((j) => $"- {j.Key} ({j.Name}): {(LeansOn.GetValueOrDefault(j.Key, []) is { Length: > 0 } on ? string.Join(", ", on.Select((p) => p[^1] == '?' ? $"{Part(p[..^1])} (some of the time)" : Part(p))) : "only the API and its database")}"));

    private static string Part(string key) => key switch
    {
        "website" => "the website's servers", "edge" => "Fastly", "memory" => "what's for sale, kept in each API server's memory", "search" => "the search engine, for what's sold", "background" => "the vehicle records company",
        "vision" => "Google Cloud Vision", "shops" => "dealers' own online shops", _ => Company(key),
    };

    private static string Company(string key) => Companies.GetValueOrDefault(key, char.ToUpperInvariant(key[0]) + key[1..]);

    // ---- when it began

    /// <summary>
    /// The minute things changed, by which split makes what's seen the likeliest: a few failures before it don't hide it, and neither do a
    /// few that worked after. Each row is a minute: [asked, worked, refused, failed, slow, crawl], with none left out (<see cref="EachMinute"/>).
    /// </summary>
    public static Onset? Began(string kind, IReadOnlyList<(DateTimeOffset At, long[] N)> minutes)
    {
        if (minutes.Count < 5) return null;
        (long Bad, long All) Of(long[] n) => kind switch
        {
            "failing" => (n[3], n[0]),
            "refused" or "turned away" => (n[2], n[0] - n[3]),
            "crawling" => (n[5], n[0] - n[3]),
            "slow" => (n[4], n[0] - n[3]),
            // (what's gone quiet: each minute with nothing done is a bad one)
            _ => (n[1] == 0 ? 1 : 0, 1),
        };
        var rows = minutes.Select((m) => Of(m.N)).ToList();
        long bad = rows.Sum((r) => r.Bad), all = rows.Sum((r) => r.All);
        if (bad == 0 || all == 0) return null;
        long before = 0, tried = 0;
        double best = 0;
        var at = -1;
        for (var i = 0; i < rows.Count; i++)
        {
            if (i > 0 && tried > 0 && all - tried > 0)
            {
                double was = (double)before / tried, now = (double)(bad - before) / (all - tried);
                var gain = Likely(before, tried) + Likely(bad - before, all - tried) - Likely(bad, all);
                if (now > was && gain > best) (best, at) = (gain, i);
            }
            before += rows[i].Bad;
            tried += rows[i].All;
        }
        // (bad from the first minute there is: it began before we were looking)
        if (at < 0) return rows[0].Bad > 0 ? new(minutes[0].At, minutes[0].At) : null;
        var first = at;
        while (first < rows.Count - 1 && rows[first].Bad == 0) first++;
        var last = first - 1;
        while (last > 0 && rows[last].All - rows[last].Bad <= 0) last--;
        return new(minutes[Math.Max(0, last)].At, minutes[first].At);

        static double Likely(long bad, long all) => bad <= 0 || bad >= all ? 0 : bad * Math.Log((double)bad / all) + (all - bad) * Math.Log(1 - (double)bad / all);
    }

    /// <summary>
    /// Every minute there was, up to <paramref name="to"/>: one nobody asked anything in isn't kept, and when it's that nobody does any more
    /// that's all there is to see of it.
    /// </summary>
    public static IReadOnlyList<(DateTimeOffset At, long[] N)> EachMinute(IReadOnlyList<(DateTimeOffset At, long[] N)> kept, DateTimeOffset to)
    {
        var all = new List<(DateTimeOffset At, long[] N)>();
        foreach (var minute in kept)
        {
            Up(minute.At);
            all.Add(minute);
        }
        Up(to);
        return all;

        void Up(DateTimeOffset until)
        {
            while (all.Count > 0 && all[^1].At.AddMinutes(1) is var next && next < until) all.Add((next, new long[6]));
        }
    }

    /// <summary>The first of them, and no later than it was noticed.</summary>
    public static Onset First(IReadOnlyList<Onset> each, DateTimeOffset noticed)
    {
        if (each.Count == 0) return new(noticed.AddMinutes(-3), noticed);
        var to = each.Min((o) => o.To);
        // (one that began hours before the rest is something else that's been going on)
        var near = each.Where((o) => o.To - to <= TimeSpan.FromMinutes(20)).ToList();
        if (near.Count * 2 < each.Count) near = [.. each.Where((o) => noticed - o.To <= TimeSpan.FromHours(3))];
        if (near.Count == 0) near = [.. each];
        to = near.Min((o) => o.To);
        return new(near.Where((o) => o.To - to <= TimeSpan.FromMinutes(5)).Max((o) => o.From) is var from && from <= to ? from : to, to);
    }

    // ---- what's failing, and what that leans on

    private static readonly CultureInfo Any = CultureInfo.InvariantCulture;

    private static DateTimeOffset? When(JsonNode? n) => n is not null && DateTimeOffset.TryParse(n.ToString(), Any, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at) ? at : null;

    private static long Long(JsonNode? n) => long.TryParse(n?.ToString(), NumberStyles.Integer, Any, out var v) ? v : 0;

    private static IEnumerable<JsonObject> List(JsonNode? n) => (n as JsonArray ?? []).OfType<JsonObject>();

    private static string Text(JsonNode? n) => n?.ToString() ?? "";

    /// <summary>The checks that are failing (or were when it opened, if it's already over).</summary>
    public static IReadOnlyList<string> Failing(JsonObject facts)
    {
        var now = List(facts["failing"]).Select((c) => Text(c["key"])).Where((k) => k.Length > 0).ToList();
        return now.Count > 0 ? now : [.. List(facts["was"]).Select((c) => Text(c["key"])).Where((k) => k.Length > 0)];
    }

    /// <summary>The journeys among them ("bid" of "journeys.bid").</summary>
    public static IReadOnlyList<string> Journeys(IReadOnlyList<string> failing) => [.. failing.Where((k) => k.StartsWith("journeys.", StringComparison.Ordinal) && k != "journeys.all").Select((k) => k["journeys.".Length..])];

    /// <summary>What each of our own robot's steps is, of what people do; and what it goes through besides, when that isn't the same.</summary>
    private static readonly Dictionary<string, (string Journey, string[] On)> Robot = new(StringComparer.Ordinal)
    {
        ["home"] = ("pages", ["website", "edge"]), ["script"] = ("files", ["website", "edge"]), ["search"] = ("search", ["memory"]), ["listing"] = ("listing", ["website", "edge"]), ["photo"] = ("", ["photos", "edge"]), ["live"] = ("", ["live"]), ["ours"] = ("blocked", ["website", "edge", "photos"]),
        ["login"] = ("login", ["login"]), ["me"] = ("mine", []), ["bid"] = ("bid", []), ["logout"] = ("mine", []),
    };

    /// <summary>The steps our own robot couldn't do the last time it went round, when that's what's failing.</summary>
    private static List<string> Couldnt(JsonObject facts, IReadOnlyList<string> failing) => !failing.Any((k) => k.StartsWith("rounds.", StringComparison.Ordinal)) ? []
        : [.. List(List(facts["rounds"]).FirstOrDefault((r) => r["ok"]?.ToString() == "false")?["steps"]).Where((s) => s["ok"]?.ToString() == "false").Select((s) => Text(s["key"])).Where(Robot.ContainsKey)];

    /// <summary>What says for itself what's wrong, so there's nothing to work out: a date that's come round, something that isn't set up.</summary>
    private static readonly string[] Plain = ["coming.", "setup.", "security.", "oncall.", "backups.", "outside.", "money.month_end", "money.bank"];

    public static bool Worth(IReadOnlyList<string> failing) => failing.Any((k) => !Plain.Any((p) => k.StartsWith(p, StringComparison.Ordinal)));

    private static HashSet<string> Leaning(IReadOnlyList<string> failing, List<string> couldnt)
    {
        var on = new HashSet<string>(couldnt.SelectMany((s) => Robot[s].On), StringComparer.Ordinal);
        foreach (var key in failing)
        {
            if (couldnt.Count > 0 && key.StartsWith("rounds.", StringComparison.Ordinal)) continue;
            if (key.StartsWith("journeys.", StringComparison.Ordinal)) on.UnionWith(Through(key["journeys.".Length..]));
            else foreach (var (check, parts) in ChecksLeanOn) if (key.StartsWith(check, StringComparison.Ordinal)) on.UnionWith(parts);
        }
        return on;
    }

    /// <summary>How near something was to when it began: right then is 1, twenty minutes before half that, three hours before hardly anything, and after it nothing at all.</summary>
    private static double Near(DateTimeOffset at, Onset began, double after = 1)
    {
        if (at > began.To.AddMinutes(after)) return 0;
        var before = (began.From - at).TotalMinutes;
        return before <= 2 ? 1 : 1 / (1 + (before - 2) / 20);
    }

    /// <summary>"at 2:02 pm, 3 minutes before it began".</summary>
    private static string Before(DateTimeOffset at, Onset began)
    {
        var minutes = (int)Math.Round((began.To - at).TotalMinutes);
        return $"at {Clock(at)}, {(minutes <= 0 ? "just as it began" : minutes < 120 ? $"{minutes} minute{(minutes == 1 ? "" : "s")} before it began" : $"{minutes / 60} hours before it began")}";
    }

    private static readonly TimeZoneInfo Brisbane = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    /// <summary>A time in Brisbane as the rest of the site says one: "2:02 pm". brisbaneClock() in src/lib/earlyWords.ts is the same.</summary>
    public static string Clock(DateTimeOffset at)
    {
        var there = TimeZoneInfo.ConvertTime(at, Brisbane);
        return $"{there.ToString("h:mm", Any)} {(there.Hour < 12 ? "am" : "pm")}";
    }

    /// <summary>The time, and the day as well once it's so long before <paramref name="from"/> that the time alone could be any day's.</summary>
    public static string Clock(DateTimeOffset at, DateTimeOffset from) => from - at < TimeSpan.FromHours(20) ? Clock(at) : $"{Clock(at)} on {TimeZoneInfo.ConvertTime(at, Brisbane).ToString("ddd d MMM", CultureInfo.InvariantCulture)}";

    // ---- everything that changed, in order

    /// <summary>What's done on the staff pages that can change how the site works for everyone, in words; what's only about one member or one listing is left out.</summary>
    private static readonly Dictionary<string, string> Everyone = new(StringComparer.Ordinal)
    {
        ["settings"] = "changed a setting", ["switch"] = "turned a part of the site on or off", ["price-plan"] = "planned a price change", ["price-cancel"] = "cancelled a price change", ["prices-restore"] = "put the prices back",
        ["price-test-plan"] = "planned a price test", ["price-test-stop"] = "stopped a price test", ["vehicle-switch"] = "turned vehicle checks on or off", ["vehicle-costs"] = "changed what vehicle checks cost", ["courier-settings"] = "changed the couriers' settings",
        ["boost-settings"] = "changed the boosts' settings", ["screen-settings"] = "changed the automatic checks", ["car-ratings"] = "changed the car ratings", ["new-cars-set"] = "changed the New Car Showroom", ["partner-save"] = "changed a partner",
        ["outages"] = "changed how auctions are moved", ["extend-closing"] = "moved auctions' closes", ["update-hold"] = "held updates, or let them go", ["update-now"] = "sent an update now", ["update-undo"] = "put a version back", ["city-move"] = "moved everyone to the other city",
        ["status-post"] = "posted on the status page", ["article-feed-save"] = "changed a publisher's feed", ["door"] = "shut a door, or opened one",
    };

    /// <summary>Each door our team can shut in a hurry (Admin → Alarms; migration 184), as it's shut and as it's opened again.</summary>
    private static readonly Dictionary<string, (string Shut, string Opened)> Doors = new(StringComparer.Ordinal)
    {
        ["everyone"] = ("logged everybody out", "logged everybody out"), ["cashouts"] = ("stopped every cash-out", "let cash-outs go again"), ["software"] = ("shut other companies' software out", "let other companies' software in again"),
        ["changes"] = ("stopped anything new being taken", "let new things be taken again"), ["team"] = ("shut the staff pages to everyone but owners", "opened the staff pages to the team again"),
    };

    /// <summary>In order, for our own page; or (<paramref name="named"/> false) for Claude, which is only told that it was somebody on our team.</summary>
    public static IReadOnlyList<Change> Timeline(JsonObject facts, Onset began, bool named = true)
    {
        var all = new List<Change>();
        void Add(DateTimeOffset? at, string kind, string words)
        {
            if (at is { } t && t > began.From.AddHours(-6)) all.Add(new(t, kind, words));
        }
        foreach (var u in List(facts["updates"]))
        {
            var what = Text(u["what"]) == "settings" ? "settings from Terraform" : $"version {Text(u["release"])}";
            Add(When(u["started_at"]), "update", $"An update began: {what}{First3(u["changes"])}.");
            foreach (var e in List(u["events"])) if (Text(e["kind"]) is "share" or "look" or "step") Add(When(e["at"]), "update", $"Update {what}: {Text(e["words"])}");
            if (When(u["ended_at"]) is { } ended) Add(ended, "update", Text(u["status"]) == "undone" ? $"Update {what} was put back: {Text(u["why"])}" : $"Update {what} was finished.");
        }
        foreach (var a in List(facts["changed"]))
            if (Did(a) is { } did) Add(When(a["at"]), "team", $"{Who(a, named)} {did}.");
        foreach (var c in List(facts["companies"]))
        {
            Add(When(c["from"]), "company", $"{Company(Text(c["company"]))} stopped answering{(Text(c["why"]) is { Length: > 0 } w ? $" ({w})" : "")}.");
            Add(When(c["to"]), "company", $"{Company(Text(c["company"]))} was answering again.");
        }
        foreach (var e in List(facts["errors"]))
            if (When(e["first_seen"]) is { } seen && seen > began.From.AddMinutes(-60)) Add(seen, "error", $"A fault nobody had seen before: {Text(e["name"])}{(Text(e["route"]) is { Length: > 0 } r ? $" in {r}" : "")} ({Verdict.Count(Long(e["count"]))} so far).");
        foreach (var c in List(facts["checks"]))
            if (Text(c["to"]) is "fail" or "warn" || Text(c["from"]) == "fail") Add(When(c["at"]), "check", Text(c["to"]) == "ok" ? $"All right again: {Text(c["title"])}." : $"{(Text(c["to"]) == "fail" ? "Failing" : "Worth a look")}: {Text(c["title"])}.");
        foreach (var s in List(facts["servers"])) if (Long(s["soon"]) > 0) Add(When(s["last"]), "servers", $"{Verdict.Count(Long(s["soon"]))} of {Service(Text(s["service"]))}'s servers have stopped by themselves in the last 20 minutes, the latest now.");
        foreach (var o in List(facts["outages"])) Add(When(o["from"]), "outage", $"Nobody could bid for {Verdict.Count(Long(o["minutes"]))} minutes.");
        foreach (var m in List(facts["moves"])) Add(When(m["at"]), "city", $"Everyone being moved to the other city ({Text(m["to"])}).");
        foreach (var c in List(facts["clock"])) Add(When(c["at"]), "clock", $"The clock couldn't do: {string.Join(", ", (c["failed"] as JsonArray ?? []).Select((f) => Text(f)))}.");
        all.Add(new(began.To, "began", began.From < began.To.AddMinutes(-2) ? $"It began some time after {Clock(began.From)}: nobody had tried in between." : "It began."));
        return [.. all.DistinctBy((c) => (c.At, c.Words)).OrderBy((c) => c.At).TakeLast(60)];
    }

    /// <summary>What was done, with what it was done to: "turned off Live prices", "changed a setting (selling)".</summary>
    private static string? Did(JsonObject a)
    {
        if (!Everyone.TryGetValue(Text(a["action"]), out var did)) return null;
        var target = Text(a["target"]);
        var name = target[(target.IndexOf(':', StringComparison.Ordinal) + 1)..];
        return Text(a["action"]) switch
        {
            "switch" => $"turned {(Text(a["detail"]?["on"]) == "true" ? "back on" : "off")}: {EarlyChecks.SwitchName(name)}",
            "settings" => $"changed the {name} settings",
            "door" when Doors.TryGetValue(name, out var door) => Text(a["detail"]?["open"]) == "true" ? door.Opened : door.Shut,
            _ => name.Length > 0 && target.Contains(':', StringComparison.Ordinal) && !name.All(char.IsDigit) ? $"{did} ({name})" : did,
        };
    }

    private static string Who(JsonObject a, bool named) => named || Text(a["who"]) == "the server" ? Capital(Text(a["who"])) : "Somebody on our team";

    private static string First3(JsonNode? changes)
    {
        var all = (changes as JsonArray ?? []).Select((c) => Text(c)).Where((c) => c.Length > 0).ToList();
        return all.Count == 0 ? "" : $" ({string.Join("; ", all.Take(3))}{(all.Count > 3 ? $", and {all.Count - 3} more" : "")})";
    }

    private static string Service(string s) => s switch { "api" => "the API", "web" => "the website", "live" => "live prices", _ => s };

    // ---- which of it could be why

    public static IReadOnlyList<Suspect> Rank(JsonObject facts, Onset began, IReadOnlyList<JourneySeen> journeys, DateTimeOffset now, bool named = true)
    {
        var failing = Failing(facts);
        var couldnt = Couldnt(facts, failing);
        IReadOnlyList<string> doing = [.. Journeys(failing).Union(couldnt.Select((s) => Robot[s].Journey).Where((j) => j.Length > 0))];
        var on = Leaning(failing, couldnt);
        var all = new List<Suspect>();

        foreach (var u in List(facts["updates"])) if (Update(u, facts, began, doing, failing) is { } s) all.Add(s);

        // the companies it goes through, and ones it doesn't (a company can fail before five calls in a row have said so)
        foreach (var c in List(facts["companies"]))
        {
            if (When(c["from"]) is not { } from || (When(c["to"]) is { } to && to < began.From)) continue;
            var key = Text(c["company"]);
            var near = Near(from, began, after: 6);
            var score = (on.Contains(key) ? 0.95 : 0.2) * Math.Max(near, on.Contains(key) && When(c["to"]) is null ? 0.6 : 0);
            all.Add(new("company", $"{Company(key)} isn't answering", $"It stopped {Before(from, began)}{(on.Contains(key) ? ", and what's failing goes through it" : ", but what's failing doesn't go through it")}.", score, from));
        }

        // the database: whoever everything else there is waiting for, when somebody is; else what its own checks say
        var checks = List(facts["failing"]).Concat(List(facts["older"])).Concat(List(facts["warnings"])).ToList();
        if (Holding(facts) is { } held && When(held["began"]) is { } open)
            all.Add(new("held", $"Something {(Left(held) ? "left open" : "slow")} in the database, with {Verdict.Count(Long(held["waiting"]))} waiting behind it", $"{Whose(held)} began it at {Clock(open, began.To)}{(Left(held) ? $" and it's done nothing for {Lasted(Long(held["still"]))}" : "")}. The last it asked: “{Cut(ErrorTrack.ScrubSql(Text(held["last"]), 200), 120)}”.", 0.95 * Math.Max(Near(open, began, after: 4), 0.6), open));
        else if (checks.Where((c) => Text(c["key"]).StartsWith("db.", StringComparison.Ordinal)).OrderBy((c) => When(c["since"])).FirstOrDefault() is { } db && When(db["since"]) is { } since)
            all.Add(new("database", $"The database: {Lower(Text(db["title"]))}", $"Since {Clock(since, began.To)}, and everything goes through it.", 0.9 * Math.Max(Near(since, began, after: 4), 0.4), since));
        else if (Long(facts["database"]?["waiting"]) >= 10)
            all.Add(new("database", "Something's holding the database up", $"{Verdict.Count(Long(facts["database"]!["waiting"]))} things are waiting for something else to let go.", 0.75));

        // nobody's failing: they're all being told the same thing
        foreach (var key in doing)
        {
            if (journeys.FirstOrDefault((j) => j.Journey.Key == key) is not { } j || JourneyRules.Look(j, null, now) is not { Kind: "refused" or "turned away" }) continue;
            var said = j.Reasons.Sum((r) => r.Times);
            if (said == 0) continue;
            var (reason, times) = j.Reasons.MaxBy((r) => r.Times);
            if (times * 5 < said * 3) continue;
            all.Add(new("rule", $"They're all being told the same thing: “{reason}”", $"{(times == said ? "Every" : $"{Verdict.Count(times)} of {Verdict.Count(said)}")} {(times == said ? "one" : "")} of those turned away from {Lower(j.Journey.Name)} in the last hour{(Known(reason) is { } means ? $". {means}" : "")}.".Replace("  ", " ", StringComparison.Ordinal), 0.85));
        }

        // somebody on our team changed something for everyone
        foreach (var a in List(facts["changed"]))
        {
            if (Did(a) is not { } did || When(a["at"]) is not { } at) continue;
            var score = (Text(a["action"]) is "settings" or "switch" or "vehicle-switch" or "outages" or "door" ? 0.8 : Text(a["action"]) is "status-post" ? 0.02 : 0.5) * Near(at, began);
            all.Add(new("team", $"{Who(a, named)} {did}", $"{Capital(Before(at, began))}.", score, at));
        }

        // servers that keep falling over, a rush of people, a fault nobody had seen before
        if (List(facts["servers"]).OrderByDescending((s) => Long(s["soon"])).FirstOrDefault() is { } gone && Long(gone["soon"]) >= 3)
            all.Add(new("servers", $"{Capital(Service(Text(gone["service"])))}'s servers keep stopping", $"{Verdict.Count(Long(gone["soon"]))} have stopped by themselves in the last 20 minutes, which is usually memory.", 0.8, When(gone["last"])));
        if (journeys.FirstOrDefault((j) => j.Journey.Key == "visits")?.All.Last(30) is { Middle: >= 30 } v && v.Now.Worked >= 3 * v.Middle)
            all.Add(new("crowd", $"Far more people than usual are here ({Verdict.Count(v.Now.Worked / Math.Max(1, v.Middle))} times as many)", "It may only be more than there's room for: look at how many servers there are, and at the database.", 0.6));
        // (an app that keeps crashing says why itself, whenever that was first seen)
        var crash = doing.Contains("crash") ? List(facts["errors"]).Where((e) => Text(e["source"]) == "app" && Long(e["hour"]) > 0).MaxBy((e) => Long(e["hour"])) : null;
        if (crash is not null)
            all.Add(new("error", $"What the app says as it closes: {Text(crash["name"])} in {Text(crash["route"])}", $"{Verdict.Count(Long(crash["hour"]))} time{(Long(crash["hour"]) == 1 ? "" : "s")} in the last two hours, the latest in {Text(crash["release"])}: “{Cut(Text(crash["message"]), 120)}”.", 0.85, When(crash["first_seen"])));
        foreach (var e in List(facts["errors"]).Where((e) => !ReferenceEquals(e, crash)))
        {
            if (When(e["first_seen"]) is not { } seen || seen < began.From.AddMinutes(-10) || seen > began.To.AddMinutes(15)) continue;
            var route = Text(e["route"]);
            var its = doing.Count > 0 && route.Length > 0 && (JourneyList.At("POST", route) is { } a && doing.Contains(a) || JourneyList.At("GET", route) is { } b && doing.Contains(b));
            all.Add(new("error", $"A fault nobody had seen before: {Text(e["name"])}{(route.Length > 0 ? $" in {route}" : "")}", $"First seen {Before(seen, began)}, {Verdict.Count(Long(e["count"]))} time{(Long(e["count"]) == 1 ? "" : "s")} since: “{Cut(Text(e["message"]), 120)}”.", its ? 0.7 : 0.35, seen));
        }
        foreach (var m in List(facts["moves"]))
            if (When(m["at"]) is { } moved && Text(m["status"]) is not ("done" or "stopped")) all.Add(new("city", "Everyone's being moved to the other city", $"It was asked for at {Clock(moved)}.", 0.95 * Near(moved, began), moved));

        // nothing says so, but it's the only thing they've all got
        if (doing.Count >= 2 && !all.Any((s) => s.Kind == "company" && s.Score > 0.5))
        {
            var fine = JourneyList.All.Select((j) => j.Key).Except(doing).SelectMany((k) => LeansOn.GetValueOrDefault(k, [])).Where((p) => p[^1] != '?').ToHashSet(StringComparer.Ordinal);
            foreach (var part in doing.Select(Through).Aggregate((IEnumerable<string>)[.. on], (a, b) => a.Intersect(b)).Where((p) => !fine.Contains(p)))
                all.Add(new("shared", $"Everything that's failing goes through {Company(part)}", "Nothing's said it isn't answering, and it could still be giving the wrong answers.", 0.45));
        }
        return [.. all.Where((s) => s.Score >= 0.08).OrderByDescending((s) => s.Score).Take(6)];
    }

    /// <summary>What's at the head of the longest queue in the database, once it's been there too long to be somebody's bid going in.</summary>
    private static JsonObject? Holding(JsonObject facts) => List(facts["database"]?["holding"]).FirstOrDefault((h) => Long(h["waiting"]) > 0 && (Left(h) ? Long(h["still"]) >= 5 : Long(h["seconds"]) >= 30));

    private static bool Left(JsonObject held) => held["idle"]?.ToString() == "true";

    private static string Whose(JsonObject held) => $"{(Text(held["who"]) is { Length: > 0 } who ? who : "Somebody")}{(Text(held["app"]) is { Length: > 0 } app ? $" ({ErrorTrack.Scrub(app, 60)})" : "")}";

    private static string Lasted(long seconds) => seconds < 120 ? $"{Verdict.Count(seconds)} second{(seconds == 1 ? "" : "s")}" : $"{Verdict.Count(seconds / 60)} minutes";

    /// <summary>An update: by which of its steps was nearest before it began, and by whether the new version's any worse than the one before.</summary>
    private static Suspect? Update(JsonObject u, JsonObject facts, Onset began, IReadOnlyList<string> doing, IReadOnlyList<string> failing)
    {
        // (what puts anybody on something new: the database's changes, and each share of people)
        var steps = List(u["events"]).Where((e) => Text(e["kind"]) is "share" or "step").Select((e) => (At: When(e["at"]), Words: Text(e["words"]))).Where((e) => e.At is not null).Select((e) => (At: e.At!.Value, e.Words)).ToList();
        if (steps.Count == 0 && When(u["started_at"]) is { } started) steps.Add((started, "it began"));
        if (steps.Count == 0) return null;
        var nearest = steps.OrderByDescending((e) => Near(e.At, began)).ThenByDescending((e) => e.At).First();
        var score = 0.9 * Near(nearest.At, began);
        var why = $"{Cut(nearest.Words, 160).TrimEnd('.')} ({Before(nearest.At, began)})";
        // side by side, while there are two of them
        foreach (var each in List(facts["versions"]).GroupBy((v) => Text(v["service"])))
        {
            var two = each.Where((v) => Long(v["asked"]) >= 20).OrderByDescending((v) => Text(v["version"]), StringComparer.Ordinal).Take(2).ToList();
            if (two.Count < 2 || Text(u["status"]) != "going") continue;
            double now = Share(two[0]), was = Share(two[1]);
            if (now > 3 * was + 0.01)
            {
                score = Math.Max(score, 0.97);
                why += $". The new version of {Service(each.Key)} fails {JourneyRules.Share(now)}, and the one before {JourneyRules.Share(was)}";
            }
            else if (was > 0.02 && now < 2 * was)
            {
                score *= 0.3;
                why += $". But the version before it fails just as much ({JourneyRules.Share(was)})";
            }
        }
        // a fault that came in with it
        if (List(facts["errors"]).FirstOrDefault((e) => Text(e["first_release"]).Length > 0 && Text(e["first_release"]) == Text(u["release"])) is { } fault)
        {
            score = Math.Max(score, 0.6 + 0.35 * Near(nearest.At, began));
            why += $". A fault that wasn't there before came in with it ({Text(fault["name"])})";
        }
        if (score < 0.08) return null;
        // an update of only the website's no reason for a bid to fail, unless that's all there is
        return new("update", Text(u["what"]) == "settings" ? "Settings that Terraform changed went up" : $"An update went up: version {Text(u["release"])}{First3(u["changes"])}", $"{why}.", Math.Min(0.99, score), nearest.At);

        static double Share(JsonObject v) => (double)Long(v["failed"]) / Math.Max(1, Long(v["asked"]));
    }

    /// <summary>What some of the commonest reasons mean, for whoever's reading them at three in the morning.</summary>
    private static string? Known(string reason) => reason switch
    {
        "terms_outdated" => "There's a new version of the Terms, and everyone has to accept it before they can bid again",
        "account_suspended" => "Their accounts say they're suspended",
        "not_authenticated" => "They're told they haven't been authenticated by a top-up",
        "not_signed_in" or "answered 401" or "signInAgain" or "signed_out" => "They're told they aren't logged in",
        "tooMany" or "answered 429" => "It's one of our own limits on how often something can be done",
        "answered 403" => "It's the front door, or the check that a press came from our own pages",
        "answered 404" => "What they're asking for isn't at that address any more",
        _ => null,
    };

    private static string Capital(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];

    private static string Lower(string s) => s.Length == 0 ? s : char.ToLowerInvariant(s[0]) + s[1..];

    private static string Cut(string s, int most) => s.Length <= most ? s : $"{s[..(most - 1)]}…";
}
