using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A business's own online shop (migration 139; register section 88; the dealer dashboard's Online shop page), connected
/// the way the reference site's shop connector connects a shop to the reference site. Its owner and managers connect and disconnect it (the
/// settings right); everyone whose role has stock uploads chooses its products and settings. The work is
/// <see cref="ShopSync"/>'s, on the clock.
///  - GET /api/dealer/shop: dealer_shop() (the connection, its counts, product types, sales sent, shipping templates) and
///    whether each shop can be connected here.
///  - GET /api/dealer/shop/products?show=&amp;q=&amp;page=: dealer_shop_items(), 50 at a time.
///  - POST /api/dealer/shop { op }: "connect" { platform, shop, agree, version } (answers { go }: the shop's own page, to
///    approve Tyrebiter), "settings" { settings }, "item" { id, listed?, title?, body?, price?, category?, kind? }, "items"
///    { ids, listed }, "check" (read again soon), "disconnect".
///  - GET /api/shops/shopify/callback: Shopify sends the business back here once they've approved Tyrebiter's app, its
///    address signed with the app's secret; the code is traded for the shop's tokens, and on to /dealer/shop.
///  - POST /api/shops/shopify/webhook: what changed in a Shopify shop (its products, their stock, Tyrebiter removed), and
///    Shopify's requests about its customers' and shops' data, each signed with the app's secret.
///  - POST /api/shops/woocommerce/keys: a WooCommerce shop's key and secret, which it sends once the business approves.
///  - POST /api/shops/woocommerce/webhook/{link}: what changed in a WooCommerce shop, signed with its connection's secret.
/// </summary>
public static class ShopEndpoints
{
    /// <summary>A webhook's body: Shopify's and WooCommerce's are well under this.</summary>
    private const int MaxHook = 2 << 20;

    public static void MapShopEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/shop", Home).RequireRateLimiting("member");
        app.MapGet("/api/dealer/shop/products", Products).RequireRateLimiting("member");
        app.MapPost("/api/dealer/shop", Act).RequireRateLimiting("member");
        app.MapGet("/api/shops/shopify/callback", ShopifyBack).RequireRateLimiting("partner");
        app.MapPost("/api/shops/shopify/webhook", ShopifyHook).RequireRateLimiting("partner");
        app.MapPost("/api/shops/woocommerce/keys", WooKeys).RequireRateLimiting("partner");
        app.MapPost("/api/shops/woocommerce/webhook/{link:long}", WooHook).RequireRateLimiting("partner");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Shops");

    private static IResult Refused(HttpContext ctx, PostgresException e) => Members.Fail(Members.Friendly(e, Log(ctx)), TeamEndpoints.Status(e));

    /// <summary>GET: the business's shop, and whether each can be connected here.</summary>
    internal static async Task<IResult> Home(HttpContext ctx, Db db, ShopSync shops)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Shops.Said("signIn"));
        try
        {
            var home = JsonNode.Parse(await db.ScalarAsync(who, "select dealer_shop()::text", [], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
            home["ready"] = new JsonObject { ["shopify"] = shops.ShopifyReady, ["woocommerce"] = shops.WooReady };
            home["version"] = ListItem.TermsVersion;
            return Results.Json(home);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET: a page of the shop's products.</summary>
    internal static async Task<IResult> Products(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Shops.Said("signIn"));
        var q = ctx.Request.Query;
        var page = int.TryParse(q["page"], NumberStyles.None, CultureInfo.InvariantCulture, out var p) ? Math.Clamp(p, 1, 1000) : 1;
        var find = q["q"].ToString();
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select dealer_shop_items($1, $2, $3)::text",
                [q["show"].ToString() is { Length: > 0 } show ? show : "all", find.Length > 0 ? Js.Slice(find, 100) : null, page], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>A category and kind the marketplace has for parts and gear.</summary>
    private static bool KindOk(string? category, string? kind) =>
        category is not null && ListItem.IsParts(category) && kind is { Length: > 0 } k && Stock.Kind(category, k) == k;

    /// <summary>POST { op }.</summary>
    internal static async Task<IResult> Act(HttpContext ctx, Db db, ShopSync shops, ShopVault vault, IShopWeb web, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Shops.Said("signIn"));
        try
        {
            switch (b.Text("op"))
            {
                case "connect":
                    return await Fresh.FirstAsync(ctx) ?? await ConnectAsync(ctx, b, db, who, shops, web, limits);
                case "settings":
                {
                    var s = b.Object("settings") ?? [];
                    if (!KindOk(ShopKit.S(s["category"]), ShopKit.S(s["kind"])) && s["category"] is not null && s["kind"] is not null)
                        return Members.Fail(Shops.Said("badItem"), 400);
                    if (s["map"] is JsonObject map && map.Any((kv) => kv.Value is not JsonObject m || !KindOk(ShopKit.S(m["category"]), ShopKit.S(m["kind"]))))
                        return Members.Fail(Shops.Said("badItem"), 400);
                    var saved = await db.ScalarAsync(who, "select dealer_shop_settings($1::jsonb)::text", [s.ToJsonString()], ctx.RequestAborted);
                    return Edge.Json(saved);
                }
                case "item":
                {
                    var change = new JsonObject();
                    foreach (var k in new[] { "listed", "title", "body", "price", "category", "kind" })
                        if (b.Has(k)) change[k] = b[k]?.DeepClone();
                    if (ShopKit.S(change["category"]) is { Length: > 0 } cat && !KindOk(cat, ShopKit.S(change["kind"]))) return Members.Fail(Shops.Said("badItem"), 400);
                    var id = (long)b.Number("id");
                    return Edge.Json(await db.ScalarAsync(who, "select dealer_shop_item($1, $2::jsonb)::text", [id, change.ToJsonString()], ctx.RequestAborted));
                }
                case "items":
                {
                    var ids = (b["ids"] as JsonArray ?? []).Select((n) => Js.Number(n)).Where((n) => double.IsFinite(n) && n > 0).Take(500).Select((n) => (long)n).ToArray();
                    bool? listed = b["listed"] is JsonValue l && l.GetValueKind() is JsonValueKind.True or JsonValueKind.False ? l.GetValue<bool>() : null;
                    return Edge.Json(await db.ScalarAsync(who, "select dealer_shop_items_list($1, $2)::text", [ids, listed], ctx.RequestAborted));
                }
                case "check":
                {
                    if (!await limits.AllowAsync($"shop-check:{who.UserId}", Shops.Limits.ChecksAnHour, 3600)) return Members.Fail(Shops.Said("tooMany"), 429);
                    var doc = JsonNode.Parse(await db.ScalarAsync(who, "select dealer_shop_check()::text", [], ctx.RequestAborted) ?? "{}") as JsonObject;
                    if (doc?["id"] is JsonValue id) shops.Kick((long)Js.Number(id));
                    return Results.Json(doc);
                }
                case "disconnect":
                {
                    var (access, refusal) = await TeamEndpoints.NeedAsync(ctx, db, who, "settings");
                    if (access is null) return refusal!;
                    // its access, read before it's forgotten, to tidy its webhooks in the shop
                    var lease = JsonNode.Parse(await db.ScalarAsync(Caller.Service,
                        "select shop_link_lease(k)::text from shop_links k where k.store_id = $1 and k.status <> 'off'", [(long)Js.Number(access["store"])], ctx.RequestAborted) ?? "null") as JsonObject;
                    var doc = await db.ScalarAsync(who, "select dealer_shop_disconnect()::text", [], ctx.RequestAborted);
                    if (lease is not null)
                    {
                        using var quick = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
                        quick.CancelAfter(TimeSpan.FromSeconds(10));
                        await shops.UnhookAsync(lease, quick.Token);
                        shops.Kick((long)Js.Number(lease["id"]));
                    }
                    return Edge.Json(doc);
                }
                default:
                    return Members.Fail("Unknown request.", 400);
            }
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>
    /// "connect": the shop's address checked (Shopify's own name, or a WooCommerce site found where it says its WordPress
    /// is), the seller terms agreed to, a connection waiting with a one-time token (only its hash is kept), and the shop's
    /// own page to approve Tyrebiter on: { go }.
    /// </summary>
    private static async Task<IResult> ConnectAsync(HttpContext ctx, Body b, Db db, Caller who, ShopSync shops, IShopWeb web, Limits limits)
    {
        if (!b.Truthy("agree")) return Members.Fail(Shops.Said("agree"), 400);
        if (b.Text("version") != ListItem.TermsVersion) return Members.Fail(Shops.Said("terms"), 409);
        var platform = b.Text("platform");
        var typed = b.Text("shop");
        if (!await limits.AllowAsync($"shop-connect:{who.UserId}", 10, 3600)) return Members.Fail(Shops.Said("tooMany"), 429);
        string shop;
        string? name = null;
        switch (platform)
        {
            case "shopify":
                if (!shops.ShopifyReady) return Members.Fail(Shops.Said("shopifyOff"), 503);
                if (Shops.ShopifyDomain(typed) is not { } domain) return Members.Fail(Shops.Said("badShopify"), 400);
                shop = domain;
                break;
            case "woocommerce":
                if (!shops.WooReady) return Members.Fail(Shops.Said("notWoo"), 503);
                if (Shops.WooAddress(typed) is not { } address || !GuardedWebFetch.AddressOk(address, out _)) return Members.Fail(Shops.Said("badWoo"), 400);
                (var root, name) = await ShopConnect.WooFindAsync(web, address, ctx.RequestAborted);
                if (root is null) return Members.Fail(Shops.Said("notWoo"), 400);
                shop = root;
                break;
            default:
                return Members.Fail(Shops.Said("platform"), 400);
        }
        var (state, hash) = ShopConnect.State();
        var link = JsonNode.Parse(await db.ScalarAsync(who, "select dealer_shop_connect($1, $2, $3, $4)::text", [platform, shop, hash, ListItem.TermsVersion], ctx.RequestAborted) ?? "{}") as JsonObject;
        if (name is not null && link?["id"] is JsonValue id)
            await db.ScalarAsync(Caller.Service, "update shop_links set shop_name = left($2, 200) where id = $1", [(long)Js.Number(id), name], ctx.RequestAborted);
        var go = platform == "shopify"
            ? ShopConnect.ShopifyAuthorize(shop, shops.ShopifyClientId, shops.ShopifyCallback, state)
            : ShopConnect.WooAuthorize(shop, state, shops.WooKeys, $"{shops.Site}/dealer/shop?back=woocommerce");
        Once.HoldsSecret(ctx);
        return Results.Json(new JsonObject { ["go"] = go, ["link"] = link });
    }

    /// <summary>Back to the business's Online shop page, saying how it went.</summary>
    private static IResult Back(ShopSync shops, string how) => Results.Redirect($"{shops.Site}/dealer/shop?back={how}");

    /// <summary>
    /// GET: Shopify, once the business has approved Tyrebiter's app in their shop. Its signature first, then the one-time
    /// token (its connection, waiting no more than 15 minutes, for that shop), the code traded for the shop's tokens
    /// (everything we asked for allowed), its name and currency read, webhooks made, and its first sync started.
    /// </summary>
    internal static async Task<IResult> ShopifyBack(HttpContext ctx, Db db, ShopSync shops, ShopVault vault, IShopWeb web)
    {
        Edge.Private(ctx);
        var q = ctx.Request.Query;
        if (!shops.ShopifyReady) return Back(shops, "failed");
        if (q.ContainsKey("error")) return Back(shops, "declined");
        if (!ShopConnect.ShopifyCallbackOk(ctx.Request.QueryString.Value, shops.ShopifySecret)) return Back(shops, "expired");
        var shop = Shops.ShopifyDomain(q["shop"]);
        var state = q["state"].ToString();
        var code = q["code"].ToString();
        if (shop is null || !string.Equals(shop, q["shop"].ToString(), StringComparison.OrdinalIgnoreCase) || state.Length is 0 or > 200 || code.Length is 0 or > 200)
            return Back(shops, "expired");
        var link = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select shop_link_by_state($1)::text", [ShopConnect.Hash(state)], ctx.RequestAborted) ?? "null") as JsonObject;
        if (link is null || ShopKit.S(link["platform"]) != "shopify" || ShopKit.S(link["shop"]) != shop) return Back(shops, "expired");
        var id = (long)Js.Number(link["id"]);
        var (tokens, _, _) = await ShopConnect.ShopifyTokensAsync(web, shop, shops.ShopifyClientId, shops.ShopifySecret,
            [new("code", code), new("expiring", "1")], ctx.RequestAborted);
        if (tokens is null) return Back(shops, "failed");
        if (!ShopConnect.AllScopes(tokens.Scopes)) return Back(shops, "refused");
        var shopify = new ShopifyShop(web, shop, tokens.Token);
        var (data, _, _) = await shopify.GraphAsync("query { shop { name currencyCode } }", null, ctx.RequestAborted);
        try
        {
            await db.ScalarAsync(Caller.Service, "select shop_link_keys($1, 'on', $2, $3, $4, $5, $6)::text",
                [id, vault.Seal(id, "token", tokens.Token), tokens.Refresh is { } r ? vault.Seal(id, "refresh", r) : null, tokens.Until,
                 ShopKit.S(data?["shop"]?["name"]), ShopKit.S(data?["shop"]?["currencyCode"])], ctx.RequestAborted);
        }
        catch (PostgresException e) when (e.MessageText.Contains("online_shop:", StringComparison.Ordinal))
        {
            return Back(shops, "expired");
        }
        var hooks = await ShopConnect.ShopifyHooksAsync(shopify, shops.ShopifyWebhook, ctx.RequestAborted);
        await db.ScalarAsync(Caller.Service, "select shop_link_hooks($1, $2)", [id, Db.Json(hooks.ToJsonString())], ctx.RequestAborted);
        shops.Kick(id);
        return Back(shops, "connected");
    }

    private static async Task<byte[]?> RawAsync(HttpContext ctx)
    {
        if (ctx.Request.ContentLength > MaxHook) return null;
        using var kept = new MemoryStream();
        var buffer = new byte[16384];
        int read;
        while ((read = await ctx.Request.Body.ReadAsync(buffer, ctx.RequestAborted)) > 0)
        {
            if (kept.Length + read > MaxHook) return null;
            kept.Write(buffer, 0, read);
        }
        return kept.ToArray();
    }

    /// <summary>
    /// POST: Shopify's webhooks, each signed with the app's secret: a product changed or deleted, a product's stock changed,
    /// Tyrebiter removed from the shop; and its requests about customers' data (we keep none of its customers') and a shop's
    /// (removed 48 hours after it removed Tyrebiter).
    /// </summary>
    internal static async Task<IResult> ShopifyHook(HttpContext ctx, Db db, ShopSync shops)
    {
        Edge.Private(ctx);
        var body = await RawAsync(ctx);
        if (body is null) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        var h = ctx.Request.Headers;
        string? Header(string name) => h.TryGetValue($"X-Shopify-{name}", out var v) && v.Count > 0 ? v.ToString() : h.TryGetValue($"Shopify-{name}", out var w) && w.Count > 0 ? w.ToString() : null;
        if (!shops.ShopifyReady || !ShopConnect.BodySigned(body, Header("Hmac-Sha256"), shops.ShopifySecret)) return Results.StatusCode(StatusCodes.Status401Unauthorized);
        var shop = Shops.ShopifyDomain(Header("Shop-Domain"));
        if (shop is null) return Results.Ok();
        var n = ShopKit.Parse(Encoding.UTF8.GetString(body));
        switch (Header("Topic"))
        {
            case "products/create" or "products/update" or "products/delete":
                if (ShopKit.Id(n?["id"]) is { } product)
                    await db.ScalarAsync(Caller.Service, "select shop_webhook('shopify', $1, null, 'products', $2, null)::text", [shop, new[] { product }], ctx.RequestAborted);
                break;
            case "inventory_levels/update":
                if (ShopKit.Id(n?["inventory_item_id"]) is { } inventory)
                    await db.ScalarAsync(Caller.Service, "select shop_webhook('shopify', $1, null, 'inventory', null, $2)::text", [shop, new[] { inventory }], ctx.RequestAborted);
                break;
            case "app/uninstalled":
                await db.ScalarAsync(Caller.Service, "select shop_webhook('shopify', $1, null, 'uninstalled', null, null)::text", [shop], ctx.RequestAborted);
                break;
            case "shop/redact":
                await db.ScalarAsync(Caller.Service, "select shop_redact($1)", [shop], ctx.RequestAborted);
                break;
            // customers/data_request and customers/redact: a shop's customers' data is never read or kept here
        }
        return Results.Ok();
    }

    /// <summary>
    /// POST: a WooCommerce shop's key and secret, which it sends us once the business has approved Tyrebiter (its user_id is
    /// our one-time token): kept sealed, to be checked by the clock (the shop is still waiting on this answer).
    /// </summary>
    internal static async Task<IResult> WooKeys(HttpContext ctx, Db db, ShopSync shops, ShopVault vault)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx, 16 * 1024);
        var state = b.Text("user_id") ?? (b["user_id"] is JsonValue u ? Js.String(u) : null);
        var key = b.Text("consumer_key");
        var secret = b.Text("consumer_secret");
        if (state is not { Length: > 0 and <= 200 } || key is not { Length: > 3 and <= 200 } || secret is not { Length: > 3 and <= 200 }
            || !key.StartsWith("ck_", StringComparison.Ordinal) || !secret.StartsWith("cs_", StringComparison.Ordinal) || !(b.Text("key_permissions") ?? "").Contains("write", StringComparison.Ordinal))
            return Results.BadRequest(new { error = Shops.Said("keys") });
        var link = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select shop_link_by_state($1)::text", [ShopConnect.Hash(state)], ctx.RequestAborted) ?? "null") as JsonObject;
        if (link is null || ShopKit.S(link["platform"]) != "woocommerce" || !shops.WooReady) return Results.NotFound(new { error = Shops.Said("expired") });
        var id = (long)Js.Number(link["id"]);
        await db.ScalarAsync(Caller.Service, "select shop_link_keys($1, 'checking', $2, null, null, null, null)::text",
            [id, vault.Seal(id, "token", $"{key}:{secret}")], ctx.RequestAborted);
        shops.Kick(id);
        return Results.Ok(new { ok = true });
    }

    /// <summary>
    /// POST: a WooCommerce shop's webhooks, each signed with its connection's own secret: a product made, changed or deleted,
    /// or an order (its products' stock changed). Its first call (just its id) is a ping. One for a connection that isn't
    /// on is "gone", which WooCommerce takes as its cue to stop sending it.
    /// </summary>
    internal static async Task<IResult> WooHook(HttpContext ctx, long link, Db db, ShopVault vault)
    {
        Edge.Private(ctx);
        var body = await RawAsync(ctx);
        if (body is null) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
        var text = Encoding.UTF8.GetString(body);
        if (text.StartsWith("webhook_id=", StringComparison.Ordinal)) return Results.Ok();
        var sealedSecret = await db.ScalarAsync(Caller.Service, "select shop_link_secret($1)", [link], ctx.RequestAborted);
        if (vault.Open(link, "hook", sealedSecret) is not { } secret) return Results.StatusCode(StatusCodes.Status410Gone);
        var h = ctx.Request.Headers;
        if (!ShopConnect.BodySigned(body, h["X-WC-Webhook-Signature"].ToString(), secret)) return Results.StatusCode(StatusCodes.Status401Unauthorized);
        var n = ShopKit.Parse(text);
        var products = new List<string>();
        var topic = h["X-WC-Webhook-Topic"].ToString();
        if (topic.StartsWith("product.", StringComparison.Ordinal))
        {
            // a product, or one of its options (whose product it is)
            if (ShopKit.Id(n?["parent_id"]) is { } parent && parent != "0") products.Add(parent);
            else if (ShopKit.Id(n?["id"]) is { } product) products.Add(product);
        }
        else if (topic.StartsWith("order.", StringComparison.Ordinal))
        {
            foreach (var line in (n?["line_items"] as JsonArray ?? []).Take(100))
                if (ShopKit.Id(line?["product_id"]) is { } product && product != "0") products.Add(product);
        }
        if (products.Count > 0)
            await db.ScalarAsync(Caller.Service, "select shop_webhook('woocommerce', null, $1, 'products', $2, null)::text", [link, products.Distinct().ToArray()], ctx.RequestAborted);
        return Results.Ok();
    }
}
