using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A member's enquiry to a partner (src/lib/partners.ts): the kinds, what each may carry to the partner, and the exact
/// words they agree to (consentText). The lists are the website's own (Search/shared.json, "partners"); exported cases
/// hold the consent words to the website's.
/// </summary>
public static class PartnerWords
{
    private static readonly JsonNode Shared = Load();

    private static JsonNode Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["partners"] ?? throw new InvalidOperationException("shared.json has no partners: run api/tools/export-shared.mjs");
    }

    public static readonly string[] Kinds = Shared["kinds"]!.AsArray().Select((x) => (string)x!).ToArray();

    /// <summary>LEAD_FIELDS: what each kind of enquiry may carry to the partner, in order.</summary>
    public static readonly Dictionary<string, string[]> Fields =
        Shared["fields"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => kv.Value!.AsArray().Select((x) => (string)x!).ToArray(), StringComparer.Ordinal);

    /// <summary>KIND_NOUN: what the enquiry is about ("finance", "an insurance quote", …).</summary>
    public static readonly Dictionary<string, string> KindNoun =
        Shared["kindNoun"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!, StringComparer.Ordinal);

    private static string Text(JsonNode? n) => n is null ? "" : Js.String(n);

    /// <summary>partnersFor() in src/lib/beforeYouBuy.ts (migration 160): the partners of a kind to book with that cover a state and a
    /// kind of listing, in the order given. One that gives neither works everywhere, on any; a state or category that isn't
    /// known rules nobody out.</summary>
    public static IEnumerable<JsonObject> For(JsonArray partners, string kind, string? state, string? category)
    {
        ArgumentNullException.ThrowIfNull(partners);
        static bool Covers(JsonNode? list, string? one) => list is not JsonArray { Count: > 0 } a || string.IsNullOrEmpty(one) || a.Any((x) => x is not null && Js.String(x) == one);
        return partners.OfType<JsonObject>().Where((p) => Text(p["kind"]) == kind && (p["active"] as JsonValue)?.GetValueKind() != JsonValueKind.False
            && Js.Truthy(p["referral_url"]) && Covers(p["states"], state?.ToUpperInvariant()) && Covers(p["categories"], category));
    }

    /// <summary>consentText(): what the member agrees to before their details go to the partner (saved with the enquiry).</summary>
    public static string ConsentText(JsonObject partner, bool withVehicle)
    {
        var name = Text(partner["name"]);
        var kind = Text(partner["kind"]);
        var who = Js.Truthy(partner["licence"]) ? $"{name} ({Text(partner["licence"])})" : name;
        var fee = "";
        if (Js.Truthy(partner["commission_note"]))
        {
            var note = Js.TrimEnd(Text(partner["commission_note"]));
            if (note.Length > 0 && note[^1] != '.') note += ".";
            fee = " " + note;
        }
        var extra = kind switch
        {
            "finance" => ", the loan amount, deposit, term and balloon I've entered",
            "insurance" => ", the cover I've chosen",
            "transport" => ", any notes I add, and the suburb the vehicle is collected from",
            "warranty" => ", the vehicle's odometer reading and any notes I add",
            _ => ", any notes I add, and the vehicle's location",
        };
        var pc = kind == "transport" ? "the postcode I want it delivered to" : "postcode";
        var what = $"my name, mobile, email, {pc}{(withVehicle ? ", the item I'm looking at" : "")}{extra}";
        return $"I agree that Tyrebiter can share {what} with {who} so they can contact me by phone, SMS and email about {KindNoun.GetValueOrDefault(kind, "undefined")}.{fee} {name}'s privacy policy applies to what they do with my details.";
    }
}
