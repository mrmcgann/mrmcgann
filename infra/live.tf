# Live prices (register section 130): everyone looking at an auction asks what's new and is kept waiting until something is, so a bid
# is on every screen as soon as it's made. Each of those is a request that's open nearly all the time, so they're answered by a
# service of their own, never by the API's servers, where people are bidding: the API's own image doing this alone (Server:Only
# "live"; LiveServer.cs), on small servers that hold nothing but the prices being looked at. Fastly sends it /api/live and nothing
# else, and asks it once for everyone who's looking at the same thing (fastly.tf). With it away, every screen asks the API every few
# seconds instead.
resource "google_service_account" "live" {
  account_id   = "tyrebiter-live"
  display_name = "Tyrebiter live prices"
}

# the database and the edge's own secret, and nothing else the API knows
resource "google_project_iam_member" "live" {
  for_each = toset(["roles/alloydb.client", "roles/monitoring.metricWriter"])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.live.email}"
}

resource "google_secret_manager_secret_iam_member" "live" {
  for_each  = toset(concat(["edge-secret"], [for c in local.cities : "database-url${c.tail}"]))
  secret_id = google_secret_manager_secret.all[each.value].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.live.email}"
}

resource "google_cloud_run_v2_service" "live" {
  for_each            = local.cities
  name                = "live"
  location            = each.value.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = true

  # only an image we've built and signed can be started (signed.tf)
  binary_authorization {
    use_default = true
  }

  # (between two versions, while a new one's going up; and how many are kept going: run.tf)
  scaling {
    min_instance_count = each.key == var.in_charge ? var.live_min_instances : 0
    max_instance_count = var.live_max_instances
  }

  template {
    service_account = google_service_account.live.email
    # as many as Cloud Run lets one server have open; it turns them away itself a little before that (Prices:Most, 950), and they
    # look for themselves until there's room
    max_instance_request_concurrency = 1000
    # it answers within twenty seconds, whether or not anything's happened (Prices:HoldMs)
    timeout = "60s"

    scaling {
      max_instance_count = var.live_max_instances
    }

    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = google_compute_network.main.id
        subnetwork = google_compute_subnetwork.run[each.key].id
      }
    }

    containers {
      image = var.api_image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
        # it's listening for changes all the time, not only while somebody asks
        cpu_idle          = false
        startup_cpu_boost = true
      }

      env {
        name  = "Server__Only"
        value = "live"
      }
      # (which city it's in, and nothing more: its own database says the rest)
      env {
        name  = "City__Here"
        value = local.two ? each.key : ""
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
      # requests without it (anything that didn't come through Fastly) are refused
      env {
        name = "Edge__Secret"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.all["edge-secret"].secret_id
            version = "latest"
          }
        }
      }

      startup_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds    = 1
        failure_threshold = 30
      }

      liveness_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds = 15
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, template[0].revision, template[0].scaling[0].min_instance_count, traffic, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.live, google_secret_manager_secret_version.database_url, google_secret_manager_secret_version.database_url_there, google_secret_manager_secret_version.edge_secret]
}
