using System.Globalization;
using Tyrebiter.Api.Updates;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Early;

/// <summary>
/// One of the things people come here to do, and how it's said when it goes wrong. <paramref name="SlowMs"/>: an answer that takes
/// longer is a slow one. <paramref name="Vital"/>: somebody's got up for it, whatever the hour; else it's looked at in the day.
/// <paramref name="Follows"/>: it's something started that somebody finishes a little later (a code that's sent, then typed in), so what's
/// asked is what was started and what worked is what was finished. <paramref name="More"/>: it's nothing anybody wants to see more of
/// (people writing to us, pages that can't get their scripts, an app that crashes), and <paramref name="None"/> is what it does to people.
/// </summary>
public sealed record Journey(string Key, string Name, string Failing, string Refused, string None, string Fewer, string Slow, int SlowMs, bool Vital = true, bool Follows = false, bool More = false);

/// <summary>What people asked for of it: how many, how many worked, how many were turned away (400 to 499), how many we couldn't answer (500 and up, a fault of ours said politely, or they gave up waiting), how many were slow, how many took over <see cref="JourneyRules.CrawlMs"/>, how long they took together (thousandths of a second), and how many different people it didn't work for (each counted once an hour by each server: one person trying ten times is one person's trouble, ten people trying once is ours).</summary>
public sealed record Asks(long Asked, long Worked, long Refused, long Failed, long Slow, long Crawl, long Ms, long People)
{
    public static readonly Asks None = new(0, 0, 0, 0, 0, 0, 0, 0);

    /// <summary>What wasn't a failure of ours: they had an answer, whatever it said.</summary>
    public long Answered => Math.Max(0, Asked - Failed);
}

/// <summary>So many minutes up to now: what's been asked in them, and how much worked in the same minutes of the weeks before (the least of them, and the middle one).</summary>
public sealed record Stretch(Asks Now, long Least = 0, long Middle = 0);

/// <summary>
/// One of a journey's parts (the iPhone app, say), or all of it: each stretch by its minutes, a usual week, how many of the weeks before
/// there's anything to go by, when it last failed and last worked, how many have asked since the last it failed for and how many of
/// those it's worked for, and how many have begun since the last it worked for.
/// </summary>
public sealed record Seen(string Part, IReadOnlyDictionary<int, Stretch> In, Asks Week, int Weeks, DateTimeOffset? LastFailed = null, DateTimeOffset? LastWorked = null, long AskedSince = 0, long WorkedSince = 0, IReadOnlyList<Waiting>? Idle = null)
{
    public Stretch Last(int minutes) => In.TryGetValue(minutes, out var s) ? s : new Stretch(Asks.None);
}

/// <summary>How many have begun something since the last time anybody finished one, and how many people that is, all but those of the last so many minutes: none of them has been finished.</summary>
public sealed record Waiting(int Minutes, long Started, long People);

public sealed record JourneySeen(Journey Journey, Seen All, IReadOnlyList<Seen> Parts, IReadOnlyList<(string Reason, long Times)> Reasons);

/// <summary>What's wrong with a journey: how it's going wrong, whether somebody should get up for it ("fail") or look today ("warn"), and since when.</summary>
public sealed record Finding(string Kind, string Level, string Title, string? Detail, DateTimeOffset? From, double Value);

/// <summary>
/// Whether what members are doing is going as it should (CLAUDE.md, "Early warning"): said when it's failing, when everyone's being turned
/// away, when it's slow, and when it's gone quiet though people are here. Each is held to the same thing at the same time of the week
/// before, and only ever said once it's surer than bad luck, a public holiday or a quiet night could make it: a warning nobody believes is
/// worse than none. (JourneyRulesTests tries them on months of made-up days.)
/// </summary>
public static class JourneyRules
{
    /// <summary>How much of what's asked may fail in a month: one in a thousand.</summary>
    public const double Budget = 0.001;

    /// <summary>An answer that takes this long is as good as none.</summary>
    public const int CrawlMs = 3_200;

    /// <summary>The stretches looked at, in minutes: a fault that hits everyone shows in the shortest, and one that hits something rare in the longest.</summary>
    public static readonly int[] Stretches = [5, 10, 30, 60, 180, 360, 720, 1440, 4320];

    /// <summary>And those compared with the weeks before.</summary>
    public static readonly int[] Compared = [10, 30, 60, 180, 360, 720, 1440];

    /// <summary>The shortest of <see cref="Stretches"/>: long enough only when so many have tried that there's no doubt, so a busy site needn't wait ten minutes to hear that everyone's being turned away.</summary>
    internal const int Five = 5;

    /// <summary>How long something started has to have been left before it counts as never finished (minutes): one of <see cref="Stretches"/>.</summary>
    internal const int Finishing = 10;

    /// <summary>And the stretches that say they're being finished again.</summary>
    private static readonly int[] FinishingAgain = [Five, Finishing, 30];

    /// <summary>The ones there's a count for each minute of: what it goes by to say that something's over.</summary>
    private static readonly int[] ByTheMinute = [10, 30, 60, 180, 360];

    /// <summary>What's wrong, the worst of it, or null.</summary>
    /// <param name="can">What our own robot has just done without any trouble, and when (<see cref="EarlyChecks.Can"/>): whatever's wrong with one of those, it isn't wrong for everybody.</param>
    public static Finding? Look(JourneySeen j, Seen? visits, DateTimeOffset now, IReadOnlyDictionary<string, DateTimeOffset>? can = null)
    {
        if (j.Journey.Follows) return j.Parts.Select((p) => Unfinished(j.Journey, p)).OfType<Finding>().OrderBy(Order).FirstOrDefault();
        if (j.Journey.More) return Busy(j, visits, now);
        DateTimeOffset? robot = can is not null && can.TryGetValue(j.Journey.Key, out var did) ? did : null;
        var all = Of(j, j.All, visits, now, robot);
        // one part of it that's gone wrong while the rest hides it: the iPhone app, say
        var part = j.Parts.Count < 2 ? null : j.Parts.Select((p) => Of(j, p, visits, now, robot)).OfType<Finding>().OrderBy(Order).FirstOrDefault();
        return all is null || (part is not null && Order(part) < Order(all)) ? part ?? all : all;
    }

    private static int Order(Finding f) => (f.Level == "fail" ? 0 : 10) + f.Kind switch { "failing" => 0, "refused" => 1, "crawling" => 2, "quiet" => 3, "slow" => 4, _ => 5 };

    private static Finding? Of(JourneySeen j, Seen s, Seen? visits, DateTimeOffset now, DateTimeOffset? robot) =>
        new[] { Failing(j, s, now), Refused(j, s, visits, now, robot), Crawling(j, s), Quiet(j, s, visits), Slowed(j, s), TurnedAway(j, s) }.OfType<Finding>().OrderBy(Order).FirstOrDefault();

    // ---- it's failing

    /// <summary>
    /// Outright, when it's failing for a good share of the people who try: with few of them about it takes a while for enough to try, so
    /// longer stretches are looked at too. Else by how fast it's using up the month's allowance of failures, over a long stretch and a
    /// short one, as Google's own engineers do it: a page when an hour has used a fiftieth of it and it's still going on, and a word in
    /// the day when it's slower than that.
    /// </summary>
    private static Finding? Failing(JourneySeen j, Seen s, DateTimeOffset now)
    {
        // (what every part of it had is over for them all as soon as it's over for the whole)
        if (Over(s) || (s.Part != "all" && Over(j.All) && !OnlyHere(j.All, s))) return null;
        var usual = s.Week.Asked >= 500 ? Math.Clamp(2.0 * s.Week.Failed / s.Week.Asked, 0.002, 0.05) : 0.005;
        foreach (var minutes in new[] { 10, 30, 60, 180 })
        {
            var t = s.Last(minutes).Now;
            if (t.Failed < 3 || t.People < 2 || !Still(minutes)) continue;
            if (t.Failed * 2 >= t.Asked || (minutes > 10 && t.Failed >= 4 && t.People >= 3 && t.Failed * 10 >= t.Asked && Verdict.AtLeastOf(t.Failed, t.Asked, usual) < 1e-6)) return Say(t, minutes, "fail");
        }
        Asks ten = s.Last(10).Now, half = s.Last(30).Now, hour = s.Last(60).Now, six = s.Last(360).Now, days = s.Last(4320).Now;
        if (hour.Failed >= 5 && hour.People >= 3 && ten.Failed >= 2 && Still(10) && Rate(hour) >= 14.4 * Budget && Rate(ten) >= 14.4 * Budget && Sure(hour, 2 * Budget, 1e-4)) return Say(ten.Failed >= 5 ? ten : hour, ten.Failed >= 5 ? 10 : 60, "fail");
        if (six.Failed >= 10 && six.People >= 5 && half.Failed >= 1 && Rate(six) >= 6 * Budget && Rate(half) >= 6 * Budget && Sure(six, 2 * Budget, 1e-4)) return Say(six, 360, "warn");
        if (days.Failed >= 20 && days.People >= 10 && six.Failed >= 1 && Rate(days) >= 2 * Budget && Rate(six) >= 2 * Budget && Sure(days, Budget, 1e-6)) return Say(days, 4320, "warn");
        return null;

        // it's failed lately, and hasn't gone ten minutes since with everything working
        bool Still(int minutes) => s.LastFailed is { } last && now - last <= TimeSpan.FromMinutes(Math.Max(5, minutes / 3.0)) && !(s.LastWorked is { } worked && worked - last >= TimeSpan.FromMinutes(10));
        static double Rate(Asks t) => t.Asked == 0 ? 0 : (double)t.Failed / t.Asked;
        static bool Sure(Asks t, double chance, double sure) => Verdict.AtLeastOf(t.Failed, t.Asked, chance) < sure;
        Finding Say(Asks t, int minutes, string level) => new("failing", j.Journey.Vital ? level : "warn", $"{In(s, j.Journey.Failing)}: {(t.Failed >= t.Asked ? $"all {Verdict.Count(t.Failed)}" : $"{Verdict.Count(t.Failed)} of {Verdict.Count(t.Asked)}")} in {Words(minutes)}",
            Together(Where(j, s, (p) => p.Last(minutes).Now.Failed, (p) => p.Last(minutes).Now.Asked), Since(s)), null, (double)t.Failed / t.Asked);
    }

    /// <summary>
    /// So many have got through since the last who couldn't that there'd surely have been another by now: whoever's just mended it hears so in
    /// a few minutes, not a quarter of an hour. How many it was failing for is taken from up to the last of them, as everyone who's got
    /// through since would only water it down.
    /// </summary>
    private static bool Over(Seen s) => ByTheMinute.Any((m) => s.Last(m).Now is { Failed: >= 3 } t
        && Math.Pow(1 - ((t.Failed - 1.0) / (Math.Max(t.Failed, t.Asked - s.AskedSince) + 1)), s.WorkedSince) < 0.01);

    /// <summary>It was failing at least twice as often in this one part as in the rest.</summary>
    private static bool OnlyHere(Seen all, Seen s)
    {
        Asks everywhere = all.Last(60).Now, here = s.Last(60).Now;
        long asked = everywhere.Asked - here.Asked, failed = everywhere.Failed - here.Failed;
        return asked <= 0 || (double)here.Failed / Math.Max(1, here.Asked) >= 2.0 * failed / asked;
    }

    /// <summary>"The last was at 2:51 pm, and 23 have worked since.": how it's looking, for whoever's just done something about it.</summary>
    private static string? Since(Seen s) => s.LastFailed is { } last && s.WorkedSince >= 5 ? $"The last was at {EarlyChecks.Clock(last)}, and {Verdict.Count(s.WorkedSince)} have worked since." : null;

    // ---- everyone's being turned away

    /// <summary>
    /// They're answered, and the answer's always no: a rule that's gone wrong looks just like this, and nothing about it is an error. One
    /// person who tries and tries counts as two tries at most; and while as many as usual are getting through, the rest are somebody
    /// guessing passwords, say, and it isn't "nobody can". With hardly anybody here (three in the morning) there's nobody to show that they
    /// can: then it isn't said of what our own robot has just done, nor of pages, where it's somebody asking for addresses there never were.
    /// </summary>
    private static Finding? Refused(JourneySeen j, Seen s, Seen? visits, DateTimeOffset now, DateTimeOffset? robot)
    {
        var usual = s.Week.Answered >= 100 ? (double)s.Week.Worked / s.Week.Answered : 0.5;
        // (getting through as often as they should over the last ten minutes, and somebody has just now)
        if (usual < 0.1 || (BackToNormal(s.Last(10).Now, usual) && (s.LastWorked is not { } last || now - last <= TimeSpan.FromMinutes(3)))) return null;
        foreach (var minutes in Stretches.Where((m) => m <= 720))
        {
            var t = s.Last(minutes).Now;
            var tries = Math.Min(t.Refused, 2 * t.People);
            if (tries < (minutes == Five ? 15 : 10) || t.People < (minutes == Five ? 8 : 5) || t.Worked > 0.1 * usual * (tries + t.Worked)) continue;
            var expected = Math.Max(s.Weeks >= 2 ? s.Last(minutes).Least : 0, s.Week.Worked * minutes / 9_900.0 / 2);
            if (t.Worked >= 3 && t.Worked >= 0.4 * expected) continue;
            var chance = Verdict.AtLeastOf(tries, tries + t.Worked, 1 - 0.7 * usual);
            if (chance >= (minutes == Five ? 1e-6 : 1e-4)) continue;
            // (half as many as there would be, for luck; and fourteen is enough for none at all to be no accident)
            if (Would(s, visits, minutes) is { } would && AtMost(t.Worked, would / 2) >= 1e-3 && (would >= 14 || robot is not null || j.Journey.Key == "pages")) continue;
            var title = t.Worked == 0 ? $"{In(s, j.Journey.Refused)}: all {Verdict.Count(t.Refused)} tries in {Words(minutes)} were turned away" : $"{In(s, j.Journey.Refused)}: {Verdict.Count(t.Refused)} of {Verdict.Count(t.Answered)} tries in {Words(minutes)} were turned away";
            return new("refused", j.Journey.Vital && chance < 1e-5 ? "fail" : "warn", title,
                Together(Join($"Usually {Share(1 - usual)} are", Because(j)), robot is { } at ? $"Our own robot could at {EarlyChecks.Clock(at)}, so look at the page it's done on, and at each app." : null), s.LastWorked, (double)t.Refused / t.Answered);
        }
        return null;
    }

    /// <summary>How many would be getting through, for how many people are here now: by the week so far, so it's known from the first few hours. Null before that.</summary>
    private static double? Would(Seen s, Seen? visits, int minutes) =>
        visits is { Week.Worked: >= 500 } ? (double)s.Week.Worked / visits.Week.Worked * visits.Last(minutes).Now.Worked : null;

    /// <summary>Far more are being turned away than usual, though some still get through.</summary>
    private static Finding? TurnedAway(JourneySeen j, Seen s)
    {
        if (s.Week.Answered < 300) return null;
        var usual = (double)s.Week.Refused / s.Week.Answered;
        Asks half = s.Last(30).Now, hour = s.Last(60).Now;
        var tries = Math.Min(hour.Refused, 3 * hour.People);
        if (tries + hour.Worked < 40 || half.Refused < 10 || hour.People < 10) return null;
        double over = Math.Max(2 * usual, usual + 0.25), now = (double)tries / (tries + hour.Worked);
        if (now < over || (double)half.Refused / half.Answered < over || Verdict.AtLeastOf(tries, tries + hour.Worked, Math.Min(0.95, 1.3 * usual + 0.03)) >= 1e-9) return null;
        return new("turned away", "warn", $"{In(s, j.Journey.Name)}: far more turned away than usual ({Verdict.Count(hour.Refused)} of {Verdict.Count(hour.Answered)} in the last hour)",
            Join($"Usually {Share(usual)} are", Because(j)) + (j.Journey.Key == "login" ? " It can be somebody trying other people's passwords: ten wrong ones shut that way into an account, but never the member's own." : ""), null, now);
    }

    private static bool BackToNormal(Asks ten, double usual) => ten.Worked >= 2 && ten.Worked >= 0.3 * usual * ten.Answered;

    // ---- it's slow

    /// <summary>Half of them take so long that nobody waits: as good as broken.</summary>
    private static Finding? Crawling(JourneySeen j, Seen s)
    {
        var t = s.Last(10).Now;
        if (t.Answered < 8 || t.Crawl * 2 < t.Answered || (s.Week.Answered >= 100 && s.Week.Crawl * 10 > s.Week.Answered)) return null;
        return new("crawling", j.Journey.Vital ? "fail" : "warn", $"{In(s, j.Journey.Slow)}: {Verdict.Count(t.Crawl)} of {Verdict.Count(t.Answered)} took over 3 seconds in the last 10 minutes", Where(j, s, (p) => p.Last(10).Now.Crawl, (p) => p.Last(10).Now.Answered), null, (double)t.Crawl / t.Answered);
    }

    private static Finding? Slowed(JourneySeen j, Seen s)
    {
        var usual = s.Week.Answered >= 200 ? (double)s.Week.Slow / s.Week.Answered : 0.05;
        Asks ten = s.Last(10).Now, hour = s.Last(60).Now;
        if (hour.Answered < 30 || ten.Answered < 5) return null;
        double over = Math.Max(3 * usual, usual + 0.15), now = (double)hour.Slow / hour.Answered;
        if (now < over || (double)ten.Slow / ten.Answered < 0.7 * over || Verdict.AtLeastOf(hour.Slow, hour.Answered, Math.Min(0.9, 1.5 * usual + 0.02)) >= 1e-9) return null;
        return new("slow", "warn", $"{In(s, j.Journey.Slow)}: {Share(now)} took over {Took(j.Journey.SlowMs)} in the last hour (usually {Share(usual)})", Where(j, s, (p) => p.Last(60).Now.Slow, (p) => p.Last(60).Now.Answered), null, now);
    }

    // ---- it's gone quiet

    /// <summary>
    /// Nobody's getting it done though they usually would be: a button that's stopped working says nothing to us at all. Held to the quietest
    /// of the last few weeks at this time (an hour either side, for the clocks changing), less a third for luck, and to how many people are
    /// here now (a holiday). The shortest stretch that can tell decides, so it's over as soon as it's happening again.
    /// </summary>
    private static Finding? Quiet(JourneySeen j, Seen s, Seen? visits)
    {
        if (s.Weeks < 2 || !j.Journey.Vital) return null;
        foreach (var minutes in Compared)
        {
            var (now, least, middle) = s.Last(minutes);
            var here = 1.0;
            if (visits is not null && visits.Last(minutes) is { Middle: >= 20 } v) here = Math.Min(1, (double)v.Now.Worked / v.Middle);
            var expected = least * here;
            if (now.Worked >= 3 && now.Worked >= 0.4 * expected) return null;
            if (now.Worked > 0.2 * expected) continue;
            var chance = AtMost(now.Worked, expected * 2 / 3);
            if (chance >= 1e-6) continue;
            var title = now.Worked == 0 ? $"{In(s, j.Journey.None)} for {Words(minutes, "")}" : $"{In(s, j.Journey.Fewer)}: {Verdict.Count(now.Worked)} in {Words(minutes)}";
            var detail = Join($"There'd usually be about {Verdict.Count((long)Math.Round(middle * here))}", visits is null ? null : here > 0.7 ? "as many people as usual are on the site" : "even allowing for fewer people on the site than usual");
            // (hardly any at all is a fault; only far fewer can be a day out that everyone's having)
            return new("quiet", chance < 1e-9 && now.Worked <= 0.05 * expected ? "fail" : "warn", title, detail, s.LastWorked, now.Worked);
        }
        return null;
    }

    // ---- started and never finished

    /// <summary>
    /// Codes that are sent and never typed in, payments that are started and never paid: each one can be somebody who's changed their mind,
    /// but nearly all of them can't. This needs no weeks to go by, so it works from the first day. Nobody at all since the last who did is
    /// known soonest; then hardly any; and far fewer than usual (one phone company, or one bank) is a word in the day.
    /// </summary>
    private static Finding? Unfinished(Journey journey, Seen s)
    {
        var usual = s.Week.Asked >= 50 ? Math.Min(1, (double)s.Week.Worked / s.Week.Asked) : 0.5;
        if (usual < 0.15) return null;
        foreach (var none in s.Idle ?? [])
        {
            // (five minutes is long enough to have waited for a good many of them, and ten for a few)
            var sure = Math.Pow(1 - 0.8 * usual, none.Started);
            if (none.Started < (none.Minutes == Five ? 10 : 5) || none.People < 4 || sure >= 3e-3 || s.LastWorked is not { } last) continue;
            return new("unfinished", journey.Vital && sure < 1e-3 ? "fail" : "warn", $"{In(s, journey.Failing)}: {Verdict.Count(none.Started)} {journey.None}, and none {journey.Fewer} since {EarlyChecks.Clock(last)}", $"Usually {Share(usual)} are.", last, 0);
        }
        if (Fewer(journey, s, usual) is { } fewer) return fewer;
        // (they're finishing again)
        if (FinishingAgain.Any((m) => s.Last(m).Now is { Worked: >= 2 } t && t.Worked >= 0.5 * usual * t.Asked)) return null;
        foreach (var minutes in new[] { 30, 60, 180, 360, 720, 1440 })
        {
            var t = s.Last(minutes).Now;
            long started = Math.Max(0, t.Asked - s.Last(Finishing).Now.Asked), finished = Math.Min(t.Worked, started);
            if (started < 5 || t.People < 4 || finished > 0.25 * usual * started) continue;
            var chance = Verdict.AtLeastOf(started - finished, started, 1 - 0.8 * usual);
            if (chance >= 3e-3) continue;
            return new("unfinished", journey.Vital && chance < 1e-3 ? "fail" : "warn", $"{In(s, journey.Failing)}: {Verdict.Count(started)} {journey.None} in {Words(minutes)}, and {(finished == 0 ? "none" : Verdict.Count(finished))} {journey.Fewer}",
                $"Usually {Share(usual)} are.", s.LastWorked, (double)finished / started);
        }
        return null;
    }

    private static readonly int[] AsManyAgain = [Finishing, 30, 60];

    private static Finding? Fewer(Journey journey, Seen s, double usual)
    {
        // (it has to be known what's usual; and once as many as usual are again, it's over)
        if (s.Week.Asked < 200 || AsManyAgain.Any((m) => s.Last(m).Now is { Worked: >= 8 } t && t.Worked >= 0.85 * usual * t.Asked)) return null;
        foreach (var minutes in new[] { 60, 180, 360, 720, 1440 })
        {
            var t = s.Last(minutes).Now;
            long started = Math.Max(0, t.Asked - s.Last(Finishing).Now.Asked), finished = Math.Min(t.Worked, started);
            if (started < 20 || t.People < 12 || finished > 0.7 * usual * started || finished <= 0.25 * usual * started) continue;
            // (what's usual can be a good deal less on some days, and it would still be surer than bad luck)
            if (Verdict.AtLeastOf(started - finished, started, 1 - 0.85 * usual) >= 1e-3) continue;
            return new("fewer", "warn", $"{In(s, journey.Refused)}: {Verdict.Count(finished)} of the {Verdict.Count(started)} {journey.None} in {Words(minutes)} were {journey.Fewer}", $"Usually {Share(usual)} are.", null, (double)finished / started);
        }
        return null;
    }

    // ---- more of it than usual (people writing to us, pages without their scripts, an app that crashes)

    private static Finding? Busy(JourneySeen j, Seen? visits, DateTimeOffset now)
    {
        var (journey, s) = (j.Journey, j.All);
        if (journey.Vital && Stopped(s, now)) return null;
        foreach (var minutes in new[] { 10, 60, 180, 360 })
        {
            var t = s.Last(minutes).Now;
            var asked = t.Asked;
            // (each crash is somebody's trouble, and one person's device can do it over and over)
            var trouble = asked > 0 && t.Failed == asked;
            if (trouble && t.People < 4) continue;
            // (five times as many people here write to us five times as often)
            var crowd = visits?.Last(minutes) is { Middle: >= 20 } v ? Math.Max(1, (double)v.Now.Worked / v.Middle) : 1;
            // (most people write in the middle of a working day, which is no surprise to anyone: it's held to the same time of the week as well)
            var usual = Math.Max(s.Week.Asked * minutes / 9_900.0, s.Last(minutes).Middle) * crowd;
            if (asked < 8 || Verdict.AtLeast(asked, 4 * Math.Max(usual, 0.4)) >= 1e-5) continue;
            // (every version's files are kept for good, so one that isn't there is always something wrong)
            var level = journey.Vital && asked >= 12 && (minutes == 10 || (trouble && minutes == 60 && t.People >= 6)) ? "fail" : "warn";
            return new("busy", level, $"{journey.Failing}: {Verdict.Count(asked)} {(trouble ? "times " : "")}in {Words(minutes)}", journey.Vital || trouble
                ? trouble && Whose(j, minutes) is { } whose ? $"{whose} {journey.None}" : journey.None
                : $"There'd usually be about {Verdict.Count((long)Math.Round(usual))}. When a lot of people write at once, something's often wrong that nothing else has noticed.", null, asked);
        }
        return null;
    }

    /// <summary>There hasn't been one for so long that there'd surely have been another by now, had they gone on coming as they were.</summary>
    private static bool Stopped(Seen s, DateTimeOffset now)
    {
        if (new[] { s.LastFailed, s.LastWorked }.Max() is not { } last) return false;
        // (it's by the minute: the last of them can have been at the end of its own)
        var quiet = (now - last).TotalMinutes - 1;
        return ByTheMinute.Any((m) => s.Last(m).Now.Asked >= 8 && quiet > 0 && quiet < m && quiet * (s.Last(m).Now.Asked - 1) / (m - quiet) > 4.6);
    }

    /// <summary>"All of them in the iPhone app.", when nearly all of them are.</summary>
    private static string? Whose(JourneySeen j, int minutes)
    {
        long Of(Seen p) => p.Last(minutes).Now.Asked;
        if (j.Parts.Count == 0 || j.Parts.MaxBy(Of) is not { } most || Of(most) < 0.9 * Of(j.All) || PartName(most.Part) is not { } where) return null;
        return $"{(Of(most) == Of(j.All) ? "All" : "Nearly all")} of them {where}.";
    }

    // ---- words

    private static readonly Dictionary<string, string> PartNames = new(StringComparer.Ordinal)
    {
        ["web"] = "on the website", ["ios"] = "in the iPhone app", ["android"] = "in the Android app", ["other"] = "from other software",
        ["home"] = "(the home page)", ["search"] = "(search results)", ["listing"] = "(listings)", ["member"] = "(members' own pages)", ["rest"] = "(the rest of the site)",
        ["text"] = "by text", ["whatsapp"] = "by WhatsApp", ["email"] = "by email", ["topup"] = "(topping up)", ["fee"] = "(our fees)",
    };

    /// <summary>Where one part of a journey is, in words ("in the iPhone app"), or null for all of it.</summary>
    public static string? PartName(string part) => PartNames.GetValueOrDefault(part);

    private static string In(Seen s, string words) => s.Part == "all" || PartName(s.Part) is not { } where ? words : $"{words} {where}";

    /// <summary>"All of them in the iPhone app." when nearly all of what's wrong is one part's, and that part isn't nearly all there is.</summary>
    private static string? Where(JourneySeen j, Seen s, Func<Seen, long> wrong, Func<Seen, long> of)
    {
        if (s.Part != "all" || j.Parts.Count < 2) return null;
        long all = j.Parts.Sum(wrong), asked = j.Parts.Sum(of);
        var worst = j.Parts.MaxBy(wrong)!;
        if (all == 0 || wrong(worst) < 0.9 * all || of(worst) > 0.9 * asked || PartName(worst.Part) is not { } where) return null;
        return $"{(wrong(worst) == all ? "All" : "Nearly all")} of them {where}.";
    }

    /// <summary>Why most of them were turned away, as the rules that did it name it.</summary>
    private static string? Because(JourneySeen j)
    {
        var all = j.Reasons.Sum((r) => r.Times);
        if (all == 0) return null;
        var (reason, times) = j.Reasons.MaxBy((r) => r.Times);
        return times * 2 < all ? null : $"{(times == all ? "every one" : $"{Verdict.Count(times)} of {Verdict.Count(all)}")} for the same reason (“{reason}”)";
    }

    private static string? Together(params string?[] said) => said.Any((x) => x is not null) ? string.Join(" ", said.OfType<string>()) : null;

    private static string? Join(params string?[] said)
    {
        var all = said.OfType<string>().ToList();
        return all.Count == 0 ? null : Sentence(string.Join(", and ", all));
    }

    private static string Sentence(string s) => $"{char.ToUpperInvariant(s[0])}{s[1..]}.";

    /// <summary>A share as people say it: "1 in 12", "half", "9 in 10", "nearly all", "hardly any".</summary>
    public static string Share(double share) => share switch
    {
        <= 0 => "none",
        < 0.002 => "hardly any",
        < 0.095 => $"1 in {Math.Round(1 / share).ToString("0", CultureInfo.InvariantCulture)}",
        >= 1 => "all",
        > 0.97 => "nearly all",
        >= 0.46 and <= 0.54 => "half",
        _ => $"{Math.Clamp(Math.Round(share * 10), 1, 9).ToString("0", CultureInfo.InvariantCulture)} in 10",
    };

    /// <summary>"the last 10 minutes", "the last hour", "the last 6 hours", "the last 3 days".</summary>
    public static string Words(int minutes, string before = "the last ") => minutes < 60 ? $"{before}{minutes} minutes" : minutes == 60 ? before.Length == 0 ? "an hour" : $"{before}hour"
        : minutes < 1440 ? $"{before}{minutes / 60} hours" : minutes == 1440 ? before.Length == 0 ? "a day" : $"{before}day" : $"{before}{minutes / 1440} days";

    private static string Took(int ms) => ms < 1000 ? $"{(ms / 1000.0).ToString("0.0", CultureInfo.InvariantCulture)} seconds" : ms == 1000 ? "a second" : $"{(ms / 1000.0).ToString("0.#", CultureInfo.InvariantCulture)} seconds";

    /// <summary>How likely it is that something expected so many times happens this often or less, by chance alone (Poisson), added from the smallest so that a very small chance isn't lost.</summary>
    public static double AtMost(long times, double expected)
    {
        if (times < 0) return 0;
        if (expected <= 0) return 1;
        if (expected > 600) return times >= expected ? 1 : Math.Exp(-0.5 * Math.Pow((times + 0.5 - expected) / Math.Sqrt(expected), 2));
        double sum = 0, term = Math.Exp(-expected);
        for (long i = 0; i <= times; i++)
        {
            sum += term;
            term *= expected / (i + 1);
        }
        return Math.Min(1, sum);
    }
}
