import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { userFromToken } from "@/lib/links";
import { NotifySettings } from "@/components/NotifySettings";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace } from "@/lib/marketplace";
import { ALERTS_PAGE as W } from "@/lib/pageWords";

export const metadata: Metadata = { title: W.title, robots: { index: false } };
export const dynamic = "force-dynamic";

// Opened from the link in any alert email or SMS. No sign-in needed.
export default async function ManageAlerts({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;
  const done = (await searchParams).done === "1";
  const userId = userFromToken(token);
  const { data: p } = userId ? await supabaseAdmin().from("profiles").select("email, notify, remind_default").eq("id", userId).is("deleted_at", null).maybeSingle() : { data: null };
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  return (
    <div className="wrap" style={{ maxWidth: 720, padding: "clamp(40px,6vw,72px) 16px" }}>
      {!p ? <div className="notice bad" data-testid="alerts-invalid">{W.invalid}</div> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <h1 className="d2">{W.heading}</h1>
          {done && <div className="notice ok" role="status" data-testid="alerts-stopped">{W.stopped}</div>}
          <p className="muted">{W.forEmail(p.email)}</p>
          <form action={`/api/unsubscribe?t=${encodeURIComponent(token)}`} method="post">
            <button className="btn btn-dark">{W.stopAll}</button>
          </form>
          <NotifySettings initial={p.notify} token={token} liveOnly={settings.auction?.live_only === true} weekly={settings.auction?.format !== "live"} market={isMarketplace(settings.selling as Parameters<typeof isMarketplace>[0])} remindDefault={p.remind_default ?? null} />
        </div>
      )}
    </div>
  );
}
