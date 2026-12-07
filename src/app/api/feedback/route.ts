import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { RATING_KEYS, commentProblem, feedbackError, type Rating } from "@/lib/feedback";
import { revalidateTag } from "next/cache";
import { kickOutbox } from "@/lib/notify";

// Feedback after a marketplace sale (migration 48).
// POST { invoiceId, rating, comment } leaves it (or changes it, within 30 days); { id, reply } replies once to feedback
// about you; { id, report } reports feedback about you to our team.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`feedback:${user.id}`, 30, 3600))) return fail("Too many tries. Try again in a while.", 429);
  let error: { message: string } | null = null;
  if (b.invoiceId) {
    if (!RATING_KEYS.includes(b.rating as Rating)) return fail("Choose positive, neutral or negative.");
    const problem = commentProblem(String(b.comment || ""));
    if (problem) return fail(problem);
    ({ error } = await db.rpc("leave_feedback", { p_invoice: String(b.invoiceId), p_rating: b.rating, p_comment: String(b.comment) }));
  } else if (b.id && typeof b.reply === "string") {
    const problem = commentProblem(b.reply);
    if (problem && b.reply.trim().length >= 1) return fail(problem.replace("Say a few words about the trade.", "Write a short reply."));
    ({ error } = await db.rpc("reply_feedback", { p_id: Number(b.id), p_reply: b.reply }));
  } else if (b.id && typeof b.report === "string") {
    if (b.report.trim().length < 10) return fail("Tell us which rule it breaks, and why.");
    ({ error } = await db.rpc("report_feedback", { p_id: Number(b.id), p_note: b.report }));
  } else return fail("Nothing to do.");
  if (error) return fail(feedbackError(error.message));
  revalidateTag("members");
  kickOutbox();
  return json({ ok: true });
}
