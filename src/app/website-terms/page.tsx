import type { Metadata } from "next";
import Link from "next/link";
import { WEBSITE_TERMS, WEBSITE_TERMS_VERSION_LABEL, fillLegal } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { legalDoc } from "@/content/marketplace";
import { LEGAL_PAGES } from "@/lib/pageWords";

const page = LEGAL_PAGES["website-terms"];
export const metadata: Metadata = { title: page.title, description: page.description, alternates: { canonical: "/website-terms" } };

export default async function WebsiteTerms() {
  const settings = await getSettingsCached();
  // the marketplace: its own website terms (register section 27), as the API serves them
  const market = isMarketplace(settings.selling as SellingSettings);
  const doc = market ? legalDoc("website-terms", settings) : null;
  const clauses = doc ? doc.sections : fillLegal(WEBSITE_TERMS, settings);
  const version = doc ? doc.version : WEBSITE_TERMS_VERSION_LABEL;
  return (
    <div className="wrap" style={{ maxWidth: 820, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>{page.eyebrow}</span>
      <h1 className="d2">{page.heading}</h1>
      <p className="lede" style={{ margin: 0 }}>{page.lede(version)}</p>
      <div className="notice">{page.notice!(version)}</div>
      {clauses.map(([id, title, paras]) => (
        <section key={id} id={id} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>{title}</h2>
          {paras.map((p, i) => <p key={i} style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }} dangerouslySetInnerHTML={{ __html: p }} />)}
        </section>
      ))}
      <div className="pill-row">
        {market ? page.links.map(([label, href], i) => <Link key={href} className={`btn ${i ? "btn-soft" : "btn-blue"}`} href={href}>{label}</Link>)
          : <><Link className="btn btn-blue" href="/terms">Terms of sale</Link><Link className="btn btn-soft" href="/privacy">Privacy policy</Link></>}
      </div>
    </div>
  );
}
