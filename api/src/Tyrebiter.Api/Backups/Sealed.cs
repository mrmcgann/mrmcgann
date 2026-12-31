using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Tyrebiter.Api.Backups;

/// <summary>One of a sealed copy's pieces, as it's kept: how long it is, and its SHA-256.</summary>
public sealed record SealedPart(string Name, long Bytes, string Sha256);

/// <summary>The copy's own key, locked so only whoever holds one private key can open it (RSA, OAEP with SHA-256): whose it is, by its fingerprint.</summary>
public sealed record SealedKey(string Who, string Fingerprint, string Locked);

/// <summary>
/// What's written beside a sealed copy ("about.json"), last of all, so one that isn't finished never looks as if it were. Nothing in it is
/// anybody's: when it's of, how it was sealed, and its pieces.
/// </summary>
public sealed record SealedAbout(int Format, string Id, DateTimeOffset Taken, string Release, string Newest, int Tables, long Rows, int Chunk, IReadOnlyList<SealedKey> Keys, IReadOnlyList<SealedPart> Parts)
{
    public const int Current = 1;
    public const string File = "about.json";
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public string Json() => JsonSerializer.Serialize(this, Web);
    public static SealedAbout? From(string json) => JsonSerializer.Deserialize<SealedAbout>(json, Web);
    public long Bytes => Parts.Sum((p) => p.Bytes);
}

/// <summary>
/// How a copy's sealed: everything in it in pieces of <see cref="Size"/>, each with AES-256-GCM under a key made for that copy alone. Which copy
/// it's a piece of, which piece, and whether it's the last are sealed in with it, so none can be changed, left out, moved, or cut off the end
/// without it being known. The key itself is only ever kept locked to public keys (<see cref="SealedKey"/>): the company that keeps the copy
/// can't open it, and neither can anybody who gets into our own Google Cloud but by the one kept there to check with.
/// </summary>
public static class Seal
{
    public const int Size = 1 << 20, Tag = 16;

    internal static byte[] With(string id, long piece, bool last) => Encoding.ASCII.GetBytes(string.Create(CultureInfo.InvariantCulture, $"tyrebiter sealed copy 1|{id}|{piece}|{(last ? "last" : "more")}"));

    /// <summary>(A key's only ever used for one copy, so its pieces' own numbers never meet the same one twice.)</summary>
    internal static byte[] Number(long piece)
    {
        var nonce = new byte[12];
        BinaryPrimitives.WriteInt64BigEndian(nonce.AsSpan(4), piece);
        return nonce;
    }

    public static SealedKey Lock(string who, string publicPem, byte[] key)
    {
        using var rsa = Public(publicPem);
        return new SealedKey(who, Fingerprint(rsa), Convert.ToBase64String(rsa.Encrypt(key, RSAEncryptionPadding.OaepSHA256)));
    }

    /// <summary>The copy's key, by a private key (with its passphrase, if it has one), or null when it isn't locked to that one.</summary>
    public static byte[]? Open(SealedAbout about, string privatePem, string? passphrase)
    {
        using var rsa = RSA.Create();
        if (string.IsNullOrEmpty(passphrase)) rsa.ImportFromPem(privatePem);
        else rsa.ImportFromEncryptedPem(privatePem, passphrase);
        var mine = Fingerprint(rsa);
        return about.Keys.FirstOrDefault((k) => k.Fingerprint == mine) is { } k ? rsa.Decrypt(Convert.FromBase64String(k.Locked), RSAEncryptionPadding.OaepSHA256) : null;
    }

    public static RSA Public(string pem)
    {
        var rsa = RSA.Create();
        try
        {
            rsa.ImportFromPem(pem);
            if (rsa.KeySize < 3072) throw new CryptographicException("it's shorter than 3,072 bits");
            return rsa;
        }
        catch
        {
            rsa.Dispose();
            throw;
        }
    }

    /// <summary>A key's own mark: the SHA-256 of its public half, as `openssl pkey -pubout -outform DER | sha256sum` gives it.</summary>
    public static string Fingerprint(RSA key)
    {
        ArgumentNullException.ThrowIfNull(key);
        return Convert.ToHexStringLower(SHA256.HashData(key.ExportSubjectPublicKeyInfo()));
    }
}

/// <summary>Seals what's written to it, a piece at a time, and hands it on in parts of a size to send.</summary>
public sealed class SealingStream(string id, byte[] key, int partBytes, Func<int, ReadOnlyMemory<byte>, CancellationToken, Task> send) : Stream
{
    private readonly AesGcm aes = new(key, Seal.Tag);
    private readonly byte[] plain = new byte[Seal.Size], sealed_ = new byte[Seal.Size + Seal.Tag];
    private readonly MemoryStream part = new(partBytes + Seal.Size + Seal.Tag);
    private int full, parts;
    private long pieces;
    private bool finished;

    public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        while (buffer.Length > 0)
        {
            // (a full piece waits for something after it: only the last is sealed as the last)
            if (full == Seal.Size) await PieceAsync(last: false, cancellationToken);
            var n = Math.Min(buffer.Length, Seal.Size - full);
            buffer[..n].CopyTo(plain.AsMemory(full));
            full += n;
            buffer = buffer[n..];
        }
    }

    /// <summary>The last piece, however little's in it, and the last part.</summary>
    public async Task FinishAsync(CancellationToken ct)
    {
        await PieceAsync(last: true, ct);
        finished = true;
        if (part.Length > 0) await SendAsync(ct);
    }

    private async Task PieceAsync(bool last, CancellationToken ct)
    {
        aes.Encrypt(Seal.Number(pieces), plain.AsSpan(0, full), sealed_.AsSpan(0, full), sealed_.AsSpan(full, Seal.Tag), Seal.With(id, pieces, last));
        part.Write(sealed_, 0, full + Seal.Tag);
        pieces++;
        full = 0;
        if (part.Length >= partBytes) await SendAsync(ct);
    }

    private async Task SendAsync(CancellationToken ct)
    {
        await send(++parts, part.GetBuffer().AsMemory(0, (int)part.Length), ct);
        part.SetLength(0);
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
    public override void Write(byte[] buffer, int offset, int count) => WriteAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();
    public override void Flush() { }
    public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            aes.Dispose();
            part.Dispose();
            CryptographicOperations.ZeroMemory(plain);
        }
        base.Dispose(disposing);
    }

    public bool Finished => finished;
    public override bool CanRead => false;
    public override bool CanSeek => false;
    public override bool CanWrite => true;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
}

/// <summary>A sealed copy's parts, read one after another and opened: nothing comes out of it that isn't just as it went in.</summary>
public sealed class OpeningStream(SealedAbout about, byte[] key, Func<SealedPart, CancellationToken, Task<byte[]>> part) : Stream
{
    private readonly AesGcm aes = new(key, Seal.Tag);
    private readonly byte[] sealed_ = new byte[Seal.Size + Seal.Tag], plain = new byte[Seal.Size];
    private byte[] now = [];
    private int from, at, there, parts;
    private long pieces;
    private bool done;

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (at == there)
        {
            if (done) return 0;
            await PieceAsync(cancellationToken);
            if (there == 0) return 0;
        }
        var n = Math.Min(buffer.Length, there - at);
        plain.AsMemory(at, n).CopyTo(buffer);
        at += n;
        return n;
    }

    private async Task PieceAsync(CancellationToken ct)
    {
        var n = await FillAsync(ct);
        // (whether it's the last is what comes after it)
        var last = from == now.Length && parts == about.Parts.Count;
        if (n < Seal.Tag) throw new InvalidDataException("The sealed copy ends before it should.");
        try
        {
            aes.Decrypt(Seal.Number(pieces), sealed_.AsSpan(0, n - Seal.Tag), sealed_.AsSpan(n - Seal.Tag, Seal.Tag), plain.AsSpan(0, n - Seal.Tag), Seal.With(about.Id, pieces, last));
        }
        catch (AuthenticationTagMismatchException e)
        {
            throw new InvalidDataException($"The sealed copy isn't as it was when it was sealed (piece {(pieces + 1).ToString(CultureInfo.InvariantCulture)}).", e);
        }
        pieces++;
        done = last;
        (at, there) = (0, n - Seal.Tag);
    }

    private async Task<int> FillAsync(CancellationToken ct)
    {
        var n = 0;
        while (n < sealed_.Length)
        {
            if (from == now.Length)
            {
                if (parts == about.Parts.Count) break;
                var next = about.Parts[parts++];
                now = await part(next, ct);
                from = 0;
                if (now.LongLength != next.Bytes || Convert.ToHexStringLower(SHA256.HashData(now)) != next.Sha256) throw new InvalidDataException($"\"{next.Name}\" isn't as it was when it was sent.");
                continue;
            }
            var take = Math.Min(sealed_.Length - n, now.Length - from);
            now.AsSpan(from, take).CopyTo(sealed_.AsSpan(n));
            from += take;
            n += take;
        }
        return n;
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
    public override int Read(byte[] buffer, int offset, int count) => ReadAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            aes.Dispose();
            CryptographicOperations.ZeroMemory(plain);
        }
        base.Dispose(disposing);
    }

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
