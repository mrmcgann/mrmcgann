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
            var expect = fn is "appConfig" or "listingRow" or "cleanShipping" or "formFromRow" or "classifySource" or "pageOf" or "referralTarget" ? Canon(c["expect"]) : (string?)c["expect"];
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
                "hostOf" => Traffic.HostOf((string?)input),
                "classifySource" => Canon(SourceJson(input!.AsObject())),
                "deviceOf" => Traffic.DeviceOf((string)input!["ua"]!, (string?)input["app"]),
                "isBot" => Traffic.IsBot((string?)input) ? "true" : "false",
                "isAppAgent" => Traffic.IsAppAgent((string)input!) ? "true" : "false",
                "browserOf" => Traffic.BrowserOf((string)input!),
                "cleanPath" => Traffic.CleanPath(input?.DeepClone()),
                "pageOf" => Canon(PageJson((string)input!)),
                "ipKey" => Traffic.IpKey((string)input!),
                "regionOf" => Traffic.RegionOf((string?)input!["country"], (string?)input["region"]),
                "cleanQuery" => Traffic.CleanQuery(input?.DeepClone()),
                "scrub" => ErrorTrack.Scrub(input is null ? null : Js.String(input)),
                "scrub100" => ErrorTrack.Scrub(input is null ? null : Js.String(input), 100),
                "scrubStack" => ErrorTrack.ScrubStack((string?)input),
                "routeOf" => ErrorTrack.RouteOf((string?)input),
                "normalise" => ErrorTrack.Normalise((string)input!),
                "hash" => ErrorTrack.Hash((string)input!),
                "fingerprint" => ErrorTrack.Fingerprint((string)input!["source"]!, (string?)input["name"], (string)input["message"]!, (string?)input["route"]),
                "webUrl" => WebUrl.Parse((string?)input)?.Href,
                "webUrlBase" => WebUrl.Resolve((string?)input!["x"], (string)input["base"]!)?.Href,
                "adLinkOk" => Links.AdLinkOk((string)input!) ? "true" : "false",
                "withUtm" => Links.WithUtm((string)input!["link"]!, (string)input["spot"]!),
                "adTarget" => Links.AdTarget((string)input!["link"]!, (string?)input["spot"], (string)input["site"]!),
                "referralTarget" => Canon(ReferralJson((string)input!["template"]!, (string)input["query"]!)),
                "consentText" => PartnerWords.ConsentText(input!["partner"]!.AsObject(), (bool)input["withVehicle"]!),
                "personClicked" => Traffic.PersonClicked((string?)input!["ua"], input["purposes"]!.AsArray().Select((x) => (string?)x)) ? "true" : "false",
                "isNoise" => ErrorTrack.IsNoise((string?)input!["name"], (string?)input["message"], (string?)input["stack"], (string)input["source"]!) ? "true" : "false",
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
    /// <summary>classifySource()'s answer from a case's input, as the website's JSON.</summary>
    private static JsonObject SourceJson(JsonObject i)
    {
        var r = Traffic.ClassifySource(Js.Truthy(i["referrer"]) ? Js.String(i["referrer"]) : null, i["utmSource"], i["utmMedium"], i["utmCampaign"],
            (string?)i["ownHost"], Js.Truthy(i["app"]));
        return new JsonObject { ["source"] = r.Name, ["medium"] = r.Medium, ["campaign"] = r.Campaign, ["referrer"] = r.Referrer };
    }

    /// <summary>referralTarget()'s answer for a query, with the address new URL() makes of it.</summary>
    private static JsonObject ReferralJson(string template, string query)
    {
        var pairs = WebUrl.FormParse(query);
        var (lot, source, target) = Links.ReferralTarget(template, (k) => pairs.Where((p) => p.Name == k).Select((p) => p.Value).FirstOrDefault((string?)null));
        return new JsonObject { ["lot"] = lot is { } l ? JsonValue.Create(l) : null, ["source"] = source, ["target"] = target, ["href"] = WebUrl.Parse(target)?.Href };
    }

    private static JsonObject PageJson(string path)
    {
        var (page, lot) = Traffic.PageOf(path);
        return new JsonObject { ["page"] = page, ["lotId"] = lot };
    }

    private static string Canon(JsonNode? n) => n switch
    {
        null => "null",
        JsonObject o => "{" + string.Join(",", o.OrderBy((kv) => kv.Key, StringComparer.Ordinal).Select((kv) => JsonSerializer.Serialize(kv.Key) + ":" + Canon(kv.Value))) + "}",
        JsonArray a => "[" + string.Join(",", a.Select(Canon)) + "]",
        JsonValue v when v.GetValueKind() == JsonValueKind.Number => Wording.Js.Double(v).ToString("R", System.Globalization.CultureInfo.InvariantCulture),
        _ => n.ToJsonString(),
    };
}
