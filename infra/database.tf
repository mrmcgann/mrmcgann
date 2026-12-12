# The database: AlloyDB for PostgreSQL (what Trade Me moved to), running the same schema, rules and tests as today
# (supabase/migrations). High availability across zones, continuous backup with point-in-time recovery for 14 days,
# daily backups kept 30 days, and read-only copies for browsing.
resource "random_password" "database" {
  length  = 32
  special = false
}

resource "google_alloydb_cluster" "main" {
  cluster_id = "tyrebiter"
  location   = var.region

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
  depends_on          = [google_service_networking_connection.services]
}

resource "google_alloydb_instance" "primary" {
  cluster           = google_alloydb_cluster.main.name
  instance_id       = "primary"
  instance_type     = "PRIMARY"
  availability_type = "REGIONAL"

  machine_config {
    cpu_count = var.database_cpus
  }

  database_flags = {
    "max_connections" = "1000"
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
