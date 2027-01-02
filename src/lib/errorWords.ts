// The words for the database's refusals, pure: the website's server (src/lib/api.ts adds the Site health report), and
// api/tools/export-error-words.mjs, which checks the C# API says exactly the same (api/src/Tyrebiter.Api/Words).
import { viewingError } from "./viewings.ts";
import { inspectionError } from "./inspections.ts";
import { transportError } from "./transport.ts";
import { liveError } from "./live.ts";
import { creatorError } from "./creators.ts";
import { adError } from "./ads.ts";
import { balanceError } from "./balance.ts";
import { editError } from "./listItem.ts";
import { money } from "./format.ts";
import { TROUBLE } from "./steady.ts";

/** The words for a database refusal ("auction_closed", "too_low:500"), and whether it was unexpected (a database change
 *  not applied, a bug), which the server records for Admin → Site health. */
export function errorWords(message: string | undefined): { text: string; unexpected: boolean } {
  const m = message || "";
  const say = (text: string) => ({ text, unexpected: false });
  if (m.includes("not_signed_in")) return say("Log in to continue.");
  const viewing = viewingError(m);
  if (viewing) return say(viewing);
  const inspection = inspectionError(m);
  if (inspection) return say(inspection);
  const transport = transportError(m);
  if (transport) return say(transport);
  const live = liveError(m);
  if (live) return say(live);
  const creator = creatorError(m);
  if (creator) return say(creator);
  const ad = adError(m);
  if (ad) return say(ad);
  const balance = balanceError(m);
  if (balance) return say(balance);
  const edit = editError(m);
  if (edit) return say(edit);
  if (m.includes("own_listing")) return say("That's your own listing.");
  if (m.includes("question_short")) return say("Please write a little more.");
  if (m.includes("question_busy")) return say("You've asked a lot of questions in the last hour. Try again later.");
  if (m.includes("question_answered")) return say("That question has already been answered.");
  if (m.includes("question_not_found") || m.includes("question_hidden")) return say("We couldn't find that question.");
  if (m.includes("answer_short")) return say("Write an answer first.");
  if (m.includes("no_contact_details:")) { const x = m.split("no_contact_details:")[1]?.split("\n")[0] || ""; return say(x ? `${x.charAt(0).toUpperCase()}${x.slice(1)}.` : "Leave out phone numbers, emails and websites."); }
  if (m.includes("account_suspended")) return say("Your account can't bid at the moment. If you think that's a mistake, call us.");
  if (m.includes("not_verified")) return say("Finish setting up your account (your details and mobile number) before you bid.");
  const short = depositShort(m);
  if (short) return say(short.have > 0
    ? `To bid this much you need ${money(short.need)} of bidding deposit free. You have ${money(short.have)} free, so add ${money(short.need - short.have)}.`
    : `To bid this much you need a ${money(short.need)} bidding deposit free. Your deposit is holding other vehicles you're winning, so add ${money(short.need)}.`);
  if (m.includes("withdraw_too_much")) {
    const n = Number(m.split("withdraw_too_much:")[1]);
    return say(n > 0 ? `You can withdraw up to ${money(n)} right now. The rest is holding vehicles you're winning.` : "Your whole deposit is holding vehicles you're winning. You can withdraw it once you're not winning anything.");
  }
  if (m.includes("auction_closed")) return say("This auction isn't open for bids right now: it hasn't opened yet, or it has closed.");
  if (m.includes("max_not_higher")) return say("You're already winning. Enter a higher amount to raise your maximum.");
  if (m.includes("too_low")) {
    const n = Number(m.split("too_low:")[1]);
    return say(n ? `Enter ${money(n)} or more.` : "Your bid is too low.");
  }
  if (m.includes("invalid_amount")) return say("Enter a whole-dollar amount.");
  if (m.includes("buy_now_unavailable")) return say("Buy Now is no longer available on this listing.");
  if (m.includes("offers_closed")) return say("The offer period has closed.");
  if (m.includes("offer_not_higher")) {
    const n = Number(m.split("offer_not_higher:")[1]);
    return say(n ? `Offer more than your last offer of ${money(n)}.` : "Offer more than your last offer.");
  }
  if (m.includes("lot_not_found")) return say("We couldn't find that listing.");
  if (m.includes("own_vehicle")) return say("Sellers (and anyone using the seller's mobile number) can't bid on their own vehicle.");
  if (m.includes("terms_outdated")) return say("Our terms have been updated. Please review and accept them to keep bidding.");
  if (m.includes("not_ready:")) return say(`Not ready to publish: ${m.split("not_ready:")[1]?.split("\n")[0]}.`);
  if (m.includes("invite_used")) return say("This listing is already linked to another seller account.");
  if (m.includes("invite_not_found")) return say("That seller link isn't valid. Ask us to send a new one.");
  if (m.includes("already_listed")) return say("This vehicle is already listed, so the agreement can't be changed online. Call us.");
  if (m.includes("wrong_code")) return say("That release code doesn't match. Check it with the person collecting.");
  if (m.includes("too_many_attempts")) return say("Too many wrong codes. Call us before handing over the vehicle.");
  if (m.includes("not_confirmed")) return say("This collection hasn't been confirmed yet.");
  // Unregistered vehicles: we commit the offence too if we let one be driven onto a road, so the handover can't
  // complete until the depot has said how it left (migration 33).
  if (m.includes("unreg_how")) return say("This vehicle has no plates. Say how it's leaving before you hand over the keys.");
  if (m.includes("unreg_permit")) return say("Driving it away needs an unregistered vehicle permit. Ask to see it and enter its number. No permit, no keys.");
  if (m.includes("unreg_writeoff")) return say("This one is written off, so no permit can be issued for it and it can't be driven at all. It leaves on a truck or a trailer.");
  if (m.includes("offer_not_pending")) return say("That offer is no longer pending.");
  if (m.includes("not_referred")) return say("This vehicle isn't waiting on a referral decision.");
  if (m.includes("forbidden") || m.includes("not_admin")) return say("You don't have permission to do that.");
  // the staff's tools for listings (migration 58)
  if (m.includes("listing_sold")) return say("It's sold, so it can't be taken down. If the sale fell through, decide it under Sales that fell through.");
  if (m.includes("listing_withdrawn")) return say("That listing has already been taken down.");
  if (m.includes("correct_closed")) return say("Only an open listing can be corrected, and this one has closed.");
  if (m.includes("not_market")) return say("That isn't a marketplace listing: change it in the listing editor.");
  if (m.includes("refund_live")) return say("Only the fees of a listing that never went live, or that we took down, can be refunded.");
  if (m.includes("nothing_to_refund")) return say("There's no fee to refund on that listing.");
  if (m.includes("reason_needed")) return say("Say why, in a few words.");
  // every cash-out's stopped for now (migration 184: Admin → Alarms)
  if (m.includes("cashouts_shut")) return say(HELD.cashouts);
  // patterns (migration 99): a cash-out held while we look into it
  if (m.includes("withdrawal_held")) return say("That cash-out is held already: pay it or cancel it once you've looked into it.");
  // the money ledger (migration 71): Admin → Money
  if (m.includes("ledger_range")) return say("Choose up to 31 days for Xero, from the first day to the last.");
  if (m.includes("xero_code")) return say("A Xero account code is up to 10 letters and numbers.");
  if (m.includes("no_ledger_account")) return say("We couldn't find that account.");
  // matching with Stripe (migration 72): Admin → Money
  if (m.includes("stripe_note")) return say("Say how it was put right, in a few words.");
  if (m.includes("stripe_line_closed")) return say("That line has already been dealt with.");
  if (m.includes("stripe_line")) return say("We couldn't read that line from Stripe.");
  // matching the bank statement (migration 73): Admin → Money
  if (m.includes("bank_note")) return say("Say how it was put right, in a few words.");
  if (m.includes("bank_line_closed")) return say("That line has already been dealt with.");
  if (m.includes("bank_line")) return say("A line of that file has a date or an amount we couldn't read.");
  if (m.includes("bank_empty")) return say("That file has no lines to read.");
  if (m.includes("bank_too_many")) return say("That's over 5,000 lines. Download a shorter range of dates.");
  // the catalogue (migration 74): Admin → Prices
  if (m.includes("price_product")) return say("We couldn't find that price.");
  if (m.includes("price_store")) return say("A store's or a dealer package's price changes with its billing, not here.");
  if (m.includes("price_band")) return say("Choose which price band it's for.");
  if (m.includes("price_value")) return say("Enter the new price: dollars up to $10,000, or a rate up to 50% with its least or most.");
  if (m.includes("price_date")) return say("Choose a day from tomorrow to a year ahead.");
  if (m.includes("price_why")) return say("Say why it's changing, in a few words.");
  if (m.includes("price_same")) return say("That's already the price then.");
  if (m.includes("price_planned")) return say("A change to that price is already planned. Cancel it first, or wait until it starts.");
  if (m.includes("price_started")) return say("That change has already started or been cancelled.");
  // dealer packages (migration 75): Your store
  if (m.includes("plan_unknown")) return say("Choose one of the packages.");
  if (m.includes("plan_dealer")) return say("Dealer packages are for licensed motor dealers: add your licence number to your store and save it, then choose one once we've checked it.");
  if (m.includes("plan_paying")) return say("Your store is paid for this month, so change its package with Change my package.");
  if (m.includes("plan_not_paying")) return say("Your store isn't being paid for now: choose a package, then pay for your first month.");
  if (m.includes("plan_cancelled")) return say("You've stopped paying for your store, so its package can't change. Once it's ended, choose a package and pay again.");
  if (m.includes("plan_same")) return say("That's the package you have.");
  if (m.includes("no_store")) return say("Set up your store first.");
  // the dealer dashboard (migration 76)
  if (m.includes("dealer_days")) return say("Choose the last 7, 14, 30 or 90 days.");
  // stock uploads and dealer feeds (migration 77)
  if (m.includes("stock_full")) return say("There's no room left in your dealer package.");
  if (m.includes("stock_listed")) return say("Another listing of yours has that stock number.");
  if (m.includes("stock_gone")) return say("That listing has closed, so it wasn't changed.");
  if (m.includes("stock_running")) return say("Your last upload is still being brought in. Try again once it's done.");
  if (m.includes("stock_settings")) return say("Finish your stock settings first: say whether you're registered for GST, and accept the stock declarations.");
  if (m.includes("stock_row")) return say("Each row from a stock file is a listing with an asking price.");
  // the leads inbox (migration 78)
  if (m.includes("lead_gone")) return say("That email isn't in your inbox any more.");
  if (m.includes("lead_status")) return say("Choose New, Contacted, Sold or No sale.");
  if (m.includes("lead_note")) return say("A note is up to 1,000 characters.");
  if (m.includes("inbox_kind")) return say("Choose emails, viewing requests or trade-ins.");
  // monthly invoicing for businesses (migration 82)
  if (m.includes("billing_business")) return say("Monthly invoicing is for businesses: add your business's name and ABN under Membership on your account page first.");
  if (m.includes("billing_no_method")) return say("Add a way to pay first: a bank account for direct debit, or a card.");
  if (m.includes("billing_asked")) return say("You've asked already. We'll email you once our team has checked it.");
  if (m.includes("billing_open")) return say("Monthly invoicing is already on.");
  if (m.includes("billing_off")) return say("Monthly invoicing isn't on for your account.");
  if (m.includes("billing_hold")) return say("Your account is on hold until what's owing is paid, so nothing new can go on it. Pay it on Monthly invoicing, or call us.");
  if (m.includes("billing_limit_value")) return say("Give a limit from $100 to $100,000, in whole dollars.");
  if (m.includes("billing_status")) return say("That account has changed since the page loaded. Reload it.");
  if (m.includes("billing_overdue")) return say("Something on it is still overdue. Record the payment, and it comes off hold by itself.");
  if (m.includes("billing_nothing")) return say("Nothing's due on it now.");
  if (m.includes("billing_no_charge")) return say("We couldn't find that charge.");
  // free promotions staff give a listing (migration 83)
  if (m.includes("give_listing")) return say("Only a listing a member is selling, and that isn't sold or taken down, can be given a promotion.");
  if (m.includes("give_nothing")) return say("It already has that: choose a package or an extra it doesn't have.");
  // watchlist offers (migration 84): a business's offer to the members watching its listing
  if (m.includes("watch_offer_package")) return say("Watchlist offers come with a Premium or Ultimate dealer package, while your store is on show.");
  if (m.includes("watch_offer_suspended")) return say("Your business's account is suspended, so it can't send offers. Call us.");
  if (m.includes("watch_offer_listing")) return say("An offer goes on one of your business's live asking-price listings.");
  if (m.includes("watch_offer_kind")) return say("Choose a discount or something extra.");
  if (m.includes("watch_offer_days")) return say("An offer runs for the rest of today and 1 to 7 more days.");
  if (m.includes("watch_offer_poa")) return say("Its price is on application, so there's no price to take a discount off. Offer something extra instead.");
  if (m.includes("watch_offer_amount")) return say("A discount is in whole dollars, less than the asking price.");
  if (m.includes("watch_offer_extra")) return say("Say what's included in 3 to 50 characters, with no phone numbers, emails, websites or quote marks.");
  if (m.includes("watch_offer_watchers")) return say("Nobody's watching that listing yet, so there's no one to send it to.");
  // our team has stopped the business's offers, without suspending it (migration 105)
  if (m.includes("watch_offer_stopped")) return say("Our team has stopped your business sending watchlist offers, and told its owner why. Contact us if you'd like to talk about it.");
  if (m.includes("referral_expired")) return say("The time to accept this bid has passed, so offers are now open.");
  if (m.includes("status_locked")) return say("This vehicle has already sold or closed, so it can't be put back on sale from here.");
  // Errors that carry their own plain-English message after the code ("code:message").
  for (const code of ["withdraw_unpaid", "not_pending", "note_needed", "not_relistable", "already_relisted", "relist_listed", "not_unsold", "not_passed", "no_cancelled_sale", "offer_open", "no_next_bidder", "below_reserve",
    "offer_closed", "offer_expired", "not_live", "too_soon", "bad_gap",
    // selling after the auction (migration 26)
    "after_closed", "seller_not_agreed", "below_seller_price", "not_interested", "buyer_defaulted", "forms_needed", "bad_docs", "warranty_needed",
    "consultant_needed", "sign_name", "after_agreed", "cooling_over", "amount_needed",
    // the buyer's sale contract (migrations 29 to 31)
    "sign_draw", "wrong_contract",
    // the seller's appointment of us on Form 9 (migration 39)
    "appointment_ended", "appointment",
    // asking-price listings (migration 64): how it's sold stays, no bidding, the seller's number, emailing the seller,
    // and the seller taking it down
    "method_locked", "classified_listing", "phone_hidden", "phone_limit", "enquiry_closed", "enquiry_own", "enquiry_short", "enquiry_long",
    "enquiry_email", "enquiry_limit", "end_bids", "end_closed",
    // a store our team has approved is suspended if it breaks the rules, never declined (migration 66)
    "store_approved",
    // a store's sale price on an asking-price listing (migration 67)
    "sale_not_open", "sale_store", "sale_too_soon", "sale_days", "sale_lower", "sale_price",
    // a price rise planned too soon, with the earliest day it can start (migration 74)
    "price_notice",
    // a dealer package's number of listings, with the fewest and most (migration 75)
    "plan_limit",
    // enquiry forms and the automatic reply (migration 79): what it's about, a viewing's time, a trade-in, the buyer's
    // mobile, and a business's settings
    "enquiry_kind", "enquiry_form", "enquiry_time", "enquiry_trade", "enquiry_phone", "store_forms",
    // team log-ins (migration 80): what a role on a business's team doesn't include, and the team's own refusals
    "dealer_right", "store_team",
    // the partner API (migration 81): connecting a business's software
    "partner",
    // monthly invoicing (migration 82): more than an account's limit has room for
    "billing",
    // watchlist offers (migration 84): one a listing every 7 days, with when the next can go
    "watch_offer_soon",
    // a business's standard subtitle and text for every listing (migration 86), and a listing's own words (migration 112)
    "listing_text", "listing_words",
    // a store's name, and our team changing one (migration 185)
    "store_name",
    // a business's dealer services (migration 107), its top picks (migration 108), its other locations (migration 109) and
    // the makes it's an authorised dealer for (migration 111)
    "dealer_services", "top_picks", "store_locations", "store_makes",
    // a business's pin on the map (migration 166), for our team: its owner hears from storeError()
    "store_pin",
    // its special and finance offers, and its lenders (migration 163)
    "listing_offer", "store_lender",
    // how an asking price shows (migration 164): plus GST or on application, who can and what for
    "price_way",
    // new, a demonstrator or used (migration 168), our articles, a publisher's feed and the New Car Showroom
    "condition", "article", "article_feed", "new_cars",
    // personal and business memberships (migration 87): a business's details, switching, and our team's changes
    "membership",
    // 360° spins (migration 88): who can make one, of which listing, and its pictures
    "spin",
    // a listing's video (migration 124): whose listing, open, a YouTube video, room for it, a part's from a store
    "listing_video",
    // Buy Now only, with a quantity (migration 89): no bidding, how many, what's left, and once it's closed
    "buy_now_only", "buy_now_quantity", "buy_now_left", "buy_now_closed",
    // shipping (migration 90): how the buyer gets it, the address to send it to, and the seller's shipping cost
    "delivery_pick", "ship_to", "ship_cost",
    // shipping templates (migration 92), and sending it (migration 93)
    "ship_template", "ship_sent",
    // problems with a trade (migration 96): cancelling one that isn't sent, its refund, and dispute reports
    "trade_cancel", "trade_refund", "trade_dispute", "queue",
    // the automatic checks (migration 98): "Looks fine" and "Check again"
    "screen",
    // month-end (migration 172): closing a month, opening one again, and its spreadsheets
    "month_end",
    // patterns (migration 99): "Looks fine", and taking a bidder's bids off the seller's live auctions
    "pattern",
    // risk scores (migration 100): "Looks fine" on a member at elevated or high risk
    "risk",
    // on call and the status page (migration 101): the rota, "I'm on it", posts, and moving auctions' closes later
    "oncall", "site_status", "extend_closing", "site_update", "city", "early",
    // ad campaigns (migration 118): booking, changing, pausing and cancelling one, and its banners
    "ad_campaign",
    // ads in the apps (migration 121): reporting an ad, and our team saying it looks fine or taking it down
    "ad_complaint",
    // staff roles (migration 128): who's on the team and what each can do, changed by an owner
    "staff", "two_people",
    // Fixed Price Offers (migration 131): sending one, answering it, asking for one, and what waits while one is open
    "fixed_offer", "fixed_offer_open",
    // offers on an open listing (migration 150)
    "price_offer",
    // a vehicle's background check (migration 157)
    "background",
    // a car's safety and fuel ratings (migration 158): taking them off a listing, and what they're worked out on
    "car_ratings",
    // staff notes on a member (migration 129): writing, pinning and removing one
    "member_note",
    // alarms, the doors our team can shut, and locking one account (migration 184)
    "security_alarm", "security_door", "account_lock",
    // saved cards (migration 132): saving one, paying with one, and removing one
    "saved_card",
    // AutoPay (migration 133): turning it on, changing its card, turning it off, and its charges
    "autopay",
    // live chat (migration 137): starting one, writing in it, sharing details, reporting it, and a business's settings
    "live_chat",
    // a message that reads like a scam (migration 186)
    "message_warning",
    // a business's online shop (migration 139): connecting it, its settings, its products and disconnecting it
    "online_shop",
    // API applications (migration 140): registering one, changing it, its secret, deleting it, and stopping one allowed
    "api_app",
    // market insights (migration 141): its spreadsheet, without the package that includes it
    "market_insights",
    // refunds (migration 142): a sale that falls through, the buyer's answer, and our team's refunds of our fees
    "fell_through", "fee_refund",
    // price tests (migration 145): planning one, and stopping or cancelling it
    "price_test",
    // plain bids and auto-bids (migration 154): one that's too high, one that Buy Now would do, and changing an auto-bid
    "bid_rule",
    // vehicle checks that are paid for (migrations 159 and 160): what they cost us and the prices that have to cover it, one
    // bought on its own, and a history report
    "price_cost", "vehicle_costs", "service", "report", "courier",
    // a dealer's boost (migration 165; boosts.ts)
    "boost",
    // Value my car (migration 161): a number plate that can't be valued, and why
    "car_value"]) {
    if (m.includes(`${code}:`)) { const t = m.split(`${code}:`)[1]?.split("\n")[0].trim(); return say(t ? t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".") : "That can't be done right now."); }
  }
  if (m.includes("service_gone")) return say("We couldn't find that. Start again.");
  if (m.includes("service_twice")) return say("It's been paid for already.");
  if (m.includes("once_done")) return say(ONCE.done);
  if (m.includes("offer_not_found")) return say("We couldn't find that offer.");
  if (m.includes("member_not_found")) return say("We couldn't find that member.");
  if (m.includes("no_bids")) return say("That member hasn't bid on this listing.");
  if (m.includes("reason_required")) return say("Give a reason. It's sent to the bidder and kept on record.");
  if (m.includes("end_reason")) return say("Say whether it's sold or no longer for sale.");
  // (last of them, so a code that says what wasn't found has had its say)
  if (/(^|[^a-z_])not_found/.test(m)) return say("We couldn't find that in your account.");
  // Anything else wasn't expected (a database change not applied, a bug): record it for Admin → Site health.
  // Not the engine's own answers (codes like "media_limit" or "reserve_locked:…"), and not bad input someone typed or
  // sent (a word where a number goes): those are expected, not the site breaking.
  if (m && !/^[a-z][a-z_]+(:|$)/.test(m.trim()) && !/invalid input syntax|invalid input value|out of range|value too long|violates check constraint|malformed|unsupported Unicode escape sequence|invalid byte sequence|JSON object requested, multiple \(or no\) rows|Results contain 0 rows/i.test(m)) {
    return { text: "Something went wrong. Please try again.", unexpected: true };
  }
  return say("Something went wrong. Please try again.");
}

/** A press sent again under the name it had the first time (Idempotency-Key: the API's Endpoints/Once.cs, migration 176): it's
 *  still being done, it's been done, or the name's another request's or isn't one. */
export const ONCE = {
  running: "We're still working on that. Give it a moment.",
  done: "That's already gone through, so we haven't done it again. Refresh to see it.",
  /** it was sent to the database and we never heard: with a name of its own it's safe to send again, without one it may not be */
  unsure: TROUBLE.unsure,
  unknown: "We didn't hear back in time, so we can't say yet whether that went through. Have a look before you do it again.",
  other: "That Idempotency-Key was used for a different request. Use a new one for each.",
  bad: "An Idempotency-Key is 8 to 64 letters, numbers, dashes or underscores.",
} as const;

/** The database is too busy to answer, or can't be reached for a moment: nothing's wrong with what was asked (503). */
export const BUSY = "Tyrebiter is very busy right now. Try again in a moment.";

/** One machine asking for more in a minute than anybody reads is held to a pace (429): a person who's told so was behind the same address as one. Their page asks again by itself. */
export const TOO_FAST = "You've asked for a lot in the last minute. Wait a moment, then try again.";

/** Everyone's being moved to the other city (migration 179): pages are still there to look at, but nothing's taken for a minute or two (503). */
export const MOVING = "Tyrebiter is switching to its backup system. Give it a minute or two, then try again.";

/** Something's been shut by our team while they look into it (Admin → Alarms; migration 184): what was asked is refused, and nothing's wrong with it (423). */
export const HELD = {
  changes: "Tyrebiter isn't taking anything new just now. We're looking into something, and we'd rather be careful. Nothing of yours has changed, and auctions wait. Try again a little later.",
  software: "Tyrebiter isn't taking requests from other software just now. We're looking into something. Nothing of yours has changed. Try again in an hour.",
  cashouts: "We're not paying any cash-outs just now while we look into something. Your money's still on your balance, and it's safe. Try again tomorrow.",
} as const;

/** "deposit_short:<needed>:<free>" from the engine: the bidding deposit doesn't cover this amount. */
export function depositShort(message?: string): { need: number; have: number } | null {
  const m = /deposit_short:(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)/.exec(message || "");
  return m ? { need: Number(m[1]), have: Number(m[2]) } : null;
}
