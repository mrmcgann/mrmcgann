using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Publishers' feeds (migration 168; register section 122): each one our team has written permission for, read every hour.
/// What's new goes up by itself, or waits for one of us, as our team chose (anything that says it was paid for always
/// waits); what the publisher changed is changed here. Every picture is fetched and kept here, so our pages never load
/// anything from theirs. A feed with only the start of each piece shows nothing: our team's told to ask for whole ones.
/// </summary>
public sealed class ArticleFeeds(Db db, IWebFetch web, ArticlePictures pictures, PublicCache cache, ILogger<ArticleFeeds> log)
{
    /// <summary>The most a feed weighs, the pictures kept from one piece, and the fewest words that are a piece, not the start of one.</summary>
    private const int FeedBytes = 15_000_000, PicturesMax = 24, WordsLeast = 80;

    /// <summary>The longest we wait for one piece's pictures: past it, it goes without the rest, so a slow website never holds up the clock.</summary>
    private static readonly TimeSpan PicturesTime = TimeSpan.FromSeconds(40);

    /// <summary>Every feed that's due, for as long as it's given: how many pieces are new or changed.</summary>
    public async Task<int> RunAsync(DateTimeOffset now, TimeSpan budget, CancellationToken cancel = default)
    {
        if (await db.NothingFromOthersAsync(cancel)) return 0;
        var due = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb)::text from article_feeds_due($1::timestamptz) f", [now.UtcDateTime], cancel) ?? "[]")!.AsArray();
        var until = DateTimeOffset.UtcNow + budget;
        var count = 0;
        foreach (var feed in due.OfType<JsonObject>())
        {
            string? problem;
            try { (var n, problem) = await ReadAsync(feed, until, cancel); count += n; }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "A publisher's feed ({Feed}) couldn't be read", (long)feed["id"]!);
                problem = "Something went wrong reading it. We'll try again in an hour.";
            }
            await db.ScalarAsync(Caller.Service, "select article_feed_read($1::bigint, $2::text)::text", [(long)feed["id"]!, problem], cancel);
        }
        if (count > 0) Forget(cache);
        return count;
    }

    /// <summary>What the pages keep of the articles, forgotten once one changes.</summary>
    internal static void Forget(PublicCache cache)
    {
        cache.ForgetAll(ReadingState.Family);
    }

    private async Task<(int Count, string? Problem)> ReadAsync(JsonObject feed, DateTimeOffset until, CancellationToken cancel)
    {
        var id = (long)feed["id"]!;
        var file = await web.GetAsync((string)feed["address"]!, FeedBytes, cancel);
        if (file.Bytes is null)
            return (0, file.Problem switch { "status" => "Their website didn't give us the feed. Check its address with them.", "too_big" => "Their feed is too big to read.", "address" => "Their feed's address can't be read from here. Check it with them.", _ => "We couldn't reach their website. We'll try again in an hour." });
        List<FeedText.Item> items;
        try { items = FeedText.Read(file.Bytes); }
        catch (FeedText.NotAFeedException e) { return (0, e.Message); }
        var known = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select article_feed_known($1::bigint, $2::text[])::text", [id, items.Select((x) => Guid(x.Guid)).ToArray()], cancel) ?? "{}")!.AsObject();
        var (count, starts) = (0, 0);
        // the oldest first, so the newest are at the top when it's the first time
        foreach (var x in items.AsEnumerable().Reverse())
        {
            if (DateTimeOffset.UtcNow > until) return (count, null); // the rest an hour from now
            var had = known[Guid(x.Guid)] as JsonObject;
            if (had is not null && !(x.Changed is { } changed && changed > DateTimeOffset.Parse((string)had["at"]!, CultureInfo.InvariantCulture).AddMinutes(1))) continue;
            var page = Uri.TryCreate(x.Link ?? (string)feed["site"]!, UriKind.Absolute, out var u) ? u : new Uri((string)feed["site"]!);
            var read = ArticleText.Html(x.Html, page);
            if (read.Words < WordsLeast) { starts++; continue; }
            count += await PutAsync(feed, x, read, cancel) ? 1 : 0;
        }
        return (count, starts > 0 && starts * 2 >= items.Count ? "Their feed has only the start of each piece, so there's nothing to show. Ask them for one with whole articles in it." : null);
    }

    private static string Guid(string s) => s.Length > 500 ? s[..500] : s;

    private async Task<bool> PutAsync(JsonObject feed, FeedText.Item x, ArticleText.Reading read, CancellationToken cancel)
    {
        var kept = new Dictionary<string, JsonObject?>(StringComparer.Ordinal);
        var enough = DateTimeOffset.UtcNow + PicturesTime;
        async Task<JsonObject?> KeepAsync(string address)
        {
            if (kept.TryGetValue(address, out var had)) return had;
            if (kept.Count >= PicturesMax || DateTimeOffset.UtcNow > enough) return null;
            var file = await web.GetAsync(address, ArticlePictures.BytesMax, cancel);
            return kept[address] = file.Bytes is null ? null : await pictures.KeepAsync(file.Bytes);
        }
        // its picture: the one the feed names, else the first in it, which isn't then shown twice
        var blocks = read.Blocks;
        var first = blocks.OfType<JsonObject>().FirstOrDefault((b) => (string?)b["t"] == "img");
        var lead = x.Picture ?? (string?)first?["src"];
        JsonObject? picture = null;
        if (lead is not null && await KeepAsync(lead) is { } keptLead)
        {
            picture = new JsonObject { ["path"] = (string)keptLead["path"]!, ["w"] = (int)keptLead["w"]!, ["h"] = (int)keptLead["h"]!, ["alt"] = Same((string?)first?["src"], lead) ? (string?)first!["alt"] ?? "" : "" };
            if (first is not null && Same((string?)first["src"], lead))
            {
                if ((string?)first["caption"] is { } caption) picture["caption"] = caption;
                if (blocks.IndexOf(first) < 3) blocks.Remove(first);
            }
        }
        for (var i = 0; i < blocks.Count; i++)
        {
            if (blocks[i] is not JsonObject b || (string?)b["t"] != "img" || (string?)b["src"] is not { } src) continue;
            b.Remove("src");
            if (await KeepAsync(src) is { } p) foreach (var k in new[] { "path", "w", "h" }) b[k] = p[k]!.DeepClone();
            else { blocks.RemoveAt(i); i--; }
        }
        // what it's about, from its title: a make our menus have, and a model of it
        var title = Reader.ReadTitle(x.Title);
        var article = new JsonObject
        {
            ["guid"] = Guid(x.Guid), ["title"] = x.Title, ["standfirst"] = x.Summary, ["body"] = blocks, ["words"] = read.Words, ["author"] = x.Author, ["picture"] = picture, ["original"] = x.Link,
            ["section"] = FeedText.Section((string?)feed["section"] ?? "auto", x), ["hold"] = FeedText.Paid(x), ["published_at"] = x.At?.ToString("O"), ["changed_at"] = x.Changed > x.At?.AddMinutes(10) ? x.Changed?.ToString("O") : null,
            ["make"] = title.Make, ["model"] = title.Model, ["year"] = title.Make.Length > 0 ? title.Year : null,
        };
        var saved = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select article_feed_put($1::bigint, $2::jsonb)::text", [(long)feed["id"]!, Db.Json(article.ToJsonString())], cancel) ?? "null") as JsonObject;
        // pictures nobody has now: this one's, when it wasn't wanted after all, or the ones it had before it changed
        var gone = saved is null ? kept.Values.OfType<JsonObject>().Select((p) => (string)p["path"]!).ToList() : saved["had"] is JsonObject before ? Paths(before) : [];
        await TidyAsync(gone, cancel);
        return saved is not null;
    }

    private static bool Same(string? a, string b) => a is not null && a.Split('?')[0] == b.Split('?')[0];

    /// <summary>The names of a piece's pictures: its own, and the ones in it.</summary>
    internal static List<string> Paths(JsonObject article) =>
        [.. ((article["body"] as JsonArray)?.OfType<JsonObject>() ?? []).Where((b) => (string?)b["t"] == "img").Append(article["picture"] as JsonObject).Select((b) => (string?)b?["path"]).OfType<string>().Distinct()];

    /// <summary>Those of these no article has any more, taken out of storage.</summary>
    internal async Task TidyAsync(List<string> paths, CancellationToken cancel = default)
    {
        if (paths.Count == 0) return;
        var gone = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select to_jsonb(article_pictures_gone($1::text[]))::text", [paths.ToArray()], cancel) ?? "[]")!.AsArray();
        await pictures.RemoveAsync([.. gone.Select((x) => (string)x!)]);
    }
}
