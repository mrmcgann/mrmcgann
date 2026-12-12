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

    func get(_ url: URL, token: String?) async throws -> (Data, Int) {
        let key = url.path + (url.query.map { "?" + $0 } ?? "")
        return answers[key] ?? (Data(), 404)
    }
}
