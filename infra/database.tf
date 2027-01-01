# The database: AlloyDB for PostgreSQL (what the reference site moved to), running the same schema, rules and tests as today
# (supabase/migrations). High availability across zones, continuous backup with point-in-time recovery for 14 days,
# daily backups kept 30 days, and read-only copies for browsing.
locals {
  # the most connections the database takes: run.tf holds the servers it could be asked for them by to it
  database_connections = 1000

  # Who opens it is written down, and everything anybody asks of it as its owner (Migrator.EnsureAsync says so for that log-in alone: the API's
  # own would be every page anybody opens). What's in a statement's own values never is. (watched.tf keeps it and says when it wasn't us.)
  database_flags = {
    "max_connections"        = tostring(local.database_connections)
    "alloydb.enable_pgaudit" = "on"
    "log_connections"        = "on"
    "log_disconnections"     = "on"
    "log_error_verbosity"    = "terse"
  }
}

resource "random_password" "database" {
  length  = 32
  special = false
}

resource "google_alloydb_cluster" "main" {
  cluster_id = "tyrebiter"
  location   = var.region
  # the version the tests run on (CI's postgres:16), whose rules on roles the migrate job follows (Data/base.sql)
  database_version = "POSTGRES_16"

  network_config {
    network = google_compute_network.main.id
  }

  initial_user {
    user     = "postgres"
    password = random_password.database.result
  }

  continuous_backup_config {
    enabled              = true
    recovery_window_days = 14
  }

  automated_backup_policy {
    location      = var.region
    backup_window = "3600s"
    enabled       = true

    weekly_schedule {
      days_of_week = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]
      start_times {
        hours = 2
      }
    }

    quantity_based_retention {
      count = 30
    }
  }

  deletion_protection = true

  # with a backup city (cities.tf) this is the copy whenever everyone's been moved there, and what looks after them gives whichever's in
  # charge its backups: Terraform would put that back as it was, which here means changing which database is written to
  lifecycle {
    ignore_changes = [cluster_type, secondary_config, continuous_backup_config, automated_backup_policy]
  }

  depends_on = [google_service_networking_connection.services]
}

resource "google_alloydb_instance" "primary" {
  cluster           = google_alloydb_cluster.main.name
  instance_id       = "primary"
  instance_type     = "PRIMARY"
  availability_type = "REGIONAL"

  machine_config {
    cpu_count = var.database_cpus
  }

  database_flags = local.database_flags

  lifecycle {
    ignore_changes = [instance_type]
  }
}

resource "google_alloydb_instance" "reads" {
  count             = var.read_pool_nodes > 0 ? 1 : 0
  cluster           = google_alloydb_cluster.main.name
  instance_id       = "reads"
  instance_type     = "READ_POOL"
  availability_type = "REGIONAL"

  read_pool_config {
    node_count = var.read_pool_nodes
  }

  machine_config {
    cpu_count = 4
  }

  depends_on = [google_alloydb_instance.primary]
}

# The API's own login: it can only act as each caller (anon, authenticated or service_role, which the migrate job lets
# it), never own or change what the migrations make, so nothing reaching the database through the API can alter its
# rules. The jobs below log in as postgres, which owns everything.
resource "random_password" "database_api" {
  length  = 32
  special = false
}

resource "google_alloydb_user" "api" {
  cluster    = google_alloydb_cluster.main.name
  user_id    = "tyrebiter_api"
  user_type  = "ALLOYDB_BUILT_IN"
  password   = random_password.database_api.result
  depends_on = [google_alloydb_instance.primary]
}

# The database's own jobs, run from the API's image (Data/DatabaseJobs.cs) as an account of their own: migrate, the
# default (the database made the first time, then every migration; the updater runs it before anything else: update.tf), and for the move from
# Supabase, move, compare and live (README.md, "Moving the data across"), e.g.
#   gcloud run jobs execute database --region=australia-southeast1 --wait --args=compare
resource "google_service_account" "database" {
  account_id   = "tyrebiter-database"
  display_name = "Tyrebiter database jobs"
}

resource "google_project_iam_member" "database" {
  project = var.project_id
  role    = "roles/alloydb.client"
  member  = "serviceAccount:${google_service_account.database.email}"
}

resource "google_cloud_run_v2_job" "database" {
  for_each = local.cities
  name     = "database"
  location = each.value.region

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }

  template {
    task_count = 1

    template {
      service_account = google_service_account.database.email
      # never again by itself: a migration or a move that stopped is looked at first (each keeps nothing half done)
      max_retries = 0
      # moving everything takes minutes; an hour leaves plenty
      timeout = "3600s"

      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.main.id
          subnetwork = google_compute_subnetwork.run[each.key].id
        }
      }

      containers {
        image = var.api_image
        args  = ["migrate"]

        resources {
          limits = {
            cpu    = "2"
            memory = "2Gi"
          }
        }

        # this database, as postgres (the migrations' owner)
        env {
          name = "ConnectionStrings__Database"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.all["database-admin-url${each.value.tail}"].secret_id
              version = "latest"
            }
          }
        }
        # Supabase's database and its certificate, for the move ("none" until then)
        env {
          name = "ConnectionStrings__Source"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.all["supabase-database-url"].secret_id
              version = "latest"
            }
          }
        }
        env {
          name = "Move__SourceCa"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.all["supabase-database-ca"].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.database, google_project_service.apis]
}
