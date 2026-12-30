import Foundation

// What a member can do from an alert itself (migration 174; register section 128), on the phone and on a watch: bid again,
// answer a question, reply in a chat, answer an offer. The API works out which as it queues the alert, and sends it with it.
// A button that would bid, buy or answer an offer only opens that step on a screen, where it's asked first; a question and a
// chat's message are answered in the alert, typed or dictated. The buttons and their words are shared.json's ("acts";
// src/lib/alertActs.ts).

/// What pressing a button on an alert does.
public enum AlertPress: String, Codable, Sendable, Hashable, CaseIterable { case bid, accept, decline, counter, write }

/// What an alert's about, for its buttons (`act` on a notification and in its push): which kind, and which listing,
/// question, chat or offer.
public struct AlertAct: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable, CaseIterable {
        /// They've been outbid; a listing they're watching closes soon.
        case again, bid
        /// A buyer's question on their listing; a message in a live chat.
        case answer, reply
        /// A Fixed Price Offer, or a counter-offer, to them; a buyer's offer on their listing.
        case offer, counter, offers
    }

    public var does: Kind
    public var lot: Int64?
    public var question: String?
    public var chat: Int64?
    public var offer: Int64?

    enum CodingKeys: String, CodingKey { case does = "do", lot, question, chat, offer }

    public init(_ does: Kind, lot: Int64? = nil, question: String? = nil, chat: Int64? = nil, offer: Int64? = nil) {
        self.does = does; self.lot = lot; self.question = question; self.chat = chat; self.offer = offer
    }

    /// As a push carries it (`userInfo["act"]`), or nil when it has none.
    public init?(info: Any?) {
        guard let info, JSONSerialization.isValidJSONObject(info), let data = try? JSONSerialization.data(withJSONObject: info),
              let act = try? JSONDecoder().decode(AlertAct.self, from: data) else { return nil }
        self = act
    }

    /// The screen a button opens, at its step; nil for what's typed in the alert, and for an alert that's just tapped (its own
    /// link says where that goes).
    public func route(_ press: AlertPress) -> Route? {
        guard let lot, press != .write else { return nil }
        switch does {
        case .again, .bid: return press == .bid ? .listing(id: lot, step: AlertStep(.bid)) : nil
        case .offer, .counter: return press == .accept || press == .decline ? .listing(id: lot, step: AlertStep(press)) : nil
        case .offers: return offer.map { .myListing(id: lot, step: AlertStep(press, offer: $0)) }
        case .answer, .reply: return nil
        }
    }
}

/// The step of a listing's page a button opens it at: the next bid ready to check, or an offer's answer asked. Only ever the
/// question: nothing's bid, bought or answered until it's confirmed there.
public struct AlertStep: Codable, Sendable, Hashable {
    public var press: AlertPress
    /// Which offer, on the seller's own listing.
    public var offer: Int64?
    /// Which press of a button it was: outbid twice, "Bid again" asks twice, though it's the same step of the same listing.
    public var time = 0

    public init(_ press: AlertPress, offer: Int64? = nil) { self.press = press; self.offer = offer }
}

/// One of an alert's buttons, and for one that's typed in, its own button and what the box says while it's empty.
public struct AlertButton: Decodable, Sendable, Hashable, Identifiable {
    public var press: AlertPress
    public var label: String
    public var send: String?
    public var hint: String?
    public var id: String { press.rawValue }
}

/// An alert's buttons by what it's about, and what's said when an answer typed in one didn't go.
public struct AlertActWords: Decodable, Sendable, Hashable {
    public var buttons: [String: [AlertButton]]
    public var said: WordSet

    enum CodingKeys: String, CodingKey { case buttons, said }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        buttons = c.or(.buttons, [:])
        said = c.or(.said, WordSet())
    }

    public func of(_ kind: AlertAct.Kind) -> [AlertButton] { buttons[kind.rawValue] ?? [] }

    /// What an alert says when what was typed in it didn't go (alertFailed()): why, in the API's words, and what they wrote (if
    /// they wrote anything), so it isn't lost.
    public func failed(_ kind: AlertAct.Kind, why: String, text: String) -> (title: String, body: String) {
        let wrote = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return (said[kind == .answer ? "answerFailed" : "replyFailed"], wrote.isEmpty ? why : Words.fill(said["failedLine"], ["why": why, "text": wrote]))
    }
}

extension TyrebiterAPI {
    /// Sends what was typed in an alert: an answer to a question on their listing, or a message in a chat (a buyer's, or for
    /// a business's team). Refused in the API's own words.
    public func send(_ act: AlertAct, text: String, within: Double? = nil) async throws {
        if act.does == .answer, let question = act.question { return try await answerQuestion(question, answer: text, within: within) }
        guard act.does == .reply, let chat = act.chat else { throw APIFailure(status: 400, message: APIFailure.fallback) }
        _ = try await call("POST", "/api/chats/\(chat)", body: ["op": "send", "body": .string(text)], within: within)
    }
}
