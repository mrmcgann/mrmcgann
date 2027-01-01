import Foundation
import Testing
@testable import TyrebiterKit

/// What's told of a crash (Crash.swift): what stopped the app and where, from what iOS says of it, never who or what was on the screen.
struct CrashTests {
    /// As MetricKit writes it: each thread's steps one inside the other, from where it crashed outwards.
    static let tree = Data("""
    {"callStackPerThread":true,"callStacks":[
      {"threadAttributed":false,"callStackRootFrames":[{"binaryName":"libsystem_kernel.dylib","offsetIntoBinaryTextSegment":4096,"address":1}]},
      {"threadAttributed":true,"callStackRootFrames":[{"binaryUUID":"70B89F27-1634-3580-A695-57CDB41D7743","offsetIntoBinaryTextSegment":165304,"sampleCount":1,"binaryName":"libswiftCore.dylib","address":7170766264,
        "subFrames":[{"offsetIntoBinaryTextSegment":123456,"binaryName":"Tyrebiter","address":2,"subFrames":[{"offsetIntoBinaryTextSegment":77,"binaryName":"SwiftUI","address":3}]}]}]}]}
    """.utf8)

    @Test func whatStoppedItAndWhere() {
        let r = Crashes.report(signal: 5, reason: "Namespace SIGNAL, Code 0x5", tree: Self.tree, page: "/app/listing", version: "2.0.0 (2)")
        #expect(r.name == "SIGTRAP")
        #expect(r.message == "Our own code stopped it: something wasn't there, or was out of range. Namespace SIGNAL, Code 0x5")
        // the thread that crashed, from where it did outwards
        #expect(r.stack == "libswiftCore.dylib +165304\nTyrebiter +123456\nSwiftUI +77")
        // (the names the API reads: POST /api/errors)
        #expect(r.body == ["app": "ios", "k": "crash", "n": "SIGTRAP", "m": .string(r.message), "s": .string(r.stack), "p": "/app/listing", "v": "2.0.0 (2)"])
        // wrapped as the payload has it, it's the same
        let wrapped = Data(#"{"callStackTree":"#.utf8) + Self.tree + Data("}".utf8)
        #expect(Crashes.frames(wrapped) == Crashes.frames(Self.tree))
    }

    @Test func whenLittleIsKnownItStillSaysSo() {
        let r = Crashes.report(signal: nil, reason: nil, tree: Data("nothing".utf8), page: "/app", version: "2.0.0 (2)")
        #expect(r.name == "Crash" && r.stack == "" && r.body["m"] == "No reason given")
        #expect(Crashes.report(signal: 31, reason: "", tree: Data(), page: "/app", version: "").name == "Signal 31")
        let long = CrashReport(name: "x", message: String(repeating: "y", count: 9_000), stack: String(repeating: "z\n", count: 9_000), page: "/app", version: "2")
        #expect(long.body["m"]?.string?.count == 500 && long.body["s"]?.string?.count == 5_000)
    }

    @Test func onlyTheScreensNameIsSaid() {
        #expect(Crashes.page(#"discover 2 listing(id: 12, step: nil)"#) == "/app/listing")
        #expect(Crashes.page(#"discover 1 results(query: "q=secret words", title: "Utes near me")"#) == "/app/results")
        #expect(Crashes.page("account 1 recentlyViewed") == "/app/recentlyViewed")
        #expect(Crashes.page("watchlists 0 ") == "/app/watchlists")
        #expect(Crashes.page("") == "/app/")
    }

    @Test func itsToldToOurOwnAPIAsNobody() async {
        let fake = FakeAPI { r in r.path == "/api/errors" ? (204, "") : (404, "{}") }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: fake)
        let r = Crashes.report(signal: 11, reason: nil, tree: Self.tree, page: "/app/listing", version: "2.0.0 (2)")
        await api.crashed(r)
        #expect(fake.requests.count == 1 && fake.requests[0].method == "POST" && fake.requests[0].path == "/api/errors" && fake.requests[0].token == nil)
        #expect(fake.requests[0].json == r.body)
    }
}
