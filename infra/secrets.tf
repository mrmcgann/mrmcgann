# The secrets the services read. Terraform makes them; the ones it can make itself (the database's connection, the
# edge secret) it fills in, and the rest (Stripe, Twilio, Resend, the sign-in key) are added once by hand
# (README.md, step 4), so none of those is ever in this repository or in Terraform's state.
locals {
  secrets = {
    # the API's database connection (made from the cluster below; its value is the one secret Terraform writes)
    "database-url" = "api"
    # signs and checks members' sign-in tokens
    "jwt-secret" = "api"
    # Fastly adds it to every request it sends on, so the services can refuse traffic that didn't come through Fastly
    "edge-secret"           = "both"
    "stripe-secret-key"     = "api"
    "stripe-webhook-secret" = "api"
    "twilio-auth-token"     = "api"
    "resend-api-key"        = "api"
  }
}

resource "google_secret_manager_secret" "all" {
  for_each  = local.secrets
  secret_id = each.key

  replication {
    auto {}
  }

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

resource "google_secret_manager_secret_version" "database_url" {
  secret      = google_secret_manager_secret.all["database-url"].id
  secret_data = "Host=${google_alloydb_instance.primary.ip_address};Username=postgres;Password=${random_password.database.result};Database=postgres;SSL Mode=Require;Maximum Pool Size=50"
}

resource "google_secret_manager_secret_iam_member" "api" {
  for_each  = { for k, v in local.secrets : k => v if v == "api" || v == "both" }
  secret_id = google_secret_manager_secret.all[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api.email}"
}

resource "google_secret_manager_secret_iam_member" "web" {
  for_each  = { for k, v in local.secrets : k => v if v == "web" || v == "both" }
  secret_id = google_secret_manager_secret.all[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.web.email}"
}
