# The backup city (register section 132; CLAUDE.md, "The backup city"; api/src/Tyrebiter.Api/Cities): a second Tyrebiter in Melbourne,
# asleep, that everyone can be moved to if Sydney goes down, and back again; and the database's backups, kept where neither city, nor Google,
# can take them with it, and put back every month to see that they can be (api/src/Tyrebiter.Api/Backups).
#
# With var.backup_city "off" there's only Sydney, and only the backups are here. With "copies" or "standby", each service and job in run.tf,
# live.tf, database.tf and update.tf is in both cities (for_each = local.cities), and what's here ties the two together:
#   - a copy of the database in Melbourne ("standby"), or a backup of it taken there every night ("copies")
#   - a bucket kept in both at once, which says which of them is in charge
#   - the edge's own list of which city people are sent to (fastly.tf), changed with one call
#   - the jobs "city" and "backup", in each city, since the other may not be there
# Nothing here ever decides to move anyone: a person does (Admin > Backup city, or GitHub's workflow when there's nothing of ours to press).
locals {
  two     = var.backup_city != "off"
  standby = var.backup_city == "standby"
  # everything sealed and sent to another company, once there's one to send it to and a key of a person's to lock it with
  sealed = var.backup_store.url != "" && var.backup_store.bucket != "" && var.backup_store.key_id != "" && var.backup_owner_key != ""

  # Melbourne's part of the network, and an address in it that Google never gives to anything: where its servers look for a database when
  # there isn't one there (they start, answer that they can't, and go back to sleep)
  backup_subnet = "10.20.0.0/20"
  nowhere       = cidrhost(local.backup_subnet, -2)

  # each city: where it is, what its own things have after their names, its part of the network, and where its clock's run from
  cities = merge(
    { sydney = { region = var.region, tail = "", subnet = "10.10.0.0/20", clock = var.region } },
    local.two ? { melbourne = { region = var.backup_region, tail = "-melbourne", subnet = local.backup_subnet, clock = var.backup_clock_region } } : {}
  )
  # (Sydney first: which one's in charge until anything's said so)
  in_order = [for city in ["sydney", "melbourne"] : city if contains(keys(local.cities), city)]
  places   = join(",", [for city in local.in_order : "${city}=${local.cities[city].region}"])

  # what's told to a server, and to every job (api/src/Tyrebiter.Api/Cities/CityOptions.cs). With only the one city nobody's told which it's in,
  # and everything's as if none of this were here
  city_env = {
    for city, c in local.cities : city => merge({
      City__Project  = var.project_id
      City__Places   = local.places
      City__Sealed   = tostring(local.sealed)
      City__Restores = "true"
      }, local.two ? {
      City__Here    = city
      City__Bucket  = google_storage_bucket.cities[0].name
      City__Copies  = "true"
      City__Standby = tostring(local.standby)
    } : {})
  }
  # and to the two jobs that change things
  city_job_env = {
    for city, c in local.cities : city => merge(local.city_env[city], {
      City__Network        = google_compute_network.main.id
      City__Clocks         = join(",", [for x in local.in_order : "${x}=${local.cities[x].clock}"])
      City__Processors     = tostring(var.database_cpus)
      City__CopyProcessors = tostring(var.backup_cpus)
      City__Connections    = tostring(local.database_connections)
      City__Servers        = "api=${var.api_min_instances},live=${var.live_min_instances},web=${var.web_min_instances}"
      City__SiteUrl        = "https://${var.domain}"
    })
  }

  # the secrets there are besides, and whose each is (secrets.tf)
  city_secrets = merge({
    # the other company's key for the sealed copies ("none" until there is one), and the private half of the key we check them with
    "backup-store-secret" = "backup"
    "backup-check-key"    = "backup"
    }, local.two ? {
    "database-url-melbourne"       = "api"
    "database-reads-url-melbourne" = "api"
    "database-admin-url-melbourne" = "jobs"
    # Fastly's token for changing which city people are sent to (README.md: one that can change this one service and nothing else)
    "edge-token" = "city"
  } : {})
}

# ---- which one's in charge, kept outside both

# A few hundred bytes, in Sydney and Melbourne at once: whoever changes it says which copy they're changing, so it's never two things
# (Cities/CityStore.cs). Every server reads it every few seconds.
resource "google_storage_bucket" "cities" {
  count                       = local.two ? 1 : 0
  name                        = "${var.project_id}-cities"
  location                    = "AU"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  custom_placement_config {
    data_locations = [upper(var.region), upper(var.backup_region)]
  }

  # what it said before, for a month
  versioning {
    enabled = true
  }
  lifecycle_rule {
    condition {
      days_since_noncurrent_time = 30
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_storage_bucket_iam_member" "cities_read" {
  for_each = local.two ? { api = google_service_account.api.email, update = google_service_account.update.email, backup = google_service_account.backup.email } : {}
  bucket   = google_storage_bucket.cities[0].name
  role     = "roles/storage.objectViewer"
  member   = "serviceAccount:${each.value}"
}

resource "google_storage_bucket_iam_member" "cities_write" {
  count  = local.two ? 1 : 0
  bucket = google_storage_bucket.cities[0].name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.city[0].email}"
}

# ---- a copy of the database, kept ready

# Everything done in Sydney is sent across as it's done, and it can be read but not changed until it's told to take over. The size of its
# machine and whether it has another beside it are changed as it takes over and goes back, and so is which of the two is the copy: none of
# that's Terraform's once they're made.
resource "google_alloydb_cluster" "melbourne" {
  count            = local.standby ? 1 : 0
  cluster_id       = "tyrebiter"
  location         = var.backup_region
  database_version = "POSTGRES_16"
  cluster_type     = "SECONDARY"

  network_config {
    network = google_compute_network.main.id
  }

  secondary_config {
    primary_cluster_name = google_alloydb_cluster.main.name
  }

  # (a copy can't keep any of its own: it's given them as it takes over)
  continuous_backup_config {
    enabled = false
  }

  deletion_protection = true

  lifecycle {
    ignore_changes = [cluster_type, secondary_config, continuous_backup_config, automated_backup_policy]
  }

  depends_on = [google_alloydb_instance.primary, google_service_networking_connection.services]
}

resource "google_alloydb_instance" "melbourne" {
  count             = local.standby ? 1 : 0
  cluster           = google_alloydb_cluster.melbourne[0].name
  instance_id       = "primary"
  instance_type     = google_alloydb_cluster.melbourne[0].cluster_type
  availability_type = "ZONAL"

  machine_config {
    cpu_count = var.backup_cpus
  }

  database_flags = local.database_flags

  lifecycle {
    ignore_changes = [instance_type, availability_type, machine_config]
  }
}

# Where Melbourne's servers and jobs find their database: the same logins, since a copy has the same ones. The job "city" adds a version of its
# own whenever it makes another (a new copy, or a backup put back), and each server reads the newest as it starts.
resource "google_secret_manager_secret_version" "database_url_there" {
  for_each = local.two ? {
    "database-url-melbourne"       = { user = google_alloydb_user.api.user_id, password = random_password.database_api.result }
    "database-admin-url-melbourne" = { user = "postgres", password = random_password.database.result }
  } : {}
  secret      = google_secret_manager_secret.all[each.key].id
  secret_data = "Host=${local.standby ? google_alloydb_instance.melbourne[0].ip_address : local.nowhere};Username=${each.value.user};Password=${each.value.password};Database=tyrebiter;SSL Mode=Require"
}

# (none of its own to read from: everything's asked of the database itself)
resource "google_secret_manager_secret_version" "database_reads_url_there" {
  count       = local.two ? 1 : 0
  secret      = google_secret_manager_secret.all["database-reads-url-melbourne"].id
  secret_data = "none"
}

# ---- the job that looks after both, and moves everyone

resource "google_service_account" "city" {
  count        = local.two ? 1 : 0
  account_id   = "tyrebiter-city"
  display_name = "Tyrebiter backup city"
}

# Each city's database (which is the copy, how big it is, its backups), servers and clock, and the images they run
resource "google_project_iam_member" "city" {
  for_each = local.two ? toset(["roles/alloydb.admin", "roles/compute.networkViewer", "roles/run.developer", "roles/cloudscheduler.admin", "roles/artifactregistry.reader"]) : toset([])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.city[0].email}"
}

# a service, job or clock that's changed runs as its own account, so whoever changes it has to be allowed to say so
resource "google_service_account_iam_member" "city_acts_as" {
  for_each = local.two ? {
    api      = google_service_account.api.name
    live     = google_service_account.live.name
    web      = google_service_account.web.name
    database = google_service_account.database.name
    update   = google_service_account.update.name
    backup   = google_service_account.backup.name
    clock    = google_service_account.clock.name
    city     = google_service_account.city[0].name
  } : {}
  service_account_id = each.value
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.city[0].email}"
}

# where each database is, which it changes when it makes another; and what it needs to look at the servers and to send people elsewhere
resource "google_secret_manager_secret_iam_member" "city" {
  for_each = local.two ? merge(
    { for x in ["edge-secret", "edge-token", "database-url", "database-admin-url", "database-url-melbourne", "database-admin-url-melbourne"] : "${x}/read" => { secret = x, role = "roles/secretmanager.secretAccessor" } },
    { for x in ["database-url", "database-admin-url", "database-url-melbourne", "database-admin-url-melbourne"] : "${x}/add" => { secret = x, role = "roles/secretmanager.secretVersionAdder" } }
  ) : {}
  secret_id = google_secret_manager_secret.all[each.value.secret].id
  role      = each.value.role
  member    = "serviceAccount:${google_service_account.city[0].email}"
}

resource "google_cloud_run_v2_job" "city" {
  for_each = local.two ? local.cities : {}
  name     = "city"
  location = each.value.region

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }

  template {
    task_count = 1

    template {
      service_account = google_service_account.city[0].email
      # one that's stopped half way is started again, and carries on from where it was (Cities/Mover.cs)
      max_retries = 3
      # a move's a matter of minutes; making a new copy, or putting a backup back because there's no copy, can take hours
      timeout = "21600s"

      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.main.id
          subnetwork = google_compute_subnetwork.run[each.key].id
        }
      }

      containers {
        image = var.api_image
        args  = ["city", "check"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        dynamic "env" {
          for_each = merge(local.city_job_env[each.key], {
            City__EdgeService = fastly_service_vcl.site.id
            City__EdgeList    = one([for x in fastly_service_vcl.site.dictionary : x.dictionary_id if x.name == "cities"])
          })
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "env" {
          for_each = {
            City__Databases__sydney    = "database-url"
            City__Databases__melbourne = "database-url-melbourne"
            City__EdgeToken            = "edge-token"
            Edge__Secret               = "edge-secret"
          }
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.all[env.value].secret_id
                version = "latest"
              }
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.city, google_secret_manager_secret_version.database_url, google_secret_manager_secret_version.database_url_there, google_secret_manager_secret_version.edge_secret]
}

# ---- the job that takes backups, and puts them back

# The key each night's sealed copy is locked to besides the one a person keeps, so one can be opened every month to see that it can be. (The
# person's own key never comes near here.)
resource "tls_private_key" "backup_check" {
  algorithm = "RSA"
  rsa_bits  = 4096
}

resource "google_secret_manager_secret_version" "backup_check_key" {
  secret      = google_secret_manager_secret.all["backup-check-key"].id
  secret_data = tls_private_key.backup_check.private_key_pem
}

resource "google_service_account" "backup" {
  account_id   = "tyrebiter-backup"
  display_name = "Tyrebiter backups"
}

# (what it puts back is a database of its own, looked through and then done away with: it never touches the ones that are used)
resource "google_project_iam_member" "backup" {
  for_each = toset(["roles/alloydb.admin", "roles/compute.networkViewer"])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.backup.email}"
}

resource "google_secret_manager_secret_iam_member" "backup" {
  for_each  = toset(concat(["backup-store-secret", "backup-check-key"], [for c in local.cities : "database-admin-url${c.tail}"]))
  secret_id = google_secret_manager_secret.all[each.value].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.backup.email}"
}

resource "google_cloud_run_v2_job" "backup" {
  for_each = local.cities
  name     = "backup"
  location = each.value.region

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }

  template {
    task_count = 1

    template {
      service_account = google_service_account.backup.email
      # never again by itself: how it went is written down, and the clock sends for another
      max_retries = 0
      timeout     = "21600s"

      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.main.id
          subnetwork = google_compute_subnetwork.run[each.key].id
        }
      }

      containers {
        image = var.api_image
        args  = ["backup", "restored"]

        resources {
          limits = {
            cpu    = "2"
            memory = "1Gi"
          }
        }

        dynamic "env" {
          for_each = merge(local.city_job_env[each.key], {
            Backup__OwnerKey          = var.backup_owner_key
            Backup__CheckKey          = tls_private_key.backup_check.public_key_pem
            Backup__Elsewhere__Url    = var.backup_store.url
            Backup__Elsewhere__Region = var.backup_store.region
            Backup__Elsewhere__Bucket = var.backup_store.bucket
            Backup__Elsewhere__KeyId  = var.backup_store.key_id
          })
          content {
            name  = env.key
            value = env.value
          }
        }

        # (each city's database as the login that owns everything in it: nothing less can read all of it)
        dynamic "env" {
          for_each = merge({ for city, c in local.cities : "City__Databases__${city}" => "database-admin-url${c.tail}" }, {
            Backup__Key               = "backup-check-key"
            Backup__Elsewhere__Secret = "backup-store-secret"
          })
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.all[env.value].secret_id
                version = "latest"
              }
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.backup, google_secret_manager_secret_version.database_admin_url, google_secret_manager_secret_version.database_url_there, google_secret_manager_secret_version.backup_check_key]
}

# ---- who can start them

# the API: when there's something to do (city_due(), migration 179), and when one of our team asks (Admin > Backup city)
resource "google_cloud_run_v2_job_iam_member" "city_api" {
  for_each = local.two ? local.cities : {}
  name     = google_cloud_run_v2_job.city[each.key].name
  location = each.value.region
  role     = "roles/run.jobsExecutorWithOverrides"
  member   = "serviceAccount:${google_service_account.api.email}"
}

resource "google_cloud_run_v2_job_iam_member" "backup_api" {
  for_each = local.cities
  name     = google_cloud_run_v2_job.backup[each.key].name
  location = each.value.region
  role     = "roles/run.jobsExecutorWithOverrides"
  member   = "serviceAccount:${google_service_account.api.email}"
}

# GitHub, when there's nothing of ours left to ask (.github/workflows/cities.yml, from the main branch, signed in as the others are:
# status.tf): it can start the job "city" in either, see how it went, and read what's kept in the bucket both share, and nothing else.
resource "google_service_account" "cities" {
  count        = local.two && var.github_repo != "" ? 1 : 0
  account_id   = "tyrebiter-cities"
  display_name = "Backup city (GitHub)"
}

resource "google_service_account_iam_member" "cities" {
  count              = local.two && var.github_repo != "" ? 1 : 0
  service_account_id = google_service_account.cities[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/attribute.workflow_ref/${var.github_repo}/.github/workflows/cities.yml@refs/heads/main"
}

resource "google_cloud_run_v2_job_iam_member" "cities" {
  for_each = local.two && var.github_repo != "" ? merge([
    for city, c in local.cities : { for role in ["roles/run.jobsExecutorWithOverrides", "roles/run.viewer"] : "${role}${c.tail}" => { city = city, region = c.region, role = role } }
  ]...) : {}
  name     = google_cloud_run_v2_job.city[each.value.city].name
  location = each.value.region
  role     = each.value.role
  member   = "serviceAccount:${google_service_account.cities[0].email}"
}

resource "google_storage_bucket_iam_member" "cities_github" {
  count  = local.two && var.github_repo != "" ? 1 : 0
  bucket = google_storage_bucket.cities[0].name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.cities[0].email}"
}

# ---- where people are sent

# Which city it says is changed from outside (Cities/EdgeDoor.cs): Terraform puts Sydney there the first time, and never looks again.
resource "fastly_service_dictionary_items" "cities" {
  count         = local.two ? 1 : 0
  service_id    = fastly_service_vcl.site.id
  dictionary_id = one([for x in fastly_service_vcl.site.dictionary : x.dictionary_id if x.name == "cities"])
  items         = { in_charge = "sydney" }
  manage_items  = false
}
