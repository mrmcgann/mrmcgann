import Foundation

/// What the plan picker says of a member's test prices (price_test_saw(), migration 145; register section 94): some
/// lower than usual, some higher (only once they were told, until the test's last day).
public struct PriceTestSaw: Decodable, Sendable, Equatable {
    public var lower: Bool
    public var higher: Bool
    public var until: String?
    public var untilWords: String?
    public var told: String?
    public var toldWords: String?

    enum CodingKeys: String, CodingKey { case lower, higher, until, untilWords, told, toldWords }

    public init(lower: Bool = false, higher: Bool = false, until: String? = nil, untilWords: String? = nil, told: String? = nil, toldWords: String? = nil) {
        self.lower = lower; self.higher = higher; self.until = until; self.untilWords = untilWords; self.told = told; self.toldWords = toldWords
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lower = c.or(.lower, false)
        higher = c.or(.higher, false)
        until = c.maybe(.until)
        untilWords = c.maybe(.untilWords)
        told = c.maybe(.told)
        toldWords = c.maybe(.toldWords)
    }
}

/// Price tests, the Trade Me way: from time to time some members, chosen at random, are offered a different price for a
/// listing's package or promotion. The plan picker shows a member their own price, with the usual one beside it, and a
/// line saying why (src/lib/priceTests.ts; the words are shared.json's sell.priceTest, held to the website's by
/// app.json's priceTestLine and usualLine cases).
public enum PriceTestLines {
    /// priceTestLine(): the plan picker's line about a member's test prices, or nil when none of theirs is different.
    public static func line(_ t: PriceTestSaw?, words w: WordSet) -> String? {
        guard let t, t.lower || t.higher else { return nil }
        let blanks = ["until": t.untilWords ?? "", "told": t.toldWords ?? ""]
        return MemberWords.fill(w[t.lower && t.higher ? "both" : t.higher ? "higher" : "lower"], blanks)
    }

    /// usualLine(): "Usually $39" beside a member's price that isn't the usual one; nil when it's the same (or none).
    public static func usual(price: Double, usual: Double?, words w: WordSet) -> String? {
        guard let usual, usual.isFinite, Words.jsRound(usual * 100) != Words.jsRound(price * 100) else { return nil }
        return MemberWords.fill(w["usual"], ["amount": MemberWords.moneyAuto(usual)])
    }

    /// Where Help explains it: the section of PRICE_TEST_WORDS.href ("/help#h-selling").
    public static func helpAnchor(_ w: WordSet) -> String {
        let href = w["href"]
        guard let hash = href.firstIndex(of: "#") else { return "h-selling" }
        return String(href[href.index(after: hash)...])
    }
}
