using System.Text.Json.Nodes;
using Tyrebiter.Api.Search;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The search engine's queries (EngineQuery), checked without an engine: each filter written as search_pred() reads it.
/// SearchEngineTests holds the engine's answers to the database's, listing for listing, when one runs (TEST_SEARCH_URL).
/// </summary>
public sealed class EngineQueryTests
{
    private static JsonObject G(string json) => JsonNode.Parse(json)!.AsObject();
    // .NET writes "+" as \u002B in JSON (the engine reads it as "+")
    private static string Q(string json) => EngineQuery.Search(G(json), 49, 0)["query"]!.ToJsonString().Replace("\\u002B", "+", StringComparison.Ordinal);
    private static string Sort(string json) => EngineQuery.Sort(G(json)).ToJsonString();

    [Fact]
    public void ALiveSearchIsTheLiveListingsInFeaturedOrder()
    {
        var body = EngineQuery.Search(G("{}"), 49, 0);
        Assert.Equal("""{"bool":{"filter":[{"term":{"status":"live"}}]}}""", body["query"]!.ToJsonString());
        Assert.Equal("""[{"boosted":{"order":"desc","missing":"_last"}},{"promo_rank":{"order":"desc","missing":"_first"}},{"top_at":{"order":"desc","missing":"_last"}},{"ends_at":{"order":"asc","missing":"_last"}},{"id":{"order":"asc","missing":"_last"}}]""", body["sort"]!.ToJsonString());
        Assert.Equal(49, (int)body["size"]!);
        Assert.False((bool)body["_source"]!);
        Assert.True((bool)body["track_total_hits"]!);
        // search_lots()' limits: at most 100 a page, at most 5,000 in
        Assert.Equal(100, (int)EngineQuery.Search(G("{}"), 500, 9_999)["size"]!);
        Assert.Equal(5000, (int)EngineQuery.Search(G("{}"), 500, 9_999)["from"]!);
    }

    [Fact]
    public void ASavedSearchsNewListingsAreItsLiveOnesSinceATimeCountedNoFurtherThanAsked()
    {
        // search_count_since() (migration 153): the search's own conditions and when it went live, nothing sent back but how many
        var body = EngineQuery.CountSince(G("{\"cat\":\"cars\",\"make\":\"Toyota\"}"), "2026-12-26T01:02:03.456789+00:00", 100);
        Assert.Equal(0, (int)body["size"]!);
        Assert.Equal(100, (int)body["track_total_hits"]!);
        Assert.Equal("""{"bool":{"filter":[{"term":{"status":"live"}},{"term":{"category":"cars"}},{"term":{"make_lc":"toyota"}},{"range":{"published_at":{"gt":"2026-12-26T01:02:03.456789+00:00"}}}]}}""",
            body["query"]!.ToJsonString().Replace("\\u002B", "+", StringComparison.Ordinal));
        Assert.Null(body["sort"]);
        Assert.Equal(7, EngineQuery.Counted(G("""{"hits":{"total":{"value":7,"relation":"eq"},"hits":[]}}"""), 100));
        Assert.Equal(100, EngineQuery.Counted(G("""{"hits":{"total":{"value":100,"relation":"gte"},"hits":[]}}"""), 100));
        Assert.Equal(100, EngineQuery.Counted(G("""{"hits":{"total":{"value":4321,"relation":"eq"},"hits":[]}}"""), 100));
        Assert.Equal(0, EngineQuery.Counted(G("""{"hits":{"total":{"value":0,"relation":"eq"},"hits":[]}}"""), 100));
    }

    [Fact]
    public void ClosedListingsAreTheLastSixtyDaysAtTheirSalePrice()
    {
        var q = Q("""{"view":"closed","cat":"cheap","min":"1000"}""");
        Assert.Contains("""{"terms":{"status":["sold","passed","offers","referred"]}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"range":{"ends_at":{"gt":"now-60d"}}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"range":{"price_shown":{"lt":5000}}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"range":{"price_shown":{"gte":1000}}}""", q, StringComparison.Ordinal);
        Assert.DoesNotContain("price_live", q, StringComparison.Ordinal);
        Assert.Equal("""[{"ends_at":{"order":"desc","missing":"_first"}},{"id":{"order":"asc","missing":"_last"}}]""", Sort("""{"view":"closed"}"""));
        Assert.Contains("""{"term":{"status":"offers"}}""", Q("""{"view":"offers"}"""), StringComparison.Ordinal);
    }

    [Fact]
    public void MakesModelsAndPlacesReadAsTheDatabaseReadsThem()
    {
        var q = Q("""{"make":" Toyota ","model":"HiLux","state":"qld","fuel":"Diesel","trans":"auto","drive":"4wd","cat":"cars","type":"ute"}""");
        Assert.Contains("""{"term":{"make_lc":"toyota"}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"prefix":{"model_lc":{"value":"hilux"}}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"state":"QLD"}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"fuel_group":"diesel"}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"trans_group":"auto"}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"drive":"4WD"}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"category":"cars"}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"kind":"ute"}}""", q, StringComparison.Ordinal);
        // LIKE's own characters are taken out of a model; nothing left still needs a model
        Assert.Contains("""{"prefix":{"model_lc":{"value":"hi-lux"}}}""", Q("""{"model":"Hi%-Lu_x"}"""), StringComparison.Ordinal);
        Assert.Contains("""{"exists":{"field":"model_lc"}}""", Q("""{"model":"%_"}"""), StringComparison.Ordinal);
    }

    [Fact]
    public void WordsAreFoundAnywhereAndTakenLiterally()
    {
        var q = Q("""{"_w":["hilux","4*4?","a","b","c","d","seventh"]}""");
        Assert.Contains("""{"wildcard":{"search":{"value":"*hilux*"}}}""", q, StringComparison.Ordinal);
        Assert.Contains("""{"wildcard":{"search":{"value":"*4\\*4\\?*"}}}""", q, StringComparison.Ordinal);
        Assert.DoesNotContain("seventh", q, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"id":10716}}""", Q("""{"_lot":"10716"}"""), StringComparison.Ordinal);
    }

    [Fact]
    public void EveryOtherFilterIsTheDatabasesRule()
    {
        var q = Q("""{"ymin":"2010","ymax":"2020","km":"150000","hrs":"900","ccmin":"250","ccmax":"700","berths":"4","lenmin":"4.5","lenmax":"6","lic":"hr","lams":"1","nores":"1","buynow":"1","rego":"unregistered","runs":"drives","inspected":"1","wo":"writeoff","seller":"private","grade":"c","ending":"today","sale":"7"}""");
        foreach (var part in new[]
        {
            """{"range":{"year":{"gte":2010}}}""", """{"range":{"year":{"lte":2020}}}""", """{"range":{"odometer":{"lte":150000}}}""",
            """{"range":{"hours":{"lte":900}}}""", """{"range":{"engine_cc":{"gte":250}}}""", """{"range":{"engine_cc":{"lte":700}}}""",
            """{"range":{"berths":{"gte":4}}}""", """{"range":{"length_m":{"gte":4.5}}}""", """{"range":{"length_m":{"lte":6}}}""",
            """{"range":{"licence_rank":{"lte":4}}}""", """{"term":{"lams":true}}""",
            """{"bool":{"should":[{"term":{"has_reserve":false}},{"term":{"reserve_met":true}}],"minimum_should_match":1}}""",
            """{"term":{"buy_now_open":true}}""", """{"term":{"registration":"unregistered"}}""", """{"term":{"runs":"drives"}}""",
            """{"term":{"inspected":true}}""", """{"terms":{"write_off_status":["repairable","inspected","statutory"]}}""",
            """{"term":{"seller_type":"private"}}""", """{"range":{"visual_grade":{"lte":"C"}}}""", """{"range":{"ends_at":{"lte":"now+24h"}}}""",
            """{"term":{"sale_id":7}}""",
        })
            Assert.Contains(part, q, StringComparison.Ordinal);
        // f_num(): anything but a plain number leaves the filter out
        Assert.Equal("""{"bool":{"filter":[{"term":{"status":"live"}}]}}""", Q("""{"min":"abc","km":"1e5","lic":"XX","grade":"F"}"""));
        Assert.Contains("""{"term":{"method":"classified"}}""", Q("""{"how":"classified"}"""), StringComparison.Ordinal);
        Assert.Contains("""{"bool":{"must_not":[{"exists":{"field":"live_state"}}]}}""", Q("""{"how":"timed"}"""), StringComparison.Ordinal);
        Assert.Contains("""{"exists":{"field":"live_state"}}""", Q("""{"how":"live"}"""), StringComparison.Ordinal);
        // pick-up available (migration 125): the seller lets you pick it up (search_doc()'s pickup_ok), only for "1"
        Assert.Contains("""{"term":{"pickup_ok":true}}""", Q("""{"pickup":"1"}"""), StringComparison.Ordinal);
        Assert.DoesNotContain("pickup_ok", Q("""{"pickup":"yes"}"""), StringComparison.Ordinal);
        // a car's safety stars (migration 158): this many or more, only for 3, 4 or 5
        Assert.Contains("""{"range":{"safety":{"gte":4}}}""", Q("""{"safety":"4"}"""), StringComparison.Ordinal);
        Assert.DoesNotContain("safety", Q("""{"safety":"2"}"""), StringComparison.Ordinal);
    }

    [Fact]
    public void TheOrdersAreOursWithPostgresNulls()
    {
        Assert.StartsWith("""[{"price_live":{"order":"asc","missing":"_last"}}""", Sort("""{"sort":"price"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"price_live":{"order":"desc","missing":"_last"}}""", Sort("""{"sort":"price_desc"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"buy_now_price":{"order":"asc","missing":"_last"}}""", Sort("""{"sort":"buynow"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"buy_now_price":{"order":"desc","missing":"_last"}}""", Sort("""{"sort":"buynow_desc"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"usage":{"order":"desc","missing":"_last"}}""", Sort("""{"sort":"km_desc"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"year":{"order":"asc","missing":"_last"}}""", Sort("""{"sort":"year_asc"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"published_at":{"order":"desc","missing":"_last"}}""", Sort("""{"sort":"newest"}"""), StringComparison.Ordinal);
        Assert.StartsWith("""[{"ends_at":{"order":"asc","missing":"_last"}}""", Sort("""{"sort":"ending"}"""), StringComparison.Ordinal);
        Assert.EndsWith("""{"id":{"order":"asc","missing":"_last"}}]""", Sort("""{"sort":"bids"}"""), StringComparison.Ordinal);
    }

    [Fact]
    public void EachCountLeavesOutItsOwnFilter()
    {
        var body = EngineQuery.Facets(G("""{"cat":"cars","type":"ute","make":"Toyota","model":"Hi","state":"QLD","nores":"1"}"""));
        // a body that can be sent: no part of it sits in two places
        var text = body.ToJsonString();
        Assert.Contains("\"size\":0", text, StringComparison.Ordinal);
        var aggs = body["aggs"]!.AsObject();
        string Filter(string name) => aggs[name]!["filter"]!.ToJsonString();
        // the base is the view and the rest; the groups are in each count
        Assert.DoesNotContain("category", body["query"]!.ToJsonString(), StringComparison.Ordinal);
        Assert.Contains("reserve_met", body["query"]!.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotContain("\"category\"", Filter("cats"), StringComparison.Ordinal);
        Assert.Contains("make_lc", Filter("cats"), StringComparison.Ordinal);
        Assert.DoesNotContain("make_lc", Filter("makes"), StringComparison.Ordinal);
        Assert.Contains("\"category\"", Filter("makes"), StringComparison.Ordinal);
        // a model's counts are the chosen make's, whatever model is typed
        Assert.Contains("""{"term":{"make_lc":"toyota"}}""", Filter("models"), StringComparison.Ordinal);
        Assert.DoesNotContain("model_lc", Filter("models"), StringComparison.Ordinal);
        Assert.DoesNotContain("\"state\"", Filter("states"), StringComparison.Ordinal);
        // a category's kinds, without the kind chosen; none without a category
        Assert.Contains("""{"term":{"category":"cars"}}""", Filter("types"), StringComparison.Ordinal);
        Assert.DoesNotContain("\"kind\"", Filter("types"), StringComparison.Ordinal);
        Assert.Contains("must_not", EngineQuery.Facets(G("{}"))["aggs"]!["types"]!["filter"]!.ToJsonString(), StringComparison.Ordinal);
        Assert.Contains("""{"range":{"price_live":{"lt":5000}}}""", Filter("cheap"), StringComparison.Ordinal);
    }

    [Fact]
    public void TheEnginesAnswersReadBackAsTheDatabasesShape()
    {
        var (ids, total) = EngineQuery.Hits(G("""{"hits":{"total":{"value":3,"relation":"eq"},"hits":[{"_id":"10599"},{"_id":"10432"},{"_id":"x"}]}}"""));
        Assert.Equal([10599L, 10432L], ids);
        Assert.Equal(3, total);
        var facets = EngineQuery.FacetsAnswer(G("""
            {"aggregations":{"total":{"doc_count":5},"cheap":{"doc_count":2},"cats":{"doc_count":5,"k":{"buckets":[{"key":"cars","doc_count":4},{"key":"boats","doc_count":1}]}},
             "models":{"doc_count":4,"k":{"buckets":[{"key":"Toyota|HiLux","doc_count":2}]}},
             "districts":{"doc_count":3,"k":{"buckets":[{"key":"Toowoomba","doc_count":2},{"key":"Norwood, Payneham & St Peters","doc_count":1}]}}}}
            """));
        Assert.Equal("""{"total":5,"cats":{"cars":4,"boats":1},"cheap":2,"types":{},"makes":{},"models":{"Toyota|HiLux":2},"states":{},"districts":{"Toowoomba":2,"Norwood, Payneham \u0026 St Peters":1},"fuels":{},"trans":{},"drives":{}}""", facets.ToJsonString());
    }

    [Fact]
    public void ASearchNearAPlaceKeepsToItsDistanceAndSortsNearestFirst()
    {
        // where search_prep() found the place (_o: lat, lng, km): the engine's own arc distance, as earth_km()
        var near = """{"near":"Toowoomba, QLD 4350","within":"25","_o":[-27.5606,151.9539,25],"sort":"near"}""";
        Assert.Contains("""{"geo_distance":{"distance":"25km","distance_type":"arc","location":{"lat":-27.5606,"lon":151.9539}}}""", Q(near), StringComparison.Ordinal);
        Assert.Equal("""[{"_geo_distance":{"location":{"lat":-27.5606,"lon":151.9539},"order":"asc","unit":"km","distance_type":"arc","mode":"min"}},""" +
            """{"ends_at":{"order":"asc","missing":"_last"}},{"id":{"order":"asc","missing":"_last"}}]""", Sort(near));
        // a place there isn't finds nothing; nearest first without a place is the usual order
        Assert.Contains("""{"bool":{"must_not":[{"match_all":{}}]}}""", Q("""{"near":"9999","_o":null}"""), StringComparison.Ordinal);
        Assert.Equal(Sort("{}"), Sort("""{"sort":"near"}"""));
        Assert.Equal(Sort("""{"view":"closed"}"""), Sort("""{"sort":"near","view":"closed"}"""));
        // it's the Location group (with the state), so the states are counted without it
        Assert.DoesNotContain("geo_distance", EngineQuery.Facets(G(near))["aggs"]!["states"]!.ToJsonString(), StringComparison.Ordinal);
        Assert.Contains("geo_distance", EngineQuery.Facets(G(near))["aggs"]!["makes"]!.ToJsonString(), StringComparison.Ordinal);
        // a district (migration 127) is in the Location group too, and counted in its state, whichever is chosen
        var district = """{"state":"qld","district":"Toowoomba","cat":"cars"}""";
        Assert.Contains("""{"term":{"district":"Toowoomba"}}""", Q(district), StringComparison.Ordinal);
        Assert.DoesNotContain("district", EngineQuery.Facets(G(district))["aggs"]!["states"]!.ToJsonString(), StringComparison.Ordinal);
        Assert.Contains("""{"term":{"district":"Toowoomba"}}""", EngineQuery.Facets(G(district))["aggs"]!["makes"]!.ToJsonString(), StringComparison.Ordinal);
        var districts = EngineQuery.Facets(G(district))["aggs"]!["districts"]!.ToJsonString();
        Assert.Contains("""{"term":{"state":"QLD"}}""", districts, StringComparison.Ordinal);
        Assert.Contains("""{"term":{"category":"cars"}}""", districts, StringComparison.Ordinal);
        Assert.DoesNotContain("Toowoomba", districts, StringComparison.Ordinal);
        Assert.Contains("""{"terms":{"field":"district","size":200}}""", districts, StringComparison.Ordinal);
        Assert.Contains("""{"must_not":[{"match_all":{}}]}""", EngineQuery.Facets(G("""{"cat":"cars"}"""))["aggs"]!["districts"]!.ToJsonString(), StringComparison.Ordinal);
        Assert.Null(EngineQuery.Origin(G("""{"_o":[1,2]}""")));
        Assert.Null(EngineQuery.Origin(G("""{"_o":["a",2,3]}""")));
    }

    [Fact]
    public void TheIndexKeepsEveryFieldTheDocumentsHave()
    {
        var props = EngineQuery.IndexDefinition(0)["mappings"]!["properties"]!.AsObject();
        Assert.Equal("wildcard", (string?)props["search"]!["type"]);
        Assert.Equal("date_nanos", (string?)props["ends_at"]!["type"]);
        Assert.Equal("keyword", (string?)props["make_lc"]!["type"]);
        Assert.Equal("geo_point", (string?)props["location"]!["type"]);
        Assert.Equal("boolean", (string?)props["pickup_ok"]!["type"]);
        Assert.Equal("keyword", (string?)props["district"]!["type"]);
        Assert.Equal("integer", (string?)props["safety"]!["type"]);
        Assert.Equal("boolean", (string?)props["boosted"]!["type"]);
        Assert.Equal("long", (string?)props["top_at"]!["type"]);
        Assert.Equal("keyword", (string?)props["cond"]!["type"]);
        Assert.Equal(8, EngineQuery.IndexVersion);
        Assert.Equal(0, (int)EngineQuery.IndexDefinition(0)["settings"]!["number_of_replicas"]!);
        Assert.Equal(1, (int)EngineQuery.IndexDefinition(1)["settings"]!["number_of_replicas"]!);
    }

    [Fact]
    public void TheEngineIsOffWithoutAnAddress()
    {
        Assert.False(new SearchEngineOptions().Enabled);
        Assert.False(new SearchEngineOptions { Url = "none" }.Enabled);
        Assert.True(new SearchEngineOptions { Url = "https://search.example:9200" }.Enabled);
        using var http = new HttpClient();
        Assert.Throws<ArgumentException>(() => new HttpSearchEngine(http, new SearchEngineOptions { Url = "ftp://search.example" }));
    }
}
