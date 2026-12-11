import "server-only";
import { planName } from "@/lib/listingPlans";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { invoiceGst } from "@/lib/fees";

/** The site's own address, without the https://, for the paperwork. */
const siteHost = () => env.siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
import { consumerRights, type SellerType } from "@/lib/listing";
import { afterWarrantyLine, coolingLine, stateTime, STATE_NAMES, type AfterOffer, type AfterRule } from "@/lib/afterAuction";
import { ruleFor, namesOwner, odometerLine, engineLine, soldLine, ACK_TEXT, ackNote } from "@/lib/buyerContract";
import { FORM9_END, type Appointment } from "@/lib/appointment";
import { lineLabel, monthLabel, payByLabel, RCTI_TERMS, statementNumber, statementTitle, SUPPLY_WORDS, withholdingFor, type CreatorStatement } from "@/lib/creators";
import { formatAbn } from "@/lib/abn";

const INK = rgb(0.114, 0.114, 0.122);
const MUTED = rgb(0.43, 0.43, 0.45);
const BLUE = rgb(0.184, 0.357, 1);
const aud = (n: number | null | undefined) => `$${Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Brisbane" }) : "");
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "long", timeStyle: "short" }) : "");
/** The owner's name, for the one place a buyer is entitled to it: the Queensland statement under MDCA Act s 74,
 *  whose particulars (Regulation s 8(a)) include the name of the person who owned the vehicle immediately before
 *  the sale. Server-side only, and never the address or the phone number. A company seller is named by its
 *  company name. Returns null when we have no name rather than inventing one. */
async function ownerNameOf(lotId: number | string): Promise<string | null> {
  const db = supabaseAdmin();
  const { data: lot } = await db.from("lots").select("seller_id").eq("id", lotId).maybeSingle();
  if (!lot?.seller_id) return null;
  const { data: p } = await db.from("profiles").select("first_name, last_name, company_name, abn").eq("id", lot.seller_id).maybeSingle();
  if (!p) return null;
  if (p.company_name) return `${p.company_name}${p.abn ? ` (ABN ${p.abn})` : ""}`;
  const name = `${p.first_name || ""} ${p.last_name || ""}`.trim();
  return name || null;
}

// A sale made after the auction (migration 26): its offer, as the buyer signed it.
type AfterSale = Pick<AfterOffer, "warranty" | "warranty_text" | "cooling_off_until" | "rule" | "signed_name" | "accepted_at" | "state">;
async function afterSaleOf(invoiceId: string): Promise<AfterSale | null> {
  const { data } = await supabaseAdmin().from("second_chance_offers").select("warranty, warranty_text, cooling_off_until, rule, signed_name, accepted_at, state")
    .eq("invoice_id", invoiceId).eq("kind", "after_auction").maybeSingle();
  return (data as AfterSale | null) || null;
}
// Standard PDF fonts only cover Western characters; keep text within that set.
// The notice every buyer gets with their paperwork: how it was sold, the statutory warranty statement, the PPSR search.
function buyerNotice(lot: Record<string, unknown>, after?: AfterSale | null) {
  const ppsr = lot.ppsr_checked_at ? ` We searched the PPSR on ${day(String(lot.ppsr_checked_at))}${lot.ppsr_cert_no ? ` (search certificate ${lot.ppsr_cert_no})` : ""}; any finance it showed is paid out of the sale.` : "";
  if (after) {
    const rule = after.rule as AfterRule | null;
    const cool = rule && rule.cooling_days > 0
      ? (after.cooling_off_until ? `Your cooling-off period ended ${stateTime(after.cooling_off_until, rule.tz, rule.state)}.` : "")
      : (rule?.cooling_law || "No cooling-off period applies.");
    return `Notice to the buyer: this vehicle was sold after the auction, by agreement (not by auction), by ${env.legalName} as agent for its owner, under the written offer you signed. ${afterWarrantyLine(after)} ${cool}${ppsr} The odometer reading is as indicated on the dash; we can't verify the true distance.`;
  }
  const warranty = lot.statutory_warranty === true ? "A statutory warranty applies to this sale: its details are with your paperwork." : "No statutory warranty applies to this sale, and no dealer guarantee or duty to repair applies unless it says otherwise above.";
  return `Notice to the buyer: this vehicle was sold by auction, at the fall of the hammer in a live online auction run by a licensed auctioneer, by ${env.legalName} as agent for its owner. ${warranty}${ppsr} The odometer reading is as indicated on the dash; we can't verify the true distance. No cooling-off period applies.`;
}
const soldBy = (via: string | null | undefined) => via === "buy_now" ? "Buy Now" : via === "offer" ? "Accepted offer" : via === "after_auction" ? "After the auction, by agreement" : "Live online auction, at the fall of the hammer";
// Helvetica's character set (WinAnsi) has the en and em dash, so the approved forms keep their own punctuation ("Part 1—Client details").
const safe = (s: unknown) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF·–—]/g, "");

class Sheet {
  y = 790;
  constructor(public page: PDFPage, public font: PDFFont, public bold: PDFFont) {}
  text(t: unknown, x: number, size = 10, opts: { bold?: boolean; color?: ReturnType<typeof rgb>; right?: number } = {}) {
    const f = opts.bold ? this.bold : this.font;
    const s = safe(t);
    const px = opts.right != null ? opts.right - f.widthOfTextAtSize(s, size) : x;
    this.page.drawText(s, { x: px, y: this.y, size, font: f, color: opts.color || INK });
  }
  line(gap = 14) { this.y -= gap; }
  rule() { this.page.drawLine({ start: { x: 50, y: this.y + 6 }, end: { x: 545, y: this.y + 6 }, thickness: 0.6, color: rgb(0.85, 0.85, 0.87) }); this.line(10); }
  wrap(t: unknown, x: number, width: number, size = 9, color = MUTED) {
    const words = safe(t).split(/\s+/);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (this.font.widthOfTextAtSize(next, size) > width) { this.text(cur, x, size, { color }); this.line(size + 3); cur = w; }
      else cur = next;
    }
    if (cur) { this.text(cur, x, size, { color }); this.line(size + 3); }
  }
  row(label: string, value: string, opts: { bold?: boolean } = {}) {
    this.text(label, 50, 10, { bold: opts.bold });
    this.text(value, 0, 10, { bold: opts.bold, right: 545 });
    this.line(16);
  }
}

async function newSheet() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const sheet = new Sheet(page, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  sheet.text("Tyrebiter", 50, 22, { bold: true });
  sheet.text(".", 50 + sheet.bold.widthOfTextAtSize("Tyrebiter", 22), 22, { bold: true, color: BLUE });
  sheet.text(`${env.legalName}  ·  ABN ${env.abn}`, 0, 9, { color: MUTED, right: 545 });
  sheet.line(12);
  sheet.text(env.address, 0, 9, { color: MUTED, right: 545 });
  sheet.line(12);
  sheet.text(`${env.phone}  ·  ${env.supportEmail}`, 0, 9, { color: MUTED, right: 545 });
  sheet.line(34);
  return { doc, sheet };
}

// Tax invoice for a buyer (our fees are taxable supplies; the vehicle is sold as the seller's agent).
export async function invoicePdf(invoiceId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: inv } = await db.from("invoices").select("*, lots(title, vin, rego_plate, rego_state, suburb, state, gst_status, statutory_warranty, ppsr_checked_at, ppsr_cert_no, collect_from)").eq("id", invoiceId).maybeSingle();
  if (!inv) return null;
  const { data: buyer } = await db.from("profiles").select("first_name, last_name, street, suburb, state, postcode, email, company_name, abn").eq("id", inv.buyer_id).single();
  const lot = inv.lots || {};
  const { doc, sheet: s } = await newSheet();

  s.text("Tax invoice", 50, 26, { bold: true }); s.line(26);
  s.text(`Invoice ${inv.ref}`, 50, 11, { bold: true }); s.text(`Issued ${day(inv.created_at)}`, 0, 10, { right: 545 }); s.line(24);

  s.text("Billed to", 50, 9, { color: MUTED }); s.text("Vehicle", 300, 9, { color: MUTED }); s.line(14);
  const biz = (inv.buyer_business as { name?: string | null; abn?: string | null } | null) || { name: buyer?.company_name, abn: buyer?.abn };
  const left = [biz.name, `${buyer?.first_name || ""} ${buyer?.last_name || ""}`.trim(), biz.abn ? `ABN ${biz.abn}` : null, buyer?.street, [buyer?.suburb, buyer?.state, buyer?.postcode].filter(Boolean).join(" "), buyer?.email].filter(Boolean);
  const right = [lot.title, `Lot ${inv.lot_id}`, lot.vin ? `VIN ${lot.vin}` : null, lot.rego_plate ? `Rego ${lot.rego_plate} (${lot.rego_state || ""})` : null, `Collect from ${lot.collect_from === "depot" ? "our depot" : "the seller"} in ${lot.suburb || ""}, ${lot.state || ""}`, `Sold by ${inv.sold_via === "buy_now" ? "Buy Now" : inv.sold_via === "auction" ? "live auction" : inv.sold_via === "after_auction" ? "agreement after the auction" : inv.sold_via}`].filter(Boolean);
  const after = inv.sold_via === "after_auction" ? await afterSaleOf(invoiceId) : null;
  for (let i = 0; i < Math.max(left.length, right.length); i++) { if (left[i]) s.text(left[i], 50, 10); if (right[i]) s.text(right[i], 300, 10); s.line(14); }
  s.line(14); s.rule();

  const privateSale = lot.gst_status !== "inc";
  s.row(`Vehicle price (sold as agent for the seller${privateSale ? ", private sale, no GST" : ""})`, aud(inv.price));
  if (!privateSale) s.row("   includes GST on the vehicle (seller is GST-registered)", aud(inv.vehicle_gst));
  s.row(Number(inv.transport) > 0 ? `Buyer's premium (includes ${aud(inv.transport)} transport to our depot)` : "Buyer's premium", aud(inv.premium));
  // an admin fee before GST (migration 40) has its GST on the GST line, with the premium's; an older one includes it
  const adminBefore = !!(inv as { admin_gst?: boolean | null }).admin_gst && Number(inv.admin_fee) > 0;
  if (adminBefore) s.row("Administration fee", aud(inv.admin_fee));
  s.row(adminBefore ? "GST on buyer's premium and administration fee" : "GST on buyer's premium", aud(inv.gst));
  if (Number(inv.admin_fee) > 0 && !adminBefore) s.row("Administration fee (includes GST)", aud(inv.admin_fee));
  if (Number(inv.surcharge) > 0) s.row("Card surcharge", aud(inv.surcharge));
  if (Number(inv.storage_fee) > 0) s.row("Storage", aud(inv.storage_fee));
  s.rule();
  const total = Number(inv.total) + Number(inv.storage_fee || 0);
  s.row("Total (AUD)", aud(total), { bold: true });
  const gstTotal = invoiceGst(inv as Parameters<typeof invoiceGst>[0]).total;
  s.row("Total GST included", aud(gstTotal));
  s.line(10);

  s.text("Payment", 50, 12, { bold: true }); s.line(18);
  const paidCard = ["paid", "deposit_paid"].includes(inv.status);
  const bank = inv.pay_method === "bank";
  const fromDeposit = Number(inv.deposit_applied ?? 0);
  if (!bank || fromDeposit > 0) s.row(bank ? "From your bidding deposit" : inv.mode === "card" ? "Charged to your card" : "Deposit charged to your card", `${aud(bank ? fromDeposit : inv.card_amount)}${paidCard ? `  (${day(inv.paid_at)})` : "  (not yet paid)"}`);
  if (inv.mode === "deposit" && Number(inv.balance_due) > 0) {
    const balancePaid = inv.status === "paid";
    s.row(bank ? (fromDeposit > 0 ? "Balance by PayID or bank transfer" : "By PayID or bank transfer") : "Balance by bank transfer", `${aud(inv.balance_due)}${balancePaid ? `  (received ${day(inv.balance_paid_at)})` : `  (due ${day(inv.due_at)})`}`);
    if (!balancePaid) {
      s.line(4);
      s.wrap(`Pay to ${env.bankName}, BSB ${env.bankBsb}, account ${env.bankAccount}${env.payId ? `, or PayID ${env.payId}` : ""}. Reference ${inv.ref}. We never change these details by email or SMS. Call ${env.phone} to confirm before you pay.`, 50, 495);
    }
  }
  s.row("Status", inv.status === "paid" ? "PAID IN FULL" : inv.status === "deposit_paid" ? (bank ? (fromDeposit > 0 ? "Deposit applied, balance due" : "Payment due") : "Deposit paid, balance due") : inv.status.replace("_", " "), { bold: true });
  s.line(10); s.rule();
  s.wrap(`Tyrebiter sells this vehicle as agent for the seller, as is, where is, under our Terms of Sale (${siteHost()}/terms). The vehicle price is held in our trust account and paid to the seller. ${Number(inv.transport) > 0 ? "The buyer's premium (which includes the transport from the seller to our depot)" : "The buyer's premium"}${Number(inv.admin_fee) > 0 ? " and administration fee are taxable supplies" : " is a taxable supply"} made by ${env.legalName}. Where the seller is GST-registered, the vehicle price includes GST and this tax invoice covers the vehicle too: we're treated as its supplier under Subdivision 153-B of the GST Act.`, 50, 495, 8);
  s.line(4);
  s.wrap(buyerNotice(lot, after), 50, 495, 8);

  return { bytes: await doc.save(), filename: `Tyrebiter-${inv.ref}.pdf` };
}

// A creator's monthly statement (creator agreement clause 8): each Sale completed in the month, its buyer's premium
// and their share, and what was paid. Never the buyer. For a creator registered for GST, once the month has ended it's
// our recipient-created tax invoice (clause 8.3; RCTI Determination 2023 ss 7-8), issued the day after the month ends.
// Takes the statement as creator_statement() returned it to someone allowed to see it (the creator, or staff).
export async function creatorStatementPdf(st: CreatorStatement): Promise<{ bytes: Uint8Array; filename: string }> {
  const key = String(st.month).slice(0, 7);
  const c = st.creator;
  const rcti = c.gst_registered && st.closed;
  const { doc, sheet } = await newSheet();
  let s = sheet;
  const room = (h: number) => {
    if (s.y - h > 60) return;
    s = new Sheet(doc.addPage([595.28, 841.89]), s.font, s.bold);
    s.text(`${statementNumber(c.code, key)} · ${monthLabel(key)} · continued`, 50, 9, { color: MUTED });
    s.line(24);
  };
  const fit = (t: string, width: number, size: number) => {
    let x = safe(t);
    if (s.font.widthOfTextAtSize(x, size) <= width) return x;
    while (x.length > 1 && s.font.widthOfTextAtSize(`${x}...`, size) > width) x = x.slice(0, -1);
    return `${x.trimEnd()}...`;
  };
  const [y, m] = key.split("-").map(Number);
  const issued = `1 ${monthLabel(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`)}`;
  const amt = (n: number) => (Number(n) < 0 ? `-${aud(-Number(n))}` : aud(n));

  s.text(st.closed ? statementTitle(c.gst_registered) : "Commission statement: month to date", 50, 24, { bold: true }); s.line(26);
  s.text(`Statement ${statementNumber(c.code, key)}  ·  ${monthLabel(key)}`, 50, 11, { bold: true });
  s.text(st.closed ? `Issued ${issued}` : `As at ${day(new Date().toISOString())}`, 0, 10, { right: 545 }); s.line(24);
  s.text(rcti ? "Supplier" : "Creator", 50, 9, { color: MUTED }); s.text(rcti ? "Recipient" : "From", 300, 9, { color: MUTED }); s.line(14);
  const left = [c.business_name, c.name, c.abn ? `ABN ${formatAbn(c.abn)}` : "No ABN quoted", c.gst_registered ? "Registered for GST" : null, `Creator code ${c.code}`].filter(Boolean) as string[];
  const right = [env.legalName, `ABN ${env.abn}`, env.address];
  for (let i = 0; i < Math.max(left.length, right.length); i++) { if (left[i]) s.text(left[i], 50, 10); if (right[i]) s.text(right[i], 300, 10); s.line(14); }
  s.line(6);
  s.wrap(SUPPLY_WORDS, 50, 495, 9); s.line(8);

  const gstCol = c.gst_registered;
  const head = () => {
    s.text("Date", 50, 8, { color: MUTED }); s.text("Truck", 112, 8, { color: MUTED });
    s.text("Our premium", 0, 8, { color: MUTED, right: gstCol ? 372 : 418 }); s.text("Share", 0, 8, { color: MUTED, right: gstCol ? 412 : 462 });
    s.text("Commission", 0, 8, { color: MUTED, right: gstCol ? 480 : 545 }); if (gstCol) s.text("GST", 0, 8, { color: MUTED, right: 545 });
    s.line(6); s.rule();
  };
  head();
  if (!st.lines.length) { s.text("Nothing earned this month.", 50, 10, { color: MUTED }); s.line(16); }
  for (const l of st.lines) {
    room(18);
    const at = l.kind === "commission" ? l.sale_at : l.earned_at;
    s.text(at ? new Date(at).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Brisbane" }) : "", 50, 9);
    s.text(fit(lineLabel(l), gstCol ? 196 : 236, 9), 112, 9);
    if (l.kind !== "adjustment") s.text(aud(l.base), 0, 9, { right: gstCol ? 372 : 418 });
    if (l.rate != null && l.kind !== "adjustment") s.text(`${Math.round(Number(l.rate) * 1000) / 10}%`, 0, 9, { right: gstCol ? 412 : 462 });
    s.text(amt(l.amount), 0, 9, { right: gstCol ? 480 : 545 });
    if (gstCol) s.text(amt(l.gst), 0, 9, { right: 545 });
    s.line(15);
  }
  s.rule();
  room(140);
  s.row("Commission", amt(st.amount));
  if (gstCol) s.row("GST", amt(st.gst));
  s.row(`Total for ${monthLabel(key)}`, amt(st.total), { bold: true });
  s.line(4);
  if (st.payments.length) {
    for (const p of st.payments) {
      if (Number(p.withheld) > 0) s.row(`Withheld for the ATO from ${p.number} (no ABN quoted)`, aud(p.withheld));
      s.row(`Paid ${day(p.paid_at)}  ·  ${p.number}  ·  ref ${p.ref}`, aud(p.paid));
    }
  } else if (st.closed && Number(st.unpaid) > 0) {
    if (Number(st.unpaid) < Number(st.min_payout)) s.row(`Owing ${aud(st.unpaid)}: under ${aud(st.min_payout)}, so it rolls over to next month (clause 8.4)`, "");
    else {
      const withheld = withholdingFor(Number(st.unpaid), 0, { abn: !!c.abn, statement: c.no_abn_statement, rate: Number(st.no_abn_rate), threshold: Number(st.no_abn_threshold) });
      s.row(`Due by ${payByLabel(key)} (this month and anything carried over)`, aud(st.unpaid), { bold: !withheld });
      if (withheld) {
        s.row(`Less ${Math.round(Number(st.no_abn_rate) * 100)}% withheld for the ATO (no ABN quoted)`, `-${aud(withheld)}`);
        s.row("To be paid to you", aud(Number(st.unpaid) - withheld), { bold: true });
      }
    }
  }
  s.line(8);
  room(90);
  if (rcti) { s.wrap(RCTI_TERMS, 50, 495, 8); s.line(4); }
  if (!c.abn && !c.no_abn_statement) { s.wrap(`No ABN quoted: unless one of the ATO's exceptions applies, the law requires us to withhold ${Math.round(Number(st.no_abn_rate) * 100)}% of a payment over ${aud(st.no_abn_threshold)} before GST and send it to the ATO (clause 8.2). Give us your ABN to be paid in full.`, 50, 495, 8); s.line(4); }
  s.wrap(`Commission under the Tyrebiter Creator Agreement with ${env.legalName}: your share of our buyer's premium, before GST and without transport, on each Sale completed in the month (clauses 6 and 8). Statements never name the buyer (clauses 8.1 and 10.1). Questions: ${env.supportEmail}.`, 50, 495, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-${c.code}-statement-${key}.pdf` };
}

// Tax invoice for our mobile mechanic's inspection: a service Tyrebiter supplies (a taxable supply), paid by the
// member who booked it. A GST-inclusive fee, so the GST is one eleventh of it.
export async function inspectionInvoicePdf(id: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: i } = await db.from("mechanic_inspections").select("*, lots(title, suburb, state)").eq("id", id).maybeSingle();
  if (!i || !i.paid_at) return null;
  const { data: who } = await db.from("profiles").select("first_name, last_name, email, company_name, abn").eq("id", i.user_id).single();
  const lot = (i.lots || {}) as { title?: string; suburb?: string; state?: string };
  const fee = Number(i.fee), gst = Math.round((fee / 11) * 100) / 100;
  const { doc, sheet: s } = await newSheet();
  s.text("Tax invoice", 50, 26, { bold: true }); s.line(26);
  s.text(`Invoice ${i.ref}`, 50, 11, { bold: true }); s.text(`Issued ${day(i.paid_at)}`, 0, 10, { right: 545 }); s.line(24);
  s.text("Billed to", 50, 9, { color: MUTED }); s.text("Service", 300, 9, { color: MUTED }); s.line(14);
  const left = [who?.company_name, `${who?.first_name || ""} ${who?.last_name || ""}`.trim(), who?.abn ? `ABN ${who.abn}` : null, who?.email].filter(Boolean) as string[];
  const right = ["Mobile mechanic inspection", lot.title, `Lot ${i.lot_id}, ${[lot.suburb, lot.state].filter(Boolean).join(", ")}`, i.starts_at ? `Booked for ${when(i.starts_at)}` : null].filter(Boolean) as string[];
  for (let k = 0; k < Math.max(left.length, right.length); k++) { if (left[k]) s.text(left[k], 50, 10); if (right[k]) s.text(right[k], 300, 10); s.line(14); }
  s.line(14); s.rule();
  s.row("Mobile mechanic inspection, with a written report", aud(fee));
  s.rule();
  s.row("Total (AUD, includes GST)", aud(fee), { bold: true });
  s.row("GST included", aud(gst));
  s.line(10);
  s.row("Status", i.refunded_at ? `REFUNDED ${day(i.refunded_at)}` : `PAID ${day(i.paid_at)}`, { bold: true });
  s.line(10); s.rule();
  s.wrap(`The inspection is a service supplied by ${env.legalName}: a look over and a run of the engine where the vehicle is kept, with no road test and nothing taken apart, and the mechanic's opinion on the day. It's supplied with due care and skill under the Australian Consumer Law; where the law allows, our liability is limited to doing it again or refunding its fee. Tyrebiter sells the vehicle as the owner's agent, and what the mechanic finds is added to the listing for every bidder.`, 50, 495, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-${i.ref}.pdf` };
}

// The seller's tax invoice for a listing fee (the marketplace, migration 44).
export async function listingFeeInvoicePdf(feeId: number): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: f } = await db.from("listing_fees").select("*, lots(title, suburb, state)").eq("id", feeId).maybeSingle();
  if (!f || f.kind !== "fee") return null;
  const { data: who } = await db.from("profiles").select("first_name, last_name, email, company_name, abn").eq("id", f.seller_id).single();
  const lot = (f.lots || {}) as { title?: string; suburb?: string; state?: string };
  const fee = Number(f.amount), gst = Number(f.gst);
  const ref = `LF-${String(f.id).padStart(5, "0")}`;
  const { doc, sheet: s } = await newSheet();
  s.text("Tax invoice", 50, 26, { bold: true }); s.line(26);
  s.text(`Invoice ${ref}`, 50, 11, { bold: true }); s.text(`Issued ${day(f.paid_at)}`, 0, 10, { right: 545 }); s.line(24);
  s.text("Billed to", 50, 9, { color: MUTED }); s.text("Service", 300, 9, { color: MUTED }); s.line(14);
  const left = [who?.company_name, `${who?.first_name || ""} ${who?.last_name || ""}`.trim(), who?.abn ? `ABN ${who.abn}` : null, who?.email].filter(Boolean) as string[];
  const right = ["Listing on Tyrebiter", lot.title, `Lot ${f.lot_id}, ${[lot.suburb, lot.state].filter(Boolean).join(", ")}`].filter(Boolean) as string[];
  for (let k = 0; k < Math.max(left.length, right.length); k++) { if (left[k]) s.text(left[k], 50, 10); if (right[k]) s.text(right[k], 300, 10); s.line(14); }
  s.line(14); s.rule();
  // what it bought (migration 47): the package and extras; a later payment is an upgrade
  const { count: earlier } = await db.from("listing_fees").select("id", { count: "exact", head: true }).eq("lot_id", f.lot_id).eq("kind", "fee").lt("id", f.id);
  s.row(f.plan ? `${earlier ? "Listing upgrade to" : "Listing:"} ${planName(f.plan as { package?: string; extras?: string[] })}` : "Listing fee: one listing (one auction, with Buy Now and offers)", aud(fee));
  s.rule();
  s.row("Total (AUD, includes GST)", aud(fee), { bold: true });
  s.row("GST included", aud(gst));
  s.line(10);
  s.row("Status", f.status === "refunded" ? `REFUNDED ${day(f.refunded_at)}` : `PAID ${day(f.paid_at)}`, { bold: true });
  s.line(10); s.rule();
  s.wrap(`Supplied by ${env.legalName} (ABN ${env.abn}), trading as Tyrebiter: listing the seller's vehicle on the Tyrebiter marketplace. Tyrebiter doesn't sell the vehicle or act for the seller, and takes nothing from the price when it sells.`, 50, 495, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-${ref}.pdf` };
}

// A store's monthly payment (migration 49): our tax invoice to the business for its store page.
export async function storeInvoicePdf(paymentId: number): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: p } = await db.from("store_payments").select("*, stores(name, slug, owner_id, abn)").eq("id", paymentId).maybeSingle();
  if (!p) return null;
  const st = (p.stores || {}) as { name?: string; slug?: string; owner_id?: string; abn?: string | null };
  const { data: who } = await db.from("profiles").select("first_name, last_name, email, company_name, abn").eq("id", st.owner_id || "").maybeSingle();
  const amount = Number(p.amount), gst = Number(p.gst);
  const ref = `ST-${String(p.id).padStart(5, "0")}`;
  const { doc, sheet: s } = await newSheet();
  s.text("Tax invoice", 50, 26, { bold: true }); s.line(26);
  s.text(`Invoice ${ref}`, 50, 11, { bold: true }); s.text(`Issued ${day(p.paid_at)}`, 0, 10, { right: 545 }); s.line(24);
  s.text("Billed to", 50, 9, { color: MUTED }); s.text("Service", 300, 9, { color: MUTED }); s.line(14);
  const left = [who?.company_name, `${who?.first_name || ""} ${who?.last_name || ""}`.trim(), (who?.abn || st.abn) ? `ABN ${who?.abn || st.abn}` : null, who?.email].filter(Boolean) as string[];
  const right = ["Store page on Tyrebiter", st.name, st.slug ? `tyrebiter.com.au/stores/${st.slug}` : null, p.period_start && p.period_end ? `${day(p.period_start)} to ${day(p.period_end)}` : null].filter(Boolean) as string[];
  for (let k = 0; k < Math.max(left.length, right.length); k++) { if (left[k]) s.text(left[k], 50, 10); if (right[k]) s.text(right[k], 300, 10); s.line(14); }
  s.line(14); s.rule();
  const setup = Number(p.setup) || 0;
  if (setup > 0) s.row("Store setup (once)", aud(setup));
  s.row("Store page: one month", aud(amount - setup));
  s.rule();
  s.row("Total (AUD, includes GST)", aud(amount), { bold: true });
  s.row("GST included", aud(gst));
  s.line(10);
  s.row("Status", p.status === "refunded" ? "REFUNDED" : `PAID ${day(p.paid_at)}`, { bold: true });
  s.line(10); s.rule();
  s.wrap(`Supplied by ${env.legalName} (ABN ${env.abn}), trading as Tyrebiter: a branded store page on the Tyrebiter marketplace, by the month. Listings in the store pay their own listing fees. Tyrebiter doesn't sell the vehicles or act for the business.`, 50, 495, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-${ref}.pdf` };
}

// Certificate of sale: the buyer's proof that they own the vehicle. For an unregistered vehicle it's
// the ownership record (a bill of sale from the auction house); for a registered one it goes with the
// transfer of registration.
export async function saleCertificatePdf(invoiceId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: inv } = await db.from("invoices").select("id, ref, lot_id, buyer_id, price, sold_via, status, paid_at, lots(collect_from, title, year, make, model, variant, body, colour, vin, engine_no, rego_plate, rego_state, rego_expiry, registration, odometer, hours, suburb, state, statutory_warranty, ppsr_checked_at, ppsr_cert_no)").eq("id", invoiceId).maybeSingle();
  if (!inv || inv.status !== "paid") return null;
  const lot = (inv.lots || {}) as unknown as Record<string, string | number | null>;
  const [{ data: buyer }, { data: t }] = await Promise.all([
    db.from("profiles").select("first_name, last_name, street, suburb, state, postcode, company_name, abn").eq("id", inv.buyer_id).single(),
    db.from("ownership_transfers").select("registration, buyer_choice, transport, status, completed_at").eq("invoice_id", invoiceId).maybeSingle(),
  ]);
  const after = inv.sold_via === "after_auction" ? await afterSaleOf(invoiceId) : null;
  const { doc, sheet: s } = await newSheet();
  s.text("Certificate of sale", 50, 26, { bold: true }); s.line(26);
  s.text(`Sale ${inv.ref}  ·  Lot ${inv.lot_id}`, 50, 11, { bold: true }); s.text(`Paid in full ${day(inv.paid_at)}`, 0, 10, { right: 545 }); s.line(26);

  s.text("Buyer (new owner)", 50, 9, { color: MUTED }); s.line(14);
  for (const l of [buyer?.company_name ? `${buyer.company_name}${buyer.abn ? ` (ABN ${buyer.abn})` : ""}` : null, `${buyer?.first_name || ""} ${buyer?.last_name || ""}`.trim(), buyer?.street, [buyer?.suburb, buyer?.state, buyer?.postcode].filter(Boolean).join(" ")].filter(Boolean)) { s.text(l, 50, 11); s.line(15); }
  s.line(6);
  s.text("Seller", 50, 9, { color: MUTED }); s.line(14);
  s.text(`${env.legalName}, as agent for the owner`, 50, 11); s.line(15);
  s.line(10); s.rule();

  s.text("Vehicle", 50, 12, { bold: true }); s.line(18);
  const unreg = (t?.registration || lot.registration) !== "registered";
  const rows: [string, unknown][] = [
    ["Description", lot.title], ["Year, make, model", [lot.year, lot.make, lot.model, lot.variant].filter(Boolean).join(" ")], ["Body and colour", [lot.body, lot.colour].filter(Boolean).join(", ")],
    ["VIN / chassis number", lot.vin || "Not recorded"], ["Engine number", lot.engine_no || "Not recorded"],
    [unreg ? "Previous registration" : "Registration", lot.rego_plate ? `${lot.rego_plate} (${lot.rego_state || ""})` : unreg ? "None" : ""],
    ["Registration status", unreg || t?.buyer_choice === "unregistered" ? "Sold unregistered, without plates" : `Registered${lot.rego_expiry ? `, expires ${day(String(lot.rego_expiry))}` : ""}. To be transferred to the buyer.`],
    [lot.hours != null ? "Hours (as indicated)" : "Odometer (as indicated)", lot.hours != null ? `${Number(lot.hours).toLocaleString("en-AU")} hours` : lot.odometer != null ? `${Number(lot.odometer).toLocaleString("en-AU")} km` : "Not recorded"],
    ["Sale price", aud(Number(inv.price))], ["Sold by", soldBy(inv.sold_via)],
    ["Statutory warranty", after ? (after.warranty ? "Applies (see your contract)" : "None") : (lot.statutory_warranty as unknown) === true ? "Applies (see your paperwork)" : "None"], ["Collect from", lot.collect_from === "depot" ? `Our depot in ${lot.suburb || ""}, ${lot.state || ""}` : `The seller, in ${lot.suburb || ""}, ${lot.state || ""}`],
  ];
  for (const [k, v] of rows) s.row(k, safe(v));
  s.line(10); s.rule();
  s.wrap(`${env.legalName} sold this vehicle as agent for its owner under our Terms of Sale (${siteHost()}/terms), and has received payment in full. Ownership passes to the buyer named above. ${unreg ? "The vehicle is unregistered and must not be driven on a road without a permit; move it by carrier or trailer, or under a permit from the state transport authority. To register it, the new owner applies to their state transport authority with this certificate and any inspection that state requires." : "We lodge the seller's notice of disposal; the buyer puts the registration into their own name with their state's transport authority within the time it allows."} Keep this certificate with the vehicle's papers.`, 50, 495, 9);
  s.line(4);
  s.wrap(buyerNotice(lot, after), 50, 495, 8);
  s.line(8);
  s.wrap(`Issued ${day(new Date().toISOString())}. Check it at ${env.siteUrl.replace(/^https?:\/\//, "")} or call ${env.phone}, quoting ${inv.ref}.`, 50, 495, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-certificate-of-sale-${inv.ref}.pdf` };
}

// Settlement statement for a seller.
export async function statementPdf(payoutId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: p } = await db.from("seller_payouts").select("*, lots(title, vin), invoices(ref, created_at, collected_at)").eq("id", payoutId).maybeSingle();
  if (!p) return null;
  const { data: seller } = p.seller_id ? await db.from("profiles").select("first_name, last_name, email").eq("id", p.seller_id).single() : { data: null };
  const { doc, sheet: s } = await newSheet();
  s.text("Settlement statement", 50, 24, { bold: true }); s.line(26);
  s.text(`${p.lots?.title || ""}  ·  Lot ${p.lot_id}`, 50, 11, { bold: true }); s.line(16);
  if (p.lots?.vin) { s.text(`VIN ${p.lots.vin}`, 50, 10); s.line(14); }
  s.text(`Seller: ${seller ? `${seller.first_name || ""} ${seller.last_name || ""}` : ""}`, 50, 10); s.line(14);
  s.text(`Sale invoice ${p.invoices?.ref || ""} · sold ${day(p.invoices?.created_at)} · collected ${day(p.invoices?.collected_at) || "not yet"}`, 50, 10); s.line(24);
  s.rule();
  const forfeit = p.kind === "forfeit";
  s.row(forfeit ? "Deposit or cancellation fee the buyer forfeited" : "Sale price", aud(p.sale_price));
  if (!forfeit) {
    s.row("Less seller fee", `-${aud(p.seller_fee)}`);
    s.row("Less GST on seller fee", `-${aud(p.fee_gst)}`);
  }
  if (Number(p.lender_payout) > 0) s.row(`Less finance paid out to ${p.lender_name || "your lender"}${p.lender_ref ? ` (ref ${p.lender_ref})` : ""}`, `-${aud(p.lender_payout)}`);
  if (Number(p.other_deductions) > 0) s.row(`Less ${p.deductions_note || "other agreed costs"}`, `-${aud(p.other_deductions)}`);
  s.rule();
  s.row("Net amount to you", aud(p.net_amount), { bold: true });
  s.row("Status", p.status === "paid" ? `Paid ${day(p.paid_at)}${p.payment_ref ? ` · ref ${p.payment_ref}` : ""}` : p.status === "on_hold" ? `On hold: ${p.hold_reason || ""}` : p.status === "ready" ? "Ready to pay" : "Waiting for collection and the buyer's claim window");
  s.line(10);
  s.wrap(`Paid under your Seller Agency Agreement with ${env.legalName}. GST on our fee is a taxable supply by us; this statement is a tax invoice for that fee.`, 50, 495, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-settlement-${p.lot_id}.pdf` };
}

// The Seller Agency Agreement as the seller signed it on the sell form: what they told us, every clause, and their
// drawn signature (or typed name), with the date and time. Emailed to the seller and kept privately for staff.
export async function sellerAgreementPdf(o: {
  ref: string; version: string; signedName: string; signedAt: string; signature: { w: number; h: number; strokes: number[][] } | null;
  facts: [string, string][]; clauses: [string, string, string[]][]; title?: string;
}): Promise<Uint8Array> {
  const { doc, sheet } = await newSheet();
  let s = sheet;
  // the marketplace's seller terms (migration 44), or the agent model's agreement
  const title = o.title || "Seller Agency Agreement";
  const fresh = () => {
    const page = doc.addPage([595.28, 841.89]);
    s = new Sheet(page, s.font, s.bold);
    s.text(`${title} · ${o.ref}`, 50, 9, { color: MUTED });
    s.line(24);
  };
  const room = (h: number) => { if (s.y - h < 56) fresh(); };
  const strip = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"");
  const para = (t: string, size = 9, color = MUTED, x = 50, width = 495) => {
    const words = safe(strip(t)).split(/\s+/);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (s.font.widthOfTextAtSize(next, size) > width) { room(size + 3); s.text(cur, x, size, { color }); s.line(size + 3); cur = w; } else cur = next;
    }
    if (cur) { room(size + 3); s.text(cur, x, size, { color }); s.line(size + 3); }
  };
  s.text(title, 50, 22, { bold: true }); s.line(18);
  s.text(`${o.version}  ·  Reference ${o.ref}`, 50, 10, { color: MUTED }); s.line(24);
  s.text("What you told us", 50, 12, { bold: true }); s.line(16);
  for (const [k, v] of o.facts) {
    room(14);
    s.text(k, 50, 9, { color: MUTED });
    const val = safe(v);
    const fits = s.font.widthOfTextAtSize(val, 9) <= 330;
    if (fits) { s.text(val, 215, 9); s.line(13); } else { s.line(12); para(val, 9, INK, 215, 330); }
  }
  s.line(8);
  for (const [, title, paras] of o.clauses) {
    room(30);
    s.line(4);
    s.text(title, 50, 11, { bold: true }); s.line(15);
    for (const p of paras) { para(p); s.line(3); }
  }
  room(150);
  s.line(10); s.rule();
  s.text("Signed", 50, 12, { bold: true }); s.line(16);
  if (o.signature) {
    const scale = Math.min(240 / o.signature.w, 80 / o.signature.h);
    const top = s.y;
    for (const st of o.signature.strokes) {
      if (st.length < 4) continue;
      let d = "";
      for (let i = 0; i < st.length; i += 2) d += `${i ? " L" : "M"} ${(st[i] * scale).toFixed(1)} ${(st[i + 1] * scale).toFixed(1)}`;
      s.page.drawSvgPath(d, { x: 50, y: top, borderColor: INK, borderWidth: 1.4 });
    }
    s.line(80 + 8);
  }
  s.text(`${o.signedName}`, 50, 11, { bold: true }); s.line(14);
  s.text(`Signed electronically on ${new Date(o.signedAt).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "long", timeStyle: "short" })} (Brisbane time).`, 50, 9, { color: MUTED }); s.line(12);
  para("This isn't yet your appointment of us. Before anything is listed we verify your identity, and you sign your appointment of Tyrebiter on Queensland's approved form (Form 9) on your agreement page, with this agreement attached to it; we countersign it and email you a signed copy. Keep this copy for your records.", 8);
  return doc.save();
}

const strip = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");

// The seller's appointment of us on Queensland's approved form (Form 9) as they signed it (seller_agreements.appointment):
// the nine parts, the end of the approved form, Annexure A, both signatures and the dates. It's the signed copy the
// client must be given straight after signing (MDCA Act s 84): staff countersign first, then it's emailed. Until then
// it says it's waiting for our signature.
export async function appointmentPdf(agreementId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: ag } = await db.from("seller_agreements")
    .select("id, lot_id, appointment, signed_name, signed_at, countersigned_name, countersigned_at, copy_sent_at, ends_at, notice_at, notice_by")
    .eq("id", agreementId).maybeSingle();
  const a = (ag?.appointment || null) as Appointment | null;
  if (!ag || !a || !Array.isArray(a.parts)) return null;
  const ref = `ST-${ag.lot_id}-${String(ag.id).slice(0, 4).toUpperCase()}`;
  const { doc, sheet } = await newSheet();
  let s = sheet;
  const fresh = () => {
    const page = doc.addPage([595.28, 841.89]);
    s = new Sheet(page, s.font, s.bold);
    s.text(`Form 9 appointment  ·  ${ref}`, 50, 9, { color: MUTED });
    s.line(24);
  };
  const room = (h: number) => { if (s.y - h < 56) fresh(); };
  const split = (t: string, width: number, size: number, bold = false) => {
    const f = bold ? s.bold : s.font;
    const out: string[] = [];
    let cur = "";
    for (const w of safe(strip(t)).split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width && cur) { out.push(cur); cur = w; } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  const para = (t: string, o: { size?: number; color?: ReturnType<typeof rgb>; x?: number; width?: number; bold?: boolean } = {}) => {
    const size = o.size ?? 9;
    for (const ln of split(t, o.width ?? 495, size, o.bold)) { room(size + 3); s.text(ln, o.x ?? 50, size, { color: o.color ?? INK, bold: o.bold }); s.line(size + 3); }
  };
  // the form's statement to get legal advice, in a box: clear of the line above, the text inside it, room below
  const boxed = (t: string) => {
    const lines = split(t, 475, 10, true);
    const h = 10 + lines.length * 13;
    room(h + 26);
    s.line(8);
    const top = s.y + 4;
    s.page.drawRectangle({ x: 50, y: top - h, width: 495, height: h, borderColor: INK, borderWidth: 1.4 });
    s.line(9);
    for (const ln of lines) { s.text(ln, 60, 10, { bold: true }); s.line(13); }
    s.line(12);
  };
  const tick = (label: string, on: boolean) => {
    const lines = split(label, 460, 9);
    room(lines.length * 12 + 2);
    s.page.drawRectangle({ x: 52, y: s.y - 1, width: 8, height: 8, borderColor: INK, borderWidth: 0.8, color: on ? INK : undefined });
    if (on) s.text("X", 54, 7, { bold: true, color: rgb(1, 1, 1) });
    lines.forEach((ln, i) => { s.text(ln, 68, 9); s.line(i === lines.length - 1 ? 13 : 12); });
  };
  const row = (k: string, v: string) => {
    const left = split(k, 165, 9), right = split(v, 305, 9);
    const n = Math.max(left.length, right.length);
    room(n * 12 + 2);
    for (let i = 0; i < n; i++) { if (left[i]) s.text(left[i], 50, 9, { color: MUTED }); if (right[i]) s.text(right[i], 240, 9); s.line(12); }
    s.line(2);
  };

  s.text(a.title || "Appointment of motor dealer or chattel auctioneer", 50, 17, { bold: true }); s.line(16);
  s.text(`${a.act}  ·  Reference ${ref}`, 50, 9, { color: MUTED }); s.line(10);
  boxed(a.warning);
  for (const part of a.parts) {
    room(40);
    s.line(4); s.rule();
    s.text(part.title, 50, 11, { bold: true }); s.line(15);
    if (part.note) { para(part.note, { size: 8, color: MUTED }); s.line(2); }
    for (const it of part.items || []) {
      if (it.t === "head") { s.line(2); para(it.text, { size: 9, bold: true }); }
      else if (it.t === "text") { if (it.strong && part.id === "p9") boxed(it.text); else para(it.text, { bold: !!it.strong }); s.line(2); }
      else if (it.t === "rows") for (const [k, v] of it.rows) row(k, v);
      else if (it.t === "ticks") { for (const [label, on] of it.ticks) tick(label, on); s.line(2); }
    }
  }

  // Part 9's signatures
  room(170);
  s.line(6);
  s.text("Client", 50, 10, { bold: true }); s.line(14);
  const sig = a.signature;
  if (sig && Array.isArray(sig.strokes) && sig.w > 0 && sig.h > 0) {
    const scale = Math.min(220 / sig.w, 70 / sig.h);
    const top = s.y;
    for (const st of sig.strokes) {
      if (!Array.isArray(st) || st.length < 4) continue;
      let d = "";
      for (let i = 0; i + 1 < st.length; i += 2) d += `${i ? " L" : "M"} ${(Number(st[i]) * scale).toFixed(1)} ${(Number(st[i + 1]) * scale).toFixed(1)}`;
      s.page.drawSvgPath(d, { x: 50, y: top, borderColor: INK, borderWidth: 1.3 });
    }
    s.line(70 + 6);
  }
  s.text(ag.signed_name || "", 50, 10, { bold: true }); s.line(13);
  para(`Signed electronically by the client on ${when(ag.signed_at)} (Brisbane time).`, { size: 8.5, color: MUTED });
  s.line(8);
  s.text("Licensee", 50, 10, { bold: true }); s.line(14);
  if (ag.countersigned_at) {
    s.text(ag.countersigned_name || "", 50, 10, { bold: true }); s.line(13);
    para(`Signed electronically for ${env.legalName} by ${ag.countersigned_name}, who is authorised to sign for the licensee, on ${when(ag.countersigned_at)} (Brisbane time).`, { size: 8.5, color: MUTED });
  } else para("Waiting for the licensee's signature. This copy isn't the signed appointment yet.", { size: 9, bold: true });
  if (ag.copy_sent_at) para(`A copy of this signed appointment was given to the client by email on ${when(ag.copy_sent_at)} (Brisbane time).`, { size: 8.5, color: MUTED });
  if (ag.notice_at) para(`Written notice to end this appointment was given by ${ag.notice_by === "us" ? "the licensee" : "the client"} on ${when(ag.notice_at)} (Brisbane time). It ends on ${day(ag.ends_at)}.`, { size: 8.5, color: MUTED });
  s.line(8);
  para(FORM9_END, { size: 9, bold: true });

  // Annexure A, as the client read it
  fresh();
  s.text("Annexure A", 50, 9, { color: MUTED }); s.line(14);
  s.text("Tyrebiter Seller Agency Agreement", 50, 15, { bold: true }); s.line(16);
  s.text(a.agreementVersion || "", 50, 9, { color: MUTED }); s.line(18);
  for (const [, title, paras] of a.annexure || []) {
    room(30);
    s.line(4);
    para(title, { size: 10.5, bold: true }); s.line(1);
    for (const p of paras) { para(p, { color: MUTED }); s.line(3); }
  }
  if (!a.annexure?.length) para(`The Tyrebiter Seller Agency Agreement (${a.agreementVersion}) forms part of this appointment.`);
  return { bytes: await doc.save(), filename: `Tyrebiter-appointment-${ag.lot_id}.pdf` };
}

// The written contract for a sale after the auction (migration 26): the offer the seller agreed to, which the buyer
// signs on the offer page. It carries what the states ask a dealer's written contract to say: who we are and our
// licences, the vehicle, the price and every charge, the cooling-off period, the statutory warranty and where a repair
// goes, the buyer's rights (and that a waiver of them is void), and the state's own forms that come with it.
export async function afterSaleContractPdf(offerId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: o } = await db.from("second_chance_offers").select("*").eq("id", offerId).eq("kind", "after_auction").maybeSingle();
  if (!o) return null;
  const [{ data: lot }, { data: buyer }, { data: price }, { data: rows }] = await Promise.all([
    db.from("lots").select("collect_from, id, title, year, make, model, variant, body, colour, vin, engine_no, rego_plate, rego_state, rego_expiry, registration, odometer, hours, suburb, state, seller_type, gst_status, ppsr_checked_at, ppsr_cert_no").eq("id", o.lot_id).maybeSingle(),
    db.from("profiles").select("first_name, last_name, street, suburb, state, postcode, email, company_name, abn").eq("id", o.user_id).maybeSingle(),
    db.rpc("lot_price_breakdown", { p_lot: o.lot_id, p_price: o.amount }),
    db.from("settings").select("key, value").in("key", ["business", "auction", "fees", "selling"]),
  ]);
  if (!lot) return null;
  const { legalValues } = await import("@/content/legal");
  const v = legalValues(Object.fromEntries(((rows || []) as { key: string; value: Record<string, unknown> }[]).map((r) => [r.key, r.value])));
  const b = (price || {}) as Record<string, number>;
  const rule = (o.rule || null) as AfterRule | null;
  const st = String(o.state || rule?.state || lot.state || "");
  const docs = (o.docs || []) as { name: string }[];
  const ref = `TB-OFFER-${String(o.id).slice(0, 8).toUpperCase()}`;

  const { doc, sheet } = await newSheet();
  let s = sheet;
  const fresh = () => { const page = doc.addPage([595.28, 841.89]); s = new Sheet(page, s.font, s.bold); s.text(`Contract of sale · ${ref}`, 50, 9, { color: MUTED }); s.line(24); };
  const room = (h: number) => { if (s.y - h < 56) fresh(); };
  const para = (t: string, size = 9, color = MUTED) => {
    const words = safe(t).split(/\s+/);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (s.font.widthOfTextAtSize(next, size) > 495) { room(size + 3); s.text(cur, 50, size, { color }); s.line(size + 3); cur = w; } else cur = next;
    }
    if (cur) { room(size + 3); s.text(cur, 50, size, { color }); s.line(size + 3); }
  };
  const head = (t: string) => { room(34); s.line(6); s.text(t, 50, 12, { bold: true }); s.line(16); };
  const row = (k: string, val: string, bold = false) => { room(16); s.row(k, safe(val), { bold }); };

  s.text("Contract of sale", 50, 24, { bold: true }); s.line(20);
  s.text(`After the auction, by agreement  ·  ${ref}`, 50, 10, { color: MUTED }); s.line(10);

  head("The parties");
  // Queensland's MDCA Act s 74 covers any sale by a licensee in the course of its business, not only a sale under
  // the hammer, so an after-auction sale there names the owner too (docs/legal-basis.md section 12).
  const ownerNamed = namesOwner(st) ? await ownerNameOf(o.lot_id) : null;
  para(`Seller: ${env.legalName} (ABN ${env.abn}), licensed as ${v.LICENCES}, ${env.address}, as agent for the owner of the vehicle. ${ownerNamed ? `The owner is ${ownerNamed}; section 74 of the Motor Dealers and Chattel Auctioneers Act 2014 (Qld) requires us to name them to you. We don't give out their address or phone number.` : "We don't name the owner, to protect their privacy;"} we're responsible to you for this sale as these terms say.`, 9, INK);
  s.line(2);
  const who = [buyer?.company_name ? `${buyer.company_name}${buyer.abn ? ` (ABN ${buyer.abn})` : ""}` : null, `${buyer?.first_name || ""} ${buyer?.last_name || ""}`.trim(),
    [buyer?.street, buyer?.suburb, buyer?.state, buyer?.postcode].filter(Boolean).join(" "), buyer?.email].filter(Boolean).join(", ");
  para(`Buyer: ${who}.`, 9, INK);

  head("The vehicle");
  const unreg = lot.registration !== "registered";
  row("Description", lot.title);
  row("Year, make, model", [lot.year, lot.make, lot.model, lot.variant].filter(Boolean).join(" "));
  if (lot.body || lot.colour) row("Body and colour", [lot.body, lot.colour].filter(Boolean).join(", "));
  row("VIN / chassis number", lot.vin || "Not recorded");
  row("Engine number", lot.engine_no || "Not recorded");
  row("Registration", unreg ? "Unregistered: sold without plates" : `${lot.rego_plate || ""} (${lot.rego_state || ""})${lot.rego_expiry ? `, expires ${day(lot.rego_expiry)}` : ""}`);
  row(lot.hours != null ? "Hours (as indicated)" : "Odometer (as indicated)", lot.hours != null ? `${Number(lot.hours).toLocaleString("en-AU")} hours` : lot.odometer != null ? `${Number(lot.odometer).toLocaleString("en-AU")} km` : "Not recorded");
  row("Collect it from", lot.collect_from === "depot" ? `Our depot in ${lot.suburb || ""}, ${lot.state || ""}` : `The seller, in ${lot.suburb || ""}, ${lot.state || ""}`);
  if (lot.ppsr_checked_at) row("PPSR search", `${day(lot.ppsr_checked_at)}${lot.ppsr_cert_no ? `, certificate ${lot.ppsr_cert_no}` : ""}`);

  head("The price");
  const privateSale = lot.gst_status !== "inc";
  row(`Vehicle price${privateSale ? " (private sale, no GST)" : " (includes GST)"}`, aud(o.amount));
  row(Number(b.transport) > 0 ? `Buyer's premium (includes ${aud(b.transport)} transport to our depot)` : "Buyer's premium", aud(b.premium));
  row("GST on the buyer's premium", aud(b.gst));
  if (Number(b.admin_fee) > 0) row("Administration fee (includes GST)", aud(b.admin_fee));
  row("All-in price", aud(b.total), true);
  para("There's no surcharge, deposit or other charge. Transfer fees and stamp duty for the registration are paid by you to the state, as for any vehicle you buy.");

  head("How it's sold");
  para(`After the auction, by agreement (private treaty), not by auction. The owner agreed to sell for this price in writing after the auction. ${o.consultant || "Our consultant"} made this offer for ${env.legalName} on ${when(o.created_at)} (Brisbane time), open until ${when(o.expires_at)}. The contract is made when you sign it on the offer page, by typing your name; you get this copy as signed.`, 9, INK);

  head("Cooling-off");
  if (rule && rule.cooling_days > 0 && o.cooling_off_until) {
    para(`You can change your mind until ${stateTime(o.cooling_off_until, rule.tz, rule.state)}: cancel on the offer page, free. Nothing is invoiced or taken before then. ${rule.cooling_law || ""}`, 9, INK);
  } else {
    para(coolingLine(rule, null) || "No cooling-off period applies.", 9, INK);
    if (rule && rule.cooling_days > 0) para(`It's worked out in ${STATE_NAMES[st] || st} time and starts when you sign. Nothing is invoiced or taken before it ends, and cancelling is free.`);
  }

  head("Statutory warranty");
  para(afterWarrantyLine(o), 9, INK);
  if (o.warranty) para(`For a repair under it, call us on ${env.phone} or email ${env.supportEmail}, quoting ${ref}: we arrange it, and the vehicle may be delivered for repair to any of our business premises (our depots), or wherever we agree with you.`);

  head("Your consumer rights");
  para(consumerRights("after", (lot.seller_type as SellerType | null) ?? null), 9, INK);
  para("Any term of this contract or our terms that purports to exclude, restrict or waive a right you have under your state's motor dealer laws or the Australian Consumer Law is void, unless that law allows it.");

  head("Payment, transfer and collection");
  para(`Once the sale is final (when you sign, or when your cooling-off period ends), we email your tax invoice. Pay the all-in price by PayID or bank transfer within ${v.PAY_DAYS} business days, quoting the invoice number, from an account in your name (or your lender pays us). We never change our bank details by email or text. Ownership passes to you when we receive full payment. Then our transport partner brings the vehicle to the depot, the registration is transferred into your name, and you collect it with a release code. Our Terms of Sale (${siteHost()}/terms) apply to this sale as they do to a sale by auction, except where this contract or your state's law says otherwise.`);

  head("Paperwork with this contract");
  para(docs.length ? docs.map((d, i) => `${i + 1}. ${d.name}`).join("   ") : `None: in ${STATE_NAMES[st] || st || "this state"}, this contract is the paperwork.`, 9, INK);

  head("Signed");
  para(`For ${env.legalName}: ${o.consultant || ""}, ${when(o.created_at)} (Brisbane time).`, 9, INK);
  if (o.signed_name && o.accepted_at) para(`Buyer: ${o.signed_name}, signed electronically on ${when(o.accepted_at)} (Brisbane time), under terms version ${o.terms_version || ""}.`, 9, INK);
  else para("Buyer: not signed yet. Sign on the offer page to accept.", 9, INK);
  s.line(6);
  para("Keep this copy with the vehicle's papers.", 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-contract-${ref}.pdf` };
}

/** The winning bidder's sale contract: the record of the contract made at the fall of the hammer, with the
 *  statement and notices the vehicle's own state requires. It records the sale; it never makes it. See
 *  src/lib/buyerContract.ts and docs/legal-basis.md section 12. */
export async function buyerContractPdf(invoiceId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = supabaseAdmin();
  const { data: inv } = await db.from("invoices").select("id, ref, lot_id, buyer_id, price, premium, transport, gst, admin_fee, total, sold_via, terms_version, created_at, buyer_business, buyer_ack_name, buyer_ack_at, buyer_ack_signature")
    .eq("id", invoiceId).maybeSingle();
  if (!inv || inv.sold_via === "after_auction") return null; // an after-auction sale has its own signed contract
  const [{ data: lot }, { data: buyer }, { data: rows }] = await Promise.all([
    db.from("lots").select("collect_from, id, title, year, make, model, variant, body, colour, vin, engine_no, rego_plate, rego_state, rego_expiry, registration, odometer, hours, build_date, compliance_date, suburb, state, seller_type, statutory_warranty, write_off_status, ppsr_checked_at, ppsr_cert_no, disclosures, sale_id, sold_at").eq("id", inv.lot_id).maybeSingle(),
    db.from("profiles").select("first_name, last_name, street, suburb, state, postcode, email, company_name, abn").eq("id", inv.buyer_id).maybeSingle(),
    db.from("settings").select("key, value").in("key", ["business", "fees", "selling"]),
  ]);
  if (!lot) return null;
  const { data: sale } = lot.sale_id ? await db.from("sales").select("title, auctioneer, starts_at").eq("id", lot.sale_id).maybeSingle() : { data: null };
  const { legalValues, TERMS_VERSION_LABEL } = await import("@/content/legal");
  const v = legalValues(Object.fromEntries(((rows || []) as { key: string; value: Record<string, unknown> }[]).map((r) => [r.key, r.value])));

  const st = String(lot.state || "");
  const rule = ruleFor(st);
  const owner = rule.namesOwner ? await ownerNameOf(inv.lot_id) : null;
  const d = (lot.disclosures || {}) as Record<string, string>;
  const facts = {
    state: st, odometer: lot.odometer as number | null,
    odometerConcerns: d.odometer_concerns === "yes" ? true : d.odometer_concerns === "no" ? false : null,
    odometerDetails: d.odometer_details || null,
    engineReplaced: d.engine_replaced === "yes" ? true : d.engine_replaced === "no" ? false : null,
    engineReplacedWhen: d.engine_replaced_when || null,
  };

  const { doc, sheet } = await newSheet();
  let s = sheet;
  const fresh = () => { const page = doc.addPage([595.28, 841.89]); s = new Sheet(page, s.font, s.bold); s.text(`Sale contract · ${inv.ref}`, 50, 9, { color: MUTED }); s.line(24); };
  const room = (h: number) => { if (s.y - h < 56) fresh(); };
  const para = (t: string, size = 9, color = MUTED) => {
    const words = safe(t).split(/\s+/);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (s.font.widthOfTextAtSize(next, size) > 495) { room(size + 3); s.text(cur, 50, size, { color }); s.line(size + 3); cur = w; } else cur = next;
    }
    if (cur) { room(size + 3); s.text(cur, 50, size, { color }); s.line(size + 3); }
  };
  const head = (t: string) => { room(34); s.line(6); s.text(t, 50, 12, { bold: true }); s.line(16); };
  const row = (k: string, val: string, bold = false) => { room(16); s.row(k, safe(val), { bold }); };

  s.text("Contract of sale", 50, 24, { bold: true }); s.line(20);
  s.text(`Sold at auction  ·  ${inv.ref}  ·  Lot ${inv.lot_id}`, 50, 10, { color: MUTED }); s.line(12);
  para(soldLine(sale?.auctioneer as string | null, when(lot.sold_at as string | null) || when(inv.created_at)), 10, INK);

  head("The parties");
  para(`Seller: ${env.legalName} (ABN ${env.abn}), licensed as ${v.LICENCES}, ${env.address}, as agent for the owner of the vehicle.`, 9, INK);
  if (owner) para(`The owner of the vehicle immediately before this sale was ${owner}. Section 74 of the Motor Dealers and Chattel Auctioneers Act 2014 (Qld) requires us to give you this particular. We do not give out the owner's address or phone number, and nobody is told who they are before or during the auction.`, 9, INK);
  s.line(2);
  const bname = inv.buyer_business || (buyer?.company_name ? `${buyer.company_name}${buyer.abn ? ` (ABN ${buyer.abn})` : ""}` : null);
  para(`Buyer: ${[bname, `${buyer?.first_name || ""} ${buyer?.last_name || ""}`.trim(), buyer?.street, [buyer?.suburb, buyer?.state, buyer?.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ")}`, 9, INK);

  head("The vehicle");
  const unreg = lot.registration !== "registered";
  row("Description", String(lot.title || ""));
  row("Year, make, model", [lot.year, lot.make, lot.model, lot.variant].filter(Boolean).join(" "));
  row("Body and colour", [lot.body, lot.colour].filter(Boolean).join(", "));
  row("Identification number (VIN/chassis)", String(lot.vin || "Not recorded"));
  row("Engine number", String(lot.engine_no || "Not recorded"));
  row("Built", String(lot.build_date || lot.compliance_date || lot.year || "Not recorded"));
  row(unreg ? "Previous registration" : "Registration", lot.rego_plate ? `${lot.rego_plate} (${lot.rego_state || ""})` : unreg ? "None" : "Not recorded");
  row("Registration status", unreg ? "Sold unregistered, without plates" : `Registered${lot.rego_expiry ? `, expires ${day(String(lot.rego_expiry))}` : ""}`);
  row("Write-off history", lot.write_off_status === "none" || !lot.write_off_status ? "No write-off recorded" : String(lot.write_off_status));
  s.line(4);
  para(lot.hours != null ? `Hours (as indicated): ${Number(lot.hours).toLocaleString("en-AU")}. We cannot verify the true hours run.` : `Odometer: ${odometerLine(facts)}`, 9, INK);
  para(engineLine(facts), 9, INK);
  if (lot.ppsr_checked_at) para(`We searched the PPSR on ${day(String(lot.ppsr_checked_at))}${lot.ppsr_cert_no ? ` (certificate ${lot.ppsr_cert_no})` : ""}. Any finance it showed is paid out of the sale proceeds.`);

  head("The price");
  row("Hammer price", aud(Number(inv.price)), true);
  row("Buyer's premium", aud(Number(inv.premium)));
  if (Number(inv.transport)) row("  including transport to our depot", aud(Number(inv.transport)));
  row("GST", aud(Number(inv.gst)));
  if (Number(inv.admin_fee) > 0) row("Administration fee", aud(Number(inv.admin_fee)));
  row("Total payable (all-in)", aud(Number(inv.total)), true);
  s.line(4);
  para(`The all-in total is what you agreed to pay. It was shown beside every bid and every estimate before you bid. Date of this statement: ${day(new Date().toISOString())}.`);

  head("How it was sold, and what that means for your rights");
  para(`This was a sale by auction. Each lot is a separate contract, made at the fall of the hammer. Your contract was complete when the hammer fell, on the Terms of Sale you accepted before bidding (version ${inv.terms_version || TERMS_VERSION_LABEL}) and the auction conditions you accepted before entering the room.`, 9, INK);
  para(consumerRights("auction", (lot.seller_type as SellerType | null) ?? null), 9, INK);
  para(rule.notice || "", 9, INK);
  para("Any term of this contract or our terms that purports to exclude, restrict or waive a right you have under your state's motor dealer laws or the Australian Consumer Law is void, unless that law allows it.");

  head("Paying, transfer and collection");
  para(`Pay the all-in total by PayID, bank transfer or BPAY within ${v.PAY_DAYS} business days, quoting ${inv.ref}, from an account in your name (or your lender pays us). We never change our bank details by email or text. Ownership passes to you when we receive payment in full. ${lot.collect_from === "depot" ? `Our transport partner then brings the vehicle to our depot in ${lot.suburb || ""}, ${lot.state || ""}, and you collect it there with a release code.` : `We then lodge the seller's notice of disposal, agree a collection time with the seller and send you the address and a release code: you collect it from the seller in ${lot.suburb || ""}, ${lot.state || ""}, check it against the listing, then give the code. Never pay the seller anything.`} You put the registration into your own name with your state's transport authority within the time it allows.`);

  head(rule.signed && rule.document ? `Signed: ${rule.document}` : "Acknowledgement");
  para(ACK_TEXT, 9, INK);
  s.line(2);
  para(`For ${env.legalName}: ${sale?.auctioneer || "our licensed auctioneer"}, at the fall of the hammer.`, 9, INK);
  if (inv.buyer_ack_name && inv.buyer_ack_at) {
    // The drawn signature, redrawn here from the checked stroke numbers rather than from anything the browser sent.
    const sig = inv.buyer_ack_signature as { w: number; h: number; strokes: number[][] } | null;
    if (sig?.strokes?.length) {
      room(100);
      const scale = Math.min(200 / sig.w, 64 / sig.h);
      const top = s.y;
      for (const st of sig.strokes) {
        if (st.length < 4) continue;
        let d = "";
        for (let i = 0; i < st.length; i += 2) d += `${i ? " L" : "M"} ${(st[i] * scale).toFixed(1)} ${(st[i + 1] * scale).toFixed(1)}`;
        s.page.drawSvgPath(d, { x: 50, y: top, borderColor: INK, borderWidth: 1.4 });
      }
      s.line(64 + 8);
    }
    para(`Buyer: ${inv.buyer_ack_name}`, 10, INK);
    para(`Dated ${day(inv.buyer_ack_at as string)}. Signed electronically on ${when(inv.buyer_ack_at as string)} (Brisbane time)${sig?.strokes?.length ? ", with the signature drawn above" : ""}.`, 9, INK);
  } else para("Buyer: not signed yet. Sign it on your invoice page.", 9, INK);
  para(ackNote(st));
  s.line(6);
  para(`Issued ${day(new Date().toISOString())} by ${env.legalName}. Questions: ${env.phone} or ${env.supportEmail}, quoting ${inv.ref}. Keep this with the vehicle's papers.`, 8);
  return { bytes: await doc.save(), filename: `Tyrebiter-sale-contract-${inv.ref}.pdf` };
}
