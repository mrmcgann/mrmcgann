using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// Early warning's page and what can be done from it (migration 180): what members do and whether it's working, dates to keep, and parts
/// turned off in a hurry, which each server hears of; and what Site health makes of it all, paging whoever's on call when members can't.
/// </summary>
[Collection("api")]
public sealed class EarlyApiTests(ApiFactory api) : IAsyncLifetime
{
    public Task InitializeAsync() => ClearAsync();
    public Task DisposeAsync() => ClearAsync();

    private async Task ClearAsync()
    {
        await api.SettleAsync();
        foreach (var t in new[] { "incident_causes", "incidents", "health_checks", "health_events", "oncall_shifts", "kept_dates", "journey_minutes", "journey_slots", "journey_reasons", "journey_usual", "rounds" }) await api.Database.RunAsync($"delete from {t}");
        await api.Database.RunAsync("delete from health_marks where key in ('early', 'coming', 'rounds', 'oncall')");
        await api.Database.RunAsync("delete from settings where key in ('switches', 'photo_search', 'describe')");
        await api.Services.GetRequiredService<Switches>().LookAsync();
    }

    private async Task<string?> Row(string sql, params object?[] args) => (await api.Database.RunAsync(sql, args))?.ToString();

    private async Task<HttpClient> StaffAsync(params string[] roles)
    {
        var id = Guid.NewGuid();
        var email = $"early.{id.ToString("N")[..8]}@example.com";
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("update profiles set details_done = true, first_name = 'Tess', last_name = 'Tech', role = 'admin' where id = $1", id);
        await api.Database.RunAsync("update staff_members set roles = $2 where user_id = $1", id, roles);
        var c = api.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", ApiFactory.Token(id, email, aal: "aal2"));
        return c;
    }

    private static async Task<(HttpStatusCode Status, JsonObject Said)> Act(HttpClient c, string action, object body)
    {
        using var r = await c.PostAsJsonAsync(new Uri($"/api/admin/{action}", UriKind.Relative), body);
        return (r.StatusCode, JsonNode.Parse(await r.Content.ReadAsStringAsync()) as JsonObject ?? []);
    }

    [Fact]
    public async Task ThePageHasEachThingPeopleDoAndWhatsSetUpHere()
    {
        using var tess = await StaffAsync("tech");
        await api.Database.RunAsync("insert into journey_minutes (at, journey, part, asked, worked, failed) values (date_trunc('minute', now()), 'bid', 'web', 9, 8, 1)");
        await api.Database.RunAsync("insert into journey_slots (at, journey, part, asked, worked, failed) values (date_bin('10 minutes', now(), 'epoch'), 'bid', 'web', 9, 8, 1)");
        var page = (await tess.GetFromJsonAsync<JsonObject>(new Uri("/api/admin/early-warning", UriKind.Relative)))!;
        Assert.Equal(JourneyList.All.Select((j) => j.Key), page["names"]!.AsArray().Select((n) => (string?)n!["key"]));
        Assert.Equal("done follows more", string.Join(" ", page["names"]!.AsArray().Select((n) => (string)n!["how"]!).Distinct().Order()));
        Assert.Equal("[9,8,0,1,0]", page["journeys"]!["bid"]!["hour"]!.ToJsonString().Replace(" ", "", StringComparison.Ordinal));
        Assert.Single(page["journeys"]!["bid"]!["days"]!.AsArray());
        // (nothing's running here but what a test asks for)
        Assert.Equal((false, false, false, 8), ((bool)page["set"]!["on"]!, (bool)page["set"]!["claude"]!, (bool)page["set"]!["logs"]!, (int)page["set"]!["most"]!));
        Assert.Equal(9, page["switches"]!.AsObject().Count);
        Assert.All(page["switches"]!.AsObject(), (s) => Assert.True((bool)s.Value!["on"]!));
        // our team's only, and only whoever looks after the site
        using (var r = await api.CreateClient().GetAsync(new Uri("/api/admin/early-warning", UriKind.Relative))) Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        using var support = await StaffAsync("support");
        using (var r = await support.GetAsync(new Uri("/api/admin/early-warning", UriKind.Relative))) Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
    }

    [Fact]
    public async Task DatesAreKeptSeenToAndTakenOff()
    {
        using var tess = await StaffAsync("tech");
        var (status, said) = await Act(tess, "kept-date", new { @do = "save", what = "x", dueOn = "2027-06-01" });
        Assert.Equal((HttpStatusCode.BadRequest, "Say what it is, in 3 to 80 characters."), (status, (string?)said["error"]));
        var due = DateTime.UtcNow.AddDays(12).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        (status, said) = await Act(tess, "kept-date", new { @do = "save", what = "The domain name", dueOn = due, note = "With VentraIP" });
        Assert.Equal((HttpStatusCode.OK, AdminActions.Word("keptDateSaved")), (status, (string?)said["note"]));
        var d = said["page"]!["dates"]!.AsArray().Single()!;
        Assert.Equal(("The domain name", "year", "With VentraIP"), ((string?)d["what"], (string?)d["every"], (string?)d["note"]));
        (_, said) = await Act(tess, "kept-date", new { @do = "save", dateId = (long)d["id"]!, what = "The domain names", dueOn = due, every = "year" });
        Assert.Equal("The domain names", (string?)said["page"]!["dates"]!.AsArray().Single()!["what"]);
        (status, said) = await Act(tess, "kept-date", new { @do = "done", dateId = (long)d["id"]! });
        Assert.Equal((HttpStatusCode.OK, AdminActions.Word("keptDateDone")), (status, (string?)said["note"]));
        Assert.StartsWith((DateTime.UtcNow.AddDays(12).Year + 1).ToString(System.Globalization.CultureInfo.InvariantCulture), (string?)said["page"]!["dates"]!.AsArray().Single()!["due_on"], StringComparison.Ordinal);
        (status, _) = await Act(tess, "kept-date", new { @do = "remove", dateId = (long)d["id"]! });
        Assert.Equal((HttpStatusCode.OK, "0"), (status, await Row("select count(*)::text from kept_dates")));
        (status, said) = await Act(tess, "kept-date", new { @do = "burn" });
        Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("keptDateDo")), (status, (string?)said["error"]));
        // in our team's own record, by what was done
        Assert.Equal("2", await Row("select count(*)::text from admin_audit where action = 'kept-date' and target like 'dateId:%' and at > now() - interval '1 minute' and detail ->> 'do' in ('done', 'remove')"));
    }

    [Fact]
    public async Task APartTurnedOffIsOffForEveryoneAndSiteHealthSaysSo()
    {
        using var tess = await StaffAsync("tech");
        using var anon = api.CreateClient();
        var (status, said) = await Act(tess, "switch", new { part = "live", on = false, why = "no" });
        Assert.Equal(HttpStatusCode.BadRequest, status);
        (status, said) = await Act(tess, "switch", new { part = "everything", on = false, why = "It's all gone wrong" });
        Assert.Equal((HttpStatusCode.BadRequest, "There's no switch like that."), (status, (string?)said["error"]));
        (status, said) = await Act(tess, "switch", new { part = "live", on = "maybe", why = "It's all gone wrong" });
        Assert.Equal((HttpStatusCode.BadRequest, AdminActions.Word("switchWhich")), (status, (string?)said["error"]));

        (status, said) = await Act(tess, "switch", new { part = "live", on = false, why = "Prices are coming late" });
        Assert.Equal((HttpStatusCode.OK, AdminActions.Word("switchedOff")), (status, (string?)said["note"]));
        Assert.False((bool)said["page"]!["switches"]!["live"]!["on"]!);
        Assert.Equal("Prices are coming late", (string?)said["page"]!["switches"]!["live"]!["said"]!["why"]);
        // every screen looks for itself instead
        using (var r = await anon.GetAsync(new Uri("/api/live?l=1.0", UriKind.Relative))) Assert.Equal(HttpStatusCode.ServiceUnavailable, r.StatusCode);
        using (var r = await anon.GetAsync(new Uri("/api/lots/live?l=1.0", UriKind.Relative))) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var check = (await api.Services.GetRequiredService<EarlyWarning>().ChecksAsync(DateTimeOffset.UtcNow)).Single((c) => c.Key == "website.switches");
        Assert.Equal(("warn", "Turned off for now: Live prices"), (check.Status, check.Title));

        // searching from memory: the same answers, from the database
        await Act(tess, "switch", new { part = "memory", on = false, why = "It's finding the wrong things" });
        Assert.True(api.Services.GetRequiredService<Switches>().Off("memory"));
        using (var r = await anon.GetAsync(new Uri("/api/lots/search?q=ute", UriKind.Relative))) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        // one with a setting of its own is that setting
        await Act(tess, "switch", new { part = "photo_search", on = false, why = "It's costing too much" });
        Assert.Equal("false", await Row("select value ->> 'on' from settings where key = 'photo_search'"));

        (status, said) = await Act(tess, "switch", new { part = "live", on = true, why = "They're on time again" });
        Assert.Equal((HttpStatusCode.OK, AdminActions.Word("switchedOn")), (status, (string?)said["note"]));
        using (var r = await anon.GetAsync(new Uri("/api/lots/live?l=1.0", UriKind.Relative))) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.False(api.Services.GetRequiredService<Switches>().Off("live"));
        Assert.Equal("switch part:live", await Row("select string_agg(distinct action || ' ' || target, ', ') from admin_audit where action = 'switch' and target = 'part:live' and at > now() - interval '1 minute'"));
    }

    [Fact]
    public async Task WhenMembersCantBidSiteHealthPagesWhoeversOnCallAndSaysWhatOf()
    {
        // eleven people have tried in the last ten minutes, and none of them could
        await api.Database.RunAsync("insert into journey_minutes (at, journey, part, asked, worked, failed, people) select date_trunc('minute', now()) - make_interval(mins => m), 'bid', case when m % 2 = 0 then 'web' else 'ios' end, 3, 0, 3, 2 from generate_series(0, 5) m");
        await api.Database.RunAsync("insert into journey_minutes (at, journey, part, asked, worked) select date_trunc('minute', now()) - make_interval(mins => m), 'search', 'web', 20, 20 from generate_series(0, 30) m");
        var health = api.Services.GetRequiredService<Health>();
        await health.RunChecksAsync(DateTimeOffset.UtcNow);
        Assert.Equal("fail Bids and purchases are failing: all 18 in the last 10 minutes", await Row("select status || ' ' || title from health_checks where key = 'journeys.bid'"));
        Assert.Equal("ok Searching", await Row("select status || ' ' || title from health_checks where key = 'journeys.search'"));
        Assert.Equal("1", await Row("select count(*)::text from incidents where status <> 'resolved' and checks::text like '%journeys.bid%'"));
        Assert.Equal("waiting", await Row("select c.status from incident_causes c join incidents i on i.id = c.incident_id where i.status <> 'resolved'"));
        // it's still said a minute later though nobody's tried since, and it's over once it's been right for a while
        await api.Database.RunAsync("delete from journey_minutes where journey = 'bid'");
        await health.RunChecksAsync(DateTimeOffset.UtcNow);
        Assert.Equal("fail", await Row("select status from health_checks where key = 'journeys.bid'"));
        await api.Database.RunAsync("update health_marks set value = jsonb_set(value, '{journeys.bid,at}', to_jsonb((now() - interval '7 minutes')::text)) where key = 'early'");
        await health.RunChecksAsync(DateTimeOffset.UtcNow);
        Assert.Null(await Row("select status from health_checks where key = 'journeys.bid' and status = 'fail'"));
    }

    [Fact]
    public void ALineInTheLogsSaysHowBadItIsTheWayGoogleReadsIt()
    {
        using var said = new StringWriter();
        var entry = new Microsoft.Extensions.Logging.Abstractions.LogEntry<string>(Microsoft.Extensions.Logging.LogLevel.Error, "Tyrebiter.Api", default, "Something “odd”", new InvalidOperationException("It broke"), (s, _) => s);
        new CloudLines().Write(entry, null, said);
        var line = JsonNode.Parse(said.ToString())!;
        Assert.Equal(("ERROR", "Tyrebiter.Api"), ((string?)line["severity"], (string?)line["category"]));
        Assert.StartsWith("Something “odd”\nSystem.InvalidOperationException: It broke", (string?)line["message"], StringComparison.Ordinal);
        Assert.Single(said.ToString().TrimEnd().Split('\n'));
        Assert.Equal("WARNING INFO CRITICAL DEBUG", string.Join(" ", new[] { Microsoft.Extensions.Logging.LogLevel.Warning, Microsoft.Extensions.Logging.LogLevel.Information, Microsoft.Extensions.Logging.LogLevel.Critical, Microsoft.Extensions.Logging.LogLevel.Trace }.Select(CloudLines.Severity)));
    }
}
