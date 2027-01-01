using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>The model a photo search asks (Anthropic__PhotoModel): Haiku by default, the quickest.</summary>
public sealed class PhotoSearchOptions
{
    public string Model { get; set; } = "claude-haiku-5-5";
}

/// <summary>
/// Search by photo (register section 82), the way the reference site's search by photo and its API's image search work: a
/// photo in, an ordinary search out. POST /api/lots/search/photo takes one photo (form data "photo": the website and
/// apps redraw it first, PHOTO_LIMITS.side), takes its location and every other detail off (ImageMetadata.Strip), and
/// sends it once to Claude with the rules and categories (Search/PhotoSearch.cs), never keeping it. Claude's answer
/// becomes a search in the site's own filters (PhotoSearch.Find); when that finds nothing, a wider one (the model, then
/// the make, then the kind left out), and the answer is that search: its filters, address, words and heading, how many
/// it finds, and the line saying it's wider. Anyone can search, signed in or not: a network 20 times an hour and 60 a
/// day, and the whole site 3,000 a day (each is a call to Claude), the shared limits' own counts. Never cached. Off
/// without Claude's key, or with the settings' photo_search.on false (none: on).
/// </summary>
public static class PhotoSearchEndpoints
{
    public static void MapPhotoSearchEndpoints(this IEndpointRouteBuilder app) =>
        app.MapPost("/api/lots/search/photo", Search).RequireRateLimiting("member");

    // a model that won't be made to call the tool (it answers 400 about tool_choice) is asked leaving it to choose, from
    // then on, as the automatic checks do
    private static volatile bool autoChoice;

    /// <summary>Whether a photo search can be made: Claude's key is set, and the settings don't switch it off.</summary>
    internal static async Task<bool> ReadyAsync(IClaudeChat chat, Settings settings) =>
        chat.Ready && ((await settings.GetAsync("photo_search"))?["on"] is not JsonValue on || on.GetValueKind() != JsonValueKind.False);

    private static IResult Fail(string key, int status) => Members.Fail(PhotoSearch.Said(key), status);

    internal static async Task<IResult> Search(HttpContext ctx, Limits limits, IClaudeChat chat, Settings settings, SearchService search, PublicCache cache,
        IOptions<PhotoSearchOptions> options, ILoggerFactory logs)
    {
        Edge.Private(ctx);
        var max = PhotoSearch.Limits;
        if (!await ReadyAsync(chat, settings)) return Fail("off", 503);
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size) size.MaxRequestBodySize = max.Upload + (1 << 20);
        IFormFile? file = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                file = (await ctx.Request.ReadFormAsync(ctx.RequestAborted)).Files.GetFile("photo");
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                return Fail("tooBig", 413);
            }
        }
        if (file is null || file.Length == 0) return Fail("noPhoto", 400);
        if (file.Length > max.Upload) return Fail("tooBig", 413);
        byte[] raw;
        using (var ms = new MemoryStream())
        {
            await file.CopyToAsync(ms, ctx.RequestAborted);
            raw = ms.ToArray();
        }
        // where it was taken and every other detail the camera wrote come off first, as a listing photo's do
        if (ImageMetadata.Strip(raw) is not { } clean) return Fail("notImage", 415);
        if (clean.Bytes.Length > max.Bytes || Stores.ImageInfo(clean.Bytes) is not { Width: > 0 and <= 8000, Height: > 0 and <= 8000 }) return Fail("tooBig", 413);
        // each search is a call to Claude: a network's in an hour and a day, and the whole site's in a day
        var net = Traffic.IpKey(Limits.ClientIp(ctx));
        if (!await limits.AllowAsync($"photo-search:{net}", max.Hour, 3600)) return Fail("hour", 429);
        if (!await limits.AllowAsync($"photo-search-day:{net}", max.Day, 86400)) return Fail("day", 429);
        if (!await limits.AllowAsync("photo-search-site", max.Site, 86400, costs: true)) return Fail("busy", 503);

        JsonObject answer;
        using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted))
        {
            cts.CancelAfter(TimeSpan.FromSeconds(max.Seconds));
            try
            {
                answer = await AskAsync(chat, options.Value.Model, clean, cts.Token);
            }
            catch (ClaudeChatException e)
            {
                Report(logs, e.Message);
                return Fail("failed", 503);
            }
            catch (OperationCanceledException) when (!ctx.RequestAborted.IsCancellationRequested)
            {
                Report(logs, $"Claude took more than {max.Seconds} seconds");
                return Fail("failed", 503);
            }
        }
        // a refusal, or an answer without the tool, says nothing about the photo
        var call = (answer["content"] as JsonArray ?? []).OfType<JsonObject>()
            .FirstOrDefault((b) => (string?)b["type"] == "tool_use" && (string?)b["name"] == PhotoSearch.ToolName);
        if (PhotoSearch.Find(call?["input"]) is not { } found) return Fail("notFound", 422);

        // the first search that finds something: what's in the photo, else a little wider each time
        var chosen = found.F;
        long total = 0;
        foreach (var f in found.Wider.Prepend(found.F))
        {
            var n = await TotalAsync(search, cache, f);
            if (n <= 0) continue;
            chosen = f;
            total = n;
            break;
        }
        var parts = Words.DescribeParts(chosen);
        return Edge.Json(new JsonObject
        {
            ["ok"] = true,
            ["f"] = new JsonObject(chosen.Select((kv) => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value))),
            ["href"] = SearchFilters.Href(chosen),
            ["parts"] = new JsonArray([.. parts.Select((x) => (JsonNode?)x)]),
            ["heading"] = Words.SearchHeading(chosen),
            ["total"] = total,
            ["widened"] = ReferenceEquals(chosen, found.F) ? null : PhotoSearch.WidenedLine(parts),
        }.ToJsonString());
    }

    /// <summary>How many listings a search finds (the search's own counts, kept 30 seconds as every search's are).</summary>
    private static async Task<long> TotalAsync(SearchService search, PublicCache cache, IReadOnlyDictionary<string, string> f)
    {
        var json = await PublicEndpoints.FacetsAsync(search, cache, f);
        return json is not null && JsonNode.Parse(json)?["total"] is JsonValue t && t.TryGetValue<long>(out var n) ? n : 0;
    }

    /// <summary>Claude's answer: the photo, then the ask, made to call photo_search (or, for a model that won't be made to, left to choose).</summary>
    private static async Task<JsonObject> AskAsync(IClaudeChat chat, string model, (byte[] Bytes, ImageKind Kind) photo, CancellationToken cancel)
    {
        var content = new JsonArray(
            new JsonObject
            {
                ["type"] = "image",
                ["source"] = new JsonObject { ["type"] = "base64", ["media_type"] = ImageMetadata.ContentType(photo.Kind), ["data"] = Convert.ToBase64String(photo.Bytes) },
            },
            new JsonObject { ["type"] = "text", ["text"] = PhotoSearch.Ask });
        JsonObject Request(bool auto) => new()
        {
            ["model"] = model,
            ["max_tokens"] = 400,
            ["system"] = PhotoSearch.System,
            ["tools"] = new JsonArray(PhotoSearch.Tool),
            ["tool_choice"] = auto ? new JsonObject { ["type"] = "auto" } : new JsonObject { ["type"] = "tool", ["name"] = PhotoSearch.ToolName },
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = content.DeepClone() }),
        };
        if (!autoChoice)
        {
            try
            {
                return await chat.SendAsync(Request(false), cancel);
            }
            catch (ClaudeChatException e) when (e.Status == 400 && e.Said.Contains("tool_choice", StringComparison.Ordinal))
            {
                autoChoice = true;
            }
        }
        return await chat.SendAsync(Request(true), cancel);
    }

    /// <summary>A search Claude couldn't do goes to Site health's errors (never the photo: it was never kept).</summary>
    private static void Report(ILoggerFactory logs, string why)
    {
        logs.CreateLogger("PhotoSearch").LogWarning("A photo search couldn't be done: {Why}", why);
        ErrorReports.Later(new ErrorReport("server", "PhotoSearch", $"A photo search couldn't be done: {why}", null, "/api/lots/search/photo"));
    }
}
