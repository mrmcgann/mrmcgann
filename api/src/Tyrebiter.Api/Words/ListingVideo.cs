using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// A listing's video, the reference site's way (migration 124; src/lib/listingVideo.ts): the YouTube link a seller pastes, read as
/// the website reads it (<see cref="YouTubeId"/> = <c>youtubeId()</c>, held by exported cases), its page on YouTube, and
/// what the API says before the database does. The patterns and words come from shared.json "video"
/// (api/tools/export-shared.mjs) and run with JavaScript's meaning: never retyped here.
/// </summary>
public static class ListingVideo
{
    private sealed record Lists(Dictionary<string, string> Rx, string[] Hosts, string[] ShortHosts, Dictionary<string, string> Words);

    private static readonly JsonSerializerOptions ReadOptions = new() { PropertyNameCaseInsensitive = true };
    private static readonly Lists Shared = Load();
    private static readonly Regex Id = JsRegex.Create(Shared.Rx["id"]);
    private static readonly Regex Key = JsRegex.Create(Shared.Rx["key"]);
    private static readonly Regex Path = JsRegex.Create(Shared.Rx["path"]);
    private static readonly Regex Short = JsRegex.Create(Shared.Rx["short"]);

    private static Lists Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return (JsonNode.Parse(stream)!["video"] ?? throw new InvalidOperationException("shared.json has no video: run api/tools/export-shared.mjs"))
            .Deserialize<Lists>(ReadOptions) ?? throw new InvalidOperationException("shared.json's video is empty");
    }

    /// <summary>VIDEO_WORDS: a word by its key ("notYouTube").</summary>
    public static string Word(string key) => Shared.Words.TryGetValue(key, out var w) ? w : throw new KeyNotFoundException($"video word {key}");

    /// <summary>
    /// youtubeId(): the video's id from the link a seller pasted (YouTube's Share link, the page's own address, a Short, a
    /// live stream, the player's address, or the id itself, with or without "v="), else null.
    /// </summary>
    public static string? YouTubeId(string? text)
    {
        var t = Js.Trim(text ?? "");
        if (t.Length == 0 || t.Length > 300) return null;
        if (Id.IsMatch(t)) return t;
        if (Key.Match(t) is { Success: true } key) return key.Groups[1].Value;
        var lower = t.ToLowerInvariant();
        var url = WebUrl.Parse(lower.StartsWith("https://", StringComparison.Ordinal) || lower.StartsWith("http://", StringComparison.Ordinal) ? t : "https://" + t);
        if (url is null || (url.Scheme != "https" && url.Scheme != "http")) return null;
        if (Shared.ShortHosts.Contains(url.Hostname, StringComparer.Ordinal))
            return Short.Match(url.Pathname) is { Success: true } m ? m.Groups[1].Value : null;
        if (!Shared.Hosts.Contains(url.Hostname, StringComparer.Ordinal)) return null;
        if (url.Pathname == "/watch")
        {
            var v = url.Get("v") ?? "";
            return Id.IsMatch(v) ? v : null;
        }
        return Path.Match(url.Pathname) is { Success: true } p ? p.Groups[1].Value : null;
    }

    /// <summary>youtubeWatch(): the video's page on YouTube.</summary>
    public static string Watch(string id) => "https://www.youtube.com/watch?v=" + id;
}
