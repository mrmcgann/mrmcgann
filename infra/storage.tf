# Listing photos and videos (public, served through Fastly) and members' private files (inspection reports,
# transfer papers, uploads waiting for a check): never public, read only through the API.
# A photo a seller removes is gone for the public at once: no old versions anyone could ask for. A mistake can still be
# undone for a week (soft delete keeps it, readable only by staff restoring it).
resource "google_storage_bucket" "media" {
  name                        = "${var.project_id}-media"
  location                    = upper(var.region)
  uniform_bucket_level_access = true
  public_access_prevention    = "inherited"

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
  location                    = upper(var.region)
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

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
