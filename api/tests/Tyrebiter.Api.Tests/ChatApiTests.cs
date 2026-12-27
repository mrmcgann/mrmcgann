using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Live chat (migration 137; register section 86), as the reference site's dealers offer it on their listings: a business
/// turns it on with a greeting; a buyer on its live listing starts a chat; the team (the owner, and anyone whose role has
/// the inbox) sees it waiting, says they're answering, and replies under their first name; the buyer reads only what's
/// new, shares their mobile and email once, and can report it; our team reads it only once it's reported, and can end
/// it. A message saying buyers have no rights is refused in words; a stock role can't see chats; someone else's chat is
/// not found; the business can stop a member chatting with it; the clock tells whoever's away.
/// </summary>
[Collection("api")]
public sealed class ChatApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<(Guid Id, string Email, HttpClient Client)> MemberAsync(string who)
    {
        var id = Guid.NewGuid();
        var email = $"{who}.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = $3, last_name = 'Chat', mobile = $2, mobile_verified = true, id_status = 'verified',
              authenticated_at = now(), company_name = $3 || ' Trading Pty Ltd', abn = '51824753556',
              terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id, $"0477{Interlocked.Increment(ref mobiles) + 500000:D6}", char.ToUpperInvariant(who[0]) + who[1..]);
        var c = api.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return (id, email, c);
    }

    private async Task<(Guid Id, string Email, HttpClient Client)> StaffAsync(string who, string role)
    {
        var (id, email, _) = await MemberAsync(who);
        await api.Database.RunAsync("update profiles set role = 'admin', mobile_verified = false where id = $1", id);
        await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, new[] { role });
        await api.Database.RunAsync("update outbox set status = 'skipped', last_error = 'test setup' where status = 'queued' and dedupe_key like $1", $"role:{id}:%");
        var c = api.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return (id, email, c);
    }

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync()) as JsonObject ?? [];

    private static Uri At(string path) => new(path, UriKind.Relative);

    /// <summary>A live asking-price listing of the seller's (put in as it is once live).</summary>
    private async Task<long> LiveAsync(Guid seller, string title)
    {
        var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
        await api.Database.RunAsync($$"""
            set session_replication_role = replica;
            insert into lots (id, status, title, category, kind, year, make, model, state, suburb, postcode, start_price, asking_price, method, seller_id, fees,
              published_at, starts_at, ends_at, show_phone, take, registration, collect_from, stock_ref)
            values ({{id}}, 'live', '{{title}}', 'cars', 'suv', 2019, 'Mazda', 'CX-5', 'QLD', 'Eagle Farm', '4009', 28990, 28990,
              'classified', '{{seller}}', '{"pay_mode": "direct"}'::jsonb, now() - interval '5 days', now() - interval '5 days', now() + interval '30 days', true,
              'One owner, full service history and new tyres.', 'unregistered', 'seller', 'C5');
            set session_replication_role = origin;
            """);
        return id;
    }

    private static Task<HttpResponseMessage> Say(HttpClient c, long chat, string body, long after = 0) =>
        c.PostAsJsonAsync(At($"/api/chats/{chat}"), new { op = "send", body, after });

    [Fact]
    public async Task ABusinessChatsWithABuyerOnItsListing()
    {
        // signed out, there's nothing to read or write
        var anon = api.CreateClient();
        foreach (var path in new[] { "/api/chats", "/api/chats/lot/1", "/api/chats/1", "/api/dealer/chats", "/api/dealer/chat-settings" })
            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(At(path))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync(At("/api/chats"), new { lotId = 1, body = "Hi" })).StatusCode);

        // a business with a store on show and a live listing; live chat starts off
        var owner = await MemberAsync("stella");
        var slug = "chat-" + Guid.NewGuid().ToString("N")[..10];
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync(At("/api/stores"), new { slug, name = "Stella Motors" })).StatusCode);
        await api.Database.RunAsync("update stores set approval = 'approved', status = 'active', paid_until = now() + interval '30 days' where owner_id = $1", owner.Id);
        var lot = await LiveAsync(owner.Id, "2019 Mazda CX-5 Maxx");

        var buyer = await MemberAsync("cal");
        var open = await Json(await buyer.Client.GetAsync(At($"/api/chats/lot/{lot}")));
        Assert.Equal((false, "off", "Stella Motors"), ((bool)open["can"]!, (string?)open["why"], (string?)open["store"]!["name"]));
        var res = await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { lotId = lot, body = "Is it still available?" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("This business isn't taking chats right now. You can email them from the listing.", (string?)(await Json(res))["error"]);
        Assert.Equal(HttpStatusCode.NotFound, (await buyer.Client.GetAsync(At("/api/chats/lot/999999999"))).StatusCode);

        // the owner turns it on, with a greeting: never contact details, never "no refunds", and on as a yes or no
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/chat-settings"), new { on = true, greeting = "Call 0412 345 678 for a chat" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Contains("leave phone numbers, emails and websites out of the greeting", (string?)(await Json(res))["error"], StringComparison.OrdinalIgnoreCase);
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/chat-settings"), new { on = true, greeting = "Ask us anything. Sold as is, no refunds." });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        res = await owner.Client.PostAsJsonAsync(At("/api/dealer/chat-settings"), new { on = "yes" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        var settings = await Json(await owner.Client.PostAsJsonAsync(At("/api/dealer/chat-settings"), new { on = true, greeting = "Hi! Ask us anything about our cars." }));
        Assert.Equal((true, "Hi! Ask us anything about our cars."), ((bool)settings["on"]!, (string?)settings["greeting"]));
        Assert.Equal(HttpStatusCode.NotFound, (await buyer.Client.GetAsync(At("/api/dealer/chat-settings"))).StatusCode);

        // the listing says it, and a buyer starts a chat: their words, the listing's cover, and the lead in the inbox
        var bundle = await Json(await anon.GetAsync(At($"/api/lots/{lot}")));
        Assert.Equal("Hi! Ask us anything about our cars.", (string?)bundle["seller"]!["store"]!["chat"]!["greeting"]);
        open = await Json(await buyer.Client.GetAsync(At($"/api/chats/lot/{lot}")));
        Assert.Equal((true, false), ((bool)open["can"]!, (bool)open["store"]!["online"]!));
        Assert.Equal(HttpStatusCode.BadRequest, (await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { lotId = lot, body = "   " })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { body = "Hi" })).StatusCode);
        var chat = await Json(await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { lotId = lot, body = "Is it still available?\r\n\r\n\r\nThanks" }));
        var id = (long)chat["id"]!;
        Assert.Equal(("buyer", "open", "Is it still available?\n\nThanks"), ((string?)chat["role"], (string?)chat["status"], (string?)chat["messages"]![0]!["body"]));
        Assert.Equal("2019 Mazda CX-5 Maxx", (string?)chat["listing"]!["title"]);
        Assert.True(chat["listing"]!.AsObject().ContainsKey("cover_url"));
        Assert.True(chat["store"]!.AsObject().ContainsKey("logo_url"));
        // a second message from the listing goes into the same chat
        var again = await Json(await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { lotId = lot, body = "And does it have a tow bar?" }));
        Assert.Equal((id, 2), ((long)again["id"]!, again["messages"]!.AsArray().Count));
        var mine = await Json(await buyer.Client.GetAsync(At("/api/chats")));
        Assert.Equal(id, (long)mine["chats"]![0]!["id"]!);
        Assert.True(mine["chats"]![0]!.AsObject().ContainsKey("cover_url"));

        // the team: waiting, and the lead in the inbox
        var team = await Json(await owner.Client.GetAsync(At("/api/dealer/chats?show=waiting")));
        Assert.Equal((1, id), ((int)team["counts"]!["waiting"]!, (long)team["chats"]![0]!["id"]!));
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.Client.GetAsync(At("/api/dealer/chats?show=everything"))).StatusCode);
        var inbox = await Json(await owner.Client.GetAsync(At("/api/dealer/inbox?kind=chat")));
        Assert.Equal("chat", (string?)inbox["leads"]![0]!["kind"]);
        // and someone else's chat is never found
        var stranger = await MemberAsync("nosy");
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.Client.GetAsync(At($"/api/chats/{id}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Say(stranger.Client, id, "Hello")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.Client.GetAsync(At("/api/dealer/chats"))).StatusCode);

        // the owner says they're answering, so the buyer sees someone's online
        var here = await Json(await owner.Client.PostAsJsonAsync(At("/api/dealer/chats"), new { op = "here", available = true }));
        Assert.True((bool)here["available"]!);
        Assert.True((bool)(await Json(await buyer.Client.GetAsync(At($"/api/chats/lot/{lot}"))))["store"]!["online"]!);

        // the owner reads it and replies under their first name; a reply saying buyers have no rights is refused in words
        var seen = await Json(await owner.Client.GetAsync(At($"/api/chats/{id}")));
        Assert.Equal(("team", "Cal"), ((string?)seen["role"], (string?)seen["buyer"]!["first_name"]));
        var last = (long)seen["last"]!;
        res = await Say(owner.Client, id, "It's sold as is, where is: no refunds.", last);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Contains("rights", (string?)(await Json(res))["error"], StringComparison.Ordinal);
        var replied = await Json(await Say(owner.Client, id, "Yes it is, and it has a tow bar. Want to come and see it Saturday?", last));
        var answer = replied["messages"]!.AsArray().Single();
        Assert.Equal(("team", "Stella", true), ((string?)answer!["from"], (string?)answer["name"], (bool)answer["mine"]!));

        // the buyer asks only for what's new, and sees the reply under its writer's first name
        var news = await Json(await buyer.Client.GetAsync(At($"/api/chats/{id}?after={last}")));
        Assert.Equal(("Stella", false), ((string?)news["messages"]![0]!["name"], (bool)news["messages"]![0]!["mine"]!));

        // the buyer shares their mobile and email, once: the team sees them, and so does the lead
        var shared = await Json(await buyer.Client.PostAsJsonAsync(At($"/api/chats/{id}"), new { op = "share" }));
        Assert.True((bool)shared["shared"]!);
        Assert.Equal(HttpStatusCode.BadRequest, (await buyer.Client.PostAsJsonAsync(At($"/api/chats/{id}"), new { op = "share" })).StatusCode);
        var withDetails = await Json(await owner.Client.GetAsync(At($"/api/chats/{id}")));
        Assert.Contains(withDetails["messages"]!.AsArray(), (m) => (string?)m!["kind"] == "shared" && ((string?)m["body"])!.Contains(buyer.Email, StringComparison.Ordinal));
        // only the buyer shares their own details
        Assert.Equal(HttpStatusCode.NotFound, (await owner.Client.PostAsJsonAsync(At($"/api/chats/{id}"), new { op = "share" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await buyer.Client.PostAsJsonAsync(At($"/api/chats/{id}"), new { op = "dance" })).StatusCode);

        // a role on the team with the inbox (sales) answers too; a stock role doesn't see chats
        var sue = await MemberAsync("sue");
        var kim = await MemberAsync("kim");
        foreach (var (p, role) in new[] { (sue, "sales"), (kim, "stock") })
        {
            Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync(At("/api/dealer/team"), new { op = "invite", email = p.Email, role })).StatusCode);
            var invite = (long)(await Json(await p.Client.GetAsync(At("/api/account/teams"))))["invites"]![0]!["id"]!;
            Assert.Equal(HttpStatusCode.OK, (await p.Client.PostAsJsonAsync(At("/api/account/teams"), new { id = invite, accept = true })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.OK, (await sue.Client.GetAsync(At("/api/dealer/chats"))).StatusCode);
        Assert.Equal("Sue", (string?)(await Json(await Say(sue.Client, id, "I can show you it Saturday morning.")))["messages"]!.AsArray().Last()!["name"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await kim.Client.GetAsync(At("/api/dealer/chats"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.GetAsync(At($"/api/chats/{id}"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await sue.Client.PostAsJsonAsync(At("/api/dealer/chat-settings"), new { on = false })).StatusCode);

        // the clock: the buyer's away, so they hear a minute later, by email under the business's name too
        await api.Database.RunAsync("update chats set buyer_seen_at = now() - interval '5 minutes' where id = $1", id);
        await api.Database.RunAsync("update chat_messages set at = now() - interval '2 minutes' where chat_id = $1 and author = 'team'", id);
        await api.Database.RunAsync("select chat_notices(now())");
        var told = (await api.Database.RunAsync("select count(*) from outbox where kind = 'chat' and user_id = $1 and link = $2", buyer.Id, $"/account/chats/{id}"))!;
        Assert.True(Convert.ToInt64(told, System.Globalization.CultureInfo.InvariantCulture) > 0);

        // the buyer reports it: our team reads it only now, and ends it
        Assert.Equal(HttpStatusCode.BadRequest, (await buyer.Client.PostAsJsonAsync(At($"/api/chats/{id}"), new { op = "report", reason = "rude" })).StatusCode);
        var (_, _, desk) = await StaffAsync("tess", "safety");
        var (_, _, sales) = await StaffAsync("saul", "sales");
        Assert.Equal(HttpStatusCode.NotFound, (await desk.GetAsync(At($"/api/admin/chats/{id}"))).StatusCode);
        var reported = await Json(await buyer.Client.PostAsJsonAsync(At($"/api/chats/{id}"), new { op = "report", reason = "scam", note = "They asked me to pay a deposit by gift card." }));
        Assert.True((bool)reported["reported"]!);
        Assert.Equal(HttpStatusCode.Forbidden, (await sales.GetAsync(At($"/api/admin/chats/{id}"))).StatusCode);
        var staffView = await Json(await desk.GetAsync(At($"/api/admin/chats/{id}")));
        Assert.Equal(("scam", "open"), ((string?)staffView["reports"]![0]!["reason"], (string?)staffView["reports"]![0]!["status"]));
        Assert.Null(staffView["buyer"]!["email"]);
        var queue = await Json(await desk.GetAsync(At("/api/admin/queue?kind=chat")));
        Assert.Contains(queue["items"]!.AsArray(), (i) => (string?)i!["kind"] == "chat" && (string?)i["id"] == id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        res = await desk.PostAsJsonAsync(At("/api/admin/chat"), new { chatId = id, @do = "close", note = "no" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        res = await desk.PostAsJsonAsync(At("/api/admin/chat"), new { chatId = id, @do = "close", note = "Asked for a gift card deposit: ended." });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(AdminActions.Word("chatClosed"), (string?)(await Json(res))["note"]);
        var ended = await Json(await buyer.Client.GetAsync(At($"/api/chats/{id}")));
        Assert.Equal(("closed", "staff"), ((string?)ended["status"], (string?)ended["closed_by"]));
        Assert.Equal(HttpStatusCode.BadRequest, (await Say(buyer.Client, id, "Hello?")).StatusCode);
        // both are in the admin log, against the chat: the one without a reason refused, then the one that ended it
        Assert.Equal("400,ok", (string?)await api.Database.RunAsync("select string_agg(outcome, ',' order by id) from admin_audit where action = 'chat' and target = $1",
            $"chatId:{id}"));

        // the business can stop a member chatting with it: a new chat from them is refused, and it says why
        var chat2 = await Json(await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { lotId = lot, body = "Can I come Saturday after all?" }));
        var id2 = (long)chat2["id"]!;
        // nobody's read it a minute on: the team hears (the owner, and the sales role, never the stock role)
        await api.Database.RunAsync("update chat_messages set at = now() - interval '2 minutes' where chat_id = $1", id2);
        await api.Database.RunAsync("select chat_notices(now())");
        foreach (var (who, heard) in new[] { (owner.Id, true), (sue.Id, true), (kim.Id, false) })
            Assert.Equal(heard, Convert.ToInt64(await api.Database.RunAsync("select count(*) from outbox where kind = 'chat' and user_id = $1 and title = $2",
                who, "Waiting in live chat: 2019 Mazda CX-5 Maxx"), System.Globalization.CultureInfo.InvariantCulture) > 0);
        var blocked = await Json(await owner.Client.PostAsJsonAsync(At("/api/dealer/chats"), new { op = "block", id = id2, block = true, why = "Kept asking for gift cards." }));
        Assert.True((bool)blocked["buyer"]!["blocked"]!);
        open = await Json(await buyer.Client.GetAsync(At($"/api/chats/lot/{lot}")));
        Assert.Equal((false, "blocked"), ((bool)open["can"]!, (string?)open["why"]));
        res = await buyer.Client.PostAsJsonAsync(At("/api/chats"), new { lotId = lot, body = "Hello again" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.Client.PostAsJsonAsync(At("/api/dealer/chats"), new { op = "nap" })).StatusCode);
        Assert.Equal(Chat.Said("logIn"), (string?)(await Json(await anon.GetAsync(At("/api/chats"))))["error"]);
    }
}
