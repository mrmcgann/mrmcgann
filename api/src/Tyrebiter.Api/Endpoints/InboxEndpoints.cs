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
/// store's owner: the database decides (their own store's only). Replies go from the business's own email; Tyrebiter
/// sends nothing for it. The questions asked on its listings are the seller's questions (/api/seller/questions),
/// answered on the listing.
///  - GET /api/dealer/inbox?status=&amp;q=&amp;before=: the emails, newest first, 30 at a time, with how many are at each step
///    and how many questions wait.
///  - GET /api/dealer/inbox/counts: how many emails are new and how many questions wait (the dealer dashboard's menu).
///  - GET /api/dealer/inbox/{id}: one email in full (marked read), the listing as it is now, the buyer's other emails.
///  - POST /api/dealer/inbox/{id} { status?, note? }: where it's up to ("new", "contacted", "sold", "lost"); the note
///    ("" takes it away).
///  - GET /api/dealer/inbox.csv: the inbox as a spreadsheet.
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
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Inbox");

    /// <summary>A refusal in words: no store, or an email that isn't theirs (any more), is 404; anything else 400.</summary>
    private static IResult Refused(HttpContext ctx, PostgresException e) =>
        Members.Fail(Members.Friendly(e, Log(ctx)),
            e.MessageText.Contains("no_store", StringComparison.Ordinal) || e.MessageText.Contains("lead_gone", StringComparison.Ordinal) ? 404 : 400);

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

    /// <summary>GET ?status=&amp;q=&amp;before=: dealer_inbox(status, q, before, 30).</summary>
    internal static Task<IResult> List(HttpContext ctx, Db db)
    {
        var query = ctx.Request.Query;
        var status = query["status"].FirstOrDefault() is { Length: > 0 } s ? s : null;
        var find = (query["q"].FirstOrDefault() ?? "").Trim();
        long? before = long.TryParse(query["before"].FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var b) && b > 0 ? b : null;
        return Read(ctx, db, "select dealer_inbox($1::text, $2::text, $3::bigint, 30)::text",
            [status, find.Length > 0 ? find[..Math.Min(find.Length, 100)] : null, before]);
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
