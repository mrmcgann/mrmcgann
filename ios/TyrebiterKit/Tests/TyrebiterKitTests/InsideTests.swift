import Foundation
import Testing
@testable import TyrebiterKit

/// 360° spins of the inside (migration 136): the viewer's sums held to the website's (app.json's insideStart,
/// insideDrag, insideZoom, insideTurn, insideAngle, insideFacing, insideFacingLine and insideFocal cases), its words, and a
/// listing whose spin has an inside as the API sends it (lot-inside.json).
struct InsideTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    static func look(_ j: JSON?) -> InsideLook {
        InsideLook(yaw: j?["yaw"]?.number ?? .nan, pitch: j?["pitch"]?.number ?? .nan, fov: j?["fov"]?.number ?? .nan)
    }

    /// The same to within a hair (a sum's last digit can differ between JavaScript's and Swift's sines and tangents).
    static func near(_ a: InsideLook, _ j: JSON?) -> Bool {
        let b = look(j)
        return abs(a.yaw - b.yaw) < 1e-9 && abs(a.pitch - b.pitch) < 1e-9 && abs(a.fov - b.fov) < 1e-9
    }

    @Test func theViewersSumsAreTheWebsites() throws {
        let rules = try Fixture.shared().words.insides
        #expect(rules == InsideRules.standard)
        #expect(Self.list("insideStart").count == 6)
        for c in Self.list("insideStart") {
            #expect(Self.near(Inside.start(heading: c["heading"]?.number ?? .nan, rules: rules), c["out"]), "\(c)")
        }
        #expect(Self.list("insideDrag").count == 5)
        for c in Self.list("insideDrag") {
            let got = Inside.drag(Self.look(c["from"]), dx: c["dx"]?.number ?? 0, dy: c["dy"]?.number ?? 0,
                                  width: c["width"]?.number ?? 0, height: c["height"]?.number ?? 0, rules: rules)
            #expect(Self.near(got, c["out"]), "\(c)")
        }
        #expect(Self.list("insideZoom").count == 4)
        for c in Self.list("insideZoom") {
            #expect(Self.near(Inside.zoom(Self.look(c["from"]), factor: c["factor"]?.number ?? 0, rules: rules), c["out"]), "\(c)")
        }
        #expect(Self.list("insideTurn").count == 3)
        for c in Self.list("insideTurn") {
            let got = Inside.turn(Self.look(c["from"]), yaw: c["yaw"]?.number ?? 0, pitch: c["pitch"]?.number ?? 0, rules: rules)
            #expect(Self.near(got, c["out"]), "\(c)")
        }
        #expect(Self.list("insideAngle").count == 7)
        for c in Self.list("insideAngle") {
            #expect(Inside.angle(c["yaw"]?.number ?? 0) == Int(c["out"]?.number ?? -1), "\(c)")
        }
        #expect(Self.list("insideFacing").count == 5)
        for c in Self.list("insideFacing") {
            #expect(Inside.facing(yaw: c["yaw"]?.number ?? 0, heading: c["heading"]?.number ?? 0) == Int(c["out"]?.number ?? -1), "\(c)")
        }
        #expect(Self.list("insideFocal").count == 5)
        for c in Self.list("insideFocal") {
            let f = Inside.focal(fov: c["fov"]?.number ?? 0, width: c["width"]?.number ?? 0, height: c["height"]?.number ?? 0)
            #expect(abs(f.x - (c["out"]?["x"]?.number ?? .nan)) < 1e-12 && abs(f.y - (c["out"]?["y"]?.number ?? .nan)) < 1e-12, "\(c)")
        }
    }

    @Test func whereItsFacingInTheWebsitesWords() throws {
        let words = try Fixture.shared().words
        #expect(Self.list("insideFacingLine").count == 9)
        for c in Self.list("insideFacingLine") {
            #expect(Inside.facingLine(c["facing"]?.number ?? 0, words: words) == c["out"]?.string, "\(c)")
        }
        #expect(words.spin("insideLabel", ["title": "2018 Toyota HiLux SR5 dual cab"]) == "360° view of the inside of the 2018 Toyota HiLux SR5 dual cab")
        #expect(words.spin("outside") == "Outside" && words.spin("inside") == "Inside" && words.spin("insideTag") == "360° inside")
        #expect(!words.spin("insideHint").isEmpty && !words.spin("zoomIn").isEmpty && !words.spin("lookRound").isEmpty && !words.spin("flat").isEmpty)
    }

    @Test func aListingWhoseSpinHasAnInside() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-inside.json"))
        let inside = try #require(l.spin?.inside)
        #expect(inside.heading == 90)
        #expect(inside.url.hasSuffix("/lot-photos/insides/7c4e2a91-3b6d-4f08-a5c2-9e1d0b8f6a34/large.jpg"))
        #expect(inside.small.hasSuffix("/small.jpg"))
        // a spin without one has none
        #expect(try TyrebiterAPI.parseListing(try Fixture.api("lot-spin.json")).spin?.inside == nil)
    }
}
