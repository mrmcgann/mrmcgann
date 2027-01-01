using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The partner API (migration 81; register section 35), the way the reference site's Motors API takes a dealer's stock from its
/// software. A business connects its dealer software on the dealer dashboard's Software page (a client ID and a secret,
/// for its stock, its leads or both: its owner and managers, the stock settings' right); the software trades them for an
/// access token (OAuth 2.0's client credentials, RFC 6749 section 4.4) and calls the API with it (RFC 6750). Its words,
/// limits and fields are src/lib/partnerApi.ts' (Words/Partner.cs). Stock goes through <see cref="StockImport"/>, one
/// listing at a time, with a stock file's own rules; leads and questions through the leads inbox's own functions, run as
/// the business's owner with the software's name in the claims ("via"), so the activity list says who.
///  - POST /api/partner/token (a form: grant_type=client_credentials; the client ID and secret by HTTP Basic, or as
///    client_id and client_secret; scope optional): { access_token, token_type, expires_in, scope }.
///  - /api/partner/v1: account; stock (GET ?status=&amp;page=&amp;page_size=), stock/{stock_number} (GET, PUT, DELETE ?sold=);
///    top-picks (GET, PUT { top_picks }: the dealer dashboard's top picks, migration 108, chosen by the software the way
///    dealer software chooses a dealer's Top Picks on the reference site); leads (GET ?after=), leads/{id} (POST { status, note });
///    questions (GET), questions/{id}/answer (POST { answer }); metadata (public).
///  - The dashboard's: GET /api/dealer/software, POST /api/dealer/software { op: "connect" { name, scopes } | "switch-off" { id } },
///    each answer with the connections our team switched off in the last 90 days and why (migration 106: staff switch one
///    off from Admin -> Stores, the action software-off).
/// </summary>
public static class PartnerEndpoints
{
    private const string Realm = "Tyrebiter";

    public static void MapPartnerEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/partner/token", Token).RequireRateLimiting("partner");
        app.MapGet("/api/partner/v1/metadata", Metadata);
        app.MapGet("/api/partner/v1/account", Account).RequireRateLimiting("partner");
        app.MapGet("/api/partner/v1/stock", List).RequireRateLimiting("partner");
        app.MapGet("/api/partner/v1/stock/{*reference}", One).RequireRateLimiting("partner");
        app.MapPut("/api/partner/v1/stock/{*reference}", Put).RequireRateLimiting("partner");
        app.MapDelete("/api/partner/v1/stock/{*reference}", Down).RequireRateLimiting("partner");
        app.MapGet("/api/partner/v1/top-picks", TopPicks).RequireRateLimiting("partner");
        app.MapPut("/api/partner/v1/top-picks", ChooseTopPicks).RequireRateLimiting("partner");
        app.MapGet("/api/partner/v1/leads", Leads).RequireRateLimiting("partner");
        app.MapPost("/api/partner/v1/leads/{id:long}", Lead).RequireRateLimiting("partner");
        app.MapGet("/api/partner/v1/questions", Questions).RequireRateLimiting("partner");
        app.MapPost("/api/partner/v1/questions/{id:guid}/answer", Answer).RequireRateLimiting("partner");
        app.MapGet("/api/dealer/software", Connections).RequireRateLimiting("member");
        app.MapPost("/api/dealer/software", Connect).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Partner");

    /// <summary>An error, in words, with its code (PARTNER_ERRORS) and anything more it says.</summary>
    private static IResult Fail(string code, string words, int status, params (string Key, JsonNode? Value)[] more)
    {
        var o = new JsonObject { ["error"] = words, ["code"] = code };
        foreach (var (k, v) in more) o[k] = v;
        return Results.Json(o, statusCode: status);
    }

    /// <summary>A token's error, as OAuth 2.0 words it (RFC 6749 section 5.2).</summary>
    private static IResult OAuthFail(HttpContext ctx, string error, int status, bool basic = false)
    {
        if (basic) ctx.Response.Headers.WWWAuthenticate = $"Basic realm=\"{Realm}\"";
        return Results.Json(new JsonObject { ["error"] = error, ["error_description"] = Partner.Words($"oauth.{error}") }, statusCode: status);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The token
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// POST /api/partner/token: a connection's client ID and secret traded for an access token for an hour (no refresh
    /// token: ask again). Never kept by anyone (RFC 6749 section 5.1); a hash is all we keep.
    /// </summary>
    internal static async Task<IResult> Token(HttpContext ctx, Db db, Limits limits)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers.Pragma = "no-cache";
        if (!ctx.Request.HasFormContentType) return OAuthFail(ctx, "invalid_request", 400);
        IFormCollection form;
        try
        {
            form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
        }
        catch (Exception e) when (e is InvalidDataException or BadHttpRequestException or IOException)
        {
            return OAuthFail(ctx, "invalid_request", 400);
        }
        var grant = form["grant_type"].ToString();
        if (grant.Length == 0) return OAuthFail(ctx, "invalid_request", 400);
        if (grant != "client_credentials") return OAuthFail(ctx, "unsupported_grant_type", 400);
        // the client: HTTP Basic (its ID and secret form-encoded, then base64) or the form's, never both
        var auth = ctx.Request.Headers.Authorization.ToString();
        var basic = auth.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase);
        string id, secret;
        if (basic)
        {
            if (form.ContainsKey("client_secret")) return OAuthFail(ctx, "invalid_request", 400);
            try
            {
                var pair = Encoding.UTF8.GetString(Convert.FromBase64String(auth[6..].Trim()));
                var colon = pair.IndexOf(':', StringComparison.Ordinal);
                if (colon < 0) return OAuthFail(ctx, "invalid_client", 401, basic: true);
                id = Uri.UnescapeDataString(pair[..colon].Replace('+', ' '));
                secret = Uri.UnescapeDataString(pair[(colon + 1)..].Replace('+', ' '));
            }
            catch (FormatException)
            {
                return OAuthFail(ctx, "invalid_client", 401, basic: true);
            }
        }
        else
        {
            id = form["client_id"].ToString();
            secret = form["client_secret"].ToString();
        }
        if (id.Length is 0 or > 100 || secret.Length is 0 or > 200) return OAuthFail(ctx, "invalid_client", 401, basic);
        // scope: space-separated, what it may do (none asked: everything the connection may)
        var scope = form["scope"].ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct(StringComparer.Ordinal).ToArray();
        if (scope.Any((s) => !Partner.Scopes.Contains(s))) return OAuthFail(ctx, "invalid_scope", 400);
        // tokens for a connection, an hour at a time; and anyone guessing at them, from wherever they are
        if (!await limits.AllowAsync($"partner-token:{Limits.ClientIp(ctx)}", 300, 3600) || !await limits.AllowAsync($"partner-token:{id}", Partner.Limits.TokensPerHour, 3600))
        {
            ctx.Response.Headers.RetryAfter = "3600";
            return Results.Json(new JsonObject { ["error"] = "slow_down", ["error_description"] = Partner.Words("oauth.slow_down") }, statusCode: 429);
        }
        var token = "tbt_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        try
        {
            var issued = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select partner_token_issue($1, $2, $3, $4, $5)::text",
                [id, StockImport.KeyHash(secret), scope.Length > 0 ? scope : null, StockImport.KeyHash(token), Partner.Limits.TokenSeconds], ctx.RequestAborted) ?? "{}");
            var scopes = (issued?["scopes"] as JsonArray ?? []).Select((s) => Js.String(s));
            return Results.Json(new JsonObject
            {
                ["access_token"] = token, ["token_type"] = "Bearer", ["expires_in"] = Partner.Limits.TokenSeconds, ["scope"] = string.Join(' ', scopes),
            });
        }
        catch (PostgresException e) when (e.MessageText.Contains("partner_scope", StringComparison.Ordinal))
        {
            return OAuthFail(ctx, "invalid_scope", 400);
        }
        catch (PostgresException e) when (e.MessageText.Contains("partner_client", StringComparison.Ordinal))
        {
            return OAuthFail(ctx, "invalid_client", 401, basic);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Who's calling: a token's connection, its business and what it may do
    // -----------------------------------------------------------------------------------------------------------------

    private sealed record Software(long Client, string Name, long Store, string Slug, string StoreName, Guid Owner, string[] Scopes)
    {
        public Caller Caller => Caller.Software(Owner, Name);
    }

    private static IResult Unauthorised(HttpContext ctx, bool sent)
    {
        // no token: just the scheme; a bad one: why (RFC 6750 section 3)
        ctx.Response.Headers.WWWAuthenticate = sent ? $"Bearer realm=\"{Realm}\", error=\"invalid_token\"" : $"Bearer realm=\"{Realm}\"";
        return Fail("invalid_token", Partner.Words(sent ? "badToken" : "noToken"), 401);
    }

    /// <summary>The token's connection, when it's good, not over its calls a minute, and may do <paramref name="scope"/>.</summary>
    private static async Task<(Software? Who, IResult? Refusal)> SoftwareAsync(HttpContext ctx, Db db, string? scope)
    {
        Edge.Private(ctx);
        var auth = ctx.Request.Headers.Authorization.ToString();
        if (!auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return (null, Unauthorised(ctx, sent: false));
        var token = auth[7..].Trim();
        if (token.Length is < 10 or > 200 || !token.StartsWith("tbt_", StringComparison.Ordinal)) return (null, Unauthorised(ctx, sent: true));
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select partner_token_check($1, $2)::text",
            [StockImport.KeyHash(token), Partner.Limits.PerMinute], ctx.RequestAborted) ?? "null") as JsonObject;
        if (row is null) return (null, Unauthorised(ctx, sent: true));
        if (!Js.Truthy(row["allowed"]))
        {
            ctx.Response.Headers.RetryAfter = "60";
            return (null, Fail("rate_limited", Partner.Words("limited"), 429));
        }
        Security.Doors.TokenGood(ctx);
        var who = new Software((long)Js.Number(row["client"]), Js.String(row["name"]), (long)Js.Number(row["store"]), Js.String(row["slug"]), Js.String(row["store_name"]),
            Guid.Parse(Js.String(row["owner"])), (row["scopes"] as JsonArray ?? []).Select((s) => Js.String(s)).ToArray());
        if (scope is not null && !who.Scopes.Contains(scope))
        {
            ctx.Response.Headers.WWWAuthenticate = $"Bearer realm=\"{Realm}\", error=\"insufficient_scope\", scope=\"{scope}\"";
            return (null, Fail("insufficient_scope", Partner.Words($"scope.{scope}"), 403));
        }
        return (who, null);
    }

    private static string Site(HttpContext ctx) => ctx.RequestServices.GetRequiredService<IOptions<SiteOptions>>().Value.SiteUrl.TrimEnd('/');

    /// <summary>A listing as the API answers: the database's, with its address on the website.</summary>
    private static JsonObject? WithUrl(JsonNode? listing, string site)
    {
        if (listing is not JsonObject l) return null;
        l["url"] = site + Js.String(l["path"]);
        return l;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The business
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET account: the business, the connection, its dealer package and whether it can list now (if not, why).</summary>
    internal static async Task<IResult> Account(HttpContext ctx, Db db, StockImport stock)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, null);
        if (who is null) return refusal!;
        var store = await stock.StoreAsync(who.Owner, ctx.RequestAborted);
        var cant = store["cant"] is JsonValue c ? Js.String(c) : null;
        var package = Js.Truthy(store["package"]);
        var limit = (int)Js.Number(store["limit"]);
        var used = (int)Js.Number(store["used"]);
        return Results.Json(new JsonObject
        {
            ["business"] = new JsonObject { ["name"] = who.StoreName, ["store"] = who.Slug, ["url"] = $"{Site(ctx)}/stores/{who.Slug}" },
            ["connection"] = new JsonObject { ["name"] = who.Name, ["scopes"] = new JsonArray(who.Scopes.Select((s) => (JsonNode?)s).ToArray()) },
            ["package"] = package ? new JsonObject { ["level"] = store["tier"]?.DeepClone(), ["limit"] = limit, ["used"] = used, ["room"] = Math.Max(0, limit - used) } : null,
            ["ready"] = cant is null,
            ["reason"] = cant,
            ["reason_words"] = cant is null ? null : Stock.Words($"cant.{cant}"),
            ["version"] = "1",
        });
    }

    /// <summary>GET metadata (no token): a listing's fields, the categories and kinds, the words the API reads them as.</summary>
    internal static IResult Metadata(HttpContext ctx)
    {
        Edge.Public(ctx, 3600, 86400);
        return Results.Json(Partner.Metadata);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Stock
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// A stock number from the address, up to the stock file's limit: the path comes decoded but for "/" (as %2F), which
    /// a stock number can hold too (sent as it is, or escaped).
    /// </summary>
    private static string? Reference(string? raw)
    {
        var r = (raw ?? "").Replace("%2F", "/", StringComparison.OrdinalIgnoreCase).Trim();
        return r.Length is 0 || r.Length > Stock.Limits.RefChars || r.Any(char.IsControl) ? null : r;
    }

    private static IResult BadReference() => Fail("bad_request", Partner.Words("badRef", ("n", Stock.Limits.RefChars.ToString(CultureInfo.InvariantCulture))), 400);

    /// <summary>GET stock: the business's listings with stock numbers, a page at a time.</summary>
    internal static async Task<IResult> List(HttpContext ctx, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "stock");
        if (who is null) return refusal!;
        var q = ctx.Request.Query;
        var status = q["status"].ToString() is { Length: > 0 } s ? s : "open";
        if (status is not ("open" or "ended" or "all")) return Fail("bad_request", Partner.Words("badStatus"), 400);
        var page = 1;
        var size = Partner.Limits.PageSize;
        static bool Whole(string text, int most, out int n) => int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out n) && n >= 1 && n <= most;
        if ((q["page"].Count > 0 && !Whole(q["page"].ToString(), 1_000_000, out page)) || (q["page_size"].Count > 0 && !Whole(q["page_size"].ToString(), Partner.Limits.MaxPageSize, out size)))
            return Fail("bad_request", Partner.Words("badPage", ("n", Partner.Limits.MaxPageSize.ToString(CultureInfo.InvariantCulture))), 400);
        var doc = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select partner_stock($1, null, $2, $3, $4)::text", [who.Owner, status, page, size], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];
        var site = Site(ctx);
        foreach (var l in (doc["listings"] as JsonArray ?? []).OfType<JsonObject>()) WithUrl(l, site);
        return Results.Json(doc);
    }

    /// <summary>GET stock/{stock_number}: one listing (the open one, else the latest).</summary>
    internal static async Task<IResult> One(HttpContext ctx, string? reference, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "stock");
        if (who is null) return refusal!;
        if (Reference(reference) is not { } r) return BadReference();
        var listing = await ListingAsync(ctx, db, who, r);
        return listing is null ? Fail("not_found", Partner.Words("notFound"), 404) : Results.Json(listing);
    }

    private static async Task<JsonObject?> ListingAsync(HttpContext ctx, Db db, Software who, string reference) =>
        WithUrl(JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select partner_stock($1, $2, null, null, null)::text", [who.Owner, reference], ctx.RequestAborted) ?? "null"), Site(ctx));

    /// <summary>A refusal from listing or taking down, by its code.</summary>
    private static IResult Refused(HttpContext ctx, StockImport.OneResult r)
    {
        switch (r.Code)
        {
            case "not_ready":
                return Fail("not_ready", r.Problem!, 403, ("reason", r.Reason));
            case "running":
                ctx.Response.Headers.RetryAfter = "60";
                return Fail("running", r.Problem!, 409);
            case "full":
                return Fail("full", r.Problem!, 409);
            case "not_found":
                return Fail("not_found", r.Problem!, 404);
            default:
                return Fail("problem", r.Problem ?? Partner.Words("unknown"), 422);
        }
    }

    /// <summary>
    /// PUT stock/{stock_number}: the listing listed (201) or changed (200) from its fields, as a stock file's row: values
    /// as text, numbers, or true or false (null: left as it is); photos a list of https addresses in order.
    /// </summary>
    internal static async Task<IResult> Put(HttpContext ctx, string? reference, Db db, StockImport stock)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "stock");
        if (who is null) return refusal!;
        if (Reference(reference) is not { } r) return BadReference();
        var b = await Body.ReadAsync(ctx, 256 * 1024);
        if (!b.Parsed || b.Root.Count == 0) return Fail("bad_request", Partner.Words("badBody"), 400);
        var cells = new Dictionary<string, string>(StringComparer.Ordinal) { ["stock_ref"] = r };
        var photos = new List<string>();
        foreach (var (key, value) in b.Root)
        {
            if (key == "stock_number")
            {
                if (value is not null && !string.Equals(Js.String(value).Trim(), r, StringComparison.OrdinalIgnoreCase)) return Fail("bad_request", Partner.Words("refMismatch"), 400);
                continue;
            }
            if (key == "photos")
            {
                if (value is null) continue;
                var most = Stock.Limits.Photos.ToString(CultureInfo.InvariantCulture);
                if (value is not JsonArray list || list.Count > Stock.Limits.Photos) return Fail("bad_request", Partner.Words("badPhotos", ("n", most)), 400);
                foreach (var item in list)
                {
                    var text = item is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>().Trim() : "";
                    var found = Stock.Addresses(text).ToList();
                    if (found.Count != 1) return Fail("bad_request", Partner.Words("badPhotos", ("n", most)), 400);
                    if (!photos.Contains(found[0], StringComparer.Ordinal)) photos.Add(found[0]);
                }
                continue;
            }
            if (!Partner.Fields.Contains(key)) return Fail("bad_request", Partner.Words("badField", ("field", key)), 400);
            if (value is null) continue;
            if (value is not JsonValue cell) return Fail("bad_request", Partner.Words("badValue", ("field", key)), 400);
            var said = cell.GetValueKind() switch
            {
                JsonValueKind.String => cell.GetValue<string>().Trim(),
                JsonValueKind.Number => cell.ToJsonString(),
                JsonValueKind.True => "yes",
                JsonValueKind.False => "no",
                _ => null,
            };
            if (said is null) return Fail("bad_request", Partner.Words("badValue", ("field", key)), 400);
            // an empty video takes off one the software put on (migration 126); anything else empty is left as it is
            if (said.Length > 0 || key == "video") cells[key] = said;
        }
        var result = await stock.PutAsync(who.Owner, who.Name, new Stock.Row(1, r, cells, photos), Limits.ClientIp(ctx), ctx.Request.Headers.UserAgent.ToString(), ctx.RequestAborted);
        if (result.Result is null) return Refused(ctx, result);
        var listing = await ListingAsync(ctx, db, who, r);
        var answer = new JsonObject { ["result"] = result.Result, ["listing"] = listing };
        // what it didn't change: a Buy Now only listing that has sold some changes only how many are left
        if (result.Problem is { } note) answer["note"] = note;
        if (result.Result == "added") ctx.Response.Headers.Location = $"/api/partner/v1/stock/{Uri.EscapeDataString(r)}";
        return Results.Json(answer, statusCode: result.Result switch { "added" => 201, "pending" => 202, _ => 200 });
    }

    /// <summary>DELETE stock/{stock_number}?sold=true: its listing taken down (marked sold, or no longer for sale).</summary>
    internal static async Task<IResult> Down(HttpContext ctx, string? reference, Db db, StockImport stock)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "stock");
        if (who is null) return refusal!;
        if (Reference(reference) is not { } r) return BadReference();
        var sold = ctx.Request.Query["sold"].ToString().ToLowerInvariant() is "true" or "1" or "yes";
        var result = await stock.DownAsync(who.Owner, who.Name, r, sold, Limits.ClientIp(ctx), ctx.Request.Headers.UserAgent.ToString(), ctx.RequestAborted);
        if (result.Result is null) return Refused(ctx, result);
        return Results.Json(new JsonObject { ["result"] = result.Result, ["listing"] = await ListingAsync(ctx, db, who, r) },
            statusCode: result.Result == "pending" ? 202 : 200);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Top picks: the dealer dashboard's own (migration 108), as the business's owner, with the software's name, the way
    // dealer software chooses a dealer's Top Picks on the reference site
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>The business's top picks page (store_top_picks(): its picks that show, and every live listing), as its owner.</summary>
    private static async Task<JsonObject> PicksPageAsync(HttpContext ctx, Db db, Software who) =>
        JsonNode.Parse(await db.ScalarAsync(who.Caller, "select store_top_picks()::text", [], ctx.RequestAborted) ?? "{}") as JsonObject ?? [];

    /// <summary>The top picks as the API says them: how many there can be, and each in order with its stock number (none
    /// for a listing listed by hand), its listing number, its title and its address.</summary>
    private static JsonObject PicksDoc(JsonObject page, string site)
    {
        var live = (page["listings"] as JsonArray ?? []).OfType<JsonObject>().ToDictionary((l) => (long)Js.Number(l["id"]));
        var picks = new JsonArray();
        foreach (var id in (page["picks"] as JsonArray ?? []).Select((x) => (long)Js.Number(x)))
        {
            if (!live.TryGetValue(id, out var l)) continue;
            picks.Add(new JsonObject
            {
                ["position"] = picks.Count + 1, ["stock_number"] = l["stock_ref"]?.DeepClone(), ["listing_id"] = id, ["title"] = l["title"]?.DeepClone(),
                ["url"] = $"{site}/lot/{id}",
            });
        }
        return new JsonObject { ["max"] = page["max"]?.DeepClone(), ["top_picks"] = picks };
    }

    /// <summary>GET top-picks: the business's top picks, in its order (the ones still live: one that ends drops off).</summary>
    internal static async Task<IResult> TopPicks(HttpContext ctx, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "stock");
        if (who is null) return refusal!;
        return Results.Json(PicksDoc(await PicksPageAsync(ctx, db, who), Site(ctx)));
    }

    /// <summary>
    /// PUT top-picks { top_picks }: the business's top picks chosen, in order, each by its stock number (text: its live
    /// listing with it, in any case) or its listing number (a whole number, for one listed by hand). The list replaces
    /// the one there; an empty one takes them all away. Saved as the dashboard saves them, so the team's activity says the
    /// software changed them.
    /// </summary>
    internal static async Task<IResult> ChooseTopPicks(HttpContext ctx, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "stock");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        var page = await PicksPageAsync(ctx, db, who);
        var max = (int)Js.Number(page["max"]);
        IResult Bad() => Fail("bad_request", Partner.Words("badPicks", ("n", max.ToString(CultureInfo.InvariantCulture))), 400);
        if (!b.Parsed || b["top_picks"] is not JsonArray sent || sent.Count > max) return Bad();
        var live = (page["listings"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var byRef = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        foreach (var l in live)
            if (l["stock_ref"] is JsonValue sr && sr.GetValueKind() == JsonValueKind.String) byRef.TryAdd(sr.GetValue<string>(), (long)Js.Number(l["id"]));
        var ids = new JsonArray();
        foreach (var item in sent)
        {
            if (item is JsonValue text && text.GetValueKind() == JsonValueKind.String)
            {
                var r = text.GetValue<string>().Trim();
                if (r.Length is 0 || r.Length > Stock.Limits.RefChars || r.Any(char.IsControl)) return Bad();
                if (!byRef.TryGetValue(r, out var id)) return Fail("problem", Partner.Words("noPickRef", ("ref", r)), 422);
                ids.Add(id);
            }
            else if (item is JsonValue number && number.GetValueKind() == JsonValueKind.Number && number.TryGetValue<long>(out var listing) && listing > 0)
            {
                if (!live.Any((l) => (long)Js.Number(l["id"]) == listing))
                    return Fail("problem", Partner.Words("noPickId", ("id", listing.ToString(CultureInfo.InvariantCulture))), 422);
                ids.Add(listing);
            }
            else return Bad();
        }
        try
        {
            await db.ScalarAsync(who.Caller, "select store_top_picks_save($1)::text", [Db.Json(new JsonObject { ["picks"] = ids }.ToJsonString())], ctx.RequestAborted);
        }
        catch (PostgresException e) when (e.MessageText.Contains("top_picks:", StringComparison.Ordinal))
        {
            return Fail("problem", Members.Friendly(e, Log(ctx)), 422);
        }
        return Results.Json(PicksDoc(await PicksPageAsync(ctx, db, who), Site(ctx)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // Leads and questions: the leads inbox's own, as the business's owner, with the software's name
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>GET leads?after=: the business's leads after the last one the software has, oldest first.</summary>
    internal static async Task<IResult> Leads(HttpContext ctx, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "leads");
        if (who is null) return refusal!;
        long after = 0;
        if (ctx.Request.Query["after"].Count > 0 && (!long.TryParse(ctx.Request.Query["after"].ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out after) || after < 0))
            return Fail("bad_request", Partner.Words("badAfter"), 400);
        return Edge.Json(await db.ScalarAsync(Caller.Service, "select partner_leads($1, $2, $3)::text", [who.Owner, after, Partner.Limits.Leads], ctx.RequestAborted));
    }

    /// <summary>POST leads/{id} { status?, note? }: where it's up to, and the business's note (the activity list says it was the software).</summary>
    internal static async Task<IResult> Lead(HttpContext ctx, long id, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "leads");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        var status = b["status"];
        var note = b["note"];
        bool Text(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String;
        if ((status is not null && !Text(status)) || (note is not null && !Text(note)) || (status is null && note is null))
            return Fail("bad_request", Partner.Words("badLead"), 400);
        try
        {
            await db.ScalarAsync(who.Caller, "select dealer_lead_update($1, $2, $3)::text",
                [id, status is null ? null : Js.String(status), note is null ? null : Js.String(note)], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            if (e.MessageText.Contains("lead_gone", StringComparison.Ordinal)) return Fail("not_found", Partner.Words("noLead"), 404);
            return Fail("bad_request", Members.Friendly(e, Log(ctx)), 400);
        }
        var doc = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select partner_leads($1, $2, 1)::text", [who.Owner, id - 1], ctx.RequestAborted) ?? "{}");
        return Results.Json(doc?["leads"]?[0]?.DeepClone());
    }

    /// <summary>GET questions: those on the business's listings waiting for an answer, and those answered in 30 days.</summary>
    internal static async Task<IResult> Questions(HttpContext ctx, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "leads");
        if (who is null) return refusal!;
        var list = JsonNode.Parse(await db.ScalarAsync(who.Caller, "select dealer_questions()::text", [], ctx.RequestAborted) ?? "[]") as JsonArray ?? [];
        var questions = new JsonArray();
        foreach (var q in list.OfType<JsonObject>())
            questions.Add(new JsonObject
            {
                ["id"] = q["id"]?.DeepClone(), ["listing_id"] = q["lot_id"]?.DeepClone(), ["title"] = q["title"]?.DeepClone(), ["question"] = q["question"]?.DeepClone(),
                ["answer"] = q["answer"]?.DeepClone(), ["status"] = q["status"]?.DeepClone(), ["asked_at"] = q["at"]?.DeepClone(), ["answered_at"] = q["answered_at"]?.DeepClone(),
            });
        return Results.Json(new JsonObject { ["questions"] = questions });
    }

    /// <summary>POST questions/{id}/answer { answer }: answered on the listing, for everyone.</summary>
    internal static async Task<IResult> Answer(HttpContext ctx, Guid id, Db db)
    {
        var (who, refusal) = await SoftwareAsync(ctx, db, "leads");
        if (who is null) return refusal!;
        var b = await Body.ReadAsync(ctx);
        if (b.Text("answer") is not { } answer) return Fail("bad_request", Partner.Words("badAnswer"), 400);
        try
        {
            await db.ScalarAsync(who.Caller, "select dealer_answer_question($1, $2)::text", [id, answer], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            if (e.MessageText.Contains("question_not_found", StringComparison.Ordinal)) return Fail("not_found", Partner.Words("noQuestion"), 404);
            return Fail("problem", Members.Friendly(e, Log(ctx)), 422);
        }
        return Results.Json(new JsonObject { ["ok"] = true });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // The dealer dashboard's Software page: connecting software, and switching it off (the stock settings' right)
    // -----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// The connections as the Software page shows them, how many there can be, and those our team switched off in the last
    /// 90 days, with why (migration 106).
    /// </summary>
    private static async Task<JsonObject> ListedAsync(Db db, long store, string? json, CancellationToken cancel) => new()
    {
        ["connections"] = JsonNode.Parse(json ?? "[]"),
        ["max"] = Partner.Limits.Connections,
        ["stopped"] = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select partner_clients_stopped($1)::text", [store], cancel) ?? "[]"),
    };

    /// <summary>GET /api/dealer/software: the business's connections (never a secret), and those our team switched off.</summary>
    internal static async Task<IResult> Connections(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to connect your software.");
        var (access, refusal) = await TeamEndpoints.NeedAsync(ctx, db, who, "settings");
        if (access is null) return refusal!;
        var store = (long)Js.Number(access["store"]);
        return Results.Json(await ListedAsync(db, store, await db.ScalarAsync(Caller.Service, "select partner_clients_of($1)::text", [store], ctx.RequestAborted), ctx.RequestAborted));
    }

    /// <summary>POST /api/dealer/software { op }: "connect" { name, scopes } (its client ID and secret, shown once), "switch-off" { id }.</summary>
    internal static async Task<IResult> Connect(HttpContext ctx, Db db, Limits limits)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to connect your software.");
        var (access, refusal) = await TeamEndpoints.NeedAsync(ctx, db, who, "settings");
        if (access is null) return refusal!;
        var store = (long)Js.Number(access["store"]);
        try
        {
            switch (b.Text("op"))
            {
                case "connect":
                {
                    if (await Fresh.FirstAsync(ctx) is { } first) return first;
                    if (!await limits.AllowAsync($"partner-connect:{store}", 20, 3600)) return Members.Fail("Too many connections made in an hour. Try again soon.", 429);
                    var scopes = (b["scopes"] as JsonArray ?? []).Select((s) => s is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : "").ToArray();
                    var clientId = "tbc_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(24));
                    var secret = "tbs_" + Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
                    var list = await db.ScalarAsync(Caller.Service, "select partner_client_make($1, $2, $3, $4, $5, $6, $7)::text",
                        [store, who.UserId!.Value, b.Text("name") ?? "", scopes, clientId, StockImport.KeyHash(secret), secret[^4..]], ctx.RequestAborted);
                    var answer = await ListedAsync(db, store, list, ctx.RequestAborted);
                    answer["made"] = new JsonObject { ["client_id"] = clientId, ["secret"] = secret };
                    await Fresh.ToldAsync(ctx, "software", "noticeSoftware", Js.Slice(b.Text("name") ?? "", 60), new() { ["name"] = Js.Slice(b.Text("name") ?? "", 60) });
                    Once.HoldsSecret(ctx);
                    return Results.Json(answer);
                }
                case "switch-off":
                    return Results.Json(await ListedAsync(db, store, await db.ScalarAsync(Caller.Service, "select partner_client_revoke($1, $2, $3)::text",
                        [store, who.UserId!.Value, (long)Js.Number(b["id"])], ctx.RequestAborted), ctx.RequestAborted));
                default:
                    return Members.Fail(Partner.Words("unknown"));
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
