import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { fail } from "@/lib/api";
import { gstReceiptPdf } from "@/lib/pdf";
import type { GstReceiptRow } from "@/lib/paper";

// A member's GST receipt for a month (?m=2026-12): the fees charged that month that have no tax invoice of their own.
// my_gst_receipt() reads the member's own only, and only once the month has ended.
export async function GET(req: Request) {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const month = new URL(req.url).searchParams.get("m") || "";
  const { data } = await db.rpc("my_gst_receipt", { p_month: month });
  if (!data) return fail("Not found", 404);
  const pdf = await gstReceiptPdf(data as GstReceiptRow);
  return new Response(Buffer.from(pdf.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.filename}"`, "Cache-Control": "private, no-store" } });
}
