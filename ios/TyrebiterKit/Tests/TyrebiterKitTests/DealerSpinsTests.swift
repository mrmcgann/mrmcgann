import Foundation
import Testing
@testable import TyrebiterKit

/// A business's 360° spins in the app (build 17): the page and a listing's hotspots as the API sends them (dealer-spins.json,
/// dealer-spots.json), what's said of each and where a hotspot's placed word for word and number for number with the website's
/// (app.json's spinLine, insideLine, spotsLine, stockProblem, spinMatches, spotPlace, insideAim, panoramaProblem and spotProblem
/// cases), and the calls. The Android app's tests are the same.
struct DealerSpinsTests {
    typealias Cases = SpinCaptureTests

    let words: SpinMakeWords
    let shared: Shared

    init() throws {
        shared = try Fixture.shared()
        words = try #require(shared.words.spinMake)
    }

    static func track(_ j: JSON?) -> [SpotPoint] { Cases.array(j).map { SpotPoint(d: Int(Cases.num($0, "d")), x: Cases.num($0, "x"), y: Cases.num($0, "y")) } }

    @Test func whatsSaidOfEachIsTheWebsites() {
        #expect(Cases.list("spinLine").count == 6)
        for c in Cases.list("spinLine") {
            let s = DealerSpin(frames: Int(Cases.num(c, "frames")), source: c["source"]?.string ?? "", madeAt: c["made_at"]?.string ?? "", by: c["by"]?.string)
            #expect(words.line(s) == c["out"]?.string)
        }
        #expect(Cases.list("insideLine").count == 2)
        for c in Cases.list("insideLine") { #expect(words.line(DealerInside(madeAt: c["made_at"]?.string ?? "", by: c["by"]?.string)) == c["out"]?.string) }
        #expect(Cases.list("spotsLine").count == 4)
        for c in Cases.list("spotsLine") { #expect(words.line(SpinListing.Spots(outside: Int(Cases.num(c, "outside")), inside: Int(Cases.num(c, "inside")))) == c["out"]?.string) }
        #expect(Cases.list("stockProblem").count == 6)
        for c in Cases.list("stockProblem") { #expect(words.stockProblem(c["typed"]?.string ?? "") == c["out"]?.string, "\(c)") }
        #expect(Cases.list("spinMatches").count == 14)
        for c in Cases.list("spinMatches") {
            let l = c["listing"]
            let listing = SpinListing(id: Int64(Cases.num(l, "id")), title: l?["title"]?.string ?? "", stockRef: l?["stock_ref"]?.string)
            #expect(listing.matches(c["text"]?.string ?? "") == Cases.yes(c, "out"), "\(c)")
        }
        #expect(words.pictures(12) == "12 pictures taken" && words.pictures(1) == "1 picture taken")
        #expect(words.openSpots(3) == "Hotspots (3)")
        #expect(Set(words.says.keys) == Set(LapHint.allCases.map(\.rawValue)))
    }

    @Test func aHotspotsPlacedAsTheWebsitePlacesIt() {
        #expect(words.spot == SpotLimits())
        #expect(Cases.list("spotPlace").count == 7)
        for c in Cases.list("spotPlace") {
            let was = SpotDraft(frame: c["frame"]?.number.map { Int($0) }, track: Self.track(c["track"]))
            var draft = was
            let how = draft.placed(at: Int(Cases.num(c, "at")), x: Cases.num(c, "x"), y: Cases.num(c, "y"), frames: Int(Cases.num(c, "frames")), limits: words.spot)
            if let said = c["out"]?.string {
                #expect(how.rawValue == said && draft == was, "\(c)")
            } else {
                #expect(how == .placed && draft.frame == Int(Cases.num(c["out"], "frame")) && draft.track == Self.track(c["out"]?["track"]), "\(c)")
            }
        }
        #expect(Cases.list("insideAim").count == 4)
        for c in Cases.list("insideAim") {
            let got = Inside.aim(x: Cases.num(c, "x"), y: Cases.num(c, "y"), look: InsideTests.look(c["look"]), width: Cases.num(c, "width"), height: Cases.num(c, "height"), rules: shared.words.insides)
            let yaw = got.yaw, pitch = got.pitch
            #expect(abs(yaw - Cases.num(c["out"], "yaw")) < 1e-9 && abs(pitch - Cases.num(c["out"], "pitch")) < 1e-9, "\(c)")
        }
        #expect(Cases.list("spotProblem").count == 6)
        for c in Cases.list("spotProblem") {
            #expect(words.problem(SpotDraft(kind: c["kind"]?.string ?? "", label: c["label"]?.string ?? "", note: c["note"]?.string ?? "")) == c["out"]?.string, "\(c)")
        }
        #expect(words.inside == InsideMaking())
        #expect(Cases.list("panoramaProblem").count == 8)
        for c in Cases.list("panoramaProblem") { #expect(words.inside.problem(width: Int(Cases.num(c, "width")), height: Int(Cases.num(c, "height"))) == c["out"]?.string, "\(c)") }
        #expect(["notPanorama", "tooSmall", "tooBig", "unreadable"].allSatisfy { !words.insides[$0].isEmpty })
    }

    @Test func thePageAndAListingsHotspotsAsTheAPISendsThem() throws {
        let page = try JSONDecoder().decode(DealerSpins.self, from: try Fixture.api("dealer-spins.json"))
        #expect(page.can && page.live && page.isOwner && page.blur == DealerSpins.Blur(on: false, set: true, ready: true) && page.store == "Westside Trucks")
        let hilux = try #require(page.listings.first { $0.id == 10717 }), spin = try #require(hilux.spin)
        #expect(spin.isBlurred && spin.source == "app" && spin.plain.count == spin.urls.count && spin.urls.first != spin.plain.first)
        #expect(hilux.spots.all == 3)
        let view = spin.view(inside: hilux.inside)
        #expect(view.urls.count == spin.frames && view.inside?.heading == 90 && view.inside?.url.hasSuffix("large.jpg") == true)
        let other = page.listings.first { $0.id == 10720 }?.spin
        #expect(other?.reverse == true && other?.source == "video")
        #expect(page.listings.contains { $0.status == "draft" && $0.spin == nil })

        let spots = try JSONDecoder().decode(SpotsPage.self, from: try Fixture.api("dealer-spots.json"))
        #expect(spots.can && spots.lot == 10717 && spots.inside != nil && !spots.photos.isEmpty)
        let bar = try #require(spots.spots.first), dot = bar.view(spots.photos)
        #expect(dot.frame == 18 && dot.track.count == 3 && dot.photo?.hasSuffix("2.jpg") == true && !dot.isDamage)
        let within = try #require(spots.spots.first { $0.place == "inside" })
        #expect(within.yaw == 120 && within.pitch == -18 && within.track == nil)
        // one of theirs to change, sent back as it came
        let draft = SpotDraft(bar)
        #expect(draft.isPlaced && draft.photo == bar.photoId && draft.video.isEmpty)
        #expect(draft.json["id"] == 1 && draft.json["yaw"] == nil)
        #expect(draft.json["track"] == [["d": -2, "x": 0.42, "y": 0.7], ["d": 0, "x": 0.5, "y": 0.71], ["d": 2, "x": 0.58, "y": 0.7]])
        var inside = SpotDraft(within)
        #expect(inside.json["frame"] == nil && inside.json["yaw"] == 120 && inside.isPlaced)
        inside.unplace()
        #expect(!inside.isPlaced)
    }

    @Test func whoseBusinessItIs() throws {
        let me = try JSONDecoder().decode(Me.self, from: Data(#"{"profile":{"id":"u","dealer":{"role":"stock","store":"Westside Trucks","slug":"westside-utes"}}}"#.utf8))
        #expect(me.profile?.dealer?.role == "stock" && me.profile?.dealer?.store == "Westside Trucks")
        #expect(try JSONDecoder().decode(Me.self, from: Data(#"{"profile":{"id":"u","dealer":null}}"#.utf8)).profile?.dealer == nil)
    }

    /// What's been sent so far of a big one, the most of it yet.
    final class Most: @unchecked Sendable {
        private let lock = NSLock()
        private var most = 0.0
        var value: Double { lock.withLock { most } }
        func saw(_ v: Double) { lock.withLock { most = max(most, v) } }
    }

    @Test func theCalls() async throws {
        let spots = String(decoding: try Fixture.api("dealer-spots.json"), as: UTF8.self), spins = String(decoding: try Fixture.api("dealer-spins.json"), as: UTF8.self)
        let fake = FakeAPI { r in
            switch (r.method, r.path, r.json?["op"]?.string) {
            case ("GET", "/api/dealer/spins/10717/spots", _): (200, spots)
            case (_, "/api/dealer/spins/10717/spots", "save"): (200, #"{"ok":true,"lot":10717,"spot":{"id":4,"place":"outside","kind":"damage","label":"Chip","frame":2,"track":[{"d":0,"x":0.5,"y":0.5}]}}"#)
            case ("GET", "/api/dealer/spins", _): (200, spins)
            case (_, "/api/dealer/spins/10717", "blur"): (200, #"{"ok":true,"blur_key":"b","urls":["https://photos.example/b/00.jpg"],"plain":["https://photos.example/a/00.jpg"]}"#)
            case (_, "/api/dealer/spins/10717", "inside-turn"): (200, #"{"ok":true,"heading":45}"#)
            default: (200, #"{"ok":true}"#)
            }
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: fake)
        #expect(try await api.dealerSpins().listings.count == 8)
        // the pictures in order, and nothing else of them
        let most = Most()
        try await api.sendSpin(10717, pictures: ["one", "two", "three", "three"].map { Data($0.utf8) }, reverse: false) { most.saw($0) }
        let sent = try #require(fake.requests.last), form = String(decoding: sent.body ?? Data(), as: UTF8.self)
        #expect(sent.method == "POST" && sent.path == "/api/dealer/spins" && sent.contentType?.hasPrefix("multipart/form-data") == true)
        #expect(form.contains("name=\"lotId\"\r\n\r\n10717") && form.contains("name=\"source\"\r\n\r\napp") && form.contains("name=\"reverse\"\r\n\r\nfalse"))
        #expect((0..<4).allSatisfy { form.contains("name=\"frame\"; filename=\"0\($0).jpg\"") })
        let one = try #require(form.range(of: "\r\n\r\none\r\n")), two = try #require(form.range(of: "\r\n\r\ntwo\r\n")), three = try #require(form.range(of: "\r\n\r\nthree\r\n"))
        #expect(one.lowerBound < two.lowerBound && two.lowerBound < three.lowerBound && most.value == 1)
        #expect(try await api.blurSpin(10717).key == "b")
        #expect(fake.requests.last?.json == ["op": "blur"])
        try await api.turnSpin(10717, reverse: true)
        #expect(fake.requests.last?.json == ["op": "turn", "reverse": true])
        try await api.unblurSpin(10717)
        #expect(fake.requests.last?.json == ["op": "blur-off"])
        try await api.removeSpin(10717)
        #expect(fake.requests.last?.json == ["op": "remove"])
        #expect(try await api.turnInside(10717, heading: 45) == 45)
        #expect(fake.requests.last?.json == ["op": "inside-turn", "heading": 45])
        try await api.removeInside(10717)
        #expect(fake.requests.last?.json == ["op": "inside-remove"])
        try await api.blurNewSpins(true)
        #expect(fake.requests.last?.path == "/api/dealer/spins/settings" && fake.requests.last?.json == ["blur": true])
        try await api.sendInside(10717, heading: 90, large: Data("large".utf8), small: Data("small".utf8))
        let inside = String(decoding: fake.requests.last?.body ?? Data(), as: UTF8.self)
        #expect(fake.requests.last?.path == "/api/dealer/spins/inside" && inside.contains("name=\"heading\"\r\n\r\n90") && inside.contains("filename=\"large.jpg\"") && inside.contains("filename=\"small.jpg\""))
        #expect(try await api.dealerSpots(10717).lot == 10717)
        let spot = try await api.saveSpot(10717, SpotDraft(kind: "damage", label: "Chip", frame: 2, track: [SpotPoint(d: 0, x: 0.5, y: 0.5)]))
        #expect(spot.id == 4)
        #expect(fake.requests.last?.json == ["op": "save", "spot": ["place": "outside", "kind": "damage", "label": "Chip", "note": "", "photo": nil, "video": "", "frame": 2,
                                                                    "track": [["d": 0, "x": 0.5, "y": 0.5]]]])
        try await api.removeSpot(10717, id: 4)
        #expect(fake.requests.last?.json == ["op": "remove", "id": 4])
    }

    @Test func aLongCallKeepsTheMemberLoggedIn() async throws {
        // a pass that ran out while a spin was being taken: refreshed once, then the pictures sent again
        let fake = FakeAPI { r in
            r.path == "/api/auth/refresh" ? (200, #"{"session":{"access_token":"new","refresh_token":"next"}}"#)
                : r.token == "old" ? (401, #"{"error":"Log in first.","code":"signed_out"}"#) : (200, #"{"ok":true}"#)
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "old", refresh: "refresh"))))
        try await api.sendSpin(7, pictures: [Data("one".utf8)], reverse: true)
        let posts = fake.requests.filter { $0.path == "/api/dealer/spins" }
        #expect(posts.map(\.token) == ["old", "new"])
        #expect(posts.allSatisfy { String(decoding: $0.body ?? Data(), as: UTF8.self).contains("true") })
    }
}
