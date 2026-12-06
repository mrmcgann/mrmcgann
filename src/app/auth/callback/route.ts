import { currentUser } from "@/lib/auth";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { acceptCurrentTerms } from "@/lib/terms";
import { safePath } from "@/lib/safePath";
import { REF_COOKIE } from "@/lib/creators";
import { claimAndClear } from "@/lib/creatorsServer";

// Handles email confirmation and password-reset links.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = safePath(url.searchParams.get("next"));
  let joined: string | null = null;
  if (code) {
    const db = await supabaseServer();
    await db.auth.exchangeCodeForSession(code);
    const user = await currentUser(db);
    if (user && next === "/join") {
      await acceptCurrentTerms(user.id);
      joined = user.id;
    }
  }
  const res = NextResponse.redirect(new URL(next, url.origin));
  // joining: count them for the creator whose link they used first, or whose code they typed (creator agreement 6.2)
  if (joined) await claimAndClear(joined, req.cookies.get(REF_COOKIE)?.value, res);
  return res;
}
