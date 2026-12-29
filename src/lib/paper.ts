// The paperwork's pages (the marketplace's tax invoices so far), drawn the same way by the website (src/lib/pdf.ts
// puts them on paper through pdf-lib) and the API (Words/Paper.cs and Words/Invoices.cs, through its own small PDF
// writer). Pure: no database and no page, just what's drawn where, so exported cases (api/tools/export-words.mjs) hold
// the two together line by line. Text is measured by pdf-lib itself (the PDF standard fonts' widths, and the kerning
// between each pair), and the API measures with the same numbers, exported (api/tools/export-shared.mjs).
import { StandardFontEmbedder, StandardFonts } from "pdf-lib";
import { planName } from "./listingPlans.ts";
import { gstMonthName, gstReceiptLine, MONTH_NAMES, type GstReceiptLine } from "./balance.ts";
import { dealerName, isDealerTier } from "./dealers.ts";
import { ACCOUNT_INVOICE, billingDate, billingMonth, chargeLine, invoiceNumber, methodWords, type ChargeRow } from "./billing.ts";
import { REPORT_PAGE, reportFoot, reportSections, type ReportSaid, type VehicleReport } from "./vehicleReport.ts";

export type Colour = readonly [number, number, number];
export const INK: Colour = [0.114, 0.114, 0.122];
export const MUTED: Colour = [0.43, 0.43, 0.45];
export const BLUE: Colour = [0.184, 0.357, 1];
export const RULE: Colour = [0.85, 0.85, 0.87];
/** A report's own: what should stop someone, and what to ask about. */
export const BAD: Colour = [0.76, 0.12, 0.16];
export const NOTE: Colour = [0.6, 0.35, 0];
/** A4, in points. */
export const PAGE_SIZE = [595.28, 841.89] as const;

export type Op =
  | { op: "text"; text: string; x: number; y: number; size: number; bold: boolean; colour: Colour }
  | { op: "line"; x1: number; y1: number; x2: number; y2: number; width: number; colour: Colour };

/** What the standard fonts can draw (Windows' Western characters), with curly quotes made straight. */
export const safe = (s: unknown) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF·–—]/g, "");

/** The characters safe() keeps, in the order the API's measurements list them. */
export const PAPER_CHARS = [...Array.from({ length: 0x7f - 0x20 }, (_, k) => 0x20 + k), ...Array.from({ length: 0x100 - 0xa0 }, (_, k) => 0xa0 + k), 0x2013, 0x2014]
  .map((c) => String.fromCharCode(c)).join("");

// (pdf-lib names its standard fonts in two places; they're the same names)
type FontName = Parameters<typeof StandardFontEmbedder.for>[0];
const regular = StandardFontEmbedder.for(StandardFonts.Helvetica as unknown as FontName);
const boldFont = StandardFontEmbedder.for(StandardFonts.HelveticaBold as unknown as FontName);
/** The fonts themselves (for exporting their measurements to the API). */
export const PAPER_FONTS = { regular, bold: boldFont };

/** How wide text is drawn, in points: pdf-lib's own widthOfTextAtSize(). */
export const widthOf = (text: string, size: number, bold = false) => (bold ? boldFont : regular).widthOfTextAtSize(text, size);

/** A day, as the paperwork names it: "13 December 2026" (Brisbane's day). */
export const paperDay = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Brisbane" }) : "");
/** Dollars and cents: "$1,234.50". */
export const aud = (n: number | string | null | undefined) => `$${Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The pages, top to bottom: text and lines at their places (the y is where the next line goes). */
export class Paper {
  y = 790;
  readonly pages: Op[][] = [[]];
  private get ops() { return this.pages[this.pages.length - 1]; }
  text(t: unknown, x: number, size = 10, opts: { bold?: boolean; colour?: Colour; right?: number } = {}) {
    const s = safe(t);
    const px = opts.right != null ? opts.right - widthOf(s, size, opts.bold) : x;
    this.ops.push({ op: "text", text: s, x: px, y: this.y, size, bold: !!opts.bold, colour: opts.colour || INK });
  }
  line(gap = 14) { this.y -= gap; }
  rule() { this.ops.push({ op: "line", x1: 50, y1: this.y + 6, x2: 545, y2: this.y + 6, width: 0.6, colour: RULE }); this.line(10); }
  wrap(t: unknown, x: number, width: number, size = 9, colour: Colour = MUTED) {
    const words = safe(t).split(/\s+/);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (widthOf(next, size) > width) { this.text(cur, x, size, { colour }); this.line(size + 3); cur = w; }
      else cur = next;
    }
    if (cur) { this.text(cur, x, size, { colour }); this.line(size + 3); }
  }
  /** A new page when the next `height` points won't fit above the foot of this one (the monthly invoice runs long). */
  room(height: number) { if (this.y - height < 60) { this.pages.push([]); this.y = 790; return true; } return false; }
  row(label: string, value: string, opts: { bold?: boolean } = {}) {
    this.text(label, 50, 10, { bold: opts.bold });
    this.text(value, 0, 10, { bold: opts.bold, right: 545 });
    this.line(16);
  }
}

/** Who we are, at the top of every page. */
export type PaperBusiness = { legalName: string; abn: string; address: string; phone: string; supportEmail: string };

export function letterhead(p: Paper, b: PaperBusiness) {
  p.text("Tyrebiter", 50, 22, { bold: true });
  p.text(".", 50 + widthOf("Tyrebiter", 22, true), 22, { bold: true, colour: BLUE });
  p.text(`${b.legalName}  ·  ABN ${b.abn}`, 0, 9, { colour: MUTED, right: 545 });
  p.line(12);
  p.text(b.address, 0, 9, { colour: MUTED, right: 545 });
  p.line(12);
  p.text(`${b.phone}  ·  ${b.supportEmail}`, 0, 9, { colour: MUTED, right: 545 });
  p.line(34);
}

/** The member an invoice is made out to (their profile). */
export type BilledTo = { first_name?: string | null; last_name?: string | null; email?: string | null; company_name?: string | null; abn?: string | null } | null;

/** A column's lines: each entry (empty ones left out) word-wrapped to the width; a word wider than it stays whole. */
export function columnLines(items: unknown[], width: number, size = 10) {
  const out: string[] = [];
  for (const item of items) {
    if (!item) continue;
    let cur = "";
    for (const w of safe(item).split(/\s+/)) {
      if (!w) continue;
      const next = cur ? `${cur} ${w}` : w;
      if (cur && widthOf(next, size) > width) { out.push(cur); cur = w; } else cur = next;
    }
    if (cur) out.push(cur);
  }
  return out;
}

// The top of a tax invoice: its number and date, then who it's billed to beside what it's for (a long title wraps
// inside its column rather than running off the page).
function invoiceTop(p: Paper, ref: string, issued: string | null | undefined, left: unknown[], right: unknown[], o: { title?: string; number?: string; issuedLabel?: string } = {}) {
  p.text(o.title ?? "Tax invoice", 50, 26, { bold: true }); p.line(26);
  p.text(`${o.number ?? "Invoice"} ${ref}`, 50, 11, { bold: true }); p.text(`Issued ${o.issuedLabel ?? paperDay(issued)}`, 0, 10, { right: 545 }); p.line(24);
  p.text("Billed to", 50, 9, { colour: MUTED }); p.text("Service", 300, 9, { colour: MUTED }); p.line(14);
  const l = columnLines(left, 240), r = columnLines(right, 245);
  for (let k = 0; k < Math.max(l.length, r.length); k++) { if (l[k]) p.text(l[k], 50, 10); if (r[k]) p.text(r[k], 300, 10); p.line(14); }
  p.line(14); p.rule();
}
const fullName = (who: BilledTo) => `${who?.first_name || ""} ${who?.last_name || ""}`.trim();

/** A listing fee (listing_fees, kind 'fee'), with its listing's title and place. */
export type ListingFeeRow = {
  id: number; lot_id: number; amount: number | string; gst: number | string; plan?: { package?: unknown; extras?: unknown; raised?: unknown } | null;
  status: string; paid_at: string | null; refunded_at?: string | null; lots?: { title?: string | null; suburb?: string | null; state?: string | null } | null;
};

/** The seller's tax invoice for a listing fee; `earlier` is how many fees the listing had before (an upgrade). */
export function listingFeeInvoice(f: ListingFeeRow, who: BilledTo, earlier: number, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  const lot = f.lots || {};
  const fee = Number(f.amount), gst = Number(f.gst);
  const ref = `LF-${String(f.id).padStart(5, "0")}`;
  const place = [lot.suburb, lot.state].filter(Boolean).join(", ");
  invoiceTop(p, ref, f.paid_at, [who?.company_name, fullName(who), who?.abn ? `ABN ${who.abn}` : null, who?.email],
    ["Listing on Tyrebiter", lot.title, `Listing #${f.lot_id}${place ? `, ${place}` : ""}`]);
  // what it bought (migration 47): the package and extras; a later payment is an upgrade, or (migration 57) the same
  // package in a higher price band, after the seller raised the reserve or the Buy Now price
  p.row(!f.plan ? "Listing fee: one listing (one auction, with Buy Now and offers)"
    : f.plan.raised === true ? `Listing: ${planName(f.plan)}, in a higher price band` : `${earlier ? "Listing upgrade to" : "Listing:"} ${planName(f.plan)}`, aud(fee));
  p.rule();
  p.row("Total (AUD, includes GST)", aud(fee), { bold: true });
  p.row("GST included", aud(gst));
  p.line(10);
  p.row("Status", f.status === "refunded" ? `REFUNDED ${paperDay(f.refunded_at)}` : `PAID ${paperDay(f.paid_at)}`, { bold: true });
  p.line(10); p.rule();
  p.wrap(`Supplied by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter: listing the seller's item on the Tyrebiter marketplace. Tyrebiter doesn't sell the item or act for the seller, and the buyer pays the seller directly.`, 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-${ref}.pdf` };
}

/** Another background check, a vehicle history report, a courier or a dealer's boost (service_invoice_doc(), migrations 159, 162 and 165). */
export type ServiceInvoiceRow = {
  kind?: string; ref: string; name: string; what: string; lot?: number | string | null; amount: number | string; gst: number | string; status: string; paid_at: string | null; refunded_at?: string | null;
  card?: { brand?: string | null; last4?: string | null } | null; who?: BilledTo;
};
/** The member's tax invoice for one (one on a business's account is on its monthly invoice). */
export function serviceInvoice(d: ServiceInvoiceRow, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  const who = d.who || null;
  invoiceTop(p, d.ref, d.paid_at, [who?.company_name, fullName(who), who?.abn ? `ABN ${who.abn}` : null, who?.email], [d.name, d.what, d.lot ? `Listing #${d.lot}` : null]);
  p.row(`${d.name}: ${d.kind === "boost" ? d.what : "one"}`, aud(Number(d.amount)));
  p.rule();
  p.row("Total (AUD, includes GST)", aud(Number(d.amount)), { bold: true });
  p.row("GST included", aud(Number(d.gst)));
  p.line(10);
  p.row("Status", d.status === "refunded" ? `REFUNDED ${paperDay(d.refunded_at)}` : `PAID ${paperDay(d.paid_at)}`, { bold: true });
  p.line(10); p.rule();
  p.wrap(`Supplied by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter: ${d.kind === "courier" ? "a courier booked for you, who picks it up and delivers it under their own conditions."
    : d.kind === "courier_extra" ? "what the courier charged on top of the booking, passed on as it was."
    : d.kind === "boost" ? "your listings placed before listings that aren't boosted, in the default search order, for 7 days. It isn't a promise of views, enquiries or sales."
    : "what the national vehicle and police records, and the PPSR, said on the day they were read. It isn't an inspection, a certificate or a promise that nothing's wrong."}`, 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-${d.ref}.pdf` };
}

/** A store's payment (store_payments), with its store. */
export type StorePaymentRow = {
  id: number; amount: number | string; gst: number | string; setup?: number | string | null; status: string; paid_at: string | null;
  period_start?: string | null; period_end?: string | null; stores?: { name?: string | null; slug?: string | null; abn?: string | null } | null;
  // its plan (migration 75): the store on its own, or a dealer package's level and number of listings; part: the rest of a month
  plan?: string | null; listing_limit?: number | string | null; part?: boolean | null;
};

/** The business's tax invoice for a month of its store (and the setup, with the first). */
export function storeInvoice(pay: StorePaymentRow, who: BilledTo, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  const st = pay.stores || {};
  const amount = Number(pay.amount), gst = Number(pay.gst);
  const ref = `ST-${String(pay.id).padStart(5, "0")}`;
  const tier = isDealerTier(pay.plan) ? pay.plan : null;
  const limit = Number(pay.listing_limit) || 0;
  invoiceTop(p, ref, pay.paid_at, [who?.company_name, fullName(who), (who?.abn || st.abn) ? `ABN ${who?.abn || st.abn}` : null, who?.email],
    [tier ? `${dealerName(tier)} dealer package on Tyrebiter` : "Store page on Tyrebiter", st.name, st.slug ? `tyrebiter.com.au/stores/${st.slug}` : null,
      pay.period_start && pay.period_end ? `${paperDay(pay.period_start)} to ${paperDay(pay.period_end)}` : null]);
  const setup = Number(pay.setup) || 0;
  if (setup > 0) p.row("Store setup (once)", aud(setup));
  p.row(tier ? `${dealerName(tier)} dealer package, ${limit} listings: ${pay.part ? "the rest of the month" : "one month"}` : "Store page: one month", aud(amount - setup));
  p.rule();
  p.row("Total (AUD, includes GST)", aud(amount), { bold: true });
  p.row("GST included", aud(gst));
  p.line(10);
  p.row("Status", pay.status === "refunded" ? "REFUNDED" : `PAID ${paperDay(pay.paid_at)}`, { bold: true });
  p.line(10); p.rule();
  p.wrap(tier
    ? `Supplied by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter: a dealer package on the Tyrebiter marketplace, by the month, with a branded store page. Up to ${limit} listings at once list with no listing fee; any more pay their own. Tyrebiter doesn't sell the business's items or act for it.`
    : `Supplied by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter: a branded store page on the Tyrebiter marketplace, by the month. Listings in the store pay their own listing fees. Tyrebiter doesn't sell the business's items or act for it.`, 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-${ref}.pdf` };
}

/** An amount that may be taken off: "-$44.55" rather than "$-44.55". */
const signed = (n: number) => (n < 0 ? `-${aud(-n)}` : aud(n));

/** A line of a receipt: what it was for (wrapped, so a long title stays clear of the amount) and the amount. */
function itemRow(p: Paper, label: string, value: string) {
  const lines = columnLines([label], 400);
  lines.forEach((l, k) => { p.text(l, 50, 10); if (k === 0) p.text(value, 0, 10, { right: 545 }); p.line(k === lines.length - 1 ? 16 : 13); });
}

/** A month's GST receipt (my_gst_receipt()): the fees charged that month that have no tax invoice of their own. */
export type GstReceiptRow = { month: string; who?: (NonNullable<BilledTo> & { id?: string | null }) | null; lines: GstReceiptLine[] };

/** The member's GST receipt for a month, issued the day after it ends (an adjustment note when refunds outweigh fees). */
export function gstReceipt(r: GstReceiptRow, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  const who = r.who || null;
  const cents = r.lines.reduce((sum, l) => sum + Math.round(Number(l.amount) * 100), 0);
  const ref = `GR-${String(r.month).replace("-", "")}-${String(who?.id || "").replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  const [y, m] = String(r.month).split("-").map(Number);
  invoiceTop(p, ref, null, [who?.company_name, fullName(who), who?.abn ? `ABN ${who.abn}` : null, who?.email], ["Tyrebiter marketplace fees", gstMonthName(r.month)],
    { title: cents < 0 ? "Adjustment note" : "Tax invoice", number: "GST receipt", issuedLabel: `1 ${MONTH_NAMES[m % 12]} ${m === 12 ? y + 1 : y}` });
  for (const l of r.lines) itemRow(p, `${paperDay(l.at)}: ${gstReceiptLine(l)}`, signed(Number(l.amount)));
  p.rule();
  p.row("Total (AUD, includes GST)", signed(cents / 100), { bold: true });
  p.row("GST included", signed(Math.round(cents / 11) / 100));
  p.line(10); p.rule();
  p.wrap(`Supplied by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter: the fees for using the Tyrebiter marketplace in ${gstMonthName(r.month)}. Listing fees, promotions and store payments have their own tax invoices.`, 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-${ref}.pdf` };
}

/** A refund of a fee with a tax invoice of its own (fee_refund_note(), migration 142): a listing fee or a store's month. */
export type AdjustmentNoteRow = {
  number: string; issued: string | null; kind?: string | null; ref: string | null; fee_at: string | null; what: string;
  fee: number | string; fee_gst?: number | string | null; before: number | string; amount: number | string; gst: number | string; after: number | string;
  why: string; to: string; card?: { brand?: string | null; last4?: string | null } | null;
  store?: { name?: string | null; slug?: string | null; abn?: string | null } | null; who?: BilledTo;
};

/** The member's adjustment note for a refund of one of our fees: everything the Adjustment Note Information
 *  Requirements Determination 2022 asks (that it's one, and a decreasing one; who we are and our ABN; who it's for; the
 *  day; why; the GST adjustment; and the price before and after). */
export function adjustmentNote(n: AdjustmentNoteRow, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  const who = n.who || null;
  const fee = Number(n.fee), before = Number(n.before), amount = Number(n.amount), gst = Number(n.gst), after = Number(n.after);
  const abn = who?.abn || n.store?.abn;
  invoiceTop(p, n.number, n.issued, [who?.company_name, fullName(who), abn ? `ABN ${abn}` : null, who?.email],
    [n.what, n.ref ? `Tax invoice ${n.ref}${n.fee_at ? ` of ${paperDay(n.fee_at)}` : ""}` : null], { title: "Adjustment note", number: "Adjustment note" });
  p.row(n.ref ? `Price on tax invoice ${n.ref}` : "Price", aud(fee));
  if (Math.round((fee - before) * 100) > 0) p.row("Refunded before this note", signed(-(fee - before)));
  p.row("Refunded now", signed(-amount));
  p.rule();
  p.row("Price now (AUD, includes GST)", aud(after), { bold: true });
  p.line(6);
  p.row("Decrease in the price (includes GST)", aud(amount));
  p.row("GST adjustment (decreasing)", signed(-gst));
  p.line(10); p.rule();
  p.wrap(`Why: ${n.why.trim()}${/[.!?]$/.test(n.why.trim()) ? "" : "."}`, 50, 495, 10, INK);
  p.wrap(n.to === "card" ? `Refunded to the card it was paid with${n.card?.last4 ? `, ending ${n.card.last4}` : ""}.` : "Refunded to the member's Tyrebiter balance.", 50, 495, 10, INK);
  p.line(4); p.rule();
  p.wrap(`Issued by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter: a decrease in the price of a taxable supply${n.ref ? ` on tax invoice ${n.ref}` : ""} (a decreasing adjustment). The amounts include GST.`, 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-${n.number}.pdf` };
}

/** A business's monthly invoice (billing_invoice_doc(), migration 82): its charges and credits that month. */
export type AccountInvoiceRow = {
  id: number | string; month: string; issued_on: string; due_on: string; total: number | string; gst: number | string; status?: string | null;
  billed_to?: BilledTo; pay_by?: string | null; brand?: string | null; last4?: string | null; lines: (ChargeRow & { at?: string | null })[];
};
/** Our bank account, for paying by transfer (Site:Bank*), when it's set. */
export type PaperBank = { name: string; bsb: string; account: string; payid?: string | null } | null;

/** The monthly tax invoice (an adjustment note when credits outweigh the month): issued on the 1st, due on the 20th. */
export function accountInvoice(doc: AccountInvoiceRow, bank: PaperBank, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  const who = doc.billed_to || null;
  const total = Number(doc.total), gst = Number(doc.gst);
  const ref = invoiceNumber(doc.id);
  const month = billingMonth(doc.month);
  invoiceTop(p, ref, null, [who?.company_name, fullName(who), who?.abn ? `ABN ${who.abn}` : null, who?.email], [ACCOUNT_INVOICE.service, month],
    { title: total < 0 ? ACCOUNT_INVOICE.adjustment : ACCOUNT_INVOICE.invoice, number: ACCOUNT_INVOICE.number, issuedLabel: billingDate(doc.issued_on) });
  for (const l of doc.lines || []) {
    if (p.room(30)) { p.text(ACCOUNT_INVOICE.continued(ref), 50, 9, { colour: MUTED }); p.line(20); }
    itemRow(p, `${paperDay(l.at)}: ${chargeLine(l)}`, signed(Number(l.amount)));
  }
  if (p.room(150)) { p.text(ACCOUNT_INVOICE.continued(ref), 50, 9, { colour: MUTED }); p.line(20); }
  p.rule();
  p.row(ACCOUNT_INVOICE.total, signed(total), { bold: true });
  p.row(ACCOUNT_INVOICE.gst, signed(gst));
  p.line(10);
  p.row(ACCOUNT_INVOICE.status, total < 0 ? ACCOUNT_INVOICE.credit : total === 0 ? ACCOUNT_INVOICE.nothing
    : doc.status === "paid" ? ACCOUNT_INVOICE.paid : ACCOUNT_INVOICE.due(billingDate(doc.due_on)), { bold: true });
  p.line(10); p.rule();
  if (total > 0 && doc.status !== "paid") {
    if (doc.pay_by) p.wrap(ACCOUNT_INVOICE.take(methodWords(doc.pay_by, doc.brand, doc.last4), billingDate(doc.due_on, true)), 50, 495, 9);
    if (bank?.name && bank.bsb && bank.account) p.wrap(ACCOUNT_INVOICE.transfer(bank.name, bank.bsb, bank.account, ref), 50, 495, 9);
    if (bank?.payid) p.wrap(ACCOUNT_INVOICE.payid(bank.payid, ref), 50, 495, 9);
    p.line(6);
  }
  p.wrap(ACCOUNT_INVOICE.supplied(b.legalName, b.abn, month), 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-${ref}.pdf` };
}

/** A vehicle history report (my_report()), to put on paper. */
export type ReportPaperRow = { ref: string; what: string; at: string; content: VehicleReport; said?: ReportSaid | null };
/** The report as a PDF: what it's for and when it was read, then each part in the page's own words (reportSections()). */
export function reportPaper(r: ReportPaperRow, b: PaperBusiness) {
  const p = new Paper();
  letterhead(p, b);
  p.text(REPORT_PAGE.title, 50, 24, { bold: true }); p.line(24);
  for (const l of columnLines([r.what], 340, 12)) { p.text(l, 50, 12); p.line(16); }
  p.text(`Report ${r.ref}  ·  Read on ${paperDay(r.at)}`, 50, 9, { colour: MUTED }); p.line(18);
  p.rule();
  for (const s of reportSections(r.content, r.at, r.said)) {
    p.room(70);
    p.text(s.title, 50, 11, { bold: true, colour: s.look === "bad" ? BAD : s.look === "note" ? NOTE : INK });
    for (const l of columnLines([s.says], 345, 10)) { p.text(l, 200, 10); p.line(14); }
    for (const x of s.rows) {
      const lines = columnLines([x.value], 345, 9), labels = columnLines([x.label], 135, 9);
      p.room(Math.max(lines.length, labels.length) * 12 + 2);
      for (let k = 0; k < Math.max(lines.length, labels.length); k++) { if (labels[k]) p.text(labels[k], 62, 9, { colour: MUTED }); if (lines[k]) p.text(lines[k], 200, 9); p.line(12); }
    }
    for (const n of s.notes) {
      const lines = columnLines([n], 345, 9);
      p.room(lines.length * 12 + 2);
      p.line(2);
      for (const l of lines) { p.text(l, 200, 9, { colour: MUTED }); p.line(12); }
    }
    p.line(6); p.rule();
  }
  p.room(50);
  p.wrap(reportFoot(r.at), 50, 495, 8);
  p.wrap(`Supplied by ${b.legalName} (ABN ${b.abn}), trading as Tyrebiter.`, 50, 495, 8);
  return { paper: p, filename: `Tyrebiter-report-${r.ref}.pdf` };
}
