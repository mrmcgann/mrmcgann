import { revalidateTag } from "next/cache";
import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail, friendly } from "@/lib/api";
import { photoUrl } from "@/lib/photos";
import { allow, clientIp, userAgent } from "@/lib/ratelimit";
import { BLANK_LISTING, EDIT_WORDS, LIST_STEPS, editLocks, editProblem, editState, formFromRow, listingProblem, listingRow, stepProblem, type ListingForm } from "@/lib/listItem";
import { MARKET_SELLER_ACKS, isMarketLot } from "@/lib/marketplace";
import { MARKET_TERMS_VERSION } from "@/content/marketplace";
import { isAbn, cleanAbn } from "@/lib/abn";
import { feedbackError, memberNameProblem } from "@/lib/feedback";

// List an item (migration 52; register section 27): the seller's own drafts, written by the server for them.
// GET ?id=: a listing of theirs, its photos and what they've confirmed; a live one says whether it can be edited.
// POST { op: "save", id?, step, form }: creates or updates the draft, checked up to the step they've reached.
// POST { op: "confirm", id, ... }: the seller terms and declarations, where it is, and how the buyer pays them.
// POST { op: "edit", id, form, pay? }: a change to their live listing until the first bid (migration 57); a higher
// price band answers 402 with code "edit_fee" and the amount `due`, and is taken from the balance once sent back as `pay`.
// Paying to list and going live are /api/listing-fee (from the balance or by card).
type Step = (typeof LIST_STEPS)[number][0];
const ORDER = LIST_STEPS.map(([k]) => k);
const txt = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);

async function mine(id: number, userId: string) {
  const { data } = await supabaseAdmin().from("lots").select("*").eq("id", id).maybeSingle();
  return data && data.seller_id === userId ? (data as Record<string, unknown>) : null;
}

export async function GET(req: Request) {
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return fail("Which listing?");
  const lot = await mine(id, user.id);
  if (!lot) return fail("We couldn't find that listing in your account.", 404);
  const admin = supabaseAdmin();
  const [{ data: priv }, { data: photos }, { data: agreed }] = await Promise.all([
    admin.from("lot_private").select("reserve_price, seller_address, pickup_notes").eq("lot_id", id).maybeSingle(),
    admin.from("lot_photos").select("id, path, sort").eq("lot_id", id).order("sort"),
    admin.from("seller_agreements").select("id").eq("lot_id", id).eq("status", "signed").limit(1).maybeSingle(),
  ]);
  // a live listing of theirs on the marketplace: whether they can change it now, what stays, and when it closes
  const state = lot.status === "live" && isMarketLot(lot) ? editState(lot) : null;
  return json({ id, status: lot.status, form: formFromRow(lot, priv?.reserve_price == null ? null : Number(priv.reserve_price)),
    // each with its address, for the apps
    photos: (photos || []).map((p) => ({ ...p, url: photoUrl(String(p.path)) })),
    confirmed: !!agreed, address: priv?.seller_address || "", addressNotes: priv?.pickup_notes || "",
    edit: state ? { state, locks: editLocks(lot), closes: lot.ends_at ?? null } : null });
}

/** The reserve as the form has it: its digits and dots, rounded; nothing (or nothing that's a number) is no reserve. */
const reserveOf = (form: ListingForm) => (String(form.reserve || "").trim() ? Math.round(Number(String(form.reserve).replace(/[^0-9.]/g, ""))) : null);

/** How a seller's asking price can show (migration 164), with the way this listing already shows its own: asked only for one
 *  that isn't shown in full. */
async function waysFor(form: ListingForm, seller: string, lot: { price_type?: string | null } | null) {
  if (form.price_type !== "plus_gst" && form.price_type !== "poa") return null;
  const { data } = await supabaseAdmin().rpc("seller_price_ways", { p_seller: seller });
  return [...((data as string[] | null) || []), lot?.price_type || "asking"];
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`listing:${user.id}`, 120, 3600))) return fail("Too many changes in an hour. Try again soon.", 429);
  const { data: me } = await db.rpc("me");
  if (!me?.details_done || !me?.mobile_verified) return fail("Add your details and check your mobile number first.");
  if (me.suspended) return fail("Your account is suspended. Contact us.");
  const admin = supabaseAdmin();
  // who's selling: a business's buyers keep their rights whatever its listing says (migration 112)
  const seller: { business: boolean; ways?: string[] | null } = { business: me.membership === "business" };

  if (b.op === "save") {
    const form: ListingForm = { ...BLANK_LISTING, ...(b.form || {}) };
    const step: Step = ORDER.includes(b.step) ? b.step : "category";
    seller.ways = await waysFor(form, user.id, form.price_type !== "asking" && Number(b.id) ? await mine(Number(b.id), user.id) : null);
    for (const s of ORDER.slice(0, ORDER.indexOf(step) + 1)) {
      const p = stepProblem(s, form, seller);
      if (p) return fail(p);
    }
    const row = listingRow(form);
    const reserve = reserveOf(form);
    const id = Number(b.id) || null;
    if (id) {
      const lot = await mine(id, user.id);
      if (!lot) return fail("We couldn't find that listing in your account.", 404);
      if (lot.status !== "draft") return fail("It's listed now, so it can't be changed here. Ask us if something needs correcting.");
      const { error } = await admin.from("lots").update(row).eq("id", id).eq("status", "draft");
      if (error) return fail(friendly(error.message));
      if (ORDER.indexOf(step) >= ORDER.indexOf("price")) await admin.from("lot_private").upsert({ lot_id: id, reserve_price: reserve });
      return json({ ok: true, id });
    }
    // a new draft: at most 20 drafts at a time
    const { count } = await admin.from("lots").select("id", { count: "exact", head: true }).eq("seller_id", user.id).eq("status", "draft");
    if ((count || 0) >= 20) return fail("You have 20 listings you haven't finished. Finish or delete some first.");
    // how it's sold comes from the form (an auction, or an asking price: migration 64)
    const { data: made, error } = await admin.from("lots").insert({ ...row, status: "draft", seller_id: user.id }).select("id").single();
    if (error || !made) return fail(friendly(error?.message) || "We couldn't start your listing. Try again.");
    await admin.from("lot_private").upsert({ lot_id: made.id, reserve_price: reserve });
    return json({ ok: true, id: Number(made.id) });
  }

  if (b.op === "confirm") {
    const id = Number(b.id);
    const lot = await mine(id, user.id);
    if (!lot) return fail("We couldn't find that listing in your account.", 404);
    if (lot.status !== "draft") return fail("It's listed already.");
    const form = formFromRow(lot);
    seller.ways = await waysFor(form, user.id, lot);
    for (const s of ORDER.slice(0, ORDER.indexOf("delivery") + 1)) {
      const p = stepProblem(s, form, seller);
      if (p) return fail(p);
    }
    const acks = MARKET_SELLER_ACKS.map(([k]) => k).filter((k) => Array.isArray(b.acknowledgements) && b.acknowledgements.includes(k));
    if (acks.length < MARKET_SELLER_ACKS.length) return fail("Tick each box to agree to it.");
    if (!b.agree) return fail("Tick the box to accept the seller terms.");
    // an asking price (migration 64): the seller gives a buyer their address and account themselves, so we keep neither
    const asking = form.sale === "classified";
    const address = asking ? "" : txt(b.address, 200);
    if (!asking && address.length < 8) return fail("Add the street address where it is. Buyers get it only once you've confirmed their payment.");
    const bsb = String(b.bank?.bsb || "").replace(/\D/g, ""), acct = String(b.bank?.account || "").replace(/\D/g, ""), bankName = txt(b.bank?.name, 120);
    const payid = txt(b.bank?.payid, 120);
    const needsBank = !asking && (form.pay_methods || []).some((m) => m === "bank" || m === "payid");
    if (needsBank && (!/^\d{6}$/.test(bsb) || !/^\d{5,10}$/.test(acct) || bankName.length < 2)) return fail("Add the account the buyer pays into (name, 6-digit BSB and account number). They see it only once they've won.");
    if (needsBank && form.pay_methods.includes("payid") && payid.length < 5) return fail("Add your PayID (an email address, mobile number or ABN).");
    const business = b.business === true;
    const abn = business && b.abn ? cleanAbn(String(b.abn)) : null;
    if (business && b.gst && (!abn || !isAbn(abn))) return fail("Check the ABN.");
    // the member name shows on the listing and with feedback (migration 48)
    const { data: handle } = await db.from("member_names").select("name").eq("user_id", user.id).maybeSingle();
    if (!handle?.name) {
      const name = txt(b.memberName, 20);
      if (!name) return fail("Choose your member name: it's shown on your listing instead of your real name.");
      // checked and worded as the member name page does it (friendly() would read "bad_name" as an ad's "ad_name")
      const nameProblem = memberNameProblem(name);
      if (nameProblem) return fail(nameProblem);
      const { error: nameError } = await db.rpc("set_member_name", { p_name: name });
      if (nameError) return fail(feedbackError(nameError.message));
    }
    const { data: fee } = await admin.rpc("listing_fee_amount");
    await admin.from("seller_agreements").update({ status: "superseded" }).eq("lot_id", id).eq("status", "signed");
    const { error } = await admin.from("seller_agreements").insert({
      lot_id: id, seller_id: user.id, version: `market-${MARKET_TERMS_VERSION}`, signed_name: `${me.first_name || ""} ${me.last_name || ""}`.trim() || user.email,
      fees: { listing_fee: Number(fee ?? 49) }, disclosures: { business: business ? "yes" : "no" }, gst_registered: business && !!b.gst, abn,
      owner_type: business ? "company" : "individual", acknowledgements: acks, ip: await clientIp(), user_agent: await userAgent(),
    });
    if (error) return fail("We couldn't save that. Try again.");
    await Promise.all([
      admin.from("lots").update({ disclosures: { ...((lot.disclosures as Record<string, unknown>) || {}), business: business ? "yes" : "no" }, gst_status: business && b.gst ? "inc" : "private" }).eq("id", id),
      asking ? Promise.resolve(null) : admin.from("lot_private").upsert({ lot_id: id, seller_address: address, pickup_notes: txt(b.addressNotes, 300) || null }),
      needsBank ? admin.from("seller_bank").upsert({ seller_id: user.id, account_name: bankName, bsb: `${bsb.slice(0, 3)}-${bsb.slice(3)}`, account_number: acct, payid: payid || null,
        confirmed_at: null, updated_at: new Date().toISOString() }) : Promise.resolve(null),
    ]);
    return json({ ok: true });
  }

  if (b.op === "edit") {
    const id = Number(b.id);
    const lot = await mine(id, user.id);
    if (!lot) return fail("We couldn't find that listing in your account.", 404);
    if (lot.status !== "live" || !isMarketLot(lot)) return fail(EDIT_WORDS.edit_closed);
    const state = editState(lot);
    if (state !== "open") return fail(EDIT_WORDS[state === "bids" ? "edit_bids" : "edit_closed"]);
    // checked as a draft is at every step, then against what stays once it's live
    const form: ListingForm = { ...BLANK_LISTING, ...(b.form || {}) };
    seller.ways = await waysFor(form, user.id, lot);
    const problem = listingProblem(form, seller);
    if (problem) return fail(problem.problem);
    const { data: priv } = await admin.from("lot_private").select("reserve_price").eq("lot_id", id).maybeSingle();
    const locked = editProblem(formFromRow(lot, priv?.reserve_price == null ? null : Number(priv.reserve_price)), form, editLocks(lot));
    if (locked) return fail(locked);
    const pay = Number(b.pay);
    const { data, error } = await admin.rpc("seller_edit_listing", {
      p_lot: id, p_seller: user.id, p_row: listingRow(form), p_reserve: reserveOf(form), p_pay: Number.isFinite(pay) && pay > 0 ? pay : null,
    });
    if (error) {
      // a higher price band: the amount, for the seller to agree to before it comes off their balance
      const due = /\bedit_fee:([\d.]+)/.exec(error.message)?.[1];
      return due ? json({ error: friendly(error.message), code: "edit_fee", due: Number(due) }, 402) : fail(friendly(error.message));
    }
    revalidateTag(`lot-${id}`);
    revalidateTag("lots");
    return json(data);
  }

  if (b.op === "delete") {
    const id = Number(b.id);
    const lot = await mine(id, user.id);
    if (!lot) return fail("We couldn't find that listing in your account.", 404);
    if (lot.status !== "draft") return fail("Only a listing that isn't live yet can be deleted.");
    const { data: paid } = await admin.from("listing_fees").select("id").eq("lot_id", id).eq("status", "paid").limit(1);
    if (paid?.length) return fail("It's paid for, so it can't be deleted. List it, or ask us about a refund.");
    const { data: photos } = await admin.from("lot_photos").select("path").eq("lot_id", id);
    const { error } = await admin.from("lots").update({ status: "cancelled" }).eq("id", id).eq("status", "draft");
    if (error) return fail(friendly(error.message));
    if (photos?.length) await admin.storage.from("lot-photos").remove(photos.map((p) => String(p.path)));
    revalidateTag("lots");
    return json({ ok: true });
  }
  return fail("Unknown request.");
}
