using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>A Claude that writes each description as the test says next: the words in its tool, words without it, or no answer.</summary>
internal sealed class DescribeChat : IClaudeChat
{
    public ConcurrentQueue<JsonObject> Asked { get; } = new();

    /// <summary>What it writes next, in turn (the last one again once they run out); "down" throws, "words" leaves the tool out.</summary>
    public ConcurrentQueue<string> Next { get; } = new();

    private string last = "";

    public bool Ready => true;

    public Task<JsonObject> SendAsync(JsonObject request, CancellationToken cancel = default)
    {
        Asked.Enqueue((JsonObject)request.DeepClone());
        if (Next.TryDequeue(out var n)) last = n;
        if (last == "down") throw new ClaudeChatException("Claude didn't answer (529: Overloaded).", 529, "Overloaded");
        if (last == "words")
            return Task.FromResult(new JsonObject { ["model"] = "claude-haiku-5-5", ["stop_reason"] = "end_turn", ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "A ute." }) });
        return Task.FromResult(new JsonObject
        {
            ["model"] = "claude-haiku-5-5",
            ["stop_reason"] = "tool_use",
            ["content"] = new JsonArray(new JsonObject { ["type"] = "tool_use", ["id"] = "toolu_1", ["name"] = "write_description", ["input"] = new JsonObject { ["description"] = last } }),
        });
    }
}

/// <summary>
/// Help writing a listing (migration 143; register section 92), the way the reference site does it in Start a listing: a description
/// Claude writes from what the seller picks and the listing's details (never where it is or what it costs), checked as
/// List an item checks a description and written once more when it isn't right, for the seller to check: nothing kept;
/// and a price guide from what similar listings sold for, with the searches to look at them.
/// </summary>
[Collection("api")]
public sealed class ListingHelpApiTests(ApiFactory api)
{
    private static Uri At(string path) => new(path, UriKind.Relative);

    private static async Task<JsonObject> Json(HttpResponseMessage res) => JsonNode.Parse(await res.Content.ReadAsStringAsync())!.AsObject();

    private async Task<Guid> PersonAsync(string email, bool business = false)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        if (business)
            await api.Database.RunAsync("update profiles set membership = 'business', company_name = 'Describe Motors Pty Ltd', abn = '51824753556' where id = $1", id);
        return id;
    }

    private static HttpClient Signed(WebApplicationFactory<Program> host, Guid id, string email)
    {
        var client = host.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email));
        return client;
    }

    private static JsonObject Ute() => new()
    {
        ["category"] = "cars", ["kind"] = "ute", ["title"] = "2018 Toyota HiLux SR5", ["subtitle"] = "Towbar and canopy", ["make"] = "Toyota", ["model"] = "HiLux",
        ["variant"] = "SR5", ["year"] = "2018", ["odometer"] = "84000", ["transmission"] = "Auto", ["fuel"] = "Diesel", ["colour"] = "White",
        ["registration"] = "registered", ["rego_plate"] = "QZX123", ["suburb"] = "Rocklea", ["state"] = "QLD", ["postcode"] = "4106", ["sale"] = "classified",
        ["asking_price"] = "42500", ["description"] = "",
    };

    private static Task<HttpResponseMessage> WriteAsync(HttpClient client, JsonObject form, string[] tags, string notes = "") =>
        client.PostAsJsonAsync(At("/api/listings/describe"), new JsonObject
        {
            ["form"] = form, ["tags"] = new JsonArray([.. tags.Select((t) => (JsonNode?)t)]), ["notes"] = notes,
        });

    private static string Ideas(JsonObject read) => string.Join(" | ", read["ideas"]!.AsArray().Select((x) => $"{(string?)x!["category"]}:{(string?)x["kind"]}"));

    [Fact]
    public async Task ATitleSaysWhichCategoriesItCouldGoInAndNothingIsKept()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        // no Claude: it's rules
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(new DescribeChat())));
        var who = await PersonAsync($"title-{tag}@example.com");
        using var me = Signed(host, who, $"title-{tag}@example.com");
        async Task<JsonObject> Read(JsonNode? title)
        {
            var res = await me.PostAsJsonAsync(At("/api/listings/category"), new JsonObject { ["title"] = title });
            var got = await Json(res);
            Assert.True(res.StatusCode == HttpStatusCode.OK, got.ToJsonString());
            Assert.True(res.Headers.CacheControl is { Private: true, NoStore: true });
            return got;
        }

        // what it is, with its year, make and model for the next step; a title that could be two things offers both, the
        // likeliest first
        var car = await Read("2018 Toyota HiLux SR5 dual cab");
        Assert.Equal("cars:ute", Ideas(car));
        Assert.Equal(("2018", "Toyota", "HiLux"), ((string?)car["year"], (string?)car["make"], (string?)car["model"]));
        Assert.Equal("car-parts:exterior | cars:ute", Ideas(await Read("2018 Toyota HiLux canopy")));
        Assert.Equal("cars:ute", Ideas(await Read("2018 Toyota HiLux SR5 with canopy and tow bar")));
        Assert.Equal("caravans:camper", Ideas(await Read("Jayco Swan camper trailer")));
        // parts and gear each have their own place (migration 155), and what a part suits comes with it
        var exhaust = await Read("Akrapovic exhaust to suit Yamaha MT-07");
        Assert.Equal("motorbike-parts:exhausts", Ideas(exhaust));
        Assert.Equal(("Yamaha", "MT-07"), ((string?)exhaust["make"], (string?)exhaust["model"]));
        Assert.Equal("motorbike-gear:helmets", Ideas(await Read("Shoei NXR2 full face helmet, size L")));
        Assert.Equal("boat-parts:outboards", Ideas(await Read("Yamaha F90 outboard, long shaft")));

        // one that says nothing, says something nobody lists here, or isn't words: no ideas, and the seller picks
        foreach (var none in new JsonNode?[] { "Honda generator", "asdf", "", null, 2018, "  " }) Assert.Equal("", Ideas(await Read(none)));

        // signed in only; and asking never makes a listing
        using var stranger = host.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await stranger.PostAsJsonAsync(At("/api/listings/category"), new JsonObject { ["title"] = "HiLux" })).StatusCode);
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from lots where seller_id = $1", who));
    }

    [Fact]
    public async Task ClaudeWritesADescriptionFromWhatTheSellerPicksAndNeverWhereItIsOrItsPrice()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var chat = new DescribeChat();
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(chat)));
        var who = await PersonAsync($"seller-{tag}@example.com");
        using var me = Signed(host, who, $"seller-{tag}@example.com");

        // the details as the form has them, what's picked and the notes, made to answer with the tool, on the quickest
        // model; what comes back tidied for the seller to check
        chat.Next.Enqueue("## A great HiLux\n\n\n**One owner**, well kept.  \n• Towbar\n* Canopy");
        var res = await WriteAsync(me, Ute(), ["family", "excellent", "owner", "fishing"], "New tyres <b>in May</b>");
        var got = await Json(res);
        Assert.True(res.StatusCode == HttpStatusCode.OK, got.ToJsonString());
        Assert.Equal("A great HiLux\n\nOne owner, well kept.\n- Towbar\n- Canopy", (string?)got["description"]);
        Assert.Equal("no-store", res.Headers.CacheControl?.ToString().Split(',')[0].Trim());
        Assert.Single(chat.Asked);
        chat.Asked.TryDequeue(out var asked);
        Assert.Equal("claude-haiku-5-5", (string?)asked!["model"]);
        Assert.Equal(Describe.System, (string?)asked["system"]);
        Assert.Equal("""{"type":"tool","name":"write_description"}""", asked["tool_choice"]!.ToJsonString());
        Assert.Equal("write_description", (string?)asked["tools"]![0]!["name"]);
        var sent = (string)asked["messages"]![0]!["content"]!;
        Assert.Contains("- Category: Cars\n- Kind: Ute\n- Make: Toyota\n- Model: HiLux\n- Variant: SR5\n- Year: 2018\n- Odometer: 84,000 km\n- Gearbox: Automatic", sent, StringComparison.Ordinal);
        Assert.Contains("What the seller says about it: Excellent condition; One owner; Family car.", sent, StringComparison.Ordinal);
        Assert.Contains("<notes>\nNew tyres ‹b›in May‹/b›\n</notes>", sent, StringComparison.Ordinal);
        Assert.EndsWith("Write the description and call write_description.", sent, StringComparison.Ordinal);
        foreach (var never in new[] { "Rocklea", "QLD", "4106", "QZX123", "42500", "42,500", $"seller-{tag}" }) Assert.DoesNotContain(never, sent, StringComparison.Ordinal);
        Assert.DoesNotContain("<written>", sent, StringComparison.Ordinal);

        // what they've written so far goes with it, to be kept
        var form = Ute();
        form["description"] = "Selling my ute. Timing belt done.";
        chat.Next.Enqueue("A tidy 2018 HiLux SR5 with one owner. The timing belt has been done.");
        res = await WriteAsync(me, form, []);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        chat.Asked.TryDequeue(out asked);
        sent = (string)asked!["messages"]![0]!["content"]!;
        Assert.Contains("<written>\nSelling my ute. Timing belt done.\n</written>", sent, StringComparison.Ordinal);
        Assert.Contains("What the seller says about it: nothing picked.", sent, StringComparison.Ordinal);

        // one that breaks List an item's rules is written once more, saying which; twice, and it isn't given
        chat.Next.Enqueue("A tidy ute. Ring 0412 345 678 to see it.");
        chat.Next.Enqueue("A tidy ute with one owner, ready to go to work.");
        res = await WriteAsync(me, Ute(), ["good"]);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("A tidy ute with one owner, ready to go to work.", (string?)(await Json(res))["description"]);
        Assert.Equal(2, chat.Asked.Count);
        chat.Asked.TryDequeue(out _);
        chat.Asked.TryDequeue(out asked);
        Assert.EndsWith(Describe.Again("contact"), (string)asked!["messages"]![0]!["content"]!, StringComparison.Ordinal);
        chat.Next.Enqueue("www.myute.com.au has more photos of this ute.");
        res = await WriteAsync(me, Ute(), ["good"]);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.Equal(Describe.Said("failed"), (string?)(await Json(res))["error"]);
        while (chat.Asked.TryDequeue(out _)) { }

        // a business's never says its buyers have no rights; a private seller's may say it's sold as is
        var biz = await PersonAsync($"biz-{tag}@example.com", business: true);
        using var them = Signed(host, biz, $"biz-{tag}@example.com");
        chat.Next.Enqueue("A tidy ute, sold as is, where is, with one owner.");
        chat.Next.Enqueue("A tidy ute with one owner and a towbar, well looked after.");
        res = await WriteAsync(them, Ute(), ["good"]);
        Assert.Equal("A tidy ute with one owner and a towbar, well looked after.", (string?)(await Json(res))["description"]);
        chat.Asked.TryDequeue(out _);
        chat.Asked.TryDequeue(out asked);
        Assert.EndsWith(Describe.Again("rights"), (string)asked!["messages"]![0]!["content"]!, StringComparison.Ordinal);
        chat.Next.Enqueue("A tidy ute, sold as is, where is, with one owner.");
        res = await WriteAsync(me, Ute(), ["good"]);
        Assert.Equal("A tidy ute, sold as is, where is, with one owner.", (string?)(await Json(res))["description"]);
        while (chat.Asked.TryDequeue(out _)) { }

        // what can't be asked never reaches Claude: a category and a title first, up to 8 things, short notes with no
        // contact details, and none in what's written
        var noTitle = Ute();
        noTitle["title"] = "Ute";
        res = await WriteAsync(me, noTitle, []);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(Describe.Said("details"), (string?)(await Json(res))["error"]);
        res = await WriteAsync(me, Ute(), ["good", "owner", "service", "serviced", "tyres", "covered", "smoke", "family", "first"]);
        Assert.Equal(Describe.Said("tags"), (string?)(await Json(res))["error"]);
        res = await WriteAsync(me, Ute(), [], "Email me at me@example.com");
        Assert.Equal(Describe.Said("contact"), (string?)(await Json(res))["error"]);
        res = await WriteAsync(me, Ute(), [], new string('x', 501));
        Assert.Equal(Describe.Said("notes"), (string?)(await Json(res))["error"]);
        Assert.Empty(chat.Asked);

        // Claude not answering, or answering without the tool
        chat.Next.Enqueue("down");
        res = await WriteAsync(me, Ute(), []);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        Assert.Equal(Describe.Said("failed"), (string?)(await Json(res))["error"]);
        chat.Next.Enqueue("words");
        res = await WriteAsync(me, Ute(), []);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);

        // signed in only
        res = await host.CreateClient().PostAsJsonAsync(At("/api/listings/describe"), new JsonObject { ["form"] = Ute() });
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task DescriptionsAreLimitedAndOnlyOfferedWhileTheyreSetUp()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var chat = new DescribeChat();
        chat.Next.Enqueue("A tidy ute with one owner, ready for work.");
        using var host = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(chat)));
        var who = await PersonAsync($"limit-{tag}@example.com");
        using var me = Signed(host, who, $"limit-{tag}@example.com");

        // ten an hour: the next one waits
        for (var i = 0; i < Describe.Limits.Hour; i++) await api.Database.RunAsync("select hit_rate_limit($1, $2, 3600)", $"describe:{who}", Describe.Limits.Hour);
        var res = await WriteAsync(me, Ute(), []);
        Assert.Equal(HttpStatusCode.TooManyRequests, res.StatusCode);
        Assert.Equal(Describe.Said("hour"), (string?)(await Json(res))["error"]);
        Assert.Empty(chat.Asked);

        // List an item offers it while Claude's set up and it isn't switched off
        Assert.True((bool)(await Json(await me.GetAsync(At("/api/app/config"))))["describe"]!);
        Assert.False((bool)(await Json(await api.CreateClient().GetAsync(At("/api/app/config"))))["describe"]!);
        try
        {
            await api.Database.RunAsync("insert into settings (key, value) values ('describe', '{\"on\": false}') on conflict (key) do update set value = excluded.value");
            using var off = api.WithWebHostBuilder((b) => b.ConfigureTestServices((s) => s.AddSingleton<IClaudeChat>(chat)));
            using var them = Signed(off, who, $"limit-{tag}@example.com");
            Assert.False((bool)(await Json(await them.GetAsync(At("/api/app/config"))))["describe"]!);
            res = await WriteAsync(them, Ute(), []);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
            Assert.Equal(Describe.Said("off"), (string?)(await Json(res))["error"]);
        }
        finally
        {
            await api.Database.RunAsync("delete from settings where key = 'describe'");
        }
    }

    [Fact]
    public async Task ThePriceGuideIsWhatSimilarListingsSoldForWithTheSearchesToLookAtThem()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var make = "Pg" + tag;
        var seller = await PersonAsync($"pg-seller-{tag}@example.com");
        var who = await PersonAsync($"pg-{tag}@example.com");
        using var me = Signed(api, who, $"pg-{tag}@example.com");

        // five sold at auction in the last month (2019 to 2022), two passed in, five for sale now (and the seller's own), put in as
        // they are once live or sold, without the publishing triggers so their dates can be set
        static string N(int? v) => v?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "null";
        async Task<long> PutAsync(string status, string method, int year, int km, int start, int? sold, int? asking, int endsDays)
        {
            var id = (long)(await api.Database.RunAsync("select nextval('lot_number_seq')::bigint"))!;
            await api.Database.RunAsync($$"""
                set session_replication_role = replica;
                insert into lots (id, status, title, category, kind, make, model, year, odometer, state, suburb, postcode, start_price, sold_price, current_bid, asking_price,
                    method, seller_id, seller_type, fees, published_at, starts_at, ends_at, registration, collect_from)
                values ({{id}}, '{{status}}', 'A Roamer for the guide', 'cars', 'ute', '{{make}}', 'Roamer', {{year}}, {{km}}, 'QLD', 'Rocklea', '4106', {{start}}, {{N(sold)}},
                    {{sold ?? 0}}, {{N(asking)}}, '{{method}}', '{{seller}}', 'private', '{"pay_mode": "direct"}'::jsonb, now() - interval '30 days',
                    now() - interval '30 days', now() + interval '{{endsDays}} days', 'unregistered', 'seller');
                set session_replication_role = origin;
                """);
            return id;
        }
        foreach (var (year, km, sold, start) in new[] { (2020, 80000, 20000, 10000), (2021, 70000, 22000, 12000), (2019, 90000, 18000, 9000), (2020, 100000, 19000, 10000),
            (2022, 60000, 24000, 15000) })
        {
            await PutAsync("sold", "auction", year, km, start, sold, null, -5);
        }
        await PutAsync("passed", "auction", 2020, 85000, 25000, null, null, -3);
        await PutAsync("passed", "auction", 2021, 75000, 26000, null, null, -3);
        long own = 0;
        foreach (var asking in new[] { 21000, 22000, 23000, 24000, 25000, 30000 }) own = await PutAsync("live", "classified", 2020, 80000, asking, null, asking, 60);

        var res = await me.PostAsJsonAsync(At("/api/listings/price-guide"), new JsonObject
        {
            ["id"] = own,
            ["form"] = new JsonObject { ["category"] = "cars", ["kind"] = "ute", ["make"] = make.ToUpperInvariant(), ["model"] = " roamer ", ["year"] = "2020", ["odometer"] = "80000" },
        });
        var g = await Json(res);
        Assert.True(res.StatusCode == HttpStatusCode.OK, g.ToJsonString());
        Assert.Equal("near", (string?)g["how"]);
        Assert.Equal("""{"n":5,"low":19000,"mid":20000,"high":22000}""", g["sold"]!.ToJsonString());
        Assert.Equal((7, 5, 10000), ((int)g["auctions"]!["closed"]!, (int)g["auctions"]!["sold"]!, (int)g["auctions"]!["start"]!));
        Assert.Equal("""{"n":5,"low":22000,"high":24000}""", g["for_sale"]!.ToJsonString());
        Assert.Equal($"/auctions?cat=cars&make={make.ToUpperInvariant()}&model=roamer", (string?)g["search"]);
        Assert.Equal($"/auctions?cat=cars&make={make.ToUpperInvariant()}&model=roamer&view=closed", (string?)g["closed"]);
        Assert.Null(g["words"]);
        Assert.Equal("no-store", res.Headers.CacheControl?.ToString().Split(',')[0].Trim());

        // what it needs first; a part's search is its kind and its title's words; signed in only
        g = await Json(await me.PostAsJsonAsync(At("/api/listings/price-guide"), new JsonObject { ["form"] = new JsonObject { ["category"] = "cars", ["make"] = make } }));
        Assert.Equal("details", (string?)g["why"]);
        Assert.Null(g["search"]);
        g = await Json(await me.PostAsJsonAsync(At("/api/listings/price-guide"), new JsonObject
        {
            ["form"] = new JsonObject { ["category"] = "car-parts", ["kind"] = "engine", ["title"] = $"Genuine {tag} alternator to suit a HiLux" },
        }));
        Assert.Equal("words", (string?)g["how"]);
        Assert.Null(g["sold"]);
        Assert.Equal($"/auctions?q={tag}+alternator+hilux&cat=car-parts&type=engine", (string?)g["search"]);
        res = await api.CreateClient().PostAsJsonAsync(At("/api/listings/price-guide"), new JsonObject { ["form"] = new JsonObject { ["category"] = "cars" } });
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }
}
