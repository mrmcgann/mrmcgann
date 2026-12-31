# Tyrebiter's infrastructure, the way the reference site runs its own: Google Cloud (Cloud Run, AlloyDB for PostgreSQL, Cloud
# Storage, Pub/Sub, BigQuery) behind Fastly (CDN and web application firewall). Everything is code: no clicking.
# See README.md for what to set up first and how to apply it.
terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.1"
    }
    fastly = {
      source  = "fastly/fastly"
      version = "~> 10.5"
    }
  }

  # The state lives in a bucket made once by hand (README.md, step 2), never on a laptop.
  backend "gcs" {
    prefix = "terraform/state"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# FASTLY_API_KEY comes from the environment (README.md)
provider "fastly" {}
