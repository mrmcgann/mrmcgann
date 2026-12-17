import type { Metadata } from "next";
import { env } from "@/lib/env";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { CONTACT_PAGE } from "@/lib/pageWords";
import { ContactForm } from "./ContactForm";

export const metadata: Metadata = { title: "Contact us", description: CONTACT_PAGE.description, alternates: { canonical: "/contact" } };

// The agent model's topics and scam check (it never asked a buyer to pay a seller); the marketplace's are both websites'
// (CONTACT_PAGE: buyers pay the seller directly, into the account on their purchase page).
const AGENT_TOPICS = ["Buying", "Selling", "Payments", "Collection", "A claim or complaint", "Something else"];
const AGENT_SCAM = "we never ask you to pay a seller directly, and our bank details never change by email or SMS. If something looks off, call us before you pay.";

export default async function Contact() {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const market = isMarketplace(settings.selling as SellingSettings);
  return (
    <div className="wrap" style={{ maxWidth: 760, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 22 }}>
      <h1 className="d2">{CONTACT_PAGE.heading}</h1>
      <p className="lede" style={{ margin: 0 }}>{CONTACT_PAGE.lede(env.phone)}</p>
      <div className="notice" data-testid="contact-scam"><b>{CONTACT_PAGE.scamLabel}</b> {market ? CONTACT_PAGE.scam : AGENT_SCAM}</div>
      <ContactForm topics={market ? CONTACT_PAGE.topics : AGENT_TOPICS} />
      <p className="hint">{[env.legalName, env.abn ? `ABN ${env.abn}` : "", env.address].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
