using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Tyrebiter.Api.Backups;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Tests;

/// <summary>A sealed copy: it opens only with its own key, and only when it's just as it was.</summary>
public sealed class SealTests
{
    private static readonly RSA Owner = RSA.Create(3072), Check = RSA.Create(3072);

    private static async Task<(SealedAbout About, Dictionary<string, byte[]> Kept)> SealAsync(byte[] what, int partBytes = 1 << 20, string id = "20270615-0310")
    {
        var (key, kept, parts) = (RandomNumberGenerator.GetBytes(32), new Dictionary<string, byte[]>(StringComparer.Ordinal), new List<SealedPart>());
        await using var sealing = new SealingStream(id, key, partBytes, (n, body, _) =>
        {
            kept[$"part-{n}"] = body.ToArray();
            parts.Add(new SealedPart($"part-{n}", body.Length, Convert.ToHexStringLower(SHA256.HashData(body.Span))));
            return Task.CompletedTask;
        });
        // (in pieces of no particular size, as they come)
        for (var at = 0; at < what.Length;)
        {
            var n = Math.Min(what.Length - at, 1 + (int)((at * 7919L) % 300_000));
            await sealing.WriteAsync(what.AsMemory(at, n));
            at += n;
        }
        await sealing.FinishAsync(default);
        return (new SealedAbout(1, id, DateTimeOffset.UnixEpoch, "a", "b", 1, 1, Seal.Size, [Seal.Lock("owner", Owner.ExportSubjectPublicKeyInfoPem(), key), Seal.Lock("check", Check.ExportSubjectPublicKeyInfoPem(), key)], parts), kept);
    }

    private static async Task<byte[]> OpenAsync(SealedAbout about, Dictionary<string, byte[]> kept, RSA? with = null)
    {
        var key = Seal.Open(about, (with ?? Owner).ExportPkcs8PrivateKeyPem(), null) ?? throw new InvalidOperationException("It isn't locked to that key.");
        await using var opening = new OpeningStream(about, key, (p, _) => Task.FromResult(kept[p.Name]));
        using var all = new MemoryStream();
        await opening.CopyToAsync(all);
        return all.ToArray();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(Seal.Size - 1)]
    [InlineData(Seal.Size)]
    [InlineData(Seal.Size + 1)]
    [InlineData((3 * Seal.Size) + 12345)]
    public async Task ItComesOutAsItWentIn(int size)
    {
        var what = RandomNumberGenerator.GetBytes(size);
        var (about, kept) = await SealAsync(what);
        Assert.Equal(what, await OpenAsync(about, kept));
        Assert.Equal(what, await OpenAsync(about, kept, Check));
        // (what's said of it goes out and comes back the same)
        Assert.Equal(about.Json(), SealedAbout.From(about.Json())!.Json());
        Assert.Equal(size + (16 * Math.Max(1, (size + Seal.Size - 1) / Seal.Size)), about.Bytes);
    }

    [Fact]
    public async Task NothingOfItCanBeChangedMovedLeftOutOrCutShort()
    {
        var what = RandomNumberGenerator.GetBytes((4 * Seal.Size) + 99);
        var (about, kept) = await SealAsync(what, Seal.Size / 2);
        Assert.Equal(5, about.Parts.Count);

        // a part that isn't as it was sent, by its own sum; and one whose sum was changed to match it, by its seal
        var spoilt = kept.ToDictionary((x) => x.Key, (x) => (byte[])x.Value.Clone(), StringComparer.Ordinal);
        spoilt["part-2"][77] ^= 1;
        Assert.Contains("\"part-2\" isn't as it was", (await Assert.ThrowsAsync<InvalidDataException>(() => OpenAsync(about, spoilt))).Message, StringComparison.Ordinal);
        SealedAbout Summed(params int[] order) => about with { Parts = [.. order.Select((i) => about.Parts[i] with { Sha256 = Convert.ToHexStringLower(SHA256.HashData(spoilt[about.Parts[i].Name])) })] };
        Assert.Contains("piece 2", (await Assert.ThrowsAsync<InvalidDataException>(() => OpenAsync(Summed(0, 1, 2, 3, 4), spoilt))).Message, StringComparison.Ordinal);
        spoilt["part-2"][77] ^= 1;

        // two the other way round, one left out, the end cut off, and another copy's
        await Assert.ThrowsAsync<InvalidDataException>(() => OpenAsync(Summed(0, 2, 1, 3, 4), spoilt));
        await Assert.ThrowsAsync<InvalidDataException>(() => OpenAsync(Summed(0, 2, 3, 4), spoilt));
        await Assert.ThrowsAsync<InvalidDataException>(() => OpenAsync(Summed(0, 1, 2, 3), spoilt));
        await Assert.ThrowsAsync<InvalidDataException>(() => OpenAsync(Summed(0, 1, 2, 3, 4) with { Id = "20270616-0310" }, spoilt));
        Assert.Equal(what, await OpenAsync(Summed(0, 1, 2, 3, 4), spoilt));
    }

    [Fact]
    public async Task OnlyAKeyItWasLockedToOpensIt()
    {
        var (about, _) = await SealAsync([1, 2, 3]);
        using var other = RSA.Create(3072);
        Assert.Null(Seal.Open(about, other.ExportPkcs8PrivateKeyPem(), null));
        // (a person's own is kept with a passphrase, as openssl writes it)
        var kept = Owner.ExportEncryptedPkcs8PrivateKeyPem("only she knows it", new PbeParameters(PbeEncryptionAlgorithm.Aes256Cbc, HashAlgorithmName.SHA256, 2048));
        Assert.Equal(32, Seal.Open(about, kept, "only she knows it")!.Length);
        Assert.ThrowsAny<CryptographicException>(() => Seal.Open(about, kept, "somebody else's guess"));
        using var small = RSA.Create(2048);
        Assert.Contains("3,072", Assert.Throws<CryptographicException>(() => Seal.Lock("owner", small.ExportSubjectPublicKeyInfoPem(), new byte[32])).Message, StringComparison.Ordinal);
    }
}

/// <summary>How another company's storage is asked, and what's made of what it says.</summary>
public sealed class ElsewhereTests
{
    /// <summary>Amazon's own worked example of a signature (its guide's "GET Object").</summary>
    [Fact]
    public void ItSignsAsAmazonsOwnExampleDoes()
    {
        // (the example's well-known made-up key, in two so that nothing takes it for a real one)
        var (id, secret) = ("AKIAIOSFODNN7" + "EXAMPLE", "wJalrXUtnFEMI/K7MDENG/" + "bPxRfiCYEXAMPLEKEY");
        var nothing = Convert.ToHexStringLower(SHA256.HashData([]));
        var headers = new SortedDictionary<string, string>(StringComparer.Ordinal) { ["host"] = "examplebucket.s3.amazonaws.com", ["range"] = "bytes=0-9", ["x-amz-content-sha256"] = nothing, ["x-amz-date"] = "20130524T000000Z" };
        Assert.EndsWith("SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
            Elsewhere.Authorization("GET", "/test.txt", "", headers, nothing, "20130524T000000Z", "20130524", "us-east-1", id, secret), StringComparison.Ordinal);
    }

    private sealed class Company(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public List<string> Asked { get; } = [];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Asked.Add($"{request.Method} {request.RequestUri!.PathAndQuery}");
            return Task.FromResult(answer(request));
        }
    }

    private static Elsewhere With(Company company) => new(new HttpClient(company), new ElsewhereOptions { Url = "https://kept.example", Bucket = "ours", KeyId = "id", Secret = "not-a-secret" });

    [Fact]
    public async Task ItListsAPageAtATimeAndSaysWhatsLocked()
    {
        var pages = 0;
        using var company = new Company((r) =>
        {
            if (r.Method == HttpMethod.Head)
            {
                var locked = new HttpResponseMessage(HttpStatusCode.OK);
                if (r.RequestUri!.AbsolutePath.EndsWith("/locked", StringComparison.Ordinal)) { locked.Headers.Add("x-amz-object-lock-mode", "COMPLIANCE"); locked.Headers.Add("x-amz-object-lock-retain-until-date", "2027-07-20T03:10:00.000Z"); }
                if (r.RequestUri!.AbsolutePath.EndsWith("/loose", StringComparison.Ordinal)) { locked.Headers.Add("x-amz-object-lock-mode", "GOVERNANCE"); locked.Headers.Add("x-amz-object-lock-retain-until-date", "2027-07-20T03:10:00.000Z"); }
                return locked;
            }
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent($"<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><IsTruncated>{(pages++ == 0 ? "true" : "false")}</IsTruncated><NextContinuationToken>a+b/c=</NextContinuationToken><Contents><Key>copies/{pages}/about.json</Key></Contents></ListBucketResult>"),
            };
        });
        var elsewhere = With(company);
        Assert.Equal(["copies/1/about.json", "copies/2/about.json"], await elsewhere.ListAsync("copies/", default));
        Assert.Equal(["GET /ours?list-type=2&prefix=copies%2F", "GET /ours?continuation-token=a%2Bb%2Fc%3D&list-type=2&prefix=copies%2F"], company.Asked);
        Assert.Equal(new DateTimeOffset(2027, 7, 20, 3, 10, 0, TimeSpan.Zero), await elsewhere.LockedUntilAsync("copies/locked", default));
        // (one that somebody with the right to can still delete isn't locked)
        Assert.Null(await elsewhere.LockedUntilAsync("copies/loose", default));
        Assert.Null(await elsewhere.LockedUntilAsync("copies/open", default));
        Assert.Equal("kept.example/ours", elsewhere.Where);
    }

    [Fact]
    public async Task WhatIsntThereIsNothingAndWhatItWontDoIsSaidInItsOwnWords()
    {
        using var company = new Company((r) => r.Method == HttpMethod.Get
            ? new HttpResponseMessage(HttpStatusCode.NotFound) { Content = new StringContent("<Error><Code>NoSuchKey</Code></Error>") }
            : new HttpResponseMessage(HttpStatusCode.Forbidden) { Content = new StringContent("<Error><Code>AccessDenied</Code></Error>") });
        var elsewhere = With(company);
        Assert.Null(await elsewhere.GetAsync("copies/x/about.json", default));
        var no = await Assert.ThrowsAsync<ElsewhereException>(() => elsewhere.PutAsync("copies/x/part-00001", new byte[] { 1 }, "application/octet-stream", default));
        Assert.Equal("kept.example answered 403 to PUT copies/x/part-00001: AccessDenied", no.Message);
        // (it isn't asked again for something it's said no to)
        Assert.Equal(2, company.Asked.Count);
    }
}

/// <summary>What one that's been put back is held to.</summary>
public sealed class BackupJobTests
{
    private static JsonObject Look(long bids, string newest = "2027-06-15T03:09:41+00:00", int off = 0) => (JsonObject)JsonNode.Parse(
        $$"""{"members": 1200, "listings": 6000, "bids": {{bids}}, "sales": 900, "newest": "{{newest}}", "ledger": {"unbalanced": 0, "unposted": 0, "members_off": {{off}} } }""")!;

    private static readonly DateTimeOffset Taken = new(2027, 6, 15, 3, 10, 0, TimeSpan.Zero);

    [Fact]
    public void OneThatsWholeIsFineAndOneThatIsntSaysWhatsWrong()
    {
        Assert.Empty(BackupJob.Problems(Look(39_000), Look(40_000), Taken));
        Assert.Equal(["it has 20,000 bids, and there are 40,000 now"], BackupJob.Problems(Look(20_000), Look(40_000), Taken));
        // (it was called this morning's, and there's nothing in it since last week)
        Assert.Equal(["the newest thing in it is from 1:09:41 pm on 8 June (Brisbane time), long before it was taken"], BackupJob.Problems(Look(39_900, "2027-06-08T03:09:41+00:00"), Look(40_000), Taken));
        Assert.Equal(["its money doesn't add up"], BackupJob.Problems(Look(39_900, off: 1), Look(40_000), Taken));
        // (what's wrong with ours today is Site health's to say, not this one's)
        Assert.Empty(BackupJob.Problems(Look(39_900, off: 3), Look(40_000, off: 3), Taken));
    }
}

/// <summary>Everything in the database, sealed, and put back into one with nothing in it.</summary>
[Collection("database jobs")]
public sealed class SealedCopyTests
{
    private const string From = "tyrebiter_sealed_from", Back = "tyrebiter_sealed_back";
    private static readonly RSA Owner = RSA.Create(3072);

    /// <summary>One as production's is made, with the sample data in it, and enough that squashes down to nothing for it to be several pieces long.</summary>
    private static async Task FromAsync()
    {
        await GoneAsync(From);
        await GoneAsync(Back);
        await Migrator.RunAsync(MoveDatabases.Of(From), (_) => { });
        await MoveDatabases.RunAsync(From, await File.ReadAllTextAsync(Path.Combine(TestDatabase.RepoRoot, "supabase", "seed.sql")));
        await MoveDatabases.RunAsync(From, "insert into health_marks (key, at, value) select 'heavy ' || n, now(), jsonb_build_object('x', (select string_agg(md5(random()::text || n || i), '') from generate_series(1, 70000) i)) from generate_series(1, 3) n");
        // (one somebody made by hand, that no migration knows of)
        await MoveDatabases.RunAsync(From, "create table by_hand (id bigint generated always as identity, x text); insert into by_hand (x) select 'x' from generate_series(1, 50)");
        // (letters of more than one byte, a line's end and a tab, wherever a piece happens to end)
        await MoveDatabases.RunAsync(From, "update lots set take = repeat('Hé said \"ta\"\t– 日本 \\ naïve' || chr(10), 200) where id = (select min(id) from lots)");
    }

    private static async Task<(SealedAbout About, Dictionary<string, byte[]> Kept)> TakeAsync()
    {
        var kept = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        await using var from = SealedCopy.Open(MoveDatabases.Of(From));
        var about = await SealedCopy.TakeAsync(from, "20270615-0310", "a-release", [("owner", Owner.ExportSubjectPublicKeyInfoPem())], 1 << 20, (name, body, _) => { kept[name] = body.ToArray(); return Task.CompletedTask; }, default);
        return (about, kept);
    }

    private static async Task<SealedLoaded> LoadAsync(SealedAbout about, Dictionary<string, byte[]> kept, string into, List<string> said)
    {
        await using var opened = new OpeningStream(about, Seal.Open(about, Owner.ExportPkcs8PrivateKeyPem(), null)!, (p, _) => Task.FromResult(kept[p.Name]));
        return await SealedCopy.LoadAsync(opened, MoveDatabases.Of(into), said.Add, default);
    }

    private static Task<object?> GoneAsync(string name) => MoveDatabases.RunAsync("postgres", $"drop database if exists {name} with (force)");

    [Fact]
    public async Task EverythingComesBackAsItWas()
    {
        await FromAsync();
        var (about, kept) = await TakeAsync();
        Assert.True(about.Bytes > 3 * Seal.Size, $"{about.Bytes} bytes");
        Assert.Equal("about.json", kept.Keys.Last());
        Assert.Equal((Migrator.All[^1].Version, "a-release"), (about.Newest, about.Release));

        var said = new List<string>();
        var loaded = await LoadAsync(about, kept, Back, said);
        Assert.Equal((about.Tables - 1, about.Rows - 50), (loaded.Tables, loaded.Rows));
        Assert.Contains("public.by_hand: no migration made it, so it isn't put back.", said);
        foreach (var x in (string[])["select count(*) || ' ' || sum(hashtextextended(l::text, 0)) from lots l", "select count(*) || ' ' || coalesce(sum(hashtextextended(b::text, 0)), 0) from bids b",
            "select string_agg(id || ' ' || encrypted_password, ',' order by id) from auth.users", "select string_agg(schemaname || '.' || sequencename || '=' || coalesce(last_value, 0), ',' order by schemaname, sequencename) from pg_sequences where schemaname in ('public', 'signin') and sequencename not like 'by_hand%'", "select count(*)::text from supabase_migrations.schema_migrations"])
            Assert.Equal(await MoveDatabases.RunAsync(From, x), await MoveDatabases.RunAsync(Back, x));
        // (it's one that works: what looks after itself does, and nothing that only the server does is open to anybody)
        await MoveDatabases.RunAsync(Back, "update lots set subtitle = 'Changed' where id = (select min(id) from lots)");
        Assert.Equal(false, await MoveDatabases.RunAsync(Back, "select has_function_privilege('authenticated', 'city_take_over(jsonb)', 'execute')"));

        // never put over one that's there
        Assert.Contains("nothing was changed", (await Assert.ThrowsAsync<DatabaseJobException>(() => LoadAsync(about, kept, Back, said))).Message, StringComparison.Ordinal);

        // ---- and none of one that isn't whole is kept
        await GoneAsync(Back);
        var last = about.Parts[^1].Name;
        kept[last] = kept[last][..^40];
        await Assert.ThrowsAsync<InvalidDataException>(() => LoadAsync(about with { Parts = [.. about.Parts.SkipLast(1), about.Parts[^1] with { Bytes = kept[last].Length, Sha256 = Convert.ToHexStringLower(SHA256.HashData(kept[last])) }] }, kept, Back, []));
        Assert.Equal(0L, await MoveDatabases.RunAsync(Back, "select count(*) from profiles"));
        await GoneAsync(Back);
        await GoneAsync(From);
    }
}
