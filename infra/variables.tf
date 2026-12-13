variable "project_id" {
  description = "The Google Cloud project for production (made by hand, with billing on: README.md, step 1)."
  type        = string
}

variable "region" {
  description = "Where everything runs: Sydney, closest to most Australian buyers and sellers."
  type        = string
  default     = "australia-southeast1"
}

variable "domain" {
  description = "The site's address."
  type        = string
  default     = "tyrebiter.com.au"
}

variable "api_image" {
  description = "The API's first image. After that, each deploy from CI sets the image; Terraform leaves it alone."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "web_image" {
  description = "The website's first image (as api_image)."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "api_min_instances" {
  description = "API instances kept warm at all times (more than one, in different zones, so one failing isn't an outage)."
  type        = number
  default     = 2
}

variable "api_max_instances" {
  description = "The most API instances Cloud Run may start in a rush (each serves up to 80 requests at once)."
  type        = number
  default     = 200
}

variable "web_min_instances" {
  description = "Website instances kept warm at all times."
  type        = number
  default     = 2
}

variable "web_max_instances" {
  description = "The most website instances Cloud Run may start."
  type        = number
  default     = 100
}

variable "database_cpus" {
  description = "vCPUs for the database's primary (AlloyDB, with a standby in another zone). The database is the biggest cost: start at 4 and grow with the traffic (no downtime)."
  type        = number
  default     = 4
}

variable "read_pool_nodes" {
  description = "Read-only database copies that take the public browsing load. None until the traffic needs them; add them with no downtime."
  type        = number
  default     = 0
}

variable "fastly_shield" {
  description = "The Fastly POP that shields Cloud Run (the one nearest Sydney; see Fastly's list of shield POPs). Empty: no shield."
  type        = string
  default     = ""
}

variable "stripe_publishable_key" {
  description = "Stripe's publishable key (pk_live_…): public, so not a secret. Empty keeps card payments off in the apps."
  type        = string
  default     = ""
}

variable "twilio_account_sid" {
  description = "Twilio's account SID (AC…), for the mobile check. Not a secret (the auth token is, in Secret Manager). Empty keeps the mobile check off."
  type        = string
  default     = ""
}

variable "twilio_verify_sid" {
  description = "The Twilio Verify service that sends the mobile check's codes (VA…)."
  type        = string
  default     = ""
}

variable "twilio_messaging_service_sid" {
  description = "The Twilio Messaging Service staff alerts are texted from (MG…; the registered \"Tyrebiter\" sender). Members are never texted."
  type        = string
  default     = ""
}

variable "sms_from" {
  description = "The number staff alerts are texted from when there's no Messaging Service (+61…)."
  type        = string
  default     = ""
}

variable "email_from" {
  description = "Who emails come from (a sender verified in Resend)."
  type        = string
  default     = "Tyrebiter <hello@tyrebiter.com.au>"
}
