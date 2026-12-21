# The Google Cloud services the platform uses.
resource "google_project_service" "apis" {
  for_each = toset([
    "alloydb.googleapis.com",
    "artifactregistry.googleapis.com",
    "bigquery.googleapis.com",
    "cloudscheduler.googleapis.com",
    "compute.googleapis.com",
    # the Android app's alerts: Firebase Cloud Messaging (Firebase is added to this same project)
    "fcm.googleapis.com",
    "iam.googleapis.com",
    # GitHub signing in for the status page's notice (Workload Identity Federation: a short-lived token, never a key)
    "iamcredentials.googleapis.com",
    "pubsub.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "servicenetworking.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])
  service            = each.value
  disable_on_destroy = false
}
