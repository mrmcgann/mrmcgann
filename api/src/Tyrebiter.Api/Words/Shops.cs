using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A business's own online shop (migration 139; src/lib/shopWords.ts): its limits, what the connection reads and does in
/// each shop, a shop's address as the website reads it, and what the API says, from shared.json "shops"
/// (api/tools/export-shared.mjs). Never retyped here.
/// </summary>
public static partial class Shops
{
    public sealed record Limit(int Items, int Title, int Body, int Photos, int AdjustMin, int AdjustMax, int Map, int SyncMinutes, int StaleHours,
        int StateMinutes, int OrderTries, int KeepDays, int OrdersDays, int ChecksAnHour, int Page);

    public sealed record ShopifyLists(string Version, string[] Scopes, string[] Topics, string Domain);

    public sealed record WooLists(string Version, string[] Topics);

    private sealed record Lists(Limit Limits, ShopifyLists Shopify, WooLists Woo, Dictionary<string, JsonElement> Said);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["shops"] ?? throw new InvalidOperationException("shared.json has no shops: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's shops are empty");
    }

    public static Limit Limits => Shared.Limits;

    public static ShopifyLists Shopify => Shared.Shopify;

    public static WooLists Woo => Shared.Woo;

    /// <summary>SHOP_SAID: a word by its key ("badShopify"), or by its path ("why.unreachable"), with {ref} filled in.</summary>
    public static string Said(string key, string? reference = null)
    {
        var parts = key.Split('.', 2);
        if (!Shared.Said.TryGetValue(parts[0], out var e)) return key;
        if (parts.Length > 1) e = e.ValueKind == JsonValueKind.Object && e.TryGetProperty(parts[1], out var inner) ? inner : default;
        var w = e.ValueKind == JsonValueKind.String ? e.GetString()! : key;
        return reference is null ? w : w.Replace("{ref}", reference, StringComparison.Ordinal);
    }

    /// <summary>
    /// shopDomain(): a Shopify shop's address as Shopify gives it (name.myshopify.com), from what a business typed: its
    /// name, that address, a link to it or its admin ("admin.shopify.com/store/name"). Null for anything else.
    /// </summary>
    public static string? ShopifyDomain(string? input)
    {
        var s = Js.Trim(input ?? "");
        // printable ASCII only (a shop's address never has anything else), so every reader reads it the same
        if (s.Length is 0 or > 200 || s.Any(c => c is < '!' or > '~')) return null;
        s = s.ToLowerInvariant();
        s = Scheme().Replace(s, "");
        if (Admin().Match(s) is { Success: true } admin) return $"{admin.Groups[1].Value}.myshopify.com";
        s = AfterHost().Replace(s, "");
        if (!s.Contains('.', StringComparison.Ordinal)) s = $"{s}.myshopify.com";
        return Regex.IsMatch(s, Shopify.Domain, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)) && s.Length <= 100 ? s : null;
    }

    /// <summary>
    /// wooAddress(): a WooCommerce shop's address as a business typed it: https, a host name with a dot (never a number),
    /// the standard port, no user name; its folder kept, less its admin pages. Null for anything else. An http:// address
    /// is asked for as https. Read as JavaScript's URL reads it (Words/WebUrl.cs).
    /// </summary>
    public static string? WooAddress(string? input)
    {
        var s = Js.Trim(input ?? "");
        if (s.Length is 0 or > 200 || s.Any(c => c is < '!' or > '~')) return null;
        if (!HasScheme().IsMatch(s)) s = $"https://{s}";
        if (WebUrl.Parse(s) is not { } u) return null;
        if (u.Scheme is not ("https" or "http")) return null;
        if (u.Username.Length > 0 || u.Password.Length > 0 || u.Port is not null) return null;
        var host = u.Hostname.ToLowerInvariant();
        if (!host.Contains('.', StringComparison.Ordinal) || Digits().IsMatch(host) || host.StartsWith('[') || Inside().IsMatch(host)) return null;
        var path = Slashes().Replace(AdminPath().Replace(u.Pathname, ""), "");
        if (!PathOk().IsMatch(path) || path.Length > 100) return null;
        return $"https://{host}{path}";
    }

    /// <summary>A price as the shops write one ("59.95"), as a number: invariant, never negative.</summary>
    public static decimal? Price(JsonNode? n) =>
        n is JsonValue v && decimal.TryParse(Js.String(v), NumberStyles.Number, CultureInfo.InvariantCulture, out var d) && d >= 0 ? d : null;

    [GeneratedRegex("^https?://")]
    private static partial Regex Scheme();

    [GeneratedRegex("^admin\\.shopify\\.com/store/([a-z0-9][a-z0-9-]*)")]
    private static partial Regex Admin();

    [GeneratedRegex("[/?#].*$")]
    private static partial Regex AfterHost();

    [GeneratedRegex("^[a-z][a-z0-9+.-]*://", RegexOptions.IgnoreCase)]
    private static partial Regex HasScheme();

    [GeneratedRegex("^[0-9.]+$")]
    private static partial Regex Digits();

    [GeneratedRegex("\\.(internal|local|localhost)$")]
    private static partial Regex Inside();

    [GeneratedRegex("/(wp-admin|wp-login\\.php)(/.*)?$", RegexOptions.IgnoreCase)]
    private static partial Regex AdminPath();

    [GeneratedRegex("/+$")]
    private static partial Regex Slashes();

    [GeneratedRegex("^(/[A-Za-z0-9._~%-]+)*$")]
    private static partial Regex PathOk();
}
