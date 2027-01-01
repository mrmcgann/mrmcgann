using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The API for businesses (migration 140; register section 89), the way the reference site's API is for in-trade sellers to list and
/// manage their own listings and get updates on them. An application a business member allowed (OAuthEndpoints) calls
/// /api/v1 with its access token (tbx_…, RFC 6750) and acts as that member, with its name as "via": each method reads its
/// own request, then hands the website's own route (List an item, My listings, the sale, questions, shipping templates,
/// Fixed Price Offers) the body that route reads, so every rule a member meets by hand, the application meets too. Its
/// words, limits and fields are src/lib/publicApi.ts' (Words/PublicApi.cs); its methods are API_ENDPOINTS, held to these
/// routes by unit publicapi. Each error is { error, code }; each answer is the member's own, never kept by a cache.
/// </summary>
public static class PublicApiEndpoints
{
    private const string Realm = "Tyrebiter";

    public static void MapPublicApiEndpoints(this IEndpointRouteBuilder app)
    {
        var v1 = app.MapGroup("/api/v1").RequireRateLimiting("partner").AddEndpointFilter(async (ic, next) => Coded(await next(ic)));
        v1.MapGet("/catalogue", Catalogue);
        v1.MapGet("/me", Me);
        v1.MapGet("/listings", Listings);
        v1.MapPost("/listings/validate", Validate);
        v1.MapGet("/listings/{id:long}", One);
        v1.MapPost("/listings", Make);
        v1.MapPut("/listings/{id:long}", Change);
        v1.MapDelete("/listings/{id:long}", Delete);
        v1.MapPost("/listings/{id:long}/photos", AddPhoto);
        v1.MapPut("/listings/{id:long}/photos", OrderPhotos);
        v1.MapDelete("/listings/{id:long}/photos/{photo}", RemovePhoto);
        v1.MapPut("/listings/{id:long}/video", Video);
        v1.MapGet("/listings/{id:long}/fees", Fees);
        v1.MapPost("/listings/{id:long}/list", List);
        v1.MapPost("/listings/{id:long}/promote", Promote);
        v1.MapPut("/listings/{id:long}/reserve", Reserve);
        v1.MapPost("/listings/{id:long}/decide", Decide);
        v1.MapPost("/listings/{id:long}/sale-price", SalePrice);
        v1.MapDelete("/listings/{id:long}/sale-price", EndSale);
        v1.MapPost("/listings/{id:long}/withdraw", Withdraw);
        v1.MapPost("/listings/{id:long}/relist", Relist);
        v1.MapGet("/listings/{id:long}/fixed-offer", FixedOffer);
        v1.MapPost("/listings/{id:long}/fixed-offer", SendFixedOffer);
        v1.MapDelete("/listings/{id:long}/fixed-offer", WithdrawFixedOffer);
        v1.MapGet("/questions", Questions);
        v1.MapPost("/questions/{id}/answer", Answer);
        v1.MapGet("/sales", Sales);
        v1.MapPost("/sales/{id}/paid", Paid);
        v1.MapPost("/sales/{id}/sent", Sent);
        v1.MapPost("/sales/{id}/shipping", Shipping);
        v1.MapPost("/sales/{id}/refunded", Refunded);
        v1.MapPost("/sales/{id}/problem", Problem);
        v1.MapPost("/sales/{id}/problem/withdraw", ProblemWithdraw);
        v1.MapPost("/sales/{id}/feedback", Feedback);
        v1.MapGet("/shipping-templates", Templates);
        v1.MapPost("/shipping-templates", SaveTemplate);
        v1.MapDelete("/shipping-templates/{id:long}", DeleteTemplate);
        v1.MapPost("/shipping-templates/{id:long}/apply", ApplyTemplate);
        v1.MapGet("/updates", Updates);
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.PublicApi");

    // -----------------------------------------------------------------------------------------------------------------
    // Who's calling: the member an access token is for, through which application, and what it may do
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>An application calling for a member: as them, with its name in the claims ("via").</summary>
    internal sealed record AppCaller(Guid User, long Grant, long App, string Name, string[] Scopes, string? Terms, string[] Acks)
    {
        public Caller Caller => new(CallerKind.Member, User, "aal1", null, Name);
        public bool Writes => Scopes.Contains("write");
    }

    /// <summary>An error as the API says it: { error, code }, and anything more.</summary>
    internal static IResult Fail(string code, string words, int status, params (string Key, JsonNode? Value)[] more)
    {
        var o = new JsonObject { ["error"] = words, ["code"] = code };
        foreach (var (k, v) in more) o[k] = v;
        return Results.Json(o, statusCode: status);
    }

    private static IResult Unauthorised(HttpContext ctx, bool sent)
    {
        ctx.Response.Headers.WWWAuthenticate = sent ? $"Bearer realm=\"{Realm}\", error=\"invalid_token\"" : $"Bearer realm=\"{Realm}\"";
        return Fail("invalid_token", PublicApi.Words(sent ? "badToken" : "noToken"), 401);
    }

    /// <summary>
    /// The token's member and application, when it's good, under its calls this hour (X-RateLimit-* say where it's up to),
    /// and may do <paramref name="access"/> ("read" or "write"). The website's own routes read the member from the request,
    /// so the request is theirs from here, with the application's name.
    /// </summary>
    internal static async Task<(AppCaller? Who, IResult? Refusal)> AppAsync(HttpContext ctx, Db db, string access)
    {
        Edge.Private(ctx);
        var auth = ctx.Request.Headers.Authorization.ToString();
        if (!auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return (null, Unauthorised(ctx, sent: false));
        var token = auth[7..].Trim();
        if (token.Length is < 10 or > 200 || !token.StartsWith("tbx_", StringComparison.Ordinal)) return (null, Unauthorised(ctx, sent: true));
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select api_token_check($1)::text", [StockImport.KeyHash(token)], ctx.RequestAborted) ?? "null") as JsonObject;
        if (row is null) return (null, Unauthorised(ctx, sent: true));
        var limit = (int)Js.Number(row["limit"]);
        var reset = DateTimeOffset.Parse(Js.String(row["reset"]), CultureInfo.InvariantCulture);
        ctx.Response.Headers["X-RateLimit-Limit"] = limit.ToString(CultureInfo.InvariantCulture);
        ctx.Response.Headers["X-RateLimit-Remaining"] = ((int)Js.Number(row["remaining"])).ToString(CultureInfo.InvariantCulture);
        ctx.Response.Headers["X-RateLimit-Reset"] = reset.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
        if (!Js.Truthy(row["allowed"]))
        {
            ctx.Response.Headers.RetryAfter = Math.Max(1, (int)Math.Ceiling((reset - DateTimeOffset.UtcNow).TotalSeconds)).ToString(CultureInfo.InvariantCulture);
            return (null, Fail("rate_limited", PublicApi.Words("limited", ("n", limit.ToString("N0", CultureInfo.InvariantCulture))), 429));
        }
        Security.Doors.TokenGood(ctx);
        var who = new AppCaller(Guid.Parse(Js.String(row["user"])), (long)Js.Number(row["grant"]), (long)Js.Number(row["app"]), Js.String(row["name"]),
            [.. (row["scopes"] as JsonArray ?? []).Select((s) => Js.String(s))], row["terms"] is JsonValue t ? Js.String(t) : null,
            [.. (row["acks"] as JsonArray ?? []).Select((s) => Js.String(s))]);
        if (access == "write" && !who.Writes)
        {
            ctx.Response.Headers.WWWAuthenticate = $"Bearer realm=\"{Realm}\", error=\"insufficient_scope\", scope=\"read write\"";
            return (null, Fail("insufficient_scope", PublicApi.Words("scope"), 403));
        }
        ctx.User = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("sub", who.User.ToString()), new Claim("role", "authenticated"), new Claim("aal", "aal1"), new Claim("via", who.Name)], "tyrebiter-application"));
        return (who, null);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Handing the website's own routes their body, and reading what they answer
    // -----------------------------------------------------------------------------------------------------------------

    private static void Hand(HttpContext ctx, JsonObject body) => ctx.Items[Body.Preset] = new Body(body);

    private static int StatusOf(IResult r) => r is IStatusCodeHttpResult { StatusCode: { } s } ? s : 200;

    /// <summary>What a route answered, as JSON (its own words for an error, its values for an answer).</summary>
    private static JsonNode? ValueOf(HttpContext ctx, IResult r)
    {
        switch (r)
        {
            case IValueHttpResult { Value: JsonNode n }:
                return n;
            case IValueHttpResult { Value: { } v }:
                return JsonSerializer.SerializeToNode(v, ctx.RequestServices.GetRequiredService<IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>().Value.SerializerOptions);
            case ContentHttpResult { ResponseContent: { } text }:
                try
                {
                    return JsonNode.Parse(text);
                }
                catch (JsonException)
                {
                    return null;
                }
            default:
                return null;
        }
    }

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    /// <summary>Each error the website's own routes give, with its code (API_ERRORS): theirs is { error } alone.</summary>
    internal static object? Coded(object? result)
    {
        if (result is not IResult r || StatusOf(r) < 400) return result;
        JsonObject? o = r switch
        {
            IValueHttpResult { Value: JsonObject j } => j,
            IValueHttpResult { Value: { } v } => JsonSerializer.SerializeToNode(v, WebJson) as JsonObject,
            ContentHttpResult { ResponseContent: { } t } => Parse(t),
            _ => null,
        };
        if (o is null || o.ContainsKey("code") || o["error"] is null) return result;
        var status = StatusOf(r);
        o["code"] = status switch
        {
            401 => "invalid_token", 402 => "payment_required", 403 => "forbidden", 404 => "not_found", 409 => "conflict", 429 => "rate_limited",
            >= 500 => "error", _ => "bad_request",
        };
        return Results.Json(o, statusCode: status);

        static JsonObject? Parse(string t)
        {
            try
            {
                return JsonNode.Parse(t) as JsonObject;
            }
            catch (JsonException)
            {
                return null;
            }
        }
    }

    private static string Site(HttpContext ctx) => ctx.RequestServices.GetRequiredService<IOptions<SiteOptions>>().Value.SiteUrl.TrimEnd('/');

    private static JsonNode? WithUrl(HttpContext ctx, JsonNode? listing)
    {
        if (listing is JsonObject l && l["path"] is JsonValue p) l["url"] = Site(ctx) + Js.String(p);
        return listing;
    }

    /// <summary>The member's own listing as a row, with its reserve; null when it isn't theirs (or a draft they deleted).</summary>
    private static async Task<(JsonObject Lot, double? Reserve)?> MineAsync(Db db, AppCaller who, long id, CancellationToken cancel)
    {
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('lot', to_jsonb(l), 'reserve', (select reserve_price from lot_private where lot_id = l.id))::text
              from lots l where l.id = $1 and l.seller_id = $2 and not (l.status = 'cancelled' and l.withdrawn_at is null)
            """, [id, who.User], cancel) ?? "null") as JsonObject;
        if (row?["lot"] is not JsonObject lot) return null;
        return (lot, row["reserve"] is JsonValue r ? Js.Number(r) : null);
    }

    private static IResult NotFound() => Fail("not_found", PublicApi.Words("notFound"), 404);

    /// <summary>One of their listings as the API says it (api_listing()), with its address, its fields as you'd send them, and
    /// what can change while it's live.</summary>
    private static async Task<JsonObject?> DocAsync(HttpContext ctx, Db db, AppCaller who, long id)
    {
        var site = ctx.RequestServices.GetRequiredService<IOptions<SiteOptions>>().Value;
        if (WithUrl(ctx, JsonNode.Parse(await db.ScalarAsync(who.Caller, "select api_listing($1, $2)::text", [id, site.PhotoBase], ctx.RequestAborted) ?? "null")) is not JsonObject doc)
            return null;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is { } mine)
        {
            doc["form"] = ListItem.FormFromRow(mine.Lot, mine.Reserve);
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var market = mine.Lot["fees"] is JsonObject fees && fees["pay_mode"] is JsonValue pm && pm.GetValueKind() == JsonValueKind.String && pm.GetValue<string>() == "direct";
            doc["edit"] = (string?)mine.Lot["status"] == "live" && market
                ? new JsonObject { ["state"] = ListItem.EditState(mine.Lot, now), ["locks"] = new JsonArray([.. ListItem.EditLocks(mine.Lot, now).Select((x) => (JsonNode?)x)]) }
                : null;
        }
        return doc;
    }

    /// <summary>A listing's fields as sent: each one a listing has, text, a number, true or false (shipping and pay_methods lists).</summary>
    private static (JsonObject? Fields, IResult? Refusal) FieldsOf(JsonNode? sent)
    {
        if (sent is not JsonObject o) return (null, Fail("bad_request", PublicApi.Words("badListing"), 400));
        var fields = new JsonObject();
        foreach (var (key, value) in o)
        {
            if (!PublicApi.Fields.Contains(key)) return (null, Fail("bad_request", PublicApi.Words("badField", ("field", key)), 400));
            var list = key is "shipping" or "pay_methods";
            var ok = value is null || (list ? value is JsonArray : value is JsonValue);
            if (!ok) return (null, Fail("bad_request", PublicApi.Words("badValue", ("field", key), ("list", list ? " or a list" : "")), 400));
            fields[key] = value?.DeepClone();
        }
        return (fields, null);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The catalogue (no token) and the member
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET catalogue: the categories, their kinds and how each sells, the choices, the fields; public, an hour at the edge.</summary>
    internal static IResult Catalogue(HttpContext ctx)
    {
        Edge.Public(ctx, 3600, 86400);
        return Results.Json(PublicApi.Catalogue);
    }

    /// <summary>GET me: the member, their business, their balance, and whether they can list now.</summary>
    internal static async Task<IResult> Me(HttpContext ctx, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        var me = JsonNode.Parse(await db.ScalarAsync(who.Caller, "select me()::text", [], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        var name = await db.ScalarAsync(who.Caller, "select name from member_names where user_id = auth.uid()", [], ctx.RequestAborted);
        var cant = Js.Truthy(me["suspended"]) ? "suspended" : !Js.Truthy(me["details_done"]) || !Js.Truthy(me["mobile_verified"]) ? "details" : name is null ? "member_name" : null;
        return Results.Json(new JsonObject
        {
            ["member_name"] = name, ["membership"] = me["membership"]?.DeepClone(),
            ["business"] = new JsonObject { ["name"] = me["company_name"]?.DeepClone(), ["abn"] = me["abn"]?.DeepClone(), ["gst"] = Js.Truthy(me["gst_registered"]) },
            ["authenticated"] = Js.Truthy(me["authenticated"]), ["balance"] = me["balance"]?.DeepClone() ?? 0,
            ["store"] = Js.Truthy(me["has_store"]), ["can_list"] = cant is null, ["reason"] = cant,
            ["application"] = new JsonObject { ["name"] = who.Name, ["access"] = who.Writes ? "write" : "read" },
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Their listings
    // -----------------------------------------------------------------------------------------------------------------

    private static bool Whole(string text, int most, out int n) => int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out n) && n >= 1 && n <= most;

    /// <summary>GET listings?status=&amp;page=&amp;page_size=: their listings, newest first.</summary>
    internal static async Task<IResult> Listings(HttpContext ctx, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        var q = ctx.Request.Query;
        var status = q["status"].ToString() is { Length: > 0 } s ? s : "selling";
        if (status is not ("selling" or "drafts" or "sold" or "unsold" or "withdrawn" or "all")) return Fail("bad_request", PublicApi.Words("badStatus"), 400);
        var page = 1;
        var size = PublicApi.Limit("page_size");
        var most = PublicApi.Limit("max_page_size");
        if ((q["page"].Count > 0 && !Whole(q["page"].ToString(), 1_000_000, out page)) || (q["page_size"].Count > 0 && !Whole(q["page_size"].ToString(), most, out size)))
            return Fail("bad_request", PublicApi.Words("badPage", ("n", most.ToString(CultureInfo.InvariantCulture))), 400);
        var doc = JsonNode.Parse(await db.ScalarAsync(who.Caller, "select api_listings($1, $2, $3)::text", [status, page, size], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        foreach (var l in (doc["listings"] as JsonArray ?? []).OfType<JsonObject>()) WithUrl(ctx, l);
        return Results.Json(doc);
    }

    /// <summary>GET listings/{id}: one of theirs.</summary>
    internal static async Task<IResult> One(HttpContext ctx, long id, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        return await DocAsync(ctx, db, who, id) is { } doc ? Results.Json(doc) : NotFound();
    }

    /// <summary>POST listings/validate { listing }: checked as List an item checks it, saving nothing.</summary>
    internal static async Task<IResult> Validate(HttpContext ctx, Db db, BackgroundChecks checks)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        var (fields, bad) = FieldsOf(b["listing"]);
        if (fields is null) return bad!;
        var form = ListItem.Form.From(fields);
        var identity = await checks.OnAsync();
        var ways = await ListingsEndpoints.WaysAsync(db, who.Caller.UserId!.Value, form, null);
        foreach (var step in ListItem.Steps.TakeWhile((s) => s != "confirm"))
            if (ListItem.StepProblem(step, form, business: true, identity, ways) is { } problem) return Fail("bad_request", problem, 400, ("step", step));
        return Results.Json(new JsonObject { ["ok"] = true });
    }

    /// <summary>POST listings { listing, ship_template? }: a new draft, checked as List an item checks every step (201).</summary>
    internal static async Task<IResult> Make(HttpContext ctx, Db db, Limits limits, IMediaStore media, BackgroundChecks checks)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        var (fields, bad) = FieldsOf(b["listing"]);
        if (fields is null) return bad!;
        var body = new JsonObject { ["op"] = "save", ["step"] = "delivery", ["form"] = fields };
        if (b.Has("ship_template")) body["shipTemplate"] = b["ship_template"]?.DeepClone();
        Hand(ctx, body);
        var r = await ListingsEndpoints.Change(ctx, db, limits, media, checks);
        if (StatusOf(r) >= 400) return r;
        var id = (long)Js.Number(ValueOf(ctx, r)?["id"]);
        ctx.Response.Headers.Location = $"/api/v1/listings/{id}";
        return Results.Json(await DocAsync(ctx, db, who, id), statusCode: 201);
    }

    /// <summary>
    /// PUT listings/{id} { listing, ship_template?, pay? }: a draft, or a live listing until its first bid, changed: only
    /// the fields sent change. A higher price band answers 402 edit_fee with what's due; send it back as pay to agree.
    /// </summary>
    internal static async Task<IResult> Change(HttpContext ctx, long id, Db db, Limits limits, IMediaStore media, BackgroundChecks checks)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        var (fields, bad) = FieldsOf(b["listing"]);
        if (fields is null) return bad!;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is not { } mine) return NotFound();
        var form = ListItem.FormFromRow(mine.Lot, mine.Reserve);
        foreach (var (k, v) in fields) form[k] = v?.DeepClone();
        var draft = (string?)mine.Lot["status"] == "draft";
        var body = draft ? new JsonObject { ["op"] = "save", ["id"] = id, ["step"] = "delivery", ["form"] = form } : new JsonObject { ["op"] = "edit", ["id"] = id, ["form"] = form };
        if (!draft && b.Has("pay")) body["pay"] = b["pay"]?.DeepClone();
        if (b.Has("ship_template")) body["shipTemplate"] = b["ship_template"]?.DeepClone();
        Hand(ctx, body);
        var r = await ListingsEndpoints.Change(ctx, db, limits, media, checks);
        return StatusOf(r) >= 400 ? r : Results.Json(await DocAsync(ctx, db, who, id));
    }

    /// <summary>DELETE listings/{id}: a draft that isn't paid for, deleted with its photos.</summary>
    internal static async Task<IResult> Delete(HttpContext ctx, long id, Db db, Limits limits, IMediaStore media, BackgroundChecks checks)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is null) return NotFound();
        Hand(ctx, new JsonObject { ["op"] = "delete", ["id"] = id });
        return await ListingsEndpoints.Change(ctx, db, limits, media, checks);
    }

    /// <summary>POST listings/{id}/photos (form data: photo): one photo, checked and stripped as the website's are (201).</summary>
    internal static async Task<IResult> AddPhoto(HttpContext ctx, long id, Db db, Limits limits, IMediaStore media, IOptions<SiteOptions> site)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        if (!await limits.AllowAsync($"listing-photo:{who.User}", 200, 3600)) return Fail("rate_limited", "Too many photos in an hour. Try again soon.", 429);
        IFormFile? file = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                file = (await ctx.Request.ReadFormAsync(ctx.RequestAborted)).Files.GetFile("photo");
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                file = null;
            }
        }
        if (file is null) return Fail("bad_request", PublicApi.Words("noPhoto"), 400);
        var r = await ListingsEndpoints.PhotoAsync(ctx, db, media, site, who.User, id, file);
        return StatusOf(r) >= 400 ? r : Results.Json(ValueOf(ctx, r)?["photo"]?.DeepClone(), statusCode: 201);
    }

    /// <summary>PUT listings/{id}/photos { order }: their order, the cover first.</summary>
    internal static async Task<IResult> OrderPhotos(HttpContext ctx, long id, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (b["order"] is not JsonArray order) return Fail("bad_request", PublicApi.Words("badBody"), 400);
        Hand(ctx, new JsonObject { ["lotId"] = id, ["order"] = order.DeepClone() });
        var r = await ListingsEndpoints.OrderPhotos(ctx, db);
        return StatusOf(r) >= 400 ? r : Results.Json(await DocAsync(ctx, db, who, id));
    }

    /// <summary>DELETE listings/{id}/photos/{photo}: one removed.</summary>
    internal static async Task<IResult> RemovePhoto(HttpContext ctx, long id, string photo, Db db, IMediaStore media)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        Hand(ctx, new JsonObject { ["lotId"] = id, ["id"] = photo });
        return await ListingsEndpoints.RemovePhoto(ctx, db, media);
    }

    /// <summary>PUT listings/{id}/video { video }: its YouTube video, checked with YouTube; empty takes it off.</summary>
    internal static async Task<IResult> Video(HttpContext ctx, long id, Db db, Limits limits, IVideoCheck videos)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        Hand(ctx, new JsonObject { ["lotId"] = id, ["video"] = b.TextOrEmpty("video") });
        return await ListingsEndpoints.SetVideo(ctx, db, limits, videos);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Paying to list or promote: its package and extras, from the balance or on the monthly invoice
    // -----------------------------------------------------------------------------------------------------------------

    private static Plan PlanOf(JsonNode? package, JsonNode? extras) =>
        Plans.Clean(new JsonObject { ["package"] = package?.DeepClone(), ["extras"] = extras is JsonArray e ? e.DeepClone() : new JsonArray() });

    /// <summary>What the member can pay with: their balance (with AutoPay's room) and their monthly invoice's room.</summary>
    private static async Task<JsonObject> MeansAsync(Db db, AppCaller who, CancellationToken cancel) =>
        JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('balance', balance_of($1), 'autopay', autopay_room($1),
              'account', (select jsonb_build_object('hold', a.hold is not null, 'room', billing_numbers(a.id)->'room')
                            from billing_accounts a where a.user_id = $1 and a.status = 'open'))::text
            """, [who.User], cancel) ?? "{}") as JsonObject ?? [];

    /// <summary>GET listings/{id}/fees?package=&amp;extras=: what that package costs it, what's paid, what's due, and what they can pay with.</summary>
    internal static async Task<IResult> Fees(HttpContext ctx, long id, Db db, ListingFees fees)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is null) return NotFound();
        var q = ctx.Request.Query;
        var extras = new JsonArray([.. q["extras"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select((e) => (JsonNode?)e)]);
        var plan = PlanOf(q["package"].ToString() is { Length: > 0 } p ? p : "basic", extras);
        if (await fees.QuoteAsync(id, plan) is not { } quote) return Fail("bad_request", "We couldn't work out the price. Try again.", 400);
        return Results.Json(new JsonObject
        {
            ["package"] = quote.Plan.Package, ["extras"] = new JsonArray([.. quote.Plan.Extras.Select((e) => (JsonNode?)e)]), ["band"] = quote.Band,
            ["price"] = quote.Price, ["paid"] = quote.Paid, ["due"] = quote.Due, ["has"] = quote.Current.ToJson(), ["covered"] = quote.Covered?.DeepClone(),
            ["means"] = await MeansAsync(db, who, ctx.RequestAborted),
        });
    }

    /// <summary>What's due, paid from the balance (refused 402 when it can't cover it) or on the monthly invoice, then live.</summary>
    private static async Task<IResult> PayAsync(HttpContext ctx, Db db, AppCaller who, long id, Plan plan, JsonObject? options, string pay, Limits limits, ListingFees fees, Outbox outbox)
    {
        if (pay is not ("balance" or "account")) return Fail("bad_request", PublicApi.Words("badPay"), 400);
        if (await fees.QuoteAsync(id, plan) is not { } quote) return Fail("bad_request", "We couldn't work out the price. Try again.", 400);
        var body = new JsonObject { ["lotId"] = id, ["plan"] = plan.ToJson() };
        if (options is not null) body["options"] = options;
        if (quote.Due > 0)
        {
            if (pay == "balance")
            {
                var means = await MeansAsync(db, who, ctx.RequestAborted);
                var can = (decimal)Js.Number(means["balance"]) + (decimal)Js.Number(means["autopay"]);
                if (can < quote.Due)
                    return Fail("payment_required", PublicApi.Words("due", ("due", ErrorWords.Cents((double)quote.Due))), 402, ("due", quote.Due), ("balance", means["balance"]?.DeepClone()));
            }
            body["method"] = pay;
        }
        Hand(ctx, body);
        var r = await SellingEndpoints.PayForListing(ctx, limits, fees, db, outbox);
        if (StatusOf(r) >= 400) return r;
        var said = ValueOf(ctx, r) as JsonObject;
        if (said?["liveError"] is JsonValue err) return Fail("conflict", Js.String(err), 409, ("paid", true));
        return Results.Json(await DocAsync(ctx, db, who, id));
    }

    /// <summary>
    /// POST listings/{id}/list { package, extras, run_days, end_hour, subtitle, pay, address, address_notes, bank, member_name }:
    /// a draft listed. The seller terms and the declarations are what the member agreed to when they allowed the
    /// application (refused 409 if the terms have changed since); the street address and the account their buyer pays
    /// into are confirmed as on List an item's last step; what's due is paid; it goes live.
    /// </summary>
    internal static async Task<IResult> List(HttpContext ctx, long id, Db db, Limits limits, IMediaStore media, ListingFees fees, Outbox outbox, BackgroundChecks checks)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (await MineAsync(db, who, id, ctx.RequestAborted) is not { } mine) return NotFound();
        if ((string?)mine.Lot["status"] != "draft") return Fail("conflict", PublicApi.Words("notDraft"), 409);
        if (who.Terms != ListItem.TermsVersion) return Fail("conflict", PublicApi.Words("terms"), 409);
        Hand(ctx, new JsonObject
        {
            ["op"] = "confirm", ["id"] = id, ["acknowledgements"] = new JsonArray([.. who.Acks.Select((a) => (JsonNode?)a)]), ["agree"] = true,
            ["address"] = b.TextOrEmpty("address"), ["addressNotes"] = b.TextOrEmpty("address_notes"), ["bank"] = b["bank"]?.DeepClone(),
            ["memberName"] = b.TextOrEmpty("member_name"),
        });
        var confirmed = await ListingsEndpoints.Change(ctx, db, limits, media, checks);
        if (StatusOf(confirmed) >= 400) return confirmed;
        var options = new JsonObject();
        foreach (var key in new[] { "run_days", "end_hour", "subtitle" })
            if (b.Has(key)) options[key] = b[key]?.DeepClone();
        return await PayAsync(ctx, db, who, id, PlanOf(b["package"], b["extras"]), options, b.Text("pay") ?? "balance", limits, fees, outbox);
    }

    /// <summary>POST listings/{id}/promote { package, extras, pay }: a live listing promoted, paying only the difference.</summary>
    internal static async Task<IResult> Promote(HttpContext ctx, long id, Db db, Limits limits, ListingFees fees, Outbox outbox)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (await MineAsync(db, who, id, ctx.RequestAborted) is not { } mine) return NotFound();
        if ((string?)mine.Lot["status"] != "live") return Fail("conflict", PublicApi.Words("notLive"), 409);
        return await PayAsync(ctx, db, who, id, PlanOf(b["package"], b["extras"]), null, b.Text("pay") ?? "balance", limits, fees, outbox);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Its auction, its price, its end: the website's own routes for each
    // -----------------------------------------------------------------------------------------------------------------

    private static async Task<IResult> OnListingAsync(HttpContext ctx, Db db, long id, string access, JsonObject body, Func<Task<IResult>> run, bool doc = true)
    {
        var (who, refusal) = await AppAsync(ctx, db, access);
        if (who is null) return refusal!;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is null) return NotFound();
        Hand(ctx, body);
        var r = await run();
        if (StatusOf(r) >= 400 || !doc) return r;
        return Results.Json(await DocAsync(ctx, db, who, id));
    }

    /// <summary>PUT listings/{id}/reserve { reserve }: lowered, or taken off (null), until the close.</summary>
    internal static async Task<IResult> Reserve(HttpContext ctx, long id, Db db)
    {
        var b = await Body.ReadAsync(ctx);
        return await OnListingAsync(ctx, db, id, "write", new JsonObject { ["lotId"] = id, ["reserve"] = b["reserve"]?.DeepClone() }, () => SellingEndpoints.SetReserve(ctx, db));
    }

    /// <summary>POST listings/{id}/decide { action, offer_id }: a bid below the reserve, or an offer, accepted or declined.</summary>
    internal static async Task<IResult> Decide(HttpContext ctx, long id, Db db, Sales sales, Outbox outbox)
    {
        var b = await Body.ReadAsync(ctx);
        return await OnListingAsync(ctx, db, id, "write", new JsonObject { ["lotId"] = id, ["action"] = b.TextOrEmpty("action"), ["offerId"] = b["offer_id"]?.DeepClone() },
            () => SellingEndpoints.Decide(ctx, db, sales, outbox));
    }

    /// <summary>POST listings/{id}/sale-price { price, days }: a store's sale price on its asking-price listing.</summary>
    internal static async Task<IResult> SalePrice(HttpContext ctx, long id, Db db, Limits limits, PublicCache cache)
    {
        var b = await Body.ReadAsync(ctx);
        return await OnListingAsync(ctx, db, id, "write", new JsonObject { ["lotId"] = id, ["price"] = b["price"]?.DeepClone(), ["days"] = b["days"]?.DeepClone() },
            () => SellingEndpoints.SalePrice(ctx, db, limits, cache));
    }

    /// <summary>DELETE listings/{id}/sale-price: that sale ended.</summary>
    internal static Task<IResult> EndSale(HttpContext ctx, long id, Db db, Limits limits, PublicCache cache) =>
        OnListingAsync(ctx, db, id, "write", new JsonObject { ["lotId"] = id, ["end"] = true }, () => SellingEndpoints.SalePrice(ctx, db, limits, cache));

    /// <summary>POST listings/{id}/withdraw { reason: sold | not_selling }: taken down.</summary>
    internal static async Task<IResult> Withdraw(HttpContext ctx, long id, Db db, Limits limits, Outbox outbox)
    {
        var b = await Body.ReadAsync(ctx);
        return await OnListingAsync(ctx, db, id, "write", new JsonObject { ["action"] = "end", ["lotId"] = id, ["reason"] = b.TextOrEmpty("reason") },
            () => SellingEndpoints.Sale(ctx, db, limits, outbox));
    }

    /// <summary>POST listings/{id}/relist: an unsold one listed again, as a new draft (201, the new one).</summary>
    internal static async Task<IResult> Relist(HttpContext ctx, long id, Db db, Limits limits, Outbox outbox)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is null) return NotFound();
        Hand(ctx, new JsonObject { ["action"] = "relist", ["lotId"] = id });
        var r = await SellingEndpoints.Sale(ctx, db, limits, outbox);
        if (StatusOf(r) >= 400) return r;
        var made = (long)Js.Number(ValueOf(ctx, r)?["lotId"]);
        ctx.Response.Headers.Location = $"/api/v1/listings/{made}";
        return Results.Json(await DocAsync(ctx, db, who, made), statusCode: 201);
    }

    /// <summary>GET listings/{id}/fixed-offer: whether it can have one, to whom, and the one sent.</summary>
    internal static async Task<IResult> FixedOffer(HttpContext ctx, long id, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        if (await MineAsync(db, who, id, ctx.RequestAborted) is null) return NotFound();
        ctx.Request.QueryString = new QueryString($"?lotId={id}");
        return await FixedOfferEndpoints.Read(ctx, db);
    }

    /// <summary>POST listings/{id}/fixed-offer { price, days, quantity, bidders, watchers, check }: sent (or, with check, what they'd get).</summary>
    internal static async Task<IResult> SendFixedOffer(HttpContext ctx, long id, Db db, Outbox outbox)
    {
        var b = await Body.ReadAsync(ctx);
        var body = new JsonObject { ["lotId"] = id, ["op"] = b.Truthy("check") ? "check" : "send" };
        foreach (var key in new[] { "price", "days", "quantity", "bidders", "watchers" }) body[key] = b[key]?.DeepClone();
        return await OnListingAsync(ctx, db, id, "write", body, () => FixedOfferEndpoints.Seller(ctx, db, outbox), doc: false);
    }

    /// <summary>DELETE listings/{id}/fixed-offer: withdrawn.</summary>
    internal static Task<IResult> WithdrawFixedOffer(HttpContext ctx, long id, Db db, Outbox outbox) =>
        OnListingAsync(ctx, db, id, "write", new JsonObject { ["lotId"] = id, ["op"] = "withdraw" }, () => FixedOfferEndpoints.Seller(ctx, db, outbox), doc: false);

    // -----------------------------------------------------------------------------------------------------------------
    // Questions
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET questions: those on their listings waiting for an answer, and those answered in 30 days.</summary>
    internal static async Task<IResult> Questions(HttpContext ctx, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        return await SellingEndpoints.Questions(ctx, db);
    }

    /// <summary>POST questions/{id}/answer { answer }: answered on the listing, for everyone.</summary>
    internal static async Task<IResult> Answer(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (ListingsEndpoints.PgUuid(id) is not { } question) return Fail("not_found", PublicApi.Words("noQuestion"), 404);
        Hand(ctx, new JsonObject { ["id"] = question.ToString(), ["answer"] = b.TextOrEmpty("answer") });
        return await SellingEndpoints.Answer(ctx, db, limits, outbox);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Sales
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET sales?since=: their sales, newest first, each as My listings shows it.</summary>
    internal static async Task<IResult> Sales(HttpContext ctx, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        DateTimeOffset? since = null;
        if (ctx.Request.Query["since"].ToString() is { Length: > 0 } text)
        {
            if (!DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at)) return Fail("bad_request", PublicApi.Words("badSince"), 400);
            since = at;
        }
        return Edge.Json(await db.ScalarAsync(who.Caller, "select api_sales($1, $2)::text", [since, PublicApi.Limit("page_size")], ctx.RequestAborted));
    }

    /// <summary>One of their sales (an invoice for a listing of theirs), by its id.</summary>
    private static async Task<(AppCaller? Who, Guid Sale, IResult? Refusal)> SaleAsync(HttpContext ctx, Db db, string id)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return (null, Guid.Empty, refusal);
        if (ListingsEndpoints.PgUuid(id) is not { } sale
            || await db.ScalarAsync(Caller.Service, "select 1 from invoices i join lots l on l.id = i.lot_id where i.id = $1 and l.seller_id = $2 and i.pay_method = 'direct'",
                [sale, who.User], ctx.RequestAborted) is null)
            return (null, Guid.Empty, Fail("not_found", PublicApi.Words("noSale"), 404));
        return (who, sale, null);
    }

    private static async Task<IResult> SaleActAsync(HttpContext ctx, Db db, Limits limits, Outbox outbox, string id, Func<Guid, Body, JsonObject> body)
    {
        var b = await Body.ReadAsync(ctx);
        var (who, sale, refusal) = await SaleAsync(ctx, db, id);
        if (who is null) return refusal!;
        Hand(ctx, body(sale, b));
        var r = await SellingEndpoints.Sale(ctx, db, limits, outbox);
        if (StatusOf(r) >= 400) return r;
        // the sale as it is now, as GET sales gives it (api_sale(): a seller reads their buyers' invoices only through it)
        return Edge.Json(await db.ScalarAsync(who.Caller, "select api_sale($1)::text", [sale], ctx.RequestAborted));
    }

    /// <summary>POST sales/{id}/paid: the buyer's payment is in their account.</summary>
    internal static Task<IResult> Paid(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox) =>
        SaleActAsync(ctx, db, limits, outbox, id, (sale, _) => new JsonObject { ["action"] = "confirm_paid", ["invoiceId"] = sale.ToString() });

    /// <summary>POST sales/{id}/sent { courier, number }: it's sent, with its tracking if it has one.</summary>
    internal static Task<IResult> Sent(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox) =>
        SaleActAsync(ctx, db, limits, outbox, id, (sale, b) => new JsonObject
            { ["action"] = "sent", ["invoiceId"] = sale.ToString(), ["courier"] = b.TextOrEmpty("courier"), ["number"] = b.TextOrEmpty("number") });

    /// <summary>POST sales/{id}/shipping { amount, note }: shipping arranged after the sale, its cost.</summary>
    internal static Task<IResult> Shipping(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox) =>
        SaleActAsync(ctx, db, limits, outbox, id, (sale, b) => new JsonObject
            { ["action"] = "shipping", ["invoiceId"] = sale.ToString(), ["amount"] = b["amount"]?.DeepClone(), ["note"] = b.TextOrEmpty("note") });

    /// <summary>POST sales/{id}/refunded: a cancelled sale's refund is sent back.</summary>
    internal static Task<IResult> Refunded(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox) =>
        SaleActAsync(ctx, db, limits, outbox, id, (sale, _) => new JsonObject { ["action"] = "refunded", ["invoiceId"] = sale.ToString() });

    /// <summary>POST sales/{id}/problem { reason, note }: the sale has fallen through (migration 142: we ask the buyer to confirm).</summary>
    internal static Task<IResult> Problem(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox) =>
        SaleActAsync(ctx, db, limits, outbox, id, (sale, b) => new JsonObject
            { ["action"] = "report", ["invoiceId"] = sale.ToString(), ["reason"] = b.TextOrEmpty("reason"), ["note"] = b.TextOrEmpty("note") });

    /// <summary>POST sales/{id}/problem/withdraw: it's going ahead after all (what the seller told us, still open, is withdrawn).</summary>
    internal static async Task<IResult> ProblemWithdraw(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox)
    {
        var (who, sale, refusal) = await SaleAsync(ctx, db, id);
        if (who is null) return refusal!;
        var open = await db.ScalarAsync(who.Caller, "select v->>'id' from (select failed_sale_view($1) v) x where v->>'status' = 'open'", [sale], ctx.RequestAborted);
        if (open is null) return Fail("conflict", PublicApi.Words("noProblem"), 409);
        return await SaleActAsync(ctx, db, limits, outbox, id, (s, _) => new JsonObject { ["action"] = "withdraw", ["problemId"] = long.Parse(open, System.Globalization.CultureInfo.InvariantCulture) });
    }

    /// <summary>POST sales/{id}/feedback { rating, comment }: feedback for the buyer (or a change to it, within 30 days).</summary>
    internal static async Task<IResult> Feedback(HttpContext ctx, string id, Db db, Limits limits, Outbox outbox)
    {
        var b = await Body.ReadAsync(ctx);
        var (who, sale, refusal) = await SaleAsync(ctx, db, id);
        if (who is null) return refusal!;
        Hand(ctx, new JsonObject { ["invoiceId"] = sale.ToString(), ["rating"] = b.TextOrEmpty("rating"), ["comment"] = b.TextOrEmpty("comment") });
        return await TradeEndpoints.Feedback(ctx, db, limits, outbox);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Shipping templates
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET shipping-templates: theirs.</summary>
    internal static async Task<IResult> Templates(HttpContext ctx, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        ctx.Request.QueryString = QueryString.Empty;
        return await ShipTemplateEndpoints.List(ctx, db);
    }

    /// <summary>POST shipping-templates { template }: a new one, or a change to one (its id).</summary>
    internal static async Task<IResult> SaveTemplate(HttpContext ctx, Db db, Limits limits)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (b["template"] is not JsonObject template) return Fail("bad_request", PublicApi.Words("badBody"), 400);
        Hand(ctx, new JsonObject { ["op"] = "save", ["template"] = template.DeepClone() });
        return await ShipTemplateEndpoints.Change(ctx, db, limits);
    }

    /// <summary>DELETE shipping-templates/{id}: deleted; its listings keep their shipping.</summary>
    internal static async Task<IResult> DeleteTemplate(HttpContext ctx, long id, Db db, Limits limits)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        Hand(ctx, new JsonObject { ["op"] = "delete", ["id"] = id });
        return await ShipTemplateEndpoints.Change(ctx, db, limits);
    }

    /// <summary>POST shipping-templates/{id}/apply { listings }: listings put on it.</summary>
    internal static async Task<IResult> ApplyTemplate(HttpContext ctx, long id, Db db, Limits limits)
    {
        var (who, refusal) = await AppAsync(ctx, db, "write");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (b["listings"] is not JsonArray lots) return Fail("bad_request", PublicApi.Words("badBody"), 400);
        Hand(ctx, new JsonObject { ["op"] = "apply", ["id"] = id, ["lots"] = lots.DeepClone() });
        return await ShipTemplateEndpoints.Change(ctx, db, limits);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Updates: what's happened to their listings and sales
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET updates?after=: oldest first, after the last one the application has (send back next as it is).</summary>
    internal static async Task<IResult> Updates(HttpContext ctx, Db db)
    {
        var (who, refusal) = await AppAsync(ctx, db, "read");
        if (who is null) return refusal!;
        DateTimeOffset? afterAt = null;
        Guid? afterId = null;
        if (ctx.Request.Query["after"].ToString() is { Length: > 0 } after)
        {
            var parts = after.Split(',');
            if (parts.Length != 2 || !DateTimeOffset.TryParse(parts[0], CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) || !Guid.TryParse(parts[1], out var g))
                return Fail("bad_request", PublicApi.Words("badAfter"), 400);
            afterAt = at;
            afterId = g;
        }
        var doc = JsonNode.Parse(await db.ScalarAsync(who.Caller, "select api_updates($1, $2, $3)::text", [afterAt, afterId, PublicApi.Limit("updates")], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        var list = doc["updates"] as JsonArray ?? [];
        var site = Site(ctx);
        foreach (var u in list.OfType<JsonObject>())
            if (u["link"] is JsonValue link && Js.String(link) is { Length: > 0 } l && l.StartsWith('/')) u["url"] = site + l;
        var last = list.OfType<JsonObject>().LastOrDefault();
        var sent = ctx.Request.Query["after"].ToString();
        doc["next"] = last is null ? (sent.Length > 0 ? sent : null)
            : $"{DateTimeOffset.Parse(Js.String(last["at"]), CultureInfo.InvariantCulture).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.ffffffZ", CultureInfo.InvariantCulture)},{Js.String(last["id"])}";
        return Results.Json(doc);
    }
}
