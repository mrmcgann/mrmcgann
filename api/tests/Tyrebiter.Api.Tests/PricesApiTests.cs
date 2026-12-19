using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Prices (migration 74, the money engine's catalogue): every price for staff, a change checked first and planned with
/// the Terms' notice (a rise emailed to every member), cancelled, written into the settings on its day by the clock,
/// and a price changed any other way found and put back.
/// </summary>
[Collection("api")]
public sealed class PricesApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email)> MemberAsync(string who, bool admin = false)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Pia', last_name = 'Price', mobile = $2, mobile_verified = true, role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0473{Interlocked.Increment(ref mobiles) + 900000:D6}", admin);
        return (id, email);
    }

    private static HttpClient Client(WebApplicationFactory<Program> host, Guid user, string email = "member@example.com")
    {
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: "aal2"));
        return c;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Act(HttpClient c, string action, object body)
    {
        var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, await Json(r));
    }

    private static async Task<(HttpStatusCode, string?)> ErrorOf(HttpClient c, string action, object body)
    {
        var (status, answer) = await Act(c, action, body);
        return (status, (string?)answer["error"]);
    }

    private static string Words(string code) => ErrorWords.Friendly(code).Text;

    private async Task<string?> HighlightAsync(HttpClient c) =>
        (await Json(await c.GetAsync(new Uri("/api/app/config", UriKind.Relative))))["prices"]?["extras"]?["highlight"]?.ToJsonString();

    [Fact]
    public async Task PricesArePlannedWithTheirNoticeAndWrittenOnTheirDay()
    {
        var (admin, _) = await MemberAsync("prices.admin", admin: true);
        var (member, email) = await MemberAsync("prices.member");
        using var staff = Client(api, admin);
        using var mine = Client(api, member, email);
        var today = DateOnly.ParseExact((await Row("select (now() at time zone 'Australia/Brisbane')::date::text"))!, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        string Day(int n) => today.AddDays(n).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        async Task<string> Said(int n) => (await Row($"select to_char('{Day(n)}'::date, 'FMDay FMDD FMMonth YYYY')"))!;
        try
        {
            // the catalogue, for staff only: every price, since when, and the earliest a rise can start
            Assert.Equal(HttpStatusCode.Forbidden, (await mine.GetAsync(new Uri("/api/admin/prices", UriKind.Relative))).StatusCode);
            var page = await Json(await staff.GetAsync(new Uri("/api/admin/prices", UriKind.Relative)));
            var products = page["products"]!.AsArray();
            Assert.Equal(32, products.Count);
            var highlight = products.First((p) => (string?)p!["code"] == "extra.highlight")!;
            Assert.Equal(("Highlight", "$9", "2026-01-01", Day(15), true), ((string?)highlight["name"], (string?)highlight["words"], (string?)highlight["since"], (string?)highlight["earliest"], (bool)highlight["plannable"]!));
            var members = long.Parse((await Row("select count(*) from catalogue_members()"))!, CultureInfo.InvariantCulture);
            Assert.Equal(members, (long)page["members"]!);

            // a rise checked first: exactly what every member will be told, and nothing done
            var (status, body) = await Act(staff, "price-plan", new { product = "extra.highlight", band = (int?)null, amount = "12", starts = Day(15), why = "Highlights cost more to show", dry = true });
            Assert.Equal(HttpStatusCode.OK, status);
            var dry = body["plan"]!;
            Assert.Equal((true, true, members, Day(15)), ((bool)dry["dry"]!, (bool)dry["rise"]!, (long)dry["members"]!, (string?)dry["earliest"]));
            Assert.Equal($"From {await Said(15)}, a Highlight costs $12, up from $9. Anything you've already paid for stays as it is. If you don't accept the change, you can close your account before then.",
                (string?)dry["body"]);
            Assert.Equal("0", await Row("select count(*) from catalogue_prices where planned_by = $1", admin));

            // too soon for a rise, and each refusal in its words
            Assert.Equal((HttpStatusCode.BadRequest, $"Members are told at least 14 days before a price rises, so the earliest this can start is {await Said(15)}."),
                await ErrorOf(staff, "price-plan", new { product = "extra.highlight", amount = 12, starts = Day(14), why = "Highlights cost more to show" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_band")), await ErrorOf(staff, "price-plan", new { product = "auction.basic", amount = 25, starts = Day(20), why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_band")), await ErrorOf(staff, "price-plan", new { product = "auction.basic", band = 7, amount = 25, starts = Day(20), why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_store")), await ErrorOf(staff, "price-plan", new { product = "store.month", amount = 80, starts = Day(40), why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_product")), await ErrorOf(staff, "price-plan", new { product = "", amount = 80, starts = Day(40), why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_value")), await ErrorOf(staff, "price-plan", new { product = "topup.fee", amount = 2, starts = Day(20), why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_value")), await ErrorOf(staff, "price-plan", new { product = "extra.highlight", amount = "", starts = Day(20), why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_date")), await ErrorOf(staff, "price-plan", new { product = "extra.highlight", amount = 12, starts = "next month", why = "Costs" }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_why")), await ErrorOf(staff, "price-plan", new { product = "extra.highlight", amount = 12, starts = Day(20) }));
            Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "price-plan", new { product = "extra.highlight", amount = 12, starts = Day(20), why = "Costs" })).Status);

            // planned: every member emailed now, and the admin log says which price
            (status, body) = await Act(staff, "price-plan", new { product = "extra.highlight", amount = 12, starts = Day(15), why = "Highlights cost more to show" });
            Assert.Equal(HttpStatusCode.OK, status);
            var rise = body["plan"]!;
            var id = (long)rise["id"]!;
            Assert.Equal((true, members, "$12"), ((bool)rise["rise"]!, (long)rise["told"]!, (string?)rise["price"]));
            Assert.Equal($"Our fees are changing on {await Row($"select to_char('{Day(15)}'::date, 'FMDD FMMonth YYYY')")}|email|account",
                await Row("select concat_ws('|', title, channel, kind) from outbox where user_id = $1 and dedupe_key like 'price:%'", member));
            Assert.Equal("price-plan|product:extra.highlight|ok", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_planned")), await ErrorOf(staff, "price-plan", new { product = "extra.highlight", amount = 13, starts = Day(30), why = "Costs" }));
            page = await Json(await staff.GetAsync(new Uri("/api/admin/prices", UriKind.Relative)));
            Assert.Equal((id, "$12", members), ((long)page["planned"]![0]!["id"]!, (string?)page["planned"]![0]!["words"], (long)page["planned"]![0]!["told"]!));

            // cancelled: the members told hear it won't go ahead
            (status, body) = await Act(staff, "price-cancel", new { id });
            Assert.Equal((HttpStatusCode.OK, members), (status, (long)body["cancelled"]!["told"]!));
            Assert.Equal($"We told you that from {await Said(15)}, a Highlight would cost $12. That change won't go ahead: it stays $9.",
                await Row("select body from outbox where user_id = $1 and dedupe_key like 'price-cancel:%'", member));
            Assert.Equal($"price-cancel|id:{id}|ok", await Row("select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 order by id desc limit 1", admin));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_started")), await ErrorOf(staff, "price-cancel", new { id }));
            Assert.Equal((HttpStatusCode.BadRequest, Words("price_started")), await ErrorOf(staff, "price-cancel", new { id = "x" }));

            // a cut from tomorrow: nobody emailed; on its day the clock writes it where the marketplace reads it
            (status, body) = await Act(staff, "price-plan", new { product = "extra.highlight", amount = 8, starts = Day(1), why = "Highlights for less" });
            Assert.Equal((HttpStatusCode.OK, false, 0L), (status, (bool)body["plan"]!["rise"]!, (long)body["plan"]!["told"]!));
            Assert.Equal("9", await HighlightAsync(mine));
            await api.Database.RunAsync("update catalogue_prices set starts_on = $1 where id = $2", today, (long)body["plan"]!["id"]!);
            await api.Database.RunAsync("update settings set value = value - 'prices' where key = 'jobs'");
            var at = DateTimeOffset.UtcNow;
            if (TimeZoneInfo.ConvertTime(at, TimeZoneInfo.FindSystemTimeZoneById("Australia/Brisbane")).TimeOfDay < TimeSpan.FromMinutes(2)) at = at.AddMinutes(2);
            var clock = api.Services.GetRequiredService<Clock>();
            Assert.Equal("1", (await clock.ProcessAsync(at))["prices"]?.ToJsonString());
            Assert.False((await clock.ProcessAsync(at.AddMinutes(1))).ContainsKey("prices"));
            Assert.Equal(("8", "8"), (await Row("select value->'extras'->>'highlight' from settings where key = 'selling'"), await HighlightAsync(mine)));
            Assert.Equal("8", await Row("select listing_price('{\"package\": \"basic\", \"extras\": [\"highlight\"]}'::jsonb, 0) - listing_price('{\"package\": \"basic\"}'::jsonb, 0)"));

            // a price changed any other way is found (Site health shows it), and staff put the catalogue's back
            await api.Database.RunAsync("update settings set value = jsonb_set(value, '{extras,highlight}', '15') where key = 'selling'");
            (status, body) = await Act(staff, "prices-check", new { });
            Assert.Equal((HttpStatusCode.OK, 1L, "Highlight", "$15", "$8"), (status, (long)body["check"]!["wrong"]!, (string?)body["check"]!["products"]![0]!["name"],
                (string?)body["check"]!["products"]![0]!["settings"], (string?)body["check"]!["products"]![0]!["catalogue"]));
            Assert.Equal(HttpStatusCode.Forbidden, (await Act(mine, "prices-restore", new { })).Status);
            (status, body) = await Act(staff, "prices-restore", new { });
            Assert.Equal((HttpStatusCode.OK, 1L, 0L), (status, (long)body["check"]!["restored"]!, (long)body["check"]!["wrong"]!));
            Assert.Equal("8", await HighlightAsync(mine));
            page = await Json(await staff.GetAsync(new Uri("/api/admin/prices", UriKind.Relative)));
            Assert.Equal((0L, 2, "$8"), ((long)page["check"]!["value"]!["wrong"]!, page["changed"]!.AsArray().Count,
                (string?)page["products"]!.AsArray().First((p) => (string?)p!["code"] == "extra.highlight")!["words"]));
        }
        finally
        {
            // back to the launch price, and nobody else's test sees this one's emails
            await api.Database.RunAsync("delete from catalogue_prices where planned_by = $1", admin);
            await api.Database.RunAsync("update settings set value = jsonb_set(value, '{extras,highlight}', '9') where key = 'selling'");
            await api.Database.RunAsync("delete from outbox where dedupe_key like 'price:%' or dedupe_key like 'price-cancel:%'");
            await api.Database.RunAsync("delete from health_marks where key = 'catalogue'");
            api.Services.GetRequiredService<Settings>().Forget("selling");
        }
    }
}
