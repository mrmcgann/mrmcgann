using System.Text.Json;
using Tyrebiter.Api.Data;
using Tyrebiter.Api.Search;

namespace Tyrebiter.Api.Services;

/// <summary>
/// The suburbs and towns people type (PlaceBook), read from the database's <c>places</c> once and kept: only a migration changes them,
/// and a deploy starts afresh. While they can't be read, searches are read without them and it tries again a minute later.
/// </summary>
public sealed class PlaceList(Db db)
{
    private readonly Lock gate = new();
    private Task<PlaceBook?>? reading;
    private DateTimeOffset again;

    public Task<PlaceBook?> GetAsync()
    {
        lock (gate)
        {
            if (reading is null || (reading.IsCompleted && reading.Result is null && DateTimeOffset.UtcNow >= again))
            {
                again = DateTimeOffset.UtcNow.AddMinutes(1);
                reading = ReadAsync();
            }
            return reading;
        }
    }

    private async Task<PlaceBook?> ReadAsync()
    {
        try
        {
            // never a mail centre: nothing's for sale in one (place_suggest() leaves them out too)
            var json = await db.ScalarAsync(Caller.Anon, """
                select coalesce(jsonb_agg(jsonb_build_array(name, state, postcode, lat, lng) order by id), '[]')::text from places where not po
                """, []);
            using var rows = JsonDocument.Parse(json ?? "[]");
            return new PlaceBook([.. rows.RootElement.EnumerateArray().Select((r) =>
                new PlaceBook.Row(r[0].GetString()!, r[1].GetString()!, r[2].GetString()!, r[3].GetDouble(), r[4].GetDouble()))]);
        }
        catch (Exception e) when (e is Npgsql.NpgsqlException or JsonException or InvalidOperationException or TimeoutException)
        {
            ErrorReports.Later(new ErrorReport("server", "Search", $"the list of places couldn't be read: {e.Message}", e.StackTrace, "/api/lots/search", "places"));
            return null;
        }
    }
}
