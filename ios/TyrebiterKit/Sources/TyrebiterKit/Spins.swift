import Foundation

/// A listing's 360° spin (migration 88): its pictures' addresses in order, their size, and whether dragging right goes
/// forwards through them (the walk-around went the other way round). GET /api/lots/{id}'s `spin`, while it shows one,
/// with its 360° photo of the inside when it has one (migration 136), and its hotspots (migration 144). Its pictures are
/// the blurred ones while its background is blurred.
public struct ListingSpin: Decodable, Sendable, Hashable {
    public var frames: Int
    public var width: Int
    public var height: Int
    public var reverse: Bool
    public var urls: [String]
    public var inside: SpinInside?
    public var spots: [ListingSpot]

    enum CodingKeys: String, CodingKey { case frames, width, height, reverse, urls, inside, spots }

    public init(frames: Int, width: Int, height: Int, reverse: Bool, urls: [String], inside: SpinInside? = nil, spots: [ListingSpot] = []) {
        self.frames = frames; self.width = width; self.height = height; self.reverse = reverse; self.urls = urls; self.inside = inside; self.spots = spots
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        urls = try c.decodeIfPresent([String].self, forKey: .urls) ?? []
        frames = try c.decodeIfPresent(Int.self, forKey: .frames) ?? urls.count
        width = try c.decodeIfPresent(Int.self, forKey: .width) ?? 16
        height = try c.decodeIfPresent(Int.self, forKey: .height) ?? 9
        reverse = try c.decodeIfPresent(Bool.self, forKey: .reverse) ?? false
        inside = try c.decodeIfPresent(SpinInside.self, forKey: .inside).flatMap { $0.url.isEmpty ? nil : $0 }
        spots = c.or(.spots, [])
    }
}

/// The spin viewer's sums, the website's (spinStep(), spinFrame(), spinAngle() in src/lib/spins.ts), held to its
/// answers by app.json's spinStep, spinFrame and spinAngle cases.
public enum Spin {
    /// JavaScript's Math.round: a half goes up (-0.5 to 0, 2.5 to 3).
    static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

    /// How far to drag (points) to turn to the next picture: a whole turn in one and a quarter widths, never under 4.
    public static func step(width: Double, count: Int) -> Double {
        guard count > 0, width > 0 else { return 4 }
        return max(4, (width * 1.25) / Double(count))
    }

    /// The picture a drag (dx, right is positive) turns to from the one it started on: back through them, or forwards
    /// when the walk-around went the other way round. Always 0 to count - 1.
    public static func frame(start: Int, dx: Double, step: Double, count: Int, reverse: Bool = false) -> Int {
        guard count > 0 else { return 0 }
        let moved = Int(jsRound(dx / (step > 0 ? step : 4))) * (reverse ? 1 : -1)
        return (((start + moved) % count) + count) % count
    }

    /// How far round a picture is, in degrees (VoiceOver's value).
    public static func angle(frame: Int, count: Int) -> Int {
        guard count > 0 else { return 0 }
        let f = ((frame % count) + count) % count
        return Int(jsRound(Double(f) * 360 / Double(count)))
    }
}
