using System.Globalization;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Updates;

/// <summary>
/// What a version's answered: how many, how many of those it couldn't (500 and up), and how long they took, counted by the first of
/// <see cref="Within"/> each was done in.
/// </summary>
public sealed record Answers(long Asked, long Failed, IReadOnlyList<long> Times)
{
    /// <summary>Thousandths of a second, as the database counts them (version_times(), migration 178); anything longer is counted after the last.</summary>
    public static readonly int[] Within = [25, 50, 100, 200, 400, 800, 1600, 3200, 6400];

    public static readonly Answers None = new(0, 0, new long[Within.Length + 1]);

    public static int SlotOf(double ms)
    {
        var i = 0;
        while (i < Within.Length && ms > Within[i]) i++;
        return i;
    }

    /// <summary>version_numbers()' own.</summary>
    public static Answers From(JsonNode? x)
    {
        if (x is not JsonObject o) return None;
        var times = (o["times"] as JsonArray)?.Select((t) => (long)t!).ToArray() ?? [];
        return new Answers((long)(o["asked"] ?? 0), (long)(o["failed"] ?? 0), times.Length == Within.Length + 1 ? times : new long[Within.Length + 1]);
    }

    /// <summary>How long this share of them were done within (0.5: half), as near as counting them by tens tells.</summary>
    public double? Took(double share)
    {
        var all = Times.Sum();
        if (all == 0) return null;
        var want = share * all;
        double before = 0;
        for (var i = 0; i < Times.Count; i++)
        {
            if (before + Times[i] >= want && Times[i] > 0)
            {
                double low = i == 0 ? 0 : Within[i - 1], high = i < Within.Length ? Within[i] : Within[^1] * 2;
                return low + (high - low) * (want - before) / Times[i];
            }
            before += Times[i];
        }
        return Within[^1] * 2;
    }
}

/// <summary>
/// Whether a new version's any worse than the one before it, held to what that one answered over the same minutes (so a busy hour, or a
/// database that's having a bad moment, is never put down to the version). It says no as soon as it's sure, and never for one or two.
/// </summary>
public static class Verdict
{
    /// <summary>The fewest it can have failed and be blamed for it.</summary>
    public const int Few = 4;

    /// <summary>How unlikely it has to be that it's only bad luck.</summary>
    private const double Sure = 0.0005;

    /// <summary>The fewest answers there have to be before one's called slower.</summary>
    private const int ToTime = 40;

    /// <summary>The fewest answers from the version before that say how it does: with less to go by, it's allowed one in a hundred.</summary>
    private const int ToGoBy = 100;

    /// <summary>Fewer than this many in 10,000 is never worth putting anything back for.</summary>
    private const int Trifling = 5;

    /// <summary>
    /// Why it's failing more than the one before, in words, or null when it isn't. <paramref name="together"/>: over the same minutes; else
    /// it's held to how the one before was doing before it started, which allows for twice that.
    /// </summary>
    public static string? Failing(Answers now, Answers before, bool together = true)
    {
        if (now.Failed < Few || now.Failed * 10_000 < now.Asked * Trifling) return null;
        double chance;
        if (before.Asked >= ToGoBy)
        {
            // if it's no worse, everything that failed between them is as likely to be anybody's as the next: how likely is it that this
            // many of them are the new one's, for how much of the asking it had?
            var had = now.Asked * (together ? 1.0 : 2.0);
            chance = AtLeastOf(now.Failed, now.Failed + before.Failed, had / (had + before.Asked));
        }
        // (little or nothing to go by: one in a hundred, or more if the version before's having a bad time of it too)
        else chance = AtLeast(now.Failed, now.Asked * Math.Max(0.01, (before.Failed + 0.3) / (before.Asked + 30)));
        if (chance >= Sure) return null;
        return $"{Count(now.Failed)} of its {Count(now.Asked)} answers failed ({Share(now)}), and {Count(before.Failed)} of {Count(before.Asked)} of the version before's ({Share(before)})";
    }

    /// <summary>
    /// The same of everything since anybody was sent to it, or null: two that failed while a few people were on it, and three once more were,
    /// are five. Each of its shares is held to its own minutes, and only what failed is added up: how much of the asking it's had changes from
    /// one to the next, so a bad moment both had while half of everyone was on it would look like its doing with all of it in one heap.
    /// </summary>
    public static string? Failing(IReadOnlyCollection<(Answers Now, Answers Before)> shares)
    {
        var (now, before) = (Added(shares.Select((s) => s.Now)), Added(shares.Select((s) => s.Before)));
        if (now.Failed < Few || now.Failed * 10_000 < now.Asked * Trifling || before.Asked < ToGoBy) return null;
        var failures = shares.Where((s) => s.Now.Failed + s.Before.Failed > 0).Select((s) => (s.Now.Failed + s.Before.Failed, (double)s.Now.Asked / (s.Now.Asked + s.Before.Asked)));
        if (AtLeastOf(now.Failed, [.. failures]) >= Sure) return null;
        return $"{Count(now.Failed)} of its {Count(now.Asked)} answers have failed since anybody was sent to it ({Share(now)}), and {Count(before.Failed)} of {Count(before.Asked)} of the version before's ({Share(before)})";
    }

    private static Answers Added(IEnumerable<Answers> all) => all.Aggregate(Answers.None, static (sum, a) => sum with { Asked = sum.Asked + a.Asked, Failed = sum.Failed + a.Failed });

    /// <summary>Why it's slower than the one before by more than anyone would put down to chance, or null.</summary>
    public static string? Slower(Answers now, Answers before, bool together = true)
    {
        if (now.Asked < ToTime || before.Asked < ToGoBy) return null;
        var more = together ? 1.0 : 1.5;
        foreach (var (share, times, plus, words) in new[] { (0.5, 2.0, 40.0, "half"), (0.9, 2.0, 150.0, "nine in ten") })
        {
            if (now.Took(share) is not { } n || before.Took(share) is not { } b || n <= (b * times + plus) * more) continue;
            // however few there are, how likely is it that this many of them would take that long, going by how many of the version before's do?
            var slot = Array.FindIndex(Answers.Within, (w) => w >= (b * times + plus) * more);
            if (slot < 0) continue;
            var (over, all) = (now.Times.Skip(slot + 1).Sum(), now.Times.Sum());
            var usual = Math.Max(0.01, (double)before.Times.Skip(slot + 1).Sum() / before.Times.Sum()) * (together ? 1 : 2);
            if (over > all * (1 - share) && AtLeastOf(over, all, Math.Min(usual, 1)) < Sure) return $"{words} of its answers take up to {Ms(n)}, and the version before's {Ms(b)}";
        }
        return null;
    }

    /// <summary>
    /// Why it's a version that keeps stopping by itself, or null. One server that goes is bad luck; a second is the version's doing, unless
    /// the version before's have been going too.
    /// </summary>
    /// <param name="each">How many go at once when one server does (the website's a process for each processor).</param>
    public static string? Stopping(int now, int before, int each = 1) =>
        now <= each || now <= before * 2 ? null
        : $"it keeps stopping by itself: {Count(now)} of its servers have gone without being told to, and {(before == 0 ? "none" : Count(before))} of the version before's";

    /// <summary>
    /// What there is to add when Google's counted answers that failed and its own servers had counted none: a server that stops takes what
    /// it was doing with it, so whoever has to put it right knows where to look. (It's what's known, and never that it's what happened:
    /// they write theirs down every ten seconds, and one that never got as far as a server looks the same.)
    /// </summary>
    public static string Uncounted(long own) => own > 0 ? "" : " Its own servers had counted none of those, which is how it looks when they stop half way.";

    /// <summary>How likely it is that something expected <paramref name="expected"/> times happens this often or more, by chance alone (Poisson).</summary>
    public static double AtLeast(long times, double expected)
    {
        if (times <= 0) return 1;
        if (expected <= 0) return 0;
        // (a big one's near enough a normal curve)
        if (expected > 500) return Normal((times - 0.5 - expected) / Math.Sqrt(expected));
        double term = Math.Exp(-expected), sum = term;
        for (var i = 1; i < times; i++)
        {
            term *= expected / i;
            sum += term;
        }
        return Math.Max(0, 1 - sum);
    }

    /// <summary>How likely it is that this many or more of <paramref name="all"/> fall one way, when each does with that chance (binomial).</summary>
    public static double AtLeastOf(long times, long all, double chance)
    {
        if (times <= 0) return 1;
        if (times > all || chance <= 0) return 0;
        if (chance >= 1) return 1;
        // (a lot of them are near enough a normal curve)
        if (all > 5_000) return Normal((times - 0.5 - all * chance) / Math.Sqrt(all * chance * (1 - chance)));
        double choose = 0, sum = 0; // in logarithms, as the numbers are too big for anything else
        for (var i = 1; i <= times; i++) choose += Math.Log((all - times + i) / (double)i);
        for (var i = times; i <= all; i++)
        {
            sum += Math.Exp(choose + i * Math.Log(chance) + (all - i) * Math.Log(1 - chance));
            choose += Math.Log((all - i) / (double)(i + 1));
        }
        return Math.Clamp(sum, 0, 1);
    }

    /// <summary>The same where they come in lots, each with a chance of its own.</summary>
    public static double AtLeastOf(long times, IReadOnlyCollection<(long All, double Chance)> lots)
    {
        var all = lots.Sum((l) => l.All);
        if (times <= 0) return 1;
        if (times > all) return 0;
        if (all > 2_000)
        {
            var (most, spread) = (lots.Sum((l) => l.All * l.Chance), lots.Sum((l) => l.All * l.Chance * (1 - l.Chance)));
            return spread <= 0 ? (most >= times ? 1 : 0) : Normal((times - 0.5 - most) / Math.Sqrt(spread));
        }
        // how likely it is that so many have fallen that way, after each one
        var so = new double[all + 1];
        so[0] = 1;
        var done = 0;
        foreach (var (many, chance) in lots)
            for (var i = 0; i < many; i++, done++)
            {
                for (var k = done; k >= 0; k--)
                {
                    so[k + 1] += so[k] * chance;
                    so[k] *= 1 - chance;
                }
            }
        return Math.Clamp(so.Skip((int)times).Sum(), 0, 1);
    }

    private static double Normal(double z)
    {
        if (z < 0) return 1 - Normal(-z);
        var t = 1 / (1 + 0.2316419 * z);
        return Math.Exp(-z * z / 2) / Math.Sqrt(2 * Math.PI) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    }

    public static string Count(long n) => n.ToString("N0", CultureInfo.InvariantCulture);

    public static string Ms(double ms) => ms < 995 ? $"{Math.Round(ms).ToString("0", CultureInfo.InvariantCulture)} milliseconds" : $"{(ms / 1000).ToString("0.0", CultureInfo.InvariantCulture)} seconds";

    /// <summary>How a service has done, for the Updates page: "the API answered all 445 things it was asked, and half took up to 12 milliseconds (the version before: all 1,327, and up to 13 milliseconds)".</summary>
    public static string Heard(string name, Answers now, Answers? before, bool timed)
    {
        if (now.Asked == 0) return $"nobody had asked {name} anything yet";
        var line = $"{name} answered {(now.Failed == 0 ? now.Asked == 1 ? "the one thing" : $"all {Count(now.Asked)} things" : $"all but {Count(now.Failed)} of the {Count(now.Asked)} things")} it was asked";
        if (timed && now.Took(0.5) is { } half) line += $", and half took up to {Ms(half)}";
        if (before is not { Asked: > 0 }) return line;
        line += $" (the version before: {(before.Failed == 0 ? before.Asked == 1 ? "the one" : $"all {Count(before.Asked)}" : $"all but {Count(before.Failed)} of {Count(before.Asked)}")}";
        return line + (timed && before.Took(0.5) is { } then ? $", and up to {Ms(then)})" : ")");
    }

    private static string Share(Answers a) => a.Asked == 0 ? "none" : a.Failed == 0 ? "none" : $"{(100.0 * a.Failed / a.Asked).ToString(a.Failed * 100 < a.Asked ? "0.00" : "0.#", CultureInfo.InvariantCulture)}%";
}
