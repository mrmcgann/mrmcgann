import { adminApi, audit } from "@/lib/admin";
import { toCsv, csvResponse } from "@/lib/csv";

type Sheet = { name: string; head: string[]; rows: (string | null)[][] };

// Leads as a spreadsheet (for invoicing partners). The database writes every cell (admin_leads_csv, migration 58), so
// the API's /api/admin-export/leads gives the same file; formulas never run (toCsv).
export async function GET(req: Request) {
  const { s: sess, error: denied } = await adminApi();
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  await audit(sess.user?.id, "export leads", null, Object.fromEntries(params), "ok");
  const { data, error } = await sess.supabase.rpc("admin_leads_csv", { p_kind: params.get("kind") || null });
  if (error || !data) return new Response("Couldn't make the spreadsheet. Please try again.", { status: 500, headers: { "Cache-Control": "no-store" } });
  const sheet = data as Sheet;
  return csvResponse(sheet.name, toCsv(sheet.head, sheet.rows));
}
