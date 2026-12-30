namespace Tyrebiter.Api.Data;

/// <summary>
/// How old what somebody's being given is, while the database can't be reached and they're getting the last copy we have:
/// noted by whatever gives it (<see cref="PublicCache"/>, the search's own memory), and said with the answer
/// (<c>X-Old-Copy</c>, in seconds), so a page or an app can say when what it shows is from (src/lib/steady.ts). The edge says
/// the same of its own (infra/fastly.tf).
/// </summary>
public static class OldCopy
{
    public const string Header = "X-Old-Copy";

    /// <summary>What's noted for one request, or for one thing being loaded to be kept.</summary>
    public sealed class Noted : IDisposable
    {
        private readonly Noted? before = Here.Value;
        private long ms;

        internal Noted(bool request)
        {
            Request = request;
            Here.Value = this;
        }

        internal bool Request { get; }

        /// <summary>The oldest thing given, in milliseconds; none is that old when it's nothing.</summary>
        public long Ms => Interlocked.Read(ref ms);

        internal void Older(long than)
        {
            for (long was; (was = Interlocked.Read(ref ms)) < than;) Interlocked.CompareExchange(ref ms, than, was);
        }

        public void Dispose() => Here.Value = before;
    }

    private static readonly AsyncLocal<Noted?> Here = new();

    /// <summary>Something's being made to be kept: from here on, what's old in it is noted with it (everything the caller goes on to call, however deep).</summary>
    public static Noted Making() => new(request: false);

    /// <summary>What's being given, or made, is from this many milliseconds ago.</summary>
    public static void Note(long ms)
    {
        if (ms > 0) Here.Value?.Older(ms);
    }

    /// <summary>A kept answer this old is being given to somebody. (One that only goes into another, as a listing reads the partners, says nothing about that.)</summary>
    public static void Given(long ms)
    {
        if (ms > 0 && Here.Value is { Request: true } asked) asked.Older(ms);
    }

    /// <summary>Each request with its own, and the header on its answer once something in it was old.</summary>
    public static IApplicationBuilder UseOldCopy(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        using var noted = new Noted(request: true);
        ctx.Response.OnStarting(static (state) =>
        {
            var (res, n) = ((HttpResponse, Noted))state;
            if (n.Ms >= 1_000 && res.StatusCode == StatusCodes.Status200OK) res.Headers[Header] = (n.Ms / 1000).ToString(System.Globalization.CultureInfo.InvariantCulture);
            return Task.CompletedTask;
        }, (ctx.Response, noted));
        await next(ctx);
    });
}
