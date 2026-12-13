using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>The website's other words, said the same by the API (words.cases.json, from api/tools/export-words.mjs).</summary>
public sealed class WordsTests
{
    private static readonly JsonObject Exported = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "words.cases.json")))!.AsObject();

    [Fact]
    public void EveryCaseMatchesTheWebsite()
    {
        Assert.Equal(Words.CommentMax, (int)Exported["commentMax"]!);
        var wrong = new List<string>();
        // read as the API reads a request (Body.Node: a lone surrogate is kept, as JSON.parse() keeps it)
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "words.cases.json")));
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray().Select(Endpoints.Body.Node))
        {
            var fn = (string)c!["fn"]!;
            var input = c["input"];
            var expect = fn is "appConfig" or "listingRow" or "cleanShipping" or "formFromRow" ? Canon(c["expect"]) : (string?)c["expect"];
            string? got = fn switch
            {
                "memberNameProblem" => Words.MemberNameProblem((string?)input),
                "commentProblem" => Words.CommentProblem((string?)input),
                "describe" => Words.Describe(input!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!)),
                "dateLong" => Words.DateLong(input is null ? null : DateTimeOffset.Parse((string)input!, System.Globalization.CultureInfo.InvariantCulture)),
                "buyerWonDirectLine" => Words.BuyerWonDirectLine((string)input!["title"]!, (double)input["price"]!,
                    input["due"] is { } due ? DateTimeOffset.Parse((string)due!, System.Globalization.CultureInfo.InvariantCulture) : null),
                "appConfig" => Canon(Services.AppConfig.Build(input!["settings"]!.AsObject(), new Services.AppEnv(
                    (string)input["env"]!["siteUrl"]!, (string)input["env"]!["phone"]!, (string)input["env"]!["supportEmail"]!, (string)input["env"]!["legalName"]!,
                    (string)input["env"]!["abn"]!, (bool)input["env"]!["testMode"]!, (bool)input["env"]!["stripe"]!, (bool)input["env"]!["sms"]!,
                    (string?)input["env"]!["iosStore"], (string?)input["env"]!["androidStore"]))),
                "cleanPlan" => Plans.Clean(input).ToJson().ToJsonString(),
                "planName" => Plans.Name(input),
                "optionsProblem" => Plans.OptionsProblem(input!.AsObject()),
                "bandLabel" => Plans.BandLabel((int)input!["band"]!, input["selling"]),
                "planFromMeta" => Plans.FromMeta((string?)input)?.ToJson().ToJsonString() ?? "null",
                "stepProblem" => ListItem.StepProblem((string)input!["step"]!, ListItem.Form.From(input["form"])),
                "listingRow" => Canon(ListItem.ListingRow(ListItem.Form.From(input))),
                "cleanShipping" => Canon(ListItem.CleanShipping(input)),
                "formFromRow" => Canon(ListItem.FormFromRow(input!["row"]!.AsObject(), input["reserve"] is { } r ? (double)r : null)),
                "isAbn" => ListItem.IsAbn(input is null ? "" : Js.String(input)) ? "true" : "false",
                "cleanAbn" => ListItem.CleanAbn(input is null ? "" : Js.String(input)),
                "stripImage" => Services.ImageMetadata.Strip(Convert.FromBase64String((string)input!)) is { } img
                    ? $"{img.Kind.ToString().ToLowerInvariant()}:{Convert.ToBase64String(img.Bytes)}" : null,
                "dateMs" => Js.NumberToString(Js.DateMs((string)input!)),
                "storeProblem" => Stores.StoreProblem(input!.AsObject()),
                "storeError" => Stores.StoreError((string?)input),
                "storePrice" => Js.NumberToString(Stores.StorePrice(input)),
                "storeSetup" => Js.NumberToString(Stores.StoreSetup(input)),
                "imageInfo" => Stores.ImageInfo(Convert.FromBase64String((string)input!)) is { } pic ? $"{pic.Kind}:{pic.Width}:{pic.Height}" : null,
                "safePath" => Words.SafePath((string?)input),
                "safePathBalance" => Words.SafePath((string?)input, "/account/balance"),
                _ => throw new InvalidOperationException(fn),
            };
            if (got != expect) wrong.Add($"{fn}({input?.ToJsonString()}) = {got ?? "null"}, website: {expect ?? "null"}");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    /// <summary>JSON in one canonical form: keys in order, numbers as numbers (4.10 is 4.1), so two answers compare by meaning.</summary>
    private static string Canon(JsonNode? n) => n switch
    {
        null => "null",
        JsonObject o => "{" + string.Join(",", o.OrderBy((kv) => kv.Key, StringComparer.Ordinal).Select((kv) => JsonSerializer.Serialize(kv.Key) + ":" + Canon(kv.Value))) + "}",
        JsonArray a => "[" + string.Join(",", a.Select(Canon)) + "]",
        JsonValue v when v.GetValueKind() == JsonValueKind.Number => Wording.Js.Double(v).ToString("R", System.Globalization.CultureInfo.InvariantCulture),
        _ => n.ToJsonString(),
    };
}
