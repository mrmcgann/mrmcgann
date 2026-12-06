import "server-only";
import crypto from "node:crypto";
import { unstable_cache } from "next/cache";
import type { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { signingSecret } from "@/lib/secret";
import { reportLater } from "@/lib/errors";
import { isCode, LINK_DAYS, REF_COOKIE } from "@/lib/creators";

// The creator link a browser used first (creator agreement clause 6.2): "code.seconds.signature" in an http-only
// cookie for 30 days, signed so nobody can make one up or move its date. It only counts if the person opens an
// account (creator_claim() in the database decides, as they join).

const sign = (code: string, at: number) =>
  crypto.createHmac("sha256", signingSecret("creator-ref")).update(`creator-ref|${code}|${at}`).digest("base64url").slice(0, 32);

export const REF_COOKIE_OPTS = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: LINK_DAYS * 86400 };

export function refCookieValue(code: string, at = Math.floor(Date.now() / 1000)): string {
  return `${code}.${at}.${sign(code, at)}`;
}

/** The link's code and when it was used, if the cookie is ours, unchanged and under 30 days old. */
export function readRefCookie(value: string | null | undefined): { code: string; at: Date } | null {
  const m = /^([a-z0-9-]{3,24})\.(\d{9,11})\.([A-Za-z0-9_-]{32})$/.exec(String(value ?? ""));
  if (!m || !isCode(m[1])) return null;
  const at = Number(m[2]);
  let want: string;
  try { want = sign(m[1], at); } catch { return null; }
  if (!crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[3]))) return null;
  if (at * 1000 > Date.now() + 5 * 60_000 || at * 1000 < Date.now() - LINK_DAYS * 86400_000) return null;
  return { code: m[1], at: new Date(at * 1000) };
}

/** Whether a code is an active creator's. Cached for five minutes per code, so a post that takes off doesn't send a
 *  database query per click; staff changes clear it (tag "creators"). */
export const creatorActive = unstable_cache(async (code: string): Promise<boolean> => {
  const { data } = await supabaseAdmin().from("creators").select("status").eq("code", code).maybeSingle();
  return data?.status === "active";
}, ["creator-active"], { revalidate: 300, tags: ["creators"] });

/** As someone joins: count them for the creator whose link they used first, or whose code they typed on the sign-up
 *  form. Never throws (joining must work whatever happens here); returns the database's answer. */
export async function claimReferral(userId: string, cookie: string | null | undefined): Promise<string> {
  try {
    const ref = readRefCookie(cookie);
    const { data, error } = await supabaseAdmin().rpc("creator_claim", { p_member: userId, p_code: ref?.code ?? null, p_used_at: ref?.at.toISOString() ?? null });
    if (error) throw new Error(error.message);
    return String(data || "none");
  } catch (e) {
    reportLater({ source: "server", name: "Creator referral not recorded", message: String((e as Error)?.message || e) });
    return "error";
  }
}

/** claimReferral, then the cookie goes (it has done its job, or it never can: an existing member, an ended creator). */
export async function claimAndClear(userId: string, cookie: string | null | undefined, res: NextResponse): Promise<string> {
  const result = await claimReferral(userId, cookie);
  if (cookie && result !== "error") res.cookies.set(REF_COOKIE, "", { ...REF_COOKIE_OPTS, maxAge: 0 });
  return result;
}
