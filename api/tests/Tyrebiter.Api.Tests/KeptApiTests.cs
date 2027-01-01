using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;

namespace Tyrebiter.Api.Tests;

/// <summary>
/// What we keep is no use to a thief (migration 183; Security/Vault.cs, Security/KeptDesk.cs; build 29): an account number's sealed to whose
/// it is, opened for whoever has to pay it and nobody else, and one that's been moved or changed in the database alone opens for no one; what
/// was there in plain is sealed by the clock, and again when the key changes; and it's worn down once it's done with. Passwords and our team's
/// own asking are with the sign-in's (OwnSignInTests); the database's own rules, with its test.
/// </summary>
[Collection("api")]
public sealed class KeptApiTests(ApiFactory api)
{
    private sealed class Env(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "Tyrebiter.Api";
        public string ContentRootPath { get; set; } = "/";
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } = null!;
    }

    private static string NewKey() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    private static Vault Made(string key, string old = "", string env = "Production", bool test = false) =>
        new(Options.Create(new VaultOptions { Key = key, Old = old }), new Env(env), Options.Create(new SiteOptions { TestMode = test }));

    private Vault Ours => api.Services.GetRequiredService<Vault>();

    private async Task<Guid> MemberAsync(string who)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, $"{who}.{id.ToString("N")[..8]}@example.com");
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Kay', last_name = 'Kept', terms_version = (select value->>'buyer_version' from settings where key = 'terms') where id = $1
            """, id);
        return id;
    }

    private static async Task<JsonObject> Json(HttpResponseMessage r) => JsonNode.Parse(await r.Content.ReadAsStringAsync())!.AsObject();

    private async Task BankAsync(Guid seller, string account, string? payid = null, string bsb = "062-000") => await api.Database.RunAsync("""
        insert into seller_bank (seller_id, account_name, bsb, account_number, payid) values ($1, 'Kay Kept', $2, $3, $4)
          on conflict (seller_id) do update set bsb = excluded.bsb, account_number = excluded.account_number, payid = excluded.payid
        """, seller, bsb, account, payid);

    private async Task<(Guid Seller, Guid Buyer, Guid Invoice)> SaleAsync()
    {
        var (seller, buyer) = (await MemberAsync("seller"), await MemberAsync("buyer"));
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (title, category, collect_from, status, seller_id, state, method, pay_methods, ends_at) values ('Kept tow bar', 'car-parts', 'seller', 'sold', $1, 'QLD', 'auction', '{bank}', now()) returning id
            """, seller))!;
        var invoice = (Guid)(await api.Database.RunAsync("""
            insert into invoices (lot_id, buyer_id, sold_via, price, premium, gst, admin_fee, subtotal, mode, card_amount, surcharge, balance_due, total, status, pay_method, due_at)
            values ($1, $2, 'auction', 100, 0, 0, 0, 100, 'card', 0, 0, 100, 100, 'deposit_paid', 'direct', now() + interval '2 days') returning id
            """, lot, buyer))!;
        return (seller, buyer, invoice);
    }

    private async Task<JsonObject?> PayAsync(Guid buyer, Guid invoice) =>
        (await Json(await api.MemberClient(buyer).GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative))))["contacts"]?["pay"] as JsonObject;

    [Fact]
    public async Task OnlyWhoeverHasToPayASellerSeesTheirAccount()
    {
        var (seller, buyer, invoice) = await SaleAsync();
        await BankAsync(seller, Ours.KeepAccount(Vault.Sellers, seller, "062-000", "12345678"), Ours.KeepPayId(seller, "kay@example.com"));

        var pay = await PayAsync(buyer, invoice);
        Assert.Equal(("12345678", "kay@example.com", "062-000"), ((string?)pay!["account_number"], (string?)pay["payid"], (string?)pay["bsb"]));
        // the seller's own side of it, and anybody else's, have none
        var mine = await (await api.MemberClient(seller).GetAsync(new Uri("/api/seller/listings", UriKind.Relative))).Content.ReadAsStringAsync();
        Assert.DoesNotContain("12345678", mine, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await api.MemberClient(await MemberAsync("other")).GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative))).StatusCode);

        // once it's paid, nobody has to pay it
        await api.Database.RunAsync("update invoices set status = 'paid', balance_paid_at = now() where id = $1", invoice);
        Assert.DoesNotContain("12345678", await (await api.MemberClient(buyer).GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative))).Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    /// <summary>Somebody who can write to the database, and hasn't the key, can't send a buyer's money anywhere.</summary>
    [Fact]
    public async Task AnAccountPutThereWithoutTheKeyIsNeverShownToABuyer()
    {
        var (seller, buyer, invoice) = await SaleAsync();
        var thief = await MemberAsync("thief");
        ErrorReports.Attach(api.Services); // (another test's host may have been the last to say it's where faults go)
        // the thief's own account, sealed by us for them, put in the seller's row
        await BankAsync(seller, Ours.KeepAccount(Vault.Sellers, thief, "082-001", "99999999"), null, "082-001");
        var res = await api.MemberClient(buyer).GetAsync(new Uri($"/api/purchases/{invoice}", UriKind.Relative));
        var body = await res.Content.ReadAsStringAsync();
        Assert.DoesNotContain("99999999", body, StringComparison.Ordinal);
        var pay = JsonNode.Parse(body)!["contacts"]!["pay"]!;
        Assert.True((bool)pay["gone"]!);
        Assert.Equal(("", "", ""), ((string?)pay["account_number"], (string?)pay["bsb"], (string?)pay["account_name"]));
        // and we hear of it (after the answer's gone)
        var told = false;
        for (var i = 0; i < 50 && !told; i++)
        {
            told = (long)(await api.Database.RunAsync("select count(*) from app_errors where name = 'SealedAccount' and last_seen > now() - interval '1 minute'"))! > 0;
            if (!told) await Task.Delay(100);
        }
        Assert.True(told);
    }

    [Fact]
    public async Task WhatWasThereInPlainIsSealedByTheClockAndNobodysToldItChanged()
    {
        var (seller, buyer, invoice) = await SaleAsync();
        await BankAsync(seller, "12345678", "kay@example.com");
        await api.Database.RunAsync("update seller_bank set changed_at = now() - interval '9 days' where seller_id = $1", seller);
        await api.Database.RunAsync("update profiles set dob = '1980-02-03' where id = $1", seller);
        var desk = api.Services.GetRequiredService<KeptDesk>();
        while (await desk.SealAsync(() => 1_000_000) > 0)
        {
            // (whatever else the other tests left in plain, a few hundred at a time)
        }
        var kept = (string)(await api.Database.RunAsync("select account_number || '|' || payid || '|' || (changed_at < now() - interval '8 days')::text from seller_bank where seller_id = $1", seller))!;
        Assert.Matches(@"^s:[0-9a-f]{32}:[0-9a-f]{8}[.][A-Za-z0-9_-]+:678\|s:[0-9a-f]{32}:[0-9a-f]{8}[.][A-Za-z0-9_-]+:\|true$", kept);
        Assert.Equal("12345678", (string?)(await PayAsync(buyer, invoice))!["account_number"]);
        Assert.Equal(0L, await api.Database.RunAsync("select count(*) from notifications where user_id = $1 and title like 'Check before you pay%'", buyer));
        // and a date of birth is a mark that only says whether the same one's given again
        Assert.Equal($"|{Ours.Birthday(seller, "1980-02-03")}", await api.Database.RunAsync("select coalesce(dob::text, '') || '|' || mark from profiles p join member_ages a on a.user_id = p.id where p.id = $1", seller));
    }

    [Fact]
    public async Task ANewKeyOpensWhatTheOldOneSealedAndByTheMorningItsAllSealedWithTheNewOne()
    {
        var (first, second) = (NewKey(), NewKey());
        var (old, both) = (Made(first), Made($"{second} {first}"));
        var seller = await MemberAsync("moved");
        var kept = old.KeepAccount(Vault.Sellers, seller, "062-000", "0012345");
        Assert.Equal("0012345", both.Account(Vault.Sellers, seller, kept));
        Assert.False(both.IsSealedNow(kept));
        // the same account has the same mark whichever sealed it (its noughts at the front don't count), and the database is told the same
        Assert.Equal(old.AccountMark("062000", "12345"), both.AccountMark("062-000", "0012345"));
        Assert.Equal(old.ForTheDatabase, both.ForTheDatabase);

        await BankAsync(seller, kept, old.KeepPayId(seller, "moved@example.com"));
        var desk = new KeptDesk(api.Services.GetRequiredService<Db>(), both);
        await desk.SealAsync(() => 1_000_000, again: true);
        var now = (string)(await api.Database.RunAsync("select account_number from seller_bank where seller_id = $1", seller))!;
        Assert.True(both.IsSealedNow(now));
        Assert.Equal("0012345", Made(second).Account(Vault.Sellers, seller, now));
        Assert.Equal("moved@example.com", Made(second).PayId(seller, (string)(await api.Database.RunAsync("select payid from seller_bank where seller_id = $1", seller))!));
        Assert.Null(old.Account(Vault.Sellers, seller, now));
        // (and back to the one the rest of these tests use)
        await BankAsync(seller, "12345678");
    }

    [Fact]
    public void TheVaultOpensNothingThatIsntExactlyWhatItSealed()
    {
        var vault = Made(NewKey());
        var (me, you) = (Guid.NewGuid(), Guid.NewGuid());
        var kept = vault.KeepAccount(Vault.Sellers, me, "062-000", "12345678");
        Assert.Equal("12345678", vault.Account(Vault.Sellers, me, kept));
        Assert.Null(vault.Account(Vault.Sellers, you, kept));
        Assert.Null(vault.Account(Vault.CashOuts, me, kept));
        Assert.Null(Made(NewKey()).Account(Vault.Sellers, me, kept));
        // every letter of it counts
        var at = kept.IndexOf('.', StringComparison.Ordinal) + 20;
        Assert.Null(vault.Account(Vault.Sellers, me, kept[..at] + (kept[at] == 'A' ? 'B' : 'A') + kept[(at + 1)..]));
        // never the same twice, though the mark is; and nothing of it shows but its last three digits
        var again = vault.KeepAccount(Vault.Sellers, me, "062-000", "12345678");
        Assert.NotEqual(kept, again);
        Assert.Equal(kept.Split(':')[1], again.Split(':')[1]);
        Assert.EndsWith(":678", kept, StringComparison.Ordinal);
        // one that's been worn down has nothing to open, and one that was never sealed is as it is
        Assert.Null(vault.Account(Vault.CashOuts, me, $"x:{kept.Split(':')[1]}::678"));
        Assert.Equal("12345678", vault.Account(Vault.Sellers, me, "12345678"));
        // two people born the same day have different marks
        Assert.NotEqual(vault.Birthday(me, "1980-02-03"), vault.Birthday(you, "1980-02-03"));
        Assert.Equal(vault.Birthday(me, "1980-02-03"), vault.Birthday(me, "1980-02-03"));
    }

    [Fact]
    public void ThereIsNoKeyUnlessOneIsGiven()
    {
        // (never one written in the code: in production nothing's sealed, or opened, without Secret Manager's)
        var none = Made("");
        Assert.False(none.Ready);
        Assert.Equal("", none.ForTheDatabase);
        Assert.Throws<InvalidOperationException>(() => none.KeepAccount(Vault.Sellers, Guid.NewGuid(), "062-000", "12345678"));
        Assert.False(Made("none").Ready);
        Assert.Throws<InvalidOperationException>(() => Made(Convert.ToBase64String(new byte[16])));
        Assert.Throws<InvalidOperationException>(() => Made("not a key"));
        Assert.True(Made("", env: "Development").Ready);
        Assert.True(Made("", test: true).Ready);
    }
}
