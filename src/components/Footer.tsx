import Link from "next/link";
import { auctionFormat } from "@/lib/auctionFormat";
import { env } from "@/lib/env";
import { getSettingsCached } from "@/lib/cache";
import { CAT, sellCategories, sellNoun } from "@/lib/vehicles";
import { licenceLine } from "@/lib/licences";

const APPS: [string, string][] = [];
if (process.env.NEXT_PUBLIC_APP_STORE_URL) APPS.push(["iPhone", process.env.NEXT_PUBLIC_APP_STORE_URL]);
if (process.env.NEXT_PUBLIC_PLAY_STORE_URL) APPS.push(["Android", process.env.NEXT_PUBLIC_PLAY_STORE_URL]);

// Licence numbers come from Admin → Fees & settings (NSW requires the dealer licence number in every ad).
export async function Footer() {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  // the marketplace holds no dealer or auctioneer licence and needs none (register section 25): no licence line
  const licences = (settings.selling as { model?: string } | undefined)?.model === "platform" ? "" : licenceLine(settings.business, process.env.NEXT_PUBLIC_DEALER_LICENCE);
  const liveOnly = settings.auction?.live_only === true;
  const format = auctionFormat(settings.auction as Parameters<typeof auctionFormat>[0]);
  // only what we sell (settings selling.categories): with trucks alone, "Trucks for sale"
  const selling = sellCategories(settings.selling as { categories?: unknown } | undefined);
  const noun = sellNoun(selling);
  const market = (settings.selling as { model?: string } | undefined)?.model === "platform";
  return (
    <footer>
      <div className="wrap">
        {market ? (
          <div className="fcols" data-testid="footer-market">
            <div><b>Buy</b><Link href="/auctions">Search everything</Link><Link href="/auctions?sort=ending">Closing soon</Link><Link href="/auctions?sort=new">Just listed</Link><Link href="/makes">Browse by make</Link><Link href="/stores">Stores</Link><Link href="/watchlist">Watchlist</Link><Link href="/finance">Finance</Link><Link href="/insurance">Insurance</Link></div>
            <div><b>Sell</b><Link href="/sell/new">List an item</Link><Link href="/sell">How selling works</Link><Link href="/sell#fees">Fees</Link><Link href="/account/store">Open a store</Link><Link href="/sell/dashboard">My listings</Link><Link href="/advertise">Advertise with us</Link></div>
            <div><b>My Tyrebiter</b><Link href="/account/balance">Balance and authentication</Link><Link href="/account/notifications">Notifications</Link><Link href="/account">Your details</Link><Link href="/join">Join free</Link></div>
            <div><b>Help</b><Link href="/help">Help centre</Link><Link href="/help#h-scams">Trading safely</Link><Link href="/terms">Terms</Link><Link href="/terms#m-rights">Your consumer rights</Link><Link href="/privacy">Privacy</Link><Link href="/website-terms">Website terms</Link><Link href="/contact">Complaints</Link><Link href="/contact">Contact us</Link><Link href="/security-policy">Report a security problem</Link></div>
          </div>
        ) : (
          <div className="fcols">
          <div><b>Buy</b><Link href="/auctions">Auctions</Link><Link href="/auctions?sort=ending">{liveOnly && format === "live" ? "Up next" : "Closing soon"}</Link>{format !== "own" && <Link href="/calendar">Auction calendar</Link>}{format === "live" && <Link href="/auctions?how=live">Live auctions</Link>}{!liveOnly && format !== "own" && <Link href="/auctions?how=tender">Tenders</Link>}{format === "own" && <Link href="/stores">Stores</Link>}<Link href="/auctions?view=closed">Results</Link><Link href="/watchlist">Watchlist</Link><Link href="/help#h-bid">How bidding works</Link><Link href="/finance">Finance</Link><Link href="/insurance">Insurance</Link><Link href="/warranty">Warranty &amp; roadside</Link>{!liveOnly && format !== "own" && <Link href="/sales">Fleet sales</Link>}<Link href="/makes">Browse by make</Link><Link href="/compare">Compare {noun}s</Link><Link href="/account/dealer">Dealer accounts</Link></div>
          <div><b>Sell</b><Link href="/sell">Sell your {noun}</Link><Link href="/value">What&apos;s it worth?</Link><Link href="/sell#how-sell">How selling works</Link><Link href="/sell#fees">Seller fees</Link><Link href="/seller-agreement">Seller agreement</Link><Link href="/sell/dashboard">Seller dashboard</Link></div>
          <div><b>Help</b><Link href="/help">Help centre</Link><Link href="/help#h-pay">Paying</Link><Link href="/help#h-collect">Collecting</Link><Link href="/help#h-scams">Staying safe</Link><Link href="/contact">Contact us</Link></div>
          <div><b>Tyrebiter</b><Link href="/terms">Terms of sale</Link><Link href="/listing-promise">How we check listings</Link><Link href="/terms#t-asis">Your consumer rights</Link><Link href="/terms#t-claims">Claims</Link><Link href="/website-terms">Website terms</Link><Link href="/privacy">Privacy policy</Link><Link href="/terms#t-complaints">Complaints</Link><Link href="/advertise">Advertise with us</Link><Link href="/security-policy">Report a security problem</Link></div>
          </div>
        )}
        <nav className="fbrowse" aria-label="Browse by category">{selling.map((k) => CAT[k]).filter(Boolean).map((c) => <Link key={c.key} href={`/for-sale/${c.key}`}>{c.label} for sale</Link>)}</nav>
        <div className="fbot">
          <span data-testid="footer-licences">Copyright © {new Date().getFullYear()} {env.legalName}. ABN {env.abn}. {licences} Times shown in your local time zone.</span>
          <span>
            {APPS.length ? <>Get the app: {APPS.map(([label, href], i) => <span key={label}>{i ? " · " : ""}<a href={href} rel="noopener">{label}</a></span>)}. </> : null}
            {env.phone} · {env.supportEmail}
          </span>
        </div>
      </div>
    </footer>
  );
}
