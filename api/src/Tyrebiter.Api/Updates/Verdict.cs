using System.Globalization;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Updates;

/// <summary>
/// What a version's answered: how many, how many of those it couldn't (500 and up), and how long they took, counted by the first of
/// <see cref="Within"/> each was done in.
/// </summary>
public sealed record Answers(long Asked, long Failed, IReadOnlyList<long> Times)
{
    /// <summary>Thousandths of a second, as the database counts them (release_times(), migration 178); anything longer is counted after the last.</summary>
    public static readonly int[] Within = [25, 50, 100, 200, 400, 800, 1600, 3200, 6400];

    public static readonly Answers None = new(0, 0, new long[Within.Length + 1]);

    public static int SlotOf(double ms)
    {
        var i = 0;
        while (i < Within.Length && ms > Within[i]) i++;
        return i;
    }

    /// <summary>release_numbers()' own.</summary>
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

    /// <summary>The fewest answers there have to be from both before one's called slower.</summary>
    private const int ToTime = 150;

    /// <summary>
    /// Why it's failing more than the one before, in words, or null when it isn't. <paramref name="together"/>: over the same minutes; else
    /// it's held to how the one before was doing before it started, which allows for more.
    /// </summary>
    public static string? Failing(Answers now, Answers before, bool together = true)
    {
        if (now.Failed < Few) return null;
        // (a little's allowed for however good the one before has been: one in 500)
        var expected = now.Asked * (before.Failed + 1.0) / (before.Asked + 500.0) * (together ? 1 : 2);
        if (AtLeast(now.Failed, expected) >= Sure) return null;
        return $"{Count(now.Failed)} of its {Count(now.Asked)} answers failed ({Share(now)}), and {Count(before.Failed)} of {Count(before.Asked)} of the version before's ({Share(before)})";
    }

    /// <summary>Why it's slower than the one before by more than anyone would put down to chance, or null.</summary>
    public static string? Slower(Answers now, Answers before, bool together = true)
    {
        if (now.Asked < ToTime || before.Asked < ToTime) return null;
        var more = together ? 1.0 : 1.5;
        foreach (var (share, times, plus, words) in new[] { (0.5, 2.0, 40.0, "Half"), (0.9, 2.0, 150.0, "Nine in ten") })
        {
            if (now.Took(share) is not { } n || before.Took(share) is not { } b || n <= (b * times + plus) * more) continue;
            return $"{words} of its answers take up to {Ms(n)}, and the version before's {Ms(b)}";
        }
        return null;
    }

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

    private static double Normal(double z)
    {
        if (z < 0) return 1 - Normal(-z);
        var t = 1 / (1 + 0.2316419 * z);
        return Math.Exp(-z * z / 2) / Math.Sqrt(2 * Math.PI) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    }

    public static string Count(long n) => n.ToString("N0", CultureInfo.InvariantCulture);

    public static string Ms(double ms) => ms < 995 ? $"{Math.Round(ms).ToString("0", CultureInfo.InvariantCulture)} thousandths of a second" : $"{(ms / 1000).ToString("0.0", CultureInfo.InvariantCulture)} seconds";

    private static string Share(Answers a) => a.Asked == 0 ? "none" : a.Failed == 0 ? "none" : $"{(100.0 * a.Failed / a.Asked).ToString(a.Failed * 100 < a.Asked ? "0.00" : "0.#", CultureInfo.InvariantCulture)}%";
}
