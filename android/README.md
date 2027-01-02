# Tyrebiter for Android

Native, in Kotlin with Jetpack Compose, the way the reference site builds its Android app. It reads the same API as the website
and the iPhone app (`/api/...` on tyrebiter.com.au). Application id `au.com.tyrebiter.app`, the same store listing as
the first (Expo) app.

- `app/src/main/java/au/com/tyrebiter/app/data/`: everything that isn't drawing: the API client (`Api.kt`), the
  member's session (`Session.kt`, sealed in the Android Keystore by `KeystoreTokenStore.kt`), the answers' shapes
  (`Models.kt`, `Member.kt`) and the website's words and sums (`Words.kt`, `MemberWords.kt`: held to the website's by
  `tests/fixtures/words/app.json`, which the iPhone app's tests read too).
- `app/src/main/java/au/com/tyrebiter/app/ui/`: the screens. `push/`: alerts through Firebase Cloud Messaging.
- `app/src/main/assets/shared.json`, the drawables `art_*`/`ic_*` and the colours (`ui/Looks.kt`, `res/values*/looks.xml`)
  and the widths it's laid out by (`ui/Layouts.kt`) are generated (`node --experimental-strip-types api/tools/export-shared.mjs`,
  `node --experimental-strip-types scripts/export-native-art.mjs`): never edit them by hand.

## Light and dark

The app follows the phone's own setting (Settings, Display) and changes with it. Its two looks are `src/lib/appLooks.ts`,
which says what each colour is for; `C.bg`, `C.card`, `C.ink` and the rest give the one for the look being drawn, so a
screen names what a colour is for and never a colour. Seven things to know when building a screen:

- Every box is `Filled(…) { … }`. On one of the bright flavours (`Filled(C.sun) { … }`) everything on it is drawn as it is by
  day, dark words and white boxes, in both looks. `OnBright { … }` does that for anything else.
- A field, a chip and a quiet button are `C.soft`: grey on the page, white (a lighter grey at night) on any box with a colour
  of its own, where grey can't be seen. `Filled` says so by itself; a plain `background(…)` behind one doesn't.
- A dialog is `RaisedDialog`, or `SheetDialog` for one with a title: at night its greys are a step lighter than the page
  it's over. It starts from the phone's own look and the page, whatever box it was opened from.
- A link on a bright box is `C.brightLink`, and its quiet words are `C.ink2`: the ordinary ones are too pale there.
- White words go only on `C.night`, `C.blueFill`, `C.badFill`, grape, blueberry and (as the website has it) berry. On a
  button or a chip filled with `C.ink` they're `C.onInk`.
- A button that can't be pressed yet is `PillButton(enabled = false)`: grey with quiet words, never its own colour faded.
- A row that scrolls sideways straight on the page runs on to the screen's edge (`ChipRow(…, edges = true)`); one inside a
  box stops at the box.

Boxes side by side are an `EqualRow`, so they're the same height and no word is cut; never `IntrinsicSize.Min` round words
that can wrap (it can measure them a hair wider than they're drawn, and lose the last one).

The screenshots draw the main screens in both looks ("…, at night" in `Screens.kt`), and
`tests/unit/applooks.test.mjs` holds every pair of words and what's behind them to WCAG's contrast, and every box to those
rules.

## On a tablet, a Chromebook, a folding phone, or a phone on its side

The app lays itself out by its window (`AppWindow` in `ui/Window.kt`, read as `LocalAppWindow.current`), never by the device
or which way it's held: a Chromebook's window can be dragged to any shape, and Android 17 gives every app any shape on a big
screen. The widths, and how far each screen's words and boxes spread, are `src/lib/appLayout.ts` (`ui/Layouts.kt`), the
iPhone app's too. A new screen goes in its list: the compiler asks for it (`Route.spread`).
`tests/unit/applayout.test.mjs` holds the two apps together.

- From 600 dp the tabs go down the side (`AppFrame`), with their names beside them from 1,440. From 840, measured on what the
  screen gets (`pane`), `two` says there's room for two columns: a listing's photos and its price (`TwoColumns`, from 600 in
  a window that's wider than it's tall), the filters beside the results, My Tyrebiter's menu beside its pages
  (`LocalMenuBeside`).
- `Shape.gutter` is the page's margin, and grows until the page is as wide as it should be (`Pane`), so a screen that keeps
  its own content that far in is right in any window and still scrolls from anywhere across it. A list's margin is its
  `contentPadding`.
- Boxes go in a `CardGrid`, or a `LazyVerticalGrid` with as many columns as `across()` says: one under the other on a phone,
  as many across as fit in a wide window. A row that goes on past the edge of the page is a `Shelf` (or `Sideways`): swiped
  on a phone, with arrows in a wide window, because a mouse can't swipe. A row of chips wraps.
- The same parts, laid out another way, never an `if` between two copies of them: a message half written has to stay written
  when the tablet's turned (`movableContentOf`, in `TwoColumns`). The activity isn't started again as its window changes
  (`configChanges`).
- With a keyboard: Ctrl and F searches, N starts a listing, R loads what's on screen again (`OnRefresh`), and 1 to 4 are the
  tabs (`ui/Keys.kt`; the iPhone app's are the same, with Command). In a chat Enter sends, and Shift and Enter starts a new
  line.

The screenshots draw the main screens on a tablet either way up, a Chromebook, a folding phone and a phone on its side
("…, on a tablet" in `Screens.kt`).

## For everybody

Somebody who can't see the screen, can't hold the phone, needs words bigger or talks to it can do everything in the app
(register section 135; WCAG 2.2's level AA). TalkBack reads it, Voice Access and Switch Access press it, and it goes by how the
device is set: words up to twice the size, bold, more contrast (Android 14 and later), dark and less movement.

- A box that's typed in has `.fieldEdge().called(label, problem)` (`ui/Forms.kt`): an edge that can be seen, and what it's for and
  what's wrong with it for TalkBack. Never a `contentDescription`, which is read in place of what's been typed.
- What can be pressed says what it is (`role = Role.Button` and the rest), and one that's on every row says which one it is
  ("Remove photo 2"). The keyboard's ring is drawn by itself (`TyrebiterTheme`), and by `clickableNoRipple`.
- What's said as something happens: TalkBack only reads what changes in something that was there before, so words that come with
  their box say nothing. `Said` is words that are read as they come, `Aloud` what's said and not drawn, `Notice` a box that is, and
  `Asked` a question on the page, which takes TalkBack and a keyboard to it. A `liveRegion` of its own is only for what's on the
  screen all along.
- Nothing with words in it has a fixed height, and no words are cut short or broken in two for somebody whose words are big. How,
  for the whole app, is in `ui/Window.kt`. `bigWords` says theirs are too big for two things to go side by side where it's asked:
  so what's beside each other is a `Beside { }` (each part that should have what's left says `Modifier.share()`), or `Ends`
  (`ui/Kit.kt`: one at each end of a line), which puts them one under the other then. Words held to so many lines say `lines(2)`,
  never `2`: they take what they need once they're big. A card in a row that's swiped is as wide as `shelfCard(…)` says, something
  that isn't as wide as the page says so with `InColumn(…)`, and the few words that can't get bigger (a dot's number, the letters
  in the logo) are in `NoBigger(…)`.
- More contrast is `STRONG` in `src/lib/appLooks.ts`, the iPhone app's too.

`tests/unit/appaccess.test.mjs` holds most of this, and the pictures "…, twice the size" in `Screens.kt` are the main screens with
words as big as Android makes them: look at one after changing its screen. Every picture is drawn in `Drawn` (beside
`Screens.kt`), which looks at the words as they're laid out: any that are broken in two or cut short at that size go in
`app/build/words.txt`, with the picture they're in, and GitHub's check fails if there's anything in it. To look for the same in
every picture, not only those, draw them all with `TYREBITER_TWICE=1` and read the file (never accept those pictures).

## Checks

```
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
./gradlew :app:validateDebugScreenshotTest -Pscreens=first
./gradlew :app:validateDebugScreenshotTest -Pscreens=rest
```

The screens are drawn in two halves (names from A to L, then the others), because the memory each one is drawn on is only
given back when the process ends: all of them at once want more than 8 GB. A machine with only 8 GB draws fewer at a time, by
the letter their names start with (`--tests "*ScreensKt.S*"`). `:app:updateDebugScreenshotTest` with the same two
accepts a deliberate change to a screen (the screenshots are drawn from the API's own answers in `tests/fixtures/api`, on a
fixed clock), and `--tests "*DealerOffersPreview*"` draws one.

## Changing what it's built from

Nothing gets into the app but what we've said, file by file: each thing Gradle fetches has to add up to what
`gradle/verification-metadata.xml` says it does, and Gradle itself to `distributionSha256Sum` in `gradle/wrapper/gradle-wrapper.properties`
(CLAUDE.md, "Security"). So a part that's been swapped for another on its way here, or put out again under the same number, stops the build.

To change one:

1. Put its new version in `gradle/libs.versions.toml`. Nothing that came out less than a week ago (GitHub's check refuses it: one that's
   been taken over is nearly always found within days), unless it mends something that's being used against people: then say so in
   `scripts/parts-early.json`.
2. Have Gradle write down what the new files add up to:

   ```
   ./gradlew --write-verification-metadata sha256 :app:assembleDebug :app:assembleRelease :app:testDebugUnitTest :app:lintDebug :app:validateDebugScreenshotTest -Pscreens=first
   ```

3. Read what it's added (`git diff gradle/verification-metadata.xml`): the part you changed, and what it brings with it, and nothing
   else. Take out the versions nothing uses any more.
4. One tool it fetches is different on each kind of computer (`aapt2-…-linux.jar`, `-osx.jar`, `-windows.jar`): what's there is Linux's, as
   GitHub's machines are. On a Mac, run the same once more and keep the line it adds.

`node scripts/parts.mjs known` says whether anything we build from has turned out to have a hole in it. GitHub asks it of every change, and Site
health asks each morning of what's running.

## Putting a new version out

The website and the API put themselves up, a few people first, and put themselves back (CLAUDE.md, "Safe updates"). An app can't be put back
once it's on somebody's phone, so it goes out more slowly:

- **A few people first**: in Play Console, release it to production as a *staged rollout*: 5 in a hundred the first day, then 20, 50 and
  everyone, a day or so apart. Google never moves it on by itself: look at its crashes there first (Android vitals).
- **When it's no good**: *Halt rollout*. Whoever has it keeps it, so send a fix as a new version (a higher `versionCode`) and roll that out.
- **The API first**: one that asks for something new goes out after the API that gives it has had everyone on it. And the API goes on answering
  the versions before: what they're given never loses anything (the check "The version before, on the new database" compares the answers in
  `tests/fixtures/api`).
- **As a last resort**, one that's harmful can be made to update before it's used again: the setting `app.min_android` (below, under Search).

## Signing in

The app signs in through the API (`/api/auth/...`), which gives an app its session in the answer (a browser gets
cookies instead). The access token goes with each member's call; when the API says it's run out, it's refreshed once
(`/api/auth/refresh`) and the call made again. The session is kept encrypted with a key that never leaves the phone's
Android Keystore and isn't backed up.

## When there's no answer

The rules and words are the website's (`src/lib/steady.ts`, `src/lib/appStatus.ts`; CLAUDE.md, "When something breaks"), held by
`tests/fixtures/words/app.json`. Everything `TyrebiterApi` asks goes through `SteadyCalls` (`data/Steady.kt`):

- What a screen shows is asked for again a couple of times. What anyone can see (the API's answer says `public`) is kept in the app's
  cache folder for up to a day (`Copies`, 60 MB at most: the device clears it when it's short of room), and shown if a new one doesn't
  come. Never anything of a member's.
- Something pressed is sent again under the same name (`Idempotency-Key`) until there's an answer, so it's only ever done once, even if
  the screen's gone. If there's still none, the app says it can't say yet, and pressing it again is safe. `ApiFailure.unanswered` is
  that: a bid then looks for itself in the price and says whether it went through (`BidModel.find`).
- `once = true` is for a call that's made again in a moment anyway (a live price) or that nobody pressed (a look counted); `beside =
  true` for one no screen shows (the app's settings, the ads).

Across the top of every screen (`ui/Outage.kt`): that we can't be reached, with the status page; that they're offline; and when what's on
the screen is from, once that's 3 minutes ago, with "Load it again". `Reach` checks as soon as a call goes unanswered (OkHttp calls one
that ran out of time cancelled, so its interceptor goes by how long the call had), and carries on by itself once the device has a
network again (a network callback in `TyrebiterApplication`; photos that didn't come are asked for again too: `PhotosAgain`).

When adding a screen: show `CantReach` when it couldn't load, and say "We can't find that" only when the API said so (404). One that
reads what anyone can see gets `OnRefresh { … }`, so "Load it again" works on it, but never one where asking again costs us (a number
plate's value). Where cards or codes aren't working just now, `/api/me`'s `config.trouble` says so and `CardsDown` offers another way to pay.

## When it crashes

The app tells our own API as it goes (`CrashWatch.kt`, `data/Crash.kt`; `POST /api/errors`), and then lets Android close it as it would have:
what went wrong and where in the code, which screen it was on by its name alone, and which version it was. Never who, which listing, or what was
on the screen. It's kept in a file first, so one that can't be told there and then is told the next time the app opens. From Android 11 it also
asks Android, as it opens, whether it was closed for having stopped answering, or fell over somewhere underneath our own code. It's in Site
health with the rest, and once it's happening to several people Early warning says "An app keeps crashing" and tells whoever's on call
(CLAUDE.md, "Early warning"). The released app keeps its code's own names so that it can be read there (`proguard-rules.pro`), and the Play
Console's Android vitals has the same crashes. What the code says went wrong goes without anything it quotes or couldn't read, which can be what
somebody typed (`Crashes.said()`). Nothing's told from a build of your own (`DEBUG`).

In the Play Console's Data safety, that's App info and performance, Crash logs: collected, not shared, not optional, for app functionality.

## Alerts (push)

Alerts come through Firebase Cloud Messaging, sent by the API itself (not Expo). Firebase is started from four public
settings, not a `google-services.json`; without them the app runs without push.

1. In the Firebase console, add Firebase to the Google Cloud project the API runs in (the Terraform's `project_id`),
   then add an Android app with the package `au.com.tyrebiter.app`.
2. From that app's settings, put its four public settings into the build, in `~/.gradle/gradle.properties` or as
   `-P` options (CI: `TYREBITER_FCM_PROJECT_ID`, `TYREBITER_FCM_APP_ID`, `TYREBITER_FCM_API_KEY`,
   `TYREBITER_FCM_SENDER_ID`):

   ```
   tyrebiter.fcmProjectId=the project id
   tyrebiter.fcmAppId=1:1234567890:android:abc123
   tyrebiter.fcmApiKey=the Android API key
   tyrebiter.fcmSenderId=1234567890
   ```

   They identify the app to Firebase and are in every copy of the app, so they aren't secrets (restrict the API key
   to the app in the Google Cloud console). The API sends with its own service account (`infra/README.md`, step 10).

The API sends to two channels: `bids` (outbid, closing soon: high importance) and `updates` (everything else). The
app asks to show alerts (Android 13 and later) when the member first watches something, or from Alerts in My
Tyrebiter, never on first launch. Tapping one opens what it's about (`Route.fromLink`).

Some have buttons (migration 174; `docs/legal-basis.md` section 128): "Bid again" once they've been outbid, "Place bid" on
something about to close, an offer's answers, "Answer" on a question and "Reply" in a chat, in shared.json's words (`words.acts`;
`src/lib/alertActs.ts`). Android's own drawing of a message has nowhere to put a button, so the API sends one of those as data
alone, and the app draws it itself, open or closed (`Messaging`, `Alert.from`, `AlertButtons`). A bid or an offer's answer opens the
listing at that step (`Route.acting`, `Route.pressed`), which each box takes once it's read the price as it is now (`BidModel.ask`):
nothing's bid or answered till it's confirmed there. What's typed in one is sent by `AlertReply`, which only the app's own alerts
can reach, and only once the device is unlocked; the alert then says it's gone, or why it hasn't, with what they wrote. They show
on a paired watch too. Tests: `AlertActsTest`.

Holding the app's icon gives Search, Watchlist, My listings and Start a listing (`IconShortcuts`; the words are `APP_SHORTCUTS` in
`src/lib/glanceWords.ts`, their icons drawn by `scripts/export-native-art.mjs`). The app sets them as it opens. Never put them in the
manifest: one of those starts the app again, and whatever was half written in it is gone.

## Buying

Bidding, Buy Now, offers, questions, purchases, feedback and member pages are the website's own (`ui/BidPanel.kt`,
`ListingParts.kt`, `Purchases.kt`, `MemberProfile.kt`): every rule is the database's, and every word the website's
(`data/Buying.kt`'s `BuyLines`, held to it by `tests/fixtures/words/app.json`). A listing's price and time left come
from the edge's one-second copy, every five seconds (every two in the last two minutes) while it's on screen; the
screen runs that (`LiveListing`), and `ListingBody` only draws, so the screenshots never call the API.

A top-up by card is Stripe's own card sheet (`com.stripe:paymentsheet`), so the app never sees the card. Nothing to
set up in the app: the API gives it Stripe's publishable key (`/api/me`'s `config.stripeKey`, from the API's
`Stripe:PublishableKey`) once card payments are set up, and records the top-up when Stripe says it's paid (its webhook
records it too).

Saved cards (migration 132; `ui/SavedCards.kt`, `data/Cards.kt`), the way the reference site keeps a member's Payment methods: My
Tyrebiter's Saved cards lists each card by its brand, last four digits and expiry, adds one in Stripe's card sheet (a
SetupIntent from `POST /api/cards` `{ op: "add", app: true }`, `StripeCards.save`, then `{ op: "added", setupIntent }`)
and removes one, asked on the screen (screenshot "Saved cards", from `tests/fixtures/api/cards.json`). The top-up offers
each card in date first: paying with one asks the phone to check it's them first (`StripeCards.confirm`: Android's
BiometricPrompt, `androidx.biometric`, with its fingerprint, face or the phone's lock from Android 9; the lock screen's
own check before that; a phone with no lock has nothing to ask), as the reference site's app asks, so `MainActivity` is a
`FragmentActivity`. When the bank wants to check it's them (3D Secure), Stripe's own screen does it
(`StripeCards.authenticate`, payments-core's `PaymentLauncher`, made in `onCreate`), then the top-up is confirmed. Google
Pay shows beside a new card once the API says it's set up (`config.googlePay`, from `Stripe:GooglePay`: "production" or
"test"; the manifest's `com.google.android.gms.wallet.api.enabled`). In the Play Console's Data safety, declare Financial
info, Payment info (a saved card's brand, last four digits and expiry: collected, not shared, for app functionality;
Stripe keeps the card).

Make an offer (migration 150; `docs/legal-basis.md` section 100; `ui/MakeOffer.kt`, `data/MakeOffer.kt`), the way the reference
site's private sellers take offers: a listing that takes them has the offer box under its price (`OfferBox`): making one
(`MakeOfferForm`: how much, how many from a listing of several, how they'd get it, the total, and "If the seller accepts
my offer, I've bought it at this price" ticked), where it's up to, taking it back until it's answered (asked in place),
and the seller's counter-offer to accept or decline (`CounterOfferForm` shows the total first). The same steps as a
bid's come first (`buyStop`: logged in, authenticated, the current Terms). The watchlist shows an offer still going, and
a listing sold by an offer never shows for how much (`CardLot.priceText`, `SoldByOffer`). The seller answers on My
listings (below). The rules and sentences are the website's (`src/lib/makeOffer.ts`), held by app.json's cases and
`MakeOfferTest`, which reads the API's own answers (`tests/fixtures/api/lot-offers.json`, `lot-me-offers.json`,
`seller-offers.json`, `purchase-arranged.json`). Screenshots "Listing, make an offer", "Make an offer, how much",
"Listing, a counter-offer" and "Purchase, by an offer".

Dispute reports (migration 96; `docs/legal-basis.md` section 50; `ui/Disputes.kt`, `data/Disputes.kt`) are filed, read
and answered here, by the buyer and the seller alike, as on the website. A purchase's "File a dispute report"
(`FileDisputeScreen`) offers each reason, one that can't be chosen yet saying from when, then what happened and up to 5
pictures; the report (`DisputeScreen`) says where it's up to, who's on the other side and how to reach them, the sale,
and everything said, each side adding to it with pictures, and the buyer closing it once it's sorted. A picture is
redrawn on the phone as a JPEG (`redrawn()`), kept in memory only, and asked for with the member's own sign-in, never by
an address anyone could open; one that didn't go up is said on the report, and what was written stays. Writing to the
other side goes through the phone's own email and phone apps. The words are shared.json's `buy.dispute`, the lines
(`DisputeLines`) the website's (`src/lib/disputes.ts`), held by app.json's cases and `DisputeTest`, which reads the API's
own answers (`tests/fixtures/api/dispute-form.json`, `dispute.json`, `dispute-closed.json`). Screenshots "File a dispute
report", "A dispute report" and "A dispute report, closed".

## Selling

List an item is the website's own (`ui/ListItem.kt`, `ui/PlanPicker.kt`; `data/Selling.kt`): the category and its
kind, the details, photos, the price (an auction, or an asking price), pick-up and payment, the seller's promises,
then how it's shown and paying for it (below); it goes live straight away. Each step is saved as a draft and checked by
the API in the website's words, so a draft can be finished here or on the website. Its state is a ViewModel
(`ListItemModel`), so turning the phone or topping up on the way keeps where they were, and photos keep going up.
Photos come from Android's photo picker (no permission asked) or the camera app (`rememberShot()`, `ui/Camera.kt`:
`TakePicture`, writing to the app's own cache through `FileProvider`: `res/xml/photo_paths.xml`; the camera's permission is
asked for first: "Taking 360° spins", below), and each is redrawn on the phone as a JPEG before it goes, so where and when it
was taken stays behind. Every word is the website's (`assets/shared.json` `words.sell`,
`SellLines` held by `tests/fixtures/words/app.json`); each listing's prices come from the API. A live listing is
changed here too until its first bid (`ListItemModel.editState`: each part a tab, what stays once it's live shown as
it is, saved together, a higher price band paid once the seller agrees). Screenshots: "List an item, asking price",
"List an item, how it's shown" and "Edit a live listing".

Paying our fees (`PlanState`, `ui/PlanPicker.kt`; `PlanPay`, `PlanPaid`, `data/Selling.kt`) offers each way that can pay
for it, as the website's does: the balance (what it can spend with AutoPay on), a business's monthly account (or why it
can't take it: on hold, or over its limit), a saved card and a new one. A listing a dealer package covers says so and
costs nothing. The app asks `POST /api/listing-fee` `{ …, method: "card", app: true }`, and with `card` a saved one,
after the phone has checked it's them (`StripeCards.confirm`); Stripe's sheet or its bank check follows when there's
something to do, then `{ lotId, intentId }` lists it. Stripe's message to the API lists it too, so a listing that's paid
for goes live even if the app is closed first. A fee for a higher price band on a live listing goes on the account while
it can. Screenshots "List an item, how to pay" and "List an item, covered by a dealer package", from
`tests/fixtures/api/plan-account.json` and `plan-covered.json`.

Shipping templates (migration 92; `ui/ShippingTemplates.kt`, `data/ShipTemplates.kt`): each template as a listing on it
says it, how many are on it, making and changing one with List an item's own shipping controls (`ShippingParts`), its
handling time, cut-off, destinations and delivery times, combined shipping, putting one on many listings at once, and
deleting one, asked on the page. From My listings and List an item's Shipping step, where choosing one fills the step in
and changing anything takes it off. The API checks each save and answers in the website's words. The words are
shared.json's `words.templates`, the rules `TemplateLines` and `TemplateDraft`, held by app.json's cases and
`ShipTemplateTest` (`tests/fixtures/api/shipping-templates.json`). Screenshots "Shipping templates", "A shipping
template" and "List an item, a shipping template".

A business asks for monthly invoicing, and sees its invoices, on the website: My Tyrebiter's "Monthly invoicing" opens
it in the phone's browser.

My listings is the website's own (`ui/MyListings.kt`; `data/Mine.kt`): buyers' questions to answer, the tabs with their
counts, and each listing's page with what it needs next: finishing or deleting a draft, paying to list, the reserve,
accepting or declining a bid below the reserve or an offer (asked on the page, never a pop-up; the offers buyers have
made, each with Accept, Counter-offer and Decline, and whether the listing takes them: `SellerOffersBox`, with what's
waiting at the top of My listings: `OffersToAnswerBox`; screenshots "My listing, offers", "My listings, offers to
answer" and "My listing, sold by an offer"), the sale and the buyer's details, feedback, taking it down, renewing or listing it again, and promoting it. The screens run the calls
(`MineActions`) and the content only draws, so the screenshots ("My listings", "My listing, live auction", "My listing,
sold", from `tests/fixtures/api/seller-listings.json`) never call the API. A listing fee's tax invoice opens in the
phone's PDF viewer, read through the app's own `FileProvider` (`invoices/` in the cache). Every word is the website's
(`assets/shared.json` `words.mine`, `MineLines` held by `tests/fixtures/words/app.json` "mine").

## Search

Search is the website's own (`ui/SearchScreens.kt`; `data/Search.kt`): suggestions as you type (the API's
`/api/lots/search/suggest`), then the results with every category and its count, the order, the filters chosen as
chips (the heading and the chips come with each page from the API), "Save this search", and the filters over the
screen (`FilterDialog`): each group only where the category has it (`SearchWords.groups()` = `filterGroups()`), the
makes and models in the website's order (`makes()`, `models()`), each change searched straight away. The screen runs
the calls (`ResultsModel`) and `ResultsContent` and `FilterPanel` only draw, so the screenshots ("Search results",
"Search filters", from `tests/fixtures/api/search.json`) never call the API. Every choice and word is the website's
(`assets/shared.json` `words.search`), the rules held by `tests/fixtures/words/app.json`.

A build older than the API's minimum (`/api/app/config`'s `minVersion.android`, the setting `app.min_android`) shows
only "Time for an update." and a button to Google Play (`stores.android`, else the app's own page), and the site's
notice (`notice`) shows on Discover.

Pick-up near me (migration 125; register section 73: the reference site's "Pickup near me", in its apps): in the filter panel's
Location, above the suburb or postcode (`NearField`). Tapped, `NearMe` (`ui/NearMe.kt`, made by `rememberNearMe` on the
results screen, so the screenshots draw the button without it) asks for approximate location the first time
(`ACCESS_COARSE_LOCATION` only; the manifest removes `ACCESS_FINE_LOCATION`, should a library ask for it: Google Play's
location policy requires Android 17's location button only for one-time precise location, and gives a local
marketplace's nearby items as a use for approximate location), takes one
fix from the fused or network provider (`LocationManagerCompat.getCurrentLocation`, 15 seconds at most), the data layer
rounds it to two decimal places and asks the API for the nearest suburb with no sign-in (`nearestPlace()`,
`POST /api/places/nearest`), then the search is near that suburb with Pick-up available (`pickup=1`, also a switch of its
own). Location off or refused says so, with a button to the phone's settings. In the Play Console's Data safety, it
isn't collected: it leaves the phone only to answer that one request and is processed ephemerally, which Google's
guidance doesn't count as collected; declared anyway, it's Approximate location, processed ephemerally, not shared, for
app functionality, optional.

Search by photo (register section 82: the reference site's search by photo, the camera beside its app's search bar): the camera
beside the search bar, on Discover and Search (`PhotoButton`, only while `/api/app/config`'s `photoSearch` says it's set
up), opens `PhotoSearchDialog` (`ui/PhotoSearch.kt`): what it does and that the photo goes to Anthropic's Claude and isn't
kept, then Take a photo (the camera app writes it into the app's own cache, `camera/search.jpg` through the
`FileProvider`, where it's read once and deleted: `rememberShot()`) or Choose a photo (the system's photo picker, no
permission). The photo is redrawn on the phone as a JPEG at most 1,568 pixels across (`redrawn()`), so
where and when it was taken stays behind, and sent once with no sign-in needed (`photoSearch()`,
`POST /api/lots/search/photo`, `data/PhotoSearch.kt`; `PhotoSearchModel` keeps it through turning the phone); the search
it became opens as any search does, by its link, and its results say "From your photo:" while they're that search
(`PhotoNoteBox`, `LocalPhotoNotes`), with "Try another photo". Screenshots "Search with a photo" and "Search results,
from a photo". In the Play Console's Data safety, declare Photos and videos, Photos: collected (Anthropic may keep it up
to 30 days, so it isn't only processed ephemerally), not shared (Anthropic is our service provider), for app
functionality, optional.

Help writing a listing (migration 143; register section 92: the reference site's AI description tool and its Price
Suggester): on List an item's details step, "Write it for me" under the description while `/api/app/config`'s `describe`
is on (`DescribeBox`, `ui/ListingHelp.kt`): the seller picks what's true about it (`DescribeWords.groups()`, the condition
one at most, 8 in all) and adds notes, the API has Claude write a description from that and the form (`describe()`,
`POST /api/listings/describe`), and the draft is used only when they say (in place of what's written, said first); on the
price step, the price guide (`PriceGuideBox`, `priceGuide()`, `POST /api/listings/price-guide`), shown once it answers,
with "Use $X as my starting price" (or asking or Buy Now price) and the website's searches for similar listings. The
words are shared.json's `words.listHelp`, held by app.json's `describeTags` and `priceGuideView` cases (`ListingHelpTest`).
Screenshots "List an item, write my description" and "List an item, price guide". In the Play Console's Data safety,
what's typed into the notes is App activity, Other user-generated content: collected (Anthropic may keep it up to 30
days), not shared (Anthropic is our service provider), for app functionality, optional.

Listings you might like (migration 134; register section 83: the reference site's home page stripe "Recommended for You"): a
member's own on Discover, after the featured listings (`rememberSuggestions`, `suggestions()`, `GET /api/suggestions`;
screenshot "Discover, for a member"), worked out by the API from the listings they've looked at (Recently viewed),
watched and bid on, and their saved searches; "About these" opens Recently viewed, where their switch is
(`RecentlyViewed.suggest`, `suggestListings()`). A listing's "Other listings you might like" are the API's `similar`:
the same make and model first. In the Play Console's Data safety, declare App activity, App interactions (the listings
looked at while logged in) and In-app search history (saved searches): collected, not shared, for App functionality and
Personalization.

Who comes back (migration 173; register section 127): `GET /api/me`, which the app asks as it opens for somebody logged
in, marks that they used the Android app that day, once, and nothing else (never a screen or a search). In the Play
Console's Data safety add Analytics as a purpose of App activity, App interactions: collected, never shared, linked to
the person. Our team sees totals only.

By email each week (migration 135; register section 84: the reference site's vehicle recommendation emails), only for members who
turn it on: "Email me new ones each week" under the switch on Recently viewed (`RecentlyViewed.suggestEmail`,
`suggestEmails()`; screenshot "Recently viewed") or the "Listings you might like" row of the alert settings (email
only, off until chosen: `MemberWords.OFF_BY_DEFAULT`). The API sends them. In the Play Console's Data safety, declare
Personal info, Email address for Advertising or marketing as well as Account management and App functionality (these
emails and the newsletter promote listings).

## Stores and compare

Stores are the website's own (`ui/Stores.kt`; `data/Stores.kt`): every store on show (Discover's Stores band), and a
store's page (About the seller on a listing opens it): its banner, logo and colours, About, Contact (a tap rings it),
its feedback and record, its own pages opened in place, its banners taking turns (`StorePromos`: held while dragged,
a pause button, still when the phone's animations are off; one with a category or a search narrows the listings), and
every listing it has live, with the search box and categories from 7 live (`StoreLines.search()` = `storeSearch()`).
Where it is on the map (migration 166; `docs/legal-basis.md` section 120) shows there and on each of its listings
(`ui/StoreMap.kt`; `data/StoreMap.kt`): our own API's picture with the pin in its middle, dark when the phone is, closer
or further out, its address, and "Get directions" (Google Maps' app, or the browser); a listing kept in another suburb
says so. The screenshots show `map-light.webp` and `map-dark.webp`, a town that doesn't exist (`WithMap`).
Compare is the website's too (`ui/CompareScreens.kt`; `data/Compare.kt`): "Compare" on a listing (not parts), four at
most, kept in the app's own `SharedPreferences` only (`Comparing`, `LocalComparing`); the bar above the tabs
(`CompareTray`); and the compare screen, the website's rows (`Compare.rows()` = `marketCompareRows()`). The screens
run the calls and `StoresContent`, `StoreContent` and `CompareContent` only draw, so the screenshots ("Stores", "A
store", "Compare", from `tests/fixtures/api/stores.json`, `store.json` and `compare.json`) never call the API.

## Help and the legal pages

Help and the four legal documents are the API's (`GET /api/legal/{doc}`, filled with the live fees and the business's
details): the app never holds legal wording. `ui/Legal.kt` shows them (`LegalScreen`, `HelpScreen`) with the pages' own
words from `assets/shared.json`'s `words.legal` (`LEGAL_PAGES`, `HELP_PAGE`); the copy's bold and links are read by
`LegalText.runs()` (= `legalRuns()`), Help's search by `LegalText.search()` (= `helpSearch()`), both held by
`tests/fixtures/words/app.json`, and `LegalContent` and `HelpContent` only draw (screenshots "Marketplace terms" and
"Help", from `tests/fixtures/api/legal-terms.json` and `help.json`). A link to one of them on a screen opens it in the
app (`nav.open`); one in a dialog (confirming a bid, Buy Now, the Terms to accept) or over the top (joining) still opens
the browser.

## Finance and insurance

`ui/Finance.kt`: a listing's "Finance and insurance." box (`FinanceBox`, while it's for sale and isn't parts: the API's
estimate, `LotBundle.finance`), finance (`FinanceScreen`/`FinanceContent`: the repayment calculator, then the lenders
we compare; screenshot "Finance") and insurance (`InsuranceScreen`/`InsuranceContent`: what's being insured, then the
insurers' features, their PDS and TMD; screenshot "Insurance"). The figures are kept in `PartnerForm` (a ViewModel, so a
listing opened from the page and back keeps them), the partners come from `GET /api/partners` (`data/Finance.kt`).
"Check your rate" and "Get a quote" open the partner's own site through `/go` in the browser; "Ask them to call me" is
`LeadDialog` (sign in or finish joining first, then the member's verified details, a postcode and the consent ticked:
`POST /api/leads`, `sendLead`). The sums and sentences are the website's (`FinanceLines`), the words shared.json's
`words.finance` (the comparison rate warning and the referrer notes word for word), all held by
`tests/fixtures/words/app.json` and `FinanceTest`, which reads the API's own answers (`partners.json`,
`lot-finance.json`).

## Vehicle checks, history reports, inspections and mechanics

Background checks (migrations 157 and 159; `docs/legal-basis.md` sections 111 and 113; `ui/Background.kt`,
`data/Background.kt`) are off until the API says a supplier's connected. A listing shows what the records say
(`BackgroundCheckBox`), and My listing shows the seller theirs (`SellerBackgroundBox`): what each answer means, and what to
do about it. No check is ever free: a listing's price pays for one as it's listed and one as an offer's accepted (the plan
picker says so: `BackgroundWords.planLine`), and any other is bought. Buying another is in place (`ServicePay`,
`ui/ServicePay.kt`, `data/Services.kt`): what it costs, then a business's account, the balance, a saved card (after the
phone has checked it's them) or a new one in Stripe's sheet: `POST /api/services` `{ kind: "check", lotId, method, card,
app: true }`, then `/api/services/confirm` `{ intentId }`, asked up to 4 times; a payment the API gave straight back
(`code` "given_back") is final and says so. Screenshots "Listing, background check", "My listing, background check" and
"My listing, another background check".

Before you buy (migration 160; `docs/legal-basis.md` section 114; `ui/BeforeYouBuy.kt`, `ui/Reports.kt`,
`data/BeforeYouBuy.kt`): under the check, a listing's rows open a vehicle history report and booking an inspection. An
inspection (`InspectionsScreen`, `/inspections?lot=`) is with the companies that would look at that listing where it is,
each on its own site through `/go`; Find a mechanic (`MechanicsScreen`, `/mechanics`, from My Tyrebiter) is the businesses
on Tyrebiter with a workshop near a suburb or postcode, nearest first, each with its repairer licence where its state wants
one, then the companies that book one online. A history report is **bought on the website**, in the phone's browser
(`/history-report?lot=`), never in the app: it's digital content, which Google Play and Apple want sold through their own
billing (section 114 says what to check before the app is sent to them). It's read here: `/account/reports?session=…`,
where Stripe sends them back, opens the app, which confirms the payment and opens the report (`ReportsScreen`,
`ReportScreen`: waited for while the records are read, then each part in the API's own words, its PDF and the PPSR's
certificate in the phone's PDF viewer). The words are shared.json's `words.beforeYouBuy` and `words.services`, held by
app.json's cases, `BackgroundTest` and `BeforeYouBuyTest`, which read the API's own answers (`service-check.json`,
`reports.json`, `report.json`, `mechanics.json`, `partners.json`). Screenshots "Inspections", "Find a mechanic", "Vehicle
history reports" and "Vehicle history report".

In the Play Console's Data safety, a check or a report a member buys is Financial info, Purchase history: collected, not
shared, for app functionality.

## Value my car

`ui/Value.kt` (migration 161; `docs/legal-basis.md` section 115; `data/CarValue.kt`): what one's worth by its make, model, year and
kilometres, from what's sold on Tyrebiter (`GET /api/value`, no log-in), as a lower, middle and higher price with where they
come from (`ValueWords.view()`); and by number plate while a valuer's connected (`AppConfig.value`'s `plates`; `POST
/api/value/plate`, a member who's authenticated), sent in the request, never an address. What's asked and what came back are
kept in `ValueModel` while the phone turns. Selling, "Start a listing" opens List an item with its details filled in
(`Route.ListItem(start)`, `ListingStart`); buying, ones like it for sale, an inspection or a history report. It's in My
Tyrebiter's menu and on Discover once it can price enough to be any use (`value.shown`), and any link to `/value-my-car` opens it.
The words are shared.json's `words.value`, held by app.json's cases and `CarValueTest` (`tests/fixtures/api/car-value.json`,
`plate-value.json`). Screenshots "Value my car" and the seven after it.

In the Play Console's Data safety, a number plate a member asks us to value is Personal info, Other info: collected, not shared,
for app functionality. The valuer looks it up for us and isn't told who asked; if its agreement lets it use the plate for
itself, that's sharing, so read it first. We delete the plate after 30 days.

## Couriers

`ui/Couriers.kt` (migration 162; `docs/legal-basis.md` section 116; `data/Couriers.kt`), on while there's a company to book them
through (`AppConfig.couriers`). In List an item's Shipping step for parts and gear, and on a shipping template,
`CourierEstimateBox`: a bag or a box, its size and weight, and what a courier would cost to each state, put on the listing with
one tap (`CourierCosts` keeps it while the phone turns). On a sale in My listings, on a purchase to be picked up, and in My
Tyrebiter's Couriers, a courier to book (`NewCourierScreen`, its `NewCourierModel` a ViewModel: the parcel, where it's going (a
sale's is the buyer's own address), the courier and the day, what it won't carry, then the pay box), and one that's booked
(`CourierScreen`: what to do, its label in the phone's PDF viewer, where it's been, cancelling it, telling us something's wrong,
an extra charge). `SaleCourier` is where it's up to, for both sides of a sale. Any link to `/account/couriers` opens them
(`Route.Couriers`, `Route.NewCourier(sale)`, `Route.Courier(id)`; in the App Links). The words are shared.json's `words.courier`,
held by app.json's cases and `CourierTest`, which reads the API's own answers (`tests/fixtures/api/courier*.json`,
`seller-couriers.json`, `purchase-courier.json`, `purchase-send.json`). Screenshots "List an item, courier costs", "Book a
courier" and those after it, "Courier bookings", "Courier, booked", "Courier, on its way", "My listing, couriers" and
"Purchase, its courier".

In the Play Console's Data safety, the names, addresses and phone numbers a member gives to book a courier are Personal info
(Name, Address, Phone number), and the booking is Financial info, Purchase history: collected, for app functionality. The
courier company carries the parcel for us, so what it's sent isn't sharing.

## Reviews & advice, and the New Car Showroom

Migration 168; `docs/legal-basis.md` section 122. Each is on Discover and in My Tyrebiter's menu once there's something in it
(`AppConfig.reading`, `AppConfig.showroom`: ours, or a partner's own website, which opens in the browser), and any link to
`/reviews-advice…` or `/new-cars…` opens it.

- `ui/Reading.kt`: the front page (each section's newest), a section or what a search found (`ReadingListScreen`: reviews by make
  and model, advice under its topics), and a piece (`ArticleScreen`), drawn from `data/Reading.kt`'s `ArticleBlock`s: an article is
  never markup. Who paid for it, who lent the car and whose it is come before the piece itself. A link to one of our own pages
  opens here; any other, and a video, opens outside the app.
- `ui/Showroom.kt`: the makes, a make's models, and a model: what's for sale (`LotCard`), and its versions with their drive-away
  prices once a data company has them. The table's lines scroll together, each one's name staying where it is.
- New, a demonstrator or used: the first question in List an item's details (`ListField.start`, `hints`, `choices(business)`,
  `ListingForm.picked()`), a row on a listing, the first word on a card when it's new or a demonstrator, and Refine's "New or used".
- `data/Reading.kt` and `data/Showroom.kt` hold the answers and the words (shared.json's `words.reading`, `words.showroom`,
  `words.condition`), held by `ReadingTest` and app.json's cases. Screenshots "Reviews and advice", "Car reviews", "Buying advice",
  "An article", "A buying guide", "New Car Showroom", "A make in the showroom", "A model in the showroom" and "List an item, new or
  used", from `tests/fixtures/api`: nobody and nothing in them is real.

## Taking 360° spins

For a business's team, whose role includes 360° spins (migration 167; `docs/legal-basis.md` section 121; the rules
`src/lib/spinCapture.ts`): My Tyrebiter's "360° spins", with how many are waiting to go, only for someone with a place in a
business (`Profile.dealer`). `/dealer/spins` opens it (`Route.DealerSpins`; the rest of the dealer dashboard is the website's).

- `ui/DealerSpins.kt`: the business's listings, found by title or stock number, each with its spin and its inside; one of them
  (`Route.DealerSpin(id)`: look at it, take it, choose its photos, turn it the other way, blur or not, take it off, the inside
  and its front, hotspots); and spins waiting to be sent. A spin can be taken before the listing's there (stock on its way) and
  finds it by its stock number.
- `ui/SpinCamera.kt`: the camera. How it works first (walking round it, or a turntable), then the screen turned on its side and
  kept there, a 3-second countdown, and one lap. The app knows how far round they are from this device's gyroscope and gravity
  sensor (`Motion`, `data/SpinCapture.kt`'s `Lap`), so it takes 36 pictures evenly round it by itself, says when it's not
  level, too fast or going back the other way, and finishes when they're back where they began. With a turntable, or no
  gyroscope, it goes by the clock (`Timed`) and they say when they're back. Then a look: drag it round, open it on the view in
  front of you, blur the background, use it or take it again.
- The camera is CameraX (`Feed`: 1920 by 1080, only the pictures that are kept are written, 1,280 across, as JPEGs with nothing
  about where they were taken; the wide lens where there is one). `requestedOrientation` is asked for while the camera's open
  and nowhere else (`tests/unit/applayout.test.mjs`): a spin's pictures are wider than they're tall.
- `data/SpinQueue.kt` and `SpinWork.kt`: what's waiting to go, kept in the app's own files (never backed up) until it's sent,
  one at a time, oldest first, by WorkManager, so it carries on when the app's closed, waits for a network (or for Wi-Fi, their
  choice, `spins` preferences), and tries again by itself. One the API refuses stops and says why. The blur is drawn by our
  server after the spin's there.
- `ui/InsideMaker.kt` (a 360° camera's own photo, chosen from this device, turned to face the front) and `ui/SpotsEditor.kt`
  (hotspots: tap where it is, what it shows, its photo or video, follow it round).

The app names Android's camera permission for it (`android.permission.CAMERA`), asked for as someone goes to use the camera
(`CameraAccess`, `ui/Camera.kt`), and because it does, Android wants it before the camera app is opened for a photo too, so
every photo goes through `rememberShot()`. No microphone: the manifest removes `RECORD_AUDIO`, and a spin has no sound. The
sensors need no permission at the rate they're read. Neither a camera nor a gyroscope is required to install the app.

Rules are held by `tests/fixtures/words/app.json` (`SpinCaptureTest`, `DealerSpinsTest`) and the queue by `SpinQueueTest`.
Screenshots "Spins", "Spins, one listing", "Take a spin, …", "Hotspots, …" and "The inside, how to take it", on
`tests/fixtures/api/dealer-spins.json`, `dealer-spots.json` and three pictures of a ute that doesn't exist (`spin-00.jpg`,
`spin-09.jpg`, `spin-18.jpg`).

In the Play Console's Data safety, a spin's pictures are Photos and videos, Photos: collected, for app functionality; they go on
the business's listing for anyone to see. Its App access page needs a log-in with a business on it for Google's review.

## Ads

`ui/Ads.kt`: the website's ad spots where they fit on a phone (migration 121; `docs/legal-basis.md` section 69), as
the reference site runs ads in its own app: the home spot under the categories on Discover, the search spot's banner after the
4th and the 10th result and a native ad after the 7th (`ResultsContent`, `AdLines.feedSlots`; on whole rows on a
tablet), the listing spot under a listing's questions (never on a dealer's branded listing) and the watchlist spot
under the watchlist. `AdSpots` (given to the screens as `LocalAds`; none in the screenshots unless one gives its own)
reads `GET /api/ads` at most once a minute, and each spot shows the website's pick (`AdLines.pick`, aimed only at what
the page is about). A banner (`BannerAd`) says "Advertisement" or "From Tyrebiter" above its picture at the spot's size
that fits; a native ad (`NativeAd`) is laid out like a listing's card, with nothing on it a listing has. A view counts
once half of it has been on screen for a second, and a tap is counted on its way (`POST /api/ads/click`): our own pages
open in the app (`AdSpots.ours`), anything else in the phone's browser. Every ad has its options (the round button,
"About this ad"): why it's there and that nothing about the person chose it, and reporting it (`AdOptions`: what's
wrong, a note, `POST /api/ads/report`), logged in or not. Screenshots "Search results, ads" and "Native ad, about this
ad"; `AdsTest` reads the API's own answer (`tests/fixtures/api/ads.json`).

A business's Dealer Ads (migration 149; `docs/legal-basis.md` section 98) run on Discover and in search results,
shown only to its audience (`AdLines.chosen`, `inAudience`): a search near one of its postcodes (`AdContext.pc`, from
the search's `near`), or a member whose own audience has it. `AdSpots.loadMine()` (from `LoadAds`) asks `GET
/api/ads/mine` as the member, once they're signed in and a running ad has an audience (`aim.who`), and keeps it only in
memory; "About this ad" says why it's theirs (`AdLines.why(…, chosen)`) and links to Recently viewed, where "Show me ads
based on what I look at" (`RecentlyViewed.ads`, `adsPersonal()`) turns it off, and the ads ask again. Screenshot
"Recently viewed".

In the Play Console, App content: answer Ads "Yes, my app contains ads", and in Data safety declare App activity, App
interactions (an ad seen or tapped, with the page's category, state and the ad's size: not linked to the person, never
shared, for analytics and advertising) and Other user-generated content (a report about an ad, with the member's
account when they're logged in, for app functionality). For Dealer Ads add Advertising or marketing as a purpose
of App interactions (the listings a member looked at) and Personal info, Address (the postcode on their account),
collected, never shared: Tyrebiter picks the ad itself and nothing about the person reaches the business. The app has
no advertising ID (its manifest removes the permission, should a library ever ask for it).

## Links

Links to the website open in the app (App Links, verified by the website's `/.well-known/assetlinks.json`, which
needs `ANDROID_CERT_SHA256`): a listing, a search, the watchlist, the account's pages (a purchase, filing a dispute
report on it, and a report: `/account/disputes/…`), a member's page, List an item (`/sell/new`, a draft with `?id=`), My
listings (`/sell/dashboard`, a tab with `?tab=`), shipping templates (`/sell/shipping-templates`), every store (`/stores`), a store's page (`/stores/…`, with `?cat=` or `?q=`), compare (`/compare?ids=`), Help (`/help`, with
`#section`), the legal documents (`/terms`, `/seller-agreement`, `/website-terms`, `/privacy`), finance (`/finance`,
with `?lot=` or `?price=`), insurance (`/insurance`, with `?lot=`, `?make=`, `?model=`, `?year=`), inspections (`/inspections`, with `?lot=`), Find a
mechanic (`/mechanics`, with `?near=` and `?within=`), Value my car (`/value-my-car`, with what's asked), Reviews & advice (`/reviews-advice`, a
section, and a piece in it), the New Car Showroom (`/new-cars`, a make, and a model of it), the history reports they've bought (`/account/reports`, one at
`/account/reports/…`), signing in and joining. Every other page of the website opens in the phone's browser (`Browser.open`), never back into the app.
