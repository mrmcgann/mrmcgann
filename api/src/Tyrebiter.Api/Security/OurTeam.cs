using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.HttpResults;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Security;

/// <summary>
/// Our own team, locked (migration 182; build 29; docs/legal-basis.md, section 134): no one log-in that's stolen, and no one person, can empty
/// the place. The staff pages open with a passkey an owner has said yes to (the database's staff_access()); what moves money, closes an
/// account or changes the team wants it again, there and then (<see cref="TouchAsync"/>); the riskiest of it takes two people
/// (<see cref="TwoAsync"/>); who looked at whom is kept, with a limit nobody's job gets near (<see cref="LookAsync"/>); and what's private is
/// hidden until somebody asks to see it (<see cref="Hide"/>).
/// </summary>
public static class OurTeam
{
    private static OwnSignIn? Own(HttpContext ctx) => ctx.RequestServices.GetService<ISignIn>() as OwnSignIn;

    /// <summary>Whether we sign members in ourselves, so the staff pages open with a passkey (else with two-step sign-in, as they did).</summary>
    public static bool Ours(HttpContext ctx) => Own(ctx) is not null;

    /// <summary>The network this came from, as staff_access() knows it: the pages open only on one the passkey's been used on. Null while somebody else signs members in.</summary>
    public static byte[]? Network(HttpContext ctx) => Own(ctx) is null ? null : Whereabouts.Network(ctx.RequestServices.GetRequiredService<SignInKeys>(), Limits.ClientIp(ctx));

    private static Guid? SessionOf(HttpContext ctx) => Guid.TryParse(ctx.User.FindFirst("session_id")?.Value, out var s) ? s : null;

    /// <summary>
    /// Null to go ahead, or the answer that asks for their passkey: 403 "fresh" with `staff`, which the website sees to and then sends the same
    /// press again (web/src/app/core/first.ts). While somebody else signs members in there's nothing to ask.
    /// </summary>
    public static async Task<IResult?> TouchAsync(HttpContext ctx, Db db)
    {
        if (Own(ctx) is null) return null;
        if (SessionOf(ctx) is { } session && await db.ScalarAsync(Caller.Service, "select staff_touched($1, $2)", [session, Whereabouts.Shown(ctx) is { } page ? page : DBNull.Value], ctx.RequestAborted) == "True") return null;
        Once.NotDone(ctx);
        return Results.Json(new { error = StaffRoles.Word("touchFirst"), code = "fresh", staff = true }, statusCode: StatusCodes.Status403Forbidden);
    }

    /// <summary>Whether an action sent with this body wants their passkey again (STAFF_TOUCH; a fix put live, an account closed from a dispute report). Only checking never does.</summary>
    public static bool WantsTouch(string action, JsonObject? body) => !Dry(body) && (StaffRoles.Touch.Contains(action)
        || (action == "health" && Text(body?["action"]) == "fix-merge") || (action == "dispute" && body?["closeAccount"] is JsonValue c && c.GetValueKind() == JsonValueKind.True));

    private static bool Dry(JsonObject? body) => body?["dry"] is { } d && Js.Truthy(d);

    private static string Text(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : "";

    // ===== two people =====

    /// <summary>Something that takes two people, in words for whoever's asked to say yes: always, or once it comes to enough (STAFF_TWO).</summary>
    private sealed record Risky(string What, double? Amount = null, Guid? About = null);

    /// <summary>
    /// Null to go ahead: it doesn't take two people, somebody else has said yes, or there's nobody else who could (and everybody's told). Else
    /// the answer: who's been asked, who said no and why, or until when one person can't do it alone (whoever could have said yes has just
    /// been taken off the team: staff_ask()).
    /// </summary>
    public static async Task<IResult?> TwoAsync(HttpContext ctx, Db db, Caller who, string action, JsonObject body)
    {
        if (Own(ctx) is null || Dry(body) || who.UserId is not { } me) return null;
        if (await WhatAsync(ctx, db, who, action, body) is not { } risky) return null;
        var what = risky.What;
        if (risky.Amount is { } amount)
        {
            if (!StaffRoles.Two.TryGetValue(action, out var most)) return null;
            if (amount < most)
            {
                // (one of many small ones takes two as well, once they come to enough)
                var sums = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select staff_money_look($1, $2, $3, $4::numeric, $5::numeric)::text",
                    [me, action, risky.About.HasValue ? risky.About.Value : DBNull.Value, amount, most], ctx.RequestAborted) ?? "null");
                if (sums is null) return null;
                what += sums["member"] is { } m ? $" That comes to {Money(Js.Number(m))} for them in a week." : $" That comes to {Money(Js.Number(sums["day"]))} today.";
            }
        }
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{action}\n{Sorted(body)?.ToJsonString()}"));
        var roles = StaffRoles.Actions.TryGetValue(action, out var r) ? r : [];
        var said = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select staff_ask($1, $2, $3, $4, $5, $6, $7)::text",
            [me, action, hash, what, roles, action is "staff-add" or "staff-roles" or "staff-remove" && risky.About.HasValue ? risky.About.Value : DBNull.Value, From(ctx)], ctx.RequestAborted) ?? "{}")!.AsObject();
        if (said["go"] is not null)
        {
            ctx.Items[Second] = said["alone"] is not null ? "nobody else could" : Text(said["by"]);
            return null;
        }
        Once.NotDone(ctx);
        var error = said["wait"] is { } until
            ? AuthWords.Fill(StaffRoles.Word("secondWait"), new Dictionary<string, string> { ["at"] = AuthWords.When(until.GetValue<DateTimeOffset>()) })
            : said["no"] is { } no
            ? AuthWords.Fill(StaffRoles.Word("secondNo"), new Dictionary<string, string> { ["who"] = Text(said["by"]), ["why"] = Text(no) })
            : AuthWords.Fill(StaffRoles.Word("second"), new Dictionary<string, string> { ["who"] = Text(said["asked"]) });
        return Results.Json(new { error, code = "second" }, statusCode: StatusCodes.Status409Conflict);
    }

    private static readonly object Second = new();

    /// <summary>Who else said yes to what's being done, for the admin log.</summary>
    public static string? SecondOf(HttpContext ctx) => ctx.Items[Second] as string;

    /// <summary>The staff page it was pressed on ("/admin/balances"), to send them back to.</summary>
    private static string From(HttpContext ctx) =>
        Uri.TryCreate(ctx.Request.Headers.Referer.ToString(), UriKind.Absolute, out var u) && u.AbsolutePath.StartsWith("/admin", StringComparison.Ordinal) && u.PathAndQuery.Length <= 200 ? u.PathAndQuery : "/admin";

    /// <summary>The same request, however its fields were ordered.</summary>
    private static JsonNode? Sorted(JsonNode? n) => n switch
    {
        JsonObject o => new JsonObject(o.OrderBy((x) => x.Key, StringComparer.Ordinal).Select((x) => KeyValuePair.Create(x.Key, Sorted(x.Value)))),
        JsonArray a => new JsonArray([.. a.Select(Sorted)]),
        _ => n?.DeepClone(),
    };

    private static string Money(double n) => ErrorWords.Money(n, true);

    /// <summary>What it is, when it might take two people; null for anything that never does, and for what the action itself will refuse.</summary>
    private static async Task<Risky?> WhatAsync(HttpContext ctx, Db db, Caller who, string action, JsonObject b)
    {
        async Task<JsonObject?> Row(string sql, params object[] args) => JsonNode.Parse(await db.ScalarAsync(Caller.Service, sql, args, ctx.RequestAborted) ?? "null") as JsonObject;
        static Guid? Id(JsonNode? n) => Guid.TryParse(Text(n), out var g) ? g : null;
        switch (action)
        {
            case "balance-adjust":
            {
                var amount = AdminActions.AdjustAmount(b["amount"]);
                if (double.IsNaN(amount) || amount == 0 || AdminActions.MemberEmail(b["member"]) is not { } email) return null;
                var x = await Row("select jsonb_build_object('id', id)::text from profiles where lower(email) = lower($1) and deleted_at is null order by created_at limit 1", email);
                return new($"{(amount > 0 ? "Put" : "Take")} {Money(Math.Abs(amount))} {(amount > 0 ? "on" : "off")} the balance of {Short(email)}: “{Short(Js.String(b["reason"] ?? ""))}”.", Math.Abs(amount), Id(x?["id"]));
            }
            case "topup-record":
            {
                var received = AdminActions.TopupReceived(b["received"]);
                if (!(received > 0)) return null;
                var x = await Row("select jsonb_build_object('id', user_id, 'who', staff_label(user_id))::text from balance_topups where reference = upper(trim($1))", Js.String(b["reference"] ?? ""));
                return new($"Record a top-up of {Money(received)} by hand, for {Text(x?["who"])} ({Short(Js.String(b["reference"] ?? ""))}; the bank's reference: “{Short(Js.String(b["bankRef"] ?? ""))}”).", received, Id(x?["id"]));
            }
            case "bank-statement":
            {
                // (what it would put on members' balances: a line somebody made up is a top-up like any other)
                var (lines, _) = BankStatement.Read(Text(b["statementText"]));
                if (lines is null) return null;
                var rows = new JsonArray([.. lines.Where((l) => l.Amount > 0).Select((l) => (JsonNode)new JsonObject { ["amount"] = l.Amount, ["description"] = l.Description })]);
                var on = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select statement_topups($1::jsonb)::text", [Db.Json(rows.ToJsonString())], ctx.RequestAborted) ?? "[]")!.AsArray();
                var most = on.GroupBy((x) => Text(x!["about"])).Select((g) => (Who: Text(g.First()!["who"]), Sum: g.Sum((x) => Js.Number(x!["amount"])))).OrderByDescending((g) => g.Sum).FirstOrDefault();
                return most.Sum < StaffRoles.Two[action] ? null
                    : new($"Upload a bank statement that puts {Money(on.Sum((x) => Js.Number(x!["amount"])))} on members' balances, {Money(most.Sum)} of it on {most.Who}'s. Look at it in internet banking before you say yes.");
            }
            case "balance-withdrawal":
            {
                if (Text(b["decision"]) is "cancel" or "hold" || Js.Id(Js.Number(b["id"])) is not { } id) return null;
                var w = await Row("select jsonb_build_object('payout', payout, 'id', user_id, 'who', staff_label(user_id))::text from balance_withdrawals where id = $1 and status = 'requested'", id);
                return w is null ? null : new($"Mark a cash-out of {Money(Js.Number(w["payout"]))} to {Text(w["who"])} as paid.", Js.Number(w["payout"]), Id(w["id"]));
            }
            case "fee-refund":
            {
                // (its own check says how much it comes to: none given is all that's left)
                if (Js.Id(Js.Number(b["feeId"])) is not { } fee) return null;
                var amount = b["amount"] is null || Js.String(b["amount"]).Trim().Length == 0 ? (object)DBNull.Value : Js.Number(b["amount"]);
                JsonObject? check, whose;
                try
                {
                    check = JsonNode.Parse(await db.ScalarAsync(who, "select admin_fee_refund($1, $2::bigint, $3::numeric, $4, $5, true)::text",
                        [Text(b["kind"]), fee, amount is double d && !double.IsFinite(d) ? -1 : amount, Text(b["why"]), Text(b["to"]) is "balance" or "card" ? Text(b["to"]) : DBNull.Value], ctx.RequestAborted) ?? "null") as JsonObject;
                    whose = await Row("select jsonb_build_object('id', f ->> 'user', 'who', staff_label((f ->> 'user')::uuid))::text from (select fee_refund_of($1, $2::bigint)) x(f)", Text(b["kind"]), fee);
                }
                catch (PostgresException)
                {
                    return null; // the action itself says what's wrong with it
                }
                return check is null ? null : new($"Refund {Money(Js.Number(check["amount"]))} of our fees to {Text(whose?["who"])}: “{Short(Text(b["why"]))}”.", Js.Number(check["amount"]), Id(whose?["id"]));
            }
            case "billing-payment":
            {
                if (Js.Id(Js.Number(b["id"])) is not { } account || !(Js.Number(b["amount"]) > 0)) return null;
                var x = await Row("select jsonb_build_object('id', a.user_id, 'who', coalesce(nullif(p.company_name, ''), staff_label(p.id)))::text from billing_accounts a join profiles p on p.id = a.user_id where a.id = $1", account);
                return new($"Record a payment of {Money(Js.Number(b["amount"]))} by hand on {Text(x?["who"])}'s monthly invoice: “{Short(Text(b["note"]))}”.", Js.Number(b["amount"]), Id(x?["id"]));
            }
            case "billing":
            {
                if (Text(b["do"]) is not ("approve" or "limit") || Js.Id(Js.Number(b["id"])) is not { } account || !(Js.Number(b["limit"]) >= StaffRoles.Two[action])) return null;
                var x = await Row("select jsonb_build_object('who', coalesce(nullif(p.company_name, ''), staff_label(p.id)))::text from billing_accounts a join profiles p on p.id = a.user_id where a.id = $1", account);
                return new($"Let {Text(x?["who"]) switch { { Length: > 0 } n => n, _ => "a business" }} owe us up to {Money(Js.Number(b["limit"]))} on monthly invoicing.");
            }
            case "staff-add" or "staff-roles" when (b["roles"] as JsonArray)?.Any((x) => Text(x) == "owner") == true:
            {
                var them = Id(b["userId"]);
                var already = them is { } id ? await Row(OnTeam, id) : null;
                return Yes(already?["owner"]) ? null : new($"Make {(Text(already?["who"]) is { Length: > 0 } n ? n : Short(Text(b["email"])))} an owner: everything on the site, and who's on the team.", null, them);
            }
            // (taking an owner away: their passkey can be taken off on its own, at once, by any other owner)
            case "staff-roles" or "staff-remove":
            {
                if (Id(b["userId"]) is not { } id || await Row(OnTeam, id) is not { } them || !Yes(them["owner"])) return null;
                return new($"{(action == "staff-remove" ? $"Take {Text(them["who"])}, an owner, off the team" : $"Make {Text(them["who"])} an owner no longer")}{(Text(b["why"]) is { Length: > 0 } why ? $": “{Short(why)}”" : "")}.", null, id);
            }
            case "account-email":
            {
                if (Id(b["userId"]) is not { } id) return null;
                var x = await Row("select jsonb_build_object('who', staff_label($1))::text", id);
                return new($"Move {Text(x?["who"])}'s account to another email address, {Short(Text(b["email"]))}, because they've lost the one they had. How we know it's them: “{Short(Text(b["how"]), 300)}”.");
            }
        }
        return null;
    }

    private const string OnTeam = "select jsonb_build_object('who', staff_label(s.user_id), 'owner', 'owner' = any(s.roles))::text from staff_members s where s.user_id = $1";

    private static bool Yes(JsonNode? n) => n is JsonValue v && v.GetValueKind() == JsonValueKind.True;

    private static string Short(string s, int most = 120)
    {
        var t = string.Join(' ', s.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return t.Length <= most ? t : string.Concat(t.AsSpan(0, most - 1).TrimEnd(), "…");
    }

    // ===== who looked at whom =====

    /// <summary>
    /// A page about a member (or a detail, or a file), kept before it's shown. Null to go ahead; else it's more than anybody's job needs in an
    /// hour or a day, the owners have been told, and this is the answer.
    /// </summary>
    public static async Task<IResult?> LookAsync(HttpContext ctx, Db db, Caller who, string kind, Guid? about, string page, string? what = null)
    {
        var ok = await db.ScalarAsync(Caller.Service, "select staff_look($1, $2, $3, $4, $5)", [who.UserId!.Value, kind, about.HasValue ? about.Value : DBNull.Value, page, what is null ? DBNull.Value : what], ctx.RequestAborted);
        return ok == "True" ? null : Members.Fail(StaffRoles.Word("tooManyLooks"), StatusCodes.Status429TooManyRequests);
    }

    // ===== what's private =====

    private static readonly HashSet<string> Emails = new(StringComparer.Ordinal) { "email", "buyer_email", "seller_email" };
    private static readonly HashSet<string> Mobiles = new(StringComparer.Ordinal) { "mobile", "phone", "buyer_mobile", "seller_mobile" };
    private static readonly HashSet<string> Addresses = new(StringComparer.Ordinal) { "street", "address", "line1", "line2" };

    /// <summary>
    /// Everybody's email, mobile and street in an answer, with only enough of each left to tell one from another ("r•••@gmail.com",
    /// "•••• ••• 678"). The page has a Show button beside each (POST /api/admin/show), which is kept.
    /// </summary>
    public static JsonNode? Hide(JsonNode? n)
    {
        switch (n)
        {
            case JsonArray a:
                foreach (var x in a) Hide(x);
                break;
            case JsonObject o:
                foreach (var (k, v) in o.ToList())
                {
                    if (v is JsonValue s && s.GetValueKind() == JsonValueKind.String && s.GetValue<string>() is { Length: > 0 } t)
                    {
                        if (Emails.Contains(k)) o[k] = DeviceNames.MaskEmail(t);
                        else if (Mobiles.Contains(k)) o[k] = DeviceNames.MaskPhone(t);
                        else if (Addresses.Contains(k)) o[k] = "•••";
                    }
                    else Hide(v);
                }
                break;
        }
        return n;
    }

    /// <summary>
    /// A staff page's answer as it leaves (Security/Doors.cs): with contact details hidden, unless writing to them is what the page is for
    /// (STAFF_SHOWN). Every one goes through here, so a page somebody adds tomorrow hides them without being asked to.
    /// </summary>
    internal static object? Masked(object? answer, string page) => !StaffRoles.Shown.Contains(page)
        && answer is ContentHttpResult { ResponseContent: { Length: > 2 } json, ContentType: { } type } said && type.StartsWith("application/json", StringComparison.Ordinal)
            ? Results.Text(Hide(JsonNode.Parse(json))?.ToJsonString() ?? "null", type, statusCode: said.StatusCode) : answer;

    /// <summary>
    /// A listing as this role's work needs it: support and safety see who's on it; finance, its fees and who bought it; sales, only its seller's
    /// name and the listing, to help them with it. (Nobody sees what anyone would go to, or a reserve while the auction's on: admin_listing().)
    /// </summary>
    public static JsonObject ListingFor(JsonObject listing, IReadOnlyList<string> roles)
    {
        if (StaffRoles.Has(roles, ["support", "safety"])) return listing;
        foreach (var k in new[] { "bidders", "removed", "reports", "price_offers" }) if (listing.ContainsKey(k)) listing[k] = new JsonArray();
        if (listing["private"] is JsonObject own && own["reserve_price"] is not null)
        {
            own["reserve_price"] = null;
            own["reserve_hidden"] = true;
        }
        if (StaffRoles.Has(roles, ["finance"])) return listing;
        foreach (var k in new[] { "sales", "problems", "balance" }) if (listing.ContainsKey(k)) listing[k] = new JsonArray();
        foreach (var k in new[] { "sale", "fee_refunds", "background" }) if (listing.ContainsKey(k)) listing[k] = null;
        if (listing["seller"] is JsonObject seller) foreach (var k in new[] { "email", "mobile", "balance" }) seller.Remove(k);
        return listing;
    }

    /// <summary>POST /api/admin/show { about, what, page }: one private detail of one member, to somebody whose role includes seeing it; kept each time.</summary>
    public static async Task<(int Status, JsonObject Answer)> ShowAsync(HttpContext ctx, Db db, Caller who, Body b)
    {
        var what = b.Text("what") ?? "";
        if (!Guid.TryParse(b.Text("about"), out var about) || !StaffRoles.Details.TryGetValue(what, out var allowed)) return (400, new JsonObject { ["error"] = AdminWords.Word("unknownAction") });
        if (!StaffRoles.Has(who.Roles, allowed)) return (403, new JsonObject { ["error"] = StaffRoles.Word("details") });
        if (await LookAsync(ctx, db, who, "detail", about, b.Text("page") is { Length: > 0 and <= 60 } p ? p : "users", what) is not null)
            return (429, new JsonObject { ["error"] = StaffRoles.Word("tooManyLooks") });
        var value = await db.ScalarAsync(who, "select admin_detail($1, $2)", [about, what], ctx.RequestAborted);
        // (where somebody's cash-out goes, for whoever's paying it: it's kept sealed)
        if (what == "bank") value = ctx.RequestServices.GetRequiredService<Vault>().Account(Vault.CashOuts, about, value);
        return (200, new JsonObject { ["value"] = value });
    }
}
