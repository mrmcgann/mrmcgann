namespace Tyrebiter.Api.Security;

/// <summary>
/// The live site doesn't start with one of its own locks left open (CLAUDE.md, "Security"). Each of these is a setting that's only ever
/// wrong by mistake, and each would be as good as no lock at all: better that a new version never takes anybody, and the one before it
/// carries on (Cloud Run sends nobody to a server that hasn't started; the updater puts the version back), than that it's found by somebody else.
/// </summary>
public static class Safe
{
    /// <summary>As long as what Terraform makes them, near enough: nobody guesses 32 letters and numbers.</summary>
    private const int Long = 32;

    /// <summary>What's been left open, in words for whoever's setting it up. None anywhere but on the live site: built for it, and at an https address of its own.</summary>
    public static IReadOnlyList<string> LeftOpen(IConfiguration config, bool production, bool onlyLive)
    {
        var site = config["Site:SiteUrl"];
        // (live prices' own servers are told nothing but where the database is and how they know the edge)
        if (!production || (!onlyLive && !(Uri.TryCreate(site, UriKind.Absolute, out var u) && u.Scheme == "https" && u.HostNameType == UriHostNameType.Dns && u.Host.Contains('.', StringComparison.Ordinal)))) return [];
        var wrong = new List<string>();
        void Needs(string key, string otherwise)
        {
            if ((config[key] is { } given && given != "none" ? given.Trim().Length : 0) < Long) wrong.Add($"{key} isn't set, or is too short: {otherwise}");
        }
        Needs("Edge:Secret", "anybody could go round Fastly and its firewall");
        if (onlyLive) return wrong;
        if (string.Equals(config["Site:TestMode"], "true", StringComparison.OrdinalIgnoreCase)) wrong.Add("Site:TestMode is on: every code to somebody's mobile would be 123456, and payments pretend");
        Needs("Links:Secret", "anybody could make the links we put in emails");
        if ((config["Vault:Key"] ?? "").Trim() is "" or "none") wrong.Add("Vault:Key isn't set: nothing could be sealed, and nobody could log in");
        // (our own sign-in says for itself when it hasn't its keys: SignInKit.cs)
        return wrong;
    }

    public static void Check(IConfiguration config, bool production, bool onlyLive = false)
    {
        if (LeftOpen(config, production, onlyLive) is { Count: > 0 } wrong) throw new InvalidOperationException($"Tyrebiter won't start like this. {string.Join(". ", wrong)}.");
    }
}
