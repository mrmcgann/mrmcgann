import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { json, fail } from "@/lib/api";
import { allow } from "@/lib/ratelimit";
import { feedbackError, memberNameProblem } from "@/lib/feedback";
import { revalidateTag } from "next/cache";

// A member chooses their member name (migration 48): POST { name }.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`member-name:${user.id}`, 20, 3600))) return fail("Too many tries. Try again in a while.", 429);
  const name = String(b.name || "").trim();
  const problem = memberNameProblem(name);
  if (problem) return fail(problem);
  const { data, error } = await db.rpc("set_member_name", { p_name: name });
  if (error) return fail(feedbackError(error.message));
  revalidateTag("members");
  return json({ ok: true, name: data });
}
