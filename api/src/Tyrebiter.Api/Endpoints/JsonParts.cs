using System.Buffers;
using System.Text;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// An answer put together from pieces that are JSON already (a listing's card, the counts, what the database built), without
/// taking any of them apart: most of what a page of results cost this server was reading its listings only to write them again.
/// </summary>
internal sealed class JsonParts
{
    private readonly ArrayBufferWriter<byte> to = new(8 * 1024);
    private bool any;

    public JsonParts() => to.Write("{"u8);

    /// <summary>Goes on from an object that's already written.</summary>
    public JsonParts(string json)
    {
        var text = json.AsSpan().TrimEnd();
        if (text.Length < 2 || text[^1] != '}') throw new ArgumentException("Not an object", nameof(json));
        Encoding.UTF8.GetBytes(text[..^1], to);
        any = text[..^1].TrimStart().Length > 1;
    }

    private void Name(string name)
    {
        if (any) to.Write(","u8);
        any = true;
        to.Write("\""u8);
        Encoding.UTF8.GetBytes(name, to);
        to.Write("\":"u8);
    }

    /// <summary>A value that's JSON already (null when there's none).</summary>
    public JsonParts Add(string name, string? json)
    {
        Name(name);
        if (json is null) to.Write("null"u8);
        else Encoding.UTF8.GetBytes(json, to);
        return this;
    }

    public JsonParts Add(string name, byte[]? json)
    {
        Name(name);
        if (json is null) to.Write("null"u8);
        else to.Write(json);
        return this;
    }

    public JsonParts Add(string name, bool value) => Add(name, value ? "true" : "false");

    public JsonParts Add(string name, int value) => Add(name, value.ToString(System.Globalization.CultureInfo.InvariantCulture));

    /// <summary>A list of them, one that isn't there left out.</summary>
    public JsonParts Add(string name, IEnumerable<byte[]?> items)
    {
        Name(name);
        to.Write("["u8);
        var first = true;
        foreach (var x in items)
        {
            if (x is null) continue;
            if (!first) to.Write(","u8);
            first = false;
            to.Write(x);
        }
        to.Write("]"u8);
        return this;
    }

    public byte[] Done()
    {
        to.Write("}"u8);
        return to.WrittenSpan.ToArray();
    }

    /// <summary>A piece with one more thing in it, JSON already (a card, and how far away it is).</summary>
    public static byte[] With(byte[] json, string name, string value)
    {
        var more = Encoding.UTF8.GetBytes($",\"{name}\":{value}}}");
        var all = new byte[json.Length - 1 + more.Length];
        json.AsSpan(0, json.Length - 1).CopyTo(all);
        more.CopyTo(all.AsSpan(json.Length - 1));
        return all;
    }
}
