using System.Text.Json.Nodes;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Monthly invoicing, the business's side (migration 82; <see cref="Invoicing"/>):
///  - GET /api/account/invoicing: its page (my_invoicing(): whether it's a business, its account and where it stands, this
///    month's charges so far, its invoices and payments, its store's), with our bank account for paying by transfer.
///  - POST /api/account/invoicing { op }: "method" { pay: "direct_debit" | "card" } (Stripe's page to save a way to pay:
///    { url }); "method-done" { session } (back from it); "ask" { agree: true, version } (billing_ask()); "close"
///    (billing_close()); "pay" (Pay now by card: { url }); "paid" { session } (back from paying). Each answers with the
///    page as it is now, or the refusal in words.
/// The invoice's PDF is <see cref="PaperEndpoints"/>'s.
/// </summary>
public static class BillingEndpoints
{
    public static void MapBillingEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/account/invoicing", Page).RequireRateLimiting("member");
        app.MapPost("/api/account/invoicing", Act).RequireRateLimiting("member");
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Invoicing");

    private const string SignIn = "Log in to see your monthly invoicing.";

    /// <summary>GET: the business's page.</summary>
    internal static async Task<IResult> Page(HttpContext ctx, Db db, Invoicing invoicing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        return Edge.Json((await invoicing.PageAsync(who, ctx.RequestAborted)).ToJsonString());
    }

    private static async Task<IResult> WithPage(Invoicing invoicing, Caller who, JsonObject answer)
    {
        answer["page"] = await invoicing.PageAsync(who);
        return Edge.Json(answer.ToJsonString());
    }

    /// <summary>POST { op }: the business's buttons.</summary>
    internal static async Task<IResult> Act(HttpContext ctx, Db db, Invoicing invoicing, Limits limits, Outbox outbox)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst(SignIn);
        var user = who.UserId!.Value;
        if (!await limits.AllowAsync($"billing:{user}", 40, 3600)) return Members.Fail("Too many attempts. Try again in a while.", 429);
        try
        {
            switch (b.Text("op"))
            {
                case "method":
                {
                    var name = await db.ScalarAsync(Caller.Service, "select coalesce(nullif(btrim(company_name), ''), btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) from profiles where id = $1", [user]);
                    var (url, saved, error) = await invoicing.MethodStartAsync(who, b.Text("pay") ?? "", await who.EmailAsync(db), name);
                    if (error is not null) return Members.Fail(error);
                    outbox.Kick(ctx);
                    return saved ? await WithPage(invoicing, who, new JsonObject { ["saved"] = true, ["said"] = Billing.Page("methodSaved") }) : Edge.Json(new JsonObject { ["url"] = url }.ToJsonString());
                }
                case "method-done":
                {
                    var ok = await invoicing.MethodDoneAsync(who, b.Text("session") ?? "");
                    if (ok) outbox.Kick(ctx);
                    return await WithPage(invoicing, who, new JsonObject { ["saved"] = ok, ["said"] = ok ? Billing.Page("methodSaved") : Billing.Page("stripeFailed") });
                }
                case "ask":
                {
                    if (!b.Truthy("agree")) return Members.Fail(Billing.Said("agree"));
                    await db.ScalarAsync(who, "select billing_ask($1)::text", [b.Text("version") ?? ""]);
                    outbox.Kick(ctx);
                    return await WithPage(invoicing, who, new JsonObject { ["said"] = Billing.Said("asked") });
                }
                case "close":
                {
                    await db.ScalarAsync(who, "select billing_close()::text", []);
                    outbox.Kick(ctx);
                    return await WithPage(invoicing, who, new JsonObject { ["said"] = Billing.Said("closed") });
                }
                case "pay":
                {
                    var (url, paid, error) = await invoicing.PayNowAsync(who, await who.EmailAsync(db));
                    if (error is not null) return Members.Fail(error);
                    if (paid) outbox.Kick(ctx);
                    return paid ? await WithPage(invoicing, who, new JsonObject { ["paid"] = true, ["said"] = Billing.Page("paid") }) : Edge.Json(new JsonObject { ["url"] = url }.ToJsonString());
                }
                case "paid":
                {
                    var ok = await invoicing.PaidAsync(who, b.Text("session") ?? "");
                    if (ok) outbox.Kick(ctx);
                    return await WithPage(invoicing, who, new JsonObject { ["paid"] = ok, ["said"] = ok ? Billing.Page("paid") : Billing.Page("stripeFailed") });
                }
                default:
                    return Members.Fail("Unknown action.");
            }
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }
}
