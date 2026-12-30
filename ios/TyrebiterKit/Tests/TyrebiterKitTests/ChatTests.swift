import Foundation
import Testing
@testable import TyrebiterKit

/// Live chat (migration 137): the API's answers as they're saved, the buyer's side of the website's sums and sentences
/// (tests/fixtures/words/app.json's chat cases), the routes the website's links and alerts open, and the calls. The
/// Android app's ChatTest reads the same.
struct ChatTests {
    static let site = URL(string: "https://tyrebiter.com.au")!
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func theAnswersRead() throws {
        let chat = try JSONDecoder().decode(ChatDoc.self, from: try Fixture.api("chat.json"))
        #expect(chat.id == 9 && chat.isOpen && chat.shared && chat.last == 34 && chat.teamRead == 34)
        #expect(chat.store.name == "Westside Trucks" && chat.store.online && chat.store.greeting == "Hi! Ask us anything about our cars.")
        #expect(chat.listing.title == "2019 Mazda CX-5 Maxx" && chat.listing.isLive)
        #expect(chat.messages.map(\.from) == ["buyer", "buyer", "team", "note"])
        #expect(chat.messages[2].name == "Sam" && !chat.messages[2].mine && chat.messages[0].mine)
        let opened = try JSONDecoder().decode(ChatOpen.self, from: try Fixture.api("chat-open.json"))
        #expect(opened.can && opened.why == nil && opened.chat?.id == 9 && opened.store?.online == true)
        let mine = try JSONDecoder().decode(MyChats.self, from: try Fixture.api("chats.json"))
        #expect(mine.chats.first?.store.name == "Westside Trucks" && mine.chats.first?.last?.kind == "shared")
        // the listing says the business has it on, and its greeting
        let lot = try TyrebiterAPI.parseListing(try Fixture.api("lot-chat.json"))
        #expect(lot.seller?.store?.chat == StoreChat(greeting: "Hi! Ask us anything about our cars.", online: true))
        #expect(try TyrebiterAPI.parseListing(try Fixture.api("lot-branded.json")).seller?.store?.chat == nil)
        // saying little still reads
        let none = try JSONDecoder().decode(ChatOpen.self, from: Data(#"{"can":false,"why":"blocked","store":null,"chat":null}"#.utf8))
        #expect(!none.can && none.why == "blocked" && none.chat == nil)
    }

    /// A business's team reads its own side (a watch, or an alert they answer): who's who the other way round.
    @Test func aBusinesssOwnSide() throws {
        let words = try #require(try Fixture.shared().words.chat)
        func chat(_ buyer: String?) throws -> ChatDoc {
            let who = buyer.map { #"{"first_name":"\#($0)","member":"cal_1","here":true}"# } ?? #"{"first_name":null,"member":null,"forgotten":true}"#
            return try JSONDecoder().decode(ChatDoc.self, from: Data(#"{"id":9,"role":"team","status":"open","store":{"name":"Westside Trucks"},"listing":{"title":"Ute"},"buyer":\#(who)}"#.utf8))
        }
        #expect(try chat("Cal").side == "team" && chat("Cal").buyer == "Cal" && chat(nil).buyer == nil)
        let first = try JSONDecoder().decode(ChatDoc.self, from: try Fixture.api("chat.json"))
        #expect(first.side == "buyer" && first.buyer == nil)
        let from = Self.list("chatFrom").filter { $0["side"]?.string == "team" }
        #expect(from.count >= 4)
        for c in from {
            let m = ChatMessage(id: 1, from: c["m"]?["from"]?.string ?? "", name: c["m"]?["name"]?.string, body: "", at: "", mine: false)
            #expect(ChatLines.from(m, in: try chat(c["buyer"]?.string), words: words) == c["out"]?.string, "\(c)")
        }
        let ended = Self.list("chatEndedLine").filter { $0["side"]?.string == "team" }
        #expect(ended.count >= 4)
        for c in ended {
            let m = ChatMessage(id: 1, from: "note", body: c["by"]?.string ?? "", kind: "ended", at: "", mine: false)
            #expect(ChatLines.note(m, in: try chat(c["buyer"]?.string), words: words) == c["out"]?.string, "\(c)")
        }
        let shared = ChatMessage(id: 1, from: "note", body: "0412 000 111", kind: "shared", at: "", mine: false)
        #expect(ChatLines.note(shared, in: try chat("Cal"), words: words) == "Cal shared their mobile and email.\n0412 000 111")
        // and the buyer's stays as it was
        #expect(ChatLines.note(shared, in: first, words: words) == ChatLines.note(shared, store: first.store.name, words: words))
        #expect(ChatLines.from(first.messages[2], in: first, words: words) == "Sam at Westside Trucks")
    }

    @Test func theSumsAndSentencesAreTheWebsites() throws {
        let words = try #require(try Fixture.shared().words.chat)
        #expect(words.limits.message == 1000 && words.limits.poll == 3 && words.limits.pollQuiet == 10 && words.limits.quietAfter == 120)
        #expect(words.word("button", ["store": "Westside Trucks"]) == "Chat with Westside Trucks")
        #expect(words.whyLine("blocked").contains("still email them"))
        #expect(words.whyLine(nil) == words.why["off"])
        #expect(words.reasons.map(\.key) == ["scam", "abuse", "spam", "other"])
        #expect(Self.list("chatClean").count >= 9)
        for c in Self.list("chatClean") { #expect(ChatLines.clean(c["text"]?.string ?? "") == c["out"]?.string, "\(c)") }
        for c in Self.list("chatProblem") { #expect(ChatLines.problem(c["text"]?.string ?? "", words: words) == c["out"]?.string, "\(c)") }
        for c in Self.list("chatWhen") {
            let now = try #require(Words.instant(c["now"]?.string))
            #expect(ChatLines.when(c["iso"]?.string ?? "", zone: TimeZone(identifier: c["zone"]?.string ?? "")!, now: now) == c["out"]?.string, "\(c)")
        }
        // the buyer's side of who wrote it, how it ended and the list's last line
        let mineFrom = Self.list("chatFrom").filter { $0["side"]?.string == "buyer" }
        #expect(mineFrom.count >= 3)
        for c in mineFrom {
            let m = ChatMessage(id: 1, from: c["m"]?["from"]?.string ?? "", name: c["m"]?["name"]?.string, body: "", at: "", mine: false)
            #expect(ChatLines.from(m, store: c["store"]?.string ?? "", words: words) == c["out"]?.string, "\(c)")
        }
        let ended = Self.list("chatEndedLine").filter { $0["side"]?.string == "buyer" }
        #expect(ended.count >= 4)
        for c in ended { #expect(ChatLines.ended(c["by"]?.string, store: c["store"]?.string ?? "", words: words) == c["out"]?.string, "\(c)") }
        let lines = Self.list("chatLastLine").filter { $0["side"]?.string == "buyer" }
        #expect(lines.count >= 3)
        for c in lines {
            let l = c["last"]
            let last = l == nil || l == .null ? nil
                : ChatLine.Last(from: l?["from"]?.string ?? "", name: l?["name"]?.string, body: l?["body"]?.string ?? "", kind: l?["kind"]?.string ?? "text")
            #expect(ChatLines.lastLine(last, store: c["store"]?.string ?? "", words: words) == c["out"]?.string, "\(c)")
        }
        // "Seen" under their last one once the business has read that far, and what's new added once each
        let chat = try JSONDecoder().decode(ChatDoc.self, from: try Fixture.api("chat.json"))
        #expect(ChatLines.seenId(chat.messages, teamRead: chat.teamRead) == 32)
        #expect(ChatLines.seenId(chat.messages, teamRead: 31) == nil)
        let more = ChatLines.merge(chat.messages, [chat.messages[3], ChatMessage(id: 35, from: "team", name: "Sam", body: "See you then.", at: "", mine: false)])
        #expect(more.map(\.id) == [31, 32, 33, 34, 35])
        #expect(ChatLines.length("😀 ok") == 4 && ChatLines.length("🇦🇺") == 2)
    }

    @Test func theRoutes() {
        #expect(Route.fromLink("/account/chats") == .chats)
        #expect(Route.fromLink("/account/chats/9") == .chat(id: 9))
        #expect(Route.fromLink("https://tyrebiter.com.au/account/chats/12") == .chat(id: 12))
        #expect(Route.fromLink("/account/chats/x") == nil)
        #expect(Route.fromLink("/dealer/chat?c=9") == nil)
        #expect(Route.chat(id: 9).home == .account && Route.chats.home == .account)
    }

    @Test func theCalls() async throws {
        let doc = String(decoding: try Fixture.api("chat.json"), as: UTF8.self)
        let fake = FakeAPI { r in
            if r.token != "a1" { return (401, #"{"error":"Log in to chat."}"#) }
            if r.path == "/api/chats" && r.method == "GET" { return (200, #"{"unread":0,"chats":[]}"#) }
            if r.path.hasPrefix("/api/chats/lot/") { return (200, #"{"can":true,"why":null,"store":null,"chat":null}"#) }
            return (200, doc)
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        #expect(try await api.myChats().chats.isEmpty)
        #expect(try await api.chatOpen(lot: 10716).can)
        _ = try await api.startChat(lot: 10716, body: "Is it still available?")
        _ = try await api.readChat(9)
        _ = try await api.readChat(9, after: 34)
        _ = try await api.sendChat(9, body: "Saturday works", after: 34)
        _ = try await api.shareChat(9, after: 34)
        _ = try await api.closeChat(9, after: 34)
        _ = try await api.reportChat(9, reason: "scam", note: "A gift card deposit.", after: 34)
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/chats", "/api/chats/lot/10716", "/api/chats", "/api/chats/9", "/api/chats/9?after=34", "/api/chats/9", "/api/chats/9", "/api/chats/9", "/api/chats/9"])
        #expect(sent[2].method == "POST" && sent[2].json?["lotId"] == .number(10716) && sent[2].json?["body"] == .string("Is it still available?"))
        #expect(sent[5].json?["op"] == .string("send") && sent[5].json?["after"] == .number(34))
        #expect(sent[6].json?["op"] == .string("share") && sent[7].json?["op"] == .string("close"))
        #expect(sent[8].json?["reason"] == .string("scam") && sent[8].json?["note"] == .string("A gift card deposit."))
        // logged out: the API's words
        let out = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore()))
        await #expect(throws: APIFailure.self) { try await out.myChats() }
    }
}
