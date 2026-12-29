import Foundation
import Testing
@testable import TyrebiterKit

/// Taking a 360° spin (build 17): which way the device faces, which pictures a walk round takes, what it says on the way and
/// the spin it makes, held to the website's answers (app.json's spinTurned, spinTilt, spinTip, onItsSide, startingAt, lapWalks,
/// timedTurns and spinJobs cases); then a whole spin taken by SpinTaker, as the camera's screen takes one. The Android app's
/// tests read the same cases.
struct SpinCaptureTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func num(_ j: JSON?, _ k: String) -> Double { j?[k]?.number ?? .nan }
    static func yes(_ j: JSON?, _ k: String) -> Bool { j?[k]?.bool ?? false }
    static func sides(_ j: JSON?) -> Sides { Sides(x: num(j, "x"), y: num(j, "y"), z: num(j, "z")) }
    static func array(_ j: JSON?) -> [JSON] { SpotTests.array(j) }
    static func ints(_ j: JSON?) -> [Int] { array(j).map { Int($0.number ?? 0) } }

    let rules: Capture

    init() throws { rules = Capture(try #require(try Fixture.shared().words.spinMake).limits) }

    @Test func whichWayItFacesIsTheWebsites() {
        #expect(rules.limits == CaptureLimits())
        #expect(Self.list("spinTurned").count == 18)
        for c in Self.list("spinTurned") {
            let got = Capture.turned(rate: Self.sides(c["rate"]), up: Self.sides(c["up"]), seconds: Self.num(c, "seconds"))
            #expect(abs(got - Self.num(c, "out")) < 1e-9, "\(c)")
        }
        #expect(Self.list("spinTilt").count == 36)
        for c in Self.list("spinTilt") { #expect(abs(Capture.tilt(up: Self.sides(c["up"]), screen: Int(Self.num(c, "screen"))) - Self.num(c, "out")) < 1e-9, "\(c)") }
        #expect(Self.list("spinTip").count == 9)
        for c in Self.list("spinTip") { #expect(abs(Capture.tip(up: Self.sides(c["up"])) - Self.num(c, "out")) < 1e-9, "\(c)") }
        #expect(Self.list("onItsSide").count == 5)
        for c in Self.list("onItsSide") { #expect(Capture.onItsSide(wide: Self.yes(c, "wide"), tilt: Self.num(c, "tilt")) == Self.yes(c, "out"), "\(c)") }
        #expect(Self.list("startingAt").count == 3)
        for c in Self.list("startingAt") { #expect(Capture.startingAt(Array(0..<Int(Self.num(c, "n"))), first: Int(Self.num(c, "first"))) == Self.ints(c["out"]), "\(c)") }
    }

    @Test func aWalkRoundTakesTheWebsitesPictures() {
        #expect(Self.list("lapWalks").count == 9)
        for (n, c) in Self.list("lapWalks").enumerated() {
            var lap = Lap()
            var takes: [[Int]] = [], says: [String] = [], last = "", done: Int?
            for (i, l) in Self.array(c["looks"]).enumerated() {
                let v = Self.array(l).map { $0.number ?? .nan }
                let step = rules.step(lap, LapLook(at: v[0], tilt: v[1], tip: v[2], wide: v[3] == 1, seconds: i == 0 ? 0 : Self.num(c, "seconds")))
                lap = step.lap
                if let take = step.take { takes.append([i, take]) }
                if last != step.hint.rawValue { last = step.hint.rawValue; says.append("\(i) \(last)") }
                if step.done, done == nil { done = i }
            }
            #expect(takes == Self.array(c["takes"]).map(Self.ints), "walk \(n) takes")
            #expect(says == Self.array(c["says"]).map { "\(Int(Self.array($0)[0].number ?? -1)) \(Self.array($0)[1].string ?? "")" }, "walk \(n) says")
            #expect(done == c["done"]?.number.map { Int($0) }, "walk \(n) done")
            #expect(rules.enough(lap) == Self.yes(c, "enough"), "walk \(n) enough")
            #expect(abs(rules.part(lap) - Self.num(c, "part")) < 1e-6, "walk \(n) part")
            #expect(rules.pictures(lap) == Self.ints(c["pictures"]), "walk \(n) pictures")
        }
    }

    @Test func byTheClockTakesTheWebsitesPictures() {
        #expect(Self.list("timedTurns").count == 6)
        for c in Self.list("timedTurns") {
            let turn = Self.num(c, "turn"), fps = Self.num(c, "fps")
            var timed = rules.timed(), taken = 0, dropped = 0
            for i in 0...Int((turn * fps).rounded()) {
                let step = rules.step(timed, at: Double(i) / fps)
                timed = step.timed
                if step.take { taken += 1 }
                dropped += step.drop.count
            }
            #expect(taken == Int(Self.num(c, "taken")), "\(turn) taken")
            #expect(timed.kept.count == Int(Self.num(c, "kept")), "\(turn) kept")
            #expect(dropped == Int(Self.num(c, "dropped")), "\(turn) dropped")
            #expect(abs(timed.every - Self.num(c, "every")) < 1e-9, "\(turn) every")
            #expect(rules.pictures(timed, at: turn) == Self.ints(c["pictures"]), "\(turn) pictures")
        }
    }

    @Test func whatOneThatHasntBeenSentWaitsForIsTheWebsites() {
        #expect(Self.list("spinJobs").count == 9)
        for c in Self.list("spinJobs") {
            let j = c["job"], a = c["around"]
            let lots = Self.array(a?["lots"]).map { SpinJob.Lot(id: Int64(Self.num($0, "id")), stock: $0["stock_ref"]?.string) }
            let job = SpinJob(lot: j?["lot"]?.number.map { Int64($0) }, stock: j?["stock"]?.string, sent: Self.yes(j, "sent"), stopped: Self.yes(j, "stopped"))
            let got = job.state(SpinJob.Around(online: Self.yes(a, "online"), wifi: Self.yes(a, "wifi"), wifiOnly: Self.yes(a, "wifiOnly"), lots: lots))
            let state = got.state.rawValue, lot = got.lot
            #expect(state == c["out"]?["state"]?.string, "\(c)")
            #expect(lot == c["out"]?["lot"]?.number.map { Int64($0) }, "\(c)")
        }
    }

    // MARK: A spin taken, as the camera's screen takes one

    /// Its top to the left, its camera pointing 5 degrees down.
    static let up = Sides(x: 9.77, y: 0, z: 0.855)

    /// An empty folder for one spin's pictures, gone when the test is.
    final class Folder {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("spin-\(UUID().uuidString)", isDirectory: true)
        init() throws { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true) }
        deinit { try? FileManager.default.removeItem(at: url) }
        var files: [String] { (try? FileManager.default.contentsOfDirectory(atPath: url.path)) ?? [] }
    }

    static func text(_ url: URL) -> String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }

    static func shoot(_ taker: inout SpinTaker, works: (Int) -> Bool = { _ in true }) {
        while let n = taker.next() {
            if works(n) { try? Data("picture \(n)".utf8).write(to: taker.file(n)) }
            taker.got(n, kept: works(n))
        }
    }

    static func countDown(_ taker: inout SpinTaker) {
        taker.start()
        #expect(taker.stage == .counting && taker.count == 3)
        for _ in 0..<3 { taker.tick() }
        #expect(taker.stage == .going)
    }

    static func move(_ taker: inout SpinTaker, _ round: Double) { taker.moved(round: round, up: up, screen: 90, wide: true, seconds: 0.02) }

    @Test func aSpinIsTakenByWalkingRound() throws {
        let folder = try Folder()
        var taker = SpinTaker(rules, timed: false, folder: folder.url)
        // held upright before it starts: it says so
        taker.moved(round: 12, up: Sides(x: 0, y: 9.8, z: 0), screen: 90, wide: true, seconds: 0.02)
        #expect(!taker.side)
        Self.move(&taker, 14)
        #expect(taker.side && abs(taker.tilt) < 0.001)
        Self.countDown(&taker)
        // round from wherever the sensors were as it started, at 8 degrees a second and 50 looks a second
        var round = 14.0
        while taker.stage == .going {
            Self.move(&taker, round)
            Self.shoot(&taker)
            round += 0.16
        }
        #expect(taker.stage == .taken && taker.taken == 36)
        #expect(taker.pictures.map(Self.text) == (0..<36).map { "picture \($0)" })
        #expect((345...360).contains(round - 14))
    }

    @Test func aPictureThatCantBeKeptIsFilledFromTheOneBesideIt() throws {
        let folder = try Folder()
        var taker = SpinTaker(rules, timed: false, folder: folder.url)
        Self.move(&taker, 0)
        Self.countDown(&taker)
        var round = 0.0
        while taker.stage == .going {
            // the other way round, to their left
            Self.move(&taker, -round)
            Self.shoot(&taker) { $0 != -7 }
            round += 0.16
        }
        #expect(taker.stage == .taken && taker.pictures.count == 36)
        // in order round to the right whichever way they walked, the gap the picture beside it
        #expect(Self.text(taker.pictures[0]) == "picture 0" && Self.text(taker.pictures[1]) == "picture -35" && Self.text(taker.pictures[35]) == "picture -1")
        #expect(["picture -8", "picture -6"].contains(Self.text(taker.pictures[29])))
    }

    @Test func backAtTheStartByHandAndStoppedTooSoon() throws {
        let folder = try Folder()
        var taker = SpinTaker(rules, timed: false, folder: folder.url)
        Self.move(&taker, 0)
        Self.countDown(&taker)
        var round = 0.0
        while round < 100 { Self.move(&taker, round); Self.shoot(&taker); round += 0.16 }
        #expect(!taker.enough)
        // not round yet: stopping is starting again, with nothing left behind
        taker.stop()
        #expect(taker.stage == .ready && folder.files.isEmpty)
        Self.countDown(&taker)
        let from = round
        while round - from < 330 { Self.move(&taker, round); Self.shoot(&taker); round += 0.16 }
        #expect(taker.enough)
        taker.stop()
        // to where they stopped, which is where they started: one for each ten degrees
        #expect(taker.stage == .taken && taker.pictures.count == 33)
    }

    @Test func oneOnATurntableByTheClock() throws {
        let folder = try Folder()
        var taker = SpinTaker(rules, timed: true, folder: folder.url)
        taker.clock(100)
        Self.countDown(&taker)
        var at = 100.0
        while at < 104 { taker.clock(at); Self.shoot(&taker); at += 1 / 30.0 }
        taker.stop()
        // too quick for a whole turn: it says so, and waits to start again
        #expect(taker.stage == .ready && taker.tooQuick)
        Self.countDown(&taker)
        #expect(!taker.tooQuick)
        let from = at
        while at - from < 40 { taker.clock(at); Self.shoot(&taker); at += 1 / 30.0 }
        taker.stop()
        #expect(taker.stage == .taken && taker.pictures.count == 36 && Set(taker.pictures).count == 36)
        #expect(taker.pictures.allSatisfy { FileManager.default.fileExists(atPath: $0.path) })
        // the ones it stopped needing are gone
        #expect(folder.files.count <= rules.limits.most)
    }

    @Test func theLastPicturesAreWaitedForButNotForever() throws {
        let folder = try Folder()
        var taker = SpinTaker(rules, timed: false, folder: folder.url)
        Self.move(&taker, 0)
        taker.clock(1)
        Self.countDown(&taker)
        var round = 0.0
        // the camera stops answering just before the end
        while taker.stage == .going {
            Self.move(&taker, round)
            if round < 335 { Self.shoot(&taker) }
            round += 0.16
        }
        #expect(taker.stage == .finishing)
        taker.clock(2)
        #expect(taker.stage == .finishing)
        taker.clock(3.5)
        #expect(taker.stage == .taken && taker.pictures.count >= 34 && taker.pictures.allSatisfy { FileManager.default.fileExists(atPath: $0.path) })
        // put away part way round: nothing's kept
        taker.cancel()
        #expect(taker.stage == .ready && taker.pictures.isEmpty && taker.next() == nil)
    }
}
