using System.Collections.Frozen;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Services;

/// <summary>
/// One of the companies we ask things of: how it's recognised (its hosts), how long one try gets, how many of this server's
/// calls to it can be going at once, and an address of its own to ask whether it's there. Who it is and what stops without
/// it are src/lib/outside.ts' (<see cref="OutsideWords"/>).
/// </summary>
public sealed record OutsideCompany(string Key, IReadOnlyList<string> Hosts, int TryMs, int AtOnce, Uri? Probe = null);

/// <summary>
/// Which companies are watched, and how: the ones this server's set up to ask (Supabase's address, the search engine's and
/// Claude's are settings). Long enough for the slowest answer that's any use to whoever's waiting, and as many at once as
/// each one's for. A new company goes here and in src/lib/outside.ts (unit test `breaks` holds the two together).
/// </summary>
public static class OutsideCompanies
{
    public static IReadOnlyList<OutsideCompany> From(IConfiguration config)
    {
        static string[] Host(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? [u.Host] : [];
        static Uri? Probe(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? u : null;
        List<OutsideCompany> all =
        [
            new("stripe", ["api.stripe.com", "files.stripe.com"], 10_000, 64, new("https://api.stripe.com/")),
            new("twilio", ["api.twilio.com"], 10_000, 16, new("https://api.twilio.com/")),
            new("verify", ["verify.twilio.com"], 8_000, 32, new("https://verify.twilio.com/")),
            new("resend", ["api.resend.com"], 15_000, 16, new("https://api.resend.com/")),
            new("photos", ["storage.googleapis.com"], 60_000, 64, new("https://storage.googleapis.com/")),
            new("login", Host(config["Supabase:Url"]), 12_000, 100, Probe($"{config["Supabase:Url"]?.TrimEnd('/')}/auth/v1/health")),
            // (hundreds at once: a push is a moment each, over a few connections)
            new("apple-push", ["api.push.apple.com", "api.sandbox.push.apple.com"], 15_000, 500, new("https://api.push.apple.com/")),
            new("google-push", ["fcm.googleapis.com"], 15_000, 500, new("https://fcm.googleapis.com/")),
            new("courier", ["api.transdirect.com.au"], 20_000, 16, new("https://api.transdirect.com.au/")),
            new("search", Host(config["Search:Url"]), 30_000, 64, Probe(config["Search:Url"])),
            new("claude", ["api.anthropic.com", .. Host(config["Anthropic:BaseUrl"])], 90_000, 32, new("https://api.anthropic.com/")),
            new("vision", ["vision.googleapis.com"], 25_000, 8, new("https://vision.googleapis.com/")),
            new("youtube", ["www.youtube.com"], 6_000, 16, new("https://www.youtube.com/robots.txt")),
            new("pwned", ["api.pwnedpasswords.com"], 3_000, 32, new("https://api.pwnedpasswords.com/")),
            new("github", ["api.github.com"], 45_000, 8, new("https://api.github.com/")),
            new("osv", ["api.osv.dev"], 20_000, 4, new("https://api.osv.dev/")),
        ];
        return all.Select((c) => c with { Hosts = c.Hosts.Distinct(StringComparer.OrdinalIgnoreCase).ToArray() }).ToList();
    }
}

/// <summary>
/// A company didn't answer: it couldn't be reached, took too long, or has stopped answering so it isn't being asked just now.
/// An <see cref="HttpRequestException"/>, so whatever already copes with one copes with this. <see cref="Sent"/> says whether
/// what we asked could have reached it (then nobody knows whether it was done).
/// </summary>
public sealed class OutsideNoAnswerException(string company, bool sent, string why, Exception? inner = null) : HttpRequestException($"{company}: {why}", inner)
{
    public string Company { get; } = company;

    /// <summary>It was asked: false while it isn't being asked at all, so there's no use asking again straight away.</summary>
    public bool Asked => InnerException is not null;

    public bool Sent { get; } = sent;

    public string Why { get; } = why;
}

/// <summary>
/// Every company we ask things of, watched. One that's stopped answering costs everyone who needs it their whole wait, and
/// ties up the server while they wait, so: each try has a time limit; after five in a row without an answer (or half of the
/// last ten or more) it isn't asked for ten seconds, then one call goes to see, and the rests grow to a minute; and only so
/// many calls to one can be going at once, so a slow one never takes everything. Each server finds out for itself; what they
/// find is shared through the database (outside_say(), migration 176) for the pages, Site health and the status page.
/// </summary>
public sealed class Outside : IDisposable
{
    /// <summary>How long one request is given, when that isn't the company's usual (milliseconds, among the request's options).</summary>
    public static readonly HttpRequestOptionsKey<int> Within = new("tyrebiter.within");

    private readonly IReadOnlyList<OutsideLine> lines;
    private readonly FrozenDictionary<string, OutsideLine> byHost;

    public Outside(IReadOnlyList<OutsideCompany> companies, ILogger<Outside>? log = null, TimeProvider? clock = null)
    {
        lines = companies.Select((c) => new OutsideLine(c, log, clock ?? TimeProvider.System)).ToList();
        byHost = lines.SelectMany((l) => l.Company.Hosts.Select((h) => KeyValuePair.Create(h, l))).ToFrozenDictionary(StringComparer.OrdinalIgnoreCase);
    }

    private IReadOnlyList<JsonObject> shared = [];

    /// <summary>The company at an address, or null for one that isn't watched (a business's own shop, a feed's address).</summary>
    public OutsideLine? At(Uri? address) => address is not null && byHost.TryGetValue(address.Host, out var line) ? line : null;

    public OutsideLine? Of(string key) => lines.FirstOrDefault((l) => l.Company.Key == key);

    public IReadOnlyList<OutsideLine> Lines => lines;

    /// <summary>Who isn't answering, as every server has found (outside_now()): company, from, seen, calls, why.</summary>
    public IReadOnlyList<JsonObject> Shared
    {
        get => Volatile.Read(ref shared);
        set => Volatile.Write(ref shared, value);
    }

    /// <summary>Whether a company isn't answering, as far as this server or any other knows.</summary>
    public bool Down(string key) => Of(key)?.Shut == true || Shared.Any((x) => (string?)x["company"] == key);

    /// <summary>What to tell somebody who tries something it stops, or null while it's answering.</summary>
    public string? Said(string key) => Down(key) ? OutsideWords.Line(key) : null;

    /// <summary>What isn't working for members now, for the pages and the apps: each company's key and its line.</summary>
    public JsonArray Trouble() => new(OutsideWords.ForMembers.Where(Down).Select((k) => (JsonNode?)new JsonObject { ["key"] = k, ["line"] = OutsideWords.Line(k) }).ToArray());

    public void Dispose()
    {
        foreach (var line in lines) line.Dispose();
    }

    /// <summary>
    /// A connection's own handler: five seconds to connect (a company that's gone often takes calls and never answers them), and
    /// let go after two minutes, so one that moves to another address is found there.
    /// </summary>
    public static SocketsHttpHandler Handler(bool redirects = true) => new()
    {
        ConnectTimeout = TimeSpan.FromSeconds(5),
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        AllowAutoRedirect = redirects,
    };

    /// <summary>Whether what was sent could have got there: not when there was no connection to send it on.</summary>
    public static bool Reached(Exception e)
    {
        for (var x = e; x is not null; x = x.InnerException!)
        {
            switch (x)
            {
                case OutsideNoAnswerException o:
                    return o.Sent;
                case HttpRequestException { HttpRequestError: HttpRequestError.NameResolutionError or HttpRequestError.ConnectionError or HttpRequestError.SecureConnectionError or HttpRequestError.ProxyTunnelError }:
                case SocketException { SocketErrorCode: SocketError.ConnectionRefused or SocketError.HostUnreachable or SocketError.NetworkUnreachable or SocketError.HostNotFound or SocketError.TryAgain or SocketError.NoData }:
                case TimeoutException when x.Message.Contains("ConnectTimeout", StringComparison.Ordinal):
                    return false;
            }
        }
        return true;
    }
}

/// <summary>This server's own word on one company.</summary>
public sealed class OutsideLine(OutsideCompany company, ILogger? log, TimeProvider clock) : IDisposable
{
    private const int InARow = 5;
    private const int Enough = 10;
    private const long WindowMs = 30_000;
    private const int FirstRestMs = 10_000;
    private const int LongestRestMs = 60_000;
    private const int WaitMs = 2_000;

    private readonly Lock gate = new();
    private readonly SemaphoreSlim slots = new(company.AtOnce, company.AtOnce);
    private int row, asked, missed;
    private long since;
    private bool shut, looking, news, hopeful;
    private long again;
    private int rest = FirstRestMs;
    private int failures;
    private string? why;

    public OutsideCompany Company { get; } = company;

    private long Now => (long)clock.GetElapsedTime(0).TotalMilliseconds;

    public void Dispose() => slots.Dispose();

    /// <summary>It's stopped answering, and isn't being asked.</summary>
    public bool Shut
    {
        get { lock (gate) return shut && !hopeful; }
    }

    /// <summary>The others say it's answering again: the next call goes to see for itself, straight away.</summary>
    internal void HeardBack()
    {
        lock (gate)
            if (shut && !news && !hopeful) (hopeful, again) = (true, Now);
    }

    /// <summary>
    /// One call to it: <paramref name="wrong"/> says what's wrong with an answer that's no better than none ("503"), or null.
    /// Throws <see cref="OutsideNoAnswerException"/> when there's no answer, straight away while it isn't being asked.
    /// </summary>
    public async Task<T> CallAsync<T>(Func<CancellationToken, Task<T>> call, Func<T, string?> wrong, int? within = null, CancellationToken ct = default)
    {
        var ms = within ?? Company.TryMs;
        var look = Enter() ?? throw new OutsideNoAnswerException(Company.Key, sent: false, "it isn't answering, so it isn't being asked just now");
        var settled = false;
        try
        {
            if (!await slots.WaitAsync(WaitMs, ct)) throw new OutsideNoAnswerException(Company.Key, sent: false, "too many calls to it are going already");
            try
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(ms);
                T answer;
                try
                {
                    answer = await call(limit.Token);
                }
                catch (Exception e) when (!ct.IsCancellationRequested && e is HttpRequestException or OperationCanceledException or IOException or TimeoutException or SocketException)
                {
                    settled = true;
                    var said = limit.IsCancellationRequested ? $"no answer in {ms / 1000.0:0.#} seconds" : Outside.Reached(e) ? "the connection was lost" : "it can't be reached";
                    Missed(look, said);
                    throw new OutsideNoAnswerException(Company.Key, Outside.Reached(e), said, e);
                }
                settled = true;
                if (wrong(answer) is { } w) Missed(look, w);
                else Answered();
                return answer;
            }
            finally
            {
                slots.Release();
            }
        }
        finally
        {
            // whoever asked went away first, which says nothing about the company
            if (!settled && look)
                lock (gate) looking = false;
        }
    }

    /// <summary>Whether a call goes ahead (true: it's the one going to see), or null while it isn't being asked.</summary>
    private bool? Enter()
    {
        lock (gate)
        {
            if (!shut) return false;
            if (looking || Now < again) return null;
            looking = true;
            return true;
        }
    }

    private void Answered()
    {
        lock (gate)
        {
            row = 0;
            Count(miss: false);
            if (!shut) return;
            (shut, looking, rest, asked, missed, news, hopeful) = (false, false, FirstRestMs, 0, 0, !hopeful, false);
        }
        log?.LogWarning("{Company} is answering again", Company.Key);
    }

    private void Missed(bool look, string said)
    {
        bool closed;
        lock (gate)
        {
            failures++;
            why = said;
            row++;
            Count(miss: true);
            if (shut)
            {
                if (!look) return;
                looking = false;
                rest = Math.Min(rest * 2, LongestRestMs);
                again = Now + rest;
                // (it isn't back after all, for us: said again)
                if (hopeful) (hopeful, news) = (false, true);
                return;
            }
            closed = row >= InARow || (asked >= Enough && missed * 2 > asked);
            if (closed) (shut, looking, rest, again, news) = (true, false, FirstRestMs, Now + FirstRestMs, true);
        }
        if (closed) log?.LogError("{Company} isn't answering ({Why}): left alone for a while", Company.Key, said);
    }

    private void Count(bool miss)
    {
        var now = Now;
        if (now - since > WindowMs) (since, asked, missed) = (now, 0, 0);
        asked++;
        if (miss) missed++;
    }

    /// <summary>What's to tell the others: that it's stopped or come back, or (while it's stopped) how many more went without an answer.</summary>
    internal JsonObject? Say(bool still)
    {
        lock (gate)
        {
            if (!news && !(still && shut)) return null;
            news = false;
            var say = new JsonObject { ["company"] = Company.Key, ["down"] = shut };
            if (shut) (say["calls"], say["why"]) = (failures, why);
            failures = 0;
            return say;
        }
    }

    /// <summary>It couldn't be told after all.</summary>
    internal void Unsaid(int calls)
    {
        lock (gate)
        {
            news = true;
            failures += calls;
        }
    }
}

/// <summary>Every call to a watched company goes through this, whichever client makes it (HttpClient defaults in Program.cs).</summary>
public sealed class OutsideHandler(Outside outside) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        return outside.At(request.RequestUri) is { } line
            ? line.CallAsync((ct) => Broken.AsOneAsync(() => base.SendAsync(request, ct)), static (res) => Wrong(res.StatusCode), request.Options.TryGetValue(Outside.Within, out var ms) ? ms : null, cancellationToken)
            : Broken.AsOneAsync(() => base.SendAsync(request, cancellationToken));
    }

    /// <summary>An answer that's no better than none: the company's own trouble (500 and up), never a refusal or "slow down".</summary>
    internal static string? Wrong(HttpStatusCode status) => (int)status >= 500 && status != HttpStatusCode.NotImplemented ? $"it answered {(int)status}" : null;
}

/// <summary>
/// A connection that's reset the moment it's made comes out of .NET as a bare socket error, when everything else that can go wrong on the way is an
/// <see cref="HttpRequestException"/> (.NET 10; found by cutting a city off: tests/cities). It's one too from here on, so whatever copes with those
/// copes with it.
/// </summary>
public sealed class Broken : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => AsOneAsync(() => base.SendAsync(request, cancellationToken));

    internal static async Task<HttpResponseMessage> AsOneAsync(Func<Task<HttpResponseMessage>> send)
    {
        try
        {
            return await send();
        }
        catch (SocketException e)
        {
            throw new HttpRequestException(HttpRequestError.ConnectionError, e.Message, e);
        }
    }

    /// <summary>A client of its own for a job, which has no use for the watch on each company.</summary>
    public static HttpClient Client(SocketsHttpHandler handler) => new(new Broken { InnerHandler = handler }) { Timeout = Timeout.InfiniteTimeSpan };
}

/// <summary>Google's own library, through the same watch (photos, the status page, the map's file).</summary>
public sealed class OutsideGoogle(Outside outside) : Google.Apis.Http.HttpClientFactory
{
    protected override HttpMessageHandler CreateHandler(Google.Apis.Http.CreateHttpClientArgs args) => new OutsideHandler(outside) { InnerHandler = Outside.Handler() };
}

/// <summary>How often what's found is shared (<c>Outside:EveryMs</c>; 0: never, for tests that call <see cref="OutsideWatch.ShareAsync"/>).</summary>
public sealed class OutsideOptions
{
    public int EveryMs { get; set; } = 1000;
}

/// <summary>
/// Shares what each server finds (outside_say()): as soon as a company stops or comes back, every quarter of a minute while
/// it's stopped, and reads what the others have found every ten seconds. The clock asks one nobody's asked lately whether
/// it's back (<see cref="LookAsync"/>), so a quiet night never leaves it down for good.
/// </summary>
public sealed class OutsideWatch(Outside outside, Db db, IHttpClientFactory http, Microsoft.Extensions.Options.IOptions<OutsideOptions> options, ILogger<OutsideWatch> log) : BackgroundService
{
    private long told, read;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (options.Value.EveryMs <= 0) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(options.Value.EveryMs));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                var now = Environment.TickCount64;
                var still = now - told >= 15_000;
                if (still) told = now;
                await ShareAsync(still, now - read >= 10_000);
            }
        }
        catch (OperationCanceledException)
        {
            // the server's stopping
        }
    }

    /// <summary>Tells the others what's new (and, with <paramref name="still"/>, what still isn't answering), and hears what they've found.</summary>
    public async Task ShareAsync(bool still = false, bool hear = false)
    {
        var say = outside.Lines.Select((l) => (Line: l, Say: l.Say(still))).Where((x) => x.Say is not null).ToList();
        if (say.Count == 0 && !hear) return;
        try
        {
            var now = say.Count > 0
                ? await db.ScalarAsync(Caller.Service, "select outside_say($1)::text", [Db.Json(new JsonArray(say.Select((x) => (JsonNode?)x.Say!.DeepClone()).ToArray()).ToJsonString())])
                : await db.ScalarAsync(Caller.Service, "select outside_now()::text");
            Heard(now);
            read = Environment.TickCount64;
        }
        catch (Exception e) when (e is Npgsql.NpgsqlException or JsonException)
        {
            log.Log(DbTrouble.Level(e), "Which companies aren't answering couldn't be shared just now: {Why}", e.Message);
            foreach (var (line, x) in say) line.Unsaid((int?)x?["calls"] ?? 0);
        }
    }

    /// <summary>
    /// The clock, each minute: asks each one that isn't answering whether it's there now, and says so when it is. How many are back.
    /// Only one nobody's been let down by for a minute and a half: a company in trouble often still answers its front door, and
    /// while what we really ask of it is failing, that says nothing (the calls themselves find out when it's back).
    /// </summary>
    public async Task<int> LookAsync(CancellationToken ct = default)
    {
        await ShareAsync(hear: true);
        var keys = outside.Shared.Where((x) => (bool?)x["quiet"] == true).Select((x) => (string?)x["company"]).OfType<string>().Distinct(StringComparer.Ordinal).ToList();
        var there = await Task.WhenAll(keys.Select((key) => ThereAsync(key, ct)));
        var back = keys.Where((_, i) => there[i]).ToList();
        if (back.Count == 0) return 0;
        var now = await db.ScalarAsync(Caller.Service, "select outside_say($1)::text",
            [Db.Json(new JsonArray(back.Select((key) => (JsonNode)new JsonObject { ["company"] = key, ["down"] = false }).ToArray()).ToJsonString())], ct);
        Heard(now);
        return back.Count;
    }

    /// <summary>What they've all found: one this server had given up on, that nobody else has now, is asked again.</summary>
    private void Heard(string? now)
    {
        outside.Shared = (JsonNode.Parse(now ?? "[]") as JsonArray)?.OfType<JsonObject>().ToList() ?? [];
        var gone = outside.Shared.Select((x) => (string?)x["company"]).ToHashSet(StringComparer.Ordinal);
        foreach (var line in outside.Lines)
            if (!gone.Contains(line.Company.Key)) line.HeardBack();
    }

    /// <summary>Whether it answers: anything of its own will do. (One we don't use any more isn't in anybody's way.)</summary>
    private async Task<bool> ThereAsync(string key, CancellationToken ct)
    {
        if (outside.Of(key) is not { Company.Probe: { } probe }) return true;
        try
        {
            using var client = http.CreateClient("probe");
            using var req = new HttpRequestMessage(HttpMethod.Get, probe) { Version = HttpVersion.Version20, VersionPolicy = HttpVersionPolicy.RequestVersionOrLower };
            req.Headers.UserAgent.Add(new ProductInfoHeaderValue("Tyrebiter", "1.0"));
            using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            return OutsideHandler.Wrong(res.StatusCode) is null;
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException)
        {
            return false;
        }
    }
}
