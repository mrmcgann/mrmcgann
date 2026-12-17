import Link from "next/link";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getFeesCached, getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";

export const metadata: Metadata = { title: "Admin", robots: { index: false } };
export const dynamic = "force-dynamic";

const NAV = [["/admin", "Dashboard"], ["/admin/balances", "Balances"], ["/admin/insights", "Insights"], ["/admin/seo", "SEO"], ["/admin/health", "Site health"], ["/admin/lots", "Vehicles"], ["/admin/import", "Bulk upload"], ["/admin/sale-events", "Sales & live auctions"], ["/admin/audits", "Listing audits"], ["/admin/check", "Rego & VIN check"], ["/admin/sales", "Referrals & offers"], ["/admin/sales-problems", "Sales that fell through"], ["/admin/invoices", "Invoices"], ["/admin/deposits", "Deposits"], ["/admin/viewings", "Viewings & inspections"], ["/admin/transfers", "Transfers"], ["/admin/collections", "Collections"], ["/admin/transport", "Pickups (depot)"], ["/admin/depots", "Depots"], ["/admin/claims", "Claims"], ["/admin/payouts", "Seller payouts"], ["/admin/questions", "Questions"], ["/admin/videos", "Videos"], ["/admin/leads", "Leads"], ["/admin/partners", "Partners"], ["/admin/consultants", "Consultants"], ["/admin/appraisals", "Appraisals"], ["/admin/quotes", "Transport quotes"], ["/admin/messages", "Contact messages"], ["/admin/users", "Members"], ["/admin/dealers", "Dealers"], ["/admin/feedback", "Feedback"], ["/admin/stores", "Stores"], ["/admin/creators", "Creators"], ["/admin/ads", "Ads"],["/admin/reports", "Reports"], ["/admin/newsletter", "Newsletter"], ["/admin/settings", "Fees & settings"], ["/admin/security", "Security"]];

// The marketplace's staff pages (the agent model's stay reachable by address, and come back with it)
const MARKET_NAV = [["/admin", "Dashboard"], ["/admin/listings", "Listings"], ["/admin/balances", "Balances"], ["/admin/sales-problems", "Sales that fell through"], ["/admin/reports", "Reports"],
  ["/admin/questions", "Questions"], ["/admin/feedback", "Feedback"], ["/admin/users", "Members"], ["/admin/stores", "Stores"], ["/admin/messages", "Contact messages"], ["/admin/leads", "Leads"],
  ["/admin/partners", "Partners"], ["/admin/ads", "Ads"], ["/admin/creators", "Creators"], ["/admin/newsletter", "Newsletter"], ["/admin/insights", "Insights"], ["/admin/seo", "SEO"],
  ["/admin/health", "Site health"], ["/admin/settings", "Fees & settings"], ["/admin/security", "Security"]];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  // a red dot on Site health while something is broken
  const { count: broken } = await supabaseAdmin().from("health_checks").select("key", { count: "exact", head: true }).eq("status", "fail");
  // Deposits only appear while they're switched on (or someone still has one)
  const fees = await getFeesCached();
  const { count: deposits } = fees.pay_mode === "deposit" ? { count: 1 } : await supabaseAdmin().from("bidder_deposits").select("id", { count: "exact", head: true }).limit(1);
  const market = isMarketplace((await getSettingsCached()).selling as SellingSettings);
  const nav = market ? MARKET_NAV : NAV.filter(([href]) => href !== "/admin/deposits" || !!deposits);
  return (
    <div className="wrap admin-shell">
      <nav className="side-nav" aria-label="Admin" style={{ display: "flex" }}>
        <span className="h">Tyrebiter admin</span>
        {nav.map(([href, label]) => <Link key={href} href={href}>{label}{href === "/admin/health" && !!broken && <span className="navdot" aria-label={`${broken} broken`} title={`${broken} broken`} />}</Link>)}
      </nav>
      <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 28 }}>{children}</div>
    </div>
  );
}
