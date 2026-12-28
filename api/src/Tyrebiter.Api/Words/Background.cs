using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A vehicle's background check (migrations 157 and 159; src/lib/background.ts): what a listing form's number plate or VIN has to
/// be, whether what the records are for is the one in the listing, what they say it is, and what's said when an offer
/// being accepted turns something up. The lists and words come from the website (Search/shared.json, "background"), and
/// exported cases hold every rule to its answers.
/// </summary>
public static class Background
{
    public sealed record Limit(int FreshDays, int ShownDays, int PackageTimes, int PackageDays, int Tries, int SaleSeconds, int KeepDays, int NoteMin, int NoteMax);

    private sealed record Lists(string[] Categories, string[] VinOptional, string[] States, Dictionary<string, string> Identity, string[][] SameMakes,
        Dictionary<string, string> Offer, Dictionary<string, string> Said, Limit Limits);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["background"] ?? throw new InvalidOperationException("shared.json has no background: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's background is empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>hasBackground(): anything with a number plate or a VIN.</summary>
    public static bool Has(string? category) => Shared.Categories.Contains(category ?? "");

    /// <summary>BACKGROUND_SAID: what the API says when it can't do what was asked.</summary>
    public static string Said(string key) => Shared.Said[key];

    /// <summary>IDENTITY: a word of what Start a listing asks for, by its key.</summary>
    public static string Identity(string key) => Shared.Identity[key];

    private static string Plain(string? s) => string.Concat((s ?? "").Where(char.IsAsciiLetterOrDigit)).ToUpperInvariant();

    /// <summary>cleanPlate(): a number plate as the records have it, letters and numbers only.</summary>
    public static string CleanPlate(string? s) => Plain(s) is var p && p.Length > 9 ? p[..9] : Plain(s);

    /// <summary>cleanVin(): a VIN or a chassis number, letters and numbers only.</summary>
    public static string CleanVin(string? s) => Plain(s) is var p && p.Length > 20 ? p[..20] : Plain(s);

    /// <summary>vinProblem(): what's wrong with a VIN or chassis number someone gave (nothing given is fine).</summary>
    public static string? VinProblem(string? raw)
    {
        var all = Plain(raw);
        if (all.Length == 0) return null;
        // both always have a number in them ("unknown" is neither)
        if (all.Length is < 5 or > 20 || !all.Any(char.IsAsciiDigit)) return Shared.Identity["badChassis"];
        return all.Length == 17 && all.AsSpan().IndexOfAny('I', 'O', 'Q') >= 0 ? Shared.Identity["badVin"] : null;
    }

    /// <summary>plateProblem(): what's wrong with a number plate someone gave (nothing given is fine).</summary>
    public static string? PlateProblem(string? raw) =>
        Js.Trim(raw ?? "").Length > 0 && Plain(raw).Length is 0 or > 9 ? Shared.Identity["badPlate"] : null;

    /// <summary>identityProblem(): what's wrong with a listing's number plate or VIN. Needed while background checks are on:
    /// a registered vehicle gives its plate, and an unregistered one its VIN (never a trailer, caravan or horse float).</summary>
    public static string? IdentityProblem(string category, string registration, string plate, string plateState, string vin, bool needed)
    {
        if (!Has(category)) return null;
        if (registration == "registered")
        {
            if (PlateProblem(plate) is { } bad) return bad;
            if (needed && CleanPlate(plate).Length == 0) return Shared.Identity["noPlate"];
            if (plateState.Length > 0 && !Shared.States.Contains(plateState)) return Shared.Identity["noState"];
        }
        if (VinProblem(vin) is { } wrong) return wrong;
        return needed && registration == "unregistered" && CleanVin(vin).Length == 0 && !Shared.VinOptional.Contains(category) ? Shared.Identity["noVin"] : null;
    }

    /// <summary>Whether a listing gives what a check is done by: a registered vehicle's plate, or a VIN or chassis number
    /// (background_identity() in the database).</summary>
    public static bool Identified(string registration, string plate, string vin) =>
        (registration == "registered" && CleanPlate(plate).Length > 0) || CleanVin(vin).Length > 0;

    /// <summary>sameMake(): whether two makes are the same one; one that isn't given is no reason to say they aren't.</summary>
    public static bool SameMake(string? a, string? b)
    {
        string x = Plain(a), y = Plain(b);
        if (x.Length == 0 || y.Length == 0 || x == y) return true;
        if (Math.Min(x.Length, y.Length) >= 3 && (x.StartsWith(y, StringComparison.Ordinal) || y.StartsWith(x, StringComparison.Ordinal))) return true;
        return Shared.SameMakes.Any((set) => set.Any((m) => x.StartsWith(m, StringComparison.Ordinal)) && set.Any((m) => y.StartsWith(m, StringComparison.Ordinal)));
    }

    /// <summary>Number(v) || 0.</summary>
    private static double Num(JsonNode? v) => Js.Number(v) is var n && double.IsFinite(n) ? n : 0;

    /// <summary>sameVehicle(): the make, and the year to within two. A trailer, caravan or horse float always is: they're
    /// recorded under all sorts of makes.</summary>
    public static bool SameVehicle(string category, string? make, JsonNode? year, string? theirMake, JsonNode? theirYear)
    {
        if (Shared.VinOptional.Contains(category)) return true;
        if (!SameMake(make, theirMake)) return false;
        double a = Num(year), b = Num(theirYear);
        return a == 0 || b == 0 || Math.Abs(a - b) <= 2;
    }

    /// <summary>recordIs(): what the records say it is ("a 2009 Holden Commodore"), or null.</summary>
    public static string? RecordIs(JsonNode? year, string? make, string? model)
    {
        static string Tidy(string? v) => string.Join(' ', Js.Trim(Words.JsSpaces(v ?? "")).Split(' ').Select((w) =>
            w.Length >= 4 && w.All(char.IsAsciiLetterUpper) ? w[0] + w[1..].ToLowerInvariant() : w));
        var y = Num(year);
        string m = Tidy(make), o = Tidy(model);
        if (m.Length == 0) return null;
        var what = string.Join(' ', new[] { y > 1900 ? Js.NumberToString(y) : "", m, o }.Where((x) => x.Length > 0));
        return $"{(!(y > 1900) && "aeiouAEIOU".Contains(m[0]) ? "an" : "a")} {what}";
    }

    private static readonly string[] Parts = ["stolen", "written", "owing"];

    /// <summary>stoppedLine(): what whoever accepted an offer is told when checking it again turned something up.</summary>
    public static string StoppedLine(string side, IEnumerable<string> news)
    {
        var found = news.ToHashSet();
        var said = Parts.Where(found.Contains).Select((k) => Shared.Offer[k]).ToList();
        var what = said.Count > 1 ? $"{string.Join(", ", said[..^1])} and {said[^1]}" : said.Count == 1 ? said[0] : "";
        return Shared.Offer[side == "seller" ? "stoppedSeller" : "stoppedBuyer"].Replace("{what}", what, StringComparison.Ordinal);
    }
}
