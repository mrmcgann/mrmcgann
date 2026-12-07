import { currentUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail, friendly } from "@/lib/api";
import { allow, clientIp, userAgent } from "@/lib/ratelimit";
import { sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { cleanDisclosures, cleanSignature, signatureSvg } from "@/lib/sellForm";
import { MARKET_SELLER_ACKS } from "@/lib/marketplace";

const txt = (v: unknown, n = 500) => String(v ?? "").trim().slice(0, n);

// The marketplace (migration 44): the owner confirms their listing and accepts the seller terms (no appointment, no
// agency). We store what they agreed, their declarations, where it's kept and how the buyer pays them. They pay the
// listing fee next, from the agreement page or their dashboard.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const db = await supabaseServer();
  const user = await currentUser(db);
  if (!user) return fail("Sign in first.", 401);
  if (!(await allow(`confirm:${user.id}`, 10, 3600))) return fail("Too many attempts. Try again in a while.", 429);
  const { data: me } = await db.rpc("me");
  if (!me?.details_done || !me?.mobile_verified) return fail("Add your details and verify your mobile first.");
  if (me.id_status !== "verified") return fail("Verify your ID first. It takes about two minutes.");
  if (!b.agree) return fail("Tick the box to accept the seller terms.");
  // the member name goes on the listing and with the feedback (migration 48)
  const { data: handle } = await db.from("member_names").select("name").eq("user_id", user.id).maybeSingle();
  if (!handle?.name) return fail("Choose your member name first (at the top of this page): it's shown on your listing.");
  const name = txt(b.signedName, 120);
  if (name.toLowerCase().replace(/\s+/g, " ") !== `${me.first_name} ${me.last_name}`.toLowerCase().replace(/\s+/g, " ")) {
    return fail(`Type your full legal name exactly as verified: ${me.first_name} ${me.last_name}.`);
  }
  const whole = (v: unknown) => { const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? Math.round(n) : null; };
  const reserve = String(b.reserve ?? "").trim() ? whole(b.reserve) : null;
  if (String(b.reserve ?? "").trim() && (reserve == null || reserve <= 0 || reserve > 5_000_000)) return fail("Check the reserve amount.");
  const buyNow = String(b.buyNow ?? "").trim() ? whole(b.buyNow) : null;
  if (String(b.buyNow ?? "").trim() && (buyNow == null || buyNow <= 0 || buyNow > 5_000_000)) return fail("Check the Buy Now price.");
  if (buyNow != null && reserve != null && buyNow < reserve) return fail("The Buy Now price can't be below your reserve.");
  const business = b.disclosures?.business === "yes" || b.ownerType === "company" || !!b.gst;
  const { value: disclosures, error: discError } = cleanDisclosures(b.disclosures || {}, { business });
  if (discError) return fail(discError);
  const signature = cleanSignature(b.signature);
  if (!signature && !b.noDraw) return fail("Sign in the box (with your finger, a pen or the mouse).");
  const docs = (Array.isArray(b.docs) ? b.docs : []).filter((p: unknown) => typeof p === "string" && p.startsWith(`${user.id}/`)).slice(0, 10);
  if (!docs.length) return fail("Upload a photo of the registration papers (or proof of ownership).");
  const bsb = String(b.bank?.bsb || "").replace(/[^0-9]/g, ""), acct = String(b.bank?.account || "").replace(/[^0-9]/g, "");
  if (!/^\d{6}$/.test(bsb) || !/^\d{5,10}$/.test(acct) || !txt(b.bank?.name)) return fail("Check where the buyer pays you (account name, 6-digit BSB, account number).");
  const payid = txt(b.bank?.payid, 120);
  if (payid && payid.length < 5) return fail("Check the PayID (an email address, mobile number or ABN), or leave it empty.");
  const pickup = txt(b.pickupAddress, 200);
  if (pickup.length < 8) return fail("Add the address where it's kept.");
  const acks = MARKET_SELLER_ACKS.map(([k]) => k).filter((k) => Array.isArray(b.acknowledgements) && b.acknowledgements.includes(k));
  if (acks.length < MARKET_SELLER_ACKS.length) return fail("Tick each box to agree to it.");

  const admin = supabaseAdmin();
  const ownerType = ["individual", "joint", "company", "trust"].includes(b.ownerType) ? String(b.ownerType) : "individual";
  const { data: inv } = await admin.from("lot_private").select("lot_id").eq("seller_invite", String(b.invite || "")).maybeSingle();
  if (!inv?.lot_id) return fail("This link isn't valid or has expired. Call us and we'll send a new one.");
  const { data: fee } = await admin.rpc("listing_fee_amount");
  const { data: agreementId, error } = await admin.rpc("sign_seller_agreement", {
    p_user: user.id, p_invite: String(b.invite || ""), p_name: name, p_reserve: reserve, p_disclosures: { ...disclosures, business: business ? "yes" : "no" },
    p_gst: !!b.gst, p_abn: b.gst ? txt(b.abn, 20) : null, p_owner_type: ownerType,
    p_docs: docs, p_ip: await clientIp(), p_ua: await userAgent(),
  });
  if (error) return fail(friendly(error.message));
  await Promise.all([
    admin.from("seller_agreements").update({ fees: { listing_fee: Number(fee ?? 49) }, acknowledgements: acks }).eq("id", agreementId as string),
    admin.from("lot_private").upsert({ lot_id: inv.lot_id, seller_address: pickup, pickup_notes: txt(b.pickupNotes, 300) || null }),
    admin.from("lots").update({ buy_now_price: buyNow }).eq("id", inv.lot_id).eq("status", "draft"),
    admin.from("seller_bank").upsert({ seller_id: user.id, account_name: txt(b.bank.name, 120), bsb: `${bsb.slice(0, 3)}-${bsb.slice(3)}`, account_number: acct,
      payid: payid || null, confirmed_at: null, updated_at: new Date().toISOString() }),
  ]);
  if (signature) {
    const path = `${user.id}/${String(b.invite || "").replace(/[^0-9a-f]/g, "")}/signature-${Date.now()}.svg`;
    const up = await admin.storage.from("seller-docs").upload(path, new TextEncoder().encode(signatureSvg(signature)), { contentType: "image/svg+xml", upsert: true });
    if (!up.error) await admin.from("seller_agreements").update({ signature_path: path }).eq("id", agreementId as string);
  }
  await sendEmail({ to: env.supportEmail, subject: `Seller confirmed a listing: ${b.invite}`, text: `Agreement ${agreementId}. Check the ownership papers, run the PPSR search and the listing checks, then publish once the listing fee is paid: ${env.siteUrl}/admin/lots/${inv.lot_id}\nWhere it's kept: ${pickup}` }).catch(() => undefined);
  return json({ ok: true, lotId: inv.lot_id });
}
