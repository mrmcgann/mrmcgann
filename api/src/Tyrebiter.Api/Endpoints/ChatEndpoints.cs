using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Live chat, the reference site's way (migration 137; register section 86): a buyer on a live listing of a business whose store is
/// on show chats with the people on its team who answer its inbox (the reference site's dealers offer it on their listings
/// through its Drive Chat integration). Every rule is the database's, run as the member, and its refusals come back in its
/// words; who someone is to a chat (its buyer, or someone on the business's team whose role has the inbox) the database
/// decides on each call. A chat that's open asks what's new every few seconds (GET, kept to 300 a minute a member: "poll").
///  - GET /api/chats: the member's chats (my_chats()), each with its listing's cover photo and its business's logo.
///  - GET /api/chats/lot/{id}: a listing's chat for the member (chat_open()): whether they can start one and why not, the
///    business (and whether anyone's answering now), and their open one.
///  - POST /api/chats { lotId, body }: a chat started (chat_start()), or the message added to their open one about it.
///  - GET /api/chats/{id}?after=: a chat as the caller's side sees it (chat_read()), with its messages after the last they
///    have; what they've seen is marked.
///  - POST /api/chats/{id} { op: "send", body, after } | { op: "close" } | { op: "share" } (the buyer's mobile and email,
///    once) | { op: "report", reason, note }: chat_send(), chat_close(), chat_share(), chat_report().
///  - GET /api/dealer/chats?show=waiting|open|closed: the business's chats (dealer_chats()): what's waiting on an answer,
///    who's answering now, live chat's settings and the members stopped chatting with it.
///  - POST /api/dealer/chats { op: "here", available } (dealer_chat_here(): said every 30 seconds while the page is open)
///    | { op: "block", id, block, why } (dealer_chat_block()).
///  - GET and POST /api/dealer/chat-settings { on, greeting }: live chat on or off, and its greeting (the owner's and
///    managers': dealer_chat_settings(), dealer_chat_save()).
/// Signed out is 401; a chat that isn't theirs, or no business, 404; a role that doesn't include it 403.
/// </summary>
public static class ChatEndpoints
{
    public static void MapChatEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/chats", Mine).RequireRateLimiting("poll");
        app.MapGet("/api/chats/lot/{lotId:long}", ForLot).RequireRateLimiting("poll");
        app.MapPost("/api/chats", Start).RequireRateLimiting("member");
        app.MapGet("/api/chats/{id:long}", Read).RequireRateLimiting("poll");
        app.MapPost("/api/chats/{id:long}", Act).RequireRateLimiting("member");
        app.MapGet("/api/dealer/chats", Team).RequireRateLimiting("poll");
        app.MapPost("/api/dealer/chats", TeamAct).RequireRateLimiting("member");
        app.MapGet("/api/dealer/chat-settings", Settings).RequireRateLimiting("member");
        app.MapPost("/api/dealer/chat-settings", SaveSettings).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Chat");

    /// <summary>A chat as the apps and the website show it: its business's logo and its listing's cover photo, each an
    /// address ($1 is the photos' address, as a card's).</summary>
    internal static string Decorated(string d) => $"""
        ({d} || case when jsonb_typeof({d}->'store') = 'object' then jsonb_build_object('store', ({d}->'store')
                    || jsonb_build_object('logo_url', {StoreEndpoints.Picture($"{d}->'store'->>'logo_path'")})) else jsonb_build_object() end
              || case when jsonb_typeof({d}->'listing') = 'object' then jsonb_build_object('listing', ({d}->'listing')
                    || jsonb_build_object('cover_url', {PublicEndpoints.Photo($"({d}->'listing'->>'cover_path')")})) else jsonb_build_object() end)
        """;

    /// <summary>A call answering one chat, with its addresses.</summary>
    private static string One(string call) => $"select case when jsonb_typeof(d) = 'object' then {Decorated("d")} else d end::text from {call} d";

    /// <summary>A refusal in words: a chat that isn't theirs (or no business) 404, a role without the inbox 403, signed out 401.</summary>
    private static IResult Refused(HttpContext ctx, PostgresException e)
    {
        var words = Members.Friendly(e, Log(ctx));
        var m = e.MessageText;
        if (m.Contains("not_signed_in", StringComparison.Ordinal)) return Members.SignInFirst(Chat.Said("logIn"));
        if (m.StartsWith("live_chat:we couldn't find", StringComparison.Ordinal)) return Members.Fail(words, 404);
        return Members.Fail(words, TeamEndpoints.Status(e));
    }

    private static async Task<IResult> Run(HttpContext ctx, Db db, string sql, object?[] args)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(Chat.Said("logIn"));
        try
        {
            return Edge.Json(await db.ScalarAsync(who, sql, args, ctx.RequestAborted) ?? "null");
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    /// <summary>A message as it's sent to the database: never a NUL (Postgres keeps none), and never more than five times
    /// a message's most (the database says how long one can be, in its words).</summary>
    private static string Text(string? s)
    {
        var t = (s ?? "").Replace("\0", "", StringComparison.Ordinal);
        return t.Length > Chat.Limits.Message * 5 ? t[..(Chat.Limits.Message * 5)] : t;
    }

    /// <summary>?after= (the last message the caller has), or none.</summary>
    private static long? After(HttpContext ctx) =>
        long.TryParse(ctx.Request.Query["after"].FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var a) && a > 0 ? a : null;

    private static long? After(Body b) => Js.Id(b.Number("after")) is { } a && a > 0 ? a : null;

    /// <summary>GET: the member's chats, each with its listing's cover photo and its business's logo.</summary>
    internal static Task<IResult> Mine(HttpContext ctx, Db db, IOptions<SiteOptions> site) => Run(ctx, db, $"""
        select (o || jsonb_build_object('chats', coalesce((select jsonb_agg(e || jsonb_build_object(
            'cover_url', {PublicEndpoints.Photo("(e->>'cover_path')")},
            'store', (e->'store') || jsonb_build_object('logo_url', {StoreEndpoints.Picture("e->'store'->>'logo_path'")})) order by x.n)
          from jsonb_array_elements(o->'chats') with ordinality x(e, n)), '[]'::jsonb)))::text
        from my_chats() o
        """, [site.Value.PhotoBase]);

    /// <summary>GET {lotId}: chat_open(): whether the member can start one, the business, their open one.</summary>
    internal static Task<IResult> ForLot(long lotId, HttpContext ctx, Db db, IOptions<SiteOptions> site) => Run(ctx, db, $"""
        select (o || case when jsonb_typeof(o->'store') = 'object' then jsonb_build_object('store', (o->'store')
                       || jsonb_build_object('logo_url', {StoreEndpoints.Picture("o->'store'->>'logo_path'")})) else jsonb_build_object() end
                  || case when jsonb_typeof(o->'chat') = 'object' then jsonb_build_object('chat', {Decorated("(o->'chat')")}) else jsonb_build_object() end)::text
        from chat_open($2::bigint) o
        """, [site.Value.PhotoBase, lotId]);

    /// <summary>POST { lotId, body }: chat_start().</summary>
    internal static async Task<IResult> Start(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        var b = await Body.ReadAsync(ctx);
        if (Js.Id(b.Number("lotId")) is not { } lot || lot <= 0) return Members.Fail(Chat.Said("whichListing"));
        return await Run(ctx, db, One("chat_start($2::bigint, $3::text)"), [site.Value.PhotoBase, lot, Text(b.Text("body"))]);
    }

    /// <summary>GET {id}?after=: chat_read().</summary>
    internal static Task<IResult> Read(long id, HttpContext ctx, Db db, IOptions<SiteOptions> site) =>
        Run(ctx, db, One("chat_read($2::bigint, $3::bigint)"), [site.Value.PhotoBase, id, After(ctx)]);

    /// <summary>POST {id} { op, … }: writing in it, ending it, the buyer sharing their details, reporting it.</summary>
    internal static async Task<IResult> Act(long id, HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        var b = await Body.ReadAsync(ctx);
        var after = After(b);
        return b.Text("op") switch
        {
            "send" => await Run(ctx, db, One("chat_send($2::bigint, $3::text, $4::bigint)"), [site.Value.PhotoBase, id, Text(b.Text("body")), after]),
            "close" => await Run(ctx, db, One("chat_close($2::bigint, $3::bigint)"), [site.Value.PhotoBase, id, after]),
            "share" => await Run(ctx, db, One("chat_share($2::bigint, $3::bigint)"), [site.Value.PhotoBase, id, after]),
            "report" => await Run(ctx, db, One("chat_report($2::bigint, $3::text, $4::text, $5::bigint)"),
                [site.Value.PhotoBase, id, b.Text("reason") is { Length: <= 20 } r ? r : "", Text(b.Text("note")), after]),
            _ => Members.Fail(Chat.Said("which")),
        };
    }

    /// <summary>GET ?show=: dealer_chats().</summary>
    internal static Task<IResult> Team(HttpContext ctx, Db db)
    {
        var show = ctx.Request.Query["show"].FirstOrDefault() is { Length: > 0 and <= 20 } s ? s : null;
        return Run(ctx, db, "select dealer_chats($1::text)::text", [show]);
    }

    /// <summary>POST { op: "here", available } or { op: "block", id, block, why }.</summary>
    internal static async Task<IResult> TeamAct(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        var b = await Body.ReadAsync(ctx);
        switch (b.Text("op"))
        {
            case "here":
                return await Run(ctx, db, "select dealer_chat_here($1::boolean)::text", [b.Truthy("available")]);
            case "block":
                if (Js.Id(b.Number("id")) is not { } chat || chat <= 0) return Members.Fail(Chat.Said("which"));
                return await Run(ctx, db, One("dealer_chat_block($2::bigint, $3::boolean, $4::text)"),
                    [site.Value.PhotoBase, chat, b.Truthy("block"), b.Text("why") is { } why ? Text(why) : null]);
            default:
                return Members.Fail(Chat.Said("which"));
        }
    }

    /// <summary>GET: dealer_chat_settings().</summary>
    internal static Task<IResult> Settings(HttpContext ctx, Db db) => Run(ctx, db, "select dealer_chat_settings()::text", []);

    /// <summary>POST { on, greeting }: dealer_chat_save(), on as it was sent (a yes or no, or the database says so).</summary>
    internal static async Task<IResult> SaveSettings(HttpContext ctx, Db db)
    {
        var b = await Body.ReadAsync(ctx);
        var p = new JsonObject { ["on"] = b["on"]?.DeepClone(), ["greeting"] = b.Text("greeting") is { } g ? Text(g) : null };
        return await Run(ctx, db, "select dealer_chat_save($1::jsonb)::text", [Db.Json(p.ToJsonString())]);
    }
}
