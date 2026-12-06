import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { fail } from "@/lib/api";
import { listingFeeInvoicePdf } from "@/lib/pdf";

// The seller's tax invoice for a listing fee (their own only: RLS on listing_fees decides what they can see).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const { data: mine } = await db.from("listing_fees").select("id").eq("id", Number(id)).maybeSingle();
  if (!mine) return fail("Not found", 404);
  const pdf = await listingFeeInvoicePdf(Number(id));
  if (!pdf) return fail("Not found", 404);
  return new Response(Buffer.from(pdf.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.filename}"`, "Cache-Control": "private, no-store" } });
}
