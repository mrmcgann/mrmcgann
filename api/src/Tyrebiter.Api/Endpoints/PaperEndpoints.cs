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

    internal static async Task<IResult> ListingFee(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key || await db.ScalarAsync(who, "select id::text from listing_fees where id = $1", [key]) is null) return NotFound();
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

    internal static async Task<IResult> StoreInvoice(HttpContext ctx, string id, Db db, IOptions<SiteOptions> site)
    {
        Edge.Private(ctx);
        if (ctx.Member() is not { } who) return Members.SignInFirst();
        if (Key(id) is not { } key || await db.ScalarAsync(who, "select id::text from store_payments where id = $1", [key]) is null) return NotFound();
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
