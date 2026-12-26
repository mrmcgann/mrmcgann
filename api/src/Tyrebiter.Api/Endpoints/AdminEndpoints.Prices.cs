using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Prices (migration 74, the money engine's catalogue): every price Tyrebiter charges, with the price in force and
/// since when, the changes planned and made, and the check that the settings hold them (GET /api/admin/prices:
/// catalogue_now()). A change is planned ('price-plan': admin_price_plan(), checked first with dry, which changes
/// nothing; a rise is emailed to every member then and can't start for 14 full days) or cancelled ('price-cancel':
/// admin_price_cancel(), which tells the members told of a rise). The settings are set back to the catalogue's prices
/// ('prices-restore': admin_prices_restore()) and the check run now ('prices-check': catalogue_apply() for today, as
/// the clock does just after midnight, as the server after the staff door). The settings' caches are forgotten when a
/// price may have changed. Price tests (migration 145): a listing's package or promotion at another price for some
/// members chosen at random ('price-test-plan' { test, dry }: admin_price_test_plan(), a higher price emailed to its test
/// group now; 'price-test-stop' { id, why }: admin_price_test_stop(), the members told hear), and one test with what came
/// of it (GET /api/admin/prices/tests/{id}).
/// </summary>
public static partial class AdminEndpoints
{
    private static readonly TimeZoneInfo PricesZone = TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane");

    private static void MapPrices(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/admin/prices", PricesPage);
        app.MapGet("/api/admin/prices/tests/{id:long}", PriceTestPage);
    }

    /// <summary>
    /// GET /api/admin/prices: catalogue_now(), as the admin, with the price tests (migration 145: admin_price_tests(),
    /// newest first) and the categories the marketplace sells, for a test's.
    /// </summary>
    internal static Task<IResult> PricesPage(HttpContext ctx, Db db) => AsAdminAsync(ctx, db, "prices",
        "select (catalogue_now() || jsonb_build_object('tests', admin_price_tests(), 'categories', to_jsonb(selling_categories())))::text", []);

    /// <summary>GET /api/admin/prices/tests/{id}: one price test with what came of it (admin_price_test()), or 404 in its words.</summary>
    internal static async Task<IResult> PriceTestPage(long id, HttpContext ctx, Db db)
    {
        var (who, refused) = await GateAsync(ctx, db, "prices");
        if (refused is not null) return refused;
        try
        {
            return Edge.Json(await db.ScalarAsync(who!.Value, "select admin_price_test($1::bigint)::text", [id], ctx.RequestAborted) ?? "null");
        }
        catch (Npgsql.PostgresException e) when (e.MessageText.StartsWith("price_test:", StringComparison.Ordinal))
        {
            return Results.Json(new JsonObject { ["error"] = ErrorWords.Friendly(e.MessageText).Text }, statusCode: 404);
        }
    }

    /// <summary>The settings the catalogue writes, forgotten here so the API reads the new prices straight away.</summary>
    internal static void ForgetPrices(Settings settings)
    {
        settings.Forget("selling");
        settings.Forget("balance");
    }

    /// <summary>A number from the body for a price (dollars or a share), or null when there isn't a usable one.</summary>
    private static decimal? PriceNumber(Body b, string key)
    {
        if (!b.Has(key) || b[key] is null || (b[key] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String && Js.Trim(v.GetValue<string>()).Length == 0)) return null;
        var n = b.Number(key);
        return double.IsFinite(n) && Math.Abs(n) < 1e9 ? (decimal)n : null;
    }

    /// <summary>Prices' actions: plan a change (or check one first), cancel one, put the catalogue's prices back, check now.</summary>
    private static async Task<(int Status, JsonObject Answer)> PricesActionAsync(HttpContext ctx, Db db, Caller who, string action, Body b)
    {
        var cancel = ctx.RequestAborted;
        var settings = ctx.RequestServices.GetRequiredService<Settings>();
        switch (action)
        {
            case "price-plan":
            {
                int? band = !b.Has("band") || b["band"] is null ? null : Js.Id(b.Number("band")) is { } n && n is >= 0 and <= 9 ? (int)n : 99;
                DateOnly? starts = DateOnly.TryParseExact(b.Text("starts") ?? "", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
                var r = await db.ScalarAsync(who, "select admin_price_plan($1::text, $2::int, $3::numeric, $4::numeric, $5::numeric, $6::date, $7::text, $8::boolean)::text",
                    [Js.String(b["product"]), band, PriceNumber(b, "amount"), PriceNumber(b, "rate"), PriceNumber(b, "lim"), starts,
                        b.Truthy("why") ? Js.String(b["why"]) : "", b.Truthy("dry")], cancel);
                return Done(new JsonObject { ["plan"] = JsonNode.Parse(r ?? "null") });
            }
            case "price-cancel":
            {
                if (Js.Id(Js.StringToNumber(Js.String(b["id"]))) is not { } id) return Refuse(ErrorWords.Friendly("price_started").Text);
                var r = await db.ScalarAsync(who, "select admin_price_cancel($1::bigint)::text", [id], cancel);
                return Done(new JsonObject { ["cancelled"] = JsonNode.Parse(r ?? "null") });
            }
            case "price-test-plan":
            {
                // price tests (migration 145): as staff planned it, checked first with dry (nothing done), then planned
                if (b["test"] is not JsonObject test) return Refuse(AdminActions.Word("priceTestWhat"));
                var r = await db.ScalarAsync(who, "select admin_price_test_plan($1::jsonb, $2::boolean)::text", [test.ToJsonString(), b.Truthy("dry")], cancel);
                if (!b.Truthy("dry")) ctx.RequestServices.GetRequiredService<Outbox>().Kick(ctx);
                return Done(new JsonObject { ["test"] = JsonNode.Parse(r ?? "null") });
            }
            case "price-test-stop":
            {
                if (Js.Id(Js.StringToNumber(Js.String(b["id"]))) is not { } id) return Refuse(AdminActions.Word("priceTestItem"), 404);
                var r = await db.ScalarAsync(who, "select admin_price_test_stop($1::bigint, $2::text)::text", [id, AskWords.CutText(Or(b, "why"), 300)], cancel);
                ctx.RequestServices.GetRequiredService<Outbox>().Kick(ctx);
                return Done(new JsonObject { ["test"] = JsonNode.Parse(r ?? "null") });
            }
            case "prices-restore":
            {
                var r = await db.ScalarAsync(who, "select admin_prices_restore()::text", [], cancel);
                ForgetPrices(settings);
                return Done(new JsonObject { ["check"] = JsonNode.Parse(r ?? "null") });
            }
        }
        // prices-check: what the clock does just after midnight, now
        var today = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, PricesZone).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var check = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select catalogue_apply($1::date)::text", [today], cancel) ?? "null");
        if (Js.Number(check?["applied"]) > 0) ForgetPrices(settings);
        return Done(new JsonObject { ["check"] = check });
    }
}
