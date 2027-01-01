using Microsoft.Extensions.Options;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Endpoints;
using Tyrebiter.Api.Services;
using Tyrebiter.Api.Updates;

namespace Tyrebiter.Api.Early;

/// <summary>Everything early warning's made of, for the API's own servers (Program.cs). Counting what people do and the switches are put in where the rest of a server's are.</summary>
public static class EarlyServices
{
    /// <summary>"none" is how a secret that isn't used yet is left in Secret Manager.</summary>
    private static string Set(string? value) => value is { Length: > 0 } && value != "none" ? value : "";

    public static void AddEarlyWarning(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<EarlyOptions>(config.GetSection("Early"));
        services.AddSingleton<EarlyWarning>();

        // our own rounds: through the front door every time, on connections of their own, never sent on anywhere or carrying a cookie
        services.AddHttpClient("rounds", (c) => c.Timeout = TimeSpan.FromSeconds(15)).ConfigurePrimaryHttpMessageHandler(() =>
        {
            var line = Outside.Handler(redirects: false);
            line.UseCookies = false;
            line.PooledConnectionLifetime = TimeSpan.FromMinutes(1);
            return line;
        });
        services.AddSingleton((sp) => new Rounds(sp.GetRequiredService<IHttpClientFactory>().CreateClient("rounds"), sp.GetRequiredService<Db>(), sp.GetRequiredService<IOptions<SiteOptions>>(), sp.GetRequiredService<IOptions<EarlyOptions>>(),
            sp.GetRequiredService<ISignIn>(), sp.GetService<SignInKeys>(), sp.GetRequiredService<Security.Vault>(), sp.GetRequiredService<Security.Alarms>(), sp.GetRequiredService<IHostEnvironment>(), sp.GetRequiredService<Cities.InCharge>(), sp.GetRequiredService<ILogger<Rounds>>()));
        services.AddHostedService((sp) => sp.GetRequiredService<Rounds>());

        // what's going to run out
        services.AddSingleton<ICertificates, Certificates>();
        services.AddSingleton((sp) =>
        {
            var git = sp.GetRequiredService<IOptions<GitHubOptions>>().Value;
            var ask = sp.GetRequiredService<IOptions<AskOptions>>().Value;
            var insights = config["Insights:AiModel"] is { Length: > 0 } model ? model : AnthropicSummary.DefaultModel;
            var messages = sp.GetRequiredService<MessageOptions>();
            return new ComingSetup(HostOf(sp.GetRequiredService<IOptions<SiteOptions>>().Value.SiteUrl), HostOf(sp.GetRequiredService<IOptions<StatusSiteOptions>>().Value.Url), messages, messages.EmailFrom, Set(git.Token), git.ApiUrl,
                Set(config["Anthropic:ApiKey"]), ask.BaseUrl,
                [ask.Model, insights, sp.GetRequiredService<IOptions<ScreenOptions>>().Value.Model, sp.GetRequiredService<IOptions<PhotoSearchOptions>>().Value.Model, sp.GetRequiredService<IOptions<DescribeOptions>>().Value.Model, sp.GetRequiredService<IOptions<CauseOptions>>().Value.Model],
                Security.BuiltFrom.Here);
        });
        services.AddSingleton((sp) => new Coming(sp.GetRequiredService<IHttpClientFactory>().CreateClient("outside"), sp.GetRequiredService<Db>(), sp.GetRequiredService<ICertificates>(), sp.GetRequiredService<IPayments>(),
            sp.GetRequiredService<ComingSetup>(), sp.GetRequiredService<ILogger<Coming>>(), sp.GetRequiredService<Security.Alarms>()));

        // why something's gone wrong
        services.Configure<CauseOptions>((o) =>
        {
            if (config["Anthropic:CauseModel"] is { Length: > 0 } model) o.Model = model;
        });
        services.AddHttpClient("logs", (c) => c.Timeout = TimeSpan.FromSeconds(30));
        services.AddSingleton<ILogs>((sp) => sp.GetRequiredService<IOptions<UpdateOptions>>().Value is { Project.Length: > 0 } o
            ? new CloudLogs(sp.GetRequiredService<IHttpClientFactory>().CreateClient("logs"), new CloudToken(o.Token), o.Project, config["Early:LogsUrl"] is { Length: > 0 } url ? url : "https://logging.googleapis.com")
            : new NoLogs());
        services.AddSingleton<Causes>();
        services.AddHostedService((sp) => sp.GetRequiredService<Causes>());
    }

    private static string HostOf(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == "https" ? u.Host : "";
}
