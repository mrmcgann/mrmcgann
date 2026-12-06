// The marketplace's legal copy (Tyrebiter, migration 44; every position is in docs/legal-basis.md section 25). Shown
// instead of the agent model's Terms of Sale and Seller Agency Agreement (src/content/legal.ts) when settings
// selling.model is 'platform'. Same shapes as legal.ts, filled by marketLegal() (fillLegal plus the marketplace's own
// values). tests/unit/legal.test.mjs checks the numbering, the tokens and the protections that must stay.
// Never write "no warranty" or "non-refundable"; consumer-rights lines on listings come from consumerRights().
import { fillLegal } from "./legal.ts";
import { listingFee, privateLimit, type SellingSettings } from "../lib/marketplace.ts";

type Settings = Record<string, Record<string, unknown> | undefined>;
export type Doc = [string, string, string[]][];

export const MARKET_TERMS_VERSION = "2026-12-07";
export const MARKET_TERMS_VERSION_LABEL = "Version 7 December 2026";
export const MARKET_SELLER_TERMS_VERSION_LABEL = "Version 7 December 2026";

/** Everyone who buys or sells on Tyrebiter: what we do, what we don't, and how a sale between members works. */
export const MARKET_TERMS: Doc = [
  ["m-about", "1. Who we are and what we do", [
    "Tyrebiter is run by {{LEGAL_NAME}} (ABN {{ABN}}), a Queensland company. We run a marketplace where owners sell their own vehicles to the people who bid on them or buy them. We provide the website and app, check the things we say we check, keep the record of each sale, and help when something goes wrong.",
    "<b>We don’t sell or buy vehicles, and we don’t act for the seller or the buyer.</b> We aren’t a motor dealer or an auctioneer: the seller sells, the buyer buys, and the contract for the vehicle is between them. Nobody at Tyrebiter negotiates a price for either side.",
    "These terms apply to everyone who uses Tyrebiter to buy or sell. Sellers also agree to the seller terms when they list a vehicle. Using the website and app is covered by the website terms. Nothing in any of them takes away a right you have under the Australian Consumer Law or the law of your state.",
  ]],
  ["m-account", "2. Your account", [
    "You must be 18 or over. To bid, make an offer, buy or sell, you verify your mobile and your photo ID, so everyone you deal with is a real, identified person. Use your own name and keep your details up to date. One account each; keep your password and sign-in codes to yourself.",
    "We can suspend or close an account, telling you why, if it’s used for fraud, to mislead, to bid without meaning to pay, to trade in vehicles without a dealer’s licence, or in serious or repeated breach of these terms. You can close your account yourself once nothing is in progress.",
  ]],
  ["m-listings", "3. Listings, and what we check", [
    "The seller writes the listing and answers for it: the description, the photos and video, the faults they know about, whether it’s registered, and whether money is owing on it. A seller who misleads a buyer is responsible to the buyer for it.",
    "Before a listing goes live we check the seller’s photo ID, the ownership papers against the seller, the PPSR search (money owing, a written-off record, a stolen report) and the seller’s photos and video against the registration record. We list a vehicle without visiting it. Our checks lower the risk; they don’t replace your own look at the vehicle, and they aren’t a promise about its condition.",
    "If a key fact in a live listing changes (the kilometres, a fault, the registration, the place it’s kept), the listing is corrected, the correction is shown on it, everyone who has bid or is watching is told, and bidding stays open at least 24 hours after it.",
  ]],
  ["m-sale", "4. How a vehicle sells", [
    "Each vehicle is in our weekly online auction: bidding opens {{WEEKLY_OPENS}} and closes {{WEEKLY_CLOSES}}. A bid in the last {{EXTEND}} minutes moves that vehicle’s close {{EXTEND}} minutes later, every time, so nobody wins by bidding in the last second.",
    "A bid is an offer to the seller to buy at that price. You can withdraw your bid until bidding on the vehicle closes (a withdrawal in the last {{EXTEND}} minutes extends the close, like a bid). When bidding closes, the highest bid that meets the reserve (or any bid, if there’s no reserve) makes a binding contract between the seller and that bidder.",
    "If bidding ends below the reserve, the highest bid goes to the seller, who has {{REFERRAL_DAYS}} business days to accept or decline it; the bid stays binding until they decide. If the seller declines it (or doesn’t answer in time), or nobody bids on a vehicle with a reserve, members can make offers for {{OFFER_DAYS}} business days, and a seller who accepts one has sold it. Where the seller has set a Buy Now price, using it buys the vehicle straight away at that price.",
    "The seller can’t bid on their own vehicle, or have anyone bid for them. A member who bids or buys without meaning to pay, or bids to push the price up for the seller, is banned.",
  ]],
  ["m-fees", "5. Prices and fees", [
    "<b>Buyers pay no fees.</b> The price you bid, offer or see is the price you pay the seller: we add nothing to it. If the seller is a business registered for GST, the price includes the GST, and the seller gives you their tax invoice.",
    "Sellers pay a listing fee of {{LISTING_FEE}}, including GST, before a listing goes live. It covers one listing (one auction, with Buy Now and offers if the seller wants them). Nothing comes off the price when it sells. If we don’t publish the listing, we refund the fee. If a sale falls through for a reason we accept (section 7), the seller lists it again free; listing it again after it didn’t sell costs the fee again.",
    "Our mobile mechanic is a separate service a member can book and pay for ({{MECHANIC_FEE}}, including GST): section 9.",
  ]],
  ["m-pay", "6. Paying the seller and collecting the vehicle", [
    "The buyer pays the seller the full price directly, by bank transfer or PayID, within {{PAY_DAYS}} business days, into the account shown on the buyer’s purchase page in Tyrebiter (it’s the account the seller gave us, in the seller’s name). The money never comes to us. <b>Never pay anywhere else.</b> Tyrebiter never sends bank details by email, text or phone, and never asks a buyer to pay anyone but the seller: if someone does, it’s a scam, so don’t pay, and tell us.",
    "When the money is in the seller’s account, the seller confirms it in Tyrebiter, and the buyer gets the address where the vehicle is kept. The buyer and the seller agree a time for the pickup. The seller hands over the vehicle, its keys and its papers only once the money is in their account (never on a screenshot, an email or a call saying it’s been paid). Unless they agree otherwise, the vehicle stays at the seller’s risk until it’s handed over.",
    "If it’s registered, each does their part of the transfer in time: the seller lodges the notice of disposal, and the buyer transfers the registration into their name (or, if it’s sold unregistered, registers it before it’s driven on a road). If money was owing on it, the seller pays it out so the buyer gets it free of it.",
  ]],
  ["m-fallthrough", "7. If a sale falls through", [
    "If the buyer doesn’t pay on time, pulls out, or can’t be reached, the seller tells us in their dashboard. We tell the buyer, who has 2 business days to give us their side (for a payment, the receipt from their bank). We then decide, on what we’ve seen, whether to cancel the sale on Tyrebiter.",
    "If we cancel it because the buyer didn’t pay or pulled out without a lawful reason, the buyer’s account is closed and the seller lists the vehicle again free. Our decision is about Tyrebiter’s record and accounts: it doesn’t decide the buyer’s and the seller’s legal rights against each other, which either can still pursue (for example at their state’s civil and administrative tribunal).",
  ]],
  ["m-rights", "8. Your rights when you buy", [
    "<b>From a private seller</b> (someone selling their own vehicle, not in a business), the law guarantees that they own it and can sell it, that nobody will disturb your possession of it, and that it’s free of any money owing that you weren’t told about. Other things, such as its condition, are between you and the seller and what the listing says, so look it over or have it inspected first.",
    "<b>From a business</b>, you also have the consumer guarantees from the seller: for example, that the vehicle is of acceptable quality for its age, price and description, and matches the description. A sale on Tyrebiter isn’t a “sale by auction” for the consumer guarantees, because we don’t act for the seller, so the guarantees apply in an auction here too.",
    "Every listing says whether the seller is private or a business. Licensed dealers don’t sell on Tyrebiter yet. Nothing in these terms limits a right you have under the Australian Consumer Law.",
  ]],
  ["m-inspect", "9. Looking before you buy", [
    "You can look at a vehicle by appointment: ask on the listing, we agree a time with the owner, and we give you the address for that visit only. It’s a look and a listen, with no road test. Any deal you make with the owner is between you, and anything they tell you that isn’t in the listing isn’t part of it unless they add it.",
    "Or book our mobile mechanic ({{MECHANIC_FEE}}, including GST, paid before the visit). The mechanic looks it over and runs the engine where it’s kept, with no road test and nothing taken apart, so it can’t find every fault; the report is the mechanic’s opinion on the day, and it comes to you. The owner is told what the mechanic finds, and any fault goes on the listing for every bidder. You can cancel for a full refund until 24 hours before the booked time.",
    "Check the PPSR yourself just before you pay (it’s a few dollars at ppsr.gov.au): it shows whether money is owing on the vehicle that day, and whether it has been written off or reported stolen.",
  ]],
  ["m-us", "10. What we’re responsible for", [
    "We provide our services with due care and skill, and the consumer guarantees that come with our services apply. We’re responsible for our own conduct: the checks we say we make, what we say in our own words, and looking after your information.",
    "We aren’t a party to the sale, so we aren’t responsible for what a seller says about a vehicle or its condition, or for a buyer or seller who doesn’t do what they agreed; we act on it as these terms say. Where the law allows, our liability to a business for a failure in our service is limited to supplying the service again or refunding what was paid for it. We don’t limit our liability for our negligence or for anything the law doesn’t let us limit.",
  ]],
  ["m-conduct", "11. Playing fair", [
    "List only vehicles you own and may sell (or, for a business, vehicles from your own business). A private seller can list {{PRIVATE_LIMIT}} vehicles in any 12 months: every state treats selling more as dealing, which needs a dealer’s licence, and we refuse and report anyone trading without one.",
    "Don’t list a vehicle you don’t have, copy someone else’s photos, bid on your own vehicle, use another person’s account, contact a member to scam or harass them, or use details you get through Tyrebiter for anything but the sale they’re for.",
  ]],
  ["m-privacy", "12. Your information", [
    "Our privacy policy explains what we collect and why. A listing shows the suburb where the vehicle is kept, never the owner’s name or street. After a sale, the buyer and the seller get each other’s name, mobile and email, and the buyer gets the seller’s account for paying them and, once paid, the pickup address. Use them only for that sale.",
  ]],
  ["m-general", "13. Changes, notices and the law", [
    "We may change these terms for a good reason (a change in the law, or in how Tyrebiter works). We tell members at least 14 days before a change takes effect, and a sale keeps the terms it was made under. We send notices to the email or mobile on your account.",
    "Queensland law governs these terms, without taking away the protections of your own state. If you have a problem, contact us first at {{EMAIL}} or {{PHONE}}: we reply within 2 business days.",
  ]],
];

/** What a seller agrees to when they confirm a listing (the agreement page; stored with seller_agreements). */
export const MARKET_SELLER_TERMS: Doc = [
  ["s-what", "1. What you’re agreeing to", [
    "You’re listing your vehicle on Tyrebiter’s marketplace and selling it yourself. Tyrebiter isn’t your agent and doesn’t sell it for you: it runs the auction software, checks the listing, shows it to buyers and keeps the record. The Tyrebiter marketplace terms apply too.",
  ]],
  ["s-vehicle", "2. Your vehicle", [
    "You own it, or you’re authorised to sell it by every owner (or by the company or trust that owns it). You’re selling it for yourself, not for anyone else, and you didn’t buy it to resell. A private seller can list {{PRIVATE_LIMIT}} vehicles in any 12 months; a business lists vehicles from its own business (such as a fleet or work vehicle). If you’re a licensed motor dealer, don’t list here yet.",
  ]],
  ["s-listing", "3. Your listing", [
    "What you tell us and buyers is true and complete: the faults you know about, any accident or write-off, whether money is owing on it, its registration, and anything a buyer would want to know. The photos and video are of this vehicle. We check the listing before it goes live and can ask for more, change how it’s worded (never its facts without you), or refuse it.",
    "If anything changes before it sells, tell us straight away: we correct the listing, tell the bidders and keep bidding open at least 24 hours after it.",
  ]],
  ["s-fees", "4. The listing fee", [
    "The listing fee is {{LISTING_FEE}}, including GST, paid before the listing goes live; your tax invoice is in your dashboard. It covers one listing: one auction, with Buy Now and offers if you want them. We take nothing from the price when it sells. If we don’t publish your listing, we refund the fee. If the sale falls through for a reason we accept, you list it again free; listing it again after it didn’t sell costs the fee again.",
  ]],
  ["s-sale", "5. Selling it", [
    "When bidding closes, the highest bid that meets your reserve (or any bid, if you set none) is a binding sale to that bidder at that price. Below your reserve, you have {{REFERRAL_DAYS}} business days to accept or decline the highest bid. A Buy Now price you set, or an offer you accept, is a binding sale too.",
    "You can lower or remove your reserve at any time, but not raise it once bidding has started. Don’t bid on your own vehicle or have anyone bid for you, and don’t sell it elsewhere while it’s listed: if it’s sold or damaged before bidding closes, tell us at once so we can take it down and tell the bidders.",
  ]],
  ["s-paid", "6. Getting paid and handing it over", [
    "Your buyer pays you directly, into the account you gave us, within {{PAY_DAYS}} business days. Confirm in your dashboard once the money is in your account, and hand over the vehicle, its keys and its papers only then: never on a screenshot, an email or a call saying it’s been paid. Tyrebiter never asks you to pay or refund anyone.",
    "If money is owing on it, pay it out so your buyer gets it free of it. After the handover, lodge the notice of disposal with your state’s transport department within the time it allows. Until the handover, the vehicle is your responsibility.",
  ]],
  ["s-business", "7. If you’re selling as a business", [
    "When you sell to a consumer, the consumer guarantees apply to the sale and are yours to meet. If you’re registered for GST, your price includes GST and you give the buyer your tax invoice.",
  ]],
  ["s-viewings", "8. Viewings and our mechanic", [
    "Verified members can look at the vehicle by appointment: we agree each time with you first, tell you who’s coming, and give them your address for that visit only. A member can also book our mobile mechanic, at a time we agree with you; the report goes to the member, and any fault it finds is added to your listing for every bidder.",
  ]],
  ["s-end", "9. Ending a listing", [
    "You can take your listing down before any bid is made. Once bids have been made, it stays up until bidding closes unless the vehicle is sold elsewhere, damaged or stolen (tell us at once). We can take a listing down, telling you why, if it breaks these terms or the marketplace terms. A listing that has gone live keeps its fee.",
  ]],
  ["s-privacy", "10. Your information", [
    "Your listing shows your suburb, never your name or street. We give your address only to a member whose viewing you’ve agreed, our mechanic, and your buyer once you’ve confirmed their payment; your buyer also gets your name, mobile, email and the account you gave us for their payment. Queensland law governs these terms, without taking away the protections of your own state.",
  ]],
];

/** Help, for the marketplace. */
export const MARKET_HELP: [string, string, [string, string][]][] = [
  ["h-buying", "Buying", [
    ["Are there any buyer fees?", "No. The price you bid, offer or see is what you pay the seller. We add nothing to it."],
    ["Who am I buying from?", "The owner. Tyrebiter is a marketplace: owners sell their own vehicles, and the sale is between you and them. Every listing says whether the seller is private or a business."],
    ["How do I pay?", "Straight to the seller, by bank transfer or PayID, within {{PAY_DAYS}} business days, into the account on your purchase page. It's in the seller's name. Never pay anywhere else, and never use bank details someone sends you by email, text or phone: that's how scams work."],
    ["When can I pick it up?", "Once the seller confirms your money has arrived, you get the address where it's kept. Agree a time with the seller, bring your licence, and check it's the vehicle you bought before you drive away."],
    ["Can I change my mind about a bid?", "You can withdraw it until bidding on the vehicle closes. Once it closes, the highest bid that meets the reserve is a binding sale."],
    ["What if it's below the reserve?", "Your bid goes to the seller, who has {{REFERRAL_DAYS}} business days to accept or decline it. It stays binding until they decide."],
    ["What are my rights?", "From a private seller: they own it, can sell it, and it's free of money owing you weren't told about. From a business: the consumer guarantees too, such as acceptable quality for its age, price and description. Look it over or have it inspected before you bid."],
  ]],
  ["h-selling", "Selling", [
    ["What does it cost to sell?", "A listing fee of {{LISTING_FEE}} including GST, before it goes live. Nothing comes off the price when it sells. If the sale falls through for a reason we accept, you list it again free."],
    ["How do I get paid?", "Your buyer pays you directly, into the account you gave us. Confirm in your dashboard once the money is in your account, then hand it over. Never hand it over on a screenshot or an email saying it's been paid."],
    ["How many vehicles can I sell?", "A private seller can list {{PRIVATE_LIMIT}} in any 12 months: every state treats more as dealing, which needs a licence. A business can list vehicles from its own business."],
    ["Who sees my address?", "Nobody, until you agree a viewing (that member, for that visit), our mechanic for an inspection you've agreed, or your buyer once you've confirmed their payment. Your listing shows your suburb."],
    ["What if my buyer doesn't pay?", "Tell us in your dashboard once their {{PAY_DAYS}} business days are up. We ask them for their side, and if we cancel the sale, you list it again free and they can't buy on Tyrebiter again."],
  ]],
  ["h-safety", "Staying safe", [
    ["How do I spot a scam?", "Pay only into the account on your purchase page, in the seller's name. Tyrebiter never sends bank details by email or text and never asks you to pay anyone else. Sellers: never hand over a vehicle until the money is in your account."],
    ["Do you check sellers?", "Every seller verifies their photo ID, and we check the ownership papers, the PPSR (money owing, write-offs, stolen reports) and the photos against the registration record before a listing goes live. We don't visit the vehicle, so look at it or book our mechanic."],
  ]],
];

/** The privacy policy for the marketplace (the agent model's stays in legal.ts). */
export const MARKET_PRIVACY: [string, string][] = [
  ["Who we are", "{{LEGAL_NAME}} (ABN {{ABN}}), trading as Tyrebiter. We handle personal information under the Privacy Act 1988 and the Australian Privacy Principles."],
  ["What we collect", "Your name, date of birth, address, email and mobile, a company name and ABN if you give one, and the result of your ID check. Sellers: the ownership papers, the address where the vehicle is kept, and the bank account (and PayID, if given) your buyer pays you into. Bids, offers, purchases and listings, and messages with us."],
  ["How you use the site", "To run and improve Tyrebiter we count the pages and app screens viewed, the filters used in searches (never the words you type), the type of device and the website or link that brought you. We don't use cookies to follow you around the internet, and we don't sell your information."],
  ["Why we collect it", "To verify who you are, run the auctions, check ownership and the PPSR, arrange viewings and our mechanic's inspections, connect a buyer and seller after a sale, prevent fraud, shill bidding and unlicensed trading, and meet our obligations under the law."],
  ["Who sees what", "A listing shows the suburb where a vehicle is kept, never the owner's name or street. We give the address only to a member whose viewing the owner has agreed, our mechanic for an agreed inspection, and the buyer once the seller confirms payment. After a sale, the buyer and the seller each get the other's name, mobile and email, and the buyer gets the seller's account for paying them. Our service providers (hosting, ID checks, payments for listing fees, email and text messages) handle information for us under contract. We give information to regulators or police when the law requires it, or to stop a fraud."],
  ["If an account is closed", "When an account is closed for not paying for a vehicle, or for fraud, we keep a one-way code made from the name and date of birth, mobile and email, so the same person can't open a new account to do it again."],
  ["How long we keep it", "For as long as your account is open, and afterwards as long as the law requires for sale and tax records (generally 7 years)."],
  ["Access, correction and deletion", "See and update your details in your account, or ask us for a copy of what we hold. You can delete your account yourself once nothing is in progress."],
  ["Marketing", "We only send marketing if you opt in, and every marketing message has a one-click unsubscribe."],
  ["Complaints", "Contact our privacy officer at {{EMAIL}}. If you're not satisfied, you can contact the Office of the Australian Information Commissioner (OAIC)."],
];

/** fillLegal, plus the marketplace's own values: the listing fee and the private seller limit. */
export function marketLegal<T>(content: T, settings: Settings, opts: { text?: boolean } = {}): T {
  const filled = fillLegal(content, settings as Parameters<typeof fillLegal>[1], opts);
  const sel = settings.selling as SellingSettings;
  const values: Record<string, string> = {
    LISTING_FEE: `$${listingFee(sel).toLocaleString("en-AU")}`,
    PRIVATE_LIMIT: String(privateLimit(sel)),
  };
  return JSON.parse(JSON.stringify(filled).replace(/\{\{(LISTING_FEE|PRIVATE_LIMIT)\}\}/g, (_m, k: string) => values[k]));
}
