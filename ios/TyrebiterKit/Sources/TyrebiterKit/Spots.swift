import Foundation

/// One of an outside hotspot's places (migration 144): d pictures on from the one it's placed on (0 is that one), and its
/// share across (x) and down (y) the picture.
public struct SpotPoint: Decodable, Sendable, Hashable {
    public var d: Int
    public var x: Double
    public var y: Double

    public init(d: Int, x: Double, y: Double) {
        self.d = d; self.x = x; self.y = y
    }

    enum CodingKeys: String, CodingKey { case d, x, y }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        d = c.or(.d, 0)
        x = c.or(.x, 0)
        y = c.or(.y, 0)
    }
}

/// A hotspot as a listing shows it (migration 144; the reference site's 360° spins feature hotspots): a feature, or wear or
/// damage, what it shows, more about it, its photo's address, its YouTube video's id (only one written as YouTube's ids
/// are), and where it is: on the outside a picture of the spin and its places as it turns, inside degrees round from the
/// photo's middle and up. GET /api/lots/{id}'s `spin.spots` and `spin.inside.spots`.
public struct ListingSpot: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int
    public var kind: String
    public var label: String
    public var note: String?
    public var photo: String?
    public var video: String?
    public var frame: Int?
    public var track: [SpotPoint]
    public var yaw: Double?
    public var pitch: Double?

    public var isDamage: Bool { kind == "damage" }

    public init(id: Int, kind: String, label: String, note: String? = nil, photo: String? = nil, video: String? = nil, frame: Int? = nil,
                track: [SpotPoint] = [], yaw: Double? = nil, pitch: Double? = nil) {
        self.id = id; self.kind = kind; self.label = label; self.note = note; self.photo = photo; self.video = video
        self.frame = frame; self.track = track; self.yaw = yaw; self.pitch = pitch
    }

    enum CodingKeys: String, CodingKey { case id, kind, label, note, photo, video, frame, track, yaw, pitch }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        kind = c.or(.kind, "feature")
        label = c.or(.label, "")
        note = (c.maybe(.note) as String?).flatMap { $0.isEmpty ? nil : $0 }
        photo = (c.maybe(.photo) as String?).flatMap { $0.isEmpty ? nil : $0 }
        video = (c.maybe(.video) as String?).flatMap { $0.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) == nil ? nil : $0 }
        frame = c.maybe(.frame)
        track = c.or(.track, [])
        yaw = c.maybe(.yaw)
        pitch = c.maybe(.pitch)
    }
}

/// The hotspots' words (shared.json "words.spots", from SPOT_KINDS and SPOT_WORDS in src/lib/spinSpots.ts): each kind's
/// name and colour (the design's own: blue, and urgent for wear or damage), and the viewer's words with their blanks.
public struct SpotWords: Decodable, Sendable, Hashable {
    public struct Kind: Decodable, Sendable, Hashable {
        public var key: String
        public var name: String
        public var colour: String
    }

    public var kinds: [Kind]
    public var words: [String: String]

    enum CodingKeys: String, CodingKey { case kinds, words }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kinds = c.or(.kinds, [])
        words = c.or(.words, [:])
    }

    /// One of the viewer's words ("hide"), with its blanks filled ("{label}").
    public func word(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(words[key] ?? "", blanks) }

    /// A kind's name: "Feature", "Wear or damage".
    public func name(_ kind: String) -> String { kinds.first { $0.key == kind }?.name ?? kind }

    /// A hotspot's name for VoiceOver and its list: its kind, then what it shows.
    public func dot(_ s: ListingSpot) -> String { word("dot", ["kind": name(s.kind), "label": s.label]) }

    /// "3 hotspots", "1 hotspot"
    public func count(_ n: Int) -> String { n == 1 ? word("one") : word("count", ["n": String(n)]) }

    /// Its video's button for VoiceOver: "Play the video of the hotspot: Tow bar"
    public func video(_ s: ListingSpot) -> String { word("video", ["label": s.label]) }
}

/// The hotspots' sums, the website's (spotOffset() and spotAt() in src/lib/spinSpots.ts), held to its answers by
/// app.json's spotOffset and spotAt cases.
public enum Spots {
    /// JavaScript's Math.round(v * 10000) / 10000.
    static func round4(_ v: Double) -> Double { (v * 10000 + 0.5).rounded(.down) / 10000 }

    /// How many pictures on from `from` the picture `at` is, the shorter way round (more than minus half the pictures, up
    /// to half).
    public static func offset(from: Int, at: Int, frames: Int) -> Int {
        guard frames > 0 else { return 0 }
        var s = (((at - from) % frames) + frames) % frames
        if s > frames / 2 { s -= frames }
        return s
    }

    /// Where an outside hotspot is on picture `at` of a spin of `frames` pictures (its share across and down), or nil when
    /// it isn't on that one: on each picture it was placed on, and in a straight line from one to the next between them.
    public static func at(frame: Int?, track: [SpotPoint], at: Int, frames: Int) -> (x: Double, y: Double)? {
        guard frames > 0, let frame, !track.isEmpty else { return nil }
        let s = offset(from: frame, at: at, frames: frames)
        let pts = track.sorted { $0.d < $1.d }
        guard let first = pts.first, let last = pts.last, s >= first.d, s <= last.d else { return nil }
        for (i, p) in pts.enumerated() {
            if p.d == s { return (round4(p.x), round4(p.y)) }
            if i + 1 < pts.count {
                let q = pts[i + 1]
                if s > p.d && s < q.d {
                    let t = Double(s - p.d) / Double(q.d - p.d)
                    return (round4(p.x + (q.x - p.x) * t), round4(p.y + (q.y - p.y) * t))
                }
            }
        }
        return nil
    }

    /// A hotspot on the outside, where it is on picture `at`.
    public static func at(_ spot: ListingSpot, at: Int, frames: Int) -> (x: Double, y: Double)? {
        Self.at(frame: spot.frame, track: spot.track, at: at, frames: frames)
    }
}

extension Inside {
    /// JavaScript's Math.round(v * 100) / 100.
    static func round2(_ v: Double) -> Double { (v * 100 + 0.5).rounded(.down) / 100 }

    /// Where a point on the 360° photo (yaw: degrees round from its middle, to the right; pitch: degrees up) shows in a
    /// view of width by height looking `look`: points from its top left, or nil when it's behind the view or outside it
    /// (insideProject() in src/lib/insides.ts, held by app.json's insideProject cases), so a hotspot inside sits where
    /// the photo shows it.
    public static func project(yaw: Double, pitch: Double, look: InsideLook, width: Double, height: Double) -> (x: Double, y: Double)? {
        guard width > 0, height > 0 else { return nil }
        let rad = Double.pi / 180
        let la = yaw * rad, ph = pitch * rad
        var x = cos(ph) * sin(la), y = sin(ph), z = -cos(ph) * cos(la)
        // back by the view's turn round (the programs turn by it last), then by how far up it looks
        let cy = cos(look.yaw * rad), sy = sin(look.yaw * rad)
        (x, z) = (x * cy + z * sy, -x * sy + z * cy)
        let cp = cos(look.pitch * rad), sp = sin(look.pitch * rad)
        (y, z) = (y * cp + z * sp, -y * sp + z * cp)
        if z > -1e-6 { return nil }
        let f = focal(fov: look.fov, width: width, height: height)
        let vx = x / -z / f.x, vy = y / -z / f.y
        if abs(vx) > 1 || abs(vy) > 1 { return nil }
        return (round2(((vx + 1) / 2) * width), round2(((1 - vy) / 2) * height))
    }
}
