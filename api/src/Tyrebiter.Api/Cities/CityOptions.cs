namespace Tyrebiter.Api.Cities;

/// <summary>
/// The backup city's settings ("City"; infra/cities.tf). A server's told which city it's in and where to read which one's in charge; the
/// job that moves everyone (CityJob.cs) is told the rest. With none of it set there's one city, and everything's as if none of this were here.
/// </summary>
public sealed class CityOptions
{
    /// <summary>The city this server or job is in: "sydney", "melbourne". Empty: there's only one.</summary>
    public string Here { get; set; } = "";

    /// <summary>The bucket, kept in both cities, that says which one's in charge (CityStore.cs).</summary>
    public string Bucket { get; set; } = "";
    public string StorageUrl { get; set; } = "https://storage.googleapis.com";

    /// <summary>
    /// How often a server reads that; how long it goes without being able to, and without anybody being sent to it, before it takes it that it's
    /// been cut off; and how long people have to have been sent to one that has before that's taken for the word that it's in charge after all.
    /// </summary>
    public int ReadMs { get; set; } = 5_000;
    public int SureMs { get; set; } = 30_000;
    public int LongMs { get; set; } = 60_000;

    /// <summary>What's set up, for the clock (CityStarter): a copy kept ready in the other city; Google's backups kept there; everything sealed and sent to another company; and backups put back to see that they can be.</summary>
    public bool Standby { get; set; }
    public bool Copies { get; set; }
    public bool Sealed { get; set; }
    public bool Restores { get; set; }

    // ---- the jobs' own

    public string Project { get; set; } = "";

    /// <summary>Where each city is, by Google's name for it.</summary>
    public string Places { get; set; } = "sydney=australia-southeast1,melbourne=australia-southeast2";

    /// <summary>Who it is to Google: the job's own service account, unless it's given a pass to use (the rehearsal's).</summary>
    public string Token { get; set; } = "";
    public string RunUrl { get; set; } = "https://run.googleapis.com/v2";
    public string DatabaseUrl { get; set; } = "https://alloydb.googleapis.com/v1";
    public string SchedulerUrl { get; set; } = "https://cloudscheduler.googleapis.com/v1";
    public string SecretUrl { get; set; } = "https://secretmanager.googleapis.com/v1";

    /// <summary>Where each city's own clock is run from (Google's scheduler isn't in Melbourne).</summary>
    public string Clocks { get; set; } = "sydney=australia-southeast1,melbourne=asia-southeast1";

    /// <summary>The database's name in each city until one's made again (the marker says), and its machine's.</summary>
    public string Cluster { get; set; } = "tyrebiter";
    public string Instance { get; set; } = "primary";
    public string Network { get; set; } = "";

    /// <summary>The edge's list that says which city people are sent to (infra/fastly.tf).</summary>
    public string EdgeUrl { get; set; } = "https://api.fastly.com";
    public string EdgeService { get; set; } = "";
    public string EdgeList { get; set; } = "";
    public string EdgeToken { get; set; } = "";
    public string SiteUrl { get; set; } = "";

    /// <summary>How many servers are kept going in the city in charge, and none in the other: "api=2,live=2,web=2".</summary>
    public string Servers { get; set; } = "api=2,live=2,web=2";

    /// <summary>How many processors its database has when it's in charge: a smaller copy is made as big before everyone's moved there. 0: left as it is.</summary>
    public int Processors { get; set; }

    /// <summary>And while it's only a copy: the least there is will do.</summary>
    public int CopyProcessors { get; set; } = 2;

    /// <summary>How old the newest backup kept in the other city can be before something's wrong, in hours (city_limits()' "copy").</summary>
    public int Old { get; set; } = 30;

    /// <summary>The most connections a database takes, the copy's as the other's (infra/database.tf's max_connections).</summary>
    public int Connections { get; set; } = 1000;

    /// <summary>The secrets that say where each city's database is, for one that's been made again: its servers' own, and the one its migrations use.</summary>
    public string Secrets { get; set; } = "sydney=database-url+database-admin-url,melbourne=database-url-melbourne+database-admin-url-melbourne";

    /// <summary>What's asked for: which city, why, who asked, which of our own (city_moves) it is, and going ahead whatever's in the way.</summary>
    public string To { get; set; } = "";
    public string Why { get; set; } = "";
    public string By { get; set; } = "";
    public long Move { get; set; }
    public bool Anyway { get; set; }

    public CityPace Pace { get; set; } = new();

    public IReadOnlyDictionary<string, string> Regions => Pairs(Places);

    public static IReadOnlyDictionary<string, string> Pairs(string list) =>
        list.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select((x) => x.Split('=', 2, StringSplitOptions.TrimEntries))
            .Where((x) => x.Length == 2).ToDictionary((x) => x[0], (x) => x[1], StringComparer.Ordinal);

    /// <summary>A city as people say it.</summary>
    public static string Name(string city) => city.Length == 0 ? "" : char.ToUpperInvariant(city[0]) + city[1..];
}

/// <summary>How long the job waits for things, in seconds (thousandths where it says so).</summary>
public sealed class CityPace
{
    /// <summary>How often Google's asked whether it's finished something, and a server whether it's ready, in thousandths.</summary>
    public int PollMs { get; set; } = 1000;

    /// <summary>For a city's servers to start and be ready.</summary>
    public int Wake { get; set; } = 300;

    /// <summary>For what was being done to finish, once nothing more's taken; and the least it's given.</summary>
    public int Quiet { get; set; } = 60;
    public int Settle { get; set; } = 4;

    /// <summary>For the copy to have everything; for the databases to change places; and for a copy to be let go of.</summary>
    public int CatchUp { get; set; } = 60;
    public int Switch { get; set; } = 900;

    /// <summary>
    /// After it's been said that another city's in charge, how long whatever's left of this one could go on before it stops: SureMs from the last
    /// person sent to it, and everywhere the edge is has heard within a minute that they're to be sent elsewhere.
    /// </summary>
    public int Lease { get; set; } = 90;

    /// <summary>How long the city that's gone is asked whether it is.</summary>
    public int Gone { get; set; } = 15;

    /// <summary>For everybody to be sent to the other city by the edge.</summary>
    public int Door { get; set; } = 120;

    /// <summary>For a new copy of the database to be made (it's all sent across), a bigger machine, or a backup.</summary>
    public int Copy { get; set; } = 14_400;

    /// <summary>How long another of these can go unheard of before whoever comes next carries on from where it got to.</summary>
    public int Unheard { get; set; } = 40;
}
