# Tyrebiter: store listing copy and answers

Everything to paste into App Store Connect and Google Play Console. Character limits are in brackets; every field below fits.

Images in this folder:
- `screenshots/iphone/01.png` to `07.png`: 1290 × 2796, for the iPhone 6.9" slot (App Store Connect scales them down for smaller iPhones).
- `screenshots/android/01.png` to `07.png`: 1080 × 1920, for Google Play phone screenshots.
- `play-feature-graphic.png`: 1024 × 500, the Google Play feature graphic.
- `play-icon-512.png`: 512 × 512, the Google Play app icon. (The App Store takes the icon from the app itself.)

The seven, in order (to remake for the marketplace: see below): Discover (the categories and featured listings), a
listing the Trade Me way, search, Watchlists, Notifications, My Tyrebiter with the balance, and List an item.

The ones in this folder were made for the earlier truck-auction app, so they're out of date. Before you submit, remake them from real listings
with their owners' photos: ask Claude Code to "recapture the store screenshots". The tools are `tools/capture.mjs` (the
app's screens, from its web build) and `tools/compose.mjs` (the frames, words and feature graphic); the instructions are
at the top of each.

---

## Both stores

The site is still on tyrebiter.com.au. When the Tyrebiter domain is live (`NEXT_PUBLIC_SITE_URL`, `EMAIL_FROM`,
`NEXT_PUBLIC_SUPPORT_EMAIL`), use it in every link and email below, and make the App Store support email an address on
that domain.

| Field | Text |
|---|---|
| App name [30] | Tyrebiter: Buy & Sell Motors |
| Website | https://tyrebiter.com.au |
| Support / contact | https://tyrebiter.com.au/contact |
| Privacy policy | https://tyrebiter.com.au/privacy |
| Account deletion page | https://tyrebiter.com.au/delete-account |
| Support email | help@tyrebiter.com.au (whatever NEXT_PUBLIC_SUPPORT_EMAIL is) |

### Long description [4000]

```
Buy and sell anything with tyres.

Tyrebiter is the marketplace for motors in Australia: cars, utes, trucks, motorbikes, boats, caravans and motorhomes, trailers, horse floats, buses, aircraft, specialist and wrecked cars, car parts and car stereos. Owners list their own, buyers bid, buy now or make an offer, and pay the seller directly. There are no buyer fees: the price is what you pay.

DISCOVER
Browse every category with what's live in each, featured listings, what's closing soon and what's just been listed.

SEARCH THE WAY YOU TALK
Type "HiLux under 30k", "LAMS bike in QLD" or "caravan sleeps 4" and we work out the make, model, price and place. Save a search and we'll tell you when something new matches.

BID, BUY NOW OR MAKE AN OFFER
Every listing is its own auction, closing when its seller chose. Set your maximum and we bid for you, only as far as needed to keep you in front, and you can withdraw your bid until it closes. A bid in the last minutes pushes the close back, so nobody is sniped.

ASK THE SELLER
Ask anything on the listing. The seller answers there, for everyone.

WATCHLISTS AND ALERTS
Tap the heart to watch a listing. We'll remind you before it closes, tell you the moment you're outbid, and let you know when a seller answers you or a saved search finds something. Choose push, SMS or email for each.

LIST AN ITEM IN MINUTES
Pick a category, add the details and your photos from your phone, set a starting price, a reserve and a Buy Now price if you like, choose how long it runs, then pick a package and pay from your Tyrebiter balance. It goes live straight away. Car parts and stereos are free to list. Buyers pay you directly, and you answer their questions in the app.

YOUR TYREBITER BALANCE
Top up once with $10 or more to get authenticated: it's how we know every bidder and seller is real. Your balance pays Tyrebiter's own fees, like listing fees and promotions, and you can take what's left back to your bank.

FEEDBACK ON EVERY TRADE
After a sale, buyer and seller rate each other. Every member's feedback is on their profile.

SAFE BY DESIGN
Members check their mobile, bidders and sellers are authenticated, bidder names are hidden, and a seller's bank details are shown only to the buyer who won, on their purchase page. Tyrebiter never asks you to pay anyone else.

You must be 18 or over to bid or list.
```

---

## App Store Connect (iPhone)

| Field | Text |
|---|---|
| Subtitle [30] | Cars, boats, bikes, parts |
| Promotional text [170] | Buy and sell anything with tyres, Australia-wide. Bid, buy now or make an offer, with no buyer fees. List your own in minutes from your phone. |
| Keywords [100] | cars for sale,auction,used cars,ute,boat,caravan,motorbike,trailer,car parts,trucks,sell my car |
| Primary category | Shopping |
| Secondary category | Business |
| Copyright | 2026 Tyrebiter Pty Ltd (the company's legal name, once it's registered) |
| Price | Free |
| Availability | Australia only (App Store Connect > Pricing and Availability) |

Don't put other companies' names (Trade Me, carsales, Gumtree, Pickles, Grays) or makers' brand names in the keywords:
Apple rejects names that aren't yours.

### Age rating questionnaire
Answer "None" or "No" to everything except user-generated content (violence, gambling, contests, unrestricted web access, and so on). Auctions for physical goods are not gambling. Members list their own items and answer questions on them, so answer Yes to user-generated content: listings are checked for contact details and anything not allowed before they go live, members can report a listing, a question or feedback, and our team removes what breaks the rules. Bidders and sellers must be 18 or over.

### App Privacy ("nutrition label")
"Do you or your third-party partners collect data from this app?" **Yes.** Tracking: **No** (no advertising, no data brokers, no cross-app tracking). Nothing below is used for tracking.

**Linked to the user** — tied to the account:

| Data type | Purposes |
|---|---|
| Contact info: Name | App Functionality |
| Contact info: Email address | App Functionality |
| Contact info: Phone number | App Functionality |
| Contact info: Physical address | App Functionality |
| Financial info: Payment info | App Functionality (top-ups to the Tyrebiter balance are paid in Stripe's own card sheet: we never see or store the card number; a seller enters the bank account their buyer pays into, shown only to that buyer; withdrawals go to the member's own account) |
| Purchases: Purchase history | App Functionality |
| User content: Photos or videos | App Functionality (photos of an item a member lists, only when they choose them; we strip where and when each was taken before storing it) |
| User content: Customer support | App Functionality |
| Identifiers: User ID | App Functionality |
| Identifiers: Device ID | App Functionality (the push notification token) |
| Other data types: Date of birth | App Functionality (members are 18 or over) |

**Not linked to the user** — the app's own first-party counter (`POST /api/t` → `web_events`) and crash reports
(`POST /api/errors`). Neither carries a sign-in token or an account id: a visit is counted under an anonymous code
rebuilt from the connection and the day, which changes daily, and the only thing said about the person is whether they
were signed in (a yes/no, never which account). Detailed rows are deleted after 90 days. Declare each of these as
**Linked to the user: No. Used for tracking: No.**

| Data type | Purposes |
|---|---|
| Usage Data: Product Interaction | Analytics (which screens are opened, and which listing) |
| Usage Data: Other Usage Data | Analytics (the search *filters* applied and how many listings matched — never the words typed into the search box, which the app strips before sending) |
| Diagnostics: Crash Data | App Functionality (an unhandled error's type, message, stack and screen, with personal details removed before anything is stored) |
| Diagnostics: Other Diagnostic Data | App Functionality (the app version an error came from) |
| Location: Coarse Location | Analytics (country and state only, worked out by our host from the connection; the app never asks for or reads the device's location) |

Not collected: precise location, contacts, calendar, messages, audio, files, health, fitness, browsing history, search
terms typed by the user, purchase advertising data, or any advertising or third-party analytics identifier. No
advertising SDK, no third-party analytics SDK, and no cross-app or cross-site tracking of any kind.

Sales and partners: when a sale is made, the buyer and the seller each get the other's name, mobile and email on their
purchase or sale page, the buyer gets the account to pay the seller into, and once the seller confirms the money arrived,
the pick-up address. Members agree to that in the terms, and it's the only way a trade can be completed. Finance and
insurance enquiries are made on the website pages the app opens, and send a partner the person's name, email, phone and
postcode only after they tick a consent box. Apple counts all of this under the contact info types already declared
above (App Functionality), so nothing extra is ticked. Tracking stays **No**: none of it is used for advertising or
passed to data brokers.

### App Review information
- **Sign-in required:** Yes. Demo account: the `appreview@tyrebiter.com.au` account you create in step 9 of the README, and its password.
- **Contact:** your name, mobile and email.
- **Notes** (paste and fill in the blanks):

```
Tyrebiter is a marketplace where members in Australia buy and sell motors (cars, boats, motorbikes, caravans, trucks, trailers, car parts and more) from each other, like eBay or Trade Me. Buyers pay sellers directly, outside the app, for physical goods, so in-app purchase doesn't apply to purchases (guideline 3.1.3(e)).

Sellers pay Tyrebiter's own fees for listing a physical item for sale (a listing fee and optional promotions) from a Tyrebiter balance they top up. The balance pays only for listing physical goods; it can't buy digital content or anything in the app, and it can't pay another member. Top-ups are taken in Stripe's card sheet.

Demo account: [email] / [password]. It's signed in and authenticated, so you can browse, search, watch listings, save searches, set alerts, ask a seller a question and see the bid and Buy Now screens. Bids and Buy Now are binding for real items, so please don't complete one.

- Account deletion: My Tyrebiter tab, scroll to the bottom, "Delete my account" (guideline 5.1.1(v)).
- Push notifications are optional; we ask the first time you watch a listing, bid or save a search.
- The camera and photo library are used only when a member adds photos of an item they're listing (List an item). No microphone access is requested.
- Members' listings, questions and feedback are user-generated content. Contact details are blocked in listings and questions, every listing and question can be reported to our team, and we remove what breaks the rules.
- Bidder names in the bid history are blurred on purpose, for privacy. It isn't a display fault.
- "Compare finance" and "Insurance options" open our website. Tyrebiter doesn't lend money or sell insurance in the app.
- Analytics are our own: the app counts screens opened and the search filters used, and reports crashes, to our own server. There is no advertising or third-party analytics SDK in the app.
- No sign-in with third-party accounts is offered, so Sign in with Apple doesn't apply.
```

---

## Google Play Console (Android)

| Field | Text |
|---|---|
| App name [30] | Tyrebiter: Buy & Sell Motors |
| Short description [80] | Buy and sell cars, boats, bikes, caravans, trucks and parts. No buyer fees. |
| Full description [4000] | The long description above |
| App category | Auto & Vehicles |
| Tags | Auctions, Cars, Shopping |
| Contains ads | No |
| Countries | Australia |

### App content (Policy > App content)
- **Privacy policy:** https://tyrebiter.com.au/privacy
- **App access:** "All or some functionality is restricted". Add the demo account (same as Apple) with the instruction "Sign in from the My Tyrebiter tab. Bids and Buy Now are binding for real items, so please don't complete one, and please don't list an item (listings go live straight away)."
- **Ads:** No.
- **Content rating (IARC questionnaire):** category "All other app types". Answer No to violence, sexuality, language, controlled substances, gambling and crude humour. "Can users interact or exchange content?": **Yes** (members list their own items with photos, ask and answer public questions on a listing, and leave feedback after a sale; members can report any of it and our team removes what breaks the rules). "Does the app share the user's location?": No. "Does the app allow purchases of digital goods?": No (members buy physical items from each other; sellers pay Tyrebiter's listing fees for physical items from their balance).
- **Target audience:** 18 and over only.
- **News app:** No. **Health:** No. **Government app:** No. **Financial features:** "My app doesn't provide any financial features" (buyers pay sellers by bank transfer outside the app; the Tyrebiter balance pays only Tyrebiter's own fees and is not a financial product: register section 27). Some listings show an estimated weekly repayment, and "Compare finance" and "Compare insurance" open the website's comparison pages in the browser. The app doesn't lend, broker credit or sell insurance, and no finance or insurance enquiry is sent from inside the app. If finance or insurance enquiry forms are ever added inside the app, revisit this answer (Google's personal loan rules would then apply).
- **Data deletion:** "Users can request that data is deleted" (in the app, and on the web at https://tyrebiter.com.au/delete-account).

### Data safety
- Collects or shares user data: **Yes, collects and shares.** Stripe, Twilio and Resend process data for us, which Google counts as service providers, not sharing.
- Shares with third parties: **Yes**, for partner enquiries and viewings. When someone asks a finance or insurance partner to contact them (on the website pages the app opens), we pass their name, email, phone and postcode to that named partner, only after they tick a consent box. When a sale is made, the buyer and the seller each get the other's name, mobile and email (and the buyer gets the account to pay into and, once paid, the pick-up address), so they can complete the trade; members agree to that in the terms. Google says transfers the user starts themselves, and expects, may not count as sharing. We declare it anyway, because a partner is a separate business that uses the details to contact the person, and over-declaring is safer than a policy strike.
- Encrypted in transit: **Yes.** Users can request deletion: **Yes.**

| Data type | Collected | Shared | Optional? | Purposes |
|---|---|---|---|---|
| Personal info: Name | Yes | Yes, with finance and insurance partners at the user's request, and with the other member in a sale | Required | Account management, App functionality |
| Personal info: Email address | Yes | Yes, as above | Required | Account management, App functionality |
| Personal info: Phone number | Yes | Yes, as above | Required | Account management, Fraud prevention, security and compliance |
| Personal info: Address | Yes | Yes, postcode only, as above | Required | App functionality |
| Personal info: Other info (date of birth, ID check result) | Yes | No | Required | Fraud prevention, security and compliance |
| Financial info: User payment info (the bank account a transfer to us came from, for refunds; no card numbers) | Yes | No | Optional | App functionality |
| Financial info: Purchase history | Yes | No | Required | App functionality |
| Photos and videos: Photos | Yes | No | Optional | App functionality |
| Photos and videos: Videos (sellers' listing videos) | Yes | No | Optional | App functionality |
| App activity: Other user-generated content (questions, claims) | Yes | No | Optional | App functionality |
| Device or other IDs (push token) | Yes | No | Optional | App functionality |
| App activity: App interactions (screens opened, and which listing) | Yes | No | Required | Analytics |
| App activity: In-app search history (the *filters* applied and how many listings matched; the words typed into the search box are stripped before sending and never stored) | Yes | No | Required | Analytics |
| App info and performance: Crash logs (an unhandled error's type, message, stack and screen, with personal details removed before storage) | Yes | No | Required | Analytics, App functionality |
| App info and performance: Other app performance data (the app version an error came from) | Yes | No | Required | App functionality |
| Location: Approximate location (country and state only, worked out by our host from the connection; the app never asks for or reads the device's location) | Yes | No | Required | Analytics |

For the "Shared" rows, the sharing purpose is **App functionality** (the partner contacts the person about the loan or policy they asked about; the other member in a sale can pay, arrange pick-up or ship it).

The last five rows are Tyrebiter's own first-party counter (`POST /api/t` → `web_events`) and crash reporting
(`POST /api/errors`). They are marked **Required** because the app sends them without a toggle, and **not** processed
ephemerally (rows are kept for 90 days, then deleted; only daily totals remain). No account id or sign-in token goes
with them: a visit is counted under an anonymous code rebuilt from the connection and the day, and the only thing said
about the person is whether they were signed in. There is no advertising SDK and no third-party analytics SDK, so
"Data is encrypted in transit: Yes" and "Users can request data deletion: Yes" both stay as they are.

Not collected: precise location, contacts, calendar, messages, audio, music, files or documents, web browsing history,
health and fitness, SMS or call logs, installed apps, or any advertising ID.
