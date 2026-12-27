using System.Text.Json.Nodes;
using Tyrebiter.Api.Data;

namespace Tyrebiter.Api.Services;

/// <summary>The site's settings (the settings table), read as the server and kept for 30 seconds.</summary>
public sealed class Settings(Db db, PublicCache cache)
{
    private static readonly TimeSpan Life = TimeSpan.FromSeconds(30);

    public async Task<JsonNode?> GetAsync(string key)
    {
        var json = await cache.GetAsync($"settings:{key}", Life, () => db.ScalarAsync(Caller.Service, "select value::text from settings where key = $1", [key]));
        return json is null ? null : JsonNode.Parse(json);
    }

    /// <summary>
    /// The public settings (what policy settings_read lets anyone read), as stored: the website's getSettingsCached()
    /// before its marketplace overlay (<see cref="AppConfig.Overlay"/>). A fresh copy each time, so callers can change it.
    /// </summary>
    public async Task<JsonObject> AllAsync()
    {
        var json = await cache.GetAsync("settings:public", Life, () => db.ScalarAsync(Caller.Anon, "select coalesce(jsonb_object_agg(key, value), '{}')::text from settings"));
        return JsonNode.Parse(json ?? "{}") as JsonObject ?? [];
    }

    /// <summary>After staff save a setting: this server reads it fresh from now on (the others within 30 seconds).</summary>
    public void Forget(string key)
    {
        cache.Forget($"settings:{key}");
        cache.Forget("settings:public");
        cache.Forget("fees");
    }

    /// <summary>Tyrebiter the reference site's way: the marketplace (selling.model 'platform', platform_mode() in the database).</summary>
    public async Task<bool> MarketplaceAsync() => (string?)(await GetAsync("selling"))?["model"] == "platform";
}
