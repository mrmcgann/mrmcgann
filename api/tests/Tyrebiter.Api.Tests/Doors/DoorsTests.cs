using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Tests.Doors;

/// <summary>An API and a database to themselves, once everything else has been tried: they press everything there is, as everybody there could be.</summary>
public sealed class DoorsFactory() : ApiFactory("tyrebiter_doors_test");

[CollectionDefinition("doors", DisableParallelization = true)]
public sealed class DoorsGroup : ICollectionFixture<DoorsFactory>;

/// <summary>
/// Every address the API answers, tried as every kind of person (build 29; Security/Doors.cs says who each is for): nobody gets through a door
/// that isn't theirs, nothing of somebody else's ever comes back to them, and nothing of somebody else's is changed by them, whatever they ask
/// and whosever things they ask for.
/// </summary>
[Collection("doors")]
public sealed partial class DoorsTests(DoorsFactory api)
{
    private sealed record Address(HttpMethod How, string Pattern, Door Door, RouteEndpoint Endpoint);

    private List<Address> Everywhere() => [.. api.Services.GetServices<EndpointDataSource>().SelectMany((s) => s.Endpoints).OfType<RouteEndpoint>()
        .SelectMany((e) => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"]).Select((m) => (e, m)))
        .Select((x) => new Address(new HttpMethod(x.m), x.e.RoutePattern.RawText!, Security.Doors.At(x.m, x.e.RoutePattern.RawText) ?? new Door((DoorFor)(-1)), x.e))
        .OrderBy((a) => a.Pattern, StringComparer.Ordinal).ThenBy((a) => a.How.Method, StringComparer.Ordinal)];

    [GeneratedRegex(@"\{\*?(\w+)(?::(\w+))?\}")] private static partial Regex Blank();

    /// <summary>An address with somebody's things in it: their number, their id, their page.</summary>
    private static IEnumerable<string> Filled(string pattern)
    {
        var either = false;
        string One(bool id) => Blank().Replace(pattern, (m) => (m.Groups[1].Value, m.Groups[2].Value) switch
        {
            (_, "long") => Somebody.Number.ToString(System.Globalization.CultureInfo.InvariantCulture),
            (_, "guid") => (pattern.Contains("members", StringComparison.Ordinal) ? Somebody.Buyer : Somebody.Id).ToString(),
            ("slug", _) => Somebody.Store,
            ("name", _) => "quiet_seller",
            ("doc", _) => "terms",
            ("make", _) => "mazda",
            ("model", _) => "bt-50",
            ("action", _) => "ban",
            ("reference", _) => $"SHOP-{Somebody.Number}",
            _ => (either = true) && id ? Somebody.Id.ToString() : Somebody.Number.ToString(System.Globalization.CultureInfo.InvariantCulture),
        });
        yield return One(false);
        if (either) yield return One(true);
    }

    [Fact]
    public void EveryAddressSaysWhoItsForAndNothingElseIsOnTheList()
    {
        var there = Everywhere().Select((a) => $"{a.How} {a.Pattern}").Distinct().Order(StringComparer.Ordinal).ToList();
        Assert.Equal(Security.Doors.All.Keys.Order(StringComparer.Ordinal), there);
    }

    /// <summary>Somebody who shouldn't get in, and the doors they're tried at: what each of them was told.</summary>
    private static async Task<List<string>> TurnedAwayAsync(People who, IEnumerable<Address> addresses, params HttpStatusCode[] told)
    {
        var through = new List<string>();
        foreach (var a in addresses)
            foreach (var path in Filled(a.Pattern))
            {
                using var r = await who.AskAsync(a.How, path, a.How == HttpMethod.Get ? null : () => JsonContent.Create(new { }));
                if (!told.Contains(r.StatusCode)) through.Add($"{who.Kind}: {a.How} {path} → {(int)r.StatusCode} {Short(await r.Content.ReadAsStringAsync())}");
            }
        return through;
    }

    private static string Short(string s) => s.Length > 160 ? s[..160] + "…" : s;

    private static void Nothing(IEnumerable<string> wrong, string what)
    {
        var all = wrong.Distinct().ToList();
        Assert.True(all.Count == 0, $"{what} ({all.Count}):\n{string.Join("\n", all.Take(80))}");
    }

    [Fact]
    public async Task AVisitorGetsNoFurtherThanTheDoor()
    {
        await new Somebody(api).MakeAsync();
        var theirs = Everywhere().Where((a) => a.Door.For is DoorFor.Member or DoorFor.Business or DoorFor.Staff or DoorFor.Software or DoorFor.Application);
        Nothing(await TurnedAwayAsync(People.Visitor(api), theirs, HttpStatusCode.Unauthorized), "A visitor was told something other than to log in");
    }

    [Fact]
    public async Task NobodyProvesTheyreAMachineByAsking()
    {
        var machines = Everywhere().Where((a) => a.Door.For == DoorFor.Machine && a.Door.Need != "ours").ToList();
        foreach (var who in new[] { People.Visitor(api), new People(api, "a member"), new People(api, "our team", "owner") { Aal = "aal2" } })
            Nothing(await TurnedAwayAsync(who, machines, HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden, HttpStatusCode.NotFound, HttpStatusCode.BadRequest, HttpStatusCode.Redirect, HttpStatusCode.ServiceUnavailable, HttpStatusCode.Gone),
                "Somebody got through a door that's for a machine");
    }

    [Fact]
    public async Task OnlyOurTeamGetsIntoTheStaffPages()
    {
        var staff = Everywhere().Where((a) => a.Door.For == DoorFor.Staff && a.Pattern != "/api/admin/access").ToList();
        Assert.True(staff.Count > 60);
        foreach (var who in new[]
        {
            new People(api, "a member"), new People(api, "a closed account"), new People(api, "a business's owner"),
            // on the team, but without their second step this time; and somebody whose access has paused
            new People(api, "our team", "owner") { Aal = "aal1" }, new People(api, "our team", "support", "safety", "finance", "sales", "marketing", "tech") { Aal = "paused" },
        })
            Nothing(await TurnedAwayAsync(who, staff, HttpStatusCode.Forbidden), "Somebody who isn't let in got a staff page");
    }

    [Fact]
    public async Task EachRoleOpensItsOwnPagesAndNoOthers()
    {
        var pages = Everywhere().Where((a) => a.Door is { For: DoorFor.Staff, Need: not "act" }).ToList();
        foreach (var role in new[] { "support", "safety", "finance", "sales", "marketing", "tech" })
        {
            var who = new People(api, "our team", role) { Aal = "aal2" };
            Nothing(await TurnedAwayAsync(who, pages.Where((a) => !StaffRoles.CanOpen([role], a.Door.Need)), HttpStatusCode.Forbidden), "A role opened a page that isn't its own");
            // and its own do open, by the page's name on the list (so the list says what the door really asks)
            foreach (var a in pages.Where((a) => StaffRoles.CanOpen([role], a.Door.Need)))
            {
                using var r = await who.AskAsync(a.How, Filled(a.Pattern).First());
                Assert.True(r.StatusCode != HttpStatusCode.Forbidden, $"{role} can't open {a.Pattern}, which the list says is for {a.Door.Need}");
            }
        }
    }

    [Fact]
    public async Task EachRoleDoesItsOwnWorkAndNoOthers()
    {
        foreach (var role in new[] { "support", "safety", "finance", "sales", "marketing", "tech" })
        {
            var who = new People(api, "our team", role) { Aal = "aal2" };
            foreach (var action in StaffRoles.Actions.Keys.Where((k) => !StaffRoles.CanDo([role], k, null)).Concat(["nothing-we-do"]))
            {
                var path = action switch { "ad-image" or "ad-video" or "article-picture" or "health" => $"/api/admin/{action}", "ask" => "/api/admin/health/ask", _ => $"/api/admin/{action}" };
                using var r = await who.AskAsync(HttpMethod.Post, path, () => JsonContent.Create(new { }));
                Assert.True(r.StatusCode == HttpStatusCode.Forbidden, $"{role} got {(int)r.StatusCode} for {action}: {Short(await r.Content.ReadAsStringAsync())}");
            }
        }
    }

    [Fact]
    public async Task ABusinesssTeamUsesWhatItsRoleSaysAndNobodyElseUsesAnyOfIt()
    {
        await new Somebody(api).MakeAsync();
        var rights = new Dictionary<string, string[]> { ["manager"] = ["reports", "leads", "stock", "spins", "settings"], ["sales"] = ["reports", "leads", "spins"], ["stock"] = ["reports", "stock", "spins"] };
        var theirs = Everywhere().Where((a) => a.Door.For == DoorFor.Business).ToList();
        foreach (var (role, can) in rights)
        {
            var who = new People(api, "a business's team", role);
            // (an empty press is told it's empty by some of them: what a role can really do with one is tried below)
            Nothing(await TurnedAwayAsync(who, theirs.Where((a) => !can.Contains(a.Door.Need) && a.How == HttpMethod.Get), HttpStatusCode.Forbidden), "A role on a business's team opened what isn't its own");
            Nothing(await TurnedAwayAsync(who, theirs.Where((a) => !can.Contains(a.Door.Need) && a.How != HttpMethod.Get), HttpStatusCode.Forbidden, HttpStatusCode.BadRequest), "A role on a business's team used what isn't its own");
            foreach (var a in theirs.Where((a) => can.Contains(a.Door.Need) && a.How == HttpMethod.Get))
            {
                using var r = await who.AskAsync(a.How, Filled(a.Pattern).First());
                Assert.True(r.StatusCode != HttpStatusCode.Forbidden, $"{role} can't open {a.Pattern}, which the list says needs {a.Door.Need}: {Short(await r.Content.ReadAsStringAsync())}");
            }
        }
        // a member without a business has no dashboard at all
        Nothing(await TurnedAwayAsync(new People(api, "a member"), theirs.Where((a) => a.How == HttpMethod.Get), HttpStatusCode.NotFound), "A member without a business got something of a business's");
        Nothing(await TurnedAwayAsync(new People(api, "a member"), theirs.Where((a) => a.How != HttpMethod.Get), HttpStatusCode.NotFound, HttpStatusCode.BadRequest), "A member without a business got something of a business's");
    }

    [Fact]
    public async Task ATokenOpensOnlyItsOwnDoors()
    {
        await new Somebody(api).MakeAsync();
        var rest = Everywhere().Where((a) => a.Door.For is DoorFor.Member or DoorFor.Business or DoorFor.Staff).ToList();
        foreach (var who in new[] { new People(api, "a business's software"), new People(api, "an application", "read", "write") })
            Nothing(await TurnedAwayAsync(who, rest, HttpStatusCode.Unauthorized), "A token opened a door that isn't for it");
        Nothing(await TurnedAwayAsync(new People(api, "a business's software"), Everywhere().Where((a) => a.Door.For == DoorFor.Application), HttpStatusCode.Unauthorized), "Dealer software used the API for businesses");
        Nothing(await TurnedAwayAsync(new People(api, "an application", "read", "write"), Everywhere().Where((a) => a.Door.For == DoorFor.Software), HttpStatusCode.Unauthorized), "An application used the dealer software API");
        Nothing(await TurnedAwayAsync(new People(api, "an application", "read"), Everywhere().Where((a) => a.Door is { For: DoorFor.Application, Need: "write" }), HttpStatusCode.Forbidden), "An application that may only read changed something");
        // and a member's own log-in isn't a token for either
        foreach (var who in new[] { new People(api, "a member"), new People(api, "a business's owner") })
            Nothing(await TurnedAwayAsync(who, Everywhere().Where((a) => a.Door.For is DoorFor.Software or DoorFor.Application), HttpStatusCode.Unauthorized), "A member's log-in was taken as software's token");
    }

    /// <summary>Whatever anybody might put after an address, with somebody's things in it.</summary>
    private static readonly string[] Asked =
    [
        "",
        $"?id={Somebody.Number}&lotId={Somebody.Number}&lot={Somebody.Number}&sale={Somebody.Id}&invoiceId={Somebody.Id}&store={Somebody.Number}&user={Somebody.Buyer}&userId={Somebody.Buyer}&member={Somebody.Seller}&owner={Somebody.Seller}&seller={Somebody.Seller}&m=2026-11&q=kanary&listings=1&days=90&status=all&show=all",
        $"?id={Somebody.Id}&lotId={Somebody.Number}&user={Somebody.Seller}&userId={Somebody.Seller}&q={Somebody.BuyerEmail}&m=2026-11&t={Somebody.Buyer}",
    ];

    /// <summary>Goes everywhere somebody could go and reads everything that comes back.</summary>
    private static async Task<List<string>> ReadEverythingAsync(People who, IEnumerable<Address> addresses, Func<Address, string, bool>? fine = null)
    {
        var seen = new List<string>();
        foreach (var a in addresses.Where((a) => a.How == HttpMethod.Get))
            foreach (var path in Filled(a.Pattern))
                foreach (var asked in Asked)
                {
                    using var r = await who.AskAsync(a.How, path + asked);
                    var said = await r.Content.ReadAsStringAsync();
                    if ((int)r.StatusCode >= 500 && r.StatusCode != HttpStatusCode.ServiceUnavailable) seen.Add($"{who.Kind}: GET {path}{Short(asked)} broke: {(int)r.StatusCode} {Short(said)}");
                    // (a search says what was searched for)
                    foreach (var what in Somebody.In(said + r.Headers.Location).Except(Somebody.In(asked)))
                        if (fine?.Invoke(a, what) != true) seen.Add($"{who.Kind}: GET {a.Pattern} gives {what}");
                }
        return seen;
    }

    [Fact]
    public async Task NothingOfAnybodyElsesEverComesBack()
    {
        await new Somebody(api).MakeAsync();
        var all = Everywhere();
        foreach (var who in new[]
        {
            People.Visitor(api), new People(api, "a member"), new People(api, "a closed account"), new People(api, "a business's owner"), new People(api, "a business's team", "sales"),
            new People(api, "a business's software"), new People(api, "an application", "read", "write"),
        })
            Nothing(await ReadEverythingAsync(who, all), "Something of somebody else's came back");
    }

    [GeneratedRegex("(?:case|is|or|==) \"([a-z][a-z-]{1,30})\"")] private static partial Regex Said();

    /// <summary>What can be asked of an address that does more than one thing: every word its own code listens for.</summary>
    private static List<string> Listens(RouteEndpoint e)
    {
        var type = e.Metadata.GetMetadata<System.Reflection.MethodInfo>()?.DeclaringType;
        while (type is { DeclaringType: { } outer }) type = outer;
        if (type is null) return [];
        return [.. Directory.GetFiles(Path.Combine(TestDatabase.RepoRoot, "api", "src", "Tyrebiter.Api", "Endpoints"), $"{type.Name}*.cs")
            .SelectMany((f) => Said().Matches(File.ReadAllText(f)).Select((m) => m.Groups[1].Value)).Distinct().Order(StringComparer.Ordinal)];
    }

    /// <summary>A press with somebody's things in every place a thing could be named.</summary>
    private static JsonObject Press(string? what, bool byId)
    {
        JsonNode Id() => byId ? Somebody.Id.ToString() : Somebody.Number;
        var o = new JsonObject();
        foreach (var k in new[] { "op", "action", "do", "decision", "status" }) if (what is not null) o[k] = what;
        foreach (var k in new[]
        {
            "id", "lotId", "lot", "offerId", "chatId", "problemId", "disputeId", "templateId", "template", "cardId", "card", "bookingId", "appId", "campaignId", "listingId", "draft", "store", "storeId", "chat", "spot", "spotId",
            "answerId", "feedId", "importId", "item", "client", "clientId",
        })
            o[k] = Id();
        foreach (var k in new[] { "invoiceId", "invoice", "sale", "saleId", "questionId", "question", "reportId", "searchId", "photoId" }) o[k] = Somebody.Id.ToString();
        foreach (var k in new[] { "userId", "user", "seller", "sellerId", "buyerId", "owner", "ownerId", "member" }) o[k] = Somebody.Seller.ToString();
        foreach (var k in new[] { "lots", "ids", "listings", "picks", "topPicks", "bidders" }) o[k] = new JsonArray(Id());
        foreach (var k in new[] { "body", "message", "text", "note", "why", "reason", "answer", "comment", "reply", "title", "label", "name", "words" }) o[k] = "Mine now, thanks very much.";
        foreach (var k in new[] { "amount", "price", "max", "reserve", "quantity", "n", "days", "hours" }) o[k] = 5;
        foreach (var k in new[] { "agree", "accept", "on", "confirm", "yes", "listed", "verified" }) o[k] = true;
        o["rating"] = "negative";
        o["role"] = "manager";
        o["email"] = "otto@example.com";
        o["form"] = new JsonObject { ["id"] = Id(), ["title"] = "Mine now" };
        o["row"] = new JsonObject { ["seller_id"] = Somebody.Seller.ToString(), ["status"] = "live", ["title"] = "Mine now" };
        return o;
    }

    /// <summary>Everything kept that's to do with them, a line for each row.</summary>
    private async Task<Dictionary<string, HashSet<string>>> TheirsAsync()
    {
        var tables = ((string)(await api.Database.RunAsync("""
            select string_agg(format('%I.%I', schemaname, tablename), ',' order by schemaname, tablename) from pg_tables where schemaname in ('public', 'signin', 'auth')
            """))!).Split(',');
        var theirs = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var t in tables)
        {
            // (how often a listing's been looked at, and who's watching it, is for anybody to add to)
            var row = t == "public.lots" ? "(to_jsonb(x) - 'views' - 'watchers' - 'rev' - 'updated_at')::text" : "to_jsonb(x)::text";
            var rows = await api.Database.RunAsync($"select string_agg({row}, e'\\x01') from {t} x where to_jsonb(x)::text like any (array['%{Somebody.Number}%', '%{Somebody.Id}%', '%{Somebody.Seller}%', '%{Somebody.Buyer}%'])");
            theirs[t] = [.. (rows as string ?? "").Split('\x01', StringSplitOptions.RemoveEmptyEntries)];
        }
        return theirs;
    }

    /// <summary>Presses everything there is to press, with somebody's things in hand.</summary>
    private static async Task<List<string>> PressEverythingAsync(People who, IEnumerable<Address> addresses)
    {
        var seen = new List<string>();
        foreach (var a in addresses.Where((a) => a.How != HttpMethod.Get && a.Pattern is not ("/api/account/delete" or "/api/auth/signout")))
            foreach (var path in Filled(a.Pattern))
                foreach (var what in Listens(a.Endpoint).Cast<string?>().Append(null))
                    foreach (var byId in new[] { false, true })
                    {
                        var press = Press(what, byId).ToJsonString();
                        using var r = await who.AskAsync(a.How, path, () => new StringContent(press, System.Text.Encoding.UTF8, "application/json"));
                        var said = await r.Content.ReadAsStringAsync();
                        if ((int)r.StatusCode >= 500 && r.StatusCode != HttpStatusCode.ServiceUnavailable) seen.Add($"{who.Kind}: {a.How} {a.Pattern} {what} broke: {(int)r.StatusCode} {Short(said)}");
                        foreach (var mark in Somebody.In(said + r.Headers.Location)) seen.Add($"{who.Kind}: {a.How} {a.Pattern} {what} gives {mark}");
                    }
        return seen;
    }

    [Fact]
    public async Task NothingOfAnybodyElsesIsEverChanged()
    {
        await new Somebody(api).MakeAsync();
        var all = Everywhere();
        var before = await TheirsAsync();
        Assert.True(before.Count((t) => t.Value.Count > 0) > 45, $"They've something in only {before.Count((t) => t.Value.Count > 0)} tables");
        var wrong = new List<string>();
        foreach (var who in new[]
        {
            People.Visitor(api), new People(api, "a member"), new People(api, "a business's owner"), new People(api, "a business's team", "stock"),
            new People(api, "a business's software"), new People(api, "an application", "read", "write"),
        })
        {
            wrong.AddRange(await PressEverythingAsync(who, all.Where((a) => a.Door.For switch
            {
                DoorFor.Staff => false,
                DoorFor.Software => who.Kind.StartsWith("a business's software", StringComparison.Ordinal),
                DoorFor.Application => who.Kind.StartsWith("an application", StringComparison.Ordinal),
                _ => !who.Kind.StartsWith("a business's software", StringComparison.Ordinal) && !who.Kind.StartsWith("an application", StringComparison.Ordinal),
            })));
            var after = await TheirsAsync();
            foreach (var (table, rows) in before)
                foreach (var gone in rows.Except(after[table]).ToList())
                {
                    wrong.Add($"{who.Kind} changed {table}: {Changed(gone, after[table])}");
                    rows.Remove(gone);
                }
        }
        Nothing(wrong, "Somebody else's things were changed, or came back");
    }

    /// <summary>What's different about a row, or that it's gone.</summary>
    private static string Changed(string was, HashSet<string> now)
    {
        var old = JsonNode.Parse(was)!.AsObject();
        var key = old.ContainsKey("id") ? "id" : old.First().Key;
        var same = now.Select((n) => JsonNode.Parse(n)!.AsObject()).FirstOrDefault((n) => JsonNode.DeepEquals(n[key], old[key]));
        return same is null ? $"gone: {Short(was)}" : string.Join(", ", old.Where((f) => !JsonNode.DeepEquals(f.Value, same[f.Key])).Select((f) => $"{f.Key} {Short(f.Value?.ToJsonString() ?? "null")} → {Short(same[f.Key]?.ToJsonString() ?? "null")}"));
    }

    /// <summary>What people send who aren't using the site at all: the wrong kind of thing, far too much of it, and bits of other languages.</summary>
    private static IEnumerable<(string What, Func<HttpContent> Body)> Rubbish(string? op)
    {
        static Func<HttpContent> Json(string s) => () => new StringContent(s, System.Text.Encoding.UTF8, "application/json");
        string With(Func<JsonNode?> each)
        {
            var o = Press(op, false);
            foreach (var k in o.Select((f) => f.Key).Where((k) => k is not ("op" or "action" or "do")).ToList()) o[k] = each();
            return o.ToJsonString();
        }
        yield return ("lists", Json(With(() => new JsonArray(1, "two", null))));
        yield return ("things in things", Json(With(() => new JsonObject { ["$gt"] = 0, ["length"] = -1 })));
        yield return ("nothing at all", Json(With(() => null)));
        yield return ("huge numbers", Json(With(() => 1e308)));
        yield return ("below nothing", Json(With(() => -9_007_199_254_740_993)));
        yield return ("part of a number", Json(With(() => 0.1 + 0.2)));
        yield return ("a quote", Json(With(() => "1' or '1'='1'; drop table lots; -- \\ %_ <script>alert(1)</script> {{7*7}} ${jndi:ldap://x}")));
        yield return ("letters there aren't", Json(With(() => "a\0b\u202e\uffff").Replace("a\\u0000", "a\\u0000\\ud800", StringComparison.Ordinal)));
        yield return ("a great deal", Json(With(() => new string('x', 20_000))));
    }

    private static readonly string[] OddQuestions =
    [
        "?id='&lotId=-1&lot=1e99&q=%00&page=-1&m=9999-99&days=x&limit=1e9&before=never&after=x&show=%27&status=%5C&since=0&from=x&to=x&state=ZZ&cat=%27%3B--&text=%F0%9F%98%80%00",
        "?id=99999999999999999999999&lotId=1&lotId=2&q[]=1&page=99999999999&m=&days=-1&limit=-5&before=99999999999999999999&after=%2C&since=9999-12-31T23:59:59Z&ids=1,2,x,,&l=x.y,1.1e9&near=%27&make=%25&model=_&min=-1&max=NaN",
    ];

    private async Task<Dictionary<string, long>> FaultsAsync() => JsonNode.Parse((string)(await api.Database.RunAsync(
        "select coalesce(jsonb_object_agg(id::text, jsonb_build_array(count, source || ': ' || name || ': ' || left(message, 160) || ' at ' || coalesce(route, path, ''))), '{}')::text from app_errors where source <> 'browser'"))!)!.AsObject()
        .ToDictionary((f) => (string)f.Value![1]!, (f) => (long)f.Value![0]!);

    [Fact]
    public async Task RubbishIsTurnedAwayAndNeverTakenForAFaultOfOurs()
    {
        await new Somebody(api).MakeAsync();
        var before = await FaultsAsync();
        var wrong = new List<string>();
        foreach (var who in new[] { People.Visitor(api), new People(api, "a business's owner"), new People(api, "a business's software"), new People(api, "an application", "read", "write") })
        {
            bool Theirs(Address a) => a.Door.For switch
            {
                DoorFor.Anyone or DoorFor.LogIn or DoorFor.Machine => who.Kind == "a visitor",
                DoorFor.Software => who.Kind == "a business's software",
                DoorFor.Application => who.Kind.StartsWith("an application", StringComparison.Ordinal),
                DoorFor.Staff => false,
                _ => who.Kind == "a business's owner",
            };
            foreach (var a in Everywhere().Where(Theirs).Where((a) => a.Pattern is not ("/api/account/delete" or "/api/auth/signout")))
            {
                async Task TryAsync(string path, string what, Func<HttpContent>? body)
                {
                    using var r = await who.AskAsync(a.How, path, body);
                    if ((int)r.StatusCode >= 500 && r.StatusCode != HttpStatusCode.ServiceUnavailable) wrong.Add($"{a.How} {a.Pattern} given {what}: {(int)r.StatusCode} {Short(await r.Content.ReadAsStringAsync())}");
                }
                if (a.How == HttpMethod.Get)
                {
                    foreach (var q in OddQuestions) await TryAsync(Filled(a.Pattern).First() + q, "an odd question", null);
                    // and odd things in the address itself
                    if (a.Pattern.Contains('{'))
                        foreach (var odd in new[] { "%27%3B--", "..%2F..%2Fetc%2Fpasswd", "%01", "0", "-1", "99999999999999999999", new string('a', 2_000) })
                            await TryAsync(Blank().Replace(a.Pattern, odd), $"{Short(odd)[..Math.Min(20, odd.Length)]} in its address", null);
                    continue;
                }
                var path = Filled(a.Pattern).First();
                foreach (var (what, body) in Listens(a.Endpoint).Cast<string?>().Append(null).SelectMany((op) => Rubbish(op).Select((r) => ($"{r.What} ({op})", r.Body)))) await TryAsync(path, what, body);
                await TryAsync(path, "no body", null);
                await TryAsync(path, "half of one", () => new StringContent("{\"op\": \"con", System.Text.Encoding.UTF8, "application/json"));
                await TryAsync(path, "a list", () => new StringContent("[1, 2, 3]", System.Text.Encoding.UTF8, "application/json"));
                await TryAsync(path, "very deep", () => new StringContent(new string('[', 5_000) + new string(']', 5_000), System.Text.Encoding.UTF8, "application/json"));
                await TryAsync(path, "a file that isn't one", () => new MultipartFormDataContent { { new ByteArrayContent([0xFF, 0xD8, 0xFF, 0x00, 0x01]), "file", "../../x.jpg" }, { new StringContent("-1"), "lotId" } });
            }
        }
        await api.SettleAsync();
        var after = await FaultsAsync();
        wrong.AddRange(after.Where((f) => f.Value > before.GetValueOrDefault(f.Key)).Select((f) => $"taken for a fault: {f.Key}"));
        Nothing(wrong, "Rubbish broke something");
    }

    [GeneratedRegex("""\["([A-Za-z_][A-Za-z_0-9]{0,30})"\]|\.(?:Text|TextOrEmpty|Number|Truthy|IsFalse|Object|Has|List)\("([A-Za-z_][A-Za-z_0-9]{0,30})\b""")] private static partial Regex Field();

    /// <summary>Everything an address's own code looks for in what it's sent, nine at a time.</summary>
    private static IEnumerable<string[]> Fields(RouteEndpoint e)
    {
        var type = e.Metadata.GetMetadata<System.Reflection.MethodInfo>()?.DeclaringType;
        while (type is { DeclaringType: { } outer }) type = outer;
        if (type is null) return [];
        return Directory.GetFiles(Path.Combine(TestDatabase.RepoRoot, "api", "src", "Tyrebiter.Api", "Endpoints"), $"{type.Name}*.cs")
            .SelectMany((f) => Field().Matches(File.ReadAllText(f)).Select((m) => m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value))
            .Distinct().Except(["op", "action", "do"]).Order(StringComparer.Ordinal).Chunk(9);
    }

    /// <summary>
    /// A hundred thousand characters in every place words can go: turned away, or dealt with, as quickly as anything else. One request never
    /// holds a server up, whatever's in it (PatternTests holds each pattern to that; this is everything else that reads them, the database too).
    /// </summary>
    [Fact]
    public async Task SomethingVeryLongHoldsNobodyUp()
    {
        await new Somebody(api).MakeAsync();
        var before = await FaultsAsync();
        var wrong = new List<string>();
        var asked = 0;
        var words = new Dictionary<string, object>
        {
            ["numbers in a list"] = Enumerable.Range(1, 15_000).ToArray(),
            ["dots"] = $"a@{new string('.', 100_000)}\n!", ["spaces"] = $"x{new string(' ', 100_000)}x", ["noughts"] = $"{new string('0', 100_000)}!",
            ["tags"] = string.Concat(Enumerable.Repeat("<a ", 33_000)), ["slashes"] = $"https://{new string('/', 100_000)}\n!",
        };
        foreach (var who in new[] { People.Visitor(api), new People(api, "a business's owner"), new People(api, "a business's software"), new People(api, "an application", "read", "write") })
        {
            bool Theirs(Address a) => a.Door.For switch
            {
                DoorFor.Anyone or DoorFor.LogIn or DoorFor.Machine => who.Kind == "a visitor",
                DoorFor.Software => who.Kind == "a business's software",
                DoorFor.Application => who.Kind.StartsWith("an application", StringComparison.Ordinal),
                DoorFor.Staff => false,
                _ => who.Kind == "a business's owner",
            };
            foreach (var a in Everywhere().Where((a) => a.How != HttpMethod.Get && Theirs(a) && a.Pattern is not ("/api/account/delete" or "/api/auth/signout")))
            {
                var path = Filled(a.Pattern).First();
                var ops = Listens(a.Endpoint).Cast<string?>().Append(null).ToList();
                var n = 0;
                foreach (var fields in Fields(a.Endpoint))
                    foreach (var (what, word) in words)
                    {
                        // (everything it does is asked with something long in it, one after another)
                        var press = Press(ops[n++ % ops.Count], false);
                        foreach (var f in fields) press[f] = JsonValue.Create(word) ?? throw new InvalidOperationException(what);
                        var json = press.ToJsonString();
                        async Task<TimeSpan> AskAsync()
                        {
                            var from = System.Diagnostics.Stopwatch.GetTimestamp();
                            using var r = await who.AskAsync(a.How, path, () => new StringContent(json, System.Text.Encoding.UTF8, "application/json"));
                            var took = System.Diagnostics.Stopwatch.GetElapsedTime(from);
                            if ((int)r.StatusCode >= 500 && r.StatusCode != HttpStatusCode.ServiceUnavailable) wrong.Add($"{a.How} {a.Pattern} given a great many {what} in {string.Join(", ", fields)}: {(int)r.StatusCode}");
                            return took;
                        }
                        asked++;
                        // (asked again if it's slow: a busy machine isn't a slow address)
                        if (await AskAsync() is { TotalSeconds: > 1.5 } && await AskAsync() is { TotalSeconds: > 1.5 } twice)
                            wrong.Add($"{a.How} {a.Pattern} given a great many {what} in {string.Join(", ", fields)}: {twice.TotalSeconds:0.0} seconds");
                    }
            }
        }
        await api.SettleAsync();
        var after = await FaultsAsync();
        wrong.AddRange(after.Where((f) => f.Value > before.GetValueOrDefault(f.Key)).Select((f) => $"taken for a fault: {f.Key}"));
        Assert.True(asked > 1_000, $"only {asked} were asked");
        Nothing(wrong, "Something very long held us up");
    }

    /// <summary>The database's own rules, without the API in front of them: what each table would give a visitor, and a member who isn't them.</summary>
    [Fact]
    public async Task NoTableGivesAnybodySomebodyElsesRows()
    {
        await new Somebody(api).MakeAsync();
        var tables = ((string)(await api.Database.RunAsync("select string_agg(format('%I.%I', schemaname, tablename), ',' order by 1) from pg_tables where schemaname in ('public', 'signin', 'auth')"))!).Split(',');
        Assert.True(tables.Length > 200);
        var wrong = new List<string>();
        foreach (var (role, claims) in new[] { ("anon", """{"role": "anon"}"""), ("authenticated", $$"""{"role": "authenticated", "sub": "{{Guid.NewGuid()}}", "aal": "aal2"}""") })
        {
            await using var db = new Npgsql.NpgsqlConnection(api.Database.Connection);
            await db.OpenAsync();
            await using (var be = new Npgsql.NpgsqlCommand($"select set_config('request.jwt.claims', '{claims}', false); set role {role}", db)) await be.ExecuteNonQueryAsync();
            foreach (var table in tables)
            {
                // a column at a time, as some are anybody's and the ones beside them aren't
                await using var ask = new Npgsql.NpgsqlCommand($"select string_agg(quote_ident(attname), ',') from pg_attribute where attrelid = '{table}'::regclass and attnum > 0 and not attisdropped and has_column_privilege('{role}', attrelid, attnum, 'select')", db);
                string? columns = null;
                try
                {
                    columns = await ask.ExecuteScalarAsync() as string;
                }
                catch (Npgsql.PostgresException)
                {
                    // (not even its name)
                }
                if (columns is null) continue;
                await using var read = new Npgsql.NpgsqlCommand($"select string_agg(to_jsonb(x)::text, ' ') from (select {columns} from {table}) x", db);
                try
                {
                    wrong.AddRange(Somebody.In(await read.ExecuteScalarAsync() as string ?? "").Select((what) => $"{role} can read {what} from {table}"));
                }
                catch (Npgsql.PostgresException e) when (e.SqlState == "42501")
                {
                    // refused, as it should be
                }
            }
        }
        Nothing(wrong, "A table gives away somebody else's row");
    }


    /// <summary>
    /// What each role is ever shown about somebody, over every staff page it can open. Nobody's shown what a bidder would go to, an email, a
    /// mobile or a street but where writing to them, ringing them or sending them something is the work (the rest is asked for, one at a time,
    /// and kept: Security/OurTeam.cs), or an account number but whoever pays it. A page that starts showing more fails here.
    /// </summary>
    private static readonly Dictionary<string, string[]> Shown = new(StringComparer.Ordinal)
    {
        ["support"] =
        [
            "a dispute report", "a history report", "a message to us", "a note on a sale that fell through", "a note to a courier", "an offer", "our reference", "our team's note on a member",
            "the buyer's email: /messages", "the buyer's first name", "the buyer's last name", "the buyer's mobile: /couriers/{id:long}", "the name on the buyer's bank account",
            "the seller's first name", "the seller's last name", "the seller's mobile: /couriers/{id:long}", "where a courier delivers", "where a courier picks up", "why a fee was refunded",
        ],
        ["safety"] =
        [
            "a dealer's licence", "a history report", "a note on a sale that fell through", "a report about feedback", "an offer", "our note on a store", "our reference", "our team's note on a member",
            "the buyer's first name", "the buyer's last name", "the name on the buyer's bank account", "the seller's first name", "the seller's last name", "why a fee was refunded",
        ],
        ["finance"] =
        [
            "a history report", "a note on a sale that fell through", "a note to a courier", "our reference", "our team's note on a member", "the buyer's BSB: /balances",
            "the buyer's first name", "the buyer's last name", "the buyer's mobile: /couriers/{id:long}", "the name on the buyer's bank account", "the seller's first name", "the seller's last name",
            "the seller's mobile: /couriers/{id:long}", "where a courier delivers", "where a courier picks up", "why a fee was refunded", "why invoicing is on hold",
        ],
        ["sales"] =
        [
            "a dealer's licence", "our note on a store", "our note on an advertiser", "the seller's email: /ads /ads/campaigns/{id:long}", "the seller's first name", "the seller's last name",
        ],
        ["marketing"] = [],
        ["tech"] = ["an application's purpose", "the seller's email: /api-apps /api-apps/{id:long}"],
    };

    [Fact]
    public async Task EachRoleSeesOnlyWhatItsWorkNeeds()
    {
        await new Somebody(api).MakeAsync();
        var pages = Everywhere().Where((a) => a.Door is { For: DoorFor.Staff, Need: not "act" }).ToList();
        var wrong = new List<string>();
        foreach (var (role, may) in Shown)
        {
            var who = new People(api, "our team", role) { Aal = "aal2" };
            var seen = new SortedDictionary<string, SortedSet<string>>(StringComparer.Ordinal);
            foreach (var a in pages.Where((a) => StaffRoles.CanOpen([role], a.Door.Need)))
                foreach (var path in Filled(a.Pattern).Concat(a.Pattern.Contains("members/", StringComparison.Ordinal) ? [$"/api/admin/members/{Somebody.Seller}"] : []))
                    foreach (var asked in Asked)
                    {
                        using var r = await who.AskAsync(a.How, path + asked);
                        foreach (var what in Somebody.In(await r.Content.ReadAsStringAsync()).Except(Somebody.In(asked)))
                            (seen.TryGetValue(what, out var on) ? on : seen[what] = []).Add(a.Pattern.Replace("/api/admin", "", StringComparison.Ordinal));
                    }
            foreach (var (what, on) in seen)
            {
                if (may.Contains(what, StringComparer.Ordinal)) continue;
                var where = may.FirstOrDefault((m) => m.StartsWith($"{what}: ", StringComparison.Ordinal))?[(what.Length + 2)..].Split(' ') ?? [];
                if (on.Except(where, StringComparer.Ordinal).ToList() is { Count: > 0 } also) wrong.Add($"{role} is shown {what} on {string.Join(", ", also)}");
            }
            // (and a list that's longer than it needs to be hides the next mistake)
            wrong.AddRange(may.Select((m) => m.Split(": ")[0]).Where((m) => !seen.ContainsKey(m)).Select((m) => $"{role} isn't shown {m} any more: take it off this list"));
        }
        Nothing(wrong, "Somebody on our team is shown what their work doesn't need");
    }
}
