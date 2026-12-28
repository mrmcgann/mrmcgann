using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Listings you might like by email (migration 135; src/lib/suggestEmails.ts, held to it by exported cases): its limits
/// and words from shared.json "suggestEmail" (api/tools/export-shared.mjs), never retyped here, and the email made from
/// suggest_email_pick()'s listings: its subject, its words around the cards, and the cards (each listing's page, photo,
/// title and line), which the outbox's sender shows after the first paragraph (OutboxWords.MailCards()).
/// </summary>
public static partial class SuggestEmailWords
{
    /// <summary>SUGGEST_EMAIL_LIMITS = suggest_email_limits().</summary>
    public sealed record Rules(int Items, int Least, int Fresh, int Active, int Weekday, int Hour, int Closing, int Keep);

    private sealed record Lists(Rules Limits, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["suggestEmail"] ?? throw new InvalidOperationException("shared.json has no suggestEmail: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's suggestEmail is empty");
    }

    public static Rules Limits => Shared.Limits;

    private static string Word(string key) => Shared.Words.TryGetValue(key, out var w) ? w : key;

    // fill(): "{first}" and the like, a blank it doesn't know left as it is
    private static string Fill(string t, Dictionary<string, string> v) => Blank().Replace(t, (m) => v.TryGetValue(m.Groups[1].Value, out var x) ? x : m.Value);

    // num(): a number, else 0; text(): a string, trimmed, else ""
    private static double Num(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.Number ? v.GetValue<double>() : 0;

    private static string Text(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? Js.Trim(v.GetValue<string>()) : "";

    // moneyAuto(): whole dollars, or dollars and cents when there are cents ("$9.50"), as each listing shows its price
    private static string MoneyAuto(double n) => ErrorWords.Money(n, double.IsNaN(n) || Js.Round(n * 100) % 100 != 0);

    private static bool Is(JsonNode? n, string value) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>() == value;

    // the first place, a business's (migration 148): marked sponsored
    private static bool Sponsored(JsonObject l) => l["sponsored"] is JsonValue v && v.GetValueKind() == JsonValueKind.True;

    /// <summary>suggestEmailTitle(): the first listing's title and how many more (never the business's in the first place,
    /// when there's another).</summary>
    public static string Title(IReadOnlyList<JsonObject> lots)
    {
        ArgumentNullException.ThrowIfNull(lots);
        var first = lots.Count > 0 ? Text((lots.FirstOrDefault((l) => !Sponsored(l)) ?? lots[0])["title"]) : "";
        var more = lots.Count - 1;
        return more > 0
            ? Fill(Word("title"), new Dictionary<string, string> { ["first"] = first, ["more"] = more.ToString(CultureInfo.InvariantCulture) })
            : Fill(Word("titleOne"), new Dictionary<string, string> { ["first"] = first });
    }

    /// <summary>suggestEmailLine(): where it is, then its price the way its listing sells it.</summary>
    public static string Line(JsonObject l)
    {
        ArgumentNullException.ThrowIfNull(l);
        var place = string.Join(", ", new[] { Text(l["suburb"]), Text(l["state"]) }.Where((x) => x.Length > 0));
        string[] price;
        if (Is(l["method"], "classified"))
        {
            var ask = Num(l["asking_price"]);
            if (ask == 0) ask = Num(l["start_price"]);
            var was = Num(l["was_price"]);
            // none: its price is on application (migration 164)
            price = [ask <= 0 ? PriceWays.OnApplication : $"asking price {MoneyAuto(ask)}{(l["near_offer"] is JsonValue no && no.GetValueKind() == JsonValueKind.True ? " or near offer" : "")}{(was > ask ? $" (was {MoneyAuto(was)})" : "")}"];
        }
        else if (Is(l["method"], "buynow"))
        {
            price = [$"Buy Now {MoneyAuto(Num(l["buy_now_price"]))}{(Num(l["quantity"]) > 1 ? " each" : "")}"];
        }
        else
        {
            var ends = Text(l["ends_at"]);
            var state = Text(l["state"]);
            price =
            [
                $"{(Num(l["bid_count"]) > 0 ? "current bid" : "starting price")} {MoneyAuto(Math.Max(Num(l["current_bid"]), Num(l["start_price"])))}",
                Num(l["buy_now_price"]) > 0 ? $"Buy Now {MoneyAuto(Num(l["buy_now_price"]))}" : "",
                ends.Length > 0 ? $"closes {Plans.CloseLabel(DateTimeOffset.Parse(ends, CultureInfo.InvariantCulture), state.Length > 0 ? state : null)}" : "",
            ];
        }
        return string.Join(" · ", new[] { place }.Concat(price).Where((x) => x.Length > 0));
    }

    /// <summary>suggestEmailBody(): what they are, that nobody paid to be in it (or that the first is a business's paid
    /// place, marked Sponsored), and why it came and how to stop it.</summary>
    public static string Body(IReadOnlyList<JsonObject>? lots = null) =>
        string.Join("\n\n", Word("lede"), lots?.Any(Sponsored) == true ? Word("sponsored") : Word("paid"), Word("why"));

    /// <summary>suggestEmailCards(): each listing's page, its photo (only an https address), its title and its line, the
    /// first place marked Sponsored.</summary>
    public static JsonArray Cards(IReadOnlyList<JsonObject> lots)
    {
        ArgumentNullException.ThrowIfNull(lots);
        return new JsonArray([.. lots.Select((l) =>
        {
            var card = new JsonObject
            {
                ["href"] = $"/lot/{Js.String(l["id"])}",
                ["img"] = l["photo"] is JsonValue p && p.GetValueKind() == JsonValueKind.String && Photo().IsMatch(p.GetValue<string>()) ? p.GetValue<string>() : null,
                ["title"] = Text(l["title"]),
                ["line"] = Line(l),
            };
            if (Sponsored(l)) card["tag"] = Word("tag");
            return (JsonNode?)card;
        })]);
    }

    [GeneratedRegex(@"\{(\w+)\}")]
    private static partial Regex Blank();

    // the website's pattern, with JavaScript's meaning
    private static readonly Regex PhotoRx = JsRegex.Create("^https:\\/\\/[^\\s\"'<>\\\\]+$");

    private static Regex Photo() => PhotoRx;
}
