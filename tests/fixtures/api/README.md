# The API's own answers, saved

`home.json` (`GET /api/home`), `lot.json` (`GET /api/lots/10716`) and `search.json` (`GET /api/lots/search?cat=cars&max=40000`:
the listings (a live Premium listing's with `more`, its next two photos: none on the seed), the counts beside every filter (`districts` only with a state chosen: migration 127), the search as the API read it, its heading and its chips), saved from the
API running on the seed data (trimmed to a few listings). `lot-asking.json` is `lot.json` as the API answers for the same listing put up with an asking
price instead (migration 64): `method` "classified", `asking_price` (with `start_price` the same), `near_offer`,
`show_phone`, no reserve, Buy Now, bids or run days, and 90 days from when it went up. `lot-dealer.json` is `lot-asking.json` sold by a
business through its store, with its enquiry forms (migration 79: `seller.store.forms`, the "Arrange a viewing" form with
what it says, the days and times it offers on its own clock, and the trade-in form). `lot-branded.json` is `lot-dealer.json` as the API
answers once the business has a Premium dealer package (migration 85): `seller.store.branded`, with its store's own tagline, words
(450 characters at most), banner and logo (each with its `url`), website, place, opening hours and banners (`promos`, each with its
`url`), as `store.json` has them, how many listings it has live (`listings`), its standard text for every listing's description
(`standard_text`, migration 86), its pin on the map with the address it's for (`pin`) and the pictures (`map`: migration 166; the
listing itself is in Fortitude Valley, so its page says it isn't at the business's address in Wacol), and `more`: up to 4 of its other live listings as cards, Premium first. `lot-spin.json` is `lot-branded.json` once the business has added a 360° spin (migration 88): `spin`, with its pictures' addresses in order (`urls`), their size and which way round it turns, and the 360° tag on its card (`lot.spin`, and the first of `more`). `lot-inside.json` is `lot-spin.json` once the business has added its 360° photo of the inside (migration 136): `spin.inside`, the larger and smaller pictures' addresses (`url`, `small`) and where it starts facing (`heading`). `lot-spots.json` is `lot-inside.json` once the business has marked its hotspots (migration 144, the reference site's 360° spins feature hotspots) and blurred the spin's background: `spin.spots`, a feature followed round three pictures (`frame`, `track`) with its photo's address and its YouTube video's id (`video`, a stand-in) and a scratch on one picture, `spin.inside.spots`, wear on a seat (`yaw`, `pitch` round from the photo's middle and up), and the spin's pictures the blurred ones (their own key). `lot-video.json` is `lot-spin.json` once the business has added a YouTube video too (migration 124): `lot.youtube`, the video's id (a stand-in), all the database keeps of it. `lot-me-offer.json` is a member's own side of `lot-branded.json`'s listing once the business has sent the members watching it an offer (migration 84, the reference site's watchlist offers): `watch_offer`, saved from the API on test data with its store, its listing's asking price and its days made `lot-branded.json`'s ($2,000 off, until the end of Monday 21 December on the listing's clock). `lot-buynow.json` is a Buy Now only listing of several the same (migration 89, the reference site's multiple-quantity listings, for parts and accessories), saved from the API on test data for a business selling 12 new alternators at $289 each after a buyer bought 2: `method` "buynow", `buy_now_price` (with `start_price` the same), `quantity` and `quantity_sold`, no reserve or bids; `live-buynow.json` is its changing parts from the edge (`GET /api/lots/{id}/live`), `lot-me-buynow.json` the buyer's own side of it (`GET /api/lots/{id}/me`: `purchases`, each with how many), and `seller-buynow.json` the seller's My listings (`GET /api/seller/listings`, that listing alone) with `sales`: each purchase with its buyer. `lot-shipping.json` is a Buy Now only listing with the reference site's shipping (migration 90): pick-up, two shipping costs each item's (`ship_per` "item") and shipping arranged after the sale, and `delivery`, the ways a buyer chooses from as the API words them; `lot-me-shipping.json` is the buyer's side once they've bought (`ship_to`, their address to fill in the next); `purchase-shipping.json` is their purchase of 3 with courier (`GET /api/purchases/{id}`: `contacts.delivery`, `shipping` $75, `total` $942 and `ship_to`); `purchase-shipping-later.json` a purchase of 2 with shipping arranged after the sale and the seller's cost sent ($35.50, "Courier, tracked"); and `seller-shipping.json` the seller's My listings with both sales. `lot-combine.json` is `lot-shipping.json` on a shipping template with combined shipping (migration 92): `lot.ship_template`, `lot.ship_combine` ($2 each) and the `combine` way in `delivery`; `lot-me-combine.json` is a buyer's side with another purchase from the seller on its way (`combine`: its reference, title and address); and `purchase-combine.json` a purchase of 3 sent with it (`contacts.delivery` of kind `combine`, with the other purchase's reference in `with` and title in `with_title`, `shipping` $6 and `total` $873). The ids, the times and the buyer's details are stand-ins (the mobile from the range kept for fiction). Both native apps read them in their tests and screenshots, so a change to the API's
shape that would break an app shows up there first. Save them again when the shape changes on purpose.

Who's in front in an auction, and who it went to, are the made-up names their bids go by on that listing (`leader`, `winner`; a
member's own is `mask`, on `lot-me.json` and the watchlist), never anybody's account number, and a card has neither (migration 177).
`live.json` and `live-buynow.json` (`GET /api/lots/{id}/live`) are the parts of a listing that move, as every answer about them gives
them (`lot_live_doc()`: `rev` says which of two copies is the newer), and `live-news.json` is `GET /api/live`: the listings that have
changed since the copies a screen said it had.

A member's own answers, as the apps get them (no `Origin` header, so the session comes in the answer), saved from the
API on the seed data for a member who joined, checked their mobile, topped up (by card in test mode, and by bank
transfer, still waiting), watched three listings (one with a note, one without a reminder), bid on one, saved a
search, saved a favourite seller and got three notifications:

- `session.json`: `POST /api/auth/join/verify` (the tokens replaced with stand-ins)
- `me.json`: `GET /api/me?watched=1`
- `watchlist.json`: `GET /api/watchlist` (its saved search with `new_count`, how many listings are new since they last
  opened it: migration 153)
- `notifications.json`: `GET /api/notifications`
- `balance.json`: `GET /api/balance`
- `notify-settings.json`: `GET /api/notify-settings`
- `delete-blockers.json`: `GET /api/account/delete`

The member's id and email are replaced with stand-ins too.

`recently-viewed.json` is `GET /api/recently-viewed` (migration 122, the reference site's Recently viewed), saved from the API on
the seed for a member who looked at a boat, then a caravan, then a car while logged in: the reference site's switch (`remember`),
what's kept (`max` listings, for `days`) and the listings as cards, newest look first, each with `viewed_at` (stand-ins),
since migration 134 the switch for Listings you might like (`suggest`), and since migration 135 whether they come by
email each week (`suggest_email`, false here).

`suggestions.json` is `GET /api/suggestions?limit=8` (migration 134, Listings you might like), saved from the API on the
seed for the same member having looked at the same boat, caravan and car: their switch (`on`) and the live listings
like them as cards, the most alike first (cars like the Corolla: the seed has no other boat or caravan live).

`saved-searches.json` is `GET /api/saved-searches` (migration 153: saved searches that say how many listings are new),
saved from the API on test data for a member with seven saved, the newest saved first, a day after they last opened them:
each with its name, its filters and `new_count` (three with something new). The ids and `created_at` are stand-ins.

`cards.json` is `GET /api/cards` (migration 132, the reference site's saved cards), saved from the database on 24 December 2026
(Brisbane) for a member with three cards: a Visa in date that they used last, a Mastercard expiring at the end of the
month, and an American Express that's expired (`my_saved_cards()` and the API's `adding`). Only what shows each card
(its brand, last four digits, expiry, what it is and its `state`); the ids and times are stand-ins.

Live chat (migration 137, the reference site's dealers' live chat), saved from the API in `ChatApiTests` for a buyer who
chatted with a business about its live listing, with the store, the team member's first name, the buyer's mobile and
email, the ids and the times made stand-ins (Westside Trucks; Sam; a mobile from the range kept for fiction; 3 pm in
Brisbane on 25 December 2026):

- `chat.json`: `GET /api/chats/9` (the buyer's side: the business answering now, its greeting, two messages from the
  buyer, Sam's answer, the buyer's details shared, and how far the team has read)
- `chat-open.json`: `GET /api/chats/lot/{id}` (they can chat, and their open chat about it)
- `chats.json`: `GET /api/chats` (My Tyrebiter's Chats)
- `lot-chat.json`: `lot-branded.json` with the business's live chat on (`seller.store.chat`: its greeting, and someone
  answering now), for the listing's "Chat with" (the Android screenshot "Listing, live chat")
- `lot-dealer-offers.json`: `lot-branded.json` with `offers` (migration 163) as the API gives them on a ute at that price: the
  business's special offer (a free towbar) and its finance offer from an invented lender, worked out on $32,500 (the Android
  screenshots "Listing, a business's offers", "A special offer, opened", "About this finance" and "Listing, a finance enquiry").
  `lot-offers.json` is another thing: a private listing taking offers (migration 150)

How a dealer's asking price shows (migration 164; register section 118), saved from the API on test data on 29 December 2026 for
Westside Trucks, a business with a dealer package that's registered for GST:

- `lot-plus-gst.json`: `GET /api/lots/{id}`, a truck at $65,000 + GST or near offer: `price_type` "plus_gst", and `asking_price`
  the full price ($71,500), which its finance estimate goes by too (the screenshots "Listing, plus GST")
- `lot-on-application.json`: the same for a new tipper with its price on application (`price_type` "poa"): no `asking_price`
  and no `finance`, with the trailer below among `more`
- `search-price-ways.json`: `GET /api/lots/search?how=classified`: the two of them, a trailer plus GST that's on sale, and three
  at the full price (the screenshots "Search results, a dealer's prices")

A seller's own answers (My listings), saved from the API on test data for a seller (a small business, so the private
sellers' limit of 3 a year doesn't apply) with a listing in each state: a draft, a live auction with a bid below its
reserve and two questions (one answered), a live asking price, one bought with Buy Now, one that closed below its
reserve waiting on the seller's decision, one taking offers with an offer waiting, one taking offers with none, and an
asking price its seller marked sold. The seller's and buyer's ids and emails are replaced with stand-ins.

- `seller-listings.json`: `GET /api/seller/listings`
- `seller-questions.json`: `GET /api/seller/questions`

Since migration 142 (a sale that falls through, the reference site's way) each sale in `seller-listings.json`, `seller-buynow.json`
and `seller-shipping.json` carries `problem` (the latest time the seller told us it isn't going ahead: none here) and
`fall_through`: what they can tell us now, as `failed_sale_options()` answered when it was saved (until 45 days after the
sale; that the buyer hasn't been in touch from 2 business days after it, and hasn't paid from the day it was due).

A store and compare, saved from the API on the seed data with one store added through its own `POST /api/stores` (a
business, Westside Trucks of Wacol, with its ID checked, two pages of its own and two banners, approved by our team
and paid for the month) selling seven of the seed's listings (six trucks and a ute); its phone number is from the
range kept for fiction, its website's on `.example` and its owner's id is a stand-in:

- `stores.json`: `GET /api/stores`
- `store.json`: `GET /api/stores/westside-trucks` (with its opening hours and forms as the API answers them since migration 79: `hours`, `viewings`,
  `viewing_note`, `trade_ins`; its dealer services since migration 107; its top picks since migration 108: `top_picks`, the listings' numbers in
  its order, and `picks`, their cards; and its other locations since migration 109: `locations`, two more of Westside Trucks' stores on show (in
  Toowoomba with a logo, and in Yatala without one), each with its colour, place, how many it has live and its logo's address; and its street
  address and postcode since migration 110: `street`, `postcode`; and its pin on the map since migration 166: `lat`, `lng` and `map`, with
  the address of a picture at each step, the closest first, in each look)
- `map-light.webp`, `map-dark.webp`: one of those pictures (its second step) in each look, as the API's own painter draws
  it, of a town that doesn't exist (`SoftMap` in the API's tests); the apps' screenshots show them wherever a map is

Every listing's card carries its business's store while it's on show (`store`: its name and logo's address, null
otherwise), as the reference site's dealer logo appears under a dealer's vehicles on its search cards. The cards and listings above
sold through Westside Trucks' store carry it as the API answers now (`store.json`'s and `compare.json`'s cards, the `lot`
of `lot-dealer.json`, `lot-branded.json`, `lot-spin.json` and `lot-finance.json`, and their `more`, each with the logo its
own `seller.store` has); the other saved cards were saved before it and leave it out, as a seller without a store does.
- `compare.json`: `GET /api/lots/cards?ids=10599,10432,10633` (two auctions and one with Buy Now)

The legal documents and Help as the API serves them (`GET /api/legal/{doc}`), saved from the same API: its business
details weren't set, so the copy shows the placeholders in [brackets] that the live site fills in. Background checks and
vehicle history reports were on (the test suppliers: `Checks:Supplier` and `Checks:Reports` "test"), with the sample
inspectors and mechanics below, so Help and Privacy say what each of them is.

- `legal-terms.json`: `GET /api/legal/terms` (with bold)
- `legal-website-terms.json`: `GET /api/legal/website-terms` (with links to our own pages)
- `legal-privacy.json`: `GET /api/legal/privacy` (plain text, a heading and its text each)
- `help.json`: `GET /api/legal/help`

Finance and insurance, saved from the same API in test mode (`Site:TestMode`, so the seed's sample partners show: three
lenders and brokers, three insurers and the rest, each a made-up "Sample" business with `example.com` links):

- `partners.json`: `GET /api/partners` (with where each works and what it looks at, `states` and `categories`, empty for
  everywhere and everything; two inspectors and a company that finds mechanics have somewhere to book: `referral_url`)
- `lot-finance.json`: `GET /api/lots/10599` (a live auction, with its finance estimate at the lowest advertised rate)

The ads, as `GET /api/ads` answers them (migration 121: each banner's pictures as full addresses in `urls`), made from
the API's own answer in `AdsInAppsApiTests` with fictional advertisers (`.example` links): one of our own in four spots,
Coast Utes' campaign by the thousand views aimed at cars in Queensland and New South Wales from $15,000 to $60,000, Tow
Masters' native ad aimed at cars, and Northside Finance's day on the watchlist, all running in December 2026:

- `ads.json`: `GET /api/ads` (read by both apps' ad tests and the Android screenshots "Search results, ads" and "Native
  ad, about this ad")

Make an offer (migration 150, the reference site's), saved from the API on a copy of the test data for a private seller in
Toowoomba (the ids stand-ins, the mobiles from the range kept for fiction, the moments moved to Friday 18 December 2026,
2 pm in Brisbane):

- `lot-offers.json`: `GET /api/lots/{id}`, an asking price whose seller takes offers (`lot.takes_offers`)
- `lot-me-offers.json`: `GET /api/lots/{id}/me` for the buyer the seller sent a counter-offer to (`state.price_offer`: what
  an offer can be, how many they've left, and their latest)
- `seller-offers.json`: `GET /api/seller/listings`: that asking price with one offer to answer, one answered with a
  counter-offer and one declined; a Buy Now only listing with an offer for two; an auction and an asking price each sold by
  an offer (`sold_via` "offer", no `sold_price`: what they sold for is only in `sale`)
- `purchase-arranged.json`: `GET /api/purchases/{id}` for the asking price's buyer: the two of them arrange how it's paid
  (`contacts.arrange`, and no account to pay into)

Start a listing's first step (register section 105), saved from the API:

- `listing-category.json`: `POST /api/listings/category` for the title "2018 Toyota HiLux canopy": the two categories it
  could go in, the likeliest first, and the year, make and model it says

Shipping templates, dispute reports and paying our fees, as the API answers them on test data (the ids stand-ins, the
mobiles from the range kept for fiction, the emails on `example.com` or `.example`, all in December 2026):

- `shipping-templates.json`: `GET /api/seller/shipping-templates?listings=1` for a business with three templates (a courier
  parcel by destination with delivery times and combined shipping, a free satchel, and shipping arranged after the sale)
  and four open listings, one of them sold from already, so it can't be put on a template
- `dispute-form.json`: `GET /api/purchases/{id}/dispute`: each reason for a purchase that's paid, some not open yet, with why
- `dispute.json`: `GET /api/disputes/{id}` as the buyer reads it: open, with pictures from both sides and our team's note to
  the buyer alone
- `dispute-closed.json`: the same report as the seller reads it once our team has closed it: sent since, and sorted
- `plan-account.json`: `GET /api/listing-fee?lotId=` for a business's draft car: a small balance, a monthly account with
  room, and two saved cards
- `plan-covered.json`: the same car covered by the business's Premium dealer package, its account on hold

Background checks (migrations 157 and 159; register sections 111 and 113), saved from the API on a private seller's sample
vehicles with
the test supplier (`Checks:Supplier` "test"), at midday on Monday 28 December 2026 in Brisbane: the ids and number plates
stand-ins ("SAMPLE1"), the VINs made up ("TEST9EAANS6187553"), the lender "Sample Finance Pty Ltd":

- `lot-background.json`: `GET /api/lots/{id}`, an asking price with its check (`background`: `recheck` while its price
  still covers the one read as an offer's accepted): written off once, registered, money owing not checked; and what can be
  done before buying it (`report`, a history report's price, and `inspect`)
- `lot-stolen.json`: the same for one recorded as stolen, so there's nothing to bid, buy or ask with
- `lot-rated.json`: `GET /api/lots/{id}`, a car with its safety stars and, the fuel guide's sample figures loaded, what it uses
  and a year's cost (`ratings`: migration 158)
- `seller-background.json`: `GET /api/seller/listings`: money owing (and to whom), the written-off one, the stolen one, a
  number plate the records say is something else's, one with no VIN to look up, and a clear one, each with its seller's side
  (`background`: what was looked up, what buying another check costs (`check_price`, null with nothing to look up), and
  what adding a money owing check costs)
- `purchase-background.json`: `GET /api/purchases/{id}` for a clear one sold by an offer: its check and its whole VIN
- `plan-background.json`: `GET /api/listing-fee?lotId=` for the written-off one, live on Basic: a money owing check can be
  added (`background.owing`, `extraPrices.owing`). `background.pays` is null once it's listed; a draft's says whether its
  price pays for its check
- `service-check.json`: `POST /api/services` for another check of the one whose number plate wasn't its own, paid from the
  balance: the sale, and its check on its way

Before you buy (migration 160; register section 114), saved from the same API with the test supplier (`Checks:Reports`
"test") for a buyer in Toowoomba:

- `reports.json`: `GET /api/reports`: one on its way, one ready, and one that couldn't be read, refunded
- `report.json`: `GET /api/reports/{id}`: the ready one, a car written off once, repaired and passed, in the API's
  own words
- `mechanics.json`: `GET /api/mechanics?near=Toowoomba, QLD 4350&within=50`: two businesses with a workshop, nearest first,
  one with a page of its own and one with its repairer licence

Value my car (migration 161; register section 115), saved from the same API, with a made-up year of sales and the test valuer
(`Checks:Valuer` "test"):

- `car-value.json`: `GET /api/value?make=Toyota&model=HiLux&year=2018&km=84000`: from nine that sold within 4 years of it, each
  price moved to its year and kilometres first, and what seven like it are for sale for
- `plate-value.json`: `POST /api/value/plate` for one by its number plate: what the plate belongs to and what it's worth

Shipping estimates and Book a courier (migration 162; register section 116), saved from the same API with the test courier
(`Couriers:Supplier` "test") for a seller of brake calipers in Eagle Farm and their buyer:

- `courier-estimate.json`: `POST /api/couriers/estimate`: what a 7.5 kg box costs to each state, and the ways to put it on a
  listing
- `courier-form.json`: `GET /api/couriers/form?invoice=`: what the booking form starts with for a sale that's paid for
- `courier-prices.json`: `POST /api/couriers/prices` for it: two couriers, one that needs someone at the door
- `courier-booked.json`: `POST /api/services` for one of them, paid from the balance: the sale, and the courier it booked
- `courier.json`: `GET /api/couriers/{id}`: that one, with its label to print
- `courier-way.json`: the same for one that's on its way, with where it's been
- `couriers.json`: `GET /api/couriers`: a booked one, one that was cancelled and refunded, one on its way and one delivered
- `seller-couriers.json`: `GET /api/seller/listings`: the calipers' sales: one to book a courier for (`courier_can` "book"), one
  whose shipping the seller's still to price ("price"), one its buyer has sent a courier for, and the seller's own two
- `purchase-courier.json`: `GET /api/purchases/{id}` for the one that's on its way, as its buyer sees it
- `purchase-send.json`: the same for one the buyer has to pick up, who can send a courier for it

Taking 360° spins in the apps (build 17; register section 121), for a business with a Premium package:

- `dealer-spins.json`: `GET /api/dealer/spins`: its open listings, one with a spin taken in our app with its background
  blurred (`urls` the blurred pictures, `plain` its own), a photo of its inside and three hotspots, one with a spin made from
  a video that turns the other way, the rest with none, and two drafts; `blur` says the blur can be made here (`ready`), isn't
  on for new spins (`on`), and that this member can change that (`set`)
- `dealer-spots.json`: `GET /api/dealer/spins/10717/spots`: that listing's hotspots (two on the spin, one inside), with its
  spin, its inside and its photos to choose from
- `spin-00.jpg`, `spin-09.jpg`, `spin-18.jpg`: three pictures of a spin, for the apps' own pictures of taking one and looking at
  it: a ute that doesn't exist, drawn for this

Reviews & advice and the New Car Showroom (migration 168; register section 122), from the API running on made-up businesses,
cars, writers and prices, with the site's own address in place of the pictures' (`article-1.jpg` and `article-2.jpg` are two of
them, drawn for this):

- `articles.json`: `GET /api/articles`: each section with its newest four (three reviews, one of them without a picture; a piece of
  news; a feature somebody paid for; and our own starter guides on buying and selling)
- `articles-reviews.json`, `articles-buying.json`: `GET /api/articles/list?section=reviews` (with the makes and models they're about)
  and `?section=buying` (with what they're gathered under)
- `article.json`: `GET /api/articles/2026-ford-ranger-wildtrak-the-one-to-beat`: a review of a car a business lent us, with one of every
  kind of block, its page in the showroom and what to read next
- `article-guide.json`: a buying guide, with links to each state's own page and the day its facts were checked
- `new-cars.json`, `new-cars-make.json`, `new-cars-model.json`: `GET /api/new-cars` (its latest trimmed to four), `/toyota` and
  `/toyota/hilux`: what two businesses list as new or a demonstrator, a make's authorised dealer, what there is to read, used ones,
  and a made-up data company's versions with drive-away prices in Queensland

At a glance (migration 174; register section 128), for the watch app and Siri:

- `glance.json`: `GET /api/glance` for a member with something of everything, midday in Brisbane on Wednesday 30 December 2026:
  a listing they're watching that closes in 45 minutes, one they've been outbid on, one they're winning by an auto-bid, an
  asking price with a counter-offer to answer, one that doesn't close for months, and a Fixed Price Offer on one that didn't
  sell; a question and an offer to answer on their own listing; how many they have up; and their newest alerts, each with what
  can be done from it (`act`). From the API running on made-up members and listings
