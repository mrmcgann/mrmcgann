namespace Tyrebiter.Api.Search;

/// <summary>A suburb or town, by the postcode a search near it uses.</summary>
/// <param name="Around">how many other places are within about 20 km: of two towns with one name, the bigger one comes first</param>
public sealed record Place(string Name, string State, string Postcode, double Lat, double Lng, int Around)
{
    /// <summary>As a search near it writes it: "Dalby, QLD 4405" (the <c>near</c> filter).</summary>
    public string Label => $"{Name}, {State} {Postcode}";
}

/// <summary>
/// Every suburb and town, kept in memory for reading what people type ("utes in Dalby", "boats near 4405": PlaceReader).
/// They're the database's <c>places</c> (migration 123), which only a migration changes. A town with several postcodes is
/// one place here, by the postcode its streets have and never a post office box's; two towns with one name are two, even
/// in one state.
/// </summary>
public sealed class PlaceBook
{
    /// <summary>One of the database's rows: a place in one postcode.</summary>
    public sealed record Row(string Name, string State, string Postcode, double Lat, double Lng);

    // two rows of one name this close together (in degrees) are one town
    private const double Together = 0.3;
    // about 20 km, for how much is around a place
    private const double Cell = 0.2;

    private readonly Dictionary<string, Place[]> byName = new(StringComparer.Ordinal);
    private readonly Dictionary<string, HashSet<string>> postcodes = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<Row>> rows = new(StringComparer.Ordinal);
    private readonly string[] names;

    public PlaceBook(IReadOnlyCollection<Row> all)
    {
        var inPostcode = all.GroupBy((r) => r.Postcode, StringComparer.Ordinal).ToDictionary((g) => g.Key, (g) => g.Count(), StringComparer.Ordinal);
        static (int, int) At(Row r) => ((int)Math.Floor(r.Lat / Cell), (int)Math.Floor(r.Lng / Cell));
        var crowd = all.GroupBy(At).ToDictionary((g) => g.Key, (g) => g.Select((r) => r.Name).Distinct(StringComparer.Ordinal).Count());
        int Around(Row r)
        {
            var (a, b) = At(r);
            var n = 0;
            for (var i = -1; i <= 1; i++)
                for (var j = -1; j <= 1; j++) n += crowd.GetValueOrDefault((a + i, b + j));
            return n;
        }
        foreach (var r in all)
        {
            if (!postcodes.TryGetValue(r.Postcode, out var states)) postcodes[r.Postcode] = states = new(StringComparer.Ordinal);
            states.Add(r.State);
            var key = Reader.PlaceKey(r.Name);
            if (!rows.TryGetValue(key, out var list)) rows[key] = list = [];
            list.Add(r);
        }
        foreach (var (key, list) in rows)
        {
            var towns = new List<Row>();
            foreach (var r in list.OrderBy((r) => BoxesOnly(r.Postcode)).ThenByDescending((r) => inPostcode[r.Postcode]).ThenBy((r) => r.Postcode, StringComparer.Ordinal))
                if (!towns.Any((t) => t.State == r.State && Math.Abs(t.Lat - r.Lat) < Together && Math.Abs(t.Lng - r.Lng) < Together)) towns.Add(r);
            byName[key] = [.. towns.Select((r) => new Place(r.Name, r.State, r.Postcode, r.Lat, r.Lng, Around(r))).OrderByDescending((p) => p.Around).ThenBy((p) => p.Label, StringComparer.Ordinal)];
        }
        names = [.. byName.Keys.Order(StringComparer.Ordinal)];
    }

    /// <summary>Postcodes that only post office boxes and big mail users have (Australia Post's ranges): never where a listing is.</summary>
    private static bool BoxesOnly(string postcode) => string.CompareOrdinal(postcode, "0200") >= 0 && string.CompareOrdinal(postcode, "0300") < 0
        || postcode[0] is '1' or '8' or '9' || postcode is ['0', '9', ..] or ['5', '8' or '9', ..] or ['6', '8' or '9', ..] or ['7', '8' or '9', ..];

    /// <summary>The towns called this (Reader.PlaceKey()), the biggest first; in one state only when it's said.</summary>
    public IReadOnlyList<Place> Called(string key, string? state = null) =>
        !byName.TryGetValue(key, out var list) ? [] : state is null ? list : [.. list.Where((p) => p.State == state)];

    /// <summary>The town called this with this postcode, or null.</summary>
    public Place? With(string key, string postcode) =>
        rows.TryGetValue(key, out var list) && list.Find((r) => r.Postcode == postcode) is { } r ? new(r.Name, r.State, r.Postcode, r.Lat, r.Lng, 0) : null;

    /// <summary>Whether it's a postcode, in this state when one's said.</summary>
    public bool Has(string postcode, string? state = null) => postcodes.TryGetValue(postcode, out var states) && (state is null || states.Contains(state));

    /// <summary>The towns whose names start with these letters: the one they spell first, then the biggest.</summary>
    public IEnumerable<Place> Starting(string letters, string? state = null)
    {
        var at = Array.BinarySearch(names, letters, StringComparer.Ordinal);
        var found = new List<(bool Whole, Place Place)>();
        for (var i = at < 0 ? ~at : at; i < names.Length && names[i].StartsWith(letters, StringComparison.Ordinal); i++)
            found.AddRange(byName[names[i]].Where((p) => state is null || p.State == state).Select((p) => (names[i] == letters, p)));
        return found.OrderByDescending((x) => x.Whole).ThenByDescending((x) => x.Place.Around).ThenBy((x) => x.Place.Label, StringComparer.Ordinal).Select((x) => x.Place);
    }
}
