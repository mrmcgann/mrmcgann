using System.Text.Json.Nodes;
using Tyrebiter.Api.Search;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What people type, as they type it (register section 123): the places in it (PlaceReader.cs), and the search it becomes
/// (TypedSearch), with a list of places of the test's own.
/// </summary>
public sealed class PlaceReaderTests
{
    private static PlaceBook.Row R(string name, string state, string postcode, double lat, double lng) => new(name, state, postcode, lat, lng);

    // real places, a few of each kind: a town with a post office box's postcode too, names two states share, two towns of one name in
    // one state, and towns named after everyday words and cars
    internal static readonly PlaceBook Book = new([
        R("Dalby", "QLD", "4405", -27.1831, 151.2634), R("Toowoomba", "QLD", "4350", -27.5606, 151.9539), R("Toowoomba City", "QLD", "4350", -27.5612, 151.9533),
        R("Parramatta", "NSW", "2124", -33.8150, 151.0011), R("Parramatta", "NSW", "2150", -33.8178, 151.0035), R("Harris Park", "NSW", "2150", -33.8228, 151.0082),
        R("Richmond", "VIC", "3121", -37.8182, 145.0018), R("Cremorne", "VIC", "3121", -37.8310, 144.9930), R("Burnley", "VIC", "3121", -37.8280, 145.0070), R("Richmond", "NSW", "2753", -33.5995, 150.7513),
        R("Richmond", "QLD", "4822", -20.7305, 143.1428), R("Geelong", "VIC", "3220", -38.1493, 144.3612), R("Wagga Wagga", "NSW", "2650", -35.1113, 147.3632),
        R("Springfield", "NSW", "2250", -33.4310, 151.3700), R("Springfield", "NSW", "2630", -36.4000, 149.1000), R("St Kilda", "VIC", "3182", -37.8676, 144.9809), R("St Kilda", "SA", "5110", -34.7422, 138.5333),
        R("Mount Isa", "QLD", "4825", -20.7256, 139.4927), R("Orange", "NSW", "2800", -33.2836, 149.1013), R("Sale", "VIC", "3850", -38.1000, 147.0670), R("Falcon", "WA", "6210", -32.5810, 115.6570),
        R("Miles", "QLD", "4415", -26.6590, 150.1840), R("Forbes", "NSW", "2871", -33.3850, 148.0070), R("Adelaide", "SA", "5000", -34.9276, 138.6007), R("Perth", "WA", "6000", -31.9511, 115.8606),
        R("Perth", "TAS", "7300", -41.5723, 147.1710), R("Sydney", "NSW", "1001", -33.8678, 151.2073), R("Sydney", "NSW", "2000", -33.8703, 151.2073), R("Glenelg", "SA", "5045", -34.9800, 138.5150),
        R("Bathurst", "NSW", "2795", -33.4193, 149.5775), R("Albury", "NSW", "2640", -36.0737, 146.9135),
    ]);

    [Theory]
    // a council area by its name, said as a place, on its own, with its state, or as people call it
    // the ones Help gives as examples ("What can I type in the search bar?")
    [InlineData("hilux under 90k", "cat=cars make=Toyota max=90000 model=HiLux")]
    [InlineData("tippers in Toowoomba", "cat=trucks district=Toowoomba state=QLD type=tipper")]
    [InlineData("boats within 100 km of 4350", "cat=boats near=4350 within=100")]
    [InlineData("utes in Richmond VIC", "cat=cars near=Richmond, VIC 3121 type=ute")]
    [InlineData("utes in toowoomba", "cat=cars district=Toowoomba state=QLD type=ute")]
    [InlineData("hilux Toowoomba", "cat=cars district=Toowoomba make=Toyota model=HiLux state=QLD")]
    [InlineData("caravans on the Gold Coast", "cat=caravans district=Gold Coast state=QLD")]
    [InlineData("geelong commodore", "cat=cars district=Greater Geelong make=Holden model=Commodore state=VIC")]
    [InlineData("horse float in wagga", "cat=horse-floats district=Wagga Wagga state=NSW")]
    [InlineData("mt isa landcruiser", "cat=cars district=Mount Isa make=Toyota model=LandCruiser state=QLD")]
    [InlineData("toowoomba region utes", "cat=cars district=Toowoomba state=QLD type=ute")]
    [InlineData("central coast boats", "cat=boats district=Central Coast state=NSW")]
    [InlineData("central coast tas boats", "cat=boats district=Central Coast state=TAS")]
    [InlineData("utes in the hills", "cat=cars district=The Hills state=NSW type=ute")]
    // near a town: within 50 km, or the distance said, to the next one there is
    [InlineData("boats near dalby", "cat=boats near=Dalby, QLD 4405")]
    [InlineData("tipper within 60 km of Dalby", "cat=trucks near=Dalby, QLD 4405 type=tipper within=100")]
    [InlineData("100km from dalby boats", "cat=boats near=Dalby, QLD 4405 within=100")]
    [InlineData("jet ski within 5 kms of the Gold Coast", "cat=boats district=Gold Coast state=QLD type=jet-ski")]
    [InlineData("boat up to 900 km from dalby", "cat=boats near=Dalby, QLD 4405 within=500")]
    [InlineData("near geelong", "near=Geelong, VIC 3220")]
    [InlineData("close to wagga trailers", "cat=trailers near=Wagga Wagga, NSW 2650")]
    [InlineData("hilux 150000 km from dalby", "cat=cars km=150000 make=Toyota model=HiLux near=Dalby, QLD 4405")]
    [InlineData("hilux under 100,000 km in Dalby", "cat=cars km=100000 make=Toyota model=HiLux near=Dalby, QLD 4405")]
    // a capital is everything round it, whichever side of it is said, and never just the council in the middle
    [InlineData("hilux sydney", "cat=cars make=Toyota model=HiLux near=Sydney, NSW 2000")]
    [InlineData("western sydney trucks", "cat=trucks near=Sydney, NSW 2000")]
    [InlineData("caravans in Adelaide SA", "cat=caravans near=Adelaide, SA 5000")]
    [InlineData("ute perth tas", "cat=cars near=Perth, TAS 7300 type=ute")]
    // a postcode, when it's said as one; never a price or a year
    [InlineData("tippers within 100 km of 4350", "cat=trucks near=4350 type=tipper within=100")]
    [InlineData("cars in 2150", "cat=cars near=2150")]
    [InlineData("qld 4350 trailer", "cat=trailers near=4350")]
    [InlineData("postcode 4350 trailer", "cat=trailers near=4350")]
    [InlineData("toyota parramatta nsw 2150", "make=Toyota near=Parramatta, NSW 2150")]
    [InlineData("cars in 2015", "cat=cars ymax=2015 ymin=2015")]
    [InlineData("boat around 5000", "cat=boats max=6000 min=4000")]
    [InlineData("trailer near 9999", "cat=trailers q=9999")]
    // a name two places share needs its state, wherever that's said; without it, it's left as a word
    [InlineData("utes near richmond", "cat=cars q=richmond type=ute")]
    [InlineData("utes near richmond vic", "cat=cars near=Richmond, VIC 3121 type=ute")]
    [InlineData("nsw utes near richmond", "cat=cars near=Richmond, NSW 2753 type=ute")]
    [InlineData("richmond qld ute", "cat=cars district=Richmond state=QLD type=ute")]
    [InlineData("utes near springfield nsw", "cat=cars q=springfield state=NSW type=ute")]
    [InlineData("st kilda vic scooter", "cat=motorbikes near=St Kilda, VIC 3182 type=scooter")]
    [InlineData("scooter near St Kilda", "cat=motorbikes q=st kilda type=scooter")]
    [InlineData("glenelg vespa", "cat=motorbikes make=Vespa q=glenelg")]
    [InlineData("boat near glenelg sa", "cat=boats near=Glenelg, SA 5045")]
    [InlineData("vic utes near albury", "cat=cars near=Albury, NSW 2640 type=ute")]
    // an everyday word, a colour or a car stays one
    [InlineData("utes for sale vic", "cat=cars state=VIC type=ute")]
    [InlineData("ford falcon wa", "cat=cars make=Ford model=Falcon state=WA")]
    [InlineData("jayco swan wa", "cat=caravans make=Jayco model=Swan state=WA")]
    [InlineData("hilux in orange", "cat=cars make=Toyota model=HiLux q=orange")]
    [InlineData("hilux orange nsw", "cat=cars district=Orange make=Toyota model=HiLux state=NSW")]
    [InlineData("boats near orange", "cat=boats near=Orange, NSW 2800")]
    [InlineData("commodore bathurst", "cat=cars make=Holden model=Commodore q=bathurst")]
    [InlineData("commodore in bathurst", "cat=cars district=Bathurst make=Holden model=Commodore state=NSW")]
    [InlineData("caravans in forbes", "cat=caravans district=Forbes state=NSW")]
    [InlineData("low miles hilux qld", "cat=cars make=Toyota model=HiLux q=low miles state=QLD")]
    [InlineData("utes in australia", "cat=cars type=ute")]
    [InlineData("\"utes in toowoomba\"", "q=\"utes in toowoomba\"")]
    public void APlaceIsReadOnlyWhenItsPlainlyOne(string typed, string reads) =>
        Assert.Equal(reads, string.Join(' ', Reader.Parse(typed, 2026, Book).F.Select((kv) => $"{kv.Key}={kv.Value}")));

    [Fact]
    public void WithoutTheListOfPlacesACityIsStillItsState() =>
        Assert.Equal("cat=cars state=NSW type=ute", string.Join(' ', Reader.Parse("ute in sydney", 2026).F.Select((kv) => $"{kv.Key}={kv.Value}")));

    [Fact]
    public void TheListsNameCouncilAreasThatAreThere()
    {
        var districts = JsonNode.Parse(typeof(Reader).Assembly.GetManifestResourceStream("shared.json")!)!["reader"]!["districts"]!.AsObject()
            .SelectMany((s) => s.Value!.AsArray().Select((d) => (State: s.Key, Name: (string)d!))).ToArray();
        var names = districts.Select((d) => Reader.PlaceKey(d.Name)).ToHashSet();
        Assert.Equal([], Reader.SureDistricts.Except(names));
        Assert.Equal([], Reader.StateDistricts.Except(names));
        // every name two councils share needs its state, but the one everybody means by it
        Assert.Equal(["central coast"], districts.GroupBy((d) => Reader.PlaceKey(d.Name)).Where((g) => g.Count() > 1 && !Reader.StateDistricts.Contains(g.Key)).Select((g) => g.Key));
        // each name is in one list
        Assert.Empty(Reader.SureDistricts.Intersect(Reader.StateDistricts));
        Assert.Empty(Reader.SureDistricts.Intersect(Reader.EverydayPlaces));
        Assert.Empty(Reader.StateDistricts.Intersect(Reader.EverydayPlaces));
        // and what people call one leads to one there is
        Assert.Equal([], Reader.Known.Values.Except(districts));
    }

    [Fact]
    public void ANameReadWhereverItsTypedIsNothingElseTheReaderKnows() =>
        Assert.Equal([], from d in Reader.SureDistricts.Concat(Reader.Known.Keys) let f = Reader.Parse(d, 2026).F where !f.ContainsKey("q") && f.Keys.Any((k) => k != "state") select d);

    [Fact]
    public void ATownIsOnePlaceByThePostcodeItsStreetsHave()
    {
        Assert.Equal(["Parramatta, NSW 2150"], Book.Called("parramatta").Select((p) => p.Label));
        Assert.Equal(["Sydney, NSW 2000"], Book.Called("sydney").Select((p) => p.Label));
        Assert.Equal(["Springfield, NSW 2250", "Springfield, NSW 2630"], Book.Called("springfield", "NSW").Select((p) => p.Label).Order());
        // the biggest of three towns of one name first, by how much is around it
        Assert.Equal("Richmond, VIC 3121", Book.Called("richmond")[0].Label);
        Assert.Equal(3, Book.Called("richmond").Count);
        Assert.Equal("Parramatta, NSW 2124", Book.With("parramatta", "2124")?.Label);
        Assert.True(Book.Has("4350") && Book.Has("4350", "QLD") && !Book.Has("4350", "NSW") && !Book.Has("9999"));
        Assert.Equal(["Richmond, VIC 3121", "Richmond, NSW 2753", "Richmond, QLD 4822"], Book.Starting("richm").Select((p) => p.Label).OrderBy((x) => x == "Richmond, VIC 3121" ? 0 : 1).ThenBy((x) => x, StringComparer.Ordinal));
        Assert.Equal("saint kilda|mount isa|north sydney|ku ring gai|break oday",
            $"{Reader.PlaceKey("St Kilda")}|{Reader.PlaceKey("Mt. Isa")}|{Reader.PlaceKey("Nth Sydney")}|{Reader.PlaceKey("Ku-ring-gai")}|{Reader.PlaceKey("Break O'Day")}");
    }

    private static string? Meant(string filters)
    {
        var f = SearchFilters.Clean(JsonNode.Parse(filters)!.AsObject().Select((kv) => new KeyValuePair<string, string?>(kv.Key, (string?)kv.Value)));
        return TypedSearch.Read(f, Book, 2026) is { } read ? string.Join(' ', read.Select((kv) => $"{kv.Key}={kv.Value}")) : null;
    }

    [Fact]
    public void WhatsTypedBecomesTheSearchAndIsNeverReadTwice()
    {
        Assert.Equal("cat=cars district=Toowoomba make=Toyota max=30000 model=HiLux q=\"arb\" state=QLD", Meant("""{"q":"hilux arb under 30k in Toowoomba"}"""));
        // the search it became is left as it is: its other words are in quotes
        Assert.Null(Meant("""{"cat":"cars","make":"Toyota","model":"HiLux","max":"30000","q":"\"arb\""}"""));
        // nothing to read: no words, a listing's number, words in quotes, words that say nothing
        foreach (var f in new[] { "{}", """{"cat":"cars"}""", """{"q":"#123456"}""", """{"q":"123456"}""", """{"q":"\"mini\""}""", """{"q":"fluffy dice"}""", """{"q":"the"}""" }) Assert.Null(Meant(f));
        // the order and what's shown are kept, and a filter chosen already wins
        Assert.Equal("cat=cars make=Toyota max=20000 model=HiLux sort=km view=closed", Meant("""{"q":"hilux under 30k","max":"20000","sort":"km","view":"closed"}"""));
        Assert.Equal("cat=cars make=Toyota model=HiLux near=Dalby, QLD 4405", Meant("""{"q":"hilux in toowoomba","near":"Dalby, QLD 4405"}"""));
        Assert.Equal("make=Toyota state=VIC", Meant("""{"q":"toyota in toowoomba","state":"VIC"}"""));
    }

    [Fact]
    public void WordsTypedWithinACategoryStayInIt()
    {
        Assert.Equal("cat=cars fuel=diesel", Meant("""{"cat":"cars","q":"diesel"}"""));
        Assert.Equal("cat=cars make=Mini", Meant("""{"cat":"cars","q":"mini"}"""));
        Assert.Equal("cat=car-parts make=Toyota model=HiLux", Meant("""{"cat":"car-parts","q":"hilux"}"""));
        Assert.Equal("cat=car-parts make=Toyota model=HiLux type=exterior", Meant("""{"cat":"car-parts","q":"hilux bull bar"}"""));
        // a make with an everyday name that isn't sold there is only a word
        Assert.Null(Meant("""{"cat":"trailers","q":"mini"}"""));
        // words that say another category, make or model are looked for as they are, inside the one chosen
        Assert.Null(Meant("""{"cat":"cars","q":"bull bar"}"""));
        Assert.Null(Meant("""{"cat":"cars","make":"Ford","q":"hilux"}"""));
        Assert.Null(Meant("""{"cat":"cars","make":"Toyota","model":"Corolla","q":"hilux"}"""));
    }

    private static string[] Lines(string typed) => [.. Reader.Suggest(typed, null, thisYear: 2026, book: Book).Select((x) => $"{x.Kind}|{x.Label}|{x.Href}")];

    [Fact]
    public void ThePlacesTheLastWordsCouldBeAreSuggested()
    {
        // said as a place, they come first, and keep whatever else was typed
        Assert.Equal("district|Toowoomba, Queensland|/auctions?cat=cars&type=ute&state=QLD&district=Toowoomba", Lines("utes in toow")[0]);
        Assert.Equal("near|Near Dalby, QLD 4405|/auctions?cat=boats&max=20000&near=Dalby%2C+QLD+4405&within=100", Lines("boat under 20k within 100 km of dal")[0]);
        // a town a council area is named for comes before its own suburbs
        Assert.Equal("near|Near Toowoomba, QLD 4350|/auctions?near=Toowoomba%2C+QLD+4350", Lines("near toow")[0]);
        // a name several places share: each of them, the biggest first
        Assert.Equal(["near|Near Richmond, VIC 3121|/auctions?near=Richmond%2C+VIC+3121", "near|Near Richmond, NSW 2753|/auctions?near=Richmond%2C+NSW+2753", "near|Near Richmond, QLD 4822|/auctions?near=Richmond%2C+QLD+4822"],
            Lines("near richmond").Where((x) => x.StartsWith("near", StringComparison.Ordinal)).OrderByDescending((x) => x.Contains("VIC", StringComparison.Ordinal)).ThenBy((x) => x, StringComparer.Ordinal));
        Assert.Contains("near|Near Richmond, NSW 2753|/auctions?near=Richmond%2C+NSW+2753", Lines("near richmond nsw").Concat(Lines("near richm nsw")));
        // only a word so far: at most two, after the rest, and never for a couple of letters
        Assert.Equal("district|Orange, New South Wales|/auctions?state=NSW&district=Orange", Lines("orange")[0]);
        Assert.DoesNotContain(Lines("hil"), (x) => x.StartsWith("near", StringComparison.Ordinal) || x.StartsWith("district", StringComparison.Ordinal));
        Assert.Equal(2, Lines("rich").Count((x) => x.StartsWith("near", StringComparison.Ordinal) || x.StartsWith("district", StringComparison.Ordinal)));
        // read already, it isn't offered again
        Assert.Equal("smart|Ute · QLD · Toowoomba|/auctions?cat=cars&type=ute&state=QLD&district=Toowoomba", Lines("utes in toowoomba")[0]);
        Assert.Single(Lines("utes in toowoomba"), (x) => x.Contains("district=Toowoomba", StringComparison.Ordinal));
        Assert.Contains("near|Near Sydney, NSW 2000|/auctions?near=Sydney%2C+NSW+2000", Lines("sydn"));
        // without the list there are none, and the website's own lines are as they were
        Assert.DoesNotContain(Reader.Suggest("dalb", null, thisYear: 2026), (x) => x.Kind is "near" or "district");
    }
}

/// <summary>A search as every screen asks for it: the words as they're typed.</summary>
[Collection("api")]
public sealed class TypedSearchApiTests(ApiFactory api)
{
    private async Task<JsonObject> Search(string query) =>
        JsonNode.Parse(await api.CreateClient().GetStringAsync(new Uri($"/api/lots/search?{query}", UriKind.Relative)))!.AsObject();

    private static string Ids(JsonObject r) => string.Join(',', r["lots"]!.AsArray().Select((l) => (long)l!["id"]!));

    [Fact]
    public async Task TypedWordsFindWhatTheFiltersTheySayFind()
    {
        var typed = await Search("q=" + Uri.EscapeDataString("corolla under 90k"));
        var chosen = await Search("cat=cars&make=Toyota&model=Corolla&max=90000");
        Assert.NotEmpty(chosen["lots"]!.AsArray());
        Assert.Equal(Ids(chosen), Ids(typed));
        // the filters come back as they were read, each one a chip, and the next page asks with them
        Assert.Equal("""{"cat":"cars","make":"Toyota","max":"90000","model":"Corolla"}""", typed["filters"]!.ToJsonString());
        Assert.Equal("Toyota Corolla for sale", (string?)typed["heading"]);
        Assert.Equal((int)chosen["facets"]!["total"]!, (int)typed["facets"]!["total"]!);
        // the home page's count is the results'
        var count = JsonNode.Parse(await api.CreateClient().GetStringAsync(new Uri("/api/lots/facets?q=" + Uri.EscapeDataString("corolla under 90k"), UriKind.Relative)))!;
        Assert.Equal((int)chosen["facets"]!["total"]!, (int)count["total"]!);
        // without the counts, the same listings
        Assert.Equal(Ids(chosen), Ids(await Search("facets=0&q=" + Uri.EscapeDataString("corolla under 90k"))));
    }

    [Fact]
    public async Task APlaceTypedIsAPlaceSearched()
    {
        var typed = await Search("q=" + Uri.EscapeDataString("trucks near Toowoomba"));
        Assert.Equal("trucks|Toowoomba, QLD 4350", $"{typed["filters"]!["cat"]}|{typed["filters"]!["near"]}");
        Assert.Equal(Ids(await Search("cat=trucks&near=" + Uri.EscapeDataString("Toowoomba, QLD 4350"))), Ids(typed));
        var inside = await Search("q=" + Uri.EscapeDataString("trucks in Toowoomba"));
        Assert.Equal("""{"cat":"trucks","district":"Toowoomba","state":"QLD"}""", inside["filters"]!.ToJsonString());
        var lines = JsonNode.Parse(await api.CreateClient().GetStringAsync(new Uri("/api/lots/search/suggest?text=" + Uri.EscapeDataString("trucks near dalb"), UriKind.Relative)))!.AsArray();
        Assert.Equal("near|Near Dalby, QLD 4405|Location", $"{lines[0]!["kind"]}|{lines[0]!["label"]}|{lines[0]!["sub"]}");
    }

    [Fact]
    public async Task WordsAreLeftAloneWhenReadingThemFindsNothingAndTheyFindSomething()
    {
        // a listing whose title says a caravan's make, and no caravan of that make for sale
        var id = Convert.ToInt64(await api.Database.RunAsync("""
            update lots set title = title || ' supreme' where id = (select id from lots where status = 'live' and category = 'cars' order by id limit 1) returning id
            """), System.Globalization.CultureInfo.InvariantCulture);
        try
        {
            var typed = await Search("q=supreme&view=");
            Assert.Equal("""{"q":"supreme"}""", typed["filters"]!.ToJsonString());
            Assert.Contains(id, typed["lots"]!.AsArray().Select((l) => (long)l!["id"]!));
            // in quotes, never read at all, and said back without them
            var quoted = await Search("q=" + Uri.EscapeDataString("\"Supreme\""));
            Assert.Equal(Ids(typed), Ids(quoted));
            Assert.Equal("Results for “Supreme”", (string?)quoted["heading"]);
        }
        finally
        {
            await api.Database.RunAsync("update lots set title = replace(title, ' supreme', '') where id = $1", id);
        }
    }
}
