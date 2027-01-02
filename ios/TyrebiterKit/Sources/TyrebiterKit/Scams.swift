import Foundation

// A message that reads like a known scam (migration 186; register section 135): said under it to whoever it was written to, and to nobody else. Whoever
// wrote it never hears of it, nothing's blocked, and it can be wrong, so there's "It's fine" beside "Report it". The words are shared.json's words.scam
// (src/lib/scamWords.ts), and `lines` is scamLines(), held by app.json's cases.

/// A message's warning, as it comes with the message: what it reads like, and whether they've reported it.
public struct MessageWarning: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var signs: [String]
    public var reported: Bool

    public init(id: Int64, signs: [String], reported: Bool = false) { self.id = id; self.signs = signs; self.reported = reported }

    enum CodingKeys: String, CodingKey { case id, signs, reported }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        signs = c.or(.signs, [])
        reported = c.or(.reported, false)
    }
}

public struct ScamWords: Decodable, Sendable, Hashable {
    /// One thing a message can read like, and what to do about it.
    public struct Sign: Decodable, Sendable, Hashable {
        public var key: String
        public var line: String
    }

    public var head: String
    public var report: String
    public var fine: String
    public var reported: String
    public var saidFine: String
    public var why: String
    public var advice: String
    public var signs: [Sign]

    /// What to say of these: the ones that matter most first, two at the most, and nothing for one this app hasn't heard of.
    public func lines(_ found: [String]) -> [String] { Array(signs.filter { found.contains($0.key) }.prefix(2)).map(\.line) }
}

extension TyrebiterAPI {
    /// "Report it" (our team looks at whoever wrote it) or "It's fine" (it isn't said of that person again), and what's been said of it now.
    public func answerWarning(_ id: Int64, report: Bool) async throws -> String {
        struct Said: Decodable { var state: String? }
        return try decode(Said.self, try await call("POST", "/api/messages/warnings/\(id)", body: ["op": .string(report ? "report" : "fine")])).state ?? (report ? "reported" : "fine")
    }
}
