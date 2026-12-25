import Foundation
import Testing
@testable import TyrebiterKit

/// Hotspots on 360° spins (migration 144): the sums held to the website's (app.json's spotOffset, spotAt and
/// insideProject cases), their words, and a listing whose spin and inside have hotspots as the API sends them
/// (lot-spots.json).
struct SpotTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    static func array(_ j: JSON?) -> [JSON] {
        if case let .array(a)? = j { return a }
        return []
    }

    /// Whether a place is missing (a tuple can't be compared inside #expect).
    static func none<T>(_ v: T?) -> Bool { v == nil }

    @Test func theSumsAreTheWebsites() throws {
        #expect(Self.list("spotOffset").count == 8)
        for c in Self.list("spotOffset") {
            let got = Spots.offset(from: Int(c["from"]?.number ?? 0), at: Int(c["at"]?.number ?? 0), frames: Int(c["frames"]?.number ?? 0))
            #expect(got == Int(c["out"]?.number ?? .nan), "\(c)")
        }
        #expect(Self.list("spotAt").count == 12)
        for c in Self.list("spotAt") {
            let track = Self.array(c["track"]).map { SpotPoint(d: Int($0["d"]?.number ?? 0), x: $0["x"]?.number ?? 0, y: $0["y"]?.number ?? 0) }
            let got = Spots.at(frame: c["frame"]?.number.map { Int($0) }, track: track, at: Int(c["at"]?.number ?? 0), frames: Int(c["frames"]?.number ?? 0))
            if c["out"]?.isNull ?? true {
                #expect(Self.none(got), "\(c)")
            } else {
                let x = got?.x, y = got?.y
                #expect(x == c["out"]?["x"]?.number && y == c["out"]?["y"]?.number, "\(c)")
            }
        }
        #expect(Self.list("insideProject").count == 8)
        for c in Self.list("insideProject") {
            let look = InsideTests.look(c["look"])
            let got = Inside.project(yaw: c["yaw"]?.number ?? 0, pitch: c["pitch"]?.number ?? 0, look: look,
                                     width: c["width"]?.number ?? 0, height: c["height"]?.number ?? 0)
            if c["out"]?.isNull ?? true {
                #expect(Self.none(got), "\(c)")
            } else {
                // a sum's last digit can differ between JavaScript's and Swift's sines: to the hundredth it's kept at
                #expect(abs((got?.x ?? .nan) - (c["out"]?["x"]?.number ?? .nan)) <= 0.011 && abs((got?.y ?? .nan) - (c["out"]?["y"]?.number ?? .nan)) <= 0.011, "\(c)")
            }
        }
    }

    @Test func theirWordsAreTheWebsites() throws {
        let words = try #require(try Fixture.shared().words.spots)
        #expect(words.kinds.map(\.key) == ["feature", "damage"])
        #expect(words.kinds.map(\.colour) == ["blue", "urgent"])
        #expect(words.name("damage") == "Wear or damage")
        let s = ListingSpot(id: 1, kind: "feature", label: "Tow bar")
        #expect(words.dot(s) == "Feature: Tow bar")
        #expect(words.count(1) == "1 hotspot" && words.count(3) == "3 hotspots")
        #expect(words.word("hide") == "Hide hotspots" && words.word("show") == "Show hotspots")
        #expect(words.word("photo", ["label": "Tow bar"]) == "A photo of the hotspot: Tow bar")
        #expect(words.video(s) == "Play the video of the hotspot: Tow bar")
    }

    @Test func aListingWhoseSpinAndInsideHaveHotspots() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-spots.json"))
        let spin = try #require(l.spin)
        #expect(spin.spots.map(\.id) == [41, 42])
        let tow = spin.spots[0]
        #expect(tow.label == "Tow bar and wiring" && tow.frame == 18 && tow.track.count == 3 && !tow.isDamage)
        #expect(tow.photo?.hasSuffix(".jpg") == true)
        #expect(spin.spots[1].isDamage && spin.spots[1].note == nil && spin.spots[1].photo == nil)
        // the tow bar's YouTube video, by its id (opened in YouTube); the scratch has none
        #expect(tow.video == "M7lc1UVf-VE" && spin.spots[1].video == nil)
        #expect(VideoWords.watch(tow.video ?? "")?.absoluteString == "https://www.youtube.com/watch?v=M7lc1UVf-VE")
        // on the picture it's placed on, and a picture on, halfway to the next place
        let placed = try #require(Spots.at(tow, at: 18, frames: spin.frames))
        #expect(placed.x == 0.5 && placed.y == 0.62)
        let next = try #require(Spots.at(tow, at: 19, frames: spin.frames))
        #expect(next.x == 0.5144 && next.y == 0.6167)
        #expect(Self.none(Spots.at(tow, at: 21, frames: spin.frames)))
        let inside = try #require(spin.inside)
        #expect(inside.spots.count == 1 && inside.spots[0].yaw == 332.5 && inside.spots[0].pitch == -24.5)
        // the blurred pictures are the spin's
        #expect(spin.urls.first?.contains("8d3e1f20-6b4a-4c9d-b2e7-5a1c0f9e8d36") == true)
        // a spin without any has none
        #expect(try TyrebiterAPI.parseListing(try Fixture.api("lot-inside.json")).spin?.spots.isEmpty == true)
    }
}
