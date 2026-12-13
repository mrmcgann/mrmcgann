import { NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { allow, clientIp } from "@/lib/ratelimit";
import { adLinkOk, adTarget, isSpot } from "@/lib/ads";
import { personClicked } from "@/lib/traffic";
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

  const target = adTarget(link, spot, env.siteUrl);
  if (!target) return home();

  // Count people, once in a while: no bots, link previews or browser prefetches, and at most 5 an hour per network.
  const h = req.headers;
  if (personClicked(h.get("user-agent"), [h.get("purpose"), h.get("sec-purpose"), h.get("x-purpose")]) && isSpot(spot)) {
    const ip = await clientIp();
    after(async () => {
      if (!(await allow(`adclick:${n}:${ip}`, 5, 3600))) return;
      await supabaseAdmin().rpc("ad_count", { p_banner: n, p_spot: spot, p_what: "click" });
    });
  }
  const res = NextResponse.redirect(target, 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
