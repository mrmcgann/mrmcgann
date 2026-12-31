# Production on Google Cloud and Fastly

Everything Tyrebiter runs on, as Terraform: the network, the database (AlloyDB), the API, live prices and the website (Cloud
Run), files (Cloud Storage), images (Artifact Registry), secrets (Secret Manager), queues (Pub/Sub), reporting (BigQuery),
the clock (Cloud Scheduler), the edge (Fastly) and the status page kept apart from it all (a bucket behind Google's own
load balancer). Nothing is set up by clicking, so it can be rebuilt from here.
`docs/rebuild-plan.md` says why it's built this way.

## Setting it up (once)

1. **A Google Cloud project** for production, with billing on. Its id goes in `terraform.tfvars`
   (copy `terraform.tfvars.example`; that file is never committed).
2. **A bucket for Terraform's state** (so the record of what exists is never on one laptop):
   `gcloud storage buckets create gs://PROJECT-terraform --location=australia-southeast1 --uniform-bucket-level-access`
   then `gcloud storage buckets update gs://PROJECT-terraform --versioning`.
3. **Apply**: with a Fastly API token in `FASTLY_API_KEY`,
   `terraform init -backend-config="bucket=PROJECT-terraform"` then `terraform plan` and `terraform apply`.
   Fastly shields everything from Sydney (`fastly_shield`, "sydney-au") and resizes photos with its Image Optimizer
   (`fastly_image_optimizer`; docs/legal-basis.md section 99), the way the reference site serves its photos: ask Fastly to add the
   Image Optimizer to the account first (it's a paid add-on), or set `fastly_image_optimizer = false` to serve every photo
   as it was uploaded. Try it once the site's live: a listing photo's address with `?width=320` added comes back 320 pixels
   wide (as WebP in a browser), and with `?width=321` as it was uploaded.
4. **The secrets Terraform can't make**: add each value once, straight into Secret Manager (never into a file):
   `printf '%s' "VALUE" | gcloud secrets versions add NAME --data-file=-` for `supabase-secret-key`, `jwt-secret`,
   `stripe-secret-key`, `stripe-webhook-secret`, `twilio-auth-token`, `resend-api-key`, `github-token` (Claude Code's
   fixes from Site health), `anthropic-api-key` (Claude's summary in the weekly briefing, Ask Claude in Site
   health, and the automatic checks of listings, photos and questions: without it they're off and Site health says so), `apns-private-key` (step 10), `search-url` and `search-api-key` (step 12), `auth-signing-key` (our own
   sign-in, below), `shopify-client-secret` (step 19), `courier-api-key` (step 26), and `supabase-database-url` and `supabase-database-ca` (step 16). For a service you don't use yet, the word `none`: the API treats it as not
   set, so card payments stay off, the mobile check runs only in test mode, emails go to the log and the others stay off. Terraform makes and fills `database-url` (the API's own login),
   `database-admin-url` (the database jobs'), `edge-secret`, `link-secret` (which signs the links in emails) and `auth-factor-key` itself. The business's details (`business_*` in `terraform.tfvars`)
   go on tax invoices: Site health fails until they're real.

   **Signing in** (Supabase Auth until phase 4): set `supabase_url` in `terraform.tfvars`, and put a Supabase secret key
   (Project Settings → API Keys → a secret key, `sb_secret_…`; never the publishable or the legacy `service_role` key)
   in `supabase-secret-key`. Then in Supabase turn on **Authentication → Rate Limits → Enable IP address forwarding**:
   members sign in through the API, and Supabase's limits on sign-ins, codes and refreshes count per address, so
   without it every member counts as the API's one address and a busy evening turns people away (Site health says
   which). `jwt-secret` is Supabase's legacy JWT secret while tokens it signed before the project moved to its
   published signing keys are still about, then `none`: the API checks today's tokens against the keys Supabase
   publishes. And add the code to **Authentication → Emails → Templates → Reset Password** (the website's README, step
   4), so a forgotten password can be reset in the apps and the new website with the code.

   **Our own sign-in** (from the data move, phase 4; the reference site's way: passwords, a second step members can add, passkeys
   and sessions in our own database, migration 70): make the key members' tokens are signed with, straight into Secret
   Manager, `openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt | gcloud secrets versions
   add auth-signing-key --data-file=-`, then set `signin_provider = "own"` in `terraform.tfvars` and apply. The public
   half is published at `/api/auth/keys`. To change the key later, add the new one and keep the old one's PEM in
   `Auth__RetiredSigningKey` for a day (an access token lasts an hour). Passwords move across with the data as they
   are (both are bcrypt), so nobody has to choose a new one (run `select signin.move_from_supabase()` once, after the
   data's across); members log in once more, as Supabase's sessions don't carry over. With `android_cert_sha256` set, a
   passkey made in the Android app works there too.
5. **The database**: the database job (`database.tf`, the API's image: `Data/DatabaseJobs.cs`) makes it, as the first
   version goes up (step 6), or by hand: `gcloud run jobs execute database --region=australia-southeast1 --wait`. The first time
   it makes the `tyrebiter` database and what AlloyDB lacks that Supabase gives (`Data/base.sql`: the roles requests run
   as, the auth and storage schemas), then runs every migration in `supabase/migrations`, recorded as Supabase records
   them. As AlloyDB can't let the server's role (`service_role`) skip row-level security, it gives it a policy of its own
   on every table that has it, and it lets the API's own login (`tyrebiter_api`, which owns nothing) act as each caller.
   It's safe to run again: each new version runs it first, and only what hasn't run, runs.
6. **New versions put themselves up** (`update.tf`; docs/legal-basis.md section 131; CLAUDE.md, "Safe updates"). With `github_repo` set,
   put what `terraform output ship` and `terraform output status_notice` say in the repository's Actions variables (Settings → Secrets and
   variables → Actions → Variables), then on GitHub: Actions → **Put it live** → Run workflow → *Put this version up*. The very first time
   it can only put the images there, and says the one command to run (`gcloud run jobs update update --image=…`: the updater can't have
   been given an image before there was one); run it, then run the workflow again. Everything starts from Google's own hello page, so the
   first version goes straight to everyone.
   From then on there's nothing to do: once every check has passed on a commit to main, GitHub builds it and hands it over, and it goes up by
   itself between 9 am and 3 pm Brisbane time on a working day: the database first, then 5 people in a hundred, 25, 50 and everyone, and
   half an hour more with the version before still running. Admin → **Updates** shows how it's going, holds them, sends one now or puts one
   back; if it's any worse than the one before it puts itself back, and our team's told. Then:
   - **Putting one back when the site itself can't be used**: GitHub → Actions → Put it live → *Put the version before back*, saying why. It
     needs nothing of ours to be working, the database included.
   - **A setting changed in Terraform** (a number of servers, a secret, a switch) makes a new version of the service that nobody's sent to:
     *Put up settings Terraform has changed* sends people to it the same careful way. (Terraform never moves anyone, or an image, by itself.)
   - **A change that can't work with the version before** isn't one that can go up this way: the check "The version before, on the new
     database" fails until it's made in two versions, the second taking away what nobody uses any more.
7. **DNS**: when it's time to go live, point `tyrebiter.com.au` and `www` at Fastly and add the certificate
   records from `terraform output certificate_challenges`.
8. **The clock**: the three Cloud Scheduler jobs start paused: `clock` (what people are waiting for: listings that
   close, sales, reminders), `chores` (what can wait for them: the nightly work, tidying up, the reports) and `sender`
   (emails, texts and alerts). Resume them once the API sends email (a Resend key in Secret Manager), and switch the
   website's own clock off at the same time: every step is safe to run twice at once, but Site health should be one
   clock's (each words the setup checks for where it runs). They call Cloud Run directly with the clock's Google-signed
   token, which the API checks.
9. **Google Search Console** (optional): add the API's service account (`terraform output api_service_account`) to
   the property as a user, then set `search_console_site`. The nightly job copies in what people searched to find us
   and resubmits the sitemap on Mondays; IndexNow (Bing and others) needs nothing set up.
10. **The apps' alerts** (push, the way the reference site's apps get theirs, straight from Apple and Google):
    - **iPhone**: at developer.apple.com → Certificates, IDs & Profiles → Keys, make a key with **Apple Push
      Notifications service (APNs)** ticked and download its `.p8` file (it can be downloaded once). Put the file's
      text in `apns-private-key` (`gcloud secrets versions add apns-private-key --data-file=AuthKey_XXXXXXXXXX.p8`),
      and set `apns_key_id` (the key's 10-character id) and `apple_team_id` (Membership → Team ID) in
      `terraform.tfvars`. One key sends to every Apple app on the team, to the live service and the sandbox both.
    - **Android**: in the Firebase console, add Firebase to this same Google Cloud project, then add an Android app
      with the package name `au.com.tyrebiter.app`. Its four public settings (the app id, the API key, the project id
      and the sender id, all in the `google-services.json` it offers) go into the Android build (`android/README.md`).
      The API sends as its own service account, which Terraform has already allowed to (`roles/firebasecloudmessaging.admin`);
      `fcm_project_id` is only for a Firebase project of its own.
    Until they're set, alerts to the apps wait in the outbox and Site health shows them failing, with what's missing.
11. **Links that open the apps**: the website serves `/.well-known/apple-app-site-association` from `apple_team_id`
    and `/.well-known/assetlinks.json` from `android_cert_sha256` (Play Console → App integrity → App signing: the app
    signing key's and the upload key's SHA-256 fingerprints, comma separated). Until each is set the file isn't
    served, so a link opens the website instead of the app.
12. **The search engine: leave this one for later.** Each API server answers searches of what's for sale from its own
    memory (`tests/load/RESULTS.md`), so one isn't needed to launch; it's for when there are far more listings than a
    server can hold (it's been tested with 150,000), or many people searching what has closed. Then (Elasticsearch or
    OpenSearch, the way the reference site's Search team runs search): make one in
    Sydney (`australia-southeast1`), either Elastic Cloud from the Google Cloud Marketplace (billed with the project;
    put an API key in `search-api-key`) or OpenSearch from a host such as Aiven (put its address with the user name and
    password in `search-url`). For Elastic Cloud, `search-url` is the deployment's Elasticsearch address. The API makes
    the index (`tyrebiter-lots-v1`, read as `tyrebiter-lots`) and fills it with every listing on its first run, then
    sends each change as it happens (migration 69). Until `search-url` is set, what a server's memory doesn't answer the
    database does; if the engine is slow or down, the database answers and Site health records it.
13. **The status page, kept apart from the site** (`status.tf`; docs/legal-basis.md section 56): Terraform makes its
    bucket (with copies in Sydney and Melbourne) and Google's own load balancer and CDN in front of it, apart from Fastly,
    Cloud Run and the database, so members can see what's happening even when Tyrebiter is down. The API puts the page up
    and keeps it up to date by itself. When you do step 7, also add the A record from `terraform output status_dns` at
    the registrar (Google issues its certificate once it points there, which can take up to an hour).
    To put a notice on it when the site can't be used at all (so Admin → Site status can't either): with `github_repo`
    set, put the three values from `terraform output status_notice` in the repository's Actions variables (GitHub →
    Settings → Secrets and variables → Actions → Variables, or `gh variable set NAME --body VALUE`), then GitHub → Actions
    → **Post to the status page** → Run workflow (from the website or the app). Without GitHub, from Cloud Shell:
    `printf '%s' '{"title":"Tyrebiter is down","body":"We are working on it."}' | gcloud storage cp - gs://PROJECT-status/notice.json --content-type="application/json; charset=utf-8" --cache-control="public, max-age=30"`.
    Take it down from Admin → Site status once the site's back (or with the workflow's "take down"); Site health reminds
    you while it's up.
14. **The outside watcher** (`.github/workflows/watch.yml`; docs/legal-basis.md section 57): at launch, once step 7's
    address works, GitHub checks the site every 5 minutes from outside Google Cloud and, if nothing inside the site
    can text anyone (it can't be reached, its database isn't answering, or its checks have stopped), texts whoever's on
    call itself, then the backup, then everyone, as Admin → On call does. In GitHub → Settings → Secrets and variables
    → Actions:
    - **Variables**: `WATCH_SITE`, the site's address (`terraform output watch`).
    - **Secrets**: `WATCH_SECRET`, the site's own (in Cloud Shell, `gcloud secrets versions access latest
      --secret=watch-secret`, then paste it in); and `TWILIO_KEY_SID` and `TWILIO_KEY_SECRET`, a Twilio API key of its
      own (Twilio console → Account → API keys & tokens → Create API key, named "Tyrebiter watcher", type Restricted,
      with Messaging → Messages → Create and List allowed: List lets it read the replies to its texts, step 15; the
      secret is shown once). It never uses the site's own Twilio token.
    Then switch it on (GitHub → Actions → **Watch from outside** → Enable workflow) and run it once by hand with
    "Send a test text to whoever's on call" ticked: whoever's on call gets a text, and Admin → On call shows it checked
    in. When it texts, it opens an issue in the repository: whoever's on it replies to the text with its code (step 15)
    or assigns themselves (the texts stop), and it closes itself when the site's back. GitHub switches scheduled jobs off
    in a public repository after 60 days without changes; Site health warns when it hasn't checked in for 2 hours, and
    switching it on again is the same button.
15. **Replying to say you're on it** (docs/legal-basis.md section 58): on-call texts ask for the problem's code back
    ("Reply 4821 if you're on it"), so they have to come from a number: a sender name ("Tyrebiter") can't be replied to.
    - **The number**: in Twilio, Phone Numbers → Buy a number → Australia, a Mobile number with SMS (Twilio asks for the
      business's details for an Australian number). Keep it out of any Messaging Service.
    - **Where its replies go**: on the number's page, Messaging configuration → "A message comes in": Webhook,
      `https://tyrebiter.com.au/api/oncall/reply` (the site's address, exactly), HTTP POST. The API checks Twilio's
      signature on each one with the account's auth token (`twilio-auth-token`, step 4).
    - **Terraform**: `oncall_sms_from = "+614…"` in `terraform.tfvars`, then `terraform apply`. On-call texts (and the
      outside watcher's, step 14) come from it from then on; everything else is unchanged.
    - **Try it**: from a phone whose mobile is checked on a staff account, text TEST to the number: "Replies work" comes
      back within seconds, and Site health says whoever's texted can reply. Save the number in your phone as
      "Tyrebiter on call".

16. **Moving the data across from Supabase** (`Data/DataMove.cs`; docs/legal-basis.md section 78): rehearse it as often
    as you like while the site runs on Supabase, then once for real at the switch-over.
    - **Supabase's details**: in Supabase, Connect → Session pooler (port 5432, which reaches Supabase over IPv4), as an
      Npgsql connection string, `Host=aws-0-ap-southeast-2.pooler.supabase.com;Port=5432;Username=postgres.PROJECT;Password=…;Database=postgres;SSL Mode=VerifyFull`,
      into `supabase-database-url`; and Project Settings → Database → SSL configuration → Download certificate, the
      file's text as it is, into `supabase-database-ca`. Without the certificate the job won't start: the copy carries
      every member's details and their passwords' hashes, so its way across is always checked.
    - **A rehearsal**: `gcloud run jobs execute database --region=australia-southeast1 --wait` (migrate: this database
      at the image's migrations, which must be Supabase's too), then the same with `--args=move`. It reads Supabase in
      one snapshot and never writes there, replaces everything here in one transaction (its own triggers off meanwhile,
      so nothing moved is sent or done again), then holds each table's rows to Supabase's before it keeps any: a
      difference keeps nothing. It says how long it took, which is the window to plan the real one around.
      `--args=compare` holds the two to each other any time, changing neither. Keep the clocks paused (step 8): a
      rehearsal's copy has Supabase's waiting emails in it.
    - **For real**, at the switch-over: the first website stopped from changing anything, `move`, then `compare` (it
      must say "The same"), then the switch itself, and last `--args=live`: from then on a move into this database is
      refused, so one run by mistake can never replace what members have done here. Then `none` back into both Supabase
      secrets.

17. **Card payments, saved cards, AutoPay, Apple Pay and Google Pay** (Stripe; docs/legal-basis.md sections 80 and 81):
    - **Stripe's messages**: in Stripe, Developers → Webhooks, add `https://tyrebiter.com.au/api/stripe/webhook` with
      `payment_intent.succeeded` (and an AutoPay charge paid), `payment_intent.payment_failed` (and an AutoPay charge
      that didn't go through), `invoice.paid`, `customer.subscription.deleted`, `identity.verification_session.verified`,
      `setup_intent.succeeded` (a card saved on Stripe's page or sheet, or AutoPay's card checked by the member's bank),
      `payment_method.automatically_updated` (the bank's new expiry or number for a saved card) and
      `payment_method.detached`, and its signing secret into `stripe-webhook-secret`.
    - **AutoPay** needs nothing more: it charges saved cards off session with the same Stripe key, from the API's clock
      (every five minutes; Thursday's charges from 9 am Brisbane, Wednesday's emails before them).
    - **Apple Pay and Google Pay on the website**: Stripe's own payment page shows them by itself once they're on in
      Settings → Payment methods (Apple Pay is on by default, Google Pay isn't): turn both on.
    - **Apple Pay in the iPhone app**: developer.apple.com → Identifiers → Merchant IDs, make `merchant.au.com.tyrebiter.app`
      and give the app's id the Apple Pay capability with it; in Stripe, Settings → Payment methods → Apple Pay → iOS
      certificates, make the certificate and upload it to Apple; then `stripe_apple_pay_merchant =
      "merchant.au.com.tyrebiter.app"` in `terraform.tfvars` (the API's `Stripe:ApplePayMerchant`). Empty keeps Apple Pay
      out of the app's card sheet.
    - **Google Pay in the Android app**: `stripe_google_pay = "production"` in `terraform.tfvars` (the API's
      `Stripe:GooglePay`; `"test"` with test keys, empty keeps it out of the app's card sheet), once the Google Pay &
      Wallet Console has the app approved for it.
    - **The reminder before a saved card expires** is the clock's (step 8): nothing to set up.

18. **Log-in codes by WhatsApp** (docs/legal-basis.md section 87; the reference site sends its log-in codes by WhatsApp, with "Send
    an SMS instead"): Meta lets a business send one-time codes on WhatsApp only from its own WhatsApp sender, with
    WhatsApp's authentication templates, so Twilio Verify needs ours before any code goes that way.
    - **The sender**: in Twilio, Messaging → Senders → WhatsApp senders, register Tyrebiter's (WhatsApp Self Sign-up: a
      Meta Business account in the company's name, verified with its documents, the display name "Tyrebiter", and a
      number of our own that isn't on the WhatsApp app). Meta's business verification can take some days.
    - **Verify**: put that sender in a Messaging Service, then in the Twilio Verify service the mobile check uses
      (`twilio_verify_sid`), Settings → WhatsApp, choose it. Verify makes the authentication templates itself (the
      code, with a button to copy it).
    - **Switch it on**: `twilio_whatsapp = true` in `terraform.tfvars` (the API's `Twilio:WhatsApp`). Members adding
      codes to their mobile then choose WhatsApp or a text message, Help and Privacy say so (while our own sign-in
      signs members in: phase 4), and a code at login can come the other way with "Send it by text instead". Off, every
      code is a text message, whatever a member chose: turn it off if WhatsApp stops sending for us (until then a
      member whose WhatsApp code doesn't come uses "Send it by text instead").
    - **Test it**: with your own account, add codes by WhatsApp on Log-in and security, log out, and log in.

19. **A business's own online shop** (docs/legal-basis.md section 88; the reference site's shop connector connects a seller's own
    shop to the reference site): a business connects its Shopify or WooCommerce shop on the dealer dashboard's Online shop page.
    WooCommerce needs nothing here (each shop approves Tyrebiter in its own WordPress, which gives us a key). Shopify
    shops connect through our own Shopify app:
    - **The app**: in Shopify's Dev Dashboard (under the Partner organisation), create the app "Tyrebiter". Its App URL is
      `https://tyrebiter.com.au/dealer/shop` (Shopify adds the shop's address, and the page fills it in), and its allowed
      redirection URL `https://tyrebiter.com.au/api/shops/shopify/callback`. Its access scopes are `read_products`,
      `read_inventory` and `write_orders` (`SHOPIFY.scopes` in `src/lib/shopWords.ts`): never more.
    - **Protected customer data**: each sale goes to the business's shop as an order with the buyer's name, email, phone
      and address, so ask for that data under API access, Protected customer data, saying why ("each sale on Tyrebiter
      goes to the seller's own shop as an order for it to send").
    - **Compliance webhooks**: `customers/data_request`, `customers/redact` and `shop/redact` all go to
      `https://tyrebiter.com.au/api/shops/shopify/webhook` (it checks Shopify's signature with the client secret).
    - **The keys**: `shopify_client_id` in `terraform.tfvars`, and the client secret into Secret Manager's
      `shopify-client-secret`. Terraform makes the key shops' tokens are sealed with (`shop-token-key`). Without the
      client ID, connecting a Shopify shop is off (the page says so) and WooCommerce still works.
    - **Distribution**: public, and unlisted (businesses find it from their dashboard, not Shopify's App Store): Shopify
      reviews a public app before any shop but a development store can install it, so submit it in good time before
      launch. Until then, test it on a development store: connect it, list a product, buy it with another account, and
      see the order arrive in the store, waiting for payment.
20. **The background blur of 360° spins** (docs/legal-basis.md section 93; the reference site's 360° spins offers it as an
    add-on): `apis.tf` turns on Cloud Vision (`vision.googleapis.com`) and `spin_blur` (true) gives the API `Vision__On`.
    The API asks Cloud Vision's object localization where what's listed is in small copies of a spin's pictures, signed
    in as its own service account: that needs no role, as Cloud Vision bills the project the account belongs to. Set
    `spin_blur = false` and apply to stop offering it (the settings row `spin_blur` `{ "on": false }` stops it too,
    without a deploy). The API draws the blur itself, in about ten seconds a spin, and keeps the blurred pictures beside
    the spin's own. Try it once: on the dealer dashboard's 360° spins page (or in either app, under 360° spins), press Blur
    the background beside a spin and look at it once it's done; Take the blur off puts it back.
21. **Background checks on vehicle listings** (docs/legal-basis.md section 111; the reference site checks every car listed on
    it): off until a company that may read NEVDIS (stolen, written off, registered) and the PPSR (money owing) for us is
    chosen. The website, both apps, the clock and the database are ready for it. Once one is:
    - **In writing first**: that results can be shown on public listings and kept for a year after a listing ends, and that
      the buyer can be given the whole VIN. The PPSR's own conditions don't let us read it with an account of ours and show
      the answer.
    - **Its own class** beside `TestVehicleChecks` in `Services/VehicleChecks.cs` (`IVehicleChecks`: ask by number plate
      and state or by VIN, give back what's recorded; `BackgroundApiTests` has what every answer does), its key as a secret
      in `secrets.tf` for the API alone, and its name as `Checks__Supplier`. The clock then asks about each listing whose
      price has paid for it as it goes live, a few at a time, and an offer being accepted waits up to 8 seconds for its answer.
    - **What it charges** (docs/legal-basis.md section 113): typed in on Admin → Vehicle checks, before GST. Checks stay off
      until every price that pays for them covers them, and the page names the ones that don't.
    - **Try it** on a listing of our own, by plate and by VIN, before anybody else's. Site health says when checks aren't
      running, are waiting or failing (`jobs.background`), and the settings row `background` `{ "on": false }` stops them
      without a deploy.
22. **Making the code private** (Rory's decision, 27 December 2026: before launch). GitHub gives a public repository its
    machines and its code scanning free, so a few things change the day it's private (Settings, General, Danger Zone):
    - **Minutes.** A free account has 2,000 a month for private repositories, then a Linux machine is US$0.006 a minute and a
      Mac US$0.062, each job rounded up to a whole minute. One set of checks on a pull request is about 44 Linux minutes
      and 16 on a Mac (US$1.26), and 55 more on Linux when something that puts versions up has changed (US$0.33); handing a
      version over is about 10 on Linux; drawing the iPhone app's pictures is about 17 on a Mac (US$1.05). Set a budget for
      Actions in the account's billing settings first: with none, everything stops when the free minutes run out, new versions
      included.
    - **The outside watcher** (step 14) is the big one: a check every 5 minutes is about 8,900 minutes a month, more than four
      times the free ones (about US$54). Pay for it, or run its script somewhere else before the code is made private;
      never leave it to stop when the free minutes do.
    - **Code scanning** (`codeql.yml`) stops: on a private repository it needs GitHub Code Security (US$30 a month for each
      person who commits), sold only to an organisation on the Team plan (US$4 a person a month), so the repository moves
      from Rory's own account to one. `GitHub:Repo`, `github_repo` in Terraform (which lets GitHub put versions up and post the
      status notice) and the watcher's settings then name the new one. Do it the same day, or take `analyze` out of `CHECKS` in
      `scripts/ship.mjs`: no new version goes up while that check's failing.
      The secrets check (gitleaks), Dependabot and every other check go on as they are.
    - **Who can open what.** The watcher's issue and Site health's links to a fix open only for people added to the
      repository. Anyone on call can still say they're on it by replying to the text (step 15).
23. **Cars' ratings** (docs/legal-basis.md section 112; the reference site shows both on every car).
    - **Fuel figures**: off until the Department agrees to us reading the Green Vehicle Guide's web service. Email
      gvg@infrastructure.gov.au to register as a business and accept its licence, saying the figures will be shown on
      public listings with the guide named. Then its own class beside `TestFuelGuide` in `Services/FuelGuide.cs`
      (`IFuelGuide`: every variant it has, in our words), its key as a secret in `secrets.tf` for the API alone, and "guide"
      as `Fuel__Guide`. The clock reads it once a week, after 4 am; a read that stops part way, or brings back less than
      half, changes nothing. Then set each fuel's price on Admin → Car ratings (a year's cost isn't shown without one).
      Help's question about it shows by itself.
    - **A newer edition of the safety ratings**: its rows as a CSV file in `scripts/data`, its models in
      `scripts/safety-ratings-sql.mjs`, then a new migration with what `node scripts/safety-ratings-sql.mjs sql` writes and
      the settings row `ratings`' edition; and Help's words, which name the edition and credit it.
24. **History reports, inspections and mechanics** (docs/legal-basis.md section 114; the reference site has all three beside
    its background check). Each comes on by itself once there's someone behind it:
    - **History reports**: usually the company that does the background checks (step 21). In writing first: that a report can be
      sold to a member, shown to them on the website and in the apps, and kept for 7 years. Then its own class beside
      `TestVehicleReports` in `Services/VehicleReports.cs` (`IVehicleReports`: asked by number plate and state or by VIN, it
      gives back the whole record and the PPSR's certificate as a PDF; `BeforeYouBuyApiTests` has what every answer does), its
      name as `Checks__Reports`, and what one costs us on Admin → Vehicle checks. Buy one for a vehicle of our own first, and
      look at its PDF and certificate. The settings row `vehicle_reports` `{ "on": false }`, or that page, stops them being
      sold; one already paid for is still got, or given back.
    - **Inspections and mechanics**: a company added on Admin → Partners, as an inspection or a mechanic partner, with where it
      works, what it looks at, its price, and its booking link, which can carry the listing's details (`{make}`, `{model}`,
      `{year}`, `{plate}`, `{suburb}`, `{state}`, `{postcode}`, `{listing}`, `{lot}`). Nothing to deploy: its page, the row on
      listings, Help and the footer's links show within a minute or two.
    - **Find a mechanic** shows once there's a mechanic partner, or a business on show whose store offers workshop and
      servicing. In New South Wales, Western Australia and the ACT it needs its repairer's licence number first.
25. **Value my car by number plate** (docs/legal-basis.md section 115; the reference site values a car by its number plate). By
    make, model, year and kilometres it needs nothing: it works from our own sales. By number plate it's off until there's a
    valuer:
    - **In writing first**: that the answer can be shown to the member who asked and kept for 30 days, and what kind of price it
      is (a private sale's, a dealer's or a trade-in), which the page's words have to match.
    - **Its own class** beside `TestVehicleValuer` in `Services/PlateValues.cs` (`IVehicleValuer`: asked by number plate, state and
      kilometres, it gives back the make, model, version and year, and a lower, middle and higher price; `ValueApiTests` has what
      every answer does), its key as a secret in `secrets.tf` for the API alone, and its name as `Checks__Valuer`.
    - **What it costs**: on Admin → Vehicle checks, what one number plate costs before GST and the most to spend in a month.
      Nothing's asked until both are in, and it stops for the month once that's spent.
    - **Try it** on a number plate of our own first. Site health says when it's failing (`jobs.valuer`), and the same page turns it
      off without a deploy.
26. **Shipping estimates and Book a courier** (docs/legal-basis.md section 116; the reference site has both). Off until there's a
    company to book couriers through. For Transdirect, whose class is written (`Services/TransdirectCourier.cs`):
    - **In writing first**: that we can book for our members, from their own addresses, on our account, and charge our own price;
      that it's on credit (a booking is confirmed on the credit account: the only way to pay that can be cancelled from here);
      and what they pay when a parcel's lost or broken.
    - **Its practice mode first**: its key into Secret Manager's `courier-api-key`, then `courier_supplier = "transdirect"` and
      `courier_demo = true` in `terraform.tfvars`, while Stripe still has its test key. It answers as the real one does, and
      charges nothing and sends nobody. Ask for prices, book one, get its label and cancel it; then again with one that's let
      run. A practice courier never comes, so once Stripe has its live key couriers stay off until this is `false` (Admin →
      Couriers and Site health say so).
    - **Then for real**: `courier_demo = false` and its live key, before the site opens. Book one to ourselves first: a small box,
      and watch its label, its pick-up, its tracking and its bill.
    - **What goes on top** of the courier's price is on Admin → Couriers (10%, or $1.50 if that's more, to start with), which turns
      couriers off without a deploy too; those already booked carry on. Site health says when it's failing (`jobs.courier`).
    - Another company: its own class beside that one (`ICourier` in `Services/Couriers.cs`: prices, booking in two steps so one
      that's asked twice is booked once, where it's got to, cancelling, and its label; `CourierApiTests` has what every answer
      does), and its name as `Couriers__Supplier`.
27. **The map on businesses' pages** (docs/legal-basis.md section 120; the reference site's dealers put a pin on Google's). Ours is
    drawn by the API from one file, a map of Australia made from OpenStreetMap's data (`maps.tf` makes its private bucket).
    - **The first map**: with `github_repo` set, copy `terraform output map_data` into the repository's Actions variables
      (Settings → Secrets and variables → Actions → Variables; `STATUS_IDENTITY_PROVIDER` is there already from step 13), then
      Actions → "Map data" → Run workflow. It takes Australia out of Protomaps' map of the world (about 2.2 GB, under an hour),
      checks it, puts it in the bucket and says it's the newest. The API finds it within ten minutes: nothing to deploy.
    - **After that** it makes a new one by itself each quarter (the 3rd of January, April, July and October) and keeps the
      one before it. Site health says when the API can't read it or can't draw, and when it's over a year old (`jobs.maps`).
      GitHub stops a workflow's schedule in a public repository nothing's been pushed to for 60 days.
    - Until there's one, businesses' addresses and "Get directions" show without a map, and Your store has no pin to put on.
28. **Reviews & advice, and the New Car Showroom** (docs/legal-basis.md section 122; the reference site's are a publisher's). Both run
    without anyone else: our team writes on Admin → Reviews & advice (the 20 guides that come with Tyrebiter are added there as
    drafts, to read and put up before launch), and the showroom opens by itself with the first new car or demonstrator a business lists.
    - **A publisher**: once it has agreed in writing, Admin → Reviews & advice → Add a publisher: its name, its feed's address (RSS
      or Atom, https), and who gave the permission, when and what for. It's read each hour, and what comes in waits for our team
      unless "Put new ones up without waiting for us" is ticked. Site health says when one hasn't come through (`jobs.feeds`).
      "Their permission has ended" deletes everything of theirs, pictures and all.
    - **New cars' versions and prices**: a data company's own class beside the one for development (`INewCarData` in
      `Services/NewCarData.cs`: each model's versions, with whole drive-away prices for one state), its key as a secret, and its
      name as `NewCars__Supplier`. It's read each day; Site health says when it hasn't come (`jobs.new_cars`), and its prices go by
      themselves after a week.
    - **A partner's showroom in place of ours**: Admin → New Car Showroom → "Send people to a partner's showroom", with its name and address.

## When a version's no good

- **It puts itself back**: everyone's on the one before within a couple of minutes, our team's emailed why, and Admin → Updates says what
  it saw. It isn't tried again until there's a fix (or somebody says so: *Though it was put back once already*).
- **Something's wrong that nothing here can see** (the wrong price on a page, say): Admin → Updates → **Put it back**, or from GitHub
  (step 6).
- **The updater itself stops half way**: the clock starts another within a couple of minutes, which carries on from where it was. One that
  keeps stopping is put back.
- **It's put back but the database isn't**: it never is. Every change to it works with the version before, which is what that check on
  GitHub is for.

## When something here goes away

What each part does about it is in CLAUDE.md, "When something breaks", and `tests/breaks/README.md` shows how it was tried. From here:

- **Fastly can't reach us, or we're in trouble**: it gives the last good copy of a page for as long as the page itself allows
  (`Surrogate-Control`: never a live price or anything of a member's), else our own page (`trouble.html`, made by
  `node --experimental-strip-types scripts/export-trouble-page.mjs`: never edited by hand), which opens the one they wanted as soon
  as it can. `X-Tyrebiter` on an answer says who gave it: `web`, `api` or `edge`.
- **AlloyDB fails over** to its standby in the other zone: a minute or so. The servers leave it alone, show what they have, and carry
  on by themselves. If nobody could bid for two minutes or more, auctions due to close then get more time by themselves (Admin → Site
  status shows each time, and turns that off).
- **Live prices stop** (`live.tf`; docs/legal-basis.md section 130): nothing else depends on them. Every screen asks the API every few
  seconds instead (every two in an auction's last two minutes), and is told straight away again once they're back, all by itself. Site
  health says when the service has stopped or isn't hearing of changes.
- **A company isn't answering**: Admin → Site health says which, since when and what stops, and the status page says what members would
  notice after five minutes. There's nothing to do here but wait, or see that company's own status page.
- **All of Sydney**: build 27 (a second city). Until then the status page, which is in Melbourne too, says what our team posts from GitHub
  (step 13).

## What it costs to run

The database is the biggest cost: it starts at 4 vCPUs with a standby in a second zone and no read-only copies
(`database_cpus`, `read_pool_nodes`), and grows with the traffic without downtime. In the launch-day test
(`tests/load/RESULTS.md`) someone looking round cost it about 2 thousandths of a second of processor for each answer that
got past Fastly, so 4 vCPUs half busy is about a thousand of those a second. Cloud Run keeps two instances of
each service warm (`*_min_instances`) and adds more in a rush. Live prices' are small (1 vCPU, 1 GB) and always on, since they're
always listening: one answers everyone who's watching up to 950 different auctions (or watchlists), however many of them there are. At
Google's list price the two of them are between US$105 and US$126 a month. While a version goes up there are two of everything for the
best part of an hour and a half: a dollar or two each time. Every version's website files are kept for good, at cents a year. The search engine is the host's price for two
small nodes (Elastic Cloud or OpenSearch), and only if it's ever set up (step 12: not needed to launch). Fastly's Next-Gen WAF and DDoS protection are on
Fastly's quote. The status page's load balancer is Google's minimum for forwarding rules (US$0.025 an hour, about US$18 a
month; its two rules are within the first five), and its bucket and CDN a few cents more. The outside watcher runs on
GitHub Actions, which is free for a public repository (about US$54 a month once the code is private: step 22); its texts
are Twilio's usual price, only when the site's down.
The on-call number is Twilio's monthly price for an Australian mobile number, and each reply Twilio's price for a text
received. The spin blur is Cloud Vision's price for object localization (the first 1,000 pictures a month free, then
US$2.25 a thousand), up to 24 pictures a spin, and at most 600 spins a day across the site (`BLUR_LIMITS`). Fastly's Image
Optimizer is billed per photo request it handles (only a listing photo or a store's picture asked for at a width; each is
made once at the shield and kept), on Fastly's quote with the WAF and DDoS protection. Background checks are their
supplier's price for each check (step 21), and none is made that hasn't been paid for: a listing's price pays for one as a road
vehicle is listed and one as an offer on it is accepted, a dealer package for twice its number of listings in any 30 days, and
any other is bought. A history report is the supplier's price for one, out of the $24.95 it sells for (step 24). Admin → Vehicle
checks counts each month's and what they came to. A courier is the company's price for that parcel, and it's booked only once
the member has paid that and what we put on top (step 26); an estimate books nothing. The map on businesses' pages is
about 5 US cents a month to keep, plus drawing each picture once (kept at the edge for a week): nobody's paid for each look.

## Checks

CI runs `terraform fmt -check -recursive`, `terraform init -backend=false` and `terraform validate` on every change.
