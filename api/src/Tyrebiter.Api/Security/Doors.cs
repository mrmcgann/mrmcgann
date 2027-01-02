using System.Collections.Frozen;
using Microsoft.AspNetCore.Http.HttpResults;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>Who an address is for.</summary>
public enum DoorFor
{
    /// <summary>Everybody, logged in or not: what comes back is the same for all of them, or only ever their own.</summary>
    Anyone,

    /// <summary>Somebody logging in, joining or staying logged in.</summary>
    LogIn,

    /// <summary>A member, and only for what's theirs.</summary>
    Member,

    /// <summary>A business's owner, and whoever on its team has the right it needs (<see cref="Door.Need"/>).</summary>
    Business,

    /// <summary>Our own team: the page's roles, or the action's (<see cref="Door.Need"/>; "" is anyone on it, "act" goes by the action).</summary>
    Staff,

    /// <summary>A business's dealer software, with a token of its own.</summary>
    Software,

    /// <summary>An application a business member has allowed, with a token of its own.</summary>
    Application,

    /// <summary>Another computer that has to prove which it is: our clock, our watchers, Stripe, Twilio, a connected shop.</summary>
    Machine,
}

public sealed record Door(DoorFor For, string Need = "");

/// <summary>
/// Every address the API answers, and who it's for (build 29; CLAUDE.md, "Security"). The list is the whole of it: an address that isn't
/// here is closed to everybody, so nothing new can be left open by being forgotten, and <c>DoorsTests</c> goes to every one of them as every
/// kind of person, with other people's things in hand.
/// <para>
/// Each endpoint still asks for itself who's there, in its own words; this stands behind it (<see cref="KeepAsync"/>). An answer meant
/// for a member never goes to somebody who isn't one, and a staff page's never goes to anybody the staff door hasn't let in, whatever the
/// endpoint says: it's refused, and Site health hears about it.
/// </para>
/// </summary>
public static class Doors
{
    // who it's for (and what they need), then how it's asked for and where: a way of asking holds for every address after it
    private static readonly (DoorFor For, string Need, string Addresses)[] List =
    [
        (DoorFor.Anyone, "", """
            GET /healthz /healthz/ready /healthz/version /healthz/city /api/health /api/version /api/app/config /api/status /api/legal/{doc} /api/sitemap /api/indexnow-key.txt
            GET /api/home /api/live /api/lots/{id:long} /api/lots/{id:long}/history /api/lots/{id:long}/live /api/lots/cards /api/lots/live /api/lots/facets
            GET /api/lots/search /api/lots/search/read /api/lots/search/suggest /api/places /api/members/{name} /api/estimate /api/value
            GET /api/stores /api/stores/{slug} /api/stores/{slug}/map/{picture} /api/dealers /api/dealers/index /api/mechanics /api/partners
            GET /api/articles /api/articles/list /api/articles/{slug} /api/new-cars /api/new-cars/{make} /api/new-cars/{make}/{model} /api/ads
            GET /api/partner/v1/metadata /api/v1/catalogue /go/{slug} /go/ad/{id} /c/{code}
            POST /api/lots/{id:long}/view /api/lots/search/photo /api/places/nearest /api/contact /api/reports /api/t /api/errors /api/blocked /api/ads/seen /api/ads/click /api/ads/report
            """),
        // who's here, if anyone is, and their side of a listing; and what an email's own link opens (signed, and only for alerts)
        (DoorFor.Anyone, "link", "GET /api/me /api/lots/{id:long}/me /api/notify-settings POST /api/notify-settings /api/unsubscribe"),
        (DoorFor.LogIn, "", """
            GET /api/auth/keys
            POST /api/auth/signin /api/auth/join /api/auth/join/verify /api/auth/join/resend /api/auth/forgot /api/auth/forgot/verify /api/auth/callback
            POST /api/auth/refresh /api/auth/signout /api/auth/passkey /api/auth/passkey/options /api/auth/check /api/auth/check/send /api/auth/check/lost /api/auth/device /api/auth/not-me
            """),
        (DoorFor.Member, "", """
            GET /api/auth/security /api/auth/two-step POST /api/auth/fresh /api/auth/security /api/auth/two-step /api/auth/password /api/auth/email /api/auth/email/verify
            POST /api/profile /api/terms/accept /api/member-name /api/verify/send /api/verify/check /api/identity/start /api/identity/refresh
            POST /api/account/business /api/account/close GET /api/account/delete POST /api/account/delete
            GET /api/glance /api/notifications POST /api/notifications/read /api/push DELETE /api/push
            POST /api/watch GET /api/watchlist GET /api/favourites POST /api/favourites
            GET /api/saved-searches POST /api/saved-searches DELETE /api/saved-searches POST /api/saved-searches/{id:guid}/seen
            GET /api/recently-viewed POST /api/recently-viewed GET /api/suggestions /api/ads/mine
            GET /api/lots/{id:long}/phone POST /api/lots/{id:long}/enquiry
            POST /api/bid DELETE /api/bid POST /api/buy-now /api/offer /api/fixed-offer /api/price-offer /api/purchase /api/feedback /api/questions /api/leads
            GET /api/purchases /api/purchases/{id:guid} /api/purchases/{id:guid}/dispute POST /api/disputes /api/disputes/{id:long}
            GET /api/disputes/{id:long} /api/disputes/{id:long}/pictures/{picture:long}
            GET /api/chats POST /api/chats GET /api/chats/{id:long} POST /api/chats/{id:long} GET /api/chats/lot/{lotId:long}
            GET /api/messages/warnings/{id:long} POST /api/messages/warnings/{id:long}
            GET /api/balance POST /api/balance GET /api/balance/gst-receipts /api/balance/gst-receipt GET /api/refunds /api/refunds/{id}/note
            GET /api/cards POST /api/cards GET /api/autopay POST /api/autopay
            GET /api/listings POST /api/listings /api/listings/photos PUT /api/listings/photos DELETE /api/listings/photos
            POST /api/listings/category /api/listings/describe /api/listings/price-guide /api/listings/video /api/value/plate
            GET /api/listing-fee POST /api/listing-fee /api/listing-fee/options GET /api/listing-fee/{id}
            GET /api/seller/listings /api/seller/questions /api/seller/report /api/seller/reserve /api/seller/shipping-templates /api/seller/fixed-offer
            POST /api/seller/questions /api/seller/reserve /api/seller/shipping-templates /api/seller/fixed-offer /api/seller/price-offer /api/seller/sale /api/seller/sale-price /api/seller/decide
            GET /api/services POST /api/services /api/services/confirm GET /api/services/{id}/invoice
            GET /api/reports /api/reports/{id:guid} /api/reports/{id:guid}/pdf /api/reports/{id:guid}/certificate
            GET /api/couriers /api/couriers/form /api/couriers/{id:long} /api/couriers/{id:long}/label POST /api/couriers/estimate /api/couriers/prices /api/couriers/{id:long}
            GET /api/account/store /api/account/store/map POST /api/account/store/find /api/stores /api/stores/image /api/stores/subscribe /api/stores/plan /api/stores/cancel GET /api/stores/invoice/{id}
            GET /api/account/invoicing POST /api/account/invoicing GET /api/account/invoicing/{id}
            GET /api/account/teams POST /api/account/teams GET /api/account/advertising /api/account/advertising/{id:long} /api/account/advertising/{id:long}/report
            GET /api/account/api POST /api/account/api GET /api/oauth/authorise POST /api/oauth/authorise GET /api/dealer/access
            """),
        (DoorFor.Business, "reports", "GET /api/dealer/dashboard /api/dealer/stock /api/dealer/stock.csv /api/dealer/market /api/dealer/insights /api/dealer/insights.csv /api/dealer/boosts /api/dealer/team POST /api/dealer/team"),
        (DoorFor.Business, "leads", """
            GET /api/dealer/inbox /api/dealer/inbox.csv /api/dealer/inbox/counts /api/dealer/inbox/{id:long} /api/dealer/questions /api/dealer/offers /api/dealer/chats
            POST /api/dealer/inbox/{id:long} /api/dealer/questions /api/dealer/offers /api/dealer/chats
            """),
        (DoorFor.Business, "stock", """
            GET /api/dealer/stock-upload /api/dealer/stock-upload/{id:long} /api/dealer/shop /api/dealer/shop/products /api/dealer/top-picks
            POST /api/dealer/stock-upload /api/dealer/shop /api/dealer/top-picks
            """),
        (DoorFor.Business, "spins", """
            GET /api/dealer/spins /api/dealer/spins/{lotId:long}/spots
            POST /api/dealer/spins /api/dealer/spins/inside /api/dealer/spins/{lotId:long} /api/dealer/spins/{lotId:long}/spots
            """),
        (DoorFor.Business, "settings", """
            GET /api/dealer/forms /api/dealer/listing-text /api/dealer/services /api/dealer/locations /api/dealer/makes /api/dealer/special-offers /api/dealer/software /api/dealer/chat-settings
            POST /api/dealer/forms /api/dealer/listing-text /api/dealer/services /api/dealer/locations /api/dealer/makes /api/dealer/special-offers /api/dealer/special-offers/picture
            POST /api/dealer/software /api/dealer/chat-settings /api/dealer/spins/settings
            """),
        (DoorFor.Staff, "", "GET /api/admin/access /api/admin/home"),
        (DoorFor.Staff, "act", "POST /api/admin/{action} /api/admin/health /api/admin/health/ask /api/admin/ad-image /api/admin/ad-video /api/admin/article-picture"),
        (DoorFor.Staff, "queue", "GET /api/admin/queue"),
        (DoorFor.Staff, "waits", "GET /api/admin/waits /api/admin-export/waits"),
        (DoorFor.Staff, "on-call", "GET /api/admin/on-call /api/admin/on-call/{id:long}"),
        (DoorFor.Staff, "listings", "GET /api/admin/listings /api/admin/listings/{id:long} /api/admin/listings/{id:long}/checks"),
        (DoorFor.Staff, "users", "GET /api/admin/members /api/admin/members/{id:guid}"),
        (DoorFor.Staff, "sales-problems", "GET /api/admin/sales-problems"),
        (DoorFor.Staff, "disputes", "GET /api/admin/disputes /api/admin/disputes/{id}"),
        (DoorFor.Staff, "messages", "GET /api/admin/messages"),
        (DoorFor.Staff, "reports", "GET /api/admin/reports"),
        (DoorFor.Staff, "checks", "GET /api/admin/checks"),
        (DoorFor.Staff, "questions", "GET /api/admin/questions"),
        (DoorFor.Staff, "feedback", "GET /api/admin/feedback"),
        (DoorFor.Staff, "chats", "GET /api/admin/chats/{id:long}"),
        (DoorFor.Staff, "stores", "GET /api/admin/stores"),
        (DoorFor.Staff, "balances", "GET /api/admin/balances"),
        (DoorFor.Staff, "money", "GET /api/admin/money /api/admin-export/ledger"),
        (DoorFor.Staff, "month-end", "GET /api/admin/month-end /api/admin-export/month-end"),
        (DoorFor.Staff, "prices", "GET /api/admin/prices /api/admin/prices/tests/{id:long}"),
        (DoorFor.Staff, "invoicing", "GET /api/admin/invoicing /api/admin/invoicing/{id}"),
        (DoorFor.Staff, "creators", "GET /api/admin/creators /api/admin/creators/{id}"),
        (DoorFor.Staff, "ads", "GET /api/admin/ads /api/admin/ads/campaigns/{id:long} /api/admin/ads/complaints/{id:long} /api/admin-export/ad-campaign"),
        (DoorFor.Staff, "partners", "GET /api/admin/partners"),
        (DoorFor.Staff, "leads", "GET /api/admin/leads /api/admin-export/leads"),
        (DoorFor.Staff, "car-ratings", "GET /api/admin/car-ratings"),
        (DoorFor.Staff, "vehicle-checks", "GET /api/admin/vehicle-checks"),
        (DoorFor.Staff, "couriers", "GET /api/admin/couriers /api/admin/couriers/{id:long}"),
        (DoorFor.Staff, "insights", "GET /api/admin/insights"),
        (DoorFor.Staff, "customers", "GET /api/admin/customers /api/admin-export/customers"),
        (DoorFor.Staff, "seo", "GET /api/admin/seo"),
        (DoorFor.Staff, "newsletter", "GET /api/admin/newsletter"),
        (DoorFor.Staff, "articles", "GET /api/admin/articles /api/admin/articles/{id:long}"),
        (DoorFor.Staff, "new-cars", "GET /api/admin/new-cars"),
        (DoorFor.Staff, "health", "GET /api/admin/health /api/admin/health/errors/{id}"),
        (DoorFor.Staff, "early-warning", "GET /api/admin/early-warning"),
        (DoorFor.Staff, "alarms", "GET /api/admin/alarms"),
        (DoorFor.Staff, "updates", "GET /api/admin/updates /api/admin/updates/{id:long}"),
        (DoorFor.Staff, "backup-city", "GET /api/admin/backup-city"),
        (DoorFor.Staff, "site-status", "GET /api/admin/site-status"),
        (DoorFor.Staff, "api-apps", "GET /api/admin/api-apps /api/admin/api-apps/{id:long}"),
        (DoorFor.Staff, "security", "GET /api/admin/security"),
        (DoorFor.Staff, "staff", "GET /api/admin/staff"),
        (DoorFor.Staff, "two-people", "GET /api/admin/two-people"),
        (DoorFor.Software, "", """
            GET /api/partner/v1/account /api/partner/v1/stock /api/partner/v1/stock/{*reference} /api/partner/v1/top-picks /api/partner/v1/leads /api/partner/v1/questions
            PUT /api/partner/v1/stock/{*reference} /api/partner/v1/top-picks DELETE /api/partner/v1/stock/{*reference}
            POST /api/partner/v1/leads/{id:long} /api/partner/v1/questions/{id:guid}/answer
            """),
        (DoorFor.Application, "read", """
            GET /api/v1/me /api/v1/listings /api/v1/listings/{id:long} /api/v1/listings/{id:long}/fees /api/v1/listings/{id:long}/fixed-offer /api/v1/questions /api/v1/sales
            GET /api/v1/shipping-templates /api/v1/updates POST /api/v1/listings/validate
            """),
        (DoorFor.Application, "write", """
            POST /api/v1/listings /api/v1/listings/{id:long}/decide /api/v1/listings/{id:long}/fixed-offer /api/v1/listings/{id:long}/list /api/v1/listings/{id:long}/photos
            POST /api/v1/listings/{id:long}/promote /api/v1/listings/{id:long}/relist /api/v1/listings/{id:long}/sale-price /api/v1/listings/{id:long}/withdraw
            PUT /api/v1/listings/{id:long} /api/v1/listings/{id:long}/photos /api/v1/listings/{id:long}/reserve /api/v1/listings/{id:long}/video
            DELETE /api/v1/listings/{id:long} /api/v1/listings/{id:long}/photos/{photo} /api/v1/listings/{id:long}/fixed-offer /api/v1/listings/{id:long}/sale-price
            POST /api/v1/questions/{id}/answer /api/v1/sales/{id}/feedback /api/v1/sales/{id}/paid /api/v1/sales/{id}/problem /api/v1/sales/{id}/problem/withdraw
            POST /api/v1/sales/{id}/refunded /api/v1/sales/{id}/sent /api/v1/sales/{id}/shipping
            POST /api/v1/shipping-templates /api/v1/shipping-templates/{id:long}/apply DELETE /api/v1/shipping-templates/{id:long}
            """),
        (DoorFor.Machine, "clock", "GET /api/cron/process /api/cron/send POST /api/cron/process /api/cron/send"),
        (DoorFor.Machine, "watcher", "POST /api/watcher /api/alarms/cloud"),
        (DoorFor.Machine, "ours", "POST /api/numbers"),
        (DoorFor.Machine, "stripe", "POST /api/stripe/webhook"),
        (DoorFor.Machine, "twilio", "POST /api/oncall/reply"),
        (DoorFor.Machine, "shop", "GET /api/shops/shopify/callback POST /api/shops/shopify/webhook /api/shops/woocommerce/keys /api/shops/woocommerce/webhook/{link:long}"),
        (DoorFor.Machine, "feed", "POST /api/feeds/stock"),
        (DoorFor.Machine, "client", "POST /api/partner/token /api/oauth/token /api/oauth/revoke"),
    ];

    /// <summary>Each address ("GET /api/home") and who it's for.</summary>
    public static readonly FrozenDictionary<string, Door> All = Read();

    private static FrozenDictionary<string, Door> Read()
    {
        var all = new Dictionary<string, Door>(StringComparer.Ordinal);
        foreach (var (who, need, addresses) in List)
        {
            var door = new Door(who, need);
            var how = "";
            foreach (var word in addresses.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            {
                if (word[0] == '/') all.Add($"{how} {word}", door);
                else how = word;
            }
        }
        return all.ToFrozenDictionary(StringComparer.Ordinal);
    }

    /// <summary>Who an address is for, by how the API names it ("/api/lots/{id:long}"), or null for one that isn't on the list.</summary>
    public static Door? At(string method, string? pattern) =>
        pattern is { Length: > 0 } && All.TryGetValue($"{(HttpMethods.IsHead(method) ? "GET" : method)} {(pattern[0] == '/' ? pattern : $"/{pattern}")}", out var door) ? door : null;

    /// <summary>Where the staff door leaves that it let somebody in (AdminEndpoints.GateAsync).</summary>
    private const string LetIn = "tyrebiter.staff-door";

    internal static void StaffLetIn(HttpContext ctx) => ctx.Items[LetIn] = true;

    /// <summary>
    /// Stands behind every endpoint: what it answers leaves only by the door it's meant to. One that's refused somebody has done its job; one
    /// that hasn't, when it should have, is a fault of ours, and the answer goes nowhere.
    /// </summary>
    public static async ValueTask<object?> KeepAsync(EndpointFilterInvocationContext call, EndpointFilterDelegate next)
    {
        var ctx = call.HttpContext;
        var pattern = (ctx.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText;
        if (At(ctx.Request.Method, pattern) is not { } door)
        {
            Tell(ctx, pattern, "isn't on the list of who each address is for");
            return Results.NotFound();
        }
        var answer = await next(call);
        if (ctx.Response.HasStarted) return answer;
        // somebody who isn't logged in, at a door for members: told to log in, in the endpoint's own words if it has some, and never what
        // else is wrong with what they sent
        if (door.For is DoorFor.Member or DoorFor.Business or DoorFor.Staff && ctx.Member() is null)
        {
            if (answer is IStatusCodeHttpResult { StatusCode: StatusCodes.Status401Unauthorized } or UnauthorizedHttpResult) return answer;
            if (!Refused(answer)) Tell(ctx, pattern, "answered somebody who isn't logged in");
            return Members.SignInFirst();
        }
        if (Refused(answer)) return answer;
        switch (door.For)
        {
            case DoorFor.Staff when ctx.Items[LetIn] is not true && pattern != "/api/admin/access":
                Tell(ctx, pattern, "answered without asking whether they're on the team");
                return Members.Fail(Wording.AdminWords.Word("adminsOnly"), 403);
            case DoorFor.Staff when HttpMethods.IsGet(ctx.Request.Method):
                return OurTeam.Masked(answer, door.Need);
            case DoorFor.Software or DoorFor.Application when ctx.Items[TokenRead] is not true:
                Tell(ctx, pattern, "answered without a token of its own");
                return Results.Unauthorized();
            default:
                return answer;
        }
    }

    /// <summary>Where a software's or an application's own token leaves that it's been read and is good.</summary>
    private const string TokenRead = "tyrebiter.token-read";

    internal static void TokenGood(HttpContext ctx) => ctx.Items[TokenRead] = true;

    private static bool Refused(object? answer) => answer is IStatusCodeHttpResult { StatusCode: >= 400 } or UnauthorizedHttpResult or ForbidHttpResult or NotFound;

    private static void Tell(HttpContext ctx, string? pattern, string what) =>
        ErrorReports.Later(new ErrorReport("server", "DoorLeftOpen", $"{ctx.Request.Method} {pattern} {what}", null, pattern, null));
}
