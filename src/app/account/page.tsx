import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession, missingSteps } from "@/lib/auth";
import { Tick } from "@/components/CarArt";
import { NotifySettings } from "@/components/NotifySettings";
import { getSettingsCached } from "@/lib/cache";
import { AccountExtras } from "./AccountExtras";
import { MemberNameForm } from "@/components/feedback/MemberNameForm";
import { AccountNav } from "./AccountNav";
import { maskMobile, money, dateLong } from "@/lib/format";
import { limitLine } from "@/lib/deposits";

export const metadata: Metadata = { title: "Your account" };
export const dynamic = "force-dynamic";

const INV_TAG: Record<string, [string, string]> = {
  pending_charge: ["var(--sun)", "Processing"], paid: ["var(--mint)", "Paid"], deposit_paid: ["var(--sun)", "Balance due"],
  payment_failed: ["var(--berry)", "Payment failed"], cancelled: ["var(--panel2)", "Cancelled"],
};

export default async function Account() {
  const { supabase, user, profile } = await getSession();
  if (!user || !profile) redirect("/signin?next=/account");
  const miss = missingSteps(profile);
  const [{ data: invoices }, { data: appraisals }, settings, { data: nameRow }] = await Promise.all([
    supabase.from("invoices").select("*, lots(title)").eq("buyer_id", user.id).order("created_at", { ascending: false }),
    supabase.from("appraisals").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
    getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>)),
    supabase.from("member_names").select("name").eq("user_id", user.id).maybeSingle(),
  ]);
  const handle = (nameRow?.name as string | undefined) || null;
  const liveOnly = settings.auction?.live_only === true;
  // the marketplace (migrations 44 to 52): authenticated by a top-up; buyers pay sellers; members list themselves
  const market = !!profile.marketplace;
  const row = (n: number, label: string, ok: boolean, detail: string) => (
    <div className="check" style={{ padding: "18px 0" }} key={n}>
      <span className="tick" style={{ background: ok ? "var(--mint)" : "var(--panel2)" }}>{ok ? <Tick /> : <b style={{ fontSize: 13 }}>{n}</b>}</span>
      <span style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}><b>{label}</b><span className="muted" style={{ fontSize: 14 }}>{detail}</span></span>
      {n > 1 && <Link className={`btn ${ok ? "btn-soft" : "btn-blue"}`} href={`/join?step=${n}&next=/account`} style={{ height: 42, fontSize: 14, padding: "0 18px" }}>{ok ? "Update" : "Finish"}</Link>}
    </div>
  );
  const STEPS: [string, string, string][] = [["new", "Appraisal requested", ""], ["contacted", "We've called you", ""], ["booked", "Photos booked", ""], ["listed", "Listed for auction", ""], ["closed", "Finished", ""]];

  return (
    <div className="wrap">
      <div className="acctgrid">
        <AccountNav current="account" profile={profile} />
        <div style={{ display: "flex", flexDirection: "column", gap: 40, maxWidth: 860 }}>
          <h1 className="d2">Hi{profile.first_name ? `, ${profile.first_name}` : ""}.</h1>
          {market ? (
          <div className="soft" style={{ padding: 28, background: miss.length ? "var(--sun)" : "var(--mint)" }} data-testid="acct-market-status">
            <b style={{ fontSize: 22, letterSpacing: "-0.02em" }}>{miss.length ? (profile.details_done && profile.mobile_verified ? "Get authenticated to bid and sell." : `Finish ${miss.length} more step${miss.length === 1 ? "" : "s"} to bid and sell.`) : "You're authenticated."}</b>
            <span>{miss.length ? `You can browse and build a watchlist now. Bidding, buying, asking questions and listing need your details, a checked mobile and a top-up of $10 or more to your balance.`
              : `Bid, buy, ask sellers questions and list anything. Your balance: ${money(Number(profile.balance) || 0, Math.round((Number(profile.balance) || 0) * 100) % 100 !== 0)}.`}</span>
            {profile.suspended && <span className="notice bad" data-testid="acct-suspended">Your account can&apos;t bid{profile.suspended_reason ? ` (${profile.suspended_reason})` : ""}. Call us if you think that&apos;s a mistake.</span>}
          </div>
          ) : (
          <div className="soft" style={{ padding: 28, background: miss.length ? "var(--sun)" : "var(--mint)" }}>
            <b style={{ fontSize: 22, letterSpacing: "-0.02em" }}>{miss.length ? `Finish ${miss.length} more step${miss.length === 1 ? "" : "s"} to start bidding.` : "You're ready to bid."}</b>
            <span>{miss.length
              ? `You can browse and build a watchlist now. Bidding needs your details, a verified mobile and a verified ID${profile.pay_mode === "card" ? " and a payment card" : profile.pay_mode === "hold" ? " and a credit or debit card" : profile.pay_mode === "deposit" ? " and a refundable bidding deposit" : ""}.`
              : profile.pay_mode === "card" ? "Your details, mobile, card and ID are all verified."
              : profile.pay_mode === "hold" ? "Your details, mobile and ID are verified and your card is on file. If you win, we hold an amount on your card and you pay by PayID or bank transfer within 3 business days."
              : profile.pay_mode === "deposit" ? `Your details, mobile and ID are verified. ${limitLine(profile.deposit)}`
              : "Your details, mobile and ID are verified. If you win, pay by PayID or bank transfer within 3 business days."}</span>
            {profile.suspended && <span className="notice bad" data-testid="acct-suspended">Your account can&apos;t bid{profile.suspended_reason ? ` (${profile.suspended_reason})` : ""}. Call us if you think that&apos;s a mistake.</span>}
          </div>
          )}
          <div>
            <h2 className="d3" style={{ fontSize: 36, marginBottom: 8 }}>{market ? "Your account." : "Verification."}</h2>
            {row(1, "Account", true, user.email || "")}
            {row(2, "Your details", profile.details_done, profile.details_done ? `${profile.first_name} ${profile.last_name} · ${profile.suburb} ${profile.state} ${profile.postcode}` : "Legal name, date of birth and address")}
            {row(3, "Mobile", profile.mobile_verified, profile.mobile_verified ? `${maskMobile(profile.mobile)} verified` : "Verify with a 6-digit SMS code")}
            {market ? (
              <div className="check" style={{ padding: "18px 0" }} key={4} data-testid="acct-authenticated">
                <span className="tick" style={{ background: profile.authenticated ? "var(--mint)" : "var(--panel2)" }}>{profile.authenticated ? <Tick /> : <b style={{ fontSize: 13 }}>4</b>}</span>
                <span style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}><b>Authenticated</b><span className="muted" style={{ fontSize: 14 }}>{profile.authenticated ? "By your top-up. It's how other members know you're real." : "Top up your balance with $10 or more"}</span></span>
                <Link className={`btn ${profile.authenticated ? "btn-soft" : "btn-blue"}`} href="/account/balance" style={{ height: 42, fontSize: 14, padding: "0 18px" }}>{profile.authenticated ? "Balance" : "Top up"}</Link>
              </div>
            ) : profile.pay_mode === "transfer" ? null : profile.pay_mode === "hold"
              ? <div className="check" style={{ padding: "18px 0" }} key={4} data-testid="acct-card">
                  <span className="tick" style={{ background: profile.payment_ok ? "var(--mint)" : "var(--panel2)" }}>{profile.payment_ok ? <Tick /> : <b style={{ fontSize: 13 }}>4</b>}</span>
                  <span style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}><b>Credit or debit card</b><span className="muted" style={{ fontSize: 14 }}>{profile.card_expired ? `${profile.card_brand} ending ${profile.card_last4} has expired. Add your new card to keep bidding`
                    : profile.payment_method_id ? `${profile.card_brand} ending ${profile.card_last4}. Nothing is charged: if you win, we hold an amount on it until your payment clears` : "Needed before you bid. Nothing is charged to add it"}</span></span>
                  <Link className={`btn ${profile.payment_ok ? "btn-soft" : "btn-blue"}`} href="/join?step=4&next=/account" style={{ height: 42, fontSize: 14, padding: "0 18px" }}>{profile.payment_method_id ? "Replace" : "Add"}</Link>
                </div>
              : profile.pay_mode === "card"
              ? row(4, "Payment card", !!profile.payment_method_id, profile.payment_method_id ? `${profile.card_brand} ending ${profile.card_last4}. Charged automatically if you win` : "Needed before you bid")
              : <div className="check" style={{ padding: "18px 0" }} key={4}>
                  <span className="tick" style={{ background: profile.payment_ok ? "var(--mint)" : "var(--panel2)" }}>{profile.payment_ok ? <Tick /> : <b style={{ fontSize: 13 }}>4</b>}</span>
                  <span style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}><b>Bidding deposit</b><span className="muted" style={{ fontSize: 14 }} data-testid="acct-deposit">{profile.deposit && profile.deposit.balance > 0 ? `${money(profile.deposit.balance)} · ${limitLine(profile.deposit)}` : "Refundable. Paid by PayID or bank transfer, never a card"}</span></span>
                  <Link className={`btn ${profile.payment_ok ? "btn-soft" : "btn-blue"}`} href="/account/deposit" style={{ height: 42, fontSize: 14, padding: "0 18px" }}>{profile.payment_ok ? "Manage" : "Add"}</Link>
                </div>}
            {!market && row(5, "ID", profile.id_status === "verified", profile.id_status === "verified" ? "Verified" : profile.id_status === "pending" ? "Being checked" : profile.id_status === "failed" ? "Couldn't be verified. Try again" : "Driver licence or passport, checked once")}
          </div>

          <div id="invoices">
            <h2 className="d3" style={{ fontSize: 36, marginBottom: 16 }}>{market ? "What you've won and bought." : "Invoices."}</h2>
            {invoices?.length ? (
              <div className="ss" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(300px,1fr))" }}>
                {invoices.map((inv: { id: string; ref: string; status: string; total: number; created_at: string; lots: { title: string } | null }) => (
                  <Link key={inv.id} href={`/account/invoices/${inv.id}`} className="soft" style={{ background: "#FFFFFF", border: `2px solid ${INV_TAG[inv.status][0]}` }}>
                    <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b>{inv.ref}</b><span className="tag" style={{ background: INV_TAG[inv.status][0] }}>{INV_TAG[inv.status][1]}</span></span>
                    <span style={{ fontWeight: 700 }}>{inv.lots?.title}</span>
                    <span className="muted">{money(inv.total, true)} · {dateLong(inv.created_at)}</span>
                  </Link>
                ))}
              </div>
            ) : <p className="muted">{market ? "Nothing yet. When you win or buy something, it appears here with the seller's details and how to pay them." : "No invoices yet. When you win or buy a vehicle, the invoice appears here."}</p>}
          </div>

          <NotifySettings initial={profile.notify} liveOnly={liveOnly} weekly={settings.auction?.format !== "live"} market={market} remindDefault={profile.remind_default ?? null} />

          {/* the member name: on listings, the profile and feedback (migration 48) */}
          <div className="soft" style={{ gap: 10 }} data-testid="account-member-name">
            <h2 className="d3" style={{ fontSize: 36, marginBottom: 4 }}>Member name.</h2>
            {handle && <span>Your feedback and listings are at <Link className="blue" href={`/members/${encodeURIComponent(handle)}`} style={{ fontWeight: 700 }}>your profile ›</Link></span>}
            <MemberNameForm current={handle} />
          </div>
          <AccountExtras company={profile.company_name || ""} abn={profile.abn || ""} email={user.email} />

          <div>
            <h2 className="d3" style={{ fontSize: 36, marginBottom: 12 }}>Selling.</h2>
            {appraisals?.length ? appraisals.map((a: { id: string; ref: string; rego: string; state: string; status: string; lot_id: number | null }) => {
              const idx = STEPS.findIndex((s) => s[0] === a.status);
              return (
                <div className="soft" key={a.id} style={{ gap: 4, marginBottom: 12 }}>
                  <b style={{ fontSize: 18 }}>{a.rego} ({a.state}) · {a.ref}</b>
                  {STEPS.map(([k, label], i) => (
                    <div className="check" key={k} style={{ border: 0, padding: "8px 0" }}><span className="tick" style={{ background: i <= idx ? "var(--mint)" : "#FFFFFF" }}>{i <= idx ? <Tick /> : <b style={{ fontSize: 13 }}>{i + 1}</b>}</span><span style={{ fontWeight: i <= idx ? 700 : 500 }}>{label}</span></div>
                  ))}
                  {a.lot_id && <Link className="more" style={{ fontSize: 16 }} href={`/lot/${a.lot_id}`}>View your listing ›</Link>}
                </div>
              );
            }) : market
              ? <div className="soft"><span>Your listings, questions from buyers and what you&apos;ve sold are in My listings.</span><span style={{ display: "flex", gap: 10, flexWrap: "wrap" }}><Link className="btn btn-blue" href="/sell/new" style={{ height: 46, fontSize: 15 }}>List an item</Link><Link className="btn btn-soft" href="/sell/dashboard" style={{ height: 46, fontSize: 15, background: "#FFFFFF" }}>My listings</Link></span></div>
              : <div className="soft"><span>You&apos;re not selling anything yet.</span><Link className="btn btn-dark" href="/sell" style={{ alignSelf: "flex-start", height: 46, fontSize: 15 }}>Get a free appraisal</Link></div>}
          </div>
        </div>
      </div>
    </div>
  );
}
