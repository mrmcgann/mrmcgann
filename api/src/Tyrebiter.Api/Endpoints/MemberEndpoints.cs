using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// A signed-in member's own reads and writes. Each runs as the member, so the database's row rules keep them to their
/// own rows and its functions check everything else; nothing here is cached or kept by Fastly.
/// </summary>
public static partial class MemberEndpoints
{
    private static readonly int[] RemindHours = [1, 12, 24];
    private static readonly int[] AllSteps = [1, 2, 3, 4, 5];

    public static void MapMemberEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/me", Me);
        app.MapGet("/api/purchases", Purchases);
        app.MapGet("/api/notifications", Notifications);
        app.MapPost("/api/watch", Watch).RequireRateLimiting("member");
        app.MapGet("/api/favourites", Favourites);
        app.MapPost("/api/favourites", Favourite).RequireRateLimiting("member");
        app.MapGet("/api/lots/{id:long}/me", LotState);
        app.MapPost("/api/notifications/read", NotificationsRead).RequireRateLimiting("member");
        app.MapPost("/api/terms/accept", AcceptTerms).RequireRateLimiting("member");
        app.MapPost("/api/saved-searches", SaveSearch).RequireRateLimiting("member");
        app.MapDelete("/api/saved-searches", DeleteSearch).RequireRateLimiting("member");
        app.MapPost("/api/push", RegisterPush).RequireRateLimiting("member");
        app.MapDelete("/api/push", RemovePush).RequireRateLimiting("member");
        app.MapGet("/api/notify-settings", NotifySettingsRead);
        app.MapPost("/api/notify-settings", NotifySettings).RequireRateLimiting("member");
    }

    /// <summary>The member's own position on one listing (their max bid, purchase, offer, questions, a Fixed Price Offer
    /// sent to them or whether they can ask the seller for one (migration 131), and their side of a listing that takes
    /// offers: migration 150), and the made-up name their own bids go by on it (<c>mask</c>), to know when it's them in front:
    /// one call, never kept.</summary>
    internal static async Task<IResult> LotState(long id, HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Edge.Json("{\"state\":null}");
        var state = await db.ScalarAsync(who, """
            select (my_lot_state($1) || jsonb_build_object('fixed_offer', fixed_offer_mine($1), 'fixed_ask', fixed_offer_ask_state($1),
              'price_offer', price_offer_mine($1), 'mask', my_mask($1)))::text
            """, [id]);
        return Edge.Json($"{{\"state\":{state ?? "null"}}}");
    }

    internal static async Task<IResult> NotificationsRead(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        await db.ScalarAsync(who, "select mark_notifications_read()::text");
        return Results.Json(new { ok = true });
    }

    /// <summary>The member accepts the current Terms (the version in settings: terms.buyer_version).</summary>
    internal static async Task<IResult> AcceptTerms(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Results.Json(new { ok = true, version = await AcceptTermsAsync(db, who.UserId!.Value) });
    }

    /// <summary>acceptCurrentTerms(): the member's acceptance of the current version (terms.buyer_version), now.</summary>
    internal static async Task<string> AcceptTermsAsync(Db db, Guid userId) => await db.ScalarAsync(Caller.Service, """
        with v as (select coalesce(nullif((select value->>'buyer_version' from settings where key = 'terms'), ''), 'unversioned') as version)
        update profiles set terms_version = v.version, terms_accepted_at = now() from v where id = $1 returning v.version
        """, [userId]) ?? "unversioned";

    /// <summary>
    /// Save a search (up to 50). It's named from its filters ("Toyota HiLux · Under $30,000", describe()), and alerts
    /// start from now, so nothing already listed is sent.
    /// </summary>
    internal static async Task<IResult> SaveSearch(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (!b.Parsed) return Members.Fail("That didn't work. Try again.");
        if (ctx.Member() is not { } who) return Members.Fail("Log in to save searches.", 401);
        if (int.Parse(await db.ScalarAsync(who, "select count(*) from saved_searches where user_id = auth.uid()") ?? "0", System.Globalization.CultureInfo.InvariantCulture) >= 50)
            return Members.Fail("You can save up to 50 searches. Delete one first.");
        var given = (b.Object("query") ?? []).Where((kv) => kv.Value is not null && !(kv.Value is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.GetValue<string>().Length == 0))
            .Select((kv) => new KeyValuePair<string, string?>(kv.Key, kv.Key == "body" ? (kv.Value is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null) : Js.String(kv.Value)));
        var clean = SearchFilters.Clean(given);
        clean.Remove("sort");
        clean.Remove("view");
        var name = Words.Describe(clean);
        if (name.Length == 0) name = b.Truthy("label") ? Js.String(b["label"]) : "Everything for sale";
        if (name.Length > 120) name = name[..120];
        try
        {
            await db.ScalarAsync(who, "insert into saved_searches (user_id, label, query, last_notified_at) values (auth.uid(), $1, $2, now())",
                [name, Db.Json(JsonSerializer.Serialize(clean))]);
            return Results.Json(new { ok = true });
        }
        catch (PostgresException)
        {
            return Members.Fail("Couldn't save that search.");
        }
    }

    internal static async Task<IResult> DeleteSearch(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (!b.Parsed) return Members.Fail("That didn't work. Try again.");
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Guid.TryParse(b.Text("id"), out var id))
            await db.ScalarAsync(who, "delete from saved_searches where id = $1 and user_id = auth.uid()", [id]);
        return Results.Json(new { ok = true });
    }

    /// <summary>
    /// The app's push token, registered after sign-in and on each launch (so it stays fresh): the iPhone app's for
    /// Apple's push service ({ service: "apns" }, or "apns_sandbox" from a development build), the Android app's for
    /// Google's ({ service: "fcm" }), the first app's for Expo's (no service).
    /// </summary>
    internal static async Task<IResult> RegisterPush(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var platform = b.Text("platform");
        if (b.Text("token") is not { } token || !AnyPushToken(token)) return Members.Fail("That isn't a valid push token.");
        if (platform is not ("ios" or "android")) return Members.Fail("Unknown platform.");
        if (PushService(token, platform, b.Text("service")) is not { } service) return Members.Fail("That isn't a valid push token.");
        var version = b.TextOrEmpty("version");
        try
        {
            // (and which log-in asked for them: when that's over, so are they)
            Guid? session = Guid.TryParse(ctx.User.FindFirst("session_id")?.Value, out var id) ? id : null;
            await db.ScalarAsync(Caller.Service, "select register_push_device($1, $2, $3, $4, $5, $6)::text",
                [who.UserId, token, platform, version.Length > 20 ? version[..20] : version, service, session.HasValue ? session.Value : DBNull.Value]);
            return Results.Json(new { ok = true });
        }
        catch (PostgresException)
        {
            return Members.Fail("Couldn't turn on notifications. Please try again.");
        }
    }

    /// <summary>A token any of our push services takes: Expo's, Apple's (hexadecimal) or Google's.</summary>
    internal static bool AnyPushToken(string token) => ExpoToken().IsMatch(token) || AppleToken().IsMatch(token) || GoogleToken().IsMatch(token);

    /// <summary>The service a device's token is for, when it's one of ours and fits the phone; null when it doesn't.</summary>
    internal static string? PushService(string token, string platform, string? service) => service switch
    {
        null or "" or "expo" => ExpoToken().IsMatch(token) ? "expo" : null,
        "apns" or "apns_sandbox" => platform == "ios" && AppleToken().IsMatch(token) ? service : null,
        "fcm" => platform == "android" && GoogleToken().IsMatch(token) ? "fcm" : null,
        _ => null,
    };

    /// <summary>Signing out of the app stops alerts to that phone.</summary>
    internal static async Task<IResult> RemovePush(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (b.Text("token") is { } token && AnyPushToken(token))
            await db.ScalarAsync(Caller.Service, "delete from push_devices where token = $1 and user_id = $2", [token, who.UserId]);
        return Results.Json(new { ok = true });
    }

    /// <summary>
    /// GET ?t= (the "manage alerts" link in every alert email, no sign-in needed: /u/[token]), or signed in: whose alerts
    /// they are (their email), what each kind sends, and the reminder a new watch takes. A link that isn't ours, or an
    /// account that's been deleted, is not found. Never kept anywhere (it carries the member's email).
    /// </summary>
    internal static async Task<IResult> NotifySettingsRead(HttpContext ctx, Db db, SignedLinks links)
    {
        Edge.Private(ctx);
        var token = ctx.Request.Query["t"].FirstOrDefault() ?? "";
        Guid? userId = token.Length > 0 ? links.UserFromToken(token) : ctx.Member()?.UserId;
        if (userId is not { } uid) return token.Length > 0 ? Results.Json(new { error = "This link isn't valid." }, statusCode: 404) : Members.SignInFirst();
        var json = await db.ScalarAsync(Caller.Service,
            "select jsonb_build_object('email', email, 'notify', notify, 'remind_default', remind_default)::text from profiles where id = $1 and deleted_at is null", [uid]);
        return json is null ? Results.Json(new { error = "This link isn't valid." }, statusCode: 404) : Edge.Json(json);
    }

    /// <summary>
    /// The member's alerts (every kind in ALERT_KINDS) and the reminder a new watch takes (1, 12, 24 or none), signed in
    /// or from the "manage alerts" link in an email (?t=, no sign-in needed). The marketplace never texts a member
    /// (email and push, the way the reference site sends alerts), and the app's push choices stay as they are unless it sends them.
    /// </summary>
    internal static async Task<IResult> NotifySettings(HttpContext ctx, Db db, Settings settings, SignedLinks links)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var token = ctx.Request.Query["t"].FirstOrDefault() ?? "";
        Guid? userId = token.Length > 0 ? links.UserFromToken(token) : ctx.Member()?.UserId;
        if (userId is not { } uid) return Members.SignInFirst();
        JsonObject? notify = null;
        if (b["notify"] is JsonObject or JsonArray)
        {
            var given = b["notify"] as JsonObject ?? [];
            var market = await settings.MarketplaceAsync();
            var prev = JsonNode.Parse(await db.ScalarAsync(Caller.Service, "select coalesce(notify, '{}')::text from profiles where id = $1", [uid]) ?? "{}") as JsonObject ?? [];
            notify = [];
            foreach (var k in SharedLists.AlertKinds)
            {
                var g = given[k] as JsonObject;
                var row = new JsonObject { ["sms"] = !market && Js.Truthy(g?["sms"]), ["email"] = Js.Truthy(g?["email"]) };
                if (g?["push"] is JsonValue p && p.GetValueKind() is JsonValueKind.True or JsonValueKind.False) row["push"] = p.GetValue<bool>();
                else if ((prev[k] as JsonObject)?["push"] is JsonValue q && q.GetValueKind() is JsonValueKind.True or JsonValueKind.False) row["push"] = q.GetValue<bool>();
                notify[k] = row;
            }
        }
        var remindGiven = b.Has("remindDefault");
        int? remind = null;
        if (remindGiven && b["remindDefault"] is { } r)
        {
            // isRemindHours(): exactly the number 1, 12 or 24 ("12" or 12.5 aren't)
            var hours = r is JsonValue rv && rv.GetValueKind() == JsonValueKind.Number ? Js.Double(rv) : double.NaN;
            if (!SharedLists.RemindHours.Any((x) => x == hours)) return Members.Fail("Choose 1, 12 or 24 hours, or no reminder.");
            remind = (int)hours;
        }
        if (notify is null && !remindGiven) return Members.Fail("Nothing to save.");
        // how they said yes or no to our emails that promote listings, for the record the database keeps (migration 135)
        var how = token.Length > 0 ? "the manage alerts link in an email" : $"their alert settings {Members.ViaWords(Members.Via(ctx))}";
        await db.ScalarAsync(Caller.Service, """
            with h as (select set_config('tyrebiter.consent_how', $5, true) said)
            update profiles set notify = case when $2::jsonb is null then notify else $2::jsonb end,
                                remind_default = case when $3 then $4::int else remind_default end
            from h where id = $1
            """, [uid, notify is null ? DBNull.Value : Db.Json(notify.ToJsonString()), remindGiven, (object?)remind ?? DBNull.Value, how]);
        return Results.Json(new { ok = true });
    }

    [GeneratedRegex(@"^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]\z")] private static partial Regex ExpoToken();
    [GeneratedRegex(@"^[0-9a-fA-F]{64,200}\z")] private static partial Regex AppleToken();
    [GeneratedRegex(@"^[A-Za-z0-9_:-]{20,300}\z")] private static partial Regex GoogleToken();

    private static readonly string[] TwilioVerify = ["Twilio:AccountSid", "Twilio:AuthToken", "Twilio:VerifyServiceSid"];
    private static readonly string[] HoldKeys = ["hold_amount", "hold_high", "hold_high_from"];

    /// <summary>
    /// What joining and topping up need to know, signed in or not (the website's /api/me config): whether card payments
    /// and SMS checks are set up, test mode, how winners pay, the hold on a winner's card (the agent model's), and our
    /// own bank account for a top-up by bank transfer or PayID. Single-use PayIDs are the agent model's: never here.
    /// The apps' card sheet takes Stripe's publishable key from here (it's public by design), so a new key never needs
    /// a new app.
    /// </summary>
    private static async Task<JsonObject> MeConfigAsync(SiteOptions s, Settings settings, IPayments payments, IConfiguration config)
    {
        var fees = AppConfig.Fees(await settings.AllAsync());
        var hold = new JsonObject();
        foreach (var k in HoldKeys) hold[k] = fees[k]?.DeepClone();
        var stripe = payments.Ready && !string.IsNullOrEmpty(config["Stripe:PublishableKey"]);
        return new JsonObject
        {
            ["stripe"] = stripe,
            ["stripeKey"] = stripe ? config["Stripe:PublishableKey"] : null,
            // Apple Pay and Google Pay in the apps' card sheet (migration 132), once each is set up: Apple's merchant ID (the
            // one in the iPhone app's entitlement) and Google Pay's environment ("production" with a live key, "test")
            ["applePay"] = stripe && config["Stripe:ApplePayMerchant"] is { } merchant && MerchantId().IsMatch(merchant) ? merchant : null,
            ["googlePay"] = stripe && config["Stripe:GooglePay"] is "production" or "test" ? config["Stripe:GooglePay"] : null,
            ["testMode"] = s.TestMode,
            ["sms"] = TwilioVerify.All((k) => !string.IsNullOrEmpty(config[k])),
            ["payId"] = false,
            ["payMode"] = AppConfig.PayMode(fees),
            ["hold"] = hold,
            // who signs members in: "own" (passkeys, second steps and the security page) or "supabase" until the data move
            ["signin"] = string.Equals(config["Auth:Provider"], "own", StringComparison.OrdinalIgnoreCase) ? "own" : "supabase",
            ["bank"] = new JsonObject
            {
                ["name"] = s.BankName.Length > 0 ? s.BankName : s.LegalName, ["bsb"] = s.BankBsb, ["account"] = s.BankAccount,
                ["payId"] = s.BankPayId.Length > 0 ? s.BankPayId : null,
            },
        };
    }

    /// <summary>The member, their profile (me()), the joining steps still to do, (with ?watched=1) what they watch, and the config joining needs.</summary>
    internal static async Task<IResult> Me(HttpContext ctx, Db db, IOptions<SiteOptions> site, Settings settings, IPayments payments, IConfiguration config, MemberSeen seen, Outside outside)
    {
        Edge.Private(ctx);
        var meConfig = await MeConfigAsync(site.Value, settings, payments, config);
        // what isn't working just now because a company we use isn't answering, in words (migration 176): said beside what it
        // stops (paying by card, a code to a mobile, photos) before anyone tries it
        meConfig["trouble"] = outside.Trouble();
        if (ctx.Member() is not { } who)
            return Edge.Json(new JsonObject
            {
                ["user"] = null, ["profile"] = null, ["memberName"] = null, ["missing"] = new JsonArray([.. AllSteps.Select((n) => (JsonNode)n)]), ["watched"] = new JsonArray(), ["config"] = meConfig,
            }.ToJsonString());
        // the day they used Tyrebiter, once (migration 173)
        await seen.MarkAsync(ctx, who);
        // (and whether they've bought a vehicle history report, migration 160: they're in the menu then, on or off)
        var profileJson = await db.ScalarAsync(who, "select (me() || jsonb_build_object('reports', jsonb_array_length(my_reports()) > 0, 'couriers', my_couriers_any()))::text");
        var profile = profileJson is null ? null : JsonNode.Parse(profileJson)!.AsObject();
        var watched = ctx.Request.Query["watched"] == "1"
            ? await db.ScalarAsync(who, "select coalesce(jsonb_agg(lot_id order by created_at desc), '[]')::text from (select lot_id, created_at from watchlist where user_id = auth.uid() order by created_at desc limit 1000) w")
            : "[]";
        // their member name (migration 48), shown on their listings, profile and feedback
        var memberName = await db.ScalarAsync(who, "select name from member_names where user_id = auth.uid()");
        var body = new JsonObject
        {
            ["user"] = new JsonObject { ["id"] = who.UserId.ToString(), ["email"] = who.Email ?? (string?)profile?["email"] },
            ["profile"] = profile?.DeepClone(),
            ["memberName"] = memberName,
            ["missing"] = new JsonArray(MissingSteps(profile).Select((n) => (JsonNode)n).ToArray()),
            ["watched"] = JsonNode.Parse(watched ?? "[]"),
            ["config"] = meConfig,
        };
        return Edge.Json(body.ToJsonString());
    }

    /// <summary>
    /// GET: what the member has won or bought, newest first (at most 200): each sale and its listing's title and picture,
    /// as the account page and the app's Won screen read them. Read as the member, so it's only ever their own.
    /// </summary>
    internal static async Task<IResult> Purchases(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json(await db.ScalarAsync(who, """
            select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]')::text from (
              select i.id, i.ref, i.status, i.price, i.total, i.created_at, i.due_at, i.buyer_says_paid_at, i.pay_method, i.lot_id, i.quantity, i.unit_price,
                     jsonb_build_object('title', l.title, 'backdrop', l.backdrop, 'cover_path', l.cover_path, 'category', l.category, 'vehicle_type', l.vehicle_type) lots
                from invoices i join lots l on l.id = i.lot_id
               where i.buyer_id = auth.uid() order by i.created_at desc, i.id limit 200) x
            """, ct: ctx.RequestAborted) ?? "[]");
    }

    /// <summary>GET: everything we've sent the member (the latest 60), newest first, as the notifications page shows it, each with
    /// what can be done from it (<c>act</c>, migration 174: bid again, answer a question; the apps' alerts have the button).</summary>
    internal static async Task<IResult> Notifications(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json(await db.ScalarAsync(who, """
            select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc, n.id desc), '[]')::text from (
              select id, kind, title, body, link, read_at, created_at, channels, act from notifications
               where user_id = auth.uid() order by created_at desc, id desc limit 60) n
            """, ct: ctx.RequestAborted) ?? "[]");
    }

    /// <summary>The joining steps not done yet (missingSteps() in src/lib/auth.ts): details, mobile, then the top-up.</summary>
    internal static int[] MissingSteps(JsonObject? p)
    {
        if (p is null) return AllSteps;
        var m = new List<int>();
        if (p["details_done"]?.GetValue<bool>() != true) m.Add(2);
        if (p["mobile_verified"]?.GetValue<bool>() != true) m.Add(3);
        if ((string?)p["pay_mode"] == "direct")
        {
            if (p["authenticated"]?.GetValue<bool>() != true) m.Add(4);
            return [.. m];
        }
        if ((string?)p["id_status"] != "verified") m.Add(5);
        if (p["payment_ok"]?.GetValue<bool>() != true) m.Add(4);
        return [.. m];
    }

    /// <summary>A JSON true or false (anything else is neither: the website checks on === true, on === false).</summary>
    private static bool? Bool(JsonNode? n) => n is JsonValue v && v.GetValueKind() is JsonValueKind.True or JsonValueKind.False ? v.GetValueKind() == JsonValueKind.True : null;

    /// <summary>
    /// Watch or stop watching a listing, and its reminder: 1, 12 or 24 hours before it closes, or none (null). "Always"
    /// keeps the choice for the next listing they watch. A watch that doesn't say takes the member's own choice. A note
    /// (only they see it; null or nothing clears it) goes with a watch, or on its own. As the website's route reads its
    /// body: a field that's there as null (no reminder, no note) isn't the same as one that isn't there (no change).
    /// </summary>
    internal static async Task<IResult> Watch(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        // Number(lotId): a whole number above nothing
        var lotNumber = b.Has("lotId") ? Js.Number(b["lotId"]) : double.NaN;
        var lotId = double.IsFinite(lotNumber) && lotNumber == Math.Floor(lotNumber) && lotNumber > 0 && lotNumber <= long.MaxValue ? (long)lotNumber : 0;
        if (lotId <= 0) return Members.Fail("Which listing?");
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to use your watchlist.");
        var on = Bool(b["on"]);
        // remindHours: absent (no change), null (no reminder) or exactly 1, 12 or 24
        var hoursGiven = b.Has("remindHours");
        int? hours = null;
        if (b["remindHours"] is { } given)
        {
            var h = given is JsonValue hv && hv.GetValueKind() == JsonValueKind.Number ? Js.Double(hv) : double.NaN;
            if (!RemindHours.Any((x) => x == h)) return Members.Fail("Choose 1, 12 or 24 hours, or no reminder.");
            hours = (int)h;
        }
        // note: absent (no change), null or text (trimmed, at most 500 characters; nothing at all clears it)
        var noteGiven = b.Has("note");
        string? note = null;
        if (b["note"] is { } noteNode)
        {
            if (noteNode is not JsonValue nv || nv.GetValueKind() != JsonValueKind.String) return Members.Fail("A note is words.");
            // never cut through a character (a stray half of an emoji can't be saved)
            note = Words.WatchNote(nv.GetValue<string>());
        }
        try
        {
            if (on == false)
            {
                await db.ScalarAsync(who, "delete from watchlist where user_id = auth.uid() and lot_id = $1", [lotId]);
                return Results.Json(new { ok = true });
            }
            if (on == true)
            {
                // a new choice resets the early reminder, so a 12-hour one still comes after a 24-hour one was sent
                await db.ScalarAsync(who, hoursGiven
                    ? """
                      insert into watchlist (user_id, lot_id, remind, remind_hours) values (auth.uid(), $1, $2, coalesce($3, (select remind_default from profiles where id = auth.uid()), 1))
                      on conflict (user_id, lot_id) do update set remind = excluded.remind, remind_hours = excluded.remind_hours, reminded_early_at = null
                      """
                    : "insert into watchlist (user_id, lot_id) values (auth.uid(), $1) on conflict (user_id, lot_id) do nothing",
                    hoursGiven ? [lotId, hours is not null, (object?)hours] : [lotId]);
            }
            else if (hoursGiven)
            {
                await db.ScalarAsync(who, hours is null
                    ? "update watchlist set remind = false where user_id = auth.uid() and lot_id = $1"
                    : "update watchlist set remind = true, remind_hours = $2, reminded_early_at = null where user_id = auth.uid() and lot_id = $1",
                    hours is null ? [lotId] : [lotId, (object?)hours]);
            }
            else if (Bool(b["remind"]) is { } remind)
            {
                await db.ScalarAsync(who, "update watchlist set remind = $2 where user_id = auth.uid() and lot_id = $1", [lotId, remind]);
            }
            else if (!noteGiven) return Members.Fail("Nothing to change.");
            if (noteGiven) await db.ScalarAsync(who, "update watchlist set note = $2 where user_id = auth.uid() and lot_id = $1", [lotId, (object?)note ?? DBNull.Value]);
            if (Bool(b["always"]) == true && hoursGiven)
                await db.ScalarAsync(who, "update profiles set remind_default = $1 where id = auth.uid()", [(object?)hours]);
            return Results.Json(new { ok = true });
        }
        catch (PostgresException)
        {
            return Members.Fail("Couldn't change your watchlist. Try again.");
        }
    }

    private static readonly Dictionary<string, string> FavouriteWords = new()
    {
        ["own_account"] = "That's you: you can't save yourself.",
        ["no_such_member"] = "We couldn't find that member.",
        ["too_many_favourites"] = "That's 500 favourite sellers: remove some first.",
        ["not_signed_in"] = "Log in first.",
    };

    /// <summary>The member's favourite sellers, or (with ?name=) whether they've saved that seller and whether it's them.</summary>
    internal static async Task<IResult> Favourites(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var name = ctx.Request.Query["name"].ToString();
        if (ctx.Request.Query.ContainsKey("name"))
            return Edge.Json($"{{\"state\":{await db.ScalarAsync(who, "select favourite_seller_state($1)::text", [name]) ?? "null"}}}");
        return Edge.Json($"{{\"sellers\":{await db.ScalarAsync(who, "select my_favourite_sellers()::text") ?? "[]"}}}");
    }

    public sealed record FavouriteBody(string? Name, bool? On);

    /// <summary>Save or forget a seller, by member name.</summary>
    internal static async Task<IResult> Favourite(HttpContext ctx, Db db, FavouriteBody body)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst("Log in to save sellers.");
        var name = body.Name?.Trim();
        if (string.IsNullOrEmpty(name) || body.On is null) return Members.Fail("Which seller?");
        try
        {
            var json = await db.ScalarAsync(who, "select favourite_seller($1, $2)::text", [name.Length > 40 ? name[..40] : name, body.On.Value]);
            var result = JsonNode.Parse(json ?? "{}")!.AsObject();
            result["ok"] = true;
            return Edge.Json(result.ToJsonString());
        }
        catch (PostgresException e)
        {
            return Members.Fail(Members.Words(e, FavouriteWords));
        }
    }

    [System.Text.RegularExpressions.GeneratedRegex("^merchant\\.[A-Za-z0-9.-]{3,120}\\z")] private static partial System.Text.RegularExpressions.Regex MerchantId();
}
