using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>
/// What the database knows about how things are going (journey_look() and its neighbours, migration 180), read for the rules, and what the
/// rules make of it as Site health's checks.
/// </summary>
public static class EarlyLook
{
    public const string AreaMembers = "What members do";

    private static readonly DateTimeOffset Never = DateTimeOffset.MinValue;

    /// <summary>Every journey there's anything to say of, with how many people are here first.</summary>
    public static IReadOnlyList<JourneySeen> Read(JsonObject? look) =>
        [.. JourneyList.All.Select((j) => ReadOne(j, look?["journeys"]?[j.Key] as JsonObject)).OfType<JourneySeen>()];

    private static JourneySeen? ReadOne(Journey j, JsonObject? doc)
    {
        if (doc?["parts"] is not JsonObject parts || parts["all"] is not JsonObject all) return null;
        return new JourneySeen(j, Part("all", all), [.. parts.Where((p) => p.Key != "all" && p.Value is JsonObject).Select((p) => Part(p.Key, (JsonObject)p.Value!))],
            [.. (doc["reasons"] as JsonArray ?? []).OfType<JsonArray>().Where((r) => r.Count == 2).Select((r) => (r[0]!.GetValue<string>(), Long(r[1])))]);
    }

    private static Seen Part(string name, JsonObject p)
    {
        var least = p["least"] as JsonArray;
        var middle = p["middle"] as JsonArray;
        var after = p["after"] as JsonArray;
        var idle = p["idle"] as JsonArray;
        var stretches = JourneyRules.Stretches.ToDictionary((m) => m, (m) =>
        {
            var i = Array.IndexOf(JourneyRules.Compared, m);
            return new Stretch(Sum(p["in"]?[m.ToString(System.Globalization.CultureInfo.InvariantCulture)] as JsonArray), i >= 0 && least?.Count > i ? Long(least[i]) : 0, i >= 0 && middle?.Count > i ? Long(middle[i]) : 0);
        });
        return new Seen(name, stretches, Sum(p["week"] as JsonArray), (int)Long(p["weeks"]), When(p["failed"]), When(p["worked"]), Long(after?[0]), Long(after?[1]),
            idle is { Count: 4 } ? [new(JourneyRules.Five, Long(idle[0]), Long(idle[1])), new(JourneyRules.Finishing, Long(idle[2]), Long(idle[3]))] : null);
    }

    private static Asks Sum(JsonArray? t) => t is { Count: 8 } ? new Asks(Long(t[0]), Long(t[1]), Long(t[2]), Long(t[3]), Long(t[4]), Long(t[5]), Long(t[6]), Long(t[7])) : Asks.None;

    private static long Long(JsonNode? n) => n is null ? 0 : long.TryParse(n.ToString(), System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : 0;

    private static DateTimeOffset? When(JsonNode? n) => n is not null && DateTimeOffset.TryParse(n.ToString(), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var at) && at > Never ? at : null;

    /// <summary>One check for each thing people do here. When most of them are failing at once it's said once, first, and the rest are only what it's made of.</summary>
    /// <param name="can">What our own robot has just done without any trouble (<see cref="EarlyChecks.Can"/>).</param>
    /// <param name="shut">The doors our team has shut, or had within the hour (doors_lately(), migration 184).</param>
    public static IReadOnlyList<HealthCheck> Members(IReadOnlyList<JourneySeen> journeys, DateTimeOffset now, IReadOnlyDictionary<string, DateTimeOffset>? can = null, IReadOnlyCollection<string>? shut = null)
    {
        var visits = journeys.FirstOrDefault((j) => j.Journey.Key == "visits")?.All;
        var stopped = (shut ?? []).SelectMany((d) => Stops.GetValueOrDefault(d, [])).ToHashSet(StringComparer.Ordinal);
        var said = journeys.Select((j) => (Seen: j, Found: JourneyRules.Look(j, visits, now, can) is { } f && !(stopped.Contains(j.Journey.Key) && f.Kind is not ("failing" or "crawling" or "slow")) ? f : null)).ToList();
        var checks = new List<HealthCheck>();
        foreach (var (j, found) in said)
        {
            var key = $"journeys.{j.Journey.Key}";
            if (found is null)
            {
                checks.Add(new(key, AreaMembers, "ok", j.Journey.Name, stopped.Contains(j.Journey.Key) ? "Our team has shut a door that stops this, or had in the last hour (Admin → Alarms)." : Fine(j)));
                continue;
            }
            checks.Add(new(key, AreaMembers, found.Level, found.Title, found.Detail, FixFor(j.Journey, found), Value: Math.Round(found.Value, 4)));
        }
        var failing = said.Where((x) => x.Found is { Level: "fail" } f && f.Kind is not "busy").Select((x) => x.Seen.Journey).ToList();
        if (failing.Count >= 3)
            checks.Insert(0, new("journeys.all", AreaMembers, "fail", "Most of the site isn't working for members", $"All at once: {List([.. failing.Select((j) => Lower(j.Name))])}.",
                "Something they all lean on: look at the database, the last update and the companies first (Early warning says what changed just before).", Value: failing.Count));
        return checks;
    }

    /// <summary>
    /// What people can't do because our team's stopped it, by the door that's shut: that nobody does it, or has yet to do it again, isn't
    /// something that's wrong. (What fails for those who still can is.)
    /// </summary>
    private static readonly Dictionary<string, string[]> Stops = new(StringComparer.Ordinal)
    {
        ["changes"] = ["bid", "pay", "paid", "sell", "ask", "business"], ["software"] = ["business"], ["team"] = ["team"], ["everyone"] = ["stay"], ["cashouts"] = ["pay"],
    };

    private static string Fine(JourneySeen j)
    {
        var hour = j.All.Last(60).Now;
        if (j.Journey.Follows) return hour.Asked == 0 ? "None in the last hour." : $"{Updates.Verdict.Count(hour.Asked)} started in the last hour, {Updates.Verdict.Count(hour.Worked)} finished.";
        return hour.Asked == 0 ? "None in the last hour." : $"{Updates.Verdict.Count(hour.Asked)} in the last hour{(hour.Failed > 0 ? $", {Updates.Verdict.Count(hour.Failed)} failed" : "")}.";
    }

    private static string FixFor(Journey j, Finding f) => f.Kind switch
    {
        "failing" => "Early warning says what changed just before it began. If a version's just gone up, put the one before back (Updates).",
        "refused" or "turned away" => "Nothing's failing: they're being told no. Look at the reason they're given, and at anything changed in settings just before.",
        "crawling" or "slow" => "Look at how the database is going (below), and whether far more people than usual are here.",
        "quiet" => j.Key == "visits" ? "Nothing's telling us anything: try the site yourself, from a phone that isn't on our network." : "Nothing's telling us it's failing, so try it yourself, as a member would, on the website and in both apps: a button that does nothing looks just like this.",
        "fewer" => j.Key == "code" ? "Each of the companies that send them (Twilio for texts and WhatsApp, Resend for emails) says which it couldn't get through to, and why: it's often everyone with one phone company, or one kind of email address. If far more are being sent than usual, somebody may be having them sent to other people." : "Look at Stripe's own page of failed payments: it says which bank or card they were with, and why.",
        "unfinished" => j.Key == "code" ? "Send one to yourself. If it doesn't come, ask the company that sends them (Twilio for texts and WhatsApp, Resend for emails). If it does, somebody may be having them sent to other people." : "Try a small payment yourself. Then look at Stripe's own page of failed payments.",
        _ => j.Key switch
        {
            "contact" => "Read the latest few (Messages): they'll say what's wrong.",
            "blocked" => "Early warning says what it was and where it came from. If it's ours (a page that asks for something new), put the version before back (Updates). If it isn't, somebody has got something onto a page: no browser ran it, but find out where it was typed, and look at Admin → Alarms.",
            "crash" => "Site health's errors from the apps say what it was doing. If a new version of the app's going out, stop it there: Pause Phased Release in App Store Connect, or halt the rollout in the Play Console.",
            _ => "Put the version before back (Updates), then see why its files weren't kept.",
        },
    };

    private static string Lower(string s) => char.ToLowerInvariant(s[0]) + s[1..];

    private static string List(IReadOnlyList<string> all) => all.Count switch { 0 => "", 1 => all[0], _ => $"{string.Join(", ", all.Take(all.Count - 1))} and {all[^1]}" };
}
