namespace Tyrebiter.Api.Updates;

/// <summary>
/// The updater's settings ("Update"; infra/update.tf sets them on the Cloud Run job, and the pipeline passes what's going up as
/// --Update:Release=… after the job's own words).
/// </summary>
public sealed class UpdateOptions
{
    public string Project { get; set; } = "";
    public string Region { get; set; } = "australia-southeast1";

    /// <summary>Google's own addresses (the rehearsal's stand-in has others: tests/updates).</summary>
    public string RunUrl { get; set; } = "https://run.googleapis.com/v2";
    public string MonitoringUrl { get; set; } = "https://monitoring.googleapis.com/v3";

    /// <summary>Who it is to Google: the job's own service account, unless it's given a pass to use (the rehearsal's).</summary>
    public string Token { get; set; } = "";

    /// <summary>The site's own address, where the files a page names have to be before anyone's sent to it.</summary>
    public string SiteUrl { get; set; } = "";

    /// <summary>What's going up: the commit, the two images (by their digests), who sent it, and what's in it, a line each.</summary>
    public string Release { get; set; } = "";
    public string ApiImage { get; set; } = "";
    public string WebImage { get; set; } = "";
    public string By { get; set; } = "";
    public string Changes { get; set; } = "";

    /// <summary>"settings" when it's the same version with settings Terraform has changed.</summary>
    public string What { get; set; } = "version";

    /// <summary>It goes up whatever the hour.</summary>
    public bool Urgent { get; set; }

    /// <summary>One that was put back goes up again all the same.</summary>
    public bool Again { get; set; }

    /// <summary>Why it's to be put back (the word "undo").</summary>
    public string Why { get; set; } = "";

    public Pace Pace { get; set; } = new();
}

/// <summary>How many people are sent to a new version at a time, and how long it's watched before there are more (in seconds).</summary>
public sealed class Pace
{
    /// <summary>In a hundred people.</summary>
    public string Shares { get; set; } = "5,25,50,100";

    /// <summary>After each change, before what it answers counts: its servers are still starting, and working out their code for the first time.</summary>
    public int Settle { get; set; } = 30;

    /// <summary>How often it's looked at.</summary>
    public int Look { get; set; } = 10;

    /// <summary>The least each share's held, and how many things it has to have been asked by then; and the most it waits for that many.</summary>
    public int Least { get; set; } = 240;
    public int Asked { get; set; } = 200;
    public int Most { get; set; } = 900;

    /// <summary>How long the version before is watched after the database has changed, before anything else does.</summary>
    public int AfterDatabase { get; set; } = 60;

    /// <summary>How long it's watched once everyone's on it, with the version before still running beside it.</summary>
    public int Watch { get; set; } = 1800;

    /// <summary>How often what Google's counted is looked at too (it's a few minutes behind).</summary>
    public int Counted { get; set; } = 60;

    /// <summary>How often Google's asked whether it's finished something, in thousandths of a second.</summary>
    public int Poll { get; set; } = 1000;

    /// <summary>How long our own record can be out of reach before nobody can tell how it's doing.</summary>
    public int Lost { get; set; } = 60;

    /// <summary>How long the database's own job may take, and a new version to start.</summary>
    public int Database { get; set; } = 1800;
    public int Start { get; set; } = 300;

    public IReadOnlyList<int> Steps => [.. Shares.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select((x) => int.Parse(x, System.Globalization.CultureInfo.InvariantCulture))];
}
