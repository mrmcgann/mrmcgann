# The clock (every minute: closing listings, sending alerts, reminders, the outbox) and the queues behind it.
locals {
  # the audience of the clock's Google-signed tokens, checked by the API (Cron__Audience)
  clock_audience = "tyrebiter-clock"
}

resource "google_service_account" "clock" {
  account_id   = "tyrebiter-clock"
  display_name = "Tyrebiter clock"
}

# Three jobs a minute: what people are waiting for (listings that close, sales, reminders), what can wait for them (the
# nightly work, tidying up, the reports), each never held up by the other, and the outbox sender. Paused until they're
# switched over from the website (docs/rebuild-plan.md); every step is safe to run twice at once, so the two clocks can
# overlap.
resource "google_cloud_scheduler_job" "clock" {
  for_each         = { clock = "/api/cron/process?lane=prompt", chores = "/api/cron/process?lane=chores", sender = "/api/cron/send" }
  name             = each.key
  region           = var.region
  schedule         = "* * * * *"
  time_zone        = "Australia/Brisbane"
  paused           = true
  attempt_deadline = "320s"

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.api.uri}${each.value}"

    oidc_token {
      service_account_email = google_service_account.clock.email
      audience              = local.clock_audience
    }
  }

  retry_config {
    retry_count = 0
  }

  depends_on = [google_project_service.apis]
}

# the clock was one job before the sender joined it
moved {
  from = google_cloud_scheduler_job.clock
  to   = google_cloud_scheduler_job.clock["clock"]
}

# Queues for what's sent on elsewhere (the numbers below). Alerts wait in the database's own outbox, and live prices come from the
# database itself (live.tf), so neither goes through these.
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
