import type { Metadata } from "next";
import Link from "next/link";
import { SELLER_AGREEMENT, fillLegal } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { legalDoc } from "@/content/marketplace";
import { LEGAL_PAGES } from "@/lib/pageWords";
import { sellCategories, sellNoun } from "@/lib/vehicles";

const AGENT = { title: "Seller agency agreement", description: "The agreement attached to every seller's appointment of Tyrebiter (Queensland Form 9): fees, reserve, what you promise buyers, and how you get paid." };

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const p = isMarketplace(settings.selling as SellingSettings) ? LEGAL_PAGES["seller-terms"] : AGENT;
  return { title: p.title, description: p.description, alternates: { canonical: "/seller-agreement" } };
}

export default async function SellerAgreement() {
  const settings = await getSettingsCached();
  // the marketplace (migration 44): the seller terms an owner accepts when they confirm a listing, as the API serves them
  const market = isMarketplace(settings.selling as SellingSettings);
  const doc = market ? legalDoc("seller-terms", settings) : null;
  const clauses = doc ? doc.sections : fillLegal(SELLER_AGREEMENT, settings);
  const noun = sellNoun(sellCategories(settings?.selling as { categories?: unknown } | undefined));
  const page = LEGAL_PAGES["seller-terms"];
  return (
    <div className="wrap" style={{ maxWidth: 820, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>{market ? page.eyebrow : "Selling with Tyrebiter"}</span>
      <h1 className="d2">{market ? page.heading : "Seller agency agreement."}</h1>
      {market && <p className="lede" style={{ margin: 0 }}>{page.lede(doc!.version)}</p>}
      {!market && <p className="lede" style={{ margin: 0 }}>What we do for you, what you promise buyers, and how you get paid. It&apos;s Annexure A to your appointment of Tyrebiter on Queensland&apos;s approved form (Form 9), which you sign online before your {noun} is listed.</p>}
      {!market && <div className="notice">Draft for review by an Australian lawyer before launch. Items in [brackets] need Tyrebiter&apos;s details.</div>}
      {clauses.map(([id, title, paras]) => (
        <section key={id} id={id} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>{title}</h2>
          {paras.map((p, i) => <p key={i} style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }} dangerouslySetInnerHTML={{ __html: p }} />)}
        </section>
      ))}
      <div className="pill-row">
        {market ? page.links.map(([label, href], i) => <Link key={href} className={`btn ${i ? "btn-soft" : "btn-blue"}`} href={href}>{label}</Link>)
          : <><Link className="btn btn-blue" href="/sell">Sell your {noun}</Link><Link className="btn btn-soft" href="/terms">Terms of sale for buyers</Link></>}
      </div>
    </div>
  );
}
