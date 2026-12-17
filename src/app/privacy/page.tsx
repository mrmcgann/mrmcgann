import type { Metadata } from "next";
import { PRIVACY as RAW, fillLegal } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { legalDoc } from "@/content/marketplace";
import { LEGAL_PAGES } from "@/lib/pageWords";

const page = LEGAL_PAGES.privacy;
export const metadata: Metadata = { title: page.title, description: page.description, alternates: { canonical: "/privacy" } };

export default async function Privacy() {
  const settings = await getSettingsCached();
  // the marketplace's privacy policy, as the API serves it
  const PRIVACY = isMarketplace(settings.selling as SellingSettings) ? legalDoc("privacy", settings).sections : fillLegal(RAW, settings, { text: true });
  return (
    <div className="wrap">
      <div className="center hero" style={{ paddingBottom: 0 }}>
        <h1 className="d2">{page.heading}</h1>
        <p className="lede">{page.lede(null)}</p>
      </div>
      <div className="notice" style={{ margin: "32px auto 0", maxWidth: 880 }}>{page.notice!(null)}</div>
      <div style={{ maxWidth: 760, margin: "48px auto 0", display: "flex", flexDirection: "column", gap: 36 }}>
        {PRIVACY.map(([h, p]) => (
          <div key={h} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.03em" }}>{h}</h2>
            <p style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }}>{p}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
