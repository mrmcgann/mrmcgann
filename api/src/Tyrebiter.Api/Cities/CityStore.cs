using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// Which city's in charge, kept outside both of them (a bucket Google keeps in Sydney and Melbourne at once): the turn goes up each time it
/// changes. A database says so too (settings 'city'), but one that's been cut off goes on saying what it always did, so what this says wins.
/// </summary>
/// <param name="City">The city in charge.</param>
/// <param name="Turn">How many times it's changed, from 1.</param>
/// <param name="Clusters">What the database is called in each city: one that's been made again has another name.</param>
public sealed record Marker(string City, int Turn, IReadOnlyDictionary<string, string> Clusters)
{
    public JsonObject Json(string by) => new()
    {
        ["city"] = City, ["turn"] = Turn, ["clusters"] = new JsonObject(Clusters.Select((x) => KeyValuePair.Create(x.Key, (JsonNode?)x.Value))),
        ["by"] = by, ["at"] = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture),
    };

    public static Marker? From(JsonObject? o) => o?["city"]?.ToString() is { Length: > 0 } city && (int?)o["turn"] is { } turn
        ? new Marker(city, turn, (o["clusters"] as JsonObject)?.ToDictionary((x) => x.Key, (x) => x.Value?.ToString() ?? "", StringComparer.Ordinal) ?? []) : null;
}

/// <summary>Something kept there, and which copy of it this is: a change says which copy it's made from, so two can never both be made.</summary>
public sealed record Kept(JsonObject Value, long Generation);

/// <summary>
/// The bucket both cities share: "in-charge.json" (<see cref="Marker"/>); "move.json", where a move that's going is up to, so another job can
/// carry on from there whatever's happened to the first, or to either database; and "look.json", what the last look at the other city found,
/// for whoever asked for it from GitHub. By Cloud Storage's own published addresses.
/// </summary>
public sealed class CityStore(HttpClient http, CityOptions options, CloudToken token)
{
    public const string InCharge = "in-charge.json", Moving = "move.json", Look = "look.json";

    public bool Ready => options.Bucket.Length > 0;

    /// <summary>What it says now, or null when there's nothing there yet. Throws when it can't be asked.</summary>
    public async Task<Kept?> ReadAsync(string name, CancellationToken ct)
    {
        using var ask = new HttpRequestMessage(HttpMethod.Get, $"{options.StorageUrl}/storage/v1/b/{options.Bucket}/o/{Uri.EscapeDataString(name)}?alt=media");
        ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await token.GetAsync(ct));
        ask.Headers.CacheControl = new CacheControlHeaderValue { NoStore = true };
        using var answer = await http.SendAsync(ask, ct);
        if (answer.StatusCode == HttpStatusCode.NotFound) return null;
        if (!answer.IsSuccessStatusCode) throw new CloudException($"The cities' bucket answered {(int)answer.StatusCode}");
        var said = JsonNode.Parse(await answer.Content.ReadAsStringAsync(ct)) as JsonObject ?? [];
        return new Kept(said, answer.Headers.TryGetValues("x-goog-generation", out var g) && long.TryParse(g.First(), out var n) ? n : 0);
    }

    /// <summary>
    /// Puts it there, if what's there is still the copy it was made from (0: nothing). Which copy it is now, or null when somebody else has changed
    /// it since.
    /// </summary>
    public async Task<long?> WriteAsync(string name, JsonObject value, long from, CancellationToken ct)
    {
        using var put = new HttpRequestMessage(HttpMethod.Post, $"{options.StorageUrl}/upload/storage/v1/b/{options.Bucket}/o?uploadType=media&name={Uri.EscapeDataString(name)}&ifGenerationMatch={from}")
        {
            Content = new StringContent(value.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        put.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await token.GetAsync(ct));
        using var answer = await http.SendAsync(put, ct);
        if (answer.StatusCode == HttpStatusCode.PreconditionFailed) return null;
        if (!answer.IsSuccessStatusCode) throw new CloudException($"The cities' bucket answered {(int)answer.StatusCode} to a change");
        return long.TryParse(JsonNode.Parse(await answer.Content.ReadAsStringAsync(ct))?["generation"]?.ToString(), out var n) ? n : 0;
    }
}
