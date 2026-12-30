using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Search;

/// <summary>
/// A search of what's for sale, taken apart for <see cref="LiveIndex"/>: search_prep() and search_pred() (migrations 6 to 175) in
/// C#. The database's rules are the rules: every one here is held to its by LiveIndexTests, search for search. Anything the
/// two could read differently (a view of closed listings, a letter outside everyday Latin) isn't read here at all:
/// <see cref="From"/> answers null and the database is asked.
/// </summary>
internal sealed partial class LiveQuery
{
    internal enum Order { Paid, Price, PriceDown, Newest, BuyNow, BuyNowDown, Km, KmDown, Year, YearUp, Bids, Ending, Near }

    private static readonly string[] Licences = ["C", "LR", "MR", "HR", "HC", "MC"];

    /// <summary>The filters read here: every one of FILTER_KEYS (src/lib/search.ts; unit test rush). One that isn't is the database's to answer.</summary>
    private static readonly HashSet<string> Known = new(StringComparer.Ordinal)
    {
        "q", "cat", "type", "make", "model", "ymin", "ymax", "min", "max", "km", "hrs", "ccmin", "ccmax", "lams", "lic", "berths", "lenmin", "lenmax",
        "fuel", "trans", "drive", "state", "district", "near", "within", "pickup", "seller", "cond", "rego", "runs", "inspected", "wo", "safety", "how",
        "nores", "buynow", "free", "ending", "grade", "sale", "sort", "view",
    };

    public string? Cat;
    public bool Cheap;
    public string? Kind;
    /// <summary>lower(trim(make)), and the start of a model in lower case.</summary>
    public string? Make;
    public string? Model;
    public string? State;
    public string? District;
    public string? Fuel;
    public string? Trans;
    public string? Drive;
    /// <summary>Near a place: its point and how many kilometres; <see cref="Nowhere"/> when there's no such place.</summary>
    public bool IsNear;
    public bool Nowhere;
    public decimal Lat;
    public decimal Lng;
    public int Within;
    /// <summary>A listing's own number, or up to six words, each somewhere in what a listing says about itself.</summary>
    public long? Lot;
    public byte[][] Words = [];
    /// <summary>Numbers in hundredths (f_num() takes two decimal places at most).</summary>
    public long? Min, Max, YearMin, YearMax, Km, Hours, CcMin, CcMax, Berths, LengthMin, LengthMax, Sale;
    public int Licence = -1;
    public bool Lams, NoReserve, BuyNow, Free, Pickup, Drives, Inspected;
    public string? Condition;
    public int Safety;
    public string? Rego;
    public string? WriteOff;
    public string? How;
    public string? Seller;
    public char Grade;
    public TimeSpan? Ending;
    public Order Sort;

    /// <summary>search_prep(): null when only the database should answer it. <paramref name="place"/> is place_point().</summary>
    public static LiveQuery? From(JsonObject f, Func<string, (decimal Lat, decimal Lng)?> place)
    {
        string? T(string key) => Text(f[key]);
        if (T("view") is "offers" or "closed") return null;
        foreach (var (key, value) in f)
            if (value is not null && !Known.Contains(key)) return null;
        var q = new LiveQuery();
        foreach (var key in new[] { "make", "model", "q", "near", "district", "cat", "type", "state", "fuel", "trans", "drive" })
            if (T(key) is { } text && !Everyday(text)) return null;

        var cat = T("cat");
        q.Cheap = cat == "cheap";
        q.Cat = q.Cheap ? null : Given(cat);
        q.Kind = Given(T("type"));
        q.Make = Given(Trim(T("make")))?.ToLowerInvariant();
        // (a model of nothing but signs is no filter at all once they're gone: like '%')
        q.Model = Given(Trim(T("model"))) is { } m ? m.ToLowerInvariant().Replace("\\", "", StringComparison.Ordinal).Replace("%", "", StringComparison.Ordinal).Replace("_", "", StringComparison.Ordinal) : null;
        q.State = Given(T("state"))?.ToUpperInvariant();
        q.District = Given(T("district"));
        q.Fuel = Given(T("fuel"))?.ToLowerInvariant();
        q.Trans = Given(T("trans"))?.ToLowerInvariant();
        q.Drive = Given(T("drive"))?.ToUpperInvariant();

        if (Given(T("near")) is { } near)
        {
            q.IsNear = true;
            if (place(near) is { } p) (q.Lat, q.Lng) = p;
            else q.Nowhere = true;
            q.Within = T("within") is "10" or "25" or "50" or "100" or "250" or "500" ? int.Parse(T("within")!, CultureInfo.InvariantCulture) : 50;
        }

        var typed = Trim(T("q") ?? "").ToLowerInvariant();
        if (Number().IsMatch(typed)) q.Lot = long.Parse(typed.TrimStart('#'), CultureInfo.InvariantCulture);
        else q.Words = WordsOf(typed);

        (q.Min, q.Max, q.YearMin, q.YearMax) = (Num(T("min")), Num(T("max")), Num(T("ymin")), Num(T("ymax")));
        (q.Km, q.Hours, q.CcMin, q.CcMax, q.Berths) = (Num(T("km")), Num(T("hrs")), Num(T("ccmin")), Num(T("ccmax")), Num(T("berths")));
        (q.LengthMin, q.LengthMax, q.Sale) = (Num(T("lenmin")), Num(T("lenmax")), Num(T("sale")));
        q.Licence = Array.IndexOf(Licences, T("lic")?.ToUpperInvariant());
        (q.Lams, q.NoReserve, q.BuyNow, q.Free) = (T("lams") == "1", T("nores") == "1", T("buynow") == "1", T("free") == "1");
        (q.Pickup, q.Drives, q.Inspected) = (T("pickup") == "1", T("runs") == "drives", T("inspected") == "1");
        q.Condition = T("cond") is "new" or "demo" or "used" ? T("cond") : null;
        q.Safety = T("safety") switch { "3" => 3, "4" => 4, "5" => 5, _ => 0 };
        q.Rego = T("rego") is "registered" or "unregistered" ? T("rego") : null;
        q.WriteOff = T("wo") is "clear" or "writeoff" ? T("wo") : null;
        q.How = T("how") is "timed" or "live" or "tender" or "auction" or "classified" ? T("how") : null;
        q.Seller = T("seller") is "private" or "business" ? T("seller") : null;
        q.Grade = T("grade")?.ToUpperInvariant() is { Length: 1 } g && g[0] is >= 'A' and <= 'E' ? g[0] : '\0';
        q.Ending = T("ending") switch { "1h" => TimeSpan.FromHours(1), "today" => TimeSpan.FromHours(24), "3d" => TimeSpan.FromDays(3), _ => null };
        q.Sort = T("sort") switch
        {
            "price" => Order.Price, "price_desc" => Order.PriceDown, "newest" => Order.Newest, "buynow" => Order.BuyNow, "buynow_desc" => Order.BuyNowDown,
            "km" => Order.Km, "km_desc" => Order.KmDown, "year" => Order.Year, "year_asc" => Order.YearUp, "bids" => Order.Bids, "ending" => Order.Ending,
            "near" when q.IsNear && !q.Nowhere => Order.Near, _ => Order.Paid,
        };
        return q;
    }

    /// <summary>f->>'key': a string as it is, anything else as it's written, null for nothing.</summary>
    internal static string? Text(JsonNode? v) => v switch
    {
        null => null,
        JsonValue x when x.GetValueKind() == JsonValueKind.String => x.GetValue<string>(),
        _ => v.ToJsonString(),
    };

    private static string? Given(string? t) => string.IsNullOrEmpty(t) ? null : t;

    /// <summary>trim(): spaces only, as Postgres takes them.</summary>
    [return: System.Diagnostics.CodeAnalysis.NotNullIfNotNull(nameof(t))]
    private static string? Trim(string? t) => t?.Trim(' ');

    /// <summary>Letters both sides put into capitals the same way: up to ÿ, and the everyday quotes and dashes.</summary>
    private static bool Everyday(string t)
    {
        foreach (var c in t) if (c > 'ÿ' && c is not ('’' or '‘' or '“' or '”' or '–' or '—' or '…' or '•')) return false;
        return true;
    }

    /// <summary>search_words(): up to six, from the first 82 letters, without the signs a pattern reads.</summary>
    private static byte[][] WordsOf(string typed)
    {
        var text = typed.Length > 82 ? typed[..82] : typed;
        text = text.Replace('"', ' ').Replace('“', ' ').Replace('”', ' ').Trim(' ');
        var words = new List<byte[]>();
        var n = 0;
        foreach (var w in Spaces().Split(text))
        {
            if (n++ == 6) break;
            var kept = Signs().Replace(w, "");
            if (kept.Length > 0) words.Add(Encoding.UTF8.GetBytes(kept));
        }
        return [.. words];
    }

    private static long? Num(string? t)
    {
        if (t is null || !Amount().IsMatch(t)) return null;
        return (long)(decimal.Parse(t.Trim(' ', '\t', '\n', '\r', '\f', '\v'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture) * 100);
    }

    [GeneratedRegex(@"^#?[0-9]{5,7}\z")]
    private static partial Regex Number();

    // Postgres' \s, for the letters read here: no-break spaces aren't spaces
    [GeneratedRegex(@"[ \t\n\v\f\r]+")]
    private static partial Regex Spaces();

    [GeneratedRegex("[%_\\\\\"“”]")]
    private static partial Regex Signs();

    [GeneratedRegex(@"^[ \t\n\v\f\r]*[0-9]{1,9}(\.[0-9]{1,2})?[ \t\n\v\f\r]*\z")]
    private static partial Regex Amount();
}
