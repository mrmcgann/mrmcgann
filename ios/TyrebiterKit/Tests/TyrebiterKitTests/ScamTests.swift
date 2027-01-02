import Foundation
import Testing
@testable import TyrebiterKit

/// A message that reads like a known scam (migration 186): what the API sends with it, what's said about it (the website's own lines, in its order:
/// tests/fixtures/words/app.json's scamLines cases), and the two answers. The Android app's ScamTest reads the same.
struct ScamTests {
    @Test func whatItReadsLike() throws {
        let words = try #require(try Fixture.shared().words.scam)
        let cases = MemberWordsTests.list("scamLines")
        #expect(cases.count >= 4)
        func list(_ j: JSON?) -> [String] { if case let .array(a)? = j { a.compactMap(\.string) } else { [] } }
        for c in cases { #expect(words.lines(list(c["signs"])) == list(c["out"]), "\(c)") }
        #expect(words.lines(["weather"]).isEmpty && words.lines([]).isEmpty)
        for w in [words.head, words.report, words.fine, words.reported, words.saidFine, words.why, words.advice] { #expect(!w.isEmpty) }
    }

    @Test func itComesWithTheMessageItIsAbout() throws {
        let chat = try JSONDecoder().decode(ChatDoc.self, from: Data(#"""
        {"id":9,"role":"buyer","status":"open","store":{"name":"Westside Trucks"},"listing":{"title":"Ute"},"last":2,
         "messages":[{"id":1,"from":"buyer","body":"Is it still for sale?","mine":true,"warning":null},
                     {"id":2,"from":"team","body":"Yes. Upgrade your PayID first.","mine":false,"warning":{"id":41,"signs":["payid"],"reported":false}}]}
        """#.utf8))
        #expect(chat.messages[0].warning == nil)
        #expect(chat.messages[1].warning == MessageWarning(id: 41, signs: ["payid"]))
        let asked = try JSONDecoder().decode(SellerQuestion.self, from: Data(#"{"id":"q1","lot_id":7,"title":"Ute","question":"Text me","status":"open","warning":{"id":5,"signs":["elsewhere"],"reported":true}}"#.utf8))
        #expect(asked.warning == MessageWarning(id: 5, signs: ["elsewhere"], reported: true))
        let said = try JSONDecoder().decode(DisputeMessage.self, from: Data(#"{"id":3,"role":"seller","body":"Pay the courier first","mine":false,"warning":{"id":6,"signs":["courier"]}}"#.utf8))
        #expect(said.warning?.signs == ["courier"])
        let bought = try JSONDecoder().decode(PurchaseDetail.self, from: Data(#"{"purchase":{"id":"p","ref":"TB-1","lot_id":7},"lot":{"title":"Ute"},"note_warning":{"id":8,"signs":["payid"]}}"#.utf8))
        #expect(bought.noteWarning?.id == 8)
        // an API from before it says nothing of it
        #expect(try JSONDecoder().decode(ChatDoc.self, from: try Fixture.api("chat.json")).messages.allSatisfy { $0.warning == nil })
    }

    @Test func theTwoAnswers() async throws {
        let fake = FakeAPI { r in r.json?["op"] == .string("fine") ? (200, #"{"id":41,"state":"fine"}"#) : (200, #"{"id":41,"state":"reported"}"#) }
        let api = TyrebiterAPI(site: ChatTests.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        #expect(try await api.answerWarning(41, report: false) == "fine")
        #expect(try await api.answerWarning(41, report: true) == "reported")
        #expect(fake.requests.map(\.path) == ["/api/messages/warnings/41", "/api/messages/warnings/41"] && fake.requests.allSatisfy { $0.method == "POST" })
    }
}
