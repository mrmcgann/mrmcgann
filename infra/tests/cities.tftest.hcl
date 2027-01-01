# terraform test (CI runs it: .github/workflows/rebuild.yml): what's made with no backup city, with one that begins from backups, and with one
# that has a copy of the database kept ready, all with stand-ins for Google Cloud and Fastly, so nothing's asked of either. (Each is made from
# nothing: state_key.)
mock_provider "google" {
  mock_resource "google_service_account" {
    defaults = {
      name  = "projects/tyrebiter-test/serviceAccounts/somebody@tyrebiter-test.iam.gserviceaccount.com"
      email = "somebody@tyrebiter-test.iam.gserviceaccount.com"
    }
  }
  mock_data "google_kms_crypto_key_version" {
    defaults = {
      id         = "//cloudkms.googleapis.com/v1/projects/tyrebiter-test/locations/somewhere/keyRings/tyrebiter-signing/cryptoKeys/images/cryptoKeyVersions/1"
      name       = "projects/tyrebiter-test/locations/somewhere/keyRings/tyrebiter-signing/cryptoKeys/images/cryptoKeyVersions/1"
      public_key = [{ pem = "a key", algorithm = "EC_SIGN_P256_SHA256" }]
    }
  }
}
mock_provider "fastly" {
  mock_resource "fastly_service_vcl" {
    defaults = {
      dictionary = { dictionary_id = "a-list" }
    }
  }
}
mock_provider "tls" {}

variables {
  project_id  = "tyrebiter-test"
  github_repo = "somebody/something"
}

run "only_sydney" {
  state_key = "only_sydney"
  assert {
    condition     = alltrue([for x in [google_cloud_run_v2_service.api, google_cloud_run_v2_service.live, google_cloud_run_v2_service.web, google_cloud_run_v2_job.database, google_cloud_run_v2_job.update, google_cloud_run_v2_job.backup, google_compute_subnetwork.run, google_artifact_registry_repository.apps] : keys(x) == ["sydney"]])
    error_message = "With no backup city there's one of everything, in Sydney."
  }
  assert {
    condition     = length(google_storage_bucket.cities) + length(google_alloydb_cluster.melbourne) + length(google_cloud_run_v2_job.city) + length(google_service_account.city) + length(google_service_account.cities) + length(fastly_service_dictionary_items.cities) == 0
    error_message = "With no backup city there's nothing of one's."
  }
  assert {
    condition     = !contains([for e in google_cloud_run_v2_service.api["sydney"].template[0].containers[0].env : e.name], "City__Here") && !contains([for e in google_cloud_run_v2_service.api["sydney"].template[0].containers[0].env : e.name], "City__Bucket")
    error_message = "With the one city no server's told which it's in: it's as if none of this were here."
  }
  assert {
    condition     = { for e in google_cloud_run_v2_job.backup["sydney"].template[0].template[0].containers[0].env : e.name => e.value }["City__Places"] == "sydney=australia-southeast1" && !contains([for e in google_cloud_run_v2_job.backup["sydney"].template[0].template[0].containers[0].env : e.name], "City__Databases__melbourne")
    error_message = "Backups are put back and looked through with only the one city too."
  }
  assert {
    condition     = [for d in fastly_service_vcl.site.dictionary : d.name] == ["doors"] && length([for b in fastly_service_vcl.site.backend : b.name if endswith(b.name, "-melbourne")]) == 0 && length(output.cities) == 0
    error_message = "The edge has nowhere else to send anyone."
  }
  assert {
    condition     = fastly_service_dictionary_items.doors.items == tomap({ shut = "no" }) && !fastly_service_dictionary_items.doors.manage_items
    error_message = "The whole site's own door begins open, and is a person's to shut and open after that."
  }
  assert {
    condition     = sort(keys(google_cloud_scheduler_job.clock)) == tolist(["chores", "clock", "sender"])
    error_message = "One clock."
  }
}

run "from_a_backup" {
  state_key = "from_a_backup"
  variables {
    backup_city = "copies"
  }
  assert {
    condition     = alltrue([for x in [google_cloud_run_v2_service.api, google_cloud_run_v2_service.live, google_cloud_run_v2_service.web, google_cloud_run_v2_job.database, google_cloud_run_v2_job.update, google_cloud_run_v2_job.backup, google_cloud_run_v2_job.city, google_compute_subnetwork.run, google_artifact_registry_repository.apps] : keys(x) == ["melbourne", "sydney"]])
    error_message = "Everything's in both cities."
  }
  assert {
    condition     = alltrue([for x in [google_cloud_run_v2_service.api, google_cloud_run_v2_service.live, google_cloud_run_v2_service.web] : x["melbourne"].scaling[0].min_instance_count == 0 && x["sydney"].scaling[0].min_instance_count == 2 && x["melbourne"].location == "australia-southeast2"])
    error_message = "Melbourne's servers sleep, and Sydney's are kept going."
  }
  assert {
    condition     = length(google_alloydb_cluster.melbourne) == 0 && startswith(google_secret_manager_secret_version.database_url_there["database-url-melbourne"].secret_data, "Host=10.20.15.254;Username=tyrebiter_api;")
    error_message = "There's no database there, and its servers look for one where Google never puts anything."
  }
  assert {
    condition     = alltrue([for e in google_cloud_run_v2_service.api["melbourne"].template[0].containers[0].env : e.value_source[0].secret_key_ref[0].secret == { "ConnectionStrings__Database" = "database-url-melbourne", "ConnectionStrings__Reads" = "database-reads-url-melbourne" }[e.name] if startswith(e.name, "ConnectionStrings__")])
    error_message = "Melbourne's servers use Melbourne's database."
  }
  assert {
    condition = alltrue([for city in ["sydney", "melbourne"] : { for e in google_cloud_run_v2_service.api[city].template[0].containers[0].env : e.name => e.value if startswith(e.name, "City__") } == {
      City__Here   = city, City__Bucket = google_storage_bucket.cities[0].name, City__Project = "tyrebiter-test", City__Places = "sydney=australia-southeast1,melbourne=australia-southeast2",
      City__Copies = "true", City__Standby = "false", City__Restores = "true", City__Sealed = "false"
    }])
    error_message = "Each server's told which city it's in, and Sydney's always the first."
  }
  assert {
    condition     = { for name, x in google_cloud_scheduler_job.clock : name => x.region } == { clock = "australia-southeast1", chores = "australia-southeast1", sender = "australia-southeast1", clock-melbourne = "asia-southeast1", chores-melbourne = "asia-southeast1", sender-melbourne = "asia-southeast1" }
    error_message = "Each city has a clock of its own, Melbourne's from the nearest place Google runs one."
  }
  assert {
    condition     = alltrue([for name in ["web", "api", "live"] : one([for c in fastly_service_vcl.site.condition : c.statement if c.name == "to-${name}-melbourne"]) == "table.lookup(cities, \"in_charge\", \"sydney\") == \"melbourne\" && ${ { web = "req.url.path !~ \"^/media/\"", api = "req.url.path ~ \"^/(api|go|c)/\" && req.url.path != \"/api/live\"", live = "req.url.path == \"/api/live\"" }[name]}"])
    error_message = "The edge sends people to Melbourne only while its list says so."
  }
  # Fastly goes through the conditions from the lowest number up, and the last that's true is where it goes
  assert {
    condition     = { for c in fastly_service_vcl.site.condition : c.name => c.priority if startswith(c.name, "to-") } == { to-services = 1, to-media = 5, to-web-melbourne = 8, to-api = 10, to-live = 10, to-api-melbourne = 20, to-live-melbourne = 20 }
    error_message = "Melbourne's website comes before the API's and live prices' own, and its API and live prices after Sydney's."
  }
  assert {
    condition     = fastly_service_dictionary_items.cities[0].items == tomap({ in_charge = "sydney" }) && !fastly_service_dictionary_items.cities[0].manage_items && sort([for d in fastly_service_vcl.site.dictionary : d.name]) == tolist(["cities", "doors"])
    error_message = "The list begins with Sydney, and isn't Terraform's to change after that."
  }
  assert {
    condition     = google_storage_bucket.cities[0].custom_placement_config[0].data_locations == toset(["AUSTRALIA-SOUTHEAST1", "AUSTRALIA-SOUTHEAST2"]) && google_storage_bucket.media.custom_placement_config[0].data_locations == toset(["AUSTRALIA-SOUTHEAST1", "AUSTRALIA-SOUTHEAST2"])
    error_message = "Which one's in charge, and the photos, are in both cities at once."
  }
  assert {
    condition     = output.cities["CITIES"] == "sydney=australia-southeast1,melbourne=australia-southeast2"
    error_message = "GitHub's told where both are, Sydney first."
  }
}

run "a_copy_kept_ready" {
  state_key = "a_copy_kept_ready"
  variables {
    backup_city = "standby"
  }
  assert {
    condition     = google_alloydb_cluster.melbourne[0].cluster_type == "SECONDARY" && google_alloydb_cluster.melbourne[0].location == "australia-southeast2" && google_alloydb_cluster.melbourne[0].secondary_config[0].primary_cluster_name == google_alloydb_cluster.main.name
    error_message = "Melbourne's database is a copy of Sydney's."
  }
  assert {
    condition     = google_alloydb_instance.melbourne[0].machine_config[0].cpu_count == 2 && google_alloydb_instance.melbourne[0].availability_type == "ZONAL" && google_alloydb_instance.melbourne[0].database_flags["max_connections"] == google_alloydb_instance.primary.database_flags["max_connections"]
    error_message = "It's small, and takes as many connections as the other."
  }
  assert {
    condition     = startswith(google_secret_manager_secret_version.database_url_there["database-url-melbourne"].secret_data, "Host=${google_alloydb_instance.melbourne[0].ip_address};") && startswith(google_secret_manager_secret_version.database_url_there["database-admin-url-melbourne"].secret_data, "Host=${google_alloydb_instance.melbourne[0].ip_address};Username=postgres;")
    error_message = "Its servers are told where it is."
  }
  assert {
    condition     = { for e in google_cloud_run_v2_job.city["melbourne"].template[0].template[0].containers[0].env : e.name => e.value if contains(["City__Here", "City__Standby", "City__Clocks", "City__Servers", "City__CopyProcessors"], e.name) } == { City__Here = "melbourne", City__Standby = "true", City__Clocks = "sydney=australia-southeast1,melbourne=asia-southeast1", City__Servers = "api=2,live=2,web=2", City__CopyProcessors = "2" }
    error_message = "The job that moves everyone knows what there is."
  }
}

run "while_everyones_in_melbourne" {
  state_key = "while_everyones_in_melbourne"
  variables {
    backup_city = "standby"
    in_charge   = "melbourne"
  }
  assert {
    condition     = alltrue([for x in [google_cloud_run_v2_service.api, google_cloud_run_v2_service.live, google_cloud_run_v2_service.web] : x["melbourne"].scaling[0].min_instance_count == 2 && x["sydney"].scaling[0].min_instance_count == 0])
    error_message = "Melbourne's servers are the ones kept going."
  }
}

run "sealed_and_sent_to_another_company" {
  state_key = "sealed_and_sent_to_another_company"
  variables {
    backup_store     = { url = "https://s3.ap-southeast-2.amazonaws.com", region = "ap-southeast-2", bucket = "ours", key_id = "a-key" }
    backup_owner_key = "a person's"
  }
  assert {
    condition     = { for e in google_cloud_run_v2_service.api["sydney"].template[0].containers[0].env : e.name => e.value if startswith(e.name, "City__") } == { City__Project = "tyrebiter-test", City__Places = "sydney=australia-southeast1", City__Restores = "true", City__Sealed = "true" }
    error_message = "The clock sends for them once there's somewhere to send them and a key of a person's to lock them with."
  }
}
