using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Shipping estimates and Book a courier (migration 162; register section 116), as the member and never cached. Prices cost us nothing to
/// ask for, so they're only limited; a booking is paid for first, through <see cref="ServiceEndpoints"/> (<c>{ kind: "courier", booking }</c>).
/// <c>POST /api/couriers/estimate { from: { suburb, state, postcode }, parcel }</c>: what a courier costs to each state, and the ways to put it on
/// a listing or a shipping template (<c>choices</c>: estimateChoices()).
/// <c>GET /api/couriers/form?invoice=</c>: what the booking form starts with, for a sale (its seller sending it, or its buyer having it
/// picked up) or for anything else.
/// <c>POST /api/couriers/prices { invoice, from, to, parcel }</c>: each courier's price between two places, to choose from for an hour.
/// <c>GET /api/couriers</c> and <c>/api/couriers/{id}</c>: what they've booked, and one of them (or one that's coming to them);
/// <c>GET /api/couriers/{id}/label</c>: its label, a PDF; <c>POST /api/couriers/{id} { op: "cancel" }</c> until the courier has it, or
/// <c>{ op: "help", reason, note }</c> (COURIER_HELP) for our team to ask the courier about.
/// </summary>
public static class CourierEndpoints
{
    public static void MapCourierEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/couriers", List).RequireRateLimiting("member");
        app.MapGet("/api/couriers/form", Form).RequireRateLimiting("member");
        app.MapPost("/api/couriers/estimate", Estimate).RequireRateLimiting("member");
        app.MapPost("/api/couriers/prices", Prices).RequireRateLimiting("member");
        app.MapGet("/api/couriers/{id:long}", One).RequireRateLimiting("member");
        app.MapGet("/api/couriers/{id:long}/label", Label).RequireRateLimiting("member");
        app.MapPost("/api/couriers/{id:long}", Change).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Couriers");

    private static IResult Refused(HttpContext ctx, PostgresException e)
    {
        var words = Members.Friendly(e, Log(ctx));
        return Members.Fail(words, words.StartsWith("We couldn't find", StringComparison.Ordinal) ? 404 : e.MessageText.Contains("not_authenticated", StringComparison.Ordinal) ? 403 : 400);
    }

    /// <summary>The courier company didn't answer: said so, and Site health hears about it.</summary>
    private static IResult Silent(HttpContext ctx, Exception e, string where)
    {
        Log(ctx).LogWarning(e, "Couriers: no answer for {Where}", where);
        ErrorReports.Later(new ErrorReport("server", "Couriers", $"The courier company didn't answer for {where}: {AskWords.CutText(e.Message, 200)}", null, "/api/couriers"));
        return Members.Fail(CourierWords.Said("failed"), 503);
    }

    private static bool NoAnswer(Exception e, HttpContext ctx) => !ctx.RequestAborted.IsCancellationRequested && e is HttpRequestException or TimeoutException or OperationCanceledException or System.Text.Json.JsonException;

    /// <summary>What's kept off the courier company: so many for a member in an hour and a day, and for everyone in a day.</summary>
    private static async Task<IResult?> LimitedAsync(Limits limits, Guid user, string what, int hour)
    {
        var l = CourierWords.Limits;
        if (!await limits.AllowAsync($"courier-{what}:{user}", hour, 3600)) return Members.Fail(CourierWords.Said("hour"), 429);
        if (!await limits.AllowAsync($"courier-day:{user}", l.QuotesDay, 86400)) return Members.Fail(CourierWords.Said("day"), 429);
        return await limits.AllowAsync("courier-site", l.SiteDay, 86400, costs: true) ? null : Members.Fail(CourierWords.Said("busy"), 503);
    }

    internal static async Task<IResult> List(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json(await db.ScalarAsync(who, "select jsonb_build_object('on', courier_state()->'on', 'couriers', my_couriers())::text", null, ctx.RequestAborted) ?? "{}");
    }

    internal static async Task<IResult> Form(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var asked = ctx.Request.Query["invoice"].ToString();
        if (asked.Length > 0 && !Guid.TryParse(asked, out _)) return Members.Fail(CourierWords.Said("notFound"), 404);
        try
        {
            return Edge.Json(await db.ScalarAsync(who, "select (jsonb_build_object('on', courier_state()->'on') || courier_form($1::uuid))::text", [asked.Length > 0 ? asked : null], ctx.RequestAborted) ?? "{}");
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }

    internal static async Task<IResult> Estimate(HttpContext ctx, Db db, Limits limits, CourierDesk desk)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            // the place and the parcel, checked in the database's words before anyone's asked
            var checkedFirst = JsonNode.Parse(await db.ScalarAsync(who, "select case when (courier_state()->>'on')::boolean then jsonb_build_object('from', courier_place($1::jsonb, 'from'), 'parcel', parcel_clean($2::jsonb)) end::text",
                [Db.Json((b.Object("from") ?? []).ToJsonString()), Db.Json(b["parcel"]?.ToJsonString() ?? "null")], ctx.RequestAborted) ?? "null") as JsonObject;
            if (checkedFirst is null) return Members.Fail(CourierWords.Said("off"), 409);
            if (await LimitedAsync(limits, who.UserId!.Value, "estimate", CourierWords.Limits.EstimatesHour) is { } wait) return wait;
            var from = checkedFirst["from"]!.AsObject();
            var parcel = checkedFirst["parcel"]!.AsObject();
            var estimate = await desk.EstimateAsync(from, parcel, ctx.RequestAborted);
            var states = estimate["states"] as JsonArray ?? [];
            return Edge.Json(new JsonObject { ["ok"] = true, ["from"] = from.DeepClone(), ["parcel"] = parcel.DeepClone(), ["states"] = states.DeepClone(), ["choices"] = CourierWords.Choices(states) }.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
        catch (Exception e) when (NoAnswer(e, ctx))
        {
            return Silent(ctx, e, "an estimate");
        }
    }

    internal static async Task<IResult> Prices(HttpContext ctx, Db db, Limits limits, CourierDesk desk)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            var asked = new JsonObject { ["invoice"] = b.Text("invoice"), ["from"] = b.Object("from")?.DeepClone(), ["to"] = b.Object("to")?.DeepClone(), ["parcel"] = b["parcel"]?.DeepClone() };
            var ask = JsonNode.Parse(await db.ScalarAsync(who, "select courier_ask($1::jsonb)::text", [Db.Json(asked.ToJsonString())], ctx.RequestAborted) ?? "null")!.AsObject();
            if (await LimitedAsync(limits, who.UserId!.Value, "prices", CourierWords.Limits.QuotesHour) is { } wait) return wait;
            var options = await desk.PricesAsync(ask, ctx.RequestAborted);
            if (options.Count == 0) return Members.Fail(CourierWords.Said("none"), 422);
            var quote = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select courier_quote_put($1, $2::jsonb, $3::jsonb)::text", [who.UserId!.Value, Db.Json(ask.ToJsonString()), Db.Json(options.ToJsonString())], ctx.RequestAborted) ?? "null")!.AsObject();
            quote["options"] = new JsonArray([.. (quote["options"] as JsonArray ?? []).OfType<JsonObject>().Select((o) => (JsonNode)CourierWords.Option(o))]);
            return Edge.Json(quote.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
        catch (Exception e) when (NoAnswer(e, ctx))
        {
            return Silent(ctx, e, "a price");
        }
    }

    internal static async Task<IResult> One(HttpContext ctx, long id, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return await db.ScalarAsync(who, "select my_courier($1)::text", [id], ctx.RequestAborted) is { Length: > 0 } json ? Edge.Json(json) : Members.Fail(CourierWords.Said("notFound"), 404);
    }

    internal static async Task<IResult> Label(HttpContext ctx, long id, Db db, CourierDesk desk)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (await db.ScalarAsync(who, "select courier_label($1)", [id], ctx.RequestAborted) is not { Length: > 0 } reference) return Members.Fail(CourierWords.Said("labelNone"), 404);
        try
        {
            return await desk.LabelAsync(reference, ctx.RequestAborted) is { } pdf ? Results.File(pdf, "application/pdf", $"Courier-label-CB-{id:00000}.pdf") : Members.Fail(CourierWords.Said("labelWait"), 409);
        }
        catch (Exception e) when (NoAnswer(e, ctx))
        {
            return Silent(ctx, e, "a label");
        }
    }

    internal static async Task<IResult> Change(HttpContext ctx, long id, Db db, Limits limits, CourierDesk desk, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"courier-change:{who.UserId}", 40, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        try
        {
            string? json;
            switch (b.Text("op"))
            {
                case "cancel":
                    json = await db.ScalarAsync(who, "select courier_cancel($1)::text", [id]);
                    // asked of the courier company while they wait, when it's booked already: then it says where that got to
                    if (JsonNode.Parse(json ?? "null") is JsonObject one && Js.Truthy(one["cancelling"]))
                    {
                        await desk.WaitAsync(id, CancellationToken.None);
                        json = await db.ScalarAsync(who, "select my_courier($1)::text", [id]);
                    }
                    break;
                case "help":
                    json = await db.ScalarAsync(who, "select courier_help($1, $2, $3)::text", [id, b.Text("reason"), b.Text("note")]);
                    break;
                default:
                    return Members.Fail("Unknown request.");
            }
            outbox.Kick(ctx);
            return Edge.Json(json ?? "{}");
        }
        catch (PostgresException e)
        {
            return Refused(ctx, e);
        }
    }
}
