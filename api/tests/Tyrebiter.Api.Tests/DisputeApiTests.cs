using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Problems with a trade (migration 96), through the API: the buyer cancels a sale that isn't sent a week after the
/// seller confirmed the payment, and the seller says they've refunded it; the buyer files a dispute report with
/// pictures, both see it and add to it, the pictures are only theirs (and our team's), and our team writes to one side
/// and closes it.
/// </summary>
[Collection("api")]
public sealed class DisputeApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, bool admin = false)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Robin', last_name = 'Trade', mobile = $2, mobile_verified = true,
              authenticated_at = now(), role = case when $3 then 'admin' else role end,
              terms_version = (select value->>'buyer_version' from settings where key = 'terms')
            where id = $1
            """, id, $"0478{Interlocked.Increment(ref mobiles) + 700000:D6}", admin);
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> ErrorOf(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, object body) => client.PostAsJsonAsync(At(path), body);

    private static async Task<JsonNode> Get(HttpClient client, string path) => JsonNode.Parse(await client.GetStringAsync(At(path)))!;

    private static readonly object Address = new { name = "Robin Trade", line1 = "12 Example St", line2 = "", suburb = "Paddington", state = "QLD", postcode = "4064" };

    /// <summary>A JPEG of a size (its markers and a little picture data: what the API reads), with the place it was taken.</summary>
    private static byte[] Jpeg(int width, int height)
    {
        var b = new List<byte> { 0xFF, 0xD8 };
        var exif = System.Text.Encoding.ASCII.GetBytes("Exif\0\0GPS -27.4698 153.0251");
        b.AddRange([0xFF, 0xE1, (byte)((exif.Length + 2) >> 8), (byte)((exif.Length + 2) & 0xFF)]);
        b.AddRange(exif);
        b.AddRange([0xFF, 0xC0, 0x00, 0x0B, 0x08, (byte)(height >> 8), (byte)(height & 0xFF), (byte)(width >> 8), (byte)(width & 0xFF), 0x01, 0x01, 0x11, 0x00]);
        b.AddRange([0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]);
        b.AddRange(Enumerable.Repeat((byte)0x12, 160));
        b.AddRange([0xFF, 0xD9]);
        return [.. b];
    }

    private static MultipartFormDataContent Form(Dictionary<string, string> fields, params byte[][] pictures)
    {
        var form = new MultipartFormDataContent();
        foreach (var (k, v) in fields) form.Add(new StringContent(v), k);
        var n = 0;
        foreach (var p in pictures)
        {
            var part = new ByteArrayContent(p);
            part.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(part, "picture", $"{n++}.jpg");
        }
        return form;
    }

    [Fact]
    public async Task ABuyerCancelsASaleThatIsntSentAndFilesADisputeReport()
    {
        var seller = await MemberAsync("pip.slow@example.com");
        var buyer = await MemberAsync("ana.waits@example.com");
        var other = await MemberAsync("ivy.nosy@example.com");
        var admin = await MemberAsync("desk.disputes@example.com", admin: true);
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, postcode, condition, method, buy_now_price, quantity, starts_at, ends_at, seller_id, run_days, end_hour,
              pickup, shipping)
            values ('live', 'Test tow hitch pin', 'car-parts', 'QLD', 'Eagle Farm', '4009', 'new', 'buynow', 40, 10, now() - interval '1 hour', now() + interval '7 days', $1, 7, 19,
              'allowed', '[{"label": "Courier Australia-wide", "cost": 12}]')
            returning id
            """, seller))!;
        var ana = api.MemberClient(buyer);
        var pip = api.MemberClient(seller);
        var ivy = api.MemberClient(other);
        async Task<string> BuyAsync()
        {
            var invoice = (string)(await Json(await Post(ana, "/api/buy-now", new { lotId = lot, quantity = 1, delivery = "ship:0", shipTo = Address })))["invoiceId"]!;
            await api.Database.RunAsync("update invoices set status = 'deposit_paid' where id = $1::uuid and status <> 'paid'", invoice);
            Assert.Equal(HttpStatusCode.OK, (await Post(pip, "/api/seller/sale", new { action = "confirm_paid", invoiceId = invoice })).StatusCode);
            return invoice;
        }
        var first = await BuyAsync();
        var second = await BuyAsync();

        // not before a week's up: the day it can be is said, and the purchase page knows it
        var early = await Post(ana, "/api/purchase", new { action = "cancel", invoiceId = first });
        Assert.Equal(HttpStatusCode.BadRequest, early.StatusCode);
        Assert.StartsWith("You can cancel it from ", await ErrorOf(early));
        var contacts = (await Get(ana, $"/api/purchases/{first}"))["contacts"]!;
        Assert.False((bool)contacts["can_cancel"]!);
        Assert.NotNull((string?)contacts["cancel_from"]);

        // a week on and not sent: the buyer cancels; the seller sees what they owe
        await api.Database.RunAsync("""
            update invoices set balance_paid_at = now() - interval '20 days', send_by = (now() at time zone 'Australia/Brisbane')::date - 13 where id = $1::uuid
            """, first);
        Assert.True((bool)(await Get(ana, $"/api/purchases/{first}"))["contacts"]!["can_cancel"]!);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(pip, "/api/purchase", new { action = "cancel", invoiceId = first })).StatusCode);
        var cancelled = await Json(await Post(ana, "/api/purchase", new { action = "cancel", invoiceId = first }));
        Assert.True((bool)cancelled["ok"]!, cancelled.ToJsonString());
        Assert.Equal("live", (string?)cancelled["cancelled"]!["listing"]);
        Assert.Equal("$52", (string?)cancelled["cancelled"]!["refund"]);
        contacts = (await Get(ana, $"/api/purchases/{first}"))["contacts"]!;
        Assert.Equal("cancelled", (string?)contacts["status"]);
        Assert.Equal("buyer", (string?)contacts["cancelled_by"]);
        Assert.Equal(52, (double)contacts["refund_due"]!);
        Assert.NotNull((string?)contacts["cancelled_day"]);
        JsonNode Sale(JsonNode listings, string invoice) =>
            listings["listings"]!.AsArray().Single((l) => (long)l!["id"]! == lot)!["sales"]!.AsArray().Single((s) => (string?)s!["invoice"] == invoice)!["sale"]!;
        var owed = Sale(await Get(pip, "/api/seller/listings"), first);
        Assert.Equal("cancelled", (string?)owed["status"]);
        Assert.Equal(52, (double)owed["refund_due"]!);
        Assert.Null(owed["ship_to"]);

        // the seller says they've refunded it
        Assert.Equal(HttpStatusCode.OK, (await Post(pip, "/api/seller/sale", new { action = "refunded", invoiceId = first })).StatusCode);
        Assert.NotNull((string?)(await Get(ana, $"/api/purchases/{first}"))["contacts"]!["refunded_day"]);
        var notCancelled = await Post(pip, "/api/seller/sale", new { action = "refunded", invoiceId = second });
        Assert.Equal("Only a sale that's been cancelled is refunded here.", await ErrorOf(notCancelled));

        // a dispute report about the other: the reasons it can be, then filed with a picture
        var reasons = await Get(ana, $"/api/purchases/{second}/dispute");
        Assert.Null(reasons["open"]);
        Assert.Contains(reasons["reasons"]!.AsArray(), (r) => (string?)r!["key"] == "faulty" && r["problem"] is null);
        Assert.Equal(HttpStatusCode.NotFound, (await pip.GetAsync(At($"/api/purchases/{second}/dispute"))).StatusCode);
        var shortWords = await ana.PostAsync(At("/api/disputes"), Form(new() { ["invoiceId"] = second, ["reason"] = "faulty", ["body"] = "Broken." }));
        Assert.Equal(HttpStatusCode.BadRequest, shortWords.StatusCode);
        Assert.StartsWith("Say what's happened and what you've done", await ErrorOf(shortWords));
        var notPicture = await ana.PostAsync(At("/api/disputes"), Form(new() { ["invoiceId"] = second, ["reason"] = "faulty", ["body"] = "The pin is bent and won't go through the hitch." },
            System.Text.Encoding.ASCII.GetBytes("<svg xmlns='http://www.w3.org/2000/svg'></svg>")));
        Assert.Equal(Disputes.Words("pictureType"), await ErrorOf(notPicture));
        var filed = await Json(await ana.PostAsync(At("/api/disputes"),
            Form(new() { ["invoiceId"] = second, ["reason"] = "faulty", ["body"] = "The pin is bent and won't go through the hitch. I emailed the seller twice." }, Jpeg(640, 480))));
        Assert.True((bool)filed["ok"]!, filed.ToJsonString());
        Assert.Null(filed["pictures"]);
        var id = (long)filed["id"]!;
        Assert.Equal(id, (long)(await Get(ana, $"/api/purchases/{second}"))["contacts"]!["dispute"]!["id"]!);

        // both of them see it, nobody else; the picture is kept without where it was taken, and only for them
        var view = await Get(pip, $"/api/disputes/{id}");
        Assert.Equal("seller", (string?)view["role"]);
        var picture = (long)view["messages"]![0]!["pictures"]![0]!["id"]!;
        Assert.Equal(HttpStatusCode.NotFound, (await ivy.GetAsync(At($"/api/disputes/{id}"))).StatusCode);
        var shown = await pip.GetAsync(At($"/api/disputes/{id}/pictures/{picture}"));
        Assert.Equal(HttpStatusCode.OK, shown.StatusCode);
        Assert.Equal("image/jpeg", shown.Content.Headers.ContentType?.MediaType);
        Assert.Contains("no-store", shown.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        var bytes = await shown.Content.ReadAsByteArrayAsync();
        Assert.DoesNotContain("GPS", System.Text.Encoding.ASCII.GetString(bytes), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await ivy.GetAsync(At($"/api/disputes/{id}/pictures/{picture}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await pip.GetAsync(At($"/api/disputes/{id + 1000}/pictures/{picture}"))).StatusCode);

        // the seller gives their side, with pictures of their own
        var answer = await Json(await pip.PostAsync(At($"/api/disputes/{id}"),
            Form(new() { ["op"] = "add", ["body"] = "Sorry, a bad batch. I'll send a new one today." }, Jpeg(800, 600), Jpeg(800, 600))));
        Assert.True((bool)answer["ok"]!, answer.ToJsonString());
        view = await Get(ana, $"/api/disputes/{id}");
        Assert.Equal(2, view["messages"]!.AsArray().Count);
        Assert.Equal(2, view["messages"]![1]!["pictures"]!.AsArray().Count);
        var tooMany = await pip.PostAsync(At($"/api/disputes/{id}"), Form(new() { ["op"] = "add", ["body"] = "And six more." },
            Jpeg(800, 600), Jpeg(800, 600), Jpeg(800, 600), Jpeg(800, 600), Jpeg(800, 600), Jpeg(800, 600)));
        Assert.Equal(Disputes.Words("pictureCount"), await ErrorOf(tooMany));

        // our team: the list, a message to the seller alone, then closed with how it ended
        var desk = api.MemberClient(admin, "desk.disputes@example.com");
        desk.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(admin, "desk.disputes@example.com", aal: "aal2"));
        Assert.Contains((await Get(desk, "/api/admin/disputes")).AsArray(), (d) => (long)d!["id"]! == id);
        // (who each of them is, so their details can be asked for; hidden until then; and that they were looked at is kept)
        var ours = await Get(desk, $"/api/admin/disputes/{id}");
        Assert.Equal(("staff", buyer.ToString(), seller.ToString()), ((string?)ours["role"], (string?)ours["buyer_id"], (string?)ours["seller_id"]));
        Assert.Contains("•", (string?)ours["buyer"]!["email"], StringComparison.Ordinal);
        Assert.Equal(2L, await api.Database.RunAsync("select count(distinct about) from staff_looks where page = $1 and about = any($2)", $"disputes/{id}", new[] { buyer, seller }));
        var told = await Json(await Post(desk, "/api/admin/dispute", new { disputeId = id, @do = "message", to = "seller", body = "Please add the new pin's tracking number." }));
        Assert.True(told["dispute"]?["message"] is not null, told.ToJsonString());
        Assert.Equal(2, (await Get(ana, $"/api/disputes/{id}"))["messages"]!.AsArray().Count);
        Assert.Equal(3, (await Get(pip, $"/api/disputes/{id}"))["messages"]!.AsArray().Count);
        var closed = await Json(await Post(desk, "/api/admin/dispute", new { disputeId = id, @do = "close", outcome = "sent", body = "A new pin was sent with tracking." }));
        Assert.True((bool)closed["dispute"]!["closed"]!, closed.ToJsonString());
        Assert.Equal("closed", (string?)(await Get(ana, $"/api/disputes/{id}"))["status"]);
        var after = await pip.PostAsync(At($"/api/disputes/{id}"), Form(new() { ["op"] = "add", ["body"] = "One more thing." }));
        Assert.Equal("This dispute report is closed.", await ErrorOf(after));
        Assert.NotNull((string?)await api.Database.RunAsync("select target from admin_audit where action = 'dispute' and target = $1 limit 1", $"disputeId:{id}"));
    }
}
