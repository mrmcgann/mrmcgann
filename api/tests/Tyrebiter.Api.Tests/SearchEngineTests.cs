using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>A test that needs a search engine (TEST_SEARCH_URL: CI runs OpenSearch beside the tests); skipped without one.</summary>
public sealed class EngineFactAttribute : FactAttribute
{
    public static string? Url => Environment.GetEnvironmentVariable("TEST_SEARCH_URL") is { Length: > 0 } u ? u : null;

    public EngineFactAttribute()
    {
        if (Url is null) Skip = "No search engine here: set TEST_SEARCH_URL (CI runs OpenSearch beside the tests).";
    }
}

/// <summary>
/// The search engine (migration 69): fed from the database, it finds the same listings in the same order with the same
/// counts as the database's own search, and when it doesn't answer the database does.
/// </summary>
[Collection("api")]
public sealed class SearchEngineTests(ApiFactory api)
{
    private WebApplicationFactory<Program> WithEngine(string url, string alias) => api.WithWebHostBuilder((b) =>
    {
        b.UseSetting("Search:Url", url);
        // only what's in memory would be asked otherwise
        b.UseSetting("Live:EveryMs", "-1");
        b.UseSetting("Search:Index", alias);
        b.UseSetting("Search:Replicas", "0");
        b.UseSetting("Search:SearchTimeoutMs", "15000");
    });

    private static long[] Ids(string searchAnswer) =>
        [.. JsonNode.Parse(searchAnswer)!["lots"]!.AsArray().Select((l) => (long)l!["id"]!)];

    [Fact]
    public async Task WhenTheEngineDoesntAnswerTheDatabaseDoes()
    {
        // nothing listens on port 9: every engine call fails, and search answers from the database as before
        using var factory = WithEngine("http://127.0.0.1:9", "tyrebiter-nowhere");
        var client = factory.CreateClient();
        // (orders no other test asks for, so neither answer is a copy kept from earlier)
        foreach (var path in new[] { "/api/lots/search?cat=cars&sort=km_desc", "/api/lots/search?q=toyota&sort=year_asc", "/api/lots/search?sort=buynow_desc" })
        {
            var withEngine = await client.GetStringAsync(new Uri(path, UriKind.Relative));
            var plain = await api.CreateClient().GetStringAsync(new Uri(path, UriKind.Relative));
            Assert.Equal(Ids(plain), Ids(withEngine));
        }
        Assert.NotEmpty(Ids(await client.GetStringAsync(new Uri("/api/lots/search", UriKind.Relative))));
        var counts = JsonNode.Parse(await client.GetStringAsync(new Uri("/api/lots/facets?cat=cars", UriKind.Relative)))!;
        Assert.True((long)counts["total"]! > 0, counts.ToJsonString());
        // the clock's step says so, and puts back what it couldn't send
        await api.Database.RunAsync("insert into search_queue (lot_id) select id from lots where status = 'live' limit 1 on conflict do nothing");
        await Assert.ThrowsAnyAsync<Exception>(() => factory.Services.GetRequiredService<SearchIndexer>().DrainAsync(TimeSpan.FromSeconds(5)));
        Assert.True((long)(await api.Database.RunAsync("select count(*) from search_queue"))! >= 1);
    }

    [Fact]
    public async Task WithoutAnEngineTheQueueIsOnlyEmptied()
    {
        await api.Database.RunAsync("insert into search_queue (lot_id) select id from lots limit 3 on conflict do nothing");
        Assert.Equal(0, await api.Services.GetRequiredService<SearchIndexer>().DrainAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal(0L, (long)(await api.Database.RunAsync("select count(*) from search_queue"))!);
    }

    /// <summary>The engine's address answering, for a minute and a half at most (the CI engine starts beside the tests).</summary>
    private static async Task WaitForEngineAsync(string url)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        for (var i = 0; i < 90; i++)
        {
            try
            {
                using var res = await http.GetAsync(new Uri(url));
                if (res.IsSuccessStatusCode) return;
            }
            catch (HttpRequestException)
            {
            }
            catch (TaskCanceledException)
            {
            }
            await Task.Delay(1000);
        }
        throw new InvalidOperationException($"The search engine at {url} never answered.");
    }

    private static async Task DropIndexAsync(string url, string alias)
    {
        using var http = new HttpClient();
        using var _ = await http.DeleteAsync(new Uri(new Uri(url.TrimEnd('/') + "/"), alias + "-v1"));
    }

    /// <summary>Every listing that changed, in the engine and searchable.</summary>
    private static async Task SyncAsync(IServiceProvider services)
    {
        var indexer = services.GetRequiredService<SearchIndexer>();
        for (var i = 0; i < 20 && await indexer.DrainAsync(TimeSpan.FromSeconds(30)) > 0; i++)
        {
        }
        await services.GetRequiredService<ISearchEngine>().RefreshAsync();
    }

    /// <summary>A JSON value with every object's keys in order, so two answers compare by what they say.</summary>
    private static string Canon(JsonNode? n) => n switch
    {
        JsonObject o => "{" + string.Join(",", o.OrderBy((kv) => kv.Key, StringComparer.Ordinal).Select((kv) => JsonSerializer.Serialize(kv.Key) + ":" + Canon(kv.Value))) + "}",
        JsonArray a => "[" + string.Join(",", a.Select(Canon)) + "]",
        null => "null",
        _ => n.ToJsonString(),
    };

    [EngineFact]
    public async Task TheEngineFindsWhatTheDatabaseFindsInTheSameOrderWithTheSameCounts()
    {
        var url = EngineFactAttribute.Url!;
        await WaitForEngineAsync(url);
        var alias = $"tyrebiter-test-{Guid.NewGuid():N}";
        // closed listings too, so the closed and offers views have something to find
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, current_bid, sold_price, ends_at, method)
            values (nextval('lot_number_seq'), 'sold', 'Engine test sold ute', 'cars', 'ute', 'Ford', 'Ranger', 'QLD', 'Brisbane', '4000', 1000, 12000, 12000, now() - interval '5 days', 'auction'),
                   (nextval('lot_number_seq'), 'passed', 'Engine test passed boat', 'boats', 'boat', 'Quintrex', '420 Renegade', 'NSW', 'Sydney', '2000', 3000, 0, null, now() - interval '20 days', 'auction'),
                   (nextval('lot_number_seq'), 'offers', 'Engine test offers truck', 'trucks', 'truck', 'Isuzu', 'NPR', 'VIC', 'Melbourne', '3000', 20000, 18000, null, now() - interval '2 days', 'auction'),
                   (nextval('lot_number_seq'), 'sold', 'Engine test old sale', 'cars', 'car', 'Mazda', '3', 'WA', 'Perth', '6000', 900, 4000, 4000, now() - interval '90 days', 'auction')
            """);
        // and in the default order (migration 165): boosted ones, then each level by the last put at the top of it
        await api.Database.RunAsync("""
            insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, current_bid, ends_at, method, package)
            select nextval('lot_number_seq'), 'live', 'Engine test ' || t, 'trucks', 'truck', 'Isuzu', 'NPR', 'VIC', 'Melbourne', '3000', 20000, 0, now() + make_interval(days => d), 'auction', p
              from (values ('Premium, up last week', 4, 'premium'), ('Premium, up today', 6, 'premium'), ('Standard, up last week', 3, 'standard'), ('Standard, up today', 5, 'standard'),
                           ('boosted Basic', 9, 'basic'), ('Basic', 2, 'basic')) v(t, d, p)
            """);
        await api.Database.RunAsync("update lots set top_at = now() - interval '7 days' where title like 'Engine test %, up last week'");
        await api.Database.RunAsync("update lots set boosted = true where title = 'Engine test boosted Basic'");
        using var factory = WithEngine(url, alias);
        try
        {
            var services = factory.Services;
            await SyncAsync(services);
            var engine = services.GetRequiredService<ISearchEngine>();
            var data = JsonNode.Parse((string)(await api.Database.RunAsync("""
                select jsonb_build_object(
                  'cats', (select jsonb_agg(distinct category) from lots where status = 'live'),
                  'kinds', (select jsonb_agg(distinct jsonb_build_array(category, kind)) from lots where status = 'live' and kind is not null),
                  'makes', (select jsonb_agg(distinct make) from lots where status = 'live' and make is not null),
                  'models', (select jsonb_agg(distinct jsonb_build_array(make, model)) from lots where status = 'live' and make is not null and model is not null),
                  'states', (select jsonb_agg(distinct state) from lots where status = 'live' and state is not null),
                  'districts', (select jsonb_agg(distinct jsonb_build_array(state, district)) from lots where status = 'live' and district is not null),
                  'fuels', (select jsonb_agg(distinct fuel_group) from lots where status = 'live' and fuel_group is not null),
                  'drives', (select jsonb_agg(distinct drive) from lots where status = 'live' and drive is not null),
                  'words', (select jsonb_agg(distinct w) from lots, regexp_split_to_table(lower(title), '\s+') w where status = 'live' and length(w) > 3),
                  'lot', (select min(id) from lots where status = 'live'))::text
                """))!)!.AsObject();
            string[] List(string key) => [.. (data[key] as JsonArray ?? []).Select((x) => x?.ToString() ?? "")];
            var searches = new List<Dictionary<string, string>> { new() };
            foreach (var sort in new[] { "price", "price_desc", "buynow", "buynow_desc", "year", "year_asc", "km", "km_desc", "newest", "ending", "bids" })
            {
                searches.Add(new() { ["sort"] = sort });
                searches.Add(new() { ["sort"] = sort, ["view"] = "closed" });
            }
            foreach (var view in new[] { "closed", "offers" }) searches.Add(new() { ["view"] = view });
            foreach (var cat in List("cats").Append("cheap")) searches.Add(new() { ["cat"] = cat });
            foreach (var pair in (data["kinds"] as JsonArray ?? []).Take(6)) searches.Add(new() { ["cat"] = pair![0]!.ToString(), ["type"] = pair[1]!.ToString() });
            foreach (var make in List("makes").Take(8)) searches.Add(new() { ["make"] = make.ToUpperInvariant() });
            foreach (var pair in (data["models"] as JsonArray ?? []).Take(6))
            {
                var model = pair![1]!.ToString();
                searches.Add(new() { ["make"] = pair[0]!.ToString(), ["model"] = model.Length > 2 ? model[..2] : model });
            }
            searches.Add(new() { ["model"] = "%_" });
            foreach (var state in List("states")) searches.Add(new() { ["state"] = state.ToLowerInvariant() });
            // a district inside its state (migration 127), one that isn't there, and one with the cars only
            foreach (var pair in (data["districts"] as JsonArray ?? []).Take(6)) searches.Add(new() { ["state"] = pair![0]!.ToString(), ["district"] = pair[1]!.ToString() });
            searches.Add(new() { ["state"] = "QLD", ["district"] = "Nowhere At All" });
            searches.Add(new() { ["state"] = "QLD", ["district"] = "Brisbane", ["cat"] = "cars", ["sort"] = "price" });
            foreach (var fuel in List("fuels")) searches.Add(new() { ["fuel"] = fuel });
            foreach (var drive in List("drives")) searches.Add(new() { ["drive"] = drive });
            foreach (var trans in new[] { "auto", "manual" }) searches.Add(new() { ["trans"] = trans });
            foreach (var word in List("words").Take(10)) searches.Add(new() { ["q"] = word });
            searches.Add(new() { ["q"] = "#" + data["lot"] });
            searches.Add(new() { ["q"] = "zzznothingzzz" });
            foreach (var (k, v) in new[]
            {
                ("min", "1000"), ("max", "5000"), ("max", "20000"), ("ymin", "2010"), ("ymax", "2015"), ("km", "150000"), ("hrs", "500"), ("ccmin", "250"), ("ccmax", "1000"),
                ("berths", "2"), ("lenmin", "4.5"), ("lenmax", "7"), ("lic", "C"), ("lic", "HR"), ("lams", "1"), ("nores", "1"), ("buynow", "1"), ("free", "1"), ("rego", "registered"),
                ("rego", "unregistered"), ("runs", "drives"), ("inspected", "1"), ("wo", "clear"), ("wo", "writeoff"), ("how", "auction"), ("how", "classified"),
                ("how", "timed"), ("how", "live"), ("how", "tender"), ("safety", "3"), ("safety", "4"), ("safety", "5"), ("seller", "private"), ("seller", "business"), ("grade", "C"), ("ending", "1h"), ("ending", "today"),
                ("ending", "3d"), ("sale", "1"),
            })
                searches.Add(new() { [k] = v });
            // near a place (migration 123): the engine's distance is the database's, nearest first the same order
            foreach (var (near, within) in new[] { ("Toowoomba, QLD 4350", "250"), ("Toowoomba, QLD 4350", "50"), ("4000", "100"), ("Dandenong, VIC 3175", "500"), ("9999", "50") })
            {
                searches.Add(new() { ["near"] = near, ["within"] = within });
                searches.Add(new() { ["near"] = near, ["within"] = within, ["sort"] = "near" });
            }
            searches.Add(new() { ["sort"] = "near" });
            searches.Add(new() { ["near"] = "Parramatta, NSW 2150", ["within"] = "500", ["cat"] = "cars", ["state"] = "NSW" });
            // pick-up available (migration 125), on its own and as the apps' Pick-up near me sets it
            searches.Add(new() { ["pickup"] = "1" });
            searches.Add(new() { ["near"] = "Toowoomba, QLD 4350", ["within"] = "250", ["pickup"] = "1", ["sort"] = "near" });
            searches.Add(new() { ["cat"] = "cars", ["max"] = "20000", ["sort"] = "price_desc", ["nores"] = "1" });
            searches.Add(new() { ["view"] = "closed", ["cat"] = "cheap", ["sort"] = "price" });

            foreach (var search in searches)
            {
                var f = JsonSerializer.Serialize(new SortedDictionary<string, string>(search, StringComparer.Ordinal));
                var g = JsonNode.Parse((string)(await api.Database.RunAsync("select search_prep($1::jsonb)::text", f))!)!.AsObject();
                var expected = (string)(await api.Database.RunAsync("select coalesce(array_to_json(array(select id from search_lots($1::jsonb, 49, 0))), '[]')::text", f))!;
                var (ids, total) = EngineQuery.Hits(await engine.SearchAsync(EngineQuery.Search(g, 49, 0)));
                Assert.True(expected == JsonSerializer.Serialize(ids), $"{f}: the database found {expected}, the engine {JsonSerializer.Serialize(ids)}");
                var counts = JsonNode.Parse((string)(await api.Database.RunAsync("select lot_facets($1::jsonb)::text", f))!);
                var engineCounts = EngineQuery.FacetsAnswer(await engine.SearchAsync(EngineQuery.Facets(g)));
                Assert.True(Canon(counts) == Canon(engineCounts), $"{f}: the database counted {Canon(counts)}, the engine {Canon(engineCounts)}");
                Assert.True(total >= ids.Length, f);
            }

            // a saved search's new listings (migration 153): every one of them counted in one multi-search, the database's own
            // counts, from a time half of them are newer than and one all of them are
            foreach (var since in new[] { "(select percentile_disc(0.5) within group (order by published_at) from lots where status = 'live')", "now() - interval '10 years'" })
            {
                var asked = searches.Where((s) => !s.ContainsKey("view")).Select((s) => JsonSerializer.Serialize(new SortedDictionary<string, string>(s, StringComparer.Ordinal))).ToArray();
                var from = (string)(await api.Database.RunAsync($"select to_jsonb({since}) #>> '{{}}'"))!;
                var prepared = JsonNode.Parse((string)(await api.Database.RunAsync("select jsonb_agg(search_prep(x::jsonb - 'sort') order by n)::text from unnest($1::text[]) with ordinality t(x, n)", (object)asked))!)!.AsArray();
                var db = JsonNode.Parse((string)(await api.Database.RunAsync("select jsonb_agg(search_count_since(x::jsonb, $2::text::timestamptz, 100) order by n)::text from unnest($1::text[]) with ordinality t(x, n)", asked, from))!)!.AsArray();
                var answers = await engine.SearchManyAsync([.. prepared.Select((g) => EngineQuery.CountSince(g!.AsObject(), from, 100))]);
                for (var i = 0; i < asked.Length; i++)
                    Assert.True((int)db[i]! == EngineQuery.Counted(answers[i], 100), $"{asked[i]} since {from}: the database counted {db[i]}, the engine {EngineQuery.Counted(answers[i], 100)}");
                Assert.Contains(db, (n) => (int)n! > 0);
            }
            // one it can't read is refused, never counted as none
            await Assert.ThrowsAsync<SearchEngineException>(() => engine.SearchManyAsync([EngineQuery.CountSince([], "not a time", 100)]));
            Assert.Empty(await engine.SearchManyAsync([]));

            // through the API: the same page, read back from the database with its rules (the search cards and their photos)
            var client = factory.CreateClient();
            foreach (var path in new[] { "/api/lots/search?sort=year_asc&ending=3d", "/api/lots/search?cat=cars&sort=km_desc&nores=1", "/api/lots/search?view=closed&sort=year_asc",
                "/api/lots/search?sort=buynow_desc&q=" + Uri.EscapeDataString(List("words").FirstOrDefault() ?? "x"), "/api/lots/search?near=Toowoomba%2C+QLD+4350&within=500&sort=near" })
            {
                var withEngine = await client.GetStringAsync(new Uri(path, UriKind.Relative));
                var plain = await api.CreateClient().GetStringAsync(new Uri(path, UriKind.Relative));
                Assert.Equal(Ids(plain), Ids(withEngine));
                Assert.Equal(Canon(JsonNode.Parse(plain)!["facets"]), Canon(JsonNode.Parse(withEngine)!["facets"]));
            }
        }
        finally
        {
            await api.Database.RunAsync("update lots set status = 'cancelled' where title like 'Engine test %'");
            await DropIndexAsync(url, alias);
        }
    }

    [EngineFact]
    public async Task AnIndexMadeBeforeAFieldIsGivenItAndEveryListingIsSentAgain()
    {
        var url = EngineFactAttribute.Url!;
        await WaitForEngineAsync(url);
        var alias = $"tyrebiter-test-{Guid.NewGuid():N}";
        var root = new Uri(url.TrimEnd('/') + "/");
        // an index as an earlier API made it: no version, and without the fields added since (migration 93's ship_free)
        using (var http = new HttpClient())
        using (var made = await http.PutAsync(new Uri(root, alias + "-v1"), new StringContent(new JsonObject
        {
            ["aliases"] = new JsonObject { [alias] = new JsonObject() },
            ["mappings"] = new JsonObject
            {
                ["dynamic"] = false,
                ["properties"] = new JsonObject { ["id"] = new JsonObject { ["type"] = "long" }, ["status"] = new JsonObject { ["type"] = "keyword" } },
            },
        }.ToJsonString(), System.Text.Encoding.UTF8, "application/json")))
        {
            Assert.True(made.IsSuccessStatusCode, await made.Content.ReadAsStringAsync());
        }
        using var factory = WithEngine(url, alias);
        try
        {
            var engine = factory.Services.GetRequiredService<ISearchEngine>();
            Assert.True(await engine.EnsureIndexAsync());
            using (var http = new HttpClient())
            {
                var mapping = JsonNode.Parse(await http.GetStringAsync(new Uri(root, alias + "/_mapping")))!.AsObject().First().Value!["mappings"]!;
                Assert.Equal("boolean", mapping["properties"]!["ship_free"]!["type"]!.ToString());
                Assert.Equal("geo_point", mapping["properties"]!["location"]!["type"]!.ToString());
                Assert.Equal("boolean", mapping["properties"]!["pickup_ok"]!["type"]!.ToString());
                Assert.Equal("keyword", mapping["properties"]!["district"]!["type"]!.ToString());
                Assert.Equal("integer", mapping["properties"]!["safety"]!["type"]!.ToString());
                Assert.Equal(EngineQuery.IndexVersion, (int)mapping["_meta"]!["version"]!);
            }
            // once it's up to date, there's nothing to do
            Assert.False(await engine.EnsureIndexAsync());
        }
        finally
        {
            await DropIndexAsync(url, alias);
        }
    }

    [EngineFact]
    public async Task AChangeReachesTheEngineAndAListingTakenDownLeavesIt()
    {
        var url = EngineFactAttribute.Url!;
        await WaitForEngineAsync(url);
        var alias = $"tyrebiter-test-{Guid.NewGuid():N}";
        using var factory = WithEngine(url, alias);
        try
        {
            var services = factory.Services;
            await SyncAsync(services);
            var engine = services.GetRequiredService<ISearchEngine>();
            async Task<long[]> FindAsync(string word)
            {
                var g = JsonNode.Parse((string)(await api.Database.RunAsync("select search_prep($1::jsonb)::text", JsonSerializer.Serialize(new { q = word, view = "closed" })))!)!.AsObject();
                return EngineQuery.Hits(await engine.SearchAsync(EngineQuery.Search(g, 49, 0))).Ids;
            }
            var id = (long)(await api.Database.RunAsync("""
                insert into lots (id, status, title, category, vehicle_type, make, model, state, suburb, postcode, start_price, current_bid, sold_price, ends_at, method)
                values (nextval('lot_number_seq'), 'sold', 'Engine test zebrawood ute', 'cars', 'ute', 'Ford', 'Ranger', 'QLD', 'Brisbane', '4000', 1000, 9000, 9000, now() - interval '1 day', 'auction')
                returning id
                """))!;
            // a new listing, then an edit, reach the engine on the next run (the clock's, or a kick after the API's own change)
            await SyncAsync(services);
            Assert.Equal([id], await FindAsync("zebrawood"));
            await api.Database.RunAsync("update lots set title = 'Engine test quokka ute' where id = $1", id);
            await SyncAsync(services);
            Assert.Empty(await FindAsync("zebrawood"));
            Assert.Equal([id], await FindAsync("quokka"));
            // a listing no search shows any more is dropped from the engine
            await api.Database.RunAsync("update lots set status = 'cancelled' where id = $1", id);
            await SyncAsync(services);
            Assert.Empty(await FindAsync("quokka"));
            Assert.Equal("0", (await services.GetRequiredService<SearchIndexer>().StateAsync())["waiting"]!.ToString());
            // the clock runs the same step (counted when it sends something)
            await api.Database.RunAsync("update lots set title = title where id = (select min(id) from lots where status = 'live')");
            var minute = await services.GetRequiredService<Clock>().ProcessAsync();
            Assert.True((int)minute["searchIndexed"]! >= 1, minute.ToJsonString());
        }
        finally
        {
            await DropIndexAsync(url, alias);
        }
    }
}
