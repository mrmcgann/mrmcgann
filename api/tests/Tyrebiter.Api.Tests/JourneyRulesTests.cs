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
    private static List<string> Said(JourneySimulation sim, int every = 1, Func<string, bool>? only = null, params string[] can)
    {
        var last = new Dictionary<string, int>(StringComparer.Ordinal);
        var said = new List<string>();
        for (var t = 28 * Day + 61; t < sim.Minutes; t += every)
            foreach (var (key, f) in sim.Look(t, only, can))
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

    /// <summary>Hardly any members are about at three in the morning to show that logging in works, and it's when most of this goes on.</summary>
    [Theory]
    [InlineData(0.3)]
    [InlineData(1)]
    [InlineData(5)]
    [InlineData(30)]
    public void AndNobodysGotUpForSomebodyGuessingPasswordsOrTryingEveryDoorThereIs(double size)
    {
        // a few a minute for three days and nights, or a couple of hundred: from a few dozen places, or never the same one twice
        foreach (var (a, places) in new[] { (0.4, 40), (1.5, 1_000_000), (6, 1_000_000), (20, 300), (150, 40), (200, 1_000_000) })
        {
            var guessing = new JourneySimulation.Fault("guessing", 28 * Day, 31 * Day, (k, p) => k == "login" && p == "web", Junk: (_) => a, Places: places);
            Assert.DoesNotContain(Said(new JourneySimulation(size, 31, 17, null, guessing), 5, (k) => k == "login", "login"), (s) => s.StartsWith("fail", StringComparison.Ordinal));
        }
        // listings that went years ago, a few a minute all night; and old addresses on the website, a hundred in ten minutes, every few hours
        var old = new JourneySimulation.Fault("old listings", 28 * Day, 31 * Day, (k, p) => k == "listing" && p == "web", Junk: (t) => t % Day < 6 * 60 ? 4 : 0, Places: 1_000_000);
        Assert.DoesNotContain(Said(new JourneySimulation(size, 31, 18, null, old), 5, (k) => k == "listing", "listing"), (s) => s.StartsWith("fail", StringComparison.Ordinal));
        var doors = new JourneySimulation.Fault("every door", 28 * Day, 31 * Day, (k, p) => k == "pages" && p == "rest", Junk: (t) => t % 220 < 10 ? 10 : 0);
        Assert.DoesNotContain(Said(new JourneySimulation(size, 31, 19, null, doors), 2, (k) => k == "pages"), (s) => s.StartsWith("fail", StringComparison.Ordinal));
    }

    /// <summary>How many minutes until somebody's paged and until anything's said, the middle of three goes.</summary>
    private static (int Fail, int Any) Found(double size, int start, JourneySimulation.Fault fault, Func<string, bool> which, int within, params string[] can)
    {
        var fail = new List<int>();
        var any = new List<int>();
        for (var seed = 0; seed < 3; seed++)
        {
            var sim = new JourneySimulation(size, 33, 100 + seed, null, fault with { From = start, To = start + 2 * Day });
            int f = int.MaxValue, a = int.MaxValue;
            for (var t = start; t < Math.Min(sim.Minutes, start + within) && f == int.MaxValue; t += t - start < 60 ? 1 : 5)
                foreach (var (_, found) in sim.Look(t, which, can))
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
        // the page it's done on sends the wrong thing, and our own robot, which doesn't use the page, still can: it takes a few more of them to be sure
        Assert.InRange(Found(1, ThursdayNight, login, (k) => k == "login", 600, "login").Fail, 0, 120);
        Assert.InRange(Found(5, ThursdayNight, login, (k) => k == "login", 600, "login").Fail, 0, 30);
        Assert.InRange(Found(30, ThursdayNight, login, (k) => k == "login", 600, "login").Fail, 0, 7);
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
        Assert.InRange(Found(1, ThursdayNight, codes, (k) => k == "code", 600).Any, 0, 100);
        // (and once there are a good many, it's as long as anybody would wait for one, and a few minutes more)
        Assert.InRange(Found(5, ThursdayNight, codes, (k) => k == "code", 120).Fail, 5, 25);
        Assert.InRange(Found(30, ThursdayNight, codes, (k) => k == "code", 120).Fail, 5, 15);
    }

    [Fact]
    public void AndAPhoneCompanyOurCodesDontGetThroughToIsAWordInTheDay()
    {
        var half = new JourneySimulation.Fault("half of them don't arrive", 0, 0, (k, p) => k == "code" && p == "email", Finished: 0.5);
        var (fail, any) = Found(5, ThursdayNight, half, (k) => k == "code", 720);
        Assert.InRange(any, 20, 300);
        Assert.Equal(int.MaxValue, fail);
    }

    /// <summary>Once something's mended, how many minutes until nobody's told it's failing any more: the middle of five goes, and the slowest.</summary>
    private static (int Usually, int Slowest) Over(double size, int start, int lasts, JourneySimulation.Fault fault, string which)
    {
        var all = Enumerable.Range(0, 5).Select((seed) =>
        {
            var sim = new JourneySimulation(size, 33, 200 + seed, null, fault with { From = start, To = start + lasts });
            return Enumerable.Range(0, 120).LastOrDefault((m) => sim.Look(start + lasts + m, (k) => k == which).Any((x) => x.Found.Level == "fail"), -1) + 1;
        }).Order().ToList();
        return (all[2], all[4]);
    }

    [Fact]
    public void AndWhoeversMendedItHearsSoInAFewMinutes()
    {
        var some = new JourneySimulation.Fault("a third of bids fail", 0, 0, (k, _) => k == "bid", Failed: 0.33);
        var codes = new JourneySimulation.Fault("codes don't arrive", 0, 0, (k, _) => k == "code", Finished: 0);
        // (the busier it is, the sooner there's no doubt)
        foreach (var (size, lasted, what, which, usually, slowest) in new[] { (1, 60, some, "bid", 16, 20), (5, 40, some, "bid", 8, 15), (30, 30, some, "bid", 2, 3), (5, 90, codes, "code", 13, 25) })
        {
            var took = Over(size, ThursdayNight, lasted, what, which);
            Assert.InRange(took.Usually, 1, usually);
            Assert.InRange(took.Slowest, 1, slowest);
        }
        // (one app's trouble is over when it's over in that app, whatever everyone else is doing)
        var app = some with { Hits = (k, p) => k == "bid" && p == "android" };
        Assert.InRange(Over(30, ThursdayNight, 30, app, "bid").Usually, 2, 9);
    }

    // ---- one at a time, by hand

    private static readonly DateTimeOffset Now = new(2027, 6, 3, 10, 0, 0, TimeSpan.Zero);

    private static JourneySeen One(string key, Dictionary<int, Asks> now, Asks? week = null, int weeks = 0, long least = 0, DateTimeOffset? failed = null, DateTimeOffset? worked = null, long since = 0, params (string, long)[] reasons)
    {
        var all = new Seen("all", JourneyRules.Stretches.ToDictionary((m) => m, (m) => new Stretch(now.GetValueOrDefault(m) ?? now.Where((x) => x.Key <= m).OrderByDescending((x) => x.Key).Select((x) => x.Value).FirstOrDefault() ?? Asks.None, least * m / 60, least * m / 40)),
            week ?? Asks.None, weeks, failed ?? Now.AddMinutes(-1), worked, since, since);
        return new(JourneyList.Of(key)!, all, [all with { Part = "web" }], [.. reasons]);
    }

    [Fact]
    public void WhatOurTeamHasStoppedIsntSaidToBeBrokenUnlessItFails()
    {
        var refused = One("bid", new() { [60] = new(24, 0, 24, 0, 0, 0, 0, 14) }, new(600, 480, 120, 0, 0, 0, 0, 60), reasons: ("terms_outdated", 24));
        Assert.Equal("fail", EarlyLook.Members([refused], Now).Single().Status);
        Assert.Equal("fail", EarlyLook.Members([refused], Now, null, ["software"]).Single().Status);
        var shut = EarlyLook.Members([refused], Now, null, ["changes"]).Single();
        Assert.Equal(("ok", "Our team has shut a door that stops this, or had in the last hour (Admin → Alarms)."), (shut.Status, shut.Detail));
        // what fails for those who still can is said all the same
        Assert.Equal("fail", EarlyLook.Members([One("bid", new() { [10] = new(5, 1, 0, 4, 0, 0, 0, 3) })], Now, null, ["changes"]).Single().Status);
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
        Assert.Contains("ten wrong ones shut that way into an account", f.Detail, StringComparison.Ordinal);
        // nor is it with hardly anybody about, when our own robot's just logged in; but when nobody knows what's usual yet, or there ought to have been a good many of them, it's said all the same
        JourneySeen Night(long worked) => One("login", new() { [10] = new(30 + worked, worked, 30, 0, 0, 0, 0, 30) }, new(4000, 3200, 800, 0, 0, 0, 0, 500), reasons: ("badLogin", 30));
        Seen Here(long now, long week) => One("visits", new() { [10] = new(now, now, 0, 0, 0, 0, 0, 0) }, new(week, week, 0, 0, 0, 0, 0, 0)).All;
        var robot = new Dictionary<string, DateTimeOffset> { ["login"] = Now.AddMinutes(-3) };
        Assert.Null(JourneyRules.Look(Night(0), Here(6, 100_000), Now, robot));
        Assert.Equal("Nobody can log in: all 30 tries in the last 10 minutes were turned away", JourneyRules.Look(Night(0), Here(6, 100_000), Now)!.Title);
        Assert.Equal("fail", JourneyRules.Look(Night(0), Here(6, 400), Now, robot)!.Level);
        f = JourneyRules.Look(Night(0), Here(600, 100_000), Now, robot)!;
        Assert.Equal(("refused", "fail", "Usually 2 in 10 are, and every one for the same reason (“badLogin”). Our own robot could at 7:57 pm, so look at the page it's done on, and at each app."), (f.Kind, f.Level, f.Detail));
        // over: it's worked for ten minutes since it last didn't
        Assert.Null(JourneyRules.Look(One("bid", new() { [10] = new(6, 6, 0, 0, 0, 0, 0, 0), [30] = new(16, 11, 0, 5, 0, 0, 0, 4) }, failed: Now.AddMinutes(-12), worked: Now.AddMinutes(-1)), null, Now));
    }

    [Fact]
    public void ItSaysHowItsLookingAndItsOverOnceThereSurelyWouldHaveBeenAnother()
    {
        // one in four was failing, until three minutes ago
        JourneySeen Since(long worked) => One("bid", new() { [10] = new(40 + worked, 30 + worked, 0, 10, 0, 0, 0, 9), [30] = new(140 + worked, 130 + worked, 0, 10, 0, 0, 0, 9) }, failed: Now.AddMinutes(-3), worked: Now, since: worked);
        Assert.Null(JourneyRules.Look(Since(4), null, Now)!.Detail);
        var f = JourneyRules.Look(Since(12), null, Now)!;
        Assert.Equal(("fail", "The last was at 7:57 pm, and 12 have worked since."), (f.Level, f.Detail));
        Assert.NotNull(JourneyRules.Look(Since(17), null, Now));
        Assert.Null(JourneyRules.Look(Since(20), null, Now));
        // (one that hardly ever fails takes a great many to be as sure of)
        Assert.NotNull(JourneyRules.Look(One("search", new() { [10] = new(3000, 2960, 0, 40, 0, 0, 0, 30) }, failed: Now.AddMinutes(-3), worked: Now, since: 200), null, Now));
        // pages that couldn't get their scripts, and then no more of them
        JourneySeen Files(int quiet) => One("files", new() { [10] = new(30, 0, 0, 30, 0, 0, 0, 12) }, failed: Now.AddMinutes(-quiet));
        Assert.Equal("fail", JourneyRules.Look(Files(1), null, Now)!.Level);
        Assert.Null(JourneyRules.Look(Files(3), null, Now));
        // codes are being typed in again
        Asks Codes(long sent, long typed) => new(sent, typed, 0, 0, 0, 0, 0, sent);
        Assert.Equal("fail", JourneyRules.Look(One("code", new() { [10] = Codes(6, 0), [30] = Codes(20, 0) }, new(900, 800, 0, 0, 0, 0, 0, 700)), null, Now)!.Level);
        Assert.Null(JourneyRules.Look(One("code", new() { [10] = Codes(6, 4), [30] = Codes(20, 4) }, new(900, 800, 0, 0, 0, 0, 0, 700)), null, Now));
    }

    [Fact]
    public void CodesThatStopArrivingAreKnownAsSoonAsAnybodyWouldHaveGivenUpOnOne()
    {
        // (most of the last half hour's were typed in, as they'd only just stopped: nothing but how long it's been since the last says so)
        Finding? Since((int Started, int People) five, (int Started, int People) ten, string key = "code", Asks? week = null)
        {
            var all = new Seen("all", JourneyRules.Stretches.ToDictionary((m) => m, (m) => new Stretch(new(m * 2, m <= 10 ? 0 : (m - 11) * 2, 0, 0, 0, 0, 0, m * 2))), week ?? new(900, 800, 0, 0, 0, 0, 0, 700), 4, null, Now.AddMinutes(-11), 0, 0,
                [new(5, five.Started, five.People), new(10, ten.Started, ten.People)]);
            return JourneyRules.Look(new(JourneyList.Of(key)!, all, [all with { Part = key == "code" ? "text" : "topup" }], []), null, Now);
        }
        var f = Since((10, 8), (1, 1))!;
        Assert.Equal(("unfinished", "fail", "Codes aren't getting through by text: 10 sent, and none typed in since 7:49 pm", "Usually 9 in 10 are."), (f.Kind, f.Level, f.Title, f.Detail));
        // ten of them, or six that have been left for ten minutes: fewer could be people who've changed their minds, or one who can't find it
        Assert.Null(Since((9, 8), (4, 4)));
        Assert.Equal("fail", Since((9, 8), (6, 5))!.Level);
        Assert.Null(Since((12, 3), (9, 3)));
        // (what most people who begin it don't finish at the best of times takes more of them)
        Asks paid = new(300, 105, 0, 0, 0, 0, 0, 250);
        Assert.Null(Since((15, 9), (9, 9), "paid", paid));
        Assert.Equal("warn", Since((19, 9), (9, 9), "paid", paid)!.Level);
        Assert.Equal("fail", Since((22, 9), (9, 9), "paid", paid)!.Level);
        // one in three that's usually typed in isn't: that's one phone company, or one kind of email address
        Finding? Some(long sent, long typed, long lately, Asks week) => JourneyRules.Look(One("code", new() { [10] = new(10, lately, 0, 0, 0, 0, 0, 9), [60] = new(sent + 10, typed, 0, 0, 0, 0, 0, 90) }, week, worked: Now), null, Now);
        f = Some(120, 60, 4, new(900, 800, 0, 0, 0, 0, 0, 700))!;
        Assert.Equal(("fewer", "warn", "Some codes aren't getting through on the website: 60 of the 120 sent in the last hour were typed in"), (f.Kind, f.Level, f.Title));
        Assert.Null(Some(120, 90, 7, new(900, 800, 0, 0, 0, 0, 0, 700)));
        // (nobody can say what's usual from a few, and it's over once as many are as ever)
        Assert.Null(Some(120, 60, 4, new(150, 130, 0, 0, 0, 0, 0, 100)));
        Assert.Null(Some(120, 60, 9, new(900, 800, 0, 0, 0, 0, 0, 700)));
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
