# Fastly in front of everything, as the reference site runs it: the site's address points here; Fastly serves cached pages and
# answers from its Australian POPs, filters attacks (Next-Gen WAF, DDoS protection) and passes the rest to Cloud Run.
# The services say what may be cached and for how long (Surrogate-Control), so a rush of buyers on one listing is
# served from the edge and never reaches the database.
locals {
  web_host  = trimprefix(google_cloud_run_v2_service.web["sydney"].uri, "https://")
  api_host  = trimprefix(google_cloud_run_v2_service.api["sydney"].uri, "https://")
  live_host = trimprefix(google_cloud_run_v2_service.live["sydney"].uri, "https://")

  # With a backup city (cities.tf), a list of the edge's own says which of the two people are sent to: one word, "in_charge", that's changed
  # with one call and heard everywhere within seconds, with nothing else about the edge touched. Until it says Melbourne it's Sydney.
  in_melbourne = "table.lookup(cities, \"in_charge\", \"sydney\") == \"melbourne\""

  # Melbourne's three: the same paths as Sydney's, and the same patience, but only while it's in charge (each condition comes after Sydney's own,
  # so it's the one that counts). None is looked at every few seconds as Sydney's are: that would keep servers awake that are there to sleep, and
  # whatever moves everyone sees that they answer first.
  backends_there = local.two ? {
    web  = { host = trimprefix(google_cloud_run_v2_service.web["melbourne"].uri, "https://"), wait = 15000, priority = 8, paths = "req.url.path !~ \"^/media/\"" }
    api  = { host = trimprefix(google_cloud_run_v2_service.api["melbourne"].uri, "https://"), wait = 30000, priority = 20, paths = local.api_paths }
    live = { host = trimprefix(google_cloud_run_v2_service.live["melbourne"].uri, "https://"), wait = 35000, priority = 20, paths = local.live_paths }
  } : {}

  # /api, /go and a creator's link (/c/) go to the API, but live prices to their own service
  api_paths  = "req.url.path ~ \"^/(api|go|c)/\" && req.url.path != \"/api/live\""
  live_paths = "req.url.path == \"/api/live\""

  # The widths a photo can be asked for (src/lib/photoSizes.ts PHOTO_WIDTHS, held together by tests/unit/photosizes.test.mjs)
  photo_widths = [160, 320, 480, 640, 960, 1280, 1920]

  # /media/ is the photo bucket. With the Image Optimizer (as the reference site serves its photos), a listing's photo or a store's
  # picture asked for at one of those widths is made at that width at the shield and kept at the edge; never a 360°
  # spin's pictures or the inside (drawn at their own size), nor an advert. Any other query is dropped, so each address is
  # one picture in the cache and nobody can fill it with sizes of their own. Runs at the edge and again at the shield, so
  # it does the same both times; and nobody can switch the optimizer on for anything else by sending its header.
  media_recv   = var.fastly_image_optimizer ? local.media_resize : local.media_plain
  media_resize = <<-VCL
    if (req.url.path ~ "^/media/(?:lot-photos|store-images|articles)/(?!(?:spins|insides)/)[^?#]+\.(?i:jpe?g|png|webp)\z"
        && req.url.qs ~ "(?:^|&)width=(${join("|", local.photo_widths)})(?:&|\z)") {
      set req.url = req.url.path + "?width=" + re.group.1;
      set req.http.X-Fastly-Imageopto-Api = "fastly";
    } else {
      unset req.http.X-Fastly-Imageopto-Api;
      if (req.url.path ~ "^/media/") {
        set req.url = req.url.path;
      }
    }
  VCL
  # without the optimizer: every photo as it was uploaded
  media_plain = <<-VCL
    unset req.http.X-Fastly-Imageopto-Api;
    if (req.url.path ~ "^/media/") {
      set req.url = req.url.path;
    }
  VCL

  # /media/<path> is <path> in the photo bucket, without any query (no ?generation= or other Cloud Storage options): only
  # on the request to Cloud Storage itself, never on the hop to the shield POP, which must see the address as the visitor
  # sent it (Fastly's advice for a bucket addressed by its path)
  media_origin = <<-VCL
    if (req.backend.is_origin && req.url.path ~ "^/media/") {
      set bereq.url = regsub(req.url.path, "^/media/", "/${google_storage_bucket.media.name}/");
    }
  VCL

  # ---- nobody gets round it (build 29; CLAUDE.md, "Security")

  # The website's own files, by how they're named (src/lib/siteFiles.ts SITE_FILE, held together by tests/unit/security.test.mjs)
  site_file = "^/(?:fonts/)?[a-z0-9-]+-[A-Za-z0-9_-]{8}\\.(?:js|css|woff2?)$"

  # Before anything else is done with what somebody asks for. What only we may say about them is taken off what they sent themselves, and how
  # they came is ours to say (the website draws its links by it). A kept page is only cleared by us, with our own key: anybody could ask
  # otherwise. Nothing of ours is asked for in any other way than these. And a browser that wants a script is given one we built or nothing:
  # never a photo somebody uploaded, nor an answer with somebody's words in it (the website and the API say the same for themselves).
  # And the whole site can be shut here by hand, from Fastly's own page, when nothing of ours can be trusted to do it (docs/break-in.md): a list
  # of the edge's own, "doors", where "shut" is "yes". Everybody gets our own page, never a kept copy of one that may have been changed; only
  # what other computers have to tell us still comes through (a payment that's been made, an alarm, whoever's on call).
  strict_recv = <<-VCL
    if (req.method == "FASTLYPURGE") {
      set req.http.Fastly-Purge-Requires-Auth = "1";
    }
    if (fastly.ff.visits_this_service == 0) {
      unset req.http.X-Edge-Secret;
      unset req.http.X-Received;
      unset req.http.X-Geo-Country;
      unset req.http.X-Geo-Region;
      unset req.http.X-For;
      unset req.http.X-Forwarded-For;
      unset req.http.X-Forwarded-Port;
      unset req.http.X-Forwarded-Prefix;
      unset req.http.X-Original-URL;
      unset req.http.X-Rewrite-URL;
      unset req.http.Forwarded;
      set req.http.X-Forwarded-Host = req.http.host;
      set req.http.X-Forwarded-Proto = "https";
      if (req.method !~ "^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|FASTLYPURGE)$") {
        error 602 "method";
      }
      if (req.http.Sec-Fetch-Dest ~ "^(?:script|worker|sharedworker|serviceworker|audioworklet|paintworklet|xslt|embed|object)$" && req.url.path !~ "${local.site_file}") {
        error 603 "not a script";
      }
      if (table.lookup(doors, "shut", "no") == "yes" && req.url.path !~ "^/api/(?:stripe/webhook|alarms/cloud|oncall/reply|watcher)$") {
        error 604 "shut";
      }
    }
  VCL

  strict_error = <<-VCL
    if (obj.status == 602 || obj.status == 603) {
      if (obj.status == 602) {
        set obj.status = 405;
        set obj.response = "Method Not Allowed";
      } else {
        set obj.status = 404;
        set obj.response = "Not Found";
      }
      set obj.http.X-Tyrebiter = "edge";
      set obj.http.Cache-Control = "no-store";
      set obj.http.Content-Type = "text/plain; charset=utf-8";
      set obj.http.X-Content-Type-Options = "nosniff";
      synthetic {""};
      return(deliver);
    }
  VCL

  # What the machines behind it say about themselves is nobody's business. And a photo is a photo: whatever a file turned out to be, a browser
  # does nothing with it but show it. (Anybody's page may show one of ours: an email somebody reads in their browser does.)
  strict_deliver = <<-VCL
    if (fastly.ff.visits_this_service == 0) {
      unset resp.http.Server;
      unset resp.http.Via;
      unset resp.http.X-Powered-By;
      unset resp.http.X-Served-By;
      unset resp.http.X-Cache;
      unset resp.http.X-Cache-Hits;
      unset resp.http.X-Timer;
      unset resp.http.X-Cloud-Trace-Context;
      unset resp.http.x-goog-generation;
      unset resp.http.x-goog-metageneration;
      unset resp.http.x-goog-hash;
      unset resp.http.x-goog-storage-class;
      unset resp.http.x-goog-stored-content-encoding;
      unset resp.http.x-goog-stored-content-length;
      unset resp.http.x-goog-expiration;
      unset resp.http.x-guploader-uploadid;
      unset resp.http.Fastly-Io-Info;
      if (req.url.path ~ "^/media/") {
        set resp.http.X-Content-Type-Options = "nosniff";
        set resp.http.Content-Security-Policy = "default-src 'none'; sandbox";
        set resp.http.Cross-Origin-Resource-Policy = "cross-origin";
      }
    }
  VCL

  # ---- when something breaks (build 24; CLAUDE.md, "When something breaks")
  # Everybody gets the last good copy of what they asked for, told that's what it is; only what was never kept gets a page of
  # ours, which opens the one they wanted as soon as it can. All of it runs at the edge and again at the shield.

  # With a good copy to fall back on, nobody waits long for a new one. (Not one being fetched behind the scenes: nobody's waiting.)
  away_miss = <<-VCL
    if (stale.exists && !req.is_background_fetch && req.url.path !~ "^/media/") {
      set bereq.first_byte_timeout = 6s;
    }
  VCL

  # The website or the API answered that it couldn't. Without a good copy, what our own two servers say for themselves goes on
  # as it is (they say they're ours); anything else is somebody's words between us and them, and never reaches anybody.
  away_fetch = <<-VCL
    if (beresp.status >= 500 || (beresp.status == 429 && !beresp.http.X-Tyrebiter)) {
      if (stale.exists) {
        return(deliver_stale);
      }
      if (!beresp.http.X-Tyrebiter && req.url.path !~ "^/media/") {
        error 601 "away";
      }
    }
  VCL

  # They couldn't be reached at all (Fastly's own errors are always 503), or the above.
  away_error = <<-VCL
    if (obj.status == 601 || obj.status == 503 || obj.status == 604) {
      if (stale.exists && obj.status != 604) {
        return(deliver_stale);
      }
      set obj.status = 503;
      set obj.response = "Service Unavailable";
      set obj.http.X-Tyrebiter = "edge";
      set obj.http.Cache-Control = "no-store";
      set obj.http.Retry-After = "10";
      set obj.http.X-Robots-Tag = "noindex";
      set obj.http.X-Content-Type-Options = "nosniff";
      set obj.http.X-Frame-Options = "DENY";
      set obj.http.Referrer-Policy = "strict-origin-when-cross-origin";
      if (req.url.path ~ "^/api/" && req.http.Accept !~ "text/html") {
        set obj.http.Content-Type = "application/json; charset=utf-8";
        synthetic {"{ "error": "Tyrebiter isn't answering just now. Try again in a minute or two.", "code": "unreached" }"};
      } else if (req.url.path ~ "^/media/") {
        synthetic {""};
      } else {
        set obj.http.Content-Type = "text/html; charset=utf-8";
        synthetic {"${replace(file("${path.module}/trouble.html"), "__STATUS__", "https://status.${var.domain}")}"};
      }
      return(deliver);
    }
  VCL

  # Live prices (live.tf): an answer comes when there's something to say, or after twenty seconds. Said for each hop, the one to
  # the shield and the one to the service; everyone who's asked the same thing meanwhile is waiting for the same answer.
  live_wait = <<-VCL
    if (req.url.path == "/api/live") {
      set bereq.first_byte_timeout = 35s;
    }
  VCL

  # Every answer of the API's says when it was asked for and when it leaves for whoever asked, however long it's been kept here,
  # to the thousandth of a second: what every countdown goes by (src/lib/serverClock.ts)
  clock_deliver = <<-VCL
    if (req.url.path ~ "^/api/") {
      declare local var.now INTEGER;
      set var.now = std.atoi(time.start.msec);
      set var.now += std.atoi(time.elapsed.msec);
      set resp.http.X-Now = time.start.msec + " " + var.now;
    }
  VCL

  # A last good copy says that's what it is, and (Age) how old, so a page can say so (web/src/app/core/steady.ts). The API
  # says the same of its own while its database is away: how old it was already when we got it.
  away_deliver = <<-VCL
    if (resp.stale.is_error && !resp.http.X-Old-Copy) {
      set resp.http.X-Old-Copy = "1";
    }
  VCL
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
  name  = "tyrebiter"
  http3 = true
  # each answer says for itself how long its last good copy may be given while we can't be reached (Surrogate-Control's
  # stale-if-error): never set here for all of them, since a live price is never given old
  stale_if_error = false

  domain {
    name = var.domain
  }

  domain {
    name = "www.${var.domain}"
  }

  # the API's to the API, live prices to their own service, /media to the photo bucket, and everything else to the website
  condition {
    name      = "to-api"
    type      = "REQUEST"
    priority  = 10
    statement = local.api_paths
  }

  condition {
    name      = "to-live"
    type      = "REQUEST"
    priority  = 10
    statement = local.live_paths
  }

  # the whole site, shut by hand (strict_recv, above)
  dictionary {
    name = "doors"
  }

  # which city people are sent to, and Melbourne's three (locals above)
  dynamic "dictionary" {
    for_each = local.two ? ["cities"] : []
    content {
      name = dictionary.value
    }
  }

  dynamic "condition" {
    for_each = local.backends_there
    content {
      name      = "to-${condition.key}-melbourne"
      type      = "REQUEST"
      priority  = condition.value.priority
      statement = "${local.in_melbourne} && ${condition.value.paths}"
    }
  }

  dynamic "backend" {
    for_each = local.backends_there
    content {
      name               = "${backend.key}-melbourne"
      address            = backend.value.host
      port               = 443
      use_ssl            = true
      ssl_cert_hostname  = backend.value.host
      ssl_sni_hostname   = backend.value.host
      override_host      = backend.value.host
      request_condition  = "to-${backend.key}-melbourne"
      shield             = var.fastly_shield == "" ? null : var.fastly_shield
      first_byte_timeout = backend.value.wait
      max_conn           = 1000
    }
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

  # the first Fastly POP a visitor reaches: only there is client.ip the visitor (at the shield it's the edge POP's)
  condition {
    name      = "from-visitor"
    type      = "REQUEST"
    priority  = 1
    statement = "req.url.path !~ \"^/media/\" && fastly.ff.visits_this_service == 0"
  }

  backend {
    name              = "web"
    address           = local.web_host
    port              = 443
    use_ssl           = true
    ssl_cert_hostname = local.web_host
    ssl_sni_hostname  = local.web_host
    override_host     = local.web_host
    healthcheck       = "web"
    shield            = var.fastly_shield == "" ? null : var.fastly_shield
    # it gives up on a page itself after 10 seconds (web/src/server.ts)
    first_byte_timeout = 15000
    # each of its machines may ask for this many things at once (it's 200 unless it's said): a rush asks for more
    max_conn = 1000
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
    max_conn           = 1000
  }

  # (one waiting here is one everybody looking at the same thing is waiting on)
  backend {
    name               = "live"
    address            = local.live_host
    port               = 443
    use_ssl            = true
    ssl_cert_hostname  = local.live_host
    ssl_sni_hostname   = local.live_host
    override_host      = local.live_host
    healthcheck        = "live"
    request_condition  = "to-live"
    shield             = var.fastly_shield == "" ? null : var.fastly_shield
    first_byte_timeout = 35000
    max_conn           = 1000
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

  healthcheck {
    name           = "live"
    host           = local.live_host
    path           = "/healthz"
    check_interval = 15000
    timeout        = 5000
    threshold      = 3
    window         = 5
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

  # the visitor's own address, set where they reach Fastly so nobody can send their own (and kept on the hop to the shield):
  # the services count their limits by it
  header {
    name              = "client-ip"
    action            = "set"
    type              = "request"
    destination       = "http.Fastly-Client-IP"
    source            = "client.ip"
    request_condition = "from-visitor"
  }

  # when it reached Fastly, in thousandths of a second: a bid counts from then, however long the rest of the way takes it
  # (Edge.cs, which believes it only from Fastly)
  header {
    name              = "received"
    action            = "set"
    type              = "request"
    destination       = "http.X-Received"
    source            = "time.start.msec"
    request_condition = "from-visitor"
  }

  # where the visitor is, roughly (country, and state in Australia), for Insights' visits by state; set where they reach
  # Fastly so nobody can send their own (Fastly's ** and *** for an address it can't place are read by the API as not known)
  header {
    name              = "geo-country"
    action            = "set"
    type              = "request"
    destination       = "http.X-Geo-Country"
    source            = "client.geo.country_code"
    request_condition = "from-visitor"
  }

  header {
    name              = "geo-region"
    action            = "set"
    type              = "request"
    destination       = "http.X-Geo-Region"
    source            = "client.geo.region"
    request_condition = "from-visitor"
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

  # first of all: what nobody may do or say here (locals above)
  snippet {
    name     = "strict"
    type     = "recv"
    priority = 10
    content  = local.strict_recv
  }

  snippet {
    name     = "strict-error"
    type     = "error"
    priority = 10
    content  = local.strict_error
  }

  snippet {
    name     = "strict-deliver"
    type     = "deliver"
    priority = 200
    content  = local.strict_deliver
  }

  # photos: what may be resized, and the bucket's own address on the request to Cloud Storage (locals above)
  snippet {
    name    = "media"
    type    = "recv"
    content = local.media_recv
  }

  snippet {
    name    = "media-origin-miss"
    type    = "miss"
    content = local.media_origin
  }

  snippet {
    name    = "media-origin-pass"
    type    = "pass"
    content = local.media_origin
  }

  # (600 to 699 are ours to use; Fastly's own redirect to https is 801)
  snippet {
    name    = "www-to-apex"
    type    = "recv"
    content = "if (req.http.host == \"www.${var.domain}\") { error 600 \"www\"; }"
  }

  snippet {
    name    = "www-to-apex-redirect"
    type    = "error"
    content = "if (obj.status == 600) { set obj.status = 301; set obj.response = \"Moved Permanently\"; set obj.http.Location = \"https://${var.domain}\" req.url; return(deliver); }"
  }

  # when we can't be reached, or can't say (locals above)
  snippet {
    name    = "away-miss"
    type    = "miss"
    content = local.away_miss
  }

  snippet {
    name    = "away-fetch"
    type    = "fetch"
    content = local.away_fetch
  }

  snippet {
    name    = "away-error"
    type    = "error"
    content = local.away_error
  }

  snippet {
    name    = "away-deliver"
    type    = "deliver"
    content = local.away_deliver
  }

  # live prices, and what time it is (locals above)
  snippet {
    name    = "live-wait-miss"
    type    = "miss"
    content = local.live_wait
  }

  snippet {
    name    = "live-wait-pass"
    type    = "pass"
    content = local.live_wait
  }

  snippet {
    name    = "clock-deliver"
    type    = "deliver"
    content = local.clock_deliver
  }

  gzip {
    name          = "text"
    content_types = ["text/html", "text/css", "application/javascript", "text/javascript", "application/json", "image/svg+xml", "text/plain", "application/xml"]
    extensions    = ["css", "js", "mjs", "html", "json", "svg", "txt", "xml"]
  }

  product_enablement {
    brotli_compression = true
    image_optimizer    = var.fastly_image_optimizer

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

  # each photo made at the width asked for (never bigger than it was taken), as WebP for a browser or phone that takes it,
  # else as a JPEG of the same quality; nothing turned into a video
  dynamic "image_optimizer_default_settings" {
    for_each = var.fastly_image_optimizer ? [1] : []
    content {
      resize_filter = "lanczos3"
      webp          = true
      webp_quality  = 85
      jpeg_type     = "auto"
      jpeg_quality  = 85
      upscale       = false
      allow_video   = false
    }
  }

  force_destroy = false

  lifecycle {
    precondition {
      condition     = !var.fastly_image_optimizer || var.fastly_shield != ""
      error_message = "The Image Optimizer resizes photos at the shield POP: set fastly_shield (sydney-au, nearest the bucket and Cloud Run), or set fastly_image_optimizer = false."
    }
  }
}

# certificates for both addresses, renewed by Fastly (the DNS records to add are in the outputs)
resource "fastly_tls_subscription" "site" {
  domains               = [var.domain, "www.${var.domain}"]
  certificate_authority = "certainly"
  depends_on            = [fastly_service_vcl.site]
}

# Open, the first time; changed by hand on Fastly's own page (Resources, Dictionaries), or not at all. Terraform never looks again, so an apply
# can't open it behind somebody's back.
resource "fastly_service_dictionary_items" "doors" {
  service_id    = fastly_service_vcl.site.id
  dictionary_id = one([for x in fastly_service_vcl.site.dictionary : x.dictionary_id if x.name == "doors"])
  items         = { shut = "no" }
  manage_items  = false
}
