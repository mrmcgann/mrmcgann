using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>What Site health says of our own rounds, of what's running out, of servers that stop and of parts that are off, and how long what's gone wrong stays said (Early/EarlyChecks.cs, EarlyLook.cs).</summary>
public sealed class EarlyChecksTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2027-01-06T04:10:00Z", CultureInfo.InvariantCulture);

    private static string At(double minutes) => Now.AddMinutes(minutes).UtcDateTime.ToString("o", CultureInfo.InvariantCulture);

    private static JsonArray Rounds(params (double At, string? Bad, string? Why, int Ms)[] all) => new([.. all.Select((r) => (JsonNode)new JsonObject
    {
        ["at"] = At(r.At), ["ok"] = r.Bad is null, ["ms"] = r.Ms,
        ["steps"] = new JsonArray(new JsonObject { ["key"] = "home", ["ok"] = r.Bad != "home", ["ms"] = r.Ms, ["why"] = r.Bad == "home" ? r.Why : null }, new JsonObject { ["key"] = "search", ["ok"] = r.Bad != "search", ["ms"] = 80, ["why"] = r.Bad == "search" ? r.Why : null }),
    })]);

    private static HealthCheck Of(JsonArray? last, bool on = true) => EarlyChecks.OfRounds(last, on, Now);

    [Fact]
    public void WhatOurRobotHasJustDoneIsntWrongForEverybody()
    {
        static string Can(JsonArray? last) => string.Join(", ", EarlyChecks.Can(last, Now).Select((c) => $"{c.Key} {EarlyChecks.Clock(c.Value)}"));
        // (opening the site is everybody's: it says nothing of any one thing members do)
        Assert.Equal("search 2:08 pm", Can(Rounds((-2, null, null, 200), (-7, "search", "no answer", 200))));
        Assert.Equal("", Can(Rounds((-2, "search", "no answer", 200), (-7, null, null, 200))));
        Assert.Equal("", Can(Rounds((-8, null, null, 200))));
        Assert.Equal("", Can([]) + Can(null));
        var all = new JsonArray(new JsonObject { ["at"] = At(-1), ["ok"] = false, ["steps"] = new JsonArray([.. "home search listing login me bid".Split(' ').Select((k) => (JsonNode)new JsonObject { ["key"] = k, ["ok"] = k != "listing" })]) });
        Assert.Equal("search 2:09 pm, login 2:09 pm, mine 2:09 pm", Can(all));
    }

    [Fact]
    public void OurOwnRobotFailingTwiceRunningGetsSomebodyUp()
    {
        var c = Of(Rounds((-1, "search", "it was answered 500", 200), (-3, "search", "it was answered 500", 200)));
        Assert.Equal(("fail", "Our own robot can't search", "It tried twice: it was answered 500 (at 2:07 pm and 2:09 pm)."), (c.Status, c.Title, c.Detail));
        Assert.Equal("Our own robot can't get round the site", Of(Rounds((-1, "search", "x", 200), (-3, "home", "y", 200))).Title);
        // once is tried again a minute later before anybody's told
        c = Of(Rounds((-1, "search", "it was answered 500", 200), (-6, null, null, 200)));
        Assert.Equal(("ok", "At 2:09 pm it couldn't search (it was answered 500): it's trying again."), (c.Status, c.Detail));
        // and twice, but an hour apart, is once each time
        Assert.Equal("ok", Of(Rounds((-1, "search", "x", 200), (-61, "search", "x", 200))).Status);
    }

    [Fact]
    public void ARobotThatWaitsTooLongIsAWordAndOneThatsStoppedIsToo()
    {
        var c = Of(Rounds((-1, null, null, 6200), (-6, null, null, 7000)));
        Assert.Equal(("warn", "Our own robot waits too long to open the site", "6.2 seconds just now, and as long the time before."), (c.Status, c.Title, c.Detail));
        Assert.Equal("ok", Of(Rounds((-1, null, null, 6200), (-6, null, null, 400))).Status);
        c = Of(Rounds((-25, null, null, 200)));
        Assert.Equal(("warn", "Our own rounds have stopped"), (c.Status, c.Title));
        Assert.Equal("ok", Of(Rounds((-25, null, null, 200)), on: false).Status);
        Assert.Equal(("ok", "The first is in the next few minutes."), (Of([]).Status, Of(null).Detail));
        Assert.Equal("They start once the site's live.", Of(null, on: false).Detail);
        Assert.Equal("Everything worked at 2:09 pm, in 0.2 seconds.", Of(Rounds((-1, null, null, 200))).Detail);
    }

    [Fact]
    public void WhatsRunningOutIsSaidAsItWasFoundThisMorning()
    {
        var mark = JsonNode.Parse($$"""{ "at": "{{At(-300)}}", "items": [{ "key": "texts", "status": "warn", "title": "The texts will run out soon", "detail": "About 6 days.", "fix": "Top it up." }, { "key": "claude", "status": "ok", "title": "The Claude models we ask" }, { "status": "fail" }] }""")!.AsObject();
        var all = EarlyChecks.OfComing(mark, true, Now).ToList();
        Assert.Equal([("coming.texts", "warn", "The texts will run out soon"), ("coming.claude", "ok", "The Claude models we ask")], all.Select((c) => (c.Key, c.Status, c.Title)));
        mark["at"] = At(-60 * 51);
        Assert.Contains(EarlyChecks.OfComing(mark, true, Now), (c) => c is { Key: "coming.looked", Status: "warn" } && c.Detail!.StartsWith("The last look was 2 days ago", StringComparison.Ordinal));
        Assert.Equal("coming.looked ok", string.Join(",", EarlyChecks.OfComing(null, true, Now).Select((c) => $"{c.Key} {c.Status}")));
        Assert.Empty(EarlyChecks.OfComing(null, false, Now));
    }

    private static JsonArray Dates(params (string What, int Days)[] all) => new([.. all.Select((d) => (JsonNode)new JsonObject { ["what"] = d.What, ["days"] = d.Days })]);

    [Fact]
    public void DatesAreSaidAMonthAheadAndLoudlyAtTheEnd()
    {
        Assert.Equal(("ok", "Next: Insurance, in 40 days."), (EarlyChecks.OfDates(Dates(("Insurance", 40))).Status, EarlyChecks.OfDates(Dates(("Insurance", 40))).Detail));
        var c = EarlyChecks.OfDates(Dates(("Insurance", 25), ("The domain name", 12)));
        Assert.Equal(("warn", "The domain name: due in 12 days", "Then Insurance, in 25 days."), (c.Status, c.Title, c.Detail));
        Assert.Equal("fail", EarlyChecks.OfDates(Dates(("The domain name", 3))).Status);
        Assert.Equal(("fail", "The domain name: due yesterday"), (EarlyChecks.OfDates(Dates(("The domain name", -1))).Status, EarlyChecks.OfDates(Dates(("The domain name", -1))).Title));
        // nobody's paged for a fortnight about the same date
        Assert.Equal("warn", EarlyChecks.OfDates(Dates(("The domain name", -5))).Status);
        Assert.Equal("ok", EarlyChecks.OfDates(null).Status);
    }

    private static HealthCheck Servers(params (string Service, int Soon, int Hour, int Six, int Running)[] all) => EarlyChecks.OfServers(new([.. all.Select((g) => (JsonNode)new JsonObject { ["service"] = g.Service, ["soon"] = g.Soon, ["hour"] = g.Hour, ["six"] = g.Six, ["running"] = g.Running })]));

    [Fact]
    public void OneServerStoppingIsNobodysTroubleAndLotsOfThemIs()
    {
        Assert.Equal(("ok", "1 stopped by itself in the last 6 hours, and another took over."), (Servers(("api", 1, 1, 1, 4)).Status, Servers(("api", 1, 1, 1, 4)).Detail));
        var c = Servers(("api", 1, 3, 4, 4), ("web", 0, 1, 1, 2));
        Assert.Equal(("warn", "Servers are stopping by themselves: 4 in the last hour", "3 of the API's, 1 of the website's."), (c.Status, c.Title, c.Detail));
        c = Servers(("web", 6, 9, 9, 2));
        Assert.Equal(("fail", "Servers keep stopping by themselves: 6 in the last 20 minutes"), (c.Status, c.Title));
        // six of a hundred is a warning, not a page
        Assert.Equal("warn", Servers(("api", 6, 9, 9, 100)).Status);
    }

    [Fact]
    public void WhatsTurnedOffIsSaidUntilItsOnAgain()
    {
        Assert.Equal("ok", EarlyChecks.OfSwitches([]).Status);
        var c = EarlyChecks.OfSwitches(JsonNode.Parse($$"""[{ "key": "live", "said": { "by": "Pia Oncall", "at": "{{At(-30)}}", "why": "Prices are late." } }, { "key": "describe", "said": null }]""")!.AsArray());
        Assert.Equal(("warn", "Turned off for now: Live prices, write it for me", "Live prices, by Pia Oncall at 1:40 pm: Prices are late."), (c.Status, c.Title, c.Detail));
    }

    // ---- until it's really over

    private static HealthCheck Bid(string status, string title = "Bids are failing") => new("journeys.bid", EarlyLook.AreaMembers, status, status == "ok" ? "Bidding and buying" : title, null, status == "ok" ? null : "Look.");

    [Fact]
    public void WhatsGoneWrongStaysSaidUntilItsBeenRightForAWhile()
    {
        var (all, held) = EarlyChecks.Hold([Bid("fail")], null, Now);
        Assert.Equal("fail", all[0].Status);
        // three minutes of nobody trying isn't fixed; but whoever's fixed it can see that it's looking right
        (all, held) = EarlyChecks.Hold([Bid("ok")], held, Now.AddMinutes(3));
        Assert.Equal(("fail", "Bids are failing"), (all[0].Status, all[0].Title));
        Assert.Matches(@"^Nothing's looked wrong since \d+:\d\d [ap]m\. It's over at \d+:\d\d [ap]m if that lasts\.$", all[0].Fix);
        // nor is it only worth a look
        (all, held) = EarlyChecks.Hold([Bid("warn", "Bidding is slow")], held, Now.AddMinutes(5));
        Assert.Equal(("fail", "Look."), (all[0].Status, all[0].Fix));
        (all, held) = EarlyChecks.Hold([Bid("warn", "Bidding is slow")], held, Now.AddMinutes(7));
        Assert.Equal(("warn", "Bidding is slow"), (all[0].Status, all[0].Title));
        (all, held) = EarlyChecks.Hold([Bid("ok")], held, Now.AddMinutes(21));
        Assert.Equal("warn", all[0].Status);
        (all, held) = EarlyChecks.Hold([Bid("ok")], held, Now.AddMinutes(23));
        Assert.Equal("ok", all[0].Status);
        Assert.Empty(held);
        // what gets worse is said at once
        (_, held) = EarlyChecks.Hold([Bid("warn")], null, Now);
        Assert.Equal("fail", EarlyChecks.Hold([Bid("fail")], held, Now.AddMinutes(1)).Checks[0].Status);
        // and the rest of Site health's are their own business
        Assert.Equal("ok", EarlyChecks.Hold([new("coming.texts", "Coming up", "ok", "x", null)], new JsonObject { ["coming.texts"] = new JsonObject { ["status"] = "fail", ["at"] = At(0) } }, Now).Checks[0].Status);
    }

    [Fact]
    public void AndSoDoesOneThatsOnlyThereWhileMostOfItIsFailing()
    {
        var (_, held) = EarlyChecks.Hold([new("journeys.all", EarlyLook.AreaMembers, "fail", "Most of the site isn't working for members", "All at once.")], null, Now);
        var (all, _) = EarlyChecks.Hold([Bid("ok")], held, Now.AddMinutes(2));
        Assert.Equal(["journeys.all", "journeys.bid"], all.Select((c) => c.Key));
        (all, _) = EarlyChecks.Hold([Bid("ok")], held, Now.AddMinutes(7));
        Assert.Equal(["journeys.bid"], all.Select((c) => c.Key));
    }

    // ---- what the database knows, read for the rules

    [Fact]
    public void MostOfTheSiteFailingAtOnceIsSaidOnceAndFirst()
    {
        string Part(int asked, int failed, int people) => $$"""{ "parts": { "all": { "in": { "10": [{{asked}}, {{asked - failed}}, 0, {{failed}}, 0, 0, 900, {{people}}], "30": [{{asked}}, {{asked - failed}}, 0, {{failed}}, 0, 0, 900, {{people}}], "60": [{{asked}}, {{asked - failed}}, 0, {{failed}}, 0, 0, 900, {{people}}] }, "failed": "{{At(0)}}", "worked": "{{At(-9)}}" } }, "reasons": [["answered 500", 3]] }""";
        var look = JsonNode.Parse($$"""{ "journeys": { "bid": {{Part(20, 18, 9)}}, "search": {{Part(90, 80, 30)}}, "listing": {{Part(90, 80, 30)}}, "mine": {{Part(40, 0, 0)}}, "unheard": {} } }""")!.AsObject();
        var seen = EarlyLook.Read(look);
        Assert.Equal(["search", "listing", "bid", "mine"], seen.Select((j) => j.Journey.Key));
        Assert.Equal(20, seen[2].All.Last(10).Now.Asked);
        Assert.Equal(("answered 500", 3L), seen[2].Reasons.Single());
        var all = EarlyLook.Members(seen, Now);
        Assert.Equal(("journeys.all", "fail", "Most of the site isn't working for members", "All at once: searching, opening listings and bidding and buying."), (all[0].Key, all[0].Status, all[0].Title, all[0].Detail));
        Assert.Equal(("ok", "Members' own pages", "40 in the last hour."), (all[^1].Status, all[^1].Title, all[^1].Detail));
        Assert.Equal(4, all.Count(c => c.Key != "journeys.all"));
        Assert.Empty(EarlyLook.Read(null));
    }
}
