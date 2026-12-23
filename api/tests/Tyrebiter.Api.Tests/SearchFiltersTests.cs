using Tyrebiter.Api.Search;

namespace Tyrebiter.Api.Tests;

/// <summary>The C# filter rules give the same answers as cleanFilters() in src/lib/search.ts.</summary>
public sealed class SearchFiltersTests
{
    private static Dictionary<string, string> Clean(params (string, string)[] input) =>
        SearchFilters.Clean(input.Select((kv) => new KeyValuePair<string, string?>(kv.Item1, kv.Item2))).ToDictionary();

    [Fact]
    public void KnownKeysWithSaneValues() =>
        Assert.Equal(new Dictionary<string, string> { ["cat"] = "cars", ["max"] = "30000", ["state"] = "QLD", ["trans"] = "auto" },
            Clean(("cat", "cars"), ("max", "30000"), ("state", "qld"), ("trans", "Automatic"), ("colour", "red")));

    [Fact]
    public void NonsenseIsDropped() =>
        Assert.Empty(Clean(("cat", "spaceships"), ("min", "lots"), ("state", "Tasmania"), ("lenmin", "123"), ("grade", "Z"), ("sort", "featured")));

    [Fact]
    public void WordsAreTidied() => Assert.Equal("hilux under 30k", Clean(("q", "  hilux   under 30k ")).GetValueOrDefault("q"));

    [Fact]
    public void LongWordsAreCut() => Assert.Equal(40, Clean(("make", new string('x', 60)))["make"].Length);

    [Fact]
    public void OlderLinksStillWork() => Assert.Equal("Tipper", Clean(("body", "Tipper"))["q"]);

    [Fact]
    public void APlaceToBeNearIsASuburbItsStateAndPostcodeOrAPostcodeWithADistanceItOffers()
    {
        Assert.Equal(new Dictionary<string, string> { ["near"] = "Toowoomba, QLD 4350", ["within"] = "100" }, Clean(("near", " Toowoomba,  qld 4350 "), ("within", "100")));
        Assert.Equal(new Dictionary<string, string> { ["near"] = "4350" }, Clean(("near", "4350"), ("within", "75")));
        Assert.Equal("D’Aguilar, QLD 4514", Clean(("near", "D’Aguilar, QLD 4514"))["near"]);
        Assert.Empty(Clean(("near", "Toowoomba"), ("within", "50")));
        Assert.Empty(Clean(("near", "Toowoomba, XX 4350")));
        Assert.Empty(Clean(("near", "<b>, QLD 4350")));
        Assert.Empty(Clean(("within", "25")));
        Assert.Null(SearchFilters.CleanNear("435"));
    }
}
