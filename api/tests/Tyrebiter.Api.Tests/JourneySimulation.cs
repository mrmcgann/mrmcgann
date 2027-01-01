using Tyrebiter.Api.Early;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Weeks of people using the site, made up minute by minute, for the rules that decide when something's wrong (Early/JourneyRules.cs):
/// busy evenings and empty nights, more on a Sunday, bids that come in bunches as auctions end, a public holiday, the clocks changing,
/// the odd failure, a burst of visitors from the news and the quiet after it. Each day comes out the same for the same seed.
/// </summary>
public sealed class JourneySimulation
{
    public const int Day = 1440, Week = 7 * Day;

    /// <summary>What a journey's like: how many an hour at the busiest time of an ordinary day (for a site of size 1), what share is usually turned away, how slow it usually is, and how much it comes in bunches.</summary>
    public sealed record Kind(string Key, double Hour, double Refused, double Slow, double Bunched, double Finished = 0);

    public static readonly IReadOnlyList<Kind> Kinds =
    [
        new("visits", 900, 0, 0, 0.15), new("pages", 700, 0.03, 0.03, 0.15), new("browse", 500, 0.02, 0.02, 0.15), new("search", 800, 0.002, 0.03, 0.2), new("listing", 900, 0.01, 0.02, 0.2),
        new("bid", 40, 0.22, 0.01, 0.8), new("login", 25, 0.18, 0.02, 0.3), new("stay", 200, 0.04, 0.01, 0.15), new("join", 6, 0.25, 0.05, 0.4), new("pay", 5, 0.12, 0.1, 0.4), new("sell", 40, 0.1, 0.05, 0.5),
        new("ask", 12, 0.08, 0.01, 0.4), new("mine", 600, 0.02, 0.01, 0.15), new("business", 30, 0.05, 0.05, 1.0), new("team", 20, 0.02, 0.05, 1.5),
        new("code", 12, 0, 0, 0.3, 0.85), new("paid", 4, 0, 0, 0.3, 0.65), new("contact", 0.6, 0, 0, 0.5),
    ];

    /// <summary>One part's minutes: asked, worked, refused, failed, slow, crawl, ms, people, each added up from the start (so any stretch is one take away).</summary>
    public sealed class Line(int minutes)
    {
        public IReadOnlyList<int[]> Each { get; } = [.. Enumerable.Range(0, 8).Select((_) => new int[minutes])];
        private long[][]? sums;

        public long[][] Sums => sums ??= [.. Each.Select(static (e) =>
        {
            var s = new long[e.Length + 1];
            for (var i = 0; i < e.Length; i++) s[i + 1] = s[i] + e[i];
            return s;
        })];

        /// <summary>The minutes from (not counting) one to (counting) another.</summary>
        public long Sum(int what, int after, int upTo)
        {
            var s = Sums[what];
            return s[Math.Clamp(upTo + 1, 0, s.Length - 1)] - s[Math.Clamp(after + 1, 0, s.Length - 1)];
        }

        public Asks In(int now, int minutes) => new(Sum(0, now - minutes, now), Sum(1, now - minutes, now), Sum(2, now - minutes, now), Sum(3, now - minutes, now), Sum(4, now - minutes, now), Sum(5, now - minutes, now), Sum(6, now - minutes, now), Sum(7, now - minutes, now));
    }

    public int Minutes { get; }

    private readonly double size;
    private readonly Random random;
    private readonly Dictionary<(string Key, string Part), Line> lines = [];

    private static readonly (string Part, double Share)[] Parts = [("web", 0.55), ("ios", 0.27), ("android", 0.18)];

    /// <summary>What's gone wrong: given a journey, a part and a minute, how what would have happened is changed. (asked ×, refused share or -1, failed share, slow share, over 3 seconds share, finished ×; and
    /// junk: so many more a minute that are always turned away, asked by nobody who came here, from so many places)</summary>
    public sealed record Fault(string Name, int From, int To, Func<string, string, bool> Hits, double Asked = 1, double Refused = -1, double Failed = 0, double Slow = 0, double Crawl = 0, double Finished = 1, Func<int, double>? Junk = null, int Places = 1);

    /// <param name="size">How busy the site is: 1 is what we'd hope for some weeks after launch.</param>
    /// <param name="days">How many days, the first four weeks of them only there to know what's usual.</param>
    public JourneySimulation(double size, int days, int seed, Func<int, double>? crowd = null, params Fault[] faults)
    {
        this.size = size;
        Minutes = days * Day;
        random = new Random(seed);
        foreach (var kind in Kinds)
        {
            var parts = kind.Key switch { "visits" => [("web", 1.0)], "pages" => [("home", 0.2), ("search", 0.3), ("listing", 0.3), ("member", 0.1), ("rest", 0.1)], "code" => [("text", 0.6), ("email", 0.4)], "paid" => [("topup", 0.8), ("fee", 0.2)], "business" => [("web", 0.6), ("other", 0.4)], "team" or "contact" => [("web", 1.0)], _ => Parts };
            var bunch = Bunches(kind.Bunched);
            foreach (var (part, share) in parts) lines[(kind.Key, part)] = Make(kind, part, share, bunch, crowd, faults);
        }
    }

    /// <summary>How many times the usual rate, wandering up and down over the hours: what comes in bunches wanders further.</summary>
    private double[] Bunches(double how)
    {
        var all = new double[Minutes / 10 + 2];
        double x = 0;
        for (var i = 0; i < all.Length; i++)
        {
            x = 0.8 * x + 0.6 * Normal();
            all[i] = Math.Exp(how * 0.6 * x - 0.18 * how * how);
        }
        return all;
    }

    private Line Make(Kind kind, string part, double share, double[] bunch, Func<int, double>? crowd, Fault[] faults)
    {
        var line = new Line(Minutes);
        var pending = new int[Minutes + 60];
        var clumsy = 0;
        var lately = new Dictionary<int, int>();
        for (var t = 0; t < Minutes; t++)
        {
            var rate = kind.Hour / 60 * size * share * Shape(kind.Key, t) * bunch[t / 10] * (crowd?.Invoke(t) ?? 1);
            double refused = kind.Refused, failed = 0.0002, slow = kind.Slow, crawl = kind.Slow / 20, finished = kind.Finished;
            foreach (var f in faults)
            {
                if (t < f.From || t >= f.To || !f.Hits(kind.Key, part)) continue;
                rate *= f.Asked;
                if (f.Refused >= 0) refused = f.Refused;
                failed = Math.Max(failed, f.Failed);
                slow = Math.Max(slow, f.Slow);
                crawl = Math.Max(crawl, f.Crawl);
                finished *= f.Finished;
            }
            var asked = Poisson(rate);
            if (kind.Finished > 0)
            {
                // something started that's finished a few minutes later
                line.Each[0][t] = asked;
                for (var i = 0; i < asked; i++)
                    if (random.NextDouble() < finished) pending[t + 1 + random.Next(6)]++;
                line.Each[1][t] = pending[t];
                line.Each[7][t] = Some(asked, 0.7);
                continue;
            }
            int no = Some(asked, refused), bad = Some(asked - no, failed), late = Some(asked - bad, slow), never = Math.Min(late, Some(asked - bad, crawl));
            line.Each[0][t] = asked;
            line.Each[1][t] = asked - no - bad;
            line.Each[2][t] = no;
            line.Each[3][t] = bad;
            line.Each[4][t] = Math.Max(late, never);
            line.Each[5][t] = never;
            line.Each[6][t] = asked * 90 + late * 900;
            line.Each[7][t] = Some(no + bad, 0.6);
            // now and then one person tries and tries, and it's always no
            if (kind.Refused > 0.05 && random.NextDouble() < 1.0 / (5 * Day)) clumsy = 12;
            if (clumsy > 0 && random.NextDouble() < 0.7)
            {
                if (clumsy-- == 12) line.Each[7][t] += 2;
                line.Each[0][t]++;
                line.Each[2][t]++;
            }
            foreach (var f in faults)
            {
                if (f.Junk is null || t < f.From || t >= f.To || !f.Hits(kind.Key, part)) continue;
                var more = Poisson(f.Junk(t));
                line.Each[0][t] += more;
                line.Each[2][t] += more;
                // (each place counts once an hour; and the website's servers don't know one from another)
                for (var i = 0; i < more; i++)
                {
                    var place = random.Next(f.Places);
                    if (kind.Key != "pages" && lately.TryGetValue(place, out var last) && t - last < 60) continue;
                    lately[place] = t;
                    line.Each[7][t]++;
                }
            }
        }
        return line;
    }

    /// <summary>The time of day and the day of the week: minute 0 is midnight on a Monday.</summary>
    private static double Shape(string key, int t)
    {
        double hour = t % Day / 60.0;
        var day = t / Day % 7;
        // quiet from one till six, a bump at lunch, busiest at eight in the evening
        double shape = 0.03 + 0.55 * Bump(hour, 12.5, 3.2) + 0.97 * Bump(hour, 20, 2.3) + 0.35 * Bump(hour, 8.5, 1.6) + 0.35 * Bump(hour, 16, 2.5);
        if (key is "business" or "team" or "contact") return (day < 5 ? 1 : 0.15) * (0.01 + Bump(hour, 13, 2.8));
        shape *= day switch { 4 => 0.8, 5 => 0.75, 6 => 1.35, _ => 1 };
        // most auctions end on Sunday evening
        if (key == "bid" && day == 6) shape *= 1 + 2 * Bump(hour, 20, 1.2);
        return shape;
    }

    private static double Bump(double hour, double at, double wide)
    {
        var d = Math.Abs(hour - at);
        d = Math.Min(d, 24 - d);
        return Math.Exp(-0.5 * d * d / (wide * wide));
    }

    private int Some(int of, double share)
    {
        if (of <= 0 || share <= 0) return 0;
        if (of > 60) return Math.Clamp((int)Math.Round(of * share + Normal() * Math.Sqrt(of * share * (1 - share))), 0, of);
        var n = 0;
        for (var i = 0; i < of; i++)
            if (random.NextDouble() < share) n++;
        return n;
    }

    private int Poisson(double rate)
    {
        if (rate <= 0) return 0;
        if (rate > 40) return Math.Max(0, (int)Math.Round(rate + Normal() * Math.Sqrt(rate)));
        double limit = Math.Exp(-rate), p = 1;
        var n = 0;
        do
        {
            n++;
            p *= random.NextDouble();
        }
        while (p > limit);
        return n - 1;
    }

    private double Normal() => Math.Sqrt(-2 * Math.Log(1 - random.NextDouble())) * Math.Cos(2 * Math.PI * random.NextDouble());

    // ---- what the rules are given, as journey_usual_fill() and journey_look() work it out

    private Line All(string key)
    {
        if (lines.TryGetValue((key, "all"), out var all)) return all;
        all = new Line(Minutes);
        foreach (var ((k, part), line) in lines.ToList())
        {
            if (k != key) continue;
            for (var what = 0; what < 8; what++)
                for (var t = 0; t < Minutes; t++) all.Each[what][t] += line.Each[what][t];
        }
        return lines[(key, "all")] = all;
    }

    private readonly Dictionary<(string Key, string Part), (int End, long[] Least, long[] Middle, Asks Week, int Weeks)> usual = [];

    private Seen SeenAt(string key, string part, Line line, int now)
    {
        var end = (now + 1) / 10 * 10 - 1;
        if (!usual.TryGetValue((key, part), out var u) || u.End != end)
        {
            var weeks = Math.Min(4, (end + 1 - Day - 60) / Week);
            var least = new long[JourneyRules.Compared.Length];
            var middle = new long[JourneyRules.Compared.Length];
            for (var i = 0; i < least.Length; i++)
            {
                var m = JourneyRules.Compared[i];
                var same = new List<long>();
                var low = long.MaxValue;
                for (var k = 1; k <= weeks; k++)
                    for (var h = -1; h <= 1; h++)
                    {
                        var to = end - k * Week - h * 60;
                        var n = line.Sum(1, to - m, to);
                        low = Math.Min(low, n);
                        if (h == 0) same.Add(n);
                    }
                same.Sort();
                least[i] = weeks == 0 ? 0 : low;
                middle[i] = weeks == 0 ? 0 : same[(same.Count - 1) / 2];
            }
            u = usual[(key, part)] = (end, least, middle, line.In(end - 180, Week - 180), weeks);
        }
        var stretches = JourneyRules.Stretches.ToDictionary((m) => m, (m) =>
        {
            var i = Array.IndexOf(JourneyRules.Compared, m);
            return new Stretch(line.In(now, m), i < 0 ? 0 : u.Least[i], i < 0 ? 0 : u.Middle[i]);
        });
        int? failed = Last(line.Each[3], now), worked = Last(line.Each[1], now);
        return new Seen(part, stretches, u.Week, u.Weeks, failed is { } f ? At(f) : null, worked is { } w ? At(w) : null, failed is { } a ? line.Sum(0, a, now) : 0, failed is { } b ? line.Sum(1, b, now) : 0,
            worked is { } c ? [.. Waits.Select((m) => new Waiting(m, Math.Max(0, line.Sum(0, c, now - m)), Math.Max(0, line.Sum(7, c, now - m))))] : null);
    }

    private static readonly int[] Waits = [5, 10];

    /// <summary>The last minute there was one, if it's in the six hours that are kept by the minute.</summary>
    private static int? Last(int[] each, int now)
    {
        for (var t = now; t > Math.Max(0, now - 360); t--) if (each[t] > 0) return t;
        return null;
    }

    public static DateTimeOffset At(int minute) => new DateTimeOffset(2027, 6, 7, 0, 0, 0, TimeSpan.FromHours(10)).AddMinutes(minute);

    /// <summary>What the rules say of each journey at a minute (nothing: it's fine). <paramref name="can"/>: what our own robot did on its last round.</summary>
    public IEnumerable<(string Key, Finding Found)> Look(int now, Func<string, bool>? only = null, params string[] can)
    {
        var robot = can.ToDictionary((k) => k, (_) => At(now / 5 * 5), StringComparer.Ordinal);
        var visits = SeenAt("visits", "all", All("visits"), now);
        foreach (var kind in Kinds)
        {
            if (only is not null && !only(kind.Key)) continue;
            var parts = lines.Keys.Where((k) => k.Key == kind.Key && k.Part != "all").Select((k) => k.Part).ToList();
            var seen = new JourneySeen(JourneyList.Of(kind.Key)!, SeenAt(kind.Key, "all", All(kind.Key), now), [.. parts.Select((p) => SeenAt(kind.Key, p, lines[(kind.Key, p)], now))], []);
            if (JourneyRules.Look(seen, visits, At(now), robot) is { } found) yield return (kind.Key, found);
        }
    }
}
