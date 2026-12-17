// The marketplace's legal copy (Tyrebiter, migrations 44 to 52; every position is in docs/legal-basis.md sections 25
// to 27). Shown
// instead of the agent model's Terms of Sale and Seller Agency Agreement (src/content/legal.ts) when settings
// selling.model is 'platform'. Same shapes as legal.ts, filled by marketLegal() (fillLegal plus the marketplace's own
// values). tests/unit/legal.test.mjs checks the numbering, the tokens and the protections that must stay.
// Never write "no warranty" or "non-refundable"; consumer-rights lines on listings come from consumerRights().
import { fillLegal, type LegalSite } from "./legal.ts";
import { listingFee, privateLimit, type SellingSettings } from "../lib/marketplace.ts";
import { extrasText, freeRelistDays, packagePrice, pricesText } from "../lib/listingPlans.ts";
import { storePrice, storeSetup } from "../lib/stores.ts";
import { balanceRules, type BalanceSettings } from "../lib/balance.ts";

type Settings = Record<string, Record<string, unknown> | undefined>;
export type Doc = [string, string, string[]][];

export const MARKET_TERMS_VERSION = "2026-12-17";
export const MARKET_TERMS_VERSION_LABEL = "Version 17 December 2026";
export const MARKET_SELLER_TERMS_VERSION_LABEL = "Version 17 December 2026";
export const MARKET_WEBSITE_TERMS_VERSION_LABEL = "Version 18 December 2026";

/** Everyone who buys or sells on Tyrebiter: what we do, what we don’t, the balance, and how a sale between members works. */
export const MARKET_TERMS: Doc = [
  ["m-about", "1. Who we are and what we do", [
    "Tyrebiter is run by {{LEGAL_NAME}} (ABN {{ABN}}), a Queensland company. We run a marketplace where members sell their own vehicles, boats, aircraft, parts and accessories to the members who bid on them or buy them. We provide the website and app, keep the record of each sale, run the Tyrebiter balance members use to pay our fees, and help when something goes wrong.",
    "<b>We don’t sell or buy anything listed, and we don’t act for the seller or the buyer.</b> We aren’t a motor dealer or an auctioneer: the seller sells, the buyer buys, and the contract for the item is between them. Nobody at Tyrebiter negotiates a price for either side.",
    "These terms apply to everyone who uses Tyrebiter to buy or sell. Sellers also agree to the seller terms when they list, and a business with a store agrees to the store terms in them. Using the website and app is covered by the website terms. Nothing in any of them takes away a right you have under the Australian Consumer Law or the law of your state.",
  ]],
  ["m-account", "2. Your account, and getting authenticated", [
    "You must be 18 or over. Anyone can browse, and with a free account you can keep a watchlist and save searches. To bid, buy, make an offer, ask a seller a question or list, you check your mobile and get authenticated by topping up your Tyrebiter balance with at least {{MIN_TOPUP}} (section 3). It’s how we know a real person, with a card or bank account in their name, is behind every bid and listing, and authenticated members are marked as authenticated. Use your own name and keep your details up to date. One account each; keep your password and sign-in codes to yourself.",
    "Your member name is the name others see on your listings, your profile and your feedback. It doesn’t have to be your real name. It can’t be a phone number, look like our own team, or mislead anyone, and you can change it once every 30 days.",
    "We can suspend or close an account, telling you why, if it’s used for fraud, to mislead, to bid without meaning to pay, to trade in vehicles without a dealer’s licence, or in serious or repeated breach of these terms. You can close your account yourself once nothing is in progress.",
  ]],
  ["m-balance", "3. Your Tyrebiter balance", [
    "Your balance is money you pay us in advance for our own fees: listing fees, promotions, success fees and a store’s fees. <b>It never pays another member</b>, and nobody can pay you through it: you pay a seller directly (section 7). It isn’t a bank account or a deposit, it earns no interest, and it isn’t a way to store or send money.",
    "You top up by card, PayID or bank transfer, at least {{MIN_TOPUP}} at a time. We add a top-up fee of {{TOPUP_FEE}}, the same whichever way you pay, for the cost of taking payments and keeping the balance, and you see it before you pay. A card top-up is on your balance straight away; PayID or a bank transfer once it reaches us and we match its reference.",
    "Fees come off your balance when they’re due: a listing fee when you list, a success fee when an item that carries one sells (section 6). If a success fee takes your balance below zero, top up to clear it before you list again; what you owe is a debt we can ask you to pay. When we refund a fee, it goes back on your balance.",
    "You can take what’s left back to a bank account in your name at any time, less a {{CASHOUT_FEE}} fee; we usually pay it the next business day. When an account is closed, we pay what’s left the same way. We can hold a withdrawal while we look into a fraud or a disputed top-up, telling you why.",
  ]],
  ["m-listings", "4. Listings", [
    "The seller writes the listing and answers for it: the description, the photos and video, the faults they know about, whether it’s registered, and whether money is owing on it. A seller who misleads a buyer is responsible to the buyer for it.",
    "Listings go live as soon as the seller lists them: we don’t check them first. Anyone can report a listing, and we take down one that breaks these terms, telling the seller why. Before you bid, ask the seller anything through the listing’s questions: the seller’s answers show on the listing for everyone, and form part of what the seller tells you about it.",
    "Until the first bid, the seller can change their own listing, except its category, its state and when it closes. Once there’s a bid, its details stay as bidders saw them: the seller can lower the reserve, change the photos and answer questions, and we correct anything else. Either way, if a key fact changes (the kilometres, a fault, the registration, where it is), the change is shown on the listing, everyone who has bid or is watching is told, and bidding stays open at least 24 hours after it.",
    "Sellers can pay for how a listing is shown. In our default order, “Featured first”, listings on Premium come first and those on Standard next, and every Premium listing is marked “Featured”. That’s paid placement, not our recommendation: choose “Closing soonest”, or any other order, to see every listing alike.",
  ]],
  ["m-sale", "5. How an item sells", [
    "Each listing is its own online auction. The seller chooses how long it runs (2 to 30 days after it goes live) and the time it closes; the listing shows the close in the time where the item is. A bid in the last {{EXTEND}} minutes moves the close {{EXTEND}} minutes later, every time, so nobody wins by bidding in the last second.",
    "A bid is an offer to the seller to buy at that price. You can withdraw your bid until bidding closes (a withdrawal in the last {{EXTEND}} minutes extends the close, like a bid). When bidding closes, the highest bid that meets the reserve (or any bid, if there’s no reserve) makes a binding contract between the seller and that bidder.",
    "If bidding ends below the reserve, the highest bid goes to the seller, who has {{REFERRAL_DAYS}} business days to accept or decline it; the bid stays binding until they decide. If the seller declines it (or doesn’t answer in time), or nobody bids on a listing with a reserve, members can make offers for {{OFFER_DAYS}} business days, and a seller who accepts one has sold it. Where the seller has set a Buy Now price, using it buys the item straight away at that price.",
    "The seller can’t bid on their own listing, or have anyone bid for them. A member who bids or buys without meaning to pay, or bids to push the price up for the seller, is banned.",
  ]],
  ["m-fees", "6. Prices and fees", [
    "<b>Buyers pay no fees.</b> The price you bid, offer or see is the price you pay the seller: we add nothing to it. Shipping, if you choose it, is the seller’s price on the listing. If the seller is a business registered for GST, the price includes the GST, and the seller gives you their tax invoice.",
    "Vehicles, boats and aircraft: the seller pays to list, from {{LISTING_FROM}} including GST, and nothing comes off the price when it sells. Car parts and car stereos are free to list, and the seller pays a success fee of {{SUCCESS_RATE}} of the price, at most {{SUCCESS_CAP}}, when one sells; we refund it if the sale is cancelled. The seller terms set out the packages and extras. A listing that doesn’t sell goes up again free within {{FREE_RELIST_DAYS}} days of first going live, and so does one whose sale falls through for a reason we accept (section 8).",
    "A business can pay by the month for a store page ({{STORE_PRICE}} a month and {{STORE_SETUP}} once to set it up, including GST): section 14. The balance has its own top-up and withdrawal fees (section 3).",
  ]],
  ["m-pay", "7. Paying the seller, and pick-up or shipping", [
    "The buyer pays the seller the full price (and the shipping, if they chose it) directly, within {{PAY_DAYS}} business days, in a way the listing offers: into the account shown on the buyer’s purchase page in Tyrebiter (the account the seller gave us, in the seller’s name), by PayID, in cash at pick-up, or another way the listing describes. The money never comes to us. <b>Never pay anywhere else.</b> Tyrebiter never sends bank details by email, text or phone, and never asks a buyer to pay anyone but the seller: if someone does, it’s a scam, so don’t pay, and tell us.",
    "When the money is in the seller’s account, the seller confirms it in Tyrebiter. For a pick-up, the buyer then gets the address and they agree a time (for cash at pick-up, they arrange it between them); for shipping, the seller sends it as the listing says. The seller hands over or sends the item, its keys and its papers only once they’ve been paid (never on a screenshot, an email or a call saying it’s been paid). Unless they agree otherwise, the item stays at the seller’s risk until it’s handed over or delivered.",
    "If it’s registered, each does their part of the transfer in time: the seller lodges the notice of disposal, and the buyer transfers the registration into their name (or, if it’s sold unregistered, registers it before it’s used on a road). If money was owing on it, the seller pays it out so the buyer gets it free of it.",
  ]],
  ["m-fallthrough", "8. If a sale falls through", [
    "If the buyer doesn’t pay on time, pulls out, or can’t be reached, the seller tells us in their dashboard. We tell the buyer, who has 2 business days to give us their side (for a payment, the receipt from their bank). We then decide, on what we’ve seen, whether to cancel the sale on Tyrebiter.",
    "If we cancel it because the buyer didn’t pay or pulled out without a lawful reason, the buyer’s account is closed and the seller lists the item again free (and gets back any success fee). Our decision is about Tyrebiter’s record and accounts: it doesn’t decide the buyer’s and the seller’s legal rights against each other, which either can still pursue (for example at their state’s civil and administrative tribunal).",
  ]],
  ["m-rights", "9. Your rights when you buy", [
    "<b>From a private seller</b> (someone selling their own things, not in a business), the law guarantees that they own it and can sell it, that nobody will disturb your possession of it, and that it’s free of any money owing that you weren’t told about. Other things, such as its condition, are between you and the seller and what the listing and its answers say, so ask, and look it over or have it inspected first.",
    "<b>From a business</b>, you also have the consumer guarantees from the seller: for example, that the item is of acceptable quality for its age, price and description, and matches the description. A sale on Tyrebiter isn’t a “sale by auction” for the consumer guarantees, because we don’t act for the seller, so the guarantees apply in an auction here too.",
    "<b>From a licensed motor dealer</b>, you also have everything the dealer’s licence brings in its state, such as a statutory warranty or a cooling-off period where that state’s law gives one: the dealer tells you about them and meets them. We show a dealer’s licence beside its listings once we’ve checked it on the state’s register.",
    "Every listing says whether the seller is private or a business. Nothing in these terms limits a right you have under the Australian Consumer Law.",
  ]],
  ["m-inspect", "10. Looking before you buy", [
    "Ask the seller, through the listing’s questions, whether you can see it, and agree a time with them. Take someone with you, meet in daylight, and look it over properly. Any deal you make with the seller outside Tyrebiter is between you, and anything they tell you that isn’t in the listing or its answers isn’t part of it unless they add it.",
    "For a vehicle, boat or aircraft, check the PPSR yourself just before you pay (it’s a few dollars at ppsr.gov.au): it shows whether money is owing on it that day, and whether it has been written off or reported stolen.",
  ]],
  ["m-us", "11. What we’re responsible for", [
    "We provide our services with due care and skill, and the consumer guarantees that come with our services apply. We’re responsible for our own conduct: what we say in our own words, your balance, and looking after your information.",
    "We aren’t a party to the sale, so we aren’t responsible for what a seller says about an item or its condition, or for a buyer or seller who doesn’t do what they agreed; we act on it as these terms say. Where the law allows, our liability to a business for a failure in our service is limited to supplying the service again or refunding what was paid for it. We don’t limit our liability for our negligence or for anything the law doesn’t let us limit.",
  ]],
  ["m-conduct", "12. Playing fair", [
    "List only what you own and may sell (or, for a business, what belongs to your business). A private seller can list {{PRIVATE_LIMIT}} vehicles in any 12 months: every state treats selling more as dealing, which needs a dealer’s licence, and we refuse and report anyone trading without one.",
    "Don’t list something you don’t have, copy someone else’s photos, bid on your own listing, use another person’s account, swap contact details in questions to trade off Tyrebiter, contact a member to scam or harass them, or use details you get through Tyrebiter for anything but the sale they’re for. Don’t use feedback, or the threat of it, to get something out of anyone.",
  ]],
  ["m-feedback", "13. Feedback", [
    "After a sale, the buyer and the seller can each leave the other feedback once: positive, neutral or negative, with a few words about the trade. It goes on the other person’s profile and beside their listings, with your member name (a buyer’s is shown only in part). You can change your own feedback for 30 days after you leave it, and leave it up to 60 days after the sale. The person it’s about can reply once.",
    "Feedback must be about that trade (how the item matched its listing, the payment, the pick-up or shipping, and how you were treated), honest, and free of phone numbers, emails, addresses, websites and other personal details. Nothing abusive, threatening, obscene or discriminatory, and never used to pressure someone.",
    "<b>We don’t take feedback down because it’s negative.</b> We take it down when it breaks these rules, or when a court or tribunal tells us to, and we tell both people why. The person feedback is about can report it from their sale page: we look at every report and decide within 7 days.",
  ]],
  ["m-stores", "14. Stores", [
    "A business can have a store page on Tyrebiter: its name, logo and colours, what it says about itself, its contact details and every listing it has live. What a store says is the business’s own, and the business answers for it. A store changes nothing about how buying works: you bid or buy on the listing, the business is the seller, and you pay it directly.",
    "We show a store’s motor dealer licence only once we’ve checked it on the state’s register. A store isn’t our recommendation of the business.",
  ]],
  ["m-privacy", "15. Your information", [
    "Our privacy policy explains what we collect and why. A listing shows the suburb where the item is and the seller’s member name (or their store), never the seller’s real name or street. Your profile shows your member name, when you joined, whether you’re authenticated, your feedback and what you have for sale. After a sale, the buyer and the seller get each other’s name, mobile and email, and the buyer gets the seller’s account for paying them and, for a pick-up, the address once paid. Use them only for that sale.",
  ]],
  ["m-general", "16. Changes, notices, complaints and the law", [
    "We may change these terms for a good reason (a change in the law, or in how Tyrebiter works). We tell members at least 14 days before a change takes effect, and a sale keeps the terms it was made under. We send notices to the email or mobile on your account.",
    "Queensland law governs these terms, without taking away the protections of your own state. If you have a problem or a complaint, contact us first at {{EMAIL}} or {{PHONE}}: we reply within 2 business days.",
  ]],
];

/** What a seller agrees to when they list (List an item; stored with seller_agreements). */
export const MARKET_SELLER_TERMS: Doc = [
  ["s-what", "1. What you’re agreeing to", [
    "You’re listing something you own on Tyrebiter’s marketplace and selling it yourself. Tyrebiter isn’t your agent and doesn’t sell it for you: it runs the auction software, shows your listing to buyers and keeps the record. The Tyrebiter marketplace terms apply too.",
  ]],
  ["s-vehicle", "2. What you’re selling", [
    "You own it, or you’re authorised to sell it by every owner (or by the company or trust that owns it). You’re selling it for yourself, not for anyone else. A private seller can list {{PRIVATE_LIMIT}} vehicles in any 12 months and didn’t buy them to resell. A business lists things from its own business or, as a licensed motor dealer, its own stock.",
    "If you’re a licensed motor dealer, you meet every duty your licence brings on each sale: a statutory warranty, a cooling-off period and the notices that go with them where your state’s law requires them, and your licence number in your listing where your state requires it in an advertisement. You don’t sell for anyone else here.",
  ]],
  ["s-listing", "3. Your listing", [
    "What you tell buyers is true and complete: the faults you know about, any accident or write-off, whether money is owing on it, its registration, and anything a buyer would want to know. The photos and video are of this item. Your listing goes live as soon as you list it, without our checking it first, so get it right: we take down a listing that breaks these terms, telling you why. No phone numbers, emails or websites in your listing, subtitle or answers.",
    "Until the first bid, you can change your listing yourself, except its category, its state and when it closes (and once it’s been live 7 days, a vehicle’s make, model, year and kind). Once there’s a bid, its details stay as bidders saw them: you can lower the reserve, change the photos and answer questions, and if anything else changes before it sells, tell us straight away and we correct the listing. Either way, a change to a key fact is shown on the listing, everyone watching or bidding is told, and bidding stays open at least 24 hours after it.",
  ]],
  ["s-fees", "4. Fees", [
    "Vehicles, boats and aircraft: you choose a package, and any extras, before your listing goes live, and pay from your Tyrebiter balance or by card; the prices include GST, and your tax invoice is in your dashboard. The packages are {{LISTING_PRICES}}. Basic is shown in search results with up to 10 photos and videos; Standard comes above Basic in our default order, with up to 20 and a subtitle; Premium comes first, marked “Featured”, with up to 20, a subtitle, a highlighted card and a spot on the home page. The extras are {{LISTING_EXTRAS}}.",
    "Car parts and car stereos are free to list (promoting them costs a little). When one sells, a success fee of {{SUCCESS_RATE}} of the price, at most {{SUCCESS_CAP}}, comes off your balance; if the sale is cancelled, we refund it.",
    "Packages and extras change where and how your listing is shown. They don’t change what buyers pay, and we don’t promise any number of views, bids or a sale. You can promote a live listing later and pay only the difference; a listing is never moved down to a cheaper package. Raising the reserve (or, with no reserve, the Buy Now price) of a live listing into a higher price band costs the difference too, from your balance, once you’ve agreed to it; lowering it refunds nothing.",
    "We take nothing from a vehicle’s price when it sells. If it doesn’t sell, you list it again free within {{FREE_RELIST_DAYS}} days of when it first went live (after that, you pay again), and if a sale falls through for a reason we accept, you list it again free.",
  ]],
  ["s-sale", "5. Selling it", [
    "You choose how long your auction runs (2 to 30 days after it goes live) and the time it closes, on the clock where the item is. Once it’s live, the close stays, except that a late bid extends it. When bidding closes, the highest bid that meets your reserve (or any bid, if you set none) is a binding sale to that bidder at that price. Below your reserve, you have {{REFERRAL_DAYS}} business days to accept or decline the highest bid. A Buy Now price you set, or an offer you accept, is a binding sale too.",
    "You can lower or remove your reserve at any time, but not raise it once bidding has started. Don’t bid on your own listing or have anyone bid for you, and don’t sell it elsewhere while it’s listed: if it’s sold or damaged before bidding closes, tell us at once so we can take it down and tell the bidders.",
  ]],
  ["s-paid", "6. Getting paid, and handing it over or sending it", [
    "Your buyer pays you directly, in a way your listing offers, within {{PAY_DAYS}} business days. Confirm in your dashboard once the money is in your account, and hand over or send the item, its keys and its papers only then: never on a screenshot, an email or a call saying it’s been paid. If you offered shipping, pack it properly and send it as your listing says. Tyrebiter never asks you to pay or refund anyone.",
    "If money is owing on it, pay it out so your buyer gets it free of it. After the handover of a registered vehicle, lodge the notice of disposal with your state’s transport department within the time it allows. Until it’s handed over or delivered, it’s your responsibility.",
  ]],
  ["s-business", "7. If you’re selling as a business", [
    "When you sell to a consumer, the consumer guarantees apply to the sale and are yours to meet. If you’re registered for GST, your price includes GST and you give the buyer your tax invoice.",
  ]],
  ["s-viewings", "8. Questions and viewings", [
    "Buyers ask you questions through your listing. Answer through Tyrebiter, honestly: your answer shows on the listing for everyone. If a buyer wants to see it, you decide whether and when, and you never have to give your address to anyone you haven’t agreed to meet. Don’t use questions to arrange a sale off Tyrebiter.",
  ]],
  ["s-end", "9. Ending a listing", [
    "You can take your listing down before any bid is made. Once bids have been made, it stays up until bidding closes unless the item is sold elsewhere, damaged or stolen (tell us at once). We can take a listing down, telling you why, if it breaks these terms or the marketplace terms. A listing that has gone live keeps its fee.",
  ]],
  ["s-feedback", "10. Feedback", [
    "After a sale your buyer can leave you feedback, and you can leave them feedback, under the marketplace terms (section 13): about the trade, honest, and free of personal details. You can reply once to feedback about you, and report it if it breaks the rules.",
  ]],
  ["s-store", "11. Stores (for businesses)", [
    "A business can have a store page for {{STORE_PRICE}} a month and a one-off setup fee of {{STORE_SETUP}}, including GST, paid by card and renewing each month; your tax invoice for each month is on your store page. Your listings still pay to list. You can stop paying any time: the store stays up until the end of the month you’ve paid for.",
    "What you put in your store (your name, logo, banner, words, phone number and website) is yours, must be true and must be yours to use, and the law on advertising applies to it as it does to any business. We can take it down, telling you why, if it breaks these terms or misleads; if we close a store for no fault of yours, we refund any whole month you’ve paid for and not had. We tell you at least 30 days before the store price changes, and you can stop before it does.",
    "We show your motor dealer licence once we’ve checked it on your state’s register, and check it again if you change it.",
  ]],
  ["s-privacy", "12. Your information", [
    "Your listing shows your suburb and your member name (or your store), never your real name or street. Your buyer gets your name, mobile and email after the sale, the account you gave us for their payment and, for a pick-up, your address once you’ve confirmed their payment. Queensland law governs these terms, without taking away the protections of your own state.",
  ]],
];

/** Help, for the marketplace. */
export const MARKET_HELP: [string, string, [string, string][]][] = [
  ["h-buying", "Buying", [
    ["Are there any buyer fees?", "No. The price you bid, offer or see is what you pay the seller. We add nothing to it. Shipping, if you choose it, is the seller's price on the listing."],
    ["Why do I need to be authenticated?", "To bid, buy, make an offer or ask a question, top up your Tyrebiter balance with {{MIN_TOPUP}} or more, once. It's how we know there's a real person with a card or bank account in their name behind every bid. The money stays yours: spend it on listing fees, or take it back."],
    ["Who am I buying from?", "The owner. Tyrebiter is a marketplace: members sell their own things, and the sale is between you and them. Every listing says whether the seller is private or a business."],
    ["How do I pay?", "Straight to the seller, within {{PAY_DAYS}} business days, in a way the listing offers: bank transfer or PayID into the account on your purchase page (it's in the seller's name), or cash at pick-up. Never pay anywhere else, and never use bank details someone sends you by email, text or phone: that's how scams work."],
    ["How do I get it?", "The listing says: pick-up, shipping at the seller's price, or both. For a pick-up, you get the address once the seller confirms your money has arrived; agree a time with them and check it's what you bought before you leave."],
    ["How long does an auction run?", "As long as the seller chose, from 2 to 30 days, closing at the time on the listing (in the time where the item is). A bid in the last {{EXTEND}} minutes pushes the close back {{EXTEND}} minutes, so nobody is sniped."],
    ["What does Featured mean?", "The seller paid for Premium, so their listing comes first in our default order, “Featured first”. It's not our recommendation. Choose “Closing soonest” or another order to see every listing alike."],
    ["Can I change my mind about a bid?", "You can withdraw it until bidding closes. Once it closes, the highest bid that meets the reserve is a binding sale."],
    ["What if it's below the reserve?", "Your bid goes to the seller, who has {{REFERRAL_DAYS}} business days to accept or decline it. It stays binding until they decide."],
    ["What are my rights?", "From a private seller: they own it, can sell it, and it's free of money owing you weren't told about. From a business: the consumer guarantees too, such as acceptable quality for its age, price and description. Ask questions, and look it over before you bid."],
  ]],
  ["h-balance", "Your balance", [
    ["What is the Tyrebiter balance?", "Money you pay us in advance for our own fees: listing fees, promotions and success fees. It never pays another member, and earns no interest."],
    ["How much does a top-up cost?", "A top-up fee of {{TOPUP_FEE}} is added, the same whether you pay by card, PayID or bank transfer, and you see it before you pay. Top up {{MIN_TOPUP}} or more."],
    ["Can I get a tax invoice for my fees?", "Yes. Each listing fee and promotion has its own tax invoice in your seller dashboard, and each month of a store has one on your store page. Your top-up, cash-out and success fees are on a GST receipt for each month, on your balance page once the month has ended."],
    ["Can I get my money back?", "Yes. Take what's left back to a bank account in your name any time, less a {{CASHOUT_FEE}} fee. We usually pay it the next business day."],
  ]],
  ["h-selling", "Selling", [
    ["What does it cost to sell?", "Vehicles, boats and aircraft from {{LISTING_FROM}} including GST, paid when you list, depending on the package and its price: {{LISTING_PRICES}}. Extras: {{LISTING_EXTRAS}}. Nothing comes off the price when it sells. Car parts and stereos are free to list, with a success fee of {{SUCCESS_RATE}} (at most {{SUCCESS_CAP}}) when they sell."],
    ["What do the packages do?", "They change where and how your listing is shown: Standard comes above Basic in our default order with up to 20 photos and a subtitle; Premium comes first, marked Featured, with a highlighted card and a spot on the home page too. They don't change what buyers pay, and we don't promise a number of views or bids. You can promote a live listing later and pay only the difference."],
    ["How long does my auction run?", "You choose: 2 to 30 days after it goes live, closing at the hour you pick."],
    ["When does it go live?", "As soon as you list it. We don't check listings first, so describe it honestly, including its faults."],
    ["Can I change my listing once it's live?", "Yes, until the first bid: open it from My listings and choose Edit listing. Its category, its state and when it closes stay as they are, and after 7 days a vehicle's make, model, year and kind do too. A Buy Now price can be changed or taken off, but not added. Changes to its details show on the listing and go to everyone watching it, and with less than a day to go it stays open 24 hours after a change. Raising the reserve into a higher price band costs the difference to list. Once there's a bid, you can still lower the reserve, change the photos and answer questions: tell us if anything else needs correcting."],
    ["What if it doesn't sell?", "List it again free within {{FREE_RELIST_DAYS}} days of when it first went live, from My listings. You can lower the reserve if you like."],
    ["How do I get paid?", "Your buyer pays you directly, in a way your listing offers. Confirm in My listings once the money is in your account, then hand it over or send it. Never on a screenshot or an email saying it's been paid."],
    ["How many vehicles can I sell?", "A private seller can list {{PRIVATE_LIMIT}} in any 12 months: every state treats more as dealing, which needs a licence. A business can list what belongs to its own business. Parts and stereos don't count."],
    ["Who sees my address?", "Only your buyer, for a pick-up, once you've confirmed their payment. Your listing shows your suburb."],
    ["What if my buyer doesn't pay?", "Tell us in My listings once their {{PAY_DAYS}} business days are up. We ask them for their side, and if we cancel the sale, you list it again free and they can't buy on Tyrebiter again."],
  ]],
  ["h-alerts", "Watchlist and alerts", [
    ["How do watchlist reminders work?", "Tap the heart on anything to watch it, then choose when we remind you: 24, 12 or 1 hour before it closes, or not at all. With 12 or 24 hours, we remind you again in its last hour. Tap “Always use this” to keep your choice for the next things you watch, or set it in your notification settings. Anything you bid on is added to your watchlist."],
    ["What are favourite sellers?", "Save a seller from About the seller on one of their listings, or from their profile, and we tell you when they list something new: at most once a day for each seller. They aren't told who saved them. See and remove them on your watchlist."],
    ["How do alerts reach me?", "By push on the Tyrebiter app and by email, never by text: outbid, watchlist reminders, questions, saved search matches, favourite sellers and price drops. Choose which way for each in your notification settings. Messages about what you've bought or sold always go out. Alerts are fast but not guaranteed, so keep an eye on anything you really want."],
  ]],
  ["h-feedback", "Feedback", [
    ["How does feedback work?", "After a sale, the buyer and the seller can each leave the other feedback once: positive, neutral or negative, with a few words about the trade. It shows on their profile and beside their listings. You can change yours for 30 days, and leave it up to 60 days after the sale. The person it's about can reply once."],
    ["Will you take down bad feedback?", "Not because it's negative. We take feedback down when it breaks the rules (personal or contact details, abuse, threats, discrimination, nothing to do with the trade, used to pressure someone), or when a court or tribunal tells us to. Report it from your sale page: we decide within 7 days and tell you what we decided."],
    ["What's a member name?", "The name others see on your listings, profile and feedback. It doesn't have to be your real name. Set it on your account page; you can change it once every 30 days."],
  ]],
  ["h-stores", "Stores", [
    ["What's a store?", "A business's own page on Tyrebiter, with its name, logo and colours, its contact details and every listing it has live. Buying from a store works the same: you bid or buy on the listing, and pay the business directly."],
    ["How much is a store?", "{{STORE_PRICE}} a month and {{STORE_SETUP}} once to set it up, including GST, by card, and each listing still pays to list. Stop any time: your store stays up until the end of the month you've paid for. Open one from Your store in your account."],
    ["Can a licensed dealer have a store?", "Yes. You meet your dealer duties on each sale (warranty, cooling-off and notices where your state requires them), and we show your licence once we've checked it on your state's register."],
  ]],
  ["h-scams", "Trading safely", [
    ["How do I spot a scam?", "Pay only in a way the listing offers, into the account on your purchase page, in the seller's name. Tyrebiter never sends bank details by email or text and never asks you to pay anyone else. Sellers: never hand over or send anything until the money is in your account, and never refund an overpayment."],
    ["Do you check sellers?", "Every member who bids or sells is authenticated with a top-up from a card or bank account, and has checked their mobile. We don't check listings or look at the item, so ask questions, look at it if you can, and check the PPSR for a vehicle before you pay."],
  ]],
];

/** Using the website and app, for the marketplace (the agent model's are WEBSITE_TERMS in legal.ts): the same protections
 *  (register section 10), in what the marketplace does. Register section 27. */
export const MARKET_WEBSITE_TERMS: Doc = [
  ["w-about", "1. About these terms", [
    "These terms cover using {{DOMAIN}} and the Tyrebiter app. They’re between you and {{LEGAL_NAME}} (ABN {{ABN}}) (“Tyrebiter”, “we”).",
    "Buying and selling on Tyrebiter is covered by our <a class=\"blue\" href=\"/terms\">marketplace terms</a>, and listing by the <a class=\"blue\" href=\"/seller-agreement\">seller terms</a>. If these terms and those conflict about a sale, those apply.",
    "Nothing in these terms excludes, restricts or changes any right you have under the Australian Consumer Law that can’t lawfully be excluded.",
  ]],
  ["w-account", "2. Your account", [
    "You must be 18 or over to create an account. One account per person: you can add your business details to it, but don’t open a second account or let someone else use yours.",
    "Give us true, current details and keep them up to date. Before you bid, buy, ask a question or list, you check your mobile and get authenticated by topping up your Tyrebiter balance (the marketplace terms, section 2). We check that top-ups come from you, and we may ask for more if something doesn’t match.",
    "Keep your password and sign-in codes private. Tell us straight away on {{PHONE}} if you think someone else has used your account. You’re responsible for what happens on your account until you tell us, unless it happened because of a failure in our security.",
  ]],
  ["w-use", "3. Using the website and app fairly", [
    "Don’t: copy or scrape listings, photos or prices with software, bots or scripts (personal use, like sharing a listing link, is fine); bid with automated tools or for anyone else; interfere with a listing, the website or other people’s accounts; give false information or pretend to be someone else; or upload anything unlawful, offensive or that isn’t yours to share.",
    "Don’t use details you get through Tyrebiter (such as a member’s name, mobile or email after a sale, or the address for a pick-up) for anything other than the sale they were given for, and don’t pass them on. Don’t put phone numbers, emails or websites in listings, questions or answers, or use them to arrange a sale off Tyrebiter.",
    "Questions, answers, reports and anything else you send must be honest and about the item or the sale. We may take down a question or answer that breaks these terms, or remove personal details from it.",
  ]],
  ["w-content", "4. Content and intellectual property", [
    "The website and the app belong to Tyrebiter. A listing’s words, photos and videos belong to the seller who made them (or the people credited), who let us use them to show and promote the listing and its sale, and to show past results. You can view and share listings for personal use, but you can’t copy them to another website or listing.",
    "If you send us anything else (a report, a document, a message), you keep ownership of it, and you let us use it to run Tyrebiter and deal with what it’s about.",
  ]],
  ["w-info", "5. Information on the website", [
    "Sellers write their own listings and answer for them. We don’t check a listing before it goes live, and what a listing or a seller’s answer says is the seller’s, not ours (the marketplace terms, sections 4 and 11). If a listing looks wrong to you, report it from the listing.",
    "Finance, insurance, inspection, transport and warranty providers shown on Tyrebiter are independent businesses. Their products have their own terms, and they’re responsible for them. We don’t recommend a provider or give financial advice, and we may receive a fee if you deal with one (shown on each page). Repayment calculators are a guide only.",
    "Ads on Tyrebiter are marked “Advertisement”. They’re from other businesses, who are responsible for what their ads say and for what they sell you, and showing one isn’t a recommendation from us. We check each ad before it runs; if one looks wrong to you, tell us and we’ll look into it.",
  ]],
  ["w-availability", "6. Availability and changes to the service", [
    "We work to keep Tyrebiter running, but we can’t promise it will always be available or free of errors. We may pause it for maintenance, preferably outside busy times.",
    "Alerts by email and app notification are sent as quickly as we can, but they can be delayed or not arrive. Don’t rely on them alone for listings that matter to you.",
  ]],
  ["w-suspend", "7. Suspending or closing an account", [
    "You can close your account at any time, in your account settings or the app, once nothing is in progress (such as a live bid or listing, or a sale not yet finished). What’s left on your balance is paid back to you (the marketplace terms, section 3).",
    "We may suspend or close your account, or limit what you can do (for example stop you bidding or listing), only if: you seriously or repeatedly break these terms or the marketplace terms; you don’t pay for something you won or bought, or pull out of a sale without a lawful reason; you trade in vehicles without a dealer’s licence; we reasonably suspect fraud, identity misuse or shill bidding; it’s reasonably needed to protect other members or the security of Tyrebiter; or the law requires it.",
    "If we close your account because you didn’t pay for something you won or bought, you can’t open another one. We’ll tell you why, unless the law or a police request stops us, and you can ask us to review the decision through our complaints process. Closing an account doesn’t cancel a sale already made, or anything you or we already owe.",
  ]],
  ["w-liability", "8. Liability", [
    "We’re responsible for loss caused by our own negligence, fraud or breach of these terms. We aren’t responsible for indirect loss that wasn’t reasonably foreseeable, for loss caused by your own device, connection or security, or for events outside our reasonable control.",
    "You’ll pay us back for loss we reasonably suffer because you broke section 3, except to the extent we caused it.",
    "Where the law lets us limit our liability for a service, it’s limited to supplying the service again or paying the cost of having it supplied again.",
  ]],
  ["w-privacy", "9. Privacy and messages", [
    "We handle your personal information under our <a class=\"blue\" href=\"/privacy\">privacy policy</a>. We send the account and sale messages you need, by email and app notification (never by text, apart from the code that checks your mobile), and marketing only if you opt in. Every marketing message has a one-click unsubscribe.",
  ]],
  ["w-general", "10. Changes, complaints and the law", [
    "We may update these terms. We’ll give you at least 14 days’ notice of a change that’s not in your favour, by email or in the app, and you can close your account before it starts if you don’t accept it. A change never applies to a sale already made.",
    "Complaints: contact us on {{PHONE}} or {{EMAIL}}. We acknowledge within 1 business day and aim to resolve within 10 business days, with a review by a manager if you ask. You can also contact your state’s fair trading or consumer affairs agency.",
    "These terms are governed by the laws of Queensland, Australia, and nothing here stops you using a tribunal or court in your own state where the law allows. If part of them can’t be enforced, it’s read down or left out and the rest still applies.",
    "This version: 18 December 2026.",
  ]],
];

/** The privacy policy for the marketplace (the agent model's stays in legal.ts). */
export const MARKET_PRIVACY: [string, string][] = [
  ["Who we are", "{{LEGAL_NAME}} (ABN {{ABN}}), trading as Tyrebiter. We handle personal information under the Privacy Act 1988 and the Australian Privacy Principles."],
  ["What we collect", "Your name, date of birth, address, email and mobile, a company name and ABN if you give one, your top-ups, balance and withdrawals (with the bank account you ask us to pay), and the questions you ask and answer. Sellers: the address where an item is, and the bank account (and PayID, if given) your buyer pays you into. Bids, offers, purchases and listings, the listings you watch (and when to remind you), the searches and the sellers you save, and messages with us. If you open a store: what you put on it, your motor dealer licence if you give one, and the result of the check of your ID (our ID check provider sees your licence or passport; we keep the result, not a copy). We don't see or keep your card number: card payments are taken by our payment provider."],
  ["How you use the site", "To run and improve Tyrebiter we count the pages and app screens viewed, the filters used in searches (never the words you type), the type of device and the website or link that brought you. We don't use cookies to follow you around the internet, and we don't sell your information."],
  ["Why we collect it", "To authenticate members, run the auctions and your balance, connect a buyer and seller after a sale, prevent fraud, shill bidding and unlicensed trading, and meet our obligations under the law."],
  ["Who sees what", "Your member name, when you joined, whether you're authenticated, your feedback (with the other person's member name; a buyer's is shown only in part) and what you have for sale are on your profile, which anyone can see. A business's store shows what the business puts on it. A listing shows the suburb where an item is, never the seller's real name or street, and the seller's answers to questions (never who asked). We give the address only to the buyer, for a pick-up, once the seller confirms payment. After a sale, the buyer and the seller each get the other's name, mobile and email, and the buyer gets the seller's account for paying them. Our service providers (hosting, payments, ID checks, email and text messages) handle information for us under contract. We give information to regulators or police when the law requires it, or to stop a fraud. Your watchlist, saved searches and favourite sellers are yours alone: a seller isn't told who saved them."],
  ["Feedback reports", "If you report feedback, our team sees your report and the feedback, and tells you and the person who left it what we decided."],
  ["If an account is closed", "When an account is closed for not paying for something its owner won or bought, or for fraud, we keep a one-way code made from the name and date of birth, mobile and email, so the same person can't open a new account to do it again."],
  ["How long we keep it", "For as long as your account is open, and afterwards as long as the law requires for sale and tax records (generally 7 years)."],
  ["Access, correction and deletion", "See and update your details in your account, or ask us for a copy of what we hold. You can delete your account yourself once nothing is in progress."],
  ["Marketing", "We only send marketing if you opt in, and every marketing message has a one-click unsubscribe."],
  ["Complaints", "Contact our privacy officer at {{EMAIL}}. If you're not satisfied, you can contact the Office of the Australian Information Commissioner (OAIC)."],
];

/** fillLegal, plus the marketplace's own values: the listing fee and the private seller limit. */
const money2 = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function marketLegal<T>(content: T, settings: Settings, opts: { text?: boolean; site?: LegalSite } = {}): T {
  const filled = fillLegal(content, settings as Parameters<typeof fillLegal>[1], opts);
  const sel = settings.selling as SellingSettings;
  const prices = sel as Parameters<typeof pricesText>[0];
  // the balance (migration 50) and the parts success fee
  const bal = balanceRules(settings.balance as BalanceSettings | undefined);
  const parts = ((sel as { parts?: { success_rate?: unknown; success_cap?: unknown } } | undefined)?.parts) || {};
  const successRate = Number(parts.success_rate) > 0 ? Number(parts.success_rate) : 0.099;
  const successCap = Number(parts.success_cap) > 0 ? Number(parts.success_cap) : 409;
  const values: Record<string, string> = {
    LISTING_FEE: `$${listingFee(sel).toLocaleString("en-AU")}`,
    PRIVATE_LIMIT: String(privateLimit(sel)),
    LISTING_FROM: `$${packagePrice("basic", 0, prices).toLocaleString("en-AU")}`,
    LISTING_PRICES: pricesText(prices),
    LISTING_EXTRAS: extrasText(prices),
    FREE_RELIST_DAYS: String(freeRelistDays(prices)),
    STORE_PRICE: money2(storePrice(sel as { store_price?: unknown })),
    STORE_SETUP: money2(storeSetup(sel as { store_setup?: unknown })),
    MIN_TOPUP: money2(bal.minTopup),
    TOPUP_FEE: `${Math.round(bal.feeRate * 1000) / 10}% of the top-up, at least ${money2(bal.feeMin)}`,
    CASHOUT_FEE: money2(bal.withdrawalFee),
    SUCCESS_RATE: `${Math.round(successRate * 1000) / 10}%`,
    SUCCESS_CAP: money2(successCap),
  };
  return JSON.parse(JSON.stringify(filled).replace(/\{\{(LISTING_FEE|PRIVATE_LIMIT|LISTING_FROM|LISTING_PRICES|LISTING_EXTRAS|FREE_RELIST_DAYS|STORE_PRICE|STORE_SETUP|MIN_TOPUP|TOPUP_FEE|CASHOUT_FEE|SUCCESS_RATE|SUCCESS_CAP)\}\}/g, (_m, k: string) => values[k]));
}

/** The legal documents as both websites show them and the API serves them (GET /api/legal/{doc}; the apps read them there
 *  too and never hold legal wording). `html`: the copy carries a little markup (bold, links); otherwise it's plain text. */
export const LEGAL_DOCS = {
  terms: { content: MARKET_TERMS, version: MARKET_TERMS_VERSION_LABEL, html: true },
  "seller-terms": { content: MARKET_SELLER_TERMS, version: MARKET_SELLER_TERMS_VERSION_LABEL, html: true },
  "website-terms": { content: MARKET_WEBSITE_TERMS, version: MARKET_WEBSITE_TERMS_VERSION_LABEL, html: true },
  privacy: { content: MARKET_PRIVACY, version: null, html: false },
  help: { content: MARKET_HELP, version: null, html: false },
} as const;
export type LegalDocName = keyof typeof LEGAL_DOCS;
export const LEGAL_DOC_NAMES = Object.keys(LEGAL_DOCS) as LegalDocName[];
export interface LegalDoc<N extends LegalDocName = LegalDocName> { doc: N; version: string | null; html: boolean; sections: (typeof LEGAL_DOCS)[N]["content"] }

/** A document filled with the live settings (the marketplace's) and the business's details (the API's Words/Legal.cs does
 *  the same, held to this by exported cases). */
export function legalDoc<N extends LegalDocName>(name: N, settings: Settings, site?: LegalSite): LegalDoc<N> {
  const d = LEGAL_DOCS[name];
  return { doc: name, version: d.version, html: d.html, sections: marketLegal(d.content, settings, { text: !d.html, site }) as LegalDoc<N>["sections"] };
}
