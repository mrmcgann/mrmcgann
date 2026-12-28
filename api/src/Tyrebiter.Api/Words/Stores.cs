using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Store pages (migration 49; src/lib/stores.ts): the checks before a store is saved, the store's own refusals in words,
/// the price by the month and the setup, and what a logo or banner picture is (imageInfo() in src/lib/ads.ts). Held to
/// the website's answers by exported cases (api/tools/export-words.mjs); the lists come from Search/shared.json.
/// </summary>
public static partial class Stores
{
    private sealed record Lists(string[] States, Dictionary<string, string> ImageExt, Dictionary<string, string> ImageMime, string[] Categories, PromoSize Promo,
        Dictionary<string, string> Words, Dictionary<string, int[][]> Postcodes, Dictionary<string, string[]> PostcodeAlso, Dictionary<string, string> Places);

    /// <summary>STORE_PROMO_SIZE: a banner's picture, at least this wide and between these many times as wide as it is tall.</summary>
    private sealed record PromoSize(long MinWidth, long MinRatio, long MaxRatio);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["stores"] ?? throw new InvalidOperationException("shared.json has no stores: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's stores is empty");
    }

    /// <summary>IMAGE_EXT and IMAGE_MIME: a picture's file ending and type.</summary>
    public static string ImageExt(string kind) => Shared.ImageExt[kind];

    public static string ImageMime(string kind) => Shared.ImageMime[kind];

    /// <summary>String(x || ""): nothing, or anything falsy, is "".</summary>
    private static string Or(JsonNode? v) => Js.Truthy(v) ? Js.String(v) : "";

    /// <summary>toLowerCase(), where it can end in plain letters: İ is "i" and a combining dot, as in JavaScript.</summary>
    public static string Lower(string s) => Js.Lower(s);

    /// <summary>STORE_PAGES_MAX, STORE_PAGE_TITLE_MAX, STORE_PAGE_BODY_MAX: a store's own pages (migration 65).</summary>
    public const int PagesMax = 5;
    private const int PageTitleMax = 40;
    private const int PageBodyMax = 3000;

    /// <summary>STORE_PROMOS_MAX, STORE_PROMO_ALT_MAX, STORE_PROMO_Q_MAX: a store's banners (migration 66).</summary>
    public const int PromosMax = 5;
    private const int PromoAltMax = 100;
    private const int PromoQMax = 40;

    /// <summary>promoSizeOk(): a banner's picture is at least 960 across and 3 to 5 times as wide as it is tall.</summary>
    public static bool PromoSizeOk(long width, long height) =>
        width >= Shared.Promo.MinWidth && width >= height * Shared.Promo.MinRatio && width <= height * Shared.Promo.MaxRatio;

    /// <summary>STORE_SERVER_WORDS: what the server says about a banner's picture (promoSize) and an unapproved store's payment (notApproved).</summary>
    public static string ServerWords(string key) => Shared.Words[key];

    /// <summary>A string as given, else "" (typeof x === "string" ? x : "").</summary>
    private static string Text(JsonNode? v) => v is JsonValue s && s.GetValueKind() == JsonValueKind.String ? s.GetValue<string>() : "";

    /// <summary>pagesProblem(): a store's pages as given (nothing given leaves them as they are), store_pages_clean()'s rules in its words.</summary>
    private static string? PagesProblem(JsonNode? pages)
    {
        if (!Js.Truthy(pages)) return null;
        if (pages is not JsonArray list) return "Your store's pages didn't come through, so try again.";
        if (list.Count > PagesMax) return $"A store has up to {PagesMax} pages.";
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var p in list)
        {
            var page = p as JsonObject;
            var title = Js.Trim(Text(page?["title"]));
            var body = Js.Trim(Text(page?["body"]));
            if (title.Length < 2 || title.Length > PageTitleMax) return "Each page's title is 2 to 40 characters.";
            if (body.Length == 0 || body.Length > PageBodyMax) return "Each page says something, in up to 3,000 characters.";
            if (ListItem.ExcludesRights(title) || ListItem.ExcludesRights(body)) return ListItem.StoreRights("page", title);
            if (!seen.Add(Lower(title))) return "Two of your pages have the same title.";
        }
        return null;
    }

    /// <summary>promosProblem(): a store's banners as given (nothing given leaves them as they are), store_promos_clean()'s rules in its words.</summary>
    private static string? PromosProblem(JsonNode? promos)
    {
        if (!Js.Truthy(promos)) return null;
        if (promos is not JsonArray list) return "Your banners didn't come through, so try again.";
        if (list.Count > PromosMax) return $"A store has up to {PromosMax} banners.";
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var p in list)
        {
            if (p is not JsonObject x) return "Your banners didn't come through, so try again.";
            var path = Text(x["path"]);
            if (!PromoPath().IsMatch(path)) return "Add the banner's picture again.";
            var alt = Js.Trim(Text(x["alt"]));
            if (alt.Length < 2 || alt.Length > PromoAltMax) return "Say what each banner says, in 2 to 100 characters.";
            if (Words.HasContactDetails(alt)) return "Put your phone number and website in their own boxes, not a banner's words.";
            if (ListItem.ExcludesRights(alt)) return ListItem.StoreRights("banner");
            var cat = Text(x["cat"]);
            var q = Js.Trim(Text(x["q"]));
            if (cat.Length > 0 && q.Length > 0) return "A banner takes buyers to a category or a search, not both.";
            if (cat.Length > 0 && !Shared.Categories.Contains(cat)) return "Choose one of the categories.";
            if (q.Length > 0 && (q.Length < 2 || q.Length > PromoQMax)) return "A banner's search is 2 to 40 characters.";
            if (q.Length > 0 && Words.HasContactDetails(q)) return "Put your phone number and website in their own boxes, not a banner's words.";
            if (!seen.Add(path)) return "Each banner is a different picture.";
        }
        return null;
    }

    /// <summary>storeProblem(): checks a store before it's saved (store_save() checks it again).</summary>
    public static string? StoreProblem(JsonObject f)
    {
        var slug = Lower(Js.Trim(Or(f["slug"])));
        if (!Slug().IsMatch(slug)) return "The web address is 3 to 40 lowercase letters, numbers or dashes.";
        if (KeptSlug().IsMatch(slug)) return "That web address is kept for Tyrebiter.";
        var name = Js.Trim(Or(f["name"]));
        if (name.Length < 2 || name.Length > 60) return "The store's name is 2 to 60 characters.";
        var tagline = Or(f["tagline"]);
        if (tagline.Length > 90) return "The tagline is up to 90 characters.";
        if (Words.HasContactDetails(tagline)) return "Put your phone number and website in their own boxes, not the tagline.";
        // a business's buyers' rights, whatever its store says (migration 114; store_rights_words())
        if (ListItem.ExcludesRights(tagline)) return ListItem.StoreRights("tagline");
        var about = Or(f["about"]);
        if (about.Length > 2000) return "About your business is up to 2,000 characters.";
        if (ListItem.ExcludesRights(about)) return ListItem.StoreRights("about");
        if (PagesProblem(f["pages"]) is { } pages) return pages;
        if (PromosProblem(f["promos"]) is { } promos) return promos;
        if (Js.Truthy(f["colour"]) && !Colour().IsMatch(Js.String(f["colour"]))) return "Choose a colour.";
        if (Js.Truthy(f["phone"]) && !Phone().IsMatch(Js.String(f["phone"]))) return "Check the phone number.";
        if (Js.Truthy(f["website"]) && !Website().IsMatch(Js.String(f["website"]))) return "The website starts with https://.";
        if (Js.Truthy(f["state"]) && !Shared.States.Contains(Js.String(f["state"]).ToUpperInvariant())) return "Choose the state.";
        // where it is (migration 110): the suburb in words, the street with its suburb and state, the postcode in its state
        var suburb = Spaced(f["suburb"]);
        var street = Spaced(f["street"]);
        var postcode = Words.JsSpaces(f["postcode"] is null ? "" : Js.String(f["postcode"])).Replace(" ", "", StringComparison.Ordinal);
        var hasState = Js.Truthy(f["state"]);
        if (suburb.Length > 0 && !Suburb().IsMatch(suburb)) return "Check the suburb: letters, spaces, apostrophes and dashes only.";
        if (street.Length > 0)
        {
            if (street.Length is < 3 or > 100) return "The street address is 3 to 100 characters.";
            if (Words.HasContactDetails(street)) return "Put your phone number and website in their own boxes, not the street address.";
            if (!Street().IsMatch(street)) return "Check the street address: letters, numbers, spaces and , . ' / & # - only.";
            if (suburb.Length == 0 || !hasState) return "Add the suburb and state with the street address.";
        }
        if (postcode.Length > 0)
        {
            if (!Postcode().IsMatch(postcode)) return "The postcode is 4 numbers.";
            if (!hasState) return "Choose the state with the postcode.";
            var state = Js.String(f["state"]).ToUpperInvariant();
            if (!PostcodeFits(postcode, state)) return $"That postcode isn't in {Shared.Places[state]}.";
        }
        if (Js.Trim(Or(f["dealer_licence"])).Length > 0 != Js.Trim(Or(f["dealer_licence_state"])).Length > 0)
            return "Give the licence number and the state that issued it, or neither.";
        return null;
    }

    /// <summary>A suburb, street address or postcode as store_save() takes it: JavaScript's spaces made single, then trimmed.</summary>
    private static string Spaced(JsonNode? v) => Js.Trim(Words.JsSpaces(v is null ? "" : Js.String(v)));

    /// <summary>STATE_PLACES: a state as a sentence says it ("the Northern Territory"), or nothing for one there isn't.</summary>
    public static string? StatePlace(string state) => Shared.Places.GetValueOrDefault(state);

    /// <summary>postcodeFits() = postcode_state_ok(): four numbers, in the state's ranges (Australia Post's) or one of the
    /// border postcodes it shares across a state line.</summary>
    public static bool PostcodeFits(string? postcode, string? state)
    {
        if (postcode is null || !Postcode().IsMatch(postcode)) return false;
        var st = Js.Trim(state ?? "").ToUpperInvariant();
        if (Shared.PostcodeAlso.TryGetValue(postcode, out var also) && also.Contains(st)) return true;
        var v = int.Parse(postcode, System.Globalization.CultureInfo.InvariantCulture);
        return Shared.Postcodes.TryGetValue(st, out var ranges) && ranges.Any((r) => v >= r[0] && v <= r[1]);
    }

    private static readonly Dictionary<string, string> ErrorWordsByCode = new()
    {
        ["not_signed_in"] = "Log in first.", ["account_suspended"] = "Your account is suspended. Call us.", ["slug_taken"] = "That web address is taken. Try another.",
        ["slug_fixed"] = "The web address can't change once the store has gone live.", ["store_suspended"] = "Your store is suspended. Call us to sort it out.",
    };

    /// <summary>storeError(): store_save()'s refusals in words ("code:the reason" says the reason).</summary>
    public static string StoreError(string? message)
    {
        var m = message ?? "";
        var code = Js.Trim(m.Split(':')[0]);
        if (ErrorWordsByCode.TryGetValue(code, out var words)) return words;
        var colon = m.IndexOf(':', StringComparison.Ordinal);
        var rest = colon < 0 ? "" : Js.Trim(m[(colon + 1)..]);
        return rest.Length > 0 ? char.ToUpperInvariant(rest[0]) + rest[1..] + "." : "That didn't work. Try again.";
    }

    /// <summary>storePrice(): a store by the month, GST included ($65 + GST unless the settings say otherwise).</summary>
    public static double StorePrice(JsonNode? selling) => Js.Number((selling as JsonObject)?["store_price"]) is var n && n > 0 ? n : 71.5;

    /// <summary>storeSetup(): the one-off setup, GST included ($327 + GST unless the settings say otherwise; 0 is none).</summary>
    public static double StoreSetup(JsonNode? selling)
    {
        var v = (selling as JsonObject)?["store_setup"];
        var n = v is null ? double.NaN : Js.Number(v);
        return n >= 0 && v is not null && !(v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>().Length == 0) ? n : 359.7;
    }

    /// <summary>A picture's kind and size, from its first bytes (never its name).</summary>
    public sealed record Picture(string Kind, long Width, long Height);

    private static bool Ascii(byte[] b, int at, string s)
    {
        if (at + s.Length > b.Length) return false;
        for (var i = 0; i < s.Length; i++)
            if (b[at + i] != s[i]) return false;
        return true;
    }

    private static int At(byte[] b, int i) => i < b.Length ? b[i] : 0;
    private static long Be16(byte[] b, int at) => (At(b, at) << 8) | At(b, at + 1);
    private static long Be32(byte[] b, int at) => ((long)At(b, at) << 24) + (At(b, at + 1) << 16) + (At(b, at + 2) << 8) + At(b, at + 3);
    private static long Le16(byte[] b, int at) => At(b, at) | (At(b, at + 1) << 8);
    private static long Le24(byte[] b, int at) => At(b, at) | (At(b, at + 1) << 8) | (At(b, at + 2) << 16);

    /// <summary>imageInfo(): PNG, GIF, WebP (lossy, lossless or extended) or JPEG, and its size; null for anything else.</summary>
    public static Picture? ImageInfo(byte[] b)
    {
        if (b.Length >= 24 && b[0] == 0x89 && Ascii(b, 1, "PNG") && Ascii(b, 12, "IHDR")) return new("png", Be32(b, 16), Be32(b, 20));
        if (b.Length >= 10 && (Ascii(b, 0, "GIF87a") || Ascii(b, 0, "GIF89a"))) return new("gif", Le16(b, 6), Le16(b, 8));
        if (b.Length >= 16 && Ascii(b, 0, "RIFF") && Ascii(b, 8, "WEBP"))
        {
            if (b.Length >= 30 && Ascii(b, 12, "VP8X")) return new("webp", Le24(b, 24) + 1, Le24(b, 27) + 1);
            if (b.Length >= 30 && Ascii(b, 12, "VP8 ") && b[23] == 0x9d && b[24] == 0x01 && b[25] == 0x2a) return new("webp", Le16(b, 26) & 0x3fff, Le16(b, 28) & 0x3fff);
            if (b.Length >= 25 && Ascii(b, 12, "VP8L") && b[20] == 0x2f)
                return new("webp", 1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)));
            return null;
        }
        if (b.Length >= 4 && b[0] == 0xff && b[1] == 0xd8)
        {
            var at = 2;
            while (at + 4 <= b.Length)
            {
                if (b[at] != 0xff) return null;
                var m = b[at + 1];
                if (m == 0xff) { at++; continue; }
                if (m == 0xd8 || m == 0x01 || (m >= 0xd0 && m <= 0xd7)) { at += 2; continue; }
                if (m == 0xd9 || m == 0xda) return null; // the picture starts (or ends) before its size was given
                var len = (int)Be16(b, at + 2);
                if (len < 2 || at + 2 + len > b.Length) return null;
                // start of frame: every SOF except the colour-table (C4), arithmetic (CC) and JPEG extension (C8) markers
                if (m >= 0xc0 && m <= 0xcf && m != 0xc4 && m != 0xc8 && m != 0xcc)
                    return at + 9 <= b.Length ? new("jpeg", Be16(b, at + 7), Be16(b, at + 5)) : null;
                at += 2 + len;
            }
        }
        return null;
    }

    [GeneratedRegex(@"^[a-z0-9][a-z0-9-]{2,39}\z")] private static partial Regex Slug();
    [GeneratedRegex("(tyrebiter|admin|staff|support|official|help)")] private static partial Regex KeptSlug();
    [GeneratedRegex(@"^#[0-9A-Fa-f]{6}\z")] private static partial Regex Colour();
    [GeneratedRegex(@"^[^/]+/promo-[0-9a-f-]{36}\.(jpg|png|webp)\z")] private static partial Regex PromoPath();
    [GeneratedRegex(@"^[0-9 +()]{8,20}\z")] private static partial Regex Phone();
    [GeneratedRegex(@"^[A-Za-z][A-Za-z '\u2019.-]{1,59}\z")] private static partial Regex Suburb();
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9 ,.'\u2019/&#-]*\z")] private static partial Regex Street();
    [GeneratedRegex(@"^[0-9]{4}\z")] private static partial Regex Postcode();
    [GeneratedRegex("^https://[^" + Words.JsSpace + "]{4,200}\\z")] private static partial Regex Website();
}
