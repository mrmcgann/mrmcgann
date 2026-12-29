using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Writing a listing's description with Claude (register section 92; src/lib/describe.ts), the way the reference site's AI
/// description tool works: what Claude is told and the tool it answers with, what's sent (the listing's details, what the
/// seller picked, their notes and what they've written so far: never who they are, where it is or what it costs), how
/// its answer is tidied and checked as List an item checks a description, and what the API says. Everything comes from
/// shared.json "describe" (api/tools/export-shared.mjs), and exported cases hold these to the website's. Never retyped.
/// </summary>
public static partial class Describe
{
    /// <summary>DESCRIBE_LIMITS: how much and how often.</summary>
    public sealed record Limit(int Tags, int Notes, int Written, int Fact, int Chars, int Min, int Hour, int Day, int Site, int Seconds, int Tokens);

    /// <summary>One thing the seller can pick, and the categories it's for (none: every one).</summary>
    public sealed record Tag(string Key, string Label, string[]? Cats);

    /// <summary>A group of them; <c>One</c> takes one at most.</summary>
    public sealed record Group(string Key, string Label, bool One, Tag[] Tags);

    private sealed record Category(string Label, Dictionary<string, string> Kinds);

    private sealed record Sent(string Details, string Picked, string Nothing, string None);

    private sealed record Lists(string System, JsonObject Tool, string ToolName, string Ask, Sent Sent, Limit Limits, Dictionary<string, string> Facts,
        Dictionary<string, Category> Categories, Dictionary<string, string> Transmissions, Group[] Groups, Dictionary<string, string> Again,
        Dictionary<string, string> Said);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();
    private static readonly CultureInfo Au = CultureInfo.GetCultureInfo("en-AU");

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["describe"] ?? throw new InvalidOperationException("shared.json has no describe: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's describe is empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>describeSystem(): what Claude is told.</summary>
    public static string System => Shared.System;

    /// <summary>describeTool(): the tool Claude answers with, a copy each time.</summary>
    public static JsonObject Tool => (JsonObject)Shared.Tool.DeepClone();

    public static string ToolName => Shared.ToolName;

    /// <summary>DESCRIBE_SAID: what the API says, by its key.</summary>
    public static string Said(string key) => Shared.Said.TryGetValue(key, out var s) ? s : key;

    /// <summary>DESCRIBE_AGAIN: what's added when a description broke one of List an item's rules.</summary>
    public static string Again(string key) => Shared.Again.TryGetValue(key, out var s) ? s : key;

    private static bool IsCategory(string category) => Shared.Categories.ContainsKey(category);

    /// <summary>describeTagsFor(): what a category's seller can pick, by group (none for a category not sold here).</summary>
    public static IReadOnlyList<Group> TagsFor(string category) => !IsCategory(category) ? []
        : [.. Shared.Groups.Select((g) => g with { Tags = [.. g.Tags.Where((t) => t.Cats is null || t.Cats.Contains(category))] }).Where((g) => g.Tags.Length > 0)];

    /// <summary>describeTagLabels(): the words of what they picked, in the panel's order, the first condition only; null
    /// when there are more than the limit.</summary>
    public static List<string>? TagLabels(string category, IEnumerable<JsonNode?> keys)
    {
        var want = keys.OfType<JsonValue>().Where((k) => k.GetValueKind() == JsonValueKind.String).Select((k) => k.GetValue<string>()).ToHashSet(StringComparer.Ordinal);
        var outList = new List<string>();
        foreach (var g in TagsFor(category))
        {
            var picked = g.Tags.Where((t) => want.Contains(t.Key));
            outList.AddRange((g.One ? picked.Take(1) : picked).Select((t) => t.Label));
        }
        return outList.Count > Limits.Tags ? null : outList;
    }

    private static readonly Regex JsSpaces = JsRegex.Create(@"\s+");

    /// <summary>describeFacts(): the listing's details as they're sent, each with its name, its category's fields in order.</summary>
    public static List<(string Label, string Value)> Facts(ListItem.Form f)
    {
        var category = f.S("category");
        if (!Shared.Categories.TryGetValue(category, out var c)) return [];
        var parts = ListItem.IsParts(category);
        var own = ListItem.OwnBrand(category);
        var F = Shared.Facts;
        var list = new List<(string, string)>();
        void Add(string label, string? v)
        {
            var s = Js.Trim(JsSpaces.Replace(v ?? "", " "));
            if (s.Length > 0) list.Add((label, s.Length > Limits.Fact ? s[..Limits.Fact] : s));
        }
        static string Grouped(double n) => n.ToString("N0", Au);
        Add(F["category"], c.Label);
        Add(F["kind"], c.Kinds.TryGetValue(f.S("kind"), out var kind) ? kind : "");
        foreach (var k in ListItem.DetailFields(category))
        {
            switch (k)
            {
                case "condition": Add(F["condition"], f.S("condition") switch { "new" => "New", "demo" => "Demonstrator", "used" => "Used", _ => "" }); break;
                case "make": Add(own ? F["brand"] : parts ? F["suitsMake"] : F["make"], f.S("make")); break;
                case "model": Add(parts && !own ? F["suitsModel"] : F["model"], f.S("model")); break;
                case "variant": Add(parts ? F["size"] : F["variant"], f.S("variant")); break;
                case "year":
                    var y = ListItem.Whole(f.S("year"));
                    Add(F["year"], y is { } yy && yy >= 1900 ? Js.NumberToString(yy) : "");
                    break;
                case "odometer": Add(F["odometer"], ListItem.Whole(f.S("odometer")) is { } km ? $"{Grouped(km)} km" : ""); break;
                case "hours": Add(F["hours"], ListItem.Whole(f.S("hours")) is { } h ? $"{Grouped(h)} hours" : ""); break;
                case "transmission": Add(F["transmission"], Shared.Transmissions.TryGetValue(f.S("transmission"), out var t) ? t : ""); break;
                case "fuel": Add(F["fuel"], f.S("fuel")); break;
                case "engine_cc": Add(F["engine_cc"], ListItem.Whole(f.S("engine_cc")) is { } cc ? $"{Grouped(cc)} cc" : ""); break;
                case "gvm_kg": Add(F["gvm_kg"], ListItem.Whole(f.S("gvm_kg")) is { } kg ? $"{Grouped(kg)} kg" : ""); break;
                case "berths": Add(F["berths"], ListItem.Whole(f.S("berths")) is { } b ? Js.NumberToString(b) : ""); break;
                case "length_m": Add(F["length_m"], ListItem.Num(f.S("length_m")) is { } m ? $"{Js.NumberToString(m)} m" : ""); break;
                case "colour": Add(F["colour"], f.S("colour")); break;
                case "lams": Add(F["lams"], f.S("lams") switch { "yes" => "Yes", "no" => "No", _ => "" }); break;
                case "registration": Add(F["registration"], f.S("registration") switch { "registered" => "Registered", "unregistered" => "Not registered", _ => "" }); break;
            }
        }
        Add(F["title"], f.S("title"));
        Add(F["subtitle"], f.S("subtitle"));
        return list;
    }

    [GeneratedRegex("\r\n?")]
    private static partial Regex Returns();

    [GeneratedRegex(@"[\u0000-\u0008\u000b-\u001f\u007f]")]
    private static partial Regex Controls();

    [GeneratedRegex(@"\n{3,}")]
    private static partial Regex Gaps();

    /// <summary>describeText(): the seller's own words as they're sent: no control characters, "&lt;" and "&gt;" as "‹" and
    /// "›", no more than one empty line together, at most <paramref name="max"/> long.</summary>
    public static string Text(string? s, int max)
    {
        var t = Js.Trim(Gaps().Replace(Controls().Replace(Returns().Replace(s ?? "", "\n"), "").Replace('<', '‹').Replace('>', '›'), "\n\n"));
        return t.Length > max ? Js.Trim(t[..max]) : t;
    }

    /// <summary>describeAsk(): what's sent: the details, what they picked, their notes, and what they've written so far.</summary>
    public static string Ask(ListItem.Form f, IReadOnlyList<string> tags, string notes, string written)
    {
        var facts = string.Join("\n", Facts(f).Select((x) => $"- {x.Label}: {Text(x.Value, Limits.Fact)}"));
        var n = Text(notes, Limits.Notes);
        var w = Text(written, Limits.Written);
        var parts = new List<string>
        {
            $"{Shared.Sent.Details}\n{facts}",
            tags.Count > 0 ? Shared.Sent.Picked.Replace("{tags}", string.Join("; ", tags), StringComparison.Ordinal) : Shared.Sent.Nothing,
            $"<notes>\n{(n.Length > 0 ? n : Shared.Sent.None)}\n</notes>",
        };
        if (w.Length > 0) parts.Add($"<written>\n{w}\n</written>");
        parts.Add(Shared.Ask);
        return string.Join("\n\n", parts);
    }

    /// <summary>describeClean(): Claude's description, tidied: its own line breaks, no headings or bold, "- " lists, no
    /// more than one empty line together, at most the limit.</summary>
    public static string Clean(JsonNode? node)
    {
        if (node is not JsonValue v || v.GetValueKind() != JsonValueKind.String) return "";
        var lines = Returns().Replace(v.GetValue<string>(), "\n").Split('\n').Select((line) =>
        {
            var l = line.Replace("**", "", StringComparison.Ordinal);
            var t = Js.TrimStart(l);
            if (t.StartsWith('#'))
            {
                var i = 0;
                while (i < t.Length && t[i] == '#') i++;
                l = Js.TrimStart(t[i..]);
            }
            else if (t.StartsWith("• ", StringComparison.Ordinal) || t.StartsWith("* ", StringComparison.Ordinal)) l = $"- {Js.TrimStart(t[2..])}";
            return Js.TrimEnd(l);
        });
        var outText = Js.Trim(Gaps().Replace(string.Join("\n", lines), "\n\n"));
        return outText.Length > Limits.Chars ? Js.TrimEnd(outText[..Limits.Chars]) : outText;
    }

    /// <summary>describeDraftProblem(): why a description written for a listing can't be used as it is.</summary>
    public static string? DraftProblem(string s, bool business)
    {
        if (Js.Trim(s).Length < Limits.Min) return "short";
        if (Words.HasContactDetails(s)) return "contact";
        if (business && ListItem.ExcludesRights(s)) return "rights";
        return null;
    }

    /// <summary>describeProblem(): why the panel can't ask yet (one of DESCRIBE_SAID's keys), or null.</summary>
    public static string? Problem(ListItem.Form f, IEnumerable<JsonNode?> keys, string notes)
    {
        if (!IsCategory(f.S("category")) || Js.Trim(f.S("title")).Length < 5) return "details";
        if (TagLabels(f.S("category"), keys) is null) return "tags";
        if (notes.Length > Limits.Notes) return "notes";
        if (Words.HasContactDetails(notes)) return "contact";
        if (Words.HasContactDetails(f.S("description"))) return "contactWritten";
        return null;
    }
}

/// <summary>The price guide's limits (src/lib/priceGuide.ts, migration 143), from shared.json "priceGuide".</summary>
public static class PriceGuideWords
{
    public sealed record Limit(int Least, int Days, int YearsNear, int YearsWide, double KmShare, int Words, int Hour);

    private sealed record Lists(Limit Limits, Dictionary<string, string> Said);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["priceGuide"] ?? throw new InvalidOperationException("shared.json has no priceGuide: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's priceGuide is empty");
    }

    public static Limit Limits => Shared.Limits;

    /// <summary>What the API says of its own ("many": too many in an hour).</summary>
    public static string Said(string key) => Shared.Said.TryGetValue(key, out var s) ? s : key;
}
