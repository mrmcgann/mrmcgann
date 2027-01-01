using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Early;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What changed just before a problem, and which of it could be why (Early/Suspects.cs), on made-up ones where we know the answer: the
/// true cause has to come out on top, and what only happened to be there has to come below it. (tests/warnings does it to the real thing.)
/// </summary>
public sealed class SuspectsTests
{
    private static readonly DateTimeOffset Noticed = DateTimeOffset.Parse("2027-01-06T04:10:00Z", CultureInfo.InvariantCulture);

    private static string At(double minutes) => Noticed.AddMinutes(minutes).UtcDateTime.ToString("o", CultureInfo.InvariantCulture);

    /// <summary>It began four minutes before anybody noticed.</summary>
    private static readonly Onset Began = new(Noticed.AddMinutes(-5), Noticed.AddMinutes(-4));

    private static JsonObject Facts(string failing, params (string Key, string Json)[] more)
    {
        var facts = JsonNode.Parse($$"""{ "incident": { "id": 1, "title": "Bids are failing", "opened_at": "{{At(0)}}" }, "failing": [{{string.Join(",", failing.Split(' ').Select((k) => $$"""{ "key": "{{k}}", "title": "{{k}} is failing", "since": "{{At(-1)}}" }"""))}}] }""")!.AsObject();
        foreach (var (key, json) in more) facts[key] = JsonNode.Parse(json);
        return facts;
    }

    private static IReadOnlyList<Suspect> Rank(JsonObject facts, params JourneySeen[] seen) => Suspects.Rank(facts, Began, seen, Noticed);

    /// <summary>So many minutes, each with so many asked, and so many of them going wrong from one minute on.</summary>
    private static List<(DateTimeOffset, long[])> Minutes(int n, int from, Func<int, long> asked, Func<int, long> bad, bool refused = false) =>
        [.. Enumerable.Range(0, n).Select((i) =>
        {
            long a = asked(i), b = i >= from ? Math.Min(a, bad(i)) : 0;
            return (Noticed.AddMinutes(i - n), refused ? new[] { a, a - b, b, 0, 0, 0 } : new[] { a, a - b, 0, b, 0, 0 });
        })];

    [Fact]
    public void WhenItBeganIsFoundThroughAFewThatFailedBeforeAndAFewThatWorkedAfter()
    {
        var clean = Suspects.Began("failing", Minutes(60, 40, (_) => 10, (_) => 10))!;
        Assert.Equal(Noticed.AddMinutes(-20), clean.To);
        Assert.Equal(Noticed.AddMinutes(-21), clean.From);

        // one in fifty failed all along, and one in five still works
        var minutes = Minutes(60, 40, (_) => 50, (_) => 40);
        for (var i = 0; i < 40; i += 3) minutes[i] = (minutes[i].Item1, [50, 49, 0, 1, 0, 0]);
        Assert.InRange(Suspects.Began("failing", minutes)!.To, Noticed.AddMinutes(-21), Noticed.AddMinutes(-19));

        // nobody tried for a while in between: it's somewhere in the gap, and says so
        var gap = Suspects.Began("failing", Minutes(60, 40, (i) => i is > 25 and < 45 ? 0 : 4, (_) => 4))!;
        Assert.Equal(Noticed.AddMinutes(-35), gap.From);
        Assert.Equal(Noticed.AddMinutes(-15), gap.To);

        Assert.Equal(Noticed.AddMinutes(-20), Suspects.Began("refused", Minutes(60, 40, (_) => 6, (_) => 6, refused: true))!.To);
        Assert.Null(Suspects.Began("failing", Minutes(60, 60, (_) => 6, (_) => 6)));
        Assert.Equal(Noticed.AddMinutes(-60), Suspects.Began("failing", Minutes(60, 0, (_) => 6, (_) => 6))!.To);
    }

    [Fact]
    public void AndWhenNobodyDoesItAnyMoreThoughNothingsKeptOfAMinuteNobodyAskedIn()
    {
        // two a minute most minutes, and then none at all from twenty minutes before it was noticed: there's nothing in the record after that
        var kept = Minutes(60, 60, (i) => i < 40 && i % 3 != 0 ? 2 : 0, (_) => 0).Where((m) => m.Item2[0] > 0).ToList();
        Assert.Equal(26, kept.Count);
        var every = Suspects.EachMinute(kept, Noticed);
        Assert.Equal((59, Noticed.AddMinutes(-59), Noticed.AddMinutes(-1)), (every.Count, every[0].At, every[^1].At));
        var quiet = Suspects.Began("quiet", every)!;
        Assert.Equal((Noticed.AddMinutes(-22), Noticed.AddMinutes(-21)), (quiet.From, quiet.To));
        Assert.Empty(Suspects.EachMinute([], Noticed));
    }

    [Fact]
    public void AndTheFirstOfSeveralIsTheOneThatCounts()
    {
        Onset O(double from, double to) => new(Noticed.AddMinutes(from), Noticed.AddMinutes(to));
        Assert.Equal(Noticed.AddMinutes(-9), Suspects.First([O(-8, -7), O(-10, -9), O(-6, -5)], Noticed).To);
        // something else that's been going on since the morning isn't when this one began
        Assert.Equal(Noticed.AddMinutes(-9), Suspects.First([O(-400, -399), O(-10, -9), O(-9, -8)], Noticed).To);
        Assert.Equal(Noticed, Suspects.First([], Noticed).To);
    }

    private static string Update(double at, string release = "bbbbbbb", string status = "going") =>
        $$"""[{ "release": "{{release}}", "over": "aaaaaaa", "what": "version", "changes": ["A quicker search"], "status": "{{status}}", "started_at": "{{At(at - 9)}}", "events": [{ "at": "{{At(at - 9)}}", "kind": "step", "words": "The database first." }, { "at": "{{At(at)}}", "kind": "share", "words": "25 people in a hundred are on it." }] }]""";

    [Fact]
    public void AVersionThatWentUpAsItBeganComesFirstAndMoreSoWhenItsWorseThanTheOneBefore()
    {
        var facts = Facts("journeys.bid", ("updates", Update(-5)), ("changed", $$"""[{ "at": "{{At(-170)}}", "action": "settings", "target": "key:boosts", "detail": {}, "who": "Pia" }]"""));
        var s = Rank(facts);
        Assert.Equal("update", s[0].Kind);
        Assert.Contains("version bbbbbbb (A quicker search)", s[0].Words, StringComparison.Ordinal);
        Assert.Contains("25 people in a hundred are on it (at 2:05 pm, 1 minute before it began)", s[0].Why, StringComparison.Ordinal);
        Assert.True(s[0].Score > 3 * s.First((x) => x.Kind == "team").Score);

        facts["versions"] = JsonNode.Parse("""[{ "service": "api", "version": "20270106-bbbbbbb", "asked": 400, "failed": 90 }, { "service": "api", "version": "20270101-aaaaaaa", "asked": 1200, "failed": 1 }]""");
        Assert.True(Rank(facts)[0].Score >= 0.97);
        // both of them fail just as much: it isn't that
        facts["versions"] = JsonNode.Parse("""[{ "service": "api", "version": "20270106-bbbbbbb", "asked": 400, "failed": 90 }, { "service": "api", "version": "20270101-aaaaaaa", "asked": 1200, "failed": 270 }]""");
        Assert.True(Rank(facts)[0].Score < 0.4);
        Assert.Contains("the version before it fails just as much", Rank(facts).First((x) => x.Kind == "update").Why, StringComparison.Ordinal);
    }

    [Fact]
    public void OneThatWentUpHoursBeforeOrAfterIsNotTheReason()
    {
        Assert.DoesNotContain(Rank(Facts("journeys.bid", ("updates", Update(8)))), (x) => x.Kind == "update" && x.Score > 0.6);
        Assert.DoesNotContain(Rank(Facts("journeys.bid", ("updates", Update(-300, status: "done")))), (x) => x.Kind == "update" && x.Score > 0.1);
        // unless a fault nobody had seen before came in with it
        var late = Rank(Facts("journeys.bid", ("updates", Update(-60, status: "done")), ("errors", $$"""[{ "id": 9, "name": "NullReferenceException", "message": "No bid", "route": "/api/bid", "count": 44, "first_seen": "{{At(-4)}}", "first_release": "bbbbbbb" }]""")));
        Assert.Contains(late, (x) => x.Kind == "update" && x.Score > 0.6 && x.Why.Contains("came in with it (NullReferenceException)", StringComparison.Ordinal));
    }

    [Fact]
    public void ACompanyThatStoppedIsTheReasonOnlyForWhatGoesThroughIt()
    {
        var gone = $$"""[{ "company": "stripe", "from": "{{At(-5)}}", "to": null, "calls": 12, "why": "timeout" }]""";
        var pay = Rank(Facts("journeys.pay journeys.paid", ("companies", gone)));
        Assert.Equal("company", pay[0].Kind);
        Assert.True(pay[0].Score > 0.9);
        Assert.StartsWith("Stripe isn't answering", pay[0].Words, StringComparison.Ordinal);
        Assert.EndsWith("and what's failing goes through it.", pay[0].Why, StringComparison.Ordinal);
        var search = Rank(Facts("journeys.search", ("companies", gone)));
        Assert.True(search.First((x) => x.Kind == "company").Score < 0.25);
        Assert.Contains("doesn't go through it", search.First((x) => x.Kind == "company").Why, StringComparison.Ordinal);
        // one that was answering again before it began
        Assert.DoesNotContain(Rank(Facts("journeys.pay", ("companies", gone.Replace("null", $"\"{At(-30)}\"", StringComparison.Ordinal).Replace(At(-5), At(-90), StringComparison.Ordinal)))), (x) => x.Kind == "company");
    }

    [Fact]
    public void ASettingSomebodyChangedJustBeforeSaysWhatAndClaudeIsNeverToldWho()
    {
        var facts = Facts("journeys.search", ("changed", $$"""[{ "at": "{{At(-6)}}", "action": "switch", "target": "part:memory", "detail": { "on": false, "why": "Trying it" }, "who": "Pia Oncall" }, { "at": "{{At(-7)}}", "action": "member", "target": "userId:1", "detail": {}, "who": "Pia Oncall" }]"""));
        var s = Assert.Single(Rank(facts));
        Assert.Equal("Pia Oncall turned off: Searching from memory", s.Words);
        Assert.Equal("At 2:04 pm, 2 minutes before it began.", s.Why);
        string Ago(int minutes) => Assert.Single(Rank(Facts("journeys.search", ("changed", $$"""[{ "at": "{{At(-4 - minutes)}}", "action": "switch", "target": "part:memory", "detail": { "on": false }, "who": "Pia Oncall" }]""")))).Why.Split(", ")[1];
        Assert.Equal("1 minute before it began. 110 minutes before it began. 2 hours before it began.", $"{Ago(1)} {Ago(110)} {Ago(125)}");
        var told = Assert.Single(Suspects.Rank(facts, Began, [], Noticed, named: false));
        Assert.Equal("Somebody on our team turned off: Searching from memory", told.Words);
        Assert.DoesNotContain(Suspects.Timeline(facts, Began, named: false), (c) => c.Words.Contains("Pia", StringComparison.Ordinal));
        Assert.Contains(Suspects.Timeline(facts, Began), (c) => c.Words == "Pia Oncall turned off: Searching from memory.");
    }

    [Fact]
    public void ADoorOurTeamShutIsSaidAsWhatItStopped()
    {
        string Said(string door, string open) => Assert.Single(Rank(Facts("journeys.business", ("changed", $$"""[{ "at": "{{At(-6)}}", "action": "door", "target": "door:{{door}}", "detail": { "open": {{open}}, "why": "A company's been broken into" }, "who": "Sami Door" }]""")))).Words;
        Assert.Equal("Sami Door shut other companies' software out", Said("software", "false"));
        Assert.Equal("Sami Door let other companies' software in again", Said("software", "true"));
        Assert.Equal("Sami Door logged everybody out", Said("everyone", "false"));
        Assert.Equal("Sami Door stopped anything new being taken", Said("changes", "false"));
    }

    [Fact]
    public void TheDatabaseIsAboveWhatElseFailsWithIt()
    {
        var facts = Facts("journeys.all journeys.bid journeys.search", ("warnings", $$"""[{ "key": "db.connections", "title": "The database is nearly out of connections", "since": "{{At(-6)}}" }]"""),
            ("errors", $$"""[{ "id": 9, "name": "NpgsqlException", "message": "Too many connections", "route": "/api/lots/search", "count": 900, "first_seen": "{{At(-4)}}" }]"""), ("database", """{ "waiting": 0 }"""));
        var s = Rank(facts);
        Assert.Equal("database", s[0].Kind);
        Assert.Equal("The database: the database is nearly out of connections", s[0].Words);
        // nothing says so, but a crowd of them are waiting for one to let go
        Assert.Equal("Something's holding the database up", Rank(Facts("journeys.bid", ("database", """{ "waiting": 34 }""")))[0].Words);

        // somebody's left something open there, and it's known who and since when
        string Held(int seconds, int still, bool idle, int waiting = 3) => $$"""{ "waiting": {{waiting}}, "holding": [{ "pid": 7, "began": "{{At(-4)}}", "seconds": {{seconds}}, "still": {{still}}, "idle": {{(idle ? "true" : "false")}}, "waiting": {{waiting}}, "who": "postgres", "app": "psql", "last": "lock table public.max_bids" }] }""";
        var left = Rank(Facts("journeys.bid", ("database", Held(61, 59, true))))[0];
        Assert.Equal(("held", "Something left open in the database, with 3 waiting behind it"), (left.Kind, left.Words));
        Assert.Equal($"postgres (psql) began it at {Suspects.Clock(DateTimeOffset.Parse(At(-4), CultureInfo.InvariantCulture))} and it's done nothing for 59 seconds. The last it asked: “lock table public.max_bids”.", left.Why);
        Assert.True(left.Score >= 0.9);
        Assert.Contains("Let the others past", CauseWords.TryFirst(left)[0], StringComparison.Ordinal);
        Assert.Equal("Something slow in the database, with 3 waiting behind it", Rank(Facts("journeys.bid", ("database", Held(95, 95, false))))[0].Words);
        // (a bid that's going in has others waiting for it too, for a moment)
        Assert.Empty(Rank(Facts("journeys.bid", ("database", Held(1, 0, true)))));
        Assert.Empty(Rank(Facts("journeys.bid", ("database", Held(12, 12, false)))));
    }

    private static JourneySeen Seen(string key, Asks lately, long middle = 0, params (string, long)[] reasons)
    {
        var all = new Seen("all", JourneyRules.Stretches.ToDictionary((m) => m, (m) => new Stretch(m >= 30 ? lately : Asks.None, 0, middle)), new Asks(9000, 7000, 2000, 0, 0, 0, 0, 900), 4, null, null);
        return new(JourneyList.Of(key)!, all, [], reasons);
    }

    [Fact]
    public void WhenEveryoneIsToldTheSameThingThatIsWhatsSaidWithWhatItMeans()
    {
        var turned = Seen("bid", new Asks(60, 0, 60, 0, 0, 0, 0, 40), 0, ("terms_outdated", 57), ("too_low", 3));
        var s = Rank(Facts("journeys.bid"), turned);
        Assert.Equal("rule", s[0].Kind);
        Assert.Equal("They're all being told the same thing: “terms_outdated”", s[0].Words);
        Assert.Contains("57 of 60 of those turned away from bidding and buying in the last hour. There's a new version of the Terms", s[0].Why, StringComparison.Ordinal);
        // a different answer for each is nobody's rule
        Assert.DoesNotContain(Rank(Facts("journeys.bid"), Seen("bid", new Asks(60, 0, 60, 0, 0, 0, 0, 40), 0, ("a_one", 20), ("b_two", 20), ("c_three", 20))), (x) => x.Kind == "rule");
    }

    [Fact]
    public void ServersACrowdANewFaultAndWhatTheyAllGoThrough()
    {
        Assert.Contains(Rank(Facts("website.up", ("servers", $$"""[{ "service": "web", "soon": 6, "hour": 6, "six": 6, "last": "{{At(-1)}}", "running": 1 }]"""))), (x) => x.Words == "The website's servers keep stopping" && x.Score >= 0.8);
        Assert.Contains(Rank(Facts("journeys.search"), Seen("visits", new Asks(900, 900, 0, 0, 0, 0, 0, 0), 100)), (x) => x.Kind == "crowd" && x.Words == "Far more people than usual are here (9 times as many)");
        var fault = Rank(Facts("journeys.bid", ("errors", $$"""[{ "id": 9, "name": "TypeError", "message": "x", "route": "/api/bid", "count": 4, "first_seen": "{{At(-3)}}" }, { "id": 8, "name": "Other", "message": "y", "route": "/api/contact", "count": 4, "first_seen": "{{At(-3)}}" }, { "id": 7, "name": "Old", "message": "z", "route": "/api/bid", "count": 4, "first_seen": "{{At(-300)}}" }]""")));
        Assert.Equal(2, fault.Count);
        Assert.Contains("TypeError in /api/bid", fault[0].Words, StringComparison.Ordinal);
        Assert.True(fault[0].Score > fault[1].Score);
        // our own robot can't log in: a new fault in logging in is the likeliest, as it'd be if a member had told us
        string Round(string step) => $$"""[{ "at": "{{At(0)}}", "ok": false, "steps": [{ "key": "home", "ok": true }, { "key": "{{step}}", "ok": false, "why": "it was answered 500" }] }, { "at": "{{At(-5)}}", "ok": false, "steps": [{ "key": "search", "ok": false }] }]""";
        var signin = ("errors", $$"""[{ "id": 9, "name": "PostgresException", "message": "permission denied", "route": "/api/auth/signin", "count": 6, "first_seen": "{{At(-3)}}" }]""");
        Assert.Equal(0.7, Assert.Single(Rank(Facts("rounds.site", ("rounds", Round("login")), signin))).Score);
        Assert.Equal(0.35, Assert.Single(Rank(Facts("rounds.site", ("rounds", Round("search")), signin))).Score);
        // and what it couldn't do is all that's gone by: pictures come from somewhere that logging in has nothing to do with
        string Away(string company) => $$"""[{ "company": "{{company}}", "from": "{{At(-4)}}", "to": null, "calls": 9, "why": "no answer in time" }]""";
        Assert.True(Rank(Facts("rounds.site", ("rounds", Round("photo")), ("companies", Away("photos"))))[0].Score > 0.9);
        Assert.True(Rank(Facts("rounds.site", ("rounds", Round("search")), ("companies", Away("photos"))))[0].Score < 0.3);
        // codes and joining both go through the same companies, and that most people can log in says nothing about them; what's always gone
        // through by something that's fine is ruled out
        Assert.Contains(Rank(Facts("journeys.code journeys.join")), (x) => x.Kind == "shared" && x.Words == "Everything that's failing goes through Twilio's codes");
        Assert.DoesNotContain(Rank(Facts("journeys.code journeys.join")), (x) => x.Words.Contains("Supabase", StringComparison.Ordinal));
        Assert.Contains(Rank(Facts("journeys.login journeys.stay journeys.join")), (x) => x.Kind == "shared" && x.Words == "Everything that's failing goes through Supabase Auth");
        Assert.Empty(Rank(Facts("journeys.bid")));
    }

    [Fact]
    public void AnAppThatKeepsCrashingSaysWhyItself()
    {
        // the one it's saying most now comes first, whenever it was first seen; what the website's pages say has nothing to do with it
        var s = Rank(Facts("journeys.crash", ("errors", $$"""
            [{ "id": 9, "source": "app", "name": "IllegalStateException", "message": "No listing", "route": "/app/lot", "count": 60, "hour": 41, "release": "app 2.1.0", "first_seen": "{{At(-900)}}" },
             { "id": 8, "source": "app", "name": "SIGTRAP", "message": "y", "route": "/app/results", "count": 2, "hour": 1, "release": "app 2.0.0 (2)", "first_seen": "{{At(-2000)}}" },
             { "id": 7, "source": "web", "name": "TypeError", "message": "z", "route": "/", "count": 900, "hour": 900, "first_seen": "{{At(-2000)}}" }]
            """)));
        Assert.Single(s);
        Assert.Equal("What the app says as it closes: IllegalStateException in /app/lot", s[0].Words);
        Assert.Equal("41 times in the last two hours, the latest in app 2.1.0: “No listing”.", s[0].Why);
    }

    [Fact]
    public void WhatSaysForItselfWhatsWrongIsntLookedInto()
    {
        Assert.False(Suspects.Worth(["coming.dates", "setup.links", "outside.companies"]));
        Assert.True(Suspects.Worth(["coming.dates", "journeys.bid"]));
        Assert.True(Suspects.Worth(["clock.running"]));
        // it's over already: what it was when it opened
        var over = JsonNode.Parse("""{ "failing": [], "was": [{ "key": "journeys.bid", "title": "Bids are failing" }] }""")!.AsObject();
        Assert.Equal(["journeys.bid"], Suspects.Failing(over));
        Assert.Equal(["bid"], Suspects.Journeys(["journeys.all", "journeys.bid", "db.slow"]));
    }

    [Fact]
    public void EverythingThatChangedInOrderInWords()
    {
        var facts = Facts("journeys.bid", ("updates", Update(-5)), ("companies", $$"""[{ "company": "resend", "from": "{{At(-60)}}", "to": "{{At(-40)}}", "why": "503" }]"""), ("checks", $$"""[{ "at": "{{At(0)}}", "key": "journeys.bid", "from": "ok", "to": "fail", "title": "Bids are failing" }]"""),
            ("clock", $$"""[{ "at": "{{At(-2)}}", "job": "process", "failed": ["close auctions"] }]"""), ("outages", $$"""[{ "from": "{{At(-3)}}", "minutes": 3 }]"""), ("errors", $$"""[{ "id": 9, "name": "TypeError", "message": "x", "route": "/api/bid", "count": 1200, "first_seen": "{{At(-4)}}" }]"""));
        Assert.Equal(
        [
            "1:10 pm Resend stopped answering (503).", "1:30 pm Resend was answering again.", "1:56 pm An update began: version bbbbbbb (A quicker search).", "1:56 pm Update version bbbbbbb: The database first.", "2:05 pm Update version bbbbbbb: 25 people in a hundred are on it.",
            "2:06 pm A fault nobody had seen before: TypeError in /api/bid (1,200 so far).", "2:06 pm It began.", "2:07 pm Nobody could bid for 3 minutes.", "2:08 pm The clock couldn't do: close auctions.", "2:10 pm Failing: Bids are failing.",
        ], Suspects.Timeline(facts, Began).Select((c) => $"{Suspects.Clock(c.At)} {c.Words}"));
    }

    [Fact]
    public void WhatEachThingGoesThroughIsWrittenOutForClaude()
    {
        var map = Suspects.Map();
        Assert.Equal(JourneyList.All.Count, map.Split('\n').Length);
        Assert.Contains("- pay (Paying us): Stripe (some of the time)", map, StringComparison.Ordinal);
        Assert.Contains("- bid (Bidding and buying): only the API and its database", map, StringComparison.Ordinal);
    }
}
