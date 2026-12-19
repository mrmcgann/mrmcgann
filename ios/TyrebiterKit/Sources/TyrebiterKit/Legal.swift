import Foundation

/// A legal document as the API serves it (GET /api/legal/{doc}): its version and its sections, the copy filled with the
/// live fees and the business's details. The apps never hold legal wording: this is it.
public struct LegalDoc: Decodable, Sendable, Hashable {
    /// A section: its anchor, its heading and its paragraphs (the privacy policy's are a heading and one paragraph each).
    public struct Section: Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var paras: [String]

        public init(id: String, title: String, paras: [String]) { self.id = id; self.title = title; self.paras = paras }
    }

    public var doc: String
    public var version: String?
    /// The copy has bold and links in it (`LegalText.runs()` reads them); the privacy policy is plain text.
    public var html: Bool
    public var sections: [Section]

    enum CodingKeys: String, CodingKey { case doc, version, html, sections }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        doc = c.or(.doc, "")
        version = (c.maybe(.version) as String?).flatMap { $0.isEmpty ? nil : $0 }
        html = c.or(.html, false)
        let raw: [JSON] = c.or(.sections, [])
        // [id, title, [paragraphs]], or (the privacy policy) [title, text]
        sections = raw.compactMap { s in
            guard case let .array(r) = s, r.count >= 2 else { return nil }
            if r.count >= 3, case let .array(paras) = r[2] {
                return Section(id: r[0].jsString, title: r[1].jsString, paras: paras.map(\.jsString))
            }
            return Section(id: r[0].jsString, title: r[0].jsString, paras: [r[1].jsString])
        }
    }
}

/// Help (GET /api/legal/help): its sections, each with its questions and answers, filled with the live fees.
public struct HelpDoc: Decodable, Sendable, Hashable {
    public struct Item: Sendable, Hashable, Identifiable {
        public var q: String
        public var a: String
        public var id: String { q }

        public init(q: String, a: String) { self.q = q; self.a = a }
    }

    public struct Section: Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var items: [Item]
    }

    public var sections: [Section]

    enum CodingKeys: String, CodingKey { case sections }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let raw: [JSON] = c.or(.sections, [])
        sections = raw.compactMap { s in
            guard case let .array(r) = s, r.count >= 3, case let .array(qs) = r[2] else { return nil }
            let items: [Item] = qs.compactMap { x in
                guard case let .array(pair) = x, pair.count >= 2 else { return nil }
                return Item(q: pair[0].jsString, a: pair[1].jsString)
            }
            return Section(id: r[0].jsString, title: r[1].jsString, items: items)
        }
    }

    /// Every answer, in order.
    public var items: [Item] { sections.flatMap(\.items) }
}

/// A legal document's page (shared.json "words.legal.pages", from src/lib/pageWords.ts' LEGAL_PAGES): its heading and
/// the lines around the document, and where it sends people next.
public struct LegalPageWords: Decodable, Sendable, Hashable {
    /// A line with the document's version in it: as it reads without one, and with one (its `{version}`).
    public struct Line: Decodable, Sendable, Hashable {
        public var plain: String
        public var version: String

        /// The line for the document's version (none, or empty: as it reads without one).
        public func callAsFunction(_ v: String?) -> String {
            guard let v, !v.isEmpty else { return plain }
            return version.replacingOccurrences(of: "{version}", with: v)
        }
    }

    public var path: String
    public var title: String
    public var eyebrow: String?
    public var heading: String
    public var lede: Line
    public var notice: Line?
    /// [label, link]: where to go next.
    public var links: [[String]]
}

/// Help's words (shared.json "words.legal.help", from HELP_PAGE and HELP_TILES), with its sentences written here (held by
/// app.json).
public struct HelpWords: Decodable, Sendable, Hashable {
    public var text: [String: String]
    /// The tiles' colours, in turn.
    public var tiles: [String]

    enum CodingKeys: String, CodingKey { case tiles }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tiles = c.or(.tiles, [])
        text = ((try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:]).compactMapValues(\.string)
    }

    public subscript(_ key: String) -> String { text[key] ?? "" }

    /// "12 answers ›", "1 answer ›".
    public func answers(_ n: Int) -> String { "\(n) \(n == 1 ? "answer" : "answers") ›" }

    /// How to reach us: by phone in business hours when we have a number, else by email.
    public func still(phone: String?, email: String) -> String {
        if let phone, !phone.isEmpty { return "Call \(phone), Monday to Friday, 8:30 am to 5 pm AEST, or email \(email)." }
        return "Email \(email), and we’ll get back to you within a business day."
    }
}

/// The legal pages' and Help's words (shared.json "words.legal").
public struct LegalWords: Decodable, Sendable, Hashable {
    public var pages: [String: LegalPageWords]
    public var help: HelpWords?

    enum CodingKeys: String, CodingKey { case pages, help }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pages = c.or(.pages, [:])
        help = c.maybe(.help)
    }
}

/// A run of the legal copy: its text, bold or not, and where it links to.
public struct LegalRun: Sendable, Hashable {
    public var text: String
    public var bold: Bool
    public var href: String?

    public init(text: String, bold: Bool = false, href: String? = nil) { self.text = text; self.bold = bold; self.href = href }
}

/// The legal copy and Help, read the website's way (src/lib/pageWords.ts), held by app.json.
public enum LegalText {
    /// JavaScript's \s.
    static func space(_ u: UInt16) -> Bool {
        switch u {
        case 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        case 0x2000...0x200A: true
        default: false
        }
    }

    static func letter(_ u: UInt16) -> Bool { (u >= 0x41 && u <= 0x5A) || (u >= 0x61 && u <= 0x7A) }
    static func wordChar(_ u: UInt16) -> Bool { letter(u) || (u >= 0x30 && u <= 0x39) || u == 0x5F }
    static func lower(_ u: [UInt16]) -> String { String(decoding: u, as: UTF16.self).lowercased() }

    /// The entities the copy's filled values are escaped with, read back (unescapeHtml()): &amp; &lt; &gt; &quot;
    /// &apos; &nbsp; and numbers; anything else stays as it is.
    static func unescape(_ s: [UInt16]) -> [UInt16] {
        var out: [UInt16] = []
        var i = 0
        while i < s.count {
            if s[i] == 0x26, let semi = s[(i + 1)...].firstIndex(of: 0x3B) {
                let name = Array(s[(i + 1)..<semi])
                if let value = entity(name) {
                    out.append(contentsOf: value)
                    i = semi + 1
                    continue
                }
            }
            out.append(s[i])
            i += 1
        }
        return out
    }

    private static func entity(_ name: [UInt16]) -> [UInt16]? {
        guard !name.isEmpty else { return nil }
        if name[0] == 0x23 {
            // #digits, or #x then hex digits (the x either case)
            let hex = name.count > 1 && (name[1] == 0x78 || name[1] == 0x58)
            let digits = Array(name.dropFirst(hex ? 2 : 1))
            guard !digits.isEmpty, digits.allSatisfy({ hex ? isHex($0) : ($0 >= 0x30 && $0 <= 0x39) }) else { return nil }
            // leading zeros say nothing; a number longer than 8 digits is past every character anyway
            let significant = Array(digits.drop { $0 == 0x30 })
            guard significant.count <= 8 else { return nil }
            guard let n = significant.isEmpty ? 0 : Int(String(decoding: significant, as: UTF16.self), radix: hex ? 16 : 10) else { return nil }
            guard n > 0, n <= 0x10FFFF, !(n >= 0xD800 && n <= 0xDFFF), let scalar = Unicode.Scalar(UInt32(n)) else { return nil }
            return Array(String(Character(scalar)).utf16)
        }
        switch lower(name) {
        case "amp": return Array("&".utf16)
        case "lt": return Array("<".utf16)
        case "gt": return Array(">".utf16)
        case "quot": return Array("\"".utf16)
        case "apos": return Array("'".utf16)
        case "nbsp": return [0xA0]
        default: return nil
        }
    }

    private static func isHex(_ u: UInt16) -> Bool { (u >= 0x30 && u <= 0x39) || (u >= 0x41 && u <= 0x46) || (u >= 0x61 && u <= 0x66) }

    /// A tag at `i` (/<(\/?)([a-z]+)\b([^>]*)>/i): whether it closes, its name in lower case, its attributes, and where it ends.
    private static func tag(_ s: [UInt16], at i: Int) -> (close: Bool, name: String, attrs: [UInt16], end: Int)? {
        guard s[i] == 0x3C else { return nil }
        var j = i + 1
        let close = j < s.count && s[j] == 0x2F
        if close { j += 1 }
        let start = j
        while j < s.count, letter(s[j]) { j += 1 }
        guard j > start else { return nil }
        // \b: the name ends where a word character doesn't follow
        if j < s.count, wordChar(s[j]) { return nil }
        guard let gt = s[j...].firstIndex(of: 0x3E) else { return nil }
        return (close, lower(Array(s[start..<j])), Array(s[j..<gt]), gt + 1)
    }

    /// An `<a>`'s link: href="…", else href='…' (each the first one, \bhref\s*=\s*…).
    private static func href(_ attrs: [UInt16]) -> [UInt16]? {
        for quote: UInt16 in [0x22, 0x27] {
            var i = 0
            while i + 4 <= attrs.count {
                defer { i += 1 }
                guard lower(Array(attrs[i..<(i + 4)])) == "href", i == 0 || !wordChar(attrs[i - 1]) else { continue }
                var j = i + 4
                while j < attrs.count, space(attrs[j]) { j += 1 }
                guard j < attrs.count, attrs[j] == 0x3D else { continue }
                j += 1
                while j < attrs.count, space(attrs[j]) { j += 1 }
                guard j < attrs.count, attrs[j] == quote, let end = attrs[(j + 1)...].firstIndex(of: quote) else { continue }
                return Array(attrs[(j + 1)..<end])
            }
        }
        return nil
    }

    /// A paragraph of the legal copy as runs (legalRuns()): bold (<b>, <strong>) and links (<a href>), any other tag
    /// dropped and its text kept, runs that look the same joined.
    public static func runs(_ html: String) -> [LegalRun] {
        let s = Array(html.utf16)
        var out: [LegalRun] = []
        var bold = 0
        var link: String?
        func push(_ raw: ArraySlice<UInt16>) {
            let text = String(decoding: unescape(Array(raw)), as: UTF16.self)
            guard !text.isEmpty else { return }
            if let last = out.last, last.bold == (bold > 0), last.href == link {
                out[out.count - 1].text += text
                return
            }
            out.append(LegalRun(text: text, bold: bold > 0, href: link))
        }
        var at = 0
        var i = 0
        while i < s.count {
            guard let t = tag(s, at: i) else {
                i += 1
                continue
            }
            push(s[at..<i])
            if t.name == "b" || t.name == "strong" {
                bold = t.close ? max(0, bold - 1) : bold + 1
            } else if t.name == "a" {
                let h = t.close ? nil : href(t.attrs)
                link = h.flatMap { $0.isEmpty ? nil : String(decoding: unescape($0), as: UTF16.self) }
            }
            i = t.end
            at = i
        }
        push(s[at..<s.count])
        return out
    }

    /// Help's search as you type (helpSearch()): every word (two characters or more) in the question or its answer, the
    /// 12 best in order.
    public static func search<T>(_ items: [T], _ query: String, text: (T) -> (q: String, a: String)) -> (words: [String], hits: [T]) {
        let q = Array(query.lowercased().utf16)
        var words: [[UInt16]] = []
        var word: [UInt16] = []
        for u in q {
            if space(u) {
                if !word.isEmpty { words.append(word); word = [] }
            } else {
                word.append(u)
            }
        }
        if !word.isEmpty { words.append(word) }
        words = words.filter { $0.count > 1 }
        guard !words.isEmpty else { return ([], []) }
        var hits: [T] = []
        for it in items {
            let t = text(it)
            let hay = Array("\(t.q) \(t.a)".lowercased().utf16)
            if words.allSatisfy({ contains(hay, $0) }) { hits.append(it) }
            if hits.count == 12 { break }
        }
        return (words.map { String(decoding: $0, as: UTF16.self) }, hits)
    }

    static func contains(_ hay: [UInt16], _ needle: [UInt16]) -> Bool {
        guard needle.count <= hay.count else { return false }
        if needle.isEmpty { return true }
        for i in 0...(hay.count - needle.count) where hay[i] == needle[0] {
            if Array(hay[i..<(i + needle.count)]) == needle { return true }
        }
        return false
    }
}

extension TyrebiterAPI {
    /// A legal document, filled with the live fees and the business's details: terms, seller-terms, website-terms or
    /// privacy.
    public func legal(_ doc: String) async throws -> LegalDoc {
        try JSONDecoder().decode(LegalDoc.self, from: try await get("/api/legal/\(Self.enc(doc))"))
    }

    /// Help: every question and answer, by section.
    public func help() async throws -> HelpDoc { try JSONDecoder().decode(HelpDoc.self, from: try await get("/api/legal/help")) }
}
