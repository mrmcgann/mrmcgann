import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { userFromToken } from "@/lib/links";
import { NotifySettings } from "@/components/NotifySettings";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace } from "@/lib/marketplace";

export const metadata: Metadata = { title: "Manage alerts", robots: { index: false } };
export const dynamic = "force-dynamic";

// Opened from the link in any alert email or SMS. No sign-in needed.
export default async function ManageAlerts({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const userId = userFromToken(token);
  const { data: p } = userId ? await supabaseAdmin().from("profiles").select("email, notify, remind_default").eq("id", userId).maybeSingle() : { data: null };
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  return (
    <div className="wrap" style={{ maxWidth: 720, padding: "clamp(40px,6vw,72px) 16px" }}>
      {!p ? <div className="notice bad">This link isn&apos;t valid. Sign in and use Account → Notifications instead.</div> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <h1 className="d2">Your alerts.</h1>
          <p className="muted">For {p.email}. Changes save as you tap.</p>
          <form action={`/api/unsubscribe?t=${encodeURIComponent(token)}`} method="post">
            <button className="btn btn-dark">Unsubscribe from all optional alerts</button>
          </form>
          <NotifySettings initial={p.notify} token={token} liveOnly={settings.auction?.live_only === true} weekly={settings.auction?.format !== "live"} market={isMarketplace(settings.selling as Parameters<typeof isMarketplace>[0])} remindDefault={p.remind_default ?? null} />
        </div>
      )}
    </div>
  );
}
