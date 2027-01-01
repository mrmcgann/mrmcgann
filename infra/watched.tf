# Who did what in Google Cloud itself, kept where nobody can take it back, and told to whoever's on call as it happens (CLAUDE.md, "Security").
# The website and the API can be as careful as they like: somebody with a log-in to the cloud they run in could read every secret, open the
# database or put something of their own up. So each thing of that kind that's ever done by anybody but the service whose work it is, is an
# alarm: an email, and a text to whoever's on call (the API's Security/Alarms.cs). When it was one of us (a Terraform apply sets some off),
# whoever did it says so on Admin → Alarms.
locals {
  # whose work it is, each by an account of its own; anybody else doing it did it by hand
  reads_secrets = compact([
    google_service_account.api.email, google_service_account.web.email, google_service_account.database.email, google_service_account.update.email,
    google_service_account.backup.email, one(google_service_account.city[*].email),
  ])
  changes_services  = compact([google_service_account.update.email, one(google_service_account.city[*].email)])
  changes_databases = compact([google_service_account.backup.email, one(google_service_account.city[*].email)])
  signs_images      = compact([one(google_service_account.ship[*].email)])

  nobody = "nobody@example.invalid"
  not_by = { for k, v in { reads_secrets = local.reads_secrets, changes_services = local.changes_services, changes_databases = local.changes_databases, signs_images = local.signs_images } :
    k => "NOT protoPayload.authenticationInfo.principalEmail=(${join(" OR ", [for e in concat(v, [local.nobody]) : "\"${e}\""])})"
  }

  # what each is called on the page and in the text, how it's told from everything else, and what to do
  alarms = {
    secret-read = {
      title = "A secret was read by somebody who isn't one of our services"
      what  = "Nobody reads them by hand. If you don't know who it was, change that secret now, then the log-in that read it."
      when  = <<-EOT
        protoPayload.serviceName="secretmanager.googleapis.com"
        protoPayload.methodName:"AccessSecretVersion"
        ${local.not_by.reads_secrets}
      EOT
    }
    decoy-read = {
      title = "The secret that isn't one was read"
      what  = "Nothing of ours ever reads owner-key: it's there to be found. Somebody's going through our secrets. Treat every one of them as read."
      when  = <<-EOT
        protoPayload.serviceName="secretmanager.googleapis.com"
        protoPayload.methodName:"AccessSecretVersion"
        protoPayload.resourceName:"/secrets/owner-key/"
      EOT
    }
    access-changed = {
      title = "Who may do what in Google Cloud was changed"
      what  = "Look at who was given what (IAM, in Google Cloud). If it wasn't one of us, take it back first and ask afterwards."
      when  = <<-EOT
        logName:"cloudaudit.googleapis.com%2Factivity"
        protoPayload.methodName=~"(?i)(set_?iam_?(policy|permissions)|set_?org_?policy)$"
      EOT
    }
    key-made = {
      title = "A key was made for one of our services' accounts"
      what  = "We never make one: a key works from anywhere, for as long as it's there. Delete it, then find out who made it."
      when  = <<-EOT
        logName:"cloudaudit.googleapis.com%2Factivity"
        protoPayload.methodName=~"(Create|Upload|Enable)ServiceAccountKey$"
      EOT
    }
    database-opened = {
      title = "Somebody opened the database by hand"
      what  = "Only our own jobs open it as its owner. Everything that was asked in it is in the audit logs."
      when  = <<-EOT
        resource.type="alloydb.googleapis.com/Instance"
        textPayload:"connection authorized"
        textPayload=~"user=(postgres|[^ ]+@)"
        NOT textPayload:"application_name=tyrebiter-"
      EOT
    }
    database-changed = {
      title = "The database itself, one of its log-ins or its backups was changed by hand"
      what  = "See what was done and by whom. Backups that were deleted can be had back for a while, and a sealed copy is kept with another company."
      when  = <<-EOT
        logName:"cloudaudit.googleapis.com%2Factivity"
        protoPayload.serviceName="alloydb.googleapis.com"
        protoPayload.methodName=~"[.](Create|Update|Delete|Restore|Promote|Switchover|Failover|Inject)"
        ${local.not_by.changes_databases}
      EOT
    }
    backups-touched = {
      title = "What we need to carry on after a disaster was read, changed or deleted by hand"
      what  = "Look at whether the last backups are still there (Admin → Backup city) before anything else."
      when  = <<-EOT
        protoPayload.serviceName="storage.googleapis.com"
        resource.labels.bucket_name=("${var.project_id}-private" OR "${var.project_id}-cities")
        protoPayload.methodName=~"storage[.](objects[.](get|delete|update)|buckets[.](update|delete))"
        NOT protoPayload.authenticationInfo.principalEmail=(${join(" OR ", [for e in concat([google_service_account.api.email], local.reads_secrets) : "\"${e}\""])})
      EOT
    }
    service-changed = {
      title = "The website, the API or one of our jobs was changed by hand"
      what  = "New versions go up by themselves, and only what we've signed can run. If it wasn't one of us, put the version before back (Admin → Updates)."
      when  = <<-EOT
        logName:"cloudaudit.googleapis.com%2Factivity"
        protoPayload.serviceName="run.googleapis.com"
        protoPayload.methodName=~"(Create|Update|Replace|Delete)(Service|Job|Revision)$"
        ${local.not_by.changes_services}
      EOT
    }
    signing-changed = {
      title = "The rules about what may run, or the key that signs it, were changed or used by hand"
      what  = "Somebody who can sign can run anything. Check the policy (Binary Authorization) is as Terraform says, and what's running."
      when  = <<-EOT
        (protoPayload.serviceName="binaryauthorization.googleapis.com" protoPayload.methodName=~"(Create|Update|Delete)")
        OR (protoPayload.serviceName="cloudkms.googleapis.com" protoPayload.methodName=~"(AsymmetricSign|Create|Update|Destroy|Import)" ${local.not_by.signs_images})
        OR (logName:"cloudaudit.googleapis.com" resource.type=("cloud_run_revision" OR "cloud_run_job") "breakglass")
      EOT
    }
    logs-changed = {
      title = "What's kept of who did what was changed"
      what  = "It's what somebody does before they do something worse. What was kept until now can't be taken away: read it."
      when  = <<-EOT
        logName:"cloudaudit.googleapis.com%2Factivity"
        (protoPayload.serviceName="logging.googleapis.com" OR (protoPayload.serviceName="monitoring.googleapis.com" protoPayload.methodName=~"(AlertPolic|NotificationChannel)"))
        protoPayload.methodName=~"(Create|Update|Delete|Undelete)"
      EOT
    }
    network-changed = {
      title = "The network our servers and the database are on was changed"
      what  = "The database can only be reached from inside it. Look for a way in that wasn't there."
      when  = <<-EOT
        logName:"cloudaudit.googleapis.com%2Factivity"
        protoPayload.serviceName="compute.googleapis.com"
        protoPayload.methodName=~"(firewalls|networks|subnetworks|routes|routers|vpnTunnels|vpnGateways|interconnects|instances)[.](insert|patch|update|delete|addPeering|updatePeering|removePeering|start)"
      EOT
    }
  }

  # who's emailed: wherever security problems are reported, and whoever Site health emails
  alarm_emails = distinct(compact([var.security_email != "" ? var.security_email : var.support_email, var.health_alert_email]))
}

# ---- what's written down

# Google always keeps who changed what. These add who looked: at a secret, a key, who may do what, or the database. (Our own services' reading
# is most of what there is, and they say for themselves who asked them.)
resource "google_project_iam_audit_config" "looks" {
  for_each = toset(["secretmanager.googleapis.com", "cloudkms.googleapis.com", "iam.googleapis.com", "alloydb.googleapis.com", "binaryauthorization.googleapis.com"])
  project  = var.project_id
  service  = each.value

  audit_log_config {
    log_type = "ADMIN_READ"
  }
  audit_log_config {
    log_type = "DATA_READ"
  }
  audit_log_config {
    log_type = "DATA_WRITE"
  }

  depends_on = [google_project_service.apis]
}

# and at a file, by anybody but the API, whose work it is (what everybody can read isn't written down by Google)
resource "google_project_iam_audit_config" "files" {
  project = var.project_id
  service = "storage.googleapis.com"

  audit_log_config {
    log_type         = "DATA_READ"
    exempted_members = ["serviceAccount:${google_service_account.api.email}"]
  }
  audit_log_config {
    log_type         = "DATA_WRITE"
    exempted_members = ["serviceAccount:${google_service_account.api.email}"]
  }

  depends_on = [google_project_service.apis]
}

# ---- kept for 400 days, in Australia

# Google keeps who changed what for 400 days by itself, and nobody can turn that off or take it away. This is the same for the rest. Once it's
# locked (lock_for_good, before the launch), not even the project's owner can shorten it or delete what's in it, and it can't be unlocked.
resource "google_logging_project_bucket_config" "kept" {
  project        = var.project_id
  location       = var.region
  bucket_id      = "kept"
  description    = "Who did what, and who looked at what: kept for 400 days"
  retention_days = 400
  locked         = var.lock_for_good

  depends_on = [google_project_service.apis]
}

resource "google_logging_project_sink" "kept" {
  name                   = "kept"
  destination            = "logging.googleapis.com/${google_logging_project_bucket_config.kept.id}"
  filter                 = "logName:\"cloudaudit.googleapis.com\" OR (resource.type=\"alloydb.googleapis.com/Instance\" AND textPayload:\"connection authorized\")"
  unique_writer_identity = true
}

# ---- and told

# (Google tells the API, which texts whoever's on call; Terraform makes the word it says it's Google by)
resource "random_password" "alarms" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret_version" "alarm_secret" {
  secret      = google_secret_manager_secret.all["alarm-secret"].id
  secret_data = random_password.alarms.result
}

resource "google_monitoring_notification_channel" "email" {
  for_each     = toset(local.alarm_emails)
  display_name = "Security: ${each.value}"
  type         = "email"
  labels       = { email_address = each.value }

  depends_on = [google_project_service.apis]
}

resource "google_monitoring_notification_channel" "on_call" {
  display_name = "Security: whoever's on call"
  type         = "webhook_basicauth"
  labels       = { url = "https://${var.domain}/api/alarms/cloud", username = "google-cloud" }

  sensitive_labels {
    password = random_password.alarms.result
  }

  depends_on = [google_project_service.apis]
}

resource "google_monitoring_alert_policy" "alarms" {
  for_each     = local.alarms
  display_name = each.value.title
  combiner     = "OR"
  severity     = "CRITICAL"
  user_labels  = { alarm = each.key }

  conditions {
    display_name = each.value.title
    condition_matched_log {
      filter = each.value.when
    }
  }

  alert_strategy {
    auto_close = "3600s"
    notification_rate_limit {
      period = "300s"
    }
  }

  documentation {
    subject   = each.value.title
    content   = each.value.what
    mime_type = "text/markdown"
  }

  notification_channels = concat([for c in google_monitoring_notification_channel.email : c.id], [google_monitoring_notification_channel.on_call.id])

  # (what's being looked for has to be written down first)
  depends_on = [google_project_iam_audit_config.looks, google_project_iam_audit_config.files]
}

# ---- something to find

# A secret that isn't one: it opens nothing, nothing of ours reads it, and its name is what somebody going through them would read first. Reading
# it is an alarm, and so is trying it on the API, which knows it by its fingerprint.
resource "random_password" "decoy" {
  length  = 43
  special = false
}

resource "google_secret_manager_secret_version" "decoy" {
  secret      = google_secret_manager_secret.all["owner-key"].id
  secret_data = "tbo_${random_password.decoy.result}"
}

# ---- what nobody may do at all

# The accounts Google makes for every project can do nearly anything in it, and nothing of ours uses them
resource "google_project_default_service_accounts" "none" {
  project        = var.project_id
  action         = "DEPRIVILEGE"
  restore_policy = "NONE"

  depends_on = [google_project_service.apis]
}

# Google's own rules for the whole project, which its owner can't get round without the organisation's administrator: no keys for our services'
# accounts, no file with a rule of its own, and no machine anybody can log in to with a key they've brought. Only a project that's in an
# organisation has them (README.md, step 32).
resource "google_org_policy_policy" "strict" {
  for_each = var.in_organisation ? toset([
    "iam.disableServiceAccountKeyCreation", "iam.disableServiceAccountKeyUpload", "iam.automaticIamGrantsForDefaultServiceAccounts",
    "storage.uniformBucketLevelAccess", "compute.requireOsLogin",
  ]) : toset([])
  name   = "projects/${var.project_id}/policies/${each.value}"
  parent = "projects/${var.project_id}"

  spec {
    rules {
      enforce = "TRUE"
    }
  }

  depends_on = [google_project_service.apis]
}
