using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Cities;

/// <summary>
/// Which city the edge sends people to: one word in a list of its own (infra/fastly.tf's "cities"), which every one of its machines
/// reads for itself. Changing it takes a few seconds and nothing else about the edge.
/// </summary>
public sealed class EdgeDoor(HttpClient http, CityOptions options)
{
    public const string Item = "in_charge";

    public bool Ready => options.EdgeService.Length > 0 && options.EdgeList.Length > 0 && options.EdgeToken is { Length: > 0 } and not "none";

    private string Url => $"{options.EdgeUrl}/service/{options.EdgeService}/dictionary/{options.EdgeList}/item/{Item}";

    /// <summary>The city it says, or null when it doesn't say any (then it's the first one: infra/fastly.tf).</summary>
    public async Task<string?> SaysAsync(CancellationToken ct) => (await AskAsync(HttpMethod.Get, null, ct))?["item_value"]?.ToString();

    public Task SendToAsync(string city, CancellationToken ct) => AskAsync(HttpMethod.Put, new Dictionary<string, string> { ["item_value"] = city }, ct);

    private async Task<JsonObject?> AskAsync(HttpMethod method, Dictionary<string, string>? body, CancellationToken ct)
    {
        for (var go = 1; ; go++)
        {
            string why;
            try
            {
                using var ask = new HttpRequestMessage(method, Url);
                ask.Headers.Add("Fastly-Key", options.EdgeToken);
                ask.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                if (body is not null) ask.Content = new FormUrlEncodedContent(body);
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromSeconds(10));
                using var answer = await http.SendAsync(ask, limit.Token);
                var said = await answer.Content.ReadAsStringAsync(limit.Token);
                if (answer.IsSuccessStatusCode) return JsonNode.Parse(said) as JsonObject;
                if (method == HttpMethod.Get && (int)answer.StatusCode == 404) return null;
                why = $"The edge's own controls answered {(int)answer.StatusCode}";
                if ((int)answer.StatusCode is < 500 and not 429) throw new CloudException(why);
            }
            catch (Exception e) when (e is HttpRequestException or IOException or JsonException || (e is OperationCanceledException && !ct.IsCancellationRequested))
            {
                why = "The edge's own controls didn't answer";
            }
            if (go == 6) throw new CloudException(why);
            await Task.Delay(TimeSpan.FromSeconds(Math.Min(go, 5)), ct);
        }
    }
}
