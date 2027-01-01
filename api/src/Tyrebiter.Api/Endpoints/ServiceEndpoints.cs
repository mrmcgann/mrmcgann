using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Before you buy, and another background check (migrations 159 and 160; register sections 113 and 114). Never cached, and as the
/// member, but for the workshops near a place, which anyone can look up:
/// <c>GET /api/services</c>: what they can pay with (their balance, a business's account, their saved cards).
/// <c>POST /api/services</c>: buy one: <c>{ kind: "check", lotId }</c> for one of their own listings, <c>{ kind: "report" }</c> with
/// a <c>lotId</c>, or a <c>plate</c> and <c>state</c>, or a <c>vin</c>, or <c>{ kind: "courier", booking }</c> (courier_start(): a price they were
/// just given by <see cref="CourierEndpoints"/>, the day, both ends and what's in it), or <c>{ kind: "boost", listings }</c> for a dealer's 7-day boost
/// (migration 165: the owner's, at the price for as many listings as the page said it lifts); and <c>method</c> "balance", "account" or "card" (a new card on
/// Stripe's page, or <c>card</c>, one of their saved ones; <c>app: true</c> for an app's card sheet). Paid: <c>{ paid, sale, background
/// | report | courier | boosts }</c>; else where to pay (<c>url</c>, or <c>clientSecret</c>), then <c>POST /api/services/confirm { sessionId | intentId }</c>.
/// <c>GET /api/reports</c> and <c>/api/reports/{id}</c>: the history reports they've bought, and one in words (reportSections()).
/// <c>GET /api/mechanics?near=&amp;within=</c>: businesses on Tyrebiter that say they do servicing, nearest first (workshops_near()).
/// Their tax invoices, a report's PDF and its PPSR certificate are <see cref="PaperEndpoints"/>'.
/// </summary>
public static class ServiceEndpoints
{
    public static void MapServiceEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/services", Ways).RequireRateLimiting("member");
        app.MapPost("/api/services", Buy).RequireRateLimiting("member");
        app.MapPost("/api/services/confirm", Confirm).RequireRateLimiting("member");
        app.MapGet("/api/reports", Reports).RequireRateLimiting("member");
        app.MapGet("/api/reports/{id:guid}", Report).RequireRateLimiting("member");
        app.MapGet("/api/mechanics", Mechanics);
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Services");

    internal static async Task<IResult> Ways(HttpContext ctx, Db db, ServiceSales sales)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json((await WaysAsync(db, who, sales)).ToJsonString());
    }

    /// <summary>What a member can pay with, as the pay box and the plan picker read it (ServiceWays).</summary>
    private static async Task<JsonObject> WaysAsync(Db db, Caller who, ServiceSales sales)
    {
        var ways = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object('balance', balance_of($1),
              'autopay', case when autopay_room($1) > 0 then jsonb_build_object('on', true, 'room', autopay_room($1)) end,
              'account', (select jsonb_build_object('hold', a.hold is not null, 'room', billing_numbers(a.id)->'room') from billing_accounts a where a.user_id = $1 and a.status = 'open'))::text
            """, [who.UserId!.Value]) ?? "{}")!.AsObject();
        ways["cards"] = JsonNode.Parse(await db.ScalarAsync(who, "select (my_saved_cards()->'cards')::text") ?? "[]");
        ways["ready"] = sales.CardsReady;
        return ways;
    }

    internal static async Task<IResult> Buy(HttpContext ctx, Db db, Limits limits, ServiceSales sales, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var me = who.UserId!.Value;
        if (!await limits.AllowAsync($"service:{me}", 30, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        var kind = b.Text("kind");
        var lot = Js.Id(b.Number("lotId")) is > 0 and var l ? l : (long?)null;
        var booking = kind == "courier" ? b.Object("booking") : null;
        int? listings = kind == "boost" && b.Number("listings") is var n && n is > 0 and < 100_000 && double.IsInteger(n) ? (int)n : null;
        if (kind is not ("check" or "report" or "courier" or "boost") || (kind == "check" && lot is null) || (kind == "boost" && listings is null)) return Members.Fail(ServiceWords.Said("which"));
        if (kind == "courier" && booking is null) return Members.Fail(CourierWords.Said("which"));
        var method = b.Text("method");
        if (method is not ("balance" or "account" or "card")) return Members.Fail(ServiceWords.Said("how"));
        long? card = method == "card" && b.Truthy("card") ? Js.Id(b.Number("card")) ?? 0 : null;
        if (card == 0) return Members.Fail(SavedCards.Said("notFound"), 404);
        try
        {
            var sale = await sales.AskAsync(who, kind, lot, b.Text("plate"), b.Text("state"), b.Text("vin"), booking, listings);
            var id = (long)Js.Number(sale["id"]);
            if (method != "card") await sales.PayAsync(who, id, method == "account");
            else
            {
                var r = await sales.CardAsync(sale, me, await who.EmailAsync(db), card, b.Truthy("app"));
                if (r.Down) return Members.CardsDown();
                if (r.Error is not null) return Members.Fail(r.Error);
                // the bank's taking its time: Stripe tells us once it's through, and it's done then
                if (r.Processing) return Results.Json(new { processing = true, said = r.Said ?? SavedCards.Said("processing") });
                // in an app: its card sheet or its Stripe SDK takes it from here, then { intentId } to be confirmed
                if (r.Secret is not null) return r.Authenticate ? Results.Json(new { clientSecret = r.Secret, intentId = r.Intent, authenticate = true }) : Results.Json(new { clientSecret = r.Secret, intentId = r.Intent });
                if (!r.Paid) return Results.Json(new { url = r.Url });
            }
            outbox.Kick(ctx);
            return Edge.Json((await sales.AnswerAsync(who, id, ctx.RequestAborted)).ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>Back from Stripe's page, the bank's check on a saved card, or an app's card sheet.</summary>
    internal static async Task<IResult> Confirm(HttpContext ctx, ServiceSales sales, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var (id, error) = await sales.ConfirmAsync(b.Text("sessionId"), b.Text("intentId"), who.UserId!.Value);
        // given straight back, which is final; or not in yet (an app asks again for a moment: Stripe's only just taken it)
        if (id is not { } paid)
            return ServiceSales.GaveBack(error) ? Results.Json(new { error = ServiceWords.Said("gaveBack"), code = "given_back" }, statusCode: 409)
                : Members.Fail(error is null ? ServiceWords.Said("notPaid") : ErrorWords.Friendly(error).Text, 409);
        outbox.Kick(ctx);
        return Edge.Json((await sales.AnswerAsync(who, paid, ctx.RequestAborted)).ToJsonString());
    }

    internal static async Task<IResult> Reports(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json($"{{\"reports\":{await db.ScalarAsync(who, "select my_reports()::text", [], ctx.RequestAborted) ?? "[]"}}}");
    }

    /// <summary>One in words: the same sections as its PDF, so the website and both apps never read what the records said for themselves.</summary>
    internal static async Task<IResult> Report(HttpContext ctx, Guid id, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (JsonNode.Parse(await db.ScalarAsync(who, "select my_report($1)::text", [id], ctx.RequestAborted) ?? "null") is not JsonObject r) return Members.Fail(VehicleReport.Said("notFound"), 404);
        var at = (string?)r["at"];
        r["sections"] = VehicleReport.Json(VehicleReport.Sections(r["content"] as JsonObject, at, r["said"] as JsonObject));
        r["foot"] = r["content"] is JsonObject ? VehicleReport.Foot(at) : "";
        r.Remove("content");
        r.Remove("said");
        return Edge.Json(r.ToJsonString());
    }

    internal static async Task<IResult> Mechanics(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        var near = ctx.Request.Query["near"].ToString();
        if (near.Length > 80) near = near[..80];
        var json = near.Length == 0 ? null : await db.ScalarAsync(Caller.Service, $"""
            select (w.found || jsonb_build_object('workshops', coalesce((select jsonb_agg((x.e - 'logo_path') || jsonb_build_object('logo_url', {StoreEndpoints.Picture("x.e->>'logo_path'")}) order by x.n)
                from jsonb_array_elements(w.found->'workshops') with ordinality x(e, n)), '[]'::jsonb)))::text
              from (select workshops_near($2, $3) as found) w where w.found is not null
            """, [site.Value.PhotoBase, near, ctx.Request.Query["within"].ToString()], ctx.RequestAborted);
        Edge.Public(ctx, 60, 300);
        // a place there isn't: the page asks for a suburb or postcode again
        return Edge.Json(json ?? """{"within":null,"workshops":null}""");
    }
}
