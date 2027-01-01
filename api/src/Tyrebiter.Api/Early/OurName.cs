using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Early;

/// <summary>
/// Our name, each morning, as anybody's computer sees it (asked of Google's public DNS): whether somebody else could send email that says it's
/// from us and have it believed, or be given a certificate for our address, and whether the domain's still kept where it was. An email that looks
/// just like ours is how most people lose an account; a domain that's moved is somebody else's site with our name on it.
/// </summary>
public static partial class OurName
{
    public sealed record Said(string Status, string Title, string? Detail, string? Fix, string Servers, bool Moved);

    /// <summary>The name our email and our site are both under, or null where there isn't one (a computer's own address).</summary>
    public static string? Domain(string host)
    {
        var h = host.Trim().TrimEnd('.').ToLowerInvariant();
        if (h.StartsWith("www.", StringComparison.Ordinal)) h = h[4..];
        return h.Contains('.') && !h.EndsWith(".localhost", StringComparison.Ordinal) && !Numbers().IsMatch(h) ? h : null;
    }

    /// <summary>What dns.google answers with, one a record, in everyday form: text put back together, names without their last dot.</summary>
    public static IReadOnlyList<string> Read(JsonNode? answer, int type)
    {
        // (0 is an answer, and 3 that there's nothing by that name: anything else and nobody knows)
        if (answer?["Status"]?.GetValue<int>() is not (0 or 3)) throw new InvalidOperationException("The records couldn't be looked up");
        return [.. (answer["Answer"] as JsonArray ?? []).OfType<JsonObject>().Where((a) => a["type"]?.GetValue<int>() == type).Select((a) => a["data"]?.ToString() ?? "")
            .Select((d) => type == 16 && d.Contains('"') ? string.Concat(Quoted().Matches(d).Select((m) => m.Groups[1].Value)) : d.Trim().TrimEnd('.').ToLowerInvariant())];
    }

    public static Said Of(string domain, IReadOnlyList<string> txt, IReadOnlyList<string> dmarc, IReadOnlyList<string> caa, IReadOnlyList<string> servers, string? before)
    {
        var kept = string.Join(",", servers.Order(StringComparer.Ordinal));
        if (kept.Length > 0 && before is { Length: > 0 } && before != kept)
            return new("fail", "Our domain's being looked after by somebody else than yesterday", $"It was {before.Replace(",", ", ", StringComparison.Ordinal)}, and now it's {kept.Replace(",", ", ", StringComparison.Ordinal)}. Whoever looks after it decides where everybody who types {domain} ends up.",
                "If it wasn't one of us, ring the domain's registrar now and ask them to lock it.", kept, true);

        var wrong = new List<string>();
        var fix = new List<string>();
        var spf = txt.Where((t) => t.StartsWith("v=spf1", StringComparison.OrdinalIgnoreCase)).ToList();
        if (spf.Count != 1 || !spf[0].TrimEnd().EndsWith("-all", StringComparison.OrdinalIgnoreCase))
        {
            wrong.Add(spf.Count == 0 ? "nothing says which computers may send email as us" : spf.Count > 1 ? "two records say which computers may send email as us, so neither counts" : "the record that says who may send email as us lets everybody else too");
            fix.Add("one TXT record that starts v=spf1 and ends -all");
        }
        var policy = dmarc.Where((t) => t.StartsWith("v=DMARC1", StringComparison.OrdinalIgnoreCase)).ToList();
        if (policy.Count != 1 || Tag(policy[0], "p") != "reject" || Tag(policy[0], "sp") is not (null or "reject"))
        {
            wrong.Add("email from somebody pretending to be us is still let through");
            fix.Add("a TXT record for _dmarc with p=reject");
        }
        if (!caa.Any((c) => c.Contains("issue", StringComparison.OrdinalIgnoreCase)))
        {
            wrong.Add("any company could make a certificate for our address");
            fix.Add("CAA records naming the two that make ours");
        }
        if (wrong.Count == 0) return new("ok", "Nobody can pass for us by email", $"Who may send as {domain}, and who may make a certificate for it, is as it should be.", null, kept, false);
        var said = string.Join(", and ", wrong);
        return new("warn", "Somebody could pass for us", $"{char.ToUpperInvariant(said[0])}{said[1..]}.", $"Where the domain's kept, add {string.Join(", and ", fix)}: infra/README.md, step 32, has each of them to copy.", kept, false);
    }

    private static string? Tag(string record, string name) => record.Split(';').Select((p) => p.Split('=', 2)).Where((p) => p.Length == 2 && p[0].Trim().Equals(name, StringComparison.OrdinalIgnoreCase)).Select((p) => p[1].Trim().ToLowerInvariant()).FirstOrDefault();

    [GeneratedRegex("\"((?:[^\"\\\\]|\\\\.)*)\"")] private static partial Regex Quoted();
    [GeneratedRegex(@"^[\d.:\[\]]+$")] private static partial Regex Numbers();
}
