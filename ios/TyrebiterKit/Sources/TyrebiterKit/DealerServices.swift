import Foundation

/// A service a business offers beside what it sells (stores.services, migration 107; the reference site's Dealer Services):
/// which, and its own page about it, or none.
public struct DealerService: Decodable, Sendable, Hashable {
    public var kind: String
    public var link: String?

    public init(kind: String, link: String? = nil) {
        self.kind = kind
        self.link = link
    }

    enum CodingKeys: String, CodingKey { case kind, link }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.or(.kind, "")
        link = c.maybe(.link)
    }
}

/// One of a business's services as its tile shows it: its name, what it's about in a sentence, and its link while it's
/// one the database would keep.
public struct ServiceTile: Sendable, Hashable, Identifiable {
    public var key: String
    public var name: String
    public var about: String
    public var link: String?
    public var id: String { key }
}

/// The tiles' words and rule (shared.json "words.stores.services", from src/lib/dealerServices.ts): the six in the reference site's
/// order, each with its name and what it's about, the sentences with their blank ({about}), and the rule a link is kept
/// by (dealer_service_link_ok()). tiles() is the website's serviceTiles(), held by app.json.
public struct ServiceWords: Decodable, Sendable, Hashable {
    public struct Kind: Decodable, Sendable, Hashable {
        public var key: String
        public var name: String
        public var about: String
    }

    public var kinds: [Kind]
    public var title: String
    public var view: String
    public var askLine: String
    public var askTextLine: String
    public var askThem: String
    /// Beside a business's warranties: what a buyer has without one.
    public var warranty: String
    public var link: String
    public var linkMax: Int

    enum CodingKeys: String, CodingKey {
        case kinds, title, view, askThem, warranty, link, linkMax
        case askLine = "ask", askTextLine = "askText"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kinds = c.or(.kinds, [])
        title = c.or(.title, "")
        view = c.or(.view, "")
        askLine = c.or(.askLine, "")
        askTextLine = c.or(.askTextLine, "")
        askThem = c.or(.askThem, "")
        warranty = c.or(.warranty, "")
        link = c.or(.link, "")
        linkMax = c.or(.linkMax, 200)
    }

    /// "Ask about finance"
    public func ask(_ about: String) -> String { askLine.replacingOccurrences(of: "{about}", with: about) }
    /// "Hi, I'd like to ask about finance.": the email it fills in.
    public func askText(_ about: String) -> String { askTextLine.replacingOccurrences(of: "{about}", with: about) }

    /// A business's services as its tiles show them (serviceTiles()): the reference site's order whatever order they came in,
    /// unknown ones left out, each link with spaces either side taken off and kept only while the database would keep it.
    public func tiles(_ list: [DealerService]) -> [ServiceTile] {
        var links: [String: String?] = [:]
        for s in list where !s.kind.isEmpty { links.updateValue(s.link, forKey: s.kind) }
        return kinds.compactMap { k in
            guard let given = links[k.key] else { return nil }
            let link = (given ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return ServiceTile(key: k.key, name: k.name, about: k.about, link: keeps(link) ? link : nil)
        }
    }

    /// A link the database would keep: https, a web address whose name has a dot in it, up to 200 characters.
    public func keeps(_ link: String) -> Bool {
        guard !link.isEmpty, link.utf16.count <= linkMax, let rx = try? NSRegularExpression(pattern: self.link) else { return false }
        let all = NSRange(link.startIndex..., in: link)
        return rx.firstMatch(in: link, range: all)?.range == all
    }
}
