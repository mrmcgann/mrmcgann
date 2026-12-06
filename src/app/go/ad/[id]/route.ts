import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { allow, clientIp } from "@/lib/ratelimit";
import { adLinkOk, isSpot, withUtm } from "@/lib/ads";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

// A click on one of our banners (migration 43): counted on the day's total for that banner and spot, then sent on to
// the advertiser's page (tagged so they can see it came from us) or ours. The link is read here, on the server, so it
// never needs to be in the page. A banner that has finished or been stopped goes to our home page instead.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  const spot = new URL(req.url).searchParams.get("s");
  const home = () => { const r = NextResponse.redirect(new URL("/", env.siteUrl), 302); r.headers.set("Cache-Control", "no-store"); return r; };
  if (!Number.isSafeInteger(n) || n <= 0) return home();
  const db = supabaseAdmin();
  const { data } = await db.from("ad_banners").select("id, active, starts_at, ends_at, ad_banner_private(link)").eq("id", n).maybeSingle();
  const now = Date.now();
  const priv = data?.ad_banner_private as { link?: string } | { link?: string }[] | null | undefined;
  const link = (Array.isArray(priv) ? priv[0]?.link : priv?.link) || "";
  const runs = !!data && data.active && new Date(data.starts_at).getTime() <= now && (!data.ends_at || new Date(data.ends_at).getTime() > now);
  if (!runs || !adLinkOk(link)) return home();

  // Count people, once in a while: no bots, link previews or browser prefetches, and at most 5 an hour per network.
  const ua = req.headers.get("user-agent") || "";
  const prefetch = /prefetch|prerender/i.test(`${req.headers.get("purpose") || ""} ${req.headers.get("sec-purpose") || ""} ${req.headers.get("x-purpose") || ""}`);
  const bot = !ua || /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|curl|wget|python|headless/i.test(ua);
  if (!prefetch && !bot && isSpot(spot)) {
    const ip = await clientIp();
    after(async () => {
      if (!(await allow(`adclick:${n}:${ip}`, 5, 3600))) return;
      await supabaseAdmin().rpc("ad_count", { p_banner: n, p_spot: spot, p_what: "click" });
    });
  }
  let res: NextResponse;
  try { res = NextResponse.redirect(link.startsWith("/") ? new URL(link, env.siteUrl) : new URL(isSpot(spot) ? withUtm(link, spot) : link), 302); } catch { return home(); }
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
