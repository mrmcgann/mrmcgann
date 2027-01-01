using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Stock uploads and dealer feeds (migration 77; the dealer dashboard's Stock upload page): a business with a dealer
/// package loads its stock from a spreadsheet, or its dealer software sends the same file with the store's feed key
/// (or keeps it at an address the clock reads each hour). Everything is the business's own (its owner's listings): its
/// owner and everyone on its team whose role has stock uploads use it (migration 80; the stock settings and the feed's
/// key are the owner's and managers'), a role that doesn't is 403. The work is <see cref="StockImport"/>'s.
///  - GET /api/dealer/stock-upload: the business, its package, its stock settings (never the key), its latest files.
///  - POST /api/dealer/stock-upload { op }: "check" { text, removeMissing } (what it would do, changing nothing),
///    "import" { text, name, removeMissing } (brought in: as far as this request allows, the clock does the rest),
///    "settings" { suburb, state, postcode, gst, removeMissing, feedUrl, acks? }, "key" (a new feed key, shown once),
///    "key-remove".
///  - GET /api/dealer/stock-upload/{id}: one file's progress and problems.
///  - POST /api/feeds/stock (Authorization: Bearer the feed key; the file as the body): a feed's file brought in.
/// </summary>
public static class StockEndpoints
{
    /// <summary>A file sent as JSON's text: the file's limit, with room for its quoting.</summary>
    private const long MaxBody = 8L << 20;

    public static void MapStockEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/stock-upload", Home).RequireRateLimiting("member");
        app.MapPost("/api/dealer/stock-upload", Act).RequireRateLimiting("member");
        app.MapGet("/api/dealer/stock-upload/{id:long}", One).RequireRateLimiting("member");
        app.MapPost("/api/feeds/stock", Feed).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Stock");

    /// <summary>The owner of the business whose stock it is (their listings), and the business, when the member's role
    /// has the part asked for ("stock", or "settings" for the stock settings and the feed's key).</summary>
    private static async Task<(Guid Seller, long Store, JsonObject? Access, IResult? Refusal)> BusinessAsync(HttpContext ctx, Db db, Caller who, string right)
    {
        var (access, refusal) = await TeamEndpoints.NeedAsync(ctx, db, who, right);
        if (access is null) return (Guid.Empty, 0, null, refusal);
        return (Guid.Parse(Js.String(access["owner"])), (long)Js.Number(access["store"]), access, null);
    }

    /// <summary>GET: stock_store() (the business, its package and settings, what stops it) and stock_imports_recent(), with
    /// the member's role on it and what it allows (access).</summary>
    internal static async Task<IResult> Home(HttpContext ctx, Db db, StockImport stock)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to load your stock.");
        var (seller, _, access, refusal) = await BusinessAsync(ctx, db, who, "stock");
        if (refusal is not null) return refusal;
        var store = await stock.StoreAsync(seller, ctx.RequestAborted);
        if (store["cant"] is JsonValue c && Js.String(c) == "no_store") return Members.Fail(Stock.Words("cant.no_store"), 404);
        var recent = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select stock_imports_recent($1)::text", [seller], ctx.RequestAborted) ?? "[]");
        store["imports"] = recent;
        store["version"] = ListItem.TermsVersion;
        store["access"] = new JsonObject { ["role"] = Js.String(access!["role"]), ["rights"] = access["rights"]?.DeepClone() };
        if (store["cant"] is JsonValue cant) store["cantWords"] = Stock.Words($"cant.{Js.String(cant)}");
        return Results.Json(store);
    }

    /// <summary>GET {id}: one of the business's files, as it's being brought in or once it's done.</summary>
    internal static async Task<IResult> One(HttpContext ctx, long id, Db db, StockImport stock)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to load your stock.");
        var (seller, _, _, refusal) = await BusinessAsync(ctx, db, who, "stock");
        if (refusal is not null) return refusal;
        return await stock.ViewAsync(seller, id, ctx.RequestAborted) is { } view ? Results.Json(view) : Members.Fail("We couldn't find that upload.", 404);
    }

    /// <summary>POST { op }.</summary>
    internal static async Task<IResult> Act(HttpContext ctx, Db db, StockImport stock, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx, MaxBody);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to load your stock.");
        var op = b.Text("op");
        // the stock settings (with the business's declarations) and the feed's key are the owner's and managers'
        var (seller, storeId, _, refusal) = await BusinessAsync(ctx, db, who, op is "settings" or "key" or "key-remove" ? "settings" : "stock");
        if (refusal is not null) return refusal;
        try
        {
            switch (op)
            {
                case "check":
                {
                    if (!await limits.AllowAsync($"stock-check:{seller}", 60, 3600)) return Members.Fail("Too many checks in an hour. Try again soon.", 429);
                    var (plan, problem, code) = await stock.CheckAsync(seller, b.Text("text"), Remove(b), feed: false, ctx.RequestAborted);
                    if (plan is null) return Members.Fail(problem!, code is "no_store" or "not_live" ? 403 : 400);
                    plan.Remove("actions");
                    plan.Remove("store");
                    return Results.Json(plan);
                }
                case "import":
                {
                    if (!await limits.AllowAsync($"stock-import:{seller}", 30, 3600)) return Members.Fail("Too many uploads in an hour. Try again soon.", 429);
                    var name = b.Text("name") is { } n ? Path.GetFileName(n.Trim()) : "";
                    var (view, problem, code) = await stock.StartAsync(seller, who.UserId!.Value, "upload", name.Length > 0 ? name[..Math.Min(name.Length, 200)] : "stock.csv",
                        b.Text("text"), Remove(b), Limits.ClientIp(ctx), ctx.Request.Headers.UserAgent.ToString(), TimeSpan.FromSeconds(20), ctx.RequestAborted);
                    if (view is null) return Members.Fail(problem!, code switch { "running" => 409, "no_store" or "not_live" or "suspended" => 403, _ => 400 });
                    return Results.Json(view);
                }
                case "settings":
                {
                    var saved = await SettingsAsync(b, db, stock, seller, ctx);
                    if (saved is IStatusCodeHttpResult { StatusCode: 200 or null }) await ActivityAsync(db, storeId, who, "stock_settings", ctx);
                    return saved;
                }
                case "key":
                {
                    var store = await stock.StoreAsync(seller, ctx.RequestAborted);
                    if (store["cant"] is JsonValue c && Js.String(c) is "no_store" or "not_live") return Members.Fail(Stock.Words($"cant.{Js.String(c)}"), 403);
                    if (await Fresh.FirstAsync(ctx) is { } first) return first;
                    var key = await stock.NewKeyAsync(seller, ctx.RequestAborted);
                    await ActivityAsync(db, storeId, who, "feed_key", ctx);
                    Once.HoldsSecret(ctx);
                    return Results.Json(new { ok = true, key, hint = key[^4..] });
                }
                case "key-remove":
                    await stock.RemoveKeyAsync(seller, ctx.RequestAborted);
                    await ActivityAsync(db, storeId, who, "feed_key_remove", ctx);
                    return Results.Json(new { ok = true });
                default:
                    return Members.Fail("Unknown request.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)), e.MessageText.Contains("no_store", StringComparison.Ordinal) ? 404 : 400);
        }
    }

    /// <summary>What someone on the business's team changed, in its activity list (migration 80).</summary>
    private static async Task ActivityAsync(Db db, long store, Caller who, string action, HttpContext ctx) =>
        await db.ScalarAsync(Caller.Service, "select store_activity_add($1, $2, $3)::text", [store, who.UserId!.Value, action], ctx.RequestAborted);

    /// <summary>removeMissing: true or false as sent, else the settings' (null).</summary>
    private static bool? Remove(Body b) => b["removeMissing"] is JsonValue v && v.GetValueKind() is JsonValueKind.True or JsonValueKind.False ? v.GetValueKind() == JsonValueKind.True : null;

    /// <summary>The stock settings, each checked: where a row without a place is, GST, the feed, and the declarations (all of them, or none sent).</summary>
    private static async Task<IResult> SettingsAsync(Body b, Db db, StockImport stock, Guid seller, HttpContext ctx)
    {
        var suburb = (b.Text("suburb") ?? "").Trim();
        var state = (b.Text("state") ?? "").Trim().ToUpperInvariant();
        var postcode = (b.Text("postcode") ?? "").Trim();
        if (suburb.Length + state.Length + postcode.Length > 0
            && (suburb.Length is < 2 or > 60 || !ListItem.States.Contains(state) || postcode.Length != 4 || !postcode.All(char.IsAsciiDigit)))
            return Members.Fail("Add the suburb, state and postcode where your stock is (or leave all three empty).");
        if (b["gst"] is not JsonValue g || g.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False))
            return Members.Fail("Say whether your business is registered for GST.");
        var feedUrl = (b.Text("feedUrl") ?? "").Trim();
        if (feedUrl.Length > 0 && (feedUrl.Length > 500 || !GuardedWebFetch.AddressOk(feedUrl, out _))) return Members.Fail(Stock.Words("feed.badUrl"));
        string[]? acks = null;
        if (b["acks"] is JsonArray sent)
        {
            var ticked = sent.Select((x) => x is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : "").ToHashSet(StringComparer.Ordinal);
            if (!Stock.Acks.All(ticked.Contains)) return Members.Fail("Tick each declaration to accept it.");
            acks = [.. Stock.Acks];
        }
        var saved = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select stock_settings_save($1, $2, $3, $4, $5, $6, $7, $8, $9)::text",
            [seller, suburb, state, postcode, g.GetValueKind() == JsonValueKind.True, Remove(b) ?? true, feedUrl, acks, ListItem.TermsVersion], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        if (saved["cant"] is JsonValue cant) saved["cantWords"] = Stock.Words($"cant.{Js.String(cant)}");
        return Results.Json(saved);
    }

    /// <summary>
    /// POST /api/feeds/stock: a feed's file from the dealer's software, with the store's key as a bearer token, brought in
    /// as an upload is (its listings that aren't in it come down if the business chose that). The file is the body (any
    /// text type), at most 6 MB. What it did, or why not, as JSON.
    /// </summary>
    internal static async Task<IResult> Feed(HttpContext ctx, StockImport stock, Limits limits)
    {
        Edge.Private(ctx);
        var auth = ctx.Request.Headers.Authorization.ToString();
        if (!auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return Members.Fail(Stock.Words("feed.noKey"), 401);
        if (await stock.SellerForKeyAsync(auth[7..], ctx.RequestAborted) is not { } seller) return Members.Fail(Stock.Words("feed.badKey"), 401);
        if (!await limits.AllowAsync($"stock-feed:{seller}", 30, 3600)) return Members.Fail("Too many files in an hour. Send it again later.", 429);
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = Stock.Limits.Bytes + 1;
        string text;
        try
        {
            using var read = new MemoryStream();
            await ctx.Request.Body.CopyToAsync(read, ctx.RequestAborted);
            if (read.Length > Stock.Limits.Bytes) return Members.Fail(Stock.Words("tooBig"), 413);
            text = Encoding.UTF8.GetString(read.ToArray());
        }
        catch (BadHttpRequestException)
        {
            return Members.Fail(Stock.Words("tooBig"), 413);
        }
        var (view, problem, code) = await stock.StartAsync(seller, null, "push", "feed", text, null, Limits.ClientIp(ctx), ctx.Request.Headers.UserAgent.ToString(),
            TimeSpan.FromSeconds(20), ctx.RequestAborted);
        if (view is null) return Members.Fail(problem!, code switch { "running" => 409, "no_store" or "not_live" or "suspended" or "acks" or "gst" or "not_authenticated" or "in_debt" => 403, _ => 400 });
        return Results.Json(view);
    }
}
