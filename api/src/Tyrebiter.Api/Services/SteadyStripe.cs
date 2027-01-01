using System.Net;
using System.Security.Cryptography;
using Stripe;

namespace Tyrebiter.Api.Services;

/// <summary>
/// Stripe didn't answer: a <see cref="StripeException"/> like any other of theirs, so whatever copes with one copes with it.
/// <see cref="Sent"/> says whether what we asked could have reached them: then a payment may have gone through, and nobody
/// says it didn't until they've been asked again (<see cref="PaymentWaits"/>).
/// </summary>
public sealed class StripeNoAnswerException(string why, bool sent, Exception? inner = null) : StripeException($"Stripe didn't answer: {why}", inner)
{
    public bool Sent { get; } = sent;

    /// <summary>We were asking what became of a payment somebody's just made: it's safe, and recorded once Stripe answers.</summary>
    public bool Looking { get; init; }

    /// <summary>The same, for somebody back from paying.</summary>
    public StripeNoAnswerException WhileLooking() => new(Message, Sent, this) { Looking = true };
}

/// <summary>
/// How Stripe's own library reaches Stripe. Left to itself it waits 80 seconds and tries three times, long after the person
/// has gone, and what it throws then isn't one of its own exceptions, so nothing that copes with those did. Here each try is
/// through the watch (<see cref="Outside"/>: ten seconds, and not at all while Stripe isn't answering), and one that got no
/// answer, or a "try that again" (409, or Stripe's own trouble), is asked once more. Asking twice is safe: every request that
/// changes something carries its own name (Stripe's Idempotency-Key), so Stripe does it once.
/// </summary>
public sealed class SteadyStripe(HttpClient http) : IHttpClient
{
    private readonly SystemNetHttpClient once = new(http, maxNetworkRetries: 0, enableTelemetry: false);

    public Task<StripeResponse> MakeRequestAsync(StripeRequest request, CancellationToken cancellationToken = default) =>
        TwiceAsync(() => once.MakeRequestAsync(request, cancellationToken), cancellationToken);

    public Task<StripeStreamedResponse> MakeStreamingRequestAsync(StripeRequest request, CancellationToken cancellationToken = default) =>
        TwiceAsync(() => once.MakeStreamingRequestAsync(request, cancellationToken), cancellationToken);

    private static async Task<T> TwiceAsync<T>(Func<Task<T>> ask, CancellationToken ct) where T : StripeResponseBase
    {
        var sent = false;
        for (var tries = 1; ; tries++)
        {
            try
            {
                var answer = await ask();
                if (tries > 1 || !Again(answer)) return answer;
                sent = true;
            }
            catch (Exception e) when (e is not StripeException && !ct.IsCancellationRequested && e is HttpRequestException or OperationCanceledException or IOException or TimeoutException)
            {
                sent |= Outside.Reached(e);
                if (tries > 1 || e is OutsideNoAnswerException { Asked: false }) throw new StripeNoAnswerException(e is OutsideNoAnswerException o ? o.Why : e.Message, sent, e);
            }
            await Task.Delay(RandomNumberGenerator.GetInt32(250, 600), ct);
        }
    }

    /// <summary>Whether Stripe would like it asked again: it says so itself (Stripe-Should-Retry), or two were in each other's way, or it's in trouble.</summary>
    private static bool Again(StripeResponseBase answer) =>
        answer.Headers.TryGetValues("Stripe-Should-Retry", out var v) && v.FirstOrDefault() is { } said ? said == "true" : answer.StatusCode is HttpStatusCode.Conflict or >= HttpStatusCode.InternalServerError;
}
