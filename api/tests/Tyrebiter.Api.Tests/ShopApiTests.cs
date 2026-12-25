using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// A Shopify shop and a WooCommerce shop as a test wants them (migration 139): Shopify's OAuth token endpoint and Admin
/// API (GraphQL: its products a page at a time or by id, orders made and cancelled, webhooks), and WooCommerce's site and
/// REST API (wc/v3: its settings, products and their options, webhooks, orders). Everything asked is kept.
/// </summary>
internal sealed class FakeShops : IShopWeb
{
    public const string Shopify = "pia-parts.myshopify.com";
    public const string Woo = "https://woo-parts.example.com.au";
    public const string ClientId = "test-client";
    public const string ClientSecret = "test-secret";
    public const string Ck = "ck_0123456789abcdef0123456789abcdef01234567";
    public const string Cs = "cs_0123456789abcdef0123456789abcdef01234567";

    public ConcurrentQueue<ShopCall> Calls { get; } = new();
    public Dictionary<string, JsonObject> Products { get; } = new(StringComparer.Ordinal);
    public List<JsonNode> Orders { get; } = [];
    public List<string> Cancelled { get; } = [];
    public List<JsonNode> Hooks { get; } = [];
    public List<string> Unhooked { get; } = [];
    public SortedDictionary<long, JsonObject> WooProducts { get; } = [];
    public Dictionary<long, JsonArray> WooVariations { get; } = [];
    public bool Refuse { get; set; }
    public string Token { get; private set; } = "shpat_0";
    public string Refresh { get; private set; } = "shprt_0";
    public int Refreshes { get; private set; }
    public int Expires { get; set; } = 3600;

    private static ShopReply Reply(int status, JsonNode? body, Dictionary<string, string>? headers = null) =>
        new(status, body?.ToJsonString() ?? "", headers ?? new Dictionary<string, string>());

    public Task<ShopReply> SendAsync(ShopCall call, CancellationToken ct = default)
    {
        Calls.Enqueue(call);
        lock (this) return Task.FromResult(Answer(call));
    }

    private ShopReply Answer(ShopCall call)
    {
        var uri = new Uri(call.Url);
        if (uri.Host == Shopify) return ShopifyAnswer(call, uri);
        if (call.Url.StartsWith(Woo, StringComparison.Ordinal)) return WooAnswer(call, uri);
        return ShopReply.Failed("unreachable");
    }

    private static Dictionary<string, string> Form(string? body) =>
        (body ?? "").Split('&', StringSplitOptions.RemoveEmptyEntries).Select((p) => p.Split('=', 2))
            .ToDictionary((p) => Uri.UnescapeDataString(p[0]), (p) => p.Length > 1 ? Uri.UnescapeDataString(p[1]) : "", StringComparer.Ordinal);

    private ShopReply ShopifyAnswer(ShopCall call, Uri uri)
    {
        if (uri.AbsolutePath == "/admin/oauth/access_token")
        {
            var f = Form(call.Body);
            if (f.GetValueOrDefault("client_id") != ClientId || f.GetValueOrDefault("client_secret") != ClientSecret) return Reply(400, new JsonObject { ["error"] = "invalid_client" });
            if (f.GetValueOrDefault("grant_type") == "refresh_token")
            {
                if (f.GetValueOrDefault("refresh_token") != Refresh) return Reply(400, new JsonObject { ["error"] = "invalid_grant" });
                Refreshes++;
                Token = $"shpat_{Refreshes}";
                Refresh = $"shprt_{Refreshes}";
            }
            else if (f.GetValueOrDefault("code") != "good-code" || f.GetValueOrDefault("expiring") != "1")
            {
                return Reply(400, new JsonObject { ["error"] = "invalid_request" });
            }
            return Reply(200, new JsonObject
            {
                ["access_token"] = Token, ["scope"] = "read_products,read_inventory,write_orders", ["expires_in"] = Expires,
                ["refresh_token"] = Refresh, ["refresh_token_expires_in"] = 7776000,
            });
        }
        if (uri.AbsolutePath != $"/admin/api/{Shops.Shopify.Version}/graphql.json") return Reply(404, null);
        if (Refuse || call.Headers?.GetValueOrDefault("X-Shopify-Access-Token") != Token) return Reply(401, new JsonObject { ["errors"] = "[API] Invalid API key or access token" });
        var body = JsonNode.Parse(call.Body!)!;
        var q = (string)body["query"]!;
        var v = body["variables"];
        JsonObject Data(JsonObject d) => new() { ["data"] = d };
        if (q.Contains("orderCreate", StringComparison.Ordinal))
        {
            Orders.Add(v!.DeepClone());
            return Reply(200, Data(new JsonObject
            {
                ["orderCreate"] = new JsonObject
                {
                    ["userErrors"] = new JsonArray(), ["order"] = new JsonObject { ["id"] = $"gid://shopify/Order/{9000 + Orders.Count}", ["name"] = $"#{1000 + Orders.Count}" },
                },
            }));
        }
        if (q.Contains("orderCancel", StringComparison.Ordinal))
        {
            Cancelled.Add((string)v!["orderId"]!);
            return Reply(200, Data(new JsonObject { ["orderCancel"] = new JsonObject { ["job"] = new JsonObject { ["id"] = "gid://shopify/Job/1" }, ["orderCancelUserErrors"] = new JsonArray() } }));
        }
        if (q.Contains("webhookSubscriptionCreate", StringComparison.Ordinal))
        {
            Hooks.Add(v!.DeepClone());
            return Reply(200, Data(new JsonObject
            {
                ["webhookSubscriptionCreate"] = new JsonObject
                {
                    ["webhookSubscription"] = new JsonObject { ["id"] = $"gid://shopify/WebhookSubscription/{Hooks.Count}" }, ["userErrors"] = new JsonArray(),
                },
            }));
        }
        if (q.Contains("nodes(ids", StringComparison.Ordinal))
        {
            var nodes = new JsonArray(v!["ids"]!.AsArray().Select((i) => Products.TryGetValue(((string)i!).Split('/')[^1], out var p) ? p.DeepClone() : null).ToArray());
            return Reply(200, Data(new JsonObject { ["nodes"] = nodes }));
        }
        var shop = new JsonObject { ["name"] = "Pia Parts", ["currencyCode"] = "AUD" };
        if (q.Contains("products(first", StringComparison.Ordinal))
        {
            var all = Products.Values.Where((p) => (string?)p["status"] == "ACTIVE").OrderBy((p) => long.Parse((string)p["legacyResourceId"]!, CultureInfo.InvariantCulture)).ToList();
            var from = v?["after"] is JsonValue a ? int.Parse((string)a!, CultureInfo.InvariantCulture) : 0;
            var page = all.Skip(from).Take(8).ToList();
            var next = from + page.Count;
            return Reply(200, Data(new JsonObject
            {
                ["shop"] = shop,
                ["products"] = new JsonObject
                {
                    ["pageInfo"] = new JsonObject { ["hasNextPage"] = next < all.Count, ["endCursor"] = next.ToString(CultureInfo.InvariantCulture) },
                    ["nodes"] = new JsonArray(page.Select((p) => (JsonNode?)p.DeepClone()).ToArray()),
                },
            }));
        }
        return Reply(200, Data(new JsonObject { ["shop"] = shop }));
    }

    private ShopReply WooAnswer(ShopCall call, Uri uri)
    {
        var path = uri.AbsolutePath;
        if (path == "/" && call.Method == HttpMethod.Get)
            return new ShopReply(200, "<html><body>Woo Parts</body></html>", new Dictionary<string, string> { ["link"] = $"<{Woo}/wp-json/>; rel=\"https://api.w.org/\"" });
        if (path == "/wp-json/") return Reply(200, new JsonObject { ["name"] = "Woo Parts", ["namespaces"] = new JsonArray("oembed/1.0", "wc/v3", "wp/v2") });
        if (!path.StartsWith("/wp-json/wc/v3/", StringComparison.Ordinal)) return Reply(404, null);
        var expected = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes($"{Ck}:{Cs}"));
        if (Refuse || call.Headers?.GetValueOrDefault("Authorization") != expected) return Reply(401, new JsonObject { ["code"] = "woocommerce_rest_cannot_view", ["message"] = "Sorry, you cannot list resources." });
        var route = path["/wp-json/wc/v3/".Length..];
        var query = Form(uri.Query.TrimStart('?'));
        if (route == "settings/general") return Reply(200, new JsonArray(new JsonObject { ["id"] = "woocommerce_currency", ["value"] = "AUD" }));
        if (route == "webhooks" && call.Method == HttpMethod.Post)
        {
            Hooks.Add(JsonNode.Parse(call.Body!)!);
            return Reply(201, new JsonObject { ["id"] = 70 + Hooks.Count });
        }
        if (route.StartsWith("webhooks/", StringComparison.Ordinal) && call.Method == HttpMethod.Delete)
        {
            Unhooked.Add(route["webhooks/".Length..]);
            return Reply(200, new JsonObject());
        }
        if (route == "orders" && call.Method == HttpMethod.Post)
        {
            Orders.Add(JsonNode.Parse(call.Body!)!);
            return Reply(201, new JsonObject { ["id"] = 500 + Orders.Count, ["number"] = (500 + Orders.Count).ToString(CultureInfo.InvariantCulture) });
        }
        if (route.StartsWith("orders/", StringComparison.Ordinal) && call.Method == HttpMethod.Put)
        {
            Cancelled.Add(route["orders/".Length..]);
            return Reply(200, new JsonObject { ["id"] = long.Parse(route["orders/".Length..], CultureInfo.InvariantCulture), ["status"] = "cancelled" });
        }
        if (route.EndsWith("/variations", StringComparison.Ordinal))
        {
            var id = long.Parse(route.Split('/')[1], CultureInfo.InvariantCulture);
            return Reply(200, WooVariations.TryGetValue(id, out var vs) ? vs.DeepClone() : new JsonArray());
        }
        if (route == "products")
        {
            if (query.TryGetValue("include", out var include))
            {
                var ids = include.Split(',').Select((x) => long.Parse(x, CultureInfo.InvariantCulture)).ToHashSet();
                return Reply(200, new JsonArray(WooProducts.Where((kv) => ids.Contains(kv.Key)).Select((kv) => (JsonNode?)kv.Value.DeepClone()).ToArray()));
            }
            var all = WooProducts.Values.Where((p) => (string?)p["status"] == "publish").ToList();
            var per = int.Parse(query["per_page"], CultureInfo.InvariantCulture);
            var page = int.Parse(query["page"], CultureInfo.InvariantCulture);
            var pages = Math.Max(1, (int)Math.Ceiling(all.Count / (double)per));
            return Reply(200, new JsonArray(all.Skip((page - 1) * per).Take(per).Select((p) => (JsonNode?)p.DeepClone()).ToArray()),
                new Dictionary<string, string> { ["x-wp-totalpages"] = pages.ToString(CultureInfo.InvariantCulture) });
        }
        return Reply(404, null);
    }

    /// <summary>A Shopify product as its Admin API gives it: its options (each its own variant, with its stock item), or none.</summary>
    public static JsonObject ShopifyProduct(long id, string title, string type, params (long Variant, long Inventory, string? Option, string Price, int Stock, bool Tracked)[] variants) => new()
    {
        ["id"] = $"gid://shopify/Product/{id}", ["legacyResourceId"] = id.ToString(CultureInfo.InvariantCulture), ["title"] = title,
        ["descriptionHtml"] = "<p>Genuine part, brand new in its box.</p><ul><li>Fits a Toyota HiLux from 2005 to 2015</li></ul><script>alert(1)</script>",
        ["productType"] = type, ["onlineStoreUrl"] = $"https://piaparts.example/products/{id}", ["status"] = "ACTIVE",
        ["media"] = new JsonObject { ["nodes"] = new JsonArray() },
        ["variants"] = new JsonObject
        {
            ["nodes"] = new JsonArray(variants.Select((v) => (JsonNode?)new JsonObject
            {
                ["legacyResourceId"] = v.Variant.ToString(CultureInfo.InvariantCulture), ["title"] = v.Option ?? "Default Title", ["sku"] = $"SKU-{v.Variant}",
                ["price"] = v.Price, ["inventoryQuantity"] = v.Stock,
                ["inventoryItem"] = new JsonObject { ["legacyResourceId"] = v.Inventory.ToString(CultureInfo.InvariantCulture), ["tracked"] = v.Tracked },
                ["selectedOptions"] = new JsonArray(v.Option is null
                    ? new JsonObject { ["name"] = "Title", ["value"] = "Default Title" }
                    : new JsonObject { ["name"] = "Position", ["value"] = v.Option }),
            }).ToArray()),
        },
    };

    public void SetStock(string product, long variant, int stock)
    {
        lock (this)
            foreach (var n in Products[product]["variants"]!["nodes"]!.AsArray())
                if ((string?)n!["legacyResourceId"] == variant.ToString(CultureInfo.InvariantCulture)) n["inventoryQuantity"] = stock;
    }
}

/// <summary>
/// A business's own online shop (migration 139), the way Trade Me's Trade Runner connects one: connecting a Shopify shop
/// (Tyrebiter's app approved in it, its signed callback, its tokens refreshed) and a WooCommerce shop (found where its
/// WordPress is, its keys sent to us), its products read and chosen, their listings made with a stock file's own rules,
/// stock kept in step both ways (its webhooks; each sale sent to it as an order, and cancelled there when it's cancelled
/// here), who on the team can do what, and disconnecting.
/// </summary>
[Collection("api")]
public sealed class ShopApiTests(ApiFactory api)
{
    private static int mobiles;

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(At(path), body);

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private async Task<Guid> MemberAsync(string email, bool business = false)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Pia', last_name = 'Parts', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0476{Interlocked.Increment(ref mobiles) + 600000:D6}");
        if (business) await api.Database.RunAsync("update profiles set company_name = 'Pia Parts Pty Ltd', abn = '51824753556' where id = $1", id);
        return id;
    }

    private static HttpClient Signed(HttpClient client, Guid user, string email)
    {
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email));
        return client;
    }

    private static readonly string[] AllAcks = ["stock", "price", "duties", "true", "handover"];

    private static readonly object Address = new { name = "Mel Ship", line1 = "12 Example St", line2 = "", suburb = "Paddington", state = "QLD", postcode = "4064" };

    /// <summary>A parts business: its store on show, its stock settings finished, and a shipping template.</summary>
    private async Task<(long Store, long Template)> BusinessAsync(HttpClient client)
    {
        var slug = "shop-" + Guid.NewGuid().ToString("N")[..10];
        var id = (long)(await Json(await Post(client, "/api/stores", new { slug, name = "Pia Parts" })))["id"]!;
        await api.Database.RunAsync("update stores set approval = 'approved', decided_at = now() where id = $1", id);
        Assert.True((bool)(await Json(await Post(client, "/api/stores/subscribe", new { })))["live"]!);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/dealer/stock-upload", new { op = "settings", gst = true, suburb = "Eagle Farm", state = "QLD", postcode = "4009", acks = AllAcks })).StatusCode);
        var saved = await Json(await Post(client, "/api/seller/shipping-templates", new
        {
            op = "save", template = new { name = "Courier parcel", pickup = "allowed", shipping = new[] { new { label = "Courier Australia-wide", cost = 15 } } },
        }));
        return (id, (long)saved["id"]!);
    }

    private ShopHost Host(FakeShops shops, bool shopify = true) => new(api, shops, shopify);

    /// <summary>The test server with the fake shops, Shopify's app set up (or not), and the clock's syncs only when the test runs them.</summary>
    private sealed class ShopHost(ApiFactory api, FakeShops shops, bool shopify) : IDisposable
    {
        public readonly Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> App = api.WithWebHostBuilder((b) =>
        {
            b.UseSetting("Site:TestMode", "true");
            b.UseSetting("Site:SiteUrl", "https://tyrebiter.example");
            b.UseSetting("Shops:Kick", "false");
            if (shopify)
            {
                b.UseSetting("Shops:ShopifyClientId", FakeShops.ClientId);
                b.UseSetting("Shops:ShopifyClientSecret", FakeShops.ClientSecret);
            }
            b.ConfigureTestServices((s) => s.AddSingleton<IShopWeb>(shops));
        });

        public ShopSync Sync => App.Services.GetRequiredService<ShopSync>();

        public void Dispose() => App.Dispose();
    }

    /// <summary>Shopify's callback, as Shopify sends the business back: its parts, each escaped, signed with the app's secret.</summary>
    private static string Callback(string state, string code = "good-code", string shop = FakeShops.Shopify, string secret = FakeShops.ClientSecret)
    {
        var parts = new SortedDictionary<string, string>(StringComparer.Ordinal)
        {
            ["code"] = code, ["host"] = Convert.ToBase64String(Encoding.UTF8.GetBytes($"admin.shopify.com/store/{shop.Split('.')[0]}")), ["shop"] = shop, ["state"] = state,
            ["timestamp"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture),
        };
        var query = string.Join('&', parts.Select((kv) => $"{kv.Key}={Uri.EscapeDataString(kv.Value)}"));
        var hmac = Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(query)));
        return $"/api/shops/shopify/callback?{query}&hmac={hmac}";
    }

    private static string QueryOf(string url, string key) =>
        Uri.UnescapeDataString(new Uri(url).Query.TrimStart('?').Split('&').First((p) => p.StartsWith(key + "=", StringComparison.Ordinal))[(key.Length + 1)..]);

    private static HttpRequestMessage ShopifyHook(string topic, JsonObject body, string secret = FakeShops.ClientSecret)
    {
        var bytes = Encoding.UTF8.GetBytes(body.ToJsonString());
        var req = new HttpRequestMessage(HttpMethod.Post, At("/api/shops/shopify/webhook")) { Content = new ByteArrayContent(bytes) };
        req.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        req.Headers.Add("X-Shopify-Topic", topic);
        req.Headers.Add("X-Shopify-Shop-Domain", FakeShops.Shopify);
        req.Headers.Add("X-Shopify-Hmac-Sha256", Convert.ToBase64String(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), bytes)));
        return req;
    }

    private async Task<long> LotOf(long item) =>
        (long)(await api.Database.RunAsync("select id from lots where shop_item = $1 and status in ('draft', 'scheduled', 'live') order by id desc limit 1", item) ?? 0L);

    private async Task<long> ItemOf(long link, string product, string variant) =>
        (long)(await api.Database.RunAsync("select id from shop_items where link_id = $1 and product = $2 and variant = $3", link, product, variant) ?? 0L);

    [Fact]
    public async Task AShopifyShopIsConnectedItsProductsListAndItsStockStaysInStepBothWays()
    {
        var shops = new FakeShops();
        shops.Products["101"] = FakeShops.ShopifyProduct(101, "Brake pads", "Brakes", (1011, 51011, "Front", "59.95", 5, true), (1012, 51012, "Rear", "49.50", 3, true));
        shops.Products["102"] = FakeShops.ShopifyProduct(102, "Pioneer head unit with Apple CarPlay", "Audio", (1021, 51021, null, "289.00", 2, true));
        shops.Products["103"] = FakeShops.ShopifyProduct(103, "Seat covers", "Interior", (1031, 51031, null, "79.00", 0, false));
        using var host = Host(shops);
        var sync = host.Sync;
        var owner = await MemberAsync("shop-owner@example.com", business: true);
        var client = Signed(host.App.CreateClient(), owner, "shop-owner@example.com");
        var (store, template) = await BusinessAsync(client);

        // nothing connected yet; Shopify can be
        var home = await Json(await client.GetAsync(At("/api/dealer/shop")));
        Assert.Null(home["link"]);
        Assert.True((bool)home["ready"]!["shopify"]! && (bool)home["ready"]!["woocommerce"]!);
        Assert.Equal("Courier parcel", (string?)home["templates"]![0]!["name"]);

        // connecting: the seller terms agreed, the shop's address read as Shopify writes it
        var version = (string)home["version"]!;
        Assert.Equal(Shops.Said("agree"), await ErrorOf(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "shopify", shop = "pia-parts", version })));
        Assert.Equal(Shops.Said("terms"), await ErrorOf(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "shopify", shop = "pia-parts", agree = true, version = "old" })));
        Assert.Equal(Shops.Said("badShopify"), await ErrorOf(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "shopify", shop = "not a shop!", agree = true, version })));
        var connect = await Json(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "shopify", shop = "https://admin.shopify.com/store/pia-parts/products", agree = true, version }));
        var go = (string)connect["go"]!;
        Assert.StartsWith($"https://{FakeShops.Shopify}/admin/oauth/authorize?", go, StringComparison.Ordinal);
        Assert.Equal((FakeShops.ClientId, "read_products,read_inventory,write_orders", "https://tyrebiter.example/api/shops/shopify/callback"),
            (QueryOf(go, "client_id"), QueryOf(go, "scope"), QueryOf(go, "redirect_uri")));
        var state = QueryOf(go, "state");
        Assert.Equal("connecting", (string?)connect["link"]!["status"]);
        // only the token's hash is kept
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from shop_links where state_hash = $1", state));

        // back from Shopify: its signature, the token, then the code traded for the shop's tokens
        var nofollow = host.App.CreateClient(new() { AllowAutoRedirect = false });
        async Task<string> Back(string path) => (await nofollow.GetAsync(At(path))).Headers.Location!.ToString();
        Assert.Equal("https://tyrebiter.example/dealer/shop?back=expired", await Back(Callback(state, secret: "someone-else")));
        Assert.Equal("https://tyrebiter.example/dealer/shop?back=expired", await Back(Callback("not-our-state")));
        Assert.Equal("https://tyrebiter.example/dealer/shop?back=expired", await Back(Callback(state, shop: "other-shop.myshopify.com")));
        Assert.Equal("https://tyrebiter.example/dealer/shop?back=failed", await Back(Callback(state, code: "bad-code")));
        Assert.Equal("https://tyrebiter.example/dealer/shop?back=connected", await Back(Callback(state)));
        Assert.Equal("https://tyrebiter.example/dealer/shop?back=expired", await Back(Callback(state)));
        var link = (long)(await api.Database.RunAsync("select id from shop_links where store_id = $1 and status = 'on'", store))!;
        Assert.Equal("on|Pia Parts|AUD|t|f", (string?)await api.Database.RunAsync(
            "select concat_ws('|', status, shop_name, currency, case when token_until > now() then 't' else 'f' end, case when position('shpat' in convert_from(token, 'latin1')) > 0 then 't' else 'f' end) from shop_links where id = $1", link));
        // its webhooks, to our one address
        Assert.Equal(Shops.Shopify.Topics, shops.Hooks.Select((h) => (string)h["topic"]!));
        Assert.All(shops.Hooks, (h) => Assert.Equal("https://tyrebiter.example/api/shops/shopify/webhook", (string?)h["uri"]));
        Assert.Equal(1L, await api.Database.RunAsync("select count(*) from store_activity where store_id = $1 and action = 'shop_connect'", store));

        // its products read; nothing lists until the business chooses its settings and its products
        var r = await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(1, (int)r["done"]!);
        var page = await Json(await client.GetAsync(At("/api/dealer/shop/products?show=all")));
        Assert.Equal(4, (int)page["total"]!);
        var items = page["items"]!.AsArray().ToDictionary((i) => (string)i!["title_here"]!, (i) => i!.AsObject());
        Assert.Equal(["Brake pads – Front", "Brake pads – Rear", "Pioneer head unit with Apple CarPlay", "Seat covers"], items.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(("off", 60, 5), ((string)items["Brake pads – Front"]["state"]!, (int)items["Brake pads – Front"]["price_here"]!, (int)items["Brake pads – Front"]["stock"]!));
        Assert.Equal("Genuine part, brand new in its box.\n\n• Fits a Toyota HiLux from 2005 to 2015", (string?)await api.Database.RunAsync(
            "select body from shop_items where link_id = $1 and variant = '1011'", link));
        var front = await ItemOf(link, "101", "1011");
        var rear = await ItemOf(link, "101", "1012");
        var stereo = await ItemOf(link, "102", "1021");
        var covers = await ItemOf(link, "103", "1031");

        // the settings: a category for each product type, a shipping template; a role without stock uploads can't
        var sales = await MemberAsync("shop-sales@example.com");
        var stockPerson = await MemberAsync("shop-stock@example.com");
        await api.Database.RunAsync("insert into store_team (store_id, email, user_id, role, status, joined_at) values ($1, 'shop-sales@example.com', $2, 'sales', 'active', now()), ($1, 'shop-stock@example.com', $3, 'stock', 'active', now())",
            store, sales, stockPerson);
        var salesClient = Signed(host.App.CreateClient(), sales, "shop-sales@example.com");
        var stockClient = Signed(host.App.CreateClient(), stockPerson, "shop-stock@example.com");
        Assert.Equal(HttpStatusCode.Forbidden, (await salesClient.GetAsync(At("/api/dealer/shop"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(stockClient, "/api/dealer/shop", new { op = "connect", platform = "shopify", shop = "x", agree = true, version })).StatusCode);
        Assert.Equal(Shops.Said("badItem"), await ErrorOf(await Post(stockClient, "/api/dealer/shop", new { op = "settings", settings = new { category = "car-parts", kind = "toasters", template } })));
        Assert.Contains("shipping templates", await ErrorOf(await Post(stockClient, "/api/dealer/shop", new { op = "settings", settings = new { category = "car-parts", kind = "engine", template = 999999 } })), StringComparison.Ordinal);
        var settings = await Json(await Post(stockClient, "/api/dealer/shop", new
        {
            op = "settings",
            settings = new { category = "car-parts", kind = "engine", condition = "new", template, auto = false, round = "nearest", adjust = 0, map = new Dictionary<string, object> { ["Audio"] = new { category = "car-stereos", kind = "head-unit" } } },
        }));
        Assert.Equal(("car-parts", "car-stereos"), ((string?)settings["settings"]!["category"], (string?)settings["settings"]!["map"]!["Audio"]!["category"]));

        // the business chooses three, and changes the rear pads' title for Tyrebiter; the seat covers aren't counted in the shop
        Assert.Equal(4, (int)(await Json(await Post(stockClient, "/api/dealer/shop", new { op = "items", ids = new[] { front, rear, stereo, covers }, listed = true })))["changed"]!);
        Assert.Equal("The title is 5 to 80 characters.", await ErrorOf(await Post(stockClient, "/api/dealer/shop", new { op = "item", id = rear, title = "Pads" })));
        Assert.Equal(HttpStatusCode.OK, (await Post(stockClient, "/api/dealer/shop", new { op = "item", id = rear, title = "Rear brake pads, ceramic", price = 55 })).StatusCode);
        r = await sync.RunAsync(TimeSpan.FromSeconds(30));
        var frontLot = await LotOf(front);
        var rearLot = await LotOf(rear);
        var stereoLot = await LotOf(stereo);
        Assert.True(frontLot > 0 && rearLot > 0 && stereoLot > 0, r.ToJsonString());
        Assert.Equal(0L, await LotOf(covers));
        Assert.Equal($"live|buynow|SHOP-{front}|Brake pads – Front|60|5|car-parts|engine|new", (string?)await api.Database.RunAsync(
            "select concat_ws('|', status, method, stock_ref, title, trim_scale(buy_now_price), quantity, category, kind, condition) from lots where id = $1", frontLot));
        Assert.Equal("Rear brake pads, ceramic|55|3", (string?)await api.Database.RunAsync("select concat_ws('|', title, trim_scale(buy_now_price), quantity) from lots where id = $1", rearLot));
        Assert.Equal("car-stereos|head-unit|289", (string?)await api.Database.RunAsync("select concat_ws('|', category, kind, trim_scale(buy_now_price)) from lots where id = $1", stereoLot));
        Assert.Equal(template, (long)(await api.Database.RunAsync("select ship_template from lots where id = $1", frontLot))!);
        page = await Json(await client.GetAsync(At("/api/dealer/shop/products?show=problems")));
        Assert.Equal(("untracked", covers), ((string)page["items"]![0]!["state"]!, (long)page["items"]![0]!["id"]!));
        // a stock file never sees the shop's listings, and can't use their stock numbers
        Assert.DoesNotContain($"SHOP-{front}", (string)(await api.Database.RunAsync("select stock_current($1)::text", owner))!, StringComparison.Ordinal);
        var check = await Json(await Post(client, "/api/dealer/stock-upload", new { op = "check", text = $"Stock number,Category,Kind,Title,Description,Price,Quantity,Condition,Shipping template\nSHOP-{front},Car parts,Engine,Brake pads for a HiLux,Genuine brake pads for a Toyota HiLux.,40,2,New,Courier parcel\n" }));
        Assert.Equal(Stock.Words("shopRef"), (string?)check["problems"]![0]!["why"]);

        // its stock changes in the shop: its webhook, signed, names the stock item, and the listing follows
        shops.SetStock("101", 1011, 2);
        var unsigned = ShopifyHook("inventory_levels/update", new JsonObject { ["inventory_item_id"] = 51011, ["available"] = 2 }, secret: "someone-else");
        Assert.Equal(HttpStatusCode.Unauthorized, (await host.App.CreateClient().SendAsync(unsigned)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.App.CreateClient().SendAsync(ShopifyHook("inventory_levels/update", new JsonObject { ["inventory_item_id"] = 51011, ["available"] = 2 }))).StatusCode);
        Assert.True((bool)(await api.Database.RunAsync("select check_due from shop_items where id = $1", front))!);
        await api.Database.RunAsync("update shop_links set due_at = now() where id = $1", link);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(2, (int)(await api.Database.RunAsync("select quantity from lots where id = $1", frontLot))!);

        // a sale on Tyrebiter goes to the shop as an order for it to send, waiting for payment, its stock taken there
        var buyer = await MemberAsync("shop-buyer@example.com");
        var buyerClient = Signed(host.App.CreateClient(), buyer, "shop-buyer@example.com");
        var bought = await Json(await Post(buyerClient, "/api/buy-now", new { lotId = frontLot, quantity = 1, delivery = "ship:0", shipTo = Address }));
        var invoice = (string)bought["invoiceId"]!;
        Assert.Equal("waiting|1", (string?)await api.Database.RunAsync("select status || '|' || quantity from shop_orders where invoice_id = $1::uuid", invoice));
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        var order = shops.Orders.Single()["order"]!;
        var reference = (string)(await api.Database.RunAsync("select ref from invoices where id = $1::uuid", invoice))!;
        Assert.Equal(("gid://shopify/ProductVariant/1011", 1, "60.00", "AUD"), ((string)order["lineItems"]![0]!["variantId"]!, (int)order["lineItems"]![0]!["quantity"]!,
            (string)order["lineItems"]![0]!["priceSet"]!["shopMoney"]!["amount"]!, (string)order["currency"]!));
        Assert.Equal(("PENDING", true, false, reference), ((string)order["financialStatus"]!, (bool)order["taxesIncluded"]!, (bool)order["buyerAcceptsMarketing"]!, (string)order["sourceIdentifier"]!));
        Assert.Equal(("Courier Australia-wide", "15.00"), ((string)order["shippingLines"]![0]!["title"]!, (string)order["shippingLines"]![0]!["priceSet"]!["shopMoney"]!["amount"]!));
        Assert.Equal(("Mel", "Ship", "QLD", "4064", "AU"), ((string)order["shippingAddress"]!["firstName"]!, (string)order["shippingAddress"]!["lastName"]!,
            (string)order["shippingAddress"]!["provinceCode"]!, (string)order["shippingAddress"]!["zip"]!, (string)order["shippingAddress"]!["countryCode"]!));
        Assert.Equal("shop-buyer@example.com", (string?)order["email"]);
        Assert.StartsWith("+614", (string?)order["phone"], StringComparison.Ordinal);
        Assert.Contains(reference, (string)order["note"]!, StringComparison.Ordinal);
        Assert.Equal(("DECREMENT_IGNORING_POLICY", false), ((string)shops.Orders.Single()["options"]!["inventoryBehaviour"]!, (bool)shops.Orders.Single()["options"]!["sendReceipt"]!));
        Assert.Equal("sent|#1001|1", (string?)await api.Database.RunAsync(
            "select o.status || '|' || o.shop_number || '|' || i.stock from shop_orders o join shop_items i on i.id = o.item_id where o.invoice_id = $1::uuid", invoice));
        home = await Json(await client.GetAsync(At("/api/dealer/shop")));
        Assert.Equal(("sent", "#1001", reference), ((string)home["orders"]![0]!["status"]!, (string)home["orders"]![0]!["number"]!, (string)home["orders"]![0]!["ref"]!));

        // cancelled on Tyrebiter: cancelled in the shop too, its stock put back there
        await api.Database.RunAsync("update invoices set status = 'cancelled' where id = $1::uuid", invoice);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(["gid://shopify/Order/9001"], shops.Cancelled);
        Assert.Equal("cancelled|2", (string?)await api.Database.RunAsync(
            "select o.status || '|' || i.stock from shop_orders o join shop_items i on i.id = o.item_id where o.invoice_id = $1::uuid", invoice));

        // its access token runs out within the hour: refreshed (each refresh a new pair), and kept
        await api.Database.RunAsync("update shop_links set token_until = now() + interval '1 minute', due_at = now() where id = $1", link);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(1, shops.Refreshes);
        Assert.True((bool)(await api.Database.RunAsync("select token_until > now() + interval '30 minutes' from shop_links where id = $1", link))!);

        // taken off Tyrebiter by hand: it stays off (and says why) until the business lists it again
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/api/seller/sale", new { action = "end", lotId = rearLot, reason = "not_selling" })).StatusCode);
        await api.Database.RunAsync("update shop_links set due_at = now() where id = $1", link);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal("f|You took it off Tyrebiter. List it again here when you're ready.", (string?)await api.Database.RunAsync(
            "select case when listed then 't' else 'f' end || '|' || problem from shop_items where id = $1", rear));
        Assert.Equal(0L, await LotOf(rear));

        // the product deleted from the shop: its listing comes down, said so
        shops.Products.Remove("102");
        Assert.Equal(HttpStatusCode.OK, (await host.App.CreateClient().SendAsync(ShopifyHook("products/delete", new JsonObject { ["id"] = 102 }))).StatusCode);
        await api.Database.RunAsync("update shop_links set due_at = now() where id = $1", link);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal("cancelled|Taken down from your online shop", (string?)await api.Database.RunAsync(
            "select l.status || '|' || p.withdrawn_reason from lots l join lot_private p on p.lot_id = l.id where l.id = $1", stereoLot));
        Assert.False((bool)(await api.Database.RunAsync("select active from shop_items where id = $1", stereo))!);

        // Tyrebiter removed from the shop: disconnected, its business told, its listings coming down
        Assert.Equal(HttpStatusCode.OK, (await host.App.CreateClient().SendAsync(ShopifyHook("app/uninstalled", new JsonObject { ["id"] = 1 }))).StatusCode);
        Assert.Equal("off|uninstalled|t", (string?)await api.Database.RunAsync(
            "select status || '|' || off_why || '|' || case when token is null then 't' else 'f' end from shop_links where id = $1", link));
        Assert.Equal(1L, await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and title = 'Your online shop isn''t connected any more'", owner));
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal("cancelled", (string?)await api.Database.RunAsync("select status from lots where id = $1", frontLot));
        home = await Json(await client.GetAsync(At("/api/dealer/shop")));
        Assert.Equal(("off", "uninstalled"), ((string)home["link"]!["status"]!, (string)home["link"]!["off_why"]!));
        // Shopify's request to remove a shop's data (48 hours after it removed Tyrebiter)
        Assert.Equal(HttpStatusCode.OK, (await host.App.CreateClient().SendAsync(ShopifyHook("shop/redact", new JsonObject { ["shop_domain"] = FakeShops.Shopify }))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.App.CreateClient().SendAsync(ShopifyHook("customers/redact", new JsonObject { ["shop_domain"] = FakeShops.Shopify }))).StatusCode);
    }

    [Fact]
    public async Task AWooCommerceShopIsFoundItsKeysCheckedAndItsSalesSentToIt()
    {
        var shops = new FakeShops();
        shops.WooProducts[201] = new JsonObject
        {
            ["id"] = 201, ["name"] = "Alternator 12V 90A", ["type"] = "simple", ["status"] = "publish", ["permalink"] = $"{FakeShops.Woo}/product/alternator",
            ["description"] = "<p>Bosch alternator, tested and working.</p>", ["short_description"] = "", ["sku"] = "ALT-90", ["price"] = "149.95",
            ["manage_stock"] = true, ["stock_quantity"] = 4, ["images"] = new JsonArray(), ["categories"] = new JsonArray(new JsonObject { ["name"] = "Engine" }),
        };
        shops.WooProducts[202] = new JsonObject
        {
            ["id"] = 202, ["name"] = "Tow bar &amp; tongue", ["type"] = "variable", ["status"] = "publish", ["permalink"] = $"{FakeShops.Woo}/product/tow-bar",
            ["description"] = "<p>Heavy duty tow bar with its tongue and pin.</p>", ["sku"] = "", ["price"] = "", ["manage_stock"] = false, ["stock_quantity"] = null,
            ["images"] = new JsonArray(), ["categories"] = new JsonArray(new JsonObject { ["name"] = "Towing" }),
        };
        shops.WooVariations[202] = new JsonArray(
            new JsonObject { ["id"] = 2021, ["sku"] = "TB-35", ["price"] = "320", ["manage_stock"] = true, ["stock_quantity"] = 2, ["status"] = "publish", ["attributes"] = new JsonArray(new JsonObject { ["option"] = "3.5 t" }) },
            new JsonObject { ["id"] = 2022, ["sku"] = "TB-25", ["price"] = "280", ["manage_stock"] = "parent", ["stock_quantity"] = 5, ["status"] = "publish", ["attributes"] = new JsonArray(new JsonObject { ["option"] = "2.5 t" }) });
        shops.WooProducts[203] = new JsonObject { ["id"] = 203, ["name"] = "Gift card", ["type"] = "external", ["status"] = "publish" };
        using var host = Host(shops, shopify: false);
        var sync = host.Sync;
        var owner = await MemberAsync("woo-owner@example.com", business: true);
        var client = Signed(host.App.CreateClient(), owner, "woo-owner@example.com");
        var (store, template) = await BusinessAsync(client);
        var home = await Json(await client.GetAsync(At("/api/dealer/shop")));
        Assert.False((bool)home["ready"]!["shopify"]!);
        var version = (string)home["version"]!;
        Assert.Equal(Shops.Said("shopifyOff"), await ErrorOf(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "shopify", shop = "pia-parts", agree = true, version })));

        // found where its WordPress is (any page of the shop does), then its own page to approve Tyrebiter
        Assert.Equal(Shops.Said("badWoo"), await ErrorOf(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "woocommerce", shop = "https://10.0.0.5", agree = true, version })));
        Assert.Equal(Shops.Said("notWoo"), await ErrorOf(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "woocommerce", shop = "https://nowhere.example.com.au", agree = true, version })));
        var connect = await Json(await Post(client, "/api/dealer/shop", new { op = "connect", platform = "woocommerce", shop = "woo-parts.example.com.au/wp-admin/", agree = true, version }));
        var go = (string)connect["go"]!;
        Assert.StartsWith($"{FakeShops.Woo}/wc-auth/v1/authorize?app_name=Tyrebiter&scope=read_write", go, StringComparison.Ordinal);
        Assert.Equal(("https://tyrebiter.example/api/shops/woocommerce/keys", "https://tyrebiter.example/dealer/shop?back=woocommerce"), (QueryOf(go, "callback_url"), QueryOf(go, "return_url")));
        Assert.Equal(("connecting", FakeShops.Woo, "Woo Parts"), ((string)connect["link"]!["status"]!, (string)connect["link"]!["shop"]!, (string?)await api.Database.RunAsync(
            "select shop_name from shop_links where id = $1", (long)connect["link"]!["id"]!)));
        var state = QueryOf(go, "user_id");

        // the shop sends its key and secret: kept sealed, checked on the clock
        var anyone = host.App.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await Post(anyone, "/api/shops/woocommerce/keys", new { key_id = 1, user_id = "not-ours", consumer_key = FakeShops.Ck, consumer_secret = FakeShops.Cs, key_permissions = "read_write" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(anyone, "/api/shops/woocommerce/keys", new { key_id = 1, user_id = state, consumer_key = FakeShops.Ck, consumer_secret = FakeShops.Cs, key_permissions = "read" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(anyone, "/api/shops/woocommerce/keys", new { key_id = 1, user_id = state, consumer_key = FakeShops.Ck, consumer_secret = FakeShops.Cs, key_permissions = "read_write" })).StatusCode);
        var link = (long)connect["link"]!["id"]!;
        Assert.Equal("checking", (string?)await api.Database.RunAsync("select status from shop_links where id = $1", link));
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal("on|AUD", (string?)await api.Database.RunAsync("select status || '|' || currency from shop_links where id = $1", link));
        Assert.Equal(Shops.Woo.Topics, shops.Hooks.Select((h) => (string)h["topic"]!));
        Assert.All(shops.Hooks, (h) => Assert.Equal($"https://tyrebiter.example/api/shops/woocommerce/webhook/{link}", (string?)h["delivery_url"]));
        var hookSecret = (string)shops.Hooks[0]["secret"]!;

        // its products: a simple one, a variable one's options (one sharing its product's stock can't be kept in step), never an external one
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        var page = await Json(await client.GetAsync(At("/api/dealer/shop/products")));
        Assert.Equal(["Alternator 12V 90A", "Tow bar & tongue – 2.5 t", "Tow bar & tongue – 3.5 t"], page["items"]!.AsArray().Select((i) => (string)i!["title_here"]!).Order(StringComparer.Ordinal));
        var alternator = await ItemOf(link, "201", "");
        var heavy = await ItemOf(link, "202", "2021");
        var light = await ItemOf(link, "202", "2022");
        Assert.False((bool)(await api.Database.RunAsync("select tracked from shop_items where id = $1", light))!);

        // new products list themselves once that's chosen; prices up 10%, rounded up
        await Post(client, "/api/dealer/shop", new { op = "settings", settings = new { category = "car-parts", kind = "engine", condition = "used", template, auto = true, round = "up", adjust = 10 } });
        await Post(client, "/api/dealer/shop", new { op = "items", ids = new[] { alternator, heavy, light }, listed = true });
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        var alternatorLot = await LotOf(alternator);
        var heavyLot = await LotOf(heavy);
        Assert.Equal("165|4|used", (string?)await api.Database.RunAsync("select concat_ws('|', trim_scale(buy_now_price), quantity, condition) from lots where id = $1", alternatorLot));
        Assert.Equal("Tow bar & tongue – 3.5 t|352|2", (string?)await api.Database.RunAsync("select concat_ws('|', title, trim_scale(buy_now_price), quantity) from lots where id = $1", heavyLot));
        Assert.Equal(0L, await LotOf(light));

        // its webhooks: a ping, then each signed with its connection's own secret
        async Task<HttpStatusCode> Hook(string topic, JsonObject body, string? secret)
        {
            var bytes = Encoding.UTF8.GetBytes(body.ToJsonString());
            var req = new HttpRequestMessage(HttpMethod.Post, At($"/api/shops/woocommerce/webhook/{link}")) { Content = new ByteArrayContent(bytes) };
            req.Headers.Add("X-WC-Webhook-Topic", topic);
            if (secret is not null) req.Headers.Add("X-WC-Webhook-Signature", Convert.ToBase64String(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), bytes)));
            return (await anyone.SendAsync(req)).StatusCode;
        }
        Assert.Equal(HttpStatusCode.OK, (await anyone.PostAsync(At($"/api/shops/woocommerce/webhook/{link}"), new StringContent("webhook_id=71", Encoding.UTF8, "application/x-www-form-urlencoded"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await Hook("product.updated", new JsonObject { ["id"] = 201 }, "not-the-secret"));
        shops.WooProducts[201]["stock_quantity"] = 1;
        Assert.Equal(HttpStatusCode.OK, await Hook("product.updated", new JsonObject { ["id"] = 201 }, hookSecret));
        await api.Database.RunAsync("update shop_links set due_at = now() where id = $1", link);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(1, (int)(await api.Database.RunAsync("select quantity from lots where id = $1", alternatorLot))!);

        // a sale: an order on hold in the shop (its stock taken there), the buyer's email in its notes, not its billing
        var buyer = await MemberAsync("woo-buyer@example.com");
        var buyerClient = Signed(host.App.CreateClient(), buyer, "woo-buyer@example.com");
        var bought = await Json(await Post(buyerClient, "/api/buy-now", new { lotId = heavyLot, quantity = 2, delivery = "pickup" }));
        Assert.NotNull(bought["invoiceId"]);
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        var order = shops.Orders.Single();
        Assert.Equal(("on-hold", false, 202L, 2021L, 2, "704.00"), ((string)order["status"]!, (bool)order["set_paid"]!, (long)order["line_items"]![0]!["product_id"]!,
            (long)order["line_items"]![0]!["variation_id"]!, (int)order["line_items"]![0]!["quantity"]!, (string)order["line_items"]![0]!["total"]!));
        Assert.Equal(("local_pickup", "0.00"), ((string)order["shipping_lines"]![0]!["method_id"]!, (string)order["shipping_lines"]![0]!["total"]!));
        Assert.Null(order["billing"]!["email"]);
        Assert.Contains(order["meta_data"]!.AsArray(), (m) => (string?)m!["value"] == "woo-buyer@example.com");
        Assert.Equal("sent|501", (string?)await api.Database.RunAsync("select status || '|' || shop_number from shop_orders where invoice_id = $1::uuid", (string)bought["invoiceId"]!));

        // disconnected by its owner: its webhooks taken out of the shop, its listings coming down; its stock person can't
        var stockPerson = await MemberAsync("woo-stock@example.com");
        await api.Database.RunAsync("insert into store_team (store_id, email, user_id, role, status, joined_at) values ($1, 'woo-stock@example.com', $2, 'stock', 'active', now())", store, stockPerson);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(Signed(host.App.CreateClient(), stockPerson, "woo-stock@example.com"), "/api/dealer/shop", new { op = "disconnect" })).StatusCode);
        var off = await Json(await Post(client, "/api/dealer/shop", new { op = "disconnect" }));
        Assert.Equal(("off", "owner"), ((string)off["status"]!, (string)off["off_why"]!));
        Assert.Equal(4, shops.Unhooked.Count);
        Assert.Equal(HttpStatusCode.Gone, await Hook("product.updated", new JsonObject { ["id"] = 201 }, hookSecret));
        await sync.RunAsync(TimeSpan.FromSeconds(30));
        Assert.Equal("cancelled|Taken down from your online shop", (string?)await api.Database.RunAsync(
            "select l.status || '|' || p.withdrawn_reason from lots l join lot_private p on p.lot_id = l.id where l.id = $1", alternatorLot));
        Assert.Equal("shop_disconnect", (string?)await api.Database.RunAsync("select action from store_activity where store_id = $1 order by id desc limit 1", store));
    }

    [Fact]
    public void AShopsAddressIsReadAsTheWebsiteReadsIt()
    {
        Assert.Equal("pia-parts.myshopify.com", Shops.ShopifyDomain(" Pia-Parts "));
        Assert.Equal("pia-parts.myshopify.com", Shops.ShopifyDomain("https://pia-parts.myshopify.com/admin"));
        Assert.Equal("pia-parts.myshopify.com", Shops.ShopifyDomain("admin.shopify.com/store/pia-parts/orders"));
        Assert.Null(Shops.ShopifyDomain("piaparts.com.au"));
        Assert.Null(Shops.ShopifyDomain("-pia.myshopify.com"));
        Assert.Equal("https://woo-parts.example.com.au", Shops.WooAddress("woo-parts.example.com.au/"));
        Assert.Equal("https://woo-parts.example.com.au/store", Shops.WooAddress("http://woo-parts.example.com.au/store/wp-admin/admin.php?page=wc"));
        Assert.Null(Shops.WooAddress("https://10.0.0.5"));
        Assert.Null(Shops.WooAddress("https://shop.example.com:8443"));
        Assert.Null(Shops.WooAddress("https://user@shop.example.com"));
        Assert.Null(Shops.WooAddress("https://localhost"));
        // the callback's signature: each part as it came, in order, but the signature itself
        var back = Callback("zzstate");
        var query = back[back.IndexOf('?', StringComparison.Ordinal)..];
        Assert.True(ShopConnect.ShopifyCallbackOk(query, FakeShops.ClientSecret));
        Assert.False(ShopConnect.ShopifyCallbackOk(query.Replace("zzstate", "zzstatf", StringComparison.Ordinal), FakeShops.ClientSecret));
        Assert.False(ShopConnect.ShopifyCallbackOk(query, "someone-else"));
        Assert.True(ShopConnect.AllScopes(["read_products", "read_inventory", "write_orders"]));
        Assert.True(ShopConnect.AllScopes(["write_products", "write_inventory", "write_orders"]));
        Assert.False(ShopConnect.AllScopes(["read_products", "write_orders"]));
        Assert.Equal("Line & one\n\n• Two\n• Three", ShopKit.Plain("<p>Line &amp; one</p><p></p><ul><li>Two</li><li>Three</li></ul><style>p{}</style>"));
        Assert.Null(ShopKit.Plain("<p> </p><script>x</script>"));
    }
}
