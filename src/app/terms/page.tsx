import type { Metadata } from "next";
import Link from "next/link";
import { TERMS as RAW, fillLegal, TERMS_VERSION_LABEL } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { legalDoc } from "@/content/marketplace";
import { LEGAL_PAGES } from "@/lib/pageWords";

const AGENT = { title: "Terms of sale", description: "The Terms of sale for buying at Tyrebiter in plain English: bidding, fees, payment, collection, claims and your consumer rights." };

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const p = isMarketplace(settings.selling as SellingSettings) ? LEGAL_PAGES.terms : AGENT;
  return { title: p.title, description: p.description, alternates: { canonical: "/terms" } };
}

export default async function Terms() {
  const settings = await getSettingsCached();
  // the marketplace (migration 44): our marketplace terms, for buyers and sellers alike, as the API serves them
  const market = isMarketplace(settings.selling as SellingSettings);
  const doc = market ? legalDoc("terms", settings) : null;
  const TERMS = doc ? doc.sections : fillLegal(RAW, settings);
  const page = LEGAL_PAGES.terms;
  return (
    <div className="wrap">
      <div className="center hero" style={{ paddingBottom: 0 }}>
        <span className="eyebrow" style={{ color: "var(--grape)" }}>{market ? page.eyebrow : "Buying with Tyrebiter"}</span>
        <h1 className="d2">{market ? page.heading : "Terms of sale."}</h1>
        <p className="lede">{market ? page.lede(doc!.version) : "Plain English, because you should know exactly what you’re agreeing to before you bid."}</p>
      </div>
      <div className="notice" style={{ margin: "32px auto 0", maxWidth: 880 }}>{market ? page.notice!(doc!.version) : `${TERMS_VERSION_LABEL}. Draft for review. Items in [brackets] need Tyrebiter’s details, and the whole document should be checked by an Australian lawyer before launch.`}</div>
      <div className="acctgrid" style={{ paddingTop: 48 }}>
        <nav className="side-nav" aria-label="Sections" style={{ position: "sticky", top: 80, alignSelf: "start" }}>
          {TERMS.map(([id, title]) => <a key={id} href={`#${id}`} style={{ height: "auto", minHeight: 40, padding: "8px 16px", fontSize: 14 }}>{title}</a>)}
        </nav>
        <div style={{ display: "flex", flexDirection: "column", gap: 48, maxWidth: 760 }}>
          {TERMS.map(([id, title, paras], i) => (
            <section key={id} id={id} style={{ padding: i === 0 ? 32 : 0, borderRadius: 32, background: i === 0 ? "var(--panel)" : "transparent", display: "flex", flexDirection: "column", gap: 14 }}>
              <h2 style={{ fontSize: i === 0 ? 32 : 28, fontWeight: 800, letterSpacing: "-0.03em" }}>{title}</h2>
              {i === 0
                ? <ul style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 10, fontSize: 17 }}>{paras.map((p) => <li key={p} dangerouslySetInnerHTML={{ __html: p }} />)}</ul>
                : paras.map((p) => <p key={p} style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }} dangerouslySetInnerHTML={{ __html: p }} />)}
            </section>
          ))}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {market ? page.links.map(([label, href], i) => <Link key={href} className={`btn ${i ? "btn-soft" : "btn-blue"}`} href={href}>{label}</Link>)
              : <><Link className="btn btn-blue" href="/auctions">Browse auctions</Link><Link className="btn btn-soft" href="/sell">Selling? See how it works</Link></>}
          </div>
        </div>
      </div>
    </div>
  );
}
