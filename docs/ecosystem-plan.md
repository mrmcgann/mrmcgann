# Tyrebiter's ecosystem plan

The whole plan, every one of Trade Me's 100 systems set beside ours with its sources, is Rory's doc "Tyrebiter's
ecosystem plan" (https://claude.ai/artifact/1Arxd5sqQ946oxg47q4xcW, 20 December 2026). This file is the part the code
needs: the stages, what's built, and what Rory has decided. The rebuild onto Trade Me's languages and infrastructure
(`docs/rebuild-plan.md`) is how each piece is built; this is what gets built.

## What Rory has decided

1. **Sign-in: our own, the way Trade Me runs its own** (20 December 2026). Trade Me
   signs its members in on its own service (auth.trademe.co.nz), not Google's or Apple's: a password, then a second
   step the member can add (a passkey, an authenticator app, or a code by WhatsApp or text), recovery codes, and a code
   by email when it needs to check it's them. Google's Identity Platform has no passkeys, so it's not used.

3. **Dealer packages: Trade Me's, in Australian dollars** (20 December 2026). Trade Me's five levels (Lite, Standard,
   Enhanced, Premium, Ultimate), priced each listing a month at Trade Me's rates in Australian dollars: $43, $74, $87,
   $148 and $213 + GST, for 10 to 500 listings at once, the store page included.
6. **The support desk: Zendesk, as Trade Me uses** (24 December 2026, "we can use zendesk as well"). Trade Me moved its
   customer support to Zendesk in 2018 (Zendesk Support for the tickets and Guide for its help centre). Bought, not
   built: Contact us and dispute reports become tickets there, linked back to the member in our staff pages. Set up
   towards the end of the build (Rory, 24 December 2026: "we can do that towards the end of the actual build").
9. **The order to launch: everything built first** (24 December 2026, "this isint launching till may we can do the
   plumbing zendesk, test once it’s been fully built to the exact standard as Trademe"). Launch is June 2027 (moved from May
   on 28 December 2026: "We are launching in June have heaps of time to get this data"). Every one of
   the 100 rows is built to Trade Me's standard first (counted strictly: a row is built only when it does everything
   Trade Me's does, and infrastructure only once it's running: 56 of 100 at the audit that day). Then the plumbing
   (deploys, the data move, switching on what's built), Zendesk, and load and security tests, before the launch gate.

10. **As solid as Trade Me's, and better, without waiting on the small choices** (30 December 2026, "It’s about getting the whole
   thing built as robust as Trademes platform even better than what they have these are trivial things we can work out over the
   next few months"). Which company, and what price, never holds the work: what needs one is built, switched off, and ready for it.

Still Rory's to decide (the doc's last section), none of them holding anything up: 2, a parts fee for private sellers; 4, ads aimed with our own data; 5,
outside ad networks; 7, background checks, history reports and valuing a number plate (which provider: all three are built and
wait for it, parts 34, 36 and 37), with who to work with for inspections and mechanics; 8, a standby region in Melbourne.

## The stages

1. **Sign-in and the money engine** (built).
2. **Businesses and dealers**: dealer packages and their tools (built).
3. **Advertising**: the ad server, packages and self-serve booking (built but online booking, which waits for Rory's
   prices).
4. **Trust, safety and support**: fraud checks, moderation, on call (built but the help desk, which is stage 7's).
5. **Buyer gaps**: what Trade Me's buyers have that ours don't yet (built).
6. **Trade Me's standard, every row** (built, but for what waits on a company or a price: each part says).
7. **As solid as Trade Me's, or better** (now, to June 2027). Twelve builds, numbered on from the comparison's:
   23, a launch-day rush (built: part 1); 24, when something breaks, the rest keeps working (built: part 2); 25, live prices the moment
   they change, and closing on the second (built: part 3); 26, safe updates that undo themselves (built: part 4); 27, a backup city (built, off until Rory says: part 5); 28, knowing before members do (built: part 6); 29, security,
   attacked on purpose and ready for an outside test (built: part 7); 30, accessibility (built: part 8); 31, robot testers on every change (and on other days: `tests/another-day.sh`); 32, our own numbers, asked in plain
   English; 33, market data and online ad booking, ready for a company and prices; 34, the move, rehearsed (the data and
   photos, the clocks and sign-in switched over). Then Zendesk, and the launch gate.
8. **More data and AI**, after launch.

The database job (below, "Stage 6, part 1") was started before the order was decided; it's stage 7's plumbing.

## Stage 1, part 1: our own sign-in (built; switched on at the data move)

(As it was built then. Stage 7, part 7 changed how wrong passwords are counted, how long a log-in's pass lasts, what each device holds, and how a
change is checked; that part is what's true now.)

Migration 70 (`signin` schema: no member or visitor can reach it, only the API through its functions),
`api/src/Tyrebiter.Api/Services/OwnSignIn.cs` (`ISignIn`), `SignInKit.cs` (keys, codes, authenticator apps, bcrypt,
Have I Been Pwned), `Passkeys.cs` (.NET's own passkey checks) and `Endpoints/AuthEndpoints.Own.cs`. Words in
`src/lib/authWords.ts` (`AUTH_WORDS`, `AUTH_LABELS`, `AUTH_MAIL`). Tests: `OwnSignInTests` (every flow below, a passkey
made in the test), the DB test's sign-in block.

- **Passwords** are bcrypt, as Supabase's are, so they move across as they are (`signin.move_from_supabase()`). Ten
  wrong in a row locks logging in for 15 minutes; a password seen in a breach is refused; 72 bytes at most.
- **A second step** a member adds on the security page, after a code we email them (`/api/auth/security`): an
  authenticator app, text codes to their checked mobile, or a passkey. The first comes with ten recovery codes, shown
  once. Every change is emailed to them. Logging in then asks for one (`/api/auth/check`); a forgotten password still
  does. An app's code or a passkey makes the session `aal2` (staff tools need it); a text, an emailed or a recovery
  code finishes logging in at `aal1`. An admin always keeps an app or a passkey.
- **A new device**: with no second step, a device the member hasn't used gets a code by email first, naming it
  ("Chrome on Mac"). The browser's device key is the `tb_dev` cookie (only `/api/auth` sees it); an app sends its own
  in `X-Device`, a key it makes once and keeps in the Keychain or Keystore.
- **A passkey on its own** logs in with no email or password (`/api/auth/passkey`).
- **Sessions**: an access token for an hour (ES256, published at `/api/auth/keys`), and a refresh token traded for a
  new one each time; one used twice ends the session. A new password ends every other session.
- **Switching on** (phase 4): `signin_provider = "own"` in Terraform, the signing key in `auth-signing-key`
  (`infra/README.md`, step 4), and `signin.move_from_supabase()` once. Until then Supabase Auth signs members in and
  these routes answer 404.

The website's screens are built: the second step after the password and after a forgotten password's code
(`web/src/app/shared/second-step.ts`), "Log in with a passkey", Log-in and security at `/account/security`, and a new
email confirmed by its code. The website's `apple-app-site-association` already names the iPhone app's
`webcredentials`, and `assetlinks.json` shares log-ins with the Android app.

Both apps' screens are built too: the second step, "Log in with a passkey" (Apple's AuthenticationServices on the
iPhone, Android's Credential Manager), Log-in and security on My Tyrebiter (a passkey and text codes; an authenticator
app on the website, where its QR code can be scanned), and a new email confirmed by its code. Each phone sends its own
key (`X-Device`), made once and kept in the Keychain or sealed beside the session on Android.

Next: the money engine (part 2, below).

## Stage 1, part 2: the money engine (built; orders still to come)

Every way Tyrebiter earns, priced and billed in one place, so a new price or product never means rebuilding the
marketplace:

- **A catalogue**: products and prices (once, monthly, per thousand views, a percentage with a cap; by price band or
  stock size; dates, promotions, who may buy them).
- **Entitlements**: what a purchase switches on. The marketplace only asks whether something is switched on.
- **Billing**: orders, one tax-invoice system with adjustment notes, subscriptions (changed mid-month), usage billed
  monthly, paid by balance, card, PayID, or on account by direct debit.
- **A double-entry ledger**, reconciled each day with Stripe and the bank, and exported to Xero.

Today's fees (listing fees, upgrades, stores, the parts success fee, top-up and cash-out fees) move onto it first,
unchanged. A price changes only with the notice the Terms promise.

Built so far (migration 71): **the double-entry ledger**. Every dollar through our own books is posted twice as it
moves, by triggers on the tables that already record money, so today's fees didn't change: top-ups (the card or bank
payment in, the member's balance up, the fee and its GST ours), withdrawals (asked for, paid, cancelled), listing fees
and upgrades (from the balance or by card) and their refunds, stores' payments, the parts success fee and giving it
back, and staff corrections. Members' balances are kept member by member, so each member's ledger is always their
balance; a check proves it once a day, with every journal balanced and every money row posted (Site health shows it).
Postings are never changed or deleted. Staff see each month's books on Admin → Money (each account's start, debits,
credits and end; the figures for the BAS) and download it for Xero's manual journal import: a journal a day, our fees
without their GST and marked GST on Income, so Xero works out the GST itself and its BAS is right, the cents between
on rounding; each account's Xero code is set there.

Then (migration 72): **matching with Stripe**, every hour. A card payment Stripe took whose webhook never arrived is
recorded from Stripe's own record, the way the webhook would have, so nobody waits more than an hour for a top-up or a
listing they paid for. Each of Stripe's balance lines is kept once: its fees (with the GST in them, claimed back) and its
payouts to the bank go in the books, and each card payment is matched to what we recorded, amount for amount. Anything
else (a payment we haven't recorded, an amount that doesn't match, a refund, a dispute) waits on Admin → Money for a
person, who puts it right and says how; Site health fails while one waits. The file for Xero carries Stripe's fees as a
cost marked GST on Expenses, and leaves the payouts to Xero's bank feed.

Then (migration 73): **matching the bank statement**. Staff upload the statement from internet banking on Admin →
Money (each Australian bank's own layout is read). Money in that names a top-up's reference records that PayID or
bank top-up straight away, so a member who pays by PayID no longer waits for someone to type it in; cash-outs and
Stripe's payouts are matched to what we paid and what Stripe sent; anything else waits on Money for a person. The
bank account in the books follows the statement, and the same days uploaded twice add nothing.

Then (migration 74): **the catalogue**. Every price we charge (each listing package in each price band, the extras,
parts' promotions and success fee, the top-up and cash-out fees, a store's month and setup) is a product with its
prices over time, starting from today's, unchanged. Staff plan a change on Admin → Prices and check it first: a rise is
emailed to every member when it's planned and can't start for 14 full days (the notice the Terms promise); a cut can
start the next day. The clock writes each change into the settings just after midnight, so nothing that charges had to
change, and checks every night that the settings still hold the catalogue's prices: one changed any other way shows on
Site health, and staff put it back. A store's price is left to billing, which carries its subscription.

Then (migration 82): **monthly invoicing for businesses**, the way Trade Me invoices its dealers. A business (its ABN on
its account, authenticated) saves a bank account for direct debit, or a card, on Stripe's own page and asks on Monthly
invoicing (`/account/invoicing`); our team approves it with a limit on Admin → Invoicing. Its store's months, the
success fee on parts and a higher price band go on its account, and listing fees and promotions too when it chooses
(the plan picker's "On my account"). On the 1st it gets one tax invoice for the month before (an adjustment note when
it comes to less than nothing), due on the 20th, when it's taken by direct debit under the Direct Debit Request the
business agreed to with Stripe (or from its card), unless it's paid first by card or by a bank transfer quoting the
invoice's number, which the bank statement matches. No interest or fees; three days overdue with nothing on its way, the
account goes on hold until it's paid. The books carry it on Business accounts (1130), each charge with its GST when
it's made. A store paid by card moves onto the account from the end of its month.

Then (migration 83): **what's on show**, the entitlements. What a listing has is worked out from its own fee records
(what was paid, a dealer package's cover, a free listing or relist, a free promotion), and what a store has from its
payments, so the marketplace keeps asking only whether a listing or store has something, never how it was paid for.
Each night the clock checks that no live listing shows more than it has and no store is on show past what's been paid
for; Site health names any that do, and the staff listing page says so. Staff can give a listing a package or extras
free, saying why, the way Trade Me gives promotional credit: on top of what it has, never less; the seller is told it's
free, has no cash value and lasts as long as the listing, and sees it on My listings. Nothing moves in the books.

## Stage 2, part 1: dealer packages (built)

Migration 75. A business's store is paid for by its plan: the store on its own, or a dealer package, one of Trade Me's
five levels and how many listings it covers at once. Its listings list with no listing fee up to that number, each on
its level's package (Lite on Basic, Standard on Standard, Enhanced on Standard with Highlight, Premium and Ultimate on
Premium) and placed by its level in search (Ultimate first). An asking-price listing it covers stays up while the
package does. A business chooses its package on Your store before its first month; while paying, a dearer package
starts straight away (Stripe charges the rest of the month, and nothing changes if the card doesn't pay) and a cheaper
one with the next month. When a package covers fewer listings or ends, the asking-price listings it no longer covers come
down and the business is emailed; its auctions run on. Each month has its tax invoice and goes to its own account in
the books (4160 Dealer packages). For licensed motor dealers, or a business our team clears.

## Stage 2, part 2: the dealer dashboard (built)

Migration 76. Trade Me's dealers read their stock and numbers in DealerBase; ours is the dealer dashboard (`/dealer` on
the new website), for any business with a store. For the last 7, 14, 30 or 90 days against the same days before: views
and leads (emails, numbers shown, questions, bidders and offers; a business sees how many, never who), each day's, the
package and how much of it is in use, and the stock (live, drafts, aged at 60 days or more, nearly aged at 45). The
reports, DealerBase's: the stock, with each listing's numbers and how it compares with similar listings (the same
category and price band: views a day, photos and words, Trade Me's Listing Performance Rating in fact only); leads by
kind and by listing; aged stock; popular listings and those that need a hand; time to sell against similar listings;
the audience (which states, devices and sites, from the visits kept for 90 days); and what buyers searched for and
looked at in its categories. The stock comes as a spreadsheet too. The database counts views by the day and the
numbers buyers were shown, and works out the similar listings and what buyers looked at each night.

The new website now counts its visits, searches (the filters, never typed words) and browser errors, as the first one
does: until now only the first website and the old app did, so Insights, a store's monthly email and the dashboard's
audience would have gone quiet on the switch. The native apps' screen views are still to come.

## Stage 2, part 3: stock uploads and dealer feeds (built)

Migration 77. Trade Me's dealers load their stock into DealerBase themselves or from their own dealer software; ours do
it on the dealer dashboard's Stock upload page (`/dealer/upload`), with a dealer package. A file is a spreadsheet (CSV):
our template's columns, or the names dealer software gives them, each row a listing with an asking price matched by the
dealer's stock number. It's checked first, showing what it will add, change and take down and every row with a problem
(in List an item's own words), then brought in: new listings covered by the package (rows over its number wait for
room; no listing fee is ever taken), changes made as the dealer could by hand, and listings taken down when the file
marks them sold or (if the dealer chooses) leaves them out. Photos come from their web addresses, fetched only from the
public internet and cleaned as any photo is, and a new listing goes live once its photos are in. The dealer's software
can send the same file with the store's key, or keep it at an address read every hour; a feed that leaves out more than
half its listings takes none down. The dealer accepts its stock declarations once (its own stock, single prices, its
licence's duties), in place of a private seller's. Also fixed: the dashboard counted a description's words from the
wrong column.

## Stage 2, part 4: the leads inbox (built)

Migration 78. Trade Me sends a dealer the buyer's message and email, the dealer replies straight to them, and DealerBase
shows the dealer the enquiries it's getting. Ours: the dealer dashboard's Inbox (`/dealer/inbox`) has every email a
buyer sends the business from a listing (kept as the email had it, for 12 months) and the questions asked on its
listings (answered there, never who asked). The business replies from its own email ("Reply by email", or copies the
address), marks where each one is up to (new, contacted, sold, no sale), keeps a private note, sees the buyer's other
emails to it, finds them by name, email, listing or stock number, and downloads them as a spreadsheet. The menu and the
dashboard say how many are waiting. A buyer who deletes their account is taken out of every inbox. Tyrebiter sent
nothing on the business's behalf until its automatic reply (part 5).

## Stage 2, part 5: enquiry forms and the automatic reply (built)

Migration 79. On Trade Me a dealer's listing has an "Arrange a viewing" form (the buyer asks for a day and time, and it
isn't booked until the dealer replies), a trade-in form the dealer turns on in DealerBase, and DealerBase's Email Auto
Response answers each enquiry straight away from the dealer's template, with one message for business hours and one
for after hours. Ours, for a store on show and its asking-price listings: the business sets its opening hours (shown on
its store page), turns on viewings (with a line of its own for the form) and trade-ins, and writes an automatic reply
on the dealer dashboard's Enquiry forms page (`/dealer/enquiry-forms`). On the listing, the buyer chooses Email,
Arrange a viewing (a day and a half-hour the business is open, in the next 14 days, on its own clock) or Trade-in
(year, make, model, kilometres, rego), can add their checked mobile and ask for a copy, and the listing goes on their
watchlist. The email reaches the business and its inbox (shown by kind, with the time asked for and the trade-in), and
the reply goes to the buyer from "<store> via Tyrebiter", at most once a day from each business, with the business's
signature, replies going to it, and a link to stop them. Website, iPhone and Android. Since 22 December 2026 (migration
104) it ends "Sent by Tyrebiter for" the business by the name and ABN on its account, as its watchlist offers do (part
8): a message someone sends for a business must name it, by its legal name or its name and ABN (the ACMA), and the
Enquiry forms page's preview shows the line.

## Stage 2, part 6: team log-ins (built)

Migration 80. DealerBase gives each dealer user their own privileges, Dealer Studio invites staff from a Team page with
Default or Manager permissions, and eBay's Team access lets other members act for an account without its password, with
an activity log. Ours, included with a store: on the dealer dashboard's Team page (`/dealer/team`) the owner (or a
manager) invites each person by the email they log in with, as a Manager (everything on the dashboard: the inbox, stock
uploads, the enquiry forms and the team), Sales (the dashboard and reports, and the inbox) or Stock (the dashboard and
reports, and stock uploads); only the owner changes the store page, the package and how the business pays. The person
accepts on Business teams in My Tyrebiter (an address with no account is told how to sign up with it; 14 days), and the
business's dashboard is theirs, with the menu their role allows; the database checks the role on every request. Roles
are changed and people removed straight away; anyone can leave; a member is on one team at a time, never a store owner;
up to 30 people a team. The owner and managers see what each person did for 12 months. Website only.

## Stage 2, part 7: the partner API (built)

Migration 81. Trade Me replaced dealers' FTP files with the DealerBase RestAPI on 1 July 2024, so dealer management
systems send each change as it happens. Ours, included with a store: on the dealer dashboard's Software page
(`/dealer/software`) the owner (or a manager) names the dealer software and chooses what it can use, the business's
stock, its leads or both, and gets a client ID and a secret (shown once) for its provider; up to 5 connections, each
switched off at once. The software trades them for an hour's token (OAuth 2.0's client credentials), then lists, changes
and takes down listings by their stock numbers, one at a time under a stock file's own rules (`PUT` and `DELETE
/api/partner/v1/stock/{stock_number}`), reads the business's stock and its leads, marks where each lead is up to and
answers questions, everything it does in the activity list under its own name. The reference for providers is
`/developers` ("Dealer software API" in the footer). 300 calls a minute a connection. Our team can switch off one
connection without suspending the business (migration 106), from Admin -> Stores, saying why, when it's misused or its
secret may be known to someone else, as Trade Me may revoke an application's access: the owner is told why, the Software
page says so for 90 days, and the business connects its software again with a new secret once it's sorted.

## Stage 2, part 8: watchlist offers (built)

Migration 84. Trade Me Motors' Watchlist Activator, in its Premium and Ultimate dealer packages: from DealerBase's Offers
tab a dealer emails everyone watching a vehicle a time-limited offer, a dollar-off discount or an extra of up to 50
characters, which can't be edited once sent. Ours: with a Premium or Ultimate package, on the dealer dashboard's Offers
page (`/dealer/offers`) the owner, a manager or sales picks one of the business's asking-price listings and how many are
watching it, writes a lower price or something extra, chooses how long (the rest of today and 1 to 7 more days, on the
listing's clock), checks the email exactly as it goes, and sends it to everyone watching it (never the business's own
team). One offer a listing every 7 days. Members get it by email only (with their alert settings' row and a one-click
unsubscribe) and in Notifications, and the listing shows it to each of them while it runs, on the website and in both
apps (since 22 December 2026), with "Ask about this offer"; it ends early if the listing comes down. The business sees
how many it went to and the emails and calls while it ran, never who. Website only for sending. If a business misuses
them (Trade Me restricts a dealer that sends excessive offers), our team stops just its offers from Admin → Stores,
saying why, without suspending its store or account (since 22 December 2026, migration 105): the owner is told, the
Offers page says so and nothing new goes, offers already sent run to their end, and staff let them back on.

## Stage 2, part 9: branded listing pages (built)

Migration 85. Trade Me Motors' Premium Listing Page: the dealership branding section (logo, description of up to 450
characters, photo banner) carried from a dealer's Micro-Site onto each of its listings as "about the dealer", a link to
its website, and, with Ad Free, its own display ads in the listing's ad spaces (Enhanced, Premium and Ultimate packages).
Ours: with an Enhanced, Premium or Ultimate package, while its store is on show, each of a business's listings has
"About the dealer" in place of the store's band: its store page's banner, logo, name and tagline, words (cut to 450
characters), where it is, its hours today on its own clock, its licence, feedback, and links to its store and its
website; its own store banners take the place of our ad spot on the website. Every store's listings show more of its
listings ("More from …", with how many it has). The iPhone and Android apps show the branding and more of its listings.
What each package includes now says so on the sell page and in Your store. Since 22 December 2026 every store on show,
whatever its package, has its logo and name under each of its listings on their cards, in search results and the lists
of listings, on the website and in both apps, as Trade Me's dealer logo "appears under your vehicles on the search cards".

## Stage 2, part 10: standard listing text (built)

Migration 86. DealerBase's standard vehicle and subtitle text: words a dealer sets once for all its listings. Ours: any
business with a store on show sets, on the dealer dashboard's Listing text page (its owner or a manager), a standard
subtitle, shown on each of its listings that doesn't have its own (on the search card too when its package shows a
subtitle), and standard text at the end of every listing's description, with a preview. Both are read as each listing is
shown, never copied into it, so a change never touches a listing's own words. A listing's own rules apply: no phone
numbers, emails or websites, and nothing that says buyers have no refunds, warranty or guarantees. The website and both
apps show them.

## Stage 2, part 11: personal and business memberships (built)

Migration 87. Trade Me's two kinds of membership, chosen at sign-up: personal, for buying and selling your own things,
and business, for a business that sells in trade. Joining asks first (on the website and both apps), and a business gives
its name, its ABN if it has one and whether it's registered for GST with its details. A personal member can switch to
business under Membership on the account page, with their word that it's for good: a business membership can't be
changed back. Every listing follows its seller's membership (a business's, or a private seller's with no GST), whatever
the listing says, and a business's profile says so. Our team can make a membership a business one where it's clear the
member sells in trade, or back to personal when it was a mistake and nothing was sold as a business, telling them why.

## Stage 2, part 12: 360° spins (built)

Migration 88. Trade Me Motors' Dealer 360°: a business with a dealer package (anyone on its team) gives a listing a 360°
spin, made on the dealer dashboard from a walk-around video filmed on a phone (only still pictures leave the phone) or
from 12 to 72 photos taken all the way round. It shows second in the listing's photos, not counted toward them, turned by
dragging, with a 360° tag on its card, on the website and in both apps. A relist keeps it; it goes 90 days after the
listing ends. Included with a dealer package for now (Trade Me's add-on price isn't published). Not yet: interior spins,
hotspots and spins through stock files and the partner API.

## Stage 2, part 13: Buy Now only, with a quantity (built)

Migration 89. Trade Me's multiple-quantity listings, for parts sellers: a car part or car stereo can be listed Buy Now
only (a price, no bidding), with how many the seller has, up to 1,000 identical items on one listing. Each buyer chooses
how many, as many as are left, and each purchase is a sale of its own: its own record, buyer and seller details, payment,
success fee (on each purchase, capped) and feedback. It closes once they've all sold or when it runs its time, and the
seller relists what's left from My listings; a purchase that falls through gives its items back while it's listed. It
can be changed until the first sale. On the new website and in both apps (List an item, the listing, the watchlist, My
listings and purchases). Not yet: listing it through stock files and the partner API, and the first website (it shows
such a listing's Buy Now for one).

## Stage 2, part 14: shipping, the Trade Me way (built)

Migration 90. A listing offers pick-up (or only pick-up, or none), free shipping Australia-wide, up to 10 shipping costs
of the seller's own, or shipping the seller arranges after the sale; on a Buy Now only listing of several, each cost is
for each item or once for the order. The buyer chooses one as they use Buy Now, with the address to send it to, and sees
the price, the shipping and the total before confirming; an auction's winner (or an accepted offer's buyer) chooses on
their purchase page, once. For shipping arranged after the sale, the seller sends the cost from My listings, and can
change it until it's paid. The buyer pays the seller the total; only that seller gets the address. Cards show "Free
shipping". On the new website and in both apps. Not yet: Shipping Templates and combined shipping, a "Free shipping"
search filter, shipping on the staff listing page, and choosing on the first website and in the Expo app. The success fee
stays on the price alone (Trade Me's includes shipping: Rory's call).

## Stage 2, part 15: bulk listings for parts, the My Products way (built)

Migration 91. A business with its store on show lists its car parts and car stereos in bulk, from a stock file or its
dealer software, the way Trade Me's My Products takes a seller's products: each row a Buy Now only listing with its price
for one, how many, new or used, pick-up and shipping (Trade Me's "15=Courier Australia-wide; 8=Brisbane metro"), matched
by its stock number. Parts list free (the success fee on each purchase), so no dealer package is needed; anything else from
a file still needs one. The file keeps stock levels: a quantity of 0 takes a listing down as out of stock (listed again
when it's back), and once a listing has sold some only how many are left changes. The partner API takes the same fields.
Not yet: auctions from a file, Shipping Templates (part 16), and a part's run length from the file.

## Stage 2, part 16: shipping templates, combined shipping and the success fee on shipping (built)

Migration 92. A business's success fee on a part is on the price and the shipping its buyer chose, as Trade Me charges its
in-trade sellers (a personal seller's stays on the price, as Trade Me's casual sellers' did). Any seller can save their
pick-up and shipping as shipping templates, Trade Me's Shipping Templates: used from List an item, put on many listings
at once, or named in a stock file. Changing a template changes every listing on it that hasn't had a bid or a sale; the
rest keep theirs until they're relisted. A template can offer combined shipping, a lower price (or none) for an item a
buyer has sent with another from the same seller that isn't paid for yet, to the same address. (Delivery times are part 17;
templates in the apps, stage 6, part 33; couriers, stage 6, part 38.)

## Stage 2, part 17: delivery times, sending it and the Free shipping filter (built)

Migration 93. A shipping template has Trade Me's handling time, order cut-off and a delivery time for each way it ships;
buyers see an estimated delivery for each way (business days on the seller's clock, a guide from the seller's own
times), and each listing says how quickly it's sent. Confirming a payment sets the day it's to be sent by; the seller
marks it as sent with its courier and tracking number, and the buyer is told. Search has Trade Me's Free shipping
filter, for parts and across everything, in saved search alerts and in the search engine. (A reminder on the day it's due
came in part 19; Book a courier, stage 6, part 38.)

## Stage 2, part 18: shipping by destination, and delivery estimates in search (built)

Migration 94. Each shipping cost on a template delivers Australia-wide or to one state or territory (Trade Me's
"Shipping costs by destination"), and a cost for one state goes only to an address there. A car part's or car stereo's
search card shows its shipping and expected delivery to the state the buyer's delivering to, as Trade Me's cards do
("$8 shipping to Queensland", "Expected delivery in 3–4 business days"), or "Shipping from" the cheapest while we don't
know: the state of the member's address, or the one chosen under Refine (Delivering to), kept in the browser or on the
phone. Worked out where the card's shown, so nothing about where a buyer is reaches our servers. On the new website and
both apps. Not yet: a listing page's dates for the buyer's own state, an urban and rural split, and a search boost for
templates.

## Stage 2, part 19: sending it on time (built)

Migration 95. Every shipped sale has a day it's to be sent by once the seller confirms the payment: the listing's
handling time, or a week (5 business days on the seller's clock) where it gives none, as Trade Me asks sellers to ship
within a week of payment. The seller's reminded at 8 am on their own clock that day, and told the next business day if
it isn't marked as sent; both sides see where it's up to (due, due today, late, sent), and My listings lists what's still
to send, late first (Trade Me's sold items by status). On the new website and both apps. Not yet: a seller's on-time
record (cancelling and dispute reports are part 20).

## Stage 2, part 20: problems with a trade (built)

Migration 96. As on Trade Me, a buyer can cancel a shipped sale that isn't marked as sent within a week of the seller
confirming their payment (or by the end of the listing's handling time, if that's later), from their purchase page. The
seller is told to refund everything straight away, only to the account it came from, and says so in My listings; a
parts success fee comes back. A buyer who can't sort out a problem with the seller (it hasn't arrived, it isn't as
described, it's faulty, they can't arrange shipping or pick-up, or they haven't been refunded) files a dispute report
within 30 days, with photos and screenshots: the seller gives their side within 2 business days, and if it isn't sorted
out our team looks at both sides within 5 business days, writing to either side and closing it with what happened. Staff
can cancel the sale on Tyrebiter and close the seller's account; we hold no member's money, so we never refund anyone
ourselves. A report's pictures stay in the database, seen only by the two members and our team, and a closed report goes
after 2 years. On the new website; the apps cancel and record the refund in place, and have the reports themselves since
stage 6, part 33. Not yet: Trade Me's Buyer Protection (refunds through its own payments) and a seller's on-time record.

## Stage 2, part 21: dealer services (built)

Migration 107. Trade Me Motors' Dealer Services: the services a dealer offers beside its stock (workshop and servicing,
parts and accessories, trade-ins, finance, warranties and insurance), shown as tiles on its Micro-Site and every one of
its listings, with its top packages. Ours: with an Enhanced, Premium or Ultimate package, while its store is on show, a
business's store page and every one of its listings ("About the dealer") show the ones it ticks on the dealer dashboard's
Dealer services page (its owner or a manager), in Trade Me's order, each opening its own page on the business's website
("View") or, on an asking-price listing, asking about it in the buyer's email to the business ("Ask about finance"; its
trade-in form for trade-ins). Beside a business's warranties, its tiles say a buyer doesn't need one to keep their
consumer guarantee rights. Finance, insurance and some warranties need a licence: the seller terms say to show them only
if the business is allowed to arrange them. On the new website and in both apps. Not yet: a dealer's other branches
(its "Top picks" are part 22).

## Stage 2, part 22: top picks (built)

Migration 108. The "Top picks" on a Trade Me Motors dealer's Micro-Site: the vehicles a dealer selects to feature, shown
near the top of its page while every vehicle stays under "Our listings", chosen in DealerBase or its dealer software, with
every package. Ours: every business with a store chooses up to 10 of its live listings on the dealer dashboard's Top picks
page (its owner, a manager or its stock person), finds them by title, stock number or listing number, puts them in its
own order and saves them together. Its store page shows the ones still live first, side by side, before Selling now,
where every listing still shows; one that ends comes off by itself. On the new website and in both apps. Dealer
software chooses them too (part 27).

## Stage 2, part 23: other locations (built)

Migration 109. "Explore our ranges at other locations" on a Trade Me Motors dealer's Micro-Site: each dealership in a
dealer group lists the group's others by name, each linking to its page, after its top picks. Ours: a business with more
than one location, each a store of its own, links them on the dealer dashboard's Other locations page (its owner or a
manager): it asks another store by its page's address, and that store's owner or a manager accepts within 14 days. A
store joins the group of the store it links with (up to 20 locations; two groups never merge), and leaves whenever it
likes. Each store's page then lists the group's others on show, in their own colours, with where each is and how many
listings it has live, after its top picks. Our team can take a store out of a group, saying why. On the new website and
in both apps. Not yet: a group's own name or page, and linking through the partner API.

## Stage 2, part 24: the dealer directory (built)

Migration 110. Trade Me Motors' Dealer Directory: every dealer A to Z, 24 a page, with its address, phone and how many it
has in stock, by region and town, and by kind ("Dealer Types"). Ours: every business with a store on show, by name (nobody
pays to be higher), under its state and suburb (/dealers, /dealers/qld, /dealers/qld/yatala), and among a kind of dealer
while it has that kind for sale (/dealers/boats, /dealers/qld/boats), each with its logo, address, phone and how many
listings it has live; searched by state and by name, suburb or postcode; "All dealer categories" gathers every place and
kind. A business adds its street address and postcode on Your store (optional, checked: a postcode in its state's
ranges, or a border one Australia Post shares across a state line); its store page shows the address (on the new website
and in both apps) and links to the dealers in its suburb. In the new website's sitemap with structured data. Not yet:
a map (dealers by make: part 25).

## Stage 2, part 25: dealers by make (built)

Migration 111. Trade Me Motors' "Dealers by Make" ("Nissan Dealers in NZ", "Volkswagen Dealers in Waikato"), with the one
thing it says about a business checked first: that the maker authorised it. A business asks us on its dealer dashboard
(Authorised makes) to show a make it's an authorised dealer for, and for what, with the maker's page that lists it if it
likes; our team checks the maker's own dealer list from the queue, usually within two business days, and again every
year. Then its store page says "Authorised dealer for" the make (on the new website and in both apps), and the directory
lists it among that make's dealers, in Australia and in its state (/dealers/make/toyota, /dealers/make/toyota/qld), each
page in the sitemap; "All dealer categories" lists every make. The business takes one off whenever it stops being an
authorised dealer; our team declines or takes one off, telling it why. The make's name only, never its logo. The terms,
seller terms, Help and Privacy say so. Makes stay off the partner API (part 27).

## Stage 2, part 26: listing words (built)

Migration 112. What a seller writes in their own listing, checked the way Trade Me checks it. For every listing, Trade
Me's dealer rules: no word in a title or subtitle longer than 20 characters, and a subtitle up to 50 characters (ours was
70) with no angle brackets. For a business, Trade Me's rule against opting out of the consumer guarantees: its title,
subtitle and description never say buyers have no refunds, returns, warranty or guarantees, or that it's sold as is
("no refunds for change of mind" is fine, as the ACCC says). A private seller can still sell as is. List an item and the
plan picker say what to change, in words, on both websites and in both apps (through the API), as do stock files and
dealer software; the database holds every listing to the same as its words change and as it goes live, so an older
listing never stops anything else about it changing. A business's standard subtitle follows the same rules. The seller
terms (section 3) and Help ("What can't I say in my listing?") say so. Not yet: Trade Me's 2,500-character descriptions
(a business's answers to questions are part 28).

## Stage 2, part 27: top picks from dealer software (built)

No migration. Motorcentral's dealers choose their Trade Me Top Picks in their own dealer software, kept in step both ways.
Ours: a business's software connected with its stock reads and sets its store's top picks through our dealer software
API (`GET` and `PUT /api/partner/v1/top-picks`), each by its stock number (or its listing number, for one listed by
hand), in order, under the dashboard's own rules: up to 10 of its live listings, each once, one that ends coming off by
itself. Every refusal is in words, the team's activity names the software, and the dashboard's Top picks page says
software can choose them too. The developers page shows how, and the seller terms (section 11) and Help say so. Authorised
makes stay off the API: we found no Trade Me software link that sets a dealer's makes, and ours are checked one by one by
our team before they show (part 25).

## Stage 2, part 28: answer words (built)

Migration 113. On Trade Me, once a seller answers a buyer's question everyone sees it on the listing, so a business's
answers follow its listing's rule (part 26): an answer never says buyers have no refunds, returns, warranty or
guarantees, or that it's sold as is ("no refunds for change of mind" is fine). The database checks every answer as it's
written, whoever writes it: the seller on My listings or in the apps, their team in the leads inbox, or their dealer
software; each hears what to change, in words, after the contact-details check answers already had. A private seller's
answers aren't checked, and answers written before stay as they are. Help ("What can't I say in my listing?") says so.
The same check on a business's store page and its automatic reply is part 29.

## Stage 2, part 29: store words (built)

Migration 114. Rory asked whether Australian law really needs this, since many Australian auction sites sell "as is,
where is". It does here: those auction houses sell as the owner's agent, and the law's auction exception covers only that
(and private sellers aren't in trade), but Tyrebiter is nobody's agent, so a business selling its own goods here gives
every consumer guarantee, as on eBay. So what else a business writes to buyers follows its listings' rule (parts 26 and
28), as Trade Me asks of policies on listings and Store pages: its store page (the tagline, About your business, its own
pages, its banners' words) and its enquiry forms (what buyers see on the viewing form, and the automatic reply we email
for it) never say buyers have no refunds, returns, warranty or guarantees, or that it's sold as is ("no refunds for change
of mind" is fine). Both websites and the API say what to change before saving, naming the box (a page by its title), and
the database checks each part as it changes, whoever changes it; words written before stay until they change, so nothing
else about a store is stopped by them. The seller terms already said so; Help now says it too.
The same check on a listing's note on how to pay and a watchlist offer's "something extra" is part 30.

## Stage 2, part 30: payment notes and offer words (built)

Migration 115. A business's note on how to pay ("Other (say how)", shown under a listing's Payment options) and the
"something extra" in its watchlist offers follow the same rule as its listings, answers and store (parts 26, 28 and 29):
never saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is ("no refunds for change of
mind" is fine). List an item says it for a business (a private seller's note isn't checked), the database checks the note
as it changes or as a draft goes live, and an offer is checked first whether it's only checked or sent. Help says so.
The same check on a business's shipping words is part 31.

## Stage 2, part 31: shipping words (built)

Migration 116. A business's shipping options (each one's words, like "Courier Australia-wide", on a listing or a shipping
template) and what it tells its buyer after a sale (the note with a shipping cost it arranged, and the courier's name as it
marks it sent) follow the same rule as the rest of what it writes to buyers (parts 26 and 28 to 30): never saying buyers
have no refunds, returns, warranty or guarantees, or that it's sold as is ("no refunds for change of mind" is fine). List
an item, the templates page, stock files and dealer software say it before saving; the database checks options as their
words change (every one as a draft goes live) and the sale's words as they're sent. A private seller's aren't checked, and
a sale made privately stays private. Help says so.
The same check on a business's feedback is part 32.

## Stage 2, part 32: feedback words (built)

Migration 117. A business's feedback (what it leaves for its buyer, and its reply to its buyer's feedback, both on its
public page) follows the same rule as everything else it writes to buyers (parts 26 and 28 to 31): never saying buyers
have no refunds, returns, warranty or guarantees, or that it's sold as is ("no refunds for change of mind" is fine).
Checked only where the business was the seller in that trade; a buyer's feedback is never checked, and feedback is still
never taken down for being negative. Help says so. That finishes the "no refunds" checks: everything a business writes
to buyers on Tyrebiter follows the one rule.

## Stage 3, part 1: campaigns (built)

Migration 118 (register section 66). The ad server, the way Trade Me sells its display ads (its media kit's Daily, Weekly
and CPM Buys). Staff book a campaign for an advertiser in one of our five spots, by the day or the week (the spot to them
alone, never two advertisers' on one day) or by the thousand views (shared, spread evenly over its dates day by day,
and in search, beside it and on listing pages aimed at the page's category, state and price range: never at the person
looking). Up to three banners each, checked as any banner is. The site picks the banner itself from one list for
everyone: a spot bought by the day or week, else the campaigns aimed at the page, by how far behind each is, else ours.
Staff see each campaign's pace and each day's views and clicks, pause it, cancel it (saying why), and download its report
for the advertiser. Privacy and Help say how ads are aimed. Still booked by email. On the new website (the first
website's spots show only campaigns aimed at every page).

## Stage 3, part 2: advertisers' reports (built)

Migration 119 (register section 67). The way Trade Me reports to its advertisers: the views shown (of those booked), the
clicks and the click-through rate, broken down by banner size and by what the ad was aimed at, sent within 3 working days
of the end. Each view and click is now counted by the banner's size and the category and state of the page it was on
(what the page is about, never who's looking). An advertiser sees their own campaigns, any time, when they log in with
the email address they gave us for the booking (My Tyrebiter → Advertising): what they booked, how it's going, each day,
each banner, and the views and clicks by size and page, with the report to download. Its report comes the morning after
it ends, to their account or, when nobody logs in with that address yet, by email. As Trade Me gets in touch before the
end date when a campaign won't deliver in full, a campaign bought by the thousand views that falls behind goes to the
queue the next business day, and so does one that finishes short of its views (its report says we'll be in touch), and
one with no banner showing two days before it starts; staff note what they agreed. A cancelled campaign's advertiser is
told why. On the new website.

## Stage 3, part 3: native ads in search results (built)

Migration 120 (register section 68). Rory (23 December 2026): bookings stay by email, and next come the ads inside search
results. Trade Me's native ads "sit between search results and match our site fonts and layout", bought by the thousand
(its media kit's CPM Buy), with the advertiser's words built in rather than on the picture: a headline of 30 characters,
a line of 90, a button of 25 and the advertiser's name of 25, a picture of 702 x 367 with no words on it and a 200 x 200
logo. A sixth spot, the native ad: one a page among the listings (after the 7th in search results, after the 12th on the
category pages), laid out like a search result in our own type, marked "Advertisement" at the top (AANA Code of Ethics
cl 2.7: plainly an ad), with nothing a listing has (no price, bids, time left, watch or compare). Bought by the thousand
views only, aimed at the search's category, state and price range like the other campaigns, and reported on the same way;
its clicks are tagged utm_medium=native. Staff make one in Admin, Ads with a preview of it among the listings, and check
Trade Me's own rules for it (no words on its picture, no words in capitals but names) as well as every ad's. The website
terms (section 5) say a native ad is still an ad, not a listing. On the new website; the apps' search results next.

## Stage 3, part 4: ads in the apps (built)

Migration 121 (register section 69). Rory (23 December 2026, "Okay next please"): the ads in the iPhone and Android apps,
as Trade Me runs them in its own (its media kit's "Run of app" 300 x 250 in search, listings, the watchlist and the home
page, and its native ads on every platform). The apps show the website's spots where they fit on a phone: the home spot
under the categories on Discover, the search spot's banner after the 4th and 10th result and a native ad after the 7th
(on whole rows on a tablet), the listing spot under a listing's questions (never on a dealer's branded listing) and the
watchlist spot. Each shows the website's own pick, aimed only at what the page is about, and a view or a tap counts the
same way as on the website, with the app named, in the advertiser's totals. Every ad has its options, "About this ad", as
Apple's App Review Guideline 2.5.18 asks of an app with ads: why it's there (what it was aimed at, in words, and that
nothing about the person chose it) without leaving the app, and reporting it, logged in or not (misleading or a scam,
offensive, not suitable for young people, or something else). A report goes to our team's queue the next business day,
and staff open the ad from there (Admin, Ads) and say it looks fine or take it down, which closes every report about it.
Google Play's "Contains ads" and both stores' privacy answers are in the apps' READMEs; neither app has an advertising
identifier. Bookings stay by email. Rory (23 December 2026, "do the help part"): the website's ads have the same options
now, a button with three dots beside each banner's label and in a native ad's corner, and Help says every ad has it.

## Stage 4, part 1: the queue (built)

Migration 97. One staff list of everything members are waiting on our team for: listing reports, dispute reports,
reported feedback, sales that fell through, Contact us messages, stores asking to go live, dealers' licences to check,
businesses asking for monthly invoicing and cash-outs to pay. Each is due by the time our own words give members (a store
within two business days, Contact us within one, a feedback report within 7 days, a dispute report within 5 business
days), most urgent first, a report about a live listing before it closes. A sale that fell through waits on the buyer's 2
business days first. Staff say "I'm on it" so two people never answer the same member, and each item opens on its own
page showing just that one. The dashboard shows how many are waiting and how many are overdue. Nothing is copied: an item
leaves the queue as soon as it's dealt with on its own page. On the new website.
Not yet: someone on call when the site breaks (automatic screening is part 2).

## Stage 4, part 2: the automatic checks (built)

Migration 98. Listings still go live without our checking them first, as Trade Me's do. Once a listing is live, and
whenever it changes, Claude (Haiku, Anthropic's quickest model) looks over its words and its first 12 photos, and every
question and answer on it, against our rules: contact details, what can't be sold here, scam signs, a business taking
away the consumer guarantees, offensive words or pictures, photos that aren't of the item or show someone's details, and
the wrong category. Anything it flags, and anything it couldn't check, goes to the queue for a person, due as a listing
report is; it never takes anything down itself. Staff see what it found and the photos it pointed to on the listing's
page (and a flagged question on the questions page), and say it looks fine or have it checked again. The checks run on
the API's clock every minute, cost less than a cent a listing, and Site health says when they're off, stopped, behind
or failing. The terms, Privacy and Help say so. On the new website.
Not yet: someone on call when the site breaks (patterns: part 3).

## Stage 4, part 3: patterns (built)

Migration 99. The way Trade Me's Trust & Safety team uses its shill bidding tools. The database keeps one-way codes of
what members give us (a name with a date of birth, a checked mobile, addresses including delivery ones, bank accounts,
the card a top-up was paid with by Stripe's code for it, the phones the app is on, an ABN) and links accounts that share
one, and a business's owner and team. It finds bids on a seller's auctions from an account linked to theirs (as the bid
is made), bids on one seller's auctions and hardly anyone else's with no win, bids withdrawn in an auction's last hours,
an account linked to one we closed, and a seller's bank account changed while buyers may be paying; each goes to the
queue for a person. Staff open the member's history (who they're linked to and how, never the details, and the latest
of everything they've done), say it looks fine, take a bidder's bids off, or close the account. A cash-out shows what to
look at first (card top-ups just before it, an account in someone else's name, a new account), and staff can hold one,
the member told why. The terms now say people who live or work with a seller can't bid on the seller's auctions (Buy Now
and asking prices are fine), and a buyer whose sale shill bidding pushed up can cancel it; Privacy says what's linked
and how long it's kept. On the new website; both clocks look hourly.

## Stage 4, part 4: risk scores (built)

Migration 100. The way Stripe Radar rates each card payment (normal, elevated or highest, with the reasons) and Trade
Me's Trust & Safety team watches card payments and members who don't pay. Each member's risk is worked out from what's
on their account, each reason with its points: their open patterns, someone linked to them bidding on their auctions, a
card payment disputed with their bank, Stripe's rating of their card top-ups (now kept with the card), sales that fell
through because they didn't pay (two in a year is elevated, as eBay's two unpaid items are), sales cancelled because they
didn't send them in time, dispute reports that went against them, negative feedback, cash-outs straight after topping up
by card or to someone else's account, and a new account. Up to 99: elevated from 30, high from 60; worked out again
whenever something behind it changes, and daily. Nothing is decided by it: a member at high risk (with no pattern of
theirs there already) goes to the queue, every item shows its member's risk with a "Riskiest first" view, the members
list shows the riskiest, Balances shows it beside a cash-out, and a person says it looks fine (they come back only if it
goes up) or acts on the member's page. Privacy now says which decisions a program makes alone and which it helps our team
make (APP 1.7 and 1.8, in force from 10 December 2026). On the new website; both clocks work it out again daily.
Not yet: the risk score on the first website (someone on call: part 5).

## Stage 4, part 5: on call and the status page (built)

Migration 101. The way PagerDuty's escalation policies page a team, and the way Trade Me tells members when its site
breaks. Staff keep a rota: one person on call and a backup at a time, each with a checked mobile. When Site health finds
something failing, it's a problem: the person on call gets a text and an email straight away, the backup 10 minutes
later, then everyone on the team, and everyone again every 30 minutes, 3 more times, until someone presses "I'm on it"
(the others are told). Something else breaking while someone's on it goes to them; once nothing fails, everyone who was
told hears it's fixed; failing again within half an hour is the same problem. With nobody on call, everyone is texted
straight away, as before. Site health warns when nobody's on call or they can't get texts. Members see a status page at
/status (linked from every page's footer): each part of Tyrebiter, what's happening and what's planned, in plain words,
which staff write and update. And Trade Me's normal practice after an outage: staff move the close of the auctions that
were due to close while it wasn't working later (checked first, the same hours for each, never twice), and every bidder,
watcher and seller is told; the terms now say so. On the new website; both Site health runners page.
Not yet: a status page hosted apart from the site, and saying you're on it by replying to the text.

## Stage 4, part 6: the status page kept apart from the site (built)

No migration (register section 56). The way status pages are kept (PagerDuty, Better Stack: on separate infrastructure,
at status.yourcompany.com): the status page is also at status.<domain>, a bucket of its own with copies in Sydney and
Melbourne behind Google's own load balancer and CDN, never Fastly, Cloud Run or the database, so members can see what's
happening even when Tyrebiter is down. The API keeps it up to date (what's posted, within a minute of each change and
every five minutes besides); if it stops for a quarter of an hour, the page says Tyrebiter may not be working rather than
showing an old "everything's working". When the site can't be used at all, staff post a notice on it from GitHub (signed in
without a key, able to write that page and nothing else) and take it down from Admin → Site status once the site's back.
Site health pages the person on call if it stops being updated. /status and Help tell members where it is. About US$18 a
month (Google's minimum for a load balancer). Not yet: a domain of its own (something outside Google Cloud that pages the
person on call when the whole site is down is part 7).

## Stage 4, part 7: the outside watcher (built)

Migration 102 (register section 57). Site health runs inside the site, so when the whole site goes down nothing inside
can text anyone. GitHub now checks Tyrebiter every 5 minutes from outside Google Cloud, the way members reach it (the way
Upptime runs on GitHub Actions and Issues; Google's SRE book calls it black-box monitoring). When the site answers, the
watcher checks in and gets a copy of the on-call rota (sealed between checks); when nothing inside can text anyone (it
can't be reached, its database isn't answering, or its checks have stopped), it texts the person on call itself through
Twilio, then the backup, then everyone, as On call does, and opens an issue: assigning yourself stops the texts, and it
closes when the site's back. The website failing from outside while the API answers goes through On call instead.
/api/health is no longer kept at Fastly's edge (Fastly would serve a stale "all's well" while the API is down). Site
health warns when it hasn't checked in for 2 hours. Free on GitHub. Set up at launch (infra/README.md, step 14).

## Stage 4, part 8: replying to say you're on it (built)

Migration 103 (register section 58). Whoever's texted about a problem says they're on it by replying to the text, the way
PagerDuty's and Splunk On-Call's texts take a code: each problem has its own 4-digit code, its texts say "Reply 4821 if
you're on it", and a reply with it does what the "I'm on it" button does (the paging stops, the others are told). Texts can
only be replied to when they come from a number, so on-call texts come from an Australian mobile number of their own;
Twilio hands each reply to the API, which checks Twilio's signature and texts back what it did. Only someone on the team,
by their checked mobile; 5 codes that don't match in an hour and that mobile's codes are refused for the hour. When the
whole site is down, the outside watcher's texts carry their own code and it reads the replies from Twilio itself, so
nobody has to open GitHub. Site health warns when replies can't come back. Set up at launch (infra/README.md, step 15).

## Stage 4, part 9: the apps send members to the status page (built)

No migration (register section 59). When the iPhone and Android apps can't reach Tyrebiter, they say so across the top
of every screen, with what the status page says ("Bidding isn't working. Looking into it.", staff's notice, or that we
can't reach Tyrebiter right now), and "See what's happening ›" opens the status page kept apart from the site, the way
Slack's help sends people to its status site and Atlassian's Status embed shows an incident inside the product. The app
notices from its own calls (one that can't connect, or a server error), checks /api/health and the status page side by
side, looks again every minute while it's down, and takes the banner away as soon as Tyrebiter answers. A phone that's
just offline gets no banner (each screen says it couldn't reach Tyrebiter and to check the connection). The API tells the
apps where the status page is and the phone keeps it; nothing about the member goes to it. Nothing to set up: the status
page from part 6 is all it needs.

## Stage 5, part 1: recently viewed (built)

Migration 122 (register section 70). Rory (23 December 2026, "do the help part then next stage"): online ad booking
waits for his prices, so stage 5, the gaps a buyer would notice, starts with Trade Me's Recently viewed (My Trade Me,
Buying). A member's look at a listing while logged in is kept for them as the view is counted, on the website or in
either app, so they're the same everywhere: the newest 50, each for 90 days, never their own listings. My Tyrebiter's
Recently viewed (the website's `/account/recently-viewed`, and both apps) shows them as cards, newest first, with Trade
Me's switch, "Remember the listings I look at" (off forgets them all and keeps no more), and "Clear all", both asked on
the page first. The home page and the apps' Discover show the latest still for sale under "Look again", only for someone
logged in. Only the member sees theirs; a seller is never told who looked. Privacy and Help say so.

## Stage 5, part 2: searching near a place (built)

Migration 123 (register section 71). Rory (23 December 2026, "Okay next"): row 29, "Suburb, and distance from a
postcode", the Australian way (eBay's postcode and distance, carsales' location search, carsguide's distance on each
card), beside Trade Me's state. Refine's Location takes a suburb or postcode, picked from a list of Australia's suburbs
and postcodes (GeoNames, credited in Help), and a distance (10, 25, 50, 100, 250 or 500 km; 50 km until another is
chosen); "Nearest first" sorts by it, and each card says how far away it is. Choosing a state leaves the place, and
choosing a place leaves the state. Each listing's point is its suburb's (else its postcode's middle), kept by the
database, never more exact than the suburb that's already public. The same on the website, in both apps and through the
search engine (a `geo_point`, index version 3), and saved searches' alerts keep to their distance. The place someone
searches near is never counted or kept, unless they save the search. Privacy and Help say so. The Refine menus now open
on what's chosen (they showed their first choice).

## Stage 5, part 3: a listing's video (built)

Migration 124 (register section 72). Rory (23 December 2026, "Okay next please"): row 12, video in Start a listing.
Trade Me never takes a video upload: the seller puts it on YouTube and adds its link. So here: List an item's photos
step (and a listing's photos once it's live, bids or not) takes a YouTube link, read the same way on the website, in both
apps and by the API, which asks YouTube whether the video can play on other sites; only the video's id is kept. One a
listing, counted as one of its photos and videos; a car part or car stereo's only from a business with a store, as
Trade Me's Marketplace video is for its Top Sellers and Stores. On the website it comes after the spin in the photos,
with nothing loaded from YouTube until a buyer presses Play (then YouTube's privacy-enhanced player, the only frame our
pages allow); in the apps it opens in YouTube. Our team can take one off, saying why. The terms (version 23 December
2026) say the photos and video can still change once there's a bid; Help and Privacy say how it plays.

Next: the rest of stage 5 (searching from where you are in the apps, Trade Me's "Pickup near me", part 4 below; a video
through stock files and the partner API, later). Stage 4's own leftovers (staff roles, staff notes on a member, Stripe's rating of listing fee and store
payments) come after, and the support desk waits for Rory's decision 6 (buy or build). The rest of stage 3, booking and
paying online, waits for Rory's price list (bookings stay by email until then). Orders and one refund flow, the money
engine's last pieces, come with the products that need them.

## Stage 5, part 4: Pick-up near me (built)

Migration 125 (register section 73). Rory (24 December 2026, "Okay next"): the rest of row 29, searching from where you
are. Trade Me's apps (never its website) have "Pickup near me" under Location: the phone's location, a distance, and only
listings with pick-up available, never tracked or kept. So here, in both apps: Pick-up near me in the filters' Location
asks for the phone's approximate location the first time it's tapped, rounds it to about a kilometre and asks the API
once, with no sign-in, for the nearest suburb; the search is then near that suburb (migration 123's distances) with only
what can be picked up. Where the phone was is kept nowhere, and a saved search keeps only the suburb. Pick-up available
is a filter of its own too, under Location, on the websites as well; the websites never ask where you are.

Next: the rest of stage 5 (a video through stock files and the partner API; Trade Me's districts). Stage 4's own
leftovers (staff roles, staff notes on a member, Stripe's rating of listing fee and store payments) come after, and the
support desk waits for Rory's decision 6 (buy or build). The rest of stage 3, booking and paying online, waits for
Rory's price list (bookings stay by email until then).

## Stage 5, part 5: a listing's video from stock files and dealer software (built)

Migration 126 (register section 72). Rory (24 December 2026, "Okay next please" after Pick-up near me): the rest of row
12. Trade Me's My Products import takes a YouTube video's key code (its youtube_video_key column), and dealer software
such as Motorcentral keeps each vehicle's YouTube video id and sends it to Trade Me with its photos. So here a stock
file's Video column (by those names and the rest dealer software uses) and the partner API's video field carry one: its
link or its key, read as a link pasted in List an item is, checked with YouTube once a file (one that can't play on other
sites isn't put on), then kept as the listing's own video, one of its photos and videos (the file's last photo makes way
for it when there's no room). What the file says wins, as for each of its columns; an empty cell, or an empty field from
the software, takes off only a video a file put on (one added on Tyrebiter stays), and a video our team took off never
goes back on, from a file or by the seller. A video that couldn't go on is a note ("Only partly changed"), never a row
left out.

Next: Trade Me's districts (areas inside a state), the last of stage 5's buyer gaps. Stage 4's own leftovers (staff
roles, staff notes on a member, Stripe's rating of listing fee and store payments) come after, and the support desk
waits for Rory's decision 6 (buy or build). The rest of stage 3, booking and paying online, waits for Rory's price list
(bookings stay by email until then).

## Stage 5, part 6: districts (built)

Migration 127 (register section 74). Rory (24 December 2026, "Okay next please" after a listing's video from stock
files): the last of stage 5's buyer gaps, the rest of row 29. Trade Me's Location is a region, then a district inside it,
so a buyer needn't search through a whole region. Here a state, then one of its local council areas (Toowoomba, the Gold
Coast, Norwood, Payneham & St Peters), from the same GeoNames file as the places: each place's council, and each
listing's from the suburb the seller gave, kept by the database. Refine's Location lists the chosen state's districts A to
Z with what's live in each, on the website and in both apps; another state, a place to search near or Pick-up near me
starts it again. The search engine has it too (index version 5), and saved searches' alerts keep to it. Help says how.

Next: stage 5 is done. Stage 4's own leftovers come next, staff roles first (part 10, below).

## Stage 4, part 10: staff roles (built)

Migration 128 (register section 75). Rory (24 December 2026, "Okay start on the staff roles"): until now everyone with
admin access could do everything in the staff pages. Now an owner gives each person on the team the roles their job
needs: Owner (everything, and the team itself), Customer support, Trust & safety, Finance, Sales, Marketing and Tech, a
person holding one or more. The staff menu shows the pages their roles include, the queue only their roles' kinds, and the
dashboard only their tiles; the API refuses any other page or action in words, and writes a refused action to the admin
log. In the database, an owner's admin rights are what they always were; anyone else has none except inside a request the
API has checked, so a role can't be stretched through the database's public API or the first website (whose admin is an
owner's now). Staff emails and alerts go to the people whose roles open the page they link to. The Staff page adds someone
with a Tyrebiter account, changes roles (never your own) and takes access away saying why; everyone on the team keeps
two-step sign-in. Access pauses after 45 days without use, or a year since an owner last confirmed it's needed, until an
owner confirms it again (the ACSC's Essential Eight); an owner's never pauses, and Site health warns about either. Privacy
says so (the OAIC's need-to-know).

Next: staff notes on a member, then Stripe's rating of listing fee and store payments, then the support desk with Zendesk
(decision 6, made), then stage 6, the switch-over. The rest of stage 3, booking and paying online, waits for Rory's price
list (bookings stay by email until then).

## Stage 4, part 11: staff notes on a member (built)

Migration 129 (register section 76). Rory (24 December 2026, "Okay onto the next stage please"): our team writes down
what a member asked and what was done about it, on the member's own staff page, as a support desk keeps notes about a
customer. Whoever opens members' pages (customer support, trust & safety, finance, owners) writes them; a note is never
edited, and one that's wrong is removed by whoever wrote it, or an owner, saying why: its words go straight away. A pinned
note (3 at most) shows at the top of the member's page, on the members list, and beside anything about them in the
queue, for whoever deals with it. A card number can't go in one, and the admin log never keeps a note's words. Notes go
with a deleted account, unless we closed it first (then 2 years after). Privacy says so, including that members can ask
for a copy of what we hold, notes included.

Next: Stripe's rating of listing fee and store payments, then the support desk with Zendesk (decision 6, made), then
stage 6, the switch-over.

## Stage 4, part 12: fraud checks on card payments (built)

Migration 130 (register section 77). Rory (24 December 2026, "Okay next please"): Stripe's rating of every card payment
to us, not only a top-up's. A listing fee or promotion, a store's month and a business's monthly invoicing paid by card
now keep the card they were paid with (Stripe's code for it, its brand, last four digits and country, never the number)
and Stripe Radar's rating of the payment, once, whichever way the payment is recorded. Two accounts paying with one card
are linked; a payment Stripe rated elevated or highest adds to the member's risk score for 90 days, and a store's month
disputed with the bank counts as a chargeback. Our team sees each card payment on the member's page, top-ups included,
with what it paid for and its rating. Nobody sees Stripe's rating of their own payment, or Stripe's code for their card.
Privacy says so.

Next: the support desk with Zendesk (decision 6, made), then stage 6, the switch-over.

## Stage 6, part 1: the database on Google Cloud (built)

No migration (register section 78). Rory (24 December 2026, "move onto the next stage", with Zendesk left until near the
end of the build): getting ready to launch starts with the database. Production's is AlloyDB in Sydney, made and kept by
the Cloud Run job `database` (`infra/database.tf`), which runs from the API's own image (`Data/DatabaseJobs.cs`):

- **migrate** (what each deploy will run first): the `tyrebiter` database made the first time, what AlloyDB lacks that
  Supabase gives (`Data/base.sql`: the roles, the auth and storage schemas), then every migration not yet run, each in
  its own transaction, recorded as Supabase records them. AlloyDB's owner login can't give the server's role BYPASSRLS,
  so the server gets a policy of its own on every table with row-level security, and the API logs in as its own login,
  which owns nothing and can only act as each caller. Every API test now runs on a database made this way, logged in
  that way, with the server's role unable to skip row security.
- **move** (the rehearsals, then the real one): Supabase read in one snapshot (its certificate checked; nothing written
  there), everything here replaced in one transaction with the database's own triggers off, each table's rows counted
  and hashed against Supabase's before any is kept. Only what this database keeps moves: never a two-step factor's
  secret, or Supabase's sessions. **compare** holds the two to each other, changing neither; **live** marks the database
  live, after which a move into it is refused.

The image is built from the repository's root now (it carries the migrations), and CI runs its migrate job.
`infra/README.md` steps 5 and 16 walk through it. New versions put themselves up from
there (stage 7, part 4). Every backup is put back each month to see that it works (stage 7, part 5). Still to come: moving
the photos and files to Cloud Storage, and the switch-over itself (stage 7's last build).

## Stage 6, part 2: Fixed Price Offers (built)

Migration 131 (register section 79). Rory (24 December 2026, "Yes onto the next stage … Next please"): Trade Me's Fixed
Price Offer, the plan's row 22. Within 45 days of an auction or a Buy Now listing closing without selling, its seller
sends one offer, at a price they choose, to the members who bid on it or watched it, for 1, 3 or 7 days; whoever accepts
first buys it, as Buy Now does (from a Buy Now listing's, each chooses how many while there are some left), choosing how
they'll get it as they accept. The seller sees its bidders only by the made-up names its bid history shows, and how many
watch it, never who; checks it first, showing exactly what members get; and can withdraw it until someone accepts it.
While it's open the listing can't be listed again or its questions answered. A member who bid on it or watched it can ask
the seller for one, and the seller never learns who. It's an email and a push of its own kind, with an unsubscribe,
saying why they got it and who it's from (a business by its legal name and ABN). On the new website and both apps; the
terms (version 24 December 2026), Help and Privacy say so.

## Stage 6, part 3: saved cards, Apple Pay and Google Pay (built)

Migration 132 (register section 80). Rory (24 December 2026, "Okay next"): Trade Me's saved cards, the plan's row 47. A
member saves up to 5 credit or debit cards on Stripe's own page (the website) or card sheet (the apps), sees each by its
brand, last four digits and expiry, and removes one, asked on the page; Stripe keeps the card. Then Tyrebiter's own fees
are paid with one in a tap: a top-up, and on the website a listing fee or a promotion too. The apps ask the phone to
check it's the member first (Face ID, Touch ID, a fingerprint or the phone's lock), as Trade Me's app uses Face ID or
Touch ID to pay, and when the bank wants to check, Stripe's own page or screen does it. Apple Pay and Google Pay sit
beside a new card. A reminder goes 30 days before a saved card expires, and the bank's new details come through Stripe's
card updater. A saved card's code joins Linked accounts; staff see a member's saved cards. On the new website and both
apps; the terms (section 3), Help and Privacy say so.

## Stage 6, part 4: AutoPay (built)

Migration 133 (register section 81). Rory (25 December 2026, "Okay next" after saved cards): Trade Me's Autobiller, its
post-paid option for the balance. With it on, a member's fees can take their balance below zero, by up to $500, and each
Thursday what they owe is charged to the saved card they chose, as a top-up with the usual top-up fee; they're emailed on
Wednesday with exactly what will be charged, and it's never more than that. It's turned on with the balance at $0.00 or
more, the terms agreed and the card checked by their bank for later charges; it's changed and turned off on the website,
as Trade Me's is, and the apps show it on the balance and open the website. A charge that doesn't go through turns it off
and tells them what they owe, which they pay before listing again; in debt, a top-up can be exactly what's owed. Our team
can turn it off, saying why, and Site health watches its charges. On the new website and both apps; the terms (section
3, version 25 December 2026), the seller terms, Help and Privacy say so.

## Stage 6, part 5: search by photo (built)

Register section 82, no migration. Rory (25 December 2026, "Next" after AutoPay): Trade Me's search by photo ("Shop
with camera"). The camera beside the search bar, on the new website (every page's search box) and in both apps (Discover
and Search), takes a photo or picks one; it's redrawn on the device (where and when it was taken stays behind) and sent
once to the API, which has Claude read it into our own search's terms (its category, kind, make and model, or what a
part is: `src/lib/photoSearch.ts` = `Search/PhotoSearch.cs`), searches wider in order when nothing matches, and answers
with the search to open. The results are the ordinary search page with Refine, saying they're from the photo, with
another try. Nothing is kept; a network gets 20 an hour and 60 a day, and it's offered only while Claude's key is set
(`/api/app/config`'s `photoSearch`). Help and Privacy ("Searching with a photo") say so; the terms are unchanged.

## Stage 6, part 6: listings you might like (built)

Migration 134, register section 83. Rory (25 December 2026, "Okay next please" after search by photo): Trade Me's
"Recommended for You" home page stripe, and a listing's similar listings matched on make and model. A listing's page
(the API's `similar`, the same for everyone) now shows the live listings most like it, the same make and model first,
then the same make, kind, year and price, never its seller's own (`lot_similar()`, `lot_likeness()`). A logged-in
member gets "Listings you might like" on the new website's home page and on both apps' Discover, after the featured
listings: live listings like the ones they've looked at, watched and bid on in the last 90 days, and those their saved
searches ask for, never one they've looked at, watch, bid on or are selling (`my_suggestions()`, `GET
/api/suggestions`). They're worked out each time (nothing new is kept), only they see them, nobody can pay to be in
them, and they're never called "recommended". A switch on Recently viewed, "Suggest listings I might like", turns them
off (APP 7's simple way to opt out of direct marketing). Help and Privacy say so; the terms are unchanged.

## Stage 6, part 7: listings you might like by email (built)

Migration 135, register section 84. Rory (25 December 2026, "Okay next please" after listings you might like): Trade
Me's vehicle recommendation emails, which it sends to active buyers: similar listings in the same locations. Ours go
only to members who tick for them (the Spam Act's express consent): "Email me new ones each week" under Listings you
might like on Recently viewed (the website and both apps), or the new "Listings you might like" row of the alert
settings (email only, off until chosen). Each yes and no is recorded with how it was said (`email_consents`, the
newsletter's too). On Saturday from 9 am on the member's own clock, at most once a week and only while they're active,
the API's clock emails up to 6 live listings new since the last one, picked by the home page's own rules
(`suggestions_for()`, now shared), vehicles in the same state, none closing within 12 hours, and nothing when there are
fewer than 3. Each listing shows as a card with its photo after the first paragraph (`meta.cards`, rendered the same by
both senders), then "Nobody can pay to be in this email" and how to stop it; the one-click unsubscribe turns it off at
once. Help and Privacy say so; the terms are unchanged.

## Stage 6, part 8: 360° spins of the inside (built)

Migration 136, register section 85. Rory (25 December 2026, "Okay next please" after recommendation emails): the
interior spin of Trade Me Motors' Dealer 360°. A business that makes spins adds one photo from a 360° camera (such as a
Ricoh Theta or an Insta360) to each listing on the dealer dashboard's 360° spins page: the website checks it's a 360°
photo, draws it afresh at 4,096 by 2,048 and at half that (only the picture is sent), and the business turns it to face
the front before saving it. Buyers press Inside in the listing's 360° spin and look all the way round, drawn by the
graphics card on the website and in both apps with the same sums; it shows once the listing has a spin of the outside,
as Trade Me's does. Kept with the listing and its relist, and deleted 90 days after it ends. The seller terms, Help and
Privacy say so.

## Stage 6, part 9: live chat (built)

Migration 137, register section 86. Rory (25 December 2026, "Okay next please" after 360° spins of the inside): live
chat with buyers on a business's listings, as Trade Me Motors' dealers offer it through its Drive Chat Integration. Ours
is built in, not an outside script: a business with its store on show turns it on from Live chat on its dealer
dashboard (with a greeting), and its live listings show "Chat with" the business and whether anyone's answering now.
The owner, managers and sales people answer, each under their own first name, never a bot, with "I'm answering chats"
on while they are. Buyers chat on the website or in either app (My Tyrebiter's Chats), share their mobile and email
only if they choose, and either side can end a chat or report it; a business can stop a buyer chatting with it. Each
chat is a lead in the inbox and counted in the reports. A message nobody's read after a minute brings a notice (the
bell, a push and an email); a reply the buyer isn't there for does too. Our team reads a chat only once it's reported
(the queue's Chat reported, for the safety role), and says it looks fine or ends it. Kept 12 months after the last
message. The terms, seller terms, Help and Privacy say so.

## Stage 6, part 10: log-in codes by WhatsApp or text message (built)

Migration 138, register section 87. Rory (25 December 2026, "Okay next please" after live chat): the gap left in our own
sign-in. A member adding codes to their mobile on Log-in and security chooses how they come: by WhatsApp (first, as
Trade Me sends them) or by text message, beside the line saying Tyrebiter will send them only log-in codes there
(WhatsApp's own rule); when one doesn't arrive, "Send it by text instead" brings the same code the other way, at login
and while adding them. They move their codes to the other way, or to a new checked mobile, with a code there first, and
their email hears about it. With more than one second step, they choose which is asked for first (Trade Me's default
method); codes to their mobile first go as soon as the password's right. Twilio Verify sends both through Tyrebiter's own
WhatsApp sender, once it's set up (`Twilio:WhatsApp`, infra/README.md step 18): off, every code is a text message. Help
and Privacy now say how our own sign-in works (marked so they show only once it signs members in, at the data move). On
the new website and both apps.

## Stage 6, part 11: a business's own online shop (built)

Migration 139, register section 88. Rory (25 December 2026, "okay next please" after WhatsApp codes): row 40, Trade Me's
e-commerce integrations (its Trade Runner app connects a seller's own online store to Trade Me). A business with a store
on show connects its Shopify or WooCommerce shop on the dealer dashboard's Online shop page, free: its owner or a manager
approves Tyrebiter in the shop, and its stock person chooses which products list on Tyrebiter (or has new ones list by
themselves), as car parts or car stereos, Buy Now only with how many are left, with one of its shipping templates. It can
change a product's title, description, price (by a whole percentage, rounded) or category for Tyrebiter without changing
its shop. We read the shop every hour, and as it tells us of a change; stock stays in step both ways: each sale on
Tyrebiter goes to the shop as an order for the business to send (waiting for payment, as the buyer pays the seller
directly), a cancelled sale is cancelled there too, and a product that sells out in the shop comes off Tyrebiter. Each
listing goes through the stock files' own checks; tokens are sealed, and forgotten when it's disconnected. Shopify needs
our own Shopify app, reviewed by Shopify before launch (infra/README.md step 19); WooCommerce needs nothing set up. The
dashboard is the new website's, as the rest of it is. Not yet: BigCommerce, Magento and Maropost.

## Stage 6, part 12: Trade Me's API, for businesses (built)

Migration 140, register section 89. Rory (26 December 2026 in Auckland, "Okay next please" after the online shop): rows
85 and 45, Trade Me's API. Trade Me changed its API in 2026: it's now only for in-trade sellers to list and manage their
own listings and get updates, and bidding and buying through it has stopped. Ours is the same: for business members and
the software they choose, never buyer tools. A business member registers an application on API applications in My
Tyrebiter (agreeing to the new API terms); our team approves it within two business days (Admin → API applications, the
queue's, tech's), and until then only its own business can allow it, to build and test it. Business members allow it on
our own page (OAuth 2.0 with PKCE), to read, or to read and write (agreeing there to the seller terms for the listings it
makes). It then lists auctions, asking prices and Buy Now only parts, changes them, adds photos and a video, pays listing
fees from the member's balance or monthly invoice, lowers reserves, decides on bids and offers, takes listings down,
relists them, sends Fixed Price Offers, answers questions, updates sales and shipping templates, and reads what's
happened, each through the website's own rules. 1,000 calls an hour for each member through each application, as Trade
Me's; tokens kept as hashes, traded each time, and stopped by a new password, six months unused, or the member stopping
it. The reference is /developers/api. Not yet: a sandbox site of its own, and the first website's and the Expo app's
pages.

## Stage 6, part 13: market insights (built)

Migration 141, register section 90. Rory (26 December 2026 in Auckland, "Okay next please" after Trade Me's API): rows 43
and 77, Trade Me Motors' Delve and MyListings. With the Ultimate dealer package, a business's dashboard has Market
insights: the market around it from every listing on Tyrebiter, worked out each night (what's for sale and how long it's
been up, what sold and how quickly, the days supply, prices, views and watchlist adds), for its own state or all of
Australia, by category, type, make and model, age group, fuel and dealer or private; beside it the business's own, and
how quickly it sells against similar listings; what's selling, what's sitting and where the gaps are (a model opens its
age groups); each month's trends for 12 or 24 months; what changed between the last two full months; by state, type and
fuel; and a spreadsheet. Every store's stock page and spreadsheet now show each listing against similar ones (MyListings):
how many are for sale, their average asking price, the days supply, and how quickly similar ones sold and for how much,
with a tip when its price is well above the rest. Sums only, never who; an average only from 5. Not yet: market data from
outside Tyrebiter, and pricing tools.

## Stage 6, part 14: sales that fall through, and refunds (built)

Migration 142, register section 91. Rory (26 December 2026 in Auckland, "Okay next please" after market insights): row
52, Trade Me's refunds. A seller tells us a sale has fallen through from the sale in My listings (on the website and both
apps), within 45 days: the buyer hasn't paid by the day it was due, has pulled out, or hasn't been in touch for 2 business
days, they've both agreed to cancel it, or something else. We ask the buyer to confirm, as Trade Me does: before it's
paid, it's cancelled if they agree or don't answer within 3 days, and our team decides only if they say they still want
it; once it's paid, only a sale they both agreed to cancel, once the buyer confirms it, and the seller refunds them. When
it's cancelled, the item is ready to list again free (a Buy Now only purchase's items go back on the listing) and any
success fee comes back. One refund flow now covers every fee of ours (a listing fee or promotion, a success fee, a month
of a store, a top-up or cash-out fee, a monthly invoice's charge), in part or in full, back the way it was paid: to the
balance, to the card through Stripe, or off the monthly invoice, with why, an adjustment note for a fee that had its own
tax invoice, the month's GST receipt for the rest, and the books and Stripe's record kept in step. Members see their
refunds on the Balance page; staff refund from a member's or a listing's page, and a card refund that doesn't go through
comes back to them. The terms' version is 26 December 2026. Not yet: Trade Me's Buyer Protection (row 46: we hold no
member's money). For Rory: Trade Me stopped charging casual sellers a success fee from 10 March 2026.

## Stage 6, part 15: help writing a listing (built)

Migration 143, register section 92. Rory (26 December 2026 in Auckland, "Okay next on the plan" after refunds): Start a
listing's "a suggested price and an AI-written description". On List an item's details step, on the website and both
apps, "Write it for me", as Trade Me Motors' AI description tool works: the seller picks what's true about it (its
condition, its history, what it's good for: each category's own, up to 8) and adds anything else buyers should know, and
Claude writes a description from that and the details they've entered, for them to check, change and use (or write
again); it uses only what it's given, never the price, shipping, payment or contact details, and a business's never says
its buyers have no rights. Nothing is kept. On the price step, the price guide, as Trade Me's Price Suggester and Motors
price guide work: what similar listings sold for on Tyrebiter in the last 12 months, how many similar auctions sold and
what those that sold started at, and what's for sale now, each from 5 listings or more, with what "similar" means, a
button to use the starting, asking or Buy Now price it suggests, and the searches to look at them; a guide, never a
valuation. Help and Privacy say so; the terms are unchanged. Not yet: a description from the photos, and the first
website's and the Expo app's List an item.

## Stage 6, part 16: hotspots and the background blur on 360° spins (built)

Migration 144, register section 93. Rory (26 December 2026 in Auckland, "Okay next please" after help writing a
listing): the rest of Trade Me's Dealer 360°, the plan's Photos row. Feature hotspots: a business marks up to 12 on a
spin and 12 on its inside, each a feature (blue) or wear and damage (in the urgent colour), in its own words with one of
the listing's photos or a YouTube video of it if it likes (Trade Me's carry a video too); on the spin a hotspot follows
what it marks round a few pictures, inside it sits where it was placed. Buyers press a dot, or its name in the list under the spin, on the new website and in both apps; the
words follow the listing's rules (no contact details, and never that buyers have no rights), the automatic checks read
them, and our team can take one down, saying why. The background blur, as Trade Me's optional add-on: a business blurs
a spin of the outside as it saves it (or its owner or a manager makes that the choice for every new spin), or later;
small copies of the spin's pictures go to Google Cloud Vision, which finds what's listed in each, the blur is drawn on
the dealer's device (by our server since part 43), checked in a preview, and kept beside the plain pictures, so it comes off at any time. The seller
terms, Help and Privacy say so (the terms keep their version). Not yet: hotspots through stock files and dealer
software, and the first website's and the Expo app's.

## Stage 6, part 17: price tests on listing fees (built)

Migration 145, register section 94. Rory (26 December 2026 in Auckland, "okay next please" after hotspots and the blur):
the plan's Listing fees row, Trade Me's price tests (its fees pages: from time to time it tests new pricing by raising a
price or offering a discount, for a limited time, so some members are offered a different price than others). On Admin →
Prices, finance staff try a listing's package or promotion at another price (up to 12 at once, in every category its
prices are for or only some) for 1 to 8 weeks with 1% to 50% of members chosen at random from their account number
alone; everyone else pays the usual price. It's checked first (nothing done), then planned. A lower price can start
tomorrow; a higher one is emailed to its test group when it's planned and can't start for 14 full days, as the Terms
promise of a rise, and only those told pay it. The plan picker, on the website and in both apps, shows a member their own
price with the usual one beside it ("Usually $39") and a line saying why, and every way of paying charges exactly that;
a listing a dealer package covers is never in a test, and a free relist stays free. Staff see each group side by side
(how many saw their prices and listed, our fees per member, what each chose), with "too early to tell" until each group
has 100 members, and stop a test at any time, saying why. The seller terms, Help and Privacy say so (the terms keep their
version). Not yet: tests on the success fee, top-ups or cash-outs (Trade Me tests those too), and the first website's and
the Expo app's plan pickers.

## Stage 6, part 18: video ads in search results, and the skyscraper (built)

Migration 146, register section 95. Rory (26 December 2026 in Auckland, "Okay next please" after price tests): the plan's
Display ads row, Trade Me's "Video in-search", its 640 x 360 in-search banner and its 160 x 600 skyscraper. A seventh
spot: the first ad place among the listings in search results and on category pages, on desktops and tablets, shows a
large banner (640 x 360) or a video of up to 30 seconds. The video plays with the sound off once half of it is on screen,
stops when it isn't and at the end, and has buttons to pause it, play it again and turn the sound on; it waits for people
who've asked their device to reduce motion or save data, and its banner shows before it plays and whenever it can't.
Staff upload an MP4 (H.264 with AAC sound or none, 16:9 from 640 x 360 to 1920 x 1080, up to 4,000 kbps and 16 MB): the
API reads it, keeps only its picture and sound (where it was made and the rest taken out) and makes it start at once,
without re-encoding it; a video has its own checks before it runs (it makes sense muted, nothing flashes, its sound at
-18 LKFS). It's bought by the thousand views and aimed as a native ad is, and never takes the place from an advertiser
who booked the spot between results by the day or week; a phone gets that banner as before. Its plays, how far through
people watched and the seconds watched are counted as totals (never who, and nothing for a browser that asks not to be
tracked), in the advertiser's report, spreadsheet and email. Beside the results, the rail is a 160 x 600 skyscraper from
1,200 pixels and the 300 x 600 half page from 1,440. Privacy, Help and Advertise with us say so (the terms keep their
version). Not yet: video in the apps (Trade Me's runs on desktop), a second in-search place for video, and online
booking.

## Stage 6, part 19: card payments Stripe blocked as too risky (built)

Rory (26 December 2026 in Auckland, "Okay next" after video ads): the last Next note of the Payments rows. Stripe Radar
blocks a card payment it rates as too risky (its default rule for the highest risk, or one of its rules); Trade Me holds a
card payment it suspects isn't the cardholder's until they verify it. We hold no member's money, so Stripe's block stands
and now counts: each card payment to us Stripe blocked is kept once (from Stripe's message that the payment failed, or
matching with Stripe when that never came), with whose it was, what it was for, the card tried (Stripe's code for it,
never the number) and why. It adds to the member's risk score for 90 days, each card once (30, 50 for two cards, 60 for
three or more), links the accounts a card is tried on (one tried on an account we closed is found as it's tried), and
our team sees it on the member's staff page. Never a bank's decline or Stripe's Adaptive Acceptance, which aren't about
fraud. Kept 2 years. Privacy and Help say so (the terms are unchanged). Migration 147, register section 96. Not yet: a
bank's decline of a lost or stolen card as a reason of its own, Radar for SetupIntents, and the first website's staff
pages.

## Stage 6, part 20: promotions for Premium and Ultimate dealers (built)

Rory (27 December 2026 in Auckland, "I want to get all the functionality done first"; his choice, "Include both in
Premium and Ultimate"): the plan's row 56, paid places for dealers, the first half. Trade Me's Recommendation Advantage
and Discover More Buyers. A business with a Premium or Ultimate dealer package, while its store is on show, gets the
first place in our weekly email of listings you might like (only for one of the member's own matches, marked Sponsored,
and the email says so; nobody pays for the rest), and an email about the business, for it, to a member who watches one
of its live listings or looks at one a 4th time (30 minutes apart): its other live listings, its tagline, its legal name
and ABN, and a link to its store page, an hour on, from 9 am to 8 pm on the member's own clock, at most once a business
every 30 days, one a day and three a week, never to its own team; a row of its own in the alert settings, by email only,
and the unsubscribe link. The business sees how many of each went out on its Offers page, never to whom. The terms
(section 14), seller terms (section 11), Help and Privacy say so, version 27 December 2026. Migration 148, register
section 97. Not yet: Dealer Ads (part 21), and the first website's and the Expo app's Offers page.

## Stage 6, part 21: Dealer Ads (built)

Rory (27 December 2026 in Auckland; his choices, "Trade Me's prices in AUD" and remarketing "Yes, like Trade Me"): the
rest of row 56. Trade Me's Deal Booster: a business's own ads, for a business whose store is on show, on the home page
and in search results (the search spot, the large spot or a native ad), bought by the thousand views from $1,230 + GST
and at least $410 + GST a month (Trade Me's at A$0.82 to the dollar), booked by our team (Admin → Ads, or "Book a Deal
Booster" on Admin → Stores). It's aimed at pages as every campaign is (categories, states, price range), and to an
audience: someone searching near one of its postcodes, a member whose account's postcode is one of them, or a member who
looked at the business's listings, or listings of the same category, make and model, in the last 30 days. A member's own
audience is worked out only when their own browser or app asks; every ad's "About this ad" says why it's theirs and
links to "Show me ads based on what I look at" on Recently viewed, on the website and in both apps; the business never
learns who saw it. Its Dealer Ads are on its Offers page, and its report is every advertiser's. Terms (sections 5,
11 and 14), Help and Privacy say so. Migration 149, register section 98. Not yet: booking and paying online, and the
first website's and the Expo app's.

## Stage 6, part 22: photos at the size they're shown, and the fixes from the look (built)

Rory (27 December 2026 in Auckland, "Start on the next step to get it up to Trademe spec"): build 1 of the forensic
comparison with Trade Me (the doc "Tyrebiter against Trade Me: forensic comparison", 22 builds in order). Trade Me serves
its photos through Fastly's Image Optimizer, so each is made at the size it's drawn; ours now are too: a listing's photo
or a store's picture asked for at one of seven widths, on the website (every photo with a srcset), in both apps (at the
size they measured) and in emails, with the edge shielded from Sydney as the optimizer needs (row 87; a paid add-on of
Fastly's, on at launch). The four other fixes from the look: search results fill their column on a desktop, the phone
listing's pay line wraps cleanly and names the amount once, the bid count shows once, and the website's first download
is back to 485 kB. The website's fonts moved to /fonts/ (Fastly sends /media/ to the photo bucket). Register section 99.

## Stage 6, part 23: Make an offer, with counter-offers (built)

Rory (27 December 2026 in Auckland, "Okay next please" after build 1): build 2 of the comparison. Trade Me's Make an
Offer: a private seller lets buyers offer less than the price on a listing that's still open (an auction until bidding
meets its reserve, a Buy Now only listing of one or several, an asking price), on when they list unless they turn it off,
free for both. A buyer offers whole dollars, says how they'd get it, and has up to seven offers on a listing, one at a
time, each good for 24 hours; the seller accepts it, declines it or sends one counter-offer, which the buyer answers in
24 hours. An accepted one is a sale at that price: the listing closes (an auction's bidders are told it's sold, never
for how much), and the purchase page takes over, with how to arrange it between them for an asking price. An offer
closes by itself, saying why, when the listing sells, comes down or changes. On the new website and in both apps, with
the offers on the listing's staff page. Migration 150, register section 100. Different on purpose: an offer (and a
counter-offer) can be taken back until it's answered, as Australian law allows and our bids do. A vehicle's background is
checked again as an offer on it is accepted (part 34). Not yet: the first website's and the Expo app's.

Found and fixed on the way (migration 151): a marketplace seller confirming they'd been paid also set off the agent
model's messages (that we'd been paid, a release code, storage), and bidding went up by a truck auction's $100 steps; it
goes up by Trade Me's steps now, in whole dollars.

## Stage 6, part 24: the last of Trade Me's bidding rules (built)

Rory (27 December 2026 in Auckland, "The bids in the last 2 mins add 2 mins I want that not 10 way too long then build 3"):
the first half of build 3 of the comparison. A bid in an auction's last 2 minutes adds 2 minutes to its close, every time
(it was 10 and 10). While bidding hasn't met the reserve, a maximum at or below it goes in as the bid in full, and a higher
one goes in at the reserve; with the same maximum, the one set first stays in front. And an auction's Buy Now goes once
bidding meets the reserve or, with no reserve, at the first bid, and comes back if a withdrawal undoes that. On the
website, in both apps, and in the terms and Help. Migration 152, register section 101.

Found and fixed on the way: a page that was already open never showed a withdrawal, and for a few seconds after a bid it
could tell the member who was leading that they'd been outbid (both from telling an old copy of the listing by its number
of bids). Every copy is numbered now, and a bid's answer carries the listing as it left it.

Next: the second half of build 3 (part 25, below).

## Stage 6, part 25: saved searches that say how many are new (built)

Rory (27 December 2026 in Auckland, "… then build 3"): the rest of build 3 of the comparison. Trade Me's app shows how many
listings are new on each of a member's saved searches since their last visit; ours does on the website and in both apps:
on the home page and Discover ("Your saved searches", those with something new first), on the watchlist, and on a screen
of their own in the apps (an alert about new matches opens it). Opening one puts its new listings first, each marked "New
listing" (never "New" alone: the listing's new, not what's for sale), and says how many there are. The counts are worked
out by the search's own rules, in the database or the search engine, so they're what the results show; the apps ask again
each time the member comes back to them. Migration 153, register section 102. Not yet: the first website's and the Expo
app's.

Also from this part: coming back to either app after being away asks again what's on Discover and the watchlist (it used
to show what was there when they left).

Next: bids beside auto-bids (part 26, below), the category from the title (part 28), dark mode (part 31), tablet and
Chromebook layouts (part 32), then the comparison's order: the apps catching up, background checks; with the availability calendar
for the ad spots, customer analytics, month-end and the smaller additions (Book a Courier,
sampling listings Claude passed, waiting times) after it.

## Stage 6, part 26: bids and auto-bids, with a limit on a bid (built)

Rory (27 December 2026 in Auckland, "Both if someone clicks autobid then it just bids up to the amount you have autobidded
but also there has to be a limit too the plain bid"): a member types one amount. It's a bid, and all of it goes in; or they
turn on Auto-bid, and it's the most they'd pay, which we use a step at a time to keep them in front. A bid can be no more
than ten times the price now, or $1,000 while the price is under $100 (Trade Me refuses a bid that's too high, but doesn't
publish its figure, so this one's ours), never what Buy Now asks or more while it can be used, and never from the member
who's already in front, unless there's a reserve to meet. An auto-bid has no limit, and can go up or down. On the website
and in both apps, on a listing and in the watchlist's quick bid, and in the terms and Help. Migration 154, register section
103. Not yet: the first website's and the Expo app's switch (they set auto-bids).

Found and fixed on the way: the amount being confirmed could change if someone else bid meanwhile (it's held as they read
it now), and an Android switch that was off had no knob you could see.

## Stage 6, part 27: in our own words (built)

Rory (27 December 2026 in Auckland, "remove Trademe wording from everywhere"): Trade Me's name is out of everything people
see (52 places in the terms, seller terms and Help, and more on the dealer, staff and developer pages) and out of the
code, its tests and its guides, which say "the reference site". The rules are the same. Our own records keep it, because
they say what each rule is based on: `docs/`, `CLAUDE.md`, and the comments of the database's older steps, which are never
edited. `tests/unit/names.test.mjs` reads every file and fails if it comes back. Register section 104. The
repository is public until Rory makes it private, which he'll do before launch (27 December 2026); and Autobiller and Deal
Booster, names Trade Me uses too, are AutoPay and Dealer Ads now (part 30, below).

## Stage 6, part 28: a category from the title (built)

Rory (27 December 2026 in Auckland, "And then build 4"): the comparison's fourth build. Trade Me's app asks for a listing's
title first and suggests a category from it; ours made the seller find one of thirteen before anything else. Now Start a
listing opens with the title, on the website and in both apps, and offers up to three categories for it as it's typed, the
likeliest first, each with its picture and kind ("Cars, Ute"). The seller chooses one, or any from the whole list under
them. Nothing is chosen for them, because a category can't change once the listing's live. The year, make and model in the
title are filled in on the next step, only where they're empty, and the step says so.

It's rules, not AI: the search bar's own words, with lists of what people call things in a title. So "HiLux tail lights" is
a car part, "2018 HiLux SR5 with canopy and tow bar" is a ute, "2018 HiLux canopy" offers both, and "Honda generator" says
it doesn't tell us and leaves the list. More than 500 titles, each answer read through by hand, hold the rules on the
website's side and the API's. The title isn't kept unless the step is saved. No migration; register section 105. Not yet:
the first website and the Expo app.

Found on the way: the details step offered "2018 Toyota HiLux" in place of a title that already said more than that. It
only offers one now when theirs leaves something out.

Trade Me Motors also has places for boat parts and accessories, and for motorbike parts and gear. So does ours now (part 29,
below).

## Stage 6, part 29: places for motorbike parts, motorbike clothing and boat parts (built)

Rory (27 December 2026 in Auckland, "Yes seperate catergories like Trademe"): three new categories, so there are sixteen.
Motorbike parts & accessories, Motorbike helmets & clothing and Boat parts & accessories (outboards too) sit beside Car parts
& accessories and Car stereos. The five are "parts and gear", and all follow the rules car parts already had: free to list, a
success fee when one sells, by auction or Buy Now, with a condition, a quantity and shipping. A car or motorbike part says
what it suits; clothing, boat parts and stereos have a brand of their own. Searching one shows "Also see" for what goes with
it (motorbikes, their parts, their gear). The search bar, the title's suggestions, the photo search, stock files, the online
shop and both APIs all know them. On the website and in both apps. Migration 155, register section 106.

Found and fixed on the way: the website's pages had a thin white margin round the edge of the screen, Refine's row ran off the
side of a phone, and a Buy Now only listing's top button said "Place bid".

## Stage 6, part 30: two names of our own (built)

Rory (27 December 2026 in Auckland, "Find us names that mean the same thing that Australians will understand"): what was
Autobiller is AutoPay, which is what Telstra and Westpac already call it, and what was Deal Booster is Dealer Ads. They're
changed everywhere: words, web addresses, code and the database. Nothing else about either changed. Neither has been searched
for on IP Australia's trade mark register yet: that's for before launch, with Tyrebiter's own name. Migration 156, register
section 107.

## Stage 6, part 31: dark mode in both apps (built)

Rory (27 December 2026 in Auckland, "And next build 5"): the comparison's fifth build. Trade Me's apps go dark when the phone
does. Ours do now, on Android and iPhone, changing as the phone changes, with no switch of their own. The bright flavour
colours stay exactly as they are day and night, because they're what makes it ours; the greys around them trade places. One
list of colours (`src/lib/appLooks.ts`) says what each is for and is written into both apps, and a check holds every pair of
words and what's behind them to the accessibility standard. Every Android screen was looked at in both looks, and 24 of them
are drawn at night on every change. The website stays light. No migration; register section 108.

Found and fixed on the way: links and quiet words in the yellow and green boxes were too pale to read easily, on the website
too; the edge of a box that isn't ticked was nearly invisible; and the numbered steps after a sale didn't line up.

The iPhone app had only ever been compiled, never seen running, because this workspace has no Mac. GitHub's Macs open it now:
a second app, never shipped, made from the app's own sources, opens 47 screens on a simulator on the API's saved answers and
photographs each, by day and at night (`ios/Pictures`, the workflow "iPhone pictures", run only when it's asked). Every
screen opened and none stopped the app. The pictures showed what compiling can't, most of it on Android too, all put right:
fields and buttons in grey boxes that nobody could see ("Your details"), the results' buttons on three lines, categories with
their names cut off, a loan term off the edge, boxes side by side at different heights, and what scrolls running under the
iPhone's clock; and buttons nobody could read until they could be pressed ("Place bid of $1,100" was white on white until
both boxes were ticked), which are grey with quiet words now, as on the website. Some words went with it, on the website as
well: a bid says its day as well as its time, a mobile is written with its spaces, the watchlist's reminder choices say what
they're for, and a Buy Now only listing no longer says "If you win".

## Stage 6, part 32: tablets, Chromebooks, folding phones and phones on their side (built)

Rory (28 December 2026 in Auckland, "Okay build 6 now please"): the comparison's sixth build. On a tablet both apps were a
phone's screen stretched wide. Now each lays itself out by the size of its window, whatever it's on: the four tabs go down the
side, a listing's photos sit beside its price and bidding (which stay in sight as the page goes by), the filters stay beside
the results, My Tyrebiter's menu stays beside its pages, and listings go as many across as fit. Words and boxes stop at a
width that can be read. An iPhone can be turned on its side, which it couldn't before; a folding phone opened out is a small
tablet; and a window on a Chromebook or an iPad can be dragged to any shape without losing what's half typed. A phone held
upright looks as it did.

Also from this part: a listing's photos open over the whole screen, to be pinched or double-tapped closer (neither app could
do that before); rows that are swiped have arrows for a mouse; and a keyboard searches, starts a listing, loads the page again
and changes tabs with the same keys in both apps. One list of widths (`src/lib/appLayout.ts`) is written into both apps, and a
check fails if a screen is ever laid out by the kind of device instead. No migration; register section 109.

Not yet: tried on a real tablet, iPad, Chromebook or folding phone (that's with the testing before launch), and two windows of
the app at once on an iPad.

Found and fixed on the way: two of the code's own checks (the apps' looks, and the parts categories) had never been run by
GitHub, only here, because each new one had to be added to a list by hand. Every check in the folder is run now.

Next: the comparison's seventh build, the apps catching up with the website (shipping templates, paying fees by saved card or
on a monthly invoice, dispute reports).

## Stage 6, part 33: the apps catch up (built)

Rory (28 December 2026 in Auckland, "okay next build 7 thanks"): the comparison's seventh build. Three things the
website did that the apps couldn't, now in both, in the website's words and by its rules:

- **Shipping templates.** My templates from My listings: each as a listing on it says it, made and changed on a page of
  its own with every part the website asks for (where each cost delivers to, handling time, order cut-off, delivery
  times, combined shipping), put on many listings at once, and deleted, asked first. In List an item, choosing one fills
  the shipping step.
- **Paying our fees.** A listing's fee and its promotions are paid from the balance, on a business's monthly account,
  with a saved card (the phone checks it's them, then the bank if it wants to), or with a new card. A listing a dealer
  package covers says so and costs nothing. A business's "Monthly invoicing" is in My Tyrebiter and opens on the
  website, where it's asked for.
- **Dispute reports.** A buyer files one from their purchase with pictures, and both sides read it, answer it and add to
  it in the app, whichever they're told about it on; the buyer closes it once it's sorted.

A free promotion our team gives shows on My listings, which it didn't in the apps. No migration; register section 110.

Found and fixed on the way, most of it on the website: a listing paid for by card stayed a draft if the page was closed
while the bank was still checking (Stripe's own message lists it now); a seller paying by card was told their listing
would be checked first, which it isn't; a fee that went on a business's account said it came off its balance, and one
with nothing to pay talked about a tax invoice; a template lost a delivery time picked before its cost had a name, and
always said its cut-off in Brisbane time; choosing a template didn't show that one of its costs only delivers to one
state until the draft was opened again; a business adding a video to a new parts listing was told it needed the store it
already has; closing a dispute report said "Keep waiting" on the button that keeps it open; and a box to type in, or a
quiet button, couldn't be seen inside a grey box (it's white there now, as in the apps).

For Rory, before the iPhone app goes to Apple: Apple may say a listing's promotion has to be bought through Apple, which
takes a share. Trade Me's app takes a card for its fees as ours does, and from 1 March 2027 a court's orders stop Apple
insisting on it in Australia, unless Apple's appeal changes that (section 110 has what to check and what to do if it
says no).

Not yet: a video on a dispute report, and changing feedback once after a dispute is sorted out, as Trade Me allows.

Next: the comparison's eighth build, background checks run again when an offer is accepted (part 34, below).

## Stage 6, part 34: background checks on vehicle listings, run again when an offer is accepted (built, off until there's a supplier)

Rory (28 December 2026 in Auckland, "Okay build 8 next please"): the comparison's eighth build. As Trade Me checks every car
listed on it, a car, motorbike, truck, bus, caravan, trailer or horse float listed here shows a background check under its
photos: whether it's recorded as stolen or written off, whether it's registered and, with Standard or Premium (or for
$3.30 on Basic), whether money is owing on it, with the day the records were read and the end of the VIN they have. From
Australia's records: NEVDIS, the states' own exchange, and the PPSR.

- **Selling.** Start a listing asks for its number plate and state, or its VIN. My listings shows the seller what buyers
  see, what's behind it (who money is owed to, or what vehicle the plate belongs to) and what to do; they can buy another
  check (part 36), or add the money owing check.
- **Buying.** An offer or a counter-offer being accepted has it checked again first, for stolen and money owing; if
  something new turns up there's no sale, its offers close, and both sides are told. Bought any way, the purchase page has
  what was recorded and the whole VIN, with the PPSR search to make before paying.
- **Recorded as stolen.** Nobody can bid on it, buy it, offer on it or reach its seller, its auction doesn't sell when it
  closes, and our team hears straight away. Nobody, our team included, can type a result in or change one.
- **Stock files, dealer software and the API** take the VIN and the state; the automatic parts (search's "never written
  off", bidders told when a record changes) follow the records.

On the new website, in both apps and on staff's pages. Migration 157, register section 111. It's all off until a company
that may read the records is connected (`IVehicleChecks`; `infra/README.md` step 21): nothing's asked for, sold or shown
until then, and it shows in development with made-up records (`Checks:Supplier` "test").

For Rory, Decision 2: InfoAgent (03 9917 3716) is the one to ring first. It's an authorised NEVDIS broker with one API for
all of this, by number plate or VIN, watches a vehicle for 14 days after a PPSR check, and has a free test environment; its
price for each check is by quote. Section 111 has the others and what to ask for in writing.

Not yet: the supplier's own part; filling a listing in from its number plate; reading the records again when an auction closes
or something is bought with Buy Now; the first website's and the Expo app's.

Next: the comparison's ninth build, safety and fuel ratings (part 35, below).

## Stage 6, part 35: safety and fuel ratings on car listings, with a safety filter (built; fuel off until the guide says yes)

Rory (28 December 2026 in Auckland, "And then build 9"): the comparison's ninth build. As Trade Me shows a car's safety stars,
fuel use, a year's fuel cost and its emissions on its listing, with a filter for the fewest safety stars.

- **On a car's listing.** Its stars from the Used Car Safety Ratings: how well it protects its driver, how well it protects
  other people, and how well it avoids a crash against cars its size, with the model and years they're for and whether
  its edition names it one of its Safer Picks. A car that could be either of two versions shows both. One that isn't in the
  ratings says so and links to ANCAP. Matched by itself from the listing's make, model, year and type, and again when they
  change.
- **Search.** Refine has a safety rating for cars: 3 stars or more, 4 or more, or 5. "4 star safety Corolla" can be typed
  too, a saved search keeps it, and Compare shows the ratings side by side.
- **Fuel.** Litres (or kWh) every 100 km, a year's cost, CO2 and an electric car's range, from the government's Green
  Vehicle Guide. Built, tested with made-up figures, and off until the Department agrees (`IFuelGuide`; `infra/README.md`
  step 23).
- **Staff.** Admin → Car ratings: how many cars on sale are rated, the ones that aren't, the fuel prices a year's cost is
  worked out on, and turning the ratings off. On a car's staff page, taking wrong ratings off its listing, saying why.

On the new website and in both apps. Migration 158, register section 112. The safety ratings are the 2021 edition: the newest
published under a licence that lets a business use it, credited in Help. For Rory, two emails before launch: the Green Vehicle Guide's, and one
for the 2026 safety ratings (section 112 has both).

Not yet: those two; ratings on the makes and models pages; the first website's and the Expo app's.

Next: the comparison's tenth build, the history report, the pre-purchase inspection and Find a mechanic (part 36, below).

## Stage 6, part 36: checks paid for by the listing; a history report, an inspection and a mechanic before you buy (built, off until there's a company behind each)

Rory (28 December 2026 in Auckland): "The checks are going to be built into the listing prices never free automatic … We are
launching in June … Move onto build 10", the comparison's tenth build.

**Every check is paid for** (migration 159, register section 113). A listing's price pays for one background check as it's
listed and one more as an offer on it is accepted; a dealer package pays for the listings it covers, up to twice its number in
any 30 days. A listing put up again free keeps the check it had, for 90 days. Another check is $6.60, read straight away, and
given back in full if the records can't be read. Our team types in what the supplier charges on a new page, Admin → Vehicle
checks: until every price covers its checks they stay off, the page says which price falls short, and a price can't be set or
tested below what its checks cost. The page also counts what was read each month, what paid for it, and what it cost us.

**Before you buy** (migration 160, register section 114), under the background check on a listing, as Trade Me has them:

- **Vehicle history report**, $24.95, on a listing or on any vehicle by its number plate or VIN. Whether it's stolen, every time it
  was written off, money owing with the PPSR's own certificate, its registration, the kilometres recorded over time (and
  where they go down), what it is, and the times it's been listed here. Ready in seconds, kept in the buyer's account, saved
  as a PDF, and refunded by itself if the records don't have it. Sold on the website; the apps open it there and show what's
  been bought.
- **Pre-purchase inspection.** Who can look at it where it is, what each one checks and its price, booked and paid for on their
  own site with the listing's details filled in.
- **Find a mechanic.** The businesses on Tyrebiter with a workshop near a suburb or postcode, nearest first, with how to reach
  each and its repairer's licence where the state wants it shown; then a company that books one online.
- **A small fix with it.** A private seller at the limit of three vehicles in 12 months is told before they pay for a fourth
  listing; it used to be said after.

On the new website, in both apps and on staff's pages (`IVehicleReports` beside `IVehicleChecks`; `infra/README.md` steps 21 and
24). In development all of it shows with made-up records and companies.

For Rory, section 114 has who to ring: InfoAgent for the records and the reports, Carinspect for inspections, AutoGuru for
mechanics, and what to ask each. The prices ($6.60, $24.95 and the listing prices) are his to change on Admin → Prices.

Not yet: the companies themselves; buying a report inside the apps; "near me" on Find a mechanic; the first website's and the
Expo app's.

Next: the comparison's eleventh build, Value my car (part 37).

## Stage 6, part 37: Value my car (built; by number plate off until there's a valuer)

Rory (28 December 2026 in Auckland): "Build 11 please", the comparison's eleventh build. Trade Me's page takes a number plate and
kilometres and shows the lowest, middle and highest prices of cars like it. Migration 161, register section 115.

- **By make, model, year and kilometres**, free, with no log-in: what ones like it have sold for on Tyrebiter in the last 12
  months, as a lower, middle and higher price, with how many sales it's from and what ones like it are for sale for now. Cars,
  utes and vans, motorbikes, trucks, caravans and boats. Never from fewer than 5 sales: with fewer it says so.
- **Each price adjusted first.** Every night our own sales are asked what a year and 10,000 km are worth in each category; once
  there are enough, each sale is moved to the year and kilometres asked about before the middle's taken. Anything recorded as
  written off is left out. Start a listing's price guide is the same sums, so the two always agree.
- **By number plate**, from an outside valuer, once Rory's picked one: what the plate is, down to its version, and what it's worth.
  Only for members who've topped up, 3 each in 30 days, never past the most our team says to spend in a month. The plate's gone
  after 30 days.
- **Selling or buying.** Selling: start a listing with its details filled in. Buying: ones like it for sale, an inspection, a history
  report. And what makes one worth more or less.
- **In the menus once it's useful**: when our sales can price 20 models, or a valuer's connected, or our team turns it on (Admin →
  Vehicle checks, which also has the valuer's cost, the month's most and what's been spent). Each make and model page links to it.

On the new website and in both apps. `IVehicleValuer` (`api/src/Tyrebiter.Api/Services/PlateValues.cs`), with a made-up one for
development; `infra/README.md` step 25.

For Rory, section 115 has who to ring (InfoAgent first: one company for the records, the reports and this) and what to ask.

Not yet: the valuer; Trade Me's Dealer offer (a checked dealer inspects and offers to buy a member's car), which the comparison
didn't have and now does; the first website's and the Expo app's.

Next: the comparison's twelfth build, shipping estimates and Book a courier (part 38).

## Stage 6, part 38: shipping estimates and Book a courier (built; off until there's a courier company)

Rory (29 December 2026 in Auckland): "Okay build 12", the comparison's twelfth build. On Trade Me a seller works out what a courier
costs as they list, and books one from their sold items or to send anything else. Migration 162, register section 116.

- **What would a courier cost?** In List an item's Shipping step and on a shipping template: a bag or a box, its size and weight,
  and what it costs to each state's main city and a regional one. One tap puts the prices on the listing: a price for each state,
  main cities only, or one price Australia-wide. Parts and gear only, as they're what's shipped.
- **Book a courier** from a sale in My listings once it's paid for: the buyer's address and the parcel are filled in; choose a
  courier and the day they come, tick what couriers won't carry, and pay from the balance, a card or the monthly invoice. Then
  its label, what to do, its tracking number and where it's been. The sale's marked as sent when the courier has it, and the
  buyer sees where it is on their purchase.
- **A buyer can send one** for something they bought for pick-up: the seller's told when it's coming and gets its label. We
  found nothing like it on Trade Me. And any member can send anything else.
- **When the seller's still to send the shipping cost**, the prices are there to tell the buyer with one tap.
- **It pays for itself.** Paid for first, at the courier's price with 10% or $1.50 on top, whichever is more; never booked for more
  than was paid; what a courier charges on top later is passed on at exactly that, and more than $50 waits for a person. Our team
  sets what goes on top on Admin → Couriers, never below what a card payment costs us, and sees each month and each booking. The
  company's practice mode, which sends nobody, never takes a member's real money.
- **When it goes wrong**: cancel it until it's picked up and get everything back; tell us from the booking; our team's queue has it
  that business day. Site health says if the courier company stops answering.

On the new website and in both apps. `ICourier` (`api/src/Tyrebiter.Api/Services/Couriers.cs`): `TransdirectCourier`, written to its
public guide and not tried with a real account yet, and a made-up one for development; `infra/README.md` step 26.

Two small things put right on the way, everywhere: a sale of parts or gear no longer asks anyone to transfer a registration or
lodge a notice of disposal, and once a sale's paid for, the steps already done go.

For Rory, section 116 has who to ring (Transdirect first) and what to ask. The question that matters most is what they pay when a
parcel's lost, because the member's claim comes to us.

Not yet: the company; couriers for a connected shop's or dealer software's own orders; the first website's and the Expo app's.

Next: the comparison's thirteenth build, a dealer's special offers and finance offers, after a legal check.

## Stage 6, part 39: dealers' special offers and finance offers (built)

Rory (29 December 2026 in Auckland): "Okay build 13 now", the comparison's thirteenth build. On Trade Me Motors a dealer puts up to
three special offers on its vehicles (a free towbar, say), and with its Premium and Ultimate packages its own finance, with what it
comes to a week. Migration 163, register section 117, with the same packages.

- **A special offer**: a title, what buyers get, a picture and a link to the business's own page if it likes. A bright tile under the
  price on the listing opens it: what you get, its last day, who has to honour it, and a button that starts an email asking about it.
- **A finance offer**: a loan from one of the business's lenders. In "Before you buy.", in place of our own lenders' estimate, a
  buyer sees what it comes to a week on that listing's price, its rate and its comparison rate, all the same size, with the warning
  the law asks for straight under them. "About this finance" has every sum: the deposit, the fees, any final payment and what it is
  in all. They can ask the business about it, or still compare other lenders.
- **Up to three of each, one of each on a listing.** One can go on every listing it's for (from a year, between two prices), new ones
  included, and any listing can have another or none. Not on parts and gear, and finance never on anything under $3,000.
- **What it says is kept true.** The comparison rate can't be lower than its rate and fees come to. Rates and repayments can't go in a
  special offer. Every save needs the business's tick that it's right, and what each offer said is kept for 2 years. It has a last day
  up to 90 days away, with a reminder 3 days before.
- **Our team checks each lender** on ASIC's register before its finance shows, and again every year (the staff queue's "Lender to
  check"; Admin → Stores), and can take an offer or a lender off, saying why.
- **Finance enquiries** are their own kind in the leads inbox and its spreadsheet, and reach connected dealer software, with the offer
  the buyer was looking at. The form asks buyers to leave out their bank details, licence number and what they earn.

On the new website and in both apps; the business makes them on its dealer dashboard ("Special and finance offers": the owner or a
manager). It costs us nothing to run, and nobody pays us for a loan.

One thing put right on the way: Android's screens are checked in two halves now, because all 200 pictures at once want more memory
than a private repository's test machines have.

For the lawyer's final read, section 117 has three questions, above all what changes when the government ends the exemption most
dealers arrange finance under (it's said it will, with no date yet).

Not yet: applying for a loan here, offers from a stock file or dealer software, offers on search cards, and the first website's and the
Expo app's.

Next: the comparison's fourteenth build, price on application and prices plus GST, after a legal check of showing a price without GST.

## Stage 6, part 40: a dealer's price plus GST, and price on application (built)

Rory (29 December 2026 in Auckland): "Build 14 next thanks", the comparison's fourteenth build. Trade Me Motors lets its truck dealers
show a price before GST, and its truck and boat dealers list something new as "Price on application", with every dealer package.
Migration 164, register section 118, with the same packages.

- **Plus GST**, on trucks, buses and trailers, for a business registered for GST. The dealer types the price before GST and we add it.
  Buyers see "$45,000 + GST" and "Including GST $49,500" together, the same size: Australia's law asks for the full price wherever part
  of one is shown. Search, sale prices, finance, offers and listing fees all go by the full price.
- **Price on application**, on those and boats, only for something new: never registered, never used. The listing has no price, and
  "Ask for the price" starts the email. It comes last when a search is in order of price, and a price range leaves it out.
- **A dealer chooses it** on the Price step of List an item, on the website and in both apps, and sees what buyers will see before it
  goes up. A stock file (its own Price before GST column, or POA), connected dealer software and our API do the same.
- **It's shown everywhere a price is**: search cards, the listing, watchlists, Compare, finance, a dealer's own pages, staff's pages,
  emails and alerts. A check fails if any screen ever shows a price before GST by itself.
- **Prices that aren't the full one** are something our automatic checks look for now ("plus GST" or "POA" in the words of a listing
  with a price, or a price of $1), for one of us to decide.

It costs us nothing to run. Three things put right on the way: a truck's listing repeated its details under a second heading, a long
price on a phone could squeeze the words beside it, and in the Android app a finance estimate of three figures or more lost its
"Weekly" (a check now fails if words in that app could be cut without showing it).

For the lawyer's final read, section 118 has one question: whether a licensed dealer's price for a used truck, bus or trailer has to have
stamp duty and the transfer fee in it, state by state.

Not yet: drive-away prices, and choosing how a price shows on the first website or in the Expo app (both show it).

Next: the comparison's fifteenth build, the boosts a dealer can buy (part 41, below).

## Stage 6, part 41: boosts for dealers (built)

Rory (29 December 2026 in Auckland): "Build 15 see how Trademe does it", the comparison's fifteenth build. Trade Me Motors' dearest two
packages put a dealer's listings back at the top as they get older, and a dealer could buy 7 days above everybody; the one that was always
on became its dearest package. Migration 165, register section 119.

- **With the package**: Premium and Ultimate put each listing they cover back at the top of its level every two weeks, by itself, at no
  extra cost. The Boosts page shows the next to go.
- **A 7-day boost**, bought by a business with either package while its store's on show: everything it has up but cars, parts and gear
  comes before every listing that isn't boosted, and so does anything like that it puts up in those 7 days. One runs at a time, with one
  more lined up. Paid from the balance, on the business's account or by card; a tax invoice; never renewed by itself.
- **Afterwards** its page shows the views and leads its listings had, beside the same number of days before.
- **A$15 plus GST (A$16.50) a listing.** Trade Me doesn't publish its boost prices, so it's a week of the gap between its two dearest
  packages, which it does publish. It's a product in the catalogue, so Rory changes it on Admin, then Prices, with 14 days' notice.
- **Cars are left out**, because Trade Me stopped selling a car's place above the packages in July 2024 after dealers objected. One switch on
  Admin, then Stores, adds them, and another stops selling boosts.
- **Search says so.** Our default order's results say sellers can pay to be higher in it, on the website and in both apps, with a link to
  Help's full order. Every other order treats every listing alike.

It costs us nothing to run. Two things put right on the way: in both apps "Featured" went by an old setting and not by what a seller had
paid for, so some Premium listings weren't marked; and the pages and terms said Premium listings are shown first, which a dealer can now
pay to get past.

For the lawyer's final read, section 119 has one question: whether the terms are fair to a small business that ends its own boost early.

Not yet: a boost for one listing alone, and buying one in the apps (the dealer dashboard is on the website).

Next: the comparison's sixteenth build, a map on a dealer's page (part 42, below).

## Stage 6, part 42: a map on each business's page and its listings (built)

Rory (29 December 2026 in Auckland): "Okay next please", the comparison's sixteenth build. Trade Me's dealers can drop a pin on a Google
map in their listings. Migration 166, register section 120.

- **The business puts its own pin on**, on Your store under its address: we start it at its number or its street, and it drags the map
  until the pin's on its gate. A new address takes the pin off until it's put on again. Every store has it, whatever it pays.
- **Buyers see the map** on the store's page ("Where to find us.") and on each of its listings, on the website and in both apps (dark when
  the phone is), closer or further out in four steps, with the address and "Get directions". A listing kept in another suburb says so.
- **Search engines are told where the business is** too, from its pin.
- **Our team** can take a pin off that's in the wrong place, saying why (Admin, then Stores).
- **The map is ours.** The API draws it from OpenStreetMap's data, kept as one 2.2 GB file of Australia in our own storage, so no page
  loads anything from Google or Apple and nobody's told who's looking. There's no charge for each look: storage is about 5 US cents a month.
  GitHub makes a new one each quarter once it's set up (infra/README.md, step 27), and Site health says when it can't be drawn or it's old
  (`jobs.maps`).

Until that first map is made, or if it can't be read, the address and "Get directions" show without a picture, and nothing breaks.

Not yet: a map in the dealer directory, Australia's national address file (more pins starting on their exact number), and the first website
and the Expo app.

Next: the comparison's seventeenth build, taking a 360° spin in the apps (part 43, below).

## Stage 6, part 43: taking 360° spins in the apps (built)

Rory (29 December 2026 in Auckland): "Okay build 17 please", the comparison's seventeenth build. Trade Me's dealers take their spins in an
app of its own, Dealer 360°. Ours is in the Tyrebiter app itself, on iPhone and Android. Migration 167, register section 121.

- **Walk round it once.** A business's team opens 360° spins in My Tyrebiter, picks a listing (or types the stock number of something not
  listed yet) and presses Take a spin. The app knows how far round they've walked from the device's own motion sensors, takes 36 pictures by
  itself, says to slow down, hold it level or go back for a gap, and finishes when they're back where they started, in about a minute. A
  turntable, or a device without those sensors, goes by the clock.
- **Look at it, then use it.** It's turned by dragging, opened on the view they want first, and taken again as often as they like.
- **It sends itself**, or waits for a connection, for Wi-Fi if that's ticked, or for its stock number to be listed. Until then it's only on the
  device. Android sends with the app closed; an iPhone sends while it's open.
- **The inside, the hotspots and the blur** are all there too, as on the website.
- **The blur is our server's job now.** It was drawn in the dealer's browser, which a phone can't do well. The server already has the
  pictures, so nothing is sent twice, and the website and both apps ask for it the same way. Its price and its limits are what they were.

Not yet: tried on a real phone (with the testing before launch), a Ricoh camera joined straight to the app, an iPhone sending a spin with the
app closed, and the first website and the Expo app.

## Stage 6, part 44: Reviews & advice, and the New Car Showroom (built; a publisher and a data company can be added)

Rory (30 December 2026 in Auckland): "next is build 18", the comparison's eighteenth build. Trade Me has car reviews, news and buying and
selling advice on its own site, most of it from CarExpert, and its New Car Showroom is a link to CarExpert's. Ours take either his own
writers or a publisher, so neither waited for his decision 4. Migration 168, register section 122.

- **New, a demonstrator or used.** Every vehicle, boat and aircraft listed says which it is now, as parts and gear always have. Something
  that's been registered can't be listed as new, and only a business can list a demonstrator. Refine finds each.
- **The New Car Showroom** gathers the new cars and demonstrators businesses list, by make and model, with who's authorised to sell the make,
  what there is to read about it, and used ones. It opens by itself with the first one listed, and costs nothing to run. Our team can point
  it at a partner's site instead, as Trade Me does.
- **A data company's figures** go beside them once there's one: each model's versions, what each is like, and its whole drive-away price for
  a state on a day. A price more than a week old goes by itself.
- **Reviews & advice**: car reviews, news, features, and buying and selling advice, with a search, and reviews by make and model. Our team
  writes them on a staff page, or a publisher's come in from its feed each hour once it's agreed in writing. Each says who wrote it, whose it
  is, who lent the car, and who paid if anyone did.
- **Twenty guides to start with**, 11 on buying and 9 on selling, written for Australia and for how Tyrebiter works. They're drafts: someone
  on our team reads each one and puts it up.
- On the website and in both apps, with staff pages for the articles and the showroom.

Not yet: a publisher or a data company (whom to ask is in section 122), and the first website and the Expo app.

Next: the comparison's twenty-first build, the last of the staff tools (part 45, below). Its nineteenth, market data from other websites,
waits on Rory's decision 5 there, and its twentieth, the rest of advertising, on his ad prices (decision 6).

## Stage 6, part 45: the last of the staff tools, and typed searches that know places (built)

Rory (30 December 2026 in Auckland): "Okay next please", the comparison's twenty-first build. Five things, migrations 169 to 173, register
sections 123 to 127.

- **Typed searches.** What's typed is read by the API for every screen: "hilux under 90k", "utes in Toowoomba", "tippers within 100 km of
  4350", each part of it a filter that can be taken off. The search bar suggests towns and council areas. Pressing Enter used to look for
  the very words, on the new website and in both apps, and mostly found nothing: that's fixed.
- **How long members wait.** Each kind of thing that comes to our team, how many were dealt with, how many on time by when we'd told the
  member, and how long the usual one took, over four weeks, three months or a year. Nothing about who on the team did what.
- **A person checks some of what Claude passed.** Ten a week to start with, picked at random, so we know how often the automatic checks miss
  something and how often a flag is right, rule by rule.
- **Month-end.** What's left to do before a month is done, its figures, the GST for the activity statement, and closing it for good; then a
  report as a PDF and spreadsheets for the accountant.
- **Who comes back.** Members each week, each month's joiners up to a year later, what they do in their first 30 days, and whether buyers and
  sellers do it again. Totals only, from our own records, and never about fewer than 20 members.

Not yet: the first website's staff pages, and a page for each district.

Next: the comparison's twenty-second build, an Apple Watch app and Siri (part 46, below). Its nineteenth, market data from other
websites, waits on his decision 5 there, and its twentieth, the rest of advertising, on his ad prices (decision 6).

## Stage 6, part 46: buttons on alerts, Siri and the Apple Watch (built)

Rory (30 December 2026 in Auckland): "Build 22 please", the comparison's twenty-second build. Trade Me's app has Siri Shortcuts, and had a watch
app: its App Store page lists only the iPhone and iPad now, though its own page about its apps still names the watch. Migration 174,
register section 128.

- **Buttons on alerts**, in both apps: "Bid again" once they've been outbid, "Place bid" on something about to close, an offer's answers,
  "Answer" on a buyer's question and "Reply" in a chat. One about a bid or an offer opens that step, ready to check. An answer is typed in
  the alert itself. They show on a paired watch as well.
- **Siri**, on the iPhone, the iPad and the watch: how their bids are going, what's closing soon and how their listings are going, said
  there and then; and three that open the app at a search, a new listing or a saved search. It never bids or buys. Under the Android app's
  icon there are shortcuts to search, the watchlist, My listings and a new listing.
- **The Apple Watch app**, which comes with the iPhone app: what they're bidding on and watching with the next to close first, what's
  waiting for their answer and their latest alerts; bidding (the crown turns the amount), Buy Now, answering offers, questions and chats;
  and Closing next for the watch's face. It asks before anything binding, in two steps, and it's logged in by the iPhone, an hour at a time.

Not yet: tried on a real watch (with the testing before launch); an app for Android watches, which get the phone's alerts with their
buttons already.

Every build in the comparison is done but its nineteenth, market data from other websites, and its twentieth, the rest of advertising: both are
now build 33 of stage 7, built ready for the company and the prices to be chosen.

## Stage 7, part 1: a launch-day rush (built)

Rory (30 December 2026 in Auckland): "Next stage", as solid as Trade Me's and better. Migration 175; the test, what it found and its numbers are
in `tests/load` (its RESULTS.md).

A made-up Tyrebiter the size of a busy one (150,000 listings for sale, as many closed, 600,000 members) was hit with far more people than it
could take, through the real API and the real website, before anything was changed and again after.

- **Searching** never asks the database now: each server keeps what's for sale in memory, a second behind, from a small table the listing's own
  trigger keeps. The database's rules are still the rules, and tests hold one to the other, listing for listing.
- **A listing's page, a bid, a look**: each asks for less. A listing's card is read once whatever page it's on; a bid writes one row; looks,
  visits and ad views are added up and written together once a second.
- **Nobody holds up anybody else.** What anyone can see, members and the clock each have their own few connections to the database, bidders on
  one listing wait in line without holding one, and closing auctions never waits for the night's jobs.
- **When it's too much, or the database is away for a moment**, pages anyone can see are answered with the last copy, everything else says it's
  very busy, and it's all back a second after. An alert a company's too busy to take is tried for a day.
- **A new server takes nobody until it's ready** (about 3 seconds), and there are never more of them than the database has room for.
- **The website** draws a page that's the same for everyone once.

On one small shared machine: a search costs under 6 thousandths of a second of processor where it cost 457, 48 people looking round get 499 answers a second where
they got 8, 3,000 auctions closing together are all closed in 16 seconds with everyone told in 49, and every auction was right afterwards.

Not yet: the same test in Google Cloud before launch.

## Stage 7, part 2: when something breaks (built)

Rory (30 December 2026 in Auckland): "Next". Migration 176; how each part is broken on purpose, and what still works, is in
`tests/breaks` (its README); register section 129; CLAUDE.md, "When something breaks".

Everything Tyrebiter leans on was cut off, stuck and slowed, one at a time and in the middle of a rush. Ten things were wrong, and each is put
right on the website, in both apps, on the watch, in the API and at the edge:

- **The companies.** One that isn't answering (Stripe, texts, email, photos, alerts, couriers…) is left alone and asked again now and then, so
  nobody waits on it. One in trouble often still answers its front door, so that alone never counts as it being back. Members are told what isn't working and what still does, another way to pay or to log in is offered first, what's
  queued goes once it's back, and the status page says so by itself.
- **Money.** A card payment nobody answered about is found out about, never guessed at. Pressing twice never pays, bids or buys twice.
- **The database.** Gone or stuck, everyone's told within a few thousandths of a second instead of waiting up to 20 seconds; what's for sale can still be
  searched and pages still open from our last copy, which says when it's from; and it's all back the moment the database is.
- **Auctions.** When nobody could bid for two minutes or more, the auctions due to close then get more time by themselves, an hour to a day, and
  everyone's told. (Trade Me does this by hand, and not always.) On the full-size copy, a three-hour outage and its 994 auctions were
  put right in 3 seconds.
- **The website and the apps** keep trying by themselves. Nobody's logged out, told there's nothing for sale or told they did something wrong
  because we didn't answer. The apps show what you last looked at, even with no signal.
- **The edge** gives its last good copy of a page while we can't be reached, or a page of our own that opens the one you wanted as soon as it
  can.

The tests were run as if it were other days too (`tests/another-day.sh`: weekends, holidays, the nights the clocks change, June), as
a test with a day written in it passes until that day comes, and then nothing can be released. Four of the database's and one of
the website's would have failed between January and March; they hold on any day now.

A second city to carry on from is part 5.

## Stage 7, part 3: live prices, and closing on the second (built)

Rory (31 December 2026 in Auckland): "Okay next please". Migration 177; register section 130; CLAUDE.md, "Live prices, and closing on the
second"; what a crowd and a breakage showed is in `tests/load/RESULTS.md` and `tests/breaks/README.md`.

- **A bid is on every screen as it's made**: the listing's page, the watchlist, the seller's own listings, and cards in search that close within
  the hour; on the website, the iPhone, the iPad, the Apple Watch and Android. Nobody refreshes, and nothing asks over and over: each screen asks
  what's new and is kept waiting until something is, and Fastly asks us once for everyone looking at the same auction. With 900 people watching
  one auction on one small shared machine, half have each bid within 48 thousandths of a second of the button being pressed, and the last of
  them within 108. 5,000 through a stand-in for Fastly: half a second for the last.
- **Auctions close on the second they say**, by our own clock, which every countdown goes by too, however wrong a device's own is. They were closed at
  the clock's next minute before. 200 on the same second are closed on every screen in 2.1 seconds, 3,000 in 7 to 16 on that machine. A bid
  counts if it reaches us before the close, and the terms and Help say so.
- **On its own**: live prices run on small servers of their own, which can't take a payment or read a member's details. With them gone, stuck or
  not hearing of bids, every page looks for itself, as it always did, and is told straight away again once they're back.
- **A hole in privacy, closed.** Whoever was in front of an auction, and whoever won it, went out with the listing's data by their account number, the
  same on every listing, so somebody reading it could have followed one person from auction to auction. It's now the made-up name their bids go by
  on that listing alone.
- **Site health** says if auctions aren't closing on the second or live prices aren't getting round.

Not yet: the same on Google Cloud, through Fastly itself, before launch.

Next: build 26, putting a new version up without anybody noticing.

## Stage 7, part 4: safe updates (built)

Rory (31 December 2026 in Auckland): "Build 26 next please". Migration 178; register section 131; CLAUDE.md, "Safe updates"; setting it up is
`infra/README.md`, step 6; what rehearsing it showed is in `tests/updates/README.md`.

- **A new version goes up by itself, a few people first.** Once every check has passed on GitHub it's built and handed to the updater, which runs apart
  from everything it changes: the database's changes first, then the API and live prices, then the website, each put up beside the one before,
  tried where nobody can see it, then given to 5 people in a hundred, 25, 50 and everyone, about five minutes at each, and watched for half an hour more.
  About an hour and a half in all, on working days between 9 am and 3 pm in Brisbane.
- **It puts itself back if it's any worse**: more it can't answer, slower answers, a fault nobody's seen before, servers that stop by themselves. It's held to
  the version before over the same minutes, so a busy hour is never blamed on it. Everyone's back on the one before within a couple of minutes, our
  team's told why, and nothing anyone's done is lost.
- **Nobody's dropped**: a server that's told to stop finishes what it's been asked first; a page that's been open since before still works, finds its own scripts,
  and is started afresh by the next link pressed once it's too old; somebody watching a price goes on watching it.
- **The database never makes anyone wait**: a change that can't have what it needs within half a second steps back and tries again. Each one has to work with
  the version before as well, and GitHub runs that version's own tests on the new database before anything can go up.
- **Our team**: Admin → Updates follows one as it goes, holds them (a big sale day, say), sends one now or puts one back; and one can be put back from GitHub,
  on a phone, when nothing of ours is working at all. Site health says when one's been put back, is stuck, or has nobody looking after it.
- **The apps** go out through Apple and Google, a few people first there too; their guides say how.

Not yet: the same on Google Cloud itself, with the first version that goes up there.

## Stage 7, part 5: a backup city, and backups that are tried (built; off until Rory says)

Rory (31 December 2026 in Auckland): "Okay next please". Migration 179; register section 132; CLAUDE.md, "The backup city"; setting it up is
`infra/README.md`, step 29, and what to do when a city goes is there too; what rehearsing it showed is in `tests/cities/README.md`.

- **Everyone can be moved to Melbourne, and home again.** With nothing lost, at the press of a button (Admin → Backup city, an owner's): what's being
  done is finished, the two databases change places, and everyone carries on; for a minute or two in the middle nothing's taken, and whoever presses
  something is told to give it a moment. When Sydney's gone altogether, from GitHub: everyone's looking round Melbourne in seconds and bidding again
  a few minutes later (a minute and a half of that is waited out on purpose, so there are never two at once), with only the last few seconds before it
  went at risk. If it goes while everyone's being moved, that takes over from the move at once; and a move that can't wait is asked for so.
- **A person always decides.** The outside watcher texts whoever's on call; a cut in the line looks just like a city going, so nothing moves anyone by
  itself. Whoever does it is told first if Sydney still answers.
- **Never both at once.** Which city's in charge is said outside both of them, and one that's been cut off stops by itself. One that comes back does
  nothing until it's been given a new copy; then everyone goes home.
- **What may have been lost is owned up to**: on the status page, and to each member who'd just done something; no number's given out twice, no page is
  left showing a price that never changes, and auctions that should have closed in the dark get more time.
- **Backups that are tried.** Google's own are kept in Melbourne each night too; everything is sealed and sent to another company, for if Google itself
  goes (or our account with it); and once a month the newest of each is put back as a database of its own, looked through, timed and done away with.
  Site health says when one's late or wrong.
- **Melbourne costs what a copy of the database does**: its servers are asleep until they're needed. The prices, and three ways to have it, are in
  the comparison's decision 10.

Not yet: any of it on Google Cloud itself, where the first move there and back will show how long Google's own part takes; and Rory's say on
whether Melbourne's kept ready, and how ready.

Next: build 28, knowing before members do.

## Stage 7, part 6: early warning (built)

Rory (1 January 2027 in Auckland): "Okay next please". Migration 180; register section 133; CLAUDE.md, "Early warning"; setting it up is
`infra/README.md`, steps 30 and 31; what breaking things quietly on purpose showed is in `tests/warnings/README.md`.

- **Whether people can do what they came for, minute by minute**: opening the site, searching, bidding, logging in, paying, and fifteen more, on the
  website and in each app. How many, never who. Each is held to what's usual at that hour and to how many people are here, so a bid button that does nothing,
  codes that never arrive or a rule that turns everyone away is seen, though no machine's in trouble and nothing's an error.
- **Both apps say so themselves when they crash or stop answering**: what went wrong, where, and in which version, never who. One person's phone doing it over and
  over is theirs; several people's is ours, and whoever's on call hears.
- **Our own robot does the rounds every five minutes, day and night**, by the front door. At three in the morning, or while there aren't many people here yet,
  it's what would notice.
- **What's going to run out is looked up each morning**: certificates, credit for texts, passes, and the Claude models we ask. Dates only a person knows are
  kept on the page, and somebody's told a month before.
- **What probably did it, as the page goes out.** What changed just before is worked out by our own rules in seconds; then Claude goes through our records with
  tools that can only read. Everything it says has to point at something it was really shown. It never does anything, it's often wrong, and the page says so and
  keeps its score.
- **Parts that can be turned off in a hurry**, each with something simpler behind it: live prices, closing on the second, searching from memory, Claude's jobs.
- **A second watcher outside**, at Cloudflare, every minute, so whoever's on call is texted within about three minutes of the whole site going, not ten or more. GitHub's
  keeps the record, and takes over if this one stops. It costs nothing.
- **Nobody's woken for nothing**: only what's really failing pages anyone, once it's surer than bad luck or a public holiday could make it. Anything else is one email,
  in the day. Somebody guessing passwords all night, as happens to every site, isn't taken for members who can't log in. And what can wait until the morning does:
  a line from Stripe nobody's matched, a backup to look at, something that's running out.
- **Something small that's been wrong for days never hides what newly fails**: "I'm on it" holds for an hour, and after that anything new goes to whoever's on call
  from the start, by its own name. Something nobody's said they're on for half an hour doesn't hide it either. What members feel is said first.
- **Whoever fixes it can see that they have**: the page says how many have got through since the last who couldn't, and everyone who was told hears when it's over.
- **Something left open in the database is found, and let go with one press.** Somebody's console, left half way through a change, can stop every bid with nothing of ours
  at fault. Within a minute it's said who, since when and how many are waiting behind it, and "Let the others past" ends it. How long the database usually takes to answer
  is known too, so "slower than usual" is a warning long before it's slow.

Not yet: the live site, where what's usual is learnt by being there (two weeks of it, for knowing what's gone quiet), and what Claude makes of a real problem.
Somebody trying passwords from a browser is a word in the day; one doing it with a script of their own isn't counted among people at all, so that's the
security build's to notice, wherever it comes from.

Next: build 29, security.

## Stage 7, part 7: security (built)

Rory (2 January 2027 in Auckland): "the security has to be built like fort Knox even better than trademes/any other tech site in australia but model it on trademe".
Migrations 181 to 184; register section 134; CLAUDE.md, "Security"; setting it up is `infra/README.md`, step 32; what attacking it on purpose showed is in
`tests/attacks/README.md`; what to do on the day is `docs/break-in.md`.

- **Every address has somebody it's for**, on one list. One that isn't on it is shut to everybody, and nothing meant for a member ever goes to anybody else.
- **A log-in only works on the device it was made on**, in both apps and in Chrome. Stolen cookies can't be carried on, and logged out means out within a second.
- **What matters asks them to show it's them again**, and tells them: a new password, email or second step, a bank account, a cash-out, letting software in. "This
  wasn't me" in that email locks the account and puts everything back. A cash-out waits three days after any of the first three.
- **Stolen passwords tried by the thousand** get nowhere: a sum to do first on a device we've never seen, a code to their email after it, and our team told.
- **No one person on our team, and no one of their log-ins, can empty the place**: a passkey an owner's said yes to and nothing else, used again for what moves money, two
  people for the riskiest, a limit on how many members anybody can look at, and nobody at all shown the most a bidder would pay.
- **What we keep is no use to a thief**: passwords, account numbers and keys sealed with a key the database doesn't have; dates of birth not kept; everything else for as
  long as it's needed and no longer, each table on one page.
- **Only what we built can run**, on our servers and in people's browsers: every part pinned, a week old and looked up each morning, images signed, scripts by their
  fingerprints, and our own robot holding our pages to what we built every five minutes.
- **Alarms and traps**: keys, members and secrets that are only there to be found, and Google Cloud saying when anybody does by hand what only our servers do. An alarm wakes
  whoever's on call and stays until somebody says what it was.
- **Doors shut with one press**: everybody logged out, cash-outs stopped, other companies' software out, nothing new taken, the staff pages for owners only, each within a
  second or two; and the whole site at the edge.
- **All of it attacked on purpose**, as a real one is, by a rehearsal that runs whenever any of it changes.

Not yet: any of it on Google Cloud and Fastly, where the alarms are to be rung for real; an outside firm's test before the launch, which is Rory's to book; and the
things only he can lock (`infra/README.md`, step 32: each company's account, the domain, the DNS records that stop anybody writing as us, and the log nobody can delete).

Next: build 30, accessibility.

## Stage 7, part 8: everybody can use it, and messages that read like a scam (built)

Rory (2 January 2027 in Auckland): "Build 30 next and add that warning". Migration 186; register section 135; CLAUDE.md, "Everybody can use it" and "Messages that read
like a scam"; what the robot does, and what it can't, is `tests/access/README.md`.

- **The whole website with a keyboard alone**: finding something, bidding, buying, offering, asking, listing, topping up, logging in and the staff's queue, with where
  they are always in sight, and never left on nothing.
- **With a screen reader**: every page says where it is, every button what it does and which one it is, and what changes is read out once. A form that's sent back goes to
  the first thing that's wrong.
- **Easier to see**: words stand out from what's behind them (our pink has dark words now), what's typed in has an edge, links in the middle of words are underlined,
  every page fits at four times its size, and it goes by a device that's set to more contrast or less movement.
- **A robot goes round every page on every change**, and does what people come for by what things are called. No version goes up until it passes.
- **Both apps**: VoiceOver and TalkBack, Voice Control and Voice Access, a switch and a keyboard; words twice the size and bigger, bold and with more contrast. Apple's own
  checks are run on each screen.
- **A page that says what works**, what doesn't as well as it should, and how to tell us; our tax invoices and reports read out in order.
- **A message from another member that reads like a known scam says so** to whoever gets it, on the website, in both apps and in the email: a PayID to be upgraded, money
  paid by mistake, a courier paid first, a code asked for. Whoever wrote it isn't told, nothing's stopped, and our team hears when it's reported or when several people
  have had one.

Not yet: people who use these every day trying all of it on their own devices, before the launch and paid for their time.

Next: build 31, robot testers.
