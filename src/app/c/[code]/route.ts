import { NextResponse, type NextRequest } from "next/server";
import { safePath } from "@/lib/safePath";
import { cleanCode, isCode, landingPath, REF_COOKIE } from "@/lib/creators";
import { creatorActive, readRefCookie, refCookieValue, REF_COOKIE_OPTS } from "@/lib/creatorsServer";

export const dynamic = "force-dynamic";

// A creator's link: /c/bigrigdave, or /c/bigrigdave?to=/lot/1234 for a truck. It notes which creator's link this browser
// used first (creator agreement clause 6.2: the first link counts, for 30 days) and goes to the page. The note counts
// only if the person opens an account (creator_claim, as they join); nothing about the visitor is stored here. An
// ended creator's link still opens the site but notes nothing (clause 11.3).
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const url = new URL(req.url);
  let code = "";
  try { code = cleanCode(decodeURIComponent(raw)); } catch { /* not a code */ }
  const to = safePath(url.searchParams.get("to"), "/");
  const ok = isCode(code);
  const res = NextResponse.redirect(new URL(ok ? landingPath(to, code) : to, url.origin));
  res.headers.set("Cache-Control", "private, no-store");
  if (!ok) return res;
  try {
    const first = readRefCookie(req.cookies.get(REF_COOKIE)?.value);
    if (first && (first.code === code || (await creatorActive(first.code)))) return res;
    if (await creatorActive(code)) res.cookies.set(REF_COOKIE, refCookieValue(code), REF_COOKIE_OPTS);
  } catch {
    // the link still takes them to the page
  }
  return res;
}
