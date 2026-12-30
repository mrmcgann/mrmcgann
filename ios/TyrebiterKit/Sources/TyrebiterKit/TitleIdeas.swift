import Foundation

// A category from a listing's title (register section 105; src/lib/titleCategory.ts and listItem.ts), the way the
// reference site's app starts a listing: the seller types its title, up to three categories it could go in are offered
// (POST /api/listings/category: the rules are the API's, and the title isn't kept) and they choose one, or pick from the
// whole list. The year, make and model the title says fill the details it leaves empty.

/// A category the title could go in, with its kind when the title says ("" when the seller has to choose it).
public struct CategoryIdea: Decodable, Sendable, Hashable, Identifiable {
    public var category: String
    public var kind: String
    public var id: String { category }

    enum CodingKeys: String, CodingKey { case category, kind }

    public init(category: String, kind: String = "") {
        self.category = category
        self.kind = kind
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        category = try c.decode(String.self, forKey: .category)
        kind = c.or(.kind, "")
    }
}

/// What a title says: up to three categories, the likeliest first, and its year, make and model ("" when it doesn't say).
public struct TitleSays: Decodable, Sendable, Equatable {
    /// How much of a title there has to be before it's asked about, and how long after the last letter.
    public static let least = 3
    public static let wait: Duration = .milliseconds(350)

    /// The title it's about (the app's own note: the API doesn't send it back).
    public var title: String
    public var ideas: [CategoryIdea]
    public var year: String
    public var make: String
    public var model: String

    enum CodingKeys: String, CodingKey { case ideas, year, make, model }

    public init(title: String = "", ideas: [CategoryIdea] = [], year: String = "", make: String = "", model: String = "") {
        self.title = title
        self.ideas = ideas
        self.year = year
        self.make = make
        self.model = model
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = ""
        ideas = c.or(.ideas, [])
        year = c.or(.year, "")
        make = c.or(.make, "")
        model = c.or(.model, "")
    }

    /// The details a title can say, in the form's own keys.
    public static let fills = ["year", "make", "model"]

    func said(_ key: String) -> String { key == "year" ? year : key == "make" ? make : key == "model" ? model : "" }
}

extension ListingForm {
    /// Puts what the title says in the details its category asks for (the website's fillFromTitle()): what the seller
    /// typed always stays, and so does one they cleared; only an empty detail, or one filled from an earlier title
    /// (`before`), changes. Answers what's there from the title now.
    public mutating func fill(from says: TitleSays, before: [String: String], asks: Set<String>) -> [String: String] {
        var filled: [String: String] = [:]
        for k in TitleSays.fills {
            let now = text(k).trimmingCharacters(in: .whitespacesAndNewlines), was = before[k] ?? "", said = says.said(k)
            if !now.isEmpty && now != was { continue }
            if !asks.contains(k) {
                if !now.isEmpty { set(k, "") }
                continue
            }
            // taken out by the seller, and the title still says it
            if now.isEmpty && !was.isEmpty && said == was {
                filled[k] = was
                continue
            }
            set(k, said)
            if !said.isEmpty { filled[k] = said }
        }
        return filled
    }

    /// Whether any of what the title filled in is still there, for the line that says so (filledIn()).
    public func filledIn(_ filled: [String: String]) -> Bool {
        TitleSays.fills.contains { k in filled[k].map { !$0.isEmpty && text(k) == $0 } ?? false }
    }
}

extension Words {
    /// The title from the details, to use in place of theirs: only while theirs leaves some of it out (offerTitle()).
    public static func offerTitle(_ title: String, year: String, make: String, model: String, variant: String, parts: Bool) -> String {
        func words(_ s: String) -> [String] {
            s.lowercased().unicodeScalars.split { !("a"..."z").contains($0) && !("0"..."9").contains($0) }.map { String(String.UnicodeScalarView($0)) }
        }
        let offer = suggestTitle(year: year, make: make, model: model, variant: variant, parts: parts), has = Set(words(title))
        return words(offer).contains { !has.contains($0) } ? offer : ""
    }
}

extension TyrebiterAPI {
    /// The categories a listing's title could go in, and what else it says. Asked as it's typed; the title isn't kept.
    public func titleCategory(_ title: String) async throws -> TitleSays {
        var says = try decode(TitleSays.self, try await call("POST", "/api/listings/category", body: ["title": .string(title)], once: true))
        says.title = title
        return says
    }
}
