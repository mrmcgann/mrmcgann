using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Wording;

namespace Tyrebiter.Api.Endpoints;

/// <summary>
/// The marketplace's tax invoices as PDFs (src/app/api/listing-fee/[id], src/app/api/stores/invoice/[id] and
/// src/app/api/balance/gst-receipt): a seller's listing fee, a month of a business's store, and a member's GST receipt
/// for a month's fees. Each member gets their own only: the database decides what they can see, as the caller, before
/// the invoice is made.
/// </summary>
public static class PaperEndpoints
{
    public static void MapPaperEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/listing-fee/{id}", ListingFee);
        app.MapGet("/api/stores/invoice/{id}", StoreInvoice);
        app.MapGet("/api/balance/gst-receipt", GstReceipt);
        app.MapGet("/api/account/invoicing/{id}", AccountInvoice);
        // refunds of our fees (migration 142): the member's list, and a refund's adjustment note
        app.MapGet("/api/refunds", Refunds).RequireRateLimiting("member");
        app.MapGet("/api/refunds/{id}/note", AdjustmentNote);
        // what's bought on its own (migrations 159 and 160): its tax invoice, and a vehicle history report with its certificate
        app.MapGet("/api/services/{id}/invoice", ServiceInvoice);
        app.MapGet("/api/reports/{id:guid}/pdf", ReportPdf);
        app.MapGet("/api/reports/{id:guid}/certificate", ReportCertificate);
    }

    /// <summary>
    /// GET /api/services/{id}/invoice: another background check's or a history report's tax invoice (service_invoice_doc(), as the
    /// caller: their own, or any for staff). One on a business's account is on that month's invoice.
    /// </summary>
    internal static async Task<IResult> ServiceInvoice(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site, Invoicing invoicing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key || JsonNode.Parse(await db.ScalarAsync(who, "select service_invoice_doc($1)::text", [key]) ?? "null") is not JsonObject doc)
            return Members.Fail(ServiceWords.Said("noInvoice"), 404);
        if (doc["account"] is { } charge && await OnAccountAsync(ctx, who, $"account:{Js.String(charge)}", db, site, invoicing) is { } monthly) return monthly;
        var (paper, filename) = Invoices.Service(doc, Business(site.Value));
        return Pdf(ctx, paper, filename);
    }

    /// <summary>GET /api/reports/{id}/pdf: a vehicle history report on paper (my_report(), its buyer's own only).</summary>
    internal static async Task<IResult> ReportPdf(HttpContext ctx, Guid id, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (JsonNode.Parse(await db.ScalarAsync(who, "select my_report($1)::text", [id]) ?? "null") is not JsonObject r || r["content"] is not JsonObject content)
            return Members.Fail(VehicleReport.Said("notFound"), 404);
        var (paper, filename) = Invoices.Report(Js.String(r["sale"]?["ref"]), Js.String(r["what"]), Js.String(r["at"]), content, Business(site.Value), r["said"] as JsonObject);
        return Pdf(ctx, paper, filename);
    }

    /// <summary>GET /api/reports/{id}/certificate: the PPSR's own search certificate that came with it, exactly as it was sent.</summary>
    internal static async Task<IResult> ReportCertificate(HttpContext ctx, Guid id, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (await db.ScalarAsync(who, "select encode(my_report_certificate($1), 'base64')", [id]) is not { Length: > 0 } file) return Members.Fail(VehicleReport.Said("noCertificate"), 404);
        ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"PPSR-certificate-{id.ToString("N")[..8]}.pdf\"";
        return Results.Bytes(Convert.FromBase64String(file), "application/pdf");
    }

    /// <summary>GET /api/refunds: the member's refunds of our fees, newest first (my_refunds()), each with where it's written down.</summary>
    internal static async Task<IResult> Refunds(HttpContext ctx, Db db)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        return Edge.Json($"{{\"refunds\":{await db.ScalarAsync(who, "select my_refunds()::text", [], ctx.RequestAborted) ?? "[]"}}}");
    }

    /// <summary>
    /// GET /api/refunds/{id}/note: a refund's adjustment note (migration 142: a listing fee or a store's month refunded to
    /// the card or the balance, once it's done), the member's own or any for staff (fee_refund_note(), as the caller).
    /// </summary>
    internal static async Task<IResult> AdjustmentNote(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key) return NotFound();
        var doc = JsonNode.Parse(await db.ScalarAsync(who, "select fee_refund_note($1)::text", [key]) ?? "null") as JsonObject;
        if (doc is null) return NotFound();
        var (paper, filename) = Invoices.AdjustmentNote(doc, Business(site.Value));
        return Pdf(ctx, paper, filename);
    }

    private static IResult NotFound() => Members.Fail("Not found", 404);

    // Number(id), as the website reads the address: only a whole number can be a row
    private static long? Key(string id) => Js.StringToNumber(id) is var n && double.IsFinite(n) && n == Math.Floor(n) && Math.Abs(n) < 9e15 ? (long)n : null;

    private static PaperBusiness Business(SiteOptions o) => new(o.LegalName, o.Abn, o.Address, o.Phone, o.SupportEmail);

    private static IResult Pdf(HttpContext ctx, Paper paper, string filename)
    {
        ctx.Response.Headers.ContentDisposition = $"inline; filename=\"{filename}\"";
        return Results.Bytes(PdfFile.Write(paper, Path.GetFileNameWithoutExtension(filename)), "application/pdf");
    }

    /// <summary>
    /// A business's monthly invoice (migration 82): billing_invoice_doc() as the caller (their own, or any for staff), on
    /// paper with our bank account for paying by transfer.
    /// </summary>
    internal static async Task<IResult> AccountInvoice(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site, Invoicing invoicing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key) return NotFound();
        return await MonthlyAsync(ctx, who, key, db, site, invoicing);
    }

    private static async Task<IResult> MonthlyAsync(HttpContext ctx, Caller who, long invoiceId, Db db, IOptions<SiteOptions> site, Invoicing invoicing)
    {
        JsonObject? doc;
        try
        {
            doc = JsonNode.Parse(await db.ScalarAsync(who, "select billing_invoice_doc($1)::text", [invoiceId]) ?? "null") as JsonObject;
        }
        catch (Npgsql.PostgresException)
        {
            return NotFound();
        }
        if (doc is null) return NotFound();
        var (paper, filename) = Invoices.Account(doc, invoicing.Bank(), Business(site.Value));
        return Pdf(ctx, paper, filename);
    }

    /// <summary>
    /// Something put on a business's account (a listing fee, a store's month): its tax invoice is the month's invoice, once
    /// it's issued; until then it's on the next one.
    /// </summary>
    private static async Task<IResult?> OnAccountAsync(HttpContext ctx, Caller who, string? marker, Db db, IOptions<SiteOptions> site, Invoicing invoicing)
    {
        if (marker is null || !marker.StartsWith("account:", StringComparison.Ordinal)) return null;
        var invoice = await db.ScalarAsync(Caller.Service, "select invoice_id::text from billing_charges where 'account:' || id = $1", [marker]);
        if (invoice is null) return Members.Fail(Wording.Billing.Said("notYet"), 409);
        return await MonthlyAsync(ctx, who, long.Parse(invoice, System.Globalization.CultureInfo.InvariantCulture), db, site, invoicing);
    }

    internal static async Task<IResult> ListingFee(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site, Invoicing invoicing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key || await db.ScalarAsync(who, "select id::text from listing_fees where id = $1", [key]) is null) return NotFound();
        if (await OnAccountAsync(ctx, who, await db.ScalarAsync(Caller.Service, "select stripe_payment_intent from listing_fees where id = $1", [key]), db, site, invoicing) is { } monthly)
            return monthly;
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'fee', to_jsonb(f) || jsonb_build_object('lots', (select jsonb_build_object('title', l.title, 'suburb', l.suburb, 'state', l.state) from lots l where l.id = f.lot_id)),
              'who', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'company_name', p.company_name, 'abn', p.abn)
                      from profiles p where p.id = f.seller_id),
              -- a later payment for the same listing is an upgrade
              'earlier', (select count(*) from listing_fees e where e.lot_id = f.lot_id and e.kind = 'fee' and e.id < f.id))::text
            from listing_fees f where f.id = $1
            """, [key]) ?? "null") as JsonObject;
        if (row?["fee"] is not JsonObject fee || Js.String(fee["kind"]) != "fee") return NotFound();
        var (paper, filename) = Invoices.ListingFee(fee, row["who"] as JsonObject, (long)Js.Number(row["earlier"]), Business(site.Value));
        return Pdf(ctx, paper, filename);
    }

    internal static async Task<IResult> StoreInvoice(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site, Invoicing invoicing)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key || await db.ScalarAsync(who, "select id::text from store_payments where id = $1", [key]) is null) return NotFound();
        if (await OnAccountAsync(ctx, who, await db.ScalarAsync(Caller.Service, "select stripe_invoice from store_payments where id = $1", [key]), db, site, invoicing) is { } monthly)
            return monthly;
        var row = JsonNode.Parse(await db.ScalarAsync(Caller.Service, """
            select jsonb_build_object(
              'pay', to_jsonb(sp) || jsonb_build_object('stores', (select jsonb_build_object('name', s.name, 'slug', s.slug, 'owner_id', s.owner_id, 'abn', s.abn) from stores s where s.id = sp.store_id)),
              'who', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'company_name', p.company_name, 'abn', p.abn)
                      from stores s join profiles p on p.id = s.owner_id where s.id = sp.store_id))::text
            from store_payments sp where sp.id = $1
            """, [key]) ?? "null") as JsonObject;
        if (row?["pay"] is not JsonObject pay) return NotFound();
        var (paper, filename) = Invoices.Store(pay, row["who"] as JsonObject, Business(site.Value));
        return Pdf(ctx, paper, filename);
    }

    /// <summary>A member's GST receipt for a month (?m=2026-12), once the month has ended (my_gst_receipt(), their own only).</summary>
    internal static async Task<IResult> GstReceipt(HttpContext ctx, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        var row = JsonNode.Parse(await db.ScalarAsync(who, "select my_gst_receipt($1)::text", [ctx.Request.Query["m"].ToString()]) ?? "null") as JsonObject;
        if (row is null) return NotFound();
        var (paper, filename) = Invoices.GstReceipt(row, Business(site.Value));
        return Pdf(ctx, paper, filename);
    }
}
