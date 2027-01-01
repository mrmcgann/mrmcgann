using System.Globalization;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Tests;

/// <summary>What our servers have written down, read for what's new since something began (Early/Logs.cs), and the certificate somebody's shown (Early/Coming.cs).</summary>
public sealed class LogsTests
{
    private static readonly DateTimeOffset Began = DateTimeOffset.Parse("2027-01-06T04:05:00Z", CultureInfo.InvariantCulture);

    private sealed class Google : HttpMessageHandler
    {
        public List<JsonObject> Asked { get; } = [];
        public Queue<JsonArray> Pages { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("https://logs.example/v2/entries:list", request.RequestUri!.ToString());
            Assert.Equal("Bearer a-token", request.Headers.Authorization!.ToString());
            Asked.Add(JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancellationToken))!.AsObject());
            return new HttpResponseMessage { Content = new StringContent(new JsonObject { ["entries"] = Pages.Dequeue() }.ToJsonString(), Encoding.UTF8, "application/json") };
        }
    }

    private static JsonObject Line(double minutes, string service, string severity, string said) => new()
    {
        ["timestamp"] = Began.AddMinutes(minutes).UtcDateTime.ToString("o", CultureInfo.InvariantCulture), ["severity"] = severity, ["resource"] = new JsonObject { ["type"] = "cloud_run_revision", ["labels"] = new JsonObject { ["service_name"] = service } }, ["jsonPayload"] = new JsonObject { ["message"] = said },
    };

    [Fact]
    public async Task OnlyWhatsNewOrFarCommonerIsSaidWithNobodysDetails()
    {
        var google = new Google();
        // the hour before: one kind of warning, twenty times
        google.Pages.Enqueue(new JsonArray([.. Enumerable.Range(0, 20).Select((i) => (JsonNode)Line(-60 + i, "api", "WARNING", $"The queue had {i} waiting"))]));
        google.Pages.Enqueue(new JsonArray(
        [
            .. Enumerable.Range(0, 3).Select((i) => (JsonNode)Line(i, "api", "WARNING", $"The queue had {i + 40} waiting")),
            .. Enumerable.Range(0, 9).Select((i) => (JsonNode)Line(i, "api", "ERROR", $"Bid {1000 + i} for pia@example.com failed: column \"max_plain\" does not exist\n   at Trade.Bid()")),
            new JsonObject { ["timestamp"] = Began.AddMinutes(2).UtcDateTime.ToString("o", CultureInfo.InvariantCulture), ["severity"] = "ERROR", ["resource"] = new JsonObject { ["labels"] = new JsonObject { ["service_name"] = "web" } }, ["httpRequest"] = new JsonObject { ["requestMethod"] = "GET", ["requestUrl"] = "https://tyrebiter.com.au/lot/10432?secret=1", ["status"] = 502, ["latency"] = "9.1s" } },
        ]));
        var logs = new CloudLogs(new HttpClient(google), new CloudToken("a-token"), "tyrebiter", "https://logs.example");
        Assert.True(logs.Ready);
        var said = await logs.NewSinceAsync(Began, Began.AddMinutes(10));

        Assert.StartsWith("Warnings and faults since 2:02 pm (Brisbane), against the hour before: 13 lines since, 20 before.\n\n[api] ERROR, 9 times from 2:05 pm to 2:13 pm, never in the hour before:\nBid 1000 for ", said, StringComparison.Ordinal);
        Assert.Contains("column \"max_plain\" does not exist", said, StringComparison.Ordinal);
        Assert.Contains("[web] ERROR, 1 time from 2:07 pm to 2:07 pm, never in the hour before:\nGET /lot/", said, StringComparison.Ordinal);
        Assert.Contains("answered 502 after 9.1s", said, StringComparison.Ordinal);
        Assert.DoesNotContain("The queue had", said, StringComparison.Ordinal);
        Assert.DoesNotContain("pia@example.com", said, StringComparison.Ordinal);
        Assert.DoesNotContain("secret", said, StringComparison.Ordinal);
        // the two sides are the same project's, an hour before and up to now, and only what's a fault of ours
        Assert.Equal(["timestamp>=\"2027-01-06T03:02:00Z\" AND timestamp<\"2027-01-06T04:02:00Z\"", "timestamp>=\"2027-01-06T04:02:00Z\" AND timestamp<\"2027-01-06T04:15:00Z\""], google.Asked.Select((a) => string.Join(" AND ", a["filter"]!.ToString().Split(" AND ").Take(2))));
        Assert.All(google.Asked, (a) => Assert.Contains("NOT httpRequest.status<500", a["filter"]!.ToString(), StringComparison.Ordinal));
    }

    [Fact]
    public async Task WithNothingNewItSaysSo()
    {
        var google = new Google();
        google.Pages.Enqueue([]);
        google.Pages.Enqueue([]);
        Assert.EndsWith("Nothing's being written now that wasn't being written before it.", await new CloudLogs(new HttpClient(google), new CloudToken("a-token"), "tyrebiter", "https://logs.example").NewSinceAsync(Began, Began.AddMinutes(10)), StringComparison.Ordinal);
        Assert.False(new NoLogs().Ready);
    }

    [Fact]
    public async Task ACertificateNobodyShouldTakeIsReadAndTurnedDown()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var ask = new CertificateRequest("CN=tyrebiter.example", key, HashAlgorithmName.SHA256);
        var ends = new DateTimeOffset(DateTime.UtcNow.Date.AddDays(40), TimeSpan.Zero);
        using var made = ask.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), ends);
        using var certificate = X509CertificateLoader.LoadPkcs12(made.Export(X509ContentType.Pkcs12), null);
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var turnedDown = Task.Run(async () =>
        {
            using var line = await listener.AcceptTcpClientAsync();
            await using var tls = new SslStream(line.GetStream());
            try
            {
                await tls.AuthenticateAsServerAsync(certificate);
                // (it's only found out once it's read from, when the other side's gone)
                return await tls.ReadAsync(new byte[1]) == 0;
            }
            catch (Exception e) when (e is IOException or System.Security.Authentication.AuthenticationException)
            {
                return true;
            }
        });
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var shown = await Certificates.ShownAsync("localhost", port);
        Assert.Equal(new Certificate(ends, false), shown);
        Assert.True(await turnedDown);
        listener.Stop();
        Assert.Null(await Certificates.ShownAsync("localhost", port));
    }
}
