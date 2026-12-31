# Listing photos and videos (public, served through Fastly) and members' private files (inspection reports,
# transfer papers, uploads waiting for a check): never public, read only through the API.
# A photo a seller removes is gone for the public at once: no old versions anyone could ask for. A mistake can still be
# undone for a week (soft delete keeps it, readable only by staff restoring it).
resource "google_storage_bucket" "media" {
  name                        = "${var.project_id}-media"
  location                    = var.buckets_in_both_cities ? "AU" : upper(var.region)
  uniform_bucket_level_access = true
  public_access_prevention    = "inherited"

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
    retention_duration_seconds = 604800
  }

  depends_on = [google_project_service.apis]
}

# Anyone can read a photo they have the address of, never list the bucket (a draft's photos stay unfound, as on the
# website): legacyObjectReader is storage.objects.get alone, where objectViewer would add storage.objects.list.
resource "google_storage_bucket_iam_member" "media_public" {
  bucket = google_storage_bucket.media.name
  role   = "roles/storage.legacyObjectReader"
  member = "allUsers"
}

resource "google_storage_bucket" "private" {
  name                        = "${var.project_id}-private"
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
    enabled = true
  }

  # uploads nobody finished checking are removed after a week (the clock removes them sooner)
  lifecycle_rule {
    condition {
      age            = 7
      matches_prefix = ["uploads/"]
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.apis]
}
