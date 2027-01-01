# The Google Cloud services the platform uses.
resource "google_project_service" "apis" {
  for_each = toset(concat([
    "alloydb.googleapis.com",
    "artifactregistry.googleapis.com",
    # only images we've built and signed can run (signed.tf)
    "binaryauthorization.googleapis.com",
    "bigquery.googleapis.com",
    "cloudkms.googleapis.com",
    "cloudscheduler.googleapis.com",
    "compute.googleapis.com",
    "containeranalysis.googleapis.com",
    # the Android app's alerts: Firebase Cloud Messaging (Firebase is added to this same project)
    "fcm.googleapis.com",
    "iam.googleapis.com",
    # GitHub signing in for the status page's notice (Workload Identity Federation: a short-lived token, never a key)
    "iamcredentials.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "pubsub.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "servicenetworking.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
    # the background blur of 360° spins: Cloud Vision finds what's listed in a spin's pictures (register section 93;
    # the API signs in as its own service account, which needs no role for it)
    "vision.googleapis.com",
  ], var.in_organisation ? ["orgpolicy.googleapis.com"] : []))
  service            = each.value
  disable_on_destroy = false
}
