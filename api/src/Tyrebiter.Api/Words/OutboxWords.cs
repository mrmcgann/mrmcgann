using System.Globalization;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>The business's details as emails and texts carry them (the website's env: NEXT_PUBLIC_*).</summary>
public sealed record Business(string SiteUrl, string LegalName, string Abn, string Address, string Phone);

/// <summary>A queued message (a row of the outbox, as claim_outbox() hands it over).</summary>
public sealed record OutboxRow(long Id, string? UserId, string Channel, string To, string Kind, string Title, string Body, string? Link, JsonObject? Meta);

/// <summary>A listing in an email (meta.cards: Listings you might like by email, migration 135; mailCards()): its page on
/// our site, its photo (or none), its title and a line about it.</summary>
public sealed record MailCard(string Href, string? Img, string Title, string Line, string? Tag = null);

/// <summary>An email as it's sent (Resend's fields). FromName: the name it's from when it isn't Tyrebiter's own ("Stella
/// Motors via Tyrebiter": a business's automatic reply, migration 79).</summary>
public sealed record Mail(string To, string Subject, string Text, string? Html = null, IReadOnlyDictionary<string, string>? Headers = null, string? FromName = null);

/// <summary>
/// What a queued message says when it's sent (src/lib/outboxWords.ts): an email's text and HTML with its opt-out link
/// and one-click headers, and a text message's words. Held to the website's word for word by exported cases; the
/// alerts people can turn off are the website's own list (Search/shared.json, "outbox").
/// </summary>
public static partial class OutboxWords
{
    public static readonly HashSet<string> Optional = Load();

    private static HashSet<string> Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        var o = JsonNode.Parse(stream)!["outbox"] ?? throw new InvalidOperationException("shared.json has no outbox: run api/tools/export-shared.mjs");
        return o["optional"]!.AsArray().Select((x) => (string)x!).ToHashSet(StringComparer.Ordinal);
    }

    [GeneratedRegex("\n{1,2}")] private static partial Regex Paragraphs();

    // our own page (never another site's: no "//"), and a photo only from an https address; nothing that could break out
    // of the attribute it goes in (the website's patterns, with JavaScript's meaning)
    private static readonly Regex CardHref = JsRegex.Create("^\\/(?!\\/)[^\\s\"'<>\\\\]*$");
    private static readonly Regex CardImg = JsRegex.Create("^https:\\/\\/[^\\s\"'<>\\\\]+$");
    // a card's mark: a word or two in letters
    private static readonly Regex CardTag = JsRegex.Create("^[A-Za-z]+( [A-Za-z]+)*$");

    /// <summary>mailCards(): the cards an email carries (meta.cards), as they're shown: at most 12, each with a title and
    /// our own page, a photo only from an https address, the title up to 200 and the line up to 300, and a mark of up to 30
    /// letters and spaces (a business's paid first place, "Sponsored": migration 148).</summary>
    public static IReadOnlyList<MailCard> MailCards(JsonObject? meta)
    {
        var list = new List<MailCard>();
        if (meta?["cards"] is not JsonArray cards) return list;
        foreach (var c in cards)
        {
            if (list.Count >= 12) break;
            if (c is not JsonObject o) continue;
            static string? Str(JsonNode? n) => n is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String ? v.GetValue<string>() : null;
            var href = Str(o["href"]) ?? "";
            var title = Str(o["title"]) is { } t ? Js.Slice(Js.Trim(t), 200) : "";
            if (title.Length == 0 || href.Length > 300 || !CardHref.IsMatch(href)) continue;
            var img = Str(o["img"]) is { } i && i.Length <= 500 && CardImg.IsMatch(i) ? i : null;
            var line = Str(o["line"]) is { } l ? Js.Slice(Js.Trim(l), 300) : "";
            var tag = Str(o["tag"]) is { } g ? Js.Trim(g) : "";
            list.Add(new MailCard(href, img, title, line, tag.Length <= 30 && CardTag.IsMatch(tag) ? tag : null));
        }
        return list;
    }

    // an email's first paragraph and the rest, where its cards go between
    private static (string First, string After) FirstAndRest(string body)
    {
        var i = body.IndexOf("\n\n", StringComparison.Ordinal);
        return i < 0 ? (body, "") : (body[..i], body[(i + 2)..]);
    }

    // a card: the photo (or a "No photo" box in its place, so the cards line up) beside the title and its line, each a link
    // to the listing, its mark (Sponsored) above the title; the photo at twice the size it's shown (Photos.Sized), never
    // the one uploaded
    private static string CardHtml(Business b, MailCard c)
    {
        var href = Esc(b.SiteUrl + c.Href);
        var pic = c.Img is null
            ? $"<a href=\"{href}\" style=\"display:block;width:120px;height:90px;border-radius:10px;background:#F5F5F7;color:#6E6E73;font-size:12px;line-height:90px;text-align:center;text-decoration:none\">No photo</a>"
            : $"<a href=\"{href}\"><img src=\"{Esc(Photos.Sized(c.Img, CardPhotoPixels)!)}\" width=\"120\" height=\"90\" alt=\"\" style=\"display:block;width:120px;height:90px;object-fit:cover;border:0;border-radius:10px;background:#F5F5F7\"></a>";
        var img = $"<td width=\"120\" valign=\"top\" style=\"width:120px;padding:0 14px 0 0\">{pic}</td>";
        var line = c.Line.Length == 0 ? "" : $"<div style=\"font-size:14px;line-height:1.45;color:#6E6E73;margin-top:4px\">{Esc(c.Line)}</div>";
        var tag = string.IsNullOrEmpty(c.Tag) ? "" : $"<div style=\"font-size:12px;font-weight:700;line-height:1.3;color:#6E6E73;margin:0 0 2px\">{Esc(c.Tag)}</div>";
        return $"<tr><td style=\"padding:0 0 16px\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>{img}<td valign=\"top\">{tag}<a href=\"{href}\" style=\"font-size:16px;font-weight:700;line-height:1.3;color:#1D1D1F;text-decoration:none\">{Esc(c.Title)}</a>{line}</td></tr></table></td></tr>";
    }

    /// <summary>How wide a card's photo is asked for: twice the 120 pixels it's shown at (a sharp photo on any phone).</summary>
    private const int CardPhotoPixels = 240;

    private static string Esc(string s) => s.Replace("&", "&amp;", StringComparison.Ordinal).Replace("<", "&lt;", StringComparison.Ordinal)
        .Replace(">", "&gt;", StringComparison.Ordinal).Replace("\"", "&quot;", StringComparison.Ordinal);

    /// <summary>SCAM_WORDS.head: how a message's warning starts (migration 186).</summary>
    public const string ScamHead = "Careful: this reads like a known scam.";

    /// <summary>withWarningLink(): the warning's a paragraph of its own, right after what was written; an email that isn't on any page of ours (one
    /// to a seller) says where to tell us as well (meta.warning, the warning's own number).</summary>
    public static string WithWarningLink(Business b, string body, JsonObject? meta)
    {
        var id = meta?["warning"] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.Number && v.TryGetValue<long>(out var n) ? n : 0;
        if (id is < 1 or > 9007199254740991) return body;
        return string.Join("\n\n", body.Split("\n\n").SelectMany((p) => p.StartsWith(ScamHead, StringComparison.Ordinal)
            ? new[] { p, $"If it is one, or it isn't, tell us: {b.SiteUrl}/account/warning/{id.ToString(CultureInfo.InvariantCulture)}" } : [p]));
    }

    /// <summary>The site's address escaped for a regular expression, as the website escapes it.</summary>
    private static string RegexEscape(string s) => string.Concat(s.Select((c) => ".*+?^${}()|[]\\".Contains(c, StringComparison.Ordinal) ? "\\" + c : c.ToString()));

    /// <summary>mailHtmlFor(): branded, simple HTML that renders well in every mail app; links to our own site made clickable,
    /// and an email's cards (MailCards()) after its first paragraph.</summary>
    public static string MailHtml(Business b, string title, string body, string? link = null, string? linkLabel = null, string? footer = null, IReadOnlyList<MailCard>? cards = null)
    {
        var site = JsRegex.Create($"({RegexEscape(b.SiteUrl)}/[^\\s<]*)");
        string Linkify(string t) => site.Replace(t, "<a href=\"$1\" style=\"color:#2F5BFF\">$1</a>");
        string Paras(string t) => string.Concat(Paragraphs().Split(Esc(t)).Select((p) => p.StartsWith(ScamHead, StringComparison.Ordinal)
            ? $"<p style=\"margin:0 0 14px;padding:14px 16px;border-radius:14px;background:#FFE9A8;font-size:16px;line-height:1.55;color:#1D1D1F\"><b>{ScamHead}</b>{p[ScamHead.Length..]}</p>"
            : $"<p style=\"margin:0 0 14px;font-size:16px;line-height:1.55;color:#1D1D1F\">{Linkify(p)}</p>"));
        var paras = Paras(body);
        if (cards is { Count: > 0 })
        {
            var (first, rest) = FirstAndRest(body);
            paras = Paras(first) + "\n<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:4px 0 12px\">"
                + string.Join("\n", cards.Select((c) => CardHtml(b, c))) + "</table>" + (rest.Length > 0 ? $"\n{Paras(rest)}" : "");
        }
        var button = !string.IsNullOrEmpty(link)
            ? $"<p style=\"margin:22px 0 6px\"><a href=\"{Esc(link)}\" style=\"display:inline-block;background:#2F5BFF;color:#FFFFFF;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px\">{Esc(linkLabel ?? "Open Tyrebiter")}</a></p>"
            : "";
        return $"<!doctype html><html lang=\"en-AU\"><head><meta charset=\"utf-8\"><title>{Esc(title)}</title></head>" + "<body style=\"margin:0;background:#F5F5F7;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif\">\n"
            + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr><td align=\"center\" style=\"padding:32px 16px\">\n"
            + "<table role=\"presentation\" width=\"100%\" style=\"max-width:560px;background:#FFFFFF;border-radius:20px\" cellpadding=\"0\" cellspacing=\"0\"><tr><td style=\"padding:32px 28px\">\n"
            + "<div style=\"font-size:22px;font-weight:800;letter-spacing:-0.03em;margin-bottom:22px\">Tyrebiter<span style=\"color:#2F5BFF\">.</span></div>\n"
            + $"<h1 style=\"font-size:24px;line-height:1.25;margin:0 0 16px;color:#1D1D1F;letter-spacing:-0.02em\">{Esc(title)}</h1>\n"
            + paras + "\n"
            + button + "\n"
            + "</td></tr></table>\n"
            + $"<p style=\"max-width:560px;font-size:12px;line-height:1.5;color:#6E6E73;margin:18px auto 0\">{Esc(b.LegalName)} · ABN {Esc(b.Abn)} · {Esc(b.Address)}<br>\n"
            + $"Tyrebiter never sends bank details by email or text. If anyone asks you to pay somewhere new, call {Esc(b.Phone)} first.{(string.IsNullOrEmpty(footer) ? "" : $"<br>{footer}")}</p>\n"
            + "</td></tr></table></body></html>";
    }

    private static string Url(Business b, OutboxRow r) => !string.IsNullOrEmpty(r.Link) ? b.SiteUrl + r.Link : b.SiteUrl;

    /// <summary>smsText(): the title, the link, and the opt-out link for alerts people can turn off.</summary>
    /// <summary>replyCode(): a page's code (meta.reply_code, migration 103), 4 digits, or none.</summary>
    public static string? ReplyCode(JsonObject? meta)
    {
        var v = meta?["reply_code"] is { } n ? Js.String(n) : "";
        return ReplyCodeShape().IsMatch(v) ? v : null;
    }

    [GeneratedRegex("^[0-9]{4}\\z")]
    private static partial Regex ReplyCodeShape();

    /// <summary>smsText(): a text's words. A page carries its problem's code and asks for it back, only when replies can
    /// come back (it's sent from the on-call number, and Twilio hands each reply to POST /api/oncall/reply).</summary>
    public static string SmsText(Business b, OutboxRow r, Func<string, string> sign, bool replies = false)
    {
        var code = replies ? ReplyCode(r.Meta) : null;
        var t = $"Tyrebiter: {r.Title}.{(code is null ? "" : $" Reply {code} if you're on it.")} {Url(b, r)}";
        if (Optional.Contains(r.Kind) && !string.IsNullOrEmpty(r.UserId)) t += $" Opt out: {b.SiteUrl}/u/{sign($"u:{r.UserId}")}";
        return t;
    }

    /// <summary>replyTo(): who a reply goes to (meta.reply_to), one plain address or none (migration 64: an asking-price
    /// seller replies straight to the member who emailed them).</summary>
    public static string? ReplyTo(JsonObject? meta)
    {
        var v = Js.Trim(meta?["reply_to"] is { } n ? Js.String(n) : "");
        return v.Length <= 254 && ReplyAddress().IsMatch(v) ? v : null;
    }

    /// <summary>mailFor(): text and HTML, for alerts people can turn off the manage link and the one-click headers, and a
    /// reply address when there is one.</summary>
    /// <summary>
    /// emailExtra(): what only the email says (meta.email_extra), never a push or a text: after a sale, the other side's
    /// name, mobile and email to sort out the payment and the pick-up (sale_contact_meta(), migration 64).
    /// </summary>
    public static string? EmailExtra(JsonObject? meta)
    {
        var v = meta?["email_extra"] is JsonNode n ? Js.Trim(Js.String(n)) : "";
        return v.Length == 0 ? null : Js.Slice(v, 1000);
    }

    /// <summary>SAFE_LINE: the last line of an email with somebody else's words in it, or that puts two people in touch.</summary>
    public const string Theirs = "That's from another member, not from Tyrebiter.";

    /// <summary>SAFE_LINE: what we never ask anybody for.</summary>
    public const string Never = "We never ask for your password or a code we've sent you, and you never have to pay anything to be paid.";

    /// <summary>safeLine(): which of them an email ends with, or none.</summary>
    public static string? SafeLine(OutboxRow r)
    {
        var reply = ReplyTo(r.Meta) is not null;
        var sentFor = r.Kind == "dealer_reply" || EmailExtra(r.Meta) is not null;
        var theirs = !sentFor && (r.Kind is "question" or "chat" || (reply && (r.Link ?? "").StartsWith("/lot/", StringComparison.Ordinal)));
        return theirs ? $"{Theirs} {Never}" : reply || r.Kind == "chat" ? Never : null;
    }

    /// <summary>fromName(): whose name an email goes out under (meta.from_name), "Stella Motors via Tyrebiter": plain words
    /// only, up to 60.</summary>
    public static string? FromName(JsonObject? meta)
    {
        var v = meta?["from_name"] is { } n ? Js.String(n) : "";
        v = Js.Trim(Js.Slice(Js.Trim(Spaces().Replace(NotNameChars().Replace(v, ""), " ")), 60));
        return v.Length == 0 ? null : $"{v} via Tyrebiter";
    }

    /// <summary>withFromName(): the sender's From with another name in front of its address.</summary>
    public static string WithFromName(string from, string? name)
    {
        var m = FromAddress().Match(from);
        var address = m.Success ? m.Groups[1].Value : Js.Trim(from);
        return name is null || name.Length == 0 ? from : $"\"{name.Replace("\"", "", StringComparison.Ordinal).Replace("\\", "", StringComparison.Ordinal)}\" <{address}>";
    }

    public static Mail MailFor(Business b, OutboxRow r, Func<string, string> sign)
    {
        var url = Url(b, r);
        var token = Optional.Contains(r.Kind) && !string.IsNullOrEmpty(r.UserId) ? sign($"u:{r.UserId}") : null;
        var manage = token is null ? null : $"{b.SiteUrl}/u/{token}";
        var body = string.Join("\n\n", new[] { WithWarningLink(b, r.Body, r.Meta), EmailExtra(r.Meta), SafeLine(r) }.Where((x) => !string.IsNullOrEmpty(x)));
        // the cards (Listings you might like by email) go after the first paragraph: in the text, each title (after its mark),
        // line and page
        var cards = MailCards(r.Meta);
        var shown = body;
        if (cards.Count > 0)
        {
            var (first, rest) = FirstAndRest(body);
            var list = string.Join("\n\n", cards.Select((c) => string.Join("\n", new[] { string.IsNullOrEmpty(c.Tag) ? c.Title : $"{c.Tag}: {c.Title}", c.Line, b.SiteUrl + c.Href }.Where((x) => x.Length > 0))));
            shown = string.Join("\n\n", new[] { first, list, rest }.Where((x) => x.Length > 0));
        }
        var text = $"{shown}\n\n{url}\n\n{b.LegalName} · ABN {b.Abn}{(manage is null ? "" : $"\nManage alerts or unsubscribe: {manage}")}";
        var html = MailHtml(b, r.Title, body, url, r.Kind == "won" ? "View invoice and collection" : r.Kind is "dealer_reply" or "watch_offer" or "fixed_offer" ? "See the listing"
            : r.Kind == "suggestions" ? "See more you might like" : r.Kind == "chat" ? "Open the chat" : r.Kind == "discover" ? "See all their listings" : "Open Tyrebiter",
            manage is null ? null : $"<a href=\"{manage}\" style=\"color:#6E6E73\">Manage alerts or unsubscribe</a>", cards);
        var reply = ReplyTo(r.Meta);
        Dictionary<string, string>? headers = null;
        if (token is not null || reply is not null)
        {
            headers = new Dictionary<string, string>();
            if (reply is not null) headers["Reply-To"] = reply;
            if (token is not null)
            {
                headers["List-Unsubscribe"] = $"<{b.SiteUrl}/api/unsubscribe?t={token}>";
                headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
            }
        }
        return new Mail(r.To, r.Title, text, html, headers, r.Kind == "dealer_reply" ? FromName(r.Meta) : null);
    }

    [GeneratedRegex(@"^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\z")]
    private static partial Regex ReplyAddress();

    [GeneratedRegex(@"[^\p{L}\p{N} \t\r\n&'.,()-]")]
    private static partial Regex NotNameChars();

    [GeneratedRegex(@"[ \t\r\n]+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"<([^<>]+)>\s*\z")]
    private static partial Regex FromAddress();
}
