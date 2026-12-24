using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>The business's details as emails and texts carry them (the website's env: NEXT_PUBLIC_*).</summary>
public sealed record Business(string SiteUrl, string LegalName, string Abn, string Address, string Phone);

/// <summary>A queued message (a row of the outbox, as claim_outbox() hands it over).</summary>
public sealed record OutboxRow(long Id, string? UserId, string Channel, string To, string Kind, string Title, string Body, string? Link, JsonObject? Meta);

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

    private static readonly Regex Paragraphs = new("\n{1,2}", RegexOptions.CultureInvariant);

    private static string Esc(string s) => s.Replace("&", "&amp;", StringComparison.Ordinal).Replace("<", "&lt;", StringComparison.Ordinal)
        .Replace(">", "&gt;", StringComparison.Ordinal).Replace("\"", "&quot;", StringComparison.Ordinal);

    /// <summary>The site's address escaped for a regular expression, as the website escapes it.</summary>
    private static string RegexEscape(string s) => string.Concat(s.Select((c) => ".*+?^${}()|[]\\".Contains(c, StringComparison.Ordinal) ? "\\" + c : c.ToString()));

    /// <summary>mailHtmlFor(): branded, simple HTML that renders well in every mail app; links to our own site made clickable.</summary>
    public static string MailHtml(Business b, string title, string body, string? link = null, string? linkLabel = null, string? footer = null)
    {
        var site = JsRegex.Create($"({RegexEscape(b.SiteUrl)}/[^\\s<]*)");
        string Linkify(string t) => site.Replace(t, "<a href=\"$1\" style=\"color:#2F5BFF\">$1</a>");
        var paras = string.Concat(Paragraphs.Split(Esc(body)).Select((p) => $"<p style=\"margin:0 0 14px;font-size:16px;line-height:1.55;color:#1D1D1F\">{Linkify(p)}</p>"));
        var button = !string.IsNullOrEmpty(link)
            ? $"<p style=\"margin:22px 0 6px\"><a href=\"{Esc(link)}\" style=\"display:inline-block;background:#2F5BFF;color:#FFFFFF;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px\">{Esc(linkLabel ?? "Open Tyrebiter")}</a></p>"
            : "";
        return "<!doctype html><html><body style=\"margin:0;background:#F5F5F7;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif\">\n"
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
        var extra = EmailExtra(r.Meta);
        var body = extra is null ? r.Body : $"{r.Body}\n\n{extra}";
        var text = $"{body}\n\n{url}\n\n{b.LegalName} · ABN {b.Abn}{(manage is null ? "" : $"\nManage alerts or unsubscribe: {manage}")}";
        var html = MailHtml(b, r.Title, body, url, r.Kind == "won" ? "View invoice and collection" : r.Kind is "dealer_reply" or "watch_offer" or "fixed_offer" ? "See the listing" : "Open Tyrebiter",
            manage is null ? null : $"<a href=\"{manage}\" style=\"color:#6E6E73\">Manage alerts or unsubscribe</a>");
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
