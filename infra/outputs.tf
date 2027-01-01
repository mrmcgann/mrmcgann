output "fastly_dns" {
  description = "Point the site's DNS at Fastly with these (and the certificate challenges below)."
  value       = "CNAME ${var.domain} and www.${var.domain} to the Fastly hostname shown under Domains in Fastly's console"
}

output "certificate_challenges" {
  description = "DNS records Fastly needs to issue the site's certificates."
  value       = fastly_tls_subscription.site.managed_dns_challenges
}

output "api_url" {
  description = "The API on Cloud Run (reached through Fastly at https://<domain>/api)."
  value       = google_cloud_run_v2_service.api["sydney"].uri
}

output "web_url" {
  description = "The website on Cloud Run (reached through Fastly at https://<domain>)."
  value       = google_cloud_run_v2_service.web["sydney"].uri
}

output "live_url" {
  description = "Live prices on Cloud Run (reached through Fastly at https://<domain>/api/live)."
  value       = google_cloud_run_v2_service.live["sydney"].uri
}

output "image_repository" {
  description = "Where CI pushes the images."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.apps["sydney"].repository_id}"
}

output "database_address" {
  description = "The database's private address (reachable only inside the network)."
  value       = google_alloydb_instance.primary.ip_address
}

output "api_service_account" {
  description = "The API's own service account: add it to the Google Search Console property as a user before setting search_console_site."
  value       = google_service_account.api.email
}

output "status_dns" {
  description = "Point the status page's address at Google's load balancer, apart from Fastly (README.md, step 13)."
  value       = "A ${local.status_host} ${google_compute_global_address.status.address}"
}

output "status_notice" {
  description = "Set these as the repository's Actions variables, for the workflow that puts a notice on the status page (empty until github_repo is set)."
  value = var.github_repo == "" ? tomap({}) : tomap({
    STATUS_IDENTITY_PROVIDER = google_iam_workload_identity_pool_provider.github[0].name
    STATUS_SERVICE_ACCOUNT   = google_service_account.status_notice[0].email
    STATUS_BUCKET            = google_storage_bucket.status.name
  })
}

output "ship" {
  description = "Set these as the repository's Actions variables too, for the workflow that hands each new version to the updater (README.md, step 6; empty until github_repo is set). It signs in with STATUS_IDENTITY_PROVIDER above."
  value = var.github_repo == "" ? tomap({}) : tomap({
    SHIP_SERVICE_ACCOUNT = google_service_account.ship[0].email
    SHIP_PROJECT         = var.project_id
    SHIP_REGION          = var.region
    SHIP_REGISTRY        = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.apps["sydney"].repository_id}"
    SHIP_FILES_BUCKET    = google_storage_bucket.files.name
    SHIP_SITE            = "https://${var.domain}"
    # what each image is signed with (signed.tf)
    SHIP_ATTESTOR = google_binary_authorization_attestor.built[0].id
    SHIP_KEY      = data.google_kms_crypto_key_version.images[0].name
  })
}

output "cities" {
  description = "With a backup city, set these as the repository's Actions variables too: which of the two is in charge is read from the bucket, so each new version goes there first, and everyone can be moved from GitHub when there's nothing of ours to press (README.md, \"The backup city\"). It signs in with STATUS_IDENTITY_PROVIDER above."
  value = local.two && var.github_repo != "" ? tomap({
    CITIES                 = local.places
    CITIES_BUCKET          = google_storage_bucket.cities[0].name
    CITIES_SERVICE_ACCOUNT = google_service_account.cities[0].email
  }) : tomap({})
}

output "backup_check_key" {
  description = "Which key the sealed copies are checked with each month (its public half: the private one is in Secret Manager)."
  value       = tls_private_key.backup_check.public_key_fingerprint_sha256
}

output "map_data" {
  description = "Set these as the repository's Actions variables too, for the workflow that makes our own map of Australia (README.md, step 27; empty until github_repo is set). It signs in with STATUS_IDENTITY_PROVIDER above."
  value = var.github_repo == "" ? tomap({}) : tomap({
    MAPS_SERVICE_ACCOUNT = google_service_account.map_data[0].email
    MAPS_BUCKET          = google_storage_bucket.maps.name
  })
}

output "watch" {
  description = "The outside watcher (README.md, step 14): set WATCH_SITE as the repository's Actions variable, and copy watch-secret from Secret Manager into its Actions secret WATCH_SECRET."
  value = {
    WATCH_SITE = "https://${var.domain}"
    secret     = "gcloud secrets versions access latest --secret=watch-secret"
  }
}
