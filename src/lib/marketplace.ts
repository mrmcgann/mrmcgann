// Tyrebiter, the marketplace (migration 44; docs/legal-basis.md section 25). Owners sell their own vehicles; buyers pay
// the seller directly and pay us nothing; sellers pay a listing fee. Pure: shared by the website and the phone app.
// The sentences marked "word for word" are also sent by the database (migration 44): tests/unit/marketplace.test.mjs
// holds the two together.
import { money, dateLong } from "./format.ts";

export type SellingSettings = { model?: string; listing_fee?: number | string; private_limit?: number | string } | null | undefined;

/** The marketplace is on (settings selling.model 'platform'); 'agent' is the Super Trucker model it replaced. */
export const isMarketplace = (selling: SellingSettings) => selling?.model === "platform";
export const listingFee = (selling: SellingSettings) => Number(selling?.listing_fee ?? 49) || 0;
export const privateLimit = (selling: SellingSettings) => Number(selling?.private_limit ?? 3) || 3;

/** Beside every price: the price is what the buyer pays. */
export const NO_BUYER_FEES = "No buyer fees: the price is what you pay.";
export const NO_BUYER_FEES_SHORT = "No buyer fees";

/** The listing fee, as the sell page and the seller's dashboard say it. */
export const listingFeeLine = (fee: number) =>
  `${money(fee)} to list, including GST. It covers one auction, with Buy Now and offers if you like. Nothing comes off the price when it sells.`;

/** Below the reserve, beside the reserve sign (web and app). */
export const MARKET_RESERVE_NOTE =
  "If bidding doesn't reach the reserve, the highest bid goes to the seller to accept or decline, and it stays binding until they decide.";

/** Word for word with passed_in_top_text() in the marketplace, after "Bidding reached $X. ". */
export const MARKET_PASSED_IN_TOP =
  "That's below the seller's reserve, so it's passed in: it isn't sold, and you don't owe anything. If the seller lists it again, we'll let you know.";
export const marketPassedInTop = (highest?: number | null) =>
  (highest ? `Bidding reached ${money(highest)}. ${MARKET_PASSED_IN_TOP}` : MARKET_PASSED_IN_TOP);

/** Word for word with relist_seller_text() in the marketplace. */
export const MARKET_RELIST_LINE = "You can list it again from your seller dashboard, with a new listing fee, and change the reserve if you like.";

/** Word for word with viewing_ack_text() in the marketplace: no introduction fee (the owner sells). */
export const MARKET_VIEWING_ACK =
  "I'm asking Tyrebiter to arrange a time for me to look at this vehicle where it's kept. The address is for this viewing only and I won't share it. "
  + "Tyrebiter gives the owner my name so they know who's coming. Tyrebiter won't be there: I follow the owner's site rules and take care around the vehicle. "
  + "Looking it over and hearing it run only, no road test. Any deal I make with the owner is between us, and anything they tell me that isn't in the listing isn't part of it unless they add it.";

/** Word for word with inspection_ack_text(fee) in the marketplace. */
export const marketInspectionAck = (fee: number) =>
  `I'm asking Tyrebiter's mobile mechanic to inspect this vehicle where it's kept, for $${Math.round(fee).toLocaleString("en-AU")} including GST. `
  + "Tyrebiter agrees a time with the owner, then I pay by bank transfer before the mechanic goes: if it isn't paid in time, the booking lapses. "
  + "It's a look over and a run of the engine, with no road test and nothing taken apart, so it can't find every fault. The report is the mechanic's "
  + "opinion on the day, and it comes to me. The owner pays Tyrebiter to list the vehicle: the owner is told what the mechanic finds, and any fault is "
  + "added to the listing for every bidder. I can cancel for a full refund until 24 hours before the booked time.";

/** Word for word with the seller's "Sold" notice in the marketplace (queue_status_notices), after "Congratulations. ". */
export const sellerSoldLine = (price: number) =>
  `The buyer pays you the ${money(price)} directly, into the account in your seller dashboard, where you'll also find their name and number to arrange the pickup. `
  + "Confirm there when the money is in your account, and hand the vehicle over only once it is: never on a screenshot, an email or a call saying it's been paid.";

/** What the winner is told (the notice, the purchase page). */
export const buyerWonDirectLine = (title: string, price: number, dueAt?: string | null) =>
  `You've won the ${title}. Pay the seller ${money(price)} directly by bank transfer${dueAt ? ` by ${dateLong(dueAt)}` : " within 3 business days"}. `
  + "Their name, number and account are on your purchase page, and only there: Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else. "
  + "Check the account name matches the seller's name before you pay. Once the seller confirms the money has arrived, you get the pickup address.";

/** Beside the seller's account details on the purchase page (web and app). */
export const PAY_SELLER_WARNING =
  "Pay only into the account shown here, in the seller's name. If anyone asks you to pay somewhere else, or sends new bank details by email, text or phone, "
  + "don't pay: it's a scam. Tell us straight away.";

/** The steps on the purchase page. */
export const PAY_SELLER_STEPS = [
  "Pay the seller the full price by bank transfer (or PayID) into the account shown here, quoting the reference.",
  "Tap \"I've paid\" so the seller knows to check their account.",
  "The seller confirms the money has arrived. You then get the pickup address.",
  "Arrange a time with the seller and collect it. Bring your licence, and check it's the vehicle you bought before you drive away.",
];

/** The seller's steps on their dashboard once it's sold. */
export const SELLER_PAID_STEPS = [
  "The buyer pays you directly into the account in your dashboard.",
  "Check your bank: confirm here only once the money is in your account (not on a screenshot, an email or a call).",
  "Arrange the pickup with the buyer, and hand over the keys and papers.",
  "Lodge your notice of disposal with your state's transport department within the time it allows.",
];

/** Why a sale fell through, as the seller reports it (sale_problems.reason). */
export const FAILED_SALE_REASONS: [key: "no_pay" | "pulled_out" | "no_contact" | "other", label: string][] = [
  ["no_pay", "The buyer hasn't paid"],
  ["pulled_out", "The buyer pulled out"],
  ["no_contact", "I can't reach the buyer"],
  ["other", "Something else"],
];

/** A private seller's limit, as the sell page and the refusal say it. */
export const privateLimitLine = (limit: number) =>
  `Private sellers can list ${limit} vehicles in any 12 months: every state treats more as dealing, which needs a dealer's licence. A business selling vehicles from its own business isn't capped.`;

/** The friendly words for the marketplace's database errors (used by friendly()). */
export function marketplaceError(code: string): string | null {
  if (code.startsWith("not_due")) return code.split(":").slice(1).join(":").replace(/^the/, "The") + ". Report it after that.";
  switch (code) {
    case "already_paid": return "This listing is already paid for.";
    case "not_seller": return "Only the vehicle's seller can pay for its listing.";
    case "already_listed": return "This listing has already gone live.";
    case "not_awaiting_payment": return "This sale isn't waiting for payment.";
    case "already_reported": return "You've already reported this sale. We'll be in touch.";
    case "bad_reason": return "Choose why the sale fell through.";
    case "not_relistable": return "Only a vehicle that didn't sell can be listed again.";
    case "not_direct": return "This sale isn't paid to the seller directly.";
    default: return null;
  }
}
