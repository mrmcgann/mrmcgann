# Only what we built can ever run (CLAUDE.md, "Security"). Every server and job here runs an image by what's in it (…@sha256:…), and Google
# won't start one that hasn't been signed as built from main, once every check had passed: whoever got into the registry, or took the account
# that puts versions up, could put nothing of their own in front of anyone. Only the workflow that builds them can have one signed
# (.github/workflows/ship.yml: an account of its own, from main alone), with a key that never leaves Google. Without github_repo there's
# nobody to sign them, so anything in our own registry may run.
#
# When it's an emergency and the signing itself is what's broken: infra/README.md, "Nothing will start: it isn't signed".
locals {
  signed = var.github_repo != ""
}

resource "google_kms_key_ring" "signing" {
  count    = local.signed ? 1 : 0
  name     = "tyrebiter-signing"
  location = var.region

  depends_on = [google_project_service.apis]
}

resource "google_kms_crypto_key" "images" {
  count    = local.signed ? 1 : 0
  name     = "images"
  key_ring = google_kms_key_ring.signing[0].id
  purpose  = "ASYMMETRIC_SIGN"

  version_template {
    algorithm        = "EC_SIGN_P256_SHA256"
    protection_level = "SOFTWARE"
  }

  # (without it nothing that's already running could be started again)
  lifecycle {
    prevent_destroy = true
  }
}

data "google_kms_crypto_key_version" "images" {
  count      = local.signed ? 1 : 0
  crypto_key = google_kms_crypto_key.images[0].id
}

resource "google_container_analysis_note" "built" {
  count = local.signed ? 1 : 0
  name  = "built-by-us"

  attestation_authority {
    hint {
      human_readable_name = "Built from main by GitHub, once every check had passed"
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_binary_authorization_attestor" "built" {
  count = local.signed ? 1 : 0
  name  = "built-by-us"

  attestation_authority_note {
    note_reference = google_container_analysis_note.built[0].name

    public_keys {
      id = data.google_kms_crypto_key_version.images[0].id
      pkix_public_key {
        public_key_pem      = data.google_kms_crypto_key_version.images[0].public_key[0].pem
        signature_algorithm = data.google_kms_crypto_key_version.images[0].public_key[0].algorithm
      }
    }
  }
}

resource "google_binary_authorization_policy" "only_ours" {
  # (what Google runs of its own accord is Google's to check)
  global_policy_evaluation_mode = "ENABLE"

  # what everything starts from, before there's a first version of ours to put there (var.api_image)
  admission_whitelist_patterns {
    name_pattern = "us-docker.pkg.dev/cloudrun/container/hello"
  }

  default_admission_rule {
    evaluation_mode         = local.signed ? "REQUIRE_ATTESTATION" : "ALWAYS_ALLOW"
    enforcement_mode        = "ENFORCED_BLOCK_AND_AUDIT_LOG"
    require_attestations_by = local.signed ? [google_binary_authorization_attestor.built[0].name] : []
  }

  depends_on = [google_project_service.apis]
}

# ---- GitHub, signing what it's built

resource "google_kms_crypto_key_iam_member" "ship" {
  count         = local.signed ? 1 : 0
  crypto_key_id = google_kms_crypto_key.images[0].id
  role          = "roles/cloudkms.signerVerifier"
  member        = "serviceAccount:${google_service_account.ship[0].email}"
}

resource "google_container_analysis_note_iam_member" "ship" {
  count  = local.signed ? 1 : 0
  note   = google_container_analysis_note.built[0].name
  role   = "roles/containeranalysis.notes.attacher"
  member = "serviceAccount:${google_service_account.ship[0].email}"
}

resource "google_project_iam_member" "ship_signs" {
  for_each = local.signed ? toset(["roles/containeranalysis.occurrences.editor", "roles/binaryauthorization.attestorsViewer"]) : toset([])
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.ship[0].email}"
}
