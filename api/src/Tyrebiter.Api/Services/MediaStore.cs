using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Google.Cloud.Storage.V1;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Where listing photos are kept. In production that's Cloud Storage (Media__Bucket: the media bucket Terraform makes,
/// which Fastly serves at /media); while the Next.js site still runs, it can be its Supabase Storage (Supabase__Url and
/// Supabase__ServiceKey). A photo is "&lt;folder&gt;/&lt;path&gt;" (lot-photos/123/….jpg) in both, so its address is
/// Site__PhotoBase/lot-photos/… either way. Only the API stores and removes photos.
/// </summary>
public interface IMediaStore
{
    /// <summary>Stores a photo; false when it couldn't be.</summary>
    Task<bool> PutAsync(string folder, string path, byte[] bytes, string contentType);

    /// <summary>Removes photos (a failure is logged, never shown: the website does the same).</summary>
    Task DeleteAsync(string folder, IReadOnlyCollection<string> paths);
}

/// <summary>Cloud Storage, written by the API's own service account (roles/storage.objectAdmin on the media bucket).</summary>
public sealed class CloudStorageMedia(StorageClient client, string bucket, ILogger<CloudStorageMedia> log) : IMediaStore
{
    /// <summary>The same hour Supabase Storage gives a photo, so a removed one stops showing as soon on either.</summary>
    public const string CacheControl = "public, max-age=3600";

    public async Task<bool> PutAsync(string folder, string path, byte[] bytes, string contentType)
    {
        try
        {
            using var stream = new MemoryStream(bytes, writable: false);
            // never replaces a photo: each one's name is new (ifGenerationMatch 0: only if nothing has that name)
            await client.UploadObjectAsync(new Google.Apis.Storage.v1.Data.Object
            {
                Bucket = bucket, Name = $"{folder}/{path}", ContentType = contentType, CacheControl = CacheControl,
            }, stream, new UploadObjectOptions { IfGenerationMatch = 0 });
            return true;
        }
        catch (Exception e) when (e is Google.GoogleApiException or HttpRequestException or IOException or TaskCanceledException)
        {
            log.LogError(e, "Cloud Storage didn't store {Folder}/{Path}", folder, path);
            return false;
        }
    }

    public async Task DeleteAsync(string folder, IReadOnlyCollection<string> paths)
    {
        foreach (var path in paths)
        {
            try
            {
                await client.DeleteObjectAsync(bucket, $"{folder}/{path}");
            }
            catch (Google.GoogleApiException e) when (e.HttpStatusCode == System.Net.HttpStatusCode.NotFound)
            {
                // gone already
            }
            catch (Exception e) when (e is Google.GoogleApiException or HttpRequestException or IOException or TaskCanceledException)
            {
                log.LogWarning(e, "Cloud Storage didn't remove {Folder}/{Path}", folder, path);
            }
        }
    }
}

/// <summary>Supabase Storage (the buckets the Next.js site writes to), with the service key, as supabase-js sends it.</summary>
public sealed class SupabaseMedia(HttpClient http, string url, string serviceKey, ILogger<SupabaseMedia> log) : IMediaStore
{
    private HttpRequestMessage Request(HttpMethod method, string path, HttpContent content)
    {
        var req = new HttpRequestMessage(method, new Uri($"{url.TrimEnd('/')}/storage/v1/object/{path}")) { Content = content };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", serviceKey);
        req.Headers.Add("apikey", serviceKey);
        return req;
    }

    public async Task<bool> PutAsync(string folder, string path, byte[] bytes, string contentType)
    {
        var body = new ByteArrayContent(bytes);
        body.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        using var req = Request(HttpMethod.Post, $"{folder}/{path}", body);
        req.Headers.Add("x-upsert", "false");
        req.Headers.CacheControl = new CacheControlHeaderValue { MaxAge = TimeSpan.FromHours(1) };
        try
        {
            using var res = await http.SendAsync(req);
            if (!res.IsSuccessStatusCode) log.LogError("Supabase Storage didn't store {Folder}/{Path}: {Status}", folder, path, (int)res.StatusCode);
            return res.IsSuccessStatusCode;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            log.LogError(e, "Supabase Storage didn't store {Folder}/{Path}", folder, path);
            return false;
        }
    }

    public async Task DeleteAsync(string folder, IReadOnlyCollection<string> paths)
    {
        if (paths.Count == 0) return;
        using var req = Request(HttpMethod.Delete, folder, new StringContent(JsonSerializer.Serialize(new { prefixes = paths }), Encoding.UTF8, "application/json"));
        try
        {
            using var res = await http.SendAsync(req);
            if (!res.IsSuccessStatusCode) log.LogWarning("Supabase Storage didn't remove {Count} from {Folder}: {Status}", paths.Count, folder, (int)res.StatusCode);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            log.LogWarning(e, "Supabase Storage didn't remove {Count} from {Folder}", paths.Count, folder);
        }
    }
}

/// <summary>Nowhere set up to keep photos: adding one says it couldn't be stored.</summary>
public sealed class NoMedia : IMediaStore
{
    public Task<bool> PutAsync(string folder, string path, byte[] bytes, string contentType) => Task.FromResult(false);
    public Task DeleteAsync(string folder, IReadOnlyCollection<string> paths) => Task.CompletedTask;
}
