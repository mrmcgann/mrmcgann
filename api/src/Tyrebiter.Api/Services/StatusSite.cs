using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Google.Cloud.Storage.V1;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>Where the status page kept apart from the site lives (Status__Bucket and Status__Url on Cloud Run).</summary>
public sealed class StatusSiteOptions
{
    /// <summary>The page's own bucket (Terraform's status bucket), which Google's load balancer serves at Url. Empty: off.</summary>
    public string Bucket { get; set; } = "";
    /// <summary>Its address (https://status.tyrebiter.com.au), which /status and Admin → Site status give.</summary>
    public string Url { get; set; } = "";
}

/// <summary>The status page's own server: a bucket only the API writes (and staff's notice from GitHub), read by anyone.</summary>
public interface IStatusStore
{
    bool Ready { get; }

    /// <summary>The SHA-256 a file was stored with ("" for one stored without it), or null when there's no such file.</summary>
    Task<string?> ShaAsync(string name, CancellationToken ct);

    /// <summary>Stores a file, replacing one of the same name, or only where there's none. Throws when it couldn't.</summary>
    Task PutAsync(string name, byte[] bytes, string contentType, string cacheControl, string sha, bool onlyIfNone, CancellationToken ct);

    /// <summary>A file's bytes, or null when there's none (or it's bigger than maxBytes). Throws when it couldn't be read.</summary>
    Task<byte[]?> GetAsync(string name, long maxBytes, CancellationToken ct);
}

/// <summary>Cloud Storage, written by the API's own service account (roles/storage.objectAdmin on the status bucket).</summary>
public sealed class CloudStatusStore(StorageClient client, string bucket) : IStatusStore
{
    public bool Ready => true;

    public async Task<string?> ShaAsync(string name, CancellationToken ct)
    {
        try
        {
            var o = await client.GetObjectAsync(bucket, name, cancellationToken: ct);
            return o.Metadata is { } m && m.TryGetValue("sha256", out var sha) ? sha : "";
        }
        catch (Google.GoogleApiException e) when (e.HttpStatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    public async Task PutAsync(string name, byte[] bytes, string contentType, string cacheControl, string sha, bool onlyIfNone, CancellationToken ct)
    {
        using var stream = new MemoryStream(bytes, writable: false);
        try
        {
            await client.UploadObjectAsync(new Google.Apis.Storage.v1.Data.Object
            {
                Bucket = bucket, Name = name, ContentType = contentType, CacheControl = cacheControl,
                Metadata = new Dictionary<string, string> { ["sha256"] = sha },
            }, stream, onlyIfNone ? new UploadObjectOptions { IfGenerationMatch = 0 } : null, ct);
        }
        catch (Google.GoogleApiException e) when (onlyIfNone && e.HttpStatusCode == HttpStatusCode.PreconditionFailed)
        {
            // there's one already: it stays as it is
        }
    }

    public async Task<byte[]?> GetAsync(string name, long maxBytes, CancellationToken ct)
    {
        try
        {
            var o = await client.GetObjectAsync(bucket, name, cancellationToken: ct);
            if (o.Size is { } size && size > (ulong)Math.Max(0, maxBytes)) return null;
            using var stream = new MemoryStream();
            await client.DownloadObjectAsync(bucket, name, stream, cancellationToken: ct);
            return stream.Length > maxBytes ? null : stream.ToArray();
        }
        catch (Google.GoogleApiException e) when (e.HttpStatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }
}

/// <summary>No page kept apart (development and tests, or before it's set up): nothing to write to.</summary>
public sealed class NoStatusStore : IStatusStore
{
    public bool Ready => false;
    public Task<string?> ShaAsync(string name, CancellationToken ct) => Task.FromResult<string?>(null);
    public Task PutAsync(string name, byte[] bytes, string contentType, string cacheControl, string sha, bool onlyIfNone, CancellationToken ct) =>
        throw new InvalidOperationException("The status page kept apart from the site isn't set up (Status__Bucket)");
    public Task<byte[]?> GetAsync(string name, long maxBytes, CancellationToken ct) => Task.FromResult<byte[]?>(null);
}

/// <summary>
/// The status page kept apart from the site (status.&lt;domain&gt;; docs/legal-basis.md section 56): a bucket of its own
/// behind Google's own load balancer and CDN, never Fastly, Cloud Run or the database, so members can see what's happening
/// even when Tyrebiter itself is down. This keeps it up to date: the page's own files (Status/, from
/// scripts/export-status-site.mjs, with the site's address put in) each time the API starts, and status.json (what
/// status_page() says, migration 101, and how to reach us) whenever it changes and at least every few minutes besides, so
/// the page can tell when the API has stopped (src/lib/statusSite.ts). The clock does it every minute, and staff changing
/// what's posted straight away (Kick). It never writes staff's notice (notice.json, from GitHub when the site can't be
/// used at all), but "null" where there's none, and to take one down. Site health hears how it went ('status_site' and
/// 'status_site_error').
/// </summary>
public sealed class StatusSite(IStatusStore store, Db db, HealthMarks marks, IOptions<SiteOptions> site, IOptions<StatusSiteOptions> options, ILogger<StatusSite> log)
    : IDisposable
{
    /// <summary>A file of the page: its name, type, how long it's kept, and what's in it.</summary>
    public sealed record StatusFile(string Name, string Type, string Cache, byte[] Bytes);

    public const string NoticeFile = "notice.json";
    public const string StatusFileName = "status.json";
    /// <summary>notice.json at its biggest: a title and a sentence or two (anything bigger isn't one).</summary>
    public const long NoticeMax = 16_384;
    /// <summary>What status.json and notice.json are, and how long browsers and the CDN keep each.</summary>
    public const string JsonType = "application/json; charset=utf-8";
    public const string JsonCache = "public, max-age=30";
    private static readonly byte[] NoNotice = "null\n"u8.ToArray();

    /// <summary>The page's files as the export wrote them (Status/files.json), index.html last.</summary>
    internal static IReadOnlyList<StatusFile> Template { get; } = LoadTemplate();

    private readonly SemaphoreSlim gate = new(1, 1);
    private IReadOnlyList<StatusFile>? files;
    private bool filesUp;
    private string? lastSaid;
    private long lastWrittenTick;
    private DateTimeOffset? lastWritten;
    private int kicked;

    public bool Ready => store.Ready;

    public void Dispose() => gate.Dispose();

    /// <summary>The page's address, once it's set up (https://status.&lt;domain&gt;).</summary>
    public string? Url => options.Value.Url is { Length: > 0 } u ? u : null;

    /// <summary>The page's files with the site's address in index.html (the logo's link).</summary>
    internal IReadOnlyList<StatusFile> Files => files ??= Template.Select((f) => f.Name != "index.html" ? f : f with
    {
        Bytes = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(f.Bytes).Replace("__SITE__", WebUtility.HtmlEncode(site.Value.SiteUrl), StringComparison.Ordinal)),
    }).ToList();

    private static List<StatusFile> LoadTemplate()
    {
        var assembly = Assembly.GetExecutingAssembly();
        byte[] Read(string name)
        {
            using var stream = assembly.GetManifestResourceStream($"status/{name}")
                ?? throw new InvalidOperationException($"status/{name} is missing: run scripts/export-status-site.mjs");
            using var copy = new MemoryStream();
            stream.CopyTo(copy);
            return copy.ToArray();
        }
        var listed = JsonNode.Parse(Read("files.json"))?["files"] as JsonArray ?? throw new InvalidOperationException("status/files.json lists nothing");
        return listed.Select((f) => new StatusFile(Text(f?["name"]), Text(f?["type"]), Text(f?["cache"]), Read(Text(f?["name"])))).ToList();
    }

    /// <summary>A string from JSON, trimmed ("" for anything else).</summary>
    private static string Text(JsonNode? v) => v is JsonValue j && j.GetValueKind() == JsonValueKind.String ? ((string?)j ?? "").Trim() : "";

    /// <summary>The SHA-256 a file is stored with, so it's only uploaded when it's changed.</summary>
    public static string Sha(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    /// <summary>What a status.json says, apart from when (so one that says the same isn't written again until the heartbeat).</summary>
    private static string Said(JsonObject page)
    {
        var copy = (JsonObject)page.DeepClone();
        copy.Remove("at");
        return copy.ToJsonString();
    }

    /// <summary>notice.json as the page reads it (readNotice() in src/lib/statusSite.ts): a title and words, and when; else null.</summary>
    public static JsonObject? Notice(byte[]? bytes)
    {
        if (bytes is null) return null;
        try
        {
            if (JsonNode.Parse(bytes) is not JsonObject n) return null;
            var (title, body, at) = (Text(n["title"]), Text(n["body"]), Text(n["at"]));
            if (title.Length == 0 || body.Length == 0) return null;
            var when = DateTimeOffset.TryParse(at, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _) ? at : null;
            return new JsonObject { ["title"] = title, ["body"] = body, ["at"] = when };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Puts the page up to date: its own files once each time the API starts (each only when what's stored differs), and
    /// status.json whenever what it says has changed (force: straight after staff changed it) or the heartbeat's due.
    /// True when status.json was written. Never throws: how it went is kept for Site health.
    /// </summary>
    public async Task<bool> PublishAsync(bool force = false, CancellationToken ct = default)
    {
        if (!store.Ready)
        {
            await marks.MarkAsync("status_site", new JsonObject { ["ready"] = false });
            return false;
        }
        await gate.WaitAsync(ct);
        try
        {
            if (!filesUp)
            {
                // "there's no notice", so the page's every-minute read never meets a missing file; never over one staff put up
                await store.PutAsync(NoticeFile, NoNotice, JsonType, JsonCache, Sha(NoNotice), onlyIfNone: true, ct);
                foreach (var f in Files)
                {
                    var sha = Sha(f.Bytes);
                    if (await store.ShaAsync(f.Name, ct) != sha) await store.PutAsync(f.Name, f.Bytes, f.Type, f.Cache, sha, onlyIfNone: false, ct);
                }
                filesUp = true;
            }
            var page = JsonNode.Parse(await db.ScalarAsync(Caller.Anon, "select status_page()::text", ct: ct) ?? "null") as JsonObject
                ?? throw new InvalidOperationException("status_page() said nothing");
            page["contact"] = new JsonObject { ["site"] = site.Value.SiteUrl, ["email"] = site.Value.SupportEmail, ["phone"] = site.Value.Phone };
            var said = Said(page);
            var written = false;
            if (force || said != lastSaid || Environment.TickCount64 - lastWrittenTick >= StatusSiteTimes.HeartbeatSeconds * 1000L)
            {
                var bytes = Encoding.UTF8.GetBytes(page.ToJsonString());
                await store.PutAsync(StatusFileName, bytes, JsonType, JsonCache, Sha(bytes), onlyIfNone: false, ct);
                (lastSaid, lastWrittenTick, lastWritten, written) = (said, Environment.TickCount64, DateTimeOffset.UtcNow, true);
            }
            var notice = Notice(await store.GetAsync(NoticeFile, NoticeMax, ct));
            await marks.MarkAsync("status_site", new JsonObject
            {
                ["ready"] = true, ["url"] = Url, ["written"] = lastWritten?.ToString("O"), ["notice"] = notice?["title"]?.DeepClone(),
            });
            return written;
        }
        catch (Exception e) when (e is Google.GoogleApiException or HttpRequestException or IOException or TaskCanceledException or NpgsqlException or InvalidOperationException or JsonException)
        {
            filesUp = false;
            log.LogWarning(e, "The status page kept apart from the site couldn't be updated");
            await marks.MarkAsync("status_site_error", new JsonObject { ["error"] = Cut(e.Message) });
            return false;
        }
        finally
        {
            gate.Release();
        }
    }

    private static string Cut(string s) => s.Length <= 200 ? s : s[..199] + "…";

    /// <summary>After staff change what's posted (a post, an update, closes moved), the page follows in the background.</summary>
    public void Kick()
    {
        if (!store.Ready || Interlocked.Exchange(ref kicked, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(250);
                Interlocked.Exchange(ref kicked, 0);
                await PublishAsync(force: true);
            }
            catch (Exception e)
            {
                Interlocked.Exchange(ref kicked, 0);
                log.LogWarning(e, "The status page kept apart waits for the clock");
            }
        });
    }

    /// <summary>When status.json was last written there (its "at"), or null (none yet, or it's not set up). Throws when it
    /// couldn't be read.</summary>
    public async Task<string?> UpdatedAsync(CancellationToken ct)
    {
        if (!store.Ready || await store.GetAsync(StatusFileName, 1_000_000, ct) is not { } bytes) return null;
        try
        {
            return JsonNode.Parse(bytes) is JsonObject page ? Text(page["at"]) is { Length: > 0 } at ? at : null : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>The notice staff put up from GitHub, as the page shows it, or null (none, or it's not set up). Throws when
    /// it couldn't be read.</summary>
    public async Task<JsonObject?> NoticeAsync(CancellationToken ct) => store.Ready ? Notice(await store.GetAsync(NoticeFile, NoticeMax, ct)) : null;

    /// <summary>Takes the notice down ("null", which the page reads as none): staff, once the site's working again.</summary>
    public Task RemoveNoticeAsync(CancellationToken ct) => store.PutAsync(NoticeFile, NoNotice, JsonType, JsonCache, Sha(NoNotice), onlyIfNone: false, ct);
}
