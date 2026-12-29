import Foundation

// A business's 360° spins in the app (build 17; register section 121): its open listings with each one's spin, its photo of
// the inside and its hotspots, as the dealer dashboard's 360° spins page has them (src/lib/spins.ts, insides.ts, spinSpots.ts
// and spinBlur.ts), and the calls behind them. Taking a spin is SpinCapture.swift; sending it is SpinQueue.swift.

/// A spin as the business's page has it: the pictures buyers see (the blurred ones while its background is), its own then
/// (`plain`), and how it was made, when, and by whom on the team.
public struct DealerSpin: Decodable, Sendable, Hashable {
    public var frames: Int
    public var width: Int
    public var height: Int
    public var reverse: Bool
    /// "app", "video" or "photos"
    public var source: String
    public var madeAt: String
    public var by: String?
    public var urls: [String]
    public var blurKey: String?
    public var plain: [String]

    enum CodingKeys: String, CodingKey { case frames, width, height, reverse, source, by, urls, plain, madeAt = "made_at", blurKey = "blur_key" }

    public init(frames: Int = 0, width: Int = 16, height: Int = 9, reverse: Bool = false, source: String = "video", madeAt: String = "", by: String? = nil,
                urls: [String] = [], blurKey: String? = nil, plain: [String] = []) {
        self.frames = frames; self.width = width; self.height = height; self.reverse = reverse; self.source = source; self.madeAt = madeAt; self.by = by
        self.urls = urls; self.blurKey = blurKey; self.plain = plain
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        frames = c.or(.frames, 0)
        width = c.or(.width, 16)
        height = c.or(.height, 9)
        reverse = c.or(.reverse, false)
        source = c.or(.source, "video")
        madeAt = c.or(.madeAt, "")
        by = c.maybe(.by)
        urls = c.or(.urls, [])
        blurKey = c.maybe(.blurKey)
        plain = c.or(.plain, [])
    }

    public var isBlurred: Bool { blurKey != nil }

    /// As a listing shows it, to look at.
    public func view(inside: DealerInside? = nil) -> ListingSpin {
        ListingSpin(frames: frames, width: width, height: height, reverse: reverse, urls: urls, inside: inside?.view)
    }
}

/// A 360° photo of the inside as the business's page has it: its two pictures and where it starts facing.
public struct DealerInside: Decodable, Sendable, Hashable {
    public struct Addresses: Decodable, Sendable, Hashable {
        public var large: String
        public var small: String
        public init(large: String = "", small: String = "") { self.large = large; self.small = small }
    }

    public var heading: Int
    public var madeAt: String
    public var by: String?
    public var urls: Addresses

    enum CodingKeys: String, CodingKey { case heading, by, urls, madeAt = "made_at" }

    public init(heading: Int = 0, madeAt: String = "", by: String? = nil, urls: Addresses = Addresses()) {
        self.heading = heading; self.madeAt = madeAt; self.by = by; self.urls = urls
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        heading = c.or(.heading, 0)
        madeAt = c.or(.madeAt, "")
        by = c.maybe(.by)
        urls = c.or(.urls, Addresses())
    }

    public var view: SpinInside { SpinInside(url: urls.large, small: urls.small, heading: heading) }
}

/// One of the business's open listings: a draft, or one that's live or about to be.
public struct SpinListing: Decodable, Sendable, Hashable, Identifiable {
    /// How many hotspots it has: on the spin, and inside.
    public struct Spots: Decodable, Sendable, Hashable {
        public var outside: Int
        public var inside: Int
        public init(outside: Int = 0, inside: Int = 0) { self.outside = outside; self.inside = inside }
        public var all: Int { outside + inside }
    }

    public var id: Int64
    public var title: String
    public var status: String
    public var stockRef: String?
    public var coverURL: String?
    public var spin: DealerSpin?
    public var inside: DealerInside?
    public var spots: Spots

    enum CodingKeys: String, CodingKey { case id, title, status, spin, inside, spots, stockRef = "stock_ref", coverURL = "cover_url" }

    public init(id: Int64, title: String, status: String = "", stockRef: String? = nil) {
        self.id = id; self.title = title; self.status = status; self.stockRef = stockRef; spots = Spots()
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        title = c.or(.title, "")
        status = c.or(.status, "")
        stockRef = c.maybe(.stockRef)
        coverURL = c.maybe(.coverURL)
        spin = c.maybe(.spin)
        inside = c.maybe(.inside)
        spots = c.or(.spots, Spots())
    }

    /// Whether it's one they're looking for (spinMatches()): its title or stock number has what's typed in it, or it's its
    /// number.
    public func matches(_ text: String) -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return t.isEmpty || title.lowercased().contains(t) || (stockRef ?? "").lowercased().contains(t) || "\(id)" == (t.hasPrefix("#") ? String(t.dropFirst()) : t)
    }
}

/// The page: whether this member can make spins (`can`), whether the store's on show, and the background blur: on for new
/// spins, theirs to change, and whether it can be made at all.
public struct DealerSpins: Decodable, Sendable, Hashable {
    public struct Blur: Decodable, Sendable, Hashable {
        public var on: Bool
        public var set: Bool
        public var ready: Bool

        enum CodingKeys: String, CodingKey { case on, set, ready }
        public init(on: Bool = false, set: Bool = false, ready: Bool = false) { self.on = on; self.set = set; self.ready = ready }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.init(on: c.or(.on, false), set: c.or(.set, false), ready: c.or(.ready, false))
        }
    }

    public var store: String
    public var live: Bool
    public var role: String
    public var can: Bool
    public var blur: Blur
    public var listings: [SpinListing]

    enum CodingKeys: String, CodingKey { case store, live, role, can, blur, listings }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        store = c.or(.store, "")
        live = c.or(.live, true)
        role = c.or(.role, "")
        can = c.or(.can, false)
        blur = c.or(.blur, Blur())
        listings = try c.decode([SpinListing].self, forKey: .listings)
    }

    public var isOwner: Bool { role == "owner" }
}

/// A spin's background blurred: its blurred pictures, and its own.
public struct SpinBlurred: Decodable, Sendable, Hashable {
    public var key: String
    public var urls: [String]
    public var plain: [String]

    enum CodingKeys: String, CodingKey { case key = "blur_key", urls, plain }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = c.or(.key, "")
        urls = c.or(.urls, [])
        plain = c.or(.plain, [])
    }
}

// MARK: Hotspots

/// A hotspot as the business's editor has it: where it is, its photo (one of the listing's) and its YouTube video's id.
public struct DealerSpot: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int
    public var place: String
    public var kind: String
    public var label: String
    public var note: String?
    public var photoId: String?
    public var photoURL: String?
    public var video: String?
    public var frame: Int?
    public var track: [SpotPoint]?
    public var yaw: Double?
    public var pitch: Double?

    enum CodingKeys: String, CodingKey { case id, place, kind, label, note, video, frame, track, yaw, pitch, photoId = "photo_id", photoURL = "photo_url" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        place = c.or(.place, "outside")
        kind = c.or(.kind, "feature")
        label = c.or(.label, "")
        note = c.maybe(.note)
        photoId = c.maybe(.photoId)
        photoURL = c.maybe(.photoURL)
        video = c.maybe(.video)
        frame = c.maybe(.frame)
        track = c.maybe(.track)
        yaw = c.maybe(.yaw)
        pitch = c.maybe(.pitch)
    }

    /// As the viewers show it.
    public func view(_ photos: [SpotsPage.Photo] = []) -> ListingSpot {
        ListingSpot(id: id, kind: kind, label: label, note: note, photo: photoURL ?? photos.first { $0.id == photoId }?.url, video: video, frame: frame,
                    track: track ?? [], yaw: yaw, pitch: pitch)
    }
}

/// A listing's hotspots to change: its spin, its inside and its photos to choose from.
public struct SpotsPage: Decodable, Sendable, Hashable {
    public struct Photo: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var url: String?
        public var angle: String?
    }

    public var lot: Int64
    public var title: String
    public var can: Bool
    public var spin: DealerSpin?
    public var inside: DealerInside?
    public var photos: [Photo]
    public var spots: [DealerSpot]

    enum CodingKeys: String, CodingKey { case lot, title, can, spin, inside, photos, spots }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lot = c.or(.lot, 0)
        title = c.or(.title, "")
        can = c.or(.can, false)
        spin = c.maybe(.spin)
        inside = c.maybe(.inside)
        photos = c.or(.photos, [])
        spots = try c.decode([DealerSpot].self, forKey: .spots)
    }
}

/// The hotspot being added or changed.
public struct SpotDraft: Sendable, Hashable {
    /// What placing it said.
    public enum Placing: String, Sendable { case placed, far, full }

    public var id: Int?
    public var place: String
    public var kind: String
    public var label: String
    public var note: String
    public var photo: String?
    public var video: String
    public var frame: Int?
    public var track: [SpotPoint]
    public var yaw: Double?
    public var pitch: Double?

    public init(id: Int? = nil, place: String = "outside", kind: String = "feature", label: String = "", note: String = "", photo: String? = nil, video: String = "",
                frame: Int? = nil, track: [SpotPoint] = [], yaw: Double? = nil, pitch: Double? = nil) {
        self.id = id; self.place = place; self.kind = kind; self.label = label; self.note = note; self.photo = photo; self.video = video
        self.frame = frame; self.track = track; self.yaw = yaw; self.pitch = pitch
    }

    public init(_ s: DealerSpot) {
        self.init(id: s.id, place: s.place, kind: s.kind, label: s.label, note: s.note ?? "", photo: s.photoId, video: s.video.flatMap { VideoWords.watch($0)?.absoluteString } ?? "",
                  frame: s.frame, track: s.track ?? [], yaw: s.yaw, pitch: s.pitch)
    }

    public var isOutside: Bool { place == "outside" }
    public var isPlaced: Bool { isOutside ? !track.isEmpty : yaw != nil && pitch != nil }

    /// Placed as it's tapped on picture `at` (spotPlace()): the first tap places it there; a tap on another picture follows it
    /// round. Too far round from where it was placed, or on as many pictures as it can be, it stays as it is.
    public mutating func placed(at: Int, x: Double, y: Double, frames: Int, limits: SpotLimits = SpotLimits()) -> Placing {
        func point(_ d: Int) -> SpotPoint { SpotPoint(d: d, x: Spots.round4(min(1, max(0, x))), y: Spots.round4(min(1, max(0, y)))) }
        guard let from = frame, !track.isEmpty else {
            frame = ((at % frames) + frames) % frames
            track = [point(0)]
            return .placed
        }
        let d = Spots.offset(from: from, at: at, frames: frames)
        if abs(d) > (frames > 0 ? Int((Double(frames) * limits.reach).rounded(.down)) : 0) { return .far }
        let rest = track.filter { $0.d != d }
        if rest.count == track.count, rest.count >= limits.points { return .full }
        track = (rest + [point(d)]).sorted { $0.d < $1.d }
        return .placed
    }

    /// Taken off where it was, to be placed again.
    public mutating func unplace() { frame = nil; track = []; yaw = nil; pitch = nil }

    /// As the viewer shows the one being placed (0: it isn't one of the saved).
    public var view: ListingSpot { ListingSpot(id: 0, kind: kind, label: label, frame: frame, track: track, yaw: yaw, pitch: pitch) }

    /// As the API takes it.
    var json: JSON {
        var out: [String: JSON] = [
            "place": .string(place), "kind": .string(kind), "label": .string(label), "note": .string(note), "photo": .of(photo),
            "video": .string(video.trimmingCharacters(in: .whitespacesAndNewlines)),
        ]
        if let id { out["id"] = .of(id) }
        if isOutside {
            out["frame"] = .of(frame)
            out["track"] = .array(track.map { ["d": .of($0.d), "x": .number($0.x), "y": .number($0.y)] })
        } else {
            out["yaw"] = .of(yaw)
            out["pitch"] = .of(pitch)
        }
        return .object(out)
    }
}

/// A hotspot's limits (SPOT_LIMITS).
public struct SpotLimits: Decodable, Sendable, Hashable {
    public var max: Int
    public var labelMin: Int
    public var labelMax: Int
    public var noteMax: Int
    public var points: Int
    public var reach: Double
    public var pitchMax: Double

    public init(max: Int = 12, labelMin: Int = 2, labelMax: Int = 60, noteMax: Int = 300, points: Int = 5, reach: Double = 0.25, pitchMax: Double = 85) {
        self.max = max; self.labelMin = labelMin; self.labelMax = labelMax; self.noteMax = noteMax; self.points = points; self.reach = reach; self.pitchMax = pitchMax
    }
}

// MARK: The inside

/// How a 360° photo of the inside is made ready (INSIDE_LIMITS): its two pictures' sizes, the least a photo can be across, how
/// near to twice as wide as it's tall, and the qualities tried until each is small enough to send.
public struct InsideMaking: Decodable, Sendable, Hashable {
    public var width: Int
    public var height: Int
    public var smallWidth: Int
    public var smallHeight: Int
    public var minWidth: Int
    public var ratioSlack: Double
    public var qualities: [Double]
    public var largeBytes: Int
    public var smallBytes: Int

    public init(width: Int = 4096, height: Int = 2048, smallWidth: Int = 2048, smallHeight: Int = 1024, minWidth: Int = 4000, ratioSlack: Double = 0.01,
                qualities: [Double] = [0.85, 0.75, 0.65], largeBytes: Int = 6_291_456, smallBytes: Int = 2_097_152) {
        self.width = width; self.height = height; self.smallWidth = smallWidth; self.smallHeight = smallHeight; self.minWidth = minWidth
        self.ratioSlack = ratioSlack; self.qualities = qualities; self.largeBytes = largeBytes; self.smallBytes = smallBytes
    }

    /// What's wrong with a photo chosen for the inside (panoramaProblem()), by the key of its words, or nil.
    public func problem(width: Int, height: Int) -> String? {
        if width <= 0 || height <= 0 || abs(Double(width) / Double(height) - 2) > 2 * ratioSlack { return "notPanorama" }
        return width < minWidth ? "tooSmall" : nil
    }
}

extension Inside {
    /// The point on the 360° photo a tap at (x, y) from a view's top left looks at (insideAim()): its yaw and pitch to a tenth
    /// of a degree, as a hotspot inside is kept.
    public static func aim(x: Double, y: Double, look: InsideLook, width: Double, height: Double, rules: InsideRules = .standard) -> (yaw: Double, pitch: Double) {
        let rad = Double.pi / 180
        let f = focal(fov: look.fov, width: width, height: height)
        let vx = width > 0 ? (2 * x) / width - 1 : 0, vy = height > 0 ? 1 - (2 * y) / height : 0
        var dx = vx * f.x, dy = vy * f.y, dz = -1.0
        let n = (dx * dx + dy * dy + dz * dz).squareRoot()
        dx /= n; dy /= n; dz /= n
        // up by how far it looks up, then round by how far it's turned
        let cp = cos(look.pitch * rad), sp = sin(look.pitch * rad)
        (dy, dz) = (dy * cp - dz * sp, dy * sp + dz * cp)
        let cy = cos(look.yaw * rad), sy = sin(look.yaw * rad)
        (dx, dz) = (dx * cy - dz * sy, dx * sy + dz * cy)
        func tenth(_ v: Double) -> Double { (v * 10 + 0.5).rounded(.down) / 10 }
        let yaw = tenth(norm(atan2(dx, -dz) / rad))
        let pitch = tenth(clamp(asin(clamp(dy, -1, 1)) / rad, -rules.pitchMax, rules.pitchMax))
        return (yaw >= 360 ? 0 : yaw, pitch)
    }
}

// MARK: The words

/// Making a listing's spin in the app: shared.json's words.spinMake. The camera's numbers, the inside's and a hotspot's, what
/// it says on the way round (`says`), the app's own words (`app`), and the website's page's: `page`, `blur`, `spots` and
/// `insides`.
public struct SpinMakeWords: Decodable, Sendable, Hashable {
    public var limits: CaptureLimits
    public var inside: InsideMaking
    public var spot: SpotLimits
    public var says: [String: String]
    public var app: WordSet
    public var page: WordSet
    public var blur: WordSet
    public var spots: WordSet
    public var spotErrors: [String: String]
    public var insides: WordSet

    enum CodingKeys: String, CodingKey { case limits, inside, spot, says, app, page, blur, spots, spotErrors, insides }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        limits = c.or(.limits, CaptureLimits())
        inside = c.or(.inside, InsideMaking())
        spot = c.or(.spot, SpotLimits())
        says = c.or(.says, [:])
        app = c.or(.app, WordSet())
        page = c.or(.page, WordSet())
        blur = c.or(.blur, WordSet())
        spots = c.or(.spots, WordSet())
        spotErrors = c.or(.spotErrors, [:])
        insides = c.or(.insides, WordSet())
    }

    private func by(_ name: String?) -> String { name.map { Words.fill(page["by"], ["by": $0]) } ?? "" }

    /// "36 pictures, taken in our app on 30 December 2026 by Sally Seller" (spinLine()).
    public func line(_ s: DealerSpin) -> String {
        Words.fill(page["from_\(s.source)"], ["n": "\(s.frames)", "day": SecurityLines.date(s.madeAt)]) + by(s.by)
    }

    /// "A 360° photo, added on 30 December 2026 by Sally Seller" (insideLine()).
    public func line(_ i: DealerInside) -> String { Words.fill(insides["line"], ["day": SecurityLines.date(i.madeAt)]) + by(i.by) }

    /// "Hotspots: 2 on the spin, 1 inside"
    public func line(_ s: SpinListing.Spots) -> String {
        let key = s.outside > 0 && s.inside > 0 ? "lineBoth" : s.outside > 0 ? "lineOutside" : s.inside > 0 ? "lineInside" : "line"
        return Words.fill(spots[key], ["outside": "\(s.outside)", "inside": "\(s.inside)"])
    }

    /// "Hotspots (3)", or adding the first.
    public func openSpots(_ n: Int) -> String { n > 0 ? Words.fill(spots["openSome"], ["n": "\(n)"]) : spots["open"] }

    /// "On 3 pictures"
    public func points(_ n: Int) -> String { n == 1 ? spots["point"] : Words.fill(spots["points"], ["n": "\(n)"]) }

    /// "12 pictures taken"
    public func pictures(_ n: Int) -> String { n == 1 ? app["picture"] : Words.fill(app["pictures"], ["n": "\(n)"]) }

    public func app(_ key: String, _ blanks: [String: String]) -> String { Words.fill(app[key], blanks) }

    /// What's wrong with a stock number typed for something that isn't listed yet (stockProblem()), or nil.
    public func stockProblem(_ typed: String) -> String? {
        let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? app["stockNeeded"] : t.unicodeScalars.count > limits.stockMax ? app["stockLong"] : nil
    }

    /// What's wrong with a hotspot before it's sent (spotProblem()), or nil. The API says the rest: contact details, buyers'
    /// rights.
    public func problem(_ d: SpotDraft) -> String? {
        func tidy(_ s: String) -> Int { s.split(whereSeparator: \.isWhitespace).joined(separator: " ").utf16.count }
        let label = tidy(d.label), note = tidy(d.note)
        if d.kind != "feature", d.kind != "damage" { return spotErrors["kind"] }
        if label < spot.labelMin { return spotErrors["label"] }
        if label > spot.labelMax { return spotErrors["labelLong"] }
        return note > spot.noteMax ? spotErrors["noteLong"] : nil
    }
}

// MARK: The calls

extension TyrebiterAPI {
    /// The business's open listings, each with its spin, inside and hotspots.
    public func dealerSpins() async throws -> DealerSpins { try decode(DealerSpins.self, try await call("GET", "/api/dealer/spins")) }

    /// A spin's pictures, in order round to the right, sent as a listing's spin: only the pictures.
    public func sendSpin(_ lot: Int64, pictures: [Data], reverse: Bool, gone: @escaping @Sendable (Double) -> Void = { _ in }) async throws {
        let form = Multipart(fields: [("lotId", "\(lot)"), ("source", "app"), ("reverse", "\(reverse)")],
                             files: pictures.enumerated().map { Multipart.File(name: "frame", filename: SpinStore.name($0), data: $1) })
        _ = try await call("POST", "/api/dealer/spins", data: form.body, contentType: form.contentType, gone: gone)
    }

    /// One of a spin's buttons: turned the other way (`reverse`), taken off, its blur off, or its inside turned or taken off.
    private func spinOp(_ lot: Int64, _ op: String, _ more: [String: JSON] = [:], gone: (@Sendable (Double) -> Void)? = nil) async throws -> Data {
        let body = try JSONEncoder().encode(JSON.object(more.merging(["op": .string(op)]) { mine, _ in mine }))
        return try await call("POST", "/api/dealer/spins/\(lot)", data: body, contentType: nil, gone: gone)
    }

    public func turnSpin(_ lot: Int64, reverse: Bool) async throws { _ = try await spinOp(lot, "turn", ["reverse": .bool(reverse)]) }
    public func removeSpin(_ lot: Int64) async throws { _ = try await spinOp(lot, "remove") }
    /// Its background blurred by our servers: about ten seconds.
    public func blurSpin(_ lot: Int64) async throws -> SpinBlurred { try decode(SpinBlurred.self, try await spinOp(lot, "blur", gone: { _ in })) }
    public func unblurSpin(_ lot: Int64) async throws { _ = try await spinOp(lot, "blur-off") }
    public func turnInside(_ lot: Int64, heading: Int) async throws -> Int {
        struct Answer: Decodable { var heading: Int? }
        return try decode(Answer.self, try await spinOp(lot, "inside-turn", ["heading": .of(heading)])).heading ?? heading
    }
    public func removeInside(_ lot: Int64) async throws { _ = try await spinOp(lot, "inside-remove") }

    /// Whether the business's new spins are blurred (its owner or a manager).
    public func blurNewSpins(_ on: Bool) async throws { _ = try await call("POST", "/api/dealer/spins/settings", body: ["blur": .bool(on)]) }

    /// A 360° photo of the inside, as its two pictures, facing the way they chose.
    public func sendInside(_ lot: Int64, heading: Int, large: Data, small: Data, gone: @escaping @Sendable (Double) -> Void = { _ in }) async throws {
        let form = Multipart(fields: [("lotId", "\(lot)"), ("heading", "\(heading)")],
                             files: [Multipart.File(name: "large", filename: "large.jpg", data: large), Multipart.File(name: "small", filename: "small.jpg", data: small)])
        _ = try await call("POST", "/api/dealer/spins/inside", data: form.body, contentType: form.contentType, gone: gone)
    }

    /// A listing's hotspots, to change.
    public func dealerSpots(_ lot: Int64) async throws -> SpotsPage { try decode(SpotsPage.self, try await call("GET", "/api/dealer/spins/\(lot)/spots")) }

    public func saveSpot(_ lot: Int64, _ draft: SpotDraft) async throws -> DealerSpot {
        struct Saved: Decodable { var spot: DealerSpot }
        return try decode(Saved.self, try await call("POST", "/api/dealer/spins/\(lot)/spots", body: ["op": "save", "spot": draft.json])).spot
    }

    public func removeSpot(_ lot: Int64, id: Int) async throws { _ = try await call("POST", "/api/dealer/spins/\(lot)/spots", body: ["op": "remove", "id": .of(id)]) }
}
