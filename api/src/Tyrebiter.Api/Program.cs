using System.Text;
using System.Text.Json;
using System.Threading.RateLimiting;
using Google.Cloud.Storage.V1;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Tyrebiter.Api;
using Tyrebiter.Api.Backups;
using Tyrebiter.Api.Cities;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Early;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Maps;
using Tyrebiter.Api.Search;
using Tyrebiter.Api.Security;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;

// The Tyrebiter API: one service for the website (Angular), the iPhone app (Swift) and the Android app (Kotlin), the way
// the reference site runs: C# on .NET, on Google Cloud Run, behind Fastly, on a PostgreSQL database (AlloyDB). The money, bidding
// and privacy rules live in the database (supabase/migrations); this service checks who's asking and passes it on.
// The database's own jobs (Data/DatabaseJobs.cs) run from this image too, as the Cloud Run job "database"
// (infra/database.tf): its first argument names one (migrate, move, compare, live), set by environment variables
// or as --ConnectionStrings:Database=… after it.
if (args.Length > 0 && DatabaseJobs.Names.Contains(args[0]))
{
    var jobs = new ConfigurationBuilder().AddEnvironmentVariables().AddCommandLine(args[1..]).Build();
    Environment.ExitCode = await DatabaseJobs.RunAsync(args[0], jobs, Console.WriteLine);
    return;
}

// So does the updater, which puts new versions up and back (Updates/UpdateJob.cs; the Cloud Run job "update", infra/update.tf).
if (args is [UpdateJob.Name, var command, .. var given] && UpdateJob.Commands.Contains(command))
{
    var how = new ConfigurationBuilder().AddEnvironmentVariables().AddCommandLine(given).Build();
    Environment.ExitCode = await UpdateJob.RunAsync(command, how, Console.WriteLine);
    return;
}

// And the jobs that look after the backup city and the backups (Cities/CityJob.cs, Backups/BackupJob.cs; infra/cities.tf).
if (args is [CityJob.Name, var cityCommand, .. var cityGiven] && CityJob.Commands.Contains(cityCommand))
{
    var how = new ConfigurationBuilder().AddEnvironmentVariables().AddCommandLine(cityGiven).Build();
    Environment.ExitCode = await CityJob.RunAsync(cityCommand, how, Console.WriteLine);
    return;
}
if (args is [BackupJob.Name, var backupCommand, .. var backupGiven] && BackupJob.Commands.Contains(backupCommand))
{
    var how = new ConfigurationBuilder().AddEnvironmentVariables().AddCommandLine(backupGiven).Build();
    Environment.ExitCode = await BackupJob.RunAsync(backupCommand, how, Console.WriteLine);
    return;
}

// CI's question to the image before it's used: can it draw our map pictures (Skia's library and the lettering are in it)?
if (args is ["draw-check"])
{
    Console.WriteLine($"It can draw: {Tyrebiter.Api.Maps.MapPainter.Check()} bytes");
    return;
}

var builder = WebApplication.CreateBuilder(args);
CloudLines.Use(builder.Logging);
builder.WebHost.ConfigureKestrel((o) =>
{
    // The server never names itself in its answers (the reference site's don't either).
    o.AddServerHeader = false;
    // Whoever's in front of us keeps its connections open and asks again and again on each: never closed by us first, as now and then that
    // would be the very moment one's used again, and what was asked would be lost (the website's: web/src/connections.ts)
    o.Limits.KeepAliveTimeout = TimeSpan.FromSeconds(620);
});
var config = builder.Configuration;

// This image as the live service, and nothing else (LiveServer.cs; infra/live.tf)
if (LiveServer.Wanted(config))
{
    Safe.Check(config, builder.Environment.IsProduction(), onlyLive: true);
    await LiveServer.Build(builder).RunAsync();
    return;
}

// the live site never starts with one of its own locks left open (Security/Safe.cs)
Safe.Check(config, builder.Environment.IsProduction());

// The database: a few connections each for public reads, everyone else and the clock (Data/DbPools.cs), and what's kept in
// memory counted in megabytes.
LiveServer.Stop(builder.Services);
builder.Services.Configure<DbOptions>(config.GetSection("Db"));
builder.Services.AddSingleton<DbPools>();
// which city's in charge, when there are two (Cities/InCharge.cs, migration 179): nothing's changed in the other one
builder.Services.AddCity(config);
// what's most private is sealed with a key the database never has (Security/Vault.cs, migration 183)
builder.Services.Configure<VaultOptions>(config.GetSection("Vault"));
builder.Services.PostConfigure<VaultOptions>((o) =>
{
    o.Key = Set(o.Key);
    o.Old = Set(o.Old);
});
builder.Services.AddSingleton<Vault>();
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<KeptDesk>();
// sessions that have ended, and what our team's shut in a hurry, which every server hears of within a second or so (migrations 181 and 184);
// and alarms: what only somebody who's got in would do (Security/Alarms.cs, infra/watched.tf)
builder.Services.Configure<SecurityOptions>(config.GetSection("Security"));
builder.Services.AddSingleton<EndedSessions>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<EndedSessions>());
builder.Services.AddSingleton<Evenly>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<Evenly>());
builder.Services.Configure<AlarmOptions>(config.GetSection("Alarms"));
builder.Services.PostConfigure<AlarmOptions>((o) => o.Secret = Set(o.Secret));
builder.Services.AddSingleton<Alarms>();
builder.Services.AddSingleton<RealSessions>();
builder.Services.AddSingleton<SecurityWatch>();
// a listing that changes is on every screen that shows it a moment later (Data/LiveTeller.cs; Services/LiveHub.cs answers them:
// here in development and the tests, and in production on a service of its own, so nothing here listens until somebody asks it)
builder.Services.AddSingleton<LiveTeller>();
LiveServer.AddHub(builder.Services, config);
// a look at the database a second, so one that's stuck is known at once and left alone (Data/DbPulse.cs), and the record of
// whether people could bid that auctions are held to (Services/SiteMinutes.cs, migration 176)
builder.Services.Configure<PulseOptions>(config.GetSection("Pulse"));
builder.Services.AddSingleton<SiteMinutes>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<SiteMinutes>());
builder.Services.AddHostedService<DbPulse>();
// what this version answers, which a new one is held to as it goes up (Services/VersionNumbers.cs, migration 178)
builder.Services.AddSingleton<VersionNumbers>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<VersionNumbers>());
// what people do here and whether it works, minute by minute (Early/Journeys.cs, migration 180)
builder.Services.AddSingleton<Tyrebiter.Api.Early.Journeys>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<Tyrebiter.Api.Early.Journeys>());
builder.Services.AddMemoryCache((o) => o.SizeLimit = Math.Clamp(config.GetValue("Cache:Megabytes", 192), 16, 8192) * 1024L * 1024L);
builder.Services.AddSingleton<PublicCache>();
builder.Services.Configure<SiteOptions>(config.GetSection("Site"));
builder.Services.Configure<OutboxOptions>(config.GetSection("Outbox"));
builder.Services.Configure<SignedLinkOptions>(config.GetSection("Links"));
// what's counted as people look around, written together once a second (Services/Tally.cs)
builder.Services.Configure<TallyOptions>(config.GetSection("Tally"));
builder.Services.AddSingleton<Tally>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<Tally>());
builder.Services.AddSingleton<Settings>();
builder.Services.AddSingleton<MemberSeen>();
builder.Services.AddSingleton<Limits>();
// bids on one listing wait for each other here, holding nothing (Services/Turns.cs)
builder.Services.AddSingleton<Turns>();
builder.Services.AddSingleton<SignedLinks>();
builder.Services.AddSingleton<Outbox>();
builder.Services.AddSingleton<Notices>();
builder.Services.AddSingleton<Sales>();
builder.Services.AddSingleton<ListingFees>();
builder.Services.AddSingleton<HealthMarks>();
builder.Services.AddSingleton<StoreBilling>();
// monthly invoicing for businesses (migration 82): Stripe for saving a way to pay and taking what's owing
builder.Services.AddSingleton<Invoicing>();
builder.Services.AddSingleton<AutoPay>();
builder.Services.AddSingleton<FeeRefunds>();
builder.Services.AddSingleton<SuggestEmails>();
builder.Services.AddSingleton<DiscoverEmails>();
builder.Services.AddSingleton<ErrorReports>();
builder.Services.AddSingleton<Partners>();
builder.Services.AddHttpContextAccessor();
// a secret that's set: "none" is how a service not used yet is left in Secret Manager (infra/README.md, step 4)
static string Set(string? value) => value is { Length: > 0 } && value != "none" ? value : "";

// The companies we ask things of, watched (Services/Outside.cs, migration 176): each has so long to answer and so many calls
// at once, and one that's stopped answering is left alone, so it only ever costs what it does for us, never the rest. Every
// client goes through it, whoever makes it; who each company is, what stops without it and what members are told are
// src/lib/outside.ts'.
builder.Services.AddSingleton((sp) => new Outside(OutsideCompanies.From(config), sp.GetRequiredService<ILogger<Outside>>()));
builder.Services.AddTransient<OutsideHandler>();
builder.Services.Configure<OutsideOptions>(config.GetSection("Outside"));
builder.Services.AddSingleton<OutsideWatch>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<OutsideWatch>());
builder.Services.ConfigureHttpClientDefaults((c) => c.ConfigurePrimaryHttpMessageHandler(() => Outside.Handler()).AddHttpMessageHandler<OutsideHandler>());
builder.Services.AddHttpClient("probe", (c) => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddHttpClient("outbox", (c) => c.Timeout = TimeSpan.FromSeconds(25));

// card payments through Stripe (its checkout page and card sheet); without a key they're off
var stripeKey = Set(config["Stripe:SecretKey"]);
builder.Services.AddHttpClient("stripe", (c) => c.Timeout = TimeSpan.FromSeconds(60));
if (stripeKey.Length == 0) builder.Services.AddSingleton<IPayments, NoPayments>();
else builder.Services.AddSingleton<IPayments>((sp) => new StripePayments(new Stripe.StripeClient(stripeKey, httpClient: new SteadyStripe(sp.GetRequiredService<IHttpClientFactory>().CreateClient("stripe")))));
builder.Services.AddSingleton<PaymentFinder>();
// Google's own library, through the same watch
static StorageClient Storage(IServiceProvider sp) => new StorageClientBuilder { HttpClientFactory = new OutsideGoogle(sp.GetRequiredService<Outside>()) }.Build();
// listing photos: Cloud Storage in production (the media bucket), or the Next.js site's Supabase Storage meanwhile
var mediaBucket = config["Media:Bucket"];
var supabaseUrl = config["Supabase:Url"];
var supabaseKey = Set(config["Supabase:ServiceKey"]);
if (!string.IsNullOrEmpty(mediaBucket))
{
    builder.Services.AddSingleton<IMediaStore>((sp) => new CloudStorageMedia(Storage(sp), mediaBucket, sp.GetRequiredService<ILogger<CloudStorageMedia>>()));
}
else if (!string.IsNullOrEmpty(supabaseUrl) && !string.IsNullOrEmpty(supabaseKey))
{
    builder.Services.AddHttpClient("media", (c) => c.Timeout = TimeSpan.FromSeconds(60));
    builder.Services.AddSingleton<IMediaStore>((sp) => new SupabaseMedia(sp.GetRequiredService<IHttpClientFactory>().CreateClient("media"), supabaseUrl, supabaseKey,
        sp.GetRequiredService<ILogger<SupabaseMedia>>()));
}
else
{
    builder.Services.AddSingleton<IMediaStore, NoMedia>();
}
// the status page kept apart from the site (status.<domain>): its own bucket, which Google's load balancer serves; the API
// keeps it up to date (Services/StatusSite.cs)
builder.Services.Configure<StatusSiteOptions>(config.GetSection("Status"));
var statusBucket = config["Status:Bucket"];
if (!string.IsNullOrEmpty(statusBucket)) builder.Services.AddSingleton<IStatusStore>((sp) => new CloudStatusStore(Storage(sp), statusBucket));
else builder.Services.AddSingleton<IStatusStore, NoStatusStore>();
builder.Services.AddSingleton<StatusSite>();
// our own map of Australia (Maps/), drawn for a business's page and its listings: kept in a private bucket the API reads a
// piece at a time, or a small file on this machine in development; without either nobody's offered one
var maps = config.GetSection("Maps").Get<MapOptions>() ?? new MapOptions();
if (!string.IsNullOrEmpty(maps.Bucket)) builder.Services.AddSingleton<IMapShelf>((sp) => new CloudMapShelf(Storage(sp), maps.Bucket));
else if (!string.IsNullOrEmpty(maps.File)) builder.Services.AddSingleton<IMapShelf>((_) => new LocalMapShelf(maps.File));
else builder.Services.AddSingleton<IMapShelf, NoMapShelf>();
builder.Services.AddSingleton<Atlas>();
builder.Services.AddSingleton<StoreMaps>();
// email (Resend) and the mobile check (Twilio Verify); without them, email goes to the log and test mode takes 123456
var messages = new MessageOptions
{
    ResendApiKey = Set(config["Resend:ApiKey"]), EmailFrom = config["Email:From"] is { Length: > 0 } from ? from : "Tyrebiter <hello@tyrebiter.com.au>",
    TwilioAccountSid = Set(config["Twilio:AccountSid"]), TwilioAuthToken = Set(config["Twilio:AuthToken"]), TwilioVerifySid = Set(config["Twilio:VerifySid"]),
    TwilioWhatsApp = config.GetValue<bool>("Twilio:WhatsApp"),
    TwilioMessagingServiceSid = Set(config["Twilio:MessagingServiceSid"]), TwilioFrom = Set(config["Twilio:From"]), TwilioOnCallFrom = Set(config["Twilio:OnCallFrom"]),
    ExpoAccessToken = Set(config["Push:ExpoAccessToken"]), PushDisabled = config.GetValue<bool>("Push:Disabled"),
    ApnsKeyId = config["Apns:KeyId"] ?? "", ApnsTeamId = config["Apns:TeamId"] ?? "", ApnsPrivateKey = Set(config["Apns:PrivateKey"]),
    ApnsTopic = config["Apns:Topic"] is { Length: > 0 } topic ? topic : "au.com.tyrebiter.app",
    FcmProjectId = config["Fcm:ProjectId"] ?? "", FcmServiceAccount = Set(config["Fcm:ServiceAccount"]),
};
builder.Services.AddSingleton(messages);
builder.Services.AddHttpClient("messages", (c) => c.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<IEmail>((sp) => messages.ResendApiKey.Length > 0
    ? new ResendEmail(sp.GetRequiredService<IHttpClientFactory>().CreateClient("messages"), messages, sp.GetRequiredService<ILogger<ResendEmail>>())
    : new LoggedEmail(sp.GetRequiredService<ILogger<LoggedEmail>>(), sp.GetRequiredService<IHostEnvironment>()));
// texts (staff alerts only: members are never texted) through Twilio's Messaging, and the sender
builder.Services.AddSingleton<ISms>((sp) => messages.TwilioAccountSid.Length > 0 && messages.TwilioAuthToken.Length > 0
    && (messages.TwilioMessagingServiceSid.Length > 0 || messages.TwilioFrom.Length > 0 || messages.OnCallNumber.Length > 0)
    ? new TwilioSms(sp.GetRequiredService<IHttpClientFactory>().CreateClient("messages"), messages)
    : new LoggedSms(sp.GetRequiredService<ILogger<LoggedSms>>(), sp.GetRequiredService<IHostEnvironment>()));
// pushes: the iPhone app's through Apple's own service (HTTP/2), the Android app's through Google's, the first app's
// through Expo's until it's retired
builder.Services.AddHttpClient("apns", (c) => c.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { EnableMultipleHttp2Connections = true, ConnectTimeout = TimeSpan.FromSeconds(5), PooledConnectionLifetime = TimeSpan.FromMinutes(30) });
builder.Services.AddSingleton<IPush>((sp) =>
{
    var http = sp.GetRequiredService<IHttpClientFactory>();
    return new Pushes(sp.GetRequiredService<Db>(), messages,
        [new ExpoPush(http.CreateClient("messages"), messages), new ApplePush(http.CreateClient("apns"), messages), new GooglePush(http.CreateClient("messages"), messages)]);
});
builder.Services.AddSingleton<Sender>();
// the clock: Cloud Scheduler's Google-signed token (or the cron secret), and every minute's steps
builder.Services.Configure<CronOptions>((o) =>
{
    o.Secret = Set(config["Cron:Secret"]);
    o.Audience = config["Cron:Audience"] ?? "";
    o.Invoker = config["Cron:Invoker"] ?? "";
});
builder.Services.AddHttpClient("google", (c) => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddSingleton<IGoogleKeys>((sp) => new GoogleKeys(sp.GetRequiredService<IHttpClientFactory>().CreateClient("google")));
builder.Services.AddSingleton<CronAuth>();
builder.Services.AddSingleton<Newsletter>();
// the clock's information machine: our own pages fetched from outside (Site health, the SEO audit; redirects not
// followed), IndexNow, Google Search Console (the API's own service account, or a key), Claude's summary of the week
// for the briefing (Anthropic__ApiKey; none, none), Site health and Claude Code's fixes (GitHub__Token and GitHub__Repo)
builder.Services.Configure<SeoOptions>((o) =>
{
    o.IndexNowKey = Set(config["Seo:IndexNowKey"]);
    o.SearchConsoleSite = config["Seo:SearchConsoleSite"] ?? "";
    o.GoogleServiceAccount = Set(config["Seo:GoogleServiceAccount"]);
});
builder.Services.Configure<HealthOptions>((o) => o.AlertEmail = config["Health:AlertEmail"] ?? "");
// the outside watcher (GitHub, every 5 minutes) checks in with this (POST /api/watch; register section 57)
builder.Services.Configure<WatchOptions>((o) => o.Secret = Set(config["Watch:Secret"]));
builder.Services.Configure<GitHubOptions>((o) =>
{
    o.Token = Set(config["GitHub:Token"]);
    o.Repo = config["GitHub:Repo"] ?? "";
    if (config["GitHub:ApiUrl"] is { Length: > 0 } apiUrl) o.ApiUrl = apiUrl;
    if (config["GitHub:ClaudeBot"] is { Length: > 0 } bot) o.ClaudeBot = bot;
    if (config["GitHub:Branch"] is { Length: > 0 } branch) o.Branch = branch;
    if (config["GitHub:RequiredCheck"] is { Length: > 0 } check) o.RequiredCheck = check;
});
builder.Services.AddHttpClient("site", (c) => c.Timeout = TimeSpan.FromSeconds(30)).ConfigurePrimaryHttpMessageHandler(() => Outside.Handler(redirects: false));
builder.Services.AddSingleton<ISiteFetch>((sp) => new SiteFetch(sp.GetRequiredService<IHttpClientFactory>().CreateClient("site"),
    sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>()));
builder.Services.AddHttpClient("outside", (c) => c.Timeout = TimeSpan.FromSeconds(45));
builder.Services.AddSingleton<IIndexNow>((sp) => new IndexNowClient(sp.GetRequiredService<IHttpClientFactory>().CreateClient("outside")));
// a listing's video (migration 124): YouTube's oEmbed, asked whether a seller's video plays on other sites
builder.Services.AddHttpClient("youtube", (c) => c.Timeout = TimeSpan.FromSeconds(6)).ConfigurePrimaryHttpMessageHandler(() => Outside.Handler(redirects: false));
builder.Services.AddSingleton<IVideoCheck>((sp) => new YouTubeCheck(sp.GetRequiredService<IHttpClientFactory>().CreateClient("youtube")));
builder.Services.AddSingleton<ISearchConsole>((sp) =>
{
    var o = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SeoOptions>>().Value;
    return o.SearchConsoleSite.Length > 0
        ? new GoogleSearchConsole(sp.GetRequiredService<IHttpClientFactory>().CreateClient("outside"), o.SearchConsoleSite, o.GoogleServiceAccount)
        : new NoSearchConsole();
});
builder.Services.AddSingleton<SeoEngine>();
var anthropicKey = Set(config["Anthropic:ApiKey"]);
builder.Services.AddSingleton<ISummaryWriter>((sp) => anthropicKey.Length > 0
    ? new AnthropicSummary(sp.GetRequiredService<IHttpClientFactory>().CreateClient("outside"), anthropicKey,
        config["Insights:AiModel"] is { Length: > 0 } model ? model : AnthropicSummary.DefaultModel)
    : new NoSummary());
builder.Services.AddSingleton<Insights>();
builder.Services.AddSingleton<Health>();
builder.Services.AddSingleton<IGitHub>((sp) => new GitHubClient(sp.GetRequiredService<IHttpClientFactory>().CreateClient("outside"),
    sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<GitHubOptions>>()));
builder.Services.AddSingleton<Fixes>();
// Ask Claude in Site health (the same key as the briefing; Anthropic__AskModel, Anthropic__BaseUrl), and the one-press fixes
builder.Services.Configure<AskOptions>((o) =>
{
    if (config["Anthropic:AskModel"] is { Length: > 0 } model) o.Model = model;
    if (config["Anthropic:BaseUrl"] is { Length: > 0 } url) o.BaseUrl = url;
});
// (each call says how long it'll wait: Services/AskClaude.cs)
builder.Services.AddHttpClient("claude", (c) => c.Timeout = TimeSpan.FromSeconds(240));
builder.Services.AddSingleton<IClaudeChat>((sp) => anthropicKey.Length > 0
    ? new AnthropicChat(sp.GetRequiredService<IHttpClientFactory>().CreateClient("claude"), anthropicKey, sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AskOptions>>())
    : new NoClaudeChat());
builder.Services.AddSingleton<AskClaude>();
builder.Services.AddSingleton<QuickFixes>();
// the automatic checks (migration 98): Claude looks over each listing, its photos, and every question and answer with
// the same key (Anthropic__ScreenModel; Haiku by default), and anything doubtful goes to the queue for a person
builder.Services.Configure<ScreenOptions>((o) =>
{
    if (config["Anthropic:ScreenModel"] is { Length: > 0 } model) o.Model = model;
});
builder.Services.AddSingleton<Screening>();
// search by photo (register section 82): Claude reads a buyer's photo into an ordinary search, with the same key
// (Anthropic__PhotoModel; Haiku by default, the quickest)
builder.Services.Configure<PhotoSearchOptions>((o) =>
{
    if (config["Anthropic:PhotoModel"] is { Length: > 0 } model) o.Model = model;
});
// help writing a listing (register section 92): Claude writes a listing's description from what the seller picks, with
// the same key (Anthropic__DescribeModel; Haiku by default)
builder.Services.Configure<DescribeOptions>((o) =>
{
    if (config["Anthropic:DescribeModel"] is { Length: > 0 } model) o.Model = model;
});
// The search engine, the way the reference site's Search team runs search: Elasticsearch or OpenSearch, fed from the database
// (migration 69: SearchIndexer sends what changed, SearchService asks it and reads the listings back from the database).
// Without Search:Url (or with "none" in Secret Manager) search is the database's own, as before.
builder.Services.Configure<SearchEngineOptions>(config.GetSection("Search"));
builder.Services.PostConfigure<SearchEngineOptions>((o) =>
{
    o.Url = Set(o.Url);
    o.ApiKey = Set(o.ApiKey);
    o.Username = Set(o.Username);
    o.Password = Set(o.Password);
});
builder.Services.AddHttpClient("search", (c) => c.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<ISearchEngine>((sp) => sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SearchEngineOptions>>().Value is { Enabled: true } o
    ? new HttpSearchEngine(sp.GetRequiredService<IHttpClientFactory>().CreateClient("search"), o)
    : new NoSearchEngine());
builder.Services.AddSingleton<SearchService>();
// what's for sale, in this server's memory, followed second by second (LiveFeed), and the cards it's shown as
builder.Services.Configure<LiveOptions>(config.GetSection("Live"));
builder.Services.AddSingleton<LiveIndex>();
builder.Services.AddSingleton<ListCards>();
builder.Services.AddSingleton<LiveFeed>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<LiveFeed>());
builder.Services.AddSingleton<Warmup>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<Warmup>());
builder.Services.AddSingleton<PlaceList>();
builder.Services.AddSingleton<SearchIndexer>();
builder.Services.AddSingleton<StripeMatching>();
// stock uploads and dealer feeds (migration 77): photos and feeds fetched only from the public internet
builder.Services.AddSingleton<IWebFetch>((_) => new GuardedWebFetch($"Tyrebiter/1.0 (+{builder.Configuration["Site:SiteUrl"] ?? ""}/help)"));
builder.Services.AddSingleton<StockImport>();
// a business's own online shop (migration 139): Tyrebiter's Shopify app and WooCommerce's keys, each shop reached only on
// the public internet, its tokens sealed (Shops__TokenKey); "none" in Secret Manager leaves Shopify off
builder.Services.Configure<ShopOptions>(config.GetSection("Shops"));
builder.Services.PostConfigure<ShopOptions>((o) =>
{
    o.ShopifyClientId = Set(o.ShopifyClientId);
    o.ShopifyClientSecret = Set(o.ShopifyClientSecret);
    o.TokenKey = Set(o.TokenKey);
});
builder.Services.AddSingleton<ShopVault>();
builder.Services.AddSingleton<IShopWeb>((_) => new GuardedShopWeb($"Tyrebiter/1.0 (+{builder.Configuration["Site:SiteUrl"] ?? ""}/help)"));
builder.Services.AddSingleton<ShopSync>();
builder.Services.AddSingleton<SpinStore>();
builder.Services.AddSingleton<SpinBlurer>();
builder.Services.AddSingleton<ListingOfferDesk>();
// new versions (migration 178; Updates/Updater.cs puts them up, from a job of its own): the API can only send for it, once
// Terraform has made it (Update__Project)
builder.Services.Configure<UpdateOptions>(config.GetSection("Update"));
builder.Services.AddHttpClient("updates", (c) => c.Timeout = TimeSpan.FromSeconds(25));
if (config["Update:Project"] is { Length: > 0 })
    builder.Services.AddSingleton<IUpdateStart>((sp) => new CloudUpdateStart(sp.GetRequiredService<IHttpClientFactory>().CreateClient("updates"), sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<UpdateOptions>>()));
else builder.Services.AddSingleton<IUpdateStart, NoUpdateStart>();
builder.Services.AddSingleton<UpdateStarter>();
// the backup city (migration 179): the jobs that keep it ready, move everyone and look after the backups
builder.Services.AddCityJobs(config);
// the background blur for 360° spins (migration 144; register section 93): Google Cloud Vision's object localization,
// signed in as the API's own service account (Vision__On "true" from Terraform once vision.googleapis.com is enabled;
// Vision__ServiceAccount, a key's JSON, only off Google Cloud). Without it, the blur isn't offered.
var vision = new VisionOptions
{
    On = string.Equals(config["Vision:On"], "true", StringComparison.OrdinalIgnoreCase),
    ServiceAccount = Set(config["Vision:ServiceAccount"]),
};
if (config["Vision:Endpoint"] is { Length: > 0 } visionAt) vision.Endpoint = visionAt;
builder.Services.AddHttpClient("vision", (c) => c.Timeout = TimeSpan.FromSeconds(25));
builder.Services.AddSingleton<IVehicleFinder>((sp) => vision.On
    ? new VisionVehicleFinder(sp.GetRequiredService<IHttpClientFactory>().CreateClient("vision"), vision)
    : new NoVehicleFinder());
// background checks on vehicle listings (migration 157; register section 111): the supplier that may read NEVDIS and the
// PPSR for us, once one's chosen (IVehicleChecks). Until then there's none, so nothing's asked for, sold or shown;
// Checks__Supplier "test" (never on the live site) gives made-up answers for development.
builder.Services.Configure<CheckOptions>(config.GetSection("Checks"));
builder.Services.AddSingleton<IVehicleChecks>((sp) =>
    string.Equals(config["Checks:Supplier"], "test", StringComparison.OrdinalIgnoreCase) && sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode
        ? new TestVehicleChecks() : new NoVehicleChecks());
builder.Services.AddSingleton<VehicleState>();
builder.Services.AddSingleton<BackgroundChecks>();
// vehicle history reports to buy (migration 160; register section 114), from the same supplier or another (IVehicleReports);
// Checks__Reports "test" (never on the live site) gives made-up ones for development. And what a member buys on its own:
// one of those, or another background check on their listing (migration 159).
builder.Services.AddSingleton<IVehicleReports>((sp) =>
    string.Equals(config["Checks:Reports"], "test", StringComparison.OrdinalIgnoreCase) && sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode
        ? new TestVehicleReports() : new NoVehicleReports());
builder.Services.AddSingleton<VehicleReports>();
// shipping estimates and Book a courier (migration 162; register section 116): the company that books couriers for us, once
// one's chosen (ICourier). Until then there are no estimates and nothing to book. Couriers__Supplier "transdirect" with its key
// (Couriers__Demo "true" for its practice mode, never while members pay with real money), or "test" (never on the live site) for
// made-up answers in development.
builder.Services.Configure<CourierOptions>(config.GetSection("Couriers"));
builder.Services.PostConfigure<CourierOptions>((o) => o.RealMoney = stripeKey.StartsWith("sk_live", StringComparison.Ordinal));
builder.Services.AddHttpClient("courier", (c) => c.Timeout = TimeSpan.FromSeconds(25)).ConfigurePrimaryHttpMessageHandler(() => Outside.Handler(redirects: false));
builder.Services.AddSingleton<ICourier>((sp) => config["Couriers:Supplier"]?.ToUpperInvariant() switch
{
    "TRANSDIRECT" => ActivatorUtilities.CreateInstance<TransdirectCourier>(sp),
    "TEST" when sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode => new TestCourier(sp.GetService<TimeProvider>()),
    _ => new NoCourier(),
});
builder.Services.AddSingleton<CourierDesk>();
builder.Services.AddSingleton<ServiceSales>();
// Value my car by number plate (migration 161; register section 115): whoever values one for us, once one's chosen
// (IVehicleValuer). Until then it's by make, model and year alone, from our own sales; Checks__Valuer "test" (never on the
// live site) gives made-up answers for development.
builder.Services.AddSingleton<IVehicleValuer>((sp) =>
    string.Equals(config["Checks:Valuer"], "test", StringComparison.OrdinalIgnoreCase) && sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode
        ? new TestVehicleValuer() : new NoVehicleValuer());
builder.Services.AddSingleton<PlateValues>();
// fuel use on cars' listings (migration 158; register section 112): the Government's Green Vehicle Guide, once we've agreed
// to the Department's licence and it's connected (IFuelGuide). Until then no listing shows a figure; Fuel__Guide "test"
// (never on the live site) gives made-up ones for development.
builder.Services.AddSingleton<IFuelGuide>((sp) =>
    string.Equals(config["Fuel:Guide"], "test", StringComparison.OrdinalIgnoreCase) && sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode
        ? new TestFuelGuide() : new NoFuelGuide());
builder.Services.AddSingleton<FuelFigures>();
// Reviews & advice and the New Car Showroom (migration 168; register section 122): publishers' feeds we have permission to
// read, an article's pictures, and whoever gives us every new car's versions and prices, once there's someone (INewCarData);
// NewCars__Supplier "test" (never on the live site) gives made-up ones for development.
builder.Services.AddSingleton<ReadingState>();
builder.Services.AddSingleton<ArticlePictures>();
builder.Services.AddSingleton<ArticleFeeds>();
builder.Services.AddSingleton<INewCarData>((sp) =>
    string.Equals(config["NewCars:Supplier"], "test", StringComparison.OrdinalIgnoreCase) && sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode
        ? new TestNewCarData() : new NoNewCarData());
builder.Services.AddSingleton<NewCars>();
builder.Services.AddSingleton<Clock>();
// every server closes auctions on the second they say (Services/Closer.cs)
builder.Services.Configure<CloserOptions>(config.GetSection("Closer"));
builder.Services.AddSingleton<Closer>();
builder.Services.AddHostedService((sp) => sp.GetRequiredService<Closer>());
builder.Services.AddSingleton<IMobileCheck>((sp) => messages.TwilioAccountSid.Length > 0 && messages.TwilioAuthToken.Length > 0 && messages.TwilioVerifySid.Length > 0
    ? new TwilioVerify(sp.GetRequiredService<IHttpClientFactory>().CreateClient("messages"), messages)
    : new TestMobileCheck(sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.TestMode, messages.TwilioWhatsApp));
// our own sign-in (Auth:Provider "own"; docs/ecosystem-plan.md, stage 1), the reference site's way: passwords, second steps,
// devices and sessions in our own database (migration 70), tokens signed with Auth:SigningKey (an EC P-256 key) and
// published at /api/auth/keys, codes kept as HMACs with Auth:FactorKey. It takes over from Supabase Auth at the data
// move (docs/rebuild-plan.md, phase 4); until then this stays off.
var ownSignIn = string.Equals(config["Auth:Provider"], "own", StringComparison.OrdinalIgnoreCase);
SignInKeys? ownKeys = null;
if (ownSignIn)
{
    var signingKey = Set(config["Auth:SigningKey"]);
    var factorKey = Set(config["Auth:FactorKey"]);
    if (signingKey.Length == 0 || factorKey.Length == 0) throw new InvalidOperationException("Our own sign-in needs Auth:SigningKey and Auth:FactorKey.");
    var site = new Uri(config["Site:SiteUrl"] is { Length: > 0 } siteUrl ? siteUrl : "https://tyrebiter.com.au");
    var siteOrigin = site.GetLeftPart(UriPartial.Authority);
    ownKeys = new SignInKeys(signingKey, factorKey, config["Auth:Issuer"] is { Length: > 0 } issuer ? issuer : $"{siteOrigin}/api/auth", [Set(config["Auth:RetiredSigningKey"])]);
    builder.Services.AddSingleton(ownKeys);
    builder.Services.AddHttpClient("pwned", (c) => c.Timeout = TimeSpan.FromSeconds(3));
    builder.Services.AddSingleton<IBreachedPasswords>((sp) => config["Auth:BreachCheck"] == "off" ? new NoBreachCheck()
        : new PwnedPasswords(sp.GetRequiredService<IHttpClientFactory>().CreateClient("pwned"), sp.GetRequiredService<ILogger<PwnedPasswords>>()));
    builder.Services.AddSingleton<OwnSignIn>();
    // passwords tried by scripts (migration 181)
    builder.Services.AddSingleton<Guesses>();
    builder.Services.AddHostedService((sp) => sp.GetRequiredService<Guesses>());
    // passkeys: .NET's own checks (ASP.NET Core Identity), finding members and their passkeys in our sign-in tables. A
    // passkey belongs to the site's own domain; the Android app's origin comes from its signing fingerprints
    // (Auth:AndroidCertSha256, the ones assetlinks.json names), and any other in Auth:PasskeyOrigins (the iPhone app's
    // passkeys carry the site's own origin).
    var passkeyOrigins = new HashSet<string>([siteOrigin, .. PasskeyOrigins.Android(config["Auth:AndroidCertSha256"]),
        .. (config["Auth:PasskeyOrigins"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)], StringComparer.Ordinal);
    builder.Services.AddIdentityCore<PasskeyUser>();
    builder.Services.AddScoped<IUserStore<PasskeyUser>, PasskeyStore>();
    builder.Services.AddScoped<IPasskeyHandler<PasskeyUser>, PasskeyHandler<PasskeyUser>>();
    builder.Services.AddScoped<Passkeys>();
    builder.Services.Configure<IdentityPasskeyOptions>((o) =>
    {
        o.ServerDomain = site.Host;
        o.UserVerificationRequirement = "required";
        o.ResidentKeyRequirement = "required";
        o.ValidateOrigin = (c) => ValueTask.FromResult(!c.CrossOrigin && passkeyOrigins.Contains(c.Origin));
    });
}
// removing a member's sign-in when they delete their account: ours, or Supabase Auth's admin API while sign-in is there
builder.Services.AddSingleton<IAuthAdmin>((sp) => ownSignIn ? new OwnAuthAdmin(sp.GetRequiredService<Db>(), sp.GetRequiredService<ILogger<OwnAuthAdmin>>())
    : !string.IsNullOrEmpty(supabaseUrl) && !string.IsNullOrEmpty(supabaseKey)
        ? new SupabaseAuthAdmin(sp.GetRequiredService<IHttpClientFactory>().CreateClient("messages"), supabaseUrl, supabaseKey)
        : new NoAuthAdmin());
// signing in, joining, the codes we email and two-step sign-in (/api/auth): Supabase Auth with its secret key, each
// member's own address forwarded so its limits count per person (infra/README.md, step 4); without it, sign-in is off
builder.Services.AddHttpClient("signin", (c) => c.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton<ISignIn>((sp) => ownSignIn ? sp.GetRequiredService<OwnSignIn>()
    : !string.IsNullOrEmpty(supabaseUrl) && !string.IsNullOrEmpty(supabaseKey)
        ? new SupabaseSignIn(sp.GetRequiredService<IHttpClientFactory>().CreateClient("signin"), supabaseUrl, supabaseKey, sp.GetRequiredService<ILogger<SupabaseSignIn>>())
        : new NoSignIn());
// early warning (migration 180; CLAUDE.md, "Early warning"): our own rounds, what's going to run out, and why something's gone wrong
builder.Services.AddEarlyWarning(config);
builder.Services.ConfigureHttpJsonOptions((o) => o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);

// Members' sign-in tokens: an app's "Authorization: Bearer …", or the website's own cookie (tb_access, set by /api/auth).
// Checked against the keys the sign-in service publishes (Supabase's, from Supabase:Url, or Auth:JwksUrl), our own
// (Auth:Provider "own"), and the legacy shared secret while it's set (Auth:JwtSecret; "none" leaves it off).
var secret = Set(config["Auth:JwtSecret"]);
// (with our own sign-in, Supabase's keys only when Auth:JwksUrl names them: Supabase:Url may stay for its storage)
var keysUrl = config["Auth:JwksUrl"] is { Length: > 0 } jwks ? jwks
    : !ownSignIn && !string.IsNullOrEmpty(supabaseUrl) ? $"{supabaseUrl.TrimEnd('/')}/auth/v1/.well-known/jwks.json" : "";
if (secret.Length is > 0 and < 32) throw new InvalidOperationException("Auth:JwtSecret must be 32 characters or more.");
if (secret.Length == 0 && keysUrl.Length == 0 && ownKeys is null) throw new InvalidOperationException("Sign-in tokens can't be checked: set Supabase:Url (or Auth:JwksUrl), Auth:Provider \"own\", or Auth:JwtSecret.");
builder.Services.AddHttpClient("auth-keys", (c) => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer((o) =>
{
    o.MapInboundClaims = false;
    o.Events = new JwtBearerEvents
    {
        // the website's pages send the session in its cookie; an app's Authorization header comes first
        OnMessageReceived = (ctx) =>
        {
            // the partner API's tokens are its own (PartnerEndpoints), never a member's session
            // and so are the API for businesses' (PublicApiEndpoints): an application's access token is checked there
            if (ctx.Request.Headers.Authorization.ToString() is var auth
                && (auth.StartsWith("Bearer tbt_", StringComparison.OrdinalIgnoreCase) || auth.StartsWith("Bearer tbx_", StringComparison.OrdinalIgnoreCase))) ctx.NoResult();
            else if (!ctx.Request.Headers.ContainsKey("Authorization") && ctx.Request.Cookies[AuthEndpoints.Cookies.Access(builder.Environment)] is { Length: > 0 } token) ctx.Token = token;
            return Task.CompletedTask;
        },
        // a session that's been ended is over from that moment, whatever its token says
        OnTokenValidated = async (ctx) =>
        {
            Guid? session = Guid.TryParse(ctx.Principal?.FindFirst("session_id")?.Value, out var id) ? id : null;
            var made = long.TryParse(ctx.Principal?.FindFirst("iat")?.Value, out var at) ? DateTimeOffset.FromUnixTimeSeconds(at) : DateTimeOffset.MinValue;
            var services = ctx.HttpContext.RequestServices;
            if (services.GetRequiredService<EndedSessions>().Over(session, made)) ctx.Fail("That session has ended.");
            else if (Whereabouts.Abroad(ctx.HttpContext, ctx.Principal?.FindFirst(Whereabouts.Claim)?.Value)) ctx.Fail("That was made in another country.");
            // and one of ours is only as good as the session it's for: the key it's signed with opens nothing by itself
            else if (ownKeys is not null && ctx.SecurityToken?.Issuer == ownKeys.Issuer
                && !await services.GetRequiredService<RealSessions>().RealAsync(ctx.HttpContext, session, Guid.TryParse(ctx.Principal?.FindFirst("sub")?.Value, out var who) ? who : null, made))
                ctx.Fail("There's no such session.");
        },
    };
    o.TokenValidationParameters = new TokenValidationParameters
    {
        IssuerSigningKey = secret.Length > 0 ? new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)) : null,
        IssuerSigningKeys = ownKeys?.PublicKeys,
        // only the ways the keys we have sign: with our own sign-in by itself, ours and nobody else's
        ValidAlgorithms = [.. ownKeys is not null || keysUrl.Length > 0 ? [SecurityAlgorithms.EcdsaSha256] : Array.Empty<string>(),
            .. keysUrl.Length > 0 ? [SecurityAlgorithms.RsaSha256] : Array.Empty<string>(), .. secret.Length > 0 ? [SecurityAlgorithms.HmacSha256] : Array.Empty<string>()],
        ValidateIssuer = !string.IsNullOrEmpty(config["Auth:Issuer"]) || (ownKeys is not null && keysUrl.Length == 0 && secret.Length == 0),
        ValidIssuer = config["Auth:Issuer"] is { Length: > 0 } from ? from : ownKeys?.Issuer,
        ValidateAudience = true,
        ValidAudience = "authenticated",
        ClockSkew = TimeSpan.FromSeconds(30),
        NameClaimType = "sub",
    };
});
if (keysUrl.Length > 0)
    builder.Services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
        .Configure<IHttpClientFactory>((o, http) => o.ConfigurationManager = PublishedKeys.At(keysUrl, http.CreateClient("auth-keys")));
builder.Services.AddAuthorization();

// Cloud Run and Fastly say who the visitor is and which scheme they used.
builder.Services.Configure<ForwardedHeadersOptions>((o) =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});

// Writes are limited per member, far beyond any person: 120 a minute. Logged out it's per network, and a phone company can put
// thousands of people behind one address, so there it's only a flood guard (what matters is held elsewhere: ten wrong passwords
// shut that way into an account, a list tried on many of them is given a sum to do for each, and codes, photos and anything that costs us have limits of their own).
builder.Services.AddRateLimiter((o) =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = (c, ct) => Floods.RefusedAsync(c.HttpContext, ct);
    // and reading has a pace too: one machine asking for everything as fast as it can (Security/Floods.cs)
    o.GlobalLimiter = Floods.Limiter();
    static FixedWindowRateLimiterOptions AMinute(int most) => new() { PermitLimit = most, Window = TimeSpan.FromMinutes(1) };
    o.AddPolicy("member", (ctx) => RateLimitPartition.GetFixedWindowLimiter(Limits.Who(ctx), (_) => AMinute(ctx.User.FindFirst("sub") is null ? 1200 : 120)));
    // A chat that's open asks what's new every few seconds (live chat, migration 137): reads of it are kept to 300 a minute
    // a member (several chats open at once, with the dealer dashboard's list). So are the categories for a listing's title,
    // asked as it's typed (register section 105)
    o.AddPolicy("poll", (ctx) => RateLimitPartition.GetFixedWindowLimiter(Limits.Who(ctx), (_) => AMinute(ctx.User.FindFirst("sub") is null ? 1200 : 300)));
    // The partner API: a flood guard by address (one dealer software company calls for many businesses); the database
    // holds each connection to its own number a minute, in words (partner_token_check, PartnerEndpoints)
    o.AddPolicy("partner", (ctx) => RateLimitPartition.GetFixedWindowLimiter(Limits.Network(ctx), (_) => AMinute(1200)));
});

var app = builder.Build();
ErrorReports.Attach(app.Services);
app.Use(app.Services.GetRequiredService<VersionNumbers>().CountAsync);
app.Use(app.Services.GetRequiredService<Tyrebiter.Api.Early.Journeys>().CountAsync);
// whether people could bid, minute by minute (Services/SiteMinutes.cs): every request but our own clock's and watchers'
var kept = app.Services.GetRequiredService<SiteMinutes>();
app.Use(async (ctx, next) =>
{
    var p = ctx.Request.Path;
    await next();
    if (p.StartsWithSegments("/healthz") || p.StartsWithSegments("/api/cron") || p.StartsWithSegments("/api/health") || p.StartsWithSegments("/api/watcher") || p.StartsWithSegments("/api/errors") || p.StartsWithSegments("/api/blocked") || p.StartsWithSegments("/api/live")) return;
    kept.Request(ctx.Response.StatusCode, HttpMethods.IsPost(ctx.Request.Method) && (p.StartsWithSegments("/api/bid") || p.StartsWithSegments("/api/buy-now") || p.StartsWithSegments("/api/price-offer")));
});
app.UseOurHeaders();
app.UseOldCopy();
app.UseForwardedHeaders();
app.UseEdgeGuard(builder.Configuration["Edge:Secret"]);
app.UseSameSiteGuard(app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<SiteOptions>>().Value.SiteUrl);
// (somebody told we're busy, or that Stripe isn't answering, isn't a fault with a stack to log for each of them: Busy says it once)
app.UseExceptionHandler(new ExceptionHandlerOptions
{
    SuppressDiagnosticsCallback = (c) => Busy.Is(c.Exception),
    ExceptionHandler = async (ctx) =>
    {
        // a request too big or cut off is the sender's, not a fault here; anything else is recorded for Site health, as the
        // website's onRequestError records it
        var failed = ctx.Features.Get<IExceptionHandlerPathFeature>();
        if (Busy.Is(failed?.Error))
        {
            await Busy.AnswerAsync(ctx, failed!.Error);
            return;
        }
        var status = failed?.Error is BadHttpRequestException bad ? bad.StatusCode : StatusCodes.Status500InternalServerError;
        ErrorReports.Told(failed?.Error);
        if (failed is not null && status == StatusCodes.Status500InternalServerError && !ctx.RequestAborted.IsCancellationRequested)
            ErrorReports.Later(new ErrorReport("server", failed.Error.GetType().Name, failed.Error.Message, failed.Error.StackTrace, failed.Path, null,
                new Dictionary<string, System.Text.Json.Nodes.JsonNode?> { ["method"] = ctx.Request.Method, ["type"] = "route" }));
        ctx.Response.StatusCode = status;
        ctx.Response.Headers.CacheControl = "no-store";
        await ctx.Response.WriteAsJsonAsync(new { error = "Something went wrong. Please try again." });
    },
});
// (a key that's only there to be found, tried on us: Security/Alarms.cs)
app.UseDecoys();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
// what our team's shut for now, to look into something (Security/EndedSessions.cs)
app.UseShutDoors();
// nothing's taken in a city that isn't in charge (Cities/CityServices.cs)
app.UseCity();
// a press sent again (its answer never came back) gets the first one's answer, and is never done twice (Endpoints/Once.cs)
app.UseOnce();

// A change the API made (a bid, a listing saved or paid for, a sale) reaches the search engine in a moment rather than at
// the clock's next minute (SearchIndexer.Kick; nothing happens without an engine). Visits, errors, sign-in, the clock and
// a category for a title change no listing. A listing that's just gone live gets its background check the same way
// (BackgroundChecks.Kick; nothing happens without a supplier).
var indexer = app.Services.GetRequiredService<SearchIndexer>();
var checkups = app.Services.GetRequiredService<BackgroundChecks>();
app.Use(async (ctx, next) =>
{
    await next();
    var p = ctx.Request.Path;
    if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method) && !HttpMethods.IsOptions(ctx.Request.Method)
        && ctx.Response.StatusCode < 400 && p.StartsWithSegments("/api")
        && !(p.StartsWithSegments("/api/t") || p.StartsWithSegments("/api/errors") || p.StartsWithSegments("/api/blocked") || p.StartsWithSegments("/api/ads/seen") || p.StartsWithSegments("/api/auth") || p.StartsWithSegments("/api/cron")
            || p.StartsWithSegments("/api/listings/category")))
    {
        indexer.Kick();
        checkups.Kick();
    }
});

// Every endpoint, with the list of who each address is for standing behind it (Security/Doors.cs): an answer leaves only by the door
// it's meant to, and an address that isn't on the list is closed to everybody
var doors = app.MapGroup("").AddEndpointFilter(Tyrebiter.Api.Security.Doors.KeepAsync);

// that it's running, and (as it starts) that it has what it needs to take visitors
doors.MapGet("/healthz", () => Results.Text("ok")).ExcludeFromDescription();
doors.MapGet("/healthz/ready", (Warmup w) => w.Ready ? Results.Text("ready") : Results.Text("getting ready", statusCode: StatusCodes.Status503ServiceUnavailable)).ExcludeFromDescription();
doors.MapCity();
doors.MapVersionEndpoints();
doors.MapPublicEndpoints();
doors.MapLiveEndpoints();
doors.MapMemberEndpoints();
doors.MapBuyingEndpoints();
doors.MapGlanceEndpoints();
doors.MapDisputeEndpoints();
doors.MapTradeEndpoints();
doors.MapBalanceEndpoints();
doors.MapCardsEndpoints();
doors.MapAutoPayEndpoints();
doors.MapPhotoSearchEndpoints();
doors.MapListingHelpEndpoints();
doors.MapSellingEndpoints();
doors.MapListingsEndpoints();
doors.MapShipTemplateEndpoints();
doors.MapStoreEndpoints();
doors.MapStoreMapEndpoints();
doors.MapDealerEndpoints();
doors.MapStockEndpoints();
doors.MapShopEndpoints();
doors.MapInboxEndpoints();
doors.MapLocationsEndpoints();
doors.MapMakesEndpoints();
doors.MapDirectoryEndpoints();
doors.MapOffersEndpoints();
doors.MapListingOffersEndpoints();
doors.MapFixedOfferEndpoints();
doors.MapPriceOfferEndpoints();
doors.MapChatEndpoints();
doors.MapSpinsEndpoints();
doors.MapTeamEndpoints();
doors.MapPartnerEndpoints();
doors.MapPublicApiEndpoints();
doors.MapOAuthEndpoints();
doors.MapBillingEndpoints();
doors.MapAdvertiserEndpoints();
doors.MapAccountEndpoints();
doors.MapTelemetryEndpoints();
doors.MapAdEndpoints();
doors.MapSiteEndpoints();
doors.MapGoEndpoints();
doors.MapLeadsEndpoints();
doors.MapClockEndpoints();
doors.MapWatchEndpoints();
doors.MapAlarmEndpoints();
doors.MapRecentEndpoints();
doors.MapWarningEndpoints();
doors.MapSavedSearchEndpoints();
doors.MapSuggestEndpoints();
doors.MapReadingEndpoints();
doors.MapPlacesEndpoints();
doors.MapValueEndpoints();
doors.MapServiceEndpoints();
doors.MapCourierEndpoints();
doors.MapOnCallReplyEndpoints();
doors.MapPaperEndpoints();
doors.MapStripeWebhook();
doors.MapAuthEndpoints();
doors.MapAdminEndpoints();
app.Run();

/// <summary>For the integration tests (WebApplicationFactory).</summary>
public partial class Program;
