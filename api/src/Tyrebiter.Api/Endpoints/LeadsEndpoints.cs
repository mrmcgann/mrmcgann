using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Npgsql;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The partners we compare (/api/partners), and a member asking one (a lender, an insurer, a mobile inspector) to contact
/// them (src/app/api/leads). Only signed-in
/// members with a verified mobile, and what's sent is their own verified name, mobile and email, never what the request
/// says; inspections also need a fully set-up account. The exact consent words are kept with the enquiry, the partner
/// is emailed through the outbox, and the member gets a copy.
/// </summary>
public static class LeadsEndpoints
{
    private static readonly CultureInfo Au = CultureInfo.GetCultureInfo("en-AU");
    private static readonly HashSet<string> MoneyFields = ["amount", "deposit", "balloon"];

    public static void MapLeadsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/partners", PartnerList);
        app.MapPost("/api/leads", Lead).RequireRateLimiting("member");
    }

    /// <summary>
    /// GET /api/partners: the lenders, insurers and others we compare (getPartnersCached()), as the public reads them, sample
    /// ones only in test mode. The finance and insurance pages compare them; the same for everyone, so kept at the edge.
    /// </summary>
    internal static async Task<IResult> PartnerList(HttpContext ctx, Partners partners)
    {
        var all = await partners.ActiveAsync();
        Edge.Public(ctx, 60, 300);
        return Edge.Json(new JsonObject { ["partners"] = all.DeepClone() }.ToJsonString());
    }

    private static string Cut(string s, int n) => s.Length > n ? s[..n] : s;

    /// <summary>clip(): String(v ?? "").trim(), at most n.</summary>
    private static string Clip(JsonNode? v, int n) => Cut(Js.Trim(v is null ? "" : Js.String(v)), n);

    /// <summary>A value as JavaScript writes it into text (null as "null").</summary>
    private static string T(JsonNode? v) => v is null ? "null" : Js.String(v);

    private static string? Str(JsonNode? v) => v is JsonValue s && s.GetValueKind() == JsonValueKind.String ? s.GetValue<string>() : null;

    /// <summary>POST { kind, partnerId, consent, postcode, lotId, details }: { ok, ref } (and repeat for a second ask the same day).</summary>
    internal static async Task<IResult> Lead(HttpContext ctx, Db db, Partners partners, Limits limits, Outbox outbox, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        var b = await Body.ReadAsync(ctx);
        var kind = Str(b["kind"]);
        if (kind is null || !PartnerWords.Kinds.Contains(kind)) return Members.Fail("Choose what you'd like help with.");
        if (b["consent"] is not JsonValue consentGiven || consentGiven.GetValueKind() != JsonValueKind.True) return Members.Fail("Tick the box so we can pass your details on.");
        if (ctx.Member() is not { } who) return Members.Fail("Sign in first.", 401);

        var p = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select to_jsonb(x)::text from (select first_name, last_name, email, mobile, mobile_verified, postcode, suspended from profiles where id = $1) x
            """, [who.UserId]) ?? "null");
        if (p is null || Js.Truthy(p["suspended"])) return Members.Fail("Your account can't do that. Please call us.", 403);
        if (!Js.Truthy(p["mobile_verified"]) || !Js.Truthy(p["mobile"])) return Members.Fail("Verify your mobile first, so the partner can reach you.", 403);
        if (kind == "inspection" && await db.ScalarAsync(Caller.Service, "select can_bid(p_user => $1)::text", [who.UserId]) != "true")
            return Members.Fail("Finish setting up your account (your mobile and ID) before ordering an inspection.", 403);
        var name = Js.Trim(string.Join(" ", new[] { p["first_name"], p["last_name"] }.Where(Js.Truthy).Select(T)));
        if (name.Length < 2) return Members.Fail("Add your name in your account first.");
        var email = Js.Lower(Js.Truthy(p["email"]) ? T(p["email"]) : who.Email ?? "");
        var phone = T(p["mobile"]);
        var postcode = Clip(Js.Truthy(b["postcode"]) ? b["postcode"] : p["postcode"], 4);
        if (postcode.Length > 0 && !(postcode.Length == 4 && postcode.All(char.IsAsciiDigit))) return Members.Fail("Enter a 4-digit postcode.");
        if (kind == "insurance" && postcode.Length == 0) return Members.Fail("Enter your postcode. Insurers need it to quote.");
        if (kind == "transport" && postcode.Length == 0) return Members.Fail("Enter the postcode you want it delivered to.");

        var wanted = Str(b["partnerId"]);
        var partner = (await partners.ActiveAsync()).OfType<JsonObject>().FirstOrDefault((x) => wanted is not null && Str(x["id"]) == wanted && Str(x["kind"]) == kind);
        if (partner is null || !Js.Truthy(partner["accepts_leads"])) return Members.Fail("That partner isn't taking enquiries right now.");
        if (!await limits.AllowAsync($"lead:{who.UserId}", 10, 86400) || !await limits.AllowAsync("lead:all", 5000, 86400))
            return Members.Fail("Too many requests today. Please call us.", 429);

        JsonObject? lot = null;
        if (Js.Truthy(b["lotId"]) && Js.Id(Js.Number(b["lotId"])) is { } asked)
            lot = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                select to_jsonb(x)::text from (select id, title, suburb, state, status from lots where id = $1 and status <> 'draft') x
                """, [asked]) ?? "null") as JsonObject;
        long? lotId = lot is null ? null : (long)lot["id"]!;
        if (kind == "transport" && lot is null) return Members.Fail("Choose the vehicle to move.");
        if (kind == "inspection")
        {
            if (lot is null || Str(lot["status"]) is not ("live" or "scheduled")) return Members.Fail("Inspections can only be ordered while the vehicle is listed.");
            var open = await db.ScalarAsync(Caller.Service, """
                select count(*)::text from partner_leads where kind = 'inspection' and lot_id = $1 and status in ('new', 'sent', 'contacted', 'booked')
                """, [lotId]);
            if (int.Parse(open ?? "0", CultureInfo.InvariantCulture) >= 5)
                return Members.Fail("Several inspections are already booked for this vehicle. Ask your consultant for a copy of the report.");
        }

        // one open enquiry per member per partner (per listing) a day: a second click shouldn't spam the partner
        var partnerId = T(partner["id"]);
        var repeat = await db.ScalarAsync(Caller.Service, """
            select ref from partner_leads where partner_id = $1::uuid and user_id = $2 and created_at >= now() - interval '1 day'
              and (case when $3::bigint is null then lot_id is null else lot_id = $3::bigint end) limit 1
            """, [partnerId, who.UserId, lotId]);
        if (repeat is not null) return Results.Json(new { ok = true, @ref = repeat, repeat = true });

        // what goes to the partner: only the fields this kind of enquiry carries, in that order (then ours)
        var given = b["details"] as JsonObject;
        var details = new JsonObject();
        foreach (var k in PartnerWords.Fields[kind])
        {
            var v = given?[k];
            if (v is null || Str(v) == "") continue;
            details[k] = v is JsonValue n && n.GetValueKind() == JsonValueKind.Number && double.IsFinite(Js.Number(n)) ? JsonValue.Create(Js.Number(n)) : Clip(v, k == "notes" ? 500 : 80);
        }
        if (kind == "transport" && lot is not null) details["collect_from"] = $"Tyrebiter depot, {T(lot["suburb"])}, {T(lot["state"])}";
        if (kind == "warranty" && lotId is { } wl && await db.ScalarAsync(Caller.Service, "select odometer::text from lots where id = $1", [wl]) is { } odometer)
            details["odometer"] = $"{long.Parse(odometer, CultureInfo.InvariantCulture).ToString("N0", Au)} km";
        if (lot is not null) details["vehicle"] = $"{T(lot["title"])} (lot {T(lot["id"])})";
        var consent = PartnerWords.ConsentText(partner, Js.Truthy(details["vehicle"]));

        string leadId, leadRef;
        try
        {
            var lead = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
                insert into partner_leads (partner_id, kind, lot_id, user_id, name, email, phone, postcode, details, consent_text, price)
                values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::numeric) returning jsonb_build_object('id', id, 'ref', ref)::text
                """, [partnerId, kind, lotId, who.UserId, name, email, phone, postcode.Length > 0 ? postcode : null, Db.Json(details.ToJsonString()), consent,
                    kind == "inspection" ? partner["price_from"]?.ToJsonString() : null]) ?? "null")!;
            (leadId, leadRef) = (T(lead["id"]), T(lead["ref"]));
        }
        catch (NpgsqlException)
        {
            return Members.Fail("Couldn't send that. Please try again or call us.", 500);
        }

        // to the partner (only the area for an inspection: the owner's details are confidential), a copy to the member,
        // and for an inspection a note to our team, who arrange access with the owner
        var leadEmail = await db.ScalarAsync(Caller.Service, "select lead_email from partner_private where partner_id = $1::uuid", [partnerId]);
        var address = kind == "inspection" && lotId is { } il ? await db.ScalarAsync(Caller.Service, "select seller_address from lot_private where lot_id = $1", [il]) : null;
        var area = Js.Trim((address ?? "").Split(',')[^1]);
        var noun = PartnerWords.KindNoun[kind];
        var lines = new List<string>
        {
            $"Reference: {leadRef}", $"Name: {name}", $"Mobile: {phone}", $"Email: {email}",
            postcode.Length > 0 ? $"{(kind == "transport" ? "Deliver to postcode" : "Postcode")}: {postcode}" : "",
        };
        foreach (var (k, v) in details) lines.Add($"{k.Replace('_', ' ')}: {(MoneyFields.Contains(k) ? ErrorWords.Money(Js.Number(v)) : T(v))}");
        lines.Add(kind == "inspection" && lot is not null
            ? $"The vehicle is with its owner{(area.Length > 0 ? $" in {area}" : "")}. Tyrebiter arranges a time with the owner and sends you the address. The owner's details are confidential: never give them to the buyer, and send your report to the buyer and to Tyrebiter."
            : "");
        lines.AddRange(["", $"They agreed to: \"{consent}\"", $"Please contact them within 10 business days and quote {leadRef}."]);
        var body = string.Join("\n", lines.Where((l) => l.Length > 0));
        var partnerName = T(partner["name"]);
        var rows = new JsonArray
        {
            new JsonObject
            {
                ["user_id"] = null, ["channel"] = "email", ["to_addr"] = string.IsNullOrEmpty(leadEmail) ? site.Value.SupportEmail : leadEmail, ["kind"] = "lead",
                ["title"] = $"New Tyrebiter enquiry {leadRef}: {noun}", ["body"] = body, ["link"] = null, ["dedupe_key"] = $"lead:{leadId}:partner", ["priority"] = 2,
            },
            new JsonObject
            {
                ["user_id"] = who.UserId.ToString(), ["channel"] = "email", ["to_addr"] = email, ["kind"] = "account", ["title"] = $"We've passed your details to {partnerName}",
                ["body"] = $"Thanks {name.Split(' ')[0]}. {partnerName} will contact you about {noun}{(lot is null ? "" : $" ({T(lot["title"])})")}. Your reference is {leadRef}. If you change your mind, reply to this email and we'll let them know.",
                ["link"] = lot is null ? null : $"/lot/{T(lot["id"])}", ["dedupe_key"] = $"lead:{leadId}:person", ["priority"] = 3,
            },
        };
        if (kind == "inspection")
            rows.Add(new JsonObject
            {
                ["user_id"] = null, ["channel"] = "email", ["to_addr"] = site.Value.SupportEmail, ["kind"] = "lead",
                ["title"] = $"Mobile inspection ordered {leadRef}: {(lot is null ? "undefined" : T(lot["title"]))}",
                ["body"] = $"{string.Join("\n", lines.Where((l) => l.Length > 0))}\n\nCall the seller to arrange access, then send the mechanic the address and the seller's phone. Never give the buyer the seller's name, address or phone.",
                ["link"] = "/admin/leads?kind=inspection", ["dedupe_key"] = $"lead:{leadId}:staff", ["priority"] = 2,
            });
        try
        {
            await db.ScalarAsync(Caller.Service, """
                insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
                select user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority from jsonb_populate_recordset(null::outbox, $1)
                """, [Db.Json(rows.ToJsonString())]);
            await db.ScalarAsync(Caller.Service, "update partner_leads set status = 'sent', sent_at = now() where id = $1::uuid", [leadId]);
        }
        catch (NpgsqlException)
        {
            // kept as 'new' for staff to see, as the website leaves it
        }
        outbox.Kick(ctx);
        return Results.Json(new { ok = true, @ref = leadRef });
    }
}
