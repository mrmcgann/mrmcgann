using System.Globalization;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;

namespace Tyrebiter.Api.Services;

/// <summary>
/// 360° spins (migration 88): where a spin's pictures are kept, and taking away the ones no listing has any more. A
/// spin's pictures are lot-photos/spins/&lt;key&gt;/00.jpg to …/&lt;frames - 1&gt;.jpg (the listing photos' folder, so
/// Site__PhotoBase/lot-photos/spins/… is their address), each written once under a new key: a spin made again gets a
/// new key, and a relist shares its listing's key. The database says which pictures go (spin_gone(), spins_prune()).
/// </summary>
public sealed class SpinStore(Db db, IMediaStore media, ILogger<SpinStore> log)
{
    public const string Folder = ListingsEndpoints.PhotoFolder;

    /// <summary>A spin's nth picture (0 is the first): spins/&lt;key&gt;/07.jpg.</summary>
    public static string FramePath(Guid key, int n) => string.Create(CultureInfo.InvariantCulture, $"spins/{key:D}/{n:00}.jpg");

    public static string[] FramePaths(Guid key, int frames) => [.. Enumerable.Range(0, Math.Max(0, frames)).Select((n) => FramePath(key, n))];

    /// <summary>Takes away pictures no listing has any more: { key, frames } (spin_gone()), or a list of them (spins_prune()).</summary>
    public async Task RemoveAsync(JsonNode? gone)
    {
        var all = gone is JsonArray list ? list.ToArray() : [gone];
        foreach (var g in all)
        {
            if (g is not JsonObject o || !Guid.TryParse((string?)o["key"], out var key)) continue;
            var frames = o["frames"] is JsonValue v && v.TryGetValue<int>(out var n) ? n : 0;
            if (frames > 0) await media.DeleteAsync(Folder, FramePaths(key, Math.Min(frames, Wording.Spins.Limits.MaxFrames)));
        }
    }

    /// <summary>The clock's tidy-up, once a day: spins 90 days after their listing ended, and their pictures once no listing has them.</summary>
    public async Task<int> PruneAsync()
    {
        var answer = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select spins_prune()::text") ?? "{}");
        var gone = answer?["gone"] as JsonArray ?? [];
        await RemoveAsync(gone);
        if (gone.Count > 0) log.LogInformation("Took away {Count} spins' pictures", gone.Count);
        return gone.Count;
    }
}
