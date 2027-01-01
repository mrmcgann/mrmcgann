using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>The website's other words, said the same by the API (words.cases.json, from api/tools/export-words.mjs).</summary>
public sealed class WordsTests
{
    private static readonly JsonObject Exported = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "words.cases.json")))!.AsObject();

    [Fact]
    public void TheApiRunsWithAustralianFormats()
    {
        // the API's own runtime settings (these tests run under their own): never invariant, or en-AU isn't there and
        // every word with a date or an amount in it fails, a 500 for the member (the image has ICU: Dockerfile)
        var config = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Tyrebiter.Api.runtimeconfig.json")))!;
        var props = config["runtimeOptions"]?["configProperties"] as JsonObject ?? [];
        Assert.NotEqual(true, (bool?)props["System.Globalization.Invariant"]);
        Assert.NotEqual(true, (bool?)props["System.Globalization.PredefinedCulturesOnly"]);
        Assert.Equal("en-AU", System.Globalization.CultureInfo.GetCultureInfo("en-AU").Name);
    }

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
            var expect = Clock.Contains(fn) ? (c["expect"] is JsonValue ev && ev.GetValueKind() == JsonValueKind.String ? (string)ev! : c["expect"] is null ? null : Canon(c["expect"]))
                : fn is "appConfig" or "listingRow" or "cleanShipping" or "formFromRow" or "classifySource" or "pageOf" or "referralTarget" or "outboxMail"
                or "columnLines" or "paperWrap" or "listingFeeInvoice" or "storeInvoice" or "accountInvoice" or "adjustmentNote" or "bookingFor" or "serviceInvoice" or "estimateChoices" or "courierOption" or "reportSections" or "monthReport" or "reportPaper" or "parseQuery" or "gstReceipt" or "suggest" or "editLocks" or "joinProblems" or "auditDetail" or "cleanSetting" or "healthSettings" or "askMessages" or "sensitiveFiles"
                or "banNotice" or "memberChange" or "creatorInput" or "creatorMember" or "creatorPaidNotice" or "banner" or "leadPatch" or "reportNotice"
                or "partnerInput" or "correctionInput" or "legal" or "creatorLink" or "listingEstimate" or "searchChips" or "givePlan" or "campaignInput" or "photoSearch"
                or "suggestEmailCards" or "offerSums" or "financeView" or "specialView" or "describeFacts" or "describeTagLabels" or "discoverEmailCards" or "readTitle" ? Canon(c["expect"]) : (string?)c["expect"];
            string? got = fn switch
            {
                "memberNameProblem" => Words.MemberNameProblem((string?)input),
                "commentProblem" => Words.CommentProblem((string?)input),
                "feedbackAsk" => Words.FeedbackAsk((string)input!),
                "watchNote" => Words.WatchNote((string)input!),
                "describe" => Words.Describe(input!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!)),
                "searchHeading" => Words.SearchHeading(input!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!)),
                "searchChips" => Canon(new JsonArray([.. Words.SearchChips(input!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!))
                    .Select((c) => (JsonNode?)new JsonArray(c.Key, c.Label))])),
                "dateLong" => Words.DateLong(input is null ? null : DateTimeOffset.Parse((string)input!, System.Globalization.CultureInfo.InvariantCulture)),
                "buyerWonDirectLine" => Words.BuyerWonDirectLine((string)input!["title"]!, (double)input["price"]!,
                    input["due"] is { } due ? DateTimeOffset.Parse((string)due!, System.Globalization.CultureInfo.InvariantCulture) : null,
                    (string?)input["delivery"], (double?)input["shipping"], (bool)input["arrange"]!),
                "buyerBoughtDirectLine" => Words.BuyerBoughtDirectLine((string)input!["title"]!, (int)input["quantity"]!, (double)input["price"]!,
                    input["due"] is { } bdue ? DateTimeOffset.Parse((string)bdue!, System.Globalization.CultureInfo.InvariantCulture) : null,
                    (string?)input["delivery"], (double?)input["shipping"], (bool)input["arrange"]!),
                "appConfig" => Canon(Services.AppConfig.Build(input!["settings"]!.AsObject(), new Services.AppEnv(
                    (string)input["env"]!["siteUrl"]!, (string)input["env"]!["phone"]!, (string)input["env"]!["supportEmail"]!, (string)input["env"]!["legalName"]!,
                    (string)input["env"]!["abn"]!, (bool)input["env"]!["testMode"]!, (bool)input["env"]!["stripe"]!, (bool)input["env"]!["sms"]!,
                    (string?)input["env"]!["iosStore"], (string?)input["env"]!["androidStore"], (string?)input["env"]!["status"], (bool?)input["env"]!["photo"] ?? false,
                    (bool?)input["env"]!["describe"] ?? false, (bool?)input["env"]!["background"]?["on"] ?? false, (bool?)input["env"]!["background"]?["owing"] ?? false,
                    (double?)input["env"]!["vehicle"]?["check"], (double?)input["env"]!["vehicle"]?["report"], (bool?)input["env"]!["vehicle"]?["inspections"] ?? false, (bool?)input["env"]!["vehicle"]?["mechanics"] ?? false,
                    (bool?)input["env"]!["value"]?["on"] ?? false, (bool?)input["env"]!["value"]?["shown"] ?? false, (bool?)input["env"]!["value"]?["plates"] ?? false,
                    (bool?)input["env"]!["couriers"] ?? false,
                    (bool?)input["env"]!["reading"] ?? false, input["env"]!["showroom"]?.DeepClone() as JsonObject))),
                "legal" => Canon(Legal.Doc((string)input!["doc"]!, Services.AppConfig.Overlay(input["settings"]!.AsObject()), new Legal.Site(
                    (string?)input["site"]!["legalName"], (string?)input["site"]!["abn"], (string?)input["site"]!["phone"], (string?)input["site"]!["email"],
                    (string?)input["site"]!["siteUrl"], (string?)input["site"]!["signin"], (bool?)input["site"]!["whatsApp"] ?? false, (bool?)input["site"]!["background"] ?? false,
                    (bool?)input["site"]!["fuel"] ?? false, (bool?)input["site"]!["reports"] ?? false, (bool?)input["site"]!["inspections"] ?? false, (bool?)input["site"]!["mechanics"] ?? false,
                    (bool?)input["site"]!["value"] ?? false, (bool?)input["site"]!["plates"] ?? false, (bool?)input["site"]!["couriers"] ?? false,
                    (bool?)input["site"]!["reading"] ?? false, (bool?)input["site"]!["showroom"] ?? false))),
                "cleanPlan" => Plans.Clean(input).ToJson().ToJsonString(),
                "planName" => Plans.Name(input),
                "optionsProblem" => Plans.OptionsProblem(input!.AsObject()),
                "bandLabel" => Plans.BandLabel((int)input!["band"]!, input["selling"]),
                "planFromMeta" => Plans.FromMeta((string?)input)?.ToJson().ToJsonString() ?? "null",
                "stepProblem" => ListItem.StepProblem((string)input!["step"]!, ListItem.Form.From(input["form"]), Js.Truthy(input["business"]), Js.Truthy(input["identity"]),
                    (input["ways"] as JsonArray)?.Select((w) => (string)w!).ToArray()),
                "sameVehicle" => Background.SameVehicle((string)input!["category"]!, (string?)input["make"], input["year"], (string?)input["record"]!["make"], input["record"]!["year"]) ? "true" : "false",
                "recordIs" => Background.RecordIs(input!["year"], (string?)input["make"], (string?)input["model"]),
                "cleanPlate" => Background.CleanPlate((string)input!), "cleanVin" => Background.CleanVin((string)input!),
                "stoppedLine" => Background.StoppedLine((string)input!["side"]!, input["news"]!.AsArray().Select((x) => (string)x!)),
                "excludesRights" => ListItem.ExcludesRights((string?)input) ? "true" : "false",
                "listingWordsProblem" => ListItem.ListingWordsProblem((string?)input!["title"], (string?)input["subtitle"], (string?)input["description"], (bool)input["business"]!),
                "listingRow" => Canon(ListItem.ListingRow(ListItem.Form.From(input))),
                "cleanShipping" => Canon(ListItem.CleanShipping(input)),
                "formFromRow" => Canon(ListItem.FormFromRow(input!["row"]!.AsObject(), input["reserve"] is { } r ? (double)r : null)),
                "isAbn" => ListItem.IsAbn(input is null ? "" : Js.String(input)) ? "true" : "false",
                "cleanAbn" => ListItem.CleanAbn(input is null ? "" : Js.String(input)),
                "youtubeId" => ListingVideo.YouTubeId((string?)input),
                "shopDomain" => Shops.ShopifyDomain((string?)input),
                "wooAddress" => Shops.WooAddress((string?)input),
                "phoneShown" => Words.PhoneShown((string)input!),
                "phoneTel" => Words.PhoneTel((string)input!),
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
                "scrubSql" => ErrorTrack.ScrubSql(input is null ? null : Js.String(input)),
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
                "referralTarget" => Canon(ReferralJson((string)input!["template"]!, (string)input["query"]!, input["listing"] as JsonObject)),
                "bookingFor" => Canon(new JsonArray([.. PartnerWords.For(input!["partners"]!.AsArray(), (string)input["kind"]!, (string?)input["state"], (string?)input["category"]).Select((p) => (JsonNode?)(string)p["slug"]!)])),
                "consentText" => PartnerWords.ConsentText(input!["partner"]!.AsObject(), (bool)input["withVehicle"]!),
                "creatorLink" => Canon(CreatorLinkJson((string)input!["code"]!, (string?)input["to"])),
                "listingEstimate" => Canon(Finance.ListingEstimate((double)input!["price"]!, input["partners"]!.AsArray(), input["settings"] as JsonObject, (bool)input["buyNow"]!)),
                // search by photo (register section 82): what Claude's answer becomes, and its words tidied
                "photoSearch" => Canon(Search.PhotoSearch.Find(input) is { } found
                    ? new JsonObject { ["f"] = FiltersJson(found.F), ["wider"] = new JsonArray([.. found.Wider.Select((w) => (JsonNode?)FiltersJson(w))]) }
                    : null),
                "photoWords" => Search.PhotoSearch.Words(input),
                // a category from a listing's title (register section 105)
                "readTitle" => Canon(TitleJson(Search.Reader.ReadTitle((string?)input!["title"], (int)input["year"]!))),
                // help writing a listing (register section 92): what's sent, what's picked, why it can't ask yet, and Claude's
                // answer tidied and checked as List an item checks a description
                "describeFacts" => Canon(new JsonArray([.. Describe.Facts(ListItem.Form.From(input)).Select((x) => (JsonNode?)new JsonArray(x.Label, x.Value))])),
                "describeTagLabels" => Canon(Describe.TagLabels((string)input!["category"]!, input["tags"]!.AsArray()) is { } labels
                    ? new JsonArray([.. labels.Select((x) => (JsonNode?)x)]) : null),
                "describeAsk" => Describe.Ask(ListItem.Form.From(input!["form"]), Describe.TagLabels((string?)input["form"]!["category"] ?? "", input["tags"]!.AsArray()) ?? [],
                    (string)input["notes"]!, ListItem.Form.From(input["form"]).S("description")),
                "describeProblem" => Describe.Problem(ListItem.Form.From(input!["form"]), input["tags"]!.AsArray(), (string)input["notes"]!),
                "describeClean" => Describe.Clean(input),
                "describeDraftProblem" => Describe.DraftProblem((string)input!["text"]!, (bool)input["business"]!),
                "sizedPhoto" => Photos.Sized((string?)input!["url"], (double)input["pixels"]!),
                "mailHtml" => OutboxWords.MailHtml(BusinessOf(input!["b"]!), (string)input["title"]!, (string)input["body"]!, (string?)input["link"], (string?)input["label"], (string?)input["footer"],
                    input["cards"] is JsonNode cards ? OutboxWords.MailCards(new JsonObject { ["cards"] = cards.DeepClone() }) : null),
                "suggestEmailLine" => SuggestEmailWords.Line(input!.AsObject()),
                "suggestEmailTitle" => SuggestEmailWords.Title([.. input!.AsArray().OfType<JsonObject>()]),
                "suggestEmailCards" => Canon(SuggestEmailWords.Cards([.. input!.AsArray().OfType<JsonObject>()])),
                "suggestEmailBody" => SuggestEmailWords.Body(input is JsonArray lots ? [.. lots.OfType<JsonObject>()] : null),
                "discoverEmailTitle" => PromotionWords.Title(input!.AsObject()),
                "discoverEmailBody" => PromotionWords.Body(input!.AsObject()),
                "discoverEmailCards" => Canon(PromotionWords.Cards(input!.AsObject())),
                "outboxMail" => Canon(MailJson(OutboxWords.MailFor(BusinessOf(input!["b"]!), RowOf(input["row"]!), Signer))),
                "outboxSms" => OutboxWords.SmsText(BusinessOf(input!["b"]!), RowOf(input["row"]!), Signer,
                    input["replies"] is JsonValue replies && replies.GetValueKind() == System.Text.Json.JsonValueKind.True),
                "personClicked" => Traffic.PersonClicked((string?)input!["ua"], input["purposes"]!.AsArray().Select((x) => (string?)x)) ? "true" : "false",
                "isNoise" => ErrorTrack.IsNoise((string?)input!["name"], (string?)input["message"], (string?)input["stack"], (string)input["source"]!) ? "true" : "false",
                "storeProblem" => Stores.StoreProblem(input!.AsObject()),
                "makeFor" => DealerMakes.For((string)input!["category"]!, (string)input["make"]!),
                "storeError" => Stores.StoreError((string?)input),
                "storePrice" => Js.NumberToString(Stores.StorePrice(input)),
                "promoSizeOk" => Stores.PromoSizeOk((long)input![0]!, (long)input[1]!) ? "true" : "false",
                "storeStatsBody" => StoreStats.Body(input!["stats"] as JsonObject, (string)input["month"]!),
                "storeStatsTitle" => StoreStats.Title((string)input!),
                "statsMonthFor" => StoreStats.MonthFor(DateTimeOffset.Parse((string)input!, System.Globalization.CultureInfo.InvariantCulture)),
                "statsMonthName" => StoreStats.MonthName((string)input!),
                "storeSetup" => Js.NumberToString(Stores.StoreSetup(input)),
                "imageInfo" => Stores.ImageInfo(Convert.FromBase64String((string)input!)) is { } pic ? $"{pic.Kind}:{pic.Width}:{pic.Height}" : null,
                "auditDetail" => Canon(AdminWords.AuditDetail(input)),
                "auditTarget" => AdminWords.AuditTarget(input),
                "topupReceived" => Js.NumberToString(AdminActions.TopupReceived(input)),
                "adjustAmount" => Js.NumberToString(AdminActions.AdjustAmount(input)),
                "topupProblem" => AdminActions.TopupProblem((string)input!),
                "withdrawalProblem" => AdminActions.WithdrawalProblem((string)input!),
                "adjustProblem" => AdminActions.AdjustProblem((string)input!),
                "topupNote" => AdminActions.TopupNote(input),
                "memberEmail" => AdminActions.MemberEmail(input),
                "likeExact" => AdminActions.LikeExact((string)input!),
                "banNote" => AdminActions.BanNote(input),
                "banNotice" => AdminActions.BanNotice((string)input!) is var (bt, bb) ? Canon(new JsonObject { ["title"] = bt, ["body"] = bb }) : null,
                "memberChange" => AdminActions.MemberChange(input) is var (unban, suspend, role, idStatus)
                    ? Canon(new JsonObject { ["unban"] = unban, ["suspend"] = suspend, ["role"] = role, ["idStatus"] = idStatus }) : null,
                "creatorInput" => AdminActions.CreatorInput(input) is var (cv, ce) ? Canon(ce is not null ? new JsonObject { ["error"] = ce } : new JsonObject { ["value"] = cv }) : null,
                "creatorMember" => AdminActions.CreatorMember(input) is var (mm, me, merr)
                    ? Canon(mm is not null ? new JsonObject { ["member"] = mm } : me is not null ? new JsonObject { ["email"] = me } : new JsonObject { ["error"] = merr }) : null,
                "creatorPaidNotice" => AdminActions.CreatorPaidNotice(input) is var (pt, pb, pd) ? Canon(new JsonObject { ["title"] = pt, ["body"] = pb, ["dedupe"] = pd }) : null,
                "banner" => AdminActions.BannerInput(input) is var bi
                    ? Canon(new JsonObject { ["input"] = bi.ToJson(), ["problem"] = AdminActions.BannerProblem(bi), ["save"] = AdminActions.BannerSave(input, bi) }) : null,
                "campaignInput" => Canon(AdminActions.CampaignInput(input)),
                "adImageProblem" => AdminActions.AdImageProblem((string?)input!["size"], input["bytes"] is null ? null : (long)input["bytes"]!,
                    input["info"] is JsonObject pic ? new Stores.Picture((string)pic["kind"]!, (long)pic["width"]!, (long)pic["height"]!) : null,
                    read: input["info"] is not JsonValue unread || (string?)unread != "unread"),
                "leadPatch" => AdminActions.LeadPatch(input) is var (lv, le) ? Canon(le is not null ? new JsonObject { ["error"] = le } : new JsonObject { ["value"] = lv }) : null,
                "reportNotice" => AdminActions.ReportNotice(input!["lot"], (string)input["url"]!) is var (rt, rb) ? Canon(new JsonObject { ["title"] = rt, ["body"] = rb }) : null,
                "stripGif" => AdminActions.StripGif(Convert.FromBase64String((string)input!)) is { } gif ? Convert.ToBase64String(gif) : null,
                "partnerInput" => AdminActions.PartnerInput(input) is var (pv, pe)
                    ? Canon(pe is not null ? new JsonObject { ["error"] = pe } : new JsonObject { ["id"] = pv!.Id, ["row"] = pv.Row.DeepClone(), ["priv"] = pv.Priv.DeepClone() }) : null,
                "partnerProblem" => AdminActions.PartnerProblem((string)input!),
                "listingNumber" => AdminActions.ListingNumber(input) is { } ln ? ln.ToString(System.Globalization.CultureInfo.InvariantCulture) : "null",
                "staffReason" => AdminActions.StaffReason(input, "reason"),
                "withdrawnNote" => AdminActions.WithdrawnNote(input),
                "refundedNote" => AdminActions.RefundedNote(input),
                "feeRefundNote" => AdminActions.FeeRefundNote(input),
                "correctedNote" => AdminActions.CorrectedNote(input),
                "givePlan" => Canon(AdminActions.GivePlan(input)),
                "givenNote" => AdminActions.GivenNote(input),
                "bidsRemovedNote" => AdminActions.BidsRemovedNote(input),
                "extendedNote" => AdminActions.ExtendedNote(input),
                "correctionInput" => AdminActions.CorrectionInput(input!["lot"]!.AsObject(), input["b"]) is var (crow, cnote, cchanged, cerr)
                    ? Canon(cerr is not null ? new JsonObject { ["error"] = cerr }
                        : new JsonObject { ["row"] = crow, ["note"] = cnote, ["changed"] = new JsonArray([.. cchanged!.Select((x) => (JsonNode)x)]) }) : null,
                "toCsv" => Csv.ToCsv(input!["head"]!.AsArray(), input["rows"]!.AsArray().Select((r) => (IEnumerable<JsonNode?>)r!.AsArray())),
                "cleanSetting" => Canon(AdminWords.CleanSetting(input!["key"], input["value"]) is var (value, error) && error is not null
                    ? new JsonObject { ["error"] = error } : new JsonObject { ["value"] = value?.DeepClone() }),
                "runMessage" => AdminWords.RunMessage((double)input!["bad"]!, (double)input["watch"]!),
                "errorStatusMessage" => AdminWords.ErrorStatusMessage((string?)input),
                "clockRunMessage" => AdminWords.ClockRunMessage((double)input![0]!, (double)input[1]!, (double)input[2]!, (double)input[3]!),
                "retryMessage" => AdminWords.RetryMessage((double)input!),
                "letGoMessage" => AdminWords.LetGoMessage((double)input!),
                "healthSettings" => Canon(AdminWords.HealthSettings(input!["current"], input["b"]!.AsObject())),
                "askSystem" => AskWords.SystemPrompt((string)input!["host"]!, (string)input["now"]!, (bool)input["github"]!, input["errorId"] is { } eid ? (long)eid : null, (string?)input["checkKey"]),
                "stepText" => AskWords.StepText((string)input!["name"]!, input["input"]),
                "askMessages" => AskWords.Messages(input) is { } said ? Canon(new JsonArray([.. said.Select((m) => (JsonNode)new JsonObject { ["role"] = m.Role, ["content"] = m.Content })])) : "null",
                "cutText" => AskWords.CutText((string)input!["text"]!, (int)input["max"]!),
                "capText" => AskWords.CapText((string)input!["text"]!, (int)input["max"]!),
                "asData" => ClaudeBrief.AsData((string?)input, 40),
                "errorFacts" => ClaudeBrief.ErrorFacts(input!["e"]!.AsObject(), (bool)input["publicRepo"]!, (string?)input["host"]),
                "checkFacts" => ClaudeBrief.CheckFacts(input!["c"]!.AsObject(), (bool)input["publicRepo"]!),
                "issueTitle" => ClaudeBrief.IssueTitle((string)input!["task"]!, input["e"] as JsonObject, input["c"] as JsonObject, (bool)input["publicRepo"]!),
                "issueBody" => ClaudeBrief.IssueBody((string)input!["task"]!, input["error"] as JsonObject, input["check"] as JsonObject, (long)input["fixId"]!, (string)input["siteUrl"]!,
                    (bool)input["publicRepo"]!, (string?)input["host"]),
                "replyBody" => ClaudeBrief.ReplyBody((string)input!),
                "fillWords" => AuthWords.Fill((string)input!["text"]!, input["values"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!)),
                "sensitiveFiles" => Canon(new JsonArray([.. ClaudeBrief.SensitiveFiles(input!.AsArray().Select((x) => (string)x!)).Select((x) => (JsonNode)x)])),
                "readablePath" => ClaudeBrief.ReadablePath((string)input!) ? "true" : "false",
                "emailOk" => AuthWords.EmailOk((string)input!) ? "true" : "false",
                "cleanEmail" => AuthWords.CleanEmail(input),
                "codeDigits" => AuthWords.CodeDigits(input),
                "cleanCode" => AuthWords.CleanCode(input),
                "joinProblems" => Canon(AuthWords.JoinProblems(AuthWords.JoinForm.From(input?["email"], input?["password"], input?["creator"], input?["terms"]))),
                "fillAuth" => AuthWords.Fill((string)input!["text"]!, input["values"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (string)kv.Value!)),
                "twoStepQr" => AuthWords.TwoStepQr((string)input!),
                "safePath" => Words.SafePath((string?)input),
                "safePathBalance" => Words.SafePath((string?)input, "/account/balance"),
                "parseQuery" => Canon(ReadJson(Search.Reader.Parse((string?)input))),
                "editState" => ListItem.EditState(input!["lot"]!.AsObject(), (double)input["now"]!),
                "editLocks" => Canon(new JsonArray([.. ListItem.EditLocks(input!["lot"]!.AsObject(), (double)input["now"]!).Select((x) => (JsonNode?)x)])),
                "editProblem" => ListItem.EditProblem(ListItem.Form.From(input!["before"]), ListItem.Form.From(input["after"]),
                    [.. input["locks"]!.AsArray().Select((x) => (string)x!)]),
                "suggest" => Canon(new JsonArray([.. Search.Reader.Suggest((string?)input!["text"], (bool)input["counts"]! ? Exported["someCounts"]!.AsObject() : null, (int)input["limit"]!)
                    .Select((x) => (JsonNode?)x.ToJson())])),
                "weekTag" => NewsletterWords.WeekTag(DateTimeOffset.Parse((string)input!, System.Globalization.CultureInfo.InvariantCulture)),
                "closeLabel" => Plans.CloseLabel(DateTimeOffset.Parse((string)input!["when"]!, System.Globalization.CultureInfo.InvariantCulture), (string?)input["state"]),
                "newsletterTitle" => NewsletterWords.Title((int)input!),
                "newsletterBody" => NewsletterWords.Body([.. input!["fresh"]!.AsArray().OfType<JsonObject>()], [.. input["ending"]!.AsArray().OfType<JsonObject>()], (string)input["siteUrl"]!),
                "paperWidth" => Js.NumberToString(Paper.WidthOf((string)input!["text"]!, (double)input["size"]!, (bool)input["bold"]!)),
                "paperSafe" => Paper.Safe(input is null ? null : Js.String(input)),
                "paperDay" => Paper.Day((string?)input),
                "aud" => Paper.Aud(input),
                "columnLines" => Canon(new JsonArray([.. Paper.ColumnLines(input!["items"]!.AsArray().Select((x) => x is null ? null : Js.String(x)), (double)input["width"]!)
                    .Select((x) => (JsonNode?)x)])),
                "paperWrap" => Canon(PaperJson(Wrapped((string)input!["text"]!, (double)input["width"]!, (double)input["size"]!))),
                "listingFeeInvoice" => Canon(InvoiceJson(Invoices.ListingFee(input!["fee"]!.AsObject(), input["who"] as JsonObject, (long)input["earlier"]!, PaperBusinessOf(input["b"]!)))),
                "gstReceipt" => Canon(InvoiceJson(Invoices.GstReceipt(input!["r"]!.AsObject(), PaperBusinessOf(input["b"]!)))),
                "storeInvoice" => Canon(InvoiceJson(Invoices.Store(input!["pay"]!.AsObject(), input["who"] as JsonObject, PaperBusinessOf(input["b"]!)))),
                "accountInvoice" => Canon(InvoiceJson(Invoices.Account(input!["doc"]!.AsObject(), input["bank"] as JsonObject, PaperBusinessOf(input["b"]!)))),
                // what's bought on its own, and a vehicle history report in words and on paper (migrations 159 and 160)
                "serviceInvoice" => Canon(InvoiceJson(Invoices.Service(input!["d"]!.AsObject(), PaperBusinessOf(input["b"]!)))),
                "estimateChoices" => Canon(CourierWords.Choices(input!["states"]!.AsArray())),
                "estimateTime" => CourierWords.EstimateTime((int?)input!["from"], (int?)input["to"]),
                "courierOption" => Canon(CourierWords.Option(input!.AsObject())),
                "offerSums" => Canon(JsonSerializer.SerializeToNode(ListingOffers.Work(input!["o"]!.AsObject(), (double)input["price"]!), JsonSerializerOptions.Web)),
                "financeView" => Canon(ListingOffers.Loan(input!["o"]!.AsObject(), ListingOffers.Work(input["o"]!.AsObject(), (double)input["price"]!), input["c"]!.AsObject())),
                "specialView" => Canon(ListingOffers.Special(input!["o"]!.AsObject(), input["c"]!.AsObject())),
                "offerPictureOk" => ListingOffers.PictureOk((int)input!["w"]!, (int)input["h"]!) ? "true" : "false",
                "reportSections" => Canon(new JsonObject
                {
                    ["sections"] = VehicleReport.Json(VehicleReport.Sections(input!["r"] as JsonObject, (string?)input["at"], input["said"] as JsonObject)), ["foot"] = VehicleReport.Foot((string?)input["at"]),
                }),
                "monthReport" => Canon(MonthEnd.Json(MonthEnd.Report(input!.AsObject()))),
                "bookMoney" => $"{MonthEnd.Money((double)input!)}|{MonthEnd.Side((double)input!)}|{MonthEnd.Change((double)input!, 5)}",
                "monthWords" => string.Join('|', MonthEnd.Day((string)input!["to"]!), MonthEnd.Period((string)input["from"]!, (string)input["to"]!), MonthEnd.Step((string)input["m"]!, -1), MonthEnd.Step((string)input["m"]!, 1)),
                "reportPaper" => Canon(InvoiceJson(Invoices.Report((string)input!["r"]!["ref"]!, (string)input["r"]!["what"]!, (string)input["r"]!["at"]!, input["r"]!["content"]!.AsObject(), PaperBusinessOf(input["b"]!), input["r"]!["said"] as JsonObject))),
                "adjustmentNote" => Canon(InvoiceJson(Invoices.AdjustmentNote(input!["n"]!.AsObject(), PaperBusinessOf(input["b"]!)))),
                "chargeLine" => Billing.ChargeLine(input as JsonObject),
                "methodWords" => $"{Billing.MethodWords((string?)input!["payBy"], (string?)input["brand"], (string?)input["last4"])}|{Billing.MethodLabel((string?)input["payBy"], (string?)input["brand"], (string?)input["last4"])}",
                "billingDate" => Billing.Date((string?)input!["day"], (bool)input["weekday"]!),
                _ => Clock.Contains(fn) ? ClockCase(fn, input) : throw new InvalidOperationException(fn),
            };
            if (got != expect) wrong.Add($"{fn}({input?.ToJsonString()}) = {got ?? "null"}, website: {expect ?? "null"}");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    // the clock's last jobs (api/tools/clock-cases.mjs): SEO, the numbers, insights and the briefing, Site health, Claude Code
    private static readonly HashSet<string> Clock = ["toFixed", "lotIssues", "pageIssues", "gscRows", "expectedCtr", "kpiValues", "fmtValue", "change", "breakdown",
        "moverInsights", "opsWords", "marketOpsWords", "growthWords", "seoWords", "safeTerm", "headlineLines", "briefing", "evaluate", "ago", "directAlert",
        "parseClaudeComment", "claudeComments", "fixState"];

    private static JsonArray Array<T>(IEnumerable<T> items, Func<T, JsonNode?> json) => new([.. items.Select(json)]);

    private static double? NumberOrNull(JsonNode? n) => n is null ? null : n is JsonValue v && v.GetValueKind() == JsonValueKind.String
        ? (string)v! switch { "NaN" => double.NaN, "Infinity" => double.PositiveInfinity, var x => Js.StringToNumber(x) } : Js.Number(n);

    private static Insight InsightOf(JsonNode n) => new((string)n["key"]!, (string)n["severity"]!, (string)n["area"]!, (string)n["title"]!, (string)n["body"]!,
        (string?)n["action"], (string?)n["link"], n["data"] as JsonObject);

    private static ClaudeComment? CommentOf(JsonNode? n) => n is null ? null : new((string)n["state"]!, (string?)n["branch"], (string)n["summary"]!, (string)n["at"]!);

    private static string? ClockCase(string fn, JsonNode? input)
    {
        switch (fn)
        {
            case "toFixed": return Js.ToFixed((double)input!["v"]!, (int)input["d"]!);
            case "lotIssues": return Canon(Array(SeoChecks.LotIssues(input!["lot"]!.AsObject(), (bool)input["market"]!), (i) => i.ToJson()));
            case "pageIssues":
            {
                var res = input!["res"]!;
                var page = new PageFetch((int)res["status"]!, (double)res["ms"]!, (string)res["html"]!, (int)res["bytes"]!);
                return Canon(Array(SeoChecks.PageIssues((string)input["path"]!, page, (bool)input["expect"]!["indexable"]!, (bool)input["expect"]!["structured"]!), (i) => i.ToJson()));
            }
            case "gscRows": return Canon(Array(SeoChecks.GscRows(input as JsonArray), (r) => r.ToJson()));
            case "expectedCtr": return Js.NumberToString(SeoChecks.ExpectedCtr((double)input!));
            case "kpiValues":
            {
                var t = Totals.From(input);
                var keys = Metrics.Kpis.Keys.Concat(Metrics.MarketKpis.Keys).Distinct(StringComparer.Ordinal).Append("nonsense");
                return Canon(new JsonObject(keys.Select((k) => KeyValuePair.Create(k, Metrics.KpiValue(k, t) is { } v ? (JsonNode?)Js.NumberToString(v) : null))));
            }
            case "fmtValue": return Metrics.FmtValue(NumberOrNull(input!["v"]), (string)input["fmt"]!);
            case "change": return Metrics.Change(NumberOrNull(input!["now"]), NumberOrNull(input["before"])) is { } moved ? Js.NumberToString(moved) : null;
            case "breakdown":
                return Canon(Array(Metrics.Breakdown(Totals.From(input!["t"]), (string)input["metric"]!, (string)input["prefix"]!, (bool)input["latest"]!),
                    (x) => new JsonArray(x.Label, x.Value)));
            case "moverInsights": return Canon(Array(InsightWords.MoverInsights(Totals.From(input!["week"]), Totals.From(input["base"]), (bool)input["market"]!), (i) => i.ToJson()));
            case "opsWords":
            {
                var o = input!.AsObject();
                static List<double> Nums(JsonNode? a) => a!.AsArray().Select((x) => Js.Number(x)).ToList();
                var facts = new OpsFacts(Nums(o["overdue"]), Js.Number(o["failed"]), Js.Number(o["appraisals"]), Js.Number(o["questions"]), Js.Number(o["transfers"]), Nums(o["payouts"]),
                    Js.Number(o["claims"]), Js.Number(o["referrals"]), Js.Number(o["sent"]), Js.Number(o["bad"]),
                    o["ending"]!.AsArray().Select((e) => ((long)e!["id"]!, (string)e["title"]!)).ToList(),
                    o["views"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Js.Number(kv.Value)), Js.Number(o["passedLeft"]));
                return Canon(Array(InsightWords.OpsWords(facts), (i) => i.ToJson()));
            }
            case "marketOpsWords":
            {
                var o = input!.AsObject();
                var facts = new MarketOpsFacts(o["cashouts"]!.AsArray().Select((x) => Js.Number(x)).ToList(), Js.Number(o["topups"]), Js.Number(o["problems"]), Js.Number(o["problemsWaiting"]),
                    Js.Number(o["reports"]), Js.Number(o["feedback"]), Js.Number(o["feedbackDue"]), Js.Number(o["stores"]), Js.Number(o["licences"]), Js.Number(o["messages"]), Js.Number(o["sent"]), Js.Number(o["bad"]),
                    o["ending"]!.AsArray().Select((e) => ((long)e!["id"]!, (string)e["title"]!)).ToList(), o["views"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Js.Number(kv.Value)));
                return Canon(Array(InsightWords.MarketOpsWords(facts), (i) => i.ToJson()));
            }
            case "growthWords":
            {
                var zero = input!["zero"]!.AsArray().Select((z) => ((string)z![0]!, Js.Number(z[1]))).ToList();
                var gap = input["gap"]!.AsArray().Select((g) => new ReserveGap(Js.Number(g!["lots"]), Js.Number(g["avg_gap"]), (string)g["category"]!)).ToList();
                return Canon(Array(InsightWords.GrowthWords(Totals.From(input["month"]), Totals.From(input["week"]), zero, gap, (bool)input["market"]!), (i) => i.ToJson()));
            }
            case "seoWords":
            {
                var opp = input!["opp"]!.AsArray().Select((x) => new SeoOpportunity((string)x!["query"]!, (string)x["page"]!, Js.Number(x["impressions"]), Js.Number(x["clicks"]),
                    Js.Number(x["position"]), Js.Number(x["ctr"]))).ToList();
                return Canon(Array(InsightWords.SeoWords(Js.Number(input["act"]), Js.Number(input["watch"]), opp), (i) => i.ToJson()));
            }
            case "safeTerm": return InsightWords.SafeTerm((string)input!) ? "true" : "false";
            case "headlineLines":
                return Canon(Array(InsightWords.HeadlineLines(Totals.From(input!["now"]), Totals.From(input["before"]), (double)input["days"]!, 4, (bool)input["market"]!), (l) => l));
            case "briefing":
            {
                var kind = (string)input!["kind"]!;
                var lines = input["lines"]!.AsArray().Select((l) => (string)l!).ToList();
                var sorted = InsightWords.BySeverity(input["insights"]!.AsArray().Select((i) => InsightOf(i!)));
                return Canon(new JsonObject
                {
                    ["title"] = InsightWords.BriefingTitle(kind, lines), ["body"] = InsightWords.BriefingBody(kind, lines, sorted, (string?)input["ai"]),
                    ["prompt"] = InsightWords.SummaryPrompt(lines, sorted, (bool)input["market"]!), ["keys"] = Array(sorted, (i) => i.Key),
                });
            }
            case "evaluate":
            {
                var su = input!["setup"]!.AsObject();
                var setup = new HealthSetup((string?)su["host"], (bool)su["production"]!, (bool)su["testMode"]!, (string)su["siteUrl"]!, (string)su["stripe"]!, (bool)su["stripeWebhook"]!,
                    (bool)su["email"]!, (bool)su["sms"]!, (bool)su["smsVerify"]!, (bool)su["cronSecret"]!, (bool)su["linkSecret"]!,
                    su["business"] is JsonArray b ? b.Select((x) => (string)x!).ToList() : null, (string?)su["smsSender"], (string?)su["signIn"], su["watch"] is JsonValue wv && wv.GetValueKind() == System.Text.Json.JsonValueKind.True,
                    su["replies"] is JsonValue rpv && rpv.GetValueKind() is System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False
                        ? rpv.GetValueKind() == System.Text.Json.JsonValueKind.True : null,
                    su["cities"] is JsonObject cs ? new HealthCities((bool?)cs["two"] ?? false, (bool?)cs["copies"] ?? false, (bool?)cs["sealed"] ?? false, (bool?)cs["restores"] ?? false) : null);
                var clock = input["clock"]!;
                var opts = input["opts"]!.AsObject();
                var checks = HealthChecks.Evaluate(input["s"]!.AsObject(), setup, input["probe"] as JsonObject, new HealthClock((string)clock["day"]!, (int)clock["hour"]!, (int)clock["minute"]!),
                    opts["dbMs"] is { } db ? (double)db : null, opts["now"] is { } now ? (double)now : null, opts["dbSpeed"] as JsonObject);
                var (status, title) = HealthChecks.Overall(checks);
                return Canon(new JsonObject { ["checks"] = Array(checks, (x) => x.ToJson()), ["overall"] = new JsonObject { ["status"] = status, ["title"] = title } });
            }
            case "ago": return HealthChecks.Ago((double)input!);
            case "directAlert":
            {
                var (subject, text, html) = HealthChecks.DirectAlert((string)input!["reason"]!, (string)input["site"]!, (string?)input["host"]);
                return Canon(new JsonObject { ["subject"] = subject, ["text"] = text, ["html"] = html });
            }
            case "parseClaudeComment":
                try
                {
                    return Canon(new JsonObject { ["value"] = ClaudeProgress.Parse((string)input!["body"]!, (string)input["at"]!)?.ToJson() });
                }
                catch (FormatException)
                {
                    return Canon(new JsonObject { ["threw"] = "URIError" });
                }
            case "claudeComments":
                try
                {
                    return Canon(new JsonObject { ["value"] = Array(ClaudeProgress.Comments(input!["comments"]!.AsArray(), (string)input["bot"]!), (x) => x.ToJson()) });
                }
                catch (FormatException)
                {
                    return Canon(new JsonObject { ["threw"] = "URIError" });
                }
            case "fixState":
            {
                var pr = input!["pr"] is JsonObject p ? ((string)p["state"]!, (bool)p["merged"]!) : ((string, bool)?)null;
                return ClaudeProgress.FixState((bool)input["issueOpen"]!, CommentOf(input["latest"]), pr, (string?)input["repliedAt"]);
            }
            default: throw new InvalidOperationException(fn);
        }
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
    private static JsonObject ReferralJson(string template, string query, JsonObject? listing)
    {
        var pairs = WebUrl.FormParse(query);
        var (lot, source, target) = Links.ReferralTarget(template, (k) => pairs.Where((p) => p.Name == k).Select((p) => p.Value).FirstOrDefault((string?)null), listing);
        return new JsonObject { ["lot"] = lot is { } l ? JsonValue.Create(l) : null, ["source"] = source, ["target"] = target, ["href"] = WebUrl.Parse(target)?.Href };
    }

    /// <summary>A creator's link as /c/{code} reads it: the code cleaned, whether it's one, and the page it lands on.</summary>
    private static JsonObject CreatorLinkJson(string code, string? to)
    {
        var clean = Links.CleanCode(code);
        var ok = Links.IsCode(clean);
        var page = Words.SafePath(to, "/");
        return new JsonObject { ["clean"] = clean, ["ok"] = ok, ["path"] = ok ? Links.LandingPath(page, clean) : page };
    }

    private static Business BusinessOf(JsonNode b) =>
        new((string)b["siteUrl"]!, (string)b["legalName"]!, (string)b["abn"]!, (string)b["address"]!, (string)b["phone"]!);

    private static OutboxRow RowOf(JsonNode r) => new((long)r["id"]!, (string?)r["user_id"], (string)r["channel"]!, (string)r["to_addr"]!, (string)r["kind"]!,
        (string)r["title"]!, (string)r["body"]!, (string?)r["link"], r["meta"] as JsonObject);

    /// <summary>The made-up signer the website's cases use.</summary>
    private static string Signer(string payload) => "SIG." + string.Concat(payload.Where(char.IsAsciiLetterOrDigit));

    private static JsonObject MailJson(Mail m)
    {
        var o = new JsonObject { ["to"] = m.To, ["subject"] = m.Subject, ["text"] = m.Text, ["html"] = m.Html };
        if (m.FromName is not null) o["fromName"] = m.FromName;
        if (m.Headers is { } h) o["headers"] = new JsonObject(h.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value)));
        return o;
    }

    private static JsonObject PageJson(string path)
    {
        var (page, lot) = Traffic.PageOf(path);
        return new JsonObject { ["page"] = page, ["lotId"] = lot };
    }

    /// <summary>parseQuery()'s answer as the website's JSON.</summary>
    private static JsonObject ReadJson(Search.Reader.Parsed r) => new()
    {
        ["f"] = new JsonObject(r.F.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value))),
        ["parts"] = new JsonArray([.. r.Parts.Select((x) => (JsonNode?)x)]),
        ["rest"] = r.Rest,
    };

    private static JsonObject TitleJson(Search.Reader.TitleReading r) => new()
    {
        ["ideas"] = new JsonArray([.. r.Ideas.Select((x) => (JsonNode?)new JsonObject { ["category"] = x.Category, ["kind"] = x.Kind })]),
        ["year"] = r.Year, ["make"] = r.Make, ["model"] = r.Model,
    };

    private static PaperBusiness PaperBusinessOf(JsonNode b) =>
        new((string)b["legalName"]!, (string)b["abn"]!, (string)b["address"]!, (string)b["phone"]!, (string)b["supportEmail"]!);

    private static Paper Wrapped(string text, double width, double size)
    {
        var p = new Paper();
        p.Wrap(text, 50, width, size);
        return p;
    }

    private static JsonArray ColourJson(Colour c) => [c.R, c.G, c.B];

    /// <summary>A page as src/lib/paper.ts records it (where the next line goes, and every page's text and lines).</summary>
    private static JsonObject PaperJson(Paper p) => new()
    {
        ["y"] = p.Y,
        ["pages"] = new JsonArray([.. p.Pages.Select((ops) => (JsonNode)new JsonArray([.. ops.Select((op) => (JsonNode)(op switch
        {
            TextOp t => new JsonObject { ["op"] = "text", ["text"] = t.Text, ["x"] = t.X, ["y"] = t.Y, ["size"] = t.Size, ["bold"] = t.Bold, ["colour"] = ColourJson(t.Colour) },
            LineOp l => new JsonObject { ["op"] = "line", ["x1"] = l.X1, ["y1"] = l.Y1, ["x2"] = l.X2, ["y2"] = l.Y2, ["width"] = l.Width, ["colour"] = ColourJson(l.Colour) },
            _ => throw new InvalidOperationException(op.GetType().Name),
        }))]))]),
    };

    private static JsonObject InvoiceJson((Paper Paper, string Filename) r)
    {
        var o = PaperJson(r.Paper);
        o["filename"] = r.Filename;
        return o;
    }

    private static JsonObject FiltersJson(IReadOnlyDictionary<string, string> f) => new(f.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value)));

    private static string Canon(JsonNode? n) => n switch
    {
        null => "null",
        JsonObject o => "{" + string.Join(",", o.OrderBy((kv) => kv.Key, StringComparer.Ordinal).Select((kv) => JsonSerializer.Serialize(kv.Key) + ":" + Canon(kv.Value))) + "}",
        JsonArray a => "[" + string.Join(",", a.Select(Canon)) + "]",
        JsonValue v when v.GetValueKind() == JsonValueKind.Number => Wording.Js.Double(v).ToString("R", System.Globalization.CultureInfo.InvariantCulture),
        _ => n.ToJsonString(),
    };
}
