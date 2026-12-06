import type { Metadata } from "next";
import Link from "next/link";
import { SELLER_AGREEMENT, fillLegal } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { MARKET_SELLER_TERMS, MARKET_SELLER_TERMS_VERSION_LABEL, marketLegal } from "@/content/marketplace";
import { sellCategories, sellNoun } from "@/lib/vehicles";

export const metadata: Metadata = { title: "Seller agency agreement", description: "The agreement attached to every seller's appointment of Super Trucker (Queensland Form 9): fees, reserve, what you promise buyers, and how you get paid.", alternates: { canonical: "/seller-agreement" } };

export default async function SellerAgreement() {
  const settings = await getSettingsCached();
  // the marketplace (migration 44): the seller terms an owner accepts when they confirm a listing
  const market = isMarketplace(settings.selling as SellingSettings);
  const clauses = market ? marketLegal(MARKET_SELLER_TERMS, settings) : fillLegal(SELLER_AGREEMENT, settings);
  const noun = sellNoun(sellCategories(settings?.selling as { categories?: unknown } | undefined));
  return (
    <div className="wrap" style={{ maxWidth: 820, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>{market ? "Selling on Tyrebiter" : "Selling with Super Trucker"}</span>
      <h1 className="d2">{market ? "Seller terms." : "Seller agency agreement."}</h1>
      {market && <p className="lede" style={{ margin: 0 }}>What you agree to when you list a vehicle: you sell it yourself, your buyer pays you directly, and you pay us a listing fee. {MARKET_SELLER_TERMS_VERSION_LABEL}.</p>}
      {!market && <p className="lede" style={{ margin: 0 }}>What we do for you, what you promise buyers, and how you get paid. It&apos;s Annexure A to your appointment of Super Trucker on Queensland&apos;s approved form (Form 9), which you sign online before your {noun} is listed.</p>}
      {!market && <div className="notice">Draft for review by an Australian lawyer before launch. Items in [brackets] need Super Trucker&apos;s details.</div>}
      {clauses.map(([id, title, paras]) => (
        <section key={id} id={id} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>{title}</h2>
          {paras.map((p, i) => <p key={i} style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }} dangerouslySetInnerHTML={{ __html: p }} />)}
        </section>
      ))}
      <div className="pill-row"><Link className="btn btn-blue" href="/sell">Sell your {noun}</Link><Link className="btn btn-soft" href="/terms">Terms of sale for buyers</Link></div>
    </div>
  );
}
