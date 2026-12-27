import Link from "next/link";
import type { Profile } from "@/lib/types";

type Current = "account" | "deposit" | "notifications" | "dealer" | "creator" | "store" | "balance";

// The account side menu (shared by the account pages). On the marketplace it's "My Tyrebiter", the way the reference site's is:
// buying, selling, and the account with its balance.
export function AccountNav({ current, profile }: { current: Current; profile: Profile }) {
  const on = (k: string) => (current === k ? "on" : undefined);
  if (profile.marketplace) {
    return (
      <nav className="side-nav" aria-label="My Tyrebiter">
        <span className="h">Buying</span><Link href="/watchlist">Watchlist</Link><Link href="/watchlist?f=winning">Bidding</Link><Link href="/account#invoices">Won</Link>
        <span className="h">Selling</span><Link href="/sell/dashboard">My listings</Link><Link href="/sell">List an item</Link><Link href="/account/store" className={on("store")}>Your store</Link>
        <span className="h">Account</span>
        <Link href="/account/balance" className={on("balance")}>Balance{profile.authenticated ? null : <span>!</span>}</Link>
        <Link href="/account" className={on("account")}>Your details</Link>
        <Link href="/account/notifications" className={on("notifications")}>Notifications{profile.unread ? <span>{profile.unread}</span> : null}</Link>
        {(profile.is_creator || current === "creator") && <Link href="/account/creator" className={on("creator")}>Creator link</Link>}
        <Link href="/terms">Terms</Link>
        {profile.role === "admin" && <><span className="h">Tyrebiter</span><Link href="/admin">Admin</Link></>}
      </nav>
    );
  }
  return (
    <nav className="side-nav" aria-label="Account">
      <span className="h">Buying</span><Link href="/watchlist">Watchlist</Link><Link href="/watchlist?f=winning">My bids</Link>
      {(profile.pay_mode === "deposit" || (profile.deposit?.balance ?? 0) > 0 || current === "deposit") && <Link href="/account/deposit" className={on("deposit")}>Bidding deposit</Link>}
      <span className="h">Account</span><Link href="/account" className={on("account")}>Account &amp; verification</Link><Link href="/account#invoices">Invoices</Link><Link href="/account/dealer" className={on("dealer")}>Dealer account</Link><Link href="/account/store" className={on("store")}>Your store</Link>
      <Link href="/account/notifications" className={on("notifications")}>Notifications{profile.unread ? <span>{profile.unread}</span> : null}</Link><Link href="/terms">Terms of sale</Link>
      {profile.is_seller && <><span className="h">Selling</span><Link href="/sell/dashboard">My vehicles for sale</Link></>}
      {(profile.is_creator || current === "creator") && <><span className="h">Creator</span><Link href="/account/creator" className={on("creator")}>Link and statements</Link></>}
      {profile.role === "admin" && <><span className="h">Tyrebiter</span><Link href="/admin">Admin</Link></>}
    </nav>
  );
}
