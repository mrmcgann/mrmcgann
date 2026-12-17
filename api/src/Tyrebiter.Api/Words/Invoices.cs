using System.Text.Json.Nodes;

namespace Tyrebiter.Api.Wording;

/// <summary>
/// The marketplace's tax invoices (listingFeeInvoice and storeInvoice in src/lib/paper.ts), page by page from the
/// database's rows: the listing fee a seller paid (or an upgrade), and a month of a business's store.
/// </summary>
public static class Invoices
{
    // a value as the website reads it: a string, or nothing for null and ""
    private static string? Str(JsonNode? n) => n is null ? null : Js.String(n) is { Length: > 0 } s ? s : null;

    private static string FullName(JsonObject? who) =>
        Js.Trim($"{(Js.Truthy(who?["first_name"]) ? Js.String(who!["first_name"]) : "")} {(Js.Truthy(who?["last_name"]) ? Js.String(who!["last_name"]) : "")}");

    // the top of a tax invoice: its number and date, then who it's billed to beside what it's for (a long title wraps
    // inside its column rather than running off the page)
    private static void Top(Paper p, string reference, string? issued, IEnumerable<string?> left, IEnumerable<string?> right)
    {
        p.Text("Tax invoice", 50, 26, bold: true);
        p.Line(26);
        p.Text($"Invoice {reference}", 50, 11, bold: true);
        p.Text($"Issued {Paper.Day(issued)}", 0, 10, right: 545);
        p.Line(24);
        p.Text("Billed to", 50, 9, colour: Paper.Muted);
        p.Text("Service", 300, 9, colour: Paper.Muted);
        p.Line(14);
        var l = Paper.ColumnLines(left, 240);
        var r = Paper.ColumnLines(right, 245);
        for (var k = 0; k < Math.Max(l.Count, r.Count); k++)
        {
            if (k < l.Count) p.Text(l[k], 50, 10);
            if (k < r.Count) p.Text(r[k], 300, 10);
            p.Line(14);
        }
        p.Line(14);
        p.Rule();
    }

    private static string Ref(string prefix, JsonNode? id) => $"{prefix}-{Js.String(id).PadLeft(5, '0')}";

    /// <summary>listingFeeInvoice(): a seller's listing fee (listing_fees with its lot as "lots"); earlier fees make it an upgrade.</summary>
    public static (Paper Paper, string Filename) ListingFee(JsonObject f, JsonObject? who, long earlier, PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(f);
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        var lot = f["lots"] as JsonObject;
        var reference = Ref("LF", f["id"]);
        var place = string.Join(", ", new[] { Str(lot?["suburb"]), Str(lot?["state"]) }.Where((x) => x is not null));
        Top(p, reference, Str(f["paid_at"]),
            [Str(who?["company_name"]), FullName(who), Str(who?["abn"]) is { } abn ? $"ABN {abn}" : null, Str(who?["email"])],
            ["Listing on Tyrebiter", Str(lot?["title"]), $"Listing #{Js.String(f["lot_id"])}{(place.Length > 0 ? $", {place}" : "")}"]);
        // what it bought (migration 47): the package and extras; a later payment is an upgrade
        p.Row(Js.Truthy(f["plan"]) ? $"{(earlier != 0 ? "Listing upgrade to" : "Listing:")} {Plans.Name(f["plan"])}" : "Listing fee: one listing (one auction, with Buy Now and offers)",
            Paper.Aud(Js.Number(f["amount"])));
        p.Rule();
        p.Row("Total (AUD, includes GST)", Paper.Aud(Js.Number(f["amount"])), bold: true);
        p.Row("GST included", Paper.Aud(Js.Number(f["gst"])));
        p.Line(10);
        p.Row("Status", Js.String(f["status"]) == "refunded" ? $"REFUNDED {Paper.Day(Str(f["refunded_at"]))}" : $"PAID {Paper.Day(Str(f["paid_at"]))}", bold: true);
        p.Line(10);
        p.Rule();
        p.Wrap($"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: listing the seller's item on the Tyrebiter marketplace. Tyrebiter doesn't sell the item or act for the seller, and the buyer pays the seller directly.", 50, 495, 8);
        return (p, $"Tyrebiter-{reference}.pdf");
    }

    /// <summary>storeInvoice(): a month of a business's store (store_payments with its store as "stores"), and its setup with the first.</summary>
    public static (Paper Paper, string Filename) Store(JsonObject pay, JsonObject? who, PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(pay);
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        var st = pay["stores"] as JsonObject;
        var amount = Js.Number(pay["amount"]);
        var reference = Ref("ST", pay["id"]);
        var abn = Str(who?["abn"]) ?? Str(st?["abn"]);
        Top(p, reference, Str(pay["paid_at"]),
            [Str(who?["company_name"]), FullName(who), abn is not null ? $"ABN {abn}" : null, Str(who?["email"])],
            ["Store page on Tyrebiter", Str(st?["name"]), Str(st?["slug"]) is { } slug ? $"tyrebiter.com.au/stores/{slug}" : null,
                Str(pay["period_start"]) is { } start && Str(pay["period_end"]) is { } end ? $"{Paper.Day(start)} to {Paper.Day(end)}" : null]);
        var setup = Js.Number(pay["setup"]) is var s && !double.IsNaN(s) ? s : 0;
        if (setup > 0) p.Row("Store setup (once)", Paper.Aud(setup));
        p.Row("Store page: one month", Paper.Aud(amount - setup));
        p.Rule();
        p.Row("Total (AUD, includes GST)", Paper.Aud(amount), bold: true);
        p.Row("GST included", Paper.Aud(Js.Number(pay["gst"])));
        p.Line(10);
        p.Row("Status", Js.String(pay["status"]) == "refunded" ? "REFUNDED" : $"PAID {Paper.Day(Str(pay["paid_at"]))}", bold: true);
        p.Line(10);
        p.Rule();
        p.Wrap($"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: a branded store page on the Tyrebiter marketplace, by the month. Listings in the store pay their own listing fees. Tyrebiter doesn't sell the business's items or act for it.", 50, 495, 8);
        return (p, $"Tyrebiter-{reference}.pdf");
    }
}
