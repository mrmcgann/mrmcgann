using System.Net;
using System.Net.Sockets;
using System.Text;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Security;

/// <summary>
/// Where somebody showed us who they are. What a browser keeps to stay logged in can be copied off a computer, and would do somebody else for
/// whatever its owner had just shown it was them for, or open our staff pages on another machine. So:
/// <para>
/// the page of ours that showed it is given a word of its own, which it keeps in its own memory and nowhere else
/// (web/src/app/core/refresh.ts), and sends with what it asks: without it they're asked again. An app has none: its session's tied to a key of
/// its device's already. And the staff pages open on the networks the passkey's been used on, and on no other (staff_access()).
/// </para>
/// <para>
/// Most of what's stolen that way is used from the other side of the world: a pass that was made in Australia opens nothing from overseas, and a
/// log-in that isn't tied to its device isn't carried on from there either, unless they've logged in from there on that device lately
/// (signin.session_carry_on()). Somebody who's travelling logs in once when they get there.
/// </para>
/// </summary>
public static class Whereabouts
{
    public const string Header = "X-Here";
    private const string Item = "tb.here";

    /// <summary>What a pass says about where it was made ("au" or "overseas"), when we know.</summary>
    public const string Claim = "from";
    public const string Overseas = "overseas";

    /// <summary>Whether a pass that was made there is being shown from the other side of the sea. Not known is never a no.</summary>
    public static bool Abroad(HttpContext ctx, string? made) =>
        made is not null && Endpoints.AuthEndpoints.PlaceOf(ctx) is { } now && (now == Overseas) != (made == Overseas);

    /// <summary>The word this answer gives the page that asked: one a request, and only a browser's page is given one.</summary>
    public static string Given(HttpContext ctx)
    {
        if (ctx.Items[Item] is string had) return had;
        var made = SignInCodes.Token();
        ctx.Items[Item] = made;
        return made;
    }

    /// <summary>The mark of the one this request shows, if it shows one: what the database keeps.</summary>
    public static byte[]? Shown(HttpContext? ctx) =>
        ctx?.Request.Headers[Header].ToString() is { Length: >= 20 and <= 100 } word ? SignInCodes.Hash(word) : null;

    /// <summary>The network somebody's on, near enough that moving about in it isn't moving: a home's or an office's, never one address of it. Null for one that isn't an address.</summary>
    public static byte[]? Network(SignInKeys keys, string ip)
    {
        if (!IPAddress.TryParse(ip, out var at)) return null;
        if (at.IsIPv4MappedToIPv6) at = at.MapToIPv4();
        var b = at.GetAddressBytes();
        return keys.Hmac("net", Convert.ToHexString(b.AsSpan(0, at.AddressFamily == AddressFamily.InterNetwork ? 3 : 6)));
    }
}
