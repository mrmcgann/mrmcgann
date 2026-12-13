using System.Text;
using System.Text.Json;
using System.Threading.RateLimiting;
using Google.Cloud.Storage.V1;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Tyrebiter.Api;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;

// The Tyrebiter API: one service for the website (Angular), the iPhone app (Swift) and the Android app (Kotlin), the way
// Trade Me runs: C# on .NET, on Google Cloud Run, behind Fastly, on a PostgreSQL database (AlloyDB). The money, bidding
// and privacy rules live in the database (supabase/migrations); this service checks who's asking and passes it on.
var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

builder.Services.AddSingleton(_ =>
{
    var cs = config.GetConnectionString("Database") ?? throw new InvalidOperationException("ConnectionStrings:Database isn't set.");
    return new NpgsqlDataSourceBuilder(cs) { Name = "tyrebiter" }.Build();
});
builder.Services.AddSingleton<Db>();
builder.Services.AddMemoryCache((o) => o.SizeLimit = 50_000);
builder.Services.AddSingleton<PublicCache>();
builder.Services.Configure<SiteOptions>(config.GetSection("Site"));
builder.Services.Configure<OutboxOptions>(config.GetSection("Outbox"));
builder.Services.Configure<SignedLinkOptions>(config.GetSection("Links"));
builder.Services.AddSingleton<Settings>();
builder.Services.AddSingleton<Limits>();
builder.Services.AddSingleton<SignedLinks>();
builder.Services.AddSingleton<Outbox>();
builder.Services.AddSingleton<Notices>();
builder.Services.AddSingleton<Sales>();
builder.Services.AddSingleton<ListingFees>();
builder.Services.AddSingleton<HealthMarks>();
builder.Services.AddSingleton<StoreBilling>();
builder.Services.AddHttpClient("outbox", (c) => c.Timeout = TimeSpan.FromSeconds(25));
// card payments through Stripe (its checkout page and card sheet); without a key they're off
var stripeKey = config["Stripe:SecretKey"];
builder.Services.AddSingleton<IPayments>(string.IsNullOrEmpty(stripeKey) ? new NoPayments() : new StripePayments(new Stripe.StripeClient(stripeKey)));
// listing photos: Cloud Storage in production (the media bucket), or the Next.js site's Supabase Storage meanwhile
var mediaBucket = config["Media:Bucket"];
var supabaseUrl = config["Supabase:Url"];
var supabaseKey = config["Supabase:ServiceKey"];
if (!string.IsNullOrEmpty(mediaBucket))
{
    builder.Services.AddSingleton<IMediaStore>((sp) => new CloudStorageMedia(StorageClient.Create(), mediaBucket, sp.GetRequiredService<ILogger<CloudStorageMedia>>()));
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
builder.Services.ConfigureHttpJsonOptions((o) => o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);

// Members sign in with a token sent as "Authorization: Bearer …" (the website and both apps alike).
var secret = config["Auth:JwtSecret"];
if (string.IsNullOrEmpty(secret) || secret.Length < 32) throw new InvalidOperationException("Auth:JwtSecret must be set (32 characters or more).");
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer((o) =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new TokenValidationParameters
    {
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)),
        ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
        ValidateIssuer = !string.IsNullOrEmpty(config["Auth:Issuer"]),
        ValidIssuer = config["Auth:Issuer"],
        ValidateAudience = true,
        ValidAudience = "authenticated",
        ClockSkew = TimeSpan.FromSeconds(30),
        NameClaimType = "sub",
    };
});
builder.Services.AddAuthorization();

// Cloud Run and Fastly say who the visitor is and which scheme they used.
builder.Services.Configure<ForwardedHeadersOptions>((o) =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});

// Writes are limited per member (or per address when signed out): 120 a minute is far beyond any person.
builder.Services.AddRateLimiter((o) =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("member", (ctx) => RateLimitPartition.GetFixedWindowLimiter(
        ctx.User.FindFirst("sub")?.Value ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        (_) => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();
app.UseForwardedHeaders();
app.UseEdgeGuard(builder.Configuration["Edge:Secret"]);
app.UseExceptionHandler((e) => e.Run(async (ctx) =>
{
    ctx.Response.StatusCode = StatusCodes.Status500InternalServerError;
    ctx.Response.Headers.CacheControl = "no-store";
    await ctx.Response.WriteAsJsonAsync(new { error = "Something went wrong. Please try again." });
}));
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapGet("/healthz", () => Results.Text("ok")).ExcludeFromDescription();
app.MapPublicEndpoints();
app.MapMemberEndpoints();
app.MapTradeEndpoints();
app.MapBalanceEndpoints();
app.MapSellingEndpoints();
app.MapListingsEndpoints();
app.MapStoreEndpoints();
app.MapStripeWebhook();
app.Run();

/// <summary>For the integration tests (WebApplicationFactory).</summary>
public partial class Program;
