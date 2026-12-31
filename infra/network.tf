# A private network: the database has no public address; Cloud Run reaches it through the network directly.
resource "google_compute_network" "main" {
  name                    = "tyrebiter"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.apis]
}

# (one in each city: cities.tf. The network itself is one, so each city's servers and jobs reach the other's database privately)
resource "google_compute_subnetwork" "run" {
  for_each                 = local.cities
  name                     = "run"
  region                   = each.value.region
  network                  = google_compute_network.main.id
  ip_cidr_range            = each.value.subnet
  private_ip_google_access = true
}

# the address range Google's managed services (AlloyDB) use inside the network
resource "google_compute_global_address" "services" {
  name         = "google-services"
  purpose      = "VPC_PEERING"
  address_type = "INTERNAL"
  # (said, rather than left to Google to pick: clear of every city's own part of the network, whichever's made first)
  address       = "10.64.0.0"
  prefix_length = 16
  network       = google_compute_network.main.id
}

resource "google_service_networking_connection" "services" {
  network                 = google_compute_network.main.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.services.name]
}
