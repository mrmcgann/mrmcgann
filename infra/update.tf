# How a new version goes up without anyone noticing, and puts itself back if it's any worse (register section 131; CLAUDE.md, "Safe
# updates"; api/src/Tyrebiter.Api/Updates). GitHub builds each version once everything's passed on it, puts its images and the website's
# files here, and starts the job "update" (.github/workflows/ship.yml), which does the rest from outside everything it changes: the
# database's own job first, then each service's new version beside the one before, a few people sent to it, then more, then everyone.
# From the first time it runs, which version has people on it is its business, never Terraform's (the services ignore `traffic`).

# Every version's scripts, styles and lettering, by names that say what's in them, kept for good: a page that's been open since yesterday
# still finds its own, and while two versions are up a page finds its files whichever server it asks (web/src/server.ts, FILES_BASE). Never
# cleaned up by age: a file that hasn't changed for a year is in today's version too. (Five megabytes a version: cents a year.)
resource "google_storage_bucket" "files" {
  name                        = "${var.project_id}-site-files"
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

  # Nobody can change or delete one once it's there, whatever they're allowed to do here: every browser would run what it was changed to. An
  # owner could take this rule off until it's locked (lock_for_good, before the launch); then nobody can.
  retention_policy {
    is_locked        = var.lock_for_good
    retention_period = 3 * 365 * 24 * 60 * 60
  }

  versioning {
    enabled = false
  }

  depends_on = [google_project_service.apis]
}

# they're what every browser's given anyway: read by address, never listed (as the photos are: storage.tf)
resource "google_storage_bucket_iam_member" "files_public" {
  bucket = google_storage_bucket.files.name
  role   = "roles/storage.legacyObjectReader"
  member = "allUsers"
}

# ---- the updater

resource "google_service_account" "update" {
  account_id   = "tyrebiter-update"
  display_name = "Tyrebiter updater"
}

# Cloud Run's services and jobs (their images, and who's sent to which version), what Google counts of what each answered, and the database
resource "google_project_iam_member" "update" {
  for_each = toset(["roles/run.developer", "roles/monitoring.viewer", "roles/alloydb.client"])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.update.email}"
}

# a new version of a service runs as that service's own account, so whoever puts it up has to be allowed to say so
resource "google_service_account_iam_member" "update_acts_as" {
  for_each = {
    api      = google_service_account.api.name
    live     = google_service_account.live.name
    web      = google_service_account.web.name
    database = google_service_account.database.name
    update   = google_service_account.update.name
  }
  service_account_id = each.value
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.update.email}"
}

resource "google_artifact_registry_repository_iam_member" "update" {
  for_each   = local.cities
  repository = google_artifact_registry_repository.apps[each.key].name
  location   = google_artifact_registry_repository.apps[each.key].location
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.update.email}"
}

# where it writes down how it's going (the API's own login, which reaches nothing but the functions made for it), and what lets it try a
# version at its own address before anyone's sent there
resource "google_secret_manager_secret_iam_member" "update" {
  for_each  = toset(concat(["edge-secret"], [for c in local.cities : "database-url${c.tail}"]))
  secret_id = google_secret_manager_secret.all[each.value].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.update.email}"
}

# (one in each city: whichever's in charge has its version put up there, and the other's put on the same one straight after)
resource "google_cloud_run_v2_job" "update" {
  for_each = local.cities
  name     = "update"
  location = each.value.region

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }

  template {
    task_count = 1

    template {
      service_account = google_service_account.update.email
      # never again by itself: where it's up to is written down, and the clock starts another when one's stopped half way
      max_retries = 0
      # about an hour, or two when hardly anyone's on
      timeout = "14400s"

      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.main.id
          subnetwork = google_compute_subnetwork.run[each.key].id
        }
      }

      containers {
        image = var.api_image
        args  = ["update", "go"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        env {
          name  = "Update__Project"
          value = var.project_id
        }
        env {
          name  = "Update__Region"
          value = each.value.region
        }
        env {
          name  = "Update__SiteUrl"
          value = "https://${var.domain}"
        }
        dynamic "env" {
          for_each = local.city_env[each.key]
          content {
            name  = env.key
            value = env.value
          }
        }
        env {
          name = "ConnectionStrings__Database"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.all["database-url${each.value.tail}"].secret_id
              version = "latest"
            }
          }
        }
        env {
          name = "Edge__Secret"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.all["edge-secret"].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  # each version it puts up looks after the next one, so it moves itself on once that's done
  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.update, google_secret_manager_secret_version.database_url, google_secret_manager_secret_version.database_url_there, google_secret_manager_secret_version.edge_secret]
}

# the API starts it: when it's time for one that's waiting, when one has stopped half way, and when our team says so (Admin > Updates)
resource "google_cloud_run_v2_job_iam_member" "update_api" {
  for_each = local.cities
  name     = google_cloud_run_v2_job.update[each.key].name
  location = each.value.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.api.email}"
}

# ---- GitHub, handing each version over

# The workflow ship.yml, run from the main branch, signs in as an account of its own (Workload Identity Federation: no key is kept anywhere;
# the pool's in status.tf). It can put an image up, put the website's files up (never change one that's there) and start the updater, and
# nothing else. With github_repo set.
resource "google_service_account" "ship" {
  count        = var.github_repo == "" ? 0 : 1
  account_id   = "tyrebiter-ship"
  display_name = "New versions (GitHub)"
}

resource "google_service_account_iam_member" "ship" {
  count              = var.github_repo == "" ? 0 : 1
  service_account_id = google_service_account.ship[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/attribute.workflow_ref/${var.github_repo}/.github/workflows/ship.yml@refs/heads/main"
}

resource "google_artifact_registry_repository_iam_member" "ship" {
  for_each   = var.github_repo == "" ? {} : local.cities
  repository = google_artifact_registry_repository.apps[each.key].name
  location   = google_artifact_registry_repository.apps[each.key].location
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.ship[0].email}"
}

resource "google_storage_bucket_iam_member" "ship" {
  count  = var.github_repo == "" ? 0 : 1
  bucket = google_storage_bucket.files.name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.ship[0].email}"
}

resource "google_cloud_run_v2_job_iam_member" "ship" {
  for_each = var.github_repo == "" ? {} : merge([
    for city, c in local.cities : { for role in ["roles/run.jobsExecutorWithOverrides", "roles/run.viewer"] : "${role}${c.tail}" => { city = city, region = c.region, role = role } }
  ]...)
  name     = google_cloud_run_v2_job.update[each.value.city].name
  location = each.value.region
  role     = each.value.role
  member   = "serviceAccount:${google_service_account.ship[0].email}"
}

# which city's in charge, so each version goes there first
resource "google_storage_bucket_iam_member" "ship_cities" {
  count  = var.github_repo != "" && local.two ? 1 : 0
  bucket = google_storage_bucket.cities[0].name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.ship[0].email}"
}
