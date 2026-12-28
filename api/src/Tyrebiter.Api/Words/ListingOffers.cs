using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Special offers and finance offers on a business's listings, as buyers see them (migration 163; src/lib/listingOffers.ts):
/// lot_listing_offers_shown() gives the figures, and these are their sums (offerSums()) and their words (specialView(),
/// financeView()), written once here for the website and both apps. The sentences come from the website
/// (Search/shared.json, "listingOffers"), and exported cases hold every one to its answers.
/// </summary>
public static partial class ListingOffers
{
    private static readonly JsonObject Shared = Load();
    private static readonly JsonObject View = (JsonObject)Shared["view"]!;
    private static readonly JsonObject Bases = (JsonObject)Shared["bases"]!;
    private static readonly JsonObject PictureSize = (JsonObject)Shared["picture"]!;

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["listingOffers"] as JsonObject ?? throw new InvalidOperationException("shared.json has no listingOffers: run api/tools/export-shared.mjs");
    }

    /// <summary>What a loan's comparison rate has to be read with (COMPARISON_WARNING: the regulations' own words, reg 99).</summary>
    private static string Warning => (string)Shared["warning"]!;

    /// <summary>What the API says of a picture that won't do.</summary>
    public static string PictureWord => (string)PictureSize["said"]!;

    /// <summary>offerPictureOk(): wide enough, and no taller than it's wide nor wider than three times its height.</summary>
    public static bool PictureOk(long width, long height) => width >= (int)PictureSize["width"]! && width >= height && width <= height * (int)PictureSize["times"]!;

    private static string W(string key) => (string)View[key]!;

    /// <summary>fillOfferWords(): the blanks filled ({store}, {day}…), any it isn't given left as they are.</summary>
    private static string Fill(string s, Dictionary<string, string> v) => Blank().Replace(s, (m) => v.TryGetValue(m.Groups[1].Value, out var x) ? x : m.Value);

    [GeneratedRegex("\\{([a-z]+)\\}")]
    private static partial Regex Blank();

    private static double N(JsonNode? v) => v is null ? 0 : Js.Number(v);
    private static string? S(JsonNode? v) => v is JsonValue x && x.GetValueKind() == System.Text.Json.JsonValueKind.String && x.GetValue<string>() is { Length: > 0 } s ? s : null;

    /// <summary>moneyAuto(): cents only when there are some.</summary>
    private static string MoneyAuto(double n) => ErrorWords.Money(n, Js.Round(n * 100) % 100 != 0);

    /// <summary>rateText(): up to two decimals, none it doesn't need.</summary>
    private static string Rate(double n) => Js.String(JsonValue.Create(Js.Round(n * 100) / 100));

    /// <summary>What a finance offer comes to on a price, as offerSums() works it out.</summary>
    public sealed record Sums(double Price, double Deposit, double Loan, double Final, double Weeks, double Weekly, double Total);

    /// <summary>
    /// offerSums(): the deposit, the loan (the rest, with the set-up fee added), the final payment (a share of the rest) and what's
    /// left repaid weekly with the monthly fee in it, rounded up to the dollar; in all, the deposit, every week and the final payment.
    /// </summary>
    public static Sums Work(JsonObject o, double price)
    {
        ArgumentNullException.ThrowIfNull(o);
        double term = N(o["term"]), setup = N(o["setup"]);
        var deposit = Math.Floor((price * N(o["deposit"]) / 100) + 0.5);
        var rest = price - deposit;
        var loan = Math.Floor(((rest + setup) * 100) + 0.5) / 100;
        var final = Math.Floor((rest * N(o["balloon"]) / 100) + 0.5);
        var weeks = Math.Floor((term / 12 * 52) + 0.5);
        var weekly = Math.Ceiling(Finance.Repayment(loan, N(o["rate"]), term, "weekly", final) + (N(o["monthly"]) * 12 / 52) - 1e-6);
        return new Sums(price, deposit, loan, final, weeks, weekly, deposit + (weekly * weeks) + final);
    }

    private static string Until(JsonNode? day, string? state) =>
        Fill(W("until"), new Dictionary<string, string> { ["day"] = CourierWords.Day(S(day)), ["city"] = Plans.ZoneCity(state) });

    private static JsonObject Pair(string label, string value) => new() { ["label"] = label, ["value"] = value };

    /// <summary>specialView(): a special offer as buyers see it. <paramref name="c"/> is what's beside it: { store, state, ask, on }.</summary>
    public static JsonObject Special(JsonObject o, JsonObject c)
    {
        ArgumentNullException.ThrowIfNull(o);
        ArgumentNullException.ThrowIfNull(c);
        var title = S(o["title"]) ?? "";
        return new JsonObject
        {
            ["tag"] = W("special"), ["title"] = title, ["subtitle"] = S(o["subtitle"]), ["see"] = W("see"), ["body"] = S(o["body"]) ?? "",
            ["until"] = Until(o["last_day"], S(c["state"])), ["foot"] = Fill(W("foot"), new Dictionary<string, string> { ["store"] = S(c["store"]) ?? "" }),
            ["link"] = S(o["link"]) is { } link ? new JsonObject { ["label"] = W("visit"), ["href"] = link } : null,
            ["ask"] = Js.Truthy(c["ask"]) ? new JsonObject { ["label"] = W("ask"), ["text"] = Fill(W("askText"), new Dictionary<string, string> { ["title"] = title }) } : null,
            ["picture"] = S(o["picture"]),
        };
    }

    /// <summary>financeView(): a finance offer as buyers see it, on a price.</summary>
    public static JsonObject Loan(JsonObject o, Sums s, JsonObject c)
    {
        ArgumentNullException.ThrowIfNull(o);
        ArgumentNullException.ThrowIfNull(s);
        ArgumentNullException.ThrowIfNull(c);
        var lender = o["lender"] as JsonObject ?? [];
        var basis = N(o["basis"]).ToString(CultureInfo.InvariantCulture);
        // a loan a consumer could take always has its comparison rate: the database keeps none without
        var consumer = !Js.Truthy(o["business_only"]) && o["comparison"] is not null && Bases.ContainsKey(basis);
        double setup = N(o["setup"]), monthly = N(o["monthly"]), term = N(o["term"]);
        var title = S(o["title"]) ?? "";
        var v = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["store"] = S(c["store"]) ?? "", ["lender"] = S(lender["name"]) ?? "", ["licence"] = S(lender["licence"]) ?? "", ["own"] = S(lender["own_no"]) ?? "",
            ["on"] = (string?)c["on"] switch { "asking" => W("onAsking"), "buy" => W("onBuy"), _ => W("onNow") }, ["price"] = ErrorWords.Money(s.Price),
            ["deposit"] = ErrorWords.Money(s.Deposit), ["pct"] = Js.String(JsonValue.Create(N(o["deposit"]))), ["setup"] = MoneyAuto(setup), ["monthly"] = MoneyAuto(monthly),
            ["loan"] = MoneyAuto(s.Loan), ["final"] = ErrorWords.Money(s.Final), ["week"] = ErrorWords.Money(s.Weekly), ["total"] = ErrorWords.Money(s.Total),
            ["years"] = term == 12 ? W("year") : Fill(W("years"), new Dictionary<string, string> { ["n"] = Js.String(JsonValue.Create(term / 12)) }), ["rate"] = Rate(N(o["rate"])),
            ["basis"] = consumer ? (string)Bases[basis]!["words"]! : "", ["secured"] = Js.Truthy(o["secured"]) ? W("secured") : W("unsecured"),
        };
        string Put(string key) => Fill(W(key), v);
        string With(string key, params (string Key, string Value)[] more)
        {
            var all = new Dictionary<string, string>(v, StringComparer.Ordinal);
            foreach (var (k, x) in more) all[k] = x;
            return Fill(W(key), all);
        }
        var licensed = S(lender["licence"]) is not null;
        string[] note =
        [
            consumer ? W("estimate") : W("estimateBusiness"),
            With("sum", ("less", s.Deposit > 0 ? Put("less") : ""), ("plus", setup > 0 ? Put("plus") : ""), ("monthly", monthly > 0 ? Put("monthlyIn") : ""), ("final", s.Final > 0 ? Put("finalToo") : "")),
            .. consumer ? new[] { Put("basis"), Warning } : [],
            W("fees"), Put(licensed ? "licensed" : "decides"),
        ];
        var rows = new JsonArray { Pair(W("rowPrice"), Put("rowPriceValue")) };
        if (s.Deposit > 0) rows.Add(Pair(W("rowDeposit"), Put("rowDepositValue")));
        if (setup > 0) rows.Add(Pair(W("rowSetup"), Put("rowSetupValue")));
        rows.Add(Pair(W("rowLoan"), v["loan"]));
        rows.Add(Pair(W("rowTerm"), Put("rowTermValue")));
        rows.Add(Pair(W("rate"), Put("rowRate")));
        var comparison = Rate(N(o["comparison"]));
        if (consumer) rows.Add(Pair(W("comparison"), With("rowComparison", ("rate", comparison))));
        if (monthly > 0) rows.Add(Pair(W("rowMonthly"), Put("rowMonthlyValue")));
        if (s.Final > 0) rows.Add(Pair(W("rowFinal"), Put("rowFinalValue")));
        rows.Add(Pair(W("rowTotal"), Put("rowTotalValue")));
        rows.Add(Pair(W("rowLender"), licensed ? Put("rowLenderValue") : v["lender"]));
        var how = (string?)lender["how"] switch { "licence" => "licence", "rep" => "rep", "business" => "lends", _ => "exempt" };
        return new JsonObject
        {
            ["tag"] = Put("finance"), ["title"] = title, ["subtitle"] = S(o["subtitle"]),
            ["figures"] = new JsonArray(
                Pair(W("repay"), With("week", ("amount", ErrorWords.Money(s.Weekly)))), Pair(W("rate"), Put("pa")),
                consumer ? Pair(W("comparison"), With("comparisonPa", ("rate", comparison))) : Pair(W("who"), W("business"))),
            ["note"] = string.Join(" ", note), ["see"] = W("seeFinance"), ["about"] = W("about"), ["rows"] = rows, ["conditions"] = S(o["conditions"]),
            ["who"] = new JsonArray(Put(how), W("notUs")), ["until"] = Until(o["last_day"], S(c["state"])),
            ["link"] = S(o["link"]) is { } link ? new JsonObject { ["label"] = W("apply"), ["href"] = link } : null,
            ["ask"] = Js.Truthy(c["ask"]) ? W("askFinance") : null,
            ["compare"] = W("compare"),
        };
    }

    /// <summary>
    /// A listing's offers for its page, from lot_listing_offers_shown(): { special, finance }, each as buyers see it or null, or null
    /// when it shows neither. <paramref name="picture"/> makes a picture's address from its path.
    /// </summary>
    public static JsonObject? Shown(JsonObject? shown, Func<string, string> picture)
    {
        ArgumentNullException.ThrowIfNull(picture);
        if (shown is null) return null;
        JsonObject? special = null, finance = null;
        if (shown["special"] is JsonObject o)
        {
            special = Special(o, shown);
            if (S(special["picture"]) is { } path) special["picture"] = picture(path);
        }
        if (shown["finance"] is JsonObject f && Js.Truthy(shown["price"])) finance = Loan(f, Work(f, Js.Number(shown["price"])), shown);
        return special is null && finance is null ? null : new JsonObject { ["special"] = special, ["finance"] = finance };
    }
}
