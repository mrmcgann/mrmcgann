using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>The business's details as emails and texts carry them (the website's env: NEXT_PUBLIC_*).</summary>
public sealed record Business(string SiteUrl, string LegalName, string Abn, string Address, string Phone);

/// <summary>A queued message (a row of the outbox, as claim_outbox() hands it over).</summary>
public sealed record OutboxRow(long Id, string? UserId, string Channel, string To, string Kind, string Title, string Body, string? Link, JsonObject? Meta);

/// <summary>An email as it's sent (Resend's fields).</summary>
public sealed record Mail(string To, string Subject, string Text, string? Html = null, IReadOnlyDictionary<string, string>? Headers = null);

/// <summary>
/// What a queued message says when it's sent (src/lib/outboxWords.ts): an email's text and HTML with its opt-out link
/// and one-click headers, and a text message's words. Held to the website's word for word by exported cases; the
/// alerts people can turn off are the website's own list (Search/shared.json, "outbox").
/// </summary>
public static class OutboxWords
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
            + $"We will never ask you to pay a seller directly or change our bank details by email. Call {Esc(b.Phone)} if in doubt.{(string.IsNullOrEmpty(footer) ? "" : $"<br>{footer}")}</p>\n"
            + "</td></tr></table></body></html>";
    }

    private static string Url(Business b, OutboxRow r) => !string.IsNullOrEmpty(r.Link) ? b.SiteUrl + r.Link : b.SiteUrl;

    /// <summary>smsText(): the title, the link, and the opt-out link for alerts people can turn off.</summary>
    public static string SmsText(Business b, OutboxRow r, Func<string, string> sign)
    {
        var t = $"Tyrebiter: {r.Title}. {Url(b, r)}";
        if (Optional.Contains(r.Kind) && !string.IsNullOrEmpty(r.UserId)) t += $" Opt out: {b.SiteUrl}/u/{sign($"u:{r.UserId}")}";
        return t;
    }

    /// <summary>mailFor(): text and HTML, and for alerts people can turn off, the manage link and the one-click headers.</summary>
    public static Mail MailFor(Business b, OutboxRow r, Func<string, string> sign)
    {
        var url = Url(b, r);
        var token = Optional.Contains(r.Kind) && !string.IsNullOrEmpty(r.UserId) ? sign($"u:{r.UserId}") : null;
        var manage = token is null ? null : $"{b.SiteUrl}/u/{token}";
        var text = $"{r.Body}\n\n{url}\n\n{b.LegalName} · ABN {b.Abn}{(manage is null ? "" : $"\nManage alerts or unsubscribe: {manage}")}";
        var html = MailHtml(b, r.Title, r.Body, url, r.Kind == "won" ? "View invoice and collection" : "Open Tyrebiter",
            manage is null ? null : $"<a href=\"{manage}\" style=\"color:#6E6E73\">Manage alerts or unsubscribe</a>");
        var headers = token is null ? null : new Dictionary<string, string>
        {
            ["List-Unsubscribe"] = $"<{b.SiteUrl}/api/unsubscribe?t={token}>", ["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click",
        };
        return new Mail(r.To, r.Title, text, html, headers);
    }
}
