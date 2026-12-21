import type { Metadata } from "next";
import { LIST_PAGE } from "@/lib/sellWords";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getSettingsCached } from "@/lib/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { EDIT_WORDS, editLocks, editState, formFromRow, LIST_STEPS } from "@/lib/listItem";
import { isMarketLot } from "@/lib/marketplace";
import { classifiedDays } from "@/lib/listingPlans";
import { phoneShown } from "@/lib/buyWords";
import { planPickerProps } from "@/lib/listingPlanProps";
import { ListingPlanPicker } from "@/components/seller/ListingPlanPicker";
import { ListItem } from "./ListItem";

export const metadata: Metadata = { title: "List an item", robots: { index: false } };
export const dynamic = "force-dynamic";

type Step = (typeof LIST_STEPS)[number][0];

// List an item (migration 52): the seller's own listing, step by step, then how it's shown and paying to list; and
// (migration 57) a change to their live listing until the first bid.
export default async function ListAnItem({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { supabase, user, profile } = await getSession();
  const here = `/sell/new${sp.id ? `?id=${encodeURIComponent(sp.id)}` : ""}`;
  if (!user || !profile) redirect(`/signin?next=${encodeURIComponent(here)}`);
  if (!profile.details_done || !profile.mobile_verified) redirect(`/join?next=${encodeURIComponent(here)}`);
  const id = Number(sp.id) || null;
  const admin = supabaseAdmin();
  let lot: Record<string, unknown> | null = null;
  let editing: "open" | "bids" | "sold" | "closed" | null = null;
  if (id) {
    const { data } = await admin.from("lots").select("*").eq("id", id).maybeSingle();
    if (!data || data.seller_id !== user.id) redirect("/sell/new");
    // a live listing of theirs: changed here until the first bid
    if (data.status === "live" && isMarketLot(data)) editing = editState(data);
    else if (data.status !== "draft") redirect(`/lot/${id}`);
    lot = data as Record<string, unknown>;
  }
  if (lot && editing && editing !== "open") {
    return (
      <div className="wrap" style={{ maxWidth: 980, padding: "clamp(32px,5vw,64px) 16px", display: "flex", flexDirection: "column", gap: 24 }}>
        <h1 className="d2">{LIST_PAGE.yours}</h1>
        <div className="notice" data-testid="li-edit-locked">{EDIT_WORDS[editing === "bids" ? "edit_bids" : editing === "sold" ? "edit_sold" : "edit_closed"]}</div>
        <span style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link className="more" href={`/lot/${id}`}>{LIST_PAGE.seeListing}</Link>
          <Link className="more" href="/sell/dashboard">{LIST_PAGE.mine}</Link>
        </span>
      </div>
    );
  }
  const [priv, photos, agreed, handle, bank, settings] = await Promise.all([
    id ? admin.from("lot_private").select("reserve_price, seller_address, pickup_notes").eq("lot_id", id).maybeSingle().then((r) => r.data) : null,
    id ? admin.from("lot_photos").select("id, path, sort").eq("lot_id", id).order("sort").then((r) => r.data || []) : [],
    id ? admin.from("seller_agreements").select("id").eq("lot_id", id).eq("status", "signed").limit(1).maybeSingle().then((r) => !!r.data) : false,
    supabase.from("member_names").select("name").eq("user_id", user.id).maybeSingle().then((r) => (r.data?.name as string) || null),
    supabase.from("seller_bank").select("account_name, bsb, account_number, payid").eq("seller_id", user.id).maybeSingle().then((r) => r.data),
    getSettingsCached(),
  ]);
  const asked = LIST_STEPS.some(([k]) => k === sp.step) ? (sp.step as Step) : "category";
  // a live listing opens on its details (its category stays, and it's listed already)
  const step: Step = !id ? "category" : editing && (asked === "category" || asked === "confirm") ? "details" : asked;
  const form = lot ? formFromRow(lot, priv?.reserve_price == null ? null : Number(priv.reserve_price)) : null;
  const picker = id && agreed && step === "confirm" ? await planPickerProps(id, settings.selling, profile) : null;
  const { data: media } = id ? await admin.rpc("lot_media_max", { p_lot: id }) : { data: 10 };

  return (
    <div className="wrap" style={{ maxWidth: 980, padding: "clamp(32px,5vw,64px) 16px", display: "flex", flexDirection: "column", gap: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "baseline" }}>
        <h1 className="d2">{editing ? LIST_PAGE.edit : lot ? LIST_PAGE.yours : LIST_PAGE.new}</h1>
        <Link className="more" href="/sell/dashboard">{LIST_PAGE.mine}</Link>
      </div>
      {!profile.authenticated && (
        <div className="notice" data-testid="li-auth-note">
          {LIST_PAGE.authNote} <Link className="blue" href={`/account/balance?back=${encodeURIComponent(here)}`} style={{ fontWeight: 700 }}>{LIST_PAGE.topUp}</Link>
        </div>
      )}
      {picker ? (
        <div className="li-sec" data-testid="li-plan">
          <ol className="li-steps" aria-label="Steps">{LIST_STEPS.map(([k, label], i) => <li key={k} className={i === LIST_STEPS.length - 1 ? "on" : "li-done"}><span className="n">{i + 1}</span><span className="l">{label}</span></li>)}</ol>
          <h2 className="d3">{LIST_PAGE.planTitle}</h2>
          <p className="muted" style={{ margin: 0 }}>{LIST_PAGE.planLine} <Link className="blue" href={`/sell/new?id=${id}&step=details`}>{LIST_PAGE.changeDetails}</Link></p>
          <ListingPlanPicker {...picker} hideRun session={sp.session && /^cs_[A-Za-z0-9_]+$/.test(sp.session) ? sp.session : null} />
        </div>
      ) : (
        <ListItem id={id} step={step} form={form} photos={(photos || []) as { id: string; path: string; sort: number }[]} confirmed={!!agreed}
          address={String(priv?.seller_address || "")} addressNotes={String(priv?.pickup_notes || "")} memberName={handle}
          fullName={[profile.first_name, profile.last_name].filter(Boolean).join(" ")}
          bank={bank ? { name: String(bank.account_name || ""), bsb: String(bank.bsb || ""), account: String(bank.account_number || ""), payid: String(bank.payid || "") } : null}
          mediaMax={Number(media) || 10} mobile={profile.mobile ? phoneShown(String(profile.mobile)) : ""} askingDays={classifiedDays(settings.selling as Parameters<typeof classifiedDays>[0])}
          edit={editing && lot ? { locks: editLocks(lot), closes: (lot.ends_at as string | null) ?? null } : null} />
      )}
    </div>
  );
}
