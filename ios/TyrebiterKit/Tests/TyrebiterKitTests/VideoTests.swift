import Foundation
import Testing
@testable import TyrebiterKit

/// A listing's YouTube video (migration 124): a link read as the website reads it (app.json's youtubeId cases), its words,
/// who can add one, the call, a draft's video, and a listing with one as the API sends it (lot-video.json). The Android
/// app's tests read the same.
struct VideoTests {
    static func words() throws -> VideoWords { try #require(try Fixture.shared().words.video) }

    @Test func aLinkIsReadAsTheWebsiteReadsIt() throws {
        let v = try Self.words()
        #expect(MemberWordsTests.list("youtubeId").count >= 19)
        for c in MemberWordsTests.list("youtubeId") {
            let id = v.id(c["text"]?.string)
            #expect(id == c["out"]?.string, "\(c)")
            if let id { #expect(VideoWords.watch(id)?.absoluteString == c["watch"]?.string, "\(c)") }
        }
    }

    @Test func theWordsAreTheWebsites() throws {
        let v = try Self.words()
        #expect(v["title"] == "Video" && v["add"] == "Add video")
        #expect(v.noRoom(10) == "A listing can have 10 photos and videos in all: remove a photo to add a video.")
        #expect(v.playLabel("2019 Toyota HiLux SR5") == "Play the video of the 2019 Toyota HiLux SR5")
        #expect(v["hint"].contains("Public or Unlisted") && v["from"].contains("press Play") && !v["app"].isEmpty)
        // anything but a part, and a part from a business with a store
        #expect(VideoWords.open(parts: false, store: false) && VideoWords.open(parts: true, store: true))
        #expect(!VideoWords.open(parts: true, store: false))
    }

    @Test func theCallAndADraftsVideo() async throws {
        let fake = FakeAPI { _ in (200, #"{"ok":true,"video":"Tyreb1terVd","said":"Your video's on the listing. It plays from YouTube.","watch":"https://www.youtube.com/watch?v=Tyreb1terVd"}"#) }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        let saved = try await api.setVideo(lotId: 10716, video: "https://youtu.be/Tyreb1terVd")
        #expect(saved.video == "Tyreb1terVd" && saved.said.hasPrefix("Your video's on"))
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/listings/video"] && sent[0].method == "POST")
        #expect(sent[0].json?["lotId"] == .number(10716) && sent[0].json?["video"] == "https://youtu.be/Tyreb1terVd")
        let off = try JSONDecoder().decode(VideoSaved.self, from: Data(#"{"ok":true,"video":null,"said":"The video's off the listing."}"#.utf8))
        #expect(off.video == nil)
        let draft = try JSONDecoder().decode(ListingDraft.self, from: Data(#"{"id":7,"status":"draft","form":{},"photos":[],"video":"Tyreb1terVd","videoStore":true}"#.utf8))
        #expect(draft.video == "Tyreb1terVd" && draft.videoStore)
        let none = try JSONDecoder().decode(ListingDraft.self, from: Data(#"{"id":7,"status":"draft"}"#.utf8))
        #expect(none.video == nil && !none.videoStore)
    }

    @Test func aListingWithAVideo() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-video.json"))
        #expect(l.video == "Tyreb1terVd" && l.spin != nil)
        #expect(try TyrebiterAPI.parseListing(try Fixture.api("lot-spin.json")).video == nil)
        // only as YouTube's ids are written
        #expect(try TyrebiterAPI.parseListing(Data(#"{"lot":{"id":1,"title":"x","status":"live","youtube":"https://example.com"}}"#.utf8)).video == nil)
    }
}
