# Where CI puts the API's and website's images. Old ones are cleaned up; the last 20 of each are kept for rollbacks.
resource "google_artifact_registry_repository" "apps" {
  repository_id = "tyrebiter"
  location      = var.region
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 20
    }
  }

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      older_than = "2592000s"
    }
  }

  depends_on = [google_project_service.apis]
}
