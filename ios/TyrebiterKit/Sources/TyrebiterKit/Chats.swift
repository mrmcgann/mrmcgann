import Foundation

// Live chat, the reference site's way (migration 137; register section 86): a member on a live listing of a business whose store
// is on show chats with the people on its team who answer its inbox, the way the reference site's dealers offer live chat on
// their listings. Nobody's a bot, and each answer says who on the team wrote it. The app has the buyer's side (the team
// answers from the dealer dashboard on the website). The words are shared.json's words.chat (src/lib/chatWords.ts: the
// buyer's words, why someone can't start one, what's wrong when they report one, and the functions' own sentences as
// `lines`), and ChatLines is chatClean(), chatProblem(), chatWhen(), chatFrom(), chatEndedLine() and chatLastLine() on
// the buyer's side, held by app.json's cases.

/// Live chat on a live listing while the business has it on (lot_seller_card()'s store.chat): its greeting, and whether
/// anyone on its team is answering now.
public struct StoreChat: Decodable, Sendable, Hashable {
    public var greeting: String?
    public var online: Bool

    public init(greeting: String?, online: Bool) { self.greeting = greeting; self.online = online }

    enum CodingKeys: String, CodingKey { case greeting, online }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        greeting = c.maybe(.greeting)
        online = c.or(.online, false)
    }
}

/// One message (chat_message_doc()): who wrote it (the buyer, the team, or a note of what happened: "shared", "ended"),
/// the first name of whoever on the team wrote it, the words as they were written, and when.
public struct ChatMessage: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int
    public var from: String
    public var name: String?
    public var body: String
    public var kind: String
    public var at: String
    public var mine: Bool
    /// It reads like a known scam (migration 186): only ever on one written to the member.
    public var warning: MessageWarning?

    public var isNote: Bool { from == "note" }

    public init(id: Int, from: String, name: String? = nil, body: String, kind: String = "text", at: String, mine: Bool, warning: MessageWarning? = nil) {
        self.id = id; self.from = from; self.name = name; self.body = body; self.kind = kind; self.at = at; self.mine = mine; self.warning = warning
    }

    enum CodingKeys: String, CodingKey { case id, from, name, body, kind, at, mine, warning }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        from = c.or(.from, "note")
        name = c.maybe(.name)
        body = c.or(.body, "")
        kind = c.or(.kind, "text")
        at = c.or(.at, "")
        mine = c.or(.mine, false)
        warning = c.maybe(.warning)
    }
}

/// The business, as a chat names it: whether anyone on its team is answering now, its greeting, and whether it has live
/// chat on.
public struct ChatStore: Decodable, Sendable, Hashable {
    public var name: String
    public var slug: String
    public var logoURL: String?
    public var colour: String?
    public var online: Bool
    public var greeting: String?
    public var on: Bool

    public init(name: String, slug: String = "", logoURL: String? = nil, colour: String? = nil, online: Bool = false, greeting: String? = nil, on: Bool = true) {
        self.name = name; self.slug = slug; self.logoURL = logoURL; self.colour = colour; self.online = online; self.greeting = greeting; self.on = on
    }

    enum CodingKeys: String, CodingKey { case name, slug, colour, online, greeting, on, logoURL = "logo_url" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        slug = c.or(.slug, "")
        logoURL = c.maybe(.logoURL)
        colour = c.maybe(.colour)
        online = c.or(.online, false)
        greeting = c.maybe(.greeting)
        on = c.or(.on, true)
    }
}

/// A chat as the member's side has it (chat_doc()): open or ended (and who ended it), the business, the listing as it is
/// now (as it was, once it's gone), how far the business has read, whether they've reported it, and its messages after
/// the last the app had.
public struct ChatDoc: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int
    /// Whose side of it this is: "buyer", or "team" for the business's own (answered from a watch, or an alert).
    public var side: String
    /// The buyer, for the business: their first name, else their member name; nil when they have neither, or they've gone.
    public var buyer: String?
    public var status: String
    public var closedBy: String?
    public var shared: Bool
    public var store: ChatStore
    public var listing: Listing
    /// The last message the business has read.
    public var teamRead: Int
    public var reported: Bool
    public var messages: [ChatMessage]
    /// The newest message's number, so the next question is for what's after it.
    public var last: Int

    public var isOpen: Bool { status == "open" }

    /// The listing it's about.
    public struct Listing: Decodable, Sendable, Hashable {
        public var id: Int?
        public var title: String
        public var status: String?
        public var coverURL: String?

        public var isLive: Bool { id != nil && status == "live" }

        enum CodingKeys: String, CodingKey { case id, title, status, coverURL = "cover_url" }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = c.maybe(.id)
            title = c.or(.title, "")
            status = c.maybe(.status)
            coverURL = c.maybe(.coverURL)
        }
    }

    /// Who the business is talking to (chat_doc()'s `buyer`).
    private struct Buyer: Decodable {
        var first: String?
        var member: String?
        enum CodingKeys: String, CodingKey { case first = "first_name", member }
    }

    enum CodingKeys: String, CodingKey { case id, role, buyer, status, shared, store, listing, read, reported, messages, last, closedBy = "closed_by" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        side = c.or(.role, "buyer")
        let who: Buyer? = c.maybe(.buyer)
        buyer = who?.first ?? who?.member
        status = c.or(.status, "open")
        closedBy = c.maybe(.closedBy)
        shared = c.or(.shared, false)
        store = c.or(.store, ChatStore(name: ""))
        listing = try c.decode(Listing.self, forKey: .listing)
        teamRead = ((try? c.decodeIfPresent([String: Int].self, forKey: .read)) ?? nil)?["team"] ?? 0
        reported = c.or(.reported, false)
        messages = c.or(.messages, [])
        last = c.or(.last, 0)
    }
}

/// A listing's chat for the member (chat_open()): whether they can start one and why not, the business, and their open one.
public struct ChatOpen: Decodable, Sendable, Hashable {
    public var can: Bool
    public var why: String?
    public var store: ChatStore?
    public var chat: ChatDoc?

    enum CodingKeys: String, CodingKey { case can, why, store, chat }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        can = c.or(.can, false)
        why = c.maybe(.why)
        store = c.maybe(.store)
        chat = c.maybe(.chat)
    }
}

/// A chat in the member's list (my_chats()): its business, its listing, the last thing said and how many of the
/// business's answers they haven't read.
public struct ChatLine: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int
    public var status: String
    public var lot: Int?
    public var title: String
    public var coverURL: String?
    public var lastAt: String
    public var unread: Int
    public var store: ChatStore
    public var last: Last?

    /// The last thing said: who, their words (the start of them) and what kind.
    public struct Last: Decodable, Sendable, Hashable {
        public var from: String
        public var name: String?
        public var body: String
        public var kind: String

        public init(from: String, name: String? = nil, body: String, kind: String = "text") { self.from = from; self.name = name; self.body = body; self.kind = kind }

        enum CodingKeys: String, CodingKey { case from, name, body, kind }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            from = c.or(.from, "note")
            name = c.maybe(.name)
            body = c.or(.body, "")
            kind = c.or(.kind, "text")
        }
    }

    enum CodingKeys: String, CodingKey { case id, status, lot, title, unread, store, last, coverURL = "cover_url", lastAt = "last_at" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        status = c.or(.status, "open")
        lot = c.maybe(.lot)
        title = c.or(.title, "")
        coverURL = c.maybe(.coverURL)
        lastAt = c.or(.lastAt, "")
        unread = c.or(.unread, 0)
        store = c.or(.store, ChatStore(name: ""))
        last = c.maybe(.last)
    }
}

/// The member's chats (GET /api/chats).
public struct MyChats: Decodable, Sendable, Hashable {
    public var unread: Int
    public var chats: [ChatLine]

    enum CodingKeys: String, CodingKey { case unread, chats }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        unread = c.or(.unread, 0)
        chats = c.or(.chats, [])
    }
}

/// Live chat's words (shared.json's words.chat).
public struct ChatWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    /// The buyer's words by key ("button": "Chat with {store}"), their blanks filled by `word(_:_:)`.
    public var words: [String: String]
    /// Why someone can't start a chat, by chat_why_not()'s reason ("off", "blocked").
    public var why: [String: String]
    /// What's wrong, when someone reports a chat, in the order they're offered.
    public var reasons: [Reason]
    /// The functions' own sentences, with their blanks ("fromTeam": "{name} at {store}").
    public var lines: [String: String]

    public struct Limits: Decodable, Sendable, Hashable {
        public var message: Int
        public var note: Int
        public var idleDays: Int
        /// How often a chat that's open asks what's new: every `poll` seconds, every `pollQuiet` once nothing's happened
        /// for `quietAfter` seconds.
        public var poll: Int
        public var pollQuiet: Int
        public var quietAfter: Int
    }

    public struct Reason: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
    }

    /// One of the buyer's words, with its blanks filled ("{store}").
    public func word(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(words[key] ?? "", blanks) }

    /// Why they can't chat, in words (off when the reason isn't known).
    public func whyLine(_ why: String?) -> String { self.why[why ?? "off"] ?? self.why["off"] ?? "" }
}

/// The buyer's side of live chat's sums and sentences, as the website says them.
public enum ChatLines {
    /// A message as the database keeps it (chat_clean()): each line break one \n, tabs as spaces, no other control
    /// characters, at most one empty line in a row, and no spaces or empty lines at either end.
    public static func clean(_ s: String) -> String {
        var t = s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").replacingOccurrences(of: "\t", with: " ")
        t = String(String.UnicodeScalarView(t.unicodeScalars.filter { u in
            !(u.value <= 0x08 || (u.value >= 0x0B && u.value <= 0x1F) || u.value == 0x7F)
        }))
        while t.contains("\n\n\n") { t = t.replacingOccurrences(of: "\n\n\n", with: "\n\n") }
        let edge: Set<Character> = [" ", "\n"]
        while let f = t.first, edge.contains(f) { t.removeFirst() }
        while let l = t.last, edge.contains(l) { t.removeLast() }
        return t
    }

    /// How long it is as the database counts it: characters, not what's drawn (an emoji is one, a flag two).
    public static func length(_ s: String) -> Int { s.unicodeScalars.count }

    /// What's wrong with a message (chat_body_check()), nil when nothing is.
    public static func problem(_ body: String, words: ChatWords) -> String? {
        let t = clean(body)
        if t.isEmpty { return words.lines["empty"] }
        if length(t) > words.limits.message { return words.lines["tooLong"] }
        return nil
    }

    /// Who wrote a message, as the buyer reads it: "You", "Sam at Westside Trucks", or the business's name alone.
    public static func from(_ m: ChatMessage, store: String, words: ChatWords) -> String {
        from(m.from, name: m.name, store: store, words: words)
    }

    static func from(_ from: String, name: String?, store: String, words: ChatWords) -> String {
        switch from {
        case "team": return name.map { Words.fill(words.lines["fromTeam"] ?? "", ["name": $0, "store": store]) } ?? store
        case "buyer": return words.word("you")
        default: return ""
        }
    }

    /// Who wrote a message, as whoever's reading the chat reads it: the buyer, as above; the business's team, "Sam" (whoever
    /// on it wrote it, else "Your team") and the buyer's first name.
    public static func from(_ m: ChatMessage, in chat: ChatDoc, words: ChatWords) -> String {
        guard chat.side == "team" else { return from(m, store: chat.store.name, words: words) }
        switch m.from {
        case "team": return m.name ?? words.lines["yourTeam"] ?? ""
        case "buyer": return chat.buyer ?? words.lines["aMember"] ?? ""
        default: return ""
        }
    }

    /// What happened, between the messages, for whoever's reading it.
    public static func note(_ m: ChatMessage, in chat: ChatDoc, words: ChatWords) -> String {
        guard chat.side == "team" else { return note(m, store: chat.store.name, words: words) }
        let who = ["buyer": chat.buyer ?? words.lines["aMember"] ?? ""]
        if m.kind == "shared" { return Words.fill(words.lines["sharedTeam"] ?? "", who) + "\n" + m.body }
        guard m.kind == "ended" else { return m.body }
        switch m.body {
        case "buyer": return Words.fill(words.lines["endedBuyer"] ?? "", who)
        case "team": return words.lines["endedTeam"] ?? ""
        default: return ended(m.body, store: chat.store.name, words: words)
        }
    }

    /// How a chat ended, as the buyer reads it: they ended it, the business did, Tyrebiter did, or 30 days went by.
    public static func ended(_ by: String?, store: String, words: ChatWords) -> String {
        let key: String = switch by {
        case "buyer": "endedYou"
        case "team": "endedStore"
        case "staff": "endedStaff"
        case "idle": "endedIdle"
        default: "ended"
        }
        return Words.fill(words.lines[key] ?? "", ["store": store])
    }

    /// What happened, between the messages: how it ended, or the buyer's details shared (and what they were).
    public static func note(_ m: ChatMessage, store: String, words: ChatWords) -> String {
        if m.kind == "ended" { return ended(m.body, store: store, words: words) }
        if m.kind == "shared" { return words.word("shared") + "\n" + m.body }
        return m.body
    }

    /// The last thing said, in the list: "You: …", "Sam: …", or what happened.
    public static func lastLine(_ last: ChatLine.Last?, store: String, words: ChatWords) -> String {
        guard let m = last else { return "" }
        if m.kind == "ended" { return ended(m.body, store: store, words: words) }
        if m.kind == "shared" { return words.word("shared") }
        let who = m.from == "team" ? (m.name ?? store) : words.word("you")
        return "\(who): \(m.body)"
    }

    /// When a message was sent, on the reader's own clock: "3:04 pm" today, "Yesterday, 3:04 pm", "22 Dec, 3:04 pm" this
    /// year, "22 Dec 2025, 3:04 pm" before (chatWhen()).
    public static func when(_ iso: String, zone: TimeZone, now: Date = Date()) -> String {
        Words.whenOn(iso, zone: zone, now: now)
    }

    /// The last message of their own that the business has read, for "Seen" under it.
    public static func seenId(_ messages: [ChatMessage], teamRead: Int) -> Int? {
        guard let mine = messages.last(where: { $0.mine && !$0.isNote }) else { return nil }
        return teamRead >= mine.id ? mine.id : nil
    }

    /// Messages put together: what was there, then what's new (each once, in order).
    public static func merge(_ had: [ChatMessage], _ new: [ChatMessage]) -> [ChatMessage] {
        let seen = Set(had.map(\.id))
        return (had + new.filter { !seen.contains($0.id) }).sorted { $0.id < $1.id }
    }
}

extension TyrebiterAPI {
    /// The member's chats, latest first.
    public func myChats() async throws -> MyChats { try decode(MyChats.self, try await call("GET", "/api/chats")) }

    /// A listing's chat for the member: whether they can start one, the business, and their open one.
    public func chatOpen(lot: Int) async throws -> ChatOpen { try decode(ChatOpen.self, try await call("GET", "/api/chats/lot/\(lot)")) }

    /// A chat started with its first message (or the message added to their open one about the listing).
    public func startChat(lot: Int, body: String) async throws -> ChatDoc {
        try decode(ChatDoc.self, try await call("POST", "/api/chats", body: ["lotId": .number(Double(lot)), "body": .string(body)]))
    }

    /// A chat, with only its messages after `after` (all of them without it); what they've seen is marked.
    public func readChat(_ id: Int, after: Int? = nil) async throws -> ChatDoc {
        try decode(ChatDoc.self, try await call("GET", "/api/chats/\(id)" + (after.map { $0 > 0 ? "?after=\($0)" : "" } ?? ""), once: (after ?? 0) > 0))
    }

    /// A message written in it.
    public func sendChat(_ id: Int, body: String, after: Int) async throws -> ChatDoc {
        try await chatOp(id, ["op": "send", "body": .string(body), "after": .number(Double(after))])
    }

    /// Ended: nothing more can be written in it.
    public func closeChat(_ id: Int, after: Int) async throws -> ChatDoc { try await chatOp(id, ["op": "close", "after": .number(Double(after))]) }

    /// Their mobile and email shared with the business, once.
    public func shareChat(_ id: Int, after: Int) async throws -> ChatDoc { try await chatOp(id, ["op": "share", "after": .number(Double(after))]) }

    /// Reported to our team: what's wrong, and in their words.
    public func reportChat(_ id: Int, reason: String, note: String, after: Int) async throws -> ChatDoc {
        try await chatOp(id, ["op": "report", "reason": .string(reason), "note": .string(note), "after": .number(Double(after))])
    }

    private func chatOp(_ id: Int, _ body: [String: JSON]) async throws -> ChatDoc {
        try decode(ChatDoc.self, try await call("POST", "/api/chats/\(id)", body: .object(body)))
    }
}
