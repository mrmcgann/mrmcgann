using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// Joining and the member's own account (src/app/api/profile, verify, account and unsubscribe): their details, the
/// Terms (and the creator whose link they joined by), the mobile check, a business's name and ABN, asking to close the
/// account, deleting it (the app stores require it), and one-click unsubscribing from optional emails.
/// </summary>
public static partial class AccountEndpoints
{
    private static readonly JsonNode Shared = LoadProfile();
    private static readonly string[] States = Shared["states"]!.AsArray().Select((x) => (string)x!).ToArray();
    private static readonly string[] Optional = ["marketing", "searches", "ending", "favourites", "price_drop", "dealer_reply", "watch_offer", "fixed_offer", "suggestions", "chat", "discover"];

    /// <summary>shared.json "profile": the states an address can be in, and a business membership's field words (migration 87).</summary>
    private static JsonNode LoadProfile()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("shared.json") ?? throw new InvalidOperationException("shared.json is missing");
        return JsonNode.Parse(stream)!["profile"]!;
    }

    /// <summary>MEMBERSHIP_WORDS' field words (src/lib/memberWords.ts): name, abn, gst, agree.</summary>
    internal static string MembershipWord(string key) => (string)Shared["membership"]![key]!;

    /// <summary>BIRTHDAY's (src/lib/memberWords.ts): again, other, tries.</summary>
    internal static string BirthdayWord(string key) => (string)Shared["birthday"]![key]!;

    public static void MapAccountEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/profile", Profile).RequireRateLimiting("member");
        app.MapPost("/api/verify/send", SendCode).RequireRateLimiting("member");
        app.MapPost("/api/verify/check", CheckCode).RequireRateLimiting("member");
        app.MapPost("/api/account/business", Business).RequireRateLimiting("member");
        app.MapPost("/api/account/close", Close).RequireRateLimiting("member");
        app.MapGet("/api/account/delete", DeletionBlockers);
        app.MapPost("/api/account/delete", Delete).RequireRateLimiting("member");
        app.MapPost("/api/unsubscribe", Unsubscribe);
    }

    private static ILogger Log(HttpContext ctx) => ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Tyrebiter.Api.Account");

    /// <summary>String(x || ""): nothing, or anything falsy, is "".</summary>
    private static string Or(JsonNode? v) => Js.Truthy(v) ? Js.String(v) : "";

    /// <summary>The member's profile as the website's getSession() has it (me()), or null.</summary>
    private static async Task<JsonObject?> ProfileAsync(Db db, Caller who) => JsonNode.Parse(await db.ScalarAsync(who, "select me()::text") ?? "null") as JsonObject;

    /// <summary>
    /// POST { terms: true }: the member accepts the current Terms, and is counted for the creator whose link they used
    /// first or whose code they typed (creator agreement 6.2). POST the details: name, date of birth, mobile, address and
    /// why they're here; each problem comes back against its field. Joining as a business (membership: "business", or a
    /// business member's own details) adds its name, ABN and GST (company, abn, gst), and makes the membership a business
    /// one for good (profile_business(), migration 87).
    /// <para>
    /// A date of birth is asked for to see they're 18, and isn't kept (migration 183): only a mark of it, which says whether the same one's
    /// given again. It's asked for again when somebody changes the name on their account, which is what somebody who'd got into it would do
    /// to pass themselves off as its owner.
    /// </para>
    /// </summary>
    internal static async Task<IResult> Profile(HttpContext ctx, Db db, Limits limits, SignedLinks links, IHostEnvironment env)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (!await limits.AllowAsync($"profile:{who.UserId}", 40, 3600)) return Members.Fail("Too many changes. Try again in an hour.", 429);
        if (b.Truthy("terms"))
        {
            await MemberEndpoints.AcceptTermsAsync(db, who.UserId!.Value);
            await ClaimReferralAsync(ctx, db, links, env, who.UserId!.Value);
            return Results.Json(new { ok = true });
        }
        var v = new JsonObject
        {
            ["first_name"] = Js.Trim(Spaces().Replace(Or(b["first_name"]), " ")), ["last_name"] = Js.Trim(Spaces().Replace(Or(b["last_name"]), " ")),
            ["mobile"] = NoSpaces().Replace(Or(b["mobile"]), ""), ["street"] = Js.Trim(Spaces().Replace(Or(b["street"]), " ")), ["suburb"] = Js.Trim(Spaces().Replace(Or(b["suburb"]), " ")),
            ["state"] = Or(b["state"]), ["postcode"] = Js.Trim(Or(b["postcode"])), ["intent"] = b.Text("intent") is "buy" or "sell" or "both" ? b.Text("intent") : "buy",
        };
        string S(string k) => (string)v[k]!;
        var err = new JsonObject();
        if (S("first_name").Length == 0) err["first_name"] = "Enter your first name.";
        if (S("last_name").Length == 0) err["last_name"] = "Enter your last name.";
        // what other people are sent says who it's from by these, so each has to be a name, and not ours (migration 185)
        var wrong = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_strip_nulls(jsonb_build_object('first_name', person_name_problem($1), 'last_name', person_name_problem($2), 'company', business_name_problem($3)))::text
            """, [S("first_name"), S("last_name"), Or(b["company"])]) ?? "{}")!.AsObject();
        foreach (var k in (string[])["first_name", "last_name"]) if (wrong[k] is { } said && err[k] is null) err[k] = said.DeepClone();
        var current = await ProfileAsync(db, who);
        // once it's been seen they're 18 it isn't asked for again, unless it's another name that's going on the account
        var told = Js.Truthy(current?["details_done"]) && await db.ScalarAsync(Caller.Service, "select exists (select 1 from member_ages where user_id = $1) or exists (select 1 from profiles where id = $1 and dob is not null)", [who.UserId!.Value]) == "True";
        var renamed = told && (Letters(S("first_name")) != Letters(Js.String(current?["first_name"])) || Letters(S("last_name")) != Letters(Js.String(current?["last_name"])));
        var dob = Or(b["dob"]);
        var born = DateOnly.TryParseExact(dob, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var day) ? day : (DateOnly?)null;
        if (born is null)
        {
            if (!told) err["dob"] = "Enter your date of birth.";
            else if (renamed) err["dob"] = BirthdayWord("again");
        }
        else if (born.Value.AddYears(18) > DateOnly.FromDateTime(DateTime.UtcNow.AddHours(10))) err["dob"] = "You must be 18 or over to join.";
        if (!Mobile().IsMatch(S("mobile"))) err["mobile"] = "Enter an Australian mobile, like 0412 345 678.";
        if (S("street").Length == 0) err["street"] = "Enter your street address.";
        else if (S("street").Length > 120) err["street"] = "Keep it to 120 characters.";
        if (S("suburb").Length == 0) err["suburb"] = "Enter your suburb.";
        else if (S("suburb").Length > 60) err["suburb"] = "Keep it to 60 characters.";
        if (!States.Contains(S("state"))) err["state"] = "Choose your state.";
        if (!Postcode().IsMatch(S("postcode"))) err["postcode"] = "4 digits.";
        // a business: chosen as they join, or a business member's own details (never back to personal from here)
        JsonObject? business = null;
        if (b.Text("membership") == "business" || ((string?)current?["membership"] == "business" && b.Has("company")))
        {
            var company = Js.Trim(Spaces().Replace(Or(b["company"]), " "));
            var abn = ListItem.CleanAbn(b["abn"] is null ? "" : Js.String(b["abn"]));
            var gst = b.Truthy("gst");
            if (company.Length is < 2 or > 120) err["company"] = MembershipWord("name");
            else if (wrong["company"] is { } said) err["company"] = said.DeepClone();
            if (abn.Length > 0 && !ListItem.IsAbn(abn)) err["abn"] = MembershipWord("abn");
            else if (gst && abn.Length == 0) err["abn"] = MembershipWord("gst");
            business = new JsonObject { ["company"] = company, ["abn"] = abn, ["gst"] = gst, ["switch"] = true };
        }
        if (err.Count > 0) return Edge.Json(new JsonObject { ["errors"] = err }.ToJsonString(), 400);
        // the mobile buyers and sellers are given, and we call: one that's been checked isn't changed by whoever's at the keyboard
        var was = Js.Truthy(current?["mobile_verified"]) && Js.Truthy(current?["mobile"]) ? Js.String(current!["mobile"]) : null;
        var moved = was is not null && was != S("mobile");
        if ((moved || renamed || BusinessMoved(current, business)) && await Fresh.FirstAsync(ctx) is { } first) return first;
        if (born is { } given)
        {
            // (five tries a day at whose birthday it is: after that it's us they ask)
            if (renamed && !await limits.AllowAsync($"birthday:{who.UserId}", 5, 86_400)) return Edge.Json(new JsonObject { ["errors"] = new JsonObject { ["dob"] = BirthdayWord("tries") } }.ToJsonString(), 400);
            var mark = ctx.RequestServices.GetRequiredService<Vault>().Birthday(who.UserId!.Value, given.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
            if (await db.ScalarAsync(Caller.Service, "select member_age($1, $2, $3, $4, $5)", [who.UserId!.Value, mark, given, S("first_name"), S("last_name")]) == "other")
                return Edge.Json(new JsonObject { ["errors"] = new JsonObject { ["dob"] = BirthdayWord("other") } }.ToJsonString(), 400);
        }
        v["details_done"] = true;
        var cols = string.Join(", ", v.Select((kv) => kv.Key));
        try
        {
            await db.ScalarAsync(who, $"update profiles set ({cols}) = (select {cols} from jsonb_populate_record(null::profiles, $1)) where id = auth.uid()", [Db.Json(v.ToJsonString())]);
        }
        catch (PostgresException)
        {
            return Members.Fail("We couldn't save your details. Please try again.");
        }
        if (moved) await Fresh.ToldAsync(ctx, "mobile", "noticeMobile", DeviceNames.MaskPhone(S("mobile")), new() { ["to"] = DeviceNames.MaskPhone(S("mobile")) }, was: was);
        if (business is not null)
        {
            try
            {
                await db.ScalarAsync(who, "select profile_business($1::jsonb)::text", [Db.Json(business.ToJsonString())]);
            }
            catch (PostgresException e)
            {
                return Members.Fail(Members.Friendly(e, Log(ctx)));
            }
            if (BusinessMoved(current, business)) await Fresh.ToldAsync(ctx, "business", "noticeBusiness", "", was: BusinessWas(current));
        }
        return Results.Json(new { ok = true });
    }

    /// <summary>A name's letters alone, in small ones: "O'Brien" and "OBRIEN" are the same one (identity_hashes() has them this way too).</summary>
    private static string Letters(string? name) => new([.. (name ?? "").Where(char.IsLetter).Select(char.ToLowerInvariant)]);

    /// <summary>What a business's details were, for "This wasn't me" to put back.</summary>
    private static JsonObject BusinessWas(JsonObject? current) => new()
    {
        ["company"] = current?["company_name"]?.DeepClone(), ["abn"] = current?["abn"]?.DeepClone(), ["gst"] = Js.Truthy(current?["gst_registered"]),
    };

    /// <summary>A business's name or ABN changing (it's on everything it sells): never the first time, as they join or switch.</summary>
    private static bool BusinessMoved(JsonObject? current, JsonObject? to)
    {
        static string Is(JsonNode? n) => Js.Truthy(n) ? Js.String(n) : "";
        return to is not null && (string?)current?["membership"] == "business" && Is(current?["company_name"]).Length > 0
            && (Is(to["company"]) is { Length: > 0 } name && name != Is(current?["company_name"]) || Is(to["abn"]) is { Length: > 0 } abn && abn != Is(current?["abn"]));
    }

    /// <summary>
    /// claimAndClear(): as someone joins, count them for the creator whose link they used first (the signed st_ref
    /// cookie) or whose code they typed on the sign-up form. Never fails the joining; the cookie goes once it's done its job.
    /// </summary>
    internal static async Task ClaimReferralAsync(HttpContext ctx, Db db, SignedLinks links, IHostEnvironment env, Guid userId)
    {
        var cookie = ctx.Request.Cookies[SignedLinks.CreatorCookie];
        string result;
        try
        {
            var r = links.CreatorRef(cookie);
            var said = await db.ScalarAsync(Caller.Service, "select creator_claim($1, $2::text, $3::timestamptz)", [userId, r?.Code, r?.At]);
            result = string.IsNullOrEmpty(said) ? "none" : said;
        }
        catch (NpgsqlException e)
        {
            Log(ctx).LogError(e, "Creator referral not recorded");
            result = "error";
        }
        if (!string.IsNullOrEmpty(cookie) && result != "error")
            ctx.Response.Cookies.Append(SignedLinks.CreatorCookie, "", new CookieOptions
            {
                HttpOnly = true, SameSite = SameSiteMode.Lax, Secure = env.IsProduction(), Path = "/", MaxAge = TimeSpan.Zero, Expires = DateTimeOffset.UnixEpoch,
            });
    }

    /// <summary>POST: a code by SMS to the member's mobile. SMS pumping protection: limits per person, per number and per network.</summary>
    internal static async Task<IResult> SendCode(HttpContext ctx, Db db, Limits limits, IMobileCheck check)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who || await ProfileAsync(db, who) is not { } profile) return Members.SignInFirst();
        if (!Js.Truthy(profile["mobile"])) return Members.Fail("Add your mobile number first.");
        var mobile = Js.String(profile["mobile"]);
        var digits = NotDigit().Replace(mobile, "");
        var ok = await limits.AllowAsync($"sms:user:{who.UserId}", 5, 3600, costs: true) && await limits.AllowAsync($"sms:to:{digits}", 5, 3600, costs: true)
            && await limits.AllowAsync($"sms:ip:{Limits.ClientIp(ctx)}", 20, 3600, costs: true);
        if (!ok) return Members.Fail("Too many codes requested. Please wait an hour, or call us.", 429);
        try
        {
            return Results.Json(new { ok = true, test = await check.StartAsync(mobile) });
        }
        catch (MobileCheckException e)
        {
            return e.NoAnswer ? CodesDown(e) : Members.Fail(e.Message);
        }
    }

    private static IResult CodesDown(MobileCheckException e) => Results.Json(new { error = e.Message, code = "codes_down" }, statusCode: StatusCodes.Status400BadRequest);

    /// <summary>POST { code }: the six digits from the SMS. Guessing is limited (and Twilio cancels a code after 5 wrong tries).</summary>
    internal static async Task<IResult> CheckCode(HttpContext ctx, Db db, Limits limits, IMobileCheck check)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who || await ProfileAsync(db, who) is not { } profile || !Js.Truthy(profile["mobile"])) return Members.SignInFirst();
        if (!await limits.AllowAsync($"verify-check:{who.UserId}", 10, 3600)) return Members.Fail("Too many tries. Wait an hour, or call us.", 429);
        var code = NotDigit().Replace(Or(b["code"]), "");
        if (code.Length != 6) return Members.Fail("Enter all 6 digits.");
        try
        {
            if (!await check.CheckAsync(Js.String(profile["mobile"]), code)) return Members.Fail("That code doesn't match. Check the SMS or send a new code.");
        }
        catch (MobileCheckException e)
        {
            return CodesDown(e);
        }
        await db.ScalarAsync(Caller.Service, "update profiles set mobile_verified = true where id = $1", [who.UserId]);
        return Results.Json(new { ok = true });
    }

    /// <summary>
    /// POST { company, abn, gst, switch }: a business membership's name, ABN (checked with the ATO's check digits) and GST,
    /// or a personal member switching to one, for good (switch: their word that they know it can't be changed back).
    /// profile_business() (migration 87) checks it all and answers in its own words; nothing sent changes nothing.
    /// </summary>
    internal static async Task<IResult> Business(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var body = new JsonObject
        {
            // cleanAbn(b.abn): String(v ?? "") of whatever was sent, its spaces and dashes removed
            ["company"] = Or(b["company"]), ["abn"] = ListItem.CleanAbn(b["abn"] is null ? "" : Js.String(b["abn"])), ["gst"] = b.Truthy("gst"), ["switch"] = b.Truthy("switch"),
        };
        try
        {
            var current = await ProfileAsync(db, who);
            var moved = BusinessMoved(current, body);
            if (moved && await Fresh.FirstAsync(ctx) is { } first) return first;
            var r = await db.ScalarAsync(who, "select profile_business($1::jsonb)::text", [Db.Json(body.ToJsonString())]);
            if (moved) await Fresh.ToldAsync(ctx, "business", "noticeBusiness", "", was: BusinessWas(current));
            return Edge.Json(new JsonObject { ["ok"] = true, ["business"] = JsonNode.Parse(r ?? "null") }.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Friendly(e, Log(ctx)));
        }
    }

    /// <summary>POST: closing an account is handled by the team (open sales, payouts and legal record keeping first).</summary>
    internal static async Task<IResult> Close(HttpContext ctx, Db db, IEmail email, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (await Fresh.FirstAsync(ctx) is { } first) return first;
        var p = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('first_name', first_name, 'last_name', last_name, 'email', email)::text from profiles where id = $1",
            [who.UserId]) ?? "null");
        var name = Js.Trim($"{Or(p?["first_name"])} {Or(p?["last_name"])}");
        try
        {
            await db.ScalarAsync(Caller.Service, "insert into contact_messages (user_id, name, email, topic, message) values ($1, $2, $3, 'Close account', $4)",
                [who.UserId, name.Length > 0 ? name : "Member", Js.Truthy(p?["email"]) ? Js.String(p!["email"]) : who.Email, $"Please close account {who.UserId}."]);
        }
        catch (PostgresException e)
        {
            Log(ctx).LogWarning(e, "Close request not recorded");
        }
        // `${p?.email}`: the email, "null" when there's none, "undefined" without a profile
        var said = p is null ? "undefined" : p["email"] is { } e1 ? Js.String(e1) : "null";
        await email.SendAsync(site.Value.SupportEmail, "Account closure request", $"{said} ({who.UserId}) asked to close their account. Check for open invoices, payouts and claims first.");
        return Results.Json(new { ok = true });
    }

    /// <summary>GET: what would stop deletion right now (shown before the member confirms).</summary>
    internal static async Task<IResult> DeletionBlockers(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var list = await db.ScalarAsync(Caller.Service, "select coalesce(to_jsonb(account_deletion_blockers($1)), '[]'::jsonb)::text", [who.UserId]);
        return Edge.Json($"{{\"blockers\":{list ?? "[]"}}}");
    }

    /// <summary>
    /// POST { confirm: "DELETE" }: the member deletes their own account (website and apps; the App Store and Google Play
    /// require it). Anything still in progress has to finish first, and the answer says what. The saved card goes from
    /// Stripe, the sign-in is removed, and the member and our team get an email.
    /// </summary>
    internal static async Task<IResult> Delete(HttpContext ctx, Db db, IPayments payments, IAuthAdmin auth, IEmail email, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (b.Text("confirm") != "DELETE") return Members.Fail("Type DELETE to confirm.");
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (await Fresh.FirstAsync(ctx) is { } first) return first;
        var before = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select jsonb_build_object('email', email, 'stripe_customer_id', stripe_customer_id)::text from profiles where id = $1",
            [who.UserId]) ?? "null");
        JsonNode? r;
        try
        {
            r = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select delete_account($1)::text", [who.UserId]) ?? "null");
        }
        catch (PostgresException)
        {
            return Members.Fail("We couldn't delete your account. Please try again or call us.");
        }
        if (!Js.Truthy(r?["ok"])) return Edge.Json(new JsonObject { ["ok"] = false, ["blockers"] = r?["blockers"]?.DeepClone() ?? new JsonArray() }.ToJsonString(), 409);
        // the saved card (Stripe keeps payment records for the law), then the sign-in itself (soft: sale records stay linked)
        if (payments.Ready && Js.Truthy(before?["stripe_customer_id"])) await payments.DeleteCustomerAsync(Js.String(before!["stripe_customer_id"]));
        // and the customer monthly invoicing's way to pay is saved under (migration 82)
        if (payments.Ready && await db.ScalarAsync(Caller.Service, "select billing_customer_of($1)", [who.UserId!.Value]) is { } billingCustomer)
            await payments.DeleteCustomerAsync(billingCustomer);
        var authError = await auth.DeleteUserAsync(who.UserId!.Value);
        var s = site.Value;
        await email.SendAsync(s.SupportEmail, "Account deleted",
            $"Member {who.UserId} deleted their account{(authError is null ? "" : $" (sign-in removal failed: {authError}; remove it in Supabase Auth)")}.");
        if (Js.Truthy(before?["email"]))
            await email.SendAsync(Js.String(before!["email"]), "Your Tyrebiter account has been deleted",
                $"Your Tyrebiter account and personal details have been deleted. We keep records of any purchases or sales only for as long as tax law requires.\n\nIf you didn't ask for this, call us on {s.Phone}.\n\n{s.LegalName} · ABN {s.Abn}");
        return Results.Json(new { ok = true });
    }

    /// <summary>
    /// POST ?t= (or the form's t): one-click unsubscribe (RFC 8058) from optional emails (marketing, saved searches,
    /// watchlist reminders, favourite sellers, price drops, businesses' automatic replies, Listings you might like, live
    /// chat's); push on the app is the app's own setting, left as it was.
    /// </summary>
    internal static async Task<IResult> Unsubscribe(HttpContext ctx, Db db, SignedLinks links, IOptions<SiteOptions> site)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        IFormCollection? form = null;
        if (ctx.Request.HasFormContentType)
        {
            try
            {
                form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            }
            catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
            {
                form = null;
            }
        }
        var token = ctx.Request.Query["t"].FirstOrDefault() is { Length: > 0 } q ? q : form?["t"].FirstOrDefault() ?? "";
        if (links.UserFromToken(token) is not { } userId) return Results.Text("Invalid link", "text/plain; charset=utf-8", statusCode: 400);
        var n = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select notify::text from profiles where id = $1", [userId]) ?? "null") as JsonObject ?? [];
        foreach (var k in Optional)
        {
            var was = (n[k] as JsonObject)?["push"];
            var next = new JsonObject();
            if (was is JsonValue pv && pv.GetValueKind() is JsonValueKind.True or JsonValueKind.False) next["push"] = pv.DeepClone();
            next["sms"] = false;
            next["email"] = false;
            n[k] = next;
        }
        // recorded as the unsubscribe link (the database's record of each yes and no to our emails: migration 135)
        await db.ScalarAsync(Caller.Service, """
            with h as (select set_config('tyrebiter.consent_how', 'the unsubscribe link in an email', true) said)
            update profiles set notify = $2 from h where id = $1
            """, [userId, Db.Json(n.ToJsonString())]);
        // mail apps' one-click unsubscribe expects a plain 200; people pressing the button get a page
        if (form is not null && form["List-Unsubscribe"].FirstOrDefault() is { Length: > 0 }) return Results.Text("Unsubscribed", "text/plain; charset=utf-8");
        ctx.Response.Headers.Location = $"{site.Value.SiteUrl}/u/{Uri.EscapeDataString(token)}?done=1";
        return Results.StatusCode(StatusCodes.Status303SeeOther);
    }

    [GeneratedRegex("[" + Words.JsSpace + "]")] private static partial Regex NoSpaces();
    [GeneratedRegex("[" + Words.JsSpace + "]+")] private static partial Regex Spaces();
    [GeneratedRegex("^04[0-9]{8}\\z")] private static partial Regex Mobile();
    [GeneratedRegex("^[0-9]{4}\\z")] private static partial Regex Postcode();
    [GeneratedRegex("[^0-9]")] private static partial Regex NotDigit();
}
