using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Autobiller, the reference site's way (migration 133; register section 81): what a member owes in Tyrebiter fees charged to a saved
/// card of theirs each Thursday, with an email the day before; turned on, changed and turned off on the website (the reference site's
/// "Autobiller Preferences"), and shown on the balance everywhere (my_balance()'s autobiller).
///  - GET /api/autobiller: my_autobiller() (on or off, its card, the week's charge, why it last went off, the cards to
///    choose, the charges so far, the terms' version) and whether it can be turned on here now (ready).
///  - POST /api/autobiller { op }: "on" { card, agree: true, version } (one of their saved cards, the terms they agreed to:
///    on at once, { ok, autobiller }, or the bank's own page first, { redirect }, back to /account/autobiller with Stripe's
///    setup_intent; it changes the card too, while it's on); "checked" { setupIntent } (back from the bank's page: on, once,
///    as Stripe's message also does it); "off".
/// </summary>
public static class AutobillerEndpoints
{
    public static void MapAutobillerEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/autobiller", Get);
        app.MapPost("/api/autobiller", Post).RequireRateLimiting("member");
    }

    internal static async Task<IResult> Get(HttpContext ctx, Autobiller autobiller)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        try
        {
            return Edge.Json((await autobiller.PageAsync(who, ctx.RequestAborted)).ToJsonString());
        }
        catch (PostgresException)
        {
            return Members.Fail("We couldn't load Autobiller. Try again.");
        }
    }

    internal static async Task<IResult> Post(HttpContext ctx, Db db, Limits limits, Autobiller autobiller, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var user = who.UserId!.Value;
        if (!await limits.AllowAsync($"autobiller:{user}", 20, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        var log = ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Autobiller");
        try
        {
            switch (b.TextOrEmpty("op"))
            {
                case "on":
                {
                    if (!(b["agree"] is JsonValue a && a.GetValueKind() == JsonValueKind.True)) return Members.Fail(AutobillerWords.Said("agree"));
                    if (Js.Id(b.Number("card")) is not { } card) return Members.Fail(SavedCards.Said("notFound"), 404);
                    var (doc, redirect, error, status) = await autobiller.TurnOnAsync(who, card, b.TextOrEmpty("version"));
                    outbox.Kick(ctx);
                    if (redirect is not null) return Results.Json(new { redirect });
                    if (doc is null) return Members.Fail(error ?? AutobillerWords.Said("notStarted"), status);
                    return Edge.Json(new JsonObject { ["ok"] = true, ["autobiller"] = await autobiller.PageAsync(who, ctx.RequestAborted) }.ToJsonString());
                }
                case "checked":
                {
                    var (doc, error) = await autobiller.CheckedAsync(user, b.TextOrEmpty("setupIntent"));
                    outbox.Kick(ctx);
                    if (doc is null) return Members.Fail(error ?? AutobillerWords.Said("notChecked"));
                    return Edge.Json(new JsonObject { ["ok"] = true, ["autobiller"] = await autobiller.PageAsync(who, ctx.RequestAborted) }.ToJsonString());
                }
                case "off":
                    await db.ScalarAsync(who, "select autobiller_off()::text");
                    outbox.Kick(ctx);
                    return Edge.Json(new JsonObject { ["ok"] = true, ["autobiller"] = await autobiller.PageAsync(who, ctx.RequestAborted) }.ToJsonString());
                default:
                    return Members.Fail("Unknown request.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, log));
        }
    }
}
