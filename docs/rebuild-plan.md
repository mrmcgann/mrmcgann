# The rebuild: built the way Trade Me builds

Rory's decision (12 December 2026): Tyrebiter is rebuilt in the languages and on the infrastructure Trade Me uses,
for the same resilience in a market several times the size of New Zealand's, before launch. This file is the plan,
what's done, and the rules for working on it.

## Trade Me's stack, and ours

| Layer | Trade Me | Tyrebiter before | Tyrebiter now |
| --- | --- | --- | --- |
| API | C# on .NET | Next.js API routes (TypeScript) | C# on .NET 10 (`api/`) |
| Website | Angular, rendered on the server | Next.js (React) | Angular 22 with server rendering (`web/`) |
| iPhone app | Native: Swift | Expo (React Native) | Native: Swift and SwiftUI (`ios/`) |
| Android app | Native: Kotlin | Expo (React Native) | Native: Kotlin and Jetpack Compose (`android/`) |
| Hosting | Google Cloud: Cloud Run | Vercel | Google Cloud: Cloud Run (`infra/`) |
| Database | AlloyDB for PostgreSQL | Supabase (PostgreSQL) | AlloyDB for PostgreSQL: the same schema and rules |
| Edge | Fastly (CDN, Next-Gen WAF) | Vercel's | Fastly: cache, Next-Gen WAF, DDoS protection |
| Queues, data | Pub/Sub, Kafka, BigQuery | Postgres outbox | Pub/Sub, BigQuery (the outbox stays the record) |
| Search | Elasticsearch/OpenSearch, .NET, fed by events | Postgres (`search_lots`) | Elasticsearch or OpenSearch fed from the database (migration 69), on once `search-url` is set; the database answers until then |
| Infrastructure as code | Terraform | none | Terraform (`infra/`) |

## What stays

- **The database is the rulebook.** Every money and bidding rule, the listing checks, row-level security and the
  alerts stay in PostgreSQL (`supabase/migrations`, 59 of them, and the database tests). AlloyDB is PostgreSQL, so
  they move unchanged. New rules are still new migrations.
- **The API's contract.** The same `/api/...` paths and the same JSON, so the old and new services can run side by
  side behind Fastly, route by route, and the apps can't tell which answered. The C# API runs each request as the
  caller (`anon`, or the member with their token's claims) exactly as PostgREST did, so `auth.uid()` and every policy
  work as they are.
- **The shared rules in `src/lib`.** The website imports them as they are (`@/lib/...`). The API and the native apps
  get what they need exported, never retyped: `api/tools/export-shared.mjs` (filter lists, the 16 categories in
  Trade Me Motors' order, each state's clock, the listing words) and `scripts/export-native-art.mjs` (the
  silhouettes, the icons and both apps' two looks, light and dark). CI fails when an export is out of date.
- **The design.** Bright white with the flavour colours, Plus Jakarta Sans and Fraunces italic, on every screen.

## Done: phase 0, the foundation (12 December 2026)

- **API** (`api/`): public reads (home, search, a listing, live prices) and the member basics (`/api/me`, the
  watchlist with reminders, favourite sellers), in-process caching plus edge cache headers for Fastly, rate limits,
  JWT sign-in tokens, the edge check. 26 tests against a real database built from the migrations. Its answers match
  the current API's, field for field.
- **Website** (`web/`): home, search with the filter panel and the search box, the listing page, the header and
  footer; rendered on the server, with the server's API answers handed to the browser (no second fetch).
- **iPhone app** (`ios/`): the four tabs (Discover, Notifications, Watchlists, My Tyrebiter), Discover, all
  categories, search, results, the listing, the signed-out member tabs, links to listings opening in the app.
  `TyrebiterKit` (models, API, words) has 14 tests that run on Linux and on a Mac.
- **Android app** (`android/`): the same screens as the iPhone app. 14 tests, Android lint clean, and screenshots of
  Discover, a listing and a signed-out tab checked on every change.
- **Containers**: `api/Dockerfile` (Microsoft's chiseled ASP.NET image: no shell, non-root, 243 MB) and
  `web/Dockerfile` (Node 24, non-root). Both built and run together against the database.
- **Infrastructure** (`infra/`): Terraform for the whole of production: a private network, AlloyDB (high
  availability, continuous backup with 14 days of point-in-time recovery, daily backups kept 30 days), Cloud Run for
  the API and the website (at least two warm instances each, across zones), Cloud Storage (public photos, private
  files), Artifact Registry, Secret Manager, Pub/Sub, BigQuery, Cloud Scheduler (the clock, paused until phase 1),
  and Fastly (routing, health checks, Next-Gen WAF in blocking mode, DDoS protection, HTTP/3, Brotli, HSTS,
  certificates). Validated; not yet applied (it needs the accounts below).
- **The edge check**: Fastly adds a secret (made by Terraform, kept in Secret Manager) to every request it passes
  on; the API and the website refuse anything without it, so nobody can go around the cache and the firewall.
- **CI** (`.github/workflows/rebuild.yml`): every piece built and tested on each push, the images built as they'll
  run, Terraform validated; and the iPhone app built on GitHub's Macs (`iphone.yml`, by itself: they can be hours coming, and
  nothing that goes up by itself waits for them).

## Phase 1, done: the API (12 to 18 December 2026)

Done (12 December 2026), each with tests against the real database:

- **The words**: the website's error words (`friendly()` and the marketplace, feedback and balance words) live in
  `src/lib/errorWords.ts`; `api/tools/export-error-words.mjs` exports the fixed ones and 4,831 cases made by the
  website's own functions, and the C# words (`api/src/Tyrebiter.Api/Words/ErrorWords.cs`) must say every one the same.
  The other words the API says (member name and comment checks, a saved search's name, the long date, "pay the
  seller") are held to the website's the same way (`api/tools/export-words.mjs`), including JavaScript's own edges
  (what counts as a space, a digit, a word boundary).
- **Request bodies** are read the website's way (`Body`, `Js`): not JSON is an empty body, a key given twice keeps
  its last value, and numbers and text come out as JavaScript's `Number()` and `String()` make them.
- **Routes**: bidding and withdrawing a bid, offers, Buy Now (finished on the spot for a marketplace sale, the buyer
  told to pay the seller), "I've paid the seller", questions to the seller, feedback (leave, reply, report), member
  names, saved searches, push tokens, alert settings (signed in or from an email's link: email and push only),
  accepting the Terms, marking notifications read, a member's position on a listing, bid history, search counts,
  listings by id ("Recently viewed") and view counts.
- **The balance** (`/api/balance`): top-ups by card (Stripe's checkout page, or the app's card sheet, through Stripe's
  own .NET library), PayID or bank transfer, coming back from Stripe, and withdrawals; the same requests, words and
  idempotency keys as the website's. Card payments sit behind `IPayments`, so tests stand in for Stripe.
- **Selling** (`/api/listing-fee`, `/api/listing-fee/options`, `/api/seller/questions`, `/api/seller/reserve`,
  `/api/seller/sale`, `/api/seller/decide`): paying for a listing (from the balance, on Stripe's page, or nothing due)
  and putting it live, how long it runs, answering questions, the reserve, referred bids and offers, and the sale.
  The plan words (`cleanPlan`, `planName`, `optionsProblem`, `bandLabel`, `planFromMeta`) are held to the website's by
  exported cases.
- **Stripe's webhook** (`/api/stripe/webhook`): signatures checked, then top-ups, listing fees (a double payment goes
  straight back), invoices, stores' months and ID checks recorded, with Site health's notes.
- **List an item** (`/api/listings`, `/api/listings/photos`; 13 December 2026): a draft saved step by step and checked
  with the website's own rules (`src/lib/listItem.ts`, held to the C# `ListItem` by exported cases, lists from
  `shared.json`), the seller terms and declarations, the address and the account the buyer pays, deleting a draft,
  and photos: each one's bytes stripped of everything but the picture (`stripImageMetadata`, held the same way),
  stored, ordered and removed. Photos live in Cloud Storage (`Media__Bucket`, the media bucket, served by Fastly at
  `/media`), or in the website's Supabase Storage meanwhile (`Supabase__Url`, `Supabase__ServiceKey`), behind
  `IMediaStore`. The media bucket can't be listed (anyone can read a photo they have the address of, the way
  Supabase's public bucket works), keeps no old versions (a removed photo is gone; soft delete keeps it a week for
  staff only), and Fastly sends it no query (no `?generation=`).
- **The apps' settings** (`/api/app/config`): `src/lib/appConfig.ts` is now a pure function both the website and the
  API are held to (exported cases, odd settings included).
- **Shared limits**: the database's `hit_rate_limit()` (the same counts as the website's), the visitor's address set
  by Fastly (`Fastly-Client-IP`, which nobody can send for themselves), signed "manage alerts" links (the link
  secret is made by Terraform), and the outbox nudged after a bid, an offer or a question (until the sender moves
  here: the website's `/api/cron/send?kick=1`, `Outbox__SendUrl` and `Outbox__SendSecret`; unset, the clock sends
  within the minute).

The C# API serves the marketplace (Tyrebiter the Trade Me way). The agent model's own routes (Form 9, depots,
viewings, the live room, deposits) stay on the Next.js site, switched off, and aren't ported.

- **Stores and the ID check** (`/api/stores`, `/api/stores/image`, `/api/stores/subscribe`, `/api/stores/cancel`,
  `/api/identity/start`, `/api/identity/refresh`; 13 December 2026): a business's store page (checked with the
  website's `storeProblem`, refused in `storeError`'s words), its logo and banner (kind and size read from the bytes,
  as `imageInfo` reads them, then stripped and kept a year), paying by the month on Stripe's own page (the setup once,
  on its own line; back from Stripe, the month recorded from Stripe's invoice as it sent it), cancelling at the end
  of the month paid for, and starting and reading Stripe Identity's check. The store's words and the picture reading
  are held to the website's by exported cases; the store's tax invoice comes with the other PDFs.

- **Joining and the account** (`/api/profile`, `/api/verify/send`, `/api/verify/check`, `/api/account/business`,
  `/api/account/close`, `/api/account/delete`, `/api/unsubscribe`; 13 December 2026): the member's details (each
  problem against its field, the date of birth read as JavaScript reads it), the Terms and the creator link they
  joined by (the same signed cookie), the mobile check through Twilio Verify (or test mode's 123456), a business's
  name and ABN, asking to close, deleting the account (what stops it, the saved card and the sign-in removed, both
  emails) and one-click unsubscribing. Emails go straight through Resend (`Resend__ApiKey`, `Email__From`) or to
  the log; the alerts still go through the outbox.

- **The site's own counters and forms** (`/api/t`, `/api/errors`, `/api/health`, `/api/ads/seen`, `/api/contact`,
  `/api/reports`, `/api/estimate`; 13 December 2026): visits for Insights (where a visit came from, the device, the
  page, a search's words, the visitor's state from Fastly, and an anonymous code for the day: no cookies and no
  addresses kept), error reports from browsers and the apps for Site health (cleaned of email addresses, numbers,
  tokens and secrets, and grouped, exactly as the website does: `src/lib/traffic.ts` and `src/lib/errorTrack.ts` are
  held to the C# by exported cases, the regular expressions shared through `shared.json`), the yes-or-no answer for an
  uptime monitor, banner views (totals only, capped per network), the contact form, reporting a listing, and what
  similar ones sold for. The API's own failures now reach Site health too: a crash (500) and an unexpected database
  error are recorded the website's way, with the release the image was built from.

- **Banner and partner links, and partner enquiries** (`/go/ad/[id]`, `/go/[slug]`, `/api/leads`; 13 December 2026):
  a click on a banner goes to the advertiser's page tagged with the spot it was in (or to our own page), a click on a
  partner to its link filled with the listing's and loan's details, each counted for real people only; an enquiry
  carries the member's own verified details and the exact consent words to the partner through the outbox, with a
  copy to the member. Web addresses are read and written exactly as the website's `new URL()` does (`WebUrl`, held
  to Node by exported cases), so a link sends people to the same place from either.

- **The outbox sender** (13 December 2026): queued emails, texts and pushes go from the API the way the website's
  `drainOutbox()` sends them (the words, HTML and opt-out links held to `src/lib/outboxWords.ts` by exported cases),
  once `Outbox__SendUrl` is unset; until then the API nudges the website's sender. It never sends a channel it can't
  really send (no Resend key, or texts without Twilio's Messaging): those go back to the queue.

- **The clock** (`/api/cron/process`, `/api/cron/send`; 13 December 2026): the website's every-minute steps in its
  order (closing listings, finishing sales, alerts, reminders, saved searches, the numbers, tidying, sending), each
  guarded and recorded, run by Cloud Scheduler with its Google-signed token (checked by the API) or the cron secret.
  Every step is safe to run twice at once. The weekly newsletter moved on 17 December 2026, in the marketplace's own
  words (below), and the information machine the same day (the next item); only card holds and video clean-up (the
  agent model's) stay with the website's clock.

- **The information machine** (17 December 2026): the clock's last jobs. Every 10 minutes IndexNow (Bing and the
  other engines) hears about listings that went live, changed or sold, naming the key at the site's own root,
  `/indexnow-key.txt` (the same key as the website's; the new website's server passes on the API's copy); each night the SEO audit checks every live listing
  and fetches a sample of our pages the way a search engine does, and Google Search Console's numbers are copied in
  (signed in as the API's own service account: no key file), with the sitemap resubmitted on Mondays. Each morning the
  insights engine writes what it noticed, and the briefing goes to admins at its hour (Claude's summary of the week if
  `anthropic-api-key` is set). Site health runs every minute, its fixes worded for Google Cloud (Cloud Scheduler, Cloud
  Run, Secret Manager, AlloyDB, Fastly), and the sender runs it when the clock stops; Claude Code's fixes are brought up
  to date every 5 minutes. The rules and every word are the website's, made shareable (`src/lib/insightWords.ts`, the
  hosts' words in `src/lib/healthChecks.ts`), and 1,100 exported cases (SEO checks, Search Console's rows, every KPI,
  the dashboard's numbers, insights, briefings, 140 sets of health measurements on both hosts, Claude Code's comments)
  hold the API to them. Terraform gives the API the business's details for its tax invoices (a placeholder fails Site
  health), the alert email, Search Console, the repository for Claude Code and the two new secrets.

- **The tax invoices** (`/api/listing-fee/{id}`, `/api/stores/invoice/{id}`; 17 December 2026): a seller's listing fee
  (or upgrade) and a month of a store, as PDFs, each member's own only. Both sides draw the same pages from
  `src/lib/paper.ts`: the website prints them through pdf-lib, the API through its own small PDF writer in the same
  standard fonts, measured with pdf-lib's own numbers (exported), so the two PDFs look the same to the pixel. The agent
  model's paperwork (its invoices, contracts, certificates, statements and Form 9) stays on the website, switched off.

- **Monthly GST receipts** (`GET /api/balance/gst-receipts`, `GET /api/balance/gst-receipt?m=`; 17 December 2026): new
  on both, the Trade Me way. A tax invoice for each month's fees that have no tax invoice of their own (top-up and
  cash-out fees, success fees on parts, less one refunded that month), ready once the month has ended, from the
  database's own reading of the member's fees (migration 56); the website lists them on the balance page. Both draw the
  receipt from `src/lib/paper.ts`, held together by exported cases.

- **The search reader** (`GET /api/lots/search/read?text=`; 17 December 2026): what someone types ("hilux under 30k
  in qld diesel") read into filters the way the website's search bar reads it, for the apps to show as they type and
  search with. The reader's patterns and word lists come from `src/lib/search.ts` and `vehicles.ts` as written, and
  287 cases (makes, models and nicknames, prices, years, distances, sizes, places, kinds, lot numbers, odd typing)
  hold every answer to the website's.

- **The search bar's suggestions** (`GET /api/lots/search/suggest?text=`; 17 December 2026): the lines that drop down
  as someone types (a category, a kind, a make or model with the number live beside it, a state, a listing number,
  what the reader makes of the whole line, and a keyword search), from `suggest()` in `src/lib/search.ts` with its own
  lists, kept at the edge as long as the counts are. 524 cases (every few letters of makes, models, kinds and places,
  whole lines, odd typing, with and without counts, and shorter lists) hold every answer to the website's. Since
  19 December 2026 (migration 66) a store on show is suggested by its name too (the counts carry the stores when asked
  with nothing), and the new website's search box drops these suggestions down as someone types.

- **A store's sale prices and its monthly numbers** (`POST /api/seller/sale-price`, migration 67; 19 December 2026):
  new on both APIs and both websites. A store puts one of its asking-price listings on sale from My listings (the
  database decides when and how far: `seller_sale_price()`, `seller_sale_end()`), and both clocks end sales that have
  run their time every minute (`end_due_sales()`). Once a month, from 9 am Brisbane time, both clocks email each store
  last month's numbers in the website's words (`src/lib/storeStats.ts` = `Words/StoreStats.cs`, held by exported
  cases; `store_stats_due()`, `queue_store_stats()`: once a store a month, whichever clock gets there first). The
  cards and listings of both websites and all three apps show a sale (`saleLines()`, held by app.json's cases).

- **Editing a live listing** (`POST /api/listings` op `edit`, and `edit` on the GET; 17 December 2026): new on both,
  the last piece of the Trade Me spec. Until the first bid the seller changes their own live listing; what it was listed
  under stays, a higher price band costs the difference from the balance once agreed, and the database decides it all
  (migration 57). The rules and words are the website's (`src/lib/listItem.ts`), held to the API's by exported cases.

- **Signing in** (`/api/auth`; 17 December 2026): the one door, so neither the new website nor the apps ever talk to
  the sign-in service, and moving to our own sign-in in phase 4 changes the API alone (`ISignIn`; Supabase Auth
  now; `OwnSignIn`, built, below). Joining with the 6-digit code we email (a creator's code kept with the sign-in, the Terms recorded and the
  creator counted when the code is entered), signing in, a new code, a forgotten password by code (`forgot`, then
  `forgot/verify` signs them in to choose a new one), a new password or email, staying signed in, signing out (ended at
  Supabase too), an emailed link finished in the browser that asked for it (PKCE), and the admins' two-step sign-in. A
  browser's session is kept in cookies its pages can't read, and a browser is never given the tokens; an app gets them
  in the answer, for the Keychain or Keystore. The same cross-site check as the website's stops another website
  signing anyone in or acting for them. Every word is the website's (`src/lib/authWords.ts`, now used by its own sign-in
  pages too). Supabase is called with a secret key and each member's own address, so its limits count per person once
  "IP address forwarding" is on (Site health says when it can't be).

- **The staff tools, part 1** (`/api/admin`; 17 December 2026): Site health, Insights and SEO. The same door as the
  website's (the database lets in an admin who has given their authenticator code this session), and every action, and
  every refused one, written to the admin log. Site health's page (the checks, run first if they're out of date, the
  errors and how often they happen, the clock minute by minute, Claude Code's fixes) and its buttons: run the checks,
  run the clock now, retry failed messages, mark an error fixed or ignored, the alert settings. Claude Code's whole loop:
  see the job before it's sent, send it, reply, open the pull request, see its tests and files, put it live (only the
  change that was shown, only once its tests pass, never a change to the workflows) or close it. Ask Claude, answering
  as it looks (it reads the checks, errors, clock, messages, database and the code, and only suggests: every change is a
  button an admin presses), told it's on Google Cloud. Insights' and SEO's numbers for their pages, and the buttons
  that go with them (refresh the numbers, send a briefing, run the audit, ping search engines, get Google's numbers,
  send the newsletter), with the settings checked the website's way. Every word, the prompt, the tools and the issue
  sent to Claude Code are the website's (`src/lib/adminWords.ts`, `askWords.ts`, `claudeBrief.ts`), held to the API by
  366 exported cases (every setting's checks, the admin log, Ask Claude's prompt on both hosts, the issue and its facts). The rest of the admin actions (balances, stores, feedback, members, ads, creators, sales that
  fell through) are part 2.

- **The staff tools, part 2** (`/api/admin`; 18 December 2026): the staff's everyday work in the marketplace. Balances
  (match a PayID or bank top-up by its reference, pay or cancel a withdrawal with the bank's reference, correct a
  balance with a reason the member sees), sales that fell through (cancel with a free relist and a ban, or reject the
  report), stores (a dealer licence checked on the state's register, suspend, reinstate), feedback reports, members
  (ban, suspend, lift a ban, admin access, the ID check, search), ads (each banner image checked for its size, weight and
  shape and cleaned of everything but the picture; banners saved only with every check made), creators (add and edit,
  count a member for one or stop, adjust a statement, end, reinstate, mark paid), reports, contact messages, questions
  hidden, and partner leads (their status, the fee, the inspection report, which the member hears about). Each runs as
  the website runs it: as the admin where the website used the admin's own session (so the database checks them as an
  admin too), and logged. The data for every one of these pages, and for the admin log, comes from the API. The words
  and rules are the website's (`src/lib/adminActions.ts`, and the banner checks in `src/lib/ads.ts`), held to the API by
  192 more exported cases (amounts as staff type them, every banner check, GIF cleaning byte for byte).

Found on the way: confirming a listing with a member name the database refused said "Give the banner a name (only
staff see it)" (`friendly()` reads "bad_name" as an ad's "ad_name"); the website now checks and words it as the member
name page does, and so does the API. A page path or a banner spot named like one of JavaScript's built-in names
(`/constructor`, `toString`) was read as a real one (`in` looks at an object's inherited names); the website now asks
`Object.hasOwn`, as the API does; so does filling a partner's link (`{constructor}` filled in JavaScript's own code).
A marketplace win's email attached our agent-model tax invoice ("sold as agent for the seller"), and a marketplace
buyer would have had the agent model's "pay us" balance reminders; both are gone (nothing of the price passes through
us). The tax invoices called every item a vehicle and a listing a "Lot", and a long title ran off the page; they say
item and "Listing #", and a long title or name wraps in its column. The weekly newsletter still spoke the agent model:
"new vehicles", all-in prices with a buyer's premium, and "every truck's listing is checked" by us. In the marketplace
it now lists only the marketplace's own listings, with the starting price or current bid, Buy Now, and when each closes
on its own state's clock ("Friday 18 December at 7pm Perth time"), and says there are no buyer fees. The search bar
suggested what the marketplace doesn't sell: "Toyota HiLux" in "Utes & 4x4" (a search that finds nothing, since a
HiLux is listed under Cars, as on Trade Me), the ute and van kinds, Machinery and its makes, and listed every old
category under "Browse"; it now suggests only the marketplace's categories (a HiLux in Cars, "dual cab" as a Ute) and
shows only what's sold under "Browse", and says "Go to listing #10432" and "Search all listings for …" (it said "lot"
and "vehicles"). A change to a marketplace listing told watchers "We've corrected this listing" as if we had, called
it a vehicle, offered "the consultant on the listing" and gave Brisbane time; it now says the listing has changed, on
the listing's own clock, and tells a bidder they can withdraw their bid until it closes. Site health failed the
marketplace on a motor dealer licence it doesn't need ("Sellers can't sign their appointment yet … nothing can be
listed"): the licence check is the agent model's, and both runners now leave it out in the marketplace. Search
Console rows that came out the same once cut to our length (a long search, or one page on http and https) made the
website's save refuse its whole batch of 1,000 without a word; they're added together now. A page title, a Search
Console search or Claude Code's summary cut through the middle of an emoji couldn't be saved; nothing is cut through a
character now. The API wouldn't have printed the business's real details on its tax invoices in production (Terraform
didn't pass them on); it does now. The API checked members' tokens only against Supabase's old shared secret, so once
the project signs with its published keys (as the README says to set it up) it would have turned every member away;
it now checks them against the keys Supabase publishes, and the old secret only while it's set. Production never told
the API where Supabase was, so deleting an account there wouldn't have removed the sign-in; Terraform passes it now. The admin
log couldn't save an action whose detail or target was cut through an emoji (the whole line was lost without a word),
and a request with no body at all crashed the admin actions; both are kept now. Saving a setting with nothing in it
said "Saved." while nothing was saved; it says "Nothing to save." now. Ask Claude still described Tyrebiter as an
online vehicle auction that charges winners, and its explanation of an error couldn't be saved if cut through an emoji;
it describes the marketplace, and nothing is cut through a character. Claude Code's review flagged only the old
website's sensitive files: a change to the API's sign-in, payments or clock, to the infrastructure or to a Dockerfile
wasn't marked for a closer look, and Ask Claude couldn't read the new code at all (the API, the Angular site, the apps,
Terraform); both cover the new code now. Correcting a member's balance found them with a
loose match, so an underscore in the email typed could pick a different member (and two matches failed); it's an
exact match now, as counting a member for a creator was. Changing a member with an ID check state that isn't one
saved nothing at all, not even the suspension or admin access asked for, while saying it was done; only a real state
is saved now, with the rest, and a member's id that isn't one is refused. The ad spots and the Advertise page still
spoke of trucks ("where trucks are bought", "Truck pages", "between the trucks"); they speak of listings, cars, boats,
caravans and more. The note to a member that their inspection report is ready named "lot 10432"; it says "listing
#10432". A banner's name, a creator's details and a lead's note could be cut through an emoji; nothing is.

- **The staff tools, part 3, and the pages for search engines** (18 December 2026): what the old website wrote straight
  to the database from the browser, which the new stack never does. The partners editor saves through the server
  (`partner-save`), checked the same way on both: a finance rate needs its comparison rate and example (credit law), a
  partner shown on the site needs its licence and commission note, numbers must be numbers (whole ones where they must
  be), links must be secure, a partner keeps its kind. The staff's tools for a marketplace listing, on its own staff page
  (Admin → Listings, found by number, title, member name or email): take it down (one that breaks the terms, or one its
  seller says sold elsewhere or was damaged: the seller is told why and its bidders that nothing was sold, as the terms
  promise), correct an open one on the seller's word once it has bids (its details only, checked by List an item's own
  rules, shown on the listing and sent to bidders and watchers as any change is), refund its fees to the seller's
  balance, remove a bidder's bids. The admin home's numbers (the marketplace's own: live and closing listings, top-ups
  to match, withdrawals to pay, sales that fell through, reports, store licences, messages, leads, the latest sales).
  The spreadsheets: partner leads, and a marketplace seller's own listings with the fees they paid; the database writes
  every cell, so both websites and the API give the same file. And the pages search engines read: the new website's
  server writes `/robots.txt`, `/sitemap.xml` (from the API's `/api/sitemap`) and `/indexnow-key.txt`, with the same
  rules the first website now uses (`src/lib/sitemap.ts`). 107 more exported cases hold the API to the website's rules
  (every partner and correction check, the spreadsheet cells), and 96 more the new refusals' words.

Found on the way: the terms promise that we take down a listing that breaks them, "telling the seller why", and tell
its bidders, but nothing did that (staff could only change its status in the vehicle editor, which told nobody). The
seller terms promise that we correct a listing once it has bids, on the seller's word; only the vehicle editor could,
writing anything at all. The terms say "When we refund a fee, it goes back on your balance", but refunding a listing fee
only marked it refunded: nothing went back on the balance. Removing a bidder's bids told them it was "this vehicle".
The marketplace's admin home still counted the agent model's appraisals, payouts, transport quotes and card payments,
and its menu listed 39 pages, most of them the agent model's. A marketplace seller's report (CSV) had columns for a
seller fee, paying a lender and "Paid to you", none of which the marketplace has. The sitemap still listed the agent
model's pages (the auction calendar, fleet sales, "what's it worth"), the old categories' pages and not the stores, and
the category pages it listed told buyers every listing had "an auction estimate", "a PPSR search", "its all-in price",
"the vehicle's consultant" and to "collect it from the seller once you've paid us in full". The partners editor saved a
rate typed as "$7.49" as nothing at all, and took any link (even `javascript:`) for the pages members open. The API's
IndexNow notices named the key under `/api/`, which robots.txt keeps crawlers off. "We couldn't find that vehicle" and
"hasn't bid on this vehicle" say listing now.

Phase 1 is done: every route the marketplace uses, its clock and its staff tools run on the API, with the website's
words and rules. What the new website's admin pages still read from the first website's server (the settings page's
values, the newsletter's preview) comes with those pages in phase 2.

## Phase 2: the website, page by page

- **Part 1, members** (18 December 2026): signing in, joining and My Tyrebiter on the new website. Joining's four steps
  the Trade Me way (the account and the code we email, the member's details, the mobile by SMS code, then authenticated
  by a top-up of $10 or more, which can wait), signing in (an account still to be confirmed enters its code right
  there), a forgotten password by code, the emailed links (a new account, a reset, a new email) finished in the browser
  that asked, and the account pages: what's left to do, the steps, what they've won and bought, the alerts they get and
  the reminder for things they watch, their member name, business details, a new password or email, deleting the
  account (asked in the page), the balance (top-ups by card, PayID or bank transfer, what's on it, taking it back, the
  GST receipts) and notifications. The header shows the member's links straight away: the page is the same for
  everyone and cached, and a cookie that holds nothing but "someone's signed in" marks it before it paints; their name,
  balance and counts arrive once the browser has asked the API who they are. A pass that runs out (an hour) is
  refreshed and the request tried again, once. Members' pages are never kept at the edge. The words are both websites'
  (`src/lib/memberWords.ts`, the alerts' rows, the top-up's), and the API gained what the pages need: `/api/me` says
  how to top up (our bank account, from `Site__Bank*`), the member's name, `/api/purchases` and `/api/notifications`.
  Tested end to end in Chrome against the real API and database (with a stand-in for the sign-in service): 40 checks
  across every path above.

Found on the way: the API would have answered with an error (500) wherever its words hold a date or an amount (a
refusal from the database, a member name, a lead), because it ran without the Australian formats its image carries
(`InvariantGlobalization` was on); the tests run under their own settings, so they never saw it. It's off, and a test
reads the API's own settings now. A new member got their watchlist reminders by text and not by email (the first
default), and the marketplace never texts, so without the app there was no reminder at all; new members get them by
email (migration 59). The first website's marketplace join form had them agree that "vehicles are sold as is, where
is" under the agent model's "Terms of sale", its heading said "Your next vehicle", its page told search engines it was
for bidding on trucks, and its sign-in pages promised "Fees only apply to a vehicle you win"; it now says what the app
says. The top-up and a purchase still said "We'll text you"; they say "We'll let you know". A purchase on the account
page showed the agent model's "Balance due" while the buyer pays the seller; it says "Pay the seller", "You've paid" or
"Paid". The pickup line said to check it's "the vehicle you bought"; it says what you bought. Coming back from Stripe
in the middle of joining didn't record the top-up (only Stripe's webhook would, later); it does now.

- **Part 2, buying** (18 December 2026): a listing's bid box (the price and time left kept current, a bid reviewed
  before it's placed and withdrawable until the close, Buy Now, offers once it closes below the reserve, the result when
  it's closed, the bid history), watching it, asking the seller a question, a favourite seller (or their store), a
  report to our team and the marketplace's "Buying safely". The watchlist the Trade Me way: what closes next in the big
  card, outbids at the top, tabs and sorting kept in the address, a bid or a higher maximum without leaving the page,
  each listing's reminder (and "Always use this") and private note, comparing, removing with an undo, saved searches and
  favourite sellers. A purchase: the seller's account to pay into (with the scam warning), "I've paid the seller", the
  seller's details, the pick-up address once it's paid, and feedback both ways (asking for a member name first). A
  member's profile: their feedback, 20 at a time, and what they're selling now, kept out of search engines. Nothing is
  written from the browser: the API gained `/api/watchlist`, `/api/purchases/{id}` and `/api/members/{name}`, and a
  watched listing's note through `/api/watch` (cleaned the website's way, held to it by exported cases). The words are
  both websites' (`src/lib/buyWords.ts`, and the feedback form's prompts in `src/lib/feedback.ts`), and the first
  website and the app's purchase screen use them too. Tested end to end in Chrome against the real API and database: 65
  checks across every path above, and part 1's 40 again.

Found on the way: on the first website a marketplace listing's sold box said "You bought this vehicle" and "View
invoice and collection", an ended one "similar vehicles", an offer was costed "all-in", closed questions said
"vehicle", the watchlist showed an all-in price, "Lot" numbers and "View invoice" for a marketplace win, a report
spoke of "the auction" and "vehicles", and a purchase said "Lot" with the listing's number; each now says what the
marketplace does. The app's purchase screen told a buyer to transfer "a registered vehicle". A watched listing's note
was written to the database from the browser; it goes through the server now, as every write does. Withdrawn
listings showed "Closing" on the watchlist; they say "Withdrawn".

- **Part 3, selling** (18 December 2026): the sell page (how it works and every fee, worked out from the public
  settings), List an item step by step (a category, the details, photos redrawn in the browser and uploaded, the price
  and how long it runs, pick-up and payment, the seller terms and their promises, then how it's shown and paying to list
  from the balance or by card), changing a live listing until the first bid, and My listings: questions to answer, the
  listings by where they're at, a draft finished or deleted, paying to list or promoting, the reserve lowered or removed,
  the bids, a decision below the reserve, a sale (the buyer's details, the money confirmed, a sale that fell through),
  feedback for the buyer, listing it again, the tax invoices and the report. The API gained My listings' data
  (`/api/seller/listings`), a draft's saved account and photo limit, and the store's prices in the public settings.
  The words are both websites' (`src/lib/sellWords.ts`), and the first website uses them too. Tested end to end in
  Chrome against the real API and database: 46 checks across those paths (a buyer asking and buying through the API, as
  the apps do), and parts 1 and 2 again (40 and 65). The sell page's questions link to the help centre until the help
  pages move.

Found on the way: on the first website's marketplace My listings, the bids said every bidder had "verified their ID"
(they're authenticated by a top-up), offers promised "We'll text you" (the marketplace never texts), accepting a bid or
an offer asked about "the vehicle", lowering the reserve called it "your instruction to us" and said it "sells under the
hammer", an empty list offered "a free appraisal" and "Sell a vehicle", paying to list said "by card on Stripe's secure
page" when the balance pays too, and a draft the seller deleted came back under Unsold as "Withdrawn"; each now says what
the marketplace does (and a deleted draft is gone). The new website's first download had grown past its budget: a page
sharing one small rule with the header pulled all of that page's rules into it; every page now loads on first use.

- **Part 4, the public pages** (18 December 2026): the legal documents (the marketplace terms, the seller terms, the
  website terms and the privacy policy) and the help centre (every answer by section, and a search as you type), served
  by the API filled with the live fees and the business's details exactly as the first website fills them (the apps will
  read them there too, and never hold legal wording); the category pages for search engines (what's for sale and what
  sold lately, by make and by state, kept out of search engines while there's nothing on them); the stores and a store's
  page; and Your store for a business (its business details and the ID check, the page set up with a logo, banner,
  colours and a preview, paid by the month with the setup on the first payment, stopped at the end of a month, its
  payments and tax invoices). Every public page tells search engines its address and, where it helps, its structured
  data; a listing does too now, in the marketplace's words. The sell page shows Help's selling questions. The API gained
  `/api/legal/{doc}` (the copy filled by `Words/Legal.cs`, held to the website's `legalDoc()` by exported cases),
  `/api/stores`, `/api/stores/{slug}` and `/api/account/store`. The words are both websites' (`src/lib/pageWords.ts`,
  the store's in `stores.ts`), and the first website uses them too. Tested end to end in Chrome against the real API and
  database: 75 checks across those paths, and parts 1 to 3 again (40, 65 and 46).

Found on the way: the first website showed the agent model's website terms in the marketplace, saying we check each
listing against the seller's photos and the records before it goes live (we don't: the marketplace terms say listings
go live unchecked), that IDs are verified before anyone bids and that alerts come by SMS, and pointing to the "Terms of
sale" and the "Seller agency agreement"; the marketplace has its own website terms now (18 December 2026, register
section 27). The privacy policy didn't say a store's owner has their ID checked; it does. A category page in the
marketplace named all eight states and territories one by one; every state is "Australia". The new sell page rounded a
store to "$72" and "$360", the cash-out fee to "$4" and the parts promotions to "$1", "$3" and "$0"; every fee shows its
cents. A listing told search engines its price "all-in", that it was "for auction", and named Tyrebiter as the seller of
a Buy Now; it says what the marketplace does. The seller terms' page said "list a vehicle", the store's tagline example
was about trucks, the store's ID check told business owners the auctioneer must see ID before they bid, the help
centre's tiles had lost their colours to the tile's own white, and a store's suspension note had no full stop. Each is
fixed, on both websites.

- **Part 5, the last public pages** (18 December 2026): contact us (the marketplace's topics, sent to the team through
  the API), advertising with us (the five spots drawn as little pages, what we need and what we never run), deleting an
  account (how, what stops it, what we delete and keep), reporting a security problem, finance (a repayments calculator,
  then lenders and brokers side by side with their comparison rates) and insurance (the kinds of cover, then insurers
  side by side), each with the form that asks a partner to call (only the member's verified details, only with their
  permission), comparing up to four listings (ticked on any card or listing, kept in that browser only), browsing by
  make and model (each category's makes, then a make's or a model's page with what's for sale, what sold lately and an
  estimate from those sales; kept out of search engines until something's for sale or 3 have sold, and in the sitemap
  by the same rule), managing alerts from an email's link without signing in, and the creator link (`/c/{code}`: the
  API remembers the creator for 30 days, the first link wins). The ad spots are on the new website too, where the first
  website has them (the home page, between search results and on category pages, beside the results on wide screens, a
  listing's page and the watchlist: a booked banner, one of ours, or the "Your brand, right here" card; a view counts
  once half the banner has been on screen for a second), and so is a listing's finance box (weekly repayments from the
  lowest comparison rate, then compare finance or insurance). The API gained `GET /api/partners`, `GET /api/ads`, `GET
  /api/notify-settings` (the alerts link's or the member's), `/c/{code}`, and a listing's finance estimate and partners
  (`Words/Finance.cs` = `listingEstimate()`, held to the website's by exported cases). The words are both websites'
  (`src/lib/pageWords.ts`, `compare.ts`, `compareRows.ts`, `makes.ts`, `AD_ASK` and `ADVERTISE_PAGE` in `ads.ts`,
  `LEAD_WORDS` in `partners.ts`, `FINANCE_BOX` in `finance.ts`; `tests/unit/info.test.mjs`). Tested end to end in Chrome
  against the real API and database: 100 checks across those pages, and parts 1 to 4 again (41, 65, 46 and 75).

Found on the way: in the marketplace a buyer could never delete their account (the check waited for the item to be
collected, and a sale paid to the seller directly never is), while anyone could delete theirs with money still on their
balance (which the website terms promise to pay back), with fees owed, or with a store still charging them every month.
Each is now said plainly and the deletion waits for it (migration 60, register section 27); a draft no longer stops it
(it's cancelled, its pick-up address removed), and deleting also removes the member's favourite sellers, the bank
account their buyers paid into and their store's page. The first website's marketplace pages still spoke the agent
model: the contact page's scam check said we never ask anyone to pay a seller directly (in the marketplace, that's how
every buyer pays) and offered the agent's topics; finance was "Truck finance" and told buyers to allow for the buyer's
premium and fees (there are none); insurance was "Truck insurance", from "the handover"; the makes pages were trucks
"by online auction in Queensland"; compare showed all-in prices with the buyer's premium, estimates and grades; the
delete page spoke of Account and bidding deposits; the security policy said "a vehicle"; the empty ad card said "truck
pages" and "anything with tyres"; and a partner's consent box asked for "car finance" for "the vehicle I'm looking at".
The C# API's listing carried no finance estimate or partners, so the new website and the apps would have had no finance
box. The alerts link from an old email still opened for a deleted account (with an empty address); it says the link
isn't valid now. Terraform gave the business's details (legal name, ABN, address, phone, support email) to the API but
not to the new website, whose footer and contact page would have shown no ABN or phone; both get them, with a new
optional `security_email`. Each is fixed, on both websites.

- **Part 6, the staff pages, the everyday ones** (18 December 2026): two-step sign-in (set up once with the QR code and
  key, then the authenticator's code every time) and the door in front of every staff page (signed out: sign in first;
  an admin without the code this session: two-step first; anyone else: home; the API refuses each page's data on its
  own too), the marketplace's staff menu with Site health's red dot (one row that scrolls sideways on a phone), the
  dashboard (what's waiting on the team today), listings (found by number, title, member name or email, or status) and
  a listing's staff page (take it down, correct it on the seller's word, refund its fees to the seller's balance, remove
  a bidder's bids, mark a report reviewed, hide a question), balances (match a bank top-up by its reference, pay a
  cash-out, correct a balance), sales that fell through (cancel, with or without a ban, or reject), reports, questions,
  feedback (keep or take down a reported one), members (suspend, ban, admin access), stores (check a dealer licence,
  suspend, reinstate), contact messages, leads (status, fee, note, the spreadsheet) and partners (the editor). The other
  eight (Ads, Creators, Newsletter, Insights, SEO, Site health, Fees & settings, Security) are part 7; until then they
  say they're on the current website. The API gained `GET /api/admin/access`. The words are both websites'
  (`src/lib/staffWords.ts`, held to the API's lists and `admin_today()` by `tests/unit/staff.test.mjs`). Tested end to
  end in Chrome against the real API and database with real authenticator codes (the sign-in stand-in does two-step
  sign-in now): 87 checks across those pages, and parts 1 to 5 again (41, 65, 46, 75 and 100).

Found on the way: in the marketplace staff could still answer a question for the seller (the first website's Questions
page offered "Answer + publish", and told the member "We've answered your question" with words the seller never gave);
staff now only hide a question, and the first website refuses a staff answer in the marketplace (register section 27).
The first website's Members page showed the agent model's bidding deposits, BID references and an in-person ID check;
it shows the member name, authentication and the balance. The feedback rules members read (on both websites and in the
app) said "how the vehicle matched its listing"; they say what the terms say: the item, the payment, the pick-up or
shipping. A part listed free showed as a "Free relist", and a sale that fell through showed its reason as a code
("pulled_out"); both are in words now. Leads offered mobile inspections, Partners offered every kind of partner for a
new one (inspectors, carriers, warranties), and reports, feedback and sales that fell through linked to "lot" numbers
and the agent model's staff pages; each speaks the marketplace now. The dashboard's tiles had lost their colours to the
tile's own white, and on a phone the staff menu filled the first screen; both are fixed, on both websites. The API
answered "Admins only." to someone whose hour-long pass had run out, so a website couldn't refresh it; it asks them to
sign in (401), and the website refreshes and asks again.

- **Part 7, the rest of the staff pages** (18 December 2026), first half: Security (who has admin access and whether
  each has two-step sign-in, switching two-step on or off for every admin, the admin log), Fees & settings, the
  newsletter (when it goes, this week's exactly as it would go now, sending it now), Ads (the spots, and banners made
  with real images, edited, stopped) and Creators (adding one, their link and a link to one listing, counting a member
  for them and taking one off, ending and reinstating their agreement). The API gained `GET /api/admin/newsletter`
  (`Newsletter.DraftAsync`, the sender's own lists) and `GET /api/admin/creators/{id}`. Tested end to end in Chrome:
  46 checks, with real banner images uploaded, and part 6's 87 again.

Found on the way: the first website's Fees & settings page showed only the agent model's settings in the marketplace
(the buyer's premium, card holds, bidding deposits, weekly auctions, licences, Queensland's Form 9), none of which do
anything there, and none of the marketplace's own prices. It now shows the marketplace's prices and limits exactly as
members see them, worked out the way the sell page works them out (`marketFees()`), on both websites; a price changes
only by a planned update that gives members the notice the Terms promise (14 days, 30 for a store's price), never from
the page. The Creators page said creators earn half our buyer's premium on trucks; in the marketplace it says what they
earn hasn't been set, so nothing is earned for now, leaves out the share and the statement tools until it is, and
offers a link to one listing rather than one truck (both websites). On the new website every staff page's sections
ran together (part 6's too): they're 28px apart again, as on the first website.

- **Part 7, the rest of the staff pages** (18 December 2026), second half: Insights (what the numbers say, dealt with
  or dismissed; every number against the period before, the charts, from a visit to a sale, where people come from,
  by category and state, what people search for; the briefing email), SEO (what to fix, a listing's issue straight to
  its staff page, Google's numbers once Search Console is connected and how to connect it on Google Cloud, the audit,
  the ping and Google's data on demand) and Site health (the checks with their quick fixes, the clock's last hour,
  errors marked fixed, ignored or reopened, one error's page with Claude's explanation, Ask Claude, Claude Code's
  fixes, setting Claude up and the alerts, worded for Google Cloud). Every staff page is on the new website now. Both
  websites work the numbers, the charts and Claude's answers out the same way (`src/lib/staffViews.ts`,
  `src/lib/charts.ts`). Tested end to end in Chrome: 62 checks, and parts 6 and 7's first half again (87 and 46).

Found on the way: in the marketplace Insights showed Tyrebiter's revenue as $0 however many listing fees came in (the
daily numbers counted only the agent model's buyer's premium, admin and seller fees and kept deposits), and "verified
to bid" counted photo ID checks the marketplace doesn't use. Migration 61 counts the marketplace's own fees (listing
fees and promotions, success fees, stores, top-up and cash-out fees, ex GST, less refunds) as revenue, and members
authenticated by their first top-up; Insights shows each fee, in the marketplace's words, on both websites (it left
out the buyer's premium, payments, transfers, collections and appraisals, which the marketplace hasn't got). The
SEO buttons said nothing about what they did on the new website; each says it in words (pages checked and things to
fix, listings sent, or why not).

- **The information machine's own words** (18 December 2026): in the marketplace the insights engine, Site health's
  checks and the SEO audit now speak the marketplace, on both websites and in the API's clock. What's waiting on the
  team is the marketplace's own work, counted by the database (`market_ops_facts()`, migration 62, the same counts as
  Admin's dashboard): cash-outs to pay, PayID and bank top-ups to match, sales that fell through once the buyer's 2
  business days are up, listing and feedback reports, dealers' licences to check, contact messages, failing messages
  and listings closing with no bids. What moved, where growth is and the briefing use the marketplace's names
  (Sales value, Listings sold, Authenticated) and its 13 categories; the drop-off insight asks about the top-up that
  lets new members bid. Site health no longer checks for winners to charge, and its clock and holiday checks say what
  the clock does in the marketplace. The SEO audit's fixes say what the seller can do from My listings (staff never
  change a seller's listing), without the agent model's video and the year parts don't have. Held to each other by
  the exported cases in both models (5,931 now). Tested end to end in Chrome: 65 checks, and every earlier part again.

Found on the way: the insights engine told staff to "cancel (the deposit is kept and the seller gets half) and offer
the vehicle to the next bidder", to chase appraisals, pay seller payouts and answer buyers' questions, none of which
exists or is staff's to do in the marketplace; Site health said the clock "charges winners" and counted winners not
charged; the audit's fixes sent staff to "the vehicle editor". The new website's home, search and sell pages had no
canonical address, the home page no structured data, and two descriptions were longer than Google shows (the first
website's sell page too): each passes the audit now, with the same words on both websites (`MARKET_PAGE_META`). An
insight's "Open" link with a filter in it ("/admin/listings?status=live") didn't open the filtered page on the new
website; it does.

## Phase 3: the apps, part by part

The iPhone app (Swift and SwiftUI) and the Android app (Kotlin and Compose) get every screen the first app has, in
four parts: members, buying, selling, and the rest. Each part does both apps together, from the same API, the same
saved answers (`tests/fixtures/api`) and the same words (exported from `src/lib`, with cases both apps' tests read:
`tests/fixtures/words/app.json`).

- **Part 1, members** (18 December 2026): signing in in the app (the API gives an app its session in the answer; it's
  kept in the iPhone's Keychain or sealed by the Android Keystore, and refreshed once however many calls notice it's
  run out), joining in its four steps (the account and the code we email, the member's details, their mobile, and the
  top-up that authenticates them, which can wait), a forgotten password, My Tyrebiter (what's left to do, each step a
  "Finish"), their details, member name, business, password and email, deleting the account, the balance (top up by
  PayID or bank transfer with the reference and our details to copy, or by card in test mode; what's on it; taking it
  back to their bank; GST receipts on the website), notifications (opening them marks them read), alerts (push and
  email by kind, the reminder a new watch takes), Watchlists (the watchlist with each listing's state, its reminder
  and a private note, undo; saved searches; favourite sellers), and the listing's watch button. Alerts come straight
  from Apple and Google (APNs and FCM), sent by the API, which picks each phone's service from its token (migration
  63); the first app's tokens still go through Expo. Links to the website open the app's own screen where it has one.
  Bidding, buying and selling stay on the website until parts 2 and 3.

Found on the way: on both websites, turning a watchlist reminder off ("No reminder") or clearing a note didn't save:
`/api/watch` read a null `remindHours` or `note` as not sent and answered "Nothing to change". It reads them the
website's way now.

- **Part 2, buying** (18 December 2026): a listing's bid box in both apps, the website's own (the price and time left
  kept current from the edge's one-second copy, every five seconds and every two in the last two minutes, never going
  backwards; the reserve; a maximum bid reviewed on a confirm step before it's placed, with a second tick for a
  maximum far above the next bid; withdrawing it until the close; Buy Now; offers once a listing closes below its
  reserve; each closed state; what's left to do before bidding, and the new Terms to accept), the bid history (made-up
  names, blurred), questions to the seller (theirs and the form), getting it home and paying for it (the listing's own
  lines, no buyer fees, the consumer-rights words for the seller's kind), About the seller (their member page, a
  store's page on the website) with Add to favourite sellers, and reporting a concern. Purchases in My Tyrebiter, and a
  purchase: paying the seller into the account shown (each detail to copy, the scam warning and the steps), "I've
  paid the seller", the seller's details, the pick-up address once it's paid, and feedback both ways (left, changed for
  30 days, replied to once, reported). A member's page (their feedback 20 at a time, what they're selling now). The
  watchlist bids without leaving it (the same confirm step), and a won listing opens its purchase. A card top-up is
  Stripe's own card sheet in the app (iOS StripePaymentSheet, Android com.stripe:paymentsheet), with Stripe's
  publishable key from `/api/me` (`config.stripeKey`, both APIs) and the payment card-only on both APIs. Every word with
  a number or a name in it is the website's, held by `tests/fixtures/words/app.json` (both apps' tests), and the
  listing page's own lines are shared now (`LOT_WORDS` in `src/lib/buyWords.ts`, on both websites and every app).

Asking-price listings and the sale emails (18 December 2026, migration 64; register section 28), on both stacks at
once: the database, both APIs (the seller's number, "Email the seller", taking a listing down, the sale emails' details),
both websites, the Expo app, and the buyer's side in both native apps (the listing's asking-price box, cards, the
watchlist), with the selling side in the native apps to come with part 3.

- **Part 3a, List an item** (19 December 2026): in both apps, the website's own steps: the category and its kind, the
  details (each category's own fields, exported from the website's `detailFields()`), photos (the phone's library or
  its camera, each redrawn on the phone as a JPEG first, so where and when it was taken never leaves it; the cover and
  the order; up to the listing's most), the price (an auction with its start, reserve, Buy Now, how long it runs and
  the hour it closes on the listing's own state's clock, or an asking price with near offer and the seller's mobile),
  pick-up, shipping and payment, the seller's promises and terms (with an asking price no street address or account:
  the seller gives those to their buyer), then how it's shown: the packages and extras on the listing's own prices
  (both APIs now send `packagePrices` and `extraPrices` with the plan picker's view, and each draft photo's `url`),
  the subtitle, what's due, and paying from the balance; it goes live straight away. Each step is saved as a draft and
  checked by the API in the website's words, so the apps never check a step their own way, and a draft started in one
  place can be finished in another. Its words are the website's, shared (`LIST_GATE`, `LIST_DONE`, `LIST_PHOTOS`,
  `RUN_DAY_CHIPS`, `END_HOUR_CHIPS`, `bandPrices()`, the plan picker's last three lines in `PLAN_WORDS`), and held by
  `tests/fixtures/words/app.json` (when a listing closes, daylight saving included). Links to `/sell/new` open it, a
  draft with `?id=`.
- **Part 3b, My listings and the sale** (19 December 2026): in both apps, the website's My listings: buyers' questions
  to answer, the tabs (pending, active, referred, sold, unsold) with their counts, opening on the one that needs the
  seller first, and each listing's own page: its facts and tax invoices (the PDF in the phone's own viewer), finishing
  or deleting a draft, paying to list, the reserve (lowered, sold at the current bid or removed, never raised),
  accepting or declining the top bid below the reserve or an offer (asked on the page, never a pop-up), the sale (the
  buyer's details, the steps once it's sold, "the money's in my account", or a sale that fell through), feedback for
  the buyer, taking a listing down (an asking price once it's sold, an auction before its first bid), renewing an
  asking price or listing an auction again, and promoting a live listing through the plan picker. And List an item
  changes a live listing until its first bid, as the website does: each part a tab, what stays once it's live shown as
  it is (`editLockHint()`), saved together, a higher price band paid from the balance once the seller agrees. Every
  rule is the API's; the words are the website's (`MY_WORDS`, `MY_TABS`, `MY_STATUS`, `DECIDE`, `RESERVE_WORDS`,
  `SELLER_Q`, `SALE_WORDS`, `EDIT_WORDS`, `LIST_PAGE`, the failed sale's reasons and the seller's steps: shared.json
  `words.mine`), the sentences held by `tests/fixtures/words/app.json` "mine", and both apps read the API's own answer
  (`tests/fixtures/api/seller-listings.json`, `seller-questions.json`). `/sell/dashboard` (with `?tab=`) opens it.
- **Part 4a, search and the forced update** (19 December 2026): in both apps, the website's search: suggestions as you
  type (the search bar's own: a search, a make or model, a category, a state or a store, with what's live in each),
  then the results the website's way: every category with its count, the count, the order, the filters chosen as
  chips (a make takes its model with it), "Save this search" (signed out: sign in first), and the filters over the
  screen, each group only where the category has it (a part has no make, year or kilometres; a truck asks the licence,
  a bike the engine size, a boat its hours), every change searched straight away with the counts beside each choice,
  then "Show 1,234 listings". Changing the category clears what only some categories have. The rules are the
  website's own, moved into `src/lib/search.ts` for both websites and both apps: `filterGroups()`, `filterMakes()` and
  `filterModels()` (listed makes first, most first, ties A to Z), `CATEGORY_CLEARS`, `CHIP_TAKES`, the choices and
  `FILTER_WORDS`, exported to the apps (shared.json `words.search`) and held by `tests/fixtures/words/app.json`; the
  heading and the chips come with each page of results from both APIs (`searchHeading()`, `searchChips()`; the C#
  API's `parts` were empty until now, `Words.DescribeParts` fills them), held by exported cases. A build older than
  the API's `minVersion` asks to be updated (`versionOlder()`, `UPDATE_WORDS` in `src/lib/appConfig.ts`; the first app
  uses them too, and its button no longer searches the store for the old name), and the site's notice shows on
  Discover. Both apps read the API's own answer for a search (`tests/fixtures/api/search.json`). The new website gained
  "Save this search", as the first website has it.
- **Part 4b, stores and compare** (19 December 2026): in both apps, every store on show and a store's own page, the
  Trade Me Stores way and the website's: the banner with the store's logo, colours, tagline, where it is, its licence
  and ABN, About, how to reach it (a tap rings it), its feedback and record, its own pages opened in place, its banners
  taking turns (held while touched, a pause button, still for anyone who's turned motion off; a banner's category or
  search narrows the listings, and a link with `?cat=` or `?q=` starts there), and every listing it has live, with a
  search box and its categories from 7 live. About the seller on a listing opens the store in the app, and Discover
  has a Stores band. Compare: "Compare" on a listing (not parts), four at most, kept on the phone only; the bar above
  the tabs (how many, clear, compare from two); and the compare screen, the website's rows side by side (the price,
  Buy Now while it's open, no buyer fees, how it's selling, the reserve and bids, the facts, where it is, pick-up and
  payment), each close in the phone's own time zone. The lines are the website's own (`storeMeta()`, `storePlace()`,
  `storeRecord()` moved into `src/lib/pageWords.ts` for both websites; `storeSearch()`, `storeCategories()`,
  `storeStart()`, `cleanPicks()`, `compareIds()`, `marketCompareRows()`), exported to the apps (shared.json
  `words.stores`, `words.compare`) and held by `tests/fixtures/words/app.json`; both apps read the API's own answers
  (`tests/fixtures/api/stores.json`, `store.json`, `compare.json`). `/stores`, `/stores/…` and `/compare?ids=` open
  them (the Android app's App Links; on an iPhone from an alert's link, as the website's association file still
  points at the first app).
- **Part 4c, Help and the legal pages** (19 December 2026): in both apps, Help (the search as you type, a tile for each
  section, every answer opened in place, how to reach us from the API's settings) and the four legal documents (the
  marketplace terms with their sections a tap away and the short version as points, the seller terms, the website
  terms and the privacy policy), every word of them the API's (`GET /api/legal/{doc}`, filled with the live fees),
  never the app's: the pages' own words are both websites' (`LEGAL_PAGES`, `HELP_PAGE`, shared.json `words.legal`).
  The copy's bold and links read the same way everywhere (`legalRuns()`, new in `src/lib/pageWords.ts`, for the apps;
  the websites show the HTML), Help's search is `helpSearch()`, both held by `tests/fixtures/words/app.json` over the
  documents themselves; both apps read the API's own answers (`tests/fixtures/api/legal-*.json`, `help.json`). My
  Tyrebiter's Help, "How feedback works", "Your rights" on a listing and the seller terms open them in the app, and a
  link to a section (`/terms#m-rights`, `/help#h-feedback`) opens at it.
- **Part 4d, finance and insurance** (19 December 2026): in both apps, the listing's "Finance and insurance." box (while
  it's for sale and isn't parts: the API's estimate a week at the lowest advertised rate with its comparison rate and
  the law's warning, then Compare finance and Insurance options), finance (the repayment calculator: price, deposit,
  term, rate, balloon, how often; then the lenders we compare side by side, each rate with its comparison rate beside
  it, its fees, whether the loan's inside its usual amounts and terms, "Check your rate" on their own site through
  `/go`, and the comparison rate warning and that we're a referrer, not a lender) and insurance (what's being insured,
  where it'll be kept and the cover; the insurers' features as each publishes them, their PDS and TMD, "Get a quote"
  through `/go`; the types of cover and the general advice warning). "Ask them to call me" is the website's: signed out,
  sign in or join first; details or mobile still to do, finish joining first; then the member's verified name, mobile
  and email (the API sends its own copy), a postcode, and the consent in so many words, ticked before anything's sent
  (`POST /api/leads`), with the reference after. The sums and sentences are the website's own (`loan()`,
  `consentText()`, and the partners' lines, start price and `/go` links moved into `src/lib/pageWords.ts` for both
  websites: `partnerAbout()`, `partnerFits()`, `partnerRange()`, `partnerFees()`, `financeStartPrice()`,
  `financeLink()`, `insuranceLink()`, `insuranceFeature()`, `listingFor()`, `insuranceFor()`; the calculator's choices
  `FINANCE_TERMS`, `FINANCE_BALLOONS`, `FINANCE_FREQS` in `finance.ts`), the words exported to the apps (shared.json
  `words.finance`: `FINANCE_PAGE`, `INSURANCE_PAGE`, `FINANCE_BOX`, `LEAD_WORDS`, `KIND_NOUN`, and the comparison rate
  warning and the referrer notes word for word, never retyped) and held by `tests/fixtures/words/app.json`; both apps
  read the API's own answers (`tests/fixtures/api/partners.json`, the seed's sample partners; `lot-finance.json`, a
  listing with its estimate). The cards' "Sponsored", "N/A", "PDS" and "TMD" are both websites' words now too.
  `/finance?lot=&price=` and `/insurance?lot=&make=&model=&year=` open them (read as the website's `URLSearchParams`
  reads them).

## The audit's fixes (19 December 2026)

The full audit against Trade Me's website and apps (Rory's doc "Tyrebiter and Trade Me: the full audit") ranks
nineteen fixes. Done so far:
- **Security** (main, 19 December): the new website sends a content security policy (each page's own inline scripts
  by their SHA-256), refuses framing, turns off the browser features it never uses and serves the two app-link files
  and `security.txt`; the API sends `nosniff`, `X-Frame-Options: DENY` and a referrer policy on every answer, and
  never names its server.
- **Search, part 1**: Refine the way Trade Me has it in every category (its order, the chips beside it, the switches,
  "Clear all refinements", "View N results"), the listing type (auctions or classifieds), Trade Me Motors' orders,
  the "for sale" headings, "Search within Cars", "Save this category", one column of results with the ads after the
  4th and 10th and the side ad from 1,440 px, on the new website and in both apps' filter sheets (migration 68).
- **The search engine**: Elasticsearch or OpenSearch, the way Trade Me's Search team runs search, fed from the database
  (migration 69: a queue of what changed, sent each minute and straight after the API's own changes); the engine finds
  and counts, the database's rules decide what's shown, and the database answers when the engine is off, slow or down.
- **Search, part 2**: Trade Me's result cards on the new website: the photo beside the details, who's selling, the facts
  row with its icons, and a live Premium listing larger, with its next two photos beside the cover (the API's search
  cards carry them as `more`).
- **Skip link**: "Skip to main content" first on every page of the new website, and the search box's suggestions
  close on Tab.
- **The bid box in Trade Me's words**: "Starting price", "Current bid", "Buy Now", "Place bid", and the close as
  "Closes: Sat 2nd Jan, 9:19pm Sydney time" with "13 days, 23 hours, 56 minutes" counting down, from one shared list
  (`BID_WORDS`, `closesLine()`, `timeLeft()`) on the new website and in both apps. The first website and the Expo app
  keep their words until they're switched off.
- **The header and signing in**: the new website's header in Trade Me's layout (a search box on every page, then
  Categories, Watchlist, Favourites, Start a listing, Sign up and Log in, each an icon over its name, and the category
  menus on a second row), and "Log in", "Sign up" and "Log out" for signing in and out on the website and in both apps
  (`HEADER_WORDS`).
- **The listing page's words**: "Seller located in … · 40 views", "Shipping & pick-up options", "Payment options",
  "Seller accepts", "Questions & Answers", "Ask a question", "View seller's other listings", "Add to Favourite Sellers",
  "Read our safe buying advice", "Community Watch: Report this listing", "Other listings you might like", "Finance
  estimate … Weekly", "Calculate your rate", and the seller's "100% positive feedback (522)" and "Member since Friday,
  1 August 2008", on the new website and in both apps (`LOT_WORDS`); the apps count a listing's views as the website does.
- **The listing page in Trade Me's order**: "18 others watchlisted" under the views, the key facts as chips under the
  photos, the price and bidding straight after the photos on a phone, and the finance and insurance box as "Before you
  buy." (website; the line and the box in both apps too).
- **One category order**: Trade Me Motors' own (Cars, Motorbikes, Boats & marine, Car parts & accessories, then A to Z)
  on the website and in both apps, and its six home tiles (Cars, Motorbikes, Caravans & motorhomes, Boats, Trucks, Car
  parts) then "All categories" on the home page and the apps' Discover.
- **The home page's "Find your next car"**: Trade Me's structured search under our headline: a tab for each home tile
  and All categories, then make and model, the kind, where, year, price and keywords, counting what matches as you
  choose ("View 1,234 results").

## Still to do after phase 1
2. **Website parity** (phase 2, parts 1 to 7 and the information machine's words done): the creator's page, once
   Rory decides what creators earn in the marketplace (the agent model paid half the buyer's premium; the marketplace
   has none, so nothing accrues yet: CLAUDE.md, "Not done yet").
3. **Apps parity** (phase 3 done: parts 1, 2, 3a, 3b, 4a, 4b, 4c and 4d): every screen the website has for buyers and
   sellers is in both apps; the staff pages stay on the website. The apps never hold legal wording: the API serves it.
4. **The data move** (phase 4): Supabase to Google Cloud: the database to AlloyDB (a rehearsed copy, then the
   switch: built as the `database` job's `migrate`, `move`, `compare` and `live`, `infra/README.md` steps 5 and 16;
   `docs/ecosystem-plan.md`, stage 6, part 1), photos and files to Cloud Storage, and sign-in to our own, Trade Me's way (Rory, 20 December 2026; `docs/ecosystem-plan.md`, stage 1):
   built and tested (live prices come from a small service of our own already: stage 7, part 3 there), switched on here with `signin_provider = "own"` once `signin.move_from_supabase()` has copied
   every account across (its tokens carry the member's id the same way, so the database's rules don't change).
5. **Search at scale** (phase 5): built (the audit's fix list, 19 December 2026): Elasticsearch or OpenSearch fed from
   the database, held to the database's answers by the tests. Since 30 December 2026 (migration 175) each API server
   answers searches of what's for sale from its own memory, so the engine isn't needed to launch (`infra/README.md`,
   step 12). The database stays the record and answers whenever neither does.
6. **Launch** (phase 6): load tests at several times Trade Me's traffic (done on a test machine: `tests/load`; again in
   Google Cloud before launch), the switch route by route behind Fastly,
   and the native apps replacing the Expo app in the same store listings (same bundle ids: `au.com.tyrebiter.app`).

## What Rory supplies

- A **Google Cloud** account with billing, and a project for production (the Terraform's `project_id`).
- A **Fastly** account on a plan with Next-Gen WAF and DDoS protection (quoted by Fastly).
- An **Apple Developer** membership (the team id goes in `ios/project.yml` and the website's `APPLE_TEAM_ID`), with
  an APNs key for the apps' alerts, and a **Google Play** developer account, with Firebase added to the Google Cloud
  project for Android's alerts (`infra/README.md`, step 10; `android/README.md`).
- A **search engine** in Sydney: Elastic Cloud from the Google Cloud Marketplace (billed with the project) or OpenSearch
  from a host such as Aiven (`infra/README.md`, step 12). Search runs on the database until it's set up.
- Access to the domain's **DNS**, to point it at Fastly when it's time.

## Running each piece

- API: `cd api && dotnet test` (a local PostgreSQL; `TEST_PG` overrides the connection; `TEST_SEARCH_URL` an Elasticsearch
  or OpenSearch for `SearchEngineTests`, which skip without one), `dotnet run --project
  src/Tyrebiter.Api` with `ConnectionStrings__Database` and `Auth__JwtSecret` set.
- Website: `cd web && npx ng build && API_ORIGIN=http://localhost:5080 node dist/web/server/server.mjs`;
  `npx ng test --watch=false`.
- Android: `cd android && ./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug`;
  `:app:updateDebugScreenshotTest` accepts a deliberate change to a screen.
- iPhone: `cd ios/TyrebiterKit && swift test`; on a Mac, `cd ios && xcodegen generate && open Tyrebiter.xcodeproj`.
- Infrastructure: `infra/README.md`.

## Rules for the rebuild

- The database decides; services and apps only show and ask. A rule that's in SQL is never copied into C#, Kotlin or
  Swift: call the function.
- One API contract for everyone. A change to an answer's shape changes `tests/fixtures/api`, and both apps' tests
  read those files.
- Never retype a shared list or word: export it (`api/tools/export-shared.mjs`, `scripts/export-native-art.mjs`), or
  hold the C# copy to the website's with exported cases (`api/tools/export-error-words.mjs`, `export-words.mjs`).
  A new `raise exception` code in a migration, or a change to the words in `src/lib`, means running them again.
- Secrets only in Secret Manager (or Terraform's random values); never in the repository, an image or an app.
- Every change keeps CI green: the old stack's checks (`ci.yml`) and the rebuild's (`rebuild.yml`).
