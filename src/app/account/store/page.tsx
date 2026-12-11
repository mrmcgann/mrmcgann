import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getSettingsCached } from "@/lib/cache";
import { AccountNav } from "@/app/account/AccountNav";
import { STORE_PAY_LINE, STORE_PERKS, storePrice, storeSetup, type StoreForm } from "@/lib/stores";
import { formatAbn } from "@/lib/abn";
import { dateLong, money } from "@/lib/format";
import { StoreEditor } from "./StoreEditor";
import { StorePay } from "./StorePay";

export const metadata: Metadata = { title: "Your store", robots: { index: false } };
export const dynamic = "force-dynamic";

// A business's store page (migration 49): set it up, pay by the month, see the tax invoices, stop any time.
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
    ? await Promise.all([supabase.from("store_private").select("dealer_licence, dealer_licence_state, licence_checked_at, cancel_at, note").eq("store_id", st.id).maybeSingle(),
        supabase.from("store_payments").select("id, amount, period_start, period_end, paid_at, status").eq("store_id", st.id).order("paid_at", { ascending: false }).limit(24)])
    : [{ data: null }, { data: [] }];
  const live = !!st && st.status === "active" && !!st.paid_until && new Date(st.paid_until).getTime() > Date.now();
  const business = !!p.company_name && !!p.abn && profile.id_status === "verified";
  const initial: StoreForm | null = st ? { ...st, dealer_licence: pv?.dealer_licence || "", dealer_licence_state: pv?.dealer_licence_state || "" } : null;
  return (
    <div className="wrap"><div className="acctgrid">
      <AccountNav current="store" profile={profile} />
      <div style={{ display: "flex", flexDirection: "column", gap: 24, minWidth: 0, maxWidth: 860 }}>
        <h1 className="d2">Your store.</h1>
        <p className="lede" style={{ margin: 0 }}>A branded page for your business on Tyrebiter, with every listing you have live in one place.</p>
        <ul style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>{STORE_PERKS.map((x) => <li key={x}>{x}</li>)}</ul>
        <p className="muted" style={{ margin: 0 }}>{STORE_PAY_LINE(price, setup)}</p>
        {!business ? (
          <div className="notice" data-testid="store-needs-business">A store is for a business. {profile.id_status !== "verified" ? <>First <Link className="blue" href="/join?step=5&next=/account/store">verify your ID</Link>, then add</> : "Add"} your business name and ABN under Account settings on <Link className="blue" href="/account">your account page</Link>, then come back here.</div>
        ) : <>
          {st?.status === "suspended" && <div className="notice bad">Your store is suspended{pv?.note ? `: ${pv.note}` : "."} Call us to sort it out.</div>}
          {live && <div className="notice ok" data-testid="store-live">Live at <Link className="blue" href={`/stores/${st!.slug}`}>tyrebiter.com.au/stores/{st!.slug}</Link>{pv?.cancel_at ? `. You've stopped paying, so it comes down after ${dateLong(pv.cancel_at)}.` : `, paid to ${dateLong(new Date(new Date(st!.paid_until).getTime() - 3 * 86400000).toISOString())}.`}</div>}
          <span className="muted">For {p.company_name}, ABN {formatAbn(p.abn)}.{pv?.dealer_licence ? (pv.licence_checked_at ? " Your dealer licence is checked and shown." : " We'll check your dealer licence on the state's register, then show it.") : ""}</span>
          <StoreEditor initial={initial} live={!!st?.paid_until} session={session} />
          {st && st.status !== "suspended" && <StorePay live={live} cancelled={!!pv?.cancel_at} price={price} />}
          {(pays || []).length > 0 && (
            <div className="soft" style={{ gap: 8 }}>
              <b>Payments</b>
              <div className="rows">{(pays || []).map((x) => <div key={x.id}><span className="muted">{dateLong(x.paid_at)}{x.period_end ? ` · to ${dateLong(x.period_end)}` : ""}</span><b>{money(x.amount, true)}</b><a className="blue" href={`/api/stores/invoice/${x.id}`} target="_blank" rel="noreferrer">Tax invoice ›</a></div>)}</div>
            </div>
          )}
        </>}
      </div>
    </div></div>
  );
}
