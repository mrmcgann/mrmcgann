using Npgsql;
using NpgsqlTypes;
using Tyrebiter.Api.Data;
using Xunit;

namespace Tyrebiter.Api.Tests.Doors;

/// <summary>Letters there aren't (nothing at all, and half of one), which nobody types and somebody trying to break the site sends.</summary>
public class LettersTests
{
    [Theory]
    [InlineData("Hilux", "Hilux")]
    [InlineData("Hi\0lux", "Hilux")]
    [InlineData("\0", "")]
    [InlineData("🚗 Hilux", "🚗 Hilux")]
    public void WordsLoseWhatTheDatabaseCantKeep(string said, string kept) =>
        Assert.Equal(kept, Letters.Clean(said, "select $1", 1));

    /// <summary>(written here, as a test's own data can't hold half a letter either)</summary>
    [Fact]
    public void HalfALetterIsSaidToBeMissing()
    {
        Assert.Equal("Hi\ufffdlux", Letters.Clean("Hi\ud800lux", "select $1", 1));
        Assert.Equal("Hi\ufffdlux", Letters.Clean("Hi\udc00lux", "select $1", 1));
    }

    [Theory]
    [InlineData("""{"a":"Hilux"}""", """{"a":"Hilux"}""")]
    [InlineData("""{"a":"Hi\u0000lux"}""", """{"a":"Hilux"}""")]
    [InlineData("""{"a":"\uD83D\uDE97"}""", """{"a":"\uD83D\uDE97"}""")]
    [InlineData("""{"a":"\ud83d"}""", """{"a":"\ufffd"}""")]
    [InlineData("""{"a":"\udE97\ud83d\uDE97"}""", """{"a":"\ufffd\ud83d\uDE97"}""")]
    [InlineData("""{"a":"C:\\u0000"}""", """{"a":"C:\\u0000"}""")]
    [InlineData("""{"a":"\\\u0000"}""", """{"a":"\\"}""")]
    [InlineData("""{"a":"caf\u00e9 \u0000\n"}""", """{"a":"caf\u00e9 \n"}""")]
    public void JsonLosesThemWrittenOutToo(string said, string kept)
    {
        var jsonb = new NpgsqlParameter { Value = said, NpgsqlDbType = NpgsqlDbType.Jsonb };
        Assert.Equal(kept, ((NpgsqlParameter)Letters.Clean(jsonb, "select $1", 1)!).Value);
        Assert.Equal(kept, Letters.Clean(said, "select f($1, $2::jsonb)", 2));
        // words that only look like it are left as they were typed
        Assert.Equal(said, Letters.Clean(said, "select f($1, $2::jsonb)", 1));
    }

    [Fact]
    public void AListIsCleanedWordByWordAndNumbersAreLeftAlone()
    {
        string[] sent = ["a\0", "b\ud800"];
        Assert.Equal(["a", "b\ufffd"], Assert.IsType<string[]>(Letters.Clean(sent, "select $1", 1)));
        var untouched = new[] { "a", "b" };
        Assert.Same(untouched, Letters.Clean(untouched, "select $1", 1));
        Assert.Equal(7L, Letters.Clean(7L, "select $1", 1));
        Assert.Null(Letters.Clean(null, "select $1", 1));
    }
}
