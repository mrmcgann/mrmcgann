import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getSettingsCached } from "@/lib/cache";
import { AccountNav } from "@/app/account/AccountNav";
import { ID_CHECK, STORE_PAY_LINE, STORE_PERKS, STORE_WORDS as W, storePrice, storeSetup, type StoreForm } from "@/lib/stores";
import { formatAbn } from "@/lib/abn";
import { dateLong, money } from "@/lib/format";
import { StoreEditor } from "./StoreEditor";
import { StorePay } from "./StorePay";

export const metadata: Metadata = { title: "Your store", robots: { index: false } };
export const dynamic = "force-dynamic";

// A business's store page (migration 49): set it up, wait for our team to approve it (migration 66), pay by the month, see
// the tax invoices, stop any time.
export default async function YourStore({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { supabase, user, profile } = await getSession();
  if (!user || !profile) redirect("/signin?next=/account/store");
  const { session } = await searchParams;
  const p = profile as typeof profile & { company_name?: string | null; abn?: string | null };
  const settings = await getSettingsCached();
  const price = storePrice(settings.selling as { store_price?: unknown });
  const setup = storeSetup(settings.selling as { store_setup?: unknown });
  const { data: st } = await supabase.from("stores").select("*").eq("owner_id", user.id).maybeSingle();
  const [{ data: pv }, { data: pays }] = st
    ? await Promise.all([supabase.from("store_private").select("dealer_licence, dealer_licence_state, licence_checked_at, cancel_at, note, declined_why").eq("store_id", st.id).maybeSingle(),
        supabase.from("store_payments").select("id, amount, period_start, period_end, paid_at, status").eq("store_id", st.id).order("paid_at", { ascending: false }).limit(24)])
    : [{ data: null }, { data: [] }];
  const live = !!st && st.status === "active" && st.approval === "approved" && !!st.paid_until && new Date(st.paid_until).getTime() > Date.now();
  // our team approves a store before it goes live (migration 66): asked, approved or declined
  const approval = (st?.approval || null) as "asked" | "approved" | "declined" | null;
  const business = !!p.company_name && !!p.abn && profile.id_status === "verified";
  const initial: StoreForm | null = st ? { ...st, dealer_licence: pv?.dealer_licence || "", dealer_licence_state: pv?.dealer_licence_state || "" } : null;
  return (
    <div className="wrap"><div className="acctgrid">
      <AccountNav current="store" profile={profile} />
      <div style={{ display: "flex", flexDirection: "column", gap: 24, minWidth: 0, maxWidth: 860 }}>
        <h1 className="d2">{W.title}</h1>
        <p className="lede" style={{ margin: 0 }}>{W.lede}</p>
        <ul style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>{STORE_PERKS.map((x) => <li key={x}>{x}</li>)}</ul>
        <p className="muted" style={{ margin: 0 }}>{STORE_PAY_LINE(price, setup)} {W.approvalLine}</p>
        {!business ? (
          <div className="notice" data-testid="store-needs-business">{!p.company_name || !p.abn ? <>{W.needsBusiness} <Link className="blue" href="/account">{W.businessLink}</Link></> : <>{ID_CHECK.sub} <Link className="blue" href="/join?step=5&next=/account/store">{ID_CHECK.start(false)}</Link></>}</div>
        ) : <>
          {st?.status === "suspended" && <div className="notice bad">{W.suspended(pv?.note)}</div>}
          {st?.status !== "suspended" && approval === "asked" && <div className="notice" role="status" data-testid="store-asked">{W.asked}</div>}
          {st?.status !== "suspended" && approval === "declined" && <div className="notice bad" data-testid="store-declined">{W.declined(pv?.declined_why)}</div>}
          {st?.status !== "suspended" && approval === "approved" && !st?.paid_until && <div className="notice ok" data-testid="store-approved">{W.approved}</div>}
          {live && <div className="notice ok" data-testid="store-live">{W.live} <Link className="blue" href={`/stores/${st!.slug}`}>tyrebiter.com.au/stores/{st!.slug}</Link>. {pv?.cancel_at ? W.stopping(dateLong(pv.cancel_at)) : W.paidTo(dateLong(new Date(new Date(st!.paid_until).getTime() - 3 * 86400000).toISOString()))}</div>}
          <span className="muted">{W.forBusiness(p.company_name || "", formatAbn(p.abn))}{pv?.dealer_licence ? ` ${pv.licence_checked_at ? W.licenceShown : W.licenceChecking}` : ""}</span>
          <StoreEditor initial={initial} live={!!st?.paid_until} approval={approval} session={session} />
          {st && st.status !== "suspended" && approval === "approved" && <StorePay live={live} cancelled={!!pv?.cancel_at} price={price} setup={(pays || []).length ? 0 : setup} />}
          {(pays || []).length > 0 && (
            <div className="soft" style={{ gap: 8 }}>
              <b>{W.payments}</b>
              <div className="rows">{(pays || []).map((x) => <div key={x.id}><span className="muted">{dateLong(x.paid_at)}{x.period_end ? W.paymentTo(dateLong(x.period_end)) : ""}</span><b>{money(x.amount, true)}</b><a className="blue" href={`/api/stores/invoice/${x.id}`} target="_blank" rel="noreferrer">{W.invoice}</a></div>)}</div>
            </div>
          )}
        </>}
      </div>
    </div></div>
  );
}
