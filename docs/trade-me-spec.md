# Tyrebiter, the Trade Me way: the spec, the costs and the scale plan

Rory's decision (11 December 2026): Tyrebiter works exactly like Trade Me Motors, with our own design. This file is the
working spec: what Trade Me does, what we have, what's left, and how the site and app keep up with Trade Me's traffic.
The legal positions are in `docs/legal-basis.md` sections 27 and 28.

## What Trade Me does, and where we are

| Trade Me | Tyrebiter | Where |
| --- | --- | --- |
| Browse without an account; a free account for the watchlist and favourite searches | Same | `/auctions`, `/watchlist`, saved searches |
| Authenticated by a top-up (a red star); bidding, listing, offers and questions need it | A top-up of $10 or more authenticates; the same actions need it | migration 50; `/account/balance`; `can_bid`, `bid_gate`, `ask_question` |
| An account balance for Trade Me's own fees; refund on closing less NZ$5 | The Tyrebiter balance: 2.5% top-up fee (at least $1), $4.10 to withdraw | `balance_*` tables and functions; `src/lib/balance.ts` |
| Motors categories: aircraft, boats & marine, buses, car parts & accessories, car stereos, caravans & motorhomes, cars, horse floats, motorbikes, specialist cars, trailers, trucks, wrecked cars, each with its count | The same 13, with counts on the home page | `MARKET_CATEGORIES`, `MarketHome` |
| Each listing its own auction (2 to 30 days), Buy Now, offers, reserve met/not met/no reserve | Same | migrations 44 to 49; `LotCard` (market branch), `BidPanel` |
| List an item yourself: category, details, photos, price and duration, shipping and payment, promotions, pay, live | Same, live straight away | `/sell/new` (`ListItem`), `/api/listings`, `/api/listings/photos`, `publishListing` |
| Listing packages (Basic, Standard, Premium by price) and extras | Same (vehicles); parts free with a 9.9% success fee | `src/lib/listingPlans.ts`, `listing_price()` |
| Questions to the seller, answers public | Same | migration 51; `SellerQuestions` |
| Shipping options and payment methods on the listing | Same | migration 52; `deliveryLines`, `paymentLines` |
| Feedback, member profiles, stores | Same (migrations 48 and 49) | `/members/[name]`, `/stores` |
| A Store's page: banner, logo, its own URL, contact details and help pages (opening hours, shipping and payment, returns), branding beside each listing, search within the store | Same (migration 65: up to 5 pages of the business's own words; a search box and its categories once it has more than 6 live) | `src/app/stores/[slug]`, `web/src/app/pages/store.ts`, Your store |
| Stores ask for approval first and the Stores team reviews each within two business days; a rotating carousel of up to five promotional banners linking to a category or a keyword search; the store's name in the search bar's autosuggest | Same (migration 66, 19 December 2026: "We are building it on Trade Me's model"): saving a store asks, staff approve it (or decline it, saying what to change) on Admin → Stores, and the business pays once it's approved; up to 5 banners above its listings, each to its listings in a category or a search of them; stores by name among the suggestions on both websites (the new website's search box now drops the suggestions down too). Then (migration 67) was/now sale prices on a store's asking-price listings, Trade Me's discounted vehicle rules: the price held 28 days first, at least 5% off, up to 28 days, lower again during a sale keeping the price it was, then back to its price (My listings on both websites; cards and listings everywhere show "Was $X", how much off and when the sale ends), and the monthly stats email to each store (last month's views, where from, on what, how found, watchers, questions, emails, what sold, the most viewed; turned off on Your store). Not copied: clearance labels (general goods), YouTube videos (no outside scripts) | `admin_store`, `store_promos_clean`, `store_names`; `StorePromos`; `suggest()`, `Search/Suggest.cs`; `web/src/app/shared/search-box.ts`; `seller_sale_price`, `end_due_sales`, `saleLines`; `store_month_stats`, `storeStatsBody`, `Words/StoreStats.cs` |
| My Trade Me: watchlist, won, lost, selling, sold, unsold, balance, favourites | My Tyrebiter: the same, from the account menu | `AccountNav`, `/sell/dashboard`, `/account` |
| App: Discover, Notifications, Watchlists, My Trade Me | Discover, Notifications, Watchlists, My Tyrebiter; List an item, the balance, purchases and my listings in the app | `mobile/src/app/(tabs)`, `/list`, `/balance`, `/sell` |
| Push: watchlist reminders (1, 12 or 24 hours before), outbid, questions, favourite searches and sellers, won | Same (migration 54): each watched listing reminds 1, 12 or 24 hours before it closes, or not at all, and again in its last hour; "Always use this" keeps the choice; favourite sellers, an alert when they list (once a day per seller); push, email and SMS per kind | `queue_ending_reminders`, `favourite_seller`, `notifications_push`, `push_wanted`, `src/lib/push.ts`, `src/lib/reminders.ts` |
| Motors listings by auction or with an asking price ("or near offer"): an asking price shows the seller's number to logged-in members and "Email the seller", runs 90 days, is renewed within 45 days of ending (Basic free), costs less to list than an auction, and the seller withdraws it once it's sold | Same (migration 64, 18 December 2026): the seller picks on the price step; the number only to a signed-in member who asks (if the seller shows it), the email straight to the seller with a reply to the buyer; 90 days, renewed free on Basic within 45 days for 30 more; $10 less than an auction in each band; "Mark as sold" or "Take it down" on My listings (an auction too, before its first bid); parts by auction only | `lots.method` 'classified', `lot_phone`, `send_enquiry`, `seller_end_listing`, `seller_relist`; `AskingBox` (every website and app); register section 28 |
| After an auction: the purchase confirmation email gives each trader the other's details to arrange payment and delivery | Same: the buyer's "You won" and the seller's "Sold" emails carry the other's name, mobile and email, and a reply goes straight to them (only the email: never a push, a text or bank details) | `sale_contact_meta`, `emailExtra` (both senders) |
| Edit a live listing until the first bid (photos any time, the reserve only down once there are bids); category and duration stay; after 7 days a car's make, model, body and year stay; a higher asking price may cost more | Same (migration 57): the category, state and close stay; a Buy Now can be changed or taken off but not added; a higher price band costs the difference from the balance, once agreed; key-fact changes logged on the listing and sent to watchers | `seller_edit_listing`, `editLocks` (`src/lib/listItem.ts`), `/api/listings` op `edit`, `/sell/new?id=` (Edit listing on My listings), the app's `/list?id=` |

## Still to build

1. A seller's own confirmation of viewings (today the buyer arranges it through questions).

## Keeping up with the traffic

Trade Me runs on Google Cloud with a mix of services and its original application, built by about 180 engineers, and
served around 690,000 visitors a day in 2021. Its web infrastructure cost about NZ$3.2 million a year in 2014. We get to
the same scale on a much smaller team by keeping to the rules in CLAUDE.md ("Scale rules"), and by testing for it: a
launch-day rush on a copy of a busy Tyrebiter (`tests/load`; what it found, before and after, is in its RESULTS.md).

What we test for is twice Trade Me's best day: about 5,000 pages a second at the edge, 500 to 700 a second past it, and
600 bids a second in bursts.

- Fastly keeps what's the same for everyone, so most visitors never reach us; each server keeps it too.
- Searching, counting and suggestions are answered from each API server's memory, a second behind the database.
- What's written while people look round is added up and written together. A bid writes one row.
- Public reads, members and the clock each have their own few connections to the database, and there are never more
  servers than it has room for.
- When a part of it, or a company it uses, is slow, stuck or gone, the rest keeps working (`tests/breaks`; CLAUDE.md,
  "When something breaks"), and auctions nobody could bid on get more time by themselves. Trade Me does that by hand.

What to add as it grows, in this order: more processors for the database (`database_cpus`), then copies of it that only
answer reads (`read_pool_nodes`: the API uses them as soon as there are some), then more servers. What it costs is in
`infra/README.md` ("What it costs to run").

The top-up fee (2.5%, at least $1) covers the card and bank costs of a top-up (about 1.65% plus 30 cents by card) with
room for the running costs above; the listing fees and success fees pay for the rest. Review both against real costs
every quarter (the settings change without a release).
