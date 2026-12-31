# The clock (every minute: closing listings, sending alerts, reminders, the outbox) and the queues behind it.
locals {
  # the audience of the clock's Google-signed tokens, checked by the API (Cron__Audience)
  clock_audience = "tyrebiter-clock"

  # each city's own three (cities.tf), run from wherever Google's scheduler is nearest it: "clock", and "clock-melbourne"
  clocks = merge([
    for city, c in local.cities : {
      for name, path in { clock = "/api/cron/process?lane=prompt", chores = "/api/cron/process?lane=chores", sender = "/api/cron/send" } :
      "${name}${c.tail}" => { city = city, region = c.clock, path = path }
    }
  ]...)
}

resource "google_service_account" "clock" {
  account_id   = "tyrebiter-clock"
  display_name = "Tyrebiter clock"
}

# Three jobs a minute: what people are waiting for (listings that close, sales, reminders), what can wait for them (the
# nightly work, tidying up, the reports), each never held up by the other, and the outbox sender. Paused until they're
# switched over from the website (docs/rebuild-plan.md); every step is safe to run twice at once, so the two clocks can
# overlap. Only the city in charge's go: whatever moves everyone stops one city's and starts the other's, so whether they're paused is never
# Terraform's to say after the first time.
resource "google_cloud_scheduler_job" "clock" {
  for_each         = local.clocks
  name             = each.key
  region           = each.value.region
  schedule         = "* * * * *"
  time_zone        = "Australia/Brisbane"
  paused           = true
  attempt_deadline = "320s"

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.api[each.value.city].uri}${each.value.path}"

    oidc_token {
      service_account_email = google_service_account.clock.email
      audience              = local.clock_audience
    }
  }

  retry_config {
    retry_count = 0
  }

  lifecycle {
    ignore_changes = [paused]
  }

  depends_on = [google_project_service.apis]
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
