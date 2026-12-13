# Production on Google Cloud and Fastly

Everything Tyrebiter runs on, as Terraform: the network, the database (AlloyDB), the API and the website (Cloud Run),
files (Cloud Storage), images (Artifact Registry), secrets (Secret Manager), queues (Pub/Sub), reporting (BigQuery),
the clock (Cloud Scheduler) and the edge (Fastly). Nothing is set up by clicking, so it can be rebuilt from here.
`docs/rebuild-plan.md` says why it's built this way.

## Setting it up (once)

1. **A Google Cloud project** for production, with billing on. Its id goes in `terraform.tfvars`
   (copy `terraform.tfvars.example`; that file is never committed).
2. **A bucket for Terraform's state** (so the record of what exists is never on one laptop):
   `gcloud storage buckets create gs://PROJECT-terraform --location=australia-southeast1 --uniform-bucket-level-access`
   then `gcloud storage buckets update gs://PROJECT-terraform --versioning`.
3. **Apply**: with a Fastly API token in `FASTLY_API_KEY`,
   `terraform init -backend-config="bucket=PROJECT-terraform"` then `terraform plan` and `terraform apply`.
4. **The secrets Terraform can't make**: add each value once, straight into Secret Manager (never into a file):
   `printf '%s' "VALUE" | gcloud secrets versions add NAME --data-file=-` for `jwt-secret`, `stripe-secret-key`,
   `stripe-webhook-secret`, `twilio-auth-token` and `resend-api-key` (for a service you don't use yet, the word
   `none`: the API treats it as not set, so card payments stay off, the mobile check runs only in test mode and emails
   go to the log). Terraform makes and fills `database-url`, `edge-secret` and `link-secret` (which signs the links in
   emails) itself.
5. **The database**: run the same files the tests run, in order, through the AlloyDB Auth Proxy:
   `tests/db/supabase_base.sql` (the sign-in schema, until sign-in moves in phase 4), then every file in
   `supabase/migrations`.
6. **The first images** come from CI (`gcloud run deploy api --image ...`, the same for `web`); after that every
   deploy is CI's, and Terraform never rolls an image back.
7. **DNS**: when it's time to go live, point `tyrebiter.com.au` and `www` at Fastly and add the certificate
   records from `terraform output certificate_challenges`.
8. **The clock**: the two Cloud Scheduler jobs (`clock`, `sender`) start paused. Resume them once the API sends email
   (a Resend key in Secret Manager); every step is safe to run twice at once, so they can overlap the website's clock
   until it's switched off. They call Cloud Run directly with the clock's Google-signed token, which the API checks.

## What it costs to run

The database is the biggest cost: it starts at 4 vCPUs with a standby in a second zone and no read-only copies
(`database_cpus`, `read_pool_nodes`), and grows with the traffic without downtime. Cloud Run keeps two instances of
each service warm (`*_min_instances`) and adds more in a rush. Fastly's Next-Gen WAF and DDoS protection are on
Fastly's quote.

## Checks

CI runs `terraform fmt -check -recursive`, `terraform init -backend=false` and `terraform validate` on every change.
