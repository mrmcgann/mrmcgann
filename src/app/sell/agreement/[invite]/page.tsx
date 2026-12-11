import Link from "next/link";
import type { Metadata } from "next";
import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSettingsCached } from "@/lib/cache";
import { SELLER_AGREEMENT, fillLegal } from "@/content/legal";
import { money } from "@/lib/format";
import { env } from "@/lib/env";
import { AgreementForm } from "./AgreementForm";
import { ListingConfirmForm } from "./ListingConfirmForm";
import { ListingPlanPicker } from "@/components/seller/ListingPlanPicker";
import { MemberNameForm } from "@/components/feedback/MemberNameForm";
import { planPickerProps } from "@/lib/listingPlanProps";
import { isMarketplace, privateLimit, type SellingSettings } from "@/lib/marketplace";
import { packagePrice } from "@/lib/listingPlans";
import { MARKET_SELLER_TERMS, marketLegal } from "@/content/marketplace";
import { agreementPrefill } from "@/lib/sellForm";
import { appointmentBase } from "@/lib/appointmentServer";
import { appointmentProblem } from "@/lib/appointment";
import { sellCategories, sellNoun } from "@/lib/vehicles";

export const metadata: Metadata = { title: "Your seller agreement", robots: { index: false } };
export const dynamic = "force-dynamic";

type Preview = { lot_id: number; title: string; status: string; suburb: string; state: string; vin: string | null; rego_plate: string | null; odometer: number | null; reserve_price: number | null; seller_id: string | null; signed: boolean };

export default async function SellerAgreementPage({ params }: { params: Promise<{ invite: string }> }) {
  const { invite } = await params;
  const { user, profile } = await getSession();
  const { data } = /^[0-9a-f]{32}$/.test(invite) ? await supabaseAdmin().rpc("invite_preview", { p_invite: invite }) : { data: null };
  const v = data as Preview | null;
  const here = `/sell/agreement/${invite}`;
  const settings = await getSettingsCached();
  const inspectionFee = Number((settings.selling as { pre_inspection_fee?: number } | undefined)?.pre_inspection_fee || 0);
  const clauses = fillLegal(SELLER_AGREEMENT, settings);
  const noun = sellNoun(sellCategories(settings.selling));
  // the marketplace (migration 44): the owner confirms their listing and pays to list; no appointment, no agency
  const market = isMarketplace(settings.selling as SellingSettings);
  const fee = packagePrice("basic", 0, settings.selling as Parameters<typeof packagePrice>[2]);   // the cheapest listing, for "From $19"

  if (!v) return <Shell noun={noun} market={market}><div className="notice bad">This link isn&apos;t valid or has expired. Call us on {env.phone} and we&apos;ll send a new one.</div></Shell>;
  if (v.seller_id && v.seller_id !== user?.id) return <Shell noun={noun} market={market}><div className="notice bad">This listing is already linked to another account. If that&apos;s not right, call us on {env.phone}.</div></Shell>;
  if (market && v.signed && v.seller_id === user?.id) {
    const [{ data: paid }, picker] = await Promise.all([supabaseAdmin().rpc("listing_fee_ok", { p_lot: v.lot_id }), planPickerProps(v.lot_id, settings.selling, profile)]);
    return <Shell title={v.title} noun={noun} market>
      <div className="notice ok" data-testid="agreement-signed">You&apos;ve confirmed your listing and accepted the seller terms.{paid ? " Your listing is paid for: we'll check the details and let you know when it goes live. You can still change how long it runs from your seller dashboard." : ""}</div>
      {!paid && picker && <div className="soft"><b>Last step: how it runs, and paying to list.</b><span className="muted">Choose how long your auction runs, when it closes and how it&apos;s shown, then pay by card on Stripe&apos;s secure page. Nothing comes off the price when it sells. If we don&apos;t publish it, we refund what you paid.</span><ListingPlanPicker {...picker} /></div>}
      <Link className="btn btn-soft" href="/sell/dashboard">Go to your seller dashboard</Link></Shell>;
  }
  if (v.signed && v.seller_id === user?.id) {
    return <Shell title={v.title} noun={noun}><div className="notice ok" data-testid="agreement-signed">You&apos;ve signed your appointment of Tyrebiter. We&apos;ll countersign it and email you a signed copy, check your papers, and let you know when the auction goes live.</div><Link className="btn btn-blue" href="/sell/dashboard">Go to your seller dashboard</Link></Shell>;
  }

  const steps: [boolean, string, string][] = user ? [
    [!!profile?.details_done, "Your details (legal name, date of birth, address)", `/join?step=2&seller=1&next=${encodeURIComponent(here)}`],
    [!!profile?.mobile_verified, "Verify your mobile", `/join?step=3&seller=1&next=${encodeURIComponent(here)}`],
    [profile?.id_status === "verified", "Verify your ID (a photo of your licence or passport, in your browser)", `/join?step=5&seller=1&next=${encodeURIComponent(here)}`],
  ] : [];
  const ready = user && steps.every(([ok]) => ok);
  // If they used the sell form, their answers are filled in here (they check them and sign again with their verified ID).
  const { data: ap } = ready ? await supabaseAdmin().from("appraisals").select("ref, disclosures, details").eq("lot_id", v.lot_id).not("signed_at", "is", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
  const prefill = ap?.disclosures && Object.keys(ap.disclosures).length ? agreementPrefill(ap.disclosures) : undefined;
  const { data: nameRow } = market && ready && user ? await supabaseAdmin().from("member_names").select("name").eq("user_id", user.id).maybeSingle() : { data: null };
  const handle = (nameRow?.name as string | undefined) || null;
  // Form 9 as it will be signed: the page previews it as the seller fills in the form; the server builds it again when they sign.
  const base = ready && user && !market ? await appointmentBase(supabaseAdmin(), v.lot_id, user.id) : null;
  const blocked = base ? appointmentProblem(base) : "";

  return (
    <Shell title={v.title} noun={noun} market={market}>
      <div className="soft">
        <b style={{ fontSize: 18 }}>{v.title}</b>
        {(v.vin || v.rego_plate) && <span className="muted">{[v.vin ? `VIN ${v.vin}` : "", v.rego_plate ? `Rego ${v.rego_plate}` : ""].filter(Boolean).join(" · ")}</span>}
        {v.reserve_price != null && <span>Reserve we discussed: <b>{money(v.reserve_price)}</b> (you can change it below)</span>}
      </div>
      {!user ? (
        <div className="soft">
          <b>First, create your free account (or sign in).</b>
          <span className="muted">We verify every seller&apos;s identity, just like every bidder. It keeps scammers off Tyrebiter.</span>
          <div className="pill-row"><Link className="btn btn-blue" href={`/join?seller=1&next=${encodeURIComponent(here)}`}>Create account</Link><Link className="btn btn-soft" href={`/signin?next=${encodeURIComponent(here)}`}>Sign in</Link></div>
        </div>
      ) : !ready ? (
        <div className="soft">
          <b>Before you sign, three quick checks.</b>
          {steps.map(([ok, label, href]) => (
            <div className="check" key={label}><span className="tick" style={{ background: ok ? "var(--mint)" : "var(--panel2)" }}>{ok ? "✓" : ""}</span><span style={{ flex: 1 }}>{label}</span>{!ok && <Link className="btn btn-dark" style={{ height: 40, fontSize: 14 }} href={href}>Do it now</Link>}</div>
          ))}
        </div>
      ) : market && user ? (
        <>
          {/* the member name goes on the listing and with the feedback (migration 48) */}
          <div className="soft" style={{ gap: 10 }} data-testid="seller-member-name">
            <b>{handle ? `You're ${handle} on Tyrebiter.` : "First, your member name."}</b>
            <MemberNameForm current={handle} label={handle ? "Change your member name" : "Choose the name buyers see on your listing"} />
          </div>
          {prefill && <div className="notice ok" data-testid="agreement-prefilled">We&apos;ve filled in the answers from your sell form ({ap?.ref}). Check them, change anything that&apos;s different now, and confirm.</div>}
          <ListingConfirmForm invite={invite} userId={user.id} reserve={v.reserve_price} legalName={`${profile?.first_name} ${profile?.last_name}`}
            clauses={marketLegal(MARKET_SELLER_TERMS, settings)} prefill={prefill} ownerType={(ap?.details as Record<string, string> | null)?.owner_type}
            fee={fee} limit={privateLimit(settings.selling as SellingSettings)}
            pickupDefault={[profile?.street, [profile?.suburb, profile?.state, profile?.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ")} />
        </>
      ) : !base || blocked ? (
        <div className="notice bad" data-testid="agreement-blocked">{blocked || `We couldn't load your details. Call us on ${env.phone}.`}</div>
      ) : (
        <>
          {prefill && <div className="notice ok" data-testid="agreement-prefilled">We&apos;ve filled in the answers from your sell form ({ap?.ref}). Check them, change anything that&apos;s different now, and sign.</div>}
          <AgreementForm invite={invite} userId={user.id} reserve={v.reserve_price} legalName={`${profile?.first_name} ${profile?.last_name}`} clauses={clauses} base={base}
            company={{ name: profile?.company_name || null, abn: profile?.abn || null }}
            prefill={prefill} ownerType={(ap?.details as Record<string, string> | null)?.owner_type} inspectionFee={inspectionFee}
            pickupDefault={[profile?.street, [profile?.suburb, profile?.state, profile?.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ")} />
        </>
      )}
    </Shell>
  );
}

function Shell({ title, noun = "vehicle", market = false, children }: { title?: string; noun?: string; market?: boolean; children: React.ReactNode }) {
  if (market) return (
    <div className="wrap" style={{ maxWidth: 860, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 22 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>Selling on Tyrebiter{title ? ` · ${title}` : ""}</span>
      <h1 className="d2" style={{ fontSize: "clamp(38px,6vw,64px)" }}>Confirm your listing.</h1>
      <p className="lede" style={{ margin: 0 }}>Check the details of your {noun}, tell us where it&apos;s kept and how your buyer pays you, and accept the seller terms. Then choose how long your auction runs and how it&apos;s shown, pay to list, and we check it and put it live. It takes about ten minutes.</p>
      {children}
    </div>
  );
  return (
    <div className="wrap" style={{ maxWidth: 860, padding: "clamp(40px,6vw,72px) 16px", display: "flex", flexDirection: "column", gap: 22 }}>
      <span className="eyebrow" style={{ color: "var(--grape)" }}>Selling with Tyrebiter{title ? ` · ${title}` : ""}</span>
      <h1 className="d2" style={{ fontSize: "clamp(38px,6vw,64px)" }}>Your seller agreement.</h1>
      <p className="lede" style={{ margin: 0 }}>Tell us about the {noun} honestly, confirm you own it, tell us where to send the money, and sign your appointment of Tyrebiter to sell it. It takes about ten minutes.</p>
      {children}
    </div>
  );
}
