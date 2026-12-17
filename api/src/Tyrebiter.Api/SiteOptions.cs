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
    /// <summary>The business's details, as the website's NEXT_PUBLIC_* (the placeholders until they're set).</summary>
    public string Phone { get; set; } = "[1300 XXX XXX]";
    public string SupportEmail { get; set; } = "help@tyrebiter.com.au";
    public string LegalName { get; set; } = "[Company name Pty Ltd]";
    public string Abn { get; set; } = "[ABN]";
    public string Address { get; set; } = "[Business address]";
    /// <summary>
    /// Our own bank account, for a member's top-up by bank transfer or PayID (the website's NEXT_PUBLIC_BANK_* and
    /// NEXT_PUBLIC_PAYID). Without a BSB and account number, top-ups are by card only.
    /// </summary>
    public string BankName { get; set; } = "";
    public string BankBsb { get; set; } = "";
    public string BankAccount { get; set; } = "";
    public string BankPayId { get; set; } = "";
    /// <summary>The apps' store pages, once they're listed.</summary>
    public string IosStoreUrl { get; set; } = "";
    public string AndroidStoreUrl { get; set; } = "";
}
