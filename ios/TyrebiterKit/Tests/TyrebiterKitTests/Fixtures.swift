import Foundation
import TyrebiterKit

/// The API's own answers (tests/fixtures/api, shared with the Android app) and the shared lists the app ships with.
enum Fixture {
    static let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    static func data(_ path: String) throws -> Data { try Data(contentsOf: repo.appendingPathComponent(path)) }
    static func api(_ name: String) throws -> Data { try data("tests/fixtures/api/\(name)") }
    static func shared() throws -> Shared { try Shared.load(try data("ios/Tyrebiter/Resources/shared.json")) }
}

/// Answers from saved files instead of the network.
struct SavedAnswers: Transport {
    let answers: [String: (Data, Int)]

    func send(_ request: APIRequest) async throws -> (Data, Int) {
        let url = request.url
        let key = url.path + (url.query.map { "?" + $0 } ?? "")
        return answers[key] ?? (Data(), 404)
    }
}

/// A pretend API for a member's calls: each request kept, and answered by `answer` (which sees the token sent).
final class FakeAPI: Transport, @unchecked Sendable {
    private let lock = NSLock()
    private var got: [APIRequest] = []
    let answer: @Sendable (APIRequest) -> (Int, String)

    init(_ answer: @escaping @Sendable (APIRequest) -> (Int, String)) { self.answer = answer }

    var requests: [APIRequest] { lock.withLock { got } }

    func send(_ request: APIRequest) async throws -> (Data, Int) {
        lock.withLock { got.append(request) }
        let (status, body) = answer(request)
        if status < 0 { throw Offline() }
        return (Data(body.utf8), status)
    }
}

extension APIRequest {
    /// The body sent, as JSON.
    var json: JSON? { body.flatMap { try? JSONDecoder().decode(JSON.self, from: $0) } }
    var path: String { url.path + (url.query.map { "?" + $0 } ?? "") }
}

/// The network's down.
struct Offline: Error {}
