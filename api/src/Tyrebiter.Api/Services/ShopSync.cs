using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// A business's own online shop kept in step with Tyrebiter (migration 139; register section 88), the way the reference site's
/// shop connector keeps a shop in step with the reference site. On the clock, every minute, each connection that wants it (just
/// connected, its settings or products changed, its shop's webhook said something changed, a sale to send, or an hour
/// since the last): its tokens refreshed (Shopify's run out each hour), its sales sent to it as orders (and cancelled
/// ones cancelled there), its products read (all of them each hour, a page at a time, carried on where it got to; those a
/// webhook named in between), and its listings worked out (shop_rows()) and brought in as a "shop" import, with a stock
/// file's own rules (StockImport.ShopAsync). A shop that refuses the access it gave us is disconnected, its business told;
/// one that doesn't answer is tried again, and after a day its listings come off (its stock can't be kept in step).
/// </summary>
public sealed class ShopSync(Db db, IShopWeb web, ShopVault vault, StockImport stock, IOptions<ShopOptions> options, IOptions<SiteOptions> site, ILogger<ShopSync> log)
{
    /// <summary>Whether Tyrebiter's Shopify app is set up (its client ID and secret) and tokens can be kept.</summary>
    public bool ShopifyReady => vault.Ready && options.Value.ShopifyClientId.Length > 0 && options.Value.ShopifyClientSecret.Length > 0;

    /// <summary>Whether a WooCommerce shop can be connected (its keys can be kept).</summary>
    public bool WooReady => vault.Ready;

    public string ShopifyClientId => options.Value.ShopifyClientId;

    public string ShopifySecret => options.Value.ShopifyClientSecret;

    /// <summary>This server's public address (the website's, which sends /api to it), for the addresses shops call back.</summary>
    public string Site => site.Value.SiteUrl.TrimEnd('/');

    public string ShopifyCallback => $"{Site}/api/shops/shopify/callback";

    public string ShopifyWebhook => $"{Site}/api/shops/shopify/webhook";

    public string WooKeys => $"{Site}/api/shops/woocommerce/keys";

    public string WooWebhook(long link) => $"{Site}/api/shops/woocommerce/webhook/{link}";

    private async Task<JsonNode?> CallAsync(string sql, object?[] args, CancellationToken ct = default) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, sql, args, ct) ?? "null");

    private static long Id(JsonObject l) => (long)Js.Number(l["id"]);

    private static DateTimeOffset? At(JsonNode? n) =>
        ShopKit.S(n) is { } s && DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>The clock: up to three connections that want it, for as long as <paramref name="budget"/> allows.</summary>
    public async Task<JsonObject> RunAsync(TimeSpan budget, CancellationToken ct = default)
    {
        if (await db.NothingFromOthersAsync(ct)) return new JsonObject { ["links"] = 0 };
        var started = Stopwatch.GetTimestamp();
        var links = (await CallAsync("select shop_links_claim($1)::text", [3], ct) as JsonArray ?? []).OfType<JsonObject>().ToList();
        int done = 0, failed = 0;
        foreach (var l in links)
        {
            var left = budget - Stopwatch.GetElapsedTime(started);
            if (left < TimeSpan.FromSeconds(5))
            {
                // no time left this minute: next minute
                await ReleaseAsync(Id(l), null, null, null, ct);
                continue;
            }
            if (await OneAsync(l, left, ct)) done++;
            else failed++;
        }
        return new JsonObject { ["links"] = links.Count, ["done"] = done, ["failed"] = failed };
    }

    /// <summary>A connection's first sync straight away, in the background (the clock's, if it can't: it has the lease or it fails).</summary>
    public void Kick(long link)
    {
        if (!options.Value.Kick) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(1500);
                if (await db.NothingFromOthersAsync()) return;
                if (await CallAsync("select shop_link_claim_one($1)::text", [link]) is JsonObject l) await OneAsync(l, TimeSpan.FromSeconds(45), default);
            }
            catch (Exception e) when (e is NpgsqlException or HttpRequestException or IOException or InvalidOperationException or TaskCanceledException or JsonException)
            {
                log.LogWarning(e, "Online shop {Link}: its first sync waits for the clock", link);
            }
        });
    }

    private async Task ReleaseAsync(long link, bool? ok, string? problem, JsonObject? sync, CancellationToken ct) =>
        await db.ScalarAsync(Caller.Service, "select shop_link_release($1, $2, $3, $4)", [link, ok, problem, sync is null ? null : Db.Json(sync.ToJsonString())], ct);

    /// <summary>One connection's sync: true when it went as it should.</summary>
    private async Task<bool> OneAsync(JsonObject l, TimeSpan budget, CancellationToken ct)
    {
        var id = Id(l);
        var started = Stopwatch.GetTimestamp();
        TimeSpan Left() => budget - Stopwatch.GetElapsedTime(started);
        try
        {
            switch (ShopKit.S(l["status"]))
            {
                case "off":
                    // disconnected: its listings come down
                    await ReleaseAsync(id, true, null, await ApplyAsync(l, Left(), ct), ct);
                    return true;
                case "checking":
                    return await WooCheckAsync(l, ct);
            }
            var (shop, fail, why) = await OpenAsync(l, ct);
            if (shop is null) return await FailedAsync(l, fail, why, ct);
            // the sales waiting to reach the shop first
            var (orderFail, orderWhy) = await OrdersAsync(l, shop, ct);
            if (orderFail is ShopFail.Refused) return await FailedAsync(l, orderFail, orderWhy, ct);
            // its products: all of them each hour (a page at a time, carried on from where it got to), else those a webhook named
            var now = DateTimeOffset.UtcNow;
            var readAt = At(l["read_at"]);
            var full = Js.Truthy(l["full_due"]) || ShopKit.S(l["cursor"]) is not null || readAt is null || readAt < now.AddMinutes(-Shops.Limits.SyncMinutes);
            var due = At(l["due_at"]) is { } d && d <= now;
            var read = false;
            JsonObject? fewer = null;
            if (full)
            {
                var cursor = ShopKit.S(l["cursor"]);
                var from = At(l["read_from"]) ?? now;
                while (Left() > TimeSpan.FromSeconds(12))
                {
                    var page = await shop.ReadAsync(cursor, ct);
                    if (page.Items.Count > 0) await SaveAsync(id, page.Items, null, ct);
                    if (page.Fail is not ShopFail.None)
                    {
                        await CallAsync("select shop_read_step($1, $2, $3)", [id, cursor, from], ct);
                        if (page.Fail is ShopFail.Throttled)
                        {
                            await ReleaseAsync(id, null, null, null, ct);
                            return true;
                        }
                        return await FailedAsync(l, page.Fail, page.Why, ct);
                    }
                    if (page.Name is not null || page.Currency is not null)
                        await db.ScalarAsync(Caller.Service, "update shop_links set shop_name = coalesce(left($2, 200), shop_name), currency = coalesce($3, currency) where id = $1",
                            [id, page.Name, page.Currency is { Length: 3 } c ? c.ToUpperInvariant() : null], ct);
                    cursor = page.Next;
                    if (cursor is null)
                    {
                        var finished = await CallAsync("select shop_read_done($1)::text", [id], ct) as JsonObject;
                        if (finished is not null && !Js.Truthy(finished["ok"])) fewer = new JsonObject { ["seen"] = finished["seen"]?.DeepClone(), ["was"] = finished["was"]?.DeepClone() };
                        read = true;
                        break;
                    }
                    await CallAsync("select shop_read_step($1, $2, $3)", [id, cursor, from], ct);
                }
            }
            else if ((await CallAsync("select to_jsonb(shop_items_to_check($1))::text", [id], ct) as JsonArray ?? []).Select(ShopKit.S).OfType<string>().ToList() is { Count: > 0 } asked)
            {
                var again = await shop.RefetchAsync(asked, ct);
                if (again.Items.Count > 0 || again.Whole is { Count: > 0 }) await SaveAsync(id, again.Items, again.Whole, ct);
                if (again.Gone is { Count: > 0 } gone) await CallAsync("select shop_items_gone($1, $2)", [id, gone.ToArray()], ct);
                if (again.Fail is ShopFail.Throttled)
                {
                    await ReleaseAsync(id, null, null, null, ct);
                    return true;
                }
                if (again.Fail is not ShopFail.None) return await FailedAsync(l, again.Fail, again.Why, ct);
                read = true;
            }
            // its listings worked out, once there's something new (a read finished, or its settings or products changed)
            JsonObject? sync = null;
            if (read || due)
            {
                sync = await ApplyAsync(l, Left() - TimeSpan.FromSeconds(2), ct);
                if (fewer is not null) sync["fewer"] = fewer;
            }
            await ReleaseAsync(id, true, null, sync, ct);
            return true;
        }
        catch (Exception e) when (e is NpgsqlException or JsonException or InvalidOperationException or FormatException or HttpRequestException or IOException)
        {
            log.LogWarning(e, "Online shop {Link}: its sync didn't finish", id);
            await ReleaseAsync(id, false, Shops.Said("why.answer"), null, ct);
            return false;
        }
    }

    private async Task SaveAsync(long link, List<ShopProduct> items, List<string>? whole, CancellationToken ct) =>
        await db.ScalarAsync(Caller.Service, "select shop_items_save($1, $2, $3)::text",
            [link, Db.Json(new JsonArray(items.Select((i) => (JsonNode?)i.ToJson()).ToArray()).ToJsonString()), whole?.ToArray()], ct);

    /// <summary>
    /// Why a sync couldn't go on: a shop that refused the access it gave us is disconnected (its business told, its listings
    /// coming down); one asked us to slow down is tried next minute; anything else in 10 minutes, and disconnected after a
    /// week of it.
    /// </summary>
    private async Task<bool> FailedAsync(JsonObject l, ShopFail fail, string? why, CancellationToken ct)
    {
        var id = Id(l);
        var words = Shops.Said($"why.{why ?? "answer"}");
        if (fail is ShopFail.Throttled)
        {
            await ReleaseAsync(id, null, null, null, ct);
            return true;
        }
        if (fail is ShopFail.Refused || (At(l["failing_since"]) is { } since && since < DateTimeOffset.UtcNow.AddDays(-7)))
        {
            await db.ScalarAsync(Caller.Service, "select shop_link_off($1, 'failed', $2, null)", [id, words.TrimEnd('.')], ct);
            return false;
        }
        await ReleaseAsync(id, false, words, null, ct);
        return false;
    }

    /// <summary>The connection's shop, its access opened (Shopify's refreshed when it's about to run out, and kept again).</summary>
    private async Task<(IShopPlatform? Shop, ShopFail Fail, string? Why)> OpenAsync(JsonObject l, CancellationToken ct)
    {
        var id = Id(l);
        var shop = ShopKit.S(l["shop"]) ?? "";
        var token = vault.Open(id, "token", ShopKit.S(l["token"]));
        if (token is null) return (null, ShopFail.Refused, "refused");
        if (ShopKit.S(l["platform"]) == "woocommerce")
        {
            var parts = token.Split(':', 2);
            return parts.Length == 2 ? (new WooShop(web, shop, parts[0], parts[1]), ShopFail.None, null) : (null, ShopFail.Refused, "refused");
        }
        if (!ShopifyReady) return (null, ShopFail.Unreachable, "status");
        if (At(l["token_until"]) is { } until && until < DateTimeOffset.UtcNow.AddMinutes(5))
        {
            var refresh = vault.Open(id, "refresh", ShopKit.S(l["refresh"]));
            if (refresh is null) return (null, ShopFail.Refused, "refused");
            var (got, fail, why) = await ShopConnect.ShopifyTokensAsync(web, shop, ShopifyClientId, ShopifySecret,
                [new("grant_type", "refresh_token"), new("refresh_token", refresh)], ct);
            if (got is null) return (null, fail, why);
            await db.ScalarAsync(Caller.Service, "select shop_link_tokens($1, $2, $3, $4)",
                [id, vault.Seal(id, "token", got.Token), got.Refresh is { } r ? vault.Seal(id, "refresh", r) : null, got.Until], ct);
            token = got.Token;
        }
        return (new ShopifyShop(web, shop, token), ShopFail.None, null);
    }

    /// <summary>
    /// The sales waiting to reach the shop (20 at a time), each sent as an order, and those cancelled on Tyrebiter cancelled
    /// there; each one that didn't go is tried again later (and its business told after its last try).
    /// </summary>
    private async Task<(ShopFail Fail, string? Why)> OrdersAsync(JsonObject l, IShopPlatform shop, CancellationToken ct)
    {
        var due = (await CallAsync("select shop_orders_due($1)::text", [Id(l)], ct) as JsonArray ?? []).OfType<JsonObject>().Take(20).ToList();
        foreach (var o in due)
        {
            var result = ShopKit.S(o["status"]) == "cancel" ? await shop.CancelOrderAsync(o, ct) : await shop.SendOrderAsync(o, ct);
            if (result.Fail is ShopFail.Refused) return (result.Fail, "refused");
            if (result.Fail is ShopFail.Throttled) break;
            await db.ScalarAsync(Caller.Service, "select shop_order_done($1, $2, $3, $4, $5, false)",
                [(long)Js.Number(o["id"]), result.Ok, result.Id, result.Number, result.Problem], ct);
        }
        return (ShopFail.None, null);
    }

    /// <summary>
    /// The connection's listings worked out (shop_rows()) and brought in (StockImport.ShopAsync): what held them back, what
    /// stopped the business listing, what it did; each product's problem, or none.
    /// </summary>
    private async Task<JsonObject> ApplyAsync(JsonObject l, TimeSpan budget, CancellationToken ct)
    {
        var id = Id(l);
        var rows = await CallAsync("select shop_rows($1)::text", [id], ct) as JsonObject ?? [];
        var list = new List<Stock.Row>();
        var line = 0;
        foreach (var r in (rows["rows"] as JsonArray ?? []).OfType<JsonObject>())
        {
            var cells = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["category"] = ShopKit.S(r["category"]) ?? "", ["kind"] = ShopKit.S(r["kind"]) ?? "", ["title"] = ShopKit.S(r["title"]) ?? "",
                ["description"] = ShopKit.S(r["description"]) ?? "", ["quantity"] = ((int)Js.Number(r["quantity"])).ToString(CultureInfo.InvariantCulture),
                ["condition"] = ShopKit.S(r["condition"]) ?? "new",
            };
            if (r["price"] is JsonValue p && p.GetValueKind() == JsonValueKind.Number) cells["asking_price"] = ((long)Js.Number(p)).ToString(CultureInfo.InvariantCulture);
            if (ShopKit.S(r["template"]) is { } t) cells["ship_template"] = t;
            var photos = ShopKit.Photos((r["photos"] as JsonArray ?? []).Select(ShopKit.S));
            list.Add(new Stock.Row(++line, ShopKit.S(r["ref"]) ?? "", cells, photos));
        }
        var downs = (rows["downs"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var name = $"{ShopKit.S(rows["name"]) ?? ShopKit.S(l["shop"])} ({(ShopKit.S(l["platform"]) == "woocommerce" ? "WooCommerce" : "Shopify")})";
        var owner = Guid.Parse(ShopKit.S(rows["owner"]) ?? ShopKit.S(l["owner_id"]) ?? Guid.Empty.ToString());
        var done = list.Count + downs.Count > 0 || ShopKit.S(rows["held"]) is not null
            ? await stock.ShopAsync(owner, id, name, list, downs, budget < TimeSpan.FromSeconds(5) ? TimeSpan.FromSeconds(5) : budget, ct)
            : new JsonObject { ["problems"] = new JsonArray() };
        var items = list.Select((r) => long.Parse(r.Ref[5..], CultureInfo.InvariantCulture)).ToArray();
        await db.ScalarAsync(Caller.Service, "select shop_items_problems($1, $2, $3)",
            [id, Db.Json((done["problems"] as JsonArray ?? []).ToJsonString()), items], ct);
        var c = done["checked"] as JsonObject;
        return new JsonObject
        {
            ["held"] = rows["held"]?.DeepClone(), ["cant"] = done["cant"]?.DeepClone(), ["running"] = Js.Truthy(done["running"]),
            ["rows"] = list.Count, ["added"] = (int)Js.Number(c?["add"] ?? 0), ["changed"] = (int)Js.Number(c?["change"] ?? 0),
            ["down"] = (int)Js.Number(c?["down"] ?? 0), ["problems"] = (done["problems"] as JsonArray)?.Count((p) => !Js.Truthy(p?["note"])) ?? 0,
            ["at"] = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture),
        };
    }

    /// <summary>
    /// A WooCommerce shop's keys, as it sent them: checked (its currency read with them), its name, and webhooks made for
    /// its products and orders (signed with a secret of their own), then on. Keys it refuses disconnect it.
    /// </summary>
    private async Task<bool> WooCheckAsync(JsonObject l, CancellationToken ct)
    {
        var id = Id(l);
        var shop = ShopKit.S(l["shop"]) ?? "";
        var keys = vault.Open(id, "token", ShopKit.S(l["token"]))?.Split(':', 2);
        if (keys is not { Length: 2 }) return await FailedAsync(l, ShopFail.Refused, "refused", ct);
        var woo = new WooShop(web, shop, keys[0], keys[1]);
        var (currency, fail, why) = await woo.CurrencyAsync(ct);
        if (fail is not ShopFail.None)
        {
            // keys that never worked are given a day before they're given up on
            if (fail is not ShopFail.Refused && At(l["made_at"]) is { } made && made < DateTimeOffset.UtcNow.AddDays(-1)) fail = ShopFail.Refused;
            return await FailedAsync(l, fail, why, ct);
        }
        var (_, name) = await ShopConnect.WooFindAsync(web, shop, ct);
        var secret = SignInCodes.Base64Url(RandomNumberGenerator.GetBytes(32));
        var hooks = new JsonArray();
        foreach (var topic in Shops.Woo.Topics)
            if (await woo.HookAsync(topic, WooWebhook(id), secret, ct) is { } hook) hooks.Add(new JsonObject { ["topic"] = topic, ["id"] = hook });
        await CallAsync("select shop_link_checked($1, $2, $3, $4, $5)::text", [id, name, currency, vault.Seal(id, "hook", secret), Db.Json(hooks.ToJsonString())], ct);
        await ReleaseAsync(id, true, null, null, ct);
        return true;
    }

    /// <summary>
    /// What's tidied in the shop when the business disconnects it, while we still have its access: WooCommerce's webhooks
    /// (its key is the business's to delete there); Shopify's go when Tyrebiter is removed from the shop.
    /// </summary>
    public async Task UnhookAsync(JsonObject lease, CancellationToken ct)
    {
        try
        {
            var id = Id(lease);
            if (ShopKit.S(lease["platform"]) != "woocommerce" || vault.Open(id, "token", ShopKit.S(lease["token"]))?.Split(':', 2) is not { Length: 2 } keys) return;
            var woo = new WooShop(web, ShopKit.S(lease["shop"]) ?? "", keys[0], keys[1]);
            foreach (var h in (lease["hooks"] as JsonArray ?? []).OfType<JsonObject>())
                if (ShopKit.Id(h["id"]) is { } hook) await woo.UnhookAsync(hook, ct);
        }
        catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException or FormatException)
        {
            log.LogInformation(e, "Online shop: its webhooks were left for the shop to drop");
        }
    }
}
