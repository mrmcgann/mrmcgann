# The clock (every minute: closing listings, sending alerts, reminders, the outbox) and the queues behind it.
resource "google_service_account" "clock" {
  account_id   = "tyrebiter-clock"
  display_name = "Tyrebiter clock"
}

resource "google_cloud_scheduler_job" "clock" {
  name      = "clock"
  region    = var.region
  schedule  = "* * * * *"
  time_zone = "Australia/Brisbane"
  # paused until the clock moves into the C# API (docs/rebuild-plan.md, phase 3); the current site runs it until then
  paused = true

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.api.uri}/api/cron/process"

    oidc_token {
      service_account_email = google_service_account.clock.email
      audience              = google_cloud_run_v2_service.api.uri
    }
  }

  retry_config {
    retry_count = 0
  }

  depends_on = [google_project_service.apis]
}

# Alerts (email, SMS, push) and listing events go through queues, so a rush never slows bidding down.
resource "google_pubsub_topic" "all" {
  for_each                   = toset(["outbox", "lot-events"])
  name                       = each.value
  message_retention_duration = "86400s"
  depends_on                 = [google_project_service.apis]
}

# The numbers (traffic, sales, insights) for reporting, kept apart from the live database.
resource "google_bigquery_dataset" "insights" {
  dataset_id  = "insights"
  location    = var.region
  description = "Tyrebiter's reporting data: daily metrics, traffic and sales, copied from the database."
  depends_on  = [google_project_service.apis]
}
