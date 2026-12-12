namespace Tyrebiter.Api;

/// <summary>The site's settings (appsettings.json, or the environment on Cloud Run: Site__PhotoBase and so on).</summary>
public sealed class SiteOptions
{
    /// <summary>Public storage for listing photos stored by path (Cloud Storage behind Fastly).</summary>
    public string PhotoBase { get; set; } = "";
    /// <summary>Public storage for approved listing videos.</summary>
    public string VideoBase { get; set; } = "";
    /// <summary>The public website, for links in what the API sends.</summary>
    public string SiteUrl { get; set; } = "https://tyrebiter.com.au";
    public bool TestMode { get; set; }
}
