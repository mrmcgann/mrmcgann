// The database on Google Cloud (stage 6, part 1; register section 78): production's base is the tests' base but for
// the three things AlloyDB can't or needn't do (Data/base.sql says which); the API's image carries the base and every
// migration and runs the database jobs; CI builds that image from the root and runs its migrate job; and Terraform's
// job, logins and secrets are the ones the API and the jobs expect.
import fs from 'fs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const exists = (p) => fs.existsSync(new URL(`../../${p}`, import.meta.url));

// ---- production's base: the tests' own, but for its three differences (each named in its header)
const code = (sql) => sql.split('\n').filter((l) => !l.startsWith('--')).join('\n');
const prod = read('api/src/Tyrebiter.Api/Data/base.sql');
const test = read('tests/db/supabase_base.sql');
const asProd = code(test)
  // 1. Supabase's server role skips row security; AlloyDB's can't be given it (the migrator's policies instead)
  .replace('create role service_role nologin noinherit bypassrls;', 'create role service_role nologin noinherit;')
  .replace('alter role service_role bypassrls;\n', '')
  // 2. a two-step factor's secret isn't kept
  .replace("status text not null default 'unverified', secret text, created_at", "status text not null default 'unverified', created_at")
  // 3. Realtime's broadcast does nothing (and nothing records it)
  .replace('create table if not exists realtime.sent (topic text, event text, payload jsonb, private boolean, at timestamptz default clock_timestamp());\n', '')
  .replace("language sql as $$ insert into realtime.sent (topic, event, payload, private) values (topic, event, payload, private) $$;", () => 'language sql as $$ select $$;');
ok('base: production\'s is the tests\' but for the three differences', code(prod) === asProd,
  code(prod).split('\n').filter((l, i) => l !== asProd.split('\n')[i]).slice(0, 3));
ok('base: the tests\' gives Supabase\'s server role its BYPASSRLS, production\'s never', /alter role service_role bypassrls;/.test(test) && !/bypassrls/i.test(code(prod)));
ok('base: its header names the three differences', /service_role has no BYPASSRLS/.test(prod) && /factor's secret isn't kept/.test(prod) && /realtime\.send\(\) does nothing/.test(prod));

// ---- the image carries the base and every migration, and runs the jobs
const csproj = read('api/src/Tyrebiter.Api/Tyrebiter.Api.csproj');
ok('image: the base and the migrations are embedded where the migrator reads them',
  csproj.includes('<EmbeddedResource Include="Data/base.sql" LogicalName="database/base.sql" />')
  && csproj.includes('<EmbeddedResource Include="../../../supabase/migrations/*.sql" LogicalName="migrations/%(Filename)%(Extension)" />'));
const migrator = read('api/src/Tyrebiter.Api/Data/Migrator.cs');
ok('image: the migrator reads them by those names', migrator.includes('Read("database/base.sql")') && migrator.includes('"migrations/"'));
const migrations = fs.readdirSync(new URL('../../supabase/migrations/', import.meta.url));
ok('image: every migration is named as the migrator reads it (<14 digits>_<name>.sql), each version once',
  migrations.every((f) => /^\d{14}_[a-z0-9_]+\.sql$/.test(f)) && new Set(migrations.map((f) => f.slice(0, 14))).size === migrations.length,
  migrations.filter((f) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(f)));
const program = read('api/src/Tyrebiter.Api/Program.cs');
ok('image: its first argument names a database job, before the web server starts',
  program.indexOf('DatabaseJobs.Names.Contains(args[0])') > 0 && program.indexOf('DatabaseJobs.Names.Contains(args[0])') < program.indexOf('WebApplication.CreateBuilder(args)'));
const jobs = read('api/src/Tyrebiter.Api/Data/DatabaseJobs.cs');
ok('image: the jobs are migrate, move, compare and live', jobs.includes('Names = ["migrate", "move", "compare", "live"]'));
const dockerfile = read('api/Dockerfile');
ok('image: built from the root, with the migrations beside the API as the project names them',
  dockerfile.includes('docker build -f api/Dockerfile -t tyrebiter-api .') && dockerfile.includes('COPY supabase/migrations/ /src/supabase/migrations/')
  && dockerfile.includes('WORKDIR /src/api') && dockerfile.includes('COPY api/src/ src/'));
const ignore = read('api/Dockerfile.dockerignore');
ok('image: Docker gets only the API\'s code and the migrations (never the website, apps, infrastructure, tests or secrets)',
  ignore.split('\n').filter((l) => l && !l.startsWith('#')).join(' ') === '* !api/Directory.Build.props !api/nuget.config !api/Tyrebiter.slnx !api/src/ !supabase/migrations/ **/bin/ **/obj/');
ok('image: no ignore file of its own for the old way (the api folder alone)', !exists('api/.dockerignore'));
const ci = read('.github/workflows/rebuild.yml');
ok('CI: builds the image from the root and runs its migrate job twice (the second with nothing to do)',
  ci.includes('docker build -f api/Dockerfile --build-arg RELEASE=${{ github.sha }} -t tyrebiter-api .')
  && (ci.match(/tyrebiter-api migrate/g) ?? []).length === 2 && ci.includes('grep -q "^Up to date: 0 migrations run now"')
  && !ci.includes('-t tyrebiter-api api/'));

// ---- Terraform: the job, the logins and the secrets the API and the jobs expect
const db = read('infra/database.tf');
const secrets = read('infra/secrets.tf');
const login = migrator.match(/public const string ApiLogin = "([a-z_]+)";/)?.[1];
ok('Terraform: the API\'s own login is the one the migrator lets act as each caller', login === 'tyrebiter_api' && db.includes(`user_id    = "${login}"`));
ok('Terraform: AlloyDB on the PostgreSQL the tests run on (CI\'s postgres:16)', db.includes('database_version = "POSTGRES_16"') && ci.includes('image: postgres:16'));
ok('Terraform: the database job runs the API\'s image, migrate by default, never again by itself',
  /resource "google_cloud_run_v2_job" "database"/.test(db) && db.includes('args  = ["migrate"]') && db.includes('max_retries = 0') && db.includes('image = var.api_image'));
for (const [env, secret] of [['ConnectionStrings__Database', 'database-admin-url'], ['ConnectionStrings__Source', 'supabase-database-url'], ['Move__SourceCa', 'supabase-database-ca']])
  ok(`Terraform: the job's ${env} is the ${secret} secret`, new RegExp(`name = "${env}"\\s*\\n\\s*value_source \\{\\s*\\n\\s*secret_key_ref \\{\\s*\\n\\s*secret\\s*= google_secret_manager_secret\\.all\\["${secret}${secret === 'database-admin-url' ? '\\$\\{each\\.value\\.tail\\}' : ''}"\\]`).test(db));
ok('Terraform: only the jobs read the jobs\' secrets (never the API)',
  /"database-admin-url" = "jobs"/.test(secrets) && /"supabase-database-url" = "jobs"/.test(secrets) && /"supabase-database-ca"  = "jobs"/.test(secrets)
  && secrets.includes('for_each  = { for k, v in local.secrets : k => v if v == "jobs" }') && secrets.includes('serviceAccount:${google_service_account.database.email}'));
ok('Terraform: the API connects as its own login to the tyrebiter database, the jobs as postgres',
  /"database_url"[\s\S]*?Username=\$\{google_alloydb_user\.api\.user_id\};Password=\$\{random_password\.database_api\.result\};Database=tyrebiter;/.test(secrets)
  && /"database_admin_url"[\s\S]*?Username=postgres;Password=\$\{random_password\.database\.result\};Database=tyrebiter;/.test(secrets));
const run = read('infra/run.tf');
// (each city's reads its own: "database-url" in Sydney, "database-url-melbourne" in Melbourne: cities.tf)
ok('Terraform: the API still reads its connection from database-url', run.includes('secret  = google_secret_manager_secret.all["database-url${each.value.tail}"].secret_id') && /sydney = \{ region = var\.region, tail = "",/.test(read('infra/cities.tf')));

// ---- the README walks through it
const readme = read('infra/README.md');
ok('README: the database is made by the job, never by hand from the tests\' base',
  readme.includes('gcloud run jobs execute database --region=australia-southeast1 --wait') && !readme.includes('tests/db/supabase_base.sql'));
ok('README: the move\'s steps (rehearse, compare, live) and Supabase\'s certificate',
  ['--args=move', '--args=compare', '--args=live', 'supabase-database-ca', 'SSL Mode=VerifyFull'].every((w) => readme.includes(w)));

console.log(`database: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
