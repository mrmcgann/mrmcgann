using System.Collections;
using System.Reflection;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

[assembly: HostingStartup(typeof(Faults))]

/// <summary>Run before the API's own first line (DOTNET_STARTUP_HOOKS).</summary>
internal static class StartupHook
{
    public static void Initialize()
    {
        if (Environment.GetEnvironmentVariable("FAULTS") is { Length: > 0 } what)
        {
            // (as a server: the database's own job is the same image, and has all it needs)
            if (what.Contains("nostart", StringComparison.Ordinal) && !Environment.GetCommandLineArgs().Contains("migrate")) throw new InvalidOperationException("A setting's missing.");
            Environment.SetEnvironmentVariable("ASPNETCORE_HOSTINGSTARTUPASSEMBLIES", "Faults");
        }
        // a migration that's only in this version: its file, named as they are
        if (Environment.GetEnvironmentVariable("FAULT_MIGRATION") is { Length: > 0 } file)
        {
            var api = Assembly.Load("Tyrebiter.Api");
            var all = (IList)api.GetType("Tyrebiter.Api.Data.Migrator")!.GetProperty("All")!.GetValue(null)!;
            var name = Path.GetFileNameWithoutExtension(file).Split('_', 2);
            all.Add(Activator.CreateInstance(api.GetType("Tyrebiter.Api.Data.Migration")!, name[0], name[1], File.ReadAllText(file)));
        }
    }
}

/// <summary>
/// What goes wrong, in FAULTS, a comma between them: fail=0.2 (that share of what's asked can't be answered), slow=700 (each takes that much
/// longer), drop=price (answers leave that out), crash=15 (it stops by itself that many seconds after it's first asked something), fault=1
/// (something nobody's seen before goes wrong behind an answer that looks fine), after=20 (none of it until it's been up that many seconds).
/// </summary>
public sealed class Faults : IHostingStartup, IStartupFilter
{
    private readonly Dictionary<string, string> what = (Environment.GetEnvironmentVariable("FAULTS") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)
        .Select((x) => x.Split('=', 2)).ToDictionary((x) => x[0], (x) => x.Length > 1 ? x[1] : "");
    private static readonly long Up = Environment.TickCount64;
    private static int asked, crashing;

    public void Configure(IWebHostBuilder builder) => builder.ConfigureServices((s) => s.AddSingleton<IStartupFilter>(this));

    private double? Is(string name) => what.TryGetValue(name, out var v) && double.TryParse(v, System.Globalization.CultureInfo.InvariantCulture, out var n) ? n : null;

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => (app) =>
    {
        app.Use(async (ctx, go) =>
        {
            if (ctx.Request.Path.StartsWithSegments("/healthz") || Environment.TickCount64 - Up < (Is("after") ?? 0) * 1000)
            {
                await go(ctx);
                return;
            }
            if (Is("crash") is { } seconds && Interlocked.Exchange(ref crashing, 1) == 0) _ = Task.Delay(TimeSpan.FromSeconds(seconds)).ContinueWith((_) => Environment.FailFast("out of memory, say"), TaskScheduler.Default);
            ctx.Response.OnStarting(async () =>
            {
                if (Is("slow") is { } ms) await Task.Delay((int)ms);
                if (Is("fail") is { } share && Random.Shared.NextDouble() < share) ctx.Response.StatusCode = 500;
            });
            if (Is("fault") is not null && Interlocked.Increment(ref asked) % 5 == 0) Report();
            if (!what.TryGetValue("drop", out var gone))
            {
                await go(ctx);
                return;
            }
            ctx.Request.Headers.Remove("Accept-Encoding");
            var body = ctx.Response.Body;
            using var kept = new MemoryStream();
            ctx.Response.Body = kept;
            await go(ctx);
            var text = Encoding.UTF8.GetString(kept.ToArray()).Replace($"\"{gone}\":", $"\"x{gone}\":", StringComparison.Ordinal);
            var bytes = Encoding.UTF8.GetBytes(text);
            ctx.Response.ContentLength = bytes.Length;
            ctx.Response.Body = body;
            if (bytes.Length > 0) await body.WriteAsync(bytes);
        });
        next(app);
    };

    private static void Report()
    {
        var api = AppDomain.CurrentDomain.GetAssemblies().First((a) => a.GetName().Name == "Tyrebiter.Api");
        var type = api.GetType("Tyrebiter.Api.Services.ErrorReport")!;
        var args = type.GetConstructors()[0].GetParameters().Select((p) => p.Name switch
        {
            "Source" => "server", "Name" => "InvalidOperationException", "Message" => "The size of every photo came back as nothing", "Path" => "/api/home", _ => p.HasDefaultValue ? p.DefaultValue : null,
        }).ToArray();
        api.GetType("Tyrebiter.Api.Services.ErrorReports")!.GetMethod("Later")!.Invoke(null, [Activator.CreateInstance(type, args)]);
    }
}
