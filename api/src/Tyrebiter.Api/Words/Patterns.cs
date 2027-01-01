using System.Runtime.CompilerServices;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// However a pattern's written, it never holds a server up: a second, and it stops, and it's a fault of ours that we hear about. Each of them
/// reads whatever it's given once through anyway (PatternTests holds every one to that): this is for the day one doesn't. Set as the program
/// starts, before there are any, so one made without a limit of its own has this one.
/// </summary>
internal static class Patterns
{
    internal static readonly TimeSpan Most = TimeSpan.FromSeconds(1);

    [ModuleInitializer]
    internal static void Limit() => AppDomain.CurrentDomain.SetData("REGEX_DEFAULT_MATCH_TIMEOUT", Most);
}
