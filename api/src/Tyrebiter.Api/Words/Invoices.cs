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
    private static void Top(Paper p, string reference, string? issued, IEnumerable<string?> left, IEnumerable<string?> right,
        string title = "Tax invoice", string number = "Invoice", string? issuedLabel = null)
    {
        p.Text(title, 50, 26, bold: true, heading: 1);
        p.Line(26);
        p.Text($"{number} {reference}", 50, 11, bold: true);
        p.Text($"Issued {issuedLabel ?? Paper.Day(issued)}", 0, 10, right: 545);
        p.Line(24);
        int who = p.Part(), what = p.Part(); // (beside each other on the page, and read out one after the other)
        p.Text("Billed to", 50, 9, colour: Paper.Muted, part: who);
        p.Text("Service", 300, 9, colour: Paper.Muted, part: what);
        p.Line(14);
        var l = Paper.ColumnLines(left, 240);
        var r = Paper.ColumnLines(right, 245);
        for (var k = 0; k < Math.Max(l.Count, r.Count); k++)
        {
            if (k < l.Count) p.Text(l[k], 50, 10, part: who);
            if (k < r.Count) p.Text(r[k], 300, 10, part: what);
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
        // what it bought (migration 47): the package and extras; a later payment is an upgrade, or (migration 57) the same
        // package in a higher price band, after the seller raised the reserve or the Buy Now price
        p.Row(!Js.Truthy(f["plan"]) ? "Listing fee: one listing (one auction, with Buy Now and offers)"
            : f["plan"] is JsonObject plan && plan["raised"] is JsonValue raised && raised.GetValueKind() == System.Text.Json.JsonValueKind.True ? $"Listing: {Plans.Name(f["plan"])}, in a higher price band"
            : $"{(earlier != 0 ? "Listing upgrade to" : "Listing:")} {Plans.Name(f["plan"])}",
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
        // its plan (migration 75): a dealer package's level and number of listings, or the store on its own
        var tier = pay["plan"] is JsonValue pl && Dealers.IsTier(Js.String(pl)) ? Js.String(pl) : null;
        var limit = Js.NumberToString(Js.Number(pay["listing_limit"]) is var l && !double.IsNaN(l) ? l : 0);
        Top(p, reference, Str(pay["paid_at"]),
            [Str(who?["company_name"]), FullName(who), abn is not null ? $"ABN {abn}" : null, Str(who?["email"])],
            [tier is not null ? $"{Dealers.Name(tier)} dealer package on Tyrebiter" : "Store page on Tyrebiter", Str(st?["name"]),
                Str(st?["slug"]) is { } slug ? $"tyrebiter.com.au/stores/{slug}" : null,
                Str(pay["period_start"]) is { } start && Str(pay["period_end"]) is { } end ? $"{Paper.Day(start)} to {Paper.Day(end)}" : null]);
        var setup = Js.Number(pay["setup"]) is var s && !double.IsNaN(s) ? s : 0;
        if (setup > 0) p.Row("Store setup (once)", Paper.Aud(setup));
        p.Row(tier is not null ? $"{Dealers.Name(tier)} dealer package, {limit} listings: {(Js.Truthy(pay["part"]) ? "the rest of the month" : "one month")}" : "Store page: one month",
            Paper.Aud(amount - setup));
        p.Rule();
        p.Row("Total (AUD, includes GST)", Paper.Aud(amount), bold: true);
        p.Row("GST included", Paper.Aud(Js.Number(pay["gst"])));
        p.Line(10);
        p.Row("Status", Js.String(pay["status"]) == "refunded" ? "REFUNDED" : $"PAID {Paper.Day(Str(pay["paid_at"]))}", bold: true);
        p.Line(10);
        p.Rule();
        p.Wrap(tier is not null
            ? $"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: a dealer package on the Tyrebiter marketplace, by the month, with a branded store page. Up to {limit} listings at once list with no listing fee; any more pay their own. Tyrebiter doesn't sell the business's items or act for it."
            : $"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: a branded store page on the Tyrebiter marketplace, by the month. Listings in the store pay their own listing fees. Tyrebiter doesn't sell the business's items or act for it.", 50, 495, 8);
        return (p, $"Tyrebiter-{reference}.pdf");
    }

    /// <summary>serviceInvoice(): another background check, a vehicle history report, a courier or a dealer's boost (service_invoice_doc(), migrations 159, 162 and 165).</summary>
    public static (Paper Paper, string Filename) Service(JsonObject d, PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(d);
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        var who = d["who"] as JsonObject;
        string name = Js.String(d["name"]), reference = Js.String(d["ref"]);
        var refunded = (string?)d["status"] == "refunded";
        Top(p, reference, Str(d["paid_at"]), [Str(who?["company_name"]), FullName(who), Str(who?["abn"]) is { } abn ? $"ABN {abn}" : null, Str(who?["email"])],
            [name, Js.String(d["what"]), Js.Truthy(d["lot"]) ? $"Listing #{Js.String(d["lot"])}" : null]);
        p.Row($"{name}: {((string?)d["kind"] == "boost" ? Js.String(d["what"]) : "one")}", Paper.Aud(Js.Number(d["amount"])));
        p.Rule();
        p.Row("Total (AUD, includes GST)", Paper.Aud(Js.Number(d["amount"])), bold: true);
        p.Row("GST included", Paper.Aud(Js.Number(d["gst"])));
        p.Line(10);
        p.Row("Status", refunded ? $"REFUNDED {Paper.Day(Str(d["refunded_at"]))}" : $"PAID {Paper.Day(Str(d["paid_at"]))}", bold: true);
        p.Line(10);
        p.Rule();
        p.Wrap($"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: {(string?)d["kind"] switch
        {
            "courier" => "a courier booked for you, who picks it up and delivers it under their own conditions.",
            "courier_extra" => "what the courier charged on top of the booking, passed on as it was.",
            "boost" => "your listings placed before listings that aren't boosted, in the default search order, for 7 days. It isn't a promise of views, enquiries or sales.",
            _ => "what the national vehicle and police records, and the PPSR, said on the day they were read. It isn't an inspection, a certificate or a promise that nothing's wrong.",
        }}", 50, 495, 8);
        return (p, $"Tyrebiter-{reference}.pdf");
    }

    /// <summary>reportPaper(): a vehicle history report as a PDF (my_report(), migration 160): what it's for and when it was read, then
    /// each part in the page's own words.</summary>
    public static (Paper Paper, string Filename) Report(string reference, string what, string at, JsonObject content, PaperBusiness b, JsonObject? said = null)
    {
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        p.Text(VehicleReport.Title, 50, 24, bold: true, heading: 1);
        p.Line(24);
        var about = p.Part();
        foreach (var l in Paper.ColumnLines([what], 340, 12))
        {
            p.Text(l, 50, 12, part: about);
            p.Line(16);
        }
        p.Text($"Report {reference}  ·  Read on {Paper.Day(at)}", 50, 9, colour: Paper.Muted);
        p.Line(18);
        p.Rule();
        foreach (var s in VehicleReport.Sections(content, at, said))
        {
            p.Room(70);
            p.Text(s.Title, 50, 11, bold: true, colour: s.Look == "bad" ? Paper.Bad : s.Look == "note" ? Paper.Note : Paper.Ink, part: p.Part(), heading: 2);
            var says = p.Part();
            foreach (var l in Paper.ColumnLines([s.Says], 345, 10))
            {
                p.Text(l, 200, 10, part: says);
                p.Line(14);
            }
            foreach (var x in s.Rows)
            {
                List<string> lines = Paper.ColumnLines([x.Value], 345, 9), labels = Paper.ColumnLines([x.Label], 135, 9);
                var most = Math.Max(lines.Count, labels.Count);
                p.Room((most * 12) + 2);
                int label = p.Part(), value = p.Part();
                for (var k = 0; k < most; k++)
                {
                    if (k < labels.Count) p.Text(labels[k], 62, 9, colour: Paper.Muted, part: label);
                    if (k < lines.Count) p.Text(lines[k], 200, 9, part: value);
                    p.Line(12);
                }
            }
            foreach (var n in s.Notes)
            {
                var lines = Paper.ColumnLines([n], 345, 9);
                p.Room((lines.Count * 12) + 2);
                p.Line(2);
                var note = p.Part();
                foreach (var l in lines)
                {
                    p.Text(l, 200, 9, colour: Paper.Muted, part: note);
                    p.Line(12);
                }
            }
            p.Line(6);
            p.Rule();
        }
        p.Room(50);
        p.Wrap(VehicleReport.Foot(at), 50, 495, 8);
        p.Wrap($"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter.", 50, 495, 8);
        return (p, $"Tyrebiter-report-{reference}.pdf");
    }

    /// <summary>
    /// adjustmentNote(): a refund of a fee with a tax invoice of its own (fee_refund_note(), migration 142): everything the
    /// Adjustment Note Information Requirements Determination 2022 asks, the price before and after, and why.
    /// </summary>
    public static (Paper Paper, string Filename) AdjustmentNote(JsonObject n, PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(n);
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        var who = n["who"] as JsonObject;
        var store = n["store"] as JsonObject;
        double fee = Js.Number(n["fee"]), before = Js.Number(n["before"]), amount = Js.Number(n["amount"]), gst = Js.Number(n["gst"]), after = Js.Number(n["after"]);
        var abn = Str(who?["abn"]) ?? Str(store?["abn"]);
        var reference = Str(n["ref"]);
        var number = Js.String(n["number"]);
        Top(p, number, Str(n["issued"]),
            [Str(who?["company_name"]), FullName(who), abn is not null ? $"ABN {abn}" : null, Str(who?["email"])],
            [Js.String(n["what"]), reference is not null ? $"Tax invoice {reference}{(Str(n["fee_at"]) is { } at ? $" of {Paper.Day(at)}" : "")}" : null],
            title: "Adjustment note", number: "Adjustment note");
        p.Row(reference is not null ? $"Price on tax invoice {reference}" : "Price", Paper.Aud(fee));
        if (JsRound((fee - before) * 100) > 0) p.Row("Refunded before this note", Signed(-(fee - before)));
        p.Row("Refunded now", Signed(-amount));
        p.Rule();
        p.Row("Price now (AUD, includes GST)", Paper.Aud(after), bold: true);
        p.Line(6);
        p.Row("Decrease in the price (includes GST)", Paper.Aud(amount));
        p.Row("GST adjustment (decreasing)", Signed(-gst));
        p.Line(10);
        p.Rule();
        var why = Js.Trim(Js.String(n["why"]));
        p.Wrap($"Why: {why}{(why.Length > 0 && why[^1] is '.' or '!' or '?' ? "" : ".")}", 50, 495, 10, Paper.Ink);
        p.Wrap(Js.String(n["to"]) == "card" ? $"Refunded to the card it was paid with{(Str((n["card"] as JsonObject)?["last4"]) is { } last4 ? $", ending {last4}" : "")}." : "Refunded to the member's Tyrebiter balance.",
            50, 495, 10, Paper.Ink);
        p.Line(4);
        p.Rule();
        p.Wrap($"Issued by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: a decrease in the price of a taxable supply{(reference is not null ? $" on tax invoice {reference}" : "")} (a decreasing adjustment). The amounts include GST.", 50, 495, 8);
        return (p, $"Tyrebiter-{number}.pdf");
    }

    private static readonly string[] Months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    // Math.round(): halves go up (towards positive infinity), as JavaScript rounds
    private static double JsRound(double x) => Math.Floor(x + 0.5);

    /// <summary>gstMonthName(): "2026-12" as "December 2026".</summary>
    public static string MonthName(string month)
    {
        ArgumentNullException.ThrowIfNull(month);
        var parts = month.Split('-');
        var n = parts.Length > 1 ? Js.StringToNumber(parts[1]) - 1 : double.NaN;
        return n is >= 0 and <= 11 && n == Math.Floor(n) ? $"{Months[(int)n]} {parts[0]}" : month;
    }

    /// <summary>gstReceiptLine(): what a fee on a GST receipt was for.</summary>
    public static string ReceiptLine(JsonObject l)
    {
        ArgumentNullException.ThrowIfNull(l);
        var listing = $"{(Js.Truthy(l["title"]) ? Js.String(l["title"]) : "a listing")}{(Js.Truthy(l["lot_id"]) ? $" (Listing #{Js.String(l["lot_id"])})" : "")}";
        return (l["kind"] as JsonValue)?.GetValueKind() == System.Text.Json.JsonValueKind.String ? (string)l["kind"]! switch
        {
            "topup_fee" => $"Top-up fee on {ErrorWords.Money(Js.Number(l["base"]), true)}{(Js.Truthy(l["ref"]) ? $" ({Js.String(l["ref"])})" : "")}",
            "cashout_fee" => $"Cash-out fee on {ErrorWords.Money(Js.Number(l["base"]), true)}",
            "success_fee" => $"Success fee: {listing}",
            "success_refund" => $"Success fee refunded: {listing}",
            // a top-up's or withdrawal's fee given back (migration 142)
            "topup_fee_refund" => $"Top-up fee refunded, on {ErrorWords.Money(Js.Number(l["base"]), true)}{(Js.Truthy(l["ref"]) ? $" ({Js.String(l["ref"])})" : "")}",
            "cashout_fee_refund" => $"Cash-out fee refunded, on {ErrorWords.Money(Js.Number(l["base"]), true)}",
            _ => "Fee",
        } : "Fee";
    }

    // an amount that may be taken off: "-$44.55" rather than "$-44.55"
    private static string Signed(double n) => n < 0 ? $"-{Paper.Aud(-n)}" : Paper.Aud(n);

    // a line of a receipt: what it was for (wrapped, so a long title stays clear of the amount) and the amount
    private static void ItemRow(Paper p, string label, string value)
    {
        var lines = Paper.ColumnLines([label], 400);
        int what = p.Part(), much = p.Part();
        for (var k = 0; k < lines.Count; k++)
        {
            p.Text(lines[k], 50, 10, part: what);
            if (k == 0) p.Text(value, 0, 10, right: 545, part: much);
            p.Line(k == lines.Count - 1 ? 16 : 13);
        }
    }

    /// <summary>
    /// gstReceipt(): a member's GST receipt for a month (my_gst_receipt()), the fees charged that month that have no tax
    /// invoice of their own, issued the day after the month ends (an adjustment note when refunds outweigh the fees).
    /// </summary>
    public static (Paper Paper, string Filename) GstReceipt(JsonObject r, PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(r);
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        var who = r["who"] as JsonObject;
        var lines = (r["lines"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var cents = lines.Sum((l) => JsRound(Js.Number(l["amount"]) * 100));
        var month = Js.String(r["month"]);
        var dash = month.IndexOf('-', StringComparison.Ordinal);
        var id = Js.Truthy(who?["id"]) ? Js.String(who!["id"]) : "";
        id = id.Replace("-", "", StringComparison.Ordinal);
        var reference = $"GR-{(dash >= 0 ? month.Remove(dash, 1) : month)}-{id[..Math.Min(8, id.Length)].ToUpperInvariant()}";
        var parts = month.Split('-');
        var (y, m) = (Js.StringToNumber(parts[0]), parts.Length > 1 ? Js.StringToNumber(parts[1]) : double.NaN);
        Top(p, reference, null,
            [Str(who?["company_name"]), FullName(who), Str(who?["abn"]) is { } abn ? $"ABN {abn}" : null, Str(who?["email"])],
            ["Tyrebiter marketplace fees", MonthName(month)],
            cents < 0 ? "Adjustment note" : "Tax invoice", "GST receipt", $"1 {Months[(int)(m % 12)]} {Js.NumberToString(m == 12 ? y + 1 : y)}");
        foreach (var l in lines) ItemRow(p, $"{Paper.Day(Str(l["at"]))}: {ReceiptLine(l)}", Signed(Js.Number(l["amount"])));
        p.Rule();
        p.Row("Total (AUD, includes GST)", Signed(cents / 100), bold: true);
        p.Row("GST included", Signed(JsRound(cents / 11) / 100));
        p.Line(10);
        p.Rule();
        p.Wrap($"Supplied by {b.LegalName} (ABN {b.Abn}), trading as Tyrebiter: the fees for using the Tyrebiter marketplace in {MonthName(month)}. Listing fees, promotions and store payments have their own tax invoices.", 50, 495, 8);
        return (p, $"Tyrebiter-{reference}.pdf");
    }

    /// <summary>
    /// accountInvoice(): a business's monthly tax invoice (billing_invoice_doc(), migration 82), an adjustment note when
    /// credits outweigh the month: its charges and credits a line each, the total and its GST, its state, and (still owing)
    /// how it's taken and how to pay it by transfer. Runs onto more pages when it's long.
    /// </summary>
    public static (Paper Paper, string Filename) Account(JsonObject doc, JsonObject? bank, PaperBusiness b)
    {
        ArgumentNullException.ThrowIfNull(doc);
        ArgumentNullException.ThrowIfNull(b);
        var p = new Paper();
        p.Letterhead(b);
        var who = doc["billed_to"] as JsonObject;
        var total = Js.Number(doc["total"]);
        var gst = Js.Number(doc["gst"]);
        var reference = Billing.Number(doc["id"]);
        var month = MonthName(Str(doc["month"]) ?? "");
        Top(p, reference, null,
            [Str(who?["company_name"]), FullName(who), Str(who?["abn"]) is { } abn ? $"ABN {abn}" : null, Str(who?["email"])],
            [Billing.Invoice("service"), month],
            total < 0 ? Billing.Invoice("adjustment") : Billing.Invoice("invoice"), Billing.Invoice("number"), Billing.Date(Str(doc["issued_on"])));
        void Continued()
        {
            p.Text(Billing.Invoice("continued", ("number", reference)), 50, 9, colour: Paper.Muted);
            p.Line(20);
        }
        foreach (var l in (doc["lines"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if (p.Room(30)) Continued();
            ItemRow(p, $"{Paper.Day(Str(l["at"]))}: {Billing.ChargeLine(l)}", Signed(Js.Number(l["amount"])));
        }
        if (p.Room(150)) Continued();
        p.Rule();
        p.Row(Billing.Invoice("total"), Signed(total), bold: true);
        p.Row(Billing.Invoice("gst"), Signed(gst));
        p.Line(10);
        var status = Str(doc["status"]);
        var due = Billing.Date(Str(doc["due_on"]));
        p.Row(Billing.Invoice("status"), total < 0 ? Billing.Invoice("credit") : total == 0 ? Billing.Invoice("nothing")
            : status == "paid" ? Billing.Invoice("paid") : Billing.Invoice("due", ("day", due)), bold: true);
        p.Line(10);
        p.Rule();
        if (total > 0 && status != "paid")
        {
            if (Str(doc["pay_by"]) is { } payBy)
                p.Wrap(Billing.Invoice("take", ("method", Billing.MethodWords(payBy, Str(doc["brand"]), Str(doc["last4"]))), ("day", Billing.Date(Str(doc["due_on"]), true))), 50, 495, 9);
            if (Str(bank?["name"]) is { } name && Str(bank?["bsb"]) is { } bsb && Str(bank?["account"]) is { } account)
                p.Wrap(Billing.Invoice("transfer", ("bank", name), ("bsb", bsb), ("account", account), ("ref", reference)), 50, 495, 9);
            if (Str(bank?["payid"]) is { } payid) p.Wrap(Billing.Invoice("payid", ("payid", payid), ("ref", reference)), 50, 495, 9);
            p.Line(6);
        }
        p.Wrap(Billing.Invoice("supplied", ("legalName", b.LegalName), ("abn", b.Abn), ("month", month)), 50, 495, 8);
        return (p, $"Tyrebiter-{reference}.pdf");
    }
}
