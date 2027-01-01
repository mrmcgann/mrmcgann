variable "project_id" {
  description = "The Google Cloud project for production (made by hand, with billing on: README.md, step 1)."
  type        = string
}

variable "region" {
  description = "Where everything runs: Sydney, closest to most Australian buyers and sellers."
  type        = string
  default     = "australia-southeast1"
}

# ---- the backup city (cities.tf; README.md, "The backup city")

variable "backup_city" {
  description = "The backup city, Melbourne. off: there's only Sydney. copies: everything's set up there but the database, and a backup of that is taken there every night, so everyone could be moved there in an hour or more, with whatever was done since the last one lost. standby: a copy of the database is kept ready there too, so they could be moved within minutes, with the last few seconds lost at worst."
  type        = string
  default     = "off"

  validation {
    condition     = contains(["off", "copies", "standby"], var.backup_city)
    error_message = "One of off, copies or standby."
  }
}

variable "in_charge" {
  description = "Which city people are using while Terraform's run, so it keeps the right one's servers going: sydney, but for while everyone's been moved to Melbourne."
  type        = string
  default     = "sydney"

  validation {
    condition     = contains(["sydney", "melbourne"], var.in_charge)
    error_message = "One of sydney or melbourne."
  }
}

variable "backup_region" {
  description = "Where the backup city is: Melbourne."
  type        = string
  default     = "australia-southeast2"
}

variable "backup_clock_region" {
  description = "Where the backup city's clock is run from: Google's scheduler isn't offered in Melbourne, so the nearest place it is (Singapore). It only calls Melbourne's servers once a minute."
  type        = string
  default     = "asia-southeast1"
}

variable "backup_cpus" {
  description = "The size of the backup city's copy of the database, in processors, while it's only a copy: 2 is enough to keep up. It's made as big as the one people are using before everyone's moved to it."
  type        = number
  default     = 2
}

variable "buckets_in_both_cities" {
  description = "Photos, private files, the map and the website's own files kept in Sydney and Melbourne at once. A bucket stays where it was made, so this is chosen before the first apply; it costs a little over twice as much for each gigabyte (a few cents a month)."
  type        = bool
  default     = true
}

variable "backup_store" {
  description = "Another company's storage (anything that speaks Amazon S3's own language), for a copy of everything in the database, sealed so only we can open it, each night: where it answers (https://s3.ap-southeast-2.amazonaws.com), its region, the bucket and the key's id. The key itself goes in Secret Manager (backup-store-secret). All empty: none's sent."
  type = object({
    url    = string
    region = string
    bucket = string
    key_id = string
  })
  default = { url = "", region = "", bucket = "", key_id = "" }
}

variable "backup_owner_key" {
  description = "The public half of the key those copies are locked to (PEM; README.md says how to make one). Its private half is kept by a person, away from Google and from the other company: without it nobody can open them."
  type        = string
  default     = ""
}

variable "domain" {
  description = "The site's address."
  type        = string
  default     = "tyrebiter.com.au"
}

variable "api_image" {
  description = "The API's first image. After that, each deploy from CI sets the image; Terraform leaves it alone."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "web_image" {
  description = "The website's first image (as api_image)."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "api_min_instances" {
  description = "API instances kept warm at all times (more than one, in different zones, so one failing isn't an outage)."
  type        = number
  default     = 2
}

variable "api_max_instances" {
  description = "The most API instances Cloud Run may start in a rush. Each answers hundreds of requests a second (tests/load/RESULTS.md) and keeps connections to the database, which holds how many there can be (run.tf)."
  type        = number
  default     = 40
}

variable "live_min_instances" {
  description = "Servers kept warm for live prices (live.tf): more than one, so one failing isn't an outage."
  type        = number
  default     = 2
}

variable "live_max_instances" {
  description = "The most servers for live prices. Each keeps 950 different questions waiting (one for each auction being watched, however many are watching it, and one for each member's own watchlist that's open), and 4 connections to the database (run.tf)."
  type        = number
  default     = 40
}

variable "web_min_instances" {
  description = "Website instances kept warm at all times."
  type        = number
  default     = 2
}

variable "web_max_instances" {
  description = "The most website instances Cloud Run may start."
  type        = number
  default     = 100
}

variable "database_cpus" {
  description = "vCPUs for the database's primary (AlloyDB, with a standby in another zone). The database is the biggest cost: start at 4 and grow with the traffic (no downtime)."
  type        = number
  default     = 4
}

variable "read_pool_nodes" {
  description = "Read-only database copies that take the public browsing load. None until the traffic needs them; add them with no downtime."
  type        = number
  default     = 0
}

variable "fastly_shield" {
  description = "The Fastly POP that shields Cloud Run and the photo bucket, so each is asked once whichever POP a visitor reaches (sydney-au: Sydney, beside australia-southeast1; see Fastly's list of shield locations). Empty: no shield, which the Image Optimizer can't run without."
  type        = string
  default     = "sydney-au"
}

variable "fastly_image_optimizer" {
  description = "Fastly's Image Optimizer: listing photos and stores' pictures made at the width each page, app or email asks for (src/lib/photoSizes.ts). A paid add-on: Fastly adds it to the account. Needs fastly_shield. False serves every photo as it was uploaded."
  type        = bool
  default     = true
}

variable "stripe_publishable_key" {
  description = "Stripe's publishable key (pk_live_…): public, so not a secret. Empty keeps card payments off in the apps."
  type        = string
  default     = ""
}

variable "stripe_apple_pay_merchant" {
  description = "The Apple Pay merchant id the iPhone app's card sheet uses (merchant.au.com.tyrebiter.app, with Stripe's Apple Pay certificate for it: infra/README.md step 17). Empty keeps Apple Pay out of the app."
  type        = string
  default     = ""
  validation {
    condition     = var.stripe_apple_pay_merchant == "" || can(regex("^merchant\\.[A-Za-z0-9.-]{3,120}$", var.stripe_apple_pay_merchant))
    error_message = "An Apple Pay merchant id starts with merchant. (merchant.au.com.tyrebiter.app), or leave it empty."
  }
}

variable "stripe_google_pay" {
  description = "Google Pay in the Android app's card sheet: \"production\", \"test\" (with Stripe's test keys), or empty to keep it out."
  type        = string
  default     = ""
  validation {
    condition     = contains(["", "production", "test"], var.stripe_google_pay)
    error_message = "stripe_google_pay is \"production\", \"test\" or empty."
  }
}

variable "apns_key_id" {
  description = "The id of the Apple Push Notifications key (developer.apple.com > Keys; 10 characters). Not a secret (the key itself is, in Secret Manager). Empty keeps the iPhone app's alerts off."
  type        = string
  default     = ""
}

variable "apple_team_id" {
  description = "The Apple Developer team id (developer.apple.com > Membership; 10 characters): the iPhone app's push key belongs to it."
  type        = string
  default     = ""
}

variable "android_cert_sha256" {
  description = "The Android app's signing fingerprints (Play Console > App integrity > App signing: the app signing key and the upload key, SHA-256, comma separated). Not secret. The website serves them in /.well-known/assetlinks.json so links open the app; empty serves nothing."
  type        = string
  default     = ""
}

variable "signin_provider" {
  description = "Who signs members in: \"supabase\" (Supabase Auth) until the data move (docs/rebuild-plan.md, phase 4), then \"own\" (our own sign-in: passwords, second steps, passkeys and sessions in our own database; README.md, step 4)."
  type        = string
  default     = "supabase"

  validation {
    condition     = contains(["supabase", "own"], var.signin_provider)
    error_message = "signin_provider is \"supabase\" or \"own\"."
  }
}

variable "fcm_project_id" {
  description = "The Firebase project the Android app's alerts go through. Empty: this Google Cloud project, with Firebase added to it."
  type        = string
  default     = ""
}

variable "twilio_account_sid" {
  description = "Twilio's account SID (AC…), for the mobile check. Not a secret (the auth token is, in Secret Manager). Empty keeps the mobile check off."
  type        = string
  default     = ""
}

variable "twilio_verify_sid" {
  description = "The Twilio Verify service that sends the mobile check's codes (VA…)."
  type        = string
  default     = ""
}

variable "twilio_whatsapp" {
  description = "Log-in codes can go by WhatsApp: the Twilio Verify service has Tyrebiter's own WhatsApp sender (infra/README.md, step 18). False: every log-in code is a text message."
  type        = bool
  default     = false
}

variable "spin_blur" {
  description = "Businesses can blur the background of their 360° spins: the API asks Google Cloud Vision (vision.googleapis.com, enabled in apis.tf) where what's listed is in a spin's pictures, and blurs the rest of each (infra/README.md, step 20). False: the blur isn't offered."
  type        = bool
  default     = true
}

variable "shopify_client_id" {
  description = "Our Shopify app's client ID (Shopify's Partner Dashboard, infra/README.md step 19), for businesses connecting their Shopify shop. Empty: connecting a Shopify shop is off (WooCommerce needs nothing)."
  type        = string
  default     = ""
}

variable "courier_supplier" {
  description = "Who couriers are booked through (infra/README.md, step 26): \"transdirect\", with its key in Secret Manager's courier-api-key. Empty: no shipping estimates, and nobody can book a courier."
  type        = string
  default     = ""
  validation {
    condition     = contains(["", "transdirect"], var.courier_supplier)
    error_message = "courier_supplier is \"transdirect\", or empty for none."
  }
}

variable "courier_demo" {
  description = "The courier company's practice mode: it answers as the real one does, charges nothing and sends nobody. True until we've tried it."
  type        = bool
  default     = true
}

variable "twilio_messaging_service_sid" {
  description = "The Twilio Messaging Service staff alerts are texted from (MG…; the registered \"Tyrebiter\" sender). Members are never texted."
  type        = string
  default     = ""
}

variable "sms_from" {
  description = "The number staff alerts are texted from when there's no Messaging Service (+61…)."
  type        = string
  default     = ""
}

variable "oncall_sms_from" {
  description = "The Australian mobile number on-call texts come from (+614…), so whoever's texted can reply with the problem's code to say they're on it (infra/README.md, step 15). Empty: they come from the usual sender, which can't be replied to."
  type        = string
  default     = ""
  validation {
    condition     = var.oncall_sms_from == "" || can(regex("^\\+614[0-9]{8}$", var.oncall_sms_from))
    error_message = "oncall_sms_from is an Australian mobile number written +614 then 8 digits, or empty."
  }
}

variable "email_from" {
  description = "Who emails come from (a sender verified in Resend)."
  type        = string
  default     = "Tyrebiter <hello@tyrebiter.com.au>"
}

variable "business_legal_name" {
  description = "The company's legal name, as tax invoices print it. The placeholder makes Site health fail until it's set."
  type        = string
  default     = "[Company name Pty Ltd]"
}

variable "business_abn" {
  description = "The company's ABN (tax invoices need it)."
  type        = string
  default     = "[ABN]"
}

variable "business_address" {
  description = "The business address on tax invoices and in emails."
  type        = string
  default     = "[Business address]"
}

variable "business_phone" {
  description = "The support phone number in emails and on the scam warning."
  type        = string
  default     = "[1300 XXX XXX]"
}

variable "support_email" {
  description = "Where members write to us."
  type        = string
  default     = "help@tyrebiter.com.au"
}

variable "security_email" {
  description = "Where security problems are reported (the website's security policy); empty: the support email."
  type        = string
  default     = ""
}

variable "bank_name" {
  description = "The name on our bank account, for top-ups by bank transfer (empty: the business's legal name)."
  type        = string
  default     = ""
}

variable "bank_bsb" {
  description = "Our account's BSB, for top-ups by bank transfer. Empty (with bank_account) means top-ups are by card only."
  type        = string
  default     = ""
}

variable "bank_account" {
  description = "Our account number, for top-ups by bank transfer."
  type        = string
  default     = ""
}

variable "bank_payid" {
  description = "Our PayID (an email address or ABN), shown beside the account for top-ups. Empty shows none."
  type        = string
  default     = ""
}

variable "health_alert_email" {
  description = "Who Site health emails straight away when the database isn't answering. Empty sends none."
  type        = string
  default     = ""
}

variable "lock_for_good" {
  description = "Lock what nobody should ever be able to change: what's kept of who did what in Google Cloud for 400 days (watched.tf), and the website's own files for three years (update.tf). It can't be unlocked: set it before the launch."
  type        = bool
  default     = false
}

variable "in_organisation" {
  description = "This project belongs to an organisation of ours in Google Cloud, and whoever runs Terraform may set its rules (watched.tf; README.md, step 32)."
  type        = bool
  default     = false
}

variable "search_console_site" {
  description = "The Google Search Console property (sc-domain:tyrebiter.com.au). Empty leaves Search Console off; add the API's service account to the property as a user first."
  type        = string
  default     = ""
}

variable "supabase_url" {
  description = "The Supabase project members sign in through until phase 4 (https://<ref>.supabase.co): the API checks members' tokens against the keys it publishes, and signs members in through it with supabase-secret-key."
  type        = string
  default     = ""
}

variable "github_repo" {
  description = "The repository (owner/name): Claude Code's fixes from Site health go to it, and its workflow that puts a notice on the status page signs in to Google Cloud (status.tf). Empty leaves both off."
  type        = string
  default     = ""
}
