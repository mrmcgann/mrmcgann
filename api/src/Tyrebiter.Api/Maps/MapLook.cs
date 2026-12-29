using SkiaSharp;

namespace Tyrebiter.Api.Maps;

/// <summary>What kind of road it is, the smallest first: the order they're drawn in, and how wide.</summary>
public enum Road { Path, Service, Minor, Tertiary, Secondary, Primary, Trunk, Motorway }

/// <summary>
/// The map's own colours, ours: the site's white and greys, with its sky for water, its mint for parks and its sun for the
/// big roads, thinned out so the pin and the names stand out. Two looks, as the apps have (src/lib/appLooks.ts): the
/// website shows the light one, the apps whichever the phone is set to.
/// </summary>
public sealed record MapLook(
    SKColor Land, SKColor Built, SKColor Water, SKColor Park, SKColor Wood, SKColor Sand, SKColor Paved,
    SKColor Building, SKColor BuildingEdge,
    SKColor Road, SKColor RoadEdge, SKColor MainRoad, SKColor MainEdge, SKColor Motorway, SKColor MotorwayEdge,
    SKColor ThinRoad, SKColor ThinMain, SKColor ThinMotorway, SKColor Path, SKColor Rail,
    SKColor Border, SKColor Words, SKColor RoadWords, SKColor QuietWords, SKColor WaterWords, SKColor ParkWords, SKColor StationWords)
{
    public static readonly MapLook Light = new(
        Land: Hex(0xF6F6F8), Built: Hex(0xEEEEF2), Water: Hex(0xB9E5F8), Park: Hex(0xD3F3E3), Wood: Hex(0xC4EAD7), Sand: Hex(0xFAF0D8), Paved: Hex(0xFBFBFC),
        Building: Hex(0xE4E4EA), BuildingEdge: Hex(0xD6D6DE),
        Road: Hex(0xFFFFFF), RoadEdge: Hex(0xD5D6DE), MainRoad: Hex(0xFFF3CF), MainEdge: Hex(0xE7CF8B), Motorway: Hex(0xFFDB7A), MotorwayEdge: Hex(0xE5AE33),
        ThinRoad: Hex(0xD5D6DE), ThinMain: Hex(0xE7CF8B), ThinMotorway: Hex(0xE5AE33), Path: Hex(0xC2C4CE), Rail: Hex(0xB4B6C2), Border: Hex(0xA98BF5),
        Words: Hex(0x1D1D1F), RoadWords: Hex(0x424245), QuietWords: Hex(0x6E6E73), WaterWords: Hex(0x1F6F92), ParkWords: Hex(0x0B6B43), StationWords: Hex(0x1D3FCC));

    public static readonly MapLook Dark = new(
        Land: Hex(0x1D1D20), Built: Hex(0x232327), Water: Hex(0x14323F), Park: Hex(0x1A3429), Wood: Hex(0x172E24), Sand: Hex(0x2E2A1F), Paved: Hex(0x26262A),
        Building: Hex(0x2C2C31), BuildingEdge: Hex(0x36363C),
        Road: Hex(0x42424A), RoadEdge: Hex(0x151517), MainRoad: Hex(0x57513F), MainEdge: Hex(0x151517), Motorway: Hex(0x7C662C), MotorwayEdge: Hex(0x151517),
        ThinRoad: Hex(0x38383F), ThinMain: Hex(0x5E563C), ThinMotorway: Hex(0x8F7631), Path: Hex(0x4A4A52), Rail: Hex(0x5A5A64), Border: Hex(0x7A62BE),
        Words: Hex(0xF5F5F7), RoadWords: Hex(0xD2D2D7), QuietWords: Hex(0xA1A1A6), WaterWords: Hex(0x7FCBE8), ParkWords: Hex(0x7FE3B5), StationWords: Hex(0xA9BCFF));

    private static SKColor Hex(uint rgb) => new((byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb);

    /// <summary>How wide each kind of road is drawn at a zoom, in points: hardly there from far away, wide enough for its
    /// name up close. Noughts aren't drawn.</summary>
    public static float Width(Road road, double zoom)
    {
        var stops = road switch
        {
            Maps.Road.Motorway => Motorways,
            Maps.Road.Trunk => Trunks,
            Maps.Road.Primary => Primaries,
            Maps.Road.Secondary => Secondaries,
            Maps.Road.Tertiary => Tertiaries,
            Maps.Road.Minor => Minors,
            Maps.Road.Service => Services,
            _ => Paths,
        };
        return Between(stops, zoom);
    }

    private static readonly (double Zoom, float Width)[] Motorways = [(6, 0.8f), (10, 2.4f), (13, 4.6f), (16, 15), (18, 32)];
    private static readonly (double Zoom, float Width)[] Trunks = [(7, 0.7f), (10, 1.9f), (13, 4.2f), (16, 14), (18, 30)];
    private static readonly (double Zoom, float Width)[] Primaries = [(8, 0.6f), (10, 1.5f), (13, 3.8f), (16, 13), (18, 28)];
    private static readonly (double Zoom, float Width)[] Secondaries = [(9, 0.5f), (11, 1.2f), (13, 3), (16, 11.5f), (18, 26)];
    private static readonly (double Zoom, float Width)[] Tertiaries = [(10, 0.4f), (12, 1.2f), (13, 2.2f), (16, 10), (18, 24)];
    private static readonly (double Zoom, float Width)[] Minors = [(12, 0.4f), (13, 1), (14, 2.2f), (16, 8), (18, 21)];
    private static readonly (double Zoom, float Width)[] Services = [(14, 0.6f), (15, 1.6f), (16, 3.6f), (18, 11)];
    private static readonly (double Zoom, float Width)[] Paths = [(15, 0.8f), (16, 1.1f), (18, 2)];

    private static float Between((double Zoom, float Width)[] stops, double zoom)
    {
        if (zoom < stops[0].Zoom) return 0;
        for (var i = 1; i < stops.Length; i++)
        {
            if (zoom > stops[i].Zoom) continue;
            var (a, b) = (stops[i - 1], stops[i]);
            // halfway between two zooms is halfway between the widths' own doublings, as a map grows
            return (float)(a.Width * Math.Pow(b.Width / a.Width, (zoom - a.Zoom) / (b.Zoom - a.Zoom)));
        }
        return stops[^1].Width;
    }
}
