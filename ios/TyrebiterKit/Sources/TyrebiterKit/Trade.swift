import Foundation

// Problems with a trade (migration 96; src/lib/shipping.ts and src/lib/disputes.ts): cancelling a sale that isn't sent
// a week after the seller confirmed the payment (the reference site's rule), the refund the seller owes, and a dispute report.
// The sentences are the website's, held to them by tests/fixtures/words/app.json's cancelLine, cancelledLine, refundLine
// and disputeLine cases; the reasons and outcomes are shared.json's buy.dispute.

/// A purchase's or a sale's latest dispute report (sale_contacts()' dispute): where it's up to, its days on the seller's clock.
public struct DisputeSummary: Decodable, Sendable, Hashable {
    public var id: Int64
    public var status: String
    public var reason: String
    public var outcome: String?
    public var day: String?
    public var closedDay: String?

    enum CodingKeys: String, CodingKey { case id, status, reason, outcome, day, closedDay = "closed_day" }

    public init(id: Int64, status: String, reason: String, outcome: String? = nil, day: String? = nil, closedDay: String? = nil) {
        self.id = id; self.status = status; self.reason = reason; self.outcome = outcome; self.day = day; self.closedDay = closedDay
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        status = c.or(.status, "")
        reason = c.or(.reason, "")
        outcome = c.maybe(.outcome)
        day = c.maybe(.day)
        closedDay = c.maybe(.closedDay)
    }

    public var open: Bool { status == "open" }
}

/// A dispute report's words (shared.json buy.dispute): a few lines, each reason (what the buyer picks, what the seller's
/// told the buyer says) and how one ended.
public struct DisputeWords: Decodable, Sendable, Hashable {
    public struct Reason: Decodable, Sendable, Hashable { public var key: String; public var label: String; public var said: String }
    public struct Outcome: Decodable, Sendable, Hashable { public var key: String; public var label: String; public var words: String }

    public var text: [String: String]
    public var reasons: [Reason]
    public var outcomes: [Outcome]

    public init(text: [String: String] = [:], reasons: [Reason] = [], outcomes: [Outcome] = []) {
        self.text = text; self.reasons = reasons; self.outcomes = outcomes
    }

    enum CodingKeys: String, CodingKey { case reasons, outcomes }

    public init(from decoder: Decoder) throws {
        let all = (try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:]
        text = all.compactMapValues(\.string)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        reasons = c.or(.reasons, [])
        outcomes = c.or(.outcomes, [])
    }

    public subscript(_ key: String) -> String { text[key] ?? key }

    /// A reason by its key (anything else is "Something else", the last).
    public func reason(_ key: String?) -> Reason? { reasons.first { $0.key == key } ?? reasons.last }
    public func outcomeWords(_ key: String?) -> String { outcomes.first { $0.key == key }?.words ?? "" }
}

extension Words {
    /// Whether, and from when, the buyer can cancel a sale that's late (cancelLine()); nil when there's nothing to say.
    public static func cancelLine(from: String?, can: Bool, seller: Bool) -> String? {
        if can {
            return seller
                ? "Your buyer can now cancel the sale. Send it and mark it as sent, or tell them what's holding it up."
                : "It's more than a week since the seller confirmed your payment, so you can cancel the sale. Ask the seller first: it may be on its way and just not marked as sent."
        }
        let d = enquiryDay(from ?? "")
        if d.isEmpty { return nil }
        return seller ? "If it isn't marked as sent, your buyer can cancel the sale from \(d)." : "If it still isn't sent, you can cancel the sale from \(d)."
    }

    /// Who cancelled a sale, and when (its day on the seller's clock), to the buyer or the seller (cancelledLine()). A
    /// sale that fell through (migration 142) says how: both agreed, or the seller told us and the buyer didn't answer.
    public static func cancelledLine(day: String?, by: String?, seller: Bool, reason: String? = nil) -> String {
        let d = enquiryDay(day ?? "")
        let on = d.isEmpty ? "" : " on \(d)"
        if reason == "agreed" && by != "staff" {
            return seller ? "You and your buyer agreed to cancel this sale\(on)." : "You and the seller agreed to cancel this sale\(on)."
        }
        if by == "seller" && (reason == "buyer_default" || reason == "fell_through") {
            return seller ? "This sale was cancelled\(on): you told us it wasn't going ahead, and your buyer didn't answer within 3 days."
                : "This sale was cancelled\(on): the seller told us it wasn't going ahead, and you didn't answer within 3 days."
        }
        switch by {
        case "staff": return "Our team cancelled this sale\(on)."
        case "buyer":
            return seller ? "Your buyer cancelled this sale\(on): it wasn't marked as sent within a week of their payment." : "You cancelled this sale\(on), because it wasn't sent."
        case "seller": return seller ? "You cancelled this sale\(on)." : "The seller cancelled this sale\(on)."
        default: return "This sale was cancelled\(on)."
        }
    }

    /// A cancelled sale's refund (refundLine()): what the seller owes, or the day they said they'd refunded it; nil when
    /// nothing was paid.
    public static func refundLine(total: Double?, refundedDay: String?, seller: Bool) -> String? {
        guard let total else { return nil }
        let m = moneyAuto(total), d = enquiryDay(refundedDay ?? "")
        if !d.isEmpty { return seller ? "You told your buyer you refunded them on \(d)." : "The seller says they refunded your \(m) on \(d). Check your bank account." }
        return seller
            ? "Refund them the full \(m) straight away, only to the account it came from (never to a different one someone asks for), then tell them here that you have."
            : "The seller must refund your \(m) straight away, to the account it came from."
    }

    /// Where a purchase's or a sale's latest dispute report is up to, to the buyer or the seller (disputeLine()).
    public static func disputeLine(_ d: DisputeSummary?, seller: Bool, words: DisputeWords) -> String? {
        guard let d else { return nil }
        let on = enquiryDay(d.day ?? "")
        if d.status == "closed" {
            let off = enquiryDay(d.closedDay ?? "")
            return "The dispute report was closed\(off.isEmpty ? "" : " on \(off)"). \(words.outcomeWords(d.outcome))".trimmingCharacters(in: .whitespaces)
        }
        let r = words.reason(d.reason)
        if seller {
            return "Your buyer filed a dispute report\(on.isEmpty ? "" : " on \(on)"): they say \(r?.said ?? ""). Give your side on the report within 2 business days."
        }
        let label = r?.label ?? ""
        var yours = label.prefix(1).lowercased() + label.dropFirst()
        if yours.hasPrefix("i ") { yours = "you " + yours.dropFirst(2) }
        return "You filed a dispute report\(on.isEmpty ? "" : " on \(on)"): \(yours)."
    }
}

extension TyrebiterAPI {
    /// The buyer cancels a sale that isn't marked as sent a week after the seller confirmed the payment (migration 96);
    /// the seller's told to refund it.
    public func cancelSale(_ invoiceId: String) async throws {
        _ = try await call("POST", "/api/purchase", body: ["action": "cancel", "invoiceId": .string(invoiceId)])
    }

    /// The seller says they've refunded a cancelled sale; the buyer's told to check.
    public func markRefunded(_ invoiceId: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "refunded", "invoiceId": .string(invoiceId)])
    }
}
