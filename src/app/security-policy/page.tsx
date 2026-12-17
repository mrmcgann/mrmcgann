import type { Metadata } from "next";
import { env } from "@/lib/env";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { SECURITY_PAGE as W } from "@/lib/pageWords";

export const metadata: Metadata = { title: W.title, description: W.description, alternates: { canonical: "/security-policy" } };

const email = process.env.SECURITY_EMAIL || env.supportEmail;

// The agent model's own asks (it sold vehicles for their owners, and never asked anyone to pay outside Tyrebiter); the
// marketplace's are both websites' (SECURITY_PAGE).
const AGENT_PLEASE = "Don't bid on, buy or sell a vehicle to test something, don't send messages to members or sellers, and don't slow the site down (no load tests, spam or automated scanning that floods it).";
const AGENT_NOT = "Problems with a vehicle, a sale or a payment go to our help team through the Help page. If someone has asked you to pay for a vehicle outside Tyrebiter, or our bank details look different from usual, don't pay: call us on the number on our website first.";

export default async function SecurityPolicy() {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const market = isMarketplace(settings.selling as SellingSettings);
  const sections = W.sections(email).map(([title, paras], i): [string, string[]] =>
    market ? [title, paras] : i === 1 ? [title, [paras[0].replace("bids, purchases, balance or documents", "bids, invoices or documents"), AGENT_PLEASE, paras[2]]] : i === 3 ? [title, [AGENT_NOT]] : [title, paras]);
  return (
    <div className="wrap" style={{ maxWidth: 820, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 28 }}>
      <h1 className="d2">{W.heading}</h1>
      <p className="lede" style={{ margin: 0 }}>{W.lede}</p>
      {sections.map(([title, paras]) => (
        <section key={title} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>{title}</h2>
          {paras.map((p, i) => <p key={i} style={{ fontSize: 17, lineHeight: 1.65, color: "var(--ink2)" }} dangerouslySetInnerHTML={{ __html: p }} />)}
        </section>
      ))}
    </div>
  );
}
