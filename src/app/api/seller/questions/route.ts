import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail, friendly } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { kickOutbox } from "@/lib/notify";
import { revalidateTag } from "next/cache";

// The seller's questions (migration 51): GET the open ones and the last 30 days' answers; POST { id, answer } answers one
// on the listing for everyone (the asker is told).
export async function GET() {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const { data, error } = await db.rpc("seller_questions");
  return error ? fail("We couldn't load your questions.") : json({ questions: data || [] });
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`answer:${user.id}`, 60, 3600))) return fail("Too many answers in an hour. Try again soon.", 429);
  const { error } = await db.rpc("seller_answer_question", { p_id: String(b.id || ""), p_answer: String(b.answer || "") });
  if (error) return fail(friendly(error.message));
  revalidateTag("lots");
  kickOutbox();
  return json({ ok: true });
}
