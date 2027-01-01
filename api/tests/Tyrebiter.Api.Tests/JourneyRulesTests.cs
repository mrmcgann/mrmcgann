using Tyrebiter.Api.Early;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The rules that say something members do isn't working (Early/JourneyRules.cs), tried on made-up weeks (JourneySimulation): they say
/// nothing about ordinary ones, whatever the size of the site, a public holiday or the day it's in the news; and they find what's really
/// broken soon enough to be worth having.
/// </summary>
public class JourneyRulesTests
{
    private const int Day = JourneySimulation.Day, Week = JourneySimulation.Week;

    /// <summary>What's said in the days after the first four weeks, a new one each time it's an hour since it was last said.</summary>
    private static List<string> Said(JourneySimulation sim, int every = 1)
    {
        var last = new Dictionary<string, int>(StringComparer.Ordinal);
        var said = new List<string>();
        for (var t = 28 * Day + 61; t < sim.Minutes; t += every)
            foreach (var (key, f) in sim.Look(t))
            {
                var k = $"{key} {f.Kind} {f.Level}";
                if (!last.TryGetValue(k, out var before) || t - before > 60) said.Add($"{f.Level}: {f.Title} (day {t / Day}, {t % Day / 60:00}:{t % 60:00})");
                last[k] = t;
            }
        return said;
    }

    [Theory]
    [InlineData(0.05)]
    [InlineData(0.3)]
    [InlineData(1)]
    [InlineData(5)]
    [InlineData(30)]
    public void AnOrdinaryFortnightSaysNothing(double size)
    {
        var said = Said(new JourneySimulation(size, 42, 7), every: 3);
        Assert.DoesNotContain(said, (s) => s.StartsWith("fail", StringComparison.Ordinal));
        Assert.True(said.Count <= 1, string.Join("\n", said));
    }

    [Theory]
    [InlineData(0.3)]
    [InlineData(1)]
    [InlineData(5)]
    public void NorDoAPublicHolidayTheNewsOrPeopleDriftingAway(double size)
    {
        double Holiday(int t) => t / Day == 32 ? 0.3 : t / Day == 36 && t % Day > 18 * 60 ? 5 : t / Day == 37 ? 2 : 1;
        double Away(int t) => t / Day < 30 ? 1 : Math.Max(0.4, 1 - (t - 30.0 * Day) / Week * 0.6);
        foreach (var said in new[] { Said(new JourneySimulation(size, 42, 11, Holiday), every: 3), Said(new JourneySimulation(size, 42, 13, Away), every: 3) })
        {
            Assert.DoesNotContain(said, (s) => s.StartsWith("fail", StringComparison.Ordinal));
            Assert.True(said.Count <= 1, string.Join("\n", said));
        }
    }

    /// <summary>How many minutes until somebody's paged and until anything's said, the middle of three goes.</summary>
    private static (int Fail, int Any) Found(double size, int start, JourneySimulation.Fault fault, Func<string, bool> which, int within)
    {
        var fail = new List<int>();
        var any = new List<int>();
        for (var seed = 0; seed < 3; seed++)
        {
            var sim = new JourneySimulation(size, 33, 100 + seed, null, fault with { From = start, To = start + 2 * Day });
            int f = int.MaxValue, a = int.MaxValue;
            for (var t = start; t < Math.Min(sim.Minutes, start + within) && f == int.MaxValue; t += t - start < 60 ? 1 : 5)
                foreach (var (_, found) in sim.Look(t, which))
                {
                    a = Math.Min(a, t - start);
                    if (found.Level == "fail") f = Math.Min(f, t - start);
                }
            fail.Add(f);
            any.Add(a);
        }
        fail.Sort();
        any.Sort();
        return (fail[1], any[1]);
    }

    private const int ThursdayNight = (28 + 3) * Day + (20 * 60), TuesdayMorning = (28 + 1) * Day + (10 * 60);

    [Fact]
    public void BidsThatFailAreFoundInHalfAnHourWithATenthAsManyPeopleAsWedLike()
    {
        var all = new JourneySimulation.Fault("every bid fails", 0, 0, (k, _) => k == "bid", Failed: 1);
        Assert.InRange(Found(0.3, ThursdayNight, all, (k) => k == "bid", 180).Fail, 0, 45);
        Assert.InRange(Found(0.3, TuesdayMorning, all, (k) => k == "bid", 240).Fail, 0, 75);
        Assert.InRange(Found(1, ThursdayNight, all, (k) => k == "bid", 120).Fail, 0, 20);
        Assert.InRange(Found(1, ThursdayNight, all with { Failed = 0.33 }, (k) => k == "bid", 180).Fail, 0, 60);
    }

    [Fact]
    public void SoIsARuleThatTurnsEveryoneAwayThoughNothingsFailing()
    {
        var no = new JourneySimulation.Fault("every bid's turned away", 0, 0, (k, _) => k == "bid", Refused: 1);
        Assert.InRange(Found(1, ThursdayNight, no, (k) => k == "bid", 360).Any, 0, 60);
        Assert.InRange(Found(5, ThursdayNight, no, (k) => k == "bid", 240).Fail, 0, 30);
        // (and on a busy site it's as soon as five minutes of it leave no doubt)
        Assert.InRange(Found(30, ThursdayNight, no, (k) => k == "bid", 60).Fail, 0, 7);
        var login = new JourneySimulation.Fault("nobody can log in", 0, 0, (k, _) => k == "login", Refused: 1);
        Assert.InRange(Found(1, ThursdayNight, login, (k) => k == "login", 600).Any, 0, 120);
    }

    [Fact]
    public void AndSearchesThatCrawlAndAButtonThatsGoneDead()
    {
        var slow = new JourneySimulation.Fault("search crawls", 0, 0, (k, _) => k == "search", Slow: 0.9, Crawl: 0.7);
        Assert.InRange(Found(0.3, ThursdayNight, slow, (k) => k == "search", 60).Fail, 0, 12);
        // (nothing at all tells us a button does nothing: only that nobody's bidding, though people are here)
        var dead = new JourneySimulation.Fault("the bid button's dead", 0, 0, (k, _) => k == "bid", Asked: 0);
        Assert.InRange(Found(5, ThursdayNight, dead, (k) => k == "bid", 480).Fail, 0, 150);
        // codes that are sent and never come, on the first day we've any
        var codes = new JourneySimulation.Fault("texts don't arrive", 0, 0, (k, p) => k == "code" && p == "text", Finished: 0);
        Assert.InRange(Found(1, ThursdayNight, codes, (k) => k == "code", 600).Any, 0, 240);
    }

    // ---- one at a time, by hand

    private static readonly DateTimeOffset Now = new(2027, 6, 3, 10, 0, 0, TimeSpan.Zero);

    private static JourneySeen One(string key, Dictionary<int, Asks> now, Asks? week = null, int weeks = 0, long least = 0, DateTimeOffset? failed = null, DateTimeOffset? worked = null, params (string, long)[] reasons)
    {
        var all = new Seen("all", JourneyRules.Stretches.ToDictionary((m) => m, (m) => new Stretch(now.GetValueOrDefault(m) ?? now.Where((x) => x.Key <= m).OrderByDescending((x) => x.Key).Select((x) => x.Value).FirstOrDefault() ?? Asks.None, least * m / 60, least * m / 40)),
            week ?? Asks.None, weeks, failed ?? Now.AddMinutes(-1), worked);
        return new(JourneyList.Of(key)!, all, [all with { Part = "web" }], [.. reasons]);
    }

    [Fact]
    public void ItSaysWhatsWrongInWordsAnybodyWouldUse()
    {
        var f = JourneyRules.Look(One("bid", new() { [10] = new(5, 1, 0, 4, 0, 0, 0, 3), [60] = new(30, 25, 1, 4, 0, 0, 0, 3) }), null, Now)!;
        Assert.Equal(("failing", "fail"), (f.Kind, f.Level));
        Assert.Equal("Bids and purchases are failing: 4 of 5 in the last 10 minutes", f.Title);
        // (why others were turned away is nothing to do with what's failing)
        Assert.Null(JourneyRules.Look(One("bid", new() { [10] = new(9, 1, 4, 4, 0, 0, 0, 3), [60] = new(30, 21, 5, 4, 0, 0, 0, 3) }, reasons: ("too_low", 5)), null, Now)!.Detail);
        // one person trying over and over is one person's trouble
        Assert.Null(JourneyRules.Look(One("bid", new() { [10] = new(6, 0, 0, 6, 0, 0, 0, 1) }), null, Now));
        // nobody's failing, and nobody gets through: with the reason they're all given
        f = JourneyRules.Look(One("bid", new() { [60] = new(24, 0, 24, 0, 0, 0, 0, 14) }, new(600, 480, 120, 0, 0, 0, 0, 60), reasons: ("terms_outdated", 24)), null, Now)!;
        Assert.Equal(("refused", "fail"), (f.Kind, f.Level));
        Assert.Equal("Nobody can bid or buy: all 24 tries in the last hour were turned away", f.Title);
        Assert.Contains("“terms_outdated”", f.Detail, StringComparison.Ordinal);
        // somebody guessing passwords, while as many as usual log in, isn't "nobody can log in"
        f = JourneyRules.Look(One("login", new() { [10] = new(40, 8, 32, 0, 0, 0, 0, 32), [60] = new(400, 40, 360, 0, 0, 0, 0, 300) }, new(4000, 3200, 800, 0, 0, 0, 0, 500), weeks: 4, least: 30), null, Now)!;
        Assert.Equal(("turned away", "warn"), (f.Kind, f.Level));
        Assert.Contains("ten wrong ones lock an account", f.Detail, StringComparison.Ordinal);
        // over: it's worked for ten minutes since it last didn't
        Assert.Null(JourneyRules.Look(One("bid", new() { [10] = new(6, 6, 0, 0, 0, 0, 0, 0), [30] = new(16, 11, 0, 5, 0, 0, 0, 4) }, failed: Now.AddMinutes(-12), worked: Now.AddMinutes(-1)), null, Now));
    }

    [Fact]
    public void AnAppThatKeepsCrashingIsSaidOnceItsSeveralPeoplesTrouble()
    {
        JourneySeen Crashes(long ios, long android, long people, int minutes)
        {
            Seen Of(string part, long n) => new(part, JourneyRules.Stretches.ToDictionary((m) => m, (m) => new Stretch(m >= minutes ? new(n, 0, 0, n, 0, 0, 0, people) : Asks.None)), new(4, 0, 0, 4, 0, 0, 0, 4), 4);
            return new(JourneyList.Of("crash")!, Of("all", ios + android), [Of("android", android), Of("ios", ios)], []);
        }
        // one person's device, over and over
        Assert.Null(JourneyRules.Look(Crashes(0, 40, 1, 10), null, Now));
        // a version that's just gone out
        var f = JourneyRules.Look(Crashes(14, 0, 9, 10), null, Now)!;
        Assert.Equal(("busy", "fail"), (f.Kind, f.Level));
        Assert.Equal("An app keeps crashing: 14 times in the last 10 minutes", f.Title);
        Assert.Equal("All of them in the iPhone app. It closes by itself while people are using it, or stops answering them.", f.Detail);
        // with few people about it takes an hour to be as sure; a handful is a word in the day
        f = JourneyRules.Look(Crashes(1, 12, 7, 60), null, Now)!;
        Assert.Equal("fail", f.Level);
        Assert.Equal("Nearly all of them in the Android app. It closes by itself while people are using it, or stops answering them.", f.Detail);
        Assert.Equal("warn", JourneyRules.Look(Crashes(6, 5, 7, 60), null, Now)!.Level);
        Assert.Null(JourneyRules.Look(Crashes(4, 3, 7, 60), null, Now));
        // (people writing to us are nobody's crash: however few of them it was refused)
        Assert.Equal("warn", JourneyRules.Look(One("contact", new() { [60] = new(14, 13, 1, 0, 0, 0, 0, 1) }), null, Now)!.Level);
    }

    [Theory]
    [InlineData(0, "none")]
    [InlineData(0.001, "hardly any")]
    [InlineData(0.02, "1 in 50")]
    [InlineData(0.2, "2 in 10")]
    [InlineData(0.5, "half")]
    [InlineData(0.98, "nearly all")]
    [InlineData(1, "all")]
    public void HowOftenIsSaidPlainly(double share, string words) => Assert.Equal(words, JourneyRules.Share(share));

    [Theory]
    [InlineData(10, "the last 10 minutes")]
    [InlineData(60, "the last hour")]
    [InlineData(360, "the last 6 hours")]
    [InlineData(1440, "the last day")]
    [InlineData(4320, "the last 3 days")]
    public void AndHowLong(int minutes, string words) => Assert.Equal(words, JourneyRules.Words(minutes));

    [Fact]
    public void TheChancesAreWorkedOutRight()
    {
        Assert.InRange(JourneyRules.AtMost(0, 20), 2.0e-9, 2.1e-9);
        Assert.InRange(JourneyRules.AtMost(10, 10), 0.58, 0.59);
    }
}
