# The secrets the services read. Terraform makes them; the ones it can make itself (the database's connection, the
# edge secret, the link secret, our own sign-in's code key) it fills in, and the rest (Stripe, Twilio, Resend, the
# sign-in keys, the vault's key) are added once by hand
# (README.md, step 4), so none of those is ever in this repository or in Terraform's state.
locals {
  secrets = merge({
    # the API's database connection, as its own login, its read copies', and the database jobs' as postgres (all made from
    # the cluster). How many connections each server keeps is the API's to say (Data/DbPools.cs; run.tf's precondition)
    "database-url"       = "api"
    "database-reads-url" = "api"
    "database-admin-url" = "jobs"
    # Supabase's database (its session pooler's connection string, with VerifyFull) and its certificate, for the move
    # from Supabase (README.md, "Moving the data across"; "none" until then)
    "supabase-database-url" = "jobs"
    "supabase-database-ca"  = "jobs"
    # Supabase's legacy shared secret, for tokens signed before the project moved to its published signing keys ("none"
    # once it has: the API checks today's tokens against the keys Supabase publishes)
    "jwt-secret" = "api"
    # Supabase's secret key (sb_secret_…): signing members in through /api/auth with each member's own address
    # forwarded, and removing a sign-in when an account is deleted
    "supabase-secret-key" = "api"
    # Fastly adds it to every request it sends on, so the services can refuse traffic that didn't come through Fastly
    "edge-secret" = "both"
    # signs the links in emails that work without signing in (manage alerts, unsubscribe): LINK_SECRET on the website
    "link-secret"           = "api"
    "stripe-secret-key"     = "api"
    "stripe-webhook-secret" = "api"
    "twilio-auth-token"     = "api"
    "resend-api-key"        = "api"
    # Claude Code's fixes from Site health (a fine-grained token for this one repository), and Claude's few sentences
    # on the week in the weekly briefing; "none" leaves either off
    "github-token"      = "api"
    "anthropic-api-key" = "api"
    # the iPhone app's alerts: the key from developer.apple.com > Keys (Apple Push Notifications service), the .p8 file
    # as it comes; "none" until the Apple Developer membership is in place
    "apns-private-key" = "api"
    # the search engine (Elasticsearch or OpenSearch, as the reference site's Search team runs search; README.md, step 12): its
    # address (with a user name and password in it if it signs in that way) and an Elastic Cloud API key; "none" keeps
    # search on the database
    "search-url"     = "api"
    "search-api-key" = "api"
    # our own sign-in (from the data move; README.md, step 4): the key members' tokens are signed with, an EC P-256
    # key in PEM made by hand ("none" until then), and the key its codes are kept with, which Terraform makes
    "auth-signing-key" = "api"
    "auth-factor-key"  = "api"
    # what's most private is sealed with this before the database ever sees it (account numbers, passwords, dates of birth: Security/Vault.cs,
    # migration 183). Made by hand, so a copy of the database, or of Terraform's record of everything, or both, opens none of it. Nobody can log
    # in without it, and the site doesn't start: keep a copy where the backups' own key is (README.md, steps 4 and 29)
    "vault-key" = "api"
    # the outside watcher (GitHub, README.md step 14) checks in with this; Terraform makes it, and it's copied once into
    # the repository's Actions secrets as WATCH_SECRET
    "watch-secret" = "api"
    # Google Cloud's alarms tell the API with this (watched.tf; Terraform makes it), and one that's only there to be found: it opens nothing,
    # and nothing ever reads it
    "alarm-secret" = "api"
    "owner-key"    = "nobody"
    # a business's own online shop (README.md, step 19): our Shopify app's client secret, from Shopify's Partner Dashboard
    # ("none" leaves connecting a Shopify shop off), and the key shops' tokens and keys are sealed with, which Terraform makes
    "shopify-client-secret" = "api"
    "shop-token-key"        = "api"
    # Book a courier (README.md, step 26): the courier company's API key ("none" until there's one)
    "courier-api-key" = "api"
  }, local.city_secrets)
}

resource "google_secret_manager_secret" "all" {
  for_each  = local.secrets
  secret_id = each.key

  replication {
    auto {}
  }

  # one that's destroyed, by mistake or by somebody who shouldn't have, can be had back for a month, and the two that nothing opens without
  # can't be taken away from here at all
  version_destroy_ttl = "2592000s"
  deletion_protection = contains(["vault-key", "auth-factor-key"], each.key)

  depends_on = [google_project_service.apis]
}

# Fastly adds this to every request it passes on; Terraform makes it, so it's never typed or copied by hand
resource "random_password" "edge" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret_version" "edge_secret" {
  secret      = google_secret_manager_secret.all["edge-secret"].id
  secret_data = random_password.edge.result
}

# the links in emails are signed with this; Terraform makes it too
resource "random_password" "links" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret_version" "link_secret" {
  secret      = google_secret_manager_secret.all["link-secret"].id
  secret_data = random_password.links.result
}

# our own sign-in keeps the codes it sends as HMACs, and authenticator apps' keys sealed, with this; Terraform makes it
resource "random_bytes" "auth_factor" {
  length = 32
}

resource "google_secret_manager_secret_version" "auth_factor_key" {
  secret      = google_secret_manager_secret.all["auth-factor-key"].id
  secret_data = random_bytes.auth_factor.base64
}

# the key a connected online shop's tokens and keys are sealed with (AES-256-GCM) before they're kept in the database
resource "random_bytes" "shop_tokens" {
  length = 32
}

resource "google_secret_manager_secret_version" "shop_token_key" {
  secret      = google_secret_manager_secret.all["shop-token-key"].id
  secret_data = random_bytes.shop_tokens.base64
}

# the outside watcher's secret: GitHub checks in with it every 5 minutes and gets the on-call rota back
resource "random_password" "watch" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret_version" "watch_secret" {
  secret      = google_secret_manager_secret.all["watch-secret"].id
  secret_data = random_password.watch.result
}

resource "google_secret_manager_secret_version" "database_url" {
  secret      = google_secret_manager_secret.all["database-url"].id
  secret_data = "Host=${google_alloydb_instance.primary.ip_address};Username=${google_alloydb_user.api.user_id};Password=${random_password.database_api.result};Database=tyrebiter;SSL Mode=Require"
}

# the same login on the read copies, once there are some (read_pool_nodes): "none" until then, and everything's read from
# the database itself
resource "google_secret_manager_secret_version" "database_reads_url" {
  secret      = google_secret_manager_secret.all["database-reads-url"].id
  secret_data = var.read_pool_nodes > 0 ? "Host=${google_alloydb_instance.reads[0].ip_address};Username=${google_alloydb_user.api.user_id};Password=${random_password.database_api.result};Database=tyrebiter;SSL Mode=Require" : "none"
}

resource "google_secret_manager_secret_version" "database_admin_url" {
  secret      = google_secret_manager_secret.all["database-admin-url"].id
  secret_data = "Host=${google_alloydb_instance.primary.ip_address};Username=postgres;Password=${random_password.database.result};Database=tyrebiter;SSL Mode=Require"
}

resource "google_secret_manager_secret_iam_member" "api" {
  for_each  = { for k, v in local.secrets : k => v if v == "api" || v == "both" }
  secret_id = google_secret_manager_secret.all[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api.email}"
}

resource "google_secret_manager_secret_iam_member" "database" {
  for_each  = { for k, v in local.secrets : k => v if v == "jobs" }
  secret_id = google_secret_manager_secret.all[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.database.email}"
}

resource "google_secret_manager_secret_iam_member" "web" {
  for_each  = { for k, v in local.secrets : k => v if v == "web" || v == "both" }
  secret_id = google_secret_manager_secret.all[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.web.email}"
}
