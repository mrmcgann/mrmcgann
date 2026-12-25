import Foundation

/// A listing's 360° photo of the inside (migration 136), Dealer 360°'s interior spin, inside its spin: its two pictures'
/// addresses (the larger 4,096 by 2,048, the smaller half that) and where it starts facing, in degrees round from the
/// photo's middle. GET /api/lots/{id}'s `spin.inside`, while the spin shows, with its hotspots (migration 144).
public struct SpinInside: Decodable, Sendable, Hashable {
    public var url: String
    public var small: String
    public var heading: Int
    public var spots: [ListingSpot]

    enum CodingKeys: String, CodingKey { case url, small, heading, spots }

    public init(url: String, small: String, heading: Int, spots: [ListingSpot] = []) {
        self.url = url; self.small = small; self.heading = heading; self.spots = spots
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        url = try c.decodeIfPresent(String.self, forKey: .url) ?? ""
        small = try c.decodeIfPresent(String.self, forKey: .small) ?? url
        heading = try c.decodeIfPresent(Int.self, forKey: .heading) ?? 0
        spots = c.or(.spots, [])
    }
}

/// How the inside's view starts and moves (shared.json's words.insides, the website's INSIDE_LIMITS): how wide it starts
/// (degrees across the view's shorter side), how far it zooms either way, and how far it looks up and down.
public struct InsideRules: Decodable, Sendable, Hashable {
    public var fovStart: Double
    public var fovMin: Double
    public var fovMax: Double
    public var pitchMax: Double

    public static let standard = InsideRules(fovStart: 75, fovMin: 40, fovMax: 100, pitchMax: 85)

    public init(fovStart: Double, fovMin: Double, fovMax: Double, pitchMax: Double) {
        self.fovStart = fovStart; self.fovMin = fovMin; self.fovMax = fovMax; self.pitchMax = pitchMax
    }
}

/// Where the inside's view is looking: round from the photo's middle (yaw, degrees to the right), up (pitch, degrees)
/// and how wide (fov, degrees across the view's shorter side).
public struct InsideLook: Sendable, Hashable {
    public var yaw: Double
    public var pitch: Double
    public var fov: Double

    public init(yaw: Double, pitch: Double, fov: Double) {
        self.yaw = yaw; self.pitch = pitch; self.fov = fov
    }
}

/// The inside viewer's sums, the website's (insideStart(), insideDrag(), insideZoom(), insideTurn(), insideAngle(),
/// insideFacing(), insideFacingLine() and insideFocal() in src/lib/insides.ts), held to its answers by app.json's inside
/// cases. The viewer draws with them the way the website's graphics card program does.
public enum Inside {
    /// Degrees round, 0 up to 360 (JavaScript's % keeps the sign, as truncatingRemainder does).
    static func norm(_ deg: Double) -> Double {
        (deg.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
    }

    static func clamp(_ x: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, x)) }

    /// Where it starts: facing the business's chosen way (heading), level, at its usual width.
    public static func start(heading: Double, rules: InsideRules = .standard) -> InsideLook {
        InsideLook(yaw: norm(heading.isFinite ? heading : 0), pitch: 0, fov: rules.fovStart)
    }

    /// Where a drag (dx, dy points from where it started; right and down are positive) looks from where it started: the
    /// photo moves with the finger, so dragging right turns left and dragging down looks up.
    public static func drag(_ from: InsideLook, dx: Double, dy: Double, width: Double, height: Double, rules: InsideRules = .standard) -> InsideLook {
        let per = from.fov / max(1, min(width, height))
        return InsideLook(yaw: norm(from.yaw - dx * per), pitch: clamp(from.pitch + dy * per, -rules.pitchMax, rules.pitchMax), fov: from.fov)
    }

    /// Zooming by a pinch's scale (more than 1 zooms in), never past its limits either way.
    public static func zoom(_ from: InsideLook, factor: Double, rules: InsideRules = .standard) -> InsideLook {
        InsideLook(yaw: from.yaw, pitch: from.pitch, fov: clamp(from.fov / (factor > 0 ? factor : 1), rules.fovMin, rules.fovMax))
    }

    /// Turning by degrees (VoiceOver's adjusting): right and up are positive.
    public static func turn(_ from: InsideLook, yaw: Double, pitch: Double, rules: InsideRules = .standard) -> InsideLook {
        InsideLook(yaw: norm(from.yaw + yaw), pitch: clamp(from.pitch + pitch, -rules.pitchMax, rules.pitchMax), fov: from.fov)
    }

    /// A way round as a whole number of degrees, 0 to 359 (JavaScript's Math.round: a half goes up).
    public static func angle(_ yaw: Double) -> Int { Int((norm(yaw) + 0.5).rounded(.down)) % 360 }

    /// How far round it's turned from where it starts (the business's front), 0 to 359.
    public static func facing(yaw: Double, heading: Double) -> Int { angle(yaw - heading) }

    /// Where it's facing, in words (VoiceOver's value): the front, the back, or turned so far right or left.
    public static func facingLine(_ facing: Double, words: SharedWords) -> String {
        let a = angle(facing)
        if a == 0 { return words.spin("facingFront") }
        if a == 180 { return words.spin("facingBack") }
        return a < 180 ? words.spin("turnedRight", ["deg": String(a)]) : words.spin("turnedLeft", ["deg": String(360 - a)])
    }

    /// How far across and up the view reaches at a distance of 1 (the tangents of half its width each way), for a view
    /// of width by height: its fov across the shorter side.
    public static func focal(fov: Double, width: Double, height: Double) -> (x: Double, y: Double) {
        let t = tan((clamp(fov, 1, 179) * Double.pi) / 360)
        guard width > 0, height > 0 else { return (t, t) }
        return width >= height ? ((t * width) / height, t) : (t, (t * height) / width)
    }
}
