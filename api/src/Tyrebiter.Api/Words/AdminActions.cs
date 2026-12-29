using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The staff's everyday actions (src/lib/adminActions.ts, and the banner rules in src/lib/ads.ts): balances, members,
/// creators, ads and partner leads, their words through shared.json ("admin" "actions", "ads"), every rule held to the
/// website's by exported cases (api/tools/admin-cases.mjs).
/// </summary>
public static partial class AdminActions
{
    private static readonly JsonObject Actions = (JsonObject)AdminWords.Shared["actions"]!;
    private static readonly JsonObject Ads = LoadAds();
    private static readonly string[] LeadStatuses = Strings(Actions["leadStatuses"]);
    private static readonly string[] IdStatuses = Strings(Actions["idStatuses"]);
    private static readonly string[] Spots = Strings(Ads["spots"]);
    private static readonly string[] Checks = Strings(Ads["checks"]);
    private static readonly string[] NativeChecks = Strings(Ads["nativeChecks"]);
    private static readonly string[] VideoChecks = Strings(Ads["videoChecks"]);
    private static readonly Regex VideoPath = JsRegex.Create((string)Ads["videoPath"]!["source"]!);
    private static readonly string[] NativeFields = ["headline", "body", "cta", "name"];
    private static readonly Dictionary<string, long> NativeMax = Ads["nativeMax"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (long)kv.Value!, StringComparer.Ordinal);
    private static readonly Dictionary<string, long> NativeMin = Ads["nativeMin"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => (long)kv.Value!, StringComparer.Ordinal);
    private static readonly Regex Spaces = JsRegex.Create(@"\s+");
    private static readonly Dictionary<string, (long W, long H)> Sizes = Ads["sizes"]!.AsObject()
        .ToDictionary((kv) => kv.Key, (kv) => ((long)kv.Value!["w"]!, (long)kv.Value!["h"]!), StringComparer.Ordinal);
    private static readonly string[] SizeOrder = [.. Ads["sizes"]!.AsObject().Select((kv) => kv.Key)];
    private static readonly Dictionary<string, string[]> SpotSizes = Ads["spotSizes"]!.AsObject().ToDictionary((kv) => kv.Key, (kv) => Strings(kv.Value), StringComparer.Ordinal);
    private static readonly Regex ImagePath = JsRegex.Create((string)Ads["imagePath"]!["source"]!);
    private static readonly Regex Email = JsRegex.Create(@"^\S+@\S+\.\S+$");
    private static readonly Regex IsoDay = JsRegex.Create(@"^\d{4}-\d{2}-\d{2}$");
    private static readonly Regex MemberId = JsRegex.Create("^[0-9a-f-]{36}$", ignoreCase: true);

    /// <summary>AD_IMAGE_MAX: a banner image's most bytes.</summary>
    public static readonly long AdImageMax = (long)Ads["imageMax"]!;

    /// <summary>A large banner's video's limits (VIDEO_LIMITS, migration 146): Mp4.Check holds a file to them.</summary>
    public static readonly Services.Mp4.Limits VideoLimits = new(
        (double)Ads["videoLimits"]!["secondsMin"]!, (double)Ads["videoLimits"]!["secondsMax"]!, (int)Ads["videoLimits"]!["minWidth"]!, (int)Ads["videoLimits"]!["minHeight"]!,
        (int)Ads["videoLimits"]!["maxWidth"]!, (int)Ads["videoLimits"]!["maxHeight"]!, (int)Ads["videoLimits"]!["kbps"]!, (long)Ads["videoLimits"]!["bytes"]!);

    /// <summary>A video's refusal in words (AD_VIDEO_ERRORS).</summary>
    public static string VideoWord(string key) => (string)Ads["videoErrors"]![key]!;

    private static JsonObject LoadAds()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["ads"] as JsonObject ?? throw new InvalidOperationException("shared.json has no ads: run api/tools/export-shared.mjs");
    }

    private static string[] Strings(JsonNode? a) => [.. (a as JsonArray ?? []).Select((x) => (string)x!)];

    /// <summary>One of ACTION_WORDS.</summary>
    public static string Word(string key) => (string)Actions["words"]![key]!;

    private static string Fill(string key, params (string Key, string Value)[] values) =>
        AuthWords.Fill(Word(key), values.ToDictionary((x) => x.Key, (x) => x.Value, StringComparer.Ordinal));

    /// <summary>String(v || ""), cut without splitting a character (cutText).</summary>
    private static string Text(JsonNode? v, int max) => AskWords.CutText(Js.Truthy(v) ? Js.String(v) : "", max);

    /// <summary>String(v ?? "").</summary>
    private static string OrEmpty(JsonNode? v) => v is null ? "" : Js.String(v);

    private static bool IsTrue(JsonNode? v) => v is JsonValue j && j.GetValueKind() == JsonValueKind.True;

    private static string? Str(JsonNode? v) => v is JsonValue j && j.GetValueKind() == JsonValueKind.String ? j.GetValue<string>() : null;

    // ---- Balances ----

    /// <summary>topupReceived(): what arrived ("$51.25"), dollars and cents, anything else dropped.</summary>
    public static double TopupReceived(JsonNode? raw) => Js.Round(Js.StringToNumber(NotMoney().Replace(OrEmpty(raw), "")) * 100) / 100;

    /// <summary>adjustAmount(): a correction, plus or minus.</summary>
    public static double AdjustAmount(JsonNode? raw) => Js.Round(Js.StringToNumber(NotSignedMoney().Replace(OrEmpty(raw), "")) * 100) / 100;

    /// <summary>topupProblem(): what a refusal from admin_record_topup means (null: the general words).</summary>
    public static string? TopupProblem(string message) =>
        message.Contains("topup_not_found", StringComparison.Ordinal) ? Word("topupNotFound")
        : message.Contains("topup_closed", StringComparison.Ordinal) ? Word("topupClosed")
        : message.Contains("bank_ref_needed", StringComparison.Ordinal) ? Word("topupBankRef") : null;

    /// <summary>withdrawalProblem(): what a refusal from admin_withdrawal means.</summary>
    public static string? WithdrawalProblem(string message) =>
        message.Contains("bank_ref_needed", StringComparison.Ordinal) ? Word("withdrawalBankRef")
        : message.Contains("reason_needed", StringComparison.Ordinal) ? Word("withdrawalReason") : null;

    /// <summary>adjustProblem(): what a refusal from admin_balance_adjust means.</summary>
    public static string? AdjustProblem(string message) => message.Contains("reason_needed", StringComparison.Ordinal) ? Word("adjustReason") : null;

    /// <summary>topupNote(): what staff are told once a top-up is recorded.</summary>
    public static string TopupNote(JsonNode? r)
    {
        var o = r as JsonObject ?? [];
        if (Js.Truthy(o["already"])) return Word("topupAlready");
        var credited = Js.Number(o["credited"]);
        return Fill("topupRecorded", ("amount", ErrorWords.Money(double.IsNaN(credited) ? 0 : credited, true)),
            ("authenticated", Js.Truthy(o["authenticated"]) ? Word("topupAuthenticated") : ""));
    }

    /// <summary>memberEmail(): a member's email as staff typed it (null: it isn't one).</summary>
    public static string? MemberEmail(JsonNode? raw)
    {
        var e = Js.Lower(Js.Trim(Js.Truthy(raw) ? Js.String(raw) : ""));
        return Email.IsMatch(e) ? e : null;
    }

    /// <summary>likeExact(): for an exact ilike match, its wildcards (% and _) and backslashes read as themselves.</summary>
    public static string LikeExact(string s) => LikeMarks().Replace(s, (m) => "\\" + m.Value);

    // ---- Members ----

    /// <summary>banNote(): banned, and how many live listings their bids came off.</summary>
    public static string BanNote(JsonNode? removed)
    {
        var n = Js.Number(removed);
        if (double.IsNaN(n) || n == 0) return Word("banned");
        return Fill("bannedBids", ("count", $"{Js.NumberToString(n)} live auction{(n == 1 ? "" : "s")}"));
    }

    /// <summary>banNotice(): what a banned member is told.</summary>
    public static (string Title, string Body) BanNotice(string reason) => (Word("banTitle"), Fill("banBody", ("reason", reason)));

    /// <summary>memberChange(): a change from Admin → Members.</summary>
    public static (bool Unban, bool Suspend, string? Role, string? IdStatus) MemberChange(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        var suspended = b["suspended"] as JsonValue;
        var role = Str(b["role"]);
        var id = Str(b["idStatus"]);
        return (suspended?.GetValueKind() == JsonValueKind.False, suspended?.GetValueKind() == JsonValueKind.True,
            role is "admin" or "buyer" ? role : null, id is not null && IdStatuses.Contains(id) ? id : null);
    }

    // ---- Creators ----

    /// <summary>creatorInput(): a creator's details as admin_creator_save takes them, or what's wrong.</summary>
    public static (JsonObject? Value, string? Error) CreatorInput(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        var abn = ListItem.CleanAbn(OrEmpty(b["abn"]));
        if (abn.Length > 0 && !ListItem.IsAbn(abn)) return (null, Word("abnBad"));
        double? rate = b["rate"] is null || Str(b["rate"]) == "" ? null : Js.Number(b["rate"]);
        if (rate is { } r && !(r > 0 && r <= 1)) return (null, Word("rateBad"));
        string? S(string k, int max) => AskWords.CutText(Js.Trim(OrEmpty(b[k])), max) is { Length: > 0 } s ? s : null;
        var id = Str(b["creatorId"]);
        return (new JsonObject
        {
            ["id"] = string.IsNullOrEmpty(id) ? null : id, ["code"] = Js.Truthy(b["code"]) ? Js.String(b["code"]) : "", ["name"] = Text(b["name"], 120),
            ["handle"] = S("handle", 120), ["email"] = S("email", 200), ["abn"] = abn.Length > 0 ? abn : null, ["business"] = S("business", 160), ["gst"] = IsTrue(b["gst"]),
            ["noAbnStatement"] = IsTrue(b["noAbnStatement"]), ["rate"] = rate,
            ["signedOn"] = IsoDay.IsMatch(Js.Truthy(b["signedOn"]) ? Js.String(b["signedOn"]) : "") ? Js.String(b["signedOn"]) : null,
            ["version"] = S("version", 60), ["note"] = S("note", 1000),
        }, null);
    }

    /// <summary>creatorMember(): a member's id (from a list), or the email they joined with, or what's missing.</summary>
    public static (string? Member, string? Email, string? Error) CreatorMember(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        if (Str(b["member"]) is { } m && MemberId.IsMatch(m)) return (m, null, null);
        return MemberEmail(b["email"]) is { } email ? (null, email, null) : (null, null, Word("memberEmail"));
    }

    /// <summary>creatorPaidNotice(): what a creator is told once they're paid (admin_creator_pay's answer).</summary>
    public static (string Title, string Body, string Dedupe) CreatorPaidNotice(JsonNode? paid)
    {
        var p = paid as JsonObject ?? [];
        double Or0(JsonNode? n) => Js.Number(n) is var x && !double.IsNaN(x) ? x : 0;
        var withheld = Or0(p["withheld"]);
        var number = OrEmpty(p["number"]);
        return (Fill("creatorPaidTitle", ("amount", ErrorWords.Money(Or0(p["paid"]), true))),
            Fill("creatorPaidBody", ("number", number), ("withheld", withheld > 0 ? Fill("creatorWithheld", ("amount", ErrorWords.Money(withheld, true))) : "")),
            $"creator-paid:{number}");
    }

    // ---- Ads ----

    /// <summary>A native ad's words (nativeCopy(), migration 120): its headline, its line, its button and the name it shows.</summary>
    public sealed record NativeCopy(string Headline, string Body, string Cta, string Name)
    {
        public string Get(string key) => key switch { "headline" => Headline, "body" => Body, "cta" => Cta, _ => Name };

        public JsonObject ToJson() => new() { ["headline"] = Headline, ["body"] = Body, ["cta"] = Cta, ["name"] = Name };
    }

    /// <summary>nativeCopy(): a native ad's words as staff sent them, each on one line with its spaces tidied (null: none sent).</summary>
    public static NativeCopy? NativeInput(JsonNode? raw)
    {
        if (raw is not JsonObject o) return null;
        string Line(string key) => o[key] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Trim(Spaces.Replace(v.GetValue<string>(), " ")) : "";
        return new(Line("headline"), Line("body"), Line("cta"), Line("name"));
    }

    /// <summary>nativeLength(): how long a native ad's words are, in characters as people count them (code points).</summary>
    public static int NativeLength(string s) => s.EnumerateRunes().Count();

    /// <summary>nativeProblem(): what's wrong with a native ad's words (ad_native_clean()), in its words.</summary>
    public static string? NativeProblem(NativeCopy? n)
    {
        foreach (var k in NativeFields)
        {
            var len = NativeLength(n?.Get(k) ?? "");
            if (len < NativeMin[k] || len > NativeMax[k]) return (string)Ads["errors"]![$"ad_{(k == "name" ? "sponsor" : k)}"]!;
        }
        return null;
    }

    /// <summary>isNative(): a banner in the native spot.</summary>
    public static bool IsNative(IEnumerable<string> spots) => spots.Contains("native");

    /// <summary>A banner as staff sent it (bannerInput()): with a large banner's video (migration 146), its path, "" to take
    /// it off, or null when none was sent (it keeps what it has).</summary>
    public sealed record Banner(string Kind, string Name, string Advertiser, string Link, string Alt, IReadOnlyList<string> Spots,
        IReadOnlyList<KeyValuePair<string, string>> Images, string Starts, string Ends, bool Active, IReadOnlyList<string> Checks, NativeCopy? Native = null, string? Video = null)
    {
        public JsonObject ImagesJson()
        {
            var o = new JsonObject();
            foreach (var (k, v) in Images) o[k] = v;
            return o;
        }

        public JsonObject ToJson() => new()
        {
            ["kind"] = Kind, ["name"] = Name, ["advertiser"] = Advertiser, ["link"] = Link, ["alt"] = Alt, ["spots"] = new JsonArray([.. Spots.Select((x) => (JsonNode)x)]),
            ["images"] = ImagesJson(), ["starts"] = Starts, ["ends"] = Ends, ["active"] = Active, ["checks"] = new JsonArray([.. Checks.Select((x) => (JsonNode)x)]),
            ["native"] = Native?.ToJson(), ["video"] = Video,
        };
    }

    /// <summary>bannerInput(): a banner as staff sent it, tidied for the checks and admin_ad_save.</summary>
    public static Banner BannerInput(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        static List<string> List(JsonNode? n) => n is JsonArray a ? [.. a.Select(Js.String)] : [];
        var images = b["images"] is JsonObject o ? Js.Entries(o).Select((kv) => new KeyValuePair<string, string>(kv.Key, Js.String(kv.Value))).ToList() : [];
        return new(Js.Truthy(b["kind"]) ? Js.String(b["kind"]) : "", Text(b["name"], 120), Text(b["advertiser"], 120), Js.Trim(Js.Truthy(b["link"]) ? Js.String(b["link"]) : ""),
            Text(b["alt"], 200), List(b["spots"]), images, Js.Truthy(b["starts"]) ? Js.String(b["starts"]) : "", Js.Truthy(b["ends"]) ? Js.String(b["ends"]) : "",
            !(b["active"] is JsonValue a && a.GetValueKind() == JsonValueKind.False), List(b["checks"]), NativeInput(b["native"]),
            b["video"] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Trim(v.GetValue<string>()) : null);
    }

    /// <summary>isSize(): one of AD_SIZES.</summary>
    public static bool IsSize(string? size) => size is not null && Sizes.ContainsKey(size);

    /// <summary>sizeText(): "300 × 250".</summary>
    public static string SizeText(string size) => $"{Sizes[size].W} × {Sizes[size].H}";

    /// <summary>fitsSize(): exactly the size, or twice it.</summary>
    public static bool FitsSize(string size, long w, long h) => Sizes[size] is var s && ((w == s.W && h == s.H) || (w == s.W * 2 && h == s.H * 2));

    /// <summary>sizesFor(): every size the spots need, biggest first.</summary>
    public static List<string> SizesFor(IEnumerable<string> spots)
    {
        var need = spots.Where(Spots.Contains).SelectMany((s) => SpotSizes[s]).ToHashSet(StringComparer.Ordinal);
        return [.. SizeOrder.Where(need.Contains)];
    }

    /// <summary>bannerProblem(): what's wrong with a banner before it's saved.</summary>
    public static string? BannerProblem(Banner b)
    {
        string W(string code) => Ads["errors"]![code] is { } w ? (string)w! : code;
        if (b.Kind is not ("paid" or "ours")) return W("ad_kind");
        if (Js.Trim(b.Name).Length < 2) return W("ad_name");
        if (b.Kind == "paid" && Js.Trim(b.Advertiser).Length < 2) return W("ad_advertiser");
        if (!Links.AdLinkOk(Js.Trim(b.Link))) return W("ad_link");
        // a native ad's words are its own (its headline and line say what it says); a banner says it for screen readers
        var native = IsNative(b.Spots);
        var alt = Js.Trim(b.Alt).Length;
        if (!native && alt is < 3 or > 140) return W("ad_alt");
        var spots = b.Spots.Where(Spots.Contains).ToList();
        if (spots.Count == 0 || spots.Count != b.Spots.Count) return W("ad_spots");
        if (native && spots.Distinct(StringComparer.Ordinal).Count() > 1) return W("ad_alone");
        if (native && NativeProblem(b.Native) is { } words) return words;
        // a large banner's video (migration 146): in the large spot alone, one the API kept
        var video = !string.IsNullOrEmpty(b.Video);
        if (video && (spots.Count != 1 || spots[0] != "large")) return W("ad_video_alone");
        if (video && !VideoPath.IsMatch(b.Video!)) return W("ad_video");
        foreach (var size in SizesFor(spots))
            if (!ImagePath.IsMatch(b.Images.LastOrDefault((kv) => kv.Key == size).Value ?? "")) return ((string)Ads["imageNeeded"]!).Replace("{size}", SizeText(size), StringComparison.Ordinal);
        if (b.Ends.Length > 0 && b.Starts.Length > 0 && string.CompareOrdinal(b.Ends, b.Starts) < 0) return W("ad_dates");
        if (b.Active && !Checks.Concat(native ? NativeChecks : []).Concat(video ? VideoChecks : []).All(b.Checks.Contains)) return W("ad_checks");
        return null;
    }

    /// <summary>brisbaneStart() and brisbaneEnd(): a day entered in Brisbane as the moment it starts, or ends.</summary>
    public static string? BrisbaneStart(string d) => IsoDay.IsMatch(d) ? $"{d}T00:00:00+10:00" : null;

    public static string? BrisbaneEnd(string d) => IsoDay.IsMatch(d) ? $"{d}T23:59:59+10:00" : null;

    /// <summary>bannerSave(): admin_ad_save's arguments, with the campaign it's in (migration 118), a native ad's words (migration 120)
    /// and a large banner's video (migration 146).</summary>
    public static JsonObject BannerSave(JsonNode? raw, Banner input)
    {
        var b = raw as JsonObject ?? [];
        var id = Js.Id(Js.Number(b["bannerId"]));
        var campaign = Js.Id(Js.Number(b["campaignId"]));
        string? Or(string s) => s.Length > 0 ? s : null;
        var native = IsNative(input.Spots) ? input.Native : null;
        return new JsonObject
        {
            ["id"] = id is > 0 ? id : null, ["kind"] = input.Kind, ["name"] = input.Name, ["advertiser"] = Or(input.Advertiser), ["link"] = input.Link,
            ["alt"] = native is not null ? $"{native.Headline}: {native.Body}" : Js.Trim(input.Alt),
            ["spots"] = new JsonArray([.. input.Spots.Select((x) => (JsonNode)x)]), ["images"] = input.ImagesJson(), ["starts"] = BrisbaneStart(input.Starts), ["ends"] = BrisbaneEnd(input.Ends),
            ["active"] = input.Active, ["checks"] = new JsonArray([.. input.Checks.Select((x) => (JsonNode)x)]), ["deal"] = Or(Text(b["deal"], 500)), ["note"] = Or(Text(b["note"], 1000)),
            ["campaign"] = campaign is > 0 ? campaign : null, ["native"] = native?.ToJson(), ["video"] = input.Video,
        };
    }

    /// <summary>amount(): an amount as staff typed it ("$1,250.50", 1250.5), or null; the database checks the rest.</summary>
    private static double? Amount(JsonNode? v)
    {
        if (v is not JsonValue j) return null;
        if (j.GetValueKind() == JsonValueKind.Number)
        {
            var d = j.GetValue<double>();
            return double.IsFinite(d) ? d : null;
        }
        if (j.GetValueKind() != JsonValueKind.String) return null;
        var t = Js.Trim(j.GetValue<string>()).Replace("$", "", StringComparison.Ordinal).Replace(",", "", StringComparison.Ordinal);
        if (t.Length == 0) return null;
        var n = Js.StringToNumber(t);
        return double.IsFinite(n) ? n : null;
    }

    /// <summary>strings() in campaignInput(): the strings in a list, in order (anything else in it left out).</summary>
    private static JsonArray StringList(JsonNode? v) =>
        new([.. (v as JsonArray ?? []).Where((x) => x is JsonValue s && s.GetValueKind() == JsonValueKind.String).Select((x) => (JsonNode)x!.GetValue<string>())]);

    /// <summary>campaignInput(): a campaign as staff sent it ('ad-campaign-save'), tidied for admin_ad_campaign_save, which checks every part.</summary>
    public static JsonObject CampaignInput(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        var id = Js.Id(Js.Number(b["campaignId"]));
        var store = Js.Id(Js.Number(b["store"]));
        string? Or(string s) => s.Length > 0 ? s : null;
        string Str(string key) => Js.Truthy(b[key]) ? Js.String(b[key]) : "";
        return new JsonObject
        {
            ["id"] = id is > 0 ? id : null, ["name"] = Text(b["name"], 120), ["advertiser"] = Text(b["advertiser"], 120), ["contact"] = Or(Text(b["contact"], 120)),
            ["spot"] = Str("spot"), ["buy"] = Str("buy"), ["starts_on"] = Str("starts"), ["ends_on"] = Str("ends"), ["views"] = Amount(b["views"]), ["rate"] = Amount(b["rate"]),
            ["categories"] = StringList(b["categories"]), ["states"] = StringList(b["states"]), ["price_min"] = Amount(b["priceMin"]), ["price_max"] = Amount(b["priceMax"]),
            ["note"] = Or(Text(b["note"], 1000)),
            // Dealer Ads (migration 149): its business, its postcodes (a list, or typed with spaces, commas or
            // semicolons between them) and whether it goes to the members who looked at the business's listings
            ["store"] = store is > 0 ? store : null,
            ["postcodes"] = b["postcodes"] is JsonValue pv && pv.GetValueKind() == JsonValueKind.String
                ? new JsonArray([.. PostcodeSplit().Split(pv.GetValue<string>()).Where((x) => x.Length > 0).Select((x) => (JsonNode)x)])
                : StringList(b["postcodes"]),
            ["remarket"] = b["remarket"] is JsonValue rv && rv.GetValueKind() == JsonValueKind.True,
        };
    }

    [GeneratedRegex("[ \\t\\r\\n,;]+")]
    private static partial Regex PostcodeSplit();

    /// <summary>
    /// adImageProblem(): what's wrong with a banner image: the size it's for and its weight (before it's read), then its
    /// shape once read (read false: not read yet).
    /// </summary>
    public static string? AdImageProblem(string? size, long? bytes, Stores.Picture? info, bool read = true)
    {
        if (!IsSize(size) || bytes is not { } n) return Word("imageChoose");
        if (n > AdImageMax) return Fill("imageTooBig", ("kb", Js.NumberToString(Math.Ceiling(n / 1024.0))));
        if (!read) return null;
        if (info is null) return Word("imageKind");
        var want = Sizes[size!];
        return FitsSize(size!, info.Width, info.Height) ? null
            : Fill("imageSize", ("width", info.Width.ToString(CultureInfo.InvariantCulture)), ("height", info.Height.ToString(CultureInfo.InvariantCulture)),
                ("size", SizeText(size!)), ("double", $"{want.W * 2} × {want.H * 2}"));
    }

    // ---- Partner leads ----

    /// <summary>leadPatch(): the change to a lead as staff made it, or what's wrong with it.</summary>
    public static (JsonObject? Value, string? Error) LeadPatch(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        var patch = new JsonObject();
        if (Str(b["status"]) is { } status && LeadStatuses.Contains(status)) patch["status"] = status;
        // b.revenue !== undefined && b.revenue !== "": a JSON null is there (and isn't a number)
        if (b.TryGetPropertyValue("revenue", out var rv) && Str(rv) != "")
        {
            var r = Js.StringToNumber(Fees().Replace(Js.String(rv), ""));
            if (!double.IsFinite(r) || r < 0) return (null, Word("leadFee"));
            patch["revenue"] = r;
        }
        if (Str(b["note"]) is { } note) patch["admin_note"] = AskWords.CutText(note, 500);
        if (Str(b["report"]) is { Length: > 0 } report)
        {
            if (!report.StartsWith("https://", StringComparison.Ordinal)) return (null, Word("leadReport"));
            patch["report_url"] = report;
        }
        return (patch, null);
    }

    /// <summary>reportNotice(): what the member is told when a mobile inspection's report is added.</summary>
    public static (string Title, string Body) ReportNotice(JsonNode? lot, string url) => (Word("reportTitle"), Fill("reportBody", ("lot", OrEmpty(lot)), ("url", url)));

    // ---- A banner's GIF: only what draws it (stripGif()) ----

    private static bool Ascii(byte[] b, int at, string s)
    {
        if (at + s.Length > b.Length) return false;
        for (var i = 0; i < s.Length; i++) if (b[at + i] != s[i]) return false;
        return true;
    }

    /// <summary>stripGif(): its colours, frames, frame timings and looping; comments and other applications' data go. Null when it can't be read.</summary>
    public static byte[]? StripGif(byte[] b)
    {
        ArgumentNullException.ThrowIfNull(b);
        if (!(Ascii(b, 0, "GIF87a") || Ascii(b, 0, "GIF89a")) || b.Length < 13) return null;
        var parts = new List<(int From, int To)>();
        var packed = b[10];
        var at = 13 + ((packed & 0x80) != 0 ? 3 * (1 << ((packed & 7) + 1)) : 0);
        if (at > b.Length) return null;
        parts.Add((0, at));
        // the data sub-blocks after a block header: a length byte, that many bytes, ending with a 0
        int BlocksEnd(int from)
        {
            var p = from;
            while (p < b.Length)
            {
                var n = b[p];
                p += 1 + n;
                if (n == 0) return p;
            }
            return -1;
        }
        while (at < b.Length)
        {
            var t = b[at];
            if (t == 0x3b)
            {
                parts.Add((at, at + 1));
                using var o = new MemoryStream();
                foreach (var (from, to) in parts) o.Write(b, from, Math.Min(to, b.Length) - from);
                return o.ToArray();
            }
            if (t == 0x21)
            {
                if (at + 2 > b.Length) return null;
                var label = b[at + 1];
                var end = BlocksEnd(at + 2);
                if (end < 0) return null;
                var loop = label == 0xff && at + 2 < b.Length && b[at + 2] == 11 && (Ascii(b, at + 3, "NETSCAPE2.0") || Ascii(b, at + 3, "ANIMEXTS1.0"));
                if (label is 0xf9 or 0x01 || loop) parts.Add((at, end));
                at = end;
                continue;
            }
            if (t == 0x2c)
            {
                if (at + 10 > b.Length) return null;
                var p = b[at + 9];
                var head = at + 10 + ((p & 0x80) != 0 ? 3 * (1 << ((p & 7) + 1)) : 0) + 1;
                if (head > b.Length) return null;
                var end = BlocksEnd(head);
                if (end < 0) return null;
                parts.Add((at, end));
                at = end;
                continue;
            }
            return null;
        }
        return null;
    }

    // ---- Partners: what shows on the finance, insurance and warranty pages, and where leads go ----

    private static readonly JsonObject PartnerLists = (JsonObject)Actions["partners"]!;
    private static readonly string[] PartnerKinds = Strings(PartnerLists["kinds"]);
    private static readonly string[] PartnerTexts = Strings(PartnerLists["texts"]);
    private static readonly string[] PartnerNumbers = Strings(PartnerLists["numbers"]);
    private static readonly string[] PartnerWhole = ["min_term_months", "max_term_months", "sort"];
    private static readonly string[] PartnerLinks = ["pds_url", "tmd_url", "privacy_url", "referral_url"];
    private static readonly string[] LicensedKinds = ["finance", "insurance", "warranty"];
    private static readonly string[] PartnerStates = Strings(PartnerLists["states"]);
    private static readonly string[] PartnerCategories = Strings(PartnerLists["categories"]);
    private static readonly Regex PartnerSlug = JsRegex.Create("^[a-z0-9-]{2,40}$");
    private static readonly Regex LeadEmail = JsRegex.Create(@"^[^\s@]+@[^\s@]+\.[^\s@]+$");

    private static string PartnerLabel(string key) => (string)PartnerLists["labels"]![key]!;

    private static (string Key, string Label)[] PartnerFeatures(string kind) =>
        PartnerLists["features"]![kind] is JsonArray a ? [.. a.Select((x) => ((string)x![0]!, (string)x[1]!))] : [];

    /// <summary>chosen(): what was chosen from a list, once each and in the list's order (none sent: none); null when something isn't on it.</summary>
    private static JsonArray? Chosen(JsonNode? v, string[] list)
    {
        if (v is null || (v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0)) return [];
        if (v is not JsonArray a) return null;
        var given = a.Select((x) => x is null ? "null" : Js.String(x)).ToHashSet(StringComparer.Ordinal);
        return given.All(list.Contains) ? new JsonArray([.. list.Where(given.Contains).Select((x) => (JsonNode)x)]) : null;
    }

    /// <summary>A partner as staff saved it (partnerInput()): its id (none for a new one), the row and its private details.</summary>
    public sealed record PartnerSave(string? Id, JsonObject Row, JsonObject Priv);

    /// <summary>
    /// partnerInput(): a partner as staff saved it, or what's wrong: the credit and insurance rules first, numbers that are
    /// numbers (whole where they must be), only secure links, an insurer's and a warranty's own features.
    /// </summary>
    public static (PartnerSave? Value, string? Error) PartnerInput(JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        string S(string k) => Js.Trim(b[k] is null ? "" : Js.String(b[k]));
        var kind = b["kind"] is null ? "" : Js.String(b["kind"]);
        if (!PartnerKinds.Contains(kind)) return (null, Word("partnerKind"));
        var name = AskWords.CutText(S("name"), 120);
        var slug = S("slug");
        if (name.Length == 0 || !PartnerSlug.IsMatch(slug)) return (null, Word("partnerName"));
        var row = new JsonObject { ["kind"] = kind, ["name"] = name, ["slug"] = slug };
        foreach (var k in PartnerTexts)
            if (k is not ("name" or "slug")) row[k] = AskWords.CutText(S(k), 2000) is { Length: > 0 } t ? t : null;
        foreach (var k in PartnerNumbers)
        {
            var v = S(k);
            if (v.Length == 0) { row[k] = k == "sort" ? 0 : null; continue; }
            var n = Js.StringToNumber(v);
            if (!double.IsFinite(n)) return (null, Fill("partnerNumber", ("label", PartnerLabel(k))));
            if (PartnerWhole.Contains(k) && !(Math.Floor(n) == n && Math.Abs(n) <= 9007199254740991)) return (null, Fill("partnerWhole", ("label", PartnerLabel(k))));
            row[k] = n;
        }
        foreach (var k in PartnerLinks)
            if (Js.Truthy(row[k]) && !Js.String(row[k]).StartsWith("https://", StringComparison.Ordinal)) return (null, Fill("partnerLink", ("label", PartnerLabel(k))));
        if (kind == "finance" && row["rate_from"] is not null && row["comparison_rate"] is null) return (null, Word("partnerComparison"));
        if (row["comparison_rate"] is not null && !Js.Truthy(row["comparison_basis"])) return (null, Word("partnerBasis"));
        var active = IsTrue(b["active"]);
        row["active"] = active;
        row["sponsored"] = IsTrue(b["sponsored"]);
        row["accepts_leads"] = b["accepts_leads"] is not JsonValue a || a.GetValueKind() != JsonValueKind.False;
        row["sample"] = IsTrue(b["sample"]);
        if (active && LicensedKinds.Contains(kind) && !Js.Truthy(row["licence"])) return (null, Word(kind == "warranty" ? "partnerLicenceWarranty" : "partnerLicence"));
        if (active && !Js.Truthy(row["commission_note"])) return (null, Word("partnerCommission"));
        // booked on their own site (migration 160): where to, the states they work in and what they look at (none: all of them)
        if (kind is "inspection" or "mechanic")
        {
            if (active && !Js.Truthy(row["referral_url"])) return (null, Word("partnerSite"));
            if (Chosen(b["states"], PartnerStates) is not { } states) return (null, Word("partnerStates"));
            if (Chosen(b["categories"], PartnerCategories) is not { } categories) return (null, Word("partnerCategories"));
            row["states"] = states;
            row["categories"] = categories;
        }
        if (kind is "insurance" or "warranty" or "inspection")
        {
            var given = b["features"] as JsonObject ?? [];
            var features = new JsonObject();
            foreach (var (k, label) in PartnerFeatures(kind))
            {
                var v = Js.Trim(given[k] is null ? "" : Js.String(given[k]));
                if (v.Length == 0) continue;
                if (k == "excess_from")
                {
                    var n = Js.StringToNumber(v);
                    if (!double.IsFinite(n)) return (null, Fill("partnerNumber", ("label", label)));
                    features[k] = n;
                }
                else features[k] = AskWords.CutText(v, 200);
            }
            row["features"] = features;
        }
        var email = Js.Lower(S("lead_email"));
        if (email.Length > 0 && !LeadEmail.IsMatch(email)) return (null, Word("partnerEmail"));
        var id = Str(b["partnerId"]) is { Length: > 0 } pid ? pid : null;
        return (new PartnerSave(id, row, new JsonObject
        {
            ["lead_email"] = email.Length > 0 ? email : null,
            ["contact_name"] = AskWords.CutText(S("contact_name"), 120) is { Length: > 0 } c ? c : null,
            ["notes"] = AskWords.CutText(S("notes"), 2000) is { Length: > 0 } nt ? nt : null,
        }), null);
    }

    /// <summary>partnerProblem(): what a refusal from saving a partner means (null: the general words).</summary>
    public static string? PartnerProblem(string message) =>
        message.Contains("partners_slug_key", StringComparison.Ordinal) || message.Contains("duplicate key", StringComparison.Ordinal) ? Word("partnerSlugTaken") : null;

    // ---- The staff's tools for listings (migration 58): take one down, correct it on the seller's word, refund its fee ----

    /// <summary>listingNumber(): a listing's number as staff sent it (null: it isn't one).</summary>
    public static long? ListingNumber(JsonNode? raw) =>
        Js.Number((raw as JsonObject)?["lotId"]) is var n && Math.Floor(n) == n && n > 0 && n <= 9007199254740991 ? (long)n : null;

    /// <summary>staffReason(): why, as staff wrote it for the seller: at least a few words (null: not enough).</summary>
    public static string? StaffReason(JsonNode? raw, string key) =>
        AskWords.CutText(Js.Trim((raw as JsonObject)?[key] is { } v ? Js.String(v) : ""), 500) is { Length: >= 5 } r ? r : null;

    /// <summary>withdrawnNote(): what staff are told once a listing is taken down.</summary>
    public static string WithdrawnNote(JsonNode? r)
    {
        var n = (r as JsonObject)?["bidders"] is { } v ? Js.Number(v) : double.NaN;
        if (double.IsNaN(n)) n = 0;
        return Fill("withdrawn", ("bidders", n > 0 ? Fill("withdrawnBidders", ("count", $"{Js.NumberToString(n)} bidder{(n == 1 ? "" : "s")}")) : ""));
    }

    /// <summary>refundedNote(): what staff are told once a fee is refunded.</summary>
    public static string RefundedNote(JsonNode? amount)
    {
        var n = amount is null ? 0 : Js.Number(amount);
        return Fill("refunded", ("amount", ErrorWords.Money(double.IsNaN(n) ? 0 : n, true)));
    }

    /// <summary>feeRefundNote(): what staff are told once a fee's refund is made (migration 142), by how it went.</summary>
    public static string FeeRefundNote(JsonNode? raw)
    {
        var r = raw as JsonObject;
        var n = r?["amount"] is { } a ? Js.Number(a) : 0;
        var amount = ErrorWords.Money(double.IsNaN(n) ? 0 : n, true);
        string? Str(string k) => r?[k] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? (string)v! : null;
        if (Str("status") == "failed") return Fill("feeRefundFailed", ("why", Str("failure") is { Length: > 0 } why ? why : "it gave no reason"));
        if (Str("status") == "pending") return Fill("feeRefundPending", ("amount", amount));
        var where = Str("to") switch { "card" => Word("feeRefundToCard"), "account" => Word("feeRefundToAccount"), _ => Word("feeRefundToBalance") };
        return Fill("feeRefundDone", ("amount", amount), ("where", where));
    }

    /// <summary>givePlan(): the promotion staff chose to give, a package and extras, only the ones there are.</summary>
    public static JsonObject GivePlan(JsonNode? raw)
    {
        var b = raw as JsonObject;
        var pkg = b?["package"] is { } p && Js.String(p) is "basic" or "standard" or "premium" ? Js.String(p) : "basic";
        var extras = (b?["extras"] as JsonArray ?? []).Select((e) => e is null ? "null" : Js.String(e)).Where((e) => Plans.AllExtras.Contains(e))
            .Distinct().Order(StringComparer.Ordinal).Select((e) => (JsonNode?)JsonValue.Create(e)).ToArray();
        return new JsonObject { ["package"] = pkg, ["extras"] = new JsonArray(extras) };
    }

    /// <summary>givenNote(): what staff are told once a promotion is given (its plan in words).</summary>
    public static string GivenNote(JsonNode? r) =>
        Fill("given", ("plan", (r as JsonObject)?["name"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String && v.GetValue<string>() is { Length: > 0 } n ? n : Word("givenSomething")));

    /// <summary>bidsRemovedNote(): what staff are told once a bidder's bids are taken off the seller's live auctions (migration 99).</summary>
    public static string BidsRemovedNote(JsonNode? r)
    {
        var raw = Js.Number((r as JsonObject)?["removed"]);
        var n = double.IsFinite(raw) && raw > 0 ? Math.Truncate(raw) : 0;
        return n == 1 ? Word("bidsRemovedOne") : Fill("bidsRemoved", ("n", n.ToString(System.Globalization.CultureInfo.InvariantCulture)));
    }

    /// <summary>What staff are told once something's been done to a number of articles (migration 168): none, one or more, each in its own words.</summary>
    private static string Counted(string words, int n) => n switch { 0 => Word(words + "None"), 1 => Word(words + "One"), _ => Fill(words + "Many", ("n", n.ToString(System.Globalization.CultureInfo.InvariantCulture))) };

    public static string StartersNote(int added) => Counted("starters", added);

    public static string FeedEndedNote(int down) => Counted("feedEnded", down);

    public static string FeedReadNote(int read) => Counted("feedRead", read);

    /// <summary>extendedNote(): what staff are told once auctions' closes are moved later (admin_extend_closing()).</summary>
    public static string ExtendedNote(JsonNode? r)
    {
        var raw = Js.Number((r as JsonObject)?["listings"]);
        var n = double.IsFinite(raw) && raw > 0 ? Math.Truncate(raw) : 0;
        return n == 1 ? Word("extendedOne") : Fill("extended", ("n", n.ToString(System.Globalization.CultureInfo.InvariantCulture)));
    }

    /// <summary>correctedNote(): what staff are told once a listing is corrected.</summary>
    public static string CorrectedNote(JsonNode? r) =>
        Fill("corrected", ("extended", IsTrue((r as JsonObject)?["extended"]) ? Word("correctedExtended") : ""));

    private static readonly JsonObject Correctable = (JsonObject)Actions["correctable"]!;
    private static readonly Dictionary<string, string[]> Choices = new(StringComparer.Ordinal)
    {
        ["condition"] = ["", "new", "demo", "used"], ["lams"] = ["", "yes", "no"], ["registration"] = ["", "registered", "unregistered"],
    };

    /// <summary>
    /// correctionInput(): a correction to an open listing on the seller's word: the listing's details as they are (its
    /// lots row) with what staff changed, checked by List an item's own rules for its details, and only the columns that
    /// change. Or what's wrong.
    /// </summary>
    public static (JsonObject? Row, string? Note, List<string>? Changed, string? Error) CorrectionInput(JsonObject lot, JsonNode? raw)
    {
        var b = raw as JsonObject ?? [];
        var changes = b["changes"] as JsonObject ?? [];
        var before = ListItem.FormFromRow(lot);
        var after = (JsonObject)before.DeepClone();
        var changed = new List<string>();
        foreach (var (k, _) in Correctable)
        {
            if (!changes.TryGetPropertyValue(k, out var given) || Str(given) is not { } v) continue;
            if (Choices.TryGetValue(k, out var allowed) && !allowed.Contains(v)) return (null, null, null, Word("correctChoice"));
            if (v == Str(before[k])) continue;
            after[k] = v;
            changed.Add(k);
        }
        if (changed.Count == 0) return (null, null, null, Word("correctNothing"));
        var note = AskWords.CutText(Js.Trim(b["note"] is null ? "" : Js.String(b["note"])), 500);
        if (note.Length < 5) return (null, null, null, Word("correctNote"));
        var form = new ListItem.Form(after);
        // a business's listing keeps its buyers' rights (migration 112)
        if (ListItem.StepProblem("details", form, lot["seller_type"] is JsonValue st && st.GetValueKind() == JsonValueKind.String && st.GetValue<string>() == "business") is { } problem)
            return (null, null, null, problem);
        var full = ListItem.ListingRow(form);
        var row = new JsonObject();
        foreach (var k in changed)
            foreach (var col in Strings(Correctable[k])) row[col] = full[col]?.DeepClone();
        return (row, note, changed, null);
    }

    [GeneratedRegex("[^0-9.]")]
    private static partial Regex NotMoney();

    [GeneratedRegex("[^0-9.-]")]
    private static partial Regex NotSignedMoney();

    [GeneratedRegex(@"[\\%_]")]
    private static partial Regex LikeMarks();

    [GeneratedRegex("[$,]")]
    private static partial Regex Fees();
}
