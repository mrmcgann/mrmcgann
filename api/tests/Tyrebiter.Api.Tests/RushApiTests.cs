using System.Collections.Concurrent;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// The line between the API and the database, which a test can cut and mend: everything going through it stops at once, and
/// nothing new gets through, as when the database fails over to its standby. Or stick: every call's taken, and none is ever
/// answered, which is worse.
/// </summary>
internal sealed class Cable : IAsyncDisposable
{
    private readonly TcpListener listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource stop = new();
    private readonly ConcurrentDictionary<Socket, bool> open = new();
    private readonly NpgsqlConnectionStringBuilder to = new(TestDatabase.ApiConnectionString);
    private volatile bool cut, stuck;

    public Cable()
    {
        listener.Start();
        _ = AcceptAsync();
    }

    /// <summary>The database, by way of this.</summary>
    public string ConnectionString => new NpgsqlConnectionStringBuilder(TestDatabase.ApiConnectionString) { Host = "127.0.0.1", Port = ((IPEndPoint)listener.LocalEndpoint).Port }.ConnectionString;

    public void Cut()
    {
        cut = true;
        foreach (var s in open.Keys) s.Dispose();
        open.Clear();
    }

    public void Stick() => stuck = true;

    public void Mend() => cut = stuck = false;

    private async Task AcceptAsync()
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                var near = await listener.AcceptSocketAsync(stop.Token);
                if (cut) near.Dispose();
                else _ = CarryAsync(near);
            }
            catch (SocketException)
            {
                // whoever was calling hung up first
            }
            catch (Exception e) when (e is OperationCanceledException or ObjectDisposedException)
            {
                // the test's over
                return;
            }
        }
    }

    private async Task CarryAsync(Socket near)
    {
        var host = (to.Host ?? "localhost").Split(',')[0];
        using var far = host.StartsWith('/') ? new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified) : new Socket(SocketType.Stream, ProtocolType.Tcp);
        using (near)
        {
            try
            {
                if (host.StartsWith('/')) await far.ConnectAsync(new UnixDomainSocketEndPoint($"{host}/.s.PGSQL.{to.Port}"));
                else await far.ConnectAsync(host, to.Port);
                open[near] = open[far] = true;
                if (cut) return;
                await Task.WhenAny(CopyAsync(near, far), CopyAsync(far, near));
            }
            catch (Exception e) when (e is SocketException or ObjectDisposedException or IOException)
            {
                // cut
            }
            finally
            {
                open.TryRemove(near, out _);
                open.TryRemove(far, out _);
            }
        }
    }

    private async Task CopyAsync(Socket from, Socket to)
    {
        var buffer = new byte[64 * 1024];
        try
        {
            for (int n; (n = await from.ReceiveAsync(buffer, SocketFlags.None)) > 0;)
            {
                while (stuck && !stop.IsCancellationRequested) await Task.Delay(20);
                for (var sent = 0; sent < n;) sent += await to.SendAsync(buffer.AsMemory(sent, n - sent), SocketFlags.None);
            }
        }
        catch (Exception e) when (e is SocketException or ObjectDisposedException)
        {
            // cut, or one end has gone
        }
    }

    public async ValueTask DisposeAsync()
    {
        await stop.CancelAsync();
        listener.Stop();
        Cut();
        stop.Dispose();
    }
}

/// <summary>
/// A launch-day rush (migration 175; tests/load is the test at full size): what's counted written together, bids on one
/// listing in line, the clock in two lanes, answers squeezed for the edge, a new server ready before anyone's sent to it, and
/// what people get while the database's away or too busy.
/// </summary>
[Collection("api")]
public sealed class RushApiTests(ApiFactory api)
{
    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<Guid> MemberAsync()
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, $"rush{id:N}@example.com");
        return id;
    }

    private async Task<long> LiveLotAsync() => long.Parse((await Row("select min(id) from lots where status = 'live' and seller_id is null"))!, System.Globalization.CultureInfo.InvariantCulture);

    [Fact]
    public async Task BidsOnOneListingWaitInLineAndOnlyThatListings()
    {
        var turns = new Turns();
        var order = new ConcurrentQueue<int>();
        var first = await turns.TakeAsync(1);
        var waiting = new List<Task>();
        for (var i = 0; i < 20; i++)
        {
            var n = i;
            waiting.Add(Task.Run(async () =>
            {
                using (await turns.TakeAsync(1)) order.Enqueue(n);
            }));
            await Task.Delay(5);
        }
        // another listing's bids don't wait for this one's
        using (await turns.TakeAsync(2)) Assert.Empty(order);
        first.Dispose();
        await Task.WhenAll(waiting);
        Assert.Equal(Enumerable.Range(0, 20), order);
        Assert.Equal(0, turns.Open);

        // past five hundred in line, the next is told we're busy straight away; those in it still get their turn
        var held = await turns.TakeAsync(3);
        var line = Enumerable.Range(0, 499).Select((_) => turns.TakeAsync(3)).ToList();
        var from = Environment.TickCount64;
        var busy = await Assert.ThrowsAsync<DbBusyException>(() => turns.TakeAsync(3));
        Assert.Equal(Trouble.Line, busy.Trouble);
        Assert.True(Environment.TickCount64 - from < 1_000);
        held.Dispose();
        foreach (var t in line) (await t).Dispose();
        Assert.Equal(0, turns.Open);
    }

    [Fact]
    public async Task WhatsCountedIsWrittenTogetherAndEachListingsOwnWithinTheMinute()
    {
        var lot = await LiveLotAsync();
        var member = await MemberAsync();
        // as production has it: written once a second, not as each is counted
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Tally:EveryMs", "60000"));
        var tally = host.Services.GetRequiredService<Tally>();
        var clock = host.Services.GetRequiredService<Clock>();
        async Task<long> Views() => long.Parse((await Row("select views from lots where id = $1", lot))!, System.Globalization.CultureInfo.InvariantCulture);
        await Row("select looks_fold(1000)");
        var before = await Views();
        for (var i = 0; i < 30; i++) await tally.LookAsync(lot, $"rush-net-{i % 3}-{member:N}");
        await tally.RecentAsync(member, lot);
        await tally.VisitAsync(new JsonObject { ["kind"] = "view", ["path"] = "/rush", ["page"] = "home", ["visitor"] = $"rush-{member:N}" });
        // nothing's written as they look
        Assert.Equal("0", await Row("select count(*)::text from web_events where visitor = $1", $"rush-{member:N}"));
        await tally.FlushAsync();
        Assert.Equal("1", await Row("select count(*)::text from web_events where visitor = $1", $"rush-{member:N}"));
        Assert.Equal("1", await Row("select count(*)::text from recently_viewed where member = $1 and lot_id = $2", member, lot));
        // the listing's own count waits for the clock, so a bid on it never waits for a look
        Assert.Equal(before, await Views());
        Assert.Equal("30", await Row("select n::text from lot_looks where lot_id = $1", lot));
        await clock.ProcessAsync(lane: "prompt");
        Assert.Equal(before + 30, await Views());
    }

    [Fact]
    public async Task TheClocksTwoLanesNeverRunTwiceAtOnce()
    {
        var clock = api.Services.GetRequiredService<Clock>();
        await Row("delete from clock_lanes");
        // another server has closing auctions in hand: this one leaves them to it, and gets on with the chores
        await Row("select clock_lane_take('prompt', 'another server', 60)");
        var said = await clock.ProcessAsync(lane: "prompt");
        Assert.True((bool?)said["busy"]);
        var chores = await clock.ProcessAsync(lane: "chores");
        Assert.Null(chores["busy"]);
        Assert.Equal("[]", chores["failed"]!.ToJsonString());
        // it's done (or its time ran out): ours, and given back after
        await Row("select clock_lane_free('prompt', 'another server')");
        said = await clock.ProcessAsync(lane: "prompt");
        Assert.Null(said["busy"]);
        Assert.Equal("[]", said["failed"]!.ToJsonString());
        Assert.Equal("true", await Row("select bool_and(until <= clock_timestamp())::text from clock_lanes"));
        // between them, everything the clock says when it does all of it at once
        var whole = await clock.ProcessAsync();
        var parts = said.Select((x) => x.Key).Union(chores.Select((x) => x.Key)).ToHashSet(StringComparer.Ordinal);
        // (what one minute has to say and another doesn't, every fifth or tenth, isn't held against them)
        Assert.Subset(parts, whole.Select((x) => x.Key).Where((k) => k is "ok" or "closed" or "charged" or "statusNotices" or "reminders" or "chat" or "dealers" or "failed").ToHashSet(StringComparer.Ordinal));
        // Cloud Scheduler's address for each
        using var http = api.CreateClient();
        using var res = await http.PostAsync("/api/cron/process?lane=prompt", null);
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task PagesAreSqueezedForTheEdgeAndSmallAnswersAreNot()
    {
        using var http = api.CreateClient();
        async Task<(string? How, byte[] Body, string Vary)> Get(string path, string? accept)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, path);
            if (accept is not null) req.Headers.TryAddWithoutValidation("Accept-Encoding", accept);
            using var res = await http.SendAsync(req);
            res.EnsureSuccessStatusCode();
            return (res.Content.Headers.ContentEncoding.SingleOrDefault(), await res.Content.ReadAsByteArrayAsync(), string.Join(",", res.Headers.Vary));
        }
        static byte[] Open(Stream s)
        {
            using var into = new MemoryStream();
            s.CopyTo(into);
            return into.ToArray();
        }
        var plain = await Get("/api/lots/search", null);
        Assert.Null(plain.How);
        Assert.Contains("Accept-Encoding", plain.Vary, StringComparison.Ordinal);
        var br = await Get("/api/lots/search", "gzip, br");
        Assert.Equal("br", br.How);
        Assert.True(br.Body.Length < plain.Body.Length / 3, $"{br.Body.Length} of {plain.Body.Length}");
        Assert.Equal(plain.Body, Open(new BrotliStream(new MemoryStream(br.Body), CompressionMode.Decompress)));
        var gzip = await Get("/api/lots/search", "gzip");
        Assert.Equal("gzip", gzip.How);
        Assert.Equal(plain.Body, Open(new GZipStream(new MemoryStream(gzip.Body), CompressionMode.Decompress)));
        // a live price is a couple of hundred bytes: squeezing it would only take time
        Assert.Null((await Get($"/api/lots/{await LiveLotAsync()}/live", "br")).How);
    }

    [Fact]
    public async Task PasswordsAreCheckedAFewAtATimeAndALongLineIsToldWereBusy()
    {
        var hash = await PasswordHashes.HashAsync("correct horse battery");
        Assert.True(await PasswordHashes.VerifyAsync("correct horse battery", hash));
        Assert.False(await PasswordHashes.VerifyAsync("wrong horse", hash));
        // far more at once than a server can check: everyone gets an answer, and those past the line hear it's busy at once
        var tries = await Task.WhenAll(Enumerable.Range(0, 200).Select(async (_) =>
        {
            try
            {
                return await PasswordHashes.VerifyAsync("wrong horse", hash) ? "in" : "wrong";
            }
            catch (DbBusyException e) when (e.Trouble == Trouble.Line)
            {
                return "busy";
            }
        }));
        Assert.DoesNotContain("in", tries);
        Assert.Contains("wrong", tries);
        Assert.Contains("busy", tries);
        Assert.True(await PasswordHashes.VerifyAsync("correct horse battery", hash));
    }

    [Fact]
    public async Task WhenTheDatabaseGoesAwayPagesStillOpenAndEverythingsBackWhenItIs()
    {
        await using var cable = new Cable();
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("ConnectionStrings:Database", cable.ConnectionString).UseSetting("Live:EveryMs", "200").UseSetting("Tally:EveryMs", "200"));
        using var http = host.CreateClient();
        // a new server says it's ready only once it has what's for sale in memory
        for (var i = 0; i < 100 && (await http.GetAsync("/healthz/ready")).StatusCode != HttpStatusCode.OK; i++) await Task.Delay(200);
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("/healthz/ready")).StatusCode);

        var lot = await LiveLotAsync();
        var other = long.Parse((await Row("select max(id) from lots where status = 'live' and seller_id is null and id <> $1", lot))!, System.Globalization.CultureInfo.InvariantCulture);
        var member = await MemberAsync();
        using var mine = host.CreateClient();
        mine.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiFactory.Token(member));
        string[] seen = ["/api/home", "/api/lots/search", $"/api/lots/{lot}", $"/api/lots/{lot}/live", "/api/app/config"];
        foreach (var path in seen) Assert.Equal(HttpStatusCode.OK, (await http.GetAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await mine.GetAsync("/api/me")).StatusCode);
        var views = long.Parse((await Row("select views + coalesce((select n from lot_looks where lot_id = l.id), 0) from lots l where id = $1", lot))!, System.Globalization.CultureInfo.InvariantCulture);

        cable.Cut();
        // past how long a live price is kept: what people were looking at still opens, from what this server last had
        await Task.Delay(1_500);
        foreach (var path in seen)
        {
            using var res = await http.GetAsync(path);
            Assert.True(res.StatusCode == HttpStatusCode.OK, $"{path}: {(int)res.StatusCode} {await res.Content.ReadAsStringAsync()}");
        }
        // a listing nobody here has opened, and anything that's a member's own: busy, and to try again, never a fault
        foreach (var (client, method, path) in new[] { (http, HttpMethod.Get, $"/api/lots/{other}"), (mine, HttpMethod.Get, "/api/me"), (mine, HttpMethod.Post, "/api/bid") })
        {
            using var req = new HttpRequestMessage(method, path);
            if (method == HttpMethod.Post) req.Content = JsonContent.Create(new { lotId = lot, max = 5_000 });
            using var res = await client.SendAsync(req);
            var said = await res.Content.ReadFromJsonAsync<JsonObject>();
            Assert.True(res.StatusCode == HttpStatusCode.ServiceUnavailable && (string?)said!["code"] == "busy", $"{path}: {(int)res.StatusCode} {said}");
            // (a bid sent on a connection that had just gone may have been done, for all we know: it says so)
            Assert.Equal(method == HttpMethod.Post && (bool?)said["unsure"] is true ? AppConfig.Once("unknown") : AppConfig.Busy, (string?)said["error"]);
            Assert.Equal("2", res.Headers.RetryAfter?.ToString());
            Assert.Contains("no-store", res.Headers.CacheControl?.ToString() ?? "", StringComparison.Ordinal);
        }
        // and each says how old it is, once it's older than it should ever be: a page or an app can say when it's from (a search
        // is answered from memory for ten seconds first, and that answer's kept a while itself)
        foreach (var path in new[] { $"/api/lots/{lot}/live", "/api/lots/search" })
        {
            string? old = null;
            for (var i = 0; i < 200 && old is null; i++, await Task.Delay(200))
            {
                using var res = await http.GetAsync(path);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                old = res.Headers.TryGetValues(OldCopy.Header, out var v) ? v.Single() : null;
                // (a price's time is this moment's, however old the price: the countdown goes by it)
                if (path.EndsWith("/live", StringComparison.Ordinal))
                    Assert.InRange((DateTimeOffset.UtcNow - (await res.Content.ReadFromJsonAsync<JsonObject>())!["server_time"]!.GetValue<DateTimeOffset>()).TotalSeconds, -1, 2);
            }
            Assert.True(int.Parse(old ?? "0", System.Globalization.CultureInfo.InvariantCulture) >= 1, $"{path}: {old}");
        }
        // looks are still taken, and wait here to be written
        using (var look = new HttpRequestMessage(HttpMethod.Post, $"/api/lots/{lot}/view"))
        {
            look.Headers.Add("Fastly-Client-IP", $"203.0.113.{Random.Shared.Next(1, 250)}");
            Assert.Equal(HttpStatusCode.NoContent, (await http.SendAsync(look)).StatusCode);
        }
        // the health check outside monitors read says so
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await http.GetAsync("/api/health")).StatusCode);

        cable.Mend();
        // members' own pages, and those nobody had open: a few seconds and they're back, by themselves
        var from = Environment.TickCount64;
        foreach (var (client, path) in new[] { (mine, "/api/me"), (http, $"/api/lots/{other}") })
        {
            HttpStatusCode back = 0;
            while (Environment.TickCount64 - from < 15_000 && (back = (await client.GetAsync(path)).StatusCode) != HttpStatusCode.OK) await Task.Delay(200);
            Assert.True(back == HttpStatusCode.OK, $"{path}: {(int)back}, {await Why(host)}");
        }
        Assert.True(Environment.TickCount64 - from < 5_000, $"{Environment.TickCount64 - from} ms to come back");
        // the look counted while it was away is in
        var now = 0L;
        for (var i = 0; i < 50 && now <= views; i++, await Task.Delay(100))
            now = long.Parse((await Row("select views + coalesce((select n from lot_looks where lot_id = l.id), 0) from lots l where id = $1", lot))!, System.Globalization.CultureInfo.InvariantCulture);
        Assert.Equal(views + 1, now);
        // and so is what changed without this server hearing: the feed picks up where it left off
        await Row("update lots set title = 'Rush, back again' where id = $1", lot);
        var title = "";
        for (var i = 0; i < 100 && title != "Rush, back again"; i++, await Task.Delay(200))
        {
            var page = await http.GetFromJsonAsync<JsonObject>($"/api/lots/search?q={lot}");
            title = (string?)page!["lots"]!.AsArray().FirstOrDefault((x) => (long)x!["id"]! == lot)?["title"] ?? "";
            if (title.Length == 0) title = (string?)(await http.GetFromJsonAsync<JsonObject>($"/api/lots/{lot}"))!["lot"]!["title"] ?? "";
        }
        Assert.Equal("Rush, back again", title);
    }

    /// <summary>What the database says to this server, when it isn't answering it.</summary>
    private static async Task<string> Why(WebApplicationFactory<Program> host)
    {
        try
        {
            return await host.Services.GetRequiredService<Db>().ScalarAsync(Caller.Service, "select 'the database answers'") ?? "";
        }
        catch (NpgsqlException e)
        {
            return e.ToString();
        }
    }

    [Fact]
    public async Task ManyAtOnceForOneConnectionAreToldItsBusyAndTheRestAnswered()
    {
        // one connection for members, and it's taken: whoever can't have it in time hears so, and it's there for the next
        using var host = api.WithWebHostBuilder((b) => b.UseSetting("Db:Pool", "1").UseSetting("Db:WaitSeconds", "1"));
        var db = host.Services.GetRequiredService<Db>();
        var slow = db.ScalarAsync(Caller.Service, "select pg_sleep(2.5)::text");
        await Task.Delay(300);
        var from = Environment.TickCount64;
        var busy = await Assert.ThrowsAsync<DbBusyException>(() => db.ScalarAsync(Caller.Service, "select 1::text"));
        Assert.Equal(Trouble.Full, busy.Trouble);
        Assert.True(Environment.TickCount64 - from < 2_000);
        // what anyone can read has connections of its own, so the rush of members never stops a page opening
        Assert.Equal("1", await db.ScalarAsync(Caller.Anon, "select 1::text"));
        await slow;
        Assert.Equal("1", await db.ScalarAsync(Caller.Service, "select 1::text"));
    }

    [Fact]
    public async Task ARefusalNeverSpoilsTheStatementForTheNextPerson()
    {
        // the statements asked most are kept worked out (AskedOften): one that's refused part-way, over and over, leaves the next one right
        var db = api.Services.GetRequiredService<Db>();
        for (var i = 0; i < 120; i++)
        {
            if (i % 3 == 0)
            {
                var e = await Assert.ThrowsAsync<PostgresException>(() => db.ScalarAsync(Caller.Service, "select (100 / $1::int)::text", [0]));
                Assert.Equal("22012", e.SqlState);
            }
            else Assert.Equal((100 / i).ToString(System.Globalization.CultureInfo.InvariantCulture), await db.ScalarAsync(Caller.Service, "select (100 / $1::int)::text", [i]));
        }
    }
}
