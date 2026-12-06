import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { creatorStatementPdf } from "@/lib/pdf";
import { isMonthKey, type CreatorStatement } from "@/lib/creators";

// A creator's statement for a month, as a PDF: /api/creators/statement?m=2026-11 for your own, and staff add &c=<creator>.
// creator_statement() checks who's asking (the creator themselves, or a two-step admin), so this route never decides.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const month = url.searchParams.get("m");
  if (!isMonthKey(month)) return new Response("Choose a month", { status: 400 });
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return new Response("Sign in first", { status: 401 });
  let creator = url.searchParams.get("c");
  if (creator && !/^[0-9a-f-]{36}$/i.test(creator)) return new Response("Not found", { status: 404 });
  if (!creator) {
    const { data } = await db.rpc("my_creator");
    creator = (data as { id?: string } | null)?.id || null;
    if (!creator) return new Response("Not found", { status: 404 });
  }
  const { data, error } = await db.rpc("creator_statement", { p_creator: creator, p_month: `${month}-01` });
  if (error || !data) return new Response(error?.message.includes("forbidden") ? "Not allowed" : "Not found", { status: error?.message.includes("forbidden") ? 403 : 404 });
  const pdf = await creatorStatementPdf(data as CreatorStatement);
  return new Response(Buffer.from(pdf.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.filename}"`, "Cache-Control": "private, no-store" } });
}
