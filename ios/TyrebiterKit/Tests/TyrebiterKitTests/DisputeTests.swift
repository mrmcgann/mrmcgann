import Foundation
import Testing
@testable import TyrebiterKit

/// A dispute report (migration 96), as the website's pages have it: the form and the report as the API gives them
/// (tests/fixtures/api/dispute-form.json, dispute.json for its buyer and dispute-closed.json for its seller once it's closed),
/// the lines word for word with the website's (tests/fixtures/words/app.json's disputeWhen, reasonWhy, disputeFrom, partyName
/// and disputeFacts), what's checked before it's sent, and the calls. The Android app's DisputeTest is the same.
struct DisputeTests {
    static func words() throws -> DisputeWords { try #require(try Fixture.shared().words.buy?.dispute) }
    static func of<T: Decodable>(_ type: T.Type, _ j: JSON?) throws -> T { try JSONDecoder().decode(type, from: try JSONEncoder().encode(j ?? .null)) }

    @Test func theLinesReadAsTheWebsites() throws {
        let w = try Self.words()
        for c in MemberWordsTests.list("disputeWhen") { #expect(Words.disputeWhen(c["iso"]?.string) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("reasonWhy") { #expect(Words.reasonWhy(c["problem"]?.string) == c["out"]?.string, "\(c)") }
        #expect(MemberWordsTests.list("disputeFrom").count == 7)
        for c in MemberWordsTests.list("disputeFrom") {
            let m = try Self.of(DisputeMessage.self, c["m"])
            #expect(Words.disputeFrom(role: m.role, to: m.to, mine: m.mine, words: w) == c["out"]?.string, "\(c)")
        }
        for c in MemberWordsTests.list("partyName") {
            let p = c["p"]?.isNull == false ? try Self.of(DisputeParty.self, c["p"]) : nil
            #expect(Words.partyName(p) == c["out"]?.string, "\(c)")
        }
        #expect(MemberWordsTests.list("disputeFacts").count == 5)
        for c in MemberWordsTests.list("disputeFacts") {
            guard case let .array(out) = c["out"] else { Issue.record("no facts"); continue }
            let facts = Words.disputeFacts(try Self.of(DisputeSale.self, c["sale"]), seller: c["seller"]?.bool ?? false, words: w)
            #expect(facts.map(\.label) == out.map { $0["label"]?.string ?? "" } && facts.map(\.says) == out.map { $0["says"]?.string ?? "" }, "\(c)")
        }
        #expect(w["filedOn", ["day": "21 December"]] == "Filed on 21 December")
        #expect(w.reason("faulty")?.label == "It's faulty" && w.reason("nope")?.key == "other")
        #expect(w.outcomeWords("sorted").hasPrefix("It's been sorted out") && w.outcomeWords("nope").isEmpty)
    }

    @Test func whatsCheckedBeforeItsSent() throws {
        let w = try Self.words()
        #expect(w.textProblem("It's broken.", first: true) == w.problems["report"] && w.problems["report"]?.isEmpty == false)
        // spaces typed to fill it up don't count
        #expect(w.textProblem("It's    broken          ", first: true) == w.problems["report"])
        #expect(w.textProblem("It doesn't charge, and they won't answer.", first: true) == nil)
        #expect(w.textProblem(" ", first: false) == w.problems["reply"] && w.textProblem("OK", first: false) == nil)
        #expect(w.textProblem(String(repeating: "x", count: w.limits.max + 1), first: false) == w.problems["long"])
        #expect(w.limits.pictures == 5 && w.limits.pictureBytes == 2 * 1024 * 1024)
    }

    @Test func theAPIsAnswersDecode() throws {
        let w = try Self.words()
        let f = try JSONDecoder().decode(DisputeForm.self, from: try Fixture.api("dispute-form.json"))
        #expect(f.ref == "TB-100042" && f.open == nil && f.reasons.count == 6)
        #expect(Words.reasonWhy(f.problem("not_arrived")) == "From Monday 21 December, 7 days after you paid, if it hasn't arrived." && f.problem("faulty") == nil)
        let v = try JSONDecoder().decode(DisputeView.self, from: try Fixture.api("dispute.json"))
        #expect(!v.isSeller && !v.closed && Words.partyName(v.other) == "Westside Trucks Pty Ltd (Wes Ward)")
        #expect(v.messages.map { Words.disputeFrom(role: $0.role, to: $0.to, mine: $0.mine, words: w) } == ["You", "The seller", "Tyrebiter (to the buyer only)"])
        #expect(v.pictures.map(\.id) == [501, 502, 503] && v.can.add && v.can.sorted && v.reviewBy == "2026-12-30")
        #expect(Words.disputeFacts(v.sale, seller: false, words: w).first?.says == "$215 · Courier Australia-wide")
        let c = try JSONDecoder().decode(DisputeView.self, from: try Fixture.api("dispute-closed.json"))
        #expect(c.isSeller && c.closed && !c.can.add && c.outcome == "sorted" && c.outcomeNote == "The seller sent a replacement, and the buyer has it.")
        #expect(Words.partyName(c.other) == "Tia Tester")
        // what our team wrote to the buyer alone isn't the seller's to read
        #expect(c.messages.map { Words.disputeFrom(role: $0.role, to: $0.to, mine: $0.mine, words: w) } == ["The buyer", "You"])
        #expect(Words.disputeFacts(c.sale, seller: true, words: w).first { $0.label == w["sent"] }?.says == "24 December, 11:00 am · Tracking number: 33ABC1234567 (Australia Post).")
    }

    @Test func theCalls() async throws {
        let form = String(decoding: try Fixture.api("dispute-form.json"), as: UTF8.self), report = String(decoding: try Fixture.api("dispute.json"), as: UTF8.self)
        let fake = FakeAPI { r in
            switch (r.method, r.path) {
            case ("GET", "/api/purchases/inv/dispute"): (200, form)
            case ("GET", "/api/disputes/31"): (200, report)
            case ("GET", "/api/disputes/31/pictures/501"): (200, "JPEG")
            case ("POST", "/api/disputes"): (200, #"{"ok":true,"id":31,"pictures":"Each picture can be up to 2 MB."}"#)
            case ("POST", "/api/disputes/31"): (200, #"{"ok":true,"message":104,"pictures":null}"#)
            default: (404, #"{"error":"We couldn't find that dispute report."}"#)
            }
        }
        let api = TyrebiterAPI(site: CardsTests.site, transport: fake), w = try Self.words()
        #expect(try await api.disputeForm("inv").reasons.count == 6)
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xD9])
        let sent = try await api.fileDispute("inv", reason: "faulty", body: "It doesn't charge, and they won't answer.", pictures: [jpeg, jpeg])
        // filed, though a picture couldn't be kept
        #expect(sent.id == 31 && sent.pictures == "Each picture can be up to 2 MB.")
        let filed = try #require(fake.requests.last)
        #expect(filed.contentType?.hasPrefix("multipart/form-data; boundary=") == true)
        let body = String(decoding: filed.body ?? Data(), as: UTF8.self)
        for part in ["name=\"invoiceId\"\r\n\r\ninv\r\n", "name=\"reason\"\r\n\r\nfaulty\r\n", "name=\"body\"\r\n\r\nIt doesn't", "name=\"picture\"; filename=\"picture-1.jpg\"", "filename=\"picture-2.jpg\""] {
            #expect(body.contains(part), "\(part)")
        }
        #expect(try await api.dispute(31).messages.count == 3)
        #expect(try await api.disputePicture(31, 501) == Data("JPEG".utf8))
        #expect(try await api.addToDispute(31, body: "Here's the sheet.", pictures: [jpeg]).pictures == nil)
        let added = String(decoding: fake.requests.last?.body ?? Data(), as: UTF8.self)
        #expect(added.contains("name=\"op\"\r\n\r\nadd\r\n"))
        try await api.closeDispute(31)
        #expect(fake.requests.last?.json == ["op": "sorted"])
        let gone = await #expect(throws: APIFailure.self) { try await api.dispute(7) }
        #expect(gone?.status == 404 && gone?.message == w["notFound"])
    }

    @Test func itsScreensAndLinks() throws {
        #expect(Route.fromLink("/account/disputes/31") == .dispute(id: 31))
        #expect(Route.fromLink("https://tyrebiter.com.au/account/invoices/5a0c/dispute") == .fileDispute(invoice: "5a0c"))
        #expect(Route.fromLink("/account/invoices/5a0c") == .purchase(id: "5a0c") && Route.fromLink("/account/disputes/nope") == nil)
        let all: [Route] = [.dispute(id: 31), .dispute(id: 31, picturesKept: false), .fileDispute(invoice: "5a0c")]
        #expect(try JSONDecoder().decode([Route].self, from: try JSONEncoder().encode(all)) == all)
        #expect(all.allSatisfy { $0.home == .account } && Route.fileDispute(invoice: "5a0c").menu == .purchases)
    }
}
