using System.Net;

namespace Tyrebiter.Api.Services;

/// <summary>What YouTube says of a video a seller adds (migration 124).</summary>
public enum VideoState
{
    /// <summary>It plays on other sites: public or unlisted, with embedding allowed.</summary>
    Plays,

    /// <summary>YouTube won't play it here: private, deleted, never there, or not allowed on other sites.</summary>
    Not,

    /// <summary>YouTube didn't say (down, slow, busy): it's added, and plays if it can.</summary>
    Unknown,
}

/// <summary>Asks YouTube whether a video plays on other sites, before it goes on a listing.</summary>
public interface IVideoCheck
{
    Task<VideoState> CheckAsync(string id, CancellationToken cancel = default);
}

/// <summary>
/// YouTube's oEmbed (https://www.youtube.com/oembed): 200 for a video that plays on other sites; 401 or 403 when its owner
/// doesn't allow that or it's private; 404 or 400 for one that isn't there. Nothing about the seller or the listing is
/// sent, only the video's own address, and a slow or down YouTube never stops a seller: it's added, and plays if it can.
/// </summary>
public sealed class YouTubeCheck(HttpClient http) : IVideoCheck
{
    public async Task<VideoState> CheckAsync(string id, CancellationToken cancel = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        cts.CancelAfter(TimeSpan.FromSeconds(4));
        try
        {
            var watch = Uri.EscapeDataString(Wording.ListingVideo.Watch(id));
            using var res = await http.GetAsync(new Uri($"https://www.youtube.com/oembed?format=json&url={watch}"), HttpCompletionOption.ResponseHeadersRead, cts.Token);
            return res.StatusCode switch
            {
                HttpStatusCode.OK => VideoState.Plays,
                HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.NotFound => VideoState.Not,
                _ => VideoState.Unknown,
            };
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            return VideoState.Unknown;
        }
    }
}
