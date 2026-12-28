using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The leads inbox (migration 78; the dealer dashboard's Inbox): every email a buyer sent the business from one of its
/// listings, as the email had it, kept 12 months, with where each is up to and a private note. Read and kept as the
/// store's owner and everyone on its team whose role has the inbox (migration 80): the database decides (their own
/// business's only). Replies go from the business's own email; Tyrebiter sends nothing for it but its automatic reply.
/// The questions asked on its listings are answered on the listing.
///  - GET /api/dealer/inbox?status=&amp;kind=&amp;q=&amp;before=: the emails, newest first, 30 at a time, with how many are at
///    each step, how many of each kind (migration 79: an email, a viewing request, a trade-in) and how many questions wait.
///  - GET /api/dealer/inbox/counts: how many emails are new and how many questions wait (the dealer dashboard's menu).
///  - GET /api/dealer/inbox/{id}: one email in full (marked read), the listing as it is now, the buyer's other emails.
///  - POST /api/dealer/inbox/{id} { status?, note? }: where it's up to ("new", "contacted", "sold", "lost"); the note
///    ("" takes it away).
///  - GET /api/dealer/inbox.csv: the inbox as a spreadsheet.
///  - GET /api/dealer/forms and POST /api/dealer/forms { hours, viewings, viewing_note, trade_ins, reply }: the business's
///    enquiry forms (migration 79): its opening hours, its "Arrange a viewing" and trade-in forms, its automatic reply
///    (store_forms(), store_forms_save()). Its store page and listings show them straight away here. The owner's and
///    managers'.
///  - GET /api/dealer/listing-text and POST /api/dealer/listing-text { subtitle, text }: the business's standard subtitle
///    and text for every listing (migration 86, the dealer tool's standard vehicle text): store_listing_text(),
///    store_listing_text_save(). The owner's and managers'.
///  - GET /api/dealer/services and POST /api/dealer/services { services: [{ kind, link, licence }] }: the business's dealer services
///    (migrations 107 and 160, the reference site's Dealer Services): store_services(), store_services_save(). Its store page and listings show
///    them while it's on show with an Enhanced, Premium or Ultimate package. The owner's and managers'.
///  - GET /api/dealer/top-picks and POST /api/dealer/top-picks { picks: [listing numbers] }: the business's top picks
///    (migration 108, the "Top picks" on a reference-site dealer's store page): store_top_picks(), store_top_picks_save(),
///    each listing to choose from with its cover photo's address. Its store's page shows them first. The owner's, and
///    anyone on its team with the stock (a manager or its stock person).
///  - GET /api/dealer/questions and POST /api/dealer/questions { id, answer }: the questions on the business's listings,
///    answered for it (dealer_questions(), dealer_answer_question(): migration 80, for its owner and its team's inbox).
/// A role that doesn't include it is 403, in words.
/// </summary>
public static class InboxEndpoints
{
    private const string SignIn = "Log in to see your inbox.";

    public static void MapInboxEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/dealer/inbox", List).RequireRateLimiting("member");
        app.MapGet("/api/dealer/inbox/counts", Counts).RequireRateLimiting("member");
        app.MapGet("/api/dealer/inbox.csv", Sheet).RequireRateLimiting("member");
        app.MapGet("/api/dealer/inbox/{id:long}", One).RequireRateLimiting("member");
        app.MapPost("/api/dealer/inbox/{id:long}", Update).RequireRateLimiting("member");
        app.MapGet("/api/dealer/forms", Forms).RequireRateLimiting("member");
        app.MapPost("/api/dealer/forms", SaveForms).RequireRateLimiting("member");
        app.MapGet("/api/dealer/listing-text", ListingText).RequireRateLimiting("member");
        app.MapPost("/api/dealer/listing-text", SaveListingText).RequireRateLimiting("member");
        app.MapGet("/api/dealer/services", Services).RequireRateLimiting("member");
        app.MapPost("/api/dealer/services", SaveServices).RequireRateLimiting("member");
        app.MapGet("/api/dealer/top-picks", TopPicks).RequireRateLimiting("member");
        app.MapPost("/api/dealer/top-picks", SaveTopPicks).RequireRateLimiting("member");
        app.MapGet("/api/dealer/questions", Questions).RequireRateLimiting("member");
        app.MapPost("/api/dealer/questions", Answer).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Inbox");

    /// <summary>A refusal in words: no store, or an email that isn't theirs (any more), is 404; a role on the business's
    /// team that doesn't include it 403; anything else 400.</summary>
    private static IResult Refused(HttpContext ctx, PostgresException e) =>
        Members.Fail(Members.Friendly(e, Log(ctx)), e.MessageText.Contains("lead_gone", StringComparison.Ordinal) ? 404 : TeamEndpoints.Status(e));

    private static async Task<IResult> Read(HttpContext ctx, Db db, string sql, object?[] args)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, sql, args, ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>One email as the website shows it: the listing with its cover photo's address, as a card has it ($1 is the photos' address).</summary>
    private static string Lead(string call) => $"""
        select (case when jsonb_typeof(l->'listing') = 'object'
          then l || jsonb_build_object('listing', (l->'listing') || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(l->'listing'->>'cover_path')")}))
          else l end)::text
        from {call} l
        """;

    /// <summary>GET ?status=&amp;kind=&amp;q=&amp;before=: dealer_inbox(status, kind, q, before, 30).</summary>
    internal static Task<IResult> List(HttpContext ctx, Db db)
    {
        var query = ctx.Request.Query;
        var status = query["status"].FirstOrDefault() is { Length: > 0 } s ? s : null;
        var kind = query["kind"].FirstOrDefault() is { Length: > 0 } k ? k : null;
        var find = (query["q"].FirstOrDefault() ?? "").Trim();
        long? before = long.TryParse(query["before"].FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var b) && b > 0 ? b : null;
        return Read(ctx, db, "select dealer_inbox($1::text, $2::text, $3::text, $4::bigint, 30)::text",
            [status, kind, find.Length > 0 ? find[..Math.Min(find.Length, 100)] : null, before]);
    }

    /// <summary>GET: dealer_inbox_counts().</summary>
    internal static Task<IResult> Counts(HttpContext ctx, Db db) => Read(ctx, db, "select dealer_inbox_counts()::text", []);

    /// <summary>GET {id}: dealer_lead(id), marked read.</summary>
    internal static Task<IResult> One(HttpContext ctx, long id, Db db, IOptions<SiteOptions> site) =>
        Read(ctx, db, Lead("dealer_lead($2::bigint)"), [site.Value.PhotoBase, id]);

    /// <summary>POST {id} { status?, note? }: dealer_lead_update(id, status, note), the email as it is now.</summary>
    internal static async Task<IResult> Update(HttpContext ctx, long id, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var status = b.Text("status");
        var note = b["note"] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;
        if (status is null && note is null) return Members.Fail("Choose where it's up to, or write a note.");
        try
        {
            return Edge.Json(await db.ScalarAsync(who, Lead("dealer_lead_update($2::bigint, $3::text, $4::text)"), [site.Value.PhotoBase, id, status, note], ctx.RequestAborted));
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET: store_forms(), the business's settings as they're saved.</summary>
    internal static Task<IResult> Forms(HttpContext ctx, Db db) => Read(ctx, db, "select store_forms()::text", []);

    /// <summary>
    /// POST { hours, viewings, viewing_note, trade_ins, reply: { on, name, email, subject, open, closed } }: store_forms_save(),
    /// which checks every part. Only those parts go to it, each as the type it should be; the store's page and this server's
    /// copy of its listings forget what they had.
    /// </summary>
    internal static async Task<IResult> SaveForms(HttpContext ctx, Db db, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        static JsonNode? Text(JsonNode? n, int max) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Slice(v.GetValue<string>(), max) : null;
        static JsonNode? Flag(JsonNode? n) => n is JsonValue v && v.GetValueKind() is JsonValueKind.True or JsonValueKind.False ? v.GetValue<bool>() : null;
        JsonObject? hours = null;
        if (b.Object("hours") is { } h)
        {
            hours = [];
            foreach (var (day, value) in h.Take(7))
                hours[Js.Slice(day, 10)] = value is JsonArray a && a.Count == 2 ? new JsonArray(Text(a[0], 5), Text(a[1], 5)) : null;
        }
        var r = b.Object("reply");
        var body = new JsonObject
        {
            ["hours"] = hours,
            ["viewings"] = Flag(b["viewings"]),
            ["viewing_note"] = Text(b["viewing_note"], 1000),
            ["trade_ins"] = Flag(b["trade_ins"]),
            ["reply"] = new JsonObject
            {
                ["on"] = Flag(r?["on"]), ["name"] = Text(r?["name"], 200), ["email"] = Text(r?["email"], 300), ["subject"] = Text(r?["subject"], 500),
                ["open"] = Text(r?["open"], 5000), ["closed"] = Text(r?["closed"], 5000),
            },
        };
        try
        {
            var saved = await db.ScalarAsync(who, "select store_forms_save($1::jsonb)::text", [body.ToJsonString()], ctx.RequestAborted);
            cache.Forget("stores");
            // the business's page, whoever on its team saved them
            if (await db.ScalarAsync(who, "select dealer_access()->>'slug'", [], ctx.RequestAborted) is { } slug) cache.Forget($"store:{slug}");
            return Edge.Json(saved);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET: store_listing_text(), the business's standard subtitle and text for every listing (migration 86).</summary>
    internal static Task<IResult> ListingText(HttpContext ctx, Db db) => Read(ctx, db, "select store_listing_text()::text", []);

    /// <summary>
    /// POST { subtitle, text }: store_listing_text_save(), which checks both by a listing's own rules; either left empty takes
    /// it away. Its listings read them as they're shown, so this server's copies of the home page, its store page and its
    /// cards forget what they had (the rest catch up within their few seconds).
    /// </summary>
    internal static async Task<IResult> SaveListingText(HttpContext ctx, Db db, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        static JsonNode? Text(JsonNode? n, int max) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Slice(v.GetValue<string>(), max) : null;
        var body = new JsonObject { ["subtitle"] = Text(b["subtitle"], 500), ["text"] = Text(b["text"], 5000) };
        try
        {
            var saved = await db.ScalarAsync(who, "select store_listing_text_save($1::jsonb)::text", [body.ToJsonString()], ctx.RequestAborted);
            cache.Forget("home");
            if (await db.ScalarAsync(who, "select dealer_access()->>'slug'", [], ctx.RequestAborted) is { } slug) cache.Forget($"store:{slug}");
            return Edge.Json(saved);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET: store_services(), the business's dealer services (migration 107), whether they show now and its package.</summary>
    internal static Task<IResult> Services(HttpContext ctx, Db db) => Read(ctx, db, "select store_services()::text", []);

    /// <summary>
    /// POST { services: [{ kind, link, licence }] }: store_services_save(), which keeps the reference site's six, each once, each link its own
    /// page on the business's website (https), in the reference site's order, and refuses anything else in its words (anything that
    /// isn't a list of services is refused as one that didn't come through). Its store page shows them, so this server's
    /// copy of it forgets what it had (its listings catch up within their few seconds).
    /// </summary>
    internal static async Task<IResult> SaveServices(HttpContext ctx, Db db, PublicCache cache)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        static JsonNode? Text(JsonNode? n, int max) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Slice(v.GetValue<string>(), max) : null;
        JsonNode list = new JsonObject();
        if (b["services"] is JsonArray given)
        {
            var shaped = new JsonArray();
            foreach (var e in given.Take(12))
                shaped.Add(e is JsonObject o ? new JsonObject { ["kind"] = Text(o["kind"], 40), ["link"] = Text(o["link"], 300), ["licence"] = Text(o["licence"], 100) } : null);
            list = shaped;
        }
        try
        {
            var saved = await db.ScalarAsync(who, "select store_services_save($1::jsonb)::text", [new JsonObject { ["services"] = list }.ToJsonString()], ctx.RequestAborted);
            if (await db.ScalarAsync(who, "select dealer_access()->>'slug'", [], ctx.RequestAborted) is { } slug) cache.Forget($"store:{slug}");
            return Edge.Json(saved);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>The business's top picks as the website shows them: each listing to choose from with its cover photo's
    /// address, as a card has it ($1 is the photos' address).</summary>
    private static string Picks(string call) => $"""
        select (t || jsonb_build_object('listings', coalesce((select jsonb_agg(r || jsonb_build_object('cover_url', {PublicEndpoints.Photo("(r->>'cover_path')")}) order by n)
          from jsonb_array_elements(t->'listings') with ordinality e(r, n)), '[]'::jsonb)))::text
        from (select {call} t) x
        """;

    /// <summary>GET: store_top_picks(), the business's top picks (migration 108) and every listing it has live to choose from.</summary>
    internal static Task<IResult> TopPicks(HttpContext ctx, Db db, IOptions<SiteOptions> site) =>
        Read(ctx, db, Picks("store_top_picks()"), [site.Value.PhotoBase]);

    /// <summary>
    /// POST { picks: [listing numbers, in order] }: store_top_picks_save(), which keeps up to 10 of the business's own live
    /// listings, each once, in the order given, and refuses anything else in its words (anything that isn't a list of
    /// listing numbers is refused as one that didn't come through). Its store's page shows them, so this server's copy of
    /// it forgets what it had.
    /// </summary>
    internal static async Task<IResult> SaveTopPicks(HttpContext ctx, Db db, PublicCache cache, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        // the list as given, up to 40 (the database refuses more than 10 in its words); anything that isn't a list is none
        JsonNode? picks = b["picks"] is JsonArray given ? new JsonArray(given.Take(40).Select((n) => n?.DeepClone()).ToArray()) : null;
        try
        {
            var saved = await db.ScalarAsync(who, Picks("store_top_picks_save($2::jsonb)"),
                [site.Value.PhotoBase, new JsonObject { ["picks"] = picks }.ToJsonString()], ctx.RequestAborted);
            if (await db.ScalarAsync(who, "select dealer_access()->>'slug'", [], ctx.RequestAborted) is { } slug) cache.Forget($"store:{slug}");
            return Edge.Json(saved);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>GET: the questions on the business's listings, the open ones and the last 30 days' answers (dealer_questions()).</summary>
    internal static async Task<IResult> Questions(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        try
        {
            return Edge.Json($"{{\"questions\":{await db.ScalarAsync(who, "select dealer_questions()::text", [], ctx.RequestAborted) ?? "[]"}}}");
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>POST { id, answer }: answered for the business on the listing, for everyone, and the asker is told.</summary>
    internal static async Task<IResult> Answer(HttpContext ctx, Db db, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        if (!await limits.AllowAsync($"answer:{who.UserId}", 60, 3600)) return Members.Fail("Too many answers in an hour. Try again soon.", 429);
        try
        {
            await db.ScalarAsync(who, "select dealer_answer_question($1::uuid, $2)::text", [b.TextOrEmpty("id"), b.TextOrEmpty("answer")], ctx.RequestAborted);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
        outbox.Kick(ctx);
        return Results.Json(new { ok = true });
    }

    /// <summary>GET: the inbox as a spreadsheet (dealer_leads_csv(): the database's own cells).</summary>
    internal static async Task<IResult> Sheet(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Results.Text("Log in first", "text/plain; charset=utf-8", statusCode: 401);
        try
        {
            return Sheets.File(ctx, JsonNode.Parse(await db.ScalarAsync(who, "select dealer_leads_csv()::text", [], ctx.RequestAborted) ?? "null") as JsonObject);
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }
}
