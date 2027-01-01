using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>A product (or one of its options) as it's kept (shop_items_save()).</summary>
public sealed record ShopProduct(string Product, string Variant, string? Inventory, string? Sku, string Title, string? Options, string? Body,
    decimal? Price, bool Tracked, int? Stock, List<string> Photos, string? Url, string? Type, bool Active)
{
    public JsonObject ToJson() => new()
    {
        ["product"] = Product, ["variant"] = Variant, ["inventory"] = Inventory, ["sku"] = Sku, ["title"] = Title, ["options"] = Options, ["body"] = Body,
        ["price"] = Price is { } p ? JsonValue.Create(p) : null, ["tracked"] = Tracked, ["stock"] = Stock,
        ["photos"] = new JsonArray(Photos.Select((x) => (JsonNode?)x).ToArray()), ["url"] = Url, ["type"] = Type, ["active"] = Active,
    };
}

/// <summary>How a call to a shop went: fine, no answer (or one we couldn't use), its access refused, or asked to slow down.</summary>
public enum ShopFail { None, Unreachable, Refused, Throttled }

/// <summary>
/// What a read of a shop's products came to: the products (each option its own), where the next page starts (null: the
/// last), and why it stopped if it did; a read of products by their ids says which it read whole and which it hasn't got.
/// </summary>
public sealed record ShopRead(List<ShopProduct> Items, string? Next, ShopFail Fail = ShopFail.None, string? Why = null, List<string>? Whole = null,
    List<string>? Gone = null, string? Name = null, string? Currency = null);

/// <summary>What sending (or cancelling) a sale's order came to: its order in the shop, or why not.</summary>
public sealed record ShopOrderResult(bool Ok, string? Id = null, string? Number = null, string? Problem = null, ShopFail Fail = ShopFail.None);

/// <summary>A connected shop: its products, read a page at a time or by their ids, and the orders each sale sends it.</summary>
public interface IShopPlatform
{
    Task<ShopRead> ReadAsync(string? cursor, CancellationToken ct);
    Task<ShopRead> RefetchAsync(IReadOnlyList<string> products, CancellationToken ct);
    Task<ShopOrderResult> SendOrderAsync(JsonObject order, CancellationToken ct);
    Task<ShopOrderResult> CancelOrderAsync(JsonObject order, CancellationToken ct);
}

/// <summary>The pieces both shops share: their JSON, ids, text and money as they write them.</summary>
public static partial class ShopKit
{
    public static JsonNode? Parse(string? body)
    {
        if (string.IsNullOrWhiteSpace(body)) return null;
        try
        {
            return JsonNode.Parse(body);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>Text as the shop gave it, or null (never "null" for none).</summary>
    public static string? S(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;

    /// <summary>An id as the shop gave it (a whole number, as text or a number): digits only, or null.</summary>
    public static string? Id(JsonNode? n)
    {
        var s = n is JsonValue v ? v.GetValueKind() switch
        {
            JsonValueKind.String => v.GetValue<string>(),
            JsonValueKind.Number => v.ToJsonString(),
            _ => null,
        } : null;
        return s is { Length: > 0 and <= 30 } && s.All(char.IsAsciiDigit) ? s : null;
    }

    /// <summary>A whole number the shop gave (its stock), or null.</summary>
    public static int? Whole(JsonNode? n) =>
        n is JsonValue v && v.GetValueKind() == JsonValueKind.Number && v.TryGetValue<double>(out var d) && double.IsFinite(d)
            ? (int)Math.Clamp(Math.Truncate(d), -1_000_000_000, 1_000_000_000) : null;

    public static string Money(decimal d) => d.ToString("0.00", CultureInfo.InvariantCulture);

    /// <summary>Up to <paramref name="max"/> characters of text, spaces tidied; null for none.</summary>
    public static string? Line(string? s, int max)
    {
        var t = Spaces().Replace(WebUtility.HtmlDecode(s ?? ""), " ").Trim();
        return t.Length == 0 ? null : t.Length <= max ? t : t[..max];
    }

    /// <summary>
    /// A product's description as text: its paragraphs, line breaks and list items kept as lines; scripts, styles and every
    /// other tag taken out; what's escaped written out; at most 20,000 characters.
    /// </summary>
    public static string? Plain(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return null;
        // (a shop's pages are the shop's own to write, and one that goes on for ever isn't read for ever)
        var s = Visible(html.Length > HtmlMax ? html[..HtmlMax] : html);
        s = Breaks().Replace(s, "\n");
        s = Items().Replace(s, "\n• ");
        s = Tags().Replace(s, " ");
        s = WebUtility.HtmlDecode(s).Replace('\u00a0', ' ');
        var lines = s.Split('\n').Select((l) => Spaces().Replace(l, " ").Trim());
        var text = Gaps().Replace(string.Join('\n', lines), "\n\n").Trim();
        if (text.Length == 0) return null;
        return text.Length <= 20000 ? text : text[..20000];
    }

    /// <summary>The most of a description that's read: we keep 20,000 characters of its words.</summary>
    private const int HtmlMax = 400_000;

    /// <summary>
    /// Scripts, styles and what's only for a browser without them taken out, with everything in them: read once through, however many there
    /// are. After one that's never closed there's nothing to see, as in a browser.
    /// </summary>
    private static string Visible(string html)
    {
        var kept = new StringBuilder(html.Length);
        var at = 0;
        while (Hidden().Match(html, at) is { Success: true } open)
        {
            kept.Append(html, at, open.Index - at).Append(' ');
            var close = html.IndexOf($"</{open.Groups[1].Value}", open.Index + open.Length, StringComparison.OrdinalIgnoreCase);
            var end = close < 0 ? -1 : html.IndexOf('>', close);
            if (end < 0) return kept.ToString();
            at = end + 1;
        }
        return kept.Append(html, at, html.Length - at).ToString();
    }

    /// <summary>Photos as the shop gave them: https only, each once, up to 20.</summary>
    public static List<string> Photos(IEnumerable<string?> urls) =>
        urls.OfType<string>().Select((u) => u.Trim()).Where((u) => u.StartsWith("https://", StringComparison.Ordinal) && u.Length <= 2000)
            .Distinct(StringComparer.Ordinal).Take(Shops.Limits.Photos).ToList();

    /// <summary>The words of an error a shop answered with (its own message), at most 200 characters.</summary>
    public static string? Said(string? body)
    {
        var n = Parse(body);
        var m = S(n?["message"]) ?? S(n?["errors"]) ?? S(n?["error_description"]) ?? S(n?["error"]);
        return Line(m, 200);
    }

    public static string Hex(byte[] b) => Convert.ToHexStringLower(b);

    public static bool SameText(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    [GeneratedRegex("<(script|style|noscript)\\b", RegexOptions.IgnoreCase)]
    private static partial Regex Hidden();

    [GeneratedRegex("<\\s*(br|/p|/div|/h[1-6]|/tr|/ul|/ol|hr)\\b[^<>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex Breaks();

    [GeneratedRegex("<\\s*li\\b[^<>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex Items();

    [GeneratedRegex("<[^<>]*>")]
    private static partial Regex Tags();

    [GeneratedRegex("[ \\t\\r\\f\\v]+")]
    private static partial Regex Spaces();

    [GeneratedRegex("\\n{3,}")]
    private static partial Regex Gaps();

    // -----------------------------------------------------------------------------------------------------------------
    // A sale as the shop takes it (shop_orders_due()'s order): the product and how many at its price, how it's getting to
    // the buyer and what that costs, who the buyer is, and our reference. Waiting for payment: the buyer pays the business.
    // -----------------------------------------------------------------------------------------------------------------

    public static string Note(JsonObject o) => Shops.Said("orderNote", S(o["ref"]) ?? "");

    /// <summary>The name on the address, as first and last names (the buyer's own when it has none).</summary>
    private static (string First, string Last) Names(JsonObject o)
    {
        var name = Line(S(o["ship_to"]?["name"]), 120);
        if (name is not null)
        {
            var parts = name.Split(' ');
            return parts.Length == 1 ? ("", parts[0]) : (string.Join(' ', parts[..^1]), parts[^1]);
        }
        return (Line(S(o["buyer"]?["first"]), 60) ?? "", Line(S(o["buyer"]?["last"]), 60) ?? "");
    }

    /// <summary>Whether it's sent (and so has an address), and its shipping's name and cost; a pick-up's name.</summary>
    private static (bool Sent, string Label, decimal Cost) Delivery(JsonObject o)
    {
        var kind = S(o["delivery"]?["kind"]) ?? "pickup";
        var cost = o["shipping"] is JsonValue c && c.TryGetValue<decimal>(out var d) ? d : 0m;
        var sent = kind is "free" or "ship" or "combine" or "later" && o["ship_to"] is JsonObject;
        var label = Line(S(o["delivery"]?["label"]), 120) ?? (sent ? "Shipping" : Shops.Said("shippingPickUp"));
        return (sent, label, sent ? cost : 0m);
    }

    private static decimal Unit(JsonObject o) => o["unit_price"] is JsonValue u && u.TryGetValue<decimal>(out var d) ? d : 0m;

    /// <summary>Shopify's orderCreate: its variables.</summary>
    public static JsonObject ShopifyOrder(JsonObject o)
    {
        var (first, last) = Names(o);
        var (sent, label, cost) = Delivery(o);
        var qty = (int)Js.Number(o["quantity"]);
        static JsonObject Price(decimal d) => new() { ["shopMoney"] = new JsonObject { ["amount"] = Money(d), ["currencyCode"] = "AUD" } };
        var order = new JsonObject
        {
            ["currency"] = "AUD",
            ["financialStatus"] = "PENDING",
            ["taxesIncluded"] = true,
            ["buyerAcceptsMarketing"] = false,
            ["note"] = Note(o),
            ["tags"] = new JsonArray(Shops.Said("orderTag")),
            ["sourceIdentifier"] = S(o["ref"]),
            ["lineItems"] = new JsonArray(new JsonObject
            {
                ["variantId"] = $"gid://shopify/ProductVariant/{S(o["variant"])}", ["quantity"] = qty, ["priceSet"] = Price(Unit(o)),
            }),
            ["shippingLines"] = new JsonArray(new JsonObject { ["title"] = label, ["code"] = sent ? "tyrebiter" : "pickup", ["priceSet"] = Price(cost) }),
        };
        if (S(o["buyer"]?["email"]) is { Length: > 0 } email) order["email"] = email;
        if (S(o["buyer"]?["mobile"]) is { Length: > 0 } mobile) order["phone"] = mobile;
        if (sent && o["ship_to"] is JsonObject to)
            order["shippingAddress"] = new JsonObject
            {
                ["firstName"] = first, ["lastName"] = last, ["address1"] = Line(S(to["line1"]), 120), ["address2"] = Line(S(to["line2"]), 120),
                ["city"] = Line(S(to["suburb"]), 80), ["provinceCode"] = S(to["state"]), ["zip"] = S(to["postcode"]), ["countryCode"] = "AU",
                ["phone"] = S(o["buyer"]?["mobile"]),
            };
        return new JsonObject
        {
            ["order"] = order,
            ["options"] = new JsonObject { ["inventoryBehaviour"] = "DECREMENT_IGNORING_POLICY", ["sendReceipt"] = false, ["sendFulfillmentReceipt"] = false },
        };
    }

    /// <summary>
    /// WooCommerce's order: on hold (waiting for payment, which takes its stock), never paid by us. The buyer's email goes
    /// in its notes for the business, not its billing address, so WooCommerce doesn't email the buyer itself.
    /// </summary>
    public static JsonObject WooOrder(JsonObject o)
    {
        var (first, last) = Names(o);
        var (sent, label, cost) = Delivery(o);
        var qty = (int)Js.Number(o["quantity"]);
        var line = new JsonObject
        {
            ["product_id"] = long.Parse(S(o["product"]) ?? "0", CultureInfo.InvariantCulture), ["quantity"] = qty,
            ["subtotal"] = Money(Unit(o) * qty), ["total"] = Money(Unit(o) * qty),
        };
        if (S(o["variant"]) is { Length: > 0 } v && long.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out var variation)) line["variation_id"] = variation;
        var billing = new JsonObject { ["first_name"] = first, ["last_name"] = last, ["phone"] = S(o["buyer"]?["mobile"]) ?? "", ["country"] = "AU" };
        var order = new JsonObject
        {
            ["status"] = "on-hold",
            ["set_paid"] = false,
            ["currency"] = "AUD",
            ["billing"] = billing,
            ["line_items"] = new JsonArray(line),
            ["shipping_lines"] = new JsonArray(new JsonObject { ["method_id"] = sent ? "tyrebiter" : "local_pickup", ["method_title"] = label, ["total"] = Money(cost) }),
            ["customer_note"] = Note(o),
            ["meta_data"] = new JsonArray(
                new JsonObject { ["key"] = "Tyrebiter sale", ["value"] = S(o["ref"]) },
                new JsonObject { ["key"] = "Buyer's email", ["value"] = S(o["buyer"]?["email"]) ?? "" }),
        };
        if (sent && o["ship_to"] is JsonObject to)
        {
            var address = new JsonObject
            {
                ["first_name"] = first, ["last_name"] = last, ["address_1"] = Line(S(to["line1"]), 120) ?? "", ["address_2"] = Line(S(to["line2"]), 120) ?? "",
                ["city"] = Line(S(to["suburb"]), 80) ?? "", ["state"] = S(to["state"]) ?? "", ["postcode"] = S(to["postcode"]) ?? "", ["country"] = "AU",
            };
            order["shipping"] = address;
            foreach (var (k, val) in address) billing[k] = val?.DeepClone();
            billing["phone"] = S(o["buyer"]?["mobile"]) ?? "";
        }
        return order;
    }
}

/// <summary>
/// A Shopify shop (its Admin API, GraphQL, as the shop's offline token): its active products a page at a time (8, well
/// inside Shopify's 1,000 points a query), or by their ids, each option its own; and the orders each sale sends it.
/// </summary>
public sealed class ShopifyShop(IShopWeb web, string shop, string token) : IShopPlatform
{
    private const int PerPage = 8;

    private const string Fields = """
        id legacyResourceId title descriptionHtml productType onlineStoreUrl status
        media(first: 10) { nodes { ... on MediaImage { image { url } } } }
        variants(first: 30) { nodes { legacyResourceId title sku price inventoryQuantity inventoryItem { legacyResourceId tracked } selectedOptions { name value } } }
        """;

    public static string ApiUrl(string shop) => $"https://{shop}/admin/api/{Shops.Shopify.Version}/graphql.json";

    /// <summary>A query or mutation, and its data; why not, if it didn't answer with any.</summary>
    public async Task<(JsonObject? Data, ShopFail Fail, string? Why)> GraphAsync(string query, JsonObject? variables, CancellationToken ct)
    {
        var body = new JsonObject { ["query"] = query, ["variables"] = variables ?? [] }.ToJsonString();
        var r = await web.SendAsync(new ShopCall(HttpMethod.Post, ApiUrl(shop), body, "application/json",
            new Dictionary<string, string> { ["X-Shopify-Access-Token"] = token }), ct);
        if (r.Problem is { } p) return (null, ShopFail.Unreachable, p);
        if (r.Status is 401 or 403 or 402 or 423) return (null, ShopFail.Refused, "refused");
        if (r.Status == 429) return (null, ShopFail.Throttled, "throttled");
        if (!r.Ok) return (null, ShopFail.Unreachable, "status");
        if (ShopKit.Parse(r.Body) is not JsonObject o) return (null, ShopFail.Unreachable, "answer");
        if (o["errors"] is JsonArray errors && errors.Count > 0)
        {
            var codes = errors.Select((e) => ShopKit.S(e?["extensions"]?["code"])).ToList();
            if (codes.Contains("THROTTLED")) return (null, ShopFail.Throttled, "throttled");
            if (codes.Contains("ACCESS_DENIED")) return (null, ShopFail.Refused, "refused");
            return (null, ShopFail.Unreachable, "answer");
        }
        return (o["data"] as JsonObject, ShopFail.None, null);
    }

    public async Task<ShopRead> ReadAsync(string? cursor, CancellationToken ct)
    {
        var q = "query Read($after: String) { shop { name currencyCode } products(first: " + PerPage
            + ", after: $after, query: \"status:active\") { pageInfo { hasNextPage endCursor } nodes { " + Fields + " } } }";
        var (data, fail, why) = await GraphAsync(q, new JsonObject { ["after"] = cursor }, ct);
        if (data is null) return new([], cursor, fail, why);
        var items = (data["products"]?["nodes"] as JsonArray ?? []).OfType<JsonObject>().SelectMany(Variants).ToList();
        var page = data["products"]?["pageInfo"];
        var next = Js.Truthy(page?["hasNextPage"]) ? ShopKit.S(page?["endCursor"]) : null;
        return new(items, next, Name: ShopKit.S(data["shop"]?["name"]), Currency: ShopKit.S(data["shop"]?["currencyCode"]));
    }

    public async Task<ShopRead> RefetchAsync(IReadOnlyList<string> products, CancellationToken ct)
    {
        var items = new List<ShopProduct>();
        var whole = new List<string>();
        var gone = new List<string>();
        foreach (var chunk in products.Chunk(PerPage))
        {
            var ids = new JsonArray(chunk.Select((p) => (JsonNode?)$"gid://shopify/Product/{p}").ToArray());
            var (data, fail, why) = await GraphAsync("query Again($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { " + Fields + " } } }",
                new JsonObject { ["ids"] = ids }, ct);
            if (data is null) return new(items, null, fail, why, whole, gone);
            var found = (data["nodes"] as JsonArray ?? []).OfType<JsonObject>().Where((n) => ShopKit.Id(n["legacyResourceId"]) is not null)
                .ToDictionary((n) => ShopKit.Id(n["legacyResourceId"])!, StringComparer.Ordinal);
            foreach (var p in chunk)
            {
                if (found.TryGetValue(p, out var node))
                {
                    items.AddRange(Variants(node));
                    whole.Add(p);
                }
                else
                {
                    gone.Add(p);
                }
            }
        }
        return new(items, null, Whole: whole, Gone: gone);
    }

    /// <summary>A product's options (variants) as they're kept; one without options is its own "Default Title" variant.</summary>
    public static IEnumerable<ShopProduct> Variants(JsonObject p)
    {
        if (ShopKit.Id(p["legacyResourceId"]) is not { } product) yield break;
        var active = ShopKit.S(p["status"]) == "ACTIVE";
        var title = ShopKit.Line(ShopKit.S(p["title"]), 300) ?? $"Product {product}";
        var photos = ShopKit.Photos((p["media"]?["nodes"] as JsonArray ?? []).Select((m) => ShopKit.S(m?["image"]?["url"])));
        var body = ShopKit.Plain(ShopKit.S(p["descriptionHtml"]));
        var type = ShopKit.Line(ShopKit.S(p["productType"]), 120);
        var url = ShopKit.S(p["onlineStoreUrl"]) is { Length: > 0 and <= 600 } u && u.StartsWith("https://", StringComparison.Ordinal) ? u : null;
        foreach (var v in (p["variants"]?["nodes"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if (ShopKit.Id(v["legacyResourceId"]) is not { } variant) continue;
            var options = (v["selectedOptions"] as JsonArray ?? []).OfType<JsonObject>()
                .Where((o) => !(ShopKit.S(o["name"]) == "Title" && ShopKit.S(o["value"]) == "Default Title"))
                .Select((o) => ShopKit.Line(ShopKit.S(o["value"]), 60)).OfType<string>().ToList();
            var inventory = v["inventoryItem"] as JsonObject;
            yield return new ShopProduct(product, variant, ShopKit.Id(inventory?["legacyResourceId"]), ShopKit.Line(ShopKit.S(v["sku"]), 100), title,
                options.Count > 0 ? ShopKit.Line(string.Join(" / ", options), 200) : null, body, Shops.Price(v["price"]), Js.Truthy(inventory?["tracked"]),
                ShopKit.Whole(v["inventoryQuantity"]), photos, url, type, active);
        }
    }

    public async Task<ShopOrderResult> SendOrderAsync(JsonObject order, CancellationToken ct)
    {
        const string make = "mutation Make($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) { orderCreate(order: $order, options: $options) { userErrors { field message } order { id name } } }";
        var (data, fail, why) = await GraphAsync(make, ShopKit.ShopifyOrder(order), ct);
        if (data is null) return new(false, Problem: Shops.Said($"why.{why}"), Fail: fail);
        var made = data["orderCreate"];
        if (made?["userErrors"] is JsonArray errors && errors.Count > 0) return new(false, Problem: ShopKit.Line(ShopKit.S(errors[0]?["message"]), 200) ?? Shops.Said("why.answer"));
        return ShopKit.S(made?["order"]?["id"]) is { } id ? new(true, id, ShopKit.S(made?["order"]?["name"])) : new(false, Problem: Shops.Said("why.answer"));
    }

    public async Task<ShopOrderResult> CancelOrderAsync(JsonObject order, CancellationToken ct)
    {
        const string cancel = "mutation Cancel($orderId: ID!, $staffNote: String) { orderCancel(orderId: $orderId, notifyCustomer: false, refundMethod: { originalPaymentMethodsRefund: true }, restock: true, reason: OTHER, staffNote: $staffNote) { job { id } orderCancelUserErrors { field message code } } }";
        var id = ShopKit.S(order["shop_order"]);
        if (id is null || !id.StartsWith("gid://shopify/Order/", StringComparison.Ordinal)) return new(false, Problem: Shops.Said("why.answer"));
        var (data, fail, why) = await GraphAsync(cancel, new JsonObject { ["orderId"] = id, ["staffNote"] = $"Cancelled on Tyrebiter ({ShopKit.S(order["ref"])})" }, ct);
        if (data is null) return new(false, Problem: Shops.Said($"why.{why}"), Fail: fail);
        if (data["orderCancel"]?["orderCancelUserErrors"] is JsonArray errors && errors.Count > 0)
        {
            // one already cancelled in the shop is as good as done
            if (errors.Any((e) => ShopKit.S(e?["code"]) is "ORDER_ALREADY_CANCELLED" or "ORDER_ALREADY_CANCELED")) return new(true, id);
            return new(false, Problem: ShopKit.Line(ShopKit.S(errors[0]?["message"]), 200) ?? Shops.Said("why.answer"));
        }
        return new(true, id);
    }
}

/// <summary>
/// A WooCommerce shop (its REST API, wc/v3, as the keys it gave us): its published products a page at a time (20, each
/// variable product's options read with it), or by their ids; and the orders each sale sends it. Grouped and external
/// products aren't stock to sell, so they're left out.
/// </summary>
public sealed class WooShop(IShopWeb web, string shop, string key, string secret) : IShopPlatform
{
    private const int PerPage = 20;
    private const string ProductFields = "id,name,type,status,permalink,description,short_description,sku,price,manage_stock,stock_quantity,images,categories";
    private const string VariationFields = "id,sku,price,manage_stock,stock_quantity,status,attributes,image,permalink";

    public static string ApiUrl(string shop, string path) => $"{shop}/wp-json/{Shops.Woo.Version}/{path}";

    private Dictionary<string, string> Auth => new() { ["Authorization"] = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes($"{key}:{secret}")) };

    /// <summary>A call, and what it answered; why not, if it didn't answer as it should.</summary>
    public async Task<(JsonNode? Body, ShopReply Reply, ShopFail Fail, string? Why)> CallAsync(HttpMethod method, string path, JsonObject? body, CancellationToken ct)
    {
        var r = await web.SendAsync(new ShopCall(method, ApiUrl(shop, path), body?.ToJsonString(), body is null ? null : "application/json", Auth), ct);
        if (r.Problem is { } p) return (null, r, ShopFail.Unreachable, p);
        if (r.Status is 401 or 403) return (null, r, ShopFail.Refused, "refused");
        if (r.Status == 429) return (null, r, ShopFail.Throttled, "throttled");
        if (!r.Ok) return (null, r, ShopFail.Unreachable, "status");
        return ShopKit.Parse(r.Body) is { } n ? (n, r, ShopFail.None, null) : (null, r, ShopFail.Unreachable, "answer");
    }

    public async Task<ShopRead> ReadAsync(string? cursor, CancellationToken ct)
    {
        var page = int.TryParse(cursor, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0 ? n : 1;
        var (body, reply, fail, why) = await CallAsync(HttpMethod.Get,
            $"products?status=publish&per_page={PerPage}&page={page}&orderby=id&order=asc&_fields={ProductFields}", null, ct);
        if (body is not JsonArray list) return new([], cursor, fail == ShopFail.None ? ShopFail.Unreachable : fail, why ?? "answer");
        var items = new List<ShopProduct>();
        foreach (var p in list.OfType<JsonObject>())
        {
            var (got, f, w) = await ProductAsync(p, ct);
            if (f != ShopFail.None) return new(items, cursor, f, w);
            items.AddRange(got);
        }
        var pages = int.TryParse(reply.Header("x-wp-totalpages"), NumberStyles.None, CultureInfo.InvariantCulture, out var total) ? total : list.Count < PerPage ? page : page + 1;
        return new(items, page < pages ? (page + 1).ToString(CultureInfo.InvariantCulture) : null);
    }

    public async Task<ShopRead> RefetchAsync(IReadOnlyList<string> products, CancellationToken ct)
    {
        var items = new List<ShopProduct>();
        var whole = new List<string>();
        var gone = new List<string>();
        foreach (var chunk in products.Chunk(PerPage))
        {
            var (body, _, fail, why) = await CallAsync(HttpMethod.Get,
                $"products?include={string.Join(',', chunk)}&status=any&per_page={PerPage}&_fields={ProductFields}", null, ct);
            if (body is not JsonArray list) return new(items, null, fail == ShopFail.None ? ShopFail.Unreachable : fail, why ?? "answer", whole, gone);
            var found = new HashSet<string>(StringComparer.Ordinal);
            foreach (var p in list.OfType<JsonObject>())
            {
                if (ShopKit.Id(p["id"]) is not { } id) continue;
                var (got, f, w) = await ProductAsync(p, ct);
                if (f != ShopFail.None) return new(items, null, f, w, whole, gone);
                items.AddRange(got);
                found.Add(id);
                whole.Add(id);
            }
            gone.AddRange(chunk.Where((p) => !found.Contains(p)));
        }
        return new(items, null, Whole: whole, Gone: gone);
    }

    /// <summary>A product as it's kept: a simple one as itself, a variable one as each of its options (with its own stock).</summary>
    private async Task<(List<ShopProduct> Items, ShopFail Fail, string? Why)> ProductAsync(JsonObject p, CancellationToken ct)
    {
        if (ShopKit.Id(p["id"]) is not { } id) return ([], ShopFail.None, null);
        var type = ShopKit.S(p["type"]) ?? "simple";
        var active = ShopKit.S(p["status"]) == "publish";
        var title = ShopKit.Line(ShopKit.S(p["name"]), 300) ?? $"Product {id}";
        var body = ShopKit.Plain(ShopKit.S(p["description"]) is { Length: > 0 } d ? d : ShopKit.S(p["short_description"]));
        var images = (p["images"] as JsonArray ?? []).Select((i) => ShopKit.S(i?["src"])).ToList();
        var category = ShopKit.Line(ShopKit.S((p["categories"] as JsonArray)?.FirstOrDefault()?["name"]), 120);
        var url = ShopKit.S(p["permalink"]) is { Length: > 0 and <= 600 } u && u.StartsWith("https://", StringComparison.Ordinal) ? u : null;
        static bool Counted(JsonNode? manage) => manage is JsonValue m && m.GetValueKind() == JsonValueKind.True;
        if (type == "variable")
        {
            var (vs, _, fail, why) = await CallAsync(HttpMethod.Get, $"products/{id}/variations?per_page=100&_fields={VariationFields}", null, ct);
            if (vs is not JsonArray list) return ([], fail == ShopFail.None ? ShopFail.Unreachable : fail, why ?? "answer");
            var items = new List<ShopProduct>();
            foreach (var v in list.OfType<JsonObject>())
            {
                if (ShopKit.Id(v["id"]) is not { } variant) continue;
                var options = (v["attributes"] as JsonArray ?? []).Select((a) => ShopKit.Line(ShopKit.S(a?["option"]), 60)).OfType<string>().ToList();
                var photos = ShopKit.Photos(new[] { ShopKit.S(v["image"]?["src"]) }.Concat(images));
                // an option whose stock is its product's own ("parent") can't be kept in step on its own
                items.Add(new ShopProduct(id, variant, null, ShopKit.Line(ShopKit.S(v["sku"]), 100), title,
                    options.Count > 0 ? ShopKit.Line(string.Join(" / ", options), 200) : null, body, Shops.Price(v["price"]), Counted(v["manage_stock"]),
                    ShopKit.Whole(v["stock_quantity"]), photos, ShopKit.S(v["permalink"]) is { Length: > 0 and <= 600 } vu && vu.StartsWith("https://", StringComparison.Ordinal) ? vu : url,
                    category, active && ShopKit.S(v["status"]) is null or "publish"));
            }
            return (items, ShopFail.None, null);
        }
        if (type != "simple") return ([], ShopFail.None, null);
        return ([new ShopProduct(id, "", null, ShopKit.Line(ShopKit.S(p["sku"]), 100), title, null, body, Shops.Price(p["price"]), Counted(p["manage_stock"]),
            ShopKit.Whole(p["stock_quantity"]), ShopKit.Photos(images), url, category, active)], ShopFail.None, null);
    }

    public async Task<ShopOrderResult> SendOrderAsync(JsonObject order, CancellationToken ct)
    {
        var (body, reply, fail, why) = await CallAsync(HttpMethod.Post, "orders", ShopKit.WooOrder(order), ct);
        if (body is not JsonObject made || ShopKit.Id(made["id"]) is not { } id)
            return new(false, Problem: ShopKit.Said(reply.Body) ?? Shops.Said($"why.{why ?? "answer"}"), Fail: fail);
        return new(true, id, ShopKit.S(made["number"]) ?? id);
    }

    public async Task<ShopOrderResult> CancelOrderAsync(JsonObject order, CancellationToken ct)
    {
        if (ShopKit.Id(order["shop_order"]) is not { } id) return new(false, Problem: Shops.Said("why.answer"));
        var (body, reply, fail, why) = await CallAsync(HttpMethod.Put, $"orders/{id}", new JsonObject { ["status"] = "cancelled" }, ct);
        // one deleted from the shop has nothing left to cancel
        if (reply.Status == 404) return new(true, id);
        if (body is not JsonObject) return new(false, Problem: ShopKit.Said(reply.Body) ?? Shops.Said($"why.{why ?? "answer"}"), Fail: fail);
        return new(true, id);
    }

    /// <summary>The shop's currency (its general settings), its access checked.</summary>
    public async Task<(string? Currency, ShopFail Fail, string? Why)> CurrencyAsync(CancellationToken ct)
    {
        var (body, _, fail, why) = await CallAsync(HttpMethod.Get, "settings/general", null, ct);
        if (body is not JsonArray list) return (null, fail == ShopFail.None ? ShopFail.Unreachable : fail, why ?? "answer");
        var currency = list.OfType<JsonObject>().FirstOrDefault((s) => ShopKit.S(s["id"]) == "woocommerce_currency")?["value"];
        return (ShopKit.S(currency) is { Length: 3 } c ? c.ToUpperInvariant() : null, ShopFail.None, null);
    }

    /// <summary>A webhook for one of its topics, to the address given, signed with the secret given: its id, or null.</summary>
    public async Task<string?> HookAsync(string topic, string deliverTo, string hookSecret, CancellationToken ct)
    {
        var (body, _, _, _) = await CallAsync(HttpMethod.Post, "webhooks", new JsonObject
        {
            ["name"] = $"Tyrebiter: {topic}", ["topic"] = topic, ["delivery_url"] = deliverTo, ["secret"] = hookSecret, ["status"] = "active",
        }, ct);
        return ShopKit.Id(body?["id"]);
    }

    public async Task UnhookAsync(string id, CancellationToken ct) => await CallAsync(HttpMethod.Delete, $"webhooks/{id}?force=true", null, ct);
}

/// <summary>
/// Connecting a shop: Shopify's way (Tyrebiter's app, approved in the shop: OAuth 2.0's authorization code grant, with
/// tokens that expire and are refreshed) and WooCommerce's (its own "wc-auth" page, which sends us a key and secret).
/// </summary>
public static partial class ShopConnect
{
    /// <summary>A one-time token for the shop to give back (shown to nobody else), and what's kept of it: its SHA-256.</summary>
    public static (string State, string Hash) State()
    {
        var state = SignInCodes.Base64Url(RandomNumberGenerator.GetBytes(32));
        return (state, Hash(state));
    }

    public static string Hash(string state) => ShopKit.Hex(SHA256.HashData(Encoding.UTF8.GetBytes(state)));

    public static string ShopifyAuthorize(string shop, string clientId, string redirect, string state) =>
        $"https://{shop}/admin/oauth/authorize?client_id={Uri.EscapeDataString(clientId)}&scope={Uri.EscapeDataString(string.Join(',', Shops.Shopify.Scopes))}"
        + $"&redirect_uri={Uri.EscapeDataString(redirect)}&state={Uri.EscapeDataString(state)}";

    /// <summary>
    /// Shopify's own signature on the address it sent the shop's owner back to: every part of it but the signature, as it
    /// came, in order, signed with the app's secret (HMAC-SHA256, in hex), compared in constant time.
    /// </summary>
    public static bool ShopifyCallbackOk(string? query, string secret)
    {
        if (string.IsNullOrEmpty(query) || secret.Length == 0) return false;
        var parts = query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries);
        var hmac = parts.FirstOrDefault((p) => p.StartsWith("hmac=", StringComparison.Ordinal))?[5..];
        if (hmac is null || hmac.Length != 64) return false;
        var rest = parts.Where((p) => !p.StartsWith("hmac=", StringComparison.Ordinal) && !p.StartsWith("signature=", StringComparison.Ordinal))
            .Order(StringComparer.Ordinal);
        var mine = ShopKit.Hex(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(string.Join('&', rest))));
        return ShopKit.SameText(mine, hmac.ToLowerInvariant());
    }

    /// <summary>A webhook's signature (base64 HMAC-SHA256 of its body as it came), compared in constant time.</summary>
    public static bool BodySigned(byte[] body, string? signature, string secret)
    {
        if (string.IsNullOrEmpty(signature) || secret.Length == 0) return false;
        var mine = Convert.ToBase64String(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), body));
        return ShopKit.SameText(mine, signature.Trim());
    }

    /// <summary>What Shopify gave for the shop: its tokens, when the access token runs out, and the scopes allowed.</summary>
    public sealed record ShopifyTokens(string Token, string? Refresh, DateTimeOffset? Until, string[] Scopes);

    /// <summary>The code traded for the shop's tokens (expiring ones: an hour, refreshed), or why not.</summary>
    public static async Task<(ShopifyTokens? Tokens, ShopFail Fail, string? Why)> ShopifyTokensAsync(IShopWeb web, string shop, string clientId, string clientSecret,
        IEnumerable<KeyValuePair<string, string>> form, CancellationToken ct)
    {
        var all = new List<KeyValuePair<string, string>> { new("client_id", clientId), new("client_secret", clientSecret) };
        all.AddRange(form);
        var body = string.Join('&', all.Select((kv) => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
        var r = await web.SendAsync(new ShopCall(HttpMethod.Post, $"https://{shop}/admin/oauth/access_token", body, "application/x-www-form-urlencoded"), ct);
        if (r.Problem is { } p) return (null, ShopFail.Unreachable, p);
        if (r.Status is 400 or 401 or 403) return (null, ShopFail.Refused, "refused");
        if (r.Status == 429) return (null, ShopFail.Throttled, "throttled");
        if (!r.Ok || ShopKit.Parse(r.Body) is not JsonObject o || ShopKit.S(o["access_token"]) is not { Length: > 0 } token) return (null, ShopFail.Unreachable, r.Ok ? "answer" : "status");
        DateTimeOffset? until = o["expires_in"] is JsonValue e && e.TryGetValue<double>(out var seconds) && seconds > 0 ? DateTimeOffset.UtcNow.AddSeconds(seconds) : null;
        var scopes = (ShopKit.S(o["scope"]) ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return (new ShopifyTokens(token, ShopKit.S(o["refresh_token"]), until, scopes), ShopFail.None, null);
    }

    /// <summary>Whether Shopify allowed everything we asked for (asking to write orders lets us read them).</summary>
    public static bool AllScopes(string[] granted) =>
        Shops.Shopify.Scopes.All((s) => granted.Contains(s, StringComparer.Ordinal) || (s.StartsWith("read_", StringComparison.Ordinal) && granted.Contains("write_" + s[5..], StringComparer.Ordinal)));

    /// <summary>The webhooks a Shopify shop sends us (each of its topics, to our one address): their ids.</summary>
    public static async Task<JsonArray> ShopifyHooksAsync(ShopifyShop shopify, string deliverTo, CancellationToken ct)
    {
        const string make = "mutation Hook($topic: WebhookSubscriptionTopic!, $uri: String!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: { uri: $uri }) { webhookSubscription { id } userErrors { field message } } }";
        var hooks = new JsonArray();
        foreach (var topic in Shops.Shopify.Topics)
        {
            var (data, _, _) = await shopify.GraphAsync(make, new JsonObject { ["topic"] = topic, ["uri"] = deliverTo }, ct);
            if (ShopKit.S(data?["webhookSubscriptionCreate"]?["webhookSubscription"]?["id"]) is { } id) hooks.Add(new JsonObject { ["topic"] = topic, ["id"] = id });
        }
        return hooks;
    }

    /// <summary>
    /// Where a WooCommerce shop's WordPress is (its REST API's address, which every page of the site gives: the address the
    /// business typed, followed if it moved, at most three times), and the shop's name; null if it isn't WooCommerce with
    /// its REST API on.
    /// </summary>
    public static async Task<(string? Root, string? Name)> WooFindAsync(IShopWeb web, string address, CancellationToken ct)
    {
        var at = address;
        string? api = null;
        for (var hop = 0; hop <= 3; hop++)
        {
            var r = await web.SendAsync(new ShopCall(HttpMethod.Get, at), ct);
            if (r.Problem is not null) return (null, null);
            if (r.Status is >= 300 and < 400 && r.Header("location") is { Length: > 0 } next)
            {
                if (!Uri.TryCreate(new Uri(at), next, out var to) || to.Scheme != Uri.UriSchemeHttps) return (null, null);
                at = to.ToString();
                continue;
            }
            if (r.Header("link") is { } link && ApiLink().Match(link) is { Success: true } m) api = m.Groups[1].Value;
            break;
        }
        api ??= address.TrimEnd('/') + "/wp-json/";
        // pretty permalinks (the REST API and wc-auth need them): ".../wp-json/", never "?rest_route="
        if (!api.EndsWith("/wp-json/", StringComparison.Ordinal) || !api.StartsWith("https://", StringComparison.Ordinal)) return (null, null);
        var index = await web.SendAsync(new ShopCall(HttpMethod.Get, api), ct);
        if (!index.Ok || ShopKit.Parse(index.Body) is not JsonObject o) return (null, null);
        var spaces = (o["namespaces"] as JsonArray ?? []).Select(ShopKit.S).ToList();
        if (!spaces.Contains(Shops.Woo.Version)) return (null, null);
        var root = api[..^"/wp-json/".Length];
        return Shops.WooAddress(root) is { } clean && GuardedWebFetch.AddressOk(clean, out _) ? (clean, ShopKit.Line(ShopKit.S(o["name"]), 200)) : (null, null);
    }

    public static string WooAuthorize(string root, string state, string callback, string back) =>
        $"{root}/wc-auth/v1/authorize?app_name=Tyrebiter&scope=read_write&user_id={Uri.EscapeDataString(state)}"
        + $"&return_url={Uri.EscapeDataString(back)}&callback_url={Uri.EscapeDataString(callback)}";

    [GeneratedRegex("<([^<>]+)>\\s*;\\s*rel=\"?https://api\\.w\\.org/\"?", RegexOptions.IgnoreCase)]
    private static partial Regex ApiLink();
}
