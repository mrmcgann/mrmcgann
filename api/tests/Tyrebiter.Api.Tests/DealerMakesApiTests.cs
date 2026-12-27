using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Dealers by make (migration 111), the reference site's "Dealers by Make": a business asks us to show a make it's an
/// authorised dealer for, written as our makes list has it; nothing shows until our team has checked the maker's own dealer
/// list; then its store page says so, and the directory lists it among that make's dealers (a make nobody shows isn't a
/// page). Its sales people can't; our team approves, declines, checks again or takes one off, saying why.
/// </summary>
[Collection("api")]
public sealed class DealerMakesApiTests(ApiFactory api)
{
    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private static async Task<string?> Error(HttpResponseMessage res) => (string?)(await Json(res))["error"];

    private static Uri At(string path) => new(path, UriKind.Relative);

    private static HttpClient Signed(HttpClient client, Guid user, string email, string aal = "aal1")
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(user, email, aal: aal));
        return client;
    }

    private async Task<Guid> MemberAsync(string email, string first)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $2, last_name = 'Makes', company_name = $2 || ' Motors Pty Ltd', abn = '51824753556',
              id_status = 'verified', authenticated_at = now()
            where id = $1
            """, id, first);
        return id;
    }

    private static Task<HttpResponseMessage> Post(HttpClient client, object body) => client.PostAsJsonAsync(At("/api/dealer/makes"), body);

    [Fact]
    public async Task ABusinessShowsTheMakesItsAnAuthorisedDealerForOnceWeveCheckedThem()
    {
        var anon = api.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At("/api/dealer/makes"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(anon, new { op = "ask" })).StatusCode);

        // a business's store on show, in a state of its own here, so this test's makes are the only ones there
        var tag = Guid.NewGuid().ToString("N")[..8];
        var slug = $"makes-{tag}";
        var ownerId = await MemberAsync($"makes-{tag}@example.com", "Mia");
        var owner = Signed(api.CreateClient(), ownerId, $"makes-{tag}@example.com");
        var store = (long)(await api.Database.RunAsync("""
            insert into stores (owner_id, slug, name, suburb, state, approval, status, paid_until)
            values ($1, $2, 'Mia Motors', 'Alice Springs', 'NT', 'approved', 'active', now() + interval '30 days') returning id
            """, ownerId, slug))!;
        var res = await owner.GetAsync(At("/api/dealer/makes"));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(res.Headers.CacheControl!.NoStore && res.Headers.CacheControl.Private);
        var s = await Json(res);
        Assert.Equal((30, 0, true, "NT"), ((int)s["max"]!, s["makes"]!.AsArray().Count, (bool)s["store"]!["live"]!, (string?)s["store"]!["state"]));

        // refused before it's sent (what it's for, then a make our list has for it) in the database's own words, then by it
        foreach (var (body, words) in new (object Body, string Words)[]
        {
            (new { op = "ask", category = "planes", make = "Toyota" }, DealerMakes.Word("category")),
            (new { op = "ask", make = "Toyota" }, DealerMakes.Word("category")),
            (new { op = "ask", category = "cars", make = "Lamborghini" }, DealerMakes.Word("make")),
            (new { op = "ask", category = "trucks", make = "Toyota" }, DealerMakes.Word("make")),
            (new { op = "ask", category = "cars", make = "Toyota", link = "http://www.toyota.example/dealers" }, DealerMakes.Word("link")),
            (new { op = "cancel" }, "Choose the make."),
            (new { op = "remove", id = 1.5 }, "Choose the make."),
            (new { op = "other" }, "Unknown request."),
        })
        {
            res = await Post(owner, body);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(words, await Error(res));
        }

        // asked as typed, kept as our list writes it; nothing shows until it's checked
        res = await Post(owner, new { op = "ask", category = "cars", make = "  toyota ", link = "https://www.toyota.example/dealers/alice-springs" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var asked = (await Json(res))["makes"]!.AsArray().Single()!;
        Assert.Equal(("Toyota", "cars", "toyota", "asked"), ((string?)asked["make"], (string?)asked["category"], (string?)asked["slug"], (string?)asked["status"]));
        var toyota = (long)asked["id"]!;
        Assert.Equal("You've already asked us to check Toyota (cars).", await Error(await Post(owner, new { op = "ask", category = "cars", make = "TOYOTA" })));
        // a make no store on show is checked for isn't a page (this one's kept a minute here: the page below asks another state)
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At("/api/dealers?make=toyota&state=SA"))).StatusCode);
        Assert.Empty((await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["makes"]!.AsArray());

        // its sales people can't; staff check it (an admin past two-step sign-in, taken off the team again at the end)
        var salesId = await MemberAsync($"makes-sal-{tag}@example.com", "Sal");
        var sales = Signed(api.CreateClient(), salesId, $"makes-sal-{tag}@example.com");
        await api.Database.RunAsync("insert into store_team (store_id, email, user_id, role, status, joined_at) values ($1, $2, $3, 'sales', 'active', now())",
            store, $"makes-sal-{tag}@example.com", salesId);
        res = await sales.GetAsync(At("/api/dealer/makes"));
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal(ErrorWords.Friendly("dealer_right:only the business's owner or a manager can change its settings").Text, await Error(res));
        var staffId = await MemberAsync($"makes-staff-{tag}@example.com", "Sam");
        await api.Database.RunAsync("update profiles set role = 'admin' where id = $1", staffId);
        using var staff = Signed(api.CreateClient(), staffId, $"makes-staff-{tag}@example.com", "aal2");
        try
        {
            var row = (await Json(await staff.GetAsync(At("/api/admin/stores"))))["rows"]!.AsArray().Single((x) => (long)x!["id"]! == store)!;
            var waiting = row["makes"]!.AsArray().Single()!;
            Assert.Equal(("Toyota", "asked", "https://www.toyota.example/dealers/alice-springs"), ((string?)waiting["make"], (string?)waiting["status"], (string?)waiting["link"]));
            Assert.Equal(HttpStatusCode.Forbidden, (await owner.PostAsJsonAsync(At("/api/admin/store-make"), new { id = toyota, @do = "approve", note = "Checked it myself" })).StatusCode);
            res = await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = toyota, @do = "approve", note = "no" });
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.Equal(ErrorWords.Friendly("reason_needed").Text, await Error(res));
            res = await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = toyota, @do = "approve", note = "On Toyota's dealer locator: Alice Springs" });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(AdminActions.Word("makeApproved"), (string?)(await Json(res))["note"]);
            Assert.Equal($"store-make|id:{toyota}|ok", (string?)await api.Database.RunAsync(
                "select concat_ws('|', action, target, outcome) from admin_audit where actor = $1 and outcome = 'ok' order by id desc limit 1", staffId));
            Assert.Equal("seller|/dealer/makes", (string?)await api.Database.RunAsync(
                "select kind || '|' || link from notifications where user_id = $1 and title = 'Toyota is on your store'", ownerId));

            // shown at once: on its store page (this server's copy forgets it), and the make's directory pages
            var page = await Json(await anon.GetAsync(At($"/api/stores/{slug}")));
            var shown = page["makes"]!.AsArray().Single()!;
            Assert.Equal(("Toyota", "toyota", "cars"), ((string?)shown["make"], (string?)shown["slug"], (string?)shown["categories"]![0]));
            res = await anon.GetAsync(At("/api/dealers?make=toyota&state=NT"));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var d = await Json(res);
            var dealer = d["dealers"]!.AsArray().Single((x) => (string?)x!["slug"] == slug)!;
            Assert.Equal("Toyota", (string?)dealer["makes"]![0]!["make"]);
            Assert.Equal(("toyota", "Toyota"), ((string?)d["make"]!["slug"], (string?)d["make"]!["name"]));
            Assert.Contains(d["states"]!.AsArray(), (x) => (string?)x!["state"] == "NT");
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At($"/api/dealers?make=no-such-make-{tag}"))).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync(At("/api/dealers?make=toyota&type=cars"))).StatusCode);
            var index = await Json(await anon.GetAsync(At("/api/dealers/index")));
            Assert.Contains(index["make_states"]!.AsArray(), (x) => (string?)x!["slug"] == "toyota" && (string?)x["state"] == "NT");

            Assert.Equal("Toyota (cars) is on your store already.", await Error(await Post(owner, new { op = "ask", category = "cars", make = "toyota" })));

            // a year on, checked again; a decline and taking one off say why, and its owner is told
            res = await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = toyota, @do = "confirm", note = "Still on the dealer locator" });
            Assert.Equal(AdminActions.Word("makeConfirmed"), (string?)(await Json(res))["note"]);
            res = await Post(owner, new { op = "ask", category = "cars", make = "Lexus" });
            var lexus = (long)(await Json(res))["makes"]!.AsArray().Single((x) => (string?)x!["make"] == "Lexus")!["id"]!;
            res = await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = lexus, @do = "decline", note = "Lexus's dealer list doesn't have Mia Motors" });
            Assert.Equal(AdminActions.Word("makeDeclined"), (string?)(await Json(res))["note"]);
            var declined = (await Json(await owner.GetAsync(At("/api/dealer/makes"))))["makes"]!.AsArray().Single((x) => (long)x!["id"]! == lexus)!;
            Assert.Equal(("declined", "Lexus's dealer list doesn't have Mia Motors", true), ((string?)declined["status"], (string?)declined["why"], (bool)declined["ours"]!));
            res = await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = lexus, @do = "remove", note = "Not a Lexus dealer at all" });
            Assert.Equal("That make isn't on the store.", await Error(res));

            // its buses too, then the business takes them off itself: off its page straight away
            res = await Post(owner, new { op = "ask", category = "buses", make = "Toyota" });
            var buses = (long)(await Json(res))["makes"]!.AsArray().Single((x) => (string?)x!["status"] == "asked")!["id"]!;
            await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = buses, @do = "approve", note = "Coaster dealer on the list too" });
            Assert.Equal("cars,buses", string.Join(",", (await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["makes"]![0]!["categories"]!.AsArray().Select((x) => (string?)x)));
            res = await Post(owner, new { op = "remove", id = buses });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("cars", string.Join(",", (await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["makes"]![0]!["categories"]!.AsArray().Select((x) => (string?)x)));
            Assert.Equal("That make isn't on your store.", await Error(await Post(owner, new { op = "remove", id = buses })));

            // taken off by our team
            res = await staff.PostAsJsonAsync(At("/api/admin/store-make"), new { id = toyota, @do = "remove", note = "No longer on Toyota's dealer list" });
            Assert.Equal(AdminActions.Word("makeRemoved"), (string?)(await Json(res))["note"]);
            Assert.Empty((await Json(await anon.GetAsync(At($"/api/stores/{slug}"))))["makes"]!.AsArray());
        }
        finally
        {
            await api.Database.RunAsync("update profiles set role = 'buyer' where id = $1", staffId);
            await api.Database.RunAsync("""
                delete from outbox where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, $"makes-staff-{tag}@example.com", staffId.ToString());
            await api.Database.RunAsync("""
                delete from notifications where kind = 'health' and title in ('New admin: ' || $1, 'Admin removed: ' || $1, 'New admin: ' || $2, 'Admin removed: ' || $2)
                """, $"makes-staff-{tag}@example.com", staffId.ToString());
        }

        // an ask taken back while it's waiting
        res = await Post(owner, new { op = "ask", category = "cars", make = "Lexus" });
        var lexusAgain = (long)(await Json(res))["makes"]!.AsArray().Single((x) => (string?)x!["status"] == "asked")!["id"]!;
        res = await Post(owner, new { op = "cancel", id = lexusAgain });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.DoesNotContain((await Json(res))["makes"]!.AsArray(), (x) => (long)x!["id"]! == lexusAgain);
    }
}
