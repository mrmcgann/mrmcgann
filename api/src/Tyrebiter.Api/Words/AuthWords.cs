using System.Globalization;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// Signing in, joining and the admins' two-step sign-in: the website's words and checks (src/lib/authWords.ts), read
/// from Search/shared.json ("auth"). Exported cases hold every check here to the website's (api/tools/auth-cases.mjs).
/// </summary>
public static class AuthWords
{
    private static readonly JsonObject Shared = Load();
    private static readonly Regex Email = Rx("email");
    private static readonly int EmailMax = (int)Shared["emailMax"]!;
    private static readonly Regex CreatorCode = Rx("creatorCode");
    private static readonly Regex Blank = JsRegex.Create(@"\{(\w+)\}");
    private const string RawSvg = "data:image/svg+xml;utf-8,";

    /// <summary>PASSWORD_MIN: the shortest password allowed.</summary>
    public static readonly int PasswordMin = (int)Shared["passwordMin"]!;

    private static JsonObject Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["auth"] as JsonObject ?? throw new InvalidOperationException("shared.json has no sign-in words: run api/tools/export-shared.mjs");
    }

    private static Regex Rx(string key) => JsRegex.Create((string)Shared[key]!["source"]!, ((string?)Shared[key]!["flags"] ?? "").Contains('i', StringComparison.Ordinal));

    /// <summary>One of AUTH_WORDS, by its name ("badLogin").</summary>
    public static string Word(string key) => From("words", key);

    /// <summary>One of AUTH_LABELS, what a button or heading says ("methodTotp").</summary>
    public static string Label(string key) => From("labels", key);

    /// <summary>One of AUTH_MAIL, the emails our own log-in sends ("checkMailSubject").</summary>
    public static string Mail(string key) => From("mail", key);

    private static string From(string list, string key) =>
        Shared[list]?[key] is JsonValue v && v.GetValueKind() == JsonValueKind.String ? (string)v! : throw new KeyNotFoundException($"No sign-in {list} {key}");

    /// <summary>fillAuth(): each blank ("{email}") filled once; what's filled in is never read for more blanks.</summary>
    public static string Fill(string text, IReadOnlyDictionary<string, string> values) =>
        Blank.Replace(text, (m) => values.TryGetValue(m.Groups[1].Value, out var v) ? v : m.Value);

    /// <summary>doneWhere(): where something was done, " on Chrome on Mac, in Queensland"; nothing we can't say is said.</summary>
    public static string DoneWhere(string? device, string? place)
    {
        var on = device is { Length: > 0 } && device != "a new device" ? $" on {device}" : "";
        var at = place == "overseas" ? "outside Australia" : place is not null && Stores.StatePlace(place) is { } state ? $"in {state}" : "";
        return at.Length == 0 ? on : on.Length == 0 ? $" {at}" : $"{on}, {at}";
    }

    /// <summary>When something will happen, by Brisbane's clock: "4:05 pm on Tuesday 5 January, Brisbane time".</summary>
    public static string When(DateTimeOffset at)
    {
        var t = at.ToOffset(TimeSpan.FromHours(10));
        return string.Create(CultureInfo.InvariantCulture, $"{t:h:mm} {(t.Hour < 12 ? "am" : "pm")} on {t:dddd d MMMM}, Brisbane time");
    }

    /// <summary>String(v ?? ""): JSON null (or nothing) is "".</summary>
    private static string Text(JsonNode? v) => v is null ? "" : Js.String(v);

    /// <summary>cleanEmail(): the email without the spaces around it.</summary>
    public static string CleanEmail(JsonNode? v) => Js.Trim(Text(v));

    /// <summary>emailOk(): something, an @, names with dots between them, and no spaces (JavaScript's); never more than an address can be.</summary>
    public static bool EmailOk(string email) => email.Length <= EmailMax && Email.IsMatch(email);

    /// <summary>codeDigits(): a code as typed, its digits (0 to 9) only.</summary>
    public static string CodeDigits(JsonNode? v)
    {
        var s = Text(v);
        var o = new StringBuilder(s.Length);
        foreach (var c in s) if (c is >= '0' and <= '9') o.Append(c);
        return o.ToString();
    }

    /// <summary>cleanCode() in src/lib/creators.ts: a creator's code trimmed, lower-cased and without a leading @.</summary>
    public static string CleanCode(JsonNode? v)
    {
        var s = Js.Lower(Js.Trim(Text(v)));
        return s.StartsWith('@') ? s[1..] : s;
    }

    /// <summary>The join form as it's sent (joinForm()).</summary>
    public sealed record JoinForm(string Email, string Password, string Creator, bool Terms)
    {
        public static JoinForm From(JsonNode? email, JsonNode? password, JsonNode? creator, JsonNode? terms) =>
            new(CleanEmail(email), Text(password), CleanCode(creator), terms is JsonValue t && t.GetValueKind() == JsonValueKind.True);
    }

    /// <summary>joinProblems(): what's wrong with joining, field by field (nothing when it can go).</summary>
    public static JsonObject JoinProblems(JoinForm f)
    {
        var err = new JsonObject();
        if (!EmailOk(f.Email)) err["email"] = Word("badEmail");
        if (f.Password.Length < PasswordMin) err["password"] = Word("shortPassword");
        if (f.Creator.Length > 0 && !CreatorCode.IsMatch(f.Creator)) err["creator"] = Word("creatorCode");
        if (!f.Terms) err["terms"] = Word("terms");
        return err;
    }

    /// <summary>twoStepQr(): Supabase's raw SVG QR code, encoded so a # in it can't cut the picture short.</summary>
    public static string TwoStepQr(string qr)
    {
        var raw = qr.StartsWith(RawSvg, StringComparison.Ordinal) ? qr[RawSvg.Length..] : qr;
        return raw.StartsWith('<') ? "data:image/svg+xml;charset=utf-8," + Js.EncodeUriComponent(raw) : qr;
    }
}
