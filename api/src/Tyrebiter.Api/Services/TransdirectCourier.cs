using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Transdirect, which books Aramex, CouriersPlease, Allied, TNT and others in Australia on one account (its API, version 5:
/// developer-center.transdirect.com.au, as published in December 2026; register section 116). Written to that guide, and not used with a
/// real account yet: Couriers:Demo is its own practice mode, which charges nothing and sends nobody, to try it with first.
/// A price is a draft booking there; the one that's booked is made again with everyone's details, its reference kept, then confirmed on
/// our credit account (the only way to pay that can be cancelled from here). It has no messages back, so the clock asks.
/// </summary>
public sealed class TransdirectCourier(IHttpClientFactory http, IOptions<CourierOptions> options, IOptions<SiteOptions> site) : ICourier
{
    private const string Root = "https://api.transdirect.com.au/api/v5/";
    // its names for couriers, as people know them
    private static readonly Dictionary<string, string> Carriers = new(StringComparer.Ordinal)
    {
        ["aramex"] = "Aramex", ["couriers_please"] = "CouriersPlease", ["tnt_road_express"] = "TNT Road Express", ["allied"] = "Allied Express", ["northline"] = "Northline",
    };

    // practice couriers never come, so they're never sold for real money
    public bool Ready => !string.IsNullOrEmpty(options.Value.ApiKey) && options.Value.ApiKey != "none" && !(options.Value.Demo && options.Value.RealMoney);
    public string Name => options.Value.Demo ? "Transdirect (practice)" : "Transdirect";

    private static string Carrier(string key) =>
        Carriers.TryGetValue(key, out var name) ? name : CultureInfo.InvariantCulture.TextInfo.ToTitleCase(key.Replace('_', ' '));

    private async Task<(HttpStatusCode Status, JsonNode? Json)> SendAsync(HttpMethod how, string path, JsonNode? body, CancellationToken cancel)
    {
        using var client = http.CreateClient("courier");
        using var req = new HttpRequestMessage(how, Root + path);
        req.Headers.Add("api-key", options.Value.ApiKey);
        if (body is not null) req.Content = JsonContent.Create(body);
        using var res = await client.SendAsync(req, cancel);
        var text = await res.Content.ReadAsStringAsync(cancel);
        JsonNode? json = null;
        try { json = string.IsNullOrWhiteSpace(text) ? null : JsonNode.Parse(text); }
        catch (System.Text.Json.JsonException) { }
        // its side's trouble, or ours with it (the key, the credit account, too many at once): tried again, and Site health hears
        if (res.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.PaymentRequired or HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests || (int)res.StatusCode >= 500)
            throw new HttpRequestException($"Transdirect answered {(int)res.StatusCode} ({(string?)(json as JsonObject)?["error"] ?? "no reason"})", null, res.StatusCode);
        return (res.StatusCode, json);
    }

    private static JsonObject Spot(CourierSpot s) => new() { ["suburb"] = s.Suburb.ToUpperInvariant(), ["postcode"] = s.Postcode, ["state"] = s.State, ["country"] = "AU", ["type"] = s.Business ? "business" : "residential" };

    private static JsonArray Items(CourierParcel p) =>
        [new JsonObject { ["description"] = p.Kind == "bag" ? "Satchel" : "Carton", ["weight"] = p.Weight, ["length"] = p.Length, ["width"] = p.Width, ["height"] = p.Height, ["quantity"] = p.Count }];

    private JsonObject Party(CourierParty p)
    {
        var x = Spot(p.Spot);
        x["name"] = p.Name;
        x["company_name"] = p.Company ?? (p.Spot.Business ? p.Name : null);
        x["address"] = p.Line2 is { Length: > 0 } two ? $"{two}, {p.Line1}" : p.Line1;
        x["phone"] = p.Phone;
        // it asks for one at each end: ours, never theirs
        x["email"] = site.Value.SupportEmail;
        return x;
    }

    private static IEnumerable<CourierPrice> Prices(JsonNode? quotes)
    {
        foreach (var (key, node) in quotes as JsonObject ?? [])
        {
            if (node is not JsonObject q || Js.Number(q["total"]) is not (> 0 and var total)) continue;
            var transit = q["transit"] as JsonObject;
            int? Days(string k) => transit?[k] is { } n && Js.Number(n) is >= 0 and < 60 and var d ? (int)Math.Ceiling(d) : null;
            var (a, b) = (string?)transit?["type"] switch { "business_days" => (Days("min_days"), Days("max_days")), "same_day" => (0, 0), "overnight" => (1, 1), _ => ((int?)null, (int?)null) };
            var days = (q["pickup_dates"] as JsonArray ?? []).Select((d) => DateOnly.TryParseExact((string?)d, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var on) ? on : (DateOnly?)null).Where((d) => d is not null).Select((d) => d!.Value).ToList();
            var when = q["pickup_time"] as JsonObject;
            yield return new(key, Carrier(key), (string?)q["service"], Math.Round((decimal)total, 2), a ?? b, b ?? a, days, (string?)when?["from"], (string?)when?["to"]);
        }
    }

    public async Task<IReadOnlyList<CourierPrice>> PricesAsync(CourierAsk ask, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(ask);
        // no cover is asked for (we don't sell any), so none's in the price
        var (status, json) = await SendAsync(HttpMethod.Post, "quotes", new JsonObject
        {
            ["sender"] = Spot(ask.From), ["receiver"] = Spot(ask.To), ["items"] = Items(ask.Parcel), ["declared_value"] = 0, ["include_warranty"] = false,
        }, cancel);
        // 400: it doesn't know the suburb, or nobody could take it
        return status == HttpStatusCode.BadRequest ? [] : [.. Prices(json?["quotes"])];
    }

    public async Task<CourierReady> PrepareAsync(CourierOrder order, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(order);
        var (status, json) = await SendAsync(HttpMethod.Post, "quotes", new JsonObject
        {
            ["sender"] = Party(order.From), ["receiver"] = Party(order.To), ["items"] = Items(order.Parcel), ["goods_description"] = order.Contents, ["declared_value"] = 0, ["include_warranty"] = false, ["customer_reference"] = order.Ref,
        }, cancel);
        if (status == HttpStatusCode.BadRequest) throw new CourierRefusedException("The courier couldn't find one of the addresses");
        var id = Js.Id(Js.Number(json?["id"])) ?? throw new HttpRequestException("Transdirect gave no booking number");
        if (Prices(json?["quotes"]).FirstOrDefault((p) => p.Key == order.Key) is not { } price) throw new CourierRefusedException("That courier isn't taking it any more");
        if (!price.Pickup.Contains(order.Day)) throw new CourierRefusedException("That courier can't pick it up that day any more");
        // what the driver's told at each end (a delivery note is also how it's told it can be left)
        await SendAsync(HttpMethod.Patch, $"bookings/{id}", new JsonObject { ["instructions"] = new JsonObject { ["pickup"] = order.Note ?? "Left out for pick-up", ["delivery"] = "Leave somewhere safe if nobody's home" } }, cancel);
        return new(id.ToString(CultureInfo.InvariantCulture), price.Cost);
    }

    public async Task ConfirmAsync(string reference, CourierOrder order, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(order);
        var (status, json) = await SendAsync(HttpMethod.Post, $"bookings/{reference}/confirm",
            new JsonObject { ["courier"] = options.Value.Demo ? "demo" : order.Key, ["pickup_date"] = order.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), ["payment_method"] = options.Value.Demo ? "demo" : "credit" }, cancel);
        if ((int)status is >= 200 and < 300) return;
        throw new CourierRefusedException(status == HttpStatusCode.UnprocessableEntity ? "The courier won't take that" : (string?)(json as JsonObject)?["error"] is { Length: > 0 and < 120 } why && why.Contains(' ', StringComparison.Ordinal) ? why : "The courier couldn't take the booking");
    }

    /// <summary>What it's charged on top so far: a number, or a list of charges with their reasons.</summary>
    private static (decimal? Sum, string? Why) Extra(JsonNode? n)
    {
        if (n is JsonArray all)
        {
            decimal sum = 0;
            var why = new List<string>();
            foreach (var x in all.OfType<JsonObject>())
            {
                var one = Js.Number(x["total"] ?? x["amount"] ?? x["price"]);
                if (!(one > 0)) continue;
                sum += Math.Round((decimal)one, 2);
                if ((string?)(x["reason"] ?? x["description"] ?? x["name"]) is { Length: > 0 } said) why.Add(said);
            }
            return (sum, why.Count > 0 ? string.Join(", ", why) : null);
        }
        return n is JsonValue && Js.Number(n) is >= 0 and var total ? (Math.Round((decimal)total, 2), null) : (null, null);
    }

    public async Task<CourierNews> NewsAsync(string reference, CancellationToken cancel = default)
    {
        var (status, b) = await SendAsync(HttpMethod.Get, $"bookings/{reference}", null, cancel);
        if (status == HttpStatusCode.NotFound) throw new HttpRequestException("Transdirect doesn't know that booking");
        var code = (string?)b?["status_code"] ?? "";
        var number = (string?)b?["connote"] is { Length: > 0 } n ? n : null;
        if (code == "new") return new("draft", number);
        if (code is "cancelled" or "cancelled_refund") return new("cancelled", number);
        var (extra, why) = Extra(b?["additional_charges"]);
        if (number is null) return new("booked", null, null, null, extra, why);
        var (found, t) = await SendAsync(HttpMethod.Get, $"tracking/{reference}", null, cancel);
        if (found == HttpStatusCode.NotFound) return new("booked", number, null, null, extra, why);
        var state = (string?)t?["state"] switch { "picked_up" => "collected", "in_transit" => "moving", "out_for_delivery" => "out", "delivered" => "delivered", "attention" => "problem", _ => "booked" };
        var events = (t?["items"] as JsonArray ?? []).OfType<JsonObject>().SelectMany((i) => (i["events"] as JsonArray ?? []).OfType<JsonObject>())
            .Select((e) => new CourierEvent(DateTimeOffset.TryParse((string?)e["occurredAt"], CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : null, (string?)e["description"] ?? "")).Where((e) => e.What.Length > 0).Distinct().ToList();
        return new(state, number, (string?)(state == "problem" ? t?["summary"] ?? t?["headline"] : t?["headline"]), events, extra, why);
    }

    public async Task<bool?> CancelAsync(string reference, string why, bool again, CancellationToken cancel = default)
    {
        var (_, b) = await SendAsync(HttpMethod.Get, $"bookings/{reference}", null, cancel);
        if ((string?)b?["status_code"] is "cancelled" or "cancelled_refund" or "new") return true;
        if (again) return null;
        var (status, json) = await SendAsync(HttpMethod.Post, $"bookings/{reference}/cancel", new JsonObject { ["reason"] = why }, cancel);
        return (int)status is >= 200 and < 300 && Js.Truthy(json?["cancelled"]) ? true : null;
    }

    public async Task<byte[]?> LabelAsync(string reference, CancellationToken cancel = default)
    {
        using var client = http.CreateClient("courier");
        using var req = new HttpRequestMessage(HttpMethod.Get, $"{Root}bookings/{reference}/label");
        req.Headers.Add("api-key", options.Value.ApiKey);
        using var res = await client.SendAsync(req, cancel);
        // not made yet
        if (res.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.NotFound) return null;
        res.EnsureSuccessStatusCode();
        if (res.Content.Headers.ContentLength > 5_000_000) throw new HttpRequestException("That label is too big");
        var bytes = await res.Content.ReadAsByteArrayAsync(cancel);
        return bytes.AsSpan().StartsWith("%PDF"u8) ? bytes : null;
    }
}
