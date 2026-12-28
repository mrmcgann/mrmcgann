import Foundation

/// A service a business offers beside what it sells (stores.services, migration 107; the reference site's Dealer Services):
/// which, its own page about it, or none, and a workshop's motor vehicle repairer licence (migration 160).
public struct DealerService: Decodable, Sendable, Hashable {
    public var kind: String
    public var link: String?
    public var licence: String?

    public init(kind: String, link: String? = nil, licence: String? = nil) {
        self.kind = kind
        self.link = link
        self.licence = licence
    }

    enum CodingKeys: String, CodingKey { case kind, link, licence }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.or(.kind, "")
        link = c.maybe(.link)
        licence = c.maybe(.licence)
    }
}

/// One of a business's services as its tile shows it: its name, what it's about in a sentence, its link while it's one the
/// database would keep, and a workshop's licence number, which some states ask it to show.
public struct ServiceTile: Sendable, Hashable, Identifiable {
    public var key: String
    public var name: String
    public var about: String
    public var link: String?
    public var licence: String? = nil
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
    /// On a workshop's tile, its repairer licence ("Repairer licence {number}": migration 160), and the rule one's kept by.
    public var licenceLine: String
    public var licenceRule: String
    public var licenceMax: Int

    enum CodingKeys: String, CodingKey {
        case kinds, title, view, askThem, warranty, link, linkMax, licenceRule, licenceMax
        case askLine = "ask", askTextLine = "askText", licenceLine = "licence"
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
        licenceLine = c.or(.licenceLine, "")
        licenceRule = c.or(.licenceRule, "")
        licenceMax = c.or(.licenceMax, 60)
    }

    /// "Ask about finance"
    public func ask(_ about: String) -> String { askLine.replacingOccurrences(of: "{about}", with: about) }
    /// "Hi, I'd like to ask about finance.": the email it fills in.
    public func askText(_ about: String) -> String { askTextLine.replacingOccurrences(of: "{about}", with: about) }
    /// "Repairer licence MVRL 12345"
    public func licence(_ number: String) -> String { licenceLine.replacingOccurrences(of: "{number}", with: number) }

    /// A business's services as its tiles show them (serviceTiles()): the reference site's order whatever order they came in,
    /// unknown ones left out, each link and a workshop's licence tidied and kept only while the database would keep it.
    public func tiles(_ list: [DealerService]) -> [ServiceTile] {
        var given: [String: DealerService] = [:]
        for s in list where !s.kind.isEmpty { given[s.kind] = s }
        return kinds.compactMap { k in
            guard let s = given[k.key] else { return nil }
            let link = (s.link ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let licence = k.key == "workshop" ? (s.licence ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ") : ""
            return ServiceTile(key: k.key, name: k.name, about: k.about, link: keeps(link) ? link : nil, licence: isLicence(licence) ? licence : nil)
        }
    }

    /// A licence number the database would keep: 3 characters or more, with a number in it.
    private func isLicence(_ licence: String) -> Bool {
        guard (3...max(3, licenceMax)).contains(licence.utf16.count), licence.contains(where: { ("0"..."9").contains($0) }),
              let rx = try? NSRegularExpression(pattern: licenceRule) else { return false }
        let all = NSRange(licence.startIndex..., in: licence)
        return rx.firstMatch(in: licence, range: all)?.range == all
    }

    /// A link the database would keep: https, a web address whose name has a dot in it, up to 200 characters.
    public func keeps(_ link: String) -> Bool {
        guard !link.isEmpty, link.utf16.count <= linkMax, let rx = try? NSRegularExpression(pattern: self.link) else { return false }
        let all = NSRange(link.startIndex..., in: link)
        return rx.firstMatch(in: link, range: all)?.range == all
    }
}
