# The API (C#/.NET) and the website (Angular, rendered on the server), each on Cloud Run: at least two instances
# always warm, spread across the region's zones, growing with the traffic. The updater puts new versions up (update.tf); Terraform
# keeps the rest (scaling, secrets, network) and never touches an image or who's sent to which version. So a setting changed here makes a
# version of the service that nobody's on yet: README.md, step 6, says how it goes up as any other does.
# With a backup city (cities.tf) there's one of each there too, just the same but for which database it uses, and asleep. How many are kept going
# is said for the whole service, so whatever moves everyone to the other city can wake one's and let the other's sleep without touching which
# version is up; the updater gives each version it puts up as many of its own, since nobody's on it yet.
resource "google_service_account" "api" {
  account_id   = "tyrebiter-api"
  display_name = "Tyrebiter API"
}

resource "google_service_account" "web" {
  account_id   = "tyrebiter-web"
  display_name = "Tyrebiter website"
}

resource "google_project_iam_member" "api" {
  # the database, Pub/Sub, tracing and metrics, sending the Android app's alerts through Firebase Cloud Messaging, and reading (never writing or
  # deleting) what our servers logged, to see what's new in it when something goes wrong (Early/Logs.cs)
  for_each = toset(["roles/alloydb.client", "roles/pubsub.publisher", "roles/cloudtrace.agent", "roles/monitoring.metricWriter", "roles/firebasecloudmessaging.admin", "roles/logging.viewer"])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.api.email}"
}

resource "google_storage_bucket_iam_member" "api" {
  for_each = { media = google_storage_bucket.media.name, private = google_storage_bucket.private.name }
  bucket   = each.value
  role     = "roles/storage.objectAdmin"
  member   = "serviceAccount:${google_service_account.api.email}"
}

resource "google_cloud_run_v2_service" "api" {
  for_each            = local.cities
  name                = "api"
  location            = each.value.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = true

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }
  # the clock's tokens are made for this audience (the API checks them itself: the service is public behind Fastly)
  custom_audiences = [local.clock_audience]

  # two versions are up at once while a new one's going up: never more servers between them than one may have alone, or
  # they'd ask the database for more connections than it has (the precondition below)
  scaling {
    min_instance_count = each.key == var.in_charge ? var.api_min_instances : 0
    max_instance_count = var.api_max_instances
  }

  template {
    service_account                  = google_service_account.api.email
    max_instance_request_concurrency = 80
    # the clock's minute runs up to 280 seconds (it comes straight from Cloud Scheduler); every other answer is far
    # quicker, and Fastly ends a slow one long before this
    timeout = "300s"

    scaling {
      max_instance_count = var.api_max_instances
    }

    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = google_compute_network.main.id
        subnetwork = google_compute_subnetwork.run[each.key].id
      }
    }

    containers {
      image = var.api_image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "2"
          memory = "2Gi"
        }
        # its processors are its own between requests too: each second it reads what's changed (Search/LiveFeed.cs) and
        # writes down what it's counted (Services/Tally.cs)
        cpu_idle          = false
        startup_cpu_boost = true
      }

      # how much of its memory the API keeps answers in; the rest is what's for sale (Search/LiveIndex.cs) and its work
      env {
        name  = "Cache__Megabytes"
        value = "384"
      }

      env {
        name  = "Site__SiteUrl"
        value = "https://${var.domain}"
      }
      # starting the updater (update.tf)
      env {
        name  = "Update__Project"
        value = var.project_id
      }
      env {
        name  = "Update__Region"
        value = each.value.region
      }
      # which city it's in, where to read which one's in charge, and the jobs that look after both and the backups (cities.tf)
      dynamic "env" {
        for_each = local.city_env[each.key]
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name  = "Site__PhotoBase"
        value = "https://${var.domain}/media"
      }
      env {
        name  = "Site__VideoBase"
        value = "https://${var.domain}/media"
      }
      # where the API keeps listing photos (lot-photos/…), served by Fastly at /media
      env {
        name  = "Media__Bucket"
        value = google_storage_bucket.media.name
      }
      # the status page kept apart from the site (status.<domain>, status.tf): its bucket, which the API keeps up to date,
      # and its address, which /status and Site status give
      env {
        name  = "Status__Bucket"
        value = google_storage_bucket.status.name
      }
      env {
        name  = "Status__Url"
        value = "https://${local.status_host}"
      }
      # our own map of Australia, drawn on businesses' pages and listings (maps.tf): nothing's offered until there's one in it
      env {
        name  = "Maps__Bucket"
        value = google_storage_bucket.maps.name
      }
      env {
        name = "ConnectionStrings__Database"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["database-url${each.value.tail}"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "ConnectionStrings__Reads"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["database-reads-url${each.value.tail}"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "Auth__JwtSecret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["jwt-secret"].secret_id
            version = "latest"
          }
        }
      }
      # signing in (/api/auth) through Supabase Auth until phase 4, and the keys members' tokens are checked against
      env {
        name  = "Supabase__Url"
        value = var.supabase_url
      }
      # then our own sign-in, the reference site's way (signin_provider "own"): its signing key, its code key, and the Android
      # app's signing fingerprints, so a passkey made in the app works there
      env {
        name  = "Auth__Provider"
        value = var.signin_provider
      }
      env {
        name = "Auth__SigningKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["auth-signing-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "Auth__FactorKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["auth-factor-key"].secret_id
            version = "latest"
          }
        }
      }
      # what's most private is sealed with this before the database sees it (README step 4; the site doesn't start without it)
      env {
        name = "Vault__Key"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["vault-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "Auth__AndroidCertSha256"
        value = var.android_cert_sha256
      }
      env {
        name = "Supabase__ServiceKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["supabase-secret-key"].secret_id
            version = "latest"
          }
        }
      }
      # card payments (top-ups, listing fees, stores) through Stripe
      env {
        name = "Stripe__SecretKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["stripe-secret-key"].secret_id
            version = "latest"
          }
        }
      }
      # Stripe's signature on its messages to /api/stripe/webhook
      env {
        name = "Stripe__WebhookSecret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["stripe-webhook-secret"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "Stripe__PublishableKey"
        value = var.stripe_publishable_key
      }
      # Apple Pay and Google Pay in the apps' card sheets (migration 132), once they're set up
      env {
        name  = "Stripe__ApplePayMerchant"
        value = var.stripe_apple_pay_merchant
      }
      env {
        name  = "Stripe__GooglePay"
        value = var.stripe_google_pay
      }
      # the mobile check (Twilio Verify) and emails sent straight away (Resend)
      env {
        name  = "Twilio__AccountSid"
        value = var.twilio_account_sid
      }
      env {
        name  = "Twilio__VerifySid"
        value = var.twilio_verify_sid
      }
      # log-in codes by WhatsApp too, through that Verify service's WhatsApp sender (README step 18)
      env {
        name  = "Twilio__WhatsApp"
        value = tostring(var.twilio_whatsapp)
      }
      # a business's own online shop (README step 19): our Shopify app, and the key shops' tokens are sealed with
      env {
        name  = "Shops__ShopifyClientId"
        value = var.shopify_client_id
      }
      env {
        name = "Shops__ShopifyClientSecret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["shopify-client-secret"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "Shops__TokenKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["shop-token-key"].secret_id
            version = "latest"
          }
        }
      }
      # Book a courier (README step 26): who we book them through, its practice mode, and its key
      env {
        name  = "Couriers__Supplier"
        value = var.courier_supplier
      }
      env {
        name  = "Couriers__Demo"
        value = tostring(var.courier_demo)
      }
      env {
        name = "Couriers__ApiKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["courier-api-key"].secret_id
            version = "latest"
          }
        }
      }
      # texts from the outbox (staff alerts only)
      env {
        name  = "Twilio__MessagingServiceSid"
        value = var.twilio_messaging_service_sid
      }
      env {
        name  = "Twilio__From"
        value = var.sms_from
      }
      # on-call texts, from a number whoever's texted can reply to (POST /api/oncall/reply)
      env {
        name  = "Twilio__OnCallFrom"
        value = var.oncall_sms_from
      }
      env {
        name = "Twilio__AuthToken"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["twilio-auth-token"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "Resend__ApiKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["resend-api-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "Email__From"
        value = var.email_from
      }
      # the outside watcher (GitHub, README.md step 14): it checks in at /api/watcher with this, and gets the rota
      env {
        name = "Watch__Secret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["watch-secret"].secret_id
            version = "latest"
          }
        }
      }
      # Google Cloud's alarms, and the fingerprint of the key that's only there to be found (watched.tf)
      env {
        name = "Alarms__Secret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["alarm-secret"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "Alarms__Decoy"
        value = sha256("tbo_${random_password.decoy.result}")
      }
      # the links in emails that work without signing in (manage alerts)
      env {
        name = "Links__Secret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["link-secret"].secret_id
            version = "latest"
          }
        }
      }
      # the clock: Cloud Scheduler's Google-signed token, for this audience and the clock's own service account
      env {
        name  = "Cron__Audience"
        value = local.clock_audience
      }
      env {
        name  = "Cron__Invoker"
        value = google_service_account.clock.email
      }
      # the business's details, printed on tax invoices and in emails (Site health fails while one is a placeholder)
      env {
        name  = "Site__LegalName"
        value = var.business_legal_name
      }
      env {
        name  = "Site__Abn"
        value = var.business_abn
      }
      env {
        name  = "Site__Address"
        value = var.business_address
      }
      env {
        name  = "Site__Phone"
        value = var.business_phone
      }
      env {
        name  = "Site__SupportEmail"
        value = var.support_email
      }
      # our own bank account, shown to a member topping up by bank transfer (without a BSB and account, by card only)
      env {
        name  = "Site__BankName"
        value = var.bank_name
      }
      env {
        name  = "Site__BankBsb"
        value = var.bank_bsb
      }
      env {
        name  = "Site__BankAccount"
        value = var.bank_account
      }
      env {
        name  = "Site__BankPayId"
        value = var.bank_payid
      }
      # Site health: who's emailed straight away when the database itself isn't answering (nothing can be queued then)
      env {
        name  = "Health__AlertEmail"
        value = var.health_alert_email
      }
      # Google Search Console (the API signs in as its own service account, added to the property as a user)
      env {
        name  = "Seo__SearchConsoleSite"
        value = var.search_console_site
      }
      # Claude Code's fixes: the repository, and a token for it
      env {
        name  = "GitHub__Repo"
        value = var.github_repo
      }
      env {
        name = "GitHub__Token"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["github-token"].secret_id
            version = "latest"
          }
        }
      }
      # the apps' alerts: the iPhone app's through Apple's push service (its key in Secret Manager), the Android app's
      # through Google's (Firebase Cloud Messaging, signed in as this service's own account)
      env {
        name  = "Apns__KeyId"
        value = var.apns_key_id
      }
      env {
        name  = "Apns__TeamId"
        value = var.apple_team_id
      }
      env {
        name = "Apns__PrivateKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["apns-private-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "Fcm__ProjectId"
        value = var.fcm_project_id != "" ? var.fcm_project_id : var.project_id
      }
      # the search engine (README.md, step 12): "none" keeps search on the database
      env {
        name = "Search__Url"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["search-url"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "Search__ApiKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["search-api-key"].secret_id
            version = "latest"
          }
        }
      }
      # the background blur of 360° spins (README.md, step 20): Cloud Vision, signed in as this service's own account
      env {
        name  = "Vision__On"
        value = var.spin_blur ? "true" : "false"
      }
      # Claude's summary of the week in the weekly briefing
      env {
        name = "Anthropic__ApiKey"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["anthropic-api-key"].secret_id
            version = "latest"
          }
        }
      }
      # requests without it (anything that didn't come through Fastly) are refused
      env {
        name = "Edge__Secret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["edge-secret"].secret_id
            version = "latest"
          }
        }
      }

      # nobody's sent to a new one until it has what's for sale in memory and has answered a few pages of its own
      # (Services/Warmup.cs; twenty seconds at most)
      startup_probe {
        http_get {
          path = "/healthz/ready"
        }
        period_seconds    = 1
        failure_threshold = 60
      }

      liveness_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds = 15
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, template[0].revision, template[0].scaling[0].min_instance_count, traffic, client, client_version]

    # every server there could be, each with all its connections open, still leaves the database room for the clock's
    # own (a dozen) and for our jobs: past this a rush would have servers turned away by the database just when they're
    # needed. An API server's most is Data/DbPools.cs' ReadPool 6 + Pool 8, and one each to follow what's for sale, to look
    # whether the database's answering, to tell the live service what's changed and to close auctions; a live one's is
    # LivePool 2, one that listens and one that looks. While a new version's going up there are two at once: between them never
    # more than that many with people on them (scaling, above), and the fewest there ever are of the one nobody's on
    precondition {
      condition     = (var.api_max_instances + var.api_min_instances) * 18 + (var.live_max_instances + var.live_min_instances) * 4 + 50 <= local.database_connections
      error_message = "Too many servers for the database's connections: lower api_max_instances or live_max_instances, or raise max_connections (database.tf) with a bigger database."
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.api,
    google_secret_manager_secret_version.database_url,
    google_secret_manager_secret_version.database_url_there,
    google_secret_manager_secret_version.edge_secret,
    google_secret_manager_secret_version.link_secret,
    google_secret_manager_secret_version.auth_factor_key,
    google_secret_manager_secret_version.shop_token_key,
    google_secret_manager_secret_version.alarm_secret,
  ]
}

resource "google_cloud_run_v2_service" "web" {
  for_each            = local.cities
  name                = "web"
  location            = each.value.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = true

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }

  scaling {
    min_instance_count = each.key == var.in_charge ? var.web_min_instances : 0
  }

  template {
    service_account = google_service_account.web.email
    # a page that has to be drawn takes a processor to itself for about a thirtieth of a second (tests/load/RESULTS.md): past
    # this many waiting on one server, another is quicker
    max_instance_request_concurrency = 40
    timeout                          = "30s"

    scaling {
      max_instance_count = var.web_max_instances
    }

    containers {
      image = var.web_image

      ports {
        container_port = 8080
      }

      # the website runs as a process for each processor (web/src/server.ts), each with its own memory; they say they're still here
      # every few seconds, so they keep their processors between pages too (web/src/numbers.ts)
      resources {
        limits = {
          cpu    = "2"
          memory = "2Gi"
        }
        cpu_idle          = false
        startup_cpu_boost = true
      }

      # the website renders pages from its own city's API directly (not back through Fastly)
      env {
        name  = "API_ORIGIN"
        value = google_cloud_run_v2_service.api[each.key].uri
      }
      env {
        name  = "PUBLIC_ORIGIN"
        value = "https://${var.domain}"
      }
      env {
        name  = "PHOTO_BASE"
        value = "https://${var.domain}/media"
      }
      # every version's own files, for a page drawn by another one (update.tf)
      env {
        name  = "FILES_BASE"
        value = "https://storage.googleapis.com/${google_storage_bucket.files.name}"
      }
      env {
        name  = "NG_ALLOWED_HOSTS"
        value = "${var.domain},www.${var.domain}"
      }
      env {
        name  = "NG_TRUST_PROXY_HEADERS"
        value = "x-forwarded-host,x-forwarded-proto"
      }
      # the business's details (the footer, contact us, the security policy), the same Terraform values as the API's
      env {
        name  = "LEGAL_NAME"
        value = var.business_legal_name
      }
      env {
        name  = "ABN"
        value = var.business_abn
      }
      env {
        name  = "ADDRESS"
        value = var.business_address
      }
      env {
        name  = "PHONE"
        value = var.business_phone
      }
      env {
        name  = "SUPPORT_EMAIL"
        value = var.support_email
      }
      env {
        name  = "SECURITY_EMAIL"
        value = var.security_email
      }
      # the files that let links to the website open the phone apps (/.well-known/apple-app-site-association and
      # assetlinks.json): the Apple team and the Android app's signing fingerprints, both public
      env {
        name  = "APPLE_TEAM_ID"
        value = var.apple_team_id
      }
      env {
        name  = "ANDROID_CERT_SHA256"
        value = var.android_cert_sha256
      }
      # refuses requests that didn't come through Fastly, and is sent on the website's own calls to the API
      env {
        name = "EDGE_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["edge-secret"].secret_id
            version = "latest"
          }
        }
      }

      startup_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds    = 2
        failure_threshold = 30
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, template[0].revision, template[0].scaling[0].min_instance_count, traffic, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.web, google_secret_manager_secret_version.edge_secret]
}

# Fastly reaches them all over the internet, so they take requests from anyone; the edge secret (secrets.tf) is how
# they tell Fastly's requests from the rest.
resource "google_cloud_run_v2_service_iam_member" "public" {
  for_each = merge([
    for city, c in local.cities : {
      for name, service in { api = google_cloud_run_v2_service.api, web = google_cloud_run_v2_service.web, live = google_cloud_run_v2_service.live } :
      "${name}${c.tail}" => { name = service[city].name, region = c.region }
    }
  ]...)
  name     = each.value.name
  location = each.value.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}
