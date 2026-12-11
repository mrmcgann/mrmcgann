import { publishVideo } from "@/lib/videoPublish";
import type { RegoVehicle } from "@/lib/rego";
import { revalidateTag } from "next/cache";
import { CAT, unregisteredOnly } from "@/lib/vehicles";
import { getSession } from "@/lib/auth";
import { adminApi, audit } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail, friendly } from "@/lib/api";
import { chargeInvoice, findSucceededPayment, markInvoicePaid, markBalanceReceived } from "@/lib/charges";
import { payerMatches, cleanRef } from "@/lib/deposits";
import { notify, notifySeller, kickOutbox } from "@/lib/notify";
import { sendSms } from "@/lib/sms";
import { sendEmail, mailHtml } from "@/lib/email";
import { getStripe, cents } from "@/lib/stripe";
import { money } from "@/lib/format";
import { liveError } from "@/lib/live";
import { env } from "@/lib/env";
import { copySellerPhotos } from "@/lib/sellerPhotos";
import { sendAppointmentCopy } from "@/lib/appointmentServer";
import { cleanAbn, isAbn } from "@/lib/abn";
import { bannerProblem, brisbaneEnd, brisbaneStart, cleanAdSettings } from "@/lib/ads";
export const maxDuration = 120; // the SEO audit and insights refresh can take a minute
const catOf = (k: string) => (CAT[k] ? k : k === "truck" ? "trucks" : "cars");
// Business days the same way the database counts them (Brisbane time, weekends and public holidays skipped).
async function addBusinessDays(from: Date, n: number) {
  const { data } = await supabaseAdmin().rpc("business_days_from", { p_from: from.toISOString(), p_days: n });
  return data ? new Date(data as string) : new Date(from.getTime() + n * 86400000);
}
const whenText = (d: Date) => d.toLocaleString("en-AU", { timeZone: "Australia/Brisbane", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// Every admin action goes through here: two-step checked first, and the action and its result written to the
// append-only admin log (Admin → Security) afterwards.
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  const { s, error } = await adminApi();
  if (error) { await audit(s.user?.id, `refused: ${action}`, null, {}, String(error.status)); return error; }
  const body = await req.clone().json().catch(() => ({}));
  const res = await run(req, action, s);
  const t = body as Record<string, unknown>;
  const target = ["userId", "invoiceId", "lotId", "agreementId", "offerId", "id", "member", "key", "leadId", "appraisalId", "collectionId", "claimId", "payoutId", "videoId", "transferId", "saleId", "jobId", "creatorId", "bannerId"]
    .map((k) => (t[k] !== undefined && t[k] !== null ? `${k}:${String(t[k]).slice(0, 80)}` : null)).find(Boolean) || null;
  await audit(s.user?.id, action, target, body, res.ok ? "ok" : String(res.status));
  return res;
}

async function run(req: Request, action: string, session: Awaited<ReturnType<typeof getSession>>) {
  const { supabase } = session;
  const profile = session.profile!; // adminApi() has checked there is one
  const b = await req.json().catch(() => ({}));
  const db = supabaseAdmin();
  const done = (extra: Record<string, unknown> = {}) => { kickOutbox(); return json({ ok: true, ...extra }); };

  switch (action) {
    // ---- A marketplace sale that fell through (migration 44; terms s 7): cancel it (free relist, a ban) or reject ----
    case "failed-sale": {
      const { error } = await supabase.rpc("admin_failed_sale", { p_id: Number(b.id), p_approve: b.approve === true, p_ban: b.ban === true, p_note: b.note ? String(b.note) : null });
      if (error) return fail(friendly(error.message));
      revalidateTag("lots");
      return done();
    }
    // ---- The Tyrebiter balance (migration 50): match a PayID or bank top-up, pay or cancel a withdrawal, correct one ----
    case "topup-record": {
      const received = Math.round(Number(String(b.received ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;
      if (!(received > 0)) return fail("Enter the amount that arrived.");
      const { data, error } = await supabase.rpc("admin_record_topup", { p_reference: String(b.reference || ""), p_received: received, p_bank_ref: String(b.bankRef || "") });
      if (error) {
        if (/topup_not_found/.test(error.message)) return fail("No PayID or bank top-up has that reference.");
        if (/topup_closed/.test(error.message)) return fail("That top-up was cancelled. Ask the member to start a new one, or correct their balance.");
        if (/bank_ref_needed/.test(error.message)) return fail("Add the bank's reference from the statement.");
        return fail(friendly(error.message));
      }
      const r = data as { credited?: number; already?: boolean; authenticated?: boolean };
      return done({ note: r.already ? "That one was already recorded." : `Recorded ${money(Number(r.credited) || 0, true)} on their balance${r.authenticated ? ", and they're now authenticated" : ""}. They've been told.` });
    }
    case "balance-withdrawal": {
      const { error } = await supabase.rpc("admin_withdrawal", { p_id: Number(b.id), p_action: b.decision === "cancel" ? "cancel" : "paid", p_note: String(b.note || "") });
      if (error) {
        if (/bank_ref_needed/.test(error.message)) return fail("Add the bank's reference for the payment.");
        if (/reason_needed/.test(error.message)) return fail("Say why, in a few words: the member is told.");
        return fail(friendly(error.message));
      }
      return done();
    }
    case "balance-adjust": {
      const amount = Math.round(Number(String(b.amount ?? "").replace(/[^0-9.-]/g, "")) * 100) / 100;
      if (!amount) return fail("Enter the correction, for example -10 or 25.");
      const who = String(b.member || "").trim();
      const { data: m } = who.includes("@") ? await db.from("profiles").select("id").ilike("email", who).maybeSingle() : { data: null };
      if (!m) return fail("No member has that email.");
      const { error } = await supabase.rpc("admin_balance_adjust", { p_user: m.id, p_amount: amount, p_reason: String(b.reason || "") });
      if (error) return fail(/reason_needed/.test(error.message) ? "Give a reason (the member sees it)." : friendly(error.message));
      return done();
    }
    // ---- Stores (migration 49): check a dealer's licence on the state register, suspend or reinstate ----
    case "store": {
      const { error } = await supabase.rpc("admin_store", { p_store: Number(b.id), p_action: String(b.decision || ""), p_note: b.note ? String(b.note) : null });
      if (error) return fail(friendly(error.message));
      revalidateTag("stores"); revalidateTag("members");
      return done();
    }
    // ---- Feedback (migration 48): take it down for breaking the rules, or keep it ----
    case "feedback": {
      const { error } = await supabase.rpc("admin_feedback", { p_id: Number(b.id), p_action: String(b.decision || ""), p_note: b.note ? String(b.note) : null });
      if (error) return fail(friendly(error.message));
      revalidateTag("members");
      return done();
    }
    // ---- Referrals and offers (on the seller's instruction) ----
    case "accept": {
      const { data: invId, error } = await supabase.rpc("admin_accept", { p_lot: Number(b.lotId), p_offer: b.offerId || null });
      if (error) return fail(friendly(error.message));
      await chargeInvoice(invId as string);
      if (b.offerId) {
        const { data: others } = await db.from("offers").select("user_id").eq("lot_id", b.lotId).eq("status", "declined");
        for (const o of others || []) await notify(o.user_id, "account", "Your offer wasn't accepted", "The seller accepted another offer.", `/lot/${b.lotId}`, { dedupe: `offer-lost:${b.lotId}:${o.user_id}` });
      }
      revalidateTag(`lot-${Number(b.lotId)}`);
      return done();
    }
    case "decline-referral": {
      const { data: lot } = await db.from("lots").select("leader_id, title").eq("id", b.lotId).single();
      const { error } = await supabase.rpc("admin_decline_referral", { p_lot: Number(b.lotId) });
      if (error) return fail(friendly(error.message));
      await db.from("seller_decisions").insert({ lot_id: Number(b.lotId), action: "decline_referral", via: "admin" });
      if (lot?.leader_id) await notify(lot.leader_id, "account", `The seller declined your bid on the ${lot.title}`, "You can make a higher offer while the offer period is open.", `/lot/${b.lotId}`);
      revalidateTag(`lot-${Number(b.lotId)}`);
      return done();
    }
    case "decline-offer": {
      const { data: o } = await db.from("offers").update({ status: "declined", decided_at: new Date().toISOString() }).eq("id", b.offerId).eq("status", "pending").select("user_id, lot_id, amount").single();
      if (o) {
        await db.from("seller_decisions").insert({ lot_id: o.lot_id, action: "decline_offer", offer_id: b.offerId, amount: o.amount, via: "admin" });
        await notify(o.user_id, "account", "Your offer was declined", "You can offer more while the offer period is open.", `/lot/${o.lot_id}`);
      }
      return done();
    }

    // ---- Invoices ----
    case "retry-charge": {
      // Never charge again if an earlier attempt (or a pay-now) actually went through.
      const paid = await findSucceededPayment(b.invoiceId);
      if (paid) { await markInvoicePaid(b.invoiceId, paid); return done({ note: "That invoice was already paid; marked as paid." }); }
      await db.from("invoices").update({ status: "pending_charge" }).eq("id", b.invoiceId).eq("status", "payment_failed");
      await chargeInvoice(b.invoiceId);
      return done();
    }
    case "dealer": {
      const { error } = await db.rpc("admin_dealer", { p_user: String(b.userId), p_approve: b.approve === true, p_note: String(b.note || "").slice(0, 500) || null });
      if (error) return fail(friendly(error.message));
      return done();
    }
    // ---- Creators (migration 42): their links, the members counted for them, corrections and monthly payments ----
    // ---- Our ad spots (Admin → Ads, migration 43) ----
    case "ad-save": {
      const input = {
        kind: String(b.kind || ""), name: String(b.name || "").slice(0, 120), advertiser: String(b.advertiser || "").slice(0, 120), link: String(b.link || "").trim(),
        alt: String(b.alt || "").slice(0, 200), spots: Array.isArray(b.spots) ? b.spots.map(String) : [],
        images: b.images && typeof b.images === "object" && !Array.isArray(b.images) ? Object.fromEntries(Object.entries(b.images as Record<string, unknown>).map(([k, v]) => [k, String(v)])) : {},
        starts: String(b.starts || ""), ends: String(b.ends || ""), active: b.active !== false, checks: Array.isArray(b.checks) ? b.checks.map(String) : [],
      };
      const problem = bannerProblem(input);
      if (problem) return fail(problem);
      const { data, error } = await supabase.rpc("admin_ad_save", {
        p_id: Number.isSafeInteger(Number(b.bannerId)) && Number(b.bannerId) > 0 ? Number(b.bannerId) : null, p_kind: input.kind, p_name: input.name,
        p_advertiser: input.advertiser || null, p_link: input.link, p_alt: input.alt.trim(), p_spots: input.spots, p_images: input.images,
        p_starts: brisbaneStart(input.starts), p_ends: brisbaneEnd(input.ends), p_active: input.active, p_checks: input.checks,
        p_deal: String(b.deal || "").slice(0, 500) || null, p_note: String(b.note || "").slice(0, 1000) || null });
      if (error) return fail(friendly(error.message));
      revalidateTag("ads");
      return done({ id: data });
    }
    case "ad-stop": {
      const { error } = await supabase.rpc("admin_ad_stop", { p_id: Number(b.bannerId) });
      if (error) return fail(friendly(error.message));
      revalidateTag("ads");
      return done();
    }
    case "creator-save": {
      const abn = cleanAbn(b.abn);
      if (abn && !isAbn(abn)) return fail("That ABN doesn't check out. Look it up on ABN Lookup.");
      const rate = b.rate === undefined || b.rate === null || b.rate === "" ? null : Number(b.rate);
      if (rate !== null && !(rate > 0 && rate <= 1)) return fail("The commission rate is a share between 0 and 1 (0.5 is 50%).");
      const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max) || null;
      const { data, error } = await supabase.rpc("admin_creator_save", {
        p_id: typeof b.creatorId === "string" && b.creatorId ? b.creatorId : null, p_code: String(b.code || ""), p_name: String(b.name || "").slice(0, 120),
        p_handle: str(b.handle, 120), p_email: str(b.email, 200), p_abn: abn || null, p_business: str(b.business, 160), p_gst: b.gst === true,
        p_no_abn_statement: b.noAbnStatement === true, p_rate: rate, p_signed_on: /^\d{4}-\d{2}-\d{2}$/.test(String(b.signedOn || "")) ? String(b.signedOn) : null,
        p_version: str(b.version, 60), p_note: str(b.note, 1000) });
      if (error) return fail(friendly(error.message));
      revalidateTag("creators");
      return done({ id: data });
    }
    case "creator-end": {
      const { error } = await supabase.rpc("admin_creator_end", { p_id: String(b.creatorId), p_reason: String(b.reason || "").slice(0, 500) });
      if (error) return fail(friendly(error.message));
      revalidateTag("creators");
      return done();
    }
    case "creator-reinstate": {
      const { error } = await supabase.rpc("admin_creator_reinstate", { p_id: String(b.creatorId) });
      if (error) return fail(friendly(error.message));
      revalidateTag("creators");
      return done();
    }
    case "creator-attach":
    case "creator-detach": {
      // the member by their account email, as they or the creator told us (or by id, from a list)
      let member = typeof b.member === "string" && /^[0-9a-f-]{36}$/i.test(b.member) ? b.member : null;
      if (!member) {
        const email = String(b.email || "").trim().toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(email)) return fail("Enter the member's email address.");
        const { data: m } = await db.from("profiles").select("id").ilike("email", email.replace(/[\\%_]/g, (x) => `\\${x}`)).limit(1).maybeSingle();
        if (!m) return fail("We couldn't find a member with that email.");
        member = m.id as string;
      }
      const { error } = action === "creator-attach"
        ? await supabase.rpc("admin_creator_attach", { p_member: member, p_creator: String(b.creatorId), p_reason: String(b.reason || "").slice(0, 500) })
        : await supabase.rpc("admin_creator_detach", { p_member: member, p_reason: String(b.reason || "").slice(0, 500) });
      if (error) return fail(friendly(error.message));
      return done();
    }
    case "creator-adjust": {
      const { error } = await supabase.rpc("admin_creator_adjust", { p_creator: String(b.creatorId), p_amount: Number(b.amount), p_reason: String(b.reason || "").slice(0, 300) });
      if (error) return fail(friendly(error.message));
      return done();
    }
    case "creator-pay": {
      const { data, error } = await supabase.rpc("admin_creator_pay", { p_creator: String(b.creatorId), p_ref: String(b.ref || "").slice(0, 80) });
      if (error) return fail(friendly(error.message));
      const paid = data as { number: string; paid: number; withheld: number };
      const { data: cr } = await db.from("creators").select("user_id").eq("id", String(b.creatorId)).maybeSingle();
      if (cr?.user_id) {
        await notify(cr.user_id, "creator", `We've paid you ${money(paid.paid, true)}`,
          `Your creator commission (${paid.number}) is on its way to your account.${Number(paid.withheld) > 0 ? ` We withheld ${money(paid.withheld, true)} for the ATO because we don't have your ABN.` : ""} Your statements are on your creator page.`,
          "/account/creator", { dedupe: `creator-paid:${paid.number}` });
      }
      return done({ payment: data });
    }
    case "invoices-paid": {
      // one transfer that paid several invoices (dealers paying for a few vehicles at once)
      const ids = (Array.isArray(b.invoiceIds) ? b.invoiceIds : []).map(String).filter((x: string) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 50);
      if (!ids.length) return fail("Tick the invoices this payment covered.");
      const { data: invs } = await db.from("invoices").select("id, buyer_id, status").in("id", ids);
      if ((invs || []).length !== ids.length || new Set((invs || []).map((i) => i.buyer_id)).size !== 1) return fail("Pick invoices for one member only.");
      let n = 0;
      for (const id of ids) if (await markBalanceReceived(id)) n++;
      return done({ message: `${n} of ${ids.length} marked paid${n < ids.length ? " (the others weren't waiting on a balance)" : ""}.` });
    }
    case "balance-received": {
      if (!(await markBalanceReceived(String(b.invoiceId)))) return fail("That invoice isn't waiting on a balance.");
      return done();
    }
    case "cancel-invoice": {
      // The buyer didn't pay (Terms of sale, section 11). Keep the deposit or charge the cancellation fee, never both.
      const { data: inv } = await db.from("invoices").select("*, lots(title, fees, seller_id)").eq("id", b.invoiceId).single();
      if (!inv) return fail("Not found");
      if (!["payment_failed", "deposit_paid"].includes(inv.status)) return fail("Only unpaid sales can be cancelled for non-payment (payment failed, or balance not received). For anything else, use Cancel and refund.");
      // A declined card gets 1 business day from the decline (section 8); an overdue balance 1 business day after the overdue reminder (section 11).
      const from = inv.status === "deposit_paid" ? inv.due_at : inv.failed_at;
      if (from) {
        const until = await addBusinessDays(new Date(from), 1);
        if (Date.now() < until.getTime()) return fail(`The buyer has until ${whenText(until)} to pay (Terms of sale, sections 8 and 11). Cancel after that.`);
      }
      // claim the cancellation so a double click (or a payment landing now) can't run it twice (with its reason, so the
      // clock never mistakes it for one that releases the hold on the buyer's card)
      const { data: claimed } = await db.from("invoices").update({ status: "cancelled", cancel_reason: "buyer_default" }).eq("id", b.invoiceId).eq("status", inv.status).select("id");
      if (!claimed?.length) return fail("This invoice changed while you were looking at it. Reload the page.");
      const { data: feeRow } = await db.from("settings").select("value").eq("key", "fees").single();
      const f = { ...((feeRow?.value || {}) as Record<string, number>), ...((inv.lots?.fees || {}) as Record<string, number>) };
      const fee = inv.status === "deposit_paid" ? 0 : Number(inv.total) > Number(f.cancel_above ?? 1000) ? Number(f.cancel_fee ?? 250) : 0;
      let feeNote = fee ? ` A ${money(fee)} cancellation fee applies.` : inv.status === "deposit_paid" ? (inv.pay_method === "bank" ? ` The ${money(Number(inv.card_amount), true)} of your bidding deposit that went towards it has been kept (Terms of sale, section 11).` : " Your deposit has been kept.") : "";
      let charged = 0;
      const stripe = getStripe();
      if (fee && stripe) {
        const { data: buyer } = await db.from("profiles").select("stripe_customer_id, payment_method_id").eq("id", inv.buyer_id).single();
        try {
          if (buyer?.stripe_customer_id && buyer.payment_method_id) {
            await stripe.paymentIntents.create({ amount: cents(fee), currency: "aud", customer: buyer.stripe_customer_id, payment_method: buyer.payment_method_id, off_session: true, confirm: true, description: `${inv.ref} cancellation fee`, metadata: { invoice_id: inv.id, kind: "cancel_fee" } }, { idempotencyKey: `cancel-fee-${inv.id}` });
            feeNote += " It has been charged to your card."; charged = fee;
          }
        } catch { feeNote += " We'll contact you to collect it."; }
      } else if (fee && env.testMode) { feeNote += " It has been charged to your card."; charged = fee; }
      await db.from("invoices").update({ status: "cancelled", cancel_fee: fee || null, cancel_reason: "buyer_default" }).eq("id", b.invoiceId);
      // The hold on their card (pay mode "hold"): taken now and kept, as the deposit a buyer who doesn't pay loses
      // (Terms of sale, section 11). One taken earlier, when it was still unpaid as the hold was about to lapse, is kept too.
      let holdKept = Number(inv.hold_taken || 0);
      const { settleHoldNow } = await import("@/lib/holds");
      const settled = await settleHoldNow(String(b.invoiceId)).catch(() => null);
      if (settled?.action === "capture" && settled.status === "captured") holdKept += settled.amount;
      if (holdKept > 0) feeNote = ` The ${money(holdKept, true)} held on your card has been taken and kept (Terms of sale, section 11).`;
      else if (settled?.action === "capture") feeNote = " We couldn't take the amount held on your card, so we'll contact you about it.";
      await db.from("seller_payouts").update({ status: "cancelled", hold_reason: "Sale cancelled" }).eq("invoice_id", b.invoiceId).neq("status", "paid");
      await db.from("lots").update({ status: "passed" }).eq("id", inv.lot_id);
      // Seller agreement, section 9: the seller gets half of a kept deposit or a charged cancellation fee.
      const kept = inv.status === "deposit_paid" ? Number(inv.card_amount) + holdKept : charged;
      const half = Math.round(kept * 50) / 100;
      if (half > 0) {
        await db.from("seller_payouts").insert({ lot_id: inv.lot_id, invoice_id: inv.id, seller_id: inv.lots?.seller_id || null, kind: "forfeit", sale_price: kept,
          other_deductions: kept - half, deductions_note: "Tyrebiter's half of the amount the buyer forfeited", net_amount: half, status: "ready" });
      }
      // A buyer who doesn't pay can't bid again (Terms of sale, section 11): banned, and their live bids come off.
      await db.rpc("ban_member", { p_user: inv.buyer_id, p_reason: `Didn't pay for ${inv.ref}` });
      await notify(inv.buyer_id, "account", `Sale cancelled: ${inv.ref}`, `We've cancelled this sale because payment wasn't received.${feeNote} Your account has been closed for bidding, as our Terms of sale (section 11) say. Call us if you think this is a mistake.`, `/account/invoices/${b.invoiceId}`);
      const { data: auctionSet } = await db.from("settings").select("value").eq("key", "auction").maybeSingle();
      const liveOnly = (auctionSet?.value as { live_only?: boolean } | null)?.live_only === true;
      await notifySeller(inv.lot_id, "The buyer didn't pay, so the sale is cancelled",
        `${liveOnly ? "We'll call you about offering it again at our next auction, at no extra cost." : "We'll call you about offering it to the next bidder or relisting at no extra cost."}${half > 0 ? ` We'll also pay you ${money(half, true)}, half of what the buyer forfeited.` : ""}`, "/sell/dashboard", `cancelled:${inv.id}`);
      revalidateTag(`lot-${inv.lot_id}`);
      return done();
    }
    case "refund-cancel": {
      // Cancel a sale that isn't the buyer's fault (an upheld claim, a title problem, damage before handover, our mistake,
      // or events outside anyone's control) and refund everything the buyer paid (Terms of sale, sections 8, 9, 12 and 17).
      const reason = String(b.reason || "").trim().slice(0, 300);
      if (reason.length < 5) return fail("Say why the sale is being cancelled. The buyer and the seller see it.");
      const { data: inv } = await db.from("invoices").select("*, lots(title)").eq("id", b.invoiceId).single();
      if (!inv) return fail("Not found");
      if (!["paid", "deposit_paid", "payment_failed", "pending_charge"].includes(inv.status)) return fail("This sale is already cancelled, or a card charge is running right now. Reload in a minute.");
      const { data: claimed } = await db.from("invoices").update({ status: "cancelled", cancel_reason: `not_buyer_fault: ${reason}` }).eq("id", b.invoiceId).eq("status", inv.status).select("id");
      if (!claimed?.length) return fail("This invoice changed while you were looking at it. Reload the page.");
      const bank = inv.pay_method === "bank";
      // the hold on their card (pay mode "hold"): released if it's still held, refunded if it was taken
      const { settleHoldNow } = await import("@/lib/holds");
      const settled = await settleHoldNow(String(inv.id)).catch(() => null);
      const holdBack = settled?.action === "refund" && settled.status === "refunded" ? settled.amount : 0;
      const holdReleased = settled?.action === "release" && settled.status === "released" ? settled.amount : 0;
      const cardPaid = !bank && ["paid", "deposit_paid"].includes(inv.status) && inv.paid_at ? Number(inv.card_amount) : 0;
      const bankPaid = inv.status === "paid" && inv.mode === "deposit" ? Number(inv.balance_due) : 0;
      // Paid by bidding deposit: the deposit that went onto the invoice goes back into their deposit straight away.
      let depositBack = 0;
      if (bank && Number(inv.deposit_applied) > 0) {
        const { data: back, error: backErr } = await db.rpc("return_invoice_deposit", { p_invoice: inv.id });
        if (backErr) return fail(friendly(backErr.message));
        depositBack = Number(back || 0);
      }
      const notes: string[] = [];
      let cardDone = false;
      const stripe = getStripe();
      if (cardPaid > 0 && stripe && inv.stripe_payment_intent) {
        try {
          await stripe.refunds.create({ payment_intent: inv.stripe_payment_intent, amount: cents(cardPaid), metadata: { invoice_id: inv.id, reason } }, { idempotencyKey: `refund-${inv.id}` });
          cardDone = true;
        } catch { notes.push(`Card refund of ${money(cardPaid, true)} failed: refund it in Stripe.`); }
      } else if (cardPaid > 0 && env.testMode) cardDone = true;
      else if (cardPaid > 0) notes.push(`Refund ${money(cardPaid, true)} to the buyer's card in Stripe.`);
      if (bankPaid > 0) notes.push(`Pay ${money(bankPaid, true)} back to the account the buyer paid the balance from.`);
      if (depositBack > 0) notes.push(`${money(depositBack, true)} went back into the buyer's bidding deposit.`);
      if (holdBack > 0) notes.push(`${money(holdBack, true)} taken from the buyer's card was refunded.`);
      if (holdReleased > 0) notes.push(`The ${money(holdReleased, true)} hold on the buyer's card was released.`);
      if (settled && !holdBack && !holdReleased) notes.push("The hold on the buyer's card couldn't be settled just now: the clock tries again every minute (Admin, Invoices shows it).");
      await db.from("invoices").update({ cancel_reason: `not_buyer_fault: ${reason}`, refunded_amount: cardPaid + bankPaid + depositBack + holdBack || null,
        refunded_at: cardPaid + bankPaid + depositBack + holdBack ? new Date().toISOString() : null, refund_note: notes.join(" ") || null }).eq("id", inv.id);
      const { data: pay } = await db.from("seller_payouts").select("id, status").eq("invoice_id", inv.id).maybeSingle();
      if (pay?.status === "paid") notes.push("The seller was already paid: recover it under the seller agreement (sections 11 and 13).");
      else if (pay) await db.from("seller_payouts").update({ status: "cancelled", hold_reason: `Sale cancelled: ${reason}` }).eq("id", pay.id);
      await db.from("collections").update({ status: "cancelled" }).eq("invoice_id", inv.id).in("status", ["requested", "confirmed"]);
      // the pickup: cancelled if it hasn't happened (the database does it); otherwise the vehicle is with our transport partner
      const { data: job } = await db.from("transport_jobs").select("ref, status").eq("invoice_id", inv.id).maybeSingle();
      if (job && ["picked_up", "at_depot"].includes(job.status)) notes.push(`The vehicle is with our transport partner (${job.ref}): arrange its return to the seller, or relist it from the depot (Pickups).`);
      const { data: tr } = await db.from("ownership_transfers").select("status").eq("invoice_id", inv.id).maybeSingle();
      if (tr?.status === "complete") notes.push("Ownership was already transferred: arrange for the registration to go back to the seller.");
      await db.from("lots").update({ status: "passed" }).eq("id", inv.lot_id);
      const parts = [
        cardPaid ? `${money(cardPaid, true)} to your card${cardDone ? " (it usually shows within 5 to 10 business days)" : ""}` : "",
        holdBack ? `${money(holdBack, true)} to your card (it usually shows within 5 to 10 business days)` : "",
        depositBack ? `${money(depositBack, true)} back into your bidding deposit (withdraw it any time from Account → Bidding deposit)` : "",
        bankPaid ? `${money(bankPaid, true)} to the account you paid the balance from` : "",
      ].filter(Boolean);
      const refundText = parts.length === 0 ? `Nothing was paid, so there's nothing to refund.${holdReleased ? ` We've released the ${money(holdReleased, true)} hold on your card.` : ""}`
        : `We're refunding everything you paid: ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}.`;
      await notify(inv.buyer_id, "account", `Sale cancelled and refunded: ${inv.ref}`, `We've cancelled your purchase of the ${inv.lots?.title}. Reason: ${reason}. ${refundText} Call us if you have any questions.`, `/account/invoices/${inv.id}`, { dedupe: `refund-cancel:${inv.id}` });
      await notifySeller(inv.lot_id, "The sale has been cancelled", `We've cancelled the sale of your ${inv.lots?.title} and refunded the buyer. Reason: ${reason}. Your consultant will call you about what happens next.`, "/sell/dashboard", `refund-cancel:${inv.id}`);
      revalidateTag(`lot-${inv.lot_id}`);
      return done({ note: notes.join(" ") || "Cancelled and refunded." });
    }

    // ---- Bidding deposits (paid by PayID or bank transfer into the trust account) ----
    case "record-deposit": {
      const amount = Math.round(Number(String(b.amount ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;
      if (!(amount > 0)) return fail("Enter the amount that arrived.");
      const who = String(b.member || "").trim();
      if (!who) return fail("Enter the member's payment reference (BID…), BPAY CRN or email.");
      const ref = cleanRef(who);
      const q = db.from("profiles").select("id, first_name, last_name, deposit_ref, email");
      // a BPAY payment arrives with the member's CRN (digits only)
      const { data: m } = await (who.includes("@") ? q.ilike("email", who) : /^\d{2,20}$/.test(ref) ? q.eq("bpay_crn", ref) : q.eq("deposit_ref", ref)).maybeSingle();
      if (!m) return fail("No member has that reference or email. Check the reference on the bank statement.");
      const payer = String(b.payerName || "").trim();
      if (!payer) return fail("Enter the name on the account it came from (on the bank statement).");
      if (!payerMatches(payer, m.first_name, m.last_name) && b.confirmName !== true) {
        return json({ ok: false, needsConfirm: true, error: `The payer "${payer}" doesn't look like ${m.first_name} ${m.last_name}. Payments must come from an account in the member's name. Tick the box if you've confirmed it's theirs (for example a joint account), or send it back.` }, 409);
      }
      const { data: id, error } = await db.rpc("record_deposit", { p_user: m.id, p_amount: amount, p_method: b.method === "payid" ? "payid" : b.method === "bpay" ? "bpay" : "bank",
        p_reference: String(b.reference || m.deposit_ref || ""), p_payer_name: payer, p_payer_bsb: String(b.payerBsb || ""), p_payer_account: String(b.payerAccount || ""),
        p_note: String(b.note || "") || null, p_provider: null, p_provider_ref: null });
      if (error) return fail(friendly(error.message));
      return done({ id, note: `Recorded ${money(amount, true)} for ${m.first_name} ${m.last_name}. They've been told.` });
    }
    case "withdrawal-paid": {
      const { error } = await db.rpc("deposit_withdrawal_paid", { p_id: String(b.id), p_reference: String(b.reference || "") });
      if (error) return fail(friendly(error.message));
      return done();
    }
    case "withdrawal-cancel": {
      const { data: w } = await db.from("bidder_deposits").select("user_id, amount").eq("id", b.id).eq("status", "pending").maybeSingle();
      const { error } = await db.rpc("cancel_deposit_withdrawal", { p_id: String(b.id) });
      if (error) return fail(friendly(error.message));
      if (w) await notify(w.user_id, "account", "Your deposit refund needs a word", `We couldn't send your ${money(-Number(w.amount), true)} refund to the account your deposit came from, so it's back in your bidding deposit. We'll call you to sort it out.`, "/account/deposit");
      return done();
    }
    case "adjust-deposit": {
      const amount = Math.round(Number(String(b.amount ?? "").replace(/[^0-9.-]/g, "")) * 100) / 100;
      if (!amount) return fail("Enter the correction, for example -500 or 250.");
      let userId = String(b.userId || "");
      if (!userId) {
        const who = String(b.member || "").trim();
        const q = db.from("profiles").select("id");
        const { data: m } = who ? await (who.includes("@") ? q.ilike("email", who) : q.eq("deposit_ref", cleanRef(who))).maybeSingle() : { data: null };
        if (!m) return fail("No member has that reference or email.");
        userId = m.id;
      }
      const { error } = await db.rpc("adjust_deposit", { p_user: userId, p_amount: amount, p_note: String(b.note || "") });
      if (error) return fail(friendly(error.message));
      return done();
    }

    // ---- Collections ----
    case "confirm-collection": {
      // Two ways (lots.collect_from). From the seller: the buyer gets the seller's address and their release code, and
      // the seller gets the collector's name and the handover link. From our depot: the same, with the depot instead.
      // The address goes nowhere else, and the seller is never given the buyer's phone or email.
      const when = String(b.when || "").trim();
      if (!when) return fail("Enter the confirmed day and time.");
      const { data: c } = await db.from("collections").update({ status: "confirmed", confirmed_for: when }).eq("id", b.collectionId).in("status", ["requested", "confirmed"]).select("*").single();
      if (!c) return fail("Not found");
      const [{ data: job }, { data: lot }, { data: buyer }, { data: inv }, { data: lp }] = await Promise.all([
        db.from("transport_jobs").select("depot_id").eq("invoice_id", c.invoice_id).maybeSingle(),
        db.from("lots").select("title, collect_from").eq("id", c.lot_id).single(),
        db.from("profiles").select("first_name, last_name").eq("id", c.buyer_id).single(),
        db.from("invoices").select("ref").eq("id", c.invoice_id).single(),
        db.from("lot_private").select("seller_address, pickup_notes").eq("lot_id", c.lot_id).maybeSingle(),
      ]);
      const who = c.collector_name || `${buyer?.first_name || ""} ${buyer?.last_name || ""}`.trim();
      const handover = `${env.siteUrl}/handover/${c.seller_token}`;
      const rows: Record<string, unknown>[] = [];
      if (lot?.collect_from !== "depot") {
        const addr = String(lp?.seller_address || "").trim();
        if (!addr) return fail("There's no pickup address on this listing. Add it in the editor (Seller and pickup) first.");
        const notes = String(lp?.pickup_notes || "").trim();
        await notify(c.buyer_id, "account", `Collection confirmed: ${when}`,
          `Collect the ${lot?.title} on ${when} from ${addr}.${notes ? ` ${notes}` : ""} Your release code is ${c.release_code}. ${c.collector_name ? `${c.collector_name} will need photo ID. ` : "Bring photo ID. "}`
            + "Check it against the listing before you give the seller the code: the code is your sign-off. If something's materially different, don't give it: call us. Never pay the seller anything.",
          `/account/invoices/${c.invoice_id}`, { dedupe: `coll-confirm:${c.id}:${when}` });
        if (c.collector_mobile) rows.push({ channel: "sms", to_addr: c.collector_mobile, kind: "account", title: "Tyrebiter collection", body: `Tyrebiter: collect the ${lot?.title} on ${when} from ${addr}. Bring photo ID. Release code: ${c.release_code}. Check it against the listing, then give the seller the code. Never pay the seller.`, dedupe_key: `coll-collector:${c.id}:${when}`, priority: 1 });
        await db.rpc("queue_seller_notice", { p_lot: c.lot_id, p_title: `Collection booked: ${lot?.title}`,
          p_body: `${who} is collecting the ${lot?.title} on ${when} (invoice ${inv?.ref}). When they arrive: check their photo ID against that name, let them check it against the listing, then open your handover link and enter the 6-digit release code they give you: ${handover}. Hand it over only when the code works, and if it doesn't, call us. The buyer has paid us in full: never take money from anyone.`,
          p_link: `/handover/${c.seller_token}`, p_tag: `coll-seller:${c.id}:${when}` });
        if (rows.length) await db.from("outbox").insert(rows);
        return done();
      }
      const [{ data: depot }, { data: dp }] = job?.depot_id
        ? await Promise.all([db.from("depots").select("name, suburb, state, postcode, hours").eq("id", job.depot_id).single(), db.from("depot_private").select("address, phone, email").eq("depot_id", job.depot_id).maybeSingle()])
        : [{ data: null }, { data: null }];
      const where = dp?.address ? `${depot?.name || "our depot"}, ${dp.address}` : depot ? `${depot.name}, ${depot.suburb} ${depot.state}` : "our depot (we'll text you the address)";
      const hours = depot?.hours ? ` The depot is open ${depot.hours}.` : "";
      await notify(c.buyer_id, "account", `Collection confirmed: ${when}`,
        `Collect the ${lot?.title} on ${when} from ${where}.${hours} Your release code is ${c.release_code}: give it to the depot team when you collect. ${c.collector_name ? `${c.collector_name} will need photo ID. ` : "Bring photo ID. "}Check it against the listing before you take it.`,
        `/account/invoices/${c.invoice_id}`, { dedupe: `coll-confirm:${c.id}:${when}` });
      if (c.collector_mobile) rows.push({ channel: "sms", to_addr: c.collector_mobile, kind: "account", title: "Tyrebiter collection", body: `Tyrebiter: collect the ${lot?.title} on ${when} from ${where}. Bring photo ID. Release code: ${c.release_code}. Give it to the depot team at handover.`, dedupe_key: `coll-collector:${c.id}:${when}`, priority: 1 });
      const depotText = `Collection booked: ${lot?.title} (invoice ${inv?.ref}). ${who} will collect it on ${when}. Check their photo ID matches, and hand it over only for the 6-digit release code they give you, which you enter here: ${handover}. The buyer has paid Tyrebiter in full: never take money from them.`;
      if (dp?.email) rows.push({ channel: "email", to_addr: dp.email, kind: "staff", title: `Collection booked: ${lot?.title}, ${when}`, body: depotText, link: `/handover/${c.seller_token}`, dedupe_key: `coll-depot:${c.id}:${when}:email`, priority: 1 });
      if (dp?.phone) rows.push({ channel: "sms", to_addr: dp.phone, kind: "staff", title: "Tyrebiter collection", body: depotText, dedupe_key: `coll-depot:${c.id}:${when}:sms`, priority: 1 });
      if (!dp?.email && !dp?.phone) rows.push({ channel: "email", to_addr: env.supportEmail, kind: "staff", title: `Pass this on to the depot: ${lot?.title}, ${when}`, body: `The depot has no email or phone in Depots, so pass this on.\n\n${depotText}`, dedupe_key: `coll-depot:${c.id}:${when}:staff`, priority: 1 });
      if (rows.length) await db.from("outbox").insert(rows);
      return done();
    }
    case "cancel-collection":
      await db.from("collections").update({ status: "cancelled" }).eq("id", b.collectionId);
      return done();
    case "collected": {
      // Manual handover (the depot confirmed it by phone). Starts the claim window.
      const { data: claimUntil } = await db.rpc("business_days_from", { p_from: new Date().toISOString(), p_days: Number(b.claimDays) || 2 });
      await db.from("invoices").update({ collected_at: new Date().toISOString(), claim_until: claimUntil }).eq("id", b.invoiceId);
      await db.from("collections").update({ status: "collected", collected_at: new Date().toISOString(), handover: { by: "admin", note: b.note || null } }).eq("invoice_id", b.invoiceId);
      return done();
    }

    // ---- Claims ----
    case "claim": {
      if (!["upheld", "rejected"].includes(b.status)) return fail("Choose upheld or rejected.");
      const { data: cl } = await db.from("claims").update({ status: b.status, resolution: String(b.resolution || "").slice(0, 2000) || null, decided_at: new Date().toISOString() }).eq("id", b.claimId).eq("status", "open").select("*").single();
      if (!cl) return fail("That claim isn't open.");
      if (b.status === "upheld") await db.from("seller_payouts").update({ status: "on_hold", hold_reason: "Claim upheld: refund buyer and recover from seller" }).eq("lot_id", cl.lot_id);
      await notify(cl.buyer_id, "account", `Your claim was ${b.status}`, b.status === "upheld" ? `We've upheld your claim. ${b.resolution || "We'll contact you to arrange your refund or an agreed price adjustment."}` : `We've reviewed your claim against the listing as it was at the time of sale and haven't upheld it. ${b.resolution || ""} If you disagree, reply to this email or call us.`, `/account/invoices/${cl.invoice_id}`);
      return done();
    }

    // ---- Seller onboarding and payouts ----
    case "ownership-checked":
      await db.from("lot_private").update({ ownership_checked_at: b.undo ? null : new Date().toISOString(), ownership_note: b.note || null }).eq("lot_id", b.lotId);
      return done();
    case "bank-confirmed":
      await db.from("seller_bank").update({ confirmed_at: new Date().toISOString() }).eq("seller_id", b.sellerId);
      return done();
    case "send-seller-link": {
      const { data: pr } = await db.from("lot_private").select("seller_invite, seller_phone, seller_email, seller_name").eq("lot_id", b.lotId).single();
      const { data: lot } = await db.from("lots").select("title").eq("id", b.lotId).single();
      if (!pr?.seller_invite) return fail("No invite for this vehicle.");
      const link = `${env.siteUrl}/sell/agreement/${pr.seller_invite}`;
      const text = `Hi ${pr.seller_name || "there"}, it's Tyrebiter. To list your ${lot?.title}, please verify your ID, answer a few questions and sign your seller agreement here: ${link}`;
      if (pr.seller_phone) await sendSms(pr.seller_phone, text);
      if (pr.seller_email) await sendEmail({ to: pr.seller_email, subject: `Your Tyrebiter seller agreement: ${lot?.title}`, text: `${text}\n\nIt takes about ten minutes.`, html: mailHtml("Let's get your vehicle listed.", `To list your ${lot?.title}, please verify your ID, answer a few questions about the vehicle, add your bank details and sign your seller agreement. It takes about ten minutes.`, link, "Start my seller agreement") });
      return json({ ok: true, link });
    }
    case "payout-adjust": {
      const { data: p } = await db.from("seller_payouts").select("*").eq("id", b.payoutId).single();
      if (!p || p.status === "paid") return fail("Can't change a paid payout.");
      const other = Math.max(0, Number(b.otherDeductions) || 0);
      await db.from("seller_payouts").update({ other_deductions: other, deductions_note: String(b.note || "").slice(0, 200) || null,
        net_amount: Number(p.sale_price) - Number(p.seller_fee) - Number(p.fee_gst) - Number(p.lender_payout) - other }).eq("id", b.payoutId);
      return done();
    }
    case "payout-hold":
      await db.from("seller_payouts").update(b.release ? { status: "pending", hold_reason: null } : { status: "on_hold", hold_reason: String(b.reason || "Held by Tyrebiter") }).eq("id", b.payoutId).neq("status", "paid");
      return done();
    case "payout-paid": {
      const { data: p } = await db.from("seller_payouts").select("*").eq("id", b.payoutId).single();
      if (!p) return fail("Not found");
      if (p.status !== "ready") return fail("Only payouts marked ready can be paid (collected, claim window closed, no claim).");
      if (p.seller_id) {
        const { data: bank } = await db.from("seller_bank").select("confirmed_at").eq("seller_id", p.seller_id).maybeSingle();
        if (!bank?.confirmed_at) return fail("Confirm the seller's bank details by phone first.");
      }
      if (!String(b.ref || "").trim()) return fail("Enter the payment reference.");
      await db.from("seller_payouts").update({ status: "paid", paid_at: new Date().toISOString(), payment_ref: String(b.ref).slice(0, 80) }).eq("id", b.payoutId);
      await db.from("invoices").update({ seller_paid_at: new Date().toISOString(), seller_payout_note: String(b.ref).slice(0, 80) }).eq("id", p.invoice_id);
      await notifySeller(p.lot_id, `We've paid you ${money(p.net_amount, true)}`, `Your settlement statement is in your seller dashboard. Payment reference ${b.ref}. It usually lands within 1 business day.`, "/sell/dashboard", `paid:${p.id}`);
      return done();
    }

    // ---- Questions, contact, reports ----
    case "answer-question": {
      const answer = String(b.answer || "").trim();
      if (!answer) return fail("Write an answer.");
      const { data: q } = await db.from("lot_questions").update({ answer: answer.slice(0, 2000), public: !!b.public, status: "answered", answered_at: new Date().toISOString() }).eq("id", b.questionId).select("user_id, lot_id, question").single();
      if (!q) return fail("Not found");
      if (q.user_id) await notify(q.user_id, "account", "We've answered your question", `You asked: “${q.question}”\n\nOur answer: ${answer}`, `/lot/${q.lot_id}#questions`, { dedupe: `answer:${b.questionId}` });
      revalidateTag(`lot-${q.lot_id}`);
      return done();
    }
    case "hide-question":
      await db.from("lot_questions").update({ status: "hidden", public: false }).eq("id", b.questionId);
      return done();
    case "contact-done":
      await db.from("contact_messages").update({ status: "done" }).eq("id", b.id);
      return done();

    // ---- Listing videos (every video is approved here before it's public) ----
    case "approve-video": {
      const r = await publishVideo(String(b.videoId), profile.id);
      if (!r.ok) return fail(r.error);
      const { data: lot } = await db.from("lots").select("title").eq("id", r.lotId).single();
      await notifySeller(r.lotId, "Your video is live", `Your video is now on the ${lot?.title} listing.`, `/lot/${r.lotId}`, `video-ok:${b.videoId}`);
      return done();
    }
    case "reject-video": {
      const note = String(b.note || "").trim().slice(0, 300);
      if (!note) return fail("Say why, so the seller can fix it.");
      const { data: v } = await db.from("lot_videos").update({ status: "rejected", review_note: note, reviewed_by: profile.id, reviewed_at: new Date().toISOString() }).eq("id", b.videoId).eq("status", "pending").select("lot_id, upload_path").maybeSingle();
      if (!v) return fail("That video isn't waiting for approval.");
      await db.storage.from("video-uploads").remove([v.upload_path]);
      await notifySeller(v.lot_id, "Your video wasn't approved", `We couldn't add your video: ${note} You can upload a new one from your seller dashboard.`, "/sell/dashboard", `video-no:${b.videoId}`);
      return done();
    }
    case "remove-video": {
      const { data: v } = await db.from("lot_videos").update({ status: "removed" }).eq("id", b.videoId).select("lot_id, upload_path, public_path").maybeSingle();
      if (v) {
        await db.storage.from("video-uploads").remove([v.upload_path]);
        if (v.public_path) await db.storage.from("lot-videos").remove([v.public_path]);
        revalidateTag(`lot-${v.lot_id}`);
      }
      return done();
    }

    // ---- Partner leads (finance, insurance, mobile inspections) ----
    case "lead-update": {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (["new", "sent", "contacted", "booked", "completed", "converted", "lost", "withdrawn"].includes(b.status)) patch.status = b.status;
      if (b.revenue !== undefined && b.revenue !== "") { const r = Number(String(b.revenue).replace(/[$,]/g, "")); if (!Number.isFinite(r) || r < 0) return fail("Enter the fee as a number."); patch.revenue = r; }
      if (typeof b.note === "string") patch.admin_note = b.note.slice(0, 500);
      if (typeof b.report === "string" && b.report) { if (!/^https:\/\//.test(b.report)) return fail("The report link must start with https://"); patch.report_url = b.report; }
      const { data: lead } = await db.from("partner_leads").update(patch).eq("id", b.leadId).select("kind, user_id, email, lot_id, report_url, status, ref").maybeSingle();
      if (!lead) return fail("Not found", 404);
      if (lead.kind === "inspection" && b.report && lead.user_id) {
        await notify(lead.user_id, "account", "Your inspection report is ready", `The mobile inspection report for lot ${lead.lot_id} is ready: ${lead.report_url}`, `/lot/${lead.lot_id}`, { dedupe: `insp-report:${b.leadId}` });
      }
      return done();
    }

    // ---- Members ----
    case "ban": {
      const reason = String(b.reason || "").trim();
      if (reason.length < 3) return fail("Say why (they see it).");
      const { data: removed, error } = await db.rpc("ban_member", { p_user: String(b.userId), p_reason: reason.slice(0, 300) });
      if (error) return fail(friendly(error.message));
      await notify(String(b.userId), "account", "Your account has been closed for bidding", `Reason: ${reason}. Call us if you think this is a mistake.`, "/account");
      return done({ note: removed ? `Banned. Their bids came off ${removed} live auction${removed === 1 ? "" : "s"}.` : "Banned." });
    }
    case "member": {
      const patch: Record<string, unknown> = {};
      if (b.suspended === false) {
        // lifting a suspension also lifts a ban (and forgets the identity codes kept for it)
        const { error } = await db.rpc("unban_member", { p_user: String(b.userId) });
        if (error) return fail(friendly(error.message));
      } else if (b.suspended === true) { patch.suspended = true; patch.suspended_at = new Date().toISOString(); patch.suspended_reason = "Suspended by our team"; }
      if (b.role === "admin" || b.role === "buyer") patch.role = b.role;
      if (b.idStatus) patch.id_status = b.idStatus;
      if (Object.keys(patch).length) await db.from("profiles").update(patch).eq("id", b.userId);
      return done();
    }
    case "report":
      await db.from("reports").update({ status: "reviewed" }).eq("id", b.reportId);
      return done();
    case "appraisal": {
      if (b.status) await db.from("appraisals").update({ status: b.status }).eq("id", b.appraisalId);
      if (b.createLot) {
        const { data: ap } = await db.from("appraisals").select("*").eq("id", b.appraisalId).single();
        const v = (ap.vehicle || {}) as RegoVehicle;
        const cat = catOf(v.category || ap.kind);
        // every truck is sold unregistered (settings selling.unregistered_only): a registered one keeps its plate on
        // file as the one the owner cancels before it goes live
        const { data: sellingRow } = await db.from("settings").select("value").eq("key", "selling").maybeSingle();
        const unreg = unregisteredOnly(sellingRow?.value as { unregistered_only?: unknown } | undefined);
        const name = [v.year, v.make, v.model, v.variant].filter(Boolean).join(" ");
        const km = Number(String(ap.odometer || "").replace(/[^0-9]/g, "")) || null;
        // From the signed sell form (if they used it): their answers, so staff and the seller don't start again.
        const det = (ap.details || {}) as Record<string, string>;
        const disc = (ap.disclosures || {}) as Record<string, unknown>;
        const hasDisc = Object.keys(disc).length > 0;
        const { finance_amount: _fa, lender_name: _ln, lender_ref: _lr, ...publicDisc } = disc; void _fa; void _ln; void _lr;
        const cond = det.condition ? `Seller says condition: ${det.condition}.` : "";
        const when = det.sell_when ? `Wants to sell: ${det.sell_when === "now" ? "as soon as possible" : det.sell_when === "month" ? "within a month" : "just exploring"}.` : "";
        const { data: lot } = await db.from("lots").insert({
          status: "draft", title: name || `Vehicle ${ap.rego || ""} (${ap.state})`.replace("  ", " "), short_title: [v.year, v.make, v.model].filter(Boolean).join(" ") || null,
          registration: unreg ? "unregistered" : ap.registration || (ap.rego ? "registered" : "unregistered"), rego_plate: ap.rego, rego_state: ap.rego ? ap.state : null, rego_expiry: unreg ? null : v.regoExpiry || null,
          vin: ap.vin || v.vin || null, engine_no: v.engineNo || null, year: v.year || null, make: v.make || null, model: v.model || null, variant: v.variant || null,
          body: v.body || null, colour: v.colour || det.colour || null, fuel: v.fuel || det.fuel || null, transmission: v.transmission || det.transmission || null, drive: v.drive || null, engine: v.engine || null,
          ...(CAT[cat].usage === "hours" ? { hours: km } : CAT[cat].usage === "km" ? { odometer: km } : {}),
          state: ap.state, postcode: ap.postcode, suburb: det.suburb || null, category: cat, kind: v.kind || null, vehicle_type: CAT[cat].silhouette,
          ...(hasDisc ? {
            disclosures: publicDisc,
            write_off_status: typeof disc.write_off === "string" && disc.write_off ? disc.write_off : "unknown",
            keys: Number(disc.keys) >= 0 ? Number(disc.keys) : null, service_books: typeof disc.service_books === "boolean" ? disc.service_books : null,
            ...(typeof disc.rego_expiry === "string" && /^\d{4}-\d{2}-\d{2}$/.test(disc.rego_expiry) && !v.regoExpiry ? { rego_expiry: disc.rego_expiry } : {}),
          } : {}),
        }).select("id").single();
        await db.from("lot_private").insert({
          lot_id: lot!.id, seller_name: ap.name, seller_phone: ap.mobile, seller_email: ap.email,
          seller_notes: [ap.description, cond, when, ap.signed_at ? `Signed the sell form ${ap.ref} (${ap.agreement_version}).` : ""].filter(Boolean).join("\n") || null,
          // The reserve they chose on the form; they confirm it (or change it) when they sign with their verified ID.
          reserve_price: ap.reserve_type === "reserve" && ap.reserve_amount ? Number(ap.reserve_amount) : null,
          ...(disc.finance === "yes" ? { finance_owing: Number(disc.finance_amount) || null, lender_name: (disc.lender_name as string) || null, lender_ref: (disc.lender_ref as string) || null } : {}),
        });
        await db.from("appraisals").update({ lot_id: lot!.id, status: "booked" }).eq("id", b.appraisalId);
        // the seller's photos become the draft's photos (we list without visiting), with everything but the picture removed
        const photos = await copySellerPhotos(db, Array.isArray(ap.photo_paths) ? ap.photo_paths : [], lot!.id);
        return json({ ok: true, lotId: lot!.id, photos });
      }
      return done();
    }
    // ---- Transfer of ownership ----
    // We lodge the notice of disposal as the owner's agent under their consignment authority, so the seller is
    // asked for nothing. Recording it here is what opens the buyer's collection window (migration 32).
    case "transfer-lodged": {
      const { error } = await supabase.rpc("admin_transfer_lodged", { p_id: String(b.id), p_reference: String(b.reference || "") });
      if (error) return fail(error.message.includes("nothing_to_lodge") ? "It's sold unregistered, so there's nothing to lodge." : "Couldn't save that.");
      return done();
    }
    case "transfer-review": {
      const { error } = await supabase.rpc("admin_transfer_review", { p_id: String(b.id), p_ok: b.ok === true, p_note: String(b.note || "") });
      if (error) return fail(error.message.includes("note_needed") ? "Say what the buyer needs to do." : "Couldn't save that.");
      return done();
    }
    case "transfer-seller-done": {
      const { error } = await supabase.rpc("transfer_seller_done", { p_lot: Number(b.lotId), p_reference: String(b.reference || "") });
      if (error) return fail("Couldn't save that.");
      return done();
    }
    case "quote":
      await db.from("quote_requests").update({ status: "quoted", quote_note: b.note || null }).eq("id", b.quoteId);
      return done();
    // ---- Listing accuracy, relisting, the next bidder ----
    case "remove-bidder": {
      const { data, error } = await supabase.rpc("admin_remove_bidder", { p_lot: Number(b.lotId), p_user: String(b.userId), p_reason: String(b.reason || "") });
      if (error) return fail(friendly(error.message));
      revalidateTag(`lot-${Number(b.lotId)}`);
      return done({ result: data });
    }
    case "relist": {
      const { data, error } = await supabase.rpc("admin_relist", { p_lot: Number(b.lotId) });
      if (error) return fail(friendly(error.message));
      return done({ id: data });
    }
    case "viewing": {
      // Viewings by appointment (migration 36): confirm a time agreed with the owner (sends the member the address and
      // the owner the member's name), decline, or record how it went. The rules are in admin_viewing.
      const what = String(b.do || "");
      if (!["confirm", "decline", "done", "no_show"].includes(what)) return fail("Unknown step.");
      const { error } = await supabase.rpc("admin_viewing", { p_id: String(b.id || ""), p_action: what,
        p_starts: what === "confirm" ? (b.startsAt ? String(b.startsAt) : null) : null, p_host: null, p_note: String(b.note || "").trim().slice(0, 500) || null });
      if (error) return fail(friendly(error.message));
      return done();
    }
    case "inspection": {
      // Our mobile mechanic (migration 38): book the time agreed with the owner (the member is sent the amount to pay,
      // the owner the time), record the payment, close it with the report once the listing shows what was found,
      // decline, cancel (a refund if it was paid) or record the refund. The rules are in admin_inspection.
      const what = String(b.do || "");
      if (!["book", "paid", "done", "decline", "cancel", "refunded"].includes(what)) return fail("Unknown step.");
      const { error } = await supabase.rpc("admin_inspection", {
        p_id: String(b.id || ""), p_action: what,
        p_starts: what === "book" && b.startsAt ? String(b.startsAt) : null,
        p_mechanic: what === "book" ? String(b.mechanic || "").trim().slice(0, 120) : null,
        p_note: String(b.note || "").trim().slice(0, 500) || null,
        p_report: what === "done" ? String(b.report || "") : null,
        p_summary: what === "done" ? String(b.summary || "").trim().slice(0, 2000) : null,
        p_faults: what === "done" ? b.faults === true : false,
      });
      if (error) return fail(friendly(error.message));
      return done();
    }
    case "relist-decline": {
      // the seller told us they don't want it offered again: the relist draft is cancelled and the decision recorded
      const { data, error } = await supabase.rpc("admin_decline_relist", { p_lot: Number(b.lotId) });
      if (error) return fail(friendly(error.message));
      return done({ id: data });
    }
    // ---- The seller's appointment of us on Form 9 (migration 39) ----
    case "appointment-countersign": {
      // A staff member authorised to sign for the company countersigns (with their own two-step session), and the signed
      // copy goes to the seller straight away (MDCA Act s 84); the listing can't go live until it has.
      if (b.authorised !== true) return fail("Confirm you're authorised to sign for the company.");
      const id = String(b.agreementId || "");
      const { error } = await supabase.rpc("admin_countersign_appointment", { p_agreement: id, p_name: String(b.name || "").trim().slice(0, 120) });
      if (error) return fail(friendly(error.message));
      const sent = await sendAppointmentCopy(db, id);
      if (!sent.ok) return fail(`Countersigned, but ${sent.error}. Press "Email their copy" to try again.`, 502);
      return done({ sent: true });
    }
    case "appointment-resend": {
      const sent = await sendAppointmentCopy(db, String(b.agreementId || ""));
      if (!sent.ok) return fail(sent.error || "That didn't send.");
      return done({ sent: true });
    }
    case "appointment-end": {
      // our written notice to end it: 30 days from today (Form 9, Part 4 section 4)
      const { data, error } = await supabase.rpc("admin_end_appointment", { p_lot: Number(b.lotId), p_note: String(b.note || "").trim().slice(0, 300) || null });
      if (error) return fail(friendly(error.message));
      return done({ result: data });
    }
    case "next-bidder": {
      const { data, error } = await supabase.rpc("admin_offer_next_bidder", { p_lot: Number(b.lotId), p_hours: Number(b.hours) || 24, p_seller_ok: b.sellerOk === true || b.sellerOk === "yes" });
      if (error) return fail(friendly(error.message));
      return done({ offer: data });
    }
    // ---- Selling after the auction (migration 26): the seller's written agreement, the offer, withdrawing it ----
    case "after-seller-agreed": {
      const { data, error } = await supabase.rpc("admin_seller_agreed", { p_lot: Number(b.lotId), p_amount: Math.round(Number(b.amount)), p_note: String(b.note || "").slice(0, 500) });
      if (error) return fail(friendly(error.message));
      return done({ id: data });
    }
    case "after-offer": {
      const docs = (Array.isArray(b.docs) ? b.docs : []).slice(0, 10).map((d: { name?: unknown; path?: unknown }) => ({ name: String(d?.name || "").slice(0, 160), path: String(d?.path || "") }));
      const { data, error } = await supabase.rpc("admin_after_offer", {
        p_lot: Number(b.lotId), p_user: String(b.userId || ""), p_amount: Math.round(Number(b.amount)), p_hours: Math.round(Number(b.hours)) || 24,
        p_warranty: b.warranty === true ? true : b.warranty === false ? false : null, p_warranty_text: String(b.warrantyText || "").slice(0, 400) || null,
        p_docs: docs, p_consultant: String(b.consultant || `${profile.first_name || ""} ${profile.last_name || ""}`).trim().slice(0, 120),
      });
      if (error) return fail(friendly(error.message));
      return done({ offer: data });
    }
    case "after-withdraw": {
      const { error } = await supabase.rpc("admin_after_withdraw", { p_offer: String(b.offerId || ""), p_reason: String(b.reason || "").slice(0, 300) });
      if (error) return fail(friendly(error.message));
      return done();
    }
    case "audit": {
      const checks = (b.checks && typeof b.checks === "object" ? b.checks : {}) as Record<string, boolean>;
      const okAll = Object.values(checks).every(Boolean);
      const { error } = await db.from("listing_audits").insert({ lot_id: Number(b.lotId), checks, ok: okAll, note: String(b.note || "").slice(0, 1000) || null, audited_by: profile.id });
      if (error) return fail("Couldn't save the audit.");
      return done({ ok: okAll });
    }
    // ---- Fleet sales ----
    case "sale-save": {
      const slug = String(b.slug || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
      const title = String(b.title || "").trim().slice(0, 120);
      if (slug.length < 3 || title.length < 3) return fail("Add a title and a web address (at least 3 letters).");
      const row = { slug, title, intro: String(b.intro || "").trim().slice(0, 2000) || null, seller_label: String(b.sellerLabel || "").trim().slice(0, 120) || null,
        state: ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"].includes(b.state) ? b.state : null, published: b.published === true, updated_at: new Date().toISOString() };
      // a live auction event: a start time, how long each vehicle is offered and the reset window (there's no video
      // stream: the room shows each vehicle's photos and the seller's video)
      const live = b.mode === "live";
      const startsAt = b.startsAt ? new Date(String(b.startsAt)) : null;
      if (live && (!startsAt || Number.isNaN(startsAt.getTime()))) return fail("Choose when the live auction starts.");
      const lotSeconds = Math.round(Number(b.lotSeconds) || 60), extendSeconds = Math.round(Number(b.extendSeconds) || 20);
      if (live && (lotSeconds < 20 || lotSeconds > 600)) return fail("Offer each vehicle for 20 seconds to 10 minutes.");
      if (live && (extendSeconds < 5 || extendSeconds > 120)) return fail("The reset after a bid must be 5 to 120 seconds.");
      // a timed auction with an open and a close (the weekly auction, migration 40): its vehicles open and close with it,
      // and its auctioneer is named on every listing in it while bidding is open (Queensland law)
      const closesAt = !live && b.closesAt ? new Date(String(b.closesAt)) : null;
      if (closesAt && Number.isNaN(closesAt.getTime())) return fail("Choose when the auction closes.");
      if (closesAt && (!startsAt || startsAt >= closesAt)) return fail("Choose when bidding opens, before it closes.");
      const gapSeconds = Math.round(Number(b.gapSeconds) || 0);
      if (closesAt && (gapSeconds < 0 || gapSeconds > 600)) return fail("Space the closes 0 to 600 seconds apart.");
      Object.assign(row, { mode: live ? "live" : "timed", starts_at: (live || closesAt) && startsAt ? startsAt.toISOString() : null,
        closes_at: closesAt ? closesAt.toISOString() : null, gap_seconds: closesAt ? gapSeconds : 0,
        auctioneer: live || closesAt ? String(b.auctioneer || "").trim().slice(0, 120) || null : null, lot_seconds: live ? lotSeconds : 60, extend_seconds: live ? extendSeconds : 20,
        auto_advance: b.autoAdvance !== false });
      const q = b.id ? db.from("sales").update(row).eq("id", Number(b.id)).select("id").single() : db.from("sales").insert(row).select("id").single();
      const { data, error } = await q;
      if (error) return fail(error.message.includes("duplicate") ? "That web address is already used by another sale." : liveError(error.message) || "Couldn't save the sale.");
      revalidateTag("lots"); revalidateTag("sales");
      return done({ id: data?.id });
    }
    case "live": {
      // the auctioneer's console: every step is one database function that checks two-step admin itself
      const sale = Number(b.saleId);
      const ops: Record<string, () => PromiseLike<{ data: unknown; error: { message: string } | null }>> = {
        start: () => supabase.rpc("admin_live_start", { p_sale: sale }),
        next: () => supabase.rpc("admin_live_next", { p_sale: sale, p_lot: b.lotId ? Number(b.lotId) : null }),
        message: () => supabase.rpc("admin_live_message", { p_sale: sale, p_message: String(b.message || "").slice(0, 80) }),
        pause: () => supabase.rpc("admin_live_pause", { p_sale: sale, p_message: b.message ? String(b.message).slice(0, 80) : null }),
        resume: () => supabase.rpc("admin_live_resume", { p_sale: sale }),
        time: () => supabase.rpc("admin_live_time", { p_sale: sale, p_seconds: Math.round(Number(b.seconds) || 30) }),
        close: () => supabase.rpc("admin_live_close", { p_sale: sale }),
        // the countdown has run out: knocked down only if it really has (a last-second bid keeps it open)
        due: () => supabase.rpc("admin_live_due", { p_sale: sale }),
        end: () => supabase.rpc("admin_live_end", { p_sale: sale }),
        floor: () => supabase.rpc("admin_floor_bid", { p_sale: sale, p_bidder: String(b.bidder || "").slice(0, 24), p_amount: Math.round(Number(String(b.amount || "").replace(/[^0-9]/g, ""))) }),
        order: () => supabase.rpc("admin_sale_order", { p_sale: sale, p_ids: (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n: number) => n > 0).slice(0, 500) }),
        // the seller's instruction (by phone) to lower or remove the reserve on the vehicle that's up
        reserve: () => supabase.rpc("admin_live_reserve", { p_sale: sale, p_reserve: b.reserve === null || b.reserve === "" ? null : Math.round(Number(String(b.reserve).replace(/[^0-9]/g, ""))) }),
      };
      const op = String(b.op || "");
      if (!ops[op]) return fail("Unknown step.");
      const { data, error } = await ops[op]();
      if (error) return fail(friendly(error.message));
      if (["start", "next", "close", "end", "order"].includes(op) || (op === "due" && data)) { revalidateTag("lots"); revalidateTag("sales"); }
      return done({ result: data });
    }
    case "stagger": {
      const first = new Date(String(b.first || ""));
      if (Number.isNaN(first.getTime())) return fail("Choose when the first vehicle closes.");
      const { data, error } = await supabase.rpc("admin_stagger_sale", { p_sale: Number(b.saleId), p_first: first.toISOString(), p_gap_minutes: Number(b.gap) });
      if (error) return fail(friendly(error.message));
      revalidateTag("lots");
      return done({ moved: data });
    }
    // ---- Pickups (seller to depot) and depots ----
    case "transport": {
      const what = ["depot", "book", "picked_up", "at_depot", "returned", "cancel", "note"].includes(b.do) ? b.do : null;
      if (!what || !/^[0-9a-f-]{36}$/.test(String(b.jobId || ""))) return fail("Unknown pickup.");
      const data = b.data && typeof b.data === "object" ? b.data : {};
      const { data: st, error } = await supabase.rpc("admin_transport", { p_job: String(b.jobId), p_action: what, p_data: data });
      if (error) return fail(friendly(error.message));
      return done({ status: st });
    }
    case "transport-send": {
      // The booking request to our transport partner: where to pick it up, who to call, where it goes.
      const { data: j } = await db.from("transport_jobs").select("id, ref, lot_id, depot_id, status, pickup_on, pickup_window").eq("id", String(b.jobId)).maybeSingle();
      if (!j || !["to_book", "booked"].includes(j.status)) return fail("That pickup isn't waiting to be booked.");
      if (!j.depot_id) return fail("Choose the depot first.");
      const [{ data: lot }, { data: pr }, { data: depot }, { data: dp }] = await Promise.all([
        db.from("lots").select("title, vin, rego_plate, registration, runs, keys, category").eq("id", j.lot_id).single(),
        db.from("lot_private").select("seller_name, seller_phone, seller_address, pickup_notes").eq("lot_id", j.lot_id).maybeSingle(),
        db.from("depots").select("name, partner_id, suburb, state").eq("id", j.depot_id).single(),
        db.from("depot_private").select("address, email").eq("depot_id", j.depot_id).maybeSingle(),
      ]);
      if (!pr?.seller_address) return fail("Add the pickup address on the vehicle first (Seller, private).");
      const { data: pp } = depot?.partner_id ? await db.from("partner_private").select("lead_email").eq("partner_id", depot.partner_id).maybeSingle() : { data: null };
      const to = pp?.lead_email || dp?.email;
      if (!to) return fail("The depot has no transport partner email. Add one in Depots or Partners.");
      const body = [`Booking reference: ${j.ref} (please quote it to the owner at pickup)`, `Vehicle: ${lot?.title}${lot?.rego_plate ? `, plate ${lot.rego_plate}` : ""}${lot?.vin ? `, VIN ${lot.vin}` : ""}`,
        `Registered: ${lot?.registration === "unregistered" ? "no (carrier only)" : "yes"} · Starts and drives: ${lot?.runs === "drives" ? "yes" : lot?.runs === "starts" ? "starts, doesn't drive" : "no or untested (bring a winch)"} · Keys: ${lot?.keys ?? "?"}`,
        `Pick up from: ${pr.seller_address}`, `Owner: ${pr.seller_name || "the owner"}, ${pr.seller_phone || "(we'll call you with the number)"}`, pr.pickup_notes ? `Notes: ${pr.pickup_notes}` : "",
        j.pickup_on ? `Booked for: ${j.pickup_on} (${j.pickup_window || "any time"})` : "Please call the owner to book a time, then tell us the day.",
        `Deliver to: ${depot?.name}, ${dp?.address || `${depot?.suburb} ${depot?.state}`}`, "",
        "Before you load it, check it against the listing photos and tell us anything that's different (with photos). The owner's name, address and phone are confidential: use them only for this pickup, and never give them to the buyer or anyone else."].filter(Boolean).join("\n");
      await db.from("outbox").insert({ channel: "email", to_addr: to, kind: "staff", title: `Pickup ${j.ref}: ${lot?.title}`, body, dedupe_key: `transport-send:${j.id}:${Date.now()}`, priority: 2 });
      return done({ note: `Sent to ${to}.` });
    }
    case "depot-save": {
      const t = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);
      const row = { name: t(b.name, 80), suburb: t(b.suburb, 60), state: t(b.state, 3).toUpperCase(), postcode: t(b.postcode, 4), hours: t(b.hours) || null,
        partner_id: /^[0-9a-f-]{36}$/.test(String(b.partnerId || "")) ? String(b.partnerId) : null, active: b.active !== false, updated_at: new Date().toISOString() };
      const priv = { address: t(b.address), phone: t(b.phone, 30) || null, email: t(b.email, 120) || null, contact_name: t(b.contactName, 80) || null, notes: t(b.notes, 1000) || null };
      if (row.name.length < 2 || row.suburb.length < 2 || !/^\d{4}$/.test(row.postcode) || !["QLD", "NSW", "VIC", "SA", "WA", "TAS", "ACT", "NT"].includes(row.state)) return fail("Add the depot's name, suburb, state and 4-digit postcode.");
      if (priv.address.length < 5) return fail("Add the depot's street address (buyers get it with a confirmed collection).");
      if (priv.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(priv.email)) return fail("Check the depot's email.");
      let depotId = /^[0-9a-f-]{36}$/.test(String(b.id || "")) ? String(b.id) : null;
      if (depotId) {
        const { error } = await db.from("depots").update(row).eq("id", depotId);
        if (error) return fail(error.message);
      } else {
        const { data, error } = await db.from("depots").insert(row).select("id").single();
        if (error || !data) return fail(error?.message || "Couldn't add the depot.");
        depotId = data.id as string;
      }
      const { error: pe } = await db.from("depot_private").upsert({ depot_id: depotId, ...priv });
      if (pe) return fail(pe.message);
      revalidateTag("lots");
      return done({ id: depotId });
    }
    case "tracking": {
      const url = String(b.url || "").trim();
      if (url && !/^https:\/\/\S+$/.test(url)) return fail("Paste the carrier's tracking link (starting https://).");
      const { error } = await db.from("collections").update({ tracking_url: url || null }).eq("id", b.collectionId);
      if (error) return fail("Couldn't save the tracking link.");
      return done();
    }
    case "newsletter-send": {
      const { sendNewsletter } = await import("@/lib/newsletter");
      const r = await sendNewsletter({ force: true });
      if (!r.queued && r.reason) return fail(r.reason);
      return done({ queued: r.queued });
    }
    // ---- Insights and SEO ----
    case "insight": {
      if (!["open", "done", "dismissed"].includes(b.status)) return fail("Choose done or dismissed.");
      await db.from("insights").update({ status: b.status }).eq("id", Number(b.id));
      return done();
    }
    case "insights-refresh": {
      const { runInsights } = await import("@/lib/insights");
      // one day per call (each is quick); traffic only for today and yesterday, which can still change
      const days = Math.max(0, Math.min(35, Number(b.days) || 0)), t0 = Date.now();
      for (let k = 0; k <= days && Date.now() - t0 < 60_000; k++) {
        const d = new Date(Date.now() - k * 86400000).toLocaleDateString("en-CA", { timeZone: "Australia/Brisbane" });
        await db.rpc("compute_daily_metrics", { p_day: d, p_traffic: k <= 1 });
      }
      const r = await runInsights();
      return done({ insights: r.insights.length });
    }
    case "briefing-send": {
      const { sendBriefing } = await import("@/lib/insights");
      const r = await sendBriefing(b.kind === "daily" ? "daily" : "weekly", { force: true });
      return done({ queued: r.queued });
    }
    case "seo-audit": {
      const { audit } = await import("@/lib/seoEngine");
      const r = await audit({ deadlineMs: 60_000 });
      return done(r);
    }
    case "indexnow": {
      const { pingIndexNow } = await import("@/lib/seoEngine");
      const r = await pingIndexNow();
      return done(r);
    }
    case "gsc-sync": {
      const { syncSearchConsole } = await import("@/lib/seoEngine");
      try { return done(await syncSearchConsole(28)); } catch (e) { return fail((e as Error).message); }
    }
    case "settings": {
      if (!["fees", "auction", "selling", "terms", "finance", "newsletter", "business", "insights", "seo", "security", "ads"].includes(b.key)) return fail("Unknown setting.");
      // our ad spots: which are on, which show the "Ad space" card, and the email for advertising enquiries
      if (b.key === "ads") { const c = cleanAdSettings(b.value); if ("error" in c) return fail(c.error); b.value = c.value; }
      if (b.key === "security" && (typeof b.value !== "object" || b.value === null || typeof b.value.admin_mfa !== "boolean" || Object.keys(b.value).length !== 1)) return fail("Choose whether admins need two-step sign-in.");
      if (b.key === "fees" && Number(b.value?.surcharge_rate) > 0) return fail("Card surcharges on Visa, Mastercard and eftpos are banned from 1 October 2026. Keep it at 0.");
      if (b.key === "fees" && (Number(b.value?.late_interest_rate) < 0 || Number(b.value?.late_interest_rate) > 20)) return fail("Keep interest on overdue balances between 0 and 20% a year. A higher rate risks being an unfair term.");
      if (b.key === "fees" && b.value?.pay_mode !== undefined && !["hold", "transfer", "deposit"].includes(String(b.value.pay_mode))) return fail("Choose the card hold, no deposit or bidding deposit.");
      // the tiered premium and the card hold (migration 40)
      if (b.key === "fees" && b.value?.premium_rate_high !== undefined && !(Number(b.value.premium_rate_high) >= 0 && Number(b.value.premium_rate_high) <= 0.3)) return fail("Keep the premium rate above the tier between 0 and 0.3 (30%).");
      if (b.key === "fees" && (b.value?.premium_rate_high !== undefined) !== (b.value?.premium_tier !== undefined)) return fail("A tiered premium needs both the rate above the tier and the tier itself (or neither).");
      if (b.key === "fees" && b.value?.premium_tier !== undefined && !(Number(b.value.premium_tier) >= 1000)) return fail("The tier must be at least $1,000.");
      if (b.key === "fees" && b.value?.pay_mode === "hold" && !(Number(b.value?.hold_amount) >= 100 && Number(b.value?.hold_high) >= Number(b.value?.hold_amount) && Number(b.value?.hold_high_from) > 0)) return fail("Set the card hold: at least $100, the bigger hold no less than it, and the price the bigger hold starts from.");
      if (b.key === "fees" && b.value?.hold_high !== undefined && Number(b.value.hold_high) > 10000) return fail("Keep the card hold at $10,000 or less: a bigger hold risks being an unfair deposit.");
      if (b.key === "auction" && b.value?.format !== undefined && !["weekly", "live"].includes(String(b.value.format))) return fail("Choose the weekly or the live auction.");
      if (b.key === "fees" && b.value?.deposit_rate !== undefined && !(Number(b.value.deposit_rate) >= 0.02 && Number(b.value.deposit_rate) <= 0.5)) return fail("Keep the bidding deposit between 0.02 (2%) and 0.5 (50%) of the bid limit.");
      if (b.key === "fees" && b.value?.deposit_min !== undefined && !(Number(b.value.deposit_min) >= 50)) return fail("The minimum bidding deposit must be at least $50.");
      if (b.key === "fees" && b.value?.deposit_cap !== undefined && Number(b.value.deposit_cap) !== 0 && !(Number(b.value.deposit_cap) >= Number(b.value.deposit_min ?? 0))) return fail("The no-limit deposit must be 0 (no cap) or at least the minimum deposit.");
      // selling after the auction: never Victoria (a consigned vehicle can only be sold there at auction)
      if (b.key === "selling" && b.value?.after_auction_states !== undefined) {
        const states = b.value.after_auction_states;
        if (!Array.isArray(states) || states.some((x: unknown) => !["QLD", "NSW", "WA", "SA", "TAS", "ACT", "NT"].includes(String(x)))) return fail("Choose from QLD, NSW, WA, SA, TAS, ACT and NT. Victoria can't be switched on: a consigned vehicle can only be sold there at auction.");
      }
      // the licence Queensland's appointment form prints (Form 9, Part 2)
      if (b.key === "business" && b.value?.qld_licence_expiry && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.value.qld_licence_expiry))) return fail("Enter the licence's expiry date.");
      if (b.key === "business" && String(b.value?.qld_licence_no ?? "").length > 40) return fail("Check the licence number.");
      await db.from("settings").upsert({ key: b.key, value: b.value });
      revalidateTag("settings");
      return done();
    }
  }
  return fail("Unknown action", 404);
}
