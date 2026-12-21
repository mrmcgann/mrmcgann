# The status page kept apart from the site (status.<domain>; docs/legal-basis.md section 56), the way status pages are
# kept: a bucket of its own, with copies in Sydney and Melbourne, behind Google's own load balancer and CDN, never Fastly,
# Cloud Run or the database, so members can see what's happening even when Tyrebiter itself is down. The API keeps it up
# to date (status.json within a minute of each change, the page's own files each time it starts: Services/StatusSite.cs);
# staff can put a notice on it from GitHub when the site can't be used at all (.github/workflows/status-notice.yml).
# Point status.<domain> at `terraform output status_dns` (README.md, step 13).
locals {
  status_host = "status.${var.domain}"
}

resource "google_storage_bucket" "status" {
  name                        = "${var.project_id}-status"
  location                    = "AU"
  uniform_bucket_level_access = true
  public_access_prevention    = "inherited"

  # a copy in each of Sydney and Melbourne, so losing a region doesn't take the page with it
  custom_placement_config {
    data_locations = ["AUSTRALIA-SOUTHEAST1", "AUSTRALIA-SOUTHEAST2"]
  }

  # "/" is the page
  website {
    main_page_suffix = "index.html"
  }

  versioning {
    enabled = false
  }

  depends_on = [google_project_service.apis]
}

# Anyone can read the page and its files (never list them).
resource "google_storage_bucket_iam_member" "status_public" {
  bucket = google_storage_bucket.status.name
  role   = "roles/storage.legacyObjectReader"
  member = "allUsers"
}

# The API writes it: the page, status.json, and "null" in notice.json where there's none or to take one down.
resource "google_storage_bucket_iam_member" "status_api" {
  bucket = google_storage_bucket.status.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.api.email}"
}

# Its own address on Google's network (an A record for status.<domain>).
resource "google_compute_global_address" "status" {
  name       = "status-page"
  depends_on = [google_project_service.apis]
}

# Served from Google's CDN: each file says how long it may be kept (status.json 30 seconds, the page 5 minutes, the files
# named by what's in them a year), and what it has is served for up to a day if the bucket can't be reached. The page's
# own rules ride along: only its own files run or style it (no inline scripts or styles), and nothing frames it.
resource "google_compute_backend_bucket" "status" {
  name             = "status-page"
  description      = "The status page kept apart from the site"
  bucket_name      = google_storage_bucket.status.name
  enable_cdn       = true
  compression_mode = "AUTOMATIC"

  cdn_policy {
    cache_mode        = "USE_ORIGIN_HEADERS"
    serve_while_stale = 86400
    negative_caching  = true
    negative_caching_policy {
      code = 404
      ttl  = 30
    }
  }

  custom_response_headers = [
    "Strict-Transport-Security: max-age=31536000",
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  ]
}

resource "google_compute_url_map" "status" {
  name            = "status-page"
  default_service = google_compute_backend_bucket.status.id
}

# Google issues and renews the certificate once status.<domain> points at the address above.
resource "google_compute_managed_ssl_certificate" "status" {
  name = "status-page"

  managed {
    domains = [local.status_host]
  }
}

resource "google_compute_ssl_policy" "status" {
  name            = "status-page"
  profile         = "MODERN"
  min_tls_version = "TLS_1_2"
}

resource "google_compute_target_https_proxy" "status" {
  name             = "status-page"
  url_map          = google_compute_url_map.status.id
  ssl_certificates = [google_compute_managed_ssl_certificate.status.id]
  ssl_policy       = google_compute_ssl_policy.status.id
}

resource "google_compute_global_forwarding_rule" "status_https" {
  name                  = "status-page-https"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.status.address
  port_range            = "443"
  target                = google_compute_target_https_proxy.status.id
}

# http:// goes to https://
resource "google_compute_url_map" "status_redirect" {
  name = "status-page-redirect"

  default_url_redirect {
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }
}

resource "google_compute_target_http_proxy" "status_redirect" {
  name    = "status-page-redirect"
  url_map = google_compute_url_map.status_redirect.id
}

resource "google_compute_global_forwarding_rule" "status_http" {
  name                  = "status-page-http"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.status.address
  port_range            = "80"
  target                = google_compute_target_http_proxy.status_redirect.id
}

# Staff's notice from GitHub (.github/workflows/status-notice.yml), for when the site can't be used at all: that workflow,
# run from the main branch, signs in as a service account of its own (Workload Identity Federation: no key is kept
# anywhere), which can write the status page's bucket and nothing else. With github_repo set.
resource "google_iam_workload_identity_pool" "github" {
  count                     = var.github_repo == "" ? 0 : 1
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"
  description               = "Workflows of ${var.github_repo}, from its main branch"
  depends_on                = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  count                              = var.github_repo == "" ? 0 : 1
  workload_identity_pool_id          = google_iam_workload_identity_pool.github[0].workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub"
  attribute_mapping = {
    "google.subject"         = "assertion.sub"
    "attribute.repository"   = "assertion.repository"
    "attribute.workflow_ref" = "assertion.workflow_ref"
  }
  # this repository's runs only, from its main branch
  attribute_condition = "assertion.repository == '${var.github_repo}' && assertion.ref == 'refs/heads/main'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "status_notice" {
  count        = var.github_repo == "" ? 0 : 1
  account_id   = "tyrebiter-status-notice"
  display_name = "Status page notices (GitHub)"
}

# only the notice workflow, from main, can act as it
resource "google_service_account_iam_member" "status_notice" {
  count              = var.github_repo == "" ? 0 : 1
  service_account_id = google_service_account.status_notice[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/attribute.workflow_ref/${var.github_repo}/.github/workflows/status-notice.yml@refs/heads/main"
}

resource "google_storage_bucket_iam_member" "status_notice" {
  count  = var.github_repo == "" ? 0 : 1
  bucket = google_storage_bucket.status.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.status_notice[0].email}"
}
