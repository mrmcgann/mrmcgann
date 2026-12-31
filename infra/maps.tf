# Our own map of Australia (README.md, step 27; api/src/Tyrebiter.Api/Maps): one file of about 2.2 GB, made from
# OpenStreetMap's data each quarter by .github/workflows/map-data.yml, which the API reads a few kilobytes at a time to draw
# the map on a business's page and its listings. Private: nobody but the API reads it, and what people see are the pictures
# the API draws. Any map in it can be made again, so nothing deleted is kept.
resource "google_storage_bucket" "maps" {
  name                        = "${var.project_id}-maps"
  location                    = var.buckets_in_both_cities ? "AU" : upper(var.region)
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # a copy in each city (cities.tf): a bucket stays where it's made, so this is chosen before the first apply
  dynamic "custom_placement_config" {
    for_each = var.buckets_in_both_cities ? [1] : []
    content {
      data_locations = [upper(var.region), upper(var.backup_region)]
    }
  }

  versioning {
    enabled = false
  }

  soft_delete_policy {
    retention_duration_seconds = 0
  }

  depends_on = [google_project_service.apis]
}

# the API reads it (and can tell a map that isn't there yet from one it may not read, which takes listing it)
resource "google_storage_bucket_iam_member" "maps_api" {
  bucket = google_storage_bucket.maps.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.api.email}"
}

# The workflow that makes each map, signed in from GitHub's main branch the way the status page's notices are (status.tf:
# no key is kept anywhere): it can use this bucket and nothing else. With github_repo set.
resource "google_service_account" "map_data" {
  count        = var.github_repo == "" ? 0 : 1
  account_id   = "tyrebiter-map-data"
  display_name = "Map data (GitHub)"
}

# only that workflow, from main, can act as it
resource "google_service_account_iam_member" "map_data" {
  count              = var.github_repo == "" ? 0 : 1
  service_account_id = google_service_account.map_data[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/attribute.workflow_ref/${var.github_repo}/.github/workflows/map-data.yml@refs/heads/main"
}

resource "google_storage_bucket_iam_member" "map_data" {
  count  = var.github_repo == "" ? 0 : 1
  bucket = google_storage_bucket.maps.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.map_data[0].email}"
}
