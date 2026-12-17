output "fastly_dns" {
  description = "Point the site's DNS at Fastly with these (and the certificate challenges below)."
  value       = "CNAME ${var.domain} and www.${var.domain} to the Fastly hostname shown under Domains in Fastly's console"
}

output "certificate_challenges" {
  description = "DNS records Fastly needs to issue the site's certificates."
  value       = fastly_tls_subscription.site.managed_dns_challenges
}

output "api_url" {
  description = "The API on Cloud Run (reached through Fastly at https://<domain>/api)."
  value       = google_cloud_run_v2_service.api.uri
}

output "web_url" {
  description = "The website on Cloud Run (reached through Fastly at https://<domain>)."
  value       = google_cloud_run_v2_service.web.uri
}

output "image_repository" {
  description = "Where CI pushes the images."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.apps.repository_id}"
}

output "database_address" {
  description = "The database's private address (reachable only inside the network)."
  value       = google_alloydb_instance.primary.ip_address
}

output "api_service_account" {
  description = "The API's own service account: add it to the Google Search Console property as a user before setting search_console_site."
  value       = google_service_account.api.email
}
