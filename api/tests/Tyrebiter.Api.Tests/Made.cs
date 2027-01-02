namespace Tyrebiter.Api.Tests;

/// <summary>What the tests make up.</summary>
internal static class Made
{
    /// <summary>A made-up tag in letters alone, for a name: eight digits in a row would be a phone number, and no business goes by one.</summary>
    public static string Letters(string tag) => string.Concat(tag.Select((c) => char.IsAsciiDigit(c) ? (char)(c - '0' + 'g') : c));
}
