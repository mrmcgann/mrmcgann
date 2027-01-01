using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A member's enquiry to a partner (/api/leads).</summary>
[Collection("api")]
public sealed class LeadsApiTests(ApiFactory api)
{
    private static int mobiles;

    private static string Letters(string start) => start + string.Concat(Guid.NewGuid().ToString("N").Take(9).Select((c) => (char)('a' + Convert.ToInt32(c.ToString(), 16))));

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<(Guid Id, string Email, string Mobile)> MemberAsync(bool verified = true, string? postcode = "4000")
    {
        var id = Guid.NewGuid();
        var email = $"{Letters("asker")}@example.com";
        var mobile = $"0477{Interlocked.Increment(ref mobiles) + 300000:D6}";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Sal', last_name = 'Seller', email = upper($2), mobile = $3, mobile_verified = $4, postcode = $5 where id = $1
            """, id, email, mobile, verified, postcode);
        return (id, email, mobile);
    }

    private async Task<(string Id, string Name)> PartnerAsync(string kind, bool leads = true, string? leadEmail = null, string? licence = null, string? note = null)
    {
        var slug = Letters($"{kind}-");
        var id = (await api.Database.RunAsync("""
            insert into partners (kind, slug, name, active, accepts_leads, licence, commission_note, referral_url) values ($1, $2, $3, true, $4, $5, $6, 'https://partner.example/')
            returning id::text
            """, kind, slug, $"Partner {slug}", leads, licence, note))!.ToString()!;
        if (leadEmail is not null) await api.Database.RunAsync("insert into partner_private (partner_id, lead_email) values ($1::uuid, $2)", id, leadEmail);
        api.Services.GetRequiredService<Partners>().Forget();
        return (id, $"Partner {slug}");
    }

    private async Task<long> LotAsync(string title, int? odometer = null) => (long)(await api.Database.RunAsync("""
        insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, ends_at, method, odometer)
        values (nextval('lot_number_seq'), 'cancelled', $1, 'cars', 'car', 'Toyota', 'Hilux', 'QLD', 'Toowoomba', '4350', 500, now() + interval '7 days', 'auction', $2)
        returning id
        """, title, odometer))!;

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<(HttpStatusCode Status, JsonObject Body)> Ask(HttpClient client, object body)
    {
        using var res = await client.PostAsJsonAsync(new Uri("/api/leads", UriKind.Relative), body);
        return (res.StatusCode, await Json(res));
    }

    [Fact]
    public async Task EnquiriesCarryTheMembersOwnDetailsAndTheConsentTheyGave()
    {
        var anon = api.CreateClient();
        Assert.Equal("Log in first.", (string?)(await Ask(anon, new { kind = "lunch" })).Body["error"]);
        var signedOut = await Ask(anon, new { kind = "finance", consent = true });
        Assert.Equal((HttpStatusCode.Unauthorized, "Log in first."), (signedOut.Status, (string?)signedOut.Body["error"]));

        var unverified = await MemberAsync(verified: false);
        Assert.Equal("Choose what you'd like help with.", (string?)(await Ask(api.MemberClient(unverified.Id, unverified.Email), new { kind = "lunch" })).Body["error"]);
        Assert.Equal("Tick the box so we can pass your details on.", (string?)(await Ask(api.MemberClient(unverified.Id, unverified.Email), new { kind = "finance", consent = "true" })).Body["error"]);
        var notYet = await Ask(api.MemberClient(unverified.Id, unverified.Email), new { kind = "finance", consent = true });
        Assert.Equal((HttpStatusCode.Forbidden, "Verify your mobile first, so the partner can reach you."), (notYet.Status, (string?)notYet.Body["error"]));

        var lender = await PartnerAsync("finance", leadEmail: "leads@lender.example", licence: "ACL 123456", note: "We may receive a referral fee of $150  ");
        var closed = await PartnerAsync("finance", leads: false);
        var member = await MemberAsync();
        var client = api.MemberClient(member.Id, member.Email);
        Assert.Equal("Enter a 4-digit postcode.", (string?)(await Ask(client, new { kind = "finance", consent = true, partnerId = lender.Id, postcode = "12a4" })).Body["error"]);
        Assert.Equal("That partner isn't taking enquiries right now.", (string?)(await Ask(client, new { kind = "finance", consent = true, partnerId = closed.Id })).Body["error"]);
        Assert.Equal("That partner isn't taking enquiries right now.", (string?)(await Ask(client, new { kind = "insurance", consent = true, partnerId = lender.Id, postcode = "4000" })).Body["error"]);
        Assert.Equal("Finish setting up your account (your mobile and ID) before ordering an inspection.",
            (string?)(await Ask(client, new { kind = "inspection", consent = true, partnerId = lender.Id })).Body["error"]);

        // only the fields finance carries, in order; numbers stay numbers, the rest is trimmed text; then the listing
        var lot = await LotAsync("2019 Toyota Hilux SR5");
        var sent = await Ask(client, new
        {
            kind = "finance", consent = true, partnerId = lender.Id, lotId = lot.ToString(System.Globalization.CultureInfo.InvariantCulture),
            details = new { extra = "never sent", frequency = "  monthly  ", balloon = 0, term_months = 60, deposit = "5,000", amount = 25000.5 },
        });
        Assert.Equal(HttpStatusCode.OK, sent.Status);
        var leadRef = (string)sent.Body["ref"]!;
        Assert.StartsWith("LD-", leadRef, StringComparison.Ordinal);
        var consent = PartnerWords.ConsentText(new JsonObject { ["name"] = lender.Name, ["licence"] = "ACL 123456", ["commission_note"] = "We may receive a referral fee of $150  ", ["kind"] = "finance" }, true);
        Assert.Contains($"with {lender.Name} (ACL 123456) so they can contact me by phone, SMS and email about finance. We may receive a referral fee of $150. {lender.Name}'s privacy",
            consent, StringComparison.Ordinal);
        Assert.Equal($"finance|{lot}|Sal Seller|{member.Email}|{member.Mobile}|4000|sent|{consent}", await Row("""
            select concat_ws('|', kind, lot_id, name, email, phone, postcode, status, consent_text) from partner_leads where ref = $1
            """, leadRef));
        Assert.Equal("""{"amount": 25000.5, "balloon": 0, "deposit": "5,000", "vehicle": "2019 Toyota Hilux SR5 (lot """ + lot + """)", "frequency": "monthly", "term_months": 60}""",
            await Row("select details::text from partner_leads where ref = $1", leadRef));

        var body = string.Join("\n",
            $"Reference: {leadRef}", "Name: Sal Seller", $"Mobile: {member.Mobile}", $"Email: {member.Email}", "Postcode: 4000",
            "amount: $25,001", "deposit: $NaN", "term months: 60", "balloon: $0", "frequency: monthly", $"vehicle: 2019 Toyota Hilux SR5 (lot {lot})",
            $"They agreed to: \"{consent}\"", $"Please contact them within 10 business days and quote {leadRef}.");
        Assert.Equal($"leads@lender.example|lead|New Tyrebiter enquiry {leadRef}: finance|-|2|{body}", await Row("""
            select concat_ws('|', to_addr, kind, title, coalesce(link, '-'), priority, body) from outbox where dedupe_key = (select 'lead:' || id || ':partner' from partner_leads where ref = $1)
            """, leadRef));
        Assert.Equal($"{member.Id}|{member.Email}|account|We've passed your details to {lender.Name}|/lot/{lot}|3|" +
            $"Thanks Sal. {lender.Name} will contact you about finance (2019 Toyota Hilux SR5). Your reference is {leadRef}. If you change your mind, reply to this email and we'll let them know.",
            await Row("""
                select concat_ws('|', user_id, to_addr, kind, title, link, priority, body) from outbox where dedupe_key = (select 'lead:' || id || ':person' from partner_leads where ref = $1)
                """, leadRef));

        // the same ask again today: the same enquiry, not another
        var again = await Ask(client, new { kind = "finance", consent = true, partnerId = lender.Id, lotId = lot, details = new { amount = 1 } });
        Assert.Equal($"True|{leadRef}|True", $"{again.Body["ok"]}|{again.Body["ref"]}|{again.Body["repeat"]}".Replace("true", "True", StringComparison.Ordinal));
    }

    [Fact]
    public async Task WarrantyAndTransportUseTheListingsOwnFacts()
    {
        var member = await MemberAsync(postcode: null);
        var client = api.MemberClient(member.Id, member.Email);
        var warranty = await PartnerAsync("warranty");
        var mover = await PartnerAsync("transport");
        var insurer = await PartnerAsync("insurance");
        var lot = await LotAsync("2018 Isuzu D-Max", odometer: 123456);

        Assert.Equal("Enter your postcode. Insurers need it to quote.", (string?)(await Ask(client, new { kind = "insurance", consent = true, partnerId = insurer.Id })).Body["error"]);
        Assert.Equal("Enter the postcode you want it delivered to.", (string?)(await Ask(client, new { kind = "transport", consent = true, partnerId = mover.Id })).Body["error"]);
        Assert.Equal("Choose the vehicle to move.", (string?)(await Ask(client, new { kind = "transport", consent = true, partnerId = mover.Id, postcode = " 2000 " })).Body["error"]);

        // the listing's odometer and title replace what was typed, where it was typed; the support inbox without a lead email
        var sent = await Ask(client, new { kind = "warranty", consent = true, partnerId = warranty.Id, lotId = lot, details = new { notes = "  Roadside too  ", odometer = "999", vehicle = "Mine" } });
        var leadRef = (string)sent.Body["ref"]!;
        Assert.Equal("""{"notes": "Roadside too", "vehicle": "2018 Isuzu D-Max (lot """ + lot + """)", "odometer": "123,456 km"}""",
            await Row("select details::text from partner_leads where ref = $1", leadRef));
        var body = await Row("""
            select to_addr || '|' || body from outbox where dedupe_key = (select 'lead:' || id || ':partner' from partner_leads where ref = $1)
            """, leadRef);
        Assert.StartsWith("help@tyrebiter.com.au|", body, StringComparison.Ordinal);
        Assert.Contains($"\nvehicle: 2018 Isuzu D-Max (lot {lot})\nodometer: 123,456 km\nnotes: Roadside too\n", body, StringComparison.Ordinal);
        Assert.DoesNotContain("Postcode", body, StringComparison.Ordinal);

        var moved = await Ask(client, new { kind = "transport", consent = true, partnerId = mover.Id, postcode = "2000", lotId = lot, details = new { notes = "Ramp needed" } });
        Assert.Equal("""{"notes": "Ramp needed", "vehicle": "2018 Isuzu D-Max (lot """ + lot + """)", "collect_from": "Tyrebiter depot, Toowoomba, QLD"}""",
            await Row("select details::text from partner_leads where ref = $1", (string)moved.Body["ref"]!));
        Assert.Contains("\nDeliver to postcode: 2000\n", await Row("""
            select body from outbox where dedupe_key = (select 'lead:' || id || ':partner' from partner_leads where ref = $1)
            """, (string)moved.Body["ref"]!), StringComparison.Ordinal);

        // ten a day for one member (the vehicle they didn't choose counted: it was asked after the partner was found)
        for (var i = 0; i < 7; i++) Assert.Equal(HttpStatusCode.OK, (await Ask(client, new { kind = "warranty", consent = true, partnerId = warranty.Id, lotId = lot })).Status);
        var limited = await Ask(client, new { kind = "warranty", consent = true, partnerId = warranty.Id, lotId = lot });
        Assert.Equal((HttpStatusCode.TooManyRequests, "Too many requests today. Please call us."), (limited.Status, (string?)limited.Body["error"]));
    }
}
