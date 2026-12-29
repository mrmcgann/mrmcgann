import Foundation
import Testing
@testable import TyrebiterKit

/// Spins taken with this device that haven't been sent (build 17): kept until they are, one at a time, whatever the
/// connection's doing, and never another member's. The Android app's tests are the same.
@MainActor
struct SpinQueueTests {
    /// The API as the queue sees it, saying what it was sent.
    final class Post: SpinPost, @unchecked Sendable {
        private let lock = NSLock()
        private var _user: String? = "sally"
        private var _lots = [SpinListing(id: 7, title: "2021 Toyota HiLux SR5", stockRef: "AB-12"), SpinListing(id: 9, title: "2018 Ford Ranger")]
        private var _did: [String] = []
        /// What goes wrong, by what's asked for ("send 7 abc"), one after another.
        private var fails: [String: [APIFailure]] = [:]

        var who: String? { get { lock.withLock { _user } } set { lock.withLock { _user = newValue } } }
        var lots: [SpinListing] { get { lock.withLock { _lots } } set { lock.withLock { _lots = newValue } } }
        var did: [String] { lock.withLock { _did } }
        func fail(_ what: String, _ with: [APIFailure]) { lock.withLock { fails[what] = with } }

        private func ask(_ what: String) throws {
            let failure = lock.withLock { () -> APIFailure? in
                _did.append(what)
                guard var left = fails[what], !left.isEmpty else { return nil }
                let first = left.removeFirst()
                fails[what] = left
                return first
            }
            if let failure { throw failure }
        }

        func user() async -> String? { who }
        func listings() async throws -> [SpinListing] { try ask("listings"); return lots }
        func send(_ lot: Int64, pictures: [URL], reverse: Bool, gone: @escaping @Sendable (Double) -> Void) async throws {
            gone(0.5)
            try ask("send \(lot) \(pictures.map(SpinCaptureTests.text).joined())\(reverse ? " reversed" : "")")
        }
        func blur(_ lot: Int64) async throws { try ask("blur \(lot)") }
    }

    /// The device: its connection, and whether spins only go on Wi-Fi.
    final class Device {
        var connection = Connection()
        var wifiOnly = false
    }

    let folder: SpinCaptureTests.Folder
    let post = Post()
    let device = Device()
    let store: SpinStore
    let sender: SpinSender

    init() throws {
        folder = try SpinCaptureTests.Folder()
        store = SpinStore(folder.url.appendingPathComponent("spins"))
        let device = device
        sender = SpinSender(store, post: post, connection: { device.connection }, wifiOnly: { device.wifiOnly })
    }

    private func taken(_ id: String, _ lot: Int64?, _ words: String, stock: String? = nil, blur: Bool = false, reverse: Bool = false, at: Double = 1) async throws {
        let taking = try store.taking()
        let files = try words.map { c in
            let f = taking.appendingPathComponent("\(c).jpg")
            if !FileManager.default.fileExists(atPath: f.path) { try Data("\(c)".utf8).write(to: f) }
            return f
        }
        try await sender.add(WaitingSpin(id: id, user: "sally", lot: lot, stock: stock, reverse: reverse, blur: blur, takenAt: at), order: files)
    }

    @Test func eachGoesInTheOrderItWasTakenThenItsBlur() async throws {
        // the second picture twice, in a gap's place
        try await taken("one", 7, "abbc", blur: true, at: 1)
        try await taken("two", 9, "xyz", reverse: true, at: 2)
        #expect(sender.waiting.map(\.id) == ["one", "two"] && sender.waiting[0].pictures == 4)
        #expect(await sender.run() == .done)
        #expect(post.did == ["send 7 abbc", "blur 7", "send 9 xyz reversed"])
        // nothing's left on the device but the folder the camera uses
        #expect(sender.waiting.isEmpty && sender.now == nil && store.all().isEmpty)
        #expect(sender.sent?.lot == 9)
    }

    @Test func theyWaitForAConnectionAndForWifiIfTheyreToldTo() async throws {
        try await taken("one", 7, "abc")
        device.connection = Connection(online: false, wifi: false)
        #expect(sender.state(sender.waiting[0]).state == .offline)
        #expect(await sender.run() == .later)
        device.connection = Connection(online: true, wifi: false)
        device.wifiOnly = true
        #expect(sender.state(sender.waiting[0]).state == .wifi)
        #expect(await sender.run() == .wifi)
        #expect(post.did.isEmpty)
        // "Send it now", this once
        await sender.again(sender.waiting[0])
        #expect(await sender.run() == .done)
        #expect(post.did == ["send 7 abc"])
    }

    @Test func oneOfSomethingThatIsntListedWaitsForItsStockNumber() async throws {
        try await taken("one", nil, "abc", stock: " new-9 ")
        #expect(await sender.run() == .listing)
        #expect(post.did == ["listings"])
        post.lots += [SpinListing(id: 12, title: "2024 Isuzu D-Max", stockRef: "NEW-9")]
        #expect(await sender.run() == .done)
        #expect(post.did == ["listings", "listings", "send 12 abc"])
        #expect(sender.sent?.title == "2024 Isuzu D-Max")
    }

    @Test func whatsRefusedStopsWithTheApisWordsAndTheRestStillGo() async throws {
        try await taken("one", 7, "abc", at: 1)
        try await taken("two", 9, "xyz", at: 2)
        post.fail("send 7 abc", [APIFailure(status: 403, message: "360° spins come with a dealer package.")])
        #expect(await sender.run() == .done)
        #expect(post.did == ["send 7 abc", "send 9 xyz"])
        let left = try #require(sender.waiting.first)
        #expect(sender.waiting.count == 1 && left.stopped && left.why == "360° spins come with a dealer package.")
        #expect(sender.state(left).state == .stopped)
        // not tried again by itself
        await sender.run()
        #expect(post.did.count == 2)
        await sender.again(left)
        #expect(await sender.run() == .done)
        #expect(post.did.last == "send 7 abc" && sender.waiting.isEmpty)
    }

    @Test func ourOwnFaultsAreTriedAgainAFewTimesFirst() async throws {
        try await taken("one", 7, "abc")
        post.fail("send 7 abc", Array(repeating: APIFailure(status: 500, message: "Something went wrong."), count: 5))
        for _ in 0..<4 { #expect(await sender.run() == .later) }
        #expect(sender.waiting.first?.stopped == false)
        #expect(await sender.run() == .done)
        #expect(sender.waiting.first?.stopped == true)
        // offline part way through isn't a try
        await sender.again(try #require(sender.waiting.first))
        post.fail("send 7 abc", [.offline])
        #expect(await sender.run() == .later)
        #expect(sender.waiting.first?.tries == 0)
        #expect(await sender.run() == .done)
    }

    @Test func aBlurThatDoesntComeOutLeavesTheSpinOnItsListing() async throws {
        try await taken("one", 7, "abc", blur: true)
        post.fail("blur 7", [APIFailure(status: 422, message: "We couldn't find what you're selling in enough of the pictures.")])
        #expect(await sender.run() == .done)
        let left = try #require(sender.waiting.first)
        #expect(left.sent && left.stopped)
        // tried again, only the blur is
        await sender.again(left)
        await sender.run()
        #expect(post.did == ["send 7 abc", "blur 7", "blur 7"] && sender.waiting.isEmpty)
        // or left as it is
        try await taken("two", 9, "xyz", blur: true)
        post.fail("blur 9", [APIFailure(status: 503, message: "Not now.")])
        await sender.run()
        await sender.remove(try #require(sender.waiting.first))
        #expect(sender.waiting.isEmpty)
    }

    @Test func takenAgainBeforeItsSentOnlyTheNewOneGoes() async throws {
        try await taken("one", 7, "abc", at: 1)
        try await taken("other", 9, "xyz", at: 2)
        try await taken("again", 7, "def", at: 3)
        #expect(sender.waiting.map(\.id) == ["other", "again"])
        await sender.run()
        #expect(post.did == ["send 9 xyz", "send 7 def"])
    }

    @Test func oneMembersSpinsAreNeverAnothers() async throws {
        try await taken("one", 7, "abc")
        post.who = "ron"
        await sender.look()
        #expect(sender.waiting.isEmpty)
        #expect(await sender.run() == .done)
        post.who = nil
        #expect(await sender.run() == .done)
        #expect(post.did.isEmpty)
        post.who = "sally"
        await sender.look()
        #expect(sender.waiting.map(\.id) == ["one"])
        // logged out part way through: it waits for them
        post.fail("send 7 abc", [APIFailure(status: 401, message: "Log in first.")])
        #expect(await sender.run() == .done)
        #expect(sender.waiting.first?.stopped == false)
    }

    @Test func twoRunsAtOnceSendEachOnlyOnce() async throws {
        try await taken("one", 7, "abc", at: 1)
        try await taken("two", 9, "xyz", at: 2)
        async let first = sender.run()
        async let second = sender.run()
        _ = await (first, second)
        #expect(post.did == ["send 7 abc", "send 9 xyz"] && sender.waiting.isEmpty)
    }

    @Test func whoTheTokensAreFor() {
        let claims = Data(#"{"sub":"508dd23c","role":"authenticated"}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        #expect(Tokens(access: "head.\(claims).sign", refresh: "r").member == "508dd23c")
        #expect(Tokens(access: "not a token", refresh: "r").member == nil)
    }
}
