# Fastly in front of everything, as Trade Me runs it: the site's address points here; Fastly serves cached pages and
# answers from its Australian POPs, filters attacks (Next-Gen WAF, DDoS protection) and passes the rest to Cloud Run.
# The services say what may be cached and for how long (Surrogate-Control), so a rush of buyers on one listing is
# served from the edge and never reaches the database.
locals {
  web_host = trimprefix(google_cloud_run_v2_service.web.uri, "https://")
  api_host = trimprefix(google_cloud_run_v2_service.api.uri, "https://")
}

# The web application firewall's rules and thresholds live in this workspace (blocking, not just logging).
resource "fastly_ngwaf_workspace" "site" {
  name              = "tyrebiter"
  description       = "Tyrebiter: the website and the API"
  mode              = "block"
  client_ip_headers = ["Fastly-Client-IP"]
  ip_anonymization  = "hashed"

  attack_signal_thresholds {}
}

resource "fastly_service_vcl" "site" {
  name           = "tyrebiter"
  http3          = true
  stale_if_error = true

  domain {
    name = var.domain
  }

  domain {
    name = "www.${var.domain}"
  }

  # /api, /go and a creator's link (/c/) go to the API; /media to the photo bucket; everything else to the website
  condition {
    name      = "to-api"
    type      = "REQUEST"
    priority  = 10
    statement = "req.url.path ~ \"^/(api|go|c)/\""
  }

  condition {
    name      = "to-media"
    type      = "REQUEST"
    priority  = 5
    statement = "req.url.path ~ \"^/media/\""
  }

  condition {
    name      = "to-services"
    type      = "REQUEST"
    priority  = 1
    statement = "req.url.path !~ \"^/media/\""
  }

  backend {
    name               = "web"
    address            = local.web_host
    port               = 443
    use_ssl            = true
    ssl_cert_hostname  = local.web_host
    ssl_sni_hostname   = local.web_host
    override_host      = local.web_host
    healthcheck        = "web"
    shield             = var.fastly_shield == "" ? null : var.fastly_shield
    first_byte_timeout = 30000
  }

  backend {
    name               = "api"
    address            = local.api_host
    port               = 443
    use_ssl            = true
    ssl_cert_hostname  = local.api_host
    ssl_sni_hostname   = local.api_host
    override_host      = local.api_host
    healthcheck        = "api"
    request_condition  = "to-api"
    shield             = var.fastly_shield == "" ? null : var.fastly_shield
    first_byte_timeout = 30000
  }

  backend {
    name              = "media"
    address           = "storage.googleapis.com"
    port              = 443
    use_ssl           = true
    ssl_cert_hostname = "storage.googleapis.com"
    ssl_sni_hostname  = "storage.googleapis.com"
    override_host     = "storage.googleapis.com"
    request_condition = "to-media"
    shield            = var.fastly_shield == "" ? null : var.fastly_shield
  }

  healthcheck {
    name           = "web"
    host           = local.web_host
    path           = "/healthz"
    check_interval = 15000
    timeout        = 5000
    threshold      = 3
    window         = 5
  }

  healthcheck {
    name           = "api"
    host           = local.api_host
    path           = "/healthz"
    check_interval = 15000
    timeout        = 5000
    threshold      = 3
    window         = 5
  }

  # /media/<path> is <path> in the photo bucket, without any query (no ?generation= or other Cloud Storage options)
  header {
    name              = "media-path"
    action            = "regex"
    type              = "request"
    destination       = "url"
    source            = "req.url.path"
    regex             = "^/media/"
    substitution      = "/${google_storage_bucket.media.name}/"
    request_condition = "to-media"
  }

  # the proof a request came through Fastly (the services refuse the rest: secrets.tf)
  header {
    name              = "edge-secret"
    action            = "set"
    type              = "request"
    destination       = "http.X-Edge-Secret"
    source            = jsonencode(random_password.edge.result)
    request_condition = "to-services"
  }

  # the visitor's own address, set here so nobody can send their own: the services count their limits by it
  header {
    name              = "client-ip"
    action            = "set"
    type              = "request"
    destination       = "http.Fastly-Client-IP"
    source            = "client.ip"
    request_condition = "to-services"
  }

  # where the visitor is, roughly (country, and state in Australia), for Insights' visits by state; set here so nobody
  # can send their own (Fastly's ** and *** for an address it can't place are read by the API as not known)
  header {
    name              = "geo-country"
    action            = "set"
    type              = "request"
    destination       = "http.X-Geo-Country"
    source            = "client.geo.country_code"
    request_condition = "to-services"
  }

  header {
    name              = "geo-region"
    action            = "set"
    type              = "request"
    destination       = "http.X-Geo-Region"
    source            = "client.geo.region"
    request_condition = "to-services"
  }

  header {
    name        = "hsts"
    action      = "set"
    type        = "response"
    destination = "http.Strict-Transport-Security"
    source      = "\"max-age=63072000; includeSubDomains; preload\""
  }

  # everyone on https, on one address (www goes to the bare domain)
  request_setting {
    name      = "https"
    force_ssl = true
  }

  snippet {
    name    = "www-to-apex"
    type    = "recv"
    content = "if (req.http.host == \"www.${var.domain}\") { error 801 \"www\"; }"
  }

  snippet {
    name    = "www-to-apex-redirect"
    type    = "error"
    content = "if (obj.status == 801) { set obj.status = 301; set obj.response = \"Moved Permanently\"; set obj.http.Location = \"https://${var.domain}\" req.url; return(deliver); }"
  }

  gzip {
    name          = "text"
    content_types = ["text/html", "text/css", "application/javascript", "text/javascript", "application/json", "image/svg+xml", "text/plain", "application/xml"]
    extensions    = ["css", "js", "mjs", "html", "json", "svg", "txt", "xml"]
  }

  product_enablement {
    brotli_compression = true

    ngwaf {
      enabled      = true
      workspace_id = fastly_ngwaf_workspace.site.id
      traffic_ramp = "100"
    }

    ddos_protection {
      enabled = true
      mode    = "block"
    }
  }

  force_destroy = false
}

# certificates for both addresses, renewed by Fastly (the DNS records to add are in the outputs)
resource "fastly_tls_subscription" "site" {
  domains               = [var.domain, "www.${var.domain}"]
  certificate_authority = "certainly"
  depends_on            = [fastly_service_vcl.site]
}
