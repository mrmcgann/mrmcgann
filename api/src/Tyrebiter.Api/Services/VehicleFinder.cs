using System.Globalization;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Google.Apis.Auth.OAuth2;

namespace Tyrebiter.Api.Services;

/// <summary>One thing Google Cloud Vision found in a picture: its name (in English), how sure it is (0 to 1), and its box
/// as shares of the picture (from the left and top, wide and high), each to four places.</summary>
public sealed record FoundObject(string Name, double Score, double X, double Y, double W, double H);

/// <summary>
/// Where things are in a spin's pictures, for the background blur (migration 144; register section 93): Google Cloud
/// Vision's object localization, its online annotate (16 pictures a request, each looked at in memory and not kept, nor
/// used to train Google's models: its data usage FAQ). The dealer's device picks what's listed from what's found
/// (src/lib/spinBlur.ts) and does the blurring itself.
/// </summary>
public interface IVehicleFinder
{
    /// <summary>Whether it's set up here (Vision__On on Cloud Run, where the API's own service account signs in).</summary>
    bool Ready { get; }

    /// <summary>Each picture's things found, in the pictures' order (none for one Google couldn't read).</summary>
    Task<IReadOnlyList<IReadOnlyList<FoundObject>>> FindAsync(IReadOnlyList<byte[]> pictures, CancellationToken cancel = default);
}

/// <summary>Without it (development, and anywhere Vision__On isn't set): the blur isn't offered.</summary>
public sealed class NoVehicleFinder : IVehicleFinder
{
    public bool Ready => false;

    public Task<IReadOnlyList<IReadOnlyList<FoundObject>>> FindAsync(IReadOnlyList<byte[]> pictures, CancellationToken cancel = default) =>
        throw new InvalidOperationException("Google Cloud Vision isn't set up here.");
}

/// <summary>Vision__On ("true" from Terraform once the API is enabled), and Vision__ServiceAccount where the API isn't on
/// Google Cloud (a key's JSON, or the same in base64; else the API's own service account signs in).</summary>
public sealed class VisionOptions
{
    public bool On { get; set; }
    public string ServiceAccount { get; set; } = "";
    public string Endpoint { get; set; } = "https://vision.googleapis.com";
}

public sealed class VisionVehicleFinder(HttpClient http, VisionOptions options, Func<CancellationToken, Task<string>>? accessToken = null) : IVehicleFinder
{
    private const string Scope = "https://www.googleapis.com/auth/cloud-vision";
    /// <summary>Cloud Vision's most pictures a request (its images:annotate limit).</summary>
    public const int PerRequest = 16;
    private GoogleCredential? credential;

    public bool Ready => true;

    private async Task<string> TokenAsync(CancellationToken cancel)
    {
        if (accessToken is not null) return await accessToken(cancel);
        if (credential is null)
        {
            GoogleCredential c;
            if (options.ServiceAccount.Length > 0)
            {
                var key = options.ServiceAccount;
                var json = key.TrimStart().StartsWith('{') ? key : Encoding.UTF8.GetString(Convert.FromBase64String(key));
                c = CredentialFactory.FromJson<ServiceAccountCredential>(json).ToGoogleCredential();
            }
            else
            {
                c = await GoogleCredential.GetApplicationDefaultAsync(cancel);
            }
            credential = c.CreateScoped(Scope);
        }
        return await ((ITokenAccess)credential).GetAccessTokenForRequestAsync(null, cancel);
    }

    /// <summary>A request's body: each picture's bytes, asked for the things in it (10 at most each).</summary>
    internal static JsonObject Request(IEnumerable<byte[]> pictures) => new()
    {
        ["requests"] = new JsonArray([.. pictures.Select((p) => (JsonNode)new JsonObject
        {
            ["image"] = new JsonObject { ["content"] = Convert.ToBase64String(p) },
            ["features"] = new JsonArray(new JsonObject { ["type"] = "OBJECT_LOCALIZATION", ["maxResults"] = 10 }),
        })]),
    };

    public async Task<IReadOnlyList<IReadOnlyList<FoundObject>>> FindAsync(IReadOnlyList<byte[]> pictures, CancellationToken cancel = default)
    {
        var all = new List<IReadOnlyList<FoundObject>>(pictures.Count);
        foreach (var batch in pictures.Chunk(PerRequest))
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, new Uri($"{options.Endpoint.TrimEnd('/')}/v1/images:annotate"))
            {
                Content = new StringContent(Request(batch).ToJsonString(), Encoding.UTF8, "application/json"),
            };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await TokenAsync(cancel));
            using var res = await http.SendAsync(req, cancel);
            var text = await res.Content.ReadAsStringAsync(cancel);
            if (!res.IsSuccessStatusCode) throw new HttpRequestException($"Cloud Vision answered {(int)res.StatusCode}", null, res.StatusCode);
            var responses = JsonNode.Parse(text)?["responses"] as JsonArray ?? [];
            for (var i = 0; i < batch.Length; i++) all.Add(Read(i < responses.Count ? responses[i] : null));
        }
        return all;
    }

    private static double Num(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d) ? d : 0;

    private static double Round4(double v) => Math.Round(v, 4, MidpointRounding.AwayFromZero);

    /// <summary>One picture's answer: each thing found and its box from its corners (Google leaves out a corner's 0), or
    /// nothing for a picture it couldn't read.</summary>
    internal static IReadOnlyList<FoundObject> Read(JsonNode? response)
    {
        if (response is null || response["error"] is not null) return [];
        var list = new List<FoundObject>();
        foreach (var o in response["localizedObjectAnnotations"] as JsonArray ?? [])
        {
            var corners = (o?["boundingPoly"]?["normalizedVertices"] as JsonArray ?? []).Select((v) => (X: Math.Clamp(Num(v?["x"]), 0, 1), Y: Math.Clamp(Num(v?["y"]), 0, 1))).ToList();
            if (o is null || corners.Count == 0) continue;
            double x0 = corners.Min((c) => c.X), y0 = corners.Min((c) => c.Y), x1 = corners.Max((c) => c.X), y1 = corners.Max((c) => c.Y);
            if (x1 <= x0 || y1 <= y0) continue;
            var name = (o["name"] as JsonValue)?.TryGetValue<string>(out var n) == true ? n : "";
            list.Add(new FoundObject(name.Length > 60 ? name[..60] : name, Round4(Math.Clamp(Num(o["score"]), 0, 1)), Round4(x0), Round4(y0), Round4(x1 - x0), Round4(y1 - y0)));
        }
        return list;
    }

    /// <summary>The answer the website reads (Found in src/lib/spinBlur.ts): each picture's things, each with its name,
    /// how sure and its box.</summary>
    public static JsonArray Answer(IReadOnlyList<IReadOnlyList<FoundObject>> found) =>
        new([.. found.Select((list) => (JsonNode)new JsonArray([.. list.Select((f) => (JsonNode)new JsonObject
        {
            ["name"] = f.Name,
            ["score"] = f.Score,
            ["box"] = new JsonArray(f.X, f.Y, f.W, f.H),
        })]))]);

    public override string ToString() => string.Create(CultureInfo.InvariantCulture, $"Cloud Vision at {options.Endpoint}");
}
