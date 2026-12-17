import type { Metadata } from "next";
import Link from "next/link";
import { env } from "@/lib/env";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { DELETE_PAGE as W } from "@/lib/pageWords";

export const metadata: Metadata = { title: W.title, description: W.description };

// Public page the app stores link to for account deletion (Google Play's data deletion URL). The marketplace's words are
// both websites' (DELETE_PAGE, with what the database stops in account_deletion_blockers(), migration 60); the agent
// model keeps its own.
export default async function DeleteAccount() {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  const market = isMarketplace(settings.selling as SellingSettings);
  return (
    <div className="wrap" style={{ maxWidth: 760, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 22 }}>
      <h1 className="d2">{W.heading}</h1>
      <p className="lede" style={{ margin: 0 }}>{W.lede}</p>
      {market ? (
        <ol style={{ margin: 0, paddingLeft: 22, display: "flex", flexDirection: "column", gap: 10 }} data-testid="delete-steps">
          <li><b>{W.app[0]}</b> {W.app[1]}</li>
          <li><b>{W.web[0]}</b> <Link href="/signin?next=/account">{W.web[1]}</Link>{W.web[2]}</li>
          <li>{W.confirm}</li>
        </ol>
      ) : (
        <ol style={{ margin: 0, paddingLeft: 22, display: "flex", flexDirection: "column", gap: 10 }}>
          <li><b>In the app:</b> open Account, scroll to the bottom and tap Delete my account.</li>
          <li><b>On the website:</b> <Link href="/signin?next=/account">sign in</Link>, open Account and choose Delete my account.</li>
          <li>{W.confirm}</li>
        </ol>
      )}
      <div className="notice" data-testid="delete-wait">
        <b>{W.waitTitle}</b> {market ? W.wait : "We can't delete an account while it has a bid on a live vehicle, a purchase that isn't yet paid for and collected, a vehicle for sale, or a bidding deposit we haven't returned. Withdraw your deposit first (it goes back to the account it came from), or contact us and we'll help."}
      </div>
      <h2 className="d3" style={{ fontSize: 30, margin: "8px 0 0" }}>{W.keepTitle}</h2>
      <p style={{ margin: 0 }}>{market ? W.keep : "We delete your name, contact details, address, any saved card, watchlist, saved searches, alerts and app notification settings. We keep the records of any purchase, sale or deposit (tax invoices and payments, including the account they came from) for as long as Australian tax law requires, then delete them."}</p>
      <p style={{ margin: 0 }}>{W.cantSignIn(env.supportEmail, env.phone)} {W.privacyBefore} <Link href="/privacy">{W.privacy}</Link> {W.privacyAfter}</p>
    </div>
  );
}
