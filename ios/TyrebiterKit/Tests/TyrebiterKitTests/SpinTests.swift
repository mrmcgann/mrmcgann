import Foundation
import Testing
@testable import TyrebiterKit

/// 360° spins (migration 88): the viewer's sums held to the website's (app.json's spinStep, spinFrame and spinAngle
/// cases), its words, and a listing with a spin as the API sends it (lot-spin.json).
struct SpinTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func theViewersSumsAreTheWebsites() {
        #expect(Self.list("spinStep").count == 7)
        for c in Self.list("spinStep") {
            let got = Spin.step(width: c["width"]?.number ?? -1, count: Int(c["count"]?.number ?? -1))
            #expect(abs(got - (c["out"]?.number ?? -1)) < 1e-9, "\(c)")
        }
        #expect(Self.list("spinFrame").count == 12)
        for c in Self.list("spinFrame") {
            let got = Spin.frame(start: Int(c["start"]?.number ?? 0), dx: c["dx"]?.number ?? 0, step: c["step"]?.number ?? 0,
                                 count: Int(c["count"]?.number ?? 0), reverse: c["reverse"] == true)
            #expect(got == Int(c["out"]?.number ?? -1), "\(c)")
        }
        #expect(Self.list("spinAngle").count == 7)
        for c in Self.list("spinAngle") {
            #expect(Spin.angle(frame: Int(c["frame"]?.number ?? 0), count: Int(c["count"]?.number ?? 0)) == Int(c["out"]?.number ?? -1), "\(c)")
        }
    }

    @Test func theWordsAreTheWebsites() throws {
        let words = try Fixture.shared().words
        #expect(words.spin("tag") == "360°")
        #expect(words.spin("label", ["title": "2019 Toyota HiLux SR5"]) == "360° spin of the 2019 Toyota HiLux SR5")
        #expect(words.spin("loading", ["pct": "45"]) == "Loading the spin… 45%")
        #expect(words.spin("angle", ["deg": "90"]) == "90° round")
        #expect(!words.spin("hint").isEmpty && !words.spin("play").isEmpty && !words.spin("stop").isEmpty && !words.spin("thumb").isEmpty)
    }

    @Test func aListingWithASpin() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-spin.json"))
        let spin = try #require(l.spin)
        #expect(spin.frames == 36 && spin.urls.count == 36 && spin.width == 1280 && spin.height == 720 && !spin.reverse)
        #expect(spin.urls.first?.hasSuffix("/00.jpg") == true && spin.urls.last?.hasSuffix("/35.jpg") == true)
        #expect(l.lot.spin && l.more.first?.spin == true && l.more.dropFirst().allSatisfy { !$0.spin })
        // a listing without one, and a card the API sent before spins
        let plain = try TyrebiterAPI.parseListing(try Fixture.api("lot-branded.json"))
        #expect(plain.spin == nil && !plain.lot.spin)
        let empty = try TyrebiterAPI.parseListing(Data(#"{"lot":{"id":1,"title":"x","status":"live","spin":true},"spin":{"frames":0,"urls":[]}}"#.utf8))
        #expect(empty.spin == nil && empty.lot.spin)
    }
}
