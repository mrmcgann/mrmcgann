using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Recently viewed (migration 122; register section 70), the way the reference site keeps them in its account pages: the listings a member
/// looked at while logged in, newest first, the same on the website and in both apps (kept as POST /api/lots/{id}/view
/// counts a look). As the member asking:
///  - GET /api/recently-viewed?open=1&amp;limit=4: the reference site's switch (<c>remember</c>), the limits (<c>max</c> listings,
///    for <c>days</c>) and what's kept as listings' cards, each with when they last looked (<c>viewed_at</c>); <c>open</c>
///    only those still for sale (the home page's Look again), <c>limit</c> at most that many.
///  - POST /api/recently-viewed { op: "clear" } or { op: "remember", on }: clear them all, or the switch (off forgets
///    them all at once); either answers as GET does.
///  - Both carry <c>suggest</c> (migration 134): the member's switch for Listings you might like, which they're made from,
///    changed by POST { op: "suggest", on } (off, none are worked out; nothing's kept for them either way), and
///    <c>suggest_email</c> (migration 135): whether they get them by email each week, changed by POST
///    { op: "suggest-email", on } (the 'suggestions' row of their alert settings, recorded as said here).
///  - And <c>ads</c> (migration 149): their switch "Show me ads based on what I look at" (profiles.ads_personal), changed
///    by POST { op: "ads", on }: off, no business's Deal Booster is shown to them for where they live or what they looked
///    at (GET /api/ads/mine answers none).
/// Never anyone else's, and never a listing of their own.
/// </summary>
public static class RecentEndpoints
{
    private const string SignIn = "Log in to see the listings you've looked at.";

    public static void MapRecentEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/recently-viewed", Mine).RequireRateLimiting("member");
        app.MapPost("/api/recently-viewed", Change).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Recent");

    /// <summary>What's kept, as cards in its order, with the switch and the limits.</summary>
    private static async Task<IResult> ReadAsync(HttpContext ctx, Db db, Caller who, string photoBase, bool open, int? limit)
    {
        var json = await db.ScalarAsync(who, $"""
            with m as (select my_recently_viewed($2::boolean, $3::int) m),
                 r as (select (t.x->>'lot')::bigint lot_id, (t.x->>'at')::timestamptz viewed_at, t.n from m, jsonb_array_elements(m.m->'items') with ordinality as t(x, n))
            select jsonb_build_object('remember', (select m->'remember' from m), 'max', (select m->'max' from m), 'days', (select m->'days' from m),
              'suggest', (select my_suggestions(0)->'on'),
              'suggest_email', coalesce((select (p.notify -> 'suggestions' ->> 'email') = 'true' from profiles p where p.id = auth.uid()), false),
              'ads', coalesce((select p.ads_personal from profiles p where p.id = auth.uid()), true),
              'items', coalesce((select jsonb_agg({PublicEndpoints.Card("l")} || jsonb_build_object('viewed_at', r.viewed_at) order by r.n)
                from r join lots l on l.id = r.lot_id), '[]'::jsonb))::text
            """, [photoBase, open, limit], ctx.RequestAborted);
        return Edge.Json(json ?? """{"remember":true,"suggest":true,"suggest_email":false,"ads":true,"items":[]}""");
    }

    /// <summary>GET: theirs; ?open=1 only those still for sale, ?limit= at most that many.</summary>
    internal static async Task<IResult> Mine(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var open = ctx.Request.Query["open"].FirstOrDefault() is "1" or "true";
        var limit = int.TryParse(ctx.Request.Query["limit"].FirstOrDefault(), out var n) && n > 0 ? Math.Min(n, 50) : (int?)null;
        try
        {
            return await ReadAsync(ctx, db, who, site.Value.PhotoBase, open, limit);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>POST: clear them all, or either switch; answers with what's kept now.</summary>
    internal static async Task<IResult> Change(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var b = await Body.ReadAsync(ctx);
        var op = b.Text("op");
        if (!b.Parsed || op is not ("clear" or "remember" or "suggest" or "suggest-email" or "ads") || (op is ("remember" or "suggest" or "suggest-email" or "ads") && !b.Has("on")))
            return Members.Fail("That didn't work. Try again.");
        try
        {
            if (op == "clear") await db.ScalarAsync(who, "select recently_viewed_clear()::text", [], ctx.RequestAborted);
            else if (op == "suggest") await db.ScalarAsync(who, "select suggestions_on($1::boolean)::text", [b.Truthy("on")], ctx.RequestAborted);
            else if (op == "suggest-email") await db.ScalarAsync(who, "select suggest_email_on($1::boolean, $2)::text", [b.Truthy("on"), Members.Via(ctx)], ctx.RequestAborted);
            else if (op == "ads") await db.ScalarAsync(who, "select ads_personal_set($1::boolean)::text", [b.Truthy("on")], ctx.RequestAborted);
            else await db.ScalarAsync(who, "select recently_viewed_remember($1::boolean)::text", [b.Truthy("on")], ctx.RequestAborted);
            return await ReadAsync(ctx, db, who, site.Value.PhotoBase, false, null);
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
