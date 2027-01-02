using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Tyrebiter.Api.Tests;

/// <summary>The marketplace's tax invoices as PDFs: each member's own only, as the website makes them.</summary>
[Collection("api")]
public sealed partial class PaperApiTests(ApiFactory api)
{
    private static int mobiles;

    private async Task<Guid> MemberAsync(string email, string? company = null)
    {
        var id = Guid.NewGuid();
        await api.Database.RunAsync("insert into auth.users (id, email) values ($1, $2)", id, email);
        await api.Database.RunAsync("""
            update profiles set details_done = true, first_name = 'Pat', last_name = 'Paper', mobile = $2, mobile_verified = true,
              company_name = $3::text, abn = case when $3::text is not null then '51824753556' end
            where id = $1
            """, id, $"0475{Interlocked.Increment(ref mobiles) + 800000:D6}", company);
        return id;
    }

    [GeneratedRegex(@"/Length (\d+) /Filter /FlateDecode >>\nstream\n")]
    private static partial Regex StreamHead();

    [GeneratedRegex("<([0-9A-F]*)> Tj")]
    private static partial Regex Shown();

    /// <summary>
    /// What a PDF of ours says, a piece at a time, after checking its frame: the header, each object where the table of
    /// them says it is, and the table where the end says it is.
    /// </summary>
    internal static List<string> PdfTexts(byte[] pdf)
    {
        var raw = Encoding.Latin1.GetString(pdf);
        Assert.StartsWith("%PDF-1.7\n", raw, StringComparison.Ordinal);
        Assert.EndsWith("%%EOF\n", raw, StringComparison.Ordinal);
        var xref = int.Parse(raw[(raw.LastIndexOf("startxref\n", StringComparison.Ordinal) + 10)..].Split('\n')[0], CultureInfo.InvariantCulture);
        Assert.StartsWith("xref\n", raw[xref..], StringComparison.Ordinal);
        var rows = raw[xref..].Split('\n');
        var count = int.Parse(rows[1].Split(' ')[1], CultureInfo.InvariantCulture);
        for (var k = 1; k < count; k++)
        {
            var at = int.Parse(rows[2 + k][..10], CultureInfo.InvariantCulture);
            Assert.StartsWith($"{k} 0 obj\n", raw[at..], StringComparison.Ordinal);
        }
        var texts = new List<string>();
        foreach (Match m in StreamHead().Matches(raw))
        {
            var start = m.Index + m.Length;
            using var z = new ZLibStream(new MemoryStream(pdf, start, int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)), CompressionMode.Decompress);
            using var plain = new MemoryStream();
            z.CopyTo(plain);
            foreach (Match t in Shown().Matches(Encoding.ASCII.GetString(plain.ToArray())))
                texts.Add(Words(t.Groups[1].Value));
        }
        return texts;
    }

    // (each is drawn with a space after it, so that two beside each other aren't read as one word)
    private static string Words(string hex)
    {
        Assert.EndsWith("20", hex, StringComparison.Ordinal);
        return new string([.. Convert.FromHexString(hex[..^2]).Select((b) => b switch { 0x96 => (char)0x2013, 0x97 => (char)0x2014, _ => (char)b })]);
    }

    [GeneratedRegex(@"/P <</MCID (\d+)>> BDC\nBT\n[^<]*<([0-9A-F]*)> Tj\nET\nEMC\n")]
    private static partial Regex Piece();

    [GeneratedRegex(@"/Pg (\d+) 0 R /MCID (\d+)")]
    private static partial Regex PieceOf();

    [GeneratedRegex(@"(\d+) 0 R")]
    private static partial Regex Reference();

    /// <summary>
    /// What somebody's screen reader reads out of one, in order: "H1 Tax invoice", "P Invoice LF-00001 Issued 1 January 2027"… It follows what the PDF says each
    /// piece is, and fails when one of them is nobody's, or two things'.
    /// </summary>
    internal static List<string> PdfReadOut(byte[] pdf)
    {
        var raw = Encoding.Latin1.GetString(pdf);
        int At(int n) => raw.IndexOf($"\n{n} 0 obj\n", StringComparison.Ordinal) + $"\n{n} 0 obj\n".Length;
        string Body(int n) => raw[At(n)..raw.IndexOf("\nendobj", At(n), StringComparison.Ordinal)];
        int To(string body, string key) => int.Parse(Regex.Match(body, $@"{Regex.Escape(key)} (\d+) 0 R").Groups[1].Value, CultureInfo.InvariantCulture);
        IEnumerable<int> List(string body, string key) => Reference().Matches(Regex.Match(body, $@"{Regex.Escape(key)} \[([^\]]*)\]").Groups[1].Value).Select((m) => int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture));
        var catalogue = Body(1);
        foreach (var said in (string[])["/Lang (en-AU)", "/MarkInfo << /Marked true >>", "/DisplayDocTitle true"]) Assert.Contains(said, catalogue, StringComparison.Ordinal);

        // each page's pieces
        var pieces = new Dictionary<(int Page, int Piece), string>();
        foreach (var page in List(Body(2), "/Kids"))
        {
            var drawing = raw.IndexOf($"\n{To(Body(page), "/Contents")} 0 obj\n", StringComparison.Ordinal);
            var head = StreamHead().Match(raw, drawing);
            using var z = new ZLibStream(new MemoryStream(pdf, head.Index + head.Length, int.Parse(head.Groups[1].Value, CultureInfo.InvariantCulture)), CompressionMode.Decompress);
            using var plain = new MemoryStream();
            z.CopyTo(plain);
            foreach (Match m in Piece().Matches(Encoding.ASCII.GetString(plain.ToArray()))) pieces.Add((page, int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)), Words(m.Groups[2].Value));
        }

        // and the headings and paragraphs they make
        int top = To(catalogue, "/StructTreeRoot"), document = To(Body(top), "/K");
        Assert.Contains("/S /Document", Body(document), StringComparison.Ordinal);
        var read = new List<string>();
        foreach (var part in List(Body(document), "/K"))
        {
            var body = Body(part);
            read.Add(Regex.Match(body, @"/S /(\w+)").Groups[1].Value + " " + string.Join(' ', PieceOf().Matches(body).Select((m) =>
            {
                var at = (int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture));
                Assert.True(pieces.Remove(at, out var words), $"{at} is in two things");
                return words!;
            })));
        }
        Assert.True(pieces.Count == 0, $"never read out: {string.Join(" | ", pieces.Values)}");
        return read;
    }

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (string?)JsonNode.Parse(await r.Content.ReadAsStringAsync())?["error"];

    [Fact]
    public async Task ASellerGetsTheTaxInvoiceForTheirOwnListingFee()
    {
        var seller = await MemberAsync($"paper.seller.{Guid.NewGuid():N}@example.com");
        var other = await MemberAsync($"paper.other.{Guid.NewGuid():N}@example.com");
        var lot = (long)(await api.Database.RunAsync("""
            insert into lots (status, title, category, state, suburb, seller_id) values ('draft', 'Paper Test Tinnie', 'boats', 'QLD', 'Cleveland', $1) returning id
            """, seller))!;
        var fee = (long)(await api.Database.RunAsync("""
            insert into listing_fees (lot_id, seller_id, amount, gst, plan, paid_at) values ($1, $2, 12.95, 1.18, '{"package":"standard","extras":["highlight"]}', '2026-12-31T14:30:00Z') returning id
            """, lot, seller))!;
        var upgrade = (long)(await api.Database.RunAsync("""
            insert into listing_fees (lot_id, seller_id, amount, gst, plan) values ($1, $2, 3.24, 0.29, '{"package":"premium","extras":[]}') returning id
            """, lot, seller))!;
        var credit = (long)(await api.Database.RunAsync("insert into listing_fees (lot_id, seller_id, kind, amount) values ($1, $2, 'credit', 0) returning id", lot, seller))!;

        var anonymous = await api.CreateClient().GetAsync(new Uri($"/api/listing-fee/{fee}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal("Log in first.", await ErrorOf(anonymous));
        // someone else's, nothing at all, a credit (no money changed hands), and an address that isn't a number
        foreach (var (who, path) in new[] { (other, $"{fee}"), (seller, "999999999"), (seller, $"{credit}"), (seller, "abc"), (seller, $"{fee}.5") })
        {
            var r = await api.MemberClient(who).GetAsync(new Uri($"/api/listing-fee/{path}", UriKind.Relative));
            Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
            Assert.Equal("Not found", await ErrorOf(r));
        }

        var client = api.MemberClient(seller);
        var paid = await client.GetAsync(new Uri($"/api/listing-fee/{fee}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, paid.StatusCode);
        Assert.Equal("application/pdf", paid.Content.Headers.ContentType?.MediaType);
        var reference = $"LF-{fee:D5}";
        Assert.Equal($"inline; filename=\"Tyrebiter-{reference}.pdf\"", paid.Content.Headers.ContentDisposition?.ToString());
        Assert.True(paid.Headers.CacheControl is { Private: true, NoStore: true });
        var file = await paid.Content.ReadAsByteArrayAsync();
        var texts = PdfTexts(file);
        // read out in order: who it's billed to, then what for, though they're beside each other on the page; and what each line comes to with its words
        var read = PdfReadOut(file);
        Assert.StartsWith("P Tyrebiter ", read[0], StringComparison.Ordinal);
        Assert.Equal(["H1 Tax invoice", $"P Invoice {reference} Issued 1 January 2027", $"P Billed to Pat Paper paper.seller", $"P Service Listing on Tyrebiter Paper Test Tinnie Listing #{lot}, Cleveland, QLD",
            "P Listing: Standard + Highlight $12.95", "P Total (AUD, includes GST) $12.95", "P GST included $1.18", "P Status PAID 1 January 2027"],
            read.Skip(3).Take(8).Select((x) => x.Split(".seller.")[0] + (x.Contains(".seller.", StringComparison.Ordinal) ? ".seller" : "")));
        foreach (var said in new[] { "Tax invoice", $"Invoice {reference}", "Issued 1 January 2027", "Pat Paper", "Listing on Tyrebiter", "Paper Test Tinnie",
            $"Listing #{lot}, Cleveland, QLD", "Listing: Standard + Highlight", "$12.95", "$1.18", "PAID 1 January 2027" })
            Assert.Contains(said, texts);
        Assert.Contains(texts, (t) => t.Contains("the buyer pays the seller directly", StringComparison.Ordinal));
        Assert.DoesNotContain(texts, (t) => t.Contains("vehicle", StringComparison.OrdinalIgnoreCase));

        // a later payment for the same listing is an upgrade; a refunded one says so
        Assert.Contains("Listing upgrade to Premium", PdfTexts(await client.GetByteArrayAsync(new Uri($"/api/listing-fee/{upgrade}", UriKind.Relative))));
        await api.Database.RunAsync("update listing_fees set status = 'refunded', refunded_at = '2027-01-05T00:00:00Z' where id = $1", fee);
        Assert.Contains("REFUNDED 5 January 2027", PdfTexts(await client.GetByteArrayAsync(new Uri($"/api/listing-fee/{fee}", UriKind.Relative))));
    }

    [Fact]
    public async Task ABusinessGetsTheTaxInvoiceForItsStore()
    {
        var owner = await MemberAsync($"paper.store.{Guid.NewGuid():N}@example.com", "Paper Test Haulage Pty Ltd");
        var other = await MemberAsync($"paper.nosy.{Guid.NewGuid():N}@example.com");
        var slug = $"paper-{Guid.NewGuid():N}"[..20];
        var store = (long)(await api.Database.RunAsync("insert into stores (owner_id, slug, name, status) values ($1, $2, 'Paper Test Store', 'active') returning id", owner, slug))!;
        var first = (long)(await api.Database.RunAsync("""
            insert into store_payments (store_id, amount, gst, setup, period_start, period_end, paid_at)
            values ($1, 431.20, 39.20, 359.70, '2026-12-11T02:00:00Z', '2027-01-11T02:00:00Z', '2026-12-11T02:00:00Z') returning id
            """, store))!;

        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri($"/api/stores/invoice/{first}", UriKind.Relative))).StatusCode);
        var nosy = await api.MemberClient(other).GetAsync(new Uri($"/api/stores/invoice/{first}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, nosy.StatusCode);
        Assert.Equal("Not found", await ErrorOf(nosy));

        var r = await api.MemberClient(owner).GetAsync(new Uri($"/api/stores/invoice/{first}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var reference = $"ST-{first:D5}";
        Assert.Equal($"inline; filename=\"Tyrebiter-{reference}.pdf\"", r.Content.Headers.ContentDisposition?.ToString());
        var texts = PdfTexts(await r.Content.ReadAsByteArrayAsync());
        foreach (var said in new[] { $"Invoice {reference}", "Paper Test Haulage Pty Ltd", "ABN 51824753556", "Store page on Tyrebiter", "Paper Test Store",
            $"tyrebiter.com.au/stores/{slug}", "11 December 2026 to 11 January 2027", "Store setup (once)", "$359.70", "Store page: one month", "$71.50", "$431.20", "$39.20",
            "PAID 11 December 2026" })
            Assert.Contains(said, texts);
        Assert.DoesNotContain(texts, (t) => t.Contains("vehicle", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task AMemberGetsAGstReceiptForEachMonthOfFees()
    {
        var member = await MemberAsync($"paper.gst.{Guid.NewGuid():N}@example.com", "Paper Test Parts Pty Ltd");
        var other = await MemberAsync($"paper.gst.other.{Guid.NewGuid():N}@example.com");
        const string Last = "(date_trunc('month', now() at time zone 'Australia/Brisbane') - interval '10 days') at time zone 'Australia/Brisbane'";
        var month = (string)(await api.Database.RunAsync("select to_char(date_trunc('month', now() at time zone 'Australia/Brisbane') - interval '10 days', 'YYYY-MM')"))!;
        var reference = $"TU{Random.Shared.Next(1000000, 9999999)}";
        var lot = (long)(await api.Database.RunAsync("insert into lots (status, title, category, state, seller_id) values ('draft', 'Paper Test Tyres', 'car-parts', 'QLD', $1) returning id", member))!;
        await api.Database.RunAsync($"insert into balance_topups (user_id, amount, fee, total, method, status, reference, paid_at) values ($1, 50, 1.25, 51.25, 'card', 'paid', $2, {Last})", member, reference);
        await api.Database.RunAsync($"insert into balance_withdrawals (user_id, amount, fee, payout, account_name, bsb, account_number, status, paid_at) values ($1, 100, 4.10, 95.90, 'Pat Paper', '123456', '12345678', 'paid', {Last})", member);
        await api.Database.RunAsync($"insert into balance_entries (user_id, kind, amount, lot_id, note, created_at) values ($1, 'success_fee', -12.38, $2, 'Success fee: Paper Test Tyres', {Last})", member, lot);

        Assert.Equal(HttpStatusCode.Unauthorized, (await api.CreateClient().GetAsync(new Uri("/api/balance/gst-receipts", UriKind.Relative))).StatusCode);
        var list = JsonNode.Parse(await api.MemberClient(member).GetStringAsync(new Uri("/api/balance/gst-receipts", UriKind.Relative)))!.AsArray();
        Assert.Equal($"{month}|17.73|3", $"{list[0]!["month"]}|{list[0]!["total"]}|{list[0]!["lines"]}");

        var r = await api.MemberClient(member).GetAsync(new Uri($"/api/balance/gst-receipt?m={month}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("application/pdf", r.Content.Headers.ContentType?.MediaType);
        var number = $"GR-{month.Replace("-", "", StringComparison.Ordinal)}-{member.ToString("N")[..8].ToUpperInvariant()}";
        Assert.Equal($"inline; filename=\"Tyrebiter-{number}.pdf\"", r.Content.Headers.ContentDisposition?.ToString());
        var texts = PdfTexts(await r.Content.ReadAsByteArrayAsync());
        foreach (var said in new[] { "Tax invoice", $"GST receipt {number}", "Paper Test Parts Pty Ltd", "Tyrebiter marketplace fees", "$1.25", "$4.10", "$12.38", "$17.73", "$1.61" })
            Assert.Contains(said, texts);
        Assert.Contains(texts, (t) => t.EndsWith($": Top-up fee on $50.00 ({reference})", StringComparison.Ordinal));
        Assert.Contains(texts, (t) => t.EndsWith(": Cash-out fee on $100.00", StringComparison.Ordinal));
        Assert.Contains(texts, (t) => t.EndsWith($": Success fee: Paper Test Tyres (Listing #{lot})", StringComparison.Ordinal));

        // someone else's, this month (not over yet), and something that isn't a month
        var thisMonth = (string)(await api.Database.RunAsync("select to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM')"))!;
        foreach (var (who, m) in new[] { (other, month), (member, thisMonth), (member, "soon") })
        {
            var refused = await api.MemberClient(who).GetAsync(new Uri($"/api/balance/gst-receipt?m={m}", UriKind.Relative));
            Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
            Assert.Equal("Not found", await ErrorOf(refused));
        }
    }
}
