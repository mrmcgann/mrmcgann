using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Monthly invoicing for businesses (migration 82; src/lib/billing.ts): what the API says to the business, each charge's
/// line, how an account pays in words, and the monthly invoice's words (with their blanks: {day}, {method} …), from
/// shared.json "billing" (api/tools/export-shared.mjs). The lines are held to the website's by exported cases.
/// </summary>
public static partial class Billing
{
    private sealed record Lists(JsonObject Said, JsonObject Page, JsonObject Invoice, Dictionary<string, string> Brands);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["billing"] ?? throw new InvalidOperationException("shared.json has no billing: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's billing is empty");
    }

    private static string Word(JsonObject words, string key, params (string Name, string Value)[] fill)
    {
        var text = words[key] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : key;
        foreach (var (name, value) in fill) text = text.Replace("{" + name + "}", value, StringComparison.Ordinal);
        return text;
    }

    /// <summary>BILLING_SAID: what the API says back to the business.</summary>
    public static string Said(string key) => Word(Shared.Said, key);

    /// <summary>INVOICING_PAGE's words the API says.</summary>
    public static string Page(string key) => Word(Shared.Page, key);

    /// <summary>ACCOUNT_INVOICE: the monthly invoice's words, blanks filled.</summary>
    public static string Invoice(string key, params (string Name, string Value)[] fill) => Word(Shared.Invoice, key, fill);

    /// <summary>invoiceNumber(): "INV-00012".</summary>
    public static string Number(JsonNode? id) => $"INV-{Js.String(id).PadLeft(5, '0')}";

    private static string Brand(string? brand) => Shared.Brands.TryGetValue((brand ?? "").ToLowerInvariant(), out var b) ? b : "card";

    /// <summary>methodLabel(): "Bank account ending 3456", "Visa ending 4242".</summary>
    public static string MethodLabel(string? payBy, string? brand, string? last4)
    {
        var end = string.IsNullOrEmpty(last4) ? "" : $" ending {last4}";
        if (payBy == "direct_debit") return $"Bank account{end}";
        if (payBy == "card") { var b = Brand(brand); return $"{(b == "card" ? "Card" : b)}{end}"; }
        return "";
    }

    /// <summary>methodWords(): "your bank account ending 3456", "your Visa ending 4242".</summary>
    public static string MethodWords(string? payBy, string? brand, string? last4)
    {
        var end = string.IsNullOrEmpty(last4) ? "" : $" ending {last4}";
        return payBy switch
        {
            "direct_debit" => $"your bank account{end}",
            "card" => $"your {Brand(brand)}{end}",
            _ => "your account",
        };
    }

    private static readonly string[] Months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    [GeneratedRegex(@"^(\d{4})-(\d{2})-(\d{2})$")]
    private static partial Regex DayShape();

    /// <summary>billingDate(): a day the database keeps (YYYY-MM-DD) as "20 April 2027", or "Tuesday 20 April 2027"; "" for one that isn't.</summary>
    public static string Date(string? day, bool weekday = false)
    {
        var s = day ?? "";
        var m = DayShape().Match(s.Length > 10 ? s[..10] : s);
        // JavaScript's Date.UTC() reads the years 0 to 99 as 1900 to 1999, so the website has no day for them either
        if (!m.Success || !DateOnly.TryParseExact(m.Value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) || d.Year < 100) return "";
        return $"{(weekday ? $"{d.DayOfWeek} " : "")}{d.Day} {Months[d.Month - 1]} {d.Year}";
    }

    private static string? Str(JsonNode? n) => n is null ? null : Js.String(n) is { Length: > 0 } s ? s : null;

    private static string StoreWhat(JsonNode? plan) => plan?["plan"] is JsonValue p && Dealers.IsTier(Js.String(p))
        ? $"{Dealers.Name(Js.String(p))} dealer package, {Js.NumberToString(Js.Number(plan["limit"]) is var l && double.IsFinite(l) ? l : 0)} listings"
        : "Store page";

    /// <summary>chargeLine(): what a charge was for, in a line.</summary>
    public static string ChargeLine(JsonObject? c)
    {
        var x = c ?? [];
        var lot = x["lot_id"];
        var listing = $"{Str(x["title"]) ?? "a listing"}{(Js.Truthy(lot) ? $" (Listing #{Js.String(lot)})" : "")}";
        var store = Str(x["store"]) is { } st ? $", {st}" : "";
        var plan = x["plan"] as JsonObject ?? [];
        return (x["kind"] as JsonValue)?.GetValueKind() == JsonValueKind.String ? (string)x["kind"]! switch
        {
            "listing" => $"Listing: {Plans.Name(plan)}, {listing}",
            "upgrade" => $"Listing upgrade to {Plans.Name(plan)}, {listing}",
            "raised" => $"Listing: {Plans.Name(plan)} in a higher price band, {listing}",
            "success_fee" => $"Success fee: {listing}",
            // another background check, or a vehicle history report (migration 159): its note says which, and what it's for
            "service" => Str(x["note"]) ?? (Str(x["title"]) is { } what ? (Js.Truthy(lot) ? $"Vehicle check or report: {what}" : what) : "Vehicle check or report"),
            "store" => $"{StoreWhat(x["plan"])}: one month{(Str(x["start"]) is { } s ? $" from {Paper.Day(s)}" : "")}{store}",
            "store_part" => $"{StoreWhat(x["plan"])}: the rest of the month{(Str(x["end"]) is { } e ? $" to {Paper.Day(e)}" : "")}{store}",
            "store_setup" => $"Store setup (once){store}",
            "credit" => $"Given back: {ChargeLine(x["of"] is JsonObject of && (string?)of["kind"] != "credit" ? of : new JsonObject { ["kind"] = "" })}{(Str(x["note"]) is { } n ? $" ({n})" : "")}",
            _ => "Fee",
        } : "Fee";
    }
}
