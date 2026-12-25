import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { legalDoc } from "@/content/marketplace";
import { LEGAL_PAGES } from "@/lib/pageWords";

const page = LEGAL_PAGES["api-terms"];
export const metadata: Metadata = { title: page.title, description: page.description, alternates: { canonical: "/api-terms" } };

/** The API terms (migration 140), the marketplace's only: the first website shows them for the links to them in the
 *  website terms and the seller terms; the API's reference is the new website's (/developers/api). */
export default async function ApiTerms() {
  const settings = await getSettingsCached();
  if (!isMarketplace(settings.selling as SellingSettings)) notFound();
  const doc = legalDoc("api-terms", settings);
  return (
    <div className="wrap" style={{ maxWidth: 820, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>{page.eyebrow}</span>
      <h1 className="d2">{page.heading}</h1>
      <p className="lede" style={{ margin: 0 }}>{page.lede(doc.version)}</p>
      <div className="notice">{page.notice!(doc.version)}</div>
      {doc.sections.map(([id, title, paras]) => (
        <section key={id} id={id} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>{title}</h2>
          {paras.map((p, i) => <p key={i} style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }} dangerouslySetInnerHTML={{ __html: p }} />)}
        </section>
      ))}
      <div className="pill-row">
        {page.links.filter(([, href]) => href !== "/developers/api").map(([label, href]) => <Link key={href} className="btn btn-soft" href={href}>{label}</Link>)}
      </div>
    </div>
  );
}
