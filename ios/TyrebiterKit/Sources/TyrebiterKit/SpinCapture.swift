import Foundation

// Taking a 360° spin in the app (build 17; register section 121): walk once round what's listed and the pictures are taken by
// themselves, one every ten degrees. The website's rules (src/lib/spinCapture.ts, which says what each is for), held to its
// answers by tests/fixtures/words/app.json's spinTurned, spinTilt, spinTip, onItsSide, lapWalks, timedTurns and spinJobs cases.

/// The camera's numbers (CAPTURE and SPIN_LIMITS): shared.json's words.spinMake.limits.
public struct CaptureLimits: Decodable, Sendable, Hashable {
    /// The pictures in a spin, evenly round it.
    public var marks: Int
    /// A picture is its mark's while it's within this many degrees of it.
    public var near: Double
    /// Held further than this from level (degrees), nothing's taken until it's back.
    public var level: Double
    /// Pointed this much higher or lower than at the start (degrees), or going round faster than this (degrees a second): it
    /// says so.
    public var tip: Double
    public var fast: Double
    /// From this far round (degrees) they can say they're back at the start themselves.
    public var finish: Double
    /// This many pictures missed in a row can be filled with the one beside them.
    public var gap: Int
    public var countdown: Int
    /// By the clock: a picture this often (seconds), up to `most` of them; a turn takes at least `least` seconds.
    public var every: Double
    public var most: Int
    public var least: Double
    public var stockMax: Int
    /// A spin's fewest pictures, how many pixels across each is drawn at most, how good a JPEG, and the most bytes it can be.
    public var minFrames: Int
    public var longSide: Int
    public var quality: Double
    public var frameBytes: Int

    public init(marks: Int = 36, near: Double = 3, level: Double = 12, tip: Double = 10, fast: Double = 20, finish: Double = 300, gap: Int = 2,
                countdown: Int = 3, every: Double = 0.2, most: Int = 160, least: Double = 8, stockMax: Int = 40, minFrames: Int = 12, longSide: Int = 1280,
                quality: Double = 0.8, frameBytes: Int = 1_048_576) {
        self.marks = marks; self.near = near; self.level = level; self.tip = tip; self.fast = fast; self.finish = finish; self.gap = gap
        self.countdown = countdown; self.every = every; self.most = most; self.least = least; self.stockMax = stockMax
        self.minFrames = minFrames; self.longSide = longSide; self.quality = quality; self.frameBytes = frameBytes
    }

    /// The degrees between one picture and the next.
    public var step: Double { 360 / Double(marks) }
    /// Back round: within half a step of a whole lap.
    var whole: Double { 360 - step / 2 }
}

/// Something along the device's own three sides, held upright: across to its right, up to its top, and out of its screen.
public struct Sides: Sendable, Hashable {
    public var x: Double
    public var y: Double
    public var z: Double

    public init(x: Double = 0, y: Double = 0, z: Double = 0) {
        self.x = x; self.y = y; self.z = z
    }

    var size: Double { (x * x + y * y + z * z).squareRoot() }
}

/// What it says on the way round (LAP_SAYS): what matters most first.
public enum LapHint: String, Sendable, CaseIterable {
    case side, level, gap, slower, tip, walk, keep, nearly

    /// Something to put right before (or while) pictures are taken.
    public var isWrong: Bool { self == .side || self == .level || self == .slower || self == .tip }
}

/// Where a lap is up to: degrees round from the start (to their right above 0), whether they've been all the way round, the
/// marks taken, one reached but not taken yet, how fast they're going, and how high the camera pointed at the start.
public struct Lap: Sendable, Hashable {
    public var at: Double = 0
    public var round = false
    public var taken: [Int] = []
    public var owed: Int?
    public var speed: Double = 0
    public var tip: Double?

    public init() {}
}

/// One look at where it is: how far round, how level, how high it points, whether it's on its side, and the seconds since
/// the last.
public struct LapLook: Sendable, Hashable {
    public var at: Double
    public var tilt: Double
    public var tip: Double
    public var wide: Bool
    public var seconds: Double

    public init(at: Double, tilt: Double, tip: Double, wide: Bool, seconds: Double) {
        self.at = at; self.tilt = tilt; self.tip = tip; self.wide = wide; self.seconds = seconds
    }
}

/// The next look at a lap: the lap now, the mark to take this very picture for, what to say, and whether that's all the way
/// round.
public struct LapStep: Sendable, Hashable {
    public var lap: Lap
    public var take: Int?
    public var hint: LapHint
    public var done: Bool
}

/// By the clock: how often it takes a picture (seconds), when the next is, how many it's taken, and those kept.
public struct Timed: Sendable, Hashable {
    /// One kept: its number, in the order they were taken, and when.
    public struct Shot: Sendable, Hashable {
        public var n: Int
        public var at: Double
    }

    public var every: Double
    public var next: Double = 0
    public var count = 0
    public var kept: [Shot] = []
}

/// The next look by the clock: whether to take this very picture (its number is the count before it), and the numbers of any
/// that aren't needed any more.
public struct TimedStep: Sendable, Hashable {
    public var timed: Timed
    public var take: Bool
    public var drop: [Int]
}

/// Taking a spin, worked out (src/lib/spinCapture.ts).
public struct Capture: Sendable, Hashable {
    public var limits: CaptureLimits

    public init(_ limits: CaptureLimits = CaptureLimits()) { self.limits = limits }

    /// JavaScript's Math.round: a half goes up.
    static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

    // MARK: Which way it's facing

    /// How far it turned round where it stands in `seconds`, in degrees: to its left above 0 (someone walking round to their
    /// right). From how fast it's turning about its own sides (radians a second) and which way is up.
    public static func turned(rate: Sides, up: Sides, seconds: Double) -> Double {
        let size = up.size
        guard size > 0, seconds > 0 else { return 0 }
        return (((rate.x * up.x + rate.y * up.y + rate.z * up.z) / size) * seconds) * 180 / .pi
    }

    /// How far from level it's held, in degrees: 0 is level. `screen` is how its screen has turned to stay upright: 0, or 90
    /// when its top is to the left, 180, or 270 when its top is to the right.
    public static func tilt(up: Sides, screen: Int) -> Double {
        let (x, y): (Double, Double) = switch screen {
        case 90: (1, 0)
        case 180: (0, -1)
        case 270: (-1, 0)
        default: (0, 1)
        }
        return atan2(up.x * y - up.y * x, up.x * x + up.y * y) * 180 / .pi
    }

    /// Whether it's held on its side, for a picture wider than it's tall: its screen is, and it isn't turned more than halfway
    /// off that (a screen kept on its side while someone still holds it upright).
    public static func onItsSide(wide: Bool, tilt: Double) -> Bool { wide && abs(tilt) <= 45 }

    /// How far above level the camera on its back points, in degrees (below 0: down).
    public static func tip(up: Sides) -> Double {
        let size = up.size
        return size > 0 ? asin(max(-1, min(1, -up.z / size))) * 180 / .pi : 0
    }

    /// A spin's pictures turned so it opens on one of them (startingAt()).
    public static func startingAt<V>(_ pictures: [V], first: Int) -> [V] { Array(pictures.dropFirst(first) + pictures.prefix(first)) }

    // MARK: A lap

    /// Which of the spin's pictures a mark is, however many times round.
    public func slot(_ mark: Int, of n: Int? = nil) -> Int {
        let n = n ?? limits.marks
        return ((mark % n) + n) % n
    }

    /// The longest run of pictures missing, round the circle.
    static func longestGap(_ has: [Bool]) -> Int {
        guard has.contains(false) else { return 0 }
        guard let from = has.firstIndex(of: true) else { return has.count }
        var longest = 0, run = 0
        for k in 1...has.count {
            if has[(from + k) % has.count] { run = 0 } else { run += 1; longest = max(longest, run) }
        }
        return longest
    }

    /// The next look (lapStep()): a picture's taken as its mark's reached; one reached while it wasn't level is taken as soon
    /// as it is, while it's still near enough. Walking either way, or back over it, takes what it hasn't got.
    public func step(_ was: Lap, _ look: LapLook) -> LapStep {
        let first = was.tip == nil
        let speed = first ? 0 : was.speed + ((look.at - was.at) / max(look.seconds, 0.001) - was.speed) * min(1, look.seconds / 0.5)
        let level = look.wide && abs(look.tilt) <= limits.level
        var has = [Bool](repeating: false, count: limits.marks)
        for mark in was.taken { has[slot(mark)] = true }
        let mark = Int(Self.jsRound(look.at / limits.step))
        let place = Double(mark) * limits.step
        let reached = first || abs(look.at - place) <= 0.5 || (was.at < place && place <= look.at) || (look.at <= place && place < was.at)
        var owed = reached && !has[slot(mark)] ? mark : was.owed
        var take: Int?
        if let due = owed {
            if has[slot(due)] || abs(look.at - Double(due) * limits.step) > limits.near {
                owed = nil
            } else if level {
                take = due
                owed = nil
                has[slot(due)] = true
            }
        }
        var lap = was
        lap.at = look.at
        lap.round = was.round || abs(look.at) >= limits.whole
        if let take { lap.taken.append(take) }
        lap.owed = owed
        lap.speed = speed
        let tip = was.tip ?? look.tip
        lap.tip = tip
        let done = lap.taken.count >= limits.marks || (lap.round && Self.longestGap(has) <= limits.gap)
        let hint: LapHint = if !look.wide { .side }
            else if !level { .level }
            else if lap.round && !done { .gap }
            else if abs(speed) > limits.fast { .slower }
            else if abs(look.tip - tip) > limits.tip { .tip }
            else if abs(look.at) < limits.step { .walk }
            else if abs(look.at) >= limits.finish { .nearly }
            else { .keep }
        return LapStep(lap: lap, take: take, hint: hint, done: done)
    }

    /// How far round, from 0 to 1.
    public func part(_ lap: Lap) -> Double { lap.round ? 1 : abs(lap.at) / 360 }

    /// The marks a lap's spin is made of, in the order a spin goes (round to the right), the start first, nil where one was
    /// missed: every mark once they've been all the way round, else one for each ten degrees to where they stopped.
    private func marks(_ lap: Lap) -> [Int?] {
        if lap.taken.count >= limits.marks || lap.round {
            return (0..<limits.marks).map { k in lap.taken.first { slot($0) == k } }
        }
        let n = max(limits.minFrames, min(limits.marks, Int(Self.jsRound(abs(lap.at) / limits.step))))
        return (0..<n).map { k in
            let mark = lap.at >= 0 || k == 0 ? k : k - n
            return lap.taken.contains(mark) ? mark : nil
        }
    }

    /// Whether they can say they're back at the start: nearly round, with nothing much missed.
    public func enough(_ lap: Lap) -> Bool {
        (lap.round || abs(lap.at) >= limits.finish) && Self.longestGap(marks(lap).map { $0 != nil }) <= limits.gap
    }

    /// The spin a finished lap makes: the mark of each of its pictures, in order round to the right (so it's never the other
    /// way round, whichever way they walked), starting where they did. One that was missed is the picture nearest it.
    public func pictures(_ lap: Lap) -> [Int] {
        let marks = marks(lap)
        let n = marks.count
        guard marks.contains(where: { $0 != nil }) else { return [] }
        return (0..<n).compactMap { k in
            for far in 0..<n {
                if let mark = marks[slot(k - far, of: n)] ?? marks[slot(k + far, of: n)] { return mark }
            }
            return nil
        }
    }

    // MARK: By the clock

    public func timed() -> Timed { Timed(every: limits.every) }

    private static func round6(_ n: Double) -> Double { jsRound(n * 1e6) / 1e6 }

    /// The next look, `at` seconds from the start (timedStep()).
    public func step(_ was: Timed, at: Double) -> TimedStep {
        guard at >= was.next else { return TimedStep(timed: was, take: false, drop: []) }
        var kept = was.kept + [Timed.Shot(n: was.count, at: at)]
        var every = was.every
        var drop: [Int] = []
        if kept.count >= limits.most {
            drop = kept.enumerated().filter { $0.offset % 2 == 1 }.map(\.element.n)
            kept = kept.enumerated().filter { $0.offset % 2 == 0 }.map(\.element)
            every = Self.round6(every * 2)
        }
        return TimedStep(timed: Timed(every: every, next: Self.round6(at + every), count: was.count + 1, kept: kept), take: true, drop: drop)
    }

    /// The spin it makes, stopped `at` seconds from the start as it came back to where it began: its pictures' numbers, evenly
    /// through that time, or none when it was too quick to be a whole turn.
    public func pictures(_ timed: Timed, at: Double) -> [Int] {
        let from = timed.kept.first?.at ?? 0
        let turn = at - from
        guard turn >= limits.least, timed.kept.count >= limits.minFrames else { return [] }
        let n = min(limits.marks, timed.kept.count)
        return (0..<n).map { k in
            let want = from + (turn * Double(k)) / Double(n)
            return timed.kept.dropFirst().reduce(timed.kept[0]) { a, b in abs(b.at - want) < abs(a.at - want) ? b : a }.n
        }
    }
}

// MARK: One being taken

/// One 360° spin being taken: counting down, going round, and the pictures it's made of. It's told which way the device faces
/// (`moved`) or the time (`clock`) and says which pictures the camera's to take (`next`), by the rules every platform shares
/// (`Capture`). It knows nothing of the camera or the sensors, so the tests walk it round themselves.
///
/// `timed`: by the clock, for something on a turntable (or a device that can't tell how far round it is). `folder`: where its
/// pictures go.
public struct SpinTaker: Sendable {
    /// Ready to start, counting down, going round, waiting for the last of its pictures, or taken.
    public enum Stage: Sendable { case ready, counting, going, finishing, taken }

    /// The seconds it waits for its last pictures to be written.
    static let patience = 2.0

    public let rules: Capture
    public let timed: Bool
    private let folder: URL

    public private(set) var stage = Stage.ready
    /// The seconds left before it starts.
    public private(set) var count = 0
    public private(set) var lap = Lap()
    public private(set) var hint = LapHint.walk
    /// How level it's held (degrees), and whether it's on its side: known before it starts too, so they can get it right.
    public private(set) var tilt: Double = 0
    public private(set) var side = true
    /// How many pictures have been taken.
    public private(set) var taken = 0
    /// The last try was too quick to be a whole turn (by the clock).
    public private(set) var tooQuick = false
    /// Its pictures in order, once it's taken: round to the right, starting where they did (one may be there twice, in a gap's
    /// place).
    public private(set) var pictures: [URL] = []

    /// By the clock: which have been taken, and when.
    private var turning: Timed
    /// How far round the device had turned as they started, and where it is now.
    private var from: Double = 0
    private var now: Double = 0
    private var began: Double = 0
    private var time: Double = 0
    private var closing: Double = 0
    private var wanted: [Int] = []
    /// Asked for, and not written yet.
    private var waiting: Set<Int> = []
    private var written: Set<Int> = []
    /// Not wanted any more, whenever they're written.
    private var gone: Set<Int> = []

    public init(_ rules: Capture, timed: Bool, folder: URL) {
        self.rules = rules
        self.timed = timed
        self.folder = folder
        turning = rules.timed()
    }

    /// Whether they can say they're back where they started.
    public var enough: Bool { stage == .going && !timed && rules.enough(lap) }
    /// How far round, from 0 to 1.
    public var part: Double { rules.part(lap) }
    /// Which of the spin's pictures it has, round from the start.
    public var has: [Bool] {
        var out = [Bool](repeating: false, count: rules.limits.marks)
        for mark in lap.taken { out[rules.slot(mark)] = true }
        return out
    }

    public mutating func start() {
        guard stage == .ready else { return }
        clear()
        gone = []
        tooQuick = false
        count = rules.limits.countdown
        stage = .counting
    }

    /// A second's gone.
    public mutating func tick() {
        guard stage == .counting else { return }
        if count > 1 { count -= 1 } else { begin() }
    }

    private mutating func begin() {
        count = 0
        lap = Lap()
        hint = .walk
        turning = rules.timed()
        from = now
        began = time
        stage = .going
    }

    /// Which way it faces now: `round`, how far it's turned altogether since the sensors started (degrees); `up`, which of its
    /// sides is up; `wide`, its screen's on its side (`screen`, how it's turned to stay upright); and the seconds since the last.
    public mutating func moved(round: Double, up: Sides, screen: Int, wide: Bool, seconds: Double) {
        now = round
        tilt = Capture.tilt(up: up, screen: screen)
        side = Capture.onItsSide(wide: wide, tilt: tilt)
        guard stage == .going, !timed else { return }
        let step = rules.step(lap, LapLook(at: round - from, tilt: tilt, tip: Capture.tip(up: up), wide: side, seconds: seconds))
        lap = step.lap
        hint = step.hint
        if let take = step.take { want(take) }
        if step.done { finish() }
    }

    /// The time, in seconds from any one moment: by the clock, when its pictures are taken; and how long it's waited for the
    /// last.
    public mutating func clock(_ seconds: Double) {
        time = seconds
        if stage == .going, timed {
            let n = turning.count
            let step = rules.step(turning, at: seconds - began)
            turning = step.timed
            if step.take { want(n) }
            for k in step.drop {
                gone.insert(k)
                if written.remove(k) != nil { drop(k) }
            }
        } else if stage == .finishing, seconds - closing > Self.patience {
            done()
        }
    }

    private mutating func want(_ n: Int) {
        waiting.insert(n)
        wanted.append(n)
    }

    /// The picture the camera's to take now, or none.
    public mutating func next() -> Int? { wanted.isEmpty ? nil : wanted.removeFirst() }

    /// Where picture `n` goes.
    public func file(_ n: Int) -> URL { folder.appendingPathComponent("taken\(n).jpg") }

    private func drop(_ n: Int) { try? FileManager.default.removeItem(at: file(n)) }

    /// Picture `n`'s been written, or it couldn't be (not `kept`): then it's still to be taken.
    public mutating func got(_ n: Int, kept: Bool) {
        waiting.remove(n)
        if !kept || gone.contains(n) {
            drop(n)
            if !timed, !kept { lap.taken.removeAll { $0 == n } }
        } else {
            written.insert(n)
            taken += 1
        }
        if stage == .finishing, waiting.isEmpty { done() }
    }

    /// They're back where they started: by hand, on the way round or by the clock.
    public mutating func stop() {
        guard stage == .going else { return }
        if !timed {
            if rules.enough(lap) { finish() } else { cancel() }
        } else if rules.pictures(turning, at: time - began).isEmpty {
            cancel()
            tooQuick = true
        } else {
            finish()
        }
    }

    private mutating func finish() {
        stage = .finishing
        closing = time
        if waiting.isEmpty { done() }
    }

    private mutating func done() {
        let order: [Int]
        if timed {
            var kept = turning
            kept.kept.removeAll { !written.contains($0.n) }
            order = rules.pictures(kept, at: closing - began)
        } else {
            var kept = lap
            kept.taken.removeAll { !written.contains($0) }
            order = rules.pictures(kept)
        }
        guard !order.isEmpty else { return cancel() }
        pictures = order.map(file)
        stage = .taken
    }

    /// Stopped before it's a spin (or the app was put away): back to the start, its pictures gone.
    public mutating func cancel() {
        clear()
        stage = .ready
    }

    private mutating func clear() {
        wanted = []
        gone.formUnion(waiting)
        waiting = []
        written.forEach(drop)
        written = []
        taken = 0
        lap = Lap()
        pictures = []
    }
}

// MARK: A spin that hasn't been sent

/// A spin kept on the device until it's sent (SpinJob): the listing it's of (or, for something not listed yet, its stock
/// number), whether the spin itself is on its listing (its background's still to blur), and whether it was refused.
public struct SpinJob: Sendable, Hashable {
    /// What a spin that hasn't been sent is waiting for.
    public enum State: String, Sendable { case listing, stopped, offline, wifi, send, blur }

    /// One of the business's listings: its number, and its stock number when it has one.
    public struct Lot: Sendable, Hashable {
        public var id: Int64
        public var stock: String?
        public init(id: Int64, stock: String?) { self.id = id; self.stock = stock }
    }

    /// What it needs to know: whether there's a connection, whether that's Wi-Fi, whether spins only go on Wi-Fi, and the
    /// business's listings.
    public struct Around: Sendable, Hashable {
        public var online: Bool
        public var wifi: Bool
        public var wifiOnly: Bool
        public var lots: [Lot]
        public init(online: Bool, wifi: Bool, wifiOnly: Bool, lots: [Lot]) {
            self.online = online; self.wifi = wifi; self.wifiOnly = wifiOnly; self.lots = lots
        }
    }

    public var lot: Int64?
    public var stock: String?
    public var sent: Bool
    public var stopped: Bool

    public init(lot: Int64? = nil, stock: String? = nil, sent: Bool = false, stopped: Bool = false) {
        self.lot = lot; self.stock = stock; self.sent = sent; self.stopped = stopped
    }

    private static func tidy(_ s: String?) -> String? {
        let t = (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return t.isEmpty ? nil : t
    }

    /// What it's waiting for, and the listing it's for once there is one (a stock number is the same in any case).
    public func state(_ around: Around) -> (state: State, lot: Int64?) {
        let mine = Self.tidy(stock)
        guard let lot = lot ?? mine.flatMap({ m in around.lots.first { Self.tidy($0.stock) == m }?.id }) else { return (.listing, nil) }
        let state: State = if stopped { .stopped }
            else if !around.online { .offline }
            else if around.wifiOnly && !around.wifi { .wifi }
            else if sent { .blur }
            else { .send }
        return (state, lot)
    }
}
